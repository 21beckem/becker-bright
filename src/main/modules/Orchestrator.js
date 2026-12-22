import { join, basename, resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { Configuration } from './Configuration.js';
import { Storage } from './Storage.js';
import { FFmpeg } from './FFmpeg.js';
import { SttClient } from './SttClient.js';
import { TtsClient } from './TtsClient.js';
import { TopicRewriteClient } from './TopicRewriteClient.js';
import { Title } from './models/Title.js';
import { Edits } from './models/Edits.js';
import { AudioExtractor } from './services/AudioExtractor.js';
import { Transcriber } from './services/Transcriber.js';
import { PhraseReplacer } from './services/PhraseReplacer.js';
import { TopicRewriter } from './services/TopicRewriter.js';
import { EditPlanner } from './services/EditPlanner.js';
import { TranscriptCorrector } from './services/TranscriptCorrector.js';
import { VoiceReferenceBuilder } from './services/VoiceReferenceBuilder.js';
import { Dubber } from './services/Dubber.js';
import { AudioPatcher } from './services/AudioPatcher.js';
import { MovieAssembler } from './services/MovieAssembler.js';
import { Library } from './models/Library.js';
import { Transcript } from './models/Transcript.js';
import { TranscriptCorrections } from './models/TranscriptCorrections.js';
import { PreviewRenderer } from './services/PreviewRenderer.js';
import { VoiceReferences } from './models/VoiceReferences.js';
import { Dubs } from './models/Dubs.js';
import { AudioComposer } from './services/AudioComposer.js';

export class Orchestrator {
  #config; #storage; #ffmpeg; #services; #rewriteFactory; #library; #title = null; #active = null; #running = null;
  constructor(config, storage, ffmpeg, clients, services, rewriteFactory) {
    this.#config = config; this.#storage = storage; this.#ffmpeg = ffmpeg;
    this.clients = clients; this.#services = services; this.#rewriteFactory = rewriteFactory;
    this.#library = Library.fromObject({ storage, ffmpeg, indexPath: join(config.get('stateDirectory'), 'library.json'), workspaceDirectory: config.get('workspaceDirectory') });
  }
  static fromObject({ configuration = Configuration.fromObject(), storage = Storage.fromObject(), ffmpeg,
    clients, services = {}, rewriteFactory } = {}) {
    ffmpeg ??= FFmpeg.fromObject({ ffmpeg: configuration.get('ffmpeg'), ffprobe: configuration.get('ffprobe') });
    clients ??= { stt: SttClient.fromObject({ url: configuration.get('sttUrl') }), tts: TtsClient.fromObject({ url: configuration.get('ttsUrl') }) };
    const defaults = {
      extractor: AudioExtractor.fromObject({ ffmpeg }), transcriber: Transcriber.fromObject({ client: clients.stt, storage }),
      corrector: TranscriptCorrector.fromObject({ storage }), dubber: Dubber.fromObject({ ffmpeg, client: clients.tts, aligner: clients.stt, storage }),
      composer: AudioComposer.fromObject({ ffmpeg, storage }),
      previewRenderer: PreviewRenderer.fromObject({ ffmpeg, storage, windowSeconds: configuration.get('previewWindowSeconds') }),
      patcher: AudioPatcher.fromObject(), assembler: MovieAssembler.fromObject({ ffmpeg }),
      referenceBuilder: VoiceReferenceBuilder.fromObject({ ffmpeg, storage, sampleRate: configuration.get('referenceSampleRate'),
        padSeconds: configuration.get('referencePadSeconds'), gapSeconds: configuration.get('referenceGapSeconds'), fadeSeconds: configuration.get('referenceFadeSeconds') }),
    };
    rewriteFactory ??= topics => TopicRewriter.fromObject({ topics, substituteGuidance: configuration.get('rewriteSubstituteGuidance'),
      client: TopicRewriteClient.fromObject({ model: configuration.get('geminiModel') }) });
    return new Orchestrator(configuration, storage, ffmpeg, clients, { ...defaults, ...services }, rewriteFactory);
  }
  get active() { return this.#active ? { ...this.#active } : null; }
  async initialize() {
    const path = join(this.#config.get('stateDirectory'), 'last-title.json');
    if (await this.#storage.exists(path)) {
      const { work } = await this.#storage.readJson(path);
      this.#title = await Title.open({ work, storage: this.#storage });
      await this.#title.recover();
    }
  }
  async waitForIdle() { await this.#running?.catch(() => {}); }
  executeMessage(message, onEvent) { return this.execute(message.operation, message.data.toObject(), message.requestId, onEvent); }
  async execute(operation, data, requestId, onEvent = () => {}) {
    if (operation === 'review.get') { this.#requireWorkspace(data.work); return this.#reviewSnapshot(); }
    if (operation === 'dubs.get') { this.#requireWorkspace(data.work); return this.#dubSnapshot(); }
    if (operation === 'dubs.preview') {
      this.#requireWorkspace(data.work);
      const transcript = await this.#workingTranscript(), edits = await this.#workingEdits(transcript), dubs = await this.#workingDubs();
      this.#dubRevision(data, dubs, edits, transcript);
      return this.#services.previewRenderer.render(this.#title, data.time, data.mode === 'original' ? null : dubs.validate(transcript, edits).blocks(new Set(edits.approved().map(edit => edit.id))));
    }
    if (operation === 'edits.get') { this.#requireWorkspace(data.work); return this.#editSnapshot(); }
    if (operation === 'transcript.get') { this.#requireWorkspace(data.work); return this.#studioSnapshot(); }
    if (operation === 'transcript.preview') { this.#requireWorkspace(data.work); return this.#services.previewRenderer.render(this.#title, data.time); }
    if (operation === 'library.list') return { ...await this.#library.list(), selectedWork: this.#title?.work ?? null };
    if (operation === 'title.get') return this.snapshot(data);
    if (this.#active) throw Object.assign(new Error('Another operation is running'), { code: 'BUSY', retry: true });
    this.#active = { requestId, operation };
    this.#running = this.#execute(operation, data, requestId, onEvent);
    try { return await this.#running; } finally { this.#active = null; this.#running = null; }
  }
  async #execute(operation, data, requestId, onEvent) {
    if (operation === 'library.inspect') return this.#library.inspect(data.input);
    if (operation === 'library.add') return this.#library.add(data);
    if (operation === 'library.open') {
      const { title, summary } = await this.#library.open(data.id);
      await this.#storage.writeJson(join(this.#config.get('stateDirectory'), 'last-title.json'), { work: title.work });
      this.#title = title;
      return { title: summary };
    }
    if (operation === 'title.open') {
      let selectedStreamIndex;
      if (data.input) {
        if (!await this.#storage.exists(resolve(data.input))) throw Object.assign(new Error('Input movie does not exist'), { code: 'INPUT_NOT_FOUND' });
        const probe = await this.#ffmpeg.probe(resolve(data.input));
        const audio = probe.streams.filter(stream => stream.codec_type === 'audio')[data.track ?? 0];
        if (!audio) throw new Error('The selected audio track does not exist');
        selectedStreamIndex = audio.index;
      }
      const title = await Title.open({ ...data, selectedStreamIndex, storage: this.#storage });
      await title.recover();
      await this.#storage.writeJson(join(this.#config.get('stateDirectory'), 'last-title.json'), { work: title.work });
      this.#title = title;
      return this.snapshot();
    }
    if (!this.#title) throw new Error('Open a title workspace first');
    if (operation === 'review.export') return this.#exportReview(data, requestId, onEvent);
    if (operation.startsWith('dubs.')) return this.#executeDubs(operation, data, requestId, onEvent);
    if (operation.startsWith('edits.')) return this.#executeEdits(operation, data, requestId, onEvent);
    if (operation.startsWith('transcript.')) return this.#executeTranscript(operation, data, requestId, onEvent);
    const attempt = await this.#title.begin(requestId, operation);
    onEvent({ phase: 'starting' });
    try {
      const changes = await this.#perform(operation, data, attempt.directory, onEvent);
      await this.#title.finish(attempt, changes);
      onEvent({ phase: 'saved' });
      return this.snapshot();
    } catch (error) { await this.#title.finish(attempt, {}, error); throw error; }
  }
  async #transcript(title = this.#title) {
    const { transcript, corrections, studioTranscript } = title.artifacts;
    if (studioTranscript) return TranscriptCorrections.loadWorking(studioTranscript, this.#storage);
    if (!transcript) throw new Error('Transcribe or import a transcript first');
    return this.#services.transcriber.load(transcript, corrections);
  }
  async #edits(title = this.#title) {
    const path = title.artifacts.edits;
    if (!path) throw new Error('Plan edits first');
    const edits = Edits.fromObject(await this.#storage.readJson(path));
    return title.artifacts.studioTranscript ? edits : edits.reconcile(await this.#transcript(title));
  }
  #source() {
    return { transcriptPath: this.#title.artifacts.studioTranscript ?? this.#title.artifacts.transcript,
      correctionsPath: this.#title.artifacts.corrections, correctionsRequired: Boolean(this.#title.artifacts.corrections) };
  }
  #reference(id) {
    const reference = this.#title.references.find(item => item.id === id);
    if (!reference) throw new Error(`Unknown reference: ${id}`);
    return reference.path;
  }
  async #patchSignature(title = this.#title) {
    const edits = await this.#edits(title);
    const record = await this.#storage.readJson(title.artifacts.dubs), { dubs } = record;
    if (record.schema_version === 2) {
      const transcript = await this.#workingTranscript(), model = Dubs.fromObject(record).validate(transcript, edits);
      for (const edit of edits.approved()) if (!model.selected(edit.id)?.blocks.length) throw new Error(`Missing dub for edit ${edit.id}`);
      return createHash('sha256').update(JSON.stringify([edits.compositionFingerprint, model.blocks(new Set(edits.approved().map(edit => edit.id)))])).digest('hex');
    }
    const ignoreSections = title.artifacts.studioTranscript ? (await this.#transcript(title)).ignoreSections : [];
    edits.assertDubs(dubs, ignoreSections);
    return createHash('sha256').update(JSON.stringify([edits.approved().map(edit => Edits.editFingerprint(edit)), edits.applicableDubs(dubs)])).digest('hex');
  }
  async #perform(operation, data, directory, onEvent) {
    const artifacts = this.#title.artifacts;
    const path = name => join(directory, name);
    const get = name => { if (!artifacts[name]) throw new Error(`Missing ${name}; run its stage first`); return artifacts[name]; };
    if (['title.plan', 'title.review'].includes(operation) && artifacts.edits && (await this.#storage.readJson(artifacts.edits)).schema_version === 2) throw new Error('Use Studio Edit View to change these edits');
    if (artifacts.studioTranscript && ['title.correct', 'title.transcribe', 'title.import'].includes(operation)) throw new Error('Use the Studio Transcript view to change this working transcript');
    switch (operation) {
      case 'title.extract': {
        const info = await this.#services.extractor.extract(this.#title.input, path('original.wav'), path('dialogue.wav'), this.#title.track);
        await this.#storage.writeJson(path('media.json'), info.toObject());
        return { artifacts: { ...artifacts, originalAudio: path('original.wav'), dialogueAudio: path('dialogue.wav'), media: path('media.json') } };
      }
      case 'title.transcribe': {
        if (artifacts.transcript) throw new Error('A transcript already exists; use corrections or a new workspace to transcribe again');
        await this.#services.transcriber.transcribe(get('dialogueAudio'), path('transcript.json'), {
          lang: this.#config.get('language'), model: this.#config.get('sttModel'), batch: this.#config.get('batchSize'),
        }, onEvent);
        return { artifacts: { ...artifacts, transcript: path('transcript.json') } };
      }
      case 'title.import': {
        if (data.kind === 'transcript') {
          if (artifacts.transcript) throw new Error('A transcript already exists; use corrections or a new workspace');
          await this.#services.transcriber.load(resolve(data.path));
          await this.#storage.copyNewFile(resolve(data.path), path('transcript.json'));
          return { artifacts: { ...artifacts, transcript: path('transcript.json') } };
        }
        const probe = await this.#ffmpeg.probe(resolve(data.path));
        const audio = probe.streams.find(item => item.codec_type === 'audio');
        const duration = Number(audio?.duration ?? probe.format?.duration);
        if (!audio || !Number.isFinite(duration) || duration <= 0) throw new Error('Reference contains no usable audio');
        const reference = await this.#services.referenceBuilder.build({ source: resolve(data.path), output: path('reference.wav'), ranges: [{ start: 0, end: duration }] });
        return { references: [...this.#title.references, { id: randomUUID(), name: basename(data.path), path: reference.outputPath }] };
      }
      case 'title.plan': {
        const transcript = await this.#transcript();
        const phraseReplacer = await PhraseReplacer.fromFile(this.#config.get('phraseTablePath'), { categories: this.#config.get('categories'), contextWords: this.#config.get('contextWords') });
        const useAi = data.ai ?? true, includeTopics = data.topics ?? true;
        const topics = useAi && includeTopics ? await this.#storage.readText(this.#config.get('topicsPath')) : '';
        const planner = EditPlanner.fromObject({ phraseReplacer, topicRewriter: useAi ? this.#rewriteFactory(topics) : undefined });
        onEvent({ phase: useAi ? 'rewriting' : 'matching_phrases' });
        const previous = artifacts.edits ? await this.#edits() : Edits.fromObject();
        const edits = (await planner.plan(transcript, previous, includeTopics, { useAi })).withSource(this.#source());
        await this.#storage.writeJson(path('edits.json'), edits.toObject());
        return { artifacts: { ...artifacts, edits: path('edits.json') } };
      }
      case 'title.correct': {
        const copies = {};
        for (const key of ['corrections', 'edits', 'dubs']) if (artifacts[key]) {
          copies[key] = path(`${key}.json`);
          await this.#storage.copyNewFile(artifacts[key], copies[key]);
        }
        const correctionsPath = copies.corrections ?? path('corrections.json');
        await this.#services.corrector.correct({ sourcePath: get('transcript'), correctionsPath, changes: data.corrections,
          editsPath: copies.edits, dubsPath: copies.dubs });
        if (copies.edits) {
          const edits = Edits.fromObject(await this.#storage.readJson(copies.edits)).withSource({ ...this.#source(), correctionsPath, correctionsRequired: true });
          await this.#storage.writeJson(copies.edits, edits.toObject());
        }
        return { artifacts: { ...artifacts, ...copies, corrections: correctionsPath } };
      }
      case 'title.reference': {
        const source = artifacts.originalAudio ?? this.#title.input;
        const reference = await this.#services.referenceBuilder.build({ source, output: path('reference.wav'),
          audioTrack: artifacts.originalAudio ? 0 : this.#title.track,
          transcript: data.segmentIds ? await this.#transcript() : undefined,
          segmentIds: data.segmentIds, ranges: data.ranges });
        return { references: [...this.#title.references, { id: randomUUID(), name: data.name ?? `Reference ${this.#title.references.length + 1}`, path: reference.outputPath }] };
      }
      case 'title.review': {
        const reference = data.referenceId === undefined ? undefined : data.referenceId === null ? null : this.#reference(data.referenceId);
        const reviewed = (await this.#edits()).review(data.editId, data, await this.#transcript()).withSource(this.#source());
        if (reference !== undefined) {
          const edit = reviewed.edits.find(item => item.id === data.editId);
          if (reference === null) delete edit.reference;
          else edit.reference = reference;
        }
        await this.#storage.writeJson(path('edits.json'), reviewed.toObject());
        return { artifacts: { ...artifacts, edits: path('edits.json') } };
      }
      case 'title.dub': {
        if (artifacts.dubs && (await this.#storage.readJson(artifacts.dubs)).schema_version === 2) throw new Error('Use Dub View to generate independent takes without replacing saved arrangements');
        const probe = await this.#ffmpeg.probe(get('originalAudio'));
        const sampleRate = Number(probe.streams.find(item => item.codec_type === 'audio').sample_rate);
        onEvent({ phase: 'dubbing' });
        const editModel = await this.#edits();
        const generated = await this.#services.dubber.dub(editModel, path('takes'), data.referenceId ? this.#reference(data.referenceId) : undefined, sampleRate, {
          takes: this.#config.get('takes'), padSeconds: this.#config.get('padSeconds'), minTempo: this.#config.get('minTempo'), maxTempo: this.#config.get('maxTempo'),
          exag: this.#config.get('ttsExaggeration'), cfg: this.#config.get('ttsCfg'), onEvent,
        });
        const generatedIds = new Set(generated.map(dub => dub.editId));
        const previous = editModel.studio && artifacts.dubs ? (await this.#storage.readJson(artifacts.dubs)).dubs : [];
        const dubs = [...previous.filter(dub => !generatedIds.has(dub.editId)), ...generated];
        await this.#storage.writeJson(path('dubs.json'), { dubs });
        return { artifacts: { ...artifacts, dubs: path('dubs.json') } };
      }
      case 'title.patch': {
        const signature = await this.#patchSignature();
        const record = await this.#storage.readJson(get('dubs'));
        if (record.schema_version === 2) {
          const edits = await this.#edits(), transcript = await this.#workingTranscript();
          await this.#services.composer.compose({ source: this.#title.input, audioTrack: this.#title.track, duration: transcript.duration,
            blocks: Dubs.fromObject(record).validate(transcript, edits).blocks(new Set(edits.approved().map(edit => edit.id))), directory, output: path('patched.wav') });
        } else await this.#services.patcher.patch(get('originalAudio'), path('patched.wav'), (await this.#edits()).applicableDubs(record.dubs));
        await this.#storage.writeJson(path('patch.json'), { signature });
        return { artifacts: { ...artifacts, patchedAudio: path('patched.wav'), patchRecord: path('patch.json') } };
      }
      case 'title.assemble': {
        const { signature } = await this.#storage.readJson(get('patchRecord'));
        if (signature !== await this.#patchSignature()) throw new Error('Patched soundtrack is stale; patch it again before assembly');
        await this.#services.assembler.assemble(this.#title.input, get('patchedAudio'), path('clean.mkv'), this.#config.get('outputCodec'), this.#title.track);
        await this.#storage.writeJson(path('output.json'), { signature });
        return { artifacts: { ...artifacts, output: path('clean.mkv'), outputRecord: path('output.json') } };
      }
      default: throw new Error(`Unsupported operation ${operation}`);
    }
  }
  async snapshot({ transcriptOffset = 0, editOffset = 0, limit = 30 } = {}) {
    if (![transcriptOffset, editOffset].every(value => Number.isInteger(value) && value >= 0) || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new TypeError('Invalid snapshot page');
    const title = this.#title;
    if (!title) return { title: null, transcript: null, edits: null, dubs: null };
    const artifacts = title.artifacts;
    let outputCurrent = false;
    if (artifacts.outputRecord) {
      try { outputCurrent = (await this.#storage.readJson(artifacts.outputRecord)).signature === await this.#patchSignature(title); } catch { /* Saved exports remain available when newer work is incomplete. */ }
    }
    const transcript = artifacts.transcript || artifacts.studioTranscript ? (await this.#transcript(title)).toObject() : null;
    const edits = artifacts.edits ? (await this.#edits(title)).toObject() : null;
    const dubs = artifacts.dubs ? await this.#storage.readJson(artifacts.dubs) : null;
    const record = title.toObject();
    record.totalOperations = record.operations.length;
    record.operations = record.operations.slice(-20);
    if (transcript) {
      transcript.totalSegments = transcript.segments.length;
      if (transcriptOffset >= transcript.totalSegments) transcriptOffset = Math.max(0, Math.ceil(transcript.totalSegments / limit) - 1) * limit;
      transcript.offset = transcriptOffset; transcript.limit = limit;
      transcript.segments = transcript.segments.slice(transcriptOffset, transcriptOffset + limit);
    }
    if (edits) {
      edits.totalEdits = edits.edits.length;
      if (editOffset >= edits.totalEdits) editOffset = Math.max(0, Math.ceil(edits.totalEdits / limit) - 1) * limit;
      edits.offset = editOffset; edits.limit = limit;
      edits.edits = edits.edits.slice(editOffset, editOffset + limit);
    }
    if (dubs) {
      dubs.totalDubs = dubs.dubs.length;
      const ids = new Set(edits?.edits.map(edit => edit.id) ?? []);
      dubs.dubs = dubs.dubs.filter(dub => ids.has(dub.editId));
    }
    return { title: record, transcript, edits, dubs, outputCurrent };
  }
  #requireWorkspace(work) {
    if (!this.#title || resolve(work) !== this.#title.work) throw new Error('The selected title changed. Reopen it before continuing.');
  }
  async #workingTranscript() {
    if (this.#title.artifacts.studioTranscript) return TranscriptCorrections.loadWorking(this.#title.artifacts.studioTranscript, this.#storage);
    const { duration } = await this.#services.previewRenderer.info(this.#title);
    return Transcript.forStudio({ duration, transcript: this.#title.artifacts.transcript ? await this.#transcript() : null });
  }
  async #studioSnapshot() {
    const transcript = await this.#workingTranscript();
    const lastOperation = this.#title.toObject().operations.at(-1);
    return { title: { work: this.#title.work, name: this.#title.toObject().name }, transcript: transcript.toStudioObject(),
      hasTranscript: Boolean(this.#title.artifacts.transcript || transcript.segments.length), hasBackup: Boolean(this.#title.artifacts.transcriptBackup),
      lastError: lastOperation?.operation.startsWith('transcript.') && ['failed', 'interrupted'].includes(lastOperation.state) ? lastOperation.error : null,
      active: this.#active?.operation.startsWith('transcript.') ? this.#active.operation : null };
  }
  async #workingEdits(transcript) {
    const path = this.#title.artifacts.edits;
    return Edits.forStudio({ record: path ? await this.#storage.readJson(path) : {}, transcript, enabledCategories: this.#config.get('studioEditCategories') });
  }
  async #workingDubs() { return Dubs.fromObject(this.#title.artifacts.dubs ? await this.#storage.readJson(this.#title.artifacts.dubs) : {}); }
  async #reviewSnapshot() {
    const state = await this.#dubSnapshot(), artifacts = this.#title.artifacts;
    let outputCurrent = false;
    if (artifacts.outputRecord) try { outputCurrent = (await this.#storage.readJson(artifacts.outputRecord)).signature === await this.#patchSignature(); } catch {}
    const last = this.#title.toObject().operations.filter(operation => operation.operation === 'review.export').at(-1);
    return { ...state, active: this.#active?.operation === 'review.export', exportError: ['failed', 'interrupted'].includes(last?.state) ? last.error : null,
      outputCurrent, outputUrl: outputCurrent ? `/media?key=reviewExport&work=${encodeURIComponent(this.#title.work)}&download=1` : null };
  }
  async #exportReview(data, requestId, onEvent) {
    this.#requireWorkspace(data.work);
    const transcript = await this.#workingTranscript(), edits = await this.#workingEdits(transcript), dubs = await this.#workingDubs();
    this.#dubRevision(data, dubs, edits, transcript); dubs.validate(transcript, edits);
    for (const edit of edits.approved()) if (!dubs.selected(edit.id)?.blocks.length) throw new Error(`Missing dub for ${edit.replacement}. Place a take in Dub before exporting.`);
    const blocks = dubs.blocks(new Set(edits.approved().map(edit => edit.id)));
    const signature = createHash('sha256').update(JSON.stringify([edits.compositionFingerprint, blocks])).digest('hex');
    const attempt = await this.#title.begin(requestId, 'review.export'), path = name => join(attempt.directory, name);
    try {
      onEvent({ phase: 'composing_soundtrack' });
      await this.#services.composer.compose({ source: this.#title.input, audioTrack: this.#title.track, duration: transcript.duration, blocks, directory: attempt.directory, output: path('patched.wav') });
      onEvent({ phase: 'assembling_movie' });
      await this.#services.assembler.assemble(this.#title.input, path('patched.wav'), path('clean.mkv'), this.#config.get('outputCodec'), this.#title.track);
      const artifacts = { ...this.#title.artifacts, dubs: path('dubs.json'), edits: path('edits.json'), patchedAudio: path('patched.wav'), patchRecord: path('patch.json'), output: path('clean.mkv'), outputRecord: path('output.json') };
      if (!artifacts.studioTranscript) { artifacts.studioTranscript = path('working.json'); await TranscriptCorrections.saveWorking(artifacts.studioTranscript, transcript, this.#storage); delete artifacts.corrections; }
      await this.#storage.writeJson(artifacts.dubs, dubs.toObject());
      await this.#storage.writeJson(artifacts.edits, edits.withSource({ transcriptPath: artifacts.studioTranscript, correctionsRequired: false }).toObject());
      await this.#storage.writeJson(artifacts.patchRecord, { signature }); await this.#storage.writeJson(artifacts.outputRecord, { signature });
      await this.#title.finish(attempt, { artifacts }); onEvent({ phase: 'saved' });
      return { ...await this.#reviewSnapshot(), active: false };
    } catch (error) { await this.#title.finish(attempt, {}, error); throw error; }
  }
  async #workingReferences() {
    return VoiceReferences.fromObject(this.#title.artifacts.voiceReferences ? await this.#storage.readJson(this.#title.artifacts.voiceReferences)
      : { references: this.#title.references.map(reference => ({ id: reference.id, name: reference.name, legacyPath: reference.path, segmentIds: [], repeat: 1, revision: 0 })) });
  }
  #dubRevision(data, dubs, edits, transcript) {
    if (data.revision !== dubs.revision || data.editRevision !== edits.studio.revision || data.transcriptRevision !== transcript.revision) throw Object.assign(new Error('Dubs, edits, or transcript changed. Reload Dub View before continuing.'), { code: 'REVISION_CONFLICT' });
  }
  async #dubSnapshot() {
    const snapshot = await this.#editSnapshot(), transcript = await this.#workingTranscript();
    const dubs = await this.#workingDubs(), references = await this.#workingReferences();
    const selections = Object.fromEntries(snapshot.edits.edits.map(edit => {
      const selection = references.selection(edit.id);
      return [edit.id, { ...selection, available: Boolean(selection.segmentIds.length || selection.legacyPath), assembledDuration: references.record.auditions[edit.id]?.duration,
        duration: selection.segmentIds.reduce((sum, id) => { const segment = transcript.segments.find(segment => segment.id === id); return sum + (segment ? segment.end - segment.start : 0); }, 0) * selection.repeat }];
    }));
    const record = dubs.toObject();
    for (const dub of record.dubs) for (const take of dub.takes) {
      take.url = `/media?key=take&id=${encodeURIComponent(take.id)}&work=${encodeURIComponent(this.#title.work)}`; delete take.path;
      take.referenceChanged = Boolean(take.reference) && VoiceReferences.fingerprint(take.reference) !== VoiceReferences.fingerprint(selections[dub.editId] ?? { segmentIds: [], repeat: 1 });
      const edit = snapshot.edits.edits.find(edit => edit.id === dub.editId);
      if (edit && take.blocks.some(block => block.start < edit.start - .05 || block.start + (block.sourceEnd - block.sourceStart) / block.speed > edit.end + .05)) take.warnings = [...take.warnings, 'This take extends beyond the original edit window. Check its placement.'];
      if (take.id !== dub.selectedTakeId) { delete take.waveform; delete take.words; }
    }
    return { ...snapshot, dubs: record, references: { references: references.record.references.map(({ legacyPath, ...reference }) => reference), selections },
      neighborhoods: Dubs.neighborhoods(transcript, Edits.fromObject(snapshot.edits), dubs.blocks()),
      defaults: { fit: 'phrase', exag: this.#config.get('ttsExaggeration'), cfg: this.#config.get('ttsCfg') },
      active: this.#active?.operation.startsWith('dubs.') ? this.#active.operation : null,
      lastError: this.#title.toObject().operations.filter(operation => operation.operation.startsWith('dubs.')).at(-1)?.error ?? null };
  }
  async #buildReference(references, editId, transcript, output) {
    const selection = references.resolved(editId, transcript);
    if (selection.legacyPath) return selection.legacyPath;
    if (!selection.segmentIds.length) throw new Error('Select a voice reference before generating or auditioning');
    const reference = await this.#services.referenceBuilder.build({ source: this.#title.input, audioTrack: this.#title.track,
      transcript, segmentIds: selection.segmentIds, repeat: selection.repeat, output });
    return reference.outputPath;
  }
  async #executeDubs(operation, data, requestId, onEvent) {
    this.#requireWorkspace(data.work);
    const transcript = await this.#workingTranscript(), edits = await this.#workingEdits(transcript);
    let dubs = await this.#workingDubs(), references = await this.#workingReferences();
    this.#dubRevision(data, dubs, edits, transcript);
    if (operation === 'dubs.change') dubs = dubs.changed(data.change, transcript, edits);
    else if (operation === 'dubs.reference') { references = references.changed(data.change, transcript, edits.edits.map(edit => edit.id)); dubs.record.revision++; }
    else if (!['dubs.generate', 'dubs.audition', 'dubs.fit'].includes(operation)) throw new Error('Unknown dub operation');
    const attempt = await this.#title.begin(requestId, operation), path = name => join(attempt.directory, name);
    onEvent({ phase: 'starting' });
    try {
      let generatedEditIds, auditionUrl;
      if (operation === 'dubs.change' && data.change.type === 'place') {
        const take = dubs.selected(data.change.editId);
        take.blocks = (await this.#services.composer.prepareLevels({ source: this.#title.input, audioTrack: this.#title.track,
          blocks: take.blocks.map(block => ({ ...block, path: take.path })), directory: join(attempt.directory, 'levels') })).map(({ path, ...block }) => block);
      }
      if (operation === 'dubs.fit') dubs = await this.#services.dubber.refitStudio({ dubs, transcript, edits, editId: data.editId, mode: data.mode, directory: join(attempt.directory, 'levels'),
        options: { source: this.#title.input, audioTrack: this.#title.track, minTempo: this.#config.get('minTempo'), maxTempo: this.#config.get('maxTempo'), padSeconds: this.#config.get('padSeconds') } });
      if (operation === 'dubs.generate' || operation === 'dubs.audition') {
        if (!edits.edits.some(edit => edit.id === data.editId)) throw new Error('Unknown edit');
        const referencePath = await this.#buildReference(references, data.editId, transcript, path('reference.wav'));
        if (operation === 'dubs.generate') {
          const generated = await this.#services.dubber.generateStudio({ transcript, edits, dubs, references, editId: data.editId, referencePath, directory: attempt.directory, onEvent,
            options: { source: this.#title.input, audioTrack: this.#title.track, minTempo: this.#config.get('minTempo'), maxTempo: this.#config.get('maxTempo'), padSeconds: this.#config.get('padSeconds'), language: this.#config.get('language'),
              settings: { fit: 'phrase', exag: this.#config.get('ttsExaggeration'), cfg: this.#config.get('ttsCfg') } } });
          dubs = generated.dubs; references = generated.references; generatedEditIds = generated.generatedEditIds;
        } else {
          const id = randomUUID(), probe = await this.#ffmpeg.probe(referencePath); references.record.auditions[data.editId] = { id, path: referencePath, duration: Number(probe.format.duration) }; dubs.record.revision++;
          auditionUrl = `/media?key=referencePreview&id=${id}&work=${encodeURIComponent(this.#title.work)}`;
        }
      }
      const next = { ...this.#title.artifacts, dubs: path('dubs.json'), voiceReferences: path('voice-references.json'), edits: path('edits.json') };
      if (!next.studioTranscript) { next.studioTranscript = path('working-transcript.json'); await TranscriptCorrections.saveWorking(next.studioTranscript, transcript, this.#storage); delete next.corrections; }
      await this.#storage.writeJson(next.dubs, dubs.toObject()); await this.#storage.writeJson(next.voiceReferences, references.toObject());
      await this.#storage.writeJson(next.edits, edits.withSource({ transcriptPath: next.studioTranscript, correctionsRequired: false }).toObject());
      if (['dubs.generate', 'dubs.change', 'dubs.fit'].includes(operation) && data.change?.type !== 'settings') for (const key of ['patchRecord', 'patchedAudio', 'output', 'outputRecord']) delete next[key];
      await this.#title.finish(attempt, { artifacts: next }); onEvent({ phase: 'saved' });
      return { ...await this.#dubSnapshot(), active: null, generatedEditIds, auditionUrl };
    } catch (error) { await this.#title.finish(attempt, {}, error); throw error; }
  }
  async #editSnapshot() {
    const transcript = await this.#workingTranscript(), edits = await this.#workingEdits(transcript);
    const enabled = new Set(edits.approved().map(edit => edit.id)), record = edits.toObject();
    const last = this.#title.toObject().operations.at(-1);
    record.edits = record.edits.map(edit => ({ ...edit, enabled: enabled.has(edit.id) }));
    return { title: { work: this.#title.work, name: this.#title.toObject().name }, transcript: transcript.toStudioObject(), edits: record,
      categories: Edits.categories(), active: this.#active?.operation === 'edits.plan',
      lastError: last?.operation.startsWith('edits.') && ['failed', 'interrupted'].includes(last.state) ? last.error : null };
  }
  async #executeEdits(operation, data, requestId, onEvent) {
    this.#requireWorkspace(data.work);
    const transcript = await this.#workingTranscript(), before = await this.#workingEdits(transcript);
    if (data.revision !== before.studio.revision || data.transcriptRevision !== transcript.revision) throw Object.assign(new Error('The edits or transcript changed. Reload Edit View before continuing.'), { code: 'REVISION_CONFLICT' });
    const artifacts = this.#title.artifacts, dubs = artifacts.dubs ? await this.#storage.readJson(artifacts.dubs) : { dubs: [] };
    let after = operation === 'edits.change' ? before.changed(transcript, data.change) : null;
    if (!after && operation !== 'edits.plan') throw new Error('Unknown edit operation');
    const removed = new Set(before.edits.filter(edit => after && !after.edits.some(next => next.id === edit.id && next.replacement === edit.replacement)).map(edit => edit.id));
    const removedDubs = dubs.dubs.filter(dub => removed.has(dub.editId));
    if (removedDubs.length && !data.confirmClear) throw Object.assign(new Error(`This change removes ${removedDubs.length} dependent dub(s). They cannot be restored. Continue?`), { code: 'DEPENDENCIES_EXIST' });
    const attempt = await this.#title.begin(requestId, operation), path = name => join(attempt.directory, name);
    onEvent({ phase: 'starting' });
    try {
      const selected = (after ?? before).studio.enabledCategories;
      const phraseReplacer = await PhraseReplacer.fromFile(this.#config.get('phraseTablePath'), { categories: selected.filter(category => !['manual', 'topic'].includes(category)), contextWords: 0 });
      const topics = operation === 'edits.plan' && data.useAi !== false && selected.includes('topic') ? await this.#storage.readText(this.#config.get('topicsPath')) : '';
      const planner = EditPlanner.fromObject({ phraseReplacer,
        topicRewriter: operation === 'edits.plan' && data.useAi !== false ? this.#rewriteFactory(topics) : null });
      if (operation === 'edits.plan') after = await planner.planStudio(transcript, before, { useAi: data.useAi ?? true, batchSegments: this.#config.get('editPlanningBatchSegments'), onEvent });
      else for (const edit of after.edits) if (data.change.type === 'setCategories' || !before.edits.some(saved => saved.id === edit.id && saved.replacement === edit.replacement)) edit.warnings = [...(edit.warnings ?? []).filter(code => !['REPLACEMENT_UNCHANGED', 'REPLACEMENT_STILL_MATCHES_FILTER'].includes(code)), ...planner.replacementWarnings(edit)];
      const next = { ...artifacts, edits: path('edits.json') };
      if (!artifacts.studioTranscript) { next.studioTranscript = path('working-transcript.json'); await TranscriptCorrections.saveWorking(next.studioTranscript, transcript, this.#storage); delete next.corrections; }
      after = after.withSource({ transcriptPath: next.studioTranscript, correctionsRequired: false });
      await this.#storage.writeJson(next.edits, after.toObject());
      if (dubs.schema_version === 2) Dubs.fromObject({ ...dubs, dubs: dubs.dubs.filter(dub => !removed.has(dub.editId)) }).validate(transcript, after);
      if (removedDubs.length) { next.dubs = path('dubs.json'); await this.#storage.writeJson(next.dubs, { ...dubs, ...(dubs.schema_version === 2 ? { revision: dubs.revision + 1 } : {}), dubs: dubs.dubs.filter(dub => !removed.has(dub.editId)) }); }
      if (before.compositionFingerprint !== after.compositionFingerprint) for (const key of ['patchRecord', 'patchedAudio', 'output', 'outputRecord']) delete next[key];
      await this.#title.finish(attempt, { artifacts: next }); onEvent({ phase: 'saved' });
      return { ...await this.#editSnapshot(), active: false, createdEditId: after.edits.find(edit => !before.edits.some(saved => saved.id === edit.id))?.id ?? null };
    } catch (error) { await this.#title.finish(attempt, {}, error); throw error; }
  }
  async #executeTranscript(operation, data, requestId, onEvent) {
    this.#requireWorkspace(data.work);
    const before = await this.#workingTranscript();
    if (data.revision !== before.revision) throw Object.assign(new Error('The transcript changed in another request. Reload it before editing.'), { code: 'REVISION_CONFLICT' });
    const artifacts = this.#title.artifacts;
    const edits = artifacts.edits ? await this.#storage.readJson(artifacts.edits) : { edits: [] };
    const dubs = artifacts.dubs ? await this.#storage.readJson(artifacts.dubs) : { dubs: [] };
    let after;
    if (operation === 'transcript.change') after = before.changed(data.change);
    else if (operation === 'transcript.restore') {
      if (!artifacts.transcriptBackup) throw new Error('No previous transcript is available');
      after = await TranscriptCorrections.loadWorking(artifacts.transcriptBackup, this.#storage);
      after.revision = before.revision + 1;
    } else if (operation === 'transcript.transcribe') {
      if ((artifacts.transcript || before.segments.length) && !data.replace) throw new Error('Confirm replacement of the current transcript first');
      after = Transcript.forStudio({ duration: before.duration });
      after.ignoreSections = structuredClone(before.ignoreSections); after.revision = before.revision + 1;
    } else throw new Error('Unknown transcript operation');
    const dependencies = this.#services.corrector.prepareWorkingChange(before, after, edits, dubs, data.confirmClear);
    const attempt = await this.#title.begin(requestId, operation), path = name => join(attempt.directory, name);
    onEvent({ phase: 'starting' });
    try {
      if (operation === 'transcript.transcribe') {
        const generated = await this.#services.transcriber.transcribeRegions({ title: this.#title, duration: before.duration, ignoreSections: before.ignoreSections,
          directory: attempt.directory, ffmpeg: this.#ffmpeg,
          options: { lang: this.#config.get('language'), model: this.#config.get('sttModel'), batch: this.#config.get('batchSize') }, onEvent });
        after = Transcript.forStudio({ transcript: generated, duration: before.duration });
        after.ignoreSections = structuredClone(before.ignoreSections); after.revision = before.revision + 1; after.validateStudio();
      }
      const next = { ...artifacts, studioTranscript: path('working-transcript.json') };
      await TranscriptCorrections.saveWorking(next.studioTranscript, after, this.#storage);
      if (operation === 'transcript.transcribe') {
        if (artifacts.transcript || before.segments.length) { next.transcriptBackup = path('previous-transcript.json'); await TranscriptCorrections.saveWorking(next.transcriptBackup, before, this.#storage); }
        next.transcript = path('transcript.json');
      }
      if (artifacts.edits) { next.edits = path('edits.json'); await this.#storage.writeJson(next.edits, dependencies.edits); }
      if (artifacts.dubs) { next.dubs = path('dubs.json'); await this.#storage.writeJson(next.dubs, dependencies.dubs); }
      if (dependencies.cleared) for (const key of ['patchRecord', 'patchedAudio', 'output', 'outputRecord']) delete next[key];
      delete next.corrections;
      await this.#title.finish(attempt, { artifacts: next });
      onEvent({ phase: 'saved' });
      return { ...await this.#studioSnapshot(), active: null, warning: dependencies.warning };
    } catch (error) { await this.#title.finish(attempt, {}, error); throw error; }
  }
  async mediaPath(key, id, work) {
    if (!this.#title) return null;
    if (key === 'reviewExport') { if (work !== this.#title.work) return null; return (await this.#reviewSnapshot()).outputCurrent ? this.#title.artifacts.output : null; }
    if (key === 'preview') {
      if (work !== this.#title.work || typeof id !== 'string' || !/^(original-\d+-\d+-\d+-\d+-\d+|composed-[a-f0-9]{64})$/.test(id)) return null;
      return join(this.#title.work, 'previews', `${id}.mp4`);
    }
    if (key === 'take' || key === 'referencePreview') {
      if (work !== this.#title.work) return null;
      if (key === 'take') return (await this.#workingDubs()).dubs.flatMap(dub => dub.takes).find(take => take.id === id)?.path ?? null;
      return Object.values((await this.#workingReferences()).record.auditions).find(audition => audition.id === id)?.path ?? null;
    }
    if (key === 'source') return this.#title.input;
    if (key === 'reference') return this.#title.references.find(item => item.id === id)?.path ?? null;
    if (key === 'dub') {
      const path = this.#title.artifacts.dubs;
      if (!path) return null;
      const record = await this.#storage.readJson(path);
      return record.schema_version === 2 ? Dubs.fromObject(record).selected(id)?.path ?? null : record.dubs.find(item => item.editId === id)?.path ?? null;
    }
    if (['originalAudio', 'dialogueAudio', 'patchedAudio', 'output'].includes(key)) return this.#title.artifacts[key] ?? null;
    return null;
  }
}
