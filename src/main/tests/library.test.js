import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, rename, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { WebSocket } from 'ws';
import { Library } from '../modules/models/Library.js';
import { Storage } from '../modules/Storage.js';
import { FFmpeg } from '../modules/FFmpeg.js';
import { Configuration } from '../modules/Configuration.js';
import { ApplicationServer } from '../modules/ApplicationServer.js';
import { Orchestrator } from '../modules/Orchestrator.js';
import { Communication } from '../modules/Communication.js';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'bright-library-'));
  t.after(async () => {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.ok(directory.includes('bright-library-'));
    await rm(directory, { recursive: true, force: true });
  });
  const storage = Storage.fromObject({ root: directory });
  const ffmpeg = FFmpeg.fromObject();
  const indexPath = join(directory, 'state', 'library.json'), workspaceDirectory = join(directory, 'titles');
  const createLibrary = (overrides = {}) => Library.fromObject({ storage, ffmpeg, indexPath, workspaceDirectory, ...overrides });
  const video = async (name = 'First movie.mkv') => {
    const input = join(directory, name);
    await ffmpeg.write(['-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=10:d=0.4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.4',
      '-f', 'lavfi', '-i', 'sine=frequency=660:duration=0.4', '-map', '0:v', '-map', '1:a', '-map', '2:a', '-metadata:s:a:0', 'language=eng',
      '-metadata:s:a:1', 'language=swe', '-c:v', 'ffv1', '-c:a', 'flac', '-shortest'], input);
    return input;
  };
  return { directory, storage, ffmpeg, indexPath, workspaceDirectory, createLibrary, video };
}

test('two videos, tracks, duplicate prevention, source preservation and restart persistence', async t => {
  const f = await fixture(t), library = f.createLibrary();
  assert.deepEqual((await library.list()).titles, []);
  const first = await f.video(), second = await f.video('Second movie.mkv');
  const originalBytes = await readFile(first);
  const media = await library.inspect(first);
  assert.deepEqual(media.tracks.map(track => [track.index, track.language]), [[0, 'eng'], [1, 'swe']]);
  const one = await library.add({ input: first, track: 1 });
  const two = await library.add({ input: second });
  assert.notEqual(one.title.id, two.title.id);
  assert.notEqual(one.title.work, two.title.work);
  assert.equal(one.title.track, 1);
  assert.equal(one.title.status, 'Not started');
  assert.equal((await library.add({ input: first, track: 1 })).duplicate, true);
  assert.equal((await library.add({ work: one.title.work })).duplicate, true);
  assert.equal((await library.list()).titles.length, 2);
  const opened = await library.open(one.title.id);
  assert.equal(opened.title.input, first);
  assert.ok(opened.summary.lastOpenedAt);
  const restored = f.createLibrary();
  assert.deepEqual((await restored.list()).titles.map(title => title.id), [one.title.id, two.title.id]);
  assert.equal((await restored.list()).titles[0].lastOpenedAt, opened.summary.lastOpenedAt);
  assert.deepEqual(await readFile(first), originalBytes);
});

test('existing workspaces preserve saved work and remain registered when sources or workspaces disappear', async t => {
  const f = await fixture(t), input = await f.video(), library = f.createLibrary();
  const added = await library.add({ input }), work = added.title.work;
  const titlePath = join(work, 'title.json');
  const record = await f.storage.readJson(titlePath);
  const transcript = join(work, 'transcript.json');
  await f.storage.writeJson(transcript, { schema_version: 1, segments: [] });
  await f.storage.writeJson(titlePath, { ...record, artifacts: { transcript } });
  const before = await readFile(titlePath);
  const other = f.createLibrary({ indexPath: join(f.directory, 'other-library.json') });
  const imported = await other.add({ work });
  assert.equal(imported.title.status, 'Transcript available');
  assert.deepEqual(await readFile(titlePath), before);
  await rename(input, `${input}.offline`);
  assert.equal((await other.list()).titles[0].status, 'Source unavailable');
  await assert.rejects(other.open(imported.title.id), /remains in your library/);
  assert.equal((await other.list()).titles.length, 1);
  await rename(`${input}.offline`, input);
  assert.equal((await other.open(imported.title.id)).title.input, input);
  await rename(work, `${work}-offline`);
  assert.equal((await other.list()).titles[0].status, 'Workspace unavailable');
  assert.equal((await other.list()).titles.length, 1);
});

test('invalid inputs and corrupted indexes never replace valid library state', async t => {
  const f = await fixture(t), library = f.createLibrary(), input = await f.video();
  await library.add({ input });
  const saved = await readFile(f.indexPath);
  await assert.rejects(library.add({ input, track: 20 }), /track does not exist/);
  await assert.rejects(library.add({ work: join(f.directory, 'absent') }));
  await assert.rejects(library.add({ input, work: f.directory }), /exclusively/);
  await assert.rejects(library.add({ input: join(f.directory, 'absent.mkv') }), /does not exist/);
  const audio = join(f.directory, 'audio.wav');
  await f.ffmpeg.write(['-f', 'lavfi', '-i', 'sine=duration=0.2'], audio);
  await assert.rejects(library.add({ input: audio }), /video track/);
  assert.deepEqual(await readFile(f.indexPath), saved);
  await writeFile(f.indexPath, '{broken');
  await assert.rejects(library.add({ input }));
  assert.equal(await readFile(f.indexPath, 'utf8'), '{broken');
});

