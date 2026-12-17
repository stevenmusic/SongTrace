// 樂器模式假設主要聲音來自所選的樂器，不是分軌或混音內的樂器辨識。
// 直接回傳秒數，不先量化到樂譜格，便於核對原音的起音。
import { stft } from './dsp.js';
import { resample } from './resample.js';

export const INSTRUMENT_MODES = [
  { id: 'piano', label: '鋼琴' }, { id: 'drums', label: '鼓' },
  { id: 'guitar', label: '吉他' }, { id: 'bass', label: '貝斯' },
];
const PROFILES = {
  piano: { lo: 21, hi: 108, poly: 8, min: 0.065, floor: 0.12, h: 0.63, reattack: 1.28 },
  guitar: { lo: 40, hi: 88, poly: 6, min: 0.065, floor: 0.14, h: 0.69, reattack: 1.35 },
  bass: { lo: 23, hi: 67, poly: 1, min: 0.085, floor: 0.20, h: 0.72, reattack: 1.45 },
};
const PERCUSSION = { kick: 36, snare: 38, cymbal: 42, tom: 45 };

export function detectInstrument(signal, sr, mode, progress = () => {}) {
  if (!Object.hasOwn(PROFILES, mode) && mode !== 'drums') throw new Error('不支援的樂器');
  if (!signal.length || !Number.isFinite(sr) || sr <= 0) return [];
  const out = mode === 'drums'
    ? drums(signal, sr, progress)
    : pitched(signal, sr, PROFILES[mode], mode, progress);
  progress(1);
  return out;
}

