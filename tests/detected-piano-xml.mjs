import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { manualPianoGrid, projectPianoGrid, toDetectedPianoXML } from '../js/export/detected-piano-xml.js';
import { toDetectedMidi } from '../js/export/midi.js';

// 75 BPM, 3/4, one-beat pickup, 8 full bars. Known exact onset/release times
// include different overlapping lengths, chords, repeated pitch and bar tie.
const events = [
  {p:67,t:0,d:.8}, {p:48,t:.8,d:1.6}, {p:72,t:.8,d:2.4},
  {p:76,t:.8,d:.8}, {p:74,t:1.6,d:.4},
  {p:48,t:2.4,d:1.6}, {p:67,t:2.8,d:1.2}, // tie over 3.2s
  ...Array.from({length:7},(_,i)=>({p:60+i,t:3.2+i*2.4,d:.8})),
];
const doc={beats:Array.from({length:25},(_,i)=>i*.8),beatsPerBar:3,bars:[1,4,7,10,13,16,19,22],bpm:75,meter:{needsReview:true}};
const grid=projectPianoGrid(doc);
const xml=toDetectedPianoXML(events,grid,'A&B');
assert(xml.includes('<work-title>A&amp;B</work-title>'));
assert(xml.includes('<measure number="0" implicit="yes">'));
assert(xml.includes('<beats>3</beats><beat-type>4</beat-type>'));
assert(xml.includes('<per-minute>75</per-minute>'));
assert(xml.includes('第一拍待確認'));
assert.equal((xml.match(/<measure number=/g)||[]).length,9);
assert(xml.includes('<chord/>'));
assert(xml.includes('<tie type="start"/>')&&xml.includes('<tied type="stop"/>'));
function roundTrip(xml) {
  let global=0, notes=[], prior=new Map();
  const div=Number(xml.match(/<divisions>(\d+)<\/divisions>/)[1]);
  for(const block of xml.matchAll(/<measure number="(\d+)"[^>]*>([\s\S]*?)<\/measure>/g)) {
    let t=0, anchor=0, furthest=0;
    for(const token of block[2].matchAll(/<(note|backup)>([\s\S]*?)<\/\1>/g)) {
      const body=token[2], d=Number(body.match(/<duration>(\d+)<\/duration>/)[1]);
      if(token[1]==='backup'){assert.equal(d,t);t-=d;continue;}
      const s=body.includes('<chord/>')?anchor:t;
      if(!body.includes('<chord/>')) {anchor=t;t+=d;furthest=Math.max(t,furthest);}
      const m=body.match(/<pitch><step>([A-G])<\/step>(?:<alter>(\d+)<\/alter>)?<octave>(\d+)<\/octave><\/pitch>/);
      if(!m)continue;
      const p=12*(Number(m[3])+1)+({C:0,D:2,E:4,F:5,G:7,A:9,B:11})[m[1]]+Number(m[2]||0);
      const start=global+s, end=start+d;
      let n;
      if(body.includes('<tie type="stop"/>')) {n=prior.get(p);assert(n);assert.equal(n.end,start);n.end=end;}
      else{n={p,start,end};notes.push(n);}
      if(body.includes('<tie type="start"/>')) prior.set(p,n);else prior.delete(p);
    }
    assert.equal(t,furthest);
    assert.equal(t,Number(block[1])===0?div:3*div);
    global+=furthest;
  }
  assert.equal(prior.size,0);
  return notes.map(n=>({p:n.p,t:n.start/div*.8,d:(n.end-n.start)/div*.8})).sort((a,b)=>a.t-b.t||a.p-b.p);
}
const sort=a=>a.slice().sort((x,y)=>x.t-y.t||x.p-y.p);
for (const [i,n] of roundTrip(xml).entries()){
  const expected=sort(events)[i];assert.equal(n.p,expected.p);assert(Math.abs(n.t-expected.t)<1e-8);assert(Math.abs(n.d-expected.d)<1e-8);
}
assert.equal(roundTrip(xml).length,events.length);
const manual=manualPianoGrid(75,3,1);
assert.equal(roundTrip(toDetectedPianoXML(events,manual,'Manual')).length,events.length);
assert.throws(()=>manualPianoGrid(NaN,3,1));
assert.throws(()=>manualPianoGrid(75,3,3));
assert.deepEqual(roundTrip(toDetectedPianoXML(events.map(n=>({...n,t:n.t+1.5})),manualPianoGrid(75,3,1,1.5),'Offset')),roundTrip(xml));
const variable=projectPianoGrid({...doc,beats:[0,.8,1.7,2.4,3.2,4.0]});
assert.equal(variable.beat(1.7),2);
assert(Math.abs(variable.beat(1.25)-1.5)<1e-9);
const before=toDetectedMidi(events,'piano','Raw');
const fine=toDetectedPianoXML([...events,{p:88,t:.1,d:.1}],manual,'Fine',{fine:true});
assert(fine.includes('<divisions>8</divisions>')&&fine.includes('<type>32nd</type>'));
assert.equal(roundTrip(fine).length,events.length+1);
// Preserve raw timestamp encoding and data; score export never mutates events.
assert.deepEqual(toDetectedMidi(events,'piano','Raw'),before);
const overlap=[{p:60,t:0,d:1.6},{p:60,t:.8,d:.8}];
assert.deepEqual(roundTrip(toDetectedPianoXML(overlap,manual,'Repeated')), [{p:60,t:0,d:.8},{p:60,t:.8,d:.8}]);
if(process.argv[2])writeFileSync(process.argv[2],xml);
console.log('PASS 75 BPM 3/4 pickup, eight bars, chord overlap, cross-bar ties, repeated attacks, 32nds, raw MIDI unchanged');
