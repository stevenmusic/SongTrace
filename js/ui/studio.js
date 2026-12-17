import { exportBars } from '../model/project.js';
import { h, toast } from './dom.js';
import { readChord, revise, writeProgression } from '../model/studio.js';
import { spellMelody, chordParts } from '../theory/chord.js';
import { parseName } from '../theory/notes.js';

// Render in recording time. Break the curve across unvoiced frames and pitch jumps.
function drawContour(track,doc,first,last,top,row,rows){
  const {data,rate}=doc.vocalContour;
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 1000 '+rows*row);
  svg.setAttribute('preserveAspectRatio','none');
  svg.setAttribute('aria-hidden','true');
  svg.setAttribute('class','st-f0');
  const path=document.createElementNS(ns,'path');
  let d='',previous=0;
  for(let b=first;b<last;b++){
    const t=doc.beats[b],end=doc.beats[b+1]??t+(t-doc.beats[b-1]);
    for(let i=Math.ceil(t*rate);i<Math.min(data.length,Math.ceil(end*rate));i++){
      const pitch=(data.charCodeAt(i)-256)/10;
      if(pitch>0){
        const x=(b-first+(i/rate-t)/(end-t))*1000/(last-first);
        const y=(top-pitch+.5)*row;
        d+=(Math.abs(pitch-previous)<=3?'L':'M')+x.toFixed(2)+' '+y.toFixed(1);
      }
      previous=pitch;
    }
  }
  path.setAttribute('d',d);
  path.setAttribute('vector-effect','non-scaling-stroke');
  svg.append(path);track.append(svg);
}

