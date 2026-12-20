import { resolve } from 'node:path';
import { Configuration } from './modules/Configuration.js';
import { ApplicationServer } from './modules/ApplicationServer.js';

const args = process.argv.slice(2);
const configIndex = args.indexOf('--config');
if (configIndex >= 0 && !args[configIndex + 1]) throw new Error('--config requires a JSON path');
const configured = configIndex >= 0 ? Configuration.fromFile(resolve(args[configIndex + 1])) : Configuration.fromObject();
const configuration = args.includes('--no-python') ? Configuration.fromObject({ ...configured.values, startPython: false }) : configured;
const application = ApplicationServer.fromObject({ configuration });
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  console.log(stopping ? 'Forcing shutdown.' : 'Stopping after the active operation finishes. Signal again to force shutdown.');
  const force = stopping; stopping = true;
  application.stop({ force }).then(() => process.exit(0), error => { console.error(error); process.exit(1); });
});
application.start().catch(async error => {
  console.error(error);
  await application.stop({ force: true });
  process.exitCode = 1;
});
