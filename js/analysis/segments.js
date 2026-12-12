// 段落辨識：以「每小節的和聲內容」做自相似矩陣，找出重複的段落並命名
import { majmin } from '../theory/chord.js';

let idSeq = 0;
export const sectionId = () => 's' + Date.now().toString(36) + (idSeq++).toString(36);

/** 每小節特徵：12 維半音平均 + 每拍和弦標記 */
function barFeatures(bf, bars, chords) {
  const chordAt = new Array(bf.length).fill('N');
  chords.forEach((c, i) => {
    const end = i + 1 < chords.length ? chords[i + 1].b : bf.length;
    for (let k = c.b; k < end; k++) chordAt[k] = majmin(c);
  });
  return bars.map((start, i) => {
    const end = i + 1 < bars.length ? bars[i + 1] : bf.length;
    const v = new Float64Array(12);
    let e = 0;
    for (let k = start; k < end; k++) {
      for (let p = 0; p < 12; p++) v[p] += bf[k].treble[p] + 0.5 * bf[k].bass[p];
      e += bf[k].energy;
    }
    let n = 0;
    for (const x of v) n += x * x;
    n = Math.sqrt(n) || 1;
    return { v: v.map(x => x / n), labels: chordAt.slice(start, end), energy: e / Math.max(1, end - start) };
  });
}

function barSim(a, b) {
  let c = 0;
  for (let p = 0; p < 12; p++) c += a.v[p] * b.v[p];
  const len = Math.min(a.labels.length, b.labels.length);
  let same = 0;
  for (let k = 0; k < len; k++) if (a.labels[k] === b.labels[k]) same++;
  return 0.5 * c + 0.5 * (len ? same / len : 0);
}

/** 兩段的相似度（逐小節對齊後平均） */
function segSim(F, a, b) {
  const la = a[1] - a[0], lb = b[1] - b[0];
  const len = Math.min(la, lb);
  if (len < 2 || Math.max(la, lb) > len * 1.5) return 0;
  let s = 0;
  for (let k = 0; k < len; k++) s += barSim(F[a[0] + k], F[b[0] + k]);
  return s / len;
}

export function detectSections({ bf, bars, chords }) {
  const nb = bars.length;
  const single = [{ id: sectionId(), label: 'Verse', group: 'A', startBar: 0, endBar: nb, key: null }];
  if (nb < 12) return single;
  const F = barFeatures(bf, bars, chords);
  const P = 4; // 流行歌多以 4 小節為一個樂句

  // 1. 試 4 種樂句起點，挑重複最明顯的切法
  let best = null;
  for (let off = 0; off < P; off++) {
    const phrases = [];
    if (off) phrases.push([0, off]);
    for (let a = off; a < nb; a += P) phrases.push([a, Math.min(nb, a + P)]);
    // 最後不足一句的併入前一句
    if (phrases.length > 1 && phrases[phrases.length - 1][1] - phrases[phrases.length - 1][0] < P) {
      const last = phrases.pop();
      phrases[phrases.length - 1][1] = last[1];
    }
    const lab = clusterPhrases(F, phrases);
    let rep = 0;
    for (let i = 0; i < lab.length; i++) if (lab.some((l, j) => j !== i && l === lab[i])) rep++;
    const score = rep - (off ? 0.5 : 0);
    if (!best || score > best.score) best = { score, phrases, lab };
  }
  const { phrases, lab } = best;

  // 2. 相鄰兩句若在別處也一起出現，就合成一段（8 小節）
  const secs = [];
  const pairAt = new Map();
  for (let i = 0; i + 1 < lab.length; i++) {
    const k = lab[i] + ',' + lab[i + 1];
    if (!pairAt.has(k)) pairAt.set(k, []);
    pairAt.get(k).push(i);
  }
  for (let i = 0; i < phrases.length;) {
    const k = i + 1 < lab.length ? lab[i] + ',' + lab[i + 1] : null;
    const occ = k ? pairAt.get(k).filter(j => Math.abs(j - i) >= 2) : [];
    if (occ.length) { secs.push({ a: phrases[i][0], b: phrases[i + 1][1], sig: k }); i += 2; }
    else { secs.push({ a: phrases[i][0], b: phrases[i][1], sig: String(lab[i]) }); i++; }
  }
  // 連續相同的單句合併（例如同一段旋律重複兩次）
  const merged = [];
  for (const s of secs) {
    const prev = merged[merged.length - 1];
    if (prev && !s.sig.includes(',') && prev.sig === s.sig && prev.b - prev.a <= P) { prev.b = s.b; prev.sig += '+'; }
    else merged.push({ ...s });
  }
  // 太短（1 小節）的段落併入相鄰段落
  for (let i = merged.length - 1; i >= 0 && merged.length > 1; i--) {
    if (merged[i].b - merged[i].a >= 2) continue;
    if (i > 0) merged[i - 1].b = merged[i].b; else merged[1].a = merged[0].a;
    merged.splice(i, 1);
  }
  if (merged.length < 2) return single;

  // 3. 分組與命名
  const sigs = [...new Set(merged.map(s => s.sig))];
  const group = merged.map(s => sigs.indexOf(s.sig));
  const labels = nameGroups(merged.map(s => [s.a, s.b]), group, F);
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  return merged.map((s, i) => ({
    id: sectionId(), label: labels[i], group: letters[group[i] % 26] + (group[i] >= 26 ? group[i] : ''),
    startBar: s.a, endBar: s.b, key: null,
  }));
}

