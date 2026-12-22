import { dirname, extname, join, resolve } from 'node:path';
import { FFmpeg } from '../FFmpeg.js';
import { Storage } from '../Storage.js';
import { VoiceReference } from '../models/VoiceReference.js';

export class VoiceReferenceBuilder {
  #ffmpeg;
  #storage;
  #settings;

  constructor(ffmpeg, storage, settings) {
    for (const key of ['padSeconds', 'gapSeconds', 'fadeSeconds']) {
      if (!Number.isFinite(settings[key]) || settings[key] < 0) throw new TypeError(`${key} must be non-negative`);
    }
    if (!Number.isInteger(settings.sampleRate) || settings.sampleRate < 8000) throw new TypeError('Invalid reference sample rate');
    this.#ffmpeg = ffmpeg;
    this.#storage = storage;
    this.#settings = Object.freeze({ ...settings });
  }

  static fromObject({ ffmpeg = FFmpeg.fromObject(), storage = Storage.fromObject(),
    padSeconds = 0.05, gapSeconds = 0.25, fadeSeconds = 0.01, sampleRate = 24000 } = {}) {
    return new VoiceReferenceBuilder(ffmpeg, storage, { padSeconds, gapSeconds, fadeSeconds, sampleRate });
  }

  async build({ source, output, audioTrack = 0, transcript, segmentIds, ranges, repeat = 1 }) {
    if (typeof source !== 'string' || !source || typeof output !== 'string' || !output) throw new TypeError('Source and output paths are required');
    if (!Number.isInteger(audioTrack) || audioTrack < 0) throw new TypeError('audioTrack must be a non-negative integer');
    if (!Number.isInteger(repeat) || repeat < 1 || repeat > 100) throw new TypeError('Reference repeat must be between 1 and 100');
    source = resolve(source);
    output = resolve(output);
    if (extname(output).toLowerCase() !== '.wav') throw new TypeError('Reference output must be a WAV file');
    const metadataPath = `${output}.json`;
    if (await this.#storage.exists(output) || await this.#storage.exists(metadataPath)) throw new Error('Reference output and metadata paths must be new');
    const selected = this.#selectRanges(transcript, segmentIds, ranges);
    const probe = await this.#ffmpeg.probe(source);
    const stream = probe.streams.filter(item => item.codec_type === 'audio')[audioTrack];
    if (!stream) throw new Error(`Audio track ${audioTrack} does not exist`);
    const sourceDuration = Number(stream.duration ?? probe.format?.duration);
    if (!Number.isFinite(sourceDuration) || sourceDuration <= 0) throw new Error('Cannot determine source audio duration');
    const selections = selected.map(selection => {
      if (selection.start >= sourceDuration || selection.end > sourceDuration + 1 / this.#settings.sampleRate) throw new RangeError('Reference selection is outside the source audio');
      return { ...selection, requestedStart: selection.start, requestedEnd: selection.end,
        start: Math.max(0, selection.start - this.#settings.padSeconds),
        end: Math.min(sourceDuration, selection.end + this.#settings.padSeconds) };
    });
    for (let i = 1; i < selections.length; i++) {
      if (selections[i].start < selections[i - 1].end) {
        const boundary = (selected[i - 1].end + selected[i].start) / 2;
        selections[i - 1].end = boundary;
        selections[i].start = boundary;
      }
    }
    const dialogueFilter = this.#dialogueFilter(stream);
    await this.#storage.ensureDirectory(dirname(output));
    const directory = await this.#storage.createTemporaryDirectory(dirname(output));
    let published = false;
    try {
      const temporaryOutput = join(directory, 'reference.wav');
      let graph = this.#filterGraph(stream.index, selections, dialogueFilter);
      if (repeat > 1) graph = graph.replace(/\[reference\]$/, '[once]') + `;[once]asplit=${repeat}${Array.from({ length: repeat }, (_, index) => `[repeat${index}]`).join('')};${Array.from({ length: repeat }, (_, index) => `[repeat${index}]`).join('')}concat=n=${repeat}:v=0:a=1[reference]`;
      await this.#ffmpeg.write(['-i', source, '-filter_complex', graph, '-map', '[reference]',
        '-ar', String(this.#settings.sampleRate), '-ac', '1', '-c:a', 'pcm_s16le'], temporaryOutput);
      const outputProbe = await this.#ffmpeg.probe(temporaryOutput);
      const audio = outputProbe.streams.find(item => item.codec_type === 'audio');
      const duration = Number(audio?.duration ?? outputProbe.format?.duration);
      const expectedDuration = (selections.reduce((sum, selection) => sum + selection.end - selection.start, 0) + this.#settings.gapSeconds * (selections.length - 1)) * repeat;
      if (!audio || audio.channels !== 1 || Number(audio.sample_rate) !== this.#settings.sampleRate ||
          !Number.isFinite(duration) || duration <= 0 || Math.abs(duration - expectedDuration) > 0.02) throw new Error('Reference WAV failed validation');
      const reference = VoiceReference.fromObject({ storage: this.#storage, record: {
        schema_version: 1, source, output, audioTrack, audioStreamIndex: stream.index,
        sourceDuration, channelLayout: stream.channel_layout ?? null, selections,
        ...this.#settings, repeat, sampleRate: Number(audio.sample_rate), channels: audio.channels, duration,
      } });
      await this.#storage.publishNewFile(temporaryOutput, output);
      published = true;
      await reference.save(metadataPath);
      return reference;
    } catch (error) {
      if (published) await this.#storage.remove(output);
      throw error;
    } finally { await this.#storage.removeDirectory(directory); }
  }

  #selectRanges(transcript, segmentIds, ranges) {
    if ((segmentIds !== undefined) === (ranges !== undefined)) throw new TypeError('Supply segmentIds or ranges, exclusively');
    let selections;
    if (segmentIds !== undefined) {
      if (!Array.isArray(segmentIds) || !segmentIds.length || new Set(segmentIds).size !== segmentIds.length) throw new TypeError('Select unique transcript segment IDs');
      const byId = new Map(transcript?.segments?.map(segment => [segment.id, segment]) ?? []);
      selections = segmentIds.map(id => {
        const segment = byId.get(id);
        if (!segment) throw new Error(`Unknown transcript segment: ${id}`);
        return { segmentId: id, start: segment.start, end: segment.end };
      });
    } else {
      if (!Array.isArray(ranges) || !ranges.length) throw new TypeError('Select at least one time range');
      selections = ranges.map(range => ({ start: range.start, end: range.end }));
    }
    for (const selection of selections) {
      if (!Number.isFinite(selection.start) || !Number.isFinite(selection.end) || selection.start < 0 || selection.end <= selection.start) throw new TypeError('Selections require 0 <= start < end in seconds');
    }
    selections.sort((a, b) => a.start - b.start);
    for (let i = 1; i < selections.length; i++) if (selections[i].start < selections[i - 1].end) throw new RangeError('Reference selections must not overlap');
    return selections;
  }

  #dialogueFilter(stream) {
    if (stream.channels <= 2) return this.#ffmpeg.dialogueFilter(stream.channels);
    if (/^(3\.0|3\.1|4\.0|4\.1|5\.0|5\.1|6\.0|6\.1|7\.0|7\.1|octagonal)(\(|$)/.test(stream.channel_layout ?? '')) return 'pan=mono|c0=FC';
    throw new Error(`Audio layout ${stream.channel_layout ?? 'unknown'} has no supported center channel; supply mono or stereo dialogue audio`);
  }

  #filterGraph(streamIndex, selections, dialogueFilter) {
    const { sampleRate, fadeSeconds, gapSeconds } = this.#settings;
    const filters = [`[0:${streamIndex}]asetpts=PTS-STARTPTS,${dialogueFilter},aresample=${sampleRate},asplit=${selections.length}${selections.map((_, index) => `[source${index}]`).join('')}`];
    const parts = [];
    selections.forEach((selection, index) => {
      const duration = selection.end - selection.start;
      const fade = Math.min(fadeSeconds, duration / 4);
      filters.push(`[source${index}]atrim=start=${selection.start}:end=${selection.end},asetpts=PTS-STARTPTS,afade=t=in:d=${fade},afade=t=out:st=${duration - fade}:d=${fade}[clip${index}]`);
      parts.push(`[clip${index}]`);
      if (index < selections.length - 1 && gapSeconds > 0) {
        filters.push(`anullsrc=r=${sampleRate}:cl=mono,atrim=duration=${gapSeconds}[gap${index}]`);
        parts.push(`[gap${index}]`);
      }
    });
    filters.push(`${parts.join('')}concat=n=${parts.length}:v=0:a=1[reference]`);
    return filters.join(';');
  }
}
