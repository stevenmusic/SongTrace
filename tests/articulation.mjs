import assert from 'node:assert/strict';
import {refineBoundaries} from '../js/analysis/boundaries.js';
import {rangeMidi} from '../js/ui/score-export.js';
import {Editor} from '../js/model/project.js';

const sr=16000, rate=100;
function perform(melody,pitch,gain,beat=.8){
  const beats=Array.from({length:5},(_,i)=>i*beat);
  let phase=0;
  const audio=Float32Array.from({length:4*beat*sr},(_,i)=>{
    phase+=2*Math.PI*440*2**((pitch(i/sr)-69)/12)/sr;
    return gain(i/sr)*Math.sin(phase);
  });
  const f0={rate,pitch:Float32Array.from({length:4*beat*rate},(_,i)=>pitch(i/rate)),
    confidence:new Float32Array(4*beat*rate).fill(.98)};
  return refineBoundaries({beats,melody},f0,audio,sr,false);
}
const hinted=[{s:1,d:3,p:57,cuts:[1]}];
const dip=t=>Math.exp(-(((t-.4)/.033)**2));
const vowel=t=>57-.38*dip(t),gain=t=>.24-.14*dip(t);
const repeated=perform(hinted,vowel,gain);
assert.deepEqual(repeated.map(n=>[n.s,n.d,n.onsetGrid]),[[1,1,1],[2,2,2]]);
assert.equal(perform(hinted,()=>57,()=>.22).length,1);
assert.equal(perform([{s:1,d:3,p:57}],vowel,gain).length,1);
assert.deepEqual(hinted[0].cuts,[1]);
const adjacent=[{s:0,d:3,p:57},{s:3,d:2,p:66}];
const shifted=perform(adjacent,t=>t<.8?57:66,()=>.2);
assert.deepEqual(shifted.map(n=>[n.s,n.d]),[[0,4],[4,1]]);
assert.equal(adjacent[1].s,3);
const ed=new Editor({doc:{beats:[0,.8,1.6,2.4,3.2],bars:[0],beatsPerBar:4,bpm:75,
  key:{tonic:'C',mode:'major'},chords:[],sections:[],melody:[{...repeated[1],onset:.435}]}});
const midi=()=>Buffer.from(rangeMidi(ed,'test',1,1,false,'','auto',true));
const measured=midi();
ed.doc.melody[0].onset=.4;
assert.notDeepEqual(measured,midi());
ed.doc.melody[0].s=3;
ed.doc.melody[0].onset=.49;
const edited=midi();
delete ed.doc.melody[0].onset;
assert.deepEqual(edited,midi());
console.log('PASS short repeat, sustained vowel, one-tick boundary and edited MIDI timing');

const sustained=[{s:0,d:4,p:57}];
const bend=t=>57+3*Math.max(0,1-Math.abs(t-.3)/.07);
assert.equal(perform(sustained,bend,()=>.2).length,1);
assert.equal(perform(sustained,t=>57+.6*Math.sin(32*t),()=>.2).length,1);
const plateau=t=>t>=.2&&t<.4?60:57;
const split=perform(sustained,plateau,()=>.2);
assert.deepEqual(split.map(n=>[n.s,n.d,n.p]),[[0,1,57],[1,1,60],[2,2,57]]);
assert.equal(perform([{...sustained[0],l:'字'}],plateau,()=>.2).length,1);
assert.equal(perform([{...sustained[0],i:true}],plateau,()=>.2).length,1);
console.log('PASS brief slide, vibrato, stable interior pitch, lyric and instrument guards');
