// 在背景執行緒分析，畫面不會卡住
import { analyzeSignal } from './analyze.js';

self.onmessage = e => {
  const { signal, sampleRate, options } = e.data;
  try {
    let last = 0;
    const result = analyzeSignal(signal, sampleRate, p => {
      const now = Date.now();
      if (now - last > 120 || p.progress >= 1) { last = now; self.postMessage({ type: 'progress', ...p }); }
    }, options);
    self.postMessage({ type: 'done', result });
  } catch (err) {
    self.postMessage({ type: 'error', message: err.message || String(err) });
  }
};
