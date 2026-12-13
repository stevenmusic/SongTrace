// 段落辨識基準測試（需要電腦）：node tests/sections.mjs [seed…]
// 合成曲的段落（Intro 4、Verse 8、Chorus 8、Verse 8、Chorus 8、Bridge 4、Chorus 8 小節）當答案，量：
//   邊界：答案的每個段落開頭，AI 有沒有在同一個小節切段（差半拍以內算同一個）；AI 多切的也算錯
//   名稱：每小節的段落名稱對不對（Intro / Verse / Pre-Chorus / Chorus / Bridge / Interlude）
// 另外 8 首有導歌（和弦和主歌一樣、旋律不同）：pre = Intro V P C V P C B C，skip = 像晴天 Intro V P C C 間奏 P C C
import { makeRealSong, REAL_SONGS, FORM_SONGS } from './synth-real.mjs';
import { analyzeSignal } from '../js/analysis/analyze.js';

const only = process.argv.slice(2).map(Number);
const list = [...REAL_SONGS, ...FORM_SONGS].filter(s => !only.length || only.includes(s.seed));
const pct = v => (v * 100).toFixed(1).padStart(5) + '%';
let H = 0, R = 0, Pn = 0, LB = 0, LN = 0;
for (const spec of list) {
  const song = makeRealSong({ seed: spec.seed, form: spec.form });
  const { doc } = analyzeSignal(song.signal, song.sr, () => {}, { melody: true });
  const tBar = k => song.beats[song.barStarts[k]];
  const pBar = k => doc.beats[doc.bars[k]];
  const ref = song.sections.map(s => tBar(s.startBar)).slice(1);
  const pred = doc.sections.map(s => pBar(s.startBar)).filter(t => t > tBar(0) + 0.5 * 60 / song.meta.bpm).slice(0);
  const tol = 0.5 * 60 / song.meta.bpm;
  const hit = ref.filter(t => pred.some(p => Math.abs(p - t) < tol)).length;
  H += hit; R += ref.length; Pn += pred.length;
  // 每小節的名稱（用小節中間的時間對應）
  let ok = 0, n = 0;
  song.sections.forEach(s => { for (let k = s.startBar; k < s.endBar; k++) {
    const t = tBar(k) + 2 * 60 / song.meta.bpm;
    const sec = doc.sections.find(x => pBar(x.startBar) <= t && (x.endBar >= doc.bars.length || pBar(x.endBar) > t));
    n++; if (sec && sec.label === s.label) ok++;
  } });
  LB += ok; LN += n;
  console.log(`${spec.name}  邊界 ${hit}/${ref.length}（AI 切了 ${pred.length} 處）  名稱 ${pct(ok / n)}   ${doc.sections.map(s => (s.label === 'Pre-Chorus' ? 'P' : s.label[0]) + (s.startBar + 1)).join(' ')}`);
}
const prec = H / Math.max(1, Pn), rec = H / Math.max(1, R);
console.log(`\n平均  邊界找到 ${pct(rec)}  切對 ${pct(prec)}  F ${pct(2 * prec * rec / Math.max(1e-9, prec + rec))}  名稱 ${pct(LB / LN)}`);
