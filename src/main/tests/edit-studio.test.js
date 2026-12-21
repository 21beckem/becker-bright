import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { WebSocket } from 'ws';
import { Transcript } from '../modules/models/Transcript.js';
import { Edits } from '../modules/models/Edits.js';
import { Title } from '../modules/models/Title.js';
import { PhraseReplacer } from '../modules/services/PhraseReplacer.js';
import { TopicRewriter } from '../modules/services/TopicRewriter.js';
import { EditPlanner } from '../modules/services/EditPlanner.js';
import { TranscriptCorrector } from '../modules/services/TranscriptCorrector.js';
import { Storage } from '../modules/Storage.js';
import { FFmpeg } from '../modules/FFmpeg.js';
import { Configuration } from '../modules/Configuration.js';
import { Orchestrator } from '../modules/Orchestrator.js';
import { ApplicationServer } from '../modules/ApplicationServer.js';
import { Communication } from '../modules/Communication.js';

function transcript() {
  return Transcript.forStudio({ duration: 15, transcript: Transcript.fromObject({ schema_version: 1, segments: [
    { id: 'first', start: 1, end: 6, text: 'It is damn cold today.', words: ['It', 'is', 'damn', 'cold', 'today.'].map((word, index) => ({ word, start: index + 1, end: index + 1.8 })) },
    { id: 'second', start: 8, end: 11, text: 'That is fine.', words: ['That', 'is', 'fine.'].map((word, index) => ({ word, start: index + 8, end: index + 8.8 })) },
  ] }) });
}
const model = source => Edits.forStudio({ transcript: source });
const add = (edits, source, words = [2], extra = {}) => edits.changed(source, { type: 'add', segmentId: 'first', scope: 'words', wordIds: words.map(index => source.segments[0].words[index].id), ...extra });
const detections = () => PhraseReplacer.fromObject({ table: { mild: { damn: 'wow' } }, categories: ['mild'], contextWords: 0 });
const planner = reply => EditPlanner.fromObject({ phraseReplacer: detections(), topicRewriter: TopicRewriter.fromObject({ client: { rewrite: reply }, topics: 'Unwanted sexual content' }) });
const aiReply = source => ({ edits: [{ id: 'first', scope: 'words', wordIds: [source.segments[0].words[2].id], categories: ['mild'], replacement: 'really', reason: 'Natural wording' }] });

test('manual ranges keep source identities, accept multiple replacement words, and reject gaps/cross-segment coverage', () => {
  const source = transcript(), original = source.toStudioObject();
  const edits = add(model(source), source, [1, 2], { replacement: 'feels very', categories: ['mild'] });
  assert.equal(edits.edits[0].start, 2); assert.equal(edits.edits[0].end, 3.8);
  assert.equal(edits.edits[0].replacement, 'feels very');
  assert.deepEqual(source.toStudioObject(), original);
  assert.throws(() => add(model(source), source, [0, 2]), /consecutive/);
  assert.throws(() => model(source).changed(source, { type: 'add', segmentId: 'first', scope: 'words', wordIds: [source.segments[1].words[0].id] }), /one segment/);
  assert.throws(() => add(model(source), source, [0], { replacement: '' }), /cannot be empty/);
});

test('disabled categories preserve edits and dubs, reserve words, and use any enabled assigned category', () => {
  const source = transcript();
  let edits = add(model(source), source, [2], { categories: ['mild', 'religious'] });
  const savedEdit = structuredClone(edits.edits[0]), dub = { editId: savedEdit.id, path: 'keep.wav' };
  edits = edits.changed(source, { type: 'setCategories', enabledCategories: ['religious'] });
  assert.equal(edits.approved().length, 1);
  edits = edits.changed(source, { type: 'setCategories', enabledCategories: [] });
  assert.equal(edits.approved().length, 0); assert.deepEqual(edits.edits[0], savedEdit);
  assert.deepEqual(edits.applicableDubs([dub]), []);
  assert.throws(() => add(edits, source, [2]), /already belong/);
  assert.throws(() => edits.changed(source, { type: 'add', scope: 'segment', segmentId: 'first' }), /already belong/);
  edits = edits.changed(source, { type: 'setCategories', enabledCategories: ['mild'] });
  assert.deepEqual(edits.applicableDubs([dub]), [dub]);
});

