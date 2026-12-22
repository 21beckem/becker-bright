import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import { ProtocolMessage } from './models/ProtocolMessage.js';

export class Communication {
  constructor(validators) { this.validators = validators; }
  static fromObject({ schemaRoot = new URL('../../protocol/v1/', import.meta.url) } = {}) {
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    for (const name of ['envelope', 'service', 'stt', 'tts', 'app']) ajv.addSchema(JSON.parse(readFileSync(new URL(`${name}.schema.json`, schemaRoot), 'utf8')));
    return new Communication({ service: ajv.getSchema('service.schema.json'), stt: ajv.getSchema('stt.schema.json'), tts: ajv.getSchema('tts.schema.json'), app: ajv.getSchema('app.schema.json') });
  }
  validate(message) {
    const operation = message?.op;
    const validator = /^(app|title|library|transcript|edits|dubs|review)\./.test(operation ?? '') ? this.validators.app : message?.t === 'ack' || message?.t === 'err' || operation === 'service.status'
      ? this.validators.service : this.validators[operation?.split('.')[0]];
    if (!validator || !validator(message)) throw new TypeError(`Invalid service message: ${JSON.stringify(validator?.errors ?? [])}`);
    return message;
  }
  parse(raw) { return ProtocolMessage.fromObject(this.validate(JSON.parse(raw))); }
  serialize(message) { return JSON.stringify(this.validate(message.toObject())); }
}
