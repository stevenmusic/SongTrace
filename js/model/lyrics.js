// 貼上歌詞 → 每個字放到對的音符上。
// 不是從頭一字一音排下去（多一個音、少一個音，後面就全部錯位），而是整首一起找最合理的對法：
//   - 一行歌詞對一句旋律：行首的字放在「休止後的第一個音」最自然
//   - 一個字可以唱好幾個音（拖腔）：音高改變、但沒有新起音的音，不放字也沒關係
//   - 休止後的第一個音、偵測到「新的字開始」（y）的音，沒放字代價高
//   - 前奏、間奏的樂器旋律（i）不放字
// 程式不知道唱的是什麼字（沒有語音辨識），只決定每個字放在哪個音上。

/** 一個字（中日韓）或一個英文單字（連字號分開的算多個） */
export function lyricTokens(text) {
  return String(text || '').match(/[㐀-鿿豈-﫿぀-ヿ가-힯]|[A-Za-z0-9À-ɏ'’]+(?:-(?=[A-Za-z]))?/g) || [];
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
  dropToken: 3,        // 有字沒有音（旋律少抓了音）
  splitTwo: 0.8,       // 一個長音放兩個字（同音高的兩個字被當成一個音，例如 n、m、l 開頭的字）
  dropTail: 0.5,       // 歌詞比旋律長，最後多出來的字
  gap: 1,              // 前面空幾格以上算「休止後」
};

/**
 * melody：[{ s, d, p, i?, y? }]（已排序）。回傳和 melody 一樣長的陣列：每個音的字（[]、[字] 或 [字, 字]）。
 * 兩個字 = 這個音要從中間切開（見 applyLyrics）。
 */
export function alignLyrics(text, melody) {
  const lines = lyricLines(text);
  const toks = [];
  lines.forEach(l => l.forEach((t, k) => toks.push({ t, first: k === 0 })));
  const idx = [];
  melody.forEach((n, j) => { if (!n.i) idx.push(j); });
  const N = idx.length, T = toks.length;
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
  // D[t][k]：前 t 個字放進前 k 個音的最小代價。動作：音 k 放字 t／音 k 不放字／字 t 沒有音
  const W = N + 1, D = new Float64Array((T + 1) * W).fill(Infinity), B = new Uint8Array((T + 1) * W);
  D[0] = 0;
  for (let t = 0; t <= T; t++) {
    for (let k = 0; k <= N; k++) {
      const here = D[t * W + k];
      if (here === Infinity) continue;
      if (k < N) {
        // 這個音不放字：還沒開始唱或已經唱完（邊緣）比較便宜
        const c = here + (t === T ? ALIGN.skipTail : skipCost(k));
        if (c < D[t * W + k + 1]) { D[t * W + k + 1] = c; B[t * W + k + 1] = 1; }
      }
      if (t < T && k < N) {
        const c = here + placeCost(t, k);
        if (c < D[(t + 1) * W + k + 1]) { D[(t + 1) * W + k + 1] = c; B[(t + 1) * W + k + 1] = 2; }
      }
      if (t + 1 < T && k < N && melody[idx[k]].d >= 2 && !toks[t + 1].first) {
        const c = here + placeCost(t, k) + ALIGN.splitTwo;
        if (c < D[(t + 2) * W + k + 1]) { D[(t + 2) * W + k + 1] = c; B[(t + 2) * W + k + 1] = 4; }
      }
      if (t < T) {
        const c = here + (k === N ? ALIGN.dropTail : ALIGN.dropToken);
        if (c < D[(t + 1) * W + k]) { D[(t + 1) * W + k] = c; B[(t + 1) * W + k] = 3; }
      }
    }
  }
  let t = T, k = N;
  while (t > 0 || k > 0) {
    const b = B[t * W + k];
    if (b === 2) { out[idx[k - 1]] = [toks[t - 1].t]; t--; k--; }
    else if (b === 4) { out[idx[k - 1]] = [toks[t - 2].t, toks[t - 1].t]; t -= 2; k--; }
    else if (b === 1) k--;
    else t--;
  }
  return out;
}

/** 把對齊結果寫進旋律：一個音兩個字的，從中間切開（盡量切在八分音符的格線上） */
export function applyLyrics(text, melody) {
  const words = alignLyrics(text, melody);
  const out = [];
  melody.forEach((n, i) => {
    const w = words[i];
    const { l, ...rest } = n;
    if (w.length === 2) {
      let mid = n.s + Math.floor(n.d / 2);
      if (mid % 2 && mid + 1 < n.s + n.d) mid++;
      out.push({ ...rest, d: mid - n.s, l: w[0] }, { ...rest, s: mid, d: n.s + n.d - mid, l: w[1], y: 1 });
    } else out.push(w.length ? { ...rest, l: w[0] } : rest);
  });
  return out;
}
