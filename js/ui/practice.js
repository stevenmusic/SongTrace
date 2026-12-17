import { instrumentMap } from './instrument-map.js';
import { h } from './dom.js';
import { tickTime, timeToTick } from '../analysis/melody.js';
import { arrangeGuitarTab } from '../arrange/guitar-tab.js';
import { chordParts, spellMelody } from '../theory/chord.js';

const fingers=['空弦','食指','中指','無名指','小指'];
const techniques={'hammer-on':'H 搥弦','pull-off':'P 勾弦',slide:'S 滑音'};

// Condense simultaneous candidates to a playable single-note suggestion.
// Keep the detected seconds, including notes faster than the notation grid.
export function soloLine(events,beats,options={}){
  const line=[];
  for(const e of [...events].sort((a,b)=>a.t-b.t||b.d-a.d)){
    if(e.p<(options.tuning?.at(-1)??40)||e.p>(options.tuning?.[0]??64)+(options.maxFret??22)||e.d<.045)continue;
    const last=line.at(-1);
    if(last&&e.t-last.t<.035){
      const prev=line.at(-2);
      const weight=n=>Math.min(.24,n.d)-.009*Math.abs(n.p-(prev?.p??n.p));
      if(weight(e)>weight(last))line[line.length-1]=e;
    }else line.push(e);
  }
  const notes=line.map((n,i)=>{
    const next=line[i+1],end=next&&next.t<=n.t+n.d+.032?next.t:n.t+n.d;
    const units=t=>Math.round(timeToTick(beats,t)*100);
    return {...n,t:n.t,end,s:units(n.t),d:Math.max(1,units(end)-units(n.t))};
  });
  // The path solver expects sixteenth-note durations. Normalize its input
  // without altering playback timestamps or the measured durations.
  let cursor=0;
  return arrangeGuitarTab(notes.map((n,i)=>{
    if(i&&n.t>notes[i-1].end+.001)cursor+=Math.max(1,Math.round((n.s-notes[i-1].s-notes[i-1].d)/100));
    const d=Math.max(1,Math.round(n.d/100)),s=cursor;
    cursor+=d;
    return {...n,s,d};
  }),{maxFret:22,...options});
}

