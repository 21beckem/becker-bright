import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { DubStudioFixture } from './fixtures/DubStudioFixture.js';
import { Orchestrator } from '../modules/Orchestrator.js';
import { Title } from '../modules/models/Title.js';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'bright-review-'));
  t.after(async () => { assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(directory.includes('bright-review-')); await rm(directory, { recursive: true, force: true }); });
  return DubStudioFixture.fromObject({ directory }).start();
}
async function ready(f) {
  const state = await f.state();
  await f.reference(state.edits.edits[0].id); await f.request('dubs.generate', { editId: state.edits.edits[0].id });
  await f.reference(state.edits.edits[2].id, ['second']); await f.request('dubs.generate', { editId: state.edits.edits[2].id });
}
test('Review exports a separate MKV with edited/default and original audio, persists it, and withdraws stale download links', async t => {
  const f = await fixture(t); await ready(f); const original = await readFile(f.input);
  const exported = await f.request('review.export'); assert.ok(exported.outputCurrent); assert.match(exported.outputUrl, /download=1/);
  const output = await f.orchestrator.mediaPath('reviewExport', null, f.work), info = await f.ffmpeg.probe(output);
  assert.equal(info.streams.filter(stream => stream.codec_type === 'audio').length, 2);
  assert.equal(info.streams.find(stream => stream.codec_type === 'audio').disposition.default, 1);
  assert.equal(info.streams.find(stream => stream.codec_type === 'video').codec_name, 'ffv1');
  assert.deepEqual(await readFile(f.input), original);
  const restarted = f.create(); await restarted.initialize(); assert.ok((await restarted.execute('review.get', { work: f.work }, 'read')).outputCurrent);
  assert.equal(await f.orchestrator.mediaPath('reviewExport', null, join(f.work, 'wrong')), null);
  const state = await f.state(), dub = state.dubs.dubs[0], block = dub.takes.find(take => take.id === dub.selectedTakeId).blocks[0];
  await f.request('dubs.change', { change: { type: 'block', editId: dub.editId, blockId: block.id, gain: .7 } });
  assert.equal((await f.orchestrator.execute('review.get', { work: f.work }, 'changed')).outputCurrent, false);
  assert.equal(await f.orchestrator.mediaPath('reviewExport', null, f.work), null);
});
test('missing dubs and stale revisions cannot silently export original dialogue in place of enabled edits', async t => {
  const f = await fixture(t);
  await assert.rejects(f.request('review.export'), /Missing dub/);
  await assert.rejects(f.request('review.export', { editRevision: 99 }), error => error.code === 'REVISION_CONFLICT');
  await assert.rejects(f.request('review.export', { work: join(f.work, 'wrong') }), /selected title/);
  assert.equal((await f.orchestrator.execute('review.get', { work: f.work }, 'read')).outputUrl, null);
});
test('disabled edits can export unchanged audio, and assembly failure retains the last successful export', async t => {
  const f = await fixture(t), state = await f.state();
  await f.orchestrator.execute('edits.change', { work: f.work, revision: state.edits.revision, transcriptRevision: state.transcript.revision, change: { type: 'setCategories', enabledCategories: [] } }, 'disable');
  assert.ok((await f.request('review.export')).outputCurrent);
  const title = await Title.open({ work: f.work, storage: f.storage }), previous = title.artifacts.output;
  const orchestrator = Orchestrator.fromObject({ configuration: f.configuration, storage: f.storage, ffmpeg: f.ffmpeg, clients: f.clients, services: { assembler: { async assemble() { throw new Error('Simulated assembly failure'); } } }, rewriteFactory: () => { throw new Error('Not used'); } });
  await orchestrator.initialize(); await assert.rejects(f.request('review.export', {}, orchestrator), /assembly failure/);
  const saved = await Title.open({ work: f.work, storage: f.storage }); assert.equal(saved.artifacts.output, previous);
  const review = await orchestrator.execute('review.get', { work: f.work }, 'read'); assert.ok(review.outputCurrent); assert.match(review.exportError, /assembly failure/);
});
