// SongTrace 主程式：畫面切換
import { applySettings } from './settings.js';
import { renderHome } from './ui/home.js';
import './ui/sheet-features.js';

applySettings();

const app = document.getElementById('app');
let cleanup = null;

/** 切換畫面。每個畫面函式回傳 { el, destroy? } */
export async function go(screen, ...args) {
  if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
  document.getElementById('sheet-layer').replaceChildren();
  const view = await screen(...args);
  app.replaceChildren(view.el);
  cleanup = view.destroy || null;
  window.scrollTo(0, 0);
}

export const nav = { home: () => go(renderHome) };

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

nav.home();
