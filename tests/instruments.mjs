import assert from 'node:assert/strict';
import { detectInstrument } from '../js/analysis/instruments.js';
import { toDetectedMidi } from '../js/export/midi.js';

const sr = 22050;
const fixture = (size = 2) => new Float32Array(sr * size);
const addTone = (x, start, len, note, amp, shape, decay = 2) => {
  const p = 440 * 2 ** ((note - 69) / 12);
  for (let i = 0; i < len * sr; i++) {
    const t = i / sr;
    const env = Math.min(t / 0.006, 1, (len - t) / 0.025) * Math.exp(-t * decay);
    x[Math.round(start * sr) + i] += amp * env * shape.reduce((s, h, k) => s + h * Math.sin(2 * Math.PI * p * (k + 1) * t), 0);
  }
};
function verify(mode, actual, expected, tolerance = 0.05) {
  const remaining = new Set(actual.keys());
  const deltas = [];
  for (const [p, t] of expected) {
    const candidates = [...remaining].filter(i => actual[i].p === p && Math.abs(actual[i].t - t) <= tolerance)
      .sort((a, b) => Math.abs(actual[a].t - t) - Math.abs(actual[b].t - t));
    if (candidates.length) { const i = candidates[0]; deltas.push(Math.abs(actual[i].t - t)); remaining.delete(i); }
  }
  assert.equal(deltas.length, expected.length, `${mode} misses: ${JSON.stringify(actual)}`);
  assert.equal(remaining.size, 0, `${mode} false positives: ${JSON.stringify([...remaining].map(i => actual[i]))}`);
  console.log(`${mode}: precision ${deltas.length}/${actual.length}, recall ${deltas.length}/${expected.length}, mean onset error ${(1000 * deltas.reduce((a, b) => a + b, 0) / deltas.length).toFixed(1)} ms`);
}

