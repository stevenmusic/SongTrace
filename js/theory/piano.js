import {pianoFrame} from '../arrange/piano-frame.js';
import {soloMelody} from '../arrange/solo.js';
import {pianoPhrases,choosePhraseLeft} from '../arrange/piano-phrase.js';
// 鋼琴伴奏編曲（純運算，可在 Node 測試）：依和弦與旋律產生左右手。
// 時間單位：格（十六分音符，一拍 = 4 格）。音高：MIDI。
// 回傳 { rh: [{ s, d, ps:[…] }], lh: [...] }：每隻手各是一串不重疊的音（ps 為同時按下的音）。
import { arrangeLeft } from './left-hand.js';
import { chordTones, isNC } from './chord.js';
import { arrangeLeftHand } from '../arrange/piano-left.js';

export const LEVELS = [
  { id: 'easy', name: '初級', desc: '右手彈單音主旋律，左手用平順的低音，句間保留休止' },
  { id: 'mid', name: '中級', desc: '右手在重點拍加貼近的和聲，左手用較慢的分解型' },
  { id: 'hard', name: '進階', desc: '右手在長音與重拍加厚，左手用較流動的分解和弦；旋律密集時留白' },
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
function voiceChord(c, top, n, prev, span) {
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
      if (hi-cur<=span) notes.push(cur);
    }
    notes.sort((a, b) => a - b);
    const motion = prev?.length ? notes.reduce((s, x, i) => s + Math.abs(x - (prev[i] ?? prev.at(-1))), 0) / notes.length : Math.abs(notes.at(-1) - (top - 3));
    const cost = motion + 5*(Math.min(n,pcs.length)-notes.length);
    cands.push({ notes, cost });
  }
  cands.sort((a, b) => a.cost - b.cost);
  return cands.length ? cands[0].notes : [];
}

/** 旋律音之下，加 k 個和弦音（相距至少小三度，一個八度以內） */
function harmonize(p, c, k, span) {
  const tones = chordTones(c);
  const out = [];
  let cur = p;
  for (let i = 0; i < k; i++) {
    let best = null;
    for (let d = 3; d <= 9; d++) {
      const q = cur - d;
      if (tones.includes(mod(q, 12)) && p - q <= span) { best = q; break; }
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
  const allSegments = chordSegments(src);
  const segs = allSegments.filter(x => !isNC(x.c));
  let melody = (src.melody || []).slice().sort((a, b) => a.s - b.s);
  melody = placeMelody(melody);
  const rh = [];
  const top = rhTop(melody);
  const phrases = level!=='easy' && feel==='auto' ? pianoPhrases(melody) : null;

  // ---- 右手 ----
  const segAt = k => { for (const g of segs) if (k >= g.s && k < g.e) return g; return null; };
  let prevChord = null;
  const profile = level==='easy' ? {fill:1, span:0, minGap:8} : level==='mid'
    ? {fill:2, span:7, minGap:6} : {fill:3, span:10, minGap:4};
  const fillChords = (s, e) => {
    // 初級保留旋律的休止；若作品沒有旋律，才以單音提示和弦。
    if (level==='easy' && melody.length) return;
    for (const g of segs) {
      const a = Math.max(s, g.s), b = Math.min(e, g.e);
      // Fit fills to the metrical grid; don't invent a one-tick pickup or tail.
      const start=melody.length ? g.barTick+4*Math.ceil((a-g.barTick)/4) : a;
      if (b - a < profile.minGap || (melody.length && b-start<3)) continue;
      const step = level === 'easy' ? b - a : level === 'mid' ? 8 : 4;
      const upper = level==='easy' ? Math.max(top,65) : top;
      const v = voiceChord(g.c,upper,profile.fill,prevChord,profile.span);
      prevChord = v;
      for (let t = start; t < b && (!melody.length || b-t>=3); t += step) {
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
      const local=n.s-g.barTick;
      const onBeat=local%4===0;
      const passing = n.d<4 && !chordTones(g.c).includes(mod(n.p,12));
      const hurried = n.d<=2 && phrases?.busy(n.s);
      const accent=local===0 || (bpb===4 && local===8);
      // 初級只彈旋律；中級只在重拍或換和弦上的足夠長音加一音。
      // 進階把更厚的和聲留給可握住的長音與重拍，不追每顆裝飾音。
      if (!passing && !hurried && level==='mid' && (accent || n.s===g.s || n.d>=4) && n.d>=2)
        ps=[...harmonize(n.p,g.c,1,profile.span),n.p];
      if (!passing && !hurried && level==='hard' && (onBeat || n.d>=4) && n.d>=2)
        ps=[...harmonize(n.p,g.c,n.d>=4 || accent ? 2 : 1,profile.span),n.p];
    }
    // Preserve the held melody, but don't pin a stale inner voice across a chord change.
    if (ps.length>1) {
      const crossed=allSegments.filter(x=>x.s>=g.e && x.s<n.s+n.d);
      ps=ps.filter(x=>x===n.p||crossed.every(h=>chordTones(h.c).includes(mod(x,12))));
    }
    rh.push({ s: n.s, d: n.d, ps });
    t = Math.max(t, n.s + n.d);
  }
  const end = segs.length ? segs[segs.length - 1].e : t;
  // A settled final note can leave the rest of its chord to the bass.
  // A subsequent chord/explicit outro is still filled normally.
  const tail=phrases?.finalTail, finalHarmony=tail&&segAt(tail.s);
  const finish=finalHarmony && chordTones(finalHarmony.c).includes(mod(tail.p,12))
    ? Math.max(t,finalHarmony.e) : t;
  if (end > finish) fillChords(finish, end);

  const right = noOverlap(rh.sort((a,b)=>a.s-b.s));
  const settings={level,bpm:src.bpm,beatsPerBar:bpb};
  let lh=feel!=='auto' ? arrangeLeft(src,segs,right,level,feel) : arrangeLeftHand(segs,right,melody,settings);
  if(phrases?.active)lh=choosePhraseLeft(segs,lh,arrangeLeftHand(segs,right,melody,{...settings,phrases}));
  if(level==='hard'&&feel==='auto'){
    const frame=pianoFrame(src,segs,melody);
    if(frame.size)lh=choosePhraseLeft(segs,lh,arrangeLeftHand(segs,right,melody,{...settings,phrases,frame}),frame);
  }
  return {rh:right,lh};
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
    chordAt: b => ed.chordAt(b),
    melody: soloMelody(doc),
    beatsPerBar: doc.beatsPerBar, bpm: doc.bpm,
  };
}
