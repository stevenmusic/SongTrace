// node tests/detection-regression.mjs
import assert from 'node:assert/strict';
import { analyzeFeatures, analyzeSignal, unpackFeatures } from '../js/analysis/analyze.js';
import { isNC } from '../js/theory/chord.js';
import { scoreBeatTimes } from './lib/beat-score.js';
import { Editor } from '../js/model/project.js';
import { toMusicXML } from '../js/export/musicxml.js';

const sr = 22050;
function clicks(bpm, { start = 0.37, seconds = 15, pitches = [] } = {}) {
  const samples = new Float32Array(seconds * sr), beats = [];
  for (let t = start; t < seconds - 0.05; t += 60 / bpm) {
    beats.push(t);
    const offset = Math.round(t * sr);
    for (let i = 0; i < 32; i++) samples[offset + i] = Math.exp(-i / 8) * (i % 2 ? 1 : -1);
    for (let i = 0, n = Math.min(samples.length - offset, 0.7 * 60 / bpm * sr); i < n; i++) {
      for (const p of pitches) {
        const hz = 440 * 2 ** ((p - 69) / 12);
        samples[offset + i] += 0.12 * Math.min(1, i / 180) * Math.exp(-i / (0.18 * sr)) * Math.sin(2 * Math.PI * hz * i / sr);
      }
    }
  }
  return { samples, beats };
}

const silence = analyzeSignal(new Float32Array(sr * 8), sr).doc;
assert.equal(silence.tempo.reliable, false);
assert.equal(silence.meter.needsReview, true);
assert.equal(silence.bpm, 120, '維持編輯用格線，不把暫用速度當成偵測結果');
assert.ok(silence.chords.every(isNC));
const ed = new Editor({ id:'silent', name:'silent', doc:JSON.parse(JSON.stringify(silence)), original:silence });
const xml = toMusicXML(ed, 'silent');
assert(xml.includes('速度待確認') && xml.includes('第一拍待確認'), '不可把暫用格線當成確定的速度或拍號匯出');
ed.setFirstDownbeat(1);
assert.equal(ed.doc.meter.needsReview, false);
ed.undo();
assert.equal(ed.doc.meter.needsReview, true);

// 非負起音的平均值不能被當成週期：固定種子的白雜訊不應顯示可靠 BPM。
let rng = 709;
const noise = Float32Array.from({ length: sr * 8 }, () => {
  rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
  return rng / 2 ** 31 - 1;
});
assert.equal(analyzeSignal(noise, sr).doc.tempo.reliable, false);
assert.equal(analyzeSignal(new Float32Array(0), sr).doc.tempo.reliable, false);

for (const bpm of [45, 120]) {
  const { samples, beats } = clicks(bpm);
  const { doc, features } = analyzeSignal(samples, sr);
  assert.ok(doc.tempo.reliable);
  assert.equal(doc.meter.needsReview, true, '等強點擊無法唯一決定小節第一拍');
  assert.ok(Math.abs(doc.bpm - bpm) < 1, `tempo: ${doc.bpm} / ${bpm}`);
  assert.ok(scoreBeatTimes(beats, doc.beats).f1 > 0.93, '拍點未經平移也需對準');
  assert.ok(doc.chords.every(isNC), '可辨識鼓的拍點，但寬頻瞬態不應出現和弦');
  const reanalyzed = analyzeFeatures(unpackFeatures(features)).doc;
  assert.ok(reanalyzed.chords.every(isNC), '存檔特徵保留了無和弦的證據');
}
const fast = analyzeSignal(clicks(210).samples, sr).doc;
assert.ok(Math.abs(fast.bpm - 210) < 2 || fast.tempo.alternatives.some(x => Math.abs(x - 210) < 2),
  '二分之一拍速有歧義，但 210 BPM 不可因搜尋上限而消失');

const harmony = analyzeSignal(clicks(120, { pitches: [48, 52, 55, 60] }).samples, sr).doc;
assert.ok(harmony.chords.some(c => c.root === 0 && c.q === 'maj'), '加了鼓點的 C 大和弦仍應看見');
assert.equal(scoreBeatTimes([0, 0.5, 1], [0.2, 0.7, 1.2]).f1, 0, '相同 BPM 不能掩蓋時間偏差');
assert.equal(scoreBeatTimes([0.5], [0.47, 0.53]).f1, 2 / 3, '兩個預測不能都匹配同一拍');
console.log('✓ 靜音、慢拍、快拍歧義、鼓／有音高的和弦、絕對拍點時間與重讀特徵');
