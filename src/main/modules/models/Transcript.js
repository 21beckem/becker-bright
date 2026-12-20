import { createHash } from 'node:crypto';

export class Transcript {
  constructor(segments, schemaVersion) { this.segments = segments; this.schemaVersion = schemaVersion; }
  static fromObject(value) {
    if (!value || value.schema_version !== 1 || !Array.isArray(value.segments)) throw new TypeError('Invalid transcript');
    const ids = new Set();
    for (const segment of value.segments) {
      if (typeof segment.id !== 'string' || ids.has(segment.id) || !Number.isFinite(segment.start) || !Number.isFinite(segment.end) || segment.end < segment.start || typeof segment.text !== 'string' || !Array.isArray(segment.words)) throw new TypeError('Invalid transcript segment');
      ids.add(segment.id);
    }
    return new Transcript(value.segments, value.schema_version);
  }
  static validateCorrection(segment) {
    if (!Number.isFinite(segment.start) || segment.start < 0 || !Number.isFinite(segment.end) || segment.end <= segment.start || typeof segment.text !== 'string' || !Array.isArray(segment.words)) throw new TypeError('Invalid corrected transcript segment');
    let previousStart = segment.start;
    for (const word of segment.words) {
      if (typeof word.word !== 'string' || !word.word.trim()) throw new TypeError('Invalid transcript word');
      for (const key of ['start', 'end']) if (word[key] !== undefined && word[key] !== null && (!Number.isFinite(word[key]) || word[key] < segment.start || word[key] > segment.end)) throw new TypeError('Word timing must be inside its segment');
      if (Number.isFinite(word.start) && word.start < previousStart) throw new TypeError('Word timings must be ordered');
      if (Number.isFinite(word.start)) previousStart = word.start;
      if (Number.isFinite(word.start) && Number.isFinite(word.end) && word.end < word.start) throw new TypeError('Invalid word timing');
    }
  }
  toObject() { return { schema_version: this.schemaVersion, segments: this.segments }; }
  static segmentFingerprint(segment) { return createHash('sha256').update(JSON.stringify(segment)).digest('hex'); }
  get fingerprint() { return createHash('sha256').update(JSON.stringify(this.toObject())).digest('hex'); }
}
