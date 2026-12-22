import { Transcript } from './Transcript.js';

export class TranscriptCorrections {
  #record;
  #storage;

  constructor(record, storage) {
    if (!storage || record?.schema_version !== 1 || typeof record.sourceFingerprint !== 'string' ||
        !Number.isInteger(record.revision) || record.revision < 0 || !Array.isArray(record.segments)) throw new TypeError('Invalid transcript corrections');
    Transcript.fromObject({ schema_version: 1, segments: record.segments });
    for (const segment of record.segments) Transcript.validateCorrection(segment);
    this.#record = structuredClone(record);
    this.#storage = storage;
  }

  static fromObject({ record, storage, transcript }) {
    return new TranscriptCorrections(record ?? { schema_version: 1, sourceFingerprint: transcript.fingerprint, revision: 0, segments: [] }, storage);
  }
  static async load(path, storage) { return TranscriptCorrections.fromObject({ record: await storage.readJson(path), storage }); }
  static async loadWorking(path, storage) { return Transcript.forStudio({ record: await storage.readJson(path) }); }
  static async saveWorking(path, transcript, storage) { transcript.validateStudio(); await storage.writeJson(path, transcript.toStudioObject()); }
  toObject() { return structuredClone(this.#record); }
  async save(path) { await this.#storage.writeJson(path, this.toObject()); }
  apply(transcript) {
    if (transcript.fingerprint !== this.#record.sourceFingerprint) throw new Error('Corrections belong to a different source transcript');
    const byId = new Map(this.#record.segments.map(segment => [segment.id, segment]));
    for (const id of byId.keys()) if (!transcript.segments.some(segment => segment.id === id)) throw new Error(`Unknown corrected segment: ${id}`);
    return Transcript.fromObject({ schema_version: 1, segments: transcript.segments.map(segment => structuredClone(byId.get(segment.id) ?? segment)) });
  }
  update(transcript, changes) {
    if (!Array.isArray(changes) || !changes.length) throw new TypeError('Supply a non-empty corrections array');
    const current = this.apply(transcript);
    const byId = new Map(current.segments.map(segment => [segment.id, segment]));
    const changedIds = new Set();
    for (const change of changes) {
      if (!change || typeof change.segmentId !== 'string' || changedIds.has(change.segmentId)) throw new TypeError('Each corrected segment must appear once');
      const previous = byId.get(change.segmentId);
      if (!previous) throw new Error(`Unknown segment: ${change.segmentId}`);
      const keys = Object.keys(change).filter(key => key !== 'segmentId');
      if (!keys.length || keys.some(key => !['text', 'start', 'end', 'words'].includes(key))) throw new TypeError('Corrections support text, start, end, and words');
      const corrected = { ...previous, ...Object.fromEntries(keys.map(key => [key, structuredClone(change[key])])) };
      const alignmentChanged = ['text', 'start', 'end'].some(key => corrected[key] !== previous[key]);
      if (alignmentChanged && !Object.hasOwn(change, 'words')) corrected.words = [];
      if (Object.hasOwn(change, 'words') && corrected.words.length && corrected.words.map(word => word.word).join(' ').replace(/\s+/g, ' ').trim() !== corrected.text.replace(/\s+/g, ' ').trim()) throw new TypeError('Corrected words must match the corrected text');
      Transcript.validateCorrection(corrected);
      byId.set(change.segmentId, corrected);
      changedIds.add(change.segmentId);
    }
    const segments = current.segments.map(segment => byId.get(segment.id));
    const changed = segments.filter(segment => Transcript.segmentFingerprint(segment) !== Transcript.segmentFingerprint(transcript.segments.find(source => source.id === segment.id)));
    return TranscriptCorrections.fromObject({ storage: this.#storage, record: {
      schema_version: 1, sourceFingerprint: transcript.fingerprint, revision: this.#record.revision + 1, segments: changed,
    } });
  }
}
