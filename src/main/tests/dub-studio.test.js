import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { WebSocket } from 'ws';
import { DubStudioFixture } from './fixtures/DubStudioFixture.js';
import { Dubs } from '../modules/models/Dubs.js';
import { Dubber } from '../modules/services/Dubber.js';
import { Edits } from '../modules/models/Edits.js';
import { Transcript } from '../modules/models/Transcript.js';
import { Title } from '../modules/models/Title.js';
import { AudioComposer } from '../modules/services/AudioComposer.js';
import { FFmpeg } from '../modules/FFmpeg.js';
import { Storage } from '../modules/Storage.js';
import { Communication } from '../modules/Communication.js';
import { ApplicationServer } from '../modules/ApplicationServer.js';

async function directory(t) {
  const path = await mkdtemp(join(tmpdir(), 'bright-dub-'));
  t.after(async () => { assert.equal(dirname(resolve(path)), resolve(tmpdir())); assert.ok(path.includes('bright-dub-')); await rm(path, { recursive: true, force: true }); }); return path;
}
async function fixture(t) { return DubStudioFixture.fromObject({ directory: await directory(t) }).start(); }
async function generated(t) { const f = await fixture(t), state = await f.state(); f.ids = state.edits.edits.map(edit => edit.id); await f.reference(f.ids[0]); await f.request('dubs.generate', { editId: f.ids[0] }); return f; }
const mutation = (f, editId, change) => f.request('dubs.change', { change: { editId, ...change } });

test('first generation synthesizes and aligns one clean line, then gives each uncovered edit independent source copies', async t => {
  const f = await generated(t), state = await f.state();
  assert.equal(f.calls.length, 1); assert.equal(f.alignmentCalls.length, 1);
  assert.equal(f.calls[0].text, 'It is really chilly today.'); assert.equal(state.dubs.dubs.length, 2);
  const title = await Title.open({ work: f.work, storage: f.storage }), record = await f.storage.readJson(title.artifacts.dubs);
  const [first, second] = record.dubs.map(dub => dub.takes[0]);
  assert.notEqual(first.path, second.path); assert.deepEqual(await readFile(first.path), await readFile(second.path));
  assert.equal(first.words.length, 5); assert.equal(first.waveform.length, 480);
  assert.equal(first.blocks[0].start, 5); assert.equal(second.blocks[0].start, 6);
  assert.equal(state.references.selections[f.ids[1]].segmentIds[0], 'first');
});

test('regeneration affects only the requested edit; take dropdown selection restores its exact prior arrangement', async t => {
  const f = await generated(t), state = await f.state(), first = state.dubs.dubs[0], second = structuredClone(state.dubs.dubs[1]);
  const originalId = first.selectedTakeId, block = first.takes[0].blocks[0];
  await mutation(f, first.editId, { type: 'block', blockId: block.id, speed: 4, fadeIn: .005, fadeOut: .005, gain: .6 });
  const adjusted = (await f.state()).dubs.dubs[0].takes[0];
  await f.request('dubs.generate', { editId: first.editId });
  let current = await f.state(); assert.equal(f.calls.length, 2); assert.deepEqual(current.dubs.dubs[1], second);
  assert.equal(current.dubs.dubs[0].takes.length, 2); assert.notEqual(current.dubs.dubs[0].selectedTakeId, originalId);
  assert.notEqual(current.dubs.dubs[0].takes[1].blocks[0].speed, 4);
  await mutation(f, first.editId, { type: 'take', takeId: originalId }); current = await f.state();
  assert.deepEqual(current.dubs.dubs[0].takes[0].blocks, adjusted.blocks);
  const restarted = f.create(); await restarted.initialize(); assert.equal((await f.state(restarted)).dubs.dubs[0].selectedTakeId, originalId);
});

