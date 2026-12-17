// A held ii7 sometimes masks a dominant pedal. Preserve the upper structure
// and add only the bass note supported by the recording and a repeated move.
export function reviewPedals(doc){
  const {chords,bassNotes,beatsPerBar}=doc;
  if(!bassNotes?.length||beatsPerBar!==4)return chords;
  const candidates=new Map(),counts=new Map();
  let pos=0;
  for(let i=0;i<chords.length-1;i++){
    const c=chords[i],next=chords[i+1];
    if(c.edited||c.root==null||c.q!=='m7'||c.bass!=null||c.ext?.length||next.b-c.b!==4)continue;
    const base=c.root,pedal=(base+5)%12;
    if(next.root!==(base+10)%12||!['maj','maj7','add9','6'].includes(next.q))continue;
    const start=c.b*4;
    while(pos<bassNotes.length&&bassNotes[pos].s+bassNotes[pos].d<=start)pos++;
    let first=0,last=0;
    for(let j=pos;j<bassNotes.length&&bassNotes[j].s<start+16;j++){
      const {s,p,d}=bassNotes[j];
      if(p%12===base)first+=Math.max(0,Math.min(start+8,s+d)-Math.max(start,s));
      if(p%12===pedal)last+=Math.max(0,Math.min(start+16,s+d)-Math.max(start+8,s));
    }
    if(first>=5&&last>=5){
      candidates.set(i,pedal);counts.set(pedal,(counts.get(pedal)||0)+1);
    }
  }
  return chords.flatMap((c,i)=>{
    const bass=candidates.get(i);
    if(bass==null||counts.get(bass)<2)return [c];
    return [c,{...c,b:c.b+2,bass,conf:Math.min(.45,c.conf??1),
      alts:[{root:c.root,q:c.q,bass:null},{root:bass,q:'7sus4',bass:null}]}];
  });
}