export function practice(ctx,notes,video=null,mode='guitar'){
  const tab=mode==='guitar'||mode==='bass', drums=mode==='drums';
  const kit={cymbal:'鈸',snare:'小鼓',tom:'中鼓',kick:'大鼓'};
  const strings=mode==='bass'?'GDAE':'eBGDAE';
  const pitch=(p,t)=>{
    const b=Math.max(0,Math.floor(timeToTick(beats,t)/4));
    const name=spellMelody(p,ed.keyAtBeat(b),ed.chordAt(b));
    const octave=Math.floor(p/12)-1+(name==='Cb'?1:name==='B#'?-1:0);
    return name.replaceAll('#','♯').replaceAll('b','♭')+octave;
  };
  const short=n=>!drums?pitch(n.p,n.t).replace(/-?\d+$/,''):
    ({kick:'BD',snare:'SD',tom:'TM',cymbal:'CY'})[n.type];
  const label=n=>drums?kit[n.type]:pitch(n.p,n.t);
  const {ed}=ctx,doc=ed.doc,beats=doc.beats;
  const timed=notes.filter(n=>!n.unplayable).map(n=>({...n,t:n.t??tickTime(beats,n.s),end:n.end??(n.t!=null?n.t+(drums ? .12 : n.d):tickTime(beats,n.s+n.d))})).sort((a,b)=>a.t-b.t);
  const bars=ed.displayBars();
  const div=(cls,...nodes)=>h('div',{class:cls},nodes);
  const text=(cls,value)=>h('span',{class:cls},value);
  const current=text('gp-current','—'),next=text('gp-next','—'),number=text('','');
  const info=(tab?['弦位','品格','建議指法','建議技巧']:[drums?'目前鼓件':'目前音高',drums?'下一組鼓件':'下一組音符']).map(k=>div('gp-fact',text('',k),h('strong',null,'—')));
  const meter=div('gp-beats',...Array.from({length:doc.beatsPerBar},()=>h('i')));
  const summary=div('gp-summary',div('gp-meta',number,meter,text('',doc.bpm+' BPM')),
    div('gp-harmony',div('',text('','目前和弦'),current),div('',text('','下一個'),next)),
    div('gp-facts',info));
  const lane=div('gp-lane'), chapters=div('gp-chapters');
  const board=instrumentMap(mode,timed),jumps=[],sections=[];
  for(const sec of doc.sections||[]){
    const prev=sections.at(-1);
    if(prev&&prev.label===sec.label&&prev.endBar===sec.startBar&&prev.repeatShift===sec.repeatShift)prev.endBar=sec.endBar;
    else sections.push({...sec});
  }
  for(const sec of sections){
    const bar=bars.find(b=>b.index>=sec.startBar&&b.index<sec.endBar);
    if(!bar)continue;
    sec.startBar=bar.index;
    const jump=h('button',{type:'button',title:sec.label+' · 第 '+bar.num+' 小節',onclick:()=>ctx.player?.seek(beats[bar.start]??0)},
      text('',sec.label),text('',String(bar.num).padStart(2,'0')));
    jump.style.flexGrow=String(Math.max(1,sec.endBar-sec.startBar));
    chapters.append(jump);jumps.push({jump,sec});
  }
  const footer=div('gp-footer',text('',tab?'H 搥弦　 P 勾弦　 S 滑音':drums?'同一拍可同時擊打多個鼓件':'橫條長度代表時值'),text('',tab?'指法與技巧為推測 · 點選品格可跳到該音':'點選音符可跳到該處'));
  const monitor=video?h('details',{class:'gp-monitor'},h('summary',null,'演奏影片'),video):null;
  const root=div('gp',chapters,div('gp-stage',summary,div('gp-score',lane),board.el,tab?footer:null),monitor);
  let currentJump=null;
  let active=null,marker,items=[],page=-1,lastTime=-1,frame,dead=false;
  function paint(index){
    lane.replaceChildren();items=[];
    const first=bars[index],last=bars[Math.min(index+1,bars.length-1)];
    const start=first.start,end=last.end,span=end-start;
    const at=b=>100*(b-start)/span+'%';
    const visible=timed.filter(n=>n.end>tickTime(beats,start*4)&&n.t<tickTime(beats,end*4));
    board.page(visible);
    const rows=tab?[...strings]:drums?Object.keys(kit):[...new Set(visible.map(n=>n.p))].sort((a,b)=>b-a);
    const step=drums?40:tab?24:Math.max(16,Math.min(30,177/Math.max(1,rows.length)));
    const height=step*Math.max(1,rows.length-1);
    lane.style.height=height+104+'px';
    lane.classList.toggle('roll',!tab);
    for(let i=0;i<rows.length;i++){
      const line=div('gp-string',text('',tab?rows[i]:drums?kit[rows[i]]:pitch(rows[i],visible.find(n=>n.p===rows[i]).t)));
      line.style.top=62+step*i+'px';lane.append(line);
    }
    for(let b=start;b<=end;b++){
      const bar=bars[index+1]?.start===b||b===start||b===end;
      const line=div('gp-rule'+(bar?' major':''));
      line.style.left=at(b);line.style.height=height+1+'px';lane.append(line);
      if(b<end){
        const c=ed.chordAt(b);
        if(c&&(c.b===b||b===start)){
          const label=text('gp-symbol',chordParts(c,ed.keyAtBeat(b)).text);
          label.style.left=at(b);lane.append(label);
        }
      }
    }
    const prior=new Map();
    for(const n of visible){
      const b=timeToTick(beats,n.t)/4;
      if(b>=end)continue;
      if(!tab){
        const row=rows.indexOf(drums?n.type:n.p);
        if(row<0)continue;
        const left=Math.max(b,start);
        const mark=h('button',{class:'gp-event'+(drums?' hit':''),type:'button',title:label(n)+' · '+n.t.toFixed(2)+' 秒','aria-label':label(n),onclick:()=>ctx.player?.seek(n.t)});
        let code=short(n);
        if(drums&&ctx.instrumentTakes?.drums?.original?.method?.includes('adt')){
          code=({42:'HH',44:'HH',46:'OH',49:'CR',51:'RD',53:'RB',57:'CR',59:'RD'})[n.p]||code;
        }
        const px=lane.clientWidth/span,space=(left-start)*px;
        const prev=prior.get(row);
        let offset=0;
        if(drums&&prev&&space-prev.x<25){
          offset=prev.offset===9?-9:9;
          if(!prev.offset){
            prev.mark.style.top=62+step*row-9+'px';
            prev.offset=-9;
          }
          for(const dot of [prev.mark,mark])dot.style.setProperty('--hit','18px');
        }
        mark.title=code+' · '+mark.title;
        mark.setAttribute('aria-label',mark.title);
        if(drums)mark.textContent=code;
        else mark.append(text('',code));
        prior.set(row,{mark,x:space,offset});
        mark.style.left=at(left);
        mark.style.top=62+step*row+offset+'px';
        if(!drums)mark.style.width=100*(Math.min(end,timeToTick(beats,n.end)/4)-left)/span+'%';
        lane.append(mark);items.push({n,mark});continue;
      }
      if(b<start)continue;
      const mark=h('button',{class:'gp-fret',type:'button',title:'第 '+n.string+' 弦 · '+n.fret+' 品 · '+fingers[n.finger],
        onclick:()=>ctx.player?.seek(n.t)},String(n.fret));
      mark.style.left=at(b);mark.style.top=62+24*(n.string-1)+'px';
      if(n.technique){
        const tech=text('gp-tech',techniques[n.technique][0]);
        tech.style.left=at(b);lane.append(tech);
      }
      const dur=div('gp-length');
      dur.style.top=height+82+'px';dur.style.left=at(b);
      dur.style.width=100*(Math.min(end,timeToTick(beats,n.end)/4)-b)/span+'%';
      lane.append(mark,dur);items.push({n,mark,dur});
    }
    marker=div('gp-marker');lane.append(marker);
    page=index;
  }
  function update(){
    if(dead)return;
    frame=requestAnimationFrame(update);
    if(!root.isConnected)return;
    const player=ctx.player,time=player?.currentTime??0;
    if(video&&player&&video!==player&&!monitor.open&&!video.paused)video.pause();
    if(video&&player&&video!==player&&monitor.open){
      if(video.readyState>=1){
        const target=time+(ctx.videoOffset||0);
        if(Math.abs(video.currentTime-target)>.09)video.currentTime=Math.min(video.duration,target);
        video.playbackRate=player.rate||1;
        if(player.paused&&!video.paused)video.pause();
        if(!player.paused&&video.paused&&!video.ended)video.play().catch(()=>{});
      }
    }
    if(Math.abs(time-lastTime)<.012)return;
    lastTime=time;
    const beat=timeToTick(beats,time)/4;
    const index=Math.max(0,bars.findLastIndex(b=>b.start<=beat)),first=index-index%2;
    if(first!==page)paint(first);
    const target=jumps.findLast(x=>x.sec.startBar<=bars[index].index)?.jump;
    if(target!==currentJump){
      currentJump?.removeAttribute('aria-current');currentJump=target;
      if(target){
        target.setAttribute('aria-current','true');
        const x=target.offsetLeft;
        if(x<chapters.scrollLeft||x+target.offsetWidth>chapters.scrollLeft+chapters.clientWidth)
          chapters.scrollLeft=Math.max(0,x-chapters.clientWidth/3);
      }
    }
    if(target){
      const sec=jumps.find(x=>x.jump===target).sec;
      const start=doc.bars[sec.startBar],finish=doc.bars[sec.endBar]??bars.at(-1).end;
      target.style.setProperty('--played',Math.max(0,Math.min(100,(beat-start)/Math.max(1,finish-start)*100))+'%');
    }
    const a=bars[first].start,b=bars[Math.min(first+1,bars.length-1)].end;
    marker.style.left=Math.min(100,Math.max(0,100*(beat-a)/(b-a)))+'%';
    const at=Math.max(0,Math.floor(beat)),c=ed.chordAt(at);
    const future=doc.chords.find(x=>x.b>at);
    current.textContent=c?chordParts(c,ed.keyAtBeat(at)).text:'—';
    next.textContent=future?chordParts(future,ed.keyAtBeat(future.b)).text:'—';
    number.textContent='第 '+bars[index].num+' 小節';
    [...meter.children].forEach((m,i)=>m.classList.toggle('lit',i===at-bars[index].start));
    const n=timed.findLast(x=>x.t<=time+.012&&time<x.end);
    if(!tab){
      const playing=timed.filter(x=>x.t<=time+.012&&time<x.end);
      board.highlight(playing,time);
      const upcoming=timed.find(x=>x.t>time+.012);
      const following=upcoming?timed.filter(x=>x.t>=upcoming.t&&x.t<upcoming.t+.032):[];
      [playing,following].forEach((group,i)=>{
        const value=[...new Set(group.map(label))].join(' · ')||'—';
        if(info[i].lastChild.textContent!==value)info[i].lastChild.textContent=value;
      });
      const lit=new Set(items.filter(x=>playing.includes(x.n)).map(x=>x.mark));
      for(const x of items)x.mark.classList.toggle('now',lit.has(x.mark));
      return;
    }
    board.highlight(n?[n]:[]);
    if(active!==n){
      active=n;
      const values=n?['第 '+n.string+' 弦',n.fret+' 品',fingers[n.finger],techniques[n.technique]||'—']:Array(4).fill('—');
      info.forEach((node,i)=>node.lastChild.textContent=values[i]);
    }
    for(const x of items){
      x.mark.classList.toggle('now',x.n===n);
      x.dur.classList.toggle('now',x.n===n);
    }
  }
  update();
  return {el:root,range(){
    const first=Math.max(0,page);
    return [bars[first].num,bars[Math.min(first+1,bars.length-1)].num];
  },destroy(){dead=true;cancelAnimationFrame(frame);board.destroy?.();if(video&&video!==ctx.player)video.pause()}};
}
