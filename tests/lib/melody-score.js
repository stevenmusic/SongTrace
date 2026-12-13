// 旋律命中率：每個十六分音符格比較「正確答案」與 AI 的音高
//   pitch：正確答案有音的格子裡，AI 音高完全相同的比例
//   chroma：不管八度，音名相同的比例
//   voicing：正確答案有音、AI 也有音的比例；falseAlarm：正確答案休止、AI 卻有音的比例
import { timeToTick } from '../../js/analysis/melody.js';

/** 依時間比較。ref: [{ t0, t1, p }]（秒）；pred: doc.melody（格）＋ doc.beats */
export function scoreMelodyTimed(ref, pred, beats, step = 0.02) {
  const end = Math.max(...ref.map(n => n.t1), 0);
  const at = (t) => {
    const k = timeToTick(beats, t);
    const n = pred.find(x => k >= x.s && k < x.s + x.d);
    return n ? n.p : null;
  };
  const refAt = t => { const n = ref.find(x => t >= x.t0 && t < x.t1); return n ? n.p : null; };
  let voiced = 0, hit = 0, chroma = 0, vrec = 0, unv = 0, fa = 0;
  for (let t = 0; t < end; t += step) {
    const r = refAt(t), p = at(t);
    if (r == null) { unv++; if (p != null) fa++; continue; }
    voiced++;
    if (p != null) { vrec++; if (p === r) hit++; if ((p - r) % 12 === 0) chroma++; }
  }
  return { pitch: voiced ? hit / voiced : 0, chroma: voiced ? chroma / voiced : 0, voicing: voiced ? vrec / voiced : 0, falseAlarm: unv ? fa / unv : 0 };
}
