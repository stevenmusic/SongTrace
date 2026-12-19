import assert from 'node:assert/strict';
import {splitVocalTransients,transientFeatures} from './lib/vocal-transients.mjs';

const sr=22050, rate=31.25;
const synth=({gap=false,burst=false,vibrato=false,scale=1}={})=>Float32Array.from({length:sr*2},(_,i)=>{
  const t=i/sr, phase=2*Math.PI*261.63*t;
  const vocal=(gap&&t>=.73&&t<.8?.08:1)*(vibrato?1+.15*Math.sin(39*t):1)*.22*Math.sin(phase+(vibrato?.3*Math.sin(39*t):0));
  const consonant=burst&&t>=.745&&t<.791?.04*Math.sin(2*Math.PI*5200*t):0;
  return scale*(vocal+consonant);
});
const contour={rate,data:String.fromCharCode(256+600).repeat(63)}, note={t:.2,end:1.2,p:60};
const baseline=[note];
const run=(fixture,opts)=>splitVocalTransients(baseline,transientFeatures(synth(fixture),sr),contour,opts);
const got=run({gap:true,burst:true});
assert.equal(got.length,2);
assert.ok(Math.abs(got[1].t-.8)<=.03);
assert.equal(got[0].end,got[1].t);
assert.equal(got[1].end,note.end);
assert.equal(note.end,1.2);
assert.equal(run({gap:true,burst:true,scale:.5})[1].t,got[1].t);
assert.deepEqual(run({gap:true}),baseline,'A gain dip without a bright transient must not split');
assert.equal(run({gap:true},{consonant:false}).length,2);
assert.deepEqual(run({vibrato:true}),baseline);
assert.deepEqual(run({burst:true}),baseline,'A transient without a corresponding level drop must not split');
const wrongPitch={...contour,data:String.fromCharCode(256+620).repeat(63)};
assert.deepEqual(splitVocalTransients(baseline,transientFeatures(synth({gap:true,burst:true}),sr),wrongPitch),baseline);
console.log('Vocal transients: repeated attack, level invariance, continuous vibrato and incompatible pitch checks passed.');
