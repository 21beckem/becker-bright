import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FFmpeg } from '../modules/FFmpeg.js';
import { Storage } from '../modules/Storage.js';
import { Transcript } from '../modules/models/Transcript.js';
import { VoiceReference } from '../modules/models/VoiceReference.js';
import { VoiceReferenceBuilder } from '../modules/services/VoiceReferenceBuilder.js';

test('reference selections are validated before media processing', async () => {
  const builder = VoiceReferenceBuilder.fromObject({
    storage: { exists: async () => false },
    ffmpeg: { probe: async () => { throw new Error('Unexpected probe'); } },
  });
  const base = { source: 'source.wav', output: 'reference.wav' };
  for (const input of [
    {}, { ranges: [] }, { ranges: [{ start: -1, end: 2 }] },
    { ranges: [{ start: 1, end: 1 }] }, { ranges: [{ start: 0, end: Infinity }] },
    { ranges: [{ start: 0, end: 2 }, { start: 1, end: 3 }] },
    { ranges: [{ start: 0, end: 1 }], segmentIds: ['seg-1'] },
    { segmentIds: ['missing'] }, { segmentIds: ['x', 'x'] },
  ]) await assert.rejects(builder.build({ ...base, ...input }), error => !error.message.includes('Unexpected probe'));
  assert.throws(() => VoiceReferenceBuilder.fromObject({ gapSeconds: -1 }));
  assert.throws(() => VoiceReferenceBuilder.fromObject({ fadeSeconds: NaN }));
});

