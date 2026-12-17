// 段落選單：改名稱、設定段落的調（中途轉調）、連動、分割、合併
import { h, openPanel, toast } from './dom.js';
import { keyChoices, keyLabel, keyLabelZh } from '../theory/notes.js';
import { groupColor } from './leadsheet.js';

export const SECTION_LABELS = ['Intro', 'Verse', 'Pre-Chorus', 'Chorus', 'Bridge', 'Interlude', 'Solo', 'Outro'];

/** 選調面板。onPick(key | null)；allowInherit：顯示「跟全曲相同」 */
export function openKeyPicker({ title, current, inheritLabel, onPick }) {
  let mode = current?.mode || 'major';
  const body = h('div');
  const close = openPanel(body);
  function render() {
    const keys = [];
    for (let pc = 0; pc < 12; pc++) for (const k of keyChoices(pc, mode)) keys.push(k);
    body.replaceChildren(
      h('h3', null, title),
      h('p', { class: 'sub' }, '只改變音名的寫法與級數，不會移調。要移調請用上方的 ♭ − / ♯ + 按鈕。'),
      h('div', { class: 'seg' },
        h('button', { class: mode === 'major' ? 'on' : '', onclick: () => { mode = 'major'; render(); } }, '大調'),
        h('button', { class: mode === 'minor' ? 'on' : '', onclick: () => { mode = 'minor'; render(); } }, '小調')),
      h('div', { class: 'grid', style: { '--n': 5, marginTop: '12px' } }, keys.map(k => h('button', {
        class: 'key' + (current && current.tonic === k.tonic && current.mode === k.mode ? ' on' : ''),
        onclick: () => { onPick(k); close(); },
      }, keyLabel(k)))),
      inheritLabel ? h('div', { class: 'row' }, h('button', { class: 'btn block', onclick: () => { onPick(null); close(); } }, inheritLabel)) : null,
    );
  }
  render();
}

export function openSectionMenu(ctx, sec) {
  const { ed } = ctx;
  const body = h('div');
  const close = openPanel(body);

  function render() {
    sec = ed.doc.sections.find(s => s.id === sec.id) || sec;
    const linked = ed.linkedSections(sec);
    const sameName = ed.doc.sections.filter(s => s !== sec && s.label === sec.label && s.group !== sec.group
      && s.endBar - s.startBar === sec.endBar - sec.startBar);
    const key = ed.keyOfSection(sec);
    const barBtns = [];
    for (let b = sec.startBar + 1; b < sec.endBar; b++) {
      barBtns.push(h('button', { class: 'key', onclick: () => { ed.splitSection(sec.id, b); toast(`已從第 ${b + 1} 小節分成兩段`); close(); } }, String(b + 1)));
    }
    const idx = ed.doc.sections.indexOf(sec);
    body.replaceChildren(
      h('h3', null, h('span', { style: { color: groupColor(sec.group) } }, sec.label), h('span', { class: 'muted', style: { fontWeight: 500 } }, `　第 ${sec.startBar + 1}–${sec.endBar} 小節`)),
      h('div', { class: 'label' }, '段落名稱'),
      h('div', { class: 'grid', style: { '--n': 4 } }, SECTION_LABELS.map(l => h('button', {
        class: 'key' + (sec.label === l ? ' on' : ''), style: { fontSize: '16px' },
        onclick: () => { ed.updateSection(sec.id, { label: l }); render(); },
      }, l))),
      h('div', { class: 'label' }, '這段的調'),
      h('button', { class: 'btn block', onclick: () => openKeyPicker({
        title: `${sec.label} 的調`, current: key, inheritLabel: `跟全曲相同（${keyLabelZh(ed.doc.key)}）`,
        onPick: k => { ed.updateSection(sec.id, { key: k }); render(); },
      }) }, sec.key ? `${keyLabelZh(sec.key)}（中途轉調）` : `跟全曲相同：${keyLabelZh(ed.doc.key)}`),
      h('div', { class: 'label' }, '連動修改'),
      linked.length
        ? h('div', null,
          h('p', { class: 'sub', style: { margin: '0 0 6px' } }, '改這段的和弦時，以下段落會一起更新：'),
          linked.map(o => h('div', { class: 'check', style: { justifyContent: 'space-between' } },
            h('span', null, `${o.label}（第 ${o.startBar + 1}–${o.endBar} 小節）`),
            h('button', { class: 'btn', onclick: () => { ed.updateSection(o.id, { group: uniqueGroup(ed) }); render(); } }, '取消連動'))))
        : h('p', { class: 'sub', style: { margin: 0 } }, '這段目前沒有和其他段落連動。'),
      sameName.length ? h('button', { class: 'btn block', style: { marginTop: '8px' }, onclick: () => {
        ed.commit(doc => { doc.sections.forEach(s => { if (sameName.some(x => x.id === s.id)) s.group = sec.group; }); doc.sectionsEdited = true; });
        toast(`已和其他 ${sameName.length} 個「${sec.label}」連動`); render();
      } }, `和其他 ${sameName.length} 個「${sec.label}」連動`) : null,
      barBtns.length ? h('div', null, h('div', { class: 'label' }, '從第幾小節分成兩段'),
        h('div', { class: 'grid', style: { '--n': 6 } }, barBtns)) : null,
      h('div', { class: 'row' },
        idx + 1 < ed.doc.sections.length ? h('button', { class: 'btn', onclick: () => { ed.mergeWithNext(sec.id); toast('已和下一段合併'); close(); } }, '與下一段合併') : null,
        h('span', { style: { flex: 1 } }),
        h('button', { class: 'btn primary', onclick: close }, '完成')),
    );
  }
  render();
}

function uniqueGroup(ed) {
  const used = new Set(ed.doc.sections.map(s => s.group));
  for (let i = 0; ; i++) {
    const g = 'G' + i;
    if (!used.has(g)) return g;
  }
}

