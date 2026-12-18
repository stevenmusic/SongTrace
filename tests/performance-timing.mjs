import assert from 'node:assert/strict';
import { Editor } from '../js/model/project.js';
import { rangeMidi, scoreXml } from '../js/ui/score-export.js';
import { attachVocalReleases, measuredVocalRelease } from '../js/analysis/performance-timing.js';

const beats=Array.from({length:16},(_,i)=>i*.5);
const notes=[{s:0,d:4,p:60,onset:0,onsetGrid:0},{s:4,d:4,p:62,onset:.5,onsetGrid:4}];
const rate=100, contour=(fn)=>({rate,data:Array.from({length:250},(_,i)=>String.fromCharCode(256+10*fn(i))).join('')});
const stable=contour(i=>i<42?60:i>=50&&i<107?62:0);
const acoustic=attachVocalReleases(notes,beats,stable);
assert.deepEqual(acoustic.map(n=>n.release),[.42,1.07]);
assert.deepEqual(acoustic.map(({s,d,p})=>({s,d,p})),notes.map(({s,d,p})=>({s,d,p})));
assert.equal(notes[0].release,undefined,'Do not mutate the score notes');
assert.equal(measuredVocalRelease({...acoustic[0],d:3},beats),null);
assert.equal(measuredVocalRelease({...acoustic[0],p:61},beats),null);
assert.equal(measuredVocalRelease({...acoustic[0],s:1},beats),null);
const same=notes.map(n=>({...n,p:60}));
assert.equal(attachVocalReleases(same,beats,stable)[0].release,undefined,'Do not interpret nearby same-pitch reattacks as vowel endings');
assert.equal(attachVocalReleases(notes,beats,contour(i=>i===42?0:60))[0].release,undefined,'One missing frame is not a release');
assert.equal(attachVocalReleases([{...notes[0],i:1}],beats,stable)[0].release,undefined);

const create=melody=>new Editor({doc:{beats,bars:[0,4,8,12],beatsPerBar:4,bpm:120,
  key:{tonic:'C',mode:'major'},sections:[{id:'s',startBar:0,endBar:4}],chords:[],melody}});
function events(input) {
  const b=Buffer.from(input);
  const start=14+8+b.readUInt32BE(18)+8, out=[];
  let pos=start,time=0;
  const vlq=()=>{let x=0,v;do{v=b[pos++]; x=(x<<7)|(v&127);}while(v&128);return x;};
  while(pos<b.length){
    time+=vlq();const code=b[pos++];
    if(code===0xff){if(b[pos++]===0x2f)break;const n=vlq();pos+=n;}
    else if((code&0xf0)===0xc0)pos++;
    else {const pitch=b[pos++];pos++;out.push([code,pitch,time]);}
  }
  return out;
}
const original=create(notes), withRelease=create(acoustic);
assert.deepEqual(rangeMidi(original,'X',1,4),rangeMidi(withRelease,'X',1,4),'Default MIDI must stay unchanged');
assert.equal(scoreXml(original,{label:'X',from:1,to:1}),scoreXml(withRelease,{label:'X',from:1,to:1}),'MusicXML must stay on-grid');
const midi=(ed,from=1,to=4)=>events(rangeMidi(ed,'X',from,to,false,'','auto',true));
assert.deepEqual(midi(withRelease),[[0x90,60,0],[0x80,60,403],[0x90,62,480],[0x80,62,1027]]);
assert.deepEqual(midi(original),[[0x90,60,0],[0x80,60,480],[0x90,62,480],[0x80,62,960]]);
const edited=create([{...acoustic[0],d:3},acoustic[1]]);
assert.deepEqual(midi(edited)[1],[0x80,60,360]);
const crossing=create([{s:14,d:2,p:63,onset:1.75,onsetGrid:14,release:2.15,releaseStart:14,releaseEnd:16,releasePitch:63},{s:17,d:2,p:65}]);
assert.deepEqual(midi(crossing,1,1).at(-1),[0x80,63,1920],'Do not extend beyond the selected measure');
console.log('Performed MIDI preserves verified release and guards score, edit and selection boundaries.');
