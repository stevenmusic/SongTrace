// 段落辨識：以「每小節的和聲內容」做自相似矩陣，找出重複的段落並命名
import { majmin } from '../theory/chord.js';
import { pcOf } from '../theory/notes.js';

let idSeq = 0;
export const sectionId = () => 's' + Date.now().toString(36) + (idSeq++).toString(36);

/** 每小節特徵：12 維半音平均 + 每拍和弦（根音、大小調）+ 有人唱的比例（有旋律時） */
export function barFeatures(bf, bars, chords, melody = null) {
  // 人聲：每小節有人唱的格數比例（樂器補的旋律 i: 1 不算）；沒有旋律資料時不用
  const sung = melody && melody.some(n => !n.i) ? new Float64Array(bars.length) : null;
  if (sung) {
    const barOf = beat => { let k = -1; for (let i = 0; i < bars.length && bars[i] <= beat; i++) k = i; return k; };
    for (const n of melody) {
      if (n.i) continue;
      for (let t = n.s; t < n.s + n.d; t++) { const k = barOf(t >> 2); if (k >= 0) sung[k]++; }
    }
    bars.forEach((start, i) => { const end = i + 1 < bars.length ? bars[i + 1] : bf.length; sung[i] = Math.min(1, sung[i] / Math.max(1, 4 * (end - start)) / SEG.sing); });
  }
  const mel = sung ? barMelody(bars, bf.length, melody) : null;
  const chordAt = new Array(bf.length).fill(null);
  chords.forEach((c, i) => {
    const end = i + 1 < chords.length ? chords[i + 1].b : bf.length;
    const m = majmin(c);
    const lab = m === 'N' ? null : { r: c.root, t: m.split(':')[1] };
    for (let k = c.b; k < end; k++) chordAt[k] = lab;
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
    return { v: v.map(x => x / n), labels: chordAt.slice(start, end), energy: e / Math.max(1, end - start), sung: sung ? sung[i] : null, mel: mel ? mel[i] : null };
  });
}

/**
 * 每小節的旋律：每拍唱了哪些音名（拍數 × 12，依長度加權）。唱不到一拍的小節不算（null）。
 * 和弦一樣、旋律不同的是不同段落（晴天「故事的小黃花」主歌和「為妳翹課的那一天」導歌和弦都是 Em7 Cadd9 | G D/F#）
 */
function barMelody(bars, nBeats, melody) {
  const notes = melody.filter(n => !n.i);
  return bars.map((start, i) => {
    const end = i + 1 < bars.length ? bars[i + 1] : nBeats, L = end - start;
    const v = new Float64Array(L * 12);
    let ticks = 0;
    for (const n of notes) {
      const a = Math.max(n.s, start * 4), b = Math.min(n.s + n.d, end * 4);
      for (let t = a; t < b; t++) { v[((t >> 2) - start) * 12 + (((n.p % 12) + 12) % 12)]++; ticks++; }
    }
    return ticks >= 4 ? v : null;
  });
}
function melodySim(a, b, shift) {
  const L = Math.min(a.length, b.length) / 12;
  let d = 0, x = 0, y = 0;
  for (let k = 0; k < L; k++) for (let p = 0; p < 12; p++) {
    const u = a[k * 12 + ((p + shift) % 12)], w = b[k * 12 + p];
    d += u * w; x += u * u; y += w * w;
  }
  return x && y ? d / Math.sqrt(x * y) : 0;
}

/** 兩小節的相似度；shift：把 b 移調 shift 個半音再比（找轉調後的重複） */
function barSim(a, b, shift = 0) {
  let c = 0;
  for (let p = 0; p < 12; p++) c += a.v[(p + shift) % 12] * b.v[p];
  const len = Math.min(a.labels.length, b.labels.length);
  let same = 0;
  for (let k = 0; k < len; k++) {
    const x = a.labels[k], y = b.labels[k];
    if ((!x && !y) || (x && y && x.t === y.t && x.r === (y.r + shift) % 12)) same++;
  }
  // 和弦是否相同比音色更能分辨段落，所以權重較高
  // 有人唱和沒人唱的小節（前奏 vs 主歌，和弦一模一樣）要分得開
  const voc = a.sung != null && b.sung != null ? SEG.voc * Math.abs(a.sung - b.sung) : 0;
  // 兩小節都有人唱：旋律也要像（同一段的重複約 0.75，不同段約 0.3）；旋律不像就扣分，像的不加分
  const mel = a.mel && b.mel && SEG.mel ? SEG.mel * Math.max(0, SEG.melOk - melodySim(a.mel, b.mel, shift)) : 0;
  return 0.35 * c + 0.65 * (len ? same / len : 0) - voc - mel;
}

