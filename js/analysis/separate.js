// 人聲分離：把混音裡的人聲抽出來，旋律只從人聲裡抓。
// 為什麼需要：直接在混音上找「最強的音高」時，貝斯、吉他、鋼琴的和弦音常常比人聲強
// （晴天主歌／導歌：人聲是最強音高的時間只有 31%），旋律就會寫成伴奏的音，沒唱的地方也會寫一堆音。
// MUSDB18 真實歌曲 11 首：有唱的地方音高對 65% → 72%，「沒唱卻有音」47% → 2%。
//
// 模型：Deezer Spleeter 2stems 的人聲模型（MIT 授權），ONNX 版本由 sherpa-onnx 轉換（Apache-2.0）。
// 這裡只做前後處理（短時傅立葉轉換、遮罩、還原），模型推論由呼叫端傳進來（瀏覽器用 onnxruntime-web）。
import { makeFFT } from './dsp.js';

export const SEP = {
  sr: 44100,      // 模型訓練用的取樣率
  n: 4096, hop: 1024,
  bins: 1024,     // 模型只看前 1024 個頻率格（約 11kHz 以下），以上當作伴奏
  split: 512,     // 一次推論 512 格（約 11.9 秒）
};

function periodicHann(n) {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n);
  return w;
}

/**
 * chans：1～2 個聲道（44100Hz）。run(x) → y：x、y 都是 [2, 1, 512, 1024] 的振幅（攤平），y 是模型估計的人聲振幅。
 * 回傳人聲（單聲道，44100Hz，長度和輸入一樣）。
 */
export async function separateVocals(chans, run, onProgress = () => {}) {
  const { n, hop, bins, split } = SEP;
  const L = chans[0], R = chans[1] || chans[0];
  const len = L.length;
  const T = len <= n ? 1 : Math.ceil((len - n) / hop) + 1;   // 格數（尾端補零）
  const fft = makeFFT(n), win = periodicHann(n);
  const re = new Float64Array(n), im = new Float64Array(n);
  const out = new Float32Array(len + n); // 只留一份整首長度的陣列（手機記憶體有限）
  const x = new Float32Array(2 * split * bins);
  const spec = new Float32Array(2 * split * bins * 2);        // 兩個聲道的複數頻譜（只存前 bins 格）
  const splits = Math.ceil(T / split);
  for (let s = 0; s < splits; s++) {
    x.fill(0);
    const f0 = s * split, f1 = Math.min(T, f0 + split);
    for (let c = 0; c < 2; c++) {
      const sig = c ? R : L;
      for (let f = f0; f < f1; f++) {
        const a = f * hop;
        for (let i = 0; i < n; i++) { const j = a + i; re[i] = j < len ? sig[j] * win[i] : 0; im[i] = 0; }
        fft(re, im);
        const row = (c * split + (f - f0)) * bins;
        for (let k = 0; k < bins; k++) {
          spec[(row + k) * 2] = re[k]; spec[(row + k) * 2 + 1] = im[k];
          x[row + k] = Math.hypot(re[k], im[k]);
        }
      }
    }
    const y = await run(x);
    // 遮罩 = 人聲振幅 / 混音振幅；兩聲道的人聲平均成單聲道，再反轉換、重疊相加
    for (let f = f0; f < f1; f++) {
      re.fill(0); im.fill(0);
      for (let c = 0; c < 2; c++) {
        const row = (c * split + (f - f0)) * bins;
        for (let k = 0; k < bins; k++) {
          const m = Math.min(1, y[row + k] / (x[row + k] + 1e-8));
          re[k] += 0.5 * m * spec[(row + k) * 2]; im[k] += 0.5 * m * spec[(row + k) * 2 + 1];
        }
      }
      // 實數訊號：負頻率是正頻率的共軛。反轉換 = 共軛 → 正轉換 → 共軛 / n（只要實部）
      for (let k = 1; k < bins; k++) { re[n - k] = re[k]; im[n - k] = -im[k]; }
      for (let k = 0; k < n; k++) im[k] = -im[k];
      fft(re, im);
      const a = f * hop;
      for (let i = 0; i < n; i++) out[a + i] += win[i] * re[i] / n;
    }
    onProgress((s + 1) / splits);
  }
  // 除以視窗平方的重疊和（中間是固定值，頭尾自己算），直接寫回同一個陣列
  const wsq = j => { let s = 0; for (let f = Math.max(0, Math.ceil((j - n + 1) / hop)); f <= Math.min(T - 1, Math.floor(j / hop)); f++) s += win[j - f * hop] * win[j - f * hop]; return s; };
  for (let i = 0; i < len; i++) { const w = wsq(i); out[i] = w > 1e-3 ? out[i] / w : 0; }
  return out.subarray(0, len);
}
