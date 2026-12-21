import { StudioConnection } from './StudioConnection.js';
import { LibraryView } from './LibraryView.js';

export class StudioApplication {
  #connection; #library;
  constructor(connection, library) { this.#connection = connection; this.#library = library; }
  static fromObject() {
    let library;
    const connection = StudioConnection.fromObject({ onState: connected => {
      const indicator = document.getElementById('connection');
      indicator.textContent = connected ? 'Connected' : 'Disconnected · reconnecting…';
      indicator.classList.toggle('connected', connected);
      library.setConnected(connected);
      if (connected) void library.refresh();
    } });
    library = LibraryView.fromObject({ root: document.getElementById('library'), request: (operation, data) => connection.request(operation, data) });
    return new StudioApplication(connection, library);
  }
  start() {
    this.#connection.connect();
    window.addEventListener('pagehide', () => this.#connection.close(), { once: true });
    window.addEventListener('pageshow', event => { if (event.persisted) window.location.reload(); });
  }
}

StudioApplication.fromObject().start();
