// Transkun V2 No Pedal Ext; ONNX export and interval/attribute layout:
// https://huggingface.co/TuesdayCrowd/transkun-onnx/tree/b44598166715a50d863973a8ecbbdbbb392f08d6
// Upstream Yujia Yan et al.; see models/transkun-license.txt.
import { makeFFT } from './dsp.js';
import { resample } from './resample.js';

export const TK_SR = 44100;
const W = 4096, H = 1024, F = W / 2 + 1, M = 229, B = 6, K = 90, D = 256;
const EPS = 1e-5, LOG_EPS = Math.log(EPS), FRAME = H / TK_SR;
const ASSETS = 'https://huggingface.co/TuesdayCrowd/transkun-onnx/resolve/b44598166715a50d863973a8ecbbdbbb392f08d6/';
const ORT = new URL('../../vendor/ort/ort.wasm.bundle.min.mjs', import.meta.url).href;
const CACHE = 'songtrace-model-1';
const SHA = {
  'transkun.onnx': '6d6960ecbce5c3d51051ebc1ebdeec4d3018ea6cfd360fb1ae96359aa7a075a3',
  'transkun-heads.onnx': 'f609f53fbb4df0a2165f941aff1d5a1c1063ba40aaa699365448dca5d9f3544d',
  'windows.f32': 'b059ebf1e5550a8186b120ddf3f068dd9075e72338051bcd0349c1f436ddb14f',
  'freq2mels.f32': '449f2a5269cde41f6705cfde7157240ce7c8930f20b50909d57e633395bbf0f4',
};
async function bytesMatch(bytes, name) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...d].map(v => v.toString(16).padStart(2, '0')).join('') === SHA[name];
}

export function transkunMel(windows, bank) {
  if (windows.length !== W * B || bank.length !== F * M) throw new Error('鋼琴模型的頻譜資料不完整');
  // Filter triangles are sparse. Skip zero weights rather than multiplying the dense table.
  const supports = Array.from({ length: M }, () => []);
  for (let k = 0; k < F; k++) for (let m = 0; m < M; m++) {
    const w = bank[k * M + m];
    if (w) supports[m].push([k, w]);
  }
  const fft = makeFFT(W), real = new Float64Array(W), imag = new Float64Array(W), power = new Float64Array(F);
  return samples => {
    const frames = Math.ceil(samples.length / H) + 1;
    const framed = new Float32Array((frames - 1) * H + W);
    framed.set(samples, W / 2);
    let sum = 0, squares = 0;
    for (let f = 0; f < frames; f++) for (let j = 0; j < W; j++) {
      const v = framed[f * H + j]; sum += v; squares += v * v;
    }
    const n = frames * W, mean = sum / n;
    const gain = 1 / (Math.sqrt(Math.max(0, (squares - sum * mean) / (n - 1))) + 1e-8);
    const data = new Float32Array(frames * M * B);
    for (let f = 0; f < frames; f++) for (let w = 0; w < B; w++) {
      for (let j = 0; j < W; j++) real[j] = (framed[f * H + j] - mean) * gain * windows[w * W + j];
      imag.fill(0); fft(real, imag);
      for (let k = 0; k < F; k++) power[k] = (real[k] ** 2 + imag[k] ** 2) / W;
      for (let m = 0; m < M; m++) {
        let s = 0;
        for (const [k, v] of supports[m]) s += power[k] * v;
        data[(f * M + m) * B + w] = 1 - Math.log(s + EPS) / LOG_EPS;
      }
    }
    return { frames, data };
  };
}

