import assert from 'node:assert/strict';
import { auditRecording, notationEdits, rawMetrics, readScore } from './mix-score-audit.mjs';
import { projectPianoGrid, toDetectedPianoXML } from '../js/export/detected-piano-xml.js';
import { toDrumXML } from '../js/export/drum-xml.js';

const doc={beats:[0,.5,1,1.5,2,2.5,3,3.5,4],beatsPerBar:4,bars:[0],bpm:120};
const piano=[
  {p:48,t:.5,d:1.75},{p:64,t:.5,d:.5},{p:64,t:1,d:.25},
  {p:67,t:1.94,d:.5},{p:72,t:2.5,d:.25},
];
const grid=projectPianoGrid(doc);
assert.deepEqual(readScore(toDetectedPianoXML(piano,grid,'test'),'piano'),[
  {key:48,t:4,d:14},{key:64,t:4,d:4},{key:64,t:8,d:2},
  {key:67,t:16,d:4},{key:72,t:20,d:2},
]);
const pianoReport=auditRecording({id:'keys',mode:'piano',doc,reference:piano,
  variants:{same:piano, release:piano.map(n=>n.p===48?{...n,d:n.d-.2}:n)},start:0,end:4,measures:2});
assert.equal(pianoReport.gridShiftsOver50ms,1);
assert.equal(pianoReport.variants.same.notation.edits,0);
assert.equal(pianoReport.variants.release.notation.resize,1);

const drums=[{t:.01,type:'kick',detail:'kick'},{t:.02,type:'cymbal',detail:'hihat'},
  {t:.03,type:'cymbal',detail:'hihat'},{t:1,type:'tom',detail:'tom'}];
const prediction=[{t:.01,type:'kick',detail:'kick'},{t:.02,type:'cymbal',detail:'cymbal'},
  {t:1.18,type:'tom',detail:'tom'},{t:1.5,type:'unsupported'}];
assert.deepEqual(readScore(toDrumXML(doc,'drums',drums),'drums'),[
  {key:'cymbal',t:0,d:0},{key:'kick',t:0,d:0},{key:'tom',t:8,d:0},
]);
const drumReport=auditRecording({id:'kit',mode:'drums',doc,reference:drums,variants:{prediction},start:0,end:2,measures:1});
assert.equal(drumReport.referenceEvents,4);
assert.equal(drumReport.referenceScoreEvents,3); // two real hats collide on one output tick
assert.equal(drumReport.variants.prediction.raw.onset.matched,2);
assert.equal(drumReport.variants.prediction.raw.detailed.matched,1);
assert.equal(drumReport.variants.prediction.raw.byDetail.hihat.reference,2);
assert.equal(drumReport.variants.prediction.notation.shift,1);
assert.equal(drumReport.variants.prediction.notation.edits,1);
assert.equal(drumReport.variants.prediction.raw.onset.predicted,4); // unsupported isn't silently discarded from raw precision
assert.equal(notationEdits([{key:'tom',t:0,d:0}],[{key:'snare',t:0,d:0}],4).replace,1);
assert.equal(rawMetrics(drums,[{t:.01,type:'kick'}],'drums').detailed,undefined);
const broad=auditRecording({id:'kit',mode:'drums',doc,reference:drums,variants:{prediction},
  start:0,end:2,measures:1,rawStart:1,rawEnd:2});
assert.equal(broad.rawReferenceEvents,1);
assert.equal(broad.referenceScoreEvents,3);
console.log('Mixed-audio audit: onset and release, tie/chord round-trip, drum classes and independent grid window passed');
