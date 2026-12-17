import { detectInstrument } from './instruments.js';

self.onmessage = async ({ data: { signal, sampleRate, mode, method, compact: compactRequest } }) => {
  const progress = p => self.postMessage({ type: 'progress', p });
  let fallback = false;
  let transkunFallback = false;
  const instrument = mode === 'guitar' ? '吉他' : '鋼琴';
  try {
    if (mode === 'piano' && method === 'transkun') {
      let model;
      try {
        const m = await import('./transkun.js');
        self.postMessage({ type: 'progress', p: 0, stage: '載入 Transkun 鋼琴模型（約 56 MB）' });
        // Abort an unavailable remote model before continuing to the built-in method.
        const abort = new AbortController();
        const timeout = setTimeout(() => abort.abort(), 120000);
        try { model = await m.loadTranskun({ abort: abort.signal }); }
        finally { clearTimeout(timeout); }
        const compact = compactRequest || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
          (navigator.deviceMemory && navigator.deviceMemory <= 4);
        const events = await m.transkun(signal, sampleRate, model,
          p => self.postMessage({ type: 'progress', p, stage: 'Transkun 鋼琴辨識' }), { segmentSeconds: compact ? 8 : 16 });
        self.postMessage({ type: 'done', events, method: 'transkun', compact: !!compact });
        return;
      } catch (err) {
        transkunFallback = true;
        method = 'model';
        console.warn('Transkun unavailable:', err?.message || String(err));
      } finally { if (model) await model.release().catch(() => {}); }
    }
    if ((mode === 'piano' || mode === 'guitar') && method === 'model') {
      let model;
      try {
        const m = await import('./basic-pitch.js');
        self.postMessage({ type: 'progress', p: 0, stage: transkunFallback
          ? 'Transkun 無法使用，改用 Basic Pitch' : '載入' + instrument + '辨識模型' });
        model = await m.loadBasicPitch();
        const piano = mode === 'piano';
        const primary = await m.basicPitch(signal, sampleRate, model, p => progress(piano ? p * 0.85 : p), m.PIANO_EXPERIMENTAL);
        // Same model and thresholds as the guitar evaluation, no piano tail corrections.
        const events = piano
          ? m.shortenMatchedPianoTails(primary, detectInstrument(signal, sampleRate, mode, p => progress(0.85 + p * 0.15)))
          : primary;
        self.postMessage({ type: 'done', events, method: 'model', transkunFallback });
        return;
      } catch (err) {
        fallback = true;
        console.warn('SongTrace instrument model unavailable:', err?.message || String(err));
      } finally { if (model) await model.release().catch(() => {}); }
    }
    const events = detectInstrument(signal, sampleRate, mode, p => {
      if (fallback) self.postMessage({ type: 'progress', p, stage: instrument + '模型無法使用，改用訊號分析' });
      else progress(p);
    });
    self.postMessage({ type: 'done', events, method: 'dsp', fallback, transkunFallback });
  } catch (err) {
    self.postMessage({ type: 'error', message: err?.message || String(err) });
  }
};
