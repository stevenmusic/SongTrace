// 匯出 MusicXML 4.0（partwise）。和弦用 <harmony>，旋律（含歌詞）用 <note>，沒有旋律的地方放休止符。MuseScore 可直接開啟。
import { spellMelody, QUALITIES, EXTENSIONS, chordParts, normExt, isNC } from '../theory/chord.js';
import { exportBars } from '../model/project.js';
import { parseName, keyFifths } from '../theory/notes.js';

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

/** ed：Editor（需要 doc、displayBars、chordAt、keyOfSection…） */
export function toMusicXML(ed, title, {from, to, lyrics=true} = {}) {
  const doc = ed.doc;
  const bpb = doc.beatsPerBar;
  const bars = exportBars(ed).filter(b => (from == null || b.num >= from) && (to == null || b.num <= to));
  if (!bars.length) throw Error('所選範圍沒有可匯出的小節');
  const out = [];
  out.push('<?xml version="1.0" encoding="UTF-8" standalone="no"?>');
  out.push('<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">');
  out.push('<score-partwise version="4.0">');
  out.push(`  <work><work-title>${esc(title)}</work-title></work>`);
  out.push('  <identification><encoding><software>SongTrace</software>'
    + `<encoding-date>${new Date().toISOString().slice(0, 10)}</encoding-date></encoding></identification>`);
  out.push('  <part-list><score-part id="P1"><part-name>Lead Sheet</part-name></score-part></part-list>');
  out.push('  <part id="P1">');

  let curKey = null, curTime = bpb;
  // 男聲（旋律整體低於中央 C）用「下方標 8 的高音譜號」：記譜高一個八度、實際唱低八度（歌本的慣例），音符不會掛一堆加線
  const ps = (doc.melody || []).map(n => n.p).sort((a, b) => a - b);
  const lowVoice = ps.length >= 8 && ps[ps.length >> 1] < 60;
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
    if (idx === 0) attrs.push('<divisions>4</divisions>');
    if (!curKey || curKey.tonic !== key.tonic || curKey.mode !== key.mode) {
      attrs.push(`<key><fifths>${keyFifths(key)}</fifths><mode>${key.mode}</mode></key>`);
      curKey = key;
    }
    const wantTime = isPickup ? bpb : len;
    if (idx === 0 || wantTime !== curTime) {
      attrs.push(`<time><beats>${wantTime}</beats><beat-type>4</beat-type></time>`);
      curTime = wantTime;
    }
    if (idx === 0) attrs.push(lowVoice ? '<clef><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef>' : '<clef><sign>G</sign><line>2</line></clef>');

    out.push(`    <measure number="${bar.num}"${isPickup ? ' implicit="yes"' : ''}>`);

    if (idx > 0 && firstOfSection) out.push('      <print new-system="yes"/>');
    if (attrs.length) out.push(`      <attributes>${attrs.join('')}</attributes>`);
    if (idx === 0) {
      out.push(tempoDirection(doc));
    }
    if (firstOfSection) {
      out.push(`      <direction placement="above"><direction-type><rehearsal>${esc(sec.label)}</rehearsal></direction-type></direction>`);
    }
    // 小節內的和弦、旋律（沒有旋律的地方放休止符）。divisions = 4：一格 = 十六分音符
    for (const line of measureBody(ed, bar, key, idx === 0, idx === bars.length - 1, lyrics)) out.push('      ' + line);
    if (idx === bars.length - 1) out.push('      <barline location="right"><bar-style>light-heavy</bar-style></barline>');
    out.push('    </measure>');
  });
  out.push('  </part>');
  out.push('</score-partwise>');
  return out.join('\n');
}

// 暫用速度仍提供給播放器，但譜上不把它誤印成已確認的 metronome。
export function tempoDirection(doc) {
  const bpm = Math.round(doc.bpm);
  const direction = doc.tempo?.reliable === false
    ? '<words>速度待確認（暫用格線）</words>'
    : `<metronome><beat-unit>quarter</beat-unit><per-minute>${bpm}</per-minute></metronome>`;
  const meter = doc.meter?.needsReview ? '<direction-type><words>第一拍待確認</words></direction-type>' : '';
  return `      <direction placement="above"><direction-type>${direction}</direction-type>${meter}<sound tempo="${bpm}"/></direction>`;
}

export function harmonyXML(c, key, offset = 0) {
  const off = offset ? `<offset>${offset}</offset>` : '';
  if (isNC(c)) return '<harmony><root><root-step text="">C</root-step></root><kind text="N.C.">none</kind>' + off + '</harmony>';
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
  return x + off + '</harmony>';
}

const TYPES = { 1: ['16th', 0], 2: ['eighth', 0], 3: ['eighth', 1], 4: ['quarter', 0], 6: ['quarter', 1], 7: ['quarter', 2], 8: ['half', 0], 12: ['half', 1], 14: ['half', 2], 16: ['whole', 0] };

/**
 * 格數（十六分音符）拆成標準音符長度，依拍子位置對齊（記譜規則）：
 * - 拍子中間開始的音先補到下一拍
 * - 偶數拍的小節（2/4、4/4）：不是從小節中間（4/4 第三拍）或第一拍開始的音，不能跨過小節中間，要拆開加連結線
 *   （例：第二拍開始的二分音符 → 四分音符連結四分音符）
 * - 休止符：一拍一拍寫，不用附點；只有從第一拍或小節中間開始才合併成二分／全休止符
 * bar：這一小節的格數（預設 16 = 4/4）
 */
