// SSVD v2 note labels (independent human annotation). Audio/labels stay local.
// node tests/vocal-onsets.mjs <data dir> <new JSON output> [track ids...]
// Requires ffmpeg. No network or files are uploaded by this script.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { computeFeatures } from '../js/analysis/dsp.js';
import { detectBeats } from '../js/analysis/beats.js';
import { analyzeFeatures } from '../js/analysis/analyze.js';
import { notesFromTrack, extractMelody, tickTime, timeToTick, preserveVocalRests } from '../js/analysis/melody.js';
import { onsetStats, boundaryStats } from './lib/note-onset-score.mjs';
import { probeGridStarts } from './lib/vocal-grid-probe.mjs';

const [dir,out,...args]=process.argv.slice(2);
const compareGrid=args.includes('--grid-probe'),ids=args.filter(x=>x!=='--grid-probe');
if(!dir||!out)throw Error('Usage: node tests/vocal-onsets.mjs DIR NEW_OUTPUT.json [ids...]');
if(fs.existsSync(out))throw Error('Will not overwrite a baseline. Choose a new output filename.');
const names=ids.length?ids:fs.readdirSync(dir).filter(f=>f.endsWith('.flac')).map(f=>f.slice(0,-5)).sort();
if(!names.length)throw Error('No input tracks');
const sr=22050;
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const stages={}, boundaries={}, tracks=[];
for(const id of names){
  const file=path.join(dir,id+'.flac'), label=path.join(dir,id+'.txt');
  const reference=fs.readFileSync(label,'utf8').trim().split(/\r?\n/).map((line,i)=>{
    const [t,end,p]=line.trim().split(/\s+/).map(Number);
    if(!Number.isFinite(t)||!Number.isFinite(end)||!Number.isFinite(p)||end<=t)throw Error('Bad label '+id+':'+(i+1));
    return {t,end,p};
  }).sort((a,b)=>a.t-b.t);
  reference.forEach((n,i)=>{const prev=reference[i-1];n.repeat=!!prev&&Math.abs(n.p-prev.p)<=.5&&n.t-prev.end<=.25;});
  const ff=spawnSync('ffmpeg',['-v','error','-i',file,'-ac','1','-ar',String(sr),'-f','f32le','pipe:1'],{maxBuffer:100*1024*1024});
  if(ff.status!==0)throw Error(String(ff.stderr));
  const signal=new Float32Array(ff.stdout.buffer.slice(ff.stdout.byteOffset,ff.stdout.byteOffset+ff.stdout.byteLength));
  // A cappella is already an isolated vocal, so use the same separate-vocal path.
  const feat=computeFeatures(signal,sr,()=>{},{melody:true,vocals:signal});
  const {times}=detectBeats(feat);
  const raw=[], gridRaw=[];
  const seg=notesFromTrack(feat.pitchTrack,feat.onsetRate,times,feat.tuning,{syllables:feat.syllables,syllableDip:feat.syllableDip,onsetAudit:raw,gridAudit:gridRaw,preserveRests:preserveVocalRests(feat)});
  const time=(notes,beats)=>notes.filter(n=>!n.i).map(n=>({t:tickTime(beats,n.s),p:n.p+feat.tuning,end:tickTime(beats,n.s+n.d)}));
  const extracted=extractMelody(feat,times), {doc}=analyzeFeatures(feat,()=>{},{melody:true});
  const predictions={frame:raw.map(n=>({...n,t:n.frameT,p:n.p+feat.tuning})),raw:raw.map(n=>({...n,p:n.p+feat.tuning})),gridRaw:time(gridRaw,times),grid:time(seg,times),extract:time(extracted,times),final:time(doc.melody,doc.beats)};
  // Quantize independent labels to measure timing due to the grid only;
  // simultaneous rounded results remain separate here by design.
  predictions.nearestGrid=reference.map(n=>{
    const s=Math.round(timeToTick(times,n.t));
    return {...n,t:tickTime(times,s),end:tickTime(times,Math.max(s+1,Math.round(timeToTick(times,n.end))))};
  });
  const scores={}, edges={};
  for(const [stage,pred] of Object.entries(predictions)){
    const s=onsetStats(reference,pred);scores[stage]=s;
    const a=stages[stage]??={ref:0,pred:0,hit50:0,hit100:0,hit200:0,repeatRef:0,repeatHit50:0,repeatHit200:0,offsets:[]};
    for(const k of ['ref','pred','hit50','hit100','hit200','repeatRef','repeatHit50','repeatHit200'])a[k]+=s[k];
    a.offsets.push(...s.offsets);
    const b=edges[stage]=boundaryStats(reference,pred);
    const g=boundaries[stage]??={startMs:[],releaseMs:[]};
    for(const k of ['ref','pred','hit50','onsetOffset','repeatRef','repeatPred','repeatHit50','heldFalse'])g[k]=(g[k]||0)+b[k];
    g.startMs.push(...b.startMs);g.releaseMs.push(...b.releaseMs);
  }
  let gridProbe;
  if(compareGrid){
    const {straight,candidate,selectedBeats,changed}=probeGridStarts(predictions.raw,times);
    gridProbe={straight:onsetStats(reference,straight),candidate:onsetStats(reference,candidate),selectedBeats,changed};
  }
  tracks.push({id,audioSHA256:hash(file),labelSHA256:hash(label),reference,predictions,scores,boundaries:edges,...(gridProbe?{gridProbe}:{})});
  console.log(id,'ref',reference.length,'final50',scores.final.hit50,'final200',scores.final.hit200);
}
const quantile=(a,q)=>a.slice().sort((x,y)=>x-y)[Math.floor((a.length-1)*q)]??null;
for(const [stage,a] of Object.entries(stages)){
  a.f1=2*a.hit50/(a.ref+a.pred);
  a.medianMs=quantile(a.offsets,.5);a.meanAbsMs=a.offsets.reduce((s,x)=>s+Math.abs(x),0)/Math.max(1,a.offsets.length);
  console.log(stage,JSON.stringify({...a,offsets:undefined}));
}
for(const [stage,g] of Object.entries(boundaries)){
  g.onsetOffsetF1=2*g.onsetOffset/Math.max(1,g.ref+g.pred);
  g.releaseMedianMs=quantile(g.releaseMs,.5);
  g.releaseMAEMs=g.releaseMs.length?g.releaseMs.reduce((sum,x)=>sum+Math.abs(x),0)/g.releaseMs.length:null;
  console.log('boundaries',stage,JSON.stringify({...g,startMs:undefined,releaseMs:undefined}));
}
fs.writeFileSync(out,JSON.stringify({dataset:'SSVD-v2.0',sr,stages,boundaries,tracks},null,2),{flag:'wx'});
