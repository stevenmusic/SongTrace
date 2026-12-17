import { h, toast } from './dom.js';
import { sheetHooks } from './sheet-hooks.js';
import { renderStaff } from './staff.js';
import { arrangeGuitarSolo } from '../arrange/guitar-tab.js';
import { toGuitarTabXML } from '../export/guitar-tab-xml.js';
import { toDrumXML } from '../export/drum-xml.js';
import { store } from '../model/store.js';
import { entitlement } from '../entitlement.js';
import { LOCAL_DRUMS_DOC, isLocalDrumSite } from '../analysis/local-drums.js';
import { recognizeInstrument, instrumentEngineName } from '../analysis/auto-instrument.js';

function select(value, options, changed) {
  const el=h('select',{class:'text',onchange:e=>changed(Number(e.target.value))},
    options.map(([v,t])=>h('option',{value:v,selected:v===value},t)));
  return el;
}
sheetHooks.renderGuitarWorkspace = (ctx,{width}) => {
  const g=ctx.guitarWorkspace ??= {octave:0,frets:19,techniques:true};
  const change=(key,value)=>{g[key]=value;ctx.rerender();};
  const source=ctx.ed.doc.melody||[];
  const sig=JSON.stringify([g.octave,g.frets,g.techniques,source,ctx.ed.doc.chords,ctx.ed.doc.bars,ctx.ed.doc.beatsPerBar]);
  if(g.sig!==sig) {
    g.sig=sig;
    g.notes=arrangeGuitarSolo(ctx.ed.doc,{octave:g.octave,maxFret:g.frets,techniques:g.techniques});
  }
  const invalid=g.notes.filter(n=>n.unplayable).length;
  const warning=!g.notes.length?'先在 Lead Sheet 辨識或加入旋律。':invalid?
    `${invalid} 個音無法排入指板。超出音域可改八度／品數；重疊音請回原譜檢查。`:'';
  const controls=h('div',{class:'score-workspace-controls no-print'},
    h('label',null,'音高 ',select(g.octave,[[0,'原音高'],[12,'高八度'],[-12,'低八度']],v=>change('octave',v))),
    h('label',null,'最高品 ',select(g.frets,[19,20,22,24].map(n=>[n,String(n)]),v=>change('frets',v))),
    h('label',{class:'check'},h('input',{type:'checkbox',checked:g.techniques,onchange:e=>change('techniques',e.target.checked)}),'槌音／勾音／滑音'),
    h('button',{class:'btn',onclick:()=>sheetHooks.openGuitarTab?.(ctx,g)},'查看逐音指法'));
  const box=h('section',{class:'score-workspace'},h('h2',null,'吉他 · 獨奏'),
    h('p',{class:'muted score-workspace-help'},'旋律搭配拇指低音，指法與技巧為編排建議。'),
    controls);
  if(warning){box.append(h('p',{class:'muted',role:'status'},warning));return {el:box,barEls:new Map()};}
  const xml=toGuitarTabXML(ctx.ed,ctx.project.name+' · 吉他獨奏',g.notes);
  const staff=renderStaff(ctx,{width,xml});
  ctx.workspaceExport=()=>({xml,suffix:'-吉他獨奏'});
  box.append(staff.el);
  return {el:box,barEls:staff.barEls};
};

async function runDrums(ctx, state) {
  if(state.job)return;
  const job={abort:new AbortController()}, notify=()=>{if(ctx.root?.isConnected)ctx.rerender();};
  const progress=text=>{
    if(state.job!==job)return;
    state.status=text;
    if(state.statusEl)state.statusEl.textContent=text;
  };
  state.job=job;state.status='讀取作品原音…';notify();
  try {
    const blob=await store.getAudio(ctx.project.id);
    if(state.job!==job)return;
    if(!blob)throw new Error('作品沒有原音檔');
    const r=await recognizeInstrument(blob,{
      mode:'drums',duration:ctx.project.audio?.duration,maxSeconds:entitlement.maxSeconds,
      signal:job.abort.signal,progress,
    });
    if(state.job!==job)return;
    try {
      await ctx.saveInstrumentTake('drums', r);
    } catch (e) {
      if(state.job===job) state.status='辨識完成，但未儲存：'+(e?.message||e);
      return;
    }
    if(state.job!==job)return;
    state.status='';
  } catch(e) {
    if(state.job!==job)return;
    state.status='辨識失敗：'+(e?.message||e);
  } finally {
    if(state.job===job){state.job=null;notify();}
  }
}
sheetHooks.renderDrumWorkspace = (ctx,{width}) => {
  const d=ctx.drumWorkspace ??= {job:null,status:''};
  const take=ctx.instrumentTakes?.drums?.original;
  const events=take?.events;
  const restored=take ? `已儲存 ${events.length} 次擊打（${instrumentEngineName(take.method)}），請核對鼓件與拍點。${take.notice ? ' ' + take.notice : ''}` : '尚未辨識鼓點。';
  const cancel=()=>{d.job?.abort.abort();d.job=null;};
  ctx.disposeDrums=()=>{cancel();ctx.closeDrumPreview?.();};
  const status=d.statusEl=h('p',{class:'muted',role:'status'},d.status||restored);
  const box=h('section',{class:'score-workspace'},h('h2',null,'鼓譜'),
    h('p',{class:'muted score-workspace-help'},'使用作品原音與拍格，轉譜前請核對拍號和第一拍。鼓件分為大鼓、小鼓、中鼓與鈸／踩鈸；實際鼓件可能不同。'),
    h('div',{class:'score-workspace-controls no-print'},
      h('button',{class:'btn primary',disabled:!!d.job,onclick:()=>runDrums(ctx,d)},events?'重新辨識鼓組':'辨識鼓組'),
      !isLocalDrumSite() ? h('a',{href:LOCAL_DRUMS_DOC,target:'_blank',rel:'noopener'},'本機高精度說明') : null,
      d.job?h('button',{class:'btn',onclick:()=>{cancel();d.status='已取消辨識';ctx.rerender();}},'取消'):null,
      events?.length&&sheetHooks.previewDrums?h('button',{class:'btn',onclick:()=>sheetHooks.previewDrums(ctx,events)},'試聽／停止鼓譜'):null),
    status,
    h('p',{class:'muted small'},'試聽取樣：ScrollScore／',h('a',{href:'https://github.com/stevenmusic/drum-samples',target:'_blank',rel:'noopener'},'Wilkinson Audio Naked Drums'),
      '（',h('a',{href:'https://creativecommons.org/licenses/by/4.0/',target:'_blank',rel:'noopener'},'CC BY 4.0'),'）。'));
  let barEls=new Map();
  if(events?.length){
    try{
      const xml=toDrumXML(ctx.ed.doc,ctx.project.name+' · 鼓譜',events);
      ctx.workspaceExport=()=>({xml,suffix:'-鼓譜'});
      const staff=renderStaff(ctx,{width,xml});box.append(staff.el);barEls=staff.barEls;
    }catch(e){box.append(h('p',{class:'muted'},e?.message||'目前拍格無法產出鼓譜'));}
  }
  return {el:box,barEls};
};
