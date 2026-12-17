import {FEELS} from '../theory/left-hand.js';
import { toPianoXML } from '../export/piano-xml.js';
import { arrangePiano, pianoSource, LEVELS } from '../theory/piano.js';
import { h } from './dom.js';
import { safeName } from '../export/share.js';
import { toMusicXML } from '../export/musicxml.js';
import { exportBars } from '../model/project.js';
import { timeToTick, tickTime } from '../analysis/melody.js';
import { toMidi } from '../export/midi.js';
import { renderPages, scorePDF } from '../export/score-pdf.js';

export function scoreXml(ed,o) {
  if(!o.level)return toMusicXML(ed,o.label,o);
  const arr=arrangePiano(pianoSource(ed),o.level,o.feel);
  return toPianoXML(ed,o.label,arr,LEVELS.find(l=>l.id===o.level).name,o);
}

export function rangeMidi(ed,title,from,to,bass=false,level='',feel='auto',performed=false){
  const bars=exportBars(ed),first=bars.find(b=>b.num===from),last=bars.find(b=>b.num===to);
  if(!first||!last||first.index>last.index)throw Error('請檢查起訖小節');
  const full=first===bars[0]&&last===bars.at(-1);
  const {beats,beatsPerBar,melody,bassNotes}=ed.doc;
  // Keep original audio offsets for a complete song; make a clip start at tick 0.
  const offset=full?0:first.start, a=first.start*4,b=last.end*4;
  const notes=list=>(list||[]).filter(n=>n.s<b&&n.s+n.d>a).map(n=>{
    const s=Math.max(a,n.s);
    return {s:s-4*offset,d:Math.min(b,n.s+n.d)-s,ps:n.ps||[n.p],v:n.v};
  });
  const arr=level?arrangePiano(pianoSource(ed),level,feel):null;
  const tracks=arr?[
    {name:'Right hand',notes:notes(arr.rh),channel:0,velocity:82},
    {name:'Left hand',notes:notes(arr.lh),channel:2,velocity:67}
  ]:[{name:'Melody',notes:notes(melody)}];
  if(performed&&!arr){
    const part=tracks[0],source=melody.filter(n=>n.s<b&&n.s+n.d>a);
    part.performed=true;
    for(const [i,n] of part.notes.entries()){
      const raw=source[i],prev=part.notes[i-1];
      if(raw.onsetGrid!==raw.s||!Number.isFinite(raw.onset)||Math.abs(raw.onset-tickTime(beats,raw.s))>.15)continue;
      const end=n.s+n.d;
      const start=Math.max(0,prev?prev.s+.1:0,timeToTick(beats,raw.onset)-offset*4);
      if(start>=end-.05)continue;
      if(prev&&(prev.s+prev.d>start||Math.abs(prev.s+prev.d-n.s)<.001))prev.d=start-prev.s;
      n.s=start;n.d=end-start;
    }
  }
  if(bass)tracks.push({name:'Bass',notes:notes(bassNotes),program:33,channel:1});
  if(!tracks.some(x=>x.notes.length))throw Error('這段沒有可匯出的 MIDI 音符');
  const times=full?beats:Array.from({length:last.end-first.start+1},(_,i)=>ed.beatTime(offset+i)-ed.beatTime(offset));
  return toMidi(tracks,times,title,beatsPerBar);
}

function download(file,name){
  const url=URL.createObjectURL(file);
  const a=h('a',{href:url,download:name});
  document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}

