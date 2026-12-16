// 和弦辨識：每拍的半音特徵 → 和弦樣板比對 → 隱藏式馬可夫模型（Viterbi）找最可能的和弦序列
import { QUALITIES } from '../theory/chord.js';

// 辨識用的和弦種類（太多種會互相混淆，其他種類由使用者手動選）
const STATE_Q = ['maj', 'min', '7', 'm7', 'maj7', 'sus4', 'dim', 'add9'];
export const PRIOR = { maj: 0, min: 0, '7': -0.035, m7: -0.04, maj7: -0.05, sus4: -0.11, dim: -0.09, add9: -0.11, rootW: 0.8, rootMin: 0.25, bassW: 0.22, inv3: 0.75, inv5: 0.6, invSus: 0.3 };
export const STATES = [];
for (const q of STATE_Q) for (let r = 0; r < 12; r++) STATES.push({ root: r, q });
const N_STATE = STATES.length; // 最後一個是 N.C.

// 樣板：包含泛音（八度、五度、大三度），讓樣板更接近真實樂器的頻譜
const TEMPLATES = STATES.map(({ root, q }) => {
  const t = new Float64Array(12);
  for (const iv of QUALITIES[q].iv) {
    const pc = (root + iv) % 12;
    const w = iv === 0 ? 1.1 : 1;
    t[pc] += w; t[(pc + 7) % 12] += w * 0.33; t[(pc + 4) % 12] += w * 0.12;
  }
  return center(t);
});

function center(v) {
  let m = 0;
  for (const x of v) m += x;
  m /= v.length;
  let s = 0;
  const out = new Float64Array(v.length);
  for (let i = 0; i < v.length; i++) { out[i] = v[i] - m; s += out[i] * out[i]; }
  s = Math.sqrt(s) || 1;
  for (let i = 0; i < v.length; i++) out[i] /= s;
  return out;
}

/** 把每格特徵平均成每拍特徵。回傳 { treble, bass, energy }，皆為一般陣列方便存檔 */
export function beatFeatures(feat, beats) {
  const rate = feat.chromaRate;
  const nF = feat.rms.length;
  const out = [];
  let maxE = 1e-12;
  for (let i = 0; i < beats.length; i++) {
    const t0 = beats[i];
    const t1 = i + 1 < beats.length ? beats[i + 1] : t0 + (i > 0 ? t0 - beats[i - 1] : 0.5);
    let f0 = Math.max(0, Math.round(t0 * rate)), f1 = Math.min(nF, Math.round(t1 * rate));
    if (f1 <= f0) f1 = Math.min(nF, f0 + 1);
    const tr = new Float64Array(12), bs = new Float64Array(12);
    let e = 0, tonal = 0;
    for (let f = f0; f < f1; f++) {
      for (let p = 0; p < 12; p++) { tr[p] += feat.treble[f * 12 + p]; bs[p] += feat.bass[f * 12 + p]; }
      e += feat.rms[f];
      if (feat.tonalConcentration) tonal += feat.rms[f] * feat.tonalConcentration[f];
    }
    const cnt = Math.max(1, f1 - f0);
    const concentration = feat.tonalConcentration ? (e ? tonal / e : 0) : null;
    e /= cnt;
    if (e > maxE) maxE = e;
    out.push({ tr, bs, e, concentration });
  }
  return out.map(({ tr, bs, e, concentration }) => ({
    treble: compress(tr), bass: compress(bs), energy: e / maxE, concentration,
  }));
}

/**
 * 人聲旋律會讓和弦被誤判（例如旋律唱 4 音，C 變成 Csus4）。
 * 已知旋律時，把每拍中旋律音（與它的泛音）的半音能量打折。直接修改 bf。
 */
export const MELODY_SUPPRESS = { k: 0, fifth: 0 };
export function suppressMelody(bf, melody) {
  if (!melody || !melody.length) return bf;
  const cover = bf.map(() => new Float64Array(12));
  for (const n of melody) {
    for (let k = n.s; k < n.s + n.d; k++) {
      const b = k >> 2;
      if (b >= 0 && b < bf.length) cover[b][((n.p % 12) + 12) % 12] += 0.25;
    }
  }
  return bf.map((x, b) => {
    const c = cover[b];
    if (!c.some(Boolean)) return x;
    const tr = x.treble.slice();
    for (let p = 0; p < 12; p++) {
      if (!c[p]) continue;
      tr[p] *= 1 - MELODY_SUPPRESS.k * Math.min(1, c[p]);
      tr[(p + 7) % 12] *= 1 - MELODY_SUPPRESS.fifth * Math.min(1, c[p]);
    }
    return { ...x, treble: tr };
  });
}

