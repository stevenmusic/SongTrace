// 和弦命中率：把 AI 的逐拍和弦和正確答案對齊後比較
import { QUALITIES, isNC } from '../../js/theory/chord.js';

/** AI 的 doc → 逐拍 [{ root, type, bass } | null]（從第一拍開始） */
export function predictedBeats(doc) {
  const out = [];
  const n = doc.beats.length;
  let ci = 0;
  for (let b = 0; b < n; b++) {
    while (ci + 1 < doc.chords.length && doc.chords[ci + 1].b <= b) ci++;
    const c = doc.chords[ci];
    if (!c || isNC(c)) { out.push(null); continue; }
    const iv = QUALITIES[c.q].iv;
    out.push({ root: c.root, type: iv.includes(4) ? 'maj' : iv.includes(3) ? 'min' : 'other', bass: c.bass });
  }
  return out;
}

const lab = c => (c ? `${c.root}:${c.type}` : 'N');

/**
 * 序列對齊（容許開頭弱起、少數多拍或少拍）後計算：
 *   majmin：根音 + 大小三和弦都對（不計正確答案為 sus 等的拍子）
 *   root：根音對
 */
export function scoreBeats(ref, pred) {
  // 去掉兩端的 N.C.
  const start = a => { let s = 0; while (s < a.length && !a[s]) s++; return s; };
  const trim = a => { let s = start(a), e = a.length; while (e > s && !a[e - 1]) e--; return a.slice(s, e); };
  const R = trim(ref), P = trim(pred);
  const pairs = new Map(); // 正確答案的拍 → AI 的拍
  const r0 = start(ref), p0 = start(pred);
  const n = R.length, m = P.length;
  if (!n || !m) return { majmin: 0, root: 0, refBeats: n, predBeats: m, ratio: 0, pairs };
  const GAP = -1.5;
  const sim = (a, b) => (lab(a) === lab(b) ? 1 : a && b && a.root === b.root ? 0.3 : -0.6);
  // 限制在對角線附近（速度相同時拍數應該接近）
  const band = Math.max(32, Math.abs(n - m) + 32);
  const W = m + 1;
  const D = new Float64Array((n + 1) * W).fill(-Infinity);
  const T = new Uint8Array((n + 1) * W);
  D[0] = 0;
  for (let i = 0; i <= n; i++) {
    const jc = Math.round(i * m / n);
    for (let j = Math.max(0, jc - band); j <= Math.min(m, jc + band); j++) {
      if (!i && !j) continue;
      let best = -Infinity, t = 0;
      if (i && j && D[(i - 1) * W + j - 1] > -Infinity) { best = D[(i - 1) * W + j - 1] + sim(R[i - 1], P[j - 1]); t = 1; }
      if (i && D[(i - 1) * W + j] + GAP > best) { best = D[(i - 1) * W + j] + GAP; t = 2; }
      if (j && D[i * W + j - 1] + GAP > best) { best = D[i * W + j - 1] + GAP; t = 3; }
      D[i * W + j] = best; T[i * W + j] = t;
    }
  }
  let i = n, j = m, mm = 0, rt = 0, counted = 0;
  while (i > 0 || j > 0) {
    const t = T[i * W + j];
    if (t === 1) {
      const a = R[i - 1], b = P[j - 1];
      if (a && a.type !== 'other') { counted++; if (lab(a) === lab(b)) mm++; }
      if (a && b && a.root === b.root) rt++;
      pairs.set(r0 + i - 1, p0 + j - 1);
      i--; j--;
    } else if (t === 2) { const a = R[i - 1]; if (a && a.type !== 'other') counted++; i--; }
    else if (t === 3) j--;
    else break;
  }
  const refChords = R.filter(Boolean).length;
  return {
    majmin: counted ? mm / counted : 0,
    root: refChords ? rt / refChords : 0,
    refBeats: n, predBeats: m, ratio: m / n, pairs,
  };
}

/**
 * 旋律命中率（依和弦對齊的拍子比較，正確答案來自 MusicXML）。
 * ref、pred：[{ s, d, p }]（格 = 十六分音符）；pairs：scoreBeats 回傳的拍子對應
 */
export function scoreMelody(ref, pred, pairs) {
  const at = (list, k) => { const n = list.find(x => k >= x.s && k < x.s + x.d); return n ? n.p : null; };
  let voiced = 0, hit = 0, chroma = 0, vrec = 0, unv = 0, fa = 0;
  for (const [rb, pb] of pairs) {
    for (let sub = 0; sub < 4; sub++) {
      const r = at(ref, rb * 4 + sub), p = at(pred, pb * 4 + sub);
      if (r == null) { unv++; if (p != null) fa++; continue; }
      voiced++;
      if (p != null) { vrec++; if (p === r) hit++; if ((p - r) % 12 === 0) chroma++; }
    }
  }
  return { pitch: voiced ? hit / voiced : 0, chroma: voiced ? chroma / voiced : 0, voicing: voiced ? vrec / voiced : 0, falseAlarm: unv ? fa / unv : 0, notes: ref.length };
}