test('whole-segment edits own all words, and transcript membership changes clear them without touching an independent word edit', () => {
  const source = transcript();
  let edits = model(source).changed(source, { type: 'add', segmentId: 'first', scope: 'segment' });
  edits = edits.changed(source, { type: 'add', segmentId: 'second', scope: 'words', wordIds: [source.segments[1].words[0].id] });
  const after = source.changed({ type: 'addWord', text: 'new', start: 1.85, end: 1.95 });
  const corrector = TranscriptCorrector.fromObject();
  assert.throws(() => corrector.prepareWorkingChange(source, after, edits.toObject(), { dubs: [] }), error => error.code === 'DEPENDENCIES_EXIST');
  const result = corrector.prepareWorkingChange(source, after, edits.toObject(), { dubs: [] }, true);
  assert.equal(result.edits.edits.length, 1); assert.equal(result.edits.edits[0].segmentId, 'second');
  assert.equal(result.edits.revision, edits.studio.revision + 1);
});

test('inserting a word inside an edited phrase or moving its ownership clears that phrase, while independent word edits survive', () => {
  const source = transcript(), first = source.segments[0], second = source.segments[1];
  let edits = add(model(source), source, [1, 2], { replacement: 'feels really' });
  edits = add(edits, source, [3], { replacement: 'chilly' });
  const changed = source.changed({ type: 'addWord', text: 'very', start: 2.85, end: 2.95 });
  const corrector = TranscriptCorrector.fromObject();
  assert.throws(() => corrector.prepareWorkingChange(source, changed, edits.toObject(), { dubs: [] }), error => error.code === 'DEPENDENCIES_EXIST');
  const result = corrector.prepareWorkingChange(source, changed, edits.toObject(), { dubs: [] }, true);
  assert.equal(result.edits.edits.length, 1); assert.equal(result.edits.edits[0].replacement, 'chilly');
  let moved = model(source).changed(source, { type: 'add', scope: 'words', segmentId: second.id, wordIds: [second.words[0].id] });
  const merged = source.changed({ type: 'mergeSegments', id: first.id, otherId: second.id });
  assert.throws(() => corrector.prepareWorkingChange(source, merged, moved.toObject(), { dubs: [] }), error => error.code === 'DEPENDENCIES_EXIST');
});

test('automatic editing receives full context but inserts only detected word spans, with no approval gate', async () => {
  const source = transcript();
  const result = await planner(async prompt => {
    assert.ok(prompt.includes('It is damn cold today.')); assert.ok(prompt.includes('Occupied word IDs'));
    return aiReply(source);
  }).planStudio(source, model(source));
  assert.equal(result.edits[0].original, 'damn'); assert.equal(result.edits[0].replacement, 'really');
  assert.equal(result.edits[0].start, 3); assert.equal(result.approved().length, 1);
  assert.equal(result.studio.planningWarnings.length, 0);
});

test('rerunning AI preserves existing edits and disabled reservations; invalid and conflicting proposals remain warnings', async () => {
  const source = transcript(), saved = add(model(source), source, [0], { replacement: 'It', categories: ['religious'] });
  const before = structuredClone(saved.edits[0]);
  const result = await planner(async () => ({ edits: [
    ...aiReply(source).edits,
    { id: 'first', scope: 'segment', replacement: 'A whole rewrite', categories: ['mild'] },
    { id: 'unknown', scope: 'words', wordIds: ['unknown'], replacement: 'Invalid', categories: ['mild'] },
  ] })).planStudio(source, saved);
  assert.deepEqual(result.edits.find(edit => edit.id === before.id), before);
  assert.ok(result.studio.planningWarnings.some(warning => warning.code === 'CONFLICTING_PROPOSAL'));
  assert.ok(result.studio.planningWarnings.some(warning => warning.code === 'INVALID_PROPOSAL'));
  const again = await planner(async () => aiReply(source)).planStudio(source, result);
  assert.deepEqual(again.edits, result.edits);
});

test('unresolved detections and table-only suggestions remain visible without blocking use', async () => {
  const source = transcript();
  const unresolved = await planner(async () => ({ edits: [] })).planStudio(source, model(source));
  assert.equal(unresolved.edits.length, 0); assert.equal(unresolved.studio.planningWarnings[0].code, 'UNRESOLVED_DETECTION');
  const fallback = await planner(async () => { throw new Error('Should not call AI'); }).planStudio(source, model(source), { useAi: false });
  assert.ok(fallback.edits[0].warnings.includes('PHRASE_SUGGESTION_ONLY'));
  fallback.edits[0].unresolved = true;
  assert.equal(fallback.approved().length, 1);
  const fixed = add(unresolved, source, [2], { replacement: 'really' });
  assert.equal(fixed.studio.planningWarnings.length, 0);
});

