// 調性偵測（Krumhansl–Kessler 音級輪廓 + 和弦內容）
import { chordTones, isNC } from '../theory/chord.js';
import { defaultKey } from '../theory/notes.js';

export const KEY_SCALE = { w: 8 };
/** 流行歌大調比小調多：關係大小調分不出來時稍微偏向大調 */
export const KEY_BIAS = { major: 0.04 };
const KK_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KK_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function corr(a, b) {
  const n = a.length;
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let s = 0, sa = 0, sb = 0;
  for (let i = 0; i < n; i++) { s += (a[i] - ma) * (b[i] - mb); sa += (a[i] - ma) ** 2; sb += (b[i] - mb) ** 2; }
  return s / (Math.sqrt(sa * sb) || 1);
}

/**
 * 回傳 24 個調的分數。events 為和弦事件（含 b 與持續拍數 len），bf 為每拍特徵。
 * from/to：只看這個拍號範圍（段落的調性）。
 */
export function keyScores(events, bf, from = 0, to = bf.length) {
  const hist = new Float64Array(12);
  for (let i = from; i < to; i++) for (let p = 0; p < 12; p++) hist[p] += bf[i].treble[p] * 0.5;
  let firstChord = null, lastChord = null;
  for (const e of events) {
    const s = Math.max(e.b, from), t = Math.min(e.b + e.len, to);
    if (t <= s || isNC(e)) continue;
    const tones = chordTones(e);
    tones.forEach((pc, k) => { hist[pc] += (t - s) * (k === 0 ? 1.3 : 1); });
    if (!firstChord) firstChord = e;
    lastChord = e;
  }
  // 音階檢查（只看聲音，不看可能辨識錯的和弦）：調的音階外的音能量越多越不可能。
  // 例如整首 C 都是還原的，就不會是 D 大調／B 小調（它們的音階是 C#）
  const audio = new Float64Array(12);
  for (let i = from; i < to; i++) for (let p = 0; p < 12; p++) audio[p] += bf[i].treble[p] + 0.5 * (bf[i].bass?.[p] || 0);
  const audioSum = audio.reduce((x, y) => x + y, 0) || 1;
  const scaleFit = (t, mode) => {
    const rel = mode === 'minor' ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
    let inside = rel.reduce((x, i) => x + audio[(t + i) % 12], 0);
    if (mode === 'minor') inside += 0.5 * audio[(t + 11) % 12]; // 和聲小調的導音算一半
    return inside / audioSum;
  };
  const out = [];
  for (let t = 0; t < 12; t++) {
    for (const mode of ['major', 'minor']) {
      const prof = mode === 'major' ? KK_MAJOR : KK_MINOR;
      const rot = prof.map((_, i) => prof[(i - t + 12) % 12]);
      let s = corr(hist, rot);
      // 開頭與結尾的和弦常是主和弦，用來分辨關係大小調
      const isTonic = e => e && e.root === t && (mode === 'minor' ? e.q === 'min' || e.q === 'm7' : e.q === 'maj' || e.q === 'maj7');
      if (isTonic(lastChord)) s += 0.08;
      if (isTonic(firstChord)) s += 0.04;
      s += KEY_SCALE.w * scaleFit(t, mode);
      if (mode === 'major') s += KEY_BIAS.major;
      out.push({ tonic: t, mode, score: s });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

export function detectKey(events, bf, from, to) {
  const best = keyScores(events, bf, from, to)[0];
  return { key: defaultKey(best.tonic, best.mode), score: best.score };
}

/** 加上 len（持續拍數） */
export function withLengths(events, nBeats) {
  return events.map((e, i) => ({ ...e, len: (i + 1 < events.length ? events[i + 1].b : nBeats) - e.b }));
}
