// 旋律編輯面板：點簡譜上的音符後出現。改音高（1–7、升降、八度）、長度、歌詞，或刪除／新增。
import { h, openPanel, toast } from './dom.js';
import { getSettings } from '../settings.js';
import { bestSong, canLookup, searchSongs, songInfo } from '../import/lyrics.js';
import { assignLyrics, matchLyrics } from '../model/timed-lyrics.js';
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

/** 既有作品也可以直接搜尋，保留手動修正和復原。 */
export function openLyricsPanel({ ed, project }) {
  const info = songInfo(project?.name || ed.project.name);
  const title = h('input', { class: 'text', placeholder: '歌名', 'aria-label': '歌名', value: info.title });
  const artist = h('input', { class: 'text', placeholder: '歌手（選填）', 'aria-label': '歌手', value: info.artist });
  const area = h('textarea', { class: 'text lyrics-area', rows: 7, placeholder: '也可貼上歌詞或 LRC' });
  area.value = ed.doc.lyrics || '';
  const source = ed.doc.lyricSource;
  const status = h('p', { class: 'muted small', role: 'status' },
    source ? 'LRCLIB · ' + source.artist + ' — ' + source.title : '');
  const review = source?.incomplete?.length ? h('p', { class: 'muted small' },
    '自動配詞時第 ' + source.incomplete.join('、') + ' 行未完全對上，原文保留在下方。') : null;
  const results = h('div');
  let request;
  const apply = (text, song) => {
    if (!ed.doc.melody.some(n => !n.i)) return toast('這首歌還沒有人聲旋律');
    if (!text.trim()) { ed.setLyrics(''); close(); return; }
    try {
      const match = matchLyrics(ed.doc, text);
      ed.commit(doc => assignLyrics(doc, match, song), { kind: 'melody' });
      close();
      toast('已配詞 ' + match.placed + ' / ' + match.total + ' 字' +
        (match.placed < match.total ? '，有 ' + (match.total - match.placed) + ' 字未對應' : '，請核對唱詞與節奏'), 6000);
    } catch (e) { status.textContent = e.message; }
  };
  const find = h('button', { class: 'btn primary block', onclick: async () => {
    const info = { title: title.value.trim(), artist: artist.value.trim() };
    if (!canLookup(info)) { status.textContent = '請填入歌名，可另填歌手'; return; }
    find.disabled = true;
    results.replaceChildren();
    status.textContent = '正在搜尋歌詞…';
    request = new AbortController();
    const timeout = setTimeout(() => request.abort(), 10000);
    try {
      const rows = await searchSongs(info, ed.project.audio?.duration, request.signal);
      if (!find.isConnected || request.signal.aborted) return;
      const song = bestSong(rows, info);
      const use = row => apply(row.text, { id: row.id, title: row.title, artist: row.artist });
      if (song && !area.value.trim() && !ed.doc.melody.some(n => n.l)) return use(song);
      status.textContent = rows.length ? '請選擇版本，套用後可以復原。' : '找不到歌詞，請修改歌名或清空歌手再試。';
      for (const row of rows) {
        const sec = Math.round(row.duration || 0);
        results.append(h('button', { class: 'btn block', style: { height: 'auto', whiteSpace: 'normal', marginBottom: '6px' },
          onclick: () => use(row) }, row.artist + ' — ' + row.title + ' · ' + Math.floor(sec / 60) + ':' +
            String(sec % 60).padStart(2, '0') + (row.timed ? ' · 同步' : ' · 純文字') + (row.album ? ' · ' + row.album : '')));
      }
    } catch { status.textContent = '查詢失敗，請確認網路後再試。原有歌詞已保留。'; }
    finally { clearTimeout(timeout); find.disabled = false; }
  } }, '搜尋並自動配詞');
  const close = openPanel(() => h('div', null,
    h('h3', null, '自動配詞'),
    h('p', { class: 'muted small' }, '只將下方歌名與歌手送至 LRCLIB。版本明確時自動套用，已有歌詞時由你選擇是否取代。'),
    title, artist, find, status, review, results,
    h('h4', null, '編輯歌詞'), area,
    h('p', { class: 'muted small' }, '一行一句，字多時會細分長音。修改文字後會重新配詞，請核對拍位。'),
    h('div', { class: 'row end' },
      h('button', { class: 'btn', onclick: () => close() }, '取消'),
      h('button', { class: 'btn primary', onclick: () => {
        if (area.value === (ed.doc.lyrics || '')) close();
        else apply(area.value, null);
      } }, '套用文字'))),
  { onClose: () => request?.abort() });
}
