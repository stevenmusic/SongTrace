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
assert.deepEqual(g.map(n=>n.p),lead.map(n=>n.p));
assert.equal(g[0].thumbNote.p%12,0);
assert.equal(g[3].thumbNote.p%12,6);
for(const n of g)if(n.thumbNote){
 const b=n.thumbNote;
 assert(b.string>n.string&&b.p<n.p);
 assert(!b.finger||b.finger!==n.finger);
}
assert.match(toGuitarTabXML(ed,'solo',g),/<chord\/>/);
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