function pitched(signal, sr, profile, mode, progress) {
  const duration = signal.length / sr;
  // 貝斯基音與相鄰半音相距很短：降低取樣率保留低頻解析度，不受高音伴奏主導。
  const rate = Math.min(sr, mode === 'bass' ? 5512 : 11025);
  const x = resample(signal, sr, rate);
  const n = 4096;
  const hop = Math.max(1, Math.round(rate * 0.014)), dt = hop / rate;
  const len = profile.hi - profile.lo + 1;
  const energy = new Float32Array(len);
  let inputPeak = 0;
  for (const sample of x) inputPeak = Math.max(inputPeak, Math.abs(sample));
  const pitch = new Array(len).fill(null), out = [];
  const minFrames = Math.ceil(profile.min / dt);
  const partials = new Float32Array(len * 5);
  const frequencies = Array.from({ length: len }, (_, i) => 440 * 2 ** ((profile.lo + i - 69) / 12));
  const release = (i, frame, split = false) => {
    const note = pitch[i];
    if (note && note.hold >= minFrames) {
      const t = Math.min(duration, Math.max(0, note.start * dt + (note.start ? 0.055 : 0)));
      const end = Math.min(duration, Math.max(t, (frame - 1) * dt + (split ? 0.045 : -0.065)));
      if (end - t >= profile.min * 0.65) out.push({ t, d: end - t, p: profile.lo + i });
    }
    pitch[i] = null;
  };
  const frameCount = stft(x, n, hop, (f, mag) => {
    partials.fill(0); energy.fill(0);
    const binHz = rate / n;
    // 只分配局部頻譜峰值。相鄰音共用同一峰時，不讓同一個峰變成兩個音。
    const lo = Math.max(1, Math.floor(frequencies[0] / binHz * 0.92));
    const hi = Math.min(mag.length - 2, Math.floor(Math.min(frequencies.at(-1) * 5.1, mode === 'bass' ? 750 : 4500) / binHz));
    for (let b = lo; b <= hi; b++) {
      const amp = mag[b];
      if (amp <= 1e-5 || amp <= mag[b - 1] || amp < mag[b + 1]) continue;
      const L = Math.log(mag[b - 1] + 1e-8), M = Math.log(amp), R = Math.log(mag[b + 1] + 1e-8);
      const delta = Math.max(-0.5, Math.min(0.5, 0.5 * (L - R) / (L - 2 * M + R || -1e-8)));
      const hz = (b + delta) * binHz;
      for (let h = 1; h <= 5; h++) {
        const midi = 69 + 12 * Math.log2(hz / (440 * h));
        const i = Math.round(midi) - profile.lo;
        const err = Math.abs(midi - Math.round(midi));
        if (i >= 0 && i < len && err <= 0.49) {
          const j = i * 5 + h - 1;
          partials[j] = Math.max(partials[j], amp * (1 - 0.5 * err));
        }
      }
    }
    let max = 0;
    for (let i = 0; i < len; i++) {
      const base = partials[i * 5];
      if (!base) continue;
      let strength = base;
      for (let h = 2; h <= 5; h++) strength += 0.46 / Math.sqrt(h - 1) * Math.min(base * 2, partials[i * 5 + h - 1]);
      // 衰減與低音共用的泛音。若高音夠突出（例如真正的八度雙音），仍可保留。
      let shared = 0;
      for (let h = 2; h <= 12; h++) {
        const lowerMidi = profile.lo + i - 12 * Math.log2(h), j = Math.round(lowerMidi) - profile.lo;
        if (j < 0 || j >= i || Math.abs(lowerMidi - Math.round(lowerMidi)) > 0.43) continue;
        const k = j * 5;
        if (partials[k] <= Math.max(0.008, base * 0.16)) continue;
        const lower = Math.max(partials[k], partials[k + 1] * 0.85, partials[k + 2] * 0.75);
        const width = mode === 'bass' ? 1.9 : mode === 'guitar' ? 1.32 : 1.20;
        shared = Math.max(shared, lower * profile.h * width / Math.pow(h - 1, 0.24));
      }
      const lowBias = mode === 'bass' ? 2 ** (-(i / 24)) : 1;
      energy[i] = Math.max(0, strength * (1 - Math.min(0.97, shared / base))) * lowBias;
      max = Math.max(max, energy[i]);
    }
    const min = Math.max(Math.max(1e-6, inputPeak) * 0.0075 * n, max * profile.floor);
    const qualified = [];
    for (let i = 0; i < len; i++) {
      if (energy[i] >= min * (pitch[i] ? 0.73 : 1)) qualified.push(i);
    }
    qualified.sort((a, b) => energy[b] - energy[a]);
    // Bass keeps its current note unless a stable challenger wins, avoiding octave flicker on weak attacks.
    if (mode === 'bass' && qualified.length > 1) {
      const prev = qualified.find(i => pitch[i]);
      if (prev != null && energy[prev] >= energy[qualified[0]] * 0.83) {
        qualified.splice(qualified.indexOf(prev), 1); qualified.unshift(prev);
      }
    }
    const active = new Set(qualified.slice(0, profile.poly));
    for (let i = 0; i < len; i++) {
      if (!active.has(i)) {
        if (pitch[i] && f - pitch[i].last > 2) release(i, pitch[i].last + 2);
        continue;
      }
      const old = pitch[i], value = energy[i];
      // 用短時間平均判斷第二次起音，避免把持續的同音合併，也避免把顫音切碎。
      if (old && f > old.peakFrame + 3) {
        if (value < old.valley) { old.valley = value; old.valleyFrame = f; }
        if (old.valley < old.peak * 0.74 && f >= old.valleyFrame + 2 && (f - old.valleyFrame) * dt < 0.19
          && value > old.valley * profile.reattack && value > min * 1.35) {
          release(i, old.valleyFrame, true);
          pitch[i] = { start: old.valleyFrame, last: f, hold: f - old.valleyFrame, peak: value, peakFrame: f, valley: value };
        }
      }
      const cur = pitch[i] || (pitch[i] = { start: f, last: f, hold: 0, peak: value, peakFrame: f, valley: value });
      cur.last = f; cur.hold++;
      if (value >= cur.peak) { cur.peak = value; cur.peakFrame = f; cur.valley = value; }
    }
  }, p => progress(p * 0.98));
  for (let i = 0; i < len; i++) if (pitch[i]) release(i, Math.min(frameCount, pitch[i].last + 2));
  // Pitch uses a longer analysis window. Re-locate the attack on a shorter windows'
  // rising fundamental envelope without re-quantizing the output note.
  for (const e of out) {
    const end = e.t + e.d, onset = sharpenAttack(x, rate, e);
    if (end - onset > profile.min * 0.7) { e.t = onset; e.d = end - onset; }
  }
  return out.sort((a, b) => a.t - b.t || a.p - b.p);
}

function sharpenAttack(x, sr, e) {
  const hz = 440 * 2 ** ((e.p - 69) / 12);
  const win = Math.max(96, Math.min(Math.round(sr * 0.048), Math.round(sr * 2.6 / hz)));
  const half = Math.floor(win / 2);
  const sy = new Float32Array(win), cy = new Float32Array(win);
  for (let i = 0; i < win; i++) {
    const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / win);
    sy[i] = w * Math.sin(2 * Math.PI * hz * i / sr); cy[i] = w * Math.cos(2 * Math.PI * hz * i / sr);
  }
  const hop = Math.max(1, Math.round(0.006 * sr));
  const a = Math.round(sr * (e.t - 0.095)), b = Math.round(sr * Math.min(e.t + 0.17, e.t + e.d * 0.65));
  const envelope = [];
  for (let c = a; c <= b; c += hop) {
    let re = 0, im = 0;
    for (let i = 0; i < win; i++) {
      const z = x[c - half + i] || 0;
      re += z * cy[i]; im += z * sy[i];
    }
    envelope.push(Math.hypot(re, im));
  }
  let best = 0;
  const rises = [];
  for (let i = 1; i + 1 < envelope.length; i++) {
    const sec = (a + i * hop) / sr;
    if (sec < 0) continue;
    const pre = envelope[i - 1], post = envelope[i + 1];
    const rise = post - pre;
    const score = rise * (1 - Math.min(0.55, Math.abs(sec - e.t) * 2));
    if (pre < post * 0.80 && score > 0) { best = Math.max(best, score); rises.push([sec, score]); }
  }
  return rises.find(([, score]) => score >= best * 0.67)?.[0] ?? e.t;
}

