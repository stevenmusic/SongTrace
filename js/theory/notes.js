// 音名、調性與拼寫（依五度圈）
export const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
const LETTER_FIFTHS = [0, 2, 4, -1, 1, 3, 5]; // C D E F G A B 在五度圈上的位置

export const mod12 = n => ((n % 12) + 12) % 12;

/** 'Eb' → { letter: 2, alter: -1 } */
export function parseName(name) {
  const m = /^([A-G])([#b]*)$/.exec(name);
  if (!m) throw new Error('音名錯誤：' + name);
  const alter = [...m[2]].reduce((a, c) => a + (c === '#' ? 1 : -1), 0);
  return { letter: LETTERS.indexOf(m[1]), alter };
}
export const pcOf = name => { const { letter, alter } = parseName(name); return mod12(LETTER_PC[letter] + alter); };
export function makeName(letter, alter) {
  letter = ((letter % 7) + 7) % 7;
  return LETTERS[letter] + (alter > 0 ? '#'.repeat(alter) : 'b'.repeat(-alter));
}
export function fifthsOfName(name) { const { letter, alter } = parseName(name); return LETTER_FIFTHS[letter] + 7 * alter; }

// 各音高預設的調名（升降記號最少的寫法）
const MAJOR_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];

/** 調：{ tonic: 'Eb', mode: 'major' | 'minor' } */
export function defaultKey(tonicPc, mode) {
  return { tonic: (mode === 'minor' ? MINOR_NAMES : MAJOR_NAMES)[mod12(tonicPc)], mode };
}

/** 同一音高可用的調名（給使用者選等音調，如 F# / Gb） */
export function keyChoices(tonicPc, mode) {
  const out = [];
  for (let letter = 0; letter < 7; letter++) {
    for (const alter of [-1, 0, 1]) {
      if (mod12(LETTER_PC[letter] + alter) !== mod12(tonicPc)) continue;
      const name = makeName(letter, alter);
      const f = fifthsOfName(name) - (mode === 'minor' ? 3 : 0);
      if (Math.abs(f) <= 7) out.push({ tonic: name, mode });
    }
  }
  return out;
}

export const keyTonicPc = key => pcOf(key.tonic);
/** 調號的升降數（正=升，負=降） */
export const keyFifths = key => fifthsOfName(key.tonic) - (key.mode === 'minor' ? 3 : 0);

export function keyLabel(key) {
  return key.mode === 'minor' ? `${key.tonic}m` : key.tonic;
}
export function keyLabelZh(key) {
  return `${key.tonic} ${key.mode === 'minor' ? '小調' : '大調'}`;
}

const SCALE = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
// 調外音的級數寫法：[級數, 升降]
const CHROMATIC = {
  major: { 1: [2, -1], 3: [3, -1], 6: [4, 1], 8: [6, -1], 10: [7, -1] },
  minor: { 1: [2, -1], 4: [3, 1], 6: [4, 1], 9: [6, 1], 11: [7, 1] },
};

/** 音高在調中的級數：{ degree: 1-7, alter: -1/0/1 } */
export function degreeOf(pc, key) {
  const i = mod12(pc - keyTonicPc(key));
  const scale = SCALE[key.mode];
  const d = scale.indexOf(i);
  if (d >= 0) return { degree: d + 1, alter: 0 };
  const [degree, alter] = CHROMATIC[key.mode][i];
  return { degree, alter };
}

/** 依調拼寫音名（降 E 大調的 8 → Ab，而不是 G#） */
export function spellPc(pc, key) {
  const { letter: tl } = parseName(key.tonic);
  const { degree } = degreeOf(pc, key);
  const letter = (tl + degree - 1) % 7;
  let alter = mod12(pc - LETTER_PC[letter]);
  if (alter > 6) alter -= 12;
  if (Math.abs(alter) <= 1 || (Math.abs(alter) === 2 && Math.abs(keyFifths(key)) >= 6)) return makeName(letter, alter);
  return simpleName(pc, keyFifths(key) < 0);
}

/** 以和弦根音為基準拼寫和弦內音（例：C/E 的 E 是三度） */
export function spellInterval(rootName, semis) {
  const { letter } = parseName(rootName);
  const STEPS = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];
  const l = (letter + STEPS[mod12(semis)]) % 7;
  const pc = mod12(pcOf(rootName) + semis);
  let alter = mod12(pc - LETTER_PC[l]);
  if (alter > 6) alter -= 12;
  return Math.abs(alter) <= 1 ? makeName(l, alter) : null;
}

export function simpleName(pc, flats) {
  return (flats ? ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
    : ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'])[mod12(pc)];
}

/** 轉調後的調名：保持大小調，用升降記號最少的寫法 */
export function transposeKey(key, semis) {
  return defaultKey(keyTonicPc(key) + semis, key.mode);
}

/** 關係大調 */
export function relativeMajor(key) {
  if (key.mode !== 'minor') return key;
  return { tonic: spellInterval(key.tonic, 3) || defaultKey(keyTonicPc(key) + 3, 'major').tonic, mode: 'major' };
}
