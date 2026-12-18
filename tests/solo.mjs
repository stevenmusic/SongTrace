import assert from 'node:assert/strict';
import {Editor} from '../js/model/project.js';
import {soloMelody} from '../js/arrange/solo.js';
import {arrangeGuitarSolo,arrangeGuitarTab} from '../js/arrange/guitar-tab.js';
import {pianoSource} from '../js/theory/piano.js';
import {toGuitarTabXML} from '../js/export/guitar-tab-xml.js';
import {part} from '../js/ui/rehearsal.js';

const doc={bpm:120,key:{tonic:'C',mode:'major'},beatsPerBar:4,bars:[0,4,8],beats:Array.from({length:13},(_,i)=>i/2),
 sections:[],chords:[{b:0,root:0,q:'maj'},{b:4,root:2,q:'maj',bass:6}],
 melody:[{s:0,p:64,d:2},{s:2,p:66,d:1},{s:3,p:64,d:1},{s:6,p:71,d:2,i:1},{s:16,p:64,d:4,i:1},{s:32,p:67,d:4}]};
const ed=new Editor({doc});
const lead=soloMelody(doc);
assert.deepEqual(lead.map(n=>n.s),[0,2,3,16,32]);
assert.deepEqual(pianoSource(ed).melody,lead);
const g=arrangeGuitarSolo(doc);
assert.deepEqual(g.filter(n=>!n.thumb).map(n=>n.p),lead.map(n=>n.p));
assert.deepEqual(g.filter(n=>n.thumb).map(n=>[n.s,n.p%12]),[[0,0],[16,6]]);
assert(g.every(n=>!n.technique));
const xml=toGuitarTabXML(ed,'solo',g);
assert(!/hammer-on|pull-off|<slide|<fingering/.test(xml));
assert.match(xml,/<voice>2<\/voice>/);
const ctx={ed,instrumentTakes:{}};
for(const mode of ['guitar','piano']){
 ctx.instrumentTakes[mode]={original:{events:[{t:0,d:.4,p:99}]}};
 const p=part(ctx,mode);
 assert(!p.detected&&!p.canSwitch&&!p.notes.some(n=>n.p===99));
 assert(p.notes.some(n=>n.s===16));
}
const pair=kind=>arrangeGuitarTab([{s:0,d:1,p:77},{s:1,d:1,p:79,transition:{from:0,to:1,delta:2,kind}}]);
assert.equal(pair('attack')[1].technique,null);
assert.equal(pair('glide')[1].technique,'slide');
assert.equal(pair('legato')[1].technique,'hammer-on');
console.log('PASS voice priority, instrumental bar, solo bass and acoustic technique hints');

const held={...doc,key:{tonic:'A',mode:'major'},
 melody:[{s:0,d:12,p:66},{s:20,d:2,p:61}],
 chords:[{b:0,root:9,q:'maj'},{b:1,root:2,q:'maj',bass:6},{b:4,root:4,q:'7'},{b:5,root:null,q:null}]};
const solo=arrangeGuitarSolo(held);
assert.deepEqual(solo.filter(n=>n.thumb).map(n=>[n.s,n.p%12]),[[0,9],[4,6],[16,4]]);
assert(solo.every(n=>n.capo===2&&!n.technique));
assert(solo.filter(n=>!n.thumb).every(n=>n.fret===0));
for(const n of solo)assert.equal(n.p,[0,64,59,55,50,45,40][n.string]+n.capo+n.fret);
const score=toGuitarTabXML(new Editor({doc:held}),'solo',solo);
assert.equal(score.match(/<harmony>/g).length,3);
assert.match(score,/<capo>2<\/capo>/);
assert.ok(score.includes('<transpose number="1"><diatonic>1</diatonic><chromatic>2</chromatic><octave-change>-1</octave-change></transpose>'));
assert.match(score,/<fifths>1<\/fifths>/);
assert.match(score,/<root-step>G<\/root-step>/);
assert(!/hammer-on|pull-off|<slide|<fingering/.test(score));
console.log('PASS capo shapes, open strings, independent bass during sustains and rests');
