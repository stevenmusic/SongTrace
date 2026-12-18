// 旋律辨識（自己寫的訊號處理，不用任何第三方模型）
//   1. 每格頻譜找峰值 → 諧波加總，算出每個音高的「顯著度」（salience）
//   2. Viterbi 追蹤最可能的一條旋律線（含「這裡沒有旋律」的狀態）
//   3. 依拍點切成十六分音符格 → 合併成音符 → 修正八度錯誤
// 輸出：[{ s: 開始格, d: 長度（格）, p: MIDI 音高 }]，一格 = 十六分音符 = 1/4 拍

export const MIDI_LO = 40;          // E2（男聲低音；原本 C3 抓不到，男生唱低時會被抓成高八度）
export const MIDI_HI = 86;          // D6
const PER_SEMI = 5;                  // 每半音 5 格（20 cents）
export const N_BINS = (MIDI_HI - MIDI_LO) * PER_SEMI + 1;
const HARMONICS = 8, ALPHA = 0.8, MAX_PEAKS = 40;
export const TICKS_PER_BEAT = 4;
// 追蹤參數：跳音成本、有／無旋律切換成本、無旋律門檻（相對強度）、音域偏好（中心與寬度）
export const P = { jump: -2, sw: -1.5, unv: 0.3, c: 62, sd: 15, glideSec: 0.16, glideSpread: 2.5, scoop: 0.6, scoopLeap: 3 };
// 沒有基音峰值的候選打折：基音占總顯著度不到 fr 時，乘上 floor～1
export const FUND = { floor: 0.25, fr: 0.25 };

/** 一格一格累加顯著度（在算拍點的 STFT 迴圈裡順便做，不用再跑一次 FFT） */
export class SalienceAccumulator {
  constructor(sr, n, frames) {
    this.sr = sr; this.n = n;
    this.data = new Float32Array(frames * N_BINS);
    this.kLo = Math.max(2, Math.floor(80 * n / sr));
    this.kHi = Math.min(n / 2 - 2, Math.floor(5000 * n / sr));
    this.peaks = [];
  }
  frame(f, mag) {
    const { kLo, kHi, n, sr } = this;
    let max = 0;
    for (let k = kLo; k <= kHi; k++) if (mag[k] > max) max = mag[k];
    if (max <= 1e-6) return;
    const thr = max * 0.01;
    const peaks = this.peaks; peaks.length = 0;
    for (let k = kLo; k <= kHi; k++) {
      const b = mag[k];
      if (b < thr || b <= mag[k - 1] || b < mag[k + 1]) continue;
      const a = mag[k - 1], c = mag[k + 1];
      const p = 0.5 * (a - c) / (a - 2 * b + c || -1e-9);
      peaks.push([(k + p) * sr / n, b - 0.25 * (a - c) * p]);
    }
    if (peaks.length > MAX_PEAKS) { peaks.sort((x, y) => y[1] - x[1]); peaks.length = MAX_PEAKS; }
    const row = f * N_BINS;
    const S = this.tmpS || (this.tmpS = new Float32Array(N_BINS));
    const F = this.tmpF || (this.tmpF = new Float32Array(N_BINS));
    S.fill(0); F.fill(0);
    for (const [freq, amp] of peaks) {
      const m0 = 69 + 12 * Math.log2(freq / 440);
      let w = amp;
      for (let h = 1; h <= HARMONICS; h++, w *= ALPHA) {
        const pos = (m0 - 12 * Math.log2(h) - MIDI_LO) * PER_SEMI;
        if (pos < -PER_SEMI) break;
        if (pos > N_BINS - 1 + PER_SEMI) continue;
        const lo = Math.max(0, Math.ceil(pos - PER_SEMI)), hi = Math.min(N_BINS - 1, Math.floor(pos + PER_SEMI));
        for (let j = lo; j <= hi; j++) {
          const d = (j - pos) / PER_SEMI;
          const c = Math.cos(d * Math.PI / 2);
          S[j] += w * c * c;
          if (h === 1) F[j] += w * c * c;
        }
      }
    }
    // 沒有基音峰值的候選（通常是低八度的假音高）打折
    for (let j = 0; j < N_BINS; j++) {
      if (!S[j]) continue;
      const r = F[j] / S[j];
      this.data[row + j] = S[j] * (FUND.floor + (1 - FUND.floor) * Math.min(1, r / FUND.fr));
    }
  }
}

const binMidi = j => MIDI_LO + j / PER_SEMI;

/**
 * 追蹤旋律線。回傳每格的 { pitch（MIDI，小數；0 = 沒有旋律）, strength（相對強度） }
 */
