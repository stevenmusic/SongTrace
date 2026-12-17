// Synthetic CLI contract test. Its song IDs are placeholders, not benchmark data.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';

const exe=fileURLToPath(new URL('./vocal-measure-ab.mjs',import.meta.url));
const dir=await mkdtemp(join(tmpdir(),'songtrace-vocal-ab-'));
const write=(name,value)=>writeFile(join(dir,name),JSON.stringify(value));
const run=(output)=>spawnSync(process.execPath,[exe,join(dir,'manifest.json'),join(dir,output)],{encoding:'utf8'});
const read=name=>readFile(join(dir,name),'utf8').then(JSON.parse);
const n=(t,end,p,repeat=false)=>({t,end,p,repeat});
const ref=[n(.25,.8,60),n(.81,.93,60,true),n(1.01,1.5,62),n(1.51,1.7,62,true),n(2.2,2.6,65)];
const baseline=[n(.25,.60,60),n(.62,.8,60),n(.985,1.51,62),n(1.51,1.7,62),n(2.2,2.5,65)];
const candidate=[n(.25,.8,60),n(.81,.93,60),n(.985,1.51,62),n(2.23,2.61,65),n(2.85,2.93,66)];
const measures=Array.from({length:4},(_,i)=>({number:i+1,start:i,end:i+1}));
try{
  const ids=['晴天','青花瓷','外部合成測試'];
  const songs=await Promise.all(ids.map(async(id,i)=>{
    const audio='fixture-'+i+'.pcm', annotations=i+'-ref.json', baselinePath=i+'-old.json', candidatePath=i+'-new.json';
    const audioSHA256=createHash('sha256').update(audio).digest('hex');
    await writeFile(join(dir,audio),audio);
    await write(annotations,{audioSHA256, annotatedBy:'Synthetic test (not human data)', measures, notes:ref});
    await write(baselinePath,{audioSHA256, notes:baseline, stage:'raw',version:'old'});
    await write(candidatePath,{audioSHA256,notes:candidate,stage:'raw',version:'new'});
    return {id,audio,audioSHA256,annotations,baseline:baselinePath,candidate:candidatePath};
  }));
  await write('manifest.json',{stage:'raw',songs});
  const success=run('report.json');
  assert.equal(success.status,0,success.stderr);
  assert.match(success.stdout,/晴天: .*"improved":\[1\].*"regressed":\[2\].*"mixed":\[3\].*"unchanged":\[4\]/);
  const report=await read('report.json');
  assert.equal(report.songs.length,3);
  const [bar1,bar2,bar3,bar4]=report.songs[0].rows;
  assert.equal(bar1.baseline.errors.falseSplits,1);
  assert.equal(bar1.candidate.repeat.hit,1);
  assert.equal(bar1.candidate.short.hit,1);
  assert.equal(bar1.baseline.onset.prediction,2); // unmatched split, but cross-bar true positive belongs to bar 2
  assert.equal(bar2.candidate.onset.hit,1);
  assert.equal(bar2.candidate.repeat.hit,0);
  assert.equal(bar3.delta.missedBoundaries,-1);
  assert.equal(bar3.delta.extraOnsets,1);
  assert.equal(bar4.candidate.onset.f1,null); // not 100% or 0% when no events
  const overwrite=run('report.json');
  assert.notEqual(overwrite.status,0);
  assert.deepEqual(await read('report.json'),report);

  // The same fixture also exercises real SongTrace score-debug conversion and
  // optional fixed acoustic-frame scoring, including a pitch escape at note end.
  for (const s of songs){
    const scoreDoc={beats:Array.from({length:17},(_,i)=>i*.25),
      melody:[{s:4,d:5,p:60},{s:16,d:8,p:62},{s:35,d:6,p:65},{s:46,d:1,p:77,i:true}]};
    const old={beats:scoreDoc.beats,melody:scoreDoc.melody.map((n,i)=>i===0?{...n,p:61}:n)};
    await write(s.baseline,{audioSHA256:s.audioSHA256,stage:'score',version:'old',debug:{original:old}});
    await write(s.candidate,{audioSHA256:s.audioSHA256,stage:'score',version:'new',debug:{doc:scoreDoc}});
    await write(s.annotations,{...(await read(s.annotations)),acousticFrames:[{t:.26,p4:60,p6:60.1},{t:.58,p4:60,p6:60.1}]});
  }
  await write('manifest.json',{stage:'score',songs});
  const scoreRun=run('score-report.json');
  assert.equal(scoreRun.status,0,scoreRun.stderr);
  const scoreBar=(await read('score-report.json')).songs[0].rows[0];
  assert.deepEqual(scoreBar.candidate.acoustic,{reference:2,hit:1});
  assert.equal(scoreBar.delta.acousticMismatches,-1);
  const orig=await read(songs[2].baseline);
  await write(songs[2].baseline,{...orig,audioSHA256:songs[1].audioSHA256});
  assert.match(run('bad-source.json').stderr,/Artifact audio SHA-256 mismatch/);
  await write(songs[2].baseline,orig);
  await write('manifest.json',{stage:'score',songs:songs.slice(0,2)});
  assert.match(run('subset.json').stderr,/plus at least one different fixed song/);
  await write('manifest.json',{stage:'score',songs});
  await writeFile(join(dir,songs[2].audio),'wrong bytes');
  assert.match(run('bad-bytes.json').stderr,/Source audio SHA-256 mismatch/);
}finally{
  await rm(dir,{recursive:true,force:true});
}
console.log('SongTrace multi-song per-measure A/B CLI tests passed');
