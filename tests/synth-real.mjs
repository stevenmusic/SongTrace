// 「比較像真的歌」的合成測試曲：隨機調性、速度、和弦進行；多種樂器、殘響、人聲滑音與顫音
// 用來衡量演算法改進（不用版權音樂）。同樣的 seed 每次產生一樣的歌。
// 用法：import { makeRealSong, REAL_SONGS } from './synth-real.mjs'
export const SR = 22050;

const MAJ = [0, 2, 4, 5, 7, 9, 11], MIN = [0, 2, 3, 5, 7, 8, 10];
const QIV = { maj: [0, 4, 7], min: [0, 3, 7], '7': [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], sus4: [0, 5, 7], add9: [0, 4, 7, 2] };

// 常見進行（級數, 種類）；大調與小調
const PROG_MAJ = [
  [[1, 'maj'], [5, 'maj'], [6, 'min'], [4, 'maj']],
  [[1, 'maj'], [6, 'min'], [4, 'maj'], [5, 'maj']],
  [[4, 'maj'], [5, 'maj'], [3, 'min'], [6, 'min']],
  [[1, 'maj7'], [6, 'm7'], [2, 'm7'], [5, '7']],
  [[6, 'min'], [4, 'maj'], [1, 'maj'], [5, 'maj']],
  [[1, 'maj'], [3, 'min'], [4, 'maj'], [5, 'sus4']],
  [[2, 'm7'], [5, '7'], [1, 'maj7'], [1, 'add9']],
  [[4, 'maj7'], [3, 'm7'], [2, 'm7'], [1, 'maj']],
];
const PROG_MIN = [
  [[1, 'min'], [6, 'maj'], [3, 'maj'], [7, 'maj']],
  [[1, 'min'], [4, 'min'], [5, '7'], [1, 'min']],
  [[6, 'maj'], [7, 'maj'], [1, 'min'], [1, 'min']],
  [[1, 'm7'], [4, 'm7'], [7, 'maj'], [3, 'maj7']],
];

function rng(seed) {
  // 先把 seed 打散（相鄰的 seed 也會得到完全不同的歌）
  let s = Math.imul(seed ^ 0x9e3779b9, 2654435761) >>> 0;
  const next = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  for (let i = 0; i < 8; i++) next();
  return next;
}
const pick = (r, a) => a[Math.floor(r() * a.length)];

/** 依 seed 產生歌曲結構與和弦（每拍） */
// form：'basic'（預設）Intro V C V C B C；'pre' 有導歌：Intro V P C V P C B C；
//       'skip' 像晴天：Intro V P C C 間奏 P C C（第二次跳過主歌直接回導歌）。導歌的和弦和主歌一樣，只有旋律不同
const FORMS = {
  pre: [['Intro', 'v', 1], ['Verse', 'v', 2], ['Pre-Chorus', 'v', 1], ['Chorus', 'c', 2], ['Verse', 'v', 2], ['Pre-Chorus', 'v', 1], ['Chorus', 'c', 2], ['Bridge', 'b', 1], ['Chorus', 'c', 2]],
  skip: [['Intro', 'v', 1], ['Verse', 'v', 2], ['Pre-Chorus', 'v', 2], ['Chorus', 'c', 2], ['Chorus', 'c', 2], ['Interlude', 'b', 1], ['Pre-Chorus', 'v', 2], ['Chorus', 'c', 2], ['Chorus', 'c', 2]],
};
function compose(seed, form = 'basic') {
  const r = rng(seed);
  const minor = r() < 0.3;
  const tonic = Math.floor(r() * 12);
  const scale = minor ? MIN : MAJ;
  const bpm = 72 + Math.round(r() * 58);
  const progs = minor ? PROG_MIN : PROG_MAJ;
  const verse = pick(r, progs), chorus = pick(r, progs), bridge = pick(r, progs);
  const pickup = r() < 0.3 ? 1 + Math.floor(r() * 2) : 0;
  const halfBars = r() < 0.4;
  const toChord = ([deg, q], invert) => {
    const root = (tonic + scale[deg - 1]) % 12;
    const iv = QIV[q];
    let bass = null;
    if (invert) bass = (root + (q === 'min' || q === 'm7' ? 3 : 4)) % 12; // 第一轉位（低音是三音）
    return { root, q, iv, bass };
  };
  const plan = FORMS[form] ? FORMS[form].map(([l, p, n]) => [l, { v: verse, c: chorus, b: bridge }[p], n])
    : [['Intro', verse, 1], ['Verse', verse, 2], ['Chorus', chorus, 2], ['Verse', verse, 2], ['Chorus', chorus, 2], ['Bridge', bridge, 1], ['Chorus', chorus, 2]];
  const sections = [];
  for (const [label, prog, reps] of plan) {
    const bars = [];
    for (let k = 0; k < reps; k++) {
      prog.forEach((d, i) => {
        // 偶爾半小節換和弦、偶爾用轉位
        if (halfBars && label === 'Chorus' && i % 2 === 1) {
          const next = prog[(i + 1) % prog.length];
          bars.push([toChord(d, false), toChord(next, r() < 0.3)]);
        } else bars.push([toChord(d, label !== 'Intro' && i === 1 && r() < 0.35)]);
      });
    }
    sections.push({ label, bars });
  }
  return { r, minor, tonic, scale, bpm, pickup, sections, swing: r() < 0.25 ? 0.12 : 0 };
}

