// 離線快取：網路優先（確保拿到最新版），沒網路時用快取
const CACHE = 'songtrace-v10';
const CDN = 'cdn.jsdelivr.net'; // 固定版本的套件（五線譜元件）：快取優先

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    // 只清掉舊版 App 的快取；鋼琴取樣（songtrace-piano-*）要留著，不然每次更新都要重新下載
    for (const k of await caches.keys()) if (k !== CACHE && !k.startsWith('songtrace-piano-')) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname === CDN) {
    e.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') (await caches.open(CACHE)).put(req, res.clone());
      return res;
    })());
    return;
  }
  if (url.origin !== location.origin || url.pathname.includes('/tests/')) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(req, { cache: 'no-cache' });
      if (res.ok) (await caches.open(CACHE)).put(req, res.clone());
      return res;
    } catch (err) {
      const hit = await caches.match(req, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
