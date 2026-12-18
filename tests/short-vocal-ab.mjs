// node tests/short-vocal-ab.mjs NEW_SUMMARY.json LOCAL_CACHE_DIR [...]
import fs from 'node:fs';
import path from 'node:path';
import {tickTime,timeToTick} from '../js/analysis/melody.js';
import {matchOnsets} from './lib/note-onset-score.mjs';
import {shortVocalCandidate} from './lib/short-vocal-candidate.mjs';

const [output,...dirs]=process.argv.slice(2);
if(!output||!dirs.length||fs.existsSync(output))throw Error('Require new output and local cache directories');
const names=['baseline','repeat','short','both'];
const sumKeys=['ref','pred','onset','bounds','shortRef','shortHit','repeatRef','repeatHit','falseSplit'];
const clean=()=>Object.fromEntries(sumKeys.map(k=>[k,0]));
const pct=(n,d)=>+(100*n/d).toFixed(2);
const seen=new Set();
function score(reference,prediction) {
  const onset=matchOnsets(reference,prediction);
  const onPairs=new Map(onset.pairs.map(({ref,pred})=>[ref,pred]));
  const boundary=matchOnsets(reference,prediction,.05,.5,(a,b)=>
    Math.abs(a.end-b.end)<=Math.max(.05,.2*(a.end-a.t))+1e-9);
  const bound=new Set(boundary.pairs.map(p=>p.ref));
  const used=new Set(onset.pairs.map(p=>p.pred));
  const shorts=reference.filter(n=>n.end-n.t<=.15+1e-9);
  const repeats=reference.filter((n,i)=>i && Math.abs(n.p-reference[i-1].p)<=.5&&n.t-reference[i-1].end<=.25);
  const repeatHit=repeats.filter(n=>{
    const prior=reference[reference.indexOf(n)-1],r=onPairs.get(n),a=onPairs.get(prior);
    return r&&a&&prediction.indexOf(r)-prediction.indexOf(a)===1&&Math.abs(r.p-a.p)<=.5;
  }).length;
  const falseSplit=prediction.filter(n=>!used.has(n) && reference.some(r=>Math.abs(n.p-r.p)<=.5&&
    n.t>r.t+.10&&n.t<r.end-.06)).length;
  return {ref:reference.length,pred:prediction.length,onset:onset.matched,bounds:boundary.matched,
    shortRef:shorts.length,shortHit:shorts.filter(n=>bound.has(n)).length,
    repeatRef:repeats.length,repeatHit,falseSplit};
}
const views=['score','measuredOnset'];
const summarize=s=>({...s,onsetF1:pct(2*s.onset,s.ref+s.pred),boundaryF1:pct(2*s.bounds,s.ref+s.pred)});
const empty=()=>Object.fromEntries(views.map(view=>[view,Object.fromEntries(names.map(n=>[n,clean()]))]));
const add=(acc,score)=>{for(const v of views)for(const n of names)for(const k of sumKeys)acc[v][n][k]+=score[v][n][k];};
const format=s=>Object.fromEntries(views.map(v=>[v,Object.fromEntries(names.map(n=>[n,summarize(s[v][n])]))]));
const diagnosticSum=(a,b)=>{for(const k of Object.keys(a))a[k]+=b[k];};
const blankDiagnostic=()=>({shortRef:0,noLegalGridBoundary:0,noThreeConfidentPitchFrames:0});
function shortDiagnostics(reference,beats,f0) {
  const d=blankDiagnostic(),{rate,pitch,confidence}=f0;
  for(const n of reference){
    if(n.end-n.t>.15+1e-9)continue;
    d.shortRef++;
    const sn=Math.round(timeToTick(beats,n.t)),en=Math.round(timeToTick(beats,n.end));
    let fit=false;
    for(let s=sn-1;s<=sn+1;s++)for(let e=en-1;e<=en+1;e++){
      if(e>s&&Math.abs(tickTime(beats,s)-n.t)<=.05+1e-9&&Math.abs(tickTime(beats,e)-n.end)<=.05+1e-9)fit=true;
    }
    if(!fit)d.noLegalGridBoundary++;
    let run=0,best=0;
    for(let i=Math.ceil(n.t*rate);i<=Math.floor(n.end*rate);i++){
      run=confidence[i]>=.67&&Math.abs(pitch[i]-n.p)<.5 ? run+1 : 0;
      best=Math.max(best,run);
    }
    if(best<3)d.noThreeConfidentPitchFrames++;
  }
  return d;
}
const combined=empty(), diagnostics=blankDiagnostic();
const groups=dirs.map((dir,i)=>{
  const totals=empty(), groupDiagnostic=blankDiagnostic();
  const clips=fs.readdirSync(dir).filter(f=>/^\d+\.json$/.test(f)).sort().map(file=>{
    const record=JSON.parse(fs.readFileSync(path.join(dir,file),'utf8'));
    const {id,reference,beats,notes,audioSHA256,labelsSHA256}=record;
    if(!/^[a-f0-9]{64}$/.test(audioSHA256)||!/^[a-f0-9]{64}$/.test(labelsSHA256)||seen.has(audioSHA256))throw Error('Missing or duplicate audio identity');
    seen.add(audioSHA256);
    const variants=Object.fromEntries(names.map(n=>[n,n==='baseline'?notes:shortVocalCandidate(record,{variant:n})]));
    const scores=empty();
    for(const view of views) for(const n of names){
      const pred=variants[n].filter(e=>!e.i).map(e=>({
        t:view==='measuredOnset'&&Number.isFinite(e.onset)&&e.onsetGrid===e.s?e.onset:tickTime(beats,e.s),
        end:tickTime(beats,e.s+e.d),p:e.p,
      })).sort((a,b)=>a.t-b.t);
      scores[view][n]=score(reference,pred);
    }
    const diagnostic=shortDiagnostics(reference,beats,record.f0);
    add(totals,scores);
    diagnosticSum(groupDiagnostic,diagnostic);
    return {id,audioSHA256,labelsSHA256,diagnostic,scores:format(scores)};
  });
  if(!clips.length)throw Error('No cache clips: '+dir);
  add(combined,totals);
  diagnosticSum(diagnostics,groupDiagnostic);
  console.log('group',i+1,clips.length,JSON.stringify(format(totals)));
  return {clips,diagnostic:groupDiagnostic,totals:format(totals)};
});
fs.writeFileSync(output,JSON.stringify({scope:'SSVD v2.0 already-isolated vocals; DSP, Basic Pitch, CREPE; no named songs or true bar labels',
  measuredOnset:'Raw seconds when available; note ends still use score timing; not a raw MIDI transcription benchmark',
  onsetToleranceMs:50,shortMaxMs:150,groups,diagnostics,combined:format(combined)},null,2)+'\n',{flag:'wx'});
