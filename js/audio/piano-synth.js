// 鋼琴伴奏試聽。音色用 ScrollScore 的 Salamander 鋼琴（salamander.js）；取樣還沒下載好（或沒網路）時先用簡單的合成音。
// 跟著原曲播放器的時間走：start(歌曲秒數) 之後，依拍點時間排程音符。
import { SalamanderPiano } from './salamander.js';

export class PianoSynth {
  constructor() {
    this.ac = null; this.timer = 0; this.notes = []; this.idx = 0; this.voices = [];
    this.sal = null; this.prepared = null; this.onStatus = () => {};
  }
  _ctx() {
    if (!this.ac) {
      // iPhone 靜音開關打開時也要有聲音（Safari 17+；ScrollScore 同樣的做法）
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* 舊版不支援 */ }
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ac = new AC();
      // 保護用的壓縮器（很多音同時彈時不爆音）
      this.out = this.ac.createDynamicsCompressor();
      this.out.threshold.value = -8; this.out.ratio.value = 6; this.out.attack.value = 0.003; this.out.release.value = 0.25;
      this.master = this.ac.createGain();
      this.master.gain.value = 0.55;
      this.master.connect(this.out);
      this.out.connect(this.ac.destination);
      this.sal = new SalamanderPiano(this.ac, this.master);
    }
    if (this.ac.state === 'suspended') this.ac.resume();
    return this.ac;
  }
  /** iOS 需要在使用者點擊時先建立聲音環境 */
  unlock() { this._ctx(); }
  get running() { return !!this.timer; }
  get usingSamples() { return !!(this.sal && this.sal.ready); }

  /** 先下載這些音用得到的鋼琴取樣（同一批只下載一次） */
  prepare(notes) {
    this._ctx();
    const sig = notes.length + ':' + (notes[0]?.t ?? 0) + ':' + (notes[notes.length - 1]?.t ?? 0);
    if (this.prepared?.sig === sig) return this.prepared.promise;
    this.onStatus('loading', 0);
    const promise = this.sal.prepare(notes, p => this.onStatus('loading', p))
      .then(() => this.onStatus('ready', 1))
      .catch(err => { this.onStatus('error', 0, err); });
    this.prepared = { sig, promise };
    return promise;
  }

  /** notes：[{ t（秒）, d（秒）, p, v（力度）, h（和聲延長到幾秒，可省略） }]，依 t 排序。from：歌曲的秒數；rate：播放速度 */
  start(notes, from, rate = 1) {
    this.stop();
    const ac = this._ctx();
    this.notes = notes; this.rate = rate;
    this.t0 = ac.currentTime + 0.08; this.from = from;
    let i = 0;
    while (i < notes.length && notes[i].t < from - 0.02) i++;
    this.idx = i;
    const pump = () => {
      const horizon = ac.currentTime + 0.6;
      while (this.idx < this.notes.length) {
        const n = this.notes[this.idx];
        const at = this.t0 + (n.t - this.from) / this.rate;
        if (at > horizon) break;
        if (at >= ac.currentTime - 0.01) {
          const h = n.h != null ? this.t0 + (n.h - this.from) / this.rate : null;
          if (!(this.sal.ready && this.sal.play(n.p, at, n.d / this.rate, n.v ?? 70, h))) this._note(n.p, at, n.d / this.rate, (n.v ?? 70) / 90);
        }
        this.idx++;
      }
    };
    pump();
    this.timer = setInterval(pump, 150);
  }
  /** 目前對應到歌曲的秒數（檢查和原曲有沒有走散） */
  songTime() { return this.ac ? this.from + (this.ac.currentTime - this.t0) * this.rate : 0; }

  stop() {
    clearInterval(this.timer); this.timer = 0;
    if (!this.ac) return;
    this.sal?.stopAll();
    const now = this.ac.currentTime;
    for (const v of this.voices) {
      try { v.g.gain.cancelScheduledValues(now); v.g.gain.setTargetAtTime(0, now, 0.03); v.oscs.forEach(o => o.stop(now + 0.2)); } catch (e) { /* 已經停了 */ }
    }
    this.voices = [];
  }

  /** 取樣還沒好時的簡單合成音 */
  _note(p, at, dur, vel) {
    const ac = this.ac;
    const f = 440 * Math.pow(2, (p - 69) / 12);
    const g = ac.createGain();
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.min(9000, f * 6 + 800);
    g.connect(lp); lp.connect(this.master);
    const amp = 0.3 * vel * (p < 48 ? 1.15 : p > 76 ? 0.8 : 1);
    const decay = Math.max(0.6, 3.2 - (p - 40) * 0.04);
    const end = at + Math.min(dur, decay * 1.5);
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(amp, at + 0.006);
    g.gain.setTargetAtTime(amp * 0.25, at + 0.006, decay / 3);
    g.gain.setTargetAtTime(0, end, 0.08);
    const oscs = [[1, 1, 'triangle'], [2, 0.35, 'sine'], [3, 0.12, 'sine'], [4, 0.05, 'sine']].map(([h, a, type]) => {
      const o = ac.createOscillator();
      o.type = type;
      o.frequency.value = f * h * (1 + (h - 1) * 0.0004);
      const og = ac.createGain();
      og.gain.value = a;
      o.connect(og); og.connect(g);
      o.start(at); o.stop(end + 0.5);
      return o;
    });
    const v = { g, oscs };
    this.voices.push(v);
    oscs[0].onended = () => { const i = this.voices.indexOf(v); if (i >= 0) this.voices.splice(i, 1); };
  }
}
