// Independent notation of detected notes, not the generated accompaniment.
// Raw MIDI remains untouched. Only the notation copy is quantized.
import { splitTicks, typeXML } from './musicxml.js';

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const pitch = p => {
  const names = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
  const n = names[p % 12];
  return '<pitch><step>' + n[0] + '</step>' + (n.length === 2 ? '<alter>1</alter>' : '') + '<octave>' + (Math.floor(p / 12) - 1) + '</octave></pitch>';
};

export function projectPianoGrid(doc) {
  const { beats, beatsPerBar: meter, bars, bpm } = doc;
  if (!Array.isArray(beats) || beats.length < 2 || !beats.every((t,i) => Number.isFinite(t) && (!i || t > beats[i-1])) ||
      !Number.isInteger(meter) || meter < 2 || meter > 12 || !Number.isInteger(bars?.[0]) || bars[0] < 0 || bars[0] >= meter ||
      !Number.isFinite(bpm) || bpm <= 0) throw new Error('作品拍格不足，請手動設定拍格');
  function beat(t) {
    let lo = 0, hi = beats.length - 1;
    while (hi - lo > 1) {
      const mid = (hi + lo) >> 1;
      if (beats[mid] <= t) lo = mid; else hi = mid;
    }
    return lo + (t - beats[lo]) / (beats[lo+1] - beats[lo]);
  }
  return { beat, meter, pickup: bars[0], bpm,
    warning: doc.meter?.needsReview || doc.tempo?.reliable === false ? '作品速度／第一拍待確認' : '作品拍格（請核對）' };
}

export function manualPianoGrid(bpm, meter, pickup = 0, originSec = 0) {
  if (!Number.isFinite(bpm) || bpm < 20 || bpm > 300 || !Number.isInteger(meter) || meter < 2 || meter > 12 ||
      !Number.isInteger(pickup) || pickup < 0 || pickup >= meter || !Number.isFinite(originSec) || originSec < 0) throw new Error('請填寫有效速度（20–300）、每小節拍數與弱起拍數');
  return { beat: t => (t - originSec) * bpm / 60, meter, pickup, bpm, warning: '手動拍格（請核對）' };
}

/** Export the pitch/length estimates as a grand staff, with explicit meter,
 * pickup, rests and ties. The register split is not hand inference.
 * Fine grid permits 32nds; ordinary grid uses existing notation grouping.
 */
export function toDetectedPianoXML(events, grid, title, { fine = false } = {}) {
  const div = fine ? 8 : 4;
  const { meter, pickup, bpm, beat, warning } = grid;
  const notes = events.filter(n => Number.isInteger(n.p) && n.p >= 21 && n.p <= 108 &&
    Number.isFinite(n.t) && n.t >= 0 && Number.isFinite(n.d) && n.d > 0)
    .map(n => {
      const s = Math.round(beat(n.t) * div);
      return { p: n.p, s, e: Math.max(s+1, Math.round(beat(n.t+n.d)*div)) };
    }).sort((a,b) => a.s-b.s || a.p-b.p);
  if (!notes.length) throw new Error('沒有可記譜的鋼琴音符');
  // Avoid a repeated pitch being mistaken for a tie. Overlapping releases of
  // the same key are clipped at the next attack in the notation copy only.
  const clean = [], last = new Map();
  for (const n of notes) {
    const prev = last.get(n.p);
    if (prev?.s === n.s) { prev.e = Math.max(prev.e,n.e); continue; }
    if (prev && prev.e > n.s) prev.e = n.s;
    clean.push(n); last.set(n.p,n);
  }
  const first = clean[0].s, bar = meter * div, p = pickup * div;
  const start = first < 0 ? p + Math.floor((first-p)/bar)*bar : 0;
  const end = clean.reduce((max,n) => Math.max(max,n.e),start);
  // Guard malformed or extreme data instead of freezing the page.
  if (!Number.isFinite(start) || !Number.isFinite(end) || (end-start)/bar > 5000) throw new Error('樂譜太長或拍格無效');
  const out = ['<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    '<score-partwise version="4.0">', '<work><work-title>'+esc(title)+'</work-title></work>',
    '<movement-title>鋼琴辨識譜（估計）</movement-title>',
    '<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">'];
  const hands = [clean.filter(n=>n.p>=60),clean.filter(n=>n.p<60)];
  const cursors = [0,0], active = [[],[]];
  let a = start, index = 0, num = 1;
  while (a < end) {
    const isPickup = a === 0 && p > 0 && start === 0;
    const b = isPickup ? p : a + bar;
    out.push('<measure number="'+(isPickup ? 0 : num++)+'"'+(isPickup ? ' implicit="yes"' : '')+'>');
    if (!index++) {
      out.push('<attributes><divisions>'+div+'</divisions><time><beats>'+meter+'</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>');
      out.push('<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>'+Math.round(bpm)+'</per-minute></metronome></direction-type><direction-type><words>'+esc(warning)+'</words></direction-type><sound tempo="'+Math.round(bpm)+'"/></direction>');
    }
    hands.forEach((list,h) => {
      if (h) out.push('<backup><duration>'+(b-a)+'</duration></backup>');
      active[h] = active[h].filter(n=>n.e>a);
      while (cursors[h] < list.length && list[cursors[h]].s < b) active[h].push(list[cursors[h]++]);
      const ns = active[h];
      const cuts = [...new Set([a,b,...ns.flatMap(n=>[Math.max(a,n.s),Math.min(b,n.e)])])].sort((x,y)=>x-y);
      const staff = h+1, voice = h ? 5 : 1;
      const tail = '<voice>'+voice+'</voice>';
      for (let j=0;j<cuts.length-1;j++) {
        let s=cuts[j]; const e=cuts[j+1];
        const sounding=ns.filter(n=>n.s<=s && n.e>=e);
        const parts=durations(e-s,s-a,b-a,div,!sounding.length);
        for (const d of parts) {
          const type = div===4 ? typeXML(d) : d===1 ? '<type>32nd</type>' : typeXML(d/2);
          const suffix = tail+type+'<staff>'+staff+'</staff>';
          if (!sounding.length) out.push('<note><rest/><duration>'+d+'</duration>'+suffix+'</note>');
          sounding.forEach((n,k)=>{
            const stop=n.s<s,start=n.e>s+d;
            const tie = x => '<tie type="'+x+'"/>';
            const tied = x => '<tied type="'+x+'"/>';
            out.push('<note>'+(k?'<chord/>':'')+pitch(n.p)+'<duration>'+d+'</duration>'+
              (stop?tie('stop'):'')+(start?tie('start'):'')+suffix+
              (stop||start?'<notations>'+(stop?tied('stop'):'')+(start?tied('start'):'')+'</notations>':'')+'</note>');
          });
          s+=d;
        }
      }
    });
    if (b >= end) out.push('<barline location="right"><bar-style>light-heavy</bar-style></barline>');
    out.push('</measure>'); a=b;
  }
  return out.join('\n')+'\n</part></score-partwise>';
}

function durations(n, off, bar, div, rest) {
  if (div===4) return splitTicks(n,off,{bar,rest});
  const out=[];
  if (off%2 && n) {out.push(1); off++; n--;}
  const whole=Math.floor(n/2);
  if (whole) out.push(...splitTicks(whole,off/2,{bar:bar/2,rest}).map(d=>d*2));
  if (n%2) out.push(1);
  return out;
}
