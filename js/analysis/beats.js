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

export const TEMPO = { minBpm: 40, maxBpm: 240, centerBpm: 110, draftBpm: 120 };

/** 保留不同速度的候選；拍點的半速／倍速，往往不是單靠起音能決定。 */
export function tempoCandidates(o, fps, { minBpm = TEMPO.minBpm, maxBpm = TEMPO.maxBpm, centerBpm = TEMPO.centerBpm } = {}) {
  const minPeriod = fps * 60 / maxBpm, maxPeriod = fps * 60 / minBpm;
  const minLag = Math.max(1, Math.floor(minPeriod)), maxLag = Math.min(o.length - 2, Math.ceil(maxPeriod));
  const n = o.length;
  const sumSquares = o.reduce((sum, v) => sum + v * v, 0);
  if (maxLag < minLag || !sumSquares) return [];
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + o[i];
  const mean = prefix[n] / n;
  const variance = sumSquares / n - mean * mean;
  if (variance <= 1e-12) return [];
  const ac = new Float64Array(maxLag + 2);
  for (let lag = 1; lag < ac.length && lag < n; lag++) {
    let s = 0;
    for (let i = lag; i < n; i++) s += o[i] * o[i - lag];
    ac[lag] = s / (n - lag);
  }
  const score = new Float64Array(maxLag + 2);
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    if (!lag) continue;
    const bpm = 60 * fps / lag;
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / centerBpm) / 0.6, 2));
    score[lag] = prior * (ac[lag] + 0.25 * (ac[Math.round(lag / 2)] || 0));
  }
  const peaks = [];
  for (let lag = minLag; lag <= maxLag; lag++) {
    const a = score[lag - 1], b = score[lag], c = score[lag + 1];
    if (b <= 0 || (b < a && lag > minLag) || (b < c && lag < maxLag)) continue;
    const den = a - 2 * b + c;
    const p = den < 0 ? 0.5 * (a - c) / den : 0;
    const period = Math.max(minPeriod, Math.min(maxPeriod, lag + Math.max(-0.5, Math.min(0.5, p))));
    // 此處用去平均的相關係數；非負起音強度的平均值本身不等於週期性。
    const count = n - lag;
    const meanProduct = (prefix[n] - prefix[lag]) * prefix[count] / (count * count);
    const periodicity = Math.max(0, Math.min(1, (ac[lag] - meanProduct) / variance));
    peaks.push({ period, bpm: 60 * fps / period, score: b, periodicity });
  }
  return peaks.sort((a, b) => b.score - a.score);
}

/** 相容的單一拍長估計；無證據時只回傳編輯用格線的拍長。 */
export function estimateTempo(o, fps, options) {
  return tempoCandidates(o, fps, options)[0]?.period ?? fps * 60 / TEMPO.draftBpm;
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

export const HALF = { minBpm: 52, ratio: 1.7, side: 1.3, kickRatio: 1.1, minBeats: 32, minBlocks: 4, agree: 0.6 };
/**
 * 檢查是不是半速：每拍附近的「小鼓」（全頻減低頻的起音）與「大鼓」（低頻起音）強度，依拍子位置（除以 4 的餘數）平均。
 * 小鼓集中在其中一個位置 a（比 a+2 強很多），大鼓在 a+2 比 a 強 → 回傳 a（真正的拍子是 a、a+2…）；否則回傳 null。
 */
function halfTimeCheck(feat, frames, fps) {
  if (frames.length < HALF.minBeats) return null;
  const on = normalizeOnset(feat.onset, fps), lo = normalizeOnset(feat.lowOnset, fps);
  const w = Math.max(1, Math.round(fps * 0.035));
  const sn = [0, 0, 0, 0], kk = [0, 0, 0, 0], per = [];
  frames.forEach((f, i) => {
    let a = 0, b = 0;
    for (let k = Math.max(0, f - w); k <= Math.min(on.length - 1, f + w); k++) { a = Math.max(a, on[k] - lo[k]); b = Math.max(b, lo[k]); }
    per.push(Math.max(0, a));
    sn[i % 4] += Math.max(0, a); kk[i % 4] += b;
  });
  let top = 0;
  for (let p = 1; p < 4; p++) if (sn[p] > sn[top]) top = p;
  const opp = (top + 2) % 4, side = Math.max(sn[(top + 1) % 4], sn[(top + 3) % 4]);
  // 一般速度：小鼓在 1、3 位置一樣強（2、4 拍）；半速：只有一個位置特別強
  if (!(sn[top] > HALF.ratio * sn[opp] && sn[top] > HALF.side * side && kk[opp] > HALF.kickRatio * kk[top])) return null;
  // 還要整首穩定：每 16 拍一段，多數段落都是同一個位置最強（巴薩諾瓦、爵士吉他的重音會換位置，不能減半）
  let blocks = 0, agree = 0;
  for (let s = 0; s + 16 <= per.length; s += 16) {
    const p = [0, 0, 0, 0];
    for (let i = s; i < s + 16; i++) p[i % 4] += per[i];
    let t = 0; for (let k = 1; k < 4; k++) if (p[k] > p[t]) t = k;
    blocks++;
    if (t === top && p[t] > HALF.ratio * p[(t + 2) % 4]) agree++;
  }
  if (blocks < HALF.minBlocks || agree < HALF.agree * blocks) return null;
  return top % 2;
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
  const candidates = tempoCandidates(o, fps);
  const top = candidates[0];
  // 需要至少數個週期與重複起音。完全沒有規律時仍保留可編輯的格線，但不當作量到的速度。
  let support = 0;
  if (top) for (const v of o) if (v > 0.8) support++;
  let reliable = !!top && top.periodicity >= 0.12 && o.length >= top.period * 3 && support >= 4;
  let period = top?.period ?? fps * 60 / TEMPO.draftBpm;
  let frames = top ? trackBeats(o, period) : [];
  // 慢歌常被判成兩倍速（70 → 140）。用鼓聲判斷：真正的速度下小鼓打在 2、4 拍（每兩拍一次）；
  // 如果小鼓每「四拍」才一次、大鼓在另外兩拍，代表拍子算太密，速度減半
  const half = reliable ? halfTimeCheck(feat, frames, fps) : null;
  if (half != null && 60 * fps / (period * 2) >= HALF.minBpm) {
    period *= 2;
    frames = frames.filter((_, i) => (i - half) % 2 === 0);
  }
  let times = smoothBeats(frames.map(f => f / fps));
  if (times.length < 2) {
    reliable = false;
    times = [];
    for (let t = 0; t < feat.duration; t += period / fps) times.push(t);
    if (!times.length) times.push(0);
  }
  const ibi = median(diff(times)) || period / fps;
  // 往前補
  const soundStart = firstSound(feat), soundEnd = lastSound(feat);
  while (times[0] - ibi >= Math.max(0, soundStart - ibi * 0.5)) times.unshift(times[0] - ibi);
  while (times[times.length - 1] + ibi <= soundEnd) times.push(times[times.length - 1] + ibi);
  const bpm = bpmOf(times) || 60 * fps / period;
  const alternatives = candidates.filter(c => {
    if (!reliable || c.periodicity < Math.max(0.08, 0.5 * top.periodicity)) return false;
    const ratio = c.bpm / bpm;
    return Math.abs(ratio - 0.5) < 0.03 || Math.abs(ratio - 2) < 0.12;
  }).map(c => Math.round(c.bpm * 10) / 10);
  return { times: times.map(t => Math.round(t * 1000) / 1000), bpm,
    tempo: { reliable, alternatives: [...new Set(alternatives)] } };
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
