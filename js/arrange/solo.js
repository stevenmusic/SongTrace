// Both solo scores share one lead. A detected instrumental fill may only
// occupy complete vocal-free measures, never an isolated breath or a pickup.
export function soloMelody(doc){
  const notes=doc.melody||[], bars=doc.bars||[];
  if(!notes.some(n=>n.i)||!bars.length)return notes;
  const index=s=>bars.findLastIndex(b=>4*b<=s);
  const sung=new Set();
  for(const n of notes)if(!n.i){
    for(let i=index(n.s);i<=index(n.s+n.d-1);i++)sung.add(i);
  }
  return notes.filter(n=>{
    if(!n.i)return true;
    for(let i=index(n.s);i<=index(n.s+n.d-1);i++)if(sung.has(i))return false;
    return true;
  });
}
