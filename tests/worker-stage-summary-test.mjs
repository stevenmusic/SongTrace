import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const dir=mkdtempSync(join(tmpdir(),'songtrace-stage-'));
try {
  const summary=join(dir,'summary.json'), baseline=join(dir,'base.json'), trace=join(dir,'trace.json');
  const cmd=fileURLToPath(new URL('./worker-stage-summary.mjs',import.meta.url));
  const run=()=>spawnSync(process.execPath,[cmd,baseline,trace,summary],{encoding:'utf8'});
  const score=[{s:4,d:2,p:60}];
  const doc={beats:[0,.5,1,1.5,2],bars:[1,3],melody:score, melodySource:'vocals',vocalAssist:'basic-pitch',crepe:'tiny'};
  const base={sourceSHA256:'a'.repeat(64),decoder:'fixture',doc};
  const stats=Object.fromEntries(['grid','finished','extracted','recovered','dsp','basicPitch','fundamental','boundaries'].map(k=>[k,score]));
  const audit={...stats,fromVocals:true,raw:[{t:.08,end:.18,p:62},{t:.5,end:.75,p:60},{t:.75,end:.85,p:60}]};
  writeFileSync(baseline,JSON.stringify(base));
  writeFileSync(trace,JSON.stringify({...base,sourceSHA256:'b'.repeat(64),melodyAudit:audit}));
  assert.notEqual(run().status,0);
  writeFileSync(trace,JSON.stringify({...base,melodyAudit:audit}));
  const result=run();assert.equal(result.status,0,result.stderr);
  const report=JSON.parse(readFileSync(summary,'utf8'));
  assert.equal(report.notesUnchanged,true);
  assert.deepEqual(report.estimatedBarsNeedingReview.map(x=>x.bar),[0,1]);
  assert.equal(report.candidateAgreement.short.candidates,2);
  assert.equal(report.candidateAgreement.samePitchRepeat.matchedOnsets.grid,0);
  assert.notEqual(run().status,0);
  console.log('Worker stage summary validates recording identity, pickup, candidate loss and write-once output.');
} finally { rmSync(dir,{recursive:true,force:true}); }
