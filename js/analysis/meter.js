// 找第一拍（小節線）與拍號
import { emissionScores, viterbi, pathToEvents } from './chords.js';

/** 和弦變化強度：相鄰兩拍的半音特徵差異 */
function changeStrength(bf) {
  const out = new Float64Array(bf.length);
  for (let i = 1; i < bf.length; i++) {
    let dot = 0, na = 0, nb = 0;
    for (let p = 0; p < 12; p++) {
      const a = bf[i - 1].treble[p] + 0.5 * bf[i - 1].bass[p];
      const b = bf[i].treble[p] + 0.5 * bf[i].bass[p];
      dot += a * b; na += a * a; nb += b * b;
    }
    out[i] = 1 - dot / (Math.sqrt(na * nb) || 1);
  }
  return out;
}

/**
 * 回傳 { beatsPerBar, first }：first 是第一個強拍的拍號索引（0 ~ beatsPerBar-1）。
 * 依據：和弦通常在強拍換、大鼓常落在第 1 拍。
 */
export function detectMeter(bf, beatTimes, feat) {
  const change = changeStrength(bf);
  // 先粗略辨識和弦，和弦真正換的位置比特徵差異更可靠
  const S = emissionScores(bf);
  const ev = pathToEvents(viterbi(S), S, bf);
  const chordChange = new Float64Array(bf.length);
  ev.forEach(e => { if (e.b) chordChange[e.b] = 1; });
  // 每拍的低頻起音強度
  const low = new Float64Array(bf.length);
  const fps = feat.onsetRate;
  for (let i = 0; i < beatTimes.length; i++) {
    const f = Math.round(beatTimes[i] * fps);
    let m = 0;
    for (let k = f - 2; k <= f + 2; k++) if (k >= 0 && k < feat.lowOnset.length) m = Math.max(m, feat.lowOnset[k]);
    low[i] = m;
  }
  const norm = a => { let m = 0; for (const x of a) m += x; m = m / a.length || 1; return a.map(x => x / m); };
  const ch = norm(change), cc = norm(chordChange), lo = norm(low);

  function evalMeter(bpb) {
    const scores = [];
    for (let ph = 0; ph < bpb; ph++) {
      let s = 0, c = 0;
      for (let i = ph; i < bf.length; i += bpb) { s += 1.0 * cc[i] + 0.6 * ch[i] + 0.35 * lo[i]; c++; }
      scores.push(s / (c || 1));
    }
    const best = scores.indexOf(Math.max(...scores));
    const mean = scores.reduce((a, b) => a + b, 0) / bpb;
    const ordered = scores.slice().sort((a, b) => b - a);
    const contrast = scores[best] / (mean || 1);
    const margin = (ordered[0] - (ordered[1] || 0)) / (mean || 1);
    return { best, contrast, margin };
  }
  const m4 = evalMeter(4), m3 = evalMeter(3);
  const beatsPerBar = m3.contrast > m4.contrast * 1.25 && m3.contrast > 1.4 ? 3 : 4;
  const chosen = beatsPerBar === 3 ? m3 : m4;
  // 目前只比較 3/4、4/4。近似等強的候選相位（例如單純等速點擊）
  // 並不能證明第一拍的位置。保留舊格線以免破壞編輯，但標記為待核對。
  // 這是保守的證據門檻，不是統計機率，也不代表已支援複拍子。
  const ambiguous = bf.length < beatsPerBar * 2 || chosen.contrast < 1.12 || chosen.margin < .12;
  return { beatsPerBar, first: chosen.best, ambiguous };
}

/** 依第一拍與拍號產生所有小節線（每小節第一拍的拍號索引） */
export function makeBars(first, nBeats, beatsPerBar) {
  const bars = [];
  for (let b = first; b < nBeats; b += beatsPerBar) bars.push(b);
  // 結尾只剩 1 拍（通常是餘音）時併入前一小節
  if (bars.length > 1 && beatsPerBar >= 3 && nBeats - bars[bars.length - 1] === 1) bars.pop();
  return bars;
}