/** 兩段的相似度（逐小節對齊後平均）。anyKey：允許移調後相同 */
export function segSim(F, a, b, anyKey = false) {
  const la = a[1] - a[0], lb = b[1] - b[0];
  const len = Math.min(la, lb);
  if (len < 2 || Math.max(la, lb) > len * 1.5) return 0;
  let best = 0;
  for (let shift = 0; shift < (anyKey ? 12 : 1); shift++) {
    let s = 0;
    for (let k = 0; k < len; k++) s += barSim(F[a[0] + k], F[b[0] + k], shift);
    best = Math.max(best, s / len - (shift ? 0.03 : 0));
  }
  return best;
}

/**
 * 每個小節線的「新段落程度」（重複結構的改變）。
 * 每小節記下「往前／往後隔幾小節有一樣的小節」（lag 特徵）：
 *   主歌一直循環（Em7 Cadd9 | G D/F#）→ 每隔 2、4、6… 小節就重複；副歌 → 隔 8 小節（第二次副歌）才重複。
 * 同一段裡這個特徵差不多，換段時突然改變。比較小節線前 w 小節和後 w 小節的平均特徵，差越多越像段落開頭。
 * （直接比和弦像不像不行：副歌每小節的和弦都不同，看不出「這裡開始是一段」。）
 */
export const SEG = { mel: 1, melOk: 0.6, preChorus: 1, mode: 'dp', pairDP: 1, pairMin: 0.7, pairAvg: 0.78, phase: 0.15, lone: 0.3, nov: 0.6, voc: 0.35, sing: 0.3, w: 4, sharp: 0.7, base: 0.45, cad: 0, len: { 1: 0.9, 2: 0.4, 3: 0.55, 4: 0, 5: 0.55, 6: 0.4, 8: 0.1 } };
export function novelty(F) {
  const n = F.length, w = SEG.w;
  const R = F.map((a, i) => {
    const r = new Float64Array(2 * n);
    for (let j = 0; j < n; j++) if (j !== i) r[j - i + n] = Math.max(0, (barSim(a, F[j]) - SEG.sharp) / (1 - SEG.sharp));
    return r;
  });
  const mean = (a, b) => { const m = new Float64Array(2 * n); for (let i = a; i < b; i++) for (let l = 0; l < 2 * n; l++) m[l] += R[i][l] / (b - a); return m; };
  const N = new Float64Array(n + 1);
  for (let k = 1; k < n; k++) {
    const A = mean(Math.max(0, k - w), k), B = mean(k, Math.min(n, k + w));
    let d = 0, na = 0, nb = 0;
    for (let l = 0; l < 2 * n; l++) { d += A[l] * B[l]; na += A[l] * A[l]; nb += B[l] * B[l]; }
    N[k] = na && nb ? 1 - d / Math.sqrt(na * nb) : na || nb ? 1 : 0;
  }
  return N;
}

/**
 * 找段落邊界（取代「整首用同一個 4 小節格子」）：
 *   - 從音樂真正開始的小節算起（開頭沒有音樂的小節自成一段）。
 *   - 每個小節線的分數 = 新段落程度（重複結構改變，見 novelty）− base；
 *     可選：前一小節結束在屬和弦（V）、這小節第一個和弦是主和弦（I）再加 cad。預設關（0）：ii–V–I 的歌在句子中間就有 V→I，會切錯。
 *   - 每句的長度以 4 小節為主，其他長度扣分（SEG.len）；用動態規劃挑總分最高的切法。
 *   - 中間多出 2 小節（過門）也不會讓後面全部錯位。
 * 8 小節的句子拆成 4 + 4；之後再整首一起決定哪兩句合成一段（見 detectSections 第 2 步）。
 */
