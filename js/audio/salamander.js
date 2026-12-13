// 鋼琴音色：ScrollScore 調整過的 Accurate-Salamander Grand Piano V6.2（Yamaha C5，16 層力度）。
// 取樣直接讀 ScrollScore 網站上的檔案（stevenmusic/ScrollScore 的 piano/），只下載這首曲子用得到的音與力度層，
// 下載後存在瀏覽器快取（Cache Storage），之後離線也能用。
// 播放做法照 ScrollScore 的 playPianoNote（同樣的常數）：
//   力度層選擇與相鄰層漸層混合（PIANO_XFADE，含起音對齊 xlag）、逐鍵調音（manifest.tune）、
//   音量曲線（amp_veltrack 98.5 + PIANO_VEL_CURVE）、依力度的琴槌亮度（PIANO_TONE）、每一下觸鍵的細微變化（PIANO_VARY）、
//   同音連彈換層、制音器衰減與半踏板（pianoDamperTau / pianoHalfPedalTau）、F#6 以上沒有制音器、
//   放鍵時的弦共鳴與機械聲（harmL/harmS、rel）、鋼琴 EQ（PIANO_EQ）、音樂廳殘響（hall.flac，流行曲較短的版本 PIANO_HALL_POP）。
// 沒有移植：踏板共鳴（sympa）、房間麥克風層、立體聲加寬、母帶處理（SongTrace 跟原曲混音，不需要）。
// 授權：Salamander Grand Piano V3 by Alexander Holm（CC BY 3.0）；音樂廳脈衝響應 Detmold SRIR（CC BY 4.0）。詳見 README。

export const PIANO_BASES = [
  'https://stevenmusic.github.io/ScrollScore/piano/',
  'https://raw.githubusercontent.com/stevenmusic/ScrollScore/main/piano/',
];
const CACHE_NAME = 'songtrace-piano-v1';
const NAMES = ['C', 'Cs', 'D', 'Ds', 'E', 'F', 'Fs', 'G', 'Gs', 'A', 'As', 'B'];
const noteName = m => NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
const centerFor = m => Math.max(21, Math.min(108, 21 + 3 * Math.round((m - 21) / 3)));

// ---- ScrollScore 的常數（同名、同值）----
const PIANO_GAIN = 1.5;
const PIANO_XFADE = { on: true, half: 3, exp: 1, jitter: 0.08 };
const PIANO_VARY = { presDb: 0.8, airDb: 1.0, attack: 0.2, gainDb: 0.35, damper: 0.1 };
const PIANO_VEL_CURVE = { k: 0.7, ref: 96 };
const PIANO_TONE = { presFreq: 2000, presLo: -10, presHi: 5, presV0: 45, presV1: 105, airFreq: 6500, airLo: 4, airHi: 21, airExp: 1.4, attack: 12, attackExp: 1, attackTau: 0.02 };
const PIANO_HALF_PEDAL = 0.7;
const PIANO_EQ = { mudFreq: 450, mudGain: -2, mudQ: 1.0, harshFreq: 3300, harshGain: -4.5, harshQ: 1.1 };
const PIANO_HALL = { highpass: 110, wet: 0.44 };
const PIANO_HALL_POP = { rt: 1.1, hallRt: 1.51, wetDb: -3 };
const PIANO_VERB_SEND = 0.5;
const MAX_VOICES = 64;

