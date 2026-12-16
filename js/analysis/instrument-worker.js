import { detectInstrument } from './instruments.js';

self.onmessage = ({ data: { signal, sampleRate, mode } }) => {
  try {
    const events = detectInstrument(signal, sampleRate, mode,
      p => self.postMessage({ type: 'progress', p }));
    self.postMessage({ type: 'done', events });
  } catch (err) {
    self.postMessage({ type: 'error', message: err?.message || String(err) });
  }
};
