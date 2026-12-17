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
  let outputSource = null, outputMethod = 'dsp', stemURL = '', stemPlayer = null;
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
    onchange: () => clearResults() });
  const clearSource = h('button', { class: 'btn', onclick: () => { source.value = ''; clearResults(); } }, '改用作品原音');
  const select = h('select', { class: 'text', id: 'instrument-analysis-mode', onchange: e => {
    mode = e.currentTarget.value;
    if (!active) clearResults();
  } }, INSTRUMENT_MODES.map(m => h('option', { value: m.id,selected:m.id===mode }, m.label)));
  const guide=h('p',{class:'muted small'});
  const status = h('p', { class: 'muted', role: 'status' });
  const result = h('div');
  function clearResults() {
    guide.textContent=source.files.length?'已選單軌，直接辨識，不再分離。':({
      piano:'鋼琴清楚時可用原音。其他樂器蓋過鋼琴時，建議另選鋼琴軌。',
      guitar:'優先使用吉他單軌。啟用本機研究分軌可從混音分離吉他。',
      bass:'優先使用貝斯單軌。啟用本機研究分軌可減少大鼓和左手低音干擾。',
      drums:'有鼓軌可直接選取。本機高精度模式支援先分離鼓再辨識。'
    })[mode];
    status.textContent = ''; result.replaceChildren(); releaseStem();
    output = []; outputSource = null; pianoControls = null;
    clearSource.classList.toggle('hidden', !source.files.length);
  }
  const start = h('button', { class: 'btn primary', onclick: () => run() }, '辨識');
  const stop = h('button', { class: 'btn hidden', onclick: () => {
    cancel(); setBusy(false); status.textContent = '已取消辨識';
  } }, '取消辨識');
  function setBusy(on) {
    select.disabled = source.disabled = clearSource.disabled = start.disabled = on;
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
        ctx.startPractice&&!outputSource&&output.length>0?h('button',{class:'btn primary',onclick:()=>{const take=output.slice();close();ctx.startPractice(outputMode,take)}},'跟奏練習'):null,
        outputMode === 'piano' ? (pianoControls ??= pianoExportControls()) : null,
        h('ul', { class: 'menu-list' }, list.map(e =>
          h('li', null, h('button', { onclick: () => {
            if (outputSource) {
              try {
                ctx.player?.pause();
                if (!stemPlayer) {
                  stemURL = URL.createObjectURL(outputSource);
                  stemPlayer = new Audio(stemURL);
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
    const selectedSource = source.files[0] || null, selectedMode = mode;
    status.textContent = selectedSource ? '正在讀取選取的單軌…' : '正在讀取作品原音…';
    try {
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
      active = null;
      setBusy(false);
      status.textContent = data.notice || '辨識完成';
      output = data.events;
      outputMode = selectedMode;
      outputSource = selectedSource;
      outputMethod = data.method;
      page = 0;
      paintResults();
    } catch (err) {
      if (closed || active !== job) return;
      cancel(); setBusy(false); status.textContent = '辨識失敗：' + errMsg(err);
    }
  }
  body.append(
    h('h3', null, '樂器辨識'),
    h('p', { class: 'muted' }, '自動選用辨識方法，保留作品原音和樂譜，不上傳音檔。'),
    h('label', { class: 'field', for: 'instrument-analysis-mode' }, '樂器'),
    select,guide,
    h('label', { class: 'field', for: 'instrument-analysis-source' }, '另選單樂器音軌（選填）'),
    source,
    h('div', { class: 'row' }, start, stop, clearSource, h('button', { class: 'btn', onclick: close }, '關閉')),
    status, result,
  );
  clearResults();
};