function compress(v) {
  let m = 0;
  for (const x of v) if (x > m) m = x;
  if (!m) return new Array(12).fill(0);
  return Array.from(v, x => Math.round(1000 * Math.log1p(20 * x / m) / Math.log1p(20)) / 1000);
}

/** 每拍對每個和弦狀態的分數（越高越像） */
/** 半音能量「最大值／平均」低於 flat 視為沒有音高 */
export const NC_TONAL = { flat: 1.45, weak: 1.7, broadband: 0.022 };
export function emissionScores(bf) {
  const S = [];
  // 每拍每個音的強度（高音區或低音區，相對於這拍最強的音）
  const lvl = bf.map(b => {
    let tm = 0, bm = 0;
    for (const x of b.treble) if (x > tm) tm = x;
    for (const x of b.bass) if (x > bm) bm = x;
    return b.treble.map((x, p) => Math.max(tm ? x / tm : 0, bm ? b.bass[p] / bm : 0));
  });
  for (let bi = 0; bi < bf.length; bi++) {
    const b = bf[bi];
    const t = center(b.treble);
    let bmax = 0;
    for (const x of b.bass) if (x > bmax) bmax = x;
    const row = new Float64Array(N_STATE + 1);
    for (let s = 0; s < N_STATE; s++) {
      const T = TEMPLATES[s];
      let c = 0;
      for (let p = 0; p < 12; p++) c += t[p] * T[p];
      const st = STATES[s];
      // 低音落在根音最好；落在三音或五音（轉位）也算部分符合
      const iv = QUALITIES[st.q].iv;
      // sus4 的四度在低音（Gsus4 底下彈 C）很少見，多半其實是 C 和弦 → 只給一點分
      const bassFit = bmax ? Math.max(b.bass[st.root], (st.q === 'sus4' ? PRIOR.invSus : PRIOR.inv3) * b.bass[(st.root + iv[1]) % 12], PRIOR.inv5 * b.bass[(st.root + iv[2]) % 12]) / bmax : 0;
      // 根音要聽得到：根音（高音區或低音）幾乎聽不到（不到這拍最強音的 1/4）就扣分（只扣不加，轉位和弦不受影響；避免 Cadd9 在完全沒有 C 的拍子勝過 Em7）
      const rootLvl = lvl[bi][st.root];
      row[s] = c + PRIOR.bassW * bassFit + PRIOR[st.q] + PRIOR.rootW * Math.min(0, rootLvl - PRIOR.rootMin);
    }
    // N.C.：幾乎沒有聲音時才會勝出
    row[N_STATE] = b.energy < 0.06 ? 1.2 : b.energy < 0.12 ? 0.2 : -1;
    // 沒有音高的聲音（MV 開頭的對話、環境音、鼓獨奏）：12 個半音差不多一樣大 → N.C.，不要硬猜和弦
    let tm = 0, ts = 0;
    for (const x of b.treble) { ts += x; if (x > tm) tm = x; }
    const tonal = ts ? tm / (ts / 12) : 0;
    if (b.concentration != null && b.concentration < NC_TONAL.broadband) row[N_STATE] = 3;
    else if (tonal < NC_TONAL.flat) row[N_STATE] = Math.max(row[N_STATE], 1.2);
    else if (tonal < NC_TONAL.weak) row[N_STATE] = Math.max(row[N_STATE], 0.2);
    S.push(row);
  }
  return S;
}

/**
 * Viterbi 解碼。
 * opts.barPos(i)：第 i 拍在小節中的位置（沒有小節資訊時回傳 null）
 * 換和弦在第 1、3 拍比較容易，其他拍要更有把握才換。
 * opts.fixed：Map(拍 → 狀態索引或 -1)，使用者改過的拍子固定不動
 */
