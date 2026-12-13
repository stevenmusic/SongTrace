// 鋼琴伴奏編曲（純運算，可在 Node 測試）：依和弦與旋律產生左右手。
// 時間單位：格（十六分音符，一拍 = 4 格）。音高：MIDI。
// 回傳 { rh: [{ s, d, ps:[…] }], lh: [...] }：每隻手各是一串不重疊的音（ps 為同時按下的音）。
import { QUALITIES, chordTones, isNC } from './chord.js';

export const LEVELS = [
  { id: 'easy', name: '初級', desc: '右手旋律（簡化節奏），左手單音低音' },
  { id: 'mid', name: '中級', desc: '右手旋律加和聲音，左手根音與五度' },
  { id: 'hard', name: '高級', desc: '右手旋律配和弦，左手分解和弦（八分音符）' },
];

const mod = (n, m) => ((n % m) + m) % m;
/** 在 [lo, hi] 範圍內、音級為 pc 的最低音 */
const pcAtOrAbove = (pc, lo) => lo + mod(pc - lo, 12);

/**
 * 依小節與換和弦點切成片段：[{ s, e（格）, c, bar }]
 * src：{ bars:[{ start, end }]（拍）, chordAt(拍) → 和弦, changes:[拍] }
 */
export function chordSegments(src) {
  const segs = [];
  for (const bar of src.bars) {
    const cuts = [bar.start, ...src.changes.filter(b => b > bar.start && b < bar.end), bar.end];
    for (let i = 0; i + 1 < cuts.length; i++) {
      segs.push({ s: cuts[i] * 4, e: cuts[i + 1] * 4, c: src.chordAt(cuts[i]), bar, barTick: bar.start * 4 });
    }
  }
  return segs;
}

/** 低音的音級（轉位時用指定低音） */
const bassPc = c => (c.bass != null ? c.bass : c.root);

/** 左手低音：lo 以上最近的同名音 */
const bassNote = (pc, lo = 36) => pcAtOrAbove(pc, lo);

/**
 * 右手和弦（密集排列），最高音不超過 top，並盡量貼近上一個和弦（聲部進行）
 * n：要幾個音
 */
function voiceChord(c, top, n, prev) {
  const tones = chordTones(c);
  // 太多音時去掉五度
  let pcs = tones.slice();
  if (pcs.length > n) {
    const fifth = mod(c.root + 7, 12);
    pcs = pcs.filter(p => p !== fifth || pcs.length <= n);
    pcs = pcs.slice(0, Math.max(n, 1));
  }
  const cands = [];
  // 以每個音當最高音，往下排
  for (const topPc of pcs) {
    const hi = top - mod(top - topPc, 12);
    const notes = [hi];
    const rest = pcs.filter(p => p !== topPc);
    let cur = hi;
    // 從最高音往下依序找下一個和弦音
    const order = rest.map(p => ({ p, gap: mod(cur - p, 12) || 12 })).sort((a, b) => a.gap - b.gap);
    for (const { p } of order.slice(0, n - 1)) {
      cur = cur - (mod(cur - p, 12) || 12);
      notes.push(cur);
    }
    notes.sort((a, b) => a - b);
    const cost = prev && prev.length ? notes.reduce((s, x, i) => s + Math.abs(x - (prev[i] ?? prev[prev.length - 1])), 0) : Math.abs(notes[notes.length - 1] - (top - 3));
    cands.push({ notes, cost });
  }
  cands.sort((a, b) => a.cost - b.cost);
  return cands.length ? cands[0].notes : [];
}

/** 旋律音之下，加 k 個和弦音（相距至少小三度，一個八度以內） */
function harmonize(p, c, k) {
  const tones = chordTones(c);
  const out = [];
  let cur = p;
  for (let i = 0; i < k; i++) {
    let best = null;
    for (let d = 3; d <= 9; d++) {
      const q = cur - d;
      if (tones.includes(mod(q, 12)) && p - q <= 12) { best = q; break; }
    }
    if (best == null) break;
    out.push(best);
    cur = best;
  }
  return out.sort((a, b) => a - b);
}

/** 初級：旋律的節奏簡化成八分音符格線，去掉裝飾音 */
function simplifyMelody(melody) {
  const out = [];
  for (const n of melody) {
    const s = Math.round(n.s / 2) * 2, e = Math.max(s + 2, Math.round((n.s + n.d) / 2) * 2);
    const last = out[out.length - 1];
    if (last && s < last.s + last.d) {
      if (s <= last.s) continue; // 太短，併入前一個音
      last.d = s - last.s;
    }
    out.push({ s, d: e - s, p: n.p });
  }
  return out;
}

/** 依旋律音域決定右手和弦的上限 */
function rhTop(melody) {
  if (!melody.length) return 72;
  const ps = melody.map(n => n.p).sort((a, b) => a - b);
  return Math.max(62, Math.min(76, ps[Math.floor(ps.length * 0.2)] - 1));
}

/** 把旋律移到右手適合的音域（太低時升八度） */
function placeMelody(melody) {
  if (!melody.length) return melody;
  const ps = melody.map(n => n.p).sort((a, b) => a - b);
  const med = ps[ps.length >> 1];
  const shift = med < 64 ? 12 * Math.ceil((64 - med) / 12) : med > 84 ? -12 : 0;
  return shift ? melody.map(n => ({ ...n, p: n.p + shift })) : melody;
}

/**
 * 主程式。src：{ bars, changes, chordAt, melody, beatsPerBar }
 */
