import { mkdir, readFile, writeFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

export class Storage {
  constructor(root) { this.root = resolve(root); }
  static fromObject({ root = 'work' } = {}) { return new Storage(root); }
  path(...parts) { return resolve(this.root, ...parts); }
  async ensureDirectory(path = this.root) { await mkdir(path, { recursive: true }); }
  async readJson(path) { return JSON.parse(await readFile(path, 'utf8')); }
  async writeJson(path, value) {
    await this.ensureDirectory(dirname(path));
    const temporary = `${path}.${randomUUID()}.tmp`;
    try { await writeFile(temporary, JSON.stringify(value, null, 2)); await rename(temporary, path); }
    finally { await rm(temporary, { force: true }); }
  }
  async exists(path) { try { await stat(path); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } }
}
