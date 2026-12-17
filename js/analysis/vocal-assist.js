import {tickTime,timeToTick,MIDI_LO,MIDI_HI} from './melody.js';

// A neural frame is evidence for a pitch, never a command to insert a note.
// Keep the original beat grid, articulation and non-vocal events.
export function assistVocals(doc,track,curve,audio,sr=22050){
  const {beats,melody}=doc;
  if(!track?.fromVocals||!curve?.times?.length||!melody.length)return melody;
  const {frame,onset,times}=curve;
  const cells=new Map();
  for(let i=0;i<times.length;i++){
    const tick=timeToTick(beats,times[i]),k=Math.floor(tick);
    if(k<0||tick-k<.08||tick-k>.95)continue;
    if(!cells.has(k))cells.set(k,{count:0,votes:new Map()});
    const cell=cells.get(k);
    cell.count++;
    const raw=track.pitch[Math.round(times[i]*track.rate)];
    let f0=raw-track.tuning;
    if(!raw){
      if(!audio)continue;
      // The tracker can gate out quiet vowels. Check the neural candidate
      // directly against periodicity of the separated waveform.
      const row=frame.subarray(i*88,i*88+88);
      const top=Math.max(...row);
      if(top<.36)continue;
      f0=row.indexOf(top)+21;
      if(f0<MIDI_LO||f0>MIDI_HI)continue;
      const lag=sr/(440*2**((f0-69)/12));
      const center=Math.round(times[i]*sr),width=Math.round(.022*sr);
      if(center<width||center+width+2*lag>=audio.length)continue;
      const corr=delay=>{
        let a=0,b=0,c=0;
        for(let j=center-width;j<center+width;j+=2){
          const x=audio[j],y=audio[j+Math.round(delay)];
          a+=x*x;b+=y*y;c+=x*y;
        }
        return c/Math.sqrt(a*b+1e-12);
      };
      const score=corr(lag);
      if(score<.72||score<corr(lag/2)+.12||score<corr(2*lag)-.09)continue;
    }
    const p=Math.round(f0);
    if(p<MIDI_LO||p>MIDI_HI||Math.abs(f0-p)>.45)continue;
    const index=i*88+p-21;
    const strength=frame[index];
    if(strength<.26||strength<Math.max(frame[index-1],frame[index+1]))continue;
    if(!cell.votes.has(p))cell.votes.set(p,{p,n:0,sum:0,attack:0});
    const v=cell.votes.get(p);
    v.n++;v.sum+=strength;
    v.attack=Math.max(v.attack,onset[index],onset[index-88]||0,onset[index-176]||0);
  }
  function support(s,d,extension=false){
    let count=0;
    const totals=new Map();
    for(let k=s;k<s+d;k++){
      const cell=cells.get(k);
      if(!cell)continue;
      count+=cell.count;
      for(const v of cell.votes.values()){
        const a=totals.get(v.p)||{p:v.p,n:0,sum:0,attack:0};
        a.n+=v.n;a.sum+=v.sum;a.attack=Math.max(a.attack,v.attack);
        totals.set(v.p,a);
      }
    }
    const best=[...totals.values()].sort((a,b)=>b.n-a.n)[0];
    if(!best||best.n<(extension?4:6)||best.n/count<(extension ? .35 : .53)||best.sum/best.n<.42)return null;
    return best;
  }
  const out=[];
  for(const [i,n] of melody.entries()){
    if(n.i||n.review){out.push(n);continue}
    const v=support(n.s,n.d);
    const prev=out.at(-1),next=melody[i+1];
    const duplicate=p=>prev&&prev.s+prev.d===n.s&&prev.p===p||next&&n.s+n.d===next.s&&next.p===p;
    const note=v&&Math.abs(v.p-n.p)<=5&&v.p!==n.p&&!duplicate(v.p)?{...n,p:v.p}:n;
    out.push(note);
    // Look inside long rests and sustained notes. Require a stable contour
    // and a separate onset, with stronger evidence for an isolated sixteenth.
    if(next?.i||next?.review)continue;
    const end=n.s+n.d,limit=Math.min(next?.s??(beats.length-1)*4,end+12,(beats.length-1)*4);
    for(let s=end;s<limit;){
      const v=support(s,1);
      if(!v){s++;continue}
      let e=s+1;
      while(e<limit&&support(e,1,true)?.p===v.p)e++;
      const duration=tickTime(beats,e)-tickTime(beats,s);
      const prior=out.at(-1);
      if(duration>=.105&&v.attack>=.38&&(e-s>1||v.n>=7&&v.sum/v.n>=.5)&&
          (s>prior.s+prior.d||v.p!==prior.p)&&(e!==next?.s||v.p!==next?.p)&&
          Math.max(Math.abs(note.p-v.p),Math.abs((next?.p??v.p)-v.p))<=9)
        {
          // A one-cell approach by semitone often belongs to the next vowel.
          if(prior!==note&&prior.s+prior.d===s&&prior.d===1&&Math.abs(prior.p-v.p)===1){
            if(e-s>1)out[out.length-1]={s:s-1,d:e-s+1,p:v.p};
            else prior.d++;
          }else out.push({s,d:e-s,p:v.p});
        }
      s=e;
    }
  }
  // Revisit boundaries snapped to a full beat when a neighboring vowel
  // clearly extends into the next grid cell. Never split repeated pitches.
  const result=[];
  for(let i=0;i<out.length;i++){
    let note=out[i];
    const left=result.at(-1),right=out[i+1];
    if(!note.i&&!note.review&&note.d>=2){
      const start=support(note.s,1);
      if(start&&left&&left.d>=2&&!left.i&&!left.review&&left.s+left.d===note.s&&
         left.p===start.p&&left.p!==note.p&&support(note.s+1,1)?.p===note.p){
        result[result.length-1]={...left,d:left.d+1};
        note={...note,s:note.s+1,d:note.d-1};
      }
      const tail=support(note.s+note.d-1,1);
      if(note.d>=2&&tail&&right&&!right.i&&!right.review&&note.s+note.d===right.s&&
        right.p===tail.p&&right.p!==note.p&&support(note.s+note.d-2,1)?.p===note.p){
        out[i+1]={...right,s:right.s-1,d:right.d+1};
        note={...note,d:note.d-1};
      }
      if(note.d>=3){
        for(let j=0;j<note.d;j++){
          const v=support(note.s+j,1);
          if(!v||v.p===note.p||Math.abs(v.p-note.p)>5||v.attack<.48)continue;
          let stop=j+1;
          while(stop<note.d&&support(note.s+stop,1)?.p===v.p)stop++;
          if(stop-j===note.d||stop-j<2||j>0&&stop<note.d||j===0&&left?.p===v.p||stop===note.d&&right?.p===v.p)continue;
          if(j===0){
            result.push({s:note.s,p:v.p,d:stop});
            note={...note,s:note.s+stop,d:note.d-stop};
          }else{
            result.push({...note,d:j});
            note={s:note.s+j,p:v.p,d:stop-j};
          }
          break;
        }
      }
    }
    result.push(note);
  }
  return result;
}

