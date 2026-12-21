export class PlaybackController {
  #video; #request; #onTime; #onStatus; #work; #duration = 0; #window = null; #time = 0; #token = 0; #frame; #prefetched = false;
  constructor(video, request, onTime, onStatus) {
    this.#video = video; this.#request = request; this.#onTime = onTime; this.#onStatus = onStatus;
    video.addEventListener('timeupdate', () => this.#tick());
    video.addEventListener('play', () => this.#animate());
    video.addEventListener('pause', () => { cancelAnimationFrame(this.#frame); this.#tick(); });
    video.addEventListener('ended', () => {
      if (this.#window && this.#window.start + this.#window.duration < this.#duration - .05) void this.seek(this.#window.start + this.#window.duration, true);
    });
  }
  static fromObject({ video, request, onTime, onStatus }) { return new PlaybackController(video, request, onTime, onStatus); }
  get time() { return this.#time; }
  get playing() { return !this.#video.paused; }
  async open(work, duration) {
    this.close(); this.#work = work; this.#duration = duration; this.#time = 0;
    await this.seek(0);
  }
  close() { this.#token++; this.#video.pause(); this.#window = null; cancelAnimationFrame(this.#frame); this.#video.removeAttribute('src'); this.#video.load(); }
  pause() { this.#video.pause(); }
  async toggle() {
    if (this.playing) this.pause();
    else if (this.#window) { try { await this.#video.play(); } catch (error) { this.#onStatus(error.message, true); } }
    else await this.seek(this.#time, true);
  }
  async seek(time, play = this.playing) {
    time = Math.max(0, Math.min(this.#duration - .001, time));
    if (!Number.isFinite(time)) return;
    const token = ++this.#token;
    if (!this.#window || time < this.#window.start || time >= this.#window.start + this.#window.duration - .001) {
      this.#video.pause(); this.#onStatus('Preparing original preview…');
      try {
        const window = await this.#request('transcript.preview', { work: this.#work, time }, { timeoutMs: 0 });
        if (token !== this.#token) return;
        await new Promise((resolve, reject) => {
          const done = () => { cleanup(); resolve(); }, failed = () => { cleanup(); reject(new Error('The browser could not play this preview. Try seeking again.')); };
          const cleanup = () => { this.#video.removeEventListener('loadedmetadata', done); this.#video.removeEventListener('error', failed); };
          this.#video.addEventListener('loadedmetadata', done); this.#video.addEventListener('error', failed);
          this.#video.src = window.url; this.#video.load();
        });
        if (token !== this.#token) return;
        this.#window = window; this.#prefetched = false; this.#onStatus('Original audio');
      } catch (error) { if (token === this.#token) this.#onStatus(error.message, true); return; }
    }
    this.#video.currentTime = time - this.#window.start; this.#time = time; this.#onTime(time, this.playing);
    if (play) { try { await this.#video.play(); } catch { this.#onStatus('Preview ready. Press Play to start.'); } }
  }
  #animate() { this.#tick(); if (!this.#video.paused) this.#frame = requestAnimationFrame(() => this.#animate()); }
  #tick() {
    if (!this.#window) return;
    this.#time = Math.min(this.#duration, this.#window.start + this.#video.currentTime);
    this.#onTime(this.#time, this.playing);
    const end = this.#window.start + this.#window.duration;
    if (this.playing && !this.#prefetched && end < this.#duration - .01 && end - this.#time < 15) {
      this.#prefetched = true;
      void this.#request('transcript.preview', { work: this.#work, time: end }, { timeoutMs: 0 }).catch(() => { this.#prefetched = false; });
    }
  }
}