test('AI failures leave previous state intact, and disabled filters are not sent to the provider', async () => {
  const source = transcript();
  const previous = model(source).changed(source, { type: 'setCategories', enabledCategories: ['mild'] });
  const saved = previous.toObject();
  await assert.rejects(planner(async prompt => { assert.ok(prompt.includes('Enabled categories: ["mild"]')); throw new Error('Provider unavailable'); }).planStudio(source, previous), /Provider unavailable/);
  assert.deepEqual(previous.toObject(), saved);
});

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'bright-edit-'));
  t.after(async () => { assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(directory.includes('bright-edit-')); await rm(directory, { recursive: true, force: true }); });
  const storage = Storage.fromObject({ root: directory }), ffmpeg = FFmpeg.fromObject(), input = join(directory, 'source.mkv');
  await ffmpeg.write(['-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=10:d=15', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=15', '-shortest', '-c:v', 'ffv1', '-c:a', 'flac'], input);
  const phrases = join(directory, 'phrases.json'), topics = join(directory, 'topics.txt');
  await storage.writeJson(phrases, { mild: { damn: 'wow' }, strong: {}, religious: {} });
  await import('node:fs/promises').then(fs => fs.writeFile(topics, 'Unwanted sexual references'));
  const configuration = Configuration.fromObject({ serverPort: 0, startPython: false, pythonServices: [], stateDirectory: join(directory, 'state'), workspaceDirectory: join(directory, 'titles'), phraseTablePath: phrases, topicsPath: topics });
  let reply = async () => aiReply(transcript());
  const create = (suppliedStorage = storage) => Orchestrator.fromObject({ configuration, storage: suppliedStorage, ffmpeg,
    rewriteFactory: topicText => TopicRewriter.fromObject({ topics: topicText, client: { rewrite: prompt => reply(prompt) } }) });
  let orchestrator = create();
  const added = await orchestrator.execute('library.add', { input }, 'add'), work = added.title.work;
  const workingPath = join(work, 'initial-working.json'); await storage.writeJson(workingPath, transcript().toStudioObject());
  const title = await Title.open({ work, storage }); await title.update({ artifacts: { ...title.artifacts, studioTranscript: workingPath } });
  await orchestrator.execute('library.open', { id: added.title.id }, 'open');
  return { directory, storage, ffmpeg, input, configuration, work, orchestrator, create, reply: callback => { reply = callback; } };
}
async function save(f, change, extra = {}, orchestrator = f.orchestrator) {
  const state = await orchestrator.execute('edits.get', { work: f.work }, 'get');
  return orchestrator.execute('edits.change', { work: f.work, revision: state.edits.revision, transcriptRevision: state.transcript.revision, change, ...extra }, crypto.randomUUID());
}

test('edits persist across restart, protect source media, and reject stale edit/transcript revisions and wrong workspaces', async t => {
  const f = await fixture(t), original = await readFile(f.input), source = transcript();
  const state = await save(f, { type: 'add', segmentId: 'first', scope: 'words', wordIds: [source.segments[0].words[2].id], replacement: 'really' });
  const restarted = f.create(); await restarted.initialize();
  assert.deepEqual((await restarted.execute('edits.get', { work: f.work }, 'restart')).edits, state.edits);
  for (const [revision, transcriptRevision] of [[0, 0], [state.edits.revision, 100]]) await assert.rejects(restarted.execute('edits.change', { work: f.work, revision, transcriptRevision, change: { type: 'setCategories', enabledCategories: [] } }, crypto.randomUUID()), error => error.code === 'REVISION_CONFLICT');
  await assert.rejects(restarted.execute('edits.get', { work: join(f.directory, 'wrong') }, 'wrong'), /selected title changed/);
  assert.deepEqual(await readFile(f.input), original);
});

test('category settings preserve dubs, but changing wording requires confirmation and clears only its dependent dub', async t => {
  const f = await fixture(t), source = transcript();
  let state = await save(f, { type: 'add', segmentId: 'first', scope: 'words', wordIds: [source.segments[0].words[2].id], replacement: 'really' });
  state = await save(f, { type: 'add', segmentId: 'second', scope: 'segment', replacement: 'Everything is fine.' });
  const [first, second] = state.edits.edits, dubsPath = join(f.work, 'saved-dubs.json');
  await f.storage.writeJson(dubsPath, { dubs: [{ editId: first.id, path: 'keep-first.wav' }, { editId: second.id, path: 'keep-second.wav' }] });
  const title = await Title.open({ work: f.work, storage: f.storage }); await title.update({ artifacts: { ...title.artifacts, dubs: dubsPath, output: 'old-output' } });
  await f.orchestrator.initialize();
  await save(f, { type: 'update', id: first.id, categories: ['mild'] });
  assert.equal((await f.storage.readJson(join(f.work, 'title.json'))).artifacts.output, 'old-output', 'metadata-only changes preserve the current composition');
  await save(f, { type: 'setCategories', enabledCategories: [] });
  let record = await f.storage.readJson(join(f.work, 'title.json'));
  assert.equal(record.artifacts.dubs, dubsPath); assert.equal(record.artifacts.output, undefined);
  await assert.rejects(save(f, { type: 'update', id: first.id, replacement: 'very' }), error => error.code === 'DEPENDENCIES_EXIST');
  assert.equal((await f.orchestrator.execute('edits.get', { work: f.work }, 'kept')).edits.edits[0].replacement, 'really');
  await save(f, { type: 'update', id: first.id, replacement: 'very' }, { confirmClear: true });
  record = await f.storage.readJson(join(f.work, 'title.json'));
  assert.deepEqual((await f.storage.readJson(record.artifacts.dubs)).dubs.map(dub => dub.editId), [second.id]);
});

test('failed final commits and failed AI requests preserve the last saved edits', async t => {
  const f = await fixture(t), source = transcript();
  const state = await save(f, { type: 'add', segmentId: 'first', scope: 'words', wordIds: [source.segments[0].words[0].id] });
  const previous = await f.storage.readJson(join(f.work, 'title.json'));
  const failing = Object.create(f.storage);
  failing.writeJson = async (path, record) => {
    if (path === join(f.work, 'title.json') && record.artifacts.edits !== previous.artifacts.edits) throw new Error('Disk full at commit');
    return f.storage.writeJson(path, record);
  };
  const restarted = f.create(failing); await restarted.initialize();
  await assert.rejects(save(f, { type: 'setCategories', enabledCategories: [] }, {}, restarted), /Disk full/);
  assert.deepEqual((await restarted.execute('edits.get', { work: f.work }, 'read')).edits, state.edits);
  f.reply(async () => { throw new Error('AI unavailable'); });
  await assert.rejects(f.orchestrator.execute('edits.plan', { work: f.work, revision: state.edits.revision, transcriptRevision: state.transcript.revision }, 'ai-fail'), /AI unavailable/);
  assert.deepEqual((await f.orchestrator.execute('edits.get', { work: f.work }, 'after')).edits, state.edits);
});

test('automatic planning runs through the server envelope and reconciles after browser disconnect', async t => {
  const f = await fixture(t), processes = { async start() {}, async stop() {}, async status() { return {}; } };
  let release; const gate = new Promise(resolve => { release = resolve; }); f.reply(async () => { await gate; return aiReply(transcript()); });
  const server = ApplicationServer.fromObject({ configuration: f.configuration, orchestrator: f.orchestrator, processManager: processes });
  await server.start(); t.after(() => server.stop());
  const socket = new WebSocket(`ws://127.0.0.1:${server.address.port}/ws`);
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  const acknowledged = new Promise(resolve => socket.on('message', raw => { if (JSON.parse(String(raw)).t === 'evt') resolve(); }));
  socket.send(JSON.stringify({ v: 1, id: 'plan', t: 'req', op: 'edits.plan', d: { work: f.work, revision: 0, transcriptRevision: 0 } }));
  await acknowledged;
  assert.equal((await f.orchestrator.execute('edits.get', { work: f.work }, 'busy-read')).active, true);
  socket.terminate(); release(); await f.orchestrator.waitForIdle();
  const final = await f.orchestrator.execute('edits.get', { work: f.work }, 'final');
  assert.equal(final.edits.edits[0].replacement, 'really'); assert.equal(final.edits.edits[0].enabled, true);
  const root = `http://127.0.0.1:${server.address.port}`;
  for (const name of ['EditView', 'Utils']) assert.equal((await fetch(`${root}/${name}.js`)).status, 200);
});

test('edit contracts reject timing changes, malformed selections, and empty replacements', () => {
  const communication = Communication.fromObject();
  const envelope = change => ({ v: 1, id: 'e', t: 'req', op: 'edits.change', d: { work: 'work', revision: 0, transcriptRevision: 0, change } });
  communication.validate(envelope({ type: 'setCategories', enabledCategories: [] }));
  for (const change of [{ type: 'update', id: 'one', start: 2 }, { type: 'update', id: 'one', replacement: '' }, { type: 'add', scope: 'words', segmentId: 's', wordIds: ['one', 'one'] }]) assert.throws(() => communication.validate(envelope(change)));
  const raw = envelope({ type: 'delete', id: 'one' });
  assert.deepEqual(JSON.parse(communication.serialize(communication.parse(JSON.stringify(raw)))), raw);
});
