// Private multi-song regression; never upload the audio, annotations or detailed reports.
// node tests/vocal-measure-ab.mjs MANIFEST.json NEW_REPORT.json
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {tickTime} from '../js/analysis/melody.js';
import {matchOnsets} from './lib/note-onset-score.mjs';

const requiredSongs = ['晴天', '青花瓷'];
const sha256 = /^[a-f0-9]{64}$/;
const tolerance = .05;
const pitchTolerance = .5;
const shortSeconds = .15;
const requireThat = (ok, message) => { if (!ok) throw Error(message); };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const loadJSON = async path => { const bytes = await readFile(path); return {data:JSON.parse(bytes), sha256:hash(bytes)}; };
const audioHash = async path => {
  const h = createHash('sha256');
  for await (const bytes of createReadStream(path)) h.update(bytes);
  return h.digest('hex');
};
const validPitch = p => Number.isFinite(p) && p >= 0 && p <= 127;
const metric = (hit, reference, prediction) => ({
  hit, reference, prediction, f1: reference + prediction ? 2*hit/(reference+prediction) : null,
});
function validateMeasures(measures, label) {
  requireThat(Array.isArray(measures) && measures.length, 'Missing annotated measures: '+label);
  const ids = new Set();
  measures.forEach((bar,i) => {
    requireThat((typeof bar.number === 'string' && bar.number.length || Number.isInteger(bar.number)) &&
      !ids.has(String(bar.number)) && Number.isFinite(bar.start) && bar.start>=0 &&
      Number.isFinite(bar.end) && bar.end>bar.start && (!i || Math.abs(measures[i-1].end-bar.start)<1e-7),
      'Invalid or noncontiguous measure: '+label+' / '+bar.number);
    ids.add(String(bar.number));
  });
}
function events(notes, label) {
  requireThat(Array.isArray(notes), 'Missing note events: '+label);
  const sorted = notes.slice().sort((a,b)=>a.t-b.t);
  sorted.forEach((n,i) => {
    requireThat(Number.isFinite(n.t)&&n.t>=0&&Number.isFinite(n.end)&&n.end>n.t&&validPitch(n.p),
      'Invalid note in '+label);
    // This runner is for a single voice. Small release/attack overlaps are allowed,
    // but two events cannot claim exactly the same onset.
    requireThat(!i || n.t>sorted[i-1].t, 'Duplicate note onset in '+label);
  });
  return sorted;
}
function loadPrediction(data, stage, label) {
  if(stage==='raw') return events(data.notes,label);
  const doc=data.debug?.original??data.debug?.doc??data.debug;
  requireThat(doc && !doc.transpose && Array.isArray(doc.beats) && doc.beats.length>1 &&
    doc.beats.every((t,i)=>Number.isFinite(t)&&(!i||t>doc.beats[i-1])) && Array.isArray(doc.melody),
    'Missing original, untransposed SongTrace debug doc: '+label);
  return events(doc.melody.filter(n=>!n.i).map(n=>{
    requireThat(Number.isInteger(n.s)&&Number.isInteger(n.d)&&n.d>0,'Invalid melody ticks: '+label);
    return {t:tickTime(doc.beats,n.s),end:tickTime(doc.beats,n.s+n.d),p:n.p};
  }),label);
}
const at = (array,n) => array.findIndex(m=>n.t>=m.start&&n.t<m.end);
function score(reference, prediction, bars, frames) {
  const restrict = ns => ns.filter(n=>at(bars,n)>=0);
  const r=restrict(reference), p=restrict(prediction);
  const match=matchOnsets(r,p,tolerance,pitchTolerance);
  const boundary=match.pairs.filter(({ref:a,pred:b})=>
    Math.abs(a.end-b.end)<=Math.max(tolerance,.2*(a.end-a.t))+1e-9);
  const pairedRef=new Map(match.pairs.map(x=>[x.ref,x.pred]));
  const pairedPred=new Set(match.pairs.map(x=>x.pred));
  const boundaryRef=new Set(boundary.map(x=>x.ref));
  const rPrev=new Map(r.map((n,i)=>[n,r[i-1]])), pPrev=new Map(p.map((n,i)=>[n,p[i-1]]));
  // Do not count a matched onset as a rearticulation unless the immediately
  // preceding note also matched and the predicted pair repeats its pitch.
  const repeatHit=n=>{
    const before=rPrev.get(n), laterPred=pairedRef.get(n), earlyPred=pPrev.get(laterPred);
    return !!(before && earlyPred && earlyPred===pairedRef.get(before) &&
      Math.abs(earlyPred.p-laterPred.p)<=pitchTolerance+1e-9);
  };
  const extra=p.filter(n=>!pairedPred.has(n));
  const falseSplit=n=>r.some(q=>Math.abs(q.p-n.p)<=pitchTolerance+1e-9&&n.t>q.t+.1&&n.t<q.end-.06);
  return bars.map((bar,i)=>{
    const refs=r.filter(n=>at(bars,n)===i), repeats=refs.filter(n=>n.repeat===true), shorts=refs.filter(n=>n.end-n.t<=shortSeconds+1e-9);
    const unexpected=extra.filter(n=>at(bars,n)===i), hits=refs.filter(n=>pairedRef.has(n)).length;
    // A correctly matched onset across a downbeat goes to the annotation's bar.
    // Unmatched onsets stay in the bar where they were detected.
    const predicts=hits+unexpected.length;
    const repeatMatches=repeats.filter(repeatHit).length, shortMatches=shorts.filter(n=>boundaryRef.has(n)).length;
    const bounds=refs.filter(n=>boundaryRef.has(n)).length;
    const result={onset:metric(hits,refs.length,predicts), boundary:metric(bounds,refs.length,predicts),
      repeat:{hit:repeatMatches,reference:repeats.length},
      short:{hit:shortMatches,reference:shorts.length},
      errors:{missedOnsets:refs.length-hits, extraOnsets:unexpected.length, missedBoundaries:refs.length-bounds,
        missedRepeats:repeats.length-repeatMatches, missedShorts:shorts.length-shortMatches,
        falseSplits:unexpected.filter(falseSplit).length}};
    if(frames){
      const samples=frames.filter(n=>at(bars,n)===i);
      result.acoustic={reference:samples.length, hit:samples.filter(f=>{
        // Most recent note owns the frame while it is active (including notes
        // started before the first scoreable bar).
        const active=prediction.findLast(n=>n.t<=f.t);
        return active && f.t<active.end && Math.abs(active.p-(f.p4+f.p6)/2)<.5;
      }).length};
    }
    return result;
  });
}
function compare(id,stage,annotation,base,candidate) {
  const {measures,notes,acousticFrames}=annotation;
  validateMeasures(measures,id);
  const ref=events(notes,id+' reference');
  requireThat(ref.length && ref.every((n,i)=>at(measures,n)>=0 &&
    (n.repeat!==true || i&&Math.abs(n.p-ref[i-1].p)<=pitchTolerance+1e-9)),
    'Reference has out-of-range notes or invalid manual repeats: '+id);
  let frames;
  if(acousticFrames!==undefined){
    requireThat(stage==='score'&&Array.isArray(acousticFrames)&&acousticFrames.length&&
      acousticFrames.every((n,i)=>at(measures,n)>=0&&validPitch(n.p4)&&validPitch(n.p6)&&
        Math.abs(n.p4-n.p6)<.35&&(!i||n.t-acousticFrames[i-1].t>=.02-1e-7&&
          Math.abs((n.t-acousticFrames[0].t)/.02-Math.round((n.t-acousticFrames[0].t)/.02))<1e-5)),
      'Acoustic reference must be fixed, prefiltered 20 ms frames (two-track agreement <0.35 semitone): '+id);
    frames=acousticFrames;
  }
  const a=score(ref,loadPrediction(base,stage,id+' baseline'),measures,frames),
    b=score(ref,loadPrediction(candidate,stage,id+' candidate'),measures,frames);
  const rows=measures.map(({number,start,end},i)=>{
    const baseline=a[i], candidate=b[i];
    const delta=Object.fromEntries(Object.keys(baseline.errors).map(k=>[k,candidate.errors[k]-baseline.errors[k]]));
    if (frames) delta.acousticMismatches=baseline.acoustic.hit-candidate.acoustic.hit;
    const better=Object.values(delta).some(n=>n<0), worse=Object.values(delta).some(n=>n>0);
    return {number,start,end,baseline,candidate,delta,
      change:better&&worse?'mixed':better?'improved':worse?'regressed':'unchanged'};
  });
  const changes=Object.fromEntries(['improved','regressed','mixed','unchanged'].map(k=>[k,rows.filter(r=>r.change===k).map(r=>r.number)]));
  const summarize = side => {
    const inputs = rows.map(row=>row[side]), sum = (group,key)=>inputs.reduce((acc,r)=>acc+r[group][key],0);
    const counts = group=>({hit:sum(group,'hit'),reference:sum(group,'reference')});
    const measures = group=>{const {hit,reference}=counts(group);return metric(hit,reference,sum(group,'prediction'));};
    const acoustic=frames?counts('acoustic'):null;
    return {onset:measures('onset'),boundary:measures('boundary'),repeat:counts('repeat'),short:counts('short'),
      ...(acoustic?{acoustic:{...acoustic,agreement:acoustic.reference?acoustic.hit/acoustic.reference:null}}:{})};
  };
  return {summary:{baseline:summarize('baseline'),candidate:summarize('candidate')},changes,rows};
}

