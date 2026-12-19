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

async function main() {
  await storage.ensureDirectory();
  if (command === 'extract') {
    const info = await AudioExtractor.fromObject({ ffmpeg }).extract(required('input'), artifact('original.wav'), artifact('dialogue.wav'), Number(options.track ?? 0));
    await storage.writeJson(artifact('media.json'), info.toObject());
    console.log(info.toObject());
  } else if (command === 'transcribe') {
    const transcript = await Transcriber.fromObject().transcribe(required('input'), artifact('transcript.json'), { lang: config.get('language'), model: config.get('sttModel'), batch: config.get('batchSize') }, console.log);
    console.log(`${transcript.segments.length} segments`);
  } else if (command === 'phrase') {
    const transcript = await Transcriber.fromObject().load(required('transcript'));
    const replacer = await PhraseReplacer.fromFile(config.get('phraseTablePath'), { categories: config.get('categories'), contextWords: config.get('contextWords') });
    const edits = Edits.fromObject({ edits: replacer.proposals(transcript).map((edit, index) => ({ id: `phrase-${index + 1}`, ...edit })) });
    await storage.writeJson(artifact('phrase-edits.json'), edits.toObject());
    console.log(`${edits.edits.length} phrase proposals`);
  } else if (command === 'topic') {
    const transcript = await Transcriber.fromObject().load(required('transcript'));
    const topics = await readFile(config.get('topicsPath'), 'utf8');
    const rewriter = TopicRewriter.fromObject({ topics });
    const edits = Edits.fromObject({ edits: (await rewriter.proposals(transcript)).map((edit, index) => ({ id: `topic-${index + 1}`, ...edit })) });
    await storage.writeJson(artifact('topic-edits.json'), edits.toObject());
    console.log(`${edits.edits.length} topic proposals`);
  } else if (command === 'plan') {
    const transcript = await Transcriber.fromObject().load(required('transcript'));
    const phraseReplacer = await PhraseReplacer.fromFile(config.get('phraseTablePath'), { categories: config.get('categories'), contextWords: config.get('contextWords') });
    const topics = await readFile(config.get('topicsPath'), 'utf8');
    const planner = EditPlanner.fromObject({ phraseReplacer, topicRewriter: TopicRewriter.fromObject({ topics }) });
    const previous = await storage.exists(artifact('edits.json')) ? Edits.fromObject(await storage.readJson(artifact('edits.json'))) : Edits.fromObject();
    const edits = await planner.plan(transcript, previous, options.topics !== 'false');
    await storage.writeJson(artifact('edits.json'), edits.toObject());
    console.log(`${edits.edits.length} proposed edits in ${artifact('edits.json')}`);
  } else if (command === 'dub') {
    const edits = Edits.fromObject(await storage.readJson(required('edits')));
    const media = await ffmpeg.probe(required('audio'));
    const sampleRate = Number(media.streams.find(stream => stream.codec_type === 'audio').sample_rate);
    const result = await Dubber.fromObject({ ffmpeg }).dub(edits, artifact('dub'), required('reference'), sampleRate, { takes: config.get('takes'), padSeconds: config.get('padSeconds'), minTempo: config.get('minTempo'), maxTempo: config.get('maxTempo'), exag: config.get('ttsExaggeration'), cfg: config.get('ttsCfg') });
    await storage.writeJson(artifact('dubs.json'), { dubs: result });
    console.log(result);
  } else if (command === 'patch') {
    const dubs = (await storage.readJson(required('dubs'))).dubs;
    console.log(await AudioPatcher.fromObject().patch(required('audio'), artifact('patched.wav'), dubs));
  } else if (command === 'assemble') {
    console.log(await MovieAssembler.fromObject({ ffmpeg }).assemble(required('input'), required('audio'), required('output'), config.get('outputCodec'), Number(options.track ?? 0)));
  } else throw new Error('Commands: extract, transcribe, phrase, topic, plan, dub, patch, assemble');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
