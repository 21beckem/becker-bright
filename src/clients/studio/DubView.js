import { Timeline } from './Timeline.js';
import { PlaybackController } from './PlaybackController.js';
import { Utils } from './Utils.js';

export class DubView {
  #root; #request; #timeline; #playback; #state; #work; #editId; #blockId; #neighborhood = 0; #mode = 'new';
  #connected = false; #saving = false; #dirty = false; #queue = Promise.resolve(); #poll; #generation = 0; #referenceOpen = false; #referenceScrollEdit; #hidden = true;
  constructor(root, request) {
    this.#root = root; this.#request = request; this.#build();
    this.#timeline = Timeline.fromObject({ mode: 'dub', scroll: this.#el('dub-timeline-scroll'), canvas: this.#el('dub-timeline-canvas'), spacer: this.#el('dub-timeline-spacer'),
      onSelect: selection => { this.#playback.pause(); if (selection?.editId) this.#select(selection.editId, selection.kind === 'Dub' ? selection.id : null); },
      onEdit: selection => { this.#select(selection.editId); if (selection.kind === 'Generate') void this.#generate(); else this.#showReference(); },
      onChange: change => { void this.#mutate('dubs.change', { change }); }, onSeek: time => { void this.#playback.seek(time); } });
    this.#playback = PlaybackController.fromObject({ video: this.#el('dub-video'), request,
      onTime: (time, playing) => { this.#timeline.setTime(time, playing); this.#el('dub-position').textContent = Utils.movieTime(time); this.#el('dub-play-preview').textContent = playing ? 'Pause' : 'Play'; },
      onStatus: (message, error = false) => { this.#el('dub-preview-status').textContent = message; this.#el('dub-preview-status').classList.toggle('error-text', error); } });
    this.#el('dub-video').addEventListener('play', () => this.#el('dub-reference-audio').pause());
    this.#el('dub-reference-audio').addEventListener('play', () => this.#playback.pause());
    Utils.bindPlaybackControls(root, this.#playback, 'dub-');
    for (const [id, action] of [
      ['dub-generate', () => this.#generate()], ['dub-reference', () => this.#showReference()], ['dub-close-reference', () => this.#showReference(false)],
      ['dub-reload', () => this.reload(true)], ['dub-prev', () => this.#moveNeighborhood(-1)], ['dub-next', () => this.#moveNeighborhood(1)],
      ['dub-zoom-in', () => this.#timeline.zoom(1.5)], ['dub-zoom-out', () => this.#timeline.zoom(1 / 1.5)], ['dub-zoom-fit', () => this.#timeline.fit()],
      ['dub-find', () => this.#timeline.setTime(this.#playback.time, true)], ['dub-split', () => this.#split()], ['dub-reference-current', () => this.#useCurrentSegment()],
      ['dub-reference-play', () => this.#audition()], ['dub-reference-link', () => this.#unlink()],
    ]) this.#el(id).addEventListener('click', () => { void action(); });
    this.#el('dub-mode').addEventListener('change', () => { this.#mode = this.#el('dub-mode').value; void this.#refreshPreview(); });
    this.#el('dub-takes').addEventListener('change', () => { void this.#mutate('dubs.change', { change: { type: 'take', editId: this.#editId, takeId: this.#el('dub-takes').value } }); });
    for (const id of ['dub-tool', 'dub-snap']) this.#el(id).addEventListener('change', () => this.#timeline.setDubTools(this.#el('dub-tool').value, this.#el('dub-snap').checked));
    this.#el('dub-reference-name').addEventListener('change', () => { void this.#namedReference(); });
    for (const id of ['dub-reference-name', 'dub-reference-repeat']) this.#el(id).addEventListener('input', () => { this.#dirty = true; this.#el('dub-save').textContent = 'Unsaved changes'; });
    this.#el('dub-reference-repeat').addEventListener('change', () => { const selection = this.#reference(); void this.#referenceChange({ type: 'select', segmentIds: selection.segmentIds, repeat: Number(this.#el('dub-reference-repeat').value) }); });
    this.#el('dub-reference-loop').addEventListener('change', () => { this.#el('dub-reference-audio').loop = this.#el('dub-reference-loop').checked; });
    window.addEventListener('beforeunload', event => { if (this.#dirty || this.#saving) { event.preventDefault(); event.returnValue = ''; } });
  }
  static fromObject({ root, request }) { return new DubView(root, request); }
  #el(id) { return this.#root.querySelector(`#${id}`); }
  #build() {
    this.#root.innerHTML = `
      <section class="page-heading"><div><p id="dub-title" class="eyebrow">REPLACEMENT AUDIO</p><h1>Dub dialogue</h1><p class="subtitle">Find the voice, choose a take, and hear it in the scene.</p></div><span id="dub-save" class="save-status" role="status">Loading…</span></section>
      <p id="dub-notice" class="notice" role="status" hidden></p>
      <div class="transcript-workspace"><div class="transcript-top">
        <section class="transcript-options title-panel" aria-label="Dubbing tools">
          <div class="transcript-toolbar"><button id="dub-generate" class="primary dub-control">Generate</button><label class="dub-take-label">Take <select id="dub-takes" class="dub-control" aria-label="Selected take"></select></label><button id="dub-reference" class="quiet dub-control">Reference ✎</button><button id="dub-reload" class="quiet">Reload</button></div>
          <p id="dub-generation-help" class="help"></p><div id="dub-inspector"></div>
          <section id="dub-reference-panel" class="dub-reference-panel" aria-label="Voice reference selection" hidden>
            <div class="dub-reference-heading"><h2>Voice reference</h2><button id="dub-close-reference" class="quiet">Close</button></div>
            <div class="dub-reference-name"><input id="dub-reference-name" class="dub-control" list="dub-reference-names" placeholder="Choose or type a reference name" aria-label="Named reference"><datalist id="dub-reference-names"></datalist><button id="dub-reference-link" class="quiet dub-control" aria-label="Break reference link">↗</button></div>
            <p class="help">Select original lines below. A new name saves and links these selections. Changing a linked reference changes it for every linked edit.</p>
            <div class="transcript-toolbar"><button id="dub-reference-current" class="quiet dub-control">Use current segment</button><label>Repeat <input id="dub-reference-repeat" class="dub-control" type="number" min="1" max="100" step="1" value="1"></label><button id="dub-reference-play" class="quiet dub-control">Audition</button></div>
            <p id="dub-reference-duration" class="help"></p><audio id="dub-reference-audio" controls preload="none"></audio><label class="help"><input id="dub-reference-loop" type="checkbox"> Loop audition</label>
            <div id="dub-reference-lines" class="dub-reference-lines" aria-label="Original segments"></div>
          </section>
        </section>
        <section class="preview-panel title-panel" aria-label="Movie composition preview"><video id="dub-video" playsinline preload="metadata" aria-label="Dub movie preview"></video>
          <div class="preview-controls"><button id="dub-back-preview" class="quiet dub-control">−5s</button><button id="dub-play-preview" class="primary dub-control">Play</button><button id="dub-forward-preview" class="quiet dub-control">+5s</button><output id="dub-position">00:00.000</output><select id="dub-mode" class="dub-control" aria-label="Preview audio"><option value="new">New audio</option><option value="original">Original audio</option></select></div>
          <form id="dub-seek-form" class="seek-form"><label for="dub-seek-seconds">Movie position (seconds)</label><input id="dub-seek-seconds" class="dub-control" type="number" min="0" step=".01" value="0"><button type="submit" class="quiet dub-control">Go</button></form><p id="dub-preview-status" class="help" role="status">Preparing preview…</p>
          <p class="help">New audio uses selected takes in enabled categories. Edits without a dub still play their original audio.</p>
        </section>
      </div>
      <section class="timeline-panel title-panel" aria-label="Dub timeline"><div class="timeline-toolbar"><div class="dub-neighborhood"><button id="dub-prev" class="quiet dub-control" aria-label="Previous neighborhood">←</button><span id="dub-neighborhood"></span><button id="dub-next" class="quiet dub-control" aria-label="Next neighborhood">→</button></div><div class="dub-tools"><select id="dub-tool" class="dub-control" aria-label="Dub edge tool"><option value="trim">Trim</option><option value="scale">Scale</option><option value="cut">Cut</option></select><label><input id="dub-snap" type="checkbox" checked> Word snap</label><button id="dub-split" class="quiet dub-control">Split at playhead</button><button id="dub-zoom-out" class="quiet dub-control" aria-label="Zoom out">−</button><button id="dub-zoom-in" class="quiet dub-control" aria-label="Zoom in">+</button><button id="dub-zoom-fit" class="quiet dub-control">Fit</button><button id="dub-find" class="quiet dub-control">Find playhead</button></div></div>
        <div id="dub-timeline-scroll" class="timeline-scroll"><canvas id="dub-timeline-canvas" class="timeline-canvas" tabindex="0" aria-label="Dub timeline. Drag bodies to move, edges to trim or scale, and dots to change fades. Source tracks are read-only."></canvas><div id="dub-timeline-spacer" class="timeline-spacer"></div></div>
        <p class="timeline-hint help">Drag a dub to move it · Trim or Scale its edges · Drag dots for fades · Cut creates independent pieces of the same recording · Dashed boundaries mark neighborhood breaks; playback stops there</p>
      </section><div id="dub-overlay" class="transcription-overlay" hidden><div class="transcription-progress" role="status"><span class="progress-spinner" aria-hidden="true"></span><h2 id="dub-progress-title">Creating replacement audio</h2><p id="dub-progress">Starting…</p><p class="help">Previous takes and their adjustments are kept.</p></div></div></div>
      <section class="title-panel dub-edit-list"><h2>Edits</h2><div id="dub-edits"></div></section>
      <dialog id="dub-reference-choice"><h2 id="dub-choice-title"></h2><p id="dub-choice-help"></p><div id="dub-choice-buttons" class="transcript-toolbar"></div></dialog>`;
  }
  setConnected(connected) { this.#connected = connected; if (!connected) { this.#playback.pause(); this.#el('dub-reference-audio').pause(); if (this.#work) this.#notice('Disconnected. Reconnect to check saved work; requests are never replayed.', true); } this.#controls(); }
  async reconnect() {
    if (!this.#work) return;
    try { this.#dirty = false; this.#accept(await this.#request('dubs.get', { work: this.#work })); if (!this.#hidden) await this.#refreshPreview(); } catch (error) { this.#notice(error.message, true); }
  }
  async open(work) {
    if (!await this.beforeLeave()) return;
    const generation = ++this.#generation; this.#work = work; this.#hidden = false; this.#state = null; this.#editId = null; this.#blockId = null; this.#neighborhood = 0; this.#referenceOpen = false; this.#referenceScrollEdit = null;
    this.#playback.close(); clearTimeout(this.#poll); this.#controls();
    try {
      const state = await this.#request('dubs.get', { work }); if (generation !== this.#generation) return;
      this.#accept(state); this.#el('dub-title').textContent = state.title.name;
      this.#configurePlayback(); await this.#playback.open(work, state.transcript.duration, this.#range().start);
    } catch (error) { this.#notice(error.message, true); }
  }
  hide() { this.#hidden = true; this.#playback.pause(); this.#el('dub-reference-audio').pause(); }
  async beforeLeave() { await this.#queue; if (this.#dirty) { this.#notice('Correct the unsaved field, or use Reload to discard it before leaving.', true); return false; } return true; }
  async reload(discard = false) {
    if (!this.#work) return;
    if (this.#dirty && (!discard || !window.confirm('Discard unsaved fields and reload saved dubs?'))) return;
    await this.#queue; this.#dirty = false;
    try { this.#accept(await this.#request('dubs.get', { work: this.#work })); if (!this.#hidden) await this.#refreshPreview(); } catch (error) { this.#notice(error.message, true); }
  }
  #notice(message, error = false) { Utils.notice(this.#el('dub-notice'), message, error); if (!message) this.#el('dub-notice').hidden = true; }
  #range() { return this.#state?.neighborhoods[this.#neighborhood] ?? { start: 0, end: this.#state?.transcript.duration ?? 1 }; }
  #revision() { return { revision: this.#state.dubs.revision, editRevision: this.#state.edits.revision, transcriptRevision: this.#state.transcript.revision }; }
  #reference() { return this.#state?.references.selections[this.#editId] ?? { segmentIds: [], repeat: 1, duration: 0 }; }
  #edit() { return this.#state?.edits.edits.find(edit => edit.id === this.#editId); }
  #dub() { return this.#state?.dubs.dubs.find(dub => dub.editId === this.#editId); }
  #take() { const dub = this.#dub(); return dub?.takes.find(take => take.id === dub.selectedTakeId); }
  #block() { return this.#take()?.blocks.find(block => block.id === this.#blockId); }
  #configurePlayback() { this.#playback.configure({ operation: 'dubs.preview', data: () => ({ ...this.#revision(), mode: this.#mode }), range: this.#range(), label: this.#mode === 'new' ? 'New audio · selected takes' : 'Original audio' }); }
  async #refreshPreview(time = this.#playback.time) { if (!this.#state || this.#hidden) return; this.#configurePlayback(); await this.#playback.refresh(time); }
  #accept(state) {
    this.#state = state;
    this.#notice('');
    if (!this.#edit()) this.#editId = state.edits.edits[0]?.id ?? null;
    if (!this.#block()) this.#blockId = this.#take()?.blocks[0]?.id ?? null;
    this.#neighborhood = Math.min(this.#neighborhood, Math.max(0, state.neighborhoods.length - 1));
    this.#render(); clearTimeout(this.#poll);
    if (state.active) this.#poll = setTimeout(() => { void this.reconnect(); }, 1500);
    else if (state.lastError) this.#notice(state.lastError.msg ?? state.lastError.message ?? String(state.lastError), true);
  }
  #controls() {
    const disabled = !this.#connected || !this.#state || this.#saving || Boolean(this.#state?.active);
    this.#root.querySelectorAll('.dub-control, #dub-inspector input, #dub-inspector select, #dub-inspector button, #dub-edits button, #dub-reference-lines button, #dub-snap').forEach(element => { element.disabled = disabled || element.dataset.unavailable === 'true'; });
    this.#timeline?.setDisabled(disabled); this.#el('dub-overlay').hidden = !(this.#saving && this.#el('dub-overlay').dataset.processing === 'true' || this.#state?.active);
    this.#root.setAttribute('aria-busy', String(disabled && this.#connected));
  }
  #render() {
    const state = this.#state, edit = this.#edit(), dub = this.#dub(), take = this.#take(), range = this.#range();
    this.#el('dub-save').textContent = this.#dirty ? 'Not saved' : this.#saving ? 'Saving…' : state.active ? 'Processing…' : 'All changes saved';
    this.#el('dub-generate').textContent = dub?.takes.length ? 'Regenerate' : 'Generate';
    this.#el('dub-generate').dataset.unavailable = String(!edit?.enabled || !this.#reference().available);
    const choices = this.#el('dub-takes'); choices.replaceChildren();
    for (const [index, item] of (dub?.takes ?? []).entries()) { const option = document.createElement('option'); option.value = item.id; option.textContent = `Take ${index + 1}${item.unplacedBlocks ? ' · unplaced' : ''}${item.referenceChanged ? ' · reference changed' : ''}`; option.selected = item.id === dub.selectedTakeId; choices.append(option); }
    if (!choices.options.length) { const option = document.createElement('option'); option.textContent = 'No takes yet'; choices.append(option); }
    choices.dataset.unavailable = String(!dub?.takes.length);
    this.#el('dub-generation-help').textContent = !edit ? 'Create replacement dialogue in Edit View first.' : !edit.enabled ? 'This edit is off. Enable its category in Edit View to generate or apply it.' : !this.#reference().available ? 'Choose a voice reference before generating.' : dub?.takes.length ? 'Regeneration creates one fresh take for this edit only.' : 'First generation also supplies independent copies to undubbed edits in this segment using the same reference. Each copy can then be adjusted and regenerated separately.';
    this.#el('dub-neighborhood').textContent = state.neighborhoods.length ? `Neighborhood ${this.#neighborhood + 1}/${state.neighborhoods.length} · ${Utils.movieTime(range.start)}–${Utils.movieTime(range.end)}` : 'No edit neighborhoods';
    this.#el('dub-prev').dataset.unavailable = String(this.#neighborhood === 0); this.#el('dub-next').dataset.unavailable = String(this.#neighborhood >= state.neighborhoods.length - 1);
    this.#el('dub-split').dataset.unavailable = String(!this.#block());
    this.#el('dub-seek-seconds').min = String(range.start); this.#el('dub-seek-seconds').max = String(range.end);
    const takes = {}, blocks = [];
    for (const saved of state.dubs.dubs) {
      const selected = saved.takes.find(take => take.id === saved.selectedTakeId); if (!selected) continue;
      takes[saved.editId] = selected; const enabled = state.edits.edits.find(edit => edit.id === saved.editId)?.enabled;
      blocks.push(...selected.blocks.map(block => ({ ...block, editId: saved.editId, end: block.start + (block.sourceEnd - block.sourceStart) / block.speed, enabled })));
    }
    this.#timeline.setData({ ...state.transcript, edits: state.edits.edits, takes, blocks, range });
    this.#timeline.select(this.#blockId ? { kind: 'Dub', id: this.#blockId, editId: this.#editId } : { kind: 'Edit', id: this.#editId, editId: this.#editId });
    this.#renderInspector(edit, dub, take); this.#renderEdits(); this.#renderReference(); this.#controls();
  }
  #renderInspector(edit, dub, take) {
    const panel = this.#el('dub-inspector'); panel.replaceChildren();
    if (!edit) return;
    const heading = document.createElement('h2'); heading.textContent = edit.replacement; panel.append(heading);
    const original = document.createElement('p'); original.className = 'help'; original.textContent = `${Utils.movieTime(edit.start)} · Original: ${edit.original}`; panel.append(original);
    const settings = dub?.settings ?? this.#state.defaults;
    const options = document.createElement('div'); options.className = 'dub-inspector-grid';
    const fit = document.createElement('select'); for (const [value, text] of [['phrase', 'Fit as whole phrase'], ['words', 'Fit with word targets']]) { const option = document.createElement('option'); option.value = value; option.textContent = text; fit.append(option); } fit.value = settings.fit;
    const saveSettings = () => { void this.#mutate('dubs.change', { change: { type: 'settings', editId: edit.id, settings: { fit: fit.value, exag: Number(exag.value), cfg: Number(cfg.value) } } }); };
    const exag = this.#number(options, 'Exaggeration', settings.exag, .05, saveSettings, 0), cfg = this.#number(options, 'CFG', settings.cfg, .05, saveSettings, 0);
    const label = document.createElement('label'); label.textContent = 'Fitting for next take'; label.append(fit); options.prepend(label); fit.addEventListener('change', saveSettings); panel.append(options);
    if (take) {
      const text = document.createElement('p'); text.className = 'help'; text.textContent = `Generated line: ${take.text || '(legacy recording)'}`; panel.append(text);
      if (take.settings) { const used = document.createElement('p'); used.className = 'help'; used.textContent = `This recording: exaggeration ${take.settings.exag}, CFG ${take.settings.cfg}.`; panel.append(used); }
      if (!take.legacy) {
        const fitting = document.createElement('div'); fitting.className = 'transcript-toolbar';
        for (const [mode, title] of [['phrase', 'Refit phrase'], ['words', 'Refit word targets'], ['pieces', 'Split into word pieces'], ['segment', 'Fit full segment']]) {
          const button = document.createElement('button'); button.className = 'quiet'; button.textContent = title;
          button.addEventListener('click', () => { if (window.confirm(`${title} replaces this take’s current arrangement. Other takes are kept. Continue?`)) void this.#mutate('dubs.fit', { editId: edit.id, mode }); }); fitting.append(button);
        }
        panel.append(fitting);
      }
      for (const warning of [...(take.warnings ?? []), ...(take.referenceChanged ? ['Reference changed. This recording is preserved; regenerate when you want the new reference.'] : [])]) { const line = document.createElement('p'); line.className = 'dub-warning'; line.textContent = warning; panel.append(line); }
      if (take.blocks.length > 1) {
        const pieces = document.createElement('div'); pieces.className = 'transcript-toolbar';
        take.blocks.forEach((block, index) => { const button = document.createElement('button'); button.className = 'quiet'; button.textContent = `Piece ${index + 1}`; button.setAttribute('aria-pressed', String(block.id === this.#blockId)); button.addEventListener('click', () => this.#select(edit.id, block.id)); pieces.append(button); }); panel.append(pieces);
      }
      const block = this.#block() ?? take.unplacedBlocks?.[0];
      if (block) {
        const grid = document.createElement('div'); grid.className = 'dub-inspector-grid';
        if (take.unplacedBlocks) { const help = document.createElement('p'); help.className = 'dub-warning'; help.textContent = 'This recording is not placed. Adjust its start or speed below to place it without overlap.'; panel.append(help); }
        const fields = {};
        for (const [key, title, step, minimum] of [['start', 'Movie start (s)', .01, 0], ['sourceStart', 'Source in (s)', .01, 0], ['sourceEnd', 'Source out (s)', .01, 0], ['speed', 'Speed (×)', .01, Number.MIN_VALUE], ['fadeIn', 'Fade in (s)', .01, 0], ['fadeOut', 'Fade out (s)', .01, 0], ['gain', 'Volume multiplier', .05, 0]]) fields[key] = this.#number(grid, title, block[key], step, () => {
          const values = Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, Number(field.value)]));
          if (Object.values(fields).some(field => !field.value.trim() || !field.checkValidity())) { this.#notice('Correct the unsaved fields before saving this arrangement.', true); return; }
          const duration = (values.sourceEnd - values.sourceStart) / values.speed;
          if (duration > 0 && values.fadeIn + values.fadeOut > duration && (values.speed !== block.speed || values.sourceStart !== block.sourceStart || values.sourceEnd !== block.sourceEnd)) { const ratio = duration / (values.fadeIn + values.fadeOut); values.fadeIn *= ratio; values.fadeOut *= ratio; }
          void this.#mutate('dubs.change', { change: { type: take.unplacedBlocks ? 'place' : 'block', editId: edit.id, ...(take.unplacedBlocks ? {} : { blockId: block.id }), ...values } });
        }, minimum);
        panel.append(grid);
        const duration = document.createElement('p'); duration.className = 'help'; duration.textContent = `Movie end: ${Utils.movieTime(block.start + (block.sourceEnd - block.sourceStart) / block.speed)} · Recording length: ${take.duration.toFixed(3)}s`; panel.append(duration);
        if (!take.unplacedBlocks) { const remove = document.createElement('button'); remove.className = 'quiet'; remove.textContent = 'Delete selected piece'; remove.addEventListener('click', () => { void this.#mutate('dubs.change', { change: { type: 'delete', editId: edit.id, blockId: block.id } }); }); panel.append(remove); }
      } else {
        const empty = document.createElement('p'); empty.className = 'help'; empty.textContent = 'This take has no placed pieces. Use a refit option, choose another take, or regenerate.'; panel.append(empty);
      }
    }
  }
  #number(parent, title, value, step, change, min) {
    const label = document.createElement('label'), input = document.createElement('input'); label.textContent = title; input.type = 'number'; input.step = 'any'; input.min = String(min); input.value = String(Number(value.toPrecision(12))); input.setAttribute('aria-label', title);
    input.addEventListener('input', () => { this.#dirty = true; this.#el('dub-save').textContent = 'Unsaved changes'; });
    input.addEventListener('change', () => { if (!input.value.trim() || !input.checkValidity()) { this.#notice(`Enter a valid ${title.toLowerCase()}.`, true); return; } change(input); }); label.append(input); parent.append(label); return input;
  }
  #renderEdits() {
    const list = this.#el('dub-edits'); list.replaceChildren();
    for (const edit of this.#state.edits.edits) {
      const button = document.createElement('button'), dub = this.#state.dubs.dubs.find(dub => dub.editId === edit.id); button.className = 'quiet dub-edit-row'; button.setAttribute('aria-pressed', String(edit.id === this.#editId));
      button.textContent = `${Utils.movieTime(edit.start)} · ${edit.replacement} · ${edit.enabled ? dub?.takes.length ? `${dub.takes.length} take(s)` : 'Needs dub' : 'Off'}`; button.addEventListener('click', () => { this.#select(edit.id, null, true); }); list.append(button);
    }
    if (!list.children.length) list.textContent = 'No edits yet. Create replacements in Edit View.';
  }
  #select(editId, blockId = null, seek = false) {
    if (this.#dirty) { this.#notice('Save or discard the current field before selecting another edit.', true); return; }
    this.#editId = editId; this.#blockId = blockId ?? this.#take()?.blocks[0]?.id ?? null;
    const edit = this.#edit(), index = this.#state.neighborhoods.findIndex(range => edit.start >= range.start && edit.start < range.end), changed = index >= 0 && index !== this.#neighborhood;
    if (index >= 0) this.#neighborhood = index;
    this.#render(); if (changed) { this.#timeline.fit(); void this.#refreshPreview(Math.max(this.#range().start, edit.start - 3)); } else if (seek) void this.#playback.seek(Math.max(this.#range().start, edit.start - 3), false);
  }
  async #moveNeighborhood(delta) { if (this.#dirty) return; this.#neighborhood = Math.max(0, Math.min(this.#state.neighborhoods.length - 1, this.#neighborhood + delta)); const range = this.#range(), edit = this.#state.edits.edits.find(edit => edit.start >= range.start && edit.start < range.end); if (edit) { this.#editId = edit.id; this.#blockId = this.#take()?.blocks[0]?.id ?? null; } this.#render(); this.#timeline.fit(); await this.#refreshPreview(range.start); }
  #showReference(open = true) { this.#referenceOpen = open; if (!open) this.#el('dub-reference-audio').pause(); this.#renderReference(); }
  #renderReference() {
    this.#el('dub-reference-panel').hidden = !this.#referenceOpen;
    if (!this.#referenceOpen || !this.#state) return;
    const selection = this.#reference(), named = this.#state.references.references.find(reference => reference.id === selection.referenceId);
    this.#el('dub-reference-name').value = named?.name ?? ''; this.#el('dub-reference-repeat').value = String(selection.repeat);
    const link = this.#el('dub-reference-link'); link.classList.toggle('reference-linked', Boolean(named)); link.dataset.unavailable = String(!named); link.title = named ? `Linked to ${named.name}` : 'Private reference';
    this.#el('dub-reference-duration').textContent = `${selection.segmentIds.length} segment(s) · ${selection.assembledDuration === undefined ? `approximately ${selection.duration.toFixed(2)}s before join padding` : `${selection.assembledDuration.toFixed(2)}s assembled`}`;
    const names = this.#el('dub-reference-names'); names.replaceChildren(); for (const reference of this.#state.references.references) { const option = document.createElement('option'); option.value = reference.name; names.append(option); }
    const lines = this.#el('dub-reference-lines'), scrollTop = lines.scrollTop; lines.replaceChildren();
    for (const segment of this.#state.transcript.segments) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'dub-reference-line'; button.dataset.segment = segment.id; button.textContent = `${Utils.movieTime(segment.start)}  ${segment.text || '(empty segment)'}`; button.setAttribute('aria-pressed', String(selection.segmentIds.includes(segment.id)));
      button.addEventListener('click', () => { const selected = new Set(this.#reference().segmentIds); if (selected.has(segment.id)) selected.delete(segment.id); else selected.add(segment.id); void this.#referenceChange({ type: 'select', segmentIds: [...selected], repeat: this.#reference().repeat }); }); lines.append(button);
    }
    lines.scrollTop = scrollTop;
    if (this.#referenceScrollEdit !== this.#editId) { this.#referenceScrollEdit = this.#editId; const current = [...lines.children].find(line => line.dataset.segment === this.#edit()?.segmentId); if (current) lines.scrollTop = Math.max(0, current.offsetTop - lines.offsetTop - lines.clientHeight / 3); }
    this.#controls();
  }
  async #referenceChange(change) { this.#el('dub-reference-audio').pause(); this.#el('dub-reference-audio').removeAttribute('src'); return this.#mutate('dubs.reference', { change: { ...change, editId: this.#editId } }, false); }
  #useCurrentSegment() { const segmentId = this.#edit()?.segmentId; if (segmentId) return this.#referenceChange({ type: 'select', segmentIds: [segmentId], repeat: this.#reference().repeat }); }
  #choice(title, help, choices) {
    const dialog = this.#el('dub-reference-choice'); this.#el('dub-choice-title').textContent = title; this.#el('dub-choice-help').textContent = help; const buttons = this.#el('dub-choice-buttons'); buttons.replaceChildren();
    return new Promise(resolve => {
      const finish = value => { dialog.close(); resolve(value); };
      for (const [value, text] of [...choices, [null, 'Cancel']]) { const button = document.createElement('button'); button.textContent = text; button.className = 'quiet'; button.addEventListener('click', () => finish(value), { once: true }); buttons.append(button); }
      dialog.addEventListener('cancel', () => resolve(null), { once: true }); dialog.showModal();
    });
  }
  async #namedReference() {
    const name = this.#el('dub-reference-name').value.trim(); if (!name) { this.#dirty = false; this.#renderReference(); this.#el('dub-save').textContent = 'All changes saved'; return; }
    const named = this.#state.references.references.find(reference => reference.name.toLowerCase() === name.toLowerCase());
    if (!named) { await this.#referenceChange({ type: 'name', name }); return; }
    if (named.id === this.#reference().referenceId) { this.#dirty = false; this.#el('dub-save').textContent = 'All changes saved'; return; }
    const mode = this.#reference().segmentIds.length ? await this.#choice('Use named reference', 'Choose how to replace the current selections.', [['link', 'Clear selections and link'], ['copy', 'Replace with a private copy']]) : 'link';
    if (mode) await this.#referenceChange({ type: 'use', referenceId: named.id, link: mode === 'link' }); else { this.#dirty = false; this.#renderReference(); this.#el('dub-save').textContent = 'All changes saved'; }
  }
  async #unlink() { if (!this.#reference().referenceId) return; const mode = await this.#choice('Break reference link', 'Other edits keep their shared reference.', [['clear', 'Break link and clear selections'], ['keep', 'Break link and keep a private copy']]); if (mode) await this.#referenceChange({ type: 'unlink', keep: mode === 'keep' }); }
  async #audition() { const state = await this.#mutate('dubs.audition', { editId: this.#editId }, false); if (state?.auditionUrl) { const audio = this.#el('dub-reference-audio'); this.#playback.pause(); audio.src = state.auditionUrl; try { await audio.play(); } catch { this.#notice('Reference ready. Press Play in the audio controls.'); } } }
  async #generate() { if (!this.#edit()) return; if (!this.#reference().available) { this.#showReference(); this.#notice('Select reference segments first.'); return; } await this.#mutate('dubs.generate', { editId: this.#editId }); }
  async #split() { const block = this.#block(); if (block) await this.#mutate('dubs.change', { change: { type: 'split', editId: this.#editId, blockId: block.id, time: this.#playback.time } }); }
  #mutate(operation, data, refresh = true) {
    if (this.#saving) return this.#queue.then(() => null);
    this.#saving = true; this.#controls();
    const task = this.#queue.then(async () => {
      if (!this.#connected || !this.#state || this.#state.active) { this.#saving = false; this.#controls(); return null; }
      this.#saving = true; if (refresh) this.#playback.invalidate(); else this.#playback.pause(); this.#el('dub-reference-audio').pause();
      this.#el('dub-overlay').dataset.processing = String(['dubs.generate', 'dubs.audition'].includes(operation)); this.#el('dub-progress-title').textContent = operation === 'dubs.audition' ? 'Assembling voice reference' : 'Creating replacement audio';
      this.#el('dub-progress').textContent = 'Starting…'; this.#el('dub-save').textContent = 'Saving…'; this.#controls();
      try {
        const state = await this.#request(operation, { work: this.#work, ...this.#revision(), ...data }, { timeoutMs: 0, onProgress: event => { this.#el('dub-progress').textContent = event.phase.replaceAll('_', ' '); } });
        this.#dirty = false; this.#accept(state); this.#notice(''); return state;
      } catch (error) { if (data.change?.type === 'take') this.#el('dub-takes').value = this.#dub()?.selectedTakeId ?? ''; this.#notice(error.message, true); this.#el('dub-save').textContent = 'Not saved'; return null; }
      finally { if (refresh && !this.#hidden) await this.#refreshPreview(); this.#saving = false; if (this.#el('dub-save').textContent === 'Saving…') this.#el('dub-save').textContent = 'All changes saved'; this.#controls(); }
    });
    this.#queue = task.catch(() => {}); return task;
  }
}
