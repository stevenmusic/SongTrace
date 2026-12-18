// Research only: add acoustic events in seconds without snapping or editing notation.
const wiggle=.05, min=.064, shortMax=.15, eps=1e-8;

export function recoverRawVocals(baseline, raw, contour, {requireF0=true}={}) {
  const {rate,data}=contour??{};
  if(requireF0 && (typeof data!=='string'||!Number.isFinite(rate)||rate<25))return [];
  const pitchAt=i=>(data.charCodeAt(i)-256)/10;
  const frames=(a,b)=>Array.from({length:Math.max(0,Math.ceil(b*rate-eps)-Math.ceil(a*rate-eps))},
    (_,j)=>Math.ceil(a*rate-eps)+j);
  const agree=(i,p)=>Math.abs(pitchAt(i)-p)<=.65;
  const backing=(a,b,p)=> {
    const f=frames(a,b);
    return f.filter(i=>agree(i,p)).length>=Math.max(2,Math.ceil(f.length*.67));
  };
  const added=[];
  const sorted=raw.slice().sort((a,b)=>a.t-b.t);
  for(const [i,r] of sorted.entries()){
    const {t,end}=r,p=Math.round(r.p), duration=end-t;
    if(![t,end,p].every(Number.isFinite)||t<0||p<=0||duration<min-eps)continue;
    if(baseline.some(n=>Math.abs(n.p-p)<=.5&&Math.abs(n.t-t)<=wiggle) ||
      added.some(n=>n.p===p&&t-n.t<wiggle))continue;
    const parent=baseline.find(n=>t>n.t+.095&&t<n.end-.06);
    const prev=sorted[i-1];
    if(parent?.p===p){
      if(!prev || Math.round(prev.p)!==p||t-prev.end>.10||prev.end-t>.035)continue;
      if(requireF0){
        // F0 loss for a whole CREPE frame plus a supported vowel on each
        // side. Continuous same-pitch vibrato is not a new attack.
        if(!backing(t-.14,t-.064,p)||!backing(t+.005,Math.min(end,t+.10),p)||
           !frames(t-.064,t+.005).some(j=>pitchAt(j)===0))continue;
      }
      added.push({t,end:Math.min(end,parent.end),p,kind:'repeat',parent});
    }else if(duration<=shortMax+eps){
      if(requireF0&&!backing(t,end,p))continue;
      // Do not treat a tail outside an existing same-pitch event as a
      // fresh independent note just because its onset moved in notation.
      if(baseline.some(n=>n.p===p&&t<n.end+.025&&end>n.t-.025))continue;
      added.push({t,end,p,kind:'short'});
    }
  }
  return added;
}

// Truncate the earlier event at an insertion to keep monophony, without
// inventing a resumed onset after an interruption.
export function spliceRecovered(baseline, added) {
  if(!added.length)return baseline;
  const all=[...baseline.map(n=>({...n})),...added.map(({parent,...n})=>n)].sort((a,b)=>a.t-b.t);
  return all.map((n,i)=>({...n,end:Math.min(n.end,all[i+1]?.t??Infinity)})).filter(n=>n.end>n.t);
}