export function arrangePiano(src, level = 'mid') {
  const bpb = src.beatsPerBar || 4;
  const segs = chordSegments(src).filter(x => x.c && !isNC(x.c));
  let melody = (src.melody || []).slice().sort((a, b) => a.s - b.s);
  if (level === 'easy') melody = simplifyMelody(melody);
  melody = placeMelody(melody);
  const lh = [], rh = [];
  const top = rhTop(melody);

  // ---- 左手 ----
  for (const g of segs) {
    const c = g.c;
    // 初、中級的低音放在 D2～C#3（少用加線），高級分解和弦從 C2 開始才有空間往上
    const root = bassNote(bassPc(c), level === 'hard' ? 36 : 38);
    // 五度一律以和弦根音計算（轉位時低音不是根音）
    const fifthPc = mod(c.root + (QUALITIES[c.q].iv.includes(7) ? 7 : (QUALITIES[c.q].iv[2] ?? 7)), 12);
    const fifth = pcAtOrAbove(fifthPc, root + 1);
    const len = g.e - g.s;
    if (level === 'easy') {
      lh.push({ s: g.s, d: len, ps: [root] });
    } else if (level === 'mid') {
      // 根音在前半，五度（或八度）在小節中間
      const mid = g.barTick + Math.ceil(bpb / 2) * 4;
      if (mid > g.s && mid < g.e && bpb >= 4) {
        lh.push({ s: g.s, d: mid - g.s, ps: [root] });
        lh.push({ s: mid, d: g.e - mid, ps: [fifth > 52 ? fifth - 12 : fifth] });
      } else if (bpb === 3 && len === 12) {
        lh.push({ s: g.s, d: 4, ps: [root] });
        lh.push({ s: g.s + 4, d: 4, ps: [fifth, root + 12] });
        lh.push({ s: g.s + 8, d: 4, ps: [fifth, root + 12] });
      } else lh.push({ s: g.s, d: len, ps: [root] });
    } else {
      // 分解和弦：根、五、八、十度…（八分音符）
      const third = mod(c.root + QUALITIES[c.q].iv[1], 12);
      const r0 = bassNote(c.root);
      const pattern = [root, fifth, r0 + 12, pcAtOrAbove(third, r0 + 12)];
      const seq = bpb === 3 ? [0, 1, 3, 1, 2, 1] : [0, 1, 2, 3, 2, 1, 2, 1];
      let i = 0;
      for (let t = g.s; t < g.e; t += 2, i++) {
        const p = pattern[seq[(Math.round((t - g.barTick) / 2)) % seq.length]];
        lh.push({ s: t, d: Math.min(2, g.e - t), ps: [p] });
      }
    }
  }

  // ---- 右手 ----
  const segAt = k => { for (const g of segs) if (k >= g.s && k < g.e) return g; return null; };
  let prevChord = null;
  const fillChords = (s, e) => {
    // 沒有旋律的地方用和弦填（初級：一個長和弦；中級：每兩拍；高級：每拍）
    for (const g of segs) {
      const a = Math.max(s, g.s), b = Math.min(e, g.e);
      if (b - a < (level === 'easy' ? 8 : 4)) continue;
      const step = level === 'easy' ? b - a : level === 'mid' ? 8 : 4;
      const v = voiceChord(g.c, Math.max(top, 71), level === 'easy' ? 3 : level === 'mid' ? 3 : 4, prevChord);
      prevChord = v;
      for (let t = a; t < b; t += step) {
        const d = Math.min(step, b - t);
        rh.push({ s: t, d, ps: v });
      }
    }
  };
  let t = segs.length ? segs[0].s : 0;
  for (const n of melody) {
    if (n.s > t) fillChords(t, n.s);
    const g = segAt(n.s);
    let ps = [n.p];
    if (g && level !== 'easy') {
      const onBeat = n.s % 4 === 0;
      const strong = n.s === g.s || (n.s - g.barTick) % (bpb * 2) === 0;
      if (level === 'mid' && strong) ps = [...harmonize(n.p, g.c, 1), n.p];
      if (level === 'hard' && onBeat) ps = [...harmonize(n.p, g.c, n.d >= 4 || strong ? 2 : 1), n.p];
    }
    rh.push({ s: n.s, d: n.d, ps });
    t = Math.max(t, n.s + n.d);
  }
  const end = segs.length ? segs[segs.length - 1].e : t;
  if (end > t) fillChords(t, end);

  // 左手不要高過右手最低音
  for (const x of lh) {
    const r = rh.find(y => y.s <= x.s && x.s < y.s + y.d);
    if (!r) continue;
    const lo = Math.min(...r.ps);
    x.ps = x.ps.map(p => (p >= lo - 1 ? p - 12 : p));
  }
  rh.sort((a, b) => a.s - b.s);
  return { rh: noOverlap(rh), lh: noOverlap(lh.sort((a, b) => a.s - b.s)) };
}

function noOverlap(list) {
  const out = [];
  for (const n of list) {
    const last = out[out.length - 1];
    if (last && n.s < last.s + last.d) {
      if (n.s <= last.s) continue;
      last.d = n.s - last.s;
    }
    if (n.d > 0) out.push({ s: n.s, d: n.d, ps: [...new Set(n.ps)].sort((a, b) => a - b) });
  }
  return out;
}

/** 從 Editor 取出編曲需要的資料 */
export function pianoSource(ed) {
  const doc = ed.doc;
  return {
    bars: ed.displayBars().map(b => ({ start: b.start, end: b.end })),
    changes: doc.chords.map(e => e.b),
    chordAt: b => ed.chordAt(b),
    melody: doc.melody || [],
    beatsPerBar: doc.beatsPerBar,
  };
}
