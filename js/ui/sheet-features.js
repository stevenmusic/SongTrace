import { transportIcon } from './transport.js';
import { toMidi } from '../export/midi.js';
// 譜面的播放列、A-B 循環、慢速、小節線調整
import { h, toast, fmtTime } from './dom.js';
import { sheetHooks } from './sheet-hooks.js';
import { store } from '../model/store.js';
import { Player } from '../audio/player.js';
import { openAlign } from './align.js';
import { renderStaff } from './staff.js';
import { renderPianoView, pianoEvents, pianoStatusText, currentArrangement } from './piano-view.js';
import { toPianoXML } from '../export/piano-xml.js';
import { LEVELS } from '../theory/piano.js';
import { printScore } from '../export/print-score.js';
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

// 診斷資料：聲音的特徵（拍點強度、12 個半音的能量，沒辦法還原成音樂）＋ AI 的結果＋使用者改過的結果。
// 開發者用它重跑辨識、比對使用者改好的答案。不含音檔
sheetHooks.exportDebug = async ctx => {
  const p = ctx.ed.packed;
  if (!p) { toast('這首歌沒有存特徵，請先「重新分析」'); return; }
  const b64 = a => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  const features = {};
  for (const [k, v] of Object.entries(p)) features[k] = ArrayBuffer.isView(v) ? { u16: b64(v) } : v;
  const data = { songtraceDebug: 1, app: 'SongTrace', date: new Date().toISOString(), name: ctx.project.name,
    original: ctx.project.original, current: ctx.ed.doc, features };
  const r = await shareFile(new Blob([JSON.stringify(data)], { type: 'application/json' }), safeName(ctx.project.name) + '-songtrace-debug.json');
  if (r === 'downloaded') toast('已下載診斷資料（不含音檔）');
};

sheetHooks.exportMelodyMidi = async ({ed,project}) => {
  if (!requirePaid('匯出旋律 MIDI')) return;
  const {melody, beats, beatsPerBar} = ed.doc;
  const notes = melody.map(({s,d,p}) => ({s,d,ps:[p]}));
  const data = toMidi([{name:'Melody', notes}], beats, project.name, beatsPerBar);
  const result = await shareFile(new Blob([data],{type:'audio/midi'}), safeName(project.name)+'-旋律.mid');
  if(result==='downloaded') toast('已下載旋律 MIDI');
};

