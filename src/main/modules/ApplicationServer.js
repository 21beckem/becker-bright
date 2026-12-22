import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { basename, extname } from 'node:path';
import { WebSocketServer } from 'ws';
import { Configuration } from './Configuration.js';
import { Communication } from './Communication.js';
import { Orchestrator } from './Orchestrator.js';
import { ServiceProcessManager } from './ServiceProcessManager.js';
import { ProtocolMessage } from './models/ProtocolMessage.js';

const operations = new Set(['app.status', 'title.open', 'title.get', 'title.extract', 'title.transcribe', 'title.import',
  'title.plan', 'title.correct', 'title.reference', 'title.review', 'title.dub', 'title.patch', 'title.assemble',
  'library.list', 'library.inspect', 'library.add', 'library.open',
  'transcript.get', 'transcript.change', 'transcript.transcribe', 'transcript.restore', 'transcript.preview', 'edits.get', 'edits.change', 'edits.plan',
  'review.get', 'review.export', 'dubs.get', 'dubs.change', 'dubs.fit', 'dubs.reference', 'dubs.audition', 'dubs.generate', 'dubs.preview']);

const studioFiles = new Map(['index.html', 'studio.css', 'StudioApplication.js', 'StudioConnection.js', 'LibraryView.js', 'TranscriptView.js', 'Timeline.js', 'PlaybackController.js', 'EditView.js', 'DubView.js', 'ReviewView.js', 'Utils.js'].map(name => [`/${name}`, name]));

