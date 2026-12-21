import { Timeline } from './Timeline.js';
import { PlaybackController } from './PlaybackController.js';
import { Utils } from './Utils.js';

export class EditView {
  #root; #request; #timeline; #playback; #state; #work; #selection = null; #connected = false; #planning = false; #saving = false;
  #queue = Promise.resolve(); #pending = null; #textDraft = null; #timer; #poll; #generation = 0;
  constructor(root, request) {
    this.#root = root; this.#request = request; this.#build();
    this.#timeline = Timeline.fromObject({ mode: 'edit', scroll: this.#el('edit-timeline-scroll'), canvas: this.#el('edit-timeline-canvas'), spacer: this.#el('edit-timeline-spacer'),
      onSelect: selection => { void this.#select(selection); }, onEdit: selection => { void this.#create(selection); },
      onChange: change => { if (change.type === 'deleteEdit') void this.change({ type: 'delete', id: change.id }); }, onSeek: time => { void this.#playback.seek(time); } });
    this.#playback = PlaybackController.fromObject({ video: this.#el('edit-video'), request,
      onTime: (time, playing) => { this.#timeline.setTime(time, playing); this.#el('edit-position').textContent = Utils.movieTime(time); this.#el('edit-play-preview').textContent = playing ? 'Pause' : 'Play'; },
      onStatus: (message, error = false) => { this.#el('edit-preview-status').textContent = message; this.#el('edit-preview-status').classList.toggle('error-text', error); } });
    Utils.bindPlaybackControls(root, this.#playback, 'edit-');
    this.#el('edit-zoom-in').addEventListener('click', () => this.#timeline.zoom(1.5));
    this.#el('edit-zoom-out').addEventListener('click', () => this.#timeline.zoom(1 / 1.5));
    this.#el('edit-zoom-fit').addEventListener('click', () => this.#timeline.fit());
    this.#el('edit-find-playhead').addEventListener('click', () => this.#timeline.setTime(this.#playback.time, true));
    this.#el('edit-reload').addEventListener('click', () => { void this.reload(true); });
    this.#el('edit-run-ai').addEventListener('click', () => { void this.#runPlan(); });
    window.addEventListener('beforeunload', event => { if (this.#textDraft || this.#saving) { event.preventDefault(); event.returnValue = ''; } });
  }
  static fromObject({ root, request }) { return new EditView(root, request); }
  #el(id) { return this.#root.querySelector(`#${id}`); }
  #build() {
    this.#root.innerHTML = `
      <section class="page-heading"><div><p id="edit-title" class="eyebrow">REPLACEMENT DIALOGUE</p><h1>Edit dialogue</h1><p class="subtitle">Choose the words your family will hear.</p></div><span id="edit-save" class="save-status" role="status">Loading…</span></section>
      <p id="edit-notice" class="notice" role="status" hidden></p>
      <div class="transcript-workspace"><div class="transcript-top">
        <section class="transcript-options title-panel" aria-label="Dialogue editing tools"><div class="transcript-toolbar"><button id="edit-run-ai" class="primary edit-control">Run automatic editing</button><button id="edit-reload" class="quiet edit-control">Reload</button></div>
          <fieldset class="edit-filters"><legend>Enabled categories</legend><div id="edit-filters"></div><p class="help">Categories control automatic detection and which saved edits apply. Turning one off keeps its edits and dubs.</p></fieldset>
          <div id="edit-inspector" class="transcript-inspector"></div>
        </section>
        <section class="preview-panel title-panel" aria-label="Original movie preview"><video id="edit-video" playsinline preload="metadata" aria-label="Original video preview"></video>
          <div class="preview-controls"><button id="edit-back-preview" class="quiet edit-control" aria-label="Back five seconds">−5s</button><button id="edit-play-preview" class="primary edit-control">Play</button><button id="edit-forward-preview" class="quiet edit-control" aria-label="Forward five seconds">+5s</button><output id="edit-position">00:00.000</output><span id="edit-duration" class="help"></span></div>
          <form id="edit-seek-form" class="seek-form"><label for="edit-seek-seconds">Movie position (seconds)</label><input id="edit-seek-seconds" type="number" min="0" step=".01" value="0"><button type="submit" class="quiet edit-control">Go</button></form>
          <p id="edit-preview-status" class="help" role="status">Preparing original preview…</p><p class="help">This preview plays original audio. Replacement audio is created in Dub.</p>
        </section>
      </div>
      <section class="timeline-panel title-panel" aria-label="Edit timeline"><div class="timeline-toolbar"><h2>Timeline</h2><span id="edit-count" class="help"></span><div><button id="edit-zoom-out" class="quiet edit-control" aria-label="Zoom out">−</button><button id="edit-zoom-in" class="quiet edit-control" aria-label="Zoom in">+</button><button id="edit-zoom-fit" class="quiet edit-control">Fit movie</button><button id="edit-find-playhead" class="quiet edit-control">Find playhead</button></div></div><div id="edit-timeline-scroll" class="timeline-scroll"><canvas id="edit-timeline-canvas" class="timeline-canvas" tabindex="0" aria-label="Edit timeline. Original tracks are read-only. Select consecutive words with Shift-click, then Create edit. Pencils create word or segment replacements."></canvas><div id="edit-timeline-spacer" class="timeline-spacer"></div></div><p class="timeline-hint help">Click a pencil to create an edit · Shift-click to select a phrase within one segment · Select an edit to change its wording · Original timing stays fixed</p></section>
      <div id="edit-overlay" class="transcription-overlay" hidden><div class="transcription-progress" role="status"><span class="progress-spinner" aria-hidden="true"></span><h2>Finding clean dialogue</h2><p id="edit-progress">Starting…</p><p class="help">Existing edits are kept. You remain responsible for checking the result.</p></div></div></div>
      <div class="edit-bottom-grid"><section class="title-panel edit-list-panel" aria-labelledby="edit-list-heading"><h2 id="edit-list-heading">Saved edits</h2><div id="edit-list"></div></section><section class="title-panel edit-list-panel" aria-labelledby="edit-warning-heading"><h2 id="edit-warning-heading">Warnings</h2><div id="edit-warnings"></div></section></div>`;
  }
  async open(work) {
    if (!await this.beforeLeave()) return;
    const generation = ++this.#generation; this.#work = work; this.#state = null; this.#selection = null; this.#planning = false;
    clearTimeout(this.#poll); this.#playback.close(); this.#controls(); this.#el('edit-save').textContent = 'Loading…';
    try {
      const state = await this.#request('edits.get', { work });
      if (generation !== this.#generation) return;
      this.#accept(state); this.#el('edit-title').textContent = state.title.name;
      this.#el('edit-duration').textContent = `/ ${Utils.movieTime(state.transcript.duration)}`;
      this.#el('edit-seek-seconds').max = String(state.transcript.duration);
      void this.#playback.open(work, state.transcript.duration);
    } catch (error) { this.#notice(error.message, true); this.#el('edit-save').textContent = 'Could not load'; }
  }
  setConnected(connected) { this.#connected = connected; this.#controls(); if (!connected) { this.#playback.pause(); if (this.#work) this.#notice('Disconnected. Reload after reconnecting before retrying an uncertain change.', true); } }
  async reconnect() { if (this.#work) await this.reload(); }
  hide() { this.#playback.pause(); }
  async beforeLeave() {
    clearTimeout(this.#timer);
    if (this.#pending) { const change = this.#pending; this.#pending = null; await this.change(change); }
    await this.#queue;
    return !this.#textDraft && this.#el('edit-save').textContent !== 'Not saved';
  }
  async reload(discard = false) {
    if (!this.#work) return;
    if (discard && (this.#textDraft || this.#el('edit-save').textContent === 'Not saved')) {
      if (!window.confirm('Reload saved edits and discard unsaved field values?')) return;
      clearTimeout(this.#timer); this.#pending = null; this.#textDraft = null;
    } else if (!await this.beforeLeave()) return;
    try { this.#accept(await this.#request('edits.get', { work: this.#work })); } catch (error) { this.#notice(error.message, true); }
  }
  #notice(message, error = false) { Utils.notice(this.#el('edit-notice'), message, error); }
  #controls() {
    const disabled = !this.#connected || !this.#state || this.#planning;
    this.#root.querySelectorAll('.edit-control, #edit-inspector textarea, #edit-inspector button, #edit-inspector input, #edit-filters input, #edit-seek-seconds, #edit-list button, #edit-warnings button').forEach(element => { element.disabled = disabled || element.dataset.unavailable === 'true'; });
    this.#timeline?.setDisabled(disabled); this.#el('edit-overlay').hidden = !this.#planning;
    this.#root.setAttribute('aria-busy', String(this.#planning));
  }
  #accept(state) {
    this.#state = state; this.#planning = state.active;
    this.#timeline.setData({ ...state.transcript, edits: state.edits.edits }); this.#timeline.select(this.#selection);
    this.#el('edit-save').textContent = this.#textDraft ? 'Unsaved changes' : this.#planning ? 'Processing…' : 'All changes saved';
    this.#el('edit-notice').hidden = true;
    const filters = this.#el('edit-filters'); filters.replaceChildren();
    for (const category of state.categories) {
      const label = document.createElement('label'), input = document.createElement('input'); input.type = 'checkbox'; input.value = category.id;
      input.checked = state.edits.enabledCategories.includes(category.id); input.setAttribute('aria-label', `Enable ${category.name}`);
      input.addEventListener('change', () => { void this.change({ type: 'setCategories', enabledCategories: [...filters.querySelectorAll('input:checked')].map(input => input.value) }); });
      label.append(input, document.createTextNode(category.name)); filters.append(label);
    }
    this.#el('edit-count').textContent = `${state.edits.edits.length} edits · ${state.edits.edits.filter(edit => edit.enabled).length} enabled`;
    this.#inspector(); this.#lists(); this.#controls();
    if (state.lastError) this.#notice(state.lastError, true);
    clearTimeout(this.#poll); if (state.active) this.#poll = setTimeout(() => { void this.reload(); }, 2500);
  }
  change(change) {
    if (change.type === 'delete' && this.#pending?.id === change.id) { clearTimeout(this.#timer); this.#pending = null; }
    const work = this.#work;
    this.#queue = this.#queue.then(async () => {
      if (!this.#state || work !== this.#work || !this.#connected || this.#planning) return;
      this.#saving = true; this.#el('edit-save').textContent = 'Saving…';
      try {
        const payload = { work, revision: this.#state.edits.revision, transcriptRevision: this.#state.transcript.revision, change };
        let result;
        try { result = await this.#request('edits.change', payload); }
        catch (error) {
          if (error.code !== 'DEPENDENCIES_EXIST') throw error;
          if (!window.confirm(error.message)) { this.#textDraft = null; this.#el('edit-save').textContent = 'Change canceled'; this.#inspector(); return; }
          result = await this.#request('edits.change', { ...payload, confirmClear: true });
        }
        if (change.type === 'update' && this.#textDraft?.id === change.id && this.#textDraft.value === change.replacement) this.#textDraft = null;
        if (change.type === 'delete' && this.#textDraft?.id === change.id) this.#textDraft = null;
        if (result.createdEditId) this.#selection = { kind: 'Edit', id: result.createdEditId };
        this.#accept(result);
      } catch (error) {
        this.#notice(error.message, true);
        this.#el('edit-save').textContent = change.type === 'update' && this.#textDraft ? 'Not saved' : 'Change canceled';
      } finally { this.#saving = false; this.#controls(); }
    }); return this.#queue;
  }
  async #select(selection) {
    if (!await this.beforeLeave()) { this.#timeline.select(this.#selection); return; }
    this.#selection = selection; this.#timeline.select(selection); this.#inspector();
  }
  async #create(selection) {
    if (!await this.beforeLeave() || !selection) return;
    await this.change({ type: 'add', segmentId: selection.segmentId, scope: selection.kind === 'SourceSegment' ? 'segment' : 'words', ...(selection.wordIds ? { wordIds: selection.wordIds } : {}) });
  }
  #button(container, text, callback, unavailable = false, primary = false) {
    const button = document.createElement('button'); button.type = 'button'; button.className = primary ? 'primary' : 'quiet'; button.textContent = text;
    button.dataset.unavailable = String(unavailable); button.disabled = unavailable; button.addEventListener('click', callback); container.append(button); return button;
  }
  #paragraph(container, text, className = 'help') { const p = document.createElement('p'); p.className = className; p.textContent = text; container.append(p); }
  #inspector() {
    const container = this.#el('edit-inspector'), focused = document.activeElement, focusedId = focused?.id, cursor = focused?.selectionStart;
    container.replaceChildren();
    const heading = document.createElement('h2'); container.append(heading);
    const selected = this.#selection, edits = this.#state?.edits.edits ?? [], segments = this.#state?.transcript.segments ?? [];
    const edit = selected?.kind === 'Edit' ? edits.find(edit => edit.id === selected.id) : null;
    if (selected?.kind === 'Edit' && !edit) { this.#selection = null; this.#timeline.select(null); this.#inspector(); return; }
    const segmentId = edit?.segmentId ?? selected?.segmentId;
    const segment = segments.find(segment => segment.id === segmentId);
    if (!selected || !segment) {
      heading.textContent = 'Choose original dialogue';
      this.#paragraph(container, segments.some(segment => segment.words.length) ? 'Click a pencil, or select a word and Shift-click another word in the same segment. Source text and timing stay fixed here.' : 'Create or transcribe some words in Transcript first.');
      const first = segments.find(segment => segment.words.length);
      if (first) this.#button(container, 'Select first segment', () => { void this.#select({ kind: 'SourceSegment', segmentId: first.id }); });
      this.#controls(); return;
    }
    if (selected.kind === 'Edit' && !edit) { this.#selection = null; this.#inspector(); return; }
    heading.textContent = edit ? 'Replacement dialogue' : 'Selected original dialogue';
    if (edit) {
      this.#paragraph(container, `${Utils.movieTime(edit.start)}–${Utils.movieTime(edit.end)} · ${edit.enabled ? 'Enabled' : 'Disabled by categories'}`);
      this.#paragraph(container, `Original: ${edit.original}`, 'edit-original');
      const label = document.createElement('label'), textarea = document.createElement('textarea'); textarea.id = 'edit-replacement'; label.htmlFor = textarea.id; label.textContent = 'Replacement text';
      textarea.value = this.#textDraft?.id === edit.id ? this.#textDraft.value : edit.replacement;
      textarea.addEventListener('input', () => {
        clearTimeout(this.#timer); this.#textDraft = { id: edit.id, value: textarea.value }; this.#pending = null;
        if (!textarea.value.trim()) { this.#el('edit-save').textContent = 'Not saved'; this.#notice('Enter replacement dialogue. Empty text cannot mute the original.', true); return; }
        this.#pending = { type: 'update', id: edit.id, replacement: textarea.value }; this.#el('edit-save').textContent = 'Unsaved changes';
        this.#timer = setTimeout(() => { const change = this.#pending; this.#pending = null; if (change) void this.change(change); }, 650);
      });
      label.append(textarea); container.append(label);
      const categories = document.createElement('fieldset'), legend = document.createElement('legend'); categories.className = 'edit-filters'; legend.textContent = 'Edit categories'; categories.append(legend);
      for (const category of this.#state.categories) {
        const wrapper = document.createElement('label'), input = document.createElement('input'); input.type = 'checkbox'; input.value = category.id; input.checked = edit.categories.includes(category.id);
        input.setAttribute('aria-label', `Assign ${category.name}`);
        input.addEventListener('change', () => {
          const selected = [...categories.querySelectorAll('input:checked')].map(input => input.value);
          if (!selected.length) { input.checked = true; this.#notice('Keep at least one category assigned to this edit.', true); return; }
          void this.change({ type: 'update', id: edit.id, categories: selected });
        }); wrapper.append(input, document.createTextNode(category.name)); categories.append(wrapper);
      }
      container.append(categories);
      if (edit.reason) this.#paragraph(container, edit.reason);
      for (const warning of edit.warnings ?? []) this.#paragraph(container, this.#warningText(warning), 'detail-warning');
      this.#button(container, 'Delete edit', () => { void this.change({ type: 'delete', id: edit.id }); });
      this.#button(container, 'Play original span', () => { void this.#playback.seek(edit.start, true); });
    } else {
      const words = selected.kind === 'SourceSegment' ? segment.words : segment.words.filter(word => selected.wordIds.includes(word.id));
      this.#paragraph(container, words.map(word => word.word).join(' '), 'edit-original');
      const covered = new Set(edits.flatMap(edit => edit.wordIds)), unavailable = !words.length || words.some(word => covered.has(word.id));
      if (unavailable) this.#paragraph(container, 'This selection contains words already reserved by an edit. Delete that edit to choose a different span.');
      this.#button(container, 'Create edit', () => { void this.#create(selected); }, unavailable, true);
      if (words.length) this.#button(container, 'Play original span', () => { void this.#playback.seek(words[0].start, true); });
    }
    const context = document.createElement('div'); context.className = 'edit-source-words';
    this.#paragraph(container, 'Source words · Shift-click to select a phrase');
    for (const word of segment.words) {
      const owner = edits.find(edit => edit.wordIds.includes(word.id));
      const button = this.#button(context, word.word, event => this.#timeline.selectSourceWord(word.id, event.shiftKey));
      button.className = `source-word${owner ? ' covered' : ''}`; button.title = owner ? 'View the existing edit' : 'Select this source word';
      button.setAttribute('aria-label', `Select source word ${word.word}`);
      button.setAttribute('aria-pressed', String(selected.wordIds?.includes(word.id) ?? edit?.wordIds.includes(word.id) ?? false));
    }
    container.append(context);
    const index = segments.indexOf(segment);
    for (const [direction, target] of [['Previous segment', segments[index - 1]], ['Next segment', segments[index + 1]]]) if (target) this.#button(container, direction, () => {
      void this.#select({ kind: 'SourceSegment', segmentId: target.id }); this.#timeline.setTime(target.start, true); void this.#playback.seek(target.start);
    });
    this.#controls();
    if (focusedId === 'edit-replacement' && this.#el('edit-replacement')) { const input = this.#el('edit-replacement'); input.focus(); if (cursor !== null) input.setSelectionRange(cursor, cursor); }
  }
  #warningText(code) {
    return ({ REPLACEMENT_UNCHANGED: 'Replacement wording is still the same as the original.', REPLACEMENT_STILL_MATCHES_FILTER: 'Replacement wording still matches an enabled language filter.', PHRASE_SUGGESTION_ONLY: 'This is a phrase-table suggestion; check it in context.', IMPORTED_SOURCE_WARNING: 'This imported edit had a source warning. Check its wording and timing.' })[code] ?? String(code).replaceAll('_', ' ').toLowerCase();
  }
  #lists() {
    const list = this.#el('edit-list'); list.replaceChildren();
    if (!this.#state.edits.edits.length) this.#paragraph(list, 'No edits yet. Choose original dialogue to create one.');
    for (const edit of this.#state.edits.edits) {
      const button = this.#button(list, `${Utils.movieTime(edit.start)} · ${edit.replacement}${edit.enabled ? '' : ' · Off'}`, () => { void this.#select({ kind: 'Edit', id: edit.id }); this.#timeline.setTime(edit.start, true); });
      button.classList.add('saved-edit-row');
    }
    const warnings = this.#el('edit-warnings'); warnings.replaceChildren();
    for (const warning of this.#state.edits.planningWarnings) {
      this.#paragraph(warnings, `${warning.original ? `${warning.original}: ` : ''}${warning.reason}`, 'detail-warning');
      if (warning.segmentId) this.#button(warnings, 'Show source', () => { void this.#select({ kind: 'SourceSegment', segmentId: warning.segmentId }); });
    }
    for (const edit of this.#state.edits.edits) for (const warning of edit.warnings ?? []) this.#paragraph(warnings, `${edit.original}: ${this.#warningText(warning)}`, 'detail-warning');
    if (!warnings.children.length) this.#paragraph(warnings, 'No unresolved warnings.');
  }
  async #runPlan() {
    if (!this.#state || !await this.beforeLeave()) return;
    this.#planning = true; this.#controls(); this.#playback.pause(); this.#el('edit-save').textContent = 'Processing…';
    try {
      const result = await this.#request('edits.plan', { work: this.#work, revision: this.#state.edits.revision, transcriptRevision: this.#state.transcript.revision }, {
        timeoutMs: 0, onProgress: event => { this.#el('edit-progress').textContent = event.phase.replaceAll('_', ' ') + (event.total ? ` · ${event.done}/${event.total} ${event.unit}` : ''); },
      }); this.#accept(result); this.#notice('Automatic editing finished. Check the replacements and any warnings.');
    } catch (error) { this.#notice(error.message, true); this.#el('edit-save').textContent = 'Automatic editing failed'; }
    finally { this.#planning = false; this.#controls(); }
  }
}
