import { h, openPanel, errMsg, toast } from './dom.js';
import { sheetHooks } from './sheet-hooks.js';
import { entitlement } from '../entitlement.js';
import { decodeToMono } from '../audio/decode.js';
import { store } from '../model/store.js';
import { INSTRUMENT_MODES } from '../analysis/instruments.js';
import { toDetectedMidi } from '../export/midi.js';
import { safeName, shareFile } from '../export/share.js';

const GROUPS = { kick: '大鼓', snare: '小鼓', cymbal: '鈸／踩鈸', tom: '通鼓' };
const noteName = p => ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'][p % 12] + (Math.floor(p / 12) - 1);
const at = t => Math.floor(t / 60) + ':' + (t % 60).toFixed(2).padStart(5, '0');
const PAGE_SIZE = 50;

sheetHooks.openInstrumentAnalysis = ctx => {
  let active = null, closed = false, output = [], outputMode = 'piano', mode = 'piano', page = 0;
  let outputSource = null, outputMethod = 'dsp', stemURL = '', stemPlayer = null;
  const preferred = { piano: true, guitar: false };
  const body = h('div');
  const cancel = () => {
    active?.worker?.terminate();
    active = null;
  };
  const releaseStem = () => {
    if (stemPlayer) { stemPlayer.pause(); stemPlayer.removeAttribute('src'); stemPlayer.load(); stemPlayer = null; }
    if (stemURL) { URL.revokeObjectURL(stemURL); stemURL = ''; }
  };
  const close = openPanel(body, { onClose: () => { closed = true; cancel(); releaseStem(); } });
  const method = h('input', { type: 'checkbox', checked: true });
  const methodText = h('span', null, '鋼琴模型（推薦，實驗）');
  const methodLabel = h('label', { class: 'check' }, method, methodText);
  const source = h('input', { type: 'file', id: 'instrument-analysis-source', accept: 'audio/*,.mp3,.m4a,.wav,.flac,.ogg,.aac',
    onchange: () => clearResults() });
  const clearSource = h('button', { class: 'btn', onclick: () => { source.value = ''; clearResults(); } }, '改用作品原音');
  const select = h('select', { class: 'text', id: 'instrument-analysis-mode', onchange: e => {
    mode = e.currentTarget.value;
    methodLabel.classList.toggle('hidden', !Object.hasOwn(preferred, mode));
    method.checked = !!preferred[mode];
    methodText.textContent = mode === 'guitar' ? '木吉他模型（實驗）' : '鋼琴模型（推薦，實驗）';
    if (!active) clearResults();
  } }, INSTRUMENT_MODES.map(m => h('option', { value: m.id }, m.label)));
  const status = h('p', { class: 'muted', role: 'status' });
  const result = h('div');
  function clearResults() {
    status.textContent = ''; result.replaceChildren(); releaseStem();
    output = []; outputSource = null;
    clearSource.classList.toggle('hidden', !source.files.length);
  }
  method.addEventListener('change', () => { preferred[mode] = method.checked; clearResults(); });
  const start = h('button', { class: 'btn primary', onclick: () => run() }, '辨識');
  const stop = h('button', { class: 'btn hidden', onclick: () => {
    cancel(); setBusy(false); status.textContent = '已取消辨識';
  } }, '取消辨識');
  function setBusy(on) {
    select.disabled = source.disabled = clearSource.disabled = method.disabled = start.disabled = on;
    stop.classList.toggle('hidden', !on);
  }
  function paintResults() {
    const pages = Math.max(1, Math.ceil(output.length / PAGE_SIZE));
    const name = INSTRUMENT_MODES.find(m => m.id === outputMode).label;
    const list = output.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    result.replaceChildren(h('p', null, `${name}：${output.length} ${outputMode === 'drums' ? '次擊打' : '個音符'}（估計）`),
      h('p', { class: 'muted small' }, `${outputMethod === 'model' ? ((outputMode === 'guitar' ? '木吉他' : '鋼琴') + '模型（實驗）') : '訊號分析'} · ${outputSource ? outputSource.name : '作品原音'}`),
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
    const job = { worker: null };
    active = job;
    setBusy(true);
    clearResults();
    const selectedSource = source.files[0] || null;
    const selectedMethod = preferred[mode] ? 'model' : 'dsp';
    status.textContent = selectedSource ? '正在讀取選取的音軌…' : '正在讀取原始音檔…';
    try {
      const blob = selectedSource || await store.getAudio(ctx.project.id);
      if (closed || active !== job) return;
      if (!blob) throw new Error('作品沒有原音檔');
      const { signal, sampleRate } = await decodeToMono(blob, { maxSeconds: entitlement.maxSeconds });
      if (closed || active !== job) return;
      const worker = new Worker(new URL('../analysis/instrument-worker.js', import.meta.url), { type: 'module' });
      job.worker = worker;
      const runMode = mode;
      const fail = msg => {
        if (active !== job) return;
        cancel(); setBusy(false); status.textContent = '辨識失敗：' + msg;
      };
      worker.onerror = e => fail(e.message || '無法啟動辨識');
      worker.onmessage = ({ data }) => {
        if (closed || active !== job) return;
        if (data.type === 'progress') status.textContent = `${data.stage || '分析中'}… ${Math.round(data.p * 100)}%`;
        if (data.type === 'error') fail(data.message);
        if (data.type === 'done') {
          cancel(); setBusy(false); status.textContent = data.fallback ? `${runMode === 'guitar' ? '吉他' : '鋼琴'}模型無法使用，已改用訊號分析完成。` : '辨識完成';
          output = data.events; outputMode = runMode; outputSource = selectedSource; outputMethod = data.method; page = 0; paintResults();
        }
      };
      worker.postMessage({ signal, sampleRate, mode: runMode, method: selectedMethod }, [signal.buffer]);
    } catch (err) {
      if (closed || active !== job) return;
      cancel(); setBusy(false); status.textContent = '辨識失敗：' + errMsg(err);
    }
  }
  body.append(
    h('h3', null, '樂器辨識'),
    h('p', { class: 'muted' }, '可用作品原音估計，或選自己的單樂器／已分離音軌以提高準確度。SongTrace 不會分離樂器；音檔不會上傳，也不會取代作品原音或樂譜。'),
    h('label', { class: 'field', for: 'instrument-analysis-mode' }, '樂器'),
    select, methodLabel,
    h('label', { class: 'field', for: 'instrument-analysis-source' }, '另選本機音軌（選填）'),
    source,
    h('div', { class: 'row' }, start, stop, clearSource, h('button', { class: 'btn', onclick: close }, '關閉')),
    status, result,
  );
  clearResults();
};
