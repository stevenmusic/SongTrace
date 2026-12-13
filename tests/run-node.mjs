// 開發用（需要電腦）：node tests/run-node.mjs
// 1. 樂理與編輯單元測試  2. 合成歌曲 → 分析 → 與正確答案（MusicXML）比較
import { runUnitTests } from './unit.js';
import { makeSong, SONGS } from './synth.mjs';
import { analyzeSignal } from '../js/analysis/analyze.js';
import { readLeadSheet } from './lib/musicxml-read.js';
import { predictedBeats, scoreBeats, scoreMelody } from './lib/score.js';
import { referenceXML } from './synth-ref.mjs';
import { scoreMelodyTimed } from './lib/melody-score.js';

let fail = 0;
for (const r of runUnitTests()) {
  console.log(r.ok ? '✓' : '✗', r.name, r.ok ? '' : '— ' + r.error);
  if (!r.ok) fail++;
}
// 人聲分離的前後處理：模型若回傳「全部都是人聲」（遮罩 = 1），還原出來要等於原本兩聲道的平均（11kHz 以下）
{
  const { separateVocals, SEP } = await import('../js/analysis/separate.js');
  const n = SEP.sr * 3, L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = Math.sin(2 * Math.PI * 440 * i / SEP.sr); R[i] = 0.5 * Math.sin(2 * Math.PI * 1234 * i / SEP.sr); }
  let calls = 0;
  const v = await separateVocals([L, R], async x => { calls++; return x; });
  let err = 0, ref = 0;
  for (let i = SEP.n; i < n - SEP.n; i++) { const m = (L[i] + R[i]) / 2; err += (v[i] - m) ** 2; ref += m * m; }
  const ok = v.length === n && calls === 1 && Math.sqrt(err / ref) < 1e-3;
  console.log(ok ? '✓' : '✗', '人聲分離：遮罩 = 1 時還原成原本的聲音', ok ? '' : `— 誤差 ${Math.sqrt(err / ref)}`);
  if (!ok) fail++;
}
console.log('');
let sum = 0;
for (const spec of SONGS) {
  const song = makeSong(spec);
  const ref = readLeadSheet(referenceXML(spec, song));
  const { doc } = analyzeSignal(song.signal, song.sr, () => {}, { melody: true });
  const s = scoreBeats(ref.beats, predictedBeats(doc));
  sum += s.majmin;
  let mel = '';
  if (song.notes.length) {
    const m = scoreMelody(ref.melody, doc.melody, s.pairs);
    const mt = scoreMelodyTimed(song.notes, doc.melody, doc.beats);
    if (Math.abs(mt.pitch - m.pitch) > 0.05) console.log('  （依時間比對 ' + (mt.pitch * 100).toFixed(1) + '%）');
    mel = `  旋律音高 ${(m.pitch * 100).toFixed(1)}%（不計八度 ${(m.chroma * 100).toFixed(1)}%，休止誤判 ${(m.falseAlarm * 100).toFixed(1)}%）`;
  }
  console.log(`${spec.name.padEnd(20)} 和弦命中率 ${(s.majmin * 100).toFixed(1)}%  根音 ${(s.root * 100).toFixed(1)}%  BPM ${doc.bpm}（正確 ${spec.bpm}）${mel}`);
}
console.log(`\n平均和弦命中率 ${(sum / SONGS.length * 100).toFixed(1)}%`);
process.exit(fail ? 1 : 0);
