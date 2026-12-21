import { join, resolve, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Title } from './Title.js';

export class Library {
  #storage; #ffmpeg; #indexPath; #workspaceDirectory;
  constructor(storage, ffmpeg, indexPath, workspaceDirectory) {
    this.#storage = storage; this.#ffmpeg = ffmpeg;
    this.#indexPath = indexPath; this.#workspaceDirectory = workspaceDirectory;
  }
  static fromObject({ storage, ffmpeg, indexPath, workspaceDirectory }) {
    if (!storage || !ffmpeg || !indexPath || !workspaceDirectory) throw new TypeError('Library dependencies are required');
    return new Library(storage, ffmpeg, resolve(indexPath), resolve(workspaceDirectory));
  }
  async #read() {
    if (!await this.#storage.exists(this.#indexPath)) return { schema_version: 1, entries: [] };
    const record = await this.#storage.readJson(this.#indexPath);
    if (record?.schema_version !== 1 || !Array.isArray(record.entries)) throw new Error('The saved library is invalid; it has not been replaced');
    const ids = new Set();
    for (const entry of record.entries) {
      if (!entry || typeof entry.id !== 'string' || !entry.id || ids.has(entry.id) || typeof entry.work !== 'string' || !isAbsolute(entry.work) ||
          typeof entry.addedAt !== 'string' || !Number.isFinite(Date.parse(entry.addedAt)) ||
          (entry.lastOpenedAt !== null && (typeof entry.lastOpenedAt !== 'string' || !Number.isFinite(Date.parse(entry.lastOpenedAt))))) throw new Error('The saved library contains an invalid entry; it has not been replaced');
      ids.add(entry.id);
    }
    return record;
  }
  async #title(work) {
    const record = await this.#storage.readJson(join(work, 'title.json'));
    const title = Title.fromObject({ record, storage: this.#storage });
    if (!await this.#storage.sameFile(work, title.work)) throw new Error('The workspace location differs from its saved title record');
    return title;
  }
  async #summary(entry) {
    const summary = { ...entry, name: entry.work.split(/[\\/]/).pop(), input: null, track: null,
      status: 'Workspace unavailable', issue: null, lastActivity: entry.lastOpenedAt ?? entry.addedAt };
    try {
      const title = await this.#title(entry.work), record = title.toObject();
      Object.assign(summary, { name: typeof record.name === 'string' && record.name ? record.name : title.input.split(/[\\/]/).pop(), input: title.input, track: title.track });
      const operation = record.operations.at(-1);
      summary.lastActivity = [entry.lastOpenedAt, entry.addedAt, operation?.finished, operation?.started].filter(Boolean).sort().at(-1);
      if (!await this.#storage.exists(title.input)) { summary.status = 'Source unavailable'; summary.issue = 'The original video is missing or its drive is disconnected.'; }
      else if (operation && ['running', 'failed', 'interrupted'].includes(operation.state)) {
        summary.status = operation.state === 'running' ? 'Processing' : operation.state === 'failed' ? 'Processing failed' : 'Processing interrupted';
        summary.issue = operation.error ?? null;
      } else {
        const stages = [['output', 'Export available'], ['dubs', 'Dubs available'], ['edits', 'Edits available'], ['studioTranscript', 'Transcript available'], ['transcript', 'Transcript available'], ['originalAudio', 'Audio extracted']];
        const stage = stages.find(([key]) => record.artifacts[key]);
        summary.status = stage ? stage[1] : 'Not started';
        if (stage && !await this.#storage.exists(record.artifacts[stage[0]])) { summary.status = 'Artifact unavailable'; summary.issue = `The saved ${stage[0]} artifact is missing.`; }
      }
    } catch (error) { summary.issue = `Cannot load workspace: ${error.message}`; }
    return summary;
  }
  async list() {
    const record = await this.#read();
    return { titles: await Promise.all(record.entries.map(entry => this.#summary(entry))), workspaceDirectory: this.#workspaceDirectory };
  }
  async inspect(input) {
    input = resolve(input);
    if (!await this.#storage.exists(input)) throw new Error('Video file does not exist or its drive is disconnected');
    const probe = await this.#ffmpeg.probe(input);
    if (!probe.streams?.some(stream => stream.codec_type === 'video')) throw new Error('Choose a video file containing a video track');
    const tracks = probe.streams.filter(stream => stream.codec_type === 'audio').map((stream, index) => ({
      index, streamIndex: stream.index, codec: stream.codec_name ?? 'unknown', channels: stream.channels ?? null,
      language: stream.tags?.language ?? null, name: stream.tags?.title ?? null,
    }));
    if (!tracks.length) throw new Error('This video has no audio tracks');
    return { input, duration: Number(probe.format?.duration) || null, tracks };
  }
  async add({ input, track = 0, work }) {
    if ((input === undefined) === (work === undefined)) throw new TypeError('Supply a video path or an existing workspace, exclusively');
    const record = await this.#read();
    let title;
    if (work !== undefined) {
      work = resolve(work);
      const existing = await this.#findWorkspace(record, work);
      if (existing) return { title: await this.#summary(existing), duplicate: true };
      title = await this.#title(work);
    } else {
      const media = await this.inspect(input);
      if (!Number.isInteger(track) || !media.tracks.some(item => item.index === track)) throw new Error('The selected audio track does not exist');
      for (const entry of record.entries) {
        let saved;
        try { saved = await this.#title(entry.work); } catch { continue; }
        if (saved.track === track && await this.#storage.sameFile(saved.input, media.input)) return { title: await this.#summary(entry), duplicate: true };
      }
      work = join(this.#workspaceDirectory, randomUUID());
      title = await Title.open({ work, input: media.input, track, selectedStreamIndex: media.tracks[track].streamIndex, storage: this.#storage });
    }
    const entry = { id: randomUUID(), work: title.work, addedAt: new Date().toISOString(), lastOpenedAt: null };
    try { await this.#storage.writeJson(this.#indexPath, { ...record, entries: [...record.entries, entry] }); }
    catch (error) { throw new Error(`Library was not saved. The workspace is at ${title.work}; register that workspace to retry. ${error.message}`); }
    return { title: await this.#summary(entry), duplicate: false };
  }
  async #findWorkspace(record, work) {
    for (const entry of record.entries) if (await this.#storage.sameFile(entry.work, work)) return entry;
    return null;
  }
  async open(id) {
    const record = await this.#read(), entry = record.entries.find(item => item.id === id);
    if (!entry) throw new Error('This title is not registered in the library');
    const title = await this.#title(entry.work);
    if (!await this.#storage.exists(title.input)) throw new Error('The original video is missing or its drive is disconnected. The title remains in your library.');
    await title.recover();
    const next = { ...entry, lastOpenedAt: new Date().toISOString() };
    await this.#storage.writeJson(this.#indexPath, { ...record, entries: record.entries.map(item => item.id === id ? next : item) });
    return { title, summary: await this.#summary(next) };
  }
}
