// 鋼琴伴奏畫面：選程度、試聽、匯出；譜面用 OSMD 畫大譜表
import { h, toast } from './dom.js';
import { getSettings, setSetting } from '../settings.js';
import { arrangePiano, pianoSource, LEVELS } from '../theory/piano.js';
import { toPianoXML } from '../export/piano-xml.js';
import { toMidi } from '../export/midi.js';
import { shareFile, safeName } from '../export/share.js';
import { tickTime } from '../analysis/melody.js';
import { renderStaff } from './staff.js';

/** 目前程度的編曲（內容沒變就沿用） */
export function currentArrangement(ctx) {
  const level = getSettings().pianoLevel || 'mid';
  const src = pianoSource(ctx.ed);
  const sig = level + '|' + JSON.stringify([ctx.ed.doc.chords, ctx.ed.doc.melody, src.bars, ctx.ed.doc.transpose]);
  if (ctx._piano?.sig !== sig) {
    const arr = arrangePiano(src, level);
    ctx._piano = { sig, arr, level, events: null };
  }
  return ctx._piano;
}

/** 給合成器用的音符（秒） */
export function pianoEvents(ctx) {
  const pa = currentArrangement(ctx);
  if (!pa.events) {
    const doc = ctx.ed.doc, beats = doc.beats;
    // 換和弦的位置（格）：放鍵後用半踏板延長到下一個和弦（ScrollScore 沒有踏板記號時依和聲延長的做法）
    const changes = doc.chords.map(e => e.b * 4).sort((a, b) => a - b);
    const nextChange = k => { for (const c of changes) if (c > k) return c; return null; };
    const ev = [];
    for (const [list, hand] of [[pa.arr.rh, 'rh'], [pa.arr.lh, 'lh']]) {
      for (const n of list) {
        const t = tickTime(beats, n.s), e = tickTime(beats, n.s + n.d);
        const nc = nextChange(n.s), h = nc != null ? tickTime(beats, nc) : null;
        const top = Math.max(...n.ps);
        const down = n.s % (doc.beatsPerBar * 4) === 0; // 小節第一拍（近似）
        for (const p of n.ps) {
          // 力度：旋律（右手最高音）突出、伴奏收、低音不加重（ScrollScore 的旋律 +4／伴奏 −3 原則）
          const v = (hand === 'rh' ? (p === top ? 80 : 60) : 56) + (down ? 3 : 0);
          ev.push({ t, d: Math.max(0.05, e - t - 0.02), p, v, h });
        }
      }
    }
    pa.events = ev.sort((a, b) => a.t - b.t);
  }
  return pa.events;
}

export function renderPianoView(ctx, opts) {
  const s = getSettings();
  const pa = currentArrangement(ctx);
  const levelName = LEVELS.find(l => l.id === pa.level)?.name || '';
  const xml = toPianoXML(ctx.ed, ctx.project.name, pa.arr, levelName);
  const lv = LEVELS.find(l => l.id === pa.level);
  const toggle = (key, label) => h('button', {
    class: 'chip-btn' + (s[key] ? ' on' : ''), 'aria-pressed': String(!!s[key]),
    onclick: () => { ctx.synthUnlock?.(); setSetting(key, !s[key]); },
  }, (s[key] ? '✓ ' : '') + label);
  const controls = h('div', { class: 'piano-controls no-print' },
    h('div', { class: 'seg' }, LEVELS.map(l => h('button', {
      class: l.id === pa.level ? 'on' : '', onclick: () => setSetting('pianoLevel', l.id),
    }, l.name))),
    h('p', { class: 'muted' }, lv ? lv.desc : ''),
    h('div', { class: 'row wrap' },
      toggle('pianoSound', '🎹 播放鋼琴'),
      toggle('pianoOriginal', '🎧 播放原曲'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'chip-btn', onclick: () => exportXML(ctx, xml, levelName) }, '匯出鋼琴譜'),
      h('button', { class: 'chip-btn', onclick: () => exportMidi(ctx, pa, levelName) }, '匯出 MIDI'),
    ),
  );
  const status = h('p', { class: 'muted piano-status' }, pianoStatusText(ctx));
  ctx.pianoStatusEl = status;
  controls.append(status);
  if (s.pianoSound) ctx.preparePiano?.();
  const staff = renderStaff(ctx, { width: opts.width, xml });
  return { el: h('div', { class: 'piano-view' }, controls, staff.el), barEls: staff.barEls };
}

export function pianoStatusText(ctx) {
  const st = ctx.pianoStatus || {};
  if (st.state === 'loading') return `鋼琴音色下載中… ${Math.round((st.p || 0) * 100)}%（第一次需要網路，之後存在手機上）`;
  if (st.state === 'ready') return '鋼琴音色：Salamander 三角鋼琴（ScrollScore 調整版）';
  if (st.state === 'error') return '鋼琴音色下載失敗，先用簡單的音色播放';
  return '';
}

async function exportXML(ctx, xml, levelName) {
  const r = await shareFile(new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' }), `${safeName(ctx.project.name)}-鋼琴${levelName}.musicxml`);
  if (r === 'downloaded') toast('已下載鋼琴譜，可用 MuseScore 開啟');
}

async function exportMidi(ctx, pa, levelName) {
  const data = toMidi([
    { name: '右手', notes: pa.arr.rh, channel: 0, velocity: 84 },
    { name: '左手', notes: pa.arr.lh, channel: 1, velocity: 70 },
  ], ctx.ed.doc.beats, ctx.project.name, ctx.ed.doc.beatsPerBar);
  const r = await shareFile(new Blob([data], { type: 'audio/midi' }), `${safeName(ctx.project.name)}-鋼琴${levelName}.mid`);
  if (r === 'downloaded') toast('已下載 MIDI，可用 GarageBand 開啟（速度跟原曲對齊）');
}
