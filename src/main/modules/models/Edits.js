import { Transcript } from './Transcript.js';
import { createHash } from 'node:crypto';

export class Edits {
  constructor(edits, source) { this.edits = structuredClone(edits); this.source = structuredClone(source); }
  static fromObject(value = {}) {
    if (!Array.isArray(value.edits ?? [])) throw new TypeError('Invalid edits');
    return new Edits(value.edits ?? [], value.source ?? null);
  }
  approved() {
    if (this.edits.some(edit => edit.status === 'approved' && (edit.stale || edit.unresolved))) throw new Error('Approved edits with stale data or unresolved warnings require explicit review');
    return this.edits.filter(edit => edit.status === 'approved');
  }
  invalidate(segmentIds, reason = 'Transcript corrected') {
    return Edits.fromObject({ source: this.source, edits: this.edits.map(edit => segmentIds.includes(edit.segmentId) ? { ...edit, stale: true, staleReason: reason } : edit) });
  }
  reconcile(transcript) {
    const byId = new Map(transcript.segments.map(segment => [segment.id, segment]));
    return Edits.fromObject({ source: this.source, edits: this.edits.map(edit => {
      const segment = byId.get(edit.segmentId);
      return !segment || !edit.sourceFingerprint || edit.sourceFingerprint !== Transcript.segmentFingerprint(segment)
        ? { ...edit, stale: true, staleReason: 'Source transcript changed or was not recorded' } : edit;
    }) });
  }
  review(id, decision, transcript) {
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
    for (const dub of dubs) {
      const edit = approved.find(item => item.id === dub.editId);
      if (!edit || dub.stale || !dub.editFingerprint || dub.editFingerprint !== Edits.editFingerprint(edit)) throw new Error(`Dub ${dub.editId} is stale or unverified; review and regenerate it`);
      if (ignoreSections.some(section => dub.start < section.end && dub.start + dub.duration > section.start)) throw new Error('A dub overlaps an ignored region; adjust or remove it before patching');
    }
    for (const edit of approved) if (!dubs.some(dub => dub.editId === edit.id)) throw new Error(`Missing dub for approved edit ${edit.id}`);
  }
  withSource(source) { return Edits.fromObject({ source, edits: this.edits }); }
  toObject() { return { edits: structuredClone(this.edits), ...(this.source ? { source: structuredClone(this.source) } : {}) }; }
}
