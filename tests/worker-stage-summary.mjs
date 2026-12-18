// Compares model output, not ground truth. Input traces stay private.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { tickTime, TICKS_PER_BEAT } from '../js/analysis/melody.js';
import { matchOnsets } from './lib/note-onset-score.mjs';

const [baselineFile, traceFile, out] = process.argv.slice(2);
if (!out) throw Error('Usage: node tests/worker-stage-summary.mjs BASELINE.json TRACE.json NEW_PRIVATE_SUMMARY.json');
const load = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const baseline = load(baselineFile), trace = load(traceFile);
assert.match(trace.sourceSHA256, /^[a-f0-9]{64}$/);
assert.equal(trace.sourceSHA256, baseline.sourceSHA256);
assert.equal(trace.decoder, baseline.decoder);
const { doc, melodyAudit: audit } = trace;
assert.ok(audit?.fromVocals && audit.raw?.length && audit.boundaries, 'Expected an audited full vocal model run');
for (const key of ['melodySource', 'vocalAssist', 'crepe']) assert.equal(doc[key], baseline.doc[key]);
const { beats, bars } = doc;
assert.deepEqual(beats, baseline.doc.beats);
assert.deepEqual(bars, baseline.doc.bars);
const monotonic = nums => nums.every((v,i) => Number.isFinite(v) && (!i || v > nums[i-1]));
assert.ok(beats.length >= 2 && bars.length && monotonic(beats) && monotonic(bars));
const time = k => tickTime(beats, k);
const inSeconds = notes => notes.filter(n => !n.i).map(n => ({ p:n.p, t:time(n.s), end:time(n.s+n.d) }));
const isShort = n => n.end > n.t && n.end - n.t <= .15 + 1e-9;
const raw = audit.raw;
const names = ['grid', 'finished', 'extracted', 'recovered', 'dsp', 'basicPitch', 'fundamental', 'boundaries'];
const stages = Object.fromEntries(names.map(k => [k,inSeconds(audit[k])]));
const report = {
  scope:'Agreement with algorithmic candidates, not annotated accuracy. Bars inferred by the analyzer.',
  notesUnchanged:JSON.stringify(baseline.doc.melody) === JSON.stringify(doc.melody),
  sourceSHA256:trace.sourceSHA256,
  counts:Object.fromEntries([['raw',raw],...Object.entries(stages)].map(([k,ns])=>[k,{notes:ns.length,short:ns.filter(isShort).length}])),
  estimatedBarsNeedingReview:[],
};
const matches = Object.fromEntries(Object.entries(stages).map(([k,ns])=>[k,new Set(matchOnsets(raw,ns,.05,0).pairs.map(pair=>pair.ref))]));
const rawShort = raw.filter(isShort);
const repeat = raw.filter((n,i)=>i>0 && n.p===raw[i-1].p && n.t>=raw[i-1].t && n.t-raw[i-1].end<=.25);
const types = {short:rawShort, samePitchRepeat:repeat};
const summarize = ns => ({ candidates:ns.length, matchedOnsets:Object.fromEntries(names.map(k=>[k,ns.filter(n=>matches[k].has(n)).length])) });
report.candidateAgreement = Object.fromEntries(Object.entries(types).map(([k,ns])=>[k,summarize(ns)]));
const starts = bars.map(b => time(b * TICKS_PER_BEAT));
// Include any pickup before the first detected measure, and any notes at the tail.
for (let i=-1; i<starts.length; i++) {
  const a=starts[i]??-Infinity, b=starts[i+1]??Infinity;
  const row = Object.fromEntries(Object.entries(types).map(([k,ns])=>[k,summarize(ns.filter(n=>n.t>=a&&n.t<b))]));
  if (Object.values(row).some(x=>x.candidates>x.matchedOnsets.grid || x.candidates>x.matchedOnsets.boundaries)) {
    report.estimatedBarsNeedingReview.push({bar:i+1, ...row});
  }
}
fs.writeFileSync(out, JSON.stringify(report,null,2)+'\n', {flag:'wx',mode:0o600});
console.log(JSON.stringify({...report,estimatedBarsNeedingReview:report.estimatedBarsNeedingReview.length},null,2));
