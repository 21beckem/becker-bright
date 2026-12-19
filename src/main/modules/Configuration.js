import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export class Configuration {
  constructor(values) { this.values = values; }
  static fromObject(values = {}) {
    return new Configuration({
      ffmpeg: 'ffmpeg', ffprobe: 'ffprobe', sttUrl: 'ws://127.0.0.1:8765',
      ttsUrl: 'ws://127.0.0.1:8766', language: 'en', sttModel: 'large-v3',
      batchSize: 8, categories: ['strong', 'mild'], contextWords: 2,
      takes: 3, padSeconds: 0.05, maxTempo: 1.35, minTempo: 0.75,
      ttsExaggeration: 0.5, ttsCfg: 0.5, outputCodec: 'flac',
      phraseTablePath: resolve('old-scripts/swears.json'),
      topicsPath: resolve('old-scripts/topics.txt'), geminiModel: 'gemini-2.5-flash',
      ...values,
    });
  }
  static fromFile(path) { return Configuration.fromObject(JSON.parse(readFileSync(path, 'utf8'))); }
  get(name) { return this.values[name]; }
}
