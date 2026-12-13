// 瀏覽器測試頁（iPad 也能跑）：單元測試 + 正確答案比對
import { applySettings } from '../js/settings.js';
import { runUnitTests } from './unit.js';
import { decodeToMono } from '../js/audio/decode.js';
import { readLeadSheet } from './lib/musicxml-read.js';
import { predictedBeats, scoreBeats, scoreMelody } from './lib/score.js';

applySettings();
const $ = id => document.getElementById(id);
const HISTORY = 'songtrace.testHistory';

// ---------- 1. 單元測試 ----------
const unit = runUnitTests();
const failed = unit.filter(r => !r.ok);
$('unit').innerHTML = `<p class="${failed.length ? 'bad' : 'ok'}">${unit.length - failed.length} / ${unit.length} 通過</p>`
  + failed.map(r => `<div class="bad small">✗ ${r.name}：${r.error}</div>`).join('');

// ---------- 2. 清單測試 ----------
let cases = [];
const picked = new Map(); // 檔名 → File
const base = name => name.split('/').pop().toLowerCase();

async function loadCases() {
  try {
    cases = await (await fetch('cases/index.json', { cache: 'no-cache' })).json();
  } catch (e) {
    $('cases').innerHTML = '<p class="bad">讀不到 tests/cases/index.json</p>';
    return;
  }
  renderCases();
}

function renderCases(results = {}) {
  const prev = JSON.parse(localStorage.getItem(HISTORY) || '{}');
  $('cases').innerHTML = '<table><tr><th>歌曲</th><th>音檔</th><th>和弦命中率</th><th>上次</th><th>旋律</th><th>BPM</th></tr>'
    + cases.map((c, i) => {
      const r = results[i];
      const last = prev[c.name];
      const has = picked.has(base(c.audio)) || c.audio.startsWith('cases/');
      let diff = '';
      if (r && r.majmin != null && last != null) {
        const d = (r.majmin - last) * 100;
        diff = d ? ` <span class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲' : '▼'}${Math.abs(d).toFixed(1)}</span>` : '';
      }
      return `<tr><td>${c.name}</td><td>${has ? '✓' : '<span class="bad">未選</span>'}</td>
        <td>${r ? (r.error ? `<span class="bad">${r.error}</span>` : r.running ? r.running : `<b>${(r.majmin * 100).toFixed(1)}%</b>${diff}`) : '—'}</td>
        <td>${last != null ? (last * 100).toFixed(1) + '%' : '—'}</td>
        <td>${r && r.mel ? (r.mel.pitch * 100).toFixed(1) + '%' : '—'}</td>
        <td>${r && r.bpm ? r.bpm : '—'}</td></tr>`;
    }).join('') + '</table>';
}

$('pick').onclick = () => $('files').click();
$('files').onchange = () => {
  for (const f of $('files').files) picked.set(base(f.name), f);
  renderCases();
};

$('run').onclick = async () => {
  $('run').disabled = true;
  const results = {};
  const scores = [];
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    try {
      let audio = picked.get(base(c.audio));
      if (!audio && c.audio.startsWith('cases/')) audio = await (await fetch(c.audio)).blob();
      if (!audio) { results[i] = { error: '沒有選音檔' }; renderCases(results); continue; }
      const xml = await (await fetch(c.musicxml, { cache: 'no-cache' })).text();
      results[i] = { running: '分析中…' }; renderCases(results);
      const r = await evaluate(audio, xml, p => { results[i] = { running: `分析中 ${Math.round(p * 100)}%` }; renderCases(results); });
      results[i] = r; scores.push(r.majmin);
    } catch (e) {
      results[i] = { error: e.message };
    }
    renderCases(results);
  }
  if (scores.length) {
    const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
    const prev = JSON.parse(localStorage.getItem(HISTORY) || '{}');
    const prevAvg = prev.__avg;
    $('summary').innerHTML = `<div class="muted">平均和弦命中率（${scores.length} 首）</div><div class="big">${(avg * 100).toFixed(1)}%</div>`
      + (prevAvg != null ? `<div class="muted">上次 ${(prevAvg * 100).toFixed(1)}%</div>` : '');
    cases.forEach((c, i) => { if (results[i] && results[i].majmin != null) prev[c.name] = results[i].majmin; });
    prev.__avg = avg;
    prev.__date = new Date().toISOString();
    localStorage.setItem(HISTORY, JSON.stringify(prev));
  }
  $('run').disabled = false;
};

// ---------- 3. 臨時測試 ----------
$('adhocRun').onclick = async () => {
  const xf = $('adhocXml').files[0], af = $('adhocAudio').files[0];
  if (!xf || !af) { $('adhoc').textContent = '請先選 MusicXML 和音檔'; return; }
  try {
    const r = await evaluate(af, await xf.text(), p => { $('adhoc').textContent = `分析中 ${Math.round(p * 100)}%`; });
    $('adhoc').innerHTML = `<div class="big">${(r.majmin * 100).toFixed(1)}%</div>根音正確 ${(r.root * 100).toFixed(1)}%${r.mel ? `　·　旋律音高 ${(r.mel.pitch * 100).toFixed(1)}%（不計八度 ${(r.mel.chroma * 100).toFixed(1)}%）` : ''}　·　BPM ${r.bpm}　·　拍數 AI ${r.predBeats} / 答案 ${r.refBeats}`
      + (r.ratio > 1.6 || r.ratio < 0.6 ? '<div class="bad">拍數差很多，AI 可能把速度判成兩倍或一半</div>' : '');
  } catch (e) { $('adhoc').textContent = '錯誤：' + e.message; }
};

async function evaluate(audioBlob, xmlText, onProgress) {
  const ref = readLeadSheet(xmlText);
  const { signal, sampleRate } = await decodeToMono(audioBlob);
  const doc = await analyzeInWorker(signal, sampleRate, onProgress);
  const s = scoreBeats(ref.beats, predictedBeats(doc));
  const mel = ref.melody.length ? scoreMelody(ref.melody, doc.melody || [], s.pairs) : null;
  return { ...s, pairs: null, mel, bpm: Math.round(doc.bpm) };
}

function analyzeInWorker(signal, sampleRate, onProgress) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('../js/analysis/worker.js', import.meta.url), { type: 'module' });
    w.onmessage = e => {
      const m = e.data;
      if (m.type === 'progress') onProgress(m.progress);
      else if (m.type === 'done') { w.terminate(); resolve(m.result.doc); }
      else if (m.type === 'error') { w.terminate(); reject(new Error(m.message)); }
    };
    w.onerror = e => { w.terminate(); reject(new Error(e.message || '分析失敗')); };
    w.postMessage({ signal, sampleRate, options: { melody: true } }, [signal.buffer]);
  });
}

loadCases();
