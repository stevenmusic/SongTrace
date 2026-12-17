// node tests/vocal-assist.mjs [22050 Hz mono float32 file] [reference CSVs: seconds, Hz, seconds]
import assert from 'node:assert/strict';
import {readFileSync as read} from 'node:fs';
import * as ort from '../vendor/ort/ort.wasm.bundle.min.mjs';
import {analyzeSignal} from '../js/analysis/analyze.js';
import {tickTime} from '../js/analysis/melody.js';
import {assistVocals} from '../js/analysis/vocal-assist.js';
import {basicPitch,loadBasicPitch} from '../js/analysis/basic-pitch.js';
const sr=22050;
const bytes=file=>read(new URL('../'+file,import.meta.url));
ort.env.wasm.wasmBinary=bytes('vendor/ort/ort-wasm-simd-threaded.wasm');
const model=await loadBasicPitch({module:ort,bytes:bytes('models/basic-pitch-icassp-2022.onnx')});
function fixture(bpm,root){
  const step=15/bpm,ref=[],x=new Float32Array(Math.ceil(160*step*sr)),mix=x.slice();
  const pattern=[0,2,4,5,7,5,4,2,0,4,7,9,7,5,2,0];
  for(let k=0,i=0;k<156;i++){
    const d=[4,2,1,1,2,2,4][i%7],p=root+pattern[i%pattern.length];
    const duration=step*d*.93,f=440*2**((p-69)/12),amp=[.1,.06,.018,.012,.08][i%5];
    ref.push({t:k*step,d:duration,p});
    for(let j=0;j<duration*sr;j++){
      const t=j/sr,a=2*Math.PI*f*t+.16*Math.sin(33*t);
      x[Math.round(k*step*sr)+j]=amp*Math.min(1,t/.02,(duration-t)/.03)*
        (Math.sin(a)+.6*Math.sin(2*a)+.45*Math.sin(3*a)+.22*Math.sin(5*a));
    }
    k+=d;
  }
  for(let i=0;i<mix.length;i++){
    const t=i/sr%(4*step);
    mix[i]=x[i]+.25*Math.exp(-35*t)*Math.sin(2*Math.PI*92*t);
  }
  return {x,mix,ref};
}
function metrics(ref,notes){
  let frames=0,correct=0;
  for(let i=0;i<Math.ceil(100*Math.max(...ref.map(r=>r.t+r.d)));i++){
    const t=i/100,r=ref.find(n=>n.t<=t&&t<n.t+n.d);
    if(!r)continue;
    frames++;
    if(notes.some(n=>n.t<=t&&t<n.t+n.d&&n.p===r.p))correct++;
  }
  const f1=tol=>{
    const list=[...ref].sort((a,b)=>a.t-b.t);
    let hits=0;
    for(const n of notes){
      const j=list.findIndex(r=>r.p===n.p&&Math.abs(r.t-n.t)<=tol);
      if(j>=0){list.splice(j,1);hits++}
    }
    return +(200*hits/(ref.length+notes.length)).toFixed(2);
  };
  return [notes.length,+(100*correct/frames).toFixed(2),f1(.05),f1(.1)];
}
async function run(x,mix){
  const {doc,track}=analyzeSignal(mix,sr,()=>{},{melody:true,keepTrack:true,vocals:x});
  assert.ok(track.fromVocals);
  const curves=await basicPitch(x,sr,model,()=>{},{curves:true});
  const original=structuredClone(doc.melody);
  const next=assistVocals(doc,track,curves,x,sr);
  assert.deepEqual(doc.melody,original);
  assert.equal(assistVocals(doc,{...track,fromVocals:false},curves,x,sr),doc.melody);
  for(const [i,n] of next.entries()){
    assert.ok(n.d>0&&Number.isInteger(n.p)&&Number.isInteger(n.s));
    if(i)assert.ok(next[i-1].s+next[i-1].d<=n.s);
  }
  for(const n of original.filter(n=>n.i||n.review))assert.ok(next.some(m=>m.s===n.s&&m.p===n.p&&m.d===n.d));
  const time=k=>tickTime(doc.beats,k);
  return [original,next].map(m=>m.filter(n=>!n.i).map(n=>({t:time(n.s),d:time(n.s+n.d)-time(n.s),p:n.p})));
}
console.log('Before / after [notes, pitch match on voiced reference %, F1 50ms %, F1 100ms %]');
try{
  if(process.argv[2]){
    const data=read(process.argv[2]);
    const x=new Float32Array(data.buffer,data.byteOffset,data.length/4);
    const result=await run(x,x);
    for(const file of process.argv.slice(3)){
      const ref=read(file,'utf8').trim().split(/\r?\n/).map(line=>{
        const [t,h,d]=line.split(',').map(Number);
        return {t,p:Math.round(69+12*Math.log2(h/440)),d};
      });
      console.log(file,result.map(ns=>metrics(ref,ns)));
    }
  }else for(const [bpm,root] of [[72,48],[96,55],[128,62]]){
    const {x,mix,ref}=fixture(bpm,root);
    console.log(bpm,(await run(x,mix)).map(ns=>metrics(ref,ns)));
  }
}finally{await model.release()}

