import { spawn } from 'node:child_process';

export class ServiceProcessManager {
  #descriptors; #clients; #children = new Map(); #states = new Map(); #timeout; #cwd; #log; #stopping = false;
  constructor(descriptors, clients, timeout, cwd, log) {
    this.#descriptors = descriptors; this.#clients = clients; this.#timeout = timeout; this.#cwd = cwd; this.#log = log;
  }
  static fromObject({ descriptors = [], clients, timeoutMs = 60000, cwd = process.cwd(), log = console.log }) {
    return new ServiceProcessManager(descriptors, clients, timeoutMs, cwd, log);
  }
  async #check(name) {
    const status = await this.#clients[name].status();
    if (status.service !== name) throw new Error(`Expected ${name}, received ${status.service}`);
    if (status.state !== 'ready' && status.state !== 'busy') throw new Error(`${name} is ${status.state}`);
    return status;
  }
  async start(enabled = true) {
    this.#stopping = false;
    await Promise.all(this.#descriptors.map(async descriptor => {
      const { name } = descriptor;
      this.#states.set(name, { state: 'loading', owned: false });
      try {
        try {
          const status = await this.#check(name);
          this.#states.set(name, { ...status, owned: false });
          return;
        } catch { if (!enabled) { this.#states.set(name, { state: 'offline', owned: false }); return; } }
        if (this.#stopping) return;
        const child = spawn(descriptor.executable, descriptor.args, { cwd: this.#cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        this.#children.set(name, child);
        this.#states.set(name, { state: 'loading', owned: true });
        let failure;
        child.stdout.on('data', chunk => this.#log(`[${name}] ${String(chunk).trimEnd()}`));
        child.stderr.on('data', chunk => this.#log(`[${name}] ${String(chunk).trimEnd()}`));
        child.on('error', error => { failure = error; this.#states.set(name, { state: 'error', owned: true, error: error.message }); });
        child.on('exit', (code, signal) => {
          failure = new Error(`${name} exited (${signal ?? code})`);
          this.#states.set(name, { state: this.#stopping ? 'stopped' : 'error', owned: true, error: failure.message });
        });
        const deadline = Date.now() + this.#timeout;
        while (!this.#stopping && Date.now() < deadline) {
          if (failure) throw failure;
          try {
            const status = await this.#check(name);
            if (failure) throw failure;
            this.#states.set(name, { ...status, owned: true });
            return;
          } catch { if (failure) throw failure; }
          await new Promise(resolve => setTimeout(resolve, 200));
        }
        throw new Error(`${name} did not become ready before the startup timeout`);
      } catch (error) { this.#states.set(name, { state: 'error', owned: this.#children.has(name), error: `${error.message}. Check the Python environment and configured service URL.` }); }
    }));
  }
  async status() {
    return Object.fromEntries(await Promise.all(Object.entries(this.#clients).map(async ([name]) => {
      const saved = this.#states.get(name) ?? { state: 'loading', owned: false };
      try { return [name, { ...await this.#check(name), owned: saved.owned }]; }
      catch (error) { return [name, { ...saved, state: ['loading', 'error', 'stopped'].includes(saved.state) ? saved.state : 'offline', error: saved.error ?? error.message }]; }
    })));
  }
  async stop() {
    this.#stopping = true;
    for (const client of Object.values(this.#clients)) client.close();
    await Promise.all([...this.#children.values()].map(child => new Promise(resolve => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) { resolve(); return; }
      const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 3000);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
      if (process.platform === 'win32') {
        const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        killer.once('error', () => child.kill());
      } else child.kill();
    })));
    this.#children.clear();
  }
}
