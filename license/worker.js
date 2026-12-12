/**
 * MTK License Worker — Gumroad 授權驗證中繼站（Cloudflare Worker）
 *
 * 需要的設定（Cloudflare 後台 → Worker → Settings）：
 *   KV 綁定      LICENSES        記錄每組授權碼用過的裝置
 *   Secret       PRIVATE_KEY_JWK keygen.html 產生的私鑰（整段 JSON）
 *   Secret       ADMIN_SECRET    你自己的管理密碼（重設裝置用）
 *   Variable     PRODUCTS        例：{"autoscore":{"product_id":"xxxx==","max_devices":3}}
 *   Variable     ALLOWED_ORIGINS 例：https://stevenmusic.github.io
 *
 * 裝置名額：超過 60 天沒用的裝置會自動釋出。
 *
 * API：
 *   POST /activate    {app, license_key, device_id, device_name}  啟用或重新驗證
 *   POST /deactivate  {app, license_key, device_id}               釋出這台裝置的名額
 *   POST /admin/reset {app, license_key}  標頭 X-Admin-Secret     清空某組碼的所有裝置
 */

// 注意：這個檔案只有 default export（Cloudflare 會把其他 export 當成特殊用途）
const TOKEN_DAYS = 7; // 通行證有效天數（= 離線寬限期）
const STALE_DAYS = 60; // 超過幾天沒用的裝置自動釋出名額
const GUMROAD_VERIFY = 'https://api.gumroad.com/v2/licenses/verify';

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const corsOrigin = allowed.includes(origin) ? origin : (allowed[0] || '*');
    const cors = {
      'Access-Control-Allow-Origin': corsOrigin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Secret',
      'Vary': 'Origin',
    };
    const reply = (status, body) =>
      new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST') return reply(405, { ok: false, code: 'method', message: '只接受 POST' });
    if (allowed.length && origin && !allowed.includes(origin)) {
      return reply(403, { ok: false, code: 'origin', message: '來源網站未被允許' });
    }

    let body;
    try { body = await request.json(); } catch { return reply(400, { ok: false, code: 'bad_json', message: '資料格式錯誤' }); }

    let products;
    try { products = JSON.parse(env.PRODUCTS || '{}'); } catch {
      return reply(500, { ok: false, code: 'config', message: '伺服器設定錯誤（PRODUCTS 不是正確的 JSON）' });
    }
    if (!env.LICENSES || !env.PRIVATE_KEY_JWK) {
      return reply(500, { ok: false, code: 'config', message: '伺服器設定錯誤（缺少 KV 綁定或私鑰）' });
    }
    const product = products[body.app];
    if (!product) return reply(400, { ok: false, code: 'unknown_app', message: '未知的 app' });

    const key = String(body.license_key || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{8}-[A-Z0-9]{8}-[A-Z0-9]{8}-[A-Z0-9]{8}$/.test(key)) {
      return reply(400, { ok: false, code: 'bad_key', message: '授權碼格式不正確' });
    }
    const kvKey = `${body.app}:${await sha256(key)}`;
    const path = new URL(request.url).pathname;

    try {
      if (path === '/admin/reset') {
        if (!env.ADMIN_SECRET || !(await safeEqual(request.headers.get('X-Admin-Secret') || '', env.ADMIN_SECRET))) {
          return reply(401, { ok: false, code: 'admin', message: '管理密碼錯誤' });
        }
        await env.LICENSES.delete(kvKey);
        return reply(200, { ok: true, message: '已清空這組授權碼的所有裝置' });
      }

      const deviceId = String(body.device_id || '');
      if (!/^[a-f0-9-]{16,64}$/.test(deviceId)) {
        return reply(400, { ok: false, code: 'bad_device', message: '裝置識別碼錯誤' });
      }

      if (path === '/deactivate') {
        const rec = await readRecord(env, kvKey);
        rec.devices = rec.devices.filter(d => d.id !== deviceId);
        await env.LICENSES.put(kvKey, JSON.stringify(rec));
        return reply(200, { ok: true, message: '已釋出這台裝置的名額' });
      }

      if (path !== '/activate') return reply(404, { ok: false, code: 'not_found', message: '找不到這個路徑' });

      // 1. 問 Gumroad（不增加使用次數，裝置數由我們自己用 KV 管）
      const form = new URLSearchParams({
        product_id: product.product_id,
        license_key: key,
        increment_uses_count: 'false',
      });
      const gr = await fetch(GUMROAD_VERIFY, { method: 'POST', body: form });
      const data = await gr.json().catch(() => null);
      // Gumroad 當機或回傳非 JSON：不是授權碼錯，請前端沿用未過期的通行證
      if (gr.status >= 500 || !data) {
        return reply(502, { ok: false, code: 'upstream', message: 'Gumroad 暫時無法連線，請稍後再試' });
      }
      if (!data.success) {
        return reply(403, { ok: false, code: 'invalid', message: '找不到這組授權碼，請確認是否輸入正確' });
      }

      // 2. 判斷訂閱是否仍有效
      const status = membershipStatus(data.purchase || {});
      if (!status.active) return reply(403, { ok: false, code: status.code, message: status.message });

      // 3. 裝置名額
      const rec = await readRecord(env, kvKey);
      const max = product.max_devices || 3;
      const now = Date.now();
      rec.devices = rec.devices.filter(d => d.id === deviceId || now - (d.last || 0) < STALE_DAYS * 86400e3);
      const existing = rec.devices.find(d => d.id === deviceId);
      if (existing) {
        existing.last = now;
      } else {
        if (rec.devices.length >= max) {
          return reply(403, {
            ok: false, code: 'device_limit',
            message: `這組授權碼已在 ${max} 台裝置上使用。請先在舊裝置按「登出此裝置」，或聯絡老師重設。`,
            devices: rec.devices.map(d => ({ name: d.name, last: d.last })),
          });
        }
        rec.devices.push({ id: deviceId, name: String(body.device_name || '未命名裝置').slice(0, 40), first: now, last: now });
      }
      await env.LICENSES.put(kvKey, JSON.stringify(rec));

      // 4. 簽發通行證（瀏覽器用公鑰驗章，改 localStorage 偽造不了）
      const exp = now + TOKEN_DAYS * 86400e3;
      const payload = { app: body.app, dev: deviceId, plan: status.plan, exp, iat: now };
      const token = await signToken(payload, env.PRIVATE_KEY_JWK);
      return reply(200, {
        ok: true, token, plan: status.plan, exp,
        email: maskEmail((data.purchase || {}).email),
        devices_used: rec.devices.length, max_devices: max,
      });
    } catch (err) {
      return reply(502, { ok: false, code: 'server', message: '驗證伺服器暫時無法連線，請稍後再試' });
    }
  },
};

