import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { WebSocket } from 'ws';
import { Transcript } from '../modules/models/Transcript.js';
import { TranscriptCorrector } from '../modules/services/TranscriptCorrector.js';
import { Storage } from '../modules/Storage.js';
import { FFmpeg } from '../modules/FFmpeg.js';
import { Configuration } from '../modules/Configuration.js';
import { Orchestrator } from '../modules/Orchestrator.js';
import { ApplicationServer } from '../modules/ApplicationServer.js';
import { Communication } from '../modules/Communication.js';
import { Title } from '../modules/models/Title.js';
import { Edits } from '../modules/models/Edits.js';

const empty = () => Transcript.forStudio({ duration: 12 });
const add = (transcript, text, start, end) => transcript.changed({ type: 'addWord', text, start, end });

test('words own stable identities, enforce no overlap, and keep segment edges anchored', () => {
  let transcript = add(empty(), 'Hello', 1, 2);
  const segment = transcript.segments[0], id = segment.words[0].id;
  assert.equal(segment.start, 1); assert.equal(segment.end, 2);
  assert.throws(() => add(transcript, 'overlap', 1.5, 2.5), /boundary|overlap/);
  assert.throws(() => transcript.changed({ type: 'updateWord', id, text: 'two words' }), /one word/);
  transcript = transcript.changed({ type: 'updateWord', id, text: 'Hi', start: .5, end: 2.5 });
  assert.equal(transcript.segments[0].start, .5);
  assert.equal(transcript.segments[0].words[0].id, id);
  const restored = Transcript.forStudio({ record: JSON.parse(JSON.stringify(transcript.toStudioObject())) });
  assert.equal(restored.segments[0].words[0].id, id);
  transcript = transcript.changed({ type: 'deleteWord', id });
  assert.equal(transcript.segments[0].words.length, 0);
  assert.equal(transcript.segments[0].start, .5);
});

test('one-word segments merge, split, and transfer complete words without orphaning them', () => {
  let transcript = add(add(add(empty(), 'one', 1, 2), 'two', 3, 4), 'three', 5, 6);
  const allIds = transcript.segments.flatMap(segment => segment.words.map(word => word.id));
  const id = transcript.segments[1].id;
  transcript = transcript.changed({ type: 'resizeSegment', id, edge: 'start', time: 1 });
  assert.equal(transcript.segments.length, 2);
  assert.equal(transcript.segments[0].words.length, 2);
  transcript = transcript.changed({ type: 'mergeSegments', id, otherId: transcript.segments[1].id });
  assert.equal(transcript.segments.length, 1);
  transcript = transcript.changed({ type: 'splitSegment', id, time: 3 });
  assert.equal(transcript.segments.length, 2);
  assert.deepEqual(transcript.segments.flatMap(segment => segment.words.map(word => word.id)), allIds);
  transcript.validateStudio();
});

test('empty segment typing creates evenly spaced blocks; ignore regions reject overlap and edits preserve originals', () => {
  let transcript = empty().changed({ type: 'addSegment', start: 2, end: 5 });
  transcript = transcript.changed({ type: 'fillSegment', id: transcript.segments[0].id, text: 'A whole line.' });
  assert.deepEqual(transcript.segments[0].words.map(word => [word.word, word.start, word.end]), [['A', 2, 3], ['whole', 3, 4], ['line.', 4, 5]]);
  assert.throws(() => transcript.changed({ type: 'addIgnore', start: 4, end: 6 }), /overlap/);
  transcript = transcript.changed({ type: 'addIgnore', start: 6, end: 8 });
  assert.throws(() => add(transcript, 'ignored', 7, 7.5), /overlap/);
  assert.throws(() => transcript.changed({ type: 'updateWord', id: transcript.segments[0].words.at(-1).id, end: 7 }), /overlap/);
  const edit = { id: 'dub', status: 'approved', segmentId: 's', start: 5, end: 6, replacement: 'Clean' };
  const edits = Edits.fromObject({ edits: [edit] });
  assert.throws(() => edits.assertDubs([{ editId: 'dub', editFingerprint: Edits.editFingerprint(edit), start: 5, duration: 1.1 }], [{ start: 6, end: 8 }]), /ignored region/);
});

