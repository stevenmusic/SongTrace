// 和弦圖：吉他／烏克麗麗／曼陀林的按法圖（SVG）、曲首和弦總表、移調夾建議
import { h, openPanel, toast } from './dom.js';
import { getSettings, setSetting } from '../settings.js';
import { chordParts, transposeChord, normExt } from '../theory/chord.js';
import { transposeKey, keyLabel } from '../theory/notes.js';
import { INSTRUMENTS, voicings, songChords, capoSuggestions } from '../theory/fretboard.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const k of kids) if (k != null) el.append(k);
  return el;
};

/** 一個按法的 SVG 圖（直的是弦、橫的是格） */
export function diagramSVG(v, instName) {
  const inst = INSTRUMENTS[instName];
  const n = inst.tuning.length;
  const rows = Math.max(4, inst.span);
  const gap = 13, fg = 15, left = 16, top = 18;
  const W = left + gap * (n - 1) + 14, H = top + fg * rows + 6;
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'diagram', role: 'img' });
  if (!v) {
    root.append(svg('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle', class: 'dg-none' }, '找不到按法'));
    return root;
  }
  const base = v.base;
  // 弦枕（第一把位時畫粗線）或起始格數
  if (base <= 1) root.append(svg('rect', { x: left - 1, y: top - 3, width: gap * (n - 1) + 2, height: 4, class: 'dg-nut' }));
  else root.append(svg('text', { x: left + gap * (n - 1) + 4, y: top + fg * 0.7, class: 'dg-base' }, String(base)));
  for (let r = 0; r <= rows; r++) root.append(svg('line', { x1: left, x2: left + gap * (n - 1), y1: top + r * fg, y2: top + r * fg, class: 'dg-fret' }));
  for (let s = 0; s < n; s++) root.append(svg('line', { x1: left + s * gap, x2: left + s * gap, y1: top, y2: top + rows * fg, class: 'dg-string' }));
  const off = base <= 1 ? 0 : base - 1;
  if (v.barre) {
    const y = top + (v.barre.fret - off - 0.5) * fg;
    root.append(svg('rect', { x: left + v.barre.from * gap - 5, y: y - 5, width: (v.barre.to - v.barre.from) * gap + 10, height: 10, rx: 5, class: 'dg-dot' }));
  }
  v.frets.forEach((f, s) => {
    const x = left + s * gap;
    if (f < 0) root.append(svg('text', { x, y: top - 6, 'text-anchor': 'middle', class: 'dg-mark' }, '×'));
    else if (f === 0) root.append(svg('circle', { cx: x, cy: top - 9, r: 3.6, class: 'dg-open' }));
    else if (!(v.barre && f === v.barre.fret && s >= v.barre.from)) root.append(svg('circle', { cx: x, cy: top + (f - off - 0.5) * fg, r: 5, class: 'dg-dot' }));
  });
  return root;
}

const chordKey = c => `${c.root}|${c.q}|${c.bass ?? ''}|${normExt(c.ext).join()}`;

/** 目前的樂器、移調夾、每個和弦選的按法（存在作品裡） */
export function diagramState(ed) {
  const s = getSettings();
  const inst = s.diagrams && s.diagrams !== 'off' ? s.diagrams : (s.lastInstrument || 'guitar');
  const arr = ed.doc.arrangements || {};
  return { inst, capo: arr.capo?.[inst] || 0, pick: arr.voicing?.[inst] || {} };
}

/**
 * 和弦總表（曲首）：每個和弦一張圖。點圖換下一種按法。
 */
