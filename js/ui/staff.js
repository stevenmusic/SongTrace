// 五線譜：把匯出的 MusicXML 交給 OpenSheetMusicDisplay（BSD-3 授權，從 CDN 載入）繪製
// 五線譜只供檢視與列印；修改旋律請用簡譜，修改和弦請用和弦譜。
import { h } from './dom.js';
import { toMusicXML } from '../export/musicxml.js';

export const OSMD_URL = 'https://cdn.jsdelivr.net/npm/opensheetmusicdisplay@3.0.0/build/opensheetmusicdisplay.min.js';

let loading = null;
export function loadOSMD() {
  if (window.opensheetmusicdisplay) return Promise.resolve(window.opensheetmusicdisplay);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = OSMD_URL;
      s.async = true;
      s.onload = () => (window.opensheetmusicdisplay ? resolve(window.opensheetmusicdisplay) : reject(new Error('五線譜元件載入失敗')));
      s.onerror = () => { loading = null; s.remove(); reject(new Error('需要網路才能第一次載入五線譜元件')); };
      document.head.append(s);
    });
  }
  return loading;
}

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
  loadOSMD().then(async lib => {
    const osmd = new lib.OpenSheetMusicDisplay(box, {
      autoResize: false, backend: 'svg', drawTitle: false, drawPartNames: false,
      drawingParameters: width < 600 ? 'compacttight' : 'default',
      newSystemFromXML: false, autoBeam: true,
    });
    osmd.zoom = width < 600 ? 0.7 : 0.9;
    await osmd.load(xml);
    osmd.render();
    status.remove();
  }).catch(err => {
    cache = { key: '', el: null };
    status.textContent = err.message || '五線譜繪製失敗';
  });
  return { el, barEls };
}
