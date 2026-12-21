export class Timeline {
  #scroll; #canvas; #spacer; #context; #onSelect; #onCreate; #onChange; #onSeek; #onEdit; #mode; #owners = new Map(); #segments = new Map(); #wordSegments = new Map();
  #data = { segments: [], ignoreSections: [], duration: 1 }; #scale = 65; #time = 0; #selected = null; #drag = null; #hits = []; #disabled = false; #hover = null;
  #palette = ['#cfe8ff', '#d9eff0', '#e8e0ff', '#ffe8bd', '#ffdfdf', '#dcecc7', '#d9e2ff', '#f4dded'];
  constructor(scroll, canvas, spacer, callbacks) {
    this.#scroll = scroll; this.#canvas = canvas; this.#spacer = spacer; this.#context = canvas.getContext('2d');
    this.#onSelect = callbacks.onSelect; this.#onCreate = callbacks.onCreate; this.#onChange = callbacks.onChange; this.#onSeek = callbacks.onSeek;
    this.#mode = callbacks.mode ?? 'transcript'; this.#onEdit = callbacks.onEdit;
    scroll.addEventListener('scroll', () => this.draw());
    new ResizeObserver(() => this.draw()).observe(scroll);
    canvas.addEventListener('pointerdown', event => this.#down(event));
    canvas.addEventListener('pointermove', event => this.#move(event));
    canvas.addEventListener('pointerup', event => this.#up(event));
    canvas.addEventListener('pointercancel', () => { this.#drag = null; this.draw(); });
    canvas.addEventListener('keydown', event => {
      if (this.#disabled) return;
      if (event.key === 'Delete' && this.#selected && (this.#mode !== 'edit' || this.#selected.kind === 'Edit')) { event.preventDefault(); this.#onChange({ type: `delete${this.#selected.kind}`, id: this.#selected.id }); }
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); this.#onSeek(this.#time + (event.key === 'ArrowRight' ? .1 : -.1)); }
    });
  }
  static fromObject({ scroll, canvas, spacer, ...callbacks }) { return new Timeline(scroll, canvas, spacer, callbacks); }
  setData(data) { this.#data = data; this.#owners = new Map((data.edits ?? []).flatMap(edit => edit.wordIds.map(id => [id, edit.id]))); this.#segments = new Map(data.segments.map(segment => [segment.id, segment])); this.#wordSegments = new Map(data.segments.flatMap(segment => segment.words.map(word => [word.id, segment]))); this.#spacer.style.width = `${Math.max(this.#scroll.clientWidth, data.duration * this.#scale + 125)}px`; this.draw(); }
  setDisabled(disabled) { this.#disabled = disabled; this.#canvas.setAttribute('aria-disabled', String(disabled)); }
  select(selection) { this.#selected = selection; this.draw(); }
  selectSourceWord(id, extend = false) {
    const segment = this.#wordSegments.get(id);
    if (!segment) return;
    if (!extend && this.#owners.has(id)) { this.#selected = { kind: 'Edit', id: this.#owners.get(id) }; }
    else {
      const anchor = extend && this.#selected?.kind === 'SourceWords' && this.#selected.segmentId === segment.id ? this.#selected.anchorId : id;
      const first = segment.words.findIndex(word => word.id === anchor), last = segment.words.findIndex(word => word.id === id);
      this.#selected = { kind: 'SourceWords', segmentId: segment.id, anchorId: anchor, wordIds: segment.words.slice(Math.min(first, last), Math.max(first, last) + 1).map(word => word.id) };
    }
    this.#onSelect(this.#selected); this.draw();
  }
  setTime(time, follow = false) {
    this.#time = time;
    const x = time * this.#scale - this.#scroll.scrollLeft;
    if (follow && (x > this.#scroll.clientWidth - 170 || x < 0)) this.#scroll.scrollLeft = Math.max(0, time * this.#scale - 80);
    this.draw();
  }
  zoom(factor) {
    this.#scale = Math.max(.05, Math.min(800, this.#scale * factor));
    this.setData(this.#data); this.#scroll.scrollLeft = Math.max(0, this.#time * this.#scale - this.#scroll.clientWidth / 3); this.draw();
  }
  fit() { this.#scale = Math.max(.05, (this.#scroll.clientWidth - 145) / this.#data.duration); this.setData(this.#data); this.#scroll.scrollLeft = 0; this.draw(); }
  #point(event) { const rect = this.#canvas.getBoundingClientRect(); return { x: event.clientX - rect.left, y: event.clientY - rect.top }; }
  #timeAt(x) { return Math.round(Math.max(0, Math.min(this.#data.duration, (x - 120 + this.#scroll.scrollLeft) / this.#scale)) * 1000) / 1000; }
  #hit(x, y) { return this.#hits.findLast(hit => x >= hit.x && x <= hit.x + hit.width && y >= hit.y && y <= hit.y + hit.height); }
  #down(event) {
    if (this.#disabled || event.button !== 0) return;
    const point = this.#point(event); if (point.x < 120) return;
    this.#canvas.focus(); this.#canvas.setPointerCapture(event.pointerId);
    const hit = this.#hit(point.x, point.y), time = this.#timeAt(point.x);
    if (this.#mode === 'edit') {
      if (hit?.kind === 'Pencil') this.#onEdit(hit.selection);
      else if (hit?.kind === 'Word') this.selectSourceWord(hit.item.id, event.shiftKey);
      else {
        this.#selected = hit?.kind === 'Edit' ? { kind: 'Edit', id: hit.item.id } : hit?.kind === 'Segment' ? { kind: 'SourceSegment', segmentId: hit.item.id } : null;
        this.#onSelect(this.#selected); this.draw();
        if (point.y < 28) this.#onSeek(time);
      }
      return;
    }
    if (hit) {
      if (hit.kind === 'GrowStart' || hit.kind === 'GrowEnd') {
        this.#onChange({ type: 'resizeSegment', id: hit.item.id, edge: hit.kind === 'GrowStart' ? 'start' : 'end', time: hit.target }); return;
      }
      this.#selected = { kind: hit.kind, id: hit.item.id }; this.#onSelect(this.#selected);
      const edge = Math.abs(point.x - hit.x) <= 7 ? 'start' : Math.abs(point.x - hit.x - hit.width) <= 7 ? 'end' : null;
      this.#drag = { hit, edge, startX: point.x, x: point.x, time, current: time, moved: false };
    } else if (point.y < 28) this.#onSeek(time);
    else this.#drag = { kind: point.y < 72 ? 'Ignore' : point.y >= 140 ? 'Word' : 'Segment', startX: point.x, x: point.x, time, current: time, moved: false };
    this.draw();
  }
  #move(event) {
    const point = this.#point(event);
    if (this.#drag) {
      this.#drag.x = point.x; this.#drag.current = this.#timeAt(point.x); this.#drag.moved ||= Math.abs(point.x - this.#drag.startX) > 4; this.draw();
    } else {
      const hit = this.#hit(point.x, point.y);
      if (this.#mode === 'edit') { this.#canvas.style.cursor = hit ? 'pointer' : 'default'; this.#canvas.title = hit?.kind === 'Pencil' ? 'Create replacement dialogue' : ''; return; }
      const hover = hit && ['Segment', 'GrowStart', 'GrowEnd'].includes(hit.kind) ? hit.item.id : null;
      if (hover !== this.#hover) { this.#hover = hover; this.draw(); }
      this.#canvas.style.cursor = hit ? (Math.min(Math.abs(point.x - hit.x), Math.abs(point.x - hit.x - hit.width)) < 7 ? 'ew-resize' : 'pointer') : 'crosshair';
    }
  }
  #up() {
    const drag = this.#drag; this.#drag = null; this.draw(); if (!drag) return;
    if (!drag.hit) {
      const start = Math.min(drag.time, drag.current), end = Math.max(drag.time, drag.current);
      this.#onCreate(drag.kind, start, end > start + .005 ? end : Math.min(this.#data.duration, start + (drag.kind === 'Word' ? .25 : 2)));
    } else if (drag.moved) {
      const { kind, item } = drag.hit;
      if (kind === 'Word') {
        const change = { type: 'updateWord', id: item.id };
        if (drag.edge) change[drag.edge] = drag.current;
        else { change.start = item.start + drag.current - drag.time; change.end = item.end + drag.current - drag.time; }
        this.#onChange(change);
      } else if (kind === 'Segment') {
        if (drag.edge) this.#onChange({ type: 'resizeSegment', id: item.id, edge: drag.edge, time: drag.current });
        else {
          const target = this.#data.segments.find(segment => segment.id !== item.id && drag.current >= segment.start && drag.current <= segment.end);
          if (target) this.#onChange({ type: 'mergeSegments', id: item.id, otherId: target.id });
        }
      } else {
        this.#onChange({ type: 'updateIgnore', id: item.id, start: drag.edge === 'end' ? item.start : drag.edge === 'start' ? drag.current : item.start + drag.current - drag.time,
          end: drag.edge === 'start' ? item.end : drag.edge === 'end' ? drag.current : item.end + drag.current - drag.time });
      }
    }
  }
  draw() {
    const width = this.#scroll.clientWidth; if (!width) return;
    const ratio = devicePixelRatio || 1;
    this.#canvas.width = width * ratio; this.#canvas.height = 222 * ratio;
    this.#canvas.style.width = `${width}px`; this.#canvas.style.height = '222px';
    const ctx = this.#context; ctx.scale(ratio, ratio); ctx.clearRect(0, 0, width, 222);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, 222); this.#hits = [];
    const left = this.#scroll.scrollLeft, x = time => 120 + time * this.#scale - left;
    const label = time => `${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, '0')}`;
    const steps = [.1, .25, .5, 1, 2, 5, 10, 30, 60, 120, 300, 600, 1800];
    const step = steps.find(value => value * this.#scale >= 65) ?? 3600;
    ctx.save(); ctx.beginPath(); ctx.rect(120, 0, width - 120, 222); ctx.clip();
    for (let time = Math.floor(left / this.#scale / step) * step; x(time) <= width; time += step) {
      ctx.strokeStyle = '#dce7f0'; ctx.beginPath(); ctx.moveTo(x(time), 23); ctx.lineTo(x(time), 216); ctx.stroke();
      ctx.fillStyle = '#38566e'; ctx.font = '11px Segoe UI'; ctx.fillText(label(time), x(time) + 4, 17);
    }
    const block = (kind, item, y, height, color, text) => {
      const start = x(item.start), blockWidth = Math.max(2, (item.end - item.start) * this.#scale);
      if (start + blockWidth < 120 || start > width) return;
      ctx.fillStyle = color; ctx.fillRect(start, y, blockWidth, height);
      const source = this.#mode === 'edit' && ['Word', 'Segment'].includes(kind);
      const covered = source && (kind === 'Word' ? this.#owners.has(item.id) : item.words.some(word => this.#owners.has(word.id)));
      if (source) { ctx.fillStyle = covered ? '#e3e8ed' : '#ffffff88'; ctx.fillRect(start, y, blockWidth, height); }
      const selected = this.#selected?.id === item.id || (kind === 'Word' && this.#selected?.wordIds?.includes(item.id)) || (kind === 'Segment' && this.#selected?.kind === 'SourceSegment' && this.#selected.segmentId === item.id);
      ctx.strokeStyle = selected ? '#1263ad' : '#8ca8bd'; ctx.lineWidth = selected ? 2 : 1; ctx.strokeRect(start + 1, y + 1, blockWidth - 2, height - 2);
      const pencil = source && !covered && blockWidth >= 28 && (kind === 'Word' || item.words.length);
      ctx.save(); ctx.beginPath(); ctx.rect(start + 4, y, Math.max(0, blockWidth - (pencil ? 27 : 8)), height); ctx.clip();
      ctx.font = kind === 'Word' ? '12px Segoe UI' : '600 12px Segoe UI'; ctx.fillStyle = source ? '#425d73' : '#173650'; ctx.fillText(text, start + 7, y + height / 2 + 4); ctx.restore();
      if (selected && blockWidth > 16 && this.#mode !== 'edit') { ctx.fillStyle = '#1263ad'; ctx.fillRect(start + 2, y + 8, 3, height - 16); ctx.fillRect(start + blockWidth - 5, y + 8, 3, height - 16); }
      this.#hits.push({ kind, item, x: start, y, width: blockWidth, height });
      if (pencil) {
        ctx.fillStyle = '#1263ad'; ctx.font = '16px Segoe UI'; ctx.fillText('✎', start + blockWidth - 21, y + height / 2 + 5);
        const segmentId = kind === 'Segment' ? item.id : this.#wordSegments.get(item.id).id;
        this.#hits.push({ kind: 'Pencil', selection: kind === 'Segment' ? { kind: 'SourceSegment', segmentId } : { kind: 'SourceWords', segmentId, wordIds: [item.id] }, x: start + blockWidth - 25, y, width: 25, height });
      }
    };
    if (this.#mode === 'edit') for (const edit of this.#data.edits ?? []) {
      const segment = this.#segments.get(edit.segmentId);
      const color = this.#palette[[...(segment?.id ?? '')].reduce((sum, character) => sum + character.charCodeAt(0), 0) % this.#palette.length];
      block('Edit', edit, 32, 31, edit.enabled === false ? '#e3e8ed' : color, `${edit.enabled === false ? 'Off · ' : ''}${edit.replacement}`);
    }
    else for (const section of this.#data.ignoreSections) block('Ignore', section, 32, 31, '#f3dfb4', 'Ignored');
    const from = left / this.#scale, to = (left + width) / this.#scale;
    const growth = [];
    for (const segment of this.#data.segments) {
      if (segment.end < from || segment.start > to) continue;
      const color = this.#palette[[...segment.id].reduce((sum, character) => sum + character.charCodeAt(0), 0) % this.#palette.length];
      block('Segment', segment, 80, 40, color, segment.text || 'Empty segment');
      for (const word of segment.words) block('Word', word, 144, 40, color, word.word);
      if (this.#mode !== 'edit' && this.#hover === segment.id) {
        const words = this.#data.segments.flatMap(item => item.words);
        const previous = words.filter(word => word.end <= segment.start).at(-1), next = words.find(word => word.start >= segment.end);
        for (const [word, edge] of [[previous, 'start'], [next, 'end']]) if (word && !this.#data.ignoreSections.some(section => section.start < Math.max(segment.end, word.end) && section.end > Math.min(segment.start, word.start))) growth.push({ segment, word, edge });
      }
    }
    for (const { segment, word, edge } of growth) {
      const left = x(segment[edge]) + (edge === 'start' ? -20 : 2);
      ctx.fillStyle = '#1263ad'; ctx.fillRect(left, 89, 18, 22);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 16px Segoe UI'; ctx.fillText('+', left + 3, 106);
      this.#hits.push({ kind: edge === 'start' ? 'GrowStart' : 'GrowEnd', item: segment, target: word[edge], x: left, y: 89, width: 18, height: 22 });
    }
    if (this.#drag?.moved) {
      ctx.strokeStyle = '#1263ad'; ctx.lineWidth = 2; ctx.setLineDash([5, 3]);
      const y = this.#drag.hit?.y ?? (this.#drag.kind === 'Ignore' ? 32 : this.#drag.kind === 'Word' ? 144 : 80);
      ctx.strokeRect(Math.min(this.#drag.startX, this.#drag.x), y, Math.max(2, Math.abs(this.#drag.startX - this.#drag.x)), 40); ctx.setLineDash([]);
    }
    ctx.strokeStyle = '#b94522'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x(this.#time), 24); ctx.lineTo(x(this.#time), 215); ctx.stroke();
    ctx.restore(); ctx.fillStyle = '#f1f7fc'; ctx.fillRect(0, 0, 120, 222);
    ctx.fillStyle = '#38566e'; ctx.font = '600 11px Segoe UI';
    for (const [text, y] of [['MOVIE TIME', 17], [this.#mode === 'edit' ? 'Edits' : 'Ignore sections', 52], ['Segments', 104], ['Words', 168]]) ctx.fillText(text, 12, y);
  }
}
