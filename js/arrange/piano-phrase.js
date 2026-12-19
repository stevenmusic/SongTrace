// Score ticks (four ticks per quarter). Inspect local articulation rather
// than averaging melody density over an entire chord or treating a section
// label as a confirmed musical phrase.
export function pianoPhrases(melody){
  const runs=[], tails=[];
  let start=0;
  for(let i=0;i<melody.length;i++){
    const n=melody[i],next=melody[i+1],end=n.s+n.d;
    const previous=melody[i-1];
    if(previous && n.s-(previous.s+previous.d)<=4 && n.d>=6 && (!next || next.s-end>=4)){
      tails.push({s:n.s,e:end,p:n.p,last:!next});
    }
    const rapid=next && next.s>n.s && next.s-n.s<=2 && n.d<=2 && end>=next.s-1 && end<=next.s;
    if(rapid)continue;
    if(i-start>=2)runs.push({s:melody[start].s,e:Math.min(n.s+2,end)});
    start=i+1;
  }
  function at(list,t,end=null){
    let lo=0,hi=list.length;
    while(lo<hi){
      const i=(lo+hi)>>>1;
      if(list[i].e<=t)lo=i+1;else hi=i;
    }
    const hit=list[lo];
    return hit && (end==null ? hit.s<=t : hit.s<end) ? hit : null;
  }
  return {active:!!(runs.length||tails.length), busy:t=>!!at(runs,t), landing:(s,e)=>at(tails,s,e), finalTail:tails.at(-1)?.last?tails.at(-1):null};
}

/** Keep edited phrases where playable, and fall back locally where removing
 * an intermediate note creates a worse leap. Take an entire chord at a time
 * so a held note never overlaps a different take's next note. */
export function choosePhraseLeft(segs,base,shaped,allowed=null){
  const split=notes=>{
    let i=0;
    return segs.map(g=>{
      const group=[];
      while(i<notes.length&&notes[i].s<g.e)group.push(notes[i++]);
      return group;
    });
  };
  const originals=split(base),alternatives=split(shaped), limits=new Map();
  const jump=(a,b)=>!a||!b||b.s-(a.s+a.d)>=4 ? 0 : Math.abs(a.ps[0]-b.ps[0]);
  let last;
  for(const [i,group] of originals.entries())for(const n of group){
    const bar=segs[i].barTick;
    limits.set(bar,Math.max(limits.get(bar)||0,jump(last,n)));
    last=n;
  }
  const rows=[];
  for(const [i,old] of originals.entries()){
    const next=alternatives[i];
    if(!old.length)continue;
    const cap=limits.get(segs[i].barTick), prior=rows.at(-1);
    const choices=[{notes:old,edits:0,cost:0,link:0}];
    if((!allowed||allowed.has(segs[i].barTick))&&next.length&&next.length<old.length&&next.every((n,k)=>!k||jump(next[k-1],n)<=cap))
      choices.push({notes:next,edits:old.length-next.length,cost:0,link:0});
    for(const ch of choices){
      ch.cost=ch.edits;
      if(prior){
        let best=-Infinity;
        for(const [j,p] of prior.entries()){
          const leap=jump(p.notes.at(-1),ch.notes[0]);
          if(leap<=cap&&p.cost>best){best=p.cost;ch.link=j;}
        }
        ch.cost+=best;
      }
    }
    rows.push(choices);
  }
  const tail=rows.at(-1);
  if(!tail)return base;
  let j=tail.reduce((i,x,k)=>x.cost>tail[i].cost?k:i,0);
  const path=[];
  for(let i=rows.length-1;i>=0;i--){
    const ch=rows[i][j];path.push(ch.notes);j=ch.link;
  }
  return path.reverse().flat();
}
