import { SttClient } from '../SttClient.js';
import { Transcript } from '../models/Transcript.js';
import { TranscriptCorrections } from '../models/TranscriptCorrections.js';
import { Storage } from '../Storage.js';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export class Transcriber {
  constructor(client, storage) { this.client = client; this.storage = storage; }
  static fromObject({ client = SttClient.fromObject(), storage = Storage.fromObject() } = {}) { return new Transcriber(client, storage); }
  async transcribe(input, output, options = { lang: 'en', model: 'large-v3', batch: 8 }, onEvent) {
    const result = await this.client.transcribe(input, output, options, onEvent);
    if (result.out !== output) throw new Error('STT returned an unexpected output path');
    const transcript = Transcript.fromObject(await this.storage.readJson(output));
    if (transcript.segments.length !== result.segments) throw new Error('STT segment count mismatch');
    return transcript;
  }
  async load(path, correctionsPath) {
    const record = await this.storage.readJson(path);
    if (record.schema_version === 2) return Transcript.forStudio({ record });
    const transcript = Transcript.fromObject(record);
    if (!correctionsPath) return transcript;
    const corrections = await TranscriptCorrections.load(correctionsPath, this.storage);
    return corrections.apply(transcript);
  }
  async transcribeRegions({ title, duration, ignoreSections, directory, ffmpeg, options, onEvent }) {
    const probe = await ffmpeg.probe(title.input), audio = probe.streams.filter(stream => stream.codec_type === 'audio')[title.track];
    if (!audio) throw new Error('The selected audio track is missing');
    const regions = []; let position = 0;
    for (const section of [...ignoreSections, { start: duration, end: duration }]) {
      if (section.start > position) regions.push({ start: position, end: section.start });
      position = section.end;
    }
    const segments = [], generationId = randomUUID();
    for (const [index, region] of regions.entries()) {
      onEvent({ phase: 'preparing_audio', done: index, total: regions.length, unit: 'regions' });
      const input = join(directory, `region-${index}.wav`), output = join(directory, `region-${index}.json`);
      await ffmpeg.write(['-ss', String(region.start), '-i', title.input, '-t', String(region.end - region.start), '-map', `0:a:${title.track}`,
        '-af', ffmpeg.dialogueFilter(audio.channels), '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le'], input);
      const transcript = await this.transcribe(input, output, options, onEvent);
      for (const segment of transcript.segments) {
        segments.push({ ...segment, id: `stt-${generationId}-${index}-${segment.id}`, start: segment.start + region.start, end: Math.min(region.end, segment.end + region.start),
          words: segment.words.map(word => ({ ...word, ...(Number.isFinite(word.start) ? { start: word.start + region.start } : {}), ...(Number.isFinite(word.end) ? { end: Math.min(region.end, word.end + region.start) } : {}) })) });
      }
    }
    const transcript = Transcript.fromObject({ schema_version: 1, segments });
    await this.storage.writeJson(join(directory, 'transcript.json'), transcript.toObject());
    return transcript;
  }
}
