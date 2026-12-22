import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { FFmpeg } from '../FFmpeg.js';
import { TtsClient } from '../TtsClient.js';
import { Edits } from '../models/Edits.js';
import { randomUUID } from 'node:crypto';
import { Storage } from '../Storage.js';
import { AudioComposer } from './AudioComposer.js';
import { Dubs } from '../models/Dubs.js';
import { VoiceReferences } from '../models/VoiceReferences.js';

export class Dubber {
  constructor(client, ffmpeg, aligner, storage, composer) { Object.assign(this, { client, ffmpeg, aligner, storage, composer }); }
  static fromObject({ client = TtsClient.fromObject(), ffmpeg = FFmpeg.fromObject(), aligner, storage = Storage.fromObject(), composer = AudioComposer.fromObject({ ffmpeg, storage }) } = {}) { return new Dubber(client, ffmpeg, aligner, storage, composer); }
  static cleanLine(segment, edits) {
    const tokens = [], ordered = [...edits].sort((a, b) => a.start - b.start), owned = new Set();
    for (const word of segment.words) {
      const edit = ordered.find(edit => edit.wordIds.includes(word.id));
      if (edit) {
        if (!owned.has(edit.id)) tokens.push(...edit.replacement.trim().split(/\s+/).map(text => ({ text, editId: edit.id, originalIds: edit.wordIds })));
        owned.add(edit.id);
      } else tokens.push({ text: word.word, originalIds: [word.id] });
    }
    return tokens;
  }
  static alignedTokens(tokens, record, duration) {
    const words = record.segments.flatMap(segment => segment.words ?? []);
    const normalize = text => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    let cursor = 0;
    return tokens.map(token => {
      const selected = []; let text = '';
      do { const word = words[cursor++]; if (!word) throw new Error('Forced alignment did not locate every generated word. Try generating another take.'); selected.push(word); text += normalize(word.word); } while (text.length < normalize(token.text).length);
      const start = selected[0].start, end = selected.at(-1).end;
      if (text !== normalize(token.text) || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > duration + .05) throw new Error('Generated-word alignment is incomplete. Try another take.');
      return { ...token, word: token.text, start, end: Math.min(end, duration) };
    });
  }
  static fittedBlocks(edit, words, recordingDuration, settings, options) {
    const selected = words.filter(word => word.editId === edit.id);
    if (!selected.length) throw new Error('Replacement words are missing from generated alignment');
    const targets = options.sourceWords.filter(source => edit.wordIds.includes(source.id));
    let groups = [{ selected, targets }];
    if (settings.fit === 'words') {
      if (targets.length === selected.length) groups = selected.map((word, index) => ({ selected: [word], targets: [targets[index]] }));
      else {
        const normalize = word => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
        const scores = Array.from({ length: targets.length + 1 }, () => Array(selected.length + 1).fill(0));
        for (let i = targets.length - 1; i >= 0; i--) for (let j = selected.length - 1; j >= 0; j--) scores[i][j] = normalize(targets[i].word) === normalize(selected[j].word) ? scores[i + 1][j + 1] + 1 : Math.max(scores[i + 1][j], scores[i][j + 1]);
        const anchors = []; let i = 0, j = 0;
        while (i < targets.length && j < selected.length) { if (normalize(targets[i].word) === normalize(selected[j].word)) { anchors.push([i++, j++]); } else if (scores[i + 1][j] >= scores[i][j + 1]) i++; else j++; }
        const proposed = []; let sourceCursor = 0, generatedCursor = 0, valid = true;
        for (const [sourceIndex, generatedIndex] of [...anchors, [targets.length, selected.length]]) {
          if (sourceIndex !== sourceCursor || generatedIndex !== generatedCursor) {
            if (sourceIndex === sourceCursor || generatedIndex === generatedCursor) { valid = false; break; }
            proposed.push({ targets: targets.slice(sourceCursor, sourceIndex), selected: selected.slice(generatedCursor, generatedIndex) });
          }
          if (sourceIndex < targets.length) proposed.push({ targets: [targets[sourceIndex]], selected: [selected[generatedIndex]] });
          sourceCursor = sourceIndex + 1; generatedCursor = generatedIndex + 1;
        }
        if (valid && proposed.length) groups = proposed;
      }
    }
    return groups.map((group, index) => {
      const first = group.selected[0], last = group.selected.at(-1), start = group.targets[0].start, end = group.targets.at(-1).end;
      const sourceStart = Math.max(0, first.start - (index ? 0 : options.padSeconds));
      const sourceEnd = Math.min(recordingDuration, last.end + (index === groups.length - 1 ? options.padSeconds : 0));
      const speed = Math.max(options.minTempo, Math.min(options.maxTempo, (sourceEnd - sourceStart) / (end - start)));
      const duration = (sourceEnd - sourceStart) / speed;
      return { id: randomUUID(), start, sourceStart, sourceEnd, speed, fadeIn: Math.min(.02, duration / 2), fadeOut: Math.min(.02, duration / 2), gain: 1 };
    });
  }
  async refitStudio({ dubs, transcript, edits, editId, mode, options, directory }) {
    const next = Dubs.fromObject(dubs.toObject()), edit = edits.edits.find(edit => edit.id === editId), take = next.selected(editId);
    if (!edit || !take || take.legacy) throw new Error('Generate an aligned take before automatic fitting');
    const segment = transcript.segments.find(segment => segment.id === edit.segmentId);
    if (mode === 'segment') {
      const speed = Math.max(options.minTempo, Math.min(options.maxTempo, take.duration / (segment.end - segment.start)));
      const duration = take.duration / speed;
      take.blocks = [{ id: randomUUID(), start: segment.start, sourceStart: 0, sourceEnd: take.duration, speed, fadeIn: Math.min(.02, duration / 2), fadeOut: Math.min(.02, duration / 2), gain: 1 }];
    } else if (mode === 'pieces') {
      const selected = take.words.filter(word => word.editId === edit.id);
      const start = selected[0].start, end = selected.at(-1).end, speed = Math.max(options.minTempo, Math.min(options.maxTempo, (end - start) / (edit.end - edit.start)));
      take.blocks = selected.map((word, index) => {
        const sourceStart = index ? (selected[index - 1].end + word.start) / 2 : start;
        const sourceEnd = index < selected.length - 1 ? (word.end + selected[index + 1].start) / 2 : end;
        return { id: randomUUID(), start: edit.start + (sourceStart - start) / speed, sourceStart, sourceEnd, speed, fadeIn: index ? 0 : Math.min(.02, (sourceEnd - sourceStart) / speed / 2), fadeOut: index < selected.length - 1 ? 0 : Math.min(.02, (sourceEnd - sourceStart) / speed / 2), gain: 1 };
      });
    } else if (['phrase', 'words'].includes(mode)) take.blocks = Dubber.fittedBlocks(edit, take.words, take.duration, { fit: mode }, { ...options, sourceWords: segment.words });
    else throw new Error('Unknown fitting option');
    next.record.revision++; next.validate(transcript, edits);
    take.blocks = (await this.composer.prepareLevels({ source: options.source, audioTrack: options.audioTrack, blocks: take.blocks.map(block => ({ ...block, path: take.path })), directory })).map(({ path, ...block }) => block);
    return next;
  }
  async generateStudio({ transcript, edits, dubs, references, editId, referencePath, directory, options, onEvent = () => {} }) {
    const edit = edits.edits.find(edit => edit.id === editId);
    if (!edit || !edits.approved().some(candidate => candidate.id === editId)) throw new Error('Select an enabled edit to generate');
    const segment = transcript.segments.find(segment => segment.id === edit.segmentId);
    const sameLine = edits.approved().filter(candidate => candidate.segmentId === segment.id);
    const tokens = Dubber.cleanLine(segment, sameLine), text = tokens.map(token => token.text).join(' ');
    const selection = references.resolved(editId, transcript);
    const current = dubs.dubs.find(dub => dub.editId === editId), settings = current?.settings ?? options.settings;
    const recipients = current?.takes.length ? [edit] : sameLine.filter(candidate => {
      if (dubs.dubs.find(dub => dub.editId === candidate.id)?.takes.length) return false;
      const other = references.selection(candidate.id);
      return !other.segmentIds.length && !other.legacyPath && !other.referenceId || VoiceReferences.fingerprint(other) === VoiceReferences.fingerprint(selection);
    });
    await this.storage.ensureDirectory(directory);
    const generatedPath = join(directory, 'generated.wav'); onEvent({ phase: 'generating' });
    const result = await this.client.generate(text, referencePath, generatedPath, { exag: settings.exag, cfg: settings.cfg }, onEvent);
    if (result.out !== generatedPath) throw new Error('TTS returned an unexpected output path');
    const normalized = join(directory, 'line.wav');
    await this.ffmpeg.write(['-i', generatedPath, '-ar', '48000', '-ac', '1', '-c:a', 'pcm_f32le'], normalized);
    const probe = await this.ffmpeg.probe(normalized), duration = Number(probe.format.duration);
    const alignmentPath = join(directory, 'alignment.json'); onEvent({ phase: 'aligning' });
    const alignment = await this.aligner.align(normalized, alignmentPath, text, options.language, onEvent);
    if (alignment.out !== alignmentPath) throw new Error('Alignment returned an unexpected output path');
    const words = Dubber.alignedTokens(tokens, await this.storage.readJson(alignmentPath), duration);
    const waveform = await AudioComposer.waveform(normalized), next = Dubs.fromObject(dubs.toObject());
    const nextReferences = VoiceReferences.fromObject(references.toObject());
    for (const recipient of recipients) {
      let dub = next.dubs.find(dub => dub.editId === recipient.id);
      if (!dub) { dub = { editId: recipient.id, segmentId: recipient.segmentId, settings: { ...settings }, takes: [] }; next.dubs.push(dub); }
      const id = randomUUID(), path = join(directory, `${id}.wav`);
      await this.storage.copyNewFile(normalized, path);
      const fitting = { ...options, sourceWords: segment.words };
      let blocks = Dubber.fittedBlocks(recipient, words, duration, dub.settings, fitting);
      const warnings = [];
      // A failed word fit still keeps the full replacement as one adjustable phrase.
      const sorted = [...blocks].sort((a, b) => a.start - b.start);
      if (sorted.some((block, index) => index && block.start < sorted[index - 1].start + (sorted[index - 1].sourceEnd - sorted[index - 1].sourceStart) / sorted[index - 1].speed)) {
        blocks = Dubber.fittedBlocks(recipient, words, duration, { ...dub.settings, fit: 'phrase' }, fitting); warnings.push('Word fitting would overlap; fitted as one phrase.');
      }
      blocks = (await this.composer.prepareLevels({ source: options.source, audioTrack: options.audioTrack, blocks: blocks.map(block => ({ ...block, path })), directory: join(directory, `levels-${id}`) })).map(({ path, ...block }) => block);
      const previousSelectedId = dub.selectedTakeId;
      dub.takes.push({ id, path, duration, text, words: structuredClone(words), waveform, createdAt: new Date().toISOString(), settings: { ...settings, fit: dub.settings.fit },
        reference: structuredClone(selection), blocks, warnings });
      dub.selectedTakeId = id; dub.editFingerprint = Edits.editFingerprint(recipient);
      try { next.validate(transcript, edits); }
      catch (error) {
        if (!/cannot overlap|beyond the movie|ignore section/.test(error.message)) throw error;
        const take = dub.takes.at(-1);
        take.unplacedBlocks = Dubber.fittedBlocks(recipient, words, duration, { fit: 'phrase' }, fitting);
        take.blocks = []; take.warnings.push(`Recording kept without placement: ${error.message} Select this take and adjust its start or speed to place it.`);
        dub.selectedTakeId = previousSelectedId ?? id;
      }
      const assigned = nextReferences.selection(recipient.id);
      if (!assigned.segmentIds.length && !assigned.legacyPath && !assigned.referenceId) nextReferences.record.assignments[recipient.id] = { segmentIds: [...selection.segmentIds], repeat: selection.repeat, ...(selection.legacyPath ? { legacyPath: selection.legacyPath } : {}) };
    }
    next.record.revision++; next.validate(transcript, edits);
    return { dubs: next, references: nextReferences, generatedEditIds: recipients.map(edit => edit.id) };
  }
  async dub(edits, directory, reference, sampleRate, options = {}) {
    await mkdir(directory, { recursive: true });
    const results = [];
    for (const edit of edits.approved()) {
      const attemptDirectory = join(directory, randomUUID());
      await mkdir(attemptDirectory, { recursive: true });
      const ref = edit.reference ?? reference;
      if (!ref) throw new Error(`No voice reference for edit ${edit.id}`);
      const start = Math.max(0, edit.start - (options.padSeconds ?? 0.05));
      const duration = edit.end + (options.padSeconds ?? 0.05) - start;
      const takes = [];
      for (let i = 0; i < (options.takes ?? 3); i++) {
        const path = join(attemptDirectory, `take-${i + 1}.wav`);
        const result = await this.client.generate(edit.replacement, ref, path, { exag: options.exag ?? 0.5, cfg: options.cfg ?? 0.5 }, options.onEvent);
        if (result.out !== path) throw new Error('TTS returned an unexpected output path');
        takes.push(result);
      }
      takes.sort((a, b) => Math.abs(a.duration - duration) - Math.abs(b.duration - duration));
      const selected = takes[0], ratio = selected.duration / duration;
      const tempo = Math.max(options.minTempo ?? 0.75, Math.min(options.maxTempo ?? 1.35, ratio));
      const fit = join(attemptDirectory, 'fit.wav');
      await this.ffmpeg.write(['-i', selected.out, '-af', `atempo=${tempo},apad=whole_dur=${duration},atrim=duration=${duration}`, '-ar', String(sampleRate), '-ac', '1', '-c:a', 'pcm_f32le'], fit);
      results.push({ editId: edit.id, segmentId: edit.segmentId, editFingerprint: Edits.editFingerprint(edit), sourceFingerprint: edit.sourceFingerprint,
        start, duration, path: fit, selectedTake: selected.out, naturalDuration: selected.duration, tempo, needsReview: tempo !== ratio });
    }
    return results;
  }
}