function velGainRaw(vel) { const v = Math.max(1, Math.min(127, vel)) / 127; return 0.015 + 0.985 * v * v; }
function velGain(vel) {
  const g = velGainRaw(vel), C = PIANO_VEL_CURVE;
  if (vel >= C.ref) return g;
  const gr = velGainRaw(C.ref);
  return gr * Math.pow(g / gr, C.k);
}
function damperTau(m) { return m <= 48 ? 0.16 - (m - 21) / 27 * 0.06 : m <= 72 ? 0.10 - (m - 48) / 24 * 0.04 : Math.max(0.045, 0.06 - (m - 72) / 16 * 0.015); }
function halfPedalTau(m) { return PIANO_HALF_PEDAL * Math.max(0.35, 1.3 - (m - 21) / 87 * 0.95); }
function toneFor(vel) {
  const T = PIANO_TONE, v = Math.max(1, Math.min(127, vel));
  const pres = T.presLo + (T.presHi - T.presLo) * Math.max(0, Math.min(1, (v - T.presV0) / (T.presV1 - T.presV0)));
  return { pres, air: T.airLo + (T.airHi - T.airLo) * Math.pow(v / 127, T.airExp), attack: T.attack * Math.pow(v / 127, T.attackExp) };
}
/** 每一下觸鍵的亂數（由音高與時間決定，同樣的播放每次一樣） */
function varyRand(m, when) {
  let x = (Math.imul(m + 1, 0x9E3779B1) ^ Math.imul(Math.round(when * 48000) | 0, 0x85EBCA6B)) >>> 0;
  const u = () => { x = (x + 0x6D2B79F5) >>> 0; let t = x; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  u.n = () => Math.max(-2.5, Math.min(2.5, Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u())));
  return u;
}

async function cachedFetch(url) {
  let cache = null;
  try { if (typeof caches !== 'undefined' && window.isSecureContext) cache = await caches.open(CACHE_NAME); } catch (e) { /* 不能用快取就直接下載 */ }
  if (cache) { try { const hit = await cache.match(url); if (hit) return hit; } catch (e) { /* 略過 */ } }
  const res = await fetch(url);
  if (res.ok && cache) { try { await cache.put(url, res.clone()); } catch (e) { /* 空間不足就算了 */ } }
  return res;
}
async function runLimited(jobs, n) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => { while (i < jobs.length) await jobs[i++](); }));
}

export class SalamanderPiano {
  constructor(ac, out) {
    this.ac = ac; this.out = out;
    this.man = null; this.base = null;
    this.buf = {};   // 'C4-v8' → AudioBuffer
    this.aux = {};   // 'harmLC4' / 'rel40' / 'hall' → AudioBuffer
    this.voices = []; this.lastByKey = {}; this.rrFlip = {};
    this.bus = null;
  }

  async loadManifest() {
    if (this.man) return true;
    for (const base of PIANO_BASES) {
      // 跟取樣一起存在快取：取樣和清單永遠是同一版，離線也能用
      try { const r = await cachedFetch(base + 'manifest.json'); if (r.ok) { this.man = await r.json(); this.base = base; return true; } } catch (e) { /* 換下一個 */ }
    }
    return false;
  }

  layerFor(vel) {
    const r = this.man.velRanges;
    for (let i = 0; i < r.length; i++) if (vel <= r[i][1] + 0.5) return i + 1;
    return r.length;
  }

