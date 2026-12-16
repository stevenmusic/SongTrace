// Spotify Basic Pitch (ICASSP 2022, Apache-2.0): 88 polyphonic note/onset heads.
// We use the upstream ONNX graph locally and decode to SongTrace event objects.
import { resample, ANALYSIS_SR } from './resample.js';

const P = 88, HOP = 256, WINDOW = 43844, FRAMES = 172, TRIM = 15;
const STRIDE = WINDOW - 2 * TRIM * HOP;
const KEEP = FRAMES - 2 * TRIM;
const INPUT = 'serving_default_input_2:0', FRAME = 'StatefulPartitionedCall:1', ONSET = 'StatefulPartitionedCall:2';
const ORT = new URL('../../vendor/ort/ort.wasm.bundle.min.mjs', import.meta.url).href;
const WASM = new URL('../../vendor/ort/', import.meta.url).href;
const MODEL = new URL('../../models/basic-pitch-icassp-2022.onnx', import.meta.url).href;

export async function loadBasicPitch({ module, bytes } = {}) {
  const ort = module || await import(ORT);
  ort.env.wasm.wasmPaths = WASM;
  // Works on GitHub Pages without cross-origin isolation.
  ort.env.wasm.numThreads = 1;
  const session = await ort.InferenceSession.create(bytes || MODEL, { executionProviders: ['wasm'] });
  return {
    run: block => session.run({ [INPUT]: new ort.Tensor('float32', block, [1, WINDOW, 1]) }, [FRAME, ONSET]),
    release: () => session.release(),
  };
}

export async function basicPitch(signal, sr, model, progress = () => {}, options = {}) {
  if (!signal.length) return [];
  const x = resample(signal, sr, ANALYSIS_SR), duration = signal.length / sr;
  const windows = Math.ceil(x.length / STRIDE);
  const block = new Float32Array(WINDOW), frame = new Float32Array(windows * KEEP * P);
  const onset = new Float32Array(frame.length);
  const times = new Float64Array(windows * KEEP);
  let frames = 0;
  for (let w = 0; w < windows; w++) {
    const start = w * STRIDE - TRIM * HOP;
    block.fill(0);
    block.set(x.subarray(Math.max(0, start), Math.min(x.length, start + WINDOW)), Math.max(0, -start));
    const y = await model.run(block);
    const a = y[FRAME].data, b = y[ONSET].data;
    for (let i = 0; i < KEEP; i++) {
      const time = (start + (i + TRIM) * HOP) / ANALYSIS_SR;
      if (time >= duration) break;
      const index = (i + TRIM) * P;
      frame.set(a.subarray(index, index + P), frames * P);
      onset.set(b.subarray(index, index + P), frames * P);
      times[frames++] = time;
    }
    progress((w + 1) / windows * 0.97);
  }
  const out = decodeBasicPitch(frame, onset, times.subarray(0, frames), duration, options);
  progress(1);
  return out;
}

/** Onset gates each distinct note; a separate frame curve decides when it releases. */
export function decodeBasicPitch(frame, onset, times, duration, {
  attack = 0.46, sustain = 0.30, min = 0.055, gap = 4, inferred = false, offset = 0,
} = {}) {
  const out = [];
  const n = times.length;
  const F = (i, p) => i >= 0 && i < n ? frame[i * P + p] : 0;
  const O = (i, p) => {
    if (i < 0 || i >= n) return 0;
    const raw = onset[i * P + p];
    if (!inferred || i < 2) return raw;
    return Math.max(raw, Math.min(F(i, p) - F(i - 1, p), F(i, p) - F(i - 2, p)) * 1.6);
  };
  for (let p = 0; p < P; p++) {
    let start = -1, last = -1, weak = 0;
    const push = end => {
      const t = Math.max(0, times[start] + offset);
      const e = Math.max(t, Math.min(duration, (times[end] ?? duration) + offset));
      if (e - t >= min) out.push({ t, d: e - t, p: p + 21 });
    };
    for (let i = 0; i < n; i++) {
      const v = O(i, p);
      const peak = v >= attack && v > O(i - 1, p) && v >= O(i + 1, p)
        && Math.max(F(i, p), F(i + 1, p), F(i + 2, p), F(i + 3, p)) >= sustain;
      if (peak && (start < 0 || times[i] - times[start] >= min)) {
        if (start >= 0) push(Math.min(i, last + 1));
        start = i; last = i; weak = 0;
      } else if (start >= 0) {
        if (F(i, p) >= sustain) { last = i; weak = 0; }
        else if (++weak > gap) { push(last + 1); start = -1; }
      }
    }
    if (start >= 0) push(last + 1);
  }
  return out.sort((a, b) => a.t - b.t || a.p - b.p);
}

export const PIANO_EXPERIMENTAL = { attack: 0.55, sustain: 0.40, min: 0.07 };

/** A matched, shorter DSP envelope can trim a model's lingering release.
 * Do not extrapolate the key-up time from audio: resonance and pedal remain ambiguous.
 */
export function shortenMatchedPianoTails(modelEvents, dspEvents) {
  const byPitch = new Map();
  for (const e of dspEvents) {
    if (!byPitch.has(e.p)) byPitch.set(e.p, []);
    byPitch.get(e.p).push(e);
  }
  return modelEvents.map(e => {
    const ds = byPitch.get(e.p) || [];
    const matched = ds.filter(d => Math.abs(d.t - e.t) <= 0.045)
      .sort((a, b) => Math.abs(a.t - e.t) - Math.abs(b.t - e.t))[0];
    const end = matched ? matched.t + matched.d : 0;
    return matched && end > e.t + 0.055 && end < e.t + e.d - 0.07 ? { ...e, d: end - e.t } : e;
  });
}