async function main() {
  const [manifestPath,outPath]=process.argv.slice(2);
  requireThat(manifestPath && outPath,'Usage: node tests/vocal-measure-ab.mjs MANIFEST.json NEW_REPORT.json');
  const {data:manifest,sha256:manifestSHA256}=await loadJSON(manifestPath);
  const {songs,stage}=manifest;
  requireThat(['raw','score'].includes(stage)&&Array.isArray(songs), 'Manifest requires a stage (raw or score) and songs');
  const ids=songs.map(s=>s.id);
  requireThat(ids.every(id=>typeof id==='string'&&id.length&&id===id.trim()) && new Set(ids).size===ids.length &&
    requiredSongs.every(id=>ids.includes(id)) && songs.some(s=>!requiredSongs.includes(s.id)),
    'Include both 晴天 and 青花瓷 plus at least one different fixed song');
  requireThat(songs.every(s=>sha256.test(s.audioSHA256))&&new Set(songs.map(s=>s.audioSHA256)).size===songs.length,
    'Each song needs a distinct exact source audio SHA-256');
  const path=p=>resolve(dirname(manifestPath),p);
  const result={stage,manifestSHA256,onsetToleranceMs:50,shortMaxMs:150,pitchTolerance,
    acousticNote:'20ms consensus pitch agreement, not independently hand-labeled note accuracy',
    improvedSign:'negative error-count deltas improve; a mixed bar has both signs',
    songs:[]};
  for(const s of songs){
    requireThat(await audioHash(path(s.audio))===s.audioSHA256,'Source audio SHA-256 mismatch: '+s.id);
    const [ann,base,candidate]=await Promise.all([s.annotations,s.baseline,s.candidate].map(x=>loadJSON(path(x))));
    requireThat([ann,base,candidate].every(x=>x.data.audioSHA256===s.audioSHA256),'Artifact audio SHA-256 mismatch: '+s.id);
    requireThat(ann.data.annotatedBy?.trim()&&base.data.stage===stage&&candidate.data.stage===stage&&
      [base,candidate].every(x=>typeof x.data.version==='string'&&x.data.version.trim())&&
      base.data.version!==candidate.data.version,
      'Require human annotation provenance and two distinct same-stage version labels: '+s.id);
    result.songs.push({id:s.id, audioSHA256:s.audioSHA256, annotationsSHA256:ann.sha256,
      baseline:{version:base.data.version,sha256:base.sha256},candidate:{version:candidate.data.version,sha256:candidate.sha256},
      ...compare(s.id,stage,ann.data,base.data,candidate.data)});
  }
  await writeFile(outPath, JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  for(const {id,changes} of result.songs)
    console.log(id+': '+JSON.stringify(changes));
}
await main();
