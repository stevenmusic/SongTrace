import {soloMelody} from '../arrange/solo.js';
// 鋼琴伴奏編曲（純運算，可在 Node 測試）：依和弦與旋律產生左右手。
// 時間單位：格（十六分音符，一拍 = 4 格）。音高：MIDI。
// 回傳 { rh: [{ s, d, ps:[…] }], lh: [...] }：每隻手各是一串不重疊的音（ps 為同時按下的音）。
import { arrangeLeft } from './left-hand.js';
import { chordTones, isNC } from './chord.js';
import { arrangeLeftHand } from '../arrange/piano-left.js';

export const LEVELS = [
  { id: 'easy', name: '初級', desc: '保留旋律節奏，左手以平順單音低音支撐' },
  { id: 'mid', name: '中級', desc: '右手適量和聲，左手依拍號與旋律密度安排' },
  { id: 'hard', name: '進階', desc: '右手加入和聲，左手彈分解和弦。換和弦較快或旋律較密集時，減少伴奏音符' },
];

const mod = (n, m) => ((n % m) + m) % m;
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
export function arrangePiano(src, level = 'mid', feel = 'auto') {
  const bpb = src.beatsPerBar || 4;
  const segs = chordSegments(src).filter(x => x.c && !isNC(x.c));
  let melody = (src.melody || []).slice().sort((a, b) => a.s - b.s);
  melody = placeMelody(melody);
  const rh = [];
  const top = rhTop(melody);

  // ---- 右手 ----
  const segAt = k => { for (const g of segs) if (k >= g.s && k < g.e) return g; return null; };
  let prevChord = null;
  const fillChords = (s, e) => {
    // 沒有旋律的地方用和弦填（初級：一個長和弦；中級：每兩拍；進階：每拍）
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

  const right = noOverlap(rh.sort((a,b)=>a.s-b.s));
  const baselineLeft = feel!=='auto' ? arrangeLeft(src,segs,right,level,feel) : arrangeLeftHand(segs,right,melody,{level,bpm:src.bpm,beatsPerBar:bpb});
  const lh = simplifyLeft(src,segs,right,melody,baselineLeft,bpb);
  // Use the unmodified RH when generating the LH: changing one hand must
  // not unexpectedly revoice the other hand.
  return {rh:simplifyRight(src,right,melody),lh};
}

function simplifyLeft(src,segs,right,melody,lh,bpb){
  if (!Array.isArray(src.leftSimpleBars) || !src.leftSimpleBars.length) return lh;
  const selected = new Set(src.leftSimpleBars);
  const simpleSegments = segs.filter(g => selected.has(g.bar.start + ':' + g.bar.end));
  if (!simpleSegments.length) return lh;
  const replaced = new Set(simpleSegments.map(g=>g.s));
  const simple = arrangeLeftHand(simpleSegments,right,melody,{level:'easy',bpm:src.bpm,beatsPerBar:bpb});
  const kept = [];
  let i = 0;
  for (const n of lh) {
    while (i < segs.length && segs[i].e <= n.s) i++;
    if (!replaced.has(segs[i]?.s)) kept.push(n);
  }
  return [...kept,...simple].sort((a,b)=>a.s-b.s);
}

function simplifyRight(src,rh,melody){
  if (!Array.isArray(src.rightSimpleBars) || !src.rightSimpleBars.length) return rh;
  const selected = new Set(src.rightSimpleBars), windows = [];
  for (const bar of src.bars) {
    if (!selected.has(bar.start + ':' + bar.end)) continue;
    const s=4*bar.start,e=4*bar.end,last=windows.at(-1);
    if (last?.e===s) last.e=e; else windows.push({s,e});
  }
  const line = new Map();
  for (const n of melody) if(!line.has(n.s)) line.set(n.s,n.p);
  let i=0;
  return rh.map(n=>{
    while(i<windows.length&&windows[i].e<=n.s)i++;
    const w=windows[i], p=line.get(n.s);
    // Keep chord-only fills and any sounded group crossing into an
    // unselected bar, even if its attack is inside the selection.
    if (!w || n.s<w.s || n.s+n.d>w.e || n.ps.length<2 || p!==n.ps.at(-1)) return n;
    return {...n,ps:[p]};
  });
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
export function pianoSource(ed, leftSimpleBars = ed.doc.arrangements?.leftSimpleBars, rightSimpleBars = ed.doc.arrangements?.rightSimpleBars) {
  const doc = ed.doc;
  const visits=new Map(),seen=new Map();
  for(const sec of doc.sections||[]){
    const name=sec.label||'';
    visits.set(sec,seen.get(name)||0);
    seen.set(name,visits.get(sec)+1);
  }
  return {
    bpm:doc.bpm,
    bars: ed.displayBars().map(b => {
      const section=ed.sectionOfBar(b.index);
      return {start:b.start,end:b.end,section,visit:visits.get(section)||0,
        progress:section?(b.index-section.startBar+1)/Math.max(1,section.endBar-section.startBar):0};
    }),
    changes: doc.chords.map(e => e.b),
    leftSimpleBars, rightSimpleBars,
    chordAt: b => ed.chordAt(b),
    melody: soloMelody(doc),
    beatsPerBar: doc.beatsPerBar, bpm: doc.bpm,
  };
}
