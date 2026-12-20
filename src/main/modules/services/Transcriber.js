import { SttClient } from '../SttClient.js';
import { Transcript } from '../models/Transcript.js';
import { TranscriptCorrections } from '../models/TranscriptCorrections.js';
import { Storage } from '../Storage.js';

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
    const transcript = Transcript.fromObject(await this.storage.readJson(path));
    if (!correctionsPath) return transcript;
    const corrections = await TranscriptCorrections.load(correctionsPath, this.storage);
    return corrections.apply(transcript);
  }
}
