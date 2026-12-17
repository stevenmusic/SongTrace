// Monophonic low register tracker. Input matches the analysis worker (22,050 Hz).
import { stft } from './dsp.js';
import { resample, ANALYSIS_SR } from './resample.js';

const SR = 3150, N = 1024, HOP = 63;
function candidate(mag) {
  const peaks = [];
  let energy = 0;
  for (let k = 8; k < 180; k++) {
    const v = mag[k], a = mag[k - 1], b = mag[k + 1];
    energy += v * v;
    if (v < 1e-6 || v <= a || v < b) continue;
    const offset = 0.5 * (a - b) / (a - 2 * v + b);
    peaks.push({ hz: (k + offset) * SR / N, v: v - 0.25 * (a - b) * offset });
  }
  let p = 0, best = 0, amp = 0;
  for (const peak of peaks) {
    if (peak.hz < 29 || peak.hz > 165) continue;
    const midi = 69 + 12 * Math.log2(peak.hz / 440);
    const note = Math.round(midi);
    let score = peak.v;
    for (let h = 2; h <= 4; h++) {
      const harmonic = peaks.find(x => Math.abs(x.hz - h * peak.hz) < Math.max(2.5, h * peak.hz * 0.019));
      if (harmonic) score += Math.min(peak.v * 3, harmonic.v) * (h === 2 ? 0.72 : 0.42);
    }
    score *= (1 - 0.15 * Math.abs(midi - note)) * Math.min(1, 96 / peak.hz);
    if (score > best) { p = note; best = score; amp = peak.v; }
  }
  return { p, amp, strength: best / (Math.sqrt(energy) + 1e-9) };
}

export function trackBass(signal, beats, noMusic = [], progress) {
  if (beats.length < 2 || !signal.length) return [];
  const frames = [];
  stft(resample(signal, ANALYSIS_SR, SR), N, HOP, (_, mag) => frames.push(candidate(mag)), progress);
  const sorted = frames.map(f => f.amp).sort((a, b) => a - b);
  const floor = Math.max(0.001, sorted[Math.floor(sorted.length * 0.9)] * 0.055);
  const notes = [];
  for (let s = 0; s < beats.length * 4; s++) {
    const i = s >> 2;
    const step = ((beats[i + 1] ?? (2 * beats[i] - beats[i - 1])) - beats[i]) / 4;
    const t = beats[i] + step * (s % 4);
    if (noMusic.some(([a, b]) => t >= a && t < b)) continue;
    const votes = new Map();
    const start = Math.max(0, Math.round((t + step * 0.12) * SR / HOP));
    const end = Math.min(frames.length, Math.round((t + step * 0.94) * SR / HOP));
    for (let j = start; j < end; j++) {
      const f = frames[j];
      if (f.amp < floor || f.strength < 0.31) continue;
      votes.set(f.p, (votes.get(f.p) || 0) + 1);
    }
    const [p, count] = [...votes].sort((a, b) => b[1] - a[1])[0] || [];
    if (!p || count < 3 || count < (end - start) * 0.55) continue;
    const prev = notes.at(-1);
    const attack = frames.slice(start, end).reduce((a, f) => Math.max(a, f.amp), 0);
    const trough = frames.slice(Math.max(0, start - 5), start).reduce((a, f) => Math.min(a, f.amp), Infinity);
    if (prev && prev.p === p && prev.s + prev.d === s && attack < 2.4 * trough) prev.d++;
    else notes.push({ s, d: 1, p });
  }
  return cleanBass(notes, beats, noMusic);
}

// Reject unstable sub-beat peaks, keeping short notes supported by a clear attack.
function cleanBass(notes, beats, noMusic) {
  const out = [];
  for (let i = 0; i < notes.length; i++) {
    const n = { ...notes[i] }, next = notes[i + 1], prev = out.at(-1);
    if (next && n.d === 1 && n.s + 1 === next.s && next.d >= 2 &&
        (Math.abs(n.p - next.p) === 12 || Math.abs(n.p - next.p) === 1)) {
      next.s--; next.d++;
      continue;
    }
    // A kick can mask the first grid cell. Recover only at an empty beat.
    if (n.s % 4 === 1 && n.d >= 3 && (!prev || prev.s + prev.d < n.s) &&
        !noMusic.some(([a,b]) => beats[n.s >> 2] >= a && beats[n.s >> 2] < b)) {
      n.s--; n.d++;
    }
    out.push(n);
  }
  return out;
}

