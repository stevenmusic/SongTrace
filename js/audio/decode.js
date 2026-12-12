// 把音檔解碼成 22050Hz 單聲道（分析用）。iPhone 記憶體有限，所以直接用低取樣率解碼。
export const ANALYSIS_SR = 22050;

export async function decodeToMono(blob, { maxSeconds = Infinity } = {}) {
  const data = await blob.arrayBuffer();
  let buffer;
  try {
    // OfflineAudioContext 會在解碼時直接重新取樣到 22050Hz，省下一半以上記憶體
    const ctx = new OfflineAudioContext(1, 1, ANALYSIS_SR);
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
  const signal = sr === ANALYSIS_SR ? mono : resample(mono, sr, ANALYSIS_SR);
  return { signal, sampleRate: ANALYSIS_SR, duration };
}

function decode(ctx, data) {
  return new Promise((resolve, reject) => {
    const p = ctx.decodeAudioData(data, resolve, () => reject(new Error('無法解碼這個音檔，請改用 mp3、m4a 或 wav')));
    if (p && p.then) p.then(resolve, () => reject(new Error('無法解碼這個音檔，請改用 mp3、m4a 或 wav')));
  });
}

/** 簡單的線性內插重新取樣（先做低通平均以免混疊） */
export function resample(x, from, to) {
  const ratio = from / to;
  const n = Math.floor(x.length / ratio);
  const out = new Float32Array(n);
  const w = Math.max(1, Math.round(ratio));
  for (let i = 0; i < n; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    let s = 0, c = 0;
    for (let k = 0; k < w && i0 + k < x.length; k++) { s += x[i0 + k]; c++; }
    out[i] = c ? s / c : 0;
  }
  return out;
}
