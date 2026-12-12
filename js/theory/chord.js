// 和弦：{ root: 0-11, q: 品質代號, bass: 0-11 | null }；root 為 null 表示 N.C.（無和弦）
import { mod12, spellPc, spellInterval, degreeOf, relativeMajor } from './notes.js';

// sym：英文和弦後綴；roman：級數後綴；minor：級數用小寫；kind：MusicXML 的 kind
export const QUALITIES = {
  maj:   { iv: [0, 4, 7],        sym: '',      roman: '',     minor: false, kind: 'major',              name: '大三' },
  min:   { iv: [0, 3, 7],        sym: 'm',     roman: '',     minor: true,  kind: 'minor',              name: '小三' },
  '7':   { iv: [0, 4, 7, 10],    sym: '7',     roman: '7',    minor: false, kind: 'dominant',           name: '屬七' },
  maj7:  { iv: [0, 4, 7, 11],    sym: 'maj7',  roman: 'maj7', minor: false, kind: 'major-seventh',      name: '大七' },
  m7:    { iv: [0, 3, 7, 10],    sym: 'm7',    roman: '7',    minor: true,  kind: 'minor-seventh',      name: '小七' },
  sus4:  { iv: [0, 5, 7],        sym: 'sus4',  roman: 'sus4', minor: false, kind: 'suspended-fourth',   name: '掛四' },
  sus2:  { iv: [0, 2, 7],        sym: 'sus2',  roman: 'sus2', minor: false, kind: 'suspended-second',   name: '掛二' },
  '7sus4': { iv: [0, 5, 7, 10],  sym: '7sus4', roman: '7sus4', minor: false, kind: 'suspended-fourth', degrees: [[7, -1]], name: '七掛四' },
  add9:  { iv: [0, 4, 7, 2],     sym: 'add9',  roman: 'add9', minor: false, kind: 'major', degrees: [[9, 0]], name: '加九' },
  '6':   { iv: [0, 4, 7, 9],     sym: '6',     roman: '6',    minor: false, kind: 'major-sixth',        name: '大六' },
  m6:    { iv: [0, 3, 7, 9],     sym: 'm6',    roman: '6',    minor: true,  kind: 'minor-sixth',        name: '小六' },
  '9':   { iv: [0, 4, 7, 10, 2], sym: '9',     roman: '9',    minor: false, kind: 'dominant-ninth',     name: '屬九' },
  m9:    { iv: [0, 3, 7, 10, 2], sym: 'm9',    roman: '9',    minor: true,  kind: 'minor-ninth',        name: '小九' },
  maj9:  { iv: [0, 4, 7, 11, 2], sym: 'maj9',  roman: 'maj9', minor: false, kind: 'major-ninth',        name: '大九' },
  dim:   { iv: [0, 3, 6],        sym: 'dim',   roman: '°',    minor: true,  kind: 'diminished',         name: '減三' },
  dim7:  { iv: [0, 3, 6, 9],     sym: 'dim7',  roman: '°7',   minor: true,  kind: 'diminished-seventh', name: '減七' },
  m7b5:  { iv: [0, 3, 6, 10],    sym: 'm7b5',  roman: 'ø7',   minor: true,  kind: 'half-diminished',    name: '半減七' },
  aug:   { iv: [0, 4, 8],        sym: 'aug',   roman: '+',    minor: false, kind: 'augmented',          name: '增三' },
};
export const QUALITY_ORDER = ['maj', 'min', '7', 'maj7', 'm7', 'sus4', 'sus2', '7sus4', 'add9', '6', 'm6', '9', 'm9', 'maj9', 'dim', 'dim7', 'm7b5', 'aug'];

export const NC = Object.freeze({ root: null, q: null, bass: null });
export const isNC = c => !c || c.root == null;
export const sameChord = (a, b) => (isNC(a) && isNC(b)) || (!isNC(a) && !isNC(b) && a.root === b.root && a.q === b.q && (a.bass ?? null) === (b.bass ?? null));

/** 只比較根音與大小三和弦（MIREX majmin 的標準） */
export function majmin(c) {
  if (isNC(c)) return 'N';
  const iv = QUALITIES[c.q].iv;
  const third = iv.includes(3) ? 'min' : iv.includes(4) ? 'maj' : 'other';
  return `${c.root}:${third}`;
}

export function chordTones(c) {
  if (isNC(c)) return [];
  return QUALITIES[c.q].iv.map(i => mod12(c.root + i));
}

/** 英文和弦：{ root: 'Eb', sym: 'maj7', bass: 'G' } */
export function chordParts(c, key) {
  if (isNC(c)) return { nc: true, text: 'N.C.' };
  const root = spellPc(c.root, key);
  const q = QUALITIES[c.q];
  let bass = null;
  if (c.bass != null && c.bass !== c.root) bass = spellInterval(root, mod12(c.bass - c.root)) || spellPc(c.bass, key);
  return { root, sym: q.sym, bass, text: root + q.sym + (bass ? '/' + bass : '') };
}

const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
const acc = a => (a < 0 ? 'b'.repeat(-a) : '#'.repeat(a));

/** 級數用的參考調：vi 系統下小調改用關係大調 */
export function romanKey(key, minorSystem) {
  return key.mode === 'minor' && minorSystem === 'vi' ? relativeMajor(key) : key;
}

/** 級數：{ root: 'bVI', sym: 'maj7', bass: '3' }；C/E 在 C 調 → I/3 */
export function romanParts(c, key, minorSystem = 'vi') {
  if (isNC(c)) return { nc: true, text: 'N.C.' };
  const ref = romanKey(key, minorSystem);
  const q = QUALITIES[c.q];
  const { degree, alter } = degreeOf(c.root, ref);
  let num = NUMERALS[degree - 1];
  if (q.minor) num = num.toLowerCase();
  const root = acc(alter) + num;
  let bass = null;
  if (c.bass != null && c.bass !== c.root) {
    const b = degreeOf(c.bass, ref);
    bass = acc(b.alter) + b.degree;
  }
  return { root, sym: q.roman, bass, text: root + q.roman + (bass ? '/' + bass : '') };
}

export function chordText(c, key, notation = 'letter', minorSystem = 'vi') {
  return (notation === 'roman' ? romanParts(c, key, minorSystem) : chordParts(c, key)).text;
}

export function transposeChord(c, semis) {
  if (isNC(c)) return c;
  return { ...c, root: mod12(c.root + semis), bass: c.bass == null ? null : mod12(c.bass + semis) };
}
