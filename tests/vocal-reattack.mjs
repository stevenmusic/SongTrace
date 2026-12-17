// Fixed human-annotated SSVD clips, comparing retention of detected
// solo vocal notes and same-pitch boundaries to v40. ffmpeg required; audio/labels not redistributed.
// node tests/vocal-reattack.mjs <dir> <new-result.json> [ids...]
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {computeFeatures} from '../js/analysis/dsp.js';
import {detectBeats} from '../js/analysis/beats.js';
import {analyzeFeatures,VOCAL_MUSIC} from '../js/analysis/analyze.js';
import {extractMelody, notesFromTrack, tickTime} from '../js/analysis/melody.js';
import {matchOnsets} from './lib/note-onset-score.mjs';
const [dir,out,...ids]=process.argv.slice(2);
if(!dir||!out||fs.existsSync(out))throw Error('Pass local SSVD dir and NEW output JSON');
const names=ids.length?ids:fs.readdirSync(dir).filter(x=>x.endsWith('.flac')).map(x=>x.slice(0,-5)).sort();
if(!names.length)throw Error('No clips');
const sr=22050, hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const mark=ns=>ns.map((n,i)=>({...n,repeat:!!i&&Math.abs(n.p-ns[i-1].p)<=.5&&n.t-ns[i-1].end<=.25}));
function score(ref,pred) {
 const all50=matchOnsets(ref,pred,.05), all100=matchOnsets(ref,pred,.1);
 const expected=ref.filter(n=>n.repeat), predicted=pred.filter(n=>n.repeat);
 const r50=matchOnsets(expected,predicted,.05),r100=matchOnsets(expected,predicted,.1);
 // A repeated predicted pitch with no new annotated note onset, well inside
 // an annotated same-pitch sustained note, is a definite over-split candidate.
 const falseHeld=predicted.filter(n=>ref.some(r=>Math.abs(n.p-r.p)<=.5&&n.t>r.t+.10&&n.t<r.end-.06)).length;
 return {ref:ref.length,pred:pred.length,hit50:all50.matched,hit100:all100.matched,
   repeatRef:expected.length,repeatPred:predicted.length,repeatHit50:r50.matched,repeatHit100:r100.matched,
   heldFalse:falseHeld};
}
const totals={},tracks=[];
const settings = [{name:'v40',enabled:false},{name:'candidate',enabled:true}];
for(const id of names){
 const file=path.join(dir,id+'.flac'),lab=path.join(dir,id+'.txt');
 const ref=mark(fs.readFileSync(lab,'utf8').trim().split(/\r?\n/).map(line=>{const [t,end,p]=line.trim().split(/\s+/).map(Number);return{t,end,p};}).sort((a,b)=>a.t-b.t));
 const ff=spawnSync('ffmpeg',['-v','error','-i',file,'-ac','1','-ar',String(sr),'-f','f32le','pipe:1'],{maxBuffer:100*1024*1024});
 if(ff.status!==0)throw Error(String(ff.stderr));
 const signal=new Float32Array(ff.stdout.buffer.slice(ff.stdout.byteOffset,ff.stdout.byteOffset+ff.stdout.byteLength));
 const feat=computeFeatures(signal,sr,()=>{},{melody:true,vocals:signal});
 const {times}=detectBeats(feat);
 const time=(notes,beats)=>mark(notes.filter(n=>!n.i).map(n=>({t:tickTime(beats,n.s),p:n.p+feat.tuning,end:tickTime(beats,n.s+n.d)})).sort((a,b)=>a.t-b.t));
 const track={id,audioSHA256:hash(file),labelSHA256:hash(lab),scores:{}};
 for(const {name,enabled} of settings){
  VOCAL_MUSIC.preserveSolo=enabled;
  const seg=notesFromTrack(feat.pitchTrack,feat.onsetRate,times,feat.tuning,feat);
  const ext=extractMelody(feat,times),{doc}=analyzeFeatures(feat,()=>{},{melody:true});
  const stages={grid:time(seg,times),extract:time(ext,times),final:time(doc.melody,doc.beats)};
  const t=totals[name]??={};
  track.scores[name]={};
  for(const [phase,notes] of Object.entries(stages)){
   const s=score(ref,notes);track.scores[name][phase]=s;
   const cum=t[phase]??={};for(const [k,v] of Object.entries(s))cum[k]=(cum[k]||0)+v;
  }
 }
 tracks.push(track);
 console.log(id,'repeat refs',ref.filter(n=>n.repeat).length,settings.map(s=>[s.name,track.scores[s.name].final.repeatHit50,track.scores[s.name].final.heldFalse]));
}
for(const [name,stages] of Object.entries(totals)){
 for(const [phase,s] of Object.entries(stages)){
  s.f1=2*s.hit50/(s.ref+s.pred);
  s.repeatF1=2*s.repeatHit50/Math.max(1,s.repeatRef+s.repeatPred);
  console.log(name,phase,JSON.stringify(s));
 }
}
fs.writeFileSync(out,JSON.stringify({dataset:'SSVD-v2.0',settings,totals,tracks},null,2),{flag:'wx'});