/** 換和弦的代價：小節第一拍最便宜、第三拍其次、第二四拍（弱拍）最貴 */
export const TRANS = { none: 2.2, bar: 1.4, strong: 2.4, weak: 4.5 };
/**
 * 低音換了 → 比較容易換和弦（一小節 3 拍 + 1 拍，例如 G 三拍接 D/F# 一拍）。
 * 條件：這拍最強的低音和上一拍不同、上一拍的低音已經不響、新低音不是目前和弦的音（G 和弦裡沒有 F#）。
 * 哪些和弦拿到優惠（換過去的代價減 cut）：
 *   新低音是它的根音（Em7 → Cadd9，低音 E → C）；
 *   新低音是它的三音或五音（轉位，例如 D/F#），而且它不含上一拍的低音（低音在同一個和弦裡走動不算）。
 *   sus4 的四度不算轉位低音（Gsus4 底下彈 C 多半其實是 C 和弦）。
 * 上一拍最強的兩個低音差不多大（差不到 amb）時，分不出舊低音是哪個：兩個都已經不響才用這個訊號（晴天：第 3 拍 B、G 一樣大，第 4 拍換 F#）。
 */
export const BASS_CUE = { cut: 3, drop: 0.75, amb: 0.85, both: 1 };
const TONE_MASK = STATES.map(({ root, q }) => QUALITIES[q].iv.reduce((m, iv) => m | (1 << ((root + iv) % 12)), 0));
const top2 = v => { let a = 0; for (let p = 1; p < 12; p++) if (v[p] > v[a]) a = p; let b = a ? 0 : 1; for (let p = 0; p < 12; p++) if (p !== a && v[p] > v[b]) b = p; return [a, b]; };
export function bassCues(bf) {
  return bf.map((b, i) => {
    if (!i) return null;
    const [now] = top2(b.bass), [prev, prev2] = top2(bf[i - 1].bass);
    const pv = bf[i - 1].bass;
    if (!b.bass[now] || !pv[prev] || now === prev) return null;
    // 上一拍最強的兩個低音差不多大：分不出舊低音是哪個 → 兩個都要已經不響、新低音也不是其中之一，才算換了低音
    const amb = pv[prev2] > BASS_CUE.amb * pv[prev];
    if (amb && (!BASS_CUE.both || now === prev2 || b.bass[prev2] > BASS_CUE.drop * b.bass[now])) return null;
    if (b.bass[prev] > BASS_CUE.drop * b.bass[now]) return null;      // 上一拍的低音還在響（分解和弦、經過音）
    const ok = new Uint8Array(N_STATE + 1);
    STATES.forEach(({ root, q }, k) => {
      if (root === now) { ok[k] = 1; return; }
      const iv = QUALITIES[q].iv;
      const inv = [iv[1], iv[2]].filter(x => x === 3 || x === 4 || x === 7).map(x => (root + x) % 12); // 三音、五音（sus 的四度不算）
      if (inv.includes(now) && !(TONE_MASK[k] >> prev & 1) && !(amb && TONE_MASK[k] >> prev2 & 1)) ok[k] = 1;
    });
    return { now, ok };
  });
}
export function viterbi(S, { barPos = () => null, beatsPerBar = 4, fixed = null, cues = null } = {}) {
  const n = S.length, K = N_STATE + 1;
  if (!n) return [];
  const beta = 9;
  const strong = beatsPerBar === 3 ? [0] : beatsPerBar === 6 ? [0, 3] : [0, 2];
  const delta = new Float64Array(K), next = new Float64Array(K);
  const back = new Array(n);
  for (let k = 0; k < K; k++) delta[k] = beta * S[0][k];
  for (let i = 1; i < n; i++) {
    const pos = barPos(i);
    const pen = pos == null ? TRANS.none : pos === 0 ? TRANS.bar : strong.includes(pos) ? TRANS.strong : TRANS.weak;
    let bestK = 0;
    for (let k = 1; k < K; k++) if (delta[k] > delta[bestK]) bestK = k;
    const bp = new Int16Array(K);
    const c = cues && cues[i];
    const cue = c && bestK < N_STATE && !(TONE_MASK[bestK] >> c.now & 1) ? c.ok : null; // 新低音不在目前的和弦裡
    for (let k = 0; k < K; k++) {
      const stay = delta[k], move = delta[bestK] - (cue && cue[k] && pos !== 0 ? Math.max(0, pen - BASS_CUE.cut) : pen);
      if (stay >= move || bestK === k) { next[k] = stay; bp[k] = k; }
      else { next[k] = move; bp[k] = bestK; }
      next[k] += beta * S[i][k];
    }
    back[i] = bp;
    for (let k = 0; k < K; k++) delta[k] = next[k];
  }
  let k = 0;
  for (let j = 1; j < K; j++) if (delta[j] > delta[k]) k = j;
  const path = new Array(n);
  for (let i = n - 1; i >= 0; i--) { path[i] = k; if (i) k = back[i][k]; }
  return path;
}

