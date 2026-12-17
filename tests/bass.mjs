import assert from 'node:assert/strict';
import { trackBass } from '../js/analysis/bass.js';
import { Editor } from '../js/model/project.js';
import { toMidi } from '../js/export/midi.js';

const beats = [0, .5, 1, 1.5, 2, 2.5];
const signal = new Float32Array(22050 * 3);
assert.deepEqual(trackBass(signal, beats), []);
assert.deepEqual(trackBass(signal, []), []);
for (let i = 0; i < signal.length; i++) {
  const t = i / 22050;
  const a = 2 * Math.PI * (t < 1 ? 55 : 73.416) * t;
  signal[i] = 0.3 * Math.sin(a) + 0.35 * Math.sin(2 * a);
}
const bassNotes = trackBass(signal, beats, [[2, 3]]);
assert.deepEqual(bassNotes.map(n => n.p), [33, 38]);
assert.ok(bassNotes.every(n => n.s + n.d <= 16 && n.d > 0));
const doc = { beats, bars: [0, 4], beatsPerBar: 4, key: {tonic:'G',mode:'major'}, chords: [], sections: [], bassNotes };
const ed = new Editor({ doc });
ed.transpose(2);
assert.deepEqual(ed.doc.bassNotes.map(n => n.p), [35, 40]);
ed.undo();
assert.deepEqual(ed.doc.bassNotes.map(n => n.p), [33, 38]);
const data = toMidi([{ name: 'Bass', program: 33, channel: 1, notes: bassNotes.map(n => ({ ...n, ps: [n.p] })) }], beats);
assert.equal(Buffer.from(data.slice(0,4)).toString(), 'MThd');
assert.ok(Buffer.from(data).includes(Buffer.from([0xc1,33])));
console.log('Bass checks passed');
