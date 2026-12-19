// Private inputs/outputs only. Use the production separator and its exact
// decoding path for mixes; do not substitute the original mix's envelope.
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import * as ort from '../vendor/ort/ort.wasm.bundle.min.mjs';
import {separateVocals, SEP} from '../js/analysis/separate.js';
import {resample, ANALYSIS_SR} from '../js/analysis/resample.js';
import {transientFeatures} from './lib/vocal-transients.mjs';

const [source,out,flag]=process.argv.slice(2);
if(!source||!out||fs.existsSync(out)||(flag!==undefined&&flag!=='--mix'))throw Error(
  'Usage: node tests/prepare-vocal-transients.mjs AUDIO NEW_PRIVATE.json [--mix]');
const mix=flag==='--mix', rate=mix?SEP.sr:ANALYSIS_SR;
const dec=spawnSync('ffmpeg',['-v','error','-i',source,'-map','0:a:0','-ar',String(rate),'-ac',mix?'2':'1','-f','f32le','pipe:1'],{maxBuffer:256*1024*1024});
if(dec.error||dec.status!==0||!dec.stdout.length)throw Error(String(dec.error??dec.stderr));
const samples=new Float32Array(dec.stdout.buffer,dec.stdout.byteOffset,dec.stdout.byteLength/4);
let signal=samples;
if(mix){
  const left=new Float32Array(samples.length/2),right=left.slice();
  for(let i=0;i<left.length;i++){left[i]=samples[2*i];right[i]=samples[2*i+1];}
  const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url));
  ort.env.wasm.wasmBinary=read('vendor/ort/ort-wasm-simd-threaded.wasm');
  ort.env.wasm.numThreads=1;
  const model=await ort.InferenceSession.create(read('models/spleeter-vocals.onnx'),{executionProviders:['wasm']});
  try {
    const voice=await separateVocals([left,right],async x=>(await model.run({x:new ort.Tensor('float32',x,[2,1,SEP.split,SEP.bins])})).y.data);
    signal=resample(voice,SEP.sr,ANALYSIS_SR);
  } finally {await model.release();}
}
const sourceSHA256=createHash('sha256').update(fs.readFileSync(source)).digest('hex');
fs.writeFileSync(out,JSON.stringify({sourceSHA256,sourceKind:mix?'spleeter-vocals':'isolated-vocal',
  features:transientFeatures(signal,ANALYSIS_SR)}),{flag:'wx',mode:0o600});
