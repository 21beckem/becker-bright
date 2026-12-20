import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Configuration } from './modules/Configuration.js';
import { Storage } from './modules/Storage.js';
import { FFmpeg } from './modules/FFmpeg.js';
import { Edits } from './modules/models/Edits.js';
import { AudioExtractor } from './modules/services/AudioExtractor.js';
import { Transcriber } from './modules/services/Transcriber.js';
import { PhraseReplacer } from './modules/services/PhraseReplacer.js';
import { TopicRewriter } from './modules/services/TopicRewriter.js';
import { EditPlanner } from './modules/services/EditPlanner.js';
import { Dubber } from './modules/services/Dubber.js';
import { AudioPatcher } from './modules/services/AudioPatcher.js';
import { MovieAssembler } from './modules/services/MovieAssembler.js';
import { VoiceReferenceBuilder } from './modules/services/VoiceReferenceBuilder.js';
import { TranscriptCorrector } from './modules/services/TranscriptCorrector.js';
import { TopicRewriteClient } from './modules/TopicRewriteClient.js';
import { SttClient } from './modules/SttClient.js';
import { TtsClient } from './modules/TtsClient.js';

const [command, ...args] = process.argv.slice(2);
const options = {};
for (let i = 0; i < args.length; i += 2) {
  if (!args[i]?.startsWith('--') || args[i + 1] === undefined) throw new Error('Options must be --name value pairs');
  options[args[i].slice(2)] = args[i + 1];
}
const required = name => {
  if (!options[name]) throw new Error(`Missing --${name}`);
  return resolve(options[name]);
};
const config = options.config ? Configuration.fromFile(resolve(options.config)) : Configuration.fromObject();
const storage = Storage.fromObject({ root: options.work ?? 'work' });
const ffmpeg = FFmpeg.fromObject({ ffmpeg: config.get('ffmpeg'), ffprobe: config.get('ffprobe') });
const artifact = name => storage.path(name);
const sttClient = SttClient.fromObject({ url: config.get('sttUrl') });
const ttsClient = TtsClient.fromObject({ url: config.get('ttsUrl') });
const transcriber = Transcriber.fromObject({ client: sttClient, storage });
const correctionPath = async () => {
  const path = options.corrections ? required('corrections') : artifact('transcript-corrections.json');
  if (options.corrections || await storage.exists(path)) return path;
  return undefined;
};
const loadTranscript = async () => transcriber.load(required('transcript'), await correctionPath());
const sourceCorrections = async edits => {
  if (options.corrections) return required('corrections');
  const path = edits.source?.correctionsPath ?? await correctionPath();
  if (path && await storage.exists(path)) return path;
  if (edits.source?.correctionsRequired) throw new Error('The saved transcript corrections file is missing');
  return undefined;
};
const loadEdits = async path => {
  const edits = Edits.fromObject(await storage.readJson(path));
  const transcriptPath = options.transcript ? required('transcript') : edits.source?.transcriptPath;
  if (!transcriptPath) throw new Error('Use --transcript to verify this legacy edit file');
  const correctionsPath = await sourceCorrections(edits);
  return edits.reconcile(await transcriber.load(transcriptPath, correctionsPath));
};
const makeRewriter = topics => TopicRewriter.fromObject({ topics,
  client: TopicRewriteClient.fromObject({ model: config.get('geminiModel') }), substituteGuidance: config.get('rewriteSubstituteGuidance') });