function phrasesByBoundaries(F, bars, chords, key, nb) {
  const N = novelty(F);
  let s0 = 0;
  while (s0 < nb && F[s0].labels.every(x => !x)) s0++;
  if (s0 >= nb - 4) s0 = 0;
  const tonic = key ? pcOf(key.tonic) : null;
  const chordAtBeat = b => { let c = null; for (const x of chords) { if (x.b > b) break; c = x; } return c; };
  const cad = k => {
    if (tonic == null || k <= 0 || k >= nb) return 0;
    const last = chordAtBeat(bars[k] - 1), first = chordAtBeat(bars[k]);
    return last && first && last.root === (tonic + 7) % 12 && first.root === tonic ? SEG.cad : 0;
  };
  const lens = Object.keys(SEG.len).map(Number);
  const score = new Float64Array(nb + 1).fill(-Infinity), from = new Int32Array(nb + 1).fill(-1);
  score[s0] = 0;
  for (let e = s0 + 1; e <= nb; e++) for (const L of lens) {
    const b = e - L;
    if (b < s0 || score[b] === -Infinity) continue;
    const v = score[b] + (b > s0 ? N[b] - SEG.base + cad(b) : 0) - SEG.len[L];
    if (v > score[e]) { score[e] = v; from[e] = b; }
  }
  const cuts = [];
  for (let e = nb; e > s0; e = from[e]) cuts.unshift([from[e], e]);
  const phrases = s0 ? [[0, s0]] : [];
  for (const [a, b] of cuts) if (b - a === 8) phrases.push([a, a + 4], [a + 4, b]); else phrases.push([a, b]);
  return { phrases, lab: clusterPhrases(F, phrases, true), N };
}

/** 舊做法：整首用同一個 4 小節格子，試 4 種起點挑重複最多的 */
function phrasesByGrid(F, nb, P) {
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
    const lab = clusterPhrases(F, phrases, true);
    let rep = 0;
    for (let i = 0; i < lab.length; i++) if (lab.some((l, j) => j !== i && l === lab[i])) rep++;
    const score = rep - (off ? 0.5 : 0);
    if (!best || score > best.score) best = { score, phrases, lab };
  }
  return best;
}

