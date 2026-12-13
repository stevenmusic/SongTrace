// 準確度基準測試（需要電腦）：node tests/bench.mjs [seed…]
// 用「比較像真的歌」的合成曲，量和弦與旋律命中率。改演算法前後各跑一次比較。
import { makeRealSong, REAL_SONGS } from './synth-real.mjs';
import { analyzeSignal } from '../js/analysis/analyze.js';
import { readLeadSheet } from './lib/musicxml-read.js';
import { predictedBeats, scoreBeats, scoreMelody } from './lib/score.js';
import { referenceXML } from './synth-ref.mjs';

const only = process.argv.slice(2).map(Number);
const list = REAL_SONGS.filter(s => !only.length || only.includes(s.seed));
const pct = v => (v * 100).toFixed(1).padStart(5) + '%';
const sum = { mm: 0, root: 0, mel: 0, chroma: 0, fa: 0, bpm: 0 };
for (const spec of list) {
  const song = makeRealSong({ seed: spec.seed });
  const ref = readLeadSheet(referenceXML({ name: spec.name, bpm: song.meta.bpm }, song));
  const t = Date.now();
  const { doc } = analyzeSignal(song.signal, song.sr, () => {}, { melody: true });
  const ms = Date.now() - t;
  const s = scoreBeats(ref.beats, predictedBeats(doc));
  const m = scoreMelody(ref.melody, doc.melody, s.pairs);
  const bpmOk = Math.abs(doc.bpm - song.meta.bpm) / song.meta.bpm < 0.04;
  sum.mm += s.majmin; sum.root += s.root; sum.mel += m.pitch; sum.chroma += m.chroma; sum.fa += m.falseAlarm; sum.bpm += bpmOk;
  console.log(`${spec.name}  ${song.meta.key.padEnd(3)} ${song.meta.style}  BPM ${String(Math.round(doc.bpm)).padStart(3)}/${song.meta.bpm}${bpmOk ? ' ' : '✗'}  和弦 ${pct(s.majmin)} 根音 ${pct(s.root)}  旋律 ${pct(m.pitch)}（不計八度 ${pct(m.chroma)}，休止誤判 ${pct(m.falseAlarm)}）  調 ${doc.key.tonic}${doc.key.mode === 'minor' ? 'm' : ''}  ${ms}ms`);
}
const n = list.length;
console.log(`\n平均  和弦 ${pct(sum.mm / n)}  根音 ${pct(sum.root / n)}  旋律 ${pct(sum.mel / n)}（不計八度 ${pct(sum.chroma / n)}，休止誤判 ${pct(sum.fa / n)}）  BPM 正確 ${sum.bpm}/${n}`);
