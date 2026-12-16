// 簡譜：旋律（數字）＋ 和弦（上方）＋ 歌詞（下方），每行左邊標時間
//   1 = 關係大調的主音（和級數的 vi／i 系統設定一致）
//   八分音符一條底線、十六分兩條、附點「·」、長音「–」、休止「0」、高低八度用上下圓點
import { h, fmtTime } from './dom.js';
import { chordText, isNC, romanKey } from '../theory/chord.js';
import { keyLabel } from '../theory/notes.js';
import { jianpuNote, chooseTonicMidi, barPieces } from '../theory/jianpu.js';
import { groupColor } from './leadsheet.js';

export { jianpuNote, chooseTonicMidi, barPieces };

/** 簡譜用的調：依級數設定（vi 系統：小調用關係大調） */
const refKeyOf = (key, settings) => romanKey(key, settings.minorSystem);

export function jianpuBarsPerRow(width, bpb, size) {
  const beatW = Math.max(30, size * 1.3);
  const fit = Math.floor((width - 44) / (bpb * beatW));
  return fit >= 4 ? 4 : fit >= 3 ? 3 : fit >= 2 ? 2 : 1;
}

/**
 * 繪製簡譜。回傳 { el, barEls, noteEls: [{ s, e, el }] }
 * handlers: onNote(note, piece), onBar(barIndex, beat), onSection(sec)
 */
export function renderJianpu(ed, settings, { width, onNote, onBar, onChord, onSection, loop }) {
  const doc = ed.doc;
  const melody = (doc.melody || []).slice().sort((x, y) => x.s - y.s);
  const barEls = new Map();
  const noteEls = [];
  const size = Math.round(settings.chordSize * 0.92);
  const root = h('div', { class: 'jp-sheet', style: { '--jp-size': size + 'px' } });
  const all = ed.displayBars();
  // 每個數字至少要一個字寬（不然十六分音符會疊在一起）：音符密的歌每行少放幾小節（依 85% 的小節需要的寬度）
  const need = all.map(bar => barPieces(melody, bar.start * 4, bar.end * 4)
    .reduce((w, pc) => w + size * (0.58 + (pc.dot ? 0.25 : 0) + (pc.p != null && jianpuNote(pc.p, refKeyOf(doc.key, settings), 60).acc ? 0.3 : 0)) * (1 + (pc.dashes || 0)), 10)).sort((x, y) => x - y);
  const dense = need.length ? need[Math.floor(need.length * 0.8)] : 0;
  const perRow = Math.max(1, Math.min(jianpuBarsPerRow(width, doc.beatsPerBar, size), Math.floor((width - 44) / Math.max(1, dense))));
  const tonicCache = new Map();
  const tonicFor = ref => {
    const k = ref.tonic + ref.mode;
    if (!tonicCache.has(k)) tonicCache.set(k, chooseTonicMidi(melody, ref));
    return tonicCache.get(k);
  };

  if (!melody.length) {
    root.append(h('div', { class: 'empty-note' },
      h('p', null, '這首歌還沒有旋律。'),
      h('p', { class: 'muted small' }, '付費版分析時會一起辨識人聲旋律；舊的作品請在「更多」選「重新分析」。也可以在編輯模式點小節，手動加入音符。')));
  }

  let shownBefore = false;
  doc.sections.forEach((sec, si) => {
    if (!all.some(b => (b.index < 0 ? si === 0 : b.index >= sec.startBar && b.index < sec.endBar))) return; // 整段在音樂開始之前（已略過）
    const firstShown = !shownBefore; shownBefore = true;
    const key = ed.keyOfSection(sec);
    const ref = refKeyOf(key, settings);
    const tonic = tonicFor(ref);
    const prevKey = si ? ed.keyOfSection(doc.sections[si - 1]) : null;
    const keyChanged = firstShown || !prevKey || prevKey.tonic !== key.tonic || prevKey.mode !== key.mode;
    const color = groupColor(sec.group);
    const head = h('button', { class: 'sec-head', onclick: () => onSection && onSection(sec) },
      h('span', { class: 'sec-label', style: { color } }, sec.label),
      keyChanged ? h('span', { class: 'sec-key' }, `1=${ref.tonic}`,
        h('span', { class: 'muted' }, (ref.tonic !== key.tonic || ref.mode !== key.mode ? `（${keyLabel(key)}）` : '') + `  ${doc.beatsPerBar}/4`)) : null,
    );
    const secEl = h('div', { class: 'section jp-section', dataset: { id: sec.id } }, head);
    const bars = all.filter(b => (b.index < 0 ? si === 0 : b.index >= sec.startBar && b.index < sec.endBar));
    for (let i = 0; i < bars.length; i += perRow) {
      const rowBars = bars.slice(i, i + perRow);
      const row = h('div', { class: 'jp-row' },
        h('span', { class: 'jp-time' }, fmtTime(ed.beatTime(rowBars[0].start))));
      for (const bar of rowBars) {
        const el = renderJpBar(ed, bar, key, ref, tonic, settings, melody, noteEls, onNote, loop, bar === rowBars[0]);
        // 點上方的和弦列：改和弦（點的位置決定第幾拍）
        const chordRow = el.querySelector('.jp-chords');
        chordRow.addEventListener('click', ev => {
          ev.stopPropagation();
          const x = (ev.clientX - chordRow.getBoundingClientRect().left) / chordRow.clientWidth;
          const beat = Math.min(bar.end - 1, bar.start + Math.max(0, Math.floor(x * (bar.end - bar.start))));
          (onChord || onBar)?.(bar.index, beat);
        });
        el.style.flexGrow = Math.max(1, bar.end - bar.start);
        el.addEventListener('click', ev => {
          if (ev.target.closest('.jp-note[data-s]')) return;
          const x = (ev.clientX - el.getBoundingClientRect().left) / el.clientWidth;
          const beat = Math.min(bar.end - 1, bar.start + Math.floor(x * (bar.end - bar.start)));
          onBar && onBar(bar.index, beat);
        });
        barEls.set(bar.index, el);
        row.append(el);
      }
      // 最後一行不足的小節用空白補齊，讓小節寬度一致
      for (let k = rowBars.length; k < perRow; k++) row.append(h('div', { class: 'jp-bar jp-pad', style: { flexGrow: doc.beatsPerBar } }));
      secEl.append(row);
    }
    root.append(secEl);
  });
  return { el: root, barEls, noteEls };
}

