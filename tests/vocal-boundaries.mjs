import assert from 'node:assert/strict';
import { boundaryStats } from './lib/note-onset-score.mjs';
const r=[{t:0,end:.5,p:60},{t:.5,end:.8,p:60}];
const p=[{t:.01,end:.21,p:60},{t:.21,end:.48,p:60},{t:.51,end:.8,p:60}];
const s=boundaryStats(r,p);
assert.equal(s.hit50,2);assert.equal(s.onsetOffset,1);
assert.equal(s.repeatHit50,1);assert.equal(s.heldFalse,1);
// Both endpoints matching may choose a different prediction than nearest onset.
assert.equal(boundaryStats([{t:0,end:.2,p:60}],[{t:.01,end:.6,p:60},{t:.04,end:.22,p:60}]).onsetOffset,1);
console.log('PASS onset+release assignment, true repeat and false split separated');