/** 把逐拍狀態合併成和弦事件 [{ b, root, q, bass, conf, alts }] */
export function pathToEvents(path, S, bf) {
  const events = [];
  for (let i = 0; i < path.length; i++) {
    if (i && path[i] === path[i - 1]) continue;
    let j = i + 1;
    while (j < path.length && path[j] === path[i]) j++;
    events.push(makeEvent(i, j, path[i], S, bf));
  }
  return events;
}

function makeEvent(i, j, state, S, bf) {
  if (state === N_STATE) return { b: i, root: null, q: null, bass: null, conf: 1 };
  const { root, q } = STATES[state];
  // 這段的平均分數 → 信心與候選
  const avg = new Float64Array(N_STATE);
  for (let b = i; b < j; b++) for (let s = 0; s < N_STATE; s++) avg[s] += S[b][s] / (j - i);
  const order = [...avg.keys()].sort((x, y) => avg[y] - avg[x]);
  // 信心：與「不同根音或不同大小調」的最佳對手的差距
  const mine = avg[state];
  const third = st => (QUALITIES[STATES[st].q].iv.includes(3) ? 'm' : 'M');
  let rival = -Infinity;
  for (const s of order) {
    if (s === state) continue;
    if (STATES[s].root === root && third(s) === third(state)) continue;
    rival = avg[s]; break;
  }
  const margin = mine - rival;
  const conf = Math.max(0, Math.min(1, 0.5 + margin * 4));
  const alts = [];
  for (const s of order) {
    if (s === state) continue;
    alts.push({ root: STATES[s].root, q: STATES[s].q });
    if (alts.length === 4) break;
  }
  // 轉位：低音明顯落在三音／五音／七音上
  let bass = null;
  const bs = new Float64Array(12);
  for (let b = i; b < j; b++) for (let p = 0; p < 12; p++) bs[p] += bf[b].bass[p];
  let top = 0;
  for (let p = 1; p < 12; p++) if (bs[p] > bs[top]) top = p;
  const iv = (top - root + 12) % 12;
  // 和弦第一拍的低音就是根音 → 原位（分解和弦第二拍才彈到三音／五音不算轉位）
  let fm = 0; for (const x of bf[i].bass) if (x > fm) fm = x;
  const rootFirst = fm > 0 && bf[i].bass[root] >= 0.8 * fm;
  if (!rootFirst && top !== root && QUALITIES[q].iv.includes(iv) && iv !== 0 && bs[top] > 1.35 * bs[root] && conf > 0.45) bass = top;
  return { b: i, root, q, bass, conf: Math.round(conf * 100) / 100, alts };
}

/**
 * 依小節資訊辨識和弦。fixedEvents：使用者改過的和弦（會保留）。
 * bars：每小節第一拍的拍號索引。
 */
/**
 * 調性的偏好：這個調的和弦加一點分數，常見的借用和弦（bVII、iv、bVI、bIII）與副屬和弦（II、III、VI、VII 大三／屬七）加少一點。
 * 只是輕輕偏向，聲音很明確的調外和弦還是會出來（轉調也照樣抓得到）。
 */