test('shrinking transfers words to the nearest neighbor; widening cannot cross ignored material', () => {
  let transcript = empty().changed({ type: 'addSegment', start: 3, end: 7 });
  const id = transcript.segments[0].id;
  transcript = transcript.changed({ type: 'fillSegment', id, text: 'one two three four' });
  transcript = add(add(transcript, 'far', .2, .4), 'near', 1, 2);
  const ids = transcript.segments.flatMap(segment => segment.words).map(word => word.id).sort();
  transcript = transcript.changed({ type: 'resizeSegment', id, edge: 'start', time: 5 });
  assert.equal(transcript.segments[1].text, 'near one two');
  assert.deepEqual(transcript.segments.flatMap(segment => segment.words).map(word => word.id).sort(), ids);
  let ignored = add(add(empty(), 'first', 1, 2), 'last', 8, 9).changed({ type: 'addIgnore', start: 4, end: 6 });
  assert.throws(() => ignored.changed({ type: 'resizeSegment', id: ignored.segments[0].id, edge: 'end', time: 9 }), /overlap/);
});

test('recognition artifacts with missing timing get visible estimates without modifying the raw transcript', () => {
  const raw = Transcript.fromObject({ schema_version: 1, segments: [{ id: 's', start: 1, end: 3, text: 'Hi there', words: [{ word: 'Hi' }, { word: 'there' }] }] });
  const before = raw.toObject();
  const working = Transcript.forStudio({ transcript: raw, duration: 4 });
  assert.equal(working.segments[0].words[0].timingEstimated, true);
  assert.deepEqual(raw.toObject(), before);
});

test('dependency clearing needs confirmation and preserves independent word edits', () => {
  let before = add(add(empty(), 'one', 1, 2), 'two', 3, 4);
  before = before.changed({ type: 'mergeSegments', id: before.segments[0].id, otherId: before.segments[1].id });
  const segment = before.segments[0], first = segment.words[0], second = segment.words[1];
  const edits = { edits: [{ id: 'a', segmentId: segment.id, wordIds: [first.id] }, { id: 'b', segmentId: segment.id, wordIds: [second.id] }, { id: 'whole', segmentId: segment.id }] };
  const dubs = { dubs: [{ editId: 'a' }, { editId: 'b' }, { editId: 'whole' }] };
  const after = before.changed({ type: 'updateWord', id: first.id, text: 'First' });
  const corrector = TranscriptCorrector.fromObject();
  assert.throws(() => corrector.prepareWorkingChange(before, after, edits, dubs), error => error.code === 'DEPENDENCIES_EXIST');
  const result = corrector.prepareWorkingChange(before, after, edits, dubs, true);
  assert.deepEqual(result.edits.edits.map(edit => edit.id), ['b']);
  assert.deepEqual(result.dubs.dubs.map(dub => dub.editId), ['b']);
  assert.equal(edits.edits.length, 3);
});

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'bright-transcript-'));
  t.after(async () => { assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(directory.includes('bright-transcript-')); await rm(directory, { recursive: true, force: true }); });
  const storage = Storage.fromObject({ root: directory }), ffmpeg = FFmpeg.fromObject(), input = join(directory, 'source.mkv');
  await ffmpeg.write(['-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=10:d=4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-shortest', '-c:v', 'ffv1', '-c:a', 'flac'], input);
  const configuration = Configuration.fromObject({ serverPort: 0, startPython: false, pythonServices: [], stateDirectory: join(directory, 'state'), workspaceDirectory: join(directory, 'titles'), previewWindowSeconds: 2 });
  const calls = []; let failSpeech = false;
  const clients = { stt: { async transcribe(input, out, options, event) {
    if (failSpeech) throw new Error('Simulated speech failure');
    const probe = await ffmpeg.probe(input); calls.push({ duration: Number(probe.format.duration), options }); event?.({ phase: 'aligning' });
    await storage.writeJson(out, { schema_version: 1, segments: [{ id: 's', start: .05, end: .6, text: 'Hello there', words: [{ word: 'Hello', start: .05, end: .25 }, { word: 'there', start: .3, end: .6 }] }] });
    return { out, segments: 1 };
  } }, tts: {} };
  const create = (overrideStorage = storage) => Orchestrator.fromObject({ configuration, storage: overrideStorage, ffmpeg, clients });
  const orchestrator = create(), opened = await orchestrator.execute('library.add', { input }, 'add');
  await orchestrator.execute('library.open', { id: opened.title.id }, 'open');
  return { directory, storage, ffmpeg, input, configuration, calls, create, orchestrator, work: opened.title.work, failSpeech: () => { failSpeech = true; } };
}

