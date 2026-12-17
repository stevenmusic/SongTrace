// Research-only evaluation against caller-supplied MDB Drums files. Not a
// training dataset; don't commit the CC BY-NC-SA recordings or annotations.
// Usage: node tests/drums-mdb.mjs "/path/to/MDB Drums"; requires ffmpeg.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { detectInstrument } from '../js/analysis/instruments.js';

const base = process.argv[2];
if (!base) throw new Error('Usage: node tests/drums-mdb.mjs "/path/to/MDB Drums"');
const sr = 22050, window = .05;
const tracks = process.argv.length > 3 ? process.argv.slice(3) : ['Rock', 'Hendrix', 'Britpop', '80sRock'];
const types = { KD: 'kick' };
for (const label of ['SD', 'SDG', 'SDB', 'SDD', 'SDF', 'SDNS', 'SST']) types[label] = 'snare';
for (const label of ['CHH', 'OHH', 'CRC', 'CHC', 'PHH', 'RDB', 'RDC', 'SPC']) types[label] = 'cymbal';
for (const label of ['HFT', 'HIT', 'LFT', 'MHT']) types[label] = 'tom';
const all = { matched: 0, predicted: 0, reference: 0 };
const score = ({ matched, predicted, reference }) => ({
  matched, predicted, reference,
  precision: matched / Math.max(1, predicted),
  recall: matched / Math.max(1, reference),
  f1: 2 * matched / Math.max(1, predicted + reference),
});
for (const track of tracks) {
  const id = 'MusicDelta_' + track;
  const pcm = execFileSync('ffmpeg', [
    '-v', 'error', '-i', join(base, 'audio', 'drum_only', id + '_Drum.wav'),
    '-ac', '1', '-ar', String(sr), '-f', 'f32le', '-',
  ], { maxBuffer: 32 * 1024 * 1024 });
  const signal = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4);
  const pred = detectInstrument(signal, sr, 'drums');
  const ref = readFileSync(join(base, 'annotations', 'subclass', id + '_subclass.txt'), 'utf8')
    .trim().split(/\r?\n/).map(row => row.trim().split(/\s+/))
    .filter(([, label]) => label !== 'TMB') // tambourine is outside the four emitted groups
    .map(([time, label]) => {
      if (!types[label]) throw new Error('Unexpected label on these fixed tracks: ' + label);
      return { t: Number(time), type: types[label] };
    }).sort((a, b) => a.t - b.t);
  let matched = 0;
  const byType = {};
  for (const type of ['kick', 'snare', 'tom', 'cymbal']) {
    const a = ref.filter(x => x.type === type), b = pred.filter(x => x.type === type);
    let i = 0, j = 0, m = 0;
    // Equal tolerance and sorted timestamps: greedy monotone matching
    // maximizes cardinality; each reference and prediction is used once.
    while (i < a.length && j < b.length) {
      const diff = a[i].t - b[j].t;
      if (Math.abs(diff) <= window + 1e-10) { m++; i++; j++; }
      else if (diff < 0) i++;
      else j++;
    }
    matched += m;
    byType[type] = { matched: m, predicted: b.length, reference: a.length };
  }
  const row = { matched, predicted: pred.length, reference: ref.length };
  for (const k of Object.keys(all)) all[k] += row[k];
  console.log(id, JSON.stringify({ ...score(row), byType }));
}
console.log('Micro average', JSON.stringify(score(all)));