/** center：音域偏好的中心（MIDI）。旋律用 P.c；從和弦頻譜扣掉人聲用 NOTCH_CENTER（和弦辨識的所有測試都是在這個設定下驗證的） */
export const NOTCH_CENTER = 69;
export function trackPitch(sal, frames, { center = P.c, sd = P.sd, refine = false } = {}) {
  const B = N_BINS;
  // 全曲參考強度：每格最大值的第 80 百分位
  const maxes = new Float32Array(frames);
  for (let t = 0; t < frames; t++) { let m = 0; for (let j = 0; j < B; j++) if (sal[t * B + j] > m) m = sal[t * B + j]; maxes[t] = m; }
  const sorted = Array.from(maxes).filter(x => x > 0).sort((a, b) => a - b);
  const G = sorted.length ? sorted[Math.floor(sorted.length * 0.8)] : 1;
  const prior = new Float32Array(B);
  for (let j = 0; j < B; j++) { const z = (binMidi(j) - center) / sd; prior[j] = -0.5 * z * z; }
  const EPS = 0.02, UNV = Math.log(P.unv + EPS);
  const R = 2 * PER_SEMI, STEP = 0.3 / PER_SEMI, JUMP = P.jump, SWITCH = P.sw;

  let prev = new Float32Array(B + 1), cur = new Float32Array(B + 1);
  const back = new Int16Array(frames * (B + 1));
  for (let t = 0; t < frames; t++) {
    const row = t * B;
    let bestV = -Infinity, bestJ = 0;
    if (t) for (let j = 0; j < B; j++) if (prev[j] > bestV) { bestV = prev[j]; bestJ = j; }
    const pu = t ? prev[B] : 0;
    for (let j = 0; j < B; j++) {
      const e = Math.log(sal[row + j] / G + EPS) + prior[j];
      if (!t) { cur[j] = e; back[j] = j; continue; }
      let best = pu + SWITCH, arg = B;
      if (bestV + JUMP > best) { best = bestV + JUMP; arg = bestJ; }
      const lo = Math.max(0, j - R), hi = Math.min(B - 1, j + R);
      for (let k = lo; k <= hi; k++) {
        const v = prev[k] - STEP * Math.abs(k - j);
        if (v > best) { best = v; arg = k; }
      }
      cur[j] = best + e; back[t * (B + 1) + j] = arg;
    }
    // 沒有旋律
    if (!t) { cur[B] = UNV; back[B] = B; }
    else {
      let best = pu, arg = B;
      if (bestV + SWITCH > best) { best = bestV + SWITCH; arg = bestJ; }
      cur[B] = best + UNV; back[t * (B + 1) + B] = arg;
    }
    [prev, cur] = [cur, prev];
  }
  const pitch = new Float32Array(frames), strength = new Float32Array(frames);
  let s = 0;
  for (let j = 1; j <= B; j++) if (prev[j] > prev[s]) s = j;
  for (let t = frames - 1; t >= 0; t--) {
    if (s < B) {
      // refine：用相鄰兩格的顯著度做拋物線內插，音高不再只有 20 cents 一階（偏 ±0.4 半音的音才不會隨機捨入）
      let d = 0;
      if (refine && s > 0 && s < B - 1) {
        const a = sal[t * B + s - 1], b = sal[t * B + s], c = sal[t * B + s + 1], den = a - 2 * b + c;
        if (den < 0) d = Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den));
      }
      pitch[t] = binMidi(s + d); strength[t] = sal[t * B + s] / G;
    }
    s = back[t * (B + 1) + s];
  }
  fixOctave(pitch, sal, frames);
  return { pitch, strength };
}

/**
 * 高八度修正（男聲低音常見）：低八度的位置如果也有很強的顯著度（真正的主音在那裡，
 * 它的奇數泛音是高八度候選解釋不了的），就降一個八度。
 * 用前後 win 格內所有有音高的格子的比值中位數判斷（單一格的雜訊不會誤改；只有部分樂句抓錯也能分段修正）。
 * MIR-1K：抓對的段落比值中位數約 0.2（九成 < 0.24），整段高八度的約 1.05。
 */
export const OCT = { thr: 0.6, win: 86 };
function fixOctave(pitch, sal, frames) {
  const B = N_BINS, oct = 12 * PER_SEMI;
  const ratio = new Float32Array(frames).fill(NaN);
  for (let t = 0; t < frames; t++) {
    if (!pitch[t]) continue;
    const j = Math.round((pitch[t] - MIDI_LO) * PER_SEMI);
    if (j - oct < 0) continue;
    const a = sal[t * B + j];
    if (a > 0) ratio[t] = sal[t * B + j - oct] / a;
  }
  const win = [];
  const shift = new Uint8Array(frames);
  for (let t = 0; t < frames; t++) {
    if (!pitch[t] || Number.isNaN(ratio[t])) continue;
    win.length = 0;
    for (let k = Math.max(0, t - OCT.win); k <= Math.min(frames - 1, t + OCT.win); k++) if (!Number.isNaN(ratio[k])) win.push(ratio[k]);
    win.sort((x, y) => x - y);
    if (win[win.length >> 1] > OCT.thr) shift[t] = 1;
  }
  for (let t = 0; t < frames; t++) if (shift[t]) pitch[t] -= 12;
}

/** 第 k 個十六分音符格的開始時間（秒） */
export function tickTime(beats, k) {
  const n = beats.length;
  const b = Math.floor(k / TICKS_PER_BEAT), f = (k % TICKS_PER_BEAT) / TICKS_PER_BEAT;
  const ibi = n > 1 ? beats[n - 1] - beats[n - 2] : 0.5;
  if (b < 0) return beats[0] + k / TICKS_PER_BEAT * (n > 1 ? beats[1] - beats[0] : ibi);
  if (b + 1 < n) return beats[b] + f * (beats[b + 1] - beats[b]);
  return beats[n - 1] + (k / TICKS_PER_BEAT - (n - 1)) * ibi;
}

/** 秒 → 格（小數） */
export function timeToTick(beats, t) {
  const n = beats.length;
  if (n < 2) return 0;
  if (t <= beats[0]) return (t - beats[0]) / (beats[1] - beats[0]) * TICKS_PER_BEAT;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (beats[m] <= t) lo = m; else hi = m; }
  if (t >= beats[n - 1]) return ((n - 1) + (t - beats[n - 1]) / (beats[n - 1] - beats[n - 2])) * TICKS_PER_BEAT;
  return (lo + (t - beats[lo]) / (beats[hi] - beats[lo])) * TICKS_PER_BEAT;
}

const SYLL_LAG = 0.03; // 子音的谷底之後，母音（音高）大約 30 毫秒才出來
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

/** 寫成音符的規則：一格內有音高的比例至少 voiced 才算有音；和附近音符中位數差超過 octFix 半音就移八度；強度低於 weak 的單格音當雜訊 */
export const VOCAL_RESTS = { preserveClearGaps:true };
export const NOTE = { mode: 'seg', refine: 1, voiced: 0.5, octFix: 9, weak: 0.2, wobble: 0, fill: 2 };

