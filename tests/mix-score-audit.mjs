// Audit one recording's same-timestamp mix, extracted stem and original stem.
// Usage: node tests/mix-score-audit.mjs manifest.json [results.json]
// See docs/mix-to-score.md for annotation and window conventions.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { projectPianoGrid, toDetectedPianoXML } from '../js/export/detected-piano-xml.js';
import { toDrumXML } from '../js/export/drum-xml.js';

const COARSE = ['kick', 'snare', 'tom', 'cymbal'];
const DETAIL = ['kick', 'snare', 'tom', 'hihat', 'cymbal'];
const pitchClasses = { C:0, D:2, E:4, F:5, G:7, A:9, B:11 };
const tolerance = .05;
const f1 = (m,p,r) => p+r ? 2*m/(p+r) : null;
const counts = (m,p,r) => ({ matched:m, predicted:p, reference:r, f1:f1(m,p,r) });
const meanMs = xs => xs.length ? 1000*xs.reduce((a,b)=>a+b,0)/xs.length : null;

function pairs(ref, pred, eligible) {
  // Maximum-cardinality one-to-one matching. Nearby re-attacks aren't counted twice.
  const owner = new Int32Array(pred.length).fill(-1);
  const edges = ref.map(r => pred.flatMap((p,i)=>eligible(r,p)?[i]:[])
    .sort((a,b)=>Math.abs(r.t-pred[a].t)-Math.abs(r.t-pred[b].t)));
  const visit = (i, seen) => {
    for (const j of edges[i]) {
      if (seen[j]) continue;
      seen[j] = 1;
      if (owner[j] < 0 || visit(owner[j],seen)) { owner[j] = i; return true; }
    }
    return false;
  };
  ref.forEach((_,i)=>visit(i,new Uint8Array(pred.length)));
  return Array.from(owner).flatMap((i,j)=>i < 0 ? [] : [[ref[i], pred[j]]]);
}

export function rawMetrics(ref, pred, mode) {
  const byKey = mode==='piano' ? x=>x.p : x=>x.type;
  const onset = (a,b)=>byKey(a)===byKey(b) && Math.abs(a.t-b.t)<=tolerance+1e-10;
  const primary = pairs(ref,pred,onset);
  if(mode==='piano'){
    const full = pairs(ref,pred,(a,b)=>onset(a,b) && Math.abs(a.t+a.d-b.t-b.d)<=Math.max(.05,.2*a.d)+1e-10);
    return { onset:counts(primary.length,pred.length,ref.length),
      onsetAndRelease:counts(full.length,pred.length,ref.length),
      matchedOnsetMAEms:meanMs(primary.map(([a,b])=>Math.abs(a.t-b.t))),
      matchedReleaseMAEms:meanMs(primary.map(([a,b])=>Math.abs(a.t+a.d-b.t-b.d))) };
  }
  const getGroups = (key, types, match) => Object.fromEntries(types.map(type=>{
    const a=ref.filter(n=>key(n)===type), b=pred.filter(n=>key(n)===type);
    return [type, counts(match(a,b),b.length,a.length)];
  }));
  const byType=getGroups(byKey,COARSE,(a,b)=>pairs(a,b,onset).length);
  const stats={onset:counts(primary.length,pred.length,ref.length),byType};
  if(ref.every(n=>DETAIL.includes(n.detail)) && pred.every(n=>DETAIL.includes(n.detail)||n.type==='unsupported')){
    const detailedOnset=(a,b)=>a.detail===b.detail && Math.abs(a.t-b.t)<=tolerance+1e-10;
    stats.detailed=counts(pairs(ref,pred,detailedOnset).length,pred.length,ref.length);
    stats.byDetail=getGroups(x=>x.detail,DETAIL,(a,b)=>pairs(a,b,detailedOnset).length);
  }
  return stats;
}

// Restricted round-trip reader for our own generated MusicXML. Uses the
// musical time of each voice and folds <chord/> and ties into whole events.
export function readScore(xml, mode) {
  const notes=[], active=new Map();
  let cursor=0;
  for(const measure of xml.matchAll(/<measure\b[^>]*>([\s\S]*?)<\/measure>/g)){
    let t=cursor, prev=t, furthest=t;
    for(const [_,tag,body] of measure[1].matchAll(/<(note|backup|forward)>([\s\S]*?)<\/\1>/g)){
      const d=Number(body.match(/<duration>(\d+)<\/duration>/)?.[1]);
      assert(Number.isSafeInteger(d)&&d>0,'The generated note/rest must have a positive duration');
      if(tag!=='note'){t+=tag==='backup'?-d:d;furthest=Math.max(t,furthest);continue;}
      const chord=body.includes('<chord/>'), start=chord?prev:t;
      if(!chord){prev=t;t+=d;furthest=Math.max(t,furthest);}
      if(body.includes('<rest')) continue;
      const end=start+d;
      if(mode==='drums'){
        const type=body.match(/<instrument id="P1-([^"]+)"\/>/)?.[1];
        assert(COARSE.includes(type),'Unexpected percussion instrument');
        notes.push({key:type,t:start,d:0});
      } else {
        const p=body.match(/<pitch><step>([A-G])<\/step>(?:<alter>(-?\d+)<\/alter>)?<octave>(-?\d+)<\/octave><\/pitch>/);
        assert(p,'Unexpected piano pitch');
        const key=12*(Number(p[3])+1)+pitchClasses[p[1]]+Number(p[2]||0);
        const continuation=body.includes('<tie type="stop"/>'), forward=body.includes('<tie type="start"/>');
        const n=continuation?active.get(key):{key,t:start,d:0};
        assert(n && n.t+n.d===start,'Broken note continuity in generated XML');
        n.d=end-n.t;
        if(!continuation)notes.push(n);
        if(forward)active.set(key,n);else active.delete(key);
      }
    }
    cursor=furthest;
  }
  assert.equal(active.size,0,'An exported note ended with an open tie');
  return notes.sort((a,b)=>a.t-b.t||String(a.key).localeCompare(String(b.key)));
}

