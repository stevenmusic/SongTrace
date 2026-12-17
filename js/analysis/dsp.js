import { vocalSpectrum } from './phrasing.js';
// 基本訊號處理：FFT、短時傅立葉轉換、拍點強度、半音（chroma）特徵
// 全部自己實作，不使用任何第三方套件。
import { SalienceAccumulator, trackPitch, voiceLike, NOTCH_CENTER, N_BINS, MIDI_LO, NOTE } from './melody.js';
const PER_SEMI_BINS = 5;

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

/**
 * 分離出的人聲 → 字（音節）的開頭時間（秒）。
 * 中文字的開頭多半是子音：送氣、摩擦音（sh、ch、s、f…）會讓 2.5kHz 以下的音量掉 10～25dB。
 * 某一格的音量比前後 120 毫秒內的最大值低 SYL.dip dB 以上、而且是附近最低點 → 新的字從這裡開始。
 * （m、n、l 開頭的字音量只掉 5dB 左右，抓不到；這種字靠音高變化或歌詞對齊時再補。）
 */
export const SYL = { dip: 4, win: 0.12, floor: 30 };
/** dips（可選）：每個字開頭的音量谷底有多深（dB），越深越確定是新的字 */
export function syllableOnsets(v, sr, dips = null) {
  const n = 1024, hop = 256, kHi = Math.floor(2500 * n / sr);
  const lo = [];
  stft(v, n, hop, (f, mag) => { let a = 0; for (let k = 2; k <= kHi; k++) a += mag[k] * mag[k]; lo.push(10 * Math.log10(a + 1e-9)); });
  const sorted = [...lo].sort((a, b) => a - b), top = sorted[Math.floor(sorted.length * 0.95)];
  const w = Math.round(SYL.win * sr / hop), out = [];
  const maxIn = (a, b) => { let m = -Infinity; for (let i = Math.max(0, a); i < Math.min(lo.length, b); i++) if (lo[i] > m) m = lo[i]; return m; };
  for (let f = 1; f < lo.length - 1; f++) {
    if (lo[f] > lo[f - 1] || lo[f] > lo[f + 1]) continue;              // 只看谷底
    const left = maxIn(f - w, f), right = maxIn(f + 1, f + w + 1);
    if (right < top - SYL.floor) continue;                               // 後面要真的有唱
    const dip = Math.min(left, right) - lo[f];
    if (dip < SYL.dip) continue;
    const t = (f * hop) / sr;
    if (out.length && t - out[out.length - 1] < SYL.win) {               // 同一個子音只算一次（留比較深的）
      if (dips && dip > dips[dips.length - 1]) { out[out.length - 1] = t; dips[dips.length - 1] = dip; }
      continue;
    }
    out.push(t); if (dips) dips.push(dip);
  }
  return out;
}

