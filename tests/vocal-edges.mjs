import assert from 'node:assert/strict';
import {refineBoundaries} from '../js/analysis/boundaries.js';

const beats=[0,.5,1,1.5,2],sr=16000;
function first({on=.43,stable=.51,off=.95,lead=55.5,exposed=false,locked=false}={}){
  const p=t=>t<on||t>=off?0:t<stable?lead:57;
  const f0={rate:100,pitch:Float32Array.from({length:200},(_,i)=>p(i/100)),
    confidence:new Float32Array(200).fill(.95)};
  let phase=0;
  const audio=Float32Array.from({length:sr*2},(_,i)=>{
    const key=p(i/sr);
    if(!key)return 0;
    phase+=2*Math.PI*440*2**((key-69)/12)/sr;
    return .2*Math.sin(phase);
  });
  const melody=[{s:4,d:4,p:57},{s:10,d:2,p:62}];
  if(locked)melody[0].l=1;
  return refineBoundaries({beats,melody},f0,audio,sr,exposed)[0];
}

const approach=first();
assert.ok(Math.abs(approach.onset-.43)<.015);
assert.deepEqual([approach.s,approach.d,approach.p],[4,4,57]);
assert.ok(first({lead:50}).onset>=.49,'Do not borrow an unrelated pitch');
assert.equal(first({locked:true}).onset,undefined);
const tail={on:.5,stable:.5,off:1.065};
assert.equal(first(tail).d,5,'Continuous tail across a tick');
assert.equal(first({...tail,off:1.02}).d,4,'Brief spill into a rest');
assert.equal(first({...tail,exposed:true}).d,4,'Preserve exposed vocal rests');
assert.equal(first({...tail,locked:true}).d,4);
console.log('PASS voiced approaches and short continuous tails');

