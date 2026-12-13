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
let cache = { key: '', el: null };

export function renderStaff(ctx, { width, xml = null }) {
  xml ??= toMusicXML(ctx.ed, ctx.project.name);
  const key = xml.replace(/<encoding-date>.*?<\/encoding-date>/, '') + '|' + Math.round(width / 50);
  const barEls = new Map();
  if (cache.key === key && cache.el) return { el: cache.el, barEls };
  const box = h('div', { class: 'staff-box' });
  const status = h('p', { class: 'muted' }, '五線譜載入中…');
  const el = h('div', { class: 'staff-view' }, status, box);
  cache = { key, el };
  Promise.all([loadOSMD(), loadEngrave()]).then(async ([lib, E]) => {
    const osmd = new lib.OpenSheetMusicDisplay(box, {
      autoResize: false, backend: 'svg', drawTitle: false, drawSubtitle: false, drawComposer: false, drawLyricist: false,
      drawPartNames: false, drawMeasureNumbers: true,
      drawingParameters: width < 600 ? 'compacttight' : 'default',
      newSystemFromXML: false, autoBeam: false, // 符尾由記譜規則（autoBeamMusicXML）處理
    });
    E.engraveSetup(osmd);
    // 多行排版（ScrollScore 是單行橫向捲動）：段落記號畫在下一行和弦名稱的上面，行距太小會看起來像屬於上一行
    if (/<rehearsal>/.test(xml)) osmd.EngravingRules.MinSkyBottomDistBetweenSystems = 7;
    const finalXml = E.engraveXML(xml);
    await osmd.load(finalXml);
    E.engraveAfterLoad(osmd, finalXml);
    osmd.zoom = width < 600 ? 0.7 : 0.9;
    E.engraveRender(osmd);
    E.engraveSVG(osmd, box);
    status.remove();
  }).catch(err => {
    console.error(err);
    cache = { key: '', el: null };
    status.textContent = err?.message || '五線譜繪製失敗';
  });
  return { el, barEls };
}
