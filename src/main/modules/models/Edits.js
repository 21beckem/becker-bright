import { Transcript } from './Transcript.js';
import { createHash, randomUUID } from 'node:crypto';

export class Edits {
  constructor(edits, source, studio = null) { this.edits = structuredClone(edits); this.source = structuredClone(source); this.studio = studio ? structuredClone(studio) : null; }
  static fromObject(value = {}) {
    if (!Array.isArray(value.edits ?? [])) throw new TypeError('Invalid edits');
    return new Edits(value.edits ?? [], value.source ?? null, value.schema_version === 2 ? { revision: value.revision, enabledCategories: value.enabledCategories, planningWarnings: value.planningWarnings ?? [] } : null);
  }
  approved() {
    if (this.studio) return this.edits.filter(edit => edit.categories.some(category => this.studio.enabledCategories.includes(category)));
    if (this.edits.some(edit => edit.status === 'approved' && (edit.stale || edit.unresolved))) throw new Error('Approved edits with stale data or unresolved warnings require explicit review');
    return this.edits.filter(edit => edit.status === 'approved');
  }
  invalidate(segmentIds, reason = 'Transcript corrected') {
    return Edits.fromObject({ source: this.source, edits: this.edits.map(edit => segmentIds.includes(edit.segmentId) ? { ...edit, stale: true, staleReason: reason } : edit) });
  }
  reconcile(transcript) {
    if (this.studio) { this.validateStudio(transcript); return Edits.fromObject(this.toObject()); }
    const byId = new Map(transcript.segments.map(segment => [segment.id, segment]));
    return Edits.fromObject({ source: this.source, edits: this.edits.map(edit => {
      const segment = byId.get(edit.segmentId);
      return !segment || !edit.sourceFingerprint || edit.sourceFingerprint !== Transcript.segmentFingerprint(segment)
        ? { ...edit, stale: true, staleReason: 'Source transcript changed or was not recorded' } : edit;
    }) });
  }
  review(id, decision, transcript) {
    if (this.studio) throw new Error('Studio edits have no approval gate. Use Edit View to change replacement wording.');
    if (!['approved', 'rejected'].includes(decision.status)) throw new TypeError('Review status must be approved or rejected');
    const edits = this.reconcile(transcript).edits;
    const edit = edits.find(item => item.id === id);
    if (!edit) throw new Error(`Unknown edit: ${id}`);
    if (decision.status === 'rejected') { edit.status = 'rejected'; return Edits.fromObject({ source: this.source, edits }); }
    const segment = transcript.segments.find(item => item.id === edit.segmentId);
    if (!segment) throw new Error('The edit segment no longer exists');
    if (edit.stale && (!Number.isFinite(decision.start) || !Number.isFinite(decision.end))) throw new Error('Explicit start and end are required to approve a stale edit');
    const start = decision.start ?? edit.start, end = decision.end ?? edit.end;
    const replacement = decision.replacement ?? edit.replacement;
    if (typeof replacement !== 'string' || !replacement.trim() || !Number.isFinite(start) || !Number.isFinite(end) || start < segment.start || end > segment.end || end <= start) throw new TypeError('Review requires text and a valid window within the corrected segment');
    Object.assign(edit, { status: 'approved', replacement, start, end, stale: false, unresolved: false,
      warnings: [], sourceFingerprint: Transcript.segmentFingerprint(segment), sourceText: segment.text });
    delete edit.staleReason;
    return Edits.fromObject({ source: this.source, edits });
  }
  static editFingerprint(edit) {
    return createHash('sha256').update(JSON.stringify([edit.id, edit.segmentId, edit.start, edit.end, edit.replacement, edit.reference ?? null, edit.sourceFingerprint ?? null])).digest('hex');
  }
  assertDubs(dubs, ignoreSections = []) {
    const approved = this.approved();
    const applicable = this.applicableDubs(dubs);
    for (const dub of applicable) {
      const edit = approved.find(item => item.id === dub.editId);
      if (!edit || dub.stale || !dub.editFingerprint || dub.editFingerprint !== Edits.editFingerprint(edit)) throw new Error(`Dub ${dub.editId} is stale or unverified; review and regenerate it`);
      if (ignoreSections.some(section => dub.start < section.end && dub.start + dub.duration > section.start)) throw new Error('A dub overlaps an ignored region; adjust or remove it before patching');
    }
    for (const edit of approved) if (!applicable.some(dub => dub.editId === edit.id)) throw new Error(`Missing dub for edit ${edit.id}`);
  }
  applicableDubs(dubs) {
    if (!this.studio) return dubs;
    const active = new Set(this.approved().map(edit => edit.id));
    const disabled = new Set(this.edits.filter(edit => !active.has(edit.id)).map(edit => edit.id));
    return dubs.filter(dub => !disabled.has(dub.editId));
  }
  get compositionFingerprint() { return JSON.stringify(this.approved().map(edit => [edit.id, Edits.editFingerprint(edit)]).sort((a, b) => a[0].localeCompare(b[0]))); }
  withSource(source) { return Edits.fromObject({ ...this.toObject(), source }); }
  toObject() { return { edits: structuredClone(this.edits), ...(this.source ? { source: structuredClone(this.source) } : {}), ...(this.studio ? { schema_version: 2, ...structuredClone(this.studio) } : {}) }; }

