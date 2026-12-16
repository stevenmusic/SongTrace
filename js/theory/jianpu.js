// 簡譜的樂理（純運算，不碰畫面；測試也會用到）
import { spellMelody } from './chord.js';
import { parseName, degreeOf, keyTonicPc, mod12 } from './notes.js';

export const MAJOR = [0, 2, 4, 5, 7, 9, 11];

/** 一個音在簡譜上的寫法：{ digit, acc, oct } */
export function jianpuNote(p, ref, tonicMidi, chord) {
  let { degree, alter } = degreeOf(mod12(p), ref);
  if (chord?.root != null) {
    const letter = parseName(spellMelody(p, ref, chord)).letter;
    degree = (letter - parseName(ref.tonic).letter + 7) % 7 + 1;
    alter = mod12(p - tonicMidi - MAJOR[degree - 1] + 6) - 6;
  }
  const base = p - alter - MAJOR[degree - 1];
  const oct = Math.round((base - tonicMidi) / 12);
  return { digit: String(degree), acc: alter < 0 ? 'b'.repeat(-alter) : '#'.repeat(alter), oct };
}

/** 選主音的八度，讓最多音不用加點 */
export function chooseTonicMidi(notes, ref) {
  const pc = keyTonicPc(ref);
  let best = 60 + pc, bestCost = Infinity;
  for (let k = 3; k <= 6; k++) {
    const t = 12 * k + pc;
    let cost = 0;
    for (const n of notes) cost += Math.abs(jianpuNote(n.p, ref, t).oct);
    if (cost < bestCost - 1e-9 || (cost === bestCost && Math.abs(t - 64) < Math.abs(best - 64))) { best = t; bestCost = cost; }
  }
  return best;
}

/**
 * 把一個小節的旋律切成簡譜的「片段」。
 * 回傳 [{ s, len, p | null, note, tie, dashes, dot, u（底線數）, group }]
 */
export function barPieces(melody, a, b) {
  // 先補上休止，讓整個小節都有東西
  const evs = [];
  let t = a;
  for (const n of melody) {
    if (n.s + n.d <= a || n.s >= b) continue;
    const s = Math.max(a, n.s), e = Math.min(b, n.s + n.d);
    if (s > t) evs.push({ s: t, e: s, p: null });
    evs.push({ s, e, p: n.p, note: n, contFromPrev: n.s < a });
    t = e;
  }
  if (t < b) evs.push({ s: t, e: b, p: null });

  const out = [];
  let group = 0, lastGroupBeat = -1;
  for (const ev of evs) {
    let s = ev.s, first = true;
    while (s < ev.e) {
      const off = (s - a) % 4, rem = ev.e - s;
      let len;
      if (off === 0) {
        if (ev.p == null) len = Math.min(rem, 4);
        else if (rem >= 4) len = rem === 6 ? 6 : rem - (rem % 4);
        else len = rem;
      } else len = Math.min(rem, 4 - off);
      const piece = { s, len, p: ev.p, note: ev.note, tie: ev.p != null && (!first || ev.contFromPrev) };
      if (len >= 4 && len !== 6) {
        piece.dashes = len / 4 - 1; piece.u = 0; piece.dot = false;
      } else {
        piece.u = len === 1 ? 2 : len <= 3 ? 1 : 0;
        piece.dot = len === 3 || len === 6;
      }
      // 底線分組：同一拍內的短音一組；四分音符以上自己一組
      const beat = Math.floor((s - a) / 4);
      if (piece.u === 0 || beat !== lastGroupBeat || out[out.length - 1]?.u === 0) group++;
      lastGroupBeat = piece.u === 0 ? -1 : beat;
      if (len === 6) lastGroupBeat = -1;
      piece.group = group;
      out.push(piece);
      s += len; first = false;
    }
  }
  return out;
}