test('failed library writes are reported, leave the existing index intact, and allow recovery by registering the workspace', async t => {
  const f = await fixture(t), input = await f.video();
  let failWrites = false, attemptedRecord;
  const storage = {
    exists: path => f.storage.exists(path), readJson: path => f.storage.readJson(path), sameFile: (...args) => f.storage.sameFile(...args),
    ensureDirectory: path => f.storage.ensureDirectory(path),
    async writeJson(path, record) {
      if (path === f.indexPath && failWrites) { attemptedRecord = record; throw new Error('Simulated disk full'); }
      return f.storage.writeJson(path, record);
    },
  };
  const library = f.createLibrary({ storage });
  const first = await library.add({ input });
  const saved = await readFile(f.indexPath);
  failWrites = true;
  await assert.rejects(library.open(first.title.id), /disk full/);
  assert.deepEqual(await readFile(f.indexPath), saved);
  const second = await f.video('Another movie.mkv');
  await assert.rejects(library.add({ input: second }), /Library was not saved.*register that workspace.*disk full/);
  assert.deepEqual(await readFile(f.indexPath), saved);
  const unsavedWork = attemptedRecord.entries.at(-1).work;
  failWrites = false;
  assert.equal((await library.add({ work: unsavedWork })).duplicate, false);
  assert.equal((await library.list()).titles.length, 2);
});

async function peer(port) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`), pending = new Map();
  socket.on('message', raw => {
    const message = JSON.parse(String(raw)), item = pending.get(message.id);
    if (!item) return;
    item.messages.push(message);
    if (message.t === 'res' || message.t === 'err') { clearTimeout(item.timer); pending.delete(message.id); item.resolve(message); }
  });
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  return { socket, call(op, d = {}) { return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Timed out: ${op}`)); }, 10000);
    pending.set(id, { resolve, timer, messages: [] }); socket.send(JSON.stringify({ v: 1, id, t: 'req', op, d }));
  }); } };
}
async function result(call) { const reply = await call; assert.equal(reply.t, 'res', JSON.stringify(reply)); return reply.d.result; }

test('Library works over WebSocket without speech services; Studio and legacy routes load; server restart restores selection', async t => {
  const f = await fixture(t), input = await f.video();
  const configuration = Configuration.fromObject({ serverPort: 0, startPython: false, stateDirectory: join(f.directory, 'state'), workspaceDirectory: f.workspaceDirectory });
  const processes = { async start() {}, async stop() {}, async status() { return {}; } };
  const start = async () => {
    const orchestrator = Orchestrator.fromObject({ configuration, storage: f.storage, ffmpeg: f.ffmpeg });
    const server = ApplicationServer.fromObject({ configuration, orchestrator, processManager: processes });
    await server.start(); return server;
  };
  let server = await start(), client = await peer(server.address.port);
  t.after(async () => { client.socket.terminate(); await server.stop(); });
  const root = `http://127.0.0.1:${server.address.port}`;
  assert.match(await (await fetch(root)).text(), /Your movies\. A brighter version/);
  assert.match(await (await fetch(`${root}/legacy`)).text(), /manual testing/);
  const css = await fetch(`${root}/studio.css`);
  assert.match(css.headers.get('content-type'), /text\/css/);
  assert.match(css.headers.get('content-security-policy'), /style-src 'self'/);
  for (const name of ['StudioApplication', 'StudioConnection', 'LibraryView']) assert.equal((await fetch(`${root}/${name}.js`)).status, 200);
  assert.equal((await fetch(`${root}/not-a-static-file.js`)).status, 404);
  assert.equal((await client.call('library.add', { input, work: f.directory })).d.code, 'INVALID_MESSAGE');
  assert.equal((await result(client.call('library.inspect', { input }))).tracks.length, 2);
  const added = await result(client.call('library.add', { input, track: 1 }));
  await result(client.call('library.open', { id: added.title.id }));
  assert.equal((await result(client.call('library.list'))).selectedWork, added.title.work);
  assert.equal((await result(client.call('title.get'))).title.track, 1);
  client.socket.terminate(); await server.stop();
  server = await start(); client = await peer(server.address.port);
  const restored = await result(client.call('library.list'));
  assert.equal(restored.titles[0].id, added.title.id);
  assert.equal(restored.selectedWork, added.title.work);
  await rename(input, `${input}.offline`);
  assert.equal((await client.call('library.open', { id: added.title.id })).t, 'err');
  assert.equal((await result(client.call('library.list'))).titles[0].status, 'Source unavailable');
});

test('Library schemas and payload classes round-trip through the common envelope', () => {
  const communication = Communication.fromObject();
  for (const [op, d] of [['library.list', {}], ['library.inspect', { input: 'movie.mkv' }], ['library.add', { input: 'movie.mkv', track: 0 }], ['library.add', { work: 'workspace' }], ['library.open', { id: 'one' }]]) {
    assert.deepEqual(JSON.parse(communication.serialize(communication.parse(JSON.stringify({ v: 1, id: 'test', t: 'req', op, d })))).d, d);
  }
  for (const d of [{}, { input: 'a', work: 'b' }, { input: 'a', track: -1 }, { work: 'b', track: 0 }]) {
    assert.throws(() => communication.validate({ v: 1, id: 'bad', t: 'req', op: 'library.add', d }));
  }
});
