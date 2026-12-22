export class Timeline {
  #scroll; #canvas; #spacer; #context; #onSelect; #onCreate; #onChange; #onSeek; #onEdit; #mode; #owners = new Map(); #segments = new Map(); #wordSegments = new Map();
  #data = { segments: [], ignoreSections: [], duration: 1 }; #scale = 65; #time = 0; #selected = null; #drag = null; #hits = []; #disabled = false; #hover = null;
  #palette = ['#cfe8ff', '#d9eff0', '#e8e0ff', '#ffe8bd', '#ffdfdf', '#dcecc7', '#d9e2ff', '#f4dded'];
  #dubTool = 'trim'; #snap = true;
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
      if (this.#mode === 'review') { if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); this.#onSeek(this.#time + (event.key === 'ArrowRight' ? 1 : -1)); } return; }
      if (event.key === 'Delete' && this.#selected && (this.#mode === 'dub' ? this.#selected.kind === 'Dub' : this.#mode !== 'edit' || this.#selected.kind === 'Edit')) { event.preventDefault(); this.#onChange(this.#mode === 'dub' ? { type: 'delete', editId: this.#selected.editId, blockId: this.#selected.id } : { type: `delete${this.#selected.kind}`, id: this.#selected.id }); }
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); this.#onSeek(this.#time + (event.key === 'ArrowRight' ? .1 : -.1)); }
    });
  }
  static fromObject({ scroll, canvas, spacer, ...callbacks }) { return new Timeline(scroll, canvas, spacer, callbacks); }
  setData(data) { this.#data = data; this.#owners = new Map((data.edits ?? []).flatMap(edit => edit.wordIds.map(id => [id, edit.id]))); this.#segments = new Map(data.segments.map(segment => [segment.id, segment])); this.#wordSegments = new Map(data.segments.flatMap(segment => segment.words.map(word => [word.id, segment]))); this.#spacer.style.width = `${Math.max(this.#scroll.clientWidth, ((data.range?.end ?? data.duration) - (data.range?.start ?? 0)) * this.#scale + 125)}px`; this.draw(); }
  setDubTools(tool, snap) { this.#dubTool = tool; this.#snap = snap; }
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
    const relative = time - (this.#data.range?.start ?? 0), x = relative * this.#scale - this.#scroll.scrollLeft;
    if (follow && (x > this.#scroll.clientWidth - 170 || x < 0)) this.#scroll.scrollLeft = Math.max(0, relative * this.#scale - 80);
    this.draw();
  }
  zoom(factor) {
    this.#scale = Math.max(.05, Math.min(800, this.#scale * factor));
    this.setData(this.#data); this.#scroll.scrollLeft = Math.max(0, (this.#time - (this.#data.range?.start ?? 0)) * this.#scale - this.#scroll.clientWidth / 3); this.draw();
  }
  fit() { this.#scale = Math.max(.05, (this.#scroll.clientWidth - 145) / ((this.#data.range?.end ?? this.#data.duration) - (this.#data.range?.start ?? 0))); this.setData(this.#data); this.#scroll.scrollLeft = 0; this.draw(); }
  #point(event) { const rect = this.#canvas.getBoundingClientRect(); return { x: event.clientX - rect.left, y: event.clientY - rect.top }; }
  #timeAt(x) { const origin = this.#data.range?.start ?? 0; return Math.round(Math.max(origin, Math.min(this.#data.range?.end ?? this.#data.duration, origin + (x - 120 + this.#scroll.scrollLeft) / this.#scale)) * 1000) / 1000; }
  #hit(x, y) { return this.#hits.findLast(hit => x >= hit.x && x <= hit.x + hit.width && y >= hit.y && y <= hit.y + hit.height); }
  #down(event) {
    if (this.#disabled || event.button !== 0) return;
    const point = this.#point(event); if (point.x < 120) return;
    this.#canvas.focus(); this.#canvas.setPointerCapture(event.pointerId);
    const hit = this.#hit(point.x, point.y), time = this.#timeAt(point.x);
    if (this.#mode === 'review') { this.#onSeek(time); return; }
    if (this.#mode === 'dub') {
      if (hit?.kind === 'Generate' || hit?.kind === 'Reference') { this.#onEdit({ kind: hit.kind, editId: hit.item.id }); return; }
      if (hit && ['Dub', 'FadeIn', 'FadeOut'].includes(hit.kind)) {
        this.#selected = { kind: 'Dub', id: hit.item.id, editId: hit.item.editId }; this.#onSelect(this.#selected);
        if (this.#dubTool === 'cut' && hit.kind === 'Dub') this.#onChange({ type: 'split', editId: hit.item.editId, blockId: hit.item.id, time });
        else { const edge = Math.abs(point.x - hit.x) <= 7 ? 'start' : Math.abs(point.x - hit.x - hit.width) <= 7 ? 'end' : null; this.#drag = { hit, edge, startX: point.x, x: point.x, time, current: time, moved: false }; }
      } else if (hit?.kind === 'Edit') { this.#selected = { kind: 'Edit', id: hit.item.id, editId: hit.item.id }; this.#onSelect(this.#selected); }
      else if (point.y < 28) this.#onSeek(time);
      this.draw(); return;
    }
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
      this.#drag.x = point.x; this.#drag.current = this.#timeAt(point.x);
      if (this.#mode === 'dub' && this.#snap && this.#drag.edge) {
        const block = this.#drag.hit.item, take = this.#data.takes?.[block.editId];
        const boundaries = (take?.words ?? []).flatMap(word => [word.start, word.end]).map(time => block.start + (time - block.sourceStart) / block.speed);
        const nearest = boundaries.sort((a, b) => Math.abs(a - this.#drag.current) - Math.abs(b - this.#drag.current))[0];
        if (Math.abs(nearest - this.#drag.current) * this.#scale < 10) this.#drag.current = nearest;
      }
      this.#drag.moved ||= Math.abs(point.x - this.#drag.startX) > 4; this.draw();
    } else {
      const hit = this.#hit(point.x, point.y);
      if (this.#mode === 'dub') { this.#canvas.style.cursor = hit && ['Dub', 'FadeIn', 'FadeOut'].includes(hit.kind) ? this.#dubTool === 'cut' ? 'crosshair' : hit.kind !== 'Dub' || Math.min(Math.abs(point.x - hit.x), Math.abs(point.x - hit.x - hit.width)) < 7 ? 'ew-resize' : 'grab' : hit ? 'pointer' : 'default'; return; }
      if (this.#mode === 'edit') { this.#canvas.style.cursor = hit ? 'pointer' : 'default'; this.#canvas.title = hit?.kind === 'Pencil' ? 'Create replacement dialogue' : ''; return; }
      const hover = hit && ['Segment', 'GrowStart', 'GrowEnd'].includes(hit.kind) ? hit.item.id : null;
      if (hover !== this.#hover) { this.#hover = hover; this.draw(); }
      this.#canvas.style.cursor = hit ? (Math.min(Math.abs(point.x - hit.x), Math.abs(point.x - hit.x - hit.width)) < 7 ? 'ew-resize' : 'pointer') : 'crosshair';
    }
  }
  #up() {
    const drag = this.#drag; this.#drag = null; this.draw(); if (!drag) return;
    if (this.#mode === 'dub') {
      if (!drag.moved) return;
      const block = drag.hit.item, change = { type: 'block', editId: block.editId, blockId: block.id }, duration = block.end - block.start;
      if (drag.hit.kind === 'FadeIn') change.fadeIn = Math.max(0, Math.min(duration - block.fadeOut, drag.current - block.start));
      else if (drag.hit.kind === 'FadeOut') change.fadeOut = Math.max(0, Math.min(duration - block.fadeIn, block.end - drag.current));
      else if (!drag.edge) change.start = block.start + drag.current - drag.time;
      else if (this.#dubTool === 'scale') { const start = drag.edge === 'start' ? drag.current : block.start, end = drag.edge === 'end' ? drag.current : block.end; change.start = start; change.speed = (block.sourceEnd - block.sourceStart) / (end - start); }
      else if (drag.edge === 'start') { change.start = drag.current; change.sourceStart = block.sourceStart + (drag.current - block.start) * block.speed; }
      else change.sourceEnd = block.sourceEnd + (drag.current - block.end) * block.speed;
      this.#onChange(change); return;
    }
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
    if (this.#mode === 'review') { this.#drawReview(); return; }
    if (this.#mode === 'dub') { this.#drawDub(); return; }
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
  #drawReview() {
    const width = this.#scroll.clientWidth; if (!width) return;
    const ctx = this.#context, ratio = devicePixelRatio || 1; this.#canvas.width = width * ratio; this.#canvas.height = 100 * ratio; this.#canvas.style.width = `${width}px`; this.#canvas.style.height = '100px'; ctx.scale(ratio, ratio); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, 100);
    const x = time => 120 + time * this.#scale - this.#scroll.scrollLeft, step = [1, 5, 10, 30, 60, 300, 600, 1800].find(step => step * this.#scale > 65) ?? 3600;
    ctx.save(); ctx.beginPath(); ctx.rect(120, 0, width - 120, 100); ctx.clip();
    for (let time = Math.floor(this.#scroll.scrollLeft / this.#scale / step) * step; x(time) < width; time += step) { ctx.fillStyle = '#38566e'; ctx.font = '11px Segoe UI'; ctx.fillText(`${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, '0')}`, x(time) + 3, 18); ctx.fillStyle = '#e0eaf3'; ctx.fillRect(x(time), 25, 1, 70); }
    for (const block of this.#data.blocks ?? []) { ctx.fillStyle = '#72b5e9'; ctx.fillRect(x(block.start), 36, Math.max(3, (block.end - block.start) * this.#scale), 40); }
    ctx.fillStyle = '#b94522'; ctx.fillRect(x(this.#time), 22, 2, 72); ctx.restore(); ctx.fillStyle = '#f1f7fc'; ctx.fillRect(0, 0, 120, 100); ctx.fillStyle = '#38566e'; ctx.font = '600 11px Segoe UI'; ctx.fillText('MOVIE TIME', 12, 18); ctx.fillText('Active dubs', 12, 60);
  }
  #drawDub() {
    const width = this.#scroll.clientWidth; if (!width) return;
    const ratio = devicePixelRatio || 1, height = 278, ctx = this.#context;
    this.#canvas.width = width * ratio; this.#canvas.height = height * ratio; this.#canvas.style.width = `${width}px`; this.#canvas.style.height = `${height}px`;
    ctx.scale(ratio, ratio); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height); this.#hits = [];
    const range = this.#data.range ?? { start: 0, end: this.#data.duration }, left = this.#scroll.scrollLeft;
    const x = time => 120 + (time - range.start) * this.#scale - left;
    ctx.save(); ctx.beginPath(); ctx.rect(120, 0, width - 120, height); ctx.clip();
    const step = [.1, .25, .5, 1, 2, 5, 10, 30, 60, 120, 300].find(value => value * this.#scale >= 65) ?? 600;
    for (let time = Math.floor((range.start + left / this.#scale) / step) * step; x(time) <= width; time += step) {
      ctx.strokeStyle = '#e0eaf3'; ctx.beginPath(); ctx.moveTo(x(time), 24); ctx.lineTo(x(time), height); ctx.stroke(); ctx.fillStyle = '#38566e'; ctx.font = '11px Segoe UI'; ctx.fillText(`${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, '0')}`, x(time) + 3, 17);
    }
    const block = (kind, item, y, h, color, text) => {
      const start = x(item.start), w = Math.max(2, (item.end - item.start) * this.#scale);
      if (start + w < 120 || start > width) return;
      ctx.fillStyle = color; ctx.fillRect(start, y, w, h); ctx.strokeStyle = this.#selected?.id === item.id ? '#1263ad' : '#9ab2c5'; ctx.lineWidth = this.#selected?.id === item.id ? 2 : 1; ctx.strokeRect(start + .5, y + .5, Math.max(0, w - 1), h - 1);
      ctx.save(); ctx.beginPath(); ctx.rect(start + 3, y + 1, Math.max(0, w - 6), h - 2); ctx.clip(); ctx.fillStyle = '#38566e'; ctx.font = '12px Segoe UI'; ctx.fillText(text, start + 5, y + h / 2 + 4); ctx.restore();
      this.#hits.push({ kind, item, x: start, y, width: w, height: h }); return { start, w };
    };
    for (const segment of this.#data.segments) {
      if (segment.end < range.start + left / this.#scale || segment.start > range.start + (left + width) / this.#scale) continue;
      const color = this.#palette[[...segment.id].reduce((sum, c) => sum + c.charCodeAt(0), 0) % this.#palette.length];
      block('Segment', segment, 166, 33, '#edf2f6', segment.text || 'Empty segment');
      for (const word of segment.words) block('Word', word, 220, 31, '#f0f4f7', word.word);
      for (const edit of (this.#data.edits ?? []).filter(edit => edit.segmentId === segment.id)) {
        const geometry = block('Edit', edit, 116, 32, edit.enabled ? color : '#e3e8ed', `${edit.enabled ? '' : 'Off · '}${edit.replacement}`);
        if (geometry && geometry.w > 42) for (const [kind, label, offset] of [['Reference', '✎', 39], ['Generate', '↻', 19]]) {
          const position = geometry.start + geometry.w - offset; ctx.fillStyle = '#1263ad'; ctx.fillRect(position - 1, 117, 19, 30); ctx.fillStyle = '#fff'; ctx.font = '16px Segoe UI'; ctx.fillText(label, position + 1, 138);
          this.#hits.push({ kind, item: edit, x: position - 1, y: 117, width: 19, height: 30 });
        }
      }
    }
    for (const item of this.#data.blocks ?? []) {
      const geometry = block('Dub', item, 32, 68, item.enabled === false ? '#e3e8ed' : '#cee8ff', ''); if (!geometry) continue;
      const { start, w } = geometry, take = this.#data.takes?.[item.editId];
      ctx.save(); ctx.beginPath(); ctx.rect(start + 2, 33, Math.max(0, w - 4), 66); ctx.clip();
      ctx.strokeStyle = '#447fae'; ctx.lineWidth = 1;
      const peaks = take?.waveform ?? [];
      for (let pixel = Math.max(0, Math.floor(120 - start)); pixel < Math.min(w, width - start); pixel += 2) {
        const sourceTime = item.sourceStart + pixel / this.#scale * item.speed, index = Math.floor(sourceTime / take.duration * peaks.length), peak = peaks[index] ?? 0;
        ctx.beginPath(); ctx.moveTo(start + pixel, 68 - peak * 18); ctx.lineTo(start + pixel, 68 + peak * 18); ctx.stroke();
      }
      ctx.fillStyle = '#173650'; ctx.font = '600 11px Segoe UI'; ctx.fillText(`◷ ${Number(item.speed.toFixed(3))}x`, start + 5, 46);
      for (const word of take?.words ?? []) { const position = start + (word.start - item.sourceStart) / item.speed * this.#scale; if (word.end > item.sourceStart && word.start < item.sourceEnd) { ctx.font = '10px Segoe UI'; ctx.fillText(word.word, Math.max(start + 3, position), 94); } }
      ctx.strokeStyle = '#1263ad'; ctx.beginPath(); ctx.moveTo(start, 99); ctx.lineTo(x(item.start + item.fadeIn), 35); ctx.lineTo(x(item.end - item.fadeOut), 35); ctx.lineTo(start + w, 99); ctx.stroke(); ctx.restore();
      for (const [kind, position] of [['FadeIn', x(item.start + item.fadeIn)], ['FadeOut', x(item.end - item.fadeOut)]]) {
        ctx.fillStyle = '#1263ad'; ctx.beginPath(); ctx.arc(position, 36, 5, 0, Math.PI * 2); ctx.fill(); this.#hits.push({ kind, item, x: position - 7, y: 29, width: 14, height: 14 });
      }
    }
    if (this.#drag?.moved) { ctx.strokeStyle = '#1263ad'; ctx.setLineDash([5, 3]); ctx.strokeRect(x(this.#drag.current), 32, 2, 68); ctx.setLineDash([]); }
    ctx.strokeStyle = '#b94522'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x(this.#time), 25); ctx.lineTo(x(this.#time), height); ctx.stroke();
    for (const edge of [range.start, range.end]) { ctx.strokeStyle = '#597991'; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(x(edge), 24); ctx.lineTo(x(edge), height); ctx.stroke(); ctx.setLineDash([]); }
    ctx.restore(); ctx.fillStyle = '#f1f7fc'; ctx.fillRect(0, 0, 120, height); ctx.fillStyle = '#38566e'; ctx.font = '600 11px Segoe UI';
    for (const [text, y] of [['MOVIE TIME', 17], ['Dubs', 69], ['Edits', 137], ['Segments', 188], ['Words', 241]]) ctx.fillText(text, 12, y);
  }
}
