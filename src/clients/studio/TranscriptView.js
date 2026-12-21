import { Timeline } from './Timeline.js';
import { PlaybackController } from './PlaybackController.js';

export class TranscriptView {
  #root; #request; #timeline; #playback; #state; #work; #selection; #connected = false; #transcribing = false;
  #queue = Promise.resolve(); #timer; #draftChange; #poll; #generation = 0; #saving = false;
  constructor(root, request) {
    this.#root = root; this.#request = request; this.#build();
    this.#timeline = Timeline.fromObject({ scroll: this.#el('timeline-scroll'), canvas: this.#el('timeline-canvas'), spacer: this.#el('timeline-spacer'),
      onSelect: selection => { void this.#select(selection); }, onCreate: (...args) => this.#create(...args),
      onChange: change => { void this.change(change, true); }, onSeek: time => { void this.#playback.seek(time); } });
    this.#playback = PlaybackController.fromObject({ video: this.#el('transcript-video'), request,
      onTime: (time, playing) => { this.#timeline.setTime(time, playing); this.#el('movie-position').textContent = this.#format(time); this.#el('play-preview').textContent = playing ? 'Pause' : 'Play'; },
      onStatus: (message, error = false) => { this.#el('preview-status').textContent = message; this.#el('preview-status').classList.toggle('error-text', error); } });
    this.#el('play-preview').addEventListener('click', () => { void this.#playback.toggle(); });
    this.#el('back-preview').addEventListener('click', () => { void this.#playback.seek(this.#playback.time - 5); });
    this.#el('forward-preview').addEventListener('click', () => { void this.#playback.seek(this.#playback.time + 5); });
    this.#el('seek-form').addEventListener('submit', event => { event.preventDefault(); void this.#playback.seek(Number(this.#el('seek-seconds').value)); });
    this.#el('zoom-in').addEventListener('click', () => this.#timeline.zoom(1.5));
    this.#el('zoom-out').addEventListener('click', () => this.#timeline.zoom(1 / 1.5));
    this.#el('zoom-fit').addEventListener('click', () => this.#timeline.fit());
    this.#el('follow-playhead').addEventListener('click', () => this.#timeline.setTime(this.#playback.time, true));
    this.#el('new-word').addEventListener('click', () => this.#create('Word', this.#playback.time, Math.min(this.#state.transcript.duration, this.#playback.time + .25)));
    this.#el('new-segment').addEventListener('click', () => this.#create('Segment', this.#playback.time, Math.min(this.#state.transcript.duration, this.#playback.time + 2)));
    this.#el('new-ignore').addEventListener('click', () => this.#create('Ignore', this.#playback.time, Math.min(this.#state.transcript.duration, this.#playback.time + 2)));
    this.#el('transcribe').addEventListener('click', () => { void this.#transcribe(); });
    this.#el('restore-transcript').addEventListener('click', () => { void this.#restore(); });
    this.#el('reload-transcript').addEventListener('click', () => { void this.reload(); });
    window.addEventListener('beforeunload', event => {
      if (this.#draftChange || this.#saving || this.#el('transcript-save').textContent === 'Not saved') { event.preventDefault(); event.returnValue = ''; }
    });
  }
  static fromObject({ root, request }) { return new TranscriptView(root, request); }
  #el(id) { return this.#root.querySelector(`#${id}`); }
  #build() {
    this.#root.innerHTML = `
      <section class="page-heading"><div><p class="eyebrow" id="transcript-title">ORIGINAL MATERIAL</p><h1>Original Transcript</h1><p class="subtitle">Correct the words. Keep the original.</p></div><span id="transcript-save" class="save-status" role="status">Loading…</span></section>
      <p id="transcript-notice" class="notice" role="status" hidden></p>
      <div class="transcript-workspace">
        <div class="transcript-top">
          <section class="transcript-options title-panel" aria-label="Transcript tools"><div class="transcript-toolbar">
            <button id="transcribe" class="primary work-control">Transcribe</button><button id="restore-transcript" class="quiet work-control" hidden>Restore previous transcript</button><button id="reload-transcript" class="quiet work-control">Reload</button>
          </div><div class="transcript-toolbar"><button id="new-word" class="secondary work-control">Add word</button><button id="new-segment" class="secondary work-control">Add segment</button><button id="new-ignore" class="secondary work-control">Add ignore</button></div>
          <div id="transcript-inspector" class="transcript-inspector"><h2>Select a word or segment</h2><p class="help">Drag across the word track to add a word, or across the ignore track to skip material. Click a block to edit it.</p></div></section>
          <section class="preview-panel title-panel" aria-label="Original movie preview"><video id="transcript-video" playsinline preload="metadata" aria-label="Original video preview"></video>
            <div class="preview-controls"><button id="back-preview" class="quiet work-control" aria-label="Back five seconds">−5s</button><button id="play-preview" class="primary work-control">Play</button><button id="forward-preview" class="quiet work-control" aria-label="Forward five seconds">+5s</button><output id="movie-position">00:00.000</output><span id="movie-duration" class="help"></span></div>
            <form id="seek-form" class="seek-form"><label for="seek-seconds">Movie position (seconds)</label><input id="seek-seconds" type="number" min="0" step="0.01" value="0"><button type="submit" class="quiet work-control">Go</button></form><p id="preview-status" class="help" role="status">Preparing original preview…</p></section>
        </div>
        <section class="timeline-panel title-panel" aria-label="Transcript timeline"><div class="timeline-toolbar"><h2>Timeline</h2><span id="transcript-count" class="help"></span><div><button id="zoom-out" class="quiet work-control" aria-label="Zoom out">−</button><button id="zoom-in" class="quiet work-control" aria-label="Zoom in">+</button><button id="zoom-fit" class="quiet work-control">Fit movie</button><button id="follow-playhead" class="quiet work-control">Find playhead</button></div></div><div id="timeline-scroll" class="timeline-scroll"><canvas id="timeline-canvas" class="timeline-canvas" tabindex="0" aria-label="Transcript timeline. Click the ruler to seek. Drag on empty tracks to add items. Select a block and press Delete to remove it."></canvas><div id="timeline-spacer" class="timeline-spacer"></div></div><p class="timeline-hint help">Drag word edges to trim · Drag segment edges to regroup words · Drop a segment onto another to merge · Select a block and press Delete</p></section>
        <div id="transcription-overlay" class="transcription-overlay" hidden><div role="status" class="transcription-progress"><span class="progress-spinner" aria-hidden="true"></span><h2>Transcribing original dialogue</h2><p id="transcription-progress">Starting…</p><p class="help">This view is locked while transcription runs. Work continues if you leave the page.</p></div></div>
      </div>`;
  }
  async open(work) {
    if (!await this.beforeLeave()) return;
    const generation = ++this.#generation; clearTimeout(this.#poll); this.#work = work; this.#selection = null;
    this.#playback.close(); this.#state = null; this.#transcribing = false; this.#controls();
    this.#el('transcript-save').textContent = 'Loading…';
    try {
      const state = await this.#request('transcript.get', { work });
      if (generation !== this.#generation) return;
      this.#accept(state); this.#el('transcript-title').textContent = state.title.name;
      this.#el('movie-duration').textContent = `/ ${this.#format(state.transcript.duration)}`;
      this.#el('seek-seconds').max = String(state.transcript.duration);
      void this.#playback.open(work, state.transcript.duration);
    } catch (error) { this.#notice(error.message, true); this.#el('transcript-save').textContent = 'Could not load'; }
  }
  async reload() {
    if (!this.#work) return;
    if (this.#el('transcript-save').textContent === 'Not saved') {
      if (!window.confirm('Reload the saved transcript and discard the unsaved field values?')) return;
      clearTimeout(this.#timer); this.#draftChange = null;
    } else if (!await this.beforeLeave()) return;
    try { this.#accept(await this.#request('transcript.get', { work: this.#work })); } catch (error) { this.#notice(error.message, true); }
  }
  async beforeLeave() {
    clearTimeout(this.#timer);
    if (this.#draftChange) { const change = this.#draftChange; this.#draftChange = null; await this.change(change); }
    await this.#queue;
    return this.#el('transcript-save').textContent !== 'Not saved';
  }
  hide() { this.#playback.pause(); }
  setConnected(connected) {
    this.#connected = connected; this.#controls();
    if (!connected) { this.#playback.pause(); if (this.#work) this.#notice('Disconnected. Unsaved fields stay here. Reconnect, then reload before retrying uncertain changes.', true); }
  }
  async reconnect() { if (this.#work) await this.reload(); }
  #controls() {
    const disabled = !this.#connected || this.#transcribing || !this.#state;
    this.#root.querySelectorAll('.work-control, #transcript-inspector input, #transcript-inspector textarea, #transcript-inspector button').forEach(element => { element.disabled = disabled; });
    this.#el('seek-seconds').disabled = disabled;
    this.#timeline?.setDisabled(disabled); this.#el('transcription-overlay').hidden = !this.#transcribing;
    this.#root.setAttribute('aria-busy', String(this.#transcribing));
  }
  #accept(state) {
    this.#state = state; this.#transcribing = Boolean(state.active);
    this.#timeline.setData(state.transcript); this.#timeline.select(this.#selection);
    this.#el('transcribe').textContent = state.hasTranscript ? 'Re-transcribe' : 'Transcribe';
    this.#el('restore-transcript').hidden = !state.hasBackup;
    this.#el('transcript-count').textContent = `${state.transcript.segments.length} segments · ${state.transcript.segments.reduce((sum, segment) => sum + segment.words.length, 0)} words`;
    this.#el('transcript-save').textContent = state.active ? 'Processing…' : 'All changes saved'; this.#inspector(); this.#controls();
    this.#el('transcript-notice').hidden = true;
    if (state.warning) this.#notice(state.warning);
    if (state.lastError) this.#notice(state.lastError, true);
    clearTimeout(this.#poll);
    if (this.#transcribing) this.#poll = setTimeout(() => { void this.reload(); }, 2500);
  }
  #notice(message, error = false) {
    const element = this.#el('transcript-notice'); element.textContent = message; element.hidden = false;
    element.classList.toggle('error', error); element.setAttribute('role', error ? 'alert' : 'status');
  }
  #schedule(change, waitForBlur = false) {
    clearTimeout(this.#timer); this.#draftChange = change; this.#el('transcript-save').textContent = 'Unsaved changes';
    if (waitForBlur) return;
    this.#timer = setTimeout(() => { const pending = this.#draftChange; this.#draftChange = null; if (pending) void this.change(pending); }, 650);
  }
  change(change, revertOnError = false) {
    const work = this.#work;
    this.#queue = this.#queue.then(async () => {
      if (!this.#state || work !== this.#work) return;
      if (!this.#connected || this.#transcribing) { this.#el('transcript-save').textContent = 'Not saved'; return; }
      this.#el('transcript-save').textContent = 'Saving…';
      this.#saving = true;
      try {
        const payload = { work, revision: this.#state.transcript.revision, change };
        const result = await this.#withConfirmation('transcript.change', payload);
        if (!result) { this.#el('transcript-save').textContent = 'Change canceled'; this.#inspector(); return; }
        if (change.type === 'addWord') {
          const word = result.transcript.segments.flatMap(segment => segment.words).find(word => word.start === change.start && word.end === change.end && word.word === change.text);
          if (word) this.#selection = { kind: 'Word', id: word.id };
        } else if (change.type === 'addSegment' || change.type === 'addIgnore') {
          const items = change.type === 'addSegment' ? result.transcript.segments : result.transcript.ignoreSections;
          const item = items.find(item => item.start === change.start && item.end === change.end);
          if (item) this.#selection = { kind: change.type === 'addSegment' ? 'Segment' : 'Ignore', id: item.id };
        }
        this.#accept(result);
      } catch (error) {
        this.#notice(error.message, true); this.#el('transcript-save').textContent = 'Not saved';
        if (revertOnError && error.code !== 'REVISION_CONFLICT') { this.#el('transcript-save').textContent = 'Change canceled'; this.#inspector(); }
        if (error.code === 'REVISION_CONFLICT') this.#notice(`${error.message} Your latest field values are still visible.`, true);
      } finally { this.#saving = false; }
    });
    return this.#queue;
  }
  async #withConfirmation(operation, payload, options) {
    try { return await this.#request(operation, payload, options); }
    catch (error) {
      if (error.code !== 'DEPENDENCIES_EXIST') throw error;
      if (!window.confirm(error.message)) return null;
      return this.#request(operation, { ...payload, confirmClear: true }, options);
    }
  }
  async #select(selection) {
    if (!await this.beforeLeave()) { this.#timeline.select(this.#selection); return; }
    this.#selection = selection; this.#timeline.select(selection); this.#inspector();
  }
  #create(kind, start, end) {
    if (!this.#state || !this.#connected || this.#transcribing) return;
    if (kind === 'Word') { void this.#select({ kind: 'DraftWord', start, end }); }
    else void this.change({ type: kind === 'Ignore' ? 'addIgnore' : 'addSegment', start, end }, true);
  }
  #inspector() {
    const container = this.#el('transcript-inspector');
    const focused = document.activeElement, focusedId = focused?.id, cursor = focused?.selectionStart;
    container.replaceChildren();
    const heading = document.createElement('h2'), selection = this.#selection;
    container.append(heading);
    const note = text => { const p = document.createElement('p'); p.className = 'help'; p.textContent = text; container.append(p); };
    const field = (label, value, type, changed) => {
      const wrapper = document.createElement('label'), input = document.createElement(type === 'textarea' ? 'textarea' : 'input');
      input.id = `inspector-${label.toLowerCase().replace(/\W/g, '-')}`;
      wrapper.htmlFor = input.id; wrapper.textContent = label;
      if (type !== 'textarea') input.type = type;
      if (type === 'number') { input.min = '0'; input.max = String(this.#state.transcript.duration); input.step = '.001'; }
      input.value = String(value);
      input.addEventListener(type === 'number' ? 'change' : 'input', () => changed(type === 'number' ? Number(input.value) : input.value));
      if (type === 'textarea') input.addEventListener('blur', () => {
        if (this.#draftChange) { const change = this.#draftChange; this.#draftChange = null; void this.change(change); }
      });
      wrapper.append(input); container.append(wrapper); return input;
    };
    const action = (text, callback) => { const button = document.createElement('button'); button.type = 'button'; button.className = 'quiet'; button.textContent = text; button.addEventListener('click', callback); container.append(button); };
    if (!selection) { heading.textContent = 'Select a word or segment'; note('Click a block to edit it. Drag on an empty track to add a word, segment, or ignore section.'); this.#controls(); return; }
    let item, segment;
    if (selection.kind === 'Word') {
      segment = this.#state.transcript.segments.find(segment => segment.words.some(word => word.id === selection.id));
      item = segment?.words.find(word => word.id === selection.id);
    } else if (selection.kind === 'Segment') item = this.#state.transcript.segments.find(segment => segment.id === selection.id);
    else if (selection.kind === 'Ignore') item = this.#state.transcript.ignoreSections.find(section => section.id === selection.id);
    else item = selection;
    if (!item) { this.#selection = null; this.#inspector(); return; }
    heading.textContent = selection.kind === 'DraftWord' ? 'Add a word' : selection.kind === 'Ignore' ? 'Ignore section' : selection.kind;
    if (selection.kind === 'Word' || selection.kind === 'DraftWord') {
      let text = item.word ?? '', start = item.start, end = item.end;
      const save = () => {
        if (!text.trim() || /\s/.test(text)) { clearTimeout(this.#timer); this.#draftChange = null; this.#el('transcript-save').textContent = 'Not saved'; this.#notice('Enter one word. Add or remove separate word blocks yourself.', true); return; }
        this.#schedule(selection.kind === 'Word' ? { type: 'updateWord', id: item.id, text, start, end } : { type: 'addWord', text, start, end });
      };
      field('Word text', text, 'text', value => { text = value; save(); });
      field('Start seconds', start, 'number', value => { start = value; if (text) save(); });
      field('End seconds', end, 'number', value => { end = value; if (text) save(); });
      if (item.timingEstimated) note('Timing is estimated. Listen and adjust the word boundaries.');
      if (selection.kind === 'Word') action('Delete word', () => { void this.change({ type: 'deleteWord', id: item.id }); });
    } else {
      const timing = (edge, value) => { void this.change(selection.kind === 'Ignore' ? { type: 'updateIgnore', id: item.id, start: edge === 'start' ? value : item.start, end: edge === 'end' ? value : item.end } : { type: 'resizeSegment', id: item.id, edge, time: value }); };
      field('Start seconds', item.start, 'number', value => timing('start', value)); field('End seconds', item.end, 'number', value => timing('end', value));
      if (selection.kind === 'Segment') {
        if (!item.words.length) field('Words for empty segment', '', 'textarea', text => { if (text.trim()) this.#schedule({ type: 'fillSegment', id: item.id, text }, true); });
        else {
          note(item.text);
          action('Split at playhead', () => { void this.change({ type: 'splitSegment', id: item.id, time: this.#playback.time }); });
          const words = this.#state.transcript.segments.flatMap(segment => segment.words);
          const previous = words.filter(word => word.end <= item.start).at(-1), next = words.find(word => word.start >= item.end);
          if (previous) action('+ Previous word', () => { void this.change({ type: 'resizeSegment', id: item.id, edge: 'start', time: previous.start }); });
          if (next) action('+ Next word', () => { void this.change({ type: 'resizeSegment', id: item.id, edge: 'end', time: next.end }); });
        }
        action('Delete segment', () => { if (!item.words.length || window.confirm('Delete this segment and its words?')) void this.change({ type: 'deleteSegment', id: item.id }); });
      } else { note('Transcription skips this region. Its original audio and video remain untouched.'); action('Delete ignore section', () => { void this.change({ type: 'deleteIgnore', id: item.id }); }); }
    }
    action('Play from start', () => { void this.#playback.seek(item.start, true); }); this.#controls();
    if (focusedId && container.querySelector(`#${focusedId}`)) {
      const input = container.querySelector(`#${focusedId}`); input.focus(); if (input.type === 'text' && cursor !== null) input.setSelectionRange(cursor, cursor);
    } else if (selection.kind === 'DraftWord') container.querySelector('input')?.focus();
  }
  async #transcribe() {
    if (!await this.beforeLeave() || !this.#state) return;
    if (this.#state.hasTranscript && !window.confirm('Replace the current transcript? A previous transcript will be available to restore. Dependent edits and dubs will be cleared after confirmation.')) return;
    await this.#runProcessing('transcript.transcribe', { replace: this.#state.hasTranscript });
  }
  async #restore() {
    if (!await this.beforeLeave() || !window.confirm('Restore the previous transcript? This replaces the working transcript and may clear dependent edits and dubs.')) return;
    await this.#runProcessing('transcript.restore', {});
  }
  async #runProcessing(operation, extra) {
    this.#transcribing = true; this.#controls(); this.#playback.pause(); this.#el('transcript-save').textContent = 'Processing…';
    try {
      const result = await this.#withConfirmation(operation, { work: this.#work, revision: this.#state.transcript.revision, ...extra }, {
        timeoutMs: 0, onProgress: progress => { this.#el('transcription-progress').textContent = progress.phase.replaceAll('_', ' ') + (progress.total ? ` · ${progress.done}/${progress.total} ${progress.unit}` : ''); },
      });
      if (result) { this.#selection = null; this.#accept(result); this.#notice(operation === 'transcript.restore' ? 'Previous transcript restored.' : 'Transcription complete. Check the words and timing.'); }
      else this.#el('transcript-save').textContent = 'Change canceled';
    } catch (error) { this.#notice(error.message, true); this.#el('transcript-save').textContent = 'Processing failed'; }
    finally { this.#transcribing = false; this.#controls(); }
  }
  #format(time) { return `${String(Math.floor(time / 60)).padStart(2, '0')}:${(time % 60).toFixed(3).padStart(6, '0')}`; }
}
