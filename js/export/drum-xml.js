import { projectPianoGrid } from './detected-piano-xml.js';
import { splitTicks, typeXML, tempoDirection } from './musicxml.js';
const KIT={kick:['Bass Drum','F',4,36,0],snare:['Snare Drum','C',5,38,0],tom:['Tom','D',5,45,0],cymbal:['Cymbal / Hi-hat','G',5,42,1]};
const order=Object.keys(KIT),id=k=>'P1-'+k;
const esc=x=>String(x).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
export function quantizedDrums(doc,events){
 const {beat}=projectPianoGrid(doc),at=new Map();
 for(const e of events){
  if(!Object.hasOwn(KIT,e.type)||!Number.isFinite(e.t)||e.t<0)continue;
  const k=Math.round(beat(e.t)*4);if(!Number.isSafeInteger(k))continue;
  if(!at.has(k))at.set(k,new Set());at.get(k).add(e.type);
 }
 return at;
}
/** Original-audio hits on the project grid; sample decay is not note duration. */
export function toDrumXML(doc,title,events){
 const {meter,pickup}=projectPianoGrid(doc),at=quantizedDrums(doc,events);
 if(!at.size)throw new Error('沒有可記譜的鼓點');
 const ticks=[...at.keys()].sort((a,b)=>a-b),first=ticks[0],p=pickup*4,bar=meter*4;
 const start=first<0?p+Math.floor((first-p)/bar)*bar:0,end=Math.max(doc.beats.length*4,ticks.at(-1)+1);
 if((end-start)/bar>5000)throw new Error('樂譜太長或拍格無效');
 const out=['<?xml version="1.0" encoding="UTF-8"?>','<score-partwise version="4.0">','<work><work-title>'+esc(title)+'</work-title></work>',
 '<part-list><score-part id="P1"><part-name>Drum Set</part-name>',
 ...order.map(k=>'<score-instrument id="'+id(k)+'"><instrument-name>'+KIT[k][0]+'</instrument-name></score-instrument>'),
 ...order.map(k=>'<midi-instrument id="'+id(k)+'"><midi-channel>10</midi-channel><midi-unpitched>'+(KIT[k][3]+1)+'</midi-unpitched></midi-instrument>'),'</score-part></part-list><part id="P1">'];
 let apos=0,num=1;
 for(let a=start;a<end;){
  const implicit=a===0&&p>0&&start===0,b=implicit?p:a+bar;
  out.push('<measure number="'+(implicit?0:num++)+'"'+(implicit?' implicit="yes"':'')+'>');
  if(a===start){
   out.push('<attributes><divisions>4</divisions><time><beats>'+meter+'</beats><beat-type>4</beat-type></time><clef><sign>percussion</sign></clef><staff-details><staff-lines>5</staff-lines></staff-details></attributes>');
   out.push(tempoDirection(doc));
  }
  let t=a;
  const rests=until=>{
   if(t===a&&until===b){out.push('<note><rest measure="yes"/><duration>'+(b-a)+'</duration><voice>1</voice></note>');t=b;return;}
   for(const d of splitTicks(until-t,t-a,{bar:b-a,rest:true})){out.push('<note><rest/><duration>'+d+'</duration><voice>1</voice>'+typeXML(d)+'</note>');t+=d;}
  };
  while(apos<ticks.length&&ticks[apos]<b){
   const k=ticks[apos++];rests(k);
   const next=Math.min(b,ticks[apos]??b),d=splitTicks(Math.min(next-k,4-(k-a)%4),k-a,{bar:b-a})[0];
   order.filter(x=>at.get(k).has(x)).forEach((x,i)=>{
    const [,step,oct,,cross]=KIT[x];
    out.push('<note>'+(i?'<chord/>':'')+'<unpitched><display-step>'+step+'</display-step><display-octave>'+oct+'</display-octave></unpitched><duration>'+d+'</duration><instrument id="'+id(x)+'"/><voice>1</voice>'+typeXML(d)+(cross?'<notehead>x</notehead>':'')+'</note>');
   });t+=d;
  }
  rests(b);if(b>=end)out.push('<barline location="right"><bar-style>light-heavy</bar-style></barline>');out.push('</measure>');a=b;
 }
 return out.join('\n')+'\n</part></score-partwise>';
}
