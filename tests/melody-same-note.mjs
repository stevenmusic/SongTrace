// Isolate same-pitch rearticulation on a fixed beat grid. Ground truth is
// hand-specified before synthesis; these are not human-recorded vocals.
// Pass --root <checkout> to compare branches without changing either checkout.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const i = process.argv.indexOf('--root');
const root = i >= 0 ? resolve(process.argv[i + 1]) : resolve(dirname(fileURLToPath(import.meta.url)), '..');
const load = p => import(pathToFileURL(resolve(root, p)).href);
const { computeFeatures } = await load('js/analysis/dsp.js');
const { extractMelody, notesFromTrack } = await load('js/analysis/melody.js');
const { refineVocals } = await load('js/analysis/phrasing.js');
const sr = 22050;
const beats = Array.from({ length: 8 }, (_, i) => i * 0.5);
const tick = t => Math.round(t * 8);
const onsetOf = (notes, t) => notes.some(n => n.s === tick(t) && n.p === 60);
function voice(onset, depth, sigma, vibrato = false) {
  const samples = new Float32Array(sr * 2);
  let phase = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / sr, end = onset + 0.125;
    const ease = Math.max(0, Math.min(1, (t - 0.5) / 0.018, (end - t) / 0.018));
    const amp = ease * (1 - depth * Math.exp(-0.5 * ((t - (onset - 0.03)) / sigma) ** 2));
    // Stable C4 avoids unintentional slides or changes of pitch. A negative
    // fixture can add ordinary 5.4Hz vibrato to the sustained vowel.
    const pitch = 60 + (vibrato ? 0.23 * Math.sin(2 * Math.PI * 5.4 * t) : 0);
    phase += 2 * Math.PI * 440 * 2 ** ((pitch - 69) / 12) / sr;
    samples[i] = amp * (0.5 * Math.sin(phase) + 0.24 * Math.sin(2 * phase) + 0.08 * Math.sin(3 * phase));
  }
  return samples;
}
function run(input) {
  const feat = computeFeatures(input, sr, () => {}, { melody: true, vocals: input, vocalNotch: false });
  assert(feat.fromVocals);
  const segments = notesFromTrack(feat.pitchTrack, feat.onsetRate, beats, feat.tuning, feat);
  const final = extractMelody(feat, beats);
  const refined = refineVocals(feat, beats, [0, 4], final, () => new Set([0, 2, 4, 5, 7, 9, 11]));
  return { segments, final, refined, dips: feat.syllables.map((t, i) => ({ seconds: t, depthDb: feat.syllableDip[i] })) };
}
const cases = [];
for (const onset of [0.625, 0.75, 0.875]) for (const sigma of [0.013, 0.022, 0.040]) for (const depth of [0.38, 0.53, 0.65, 0.77]) {
  const expected = [{ seconds: 0.5, midi: 60 }, { seconds: onset, midi: 60 }];
  const r = run(voice(onset, depth, sigma));
  cases.push({ type: 'repeat-proxy', onset, depth, sigma, expected, ...r, segmented: onsetOf(r.segments, onset), detected: onsetOf(r.final, onset) });
}
for (const [type, depth, sigma, vibrato, onset = .75] of [
  ['held-flat', 0, 0.022, false],
  ['held-vibrato', 0, 0.022, true],
  ['held-smooth-volume-dip', .38, .04, true],
  ['held-strong-volume-dip-ambiguous', .65, .04, true],
  ['held-strong-volume-dip-odd-ambiguous', .65, .04, true, .875],
]) {
  const r = run(voice(onset, depth, sigma, vibrato));
  cases.push({ type, onset, depth, sigma, expected: [{ seconds: .5, midi: 60 }], ...r, segmented: onsetOf(r.segments, onset), detected: onsetOf(r.final, onset) });
}
const positives = cases.filter(c => c.type === 'repeat-proxy');
const negatives = cases.filter(c => c.type !== 'repeat-proxy');
const report = {
  grid: { bpm: 120, secondsPerTick: .125 },
  positive: {
    n: positives.length,
    segmented: positives.filter(c => c.segmented).length,
    detected: positives.filter(c => c.detected).length,
    detectedAfterRefining: positives.filter(c => onsetOf(c.refined, c.onset)).length,
    lostDuringSegmentation: positives.filter(c => !c.segmented).length,
    lostDuringSimplification: positives.filter(c => c.segmented && !c.detected).length,
    byTick: [5, 6, 7].map(k => {
      const at = positives.filter(c => tick(c.onset) === k);
      return { k, n: at.length, segmented: at.filter(c => c.segmented).length, detected: at.filter(c => c.detected).length };
    }),
  },
  negative: { n: negatives.length, extra: negatives.filter(c => c.final.length > c.expected.length).map(c => c.type) },
};
if (process.argv.includes('--json')) console.log(JSON.stringify({ report, cases }, null, 2));
else {
  console.log(JSON.stringify(report, null, 2));
  for (const c of negatives) console.log(c.type, c.final.map(n => `${n.s}:${n.p}`).join(' '));
}