export function createStudio(ed, {notesAllowed=true, seek, transport, advanced, start=0}={}) {
  const root=h('div',{class:'studio',tabindex:0,'aria-label':'編曲工作區'});
  const box=(cls,...kids)=>h('div',{class:cls},kids);
  const btn=(text,fn,cls='',disabled=false)=>h('button',{class:cls,onclick:fn,disabled,title:text},text);
  let showContour=false;
  let bar=start, cursor=ed.barRange(start)[0]*4, width=2, length=2, clipboard=[], selection=new Set();
  let preview, previewEnd, entry=false, octave=4;
  function moveCursor(s){
    const range=exportBars(ed);
    if(s<4*range[0].start||s>=4*Math.min(range.at(-1).end,ed.nBeats)){
      entry=false;draw();return;
    }
    const index=ed.doc.bars.findLastIndex(b=>4*b<=s);
    if(index<bar||index>=bar+width)bar=index;
    selection.clear();anchor=null;cursor=s;draw();
  }
  function step(p){
    const next=cursor+length;
    if(p===null){moveCursor(next);return}
    if(p<0||p>127||next>ed.nBeats*4)return toast('已到歌曲結尾');
    if(!revise(ed,new Set(),[{s:cursor,p,d:length}]))return toast('此處已有音符，按 0 跳過或先刪除');
    say(p);moveCursor(next);
  }
  function stepMode(){
    entry=!entry;selection.clear();anchor=null;following=false;
    if(entry)transport?.()?.pause();
    draw();root.focus({preventScroll:true});
  }
  let following=false, frame, audio, drag, anchor=null, tap=null;
  const picked=()=>ed.doc.melody.filter(n=>selection.has(n.s)).sort((a,b)=>a.s-b.s);
  const say=p=>{
    if(!window.AudioContext)return;
    audio??=new AudioContext(); audio.resume();
    const a=audio.createOscillator(), g=audio.createGain(), t=audio.currentTime;
    a.frequency.value=440*2**((p-69)/12); g.gain.setValueAtTime(.09,t);
    g.gain.exponentialRampToValueAtTime(.001,t+.32); a.connect(g).connect(audio.destination); a.start(); a.stop(t+.34);
  };
  function stopPreview(){
    clearTimeout(previewEnd);
    preview?.disconnect();preview=null;
    const b=root.querySelector('.st-listen');
    if(b)b.textContent='試聽旋律';
  }
  function listen(first,last){
    if(preview){stopPreview();return}
    const notes=ed.doc.melody.filter(n=>n.s<4*last&&n.s+n.d>4*first);
    if(!notes.length)return toast('目前小節沒有旋律');
    if(!window.AudioContext)return toast('此瀏覽器不支援音符試聽');
    transport?.()?.pause();
    audio??=new AudioContext();audio.resume();
    preview=audio.createGain();preview.connect(audio.destination);
    const begin=ed.beatTime(first),end=ed.beatTime(last);
    const sec=k=>ed.beatTime(k>>2)+(k%4)/4*(ed.beatTime((k>>2)+1)-ed.beatTime(k>>2));
    const base=audio.currentTime+.03;
    for(const n of notes){
      const a=audio.createOscillator(),g=audio.createGain();
      const t=base+Math.max(begin,sec(n.s))-begin,until=base+Math.min(end,sec(n.s+n.d))-begin;
      if(until<=t)continue;
      a.type='triangle';a.frequency.value=440*2**((n.p-69)/12);
      g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(.13,t+Math.min(.012,(until-t)/3));
      g.gain.setValueAtTime(.095,until-Math.min(.06,(until-t)/3));g.gain.linearRampToValueAtTime(0,until);
      a.connect(g).connect(preview);a.start(t);a.stop(until);
    }
    root.querySelector('.st-listen').textContent='停止試聽';
    previewEnd=setTimeout(stopPreview,(end-begin)*1000+60);
  }
  function jump(i, play=false) {
    const range=exportBars(ed);
    bar=Math.min(range.at(-1).index,Math.max(range[0].index,i));
    cursor=ed.barRange(bar)[0]*4; selection.clear(); anchor=null;
    if(play)seek?.(ed.doc.beats[cursor>>2]);
    draw();
  }
  function apply(next, replace=true) {
    if(!notesAllowed||(!next.length&&!selection.size))return;
    const bars=exportBars(ed);
    if(next.some(n=>n.s<bars[0].start*4||n.s+n.d>bars.at(-1).end*4))return toast('超出譜面的可編輯範圍');
    if(!revise(ed,replace?selection:new Set(),next))return toast('音符重疊或超出範圍，請先留出空間');
    selection=new Set(next.map(n=>n.s)); anchor=next[0]?.s??null;
    if(next.length){
      cursor=next[0].s;
      const i=ed.doc.bars.findLastIndex(b=>b*4<=cursor);
      if(i<bar||i>=bar+width)bar=i;
      say(next[0].p);
    }
    draw();return true;
  }
  const noteTypes=[[16,'全音符'],[8,'二分音符'],[4,'四分音符'],[2,'八分音符'],[1,'十六分音符']];
  const durationBase=d=>[3,6,12,24].includes(d)?d*2/3:d;
  function duration(type){
    const selected=picked();
    const lengths=selected.length?selected.map(n=>n.d):[length];
    const dotted=lengths.every(d=>durationBase(d)!==d);
    const values=lengths.map(d=>{
      const base=type||durationBase(d);
      if(!noteTypes.some(([v])=>v===base))return null;
      return (type?dotted&&! (type===1):!dotted)?base*1.5:base;
    });
    if(values.some(d=>!Number.isInteger(d)))return toast('目前十六分音符無法再加附點');
    if(selected.length&&!apply(selected.map((n,i)=>({...n,d:values[i]}))))return;
    length=values[0];
    draw();
  }
  function durationBar(chosen){
    const lengths=chosen.length?chosen.map(n=>n.d):[length];
    const make=(label,active,action,disabled=false)=>{
      const b=btn(label,action,active?'active':'',disabled);
      b.setAttribute('aria-label',label);b.setAttribute('aria-pressed',String(active));
      return b;
    };
    const keys=noteTypes.map(([d,label])=>{
      const key=make(label,lengths.every(v=>durationBase(v)===d),()=>duration(d));
      const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.setAttribute('viewBox','0 0 22 30');svg.setAttribute('aria-hidden','true');
      const shape=(tag,props)=>{
        const e=document.createElementNS(svg.namespaceURI,tag);
        for(const [k,v]of Object.entries(props))e.setAttribute(k,v);
        svg.append(e);
      };
      const whole=d===16;
      shape('ellipse',{cx:whole?11:8,cy:whole?16:23,rx:whole?6.4:5,ry:3.4,fill:d>=8?'none':'currentColor',stroke:'currentColor','stroke-width':d>=8?2.1:1,transform:whole?'':'rotate(-22 8 23)'});
      if(!whole)shape('path',{d:'M12.5 22V3',stroke:'currentColor','stroke-width':1.65});
      for(let j=0;j<(d===1?2:d===2?1:0);j++)shape('path',{d:'M12.3 '+(3+j*6)+'c1 4 10 5 6 13 1-6-5-6-6-8Z',fill:'currentColor'});
      key.replaceChildren(svg);
      return key;
    });
    const canDot=lengths.every(v=>[2,4,8,16].includes(durationBase(v)));
    const dot=make('附點',lengths.every(v=>durationBase(v)!==v),()=>duration(null),!canDot);
    dot.textContent='·';dot.setAttribute('aria-keyshortcuts','.');
    dot.title=canDot?'附點（.）':'目前的最小單位為十六分音符';
    return box('st-row st-length',...keys,dot);
  }

  function shift(ds,dp,dd=0) {
    if(selection.size) apply(picked().map(n=>({...n,s:n.s+ds,p:n.p+dp,d:n.d+dd})));
  }
  function select(n,e) {
    if(e.shiftKey&&anchor!=null){
      selection=new Set(ed.doc.melody.filter(x=>x.s>=Math.min(anchor,n.s)&&x.s<=Math.max(anchor,n.s)).map(x=>x.s));
    } else {
      if(!e.metaKey&&!e.ctrlKey)selection.clear();
      if(selection.has(n.s))selection.delete(n.s);else selection.add(n.s);
      anchor=n.s;
    }
    cursor=n.s; say(n.p);
  }
  function copy(){
    if(!selection.size)return;
    clipboard=picked().map(n=>({...n}));draw();toast('已複製 '+clipboard.length+' 個音符');
  }
  function paste(){if(clipboard.length)apply(clipboard.map(n=>({...n,s:n.s-clipboard[0].s+cursor})),false)}
  function split(){
    const n=picked()[0]; if(selection.size!==1||n.d<2)return;
    const d=Math.floor(n.d/2), tail={...n,s:n.s+d,d:n.d-d}; delete tail.l;
    apply([{...n,d},tail]);
  }
  function merge(){
    const a=picked();if(a.length<2)return;
    if(a.some((n,i)=>n.p!==a[0].p||(i&&n.s!==a[i-1].s+a[i-1].d)))return toast('只能合併相鄰的同音');
    apply([{...a[0],d:a.at(-1).s+a.at(-1).d-a[0].s,l:a.map(n=>n.l||'').join('')}]);
  }
  function pitch(n){
    const name=spellMelody(n.p,ed.keyAtBeat(n.s>>2),ed.chordAt(n.s>>2));
    return name+(Math.floor((n.p-parseName(name).alter)/12)-1);
  }
  function sync(){
    frame=requestAnimationFrame(sync);
    if(root.hidden||!root.isConnected||!transport||!root.offsetWidth)return;
    const player=transport(), marker=root.querySelector('.st-playhead');
    if(!player||!marker)return;
    const t=player.currentTime, i=ed.beatAtTime(t);
    const x=i+(t-ed.beatTime(i))/Math.max(.001,ed.beatTime(i+1)-ed.beatTime(i));
    const a=+marker.dataset.a,b=+marker.dataset.b;
    marker.hidden=x<a||x>=b;
    if(!marker.hidden)marker.style.left=100*(x-a)/(b-a)+'%';
    else if(following&&!player.paused&&!drag&&!root.querySelector('input:focus')&&x>=+marker.dataset.begin&&x<+marker.dataset.end)jump(ed.doc.bars.findLastIndex(v=>v<=i));
  }
  function uncertain(){
    const bars=exportBars(ed);
    const beats=ed.doc.chords.filter(c=>c.b>=bars[0].start&&c.b<bars.at(-1).end&&!c.edited&&c.root!=null&&c.conf<.5);
    const ch=beats.find(c=>c.b>cursor/4)||beats[0];
    if(!ch)return toast('沒有待確認的低信心和弦');
    jump(ed.doc.bars.findLastIndex(b=>b<=ch.b));
    cursor=ch.b*4;seek?.(ed.beatTime(ch.b));draw();
  }
  function draw(){
    if(preview)stopPreview();
    const doc=ed.doc;
    if(!doc.bars.length)return;
    const range=exportBars(ed),left=range[0],right=range.at(-1);
    const number=i=>i-left.index+left.num;
    bar=Math.min(Math.max(left.index,bar),right.index);
    const first=ed.barRange(bar)[0], last=ed.barRange(Math.min(right.index,bar+width-1))[1];
    const lo=first*4,hi=last*4,total=hi-lo;
    if(cursor<lo||cursor>=hi)cursor=lo;
    const beat=cursor>>2, pos=doc.bars.findLastIndex(b=>b<=beat);
    selection=new Set(picked().map(n=>n.s));
    const chosen=picked(), n=chosen[0], active=chosen.length===1;
    const list=box('st-sections',h('strong',null,'歌曲段落'));
    if(left.pickup)list.append(btn('弱起',()=>jump(-1,true),bar<0?'active':''));
    doc.sections.forEach(sec=>{
      const start=Math.max(left.index,sec.startBar),end=Math.min(right.index,sec.endBar-1);
      if(end<start)return;
      const shift=sec.repeatShift;
      const tag=shift? ' · '+(shift>0?'+':'')+shift+' 半音':'';
      const b=btn(sec.label+tag,()=>jump(start,true),sec.startBar<=pos&&pos<sec.endBar?'active':'');
      b.append(h('small',null,number(start)+'–'+number(end)));list.append(b);
    });
    const prevLanes=root.querySelector('.st-lanes');
    const oldScroll=root.querySelector('.st-sections')?.scrollTop||0;
    const field=h('input',{type:'number',min:left.num,max:right.num,value:number(bar),'aria-label':'跳到小節',onchange:e=>jump(Math.round(+e.target.value)-left.num+left.index,true)});
    const header=box('st-row st-nav',btn('‹ 上一小節',()=>jump(bar-1),'',bar<=left.index),field,btn('下一小節 ›',()=>jump(bar+1),'',bar>=right.index),
      box('st-row st-zoom',...[1,2,4].map(w=>btn(w+' 小節',()=>{width=w;bar=pos;draw()},width===w?'active':''))),
      btn('定位原曲',()=>seek?.(doc.beats[beat]),'',!seek),transport&&btn('跟隨播放',()=>{following=!following;draw()},following?'active':''),btn('下一個存疑和弦',uncertain));
    const track=box('st-roll');
    if(notesAllowed&&doc.vocalContour?.data){
      const toggle=btn('音高曲線',()=>{showContour=!showContour;draw()},showContour?'active':'');
      toggle.title='原唱音高估計。曲線中斷代表訊號不穩或沒有發聲。';
      toggle.setAttribute('aria-pressed',String(showContour));
      header.append(toggle);
    }
    const place=(el,s,d)=>{
      el.style.left=(100*(Math.max(s,lo)-lo)/total)+'%';
      el.style.width='calc('+100*(Math.min(s+d,hi)-Math.max(s,lo))/total+'% - 2px)';
      return el;
    };
    const chords=box('st-chords');
    const min=Math.max(460,total*18);
    chords.style.minWidth=track.style.minWidth=min+'px';
    for(let b=first;b<last;b++){
      const ch=ed.chordAt(b), idx=doc.bars.indexOf(b);
      const c=btn(ch.b===b||b===first?chordParts(ch,ed.keyAtBeat(b)).text:'·',()=>{
        cursor=4*b;selection.clear();draw();root.querySelector('.st-symbol').select();
      },b===beat?'active':'');
      c.prepend(h('small',null,idx>=0?'第 '+number(idx)+' 小節':(b-ed.barRange(doc.bars.findLastIndex(x=>x<=b))[0]+1)+' 拍'));
      if(ch.conf<.5&&!ch.edited&&ch.root!=null&&ch.b===b)c.classList.add('unsure');
      chords.append(place(c,4*b,4));
    }
    const visible=notesAllowed?doc.melody.filter(n=>n.s<hi&&n.s+n.d>lo):[];
    const center=visible.length?Math.round(visible.reduce((a,n)=>a+n.p,0)/visible.length):64;
    const top=Math.min(127,Math.max(center+8,...visible.map(n=>n.p+1))),bottom=Math.max(0,Math.min(center-8,...visible.map(n=>n.p-1)));
    const row=23, rows=top-bottom+1;
    track.style.height=rows*row+'px';
    if(notesAllowed&&showContour&&doc.vocalContour?.data)drawContour(track,doc,first,last,top,row,rows);
    track.style.setProperty('--grid',100/total+'%');
    track.style.setProperty('--beat',400/total+'%');
    for(let p=top;p>=bottom;p--){
      const key=box('st-key'+([1,3,6,8,10].includes(p%12)?' black':''),h('span',null,pitch({p,s:cursor})));
      key.style.top=(top-p)*row+'px';track.append(key);
    }
    if(transport)track.append(h('div',{class:'st-playhead',hidden:true,dataset:{a:first,b:last,begin:left.start,end:right.end}}));
    const line=box('st-line');line.style.left=100*(cursor-lo)/total+'%';track.append(line);
    function cell(e){
      const r=track.getBoundingClientRect();
      return {s:Math.min(hi-1,Math.max(lo,lo+Math.floor((e.clientX-r.left)*total/r.width))),p:top-Math.floor((e.clientY-r.top)/row)};
    }
    track.onclick=e=>{
      if(e.target!==track)return;
      const {s,p}=cell(e), now=performance.now();
      selection.clear();anchor=null;cursor=s;
      if(tap&&tap.s===s&&tap.p===p&&now-tap.time<450){
        tap=null;apply([{s,p,d:length}],false);
      }else{tap={s,p,time:now};draw()}
      root.focus({preventScroll:true});
    };
    for(const note of visible){
      const b=place(btn(pitch(note)+(note.l?' '+note.l:''),()=>{},'st-note'+(selection.has(note.s)?' active':'')),note.s,note.d);
      if(note.review){b.classList.add('uncertain-note');b.title+=' · 低能量尾音，請核對是否重新起音'}
      b.style.top=(top-note.p)*row+1+'px';b.append(h('i',{title:'拖曳改變長度'}));
      b.onpointerdown=e=>{
        following=false;
        if(e.button!==0)return;
        e.preventDefault();root.focus({preventScroll:true});
        if(!selection.has(note.s)||e.shiftKey||e.ctrlKey||e.metaKey)select(note,e);
        else cursor=note.s;
        drag={x:e.clientX,y:e.clientY,resize:e.target.tagName==='I',dx:0,dy:0};
        b.setPointerCapture(e.pointerId);
      };
      b.onpointermove=e=>{
        if(!drag||!b.hasPointerCapture(e.pointerId))return;
        const w=track.clientWidth/total;
        drag.dx=Math.round((e.clientX-drag.x)/w);drag.dy=drag.resize?0:Math.round((drag.y-e.clientY)/row);
        if(drag.resize)b.style.width=Math.max(w,(note.d+drag.dx)*w)-2+'px';
        else b.style.transform='translate('+drag.dx*w+'px,'+(-drag.dy*row)+'px)';
      };
      b.onpointercancel=()=>{drag=null;draw()};
      b.onpointerup=()=>{
        if(!drag)return;
        const {dx,dy,resize}=drag;drag=null;
        if(dx||dy)shift(resize?0:dx,dy,resize?dx:0);
        draw();
      };
      b.onkeydown=e=>{if(e.key==='Enter'){select(note,e);draw()}};
      track.append(b);
    }
    const edit=h('input',{class:'st-symbol',value:chordParts(ed.chordAt(beat),ed.keyAtBeat(beat)).text,'aria-label':'輸入和弦',autocomplete:'off'});
    const submit=()=>{
      if(/\s/.test(edit.value.trim())){
        try{writeProgression(ed,beat,edit.value,right.end);toast('已更新和弦進行，可一次復原')}
        catch(err){toast(err.message)}
        return;
      }
      const ch=readChord(edit.value);
      if(!ch)return toast('請輸入和弦，例如 B7(b9)、D/F# 或 Em7/D');
      ed.setChord(beat,ch,{linked:false});draw();
    };
    edit.onkeydown=e=>{
      if(e.isComposing)return;
      if(e.key==='Enter')submit();
      if(e.key==='Escape'){edit.value=chordParts(ed.chordAt(beat),ed.keyAtBeat(beat)).text;root.focus()}
    };
    const inspector=box('st-inspect',h('strong',null,'和弦 · 第 '+(beat-ed.barRange(pos)[0]+1)+' 拍'),
      box('st-row',edit,btn('套用',submit,'active')),
      box('st-row',btn('延續前和弦',()=>{ed.clearChange(beat,{linked:false});draw()},'',!beat||ed.chordAt(beat).b!==beat),
        advanced&&btn('詳細',()=>advanced(pos,beat))),
      );
    if(notesAllowed){
      const lyric=h('input',{placeholder:'輸入歌詞',value:active?n.l||'':'',disabled:!active,'aria-label':'歌詞'});
      lyric.onkeydown=e=>{
        if(e.isComposing||e.key!=='Enter'||!active)return;
        e.preventDefault();
        const next=doc.melody.filter(m=>!m.i&&m.s>n.s&&m.s<right.end*4).sort((a,b)=>a.s-b.s)[0];
        lyric.blur();
        if(next){
          moveCursor(next.s);selection.add(next.s);anchor=next.s;draw();
          root.querySelector('input[aria-label="歌詞"]').select();
        }
      };
      lyric.onchange=()=>{if(active)ed.setNote(n.s,{l:lyric.value.trim()})};
      inspector.append(h('hr'),notesAllowed&&btn('試聽旋律',()=>listen(first,last),'st-listen'),h('strong',null,active?pitch(n)+' · '+n.d/4+' 拍':chosen.length?'已選 '+chosen.length+' 音':'音符工具'),
        box('st-row',btn('− 半音',()=>shift(0,-1),'',!n),btn('＋ 半音',()=>shift(0,1),'',!n)),
        durationBar(chosen),
        lyric,box('st-row',btn('分割',split,'',!active||n.d<2),btn('合併',merge,'',chosen.length<2),
        btn('刪除',()=>apply([]),'danger',!n)),
        box('st-row',btn('複製',copy,'',!n),btn('貼上',paste,'',!clipboard.length)));
    }
    const strip=notesAllowed&&box('st-row st-step',
      btn(entry?'結束逐音':'逐音輸入  N',stepMode,entry?'active':''),
      entry?box('st-row',btn('− 八度',()=>{octave--;draw()},'',octave<=0),h('strong',null,'C'+octave),btn('＋ 八度',()=>{octave++;draw()},'',octave>=8),
        btn('跳一格',()=>moveCursor(cursor+1)),btn('休止 0',()=>step(null))):
        h('small',null,'第 '+number(pos)+' 小節  ·  第 '+(beat-ed.barRange(pos)[0]+1)+' 拍  ·  第 '+(cursor%4+1)+' 格'),
      btn('全選本頁',()=>{selection=new Set(visible.filter(m=>m.s>=lo).map(m=>m.s));draw()},'',!visible.length),
      btn('取消選取',()=>{selection.clear();anchor=null;draw()},'',!selection.size));
    const canvas=box('st-canvas',header,strip,box('st-lanes',chords,notesAllowed?track:null),
      visible.some(x=>x.review)&&h('p',{class:'weak-note'},'虛線標出的音符聲音較弱，尚無法確認是否重新起音。'),
      entry&&h('p',null,'A–G 輸入音名　. 附點　0 休止　Esc 結束'));
    const focus=root.contains(document.activeElement);
    root.replaceChildren(list,canvas,inspector);list.scrollTop=oldScroll;
    if(prevLanes){const lanes=root.querySelector('.st-lanes');lanes.scrollLeft=prevLanes.scrollLeft;lanes.scrollTop=prevLanes.scrollTop}
    if(focus)root.focus({preventScroll:true});
  }
  function keys(e){
    if(e.target.closest('input,textarea,select,[contenteditable]')||document.querySelector('.panel')||e.isComposing)return;
    const cmd=e.metaKey||e.ctrlKey, k=e.key.toLowerCase();
    if(!cmd&&!e.altKey&&notesAllowed&&k==='.'){
      e.preventDefault();e.stopPropagation();if(!e.repeat)duration(null);return;
    }
    if(!cmd&&notesAllowed&&k==='n'){e.preventDefault();stepMode();return}
    if(entry&&!cmd){
      const semis={c:0,d:2,e:4,f:5,g:7,a:9,b:11};
      if(k==='escape'){stepMode();return}
      if(Object.hasOwn(semis,k)){e.preventDefault();if(!e.repeat)step(12*(octave+1)+semis[k]+(e.shiftKey?1:e.altKey?-1:0));return}
      if(k==='0'){e.preventDefault();step(null);return}
      if(['1','2','4','8'].includes(k)){e.preventDefault();selection.clear();duration(+k);return}
      if(['arrowleft','arrowright'].includes(k)){e.preventDefault();moveCursor(cursor+(k==='arrowleft'?-1:1));return}
    }
    const actions=cmd?{z:()=>e.shiftKey?ed.redo():ed.undo(),y:()=>ed.redo(),c:copy,v:paste}:
      {arrowup:()=>shift(0,e.shiftKey?12:1),arrowdown:()=>shift(0,e.shiftKey?-12:-1),
       arrowleft:()=>shift(-1,0),arrowright:()=>shift(1,0),delete:()=>apply([]),backspace:()=>apply([]),
       escape:()=>{selection.clear();draw()},'[':()=>jump(bar-1),']':()=>jump(bar+1),s:split};
    if((cmd&&k==='c'&&!selection.size)||!Object.hasOwn(actions,k)||(!cmd&&k!=='['&&k!==']'&&!selection.size))return;
    e.preventDefault();e.stopPropagation();actions[k]();
  }
  root.addEventListener('keydown',keys);
  const off=ed.onChange(draw); draw();if(transport)sync();
  return {el:root,jump,range(){
    const bars=exportBars(ed),index=bars.findIndex(b=>b.index===bar);
    return [bars[index]?.num??bars[0].num,bars[Math.min(index+width-1,bars.length-1)].num];
  },destroy(){stopPreview();cancelAnimationFrame(frame);off();audio?.close()}};
}