test('saved manual edits survive restart, reject stale revisions and wrong titles, and survive failed saves', async t => {
  const f = await fixture(t), before = await readFile(f.input);
  let state = await f.orchestrator.execute('transcript.get', { work: f.work }, 'get');
  const mutate = (change, extra = {}) => f.orchestrator.execute('transcript.change', { work: f.work, revision: state.transcript.revision, change, ...extra }, crypto.randomUUID());
  state = await mutate({ type: 'addWord', text: 'Manual', start: 1, end: 1.5 });
  const id = state.transcript.segments[0].words[0].id;
  await assert.rejects(f.orchestrator.execute('transcript.change', { work: f.work, revision: 0, change: { type: 'deleteWord', id } }, 'old'), error => error.code === 'REVISION_CONFLICT');
  await assert.rejects(f.orchestrator.execute('transcript.get', { work: join(f.directory, 'wrong') }, 'wrong'), /selected title changed/);
  const restart = f.create(); await restart.initialize();
  assert.equal((await restart.execute('transcript.get', { work: f.work }, 'read')).transcript.segments[0].words[0].id, id);
  const failingStorage = Object.create(f.storage);
  failingStorage.writeJson = async (path, record) => { if (path.endsWith('working-transcript.json')) throw new Error('Disk full'); return f.storage.writeJson(path, record); };
  const failed = f.create(failingStorage); await failed.initialize();
  await assert.rejects(failed.execute('transcript.change', { work: f.work, revision: state.transcript.revision, change: { type: 'updateWord', id, text: 'Lost' } }, 'fail'), /Disk full/);
  assert.equal((await failed.execute('transcript.get', { work: f.work }, 'still')).transcript.segments[0].words[0].word, 'Manual');
  assert.deepEqual(await readFile(f.input), before);
});

test('transcription skips ignored audio, maps timestamps, supports replacement/restore, and keeps work after speech failure', async t => {
  const f = await fixture(t);
  let state = await f.orchestrator.execute('transcript.change', { work: f.work, revision: 0, change: { type: 'addIgnore', start: 1, end: 3 } }, 'ignore');
  const transcribe = (extra = {}) => f.orchestrator.execute('transcript.transcribe', { work: f.work, revision: state.transcript.revision, ...extra }, crypto.randomUUID());
  state = await transcribe();
  assert.equal(f.calls.length, 2);
  assert.ok(f.calls.every(call => call.duration <= 1.001));
  assert.equal(state.transcript.segments[1].words[0].start, 3.05);
  assert.equal(state.transcript.ignoreSections.length, 1);
  const firstWord = state.transcript.segments[0].words[0];
  state = await f.orchestrator.execute('transcript.change', { work: f.work, revision: state.transcript.revision, change: { type: 'updateWord', id: firstWord.id, text: 'Corrected' } }, 'correct');
  await assert.rejects(transcribe(), /Confirm replacement/);
  state = await transcribe({ replace: true });
  assert.equal(state.hasBackup, true);
  state = await f.orchestrator.execute('transcript.restore', { work: f.work, revision: state.transcript.revision }, 'restore');
  assert.equal(state.transcript.segments[0].words[0].word, 'Corrected');
  const saved = state.transcript;
  f.failSpeech(); await assert.rejects(transcribe({ replace: true }), /speech failure/);
  assert.deepEqual((await f.orchestrator.execute('transcript.get', { work: f.work }, 'read')).transcript, saved);
});

test('a failed final title commit keeps the previous transcript authoritative', async t => {
  const f = await fixture(t);
  const state = await f.orchestrator.execute('transcript.change', { work: f.work, revision: 0, change: { type: 'addWord', text: 'Saved', start: 1, end: 2 } }, 'word');
  const titleRecord = await f.storage.readJson(join(f.work, 'title.json'));
  const failingStorage = Object.create(f.storage);
  failingStorage.writeJson = async (path, record) => {
    if (path === join(f.work, 'title.json') && record.artifacts.studioTranscript !== titleRecord.artifacts.studioTranscript) throw new Error('Final commit failed');
    return f.storage.writeJson(path, record);
  };
  const orchestrator = f.create(failingStorage); await orchestrator.initialize();
  await assert.rejects(orchestrator.execute('transcript.change', { work: f.work, revision: state.transcript.revision, change: { type: 'updateWord', id: state.transcript.segments[0].words[0].id, text: 'Unsaved' } }, 'failure'), /Final commit failed/);
  assert.deepEqual((await orchestrator.execute('transcript.get', { work: f.work }, 'read')).transcript, state.transcript);
});

