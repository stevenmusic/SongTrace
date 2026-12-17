// Research-only evaluation against caller-supplied MDB Drums files. Not a
// training dataset; don't commit the CC BY-NC-SA recordings or annotations.
// Usage: node tests/drums-mdb.mjs "/path/to/MDB Drums" [--estimated DIR] [--candidate DIR] [tracks...]
// With --estimated, evaluate each original mix, estimated drum stem and
// recorded drum stem using exactly the same reference and detector.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { detectInstrument } from '../js/analysis/instruments.js';

const [base, ...args] = process.argv.slice(2);
if (!base) throw new Error('Usage: node tests/drums-mdb.mjs "/path/to/MDB Drums" [--estimated DIR] [--candidate DIR] [tracks...]');
const directories = new Map();
while (args[0]?.startsWith('--')) {
  const flag = args.shift(), dir = args.shift();
  if (!['--estimated', '--candidate'].includes(flag) || !dir || dir.startsWith('--') || directories.has(flag)) {
    throw new Error('Expected unique --estimated DIR or --candidate DIR options before track names');
  }
  directories.set(flag, dir);
}
const estimatedDir = directories.get('--estimated'), candidateDir = directories.get('--candidate');
const detailed = estimatedDir || candidateDir;
if (args.some(track => !/^[A-Za-z0-9]+$/.test(track)) || new Set(args).size !== args.length) {
  throw new Error('Supply unique MusicDelta track suffixes (e.g. Rock Hendrix Britpop)');
}
const sr = 22050, window = .05;
const tracks = args.length ? args : ['Rock', 'Hendrix', 'Britpop', '80sRock'];
const types = { KD: 'kick' };
for (const label of ['SD', 'SDG', 'SDB', 'SDD', 'SDF', 'SDNS', 'SST']) types[label] = 'snare';
for (const label of ['CHH', 'OHH', 'CRC', 'CHC', 'PHH', 'RDB', 'RDC', 'SPC']) types[label] = 'cymbal';
for (const label of ['HFT', 'HIT', 'LFT', 'MHT']) types[label] = 'tom';
const groups = ['kick', 'snare', 'tom', 'cymbal'];
const counts = () => ({ matched: 0, predicted: 0, reference: 0 });
const sum = (a, b) => { for (const k of Object.keys(a)) a[k] += b[k]; };
const all = new Map();
const score = ({ matched, predicted, reference }) => ({
  matched, predicted, reference,
  precision: matched / Math.max(1, predicted),
  recall: matched / Math.max(1, reference),
  f1: 2 * matched / Math.max(1, predicted + reference),
});
function detect(file) {
  const pcm = execFileSync('ffmpeg', [
    '-v', 'error', '-i', file,
    '-ac', '1', '-ar', String(sr), '-f', 'f32le', '-',
  ], { maxBuffer: 32 * 1024 * 1024 });
  const signal = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4);
  return detectInstrument(signal, sr, 'drums');
}
function imported(kind, id) {
  const file = join(candidateDir, kind, id + '.json');
  const events = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(events) || events.some(n => !n || !Number.isFinite(n.t) || n.t < 0 ||
    ![...groups, 'unsupported'].includes(n.type))) throw new Error('Invalid drum events in ' + file);
  return events.sort((a, b) => a.t - b.t);
}
function evaluate(pred, ref) {
  let matched = 0;
  const byType = {};
  for (const type of groups) {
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
  return { row: { matched, predicted: pred.length, reference: ref.length }, byType };
}
function report(id, kind, pred, ref) {
  const { row, byType } = evaluate(pred, ref);
  if (!all.has(kind)) all.set(kind, { total: counts(), groups: Object.fromEntries(groups.map(g => [g, counts()])) });
  const totals = all.get(kind);
  sum(totals.total, row);
  for (const g of groups) sum(totals.groups[g], byType[g]);
  console.log(detailed ? id + ' ' + kind : id, JSON.stringify({ ...score(row), byType }));
}
for (const track of tracks) {
  const id = 'MusicDelta_' + track;
  const ref = readFileSync(join(base, 'annotations', 'subclass', id + '_subclass.txt'), 'utf8')
    .trim().split(/\r?\n/).map(row => row.trim().split(/\s+/))
    .filter(([, label]) => label !== 'TMB') // tambourine is outside the four emitted groups
    .map(([time, label]) => {
      if (!types[label] || !Number.isFinite(Number(time))) throw new Error('Unexpected annotation: ' + [time, label]);
      return { t: Number(time), type: types[label] };
    }).sort((a, b) => a.t - b.t);
  const recorded = join(base, 'audio', 'drum_only', id + '_Drum.wav');
  const inputs = estimatedDir ? [
    ['mix', join(base, 'audio', 'full_mix', id + '_MIX.wav')],
    ['estimated', join(estimatedDir, id + '_Drum.wav')],
    ['recorded', recorded],
  ] : [['recorded', recorded]];
  for (const [kind, file] of inputs) {
    report(id, kind, detect(file), ref);
    if (candidateDir) report(id, 'candidate-' + kind, imported(kind, id), ref);
  }
}
for (const [kind, { total, groups: byType }] of all) {
  const breakdown = Object.fromEntries(groups.map(g => [g, score(byType[g])]));
  console.log(detailed ? 'Micro average ' + kind : 'Micro average',
    JSON.stringify(detailed ? { ...score(total), byType: breakdown } : score(total)));
}
