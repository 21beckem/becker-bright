import { PlaybackController } from './PlaybackController.js';
import { Timeline } from './Timeline.js';
import { Utils } from './Utils.js';

export class ReviewView {
  #root; #request; #playback; #timeline; #state; #work; #connected = false; #busy = false; #visible = false; #poll; #blocks = []; #mode = 'new';
  constructor(root, request) {
    this.#root = root; this.#request = request;
    root.innerHTML = `<section class="page-heading"><div><p id="review-title" class="eyebrow">THE FINISHED MOVIE</p><h1>Review & export</h1><p class="subtitle">Hear every change in context, then take your movie with you.</p></div><span id="review-save" role="status"></span></section>
      <p id="review-notice" class="notice" role="status" hidden></p>
      <section class="title-panel review-preview"><video id="review-video" playsinline preload="metadata" aria-label="Review movie preview"></video><div class="preview-controls"><button id="review-back-preview" class="quiet">−5s</button><button id="review-play-preview" class="primary">Play</button><button id="review-forward-preview" class="quiet">+5s</button><output id="review-position">00:00.000</output><select id="review-mode" aria-label="Review audio"><option value="new">New audio</option><option value="original">Original audio</option></select><button id="review-skip" class="quiet">Skip to next dub</button><span id="review-next" role="status"></span></div><form id="review-seek-form" class="seek-form"><label for="review-seek-seconds">Movie position (seconds)</label><input id="review-seek-seconds" type="number" min="0" step="any" value="0"><button class="quiet">Go</button></form><p id="review-preview-status" class="help" role="status"></p></section>
      <section class="timeline-panel title-panel"><div class="timeline-toolbar"><h2>Movie timeline</h2><div><button id="review-zoom-out" class="quiet" aria-label="Review zoom out">−</button><button id="review-zoom-in" class="quiet" aria-label="Review zoom in">+</button><button id="review-fit" class="quiet">Fit movie</button></div></div><div id="review-scroll" class="timeline-scroll"><canvas id="review-canvas" class="timeline-canvas" tabindex="0" aria-label="Read-only review timeline. Click to seek."></canvas><div id="review-spacer" class="timeline-spacer"></div></div></section>
      <section class="title-panel review-export"><div><h2>Export movie</h2><p id="review-summary"></p><p class="help">Exports the selected takes in enabled categories to a new MKV. Edited audio is the default track; the original audio is also included. Video is copied without re-encoding.</p></div><div class="transcript-toolbar"><button id="review-export" class="primary">Export movie</button><a id="review-download" hidden>Download MKV</a><button id="review-reload" class="quiet">Refresh</button></div><p id="review-export-status" role="status"></p></section><section class="title-panel review-export"><h2>Changes in this version</h2><div id="review-changes"></div></section>`;
    this.#timeline = Timeline.fromObject({ mode: 'review', scroll: this.#el('review-scroll'), canvas: this.#el('review-canvas'), spacer: this.#el('review-spacer'), onSeek: time => { void this.#playback.seek(time); } });
    this.#playback = PlaybackController.fromObject({ video: this.#el('review-video'), request, onTime: (time, playing) => { this.#timeline.setTime(time, playing); this.#el('review-position').textContent = Utils.movieTime(time); this.#el('review-play-preview').textContent = playing ? 'Pause' : 'Play'; this.#next(time); }, onStatus: (text, error) => { this.#el('review-preview-status').textContent = text; this.#el('review-preview-status').classList.toggle('error-text', Boolean(error)); } });
    Utils.bindPlaybackControls(root, this.#playback, 'review-');
    this.#el('review-mode').addEventListener('change', () => { this.#mode = this.#el('review-mode').value; this.#configure(); void this.#playback.refresh(); });
    this.#el('review-skip').addEventListener('click', () => { const next = this.#blocks.find(block => block.start > this.#playback.time + .001); if (next) void this.#playback.seek(Math.max(0, next.start - 5)); });
    this.#el('review-export').addEventListener('click', () => { void this.#export(); });
    this.#el('review-reload').addEventListener('click', () => { void this.reconnect(); });
    this.#el('review-zoom-in').addEventListener('click', () => this.#timeline.zoom(1.5)); this.#el('review-zoom-out').addEventListener('click', () => this.#timeline.zoom(1 / 1.5)); this.#el('review-fit').addEventListener('click', () => this.#timeline.fit());
  }
  static fromObject({ root, request }) { return new ReviewView(root, request); }
  #el(id) { return this.#root.querySelector(`#${id}`); }
  #revision() { return { revision: this.#state.dubs.revision, editRevision: this.#state.edits.revision, transcriptRevision: this.#state.transcript.revision }; }
  #configure() { this.#playback.configure({ operation: 'dubs.preview', data: () => ({ ...this.#revision(), mode: this.#mode }), label: this.#mode === 'new' ? 'New audio · selected takes' : 'Original audio' }); }
  async open(work) { this.#visible = true; this.#work = work; this.#state = null; this.#playback.close(); this.#controls(); await this.reconnect(true); }
  hide() { this.#visible = false; this.#playback.pause(); }
  async beforeLeave() { return true; }
  setConnected(connected) { this.#connected = connected; if (!connected) this.#playback.pause(); this.#controls(); }
  #controls() { const disabled = !this.#connected || !this.#state; this.#root.querySelectorAll('button,input,select').forEach(element => { element.disabled = disabled; }); this.#el('review-reload').disabled = !this.#connected || !this.#work; this.#el('review-export').disabled = disabled || this.#busy || Boolean(this.#state?.active); this.#timeline.setDisabled(disabled); }
  #next(time) {
    const current = this.#blocks.find(block => block.start <= time && block.end > time), next = this.#blocks.find(block => block.start > time);
    this.#el('review-next').textContent = current ? 'Playing a dub' : next ? `Next dub in ${Math.ceil(next.start - time)}s` : 'There are no more edits.';
    this.#el('review-skip').hidden = Boolean(current) || !next || next.start - time <= 10;
  }
  #accept(state) {
    this.#state = state; const enabled = new Set(state.edits.edits.filter(edit => edit.enabled).map(edit => edit.id));
    this.#blocks = state.dubs.dubs.filter(dub => enabled.has(dub.editId)).flatMap(dub => (dub.takes.find(take => take.id === dub.selectedTakeId)?.blocks ?? []).map(block => ({ ...block, editId: dub.editId, end: block.start + (block.sourceEnd - block.sourceStart) / block.speed }))).sort((a, b) => a.start - b.start);
    this.#timeline.setData({ ...state.transcript, edits: state.edits.edits, blocks: this.#blocks });
    const missing = [...enabled].filter(id => !this.#blocks.some(block => block.editId === id)).length;
    this.#el('review-title').textContent = state.title.name; this.#el('review-summary').textContent = `${enabled.size} enabled edit(s) · ${this.#blocks.length} placed piece(s)${missing ? ` · ${missing} edit(s) still need a dub. Their original audio plays in preview.` : ''}`;
    this.#el('review-save').textContent = 'All changes saved';
    const changes = this.#el('review-changes'); changes.replaceChildren();
    for (const edit of state.edits.edits.filter(edit => edit.enabled)) {
      const dub = state.dubs.dubs.find(dub => dub.editId === edit.id), take = dub?.takes.find(take => take.id === dub.selectedTakeId), first = this.#blocks.find(block => block.editId === edit.id);
      const button = document.createElement('button'); button.className = 'quiet dub-edit-row'; button.textContent = `${Utils.movieTime(first?.start ?? edit.start)} · ${edit.original} → ${edit.replacement} · ${first ? `Take ${dub.takes.indexOf(take) + 1}${take.referenceChanged ? ' · reference changed' : ''}` : 'Needs dub'}`;
      button.addEventListener('click', () => { void this.#playback.seek(Math.max(0, (first?.start ?? edit.start) - 5), false); }); changes.append(button);
    }
    if (!changes.children.length) changes.textContent = 'No enabled edits. This version keeps the original dialogue.';
    const link = this.#el('review-download'); link.hidden = !state.outputCurrent; if (state.outputUrl) link.href = state.outputUrl; else link.removeAttribute('href');
    this.#el('review-export-status').textContent = state.active ? 'Export is running on the server…' : state.exportError ? `Export failed: ${state.exportError}` : state.outputCurrent ? 'Export ready. Your original movie is untouched.' : 'Export the current composition when you are ready.';
    this.#el('review-seek-seconds').max = String(state.transcript.duration); this.#next(this.#playback.time); this.#controls();
    clearTimeout(this.#poll); if (state.active) this.#poll = setTimeout(() => { void this.reconnect(); }, 1500);
  }
  async reconnect(initial = false) {
    if (!this.#work || !this.#connected) return;
    const work = this.#work, needsOpen = initial || !this.#state;
    try { const state = await this.#request('review.get', { work }); if (work !== this.#work) return; this.#accept(state); this.#el('review-notice').hidden = true; this.#configure(); if (this.#visible) { if (needsOpen) { await this.#playback.open(work, state.transcript.duration); this.#timeline.fit(); } else await this.#playback.refresh(); } }
    catch (error) { Utils.notice(this.#el('review-notice'), error.message, true); }
  }
  async #export() {
    if (this.#busy || !this.#state) return; this.#busy = true; this.#playback.pause(); this.#controls(); this.#el('review-export-status').textContent = 'Starting export…';
    try { this.#accept(await this.#request('review.export', { work: this.#work, ...this.#revision() }, { timeoutMs: 0, onProgress: event => { this.#el('review-export-status').textContent = event.phase.replaceAll('_', ' '); } })); }
    catch (error) { Utils.notice(this.#el('review-notice'), error.message, true); this.#el('review-export-status').textContent = 'Export did not finish. Refresh to check its status before retrying.'; }
    finally { this.#busy = false; this.#controls(); }
  }
}
