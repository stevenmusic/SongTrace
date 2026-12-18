// Local-only A/B: never emits recordings, note timings, or per-note labels.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {tickTime} from '../js/analysis/melody.js';
import {compactContour} from '../js/analysis/fundamental.js';
import {attachVocalReleases,applyPerformedVocalTiming,measuredVocalRelease} from '../js/analysis/performance-timing.js';
import {matchOnsets} from './lib/note-onset-score.mjs';

const [out,...dirs]=process.argv.slice(2);
if(!out||!dirs.length||fs.existsSync(out))throw Error('Usage: node tests/vocal-release-ab.mjs NEW_SUMMARY.json CACHE_DIR [...]');
const seen=new Set();
const metrics=['ref','pred','onset','boundary','short','shortHit','releaseChanges'];
const sums = rows => Object.fromEntries(metrics.map(k=>[k,rows.reduce((a,r)=>a+r[k],0)]));
const overview = rows => {
  const s=sums(rows);
  return {...s,boundaryF1:2*s.boundary/(s.ref+s.pred)};
};
const groups=dirs.map(dir=>{
  const tracks=fs.readdirSync(dir).filter(f=>/^\d+\.json$/.test(f)).sort().map(file=>{
    const {reference,notes,beats,f0,audioSHA256,labelsSHA256,id}=JSON.parse(fs.readFileSync(path.join(dir,file),'utf8'));
    assert.match(audioSHA256,/^[a-f0-9]{64}$/);assert.match(labelsSHA256,/^[a-f0-9]{64}$/);assert.ok(!seen.has(audioSHA256),'Duplicate clip');
    seen.add(audioSHA256);
    const candidate=attachVocalReleases(notes,beats,compactContour(f0));
    const predict=seq=>applyPerformedVocalTiming(seq.map(({s,d,p})=>({s,d,p})),seq,beats)
      .flatMap((n,i)=>seq[i].i?[]:[{p:n.p,t:tickTime(beats,n.s),end:tickTime(beats,n.s+n.d),release:measuredVocalRelease(seq[i],beats)}]);
    function score(seq){
      const pred=predict(seq);
      const onset=matchOnsets(reference,pred);
      const boundary=matchOnsets(reference,pred,.05,.5,(r,p)=>Math.abs(r.end-p.end)<=Math.max(.05,.2*(r.end-r.t))+1e-9);
      const short=n=>n.end-n.t<=.15+1e-9;
      return {ref:reference.length,pred:pred.length,onset:onset.matched,boundary:boundary.matched,short:reference.filter(short).length,
        shortHit:boundary.pairs.filter(p=>short(p.ref)).length,releaseChanges:pred.filter(n=>n.release!==null).length};
    }
    const baseline=score(notes), withRelease=score(candidate);
    assert.equal(baseline.onset,withRelease.onset);assert.equal(baseline.pred,withRelease.pred);
    return {id,baseline,withRelease,delta:withRelease.boundary-baseline.boundary};
  });
  assert.ok(tracks.length,'Empty cohort');
  return {tracks,baseline:overview(tracks.map(t=>t.baseline)),withRelease:overview(tracks.map(t=>t.withRelease)),
    better:tracks.filter(t=>t.delta>0).length,worse:tracks.filter(t=>t.delta<0).length};
});
const all=groups.flatMap(g=>g.tracks);
const result={scope:'Annotated separated solo vocals, same score and onset timestamps; uses the MIDI export timing function; not a detection/count change.',
  groups,baseline:overview(all.map(t=>t.baseline)),withRelease:overview(all.map(t=>t.withRelease))};
fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({...result,groups:groups.map(({tracks,...g})=>({count:tracks.length,...g}))},null,2));