function drums(signal, sr, progress) {
  const n = 1024, hop = Math.max(1, Math.round(sr * 0.008)), dt = hop / sr;
  const bands = [[28, 148], [148, 530], [530, 3200], [3200, Math.min(10500, sr / 2)], [6500, Math.min(10500, sr / 2)]];
  const all = [], tomResonance = [], last = [0, 0, 0, 0, 0], peaks = [0, 0, 0, 0, 0];
  stft(signal, n, hop, (f, mag) => {
    const E = bands.map(([a, b]) => {
      let sum = 0;
      for (let k = Math.max(1, Math.ceil(a * n / sr)); k < Math.ceil(b * n / sr) && k < mag.length; k++) sum += mag[k] ** 2;
      return Math.sqrt(sum) * (2 / n);
    });
    const F = E.map((e, j) => {
      const v = Math.max(0, e - last[j] * 1.07);
      peaks[j] = Math.max(peaks[j], v);
      last[j] = e;
      return v;
    });
    // A tom can have broadband onset noise, then a pitched drumhead tail.
    let bodyPower = 0, bodyPeak = 0;
    for (let k = Math.ceil(148 * n / sr); k < Math.ceil(530 * n / sr) && k < mag.length; k++) {
      const power = mag[k] ** 2;
      bodyPower += power; bodyPeak = Math.max(bodyPeak, power);
    }
    tomResonance.push(bodyPower ? bodyPeak / bodyPower : 0);
    all.push(F);
  }, p => progress(p * 0.75));
  const out = [], hold = [-Infinity, -Infinity, -Infinity, -Infinity];
  let inputPeak = 0;
  for (const sample of signal) inputPeak = Math.max(inputPeak, Math.abs(sample));
  const types = ['kick', 'tom', 'snare', 'cymbal'];
  const radius = Math.max(2, Math.round(0.023 / dt)), avg = Math.max(4, Math.round(0.12 / dt));
  for (let f = 0; f < all.length; f++) {
    const a = all[f];
    for (let j = 0; j < 4; j++) {
      // Pick the metallic transient itself; nearby air/body still vet the class.
      const band = j === 3 && sr >= 16000 ? 4 : j;
      const v = a[band];
      if (f - hold[j] < Math.ceil((j === 3 ? 0.04 : 0.058) / dt) || v < Math.max(1e-7, inputPeak * 0.00085, peaks[band] * 0.095)) continue;
      let local = 0, count = 0, best = true;
      for (let d = -avg; d <= avg; d++) {
        if (!d || !all[f + d]) continue;
        const q = all[f + d][band];
        if (Math.abs(d) <= radius) { if (q > v || (q === v && d < 0)) best = false; }
        else { local += q; count++; }
      }
      if (!best || v < 3.5 * local / Math.max(1, count)) continue;
      // Use nearby evidence together: a kick's attack and body can peak on
      // different FFT frames, as can a snare's snappy high frequencies.
      const [low, body, edge, air, high] = a.map((_, k) => {
        let best = 0;
        for (let q = Math.max(0, f - radius); q < Math.min(all.length, f + radius + 1); q++) best = Math.max(best, all[q][k]);
        return best;
      });
      if (j === 0 && (low < body * 1.34 || low < edge * 0.68)) continue;
      if (j === 1 && (low > body * 1.30 || edge > body * 0.64 || (air > body * 0.45 && low > body * 0.76))) continue;
      // A light metallic hit lacks the lower head/ shell attack of a snare.
      const upperOnly = edge < air * 0.66 && Math.max(low, body) < air * 0.12;
      if (j === 2 && (low > edge * 5 || body > edge * 2.54 || air > edge * 2.4 || upperOnly)) continue;
      // Look for independent upper-band energy instead of requiring a hat to
      // dominate the simultaneous low/mid attack from a kick, tom or snare.
      const brightAttack = high > air * 0.68 && edge < air * 0.95;
      if (j === 3 && (edge > air * 0.74 || low > air * 6.0 || body > air * 2.3) && !brightAttack) continue;
      hold[j] = f;
      if (j === 1) {
        // Use the strongest resonance during the first 40 ms of decay, not
        // the noisy strike itself. Keep the original refractory timing even
        // for rejected candidates, so rejection cannot add a new tom hit.
        let resonance = 0;
        const end = Math.min(all.length, f + 1 + Math.round(0.040 / dt));
        for (let q = f; q < end; q++) resonance = Math.max(resonance, tomResonance[q]);
        if (resonance < 0.30) continue;
      }
      const type = types[j], t = Math.min(signal.length / sr, Math.max(0, (f - 1) * dt));
      out.push({ t, d: 0.065, type, p: PERCUSSION[type] });
    }
  }
  return out.sort((a, b) => a.t - b.t || a.p - b.p);
}
