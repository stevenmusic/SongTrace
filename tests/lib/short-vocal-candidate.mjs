// Quarantined research candidate. Not imported by the browser Worker.
import {tickTime,timeToTick} from '../../js/analysis/melody.js';

const valid=n=>!n.i&&!n.l&&!n.review&&!n.edited;
const median=xs=>xs.slice().sort((a,b)=>a-b)[xs.length>>1];
const limit=.15;
export function shortVocalCandidate({notes,beats,f0,envelope},{variant='both'}={}) {
  const {pitch,confidence,rate}=f0;
  const t=k=>tickTime(beats,k), at=x=>Math.round(x*rate);
  const coarse=x=>Math.round(timeToTick(beats,x));
  const window=(a,b)=>Array.from({length:Math.max(0,b-a)},(_,i)=>a+i);
  const pitched=(i,p,d=.5)=>confidence[i]>=.67&&Math.abs(pitch[i]-p)<d;
  const stable=(a,b,p)=>window(a,b).filter(i=>pitched(i,p)).length>=Math.max(2,Math.ceil(.72*(b-a)));
  function reattack(k,p) {
    const guess=t(k),i0=Math.round(guess*100);
    let best=null;
    for(const j of window(i0-4,i0+5)){
      if(j<10||j+10>=envelope.length)continue;
      const valley=median(envelope.slice(j-1,j+2));
      const depth=Math.min(median(envelope.slice(j-9,j-4)),median(envelope.slice(j+5,j+10)))-valley;
      if(depth<7||valley<-53)continue;
      const frame=at(j/100);
      if(!stable(frame-3,frame-1,p)||!stable(frame+2,frame+4,p))continue;
      // Prefer a locally flat stable vowel on both sides, with an actual
      // gap or small scoop at the reattack rather than amplitude alone.
      if(!(confidence[frame]<.62 || (pitch[frame]&&Math.abs(pitch[frame]-p)>.24))) continue;
      const evidence=depth-.35*Math.abs(j-i0);
      if(!best||evidence>best.evidence)best={time:j/100,evidence};
    }
    return best;
  }
  function interior(n,k) {
    const a=at(t(k)),b=at(t(k+1)),mid=Math.floor((a+b)/2);
    const p=Math.round(pitch[mid]);
    if(Math.abs(p-n.p)<2||Math.abs(p-n.p)>5||!pitched(mid,p))return null;
    let first=mid,last=mid+1;
    while(first>0&&pitched(first-1,p))first--;
    while(last<pitch.length&&pitched(last,p))last++;
    const duration=(last-first)/rate;
    if(last-first<3||duration>limit+1e-9)return null;
    const enter=(first-.5)/rate, leave=(last-.5)/rate;
    if(coarse(enter)!==k||coarse(leave)!==k+1)return null;
    if(!stable(first-3,first-1,n.p)||!stable(last+1,last+3,n.p))return null;
    return {p,time:enter};
  }
  return notes.flatMap(n=>{
    if(!valid(n)||n.d<2)return [n];
    const end=n.s+n.d;
    if(variant!=='repeat'&&n.d>=3) for(let k=n.s+1;k<end-1;k++){
      if(t(k+1)-t(k)>.17)continue;
      const hit=interior(n,k);
      if(hit)return split(n,[{s:n.s,d:k-n.s,p:n.p},{s:k,d:1,p:hit.p,onset:hit.time},
        {s:k+1,d:end-k-1,p:n.p}]);
    }
    if(variant!=='short')for(const offset of n.cuts||[]){
      const k=n.s+offset, before=t(k)-t(n.s),after=t(end)-t(k);
      if(offset<1||offset>=n.d||Math.min(before,after)<.095||Math.min(before,after)>limit+1e-9)continue;
      const hit=reattack(k,n.p);
      if(hit)return split(n,[{s:n.s,d:offset,p:n.p},{s:k,d:end-k,p:n.p,onset:hit.time}]);
    }
    return [n];
  });
}

function split(parent,pieces) {
  return pieces.map((x,i)=>{
    const n={...parent,...x};
    delete n.cuts;
    delete n.transition;
    if(i){
      delete n.onset;
      delete n.onsetGrid;
      if(Number.isFinite(x.onset)){n.onset=x.onset;n.onsetGrid=x.s;}
    }
    return n;
  });
}
