// 樂理與編輯功能的單元測試（瀏覽器的 tests/run.html 與 Node 都會跑）
import { spellPc, keyFifths, defaultKey, relativeMajor, transposeKey } from '../js/theory/notes.js';
import { chordParts, romanParts } from '../js/theory/chord.js';
import { Editor } from '../js/model/project.js';
import { toMusicXML } from '../js/export/musicxml.js';
import { readLeadSheet } from './lib/musicxml-read.js';
import { scoreBeats } from './lib/score.js';

const K = (tonic, mode = 'major') => ({ tonic, mode });
const C = (root, q = 'maj', bass = null) => ({ root, q, bass });

export const unitTests = [
  ['降 E 大調的 Ab 不寫成 G#', () => eq(chordParts(C(8), K('Eb')).text, 'Ab')],
  ['降 E 大調的 bVII 是 Db', () => eq(chordParts(C(1), K('Eb')).text, 'Db')],
  ['E 大調的 G#m', () => eq(chordParts(C(8, 'min'), K('E')).text, 'G#m')],
  ['F 大調的 Bb', () => eq(chordParts(C(10), K('F')).text, 'Bb')],
  ['C 大調的 D/F#', () => eq(chordParts(C(2, 'maj', 6), K('C')).text, 'D/F#')],
  ['C/E 在 C 大調是 I/3', () => eq(romanParts(C(0, 'maj', 4), K('C')).text, 'I/3')],
  ['G/B 在 C 大調是 V/7', () => eq(romanParts(C(7, 'maj', 11), K('C')).text, 'V/7')],
  ['vi 系統：A 小調的 Am 是 vi', () => eq(romanParts(C(9, 'min'), K('A', 'minor'), 'vi').text, 'vi')],
  ['i 系統：A 小調的 Am 是 i、C 是 III、E7 是 V7', () => {
    eq(romanParts(C(9, 'min'), K('A', 'minor'), 'i').text, 'i');
    eq(romanParts(C(0), K('A', 'minor'), 'i').text, 'III');
    eq(romanParts(C(4, '7'), K('A', 'minor'), 'i').text, 'V7');
  }],
  ['借用和弦 bVI、bVII', () => { eq(romanParts(C(8), K('C')).text, 'bVI'); eq(romanParts(C(10), K('C')).text, 'bVII'); }],
  ['半減七與減七級數', () => { eq(romanParts(C(11, 'm7b5'), K('C')).text, 'viiø7'); eq(romanParts(C(11, 'dim'), K('C')).text, 'vii°'); }],
  ['調號升降數', () => { eq(keyFifths(K('Eb')), -3); eq(keyFifths(K('C#', 'minor')), 4); eq(keyFifths(K('F#')), 6); }],
  ['Ebm 的關係大調是 Gb', () => eq(relativeMajor(K('Eb', 'minor')).tonic, 'Gb')],
  ['轉調 C +3 → Eb（不是 D#）', () => eq(transposeKey(K('C'), 3).tonic, 'Eb')],
  ['轉調 A 小調 +1 → Bb 小調', () => eq(transposeKey(K('A', 'minor'), 1).tonic, 'Bb')],
  ['Ab 大調的 Fm 與 Db', () => { eq(spellPc(5, K('Ab')), 'F'); eq(spellPc(1, K('Ab')), 'Db'); }],
  ['編輯：改和弦、復原、重做、回到原始結果', () => {
    const ed = demoEditor();
    ed.setChord(4, C(5));
    eq(ed.chordAt(4).root, 5);
    ed.undo(); eq(ed.chordAt(4).root, 7);
    ed.redo(); eq(ed.chordAt(4).root, 5);
    ed.resetToOriginal(); eq(ed.chordAt(4).root, 7);
    ed.undo(); eq(ed.chordAt(4).root, 5);
  }],
  ['連動：改第一段副歌，第二段一起改', () => {
    const ed = demoEditor();
    ed.setChord(8, C(9, 'min'));
    eq(ed.chordAt(8).root, 9); eq(ed.chordAt(24).root, 9);
    ed.setChord(9, C(2, 'min'), { linked: false });
    eq(ed.chordAt(25).root, 9);
  }],
  ['連動到轉調的段落時自動移調', () => {
    const ed = demoEditor();
    ed.updateSection(ed.doc.sections[3].id, { key: K('D') }); // 第二段副歌在 D 調
    ed.setChord(8, C(5));                                   // C 調的 F（IV）
    eq(ed.chordAt(24).root, 7);                              // D 調的 IV 是 G
  }],
  ['轉調後和弦與調一起移動', () => {
    const ed = demoEditor();
    ed.transpose(3);
    eq(ed.doc.key.tonic, 'Eb'); eq(ed.chordAt(0).root, 3);
    eq(chordParts(ed.chordAt(4), ed.doc.key).text, 'Bb');
  }],
  ['MusicXML 匯出後讀回，和弦相同', () => {
    const ed = demoEditor();
    ed.setChord(2, C(4, 'min', 11));
    const back = readLeadSheet(toMusicXML(ed, 'demo'));
    eq(back.beats.length, ed.doc.beats.length);
    const s = scoreBeats(back.beats, ed.doc.chords.length ? expand(ed) : []);
    eq(s.majmin, 1);
  }],
];

function expand(ed) {
  const out = [];
  for (let b = 0; b < ed.doc.beats.length; b++) {
    const c = ed.chordAt(b);
    out.push(c.root == null ? null : { root: c.root, type: c.q === 'min' ? 'min' : 'maj' });
  }
  return out;
}

/** 測試用：C 大調、16 小節、兩段相同的副歌 */
function demoEditor() {
  const beats = Array.from({ length: 64 }, (_, i) => +(i * 0.5).toFixed(3));
  const prog = [0, 7, 9, 5, 5, 7, 0, 0, 0, 7, 9, 5, 5, 7, 0, 0];
  const chords = prog.map((r, i) => ({ b: i * 4, root: r, q: r === 9 ? 'min' : 'maj', bass: null, conf: 0.9 }));
  const bars = Array.from({ length: 16 }, (_, i) => i * 4);
  // 副歌在第 3–4 小節（拍 8–15）與第 7–8 小節（拍 24–31）
  const sections = [
    { id: 'v1', label: 'Verse', group: 'A', startBar: 0, endBar: 2, key: null },
    { id: 'c1', label: 'Chorus', group: 'B', startBar: 2, endBar: 4, key: null },
    { id: 'b1', label: 'Bridge', group: 'C', startBar: 4, endBar: 6, key: null },
    { id: 'c2', label: 'Chorus', group: 'B', startBar: 6, endBar: 8, key: null },
    { id: 'o1', label: 'Outro', group: 'D', startBar: 8, endBar: 16, key: null },
  ];
  const doc = { beats, bpm: 120, beatsPerBar: 4, bars, chords, key: K('C'), sections };
  return new Editor({ id: 't', doc, original: JSON.parse(JSON.stringify(doc)) }, null);
}

function eq(a, b) {
  if (a !== b) throw new Error(`預期 ${JSON.stringify(b)}，實際 ${JSON.stringify(a)}`);
}

export function runUnitTests() {
  return unitTests.map(([name, fn]) => {
    try { fn(); return { name, ok: true }; }
    catch (e) { return { name, ok: false, error: e.message }; }
  });
}
