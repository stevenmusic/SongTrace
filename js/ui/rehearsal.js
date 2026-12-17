import { h } from './dom.js';
import { practice,soloLine } from './practice.js';
import { arrangePiano,pianoSource } from '../theory/piano.js';
import { arrangeGuitarTab, arrangeGuitarSolo } from '../arrange/guitar-tab.js';

export const voices={lead:'主旋律',piano:'鋼琴',guitar:'吉他',bass:'貝斯',drums:'鼓'};
export function part(ctx,mode,settings={}){
  const {ed}=ctx,doc=ed.doc;
  const raw=ctx.instrumentTakes?.[mode]?.original?.events;
  const solo=mode==='piano'||mode==='guitar';
  const hasLead=solo&&doc.melody?.some(n=>!n.i);
  const detected=!hasLead&&raw?.length&&!ctx.useArrangement?.[mode];
  const g=ctx.guitarWorkspace||{};
  const options=mode==='bass'?{maxFret:24,tuning:[43,38,33,28]}:{maxFret:g.frets??22,techniques:g.techniques??true};
  let notes=[],source=ctx.instrumentTakes?.[mode]?.original?.separated?'分軌辨識':'原音辨識';
  if(detected)notes=['guitar','bass'].includes(mode)?soloLine(raw,doc.beats,options):raw;
  else if(mode==='piano'){
    const a=arrangePiano(pianoSource(ed),settings.pianoLevel||'mid',settings.leftFeel||'auto');
    notes=[a.rh,a.lh].flatMap((hand,i)=>hand.flatMap(n=>n.ps.map(p=>({...n,p,staff:i+1}))));
    source='鋼琴獨奏';
  }else if(mode==='guitar'){
    notes=arrangeGuitarSolo(doc,{...options,maxFret:g.frets??19,octave:g.octave??0})
      .flatMap(n=>n.thumbNote?[n.thumbNote,n]:[n]);
    source='吉他獨奏';
  }else if(mode==='bass'){
    notes=arrangeGuitarTab(doc.bassNotes||[],options);source='低音估計';
  }else if(mode==='lead'){
    notes=doc.melody;source='目前譜面';
  }
  const playable=notes.filter(n=>!n.unplayable);
  if(playable.length<notes.length)source+=' · '+(notes.length-playable.length)+' 音無法排入';
  return {notes:playable,source,canSwitch:!hasLead&&!!raw?.length&&mode!=='drums',detected};
}

export function rehearsal(ctx,settings={},analyze=null,videoPlayer=null){
  const mode=ctx.voice;
  const {notes,source,canSwitch,detected}=part(ctx,mode,settings);
  const button=(label,fn)=>h('button',{type:'button',class:'btn',onclick:fn},label);
  const nav=h('nav',{class:'rp-nav','aria-label':'跟奏聲部'},Object.entries(voices).map(([id,name])=>
    h('button',{class:'btn','aria-pressed':String(id===mode),onclick:()=>{ctx.voice=id;ctx.rerender()}},name)));
  const tools=h('div',{class:'rp-nav'});
  if(canSwitch)tools.append(button(detected?'改用譜面':'改用辨識結果',()=>{
    (ctx.useArrangement??={})[mode]=!!detected;ctx.rerender();
  }));
  if(analyze&&mode==='bass'&&notes.length&&!canSwitch)
    tools.append(button('辨識原曲的'+voices[mode],()=>analyze(mode)));
  const url=!videoPlayer&&ctx.sourceVideo?URL.createObjectURL(ctx.sourceVideo):null;
  const video=videoPlayer||(url?h('video',{src:url,playsinline:true}):null);
  if(video&&!videoPlayer)video.muted=true;
  const box=h('section',{class:'rp'},h('div',{class:'rp-nav'},nav,h('span',{class:'rp-source'},notes.length?source:''),tools.children.length?tools:null));
  const view=notes.length?practice(ctx,notes,video,mode):null;
  box.append(view?.el||h('div',{class:'rp-empty'},
    mode!=='lead'&&analyze?button('辨識'+voices[mode],()=>analyze(mode)):'請先在譜面加入音符。'));
  return {el:box,range:view?.range,destroy(){view?.destroy();if(url)URL.revokeObjectURL(url)}};
}