function renderJpBar(ed, bar, key, ref, tonic, settings, melody, noteEls, onNote, loop, rowStart) {
  const doc = ed.doc;
  const a = bar.start * 4, b = bar.end * 4;
  const el = h('div', {
    class: 'jp-bar' + (loop && bar.index >= loop[0] && bar.index <= loop[1] ? ' inloop' : ''),
    dataset: { bar: bar.index },
  });
  // 和弦（依拍子位置擺在上方）
  const chordRow = h('div', { class: 'jp-chords' });
  const pts = [bar.start];
  for (const e of doc.chords) if (e.b > bar.start && e.b < bar.end) pts.push(e.b);
  pts.forEach((bt, i) => {
    const ev = ed.chordAt(bt);
    // 只在換和弦的地方標；每行第一小節補標延續中的和弦（加括號）
    const starts = ev.b === bt;
    if (!starts && !rowStart) return;
    let txt = isNC(ev) ? (starts && ev.b > 0 ? 'N.C.' : '') : chordText(ev, key, settings);
    if (txt && !starts) txt = '(' + txt + ')';
    if (!txt) return;
    chordRow.append(h('span', {
      class: 'jp-chord' + (ev.conf != null && ev.conf < 0.5 && !ev.edited && ev.b === bt ? ' unsure' : ''),
      style: { left: ((bt - bar.start) / Math.max(1, bar.end - bar.start) * 100) + '%' },
    }, txt));
  });
  el.append(chordRow);

  const body = h('div', { class: 'jp-body' });
  const pieces = barPieces(melody, a, b);
  let groupEl = null, groupId = -1;
  for (const pc of pieces) {
    if (pc.group !== groupId) {
      groupId = pc.group;
      groupEl = h('div', { class: 'jp-group' });
      body.append(groupEl);
    }
    groupEl.style.flexGrow = (parseFloat(groupEl.style.flexGrow) || 0) + (pc.dashes ? 4 : pc.len);
    const n = pc.p == null ? null : jianpuNote(pc.p, ref, tonic, ed.chordAt(Math.floor(pc.note.s / 4)));
    const noteEl = h('span', {
      class: 'jp-note' + (pc.p == null ? ' rest' : '') + (pc.tie ? ' tie' : '') + (pc.u ? ' u' + pc.u : ''),
      dataset: { s: pc.s },
      style: { flexGrow: pc.dashes ? 4 : pc.len },
      onclick: ev => { if (onNote) { ev.stopPropagation(); onNote(pc.note || null, pc); } },
    },
    h('span', { class: 'oct up' }, n && n.oct > 0 ? '•'.repeat(n.oct) : ''),
    h('span', { class: 'dg' }, n ? h('span', { class: 'acc' }, n.acc) : null, n ? n.digit : '0', pc.dot ? h('span', { class: 'dot' }, '·') : null),
    h('span', { class: 'oct dn' }, n && n.oct < 0 ? '•'.repeat(-n.oct) : ''),
    h('span', { class: 'ly' }, pc.note && !pc.tie && pc.note.l ? pc.note.l : ''));
    groupEl.append(noteEl);
    noteEls.push({ s: pc.s, e: pc.s + (pc.dashes ? 4 : pc.len), el: noteEl, note: pc.note });
    for (let k = 0; k < (pc.dashes || 0); k++) {
      const dash = h('span', { class: 'jp-note dash', style: { flexGrow: 4 } },
        h('span', { class: 'oct up' }), h('span', { class: 'dg' }, '–'), h('span', { class: 'oct dn' }), h('span', { class: 'ly' }));
      body.append(h('div', { class: 'jp-group', style: { flexGrow: 4 } }, dash));
      noteEls.push({ s: pc.s + 4 * (k + 1), e: pc.s + 4 * (k + 2), el: dash, note: pc.note });
    }
  }
  el.append(body);
  return el;
}
