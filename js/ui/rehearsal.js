import { h } from './dom.js';
import { practice,soloLine } from './practice.js';
import { arrangePiano,pianoSource } from '../theory/piano.js';
import { arrangeGuitarTab } from '../arrange/guitar-tab.js';

export const voices={lead:'主旋律',piano:'鋼琴',guitar:'吉他',bass:'貝斯',drums:'鼓'};
export function part(ctx,mode,settings={}){
  const {ed}=ctx,doc=ed.doc;
  const raw=ctx.takes?.[mode]||(mode==='drums'?ctx.drumWorkspace?.events:null);
  const detected=raw?.length&&!ctx.useArrangement?.[mode];
  const g=ctx.guitarWorkspace||{};
  const options=mode==='bass'?{maxFret:24,tuning:[43,38,33,28]}:{maxFret:g.frets??22,techniques:g.techniques??true};
  let notes=[],source='原音辨識';
  if(detected)notes=['guitar','bass'].includes(mode)?soloLine(raw,doc.beats,options):raw;
  else if(mode==='piano'){
    const a=arrangePiano(pianoSource(ed),settings.pianoLevel||'mid',settings.leftFeel||'auto');
    notes=[...a.rh,...a.lh].flatMap(n=>n.ps.map(p=>({...n,p})));
    source='依譜編排 · 雙手';
  }else if(mode==='guitar'){
    notes=arrangeGuitarTab(doc.melody.map(n=>({...n,p:n.p+(g.octave||0)})),options);
    source='主旋律編排';
  }else if(mode==='bass'){
    notes=arrangeGuitarTab(doc.bassNotes||[],options);source='低音估計';
  }else if(mode==='lead'){
    notes=doc.melody;source='目前譜面';
  }
  const playable=notes.filter(n=>!n.unplayable);
  if(playable.length<notes.length)source+=' · '+(notes.length-playable.length)+' 音無法排入';
  return {notes:playable,source,canSwitch:!!raw?.length&&mode!=='drums',detected};
}

export function rehearsal(ctx,settings={},analyze=null,videoPlayer=null){
  const mode=ctx.voice;
  const {notes,source,canSwitch,detected}=part(ctx,mode,settings);
  const button=(label,fn)=>h('button',{type:'button',class:'btn',onclick:fn},label);
  const nav=h('nav',{class:'rp-nav','aria-label':'跟奏聲部'},Object.entries(voices).map(([id,name])=>
    h('button',{class:'btn','aria-pressed':String(id===mode),onclick:()=>{ctx.voice=id;ctx.rerender()}},name)));
  const extra=h('details',{class:'rp-setting'},h('summary',null,'跟奏設定'));
  const tools=h('div',{class:'rp-nav'});
  extra.append(tools);
  if(canSwitch)tools.append(button(detected?'改用譜面編排':'改用原音辨識',()=>{
    (ctx.useArrangement??={})[mode]=!!detected;ctx.rerender();
  }));
  if(analyze&&mode!=='lead'&&notes.length)tools.append(button('辨識'+voices[mode],()=>analyze(mode)));
  const url=!videoPlayer&&ctx.sourceVideo?URL.createObjectURL(ctx.sourceVideo):null;
  const video=videoPlayer||(url?h('video',{src:url,playsinline:true}):null);
  if(!videoPlayer){
    const input=h('input',{type:'file',accept:'video/*',hidden:true,onchange:e=>{
      if(!e.target.files.length)return;
      ctx.sourceVideo=e.target.files[0];ctx.videoOffset=0;ctx.rerender();
    }});
    tools.append(button(video?'更換影片':'搭配影片',()=>input.click()),input);
    if(video){
      video.muted=true;
      tools.append(h('label',null,'影片偏移（秒） ',h('input',{type:'number',step:.05,value:ctx.videoOffset,style:'width:5em',oninput:e=>ctx.videoOffset=Number(e.target.value)||0})),
        button('移除影片',()=>{ctx.sourceVideo=null;ctx.rerender()}));
    }
  }
  const box=h('section',{class:'rp'},h('div',{class:'rp-nav'},nav,h('span',{class:'rp-source'},notes.length?source:'尚無可用音符'),tools.children.length?extra:null));
  const view=notes.length?practice(ctx,notes,video,mode):null;
  box.append(view?.el||h('div',{class:'rp-empty'},h('p',null,'目前沒有可跟奏的'+voices[mode]+'音符。'),
    mode!=='lead'&&analyze?button('辨識'+voices[mode],()=>analyze(mode)):'請先在譜面加入音符。'));
  return {el:box,range:view?.range,destroy(){view?.destroy();if(url)URL.revokeObjectURL(url)}};
}
