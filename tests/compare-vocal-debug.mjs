// Private/manual pop-song benchmark. Read-only inputs; never overwrite output.
// node tests/compare-vocal-debug.mjs annotations.json v5-debug.json new-debug.json result.json
// annotations.json: {"start":12.0,"end":24.0,"notes":[{"t":12.4,"p":60,"kind":"repeat"}]}
// kind may be "repeat" (new articulation at same pitch), "slide" (onset of intended
// target note, not every half-tone traversed) or omitted. Times in the same source
// recording, MIDI note numbers with fractional pitch permitted.
// The debug files must correspond to the EXACT same recording/time origin.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {tickTime} from '../js/analysis/melody.js';
import {matchOnsets,onsetStats} from './lib/note-onset-score.mjs';
const [annFile,baseFile,newFile,outFile]=process.argv.slice(2);
if(!outFile)throw Error('Usage: annotations.json v5-debug.json new-debug.json new-result.json');
if(fs.existsSync(outFile))throw Error('Baseline/result already exists; choose a new filename');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const {start,end,notes}=read(annFile);
if(!(Number.isFinite(start)&&Number.isFinite(end)&&end>start&&Array.isArray(notes)&&notes.length))throw Error('Annotation window and notes required');
if(!notes.every(n=>Number.isFinite(n.t)&&n.t>=start&&n.t<end&&Number.isFinite(n.p)))throw Error('Invalid reference notes');
const load=(file)=>{
 const data=read(file),doc=data.original??data.doc??data;
 if(!Array.isArray(doc.beats)||doc.beats.length<2||!Array.isArray(doc.melody))throw Error('Missing melody/beat grid '+file);
 if(doc.transpose)throw Error('Benchmark original untransposed recording');
 return doc.melody.filter(n=>!n.i).map(n=>({p:n.p,t:tickTime(doc.beats,n.s)})).filter(n=>n.t>=start&&n.t<end);
};
const ref=notes.map(n=>({...n,repeat:n.kind==='repeat'}));
const score=pred=>{
 const s=onsetStats(ref,pred),pairs=matchOnsets(ref,pred,.05).pairs;
 return {...s,f1:2*s.hit50/(s.ref+s.pred),slideRef:ref.filter(n=>n.kind==='slide').length,
 slideHit50:pairs.filter(x=>x.ref.kind==='slide').length};
};
const result={window:{start,end},inputSHA256:{annotations:hash(annFile),baseline:hash(baseFile),candidate:hash(newFile)},
 note:'Original inputs unchanged; audio identity and alignment need verification by operator.',
 baseline:score(load(baseFile)),candidate:score(load(newFile))};
fs.writeFileSync(outFile,JSON.stringify(result,null,2),{flag:'wx'});
console.log(JSON.stringify(result,null,2));
