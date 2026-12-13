// 速度估計與拍點追蹤（動態規劃法，參考 Ellis 2007 的公開演算法自行實作）

/** 拍點強度前處理：減掉區域平均、只留正值、除以標準差 */
export function normalizeOnset(onset, fps) {
  const n = onset.length;
  const w = Math.round(fps * 0.4);
  const out = new Float32Array(n);
  let sum = 0;
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + onset[i];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - w), b = Math.min(n, i + w + 1);
    out[i] = Math.max(0, onset[i] - (pre[b] - pre[a]) / (b - a));
    sum += out[i] * out[i];
  }
  const sd = Math.sqrt(sum / n) || 1;
  for (let i = 0; i < n; i++) out[i] /= sd;
  return out;
}

/** 回傳拍長（以格為單位，可為小數） */
export function estimateTempo(o, fps, { minBpm = 55, maxBpm = 200, centerBpm = 110 } = {}) {
  const minLag = Math.floor(fps * 60 / maxBpm), maxLag = Math.ceil(fps * 60 / minBpm);
  const n = o.length;
  const ac = new Float64Array(maxLag * 2 + 2);
  for (let lag = 1; lag < ac.length; lag++) {
    let s = 0;
    for (let i = lag; i < n; i++) s += o[i] * o[i - lag];
    ac[lag] = s / (n - lag);
  }
  let best = -Infinity, bestLag = minLag;
  const score = new Float64Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = 60 * fps / lag;
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / centerBpm) / 0.6, 2));
    // 也參考半拍的週期（八分音符），讓速度不容易被判成一半
    score[lag] = prior * (ac[lag] + 0.25 * (ac[Math.round(lag / 2)] || 0));
    if (score[lag] > best) { best = score[lag]; bestLag = lag; }
  }
  // 拋物線內插
  const a = score[bestLag - 1] || 0, b = score[bestLag], c = score[bestLag + 1] || 0;
  const p = (a - 2 * b + c) ? 0.5 * (a - c) / (a - 2 * b + c) : 0;
  return bestLag + Math.max(-0.5, Math.min(0.5, p));
}

/** 動態規劃找拍點，回傳拍點所在的格數（整數陣列） */
export function trackBeats(o, period, { tightness = 100 } = {}) {
  const n = o.length;
  // 用高斯平滑過的拍點強度當作局部分數
  const sigma = period / 32;
  const half = Math.ceil(sigma * 3);
  const local = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = -half; k <= half; k++) {
      const j = i + k;
      if (j >= 0 && j < n) s += o[j] * Math.exp(-0.5 * (k / sigma) ** 2);
    }
    local[i] = s;
  }
  const score = new Float64Array(n), back = new Int32Array(n).fill(-1);
  const lo = Math.round(period * 2), hi = Math.max(1, Math.round(period / 2));
  for (let t = 0; t < n; t++) {
    let best = -Infinity, arg = -1;
    for (let p = t - lo; p <= t - hi; p++) {
      if (p < 0) continue;
      const v = score[p] - tightness * Math.log((t - p) / period) ** 2;
      if (v > best) { best = v; arg = p; }
    }
    score[t] = local[t] + (arg >= 0 ? Math.max(0, best) : 0);
    back[t] = arg >= 0 && best > 0 ? arg : -1;
  }
  // 從最後一個夠強的局部最大值往回追
  let maxS = 0;
  for (let t = 0; t < n; t++) if (score[t] > maxS) maxS = score[t];
  let last = n - 1;
  const tail = Math.max(0, n - Math.round(period * 2));
  let bestTail = -Infinity;
  for (let t = tail; t < n; t++) if (score[t] > bestTail) { bestTail = score[t]; last = t; }
  const beats = [];
  for (let t = last; t >= 0; t = back[t]) { beats.push(t); if (back[t] < 0) break; }
  beats.reverse();
  return trimBeats(beats, local);
}

/** 去掉開頭和結尾太弱（例如靜音）的拍點 */
function trimBeats(beats, local) {
  if (beats.length < 4) return beats;
  let s = 0;
  for (const b of beats) s += local[b] * local[b];
  const thr = 0.5 * Math.sqrt(s / beats.length);
  let a = 0, z = beats.length - 1;
  while (a < z && local[beats[a]] < thr) a++;
  while (z > a && local[beats[z]] < thr) z--;
  return beats.slice(a, z + 1);
}

/**
 * 完整流程：回傳拍點時間（秒）與 BPM。
 * 開頭／結尾若還有聲音但沒有拍點，依拍長往外補上，讓前奏與尾奏也有小節。
 */
export function detectBeats(feat) {
  const fps = feat.onsetRate;
  const o = normalizeOnset(feat.onset, fps);
  const period = estimateTempo(o, fps);
  let frames = trackBeats(o, period);
  let times = smoothBeats(frames.map(f => f / fps));
  if (times.length < 2) {
    times = [];
    for (let t = 0; t < feat.duration; t += period / fps) times.push(t);
  }
  const ibi = median(diff(times)) || period / fps;
  // 往前補
  const soundStart = firstSound(feat), soundEnd = lastSound(feat);
  while (times[0] - ibi >= Math.max(0, soundStart - ibi * 0.5)) times.unshift(times[0] - ibi);
  while (times[times.length - 1] + ibi <= soundEnd) times.push(times[times.length - 1] + ibi);
  return { times: times.map(t => Math.round(t * 1000) / 1000), bpm: bpmOf(times) };
}

/**
 * 拍點以格為單位（約 23 毫秒）且會隨鼓點左右晃動。
 * 用前後幾拍做局部直線回歸，把拍點拉回平穩的節拍格線（仍保留漸快漸慢）。
 */
export const SMOOTH = { win: 4, mix: 1 };
function smoothBeats(times) {
  const n = times.length, W = SMOOTH.win;
  if (n < 2 * W + 1 || !W) return times;
  return times.map((t, i) => {
    const a = Math.max(0, Math.min(n - 2 * W - 1, i - W)), b = a + 2 * W;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    const m = b - a + 1;
    for (let j = a; j <= b; j++) { sx += j; sy += times[j]; sxx += j * j; sxy += j * times[j]; }
    const k = (m * sxy - sx * sy) / (m * sxx - sx * sx);
    const fit = (sy - k * sx) / m + k * i;
    // 偏離太多（可能是真的變速或停頓）就不動
    if (Math.abs(fit - t) > 0.25 * k) return t;
    return t + SMOOTH.mix * (fit - t);
  });
}

/** BPM：拍點時間對拍數做線性回歸（比中位數準） */
export function bpmOf(times) {
  const n = times.length;
  if (n < 2) return 0;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sx += i; sy += times[i]; sxx += i * i; sxy += i * times[i]; }
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  return Math.round(600 / slope) / 10;
}

function firstSound(feat) {
  const thr = maxOf(feat.rms) * 0.08;
  for (let i = 0; i < feat.rms.length; i++) if (feat.rms[i] > thr) return i / feat.chromaRate;
  return 0;
}
function lastSound(feat) {
  const thr = maxOf(feat.rms) * 0.08;
  for (let i = feat.rms.length - 1; i >= 0; i--) if (feat.rms[i] > thr) return i / feat.chromaRate;
  return feat.duration;
}
const maxOf = a => { let m = 0; for (const v of a) if (v > m) m = v; return m; };
export const diff = a => a.slice(1).map((v, i) => v - a[i]);
export function median(a) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[s.length >> 1];
}
