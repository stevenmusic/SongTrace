import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

const base=mkdtempSync(join(tmpdir(),'songtrace-short-test-'));
const rate=31.25, reference=[{t:0,end:.125,p:57},{t:.125,end:.25,p:60},{t:.25,end:.50,p:57}];
const rec={id:'01',beats:[0,.5,1,1.5,2],
  f0:{rate,pitch:Array.from({length:62},(_,i)=>i/rate>=.12&&i/rate<.25?60:57),confidence:Array(62).fill(.98)},
  envelope:Array(200).fill(-15),reference,notes:[{s:0,d:4,p:57}],audioSHA256:'a'.repeat(64),labelsSHA256:'b'.repeat(64)};
const cli=new URL('short-vocal-ab.mjs',import.meta.url); // same tests directory
const run=(out,...dirs)=>spawnSync(process.execPath,[decodeURIComponent(cli.pathname),out,...dirs],{encoding:'utf8'});
try{
  const a=join(base,'one'),b=join(base,'two'),out=join(base,'report.json');
  mkdirSync(a);mkdirSync(b);
  writeFileSync(join(a,'01.json'),JSON.stringify(rec));
  writeFileSync(join(b,'02.json'),JSON.stringify({...rec,id:'02'}));
  assert.notEqual(run(out,a,b).status,0); // duplicate recordings cannot masquerade as holdout
  assert.equal(run(out,a).status,0);
  const {combined}=JSON.parse(readFileSync(out,'utf8'));
  assert.equal(combined.score.baseline.shortHit,0);
  assert.equal(combined.score.short.shortHit,2);
  assert.equal(combined.score.both.onset,3);
  assert.equal(combined.score.both.falseSplit,0);
  assert.notEqual(run(out,a).status,0); // do not clobber a frozen benchmark
  console.log('PASS A/B note matching, unique recordings and write-once report');
}finally{rmSync(base,{recursive:true,force:true});}
