import test from 'node:test';
import assert from 'node:assert/strict';
import { Transcript } from '../modules/models/Transcript.js';
import { Edits } from '../modules/models/Edits.js';
import { PhraseReplacer } from '../modules/services/PhraseReplacer.js';
import { TopicRewriter } from '../modules/services/TopicRewriter.js';
import { EditPlanner } from '../modules/services/EditPlanner.js';
import { Dubber } from '../modules/services/Dubber.js';
import { AudioPatcher } from '../modules/services/AudioPatcher.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const transcript = () => Transcript.fromObject({ schema_version: 1, segments: [
  { id: 'cold', start: 1, end: 3, text: "It's cold, damn cold.", words: [] },
  { id: 'shock', start: 5, end: 6, text: 'Holy shit!', words: [] },
] });
const phrases = () => PhraseReplacer.fromObject({ table: { mild: { damn: 'wow' }, strong: { 'holy shit': 'oh my word' } } });
const planner = response => EditPlanner.fromObject({ phraseReplacer: phrases(),
  topicRewriter: TopicRewriter.fromObject({ topics: 'Sexual references', client: { rewrite: async prompt => {
    assert.ok(prompt.includes("It's cold, damn cold."));
    assert.ok(prompt.includes('suggestedReplacement'));
    assert.ok(prompt.includes('syllable'));
    assert.ok(prompt.includes('p/b/m'));
    return response;
  } } }),
});

test('AI can replace an awkward table suggestion using original dialogue and lip guidance', async () => {
  const result = await planner({ edits: [
    { id: 'cold', scope: 'line', replacement: "It's cold, really cold.", reason: 'Natural emphasis', topic: false },
    { id: 'shock', scope: 'phrase', suggestionIndex: 1, replacement: 'Oh shoot!', reason: 'Short exclamation' },
  ] }).plan(transcript());
  assert.equal(result.edits[0].replacement, "It's cold, really cold.");
  assert.equal(result.edits[1].replacement, 'Oh shoot!');
  assert.deepEqual(result.edits[0].categories, ['mild']);
  assert.deepEqual(result.edits[1].categories, ['strong']);
  assert.ok(result.edits.every(edit => edit.status === 'proposed' && !edit.unresolved));
});

test('omissions and residual profanity stay visible and cannot be approved by changing status alone', async () => {
  const missing = await planner({ edits: [] }).plan(transcript());
  assert.equal(missing.edits.length, 2);
  assert.ok(missing.edits.every(edit => edit.unresolved && edit.warnings.includes('AI_DID_NOT_RESOLVE_PHRASE')));
  missing.edits[0].status = 'approved';
  assert.throws(() => missing.approved(), /explicit review/);
  const residual = await planner({ edits: [{ id: 'cold', replacement: 'Damn, it is cold.' }] }).plan(transcript());
  assert.ok(residual.edits[0].warnings.includes('REPLACEMENT_STILL_MATCHES_FILTER'));
});

test('phrase refinement works with topics disabled and preserves timed windows', async () => {
  const input = Transcript.fromObject({ schema_version: 1, segments: [{ id: 'timed', start: 0, end: 5, text: 'One two damn four five six seven eight nine.',
    words: 'One two damn four five six seven eight nine.'.split(' ').map((word, index) => ({ word, start: index / 2, end: (index + 1) / 2 })) }] });
  const replacer = PhraseReplacer.fromObject({ table: { mild: { damn: 'wow' } }, categories: ['mild'], contextWords: 0 });
  const rewriter = TopicRewriter.fromObject({ client: { rewrite: async () => ({ edits: [{ id: 'timed', scope: 'phrase', suggestionIndex: 0, replacement: 'really' }] }) } });
  const result = await EditPlanner.fromObject({ phraseReplacer: replacer, topicRewriter: rewriter }).plan(input, Edits.fromObject(), false, { useAi: true });
  assert.equal(result.edits[0].start, 1);
  assert.equal(result.edits[0].end, 1.5);
  assert.equal(result.edits[0].replacement, 'really');
});

test('invalid model IDs, scopes and duplicate proposals are rejected', async () => {
  for (const edits of [
    [{ id: 'missing', replacement: 'Clean.' }],
    [{ id: 'cold', scope: 'unknown', replacement: 'Clean.' }],
    [{ id: 'cold', scope: 'phrase', suggestionIndex: 99, replacement: 'Clean.' }],
    [{ id: 'cold', replacement: 'Clean.' }, { id: 'cold', replacement: 'Again.' }],
    [{ id: 'cold', replacement: '' }],
  ]) await assert.rejects(planner({ edits }).plan(transcript()));
});

test('multiple untimed phrase matches share one whole-line proposal', () => {
  const result = phrases().proposals({ segments: [{ id: 'line', start: 0, end: 10, text: 'Damn, this is very very very very cold. Holy shit!', words: [] }] });
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].categories, ['mild', 'strong']);
});

test('full-line edits supersede phrases and preserve all phrase categories', async () => {
  const result = await planner({ edits: [
    { id: 'cold', scope: 'phrase', suggestionIndex: 0, replacement: "It's cold, really cold." },
    { id: 'cold', scope: 'line', replacement: 'Freezing out here.', topic: true },
  ] }).plan(transcript());
  assert.equal(result.edits.filter(edit => edit.segmentId === 'cold').length, 1);
  assert.deepEqual(result.edits[0].categories, ['mild', 'topic']);
});

test('reviewed text survives replanning and transcript changes make it stale', async () => {
  const instance = planner({ edits: [{ id: 'cold', replacement: 'Very cold.' }] });
  const first = await instance.plan(transcript());
  const reviewed = first.review(first.edits[0].id, { status: 'approved', replacement: 'So cold.' }, transcript());
  const changed = transcript();
  changed.segments[0].text = 'It is extremely cold.';
  const next = await instance.plan(changed, reviewed, false, { useAi: false });
  assert.equal(next.edits[0].replacement, 'So cold.');
  assert.equal(next.edits[0].status, 'approved');
  assert.equal(next.edits[0].stale, true);
  assert.throws(() => next.approved(), /explicit review/);
});

test('regeneration uses new attempt paths and stale dubs cannot be patched', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'becker-dub-attempt-'));
  try {
    const edits = Edits.fromObject({ edits: [{ id: 'edit-one', segmentId: 'cold', start: 1, end: 2, replacement: 'Very cold.', status: 'approved' }] });
    const requests = [];
    const dubber = Dubber.fromObject({ client: { generate: async (_text, _reference, path) => {
      requests.push(path); return { out: path, duration: 1.1 };
    } }, ffmpeg: { write: async () => {} } });
    const first = await dubber.dub(edits, directory, 'reference.wav', 24000, { takes: 1 });
    const second = await dubber.dub(edits, directory, 'reference.wav', 24000, { takes: 1 });
    assert.notEqual(requests[0], requests[1]);
    assert.notEqual(first[0].path, second[0].path);
    edits.assertDubs(second);
    await assert.rejects(AudioPatcher.fromObject().patch('unused.wav', 'unused-output.wav', [{ ...second[0], stale: true }]), /Stale dubs/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
