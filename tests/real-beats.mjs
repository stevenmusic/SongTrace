// node tests/real-beats.mjs path/to/recording.wav path/to/annotations.json [seconds]
// Input: uncompressed 16-bit PCM WAV, any sample rate, mono or stereo.
// annotations.json: {"beats":[0.1,0.6,...],"downbeats":[0.1,2.1,...]} (seconds)
// No annotation-dependent tempo correction/time alignment; no recording is shipped.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { analyzeSignal } from '../js/analysis/analyze.js';
import { scoreBeatTimes } from './lib/beat-score.js';
import { isNC } from '../js/theory/chord.js';

const [wavPath, jsonPath, seconds] = process.argv.slice(2);
assert(wavPath && jsonPath, 'Usage: node tests/real-beats.mjs audio.wav annotations.json [seconds]');
const wav = await readFile(wavPath);
assert(wav.toString('ascii',0,4)==='RIFF' && wav.toString('ascii',8,12)==='WAVE', 'Expected RIFF/WAVE');
let sampleRate, channels, data;
for (let p=12; p+8<=wav.length;) {
  const id=wav.toString('ascii',p,p+4), size=wav.readUInt32LE(p+4), begin=p+8;
  assert(begin+size<=wav.length,'Truncated WAV chunk');
  if (id==='fmt ') {
    assert(size>=16 && wav.readUInt16LE(begin)===1 && wav.readUInt16LE(begin+14)===16,'Use 16-bit PCM WAV (not float or compressed).');
    channels=wav.readUInt16LE(begin+2); sampleRate=wav.readUInt32LE(begin+4);
    assert(channels===1 || channels===2,'Use mono or stereo audio.');
  } else if (id==='data') data=wav.subarray(begin,begin+size);
  p=begin+size+(size%2);
}
assert(data && sampleRate && channels,'Missing WAV data/format');
const requested = seconds == null ? Infinity : Number(seconds);
assert(requested>0,'Duration must be positive');
const n=Math.min(Math.floor(data.length/(channels*2)),Math.floor(requested*sampleRate));
const signal=Float32Array.from({length:n},(_,i)=>{
  let v=0;for(let c=0;c<channels;c++) v+=data.readInt16LE(2*(i*channels+c))/32768;
  return v/channels;
});
const annotation=JSON.parse(await readFile(jsonPath,'utf8'));
assert(Array.isArray(annotation.beats) && Array.isArray(annotation.downbeats),'Expected beats and downbeats arrays in seconds.');
const within=t=>Number.isFinite(t) && t>=0 && t<n/sampleRate;
const reference=annotation.beats.filter(within), referenceDown=annotation.downbeats.filter(within);
const {doc}=analyzeSignal(signal,sampleRate);
const predicted=doc.tempo?.reliable===false?[]:doc.beats.filter(within);
const down=doc.tempo?.reliable===false?[]:doc.bars.map(i=>doc.beats[i]).filter(within);
console.log(JSON.stringify({
  duration:n/sampleRate, bpm:doc.bpm, tempo:doc.tempo, meter:doc.meter,
  beat: {reference: reference.length, predicted: predicted.length, ...scoreBeatTimes(reference,predicted)},
  downbeat: {reference:referenceDown.length,predicted:down.length,...scoreBeatTimes(referenceDown,down)},
  estimatedNoChordBeats:doc.beats.filter((_,i)=>isNC(doc.chords.findLast(c=>c.b<=i))).length,
},null,2));