/** 每格旋律線所在音高的顯著度 ÷ 其他音高（離它一個半音以上）的最高顯著度：主旋律有多突出 */
function withDominance(track, sal, frames) {
  const dom = new Float32Array(frames);
  for (let t = 0; t < frames; t++) {
    if (!track.pitch[t]) continue;
    const row = t * N_BINS, j0 = Math.round((track.pitch[t] - MIDI_LO) * PER_SEMI_BINS);
    let other = 0;
    for (let j = 0; j < N_BINS; j++) if (Math.abs(j - j0) > PER_SEMI_BINS && sal[row + j] > other) other = sal[row + j];
    dom[t] = sal[row + j0] / (other || 1e-9);
  }
  return { ...track, dom };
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
  let vocalBand;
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
  let melSal = sal, useVocals = false, partials = null, vocalDominant = false;
  if (melody && vocals && vocalRatio(vocals, signal) >= VOCAL_MIN) {
    useVocals = true;
    // Identify nearly isolated singing: residual accompaniment energy must
    // be small relative to the actual source. Do not assume every stem is solo.
    let residual = 0, total = 0;
    for (let i = 0; i < signal.length; i += 4) {
      residual += (signal[i] - vocals[i]) ** 2; total += signal[i] ** 2;
    }
    vocalDominant = total > 0 && residual / total < .10;
    melSal = new SalienceAccumulator(sr, nA, framesA);
    partials = vocalSpectrum(sr, nA, framesA);
    // Only retain the low harmonics needed to review octave jumps.
    vocalBand = { stride: 110, binScale: nA / sr, values: new Float32Array(framesA * 110) };
    stft(vocals, nA, hopA, (f, mag) => {
      melSal.frame(f, mag);
      partials.frame(f, mag);
      vocalBand.values.set(mag.subarray(0, vocalBand.stride), f * vocalBand.stride);
    });
  }
  const track = melSal && melody ? trackPitch(melSal.data, framesA, { refine: NOTE.mode === 'seg' && !!NOTE.refine }) : null;
  const syllableDip = useVocals ? [] : null;
  const syllables = useVocals ? syllableOnsets(vocals, sr, syllableDip) : null;
  // 沒人唱的地方（前奏、間奏）：從混音抓樂器的主旋律，附上「有多突出」，之後只留下夠清楚的小節
  const instTrack = useVocals ? withDominance(trackPitch(sal.data, framesA, { refine: NOTE.mode === 'seg' && !!NOTE.refine }), sal.data, framesA) : null;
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
  const tonalConcentration = new Float32Array(framesB);
  const tonalLo = Math.max(2, Math.ceil(39 * nB / sr)), tonalHi = Math.min(nB / 2 - 2, Math.floor(3000 * nB / sr));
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
  const accFill = NOTCH.fill && useVocals && vox;
  stft(signal, nB, hopB, (f, mag) => {
    const t = f * 12;
    let e = 0;
    for (let k = 1; k < nB / 2; k++) e += mag[k] * mag[k];
    rms[f] = Math.sqrt(e / nB);
    // 寬頻瞬態不應被投影成假和弦。窄頻音的能量集中在少數相鄰頻譜格；鼓的起音不能只看 12 音級的峰度。
    let bandEnergy = 0, strongest = 0;
    for (let k = tonalLo; k <= tonalHi; k++) {
      bandEnergy += mag[k] ** 2;
      if (mag[k] > mag[k - 1] && mag[k] >= mag[k + 1]) {
        strongest = Math.max(strongest, mag[k - 1] ** 2 + mag[k] ** 2 + mag[k + 1] ** 2);
      }
    }
    tonalConcentration[f] = bandEnergy ? strongest / bandEnergy : 0;
    const notch = vox ? notchMask(vox, f * hopB / hopA, hopB / hopA, sr, nB, notchBuf) : null;
    for (const m of map) {
      const k = m.k;
      // 只取頻譜峰值，減少雜訊與漏損
      if (mag[k] < mag[k - 1] || mag[k] < mag[k + 1]) continue;
      const p = mag[k] * mag[k] * m.w;
      if (m.isTreble) { trebleRaw[t + m.pc] += p; if (!(notch && notch[k])) treble[t + m.pc] += p; }
      if (m.isBass) bass[t + m.pc] += p * m.bw;
    }
  }, p => onProgress(0.45 + (accFill ? 0.4 : 0.55) * p));
  // 扣人聲時，伴奏剛好也在彈同一個音（人聲多半唱和弦音：晴天尾奏人聲唱 G、D，吉他的 G、D 也一起被扣掉，Cadd9 變成 Am），
  // 那個音就整個不見了。有分離出來的人聲時：被扣掉的那些頻率格，改用「混音減人聲」（伴奏）在同一格的聲音補回來。
  // 只補被扣掉的格子；沒有人聲的地方（前奏、間奏）完全不變。
  // 判斷「是不是音樂」仍用補回之前的（門檻是用它調的；補回和弦音後每拍的音變多，看起來比較不像單一音高）
  const trebleNotch = accFill ? treble.slice() : null;
  if (accFill) {
    // 只在真的有人唱的地方補：沒人唱時被扣掉的是樂器主旋律（晴天間奏），旋律音不是和弦音，本來就該扣掉，
    // 但分離模型會把它算成伴奏，補回來反而把旋律放回和弦裡。每段 hopB 的人聲／混音能量，視窗內人聲夠大聲才補
    const nBlk = framesB, ev = new Float64Array(nBlk), em = new Float64Array(nBlk);
    const acc = new Float32Array(signal.length);
    for (let i = 0; i < acc.length; i++) {
      acc[i] = signal[i] - vocals[i];
      const j = (i / hopB) | 0; ev[j] += vocals[i] * vocals[i]; em[j] += signal[i] * signal[i];
    }
    const sung = f => {
      let a = 0, b = 0;
      for (let j = Math.max(0, f - 2); j <= Math.min(nBlk - 1, f + 1); j++) { a += ev[j]; b += em[j]; }
      return b > 0 && Math.sqrt(a / b) >= NOTCH.sung;
    };
    stft(acc, nB, hopB, (f, mag) => {
      if (!sung(f)) return;
      const notch = notchMask(vox, f * hopB / hopA, hopB / hopA, sr, nB, notchBuf);
      if (!notch) return;
      const t = f * 12;
      for (const m of map) {
        const k = m.k;
        if (!m.isTreble || !notch[k] || mag[k] < mag[k - 1] || mag[k] < mag[k + 1]) continue;
        treble[t + m.pc] += mag[k] * mag[k] * m.w;
      }
    }, p => onProgress(0.85 + 0.15 * p));
  }

  return {
    vocalBand, partials: partials?.data, mixSalience: useVocals ? sal.data : null,
    onset, lowOnset, onsetRate: sr / hopA, salience: melody && melSal ? melSal.data : null, pitchTrack: melody ? track : null, fromVocals: useVocals, vocalDominant, syllables, syllableDip, instTrack,
    treble, trebleRaw, trebleNotch, bass, rms, tonalConcentration, chromaRate: sr / hopB,
    tuning, duration: signal.length / sr,
  };
}

/**
 * 人聲的基音與泛音所在的頻率格（標 1）。center：對應的拍點格位置，half：前後要看幾格。
 * 人聲有抖音、滑音，所以把視窗中央那段時間出現過的音高都算進去。
 */
export const NOTCH = { harmonics: 12, cents: 70, minStrength: 0.15, fill: 1, sung: 0.15 };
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
