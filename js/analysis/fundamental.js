import {tickTime} from './melody.js';

// Aggregate the center of each note, excluding the transitions at its edges.
// Independent pitch evidence cannot establish a new consonant or repeated attack.
export function reviewFundamental(doc,track){
  const {melody,beats}=doc;
  if(!track?.pitch?.length)return melody;
  const {pitch,confidence,rate}=track;
  function candidate(s,d,strict=false){
    const t=tickTime(beats,s),end=tickTime(beats,s+d);
    const trim=strict?0:Math.min(.065,(end-t)*.14);
    const a=Math.max(0,Math.ceil((t+trim)*rate)),b=Math.min(pitch.length,Math.ceil((end-trim)*rate));
    const voiced=[];
    for(let k=a;k<b;k++)if(pitch[k]&&confidence[k]>=.58)voiced.push(pitch[k]);
    if(voiced.length<Math.max(3,(b-a)*.6))return null;
    voiced.sort((x,y)=>x-y);
    const mid=voiced.length>>1;
    const median=(voiced[mid]+voiced[(voiced.length-1)>>1])/2;
    const p=Math.round(median);
    if(Math.abs(median-p)>.38||voiced.filter(v=>Math.abs(v-p)<.55).length<voiced.length*.6)return null;
    if(strict&&voiced.filter(v=>Math.abs(v-p)<.45).length<(b-a)*.75)return null;
    return p;
  }
  const result=[];
  for(const [i,n] of melody.entries()){
    if(n.i||n.review){result.push(n);continue}
    const left=result.at(-1),right=melody[i+1];
    const p=candidate(n.s,n.d);
    const repeats=left&&left.s+left.d===n.s&&left.p===p||
      right&&n.s+n.d===right.s&&right.p===p;
    const delta=Math.abs(p-n.p);
    const note=p&&delta&&(delta!==1||candidate(n.s,n.d,true)===p)&&!repeats&&(delta<=5||delta===12)?{...n,p}:n;
    result.push(note);
    if(!right||right.i||right.review)continue;
    const s=n.s+n.d,d=right.s-s;
    if(d<1||d>4||tickTime(beats,s+d)-tickTime(beats,s)>.6)continue;
    const gap=candidate(s,d,true);
    if(!gap||gap===note.p||gap===right.p||Math.max(Math.abs(gap-note.p),Math.abs(gap-right.p))>8)continue;
    // Require voiced centers on either side so an isolated pitched leak is not a phrase.
    if(candidate(s-1,1)===note.p&&candidate(right.s,1)===right.p)result.push({s,d,p:gap});
  }
  return result;
}


// A tenth of a semitone per step. Store a compact, time-based curve independent
// of editable notes, so beat edits never stretch the recorded pitch.
export function compactContour({pitch,confidence,rate}){
  let data='';
  for(let i=0;i<pitch.length;i++){
    const value=confidence[i]>=.58&&pitch[i]?Math.round(pitch[i]*10):0;
    data+=String.fromCharCode(256+value);
  }
  return {rate,data};
}