export function splitTicks(n, startOff = 0, { bar = 16, rest = false } = {}) {
  const out = [];
  const half = (bar / 4) % 2 === 0 ? bar / 2 : 0; // 小節中間（奇數拍的小節沒有）
  let off = startOff;
  while (n > 0) {
    let d;
    if (off % 4 !== 0) {
      const toBeat = 4 - (off % 4);
      d = Math.min(n, toBeat);
      // 切分音：拍子後半開始的四分音符（或剛好到小節中間的附點四分）可以跨拍，但不跨小節中間
      if (!rest && off % 4 === 2) {
        const room = half ? half - (off % half) : bar - off;
        if (n >= 6 && room === 6) d = 6;
        else if (n >= 4 && room >= 4) d = 4;
      }
      // 休止符在拍子裡：先補到八分音符的位置，不寫附點八分休止符
      if (rest && off % 2 === 1 && d > 1) d = 1;
    } else {
      let lim = n;
      if (half && off % half !== 0) lim = Math.min(lim, half - (off % half)); // 不跨小節中間
      if (rest) {
        // 休止符：整小節、從第一拍／中間開始的二分休止符，其餘一拍一拍
        if (off === 0 && n >= bar && TYPES[bar]) d = bar;
        else if (half && off % half === 0 && lim >= half && TYPES[half]) d = half;
        else d = Math.min(lim, 4);
        if (d < 4 && d === 3) d = 2;
      } else {
        d = [16, 12, 8, 6, 4, 3, 2, 1].find(x => x <= lim);
      }
    }
    if (!TYPES[d]) d = [4, 3, 2, 1].find(x => x <= d);
    out.push(d); n -= d; off += d;
  }
  return out;
}

export function typeXML(d) {
  const [type, dots] = TYPES[d];
  return `<type>${type}</type>` + '<dot/>'.repeat(dots);
}

function restXML(d) {
  return `<note><rest/><duration>${d}</duration><voice>1</voice>${typeXML(d)}</note>`;
}

/** MIDI 音高 → <pitch>，依調號拼寫（Eb 調寫 Ab 不寫 G#） */
export function pitchXML(p, key, chord) {
  const name = spellMelody(p, key, chord);
  const r = parseName(name);
  const octave = Math.floor((p - r.alter) / 12) - 1;
  return '<pitch><step>' + STEPS[r.letter] + '</step>' + (r.alter ? `<alter>${r.alter}</alter>` : '') + `<octave>${octave}</octave></pitch>`;
}

function noteXML(p, d, key, { tieStart, tieStop, lyric, chord }) {
  let x = '<note>' + pitchXML(p, key, chord) + `<duration>${d}</duration>`;
  if (tieStop) x += '<tie type="stop"/>';
  if (tieStart) x += '<tie type="start"/>';
  x += '<voice>1</voice>' + typeXML(d);
  if (tieStart || tieStop) x += '<notations>' + (tieStop ? '<tied type="stop"/>' : '') + (tieStart ? '<tied type="start"/>' : '') + '</notations>';
  if (lyric) x += `<lyric number="1"><syllabic>single</syllabic><text>${esc(lyric)}</text></lyric>`;
  return x + '</note>';
}

/** 一個小節的內容：和弦記號 + 音符／休止符 */
function measureBody(ed, bar, key, first, last, lyrics) {
  const doc = ed.doc;
  const a = bar.start * 4, b = bar.end * 4;
  // 換和弦的位置（格）
  const changes = [bar.start];
  for (const e of doc.chords) if (e.b > bar.start && e.b < bar.end) changes.push(e.b);
  const chordTicks = changes.map(x => x * 4);
  // 旋律片段；休止符在換和弦處切開
  const segs = [];
  let t = a;
  const pushRest = (s, e) => {
    const cuts = [s, ...chordTicks.filter(c => c > s && c < e), e];
    for (let i = 0; i + 1 < cuts.length; i++) segs.push({ s: cuts[i], e: cuts[i + 1], p: null });
  };
  const melody = (doc.melody || []).slice().sort((x, y) => x.s - y.s);
  for (const n of melody) {
    if (n.s + n.d <= a || n.s >= b) continue;
    const s = Math.max(a, n.s), e = Math.min(b, n.s + n.d);
    if (s < t) continue; // 重疊的音（不應該發生）略過
    if (s > t) pushRest(t, s);
    segs.push({ s, e, p: n.p, beat: Math.floor(n.s / 4), tieIn: !first && n.s < a, tieOut: !last && n.s + n.d > b, lyric: lyrics && n.s >= a ? n.l : null });
    t = e;
  }
  if (t < b) pushRest(t, b);

  const lines = [];
  let ci = 0;
  for (const seg of segs) {
    // 落在這個片段內的和弦：片段開頭的直接放，中間的用 offset
    while (ci < chordTicks.length && chordTicks[ci] < seg.e) {
      const off = chordTicks[ci] - seg.s;
      lines.push(harmonyXML(ed.chordAt(changes[ci]), key, off > 0 ? off : 0));
      ci++;
    }
    const parts = splitTicks(seg.e - seg.s, seg.s - a, { bar: b - a, rest: seg.p == null });
    parts.forEach((d, i) => {
      if (seg.p == null) { lines.push(restXML(d)); return; }
      lines.push(noteXML(seg.p, d, ed.keyAtBeat(seg.beat), {
        chord: ed.chordAt(seg.beat),
        tieStop: i > 0 || (i === 0 && seg.tieIn),
        tieStart: i < parts.length - 1 || (i === parts.length - 1 && seg.tieOut),
        lyric: i === 0 ? seg.lyric : null,
      }));
    });
  }
  return lines;
}
