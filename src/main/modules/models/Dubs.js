import { randomUUID } from 'node:crypto';

export class Dubs {
  constructor(record) { this.record = structuredClone(record); }
  static fromObject(record = {}) {
    if (record.schema_version !== undefined && ![1, 2].includes(record.schema_version)) throw new Error('Unsupported dub workspace');
    const dubs = (record.dubs ?? []).map(dub => {
      if (dub.takes) return dub;
      const takeId = `legacy-${dub.editId}`;
      return { editId: dub.editId, segmentId: dub.segmentId, editFingerprint: dub.editFingerprint, selectedTakeId: takeId,
        settings: { fit: 'phrase', exag: .5, cfg: .5 }, takes: [{ id: takeId, createdAt: new Date().toISOString(), legacy: true,
          path: dub.path, duration: dub.duration, text: '', words: [], waveform: [], warnings: ['Imported legacy dub'],
          blocks: [{ id: `legacy-block-${dub.editId}`, start: dub.start, sourceStart: 0, sourceEnd: dub.duration, speed: 1, fadeIn: Math.min(.02, dub.duration / 2), fadeOut: Math.min(.02, dub.duration / 2), gain: 1 }] }] };
    });
    return new Dubs({ schema_version: 2, revision: record.revision ?? 0, dubs });
  }
  toObject() { return structuredClone(this.record); }
  get revision() { return this.record.revision; }
  get dubs() { return this.record.dubs; }
  selected(editId) { const dub = this.dubs.find(dub => dub.editId === editId); return dub?.takes.find(take => take.id === dub.selectedTakeId); }
  blocks(enabledIds) {
    return this.dubs.filter(dub => !enabledIds || enabledIds.has(dub.editId)).flatMap(dub => {
      const take = this.selected(dub.editId);
      return (take?.blocks ?? []).map(block => ({ ...block, editId: dub.editId, takeId: take.id, path: take.path, end: block.start + (block.sourceEnd - block.sourceStart) / block.speed }));
    });
  }
  validate(transcript, edits) {
    const ids = new Set();
    for (const dub of this.dubs) {
      if (!edits.edits.some(edit => edit.id === dub.editId)) throw new Error('Dub refers to a missing edit');
      if (ids.has(dub.editId)) throw new Error('Duplicate dub edit'); ids.add(dub.editId);
      if (dub.takes.length && !this.selected(dub.editId)) throw new Error('Selected take is missing');
      const takeIds = new Set();
      for (const take of dub.takes) {
        if (takeIds.has(take.id)) throw new Error('Duplicate take'); takeIds.add(take.id);
        const blockIds = new Set();
        for (const block of take.blocks) {
          if (blockIds.has(block.id)) throw new Error('Duplicate block'); blockIds.add(block.id);
          if (![block.start, block.sourceStart, block.sourceEnd, block.speed, block.fadeIn, block.fadeOut, block.gain].every(Number.isFinite) ||
              block.start < 0 || block.sourceStart < 0 || block.sourceEnd <= block.sourceStart || block.sourceEnd > take.duration + .0001 || block.speed <= 0 ||
              block.fadeIn < 0 || block.fadeOut < 0 || block.gain < 0) throw new Error('Invalid dub trim, speed, fade, or volume');
          if (block.autoGain !== undefined && (!Number.isFinite(block.autoGain) || block.autoGain < 0)) throw new Error('Invalid automatic dub level');
          const duration = (block.sourceEnd - block.sourceStart) / block.speed;
          if (block.start + duration > transcript.duration + .0001) throw new Error('Dub extends beyond the movie');
          if (block.fadeIn + block.fadeOut > duration + .0001) throw new Error('Fades must fit inside the dub block');
          if (transcript.ignoreSections.some(section => block.start < section.end - .0001 && block.start + duration > section.start + .0001)) throw new Error('Dub cannot overlap an ignore section');
        }
        const sorted = [...take.blocks].sort((a, b) => a.start - b.start);
        for (let i = 1; i < sorted.length; i++) if (sorted[i].start < sorted[i - 1].start + (sorted[i - 1].sourceEnd - sorted[i - 1].sourceStart) / sorted[i - 1].speed - .0001) throw new Error('Dub blocks cannot overlap');
      }
    }
    const active = this.blocks(new Set(edits.approved().map(edit => edit.id))).sort((a, b) => a.start - b.start);
    for (let i = 1; i < active.length; i++) if (active[i].start < active[i - 1].end - .0001) throw new Error('Dub blocks cannot overlap. The previous arrangement has been kept.');
    return this;
  }
  changed(change, transcript, edits) {
    const next = Dubs.fromObject(this.toObject());
    const edit = edits.edits.find(edit => edit.id === change.editId);
    if (!edit) throw new Error('Unknown edit');
    let dub = next.dubs.find(dub => dub.editId === edit.id);
    if (!dub && change.type === 'settings') { dub = { editId: edit.id, segmentId: edit.segmentId, takes: [], settings: {}, selectedTakeId: null }; next.dubs.push(dub); }
    if (!dub) throw new Error('Generate a take first');
    if (change.type === 'settings') {
      const settings = { ...dub.settings, ...change.settings };
      if (!['phrase', 'words'].includes(settings.fit) || ![settings.exag, settings.cfg].every(value => Number.isFinite(value) && value >= 0)) throw new Error('Invalid generation settings');
      dub.settings = settings;
    } else if (change.type === 'take') {
      if (!dub.takes.some(take => take.id === change.takeId)) throw new Error('Unknown take');
      dub.selectedTakeId = change.takeId;
    } else {
      const take = next.selected(edit.id), block = change.type === 'place' ? take.unplacedBlocks?.[0] : take.blocks.find(block => block.id === change.blockId);
      if (!block) throw new Error('Unknown dub block');
      if (change.type === 'block' || change.type === 'place') {
        for (const key of ['start', 'sourceStart', 'sourceEnd', 'speed', 'fadeIn', 'fadeOut', 'gain']) if (change[key] !== undefined) block[key] = change[key];
        const duration = (block.sourceEnd - block.sourceStart) / block.speed;
        if (duration > 0 && block.fadeIn + block.fadeOut > duration && change.fadeIn === undefined && change.fadeOut === undefined) { const ratio = duration / (block.fadeIn + block.fadeOut); block.fadeIn *= ratio; block.fadeOut *= ratio; }
        if (change.type === 'place') { take.blocks = [block]; delete take.unplacedBlocks; take.warnings = take.warnings.filter(warning => !warning.startsWith('Recording kept without placement:')); }
      } else if (change.type === 'delete') take.blocks = take.blocks.filter(item => item.id !== block.id);
      else if (change.type === 'split') {
        const point = block.sourceStart + (change.time - block.start) * block.speed;
        if (!Number.isFinite(point) || point <= block.sourceStart + .00001 || point >= block.sourceEnd - .00001) throw new Error('Choose a split point inside the block');
        const right = { ...block, id: randomUUID(), start: change.time, sourceStart: point, fadeIn: 0 };
        block.sourceEnd = point; block.fadeOut = 0;
        block.fadeIn = Math.min(block.fadeIn, change.time - block.start);
        right.fadeOut = Math.min(right.fadeOut, (right.sourceEnd - right.sourceStart) / right.speed);
        take.blocks.push(right);
      } else throw new Error('Unknown dub operation');
    }
    next.record.revision++; return next.validate(transcript, edits);
  }
  static neighborhoods(transcript, edits, blocks = []) {
    const windows = edits.edits.map(edit => {
      let start = Math.max(0, edit.start - 30), end = Math.min(transcript.duration, edit.end + 30);
      for (const block of blocks.filter(block => block.editId === edit.id)) { start = Math.min(start, block.start); end = Math.max(end, block.end); }
      for (const segment of transcript.segments) { if (segment.start < start && segment.end > start) start = segment.start; if (segment.start < end && segment.end > end) end = segment.end; }
      return { start, end };
    }).sort((a, b) => a.start - b.start);
    return windows.reduce((merged, window) => { if (merged.length && window.start <= merged.at(-1).end) merged.at(-1).end = Math.max(merged.at(-1).end, window.end); else merged.push(window); return merged; }, []);
  }
}
