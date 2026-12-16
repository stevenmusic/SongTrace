// 旋律編輯面板：點簡譜上的音符後出現。改音高（1–7、升降、八度）、長度、歌詞，或刪除／新增。
import { h, openPanel, toast } from './dom.js';
import { getSettings } from '../settings.js';
import { lyricLines } from '../model/lyrics.js';
import { spellMelody, romanKey } from '../theory/chord.js';
import { parseName, spellPc, keyTonicPc, mod12 } from '../theory/notes.js';
import { jianpuNote, chooseTonicMidi } from './jianpu.js';
import { tickTime } from '../analysis/melody.js';

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const LENGTHS = [[1, '¼ 拍', '16 分'], [2, '½ 拍', '8 分'], [3, '¾ 拍', '附點 8 分'], [4, '1 拍', '4 分'], [6, '1½ 拍', '附點 4 分'], [8, '2 拍', '2 分'], [12, '3 拍', '附點 2 分'], [16, '4 拍', '全音符']];
let seq = 0;

function nameOf(p, key, chord) {
  const name = spellMelody(p, key, chord);
  return name + (Math.floor((p - parseName(name).alter) / 12) - 1);
}

/** 開啟編輯面板。target：{ s, len }（音符或休止符的位置） */
export function openNoteEditor(ctx, target) {
  const { ed } = ctx;
  let cur = target.s;          // 目前選的格
  let restLen = target.len || 4;
  const session = 'note-' + (++seq);
  const body = h('div');
  const close = openPanel(body, { cls: 'half', onClose: () => { ed.endCoalesce(); mark(null); } });
  const off = ed.onChange(() => setTimeout(() => { if (body.isConnected) render(); }, 0));
  const closeAll = () => { off(); close(); };

  function mark(s) {
    document.querySelectorAll('.jp-note.sel').forEach(e => e.classList.remove('sel'));
    if (s != null) {
      const el = document.querySelector(`.jp-note[data-s="${s}"]`);
      el?.classList.add('sel');
      // 讓正在改的音停在畫面上方（下方被面板蓋住）
      if (el) {
        const r = el.getBoundingClientRect();
        const room = window.innerHeight * 0.42;
        if (r.top < 140 || r.bottom > room) window.scrollBy({ top: r.top - Math.max(150, room / 2), behavior: 'instant' });
      }
    }
  }
  const sorted = () => ed.doc.melody.slice().sort((a, b) => a.s - b.s);
  const noteAt = s => ed.doc.melody.find(n => n.s === s) || null;

  function preview(s, d) {
    const p = ctx.player;
    if (!p) return;
    const t0 = tickTime(ed.doc.beats, s), t1 = tickTime(ed.doc.beats, s + d);
    p.playFrom(Math.max(0, t0 - 0.05), { stopAfter: t1 - t0 + 0.1 });
  }

  function render() {
    const settings = getSettings();
    const beat = Math.floor(cur / 4);
    const key = ed.keyAtBeat(beat);
    const ref = romanKey(key, settings.minorSystem);
    const tonic = chooseTonicMidi(ed.doc.melody, ref);
    const n = noteAt(cur);
    const list = sorted();
    const idx = n ? list.indexOf(n) : -1;
    // 附近的音（決定新音符的八度）
    const near = n ? n.p : (list.filter(x => x.s < cur).pop() || list.find(x => x.s > cur) || { p: tonic }).p;
    const jp = n ? jianpuNote(n.p, ref, tonic, ed.chordAt(beat)) : null;
    mark(cur);

    const apply = patch => {
      if (n) ed.setNote(cur, patch, { coalesceKey: session });
      else ed.insertNote(cur, patch.d || restLen, patch.p ?? near, { coalesceKey: session });
      const m = noteAt(cur);
      if (m && ('p' in patch)) preview(cur, m.d);
    };
    // 1–7：選這個級數裡離目前音最近的音高
    const tonicPc = keyTonicPc(ref);
    const digitBtns = [1, 2, 3, 4, 5, 6, 7].map(d => {
      const pc = mod12(tonicPc + MAJOR[d - 1]);
      let p = near - mod12(near - pc);
      if (near - p > 6) p += 12;
      const on = jp && jp.digit === String(d) && !jp.acc;
      return h('button', { class: 'key' + (on ? ' on' : ''), onclick: () => apply({ p }) }, String(d), h('small', null, spellPc(pc, key)));
    });
    const lenBtns = LENGTHS.map(([d, label, small]) => h('button', {
      class: 'key' + ((n ? n.d : restLen) === d ? ' on' : ''),
      onclick: () => { if (n) apply({ d }); else { restLen = d; render(); } },
    }, label, h('small', null, small)));

    const lyric = h('input', { class: 'text', placeholder: '這個音的歌詞', value: n?.l || '', disabled: !n });
    lyric.addEventListener('change', () => n && ed.setNote(cur, { l: lyric.value.trim() }, { coalesceKey: session }));
    lyric.addEventListener('keydown', e => { if (e.key === 'Enter') { lyric.blur(); go(1); } });

    function go(dir) {
      const all = sorted();
      if (!all.length) return;
      let k;
      if (dir > 0) k = all.find(x => x.s > cur);
      else k = all.filter(x => x.s < cur).pop();
      if (!k) { toast(dir > 0 ? '已經是最後一個音' : '已經是第一個音'); return; }
      cur = k.s; ed.endCoalesce(); render();
    }

    const octLabel = jp ? (jp.oct > 0 ? '高' + '高'.repeat(jp.oct - 1) : jp.oct < 0 ? '低' + '低'.repeat(-jp.oct - 1) : '') : '';
    body.replaceChildren(
      // 上方：前一個／目前的音／下一個
      h('div', { class: 'note-nav' },
        h('button', { class: 'btn', 'aria-label': '前一個音', onclick: () => go(-1) }, '‹'),
        h('button', { class: 'note-preview', onclick: () => n && preview(cur, n.d) },
          n ? h('span', { class: 'big-digit' }, jp.acc, jp.digit, octLabel ? h('small', null, ' ' + octLabel) : null) : h('span', { class: 'big-digit muted' }, '0'),
          h('span', { class: 'muted small' }, n
            ? `${nameOf(n.p, key, ed.chordAt(beat))} · ${LENGTHS.find(x => x[0] === n.d)?.[2] || n.d / 4 + ' 拍'} · 點一下試聽`
            : '休止符：點數字加一個音')),
        h('button', { class: 'btn', 'aria-label': '下一個音', onclick: () => go(1) }, '›')),
      h('div', { class: 'grid', style: { '--n': 7 } }, digitBtns),
      h('div', { class: 'grid', style: { '--n': 4, marginTop: '6px' } },
        h('button', { class: 'key', disabled: !n, onclick: () => apply({ p: n.p - 1 }) }, '♭', h('small', null, '降半音')),
        h('button', { class: 'key', disabled: !n, onclick: () => apply({ p: n.p + 1 }) }, '♯', h('small', null, '升半音')),
        h('button', { class: 'key', disabled: !n, onclick: () => apply({ p: n.p - 12 }) }, '低 ↓', h('small', null, '下加點')),
        h('button', { class: 'key', disabled: !n, onclick: () => apply({ p: n.p + 12 }) }, '高 ↑', h('small', null, '上加點'))),
      h('div', { class: 'label' }, '長度'),
      h('div', { class: 'grid', style: { '--n': 4 } }, lenBtns),
      h('div', { class: 'label' }, '歌詞'),
      lyric,
      h('div', { class: 'row' },
        n ? h('button', { class: 'btn danger', onclick: () => { ed.deleteNote(cur, { coalesceKey: session }); restLen = n.d; } }, '刪除') : null,
        idx >= 0 ? h('span', { class: 'muted small', style: { alignSelf: 'center' } }, `第 ${idx + 1} / ${list.length} 個音`) : null,
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn primary', onclick: closeAll }, '完成')),
    );
  }
  render();
  return closeAll;
}

/** 歌詞面板：貼上整首歌詞，自動一字一音分配 */
export function openLyricsPanel(ctx) {
  const { ed } = ctx;
  const area = h('textarea', { class: 'text lyrics-area', rows: 10, placeholder: '把整首歌詞貼在這裡' }, ed.doc.lyrics || '');
  area.value = ed.doc.lyrics || '';
  openPanel(close => h('div', null,
    h('h3', null, '貼上歌詞'),
    h('p', { class: 'muted small' }, '請保留原本的分行：每一行歌詞會對到一句旋律（休止後開始的那一段）。一個字唱好幾個音（拖腔）時只放在第一個音；前奏、間奏的樂器旋律不放字；[副歌]、作詞作曲這類的行會略過。字多於音符時會依換字訊號或時值拆分長音，最短為十六分音符。分配字數只計算已放上音符的字，請對照原唱檢查音高和拍位。'),
    area,
    h('div', { class: 'row end' },
      h('button', { class: 'btn', onclick: close }, '取消'),
      h('button', { class: 'btn primary', onclick: () => {
        if (!ed.doc.melody.length) { toast('這首歌還沒有旋律，無法放歌詞'); return; }
        ed.setLyrics(area.value);
        close();
        const total = lyricLines(area.value).flat().length;
        const placed = ed.doc.melody.filter(n => !n.i && n.l).length;
        toast('已分配 ' + placed + ' / ' + total + ' 字' + (placed < total ? '，尚有 ' + (total - placed) + ' 字缺少人聲音符' : '，請核對唱詞與節奏'));
      } }, '套用')),
  ));
}
