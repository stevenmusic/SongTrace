// Local-only. Requires FFmpeg. Output contains inferred music data; keep it private.
import fs from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resample, ANALYSIS_SR } from '../js/analysis/resample.js';
import * as ort from '../vendor/ort/ort.wasm.bundle.min.mjs';

const [source, target, ...flags] = process.argv.slice(2);
if (!source || !target || flags.some(flag => flag !== '--baseline')) {
  throw Error('Usage: node tests/trace-melody-worker.mjs AUDIO NEW_PRIVATE_OUTPUT.json [--baseline]');
}
if (fs.existsSync(target)) throw Error('Will not overwrite an existing trace or baseline.');
const sourceSHA256 = createHash('sha256').update(fs.readFileSync(source)).digest('hex');
const root = fileURLToPath(new URL('../', import.meta.url));
const commit = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const dirty = Boolean(execFileSync('git', ['-C', root, 'status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim());
const decode = spawnSync('ffmpeg', ['-v','error','-i',source,'-map','0:a:0','-ar','44100','-ac','2','-f','f32le','pipe:1'], { maxBuffer: 256 * 1024 * 1024 });
if (decode.error || decode.status !== 0 || !decode.stdout.length) throw Error(String(decode.error ?? decode.stderr));
const samples = new Float32Array(decode.stdout.buffer, decode.stdout.byteOffset, decode.stdout.byteLength / 4);
const left = new Float32Array(samples.length / 2), right = left.slice(), mono = left.slice();
for (let i = 0; i < left.length; i++) {
  left[i] = samples[2*i]; right[i] = samples[2*i+1]; mono[i] = (left[i] + right[i]) / 2;
}
const signal = resample(mono, 44100, ANALYSIS_SR);
ort.env.wasm.wasmBinary = fs.readFileSync(new URL('../vendor/ort/ort-wasm-simd-threaded.wasm', import.meta.url));
const originalFetch = globalThis.fetch;
globalThis.fetch = (x, ...args) => {
  const u = new URL(typeof x === 'string' || x instanceof URL ? x : x.url);
  return u.protocol === 'file:' ? Promise.resolve(new Response(fs.readFileSync(u))) : originalFetch(x, ...args);
};
let result;
globalThis.self = { postMessage(m) { if (m.type !== 'progress') result = m; } };
await import('../js/analysis/worker.js');
const melodyAudit = !flags.includes('--baseline');
await self.onmessage({ data: { signal, sampleRate: ANALYSIS_SR, stereo: [left, right], options: { melody: true, melodyAudit } } });
if (result?.type !== 'done') throw Error(result?.message ?? 'Worker did not finish');
const { doc, melodyAudit: audit } = result.result;
if (doc.melodySource !== 'vocals' || doc.vocalAssist !== 'basic-pitch' || doc.crepe !== 'tiny' ||
    (melodyAudit && (!audit?.fromVocals || !audit.raw.length || !audit.boundaries))) {
  throw Error('Source separation or model stages missing; refusing to save as full-model reference.');
}
fs.writeFileSync(target, JSON.stringify({ sourceSHA256, commit, dirty, stage: 'analysis-worker', decoder: 'FFmpeg 44.1 kHz stereo', doc, ...(audit ? { melodyAudit: audit } : {}) }), { flag: 'wx', mode: 0o600 });
console.log('Verified full Worker pipeline:', doc.melody.length, 'notes');