/** 依 Gumroad 回傳的 purchase 判斷是否可用 */
function membershipStatus(p, now = Date.now()) {
  const past = t => t && Date.parse(t) <= now;
  if (p.refunded) return { active: false, code: 'refunded', message: '這筆訂單已退款' };
  if (p.chargebacked || p.disputed) return { active: false, code: 'disputed', message: '這筆訂單有付款爭議' };
  if (past(p.subscription_ended_at)) return { active: false, code: 'ended', message: '訂閱已結束，請重新訂閱' };
  if (past(p.subscription_cancelled_at)) return { active: false, code: 'cancelled', message: '訂閱已取消，請重新訂閱' };
  if (p.subscription_failed_at) return { active: false, code: 'payment_failed', message: '本期扣款失敗，請到 Gumroad 更新付款方式' };
  const plan = p.subscription_id ? (p.recurrence || 'membership') : 'lifetime';
  return { active: true, plan };
}

async function readRecord(env, kvKey) {
  const raw = await env.LICENSES.get(kvKey);
  return raw ? JSON.parse(raw) : { devices: [] };
}

async function safeEqual(a, b) {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function signToken(payload, privateJwkText) {
  const jwk = JSON.parse(privateJwkText);
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const body = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(body));
  return body + '.' + b64url(new Uint8Array(sig));
}

function maskEmail(e) {
  if (!e || !e.includes('@')) return '';
  const [u, d] = e.split('@');
  return u.slice(0, 2) + '***@' + d;
}
