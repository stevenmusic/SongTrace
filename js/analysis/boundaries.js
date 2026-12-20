import {tickTime} from './melody.js';
import {resample} from './resample.js';

// A short period estimate fills in the time between CREPE frames. Match
// candidate periods on a fixed length window so long lags are not penalized.
function contour(audio,sr,f0){
  const x=resample(audio,sr,8000), count=Math.ceil(x.length/80);
  const pitch=new Float32Array(count),level=new Float32Array(count);
  const correlation=new Float64Array(104);
  for(let i=0;i<count;i++){
    const center=i*80;
    let rms=0;
    for(let j=center-60;j<center+60;j++)rms+=(x[j]||0)**2;
    level[i]=10*Math.log10(rms/120+1e-10);
    if(level[i]<-54||center<240||center+240>=x.length)continue;
    const k=Math.round(i*f0.rate/100),neural=f0.confidence[k]>=.55?f0.pitch[k]:0;
    let highest=0,peak=0;
    for(let lag=9;lag<=103;lag++){
      let a=0,b=0,c=0;
      const start=center-144-(lag>>1);
      for(let j=start;j<start+288;j+=2){
        const u=x[j],v=x[j+lag];
        a+=u*u;b+=v*v;c+=u*v;
      }
      correlation[lag]=2*c/(a+b+1e-10);
    }
    for(let lag=10;lag<103;lag++){
      const v=correlation[lag];
      if(v<.64||v<=correlation[lag-1]||v<correlation[lag+1])continue;
      const target=neural&&Math.abs(69+12*Math.log2(8000/lag/440)-neural)<1;
      const score=v-.001*lag+(target ? .09 : 0);
      if(score>highest){peak=lag;highest=score}
    }
    if(peak){
      const l=correlation[peak-1],r=correlation[peak+1];
      const lag=peak+.5*(l-r)/(l+r-2*correlation[peak]);
      const p=69+12*Math.log2(8000/lag/440);
      if(!neural||Math.abs(neural-p)<1.5)pitch[i]=p;
      else if(f0.confidence[k]>.75)pitch[i]=neural;
    }else if(neural&&f0.confidence[k]>.68)pitch[i]=neural;
  }
  return {pitch,level};
}

