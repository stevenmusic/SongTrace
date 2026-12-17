// 五線譜：把匯出的 MusicXML 交給 OpenSheetMusicDisplay 2.0.0（BSD-3，放在 vendor/，讀不到才用 CDN）繪製，
// 再套用 ScrollScore 的記譜規則（engrave.js）。五線譜只供檢視與列印；修改旋律請用簡譜，修改和弦請用和弦譜。
import { h } from './dom.js';
import { toMusicXML } from '../export/musicxml.js';

// 跟 ScrollScore 同一版：記譜規則是針對這一版寫的
export const OSMD_LOCAL = 'vendor/opensheetmusicdisplay.min.js';
export const OSMD_URL = 'https://cdn.jsdelivr.net/npm/opensheetmusicdisplay@2.0.0/build/opensheetmusicdisplay.min.js';

function addScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => (window.opensheetmusicdisplay ? resolve(window.opensheetmusicdisplay) : reject(new Error('五線譜元件載入失敗')));
    s.onerror = () => { s.remove(); reject(new Error('需要網路才能第一次載入五線譜元件')); };
    document.head.append(s);
  });
}

let loading = null;
export function loadOSMD() {
  if (window.opensheetmusicdisplay) return Promise.resolve(window.opensheetmusicdisplay);
  if (!loading) {
    // 先讀本機的（App 離線可用、不從網路下載程式碼），讀不到才用 CDN
    loading = addScript(OSMD_LOCAL).catch(() => addScript(OSMD_URL)).catch(err => { loading = null; throw err; });
  }
  return loading;
}

let engraveMod = null;
const loadEngrave = () => (engraveMod ??= import('./engrave.js'));

// 同樣的內容不重畫（OSMD 繪製一首歌要一兩秒）


export function renderStaff(ctx, { width, xml = null }) {
  xml ??= toMusicXML(ctx.ed, ctx.project.name);
  const key = xml.replace(/<encoding-date>.*?<\/encoding-date>/, '') + '|' + Math.round(width / 50);
  const cache=ctx.staffCache ??= new Map();
  const previous=cache.get(key);
  if(previous){cache.delete(key);cache.set(key,previous);return previous;}
  const barEls = new Map();
  const box = h('div', { class: 'staff-box' });
  const status = h('p', { class: 'muted' }, '五線譜載入中…');
  const el = h('div', { class: 'staff-view' }, status, box);
  const result={el,barEls};
  cache.set(key,result);
  if(cache.size>5)cache.delete(cache.keys().next().value);
  drawStaff(box, xml, width).then(() => status.remove()).catch(err => {
    console.error(err);
    if(cache.get(key)===result)cache.delete(key);
    status.textContent = err?.message || '五線譜繪製失敗';
  });
  return result;
}


// PDF 用獨立的 A4 版面，不從螢幕寬度或捲動位置截圖。
// 保留 SVG 向量譜面，讓列印／另存 PDF 時文字與五線譜清晰。
export async function renderPrintStaff(box, xml, width) {
  await drawStaff(box, xml, width, { print: true });
}

async function drawStaff(box, xml, width, { print = false } = {}) {
  const [lib, E] = await Promise.all([loadOSMD(), loadEngrave()]);
  const osmd = new lib.OpenSheetMusicDisplay(box, {
    autoResize: false, backend: 'svg', drawTitle: print, drawSubtitle: false, drawComposer: false, drawLyricist: false,
    drawPartNames: false, drawMeasureNumbers: true,
    drawingParameters: width < 600 ? 'compacttight' : 'default',
    newSystemFromXML: false, autoBeam: false,
    // A drum kit stays on five lines even if the excerpt contains only one drum.
    ...(/<part-name>Drum Set<\/part-name>/.test(xml) ? {percussionOneLineCutoff:0} : {}),
    ...(print ? { pageFormat: 'A4_P', pageBackgroundColor: '#ffffff' } : {}),
  });
  E.engraveSetup(osmd);
  if (/<rehearsal>/.test(xml)) osmd.EngravingRules.MinSkyBottomDistBetweenSystems = 7;
  const finalXml = E.engraveXML(xml);
  await osmd.load(finalXml);
  E.engraveAfterLoad(osmd, finalXml);
  osmd.zoom = width < 600 ? 0.7 : 0.9;
  // Switching scores during load can detach a cached page. VexFlow needs
  // a measurable SVG for section labels even when that page is off screen.
  let host,anchor;
  if(!box.isConnected||!box.clientWidth){
    anchor=document.createComment('staff');
    box.replaceWith(anchor);
    host=h('div',{'aria-hidden':'true',style:{position:'absolute',left:'-20000px',top:'0',width:Math.max(300,width)+'px',visibility:'hidden'}});
    // During print preview the stylesheet hides siblings of #print-score.
    // Keep this temporary measuring box in layout, never visible or printed.
    host.style.setProperty('display','block','important');
    document.body.append(host);
    host.append(box);
  }
  try{
    E.engraveRender(osmd);
    E.engraveSVG(osmd, box);
  }finally{
    if(host){anchor.replaceWith(box);host.remove()}
  }
}
