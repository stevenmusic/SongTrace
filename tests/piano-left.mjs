import assert from 'node:assert/strict';
import { arrangePiano } from '../js/theory/piano.js';
const c=(root,bass=null,q='maj')=>({root,q,bass});
const score=(bars,changes,chords,melody,bpm=90,beatsPerBar=4)=>({bars,changes,
  chordAt(b){let i=0;while(i+1<changes.length&&changes[i+1]<=b)i++;return chords[i];},melody,bpm,beatsPerBar});
const allBelow=({lh,rh})=>{
 for(const l of lh)for(const r of rh)
  if(l.s<r.s+r.d&&r.s<l.s+l.d)
   assert(Math.max(...l.ps)<=Math.min(...r.ps)-2,`hand overlap ${JSON.stringify([l,r])}`);
};
const melody=[{s:0,d:3,p:72},{s:3,d:2,p:74},{s:7,d:3,p:76},{s:12,d:4,p:74}];
const src=score([{start:0,end:4}],[0,1,2,3],[c(7),c(2,6),c(4,null,'min'),c(0)],melody);
for(const level of ['easy','mid','hard']){
 const a=arrangePiano(src,level);
 assert.deepEqual(a.lh.map(x=>x.ps[0]%12),[7,6,4,0],'every mid-bar chord change uses written bass');
 assert(a.lh.every(x=>x.ps.length===1),'fast changes have no gratuitous accompaniment');
 assert(a.lh.slice(1).every((x,i)=>Math.abs(x.ps[0]-a.lh[i].ps[0])<=7));
 assert(melody.every(n=>a.rh.some(r=>r.s===n.s && r.d===n.d && r.ps.includes(n.p))), 'difficulty preserves main rhythm and pitches in ordinary range');
 allBelow(a);
 console.log(level,'bass MIDI',a.lh.map(x=>x.ps[0]).join(','));
}
const low=score([{start:0,end:4}],[0],[c(0)],[{s:4,d:4,p:41},{s:8,d:4,p:75},{s:12,d:4,p:76}]);
allBelow(arrangePiano(low,'easy'));
assert(arrangePiano(low,'easy').lh[0].ps[0]<41,'low RH entering after bass start is respected');
const waltz=score([{start:0,end:3}],[0],[c(0)],[{s:0,d:12,p:72}],90,3);
const mid=arrangePiano(waltz,'mid');assert.deepEqual(mid.lh.map(x=>x.s),[0,4,8]);
assert(mid.lh.every(x=>Math.max(...x.ps)-Math.min(...x.ps)<=7));allBelow(mid);
const dense=score([{start:0,end:4}],[0],[c(0)],Array.from({length:16},(_,s)=>({s,d:1,p:72+s%4})));
assert.equal(arrangePiano(dense,'hard').lh.length,1);
const sparse=score([{start:0,end:4}],[0],[c(0)],[{s:0,d:16,p:72}]);
const arp=arrangePiano(sparse,'hard').lh;
assert(arp.length>arrangePiano({...sparse,bpm:160},'hard').lh.length);
assert(arp.slice(1).every((n,i)=>Math.abs(n.ps[0]-arp[i].ps[0])<=7));
console.log('PASS slash bass, note rhythm, entire-duration hand separation, 3/4, fast/dense restraint');

// Phrase fixtures exercise barrel changes and overlapping held notes at each level.
for(const meter of [2,3,4,5])for(const bpm of [66,104,160]){
 const chords=[c(7),c(2,6),c(4,null,'min'),c(0),c(9,null,'min'),c(5)];
 const bars=chords.map((_,i)=>({start:i*meter,end:(i+1)*meter}));
 const notes=bars.flatMap((b,i)=>[{s:b.start*4+1,d:3,p:76},{s:b.start*4+4,d:4,p:i%2?57:64}]);
 for(const level of ['easy','mid','hard']){
  const a=arrangePiano(score(bars,bars.map(x=>x.start),chords,notes,bpm,meter),level);
  allBelow(a);
  for(const [i,b] of bars.entries()){
   const bass=a.lh.find(n=>n.s===b.start*4);
   assert.equal(bass?.ps[0]%12,chords[i].bass??chords[i].root);
  }
 }
}
