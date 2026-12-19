import { readFile } from 'node:fs/promises';
import { SttClient } from '../SttClient.js';
import { Transcript } from '../models/Transcript.js';

export class Transcriber {
  constructor(client) { this.client = client; }
  static fromObject({ client = SttClient.fromObject() } = {}) { return new Transcriber(client); }
  async transcribe(input, output, options = { lang: 'en', model: 'large-v3', batch: 8 }, onEvent) {
    const result = await this.client.transcribe(input, output, options, onEvent);
    if (result.out !== output) throw new Error('STT returned an unexpected output path');
    const transcript = Transcript.fromObject(JSON.parse(await readFile(output, 'utf8')));
    if (transcript.segments.length !== result.segments) throw new Error('STT segment count mismatch');
    return transcript;
  }
  async load(path) { return Transcript.fromObject(JSON.parse(await readFile(path, 'utf8'))); }
}
