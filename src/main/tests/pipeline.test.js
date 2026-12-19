import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FFmpeg } from '../modules/FFmpeg.js';
import { AudioExtractor } from '../modules/services/AudioExtractor.js';
import { PhraseReplacer } from '../modules/services/PhraseReplacer.js';
import { EditPlanner } from '../modules/services/EditPlanner.js';
import { Edits } from '../modules/models/Edits.js';
import { AudioPatcher } from '../modules/services/AudioPatcher.js';
import { MovieAssembler } from '../modules/services/MovieAssembler.js';
import { Communication } from '../modules/Communication.js';

test('Node validates the shared service protocol', () => {
  const communication = Communication.fromObject();
  assert.equal(communication.validate({ v: 1, id: 'a', t: 'req', op: 'stt.transcribe', d: { in: 'a', out: 'b', opts: { lang: 'en', model: 'large-v3', batch: 8 } } }).id, 'a');
  assert.throws(() => communication.validate({ v: 1, id: 'a', t: 'req', op: 'stt.transcribe', d: { in: 'a', out: 'b', opts: { lang: 'en', model: 'large-v3', batch: 0 } } }));
});

test('phrase proposals retain reviewed edits', async () => {
  const transcript = { segments: [{ id: 'seg-00000001', start: 1, end: 2, text: 'Oh damn it.', words: [{ word: 'Oh', start: 1, end: 1.1 }, { word: 'damn', start: 1.2, end: 1.5 }, { word: 'it.', start: 1.6, end: 2 }] }] };
  const phrase = PhraseReplacer.fromObject({ table: { mild: { 'damn it': 'oh no' } }, categories: ['mild'], contextWords: 1 });
  const planner = EditPlanner.fromObject({ phraseReplacer: phrase });
  const first = await planner.plan(transcript, Edits.fromObject(), false);
  assert.equal(first.edits[0].replacement, 'Oh oh no.');
  first.edits[0].status = 'approved';
  first.edits[0].replacement = 'Oh dear.';
  const second = await planner.plan(transcript, first, false);
  assert.equal(second.edits[0].replacement, 'Oh dear.');
  assert.equal(second.edits[0].status, 'approved');
});

test('extract, patch and assemble a short clip', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'becker-bright-'));
  const ffmpeg = FFmpeg.fromObject();
  try {
    const source = join(directory, 'source.mkv'), original = join(directory, 'original.wav');
    const dialogue = join(directory, 'dialogue.wav'), dub = join(directory, 'dub.wav');
    const patched = join(directory, 'patched.wav'), output = join(directory, 'clean.mkv');
    await ffmpeg.write(['-f', 'lavfi', '-i', 'color=c=black:s=160x90:r=10:d=1', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-shortest', '-c:v', 'ffv1', '-c:a', 'flac'], source);
    const info = await AudioExtractor.fromObject({ ffmpeg }).extract(source, original, dialogue);
    assert.equal(info.channels, 1);
    await ffmpeg.write(['-f', 'lavfi', '-i', 'sine=frequency=880:duration=0.2', '-c:a', 'pcm_f32le'], dub);
    await AudioPatcher.fromObject().patch(original, patched, [{ path: dub, start: 0.2, duration: 0.2 }]);
    await MovieAssembler.fromObject({ ffmpeg }).assemble(source, patched, output);
    const result = await ffmpeg.probe(output);
    assert.equal(result.streams.filter(stream => stream.codec_type === 'audio').length, 2);
    assert.equal(result.streams.filter(stream => stream.codec_type === 'video').length, 1);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
