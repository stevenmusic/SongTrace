import assert from 'node:assert/strict';
import {reviewMixedVocalStages} from './mixed-vocal-stage-review.mjs';
const sha='d'.repeat(64), beats=[0,1,2,3,4];
const a={s:4,d:1,p:60}, b={s:5,d:1,p:62};
const grid=[a,b];
const audit={raw:[{t:1,end:1.25,p:60},{t:1.16,end:1.3,p:62}],fromVocals:true};
for(const stage of ['grid','finished','extracted','recovered','dsp','basicPitch','fundamental','boundaries'])audit[stage]=grid;
const trace={stage:'analysis-worker',sourceSHA256:sha,commit:'fixture',melodyAudit:audit,
  doc:{vocalAssist:'basic-pitch',crepe:'tiny',melodySource:'vocals',beats,melody:grid}};
const ref={annotationKind:'human-listening',annotatedBy:'Synthetic test, not a real reference',audioSHA256:sha,
  measures:[{number:1,start:1,end:2},{number:2,start:2,end:3}],
  notes:[{t:1,end:1.25,p:60},{t:1.16,end:1.3,p:62},{t:2.25,end:2.5,p:64}]};
const r=reviewMixedVocalStages(trace,ref,sha);
assert.equal(r.bars[0].metrics.raw.hits,2);
assert.equal(r.bars[0].metrics.grid.hits,1);
assert.equal(r.bars[0].metrics.score.extra,1);
assert.equal(r.bars[0].audit[1].firstLost,'grid');
assert.equal(r.bars[1].audit[0].missingInRaw,true);
assert.equal(r.bars[1].audit[0].missingInScore,true);
assert.throws(()=>reviewMixedVocalStages(trace,{...ref,annotationKind:'draft'},sha),/Human/);
assert.throws(()=>reviewMixedVocalStages(trace,ref,'0'.repeat(64)),/mismatch/);
assert.throws(()=>reviewMixedVocalStages(trace,{...ref,measures:[ref.measures[0],{...ref.measures[1],start:2.02}]},sha),/Noncontiguous/);
assert.throws(()=>reviewMixedVocalStages({...trace,doc:{...trace.doc,crepe:'fallback'}},ref,sha),/Complete/);
console.log('Mixed vocal stage review: exact hash, human labels, lost-at-grid, missed-at-raw and invalid input controls passed.');
