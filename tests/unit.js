import { songInfo, bestSong, canLookup } from '../js/import/lyrics.js';
import { matchLyrics, parseLrc, assignLyrics } from '../js/model/timed-lyrics.js';
import { findTracks } from '../js/ui/library.js';
// 樂理與編輯功能的單元測試（瀏覽器的 tests/run.html 與 Node 都會跑）
import { spellPc, keyFifths, defaultKey, relativeMajor, transposeKey } from '../js/theory/notes.js';
import { chordParts, romanParts, numeralParts, chordText, sameChord, romanKey } from '../js/theory/chord.js';
import { Editor, lyricTokens } from '../js/model/project.js';
import { applyLyrics } from '../js/model/lyrics.js';
import { jianpuNote, chooseTonicMidi, barPieces } from '../js/theory/jianpu.js';
import { remapMelody, notesFromTrack, extractMelody, recoverPhrases, instrumentFill, MIDI_LO, MIDI_HI, N_BINS } from '../js/analysis/melody.js';
import { voicings, capoSuggestions } from '../js/theory/fretboard.js';
import { parseMediaLink } from '../js/import/link.js';
import { trimSilence } from '../js/audio/decode.js';
import { toMusicXML, splitTicks } from '../js/export/musicxml.js';
import { readLeadSheet } from './lib/musicxml-read.js';
import { arrangePiano, pianoSource } from '../js/theory/piano.js';
import { toPianoXML } from '../js/export/piano-xml.js';
import { toMidi } from '../js/export/midi.js';
import { spellMelody, chordTones } from '../js/theory/chord.js';
import { scoreBeats } from './lib/score.js';
import { keyScores } from '../js/analysis/key.js';
import { refineVocals } from '../js/analysis/phrasing.js';
import { refineQualities, refineCadences } from '../js/analysis/chords.js';
import { detectSections } from '../js/analysis/segments.js';
import { unifyNames } from '../js/analysis/analyze.js';

const K = (tonic, mode = 'major') => ({ tonic, mode });
const C = (root, q = 'maj', bass = null) => ({ root, q, bass });

function sing(runs, syllables = []) {
  const pitch = runs.flatMap(([p, length]) => Array(length).fill(p));
  return notesFromTrack({ pitch, strength: pitch.map(() => 1) }, 100, [0, 0.5, 1, 1.5], 0, { syllables });
}

// 可移調的測試資料，讓弱唱與撥弦測試不依賴特定音檔或調性。
function attacks(pitches) {
  const frames = pitches.length * 10;
  const mixSalience = new Float32Array(frames * N_BINS);
  pitches.forEach((p, i) => {
    const bin = Math.round((p - MIDI_LO) * (N_BINS - 1) / (MIDI_HI - MIDI_LO));
    for (let j = 0; j < 7; j++) mixSalience[(i * 10 + j) * N_BINS + bin] = 1;
  });
  return { mixSalience, salience: mixSalience.map(x => x * 0.1), tuning: 0, onsetRate: 40,
    syllables: pitches.map((_, i) => i / 4) };
}

