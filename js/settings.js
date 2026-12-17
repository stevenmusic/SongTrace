// 使用者設定（存在 localStorage）
const KEY = 'songtrace.settings';
const DEFAULTS = {
  theme: 'auto',        // light | dark | auto
  chordSize: 26,         // 和弦字級（px），最小 20
  notation: 'letter',    // letter（英文和弦）| roman（級數）| both（級數＋英文）
  numeralStyle: 'number', // number（1 2m7 b7）| roman（I ii7 bVII）
  minorSystem: 'vi',     // vi：小調用關係大調的級數；i：小調主和弦記為 i
  leadView: 'staff',
  view: 'staff',        // chords（和弦譜）| jianpu（簡譜）| staff（五線譜）| piano（鋼琴伴奏）
  diagrams: 'off',       // 譜面上方的和弦圖：off | guitar | ukulele | mandolin
  lastInstrument: 'guitar',
  leftFeel: 'auto', leftSolo: false,
  autoLyrics: true,
  pianoLevel: 'mid',     // 鋼琴伴奏程度：easy | mid | hard
  pianoSound: true,      // 播放時加上鋼琴聲
  pianoOriginal: true,   // 播放時保留原曲聲音
};

let cache = null;
const listeners = new Set();

export function getSettings() {
  if (!cache) {
    try { cache = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
    catch { cache = { ...DEFAULTS }; }
  }
  return cache;
}

export function setSetting(name, value) {
  const s = getSettings();
  s[name] = value;
  localStorage.setItem(KEY, JSON.stringify(s));
  applySettings();
  listeners.forEach(fn => fn(name, value));
}

export function onSettingsChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

const media = matchMedia('(prefers-color-scheme: dark)');
media.addEventListener?.('change', () => applySettings());

export function applySettings() {
  const s = getSettings();
  const theme = s.theme === 'auto' ? (media.matches ? 'dark' : 'light') : s.theme;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.setProperty('--chord-size', Math.max(20, s.chordSize) + 'px');
  const meta = document.querySelectorAll('meta[name="theme-color"]');
  meta.forEach(m => m.setAttribute('content', theme === 'dark' ? '#100f0e' : '#f7f7f5'));
}
