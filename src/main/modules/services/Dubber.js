import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { FFmpeg } from '../FFmpeg.js';
import { TtsClient } from '../TtsClient.js';
import { Edits } from '../models/Edits.js';
import { randomUUID } from 'node:crypto';

export class Dubber {
  constructor(client, ffmpeg) { Object.assign(this, { client, ffmpeg }); }
  static fromObject({ client = TtsClient.fromObject(), ffmpeg = FFmpeg.fromObject() } = {}) { return new Dubber(client, ffmpeg); }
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
