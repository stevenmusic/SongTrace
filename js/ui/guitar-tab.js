import { h, openPanel, toast, errMsg } from './dom.js';
import { sheetHooks } from './sheet-hooks.js';
import { entitlement } from '../entitlement.js';
import { arrangeGuitarSolo } from '../arrange/guitar-tab.js';
import { toGuitarTabXML } from '../export/guitar-tab-xml.js';
import { printScore } from '../export/print-score.js';
import { safeName, shareFile } from '../export/share.js';
import { tickTime } from '../analysis/melody.js';

const label = {'hammer-on':'槌音 H','pull-off':'勾音 P','slide':'滑音 S'};
sheetHooks.openGuitarTab = (ctx, config={}) => {
  const ed=ctx.ed, preview=h('div');
  const enabled=h('input',{type:'checkbox',checked:config.techniques ?? true});
  const octave=h('select',{class:'text',id:'guitar-tab-octave'},[
    h('option',{value:0},'原音高'),h('option',{value:12},'高八度'),h('option',{value:-12},'低八度'),
  ]);
  const fretLimit=h('select',{class:'text',id:'guitar-tab-frets'},
    [19,20,22,24].map(n=>h('option',{value:n},String(n))));
  const reasons={'out-of-range':'超出指板範圍',overlap:'和前音重疊', 'invalid-note':'資料無效'};
  let notes=[], page=0;
  function update(){
    notes=arrangeGuitarSolo(ed.doc,{octave:Number(octave.value),techniques:enabled.checked,maxFret:Number(fretLimit.value)});
    page=0; paint();
  }
  async function output(pdf){
    if(!entitlement.canExport){sheetHooks.openPaywall?.();return;}
    try{
      const title=ctx.project.name+' - 吉他 TAB';
      const xml=toGuitarTabXML(ed,title,notes);
      if(pdf) await printScore(ctx,{view:'staff'},{xml,suffix:'-吉他TAB'});
      else if(await shareFile(new Blob([xml],{type:'application/vnd.recordare.musicxml+xml'}),safeName(title)+'.musicxml')==='downloaded') toast('已下載吉他 TAB');
    }catch(err){toast('無法匯出吉他 TAB：'+errMsg(err));}
  }
  function paint(){
    const invalid=notes.filter(n=>n.unplayable).length;
    const nav=notes.length>24?h('div',{class:'row'},
      h('button',{class:'btn',disabled:!page,onclick:()=>{page--;paint();}},'上一頁'),
      h('span',null,`${page+1} / ${Math.ceil(notes.length/24)}`),
      h('button',{class:'btn',disabled:(page+1)*24>=notes.length,onclick:()=>{page++;paint();}},'下一頁')):null;
    preview.replaceChildren(
      h('p',{class:'muted'},!notes.length?'作品尚無旋律，先辨識或編輯旋律。':invalid?
         `${invalid} 個音無法編排。超出範圍可試八度選項；重疊音請先在原譜修正。`:
         `${notes.length} 個音 · ${notes.filter(n=>n.technique).length} 個技巧建議`),
      notes.length?h('div',{class:'row'},
        h('button',{class:'btn',disabled:!!invalid,onclick:()=>output(false)},'吉他 TAB MusicXML'),
        h('button',{class:'btn',disabled:!!invalid,onclick:()=>output(true)},'吉他 TAB PDF')):null,
      h('ul',{class:'menu-list'},notes.slice(page*24,page*24+24).map((n,i)=>h('li',null,
        h('button',{onclick:()=>ctx.player?.playFrom(Math.max(0,tickTime(ed.doc.beats,n.s)))},
          `${page*24+i+1}. ${n.unplayable?`音高 ${n.p}（${reasons[n.reason] || "無法編排"}）`:`第 ${n.string} 弦 · ${n.fret} 格 · ${n.finger?`指 ${n.finger}`:'空弦'}`}`,
          n.thumbNote?h('span',{class:'note'},'拇指 · 第 '+n.thumbNote.string+' 弦 '+n.thumbNote.fret+' 品'):null,
          n.technique?h('span',{class:'note'},label[n.technique]):null)))),
      nav);
  }
  enabled.addEventListener('change',update);octave.addEventListener('change',update);fretLimit.addEventListener('change',update);
  openPanel(close=>h('div',null,h('h3',null,'吉他獨奏 TAB'),
    h('p',{class:'muted'},'標準調弦 EADGBE。低音與技巧為獨奏編排建議。'),
    h('label',{class:'field',for:octave.id},'僅調整 TAB 的音域'),octave,
    h('label',{class:'field',for:fretLimit.id},'指板最高品格（古典吉他常用 19）'),fretLimit,
    h('label',{class:'check'},enabled,'建議槌音、勾音、滑音'),preview,
    h('button',{class:'btn',onclick:close},'關閉')));
  octave.value=String(config.octave??0);fretLimit.value=String(config.frets??19);
  update();
};
