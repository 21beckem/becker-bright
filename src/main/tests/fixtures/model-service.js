import http from 'node:http';
import { writeFileSync } from 'node:fs';
import { WebSocketServer } from 'ws';

const [name, port, recordPath] = process.argv.slice(2);
let active = null, connections = 0;
const server = http.createServer();
const ws = new WebSocketServer({ server });
ws.on('connection', connection => {
  connections++;
  writeFileSync(recordPath, JSON.stringify({ pid: process.pid, connections }));
  connection.on('message', raw => {
    const message = JSON.parse(String(raw));
    const send = (t, d) => { if (connection.readyState === 1) connection.send(JSON.stringify({ ...message, t, d })); };
    if (message.op === 'service.status') send('res', { service: name, instance: `fixture-${process.pid}`, state: active ? 'busy' : 'ready', ops: [`${name}.${name === 'stt' ? 'transcribe' : 'generate'}`], active });
    else if (active) send('err', { code: 'BUSY', msg: 'Busy', retry: true });
    else {
      active = message.id;
      send('ack', {}); send('evt', { phase: 'transcribing' });
      setTimeout(() => {
        writeFileSync(message.d.out, JSON.stringify({ schema_version: 1, segments: [{ id: 'seg-0', start: 0, end: 1, text: 'Test.', words: [] }] }));
        send('res', { out: message.d.out, segments: 1, duration: 1, lang: 'en' }); active = null;
      }, 150);
    }
  });
});
server.listen(Number(port), '127.0.0.1');