{
  const x = fixture();
  // Piano: triad over a bass note, and same key played twice across a quiet tail.
  for (const p of [48, 60, 64, 67]) addTone(x, 0.24, 0.37, p, p === 48 ? 0.28 : 0.20, [1, 0.33, 0.16, 0.07]);
  addTone(x, 0.72, 0.29, 72, 0.33, [1, 0.28, 0.12]);
  addTone(x, 1.05, 0.39, 72, 0.30, [1, 0.28, 0.12]);
  const got = detectInstrument(x, sr, 'piano');
  verify('piano', got, [[48, 0.24], [60, 0.24], [64, 0.24], [67, 0.24], [72, 0.72], [72, 1.05]]);
  assert.deepEqual(detectInstrument(x.map(v => v * 0.05), sr, 'piano').map(e => e.p).sort(), got.map(e => e.p).sort());
}
{
  // Guitar: separately plucked, overlapping notes with strong overtone.
  const x = fixture();
  for (const [i, p] of [52, 59, 64].entries()) addTone(x, 0.25 + i * 0.22, 0.57, p, 0.32, [1, 0.60, 0.34, 0.16], 3);
  const got = detectInstrument(x, sr, 'guitar');
  verify('guitar', got, [[52, 0.25], [59, 0.47], [64, 0.69]]);
}
{
  // Bass: low B1/E2 are retained even with louder overtones; never emits chords.
  const x = fixture();
  for (const [i, p] of [23, 28, 31].entries()) addTone(x, 0.15 + i * 0.5, 0.37, p, 0.26, [0.75, 1, 0.45, 0.12]);
  const got = detectInstrument(x, sr, 'bass');
  verify('bass', got, [[23, 0.15], [28, 0.65], [31, 1.15]]);
}
{
  const x = fixture();
  let rand = 0x12345678;
  const hit = (at, kind) => {
    let prev = 0, bass = 0;
    for (let i = 0; i < 0.14 * sr; i++) {
      const t = i / sr;
      rand = (Math.imul(1664525, rand) + 1013904223) >>> 0;
      const noise = rand / 2 ** 31 - 1;
      bass += 0.25 * (noise - bass);
      const v = kind === 'kick' ? 0.8 * Math.sin(2 * Math.PI * (82 * t - 100 * t ** 2)) * Math.exp(-38 * t)
        : kind === 'snare' ? (bass * 0.95 + 0.1 * noise) * Math.exp(-32 * t)
        : 0.19 * (noise - prev) * Math.exp(-57 * t);
      x[Math.round(at * sr) + i] += v;
      prev = noise;
    }
  };
  hit(0.22, 'kick'); hit(0.53, 'cymbal'); hit(0.80, 'snare'); hit(1.11, 'kick'); hit(1.11, 'cymbal');
  const got = detectInstrument(x, sr, 'drums');
  verify('drums', got, [[36, 0.22], [42, 0.53], [38, 0.8], [36, 1.11], [42, 1.11]]);
  const midi = toDetectedMidi(got, 'drums', 'Drum fixture');
  assert.equal(new TextDecoder().decode(midi.slice(0, 4)), 'MThd');
  assert(midi.some((b, i) => b === 0x99 && midi[i + 1] === 36));
}
// Synthetic percussion with varying snare spectral tilt, quieter hats, and overlapping ride decay.
for (const snareColor of [.25, .42, .60]) {
  const x = new Float32Array(sr * 5);
  let rand = 521;
  const hit = (at, kind, velocity = 1) => {
    let prev = 0, lp = 0, sm = 0;
    for (let i = 0; i < sr * .32; i++) {
      const t = i / sr;
      rand = (Math.imul(1664525, rand) + 1013904223) >>> 0;
      const noise = rand / 2 ** 31 - 1;
      lp += snareColor * (noise - lp);
      sm += .4 * (noise - sm);
      const sample = kind === 'kick' ? .72 * Math.sin(2 * Math.PI * (75 * t - 60 * t * t)) * Math.exp(-30 * t)
        : kind === 'snare' ? (.75 * lp + .065 * noise + .05 * Math.sin(2 * Math.PI * 184 * t)) * Math.exp(-25 * t)
        : kind === 'tom' ? (.60 * Math.sin(2 * Math.PI * (233 * t - 94 * t * t)) + .06 * noise) * Math.exp(-19 * t)
        : kind === 'ride' ? .17 * (noise - sm) * Math.exp(-12 * t)
        : .28 * (noise - prev) * Math.exp(-51 * t);
      x[Math.round(at * sr) + i] += velocity * sample;
      prev = noise;
    }
  };
  hit(.18, 'kick'); hit(.52, 'snare'); hit(.87, 'hat'); hit(1.22, 'tom'); hit(1.56, 'ride');
  hit(1.95, 'kick'); hit(1.95, 'hat', .8);
  hit(2.36, 'snare'); hit(2.36, 'hat', .48);
  hit(2.75, 'snare'); hit(2.75, 'hat', .82);
  hit(3.12, 'tom'); hit(3.12, 'hat', .76);
  hit(3.54, 'ride', .7); hit(3.64, 'hat', .65);
  hit(4.05, 'kick'); hit(4.05, 'snare'); hit(4.05, 'hat', .95);
  const ref = [
   [.18,'kick'], [.52,'snare'], [.87,'cymbal'], [1.22,'tom'], [1.56,'cymbal'],
   [1.95,'kick'], [1.95,'cymbal'], [2.36,'snare'], [2.36,'cymbal'],
   [2.75,'snare'], [2.75,'cymbal'], [3.12,'tom'], [3.12,'cymbal'],
   [3.54,'cymbal'], [3.64,'cymbal'], [4.05,'kick'], [4.05,'snare'], [4.05,'cymbal'],
  ];
  const got = detectInstrument(x, sr, 'drums');
  const within = (a, b) => a.type === b[1] && Math.abs(a.t - b[0]) <= .03;
  assert(got.every(a => ref.some(b => within(a, b))), 'independent high-band evidence must not add a stray hit');
  assert(ref.filter(b => got.some(a => within(a, b))).length >= 17, 'simultaneous drum/cymbal and decay fixture');
}
for (const mode of ['piano', 'drums', 'guitar', 'bass']) assert.deepEqual(detectInstrument(new Float32Array(sr), sr, mode), []);
console.log('✓ 樂器辨識：鋼琴多音和弦與同音重彈、鼓組起音、吉他撥弦、貝斯低音與八度、靜音');
