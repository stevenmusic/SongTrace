import assert from 'node:assert/strict';
import {arrangePiano,chordSegments} from '../js/theory/piano.js';
import {pianoFrame} from '../js/arrange/piano-frame.js';

const n=(s,d,p)=>({s,d,p});
const chord=(root=0,q='maj',bass=null)=>({root,q,bass});
const opening=[[n(0,8,72),n(8,8,76)],[n(0,8,71),n(8,8,74)]];
const chords=[chord(0),chord(7,'maj',11),chord(9,'min'),chord(5),chord(2,'min'),chord(7),chord(0),chord(7,'maj',11)];
const notes=[...opening,[n(0,3,76),n(4,3,77),n(8,4,76)],[n(0,8,72)],[n(0,7,74)],[n(0,9,71)],...opening];
const source=(labels,sourceNotes=notes,cs=chords,bpm=86)=>({
  bpm,beatsPerBar:4,
  bars:cs.map((_,i)=>({start:i*4,end:(i+1)*4,section:labels?.[i]?{label:labels[i]}:null})),
  changes:cs.map((_,i)=>i*4),chordAt:b=>cs[Math.floor(b/4)],
  melody:sourceNotes.flatMap((a,i)=>a.map(x=>({...x,s:x.s+16*i})))
});
const labels=['Intro','Intro','Verse','Verse','Chorus','Chorus','Outro','Outro'];
const src=source(labels),segs=chordSegments(src);
assert.deepEqual([...pianoFrame(src,segs,src.melody)],[0,16,96,112]);
const unrouted=source();
assert.deepEqual([...pianoFrame(unrouted,chordSegments(unrouted),unrouted.melody)],[0,16,96,112]);
const different=source(labels,notes.map((a,i)=>i===7?a.map((n,j)=>j?{...n,d:7}:n):a));
assert.deepEqual([...pianoFrame(different,chordSegments(different),different.melody)],[0,16]);
const badSlash=source(labels,notes,chords.map((c,i)=>i===7?{...c,bass:2}:c));
assert.deepEqual([...pianoFrame(badSlash,chordSegments(badSlash),badSlash.melody)],[0,16]);
const noLead=source(labels,notes.map((a,i)=>[0,1,6,7].includes(i)?[]:a));
assert.deepEqual([...pianoFrame(noLead,chordSegments(noLead),noLead.melody)],[0,16]);
const busy=source(labels,notes.map((a,i)=>i===0?Array.from({length:9},(_,s)=>n(s,1,72+s%3)):a));
assert.equal(pianoFrame(busy,chordSegments(busy),busy.melody).size,0);
const fast=source(labels,notes,chords,145);
assert.equal(pianoFrame(fast,chordSegments(fast),fast.melody).size,0);

const ledNotes=[[],...notes],ledChords=[chord(5),...chords];
const ledLabels=['Intro',...labels];
const led=source(ledLabels,ledNotes,ledChords);
const frameOf=s=>[...pianoFrame(s,chordSegments(s),s.melody)];
assert.deepEqual(frameOf(led),[0,16,32,112,128],'skip a labelled chord-only lead-in');
assert.deepEqual(frameOf(source(undefined,ledNotes,ledChords)),[], 'never search through an unlabelled opening');
assert.deepEqual(frameOf(source(ledLabels.map((x,i)=>i===2?'Verse':x),ledNotes,ledChords)),[0,16],
  'the melodic anchors must both be in the intro');
const gapNotes=[[],opening[0],[],opening[0],opening[1],...notes.slice(2)];
const gapChords=[chord(5),chords[0],chords[1],...chords];
assert.deepEqual(frameOf(source(['Intro','Intro','Intro',...labels],gapNotes,gapChords)),[0,16,32,48,64],
  'do not hunt for a later anchor after the first melodic pair fails');
assert.deepEqual(frameOf(source(ledLabels,ledNotes,ledChords.map((c,i)=>i===8?{...c,bass:2}:c))),[0,16,32],
  'slash-bass change still blocks the reprise');
const ledControl=source(ledLabels.map((x,i)=>i>=7?'Verse':x),ledNotes,ledChords);
const ledHard=arrangePiano(led,'hard'),ledWithoutReturn=arrangePiano(ledControl,'hard');
assert.deepEqual(ledHard.rh,ledWithoutReturn.rh);
assert.deepEqual(ledHard.lh.filter(n=>n.s<112),ledWithoutReturn.lh.filter(n=>n.s<112));
assert.notDeepEqual(ledHard.lh.filter(n=>n.s>=112),ledWithoutReturn.lh.filter(n=>n.s>=112));
for(const tier of ['easy','mid'])assert.deepEqual(arrangePiano(led,tier),arrangePiano(ledControl,tier));

const piano=arrangePiano(src,'hard');
const noFrame=arrangePiano(source(labels.map(()=>'Verse')),'hard');
assert.deepEqual(piano.rh,noFrame.rh);
const pressed=(obj,s)=>obj.lh.filter(x=>x.s>=s&&x.s<s+16);
for(const bar of [32,48,64,80])assert.deepEqual(pressed(piano,bar),pressed(noFrame,bar),'preserve the middle');
const shapes=[0,16,96,112].map(s=>pressed(piano,s));
assert.ok(shapes.slice(0,2).some((a,i)=>a.length<pressed(noFrame,i*16).length),'opening is less busy');
assert.ok(shapes.slice(2).some((a,i)=>a.length<pressed(noFrame,96+i*16).length),'return the opening texture at the end');
assert.ok(shapes.flat().some(x=>x.ps.length===2),'characteristic close-position chord pulse');
for(const [i,g] of segs.entries()){
  assert.equal(piano.lh.find(x=>x.s===g.s)?.ps[0]%12,chords[i].bass??chords[i].root);
}
for(const l of piano.lh)for(const r of piano.rh)
 if(l.s<r.s+r.d&&r.s<l.s+l.d)assert.ok(l.ps.at(-1)<=r.ps[0]-2);
for(const tier of ['easy','mid'])assert.deepEqual(arrangePiano(src,tier),arrangePiano(source(labels.map(()=>'Verse')),tier));
console.log('Piano frame: calm opening, confirmed two-bar return, safe dyads, slash bass, unchanged melody and middle.');
