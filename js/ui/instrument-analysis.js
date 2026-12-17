import { h, openPanel, errMsg, toast } from './dom.js';
import { sheetHooks } from './sheet-hooks.js';
import { entitlement } from '../entitlement.js';
import { store } from '../model/store.js';
import { INSTRUMENT_MODES } from '../analysis/instruments.js';
import { toDetectedMidi } from '../export/midi.js';
import { safeName, shareFile } from '../export/share.js';
import { manualPianoGrid, projectPianoGrid, toDetectedPianoXML } from '../export/detected-piano-xml.js';
import { printScore } from '../export/print-score.js';
import { recognizeInstrument, instrumentEngineName } from '../analysis/auto-instrument.js';

const GROUPS = { kick: '大鼓', snare: '小鼓', cymbal: '鈸／踩鈸', tom: '中鼓' };
const noteName = p => ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'][p % 12] + (Math.floor(p / 12) - 1);
const at = t => Math.floor(t / 60) + ':' + (t % 60).toFixed(2).padStart(5, '0');
const PAGE_SIZE = 50;

sheetHooks.openInstrumentAnalysis = (ctx,initial="piano") => {
  let active = null, closed = false, output = [], outputMode = 'piano', mode = initial, page = 0;
  let pianoControls = null;
  let savedAlternate = false, outputSource = null, outputMethod = 'dsp', stemURL = '', stemPlayer = null;
  const body = h('div');
  const cancel = () => {
    active?.abort?.abort();
    active = null;
  };
  const releaseStem = () => {
    if (stemPlayer) { stemPlayer.pause(); stemPlayer.removeAttribute('src'); stemPlayer.load(); stemPlayer = null; }
    if (stemURL) { URL.revokeObjectURL(stemURL); stemURL = ''; }
  };
  const close = openPanel(body, { onClose: () => { closed = true; cancel(); releaseStem(); } });
  const source = h('input', { type: 'file', id: 'instrument-analysis-source', accept: 'audio/*,.mp3,.m4a,.wav,.flac,.ogg,.aac',
    onchange: () => { savedAlternate = false; restoreResults(); } });
  const clearSource = h('button', { class: 'btn', onclick: () => { source.value = ''; savedAlternate = false; restoreResults(); } }, '改用作品原音');
  const openAlternate = h('button', { class: 'btn', onclick: () => {
    source.value = ''; savedAlternate = true; restoreResults();
  } }, '開啟已儲存單軌');
  const select = h('select', { class: 'text', id: 'instrument-analysis-mode', onchange: e => {
    mode = e.currentTarget.value;
    if (!active) { source.value = ''; savedAlternate = false; restoreResults(true); }
  } }, INSTRUMENT_MODES.map(m => h('option', { value: m.id,selected:m.id===mode }, m.label)));
  const guide=h('p',{class:'muted small'});
  const status = h('p', { class: 'muted', role: 'status' });
  const result = h('div');
  function clearResults() {
    guide.textContent=(source.files.length || savedAlternate)?'已選單軌，直接辨識，不再分離。':({
      piano:'鋼琴清楚時可用原音。其他樂器蓋過鋼琴時，建議另選鋼琴軌。',
      guitar:'優先使用吉他單軌。啟用本機研究分軌可從混音分離吉他。',
      bass:'優先使用貝斯單軌。啟用本機研究分軌可減少大鼓和左手低音干擾。',
      drums:'有鼓軌可直接選取。本機高精度模式支援先分離鼓再辨識。'
    })[mode];
    status.textContent = ''; result.replaceChildren(); releaseStem();
    output = []; outputSource = null; pianoControls = null;
    clearSource.classList.toggle('hidden', !source.files.length && !savedAlternate);
    openAlternate.classList.toggle('hidden', !ctx.instrumentTakes?.[mode]?.alternate || savedAlternate);
  }
  function restoreResults(preferAvailable = false) {
    const takes = ctx.instrumentTakes?.[mode];
    if (preferAvailable && !takes?.original && takes?.alternate) savedAlternate = true;
    clearResults();
    const take = source.files.length ? null : takes?.[savedAlternate ? 'alternate' : 'original'];
    if (!take) return;
    displayTake(take, savedAlternate ? take : null);
    status.textContent = '已讀取儲存的辨識結果。' + (take.notice ? ' ' + take.notice : '');
  }
  function displayTake(take, file) {
    output = take.events;
    outputMode = take.mode;
    outputSource = file;
    outputMethod = take.method;
    page = 0;
    paintResults();
  }
  const start = h('button', { class: 'btn primary', onclick: () => run() }, '辨識');
  const stop = h('button', { class: 'btn hidden', onclick: () => {
    cancel(); setBusy(false); status.textContent = '已取消辨識';
  } }, '取消辨識');
  function setBusy(on) {
    select.disabled = source.disabled = clearSource.disabled = openAlternate.disabled = start.disabled = on;
    stop.classList.toggle('hidden', !on);
  }
  // External stems may be trimmed or resampled, so never silently reuse the project grid.
  function pianoExportControls() {
    const canProject = !outputSource;
    const useProject = h('input', {type:'checkbox', checked:canProject, disabled:!canProject});
    const bpm = h('input', {type:'number', min:20, max:300, step:0.1, placeholder:'例如 75', class:'text', id:'detected-piano-bpm'});
    const meter = h('input', {type:'number', min:2, max:12, step:1, value:4, class:'text', id:'detected-piano-meter'});
    const pickup = h('input', {type:'number', min:0, max:11, step:1, value:0, class:'text', id:'detected-piano-pickup'});
    const origin = h('input', {type:'number', min:0, step:0.01, value:0, class:'text', id:'detected-piano-origin'});
    const fine = h('input', {type:'checkbox'});
    const fields = h('div', {class:canProject?'hidden':''},
      h('label',{class:'field',for:bpm.id},'速度 BPM（四分音符）'),bpm,
      h('label',{class:'field',for:meter.id},'每小節拍數（/4）'),meter,
      h('label',{class:'field',for:origin.id},'第一個拍格的時間（秒）'),origin,
      h('label',{class:'field',for:pickup.id},'第一個拍格至完整小節的弱起拍數'),pickup);
    useProject.addEventListener('change',()=>fields.classList.toggle('hidden',useProject.checked));
    const exportPiano = async pdf => {
      if (!entitlement.canExport) { sheetHooks.openPaywall?.(); return; }
      try {
        const grid = useProject.checked ? projectPianoGrid(ctx.ed.doc) : manualPianoGrid(bpm.valueAsNumber,meter.valueAsNumber,pickup.valueAsNumber,origin.valueAsNumber);
        const title = ctx.project.name + ' - 鋼琴辨識';
        const xml = toDetectedPianoXML(output,grid,title,{fine:fine.checked});
        if (pdf) await printScore(ctx,{view:'piano'},{xml,suffix:'-鋼琴辨識'});
        else {
          const r = await shareFile(new Blob([xml],{type:'application/vnd.recordare.musicxml+xml'}),safeName(title)+'.musicxml');
          if (r === 'downloaded') toast('已下載鋼琴辨識 MusicXML');
        }
      } catch(err) { toast('無法匯出辨識譜：'+errMsg(err)); }
    };
    return h('div',null,
      h('h4',null,'從錄音辨識的鋼琴譜'),
      h('p',{class:'muted small'},'記譜版保留辨識音高並略為量化，依中央 C 分譜表；拍子、音長及左右手仍需核對。原始 MIDI 保留原始時間。'),
      canProject ? h('label',{class:'check'},useProject,'使用作品拍格（原音）') : h('p',{class:'muted small'},'另選音軌不一定對齊作品。請設定這個音檔自己的拍格。'),
      canProject && (ctx.ed.doc.meter?.needsReview || ctx.ed.doc.tempo?.reliable===false) ? h('p',{class:'muted small'},'注意：作品速度或第一拍尚待確認。') : null,
      fields,h('label',{class:'check'},fine,'較細的 32 分音符格（較少量化）'),
      h('div',{class:'row'},h('button',{class:'btn',onclick:()=>exportPiano(false)},'辨識 MusicXML'),
      h('button',{class:'btn',onclick:()=>exportPiano(true)},'辨識 PDF')));
  }
  function paintResults() {
    const pages = Math.max(1, Math.ceil(output.length / PAGE_SIZE));
    const name = INSTRUMENT_MODES.find(m => m.id === outputMode).label;
    const list = output.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    result.replaceChildren(h('p', null, `${name}：${output.length} ${outputMode === 'drums' ? '次擊打' : '個音符'}（估計）`),
      h('p', { class: 'muted small' }, `${instrumentEngineName(outputMethod)} · ${outputSource ? outputSource.name : '作品原音'}`),
      ...(output.length ? [
        h('div', { class: 'row' },
          h('button', { class: 'btn', onclick: async () => {
            if (!entitlement.canExport) { sheetHooks.openPaywall?.(); return; }
            try {
              const data = toDetectedMidi(output, outputMode, ctx.project.name + ' ' + name);
              const r = await shareFile(new Blob([data], { type: 'audio/midi' }), safeName(ctx.project.name + '-' + name + '-辨識') + '.mid');
              if (r === 'downloaded') toast('已下載 MIDI');
            } catch (err) { toast('無法匯出 MIDI：' + errMsg(err)); }
          } }, '匯出辨識 MIDI')),
        ctx.startPractice && !outputSource && ctx.instrumentTakes?.[outputMode]?.original?.events === output ?
          h('button',{class:'btn primary',onclick:()=>{
            (ctx.useArrangement ??= {})[outputMode] = false; close(); ctx.startPractice(outputMode);
          }},['piano','guitar'].includes(outputMode)&&ctx.ed.doc.melody?.some(n=>!n.i)?'跟奏獨奏譜':'跟奏練習') : null,
        outputMode === 'piano' ? (pianoControls ??= pianoExportControls()) : null,
        h('ul', { class: 'menu-list' }, list.map(e =>
          h('li', null, h('button', { onclick: async () => {
            if (outputSource) {
              try {
                ctx.player?.pause();
                if (!stemPlayer) {
                  const expected = outputSource;
                  const blob = expected instanceof Blob ? expected :
                    await store.getInstrumentAudio(ctx.project.id, outputMode, expected.revision);
                  if (closed || expected !== outputSource) return;
                  if (!blob) { toast('已儲存的單軌已變更，請重新開啟作品'); return; }
                  if (!stemPlayer) {
                    stemURL = URL.createObjectURL(blob);
                    stemPlayer = new Audio(stemURL);
                  }
                }
                stemPlayer.currentTime = e.t;
                stemPlayer.play().catch(() => toast('無法播放選取的音軌'));
              } catch { toast('無法播放選取的音軌'); }
              return;
            }
            if (!ctx.player) { toast('無法播放原音'); return; }
            ctx.player.playFrom(e.t);
          } }, e.type ? GROUPS[e.type] : noteName(e.p),
          h('span', { class: 'note' }, `${at(e.t)}${e.type ? '' : ' · ' + e.d.toFixed(2) + ' 秒'}`))))),
        pages > 1 ? h('div', { class: 'row' },
          h('button', { class: 'btn', disabled: page === 0, onclick: () => { page--; paintResults(); } }, '上一頁'),
          h('span', null, `${page + 1} / ${pages}`),
          h('button', { class: 'btn', disabled: page + 1 >= pages, onclick: () => { page++; paintResults(); } }, '下一頁')) : null,
      ] : [h('p', { class: 'muted' }, '未找到足夠清楚的音符或鼓點。請試用較清楚的單樂器錄音。')]));
  }

  async function run() {
    if (active) return;
    const job = { abort: new AbortController() };
    active = job;
    setBusy(true);
    clearResults();
    let selectedSource = source.files[0] || null;
    const selectedMode = mode;
    const alternate = savedAlternate ? ctx.instrumentTakes?.[mode]?.alternate : null;
    status.textContent = selectedSource || alternate ? '正在讀取選取的單軌…' : '正在讀取作品原音…';
    try {
      if (alternate) {
        const stored = await store.getInstrumentAudio(ctx.project.id, selectedMode, alternate.revision);
        if (!stored) throw new Error('找不到已儲存的單軌');
        selectedSource = new File([stored], alternate.name, {type: stored.type});
      }
      const blob = selectedSource || await store.getAudio(ctx.project.id);
      if (closed || active !== job) return;
      if (!blob) throw new Error('作品沒有原音檔');
      const data = await recognizeInstrument(blob, {
        mode: selectedMode, singleTrack: Boolean(selectedSource),
        duration: selectedSource ? undefined : ctx.project.audio?.duration,
        maxSeconds: entitlement.maxSeconds, signal: job.abort.signal,
        progress: text => { if (active === job) status.textContent = text; },
      });
      if (closed || active !== job) return;
      stop.disabled = true;
      status.textContent = '正在儲存辨識結果…';
      let take;
      try {
        take = await ctx.saveInstrumentTake(selectedMode, data, selectedSource);
        if (closed || active !== job) return;
        source.value = '';
        savedAlternate = take.source === 'alternate';
        restoreResults();
        status.textContent = '已儲存辨識結果。' + (take.notice ? ' ' + take.notice : '');
      } catch (e) {
        if (closed || active !== job) return;
        displayTake({...data, mode: selectedMode}, selectedSource);
        status.textContent = '辨識完成，但未儲存：' + errMsg(e) + '。可先匯出。';
      } finally { stop.disabled = false; }
      active = null;
      setBusy(false);
    } catch (err) {
      if (closed || active !== job) return;
      cancel(); setBusy(false); status.textContent = '辨識失敗：' + errMsg(err);
    }
  }
  body.append(
    h('h3', null, '樂器辨識'),
    h('p', { class: 'muted' }, '自動選用辨識方法。原音與另選單軌各自保存最近一次辨識，音檔只留在這個瀏覽器。'),
    h('label', { class: 'field', for: 'instrument-analysis-mode' }, '樂器'),
    select,guide,
    h('label', { class: 'field', for: 'instrument-analysis-source' }, '另選單樂器音軌（選填）'),
    source,
    h('div', { class: 'row' }, start, stop, clearSource, openAlternate, h('button', { class: 'btn', onclick: close }, '關閉')),
    status, result,
  );
  restoreResults(true);
};
