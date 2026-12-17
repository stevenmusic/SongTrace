import { tickTime } from '../analysis/melody.js';
import { applyLyrics, lyricLines } from './lyrics.js';

export function parseLrc(text) {
  const offset = Number(text.match(/\[offset:([+-]?\d+)\]/i)?.[1] || 0) / 1000;
  const lines = [];
  for (const row of text.split(/\r?\n/)) {
    const stamps = [...row.matchAll(/\[(\d{1,3}):(\d{2}(?:[.:]\d{1,3})?)\]/g)];
    if (!stamps.length) continue;
    const words = row.replace(/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g, '').replace(/([ㄅ-ㄩ])一/g, '$1ㄧ').replace(/<\d+:\d+(\.\d+)?>/g, '').trim();
    if (!words || /^(?:詞|曲|編曲|製作人|作詞|作曲|演唱|歌手|原唱|作词|编曲|混音|錄音|制作人|词)\s*[:：]/.test(words)) continue;
    const count = lyricLines(words)[0]?.length;
    if (!count) continue;
    for (const [, min, sec] of stamps) {
      const time = Number(min) * 60 + Number(sec.replace(':', '.')) - offset;
      lines.push({ time, words, count });
    }
  }
  lines.sort((a, b) => a.time - b.time);
  // 同一時間的翻譯或重複標記不再配一次。
  return lines.filter((l, i) => !i || l.time !== lines[i - 1].time);
}

// 以整句為單位配對人聲。相鄰行的時間差不受 MV 片頭長度影響；
// 遇到額外間奏允許時間差跳動，不把前一句拖過間奏。
function boundaries(lines, notes, beats) {
  const times = notes.map(n => tickTime(beats, n.s));
  const N = notes.length;
  const length = [0], gap = [0];
  for (let k = 0; k < N; k++) {
    length.push(length[k] + notes[k].d);
    if (k) gap.push(times[k] - tickTime(beats, notes[k - 1].s + notes[k - 1].d));
  }
  // 末段可能加速，按最後一次長停頓估計片尾的整體偏移。
  const lastPause = gap.findLastIndex(g => g >= 8);
  const lastTime = tickTime(beats, notes[N - 1].s + notes[N - 1].d);
  let cost = times.map((t, j) => Math.min(6, Math.abs(t - lines[0].time) * 0.35) + j * 1.2);
  const back = [];
  for (let i = 0; i < lines.length; i++) {
    const { time, count } = lines[i], span = lines[i + 1]?.time - time;
    const next = new Float64Array(N + 1).fill(Infinity);
    const prev = new Int32Array(N + 1);
    for (let j = 0; j < N; j++) {
      if (!Number.isFinite(cost[j])) continue;
      // MV 可能在長間奏刪掉一部分唱詞，保留空行對齊，避免擠入上一句。
      if (gap[j] >= 8 && i && i + 1 < lines.length && cost[j] + 10 < next[j]) {
        next[j] = cost[j] + 10;
        prev[j] = j;
      }
      let breaks = 0;
      for (let k = j + 1; k <= Math.min(N, j + count * 3 + 10); k++) {
        if (k > j + 1 && gap[k - 1] > 4) breaks += 10;
        const short = Math.max(0, count - (k - j));
        const missing = Math.max(0, count - (length[k] - length[j]));
        // 長間奏後，參考到最後一句的剩餘時間，避免整段提早或延後一行。
        const remain = lastTime - times[j] - (lines.at(-1).time - time);
        const resume = lastPause > 0 && j >= lastPause && i > 0
          ? Math.min(8, Math.abs(remain - 3)) : 0;
        let score = cost[j] + resume + breaks + missing * 4 + short * 0.8 + Math.abs(k - j - count) * 0.28;
        if (i + 1 < lines.length) {
          if (k === N) break;
          const error = Math.abs(times[k] - times[j] - span);
          score += Math.min(error * 3, gap[k] > 4 ? 4 : 10) + (gap[k] < 0.1 && !notes[k].y ? 0.35 : 0);
        } else {
          const tail = tickTime(beats, notes[k - 1].s + notes[k - 1].d) - times[j];
          score += (N - k) * 2 + Math.max(0, tail - Math.max(2, count * 0.42)) * 2;
        }
        if (score < next[k]) { next[k] = score; prev[k] = j; }
      }
    }
    cost = next;
    back.push(prev);
  }
  let k = cost.reduce((best, v, j) => v < cost[best] ? j : best, 0);
  if (!Number.isFinite(cost[k])) return null;
  const edges = [k];
  for (let i = lines.length - 1; i >= 0; i--) { k = back[i][k]; edges.push(k); }
  return edges.reverse();
}

export function matchLyrics(doc, text, options) {
  const melody = doc.melody.map(({ l, ...n }) => n).sort((a, b) => a.s - b.s);
  const notes = melody.filter(n => !n.i);
  if (!notes.length) throw new Error('找不到可配詞的人聲旋律');
  const lines = parseLrc(text);
  const plain = lines.length ? lines.map(l => l.words).join('\n') : text.trim();
  const total = lyricLines(plain).flat().length;
  if (!total || total > 4000 || lines.length > 600 || notes.length > 6000) throw new Error('歌詞格式或長度不適用');
  const edges = lines.length > 1 && lines.length <= notes.length ? boundaries(lines, notes, doc.beats) : null;
  const incomplete = [];
  let result;
  if (!edges) {
    if (total * notes.length > 4000000) throw new Error('歌詞過長，請選擇時間軸版本');
    result = applyLyrics(plain, melody, options);
  } else {
    result = [...melody.filter(n => n.i), ...notes.slice(0, edges[0]), ...notes.slice(edges.at(-1))];
    lines.forEach((line, i) => {
      const part = applyLyrics(line.words, notes.slice(edges[i], edges[i + 1]), options);
      if (part.filter(n => n.l).length < line.count) incomplete.push(i + 1);
      result.push(...part);
    });
    result.sort((a, b) => a.s - b.s);
  }
  const placed = result.filter(n => n.l).length;
  return { melody: result, lyrics: plain, lyricLrc: lines.length ? text : null, placed, total, incomplete };
}

export function assignLyrics(doc, match, source) {
  doc.melody = match.melody;
  doc.lyrics = match.lyrics;
  doc.lyricLrc = match.lyricLrc;
  doc.lyricSource = source ? { ...source, placed: match.placed, total: match.total, incomplete: match.incomplete } : null;
}
