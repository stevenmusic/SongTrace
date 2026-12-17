// Decisions use phrase position and actual space under the right hand, not a repeating bar index.
import { chordTones } from './chord.js';
export const FEELS = [
  {id:'auto',name:'自然起伏'}, {id:'space',name:'留白'}, {id:'flow',name:'流動'}
];
const mod=x=>((x%12)+12)%12;
const bass=c=>c.bass??c.root;
function lowest(notes,s,e){
  let low=90;
  for(const n of notes){
    if(n.s>=e)break;
    if(n.s+n.d>s)low=Math.min(low,...n.ps);
  }
  return low;
}
function register(pc,target,ceiling){
  const pool=[];
  for(let p=24+pc;p<=Math.min(52,ceiling);p+=12)pool.push(p);
  return pool.sort((a,b)=>Math.abs(a-target)-Math.abs(b-target))[0]??12+pc;
}
function rhythm(g,context,level,feel){
  const {busy,base,ending,arrival,swell,density,melody,bpm,returning,contrast}=context;
  const length=g.e-g.s;
  if(length<=4 || ending && length<=8)return [0];
  if(level==='easy'){
    if(length>=12&&!ending&&!busy&&(feel==='flow'||(feel!=='space'&&swell&&contrast)))return [0,Math.ceil(length/8)*4];
    return [0];
  }
  // Count the notes that can comfortably fit, then distribute them on accented beats and rests.
  const unit=level==='hard'?2:4;
  const steps=Math.floor(length/2);
  let rate=(level==='hard'?1.52:.82)+(swell ? .21:0)+(returning ? .12:0)+(contrast ? .14:0);
  rate+=feel==='flow'?.45:feel==='space'?-.48:0;
  rate-=busy ? .5:density*.09;
  if(bpm>130)rate*=.78;
  if(ending)rate*=.54;
  let count=Math.min(steps,Math.max(1,Math.round(length*rate/4)));
  if(length>=12&&!ending&&feel!=='space')count=Math.max(count,2);
  const attacks=[0];
  for(let i=1;i<count;i++){
    let best=-Infinity,when=null;
    for(let offset=2;offset<length;offset+=2){
      const t=g.s+offset;
      const distance=Math.min(...attacks.map(a=>Math.abs(a-offset)));
      if(distance<2||length-offset<2)continue;
      const near=melody.filter(n=>n.s>=t-1&&n.s<=t+1).length;
      const atRest=!melody.some(n=>n.s<=t&&n.s+n.d>t);
      const half=offset===Math.ceil(length/8)*4;
      const strong=(t-g.barTick)%4===0;
      let score=Math.min(distance,length-offset+(arrival?0:1))*.72;
      score+=(strong?1.1:0)+(half ? .45:0)+(atRest ? .85:0);
      score-=near*(busy?1.35:.52);
      if(distance<unit)score-=level==='hard'?0:1.6;
      if(ending)score-=2*offset/length;
      if(offset===length-2&&arrival)score+=contrast&&!busy?1.25:-.6;
      if(!strong&&contrast&&!busy)score+=.94;
      if(score>best){best=score;when=offset}
    }
    if(when==null)break;
    attacks.push(when);
  }
  return attacks.sort((a,b)=>a-b);
}

export function arrangeLeft(src,segs,rh,level,feel='auto'){
  const out=[],melody=src.melody||[],bpm=src.bpm||90;
  let anchor=41,prior=null,phraseCount=0;
  for(const [i,g] of segs.entries()){
    const prev=segs[i-1],next=segs[i+1];
    const section=g.bar.section, label=section?.label||'';
    const intro=/intro|前奏/i.test(label);
    const chorus=/chorus|副歌/i.test(label)&&!(/pre|導歌|預副歌/i.test(label));
    const build=/pre|導歌|預副歌/i.test(label);
    const arrival=next&&next.s===g.e;
    const ending=!arrival||next.bar.section!==section;
    if(!prev||prev.e!==g.s||prev.bar.section!==section){prior=null;phraseCount=0}
    const returning=(g.bar.visit||0)>0;
    const local=melody.filter(n=>n.s<g.e&&n.s+n.d>g.s);
    const density=local.filter(n=>n.s>=g.s).length*4/(g.e-g.s);
    const busy=density>=2.4||local.filter(n=>n.d===1).length>=2;
    const swell=chorus||build&&g.bar.progress>.5;
    const contrast=returning||g.bar.progress>.6||phraseCount>=2&&density<1.5;
    const base=register(bass(g.c),anchor*.45+(swell?39:43)*.55,lowest(rh,g.s,g.e)-3);
    const target=arrival?register(bass(next.c),base*.6+16,lowest(rh,next.s,next.e)-3):null;
    const attacks=rhythm(g,{busy,ending,arrival,swell,density,melody:local,bpm,returning,contrast},level,feel);
    const tones=chordTones(g.c),fifth=mod(g.c.root+7);
    const played=[];
    let last=base;
    for(const [j,offset] of attacks.entries()){
      const t=g.s+offset, e=j+1<attacks.length?g.s+attacks[j+1]:g.e;
      const ceiling=Math.min(60,lowest(rh,t,e)-3);
      let p=base;
      if(j){
        const lead=target!=null&&j===attacks.length-1;
        const high=level==='hard'?16:12;
        let best=-Infinity;
        for(let q=Math.max(32,base-5);q<=Math.min(ceiling,base+high);q++){
          const pc=mod(q);
          if(!tones.includes(pc)||Math.abs(q-last)>12)continue;
          const interval=mod(q-g.c.root);
          // Avoid clustered thirds, sevenths and extensions in the muddy low register.
          if(q<43&&pc!==g.c.root&&pc!==fifth&&pc!==bass(g.c))continue;
          let score=-.36*Math.abs(Math.abs(q-last)-5)-.14*Math.abs(q-(base+7));
          if(q===last)score-=6;
          if(played.includes(q))score-=1.1;
          if(j===1&&pc===fifth)score+=1.6;
          if(j>1&&[3,4,10,11].includes(interval)&&q>=46)score+=1.3;
          if(!lead&&q>last&&j<=attacks.length/2)score+=1.6;
          if(lead){
            score-=Math.abs(q-target)*.38;
            if(q===target)score-=2.5;
            if(Math.abs(q-target)<=2&&q!==target)score+=1.5;
          }
          if(contrast&&prior?.[j]===q-base)score-=1.8;
          if(score>best){p=q;best=score}
        }
      }
      const v= Math.round((swell?63:intro?51:55)+(build?g.bar.progress*7:0)
        +(j===0?4:-5)+(t%4===0?0:-4)-(busy?4:0)-(ending&&j?6:0));
      out.push({s:t,d:e-t,ps:[p],v});
      last=p;played.push(p);
    }
    prior=played.map(p=>p-base);
    anchor=base;phraseCount++;
  }
  return out;
}

