// Choose a bass path over the phrase before committing to register. Durations
// are score ticks; every left-hand event checks the entire overlapping RH.
import { chordTones } from '../theory/chord.js';
import { optimizePianoMotion } from './piano-motion.js';
const pc=p=>((p%12)+12)%12;
const pitches=(classes,lo,hi)=>{
  const out=[];
  for(let p=lo;p<=hi;p++)if(classes.includes(pc(p)))out.push(p);
  return out;
};
const motion=(a,b,fast=false)=>{
  const d=Math.abs(a-b);
  return d + Math.max(0,d-7)*(fast?3:1.5);
};
const nearest=(options,target)=>options.reduce((best,n)=>
  best==null||Math.abs(n-target)<Math.abs(best-target)?n:best,null);

export function arrangeLeftHand(segments,rh,melody,{level='mid',bpm=100,beatsPerBar=4,phrases=null,frame=null}={}){
  const rows=[];
  function firstOverlapping(list,s){
    let lo=0,hi=list.length;
    while(lo<hi){const i=(lo+hi)>>>1;if(list[i].s+list[i].d<=s)lo=i+1;else hi=i;}
    return lo;
  }
  function ceiling(s,e){
    let top=56;
    for(let i=firstOverlapping(rh,s);i<rh.length&&rh[i].s<e;i++)top=Math.min(top,Math.min(...rh[i].ps)-2);
    return top;
  }
  for(const g of segments){
    const len=g.e-g.s,c=g.c,bassPc=pc(c.bass??c.root),tones=[...new Set(chordTones(c).map(pc))];
    let lo=0,hi=melody.length;
    while(lo<hi){const i=(lo+hi)>>>1;if(melody[i].s<g.s)lo=i+1;else hi=i;}
    let count=0;
    for(let i=lo;i<melody.length&&melody[i].s<g.e;i++)count++;
    const dense=count>=Math.max(3,Math.ceil(len/2));
    // A fast harmonic change gets its bass, not a fragment of an exercise.
    const framing=level==='hard'&&frame?.has(g.barTick);
    const kind=framing?'frame':level==='easy'||len<8||dense||(level==='mid'&&bpm>144&&len<12)
      ?'hold':level==='mid'?'basic':'flow';
    let slots=[g.s];
    if(kind==='basic'){
      if(beatsPerBar===3&&len===12&&g.s===g.barTick)slots.push(g.s+4,g.s+8);
      else {
        const second=g.barTick+4*Math.round((g.s+len/2-g.barTick)/4);
        if(second>=g.s+3&&second<=g.e-3)slots.push(second);
      }
    }else if(kind==='frame'){
      if(len>=16&&g.s===g.barTick)slots.push(g.s+8);
    }else if(kind==='flow'){
      const step=bpm>144?4:2;
      for(let s=g.s+step;s+step<=g.e;s+=step)slots.push(s);
    }
    if(phrases&&kind!=='hold'&&kind!=='frame'){
      // Keep the written bass on the chord change, but leave the rapid
      // run to the right hand. Resume the ordinary pattern after it.
      slots=slots.filter((s,i)=>!i||((s-g.barTick)%4===0)||!phrases.busy(s));
      const landing=phrases.landing(g.s,g.e);
      if(landing && landing.s>=g.s && landing.e>=g.e-2 && landing.e<=g.e+2
        && g.e-landing.s>=4 && tones.includes(pc(landing.p))){
        // Let the landing settle: keep its first support, then sustain
        // instead of starting new notes before the harmony changes.
        const first=slots.find(s=>s>=landing.s);
        if(first!=null)slots=slots.filter(s=>s<=first||s<g.e-4);
      }
    }
    const ends=slots.slice(1).concat(g.e);
    const cap=ceiling(slots[0],ends[0]);
    let basses=pitches([bassPc],32,Math.min(52,cap));
    if(!basses.length)basses=pitches([bassPc],21,Math.min(52,cap));
    const choices=basses.map(bass=>{
      const support=(s,e)=>{
        if(kind!=='frame')return [bass];
        const upper=pitches(tones,Math.max(43,bass+5),Math.min(bass+9,ceiling(s,e)));
        return upper.length?[bass,upper[0]]:[bass];
      };
      const events=[{s:g.s,d:ends[0]-g.s,ps:support(g.s,ends[0]),v:60}];
      let prior=bass,cost=.25*Math.abs(bass-41)+Math.max(0,33-bass)*.8;
      const fifth=pc(c.root+7);
      for(let i=1;i<slots.length;i++){
        const s=slots[i],e=ends[i],hi=ceiling(s,e);
        if(kind==='frame'){
          if(bass<=hi)events.push({s,d:e-s,ps:support(s,e),v:52});
          continue;
        }
        const upper=tones.filter(p=>p!==bassPc);
        const wanted=kind==='basic'&&tones.includes(fifth)&&fifth!==bassPc?[fifth]:upper;
        const target=kind==='flow'?bass+[0,5,8,5][i%4]:bass+5;
        const inReach=classes=>pitches(classes,Math.max(28,prior-7,bass-5),Math.min(hi,prior+7,bass+10));
        const preferred=inReach(wanted);
        const available=kind==='flow'?preferred.filter(p=>p!==prior):preferred;
        const pitch=nearest(available.length?available:inReach(tones).filter(p=>kind!=='flow'||p!==prior),target);
        if(pitch==null)continue; // leave space rather than force a hand crossing
        const ps=[pitch];
        if(kind==='basic'&&beatsPerBar===3&&len===12&&g.s===g.barTick&&pitch>=42){
          const dyad=pitches(upper.filter(p=>p!==pc(pitch)),pitch+3,Math.min(hi,pitch+7,bass+10));
          if(dyad.length)ps.push(dyad[0]);
        }
        cost+=.20*motion(prior,pitch,kind==='flow');prior=pitch;
        events.push({s,d:e-s,ps,v:s===g.s?60:(s%4===0?55:50)});
      }
      return {bass,last:prior,events,cost};
    });
    // Rare (RH below all playable instances of this bass): keep this
    // segment unaccompanied instead of silently changing the harmony.
    if(!choices.length)choices.push({bass:null,last:null,events:[],cost:0});
    const prev=rows.at(-1);
    for(const ch of choices){
      ch.total=ch.cost;ch.back=0;
      if(prev){
        let score=Infinity;
        for(const [i,x] of prev.choices.entries()){
          const gap=g.s-prev.end, fast=gap<2&&prev.len<=8;
          const route=x.last==null||ch.bass==null?0:motion(x.last,ch.bass,fast)*(gap>=8?.25:1);
          const sum=x.total+route;
          if(sum<score){score=sum;ch.back=i;}
        }
        ch.total+=score;
      }
    }
    rows.push({choices,end:g.e,len});
  }
  const tail=rows.at(-1);
  if(!tail)return [];
  let index=tail.choices.reduce((best,n,i)=>n.total<tail.choices[best].total?i:best,0);
  const path=[];
  for(let i=rows.length-1;i>=0;i--){const ch=rows[i].choices[index];path.push(ch.events);index=ch.back;}
  const events=path.reverse().flat();
  return level==='easy' ? events : optimizePianoMotion(segments,events,ceiling,bpm);
}
