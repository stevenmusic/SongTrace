import assert from 'node:assert/strict';
import { chooseInstrumentMethod, instrumentDevice, recognizeInstrument } from '../js/analysis/auto-instrument.js';

const desktop = instrumentDevice({ userAgent: 'Desktop Chrome', deviceMemory: 8 });
const iPad = instrumentDevice({ userAgent: 'Mozilla Macintosh', maxTouchPoints: 5 });
const android = instrumentDevice({ userAgent: 'Chrome Android', deviceMemory: 8 });
const limited = instrumentDevice({ userAgent: 'Desktop Chrome', deviceMemory: 4 });
assert.equal(chooseInstrumentMethod('piano', { device: desktop }), 'transkun');
for (const device of [iPad, android, limited]) assert.equal(chooseInstrumentMethod('piano', { device }), 'model');
assert.equal(chooseInstrumentMethod('piano', { device: instrumentDevice({}, { wasm: false }) }), 'dsp');
assert.equal(chooseInstrumentMethod('guitar', { device: desktop, singleTrack: true }), 'model');
assert.equal(chooseInstrumentMethod('guitar', { device: desktop }), 'dsp');
assert.equal(chooseInstrumentMethod('bass', { device: desktop, singleTrack: true }), 'dsp');
const config = { drums: true, separate: true, limit: 180 };
const near = { local: config, playableSeconds: 180, bytes: 1024 };
assert.equal(chooseInstrumentMethod('drums'), 'dsp');
assert.equal(chooseInstrumentMethod('drums', near), 'htdemucs-adt-str');
assert.equal(chooseInstrumentMethod('drums', { ...near, singleTrack: true }), 'adt-str');
assert.equal(chooseInstrumentMethod('drums', { ...near, local: { ...config, separate: false } }), 'adt-str');
assert.equal(chooseInstrumentMethod('drums', { ...near, local: { ...config, drums: false } }), 'dsp');
assert.equal(chooseInstrumentMethod('drums', { ...near, playableSeconds: 180.1 }), 'dsp');
assert.equal(chooseInstrumentMethod('drums', { ...near, bytes: 200 * 1024 * 1024 }), 'dsp');

// Orchestrator with controlled decoding/worker/network dependencies.
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Desktop Chrome', deviceMemory: 8 } });
globalThis.location = { origin: 'https://stevenmusic.github.io' };
const calls = [];
let seconds = 1, workerFail, afterPost, failedNative, available = config;
globalThis.OfflineAudioContext = class {
  constructor(_, __, sampleRate) { this.sampleRate = sampleRate; }
  decodeAudioData(_, done) {
    calls.push(['decode', this.sampleRate]);
    done({ duration: seconds, sampleRate: this.sampleRate, length: 32, numberOfChannels: 1,
      getChannelData: () => new Float32Array(32).fill(.1) });
  }
};
globalThis.Worker = class {
  postMessage({ method }) {
    calls.push(['worker', method]);
    queueMicrotask(() => {
      if (afterPost) afterPost();
      if (workerFail === method) this.onerror({ message: 'simulated worker failure' });
      else this.onmessage({ data: { type: 'done', events: [], method } });
    });
  }
  terminate() { calls.push(['terminate']); }
};
globalThis.fetch = async (path, options) => {
  calls.push(['fetch', path]);
  if (path.endsWith('status')) return Response.json(available);
  if (failedNative) return Response.json({ error: 'simulated local rejection' }, {status:422});
  const method = path.endsWith('split=1') ? 'htdemucs-adt-str' : 'adt-str';
  assert.equal(options.method, 'POST');
  return Response.json({ method, duration: 1, events: [], unsupported: 0 });
};
const blob = new Blob(['some audio']);
assert.equal((await recognizeInstrument(blob, {mode:'piano'})).method, 'transkun');
workerFail = 'transkun';
const fallback = await recognizeInstrument(blob, {mode:'piano'});
assert.equal(fallback.method, 'model');
assert.match(fallback.notice, /已改用 Basic Pitch/);
assert.deepEqual(calls.slice(-6), [
  ['decode',44100],['worker','transkun'],['terminate'],['decode',22050],['worker','model'],['terminate'],
]);
workerFail = undefined;

calls.length = 0;
assert.equal((await recognizeInstrument(blob, {mode:'drums',duration:10})).method, 'dsp');
assert(!calls.some(([kind])=>kind==='fetch'),'public site must not probe the loopback companion');
globalThis.location = { origin: 'http://127.0.0.1:8765' };
calls.length = 0;
assert.equal((await recognizeInstrument(blob, {mode:'drums',duration:10})).method, 'htdemucs-adt-str');
assert(!calls.some(([kind])=>kind==='decode'),'known short duration does not need separate browser decoding');
assert.equal((await recognizeInstrument(blob, {mode:'drums',singleTrack:true})).method, 'adt-str');
seconds = 181;
calls.length = 0;
const longer = await recognizeInstrument(blob, {mode:'drums',singleTrack:true});
assert.equal(longer.method,'dsp');
assert.match(longer.notice,/長度/);
assert.equal(calls.filter(([a])=>a==='decode').length,1,'reuse decode when the known local limit is exceeded');
assert.deepEqual(calls.filter(([a])=>a==='fetch'),[['fetch','/__songtrace/status']]);

failedNative = true;
const drums = await recognizeInstrument(blob, {mode:'drums',duration:10});
assert.equal(drums.method,'dsp');
assert.match(drums.notice,/未完成/);
available = { ...config, drums: false };
assert.equal((await recognizeInstrument(blob, {mode:'drums',duration:10})).notice,'');
const stop = new AbortController();
afterPost = () => stop.abort();
calls.length = 0;
await assert.rejects(recognizeInstrument(blob, {mode:'piano',signal:stop.signal}), {name:'AbortError'});
assert.deepEqual(calls.filter(([a])=>a==='worker'),[['worker','transkun']]);
console.log('Automatic instrument routing, resource limits, recovery, cancellation and local-only guard passed');
