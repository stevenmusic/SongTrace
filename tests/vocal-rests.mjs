import assert from 'node:assert/strict';
import { Editor } from '../js/model/project.js';
import { toMusicXML } from '../js/export/musicxml.js';
import { extractMelody, notesFromTrack, VOCAL_RESTS, preserveVocalRests } from '../js/analysis/melody.js';
const rate=100,beats=[0,.5,1,1.5,2];
const pitch=new Float32Array(200),strength=new Float32Array(200);
for (const [a,b,p] of [[13,25,60],[39,75,62],[100,126,65]]){
  pitch.fill(p,a,b);strength.fill(1,a,b);
}
const feat={salience:[],pitchTrack:{pitch,strength},onsetRate:rate,tuning:0,syllables:[],fromVocals:true,vocalDominant:true};
const baseline=notesFromTrack(feat.pitchTrack,rate,beats,0,{syllables:[]});
const clear=extractMelody(feat,beats);
assert.equal(baseline[0].s,1);assert.equal(baseline[0].d,2); // old fill obliterates tick 2 rest
assert.equal(clear[0].d,1);
assert.equal(clear[1].s,baseline[1].s);
assert.deepEqual(clear.map(n=>n.s),baseline.map(n=>n.s));
assert.deepEqual(clear.map(n=>n.p),baseline.map(n=>n.p));
assert.deepEqual(extractMelody({...feat,vocalDominant:false},beats),baseline);
assert.equal(preserveVocalRests({...feat,fromVocals:false}),false);
VOCAL_RESTS.preserveClearGaps=false;
assert.deepEqual(extractMelody(feat,beats),baseline);
VOCAL_RESTS.preserveClearGaps=true;
console.log('PASS isolated vocal breath preserved, mixed/legacy path unchanged, attacks and pitches unchanged');

const score=notes=>new Editor({doc:{beats,bpm:120,beatsPerBar:4,bars:[0,4],chords:[{b:0,root:0,q:'maj',bass:null}],
 key:{tonic:'C',mode:'major'},sections:[],melody:notes}});
const xml=toMusicXML(score(clear),'Breath');
const notes=[...xml.matchAll(/<note>(.*?)<\/note>/gs)].map(m=>m[1]);
const first=notes.findIndex(x=>x.includes('<pitch>'));
assert(notes[first+1].includes('<rest/>'),'export prints the preserved breath as a rest');
console.log('PASS MusicXML retains the detected rest');
