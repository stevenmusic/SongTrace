// 分析流程：音訊 → 特徵 → 拍點 → 小節 → 和弦 → 調性 → 段落
// 純運算、不碰 DOM，可在 Web Worker 和 Node（測試）中執行。
import { computeFeatures } from './dsp.js';
import { detectBeats } from './beats.js';
import { beatFeatures, decodeChords } from './chords.js';
import { detectMeter, makeBars } from './meter.js';
import { detectKey, withLengths } from './key.js';
import { detectSections } from './segments.js';

export function analyzeSignal(signal, sr, onProgress = () => {}) {
  const stage = (name, a, b) => p => onProgress({ stage: name, progress: a + (b - a) * p });
  const feat = computeFeatures(signal, sr, stage('計算頻譜', 0, 0.75));
  onProgress({ stage: '偵測拍點與速度', progress: 0.77 });
  const { times, bpm } = detectBeats(feat);
  onProgress({ stage: '找小節線', progress: 0.82 });
  const bf = beatFeatures(feat, times);
  const { beatsPerBar, first } = detectMeter(bf, times, feat);
  const bars = makeBars(first, times.length, beatsPerBar);
  onProgress({ stage: '辨識和弦', progress: 0.86 });
  const chords = decodeChords(bf, { bars, beatsPerBar });
  onProgress({ stage: '判斷調性與段落', progress: 0.93 });
  const { key } = detectKey(withLengths(chords, bf.length), bf);
  const sections = detectSections({ bf, bars, chords, key, beatsPerBar });
  onProgress({ stage: '完成', progress: 1 });
  return {
    doc: { beats: times, bpm, beatsPerBar, bars, chords, key, sections },
    features: packFeatures(feat),
  };
}

/** 存檔用的特徵（之後改拍點時重新計算和弦不必重新分析音檔） */
function packFeatures(feat) {
  const q = a => { const out = new Uint16Array(a.length); let m = 0; for (const v of a) if (v > m) m = v; for (let i = 0; i < a.length; i++) out[i] = m ? Math.round(65535 * Math.sqrt(a[i] / m)) : 0; return out; };
  return {
    chromaRate: feat.chromaRate, onsetRate: feat.onsetRate, duration: feat.duration, tuning: feat.tuning,
    treble: q(feat.treble), bass: q(feat.bass), rms: q(feat.rms),
    onset: q(feat.onset), lowOnset: q(feat.lowOnset),
  };
}

/** 讀回存檔的特徵（數值已壓縮，但比例關係不變） */
export function unpackFeatures(p) {
  const u = a => Float32Array.from(a, v => (v / 65535) ** 2);
  return { ...p, treble: u(p.treble), bass: u(p.bass), rms: u(p.rms), onset: u(p.onset), lowOnset: u(p.lowOnset) };
}
