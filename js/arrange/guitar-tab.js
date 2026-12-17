import {mod12,keyTonicPc,defaultKey,keyLabel} from "../theory/notes.js";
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

// One fixed capo for the whole song, including any later modulation.
export function guitarCapo(key){
  if(!key)return 0;
  const major=mod12(keyTonicPc(key)+(key.mode==='minor'?3:0));
  return Math.min(major,mod12(major-7));
}
export function shapeKey(key,capo){
  return capo?defaultKey(keyTonicPc(key)-capo,key.mode):key;
}
export function shapeChord(c,capo){
  return !capo||c?.root==null?c:{...c,root:mod12(c.root-capo),bass:c.bass==null?null:mod12(c.bass-capo)};
}
export function capoLabel(key,capo){
  return keyLabel(shapeKey(key,capo))+' 調指法'+(capo?' · 移調夾第 '+capo+' 格':' · 不用移調夾');
}

export function arrangeGuitarSolo(doc,{octave=0,maxFret=19}={}){
  const capo=guitarCapo(doc.key),limit=Math.min(maxFret,24-capo);
  const tuning=OPEN.map(p=>p+capo);
  const melody=soloMelody(doc).map(n=>({...n,p:n.p+octave}));
  if(!melody.length)return [];
  const chords=doc.chords||[];
  const changes=chords.filter(c=>c.root!=null);
  const choices=new Map();
  for(const c of changes){
    const list=[];
    for(let string=6;string>=4;string--){
      const open=tuning[string-1],fret=mod12((c.bass??c.root)-open);
      if(fret<=limit)list.push({string,fret,p:open+fret});
    }
    choices.set(c.b*4,list.sort((a,b)=>a.fret-b.fret||a.p-b.p));
  }
  // A bass can start during a sustained melody note or during a rest.
  const compatible=(m,b)=>b.string>m.string&&b.p<m.p&&
    (!b.fret||!m.fret||Math.abs(b.fret-m.fret)<=3);
  const under=n=>changes.filter(c=>n.s<=4*c.b&&4*c.b<n.s+n.d);
  const targets=new Map();
  for(const n of melody){
    const list=under(n).map(c=>choices.get(4*c.b));
    if(!list.length)continue;
    const fits=p=>options(p,limit,tuning).some(m=>list.every(bs=>bs.some(b=>compatible({...m,p},b))));
    // Raise only an otherwise impossible low melody note by an octave.
    if(!fits(n.p)&&fits(n.p+12))n.p+=12;
    targets.set(n.s,list);
  }
  // In empty instrumental measures add chord tones above the thumb line.
  for(const [i,bar] of (doc.bars||[]).entries()){
    const sec=doc.sections?.find(x=>x.startBar<=i&&i<x.endBar);
    if(!['Intro','Interlude','Outro'].includes(sec?.label))continue;
    const end=doc.bars[i+1]??Math.min(bar+doc.beatsPerBar,doc.beats?.length??bar);
    if(end-bar!==doc.beatsPerBar||melody.some(n=>n.s<end*4&&n.s+n.d>bar*4))continue;
    for(let b=bar;b<end;b++){
      const c=chords.findLast(x=>x.b<=b);
      if(c?.root==null||!QUALITIES[c.q]||doc.noMusic?.some(([a,z])=>a<=doc.beats?.[b]&&doc.beats[b]<z))continue;
      const pcs=chordTones(c);
      const pc=pcs[[1,2,0,2][(b-bar)%4]%pcs.length];
      const p=capo+57+mod12(pc-capo-57);
      melody.push({s:b*4,d:4,p,accompaniment:true});
      if(choices.has(b*4))targets.set(b*4,[choices.get(b*4)]);
    }
  }
  melody.sort((a,b)=>a.s-b.s);
  const positionCost=(n,state)=>{
    const m={...state,p:n.p};
    const bass=(targets.get(n.s)||[]).map(bs=>bs.find(b=>compatible(m,b)));
    if(bass.some(b=>!b))return 1000;
    return (state.fret?0:-20)+bass.reduce((sum,b)=>sum+(b.fret?1+b.fret*.15:0),0);
  };
  const line=arrangeGuitarTab(melody,{maxFret:limit,techniques:false,tuning,positionCost});
  const bass=[];
  for(const c of changes){
    const s=c.b*4;
    const m=line.find(n=>n.s<=s&&s<n.s+n.d);
    const b=choices.get(s).find(x=>!m||compatible(m,x));
    if(!b)continue;
    const next=line.find(n=>n.s>s);
    const d=Math.min(4,next?next.s-s:4);
    const finger=!b.fret?0:!m?.fret?1:b.fret===m.fret?m.finger:
      b.fret<m.fret?1:4;
    bass.push({...b,s,d,thumb:true,finger,technique:null});
  }
  return [...line,...bass].sort((a,b)=>a.s-b.s||Number(!!a.thumb)-Number(!!b.thumb))
    .map(n=>({...n,capo}));
}