/**
 * 切音符（mode 'seg'）：先決定「哪裡是一個音」，最後才對到拍子格線。
 * 舊做法（mode 'tick'）是每個十六分音符格各自取音高、四捨五入，音高一變就切一個新音：
 * 人聲的抖音、滑進滑出（±半音）會被切成一堆一格的碎音，同一個音高連唱好幾個字又會黏成一個長音。
 * 新做法：
 *   1. 一段連續有聲音的地方，找最可能的「整數半音」序列：每格的代價是實際音高離這個半音多遠（平方，最多 cap），
 *      換音要付 sw；字的開頭（子音造成的音量谷底）附近換音只要付 swSyl。
 *      → 抖音、短暫的滑音不值得換音；真的唱到別的音、而且唱夠久，或是新的字，才換。
 *   2. 同一個音高唱了好幾個字（「你翹課的」四個 G）：在字的開頭切開。
 *   3. 太短的片段（不到 minSec 秒：滑進下一個音、句尾掉下來）併到相鄰的音。
 *   4. 每段的音高取中段（去掉開頭 1/4 的滑音）的中位數，最後依拍點時間對到十六分音符格。
 */
// 起音只用鄰近的子音谷底校正；遠處谷底會把起音往前拖。
export const SEGN = { sw: 3, swSyl: 0.3, cap: 4, gap: 2, minSec: 0.06, sylWin: 2, mel: 0.75, melSec: 0.12, strong: 5, onsetBefore: 0.045, onsetAfter: 0.05, self: 1, strDip: 3, strScale: 1 };
// 同字開頭／結尾：相連的半音狀態可能全是連續滑動，不能只看每個
// 狀態的長度。只有附近有唱穩的音，且輪廓沒有明顯折返或重新發聲，
// 才將邊緣的碎音併給主音。中間兩個穩定音的連接不套用這個規則。
function trimEdgeGlides(runs, pitch, rate) {
  if (runs.length < 2) return runs;
  const stableFrames = Math.max(3, 1 + Math.ceil(0.075 * rate));
  // 連續穩定窗口，也保留偏音準但確實持續的音。
  const stable = runs.map(r => {
    for (let start = r.fa; start + stableFrames <= r.fb; start++) {
      let lo = Infinity, hi = -Infinity;
      for (let f = start; f < start + stableFrames; f++) {
        const p = pitch[f];
        if (!p) { lo = -Infinity; break; }
        lo = Math.min(lo, p); hi = Math.max(hi, p);
        if (hi - lo > 0.35) break;
      }
      if (hi - lo <= 0.35) return true;
    }
    return false;
  });
  // 確認輪廓大致單向；跳音、斷音和有折返的裝飾音不在此規則內。
  const glide = (a, b) => {
    if (b - a > 0.50 * rate || a >= b) return false;
    const sign = Math.sign(pitch[b] - pitch[a]);
    if (Math.abs(pitch[b] - pitch[a]) < 1.25) return false;
    let peak = sign * pitch[a];
    for (let f = a + 1; f <= b; f++) {
      if (!pitch[f] || Math.abs(pitch[f] - pitch[f - 1]) > 0.55) return false;
      const value = sign * pitch[f];
      if (peak - value > 0.35) return false;
      peak = Math.max(peak, value);
    }
    return true;
  };
  const first = stable.indexOf(true), last = stable.lastIndexOf(true);
  if (first < 0) return runs;
  const trimStart = first > 0 && glide(runs[0].fa, runs[first].fa);
  const trimEnd = last < runs.length - 1 && glide(runs[last].fb - 1, runs[runs.length - 1].fb - 1);
  return runs.slice(trimStart ? first : 0, trimEnd ? last + 1 : runs.length);
}

