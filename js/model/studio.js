import { QUALITIES, EXTENSIONS } from '../theory/chord.js';
import { pcOf } from '../theory/notes.js';

export function readChord(text) {
  const v = text.trim().replaceAll('♭','b').replaceAll('♯','#').replace(/\s/g,'');
  if (/^N\.?C\.?$/i.test(v)) return {root:null};
  const m = /^([A-Ga-g][#b]?)([^()/]*)(?:\(([^()]+)\))?(?:\/([A-Ga-g][#b]?))?$/.exec(v);
  if (!m) return null;
  const pc = name => pcOf(name[0].toUpperCase()+name.slice(1));
  const q = Object.keys(QUALITIES).find(k => QUALITIES[k].sym === m[2] || k === m[2]);
  const ext = m[3] ? [...new Set(m[3].split(','))] : [];
  if (!q || ext.some(id => !EXTENSIONS.some(e => e.id === id))) return null;
  return {root:pc(m[1]), q, ext, bass:m[4] ? pc(m[4]) : null};
}

// A selection edit is atomic. Do not silently overwrite adjacent notes or lyrics.
export function revise(ed, selected, replacement) {
  const track = ed.doc.melody.filter(n => !selected.has(n.s)).concat(replacement).sort((a,b)=>a.s-b.s);
  if (track.some((n,i) => ![n.s,n.p,n.d].every(Number.isInteger) ||
    n.p<0 || n.p>127 || n.d<1 || n.s<0 || n.s+n.d>ed.nBeats*4 ||
    (i && track[i-1].s+track[i-1].d>n.s))) return false;
  ed._bf = null;
  ed.commit(doc => { doc.melody = track; }, {kind:'melody'});
  return true;
}

// One symbol per beat. A dash sustains the previous symbol. Keep everything outside the range.
export function writeProgression(ed,start,text,limit=ed.nBeats){
  const tokens=text.trim().split(/\s+/);
  const end=start+tokens.length;
  if(start<0||end>Math.min(limit,ed.nBeats))throw Error('和弦超出譜面結尾');
  const changes=[];
  for(const [i,token] of tokens.entries()){
    if(i&&token==='-')continue;
    const chord=readChord(token);
    if(!chord)throw Error('請檢查第 '+(i+1)+' 個和弦');
    changes.push({...chord,b:start+i,edited:true,conf:1});
  }
  const after=ed.chordAt(end);
  if(end<ed.nBeats&&after.b<end)changes.push({...after,b:end});
  ed.commit(doc=>{
    doc.chords=[...doc.chords.filter(c=>c.b<start),...changes,...doc.chords.filter(c=>c.b>=end)];
  });
}

