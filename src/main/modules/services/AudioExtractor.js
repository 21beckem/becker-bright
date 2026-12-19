import { FFmpeg } from '../FFmpeg.js';
import { MediaInfo } from '../models/MediaInfo.js';

export class AudioExtractor {
  constructor(ffmpeg) { this.ffmpeg = ffmpeg; }
  static fromObject({ ffmpeg = FFmpeg.fromObject() } = {}) { return new AudioExtractor(ffmpeg); }
  async extract(source, fullAudio, dialogueAudio, audioOrdinal = 0) {
    const probe = await this.ffmpeg.probe(source);
    const stream = probe.streams.filter(item => item.codec_type === 'audio')[audioOrdinal];
    if (!stream) throw new Error(`Audio track ${audioOrdinal} does not exist`);
    const info = MediaInfo.fromObject({ source, audioStreamIndex: stream.index, channels: stream.channels, channelLayout: stream.channel_layout ?? null, duration: Number(probe.format.duration) });
    await this.ffmpeg.write(['-i', source, '-map', `0:${stream.index}`, '-c:a', 'pcm_f32le', '-rf64', 'always'], fullAudio);
    await this.ffmpeg.write(['-i', source, '-map', `0:${stream.index}`, '-af', this.ffmpeg.dialogueFilter(stream.channels), '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le'], dialogueAudio);
    return info;
  }
}
