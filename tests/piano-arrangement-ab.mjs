import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { arrangePiano, chordSegments, pianoSource } from '../js/theory/piano.js';
import { chordTones, isNC } from '../js/theory/chord.js';
import { Editor } from '../js/model/project.js';

const chord = (root=0, q='maj', bass=null) => ({root,q,bass});
const note = (s,d,p) => ({s,d,p});
const score = ({cuts=[0],chords=[chord()],notes=[],bpm=100,meter=4,count=1}={}) => ({
  bpm,beatsPerBar:meter,melody:notes,changes:cuts,
  bars:Array.from({length:count},(_,i)=>({start:i*meter,end:(i+1)*meter})),
  chordAt:b=>chords[cuts.findLastIndex(t=>t<=b)]
});
const cases = {
  syncopated:score({cuts:[0,0.5],chords:[chord(),chord(7)],notes:[note(2,14,74)]}),
  sprint:score({bpm:160,cuts:[0,2],chords:[chord(),chord(7)],notes:[note(0,8,72),note(8,8,74)]}),
  oddTail:score({cuts:[0,3.25],chords:[chord(),chord(7)],notes:[note(0,13,72),note(13,3,74)]}),
  arp:score({notes:[note(0,16,72)]}),
  guide:score({chords:[chord(0,'7')],notes:[note(0,8,72),note(8,8,72)]}),
  passing:score({notes:[note(0,3,75),note(3,5,76),note(8,3,73),note(11,5,72)]}),
  suspension:score({cuts:[0,2],chords:[chord(),chord(2,'maj')],notes:[note(0,16,72)]}),
  rest:score({notes:[note(0,3,72),note(11,5,74)]}),
  lowPhrase:score({notes:[note(0,4,64),note(12,4,64)]}),
  fastRoute:score({bpm:168,count:4,cuts:[0,4,8,12],chords:[chord(0),chord(1,'maj',6),chord(10),chord(4,'min')],
    notes:[note(0,8,81),note(8,8,84),note(16,8,57),note(24,8,60),note(32,8,79),note(48,9,58),note(57,7,81)]}),
  study:score({meter:3,count:8, cuts:[0,3,6,9,12,15,18,21],
    chords:[chord(),chord(9,'min'),chord(2,'min'),chord(7,'7'),chord(),chord(5,'maj',9),chord(7,'7'),chord()],
    notes:[note(0,4,76),note(4,2,77),note(6,4,76),note(12,6,72),note(18,4,69),note(24,12,74),
      note(36,4,71),note(40,4,74),note(46,6,77),note(54,6,76),note(60,4,72),
      note(64,4,69),note(68,4,72),note(72,5,71),note(77,4,74),note(81,3,71),note(84,12,72)]}),
  floor:score({bpm:160,notes:Array.from({length:16},(_,s)=>note(s,1,s%2?84:72))})
};
const root=process.env.SONGTRACE_PIANO_PRIVATE;
if(root)for(const [label,stem] of [['晴天','sunny-day'],['青花瓷','blue-and-white-porcelain']]){
  const {doc,sourceSHA256}=JSON.parse(fs.readFileSync(join(root,stem+'.worker.json'),'utf8'));
  const digest=createHash('sha256').update(fs.readFileSync(join(root,stem+'.mp3'))).digest('hex');
  assert.equal(digest,sourceSHA256,'Exact input and cached transcription must match');
  cases[label]=pianoSource(new Editor({name:label,doc,original:structuredClone(doc)}));
}
const tiers=['easy','mid','hard'];
const arr = Object.fromEntries(Object.entries(cases).map(([name,src])=>[name,Object.fromEntries(tiers.map(t=>[t,arrangePiano(src,t)]))]));
const pc=n=>((n%12)+12)%12;
const motion=(events,i)=>Math.abs(events[i].ps[0]-events[i-1].ps[0]);
const mid=name=>arr[name].mid, hard=name=>arr[name].hard;
const probes={
  midOffbeat:mid('syncopated').lh.filter(n=>n.s!==0&&n.s!==2&&n.s%4).length,
  midFast:mid('sprint').lh.filter(n=>n.s!==0&&n.s!==8).length,
  hardRunt:hard('oddTail').lh.filter(n=>n.s!==0&&n.s!==13&&n.d<2).length,
  repeatedBass:hard('arp').lh.filter((n,i,x)=>i&&n.s===x[i-1].s+x[i-1].d&&n.ps[0]===x[i-1].ps[0]).length,
  guides:hard('guide').rh.reduce((n,event)=>n+event.ps.slice(0,-1).filter(x=>[4,10].includes(pc(x))).length,0),
  shortPassing:hard('passing').rh.filter(n=>[0,8].includes(n.s)).reduce((sum,n)=>sum+n.ps.length-1,0),
  stale:hard('suspension').rh[0].ps.slice(0,-1).filter(p=>!chordTones(chord(2)).includes(pc(p))).length,
  offbeatFill:hard('rest').rh.filter(n=>![0,11].includes(n.s)&&n.s%4).length,
  highFill:hard('lowPhrase').rh.filter(n=>n.s>0&&n.s<12&&n.ps.at(-1)>64).length,
  fastLeap:hard('fastRoute').lh.reduce((sum,n,i,x)=>sum+(i&&n.s-x[i-1].s-x[i-1].d<4?Math.max(0,motion(x,i)-7):0),0),
};
const hardFailures={melody:0,crossing:0,span:0,invalid:0,wrongBass:0,denseBeginner:0};
const examples={}, signatures={};
const barStats=(a,b)=>{
  const notes=key=>a[key].filter(n=>n.s>=b.start*4&&n.s<b.end*4);
  const rh=notes('rh'),lh=notes('lh');
  const attacks=part=>part.reduce((sum,n)=>sum+n.ps.length,0);
  const span=part=>Math.max(0,...part.map(n=>n.ps.at(-1)-n.ps[0]));
  // This is a mechanical proxy, not a grade or a claim about fingering.
  const shifts=a.lh.map((n,i,x)=>i>0&&n.s>=b.start*4&&n.s<b.end*4&&n.s-(x[i-1].s+x[i-1].d)<4?motion(x,i):0);
  return {rh:attacks(rh),lh:attacks(lh),rhSpan:span(rh),lhSpan:span(lh),quickLeftJump:Math.max(0,...shifts)};
};
for(const [name,src] of Object.entries(cases)){
  const levels=arr[name], ref=new Map(levels.easy.rh.map(n=>[n.s,n]));
  const segments=chordSegments(src).filter(g=>!isNC(g.c));
  examples[name]={};
  signatures[name]=createHash('sha256').update(JSON.stringify(levels.easy)).digest('hex');
  for(const tier of tiers){
    const a=levels[tier], measured=new Map(a.rh.map(n=>[n.s,n]));
    if(src.melody.length)for(const [s,n] of ref){
      const r=measured.get(s);
      if(r?.d!==n.d||r?.ps.at(-1)!==n.ps.at(-1))hardFailures.melody++;
    }
    for(const hand of [a.rh,a.lh])for(const [i,n] of hand.entries()){
      if(n.d<=0||!n.ps.length||n.ps.some(p=>!Number.isInteger(p)||p<21||p>108)
        ||(i&&hand[i-1].s+hand[i-1].d>n.s))hardFailures.invalid++;
    }
    for(const n of a.lh)for(const r of a.rh){
      if(n.s<r.s+r.d&&r.s<n.s+n.d&&n.ps.at(-1)>r.ps[0]-2)hardFailures.crossing++;
    }
    for(const r of a.rh)if(r.ps.at(-1)-r.ps[0]>({easy:0,mid:7,hard:10})[tier])hardFailures.span++;
    for(const g of segments){
      const n=a.lh.find(n=>n.s===g.s);
      if(n&&pc(n.ps[0])!==pc(g.c.bass??g.c.root))hardFailures.wrongBass++;
    }
    if(tier==='easy')hardFailures.denseBeginner+=a.lh.filter(n=>n.ps.length!==1).length;
    examples[name][tier]=src.bars.map(b=>barStats(a,b));
  }
}
assert.deepEqual(arr.floor.easy,arr.floor.hard,'A dense lead can set the same floor at every level');
assert.equal(arr.study.easy.rh.length,cases.study.melody.length);
if(!process.argv.includes('--json')){
  for(const [k,v] of Object.entries(hardFailures))assert.equal(v,0,k);
  for(const key of ['midOffbeat','midFast','hardRunt','repeatedBass','shortPassing','stale','offbeatFill','highFill'])
    assert.equal(probes[key],0,key);
  console.log('Piano arrangement constraints passed:',Object.keys(examples).join(', '));
  console.log(probes);
}else console.log(JSON.stringify({probes,hardFailures,examples,signatures}));
