import { randomUUID } from 'node:crypto';
import { Edits } from '../models/Edits.js';

export class EditPlanner {
  constructor(phraseReplacer, topicRewriter) { Object.assign(this, { phraseReplacer, topicRewriter }); }
  static fromObject({ phraseReplacer, topicRewriter }) { return new EditPlanner(phraseReplacer, topicRewriter); }
  async plan(transcript, previous = Edits.fromObject(), includeTopics = true) {
    const phrase = this.phraseReplacer.proposals(transcript);
    const cleaned = new Map(transcript.segments.map(segment => [segment.id, this.phraseReplacer.cleanText(segment.text)]));
    const topics = includeTopics ? await this.topicRewriter.proposals(transcript, cleaned) : [];
    for (const edit of topics) edit.replacement = this.phraseReplacer.cleanText(edit.replacement);
    const topicIds = new Set(topics.map(edit => edit.segmentId));
    const proposals = [...phrase.filter(edit => !topicIds.has(edit.segmentId)), ...topics].sort((a, b) => a.start - b.start);
    for (let i = 1; i < proposals.length; i++) if (proposals[i].start < proposals[i - 1].end) throw new Error('Overlapping edits require manual resolution');
    const existing = new Map(previous.edits.map(edit => [`${edit.segmentId}|${edit.start}|${edit.end}|${edit.kind}`, edit]));
    const reviewed = previous.edits.filter(edit => edit.status !== 'proposed');
    const fresh = proposals.map(edit => existing.get(`${edit.segmentId}|${edit.start}|${edit.end}|${edit.kind}`) ?? { id: randomUUID(), ...edit })
      .filter(edit => !reviewed.some(saved => saved.segmentId === edit.segmentId));
    return Edits.fromObject({ edits: [...reviewed, ...fresh].sort((a, b) => a.start - b.start) });
  }
}
