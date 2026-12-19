import { FFmpeg } from '../FFmpeg.js';

export class MovieAssembler {
  constructor(ffmpeg) { this.ffmpeg = ffmpeg; }
  static fromObject({ ffmpeg = FFmpeg.fromObject() } = {}) { return new MovieAssembler(ffmpeg); }
  async assemble(original, patchedAudio, output, codec = 'flac', audioOrdinal = 0) {
    await this.ffmpeg.write(['-i', original, '-i', patchedAudio, '-map', '0:v?', '-map', '1:a:0', '-map', `0:a:${audioOrdinal}`, '-map', '0:s?', '-map', '0:t?', '-map_metadata', '0', '-map_chapters', '0', '-c', 'copy', '-c:a:0', codec, '-metadata:s:a:0', 'title=Edited', '-disposition:a:0', 'default', '-disposition:a:1', '0'], output);
    return output;
  }
}
