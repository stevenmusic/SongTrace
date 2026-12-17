// Targeted slide regression. Hand-specified synthetic truth, not human-labelled
// recordings: pitch-track cases bypass extraction; waveform cases use FFT,
// production melody extraction and vocal phrasing. A fixed beat grid avoids
// attributing tempo errors to slide segmentation.
import assert from 'node:assert/strict';
import { computeFeatures } from '../js/analysis/dsp.js';
import { extractMelody } from '../js/analysis/melody.js';
import { refineVocals } from '../js/analysis/phrasing.js';

const rate = 100, sr = 22050, beats = [0,.5,1,1.5,2,2.5,3];
const read = notes => notes.map(({ p, s, d }) => [p,s,d]);
const cases = [
  ['fast scoop', [[.25,.36,60,62],[.36,.875,62]], [[62,2,5]]],
  ['slow scoop', [[.25,.55,60,62],[.55,1,62]], [[62,2,6]]],
  ['three-semitone scoop', [[.25,.71,60,63],[.71,1.25,63]], [[63,2,8]], true],
  ['descending scoop', [[.25,.56,64,62],[.56,1,62]], [[62,2,6]]],
  ['falling release', [[.25,.75,64],[.75,1.15,64,61]], [[64,2,7]], true],
  ['stable step sequence', [[.25,.5,60],[.5,.75,61],[.75,1.25,62]], [[60,2,2],[61,4,2],[62,6,4]], true],
  ['stable melisma', [[.25,.5,60],[.5,.75,62],[.75,1.25,63]], [[60,2,2],[62,4,2],[63,6,4]], true],
  ['vibrato', [[.25,1,62,62,.56]], [[62,2,6]]],
  ['wide vibrato', [[.25,1,62,62,.95]], [[62,2,6]]],
  ['two stable notes joined by a short slide', [[.25,.5,60],[.5,.625,60,62],[.625,1,62]], [[60,2,2],[62,4,4]]],
];
const pitchAt = (a,b,p,q,v,t) => p + (q-p) * (t-a)/(b-a) + v * Math.sin(2*Math.PI*6*t);
const contour = segments => {
  const pitch = new Float32Array(2*rate), strength = new Float32Array(2*rate);
  for (const [a,b,p,q=p,v=0] of segments) for (let i=Math.round(a*rate);i<Math.round(b*rate);i++) {
    pitch[i] = pitchAt(a,b,p,q,v,i/rate); strength[i]=1;
  }
  return {salience:[],pitchTrack:{pitch,strength},onsetRate:rate,tuning:0,fromVocals:true,syllables:[]};
};
const spectrum = segments => {
  const x = new Float32Array(sr*2), attack = segments[0][0], finish = segments.at(-1)[1];
  let phase=0;
  for (const [a,b,p,q=p,v=0] of segments) for (let i=Math.round(a*sr);i<Math.round(b*sr);i++) {
    const t = i/sr, f = 440 * 2**((pitchAt(a,b,p,q,v,t)-69)/12);
    phase += 2*Math.PI*f/sr;
    x[i] = (.47*Math.sin(phase)+.2*Math.sin(2*phase)+.1*Math.sin(3*phase)+.06*Math.sin(4*phase))
      * Math.max(0,Math.min(1,(t-attack)/.016,(finish-t)/.023));
  }
  return computeFeatures(x,sr,()=>{},{melody:true,vocals:x});
};
const scale = new Set(Array.from({length:12},(_,i)=>i));
const inspect = (feat, full) => {
  const notes = extractMelody(feat,beats);
  return read(full ? refineVocals(feat,beats,[0,4],notes,()=>scale) : notes);
};
let matches = 0, count=0;
function check(name, actual, expected) {
  count++;
  try { assert.deepEqual(actual,expected); matches++; }
  catch (e) {
    if (!process.argv.includes('--diagnose')) throw e;
    console.log(name, 'actual', JSON.stringify(actual), 'expected', JSON.stringify(expected));
  }
}
for (const [name,segments,expected,waveform] of cases) {
  check('pitch track: '+name,inspect(contour(segments),false),expected);
  if (waveform) check('waveform: '+name,inspect(spectrum(segments),true),expected);
}
console.log(`Slide segmentation: ${matches}/${count} exact annotated synthetic cases`);