export const KEY_PRIOR = { dia: 0.12, bor: 0.06 };
const keyPriorCache = new Map();
export function keyPrior(tonic, mode) {
  const id = tonic + mode;
  if (keyPriorCache.has(id)) return keyPriorCache.get(id);
  const rel = mode === 'minor' ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const scale = new Set(rel.map(i => (tonic + i) % 12));
  if (mode === 'minor') scale.add((tonic + 11) % 12); // 和聲小調的導音（V、V7）
  const borrowed = new Set((mode === 'minor' ? [] : [10, 5, 8, 3]).map(i => (tonic + i) % 12)); // 大調借用：bVII、iv、bVI、bIII 的根音
  const secDom = new Set((mode === 'minor' ? [0, 2, 5] : [2, 4, 9, 11]).map(i => (tonic + i) % 12));
  const out = new Float64Array(N_STATE + 1);
  STATES.forEach(({ root, q }, k) => {
    const tones = QUALITIES[q].iv.map(iv => (root + iv) % 12);
    if (tones.every(pc => scale.has(pc))) out[k] = KEY_PRIOR.dia;
    else if (borrowed.has(root) && (q === 'maj' || q === 'min' || q === 'maj7' || q === 'm7')) {
      // 借用和弦：同主音小調的和弦（bVII、bVI、bIII 大三，iv 小三）
      const minorScale = [0, 2, 3, 5, 7, 8, 10].map(i => (tonic + i) % 12);
      if (tones.every(pc => minorScale.includes(pc))) out[k] = KEY_PRIOR.bor;
    } else if (secDom.has(root) && (q === 'maj' || q === '7')) out[k] = KEY_PRIOR.bor;
  });
  keyPriorCache.set(id, out);
  return out;
}

/**
 * 哪些拍子是音樂：整首一起判斷（兩個狀態的 Viterbi：音樂／不是音樂）。
 * 每拍的證據是「有音高的程度」（12 半音能量 最大／平均，對數尺度，thr 為中性點）；
 * 換狀態要付 sw 的代價，所以要持續好幾拍的證據才會切換：
 *   MV 開頭／中間／結尾的對白、音效（說話的母音偶爾一拍有音高，但不持續）→ 不是音樂；
 *   歌曲中間幾拍比較沒音高（鼓、停頓）→ 還是音樂。
 * 回傳 Uint8Array（1 = 音樂）。
 */
export const MUSIC = { thr: 2.2, unit: 1.5, cap: 1.5, sw: 4, quiet: 0.04, midMin: 12 };
export function tonality(b) { let s = 0, m = 0; for (const x of b.treble) { s += x; if (x > m) m = x; } return s ? m / (s / 12) : 0; }
export function musicMask(bf) {
  const n = bf.length, out = new Uint8Array(n);
  if (!n) return out;
  const ev = bf.map(b => {
    const t = tonality(b);
    let m = t > 0 ? Math.log(t / MUSIC.thr) / Math.log(MUSIC.unit) : -MUSIC.cap;
    m = Math.max(-MUSIC.cap, Math.min(MUSIC.cap, m));
    return b.energy < MUSIC.quiet ? Math.min(0, m) * 0.5 : m; // 幾乎無聲：只當作弱的反證（歌曲中間的停頓不會切斷）
  });
  // 狀態 0 = 不是音樂、1 = 音樂
  let s0 = -ev[0], s1 = ev[0];
  const back = new Uint8Array(n * 2);
  for (let i = 1; i < n; i++) {
    const a0 = s0 >= s1 - MUSIC.sw ? 0 : 1, a1 = s1 >= s0 - MUSIC.sw ? 1 : 0;
    const n0 = (a0 ? s1 - MUSIC.sw : s0) - ev[i], n1 = (a1 ? s1 : s0 - MUSIC.sw) + ev[i];
    back[i * 2] = a0; back[i * 2 + 1] = a1; s0 = n0; s1 = n1;
  }
  let st = s1 >= s0 ? 1 : 0;
  for (let i = n - 1; i >= 0; i--) { out[i] = st; if (i) st = back[i * 2 + st]; }
  if (!out.some(Boolean)) { out.fill(1); return out; } // 整首都不像音樂（例如純鼓）：不要整首 N.C.
  // 歌曲中間太短的「不是音樂」（鼓的過門、強音、停頓）還是算音樂；MV 中間插的對白通常很長
  const first = out.indexOf(1), last = out.lastIndexOf(1);
  for (let i = first; i <= last;) {
    if (out[i]) { i++; continue; }
    let j = i; while (j <= last && !out[j]) j++;
    if (j - i < MUSIC.midMin) out.fill(1, i, j);
    i = j;
  }
  return out;
}
/** 相容舊版：音樂從哪一拍開始 */
export function musicStartBeat(bf) { const m = musicMask(bf); const i = m.indexOf(1); return i < 0 ? 0 : i; }

