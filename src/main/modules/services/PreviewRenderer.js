import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { AudioComposer } from './AudioComposer.js';

export class PreviewRenderer {
  #ffmpeg; #storage; #windowSeconds; #composer; #pending = new Map();
  constructor(ffmpeg, storage, windowSeconds, composer) { this.#ffmpeg = ffmpeg; this.#storage = storage; this.#windowSeconds = windowSeconds; this.#composer = composer; }
  static fromObject({ ffmpeg, storage, windowSeconds = 90, composer = AudioComposer.fromObject({ ffmpeg, storage }) }) {
    if (!ffmpeg || !storage || !Number.isFinite(windowSeconds) || windowSeconds < 1) throw new TypeError('Invalid preview renderer configuration');
    return new PreviewRenderer(ffmpeg, storage, windowSeconds, composer);
  }
  async info(title) {
    const probe = await this.#ffmpeg.probe(title.input);
    const duration = Number(probe.format?.duration), audio = probe.streams.filter(stream => stream.codec_type === 'audio')[title.track];
    if (!probe.streams.some(stream => stream.codec_type === 'video') || !audio || !Number.isFinite(duration) || duration <= 0) throw new Error('The title needs a readable video and its selected audio track');
    return { duration, name: title.toObject().name, work: title.work };
  }
  async render(title, time, composition = null) {
    const info = await this.info(title);
    if (!Number.isFinite(time) || time < 0 || time >= info.duration) throw new RangeError('Preview position is outside the movie');
    const start = Math.floor(time / this.#windowSeconds) * this.#windowSeconds;
    const duration = Math.min(this.#windowSeconds, info.duration - start);
    const source = await this.#storage.fileInfo(title.input);
    const identity = [title.track, start, duration, source.size, source.modified];
    const id = composition === null ? `original-${title.track}-${Math.round(start * 1000)}-${Math.round(duration * 1000)}-${source.size}-${Math.round(source.modified)}`
      : `composed-${createHash('sha256').update(JSON.stringify([1, identity, composition])).digest('hex')}`;
    const directory = join(title.work, 'previews'), output = join(directory, `${id}.mp4`);
    if (!this.#pending.has(output)) this.#pending.set(output, (async () => {
      if (await this.#storage.exists(output)) return;
      await this.#storage.ensureDirectory(directory);
      let temporary;
      try {
      if (composition !== null) {
        temporary = await this.#storage.createTemporaryDirectory(directory);
        await this.#composer.compose({ source: title.input, audioTrack: title.track, start, duration, blocks: composition, directory: temporary, output: join(temporary, 'composed.wav') });
      }
      await this.#ffmpeg.write(['-ss', String(start), '-i', title.input, ...(temporary ? ['-i', join(temporary, 'composed.wav')] : []), '-t', String(duration), '-map', '0:v:0', '-map', temporary ? '1:a:0' : `0:a:${title.track}`,
        '-vf', 'scale=960:540:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22',
        '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', '-ar', '48000', '-movflags', '+faststart'], output);
      const probe = await this.#ffmpeg.probe(output);
      if (!probe.streams.some(stream => stream.codec_type === 'video') || !probe.streams.some(stream => stream.codec_type === 'audio')) {
        await this.#storage.remove(output); throw new Error('Preview rendering produced an invalid movie');
      }
      } finally { if (temporary) await this.#storage.removeDirectory(temporary); }
    })().finally(() => this.#pending.delete(output)));
    await this.#pending.get(output);
    return { start, duration, movieDuration: info.duration, url: `/media?key=preview&id=${id}&work=${encodeURIComponent(title.work)}` };
  }
}
