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
  toObject() { return { schema_version: this.schemaVersion, segments: this.segments }; }
}
