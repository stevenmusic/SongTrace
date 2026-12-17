// Ordered one-to-one pitch-aware onset matching. Maximize number of matches,
// then minimize sum of absolute timing error; repeated notes cannot double-match.
export function matchOnsets(reference, prediction, tolerance=.05, pitchTolerance=.5, accept=()=>true) {
  const r=reference.slice().sort((a,b)=>a.t-b.t), p=prediction.slice().sort((a,b)=>a.t-b.t);
  const n=r.length,m=p.length,w=m+1, count=new Uint32Array((n+1)*w), error=new Float64Array(count.length), path=new Uint8Array(count.length);
  for(let i=1;i<=n;i++) for(let j=1;j<=m;j++){
    const idx=i*w+j;
    let best=idx-w, action=1;
    if(count[idx-1]>count[best] || count[idx-1]===count[best]&&error[idx-1]<error[best]) {best=idx-1;action=2;}
    count[idx]=count[best];error[idx]=error[best];path[idx]=action;
    const d=Math.abs(r[i-1].t-p[j-1].t), prev=idx-w-1;
    if(d<=tolerance+1e-9 && Math.abs(r[i-1].p-p[j-1].p)<=pitchTolerance+1e-9 && accept(r[i-1],p[j-1]) &&
       (count[prev]+1>count[idx] || count[prev]+1===count[idx]&&error[prev]+d<error[idx])){
      count[idx]=count[prev]+1;error[idx]=error[prev]+d;path[idx]=3;
    }
  }
  const pairs=[];
  let i=n,j=m;
  while(i&&j){
    const step=path[i*w+j];
    if(step===3){pairs.push({ref:r[--i],pred:p[--j]});}
    else if(step===1)i--;else j--;
  }
  pairs.reverse();
  return {ref:n,pred:m,matched:pairs.length,pairs};
}
export function onsetStats(reference,prediction) {
  const strict=matchOnsets(reference,prediction,.05), medium=matchOnsets(reference,prediction,.10), broad=matchOnsets(reference,prediction,.20);
  const offsets=broad.pairs.map(({ref,pred})=>1000*(pred.t-ref.t));
  const repeat=reference.filter(n=>n.repeat);
  return {ref:strict.ref,pred:strict.pred,hit50:strict.matched,hit100:medium.matched,hit200:broad.matched,
    repeatRef:repeat.length,repeatHit50:strict.pairs.filter(x=>x.ref.repeat).length,
    repeatHit200:broad.pairs.filter(x=>x.ref.repeat).length,
    offsets};
}

// Boundary metrics use one-to-one matching again with the release tolerance,
// rather than counting only the best-onset pairs (which may not be best for releases).
export function boundaryStats(reference,prediction) {
  const r=reference.filter(n=>Number.isFinite(n.end)&&n.end>n.t);
  const p=prediction.filter(n=>Number.isFinite(n.end)&&n.end>n.t);
  const starts=matchOnsets(r,p);
  const both=matchOnsets(r,p,.05,.5,(a,b)=>Math.abs(a.end-b.end)<=Math.max(.05,.2*(a.end-a.t))+1e-9);
  const repeats=notes=>notes.slice().sort((a,b)=>a.t-b.t).filter((n,i,ns)=>
    i&&Math.abs(n.p-ns[i-1].p)<=.5&&n.t-ns[i-1].end<=.25);
  const repeated=matchOnsets(repeats(r),repeats(p));
  const matched=new Set(starts.pairs.map(x=>x.pred));
  const heldFalse=repeats(p).filter(n=>!matched.has(n)&&r.some(q=>Math.abs(q.p-n.p)<=.5&&n.t>q.t+.10&&n.t<q.end-.06)).length;
  return {ref:r.length,pred:p.length,hit50:starts.matched,onsetOffset:both.matched,
    repeatRef:repeated.ref,repeatPred:repeated.pred,repeatHit50:repeated.matched,heldFalse,
    startMs:starts.pairs.map(x=>1000*(x.pred.t-x.ref.t)),releaseMs:starts.pairs.map(x=>1000*(x.pred.end-x.ref.end))};
}
