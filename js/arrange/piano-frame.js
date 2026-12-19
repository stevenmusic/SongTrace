// A gentle opening may return at the end. Match structure, not a given
// recording or fixed bar number. Operates on SongTrace score ticks.
import {sameChord} from '../theory/chord.js';

const intro=b=>/^(intro(?:duction)?|前奏)$/i.test(b.section?.label?.trim()||'');
const outro=b=>/^(outro|coda|尾奏|結尾)$/i.test(b.section?.label?.trim()||'');
const role=b=>b.section?.label?.trim();

export function pianoFrame(src,segs,melody){
  const bars=src.bars, frames=new Set();
  if(bars.length<4||(src.bpm??100)>112)return frames;
  const details=bars.map(b=>{
    const start=4*b.start,end=4*b.end;
    const notes=melody.filter(n=>n.s>=start&&n.s<end);
    const binds=segs.filter(s=>s.barTick===start);
    const tiedIn=melody.some(n=>n.s<start&&n.s+n.d>start);
    const calm=end-start>=12&&notes.length<=Math.floor((end-start)/4+1)
      &&notes.filter(n=>n.d<=2).length<=1&&!tiedIn&&binds.length>0
      && binds[0].s===start&&binds.at(-1).e===end
      && binds.every((x,i)=>x.e-x.s>=8&&(!i||x.s===binds[i-1].e));
    return {start,end,notes,binds,calm};
  });
  // Only the first contiguous intro counts as the opening. Empty but
  // harmonized intro bars may still use the gentle texture.
  const beginsIntro=intro(bars[0]);
  const opening=[];
  if(beginsIntro){
    for(let i=0;i<Math.min(8,bars.length-2)&&intro(bars[i]);i++){
      if(!details[i].calm)break;
      opening.push(details[i]);
    }
  }else if(!role(bars[0])&&!role(bars[1])&&details[0].calm&&details[1].calm){
    opening.push(details[0],details[1]);
  }
  if(beginsIntro)for(const bar of opening)frames.add(bar.start);
  // An explicitly labelled intro can begin with chord-only lead-in bars.
  // Anchor to its first melody, but never skip a gap once that melody starts
  // or search later sections for a more convenient match.
  const anchor=beginsIntro?opening.findIndex(d=>d.notes.length>0):0;
  if(anchor<0||anchor+1>=opening.length)return frames;
  const pair=opening.slice(anchor,anchor+2);
  // No "reprise" inferred from two empty chord bars: require an actual
  // melodic gesture in both bars and exact rhythm, pitches (up/down one
  // octave together is allowed), and matching harmony in both.
  if(pair.some(d=>!d.notes.length)||pair.reduce((sum,b)=>sum+b.notes.length,0)<4)return frames;
  const first=Math.max(2,Math.floor(bars.length*.65));
  for(let i=first;i+1<bars.length;i++){
    if(bars.slice(i,i+2).some(b=>role(b)&&!outro(b)))continue;
    const d=[details[i],details[i+1]];
    const shift=(d[0].notes[0]?.p??Infinity)-pair[0].notes[0].p;
    if(![0,-12,12].includes(shift))continue;
    const match=d.every((x,k)=>{
      const y=pair[k];
      return x.calm&&x.end-x.start===y.end-y.start
        &&x.notes.length===y.notes.length&&x.notes.every((n,j)=>
          n.s-x.start===y.notes[j].s-y.start&&n.d===y.notes[j].d&&n.p-y.notes[j].p===shift)
        &&x.binds.length===y.binds.length&&x.binds.every((g,j)=>
          g.s-x.start===y.binds[j].s-y.start&&g.e-x.start===y.binds[j].e-y.start&&sameChord(g.c,y.binds[j].c));
    });
    if(match){
      for(const bar of [...pair,...d])frames.add(bar.start);
      i++;
    }
  }
  return frames;
}
