import assert from 'node:assert/strict';
import { analyzeSignal } from '../js/analysis/analyze.js';
import { snapshotMelody } from '../js/analysis/melody.js';

const sr = 22050;
const signal = Float32Array.from({ length: 3 * sr }, (_, i) => {
  const t = i / sr, slot = Math.floor(t / .25), within = t % .25;
  if (within < .025 || within > .22) return 0;
  const p = [60, 60, 64, 62][slot % 4];
  return .4 * Math.sin(2 * Math.PI * 440 * 2 ** ((p - 69) / 12) * t);
});
const opt = { melody: true, vocals: signal };
const baseline = analyzeSignal(signal, sr, undefined, opt);
const { melodyAudit, ...analyzed } = analyzeSignal(signal, sr, undefined, { ...opt, melodyAudit: true });
const stable = result => ({ ...result, doc: { ...result.doc, sections: result.doc.sections.map(({ id, ...s }) => s) } });
assert.deepEqual(stable(analyzed), stable(baseline));
assert.ok(melodyAudit.fromVocals);
assert.ok(melodyAudit.raw.length > 0 && melodyAudit.grid.length > 0);
assert.ok(melodyAudit.raw.every(n => [n.t,n.frameT,n.end,n.p].every(Number.isFinite) && n.end > n.t));
assert.deepEqual(melodyAudit.dsp, snapshotMelody(baseline.doc.melody));
assert.ok(!Object.hasOwn(analyzeSignal(signal, sr, undefined, { melodyAudit: true }), 'melodyAudit'));
const notes = [{ s: 1, d: 2, p: 60, onset: .3, onsetGrid: 1 }, { s: 3, d: 2, p: 61, onset: .4, onsetGrid: 2 }, { s: 5, d: 1, p: 62, i: true }];
const snap = snapshotMelody(notes);
notes[0].d = 20;
assert.deepEqual(snap, [{ s: 1, d: 2, p: 60, onset: .3 }, { s: 3, d: 2, p: 61 }]);

// The actual Worker entry path: audit is opt-in and never enters the saved doc.
let reply;
globalThis.self = { postMessage(m) { if (m.type !== 'progress') reply = m; } };
await import('../js/analysis/worker.js');
const run = async options => {
  await self.onmessage({ data: { signal, sampleRate: sr, options } });
  assert.equal(reply.type, 'done', reply.message);
  return reply.result;
};
const normal = await run({ melody: true });
const { melodyAudit: trace, ...audited } = await run({ melody: true, melodyAudit: true });
assert.deepEqual(stable(audited), stable(normal));
assert.ok(!trace.fromVocals);
assert.ok(trace.raw.length > 0);
assert.ok(!('melodyAudit' in audited.doc) && !('basicPitch' in trace) && !('boundaries' in trace));
console.log('Melody diagnostic is opt-in, stage snapshots are isolated, and default Worker output is unchanged.');