export function detectSections({ bf, bars, chords, key = null, melody = null }) {
  const nb = bars.length;
  const single = [{ id: sectionId(), label: 'Verse', group: 'A', startBar: 0, endBar: nb, key: null }];
  if (nb < 12) return single;
  const F = barFeatures(bf, bars, chords, melody);
  const P = 4; // 流行歌多以 4 小節為一個樂句
  const best = SEG.mode === 'dp' ? phrasesByBoundaries(F, bars, chords, key, nb) : phrasesByGrid(F, nb, P);
  const { phrases, lab } = best;
  const N = best.N || novelty(F);

  // 2. 兩句合成一段（8 小節）：相鄰兩句在別處也一起出現就合。整首一起決定（SEG.pairDP），分數：
  //    重複得多好 + 從開始唱的小節算起剛好每 8 小節（phase）+ 段落開頭的新段落程度高、中間低（nov）
  const secs = [];
  const sim = (i, j) => (lab[i] === lab[j] ? 1 : segSim(F, phrases[i], phrases[j], true));
  // 兩組相鄰樂句「整體相似」就算重複（容許旋律、裝飾造成的小差異）
  // 有人唱的比例（沒有旋律資料時為 null）；有唱和沒唱的句子不合成一段（前奏和主歌和弦一樣也要分開）
  const sungOf = (a, b) => { if (F[a].sung == null) return null; let x = 0; for (let k = a; k < b; k++) x += F[k].sung; return x / (b - a); };
  const vocDiff = (x, y) => { const u = sungOf(x[0], x[1]), v = sungOf(y[0], y[1]); return u != null && v != null && Math.abs(u - v) > 0.5; };
  const pairLike = (i, j) => {
    if (vocDiff(phrases[i], phrases[i + 1]) || vocDiff(phrases[j], phrases[j + 1])) return false;
    const a = sim(i, j), b = sim(i + 1, j + 1);
    return a > 0.7 && b > 0.7 && (a + b) / 2 > 0.84;
  };
  // 每一組相鄰兩句在別處重複得多好（最像的那一處，兩句的平均相似度）
  const pairQ = i => {
    if (i + 1 >= phrases.length || vocDiff(phrases[i], phrases[i + 1])) return null;
    let q = null;
    for (let j = 0; j + 1 < phrases.length; j++) {
      if (Math.abs(j - i) < 2 || vocDiff(phrases[j], phrases[j + 1])) continue;
      const a = sim(i, j), b = sim(i + 1, j + 1);
      if (a > SEG.pairMin && b > SEG.pairMin && (a + b) / 2 > SEG.pairAvg) q = Math.max(q ?? 0, (a + b) / 2);
    }
    return q;
  };
  if (SEG.pairDP) {
    // 整首一起決定怎麼兩兩合併：合起來的段落在別處重複得越好越好（不從頭開始能合就合，避免一處和弦抓錯就讓後面全部錯開一句）
    // 8 小節一段通常從開始唱的小節算起（沒有旋律資料時從音樂開始算）：從那裡起每 8 小節的組合加一點分
    let anchor = F.findIndex(x => x.sung != null && x.sung > 0.25);
    if (anchor < 0) anchor = Math.max(0, F.findIndex(x => x.labels.some(Boolean)));
    const n = phrases.length, f = new Float64Array(n + 2), take = new Uint8Array(n);
    for (let i = n - 1; i >= 0; i--) {
      f[i] = f[i + 1]; take[i] = 0;
      let q = pairQ(i);
      const onPhase = (phrases[i][0] - anchor) % 8 === 0 && phrases[i][0] >= anchor;
      // 在別處沒有重複、但剛好在 8 小節節奏上的兩句（只出現一次的主歌）也可以合併
      if (q == null && onPhase && i + 1 < n && !vocDiff(phrases[i], phrases[i + 1])) q = SEG.lone;
      if (q != null) {
        if (onPhase) q += SEG.phase;
        // 段落開頭的新段落程度高、兩句中間低 → 比較像一段（晴天：49–56 是第二段主歌，不是 53–60）
        q += SEG.nov * (N[phrases[i][0]] - N[phrases[i + 1][0]]);
      }
      if (q != null && f[i + 2] + q > f[i]) { f[i] = f[i + 2] + q; take[i] = 1; }
    }
    for (let i = 0; i < n;) {
      if (take[i]) { secs.push({ a: phrases[i][0], b: phrases[i + 1][1], sig: lab[i] + ',' + lab[i + 1] }); i += 2; }
      else { secs.push({ a: phrases[i][0], b: phrases[i][1], sig: String(lab[i]) }); i++; }
    }
  } else for (let i = 0; i < phrases.length;) {
    let paired = false;
    if (i + 1 < phrases.length) {
      for (let j = 0; j + 1 < phrases.length; j++) if (Math.abs(j - i) >= 2 && pairLike(i, j)) { paired = true; break; }
    }
    if (paired) { secs.push({ a: phrases[i][0], b: phrases[i + 1][1], sig: lab[i] + ',' + lab[i + 1] }); i += 2; }
    else { secs.push({ a: phrases[i][0], b: phrases[i][1], sig: String(lab[i]) }); i++; }
  }
  // 連續相同的單句合併（例如同一段旋律重複兩次）；
  // 只出現一次的相鄰單句也兩兩合併成 8 小節（主歌常是 8 小節）
  const count = new Map();
  secs.forEach(s => count.set(s.sig, (count.get(s.sig) || 0) + 1));
  const merged = [];
  for (const s of secs) {
    const prev = merged[merged.length - 1];
    const single = x => !x.sig.includes(',') && x.b - x.a <= P;
    const lonely = x => single(x) && count.get(x.sig) === 1;
    const vd = prev && vocDiff([prev.a, prev.b], [s.a, s.b]);
    if (prev && !vd && single(s) && prev.sig === s.sig && prev.b - prev.a <= P) { prev.b = s.b; prev.sig += '+'; }
    else if (prev && !vd && lonely(s) && lonely(prev) && prev.a > 0 && !prev.merged) { prev.b = s.b; prev.sig += '~' + s.sig; prev.merged = true; }
    else merged.push({ ...s });
  }
  // 太短（1 小節）的段落併入相鄰段落
  for (let i = merged.length - 1; i >= 0 && merged.length > 1; i--) {
    if (merged[i].b - merged[i].a >= 2) continue;
    if (i > 0) merged[i - 1].b = merged[i].b; else merged[1].a = merged[0].a;
    merged.splice(i, 1);
  }
  if (merged.length < 2) return single;

  // 主歌接導歌時，若後半句音符變密、旋律也改變，且接著是重複的
  // 副歌前樂句，保留這個轉折。先記位置，等段落角色確定再切開。
  const transitions = new Map();
  if (melody && F.some(x => x.sung != null)) {
    for (const { a, b } of merged) {
      const mid = (a + b) / 2;
      if (b - a < 8 || !Number.isInteger(mid) || sungOf(a, mid) < 0.6 || sungOf(mid, b) < 0.6) continue;
      const density = (l, r) => melody.filter(n => !n.i && n.s >= bars[l] * 4 && n.s < (bars[r] ?? bf.length) * 4).length;
      if (density(mid, b) >= 1.2 * density(a, mid) && segSim(F, [a, mid], [mid, b]) < 0.8) transitions.set(a, mid);
    }
  }

  // 3. 分組：連動群組只收「同調、幾乎相同」的段落；命名時允許移調（轉調後的副歌也叫 Chorus）
  const spans = merged.map(s => [s.a, s.b]);
  const linkGroup = groupBy(spans, (x, y) => segSim(F, x, y) > 0.82);
  const family = groupBy(spans, (x, y) => segSim(F, x, y, true) > 0.82);
  const labels = nameGroups(spans, family, F);
  // 只出現一次的段落，如果和某個重複段落的開頭一樣（第二次副歌只唱前 4 小節就進間奏），用那個段落的名稱
  const cnt = new Map(); family.forEach(g => cnt.set(g, (cnt.get(g) || 0) + 1));
  spans.forEach(([a, b], i) => {
    if (cnt.get(family[i]) > 1) return;
    const L = b - a;
    const hit = spans.findIndex(([c, d], j) => j !== i && cnt.get(family[j]) > 1 && d - c > L && segSim(F, [a, b], [c, c + L], true) > 0.82);
    if (hit >= 0) labels[i] = labels[hit];
  });
  // 導歌 Pre-Chorus：每次出現都緊接著副歌，而且第一次出現前面已經有別種「有人唱」的段落（主歌）。
  // 主歌直接進副歌的歌（V C V C）：主歌第一次出現前面只有前奏，不會被當成導歌
  if (SEG.preChorus) {
    const sungSpan = i => { const v = sungOf(spans[i][0], spans[i][1]); return v == null ? null : v > 0.25; };
    const seen = new Set();
    spans.forEach((_, i) => {
      const g = family[i];
      if (seen.has(g) || labels[i] === 'Chorus') return;
      seen.add(g);
      const occ = family.map((x, j) => (x === g ? j : -1)).filter(j => j >= 0);
      if (!occ.every(j => labels[j + 1] === 'Chorus')) return;
      const verseBefore = i > 0 && labels[i - 1] !== 'Chorus' && family[i - 1] !== g && sungSpan(i - 1) === true && sungSpan(i) === true;
      if (!verseBefore) return;
      for (const j of occ) labels[j] = 'Pre-Chorus';
      // 導歌前面、第一次副歌之前有人唱的段落就是主歌
      for (let j = i - 1; j >= 0 && labels[j] !== 'Chorus'; j--) if (sungSpan(j) && labels[j] !== 'Pre-Chorus') labels[j] = 'Verse';
    });
  }
  // 開頭還沒有人唱的段落 → Intro（和主歌和弦一樣也一樣）
  const firstSung = spans.findIndex(([a, b]) => { const v = sungOf(a, b); return v == null || v > 0.25; });
  for (let i = 0; i < firstSung; i++) labels[i] = 'Intro';
  // 中間沒人唱的段落 → Interlude（間奏）
  spans.forEach(([a, b], i) => {
    const v = sungOf(a, b);
    if (v == null || i < firstSung || i === spans.length - 1) return;
    // 前段拖尾或下一句弱起可能跨過小節線；中間整段沒唱仍是間奏。
    if (v <= 0.25 || (b - a >= 4 && v < 0.45 && sungOf(a + 1, b - 1) < 0.1)) labels[i] = 'Interlude';
  });
  // 最後一次副歌之後的段落 → Outro（尾奏）：Bridge 是夾在副歌之間、接回副歌的段落，最後一次副歌之後就不是了
  // （晴天最後副歌後面 G Cadd9 Am7 C D 的尾奏原本叫 Bridge）
  const lastChorus = labels.lastIndexOf('Chorus');
  if (lastChorus >= 0) for (let i = lastChorus + 1; i < labels.length; i++) {
    // 副歌之後仍有重複主歌時，保留已辨識的主歌。
    if (labels[i] === 'Verse' && cnt.get(family[i]) > 1 && sungOf(...spans[i]) > 0.25) continue;
    labels[i] = 'Outro';
  }
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const result = merged.map((s, i) => ({
    id: sectionId(), label: labels[i], group: letters[linkGroup[i] % 26] + (linkGroup[i] >= 26 ? linkGroup[i] : ''),
    startBar: s.a, endBar: s.b, key: null,
  }));
  return result.flatMap((s, i) => {
    const cut = transitions.get(s.startBar);
    if (!cut || s.label !== 'Verse' || labels[i + 1] !== 'Pre-Chorus' || cnt.get(family[i]) > 1) return [s];
    return [{ ...s, endBar: cut }, { ...s, id: sectionId(), group: 'P' + cut, startBar: cut, label: 'Pre-Chorus' }];
  });
}

