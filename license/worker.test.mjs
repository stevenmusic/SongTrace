// 授權 Worker 的自動測試：node license/worker.test.mjs
import assert from 'node:assert/strict';
import worker from './worker.js';

const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const kv = new Map();
const env = {
  LICENSES: { get: async k => kv.get(k) ?? null, put: async (k, v) => kv.set(k, v), delete: async k => kv.delete(k) },
  PRIVATE_KEY_JWK: JSON.stringify(await crypto.subtle.exportKey('jwk', kp.privateKey)),
  ADMIN_SECRET: 'admin-pass',
  PRODUCTS: JSON.stringify({ songtrace: { product_id: 'pid', max_devices: 3 } }),
  ALLOWED_ORIGINS: 'https://stevenmusic.github.io',
};
let gumroad = { status: 200, body: { success: true, purchase: { email: 'abc@d.com', subscription_id: 's', recurrence: 'monthly' } } };
globalThis.fetch = async () => new Response(typeof gumroad.body === 'string' ? gumroad.body : JSON.stringify(gumroad.body), { status: gumroad.status });

const KEY = 'AAAAAAAA-BBBBBBBB-CCCCCCCC-DDDDDDDD';
const dev = i => 'aaaa-000000000000000' + i;
async function call(path, body, { headers = {}, e = env } = {}) {
  const res = await worker.fetch(new Request('https://w' + path, {
    method: 'POST', headers: { Origin: 'https://stevenmusic.github.io', 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  }), e);
  return { status: res.status, json: await res.json(), cors: res.headers.get('Access-Control-Allow-Origin') };
}
const act = i => call('/activate', { app: 'songtrace', license_key: KEY, device_id: dev(i), device_name: 'iPhone' });
let n = 0; const test = async (name, fn) => { await fn(); n++; console.log('✓', name); };

await test('前 3 台可啟用，第 4 台被擋', async () => {
  for (const i of [1, 2, 3]) assert.equal((await act(i)).status, 200);
  const r = await act(4);
  assert.equal(r.status, 403); assert.equal(r.json.code, 'device_limit');
});
await test('通行證可用公鑰驗章、內容正確', async () => {
  const { json } = await act(1);
  const [body, sig] = json.token.split('.');
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, kp.publicKey, Buffer.from(sig, 'base64url'), new TextEncoder().encode(body)));
  const p = JSON.parse(Buffer.from(body, 'base64url'));
  assert.equal(p.dev, dev(1)); assert.equal(p.plan, 'monthly'); assert.ok(p.exp > Date.now());
  assert.equal(json.email, 'ab***@d.com');
});
await test('登出一台後可換新裝置', async () => {
  assert.equal((await call('/deactivate', { app: 'songtrace', license_key: KEY, device_id: dev(2) })).status, 200);
  assert.equal((await act(4)).status, 200);
});
await test('超過 60 天沒用的裝置自動釋出', async () => {
  const k = [...kv.keys()][0]; const rec = JSON.parse(kv.get(k));
  rec.devices[0].last = Date.now() - 61 * 86400e3; kv.set(k, JSON.stringify(rec));
  assert.equal((await act(5)).status, 200);
});
await test('Gumroad 當機回 502，不說授權碼錯', async () => {
  gumroad = { status: 500, body: '<html>' };
  const r = await act(1); assert.equal(r.status, 502); assert.equal(r.json.code, 'upstream');
  gumroad = { status: 503, body: {} };
  assert.equal((await act(1)).json.code, 'upstream');
});
await test('授權碼錯誤回 invalid', async () => {
  gumroad = { status: 404, body: { success: false, message: 'That license does not exist' } };
  const r = await act(1); assert.equal(r.status, 403); assert.equal(r.json.code, 'invalid');
});
await test('設定錯誤時回清楚訊息且有 CORS', async () => {
  const r = await call('/activate', { app: 'songtrace' }, { e: { ...env, PRODUCTS: 'bad' } });
  assert.equal(r.json.code, 'config'); assert.equal(r.cors, 'https://stevenmusic.github.io');
  assert.equal((await call('/activate', { app: 'songtrace' }, { e: { ...env, PRIVATE_KEY_JWK: '' } })).json.code, 'config');
});
await test('不允許的來源被擋', async () => {
  const r = await call('/activate', {}, { headers: { Origin: 'https://evil.com' } }); assert.equal(r.status, 403);
});
await test('管理重設：密碼錯擋下、正確則清空', async () => {
  assert.equal((await call('/admin/reset', { app: 'songtrace', license_key: KEY }, { headers: { 'X-Admin-Secret': 'x' } })).status, 401);
  assert.equal((await call('/admin/reset', { app: 'songtrace', license_key: KEY }, { headers: { 'X-Admin-Secret': 'admin-pass' } })).status, 200);
  assert.equal(kv.size, 0);
});
await test('訂閱狀態判斷（經由 /activate）', async () => {
  const fut = new Date(Date.now() + 5e9).toISOString(), past = new Date(Date.now() - 5e9).toISOString();
  const check = async (purchase, code) => {
    gumroad = { status: 200, body: { success: true, purchase } };
    const r = await act(1);
    if (code === 'ok') assert.equal(r.status, 200, JSON.stringify(r.json));
    else assert.equal(r.json.code, code);
    return r;
  };
  await check({ subscription_id: 's', subscription_cancelled_at: fut }, 'ok');
  await check({ subscription_id: 's', subscription_cancelled_at: past }, 'cancelled');
  await check({ subscription_id: 's', subscription_ended_at: past }, 'ended');
  await check({ subscription_id: 's', subscription_failed_at: past }, 'payment_failed');
  await check({ refunded: true }, 'refunded');
  await check({ chargebacked: true }, 'disputed');
  const r = await check({}, 'ok');
  assert.equal(r.json.plan, 'lifetime');
});
await test('只有 default export（Cloudflare 相容）', async () => {
  const mod = await import('./worker.js');
  assert.deepEqual(Object.keys(mod), ['default']);
});
console.log(`\n全部通過（${n} 項）`);
