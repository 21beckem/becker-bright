import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rename, rm } from 'node:fs/promises';
import { extname } from 'node:path';

export class FFmpeg {
  constructor(ffmpeg, ffprobe) { this.ffmpeg = ffmpeg; this.ffprobe = ffprobe; }
  static fromObject({ ffmpeg = 'ffmpeg', ffprobe = 'ffprobe' } = {}) { return new FFmpeg(ffmpeg, ffprobe); }
  run(binary, args) {
    return new Promise((resolve, reject) => {
      const child = spawn(binary, args, { windowsHide: true });
      let stdout = '', stderr = '';
      child.stdout.on('data', chunk => { stdout += chunk; });
      child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-12000); });
      child.on('error', reject);
      child.on('close', code => code === 0 ? resolve(stdout) : reject(new Error(`${binary} exited ${code}: ${stderr}`)));
    });
  }
  async probe(path) {
    const output = await this.run(this.ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path]);
    return JSON.parse(output);
  }
  async write(args, output) {
    const extension = extname(output);
    const temporary = `${output}.${randomUUID()}${extension}`;
    try { await this.run(this.ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args, temporary]); await rename(temporary, output); }
    finally { await rm(temporary, { force: true }); }
    return output;
  }
  dialogueFilter(channels) { return channels >= 6 ? 'pan=mono|c0=c2' : channels === 2 ? 'pan=mono|c0=0.5*c0+0.5*c1' : 'pan=mono|c0=c0'; }
}
