// 用使用者傳來的診斷資料（App「⋯ → 匯出診斷資料」，不含音檔）重跑辨識，跟使用者改好的和弦比對。
// node tests/diag.mjs 檔案.json [--bars]
import fs from 'fs';
import { analyzeFeatures, unpackFeatures } from '../js/analysis/analyze.js';
import { chordText, isNC } from '../js/theory/chord.js';
import { pcOf } from '../js/theory/notes.js';

const file = process.argv[2];
if (!file) { console.log('用法：node tests/diag.mjs 診斷.json [--bars]'); process.exit(1); }
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const feat = {};
for (const [k, v] of Object.entries(data.features)) feat[k] = v && v.u16 ? new Uint16Array(Uint8Array.from(Buffer.from(v.u16, 'base64')).buffer) : v;
const t0 = Date.now();
const { doc } = analyzeFeatures(unpackFeatures(feat));
const ref = data.current;

// 時間 → 和弦（依各自的拍點）
const chordAtTime = (d, t) => {
  let i = d.beats.findIndex((x, k) => t >= x && (k + 1 >= d.beats.length || t < d.beats[k + 1]));
  if (i < 0) return null;
  let e = null; for (const c of d.chords) { if (c.b <= i) e = c; else break; }
  return e;
};
const transposeRef = ref.transpose || 0; // 使用者若移調，比對時用原調
let n = 0, root = 0, mm = 0;
const end = Math.min(ref.beats.at(-1), doc.beats.at(-1));
for (let t = Math.max(ref.beats[0], doc.beats[0]); t < end; t += 0.1) {
  const a = chordAtTime(ref, t), b = chordAtTime(doc, t);
  if (!a || isNC(a)) continue;
  n++;
  if (b && !isNC(b) && b.root === a.root) { root++; const minor = q => /^(min|m7|m7b5|dim|m6|m9|mMaj7)$/.test(q); if (minor(a.q) === minor(b.q)) mm++; }
}
const pct = x => (100 * x / (n || 1)).toFixed(1) + '%';
const key = d => d.key.tonic + (d.key.mode === 'minor' ? 'm' : '');
console.log(`${data.name}  （${Date.now() - t0}ms）`);
console.log(`BPM  使用者 ${Math.round(ref.bpm)}  ／ AI ${Math.round(doc.bpm)}　　調 使用者 ${key(ref)} ／ AI ${key(doc)}`);
console.log(`和弦（依時間比對）根音 ${pct(root)}　大小調也對 ${pct(mm)}`);
if (process.argv.includes('--bars')) {
  const line = d => {
    const out = [];
    d.bars.forEach((s, k) => {
      const e = k + 1 < d.bars.length ? d.bars[k + 1] : d.beats.length;
      const cs = d.chords.filter(c => c.b >= s && c.b < e).map(c => isNC(c) ? 'N.C.' : chordText(c, d.key));
      const first = d.chords.filter(c => c.b <= s).at(-1);
      if (!cs.length || d.chords.every(c => c.b !== s)) cs.unshift('(' + (first && !isNC(first) ? chordText(first, d.key) : '-') + ')');
      out.push(`${String(k + 1).padStart(3)} ${d.beats[s]?.toFixed(1).padStart(6)}s  ${cs.join(' ')}`);
    });
    return out;
  };
  const A = line(ref), B = line(doc);
  console.log('\n使用者' + ' '.repeat(30) + 'AI');
  for (let i = 0; i < Math.max(A.length, B.length); i++) console.log((A[i] || '').padEnd(36) + (B[i] || ''));
}
