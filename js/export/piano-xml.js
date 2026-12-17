// 鋼琴譜 MusicXML：大譜表（右手高音譜號、左手低音譜號），和弦記號放在右手上方。
import { harmonyXML, splitTicks, pitchXML, typeXML, tempoDirection } from './musicxml.js';
import { exportBars } from '../model/project.js';
import { keyFifths } from '../theory/notes.js';

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** arr：arrangePiano 的結果；levelName：顯示在標題下 */
export function toPianoXML(ed, title, arr, levelName = '', {from,to} = {}) {
  const doc = ed.doc;
  const bpb = doc.beatsPerBar;
  const bars = exportBars(ed).filter(b=>(from==null||b.num>=from)&&(to==null||b.num<=to));
  if(!bars.length)throw Error('所選範圍沒有可匯出的小節');
  const start=bars[0].start*4, end=bars.at(-1).end*4;
  // Cut notes crossing the excerpt edges, so no ties point outside the score.
  const clip=list=>list.filter(n=>n.s<end&&n.s+n.d>start).map(n=>{
    const s=Math.max(n.s,start);
    return {...n,s,d:Math.min(n.s+n.d,end)-s};
  });
  arr={rh:clip(arr.rh),lh:clip(arr.lh)};
  const out = [];
  out.push('<?xml version="1.0" encoding="UTF-8" standalone="no"?>');
  out.push('<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">');
  out.push('<score-partwise version="4.0">');
  out.push(`  <work><work-title>${esc(title)}</work-title></work>`);
  if (levelName) out.push(`  <movement-title>${esc(title)}（鋼琴伴奏・${esc(levelName)}）</movement-title>`);
  out.push('  <identification><encoding><software>SongTrace</software>'
    + `<encoding-date>${new Date().toISOString().slice(0, 10)}</encoding-date></encoding></identification>`);
  out.push('  <part-list><score-part id="P1"><part-name>Piano</part-name>'
    + '<score-instrument id="P1-I1"><instrument-name>Piano</instrument-name></score-instrument>'
    + '<midi-instrument id="P1-I1"><midi-channel>1</midi-channel><midi-program>1</midi-program></midi-instrument>'
    + '</score-part></part-list>');
  out.push('  <part id="P1">');
  let curKey = null, curTime = bpb;
  bars.forEach((bar, idx) => {
    const sec = ed.sectionOfBar(bar.index);
    const key = ed.keyOfSection(sec);
    const a = bar.start * 4, b = bar.end * 4;
    const attrs = [];
    if (idx === 0) attrs.push('<divisions>4</divisions>');
    if (!curKey || curKey.tonic !== key.tonic || curKey.mode !== key.mode) {
      attrs.push(`<key><fifths>${keyFifths(key)}</fifths><mode>${key.mode}</mode></key>`);
      curKey = key;
    }
    const len = bar.end - bar.start;
    const wantTime = bar.pickup ? bpb : len;
    if (idx === 0 || wantTime !== curTime) { attrs.push(`<time><beats>${wantTime}</beats><beat-type>4</beat-type></time>`); curTime = wantTime; }
    if (idx === 0) attrs.push('<staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef>');
    out.push(`    <measure number="${bar.num}"${bar.pickup ? ' implicit="yes"' : ''}>`);

    if (attrs.length) out.push(`      <attributes>${attrs.join('')}</attributes>`);
    if (idx === 0) out.push(tempoDirection(doc));
    // 換和弦的位置
    const changes = [bar.start, ...doc.chords.map(e => e.b).filter(x => x > bar.start && x < bar.end)];
    const harm = changes.map(x => ({ t: x * 4, xml: (off) => harmonyXML(ed.chordAt(x), key, off) }));
    for (const line of staffBody(ed, arr.rh, a, b, key, 1, harm)) out.push('      ' + line);
    out.push(`      <backup><duration>${b - a}</duration></backup>`);
    for (const line of staffBody(ed, arr.lh, a, b, key, 2, null)) out.push('      ' + line);
    if (idx === bars.length - 1) out.push('      <barline location="right"><bar-style>light-heavy</bar-style></barline>');
    out.push('    </measure>');
  });
  out.push('  </part>');
  out.push('</score-partwise>');
  return out.join('\n');
}

/** 一隻手在一個小節裡的音符與休止符；harm：要插在這一行的和弦記號 */
function staffBody(ed, list, a, b, key, staff, harm) {
  const segs = [];
  let t = a;
  for (const n of list) {
    if (n.s + n.d <= a || n.s >= b) continue;
    const s = Math.max(a, n.s), e = Math.min(b, n.s + n.d);
    if (s < t) continue;
    if (s > t) segs.push({ s: t, e: s, ps: null });
    segs.push({ s, e, ps: n.ps, beat: Math.floor(n.s / 4), tieIn: n.s < a, tieOut: n.s + n.d > b });
    t = e;
  }
  if (t < b) segs.push({ s: t, e: b, ps: null });
  // 休止符在和弦記號處切開，讓記號有地方放
  const cutAt = harm ? harm.map(x => x.t) : [];
  const split = [];
  for (const g of segs) {
    if (g.ps) { split.push(g); continue; }
    const cuts = [g.s, ...cutAt.filter(c => c > g.s && c < g.e), g.e];
    for (let i = 0; i + 1 < cuts.length; i++) split.push({ s: cuts[i], e: cuts[i + 1], ps: null });
  }
  const lines = [];
  let hi = 0;
  const v = staff === 1 ? 1 : 5;
  for (const g of split) {
    while (harm && hi < harm.length && harm[hi].t < g.e) {
      const off = harm[hi].t - g.s;
      lines.push(harm[hi].xml(off > 0 ? off : 0));
      hi++;
    }
    const parts = splitTicks(g.e - g.s, g.s - a, { bar: b - a, rest: !g.ps });
    parts.forEach((d, i) => {
      if (!g.ps) { lines.push(`<note><rest/><duration>${d}</duration><voice>${v}</voice>${typeXML(d)}<staff>${staff}</staff></note>`); return; }
      const tieStop = i > 0 || g.tieIn, tieStart = i < parts.length - 1 || g.tieOut;
      g.ps.forEach((p, j) => {
        let x = '<note>' + (j ? '<chord/>' : '') + pitchXML(p, ed.keyAtBeat(g.beat), ed.chordAt(g.beat)) + `<duration>${d}</duration>`;
        if (tieStop) x += '<tie type="stop"/>';
        if (tieStart) x += '<tie type="start"/>';
        x += `<voice>${v}</voice>` + typeXML(d) + `<staff>${staff}</staff>`;
        if (tieStop || tieStart) x += '<notations>' + (tieStop ? '<tied type="stop"/>' : '') + (tieStart ? '<tied type="start"/>' : '') + '</notations>';
        lines.push(x + '</note>');
      });
    });
  }
  return lines;
}
