export class VoiceReference {
  #record;
  #storage;

  constructor(record, storage) {
    if (!storage || record?.schema_version !== 1 || typeof record.source !== 'string' ||
        typeof record.output !== 'string' || !Number.isInteger(record.audioStreamIndex) ||
        !Array.isArray(record.selections) || !record.selections.length ||
        !Number.isFinite(record.duration) || record.duration <= 0 ||
        !Number.isInteger(record.sampleRate) || record.sampleRate <= 0 || record.channels !== 1) {
      throw new TypeError('Invalid voice reference record');
    }
    for (const selection of record.selections) {
      if (!Number.isFinite(selection.start) || !Number.isFinite(selection.end) ||
          selection.start < 0 || selection.end <= selection.start) throw new TypeError('Invalid reference selection');
    }
    this.#record = structuredClone(record);
    this.#storage = storage;
  }

  static fromObject({ record, storage }) { return new VoiceReference(record, storage); }
  get outputPath() { return this.#record.output; }
  get duration() { return this.#record.duration; }
  toObject() { return structuredClone(this.#record); }
  async save(path) { await this.#storage.writeNewJson(path, this.toObject()); }
  static async load(path, storage) {
    return VoiceReference.fromObject({ record: await storage.readJson(path), storage });
  }
}
