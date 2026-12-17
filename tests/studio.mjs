import assert from 'node:assert/strict';
import { readChord, revise } from '../js/model/studio.js';
import { Editor } from '../js/model/project.js';
import { spellMelody, chordParts } from '../js/theory/chord.js';
const key={tonic:'G',mode:'major'};
for(const name of ['B7(b9)','Em7/D','D/F#','Cmaj7','Gadd9','Dm7b5','Bb7(#9,b13)','N.C.']){
  const ch=readChord(name);assert.ok(ch,name);
  assert.equal(chordParts(ch,key).text,name);
}
assert.equal(spellMelody(63,key,readChord('B7(♭9)')),'D#');
assert.equal(readChord('D/F♯').bass,6);
for(const name of ['H','Cfake','G7(x)','G#b','#','G7/','C()'])assert.equal(readChord(name),null);
const ed=new Editor({doc:{key,beats:[0,.5,1,1.5],bars:[0],beatsPerBar:4,sections:[],chords:[],melody:[{s:0,d:2,p:60,l:'字'},{s:4,d:2,p:62}]}});
for(const patch of [{s:-1},{s:15},{d:0},{p:128},{s:3}])assert.equal(revise(ed,new Set([0]),[{...ed.doc.melody[0],...patch}]),false);
assert.equal(ed.canUndo,false);
assert.ok(revise(ed,new Set([0,4]),ed.doc.melody.map(n=>({...n,s:n.s+1,p:n.p+1}))));
assert.equal(ed.doc.melody[0].l,'字');ed.undo();assert.equal(ed.doc.melody[0].s,0);ed.redo();assert.equal(ed.doc.melody[1].p,63);
console.log('Studio tests passed');
