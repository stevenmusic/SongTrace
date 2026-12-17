// 從影音平台連結匯入：貼上連結 → 開啟影片 → 螢幕錄影 → 選擇錄影檔 → 分析
import { h, openPanel, toast } from './dom.js';
import { flow } from '../flow.js';
import { parseMediaLink, fetchTitle, savePending, loadPending, clearPending } from '../import/link.js';

const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** 選擇錄影檔的輸入欄位（影片或音檔都可以） */
function pickRecording(link) {
  const input = h('input', { type: 'file', accept: 'video/*,audio/*,.mov,.mp4,.m4v,.m4a,.mp3,.wav', class: 'hidden' });
  input.addEventListener('change', () => {
    const f = input.files[0];
    input.remove();
    if (!f) return;
    clearPending();
    flow.newProject(f, { source: { url: link.url, platform: link.platform, platformName: link.platformName }, name: link.title || null });
  });
  document.body.append(input);
  input.click();
}

export function openLinkImport(prefill = '') {
  const input = h('input', { class: 'text', type: 'url', placeholder: '貼上 YouTube、Bilibili… 的影片連結', value: prefill, autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
  const info = h('div', { class: 'link-info' });
  const steps = h('div');
  let link = null;

  async function check() {
    link = parseMediaLink(input.value);
    steps.replaceChildren();
    if (!input.value.trim()) { info.replaceChildren(); return; }
    if (!link) { info.replaceChildren(h('p', { class: 'err' }, '這不是網址，請貼上影片的分享連結')); return; }
    info.replaceChildren(h('p', null, h('b', null, link.platformName), link.videoId ? h('span', { class: 'muted' }, `　影片 ${link.videoId}`) : null));
    renderSteps();
    const title = await fetchTitle(link);
    if (title && link && parseMediaLink(input.value)?.url === link.url) {
      link.title = title;
      info.replaceChildren(h('p', null, h('b', null, link.platformName), '　', title));
    }
  }

  function renderSteps() {
    steps.replaceChildren(
      link.drm ? h('p', { class: 'banner' }, `${link.platformName} 的音樂有著作權保護，螢幕錄影通常錄不到聲音。建議改用 YouTube 上同一首歌的連結，或直接匯入你的音檔。`) : null,
      h('ol', { class: 'steps' },
        h('li', null, h('b', null, '開啟影片'), '，先停在開頭。',
          h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => { savePending(link); window.open(link.url, '_blank', 'noopener'); } }, '↗ 開啟影片'))),
        h('li', null, h('b', null, '螢幕錄影'), isIOS
          ? '：從右上角往下滑開「控制中心」→ 點「螢幕錄製」⏺（長按可確認麥克風是關的）→ 回到影片按播放，播完整首後點左上角紅色時間停止。錄影會存到「照片」。'
          : '：用手機或電腦的螢幕錄影功能，錄下整首歌（要錄到聲音）。'),
        h('li', null, h('b', null, '回到這裡，選擇錄影檔'), '。可以先在「照片」把頭尾裁掉，不裁也沒關係，前後的靜音會自動剪掉。',
          h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => { close(); pickRecording(link); } }, '選擇錄影檔'))),
      ),
      h('p', { class: 'muted small' }, '為什麼不能直接下載？影音平台不允許第三方下載音訊，瀏覽器也會擋。錄影檔只在這台裝置分析，只會儲存音訊，不會上傳。請只用於個人練習。'),
    );
  }

  input.addEventListener('input', check);
  const pasteBtn = navigator.clipboard?.readText ? h('button', { class: 'btn', onclick: async () => {
    try { input.value = await navigator.clipboard.readText(); check(); }
    catch { toast('無法讀取剪貼簿，請長按輸入欄位選「貼上」'); }
  } }, '貼上') : null;

  const close = openPanel(h('div', null,
    h('h3', null, '從影音連結匯入'),
    h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, input, pasteBtn),
    info, steps,
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => close() }, '關閉')),
  ));
  if (prefill) check();
  return close;
}

/** 首頁提示：上次匯入到一半（去錄影了） */
export function pendingBanner(refresh) {
  const p = loadPending();
  if (!p) return null;
  return h('div', { class: 'banner pending-link' },
    h('div', { class: 'grow' }, h('b', null, '繼續匯入'), `　${p.title || p.platformName}`, h('div', { class: 'muted small' }, '錄好影片了嗎？選擇錄影檔就會開始分析。')),
    h('div', { class: 'row', style: { margin: 0 } },
      h('button', { class: 'btn primary', onclick: () => pickRecording(p) }, '選擇錄影檔'),
      h('button', { class: 'btn', onclick: () => { clearPending(); refresh(); } }, '取消')));
}
