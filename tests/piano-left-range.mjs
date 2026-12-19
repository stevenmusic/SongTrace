// Fixtures plus optional exact-source Worker traces (kept private).
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {Editor,exportBars} from '../js/model/project.js';
import {arrangePiano,pianoSource,chordSegments} from '../js/theory/piano.js';
import {scoreXml,rangeMidi} from '../js/ui/score-export.js';
const fixture={
  beats:Array.from({length:13},(_,i)=>i*.5),bars:[1,5,9],bpm:120,beatsPerBar:4,
  chords:[{b:0,root:0,q:'maj',bass:null},{b:3,root:7,q:'maj',bass:11},
    {b:5,root:9,q:'min',bass:null},{b:7,root:null,q:null,bass:null},{b:9,root:5,q:'maj',bass:null}],
  melody:Array.from({length:13},(_,i)=>({s:i*4,d:4,p:[67,71,64][i%3],edited:i===3})),
  key:{tonic:'C',mode:'major'},sections:[{startBar:0,endBar:3,label:'Verse'}],arrangements:{unrelated:true},
};
const edit=doc=>new Editor({name:'Piano',doc:structuredClone(doc),original:structuredClone(doc)});
const arrange=(ed,feel='auto')=>arrangePiano(pianoSource(ed),'hard',feel);
function check(doc,from,to){
  const ed=edit(doc), prior=structuredClone(ed.doc);
  const bars=ed.displayBars(), a=bars.find(b=>b.num===from).start*4,z=bars.find(b=>b.num===to).end*4;
  const outside=arr=>arr.lh.filter(n=>n.s<a||n.s>=z);
  const inside=arr=>arr.lh.filter(n=>n.s>=a&&n.s<z);
  const opts={level:'hard',feel:'auto',label:'Piano'};
  const base=Object.fromEntries(['auto','space','flow'].map(feel=>[feel,arrange(ed,feel)]));
  const originalXml=scoreXml(ed,opts);
  const numbers=exportBars(ed).map(b=>b.num), midi=()=>rangeMidi(ed,'Piano',numbers[0],numbers.at(-1),false,'hard');
  const originalMidi=midi();
  const plan=ed.pianoLeftPlan(from,to,true);
  const preview=arrangePiano(pianoSource(ed,plan),'hard');
  assert.deepEqual(ed.doc,prior,'Preview cannot change the document');
  assert.equal(ed.canUndo,false);
  assert.equal(ed.setPianoLeft(from,to,true),true);
  assert.equal(ed.setPianoLeft(from,to,true),false);
  assert.deepEqual(ed.doc.melody,prior.melody);
  assert.deepEqual(ed.doc.chords,prior.chords);
  assert.deepEqual(ed.project.original,doc);
  assert.deepEqual(arrange(ed),preview);
  for(const [feel,before] of Object.entries(base)){
    const after=arrange(ed,feel);
    assert.deepEqual(after.rh,before.rh,'Right hand preserved');
    assert.deepEqual(outside(after),outside(before),'Other bars preserved');
    for(const n of inside(after)){
      assert.equal(n.ps.length,1);
      assert.ok(n.s+n.d<=z);
      const seg=chordSegments(pianoSource(ed)).find(s=>s.s===n.s);
      assert.ok(seg&&seg.c.root!=null);
      assert.equal(n.ps[0]%12,seg.c.bass??seg.c.root);
      for(const r of after.rh.filter(r=>r.s<n.s+n.d&&r.s+r.d>n.s))assert.ok(n.ps[0]<Math.min(...r.ps));
    }
  }
  const after=arrange(ed);
  assert.ok(inside(after).length<inside(base.auto).length);
  assert.notEqual(scoreXml(ed,opts),originalXml);
  assert.notDeepEqual(midi(),originalMidi);
  const reopened=new Editor(JSON.parse(JSON.stringify(ed.toProject())));
  assert.deepEqual(arrange(reopened),after);
  ed.undo();assert.deepEqual(arrange(ed),base.auto);
  ed.redo();assert.deepEqual(arrange(ed),after);
  assert.ok(ed.setPianoLeft(from,to,false));assert.deepEqual(arrange(ed),base.auto);
  assert.throws(()=>ed.pianoLeftPlan(to,999999,true),/起訖/);
  return {from,to,oldLeft:inside(base.auto).length,newLeft:inside(after).length};
}
console.log('Pickup and changing chords',check(fixture,0,1));
console.log('N.C. preservation',check(fixture,2,2));
const separate=edit(fixture);
separate.setPianoLeft(1,1,true);separate.setPianoLeft(3,3,true);separate.setPianoLeft(1,1,false);
assert.deepEqual(separate.doc.arrangements.leftSimpleBars,['9:13']);
const moved=edit(fixture);
moved.setPianoLeft(1,1,true);moved.doc.bars[1]=4;
const stale=structuredClone(moved.doc);delete stale.arrangements.leftSimpleBars;
assert.deepEqual(arrange(moved),arrange(edit(stale)),'Changed bar boundaries must not reuse stale range');
for(const [i,file] of process.argv.slice(2).entries()){
  const {doc,sourceSHA256}=JSON.parse(fs.readFileSync(file));
  assert.match(sourceSHA256,/^[0-9a-f]{64}$/);
  assert.equal(doc.melodySource,'vocals');assert.equal(doc.crepe,'tiny');
  console.log('Exact-source Worker trace '+(i+1),check(doc,19+i,20+i));
}