/**
 * 分組：和組裡「任何一次」出現清楚相同就算同一組（不是只跟第一次比）：
 * 某一次副歌有幾個和弦抓錯，跟它比不像，但跟其他次副歌比還是很像，就不會被踢出去。
 */
function groupBy(spans, same) {
  const n = spans.length, root = [...spans.keys()];
  const find = i => (root[i] === i ? i : (root[i] = find(root[i])));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (spans[j][1] - spans[j][0] !== spans[i][1] - spans[i][0] || find(i) === find(j)) continue;
    if (same(spans[i], spans[j])) root[find(j)] = find(i);
  }
  // 依第一次出現的順序編號 0, 1, 2…
  const id = new Map();
  return spans.map((_, i) => { const r = find(i); if (!id.has(r)) id.set(r, id.size); return id.get(r); });
}

/** 樂句分群，回傳每句的群組編號 */
function clusterPhrases(F, phrases, anyKey = false) {
  const lab = new Array(phrases.length).fill(-1);
  let g = 0;
  for (let i = 0; i < phrases.length; i++) {
    if (lab[i] >= 0) continue;
    lab[i] = g;
    for (let j = i + 1; j < phrases.length; j++) {
      if (lab[j] < 0 && segSim(F, phrases[i], phrases[j], anyKey) > 0.84) lab[j] = g;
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
  // 有人聲資料時，優先從有唱的重複段挑副歌，避免響亮的前奏、間奏搶走名稱。
  const sung = segs.map(([a, b]) => {
    if (F[a].sung == null) return null;
    let sum = 0;
    for (let k = a; k < b; k++) sum += F[k].sung;
    return sum / (b - a) > 0.25;
  });
  const repeated = info.filter(x => x.count >= 2 && (!sung.includes(true) || x.idx.filter(i => sung[i]).length >= 2));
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
      name[x.gi] = before ? 'Pre-Chorus' : verse && x.idx[0] > firstChorus ? 'Bridge' : 'Verse'; // 第一次副歌之前出現的也是主歌
    }
  }
  const firstChorus = group.findIndex(g => name[g] === 'Chorus');
  return segs.map(([x, y], i) => {
    const gi = group[i];
    if (name[gi]) return name[gi];
    if (i === 0 && sung[i] !== true && y - x <= 8) return 'Intro';
    if (i === segs.length - 1 && i > 0 && y - x <= 8) return 'Outro';
    if (firstChorus < 0 || i < firstChorus) return 'Verse';
    if (sung[i]) return 'Bridge';
    return energy[i] < 0.5 ? 'Interlude' : 'Bridge';
  });
}
