// 重新取樣（windowed-sinc 低通內插）。分析一律在 22050Hz 進行：
// 所有門檻都是在這個取樣率下調的，不同裝置（iPhone 解碼器、電腦、測試資料 44.1k/48k）送進來的音訊要先變成一樣的。
export const ANALYSIS_SR = 22050;

const ZC = 16;        // 每邊幾個零點
const OVER = 256;     // 核心表每單位取樣幾格
let table = null;
function kernel() {
  if (table) return table;
  const n = ZC * OVER;
  table = new Float32Array(n + 2);
  for (let i = 0; i <= n + 1; i++) {
    const x = i / OVER;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    const w = x >= ZC ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * x / ZC); // Hann 窗
    table[i] = sinc * w;
  }
  return table;
}

/** x（from Hz）→ to Hz。降取樣時截止頻率設在新取樣率的 Nyquist 的 95%，避免混疊 */
export function resample(x, from, to) {
  if (from === to) return x;
  const K = kernel();
  const ratio = to / from;
  const scale = Math.min(1, ratio) * 0.95;        // 低通（以輸入取樣為單位的頻寬）
  const half = ZC / scale;                         // 核心半寬（輸入取樣數）
  const n = Math.floor(x.length * ratio);
  const out = new Float32Array(n);
  const step = OVER * scale;
  for (let i = 0; i < n; i++) {
    const c = i / ratio;
    const a = Math.max(0, Math.ceil(c - half)), b = Math.min(x.length - 1, Math.floor(c + half));
    let s = 0;
    for (let k = a; k <= b; k++) {
      const pos = Math.abs(k - c) * step;
      const j = pos | 0;
      if (j >= ZC * OVER) continue;
      const fr = pos - j;
      s += x[k] * (K[j] + (K[j + 1] - K[j]) * fr);
    }
    out[i] = s * scale;
  }
  return out;
}
