import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { FFmpeg } from '../FFmpeg.js';
import { Storage } from '../Storage.js';
import { AudioPatcher } from './AudioPatcher.js';

export class AudioComposer {
  constructor(ffmpeg, storage, patcher) { Object.assign(this, { ffmpeg, storage, patcher }); }
  static fromObject({ ffmpeg = FFmpeg.fromObject(), storage = Storage.fromObject(), patcher = AudioPatcher.fromObject() } = {}) { return new AudioComposer(ffmpeg, storage, patcher); }
  static tempoFilters(speed) {
    if (!Number.isFinite(speed) || speed <= 0) throw new Error('Playback speed must be greater than zero');
    if (Math.abs(speed - 1) < 1e-12) return 'anull';
    const filters = [];
    while (speed < .5) { filters.push('atempo=0.5'); speed /= .5; }
    while (speed > 2) { filters.push('atempo=2'); speed /= 2; }
    filters.push(`atempo=${speed}`); return filters.join(',');
  }
  async prepareLevels({ source, audioTrack = 0, blocks, directory }) {
    await this.storage.ensureDirectory(directory);
    const prepared = [];
    for (const [index, block] of blocks.entries()) {
      const full = join(directory, `voice-${index}.wav`), duration = (block.sourceEnd - block.sourceStart) / block.speed;
      await this.ffmpeg.write(['-i', block.path, '-af', `atrim=start=${block.sourceStart}:end=${block.sourceEnd},asetpts=PTS-STARTPTS,${AudioComposer.tempoFilters(block.speed)},apad=whole_dur=${duration},atrim=duration=${duration}`, '-ac', '1', '-ar', '48000', '-c:a', 'pcm_f32le'], full);
      const autoGain = await this.#matchingGain(source, audioTrack, { ...block, end: block.start + duration }, full, join(directory, `level-${index}.wav`));
      prepared.push({ ...block, autoGain });
    }
    return prepared;
  }
  async #matchingGain(source, audioTrack, block, full, levelSource) {
    const probe = await this.ffmpeg.probe(source), stream = probe.streams.filter(stream => stream.codec_type === 'audio')[audioTrack];
    await this.ffmpeg.write(['-ss', String(block.start), '-i', source, '-t', String(block.end - block.start), '-map', `0:a:${audioTrack}`, '-af', stream.channels >= 6 ? 'pan=mono|c0=c2' : stream.channels === 2 ? 'pan=mono|c0=c0' : 'anull', '-ar', '48000', '-c:a', 'pcm_f32le'], levelSource);
    return Math.max(.25, Math.min(4, Math.sqrt(await AudioComposer.power(levelSource) / Math.max(await AudioComposer.power(full), 1e-12))));
  }
  async compose({ source, audioTrack = 0, start = 0, duration, blocks, directory, output }) {
    await this.storage.ensureDirectory(directory);
    const original = join(directory, 'original-window.wav');
    await this.ffmpeg.write(['-ss', String(start), '-i', source, '-t', String(duration), '-map', `0:a:${audioTrack}`, '-ar', '48000', '-c:a', 'pcm_f32le', '-rf64', 'auto'], original);
    const prepared = [];
    for (const [index, block] of blocks.entries()) {
      if (block.end <= start || block.start >= start + duration) continue;
      const trimStart = Math.max(start, block.start), trimEnd = Math.min(start + duration, block.end);
      const path = join(directory, `block-${index}.wav`);
      // Render the full block envelope before clipping a preview boundary.
      const blockDuration = block.end - block.start, full = join(directory, `full-${index}.wav`);
      await this.ffmpeg.write(['-i', block.path, '-af', `atrim=start=${block.sourceStart}:end=${block.sourceEnd},asetpts=PTS-STARTPTS,${AudioComposer.tempoFilters(block.speed)},apad=whole_dur=${blockDuration},atrim=duration=${blockDuration}`,
        '-ac', '1', '-ar', '48000', '-c:a', 'pcm_f32le'], full);
      await this.ffmpeg.write(['-ss', String(trimStart - block.start), '-i', full, '-t', String(trimEnd - trimStart), '-c:a', 'pcm_f32le'], path);
      const autoGain = block.autoGain ?? await this.#matchingGain(source, audioTrack, block, full, join(directory, `level-${index}.wav`));
      prepared.push({ start: trimStart - start, duration: trimEnd - trimStart, path, gain: block.gain,
        autoGain,
        fadeIn: Math.max(0, block.fadeIn - (trimStart - block.start)), fadeOut: Math.max(0, block.fadeOut - (block.end - trimEnd)),
        envelopeOffset: trimStart - block.start, envelopeDuration: blockDuration, originalFadeIn: block.fadeIn, originalFadeOut: block.fadeOut });
    }
    await this.patcher.patch(original, output, prepared); return output;
  }
  static async waveform(path, count = 480) {
    const samples = await AudioComposer.samples(path), frames = samples.length, result = [];
    for (let bucket = 0; bucket < count; bucket++) {
      let peak = 0;
      for (let index = Math.floor(bucket * frames / count); index < Math.floor((bucket + 1) * frames / count); index++) peak = Math.max(peak, Math.abs(samples[index]));
      result.push(Math.round(Math.min(1, peak) * 1000) / 1000);
    }
    return result;
  }
  static async power(path) { const samples = await AudioComposer.samples(path); return samples.reduce((sum, sample) => sum + sample * sample, 0) / Math.max(1, samples.length); }
  static async samples(path) {
    const data = await readFile(path);
    let offset = 12, channels, bits, format, start, size;
    while (offset + 8 <= data.length) {
      const name = data.toString('ascii', offset, offset + 4), length = data.readUInt32LE(offset + 4);
      if (name === 'fmt ') { format = data.readUInt16LE(offset + 8); channels = data.readUInt16LE(offset + 10); bits = data.readUInt16LE(offset + 22); if (format === 65534) format = data.readUInt16LE(offset + 32); }
      if (name === 'data') { start = offset + 8; size = Math.min(length, data.length - start); break; }
      offset += 8 + length + (length % 2);
    }
    if (format !== 3 || channels !== 1 || bits !== 32 || start === undefined) throw new Error('Waveform requires mono float WAV');
    return Array.from({ length: Math.floor(size / 4) }, (_, index) => data.readFloatLE(start + index * 4));
  }
}
