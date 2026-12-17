import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { computeFeatures } from '../js/analysis/dsp.js';
import { analyzeFeatures } from '../js/analysis/analyze.js';
import { detectBeats } from '../js/analysis/beats.js';
import { VOCAL_RESTS,preserveVocalRests,notesFromTrack,tickTime } from '../js/analysis/melody.js';
import { boundaryStats,onsetStats } from './lib/note-onset-score.mjs';
// A/B actual production path on local SSVD data; audio and labels stay local.
const [dir,out]=process.argv.slice(2);
if(!dir||!out||fs.existsSync(out))throw Error('Usage: node tests/vocal-rests-ab.mjs SSVD_DIR NEW_OUTPUT.json');
const modes=[['baseline',false],['candidate',true]];
const names=fs.readdirSync(dir).filter(f=>f.endsWith('.flac')).map(f=>f.slice(0,-5)).sort(),totals={},tracks=[];
for(const id of names){
 const file=dir+'/'+id+'.flac', lab=dir+'/'+id+'.txt';
 const ref=fs.readFileSync(lab,'utf8').trim().split(/\r?\n/).map(x=>{const [t,end,p]=x.trim().split(/\s+/).map(Number);return {t,end,p};});
 const wav=spawnSync('ffmpeg',['-v','error','-i',file,'-ac','1','-ar','22050','-f','f32le','pipe:1'],{maxBuffer:1e8});
 if(wav.status!==0)throw Error(wav.stderr);
 const x=new Float32Array(wav.stdout.buffer.slice(wav.stdout.byteOffset,wav.stdout.byteOffset+wav.stdout.byteLength));
 const feat=computeFeatures(x,22050,()=>{},{melody:true,vocals:x}),{times}=detectBeats(feat);
 const time=(notes,beats)=>notes.filter(n=>!n.i).map(n=>({t:tickTime(beats,n.s),end:tickTime(beats,n.s+n.d),p:n.p+feat.tuning}));
 const results={};
 for(const [name,preserve] of modes){
  VOCAL_RESTS.preserveClearGaps=preserve;
  const grid=notesFromTrack(feat.pitchTrack,feat.onsetRate,times,feat.tuning,{...feat,preserveRests:preserveVocalRests(feat)});
  const {doc}=analyzeFeatures(feat,()=>{},{melody:true});
  for(const [stage,pred] of Object.entries({grid:time(grid,times),final:time(doc.melody,doc.beats)})){
   const st=boundaryStats(ref,pred), broad=onsetStats(ref,pred);
   const s=totals[name]??={}, a=s[stage]??={releaseMs:[]};
   for(const k of ['ref','pred','hit50','onsetOffset','repeatRef','repeatPred','repeatHit50','heldFalse'])a[k]=(a[k]||0)+st[k];
   a.hit100=(a.hit100||0)+broad.hit100; a.releaseMs.push(...st.releaseMs);
   const {startMs,releaseMs,...counts}=st;
   (results[name]??={})[stage]=counts;
  }
 }
 tracks.push({id,results});
 console.log(id,modes.map(([n])=>results[n].final.onsetOffset).join('/'));
}
for(const [mode,stages] of Object.entries(totals))for(const [stage,a] of Object.entries(stages)){
 const v=a.releaseMs.sort((x,y)=>x-y);a.mae=v.reduce((s,x)=>s+Math.abs(x),0)/v.length;a.median=v[Math.floor((v.length-1)*.5)];
 a.bothF1=2*a.onsetOffset/(a.ref+a.pred);a.onsetF1=2*a.hit50/(a.ref+a.pred);delete a.releaseMs;
 console.log(mode,stage,JSON.stringify(a));
}
fs.writeFileSync(out,JSON.stringify({totals,tracks},null,2),{flag:'wx'});