test('split pieces share a recording and meet exactly; invalid trims, fades, overlap, and ignored placement preserve saved state', async t => {
  const f = await generated(t), state = await f.state(), dub = state.dubs.dubs[0], take = dub.takes[0], block = take.blocks[0], time = block.start + (block.sourceEnd - block.sourceStart) / block.speed / 2;
  await mutation(f, dub.editId, { type: 'split', blockId: block.id, time });
  const pieces = (await f.state()).dubs.dubs[0].takes[0].blocks; assert.equal(pieces.length, 2); assert.equal(pieces[0].sourceEnd, pieces[1].sourceStart);
  assert.equal(pieces[0].start + (pieces[0].sourceEnd - pieces[0].sourceStart) / pieces[0].speed, pieces[1].start);
  const before = (await f.state()).dubs;
  for (const change of [{ start: 6 }, { sourceStart: -.2 }, { sourceEnd: take.duration + 1 }, { speed: 0 }, { fadeIn: 10 }]) await assert.rejects(mutation(f, dub.editId, { type: 'block', blockId: block.id, ...change }));
  assert.deepEqual((await f.state()).dubs, before);
  await mutation(f, dub.editId, { type: 'delete', blockId: pieces[1].id });
  await mutation(f, dub.editId, { type: 'block', blockId: pieces[0].id, sourceEnd: block.sourceEnd, fadeOut: block.fadeOut });
  assert.equal((await f.state()).dubs.dubs[0].takes[0].blocks.length, 1);
});

test('named references share selections, allow copies and unlinking, and preserve recordings after reference changes', async t => {
  const f = await generated(t), before = await f.state();
  await f.request('dubs.reference', { change: { type: 'name', editId: f.ids[0], name: 'Main actor' } });
  const named = (await f.state()).references.references[0];
  await f.request('dubs.reference', { change: { type: 'use', editId: f.ids[1], referenceId: named.id, link: true } });
  await f.request('dubs.reference', { change: { type: 'select', editId: f.ids[0], segmentIds: ['second'], repeat: 2 } });
  let state = await f.state(); assert.deepEqual(state.references.selections[f.ids[1]].segmentIds, ['second']); assert.equal(state.references.selections[f.ids[1]].repeat, 2);
  assert.ok(state.dubs.dubs[0].takes[0].referenceChanged); assert.deepEqual(state.dubs.dubs[0].takes[0].blocks, before.dubs.dubs[0].takes[0].blocks);
  await f.request('dubs.reference', { change: { type: 'unlink', editId: f.ids[1], keep: true } });
  await f.request('dubs.reference', { change: { type: 'select', editId: f.ids[0], segmentIds: ['first'], repeat: 1 } });
  state = await f.state(); assert.deepEqual(state.references.selections[f.ids[1]].segmentIds, ['second']); assert.equal(state.references.selections[f.ids[1]].referenceId, undefined);
  const audition = await f.request('dubs.audition', { editId: f.ids[1] }); assert.ok(audition.auditionUrl);
  const path = await f.orchestrator.mediaPath('referencePreview', new URL(audition.auditionUrl, 'http://localhost').searchParams.get('id'), f.work);
  const probe = await f.ffmpeg.probe(path); assert.ok(Math.abs(Number(probe.format.duration) - 5.8) < .3);
});

test('different explicitly selected references do not silently share a first-generation voice', async t => {
  const f = await fixture(t), state = await f.state(), [first, second] = state.edits.edits;
  await f.reference(first.id); await f.reference(second.id, ['second']);
  await f.request('dubs.generate', { editId: first.id });
  assert.equal(f.calls.length, 1); assert.equal((await f.state()).dubs.dubs.length, 1);
});

test('automatic refitting reuses the selected recording, splits word pieces, and rejects a full-segment collision', async t => {
  const f = await fixture(t), state = await f.state(), editId = state.edits.edits[0].id;
  await f.orchestrator.execute('edits.change', { work: f.work, revision: state.edits.revision, transcriptRevision: state.transcript.revision, change: { type: 'update', id: editId, replacement: 'very really' } }, crypto.randomUUID());
  await f.reference(editId); await f.request('dubs.generate', { editId });
  const before = await f.state(), takeId = before.dubs.dubs[0].selectedTakeId;
  await f.request('dubs.fit', { editId, mode: 'pieces' });
  const fitted = await f.state(), take = fitted.dubs.dubs[0].takes[0];
  assert.equal(f.calls.length, 1); assert.equal(take.id, takeId); assert.equal(take.blocks.length, 2);
  assert.equal(take.blocks[0].sourceEnd, take.blocks[1].sourceStart); assert.ok(take.blocks.every(block => Number.isFinite(block.autoGain)));
  await assert.rejects(f.request('dubs.fit', { editId, mode: 'segment' }), /cannot overlap/);
  assert.deepEqual((await f.state()).dubs, fitted.dubs);
  await f.request('dubs.fit', { editId, mode: 'phrase' }); assert.equal((await f.state()).dubs.dubs[0].takes[0].blocks.length, 1);
});

