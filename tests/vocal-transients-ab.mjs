// Offline matched comparison, no model-label inference from unlabelled songs.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {compactContour} from '../js/analysis/fundamental.js';
import {tickTime} from '../js/analysis/melody.js';
import {attachVocalReleases,applyPerformedVocalTiming} from '../js/analysis/performance-timing.js';
import {matchOnsets,boundaryStats} from './lib/note-onset-score.mjs';
import {proposeVocalStarts,insertUnmatchedStarts} from './lib/independent-vocal-starts.mjs';
import {repeatSplitWindow,splitVocalTransients} from './lib/vocal-transients.mjs';

const independent=process.argv.includes('--independent');
const [out,features,neural,...mixTraces]=process.argv.slice(2).filter(x=>x!=='--independent');
if(!out||!features||!neural||mixTraces.length!==2||fs.existsSync(out))throw Error(
  'Usage: node tests/vocal-transients-ab.mjs NEW_PRIVATE.json FEATURES_DIR NEURAL_DIR TWO_MIX_TRACES... [--independent]');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const modes=independent?['base','energy','energy-and-pitch']:['base','amplitude','consonant'];
function seconds(notes,beats){
  return applyPerformedVocalTiming(notes.map(({s,d,p})=>({s,d,p})),notes,beats)
    .flatMap((n,i)=>notes[i].i?[]:[{p:n.p,t:tickTime(beats,n.s),end:tickTime(beats,n.s+n.d)}]);
}
function predictions(base,f,contour){
  return modes.map(mode=>[mode,mode==='base'?base:independent
    ? insertUnmatchedStarts(base,proposeVocalStarts(f,contour,{pitchEdges:mode==='energy-and-pitch'}))
    : splitVocalTransients(base,f,contour,{consonant:mode==='consonant'})]);
}
function score(ref,pred){
  const onset=matchOnsets(ref,pred);
  const joint=matchOnsets(ref,pred,.05,.5,(r,p)=>Math.abs(r.end-p.end)<=Math.max(.05,.2*(r.end-r.t))+1e-9);
  const b=boundaryStats(ref,pred),isShort=n=>n.end-n.t<=.15+1e-8;
  return {ref:ref.length,pred:pred.length,onset:onset.matched,joint:joint.matched,repeatRef:b.repeatRef,
    repeatHit:b.repeatHit50,heldFalse:b.heldFalse,shortRef:ref.filter(isShort).length,
    shortHit:joint.pairs.filter(({ref})=>isShort(ref)).length,
    added:pred.filter(n=>n.inserted).length,addedHit:onset.pairs.filter(({pred})=>pred.inserted).length,
    ...(independent?{addedInGap:pred.filter(n=>n.insertedInto==='gap').length,
      addedInGapHit:onset.pairs.filter(({pred})=>pred.insertedInto==='gap').length}:{})};
}
// Oracle coverage only: never feeds labels into the detector. If a missed
// onset has no compatible parent in its tolerance window, a split cannot fix it.
function repeatCoverage(reference,base){
  const ref=reference.slice().sort((a,b)=>a.t-b.t);
  const hit=new Set(matchOnsets(ref,base).pairs.map(m=>m.ref));
  const counts={alreadyOnsetMatched:0,eligibleParent:0,noEligibleParent:0};
  for(const [i,r] of ref.entries()){
    const prev=ref[i-1];
    if(!prev||Math.abs(prev.p-r.p)>.5||r.t-prev.end>.25)continue;
    if(hit.has(r)){counts.alreadyOnsetMatched++;continue;}
    const eligible=base.some(n=>{
      if(n.end-n.t<.18||Math.abs(n.p-r.p)>.5)return false;
      const [lo,hi]=repeatSplitWindow(n);
      return Math.ceil((Math.max(lo,r.t-.05)-1e-9)*100)<=Math.floor((Math.min(hi,r.t+.05)+1e-9)*100);
    });
    counts[eligible?'eligibleParent':'noEligibleParent']++;
  }
  return counts;
}
const seen=new Set();
const key=(f,hash,kind)=>{
  assert.match(hash,/^[a-f0-9]{64}$/);
  assert.equal(f.sourceSHA256,hash);assert.equal(f.sourceKind,kind);
  assert.ok(!seen.has(hash),'Duplicate audio');seen.add(hash);
};
const groups=['new','old'].map(group=>{
  const dir=path.join(neural,'neural-'+group);
  const rows=fs.readdirSync(dir).filter(id=>/^\d+\.json$/.test(id)).sort().map(id=>{
    const d=read(path.join(dir,id)),f=read(path.join(features,id));key(f,d.audioSHA256,'isolated-vocal');
    const c=compactContour(d.f0), base=seconds(attachVocalReleases(d.notes,d.beats,c),d.beats);
    return {id:d.id,repeatCoverage:repeatCoverage(d.reference,base),...Object.fromEntries(predictions(base,f.features,c).map(([m,p])=>[m,score(d.reference,p)]))};
  });
  assert.ok(rows.length);
  return {group,rows};
});
const mixes=mixTraces.map((trace,i)=>{
  const f=read(path.join(features,['sunny-day','blue-and-white-porcelain'][i]+'.json'));
  const {sourceSHA256,doc}=read(trace);key(f,sourceSHA256,'spleeter-vocals');
  assert.ok(doc.crepe==='tiny'&&doc.melodySource==='vocals'&&doc.vocalContour?.data);
  const base=seconds(doc.melody,doc.beats);
  return {song:['晴天','青花瓷'][i],modes:Object.fromEntries(predictions(base,f.features,doc.vocalContour).map(([m,p])=>{
    const bars=new Map();
    for(const n of p.filter(n=>n.inserted)){
      const k=doc.bars.findLastIndex(b=>tickTime(doc.beats,b*4)<=n.t)+1;
      bars.set(k,(bars.get(k)??0)+1);
    }
    return [m,{inserted:p.length-base.length,bars:[...bars]}];
  }))};
});
const summarize=rows=>Object.fromEntries(modes.map(m=>{
  const s=Object.fromEntries(Object.keys(rows[0].base).map(k=>[k,rows.reduce((a,n)=>a+n[m][k],0)]));
  const differences=Object.fromEntries(['onset','joint','repeatHit','heldFalse'].map(k=>[k,{
    gains:rows.filter(n=>n[m][k]>n.base[k]).length,losses:rows.filter(n=>n[m][k]<n.base[k]).length}]));
  return [m,{...s,onsetF1:2*s.onset/(s.ref+s.pred),jointF1:2*s.joint/(s.ref+s.pred),differences}];
}));
const reports=groups.map(g=>({...g,totals:summarize(g.rows)}));
const all=groups.flatMap(g=>g.rows);
const coverage=Object.fromEntries(Object.keys(all[0].repeatCoverage).map(k=>[k,all.reduce((s,t)=>s+t.repeatCoverage[k],0)]));
const result={experiment:independent?'independent-starts':'within-note-splits',coverage,scope:'Previously used SSVD solo clips; original mixed recordings have no human timing labels.',
  totals:summarize(all),reports,mixes};
fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});
console.log(JSON.stringify({...result,reports:reports.map(({rows,...g})=>g)},null,2));
