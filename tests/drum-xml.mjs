import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {quantizedDrums,toDrumXML} from '../js/export/drum-xml.js';
const doc={beats:Array.from({length:8},(_,i)=>i*.8),bpm:75,bars:[1,4,7],beatsPerBar:3,meter:{needsReview:true}};
const events=[{t:0,type:'kick'},{t:.8,type:'kick'},{t:.8,type:'snare'},{t:.8,type:'cymbal'},{t:.81,type:'snare'},{t:1.4,type:'tom'}];
assert.deepEqual([...quantizedDrums(doc,events).get(4)],['kick','snare','cymbal']);
const xml=toDrumXML(doc,'Test & Drums',events);
assert.equal((xml.match(/<chord\/>/g)||[]).length,2);
assert.equal((xml.match(/<instrument id=/g)||[]).length,5);
assert(xml.includes('<measure number="0" implicit="yes">')&&xml.includes('<beats>3</beats>')&&xml.includes('<notehead>x</notehead>'));
for(const [index,m] of [...xml.matchAll(/<measure [^>]+>([\s\S]*?)<\/measure>/g)].entries()){
 const duration=[...m[1].matchAll(/<note>(?!<chord\/>)[\s\S]*?<duration>(\d+)<\/duration>[\s\S]*?<\/note>/g)].reduce((sum,x)=>sum+Number(x[1]),0);
 assert.equal(duration,index?12:4);
}
assert.throws(()=>toDrumXML({...doc,beats:[0,0]},'Invalid',events));
if(process.argv[2])writeFileSync(process.argv[2],xml);
console.log('PASS drum notation: grid, pickup, concurrent hits and dedup');