  static categories() { return [{ id: 'strong', name: 'Strong language' }, { id: 'mild', name: 'Mild language' }, { id: 'religious', name: 'Religious language' }, { id: 'topic', name: 'Sexual content' }, { id: 'manual', name: 'Manual' }]; }
  static validateCategories(categories) {
    const known = new Set(Edits.categories().map(category => category.id));
    if (!Array.isArray(categories) || new Set(categories).size !== categories.length || categories.some(category => !known.has(category))) throw new Error('Choose valid, unique filter categories');
  }
  static coverage(transcript, segmentId, scope, wordIds) {
    const segment = transcript.segments.find(segment => segment.id === segmentId);
    if (!segment?.words.length) throw new Error('Select words in a nonempty source segment');
    if (!['segment', 'words'].includes(scope)) throw new Error('Edit scope must be a segment or consecutive words');
    if (scope === 'segment' && wordIds !== undefined && (!Array.isArray(wordIds) || wordIds.length !== segment.words.length || segment.words.some(word => !wordIds.includes(word.id)))) throw new Error('A whole-segment edit must cover all its source words');
    let words = segment.words;
    if (scope === 'words') {
      if (!Array.isArray(wordIds) || !wordIds.length || new Set(wordIds).size !== wordIds.length) throw new Error('Select unique source words');
      words = segment.words.filter(word => wordIds.includes(word.id));
      if (words.length !== wordIds.length) throw new Error('An edit must stay within one segment');
      const first = segment.words.indexOf(words[0]);
      if (!words.every((word, index) => segment.words[first + index] === word)) throw new Error('An edit must cover consecutive words');
    }
    return { segment, words };
  }
  static forStudio({ record = {}, transcript, enabledCategories = ['strong', 'mild', 'topic', 'manual'] }) {
    if (record.schema_version !== undefined && ![1, 2].includes(record.schema_version)) throw new Error('Unsupported saved edits version');
    if (record.schema_version === 2) { const result = Edits.fromObject(record); result.validateStudio(transcript); return result; }
    const result = Edits.fromObject({ schema_version: 2, revision: 0, enabledCategories, planningWarnings: [], source: record.source, edits: [] });
    for (const saved of record.edits ?? []) {
      if (saved.status === 'rejected') { result.studio.planningWarnings.push({ id: randomUUID(), code: 'IMPORTED_REJECTED_EDIT', reason: 'A previously rejected edit was not activated.', segmentId: saved.segmentId, wordIds: [] }); continue; }
      const segment = transcript.segments.find(segment => segment.id === saved.segmentId);
      if (!segment) throw new Error('An existing edit has no source segment. Correct its source before opening Edit View.');
      const words = segment.words.filter(word => word.start < saved.end && word.end > saved.start);
      if (!words.length) throw new Error('An existing edit has no source words. Correct its source before opening Edit View.');
      const categories = (saved.categories ?? []).filter(category => Edits.categories().some(known => known.id === category));
      result.edits.push({ ...structuredClone(saved), id: saved.id ?? randomUUID(), scope: ['line', 'segment'].includes(saved.scope) ? 'segment' : 'words',
        wordIds: words.map(word => word.id), categories: categories.length ? categories : ['manual'], status: 'approved', legacyWindow: true,
        warnings: [...(saved.warnings ?? []), ...(saved.status === 'rejected' ? ['IMPORTED_REJECTED_EDIT'] : []), ...(saved.stale ? ['IMPORTED_SOURCE_WARNING'] : [])] });
    }
    result.validateStudio(transcript); return result;
  }
  validateStudio(transcript) {
    if (!this.studio || !Number.isInteger(this.studio.revision) || this.studio.revision < 0 || !Array.isArray(this.studio.planningWarnings)) throw new Error('Invalid saved Studio edits');
    Edits.validateCategories(this.studio.enabledCategories);
    const ids = new Set(), occupied = new Set();
    for (const edit of this.edits) {
      if (typeof edit.id !== 'string' || !edit.id || ids.has(edit.id)) throw new Error('Edit identities must be unique');
      ids.add(edit.id);
      if (typeof edit.replacement !== 'string' || !edit.replacement.trim()) throw new Error('Replacement dialogue cannot be empty; muting is deferred');
      Edits.validateCategories(edit.categories); if (!edit.categories.length) throw new Error('Assign at least one category to each edit');
      const { words } = Edits.coverage(transcript, edit.segmentId, edit.scope, edit.wordIds);
      if (JSON.stringify(words.map(word => word.id)) !== JSON.stringify(edit.wordIds)) throw new Error('Saved edit coverage does not match its source');
      if (!Number.isFinite(edit.start) || !Number.isFinite(edit.end) || edit.start < 0 || edit.end <= edit.start || edit.end > transcript.duration) throw new Error('Invalid edit timing');
      if (!edit.legacyWindow && (edit.start !== words[0].start || edit.end !== words.at(-1).end)) throw new Error('Edit timing must follow its source words');
      if (transcript.ignoreSections.some(section => edit.start < section.end && edit.end > section.start)) throw new Error('Edits cannot overlap ignored material');
      for (const word of words) { if (occupied.has(word.id)) throw new Error('These source words already belong to another edit'); occupied.add(word.id); }
    }
  }
  changed(transcript, change) {
    const next = Edits.fromObject(this.toObject());
    if (change.type === 'setCategories') { Edits.validateCategories(change.enabledCategories); next.studio.enabledCategories = [...change.enabledCategories]; }
    else if (change.type === 'add') {
      const { segment, words } = Edits.coverage(transcript, change.segmentId, change.scope, change.wordIds);
      next.edits.push({ id: randomUUID(), segmentId: segment.id, wordIds: words.map(word => word.id), scope: change.scope,
        start: words[0].start, end: words.at(-1).end, original: words.map(word => word.word).join(' '),
        replacement: change.replacement ?? words.map(word => word.word).join(' '), categories: change.categories ?? ['manual'],
        sourceText: segment.text, sourceFingerprint: Transcript.segmentFingerprint(segment), kind: 'manual', status: 'approved', warnings: [] });
    } else {
      const edit = next.edits.find(edit => edit.id === change.id);
      if (!edit) throw new Error('This edit no longer exists');
      if (change.type === 'delete') next.edits = next.edits.filter(item => item !== edit);
      else if (change.type === 'update') {
        if (change.replacement !== undefined && change.replacement !== edit.replacement) { edit.replacement = change.replacement; edit.warnings = []; edit.unresolved = false; }
        if (change.categories !== undefined) edit.categories = [...change.categories];
      } else throw new Error('Unknown edit operation');
    }
    next.studio.revision++; next.edits.sort((a, b) => a.start - b.start); next.validateStudio(transcript);
    const covered = new Set(next.edits.flatMap(edit => edit.wordIds));
    next.studio.planningWarnings = next.studio.planningWarnings.filter(warning => !warning.wordIds?.length || !warning.wordIds.every(id => covered.has(id)));
    return next;
  }
}
