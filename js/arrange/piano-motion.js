// Weighted sequence model for left-hand voicing. Hand-set costs, no trained weights.
// Fixed rhythm, voicing size, slash bass and right hand. The input path stays
// available, so a constrained phrase can retain its original fingering geometry.
import {chordTones} from '../theory/chord.js';

const pc=p=>(p%12+12)%12;
const msPerTick=bpm=>15000/(Number.isFinite(bpm)&&bpm>0?bpm:100);

/** Excess movement above a fifth, weighted by how quickly the hand must land. */
export function quickMotion(a,b,tempo){
  const rest=b.s-a.s-a.d;
  if(rest>=4)return 0;
  const allowance=Math.max(1,b.s-a.s)*tempo+Math.max(0,rest)*tempo;
  return Math.max(0,Math.abs(b.ps[0]-a.ps[0])-7)*Math.min(1,250/allowance);
}

export function optimizePianoMotion(segs,events,cap,bpm){
  if(events.length<2)return events;
  const tempo=msPerTick(bpm);
  const effort=path=>path.slice(1).reduce((sum,n,i)=>sum+quickMotion(path[i],n,tempo),0);
  const baseEffort=effort(events);
  if(!baseEffort)return events;

  const rows=[];
  let g=0;
  for(const [i,n] of events.entries()){
    while(g+1<segs.length&&n.s>=segs[g].e)g++;
    const seg=segs[g], anchor=n.s===seg?.s, current=n.ps[0];
    const options=[n];
    if(seg&&n.s>=seg.s&&n.s+n.d<=seg.e&&n.ps.length===1){
      const allowed=anchor ? [pc(seg.c.bass??seg.c.root)] : chordTones(seg.c);
      const radius=anchor?12:5;
      const hi=Math.min(cap(n.s,n.s+n.d),anchor?52:56,current+radius);
      for(let p=Math.max(anchor?32:28,current-radius);p<=hi;p++){
        if(p!==current&&allowed.includes(pc(p)))options.push({...n,ps:[p]});
      }
    }
    const prev=rows.at(-1), old=events[i-1];
    const baselineJump=old?Math.abs(current-old.ps[0]):0;
    const pause=old?n.s-old.s-old.d:0;
    const row=options.map(event=>{
      const pitch=event.ps[0], delta=Math.abs(pitch-current);
      // A noisy optimal path that constantly revoices the accompaniment is
      // worse than an occasional moderate leap. Bass identity costs extra.
      const own=delta*(anchor?.33:.45)+(delta?.3:0)+(anchor&&pitch<36?.5:0);
      if(!prev)return {event,cost:own,back:0};
      let cost=Infinity,back=0;
      for(const [k,x] of prev.entries()){
        const jump=Math.abs(pitch-x.event.ps[0]);
        // A corrected transition must not introduce a new rapid leap or
        // hammer on the same key where the original pattern moved.
        if(pause<4&&jump>Math.max(7,baselineJump))continue;
        if(pause<=0&&jump===0&&baselineJump>0)continue;
        const direction=(pitch-x.event.ps[0])*(current-old.ps[0]);
        const route=quickMotion(x.event,event,tempo)*4+(pause<4?jump*.07:0)
          +(pause<=0&&direction<0?.25:0);
        const score=x.cost+own+route;
        if(score<cost){cost=score;back=k;}
      }
      return {event,cost,back};
    });
    rows.push(row);
  }
  const result=[];
  let index=rows.at(-1).reduce((best,x,i,row)=>x.cost<row[best].cost?i:best,0);
  for(let i=rows.length-1;i>=0;i--){
    const cell=rows[i][index];result.push(cell.event);index=cell.back;
  }
  result.reverse();
  return effort(result)+1e-6<baseEffort ? result : events;
}
