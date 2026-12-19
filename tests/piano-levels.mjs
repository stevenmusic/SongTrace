import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Editor,exportBars} from '../js/model/project.js';
import {LEVELS,arrangePiano,pianoSource} from '../js/theory/piano.js';
import {scoreXml,rangeMidi} from '../js/ui/score-export.js';

const doc={beats:Array.from({length:16},(_,i)=>i/2),beatsPerBar:4,bpm:120,bars:[0,4,8,12],
  chords:[{b:0,root:0,q:'maj',bass:null},{b:4,root:7,q:'maj',bass:11},
    {b:8,root:9,q:'min',bass:null},{b:12,root:5,q:'maj',bass:null}],
  key:{tonic:'C',mode:'major'},sections:[{startBar:0,endBar:4,label:'Chorus'}],
  melody:[{s:0,d:4,p:72,edited:true},{s:4,d:4,p:76},{s:16,d:4,p:71},{s:24,d:4,p:74},
    {s:32,d:8,p:72},{s:48,d:4,p:77},{s:56,d:4,p:72}],
};
const make=d=>new Editor({name:'Level test',doc:structuredClone(d),original:structuredClone(d)});
const ed=make(doc), levels=LEVELS.map(l=>l.id);
assert.deepEqual(levels,['easy','mid','hard']);
function inspect(e, from=null,to=null){
  const src=pianoSource(e), original=structuredClone(e.doc);
  const arr=levels.map(l=>arrangePiano(src,l));
  for(const level of arr){
    const byTime=new Map(level.rh.map(n=>[n.s,n]));
    for(const reference of arr[0].rh) {
      const target=byTime.get(reference.s);
      assert.deepEqual([target?.s,target?.d,target?.ps.at(-1)],[reference.s,reference.d,reference.ps.at(-1)],'Melody timing and top pitch remain the same');
    }
    for(const n of level.lh)for(const right of level.rh.filter(r=>r.s<n.s+n.d&&r.s+r.d>n.s))
      assert.ok(Math.max(...n.ps)<Math.min(...right.ps),'Hand overlap');
  }
  assert.ok(arr[0].rh.every(n=>n.ps.length===1),'Beginner right-hand stays single-note');
  assert.ok(arr[0].lh.every(n=>n.ps.length===1),'Beginner left-hand stays single-note');
  for(let i=1;i<3;i++){
    const limit=i===1?7:10;
    assert.ok(arr[i].rh.every(n=>n.ps.at(-1)-n.ps[0]<=limit));
  }
  assert.deepEqual(e.doc,original);
  const inRange=n=>from==null || (n.s>=from&&n.s<to);
  return arr.map(a=>[a.rh.filter(inRange).reduce((s,n)=>s+n.ps.length,0),a.lh.filter(inRange).reduce((s,n)=>s+n.ps.length,0)]);
}
const fixture=inspect(ed);
assert.ok(fixture[0][0]<fixture[1][0]&&fixture[1][0]<fixture[2][0]);
assert.ok(fixture[0][1]<fixture[1][1]&&fixture[1][1]<fixture[2][1]);
assert.deepEqual(arrangePiano(pianoSource(ed),'easy').rh.map(n=>[n.s,n.d,n.ps[0]]),doc.melody.map(n=>[n.s,n.d,n.p]),'Beginner phrase rests remain rests');
const chordOnly=make({...doc,melody:[]});
assert.ok(arrangePiano(pianoSource(chordOnly),'easy').rh.length,'A chord-only work still has a beginner keyboard part');
assert.ok(arrangePiano(pianoSource(chordOnly),'easy').rh.every(n=>n.ps.length===1));
const legacy=make({...doc,arrangements:{leftSimpleBars:['4:8'],rightSimpleBars:['4:8']}});
assert.deepEqual(arrangePiano(pianoSource(legacy),'hard'),arrangePiano(pianoSource(ed),'hard'),'Legacy range settings no longer silently override a tier');
assert.deepEqual(legacy.toProject().doc.arrangements,legacy.project.original.arrangements,'Legacy project data is retained, not erased');
const range=exportBars(ed), nums=[range[0].num,range.at(-1).num];
const xml = levels.map(level=>scoreXml(ed,{level,label:'Level test'}));
assert.ok(xml.every(x=>x.includes('<staves>2</staves>')));
assert.equal(new Set(xml).size,3);
const midi=levels.map(level=>Buffer.from(rangeMidi(ed,'Level test',...nums,false,level)).toString('hex'));
assert.equal(new Set(midi).size,3);
console.log('Synthetic fixture RH/LH key attacks (easy, mid, hard):',fixture);
for(const [i,file] of process.argv.slice(2).entries()){
  const {doc,sourceSHA256}=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.match(sourceSHA256,/^[0-9a-f]{64}$/);
  assert.equal(doc.melodySource,'vocals'); assert.equal(doc.crepe,'tiny');
  const e=make(doc), a=19+i,b=20+i,bars=e.displayBars();
  const counts=inspect(e,4*bars.find(m=>m.num===a).start,4*bars.find(m=>m.num===b).end);
  assert.ok(counts[0][0]<counts[1][0]&&counts[1][0]<counts[2][0]);
  assert.ok(counts[0][1]<=counts[1][1]&&counts[1][1]<=counts[2][1]);
  console.log('Private full Worker example',i+1,{bars:[a,b],keyAttacks:counts});
}
console.log('Three levels, melody/phrase retention, hand spans, legacy data, MIDI and MusicXML passed.');
