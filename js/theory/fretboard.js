// 和弦指法產生器（自己寫的演算法，不用指法資料庫）：吉他、烏克麗麗、曼陀林
// 在指板上每個把位搜尋所有按法 → 檢查手指能不能按 → 依好按程度排序
import { QUALITIES, EXTENSIONS, normExt, isNC, transposeChord } from './chord.js';
import { mod12 } from './notes.js';

export const INSTRUMENTS = {
  guitar:   { name: '吉他',     tuning: [40, 45, 50, 55, 59, 64], frets: 14, span: 4, minSound: 4, bassLowest: true,  mute: 'low' },
  ukulele:  { name: '烏克麗麗', tuning: [67, 60, 64, 69],         frets: 12, span: 4, minSound: 4, bassLowest: false, mute: 'none' },
  mandolin: { name: '曼陀林',   tuning: [55, 62, 69, 76],         frets: 12, span: 5, minSound: 4, bassLowest: false, mute: 'none' },
};

/** 和弦需要的音：required 一定要有，optional 有更好 */
function chordNeeds(c, inst) {
  const q = QUALITIES[c.q];
  const iv = q.iv.map(mod12);
  const req = new Set([0]);
  const opt = new Set();
  for (const i of iv) {
    if (i === 0) continue;
    if (i === 7 && iv.length >= (inst.tuning.length <= 4 ? 4 : 5)) opt.add(i); // 音太多時五音可省
    else if (i === 7 && iv.length === 3) req.add(i);
    else if (i === 7) opt.add(i);
    else req.add(i);
  }
  for (const x of EXTENSIONS) if (normExt(c.ext).includes(x.id)) {
    // 延伸音太多時只要求一個，其他當加分
    if ([...req].length < inst.tuning.length) req.add(x.iv); else opt.add(x.iv);
  }
  // 四弦樂器：音比弦多時，把最後加入的延伸音改成可省略
  while (req.size > inst.tuning.length) { const last = [...req].pop(); req.delete(last); opt.add(last); }
  return { req: [...req].map(i => mod12(c.root + i)), opt: [...opt].map(i => mod12(c.root + i)), all: new Set([...req, ...opt].map(i => mod12(c.root + i))) };
}

const cache = new Map();

/**
 * 回傳按法清單（好按的在前）：[{ frets: [-1|0|n…]（低音弦→高音弦，-1 = 不彈）, base, barre, fingers, score }]
 */
