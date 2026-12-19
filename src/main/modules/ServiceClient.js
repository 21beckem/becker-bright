import { randomUUID } from 'node:crypto';
import { Communication } from './Communication.js';

export class ServiceClient {
  constructor(url, communication) { this.url = url; this.communication = communication; }
  static fromObject({ url, communication = Communication.fromObject() }) { return new ServiceClient(url, communication); }
  async request(operation, data, onEvent = () => {}) {
    const id = randomUUID();
    const request = this.communication.validate({ v: 1, id, t: 'req', op: operation, d: data });
    const socket = new WebSocket(this.url);
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error, result) => { if (settled) return; settled = true; socket.close(); error ? reject(error) : resolve(result); };
      socket.addEventListener('open', () => socket.send(JSON.stringify(request)));
      socket.addEventListener('message', async event => {
        try {
          const message = await this.communication.validate(JSON.parse(event.data));
          if (message.id !== id || message.op !== operation) throw new Error('Mismatched service response');
          if (message.t === 'evt') onEvent(message.d);
          if (message.t === 'res') finish(null, message.d);
          if (message.t === 'err') finish(new Error(`${message.d.code}: ${message.d.msg}`));
        } catch (error) { finish(error); }
      });
      socket.addEventListener('error', () => finish(new Error(`Service connection failed: ${this.url}`)));
      socket.addEventListener('close', () => { if (!settled) finish(new Error('Service connection closed before result')); });
    });
  }
}
