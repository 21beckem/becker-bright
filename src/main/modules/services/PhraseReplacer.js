import { readFile } from 'node:fs/promises';

export class PhraseReplacer {
  constructor(table, categories, contextWords) { Object.assign(this, { table, categories, contextWords }); }
  static fromObject({ table, categories = ['strong', 'mild'], contextWords = 2 }) { return new PhraseReplacer(table, categories, contextWords); }
  static async fromFile(path, options = {}) { return PhraseReplacer.fromObject({ table: JSON.parse(await readFile(path, 'utf8')), ...options }); }
  normalize(word) { return word.toLowerCase().replace('’', "'").replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, '').replace(/^'+|'+$/g, ''); }
  proposals(transcript) {
    const phrases = [];
    for (const category of this.categories) {
      if (!this.table[category]) throw new Error(`Unknown phrase category: ${category}`);
      for (const [original, replacement] of Object.entries(this.table[category])) phrases.push({ words: original.split(' '), replacement, category });
    }
    phrases.sort((a, b) => b.words.length - a.words.length);
    const edits = [];
    for (const segment of transcript.segments) {
      const words = segment.words?.length ? segment.words : segment.text.split(/\s+/).map(word => ({ word }));
      const tokens = words.map(item => item.word);
      const normalized = tokens.map(word => this.normalize(word));
      const hits = [];
      for (let index = 0; index < tokens.length;) {
        const matches = phrases.filter(item => item.words.every((word, offset) => normalized[index + offset] === word)), phrase = matches[0];
        if (phrase) { hits.push({ start: index, end: index + phrase.words.length, ...phrase, categories: [...new Set(matches.filter(item => item.words.length === phrase.words.length).map(item => item.category))] }); index += phrase.words.length; }
        else index++;
      }
      if (!hits.length) continue;
      const spans = [];
      for (const hit of hits) {
        const start = Math.max(0, hit.start - this.contextWords), end = Math.min(words.length, hit.end + this.contextWords);
        if (spans.length && start <= spans.at(-1).end) { spans.at(-1).end = Math.max(spans.at(-1).end, end); spans.at(-1).hits.push(hit); }
        else spans.push({ start, end, hits: [hit] });
      }
      if (!words.every(word => Number.isFinite(word.start) && Number.isFinite(word.end))) spans.splice(0, spans.length, { start: 0, end: words.length, hits });
      for (const span of spans) {
        const selected = words.slice(span.start, span.end);
        const timed = selected.every(item => Number.isFinite(item.start) && Number.isFinite(item.end));
        const start = timed ? selected[0].start : segment.start;
        const end = timed ? selected.at(-1).end : segment.end;
        const lower = timed ? span.start : 0, upper = timed ? span.end : tokens.length;
        const output = [];
        for (let i = lower; i < upper;) {
          const hit = hits.find(item => item.start === i);
          if (!hit) { output.push(tokens[i]); i++; continue; }
          const first = tokens[i], last = tokens[hit.end - 1];
          const prefix = first.match(/^[^A-Za-z0-9']*/)[0], suffix = last.match(/[^A-Za-z0-9']*$/)[0];
          let replacement = hit.replacement;
          if (first === first.toUpperCase()) replacement = replacement.toUpperCase();
          else if (/^[A-Z]/.test(first)) replacement = replacement[0].toUpperCase() + replacement.slice(1);
          output.push(prefix + replacement + suffix);
          i = hit.end;
        }
        edits.push({ segmentId: segment.id, start, end, original: tokens.slice(lower, upper).join(' '), replacement: output.join(' '), categories: [...new Set(span.hits.flatMap(hit => hit.categories))], reason: 'phrase table', kind: 'phrase', status: 'proposed' });
      }
    }
    return edits;
  }
  studioProposals(transcript) {
    return this.proposals(transcript).map(edit => ({ ...edit, scope: 'words',
      wordIds: transcript.segments.find(segment => segment.id === edit.segmentId).words.filter(word => word.start < edit.end && word.end > edit.start).map(word => word.id) }));
  }
  cleanText(text) {
    const phrases = [];
    for (const category of this.categories) for (const [original, replacement] of Object.entries(this.table[category] ?? {})) phrases.push({ original, replacement });
    phrases.sort((a, b) => b.original.split(' ').length - a.original.split(' ').length);
    const tokens = text.split(/\s+/), normalized = tokens.map(token => this.normalize(token)), result = [];
    for (let i = 0; i < tokens.length;) {
      const match = phrases.find(item => item.original.split(' ').every((word, offset) => normalized[i + offset] === word));
      if (!match) { result.push(tokens[i++]); continue; }
      const count = match.original.split(' ').length, first = tokens[i], last = tokens[i + count - 1];
      let replacement = match.replacement;
      if (first === first.toUpperCase()) replacement = replacement.toUpperCase();
      else if (/^[A-Z]/.test(first)) replacement = replacement[0].toUpperCase() + replacement.slice(1);
      result.push(first.match(/^[^A-Za-z0-9']*/)[0] + replacement + last.match(/[^A-Za-z0-9']*$/)[0]);
      i += count;
    }
    return result.join(' ');
  }
}
