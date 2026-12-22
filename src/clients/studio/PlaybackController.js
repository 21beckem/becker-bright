export class PlaybackController {
  #video; #request; #onTime; #onStatus; #work; #duration = 0; #window = null; #time = 0; #token = 0; #frame; #prefetched = false;
  #operation = 'transcript.preview'; #data = () => ({}); #range = null; #label = 'Original audio';
  constructor(video, request, onTime, onStatus) {
    this.#video = video; this.#request = request; this.#onTime = onTime; this.#onStatus = onStatus;
    video.addEventListener('timeupdate', () => this.#tick());
    video.addEventListener('play', () => this.#animate());
    video.addEventListener('pause', () => { cancelAnimationFrame(this.#frame); this.#tick(); });
    video.addEventListener('ended', () => {
      if (this.#window && this.#window.start + this.#window.duration < (this.#range?.end ?? this.#duration) - .05) void this.seek(this.#window.start + this.#window.duration, true);
    });
  }
  static fromObject({ video, request, onTime, onStatus }) { return new PlaybackController(video, request, onTime, onStatus); }
  get time() { return this.#time; }
  get playing() { return !this.#video.paused; }
  configure({ operation = 'transcript.preview', data = () => ({}), range = null, label = 'Original audio' } = {}) { this.#operation = operation; this.#data = data; this.#range = range; this.#label = label; }
  async open(work, duration, time = this.#range?.start ?? 0) {
    this.close(); this.#work = work; this.#duration = duration; this.#time = 0;
    await this.seek(time);
  }
  invalidate() { this.#token++; this.#video.pause(); this.#window = null; this.#video.removeAttribute('src'); this.#video.load(); this.#onStatus('Preparing preview…'); }
  async refresh(time = this.#time) { this.invalidate(); await this.seek(time, false); }
  close() { this.#token++; this.#video.pause(); this.#window = null; cancelAnimationFrame(this.#frame); this.#video.removeAttribute('src'); this.#video.load(); }
  pause() { this.#video.pause(); }
  async toggle() {
    if (this.playing) this.pause();
    else if (this.#window) { try { await this.#video.play(); } catch (error) { this.#onStatus(error.message, true); } }
    else await this.seek(this.#time, true);
  }
  async seek(time, play = this.playing) {
    time = Math.max(this.#range?.start ?? 0, Math.min((this.#range?.end ?? this.#duration) - .001, time));
    if (!Number.isFinite(time)) return;
    if (!play) this.#video.pause();
    const token = ++this.#token;
    if (!this.#window || time < this.#window.start || time >= this.#window.start + this.#window.duration - .001) {
      this.#video.pause(); this.#onStatus('Preparing preview…');
      try {
        const window = await this.#request(this.#operation, { work: this.#work, time, ...this.#data() }, { timeoutMs: 0 });
        if (token !== this.#token) return;
        await new Promise((resolve, reject) => {
          const done = () => { cleanup(); resolve(); }, failed = () => { cleanup(); reject(new Error('The browser could not play this preview. Try seeking again.')); };
          const cleanup = () => { this.#video.removeEventListener('loadedmetadata', done); this.#video.removeEventListener('error', failed); };
          this.#video.addEventListener('loadedmetadata', done); this.#video.addEventListener('error', failed);
          this.#video.src = window.url; this.#video.load();
        });
        if (token !== this.#token) return;
        this.#window = window; this.#prefetched = false; this.#onStatus(this.#label);
      } catch (error) { if (token === this.#token) this.#onStatus(error.message, true); return; }
    }
    this.#video.currentTime = time - this.#window.start; this.#time = time; this.#onTime(time, this.playing);
    if (play) { try { await this.#video.play(); } catch { this.#onStatus('Preview ready. Press Play to start.'); } }
  }
  #animate() { this.#tick(); if (!this.#video.paused) this.#frame = requestAnimationFrame(() => this.#animate()); }
  #tick() {
    if (!this.#window) return;
    this.#time = Math.min(this.#duration, this.#window.start + this.#video.currentTime);
    if (this.#range && this.#time >= this.#range.end) { this.#time = this.#range.end; if (!this.#video.paused) this.#video.pause(); }
    this.#onTime(this.#time, this.playing);
    const end = this.#window.start + this.#window.duration;
    if (this.playing && !this.#prefetched && end < (this.#range?.end ?? this.#duration) - .01 && end - this.#time < 15) {
      this.#prefetched = true;
      void this.#request(this.#operation, { work: this.#work, time: end, ...this.#data() }, { timeoutMs: 0 }).catch(() => { this.#prefetched = false; });
    }
  }
}
