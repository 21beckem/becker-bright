import { basename, resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';

export class Title {
  #record; #storage;
  constructor(record, storage) {
    if (!storage || record?.schema_version !== 1 || typeof record.input !== 'string' || typeof record.work !== 'string' ||
        !Number.isInteger(record.track) || record.track < 0 || !record.artifacts || !Array.isArray(record.references) || !Array.isArray(record.operations)) throw new TypeError('Invalid saved title');
    this.#record = structuredClone(record); this.#storage = storage;
  }
  static fromObject({ record, storage }) { return new Title(record, storage); }
  static async open({ work, input, track, selectedStreamIndex, storage }) {
    work = resolve(work);
    const path = join(work, 'title.json');
    if (await storage.exists(path)) {
      const title = Title.fromObject({ record: await storage.readJson(path), storage });
      if (resolve(title.work) !== work || (input && !await storage.sameFile(input, title.input)) || (track !== undefined && track !== title.track)) throw new Error('This workspace belongs to a different source or audio track; choose another workspace');
      return title;
    }
    if (!input) throw new Error('A new workspace requires an input movie path');
    input = resolve(input);
    if (!await storage.exists(input)) throw new Error('Input movie does not exist');
    if (await storage.sameFile(input, path)) throw new Error('The title record cannot replace the source movie');
    const artifacts = {};
    if (await storage.exists(join(work, 'media.json'))) {
      const media = await storage.readJson(join(work, 'media.json'));
      if (media.source && !await storage.sameFile(media.source, input)) throw new Error('Existing media artifacts belong to another input');
      if (selectedStreamIndex !== undefined && media.audioStreamIndex !== undefined && selectedStreamIndex !== media.audioStreamIndex) throw new Error('Existing audio artifacts use a different audio track; select that track or choose another workspace');
    }
    for (const [key, file] of Object.entries({ originalAudio: 'original.wav', dialogueAudio: 'dialogue.wav', transcript: 'transcript.json', corrections: 'transcript-corrections.json', edits: 'edits.json', dubs: 'dubs.json' })) {
      if (await storage.exists(join(work, file))) artifacts[key] = join(work, file);
    }
    const title = Title.fromObject({ storage, record: { schema_version: 1, input, work, track: track ?? 0,
      name: basename(input), artifacts, references: [], operations: [] } });
    await title.update({});
    return title;
  }
  get input() { return this.#record.input; }
  get work() { return this.#record.work; }
  get track() { return this.#record.track; }
  get artifacts() { return structuredClone(this.#record.artifacts); }
  get references() { return structuredClone(this.#record.references); }
  toObject() { return structuredClone(this.#record); }
  async update(changes) {
    const next = { ...this.toObject(), ...structuredClone(changes) };
    await this.#storage.writeJson(join(next.work, 'title.json'), next);
    this.#record = next;
  }
  async begin(requestId, operation) {
    const attempt = { id: randomUUID(), requestId, operation, state: 'running', started: new Date().toISOString() };
    attempt.directory = join(this.work, 'attempts', attempt.id);
    await this.#storage.ensureDirectory(attempt.directory);
    await this.update({ operations: [...this.#record.operations, attempt] });
    return attempt;
  }
  async finish(attempt, changes = {}, error) {
    const operations = this.#record.operations.map(item => item.id === attempt.id ? { ...item,
      state: error ? 'failed' : 'complete', finished: new Date().toISOString(), ...(error ? { error: error.message } : {}) } : item);
    await this.update({ ...changes, operations });
  }
  async recover() {
    if (this.#record.operations.some(item => item.state === 'running')) await this.update({ operations: this.#record.operations.map(item =>
      item.state === 'running' ? { ...item, state: 'interrupted', error: 'Server stopped; inspect this attempt before retrying. Model work may still be running.' } : item) });
  }
}
