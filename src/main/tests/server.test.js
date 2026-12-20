import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { Configuration } from '../modules/Configuration.js';
import { Storage } from '../modules/Storage.js';
import { Communication } from '../modules/Communication.js';
import { FFmpeg } from '../modules/FFmpeg.js';
import { Orchestrator } from '../modules/Orchestrator.js';
import { ApplicationServer } from '../modules/ApplicationServer.js';
import { ServiceProcessManager } from '../modules/ServiceProcessManager.js';
import { SttClient } from '../modules/SttClient.js';
import { Title } from '../modules/models/Title.js';
import { TopicRewriter } from '../modules/services/TopicRewriter.js';
import { AudioExtractor } from '../modules/services/AudioExtractor.js';
import { execFile } from 'node:child_process';

async function unusedPort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
async function peer(port) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const pending = new Map();
  socket.on('message', raw => {
    const message = JSON.parse(String(raw));
    const item = pending.get(message.id);
    if (!item) return;
    item.messages.push(message);
    if (message.t === 'ack') item.ack();
    if (['res', 'err'].includes(message.t)) {
      clearTimeout(item.timer); pending.delete(message.id);
      item.resolve({ message, messages: item.messages });
    }
  });
  socket.on('close', () => { for (const item of pending.values()) { clearTimeout(item.timer); item.resolve({ disconnected: true }); } pending.clear(); });
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  return { socket, call(op, d = {}, extra = {}) {
    const id = crypto.randomUUID();
    let ack;
    const acknowledged = new Promise(resolve => { ack = resolve; });
    const result = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Timed out: ${op}`)); }, 15000);
      pending.set(id, { resolve, ack, messages: [], timer });
      socket.send(JSON.stringify({ v: 1, id, t: 'req', op, d, ...extra }));
    });
    result.acknowledged = acknowledged;
    return result;
  } };
}
const successful = async promise => {
  const reply = await promise;
  assert.equal(reply.message?.t, 'res', JSON.stringify(reply));
  assert.equal(reply.messages.filter(message => ['res', 'err'].includes(message.t)).length, 1);
  return reply.message.d.result;
};

test('application schema validates commands and keeps model contracts intact', () => {
  const communication = Communication.fromObject();
  communication.validate({ v: 1, id: 'a', t: 'req', op: 'title.open', d: { work: 'workspace', input: 'source.mkv', track: 0 } });
  assert.throws(() => communication.validate({ v: 1, id: 'a', t: 'req', op: 'title.plan', d: { ai: 'false' } }));
  assert.throws(() => communication.validate({ v: 1, id: 'a', t: 'req', op: 'title.reference', d: { segmentIds: ['a'], ranges: [{ start: 0, end: 1 }] } }));
  const raw = communication.serialize(communication.parse('{"v":1,"id":"s","t":"req","op":"service.status","d":{}}'));
  assert.equal(JSON.parse(raw).op, 'service.status');
});

test('persistent model clients and owned subprocess startup/shutdown', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'becker-process-'));
  const port = await unusedPort(), recordPath = join(directory, 'process.json');
  const fixture = fileURLToPath(new URL('./fixtures/model-service.js', import.meta.url));
  const client = SttClient.fromObject({ url: `ws://127.0.0.1:${port}` });
  const manager = ServiceProcessManager.fromObject({ descriptors: [{ name: 'stt', executable: process.execPath, args: [fixture, 'stt', String(port), recordPath] }], clients: { stt: client }, timeoutMs: 5000, log: () => {} });
  let reused;
  try {
    await manager.start();
    assert.equal((await manager.status()).stt.owned, true);
    const output = join(directory, 'output.json');
    const processing = client.transcribe('input.wav', output, { lang: 'en', model: 'fake', batch: 1 });
    assert.equal((await client.status()).state, 'busy');
    assert.equal((await processing).out, output);
    assert.equal(JSON.parse(await readFile(recordPath, 'utf8')).connections, 1);
    const storage = Storage.fromObject({ root: directory });
    const configPath = join(directory, 'cli-config.json');
    await storage.writeJson(configPath, { sttUrl: `ws://127.0.0.1:${port}` });
    const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
    await new Promise((resolve, reject) => execFile(process.execPath, [cli, 'transcribe', '--input', join(directory, 'input.wav'), '--work', join(directory, 'cli'), '--config', configPath], { windowsHide: true, timeout: 5000 }, error => error ? reject(error) : resolve()));
    assert.equal((await storage.readJson(join(directory, 'cli/transcript.json'))).segments.length, 1);
    const other = SttClient.fromObject({ url: `ws://127.0.0.1:${port}` });
    reused = ServiceProcessManager.fromObject({ descriptors: [{ name: 'stt' }], clients: { stt: other }, log: () => {} });
    await reused.start();
    assert.equal((await reused.status()).stt.owned, false);
    await reused.stop();
    assert.equal((await client.status()).state, 'ready', 'stopping an attached manager must not stop the existing process');
  } finally { await reused?.stop(); await manager.stop(); await rm(directory, { recursive: true, force: true }); }
});