export const unitTests = [
  ['找歌：檔名移除影片標籤，保留歌名與歌手', () => {
    const info = songInfo('sample.com 歌手 Artist【新歌 New Song】-Official Music Video 144P.mp4');
    eq(info.artist, '歌手');
    eq(info.title, '新歌');
    eq(songInfo('Art Name - My Tune.mp3').title, 'My Tune');
    eq(canLookup(songInfo('IMG_1234.mov')), false);
    eq(canLookup(songInfo('錄音 123.m4a')), false);
    eq(canLookup({ title: 'folder/song', artist: '' }), false);
  }],
  ['找歌：可用空格分開查歌手、歌名', () => {
    const files = [{ name: 'A - Song One.mp3' }, { name: 'B - Song One.mp3' }];
    eq(findTracks(files, 'song A')[0].name, files[0].name);
    eq(findTracks(files, 'B one').length, 1);
    eq(findTracks(files, 'unknown').length, 0);
  }],
  ['查詞：歧義、不同時長或非精確比對不自動套用', () => {
    const a = { artist: '甲', exact: true, timed: true, delta: 1 };
    eq(bestSong([a, { ...a, artist: '乙' }], {}), null);
    eq(bestSong([{ ...a, delta: 15 }], { artist: '甲' }), null);
    eq(bestSong([{ ...a, exact: false }], {}), null);
    eq(bestSong([{ ...a, timed: false }, a], {}), a);
  }],
  ['時間軸歌詞：忽略標記、合併同時間重複行、保留多次演唱', () => {
    const rows = parseLrc('[offset:100]\n[00:00.00]作詞：甲\n[00:02.10][00:05.10]你好\n[00:02.10]hello');
    eq(rows.length, 2);
    eq(rows[0].time, 2);
    eq(rows[1].time, 5);
    eq(rows[0].words, '你好');
    eq(lyricTokens('ㄉㄛ ㄖㄨㄟ ㄇㄧ').length, 3);
  }],
  ['配詞：片頭偏移、休止與樂器音不吃字，復原能回到原譜', () => {
    const ed = demoEditor();
    ed.doc.melody = [0, 8, 10, 16, 18].map(s => ({ s, p: 62, d: 2, i: s === 0 ? 1 : undefined }));
    const text = '[00:00]春天\n[00:01]秋天';
    const match = matchLyrics(ed.doc, text);
    eq(match.placed, 4);
    ed.commit(doc => assignLyrics(doc, match, { id: 12 }), { kind: 'melody' });
    eq(ed.doc.melody.map(n => n.l || '-').join(''), '-春天秋天');
    ed.setLyrics('晴朗');
    eq(ed.doc.lyricLrc, undefined);
    ed.undo();
    eq(ed.doc.lyricSource.id, 12);
    ed.undo();
    eq(ed.doc.lyrics, undefined);
  }],
  ['音名：同音異名依和弦的三、五、七音與延伸音決定', () => {
    const key = K('G');
    eq(spellMelody(63, key, C(11, '7')), 'D#');
    eq(spellMelody(63, key, C(0, 'min')), 'Eb');
    eq(spellMelody(63, key, C(7)), spellPc(3, key));
    eq(spellMelody(60, key, { ...C(11, '7'), ext: ['b9'] }), 'C');
    eq(spellMelody(66, key, C(0, 'dim')), 'Gb');
    eq(spellMelody(68, key, C(0, 'aug')), 'G#');
    eq(spellMelody(69, key, C(0, 'dim7')), 'Bbb');
    eq(spellMelody(63, key, { ...C(0, '7'), ext: ['#9'] }), 'D#');
    const jp = jianpuNote(63, key, 55, C(11, '7'));
    eq(jp.acc + jp.digit, '#5');
  }],
  ['MusicXML：B7 接 Cm，延音線兩側維持 D#，重新起音才用 Eb', () => {
    const ed = demoEditor();
    ed.doc.key = K('G');
    ed.doc.chords = [{ ...C(11, '7'), b: 0 }, { ...C(0, 'min'), b: 4 }];
    ed.doc.melody = [{ s: 14, d: 4, p: 63 }, { s: 18, d: 2, p: 63 }];
    const xml = toMusicXML(ed, 'test');
    eq(xml.match(/<step>D<\/step><alter>1<\/alter>/g)?.length, 2);
    eq(xml.match(/<step>E<\/step><alter>-1<\/alter>/g)?.length, 1);
  }],
  ['歌詞：十六分音符容量內不丟字，保留休止和間奏', () => {
    const text = '春夏秋冬'.repeat(25);
    const melody = Array.from({ length: 25 }, (_, i) => ({ s: i * 8, d: 4, p: 61 }));
    melody.unshift({ s: -4, d: 4, p: 62, i: 1 });
    const out = applyLyrics(text + '尾', melody);
    eq(out.map(n => n.l).join(''), text);
    eq(out[0].l, undefined);
    eq(out.slice(1).every(n => n.d === 1 && n.s % 8 < 4), true);
  }],
  ['歌詞：優先使用字頭谷底，避免均分錯位', () => {
    const out = applyLyrics('甲乙丙', [{ s: 4, d: 6, p: 67, cuts: [1, 4] }]);
    eq(out.map(n => n.s).join(), '4,5,8');
    eq(out.map(n => n.d).join(), '1,3,2');
  }],
  ['人聲：同音快字與持續長音分開處理', () => {
    const run = dips => {
      const feat = { onsetRate: 100, tuning: 0, syllables: dips.map((_, k) => 0.2 * k), syllableDip: dips,
        pitchTrack: { pitch: new Float32Array(400).fill(62) }, partials: new Uint8Array(400 * N_BINS) };
      return refineVocals(feat, [0, 0.8, 1.6, 2.4, 3.2], [0, 4], [{ s: 0, d: 8, p: 62 }], () => new Set());
    };
    eq(run(Array(8).fill(16)).length, 8);
    eq(run([0, 5, 0, 0]).length, 1);
  }],
  ['人聲：重複樂句僅在字頭有當地音高時還原被滑音掩蓋的音', () => {
    const run = voiced => {
      const pitch = new Float32Array(800);
      if (voiced) pitch.fill(65, 80, 100);
      const feat = { onsetRate: 100, tuning: 0, syllables: [], syllableDip: [],
        salience: new Float32Array(800 * N_BINS), partials: new Uint8Array(800 * N_BINS), pitchTrack: { pitch } };
      const notes = [[0, 2, 61], [2, 3, 69], [5, 1, 60], [6, 4, 60], [10, 6, 62],
        [16, 2, 61], [18, 2, 69], [20, 2, 65], [22, 4, 60], [26, 6, 62]]
        .map(([s, d, p]) => ({ s, d, p }));
      return refineVocals(feat, Array.from({ length: 9 }, (_, i) => i * 0.8), [0, 4, 8], notes, () => new Set());
    };
    eq(run(false)[2].s, 5);
    const line = run(true);
    eq(line[1].d, 2);
    eq(line[2].p, 65);
    eq(line[2].s, 4);
    eq(line[2].d, 2);
  }],
  ['屬七降九：弱延伸音需同拍重現並解決至小和弦', () => {
    for (const root of [0, 6, 10]) {
      const run = ({ shift = 0, floor = 0.14, ninth = 0.2, target = 'min', edited = false } = {}) => {
        const events = [0, 8].flatMap(b => [
          { ...C(root, '7'), b, edited: b > 0 && edited },
          { ...C((root + 5) % 12, target), b: b + 4 },
        ]);
        const features = raw => Array.from({ length: 16 }, (_, i) => {
          const treble = new Float32Array(12);
          for (const iv of [0, 4, 7, 10]) treble[(root + iv) % 12] = 0.8;
          treble[(root + 1) % 12] = i % 8 === (i >= 8 ? 1 + shift : 1) ? (raw ? 0.42 : 0.22) : floor;
          treble[(root + 2) % 12] = ninth;
          return { treble };
        });
        refineQualities(events, features(false), features(true));
        return events;
      };
      const chords = run();
      for (const c of [chords[0], chords[2]]) {
        eq(c.ext?.join(), 'b9');
        eq(c.conf < 0.5, true);
        eq(c.alts[0].q, '7');
      }
      for (const options of [{ shift: 1 }, { floor: 0 }, { ninth: 0.65 }, { target: 'maj' }, { edited: true }]) {
        eq(run(options).some(c => c.ext?.length), false);
      }
    }
  }],
  ['人聲：長音末端換音需有穩定軌跡，保留原音長總和', () => {
    for (const p of [52, 66]) {
      const run = length => {
        const pitch = new Float32Array(400).fill(p);
        pitch.fill(p + 1, 80 - length, 80);
        const feat = { onsetRate: 100, tuning: 0, syllables: [], syllableDip: [],
          salience: new Float32Array(400 * N_BINS), partials: new Uint8Array(400 * N_BINS), pitchTrack: { pitch } };
        const notes = [{ s: 0, d: 4, p }, { s: 4, d: 2, p }, { s: 6, d: 10, p }];
        return refineVocals(feat, [0, 0.8, 1.6, 2.4, 3.2], [0, 4], notes, () => new Set());
      };
      const line = run(30);
      eq(line.map(n => n.d).join(), '2,2,2,10');
      eq(line[1].p, p + 1);
      eq(line[1].s, 2);
      eq(run(3).length, 3);
    }
  }],
  ['和弦：跨調檢查掛四解決，缺七音或已編輯時保留原名', () => {
    for (const tonic of [0, 2, 8]) {
      const dom = (tonic + 7) % 12;
      const run = (strength, edited = false, target = tonic) => {
        const events = [{ ...C((tonic + 5) % 12), b: 0 }, { ...C(dom, 'sus4'), b: 2, edited }, { ...C(target), b: 6 }];
        const bf = Array.from({ length: 6 }, (_, i) => {
          const treble = new Float32Array(12);
          treble[(dom + 4) % 12] = i < 4 ? 0 : 0.6;
          treble[(dom + 5) % 12] = i < 4 ? 1 : 0.2;
          treble[(dom + 7) % 12] = 0.7;
          treble[(dom + 10) % 12] = strength;
          return { treble };
        });
        refineCadences(events, bf, () => tonic);
        return events;
      };
      const chords = run(0.25);
      eq(chords[1].q, '7sus4');
      eq(chords[1].alts[0].q, 'sus4');
      eq(chords[2].b, 4);
      eq(chords[2].q, '7');
      eq(run(0)[1].q, 'sus4');
      eq(run(0.25, true)[1].q, 'sus4');
      eq(run(0.25, false, dom)[1].q, 'sus4');
    }
  }],
  ['人聲：無泛音支持時保留反拍快字與休止', () => {
    const blank = () => new Float32Array(400 * N_BINS);
    const feat = { onsetRate: 100, tuning: 0, syllables: [0.2, 0.6, 1.4], syllableDip: [15, 15, 15],
      salience: blank(), mixSalience: blank(), partials: blank(), pitchTrack: { pitch: new Float32Array(400) } };
    const notes = [1, 3, 7].map((s, i) => ({ s, p: 60 + i, d: 1 }));
    const original = JSON.stringify(notes);
    const result = refineVocals(feat, [0, 0.8, 1.6, 2.4, 3.2], [0], notes, () => new Set([0, 2]));
    eq(JSON.stringify(result), original);
  }],
  ['和弦：小七和弦下行轉位必須保有原根音', () => {
    for (const root of [2, 8]) {
      const run = strength => {
        const third = (root + 3) % 12, bass = (root + 10) % 12;
        const c = [{ b: 0, ...C(root, 'm7') }, { b: 2, ...C(third, 'maj', bass) }];
        const treble = Array(12).fill(0);
        treble[root] = strength;
        for (const pc of [third, (root + 7) % 12, bass]) treble[pc] = 1;
        refineQualities(c, Array(4).fill({ treble }));
        return c[1];
      };
      eq(run(0.5).q, 'm7');
      eq(run(0.5).root, root);
      eq(run(0).q, 'maj');
    }
  }],
  ['和弦：弱九音必須持續且有多次佐證，不因單次經過音改名', () => {
    const c = [], bf = [];
    for (let i = 0; i < 6; i++) {
      for (const root of [2, 9, 4]) {
        c.push({ b: bf.length, ...C(root), conf: 1 });
        for (let j = 0; j < 4; j++) {
          const treble = Array(12).fill(0);
          for (const n of [0, 4, 7]) treble[(root + n) % 12] = 1;
          if (root === 9 && (i < 5 || j === 0)) treble[11] = 0.35;
          bf.push({ treble });
        }
      }
    }
    refineQualities(c, bf);
    eq(c[1].q, 'add9');
    eq(c[1].conf < 0.5, true);
    eq(c[16].q, 'maj');
  }],
  ['弱唱：混音和人聲都支持才補音，沒有換字訊號就保留休止', () => {
    for (const shift of [-5, 3]) {
      const line = [60, 62, 64, 65, 67, 65, 64, 62].map(p => p + shift);
      const feat = attacks([...line, ...line, ...line]);
      const beats = Array.from({ length: 13 }, (_, i) => i / 2);
      const notes = [0, 32].flatMap(s => line.map((p, i) => ({ s: s + i * 2, d: 2, p })));
      const music = new Uint8Array(13).fill(1);
      const run = () => recoverPhrases(feat, beats, [0, 4, 8], notes, music);
      eq(run().slice(8, 16).map(n => n.p).join(), line.join());
      music[6] = 0;
      eq(run().length, 16);
      music[6] = 1;
      feat.syllables = [];
      eq(run().length, 16);
    }
  }],
  ['撥弦：辨識規律起音，樂器不搶人聲位置', () => {
    const line = [55, 59, 62, 59, 57, 60, 64, 60];
    const feat = attacks(line);
    feat.instTrack = { pitch: new Float32Array(80).fill(60), strength: new Float32Array(80).fill(1), dom: new Float32Array(80).fill(1) };
    const run = notes => instrumentFill(feat, [0, .5, 1, 1.5, 2], [0, 4], notes, [1, 1, 1, 1, 0]);
    eq(run([]).filter(n => n.i).map(n => n.p).join(), line.join());
    eq(run([{ s: 1, p: 55, d: 2 }]).length, 0);
  }],
  ['和弦：保留七掛四解決與降九音，不動手改音或單拍經過音', () => {
    for (const root of [1, 5, 9]) {
      const beat = tones => ({ treble: Array.from({ length: 12 }, (_, k) => tones.includes((k - root + 12) % 12) ? 1 : 0) });
      const sus = beat([0, 5, 7, 10]), dom = beat([0, 4, 7, 10]), alt = beat([0, 1, 4, 7, 10]);
      const events = [{ b: 0, ...C(root, 'sus4') }, { b: 4, ...C((root + 5) % 12) }];
      refineQualities(events, [sus, sus, dom, dom, beat([5, 9, 0]), beat([5, 9, 0])]);
      eq(events.map(c => c.q).join(), '7sus4,7,maj');
      eq(events[1].b, 2);
      const x = [{ b: 0, ...C(root, '7') }, { b: 2, ...C(root, '7'), edited: true }, { b: 4, ...C(root, '7') }];
      refineQualities(x, [alt, alt, alt, alt, alt, dom]);
      eq(x[0].ext.join(), 'b9');
      eq(x[1].ext, undefined);
      eq(x[2].ext, undefined);
    }
  }],
  ['旋律：混音可跳過貝斯，但保留分離的低音人聲及只有泛音的低音', () => {
    const lead = (p, fromVocals) => {
      const salience = new Float32Array(100 * N_BINS);
      const bin = m => (m - MIDI_LO) * (N_BINS - 1) / (MIDI_HI - MIDI_LO);
      for (let i = 0; i < 100; i++) {
        salience[i * N_BINS + bin(45)] = 1;
        salience[i * N_BINS + bin(p)] = 0.5;
      }
      return extractMelody({ salience, onsetRate: 100, tuning: 0, fromVocals }, [0, 0.5, 1])[0].p;
    };
    eq(lead(74, false), 74);
    eq(lead(74, true), 45);
    eq(lead(76, false), 45);
  }],
  ['旋律：短鄰音繞回同音、連續滑音不拆字', () => {
    const n = sing([[60, 40], [62, 14], [60, 46]]);
    eq(n.length, 1);
    eq(n[0].p, 60);
    eq(n[0].d, 8);
    eq(sing([[60, 40], [61, 9], [62, 10], [63, 10], [64, 31]]).map(n => n.p).join(), '60,64');
  }],
  ['旋律：保留唱穩的轉音、同音換字、短字', () => {
    eq(sing([[60, 40], [62, 25], [60, 35]]).map(n => n.p).join(), '60,62,60');
    eq(sing([[60, 100]], [0.47, 0.60]).map(n => n.d).join(), '4,1,3');
  }],
  ['和弦名稱：同樣的根音也能分辨 Cmaj7 和 Cadd9', () => {
    const bars = [0, 4, 8, 12];
    const chords = bars.map(b => ({ b, ...C(0) }));
    const bf = Array.from({ length: 16 }, (_, i) => {
      const treble = Array(12).fill(0), bass = Array(12).fill(0);
      bass[0] = 1;
      for (const p of [0, 4, 7, i < 8 ? 11 : 2]) {
        treble[p]++; treble[(p + 7) % 12] += 0.33; treble[(p + 4) % 12] += 0.12;
      }
      return { treble, bass, energy: 1 };
    });
    unifyNames(chords, bf, bars, 4);
    eq(chords.map(e => e.q).join(), 'maj7,maj7,add9,add9');
  }],
  ['段落：響亮的前奏和間奏不搶走副歌名稱', () => {
    const bf = [], bars = [], chords = [], melody = [];
    for (const part of ['I','V','C','I','V','C']) {
      const roots = { I: [0,2,5,7], V: [0,7,9,5], C: [5,7,4,9] }[part];
      for (const root of [...roots, ...roots]) {
        const b = bf.length;
        bars.push(b);
        chords.push({ b, ...C(root) });
        const v = Array(12).fill(0); v[root] = 1;
        for (let i = 0; i < 4; i++) bf.push({ treble: v, bass: v, energy: { I: 1, V: 0.4, C: 0.7 }[part] });
        if (part !== 'I') melody.push({ s: b * 4, d: 12, p: part === 'V' ? 60 : 67 });
      }
    }
    const labels = detectSections({ bf, bars, chords, melody });
    eq(labels.map(x => x.label).join(), 'Intro,Verse,Chorus,Interlude,Verse,Chorus');
  }],
  ['調性：晴天的聲音（Em7 Cadd9 | G D/F#，C 是還原的）即使和弦辨識亂掉也要是 G，不是 Bm', () => {
    // 每拍的聲音：Em7(E G B D) Cadd9(C E G D) G(G B D) D/F#(F# A D)，各兩拍
    const prog = [[4, 7, 11, 2], [0, 4, 7, 2], [7, 11, 2], [6, 9, 2]];
    const bass = [4, 0, 7, 6];
    const bf = [];
    for (let r = 0; r < 8; r++) prog.forEach((tones, k) => { for (let j = 0; j < 2; j++) {
      const treble = new Array(12).fill(0.05), b = new Array(12).fill(0.02);
      tones.forEach(pc => { treble[pc] = 1; }); b[bass[k]] = 1;
      bf.push({ treble, bass: b, energy: 1 });
    } });
    // 辨識錯的和弦（像截圖那樣：G#、C#、A#、Bm）
    const junk = [[8, 'maj'], [11, 'min'], [1, 'maj'], [11, 'min'], [10, 'maj'], [6, 'maj'], [11, 'min'], [1, 'maj']];
    const events = junk.map(([root, q], i) => ({ b: i * 8, root, q, bass: null, len: 8 }));
    const best = keyScores(events, bf)[0];
    if (!((best.tonic === 7 && best.mode === 'major') || (best.tonic === 4 && best.mode === 'minor'))) throw new Error('得到 ' + best.tonic + ' ' + best.mode);
  }],
  ['和弦名稱：同一種進行用同一個名稱（前奏清楚聽到 Em7 Cadd9，主歌的 D 小聲 → 主歌也寫 Em7 Cadd9）', () => {
    // 8 小節「Em 兩拍 C 兩拍」：前 2 小節 D 很清楚，後 6 小節 D 很小聲（還有人聲的 A）
    const make = clear => {
      const bf = [];
      for (let bar = 0; bar < 8; bar++) for (let j = 0; j < 4; j++) {
        const treble = new Array(12).fill(0.05), bass = new Array(12).fill(0.02);
        const add = (pc, w) => { treble[pc] += w; treble[(pc + 7) % 12] += 0.33 * w; treble[(pc + 4) % 12] += 0.12 * w; }; // 含泛音
        (j < 2 ? [4, 7, 11] : [0, 4, 7]).forEach(pc => add(pc, 1));
        add(2, bar < 2 && clear ? 1 : 0.12);
        if (bar >= 2) { add(9, 1.2); add(5, 1); add(1, 0.6); } // 主歌：人聲的音讓它和前奏聽起來不太像
        bass[j < 2 ? 4 : 0] = 1;
        bf.push({ treble, bass, energy: 1 });
      }
      return bf;
    };
    const bars = [0, 4, 8, 12, 16, 20, 24, 28];
    const run = clear => {
      const chords = bars.flatMap((b, k) => [{ b, root: 4, q: k < 2 ? 'm7' : 'min', bass: null }, { b: b + 2, root: 0, q: k < 2 ? 'add9' : 'maj', bass: null }]);
      unifyNames(chords, make(clear), bars, 4);
      return chords.map(c => c.q);
    };
    const a = run(true);
    if (a.some((q, i) => q !== (i % 2 ? 'add9' : 'm7'))) throw new Error('清楚的延伸音應該套用到每一小節：' + a.join(' '));
    const b = run(false);
    if (b.some((q, i) => q !== (i % 2 ? 'maj' : 'min'))) throw new Error('都聽不清楚應該用三和弦：' + b.join(' '));
  }],
  // 記譜規則：拍子分組（格 = 十六分音符，4/4 一小節 16 格）
  ['記譜：第二拍開始的二分音符要拆成四分＋四分（不跨第三拍）', () => eq(splitTicks(8, 4).join(), '4,4')],
  ['記譜：第一拍的附點二分、第三拍的二分可以直接寫', () => { eq(splitTicks(12, 0).join(), '12'); eq(splitTicks(8, 8).join(), '8'); }],
  ['記譜：第二拍開始到小節結束 → 四分＋二分', () => eq(splitTicks(12, 4).join(), '4,8')],
  ['記譜：休止符不用附點、不跨第三拍', () => { eq(splitTicks(8, 4, { rest: true }).join(), '4,4'); eq(splitTicks(6, 4, { rest: true }).join(), '4,2'); eq(splitTicks(12, 4, { rest: true }).join(), '4,8'); }],
  ['記譜：休止符在拍子裡先補到八分位置', () => eq(splitTicks(3, 1, { rest: true }).join(), '1,2')],
  ['記譜：整小節休止是全休止符，第三拍起的二分休止符', () => { eq(splitTicks(16, 0, { rest: true }).join(), '16'); eq(splitTicks(8, 8, { rest: true }).join(), '8'); }],
  ['記譜：切分音（後半拍的四分音符）可以跨拍，但不跨第三拍', () => { eq(splitTicks(4, 2).join(), '4'); eq(splitTicks(4, 6).join(), '2,2'); eq(splitTicks(6, 2).join(), '6'); }],
  ['記譜：3/4 沒有小節中間，第二拍的二分音符直接寫', () => eq(splitTicks(8, 4, { bar: 12 }).join(), '8')],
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
  ['數字級數：C 調的 Dm7 是 2m7、G7 是 57、Bb 是 b7、C/E 是 1/3', () => {
    const s = { numeralStyle: 'number' };
    eq(numeralParts(C(2, 'm7'), K('C'), s).text, '2m7');
    eq(numeralParts(C(7, '7'), K('C'), s).text, '57');
    eq(numeralParts(C(10), K('C'), s).text, 'b7');
    eq(numeralParts(C(0, 'maj', 4), K('C'), s).text, '1/3');
    eq(numeralParts(C(3, 'dim7'), K('C'), s).text, 'b3dim7');
  }],
  ['延伸音：G7(b9,#11,13)，順序固定', () => {
    eq(chordParts({ root: 7, q: '7', ext: ['13', 'b9', '#11'] }, K('C')).text, 'G7(b9,#11,13)');
    eq(numeralParts({ root: 2, q: 'm7', ext: ['11', '9'] }, K('C')).text, '2m7(9,11)');
    eq(sameChord({ root: 7, q: '7', ext: ['9'] }, { root: 7, q: '7' }), false);
    eq(sameChord({ root: 7, q: '7', ext: ['9', '13'] }, { root: 7, q: '7', ext: ['13', '9'] }), true);
  }],
  ['一起顯示：1/3 C/E', () => eq(chordText(C(0, 'maj', 4), K('C'), { notation: 'both' }), '1/3 C/E')],
  ['延伸音匯出成 MusicXML degree', () => {
    const ed = demoEditor();
    ed.setChord(4, { root: 7, q: '7', bass: null, ext: ['b9'] });
    const xml = toMusicXML(ed, 't');
    if (!xml.includes('<degree-value>9</degree-value><degree-alter>-1</degree-alter>')) throw new Error('沒有 degree');
  }],
  ['簡譜：F 調的 A4 是 3、Bb 調的 E4 是 #4、低音加點', () => {
    const n = jianpuNote(69, K('F'), 65); eq(n.digit + n.acc + n.oct, '3' + '' + 0);
    const m = jianpuNote(64, K('Bb'), 58); eq(m.acc + m.digit, '#4');
    eq(jianpuNote(60, K('F'), 65).oct, -1);
    eq(jianpuNote(77, K('F'), 65).oct, 1);
    eq(jianpuNote(62, romanKey(K('A', 'minor'), 'vi'), 60).digit, '2'); // A 小調以關係大調 C 為 1
  }],
  ['簡譜：主音八度選在最少加點的位置', () => {
    const mel = [62, 64, 65, 67, 69, 71, 72].map((p, i) => ({ s: i * 2, d: 2, p }));
    eq(chooseTonicMidi(mel, K('C')), 60);
  }],
  ['簡譜：切成拍內底線分組、附點、延長線、連結線', () => {
    // 小節 0–16 格：附點四分(6) + 八分(2) + 二分(8)
    const p = barPieces([{ s: 0, d: 6, p: 60 }, { s: 6, d: 2, p: 62 }, { s: 8, d: 8, p: 64 }], 0, 16);
    eq(p.map(x => `${x.len}${x.dot ? '.' : ''}u${x.u}${x.dashes ? '-' + x.dashes : ''}`).join(' '), '6.u0 2u1 8u0-1');
    // 跨拍的音拆開並加連結線；休止補齊
    const q = barPieces([{ s: 2, d: 4, p: 60 }], 0, 8);
    eq(q.map(x => `${x.p ?? 0}:${x.len}${x.tie ? 't' : ''}`).join(' '), '0:2 60:2 60:2t 0:2');
  }],
  ['旋律：拍點加倍後依時間搬到新格子', () => {
    const old = [0, 1, 2, 3], nb = [0, 0.5, 1, 1.5, 2, 2.5, 3];
    const m = remapMelody([{ s: 4, d: 4, p: 60 }], old, nb);
    eq(m[0].s + ',' + m[0].d, '8,8');
  }],
  ['旋律：音高軌跡量化成音符，同音反覆可分開', () => {
    const rate = 40, beats = [0, 0.5, 1, 1.5, 2];
    const pitch = new Float32Array(80), strength = new Float32Array(80);
    for (let f = 0; f < 80; f++) { pitch[f] = f < 20 ? 60 : f < 40 ? 62 : 0; strength[f] = 1; }
    const notes = notesFromTrack({ pitch, strength }, rate, beats, 0);
    eq(notes.map(n => `${n.p}:${n.s}+${n.d}`).join(' '), '60:0+4 62:4+4');
  }],
  ['歌詞：中文一字一音、英文一字一音', () => eq(lyricTokens('我愛你, hello world！').join('|'), '我|愛|你|hello|world')],
  ['歌詞對齊：一行對一句、拖腔不放字、樂器音不放字、略過段落標示', () => {
    // 前奏樂器 2 音 | 第一句：天(拖腔 2 音) 空 | 休止 | 第二句：很 藍
    const mel = [{ s: 0, d: 2, p: 72, i: 1 }, { s: 2, d: 2, p: 74, i: 1 },
      { s: 8, d: 2, p: 60 }, { s: 10, d: 2, p: 62 }, { s: 12, d: 2, p: 64, y: 1 },
      { s: 20, d: 2, p: 65 }, { s: 22, d: 2, p: 67, y: 1 }];
    const out = applyLyrics('[主歌]\n天空\n很藍\n', mel);
    eq(out.map(n => n.l || '·').join(''), '··天·空很藍');
  }],
  ['歌詞對齊：同音高的兩個字被當成一個長音時，切開放兩個字', () => {
    const mel = [{ s: 0, d: 2, p: 60 }, { s: 2, d: 4, p: 62 }, { s: 6, d: 1, p: 64, y: 1 }, { s: 12, d: 2, p: 60 }];
    const out = applyLyrics('一二三四\n五', mel);
    eq(out.map(n => `${n.s}${n.l || '·'}`).join(' '), '0一 2二 4三 6四 12五');
  }],
  ['旋律編輯：改長度會蓋掉後面的音、可復原；貼歌詞', () => {
    const ed = demoEditor();
    ed.doc.melody = [{ s: 0, d: 4, p: 60 }, { s: 4, d: 4, p: 62 }, { s: 8, d: 4, p: 64 }];
    ed.setNote(0, { d: 6 });
    eq(ed.doc.melody.map(n => n.s).join(','), '0,8');
    ed.undo(); eq(ed.doc.melody.length, 3);
    ed.setLyrics('一二三四');
    eq(ed.doc.melody.map(n => n.l).join(''), '一二三四');
    ed.transpose(2); eq(ed.doc.melody[0].p, 62);
    ed.transpose(4); ed.transpose(1); // +7 → 繞成 -5
    eq(ed.doc.melody[0].p, 55);
  }],
  ['和弦圖：吉他、烏克麗麗、曼陀林的常見按法排第一', () => {
    const f = (c, i) => voicings(c, i)[0].frets.map(x => (x < 0 ? 'x' : x)).join('');
    eq(f(C(0), 'guitar'), 'x32010'); eq(f(C(7), 'guitar'), '320003'); eq(f(C(2), 'guitar'), 'xx0232');
    eq(f(C(9, 'min'), 'guitar'), 'x02210'); eq(f(C(2, 'maj', 6), 'guitar'), '200232'); eq(f(C(0, 'maj', 4), 'guitar'), '032010');
    eq(f(C(0), 'ukulele'), '0003'); eq(f(C(9, 'min'), 'ukulele'), '2000'); eq(f(C(5), 'ukulele'), '2010');
    eq(f(C(7), 'mandolin'), '0023'); eq(f(C(2), 'mandolin'), '2002');
  }],
  ['移調夾：Eb Bb Cm Ab 建議夾第 3 格（C 調指法）', () => {
    const doc = { beats: new Array(64).fill(0), chords: [[3, 'maj'], [10, 'maj'], [0, 'min'], [8, 'maj']].map(([root, q], i) => ({ b: i * 16, root, q, bass: null })) };
    eq(capoSuggestions(doc)[0].capo, 3);
  }],
  ['影音連結：從分享文字找出網址並辨識平台', () => {
    const a = parseMediaLink('推薦這首 https://youtu.be/abcDEF12345?si=x 很好聽');
    eq(a.platform + ' ' + a.url, 'youtube https://www.youtube.com/watch?v=abcDEF12345');
    eq(parseMediaLink('https://www.youtube.com/shorts/abcDEF12345').videoId, 'abcDEF12345');
    eq(parseMediaLink('https://music.youtube.com/watch?v=abcDEF12345').platform, 'ytmusic');
    eq(parseMediaLink('https://www.bilibili.com/video/BV1xx411c7mD').platformName, 'Bilibili');
    eq(parseMediaLink('https://open.spotify.com/track/1').drm, true);
    eq(parseMediaLink('沒有網址'), null);
  }],
  ['螢幕錄影：剪掉前後的靜音', () => {
    const sr = 1000, x = new Float32Array(10 * sr);
    for (let i = 3 * sr; i < 8 * sr; i++) x[i] = Math.sin(i / 3) * 0.5;
    const [a, b] = trimSilence(x, sr);
    eq(Math.abs(a - 2.7 * sr) <= 60 && Math.abs(b - 8.3 * sr) <= 60, true);
  }],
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
  ['鋼琴伴奏三種程度：音不重疊、左手在右手下方、低音是和弦音', () => {
    const ed = demoEditor();
    ed.doc.melody = [{ s: 0, d: 4, p: 64 }, { s: 4, d: 2, p: 62 }, { s: 6, d: 1, p: 60 }, { s: 8, d: 8, p: 67 }, { s: 36, d: 4, p: 69 }];
    ed.setChord(8, C(5, 'maj', 9)); // F/A
    for (const lv of ['easy', 'mid', 'hard']) {
      const a = arrangePiano(pianoSource(ed), lv);
      for (const hand of [a.rh, a.lh]) hand.forEach((n, i) => { if (i && n.s < hand[i - 1].s + hand[i - 1].d) throw new Error(lv + ' 音重疊'); });
      for (const x of a.lh) {
        const r = a.rh.find(y => y.s <= x.s && x.s < y.s + y.d);
        if (r && Math.max(...x.ps) >= Math.min(...r.ps)) throw new Error(lv + ' 左手高過右手');
        const tones = chordTones(ed.chordAt(Math.floor(x.s / 4)));
        if (!x.ps.every(p => tones.includes(p % 12))) throw new Error(lv + ' 左手不是和弦音');
      }
      // 旋律一定在右手最上面
      const top = a.rh.find(n => n.s === 8);
      eq(Math.max(...top.ps) % 12, 7);
    }
    // 轉位：F/A 的第一個低音是 A
    const lh = arrangePiano(pianoSource(ed), 'mid').lh.find(n => n.s === 32);
    eq(lh.ps[0] % 12, 9);
  }],
  ['鋼琴譜 MusicXML：兩個譜表的每小節長度正確', () => {
    const ed = demoEditor();
    ed.doc.melody = [{ s: 2, d: 7, p: 72 }, { s: 14, d: 6, p: 71 }];
    const xml = toPianoXML(ed, 'demo', arrangePiano(pianoSource(ed), 'hard'), '高級');
    const measures = xml.split('<measure ').slice(1);
    eq(measures.length, 16);
    for (const m of measures) {
      for (const staff of [1, 2]) {
        let sum = 0;
        for (const n of m.split('<note>').slice(1)) {
          if (n.startsWith('<chord/>') || !n.includes(`<staff>${staff}</staff>`)) continue;
          sum += +n.match(/<duration>(\d+)<\/duration>/)[1];
        }
        eq(sum, 16);
      }
    }
  }],
  ['MIDI：檔頭、音軌數、第一個音的時間跟著原曲拍點', () => {
    const beats = [1.5, 2, 2.5, 3];
    const m = toMidi([{ name: 'RH', notes: [{ s: 0, d: 4, ps: [60, 64] }] }], beats);
    eq(String.fromCharCode(...m.slice(0, 4)), 'MThd');
    eq(m[11], 2); // 速度軌 + 1 個音軌
    // 開頭 1.5 秒用一拍（480 tick）表示：第一個音從 tick 480 開始
    const tr = m.slice(14 + 8 + ((m[18] << 24) | (m[19] << 16) | (m[20] << 8) | m[21]));
    const i = tr.indexOf(0x90);
    eq(((tr[i - 2] & 0x7f) << 7) | tr[i - 1], 480);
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