export function voicings(c, instName = 'guitar', limit = 6) {
  if (isNC(c)) return [];
  const inst = INSTRUMENTS[instName];
  const id = `${instName}|${c.root}|${c.q}|${c.bass ?? ''}|${normExt(c.ext).join()}`;
  if (cache.has(id)) return cache.get(id);
  const { req, opt, all } = chordNeeds(c, inst);
  const bassPc = c.bass ?? c.root;
  const n = inst.tuning.length;
  const found = new Map();

  for (let p = 0; p + inst.span - 1 <= inst.frets; p++) {
    const lo = Math.max(1, p), hi = p === 0 ? inst.span : p + inst.span - 1;
    const options = inst.tuning.map((open, s) => {
      const o = [];
      if (inst.mute === 'low' && (s < n - 3 || s === n - 1)) o.push(-1);
      if (all.has(mod12(open))) o.push(0);
      for (let f = lo; f <= hi; f++) if (all.has(mod12(open + f))) o.push(f);
      return o;
    });
    const cur = new Array(n);
    const rec = s => {
      if (s === n) { consider(cur.slice()); return; }
      for (const f of options[s]) {
        // 不彈的弦只能在低音那一側連續（吉他另外允許最高音那條弦不彈，例如 x2343x）
        if (f === -1 && s > 0 && cur[s - 1] !== -1 && s !== n - 1) continue;
        cur[s] = f;
        rec(s + 1);
      }
    };
    rec(0);
  }

  function consider(fr) {
    const sounding = fr.map((f, s) => (f < 0 ? null : inst.tuning[s] + f));
    const cnt = sounding.filter(x => x != null).length;
    if (cnt < Math.min(inst.minSound, n)) return;
    const pcs = new Set(sounding.filter(x => x != null).map(mod12));
    for (const r of req) if (!pcs.has(r)) return;
    // 吉他：最低音要是根音或指定的低音
    let low = Infinity;
    for (const x of sounding) if (x != null && x < low) low = x;
    if (inst.bassLowest && mod12(low) !== bassPc) return;
    const fretted = fr.filter(f => f > 0);
    const minF = fretted.length ? Math.min(...fretted) : 0, maxF = fretted.length ? Math.max(...fretted) : 0;
    if (maxF - minF > inst.span - 1) return;
    let fingers = fretted.length, barre = null;
    if (fingers > 4) {
      // 封閉和弦：食指壓住最低把位，從最低那條弦到最高音弦都不能是空弦或不彈
      const i0 = fr.findIndex(f => f === minF);
      if (fr.slice(i0).some(f => f < minF)) return;
      fingers = 1 + fr.filter(f => f > minF).length;
      if (fingers > 4) return;
      barre = { fret: minF, from: i0, to: n - 1 };
    }
    // 分數：低把位、空弦、彈的弦多、有選擇性的音、根音在最低音
    let score = 0;
    score -= 0.9 * minF;
    score += 0.45 * cnt;
    const opens = fr.filter(f => f === 0).length;
    if (maxF <= 3) score += 0.9 * opens;          // 第一把位的空弦和弦最好按
    else score -= 0.6 * opens;                     // 高把位混空弦不順手
    for (const o of opt) if (pcs.has(o)) score += 0.8;
    if (barre) score -= 2.2;
    if (maxF - minF >= 3) score -= 0.8;             // 撐四格很吃力
    if (fr[n - 1] === -1) score -= 2;
    score -= 0.35 * fingers;
    score -= 0.25 * (maxF - minF);
    if (!inst.bassLowest && mod12(low) === bassPc) score += 0.6;
    if (inst.bassLowest && c.bass == null && sounding[0] == null && sounding[1] == null) score -= 0.4;
    const base = maxF <= inst.span ? 1 : minF;
    const key = fr.join(',');
    if (!found.has(key)) found.set(key, { frets: fr, base, barre, fingers, score });
  }

  const list = [...found.values()].sort((a, b) => b.score - a.score);
  // 去掉只差一條弦不彈的重複按法，保留多樣性
  const out = [];
  for (const v of list) {
    if (out.some(o => o.frets.every((f, i) => f === v.frets[i] || f === -1 || v.frets[i] === -1))) continue;
    out.push(v);
    if (out.length >= limit) break;
  }
  cache.set(id, out);
  return out;
}

/** 按法難度（越小越好按） */
export function difficulty(v) {
  if (!v) return 12;
  const fretted = v.frets.filter(f => f > 0);
  const minF = fretted.length ? Math.min(...fretted) : 0;
  return Math.max(0, minF - 1) * 0.8 + (v.barre ? 3 : 0) + v.fingers * 0.4 + (fretted.length ? Math.max(...fretted) - minF : 0) * 0.3;
}

/** 曲中所有和弦（依出現順序、去掉重複），附上出現的拍數 */
export function songChords(doc) {
  const out = new Map();
  doc.chords.forEach((e, i) => {
    if (isNC(e)) return;
    const len = (i + 1 < doc.chords.length ? doc.chords[i + 1].b : doc.beats.length) - e.b;
    const k = `${e.root}|${e.q}|${e.bass ?? ''}|${normExt(e.ext).join()}`;
    const o = out.get(k);
    if (o) o.beats += len; else out.set(k, { chord: { root: e.root, q: e.q, bass: e.bass ?? null, ...(e.ext ? { ext: e.ext } : {}) }, beats: len, b: e.b });
  });
  return [...out.values()];
}

/**
 * 移調夾建議：試 0–7 格，看哪個位置的指法最好按。
 * 回傳 [{ capo, cost }]（好按的在前）
 */
export function capoSuggestions(doc, instName = 'guitar') {
  const list = songChords(doc);
  if (!list.length) return [];
  const res = [];
  for (let capo = 0; capo <= 7; capo++) {
    let cost = 0, w = 0;
    for (const { chord, beats } of list) {
      const shape = transposeChord(chord, -capo);
      const weight = Math.sqrt(beats);
      cost += weight * difficulty(voicings(shape, instName)[0]);
      w += weight;
    }
    // 移調夾越高音色越亮、也比較麻煩，稍微扣分
    res.push({ capo, cost: cost / w + capo * 0.08 });
  }
  return res.sort((a, b) => a.cost - b.cost);
}
