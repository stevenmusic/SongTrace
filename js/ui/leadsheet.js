// 和弦譜繪製：段落 → 小節格 → 和弦
import { h } from './dom.js';
import { chordParts, numeralParts, isNC } from '../theory/chord.js';
import { keyLabel } from '../theory/notes.js';

const GROUP_COLORS = 8;
export function groupColor(group) {
  let x = 0;
  for (const c of String(group)) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return `var(--g${x % GROUP_COLORS})`;
}

/** 依畫面寬度與字級決定每行幾小節（4 的因數或倍數，讀起來最順） */
export function columnsFor(width, chordSize) {
  const fit = Math.floor(width / (chordSize * 2.9));
  return fit >= 8 ? 8 : fit >= 4 ? 4 : fit >= 2 ? 2 : 1;
}

/** 一組和弦文字（根音、m、上標、延伸音、低音） */
function chordPieces(p) {
  // 小三和弦的 m 跟根音同大小，其餘（7、maj7、sus4…）用上標
  let inline = '', sup = p.sym || '';
  if (/^m(?!aj)/.test(sup)) { inline = 'm'; sup = sup.slice(1); }
  return [p.root, inline, sup ? h('sup', null, sup) : null,
    p.ext ? h('sup', { class: 'ext' }, p.ext) : null,
    p.bass ? h('span', { class: 'slash' }, '/' + p.bass) : null];
}

export function chordEl(c, key, settings, { unsure = false } = {}) {
  if (isNC(c)) return h('span', { class: 'chord nc' }, 'N.C.');
  const cls = 'chord' + (unsure ? ' unsure' : '');
  let el;
  if (settings.notation === 'both') {
    el = h('span', { class: cls + ' both' },
      h('span', { class: 'num-line' }, ...chordPieces(numeralParts(c, key, settings))),
      h('span', { class: 'let-line' }, ...chordPieces(chordParts(c, key))));
  } else {
    const p = settings.notation === 'roman' ? numeralParts(c, key, settings) : chordParts(c, key);
    el = h('span', { class: cls }, ...chordPieces(p));
  }
  // 和弦名稱的寬度（以字數估計）：格子太窄時 CSS 依這個值自動縮小字，不會被切掉
  const lines = el.classList.contains('both') ? [...el.children] : [el];
  el.style.setProperty('--len', Math.max(...lines.map((l, i) => textWeight(l) * (i ? 0.58 : 1))).toFixed(2));
  return el;
}
/** 估計字寬：上標小一點 */
function textWeight(node) {
  let w = 0;
  for (const n of node.childNodes) {
    if (n.nodeType === 3) w += [...n.textContent].length;
    else w += textWeight(n) * (n.tagName === 'SUP' ? 0.6 : 1);
  }
  return w;
}

/**
 * 繪製整份譜。回傳 { el, barEls: Map(barIndex → 元素) }
 * handlers: onBar(barIndex, beat), onSection(sec)
 */
export function renderLeadSheet(ed, settings, { width, onBar, onSection, loop }) {
  const doc = ed.doc;
  const cols = columnsFor(width, settings.chordSize);
  const barEls = new Map();
  const all = ed.displayBars();
  const root = h('div', { class: 'sheet' });

  let shownBefore = false;
  doc.sections.forEach((sec, si) => {
    const bars = all.filter(b => (b.index < 0 ? si === 0 : b.index >= sec.startBar && b.index < sec.endBar));
    if (!bars.length) return; // 整段都在音樂開始之前（已略過）
    const firstShown = !shownBefore; shownBefore = true;
    const key = ed.keyOfSection(sec);
    const prevKey = si ? ed.keyOfSection(doc.sections[si - 1]) : null;
    const keyChanged = prevKey && (prevKey.tonic !== key.tonic || prevKey.mode !== key.mode);
    const links = ed.linkedSections(sec).length;
    const color = groupColor(sec.group);
    const head = h('button', { class: 'sec-head', onclick: () => onSection && onSection(sec) },
      h('span', { class: 'sec-label', style: { color } }, sec.label),
      firstShown || keyChanged || sec.key ? h('span', { class: 'sec-key' }, (keyChanged ? '轉調 → ' : 'Key ') + keyLabel(key)) : null,
      links ? h('span', { class: 'sec-link' }, `🔗 連動 ${links + 1} 段`) : null,
    );
    const grid = h('div', { class: 'bars', style: { '--cols': cols } });
    bars.forEach((bar, i) => {
      const el = renderBar(ed, bar, key, settings, loop);
      // 每一行最後一小節畫結束線（行不滿時線不會跑到最右邊）
      if ((i + 1) % cols === 0 || i === bars.length - 1) el.classList.add('row-end');
      el.addEventListener('click', ev => {
        const slot = ev.target.closest('.slot');
        onBar && onBar(bar.index, slot ? +slot.dataset.beat : bar.start);
      });
      barEls.set(bar.index, el);
      grid.append(el);
    });
    root.append(h('div', { class: 'section', dataset: { id: sec.id } }, head, grid));
  });
  return { el: root, barEls };
}

function renderBar(ed, bar, key, settings, loop) {
  const doc = ed.doc;
  const pts = [bar.start];
  for (const e of doc.chords) if (e.b > bar.start && e.b < bar.end) pts.push(e.b);
  const el = h('div', {
    class: 'mbar' + (bar.pickup ? ' pickup' : '') + (loop && bar.index >= loop[0] && bar.index <= loop[1] ? ' inloop' : ''),
    dataset: { bar: bar.index },
  }, h('span', { class: 'num' }, bar.pickup ? '弱起' : bar.num));
  pts.forEach((b, i) => {
    const next = i + 1 < pts.length ? pts[i + 1] : bar.end;
    const ev = ed.chordAt(b);
    const starts = ev.b === b;
    const span = Math.max(1, next - b);
    el.append(h('div', { class: 'slot', dataset: { beat: b }, style: { flexGrow: span } },
      chordEl(ev, key, settings, { unsure: starts && ev.conf != null && ev.conf < 0.5 && !ev.edited })));
  });
  return el;
}