test('adding an ignore region over a moved take requires scoped clearing and preserves the edit and unrelated take', async t => {
  const f = await generated(t), state = await f.state(), first = state.dubs.dubs[0], block = first.takes[0].blocks[0];
  await mutation(f, first.editId, { type: 'block', blockId: block.id, start: 12 });
  const change = { type: 'addIgnore', start: 12, end: 14 };
  await assert.rejects(f.orchestrator.execute('transcript.change', { work: f.work, revision: state.transcript.revision, change }, crypto.randomUUID()), error => error.code === 'DEPENDENCIES_EXIST');
  await f.orchestrator.execute('transcript.change', { work: f.work, revision: state.transcript.revision, change, confirmClear: true }, crypto.randomUUID());
  const after = await f.state(); assert.equal(after.edits.edits.length, 3); assert.equal(after.dubs.dubs.length, 1); assert.notEqual(after.dubs.dubs[0].editId, first.editId);
});

test('provider and final-commit failures retain all old takes and never claim a saved generation', async t => {
  const f = await generated(t), before = (await f.state()).dubs;
  f.fail = true; await assert.rejects(f.request('dubs.generate', { editId: f.ids[0] }), /unavailable/); f.fail = false;
  assert.deepEqual((await f.state()).dubs, before);
  const storage = Object.create(f.storage), write = f.storage.writeJson.bind(f.storage); let failed = false;
  storage.writeJson = async (path, value) => { if (!failed && path.endsWith('title.json') && value.artifacts?.dubs !== (await Title.open({ work: f.work, storage: f.storage })).artifacts.dubs) { failed = true; throw new Error('Disk full at commit'); } return write(path, value); };
  const orchestrator = f.create(storage); await orchestrator.initialize();
  await assert.rejects(f.request('dubs.generate', { editId: f.ids[0] }, orchestrator), /Disk full/);
  const restarted = f.create(); await restarted.initialize(); assert.deepEqual((await f.state(restarted)).dubs, before);
});

test('an overlong new take is retained unplaced while the old selection stays active, and manual speed can place it', async t => {
  const f = await generated(t), before = await f.state(), dub = before.dubs.dubs[0]; f.tokenSeconds = 3;
  await f.request('dubs.generate', { editId: dub.editId });
  let state = await f.state(), saved = state.dubs.dubs[0];
  assert.equal(saved.takes.length, 2); assert.equal(saved.selectedTakeId, dub.selectedTakeId); assert.ok(saved.takes[1].unplacedBlocks); assert.equal(saved.takes[1].blocks.length, 0);
  await mutation(f, dub.editId, { type: 'take', takeId: saved.takes[1].id });
  await mutation(f, dub.editId, { type: 'place', speed: 10 });
  state = await f.state(); saved = state.dubs.dubs[0]; assert.equal(saved.takes[1].unplacedBlocks, undefined); assert.equal(saved.takes[1].blocks[0].speed, 10);
  assert.equal(saved.takes[0].blocks[0].id, dub.takes[0].blocks[0].id);
});