export class ApplicationServer {
  #config; #orchestrator; #processes; #communication; #http; #ws; #closing = false; #startupError = null;
  constructor(configuration, orchestrator, processes, communication) {
    this.#config = configuration; this.#orchestrator = orchestrator; this.#processes = processes; this.#communication = communication;
  }
  static fromObject({ configuration = Configuration.fromObject(), orchestrator, processManager, communication = Communication.fromObject() } = {}) {
    orchestrator ??= Orchestrator.fromObject({ configuration });
    processManager ??= ServiceProcessManager.fromObject({ descriptors: configuration.get('pythonServices'), clients: orchestrator.clients,
      cwd: configuration.get('repositoryRoot'), timeoutMs: configuration.get('serviceStartupTimeoutMs') });
    return new ApplicationServer(configuration, orchestrator, processManager, communication);
  }
  get address() { return this.#http?.address(); }
  async start() {
    try { await this.#orchestrator.initialize(); } catch (error) { this.#startupError = `Could not restore the last title: ${error.message}`; }
    this.#http = http.createServer((req, res) => { this.#serve(req, res).catch(error => {
      if (!res.headersSent) res.writeHead(error.code === 'ENOENT' ? 404 : 500, { 'Content-Type': 'text/plain' });
      res.end('Resource unavailable');
    }); });
    this.#ws = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
    this.#http.on('upgrade', (request, socket, head) => {
      if (request.url !== '/ws' || !this.#allowedOrigin(request.headers.origin) || this.#closing) {
        socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return;
      }
      this.#ws.handleUpgrade(request, socket, head, connection => {
        const usedIds = new Set();
        connection.on('error', () => {});
        connection.on('message', raw => { void this.#handle(connection, raw.toString(), usedIds); });
      });
    });
    await new Promise((resolve, reject) => { this.#http.once('error', reject); this.#http.listen(this.#config.get('serverPort'), this.#config.get('serverHost'), resolve); });
    console.log(`Becker Bright: http://${this.#config.get('serverHost')}:${this.address.port}`);
    await this.#processes.start(this.#config.get('startPython'));
    return this.address;
  }
  #allowedOrigin(origin) {
    if (!origin) return true;
    try {
      const url = new URL(origin);
      return url.protocol === 'http:' && ['127.0.0.1', 'localhost', this.#config.get('serverHost')].includes(url.hostname) && Number(url.port || 80) === this.address.port;
    } catch { return false; }
  }
  #send(connection, id, type, operation, data) {
    if (connection.readyState !== 1) return;
    if (connection.bufferedAmount > 16 * 1024 * 1024) { connection.terminate(); return; }
    const message = ProtocolMessage.fromObject({ id, t: type, op: operation, d: data });
    connection.send(this.#communication.serialize(message), () => {});
  }
  async #handle(connection, raw, usedIds) {
    let value;
    try { value = JSON.parse(raw); } catch { connection.close(1002, 'Invalid JSON'); return; }
    const id = value?.id, operation = value?.op;
    if (typeof id !== 'string' || !id || id.length > 128 || typeof operation !== 'string' || !/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/.test(operation)) {
      connection.close(1002, 'Uncorrelatable message'); return;
    }
    if (usedIds.has(id) || usedIds.size >= 4096) { connection.close(1008, 'Use fresh request IDs and reconnect after 4096 requests'); return; }
    usedIds.add(id);
    try {
      if (value.v !== 1) throw Object.assign(new Error('Unsupported protocol version'), { code: 'UNSUPPORTED_VERSION' });
      if (!operations.has(operation)) throw Object.assign(new Error('Unknown application operation'), { code: 'UNKNOWN_OPERATION' });
      try { this.#communication.validate(value); } catch { throw Object.assign(new Error('Invalid command payload; see app.schema.json'), { code: 'INVALID_MESSAGE' }); }
      if (value.t !== 'req') throw Object.assign(new Error('Only requests are accepted'), { code: 'INVALID_MESSAGE' });
      if (this.#closing || (this.#orchestrator.active && !['app.status', 'title.get', 'library.list', 'transcript.get', 'transcript.preview', 'edits.get', 'dubs.get', 'dubs.preview', 'review.get'].includes(operation))) throw Object.assign(new Error('The server is busy; wait for the current operation'), { code: 'BUSY', retry: true });
      this.#send(connection, id, 'ack', operation, {});
      const result = operation === 'app.status'
        ? { active: this.#orchestrator.active, services: await this.#processes.status(), startupError: this.#startupError }
        : await this.#orchestrator.executeMessage(this.#communication.parse(raw), event => this.#send(connection, id, 'evt', operation, event));
      this.#send(connection, id, 'res', operation, { result });
    } catch (error) {
      const allowedCodes = ['INVALID_MESSAGE', 'UNSUPPORTED_VERSION', 'UNKNOWN_OPERATION', 'BUSY', 'INPUT_NOT_FOUND', 'OUTPUT_NOT_ALLOWED', 'PROCESSING_FAILED', 'DEPENDENCIES_EXIST', 'REVISION_CONFLICT'];
      const code = allowedCodes.includes(error.code) ? error.code : error.code === 'ENOENT' ? 'INPUT_NOT_FOUND' : 'PROCESSING_FAILED';
      this.#send(connection, id, 'err', operation, { code, msg: error.message, retry: Boolean(error.retry) });
    }
  }
  async #serve(request, response) {
    const url = new URL(request.url, 'http://localhost');
    if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405); response.end(); return; }
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'no-store');
    if (url.pathname === '/legacy' || url.pathname === '/legacy/' || url.pathname === '/client.js' || url.pathname === '/legacy/client.js') {
      const name = url.pathname.endsWith('client.js') ? 'client.js' : 'index.html';
      const content = await readFile(new URL(`../../clients/v0/${name}`, import.meta.url));
      response.setHeader('Content-Type', name.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8');
      response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; connect-src 'self'; media-src 'self'; style-src 'none'; frame-ancestors 'none'");
      response.end(request.method === 'HEAD' ? undefined : content); return;
    }
    const studioFile = studioFiles.get(url.pathname === '/' ? '/index.html' : url.pathname);
    if (studioFile) {
      const content = await readFile(new URL(`../../clients/studio/${studioFile}`, import.meta.url));
      const type = studioFile.endsWith('.css') ? 'text/css' : studioFile.endsWith('.js') ? 'text/javascript' : 'text/html';
      response.setHeader('Content-Type', `${type}; charset=utf-8`);
      response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; connect-src 'self'; media-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
      response.end(request.method === 'HEAD' ? undefined : content); return;
    }
    if (url.pathname !== '/media') { response.writeHead(404); response.end(); return; }
    const path = await this.#orchestrator.mediaPath(url.searchParams.get('key'), url.searchParams.get('id'), url.searchParams.get('work'));
    if (!path) { response.writeHead(404); response.end(); return; }
    const info = await stat(path);
    if (!info.isFile()) { response.writeHead(404); response.end(); return; }
    const types = { '.wav': 'audio/wav', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.mov': 'video/quicktime' };
    response.setHeader('Content-Type', types[extname(path).toLowerCase()] ?? 'application/octet-stream');
    response.setHeader('Accept-Ranges', 'bytes');
    if (url.searchParams.get('download') === '1') response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(basename(path))}`);
    let start = 0, end = info.size - 1;
    if (request.headers.range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range);
      if (!match || (!match[1] && !match[2])) { response.writeHead(416, { 'Content-Range': `bytes */${info.size}` }); response.end(); return; }
      if (!match[1]) start = Math.max(0, info.size - Number(match[2]));
      else { start = Number(match[1]); if (match[2]) end = Math.min(end, Number(match[2])); }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= info.size) {
        response.writeHead(416, { 'Content-Range': `bytes */${info.size}` }); response.end(); return;
      }
      response.statusCode = 206;
      response.setHeader('Content-Range', `bytes ${start}-${end}/${info.size}`);
    }
    response.setHeader('Content-Length', Math.max(0, end - start + 1));
    if (request.method === 'HEAD' || !info.size) { response.end(); return; }
    await pipeline(createReadStream(path, { start, end }), response).catch(error => { if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error; });
  }
  async stop({ force = false } = {}) {
    this.#closing = true;
    if (!force) await this.#orchestrator.waitForIdle();
    await this.#processes.stop();
    for (const connection of this.#ws?.clients ?? []) connection.terminate();
    await new Promise(resolve => this.#ws ? this.#ws.close(resolve) : resolve());
    await new Promise(resolve => this.#http?.listening ? this.#http.close(resolve) : resolve());
  }
}