function segmentNotes(pitch, strength, rate, beats, tuning, syllables, dips, onsetAudit = null) {
  const frames = pitch.length;
  // 歌手自己的音準中心：調音偏差是從伴奏估的，但歌手常常整首偏低（或偏高）一點，
  // 偏 0.4 個半音的音四捨五入時就會被寫成隔壁的音。用穩定長音（前後 0.15 秒內晃動 < 0.3 半音）的偏差中位數修正。
  if (SEGN.self) {
    const dev = [], w = Math.max(2, Math.round(0.075 * rate));
    for (let f = w; f < frames - w; f++) {
      if (!pitch[f] || !pitch[f - w] || !pitch[f + w]) continue;
      let lo = Infinity, hi = -Infinity;
      for (let k = f - w; k <= f + w; k++) { if (!pitch[k]) { lo = -Infinity; break; } lo = Math.min(lo, pitch[k]); hi = Math.max(hi, pitch[k]); }
      if (hi - lo < 0.3) { const q = pitch[f] - tuning; dev.push(q - Math.round(q)); }
    }
    if (dev.length > 50) tuning += Math.max(-0.3, Math.min(0.3, median(dev)));
  }
  // sylF：附近有字的開頭（換音便宜）；sylAt：確定是新的字（谷底夠深 ≥ strong dB）→ 新的一組，同音高也切開。
  // 淺的谷底（滑進音高時母音變化、抖音造成的音量起伏）只讓換音便宜，不當成新的字
  const sylF = new Uint8Array(frames + 1);
  const sylAt = new Uint8Array(frames + 1);
  const sylT = syllables ? syllables.map(t => t + SYLL_LAG) : [];
  if (syllables) syllables.forEach((t, i) => {
    const f = Math.round((t + SYLL_LAG) * rate);
    if (f >= 0 && f < frames && (!dips || dips[i] >= SEGN.strong)) sylAt[f] = 1;
    for (let k = f - SEGN.sylWin; k <= f + SEGN.sylWin; k++) if (k >= 0 && k < frames) sylF[k] = 1;
  });
  const tickSec = (beats.length > 1 ? (beats[beats.length - 1] - beats[0]) / (beats.length - 1) : 0.5) / TICKS_PER_BEAT;
  const segs = [];
  for (let a = 0; a < frames;) {
    if (!pitch[a]) { a++; continue; }
    // 一段連續有聲音（中間短暫斷掉 gap 格以內算同一段）
    let b = a + 1, miss = 0;
    while (b < frames && (pitch[b] || ++miss <= SEGN.gap)) { if (pitch[b]) miss = 0; b++; }
    while (b > a && !pitch[b - 1]) b--;
    let lo = Infinity, hi = -Infinity;
    for (let f = a; f < b; f++) if (pitch[f]) { const q = pitch[f] - tuning; if (q < lo) lo = q; if (q > hi) hi = q; }
    const s0 = Math.floor(lo) - 1, S = Math.ceil(hi) + 2 - s0, L = b - a;
    const cost = new Float64Array(S), next = new Float64Array(S), back = new Int16Array(L * S);
    let last = null;
    for (let i = 0; i < L; i++) {
      const f = a + i, q = pitch[f] ? pitch[f] - tuning : null;
      if (q != null) last = q;
      const x = q ?? last;
      const sw = sylF[f] ? SEGN.swSyl : SEGN.sw;
      let best = 0;
      if (i) for (let k = 1; k < S; k++) if (cost[k] < cost[best]) best = k;
      for (let k = 0; k < S; k++) {
        const e = Math.min(SEGN.cap, (x - (s0 + k)) ** 2);
        if (!i) { next[k] = e; continue; }
        let v = cost[k], arg = k;
        if (cost[best] + sw < v) { v = cost[best] + sw; arg = best; }
        next[k] = v + e; back[i * S + k] = arg;
      }
      cost.set(next);
    }
    let k = 0; for (let j = 1; j < S; j++) if (cost[j] < cost[k]) k = j;
    const st = new Int16Array(L);
    for (let i = L - 1; i >= 0; i--) { st[i] = k; if (i) k = back[i * S + k]; }
    // 狀態一樣的連續片段；同一音高中間遇到字的開頭也切開
    let run = [];
    for (let i = 0; i < L;) {
      let j = i + 1;
      while (j < L && st[j] === st[i] && !(sylAt[a + j] && j - i >= 2)) j++;
      run.push({ fa: a + i, fb: a + j, p: s0 + st[i], syl: !!sylAt[a + i] || i === 0 });
      i = j;
    }
    // 一個字一個音：以字的開頭分組（一段聲音的開頭也算），同一個字裡的第二個音要唱夠久（≥ mel 格、≥ melSec 秒）才算轉音，
    // 太短的（滑進來、抖音、句尾掉下來）併到同一個字裡比較長的相鄰片段；字的第一個片段太短就併到後面（保留字的開頭）
    const minF = Math.max(2, Math.round(SEGN.minSec * rate));
    const out = [];
    for (let i = 0; i < run.length;) {
      let j = i + 1;
      while (j < run.length && !run[j].syl) j++;
      const g = run.slice(i, j);
      // 以原本唱穩的時間判斷，不能把吸收的滑音算進下一個轉音。
      // 同字內鄰音短暫繞回、滑過或收尾，至少要有約一格半才另記。
      const len = r => r.fb - r.fa;
      const candidate = trimEdgeGlides(g, pitch, rate);
      const offset = g.indexOf(candidate[0]);
      const keep = candidate.filter((r, i) => {
        const k = offset + i;
        const left = g[k - 1], right = g[k + 1];
        const near = q => q && Math.abs(q.p - r.p) <= 2;
        // 快速連續跑音沒有較長主音時，保留原來的切分。
        const anchor = q => near(q) && len(q) >= 1.5 * len(r);
        const ornament = (anchor(left) && (!right || near(right))) || (anchor(right) && (!left || near(left)));
        const ticks = ornament ? 1.5 : SEGN.mel;
        const seconds = Math.min(0.24, ticks * tickSec);
        return len(r) >= Math.ceil(Math.max(SEGN.melSec, seconds) * rate - 1e-8);
      });
      // 整字都很短時保留最久的音，不丟字。
      if (!keep.length) keep.push(candidate.reduce((a, b) => len(a) >= len(b) ? a : b));
      // 併入的片段只延長時值，不參與主音的音高估計。
      for (const r of keep) { r.coreStart = r.fa; r.coreEnd = r.fb; }
      const first = g[0].fa, end = g[g.length - 1].fb;
      // 跨過被略掉的碎音時，把空隙留給較長的一側。
      for (let k = 1; k < keep.length; k++) {
        const l = keep[k - 1], r = keep[k];
        if (len(l) >= len(r)) l.fb = r.fa;
        else r.fa = l.fb;
      }
      keep[0].fa = first;
      keep[0].syl = true;
      keep[keep.length - 1].fb = end;
      const prev = out[out.length - 1];
      if (prev && end - first < minF) prev.fb = end;
      else out.push(...keep);
      i = j;
    }
    run = out;
    // 音高：去掉開頭 1/4（滑音）的中位數；強度：中位數
    for (const r of run) {
      const ps = [], ss = [];
      const from = r.coreStart + Math.floor((r.coreEnd - r.coreStart) / 4);
      for (let f = from; f < r.coreEnd; f++) if (pitch[f]) { ps.push(pitch[f] - tuning); ss.push(strength[f]); }
      if (ps.length) r.p = Math.round(median(ps));
      r.str = ss.length ? median(ss) : 0;
      const prev = segs[segs.length - 1];
      if (!r.syl && prev && prev.fb === r.fa && prev.p === r.p) prev.fb = r.fb;
      else segs.push(r);
    }
    a = b;
  }
  // 對到十六分音符格
  const notes = [];
  // 起點：音高要等子音過了才穩定，比真正開始唱晚；片段開頭附近（前 onsetBefore 秒～後 onsetAfter 秒）有字的開頭就用它
  let si = 0;
  for (const r of segs) {
    let t0 = r.fa / rate;
    if (r.syl) {
      while (si < sylT.length && sylT[si] < t0 - SEGN.onsetBefore) si++;
      let best = null;
      for (let k = si; k < sylT.length && sylT[k] <= t0 + SEGN.onsetAfter; k++) if (best == null || Math.abs(sylT[k] - t0) < Math.abs(best - t0)) best = sylT[k];
      if (best != null) t0 = best;
    }
    // Optional diagnostic, in absolute seconds before notation quantization.
    if (onsetAudit) onsetAudit.push({ t: t0, frameT: r.fa / rate, end: r.fb / rate, p: r.p });
    const s = Math.round(timeToTick(beats, t0)), e = Math.round(timeToTick(beats, r.fb / rate));
    let d = e - s;
    if (d < 1) { if ((r.fb - r.fa) / rate < 0.5 * tickSec) continue; d = 1; }
    const prev = notes[notes.length - 1];
    if (prev && prev.s + prev.d > s) {
      if (prev.s >= s) { if (prev.d >= d) continue; notes.pop(); }
      else prev.d = s - prev.s;
    }
    notes.push({ s, d, p: r.p, str: r.str });
  }
  return notes;
}

