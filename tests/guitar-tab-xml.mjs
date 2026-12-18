import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {arrangeGuitarTab} from '../js/arrange/guitar-tab.js';
import {toGuitarTabXML} from '../js/export/guitar-tab-xml.js';
const doc={key:{tonic:'C',mode:'major'},bpm:88,beatsPerBar:3,bars:[1,4,7]};
const input=[
 {s:-1,d:1,p:64},{s:0,d:1,p:64},{s:1,d:1,p:66},{s:2,d:1,p:64},
 {s:8,d:2,p:80},{s:10,d:2,p:84},{s:14,d:6,p:67},
];
const tab=arrangeGuitarTab(input);
const xml=toGuitarTabXML({doc},'Practice & TAB',tab);
assert(xml.includes('Practice &amp; TAB')&&xml.includes('<measure number="0" implicit="yes">'));
assert.equal((xml.match(/<staff-tuning /g)||[]).length,6);
for(const kind of ['hammer-on','pull-off','slide']){
 assert(xml.includes(`<${kind} number="1" type="start">`),kind);
 assert(xml.includes(`<${kind} number="1" type="stop">`),kind);
}
assert(xml.includes('<tied type="start"/>')&&xml.includes('<tied type="stop"/>'));
assert.equal(xml.match(/<fret>/g).length,input.length+1);
assert.throws(()=>toGuitarTabXML({doc},'Bad',arrangeGuitarTab([{s:0,d:1,p:35}])));
if(process.argv[2])writeFileSync(process.argv[2],xml);
console.log('PASS guitar TAB score: tuning, paired techniques, pickup, rests, cross-bar ties');
for(const m of xml.matchAll(/<measure [^>]+>([\s\S]*?)<\/measure>/g)) {
 const [staff,backup,tab]=m[1].split(/<backup><duration>(\d+)<\/duration><\/backup>/);
 const durations=s=>Array.from(s.matchAll(/<duration>(\d+)<\/duration>/g),x=>+x[1]);
 assert.deepEqual(durations(staff),durations(tab));
 assert.equal(durations(staff).reduce((a,b)=>a+b,0),+backup);
 const oct=s=>Array.from(s.matchAll(/<octave>(\d+)<\/octave>/g),x=>+x[1]);
 assert.deepEqual(oct(staff),oct(tab).map(o=>o+1));
}
assert(xml.includes('<transpose number="1"><diatonic>0</diatonic><chromatic>0</chromatic><octave-change>-1</octave-change></transpose>'));