export function decodeChords(bf, { bars = null, beatsPerBar = 4, fixedEvents = [], keyAt = null, ncBefore = 0, music = null } = {}) {
  const S = emissionScores(bf);
  // 不是音樂的拍子（MV 的對白、音效）一律 N.C.
  for (let i = 0; i < S.length; i++) if (i < ncBefore || (music && !music[i])) S[i][N_STATE] = 9;
  // keyAt(拍) → { tonic(0–11), mode }：依當時的調加上偏好
  if (keyAt) for (let i = 0; i < S.length; i++) { const k = keyAt(i); if (!k) continue; const kp = keyPrior(k.tonic, k.mode); for (let s = 0; s < N_STATE; s++) S[i][s] += kp[s]; }
  let barPos = () => null;
  if (bars && bars.length) {
    const pos = new Array(bf.length).fill(null);
    for (let k = 0; k < bars.length; k++) {
      const end = k + 1 < bars.length ? bars[k + 1] : bf.length;
      for (let i = bars[k]; i < end && i < bf.length; i++) pos[i] = i - bars[k];
    }
    // 弱起拍（第一小節之前）
    for (let i = 0; i < (bars[0] || 0); i++) pos[i] = (beatsPerBar - (bars[0] - i) % beatsPerBar) % beatsPerBar;
    barPos = i => pos[i];
  }
  const cues = bassCues(bf);
  if (!fixedEvents.length) return pathToEvents(viterbi(S, { barPos, beatsPerBar, cues }), S, bf);

  // 有固定的和弦：把被固定和弦覆蓋的拍子切開，其餘段落各自解碼
  const covered = new Array(bf.length).fill(false);
  const sorted = [...fixedEvents].sort((a, b) => a.b - b.b);
  sorted.forEach(ev => { for (let i = ev.b; i < (ev.end ?? ev.b + 1) && i < bf.length; i++) covered[i] = true; });
  const events = sorted.map(ev => { const { end, ...rest } = ev; return rest; });
  let i = 0;
  while (i < bf.length) {
    if (covered[i]) { i++; continue; }
    let j = i;
    while (j < bf.length && !covered[j]) j++;
    const subS = S.slice(i, j), subBf = bf.slice(i, j);
    const path = viterbi(subS, { barPos: k => barPos(i + k), beatsPerBar, cues: cues.slice(i, j) });
    for (const ev of pathToEvents(path, subS, subBf)) events.push({ ...ev, b: ev.b + i });
    i = j;
  }
  return events.sort((a, b) => a.b - b.b);
}

