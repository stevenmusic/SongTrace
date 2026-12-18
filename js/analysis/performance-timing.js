// Acoustic endpoints are separate from score ticks. Only accept a stable
// vowel ending near the written boundary, not a momentary loss of F0.
import {tickTime,timeToTick} from './melody.js';

export function attachVocalReleases(notes, beats, contour) {
  const {data, rate} = contour ?? {};
  if (typeof data !== 'string' || !Number.isFinite(rate) || rate < 25 || beats.length < 2) return notes;
  const pitch = i => (data.charCodeAt(i) - 256) / 10;
  const seconds = (n, k) => tickTime(beats,n.s+k);
  return notes.map((n,i)=>{
    if (n.i || n.review || n.l || n.onsetGrid !== n.s || !Number.isFinite(n.onset)) return n;
    const end = seconds(n,n.d), next=notes[i+1];
    // Same-pitch reattacks are not identifiable by continuity of F0.
    if (next && next.p === n.p && seconds(next,0)-end < .10) return n;
    const before = Math.ceil(.060*rate), after = Math.ceil(.085*rate);
    const reach = Math.min(.18,(end-seconds(n,n.d-1))*.95);
    const lo = Math.max(before,Math.ceil((end-reach)*rate),Math.ceil((n.onset+.065)*rate));
    const adjacent = next && seconds(next,0)-end < .16;
    const nextOnset = adjacent ? measuredVocalOnset(next, beats) ?? seconds(next,0) : Infinity;
    const hi = Math.min(data.length-after,Math.floor(Math.min(end+reach,nextOnset)*rate));
    const matches = j=>Math.abs(pitch(j)-n.p)<=.65;
    let chosen, best=Infinity;
    for(let j=lo;j<=hi;j++){
      if(!matches(j-1)||matches(j))continue;
      let prior=0, remaining=0;
      for(let k=j-before;k<j;k++)prior+=Number(matches(k));
      for(let k=j;k<j+after;k++)remaining+=Number(matches(k));
      if(prior<Math.ceil(before*.75)||remaining>Math.floor(after*.12))continue;
      const t=j/rate, distance=Math.abs(t-end);
      if(distance<best){chosen=t;best=distance;}
    }
    return chosen===undefined ? n : {...n,release:chosen,releaseStart:n.s,releaseEnd:n.s+n.d,releasePitch:n.p};
  });
}

export function measuredVocalOnset(n, beats) {
  return n.onsetGrid===n.s&&Number.isFinite(n.onset)&&n.onset>=0&&Math.abs(n.onset-tickTime(beats,n.s))<=.15 ? n.onset : null;
}

export function measuredVocalRelease(n, beats) {
  if(n.releaseStart!==n.s||n.releaseEnd!==n.s+n.d||n.releasePitch!==n.p||!Number.isFinite(n.release))return null;
  const start=measuredVocalOnset(n,beats)??tickTime(beats,n.s);
  return n.release>=start+.04&&Math.abs(n.release-tickTime(beats,n.s+n.d))<=.18001?n.release:null;
}

// Apply the optional timing to a copy prepared for MIDI, never the saved score.
export function applyPerformedVocalTiming(notes,source,beats,{offset=0,start=-Infinity,end=Infinity}={}) {
  for(const [i,n] of notes.entries()){
    const raw=source[i],prev=notes[i-1];
    const onset=measuredVocalOnset(raw,beats);
    if(onset===null||raw.s<start)continue;
    const stop=n.s+n.d;
    const at=Math.max(0,prev?prev.s+.1:0,timeToTick(beats,onset)-offset);
    if(at>=stop-.05)continue;
    if(prev&&(prev.s+prev.d>at||Math.abs(prev.s+prev.d-n.s)<.001))prev.d=at-prev.s;
    n.s=at;n.d=stop-at;
  }
  for(const [i,n] of notes.entries()){
    const raw=source[i];
    if(raw.s+raw.d>end)continue;
    const release=measuredVocalRelease(raw,beats);
    if(release===null)continue;
    const stop=Math.min(end-offset,notes[i+1]?.s??Infinity,timeToTick(beats,release)-offset);
    if(stop>n.s+.05)n.d=stop-n.s;
  }
  return notes;
}
