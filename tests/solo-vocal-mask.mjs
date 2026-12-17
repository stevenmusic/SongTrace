import assert from 'node:assert/strict';
import {Editor} from '../js/model/project.js';
import {computeFeatures} from '../js/analysis/dsp.js';
import {analyzeFeatures,VOCAL_MUSIC} from '../js/analysis/analyze.js';
const sr=22050, signal=new Float32Array(sr*17);
const pitches=[60,60,62,62,64,64,65,65,67,67,65,64,62,60,60,62,64,65,67,67,69,69,67,65,64,62,60,60];
for(let i=0;i<pitches.length;i++){
 const f=440*2**((pitches[i]-69)/12),start=Math.round((.2+i*.5)*sr),len=.36;
 for(let j=0;j<len*sr;j++){const t=j/sr,env=Math.min(1,t/.025,(len-t)/.035);
  signal[start+j]=env*.3*(Math.sin(2*Math.PI*f*t)+.3*Math.sin(4*Math.PI*f*t)+.2*Math.sin(6*Math.PI*f*t));
 }
}
const feat=computeFeatures(signal,sr,()=>{},{melody:true,vocals:signal});
assert.equal(feat.vocalDominant,true);
const mixed=signal.map((x,i)=>x+.20*Math.sin(2*Math.PI*110*i/sr));
const mixFeat=computeFeatures(mixed,sr,()=>{},{melody:true,vocals:signal});
assert.equal(mixFeat.vocalDominant,false,'audible accompaniment must stay on ordinary mix path');
// Controlled mask failure after genuine feature computation: simulate the
// harmonic subtraction leaving near-zero accompaniment chroma for the first half.
feat.trebleNotch=feat.trebleRaw.slice();
feat.trebleNotch.fill(0,0,Math.floor(feat.trebleNotch.length/24)*12);
VOCAL_MUSIC.preserveSolo=false;
const {doc:before}=analyzeFeatures(feat,()=>{},{melody:true});
VOCAL_MUSIC.preserveSolo=true;
const {doc:after,features}=analyzeFeatures(feat,()=>{},{melody:true});
assert(after.melody.length>before.melody.length);
assert(after.melody.some(n=>n.p===60&&n.s<8));
assert(after.noMusic.length<=before.noMusic.length);
assert.deepEqual(after.harmonicNoMusic,before.noMusic);
assert(after.chords[0].root===before.chords[0].root,'existing harmonic mask still used');
const editable=new Editor({doc:structuredClone(after)},features);
editable.realign(editable.doc);
assert.equal(editable.doc.chords[0].root,null,'editor retains accompaniment-only nonmusic mask after bar changes');
VOCAL_MUSIC.preserveSolo=false;
const a=analyzeFeatures(mixFeat,()=>{},{melody:true}).doc;
VOCAL_MUSIC.preserveSolo=true;
const b=analyzeFeatures(mixFeat,()=>{},{melody:true}).doc;
const stable = d => ({...d,sections:d.sections.map(({id,...sec})=>sec)});
assert.deepEqual(stable(a),stable(b),'ordinary mix musical result must be exactly unchanged');
console.log('PASS isolated vocal survives controlled accompaniment-mask deletion; ordinary mix unchanged',before.melody.length,'→',after.melody.length);
