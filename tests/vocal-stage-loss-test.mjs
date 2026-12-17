import assert from 'node:assert/strict';
import {stages, traceClip} from './vocal-stage-loss.mjs';

const n = (t,end,p,repeat=false) => ({t,end,p,repeat});
const a = n(.1,.32,60), b = n(.4,.54,60,true), c = n(.6,.95,62), d = n(1,1.12,65);
const snaps = [a,{...b,t:.46},c,d];
const result = traceClip({reference:[a,b,c,d],predictions:{
  raw:[a,b,c],gridRaw:[a,snaps[1],c],grid:[a,c],
  extract:[a,c,d],final:[a,d],nearestGrid:snaps,
}});
assert.deepEqual(stages.map(s => result.allOnsets.matched[s]),[3,2,2,3,2]);
assert.equal(result.allOnsets.recoveredByFinal,1);
assert.equal(result.allOnsets.lostAfterRaw.gridRaw,1);
assert.equal(result.allOnsets.lostAfterRaw.final,1);
assert.equal(result.repeatedOnsets.lostOnsetsOutsideGridTolerance,1);
assert.equal(result.shortBoundaries.reference,2);
assert.equal(result.shortBoundaries.matched.raw,1);
assert.equal(result.shortBoundaries.matched.final,1);
assert.throws(() => traceClip({reference:[a],predictions:{}}),/complete/);
console.log('PASS: first persistent loss, recovered onset, short boundary and lattice constraint');
