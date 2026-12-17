// Synthetic timing and harmonic checks. No recording, song name or absolute bar numbers.
import assert from 'node:assert/strict';
import {reviewArticulation} from '../js/analysis/phrasing.js';
for (const bpm of [64,88]) {
  const beats=Array.from({length:20},(_,i)=>i*60/bpm);
  const frame=k=>Math.round(100*k*15/bpm);
  const stride=110,binScale=2048/22050;
  const pitch=new Float32Array(2000);
  const values=new Float32Array(pitch.length*stride);
  const feat={onsetRate:100,pitchTrack:{pitch},vocalBand:{values,stride,binScale}};
  const run=(notes,signals)=>reviewArticulation(feat,beats,notes,new Map(signals));
  const pulses=[14,16,18].map(s=>({s,d:2,p:57}));
  pitch.fill(57,frame(17),frame(20));
  for(let i=frame(14);i<frame(20);i++) if(i<frame(16)||i>=frame(17)) values[i*stride+20]=2;
  assert.deepEqual(run(pulses,[[18,7]]).map(n=>[n.s,n.d]),[[14,2],[17,3]]);
  pitch.fill(57,frame(16),frame(17));
  assert.equal(run(pulses,[[18,7]]).length,3);
  const sync=[{s:24,d:2,p:62},{s:26,d:2,p:64},{s:28,d:2,p:64}];
  pitch.fill(74,frame(26),frame(27));pitch.fill(64,frame(27),frame(28));
  assert.equal(run(sync,[[27,9],[28,7]])[1].s,27);
  assert.equal(run(sync,[[26,10],[27,9],[28,7]])[1].s,26);
  const peak=[{s:30,d:2,p:62},{s:32,d:2,p:69},{s:34,d:2,p:62}];
  for(let i=frame(32);i<frame(33);i++) values[i*stride+Math.round(220*binScale)]=2;
  assert.equal(run(peak,[[32,12]])[1].p,69);
  for(let i=frame(32);i<frame(33);i++) values[i*stride+Math.round(660*binScale)]=3;
  assert.equal(run(peak,[[32,12]])[1].p,57);
  assert.equal(run(peak.map(n=>({...n,i:1})),[[32,12]])[1].p,69);
}
console.log('Vocal review passed');
