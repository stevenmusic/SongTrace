// Structural comparison ONLY (no human labels). Supply exact-recording Worker runs.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {Editor,exportBars} from '../js/model/project.js';
import {rangeMidi,scoreXml} from '../js/ui/score-export.js';
import {applyPerformedVocalTiming,measuredVocalRelease} from '../js/analysis/performance-timing.js';

const [baseFile,newFile,out]=process.argv.slice(2);
if(!out)throw Error('Usage: node tests/vocal-release-impact.mjs BASELINE.json CANDIDATE.json NEW_PRIVATE_REPORT.json');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const base=read(baseFile),candidate=read(newFile);
assert.match(base.sourceSHA256,/^[a-f0-9]{64}$/);
assert.equal(base.sourceSHA256,candidate.sourceSHA256);
assert.equal(base.decoder,candidate.decoder);
const strip=({release,releaseStart,releaseEnd,releasePitch,...n})=>n;
const normalize=doc=>{
  const ids=new Map(doc.sections.map(({id},i)=>[id,i]));
  return {...doc,melody:doc.melody.map(strip),sections:doc.sections.map(({id,repeatOf,...s})=>{
    if(repeatOf!=null)assert.ok(ids.has(repeatOf),'Missing repeat target');
    return {...s,repeatOf:repeatOf==null?null:ids.get(repeatOf)};
  })};
};
assert.deepEqual(normalize(base.doc),normalize(candidate.doc),'Unexpected change to default analysis');
const be=new Editor({doc:structuredClone(base.doc)}), ce=new Editor({doc:structuredClone(candidate.doc)});
const ranges=exportBars(be), bars=ranges.at(-1).num, from=ranges[0].num, opts={from,to:bars,label:'Sample'};
assert.deepEqual(rangeMidi(be,'Sample',from,bars),rangeMidi(ce,'Sample',from,bars));
assert.equal(scoreXml(be,opts),scoreXml(ce,opts));
const events=doc=>applyPerformedVocalTiming(doc.melody.map(({s,d,p})=>({s,d,p})),doc.melody,doc.beats);
const b=events(base.doc), c=events(candidate.doc);
const byBar=new Map();
for(let i=0;i<b.length;i++){
  assert.equal(b[i].s,c[i].s);
  if(Math.abs(c[i].d-b[i].d)<.0001)continue;
  const time=candidate.doc.melody[i].s/4;
  const bar=candidate.doc.bars.findLastIndex(t=>t<=time)+1;
  const count=byBar.get(bar)??{shorter:0,longer:0};
  count[c[i].d<b[i].d?'shorter':'longer']++;
  byBar.set(bar,count);
}
const report={scope:'Structural MIDI release changes only, model-estimated bars; no annotated gain or regression',
  eligible:candidate.doc.melody.filter(n=>measuredVocalRelease(n,candidate.doc.beats)!==null).length,
  changes:[...byBar].map(([bar,value])=>({bar,...value}))};
fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
console.log(JSON.stringify({eligible:report.eligible,measures:byBar.size,
  changed:report.changes.reduce((s,x)=>s+x.shorter+x.longer,0)}));
