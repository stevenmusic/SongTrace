// 把合成歌曲的正確和弦寫成 MusicXML（模擬「你打的譜」）
import { Editor } from '../js/model/project.js';
import { toMusicXML } from '../js/export/musicxml.js';
import { defaultKey } from '../js/theory/notes.js';

export function referenceXML(spec, song) {
  const n = song.perBeat.length;
  const chords = [];
  song.perBeat.forEach((c, b) => {
    const prev = chords[chords.length - 1];
    const cur = c ? { root: c.root, q: c.q, bass: c.bass } : { root: null, q: null, bass: null };
    if (!prev || prev.root !== cur.root || prev.q !== cur.q || prev.bass !== cur.bass) chords.push({ b, ...cur });
  });
  const doc = {
    beats: song.beats, bpm: spec.bpm, beatsPerBar: song.beatsPerBar,
    bars: song.barStarts, chords, key: defaultKey(0, 'major'),
    melody: (song.notes || []).map(({ s, d, p }) => ({ s, d, p })),
    sections: song.sections.map((s, i) => ({ id: 's' + i, label: s.label, group: s.label, startBar: s.startBar, endBar: s.endBar, key: null })),
  };
  return toMusicXML(new Editor({ id: 'ref', doc, original: doc }, null), spec.name);
}
