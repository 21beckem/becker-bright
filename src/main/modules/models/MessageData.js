export class MessageData {
  #value;
  constructor(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Message data must be an object');
    this.#value = structuredClone(value);
  }
  static fromObject(value = {}) { return new MessageData(value); }
  static forMessage(operation, type, value) {
    if (type === 'err') return ErrorData.fromObject(value);
    if (type === 'evt') return ProgressData.fromObject(value);
    if (type === 'ack') return EmptyData.fromObject(value);
    if (type === 'res') {
      if (/^(app|title|library|transcript|edits|dubs|review)\./.test(operation)) return ApplicationResultData.fromObject(value);
      if (operation === 'service.status') return ServiceStatusData.fromObject(value);
      if (operation === 'stt.transcribe' || operation === 'stt.align') return TranscriptionResultData.fromObject(value);
      return SpeechResultData.fromObject(value);
    }
    const types = { 'library.inspect': LibraryInspectData, 'library.add': LibraryAddData, 'library.open': LibraryOpenData, 'title.get': TitleViewData, 'title.open': TitleOpenData, 'title.import': ArtifactImportData, 'title.plan': EditPlanData,
      'title.correct': TranscriptCorrectionData, 'title.reference': VoiceReferenceData, 'title.review': EditReviewData,
      'title.dub': DubbingData, 'stt.transcribe': TranscriptionData, 'stt.align': TranscriptionData, 'tts.generate': SpeechGenerationData };
    return (types[operation] ?? ((operation.startsWith('dubs.') || operation.startsWith('review.')) ? DubWorkspaceData : operation.startsWith('edits.') ? EditWorkspaceData : operation.startsWith('transcript.') ? TranscriptWorkspaceData : EmptyData)).fromObject(value);
  }
  valueFor(key) { return structuredClone(this.#value[key]); }
  toObject() { return structuredClone(this.#value); }
}

export class EmptyData extends MessageData {
  static fromObject(value) { return new EmptyData(value); }
}
export class EditWorkspaceData extends MessageData {
  static fromObject(value) { return new EditWorkspaceData(value); }
  get workspacePath() { return this.valueFor('work'); }
  get revision() { return this.valueFor('revision'); }
  get transcriptRevision() { return this.valueFor('transcriptRevision'); }
  get change() { return this.valueFor('change'); }
}
export class DubWorkspaceData extends EditWorkspaceData {
  static fromObject(value) { return new DubWorkspaceData(value); }
  get editRevision() { return this.valueFor('editRevision'); }
}
export class TranscriptWorkspaceData extends MessageData {
  static fromObject(value) { return new TranscriptWorkspaceData(value); }
  get workspacePath() { return this.valueFor('work'); }
  get revision() { return this.valueFor('revision'); }
  get change() { return this.valueFor('change'); }
}
export class LibraryInspectData extends MessageData {
  static fromObject(value) { return new LibraryInspectData(value); }
  get inputMoviePath() { return this.valueFor('input'); }
}
export class LibraryAddData extends MessageData {
  static fromObject(value) { return new LibraryAddData(value); }
  get inputMoviePath() { return this.valueFor('input'); }
  get workspacePath() { return this.valueFor('work'); }
  get audioTrack() { return this.valueFor('track'); }
}
export class LibraryOpenData extends MessageData {
  static fromObject(value) { return new LibraryOpenData(value); }
  get titleId() { return this.valueFor('id'); }
}
export class TitleOpenData extends MessageData {
  static fromObject(value) { return new TitleOpenData(value); }
  get workspacePath() { return this.valueFor('work'); }
  get inputMoviePath() { return this.valueFor('input'); }
  get audioTrack() { return this.valueFor('track'); }
}
export class TitleViewData extends MessageData {
  static fromObject(value) { return new TitleViewData(value); }
  get transcriptOffset() { return this.valueFor('transcriptOffset'); }
  get editOffset() { return this.valueFor('editOffset'); }
}
export class ArtifactImportData extends MessageData {
  static fromObject(value) { return new ArtifactImportData(value); }
  get artifactKind() { return this.valueFor('kind'); }
  get inputPath() { return this.valueFor('path'); }
}
export class EditPlanData extends MessageData {
  static fromObject(value) { return new EditPlanData(value); }
  get useAi() { return this.valueFor('ai'); }
  get includeTopics() { return this.valueFor('topics'); }
}
export class TranscriptCorrectionData extends MessageData {
  static fromObject(value) { return new TranscriptCorrectionData(value); }
  get corrections() { return this.valueFor('corrections'); }
}
export class VoiceReferenceData extends MessageData {
  static fromObject(value) { return new VoiceReferenceData(value); }
  get segmentIds() { return this.valueFor('segmentIds'); }
  get ranges() { return this.valueFor('ranges'); }
}
export class EditReviewData extends MessageData {
  static fromObject(value) { return new EditReviewData(value); }
  get editId() { return this.valueFor('editId'); }
  get approvalStatus() { return this.valueFor('status'); }
}
export class DubbingData extends MessageData {
  static fromObject(value) { return new DubbingData(value); }
  get referenceId() { return this.valueFor('referenceId'); }
}
export class TranscriptionData extends MessageData {
  static fromObject(value) { return new TranscriptionData(value); }
  get inputAudioPath() { return this.valueFor('in'); }
  get outputTranscriptPath() { return this.valueFor('out'); }
}
export class SpeechGenerationData extends MessageData {
  static fromObject(value) { return new SpeechGenerationData(value); }
  get replacementText() { return this.valueFor('text'); }
  get voiceReferencePath() { return this.valueFor('ref'); }
  get outputAudioPath() { return this.valueFor('out'); }
}
export class ApplicationResultData extends MessageData {
  static fromObject(value) { return new ApplicationResultData(value); }
  get result() { return this.valueFor('result'); }
}
export class ServiceStatusData extends MessageData {
  static fromObject(value) { return new ServiceStatusData(value); }
  get serviceName() { return this.valueFor('service'); }
  get startupInstanceId() { return this.valueFor('instance'); }
}
export class TranscriptionResultData extends MessageData {
  static fromObject(value) { return new TranscriptionResultData(value); }
  get outputTranscriptPath() { return this.valueFor('out'); }
}
export class SpeechResultData extends MessageData {
  static fromObject(value) { return new SpeechResultData(value); }
  get outputAudioPath() { return this.valueFor('out'); }
}
export class ProgressData extends MessageData {
  static fromObject(value) { return new ProgressData(value); }
  get phase() { return this.valueFor('phase'); }
}
export class ErrorData extends MessageData {
  static fromObject(value) { return new ErrorData(value); }
  get errorCode() { return this.valueFor('code'); }
  get message() { return this.valueFor('msg'); }
}
