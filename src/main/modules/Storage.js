import { mkdir, readFile, writeFile, rename, rm, stat, link, mkdtemp, copyFile, constants } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

export class Storage {
  constructor(root) { this.root = resolve(root); }
  static fromObject({ root = 'work' } = {}) { return new Storage(root); }
  path(...parts) { return resolve(this.root, ...parts); }
  async ensureDirectory(path = this.root) { await mkdir(path, { recursive: true }); }
  async readJson(path) { return JSON.parse(await readFile(path, 'utf8')); }
  async readText(path) { return readFile(path, 'utf8'); }
  async copyNewFile(source, output) { await copyFile(source, output, constants.COPYFILE_EXCL); }
  async writeJson(path, value) {
    await this.ensureDirectory(dirname(path));
    const temporary = `${path}.${randomUUID()}.tmp`;
    try { await writeFile(temporary, JSON.stringify(value, null, 2)); await rename(temporary, path); }
    finally { await rm(temporary, { force: true }); }
  }
  async exists(path) { try { await stat(path); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } }
  async fileInfo(path) { const info = await stat(path); return { size: info.size, modified: info.mtimeMs }; }
  async createTemporaryDirectory(parent) { return mkdtemp(resolve(parent, '.reference-')); }
  async remove(path) { await rm(path, { force: true }); }
  async removeDirectory(path) { await rm(path, { recursive: true, force: true }); }
  async publishNewFile(temporaryPath, outputPath) { await link(temporaryPath, outputPath); }
  async writeNewJson(path, value) {
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(value, null, 2), { flag: 'wx' });
      await this.publishNewFile(temporary, path);
    } finally { await this.remove(temporary); }
  }
  async sameFile(first, second) {
    const normalize = path => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
    if (normalize(first) === normalize(second)) return true;
    try {
      const [left, right] = await Promise.all([stat(first), stat(second)]);
      return left.dev === right.dev && left.ino === right.ino;
    } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  }
}
