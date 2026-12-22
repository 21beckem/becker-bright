import { copyFile, open } from 'node:fs/promises';

async function wavInfo(file) {
  const header = Buffer.alloc(4096);
  await file.read(header, 0, header.length, 0);
  if (!['RIFF', 'RF64'].includes(header.toString('ascii', 0, 4)) || header.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Expected WAV or RF64');
  let offset = 12, format, data;
  while (offset + 8 <= header.length) {
    const name = header.toString('ascii', offset, offset + 4), size = header.readUInt32LE(offset + 4);
    if (name === 'fmt ') {
      const code = header.readUInt16LE(offset + 8);
      format = { code: code === 65534 ? header.readUInt16LE(offset + 32) : code, channels: header.readUInt16LE(offset + 10), rate: header.readUInt32LE(offset + 12), bits: header.readUInt16LE(offset + 22) };
    }
    if (name === 'data') { data = offset + 8; break; }
    offset += 8 + size + (size % 2);
  }
  if (!format || data === undefined || format.code !== 3 || format.bits !== 32) throw new Error('Expected 32-bit float WAV');
  return { ...format, data };
}

export class AudioPatcher {
  static fromObject() { return new AudioPatcher(); }
  async patch(original, output, dubs) {
    if (dubs.some(dub => dub.stale)) throw new Error('Stale dubs must be reviewed and regenerated before patching');
    const sorted = [...dubs].sort((a, b) => a.start - b.start);
    for (let i = 1; i < sorted.length; i++) if (sorted[i].start < sorted[i - 1].start + sorted[i - 1].duration) throw new Error('Overlapping dub windows');
    await copyFile(original, output);
    const destination = await open(output, 'r+');
    try {
      const target = await wavInfo(destination);
      for (const dub of sorted) {
        const source = await open(dub.path, 'r');
        try {
          const info = await wavInfo(source);
          if (info.rate !== target.rate || info.channels !== 1) throw new Error('Dub WAV format mismatch');
          const frames = Math.round(dub.duration * target.rate), channels = target.channels >= 6 ? [2] : Array.from({ length: target.channels }, (_, i) => i);
          const originalBuffer = Buffer.alloc(frames * target.channels * 4), dubBuffer = Buffer.alloc(frames * 4);
          const position = target.data + Math.round(dub.start * target.rate) * target.channels * 4;
          const originalRead = (await destination.read(originalBuffer, 0, originalBuffer.length, position)).bytesRead;
          const dubRead = (await source.read(dubBuffer, 0, dubBuffer.length, info.data)).bytesRead;
          const count = Math.min(Math.floor(originalRead / (target.channels * 4)), Math.floor(dubRead / 4));
          if (!count) throw new Error('Empty dub window');
          let originalPower = 0, dubPower = 0;
          for (let i = 0; i < count; i++) { originalPower += originalBuffer.readFloatLE((i * target.channels + channels[0]) * 4) ** 2; dubPower += dubBuffer.readFloatLE(i * 4) ** 2; }
          const gain = (dub.autoGain ?? Math.max(0.25, Math.min(4, Math.sqrt(originalPower / Math.max(dubPower, 1e-12))))) * (dub.gain ?? 1);
          const fadeIn = Math.min(Math.round((dub.fadeIn ?? .02) * target.rate), count);
          const fadeOut = Math.min(Math.round((dub.fadeOut ?? .02) * target.rate), count);
          for (let i = 0; i < count; i++) {
            const position = i / target.rate + (dub.envelopeOffset ?? 0);
            const blend = dub.envelopeDuration === undefined
              ? Math.min(1, fadeIn ? i / fadeIn : 1, fadeOut ? (count - 1 - i) / fadeOut : 1)
              : Math.min(1, dub.originalFadeIn ? position / dub.originalFadeIn : 1,
                dub.originalFadeOut ? Math.max(0, dub.envelopeDuration - position - 1 / target.rate) / dub.originalFadeOut : 1);
            const voice = dubBuffer.readFloatLE(i * 4) * gain;
            for (const channel of channels) {
              const offset = (i * target.channels + channel) * 4;
              const originalSample = originalBuffer.readFloatLE(offset);
              originalBuffer.writeFloatLE(Math.max(-1, Math.min(1, originalSample * (1 - blend) + voice * blend)), offset);
            }
          }
          await destination.write(originalBuffer.subarray(0, count * target.channels * 4), 0, count * target.channels * 4, position);
        } finally { await source.close(); }
      }
    } finally { await destination.close(); }
    return output;
  }
}
