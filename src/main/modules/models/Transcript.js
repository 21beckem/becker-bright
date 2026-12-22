import { createHash } from 'node:crypto';
import { randomUUID } from 'node:crypto';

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

  static forStudio({ transcript, duration, record }) {
    if (record) {
      if (record.schema_version !== 2) throw new TypeError('Unsupported working transcript version');
      const result = Transcript.fromObject({ schema_version: 1, segments: structuredClone(record.segments) });
      Object.assign(result, { duration: record.duration, revision: record.revision, ignoreSections: structuredClone(record.ignoreSections) });
      result.validateStudio();
      return result;
    }
    const result = Transcript.fromObject({ schema_version: 1, segments: [] });
    Object.assign(result, { duration, revision: 0, ignoreSections: [] });
    let previous;
    for (const [index, raw] of (transcript?.segments ?? []).entries()) {
      const start = Math.max(0, raw.start), end = Math.min(duration, raw.end);
      if (end <= start) continue;
      const sourceWords = raw.words.length ? raw.words : raw.text.trim().split(/\s+/).filter(Boolean).map(word => ({ word }));
      const segment = { ...structuredClone(raw), words: [], id: raw.id ?? `segment-${index}` };
      for (const [wordIndex, rawWord] of sourceWords.entries()) {
        const estimated = !Number.isFinite(rawWord.start) || !Number.isFinite(rawWord.end) || rawWord.end <= rawWord.start;
        const word = { ...structuredClone(rawWord), id: rawWord.id ?? `${segment.id}-word-${wordIndex}`,
          start: estimated ? start + wordIndex * (end - start) / sourceWords.length : Math.max(start, rawWord.start),
          end: estimated ? start + (wordIndex + 1) * (end - start) / sourceWords.length : Math.min(end, rawWord.end) };
        if (estimated) word.timingEstimated = true;
        if (previous && word.start < previous.end) {
          const boundary = Math.max(previous.start + 0.000001, Math.min(word.end - 0.000001, (previous.end + word.start) / 2));
          previous.end = boundary; word.start = boundary;
          previous.timingEstimated = true; word.timingEstimated = true;
        }
        segment.words.push(word); previous = word;
      }
      result.segments.push(segment);
    }
    result.refreshSegments(); result.validateStudio();
    return result;
  }
  toStudioObject() {
    return { schema_version: 2, duration: this.duration, revision: this.revision,
      segments: structuredClone(this.segments), ignoreSections: structuredClone(this.ignoreSections) };
  }
  refreshSegments() {
    for (const segment of this.segments) {
      segment.words.sort((a, b) => a.start - b.start);
      segment.text = segment.words.map(word => word.word).join(' ');
      if (segment.words.length) { segment.start = segment.words[0].start; segment.end = segment.words.at(-1).end; }
    }
    this.segments.sort((a, b) => a.start - b.start);
    this.ignoreSections.sort((a, b) => a.start - b.start);
  }
  validateStudio() {
    if (!Number.isFinite(this.duration) || this.duration <= 0 || !Number.isInteger(this.revision) || this.revision < 0 || !Array.isArray(this.ignoreSections)) throw new TypeError('Invalid working transcript');
    const ids = new Set();
    const range = item => {
      if (typeof item.id !== 'string' || !item.id || ids.has(item.id)) throw new TypeError('Transcript identities must be unique');
      ids.add(item.id);
      if (!Number.isFinite(item.start) || !Number.isFinite(item.end) || item.start < 0 || item.end > this.duration + 0.000001 || item.end <= item.start) throw new RangeError('Timing must be inside the movie, with end after start');
    };
    let previousSegmentEnd = 0;
    for (const segment of this.segments) {
      range(segment);
      if (segment.start < previousSegmentEnd - 0.0000001) throw new Error('Segments cannot overlap');
      previousSegmentEnd = segment.end;
      let previousWordEnd = segment.start;
      for (const word of segment.words) {
        range(word);
        if (typeof word.word !== 'string' || !word.word.trim() || /\s/.test(word.word)) throw new TypeError('Enter one word per word block. Add separate words yourself.');
        if (word.start < previousWordEnd - 0.0000001 || word.start < segment.start || word.end > segment.end) throw new Error('Words cannot overlap or extend outside their segment');
        previousWordEnd = word.end;
      }
      if (segment.words.length && (segment.start !== segment.words[0].start || segment.end !== segment.words.at(-1).end)) throw new Error('Segment boundaries must match their first and last words');
    }
    let previousIgnoreEnd = 0;
    for (const section of this.ignoreSections) {
      range(section);
      if (section.start < previousIgnoreEnd || this.segments.some(segment => segment.start < section.end && segment.end > section.start)) throw new Error('Ignore sections cannot overlap segments or other ignore sections');
      previousIgnoreEnd = section.end;
    }
  }
  changed(operation) {
    const next = Transcript.forStudio({ record: this.toStudioObject() });
    const segmentById = id => { const found = next.segments.find(item => item.id === id); if (!found) throw new Error('Segment no longer exists'); return found; };
    const wordById = id => {
      for (const segment of next.segments) { const word = segment.words.find(item => item.id === id); if (word) return { segment, word }; }
      throw new Error('Word no longer exists');
    };
    const makeSegment = words => ({ id: randomUUID(), start: words[0].start, end: words.at(-1).end, text: '', words });
    switch (operation.type) {
      case 'addWord': {
        const word = { id: randomUUID(), word: operation.text, start: operation.start, end: operation.end };
        const touched = next.segments.filter(item => item.start < word.end && item.end > word.start);
        if (touched.length > 1 || touched.some(item => word.start < item.start || word.end > item.end)) throw new Error('A word cannot cross a segment boundary');
        if (touched.length) touched[0].words.push(word);
        else next.segments.push(makeSegment([word]));
        break;
      }
      case 'updateWord': {
        const { word } = wordById(operation.id);
        if (operation.text !== undefined) word.word = operation.text;
        if (operation.start !== undefined) word.start = operation.start;
        if (operation.end !== undefined) word.end = operation.end;
        if (operation.start !== undefined || operation.end !== undefined) delete word.timingEstimated;
        break;
      }
      case 'deleteWord': {
        const { segment } = wordById(operation.id);
        segment.words = segment.words.filter(item => item.id !== operation.id); break;
      }
      case 'addSegment':
        next.segments.push({ id: randomUUID(), start: operation.start, end: operation.end, text: '', words: [] }); break;
      case 'fillSegment': {
        const segment = segmentById(operation.id);
        if (segment.words.length) throw new Error('Only an empty segment accepts a whole line');
        const tokens = operation.text.trim().split(/\s+/).filter(Boolean);
        if (!tokens.length) throw new Error('Enter words for this empty segment');
        segment.words = tokens.map((word, index) => ({ id: randomUUID(), word,
          start: segment.start + index * (segment.end - segment.start) / tokens.length,
          end: segment.start + (index + 1) * (segment.end - segment.start) / tokens.length, timingEstimated: true }));
        break;
      }
      case 'deleteSegment':
        segmentById(operation.id); next.segments = next.segments.filter(item => item.id !== operation.id); break;
      case 'mergeSegments': {
        const first = segmentById(operation.id), last = segmentById(operation.otherId);
        const start = Math.min(first.start, last.start), end = Math.max(first.end, last.end);
        const merged = next.segments.filter(item => item.start >= start && item.end <= end);
        first.words = merged.flatMap(item => item.words); first.start = start; first.end = end;
        next.segments = next.segments.filter(item => item === first || !merged.includes(item)); break;
      }
      case 'splitSegment': {
        const segment = segmentById(operation.id);
        const index = segment.words.findIndex(word => word.start >= operation.time);
        if (index <= 0) throw new Error('Place the playhead between words inside the segment');
        const words = segment.words.splice(index); next.segments.push(makeSegment(words)); break;
      }
      case 'resizeSegment': {
        const segment = segmentById(operation.id), edge = operation.edge;
        if (!segment.words.length) { segment[edge] = operation.time; break; }
        if (!['start', 'end'].includes(edge) || !Number.isFinite(operation.time)) throw new Error('Invalid segment edge');
        const allWords = next.segments.flatMap(item => item.words).sort((a, b) => a.start - b.start);
        const candidates = allWords.filter(word => edge === 'start' ? word.start < segment.end : word.end > segment.start);
        const target = candidates.reduce((best, word) => Math.abs(word[edge] - operation.time) < Math.abs(best[edge] - operation.time) ? word : best, candidates[0]);
        const start = edge === 'start' ? target.start : segment.start, end = edge === 'end' ? target.end : segment.end;
        const owned = allWords.filter(word => word.start >= start && word.end <= end);
        if (!owned.length) throw new Error('A segment edge must include at least one word');
        const oldWords = segment.words, ownedIds = new Set(owned.map(word => word.id));
        for (const other of next.segments) if (other !== segment) other.words = other.words.filter(word => !ownedIds.has(word.id));
        const released = oldWords.filter(word => !ownedIds.has(word.id));
        if (released.length) {
          const left = released.filter(word => word.end <= start), right = released.filter(word => word.start >= end);
          for (const words of [left, right]) if (words.length) {
            const neighbors = next.segments.filter(item => item !== segment && item.words.length && (words === left ? item.end <= segment.start : item.start >= segment.end));
            const neighbor = words === left ? neighbors.at(-1) : neighbors[0];
            if (neighbor) neighbor.words.push(...words); else next.segments.push(makeSegment(words));
          }
        }
        next.segments = next.segments.filter(item => item === segment || item.words.length || !(item.start < end && item.end > start));
        segment.words = owned; break;
      }
      case 'addIgnore':
        next.ignoreSections.push({ id: randomUUID(), start: operation.start, end: operation.end }); break;
      case 'updateIgnore': {
        const section = next.ignoreSections.find(item => item.id === operation.id);
        if (!section) throw new Error('Ignore section no longer exists');
        section.start = operation.start; section.end = operation.end; break;
      }
      case 'deleteIgnore':
        if (!next.ignoreSections.some(item => item.id === operation.id)) throw new Error('Ignore section no longer exists');
        next.ignoreSections = next.ignoreSections.filter(item => item.id !== operation.id); break;
      default: throw new Error('Unknown transcript editing operation');
    }
    next.revision++; next.refreshSegments(); next.validateStudio(); return next;
  }
}
