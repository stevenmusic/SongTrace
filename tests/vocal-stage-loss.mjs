// Aggregate diagnostic for tests/vocal-onsets.mjs. No source timestamps,
// audio, or per-note labels are emitted by this CLI.
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { matchOnsets } from './lib/note-onset-score.mjs';

export const stages = ['raw', 'gridRaw', 'grid', 'extract', 'final'];
const eps = 1e-9, tolerance = .05;
const groups = ['allOnsets', 'repeatedOnsets', 'shortBoundaries'];
const lostStages = ['gridRaw', 'grid', 'extract', 'final'];
const blank = () => ({
  reference: 0, matched: Object.fromEntries(stages.map(s => [s, 0])),
  missedAtRawAndFinal: 0, recoveredByFinal: 0,
  lostAfterRaw: Object.fromEntries(lostStages.map(s => [s, 0])),
  lostOnsetsOutsideGridTolerance: 0,
});

const paired = (ref, pred, check) =>
  new Map(matchOnsets(ref, pred, tolerance, .5, check).pairs.map(pair => [pair.ref, pair.pred]));
const maps = (ref, pred) => {
  const onset = paired(ref, pred);
  const boundary = paired(ref, pred, (a, b) => Math.abs(a.end - b.end) <= Math.max(tolerance, .2 * (a.end-a.t)) + eps);
  return { onset, boundary };
};

export function traceClip({reference, predictions}) {
  if (!Array.isArray(reference) || !reference.length || !predictions ||
      [...stages, 'nearestGrid'].some(stage => !Array.isArray(predictions[stage])) ||
      predictions.nearestGrid.length !== reference.length) {
    throw Error('Expected complete vocal-onsets diagnostic including nearestGrid');
  }
  const everyStage = stages.map(stage => maps(reference, predictions[stage]));
  const out = Object.fromEntries(groups.map(g => [g, blank()]));
  for (const [i, n] of reference.entries()) {
    const outsideGrid = Math.abs(n.t - predictions.nearestGrid[i].t) > tolerance + eps;
    const onset = everyStage.map(m => m.onset.has(n));
    const active = [
      ['allOnsets', onset],
      ...(n.repeat ? [['repeatedOnsets', onset]] : []),
      ...(n.end - n.t <= .15 + eps ? [['shortBoundaries', everyStage.map(m => m.boundary.has(n))]] : []),
    ];
    for (const [name, hits] of active) {
      const g = out[name];
      g.reference++;
      for (const [j, s] of stages.entries()) g.matched[s] += Number(hits[j]);
      const final = hits.at(-1);
      if (!hits[0] && !final) g.missedAtRawAndFinal++;
      if (!hits[0] && final) g.recoveredByFinal++;
      if (hits[0] && !final) {
        const lost = stages[hits.lastIndexOf(true) + 1];
        g.lostAfterRaw[lost]++;
        if (outsideGrid) g.lostOnsetsOutsideGridTolerance++;
      }
    }
  }
  return out;
}

function add(target, row) {
  for (const group of groups) for (const key of Object.keys(target[group])) {
    const into = target[group];
    if (typeof into[key] === 'number') into[key] += row[group][key];
    else for (const stage of Object.keys(into[key])) into[key][stage] += row[group][key][stage];
  }
}

async function main() {
  const [out, ...files] = process.argv.slice(2);
  if (!out || !files.length) throw Error('Usage: node tests/vocal-stage-loss.mjs NEW_SUMMARY.json VOCAL_ONSETS.json [...]');
  const inputs = await Promise.all(files.map(async f => JSON.parse(await readFile(f, 'utf8'))));
  const seen = new Set(), reports = [];
  for (const input of inputs) {
    if (input.dataset !== 'SSVD-v2.0' || !Array.isArray(input.tracks) || !input.tracks.length) throw Error('Expected an SSVD vocal-onsets run');
    const clips = input.tracks.map(({id,audioSHA256,labelSHA256, ...data}) => {
      if (!/^[a-f0-9]{64}$/.test(audioSHA256) || !/^[a-f0-9]{64}$/.test(labelSHA256) ||
          seen.has(audioSHA256)) throw Error('Missing source hash or duplicate audio');
      seen.add(audioSHA256);
      return {id,audioSHA256,labelSHA256,groups:traceClip(data)};
    });
    const totals = Object.fromEntries(groups.map(g => [g,blank()]));
    clips.forEach(clip => add(totals, clip.groups));
    reports.push({clips, totals});
  }
  const combined = Object.fromEntries(groups.map(g => [g,blank()]));
  reports.forEach(report => add(combined, report.totals));
  const summary = {dataset:'SSVD-v2.0',onsetToleranceMs:50,shortMaxMs:150,
    scope:'Annotated solo singing, DSP plus score; no mix separation or neural vocal review',
    repeatedOnsets:'Secondary onset of an inferred consecutive same-pitch pair; not proof of manual syllable articulation',
    lostAfterRaw:'Last matched stage followed by loss; not proof of merge vs displacement',
    reports, combined};
  await writeFile(out, JSON.stringify(summary, null, 2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(combined, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