/**
 * 沒有分離人聲時的「字的開頭」：用旋律本身的強度（顯著度）找谷底——同樣的道理，換字時聲音會先小一下。
 * 回傳 { times, dips }（dB）。
 */
function strengthOnsets(pitch, strength, rate) {
  const n = strength.length, ls = new Float32Array(n);
  for (let f = 0; f < n; f++) ls[f] = pitch[f] && strength[f] > 0 ? 20 * Math.log10(strength[f]) : -60;
  const w = Math.max(2, Math.round(SYL_WIN * rate)), times = [], dips = [];
  for (let f = 1; f < n - 1; f++) {
    if (!pitch[f] || ls[f] > ls[f - 1] || ls[f] > ls[f + 1]) continue;
    let l = -Infinity, r = -Infinity;
    for (let k = Math.max(0, f - w); k < f; k++) l = Math.max(l, ls[k]);
    for (let k = f + 1; k <= Math.min(n - 1, f + w); k++) r = Math.max(r, ls[k]);
    const dip = Math.min(l, r) - ls[f];
    if (dip < SEGN.strDip) continue;
    const t = f / rate - SYLL_LAG;
    if (times.length && t - times[times.length - 1] < SYL_WIN) { if (dip > dips[dips.length - 1]) { times[times.length - 1] = t; dips[dips.length - 1] = dip; } continue; }
    times.push(t); dips.push(dip);
  }
  return { times, dips };
}
const SYL_WIN = 0.12;

/** 旋律線 → 依拍點量化的音符 */
export function notesFromTrack({ pitch, strength }, rate, beats, tuning = 0, { syllables = null, syllableDip = null, onsetAudit = null, gridAudit = null, preserveRests = false } = {}) {
  if (NOTE.mode === 'seg') {
    let sy = syllables, dp = syllableDip;
    if (!sy && SEGN.strDip) { const o = strengthOnsets(pitch, strength, rate); sy = o.times; dp = o.dips.map(d => d * SEGN.strScale); }
    const segmented=segmentNotes(pitch, strength, rate, beats, tuning, sy, dp, onsetAudit);
    if(gridAudit)gridAudit.push(...segmented.map(({s,d,p})=>({s,d,p})));
    return finishNotes(segmented,beats,syllables,preserveRests);
  }
  const frames = pitch.length;
  const nTicks = beats.length * TICKS_PER_BEAT;
  const ticks = [];
  // 人聲的音高會小幅晃動（抖音、滑音）；伴奏樂器的音高是平的
  const small = new Uint8Array(frames);
  for (let f = 1; f < frames; f++) if (pitch[f] && pitch[f - 1]) { const d = Math.abs(pitch[f] - pitch[f - 1]); if (d > 0.1 && d < 0.75) small[f] = 1; }
  for (let k = 0; k < nTicks; k++) {
    const a = Math.round(tickTime(beats, k) * rate), b = Math.max(a + 1, Math.round(tickTime(beats, k + 1) * rate));
    const ps = [], st = [];
    for (let f = Math.max(0, a); f < Math.min(frames, b); f++) if (pitch[f]) { ps.push(pitch[f]); st.push(strength[f]); }
    const len = b - a;
    if (ps.length < len * NOTE.voiced) { ticks.push(null); continue; }
    const head = [], tail = [];
    for (let f = Math.max(0, a); f < Math.min(frames, b); f++) {
      if (f < a + Math.max(1, len / 3)) head.push(strength[f]);
      if (f >= b - Math.max(1, len / 3)) tail.push(strength[f]);
    }
    let wob = 0; for (let f = Math.max(0, a); f < Math.min(frames, b); f++) wob += small[f];
    const endP = median(ps.slice(-2)) - tuning;
    ticks.push({ p: Math.round(median(ps) - tuning), endP, head: Math.max(...head, 0), tail: Math.max(...tail, 0), str: median(st), spread: Math.max(...ps) - Math.min(...ps), wob, nf: ps.length });
  }
  // 合併成音符：同音高且連續就延長，除非出現明顯的新起音（同音反覆）
  let notes = [];
  let cur = null;
  ticks.forEach((t, k) => {
    if (!t) { cur = null; return; }
    const prevT = ticks[k - 1];
    const reattack = prevT && t.head > 1.35 * prevT.tail && t.head > 0.25;
    if (cur && cur.p === t.p && cur.s + cur.d === k && !reattack) { cur.d++; cur.str = Math.max(cur.str, t.str); cur.wob += t.wob; cur.nf += t.nf; cur.endP = t.endP; return; }
    cur = { s: k, d: 1, p: t.p, str: t.str, spread: t.spread, wob: t.wob, nf: t.nf, endP: t.endP };
    notes.push(cur);
  });
  // 進音的滑音（不分快慢歌）：休止後的第一個音只有一格、緊接著差 1～2 半音的音，而且這一格的尾巴已經到了下一個音的音高
  // → 歌手從下面（或上面）滑進下一個音，不是另一個音（晴天「故事的」：C D D → D D）。
  // 只看休止後的第一個音：一字一音的級進十六分音符前面通常緊接著別的音，不會被誤併。
  if (P.scoop) {
    notes = notes.filter((n, i) => {
      const q = notes[i + 1], prev = notes[i - 1];
      // 前面是休止，或前一個音跳得很遠（D 滑到 G 經過 G#）：這一格是滑進去的過程
      const afterRest = !prev || prev.s + prev.d < n.s, afterLeap = P.scoopLeap && prev && Math.abs(n.p - prev.p) >= P.scoopLeap;
      if (n.d !== 1 || !q || q.s !== n.s + 1 || !(afterRest || afterLeap)) return true;
      const step = Math.abs(q.p - n.p);
      if (step < 1 || step > 2 || Math.abs(n.endP - q.p) > P.scoop) return true;
      q.s = n.s; q.d += 1; return false;
    });
  }
  // 一格的滑音：和相鄰音只差 1～2 半音且緊貼，併入前一個音
  const tickSec = (beats.length > 1 ? (beats[beats.length - 1] - beats[0]) / (beats.length - 1) : 0.5) / TICKS_PER_BEAT;
  if (tickSec < P.glideSec) {
    notes = notes.filter((n, i) => {
      const p = notes[i - 1], q = notes[i + 1];
      // 音高在這一格內明顯滑動才算滑音（真正的十六分音符音高是穩的）
      if (n.d !== 1 || !p || p.s + p.d !== n.s || n.spread < P.glideSpread) return true;
      const glide = Math.abs(n.p - p.p) <= 2 && (!q || n.s + 1 !== q.s || Math.abs(q.p - n.p) <= 2);
      if (glide) { p.d += 1; return false; }
      return true;
    });
    // 併完之後相鄰同音高再合併一次
    notes = notes.filter((n, i, a) => {
      const p = i ? a[i - 1] : null;
      if (p && !p.dead && p.s + p.d === n.s && p.p === n.p && n.d === 1) { p.d += n.d; n.dead = true; return false; }
      return true;
    });
  }
  // 同一個音高唱了兩個字（例如「童年」都唱 D）：在字的開頭切開
  if (syllables) {
    for (const t of syllables) {
      const k = Math.round(timeToTick(beats, t + SYLL_LAG));
      const i = notes.findIndex(n => n.s < k && n.s + n.d > k);
      if (i < 0) continue;
      const n = notes[i];
      notes.splice(i + 1, 0, { ...n, s: k, d: n.s + n.d - k });
      n.d = k - n.s;
    }
  }
  return finishNotes(notes, beats, syllables, preserveRests);
}

