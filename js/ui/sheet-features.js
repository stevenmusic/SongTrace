// 譜面的播放列、A-B 循環、慢速、小節線調整
import { h, toast, fmtTime } from './dom.js';
import { sheetHooks } from './sheet-hooks.js';
import { store } from '../model/store.js';
import { Player } from '../audio/player.js';
import { openAlign } from './align.js';
import { renderStaff } from './staff.js';
import { renderPianoView, pianoEvents, pianoStatusText } from './piano-view.js';
import { PianoSynth } from '../audio/piano-synth.js';
import { openNoteEditor, openLyricsPanel } from './note-editor.js';
import { openSectionMenu, openKeyPicker } from './section-menu.js';
import { toMusicXML } from '../export/musicxml.js';
import { shareFile, safeName } from '../export/share.js';
import { entitlement } from '../entitlement.js';
import { getSettings, onSettingsChange } from '../settings.js';
import { timeToTick, tickTime } from '../analysis/melody.js';

const RATES = [1, 0.85, 0.75, 0.6, 0.5];

sheetHooks.openAlign = ctx => openAlign(ctx);
sheetHooks.renderStaff = (ctx, opts) => renderStaff(ctx, opts);
sheetHooks.renderPiano = (ctx, opts) => renderPianoView(ctx, opts);
sheetHooks.openNoteEditor = (ctx, note, piece) => openNoteEditor(ctx, { s: note ? note.s : piece.s, len: piece.len });
sheetHooks.editMelodyAt = (ctx, bar, beat) => {
  const k = beat * 4;
  const n = ctx.ed.doc.melody.find(x => k >= x.s && k < x.s + x.d);
  openNoteEditor(ctx, n ? { s: n.s } : { s: k, len: 4 });
};
sheetHooks.openLyrics = ctx => {
  if (!entitlement.paid) { toast('歌詞是付費功能'); sheetHooks.openPaywall?.(); return; }
  openLyricsPanel(ctx);
};
sheetHooks.openSectionMenu = (ctx, sec) => openSectionMenu(ctx, sec);
sheetHooks.openKeyPicker = ctx => openKeyPicker({
  title: '全曲的調', current: ctx.ed.doc.key,
  onPick: k => ctx.ed.setSongKey(k),
});

function requirePaid(what) {
  if (entitlement.canExport) return true;
  toast(`免費版不能${what}，升級後即可使用`);
  sheetHooks.openPaywall?.();
  return false;
}

