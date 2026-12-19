import assert from 'node:assert/strict';
import {arrangePiano} from '../js/theory/piano.js';
import {pianoPhrases,choosePhraseLeft} from '../js/arrange/piano-phrase.js';

const n=(s,d,p)=>({s,d,p});
const chord=(root=0,q='maj',bass=null)=>({root,q,bass});
const make=(melody,chords=[chord(),chord(7,'7',11)],bpm=99)=>({
  bars:chords.map((_,i)=>({start:4*i,end:4*i+4})),
  changes:chords.map((_,i)=>4*i),chordAt:i=>chords[Math.floor(i/4)],
  beatsPerBar:4,bpm,melody
});
const rapid=[n(0,4,64),n(4,2,64),n(6,2,68),n(8,2,71),n(10,4,68)];
assert.ok(pianoPhrases(rapid).busy(6));
assert.ok(!pianoPhrases(rapid).busy(12));
assert.ok(!pianoPhrases([n(0,1,72),n(2,1,74)]).busy(2),'two staccato notes are not a run');
assert.ok(!pianoPhrases([n(0,12,72)]).finalTail,'a single note is not evidence of a closing phrase');
const clean=n(10,6,72);
assert.deepEqual(pianoPhrases([n(6,4,74),clean,n(20,2,74)]).landing(0,16),{s:10,e:16,p:72,last:false});
assert.equal(pianoPhrases([n(6,4,74),clean,n(17,2,74)]).landing(0,16),null,'no breath, no hold');
const src=make(rapid);
const out=arrangePiano(src,'hard');
assert.ok(!out.lh.some(x=>x.s===6),'skip the offbeat accompaniment during the rapid run');
assert.ok(out.lh.some(x=>x.s===12),'resume the pattern after the run');
assert.deepEqual(out.rh.find(x=>x.s===4)?.ps,[64],'do not thicken the run itself');
assert.equal(out.lh.find(x=>x.s===16)?.ps[0]%12,11,'next chord keeps the specified slash bass');

const settled=make([n(0,4,72),n(4,8,76)],[chord(),chord(5)]);
const tail=arrangePiano(settled,'hard');
assert.equal(tail.rh.filter(x=>x.s>=12&&x.s<16).length,0,'the final note rests for the remainder of its harmony');
assert.ok(tail.rh.some(x=>x.s===16),'an explicit following harmony can still have an outro');
assert.deepEqual(tail.rh.slice(0,2).map(x=>[x.s,x.d,x.ps.at(-1)]),[[0,4,72],[4,8,76]]);

const bass=(s,d,p)=>({s,d,ps:[p]});
const segs=[{s:0,e:8,barTick:0},{s:8,e:16,barTick:0},{s:16,e:24,barTick:16}];
const base=[bass(0,2,36),bass(2,2,39),bass(4,4,43),bass(8,8,47),bass(16,4,45),bass(20,4,43)];
const shaped=[bass(0,8,36),base[3],bass(16,8,45)];
assert.deepEqual(choosePhraseLeft(segs,base,shaped),[...base.slice(0,4),shaped.at(-1)],
  'fall back only at the 11-semitone jump and keep the other simplification');
console.log('Piano phrases: keep runs light, keep the written bass, respect real rests, keep the outro and reject a new jump.');
