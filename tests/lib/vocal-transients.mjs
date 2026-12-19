// Research only. 10 ms windows: full-band RMS and high-frequency emphasis
// (second-difference energy normalized by RMS). Both are relative in dB.
export function transientFeatures(signal,sr){
  const rate=100, level=[], brightness=[];
  for(let k=0;k<Math.ceil(signal.length*rate/sr);k++){
    const a=Math.round(k*sr/rate),b=Math.min(signal.length,Math.round((k+1)*sr/rate));
    let sum=0,diff=0;
    for(let j=a;j<b;j++){
      const x=signal[j],high=j>=2?x-2*signal[j-1]+signal[j-2]:0;
      sum+=x*x;diff+=high*high;
    }
    level.push(10*Math.log10(1e-10+sum/(b-a)));
    brightness.push(10*Math.log10((1e-10+diff/(b-a))/(1e-10+sum/(b-a))));
  }
  return {rate,level,brightness};
}

function median(xs,a,b){
  const ordered=xs.slice(a,b).sort((x,y)=>x-y);
  return ordered[Math.floor(ordered.length/2)];
}

export const repeatSplitWindow=n=>[n.t+.09,n.end-.08];

export function splitVocalTransients(baseline, features, contour, {consonant=true}={}) {
  const {rate,level,brightness}=features;
  if(rate!==100 || level.length!==brightness.length)throw Error('Expected 10 ms transient features');
  if(!contour?.data||!(contour.rate>=25))return baseline;
  const supports=(t,p)=>{
    const midi=(contour.data.charCodeAt(Math.round(t*contour.rate))-256)/10;
    return Math.abs(midi-p)<=.65;
  };
  const stable=(t,p)=>[0,.032,.064].reduce((s,d)=>s+Number(supports(t+d,p)),0)>=2;
  return baseline.flatMap(n=>{
    if(n.end-n.t<.18)return [n];
    const candidates=[], [first,last]=repeatSplitWindow(n);
    for(let k=Math.max(13,Math.ceil(first*rate));
        k<=Math.min(level.length-11,Math.floor(last*rate));k++){
      const t=k/rate;
      if(!stable(t-.13,n.p)||!stable(t+.018,n.p))continue;
      const before=median(level,k-12,k-7),gap=median(level,k-5,k-1);
      const after=median(level,k+2,k+7);
      const dip=Math.min(before,after)-gap;
      const rise=median(level,k,k+3)-median(level,k-3,k);
      if(dip<4 || rise<3 || after< -55)continue;
      // At least two consecutive bright frames; a gain discontinuity can
      // create a single wideband click without a consonant.
      let burst=-Infinity;
      for(let j=k-6;j<k+1;j++)burst=Math.max(burst,Math.min(brightness[j],brightness[j+1]));
      const shape=burst-Math.max(
        median(brightness,k-12,k-7),median(brightness,k+3,k+8));
      if(consonant&&shape<6)continue;
      candidates.push({t,score:dip+rise+(consonant?Math.min(12,shape)/2:0)});
    }
    const chosen=[];
    for(const {t} of candidates.sort((a,b)=>b.score-a.score||a.t-b.t)){
      if(chosen.every(a=>Math.abs(a-t)>=.095))chosen.push(t);
    }
    if(!chosen.length)return [n];
    const cuts=[n.t,...chosen.sort((a,b)=>a-b),n.end];
    return cuts.slice(0,-1).map((t,i)=>({...n,t,end:cuts[i+1],...(i?{inserted:true}:{})}));
  });
}
