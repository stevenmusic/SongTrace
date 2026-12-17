import assert from 'node:assert/strict'
import {arrangePiano} from '../js/theory/piano.js'
import {NC} from '../js/theory/chord.js'
for(const beatsPerBar of [3,4]){
 const section={label:'Chorus'}
 const src={beatsPerBar,bpm:80,melody:[],changes:[2,beatsPerBar,2*beatsPerBar],
 bars:Array.from({length:4},(_,i)=>({start:i*beatsPerBar,end:(i+1)*beatsPerBar,section,progress:i/3})),
 chordAt:t=>t<2?{root:2,q:'maj',bass:6}:t<beatsPerBar?{root:7,q:'maj'}:t<2*beatsPerBar?NC:{root:4,q:'m7'}}
 for(const level of ['easy','mid','hard']) for(const feel of ['auto','space','flow']){
 const a=arrangePiano(src,level,feel)
 assert.deepEqual(a,arrangePiano(src,level,feel))
 assert.equal(a.lh[0].ps[0]%12,6)
 assert.equal(a.lh.find(n=>n.s===8).ps[0]%12,7)
 let end=0
 for(const n of a.lh){
 assert.ok(n.s>=end&&n.d>0&&n.v>0&&n.v<128)
 end=n.s+n.d
 assert.ok(end<=4*beatsPerBar||n.s>=8*beatsPerBar)
 assert.ok(!a.rh.some(m=>m.s<end&&n.s<m.s+m.d&&Math.min(...m.ps)<=n.ps[0]))
 }
 }
 const count=(feel)=>arrangePiano(src,'mid',feel).lh.length
 assert.ok(count('space')<count('flow'))
 const sparse=count('auto')
 src.melody=Array.from({length:16*beatsPerBar},(_,s)=>({s,d:1,p:64+s%2}))
 assert.ok(count('auto')<sparse)
}
console.log('Left hand passed')