test('revision/workspace checks reject old commands, disabled edits retain takes, and wording changes clear only their own takes', async t => {
  const f = await generated(t), before = await f.state();
  await assert.rejects(f.request('dubs.change', { revision: 0, change: { type: 'take', editId: f.ids[0], takeId: before.dubs.dubs[0].selectedTakeId } }), /changed/);
  await assert.rejects(f.request('dubs.generate', { work: join(f.work, 'other'), editId: f.ids[0] }), /selected title/);
  const saveEdit = async change => { const state = await f.state(); return f.orchestrator.execute('edits.change', { work: f.work, revision: state.edits.revision, transcriptRevision: state.transcript.revision, change }, crypto.randomUUID()); };
  await saveEdit({ type: 'setCategories', enabledCategories: [] }); assert.deepEqual((await f.state()).dubs, before.dubs);
  await saveEdit({ type: 'setCategories', enabledCategories: ['manual'] });
  await assert.rejects(saveEdit({ type: 'update', id: f.ids[0], replacement: 'very' }), error => error.code === 'DEPENDENCIES_EXIST');
  const state = await f.state(); await f.orchestrator.execute('edits.change', { work: f.work, revision: state.edits.revision, transcriptRevision: state.transcript.revision, confirmClear: true, change: { type: 'update', id: f.ids[0], replacement: 'very' } }, crypto.randomUUID());
  const after = await f.state(); assert.equal(after.dubs.dubs.length, 1); assert.equal(after.dubs.dubs[0].editId, f.ids[1]);
});

test('phrase and word-target fitting retain full replacement content with automatic limits, while manual speed is unrestricted', () => {
  const sourceWords = [{ id: 'a', word: 'a', start: 2, end: 2.5 }, { id: 'b', word: 'b', start: 2.5, end: 3 }], edit = { id: 'edit', start: 2, end: 3, wordIds: ['a', 'b'] };
  const words = [{ word: 'very', editId: 'edit', start: .1, end: 1 }, { word: 'very', editId: 'edit', start: 1, end: 2 }, { word: 'cold', editId: 'edit', start: 2, end: 3.1 }];
  const blocks = Dubber.fittedBlocks(edit, words, 4, { fit: 'words' }, { sourceWords, minTempo: .75, maxTempo: 1.35, padSeconds: .05 });
  assert.equal(blocks.length, 1); assert.equal(blocks[0].speed, 1.35); assert.equal(blocks[0].sourceEnd, 3.15);
  assert.ok(AudioComposer.tempoFilters(8).includes('atempo=2')); assert.ok(AudioComposer.tempoFilters(.1).includes('atempo=0.5'));
  const anchored = Dubber.fittedBlocks({ ...edit, wordIds: ['a', 'b'] }, [{ word: 'really', editId: 'edit', start: .1, end: .25 }, { word: 'quite', editId: 'edit', start: .3, end: .45 }, { word: 'cold', editId: 'edit', start: .55, end: .9 }], 1,
    { fit: 'words' }, { sourceWords: [{ ...sourceWords[0], word: 'damn' }, { ...sourceWords[1], word: 'cold' }], minTempo: .75, maxTempo: 1.35, padSeconds: 0 });
  assert.equal(anchored.length, 2); assert.equal(anchored[0].sourceEnd, .45); assert.equal(anchored[1].start, 2.5);
  const transcript = Transcript.forStudio({ duration: 10, transcript: Transcript.fromObject({ schema_version: 1, segments: [{ id: 's', start: 2, end: 3, text: 'a b', words: sourceWords.map(word => ({ word: word.id, start: word.start, end: word.end })) }] }) });
  const edits = Edits.forStudio({ transcript }).changed(transcript, { type: 'add', segmentId: 's', scope: 'segment', replacement: 'very very cold' });
  const model = Dubs.fromObject({ schema_version: 2, revision: 0, dubs: [{ editId: edits.edits[0].id, selectedTakeId: 'take', takes: [{ id: 'take', duration: 4, blocks }] }] });
  assert.equal(model.changed({ type: 'block', editId: edits.edits[0].id, blockId: blocks[0].id, speed: 12 }, transcript, edits).dubs[0].takes[0].blocks[0].speed, 12);
});