export function refineBoundaries(doc,f0,audio,sr,preserveRests=true){
  const {melody,beats}=doc;
  if(!f0?.pitch?.length||!audio?.length||!melody.length)return melody;
  const {pitch,level}=contour(audio,sr,f0);
  const frame=k=>Math.round(tickTime(beats,k)*100);
  const cells=new Map();
  function cell(k){
    if(cells.has(k))return cells.get(k);
    const a=frame(k),b=frame(k+1),counts=new Map();
    let voiced=0;
    for(let j=a;j<b;j++){
      if(!pitch[j])continue;
      const p=Math.round(pitch[j]);
      counts.set(p,(counts.get(p)||0)+1);voiced++;
    }
    const [p,hits]=[...counts].sort((x,y)=>y[1]-x[1])[0]||[0,0];
    const winner=hits>=Math.max(5,.40*(b-a),.58*voiced)?p:0;
    // A brief pitch can straddle a consonant. Require multiple confident
    // CREPE frames before relaxing the local period vote for a vocal stem.
    let support=0,total=0;
    const lo=Math.max(0,Math.ceil(a*f0.rate/100));
    const hi=Math.min(f0.pitch.length,Math.ceil(b*f0.rate/100));
    if(!preserveRests&&p)for(let j=lo;j<hi;j++){
      if(f0.confidence[j]>=.65&&Math.abs(f0.pitch[j]-p)<.62)support++;
      total++;
    }
    const backed=support>=Math.max(3,.5*total);
    const supported=backed&&hits>=.35*(b-a)?p:0;
    const result={winner:winner||supported,backed,voiced,hits,score:q=>(counts.get(q)||0)/Math.max(1,b-a)};
    cells.set(k,result);return result;
  }
  // Measure the fall and subsequent recovery relative to both adjacent vowels.
  function attack(k){
    const at=frame(k),span=Math.min(7,Math.floor((frame(k+1)-at)*.36));
    let dip=0;
    for(let i=at-span;i<=at+span;i++){
      if(i<10||i+10>=level.length)continue;
      const mean=j=>(level[j-1]+level[j]+level[j+1])/3;
      const floor=mean(i);
      const depth=Math.min(mean(i-6),mean(i+6))-floor;
      dip=Math.max(dip,depth-.5*Math.abs(i-at));
    }
    return dip;
  }
  function softAttack(k,p){
    const at=frame(k);
    if(at<12||at+12>=pitch.length)return false;
    for(let j=at-5;j<=at+5;j++){
      if(j<13||j+13>=pitch.length)continue;
      const mean=i=>(level[i-1]+level[i]+level[i+1])/3;
      const dip=Math.min(mean(j-8),mean(j+8))-mean(j);
      if(dip<3.5||level[j]<-50)continue;
      const stable=(a,b)=>pitch.subarray(a,b).filter(x=>Math.abs(x-p)<.8).length>=5;
      if(stable(j-11,j-4)&&stable(j+4,j+11)&&
          Math.min(pitch[j-8],pitch[j+8])-pitch[j]>.12&&Math.abs(pitch[j]-p)<1)return true;
    }
    return false;
  }
  const protectedNote=n=>!n||n.i||n.review||n.l;
  const out=[];
  function append(n,moved,confirmed){
    const last=out.at(-1);
    if(!protectedNote(last)&&!protectedNote(n)&&last.p===n.p&&last.s+last.d===n.s&&!confirmed&&!(preserveRests&&softAttack(n.s,n.p))&&
        ((moved&&attack(n.s)<6)||(attack(n.s)<1.5&&cell(n.s-1).score(n.p)>.8&&cell(n.s).score(n.p)>.8&&(!n.y||!last.y)))){
      last.d+=n.d;
      last.cuts=[...(last.cuts||[]),n.s-last.s,...(n.cuts||[]).map(x=>n.s-last.s+x)];
    }else out.push(n);
  }
  for(let i=0;i<melody.length;i++){
    const n=melody[i],prev=melody[i-1],next=melody[i+1];
    if(protectedNote(n)){out.push({...n});continue}
    const end=n.s+n.d;
    const labels=Array(n.d).fill(n.p);
    for(let k=n.s;k<end;){
      const c=cell(k),p=c.winner;
      if(!p||p===n.p||Math.abs(p-n.p)>5){k++;continue}
      let stop=k+1;
      while(stop<end&&cell(stop).winner===p)stop++;
      const nearLeft=k===n.s&&!protectedNote(prev)&&prev.s+prev.d===k&&prev.p===p;
      const nearRight=stop===end&&!protectedNote(next)&&next.s===end&&next.p===p;
      const whole=k===n.s&&stop===end;
      const distinct=Math.abs(p-n.p)>=2;
      const margin=c.score(p)-c.score(n.p);
      const strong=margin>.42;
      const supported=c.backed&&margin>.22&&!nearLeft&&!nearRight;
      // Keep a slide in its parent note unless a distinct pitch lasts
      // at least 170 ms and the original vowel survives on each inner edge.
      const recover=!preserveRests&&!whole&&distinct&&!nearLeft&&!nearRight&&
        frame(stop)-frame(k)>=17&&((c.score(p)>=.55&&strong)||supported)&&
        (k===n.s||cell(k-1).score(n.p)>.25)&&
        (stop===end||cell(stop).score(n.p)>.25);
      const replace=whole&&((strong&&(distinct||c.score(p)>.72))||
        (n.d===1&&supported));
      const existingEdge=!whole&&n.d>=3&&(
        ((nearLeft||nearRight)&&strong&&attack(k)<5)||
        (strong&&distinct&&stop-k>=2&&attack(k)>5&&attack(stop)>5));
      if(replace||recover||existingEdge)labels.fill(p,k-n.s,stop-n.s);
      k=stop;
    }
    let start=n.s,confirmed=false;
    for(let k=start+1;k<=end;k++){
      const p=labels[k-1-n.s];
      let splitHint=false;
      if(k<end&&labels[k-n.s]===p){
        const hinted=n.cuts?.includes(k-n.s);
        // A long beat can fit a full syllable in one sixteenth. Require
        // an upstream cut plus a local dip and stable pitch on both sides.
        const room=(k-start>=2&&end-k>=2)||(!preserveRests&&frame(k)-frame(start)>=17&&frame(end)-frame(k)>=17);
        if(hinted&&room&&softAttack(k,p))splitHint=true;
        else if(!(attack(k)>=16&&cell(k).voiced>=6&&cell(k-1).score(p)>=.35&&cell(k).score(p)>=.35))continue;
      }
      const part={...n,p,s:start,d:k-start};
      delete part.cuts;
      const hints=n.cuts?.map(x=>x+n.s).filter(x=>x>start&&x<k).map(x=>x-start);
      if(hints?.length)part.cuts=hints;
      append(part,start===n.s&&(p!==n.p||out.at(-1)?.p!==prev?.p),confirmed);
      confirmed=splitHint;
      start=k;
    }
  }
  // Extend only through a voiced cell continuous with the vowel. A silent
  // consonant or a breath at either edge keeps its rest.
  for(let i=0;i<out.length;i++){
    if(preserveRests)break;
    const n=out[i],right=out[i+1];
    if(protectedNote(n)||protectedNote(right))continue;
    const s=n.s+n.d,gap=right.s-s;
    if(gap<1||gap>4)continue;
    const c=cell(s);
    // A short tail can occupy just over half a cell. Require sustained
    // pitch across the boundary and independent support from CREPE.
    const edge=frame(s);
    const connected=edge>=3&&edge+5<=pitch.length&&c.backed&&c.winner===n.p&&c.score(n.p)>.5&&
      attack(s)<9&&
      pitch.subarray(edge-3,edge+5).every(x=>Math.abs(x-n.p)<.85);
    if(connected||(c.winner===n.p&&c.score(n.p)>.65&&attack(s)<5&&cell(s-1).score(n.p)>.5)){
      n.d++;
    }
  }
  // For exposed vocals, estimate the sustained vowel rather than the
  // transition into it. A short consonant may leave a shallow energy dip.
  if(preserveRests){
    const proposals=new Map();
    for(let i=0;i<out.length;i++){
      const n=out[i];
      if(protectedNote(n)||n.d<2)continue;
      const a=frame(n.s),b=frame(n.s+n.d);
      const lo=a+Math.round((b-a)*.20),hi=b-Math.round((b-a)*.15);
      const core=[];
      for(let j=lo;j<hi;j++)if(pitch[j]&&level[j]>-50)core.push(pitch[j]);
      if(core.length>=Math.max(7,(hi-lo)*.65)){
        core.sort((x,y)=>x-y);
        const p=Math.round(core[core.length>>1]);
        if(Math.abs(n.p-p)===1&&core.filter(x=>Math.abs(x-p)<.5).length>=core.length*.65)proposals.set(n,p);
      }
    }
    const changes=[];
    for(let i=0;i<out.length;i++){
      const n=out[i],p=proposals.get(n);
      if(p==null)continue;
      const near=[out[i-1],out[i+1]].filter(m=>m&&!protectedNote(m)&&Math.max(m.s-n.s-n.d,n.s-m.s-m.d)<=1);
      if(near.some(m=>m.p===n.p&&proposals.get(m)!==p))continue;
      if(near.some(m=>(proposals.get(m)??m.p)===p))changes.push([n,p]);
    }
    for(const [n,p] of changes)n.p=p;
  }
  // A grid tick straddling two notes can get assigned to the wrong side.
  for(let i=1;i<out.length;i++){
    const left=out[i-1],right=out[i];
    if(protectedNote(left)||protectedNote(right)||left.s+left.d!==right.s||Math.abs(left.p-right.p)<2)continue;
    const k=right.s;
    // In a full mix, keep eighth-note anchors and confirmed reattacks.
    if(!preserveRests&&k%2===0)continue;
    if(left.cuts?.includes(left.d-1)||right.cuts?.includes(1))continue;
    if(out[i-2]?.p===left.p||out[i+1]?.p===right.p)continue;
    for(const step of [-1,1]){
      const donor=step===1?right:left,receiver=step===1?left:right;
      const tick=step===1?k:k-1,other=tick-step;
      const c=cell(tick);
      if(donor.d<2||c.winner!==receiver.p||c.score(receiver.p)<.60||cell(other).score(receiver.p)<.45||cell(tick+step).score(donor.p)<.4)continue;
      if(attack(k)>6&&attack(k+step)<attack(k))continue;
      left.d+=step;right.s+=step;right.d-=step;
      if(right.cuts)right.cuts=right.cuts.map(x=>x-step);
      break;
    }
  }



  // Keep measured onsets for performance MIDI; the notation stays on the beat grid.
  for(let i=0;i<out.length;i++){
    const n=out[i],prev=out[i-1];
    if(protectedNote(n))continue;
    const at=frame(n.s),end=frame(n.s+n.d);
    const reach=Math.min(14,Math.floor((frame(n.s+1)-at)*.86));
    let best=2.1,start=at;
    for(let j=at-reach;j<=at+reach;j++){
      if(j<6||j+6>=pitch.length||j+4>end)continue;
      let before=0,after=0;
      for(let f=0;f<5;f++){
        if(Math.abs(pitch[j-1-f]-n.p)<.75)before++;
        if(Math.abs(pitch[j+f]-n.p)<.75)after++;
      }
      const rise=Math.min(14,level[j+3]-Math.min(level[j-1],level[j-2],level[j-3]));
      const score=(after-before)*.75+Math.max(0,rise)*.28-.03*Math.abs(j-at);
      if(after>=3&&score>best){best=score;start=j}
    }
    // Include a short voiced approach after a breath only if the target
    // pitch is reached within 120 ms. Keep the notated onset unchanged.
    for(let j=Math.max(6,start-12,at-reach);j<start;j++){
      if(j+5>end||j+5>=pitch.length||!pitch[j]||Math.abs(pitch[j]-n.p)>2)continue;
      if(pitch[j-1]||pitch[j-2]||pitch[j-3])continue;
      if(level[j+3]-Math.min(level[j-1],level[j-2],level[j-3])<3)continue;
      const target=pitch.subarray(j,Math.min(end,j+12));
      if(target.filter(x=>Math.abs(x-n.p)<.75).length<3)continue;
      if(pitch.subarray(j,j+5).filter(x=>x&&Math.abs(x-n.p)<=2).length>=4){start=j;break}
    }
    // Describe the vocal transition, not a recorded guitar technique.
    // Remember both endpoints so later edits invalidate the suggestion.
    if(!protectedNote(prev)&&prev.s+prev.d===n.s&&n.p!==prev.p&&Math.abs(n.p-prev.p)<=5){
      const a=Math.max(frame(prev.s),at-13,0),b=Math.min(end,at+14,pitch.length);
      const direction=Math.sign(n.p-prev.p);
      let first=-1,last=-1,steps=0,voiced=0,backtrack=0;
      for(let f=a;f<b;f++){
        if(!pitch[f])continue;
        voiced++;
        if(first<0&&Math.abs(pitch[f]-prev.p)<.65)first=f;
        if(first<0||last>=0)continue;
        if(Math.abs(pitch[f]-n.p)<.65)last=f;
        else if((pitch[f]-prev.p)*direction>.65&&(n.p-pitch[f])*direction>.65)steps++;
        if(f>a&&pitch[f-1])backtrack+=Math.max(0,(pitch[f-1]-pitch[f])*direction-.1);
      }
      const connected=first>=0&&last>first&&voiced>=.77*(b-a);
      const kind=attack(n.s)>=9?'attack':
        connected&&steps>=3&&backtrack<.8?'glide':
        connected&&attack(n.s)<5?'legato':'';
      if(kind)n.transition={kind,from:prev.s,to:n.s,delta:n.p-prev.p};
    }

    n.onsetGrid=n.s;
    n.onset=Math.max(0,start===at?tickTime(beats,n.s):start/100);
    if(prev&&prev.s+prev.d===n.s&&prev.onset!=null)n.onset=Math.max(n.onset,prev.onset+.045);
  }
  return out;
}