  async decode(file, lenSec) {
    const res = await cachedFetch(this.base + file);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const buf = await this.ac.decodeAudioData(await res.arrayBuffer());
    const n = Math.min(buf.length, Math.round((lenSec || 1e9) * buf.sampleRate));
    if (n === buf.length) return buf;
    // 截短（省記憶體），結尾淡出
    const out = this.ac.createBuffer(buf.numberOfChannels, n, buf.sampleRate);
    const fade = Math.min(n >> 2, Math.round(0.8 * buf.sampleRate));
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = out.getChannelData(c);
      d.set(buf.getChannelData(c).subarray(0, n));
      for (let i = 0; i < fade; i++) d[n - fade + i] *= Math.pow(Math.cos(i / fade * Math.PI / 2), 2);
    }
    return out;
  }

  /** 下載這些音（[{ p, v, d（秒） }]）需要的取樣。onProgress(0~1) */
  async prepare(notes, onProgress = () => {}) {
    if (!await this.loadManifest()) throw new Error('鋼琴音色下載失敗（需要網路）');
    const need = new Map(), aux = new Set(['hall']);
    const X = PIANO_XFADE.half;
    for (const n of notes) {
      const m = Math.round(n.p), c = centerFor(m);
      // 用到的層 + 漸層混合會用到的相鄰層
      for (const v of [n.v - X, n.v, n.v + X]) {
        const L = this.layerFor(Math.max(1, Math.min(127, v)));
        const key = noteName(c) + '-v' + L;
        const len = Math.min(12, (n.d || 1) + 3);
        if (!need.has(key) || need.get(key).len < len) need.set(key, { c, L, key, len });
      }
      aux.add((n.v >= 45 ? 'harmL' : 'harmS') + noteName(c));
      aux.add('rel' + (Math.max(21, Math.min(108, m)) - 20));
    }
    const jobs = [];
    for (const p of need.values()) {
      if (this.buf[p.key] && this.buf[p.key].duration >= p.len - 0.01) continue;
      jobs.push(async () => { try { this.buf[p.key] = await this.decode('pf-' + p.key + '.flac', p.len); } catch (e) { /* 少一層就用最近的層 */ } done(); });
    }
    for (const a of aux) {
      if (this.aux[a] || !this.man.aux[a]) continue;
      jobs.push(async () => { try { this.aux[a] = await this.decode(a + '.flac'); if (a === 'hall') this.useHall(); } catch (e) { /* 沒有共鳴/殘響也能播 */ } done(); });
    }
    let k = 0;
    const done = () => onProgress(++k / jobs.length);
    if (!jobs.length) { onProgress(1); return; }
    await runLimited(jobs, /iP(hone|ad|od)/.test(navigator.userAgent) ? 6 : 10);
  }

  get ready() { return !!this.man && Object.keys(this.buf).length > 0; }

  // ---- 輸出：每個音 → EQ → 乾聲 + 音樂廳殘響 ----
  getBus() {
    if (this.bus) return this.bus;
    const ac = this.ac, E = PIANO_EQ;
    const peq = (f, g, q) => { const n = ac.createBiquadFilter(); n.type = 'peaking'; n.frequency.value = f; n.gain.value = g; n.Q.value = q; return n; };
    const mud = peq(E.mudFreq, E.mudGain, E.mudQ), harsh = peq(E.harshFreq, E.harshGain, E.harshQ);
    mud.connect(harsh); harsh.connect(this.out);
    // 殘響：送出 → 高通 → 卷積（hall.flac 載到才接上）→ 回送
    const send = ac.createGain();
    const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = PIANO_HALL.highpass;
    const conv = ac.createConvolver();
    const wet = ac.createGain(); wet.gain.value = 0;
    send.connect(hp); hp.connect(conv); conv.connect(wet); wet.connect(this.out);
    this.bus = { dry: mud, send, conv, wet };
    this.useHall();
    return this.bus;
  }
  /** 流行曲用短一點的空間（ScrollScore 非古典曲的做法）：同一份音樂廳 IR 乘上指數衰減 */
  useHall() {
    if (!this.bus || !this.aux.hall || this.bus.hallSet) return;
    const src = this.aux.hall, rate = src.sampleRate, len = src.length;
    const k = 6.9078 * (1 / PIANO_HALL_POP.rt - 1 / PIANO_HALL_POP.hallRt) / rate;
    const ir = this.ac.createBuffer(src.numberOfChannels, len, rate);
    for (let c = 0; c < src.numberOfChannels; c++) {
      const a = src.getChannelData(c), b = ir.getChannelData(c);
      for (let i = 0; i < len; i++) b[i] = a[i] * Math.exp(-k * i);
    }
    this.bus.conv.buffer = ir;
    this.bus.wet.gain.value = PIANO_HALL.wet * Math.pow(10, PIANO_HALL_POP.wetDb / 20);
    this.bus.hallSet = true;
  }
  connect(node, send) {
    const b = this.getBus();
    node.connect(b.dry);
    if (send) { const s = this.ac.createGain(); s.gain.value = send; node.connect(s); s.connect(b.send); }
  }

  sampleFor(m, L) {
    const c0 = centerFor(m);
    for (const c of [c0, c0 + (m >= c0 ? 3 : -3), c0 - (m >= c0 ? 3 : -3)]) {
      for (let d = 0; d < 16; d++) for (const l of d ? [L - d, L + d] : [L]) {
        const b = l >= 1 && l <= 16 && this.buf[noteName(c) + '-v' + l];
        if (b) return { buf: b, c, L: l };
      }
    }
    return null;
  }

  kill(v, t) {
    try { v.g.gain.cancelScheduledValues(t); v.g.gain.setTargetAtTime(0, t, 0.015); v.stop(t + 0.15); } catch (e) { /* 已經停了 */ }
    for (const r of v.rel) { try { r.stop(t); } catch (e) { /* 略過 */ } }
  }
  stopAll() {
    const t = this.ac.currentTime;
    for (const v of this.voices) this.kill(v, t);
    this.voices = []; this.lastByKey = {}; this.rrFlip = {};
  }

  oneShot(buf, when, gain, rate) {
    const s = this.ac.createBufferSource(); s.buffer = buf; s.playbackRate.value = rate;
    const g = this.ac.createGain(); g.gain.value = gain;
    s.connect(g); this.connect(g, PIANO_VERB_SEND);
    s.start(when);
    return s;
  }

  /**
   * 彈一個音。p：MIDI；when：AudioContext 時間；dur：按住幾秒；vel：力度 1~127
   * harmonyEnd：和聲延長到哪裡（換和弦的時間，AudioContext 時間）——放鍵後用半踏板延長到這裡（ScrollScore 沒有踏板記號時的做法）
   */
  play(p, when, dur, vel = 70, harmonyEnd = null) {
    if (!this.man) return false;
    const ac = this.ac, m = Math.round(p);
    const rv = varyRand(m, when), V = PIANO_VARY;
    // 力度層 + 相鄰層漸層
    let L0 = this.layerFor(vel), xf = null;
    const r = this.man.velRanges, z = r[L0 - 1], X = PIANO_XFADE;
    if (z) {
      const up = z[1] + 0.5 - vel, dn = vel - (z[0] - 0.5);
      let Lo = 0, x = 0;
      if (up < X.half && L0 < r.length) { Lo = L0 + 1; x = 0.5 * (1 - up / X.half); }
      else if (dn < X.half && L0 > 1) { Lo = L0 - 1; x = 0.5 * (1 - dn / X.half); }
      x = Math.max(0, Math.min(0.5, x + X.jitter * rv.n()));
      if (Lo && x > 0.02) xf = { L: Lo, x };
    }
    let s = this.sampleFor(m, L0);
    if (!s) return false;
    // 同一個鍵短時間內再彈、又是同一層：換相鄰層（真鋼琴每下都略有不同）
    const last = this.lastByKey[m];
    if (last && last.L === s.L && last.c === s.c && when - last.when < 2.5) {
      const flip = (this.rrFlip[m] = !this.rrFlip[m]);
      for (const l of flip ? [s.L + 1, s.L - 1] : [s.L - 1, s.L + 1]) {
        const alt = l >= 1 && l <= 16 && this.buf[noteName(s.c) + '-v' + l];
        if (alt) { s = { buf: alt, c: s.c, L: l }; xf = null; break; }
      }
    }
    let s2 = null;
    if (xf && s.L === L0) { const b = this.buf[noteName(s.c) + '-v' + xf.L]; if (b) s2 = b; }
    const rate = Math.pow(2, (m - s.c + ((this.man.tune[m] || 0) / 100)) / 12);
    const gain = PIANO_GAIN * velGain(vel) * Math.pow(10, V.gainDb * rv.n() / 20);
    const keyUp = when + Math.max(0.04, dur);
    const damperAt = harmonyEnd != null ? Math.max(harmonyEnd, keyUp) : keyUp;
    const noDamper = m >= 89;
    const tau = noDamper ? 3.0 : damperTau(m) * (1 + V.damper * rv.n());
    const bufEnd = when + s.buf.duration / rate;
    const end = Math.min(bufEnd, damperAt + tau * 7);
    // 同一個鍵再彈：前一個音被琴槌打斷
    if (last && last.end > when) this.kill(last, when);
    this.voices = this.voices.filter(v => v.end > when);
    while (this.voices.length >= MAX_VOICES) this.kill(this.voices.shift(), when);

    const tone0 = toneFor(vel);
    const tone = { pres: tone0.pres + V.presDb * rv.n(), air: tone0.air + V.airDb * rv.n(), attack: tone0.attack * (1 + V.attack * rv.n()) };
    const pres = ac.createBiquadFilter(); pres.type = 'highshelf'; pres.frequency.value = PIANO_TONE.presFreq;
    pres.gain.setValueAtTime(tone.pres + tone.attack, when); pres.gain.setTargetAtTime(tone.pres, when, PIANO_TONE.attackTau);
    const air = ac.createBiquadFilter(); air.type = 'highshelf'; air.frequency.value = PIANO_TONE.airFreq; air.gain.value = tone.air;
    const g = ac.createGain();
    g.gain.setValueAtTime(gain, when);
    // 沒有踏板、由和聲延長：半踏板（放鍵後較快衰減），換和弦時制音器落下
    if (!noDamper && damperAt > keyUp + 0.02) g.gain.setTargetAtTime(0, keyUp, halfPedalTau(m));
    if (damperAt < end) g.gain.setTargetAtTime(0, damperAt, tau);
    const src = ac.createBufferSource(); src.buffer = s.buf; src.playbackRate.value = rate;
    let src2 = null, delay = 0, off = 0;
    if (s2) {
      const ga = ac.createGain(), gb = ac.createGain();
      ga.gain.value = Math.pow(1 - xf.x, PIANO_XFADE.exp); gb.gain.value = Math.pow(xf.x, PIANO_XFADE.exp);
      src2 = ac.createBufferSource(); src2.buffer = s2; src2.playbackRate.value = rate;
      src.connect(ga); ga.connect(pres); src2.connect(gb); gb.connect(pres);
      // 起音對齊（manifest.xlag）：相鄰兩層差 1~3ms，直接疊會互相抵消
      const lags = this.man.xlag && this.man.xlag[noteName(s.c)], lo = Math.min(s.L, xf.L);
      let k = lags ? (lags[lo - 1] || 0) : 0;
      if (xf.L < s.L) k = -k;
      delay = k > 0 ? k / s2.sampleRate / rate : 0; off = k < 0 ? -k / s2.sampleRate : 0;
    } else src.connect(pres);
    pres.connect(air); air.connect(g);
    this.connect(g, PIANO_VERB_SEND);
    src.start(when); src.stop(end + 0.05);
    if (src2) { src2.start(when + delay, off); src2.stop(Math.min(end, when + s2.duration / rate) + 0.05); }
    const v = { g, end, rel: [], L: s.L, c: s.c, when, stop: t => { try { src.stop(t); } catch (e) { /* 略過 */ } try { src2 && src2.stop(t); } catch (e) { /* 略過 */ } } };
    // 制音器落下：弦共鳴 + 放鍵機械聲（按越久共鳴越小）
    if (!noDamper && damperAt < bufEnd - 0.05) {
      const held = damperAt - when, info = this.man.samples[noteName(s.c) + '-v' + s.L], d = info ? info.d : 0;
      const big = vel >= 45, hb = this.aux[(big ? 'harmL' : 'harmS') + noteName(s.c)];
      const rt = big ? (m <= 28 ? 6 : m <= 37 ? 7 : m <= 49 ? 8 : 9) : 7;
      if (hb) v.rel.push(this.oneShot(hb, damperAt, gain * Math.pow(10, (d + (big ? -4 : 0) - rt * held) / 20), rate));
      const rb = this.aux['rel' + (Math.max(21, Math.min(108, m)) - 20)];
      if (rb) v.rel.push(this.oneShot(rb, damperAt, gain * Math.pow(10, (d - 37 - 2 * held) / 20), 1));
    }
    this.lastByKey[m] = v; this.voices.push(v);
    return true;
  }
}