async function main() {
  await storage.ensureDirectory();
  if (command === 'correct-transcript') {
    const changes = await storage.readJson(required('changes'));
    const correctionsPath = options.corrections ? required('corrections') : artifact('transcript-corrections.json');
    if (await storage.sameFile(required('changes'), correctionsPath)) throw new Error('Changes input and saved corrections must be separate files');
    const result = await TranscriptCorrector.fromObject({ storage }).correct({
      sourcePath: required('transcript'), correctionsPath, changes: changes.corrections,
      editsPath: options.edits ? required('edits') : artifact('edits.json'),
      dubsPath: options.dubs ? required('dubs') : artifact('dubs.json'),
    });
    console.log({ correctionsPath, revision: result.corrections.toObject().revision, affectedSegmentIds: result.affectedSegmentIds });
  } else if (command === 'review-edit') {
    const editsPath = options.edits ? required('edits') : artifact('edits.json');
    const edits = await loadEdits(editsPath);
    const transcriptPath = options.transcript ? required('transcript') : edits.source?.transcriptPath;
    if (!transcriptPath) throw new Error('Review requires --transcript or saved transcript source information');
    const correctionsPath = await sourceCorrections(edits);
    const transcript = await transcriber.load(transcriptPath, correctionsPath);
    const reviewed = edits.review(options.edit, { status: options.status, replacement: options.replacement,
      start: options.start === undefined ? undefined : Number(options.start), end: options.end === undefined ? undefined : Number(options.end) }, transcript);
    await storage.writeJson(editsPath, reviewed.withSource({ transcriptPath,
      correctionsPath: correctionsPath ?? artifact('transcript-corrections.json'), correctionsRequired: Boolean(correctionsPath) }).toObject());
    console.log(`Recorded ${options.status} for ${options.edit}`);
  } else if (command === 'reference') {
    const transcript = options.transcript ? await loadTranscript() : undefined;
    const builder = VoiceReferenceBuilder.fromObject({ ffmpeg, storage,
      sampleRate: config.get('referenceSampleRate'), padSeconds: config.get('referencePadSeconds'),
      gapSeconds: config.get('referenceGapSeconds'), fadeSeconds: config.get('referenceFadeSeconds') });
    const ranges = options.ranges === undefined ? undefined : options.ranges.split(',').map(value => {
      const parts = value.split(':');
      if (parts.length !== 2 || parts.some(part => !part.trim())) throw new Error('Use --ranges start:end,start:end in seconds');
      return { start: Number(parts[0]), end: Number(parts[1]) };
    });
    const reference = await builder.build({ source: required('input'), output: required('output'),
      audioTrack: Number(options.track ?? 0), transcript,
      segmentIds: options.select === undefined ? undefined : options.select.split(',').map(id => id.trim()), ranges });
    console.log(reference.toObject());
  } else if (command === 'extract') {
    const info = await AudioExtractor.fromObject({ ffmpeg }).extract(required('input'), artifact('original.wav'), artifact('dialogue.wav'), Number(options.track ?? 0));
    await storage.writeJson(artifact('media.json'), info.toObject());
    console.log(info.toObject());
  } else if (command === 'transcribe') {
    const transcript = await transcriber.transcribe(required('input'), artifact('transcript.json'), { lang: config.get('language'), model: config.get('sttModel'), batch: config.get('batchSize') }, console.log);
    console.log(`${transcript.segments.length} segments`);
  } else if (command === 'phrase') {
    const transcript = await loadTranscript();
    const replacer = await PhraseReplacer.fromFile(config.get('phraseTablePath'), { categories: config.get('categories'), contextWords: config.get('contextWords') });
    const edits = Edits.fromObject({ edits: replacer.proposals(transcript).map((edit, index) => ({ id: `phrase-${index + 1}`, ...edit })) });
    await storage.writeJson(artifact('phrase-edits.json'), edits.toObject());
    console.log(`${edits.edits.length} phrase proposals`);
  } else if (command === 'topic') {
    const transcript = await loadTranscript();
    const topics = await readFile(config.get('topicsPath'), 'utf8');
    const rewriter = makeRewriter(topics);
    const edits = Edits.fromObject({ edits: (await rewriter.proposals(transcript)).map((edit, index) => ({ id: `topic-${index + 1}`, ...edit })) });
    await storage.writeJson(artifact('topic-edits.json'), edits.toObject());
    console.log(`${edits.edits.length} topic proposals`);
  } else if (command === 'plan') {
    const transcript = await loadTranscript();
    const phraseReplacer = await PhraseReplacer.fromFile(config.get('phraseTablePath'), { categories: config.get('categories'), contextWords: config.get('contextWords') });
    const topics = await readFile(config.get('topicsPath'), 'utf8');
    const useAi = options.ai !== 'false';
    const planner = EditPlanner.fromObject({ phraseReplacer, topicRewriter: useAi ? makeRewriter(topics) : undefined });
    const previous = await storage.exists(artifact('edits.json')) ? Edits.fromObject(await storage.readJson(artifact('edits.json'))) : Edits.fromObject();
    const edits = (await planner.plan(transcript, previous, options.topics !== 'false', { useAi }))
      .withSource({ transcriptPath: required('transcript'), correctionsPath: await correctionPath() ?? artifact('transcript-corrections.json'), correctionsRequired: Boolean(await correctionPath()) });
    await storage.writeJson(artifact('edits.json'), edits.toObject());
    console.log(`${edits.edits.length} proposed edits in ${artifact('edits.json')}`);
  } else if (command === 'dub') {
    const edits = await loadEdits(required('edits'));
    const media = await ffmpeg.probe(required('audio'));
    const sampleRate = Number(media.streams.find(stream => stream.codec_type === 'audio').sample_rate);
    const result = await Dubber.fromObject({ ffmpeg, client: ttsClient }).dub(edits, artifact('dub'), required('reference'), sampleRate, { takes: config.get('takes'), padSeconds: config.get('padSeconds'), minTempo: config.get('minTempo'), maxTempo: config.get('maxTempo'), exag: config.get('ttsExaggeration'), cfg: config.get('ttsCfg') });
    await storage.writeJson(artifact('dubs.json'), { dubs: result });
    console.log(result);
  } else if (command === 'patch') {
    const dubs = (await storage.readJson(required('dubs'))).dubs;
    const editsPath = options.edits ? required('edits') : artifact('edits.json');
    if (!await storage.exists(editsPath)) throw new Error('Patching requires the saved edit file; supply --edits or use its --work directory');
    (await loadEdits(editsPath)).assertDubs(dubs);
    console.log(await AudioPatcher.fromObject().patch(required('audio'), artifact('patched.wav'), dubs));
  } else if (command === 'assemble') {
    console.log(await MovieAssembler.fromObject({ ffmpeg }).assemble(required('input'), required('audio'), required('output'), config.get('outputCodec'), Number(options.track ?? 0)));
  } else throw new Error('Commands: reference, extract, transcribe, phrase, topic, plan, correct-transcript, review-edit, dub, patch, assemble');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { sttClient.close(); ttsClient.close(); });
