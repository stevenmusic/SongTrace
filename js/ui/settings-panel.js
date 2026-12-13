// 設定面板：主題、字級、記譜方式、小調系統
import { h, openPanel } from './dom.js';
import { getSettings, setSetting } from '../settings.js';

function seg(options, current, onPick) {
  const wrap = h('div', { class: 'seg' });
  const render = val => {
    wrap.replaceChildren(...options.map(([v, label]) =>
      h('button', { class: v === val ? 'on' : '', onclick: () => { onPick(v); render(v); } }, label)));
  };
  render(current);
  return wrap;
}

export function chordSizeControl() {
  const s = getSettings();
  const out = h('span', { style: { minWidth: '52px', textAlign: 'right', fontWeight: 700 } }, s.chordSize + 'px');
  const range = h('input', { type: 'range', min: 20, max: 48, step: 2, value: s.chordSize });
  range.addEventListener('input', () => { setSetting('chordSize', +range.value); out.textContent = range.value + 'px'; });
  return h('div', { class: 'sizer' },
    h('span', { style: { fontSize: '16px', fontWeight: 700 } }, 'A'), range,
    h('span', { style: { fontSize: '26px', fontWeight: 700 } }, 'A'), out);
}

export function openSettings({ extra } = {}) {
  const s = getSettings();
  openPanel(close => h('div', null,
    h('h3', null, '設定'),
    h('div', { class: 'label' }, '外觀'),
    seg([['light', '淺色'], ['dark', '深色'], ['auto', '跟隨系統']], s.theme, v => setSetting('theme', v)),
    h('div', { class: 'label' }, '和弦字級'),
    chordSizeControl(),
    h('div', { class: 'label' }, '顯示方式'),
    seg([['letter', '英文和弦'], ['roman', '級數'], ['both', '一起顯示']], s.notation, v => setSetting('notation', v)),
    h('div', { class: 'label' }, '級數寫法'),
    seg([['number', '數字（1 2m7 5⁷）'], ['roman', '羅馬（I ii7 V7）']], s.numeralStyle, v => setSetting('numeralStyle', v)),
    h('div', { class: 'label' }, '小調的級數'),
    seg([['vi', 'vi 系統（Am = vi）'], ['i', 'i 系統（Am = i）']], s.minorSystem, v => setSetting('minorSystem', v)),
    h('p', { class: 'muted small' }, 'vi 系統：小調歌曲用關係大調來算級數（A 小調的 Am 寫 vi）。i 系統：以小調主音為 i（Am 寫 i，C 寫 III）。'),
    extra ? extra(close) : null,
    h('p', { class: 'muted small credits' },
      '鋼琴音色：Salamander Grand Piano V3（Alexander Holm，CC BY 3.0）、Accurate-Salamander V6.2（Chisato Yamauchi，CC BY 3.0），ScrollScore 調整版；殘響：Detmold SRIR（CC BY 4.0）。五線譜：OpenSheetMusicDisplay（BSD-3）、Bravura 字型（SIL OFL）。'),
    h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: close }, '完成')),
  ));
}
