// 真人演唱旋律基準測試：MIR-1K（華語流行歌卡拉 OK，左聲道伴奏、右聲道人聲，人工標註音高；Hsu & Jang 2010）。
// 資料不放在 repo（研究用資料集）。下載 MIR-1K 的 Wavfile/*.wav 與 PitchLabel/*.pv，放在同一個資料夾的 wav/、pv/ 底下：
//   node tests/mir1k.mjs <資料夾> [最多幾段]
// 人聲與伴奏 1:1 混合（MIREX 的 0 dB）。量兩層：
//   音高追蹤（每 20 毫秒）：有唱的地方，AI 的音高在半音以內的比例（RPA）、不計八度（RCA）、有唱有抓到（VR）、沒唱卻有音（VFA）
//   寫成譜的旋律（doc.melody）：同樣四項，看最後譜上的音
import fs from 'fs';
import path from 'path';
import { analyzeSignal } from '../js/analysis/analyze.js';
import { timeToTick, notesFromTrack } from '../js/analysis/melody.js';

const [dir, maxN = '1000'] = process.argv.slice(2);
if (!dir) { console.log('用法：node tests/mir1k.mjs <資料夾（含 wav/ 與 pv/）> [最多幾段]'); process.exit(1); }

function readWav(file) {
  const b = fs.readFileSync(file);
  let p = 12, fmt = null, data = null;
  while (p < b.length - 8) {
    const id = b.toString('ascii', p, p + 4), size = b.readUInt32LE(p + 4);
    if (id === 'fmt ') fmt = { ch: b.readUInt16LE(p + 10), sr: b.readUInt32LE(p + 12) };
    if (id === 'data') data = b.subarray(p + 8, p + 8 + size);
    p += 8 + size + (size & 1);
  }
  const n = data.length / 2 / fmt.ch, out = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let c = 0; c < fmt.ch; c++) s += data.readInt16LE((i * fmt.ch + c) * 2); out[i] = s / fmt.ch / 32768; }
  return { signal: out, sr: fmt.sr };
}

const names = fs.readdirSync(path.join(dir, 'wav')).filter(f => f.endsWith('.wav')).map(f => f.slice(0, -4)).sort().slice(0, +maxN);
const mk = () => ({ v: 0, rpa: 0, rca: 0, vr: 0, u: 0, fa: 0, oct: 0, fifth: 0, semi: 0, other: 0 });
const tot = { track: mk(), notes: mk(), oracle: mk() };
const add = (acc, ref, est) => {
  if (ref > 0) {
    acc.v++;
    if (est > 0) {
      acc.vr++;
      const d = est - ref, ad = Math.abs(d);
      if (ad <= 0.5) acc.rpa++;
      if (Math.abs(((ad + 6) % 12) - 6) <= 0.5) acc.rca++;
      // 錯誤分類：差八度、差五度（或八度＋五度）、差一兩個半音、其他（多半抓到伴奏）
      if (ad > 0.5) {
        const m = ((Math.round(d) % 12) + 12) % 12;
        if (m === 0) acc.oct++; else if (m === 7 || m === 5) acc.fifth++; else if (ad < 2.5) acc.semi++; else acc.other++;
      }
    }
  } else { acc.u++; if (est > 0) acc.fa++; }
};
let done = 0, agreeN = 0, agree = 0, agreeOct = 0;
for (const name of names) {
  const { signal, sr } = readWav(path.join(dir, 'wav', name + '.wav'));
  if (signal.length < sr * 4) continue;
  const ref = fs.readFileSync(path.join(dir, 'pv', name + '.pv'), 'utf8').trim().split(/\s+/).map(Number);
  const { doc, track } = analyzeSignal(signal, sr, () => {}, { melody: true, keepTrack: true });
  const fps = track.rate;
  const at = mel => t => { const k = timeToTick(doc.beats, t); const n = mel.find(x => k >= x.s && k < x.s + x.d); return n ? n.p : 0; };
  const melAt = at(doc.melody);
  // 對照組：把「正確答案的音高」用同一套方法寫成譜（同樣的拍點），看寫成譜本身會損失多少
  const nf = track.pitch.length, refPitch = new Float32Array(nf), refStr = new Float32Array(nf);
  for (let f = 0; f < nf; f++) { const i = Math.round(f / fps / 0.02) - 1; const r = ref[i] || 0; refPitch[f] = r; refStr[f] = r ? 1 : 0; }
  const oracleAt = at(notesFromTrack({ pitch: refPitch, strength: refStr }, fps, doc.beats, 0));
  ref.forEach((r, i) => {
    const t = 0.02 + 0.02 * i;
    const f = Math.round(t * fps);
    add(tot.track, r, f < track.pitch.length ? track.pitch[f] : 0);
    const m = melAt(t);
    add(tot.notes, r, m ? m + (track.tuning || 0) : 0); // 譜上的音是依全曲調音偏差取整的，比較時加回去
    const o = oracleAt(t);
    add(tot.oracle, r, o);
    if (o) { agreeN++; if (m && m === Math.round(o - (track.tuning || 0))) agree++; else if (m && Math.abs(m - Math.round(o - (track.tuning || 0))) % 12 === 0) agreeOct++; }
  });
  done++;
}
const pct = (a, b) => (b ? (100 * a / b).toFixed(1) : '-').padStart(5) + '%';
console.log(`MIR-1K ${done} 段　譜和「用正確答案寫的譜」一樣：${pct(agree, agreeN)}（只差八度 ${pct(agreeOct, agreeN)}）`);
for (const [k, a] of Object.entries(tot)) {
  console.log(`${{ track: '音高追蹤', notes: '寫成譜  ', oracle: '答案寫成譜' }[k]}  整體 ${pct(a.rpa + a.u - a.fa, a.v + a.u)}  音高 RPA ${pct(a.rpa, a.v)}  不計八度 ${pct(a.rca, a.v)}  有唱有抓到 ${pct(a.vr, a.v)}  沒唱卻有音 ${pct(a.fa, a.u)}` +
    `   錯誤（佔有唱的格子）：八度 ${pct(a.oct, a.v)} 五度 ${pct(a.fifth, a.v)} 差一兩個半音 ${pct(a.semi, a.v)} 其他 ${pct(a.other, a.v)}`);
}
