// Node 24+: node tests/basic-pitch.mjs
// Optional pitched piano benchmark on aligned sample-based render:
// node tests/basic-pitch.mjs path/to/piano.wav path/to/ref.json
// Add a third argument (candidate.json) to compare another model using the
// exact same scorer. Both JSON files use [onset seconds, duration, MIDI pitch].
// Use ffmpeg to convert audio to 22050 Hz mono signed 16-bit LE WAV first.
// JSON is an array of [onset seconds, duration seconds, MIDI pitch].
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import * as ort from '../vendor/ort/ort.wasm.bundle.min.mjs';
import { basicPitch, loadBasicPitch, PIANO_EXPERIMENTAL, shortenMatchedPianoTails } from '../js/analysis/basic-pitch.js';
import { detectInstrument } from '../js/analysis/instruments.js';

const sr = 22050;
const sha = '2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec';
const fromRepo = path => new URL('../' + path, import.meta.url);
ort.env.wasm.wasmBinary = await readFile(fromRepo('vendor/ort/ort-wasm-simd-threaded.wasm'));
const bytes = await readFile(fromRepo('models/basic-pitch-icassp-2022.onnx'));
assert.equal(createHash('sha256').update(bytes).digest('hex'), sha);

function wav(p) {
  assert.equal(p.toString('ascii', 0, 4), 'RIFF');
  assert.equal(p.toString('ascii', 8, 12), 'WAVE');
  let pos = 12, fmt = false;
  while (pos + 8 <= p.length) {
    const id = p.toString('ascii', pos, pos + 4), size = p.readUInt32LE(pos + 4), a = pos + 8;
    if (id === 'fmt ') {
      assert.equal(p.readUInt16LE(a), 1, 'input must be PCM');
      assert.equal(p.readUInt16LE(a + 2), 1, 'input must be mono');
      assert.equal(p.readUInt32LE(a + 4), sr, 'input must use 22050 Hz');
      assert.equal(p.readUInt16LE(a + 14), 16, 'input must be 16-bit');
      fmt = true;
    } else if (id === 'data') {
      assert(fmt && a + size <= p.length && size % 2 === 0);
      return Float32Array.from({ length: size / 2 }, (_, i) => p.readInt16LE(a + 2 * i) / 32768);
    }
    pos = a + size + (size % 2);
  }
  throw new Error('WAV does not contain a data chunk');
}

function synth() {
  // Includes two same-pitch attacks and a note after the overlapping window boundary.
  const ref = [[.24, .37, 48], [.24, .37, 60], [.24, .37, 64], [.24, .37, 67], [.72, .29, 72], [1.05, .39, 72], [2.33, .30, 36]];
  const x = new Float32Array(3 * sr);
  for (const [start, length, p] of ref) {
    const hz = 440 * 2 ** ((p - 69) / 12);
    for (let i = 0; i < length * sr; i++) {
      const t = i / sr, env = Math.min(t / .006, 1, (length - t) / .025) * Math.exp(-2 * t);
      x[Math.round(start * sr) + i] += .24 * env * [1, .33, .16, .07].reduce((s, h, k) =>
        s + h * Math.sin(2 * Math.PI * hz * (k + 1) * t), 0);
    }
  }
  return [x, ref];
}

// Maximum-cardinality matching per MIDI pitch. Each reference and estimate
// can be used only once, including fast repeated notes within the tolerance.
function matchNotes(ref, found, withOffset = false) {
  const pairs = [];
  for (const p of new Set(ref.map(r => r[2]))) {
    const a = ref.filter(r => r[2] === p);
    const b = found.filter(n => n.p === p).sort((x, y) => x.t - y.t);
    const owner = new Int32Array(b.length).fill(-1);
    function assign(i, seen) {
      const [t, d] = a[i];
      for (let j = 0; j < b.length; j++) {
        const n = b[j];
        if (seen[j] || Math.abs(n.t - t) > .05) continue;
        if (withOffset && Math.abs(n.t + n.d - t - d) > Math.max(.05, d * .2)) continue;
        seen[j] = 1;
        if (owner[j] < 0 || assign(owner[j], seen)) { owner[j] = i; return true; }
      }
      return false;
    }
    a.forEach((_, i) => assign(i, new Uint8Array(b.length)));
    owner.forEach((i, j) => { if (i >= 0) pairs.push([a[i], b[j]]); });
  }
  return pairs;
}

function summary(label, ref, found) {
  const pairs = matchNotes(ref, found);
  const m = pairs.length, offset = matchNotes(ref, found, true).length;
  const onsetMae = pairs.reduce((sum, [[t], n]) => sum + Math.abs(n.t - t), 0);
  const lengthMae = pairs.reduce((sum, [[, d], n]) => sum + Math.abs(n.d - d), 0);
  const f1 = count => +(200 * count / Math.max(1, ref.length + found.length)).toFixed(2);
  console.log(label, {
    precision: `${m}/${found.length}`, recall: `${m}/${ref.length}`,
    onsetF1_pct: f1(m),
    onsetMAE_ms: m ? +(1000 * onsetMae / m).toFixed(1) : null,
    durationMAE_ms: m ? +(1000 * lengthMae / m).toFixed(1) : null,
    onsetAndOffsetRecall: `${offset}/${ref.length}`,
    onsetAndOffsetF1_pct: f1(offset),
  });
  return m;
}

const external = process.argv.length > 2;
if (external && (process.argv.length < 4 || process.argv.length > 5)) {
  throw new Error('Usage: node tests/basic-pitch.mjs [piano.wav reference.json [candidate.json]]');
}
const [audio, ref] = external
  ? [wav(await readFile(process.argv[2])), JSON.parse(await readFile(process.argv[3], 'utf8'))]
  : synth();
const model = await loadBasicPitch({ module: ort, bytes });
try {
  const raw = await basicPitch(audio, sr, model, () => {}, PIANO_EXPERIMENTAL);
  const dsp = detectInstrument(audio, sr, 'piano');
  const combined = shortenMatchedPianoTails(raw, dsp);
  summary('DSP', ref, dsp);
  summary('Basic Pitch', ref, raw);
  const matches = summary('Basic Pitch + DSP tail', ref, combined);
  if (process.argv[4]) {
    const candidate = JSON.parse(await readFile(process.argv[4], 'utf8'));
    if (!Array.isArray(candidate) || candidate.some(note =>
      !Array.isArray(note) || note.length !== 3 || !note.every(Number.isFinite) ||
      note[0] < 0 || note[1] <= 0 || !Number.isInteger(note[2]) || note[2] < 0 || note[2] > 127)) {
      throw new Error('Expected candidate notes as [start seconds, duration seconds, MIDI pitch]');
    }
    summary('Candidate', ref, candidate.map(([t, d, p]) => ({ t, d, p })));
  }
  if (!external) {
    assert.equal(matches, ref.length);
    assert(combined.every(e => e.t >= 0 && e.t + e.d <= audio.length / sr + 1e-10));
    assert.deepEqual(await basicPitch(new Float32Array(sr), sr, model, () => {}, PIANO_EXPERIMENTAL), []);
  }
} finally { await model.release(); }

{
  const repeated=[{t:0,d:.07,p:60},{t:.07,d:.25,p:60}];
  assert.deepEqual(shortenMatchedPianoTails(repeated,[{t:.03,d:.12,p:60}]),repeated);
  const both=shortenMatchedPianoTails(repeated,[{t:.03,d:.12,p:60},{t:.08,d:.08,p:60}]);
  assert(Math.abs(both[1].d-.09)<1e-10);
}