/**
 * 產生歌曲。回傳格式和 synth.mjs 的 makeSong 相同：
 * { signal, sr, beats, perBeat, barStarts, sections, beatsPerBar, pickup, notes, meta }
 */
export function makeRealSong({ seed = 1, vocal = 1, drums = 1, reverb = 0.25, noise = 0.01, bpm = null, form = 'basic' } = {}) {
  const S = compose(seed, form);
  if (bpm) S.bpm = bpm; // 指定速度（測慢歌：速度不能被判成兩倍）
  const r = S.r;
  const bpb = 4;
  const perBeat = [], barStarts = [], sectionsOut = [];
  for (let i = 0; i < S.pickup; i++) perBeat.push(null);
  for (const sec of S.sections) {
    const startBar = barStarts.length;
    let off = 0;
    for (const bar of sec.bars) {
      barStarts.push(perBeat.length);
      const per = bpb / bar.length;
      for (const c of bar) for (let k = 0; k < per; k++) perBeat.push({ ...c, label: sec.label, off: off++ });
    }
    sectionsOut.push({ label: sec.label, startBar, endBar: barStarts.length });
  }
  const beats = [];
  let t = 1.2;
  const drift = 0.015 * r();
  for (let i = 0; i <= perBeat.length; i++) { beats.push(t); t += 60 / (S.bpm * (1 + drift * Math.sin(i / 23))); }
  const total = Math.ceil((t + 2) * SR);
  const x = new Float32Array(total);
  const add = (start, buf, gain) => { const s = Math.round(start * SR); for (let i = 0; i < buf.length && s + i < total; i++) if (s + i >= 0) x[s + i] += buf[i] * gain; };
  const hz = m => 440 * Math.pow(2, (m - 69) / 12);
  const beatAt = b => { const i = Math.min(Math.floor(b), beats.length - 2); return beats[i] + (b - i) * (beats[i + 1] - beats[i]); };
  const swingT = (b, sub) => beatAt(b + (sub === 1 ? 0.5 + S.swing : sub * 0.5)); // 八分音符的位置（可搖擺）

  // ---- 樂器 ----
  const piano = (f, dur) => {
    const n = Math.round(dur * SR), o = new Float32Array(n);
    const H = [1, 0.55, 0.32, 0.22, 0.14, 0.09, 0.06];
    for (let h = 0; h < H.length; h++) {
      const fh = f * (h + 1) * (1 + 0.0004 * h * h); // 些微不和諧泛音
      if (fh > SR / 2 - 300) break;
      const ph = r() * 6.28, dec = 2 + h * 0.7;
      for (let i = 0; i < n; i++) o[i] += H[h] * Math.sin(2 * Math.PI * fh * i / SR + ph) * Math.exp(-dec * i / SR);
    }
    for (let i = 0; i < n; i++) o[i] *= Math.min(1, i / 40) * Math.min(1, (n - i) / 300);
    return o;
  };
  const pluck = (f, dur) => { // Karplus-Strong 撥弦（吉他）
    const n = Math.round(dur * SR), o = new Float32Array(n);
    const L = Math.max(2, Math.round(SR / f));
    const buf = new Float32Array(L);
    for (let i = 0; i < L; i++) buf[i] = r() * 2 - 1;
    let p = 0;
    for (let i = 0; i < n; i++) {
      const a = buf[p], b = buf[(p + 1) % L];
      o[i] = a;
      buf[p] = 0.996 * 0.5 * (a + b);
      p = (p + 1) % L;
    }
    for (let i = 0; i < n; i++) o[i] *= Math.min(1, (n - i) / 400);
    return o;
  };
  const pad = (f, dur) => { // 弦樂鋪底：數個稍微走音的鋸齒波
    const n = Math.round(dur * SR), o = new Float32Array(n);
    for (const det of [-0.08, 0, 0.07]) {
      const fd = f * Math.pow(2, det / 12);
      for (let h = 1; h <= 6; h++) {
        if (fd * h > SR / 2 - 300) break;
        const ph = r() * 6.28;
        for (let i = 0; i < n; i++) o[i] += Math.sin(2 * Math.PI * fd * h * i / SR + ph) / (h * 1.6);
      }
    }
    const att = 0.25 * SR;
    for (let i = 0; i < n; i++) o[i] *= Math.min(1, i / att) * Math.min(1, (n - i) / (0.2 * SR)) / 3;
    return o;
  };
  const bassTone = (f, dur) => {
    const n = Math.round(dur * SR), o = new Float32Array(n);
    for (let h = 1; h <= 4; h++) { const ph = r() * 6.28; for (let i = 0; i < n; i++) o[i] += Math.sin(2 * Math.PI * f * h * i / SR + ph) / (h * h); }
    for (let i = 0; i < n; i++) o[i] *= Math.exp(-1.5 * i / SR) * Math.min(1, i / 60) * Math.min(1, (n - i) / 300);
    return o;
  };
  const noiseHit = (dur, dec, hp) => { const n = Math.round(dur * SR), o = new Float32Array(n); let prev = 0; for (let i = 0; i < n; i++) { const w = r() * 2 - 1; o[i] = (hp ? w - prev : w) * Math.exp(-i / dec); prev = w; } return o; };
  const kick = (() => { const n = Math.round(0.3 * SR), o = new Float32Array(n); let ph = 0; for (let i = 0; i < n; i++) { ph += 2 * Math.PI * (48 + 110 * Math.exp(-i / 500)) / SR; o[i] = Math.sin(ph) * Math.exp(-i / 3000); } return o; })();
  const snare = noiseHit(0.22, 1800, false), hat = noiseHit(0.06, 300, true);

  // 每首歌選一種伴奏組合
  const style = Math.floor(r() * 3); // 0 鋼琴分解、1 吉他刷弦＋鋪底、2 鋼琴柱式＋鋪底
  const voicing = c => { // 和弦音排在 C4 附近
    const base = 55 + ((c.root - 55) % 12 + 12) % 12;
    return c.iv.map(i => base + i).map(m => (m > 72 ? m - 12 : m));
  };

  for (let i = S.pickup; i < perBeat.length; i++) {
    const c = perBeat[i];
    const pos = (i - S.pickup) % bpb;
    const t0 = beats[i], ibi = beats[i + 1] - beats[i];
    const g = c.label === 'Chorus' ? 1.25 : c.label === 'Intro' ? 0.75 : 1;
    const changed = i === S.pickup || perBeat[i - 1].root !== c.root || perBeat[i - 1].q !== c.q || perBeat[i - 1].bass !== c.bass;
    // 鼓
    if (drums && c.label !== 'Intro') {
      if (pos === 0 || pos === 2 || (pos === 3 && r() < 0.3)) add(t0, kick, 0.8 * drums);
      if (pos === 1 || pos === 3) add(t0, snare, 0.3 * drums);
      add(t0, hat, 0.1 * drums); add(swingT(i, 1), hat, 0.07 * drums);
    }
    // 貝斯
    const bassPc = c.bass ?? c.root;
    const bm = 36 + ((bassPc - 36) % 12 + 12) % 12;
    if (pos === 0 || changed) add(t0, bassTone(hz(bm), ibi * 1.9), 0.42 * g);
    else if (pos === 2) add(t0, bassTone(hz(r() < 0.5 ? bm : bm + 7), ibi * 1.9), 0.36 * g);
    const vs = voicing(c);
    if (style === 0) { // 鋼琴分解和弦（八分音符）
      for (let s = 0; s < 2; s++) add(swingT(i, s), piano(hz(vs[(pos * 2 + s) % vs.length] + (s ? 12 : 0)), ibi * 1.5), 0.13 * g);
    } else if (style === 1) { // 吉他刷弦
      for (let s = 0; s < 2; s++) {
        if (s && r() < 0.3) continue;
        const strum = [...vs, vs[0] + 12, vs[1] + 12].sort((a, b) => a - b);
        strum.forEach((m, k) => add(swingT(i, s) + (s ? strum.length - k : k) * 0.008, pluck(hz(m), ibi * 1.2), 0.07 * g * (s ? 0.7 : 1)));
      }
      if (changed || pos === 0) vs.forEach(m => add(t0, pad(hz(m), ibi * bpb), 0.05 * g));
    } else { // 鋼琴柱式＋鋪底
      if (pos === 0 || pos === 2 || changed) vs.forEach(m => add(t0, piano(hz(m), ibi * 2), 0.1 * g));
      if (changed || pos === 0) vs.forEach(m => add(t0, pad(hz(m + 12), ibi * bpb), 0.035 * g));
    }
  }

  // ---- 人聲旋律 ----
  const notes = [];
  let vocals = null;
  if (vocal) {
    const scaleNotes = [];
    for (let m = 52; m <= 79; m++) if (S.scale.includes(((m - S.tonic) % 12 + 12) % 12)) scaleNotes.push(m);
    const register = r() < 0.5 ? 0 : 5; // 男聲或女聲音域
    let idx = scaleNotes.findIndex(m => m >= 62 + register);
    const line = [];
    // 同一種段落再出現時唱同一段旋律（真實的歌：第二段主歌、每次副歌旋律一樣，只換歌詞）
    const memo = new Map();
    for (let i = S.pickup; i < perBeat.length; i++) {
      const c = perBeat[i];
      if (c.label === 'Intro' || c.label === 'Interlude') continue; // 前奏、間奏沒人唱
      const key = c.label + ':' + c.off, seen = memo.get(key);
      const last = line[line.length - 1];
      if (seen) {
        if (seen.extend && last && last.s + last.d === i * 4) last.d += 4;
        for (const n of seen.notes || []) { line.push({ s: i * 4 + n.o, d: n.d, p: n.p }); idx = scaleNotes.indexOf(n.p); }
        continue;
      }
      const pos = (i - S.pickup) % bpb;
      if (pos === 3 && r() < 0.35) { memo.set(key, {}); continue; } // 句尾換氣
      if (r() < 0.08) { memo.set(key, {}); continue; }
      if (last && last.s + last.d === i * 4 && r() < 0.22) { last.d += 4; memo.set(key, { extend: 1 }); continue; }
      const rhythm = pick(r, [[4], [2, 2], [2, 2], [3, 1], [1, 1, 2], [2, 1, 1]]);
      let s = i * 4;
      const mine = [];
      for (const d of rhythm) {
        idx = Math.max(2, Math.min(scaleNotes.length - 3, idx + pick(r, [-2, -1, -1, 0, 0, 1, 1, 2, 3, -3])));
        if (s === i * 4) {
          const tones = c.iv.map(q => (c.root + q) % 12);
          for (const k of [0, -1, 1, -2, 2]) if (scaleNotes[idx + k] != null && tones.includes(scaleNotes[idx + k] % 12)) { idx += k; break; }
        }
        line.push({ s, d, p: scaleNotes[idx] });
        mine.push({ o: s - i * 4, d, p: scaleNotes[idx] });
        s += d;
      }
      memo.set(key, { notes: mine });
    }
    // 人聲合成：滑音、顫音、母音（每個音的泛音比例不同）、氣音
    const voice = vocals = new Float32Array(total);
    let prevF = null;
    for (const n of line) {
      const t0 = beatAt(n.s / 4), t1 = beatAt((n.s + n.d) / 4);
      notes.push({ ...n, t0, t1 });
      const f = hz(n.p);
      const len = Math.round((t1 - t0) * SR * 0.97);
      const glide = prevF && Math.abs(Math.log2(prevF / f)) < 0.6 ? Math.round(0.05 * SR) : 0;
      const vowel = [1, 0.5 + r() * 0.6, 0.2 + r() * 0.6, 0.15 + r() * 0.4, r() * 0.3, r() * 0.25, r() * 0.15, 0.08];
      const vib = 5 + r() * 1.5, depth = 0.15 + r() * 0.25;
      const ph = new Float64Array(vowel.length);
      const st = Math.round(t0 * SR);
      for (let i = 0; i < len && st + i < total; i++) {
        const tt = i / SR;
        let ff = f * Math.pow(2, Math.min(1, Math.max(0, (tt - 0.15) / 0.25)) * depth * Math.sin(2 * Math.PI * vib * tt) / 12);
        if (i < glide) ff = prevF + (ff - prevF) * (i / glide);
        let v = 0;
        for (let h = 0; h < vowel.length; h++) {
          if (ff * (h + 1) > SR / 2 - 300) break;
          ph[h] += 2 * Math.PI * ff * (h + 1) / SR;
          v += vowel[h] * Math.sin(ph[h]);
        }
        const env = Math.min(1, i / (0.025 * SR)) * Math.min(1, (len - i) / (0.06 * SR));
        voice[st + i] += v * env * (0.9 + 0.1 * Math.sin(tt * 3));
        if (i < 0.03 * SR) voice[st + i] += (r() * 2 - 1) * 0.15 * (1 - i / (0.03 * SR)); // 子音
      }
      prevF = f;
    }
    for (let i = 0; i < total; i++) x[i] += voice[i] * 0.33 * vocal;
  }

  // ---- 殘響（Schroeder）----
  if (reverb) {
    const wet = new Float32Array(total);
    for (const [d, gfb] of [[1557, 0.8], [1617, 0.79], [1491, 0.81], [1422, 0.8]]) {
      const buf = new Float32Array(d); let p = 0;
      for (let i = 0; i < total; i++) { const y = buf[p]; buf[p] = x[i] + y * gfb; wet[i] += y / 4; p = (p + 1) % d; }
    }
    for (const [d, ga] of [[225, 0.5], [556, 0.5]]) {
      const buf = new Float32Array(d); let p = 0;
      for (let i = 0; i < total; i++) { const bv = buf[p]; const y = -wet[i] * ga + bv; buf[p] = wet[i] + bv * ga; wet[i] = y; p = (p + 1) % d; }
    }
    for (let i = 0; i < total; i++) x[i] += wet[i] * reverb;
  }
  for (let i = 0; i < total; i++) x[i] += noise * (r() * 2 - 1);
  let m = 0;
  for (const v of x) m = Math.max(m, Math.abs(v));
  for (let i = 0; i < total; i++) x[i] *= 0.9 / m;
  if (vocals) for (let i = 0; i < total; i++) vocals[i] *= 0.33 * vocal * 0.9 / m;
  return {
    vocals, signal: x, sr: SR, beats: beats.slice(0, perBeat.length),
    perBeat: perBeat.map(c => c && { root: c.root, q: c.q, iv: c.iv, bass: c.bass }),
    barStarts, sections: sectionsOut, beatsPerBar: bpb, pickup: S.pickup, notes,
    meta: { bpm: S.bpm, key: S.tonic + (S.minor ? 'm' : ''), style: ['分解', '吉他', '柱式'][style] },
  };
}

export const REAL_SONGS = [101, 102, 103, 104, 105, 106, 107, 108].map(seed => ({ name: 'real-' + seed, seed }));
// 有導歌的結構（段落測試用）
export const FORM_SONGS = [201, 202, 203, 204].map(seed => ({ name: 'pre-' + seed, seed, form: 'pre' }))
  .concat([205, 206, 207, 208].map(seed => ({ name: 'skip-' + seed, seed, form: 'skip' })));