test('confirmed clearing commits only dependent records and removes obsolete output pointers', async t => {
  const f = await fixture(t);
  let state = await f.orchestrator.execute('transcript.change', { work: f.work, revision: 0, change: { type: 'addSegment', start: 1, end: 3 } }, 'segment');
  state = await f.orchestrator.execute('transcript.change', { work: f.work, revision: state.transcript.revision, change: { type: 'fillSegment', id: state.transcript.segments[0].id, text: 'One two' } }, 'words');
  const segment = state.transcript.segments[0];
  const editsPath = join(f.work, 'test-edits.json'), dubsPath = join(f.work, 'test-dubs.json');
  await f.storage.writeJson(editsPath, { edits: [{ id: 'one', segmentId: segment.id, wordIds: [segment.words[0].id] }, { id: 'two', segmentId: segment.id, wordIds: [segment.words[1].id] }] });
  await f.storage.writeJson(dubsPath, { dubs: [{ editId: 'one', segmentId: segment.id }, { editId: 'two', segmentId: segment.id }] });
  const title = await Title.open({ work: f.work, storage: f.storage });
  await title.update({ artifacts: { ...title.artifacts, edits: editsPath, dubs: dubsPath, output: 'old-output', outputRecord: 'old-record' } });
  const orchestrator = f.create(); await orchestrator.initialize();
  const payload = { work: f.work, revision: state.transcript.revision, change: { type: 'updateWord', id: segment.words[0].id, text: 'Changed' } };
  await assert.rejects(orchestrator.execute('transcript.change', payload, 'blocked'), error => error.code === 'DEPENDENCIES_EXIST');
  assert.deepEqual((await orchestrator.execute('transcript.get', { work: f.work }, 'unchanged')).transcript, state.transcript);
  await orchestrator.execute('transcript.change', { ...payload, confirmClear: true }, 'confirmed');
  const updated = await f.storage.readJson(join(f.work, 'title.json'));
  assert.deepEqual((await f.storage.readJson(updated.artifacts.edits)).edits.map(edit => edit.id), ['two']);
  assert.deepEqual((await f.storage.readJson(updated.artifacts.dubs)).dubs.map(dub => dub.editId), ['two']);
  assert.equal(updated.artifacts.output, undefined);
});

test('a fully ignored title never sends audio to speech recognition', async t => {
  const f = await fixture(t);
  const ignored = await f.orchestrator.execute('transcript.change', { work: f.work, revision: 0, change: { type: 'addIgnore', start: 0, end: 4 } }, 'ignore-all');
  const result = await f.orchestrator.execute('transcript.transcribe', { work: f.work, revision: ignored.transcript.revision }, 'transcribe-none');
  assert.equal(f.calls.length, 0); assert.equal(result.transcript.segments.length, 0); assert.equal(result.transcript.ignoreSections[0].end, 4);
});

test('preview windows render selected original media, cache by source, and serve ranges only for the active workspace', async t => {
  const f = await fixture(t), processes = { async start() {}, async stop() {}, async status() { return {}; } };
  const server = ApplicationServer.fromObject({ configuration: f.configuration, orchestrator: f.orchestrator, processManager: processes });
  await server.start(); t.after(() => server.stop());
  const preview = await f.orchestrator.execute('transcript.preview', { work: f.work, time: 2.5 }, 'preview');
  assert.equal(preview.start, 2); assert.ok(preview.duration >= 1.9 && preview.duration <= 2.1);
  const root = `http://127.0.0.1:${server.address.port}`;
  const response = await fetch(`${root}${preview.url}`, { headers: { Range: 'bytes=0-31' } });
  assert.equal(response.status, 206); assert.equal((await response.arrayBuffer()).byteLength, 32);
  assert.equal((await fetch(`${root}${preview.url.replace(encodeURIComponent(f.work), 'wrong')}`)).status, 404);
  assert.equal((await f.orchestrator.execute('transcript.preview', { work: f.work, time: 2.9 }, 'cache')).url, preview.url);
  const socket = new WebSocket(`ws://127.0.0.1:${server.address.port}/ws`);
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  t.after(() => socket.terminate());
  const responsePromise = new Promise(resolve => socket.on('message', raw => { const value = JSON.parse(String(raw)); if (value.t === 'res' || value.t === 'err') resolve(value); }));
  socket.send(JSON.stringify({ v: 1, id: 'schema', t: 'req', op: 'transcript.change', d: { work: f.work, revision: 10, change: { type: 'addWord', text: 'Hi', start: .2, end: .5 } } }));
  assert.equal((await responsePromise).d.code, 'REVISION_CONFLICT');
});

test('application schema rejects invalid editing contracts and serializes confirmation errors', () => {
  const communication = Communication.fromObject();
  for (const d of [{ work: 'a', revision: 0, change: { type: 'deleteWord', id: 'w' } }, { work: 'a', revision: 1, change: { type: 'addIgnore', start: 0, end: 3 } }]) {
    communication.validate({ v: 1, id: 'one', t: 'req', op: 'transcript.change', d });
  }
  assert.throws(() => communication.validate({ v: 1, id: 'one', t: 'req', op: 'transcript.change', d: { work: 'a', revision: 0, change: { type: 'updateWord', id: 'a', unknown: 1 } } }));
  communication.validate({ v: 1, id: 'one', t: 'err', op: 'transcript.change', d: { code: 'DEPENDENCIES_EXIST', msg: 'Confirm', retry: false } });
});
