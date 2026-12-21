import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export class Configuration {
  constructor(values) { this.values = values; }
  static fromObject(values = {}) {
    const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url));
    const serviceRoot = name => resolve(repositoryRoot, 'src/services', name);
    const pythonPath = name => resolve(serviceRoot(name), '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
    const filterPath = name => {
      const current = resolve(repositoryRoot, 'config/filters', name);
      return existsSync(current) ? current : resolve(repositoryRoot, 'old-scripts', name);
    };
    return new Configuration({
      repositoryRoot, serverHost: '127.0.0.1', serverPort: 8787,
      stateDirectory: resolve(repositoryRoot, 'work/server'), startPython: true,
      workspaceDirectory: resolve(repositoryRoot, 'work/titles'),
      previewWindowSeconds: 90,
      studioEditCategories: ['strong', 'mild', 'topic', 'manual'], editPlanningBatchSegments: 60,
      serviceStartupTimeoutMs: 60000,
      pythonServices: [
        { name: 'stt', executable: pythonPath('stt'), args: ['-u', resolve(serviceRoot('stt'), 'run.py')] },
        { name: 'tts', executable: pythonPath('tts'), args: ['-u', resolve(serviceRoot('tts'), 'run.py')] },
      ],
      ffmpeg: 'ffmpeg', ffprobe: 'ffprobe', sttUrl: 'ws://127.0.0.1:8765',
      ttsUrl: 'ws://127.0.0.1:8766', language: 'en', sttModel: 'large-v3',
      batchSize: 8, categories: ['strong', 'mild'], contextWords: 2,
      takes: 3, padSeconds: 0.05, maxTempo: 1.35, minTempo: 0.75,
      ttsExaggeration: 0.5, ttsCfg: 0.5, outputCodec: 'flac',
      referenceSampleRate: 24000, referencePadSeconds: 0.05,
      referenceGapSeconds: 0.25, referenceFadeSeconds: 0.01,
      rewriteSubstituteGuidance: 'Prefer natural, clean language. The owner suggested shoot as one possible alternative; do not assume that all minced oaths are acceptable.',
      phraseTablePath: filterPath('swears.json'),
      topicsPath: filterPath('topics.txt'), geminiModel: 'gemini-3.5-flash-lite',
      ...values,
    });
  }
  static fromFile(path) { return Configuration.fromObject(JSON.parse(readFileSync(path, 'utf8'))); }
  get(name) { return this.values[name]; }
}
