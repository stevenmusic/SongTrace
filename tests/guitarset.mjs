// 真實錄音基準測試：GuitarSet（真人彈吉他伴奏 + 人工標註和弦，CC BY 4.0，Xi et al. 2018）。
// 資料不放在 repo：從 zenodo.org/records/3371780 下載 audio_mono-mic.zip 與 annotation.zip，解壓縮後：
//   node tests/guitarset.mjs <音檔資料夾> <標註資料夾> [曲風…]   曲風：BN Funk Jazz Rock SS
import fs from 'fs';
import path from 'path';
import { analyzeSignal } from '../js/analysis/analyze.js';

const [audioDir, annDir, ...genres] = process.argv.slice(2);
if (!audioDir || !annDir) { console.log('用法：node tests/guitarset.mjs <音檔資料夾> <標註資料夾> [曲風…]'); process.exit(1); }

function readWav(file) {
  const b = fs.readFileSync(file);
  let p = 12, fmt = null, data = null;
  while (p < b.length - 8) {
    const id = b.toString('ascii', p, p + 4), size = b.readUInt32LE(p + 4);
    if (id === 'fmt ') fmt = { ch: b.readUInt16LE(p + 10), sr: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
    if (id === 'data') data = b.subarray(p + 8, p + 8 + size);
    p += 8 + size + (size & 1);
  }
  const n = data.length / 2 / fmt.ch, out = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let c = 0; c < fmt.ch; c++) s += data.readInt16LE((i * fmt.ch + c) * 2); out[i] = s / fmt.ch / 32768; }
  return { signal: out, sr: fmt.sr };
}
const NOTES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
// Harte 標記（C:maj、A:min7、Bb:hdim7…）→ { root, minor }
function harte(v) {
  if (v === 'N' || v === 'X') return null;
  const [r, rest = 'maj'] = v.split(':');
  let root = NOTES[r[0]];
  for (const c of r.slice(1)) root += c === '#' ? 1 : c === 'b' ? -1 : 0;
  const q = rest.split('/')[0].split('(')[0];
  return { root: (root + 12) % 12, minor: /^(min|hdim|dim)/.test(q) };
}
const MINOR_Q = /^(min|m7|m7b5|dim|m6|m9|mMaj7|dim7)$/;

const files = fs.readdirSync(audioDir).filter(f => f.endsWith('.wav') && (!genres.length || genres.some(g => f.includes('_' + g))));
const stat = {};
let all = { n: 0, root: 0, mm: 0 }, tempoOk = 0, tempoHalf = 0, tempoDouble = 0;
for (const f of files.sort()) {
  const base = f.replace('_mic.wav', '').replace('.wav', '');
  const jams = JSON.parse(fs.readFileSync(path.join(annDir, base + '.jams'), 'utf8'));
  const ann = jams.annotations.find(a => a.namespace === 'chord').data.map(o => ({ t: o.time, e: o.time + o.duration, c: harte(o.value) }));
  const { signal, sr } = readWav(path.join(audioDir, f));
  const { doc } = analyzeSignal(signal, sr);
  const at = t => { let i = -1; for (let k = 0; k < doc.beats.length && doc.beats[k] <= t; k++) i = k; if (i < 0) return null; let e = null; for (const c of doc.chords) { if (c.b <= i) e = c; else break; } return e; };
  let n = 0, root = 0, mm = 0;
  for (const seg of ann) {
    if (!seg.c) continue;
    for (let t = seg.t + 0.05; t < seg.e; t += 0.1) {
      n++;
      const p = at(t);
      if (p && p.root != null && p.root === seg.c.root) { root++; if (MINOR_Q.test(p.q) === seg.c.minor) mm++; }
    }
  }
  // 檔名裡有正確速度（例如 BN1-129-Eb → 129）
  const trueBpm = +base.split('-')[1];
  const r = doc.bpm / trueBpm;
  if (Math.abs(r - 1) < 0.04) tempoOk++; else if (Math.abs(r - 0.5) < 0.03) tempoHalf++; else if (Math.abs(r - 2) < 0.08) tempoDouble++;
  const g = base.split('_')[1].replace(/\d.*/, '');
  stat[g] ??= { n: 0, root: 0, mm: 0, files: 0 };
  Object.assign(stat[g], { n: stat[g].n + n, root: stat[g].root + root, mm: stat[g].mm + mm, files: stat[g].files + 1 });
  all = { n: all.n + n, root: all.root + root, mm: all.mm + mm };
  if (process.argv.includes('-v')) console.log(base.padEnd(28), `根音 ${(100 * root / n).toFixed(0)}%  和弦 ${(100 * mm / n).toFixed(0)}%  BPM ${Math.round(doc.bpm)}`);
}
const pct = (a, b) => (100 * a / (b || 1)).toFixed(1) + '%';
for (const [g, s] of Object.entries(stat)) console.log(`${g.padEnd(5)} ${String(s.files).padStart(3)} 段  根音 ${pct(s.root, s.n)}  和弦（大小調也對）${pct(s.mm, s.n)}`);
console.log(`全部  ${files.length} 段  根音 ${pct(all.root, all.n)}  和弦 ${pct(all.mm, all.n)}　速度正確 ${tempoOk}，判成一半 ${tempoHalf}，判成兩倍 ${tempoDouble}`);
