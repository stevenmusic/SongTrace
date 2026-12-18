import {shapeKey,shapeChord,capoLabel} from '../arrange/guitar-tab.js';
import {keyFifths} from '../theory/notes.js';
import {exportBars} from '../model/project.js';
import { harmonyXML, pitchXML, splitTicks, typeXML, tempoDirection } from './musicxml.js';

const escape = s => String(s).replace(/[&<>]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;' })[c]);
const tuning = [['E',2],['A',2],['D',3],['G',3],['B',3],['E',4]].map(([p,o],i) =>
  `<staff-tuning line="${i+1}"><tuning-step>${p}</tuning-step><tuning-octave>${o}</tuning-octave></staff-tuning>`).join('');
const effect = {'hammer-on':'H','pull-off':'P','slide':''};

export function toGuitarTabXML(ed, title, notes) {
  if (!notes.length || notes.some(n => n.unplayable)) throw new Error('有音符超出可用指板範圍');
  if(notes[0].capo!=null)return soloXML(ed,title,notes);
  const {doc} = ed, meter = doc.beatsPerBar;
  notes = notes.slice().sort((a,b)=>a.s-b.s);
  if (!Number.isInteger(meter) || meter<1 || !doc.bars?.length ||
      notes.some((n,i)=>!Number.isInteger(n.s)||!Number.isInteger(n.d)||n.d<1||
        (i && notes[i-1].s+notes[i-1].d>n.s))) throw new Error('音符或拍格無法匯出');
  let bars=doc.bars.map((start,index)=>({index,start,end:doc.bars[index+1]??start+meter}));
  const pickupStart=Math.min(0,notes[0].s/4);
  if(bars[0].start>pickupStart) bars.unshift({index:-1,start:pickupStart,end:bars[0].start,pickup:true});
  const lastNoteEnd = notes.at(-1).s + notes.at(-1).d;
  // Match the piano export's visible bars, without dropping edited pickups.
  if(ed.displayBars){
    const visible=exportBars(ed);
    if(visible.length&&visible[0].start*4<=notes[0].s&&visible.at(-1).end*4>=lastNoteEnd)bars=visible;
  }
  const last = bars.at(-1);
  // Do not silently discard a release past the last measured beat.
  if(!last.pickup)bars[bars.length-1] = {...last,end:Math.max(last.end,last.start+meter)};
  while (bars.at(-1).end*4 < lastNoteEnd) {
    const start=bars.at(-1).end;
    bars.push({start,end:start+meter,index:bars.at(-1).index+1});
  }
  const out = ['<?xml version="1.0" encoding="UTF-8"?>',
    '<score-partwise version="4.0">', `<work><work-title>${escape(title)}</work-title></work>`,
    '<part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list><part id="P1">'];
  const validEdge = (a,b) => a && b && a.s+a.d===b.s && a.string===b.string &&
    Object.hasOwn(effect,b.technique) && a.s>=bars[0].start*4;
  let cursor=0, num=1, prevMeter=0,prevKey=null;
  for (const [idx,bar] of bars.entries()) {
    const a=bar.start*4,b=bar.end*4, length=bar.pickup?meter:bar.end-bar.start;
    out.push(`<measure number="${bar.pickup?0:num++}"${bar.pickup?' implicit="yes"':''}>`);
    const key=ed.keyAtBeat?.(bar.start)??doc.key;
    const keyTag='<key><fifths>'+keyFifths(key)+'</fifths><mode>'+key.mode+'</mode></key>';
    if (!idx || length!==prevMeter||keyTag!==prevKey) {
      out.push('<attributes>'+(!idx?'<divisions>4</divisions>':'')+(keyTag!==prevKey?keyTag:'')+
        (!idx||length!==prevMeter?`<time><beats>${length}</beats><beat-type>4</beat-type></time>`:'')+
        (!idx?`<staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>TAB</sign><line>5</line></clef><staff-details number="2"><staff-lines>6</staff-lines>${tuning}</staff-details><transpose number="1"><diatonic>0</diatonic><chromatic>0</chromatic><octave-change>-1</octave-change></transpose>`:'')+'</attributes>');
    }
    prevKey=keyTag;prevMeter=length;
    if (!idx) out.push(tempoDirection(doc));
    const standard=[], tab=[];
    let t=a;
    const restTo = e => {
      for (const d of splitTicks(e-t,t-a,{bar:b-a,rest:true})) {
        const rest = `<note><rest/><duration>${d}</duration><voice>`;
        standard.push(rest+`1</voice>${typeXML(d)}<staff>1</staff></note>`);
        tab.push(rest+`2</voice>${typeXML(d)}<staff>2</staff></note>`);
        t+=d;
      }
    };
    while(cursor<notes.length && notes[cursor].s+notes[cursor].d<=a) cursor++;
    for(let i=cursor;i<notes.length && notes[i].s<b;i++){
      const n=notes[i], start=Math.max(t,n.s), end=Math.min(b,n.s+n.d);
      if(end<=start) continue;
      restTo(start);
      for(const d of splitTicks(end-start,start-a,{bar:b-a})){
        const tieIn=t>n.s, tieOut=t+d<n.s+n.d;
        const tech=[];
        let links='';
        const link=(kind,type)=> {
          const tag=`<${kind} number="1" type="${type}">${type==='start'?effect[kind]:''}</${kind}>`;
          if(kind==='slide') links+=tag; else tech.push(tag);
        };
        if(!tieIn && validEdge(notes[i-1],n)) link(n.technique,'stop');
        if(!tieOut && validEdge(n,notes[i+1])) link(notes[i+1].technique,'start');
        const ties=(tag)=>(tieIn?`<${tag} type="stop"/>`:'')+(tieOut?`<${tag} type="start"/>`:'');
        const chord=ed.chordAt?.(Math.floor(n.s/4));
        const fingering=n.finger && !tieIn ? `<fingering>${n.finger}</fingering>` : '';
        const span = `<duration>${d}</duration>`+ties('tie');
        const standardNotations = ties('tied')+(fingering?`<technical>${fingering}</technical>`:'');
        standard.push('<note>'+pitchXML(n.p+12,key,chord)+span+'<voice>1</voice>'+typeXML(d)+'<staff>1</staff>'+
          (standardNotations?`<notations>${standardNotations}</notations>`:'')+'</note>');
        tab.push('<note dynamics="0">'+pitchXML(n.p,key,chord)+`<duration>${d}</duration>`+ties('tie')+
          '<voice>2</voice>'+typeXML(d)+'<stem>none</stem><staff>2</staff><notations>'+ties('tied')+links+
          `<technical>${fingering}${tech.join('')}<string>${n.string}</string><fret>${n.fret}</fret></technical></notations></note>`);
        const bass=n.thumbNote;
        if(bass){
          const tag='<note><chord/>'+pitchXML(bass.p+12,key,chord)+span;
          standard.push(tag+'<voice>1</voice>'+typeXML(d)+'<staff>1</staff><notations>'+ties('tied')+'</notations></note>');
          tab.push('<note dynamics="0"><chord/>'+pitchXML(bass.p,key,chord)+span+
            '<voice>2</voice>'+typeXML(d)+'<stem>none</stem><staff>2</staff><notations>'+ties('tied')+
            '<technical><string>'+bass.string+'</string><fret>'+bass.fret+'</fret></technical></notations></note>');
        }
        t+=d;
      }
    }
    restTo(b);
    out.push(...standard, `<backup><duration>${b-a}</duration></backup>`, ...tab, '</measure>');
  }
  return out.join('\n')+'\n</part></score-partwise>';
}
// Two independent voices on the staff. TAB shows only fret attacks.
function soloXML(ed,title,notes){
  const {doc}=ed,capo=notes[0].capo;
  const visible=ed.displayBars?exportBars(ed):doc.bars.map((start,i)=>({start,end:doc.bars[i+1]??start+doc.beatsPerBar,num:i+1}));
  const label=capoLabel(doc.key,capo);
  // A written scale step and the separate octave change keep readers that
  // require both interval components from rejecting the guitar staff.
  const letter=k=>'CDEFGAB'.indexOf(k.tonic[0]);
  const capoSteps=(letter(doc.key)-letter(shapeKey(doc.key,capo))+7)%7;
  const out=['<?xml version="1.0" encoding="UTF-8"?>',
    '<score-partwise version="4.0"><work><work-title>'+escape(title+' · '+label)+'</work-title></work>',
    '<part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list><part id="P1">'];
  let priorKey='',priorMeter=0;
  const tabPitch=n=>n.p-capo;
  for(const [index,bar] of visible.entries()){
    const a=bar.start*4,b=bar.end*4;
    const key=shapeKey(ed.keyAtBeat?.(bar.start)??doc.key,capo);
    const meter=bar.pickup?doc.beatsPerBar:bar.end-bar.start;
    const keyTag='<key><fifths>'+keyFifths(key)+'</fifths><mode>'+key.mode+'</mode></key>';
    out.push('<measure number="'+bar.num+'"'+(bar.pickup?' implicit="yes"':'')+'>');
    if(!index||priorKey!==keyTag||priorMeter!==meter){
      out.push('<attributes>',index?'':'<divisions>4</divisions>',priorKey===keyTag?'':keyTag,
        priorMeter===meter?'':'<time><beats>'+meter+'</beats><beat-type>4</beat-type></time>');
      if(!index)out.push('<staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>TAB</sign><line>5</line></clef>',
        '<staff-details number="2"><staff-lines>6</staff-lines>'+tuning+(capo?'<capo>'+capo+'</capo>':'')+'</staff-details>',
        '<transpose number="1"><diatonic>'+capoSteps+'</diatonic><chromatic>'+capo+'</chromatic><octave-change>-1</octave-change></transpose>');
      out.push('</attributes>');
      priorKey=keyTag;priorMeter=meter;
    }
    if(!index)out.push(tempoDirection(doc));
    const events=notes.filter(n=>n.s<b&&n.s+n.d>a);
    const backup='<backup><duration>'+(b-a)+'</duration></backup>';
    const localChord=s=>shapeChord(ed.chordAt?.(Math.floor(s/4)),capo);
    for(const voice of [1,2]){
      const lower=voice===2;
      let t=a;
      const rest=e=>{
        if(e===t)return;
        for(const d of splitTicks(e-t,t-a,{bar:b-a,rest:true})){
          out.push('<note'+(lower?' print-object="no"':'')+'><rest/><duration>'+d+'</duration><voice>'+voice+'</voice>'+typeXML(d)+'<staff>1</staff></note>');
          t+=d;
        }
      };
      if(lower)out.push(backup);
      for(const n of events.filter(n=>!!n.thumb===lower)){
        rest(Math.max(n.s,a));
        const chord=localChord(n.s);
        if(lower&&chord?.root!=null&&n.s>=a)out.push(harmonyXML(chord,key));
        for(const d of splitTicks(Math.min(n.s+n.d,b)-t,t-a,{bar:b-a})){
          const ties=tag=>(t>n.s?'<'+tag+' type="stop"/>':'')+(t+d<n.s+n.d?'<'+tag+' type="start"/>':'');
          out.push('<note>'+pitchXML(tabPitch(n)+12,key,chord)+'<duration>'+d+'</duration>'+ties('tie')+
            '<voice>'+voice+'</voice>'+typeXML(d)+'<stem>'+(lower?'down':'up')+'</stem><staff>1</staff>'+
            (ties('tied')?'<notations>'+ties('tied')+'</notations>':'')+'</note>');
          t+=d;
        }
      }
      rest(b);
    }
    out.push(backup);
    const starts=[...new Set([a,...events.filter(n=>n.s>=a).map(n=>n.s),b])];
    for(let i=0;i<starts.length-1;i++){
      const t=starts[i],d=starts[i+1]-t,group=events.filter(n=>n.s===t);
      const type=[1,2,3,4,6,7,8,12,14,16].includes(d)?typeXML(d):'';
      const time='<duration>'+d+'</duration><voice>3</voice>'+type+'<stem>none</stem><staff>2</staff>';
      if(!group.length)out.push('<note print-object="no"><rest/>'+time+'</note>');
      group.forEach((n,j)=>out.push('<note dynamics="0">'+(j?'<chord/>':'')+
        pitchXML(tabPitch(n),key,localChord(n.s))+time+
        '<notations><technical><string>'+n.string+'</string><fret>'+n.fret+'</fret></technical></notations></note>'));
    }
    out.push('</measure>');
  }
  return out.join('')+'</part></score-partwise>';
}