sheetHooks.exportMusicXML = async ctx => {
  if (!requirePaid('匯出 MusicXML')) return;
  const xml = toMusicXML(ctx.ed, ctx.project.name);
  const r = await shareFile(new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' }), safeName(ctx.project.name) + '.musicxml');
  if (r === 'downloaded') toast('已下載 MusicXML，可用 MuseScore 開啟');
};

sheetHooks.exportPDF = ctx => {
  if (!requirePaid('匯出 PDF')) return;
  const s = getSettings();
  toast(`在列印畫面選「分享」→「儲存到檔案」即可存成 PDF（${{ roman: '級數', both: '級數＋英文' }[s.notation] || '英文和弦'}）`, 4000);
  const oldTitle = document.title;
  document.title = safeName(ctx.project.name);
  setTimeout(() => {
    window.print();
    setTimeout(() => { document.title = oldTitle; }, 1000);
  }, 600);
};

sheetHooks.mount = (ctx, { bottom }) => {
  const { ed, state } = ctx;
  let player = null;
  let raf = 0, lastUserScroll = 0, lastBar = null;
  const onScroll = () => { lastUserScroll = Date.now(); };
  window.addEventListener('touchmove', onScroll, { passive: true });

  // ---- 鋼琴伴奏試聽：跟著原曲播放器的時間走 ----
  const synth = new PianoSynth();
  ctx.synthUnlock = () => { if (pianoOn()) synth.unlock(); };
  synth.onStatus = (state, p) => {
    ctx.pianoStatus = { state, p };
    if (ctx.pianoStatusEl) ctx.pianoStatusEl.textContent = pianoStatusText(ctx);
  };
  // 下載這首伴奏用得到的鋼琴取樣（建立聲音環境不需要點擊；播放仍要等使用者按）
  ctx.preparePiano = () => { if (pianoOn()) synth.prepare(pianoEvents(ctx)); };
  const pianoOn = () => entitlement.paid && getSettings().view === 'piano' && getSettings().pianoSound;
  function syncPiano(force = false) {
    if (!player) return;
    const s = getSettings();
    player.audio.muted = entitlement.paid && s.view === 'piano' && !s.pianoOriginal;
    if (player.paused || !pianoOn()) { if (synth.running) synth.stop(); return; }
    const drift = Math.abs(synth.songTime() - player.currentTime);
    if (force || !synth.running || synth.rate !== player.rate || drift > 0.25) synth.start(pianoEvents(ctx), player.currentTime, player.rate);
  }
  ctx.syncPiano = syncPiano;
  const offPianoSettings = onSettingsChange(name => { if (['view', 'pianoSound', 'pianoOriginal', 'pianoLevel'].includes(name)) syncPiano(true); });
  const offPianoEdit = ed.onChange(() => { if (synth.running) syncPiano(true); });

  const playBtn = h('button', { class: 'play-btn', 'aria-label': '播放', onclick: () => { ctx.synthUnlock(); player && (player.paused ? player.play() : player.pause()); } }, '▶');
  const time = h('span', { class: 'time' }, '0:00');
  const abBtn = h('button', { class: 'chip-btn', onclick: () => toggleAB() }, 'A-B');
  const rateBtn = h('button', { class: 'chip-btn', onclick: () => cycleRate() }, '原速');
  const backBtn = h('button', { class: 'chip-btn', 'aria-label': '回到開頭', onclick: () => player?.seek(state.loop ? barStartTime(state.loop[0]) : 0) }, '⏮');
  const hint = h('div', { class: 'hint-bar hidden' });
  bottom.append(hint, h('div', { class: 'player' }, backBtn, playBtn, time, abBtn, rateBtn));

  store.getAudio(ed.project.id).then(blob => {
    if (!blob) { toast('找不到原始音檔，無法播放'); return; }
    player = new Player(blob);
    ctx.player = player;
    player.on(update);
    update();
  });

  function barStartTime(i) { return ed.beatTime(ed.barRange(i)[0]); }
  function barEndTime(i) { return ed.beatTime(ed.barRange(i)[1]); }

  function update() {
    if (!player) return;
    playBtn.textContent = player.paused ? '▶' : '⏸';
    playBtn.setAttribute('aria-label', player.paused ? '播放' : '暫停');
    rateBtn.textContent = player.rate === 1 ? '原速' : `慢速 ${Math.round(player.rate * 100)}%`;
    rateBtn.classList.toggle('on', player.rate !== 1);
    abBtn.classList.toggle('on', !!state.loop || state.abStep > 0);
    abBtn.textContent = state.loop ? `循環 ${state.loop[0] + 1}–${state.loop[1] + 1} ✕` : state.abStep ? '取消' : 'A-B';
    hint.classList.toggle('hidden', !state.abStep);
    hint.textContent = state.abStep === 1 ? '點選循環的「起點」小節' : '點選循環的「終點」小節';
    if (!player.paused) startFollow(); else time.textContent = fmtTime(player.currentTime);
    syncPiano();
  }

  function startFollow() {
    cancelAnimationFrame(raf);
    const tick = () => {
      if (!player || player.paused) return;
      const t = player.currentTime;
      time.textContent = fmtTime(t);
      const beat = ed.beatAtTime(t);
      const bars = ed.doc.bars;
      let bar = -1;
      for (let k = 0; k < bars.length && bars[k] <= beat; k++) bar = k;
      if (t < ed.doc.beats[0]) bar = null;
      highlightNote(t);
      if (synth.running && Math.abs(synth.songTime() - t) > 0.25) syncPiano(true); // A-B 循環跳回起點
      if (bar !== lastBar) {
        ctx.barEls?.get(lastBar)?.classList.remove('playing');
        const el = ctx.barEls?.get(bar);
        el?.classList.add('playing');
        state.playingBar = bar;
        lastBar = bar;
        if (el && Date.now() - lastUserScroll > 2500) {
          const r = el.getBoundingClientRect();
          if (r.top < 140 || r.bottom > window.innerHeight - 120) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }

  // 簡譜：目前唱到的音符
  let nowEl = null;
  function highlightNote(t) {
    const list = ctx.noteEls;
    let found = null;
    if (list && list.length) {
      const k = timeToTick(ed.doc.beats, t);
      let lo = 0, hi = list.length - 1;
      while (lo <= hi) { const m = (lo + hi) >> 1; if (list[m].s <= k) { found = list[m]; lo = m + 1; } else hi = m - 1; }
      if (found && k >= found.e) found = null;
    }
    const el = found ? found.el : null;
    if (el === nowEl) return;
    nowEl?.classList.remove('now');
    el?.classList.add('now');
    nowEl = el;
  }

  function cycleRate() {
    if (!player) return;
    const i = RATES.indexOf(player.rate);
    player.rate = RATES[(i + 1) % RATES.length];
    toast(player.rate === 1 ? '原速播放' : `慢速 ${Math.round(player.rate * 100)}%（不變調）`);
  }

  function toggleAB() {
    if (state.loop || state.abStep) {
      state.loop = null; state.abStep = 0; state.abFirst = null;
      player?.setLoop(null);
      ctx.render();
    } else {
      state.abStep = 1;
    }
    update();
  }

  sheetHooks.onPlayBar = (c, bar) => {
    if (!player) return;
    ctx.synthUnlock();
    if (state.abStep === 1) { state.abFirst = bar; state.abStep = 2; update(); ctx.barEls.get(bar)?.classList.add('inloop'); return; }
    if (state.abStep === 2) {
      const a = Math.min(state.abFirst, bar), b = Math.max(state.abFirst, bar);
      state.loop = [a, b]; state.abStep = 0;
      player.setLoop(barStartTime(a), barEndTime(b));
      ctx.render();
      player.playFrom(barStartTime(a));
      update();
      return;
    }
    player.playFrom(barStartTime(bar));
  };
  sheetHooks.onPlayTick = (c, tick) => { ctx.synthUnlock(); player?.playFrom(tickTime(ed.doc.beats, tick)); };

  return {
    destroy() {
      cancelAnimationFrame(raf);
      window.removeEventListener('touchmove', onScroll);
      synth.stop(); offPianoSettings(); offPianoEdit?.();
      player?.destroy();
      ctx.player = null;
    },
  };
};
