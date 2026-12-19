export class MediaInfo {
  constructor(source, audioStreamIndex, channels, channelLayout, duration) {
    Object.assign(this, { source, audioStreamIndex, channels, channelLayout, duration });
  }
  static fromObject(value) {
    if (!value || typeof value.source !== 'string' || !Number.isInteger(value.audioStreamIndex) || !Number.isInteger(value.channels)) throw new TypeError('Invalid media info');
    return new MediaInfo(value.source, value.audioStreamIndex, value.channels, value.channelLayout, value.duration);
  }
  toObject() { return { ...this }; }
}
