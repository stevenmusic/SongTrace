// Offline prototype. Generate new vocal events before consulting the score.
// Energy landmarks can reattack on a continuous F0; pitch edges can recover
// distinct notes without an obvious syllabic energy rise.
const med = (a,i,j) => {
  const sorted=a.slice(i,j).sort((x,y)=>x-y);
  return sorted[Math.floor(sorted.length/2)];
};
export function proposeVocalStarts(features, contour, {pitchEdges=false}={}) {
  const {rate,level}=features;
  if(rate!==100||!Array.isArray(level))throw Error('Expected 10 ms vocal energy');
  const fr=contour?.rate, data=contour?.data;
  if(!Number.isFinite(fr)||fr<25||typeof data!=='string')return [];
  const f0=Array.from(data,x=>(x.charCodeAt(0)-256)/10);
  const supported=(j,p)=>Math.abs(f0[j]-p)<=.65;
  function pitchAfter(t){
    const start=Math.max(0,Math.ceil((t-.01)*fr));
    const stop=Math.min(f0.length-2,Math.floor((t+.065)*fr));
    for(let i=start;i<stop;i++){
      const p=Math.round(f0[i]);
      if(!p||!supported(i,p)||!supported(i+1,p)||!supported(i+2,p))continue;
      let j=i+3;
      while(j<f0.length){
        if(supported(j,p)){j++;continue;}
        // Bridge only one ambiguous/off-pitch frame, not a different vowel.
        if(supported(j+1,p)&&supported(j+2,p)){j+=3;continue;}
        break;
      }
      return {p,first:i/fr,end:(j-.5)/fr};
    }
    return null;
  }
  const proposals=[];
  function add(t,strength,kind){
    const pitched=pitchAfter(t);
    if(!pitched||pitched.end-t<.064)return;
    proposals.push({...pitched,t,strength,kind});
  }
  for(let k=8;k<level.length-8;k++){
    const prev=med(level,k-5,k-1), post=med(level,k+1,k+5);
    const jump=med(level,k,k+3)-med(level,k-3,k);
    if(post>=-55 && jump>=3 && post-prev>=5) add(k/100,jump+post-prev,'energy');
  }
  if(pitchEdges){
    for(let j=2;j<f0.length-2;j++){
      const p=Math.round(f0[j]), t=j/fr;
      if(!p||supported(j-1,p)||supported(j-2,p)||!supported(j+1,p)||!supported(j+2,p))continue;
      // A semitone crossing within a glide is not sufficient evidence.
      const k=Math.round(t*100);
      if(k<8||k>=level.length-8||med(level,k+1,k+6)<-55||
        (f0[j-1]>0&&f0[j-2]>0&&Math.abs(f0[j]-f0[j-2])<1.5))continue;
      add(Math.max(0,(j-.5)/fr),0,'pitch-edge');
    }
  }
  const chosen=[];
  for(const n of proposals.sort((a,b)=>b.strength-a.strength||a.t-b.t)){
    if(chosen.every(x=>Math.abs(x.t-n.t)>=.08))chosen.push(n);
  }
  return chosen.sort((a,b)=>a.t-b.t);
}

export function insertUnmatchedStarts(baseline, proposals) {
  const additions=proposals.flatMap(n=>{
    if(baseline.some(b=>b.p===n.p&&Math.abs(b.t-n.t)<=.075))return [];
    const record=insertedInto=>[{t:n.t,end:n.end,p:n.p,inserted:true,insertedInto}];
    const parent=baseline.find(b=>b.t<=n.t&&b.end>n.t);
    if(!parent)return record('gap');
    if(Math.abs(parent.p-n.p)===12)return [];
    // If the same note is already playing, only an independently detected
    // energy rise can propose a split; do not split on brief F0 reacquisition.
    if(parent.p===n.p)return n.kind==='energy'&&n.t-parent.t>=.12&&parent.end-n.t>=.065?record('same-pitch'):[];
    return n.end-n.t<=.15 && Math.abs(parent.p-n.p)>=2 && n.t-parent.t>=.055?record('different-pitch'):[];
  });
  if(!additions.length)return baseline;
  const all=[...baseline,...additions].sort((a,b)=>a.t-b.t);
  return all.map((n,i)=>({...n,end:Math.min(n.end,all[i+1]?.t??Infinity)})).filter(n=>n.end>n.t);
}