/** 樂句分群，回傳每句的群組編號 */
function clusterPhrases(F, phrases) {
  const lab = new Array(phrases.length).fill(-1);
  let g = 0;
  for (let i = 0; i < phrases.length; i++) {
    if (lab[i] >= 0) continue;
    lab[i] = g;
    for (let j = i + 1; j < phrases.length; j++) {
      if (lab[j] < 0 && segSim(F, phrases[i], phrases[j]) > 0.8) lab[j] = g;
    }
    g++;
  }
  return lab;
}

/** 命名：重複最多、能量最高的是 Chorus；在 Chorus 前重複的是 Verse；頭尾單獨的是 Intro / Outro */
function nameGroups(segs, group, F) {
  const energy = segs.map(([a, b]) => { let e = 0; for (let k = a; k < b; k++) e += F[k].energy; return e / (b - a); });
  const ng = Math.max(...group) + 1;
  const info = [];
  for (let gi = 0; gi < ng; gi++) {
    const idx = group.map((x, i) => (x === gi ? i : -1)).filter(i => i >= 0);
    info.push({ gi, idx, count: idx.length, energy: idx.reduce((s, i) => s + energy[i], 0) / idx.length });
  }
  const repeated = info.filter(x => x.count >= 2);
  const name = new Array(ng).fill(null);
  if (repeated.length) {
    // 副歌：能量較高、重複較多；差不多時取較晚出現的那組
    const rank = x => x.energy + 0.05 * x.count + 0.02 * x.idx[0];
    const chorus = [...repeated].sort((a, b) => rank(b) - rank(a))[0];
    name[chorus.gi] = 'Chorus';
    const firstChorus = chorus.idx[0];
    const verse = repeated.filter(x => x !== chorus && x.idx[0] < firstChorus).sort((a, b) => a.idx[0] - b.idx[0])[0];
    if (verse) name[verse.gi] = 'Verse';
    for (const x of repeated) {
      if (name[x.gi]) continue;
      const before = x.idx.every(i => group[i + 1] === chorus.gi);
      name[x.gi] = before ? 'Pre-Chorus' : verse ? 'Bridge' : 'Verse';
    }
  }
  return segs.map((_, i) => {
    const gi = group[i];
    if (name[gi]) return name[gi];
    if (i === 0) return 'Intro';
    if (i === segs.length - 1) return 'Outro';
    return energy[i] < 0.5 ? 'Interlude' : 'Bridge';
  });
}
