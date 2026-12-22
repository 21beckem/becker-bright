import { dirname } from 'node:path';
import { Storage } from '../Storage.js';
import { Transcript } from '../models/Transcript.js';
import { TranscriptCorrections } from '../models/TranscriptCorrections.js';
import { Edits } from '../models/Edits.js';

export class TranscriptCorrector {
  #storage;
  constructor(storage) { this.#storage = storage; }
  static fromObject({ storage = Storage.fromObject() } = {}) { return new TranscriptCorrector(storage); }

  prepareWorkingChange(before, after, edits, dubs, confirmClear = false) {
    const changedSegments = new Set([...before.segments, ...after.segments].filter(segment => {
      const old = before.segments.find(item => item.id === segment.id), next = after.segments.find(item => item.id === segment.id);
      return !old || !next || JSON.stringify(old) !== JSON.stringify(next);
    }).map(segment => segment.id));
    const oldWords = new Map(before.segments.flatMap(segment => segment.words).map(word => [word.id, word]));
    const newWords = new Map(after.segments.flatMap(segment => segment.words).map(word => [word.id, word]));
    const changedWords = new Set([...oldWords.keys(), ...newWords.keys()].filter(id => JSON.stringify(oldWords.get(id)) !== JSON.stringify(newWords.get(id))));
    const affected = edits.edits.filter(edit => {
      if (edit.scope === 'segment' || !Array.isArray(edit.wordIds) || !edit.wordIds.length) return changedSegments.has(edit.segmentId);
      const segment = after.segments.find(segment => segment.id === edit.segmentId);
      if (!segment || edit.wordIds.some(id => changedWords.has(id))) return true;
      const positions = edit.wordIds.map(id => segment.words.findIndex(word => word.id === id));
      return positions.some((position, index) => position < 0 || position !== positions[0] + index);
    });
    const removedIds = new Set(affected.map(edit => edit.id));
    const removedDubs = dubs.dubs.filter(dub => removedIds.has(dub.editId) || (!edits.edits.some(edit => edit.id === dub.editId) && changedSegments.has(dub.segmentId)) ||
      dub.takes?.some(take => take.blocks.some(block => after.ignoreSections.some(section => block.start < section.end && block.start + (block.sourceEnd - block.sourceStart) / block.speed > section.start))));
    if ((affected.length || removedDubs.length) && !confirmClear) {
      const error = new Error(`This change removes ${affected.length} dependent edit(s) and ${removedDubs.length} dub(s). This cannot be undone. Continue?`);
      error.code = 'DEPENDENCIES_EXIST'; throw error;
    }
    return { edits: { ...edits, ...(edits.schema_version === 2 ? { revision: edits.revision + 1, planningWarnings: (edits.planningWarnings ?? []).filter(warning => warning.wordIds?.length ? !warning.wordIds.some(id => changedWords.has(id)) : !changedSegments.has(warning.segmentId)) } : {}), edits: edits.edits.filter(edit => !removedIds.has(edit.id)) },
      dubs: { ...dubs, ...(dubs.schema_version === 2 ? { revision: dubs.revision + 1 } : {}), dubs: dubs.dubs.filter(dub => !removedDubs.includes(dub)) },
      cleared: affected.length + removedDubs.length,
      warning: changedSegments.size && dubs.dubs.length ? 'Transcript changed. Check any other dubs or voice references that use this dialogue.' : null };
  }

  async correct({ sourcePath, correctionsPath, changes, editsPath, dubsPath }) {
    const paths = [sourcePath, correctionsPath, editsPath, dubsPath].filter(Boolean);
    for (let i = 0; i < paths.length; i++) for (let j = i + 1; j < paths.length; j++) {
      if (await this.#storage.sameFile(paths[i], paths[j])) throw new Error('Source, correction, edit and dub files must have distinct paths');
    }
    const original = Transcript.fromObject(await this.#storage.readJson(sourcePath));
    const previous = await this.#storage.exists(correctionsPath)
      ? await TranscriptCorrections.load(correctionsPath, this.#storage)
      : TranscriptCorrections.fromObject({ transcript: original, storage: this.#storage });
    const before = previous.apply(original);
    const next = previous.update(original, changes);
    const after = next.apply(original);
    const affectedSegmentIds = after.segments.filter((segment, index) => Transcript.segmentFingerprint(segment) !== Transcript.segmentFingerprint(before.segments[index])).map(segment => segment.id);
    const edits = editsPath && await this.#storage.exists(editsPath) ? Edits.fromObject(await this.#storage.readJson(editsPath)) : null;
    const dubRecord = dubsPath && await this.#storage.exists(dubsPath) ? await this.#storage.readJson(dubsPath) : null;
    if (dubRecord && !Array.isArray(dubRecord.dubs)) throw new TypeError('Invalid dub record');
    const affectedEditIds = new Set(edits?.edits.filter(edit => affectedSegmentIds.includes(edit.segmentId)).map(edit => edit.id) ?? []);
    if (affectedSegmentIds.length) {
      if (edits) await this.#storage.writeJson(editsPath, edits.invalidate(affectedSegmentIds).toObject());
      if (dubRecord) await this.#storage.writeJson(dubsPath, { ...dubRecord, dubs: dubRecord.dubs.map(dub =>
        affectedSegmentIds.includes(dub.segmentId) || affectedEditIds.has(dub.editId) || (!edits && !dub.segmentId)
          ? { ...dub, stale: true, staleReason: 'Transcript corrected' } : dub) });
    }
    await this.#storage.ensureDirectory(dirname(correctionsPath));
    await next.save(correctionsPath);
    return { corrections: next, transcript: after, affectedSegmentIds };
  }
}