test('composer uses complementary fades and identical samples across window boundaries, leaving unrelated audio intact', async t => {
  const path = await directory(t), ffmpeg = FFmpeg.fromObject(), storage = Storage.fromObject({ root: path }), composer = AudioComposer.fromObject({ ffmpeg, storage });
  const source = join(path, 'source.wav'), dub = join(path, 'dub.wav');
  await ffmpeg.write(['-f', 'lavfi', '-i', 'aevalsrc=0.2:s=48000:d=4', '-c:a', 'pcm_f32le'], source);
  await ffmpeg.write(['-f', 'lavfi', '-i', 'aevalsrc=-0.2:s=48000:d=2', '-c:a', 'pcm_f32le'], dub);
  const blocks = [{ start: 1, end: 3, path: dub, sourceStart: 0, sourceEnd: 2, speed: 1, gain: 1, fadeIn: 1, fadeOut: .25 }];
  await composer.compose({ source, duration: 4, blocks, directory: join(path, 'full'), output: join(path, 'full.wav') });
  await composer.compose({ source, start: 1.3, duration: 1, blocks, directory: join(path, 'window'), output: join(path, 'window.wav') });
  const full = await AudioComposer.samples(join(path, 'full.wav')), window = await AudioComposer.samples(join(path, 'window.wav'));
  assert.ok(Math.abs(full[4800] - .2) < .00001); assert.ok(Math.abs(full[Math.round(1.4 * 48000)] - .04) < .00002); assert.ok(Math.abs(full[Math.round(2.5 * 48000)] + .2) < .00002);
  for (let index = 0; index < window.length; index += 97) assert.ok(Math.abs(window[index] - full[Math.round(1.3 * 48000) + index]) < .00003);
});

test('new preview windows change with arrangements, survive restart, and share composition with export', async t => {
  const f = await generated(t), state = await f.state(), originalBytes = await readFile(f.input);
  const first = await f.request('dubs.preview', { time: 5, mode: 'new' }), original = await f.request('dubs.preview', { time: 5, mode: 'original' });
  assert.match(first.url, /composed-/); assert.match(original.url, /original-/);
  const block = state.dubs.dubs[0].takes[0].blocks[0]; await mutation(f, f.ids[0], { type: 'block', blockId: block.id, gain: .5 });
  const second = await f.request('dubs.preview', { time: 5, mode: 'new' }); assert.notEqual(second.url, first.url);
  await assert.rejects(f.orchestrator.execute('title.patch', {}, crypto.randomUUID()), /Missing dub/);
  await f.reference(f.ids[2], ['second']); await f.request('dubs.generate', { editId: f.ids[2] });
  const exported = await f.orchestrator.execute('title.patch', {}, crypto.randomUUID()); assert.ok(exported.title.artifacts.patchedAudio);
  await f.orchestrator.execute('title.assemble', {}, crypto.randomUUID());
  assert.deepEqual(await readFile(f.input), originalBytes);
  assert.equal(await f.orchestrator.mediaPath('take', state.dubs.dubs[0].selectedTakeId, join(f.work, 'other')), null);
});

test('surround composition preserves other channels, while stereo replaces both channels only inside the dub', async t => {
  const path = await directory(t), ffmpeg = FFmpeg.fromObject(), storage = Storage.fromObject({ root: path }), composer = AudioComposer.fromObject({ ffmpeg, storage }), dub = join(path, 'voice.wav');
  await ffmpeg.write(['-f', 'lavfi', '-i', 'aevalsrc=-0.1:s=48000:d=0.5', '-c:a', 'pcm_f32le'], dub);
  for (const [layout, levels] of [['5.1', [.01, .02, .1, .03, .04, .05]], ['stereo', [.1, .2]]]) {
    const source = join(path, `${layout}.wav`), output = join(path, `${layout}-composed.wav`);
    await ffmpeg.write(['-f', 'lavfi', '-i', `aevalsrc=${levels.join('|')}:s=48000:d=1:c=${layout}`, '-c:a', 'pcm_f32le'], source);
    await composer.compose({ source, duration: 1, blocks: [{ path: dub, start: .2, end: .7, sourceStart: 0, sourceEnd: .5, speed: 1, fadeIn: 0, fadeOut: 0, gain: 1 }], directory: join(path, `${layout}-parts`), output });
    for (let channel = 0; channel < levels.length; channel++) {
      const mono = join(path, `${layout}-${channel}.wav`); await ffmpeg.write(['-i', output, '-af', `pan=mono|c0=c${channel}`, '-c:a', 'pcm_f32le'], mono);
      const samples = await AudioComposer.samples(mono), expected = layout === 'stereo' || channel === 2 ? -.1 : levels[channel];
      assert.ok(Math.abs(samples[4800] - levels[channel]) < .00001); assert.ok(Math.abs(samples[24000] - expected) < .00001); assert.ok(Math.abs(samples[43000] - levels[channel]) < .00001);
    }
  }
});

