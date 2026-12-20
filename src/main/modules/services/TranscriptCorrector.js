import { dirname } from 'node:path';
import { Storage } from '../Storage.js';
import { Transcript } from '../models/Transcript.js';
import { TranscriptCorrections } from '../models/TranscriptCorrections.js';
import { Edits } from '../models/Edits.js';

export class TranscriptCorrector {
  #storage;
  constructor(storage) { this.#storage = storage; }
  static fromObject({ storage = Storage.fromObject() } = {}) { return new TranscriptCorrector(storage); }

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
