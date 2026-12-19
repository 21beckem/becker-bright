export class Edits {
  constructor(edits) { this.edits = edits; }
  static fromObject(value = {}) {
    if (!Array.isArray(value.edits ?? [])) throw new TypeError('Invalid edits');
    return new Edits(value.edits ?? []);
  }
  approved() { return this.edits.filter(edit => edit.status === 'approved'); }
  toObject() { return { edits: this.edits }; }
}
