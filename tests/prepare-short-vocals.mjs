// Local-only preparation: production Basic Pitch and CREPE on annotated solo
// recordings. No Spleeter step: these recordings are already isolated.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import * as wasm from '../vendor/ort/ort.wasm.bundle.min.mjs';
import {analyzeSignal} from '../js/analysis/analyze.js';
import {basicPitch,loadBasicPitch} from '../js/analysis/basic-pitch.js';
import {assistVocals} from '../js/analysis/vocal-assist.js';
import {crepeTrack} from '../js/analysis/crepe.js';
import {reviewFundamental} from '../js/analysis/fundamental.js';
import {refineBoundaries} from '../js/analysis/boundaries.js';

const [input,output,...ids]=process.argv.slice(2);
if(!input||!output||fs.existsSync(output))throw Error('Usage: *.mjs INPUT_DIR NEW_OUTPUT_DIR [ids...]');
const names=ids.length?ids:fs.readdirSync(input).filter(f=>f.endsWith('.flac')).map(f=>f.slice(0,-5)).sort();
if(!names.length||new Set(names).size!==names.length||names.some(x=>!/^\d+$/.test(x)))throw Error('Need unique SSVD numeric IDs');
const read=f=>fs.readFileSync(new URL('../'+f,import.meta.url));
const cpuModule=process.env.SONGTRACE_VOCAL_ORT_NODE;
let ort=wasm;
if(cpuModule){
  const native=createRequire(import.meta.url)(cpuModule);
  ort={env:{wasm:{}},Tensor:native.Tensor,InferenceSession:{create:bytes=>
    native.InferenceSession.create(bytes,{executionProviders:['cpu'],intraOpNumThreads:1,interOpNumThreads:1})}};
}else wasm.env.wasm.wasmBinary=read('vendor/ort/ort-wasm-simd-threaded.wasm');
const bytes=read('models/crepe-tiny.onnx');
const model=await loadBasicPitch({module:ort,bytes:read('models/basic-pitch-icassp-2022.onnx')});
const sha=data=>createHash('sha256').update(data).digest('hex');
const sr=22050;
fs.mkdirSync(output);
try {
  for(const id of names){
    const source=path.join(input,id+'.flac'), labels=fs.readFileSync(path.join(input,id+'.txt'));
    const reference=String(labels).trim().split(/\r?\n/).map(line=>{
      const [t,end,p]=line.trim().split(/\s+/).map(Number);
      if(![t,end,p].every(Number.isFinite)||t<0||end<=t)throw Error('Invalid reference: '+id);
      return {t,end,p};
    }).sort((a,b)=>a.t-b.t);
    const ff=spawnSync('ffmpeg',['-v','error','-i',source,'-ac','1','-ar',String(sr),'-f','f32le','pipe:1'],{maxBuffer:80e6});
    if(ff.status!==0||!ff.stdout.length)throw Error(String(ff.stderr));
    const signal=new Float32Array(ff.stdout.buffer.slice(ff.stdout.byteOffset,ff.stdout.byteOffset+ff.stdout.byteLength));
    const {doc,track}=analyzeSignal(signal,sr,()=>{},{melody:true,keepTrack:true,vocals:signal});
    if(!track?.fromVocals)throw Error('No vocals isolated: '+id);
    const curve=await basicPitch(signal,sr,model,()=>{},{curves:true});
    doc.melody=assistVocals(doc,track,curve,signal,sr);
    const f0=await crepeTrack(signal,sr,()=>{},{module:ort,bytes});
    doc.melody=reviewFundamental(doc,f0);
    doc.melody=refineBoundaries(doc,f0,signal,sr,track.vocalDominant);
    const {pitch,confidence,rate}=f0;
    // Retain only local evidence; never commit these cached files.
    const envelope=Array.from({length:Math.ceil(signal.length*100/sr)},(_,k)=>{
      const a=Math.round(k*sr/100),b=Math.min(signal.length,Math.round((k+1)*sr/100));
      let energy=0;
      for(let i=a;i<b;i++)energy+=signal[i]**2;
      return 10*Math.log10(energy/Math.max(1,b-a)+1e-10);
    });
    fs.writeFileSync(path.join(output,id+'.json'),JSON.stringify({
      id,reference,audioSHA256:sha(fs.readFileSync(source)),labelsSHA256:sha(labels),envelope,
      f0:{rate,pitch:Array.from(pitch),confidence:Array.from(confidence)}, beats:doc.beats, notes:doc.melody,
    }),{flag:'wx'});
    console.log(id,reference.length,doc.melody.length);
  }
} finally {await model.release();}
