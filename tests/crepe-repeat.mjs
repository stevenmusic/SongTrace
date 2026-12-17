import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import * as ort from '../vendor/ort/ort.wasm.bundle.min.mjs';
import {crepeTrack} from '../js/analysis/crepe.js';
import {reviewFundamental,compactContour} from '../js/analysis/fundamental.js';
import {reviewRepeats} from '../js/analysis/repeated-melody.js';

const read=f=>readFileSync(new URL('../'+f,import.meta.url));
const bytes=read('models/crepe-tiny.onnx');
assert.equal(createHash('sha256').update(bytes).digest('hex'),'91fc2a0fd10f965dbf7775995daf50e99273caedd7efd00001f23be649da1bc3');
ort.env.wasm.wasmBinary=read('vendor/ort/ort-wasm-simd-threaded.wasm');
const sr=22050, pitches=[45,57,69,0];
const signal=Float32Array.from({length:sr*4},(_,i)=>{
  const p=pitches[Math.floor(i/sr)];
  if(!p)return 0;
  const phase=2*Math.PI*440*2**((p-69)/12)*i/sr;
  return .12*Math.sin(phase)+.05*Math.sin(2*phase);
});
const f0=await crepeTrack(signal,sr,()=>{},{module:ort,bytes});
for(const [i,p] of pitches.entries()){
  const k=Math.round((i+.5)*f0.rate);
  assert.ok(Math.abs(f0.pitch[k]-p)<.35);
}
assert.equal(compactContour(f0).data.length,f0.pitch.length);
const notes=[{p:57,s:0,d:4},{p:60,s:4,d:4,i:1},{p:67,s:8,d:4,review:'weak-tail'}];
const corrected=reviewFundamental({melody:notes,beats:[0,1,2,3,4]},f0);
assert.deepEqual(corrected.map(n=>n.p),[45,60,67]);
assert.equal(notes[0].p,57);
const sections=[{id:'a',label:'Chorus',startBar:0,endBar:4,group:'A'},
  {id:'b',label:'Outro',startBar:4,endBar:8,group:'B'}];
const bars=Array.from({length:8},(_,i)=>4*i);
const phrase=[60,62,67,64,65,60,67,62,60,62,67,64,65,60,67,62];
const notesOf=(ps,start)=>ps.map((p,i)=>({s:start+4*i,d:3,p}));
const test=(p,q,delta=0)=>reviewRepeats(sections,bars,32,[...notesOf(p,0),...notesOf(q,64+delta)])[1];
for(const shift of [-5,0,1,7,12]){
  const s=test(phrase,phrase.map(p=>p+shift),1);
  assert.equal(s.label,'Chorus');assert.equal(s.repeatShift,shift);assert.equal(s.group,'B');
}
assert.equal(test(phrase,phrase.slice().reverse()).label,'Outro');
assert.equal(test(phrase,phrase.slice(0,5)).label,'Outro');
assert.equal(test(phrase.map(()=>60),phrase.map(()=>61)).label,'Outro');
assert.equal(sections[1].label,'Outro');
console.log('CREPE model, silence, octave, protected events and repeated melody checks passed');

