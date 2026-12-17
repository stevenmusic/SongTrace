import assert from 'node:assert/strict';
import {Editor} from '../js/model/project.js';
import {writeProgression} from '../js/model/studio.js';
import {toMusicXML} from '../js/export/musicxml.js';
import {rangeMidi} from '../js/ui/score-export.js';
import {scorePDF} from '../js/export/score-pdf.js';

const ed=new Editor({doc:{beats:Array.from({length:16},(_,i)=>i/2),bars:[0,4,8,12],beatsPerBar:4,
  bpm:120,key:{tonic:'G',mode:'major'},sections:[{id:'v',label:'Verse',startBar:0,endBar:4}],
  melody:[{s:14,d:4,p:62},{s:18,d:2,p:63,l:'晴 & 雨'},{s:31,d:2,p:65}],
  bassNotes:[{s:16,d:4,p:35}],chords:[{b:0,root:7,q:'maj',bass:null}]}});
writeProgression(ed,4,'B7(♭9) - D/F# -');
assert.equal(ed.chordAt(8).root,7);
assert.equal(ed.chordAt(6).bass,6);
const opts={from:2,to:2};
const xml=toMusicXML(ed,'樂譜 <1>',opts);
assert.ok(xml.includes('樂譜 &lt;1&gt;')&&xml.includes('晴 &amp; 雨'));
assert.match(xml,/<step>D<\/step><alter>1<\/alter>/);
assert.match(xml,/<measure number="2">/);
assert.equal((xml.match(/<measure /g)||[]).length,1);
assert.ok(!xml.includes('<tie '));
assert.equal([...xml.matchAll(/<duration>(\d+)<\/duration>/g)].reduce((n,m)=>n+Number(m[1]),0),16);
assert.ok(!toMusicXML(ed,'X',{...opts,lyrics:false}).includes('<lyric'));
assert.throws(()=>toMusicXML(ed,'X',{from:4,to:1}));
const midi=Buffer.from(rangeMidi(ed,'X',2,2,true));
assert.equal(midi.readUInt16BE(10),3);
assert.ok(midi.includes(Buffer.from([0x91,35])));
assert.throws(()=>rangeMidi(ed,'X',4,1));
assert.throws(()=>rangeMidi(ed,'X',4,4));
assert.throws(()=>writeProgression(ed,0,'C ???'));
assert.throws(()=>writeProgression(ed,15,'C D'));
ed.undo();assert.equal(ed.doc.chords.length,1);
assert.throws(()=>scorePDF([]));
console.log('Export and progression tests passed');
