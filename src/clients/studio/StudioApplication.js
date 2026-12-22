import { StudioConnection } from './StudioConnection.js';
import { LibraryView } from './LibraryView.js';
import { TranscriptView } from './TranscriptView.js';
import { EditView } from './EditView.js';
import { DubView } from './DubView.js';

export class StudioApplication {
  #connection; #library; #transcript; #edit; #dub; #connected = false; #view = 'library';
  constructor(connection, library, transcript, edit, dub) { this.#connection = connection; this.#library = library; this.#transcript = transcript; this.#edit = edit; this.#dub = dub; }
  static fromObject() {
    let application;
    const connection = StudioConnection.fromObject({ onState: connected => { void application.#connectionChanged(connected); } });
    const request = (...args) => connection.request(...args);
    const library = LibraryView.fromObject({ root: document.getElementById('library'), request, onOpen: work => { const view = sessionStorage.getItem(`bright-last-view:${work}`); return view === 'dub' ? application.showDub(work) : view === 'edit' ? application.showEdit(work) : application.showTranscript(work); } });
    const transcript = TranscriptView.fromObject({ root: document.getElementById('transcript'), request });
    const edit = EditView.fromObject({ root: document.getElementById('edit'), request });
    const dub = DubView.fromObject({ root: document.getElementById('dub'), request });
    application = new StudioApplication(connection, library, transcript, edit, dub);
    return application;
  }
  async #connectionChanged(connected) {
    this.#connected = connected;
    const indicator = document.getElementById('connection');
    indicator.textContent = connected ? 'Connected' : 'Disconnected · reconnecting…';
    indicator.classList.toggle('connected', connected);
    this.#library.setConnected(connected); this.#transcript.setConnected(connected); this.#edit.setConnected(connected); this.#dub.setConnected(connected);
    document.getElementById('nav-transcript').disabled = !connected || !this.#library.selectedWork;
    document.getElementById('nav-edit').disabled = !connected || !this.#library.selectedWork;
    document.getElementById('nav-dub').disabled = !connected || !this.#library.selectedWork;
    if (connected) {
      await this.#library.refresh();
      document.getElementById('nav-transcript').disabled = !this.#library.selectedWork;
      document.getElementById('nav-edit').disabled = !this.#library.selectedWork;
      document.getElementById('nav-dub').disabled = !this.#library.selectedWork;
      if (this.#view === 'transcript') await this.#transcript.reconnect();
      else if (this.#view === 'edit') await this.#edit.reconnect();
      else if (this.#view === 'dub') await this.#dub.reconnect();
      else if (sessionStorage.getItem('bright-view') === 'dub' && this.#library.selectedWork) await this.showDub(this.#library.selectedWork);
      else if (sessionStorage.getItem('bright-view') === 'edit' && this.#library.selectedWork) await this.showEdit(this.#library.selectedWork);
      else if (sessionStorage.getItem('bright-view') === 'transcript' && this.#library.selectedWork) await this.showTranscript(this.#library.selectedWork);
    }
  }
  #navigate(view) {
    this.#view = view; sessionStorage.setItem('bright-view', view);
    document.getElementById('library').hidden = view !== 'library';
    document.getElementById('transcript').hidden = view !== 'transcript';
    document.getElementById('edit').hidden = view !== 'edit';
    document.getElementById('dub').hidden = view !== 'dub';
    document.title = `${view === 'library' ? 'Library' : view === 'dub' ? 'Dub dialogue' : view === 'edit' ? 'Edit dialogue' : 'Original Transcript'} · Bright Studio`;
    for (const name of ['library', 'transcript', 'edit', 'dub']) {
      const button = document.getElementById(`nav-${name}`);
      button.classList.toggle('nav-current', name === view);
      if (name === view) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    }
  }
  #editor() { return this.#view === 'dub' ? this.#dub : this.#view === 'edit' ? this.#edit : this.#transcript; }
  async showTranscript(work = this.#library.selectedWork) {
    if (!work || !this.#connected || !await this.#editor().beforeLeave()) return;
    this.#edit.hide(); this.#dub.hide();
    this.#navigate('transcript'); document.getElementById('nav-transcript').disabled = false;
    document.getElementById('nav-edit').disabled = false; document.getElementById('nav-dub').disabled = false; sessionStorage.setItem(`bright-last-view:${work}`, 'transcript');
    await this.#transcript.open(work);
  }
  async showEdit(work = this.#library.selectedWork) {
    if (!work || !this.#connected || !await this.#editor().beforeLeave()) return;
    this.#transcript.hide(); this.#dub.hide(); this.#navigate('edit');
    document.getElementById('nav-transcript').disabled = false; document.getElementById('nav-edit').disabled = false;
    document.getElementById('nav-dub').disabled = false;
    sessionStorage.setItem(`bright-last-view:${work}`, 'edit'); await this.#edit.open(work);
  }
  async showDub(work = this.#library.selectedWork) {
    if (!work || !this.#connected || !await this.#editor().beforeLeave()) return;
    this.#transcript.hide(); this.#edit.hide(); this.#navigate('dub');
    for (const name of ['transcript', 'edit', 'dub']) document.getElementById(`nav-${name}`).disabled = false;
    sessionStorage.setItem(`bright-last-view:${work}`, 'dub'); await this.#dub.open(work);
  }
  async showLibrary() {
    if (!await this.#editor().beforeLeave()) return;
    this.#transcript.hide(); this.#edit.hide(); this.#dub.hide(); this.#navigate('library'); await this.#library.refresh();
  }
  start() {
    document.getElementById('nav-library').addEventListener('click', () => { void this.showLibrary(); });
    document.getElementById('nav-transcript').addEventListener('click', () => { void this.showTranscript(); });
    document.getElementById('nav-edit').addEventListener('click', () => { void this.showEdit(); });
    document.getElementById('nav-dub').addEventListener('click', () => { void this.showDub(); });
    this.#connection.connect();
    window.addEventListener('pagehide', () => this.#connection.close(), { once: true });
    window.addEventListener('pageshow', event => { if (event.persisted) window.location.reload(); });
  }
}

StudioApplication.fromObject().start();
