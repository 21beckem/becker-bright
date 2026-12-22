import { join } from 'node:path';
import { Storage } from '../../modules/Storage.js';
import { FFmpeg } from '../../modules/FFmpeg.js';
import { Configuration } from '../../modules/Configuration.js';
import { Orchestrator } from '../../modules/Orchestrator.js';
import { Title } from '../../modules/models/Title.js';
import { Transcript } from '../../modules/models/Transcript.js';
import { Edits } from '../../modules/models/Edits.js';
import { Communication } from '../../modules/Communication.js';

export class DubStudioFixture {
  constructor(directory) { this.directory = directory; this.calls = []; this.alignmentCalls = []; this.fail = false; this.delay = 0; this.tokenSeconds = .6; }
  static fromObject({ directory }) { return new DubStudioFixture(directory); }
  async start({ port = 0, duration = 100 } = {}) {
    this.storage = Storage.fromObject({ root: this.directory }); this.ffmpeg = FFmpeg.fromObject();
    await this.storage.ensureDirectory(); this.input = join(this.directory, 'Dub test movie.mkv');
    if (!await this.storage.exists(this.input)) await this.ffmpeg.write(['-f', 'lavfi', '-i', `color=c=skyblue:s=320x180:r=12:d=${duration}`, '-f', 'lavfi', '-i', `sine=frequency=440:duration=${duration}`, '-shortest', '-c:v', 'ffv1', '-c:a', 'flac'], this.input);
    this.configuration = Configuration.fromObject({ serverPort: port, startPython: false, pythonServices: [], stateDirectory: join(this.directory, 'state'), workspaceDirectory: join(this.directory, 'titles'), previewWindowSeconds: 5 });
    this.clients = { tts: { generate: async (text, reference, output, options, onEvent) => {
      this.calls.push({ text, reference, output, options }); onEvent?.({ phase: 'generating' });
      if (this.delay) await new Promise(resolve => setTimeout(resolve, this.delay));
      if (this.fail) throw new Error('Test speech provider unavailable');
      const length = text.split(/\s+/).length * this.tokenSeconds;
      await this.ffmpeg.write(['-f', 'lavfi', '-i', `sine=frequency=${800 + this.calls.length * 50}:duration=${length}`, '-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le'], output);
      return { out: output, duration: length, sr: 24000, ch: 1 };
    } }, stt: { align: async (input, output, text, language, onEvent) => {
      this.alignmentCalls.push({ input, output, text, language }); onEvent?.({ phase: 'aligning' });
      const words = text.split(/\s+/).map((word, index) => ({ word, start: index * this.tokenSeconds + .03, end: (index + 1) * this.tokenSeconds - .03 }));
      await this.storage.writeJson(output, { schema_version: 1, segments: [{ start: 0, end: words.at(-1).end, text, words }] });
      return { out: output, duration: words.length * this.tokenSeconds, segments: 1, lang: language };
    } } };
    this.orchestrator = this.create();
    const list = await this.orchestrator.execute('library.list', {}, 'list');
    if (!list.titles.length) {
      const added = await this.orchestrator.execute('library.add', { input: this.input }, 'add');
      this.work = added.title.work; this.libraryId = added.title.id;
      const transcript = Transcript.forStudio({ duration, transcript: Transcript.fromObject({ schema_version: 1, segments: [
        { id: 'first', start: 3, end: 8, text: 'It is damn cold today.', words: ['It', 'is', 'damn', 'cold', 'today.'].map((word, index) => ({ word, start: index + 3, end: index + 3.8 })) },
        { id: 'second', start: 80, end: 83, text: 'That is fine.', words: ['That', 'is', 'fine.'].map((word, index) => ({ word, start: index + 80, end: index + 80.8 })) },
      ] }) });
      let edits = Edits.forStudio({ transcript });
      for (const [index, replacement] of [[2, 'really'], [3, 'chilly']]) edits = edits.changed(transcript, { type: 'add', scope: 'words', segmentId: 'first', wordIds: [transcript.segments[0].words[index].id], replacement });
      edits = edits.changed(transcript, { type: 'add', scope: 'segment', segmentId: 'second', replacement: 'That feels fine.' });
      const transcriptPath = join(this.work, 'initial-working.json'), editsPath = join(this.work, 'initial-edits.json');
      await this.storage.writeJson(transcriptPath, transcript.toStudioObject()); await this.storage.writeJson(editsPath, edits.toObject());
      const title = await Title.open({ work: this.work, storage: this.storage }); await title.update({ artifacts: { ...title.artifacts, studioTranscript: transcriptPath, edits: editsPath } });
    } else { this.work = list.titles[0].work; this.libraryId = list.titles[0].id; }
    await this.orchestrator.execute('library.open', { id: this.libraryId }, 'open');
    return this;
  }
  create(storage = this.storage) { return Orchestrator.fromObject({ configuration: this.configuration, storage, ffmpeg: this.ffmpeg, clients: this.clients, rewriteFactory: () => { throw new Error('AI rewriting is not used by this fixture'); } }); }
  state(orchestrator = this.orchestrator) { return orchestrator.execute('dubs.get', { work: this.work }, crypto.randomUUID()); }
  async request(operation, data = {}, orchestrator = this.orchestrator) {
    const state = await this.state(orchestrator);
    this.communication ??= Communication.fromObject();
    const message = this.communication.parse(JSON.stringify({ v: 1, id: crypto.randomUUID(), t: 'req', op: operation,
      d: { work: this.work, revision: state.dubs.revision, editRevision: state.edits.revision, transcriptRevision: state.transcript.revision, ...data } }));
    return orchestrator.executeMessage(message);
  }
  async reference(editId, segmentIds = ['first']) { return this.request('dubs.reference', { change: { type: 'select', editId, segmentIds, repeat: 1 } }); }
}
