import { MessageData } from './MessageData.js';

export class ProtocolMessage {
  #version; #requestId; #messageType; #operation; #data;
  constructor(version, requestId, messageType, operation, data) {
    if (version !== 1 || typeof requestId !== 'string' || !requestId ||
        !['req', 'ack', 'evt', 'res', 'err'].includes(messageType) || typeof operation !== 'string' || !operation) throw new TypeError('Invalid protocol message');
    this.#version = version; this.#requestId = requestId; this.#messageType = messageType;
    this.#operation = operation; this.#data = data;
  }
  static fromObject({ v = 1, id, t, op, d = {} }) {
    return new ProtocolMessage(v, id, t, op, d instanceof MessageData ? d : MessageData.forMessage(op, t, d));
  }
  get requestId() { return this.#requestId; }
  get messageType() { return this.#messageType; }
  get operation() { return this.#operation; }
  get data() { return this.#data; }
  toObject() { return { v: this.#version, id: this.#requestId, t: this.#messageType, op: this.#operation, d: this.#data.toObject() }; }
}
