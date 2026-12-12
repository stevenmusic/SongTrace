// 原曲播放：從任意位置播放、A-B 循環、慢速（不變調）
// 使用瀏覽器內建的 <audio>，iOS Safari 預設慢速時保持音高。
export class Player {
  constructor(blob) {
    this.url = URL.createObjectURL(blob);
    const a = new Audio();
    a.preload = 'auto';
    a.src = this.url;
    a.preservesPitch = true;
    a.webkitPreservesPitch = true;
    a.mozPreservesPitch = true;
    this.audio = a;
    this.loop = null;      // [開始秒, 結束秒]
    this.stopAt = null;    // 試聽用：播到這裡停
    this.clicks = null;    // 節拍聲的拍點時間
    this.listeners = new Set();
    this._raf = 0;
    a.addEventListener('play', () => { this._startTick(); this._emit(); });
    a.addEventListener('pause', () => { this._stopClicks(); this._emit(); });
    a.addEventListener('ended', () => this._emit());
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit() { this.listeners.forEach(fn => fn()); }

  get paused() { return this.audio.paused; }
  get currentTime() { return this.audio.currentTime; }
  get duration() { return this.audio.duration || 0; }
  get rate() { return this.audio.playbackRate; }
  set rate(r) {
    this.audio.playbackRate = r;
    this.audio.defaultPlaybackRate = r;
    this._emit();
  }

  async play() {
    try { await this.audio.play(); } catch (e) { /* 使用者尚未互動時 iOS 會拒絕 */ }
  }
  pause() { this.audio.pause(); this.stopAt = null; }
  toggle() { return this.paused ? this.play() : this.pause(); }
  seek(t) { this.audio.currentTime = Math.max(0, t); this._emit(); }

  /** 從 t 秒開始播放。stopAfter：播幾秒後停；click：加上節拍聲（beats 為拍點時間） */
  playFrom(t, { stopAfter = null, clickBeats = null } = {}) {
    this.seek(t);
    this.stopAt = stopAfter ? t + stopAfter : null;
    this.clicks = clickBeats;
    this.play();
  }

  setLoop(a, b) { this.loop = a != null && b > a ? [a, b] : null; this._emit(); }

  _startTick() {
    cancelAnimationFrame(this._raf);
    const tick = () => {
      if (this.audio.paused) return;
      const t = this.audio.currentTime;
      if (this.loop && (t >= this.loop[1] || t < this.loop[0] - 0.5)) this.audio.currentTime = this.loop[0];
      if (this.stopAt != null && t >= this.stopAt) { this.pause(); return; }
      if (this.clicks) this._clickTick(t);
      this._raf = requestAnimationFrame(tick);
    };
    this._raf = requestAnimationFrame(tick);
  }

  _clickTick(t) {
    // 在每個拍點發出短促的節拍聲
    if (this._lastClickT != null && t >= this._lastClickT) {
      for (const bt of this.clicks) {
        if (bt > this._lastClickT && bt <= t + 0.01) { this._beep(); break; }
      }
    }
    this._lastClickT = t;
  }
  _beep() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      this._ac ??= new AC();
      const ac = this._ac;
      const o = ac.createOscillator(), g = ac.createGain();
      o.frequency.value = 1500;
      g.gain.setValueAtTime(0.25, ac.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.05);
      o.connect(g).connect(ac.destination);
      o.start(); o.stop(ac.currentTime + 0.06);
    } catch {}
  }
  _stopClicks() { this._lastClickT = null; cancelAnimationFrame(this._raf); }

  destroy() {
    this.pause();
    cancelAnimationFrame(this._raf);
    URL.revokeObjectURL(this.url);
    this._ac?.close?.();
    this.listeners.clear();
  }
}
