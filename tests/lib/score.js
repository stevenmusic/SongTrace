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
  const trim = a => { let s = 0, e = a.length; while (s < e && !a[s]) s++; while (e > s && !a[e - 1]) e--; return a.slice(s, e); };
  const R = trim(ref), P = trim(pred);
  const n = R.length, m = P.length;
  if (!n || !m) return { majmin: 0, root: 0, refBeats: n, predBeats: m, ratio: 0 };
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
      i--; j--;
    } else if (t === 2) { const a = R[i - 1]; if (a && a.type !== 'other') counted++; i--; }
    else if (t === 3) j--;
    else break;
  }
  const refChords = R.filter(Boolean).length;
  return {
    majmin: counted ? mm / counted : 0,
    root: refChords ? rt / refChords : 0,
    refBeats: n, predBeats: m, ratio: m / n,
  };
}
