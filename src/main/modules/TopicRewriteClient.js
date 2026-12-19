import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';

export class TopicRewriteClient {
  constructor(model, apiKey) { Object.assign(this, { model, apiKey }); }
  static fromObject({ model = 'gemini-3.5-flash-lite', apiKey } = {}) {
    const envPath = new URL('../../../.env', import.meta.url);
    if (existsSync(envPath)) loadEnvFile(envPath);
    return new TopicRewriteClient(model, apiKey ?? process.env.GEMINI_API_KEY);
  }
  async rewrite(prompt) {
    if (!this.apiKey) throw new Error('GEMINI_API_KEY is required for topic rewriting');
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.4 } }),
    });
    if (!response.ok) throw new Error(`Gemini request failed: ${response.status} ${await response.text()}`);
    const body = await response.json();
    const text = body.candidates?.[0]?.content?.parts?.map(part => part.text ?? '').join('');
    if (!text) throw new Error('Gemini returned no rewrite content');
    return JSON.parse(text);
  }
}