export { N_STATE };
// 最終命名使用未經重複小節平均的聲音。延伸音要持續出現，避免把單拍經過音寫進和弦。
// 原混音只用來佐證可能被人聲遮罩一起扣掉的伴奏音。
export function refineQualities(events, bf, raw = bf) {
  const repeated = new Map();
  const altered = new Map();
  for (let i = 0; i < events.length; i++) {
    const c = events[i];
    if (c.edited || c.root == null) continue;
    const end = events[i + 1]?.b ?? bf.length;
    const len = end - c.b;
    if (len < 2) {
      if (c.bass != null) c.conf = Math.min(c.conf ?? 1, 0.85);
      continue;
    }
    const tone = (iv, threshold = 0.2) => {
      const pc = (c.root + iv) % 12;
      let sum = 0, present = 0;
      for (let b = c.b; b < end; b++) {
        const t = bf[b].treble[pc];
        const level = t + 0.5 * Math.min(0.4, Math.max(0, raw[b].treble[pc] - t));
        sum += level;
        if (level >= threshold) present++;
      }
      return present * 2 > len ? sum / len : 0;
    };
    // 小七和弦接低音下行時，後三音也能拼成關係大調三和弦。
    // 若原根音仍在、低音走到小七度，優先保留同一和聲的轉位。
    const prev = events[i - 1];
    if (prev?.q === 'm7' && prev.bass == null && c.q === 'maj' &&
        c.root === (prev.root + 3) % 12 && c.bass === (prev.root + 10) % 12 &&
        tone(9) >= 0.3 && len <= c.b - prev.b) {
      c.alts = [{ root: c.root, q: c.q }, ...(c.alts || []).filter(a => a.root !== prev.root || a.q !== 'm7')].slice(0, 4);
      c.root = prev.root;
      c.q = 'm7';
      c.conf = Math.min(c.conf ?? 1, 0.45);
      continue;
    }
    const before = c.q;
    let uncertain = false;
    if (c.q === 'maj' || c.q === 'maj7' || c.q === 'add9') {
      const ninth = tone(2), seventh = tone(11);
      if (seventh >= (before === 'maj' || len > 4 ? 0.78 : 0.56) && seventh >= ninth - 0.22) c.q = 'maj7';
      else if (ninth >= 0.78 && ninth > seventh + 0.16 && bf.slice(c.b, end).every(b => b.treble[(c.root + 2) % 12] >= 0.45)) c.q = 'add9';
      // 輕彈的九音須在同一和聲位置多次出現，且高於兩側的頻譜噪聲。
      if (c.q === 'maj' && c.bass == null && len >= 3 && ninth > 0) {
        const key = [events[i - 1]?.root, c.root, events[i + 1]?.root, len].join('/');
        const floor = (tone(1, 0) + tone(3, 0) + tone(6, 0) + tone(8, 0)) / 4;
        if (!repeated.has(key)) repeated.set(key, []);
        const levels = bf.slice(c.b, end).map(b => b.treble[(c.root + 2) % 12]);
        const sustained = Math.min(...levels) >= 0.18 && Math.max(...levels) - Math.min(...levels) < 0.4;
        repeated.get(key).push({ c, level: ninth - floor, seventh, sustained });
      }
      uncertain = Math.max(ninth, seventh) > 0.4 && Math.abs(ninth - seventh) < 0.2;
    } else if (c.q === 'sus4' && tone(5, 0) >= 0.3 && tone(5, 0) >= tone(4, 0)) {
      // 掛四到屬七的解決有時不換低音。只有七音持續且三音上升、
      // 四音減弱才切開，同根音的普通 sus4 不自動加七音。
      const next = events[i + 1];
      const dominant = next && next.root === (c.root + 5) % 12;
      const middle = c.b + Math.floor(len / 2);
      const shift = iv => {
        const pc = (c.root + iv) % 12;
        let d = 0;
        for (let b = c.b; b < end; b++) d += bf[b].treble[pc] / (b < middle ? c.b - middle : end - middle);
        return d;
      };
      if (tone(10) >= 0.45) c.q = '7sus4';
      if (dominant && len >= 4 && c.bass == null && tone(10, 0.15) >= 0.25 &&
          shift(4) > 0.15 && shift(5) < -0.15) {
        c.q = '7sus4';
        uncertain = true;
        i++;
        events.splice(i, 0, { b: middle, root: c.root, bass: null, q: '7', conf: 0.45,
          alts: [{ root: c.root, q: '7sus4' }, { root: c.root, q: 'maj' }] });
      }
    } else if (c.q === '7' && tone(1) >= 0.55 && tone(1) > tone(2) + 0.2) {
      c.ext = ['b9'];
    } else if (c.q === '7' && !c.ext?.length && c.bass == null && len >= 3 &&
        events[i + 1]?.root === (c.root + 5) % 12 && ['min', 'm7'].includes(events[i + 1].q) &&
        tone(4) >= 0.4 && tone(10) >= 0.4) {
      // 小調屬七的弱降九音：原混音與去旋律後的頻譜須在同一拍交會。
      // 另外要求其他拍也有殘留，排除孤立經過音和明顯的自然九音。
      const pc = (c.root + 1) % 12;
      const levels = bf.slice(c.b, end).map(x => x.treble[pc]);
      const natural = bf.slice(c.b, end).reduce((sum, x) => sum + x.treble[(pc + 1) % 12], 0) / len;
      const sustained = levels.filter(x => x >= 0.12).length >= 2 && natural < 0.35;
      for (let j = 0; sustained && j < len; j++) {
        const b = c.b + j;
        if (levels[j] < 0.15 || raw[b].treble[pc] < 0.35 ||
            levels[j] + 0.03 < bf[b].treble[(pc + 1) % 12]) continue;
        const key = [c.root, len, j].join('/');
        if (!altered.has(key)) altered.set(key, []);
        altered.get(key).push(c);
      }
    }
    if (c.q !== before) {
      const alts = [{ root: c.root, q: before }, ...(c.alts || [])];
      c.alts = alts.filter(a => a.q !== c.q || a.root !== c.root).slice(0, 4);
    }
    // 原有分數只代表根音與大小調，不能當成延伸音和轉位的信心。
    const cap = uncertain ? 0.45 : c.q !== before || c.ext ? 0.7 : c.bass != null ? 0.85 : 0.95;
    c.conf = Math.min(c.conf ?? 1, cap);
  }
  // 同根音、同長度且相同拍位重現才標示，保留普通屬七供切換。
  for (const group of altered.values()) {
    if (group.length < 2) continue;
    for (const c of group) {
      if (c.ext?.length) continue;
      c.ext = ['b9'];
      c.conf = Math.min(c.conf ?? 1, 0.45);
      c.alts = [{ root: c.root, q: '7' }, ...(c.alts || [])].slice(0, 4);
    }
  }
  // 多次聽到持續九音後，其他上下文仍須有更強的本地證據才可沿用。
  const supported = new Set(), regularGroups = new Set();
  for (const group of repeated.values()) {
    const audible = group.filter(x => x.sustained && x.level >= 0.15 && x.seventh < 0.5);
    if (audible.length < 4 || audible.length < 0.5 * group.length) continue;
    supported.add(group[0].c.root);
    regularGroups.add(group);
  }
  for (const group of repeated.values()) {
    if (!supported.has(group[0].c.root)) continue;
    const regular = regularGroups.has(group);
    for (const { c, level, seventh } of group) {
      if (level < (regular ? 0.15 : 0.23) || seventh >= 0.5) continue;
      c.q = 'add9';
      c.conf = Math.min(c.conf, 0.45);
      c.alts = [{ root: c.root, q: 'maj' }, ...(c.alts || []).filter(a => a.root !== c.root || a.q !== 'add9')].slice(0, 4);
    }
  }
}

