// Export raw events from the actual SongTrace engines for research comparisons.
// node tests/benchmark-events.mjs transkun|basic-pitch|drum-dsp audio.wav events.json
// Transkun: set SONGTRACE_TK_ASSETS; optionally SONGTRACE_TK_NATIVE points at onnxruntime-node.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import * as wasm from '../vendor/ort/ort.wasm.bundle.min.mjs';
import { detectInstrument } from '../js/analysis/instruments.js';
import { basicPitch, PIANO_EXPERIMENTAL, loadBasicPitch, shortenMatchedPianoTails } from '../js/analysis/basic-pitch.js';
import { TK_SR, loadTranskun, transkun } from '../js/analysis/transkun.js';

const [method, input, output] = process.argv.slice(2);
assert(input && output && ['transkun','basic-pitch','drum-dsp'].includes(method),
  'Usage: node tests/benchmark-events.mjs transkun|basic-pitch|drum-dsp audio.wav events.json');
const native = Boolean(process.env.SONGTRACE_TK_NATIVE);
const sr = method === 'transkun' ? TK_SR : 22050;
const pcm = execFileSync('ffmpeg',['-v','error','-i',input,'-vn','-ac','1','-ar',String(sr),'-f','f32le','-'],
  {maxBuffer:128*1024*1024});
const data = new Float32Array(Uint8Array.from(pcm).buffer);
const local = url => readFile(new URL(url,import.meta.url));
let r;
if(method==='drum-dsp')r=detectInstrument(data,sr,'drums');
else {
  if(!native || method!=='transkun')wasm.env.wasm.wasmBinary = await local('../vendor/ort/ort-wasm-simd-threaded.wasm');
  if(method==='basic-pitch'){
    const bp=await loadBasicPitch({module:wasm,bytes:await local('../models/basic-pitch-icassp-2022.onnx')});
    try{ r=shortenMatchedPianoTails(await basicPitch(data,sr,bp,()=>{},PIANO_EXPERIMENTAL),detectInstrument(data,sr,'piano')); }
    finally{await bp.release();}
  }else{
    const folder=process.env.SONGTRACE_TK_ASSETS;
    assert(folder,'Set SONGTRACE_TK_ASSETS to the pinned Transkun assets directory');
    const module=native?createRequire(import.meta.url)(process.env.SONGTRACE_TK_NATIVE):wasm;
    const model=await loadTranskun({module,native,files:async f=>Uint8Array.from(await readFile(join(folder,f))).buffer});
    try{r=await transkun(data,sr,model);}
    finally{await model.release();}
  }
}
await writeFile(output,JSON.stringify(r)+'\n');
console.log(method,input,r.length);
