export class StudioConnection {
  #socket; #pending = new Map(); #onState; #timer; #closed = false;
  constructor(onState) { this.#onState = onState; }
  static fromObject({ onState }) { return new StudioConnection(onState); }
  connect() {
    if (this.#closed) return;
    this.#socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`);
    this.#socket.addEventListener('open', () => this.#onState(true));
    this.#socket.addEventListener('message', event => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      const pending = this.#pending.get(message.id);
      if (!pending || message.op !== pending.operation || !['res', 'err'].includes(message.t)) return;
      clearTimeout(pending.timer); this.#pending.delete(message.id);
      if (message.t === 'err') pending.reject(new Error(message.d.msg));
      else pending.resolve(message.d.result);
    });
    this.#socket.addEventListener('close', () => {
      for (const item of this.#pending.values()) {
        clearTimeout(item.timer);
        item.reject(new Error('Connection lost. The operation may have completed. Refresh the library after reconnecting before retrying.'));
      }
      this.#pending.clear(); this.#onState(false);
      if (!this.#closed) this.#timer = setTimeout(() => this.connect(), 2000);
    });
    this.#socket.addEventListener('error', () => this.#socket.close());
  }
  request(operation, data = {}) {
    if (this.#socket?.readyState !== WebSocket.OPEN) return Promise.reject(new Error('The server is disconnected. Wait for reconnection and try again.'));
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error('The server has not replied yet. The operation may still complete; refresh before retrying.'));
      }, 60000);
      this.#pending.set(id, { resolve, reject, timer, operation });
      this.#socket.send(JSON.stringify({ v: 1, id, t: 'req', op: operation, d: data }));
    });
  }
  close() { this.#closed = true; clearTimeout(this.#timer); this.#socket?.close(); }
}
