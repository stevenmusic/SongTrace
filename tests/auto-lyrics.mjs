import assert from 'node:assert/strict';
import {matchLyrics} from '../js/model/timed-lyrics.js';
for(const cuts of [[],[2]]){
  const doc={melody:[{s:0,p:60,d:4,onset:.01,cuts}],beats:[0,.5,1]};
  const result=matchLyrics(doc,'春風',{evidenceOnly:true});
  assert.equal(result.placed,cuts.length+1);
  assert.equal(result.melody.length,cuts.length+1);
}
