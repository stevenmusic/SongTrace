// 在背景執行緒分析，畫面不會卡住
import { analyzeSignal } from './analyze.js';
import { separateVocals, SEP } from './separate.js';
import { resample } from './resample.js';

const ORT_URL = new URL('../../vendor/ort/ort.wasm.bundle.min.mjs', import.meta.url).href;
const MODEL_URL = new URL('../../models/spleeter-vocals.onnx', import.meta.url).href;

/**
 * 下載（第一次約 55MB，之後從快取讀）並載入人聲分離模型。
 * step(名稱)：目前做到哪一步（失敗時告訴使用者是哪一步壞了）。
 */
async function loadSeparator(onProgress, step) {
  step('載入分離引擎');
  const ort = await import(ORT_URL);
  ort.env.wasm.wasmPaths = new URL('../../vendor/ort/', import.meta.url).href;
  ort.env.wasm.numThreads = 1; // GitHub Pages 沒有跨來源隔離，不能開多執行緒
  step('下載模型');
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error('模型下載失敗 ' + res.status);
  const total = +res.headers.get('content-length') || 39318336;
  const reader = res.body.getReader();
  let buf = new Uint8Array(total);
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (got + value.length > buf.length) throw new Error('模型大小不符');
    buf.set(value, got); got += value.length;
    onProgress(got / total);
  }
  step('建立模型（需要約 300MB 記憶體）');
  const session = await ort.InferenceSession.create(buf.subarray(0, got), { executionProviders: ['wasm'] });
  buf = null;
  return {
    run: async x => (await session.run({ x: new ort.Tensor('float32', x, [2, 1, SEP.split, SEP.bins]) })).y.data,
    release: () => session.release?.().catch?.(() => {}),
  };
}

self.onmessage = async e => {
  let { signal, sampleRate, stereo, options } = e.data;
  e.data.stereo = null; // 只留這裡的參考，用完設成 null 才會被回收
  let last = 0;
  const report = p => {
    const now = Date.now();
    if (now - last > 120 || p.progress >= 1) { last = now; self.postMessage({ type: 'progress', ...p }); }
  };
  try {
    // 1. 人聲分離（要抓旋律、而且有 44.1kHz 的原始聲道時）。
    //    失敗就退回用混音抓旋律，但要把「哪一步、為什麼」告訴使用者（不能默默換掉：混音抓的旋律會混進很多伴奏的音）
    let vocals = null, sepShare = 0, sep = null;
    if (options.melody && !stereo) sep = { ok: false, step: '解碼', message: '沒有拿到 44.1kHz 的左右聲道' };
    if (options.melody && stereo) {
      sepShare = 0.45;
      let step = '開始';
      let sepr = null;
      try {
        sepr = await loadSeparator(p => report({ stage: '下載人聲分離模型（只有第一次）', progress: 0.1 * p }), s => { step = s; });
        step = '分離人聲';
        const v = await separateVocals(stereo, sepr.run, p => report({ stage: '分離人聲', progress: 0.1 + 0.35 * p }));
        stereo = null; // 立體聲用完就放掉，後面的分析才有記憶體
        step = '降取樣';
        vocals = resample(v, SEP.sr, sampleRate);
        sep = { ok: true };
      } catch (err) {
        sep = { ok: false, step, message: err?.message || String(err) };
      }
      sepr?.release();
      stereo = null;
    }
    // 2. 和弦、拍點、旋律
    const result = analyzeSignal(signal, sampleRate,
      p => report({ ...p, progress: sepShare + (1 - sepShare) * p.progress }), { ...options, vocals });
    if (sep && sep.ok && !result.fromVocals) sep = { ok: false, step: '檢查人聲', message: '分離出來的人聲太小聲（可能是純音樂）' };
    delete result.fromVocals;
    if (sep) result.doc.melodySource = sep.ok ? 'vocals' : { mix: true, step: sep.step, message: sep.message };
    self.postMessage({ type: 'done', result });
  } catch (err) {
    self.postMessage({ type: 'error', message: err.message || String(err) });
  }
};
