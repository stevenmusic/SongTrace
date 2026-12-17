// 設定面板：主題、字級、記譜方式、小調系統
import { h, openPanel } from './dom.js';
import { getSettings, setSetting } from '../settings.js';

function seg(options, current, onPick) {
  const wrap = h('div', { class: 'seg seg-fill' });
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
  // 小調系統只顯示目前選的那一種的說明，一行就好
  const minorHint = h('p', { class: 'set-hint' });
  const MINOR_HINT = { vi: '小調歌用關係大調算級數：A 小調的 Am 寫 vi。', i: '以小調主音為 i：Am 寫 i，C 寫 III。' };
  const showMinor = v => { minorHint.textContent = MINOR_HINT[v] || ''; };
  showMinor(s.minorSystem);
  const row = (label, control) => h('div', { class: 'set-row' }, h('div', { class: 'set-label' }, label), control);
  openPanel(close => h('div', { class: 'settings' },
    h('h3', null, '設定'),
    h('section', { class: 'set-group' },
      h('h4', null, '外觀'),
      row('主題', seg([['light', '淺色'], ['dark', '深色'], ['auto', '系統']], s.theme, v => setSetting('theme', v))),
      row('和弦字級', chordSizeControl()),
    ),
    h('section', { class: 'set-group' },
      h('h4', null, '和弦寫法'),
      row('顯示', seg([['letter', '英文'], ['roman', '級數'], ['both', '兩者']], s.notation, v => setSetting('notation', v))),
      row('級數', seg([['number', '1 2m 5⁷'], ['roman', 'I ii V⁷']], s.numeralStyle, v => setSetting('numeralStyle', v))),
      row('小調', seg([['vi', 'Am = vi'], ['i', 'Am = i']], s.minorSystem, v => { setSetting('minorSystem', v); showMinor(v); })),
      minorHint,
    ),
    h('section',{class:'set-group'},h('label',{class:'check'},
      h('input',{type:'checkbox',checked:s.autoLyrics,onchange:e=>setSetting('autoLyrics',e.target.checked)}),'匯入時自動配詞'),
      h('p',{class:'set-hint'},'只將檔名推測的歌名和歌手傳至 LRCLIB，不上傳音檔。')),
    extra ? h('section', { class: 'set-group' }, extra(close)) : null,
    h('details', { class: 'set-about' },
      h('summary', null, '關於與授權'),
      h('p', null, '鋼琴音色：Salamander Grand Piano V3（Alexander Holm，CC BY 3.0）、Accurate-Salamander V6.2（Chisato Yamauchi，CC BY 3.0），ScrollScore 調整版。'),
      h('p', null, '殘響：Detmold SRIR（CC BY 4.0）。'),
      h('p', null, '五線譜：OpenSheetMusicDisplay（BSD-3）、Bravura 字型（SIL OFL）。'),
    ),
    h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: close }, '完成')),
  ));
}