export function chordSummary(ed, { inst, capo, pick, interactive = true }) {
  const list = songChords(ed.doc);
  const key = ed.doc.key;
  const shapeKey = transposeKey(key, -capo);
  const wrap = h('div', { class: 'chord-summary' });
  for (const { chord } of list) {
    const shape = transposeChord(chord, -capo);
    const vs = voicings(shape, inst);
    const k = chordKey(chord);
    const idx = Math.min(pick[k] || 0, Math.max(0, vs.length - 1));
    const card = h('button', {
      class: 'dg-card', type: 'button',
      'aria-label': `${chordParts(chord, key).text} 的按法`,
      onclick: () => {
        if (!interactive) return;
        if (vs.length < 2) { toast('這個和弦只找到一種按法'); return; }
        ed.setVoicing(inst, k, (idx + 1) % vs.length);
      },
    },
    h('span', { class: 'dg-name' }, chordParts(shape, shapeKey).text),
    capo ? h('span', { class: 'dg-real' }, '實際 ' + chordParts(chord, key).text) : null,
    diagramSVG(vs[idx], inst),
    interactive && vs.length > 1 ? h('span', { class: 'dg-alt' }, `${idx + 1}/${vs.length}`) : null);
    wrap.append(card);
  }
  return wrap;
}

/** 譜面上方的和弦總表（設定裡打開時顯示，也會印出來） */
export function summaryBlock(ed) {
  const s = getSettings();
  if (!s.diagrams || s.diagrams === 'off') return null;
  const st = diagramState(ed);
  if (!songChords(ed.doc).length) return null;
  return h('div', { class: 'summary-block' },
    h('div', { class: 'summary-head' }, `${INSTRUMENTS[st.inst].name}和弦`,
      st.capo ? h('span', { class: 'muted' }, `　移調夾第 ${st.capo} 格（用 ${keyLabel(transposeKey(ed.doc.key, -st.capo))} 調的指法）`) : null),
    chordSummary(ed, st));
}

/** 和弦圖面板：選樂器、移調夾建議、全部和弦 */
export function openDiagrams(ctx) {
  const { ed } = ctx;
  const body = h('div');
  const close = openPanel(body, { onClose: () => off() });
  const off = ed.onChange(() => body.isConnected && render());

  function render() {
    const s = getSettings();
    const st = diagramState(ed);
    const sugg = capoSuggestions(ed.doc, st.inst).slice(0, 3);
    const instSeg = h('div', { class: 'seg' }, ...Object.entries(INSTRUMENTS).map(([id, x]) =>
      h('button', { class: st.inst === id ? 'on' : '', onclick: () => {
        setSetting('lastInstrument', id);
        if (s.diagrams && s.diagrams !== 'off') setSetting('diagrams', id);
        render();
      } }, x.name)));
    const capoBtns = [];
    for (let c = 0; c <= 7; c++) {
      capoBtns.push(h('button', { class: 'key' + (st.capo === c ? ' on' : ''), onclick: () => ed.setCapo(st.inst, c) },
        c ? String(c) : '不夾', h('small', null, keyLabel(transposeKey(ed.doc.key, -c)))));
    }
    const showing = s.diagrams && s.diagrams !== 'off';
    body.replaceChildren(
      h('h3', null, '和弦圖'),
      instSeg,
      h('div', { class: 'label' }, '移調夾'),
      sugg.length ? h('p', { class: 'muted small' }, '最好按：',
        ...sugg.map((x, i) => h('button', { class: 'link-btn', onclick: () => ed.setCapo(st.inst, x.capo) },
          (i ? '、' : '') + (x.capo ? `夾第 ${x.capo} 格（${keyLabel(transposeKey(ed.doc.key, -x.capo))} 調指法）` : '不用夾')))) : null,
      h('div', { class: 'grid', style: { '--n': 8 } }, capoBtns),
      h('div', { class: 'label' }, '這首歌的和弦（點圖換別的按法）'),
      chordSummary(ed, st),
      h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: showing, onchange: e => setSetting('diagrams', e.target.checked ? st.inst : 'off') }),
        '在譜的最上面顯示和弦圖（列印時也會印出）'),
      h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: close }, '完成')),
    );
  }
  render();
}
