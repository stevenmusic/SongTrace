import assert from 'node:assert/strict';
import { analyzeLocalDrums, isLocalDrumSite, localDrumEvents, localDrumStatus } from '../js/analysis/local-drums.js';

assert(isLocalDrumSite({ origin: 'http://127.0.0.1:8765' }));
assert(!isLocalDrumSite({ origin: 'https://stevenmusic.github.io' }));
assert(!isLocalDrumSite({ origin: 'http://192.168.1.5:8765' }));
assert.equal(await localDrumStatus(), null);
await assert.rejects(analyzeLocalDrums(new Blob(['samples']), { split: true }), /本機版/);
const result = { method: 'htdemucs-adt-str', duration: 2, unsupported: 1,
  events: [{ t: 0.5, d: .05, type: 'kick', p: 36, velocity: 92 }] };
assert.equal(localDrumEvents(result, true), result);
assert.throws(() => localDrumEvents(result, false), /不正確/);
assert.throws(() => localDrumEvents({ ...result, events: [{ ...result.events[0], t: 3 }] }, true), /不正確/);
assert.throws(() => localDrumEvents({ ...result, events: [{ ...result.events[0], type: 'other' }] }, true), /不正確/);
console.log('Local drum origin, engine identity and event validation passed');
