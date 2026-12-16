// 依錄音時間做一對一匹配，不用和弦或旋律對齊答案。
// mir_eval 的常用拍點 F1 門檻為 70 ms；偏移取匹配後的預測時間減參考時間。
export function scoreBeatTimes(ref, pred, tolerance = 0.07) {
  ref = ref.filter(Number.isFinite).slice().sort((a, b) => a - b);
  pred = pred.filter(Number.isFinite).slice().sort((a, b) => a - b);
  const errors = [];
  let r = 0, p = 0;
  while (r < ref.length && p < pred.length) {
    const d = pred[p] - ref[r];
    if (d < -tolerance) p++;
    else if (d > tolerance) r++;
    else { errors.push(d * 1000); r++; p++; }
  }
  const match = errors.length;
  const precision = pred.length ? match / pred.length : 0;
  const recall = ref.length ? match / ref.length : 0;
  errors.sort((a, b) => a - b);
  return { match, precision, recall, f1: (ref.length + pred.length) ? 2 * match / (ref.length + pred.length) : 0,
    medianMs: match ? (errors[(match - 1) >> 1] + errors[match >> 1]) / 2 : null };
}