export function transkunIntervals(scores, frames, tracks = K, resume = new Int32Array(tracks)) {
  if (frames < 1 || tracks < 1 || scores.length !== frames * frames * tracks || resume.length !== tracks) {
    throw new Error('鋼琴模型的音符區間尺寸錯誤');
  }
  // future[b,k] = best continuation from b. Skips cost zero; a positive
  // singleton at b can coexist with a longer interval that shares its endpoint.
  const best = new Float32Array(frames * tracks), jump = new Int32Array(best.length);
  const at = (b, e) => (e * frames + b) * tracks;
  for (let b = frames - 1; b >= 0; b--) {
    const row = b * tracks;
    if (b + 1 < frames) best.copyWithin(row, row + tracks, row + 2 * tracks);
    for (let e = b + 1; e < frames; e++) {
      const s = at(b, e), future = e * tracks;
      for (let k = 0; k < tracks; k++) {
        const q = best[future + k] + scores[s + k];
        if (q > best[row + k]) { best[row + k] = q; jump[row + k] = e; }
      }
    }
    for (let k = 0; k < tracks; k++) best[row + k] += Math.max(0, scores[at(b, b) + k]);
  }
  return Array.from({ length: tracks }, (_, k) => {
    const out = [];
    for (let b = Math.max(0, Math.min(frames - 1, resume[k])); b < frames;) {
      if (scores[at(b, b) + k] > 0) out.push([b, b]);
      const e = jump[b * tracks + k];
      if (e > b) out.push([b, e]);
      b = e > b ? e : b + 1;
    }
    return out;
  });
}

// E[ContinuousBernoulli(logit)] - 1/2, scaled as in the native model.
const refine = l => Math.max(-0.5, Math.min(0.5, (
  Math.abs(l) < 0.01 ? l / 12 - l ** 3 / 720 : 0.5 / Math.tanh(l / 2) - 1 / l
) / 0.99));

