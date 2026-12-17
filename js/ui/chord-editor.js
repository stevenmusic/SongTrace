import { readChord } from '../model/studio.js';
// 和弦編輯面板：點小節後出現。選拍子 → 選根音／種類／低音，改完立刻套用。
import { h, openPanel } from './dom.js';
import { QUALITIES, QUALITY_ORDER, EXTENSIONS, chordParts, numeralParts, chordText, normExt, isNC } from '../theory/chord.js';
import { spellPc, degreeOf, keyTonicPc } from '../theory/notes.js';
import { getSettings } from '../settings.js';
import { chordEl } from './leadsheet.js';

let sessionSeq = 0;

export function openChordEditor(ed, barIndex, beat) {
  const [start, end] = ed.barRange(barIndex);
  let sel = beat >= start && beat < end ? beat : start;
  const session = 'bar' + barIndex + '-' + (++sessionSeq);
  const sec = ed.sectionOfBar(barIndex);
  const linkedCount = sec ? ed.linkedSections(sec).length : 0;
  let linked = linkedCount > 0;
  const body = h('div');

  const close = openPanel(body, { onClose: () => ed.endCoalesce() });

  function apply(chord) {
    ed.setChord(sel, chord, { linked, coalesceKey: session });
    render();
  }

  function render() {
    const settings = getSettings();
    const key = ed.keyAtBeat(sel);
    const cur = ed.chordAt(sel);
    const startsHere = cur.b === sel;
    const curRoot = isNC(cur) ? null : cur.root;
    const curQ = isNC(cur) ? 'maj' : cur.q;
    const roman = c => numeralParts(c, key, settings).text;
    const letter = c => chordParts(c, key).text;
    const shown = c => chordText(c, key, settings);
    const curExt = isNC(cur) ? [] : normExt(cur.ext);
    const withExt = c => (curExt.length ? { ...c, ext: curExt } : c);

    // 拍子選擇
    const beats = [];
    for (let b = start; b < end; b++) {
      const ev = ed.chordAt(b);
      const starts = ev.b === b;
      beats.push(h('button', { class: 'key' + (b === sel ? ' on' : ''), onclick: () => { sel = b; render(); } },
        h('small', null, `第 ${b - start + 1} 拍`),
        starts || b === start ? shown(ev) : '—'));
    }

    const alts = startsHere && cur.alts ? cur.alts : [];
    const rootKeys = [];
    for (let pc = 0; pc < 12; pc++) {
      const name = spellPc(pc, key);
      const d = degreeOf(pc, key);
      rootKeys.push(h('button', {
        class: 'key' + (curRoot === pc ? ' on' : ''),
        onclick: () => apply(withExt({ root: pc, q: curRoot == null ? 'maj' : curQ, bass: null })),
      }, name, h('small', null, (d.alter < 0 ? 'b' : d.alter > 0 ? '#' : '') + d.degree)));
    }
    const qKeys = QUALITY_ORDER.map(q => h('button', {
      class: 'key' + (curRoot != null && curQ === q ? ' on' : ''),
      onclick: () => apply(withExt({ root: curRoot ?? keyTonicPc(key), q, bass: cur.bass ?? null })),
    }, QUALITIES[q].sym || 'M', h('small', null, QUALITIES[q].name)));

    const bassKeys = [h('button', {
      class: 'key' + (cur.bass == null ? ' on' : ''), disabled: curRoot == null,
      onclick: () => apply(withExt({ root: curRoot, q: curQ, bass: null })),
    }, '根音', h('small', null, '原位'))];
    if (curRoot != null) {
      for (let pc = 0; pc < 12; pc++) {
        if (pc === curRoot) continue;
        bassKeys.push(h('button', {
          class: 'key' + (cur.bass === pc ? ' on' : ''),
          onclick: () => apply(withExt({ root: curRoot, q: curQ, bass: pc })),
        }, '/' + chordParts({ root: curRoot, q: curQ, bass: pc }, key).bass));
      }
    }

    const extKeys = EXTENSIONS.map(x => h('button', {
      class: 'key' + (curExt.includes(x.id) ? ' on' : ''), disabled: curRoot == null,
      onclick: () => {
        const next = curExt.includes(x.id) ? curExt.filter(i => i !== x.id) : [...curExt, x.id];
        apply({ root: curRoot, q: curQ, bass: cur.bass ?? null, ...(next.length ? { ext: normExt(next) } : {}) });
      },
    }, x.id));

    const input=h('input',{class:'chord-type','aria-label':'輸入和弦',placeholder:'輸入和弦，例如 B7(b9) 或 D/F#'});
    const submit=()=>{const chord=readChord(input.value);if(chord)apply(chord);else {input.setCustomValidity('請檢查和弦名稱');input.reportValidity()}};
    input.oninput=()=>input.setCustomValidity('');
    input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)submit()};
    body.replaceChildren(
      h('h3', null, barIndex < 0 ? '弱起小節' : `第 ${barIndex + 1} 小節`, sec ? h('span', { class: 'muted', style: { fontWeight: 500 } }, ` · ${sec.label}`) : null),
      h('div', { class: 'label' }, '選擇從哪一拍換和弦'),
      h('div', { class: 'beats' }, beats),
      h('div',{class:'row quick-chord'},input,h('button',{class:'btn',onclick:submit},'套用')),
      h('div', { class: 'preview-chord' }, startsHere || sel === start ? chordEl(cur, key, settings) : h('span', { class: 'muted', style: { fontSize: '20px' } }, '（延續前一個和弦）')),
      h('div', { class: 'muted small', style: { textAlign: 'center' } },
        isNC(cur) ? '' : `${letter(cur)}　·　級數 ${roman(cur)}`,
        startsHere && cur.conf != null && cur.conf < 0.5 && !cur.edited ? '　·　AI 沒把握' : ''),
      alts.length ? h('div', null, h('div', { class: 'label' }, 'AI 的其他猜測'),
        h('div', { class: 'grid', style: { '--n': 4 } }, alts.map(a => h('button', { class: 'key alt', onclick: () => apply({ ...a, bass: null }) },
          shown(a))))) : null,
      h('div', { class: 'label' }, '根音'),
      h('div', { class: 'grid', style: { '--n': 6 } }, rootKeys),
      h('div', { class: 'label' }, '和弦種類'),
      h('div', { class: 'grid', style: { '--n': 6 } }, qKeys),
      h('div', { class: 'label' }, '延伸音（可多選）'),
      h('div', { class: 'grid', style: { '--n': 7 } }, extKeys),
      h('div', { class: 'label' }, '低音（轉位）'),
      h('div', { class: 'grid', style: { '--n': 6 } }, bassKeys),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => apply({ root: null }) }, 'N.C. 無和弦'),
        sel > 0 && startsHere ? h('button', { class: 'btn', onclick: () => { ed.clearChange(sel, { linked, coalesceKey: session }); render(); } }, '延續前一個和弦') : null,
      ),
      linkedCount ? h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: linked, onchange: e => { linked = e.target.checked; } }),
        `同時修改其他 ${linkedCount} 個「${sec.label}」`) : null,
      h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: close }, '完成')),
    );
  }
  render();
  return close;
}
