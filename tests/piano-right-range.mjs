import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Editor,exportBars} from '../js/model/project.js';
import {arrangePiano,pianoSource} from '../js/theory/piano.js';
import {scoreXml,rangeMidi} from '../js/ui/score-export.js';

const unit={transpose:0,
  beats:Array.from({length:13},(_,i)=>i*.5),bars:[1,5,9],bpm:120,beatsPerBar:4,
  chords:[{b:0,root:0,q:'maj',bass:null},{b:5,root:9,q:'min',bass:null},{b:9,root:5,q:'maj',bass:null}],
  melody:[{s:0,d:4,p:72},{s:4,d:4,p:72},{s:8,d:4,p:76},{s:12,d:12,p:72,edited:true},
    {s:24,d:4,p:72},{s:36,d:4,p:77},{s:44,d:4,p:72}],
  key:{tonic:'C',mode:'major'},sections:[{startBar:0,endBar:3,label:'Verse'}],arrangements:{leftSimpleBars:['1:5']},
};
const make=doc=>new Editor({name:'Right',doc:structuredClone(doc),original:structuredClone(doc)});
const arrange=(ed,plan={},feel='auto')=>arrangePiano(pianoSource(ed,plan.leftSimpleBars,plan.rightSimpleBars),'hard',feel);
const opts={level:'hard',feel:'auto',label:'Right'};
const u=make(unit), base=arrange(u), draft=u.pianoRangePlan(0,1,'right',true);
assert.deepEqual(u.doc,unit);
assert.equal(u.canUndo,false);
assert.deepEqual(draft,{rightSimpleBars:['0:1','1:5']});
const preview=arrange(u,draft);
assert.equal(u.setPianoRange(0,1,'right',true),true);
assert.equal(u.setPianoRange(0,1,'right',true),false);
assert.deepEqual(u.doc.arrangements.leftSimpleBars,unit.arrangements.leftSimpleBars);
assert.deepEqual(u.doc.melody,unit.melody);
assert.deepEqual(u.project.original,unit);
const applied=arrange(u);
assert.deepEqual(applied,preview);
assert.deepEqual(applied.lh,base.lh);
assert.deepEqual(applied.rh.find(n=>n.s===4).ps,[72]);
assert.ok(base.rh.find(n=>n.s===4).ps.length>1);
assert.deepEqual(applied.rh.find(n=>n.s===12),base.rh.find(n=>n.s===12),'Preserve sustained group crossing an unselected bar');
assert.deepEqual(applied.rh.filter(n=>n.s>=20),base.rh.filter(n=>n.s>=20));
u.setPianoRange(2,2,'right',true);
assert.deepEqual(arrange(u).rh.find(n=>n.s===12).ps,[72],'Consecutive selected bars can simplify a sustained group');
assert.deepEqual(arrange(u).rh.find(n=>n.s===28),base.rh.find(n=>n.s===28),'Keep chord-only fill intact');
u.undo();assert.deepEqual(arrange(u),applied);
u.redo();assert.deepEqual(u.doc.arrangements.rightSimpleBars,['0:1','1:5','5:9']);
assert.deepEqual(arrange(new Editor(JSON.parse(JSON.stringify(u.toProject())))),arrange(u));
const beforeBoth=arrange(u);
u.setPianoRange(3,3,'both',true);assert.ok(u.doc.arrangements.leftSimpleBars.includes('9:13'));assert.ok(u.doc.arrangements.rightSimpleBars.includes('9:13'));
u.undo();assert.deepEqual(arrange(u),beforeBoth,'Both hands are one undo step');
u.redo();u.setPianoRange(3,3,'right',false);assert.ok(u.doc.arrangements.leftSimpleBars.includes('9:13'));assert.ok(!u.doc.arrangements.rightSimpleBars.includes('9:13'));
assert.throws(()=>u.pianoRangePlan(0,1,'both!',true),/手/);
assert.notEqual(scoreXml(u,opts),scoreXml(make(unit),opts));
const nums=exportBars(u).map(b=>b.num);
const midi=ed=>rangeMidi(ed,'Right',nums[0],nums.at(-1),false,'hard');
assert.notDeepEqual(midi(u),midi(make(unit)));
for(const [i,file] of process.argv.slice(2).entries()){
  const {doc,sourceSHA256}=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.match(sourceSHA256,/^[a-f0-9]{64}$/);
  assert.equal(doc.melodySource,'vocals');assert.equal(doc.crepe,'tiny');
  const ed=make(doc), a=19+i,b=20+i, bars=ed.displayBars(), from=bars.find(m=>m.num===a).start*4,end=bars.find(m=>m.num===b).end*4;
  const before=arrange(ed);ed.setPianoRange(a,b,'right',true);const after=arrange(ed);
  assert.deepEqual(after.lh,before.lh);
  assert.deepEqual(after.rh.map(({s,d,ps})=>[s,d,ps.at(-1)]),before.rh.map(({s,d,ps})=>[s,d,ps.at(-1)]));
  assert.deepEqual(after.rh.filter(n=>n.s<from||n.s+n.d>end),before.rh.filter(n=>n.s<from||n.s+n.d>end));
  const count=x=>x.rh.filter(n=>n.s>=from&&n.s<end).reduce((s,n)=>s+n.ps.length,0);
  assert.ok(count(after)<count(before));
  console.log({from:a,to:b,keysBefore:count(before),keysAfter:count(after)});
}
console.log('Right hand: melody, rests, held notes, independent hands, atomic undo, save and exports passed.');
