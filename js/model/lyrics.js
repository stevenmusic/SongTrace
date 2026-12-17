// 貼上歌詞 → 每個字放到對的音符上。
// 不是從頭一字一音排下去（多一個音、少一個音，後面就全部錯位），而是整首一起找最合理的對法：
//   - 一行歌詞對一句旋律：行首的字放在「休止後的第一個音」最自然
//   - 一個字可以唱好幾個音（拖腔）：音高改變、但沒有新起音的音，不放字也沒關係
//   - 休止後的第一個音、偵測到「新的字開始」（y）的音，沒放字代價高
//   - 前奏、間奏的樂器旋律（i）不放字
// 程式不知道唱的是什麼字（沒有語音辨識），只決定每個字放在哪個音上。

/** 一個字（中日韓）或一個英文單字（連字號分開的算多個） */
export function lyricTokens(text) {
  return String(text || '').match(/[ㄅ-ㄩ]+[ˊˇˋ˙]?|[㐀-鿿豈-﫿぀-ヿ가-힯]|[A-Za-z0-9À-ɏ'’]+(?:-(?=[A-Za-z]))?/g) || [];
}

// 不是歌詞的行：段落標示（[副歌]、Chorus:）、作詞作曲、重複記號
const META = /^\s*(\[.*\]|【.*】|\(.*\)|（.*）|(verse|chorus|pre-?chorus|bridge|intro|outro|hook|主歌|副歌|導歌|橋段|間奏|前奏|尾奏|repeat)\s*\d*\s*[:：]?\s*$|.*(作詞|作曲|編曲|製作|監製|詞[:：]|曲[:：]|lyrics\s*by|music\s*by).*)$/i;

/** 歌詞文字 → 每行的字（略過空行與非歌詞的行） */
export function lyricLines(text) {
  return String(text || '').split(/\r?\n/).filter(l => !META.test(l)).map(lyricTokens).filter(t => t.length);
}

export const ALIGN = {
  skipRestStart: 3,    // 休止後第一個音沒有字
  skipSyllable: 1.5,   // 偵測到新字開頭的音沒有字
  skipLegato: 0.4,     // 只是換音高（可能是拖腔）的音沒有字
  skipTail: 0.05,      // 歌詞結束後的音（只貼了一部分歌詞時，從頭開始放）
  lineMid: 2,          // 一行的第一個字放在句子中間
  breakMid: 0.6,       // 句子開頭放了一行中間的字（歌詞一行唱成兩句，常見）
  splitTwo: 0.8,       // 一個長音放兩個字（同音高的兩個字被當成一個音，例如 n、m、l 開頭的字）
  gap: 1,              // 前面空幾格以上算「休止後」
};

/**
 * melody：[{ s, d, p, i?, y? }]（已排序）。回傳和 melody 一樣長的陣列：每個音的字（空陣列或一至多字）。
 * 多個字 = 將這個音細分到十六分音符（見 applyLyrics）。
 */
function supported(n){
  return [...new Set((n.cuts||[]).filter(t=>Number.isInteger(t)&&t>0&&t<n.d))].sort((a,b)=>a-b);
}
export function alignLyrics(text, melody, {evidenceOnly=false}={}) {
  const lines = lyricLines(text);
  const toks = [];
  lines.forEach(l => l.forEach((t, k) => toks.push({ t, first: k === 0 })));
  const idx = [];
  melody.forEach((n, j) => { if (!n.i) idx.push(j); });
  // 每一格最多容納一個字。優先保留完整詞序，不跳過中間的字。
  const limits=idx.map(j=>evidenceOnly?1+supported(melody[j]).length:melody[j].d);
  const capacity = limits.reduce((a,b)=>a+b,0);
  const N = idx.length, T = Math.min(toks.length, capacity);
  const out = melody.map(() => []);
  if (!N || !T) return out;
  // 每個音：休止後？新字開頭？
  const kind = idx.map((j, k) => {
    const n = melody[j], prev = k ? melody[idx[k - 1]] : null;
    if (!prev || n.s - (prev.s + prev.d) >= ALIGN.gap) return 'rest';
    return n.y ? 'syl' : 'legato';
  });
  const skipCost = k => kind[k] === 'rest' ? ALIGN.skipRestStart : kind[k] === 'syl' ? ALIGN.skipSyllable : ALIGN.skipLegato;
  const placeCost = (t, k) => {
    const tok = toks[t];
    if (tok.first && t > 0 && kind[k] !== 'rest') return ALIGN.lineMid;
    if (!tok.first && kind[k] === 'rest') return ALIGN.breakMid;
    return 0;
  };
  // D[t][k]：前 t 個字放進前 k 個音的最小代價。動作：音 k 可放零個或多個相鄰的字，B 記錄字數
  const W = N + 1, D = new Float64Array((T + 1) * W).fill(Infinity), B = new Uint32Array((T + 1) * W);
  D[0] = 0;
  for (let t = 0; t <= T; t++) {
    for (let k = 0; k <= N; k++) {
      const here = D[t * W + k];
      if (here === Infinity) continue;
      if (k < N) {
        // 這個音不放字：還沒開始唱或已經唱完（邊緣）比較便宜
        const c = here + (t === T ? ALIGN.skipTail : skipCost(k));
        if (c < D[t * W + k + 1]) { D[t * W + k + 1] = c; B[t * W + k + 1] = 0; }
      }
      if (t === T || k === N) continue;
      const n = melody[idx[k]];
      let cost = here + placeCost(t, k);
      for (let count = 1; count <= limits[k] && t + count <= T; count++) {
        if (count > 1) {
          // 先用自然換字點，再分長音。跨行切音及密集十六分音符較昂貴。
          cost += ALIGN.splitTwo + (count * 2 > n.d ? 1.4 : 0) +
            (toks[t + count - 1].first ? ALIGN.lineMid : 0);
          if (n.cuts?.length >= count - 1) cost -= 0.6;
        }
        const dest = (t + count) * W + k + 1;
        if (cost < D[dest]) { D[dest] = cost; B[dest] = count; }
      }
    }
  }
  let t = T, k = N;
  while (k > 0) {
    const count = B[t * W + k];
    if (count) out[idx[k - 1]] = toks.slice(t - count, t).map(x => x.t);
    t -= count;
    k--;
  }
  return out;
}

/** 優先用聲音谷底切字，其餘按時值均分，保留音高、起訖與休止。 */
export function applyLyrics(text, melody, options) {
  const words = alignLyrics(text, melody, options);
  const out = [];
  melody.forEach((n, i) => {
    const w = words[i];
    const { l, ...rest } = n;
    if (w.length <= 1) { out.push(w.length ? { ...rest, l: w[0] } : rest); return; }
    const { cuts = [], ...base } = rest;
    const edges = new Set(supported(n).slice(0,w.length-1));
    while (edges.size < w.length - 1) {
      const sorted = [0, ...[...edges].sort((a, b) => a - b), n.d];
      let best = 0, split = 0;
      for (let j = 1; j < sorted.length; j++) {
        const size = sorted[j] - sorted[j - 1];
        if (size < 2 || size <= best) continue;
        best = size;
        split = sorted[j - 1] + Math.floor(size / 2);
        if ((n.s + split) % 2 && split + 1 < sorted[j]) split++;
      }
      edges.add(split);
    }
    let start = 0;
    [...edges, n.d].sort((a, b) => a - b).forEach((end, j) => {
      const part={ ...base, s:n.s+start,d:end-start,l:w[j] };
      if(j){part.y=1;delete part.onset}
      out.push(part);
      start = end;
    });
  });
  return out;
}
