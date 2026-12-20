import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Storage } from '../modules/Storage.js';
import { Transcript } from '../modules/models/Transcript.js';
import { TranscriptCorrections } from '../modules/models/TranscriptCorrections.js';
import { Edits } from '../modules/models/Edits.js';
import { TranscriptCorrector } from '../modules/services/TranscriptCorrector.js';
import { PhraseReplacer } from '../modules/services/PhraseReplacer.js';
import { Transcriber } from '../modules/services/Transcriber.js';

const input = () => Transcript.fromObject({ schema_version: 1, segments: [
  { id: 'one', start: 1, end: 2, text: 'Damn cold.', speaker_confidence: 0.8, speaker: 'A',
    words: [{ word: 'Damn', start: 1, end: 1.5, score: 0.75 }, { word: 'cold.', start: 1.5, end: 2, score: 0.9 }] },
  { id: 'two', start: 3, end: 4, text: 'Fine.', words: [] },
] });

test('corrections preserve original data and clear obsolete alignment', () => {
  const source = input(), original = source.toObject(), storage = Storage.fromObject();
  const base = TranscriptCorrections.fromObject({ transcript: source, storage });
  const updated = base.update(source, [{ segmentId: 'one', text: 'Damp cold.', start: 0.9 }]);
  const corrected = updated.apply(source);
  assert.equal(corrected.segments[0].text, 'Damp cold.');
  assert.deepEqual(corrected.segments[0].words, []);
  assert.equal(corrected.segments[0].speaker_confidence, 0.8);
  assert.deepEqual(source.toObject(), original);
  const replacer = PhraseReplacer.fromObject({ table: { mild: { damn: 'wow' } }, categories: ['mild'] });
  assert.deepEqual(replacer.proposals(corrected), []);
  const next = updated.update(source, [{ segmentId: 'two', end: 4.5 }]);
  assert.equal(next.apply(source).segments[0].text, 'Damp cold.');
  assert.equal(next.toObject().revision, 2);
});

test('manual word timing is validated and must match the corrected text', () => {
  const source = input(), base = TranscriptCorrections.fromObject({ transcript: source, storage: Storage.fromObject() });
  for (const change of [
    { segmentId: 'unknown', text: 'Missing.' },
    { segmentId: 'one', start: -1 },
    { segmentId: 'one', end: 0.1 },
    { segmentId: 'one', words: [{ word: 'Damn', start: 0, end: 1.5 }, { word: 'cold.', start: 1.5, end: 2 }] },
    { segmentId: 'one', text: 'Changed.', words: [{ word: 'Old.', start: 1, end: 2 }] },
  ]) assert.throws(() => base.update(source, [change]));
  assert.throws(() => base.update(source, [{ segmentId: 'one', text: 'A.' }, { segmentId: 'one', text: 'B.' }]));
  const corrected = base.update(source, [{ segmentId: 'one', text: 'Damp cold.', words: [{ word: 'Damp', start: 1, end: 1.5 }, { word: 'cold.', start: 1.5, end: 2 }] }]);
  assert.equal(corrected.apply(source).segments[0].words[0].word, 'Damp');
  const different = input(); different.segments[0].text = 'Different source';
  assert.throws(() => corrected.apply(different), /different source/);
});

test('saved corrections invalidate affected artifacts and explicit review cannot reuse old dubs', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'becker-corrections-'));
  const storage = Storage.fromObject({ root: directory });
  try {
    const sourcePath = join(directory, 'transcript.json'), correctionsPath = join(directory, 'corrections.json');
    const editsPath = join(directory, 'edits.json'), dubsPath = join(directory, 'dubs.json');
    await storage.writeJson(sourcePath, input().toObject());
    const sourceBytes = await readFile(sourcePath);
    const edits = Edits.fromObject({ edits: [{ id: 'edit-one', segmentId: 'one', status: 'approved', original: 'Damn cold.', replacement: 'Very cold.', start: 1, end: 2, sourceFingerprint: Transcript.segmentFingerprint(input().segments[0]) }] });
    await storage.writeJson(editsPath, edits.toObject());
    const dub = { editId: 'edit-one', segmentId: 'one', editFingerprint: Edits.editFingerprint(edits.edits[0]), path: 'take.wav' };
    await storage.writeJson(dubsPath, { dubs: [dub] });
    const result = await TranscriptCorrector.fromObject({ storage }).correct({ sourcePath, correctionsPath, editsPath, dubsPath, changes: [{ segmentId: 'one', text: 'Damp cold.' }] });
    assert.deepEqual(result.affectedSegmentIds, ['one']);
    assert.deepEqual(await readFile(sourcePath), sourceBytes);
    const saved = Edits.fromObject(await storage.readJson(editsPath));
    assert.equal(saved.edits[0].status, 'approved');
    assert.equal(saved.edits[0].replacement, 'Very cold.');
    assert.equal(saved.edits[0].stale, true);
    assert.equal((await storage.readJson(dubsPath)).dubs[0].stale, true);
    const corrected = await Transcriber.fromObject().load(sourcePath, correctionsPath);
    assert.equal(corrected.segments[0].text, 'Damp cold.');
    assert.throws(() => saved.approved(), /explicit review/);
    assert.throws(() => saved.review('edit-one', { status: 'approved' }, corrected), /Explicit start/);
    const reviewed = saved.review('edit-one', { status: 'approved', start: 1, end: 2, replacement: 'Quite cold.' }, corrected);
    assert.equal(reviewed.approved().length, 1);
    assert.throws(() => reviewed.assertDubs([dub]), /stale or unverified/);
    reviewed.assertDubs([{ ...dub, editFingerprint: Edits.editFingerprint(reviewed.edits[0]) }]);
    await assert.rejects(TranscriptCorrector.fromObject({ storage }).correct({ sourcePath, correctionsPath: sourcePath, changes: [{ segmentId: 'one', text: 'Overwrite.' }] }), /distinct paths/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('failure invalidating edits does not commit transcript corrections', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'becker-corrections-failure-'));
  const storage = Storage.fromObject({ root: directory });
  try {
    const sourcePath = join(directory, 'transcript.json'), editsPath = join(directory, 'edits.json'), correctionsPath = join(directory, 'corrections.json');
    await storage.writeJson(sourcePath, input().toObject());
    await storage.writeJson(editsPath, { edits: [{ id: 'one', segmentId: 'one', status: 'approved' }] });
    storage.writeJson = async () => { throw new Error('Write failed'); };
    await assert.rejects(TranscriptCorrector.fromObject({ storage }).correct({ sourcePath, editsPath, correctionsPath, changes: [{ segmentId: 'one', text: 'Damp cold.' }] }), /Write failed/);
    assert.equal(await storage.exists(correctionsPath), false);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
