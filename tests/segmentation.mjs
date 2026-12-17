import assert from 'node:assert/strict';
import {refineBoundaries} from '../js/analysis/boundaries.js';
import {reviewPedals} from '../js/analysis/bass-cadence.js';
const sr=16000,beats=[0,.5,1,1.5,2];
const f0={rate:100,pitch:new Float32Array(200).fill(57),confidence:new Float32Array(200).fill(.95)};
const audio=(gap=false)=>Float32Array.from({length:sr*2},(_,i)=>{
  const t=i/sr;return gap&&Math.abs(t-.5)<.033?0:.2*Math.sin(440*Math.PI*t);
});
const run=(melody,gap)=>refineBoundaries({beats,melody},f0,audio(gap),sr);
const held=[{s:0,d:8,p:57}];
assert.equal(run(held,false).length,1);
assert.deepEqual(run(held,true).map(n=>n.s),[0,4]);
assert.equal(run([{s:0,d:4,p:57},{s:4,d:4,p:57}],false).length,1);
assert.deepEqual(run([{...held[0],review:'weak-tail'}],true),[{...held[0],review:'weak-tail'}]);
assert.equal(run([{...held[0],i:1}],true).length,1);
assert.deepEqual(held,[{s:0,d:8,p:57}]);
const chords=[0,8].flatMap(b=>[{root:0,q:'m7',b},{root:10,q:'maj',b:b+4}]);
const bassNotes=[0,32].flatMap(s=>[{s,d:8,p:36},{s:s+8,d:8,p:41}]);
const doc={chords,bassNotes,beatsPerBar:4};
assert.deepEqual(reviewPedals(doc).filter(c=>c.bass!=null).map(c=>c.b),[2,10]);
assert.equal(reviewPedals({...doc,bassNotes:bassNotes.slice(0,2)}).length,4);
assert.equal(reviewPedals({...doc,beatsPerBar:3}).length,4);
console.log('Vocal articulation and repeated bass tests passed');

