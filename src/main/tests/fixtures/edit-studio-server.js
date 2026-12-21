import { resolve, join } from 'node:path';
import { Storage } from '../../modules/Storage.js';
import { FFmpeg } from '../../modules/FFmpeg.js';
import { Configuration } from '../../modules/Configuration.js';
import { Orchestrator } from '../../modules/Orchestrator.js';
import { ApplicationServer } from '../../modules/ApplicationServer.js';
import { TopicRewriter } from '../../modules/services/TopicRewriter.js';
import { Transcript } from '../../modules/models/Transcript.js';
import { Title } from '../../modules/models/Title.js';

class EditStudioTestServer {
  #directory; #server;
  constructor(directory) { this.#directory = directory; }
  static fromObject({ directory = resolve('work/edit-smoke') } = {}) { return new EditStudioTestServer(directory); }
  async start() {
    const storage = Storage.fromObject({ root: this.#directory }), ffmpeg = FFmpeg.fromObject(), input = join(this.#directory, 'Edit test movie.mp4');
    await storage.ensureDirectory();
    if (!await storage.exists(input)) await ffmpeg.write(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=20', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20', '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac'], input);
    const configuration = Configuration.fromObject({ serverPort: 8793, startPython: false, pythonServices: [], stateDirectory: join(this.#directory, 'state'), workspaceDirectory: join(this.#directory, 'titles'), previewWindowSeconds: 5 });
    const orchestrator = Orchestrator.fromObject({ configuration, storage, ffmpeg,
      rewriteFactory: topics => TopicRewriter.fromObject({ topics, client: { async rewrite(prompt) {
        const suggestions = JSON.parse(prompt.split('Phrase suggestions: ')[1].split('\nOccupied word IDs:')[0]);
        await new Promise(resolve => setTimeout(resolve, 750));
        return { edits: suggestions.map(suggestion => ({ id: suggestion.segmentId, scope: 'words', wordIds: suggestion.wordIds,
          categories: suggestion.categories, replacement: 'really', reason: 'Test provider: a clean word in the original sentence.' })) };
      } } }),
    });
    const library = await orchestrator.execute('library.list', {}, 'list');
    if (!library.titles.length) {
      const added = await orchestrator.execute('library.add', { input }, 'add');
      const transcript = Transcript.forStudio({ duration: 20, transcript: Transcript.fromObject({ schema_version: 1, segments: [
        { id: 'first', start: 1, end: 6, text: 'It is damn cold today.', words: ['It', 'is', 'damn', 'cold', 'today.'].map((word, index) => ({ word, start: index + 1, end: index + 1.8 })) },
        { id: 'second', start: 8, end: 11, text: 'That is fine.', words: ['That', 'is', 'fine.'].map((word, index) => ({ word, start: index + 8, end: index + 8.8 })) },
      ] }) });
      const path = join(added.title.work, 'initial-working.json'); await storage.writeJson(path, transcript.toStudioObject());
      const title = await Title.open({ work: added.title.work, storage }); await title.update({ artifacts: { ...title.artifacts, studioTranscript: path } });
      await orchestrator.execute('library.open', { id: added.title.id }, 'open');
    }
    this.#server = ApplicationServer.fromObject({ configuration, orchestrator, processManager: { async start() {}, async stop() {}, async status() { return {}; } } });
    await this.#server.start();
  }
  async stop() { await this.#server?.stop(); }
}

const fixture = EditStudioTestServer.fromObject();
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { void fixture.stop().then(() => process.exit(0)); });
await fixture.start();
