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
    const beats = ctx.ed.doc.beats;
    const ev = [];
    for (const [list, v] of [[pa.arr.rh, 0.85], [pa.arr.lh, 0.7]]) {
      for (const n of list) {
        const t = tickTime(beats, n.s), e = tickTime(beats, n.s + n.d);
        for (const p of n.ps) ev.push({ t, d: Math.max(0.05, e - t - 0.02), p, v });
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
  const staff = renderStaff(ctx, { width: opts.width, xml });
  return { el: h('div', { class: 'piano-view' }, controls, staff.el), barEls: staff.barEls };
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
