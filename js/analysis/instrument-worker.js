import { detectInstrument } from './instruments.js';

self.onmessage = async ({ data: { signal, sampleRate, mode, method } }) => {
  const progress = p => self.postMessage({ type: 'progress', p });
  let fallback = false;
  try {
    if (mode === 'piano' && method === 'model') {
      let model;
      try {
        const m = await import('./basic-pitch.js');
        self.postMessage({ type: 'progress', p: 0, stage: '載入鋼琴辨識模型' });
        model = await m.loadBasicPitch();
        const primary = await m.basicPitch(signal, sampleRate, model, p => progress(p * 0.85), m.PIANO_EXPERIMENTAL);
        const reference = detectInstrument(signal, sampleRate, mode, p => progress(0.85 + p * 0.15));
        self.postMessage({ type: 'done', events: m.shortenMatchedPianoTails(primary, reference), method: 'model' });
        return;
      } catch (err) {
        fallback = true;
        console.warn('SongTrace piano model unavailable:', err?.message || String(err));
      } finally { if (model) await model.release().catch(() => {}); }
    }
    const events = detectInstrument(signal, sampleRate, mode, p => {
      if (fallback) self.postMessage({ type: 'progress', p, stage: '鋼琴模型無法使用，改用訊號分析' });
      else progress(p);
    });
    self.postMessage({ type: 'done', events, method: 'dsp', fallback });
  } catch (err) {
    self.postMessage({ type: 'error', message: err?.message || String(err) });
  }
};
