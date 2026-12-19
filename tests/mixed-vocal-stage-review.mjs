// Offline: compare a human-reviewed excerpt against a fixed exact-source trace.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {tickTime} from '../js/analysis/melody.js';
import {matchOnsets} from './lib/note-onset-score.mjs';

const stages=['raw','grid','finished','extracted','recovered','dsp','basicPitch','fundamental','boundaries','score'];
const validTime=(x)=>Number.isFinite(x)&&x>=0;
export function reviewMixedVocalStages(trace,reference,sourceSHA256){
  const {annotationKind,annotatedBy,measures,notes,audioSHA256}=reference??{};
  if(!/^[a-f0-9]{64}$/.test(sourceSHA256)||trace.sourceSHA256!==sourceSHA256||audioSHA256!==sourceSHA256)
    throw Error('Exact source audio SHA-256 mismatch');
  if(annotationKind!=='human-listening'||typeof annotatedBy!=='string'||!annotatedBy.trim()||
     !Array.isArray(measures)||!measures.length||!Array.isArray(notes)||!notes.length)
    throw Error('Human listening labels and reviewed measure boundaries required');
  const ids=new Set();
  for(const [i,m] of measures.entries()){
    if(!validTime(m.start)||!validTime(m.end)||m.end<=m.start||!Number.isInteger(m.number)||ids.has(m.number)||
      (i&&(m.start!==measures[i-1].end||m.number!==measures[i-1].number+1)))throw Error('Noncontiguous or invalid measures');
    ids.add(m.number);
  }
  const barOf=n=>measures.find(m=>n.t>=m.start&&n.t<m.end);
  const ordered=notes.slice().sort((a,b)=>a.t-b.t);
  for(const [i,n] of ordered.entries()){
    if(!validTime(n.t)||!validTime(n.end)||n.end<=n.t||!Number.isFinite(n.p)||n.p<0||n.p>127||
      !barOf(n)||(i&&ordered[i-1].t>=n.t)||(n.repeat&&(!i||Math.abs(ordered[i-1].p-n.p)>.5)))
      throw Error('Invalid note time, pitch, or repeat marker');
  }
  const {melodyAudit:a,doc}=trace;
  if(trace.stage!=='analysis-worker'||doc?.melodySource!=='vocals'||doc?.vocalAssist!=='basic-pitch'||doc?.crepe!=='tiny'||
     !a?.fromVocals||!stages.slice(0,-1).every(k=>Array.isArray(a[k]))||!Array.isArray(doc?.melody))
    throw Error('Complete Worker trace required');
  const onGrid=ns=>ns.filter(n=>!n.i).map(n=>({p:n.p,t:tickTime(doc.beats,n.s),end:tickTime(doc.beats,n.s+n.d)}));
  const allPred={raw:a.raw,...Object.fromEntries(stages.slice(1,-1).map(k=>[k,onGrid(a[k])])),score:onGrid(doc.melody)};
  const stageMatches={};
  for(const k of stages){
    // Include 50 ms of context for cross-boundary matches. Count unmatched
    // predictions only inside the manually reviewed range.
    const predictions=allPred[k].filter(n=>n.t>=measures[0].start-.05&&n.t<measures.at(-1).end+.05);
    const m=matchOnsets(ordered,predictions);
    const onset=new Map(m.pairs.map(({ref,pred})=>[ref,pred]));
    const matched=new Set(onset.values());
    stageMatches[k]={onset,extra:predictions.filter(p=>!matched.has(p)&&barOf(p))};
  }
  return {sourceSHA256,annotationKind,annotatedBy,version:trace.commit,stages,bars:measures.map(bar=>{
    const refs=ordered.filter(n=>barOf(n)===bar);
    const audit=refs.map(n=>{
      const matched=stages.filter(k=>stageMatches[k].onset.has(n));
      const firstLost=matched.length?stages.find((k,i)=>i>stages.indexOf(matched[0])&&!matched.includes(k))??null:null;
      return {t:n.t,p:n.p,repeat:n.repeat===true,short:n.end-n.t<=.15+1e-9,matched,firstLost,
        missingInRaw:!matched.includes('raw'),missingInScore:!matched.includes('score')};
    });
    const metrics=Object.fromEntries(stages.map(k=>{
      const {onset,extra}=stageMatches[k];
      const hits=refs.filter(n=>onset.has(n));
      return [k,{hits:hits.length,extra:extra.filter(n=>barOf(n)===bar).length,
        joint:hits.filter(n=>Math.abs(onset.get(n).end-n.end)<=Math.max(.05,.2*(n.end-n.t))+1e-9).length}];
    }));
    return {number:bar.number,start:bar.start,end:bar.end,reference:refs.length,metrics,audit};
  })};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const [audio,trace,labels,song,out]=process.argv.slice(2);
  if(!out)throw Error('Usage: node tests/mixed-vocal-stage-review.mjs AUDIO WORKER.json HUMAN_LABELS.json SONG NEW_REPORT.json');
  const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
  const label=read(labels);
  const reference=label.songs?.find(s=>s.id===song)?.annotation;
  const sha=createHash('sha256').update(fs.readFileSync(audio)).digest('hex');
  fs.writeFileSync(out,JSON.stringify(reviewMixedVocalStages(read(trace),reference,sha),null,2)+'\n',{flag:'wx',mode:0o600});
}
