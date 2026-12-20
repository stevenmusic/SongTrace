// Local only. Score the browser project and a separate direct transcription
// against the same independently annotated excerpt. No API access required.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {tickTime} from '../js/analysis/melody.js';
import {measuredVocalOnset,measuredVocalRelease} from '../js/analysis/performance-timing.js';
import {sameChord,normExt,QUALITIES} from '../js/theory/chord.js';
import {boundaryStats} from './lib/note-onset-score.mjs';

const check=(ok,msg)=>{if(!ok)throw Error('未驗證。'+msg)};
const pc=p=>Number.isInteger(p)&&p>=0&&p<12;
function validate(take,duration){
  check(Array.isArray(take.notes)&&Array.isArray(take.chords),'需要音符和和弦陣列');
  for(const {p,t,end} of take.notes)
    check(Number.isFinite(p)&&p>=0&&p<=127&&Number.isFinite(t)&&Number.isFinite(end)&&t>=0&&end>t&&end<=duration+.001,'音符時間或音高有誤');
  for(const [i,c] of take.chords.entries()){
    check(Number.isFinite(c.t)&&c.t>=0&&c.t<duration&&(i===0||c.t>take.chords[i-1].t),'和弦須依時間排列');
    check(c.root===null||(pc(c.root)&&Object.hasOwn(QUALITIES,c.q)&&(c.ext==null||Array.isArray(c.ext)&&normExt(c.ext).length===c.ext.length)&&(c.bass==null||pc(c.bass))),'和弦格式有誤');
  }
}
function fromScore(doc,duration,performed){
  const {beats,melody,chords}=doc;
  check(Array.isArray(beats)&&beats.length>=2&&beats.every((t,i)=>Number.isFinite(t)&&(!i||t>beats[i-1])),'缺少有效拍點');
  const notes=melody.filter(n=>!n.i).map(n=>({
    p:n.p,t:Math.max(0,(performed?measuredVocalOnset(n,beats):null)??tickTime(beats,n.s)),
    end:Math.min(duration,(performed?measuredVocalRelease(n,beats):null)??tickTime(beats,n.s+n.d))
  })).filter(n=>n.t<duration);
  return {notes,chords:chords.map(c=>({...c,t:Math.max(0,tickTime(beats,c.b*4))})).filter(c=>c.t<duration)};
}
function metrics(ref,take,duration){
  const m=boundaryStats(ref.notes,take.notes);
  const f=hits=>2*hits/(m.ref+m.pred);
  const result={onsetF1:f(m.hit50),offsetAndOnsetF1:f(m.onsetOffset)};
  if(m.repeatRef)result.repeatF1=2*m.repeatHit50/(m.repeatRef+m.repeatPred);
  if(ref.chords.length){
    let i=0,j=0,match=0;
    const cuts=[...new Set([0,duration,...ref.chords.map(c=>c.t),...take.chords.map(c=>c.t)])].sort((a,b)=>a-b);
    let a=null,b=null;
    for(const [k,t] of cuts.slice(0,-1).entries()){
      while(ref.chords[i]?.t<=t)a=ref.chords[i++];
      while(take.chords[j]?.t<=t)b=take.chords[j++];
      if(sameChord(a??{root:null},b??{root:null}))match+=cuts[k+1]-t;
    }
    result.chordTime=match/duration;
  }
  return result;
}
export function compare(sha,ref,web,astra){
  for(const x of [ref,web,astra])check(x?.sha256===sha,'音檔指紋不同或缺漏');
  check(astra.model==='gpt-6.3-astra'&&astra.notes?.length,'缺少 Astra 6.3 直接辨識結果');
  check(ref.reviewed===true&&ref.notes?.length&&ref.duration>0&&Number.isFinite(ref.duration),'缺少人工核對的參考答案');
  check(web.doc?.crepe==='tiny'&&web.doc?.melodySource==='vocals','網頁未完成分軌及人聲基頻辨識');
  const duration=ref.duration;
  const takes={astra,webScore:fromScore(web.doc,duration,false),webPerformance:fromScore(web.doc,duration,true)};
  for(const x of [ref,...Object.values(takes)])validate(x,duration);
  if(ref.chords.length)check(astra.chords.length>0,'缺少 Astra 和弦結果');
  const scores=Object.fromEntries(Object.entries(takes).map(([k,v])=>[k,metrics(ref,v,duration)]));
  const behind=[];
  for(const mode of ['webScore','webPerformance'])for(const key of Object.keys(scores.astra))
    if(scores[mode][key]+1e-9<scores.astra[key])behind.push(mode+'.'+key);
  return {sha256:sha,referenceNotes:ref.notes.length,chordsChecked:!!ref.chords.length,scores,behind};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const [audio,...paths]=process.argv.slice(2);
    check(audio&&paths.length===3,'需要原始音檔、參考答案、網頁結果與 Astra 結果');
    const sha=createHash('sha256').update(readFileSync(audio)).digest('hex');
    const report=compare(sha,...paths.map(p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''))));
    console.log(JSON.stringify(report,null,2));
    process.exitCode=report.behind.length?1:0;
  }catch(e){console.error(e.message);process.exitCode=2;}
}

