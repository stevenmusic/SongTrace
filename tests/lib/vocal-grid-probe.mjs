// Offline only: evaluate a conservative flexible grid on detector onset
// timestamps. This is not evidence of notated tuplets, swing or meter.
import { timeToTick,tickTime } from '../../js/analysis/melody.js';

export function probeGridStarts(notes,beats){
  const beatsWithNotes=new Map();
  const indexed=notes.map(n=>{
    const beat=timeToTick(beats,n.t)/4, index=Math.floor(beat), fraction=beat-index;
    if(fraction>.09&&fraction<.91){
      if(!beatsWithNotes.has(index))beatsWithNotes.set(index,[]);
      beatsWithNotes.get(index).push(fraction);
    }
    return {n,beat,index};
  });
  const flexible=new Set();
  const err=(f,k)=>Math.abs(f-Math.round(f*k)/k);
  for(const [index,fracs] of beatsWithNotes){
    const gains=fracs.map(f=>err(f,4)-err(f,6));
    if(gains.filter(d=>d>.02).length>=2&&gains.reduce((s,d)=>s+d,0)/gains.length>.025)flexible.add(index);
  }
  const quantize=(x,k)=>({...x.n,t:tickTime(beats,4*Math.round(x.beat*k)/k)});
  const straight=indexed.map(x=>quantize(x,4));
  const candidate=indexed.map(x=>quantize(x,flexible.has(x.index)?6:4));
  return {straight,candidate,selectedBeats:flexible.size,changed:candidate.filter((n,i)=>Math.abs(n.t-straight[i].t)>1e-9).length};
}