sheetHooks.exportMusicXML = async ctx => {
  if (!requirePaid('匯出 MusicXML')) return;
  try {
    if (['guitar','drums'].includes(getSettings().view)) {
      const spec=ctx.workspaceExport?.();
      if(!spec){toast('請先產出目前的譜面');return;}
      const result=await shareFile(new Blob([spec.xml],{type:'application/vnd.recordare.musicxml+xml'}),
        safeName(ctx.project.name+spec.suffix)+'.musicxml');
      if(result==='downloaded')toast('已下載目前譜面的 MusicXML');
      return;
    }
    const piano = getSettings().view === 'piano';
    const pa = piano ? currentArrangement(ctx, { preview: false }) : null;
    const levelName = pa ? (LEVELS.find(l => l.id === pa.level)?.name || '') : '';
    const xml = pa ? toPianoXML(ctx.ed, ctx.project.name, pa.arr, levelName) : toMusicXML(ctx.ed, ctx.project.name);
    const name = safeName(ctx.project.name) + (pa ? '-鋼琴' + levelName : '') + '.musicxml';
    const r = await shareFile(new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' }), name, { preferDownload: matchMedia('(pointer: fine) and (hover: hover)').matches });
    if (r === 'downloaded') toast('已下載 MusicXML，可用 MuseScore 開啟');
  } catch (err) { toast('匯出 MusicXML 失敗：' + (err?.message || err), 5000); }
};

sheetHooks.exportPDF = async ctx => {
  if (!requirePaid('匯出 PDF')) return;
  try {
    const s = { ...getSettings() };
    if (['guitar','drums'].includes(s.view)) {
      const spec=ctx.workspaceExport?.();
      if(!spec){toast('請先產出目前的譜面');return;}
      await printScore(ctx,{view:'staff'},spec);return;
    }
    const pa = s.view === 'piano' ? currentArrangement(ctx, { preview: false }) : null;
    const levelName = pa ? (LEVELS.find(l => l.id === pa.level)?.name || '') : '';
    const xml = pa ? toPianoXML(ctx.ed, ctx.project.name, pa.arr, levelName) : null;
    await printScore(ctx, s, { xml, suffix: pa ? '-鋼琴' + levelName : '' });
  } catch (err) { toast('無法準備 PDF：' + (err?.message || err), 5000); }
};

sheetHooks.mount = (ctx, { bottom }) => {
  const { ed, state } = ctx;
  let player = null;
  let raf = 0, lastUserScroll = 0, lastBar = null;
  const onScroll = () => { lastUserScroll = Date.now(); };
  window.addEventListener('touchmove', onScroll, { passive: true });
  // 電腦：滑鼠滾輪、觸控板、鍵盤捲動也算使用者在看別處，暫停自動跟隨
  window.addEventListener('wheel', onScroll, { passive: true });
  const onKey = e => {
    if (/^(Arrow(Up|Down)|Page(Up|Down)|Home|End)$/.test(e.key)) onScroll();
    const editorFocused = !document.querySelector('.panel') && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '') && !e.target?.isContentEditable;
    if (editorFocused && (e.ctrlKey || e.metaKey) && !e.altKey && ['z', 'y'].includes(e.key.toLowerCase())) {
      e.preventDefault();
      if (e.key.toLowerCase() === 'y' || e.shiftKey) ed.redo();
      else ed.undo();
      return;
    }
    // 電腦：空白鍵播放／暫停（打字中或開著面板時不攔）
    if (e.key === ' ' && !e.metaKey && !e.ctrlKey && !e.altKey && !document.querySelector('.panel')
      && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '') && !e.target?.isContentEditable) {
      // 剛點過的按鈕還有焦點時，空白鍵原本會再按一次那個按鈕；這裡一律當成播放／暫停
      e.preventDefault();
      if (e.target?.tagName === 'BUTTON' && e.target !== playBtn) e.target.blur();
      playBtn.click();
    }
  };
  window.addEventListener('keydown', onKey);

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
  const offPianoSettings = onSettingsChange(name => { if (['view', 'pianoSound', 'pianoOriginal', 'pianoLevel', 'leftFeel', 'leftSolo'].includes(name)) syncPiano(true); });
  const offPianoEdit = ed.onChange(() => { if (synth.running) syncPiano(true); });

  const playBtn = h('button', { class: 'play-btn', 'aria-label': '播放', onclick: () => { if(player?.paused)ctx.stopDrumPreview?.();ctx.synthUnlock(); player && (player.paused ? player.play() : player.pause()); } }, '▶');
  const time = h('span', { class: 'time' }, '0:00');
  const durationText = h('span', { class: 'desktop-duration' }, ' / 0:00');
  const timeline = h('input', { class: 'desktop-timeline', type: 'range', min: 0, max: 0, value: 0, step: 0.05, disabled: true,
    'aria-label': '播放位置', oninput: e => {
      if (!player) return;
      const t = Number(e.target.value);
      // 保留 A-B 循環設定，跳轉限制在選定循環內。
      player.seek(player.loop ? Math.min(player.loop[1] - .01, Math.max(player.loop[0], t)) : t);
      syncPiano(true);
    } });
  const timeWrap = h('span', { class: 'playback-time' }, time, durationText);
  const abBtn = h('button', { class: 'chip-btn', onclick: () => toggleAB() }, 'A-B');
  const rateBtn = h('button', { class: 'chip-btn', onclick: () => cycleRate() }, '原速');
  const backBtn = h('button', { class: 'chip-btn', 'aria-label': '回到開頭', onclick: () => player?.seek(state.loop ? barStartTime(state.loop[0]) : 0) }, '⏮');
  const hint = h('div', { class: 'hint-bar hidden' });
  transportIcon(playBtn,'play');transportIcon(backBtn,'back');
  bottom.append(hint, h('div', { class: 'player' }, backBtn, playBtn, timeWrap, timeline, abBtn, rateBtn));

  store.getAudio(ed.project.id).then(blob => {
    if (!blob) { toast('找不到原始音檔，無法播放'); return; }
    player = new Player(blob);
    ctx.player = player;
    player.on(update);
    player.audio.addEventListener('loadedmetadata', update);
    player.audio.addEventListener('durationchange', update);
    update();
  });

  function barStartTime(i) { return ed.beatTime(ed.barRange(i)[0]); }
  function barEndTime(i) { return ed.beatTime(ed.barRange(i)[1]); }

  function update() {
    if (!player) return;
    transportIcon(playBtn,player.paused?'play':'pause');
    playBtn.setAttribute('aria-label', player.paused ? '播放' : '暫停');
    rateBtn.textContent = player.rate === 1 ? '原速' : `慢速 ${Math.round(player.rate * 100)}%`;
    rateBtn.classList.toggle('on', player.rate !== 1);
    abBtn.disabled=!!ctx.voice&&!ctx.practiceView?.range&&!state.loop;
    abBtn.classList.toggle('on', !!state.loop || state.abStep > 0);
    const number=i=>ed.displayBars().find(b=>b.index===i)?.num??i+1;
    abBtn.textContent=state.loop?'循環 '+number(state.loop[0])+'–'+number(state.loop[1])+' ✕':state.abStep?'取消':(ctx.practiceView?.range||ctx.studioRange?.())?'循環本頁':'A-B';
    hint.classList.toggle('hidden', !state.abStep);
    hint.textContent = state.abStep === 1 ? '點選循環的「起點」小節' : '點選循環的「終點」小節';
    updateTimeline(player.currentTime);
    if (!player.paused) startFollow();
    syncPiano();
  }

  let lastTimeText = '';
  function updateTimeline(t) {
    const ts = fmtTime(t);
    if (ts !== lastTimeText) { time.textContent = ts; lastTimeText = ts; }
    const d = player?.duration;
    if (Number.isFinite(d) && d > 0) {
      timeline.disabled = false;
      if (+timeline.max !== d) { timeline.max = d; durationText.textContent = ' / ' + fmtTime(d); }
      timeline.value = Math.min(d, Math.max(0, t));
      timeline.style.setProperty('--progress',100*timeline.value/d+'%');
      timeline.setAttribute('aria-valuetext', ts + ' / ' + fmtTime(d));
    }
  }
  // 播放時譜面跟著捲：只在目前小節快要被上方列／播放列擋住時才捲，
  // 捲到上方列下面約三分之一的位置（不是正中間），讓接下來幾行都看得到
  function followBar(el) {
    const r = el.getBoundingClientRect();
    let top = 0;
    for (const sel of ['.topbar', '.toolbar']) {
      const b = el.closest('.screen')?.querySelector(sel)?.getBoundingClientRect();
      if (b && b.bottom > top && b.top <= 1) top = b.bottom;
    }
    const playerEl = el.closest('.screen')?.querySelector('.player');
    const bottom = playerEl ? playerEl.getBoundingClientRect().top : window.innerHeight;
    if (r.top >= top + 8 && r.bottom <= bottom - 8) return;
    const room = bottom - top;
    const target = top + Math.max(8, Math.min(room * 0.3, room - r.height - 8));
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.scrollBy({ top: r.top - target, behavior: reduce ? 'instant' : 'smooth' });
  }

  function startFollow() {
    cancelAnimationFrame(raf);
    const tick = () => {
      if (!player || player.paused) return;
      const t = player.currentTime;
      // 時間文字有變才更新，避免每一格畫面都重排
      updateTimeline(t);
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
        if (el && Date.now() - lastUserScroll > 2500) followBar(el);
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

  ctx.updateTransport=update;
  function toggleAB() {
    if (state.loop || state.abStep) {
      state.loop = null; state.abStep = 0; state.abFirst = null;
      player?.setLoop(null);
      ctx.render();
    } else if((ctx.practiceView?.range||ctx.studioRange?.()) && player) {
      const range=ctx.practiceView?.range?.()||ctx.studioRange(), bars=ed.displayBars();
      const a=bars.find(b=>b.num===range[0]), b=bars.find(b=>b.num===range[1]);
      if(!a||!b)return;
      state.loop=[a.index,b.index];
      player.setLoop(barStartTime(a.index),barEndTime(b.index));
      player.playFrom(barStartTime(a.index));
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
      window.removeEventListener('wheel', onScroll);
      window.removeEventListener('keydown', onKey);
      synth.stop(); offPianoSettings(); offPianoEdit?.();
      player?.destroy();
      ctx.player = null;
    },
  };
};
