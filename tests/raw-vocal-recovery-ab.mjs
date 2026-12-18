// Private inputs: matched raw DSP and neural caches, plus exact full-worker
// traces. No guessed ground truth for mixed recordings.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {tickTime} from '../js/analysis/melody.js';
import {compactContour} from '../js/analysis/fundamental.js';
import {attachVocalReleases,applyPerformedVocalTiming} from '../js/analysis/performance-timing.js';
import {recoverRawVocals,spliceRecovered} from './lib/raw-vocal-recovery.mjs';
import {matchOnsets,boundaryStats} from './lib/note-onset-score.mjs';

const [out,stageDir,neuralDir,...full]=process.argv.slice(2);
if(!out||!stageDir||!neuralDir||full.length!==4||fs.existsSync(out))throw Error(
  'Usage: node tests/raw-vocal-recovery-ab.mjs NEW_PRIVATE.json STAGE_DIR NEURAL_DIR RECORDING_A TRACE_A RECORDING_B TRACE_B');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const modes={base:null,raw:{requireF0:false},corroborated:{requireF0:true}};
const total=rows=>Object.fromEntries(Object.keys(rows[0]).map(k=>[k,rows.reduce((s,r)=>s+r[k],0)]));
const score=(ref,pred,added)=>{
  const onset=matchOnsets(ref,pred), boundaries=matchOnsets(ref,pred,.05,.5,
    (r,p)=>Math.abs(r.end-p.end)<=Math.max(.05,.2*(r.end-r.t))+1e-8);
  const short=r=>r.end-r.t<=.15+1e-8;
  const correctAdded=new Set(onset.pairs.filter(m=>m.pred.kind).map(m=>m.pred));
  const b=boundaryStats(ref,pred);
  return {ref:ref.length,pred:pred.length,onsets:onset.matched,both:boundaries.matched,
    repeatRef:b.repeatRef,repeatMatched:b.repeatHit50,heldFalse:b.heldFalse,
    shortRef:ref.filter(short).length,shortBoth:boundaries.pairs.filter(x=>short(x.ref)).length,
    added:added.length,addedMatched:correctAdded.size};
};
const notesInSeconds=(notes,beats)=>applyPerformedVocalTiming(notes.map(({s,d,p})=>({s,d,p})),notes,beats)
  .flatMap((n,i)=>notes[i].i?[]:[{t:tickTime(beats,n.s),end:tickTime(beats,n.s+n.d),p:n.p}]);
const seen=new Set();
const summarize=tracks=>Object.fromEntries(Object.keys(modes).map(mode=>{
  const r=total(tracks.map(x=>x[mode]));
  return [mode,{...r,onsetF1:2*r.onsets/(r.ref+r.pred),boundaryF1:2*r.both/(r.ref+r.pred)}];
}));
const compare=tracks=>Object.fromEntries(['raw','corroborated'].map(mode=>[mode,Object.fromEntries(
  ['onsets','both'].map(k=>[k,{better:tracks.filter(t=>t[mode][k]>t.base[k]).length,
    worse:tracks.filter(t=>t[mode][k]<t.base[k]).length}]))]));
const groups=['new','old'].map(group=>{
  const stage=read(path.join(stageDir,'ssvd-'+group+'.json'));assert.equal(stage.dataset,'SSVD-v2.0');
  const tracks=stage.tracks.map(track=>{
    const cache=read(path.join(neuralDir,'neural-'+group,track.id+'.json'));
    assert.equal(cache.id,track.id);assert.match(track.audioSHA256,/^[a-f0-9]{64}$/);
    assert.match(track.labelSHA256,/^[a-f0-9]{64}$/);assert.ok(!seen.has(track.audioSHA256),'Duplicate clip');
    assert.equal(cache.audioSHA256,track.audioSHA256);assert.equal(cache.labelsSHA256,track.labelSHA256);
    seen.add(track.audioSHA256);
    assert.ok(track.predictions.raw.length);
    const contour=compactContour(cache.f0);
    const base=notesInSeconds(attachVocalReleases(cache.notes,cache.beats,contour),cache.beats);
    return {id:track.id,...Object.fromEntries(Object.entries(modes).map(([mode,opts])=>{
      const added=opts?recoverRawVocals(base,track.predictions.raw,contour,opts):[];
      return [mode,score(cache.reference,opts?spliceRecovered(base,added):base,added)];
    }))};
  });
  return {group,tracks,totals:summarize(tracks)};
});
const mixes=[];
for(let i=0;i<full.length;i+=2){
  const [recording,trace]=full.slice(i,i+2), {sourceSHA256,doc,melodyAudit}=read(trace);
  assert.equal(createHash('sha256').update(fs.readFileSync(recording)).digest('hex'),sourceSHA256);
  assert.ok(melodyAudit.fromVocals&&melodyAudit.raw.length&&doc.vocalContour?.data&&doc.crepe==='tiny');
  assert.ok(!seen.has(sourceSHA256),'Duplicate mix');seen.add(sourceSHA256);
  const base=notesInSeconds(doc.melody,doc.beats);
  mixes.push({source:path.basename(recording),notes:base.length,estimates:true,...Object.fromEntries(
    Object.entries(modes).filter(([,opts])=>opts).map(([mode,opts])=>{
      const added=recoverRawVocals(base,melodyAudit.raw,doc.vocalContour,opts);
      const byBar=new Map();
      for(const n of added){
        const bar=doc.bars.findLastIndex(b=>tickTime(doc.beats,b*4)<=n.t)+1;
        const count=byBar.get(bar)??{short:0,repeat:0};count[n.kind]++;byBar.set(bar,count);
      }
      return [mode,{added:added.length,byBar:[...byBar].map(([bar,counts])=>({bar,...counts}))}];
    }))});
}
const tracks=groups.flatMap(g=>g.tracks), stats=summarize(tracks);
const changes=compare(tracks);
fs.writeFileSync(out,JSON.stringify({changes,scope:'Offline candidate. Mixed recordings have no human timing labels.',groups,stats,mixes},null,2)+'\n',{flag:'wx',mode:0o600});
console.log(JSON.stringify({stats,changes,groups:groups.map(({group,totals})=>({group,totals})),
  mixes:mixes.map(m=>({source:m.source,...Object.fromEntries(['raw','corroborated'].map(k=>[k,
    {added:m[k].added,bars:m[k].byBar.length}]))}))},null,2));
