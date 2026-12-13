// 在背景執行緒分析，畫面不會卡住
import { analyzeSignal } from './analyze.js';
import { separateVocals, SEP } from './separate.js';
import { resample } from './resample.js';

const ORT_URL = new URL('../../vendor/ort/ort.wasm.bundle.min.mjs', import.meta.url).href;
const MODEL_URL = new URL('../../models/spleeter-vocals.onnx', import.meta.url).href;

/** 下載（第一次約 55MB，之後從快取讀）並載入人聲分離模型 */
async function loadSeparator(onProgress) {
  const ort = await import(ORT_URL);
  ort.env.wasm.wasmPaths = new URL('../../vendor/ort/', import.meta.url).href;
  ort.env.wasm.numThreads = 1; // GitHub Pages 沒有跨來源隔離，不能開多執行緒
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error('模型下載失敗 ' + res.status);
  const total = +res.headers.get('content-length') || 39318336;
  const reader = res.body.getReader();
  const buf = new Uint8Array(total);
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (got + value.length > buf.length) throw new Error('模型大小不符');
    buf.set(value, got); got += value.length;
    onProgress(got / total);
  }
  const session = await ort.InferenceSession.create(buf.subarray(0, got), { executionProviders: ['wasm'] });
  return async x => (await session.run({ x: new ort.Tensor('float32', x, [2, 1, SEP.split, SEP.bins]) })).y.data;
}

self.onmessage = async e => {
  const { signal, sampleRate, stereo, options } = e.data;
  let last = 0;
  const report = p => {
    const now = Date.now();
    if (now - last > 120 || p.progress >= 1) { last = now; self.postMessage({ type: 'progress', ...p }); }
  };
  try {
    // 1. 人聲分離（要抓旋律、而且有 44.1kHz 的原始聲道時）。失敗就退回用混音抓旋律
    let vocals = null, sepShare = 0;
    if (options.melody && stereo) {
      sepShare = 0.45;
      try {
        const run = await loadSeparator(p => report({ stage: '下載人聲分離模型（只有第一次）', progress: 0.1 * p }));
        const v = await separateVocals(stereo, run, p => report({ stage: '分離人聲', progress: 0.1 + 0.35 * p }));
        vocals = resample(v, SEP.sr, sampleRate);
      } catch (err) {
        self.postMessage({ type: 'warn', message: '人聲分離失敗，改用完整混音抓旋律：' + (err.message || err) });
      }
    }
    // 2. 和弦、拍點、旋律
    const result = analyzeSignal(signal, sampleRate,
      p => report({ ...p, progress: sepShare + (1 - sepShare) * p.progress }), { ...options, vocals });
    self.postMessage({ type: 'done', result });
  } catch (err) {
    self.postMessage({ type: 'error', message: err.message || String(err) });
  }
};
