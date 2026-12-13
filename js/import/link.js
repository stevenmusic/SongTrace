// 影音平台連結：辨識平台、取得標題、記住「匯入到一半」的連結
// 注意：瀏覽器無法直接下載平台上的音訊（跨網域限制，平台條款也不允許），
// 所以流程是「開啟影片 → iPhone 螢幕錄影 → 選擇錄影檔」，錄影檔在手機上解碼分析，不會上傳。

const PLATFORMS = [
  { id: 'ytmusic', name: 'YouTube Music', re: /(^|\.)music\.youtube\.com$/ },
  { id: 'youtube', name: 'YouTube', re: /(^|\.)youtube\.com$|(^|\.)youtu\.be$|(^|\.)youtube-nocookie\.com$/ },
  { id: 'bilibili', name: 'Bilibili', re: /(^|\.)bilibili\.com$|(^|\.)b23\.tv$/ },
  { id: 'spotify', name: 'Spotify', re: /(^|\.)spotify\.com$|(^|\.)spotify\.link$/ },
  { id: 'applemusic', name: 'Apple Music', re: /(^|\.)music\.apple\.com$/ },
  { id: 'soundcloud', name: 'SoundCloud', re: /(^|\.)soundcloud\.com$/ },
  { id: 'vimeo', name: 'Vimeo', re: /(^|\.)vimeo\.com$/ },
  { id: 'instagram', name: 'Instagram', re: /(^|\.)instagram\.com$/ },
  { id: 'facebook', name: 'Facebook', re: /(^|\.)facebook\.com$|(^|\.)fb\.watch$/ },
  { id: 'tiktok', name: 'TikTok', re: /(^|\.)tiktok\.com$/ },
  { id: 'douyin', name: '抖音', re: /(^|\.)douyin\.com$/ },
  { id: 'kkbox', name: 'KKBOX', re: /(^|\.)kkbox\.com$/ },
  { id: 'streetvoice', name: 'StreetVoice', re: /(^|\.)streetvoice\.com$/ },
];

// 會擋螢幕錄音的平台（有版權保護的串流音樂）
const DRM = new Set(['spotify', 'applemusic', 'kkbox']);

/** 從一段文字（可能是整段分享文字）找出網址並辨識平台 */
export function parseMediaLink(text) {
  const m = String(text || '').match(/https?:\/\/[^\s<>"'，。）)]+/i);
  if (!m) return null;
  let url;
  try { url = new URL(m[0]); } catch { return null; }
  const host = url.hostname.toLowerCase();
  const p = PLATFORMS.find(x => x.re.test(host)) || { id: 'other', name: host.replace(/^www\./, '') };
  const out = { url: url.href, platform: p.id, platformName: p.name, drm: DRM.has(p.id) };
  if (p.id === 'youtube' || p.id === 'ytmusic') {
    const id = host.endsWith('youtu.be') ? url.pathname.slice(1).split('/')[0]
      : url.searchParams.get('v') || (url.pathname.match(/\/(?:shorts|embed|live)\/([\w-]{6,})/) || [])[1];
    if (id) { out.videoId = id; out.url = `https://www.youtube.com/watch?v=${id}`; }
  }
  return out;
}

/** 試著取得影片標題（YouTube／Vimeo 的公開 oEmbed）；失敗就回傳 null */
export async function fetchTitle(link) {
  const ep = link.platform === 'youtube' || link.platform === 'ytmusic' ? 'https://www.youtube.com/oembed?format=json&url='
    : link.platform === 'vimeo' ? 'https://vimeo.com/api/oembed.json?url=' : null;
  if (!ep) return null;
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 5000);
    const r = await fetch(ep + encodeURIComponent(link.url), { signal: ctl.signal });
    clearTimeout(t);
    if (!r.ok) return null;
    const j = await r.json();
    return typeof j.title === 'string' ? j.title.slice(0, 120) : null;
  } catch { return null; }
}

// 切去錄影 App 時頁面可能被系統關掉，回來時要接著做
const PENDING = 'songtrace.pendingLink';
export function savePending(link) { try { localStorage.setItem(PENDING, JSON.stringify({ ...link, at: Date.now() })); } catch { /* 空間不足時略過 */ } }
export function loadPending() {
  try {
    const p = JSON.parse(localStorage.getItem(PENDING) || 'null');
    if (p && Date.now() - p.at < 2 * 24 * 3600e3) return p;
  } catch { /* 格式錯誤時當成沒有 */ }
  return null;
}
export function clearPending() { localStorage.removeItem(PENDING); }

/** 影片檔（螢幕錄影）判斷 */
export const isVideoFile = f => /^video\//.test(f.type) || /\.(mov|m4v|mp4|webm|3gp)$/i.test(f.name);
