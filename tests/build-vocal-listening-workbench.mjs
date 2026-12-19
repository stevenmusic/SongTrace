// Build a self-contained private HTML; raw audio never belongs in the repo.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const [manifest,target]=process.argv.slice(2);
if(!manifest||!target||fs.existsSync(target))throw Error('Usage: node tests/build-vocal-listening-workbench.mjs PRIVATE_CLIPS.json NEW_PRIVATE.html');
const spec=JSON.parse(fs.readFileSync(manifest,'utf8')),seen=new Set();
if(!Array.isArray(spec)||spec.length<1||spec.length>8)throw Error('Provide 1–8 clips');
const clips=spec.map(({id,audio,trace,start,end})=>{
  if(typeof id!=='string'||!id.trim()||seen.has(id)||!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||end-start>25)
    throw Error('Invalid, duplicate or oversized clip');
  seen.add(id);
  const src=path.resolve(path.dirname(manifest),audio);
  const sha=createHash('sha256').update(fs.readFileSync(src)).digest('hex');
  const a=JSON.parse(fs.readFileSync(path.resolve(path.dirname(manifest),trace),'utf8'));
  if(sha!==a.sourceSHA256)throw Error('Source differs from Worker trace');
  // Trim by sample on decoded audio to avoid seek/decoder time offsets.
  const result=spawnSync('ffmpeg',['-v','error','-i',src,'-af','atrim=start='+start+':end='+end+',asetpts=PTS-STARTPTS',
    '-ac','1','-ar','22050','-f','wav','pipe:1'],{maxBuffer:4e6});
  if(result.error||result.status!==0||result.stdout.length<40)throw Error(String(result.error??result.stderr));
  return {id,sha,offset:start,duration:end-start,audio:'data:audio/wav;base64,'+result.stdout.toString('base64')};
});
const template=fs.readFileSync(new URL('./vocal-listening-workbench.html',import.meta.url),'utf8');
const json=JSON.stringify(clips).replaceAll('<','\\u003c');
fs.writeFileSync(target,template.replace('__PRIVATE_CLIPS__',()=>json),{flag:'wx',mode:0o600});
console.log('Built private blind-review file with',clips.length,'clips.');
