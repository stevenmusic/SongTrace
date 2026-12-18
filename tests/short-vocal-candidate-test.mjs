import assert from 'node:assert/strict';
import {shortVocalCandidate} from './lib/short-vocal-candidate.mjs';

function inputs({bpm=120,notes=[{s:0,d:4,p:57}], contour=()=>57,confidence=()=>.98,level=()=>-15}={}){
  const step=60/bpm, rate=31.25;
  return {beats:[0,step,2*step,3*step,4*step],notes,
    f0:{rate,pitch:Array.from({length:60},(_,i)=>contour(i/rate)),
      confidence:Array.from({length:60},(_,i)=>confidence(i/rate))},
    envelope:Array.from({length:180},(_,i)=>level(i/100))};
}
for(const bpm of [100,120,150]){
  const cell=15/bpm, contour=t=>Math.abs(t-1.5*cell)<.053?60:57;
  const plan=inputs({bpm,contour});
  assert.deepEqual(shortVocalCandidate(plan,{variant:'short'}).map(({s,d,p})=>[s,d,p]),
    [[0,1,57],[1,1,60],[2,2,57]],String(bpm));
  assert.deepEqual(plan.notes,[{s:0,d:4,p:57}]); // input is never mutated
}
for(const contour of [()=>57,t=>57+.6*Math.sin(50*t),t=>57+3*Math.max(0,1-Math.abs(t-.20)/.05)]){
  assert.equal(shortVocalCandidate(inputs({contour})).length,1);
}
assert.equal(shortVocalCandidate(inputs({notes:[{s:0,d:4,p:57,l:'字'}],contour:t=>t>=.12&&t<.25?60:57})).length,1);
assert.equal(shortVocalCandidate(inputs({notes:[{s:0,d:4,p:57,i:1}],contour:t=>t>=.12&&t<.25?60:57})).length,1);
const notes=[{s:1,d:3,p:57,cuts:[1]}];
const level=t=>Math.abs(t-.25)<.019?-28:-15;
const confidence=t=>Math.abs(t-.25)<.02?.4:.98;
assert.deepEqual(shortVocalCandidate(inputs({notes,level,confidence}),{variant:'repeat'}).map(n=>n.s),[1,2]);
assert.equal(shortVocalCandidate(inputs({notes,level}),{variant:'repeat'}).length,1);
assert.equal(shortVocalCandidate(inputs({notes:[{s:1,d:3,p:57}],level,confidence}),{variant:'repeat'}).length,1);
console.log('PASS 100–150 ms synthetic pitch plateaus, gated reattack and sustain/slide/protected controls');