async function getAsset(base, name, abort) {
  const url = new URL(name, base).href;
  let cache;
  try { cache = globalThis.caches && await caches.open(CACHE); } catch {}
  const cached = await cache?.match(url).catch(() => null);
  if (cached) {
    const bytes = await cached.arrayBuffer();
    if (await bytesMatch(bytes, name)) return bytes;
    await cache.delete(url).catch(() => {});
  }
  const response = await fetch(url, { signal: abort, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error('下載 Transkun 失敗（' + response.status + '）');
  const bytes = await response.arrayBuffer();
  if (!await bytesMatch(bytes, name)) throw new Error('Transkun 模型檔校驗不符');
  if (cache) cache.put(url, new Response(bytes)).catch(() => {});
  return bytes;
}

export async function loadTranskun({ module, assetBase = ASSETS, files, abort, native = false } = {}) {
  const read = name => files ? files(name) : getAsset(assetBase, name, abort);
  const ort = module || await import(ORT);
  ort.env.wasm.numThreads = 1;
  if (!module) ort.env.wasm.wasmPaths = new URL('../../vendor/ort/', import.meta.url).href;
  const names = ['transkun.onnx', 'transkun-heads.onnx', 'windows.f32', 'freq2mels.f32'];
  const [body, head, windows, bank] = await Promise.all(names.map(read));
  const sessionOptions = native ? { executionProviders: ['cpu'], intraOpNumThreads: 4 } : { executionProviders: ['wasm'] };
  let model, heads;
  try {
    const mel = transkunMel(new Float32Array(windows), new Float32Array(bank));
    model = await ort.InferenceSession.create(body, sessionOptions);
    heads = await ort.InferenceSession.create(head, sessionOptions);
    if (!model.inputNames.includes('featuresBatch') || !model.outputNames.includes('S') ||
        !model.outputNames.includes('ctx') || !heads.outputNames.includes('ofRaw')) {
      throw new Error('Transkun 模型版本不相容');
    }
    return {
      mel,
      encode: (data, frames) => model.run({ featuresBatch: new ort.Tensor('float32', data, [1, frames, M, B]) }),
      attributes: (data, n) => heads.run({ attr: new ort.Tensor('float32', data, [n, 3 * D]) }),
      release: async () => { await Promise.allSettled([model.release(), heads.release()]); },
    };
  } catch (err) {
    await Promise.allSettled([model?.release(), heads?.release()]);
    throw err;
  }
}

export async function transkun(signal, sr, model, progress = () => {}, { segmentSeconds = 16 } = {}) {
  if (!signal.length) return [];
  if (!signal.some(v => Math.abs(v) >= 1e-5)) return [];
  const x = sr === TK_SR ? signal : resample(signal, sr, TK_SR);
  // 16 s is the reference context. The compact 8 s option caps the score
  // tensor near 43 MB instead of 172 MB, at a cost in note recall.
  const seconds = segmentSeconds === 8 ? 8 : 16;
  const segmentSize = seconds * TK_SR, pad = segmentSize / 2;
  const step = Math.ceil(pad / H), stride = step * H;
  const size = x.length + pad, segment = new Float32Array(segmentSize);
  const resume = new Int32Array(K).fill(Math.floor(pad / H));
  const tracks = Array.from({ length: K }, () => []);
  const nSegments = Math.ceil(size / stride), frameLast = Math.round(segmentSize / H);
  for (let i = 0; i < nSegments; i++) {
    segment.fill(0);
    const offset = i * stride - pad;
    const begin = Math.max(0, offset), end = Math.min(x.length, offset + segmentSize);
    if (end > begin) segment.set(x.subarray(begin, end), begin - offset);
    const { data, frames } = model.mel(segment);
    const out = await model.encode(data, frames);
    const paths = transkunIntervals(out.S.data, frames, K, resume);
    const ctx = out.ctx.data;
    const count = paths.reduce((n, p, k) => n + (k >= 2 ? p.length : 0), 0);
    const attrs = new Float32Array(count * 3 * D);
    let row = 0;
    for (let k = 2; k < K; k++) for (const [a, b] of paths[k]) {
      const ca = (k * frames + a) * D, cb = (k * frames + b) * D, dest = row++ * 3 * D;
      for (let j = 0; j < D; j++) {
        attrs[dest + j] = ctx[ca + j];
        attrs[dest + D + j] = ctx[cb + j];
        attrs[dest + 2 * D + j] = ctx[ca + j] * ctx[cb + j];
      }
    }
    // Dispose exported tensors before materializing the next segment. The core score is O(T²).
    out.S.dispose?.(); out.ctx.dispose?.();
    const prediction = count ? await model.attributes(attrs, count) : null;
    const timing = prediction?.ofRaw.data, velocities = prediction?.velLogits?.data;
    row = 0;
    for (let k = 2; k < K; k++) {
      let previousEnd = 0, lastClosed = 0;
      for (const [a, b] of paths[k]) {
        const j = row * 4, v = row++ * 128;
        const start = Math.max(previousEnd, (a + refine(timing[j])) * FRAME);
        const end = previousEnd = Math.max(start + 1e-8, (b + refine(timing[j + 1])) * FRAME);
        const onset = a > 0 || timing[j + 2] > 0, closed = b < frameLast || timing[j + 3] > 0;
        if (closed) lastClosed = b;
        const t = Math.max(0, start + offset / TK_SR), e = Math.max(t, end + offset / TK_SR);
        let velocity = 0;
        if (velocities) for (let j = 1; j < 128; j++) if (velocities[v + j] > velocities[v + velocity]) velocity = j;
        const list = tracks[k], last = list.at(-1);
        const event = { t, end: e, p: k + 19, velocity: Math.max(1, velocity), closed };
        if (last && t < last.end) {
          if (onset) list[list.length - 1] = event;
          else { last.end = Math.max(e, last.end); last.closed = closed; }
        } else if (onset) list.push(event);
      }
      resume[k] = Math.max(lastClosed - step, 0);
    }
    prediction?.ofRaw.dispose?.(); prediction?.velLogits?.dispose?.();
    progress((i + 1) / nSegments);
  }
  const duration = signal.length / sr;
  return tracks.flatMap(list => list.flatMap((event, i) => {
    if (!event.closed && i !== list.length - 1) return [];
    const d = Math.min(duration, event.end, list[i + 1]?.t ?? Infinity) - event.t;
    return d >= 0.001 ? [{ t: event.t, d, p: event.p, velocity: event.velocity }] : [];
  })).sort((a, b) => a.t - b.t || a.p - b.p);
}
