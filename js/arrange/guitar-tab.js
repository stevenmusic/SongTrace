import {chordTones,QUALITIES} from '../theory/chord.js';
import {soloMelody} from './solo.js';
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
  if(n.accompaniment||prev.accompaniment)return null;
  if(a.string!==b.string||prev.s+prev.d!==n.s)return null;
  const delta=b.fret-a.fret, span=Math.abs(delta);
  if(!span)return null; // repeat attacks are not legato ornaments
  const t=n.transition;
  const kind=t&&t.from===prev.s&&t.to===n.s&&t.delta===delta?t.kind:null;
  if(kind==='attack')return null;
  if(kind==='glide')return a.fret&&b.fret&&a.finger===b.finger&&span<=5?'slide':null;
  if(span<=4&&a.position===b.position&&(kind==='legato'||Math.min(prev.d,n.d)<=2)) {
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
  if(kind)cost-=n.transition?.kind==='glide'?1.1:kind==='slide'?.32:.27;
  return cost;
}
/** Find a minimum-cost path across strings, hand positions and left fingers.
 * Accepts the score's monophonic melody in sixteenth-note ticks. Unplayable
 * pitches/overlaps are marked, not transposed, and interrupt the finger path.
 * No timing deviation is introduced. The technique belongs to its arrival note.
 */
export function arrangeGuitarTab(notes,{maxFret=20,techniques=true,tuning=OPEN,positionCost=null}={}) {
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
      costs[j]=intrinsic(x)+(positionCost?.(n,x)??0)+(prior?best:0);back[j]=index;
    });
    rows.push({n,i,states,costs,back});
  }
  flush();
  return result;
}

// Thumb notes share the lead's attack and release. Never interrupt a
// legato figure, span a chord change or borrow the melody's string/finger.
export function arrangeGuitarSolo(doc,settings={}){
  const {octave=0,maxFret=19,techniques=true}=settings;
  const melody=soloMelody(doc).map(n=>({...n,p:n.p+octave}));

  const chords=doc.chords||[];
  // Only arrange a broken chord when a whole instrumental bar lacks
  // a detected tune. Never fill a vocal pause or add to the source score.
  if(melody.length)for(const [i,bar] of (doc.bars||[]).entries()){
    const sec=doc.sections?.find(x=>x.startBar<=i&&i<x.endBar);
    if(!['Intro','Interlude','Outro'].includes(sec?.label))continue;
    const end=doc.bars[i+1]??Math.min(bar+doc.beatsPerBar,doc.beats?.length??bar);
    if(end-bar!==doc.beatsPerBar||melody.some(n=>n.s<end*4&&n.s+n.d>bar*4))continue;
    for(let b=bar;b<end;b++){
      if(doc.noMusic?.some(([a,z])=>a<=doc.beats?.[b]&&doc.beats[b]<z))continue;
      const c=chords.findLast(x=>x.b<=b);
      if(c?.root==null||!QUALITIES[c.q])continue;
      const pcs=chordTones(c);
      const pattern=[0,2,1,2],index=b-bar;
      const pc=index===0||c.b===b?(c.bass??c.root):pcs[pattern[index%4]%pcs.length];
      const floor=index===0||c.b===b?40:55;
      const p=floor+(pc-floor%12+12)%12;
      melody.push({s:b*4,d:4,p,accompaniment:true});
    }
  }
  melody.sort((a,b)=>a.s-b.s);
  // Prefer melody positions that leave a playable bass on the strong beat.
  const targets=new Map();
  for(const n of melody){
    if(n.accompaniment||n.s%4!==0)continue;
    const beat=n.s/4,bar=doc.bars?.findLast(b=>b<=beat)??0;
    const c=chords.findLast(x=>x.b<=beat);
    if(c?.root==null||chords.some(x=>x.b>beat&&4*x.b<n.s+n.d))continue;
    const change=beat===bar||beat===c.b;
    if(!change&&((beat-bar)!==2||doc.beatsPerBar<4))continue;
    const root=c.bass??c.root;
    const fifth=(c.root+7)%12;
    const tones=!change&&c.bass==null&&!/dim|aug|b5|#5|ø|°/.test(c.q||'')?[fifth,root]:[root];
    targets.set(n.s,tones);
  }
  function choose(n,prev,next){
    const tones=targets.get(n.s);
    if(!tones||n.unplayable)return null;
    let best=null;
    for(const [rank,pc] of tones.entries())for(let string=6;string>=Math.max(4,n.string+1);string--){
      const open=OPEN[string-1],fret=(pc-open%12+12)%12,p=open+fret;
      if(fret>maxFret||p>54||p>n.p-5)continue;
      const finger=fret?fret-n.position+1:0;
      if(fret&&(finger<1||finger>4||finger===n.finger))continue;
      if(fret&&n.technique&&(prev?.finger===finger||prev?.position!==n.position))continue;
      if(fret&&next?.technique&&(next.finger===finger||next.position!==n.position))continue;
      if(fret&&n.d===1&&n.fret&&Math.abs(fret-n.fret)>2)continue;
      const cost=rank*4+(fret?1:0)+fret*.2+(6-string)*.24;
      if(!best||cost<best.cost)best={cost,note:{s:n.s,d:n.d,p,fret,string,finger,thumb:true}};
    }
    return best?.note;
  }
  const positionCost=(n,state)=>targets.has(n.s)&&!choose({...n,...state}) ? .52 : 0;
  const line=arrangeGuitarTab(melody,{maxFret,techniques,positionCost});
  for(const [i,n] of line.entries()){
    const bass=choose(n,line[i-1],line[i+1]);
    if(bass)n.thumbNote=bass;
  }
  return line;
}
