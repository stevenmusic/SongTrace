// Lead guitar arrangement suggestions; this does not identify recorded technique.
// Strings are numbered from the highest E (1) to the lowest E (6).
const OPEN = [64, 59, 55, 50, 45, 40];
function options(p, limit, tuning) {
  const out = [];
  tuning.forEach((open,i)=>{
    const fret=p-open;
    if(fret<0||fret>limit)return;
    if(!fret){
      for(let position=1;position<=limit;position++)out.push({string:i+1,fret,finger:0,position});
    } else for(let finger=1;finger<=4&&finger<=fret;finger++)
      out.push({string:i+1,fret,finger,position:fret-finger+1});
  });
  return out;
}
function link(a,b,prev,n) {
  if(a.string!==b.string||prev.s+prev.d!==n.s)return null;
  const delta=b.fret-a.fret, span=Math.abs(delta);
  if(!span)return null; // repeat attacks are not legato ornaments
  if(span<=4&&a.position===b.position&&Math.min(prev.d,n.d)<=2) {
    if(delta>0&&b.finger>a.finger)return 'hammer-on';
    if(delta<0&&a.finger>b.finger)return 'pull-off';
  }
  if(span>=3&&span<=5&&a.finger>0&&a.finger===b.finger&&prev.d>=2&&n.d>=2)return 'slide';
  return null;
}
const intrinsic = x => .052*x.fret + .021*(x.position-1) + (x.finger===4?.12:0) + (x.fret===0?.07:0);
function step(a,b,prev,n,techniques) {
  const gap=n.s-prev.s-prev.d;
  const move=Math.abs(a.position-b.position);
  const string=Math.abs(a.string-b.string);
  const kind=techniques?link(a,b,prev,n):null;
  let cost=string*.37 + Math.max(0,string-1)*.24;
  if(gap>=2) cost*=.45;
  cost+=move*((!a.fret||gap>=2)?.25:kind==='slide'?.29:.91);
  if(prev.d<=1&&gap===0&&move>2)cost+=(move-2)*.66;
  // Legato is a tiebreaker, not a reason for awkward leaps.
  if(kind)cost-=kind==='slide'?.32:.27;
  return cost;
}
/** Find a minimum-cost path across strings, hand positions and left fingers.
 * Accepts the score's monophonic melody in sixteenth-note ticks. Unplayable
 * pitches/overlaps are marked, not transposed, and interrupt the finger path.
 * No timing deviation is introduced. The technique belongs to its arrival note.
 */
export function arrangeGuitarTab(notes,{maxFret=20,techniques=true,tuning=OPEN}={}) {
  const limit=Number.isInteger(maxFret)?Math.max(1,Math.min(24,maxFret)):20;
  const sorted=notes.map((n,i)=>({n,i})).sort((a,b)=>a.n.s-b.n.s||a.i-b.i);
  const result=new Array(notes.length), rows=[];
  function flush() {
    if(!rows.length)return;
    let at=0;
    const last=rows.at(-1).costs;
    for(let j=1;j<last.length;j++)if(last[j]<last[at])at=j;
    for(let j=rows.length-1;j>=0;j--) {
      const row=rows[j], state=row.states[at], back=row.back[at];
      const prev=rows[j-1];
      const technique=techniques&&prev?link(prev.states[back],state,prev.n,row.n):null;
      result[row.i]={...row.n,...state,technique,unplayable:false};
      at=back;
    }
    rows.length=0;
  }
  let end=-Infinity;
  for(const {n,i} of sorted) {
    const valid=Number.isFinite(n.s)&&Number.isFinite(n.d)&&n.d>0&&Number.isInteger(n.p);
    const states=valid?options(n.p,limit,tuning):[];
    const overlap=valid&&n.s<end;
    if(valid)end=Math.max(end,n.s+n.d);
    if(!states.length||overlap){
      flush();
      result[i]={...n,string:null,fret:null,finger:null,position:null,technique:null,unplayable:true,
        reason:!valid?'invalid-note':overlap?'overlap':'out-of-range'};
      continue;
    }
    const prev=rows.at(-1);
    if(prev&&n.s-prev.n.s-prev.n.d>=8)flush();
    const prior=rows.at(-1), costs=[],back=[];
    states.forEach((x,j)=>{
      let best=Infinity,index=0;
      if(prior)prior.states.forEach((y,k)=>{
        const c=prior.costs[k]+step(y,x,prior.n,n,techniques);
        if(c<best){best=c;index=k;}
      });
      costs[j]=intrinsic(x)+(prior?best:0);back[j]=index;
    });
    rows.push({n,i,states,costs,back});
  }
  flush();
  return result;
}