test('reference builder extracts center dialogue, adds silence, and saves provenance', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'becker-reference-'));
  const ffmpeg = FFmpeg.fromObject(), storage = Storage.fromObject({ root: directory });
  try {
    const source = join(directory, 'source.wav'), output = join(directory, 'voice.wav');
    await ffmpeg.write(['-f', 'lavfi', '-i', 'aevalsrc=0.1*sin(2*PI*330*t)|0|0.1*sin(2*PI*880*t)|0|0|0:s=48000:d=2:c=5.1', '-c:a', 'pcm_f32le'], source);
    const sourceBytes = await readFile(source);
    const transcript = Transcript.fromObject({ schema_version: 1, segments: [
      { id: 'seg-first', start: 0.01, end: 0.4, text: 'First.', words: [] },
      { id: 'seg-last', start: 1.6, end: 2, text: 'Last.', words: [] },
    ] });
    const builder = VoiceReferenceBuilder.fromObject({ ffmpeg, storage });
    const reference = await builder.build({ source, output, transcript, segmentIds: ['seg-last', 'seg-first'] });
    const record = reference.toObject();
    assert.equal(record.audioStreamIndex, 0);
    assert.equal(record.selections[0].segmentId, 'seg-first');
    assert.equal(record.selections[0].start, 0);
    assert.equal(record.selections[1].end, 2);
    assert.ok(Math.abs(reference.duration - 1.15) < 0.001);
    assert.deepEqual((await VoiceReference.load(`${output}.json`, storage)).toObject(), record);
    record.selections[0].start = 999;
    assert.equal(reference.toObject().selections[0].start, 0);
    assert.deepEqual(await readFile(source), sourceBytes);

    const decoded = join(directory, 'decoded.f32');
    await ffmpeg.write(['-i', output, '-f', 'f32le', '-c:a', 'pcm_f32le'], decoded);
    const samples = await readFile(decoded);
    const projection = frequency => {
      let sin = 0, cos = 0;
      for (let i = 1000; i < 8000; i++) {
        const phase = 2 * Math.PI * frequency * i / 24000;
        sin += samples.readFloatLE(i * 4) * Math.sin(phase);
        cos += samples.readFloatLE(i * 4) * Math.cos(phase);
      }
      return Math.hypot(sin, cos);
    };
    assert.ok(projection(880) > 100 * projection(330), 'center audio should dominate the unrelated left channel');
    for (let i = 12000; i < 15000; i++) assert.ok(Math.abs(samples.readFloatLE(i * 4)) < 0.0001, 'gap must contain silence');
    const bytes = await readFile(output);
    await assert.rejects(builder.build({ source, output, ranges: [{ start: 0, end: 1 }] }), /must be new/);
    assert.deepEqual(await readFile(output), bytes);
    assert.ok(!(await readdir(directory)).some(name => name.startsWith('.reference-')));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('reference CLI selects a track and supports segment IDs and explicit ranges', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'becker-reference-cli-'));
  const ffmpeg = FFmpeg.fromObject();
  try {
    const source = join(directory, 'tracks.mkv'), output = join(directory, 'ranges.wav');
    const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
    await ffmpeg.write(['-f', 'lavfi', '-i', 'sine=frequency=220:duration=1', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=2', '-map', '0:a', '-map', '1:a', '-c:a', 'flac'], source);
    await ffmpeg.run(process.execPath, [cli, 'reference', '--input', source, '--output', output, '--track', '1', '--ranges', '0:0.4,0.42:0.7', '--work', directory]);
    const record = JSON.parse(await readFile(`${output}.json`, 'utf8'));
    assert.equal(record.audioTrack, 1);
    assert.equal(record.audioStreamIndex, 1);
    assert.equal(record.selections[0].end, record.selections[1].start);
    const transcriptPath = join(directory, 'transcript.json');
    await writeFile(transcriptPath, JSON.stringify({ schema_version: 1, segments: [{ id: 'seg-00000001', start: 0.1, end: 0.5, text: 'Line.', words: [] }] }));
    const selectedOutput = join(directory, 'segments.wav');
    await ffmpeg.run(process.execPath, [cli, 'reference', '--input', source, '--output', selectedOutput, '--transcript', transcriptPath, '--select', 'seg-00000001', '--work', directory]);
    const selected = JSON.parse(await readFile(`${selectedOutput}.json`, 'utf8'));
    assert.equal(selected.selections[0].segmentId, 'seg-00000001');
    assert.ok(selected.duration > 0);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('reference publication rolls back on metadata failure and rejects invalid source requests', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'becker-reference-failure-'));
  const ffmpeg = FFmpeg.fromObject(), storage = Storage.fromObject({ root: directory });
  try {
    const source = join(directory, 'source.wav'), output = join(directory, 'voice.wav');
    await ffmpeg.write(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'pcm_s16le'], source);
    const builder = VoiceReferenceBuilder.fromObject({ ffmpeg, storage });
    await assert.rejects(builder.build({ source, output, ranges: [{ start: 0, end: 2 }] }), /outside/);
    await assert.rejects(builder.build({ source, output, audioTrack: 1, ranges: [{ start: 0, end: 0.5 }] }), /does not exist/);
    storage.writeNewJson = async () => { throw new Error('Disk write failed'); };
    await assert.rejects(builder.build({ source, output, ranges: [{ start: 0, end: 0.5 }] }), /Disk write failed/);
    assert.equal(await storage.exists(output), false);
    assert.equal(await storage.exists(`${output}.json`), false);
    assert.deepEqual(await readdir(directory), ['source.wav']);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('manual CLI plans offline, records reviews, and applies saved transcript corrections', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'becker-review-cli-'));
  const ffmpeg = FFmpeg.fromObject();
  try {
    const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
    const source = join(directory, 'transcript.json'), changes = join(directory, 'changes.json');
    const table = join(directory, 'phrases.json'), topics = join(directory, 'topics.txt'), config = join(directory, 'config.json');
    await writeFile(source, JSON.stringify({ schema_version: 1, segments: [{ id: 'line', text: 'Damn cold.', start: 1, end: 2, words: [] }] }));
    await writeFile(changes, JSON.stringify({ corrections: [{ segmentId: 'line', text: 'Damp cold.', start: 1.1 }] }));
    await writeFile(table, JSON.stringify({ mild: { damn: 'wow' } }));
    await writeFile(topics, '');
    await writeFile(config, JSON.stringify({ phraseTablePath: table, topicsPath: topics, categories: ['mild'] }));
    const base = ['--work', directory, '--config', config];
    await ffmpeg.run(process.execPath, [cli, 'plan', '--transcript', source, '--ai', 'false', '--topics', 'false', ...base]);
    const editsPath = join(directory, 'edits.json');
    let edits = JSON.parse(await readFile(editsPath, 'utf8'));
    assert.equal(edits.edits[0].unresolved, true);
    const id = edits.edits[0].id;
    await ffmpeg.run(process.execPath, [cli, 'review-edit', '--edit', id, '--status', 'approved', '--replacement', 'Very cold.', ...base]);
    edits = JSON.parse(await readFile(editsPath, 'utf8'));
    assert.equal(edits.edits[0].unresolved, false);
    await ffmpeg.run(process.execPath, [cli, 'correct-transcript', '--transcript', source, '--changes', changes, ...base]);
    edits = JSON.parse(await readFile(editsPath, 'utf8'));
    assert.equal(edits.edits[0].stale, true);
    await assert.rejects(ffmpeg.run(process.execPath, [cli, 'review-edit', '--edit', id, '--status', 'approved', ...base]), /Explicit start and end/);
    await ffmpeg.run(process.execPath, [cli, 'review-edit', '--edit', id, '--status', 'approved', '--start', '1.1', '--end', '2', ...base]);
    await ffmpeg.run(process.execPath, [cli, 'plan', '--transcript', source, '--ai', 'false', '--topics', 'false', ...base]);
    edits = JSON.parse(await readFile(editsPath, 'utf8'));
    assert.equal(edits.edits[0].stale, false);
    assert.equal(edits.edits[0].status, 'approved');
    assert.equal(JSON.parse(await readFile(source, 'utf8')).segments[0].text, 'Damn cold.');
  } finally { await rm(directory, { recursive: true, force: true }); }
});
