// 前端授權模組 + Worker 的整合測試：node license/mtk-license.test.mjs
import assert from 'node:assert/strict';
import worker from './worker.js';
import { MTKLicense } from './mtk-license.js';

const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const priv = await crypto.subtle.exportKey('jwk', kp.privateKey);
const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
const kv = new Map();
const env = {
  LICENSES: { get: async k => kv.get(k) ?? null, put: async (k, v) => kv.set(k, v), delete: async k => kv.delete(k) },
  PRIVATE_KEY_JWK: JSON.stringify(priv), ADMIN_SECRET: 'x',
  PRODUCTS: JSON.stringify({ songtrace: { product_id: 'pid', max_devices: 3 } }),
  ALLOWED_ORIGINS: 'https://stevenmusic.github.io',
};
let gumroad = { status: 200, body: { success: true, purchase: { email: 'abc@d.com', subscription_id: 's', recurrence: 'monthly' } } };
globalThis.fetch = async () => new Response(JSON.stringify(gumroad.body), { status: gumroad.status });
let down = false;
const fetchImpl = async (url, init) => {
  if (down) throw new TypeError('Failed to fetch');
  const req = new Request(url, { ...init, headers: { ...init.headers, Origin: 'https://stevenmusic.github.io' } });
  return worker.fetch(req, env);
};
const memStorage = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
let clock = Date.now();
const realNow = Date.now; Date.now = () => clock; // 讓 Worker 和前端用同一個模擬時鐘
const mk = (storage = memStorage(), jwk = pub) => new MTKLicense({ app: 'songtrace', workerUrl: 'https://w', publicKeyJwk: jwk, storage, fetchImpl });
const KEY = 'AAAAAAAA-BBBBBBBB-CCCCCCCC-DDDDDDDD';
let n = 0; const test = async (name, fn) => { await fn(); n++; console.log('✓', name); };

const storeA = memStorage();
const A = mk(storeA);
await test('未啟用時是免費版', async () => assert.equal((await A.status()).paid, false));
await test('格式錯誤的授權碼直接擋下', async () => assert.equal((await A.activate('abc')).code, 'bad_key'));
await test('啟用成功（小寫、空白也可以）', async () => {
  const r = await A.activate(' aaaaaaaa-bbbbbbbb-cccccccc-dddddddd ');
  assert.equal(r.ok, true); assert.equal(r.paid, true); assert.equal(r.plan, 'monthly');
  assert.equal((await A.status()).paid, true);
});
await test('離線時仍可使用（7 天內）', async () => {
  down = true; clock += 5 * 86400e3;
  assert.equal((await A.status()).paid, true);
  down = false;
});
await test('剩不到 3 天時背景續期', async () => {
  const before = JSON.parse(storeA.getItem('mtk.license.songtrace')).token;
  await A.status(); await new Promise(r => setTimeout(r, 50));
  const after = JSON.parse(storeA.getItem('mtk.license.songtrace')).token;
  assert.notEqual(before, after);
});
await test('過期且離線 → 暫時變免費版並提示連網', async () => {
  down = true; clock += 30 * 86400e3;
  const s = await A.status(); assert.equal(s.paid, false); assert.equal(s.reason, 'offline');
  down = false;
  assert.equal((await A.status()).paid, true); // 連上網路後自動恢復
});
await test('竄改 localStorage 的通行證無效', async () => {
  const rec = JSON.parse(storeA.getItem('mtk.license.songtrace'));
  const [body, sig] = rec.token.split('.');
  const p = JSON.parse(Buffer.from(body, 'base64url')); p.exp += 365 * 86400e3;
  rec.token = Buffer.from(JSON.stringify(p)).toString('base64url') + '.' + sig;
  storeA.setItem('mtk.license.songtrace', JSON.stringify(rec));
  assert.equal(await A.verifyToken(rec.token), null);
});
await test('複製到另一台裝置的通行證無效（裝置不同）', async () => {
  await A.refresh();
  const B = mk(); const rec = storeA.getItem('mtk.license.songtrace');
  assert.equal(await B.verifyToken(JSON.parse(rec).token), null);
});
await test('把時間調回過去不能延長使用', async () => {
  const s = mk(memStorage()); await s.activate(KEY);
  const save = clock; clock -= 3 * 86400e3; down = true;
  assert.equal((await s.status()).paid, false);
  clock = save; down = false;
});
await test('第 4 台裝置被擋，並列出已用的裝置', async () => {
  assert.equal((await mk().activate(KEY)).ok, true); // 第 3 台
  const D = mk(); const r = await D.activate(KEY);
  assert.equal(r.code, 'device_limit'); assert.ok(r.devices.length === 3);
});
await test('登出後名額釋出，其他裝置可啟用', async () => {
  await A.deactivate(); assert.equal((await A.status()).paid, false);
  const E = mk(); assert.equal((await E.activate(KEY)).ok, true);
});
await test('訂閱取消後續期失敗 → 變回免費版並顯示原因', async () => {
  const F = mk(memStorage()); 
  kv.clear(); await F.activate(KEY);
  gumroad = { status: 200, body: { success: true, purchase: { subscription_id: 's', subscription_ended_at: new Date(clock - 1000).toISOString() } } };
  clock += 8 * 86400e3;
  const s = await F.status(); assert.equal(s.paid, false); assert.equal(s.reason, 'ended');
});
await test('Gumroad 當機時保留原通行證', async () => {
  gumroad = { status: 200, body: { success: true, purchase: { subscription_id: 's', recurrence: 'monthly' } } };
  const G = mk(memStorage()); kv.clear(); await G.activate(KEY);
  gumroad = { status: 503, body: {} };
  const r = await G.refresh(); assert.equal(r.ok, false); assert.equal(r.offline, true);
  assert.equal((await G.status({ refresh: false })).paid, true);
});
await test('公鑰不符時清楚提示', async () => {
  gumroad = { status: 200, body: { success: true, purchase: {} } };
  const other = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const H = mk(memStorage(), await crypto.subtle.exportKey('jwk', other.publicKey)); kv.clear();
  assert.equal((await H.activate(KEY)).code, 'bad_token');
});
await test('公鑰欄位誤貼成私鑰時拒絕並警告', async () => {
  const I = mk(memStorage(), priv);
  const s = await I.status(); assert.equal(s.paid, false); assert.equal(s.reason, 'leaked_key');
  assert.equal((await I.activate(KEY)).ok, false);
});
await test('未設定伺服器時是免費版', async () => {
  const J = new MTKLicense({ app: 'songtrace', storage: memStorage() });
  assert.equal((await J.status()).reason, 'not_configured');
});
console.log(`\n全部通過（${n} 項）`);
