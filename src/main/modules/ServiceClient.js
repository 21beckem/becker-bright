import { randomUUID } from 'node:crypto';
import { Communication } from './Communication.js';
import { ProtocolMessage } from './models/ProtocolMessage.js';

export class ServiceClient {
  #socket = null;
  #connecting = null;
  #pending = new Map();
  constructor(url, communication) { this.url = url; this.communication = communication; }
  static fromObject({ url, communication = Communication.fromObject() }) { return new ServiceClient(url, communication); }
  async connect(timeoutMs = 3000) {
    if (this.#socket?.readyState === WebSocket.OPEN) return;
    if (this.#connecting) return this.#connecting;
    this.#connecting = new Promise((resolve, reject) => {
      const socket = new WebSocket(this.url);
      this.#socket = socket;
      const timer = setTimeout(() => { reject(new Error(`Connection timed out: ${this.url}`)); socket.close(); }, timeoutMs);
      socket.addEventListener('open', () => { clearTimeout(timer); resolve(); });
      socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error(`Service connection failed: ${this.url}`)); });
      socket.addEventListener('message', event => {
        if (this.#socket !== socket) return;
        try {
          const message = this.communication.parse(event.data);
          const pending = this.#pending.get(message.requestId);
          if (!pending) return;
          if (message.operation !== pending.operation) throw new Error('Mismatched service operation');
          if (message.messageType === 'evt') pending.onEvent(message.data.toObject());
          if (message.messageType === 'res') pending.finish(null, message.data.toObject());
          if (message.messageType === 'err') {
            const data = message.data.toObject();
            pending.finish(Object.assign(new Error(`${data.code}: ${data.msg}`), { code: data.code, retry: data.retry }));
          }
        } catch (error) { this.#failPending(error); socket.close(); }
      });
      socket.addEventListener('close', () => {
        clearTimeout(timer);
        reject(new Error('Service connection closed'));
        if (this.#socket === socket) {
          this.#socket = null;
          this.#failPending(new Error('Service connection lost; processing outcome is uncertain'));
        }
      });
    });
    try { await this.#connecting; } finally { this.#connecting = null; }
  }
  async request(operation, data, onEvent = () => {}, { timeoutMs = 0 } = {}) {
    const message = ProtocolMessage.fromObject({ id: randomUUID(), t: 'req', op: operation, d: data });
    const raw = this.communication.serialize(message);
    await this.connect();
    return new Promise((resolve, reject) => {
      let timer;
      const finish = (error, result) => {
        clearTimeout(timer); this.#pending.delete(message.requestId);
        error ? reject(error) : resolve(result);
      };
      this.#pending.set(message.requestId, { operation, onEvent, finish });
      if (timeoutMs) timer = setTimeout(() => finish(new Error(`${operation} timed out`)), timeoutMs);
      try { this.#socket.send(raw); } catch (error) { finish(error); }
    });
  }
  status() { return this.request('service.status', {}, () => {}, { timeoutMs: 1500 }); }
  #failPending(error) { for (const pending of [...this.#pending.values()]) pending.finish(error); }
  close() {
    this.#failPending(new Error('Service client closed'));
    this.#socket?.close();
  }
}
