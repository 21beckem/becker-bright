import { resolve } from 'node:path';
import { DubStudioFixture } from './DubStudioFixture.js';
import { ApplicationServer } from '../../modules/ApplicationServer.js';

const fixture = await DubStudioFixture.fromObject({ directory: resolve('work/dub-smoke') }).start({ port: 8794 });
const server = ApplicationServer.fromObject({ configuration: fixture.configuration, orchestrator: fixture.orchestrator,
  processManager: { async start() {}, async stop() {}, async status() { return {}; } } });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { void server.stop().then(() => process.exit(0)); });
await server.start();
