import { h, toast } from './dom.js';
import { sheetHooks } from './sheet-hooks.js';
import { renderStaff } from './staff.js';
import { arrangeGuitarTab } from '../arrange/guitar-tab.js';
import { toGuitarTabXML } from '../export/guitar-tab-xml.js';
import { toDrumXML } from '../export/drum-xml.js';
import { store } from '../model/store.js';
import { decodeToMono } from '../audio/decode.js';
import { entitlement } from '../entitlement.js';
import { analyzeLocalDrums, isLocalDrumSite, localDrumStatus, LOCAL_DRUMS_DOC } from '../analysis/local-drums.js';

function select(value, options, changed) {
  const el=h('select',{class:'text',onchange:e=>changed(Number(e.target.value))},
    options.map(([v,t])=>h('option',{value:v,selected:v===value},t)));
  return el;
}
sheetHooks.renderGuitarWorkspace = (ctx,{width}) => {
  const g=ctx.guitarWorkspace ??= {octave:0,frets:19,techniques:true};
  const change=(key,value)=>{g[key]=value;ctx.rerender();};
  const source=ctx.ed.doc.melody||[];
  const sig=JSON.stringify([g.octave,g.frets,g.techniques,source]);
  if(g.sig!==sig) {
    g.sig=sig;
    g.notes=arrangeGuitarTab(source.map(n=>({...n,p:n.p+g.octave})),{maxFret:g.frets,techniques:g.techniques});
  }
  const invalid=g.notes.filter(n=>n.unplayable).length;
  const warning=!g.notes.length?'先在 Lead Sheet 辨識或加入旋律。':invalid?
    `${invalid} 個音無法排入指板。超出音域可改八度／品數；重疊音請回原譜檢查。`:'';
  const controls=h('div',{class:'score-workspace-controls no-print'},
    h('label',null,'音高 ',select(g.octave,[[0,'原音高'],[12,'高八度'],[-12,'低八度']],v=>change('octave',v))),
    h('label',null,'最高品 ',select(g.frets,[19,20,22,24].map(n=>[n,String(n)]),v=>change('frets',v))),
    h('label',{class:'check'},h('input',{type:'checkbox',checked:g.techniques,onchange:e=>change('techniques',e.target.checked)}),'槌音／勾音／滑音'),
    h('button',{class:'btn',onclick:()=>sheetHooks.openGuitarTab?.(ctx,g)},'查看逐音指法'));
  const box=h('section',{class:'score-workspace'},h('h2',null,'吉他 · 單音旋律'),
    h('p',{class:'muted score-workspace-help'},'五線譜與六線譜對齊。技巧是編排建議，原譜不會改動。多聲部完整獨奏尚未開放。'),
    controls);
  if(warning){box.append(h('p',{class:'muted',role:'status'},warning));return {el:box,barEls:new Map()};}
  const xml=toGuitarTabXML(ctx.ed,ctx.project.name+' · 吉他旋律',g.notes);
  const staff=renderStaff(ctx,{width,xml});
  ctx.workspaceExport=()=>({xml,suffix:'-吉他旋律'});
  box.append(staff.el);
  return {el:box,barEls:staff.barEls};
};