export function openScoreExport(ed,title,selection,initial='',defaultLevel='',defaultFeel='auto'){
  const bars=exportBars(ed),first=bars[0].num,last=bars.at(-1).num;
  const dialog=h('dialog',{class:'score-export','aria-label':'匯出樂譜'});
  let version=0,pages=[],urls=[],page=0;
  const btn=(text,fn,cls='')=>h('button',{class:cls,type:'button',onclick:fn},text);
  const number=(name,value)=>h('input',{type:'number','aria-label':name,min:first,max:last,step:1,value,required:true});
  const from=number('起始小節',first),to=number('結束小節',last);
  const name=h('input',{type:'text','aria-label':'曲名',value:title,maxlength:100});
  const performed=h('input',{type:'checkbox'});
  const timing=h('label',null,performed,' 保留原唱起音時間');
  const hasTiming=ed.doc.melody.some(n=>Number.isFinite(n.onset)&&n.onsetGrid===n.s);
  const lyrics=h('input',{type:'checkbox',checked:true}),bass=h('input',{type:'checkbox'});
  const kind=h('select',{'aria-label':'選擇樂譜'},
    h('option',{value:''},'旋律與和弦'),
    LEVELS.map(l=>h('option',{value:l.id},'鋼琴伴奏 · '+l.name)));
  kind.value=defaultLevel;
  const feel=h('select',{'aria-label':'左手編曲'},FEELS.map(f=>h('option',{value:f.id},'左手 · '+f.name)));
  feel.value=defaultFeel;
  const density=h('select',{'aria-label':'譜面大小'},[['1','標準'],['1.15','放大'],['0.85','緊湊']].map(([value,label])=>h('option',{value},label)));
  const msg=h('div',{class:'ex-message',role:'status'}),stage=h('div',{class:'ex-stage'});
  const count=h('span',null,'預覽');
  const prev=btn('上一頁',()=>show(page-1)),next=btn('下一頁',()=>show(page+1));
  const zoom=btn('放大檢視',()=>{
    zoom.textContent=stage.classList.toggle('zoom')?'符合頁面':'放大檢視';
  });
  const preview=btn('預覽五線譜',()=>render(false),'ex-preview');
  const pdf=btn('下載 PDF',()=>render(true),'ex-primary');
  const reset=()=>{
    timing.hidden=!!kind.value||!hasTiming;
    feel.hidden=!kind.value;
    lyrics.disabled=!!kind.value;
    lyricRow.hidden=!!kind.value;
    caption.textContent=kind.value?LEVELS.find(l=>l.id===kind.value).desc:ed.doc.melody.some(n=>n.l)?'僅輸出已配對到音符的文字。':'尚未配詞，可回編輯器輸入歌詞。';
    version++;urls.forEach(u=>URL.revokeObjectURL(u));urls=[];pages=[];page=0;
    preview.disabled=pdf.disabled=false;prev.disabled=next.disabled=zoom.disabled=true;
    stage.replaceChildren(h('div',{class:'ex-empty'},h('strong',null,'A4 直式五線譜'),h('p',null,'選擇小節後按「預覽五線譜」，或直接下載檔案。')));
    count.textContent='預覽';msg.textContent='';
  };
  const setRange=(a,b)=>{from.value=a;to.value=b;reset()};
  function get(){
    const a=from.valueAsNumber,b=to.valueAsNumber;
    if(!from.validity.valid||!to.validity.valid||a>b)throw Error('小節需介於 '+first+' 和 '+last+'，且起點不可晚於終點。');
    const label=name.value.trim()||title||'SongTrace';
    const suffix=a===first&&b===last?'':' ('+a+'–'+b+')';
    const level=kind.value,mark=level?' · 鋼琴'+LEVELS.find(l=>l.id===level).name:'';
    return {label,level,mark,feel:feel.value,filename:safeName(label)+mark+suffix,from:a,to:b,lyrics:lyrics.checked};
  }
  function show(i){
    if(i<0||i>=urls.length)return;
    page=i;stage.replaceChildren(h('img',{src:urls[i],alt:'第 '+(i+1)+' 頁樂譜'}));
    stage.scrollTo(0,0);count.textContent=(i+1)+' / '+urls.length;
    prev.disabled=i===0;next.disabled=i===urls.length-1;zoom.disabled=false;
  }
  function save(format){
    try{
      const o=get(), midi=format==='mid';
      const data=midi?rangeMidi(ed,o.label,o.from,o.to,bass.checked,o.level,o.feel,performed.checked):scoreXml(ed,o);
      download(new Blob([data],{type:midi?'audio/midi':'application/vnd.recordare.musicxml+xml'}),o.filename+'.'+format);
      msg.textContent='已送出下載 · '+format;
    }catch(e){msg.textContent=e.message}
  }
  async function render(saveFile){
    const id=++version;
    try{
      const o=get();
      if(!pages.length){
        preview.disabled=pdf.disabled=true;
        msg.textContent='正在排版五線譜…';
        await new Promise(resolve=>setTimeout(resolve,60));
        if(id!==version)return;
        const xml=scoreXml(ed,o);
        const result=await renderPages(xml,o.label+o.mark,(i,n)=>{msg.textContent='產生第 '+i+' / '+n+' 頁…'},()=>id!==version,+density.value);
        if(id!==version)return;
        pages=result;urls=result.map(p=>URL.createObjectURL(p.blob));show(0);
      }
      if(saveFile)download(scorePDF(pages),o.filename+'.pdf');
      msg.textContent=(saveFile?'已送出下載':'預覽完成')+' · '+pages.length+' 頁 A4';
    }catch(e){if(id===version)msg.textContent='排版失敗 · '+e.message}
    finally{if(id===version)preview.disabled=pdf.disabled=false}
  }
  const field=(text,...content)=>h('div',{class:'ex-field'},h('strong',null,text),...content);
  const row=(...content)=>h('div',{class:'ex-row'},...content);
  const lyricRow=h('label',null,lyrics,' 保留已配對歌詞'),caption=h('small');
  const side=h('div',{class:'ex-settings'},
    field('曲名及檔名',name),
    field('小節範圍',row(btn('整首',()=>setRange(first,last)),selection&&btn('目前畫面',()=>setRange(...selection))),row(from,'至',to)),
    field('譜面與尺寸',row(kind,density),feel,lyricRow,caption),
    preview,pdf,
    field('可編輯樂譜',row(btn('MusicXML',()=>save('musicxml')),btn('.xml',()=>save('xml')))),
    field('MIDI 音軌',timing,ed.doc.bassNotes?.length?h('label',null,bass,' 包含估計貝斯軌'):null,
      btn('下載 MIDI',()=>save('mid'))),msg);
  dialog.append(h('header',null,h('strong',null,'匯出樂譜'),btn('關閉  ×',()=>dialog.close())),
    h('div',{class:'ex-body'},side,h('div',{class:'ex-pages'},stage,row(prev,count,next,zoom))));
  [name,from,to,lyrics,density,kind,feel].forEach(input=>input.addEventListener('input',reset));
  dialog.onkeydown=e=>{
    e.stopPropagation();
    if(e.target.matches('input,select'))return;
    if(e.key==='ArrowRight')show(page+1);
    if(e.key==='ArrowLeft')show(page-1);
  };
  dialog.onclose=()=>{reset();dialog.remove()};
  document.body.append(dialog);dialog.showModal();reset();
  if(initial==='pdf')render(false);
  return dialog;
}