export function notationEdits(ref, pred, div) {
  // This is a declared deterministic editing proxy, not a click count or an
  // inferred human correction. Exact events are reserved before any soft pair.
  let a=ref.slice(),b=pred.slice();
  const take = rule => {
    const ph=pairs(a,b,rule);
    const r=new Set(ph.map(x=>x[0])),p=new Set(ph.map(x=>x[1]));
    a=a.filter(x=>!r.has(x)); b=b.filter(x=>!p.has(x));
    return ph.length;
  };
  const exact=take((r,p)=>r.key===p.key&&r.t===p.t&&r.d===p.d);
  const resize=take((r,p)=>r.key===p.key&&r.t===p.t);
  const shift=take((r,p)=>r.key===p.key&&Math.abs(r.t-p.t)<=div/2);
  const replace=take((r,p)=>r.t===p.t);
  return { exact, resize, shift, replace, add:a.length, delete:b.length,
    edits:resize+shift+replace+a.length+b.length };
}

function normalized(rows,mode){
  assert(Array.isArray(rows));
  return rows.map(n=>Array.isArray(n)?{t:n[0],d:n[1],p:n[2]}:n).map(n=>{
    assert(n && Number.isFinite(n.t)&&n.t>=0,'Invalid onset');
    if(mode==='piano')assert(Number.isInteger(n.p)&&n.p>=21&&n.p<=108&&Number.isFinite(n.d)&&n.d>0,'Invalid piano note');
    else assert(COARSE.includes(n.type)||n.type==='unsupported','Invalid drum class');
    return n;
  }).sort((a,b)=>a.t-b.t);
}

export function auditRecording({
  id, mode, doc, reference, variants, start = 0, end = Infinity, measures = 8,
  rawStart = start, rawEnd = end,
}){
  assert(mode==='piano'||mode==='drums');
  assert(Number.isFinite(start)&&start>=0&&end>start&&Number.isInteger(measures)&&measures>0);
  assert(Number.isFinite(rawStart)&&rawStart>=0&&rawEnd>rawStart);
  const crop=(rows,lo,hi)=>normalized(rows,mode).filter(n=>n.t>=lo&&n.t<hi)
    .map(n=>mode==='piano'?{...n,d:Math.min(n.d,hi-n.t)}:n);
  const rawRef=crop(reference,rawStart,rawEnd);
  if(!doc)return {id,mode,rawReferenceEvents:rawRef.length,variants:Object.fromEntries(Object.entries(variants)
    .map(([name,rows])=>[name,{raw:rawMetrics(rawRef,crop(rows,rawStart,rawEnd),mode)}]))};
  const src=crop(reference,start,end), intended=projectPianoGrid(doc);
  // Score over complete bars starting at a declared downbeat. Same grid for
  // every prediction; no model receives better tempo or barlines at scoring.
  assert.equal(intended.pickup,0);
  const div=4, ticks=intended.meter*div*measures;
  assert(doc.beats.length>intended.meter*measures,'Need a beat at the end of the scored bars');
  assert(Math.abs(doc.beats[0]-start)<1e-8,'Score window starts at the first declared downbeat');
  assert(Math.abs(doc.beats[intended.meter*measures]-end)<1e-8,'Score end must be the declared bar boundary');
  function scoreRows(events){
    const renderable=events.filter(n=>n.type!=='unsupported');
    if(!renderable.length)return [];
    const xml=mode==='piano'?toDetectedPianoXML(renderable,intended,id):toDrumXML(doc,id,renderable);
    return readScore(xml,mode).filter(n=>n.t<ticks).map(n=>({...n,d:Math.min(n.d,ticks-n.t)}));
  }
  const scoreRef=scoreRows(src);
  const time=tick=>{
    const idx=Math.min(doc.beats.length-2,Math.max(0,Math.floor(tick/div)));
    return doc.beats[idx]+(tick/div-idx)*(doc.beats[idx+1]-doc.beats[idx]);
  };
  const gridDiff=src.map(n=>time(Math.round(intended.beat(n.t)*div))-n.t);
  const out={id,mode,measures,rawReferenceEvents:rawRef.length,referenceEvents:src.length,referenceScoreEvents:scoreRef.length,
    gridOnsetMAEms:meanMs(gridDiff.map(Math.abs)),
    gridShiftsOver50ms:gridDiff.filter(x=>Math.abs(x)>.05+1e-10).length,
    variants:{}};
  for(const [name, rows] of Object.entries(variants)){
    const pred=crop(rows,start,end),rawPred=crop(rows,rawStart,rawEnd);
    const n=notationEdits(scoreRef,scoreRows(pred),div);
    out.variants[name]={raw:rawMetrics(rawRef,rawPred,mode),notation:{...n,perEightBars:8*n.edits/measures}};
  }
  return out;
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const [file, dest]=process.argv.slice(2);
  if(!file) throw new Error('Usage: node tests/mix-score-audit.mjs manifest.json [results.json]');
  const read=f=>JSON.parse(readFileSync(resolve(dirname(file),f),'utf8'));
  const plan=JSON.parse(readFileSync(file,'utf8'));
  const out=plan.map(c=>auditRecording({...c,doc:c.doc?read(c.doc):null,reference:read(c.reference),
    variants:Object.fromEntries(Object.entries(c.variants).map(([k,v])=>[k,read(v)]))}));
  const json=JSON.stringify(out,null,2)+'\n';
  if(dest)writeFileSync(dest,json);
  else process.stdout.write(json);
}
