// SongTrace 主程式：畫面切換
import { applySettings } from './settings.js';
import { renderHome } from './ui/home.js';
import './ui/sheet-features.js';
import './ui/instrument-analysis.js';
import './ui/guitar-tab.js';
import './ui/score-workspaces.js';
import './ui/drum-preview.js';
import { initLicense } from './license-glue.js';
import { openPaywall, licenseSection } from './ui/paywall.js';
import { sheetHooks } from './ui/sheet-hooks.js';
import { flow } from './flow.js';
import { openLinkImport } from './ui/link-import.js';
import { entitlement, FREE_SECONDS, LICENSE_ON } from './entitlement.js';
import { h, toast, errMsg } from './ui/dom.js';

applySettings();

// 沒預料到的錯誤也顯示出來，不要讓畫面「沒有任何反應」
const showError = msg => { try { if (document.getElementById('toast')) toast('發生錯誤：' + msg, 6000); } catch {} };
// 瀏覽器自己的無害訊息（版面調整時的 ResizeObserver、跨網域腳本的 "Script error."）不顯示
const harmless = m => /ResizeObserver loop|^Script error\.?$/i.test(m || '');
window.addEventListener('error', e => { if (e.message && !harmless(e.message)) showError(e.message); });
window.addEventListener('unhandledrejection', e => { const m = errMsg(e.reason); if (!harmless(m) && e.reason?.name !== 'AbortError') showError(m); });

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

sheetHooks.openPaywall = openPaywall;
sheetHooks.reanalyze = ctx => flow.reanalyze(ctx.project.id);
sheetHooks.redoMelody = ctx => flow.redoMelody(ctx.ed.toProject());
flow.settingsExtra = LICENSE_ON ? close => licenseSection(close) : null;
sheetHooks.settingsExtra = flow.settingsExtra;
flow.licenseBanner = () => entitlement.paid ? null : h('div', { class: 'banner' },
  h('div', { class: 'grow' }, `免費版：只分析前 ${FREE_SECONDS} 秒、不能匯出。`),
  h('button', { class: 'btn primary', onclick: openPaywall }, '升級'));

// Android 從 YouTube 等 App「分享」到 SongTrace 時，連結會放在網址參數裡
function sharedLink() {
  const q = new URLSearchParams(location.search);
  const t = [q.get('url'), q.get('text'), q.get('title')].filter(Boolean).join(' ');
  if (t) history.replaceState(null, '', location.pathname);
  return t;
}

initLicense().finally(async () => {
  const shared = sharedLink();
  await nav.home();
  if (shared) openLinkImport(shared);
});
