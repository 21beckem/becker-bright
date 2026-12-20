import { randomUUID } from 'node:crypto';
import { Edits } from '../models/Edits.js';
import { Transcript } from '../models/Transcript.js';

export class EditPlanner {
  constructor(phraseReplacer, topicRewriter) { Object.assign(this, { phraseReplacer, topicRewriter }); }
  static fromObject({ phraseReplacer, topicRewriter }) { return new EditPlanner(phraseReplacer, topicRewriter); }
  async plan(transcript, previous = Edits.fromObject(), includeTopics = true, { useAi = includeTopics } = {}) {
    const phrase = this.phraseReplacer.proposals(transcript);
    const contextual = useAi && (includeTopics || phrase.length) ? await this.topicRewriter.proposals(transcript, phrase, { includeTopics }) : [];
    const proposals = [...contextual];
    phrase.forEach((edit, index) => {
      if (!contextual.some(candidate => candidate.segmentId === edit.segmentId && (candidate.scope === 'line' || candidate.suggestionIndex === index))) proposals.push({ ...edit, unresolved: true, warnings: [useAi ? 'AI_DID_NOT_RESOLVE_PHRASE' : 'TABLE_SUGGESTION_REQUIRES_REVIEW'] });
    });
    const byId = new Map(transcript.segments.map(segment => [segment.id, segment]));
    for (const edit of proposals) {
      edit.sourceFingerprint = Transcript.segmentFingerprint(byId.get(edit.segmentId));
      const remaining = this.phraseReplacer.proposals({ segments: [{ id: edit.segmentId, start: edit.start, end: edit.end, text: edit.replacement, words: [] }] });
      edit.warnings ??= [];
      if (remaining.length) { edit.unresolved = true; edit.warnings.push('REPLACEMENT_STILL_MATCHES_FILTER'); }
    }
    proposals.sort((a, b) => a.start - b.start);
    for (let i = 1; i < proposals.length; i++) if (proposals[i].start < proposals[i - 1].end) throw new Error('Overlapping edits require manual resolution');
    const reconciled = previous.reconcile(transcript);
    const retained = reconciled.edits.filter(edit => edit.status !== 'proposed' || edit.stale);
    const existing = new Map(reconciled.edits.filter(edit => !edit.stale).map(edit => [`${edit.segmentId}|${edit.start}|${edit.end}|${edit.kind}|${edit.replacement}`, edit]));
    const fresh = proposals.map(edit => ({ ...edit, id: existing.get(`${edit.segmentId}|${edit.start}|${edit.end}|${edit.kind}|${edit.replacement}`)?.id ?? randomUUID() }))
      .filter(edit => !retained.some(saved => saved.segmentId === edit.segmentId));
    return Edits.fromObject({ edits: [...retained, ...fresh].sort((a, b) => a.start - b.start) });
  }
}
