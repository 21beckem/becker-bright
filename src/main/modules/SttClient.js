import { ServiceClient } from './ServiceClient.js';
export class SttClient extends ServiceClient {
  static fromObject({ url = 'ws://127.0.0.1:8765', communication } = {}) { return new SttClient(url, communication ?? ServiceClient.fromObject({ url }).communication); }
  transcribe(input, output, options, onEvent) { return this.request('stt.transcribe', { in: input, out: output, opts: options }, onEvent); }
  align(input, output, text, language = 'en', onEvent) { return this.request('stt.align', { in: input, out: output, text, opts: { lang: language === 'auto' ? 'en' : language } }, onEvent); }
}