function runDrums(ctx, state, precise = false) {
  if(state.job)return;
  const job={}, notify=()=>{if(ctx.root?.isConnected)ctx.rerender();};
  state.job=job;state.status='讀取作品原音…';notify();
  (async()=>{
    try {
      const blob=await store.getAudio(ctx.project.id);
      if(state.job!==job)return;
      if(!blob)throw new Error('作品沒有原音檔');
      if(precise){
        const config=await localDrumStatus();
        if(state.job!==job)return;
        if(!config?.drums||!config.separate)throw new Error('尚未安裝模型或啟用本機研究分軌');
        job.abort=new AbortController();
        state.status='本機分軌並辨識中（限前 180 秒，可能需要數分鐘）…';
        if(state.statusEl)state.statusEl.textContent=state.status;
        const r=await analyzeLocalDrums(blob,{split:true,maxSeconds:entitlement.maxSeconds,signal:job.abort.signal});
        if(state.job!==job)return;
        state.job=null;state.events=r.events;
        state.status=state.events.length
          ? `辨識到 ${state.events.length} 次擊打（HTDemucs＋ADT_STR，請核對鼓件與拍點）。`
          : '本機模型未找到清楚的鼓點。';
        notify();return;
      }
      const {signal,sampleRate}=await decodeToMono(blob,{maxSeconds:entitlement.maxSeconds});
      if(state.job!==job)return;
      const worker=job.worker=new Worker(new URL('../analysis/instrument-worker.js',import.meta.url),{type:'module'});
      const finish=()=>{
        if(state.job!==job)return false;
        worker.terminate();state.job=null;return true;
      };
      const fail=msg=>{if(finish()){state.status='辨識失敗：'+msg;notify();}};
      worker.onerror=e=>fail(e.message||'無法啟動辨識');
      worker.onmessage=({data})=>{
        if(state.job!==job)return;
        if(data.type==='progress'){
          state.status=`${data.stage||'辨識中'}… ${Math.round(data.p*100)}%`;
          if(state.statusEl)state.statusEl.textContent=state.status;
        }else if(data.type==='error')fail(data.message);
        else if(data.type==='done'&&finish()){
          state.events=data.events;
          state.status=state.events.length?`辨識到 ${state.events.length} 次擊打，請核對鼓件與拍點。`:'未偵測到清楚的鼓點。';
          notify();
        }
      };
      worker.postMessage({signal,sampleRate,mode:'drums',method:'dsp'},[signal.buffer]);
    }catch(e){
      if(state.job===job){job.worker?.terminate();state.job=null;state.status='辨識失敗：'+(e?.message||e);notify();}
    }
  })();
}
sheetHooks.renderDrumWorkspace = (ctx,{width}) => {
  const d=ctx.drumWorkspace ??= {events:null,job:null,status:'尚未辨識鼓點。'};
  const cancel=()=>{d.job?.worker?.terminate();d.job?.abort?.abort();d.job=null;};
  ctx.disposeDrums=()=>{cancel();ctx.closeDrumPreview?.();};
  const status=d.statusEl=h('p',{class:'muted',role:'status'},d.status);
  const box=h('section',{class:'score-workspace'},h('h2',null,'鼓譜'),
    h('p',{class:'muted score-workspace-help'},'使用作品原音與拍格，轉譜前請核對拍號和第一拍。鼓件分為大鼓、小鼓、通鼓與鈸／踩鈸；實際鼓件可能不同。'),
    h('div',{class:'score-workspace-controls no-print'},
      h('button',{class:'btn primary',disabled:!!d.job,onclick:()=>runDrums(ctx,d)},d.events?'重新辨識鼓組':'辨識鼓組'),
      isLocalDrumSite() ? h('button',{class:'btn',disabled:!!d.job,onclick:()=>runDrums(ctx,d,true)},'高精度分軌辨識（研究）')
        : h('a',{href:LOCAL_DRUMS_DOC,target:'_blank',rel:'noopener'},'高精度鼓：本機安裝'),
      d.job?h('button',{class:'btn',onclick:()=>{cancel();d.status='已取消辨識';ctx.rerender();}},'取消'):null,
      d.events?.length&&sheetHooks.previewDrums?h('button',{class:'btn',onclick:()=>sheetHooks.previewDrums(ctx,d.events)},'試聽／停止鼓譜'):null),
    status,
    h('p',{class:'muted small'},'試聽取樣：ScrollScore／',h('a',{href:'https://github.com/stevenmusic/drum-samples',target:'_blank',rel:'noopener'},'Wilkinson Audio Naked Drums'),
      '（',h('a',{href:'https://creativecommons.org/licenses/by/4.0/',target:'_blank',rel:'noopener'},'CC BY 4.0'),'）。'));
  let barEls=new Map();
  if(d.events?.length){
    try{
      const xml=toDrumXML(ctx.ed.doc,ctx.project.name+' · 鼓譜',d.events);
      ctx.workspaceExport=()=>({xml,suffix:'-鼓譜'});
      const staff=renderStaff(ctx,{width,xml});box.append(staff.el);barEls=staff.barEls;
    }catch(e){box.append(h('p',{class:'muted'},e?.message||'目前拍格無法產出鼓譜'));}
  }
  return {el:box,barEls};
};
