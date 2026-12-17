// 把音檔解碼成 22050Hz 單聲道（分析用）。iPhone 記憶體有限，所以直接用低取樣率解碼。
import { resample, ANALYSIS_SR } from '../analysis/resample.js';
export { ANALYSIS_SR, resample };
const SEP_SR = 44100; // 人聲分離模型的取樣率

/**
 * stereo：另外回傳 44.1kHz 的左右聲道（人聲分離模型要用）。這時用 44.1kHz 解碼，單聲道再自己降到 22050Hz。
 */
export async function decodeToMono(blob, { maxSeconds = Infinity, stereo = false, monoRate = ANALYSIS_SR } = {}) {
  const data = await blob.arrayBuffer();
  let buffer;
  try {
    // OfflineAudioContext 會在解碼時直接重新取樣，省記憶體（不需要分離人聲時直接解成 22050Hz）
    const ctx = stereo ? new OfflineAudioContext(2, 1, SEP_SR) : new OfflineAudioContext(1, 1, monoRate);
    buffer = await decode(ctx, data);
  } catch (e) {
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    try { buffer = await decode(ctx, await blob.arrayBuffer()); }
    finally { ctx.close?.(); }
  }
  const duration = buffer.duration;
  const sr = buffer.sampleRate;
  const len = Math.min(buffer.length, Math.floor(maxSeconds * sr));
  const mono = new Float32Array(len);
  const ch = buffer.numberOfChannels;
  for (let c = 0; c < ch; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < len; i++) mono[i] += d[i] / ch;
  }
  const signal = sr === monoRate ? mono : resample(mono, sr, monoRate);
  let chans = null;
  if (stereo) {
    const pick = c => { const d = buffer.getChannelData(Math.min(c, ch - 1)).slice(0, len); return sr === SEP_SR ? d : resample(d, sr, SEP_SR); };
    chans = [pick(0), pick(1)];
  }
  return { signal, sampleRate: monoRate, duration, stereo: chans };
}

function decode(ctx, data) {
  return new Promise((resolve, reject) => {
    const p = ctx.decodeAudioData(data, resolve, () => reject(new Error('無法解碼這個音檔，請改用 mp3、m4a 或 wav')));
    if (p && p.then) p.then(resolve, () => reject(new Error('無法解碼這個音檔，請改用 mp3、m4a 或 wav')));
  });
}

/**
 * 影片（例如螢幕錄影）→ 只留聲音的 WAV（32kHz 單聲道），頭尾的靜音剪掉。
 * 影片檔很大，轉成音訊後只存音訊，省下手機空間。
 */
export const STORE_SR = 32000;
export const MAX_VIDEO_MB = 600;
export async function videoToAudio(blob,onOffset=()=>{}) {
  if (blob.size > MAX_VIDEO_MB * 1024 * 1024) throw new Error(`影片太大（超過 ${MAX_VIDEO_MB} MB），請先在「照片」App 把頭尾裁掉再選`);
  let buffer;
  const data = await blob.arrayBuffer();
  try {
    buffer = await decode(new OfflineAudioContext(1, 1, STORE_SR), data);
  } catch {
    throw new Error('讀不到這個影片的聲音。請確認錄影時有聲音（螢幕錄影時麥克風關閉、手機不要靜音）');
  }
  const ch = buffer.numberOfChannels, n = buffer.length, sr = buffer.sampleRate;
  const mono = new Float32Array(n);
  for (let c = 0; c < ch; c++) { const d = buffer.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[i] / ch; }
  const [a, b] = trimSilence(mono, sr);onOffset(a/sr);
  if (b - a < sr * 4) throw new Error('影片裡幾乎沒有聲音。錄影時要讓影片的聲音播出來（麥克風關閉、不要靜音）');
  return new Blob([wavBytes(mono.subarray(a, b), sr)], { type: 'audio/wav' });
}

/** 找出有聲音的範圍（前後各留 0.3 秒） */
export function trimSilence(x, sr) {
  const win = Math.round(sr * 0.05);
  let peak = 0;
  for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > peak) peak = v; }
  const thr = Math.max(1e-4, peak * 0.01); // 比最大音量小 40 dB 算靜音
  const loud = i => { let s = 0; for (let k = i; k < Math.min(x.length, i + win); k++) s = Math.max(s, Math.abs(x[k])); return s > thr; };
  let a = 0; while (a < x.length && !loud(a)) a += win;
  let b = x.length; while (b > a && !loud(Math.max(0, b - win))) b -= win;
  return [Math.max(0, a - Math.round(sr * 0.3)), Math.min(x.length, b + Math.round(sr * 0.3))];
}

/** Float32 → 16-bit PCM WAV */
export function wavBytes(x, sr) {
  const buf = new ArrayBuffer(44 + x.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + x.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, x.length * 2, true);
  let peak = 0;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  const g = peak > 1 ? 1 / peak : 1;
  for (let i = 0; i < x.length; i++) v.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round(x[i] * g * 32767))), true);
  return buf;
}
