// 匯出 MusicXML 4.0（partwise）。和弦用 <harmony>，音符位置放休止符，MuseScore 可直接開啟。
import { QUALITIES, EXTENSIONS, chordParts, normExt, isNC } from '../theory/chord.js';
import { parseName, keyFifths } from '../theory/notes.js';

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

/** ed：Editor（需要 doc、displayBars、chordAt、keyOfSection…） */
export function toMusicXML(ed, title) {
  const doc = ed.doc;
  const bpb = doc.beatsPerBar;
  const bars = ed.displayBars();
  const out = [];
  out.push('<?xml version="1.0" encoding="UTF-8" standalone="no"?>');
  out.push('<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">');
  out.push('<score-partwise version="4.0">');
  out.push(`  <work><work-title>${esc(title)}</work-title></work>`);
  out.push('  <identification><encoding><software>SongTrace</software>'
    + `<encoding-date>${new Date().toISOString().slice(0, 10)}</encoding-date></encoding></identification>`);
  out.push('  <part-list><score-part id="P1"><part-name>Lead Sheet</part-name></score-part></part-list>');
  out.push('  <part id="P1">');

  let curKey = null, curTime = bpb, num = 1;
  // 每個段落的第一個小節（第一段含弱起）
  const sectionStartIdx = new Map();
  bars.forEach((bar, idx) => {
    const sec = ed.sectionOfBar(bar.index);
    if (sec && !sectionStartIdx.has(sec.id)) sectionStartIdx.set(sec.id, idx);
  });
  bars.forEach((bar, idx) => {
    const sec = ed.sectionOfBar(bar.index);
    const key = ed.keyOfSection(sec);
    const len = bar.end - bar.start;
    const isPickup = bar.pickup;
    const attrs = [];
    const firstOfSection = sec && sectionStartIdx.get(sec.id) === idx;
    if (idx === 0) attrs.push('<divisions>1</divisions>');
    if (!curKey || curKey.tonic !== key.tonic || curKey.mode !== key.mode) {
      attrs.push(`<key><fifths>${keyFifths(key)}</fifths><mode>${key.mode}</mode></key>`);
      curKey = key;
    }
    const wantTime = isPickup ? bpb : len;
    if (idx === 0 || wantTime !== curTime) {
      attrs.push(`<time><beats>${wantTime}</beats><beat-type>4</beat-type></time>`);
      curTime = wantTime;
    }
    if (idx === 0) attrs.push('<clef><sign>G</sign><line>2</line></clef>');

    out.push(`    <measure number="${isPickup ? 0 : num}"${isPickup ? ' implicit="yes"' : ''}>`);
    if (!isPickup) num++;
    if (idx > 0 && firstOfSection) out.push('      <print new-system="yes"/>');
    if (attrs.length) out.push(`      <attributes>${attrs.join('')}</attributes>`);
    if (idx === 0) {
      out.push(`      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${Math.round(doc.bpm)}</per-minute></metronome></direction-type><sound tempo="${Math.round(doc.bpm)}"/></direction>`);
    }
    if (firstOfSection) {
      out.push(`      <direction placement="above"><direction-type><rehearsal>${esc(sec.label)}</rehearsal></direction-type></direction>`);
    }
    // 小節內的和弦與休止符
    const pts = [bar.start];
    for (const e of doc.chords) if (e.b > bar.start && e.b < bar.end) pts.push(e.b);
    pts.forEach((b, i) => {
      const next = i + 1 < pts.length ? pts[i + 1] : bar.end;
      out.push('      ' + harmonyXML(ed.chordAt(b), key));
      for (const d of splitDur(next - b)) out.push('      ' + restXML(d));
    });
    if (idx === bars.length - 1) out.push('      <barline location="right"><bar-style>light-heavy</bar-style></barline>');
    out.push('    </measure>');
  });
  out.push('  </part>');
  out.push('</score-partwise>');
  return out.join('\n');
}

export function harmonyXML(c, key) {
  if (isNC(c)) return '<harmony><root><root-step text="">C</root-step></root><kind text="N.C.">none</kind></harmony>';
  const p = chordParts(c, key);
  const r = parseName(p.root);
  const q = QUALITIES[c.q];
  let x = '<harmony><root><root-step>' + STEPS[r.letter] + '</root-step>'
    + (r.alter ? `<root-alter>${r.alter}</root-alter>` : '') + '</root>'
    + `<kind text="${esc(q.sym)}">${q.kind}</kind>`;
  if (p.bass) {
    const b = parseName(p.bass);
    x += '<bass><bass-step>' + STEPS[b.letter] + '</bass-step>' + (b.alter ? `<bass-alter>${b.alter}</bass-alter>` : '') + '</bass>';
  }
  const degs = [...(q.degrees || [])];
  for (const x of EXTENSIONS) if (normExt(c.ext).includes(x.id)) degs.push([x.value, x.alter]);
  for (const [value, alter] of degs) {
    x += `<degree><degree-value>${value}</degree-value><degree-alter>${alter}</degree-alter><degree-type>add</degree-type></degree>`;
  }
  return x + '</harmony>';
}

/** 拍數拆成標準音符長度（4=全音符、3=附點二分、2=二分、1=四分） */
function splitDur(n) {
  const out = [];
  while (n > 0) {
    const d = n >= 4 ? 4 : n >= 3 ? 3 : n >= 2 ? 2 : 1;
    out.push(d); n -= d;
  }
  return out;
}

function restXML(d) {
  const type = { 4: 'whole', 3: 'half', 2: 'half', 1: 'quarter' }[d];
  return `<note><rest/><duration>${d}</duration><voice>1</voice><type>${type}</type>${d === 3 ? '<dot/>' : ''}</note>`;
}
