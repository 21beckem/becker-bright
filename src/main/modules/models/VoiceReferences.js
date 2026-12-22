import { randomUUID } from 'node:crypto';

export class VoiceReferences {
  constructor(record) { this.record = structuredClone(record); }
  static fromObject(record = {}) {
    if (record.schema_version !== undefined && record.schema_version !== 1) throw new Error('Unsupported voice-reference workspace');
    return new VoiceReferences({ schema_version: 1, references: record.references ?? [], assignments: record.assignments ?? {}, auditions: record.auditions ?? {} });
  }
  toObject() { return structuredClone(this.record); }
  selection(editId) {
    const assignment = this.record.assignments[editId];
    if (!assignment) return { segmentIds: [], repeat: 1 };
    if (assignment.referenceId) {
      const named = this.record.references.find(reference => reference.id === assignment.referenceId);
      if (!named) throw new Error('Named reference is missing');
      return { ...structuredClone(named), referenceId: named.id };
    }
    return structuredClone(assignment);
  }
  static fingerprint(selection) { return JSON.stringify([selection.segmentIds, selection.repeat, selection.legacyPath ?? null]); }
  changed(change, transcript, editIds) {
    const next = VoiceReferences.fromObject(this.toObject());
    next.record.auditions = {};
    if (!editIds.includes(change.editId)) throw new Error('Unknown edit');
    const current = next.selection(change.editId);
    if (change.type === 'select') {
      const selection = { segmentIds: change.segmentIds, repeat: change.repeat ?? current.repeat ?? 1 };
      if (!Array.isArray(selection.segmentIds) || new Set(selection.segmentIds).size !== selection.segmentIds.length ||
          selection.segmentIds.some(id => !transcript.segments.some(segment => segment.id === id)) || !Number.isInteger(selection.repeat) || selection.repeat < 1 || selection.repeat > 100) throw new Error('Invalid reference selections or repeat count');
      selection.segmentIds = transcript.segments.filter(segment => selection.segmentIds.includes(segment.id)).map(segment => segment.id);
      if (current.referenceId) {
        const named = next.record.references.find(reference => reference.id === current.referenceId);
        Object.assign(named, selection); delete named.legacyPath; named.revision++;
      } else next.record.assignments[change.editId] = selection;
    } else if (change.type === 'name') {
      const name = change.name?.trim();
      if (!name || name.length > 120 || !current.segmentIds.length) throw new Error('Select reference segments and enter a name');
      if (next.record.references.some(reference => reference.name.toLowerCase() === name.toLowerCase())) throw new Error('That reference name already exists. Select it from the list instead.');
      const named = { id: randomUUID(), name, segmentIds: current.segmentIds, repeat: current.repeat, revision: 0 };
      next.record.references.push(named); next.record.assignments[change.editId] = { referenceId: named.id };
    } else if (change.type === 'use') {
      const named = next.record.references.find(reference => reference.id === change.referenceId);
      if (!named) throw new Error('Unknown named reference');
      next.record.assignments[change.editId] = change.link ? { referenceId: named.id } : { segmentIds: [...named.segmentIds], repeat: named.repeat, ...(named.legacyPath ? { legacyPath: named.legacyPath } : {}) };
    } else if (change.type === 'unlink') {
      next.record.assignments[change.editId] = { segmentIds: change.keep ? current.segmentIds : [], repeat: change.keep ? current.repeat : 1, ...(change.keep && current.legacyPath ? { legacyPath: current.legacyPath } : {}) };
    } else throw new Error('Unknown reference operation');
    return next;
  }
  resolved(editId, transcript) {
    const selection = this.selection(editId);
    const ranges = selection.segmentIds.map(id => {
      const segment = transcript.segments.find(segment => segment.id === id);
      if (!segment) throw new Error('A selected reference segment was removed. Choose the reference again.');
      return { segmentId: id, start: segment.start, end: segment.end };
    });
    return { ...selection, ranges, fingerprint: JSON.stringify([ranges, selection.repeat, selection.legacyPath]) };
  }
}