/** 共用的收尾：標字的開頭、八度修正、去掉太弱的單格音、補字間小空隙 */
function finishNotes(notes, beats, syllables, preserveRests) {
  // 字的開頭落在這個音的開頭（前後一格內）→ 標 y（貼歌詞時：這個音多半是新的字，不是拖腔）
  if (syllables) for (const n of notes) {
    if (syllables.some(t => Math.abs(timeToTick(beats, t + SYLL_LAG) - n.s) <= 1)) n.y = 1;
  }
  // 八度錯誤：和附近音符的中位數差超過 9 個半音就移八度
  const ps = notes.map(n => n.p);
  notes.forEach((n, i) => {
    const m = median(ps.slice(Math.max(0, i - 8), i + 9));
    while (n.p - m > NOTE.octFix) n.p -= 12;
    while (m - n.p > NOTE.octFix) n.p += 12;
  });
  // 太弱的單格音當成雜訊
  notes = notes.filter(n => !(n.d === 1 && n.str < NOTE.weak));
  // 整個音的音高完全沒有晃動 → 多半是伴奏樂器（人聲休息時抓到的鋼琴、吉他）。
  // 預設關閉：MIR-1K 整體 +2%，但抖音輕的歌手（合成測試）旋律 -9%，風險太大
  if (NOTE.wobble) notes = notes.filter(n => !n.nf || n.wob / n.nf >= NOTE.wobble);
  // 樂譜寫法：字和字之間的小空隙（歌手提早收尾）算進前一個音，不寫成一堆短休止；比較長的停頓才是休止。
  // 空隙裡有拍子的開頭就不補：在拍頭換氣、晚半拍進來是常見寫法（晴天主歌每小節都是八分休止開頭）
  // The clear voice path can keep actual breaths instead of forcing legato.
  if (!preserveRests && NOTE.fill) notes.forEach((n, i) => {
    const q = notes[i + 1], e = n.s + n.d;
    if (!q || q.s <= e || q.s - e > NOTE.fill) return;
    for (let k = e; k < q.s; k++) if (k % TICKS_PER_BEAT === 0) return;
    n.d = q.s - n.s;
  });
  return notes.map(({ s, d, p, y }) => (y ? { s, d, p, y } : { s, d, p }));
}

/**
 * 只留下「像人聲」的音高：人聲有抖音、滑音，音高會小幅度連續變動；
 * 鋼琴、吉他的音高是平的（換音時一次跳一個半音以上）。
 */
export const VOICE = { win: 8, minSteps: 1 };
export function voiceLike(track) {
  const { pitch, strength } = track;
  const n = pitch.length;
  const small = new Uint8Array(n);
  for (let i = 1; i < n; i++) {
    if (!pitch[i] || !pitch[i - 1]) continue;
    const d = Math.abs(pitch[i] - pitch[i - 1]);
    if (d > 0.1 && d < 0.75) small[i] = 1;
  }
  // 前綴和，快速計算視窗內的小幅度變動次數
  const cum = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) cum[i + 1] = cum[i] + small[i];
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!pitch[i]) continue;
    const lo = Math.max(0, i - VOICE.win), hi = Math.min(n, i + VOICE.win + 1);
    if (cum[hi] - cum[lo] >= VOICE.minSteps) out[i] = pitch[i];
  }
  return { pitch: out, strength };
}