test('schemas validate forced alignment and dub controls, rejecting arbitrary paths and invalid adjustments', () => {
  const communication = Communication.fromObject(), message = (op, d, t = 'req') => ({ v: 1, id: 'test', t, op, d });
  const base = { work: 'movie', revision: 0, editRevision: 0, transcriptRevision: 0 };
  communication.validate(message('dubs.change', { ...base, change: { type: 'block', editId: 'e', blockId: 'b', speed: 20 } }));
  assert.throws(() => communication.validate(message('dubs.generate', { ...base, editId: 'e', path: 'other.wav' })));
  assert.throws(() => communication.validate(message('dubs.change', { ...base, change: { type: 'block', editId: 'e', blockId: 'b', speed: 0 } })));
  communication.validate(message('stt.align', { in: 'input.wav', out: 'output.json', text: 'Known words', opts: { lang: 'en' } }));
  communication.validate(message('stt.align', {}, 'ack'));
  assert.throws(() => communication.validate(message('stt.align', { in: 'input.wav', out: 'output.json', text: '', opts: { lang: 'en' } })));
});

test('server generation continues after disconnect, permits state reads while busy, and exposes only registered media', async t => {
  const f = await fixture(t), state = await f.state(), editId = state.edits.edits[0].id; await f.reference(editId); f.delay = 250;
  const server = ApplicationServer.fromObject({ configuration: f.configuration, orchestrator: f.orchestrator, processManager: { async start() {}, async stop() {}, async status() { return {}; } } });
  await server.start(); t.after(() => server.stop());
  const socket = new WebSocket(`ws://127.0.0.1:${server.address.port}/ws`); await new Promise(resolve => socket.once('open', resolve));
  const auditionState = await f.state();
  const auditionResult = new Promise((resolve, reject) => { const handler = raw => { const message = JSON.parse(raw); if (message.id !== 'audition') return; if (message.t === 'err') { socket.off('message', handler); reject(new Error(message.d.msg)); } if (message.t === 'res') { socket.off('message', handler); resolve(message.d.result); } }; socket.on('message', handler); });
  socket.send(JSON.stringify({ v: 1, id: 'audition', t: 'req', op: 'dubs.audition', d: { work: f.work, revision: auditionState.dubs.revision, editRevision: auditionState.edits.revision, transcriptRevision: auditionState.transcript.revision, editId } }));
  const audition = await auditionResult; assert.equal((await fetch(`http://127.0.0.1:${server.address.port}${audition.auditionUrl}`)).status, 200);
  const latest = await f.state(); socket.send(JSON.stringify({ v: 1, id: 'generate', t: 'req', op: 'dubs.generate', d: { work: f.work, revision: latest.dubs.revision, editRevision: latest.edits.revision, transcriptRevision: latest.transcript.revision, editId } }));
  await new Promise(resolve => socket.on('message', raw => { if (JSON.parse(raw).t === 'ack') resolve(); }));
  const active = await f.state(); assert.equal(active.active, 'dubs.generate'); socket.close();
  await f.orchestrator.waitForIdle(); const saved = await f.state(); assert.equal(saved.dubs.dubs.length, 2); assert.equal(saved.active, null);
  const response = await fetch(`http://127.0.0.1:${server.address.port}${saved.dubs.dubs[0].takes[0].url}`, { headers: { Range: 'bytes=0-63' } }); assert.equal(response.status, 206);
  assert.equal((await fetch(`http://127.0.0.1:${server.address.port}/DubView.js`)).status, 200);
});
