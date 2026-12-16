// node tests/accuracy.mjs [--vocals] [seed...]
// 直接對齊參考拍的時間，不用和弦相似度幫忙對齊。--vocals 提供合成器的獨立人聲軌。
import { makeRealSong, REAL_SONGS } from './synth-real.mjs';
import { analyzeSignal } from '../js/analysis/analyze.js';
import { scoreMelodyTimed } from './lib/melody-score.js';
import { scoreBeatTimes } from './lib/beat-score.js';

const withVocals = process.argv.includes('--vocals');
const seeds = process.argv.slice(2).filter(x => x !== '--vocals').map(Number);
let count = 0, correct = 0, tracks = 0, beatF1 = 0, downbeatF1 = 0;
for (const { seed, name } of REAL_SONGS) {
  if (seeds.length && !seeds.includes(seed)) continue;
  const song = makeRealSong({ seed });
  const { doc } = analyzeSignal(song.signal, song.sr, () => {}, {
    melody: true, vocals: withVocals ? song.vocals : null,
  });
  let hit = 0, total = 0;
  song.perBeat.forEach((ref, j) => {
    if (!ref) return;
    const t = song.beats[j], next = song.beats[j + 1] ?? t + 60 / song.meta.bpm;
    const c = doc.chords.findLast(x => doc.beats[x.b] <= (t + next) / 2);
    total++;
    if (c && c.root === ref.root && c.q === ref.q && (c.bass ?? c.root) === (ref.bass ?? ref.root) && !c.ext?.length) hit++;
  });
  const scoredBeats = doc.tempo?.reliable === false ? [] : doc.beats;
  const beat = scoreBeatTimes(song.beats, scoredBeats);
  const downbeat = scoreBeatTimes(song.barStarts.map(i => song.beats[i]), doc.bars.map(i => scoredBeats[i]));
  const notes = doc.melody.filter(n => !n.i);
  const m = scoreMelodyTimed(song.notes, notes, doc.beats);
  console.log(name, '完整和弦', hit + '/' + total, '旋律音高', (100 * m.pitch).toFixed(2) + '%',
        '休止誤判', (100 * m.falseAlarm).toFixed(2) + '%', '單格音', notes.filter(n => n.d === 1).length,
    '拍點 F1', (100 * beat.f1).toFixed(2) + '%', '第一拍 F1', (100 * downbeat.f1).toFixed(2) + '%',
    '拍點偏移中位數', beat.medianMs == null ? '—' : beat.medianMs.toFixed(1) + 'ms');
  tracks++; beatF1 += beat.f1; downbeatF1 += downbeat.f1;
  count += total;
  correct += hit;
}
if (!count) throw new Error('沒有符合的測試曲');
console.log('完整和弦總計', correct + '/' + count, (100 * correct / count).toFixed(2) + '%');
console.log('跨歌曲平均拍點 F1', (100 * beatF1 / tracks).toFixed(2) + '%', '第一拍 F1', (100 * downbeatF1 / tracks).toFixed(2) + '%');
