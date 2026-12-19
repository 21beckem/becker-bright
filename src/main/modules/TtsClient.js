import { ServiceClient } from './ServiceClient.js';
export class TtsClient extends ServiceClient {
  static fromObject({ url = 'ws://127.0.0.1:8766', communication } = {}) { return new TtsClient(url, communication ?? ServiceClient.fromObject({ url }).communication); }
  generate(text, reference, output, options, onEvent) { return this.request('tts.generate', { text, ref: reference, out: output, opts: options }, onEvent); }
}
