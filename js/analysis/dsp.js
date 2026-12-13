// 基本訊號處理：FFT、短時傅立葉轉換、拍點強度、半音（chroma）特徵
// 全部自己實作，不使用任何第三方套件。
import { SalienceAccumulator, trackPitch, voiceLike, NOTCH_CENTER } from './melody.js';

export function makeFFT(n) {
  const bits = Math.log2(n);
  if (bits % 1) throw new Error('FFT 長度必須是 2 的次方');
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0, x = i; b < bits; b++, x >>= 1) r = (r << 1) | (x & 1);
    rev[i] = r;
  }
  return function fft(re, im) {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = i, k = 0; j < i + half; j++, k += step) {
          const l = j + half;
          const tre = re[l] * cos[k] + im[l] * sin[k];
          const tim = im[l] * cos[k] - re[l] * sin[k];
          re[l] = re[j] - tre; im[l] = im[j] - tim;
          re[j] += tre; im[j] += tim;
        }
      }
    }
  };
}

export function hann(n) {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n);
  return w;
}

/**
 * 逐格計算振幅頻譜。第 i 格的中心在第 i*hop 個取樣（前面補零）。
 * 一次只保留一格，不會把整首歌的頻譜放進記憶體。
 */
export function stft(signal, n, hop, onFrame, onProgress) {
  const fft = makeFFT(n);
  const win = hann(n);
  const re = new Float64Array(n), im = new Float64Array(n);
  const mag = new Float32Array(n / 2 + 1);
  const frames = Math.ceil(signal.length / hop);
  const half = n / 2;
  for (let f = 0; f < frames; f++) {
    const start = f * hop - half;
    for (let i = 0; i < n; i++) {
      const s = start + i;
      re[i] = s >= 0 && s < signal.length ? signal[s] * win[i] : 0;
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k <= half; k++) mag[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
    onFrame(f, mag);
    if (onProgress && f % 64 === 0) onProgress(f / frames);
  }
  return frames;
}

/** 人聲和混音的音量比（整首） */
export function vocalRatio(v, x) {
  let a = 0, b = 0;
  for (let i = 0; i < x.length; i += 4) { a += v[i] * v[i]; b += x[i] * x[i]; }
  return b > 0 ? Math.sqrt(a / b) : 0;
}

/** 估計調音偏差（以半音為單位，-0.5 ~ 0.5），用前 90 秒的頻譜峰值 */
export function estimateTuning(signal, sr) {
  const n = 8192, hop = 4096;
  const part = signal.subarray(0, Math.min(signal.length, sr * 90));
  let sx = 0, sy = 0;
  stft(part, n, hop, (f, mag) => {
    for (let k = 2; k < n / 2 - 1; k++) {
      const freq = k * sr / n;
      if (freq < 100 || freq > 2000) continue;
      if (mag[k] <= mag[k - 1] || mag[k] < mag[k + 1]) continue;
      // 拋物線內插找精確峰值頻率
      const a = mag[k - 1], b = mag[k], c = mag[k + 1];
      const p = 0.5 * (a - c) / (a - 2 * b + c || 1e-9);
      const fr = (k + p) * sr / n;
      const midi = 69 + 12 * Math.log2(fr / 440);
      const dev = midi - Math.round(midi);
      const w = b * b;
      sx += w * Math.cos(2 * Math.PI * dev); sy += w * Math.sin(2 * Math.PI * dev);
    }
  });
  if (!sx && !sy) return 0;
  return Math.atan2(sy, sx) / (2 * Math.PI);
}

/**
 * 計算分析需要的所有特徵。
 * onset：拍點強度（約 43 格/秒）；treble / bass：每格 12 個半音能量（約 10.8 格/秒）
 */
/**
 * vocals：分離出來的人聲（和 signal 同取樣率、同長度）。有的話旋律只從人聲抓（伴奏不會被寫進旋律）；
 * 和弦仍然用完整混音（扣人聲泛音的部分不變，是和弦測試驗證過的設定）。
 */
export const VOCAL_MIN = 0.03;   // 人聲音量 / 混音音量低於這個值 = 純音樂（沒有人唱），改從混音抓主旋律
export function computeFeatures(signal, sr, onProgress = () => {}, { melody = false, vocalNotch = true, vocals = null } = {}) {
  // ---- 1. 拍點強度（spectral flux）----
  const nA = 2048, hopA = 512;
  const framesA = Math.ceil(signal.length / hopA);
  const onset = new Float32Array(framesA);
  const lowOnset = new Float32Array(framesA);
  const kMax = Math.floor(8000 * nA / sr), kLow = Math.floor(160 * nA / sr);
  let prev = new Float32Array(nA / 2 + 1), cur = new Float32Array(nA / 2 + 1);
  const sal = melody || vocalNotch ? new SalienceAccumulator(sr, nA, framesA) : null;
  stft(signal, nA, hopA, (f, mag) => {
    if (sal) sal.frame(f, mag);
    let flux = 0, low = 0;
    for (let k = 1; k <= kMax; k++) {
      const v = Math.log1p(100 * mag[k]);
      cur[k] = v;
      const d = v - prev[k];
      if (d > 0) { flux += d; if (k <= kLow) low += d; }
    }
    onset[f] = f ? flux : 0;
    lowOnset[f] = f ? low : 0;
    [prev, cur] = [cur, prev];
  }, p => onProgress(0.4 * p));

  // ---- 1b. 人聲音高（逐格），之後從和弦頻譜中扣掉人聲的泛音 ----
  // 兩條音高線：旋律用（音域中心 D4，男聲低音也抓得到）；扣人聲用（中心 A4，和弦辨識是用這個設定驗證的。
  // 中心放低時，沒有人聲的歌會把吉他的中音域當成人聲扣掉，和弦變不準）
  let melSal = sal, useVocals = false;
  if (melody && vocals && vocalRatio(vocals, signal) >= VOCAL_MIN) {
    useVocals = true;
    melSal = new SalienceAccumulator(sr, nA, framesA);
    stft(vocals, nA, hopA, (f, mag) => melSal.frame(f, mag));
  }
  const track = melSal && melody ? trackPitch(melSal.data, framesA) : null;
  const notchTrack = sal && vocalNotch ? trackPitch(sal.data, framesA, { center: NOTCH_CENTER }) : null;
  const vox = notchTrack ? voiceLike(notchTrack) : null;

  // ---- 2. 調音 ----
  const tuning = estimateTuning(signal, sr);
  onProgress(0.45);

  // ---- 3. 半音特徵 ----
  const nB = 8192, hopB = 2048;
  const framesB = Math.ceil(signal.length / hopB);
  const treble = new Float32Array(framesB * 12);
  const trebleRaw = new Float32Array(framesB * 12); // 含人聲（判斷調性用：旋律是調性的重要線索）
  const bass = new Float32Array(framesB * 12);
  const rms = new Float32Array(framesB);
  // 預先算好每個頻率格對應的音高與權重
  const map = [];
  for (let k = 1; k < nB / 2; k++) {
    const freq = k * sr / nB;
    if (freq < 40 || freq > 3000) continue;
    const midi = 69 + 12 * Math.log2(freq / 440) - tuning;
    const near = Math.round(midi);
    const d = midi - near;
    const w = Math.exp(-(d * d) / (2 * 0.2 * 0.2));
    if (w < 0.05) continue;
    const pc = ((near % 12) + 12) % 12;
    const isBass = freq < 260, isTreble = freq >= 120;
    // 低音區的權重較低，避免大鼓與低音搶走和弦色彩
    map.push({ k, pc, w, isBass, isTreble, bw: freq < 55 ? 0.5 : 1 });
  }
  const notchBuf = new Uint8Array(nB / 2 + 1);
  stft(signal, nB, hopB, (f, mag) => {
    const t = f * 12;
    let e = 0;
    for (let k = 1; k < nB / 2; k++) e += mag[k] * mag[k];
    rms[f] = Math.sqrt(e / nB);
    const notch = vox ? notchMask(vox, f * hopB / hopA, hopB / hopA, sr, nB, notchBuf) : null;
    for (const m of map) {
      const k = m.k;
      // 只取頻譜峰值，減少雜訊與漏損
      if (mag[k] < mag[k - 1] || mag[k] < mag[k + 1]) continue;
      const p = mag[k] * mag[k] * m.w;
      if (m.isTreble) { trebleRaw[t + m.pc] += p; if (!(notch && notch[k])) treble[t + m.pc] += p; }
      if (m.isBass) bass[t + m.pc] += p * m.bw;
    }
  }, p => onProgress(0.45 + 0.55 * p));

  return {
    onset, lowOnset, onsetRate: sr / hopA, salience: melody && melSal ? melSal.data : null, pitchTrack: melody ? track : null, fromVocals: useVocals,
    treble, trebleRaw, bass, rms, chromaRate: sr / hopB,
    tuning, duration: signal.length / sr,
  };
}

/**
 * 人聲的基音與泛音所在的頻率格（標 1）。center：對應的拍點格位置，half：前後要看幾格。
 * 人聲有抖音、滑音，所以把視窗中央那段時間出現過的音高都算進去。
 */
export const NOTCH = { harmonics: 12, cents: 70, minStrength: 0.15 };
function notchMask(vox, center, half, sr, n, buf) {
  buf.fill(0);
  const { pitch, strength } = vox;
  const c = Math.round(center);
  const lo = Math.max(0, c - Math.ceil(half)), hi = Math.min(pitch.length - 1, c + Math.ceil(half));
  let any = false;
  const r = Math.pow(2, NOTCH.cents / 1200);
  const kMax = buf.length - 1;
  for (let i = lo; i <= hi; i++) {
    if (!pitch[i] || strength[i] < NOTCH.minStrength) continue;
    any = true;
    const f0 = 440 * Math.pow(2, (pitch[i] - 69) / 12);
    for (let h = 1; h <= NOTCH.harmonics; h++) {
      const f = f0 * h;
      if (f > 3200) break;
      const k0 = Math.max(0, Math.floor(f / r * n / sr) - 1), k1 = Math.min(kMax, Math.ceil(f * r * n / sr) + 1);
      for (let k = k0; k <= k1; k++) buf[k] = 1;
    }
  }
  return any ? buf : null;
}