test('subprocess failures remain visible and do not leave pending startup work', async () => {
  const port = await unusedPort();
  const client = SttClient.fromObject({ url: `ws://127.0.0.1:${port}` });
  const manager = ServiceProcessManager.fromObject({ descriptors: [{ name: 'stt', executable: process.execPath, args: ['-e', 'process.exit(7)'] }], clients: { stt: client }, timeoutMs: 3000, log: () => {} });
  try { await manager.start(); assert.equal((await manager.status()).stt.state, 'error'); }
  finally { await manager.stop(); }
});

test('one server exercises the movie flow, corrections, media and restart recovery', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'becker-server-'));
  const storage = Storage.fromObject({ root: directory }), ffmpeg = FFmpeg.fromObject();
  let server, browser;
  try {
    const input = join(directory, 'source.mkv'), work = join(directory, 'title');
    const table = join(directory, 'phrases.json'), topics = join(directory, 'topics.txt');
    await storage.writeJson(table, { mild: { damn: 'wow' } });
    await import('node:fs/promises').then(fs => fs.writeFile(topics, 'Unwanted topics'));
    await ffmpeg.write(['-f', 'lavfi', '-i', 'color=c=black:s=160x90:r=10:d=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-shortest', '-c:v', 'ffv1', '-c:a', 'flac'], input);
    const configuration = Configuration.fromObject({ serverPort: 0, startPython: false, stateDirectory: join(directory, 'state'), phraseTablePath: table, topicsPath: topics, categories: ['mild'], takes: 1 });
    const clients = {
      stt: { close() {}, async transcribe(_input, out, _options, event) {
        event({ phase: 'transcribing' });
        const segments = [{ id: 'seg-0', start: 0.2, end: 0.7, text: 'Damn cold.', words: [] },
          ...Array.from({ length: 34 }, (_, index) => ({ id: `seg-${index + 1}`, start: 1 + index * 0.01, end: 1.005 + index * 0.01, text: 'Fine.', words: [] }))];
        await storage.writeJson(out, { schema_version: 1, segments });
        return { out, segments: segments.length, duration: 2, lang: 'en' };
      } },
      tts: { close() {}, async generate(_text, _ref, out, _options, event) {
        event?.({ phase: 'generating' });
        await ffmpeg.write(['-f', 'lavfi', '-i', 'sine=frequency=880:duration=0.6', '-ar', '24000', '-ac', '1', '-c:a', 'pcm_f32le'], out);
        return { out, duration: 0.6, rate: 24000, channels: 1 };
      } },
    };
    let releaseExtraction;
    const gate = new Promise(resolve => { releaseExtraction = resolve; });
    const extractor = AudioExtractor.fromObject({ ffmpeg });
    const orchestrator = Orchestrator.fromObject({ configuration, storage, ffmpeg, clients,
      services: { extractor: { async extract(...args) { await gate; return extractor.extract(...args); } } },
      rewriteFactory: () => TopicRewriter.fromObject({ client: { async rewrite(prompt) {
        assert.ok(prompt.includes('Damn cold.')); return { edits: [{ id: 'seg-0', scope: 'line', replacement: 'Very cold.' }] };
      } } }),
    });
    const processes = { async start() {}, async stop() {}, async status() { return { stt: { state: 'ready' }, tts: { state: 'ready' } }; } };
    server = ApplicationServer.fromObject({ configuration, orchestrator, processManager: processes });
    await server.start();
    const root = `http://127.0.0.1:${server.address.port}`;
    const html = await fetch(root);
    assert.ok((await html.text()).includes('Save correction') === false, 'correction controls are created by the client script');
    assert.ok((await (await fetch(`${root}/client.js`)).text()).includes('title.correct'));
    browser = await peer(server.address.port);
    await successful(browser.call('title.open', { work, input, track: 0 }));
    const mismatchedWork = join(directory, 'wrong-track');
    await storage.writeJson(join(mismatchedWork, 'media.json'), { source: input, audioStreamIndex: 99 });
    assert.equal((await browser.call('title.open', { work: mismatchedWork, input, track: 0 })).message.t, 'err');
    assert.equal(await storage.exists(join(mismatchedWork, 'title.json')), false);
    const extraction = browser.call('title.extract');
    await extraction.acknowledged;
    assert.equal((await browser.call('title.plan', { ai: 'yes' })).message.d.code, 'INVALID_MESSAGE');
    assert.equal((await browser.call('title.open', { work })).message.d.code, 'BUSY');
    browser.socket.terminate();
    releaseExtraction();
    await extraction;
    await orchestrator.waitForIdle();
    browser = await peer(server.address.port);
    let state = await successful(browser.call('title.get'));
    assert.ok(state.title.artifacts.originalAudio);
    assert.equal(state.title.operations.at(-1).state, 'complete');
    state = await successful(browser.call('title.transcribe'));
    assert.equal(state.transcript.totalSegments, 35);
    assert.equal(state.transcript.segments.length, 30);
    const laterPage = await successful(browser.call('title.get', { transcriptOffset: 30, limit: 10 }));
    assert.equal(laterPage.transcript.segments.length, 5);
    assert.equal(laterPage.transcript.segments[0].id, 'seg-30');
    await successful(browser.call('title.plan', { ai: true, topics: true }));
    state = await successful(browser.call('title.reference', { name: 'Actor A', segmentIds: ['seg-0'] }));
    const referenceId = state.title.references[0].id, editId = state.edits.edits[0].id;
    await successful(browser.call('title.review', { editId, status: 'approved', referenceId }));
    await successful(browser.call('title.dub'));
    await successful(browser.call('title.patch'));
    state = await successful(browser.call('title.assemble'));
    assert.equal(state.outputCurrent, true);
    const output = state.title.artifacts.output;
    assert.equal((await ffmpeg.probe(output)).streams.filter(stream => stream.codec_type === 'audio').length, 2);
    const ranged = await fetch(`${root}/media?key=output`, { headers: { Range: 'bytes=0-31' } });
    assert.equal(ranged.status, 206); assert.equal((await ranged.arrayBuffer()).byteLength, 32);
    assert.equal((await fetch(`${root}/media?key=output`, { headers: { Range: 'bytes=999999999-' } })).status, 416);
    assert.equal((await fetch(`${root}/media?key=unknown`)).status, 404);
    const sourceTranscript = await readFile(state.title.artifacts.transcript);
    state = await successful(browser.call('title.correct', { corrections: [{ segmentId: 'seg-0', text: 'Damp cold.' }] }));
    assert.equal(state.transcript.segments[0].text, 'Damp cold.');
    assert.equal(state.edits.edits[0].stale, true);
    assert.equal(state.dubs.dubs[0].stale, true);
    assert.equal(state.outputCurrent, false);
    assert.deepEqual(await readFile(state.title.artifacts.transcript), sourceTranscript);
    assert.equal((await browser.call('title.assemble')).message.t, 'err');
    assert.equal((await browser.call('title.transcribe')).message.t, 'err');
    assert.equal((await browser.call('title.nope')).message.d.code, 'UNKNOWN_OPERATION');
    assert.equal((await browser.call('app.status', {}, { v: 2 })).message.d.code, 'UNSUPPORTED_VERSION');
    browser.socket.terminate(); await server.stop();
    const title = await Title.open({ work, storage });
    await title.begin('interrupted-request', 'title.dub');
    server = ApplicationServer.fromObject({ configuration, processManager: processes,
      orchestrator: Orchestrator.fromObject({ configuration, storage, clients, ffmpeg }) });
    await server.start(); browser = await peer(server.address.port);
    state = await successful(browser.call('title.get'));
    assert.equal(state.title.operations.at(-1).state, 'interrupted');
    assert.equal(state.transcript.segments[0].text, 'Damp cold.');
  } finally { browser?.socket.terminate(); await server?.stop({ force: true }); await rm(directory, { recursive: true, force: true }); }
});
