import assert from 'node:assert/strict';
import { boundaryStats } from './lib/note-onset-score.mjs';
import { probeGridStarts } from './lib/vocal-grid-probe.mjs';
const r=[{t:0,end:.5,p:60},{t:.5,end:.8,p:60}];
const p=[{t:.01,end:.21,p:60},{t:.21,end:.48,p:60},{t:.51,end:.8,p:60}];
const s=boundaryStats(r,p);
assert.equal(s.hit50,2);assert.equal(s.onsetOffset,1);
assert.equal(s.repeatHit50,1);assert.equal(s.heldFalse,1);
// Both endpoints matching may choose a different prediction than nearest onset.
assert.equal(boundaryStats([{t:0,end:.2,p:60}],[{t:.01,end:.6,p:60},{t:.04,end:.22,p:60}]).onsetOffset,1);
console.log('PASS onset+release assignment, true repeat and false split separated');

const triplets=[{t:1/3,p:60},{t:2/3,p:62}];
const probe=probeGridStarts(triplets,[0,1,2]);
assert.equal(probe.selectedBeats,1);
assert.deepEqual(probe.candidate.map(n=>n.t),triplets.map(n=>n.t));
assert.equal(probeGridStarts(triplets.slice(0,1),[0,1,2]).selectedBeats,0);
assert.equal(probeGridStarts([{t:.25,p:60},{t:.75,p:62}],[0,1,2]).selectedBeats,0);
console.log('PASS offline mixed grid evidence gate, straight and triplet controls');
