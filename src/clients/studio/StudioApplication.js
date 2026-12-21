import { StudioConnection } from './StudioConnection.js';
import { LibraryView } from './LibraryView.js';
import { TranscriptView } from './TranscriptView.js';

export class StudioApplication {
  #connection; #library; #transcript; #connected = false; #view = 'library';
  constructor(connection, library, transcript) { this.#connection = connection; this.#library = library; this.#transcript = transcript; }
  static fromObject() {
    let application;
    const connection = StudioConnection.fromObject({ onState: connected => { void application.#connectionChanged(connected); } });
    const request = (...args) => connection.request(...args);
    const library = LibraryView.fromObject({ root: document.getElementById('library'), request, onOpen: work => application.showTranscript(work) });
    const transcript = TranscriptView.fromObject({ root: document.getElementById('transcript'), request });
    application = new StudioApplication(connection, library, transcript);
    return application;
  }
  async #connectionChanged(connected) {
    this.#connected = connected;
    const indicator = document.getElementById('connection');
    indicator.textContent = connected ? 'Connected' : 'Disconnected · reconnecting…';
    indicator.classList.toggle('connected', connected);
    this.#library.setConnected(connected); this.#transcript.setConnected(connected);
    document.getElementById('nav-transcript').disabled = !connected || !this.#library.selectedWork;
    if (connected) {
      await this.#library.refresh();
      document.getElementById('nav-transcript').disabled = !this.#library.selectedWork;
      if (this.#view === 'transcript') await this.#transcript.reconnect();
      else if (sessionStorage.getItem('bright-view') === 'transcript' && this.#library.selectedWork) await this.showTranscript(this.#library.selectedWork);
    }
  }
  #navigate(view) {
    this.#view = view; sessionStorage.setItem('bright-view', view);
    document.getElementById('library').hidden = view !== 'library';
    document.getElementById('transcript').hidden = view !== 'transcript';
    document.title = `${view === 'library' ? 'Library' : 'Original Transcript'} · Bright Studio`;
    for (const name of ['library', 'transcript']) {
      const button = document.getElementById(`nav-${name}`);
      button.classList.toggle('nav-current', name === view);
      if (name === view) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    }
  }
  async showTranscript(work = this.#library.selectedWork) {
    if (!work || !this.#connected || !await this.#transcript.beforeLeave()) return;
    this.#navigate('transcript'); document.getElementById('nav-transcript').disabled = false;
    await this.#transcript.open(work);
  }
  async showLibrary() {
    if (!await this.#transcript.beforeLeave()) return;
    this.#transcript.hide(); this.#navigate('library'); await this.#library.refresh();
  }
  start() {
    document.getElementById('nav-library').addEventListener('click', () => { void this.showLibrary(); });
    document.getElementById('nav-transcript').addEventListener('click', () => { void this.showTranscript(); });
    this.#connection.connect();
    window.addEventListener('pagehide', () => this.#connection.close(), { once: true });
    window.addEventListener('pageshow', event => { if (event.persisted) window.location.reload(); });
  }
}

StudioApplication.fromObject().start();