// 在調性明確的終止式中，檢查被旋律蓋住的七音及掛四解決。
// 調性只縮小候選範圍；仍需有逐拍證據，並保留原名稱供使用者選回。
export function refineCadences(events, bf, tonicAt) {
  const recurring = new Map();
  for (const c of events) {
    if (c.root == null || c.edited || c.bass != null || c.q !== 'maj7') continue;
    recurring.set(c.root, (recurring.get(c.root) || 0) + 1);
  }
  function change(c, q) {
    if (c.q === q) return;
    const alts = (c.alts || []).filter(x => x.root !== c.root || (x.q !== q && x.q !== c.q));
    c.alts = [{ root: c.root, q: c.q }, ...alts].slice(0, 4);
    c.q = q;
    c.conf = Math.min(c.conf ?? 1, 0.45);
  }
  for (let i = 0; i + 1 < events.length; i++) {
    const c = events[i], next = events[i + 1], prev = events[i - 1];
    if (c.root == null || c.edited || c.bass != null || c.ext?.length) continue;
    const tonic = tonicAt(c.b), dom = (tonic + 7) % 12, sub = (tonic + 5) % 12;
    const len = next.b - c.b;
    if (len < 2) continue;
    const mean = (iv, a = c.b, b = next.b) => {
      let sum = 0;
      for (let t = a; t < b; t++) sum += bf[t].treble[(c.root + iv) % 12];
      return sum / (b - a);
    };
    if (c.root === sub && next.root === dom && ['maj', 'add9'].includes(c.q) &&
        recurring.get(sub) >= 3 && mean(11) >= 0.32 && mean(11) > mean(10) + 0.12 &&
        mean(4) > 0.4 && mean(11) > mean(2) * 0.4) {
      change(c, 'maj7');
    }
    if (c.root !== dom || next.root !== tonic || c.q !== 'sus4' || prev?.root !== sub) continue;
    const middle = c.b + Math.floor(len / 2);
    const third = mean(4), fourth = mean(5), seventh = mean(10);
    if (fourth < 0.45 || seventh < 0.17 || mean(7) < 0.4) continue;
    if (len >= 4 && mean(4, middle) > mean(4, c.b, middle) &&
        mean(5, middle) + 0.12 < mean(5, c.b, middle) && mean(4, middle) > 0.22) {
      change(c, '7sus4');
      events.splice(i + 1, 0, { b: middle, root: dom, bass: null, q: '7', conf: 0.45,
        alts: [{ root: dom, q: 'sus4' }, { root: dom, q: '7sus4' }] });
      i++;
    } else if (third > 0.35 && third >= fourth * 0.48 && seventh >= 0.18) {
      change(c, '7');
    }
  }
}