// 混音的低音太突出時，第一條軌跡可能一直跟著貝斯走。只在這種情況
// 另找高音聲部，且必須有足夠多與低音無關的音，避免把泛音當成旋律。
function mixedLead(sal, frames, track) {
  let voiced = 0, low = 0;
  for (const p of track.pitch) if (p) { voiced++; if (p < 52) low++; }
  if (voiced < frames * 0.25 || low < voiced * 0.55) return track;
  const high = trackPitch(sal, frames, { center: 76, sd: 9, refine: !!NOTE.refine });
  let clear = 0, overlap = 0, independent = 0;
  for (let i = 0; i < frames; i++) {
    const p = high.pitch[i], bass = track.pitch[i];
    if (p < 69) continue;
    clear++;
    if (!bass || bass >= 52) continue;
    overlap++;
    const iv = Math.round(p - bass) % 12;
    if (iv !== 0 && iv !== 7 && iv !== 4) independent++;
  }
  return clear >= voiced * 0.55 && overlap >= low * 0.3 && independent > overlap * 0.25 ? high : track;
}

export function preserveVocalRests(feat) {
  return VOCAL_RESTS.preserveClearGaps && feat.fromVocals === true && feat.vocalDominant === true;
}

// 診斷只保留音高與邊界；後續會原地修改部分音符，不能保留物件參考。
export function snapshotMelody(notes) {
  return notes.filter(n => !n.i).map(({ s, d, p, onset, onsetGrid }) => ({
    s, d, p, ...(Number.isFinite(onset) && onsetGrid === s ? { onset } : {}),
  }));
}

/** 從特徵抽出旋律（feat.salience 由 computeFeatures({ melody: true }) 產生） */
export function extractMelody(feat, beats, audit = null) {
  if (!feat.salience) return [];
  const frames = feat.salience.length / N_BINS;
  const track = feat.pitchTrack || trackPitch(feat.salience, frames, { refine: NOTE.mode === 'seg' && !!NOTE.refine });
  const lead = feat.fromVocals || !frames ? track : mixedLead(feat.salience, frames, track);
  const notes = notesFromTrack(lead, feat.onsetRate, beats, feat.tuning, {
    syllables:feat.syllables, syllableDip:feat.syllableDip, preserveRests:preserveVocalRests(feat),
    onsetAudit: audit?.raw, gridAudit: audit?.grid,
  });
  if (audit) audit.finished = snapshotMelody(notes);
  return !feat.fromVocals || !feat.mixSalience ? notes : simplifyVocals(notes, feat, beats);
}

/**
 * 前奏、間奏的樂器旋律：整小節沒有人聲、而且混音裡的主旋律夠突出（中位數 ≥ INST.dom）的小節，
 * 從混音抓旋律補進去（標 i: 1，貼歌詞時跳過）。不夠突出的小節留空（譜上畫斜線，只看和弦）：
 * 主音不突出時，另外檢查是否有多次清楚的撥弦起音。
 */
export const INST = { dom: 1.4 };
export function instrumentFill(feat, beats, bars, vocalNotes, music) {
  const tr = feat.instTrack;
  if (!tr || !INST.dom) return [];
  const rate = feat.onsetRate, bpb = bars.length > 1 ? bars[1] - bars[0] : 4;
  const inst = notesFromTrack(tr, rate, beats, feat.tuning);
  const out = [];
  bars.forEach((b0, i) => {
    const b1 = i + 1 < bars.length ? bars[i + 1] : Math.min(beats.length, b0 + bpb);
    if (b1 <= b0 || (music && !music[Math.min(music.length - 1, b0)])) return;
    const s0 = b0 * TICKS_PER_BEAT, s1 = b1 * TICKS_PER_BEAT;
    if (vocalNotes.some(n => n.s < s1 && n.s + n.d > s0)) return;
    const a = Math.max(0, Math.round(beats[b0] * rate)), e = Math.min(tr.pitch.length, Math.round((beats[b1] ?? beats[beats.length - 1]) * rate));
    const ds = []; for (let t = a; t < e; t++) if (tr.pitch[t]) ds.push(tr.dom[t]);
    if (ds.length < (e - a) * 0.5) return;
    if (median(ds) < INST.dom) {
      if (feat.mixSalience && s1 - s0 >= 12 && beats[b1] != null) out.push(...pickedLine(feat, beats, s0, s1));
      return;
    }
    for (const n of inst) if (n.s >= s0 && n.s < s1) out.push({ ...n, d: Math.min(n.d, s1 - n.s), i: 1 });
  });
  return out;
}

/** 拍點改變後，依時間把音符搬到新的格子上 */
export function remapMelody(melody, oldBeats, newBeats) {
  const out = [];
  for (const n of melody) {
    const s = Math.round(timeToTick(newBeats, tickTime(oldBeats, n.s)));
    const e = Math.round(timeToTick(newBeats, tickTime(oldBeats, n.s + n.d)));
    if (s < 0 || e <= s) continue;
    const prev = out[out.length - 1];
    if (prev && prev.s + prev.d > s) { prev.d = s - prev.s; if (prev.d <= 0) out.pop(); }
    out.push({ ...n, s, d: e - s });
  }
  return out;
}

// 只有附近沒有明顯換字時才消掉同音碎片和短鄰音。連續等長快音保留。
function simplifyVocals(notes, feat, beats) {
  const starts = new Map();
  feat.syllables?.forEach((t, i) => {
    const k = Math.round(timeToTick(beats, t + SYLL_LAG));
    starts.set(k, Math.max(starts.get(k) || 0, feat.syllableDip?.[i] ?? Infinity));
  });
  const out = [];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i], l = out[out.length - 1], r = notes[i + 1];
    const weak = (starts.get(n.s) || 0) < 9;
    // 短促的半音偏移緊接同音重複，保留起字拍位，併掉後面的淺谷。
    if (l && r && n.d === 1 && l.p === r.p && Math.abs(l.p - n.p) === 1 &&
        l.s + l.d === n.s && n.s + 1 === r.s && (starts.get(r.s) || 0) < 7 && l.d >= 2) {
      n.p = r.p;
    }
    if (l && weak && l.s + l.d === n.s) {
      const back = r && r.s === n.s + n.d && r.p === l.p;
      if (n.d === 1 && back && Math.abs(n.p - l.p) <= (n.y ? 1 : 2) && (l.d >= 2 || r.d >= 2)) {
        l.d++;
        continue;
      }
      if (l.p === n.p && (l.d === 1 || n.d === 1) && (n.s % 2 || !starts.has(n.s))) {
        l.d += n.d;
        continue;
      }
    }
    out.push(n);
  }
  return out;
}

