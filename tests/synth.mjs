// 產生「已知正確答案」的合成歌曲，用來檢查演算法（不需要版權音樂）
// 用法：import { makeSong } from './synth.mjs'
export const SR = 22050;

const NAMES = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
const QIV = { '': [0, 4, 7], m: [0, 3, 7], '7': [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], sus4: [0, 5, 7] };
const QID = { '': 'maj', m: 'min', '7': '7', maj7: 'maj7', m7: 'm7', sus4: 'sus4' };

export function parseChord(s) {
  const m = /^([A-G][#b]?)(m7|maj7|m|7|sus4)?(?:\/([A-G][#b]?))?$/.exec(s);
  if (!m) throw new Error('bad chord ' + s);
  return { root: NAMES[m[1]], q: QID[m[2] || ''], iv: QIV[m[2] || ''], bass: m[3] ? NAMES[m[3]] : null };
}

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

/**
 * spec: { bpm, beatsPerBar, pickup（弱起拍數）, sections: [{ label, bars: ['C','G',...] 或每小節 'C G'（半小節）}] , seed, swing }
 * 回傳 { signal, beats（秒）, perBeat（每拍正確和弦）, barStarts（拍索引）, sections }
 */
export function makeSong(spec) {
  const { bpm = 100, beatsPerBar = 4, pickup = 0, seed = 1, transpose = 0, noise = 0.02, tempoDrift = 0, melody = 0, detune = 0, drums = 1 } = spec;
  const rand = rng(seed);
  const perBeat = [];
  const sectionsOut = [];
  for (let i = 0; i < pickup; i++) perBeat.push(null);
  const barStarts = [];
  const gainAt = [];
  for (const sec of spec.sections) {
    const startBar = barStarts.length;
    const gain = sec.label === 'Chorus' ? 1.5 : sec.label === 'Intro' || sec.label === 'Outro' ? 0.7 : 1;
    for (const bar of sec.bars) {
      barStarts.push(perBeat.length);
      const parts = bar.split(' ');
      const per = beatsPerBar / parts.length;
      for (const p of parts) for (let k = 0; k < per; k++) {
        const c = p === 'N' ? null : parseChord(p);
        perBeat.push(c && { ...c, root: (c.root + transpose) % 12, bass: c.bass == null ? null : (c.bass + transpose) % 12 });
        gainAt.push(gain);
      }
    }
    sectionsOut.push({ label: sec.label, startBar, endBar: barStarts.length });
  }
  // 拍點時間（可加入些微速度飄移）
  const beats = [];
  let t = 1.0;
  for (let i = 0; i < perBeat.length + 1; i++) {
    beats.push(t);
    const local = bpm * (1 + tempoDrift * Math.sin(i / 37));
    t += 60 / local;
  }
  const total = Math.ceil((t + 1.5) * SR);
  const x = new Float32Array(total);
  const add = (start, buf, gain) => { const s = Math.round(start * SR); for (let i = 0; i < buf.length && s + i < total; i++) x[s + i] += buf[i] * gain; };
  const tone = (freq, dur, harmonics = [1, 0.5, 0.3, 0.2, 0.1], decay = 2.5) => {
    const n = Math.round(dur * SR), out = new Float32Array(n);
    for (let h = 0; h < harmonics.length; h++) {
      const f = freq * (h + 1);
      if (f > SR / 2 - 200) break;
      const ph = rand() * 6.28;
      for (let i = 0; i < n; i++) out[i] += harmonics[h] * Math.sin(2 * Math.PI * f * i / SR + ph);
    }
    for (let i = 0; i < n; i++) out[i] *= Math.exp(-decay * i / SR) * Math.min(1, i / 80) * Math.min(1, (n - i) / 200);
    return out;
  };
  const midiF = m => 440 * Math.pow(2, (m - 69 + detune) / 12);
  const kick = (() => { const n = Math.round(0.25 * SR), o = new Float32Array(n); let ph = 0; for (let i = 0; i < n; i++) { const f = 50 + 100 * Math.exp(-i / 600); ph += 2 * Math.PI * f / SR; o[i] = Math.sin(ph) * Math.exp(-i / 2500); } return o; })();
  const noiseBurst = (dur, dec) => { const n = Math.round(dur * SR), o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = (rand() * 2 - 1) * Math.exp(-i / dec); return o; };
  const snare = noiseBurst(0.2, 1500), hat = noiseBurst(0.05, 250);

  for (let i = 0; i < perBeat.length; i++) {
    const c = perBeat[i];
    const t0 = beats[i], dur = beats[i + 1] - beats[i];
    const posInBar = ((i - pickup) % beatsPerBar + beatsPerBar) % beatsPerBar;
    // 鼓
    if (i >= pickup) {
      if (posInBar === 0 || (beatsPerBar === 4 && posInBar === 2)) add(t0, kick, 0.9 * drums);
      if (beatsPerBar === 4 && (posInBar === 1 || posInBar === 3)) add(t0, snare, 0.35 * drums);
    }
    add(t0, hat, 0.12 * drums); add(t0 + dur / 2, hat, 0.08 * drums);
    if (!c) continue;
    const g = gainAt[i - pickup] ?? 1;
    const prev = i ? perBeat[i - 1] : null;
    const changed = !prev || prev.root !== c.root || prev.q !== c.q;
    // 鋼琴：換和弦或每小節第一、三拍重新彈
    if (changed || posInBar === 0 || posInBar === 2) {
      const base = 60 + ((c.root - 0 + 12) % 12) - (c.root > 7 ? 12 : 0);
      for (const iv of c.iv) add(t0, tone(midiF(base + iv), dur * 2, [1, 0.6, 0.35, 0.2, 0.12, 0.08], 1.8), 0.12 * g);
    }
    // 旋律：八分音符，強拍多半是和弦音，弱拍可能是經過音
    if (melody) {
      const scale = [0, 2, 4, 5, 7, 9, 11].map(x => (x + (spec.melodyKey || 0)) % 12);
      for (let half = 0; half < 2; half++) {
        if (rand() < 0.25) continue;
        const pool = half === 0 && rand() < 0.75 ? c.iv.map(x => (c.root + x) % 12) : scale;
        const pc = pool[Math.floor(rand() * pool.length)];
        add(t0 + half * dur / 2, tone(midiF(72 + pc), dur * 0.5, [1, 0.4, 0.2, 0.1], 4), 0.22 * melody * g);
      }
    }
    // 貝斯：根音（或指定低音），每拍
    const bassPc = c.bass ?? c.root;
    add(t0, tone(midiF(36 + bassPc), dur * 0.95, [1, 0.5, 0.25], 3), 0.35 * g);
  }
  for (let i = 0; i < total; i++) x[i] += noise * (rand() * 2 - 1);
  let m = 0;
  for (const v of x) m = Math.max(m, Math.abs(v));
  for (let i = 0; i < total; i++) x[i] *= 0.9 / m;
  return { signal: x, sr: SR, beats: beats.slice(0, perBeat.length), perBeat, barStarts, sections: sectionsOut, beatsPerBar, pickup };
}

/** 寫成 16-bit WAV */
export function toWav(signal, sr) {
  const buf = Buffer.alloc(44 + signal.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + signal.length * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(signal.length * 2, 40);
  for (let i = 0; i < signal.length; i++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(signal[i] * 32767))), 44 + i * 2);
  return buf;
}

// 測試用的歌曲（和弦進行都是流行歌常見的寫法）
export const SONGS = [
  {
    name: 'pop-C', bpm: 96, pickup: 0, seed: 3, sections: [
      { label: 'Intro', bars: ['C', 'G', 'Am', 'F'] },
      { label: 'Verse', bars: ['C', 'G/B', 'Am', 'Em', 'F', 'C/E', 'Dm7', 'G'] },
      { label: 'Chorus', bars: ['F', 'G', 'Em', 'Am', 'Dm7', 'G', 'C', 'C7'] },
      { label: 'Verse', bars: ['C', 'G/B', 'Am', 'Em', 'F', 'C/E', 'Dm7', 'G'] },
      { label: 'Chorus', bars: ['F', 'G', 'Em', 'Am', 'Dm7', 'G', 'C', 'C7'] },
      { label: 'Outro', bars: ['F', 'G', 'C', 'C'] },
    ],
  },
  {
    name: 'ballad-Eb-pickup', bpm: 72, pickup: 1, seed: 7, tempoDrift: 0.01, sections: [
      { label: 'Intro', bars: ['Eb', 'Bb/D', 'Cm', 'Ab'] },
      { label: 'Verse', bars: ['Eb', 'Bb', 'Cm', 'Gm', 'Ab', 'Eb/G', 'Fm7', 'Bb'] },
      { label: 'Chorus', bars: ['Ab', 'Bb', 'Gm', 'Cm', 'Fm7', 'Bb', 'Eb', 'Eb'] },
      { label: 'Verse', bars: ['Eb', 'Bb', 'Cm', 'Gm', 'Ab', 'Eb/G', 'Fm7', 'Bb'] },
      { label: 'Chorus', bars: ['Ab', 'Bb', 'Gm', 'Cm', 'Fm7', 'Bb', 'Eb', 'Eb'] },
    ],
  },
  {
    name: 'minor-Am-halfbar', bpm: 120, pickup: 0, seed: 11, sections: [
      { label: 'Verse', bars: ['Am', 'F', 'C', 'G', 'Am', 'F', 'C', 'E7'] },
      { label: 'Chorus', bars: ['F G', 'Em Am', 'F G', 'Am', 'F G', 'Em Am', 'Dm E7', 'Am'] },
      { label: 'Verse', bars: ['Am', 'F', 'C', 'G', 'Am', 'F', 'C', 'E7'] },
      { label: 'Chorus', bars: ['F G', 'Em Am', 'F G', 'Am', 'F G', 'Em Am', 'Dm E7', 'Am'] },
    ],
  },
  {
    name: 'modulate-G-to-A', bpm: 104, pickup: 0, seed: 5, sections: [
      { label: 'Verse', bars: ['G', 'D/F#', 'Em', 'C', 'G', 'D', 'C', 'D'] },
      { label: 'Chorus', bars: ['C', 'D', 'Bm', 'Em', 'C', 'D', 'G', 'G'] },
      { label: 'Verse', bars: ['G', 'D/F#', 'Em', 'C', 'G', 'D', 'C', 'D'] },
      { label: 'Chorus', bars: ['C', 'D', 'Bm', 'Em', 'C', 'D', 'G', 'E7'] },
      { label: 'Chorus', bars: ['D', 'E', 'C#m', 'F#m', 'D', 'E', 'A', 'A'] },
    ],
  },
  {
    name: 'hard-D-melody', bpm: 88, pickup: 2, seed: 21, melody: 1.2, detune: 0.3, drums: 1.8, noise: 0.06, tempoDrift: 0.02, melodyKey: 2, sections: [
      { label: 'Intro', bars: ['D', 'A/C#', 'Bm', 'G'] },
      { label: 'Verse', bars: ['D', 'A', 'Bm', 'F#m', 'G', 'D/F#', 'Em7', 'A7'] },
      { label: 'Chorus', bars: ['G', 'A', 'F#m', 'Bm', 'Em7', 'A', 'D', 'D7'] },
      { label: 'Verse', bars: ['D', 'A', 'Bm', 'F#m', 'G', 'D/F#', 'Em7', 'A7'] },
      { label: 'Chorus', bars: ['G', 'A', 'F#m', 'Bm', 'Em7', 'A', 'D', 'D'] },
      { label: 'Outro', bars: ['G', 'A', 'D', 'D'] },
    ],
  },
];
