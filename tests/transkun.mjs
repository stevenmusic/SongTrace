// Optional upstream parity test: node tests/transkun.mjs /path/to/transkun-onnx-assets [mono-44100-f32.raw output.json]
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import * as ort from '../vendor/ort/ort.wasm.bundle.min.mjs';
import { TK_SR, loadTranskun, transkun, transkunIntervals, transkunMel } from '../js/analysis/transkun.js';

const [dir, input, output] = process.argv.slice(2);
const tracks = 2, frames = 5;
const matrix = new Float32Array(frames * frames * tracks).fill(-5);
matrix[(2 * frames + 1) * tracks] = 3;
matrix[(4 * frames + 2) * tracks] = 2;
matrix[(4 * frames + 4) * tracks + 1] = 1;
assert.deepEqual(transkunIntervals(matrix, frames, tracks), [[[1, 2], [2, 4]], [[4, 4]]]);
assert.deepEqual(transkunIntervals(matrix, frames, tracks, [3, 0]), [[], [[4, 4]]]);
assert.deepEqual(await transkun(new Float32Array(TK_SR), TK_SR, {}), []);
console.log('Transkun interval seams and silence passed');

if (dir) {
  const read = name => readFile(join(dir, name));
  const bytes = async name => Uint8Array.from(await read(name)).buffer;
  const f32 = async name => new Float32Array(await bytes(name));
  const mel = transkunMel(await f32('windows.f32'), await f32('freq2mels.f32'));
  const ref = await f32('ref3b_features.f32');
  const testSignal = await f32('ref3b_audio.f32');
  const computed = mel(testSignal);
  assert.equal(computed.data.length, ref.length);
  let mae = 0, max = 0;
  for (let i = 0; i < ref.length; i++) {
    const d = Math.abs(ref[i] - computed.data[i]);
    mae += d; max = Math.max(max, d);
  }
  assert(max < 0.001, `Mel mismatch: max ${max}`);
  console.log('Transkun upstream frontend parity:', { mae: mae / ref.length, max });
  for (const [score, expected, size] of [
    ['ref3c_S.f32', 'ref3c_intervals.json', 66],
    ['ref3c_syn_S.f32', 'ref3c_syn_intervals.json', 6],
    ['ref3c_syn_S.f32', 'ref3c_forced_intervals.json', 6],
  ]) {
    const gt = JSON.parse(await read(expected));
    const notes = Object.values(gt.intervals || gt);
    assert.deepEqual(transkunIntervals(await f32(score), size, 90, gt.forcedStartPos), notes);
  }
  ort.env.wasm.wasmBinary = await readFile(new URL('../vendor/ort/ort-wasm-simd-threaded.wasm', import.meta.url));
  const native = !!process.env.SONGTRACE_TK_NATIVE;
  const backend = native ? createRequire(import.meta.url)(process.env.SONGTRACE_TK_NATIVE) : ort;
  const model = await loadTranskun({ module: backend, files: bytes, native });
  try {
    const y = await model.encode(computed.data, computed.frames);
    assert.deepEqual(transkunIntervals(y.S.data, computed.frames), Object.values(JSON.parse(await read('ref3c_intervals.json'))));
    y.S.dispose(); y.ctx.dispose();
    const a = input ? new Float32Array(Uint8Array.from(await readFile(input)).buffer) : testSignal;
    const events = await transkun(a, TK_SR, model, () => {}, { segmentSeconds: process.env.SONGTRACE_TK_COMPACT ? 8 : 16 });
    assert(events.length > 0);
    assert(events.every(e => e.p >= 21 && e.p <= 108 && e.t >= 0 && e.t + e.d <= a.length / TK_SR + 1e-8));
    if (output) await writeFile(output, JSON.stringify(events.map(e => [e.t, e.d, e.p])));
    console.log('Transkun ONNX full inference:', events.length, 'notes');
  } finally { await model.release(); }
}
