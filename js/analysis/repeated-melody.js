// Compare the same positions in sung phrases. A single transposition must
// explain the whole phrase, including both halves. Do not link chord groups.
function compare(a,b){
  if(a.length!==b.length||a.length<32)return null;
  let best=null;
  for(const offset of [0,-1,1]){
    const votes=new Map();
    let common=0,union=0;
    for(let i=0;i<a.length;i++){
      const p=a[i],q=b[i+offset];
      if(p||q)union++;
      if(!p||!q)continue;
      common++;
      const delta=q-p;
      if(Math.abs(delta)>12)continue;
      if(!votes.has(delta))votes.set(delta,{shift:delta,hits:0,first:0,pitches:new Set()});
      const v=votes.get(delta);
      v.hits++;v.pitches.add(p);
      if(i<a.length/2)v.first++;
    }
    if(common<Math.max(20,.42*a.length)||common<.67*union)continue;
    for(const v of votes.values()){
      if(v.pitches.size<4||Math.min(v.first,v.hits-v.first)<.2*common)continue;
      const score=v.hits/common-.035*Math.abs(offset);
      if(score>=.69&&(!best||score>best.score))best={score,shift:v.shift};
    }
  }
  return best;
}

export function reviewRepeats(sections,bars,beatCount,melody){
  const grid=new Uint8Array(beatCount*4);
  for(const n of melody){
    if(!n.i&&!n.review&&n.s>=0)grid.fill(n.p,n.s,n.s+n.d);
  }
  const spans=sections.map(s=>grid.subarray(4*bars[s.startBar],4*(bars[s.endBar]??beatCount)));
  return sections.map((section,i)=>{
    if(!['Bridge','Outro','Interlude'].includes(section.label))return section;
    const candidates=[];
    for(let j=0;j<i;j++){
      const source=sections[j];
      if(!['Verse','Chorus','Pre-Chorus'].includes(source.label))continue;
      const hit=compare(spans[j],spans[i]);
      if(hit)candidates.push({...hit,source});
    }
    candidates.sort((a,b)=>b.score-a.score);
    const top=candidates[0];
    if(!top||candidates.some(c=>c.source.label!==top.source.label&&top.score-c.score<.07))return section;
    return {...section,label:top.source.label,repeatOf:top.source.id,repeatShift:top.shift};
  });
}