// 同一個半拍內，量出各音高相對於起音前的增幅。延音再響也不應遮掉下一次撥弦。
function attackBins(feat, beats, s) {
  const rate = feat.onsetRate, sal = feat.mixSalience;
  const a = Math.max(0, Math.round(tickTime(beats, s) * rate));
  const b = Math.min(sal.length / N_BINS, Math.round(tickTime(beats, s + 2) * rate));
  const before = Math.min(a, Math.max(1, Math.round((b - a) / 5)));
  const end = a + Math.ceil(0.75 * (b - a));
  const energy = new Float64Array(MIDI_HI + 1), rise = energy.slice(), voice = energy.slice();
  for (let p = MIDI_LO; p <= MIDI_HI; p++) {
    const bin = Math.round((p - MIDI_LO + feat.tuning) * PER_SEMI);
    if (bin < 0 || bin >= N_BINS) continue;
    let prev = 0;
    for (let f = a - before; f < a; f++) prev += sal[f * N_BINS + bin] / before;
    for (let f = a; f < end; f++) {
      energy[p] += sal[f * N_BINS + bin] / (end - a);
      voice[p] += feat.salience[f * N_BINS + bin] / (end - a);
    }
    rise[p] = Math.max(0, energy[p] - prev);
  }
  return { energy, rise, voice };
}

// 僅在兩邊都有歌聲、分離軌仍有換字訊號的短缺口重找弱唱。
// 用附近音域把高八度泛音折回，並要求混音也有對應音高。
export function recoverPhrases(feat, beats, bars, notes, music) {
  const out = [];
  const spans = bars.map((b, i) => {
    const a = b * 4, end = (bars[i + 1] ?? beats.length) * 4;
    const ticks = notes.reduce((sum, n) => sum + Math.max(0, Math.min(end, n.s + n.d) - Math.max(a, n.s)), 0);
    return { a, end, sparse: ticks <= (end - a) / 8 };
  });
  for (let i = 1; i < spans.length - 1; i++) {
    if (!spans[i].sparse || spans[i - 1].sparse) continue;
    let j = i + 1;
    while (j < spans.length && spans[j].sparse) j++;
    if (j === spans.length || j - i > 2) continue;
    const { a } = spans[i], end = spans[j].a;
    const nearby = notes.filter(n => n.s >= spans[i - 1].a && n.s < spans[j].end && (n.s < a || n.s >= end));
    if (nearby.length < 6 || !music.slice(a / 4, end / 4).every(Boolean)) continue;
    const onsets = (feat.syllables || []).filter(t => t >= tickTime(beats, a) && t < tickTime(beats, end));
    if (onsets.length < (end - a) / 4) continue;
    const center = Math.round(median(nearby.map(n => n.p)));
    const extra = [];
    for (let s = a; s < end; s += 2) {
      if (notes.some(n => n.s < s + 2 && n.s + n.d > s)) continue;
      const { energy, rise, voice } = attackBins(feat, beats, s);
      const maxV = Math.max(...voice), maxE = Math.max(...energy);
      if (!maxV || !maxE || maxV < 0.005 * maxE) continue;
      let score = 0, pitch;
      for (let p = Math.max(MIDI_LO, center - 8); p <= Math.min(MIDI_HI, center + 8); p++) {
        const v = Math.max(voice[p], (voice[p + 12] || 0) * 0.85, (voice[p + 24] || 0) * 0.75);
        const mix = (energy[p] + rise[p]) / maxE;
        if (mix < 0.25 || v < maxV * 0.3) continue;
        const value = v / maxV * Math.sqrt(mix) / (1 + ((p - center) / 8) ** 2);
        if (value > score) { score = value; pitch = p; }
      }
      if (score > 0.28) extra.push({ s, d: 2, p: pitch });
    }
    if (extra.length >= (end - a) / 4 && new Set(extra.map(n => n.p)).size >= 3) out.push(...extra);
  }
  return notes.concat(out).sort((x, y) => x.s - y.s);
}

// 稀疏撥弦的主音在每次起音時都明顯上升。密集掃弦、鼓聲和只有延音的小節不補。
function pickedLine(feat, beats, start, end) {
  const line = [];
  let clear = 0;
  for (let s = start; s < end; s += 2) {
    const { energy, rise } = attackBins(feat, beats, s);
    const peak = Math.max(...energy);
    if (!peak) continue;
    let p = MIDI_LO;
    for (let m = p + 1; m <= MIDI_HI; m++) if (rise[m] > rise[p]) p = m;
    if (rise[p] < 0.15 * peak) continue;
    const rivals = rise.filter((v, m) => v > 0.4 * rise[p] && Math.abs(p - m) > 1 && Math.abs(p - m) !== 12);
    if (rivals.length <= 1 && rise[p] > 0.33 * peak) clear++;
    if (p - 12 >= MIDI_LO && energy[p - 12] > energy[p] * 1.4 && rise[p - 12] > 0.4 * rise[p]) p -= 12;
    line.push({ s, p, d: 2, i: 1 });
  }
  const slots = (end - start) / 2;
  return clear >= slots * 0.6 && line.length >= slots * 0.75 && new Set(line.map(n => n.p)).size >= 3 ? line : [];
}
