/**
 * MTK License — 前端共用授權模組（SongTrace 與之後的其他工具共用）
 *
 * 搭配 license/worker.js（Cloudflare Worker）。流程：
 *   1. 使用者輸入 Gumroad 授權碼 → activate() → Worker 向 Gumroad 驗證、檢查裝置數、簽發 7 天通行證
 *   2. 通行證存在 localStorage，每次開啟用「公鑰」驗章（離線也能驗；改 localStorage 偽造不了）
 *   3. 通行證剩不到 3 天且有網路時，自動在背景續期
 *
 * 用法：
 *   import { MTKLicense } from './license/mtk-license.js';
 *   const lic = new MTKLicense({ app: 'songtrace', workerUrl: 'https://xxx.workers.dev', publicKeyJwk: {...} });
 *   const s = await lic.status();   // { paid, plan, exp, email, reason, message }
 *   await lic.activate('XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX');
 *   await lic.deactivate();
 *
 * 不依賴任何套件，可直接用 <script type="module"> 載入。
 */

const DAY = 86400e3;
const REFRESH_BEFORE = 3 * DAY;   // 剩不到 3 天就續期
const DEVICE_KEY = 'mtk.deviceId'; // 同網域的工具共用同一個裝置識別碼

// 這些結果代表授權確定無效，才會移除通行證
const FINAL_CODES = ['invalid', 'refunded', 'disputed', 'ended', 'cancelled', 'payment_failed', 'device_limit', 'bad_key'];

export const KEY_PATTERN = /^[A-Z0-9]{8}-[A-Z0-9]{8}-[A-Z0-9]{8}-[A-Z0-9]{8}$/;

export class MTKLicense {
  constructor({ app, workerUrl, publicKeyJwk, storage = globalThis.localStorage, fetchImpl = globalThis.fetch?.bind(globalThis), now = () => Date.now() }) {
    if (!app) throw new Error('MTKLicense 需要 app 名稱');
    this.app = app;
    this.workerUrl = (workerUrl || '').replace(/\/+$/, '');
    this.publicKeyJwk = publicKeyJwk || null;
    this.storage = storage;
    this.fetch = fetchImpl;
    this.now = now;
    this.storeKey = `mtk.license.${app}`;
    this._pubKey = null;
    this._refreshing = null;
    this.listeners = new Set();
  }

  /** 是否已設定好（有 Worker 網址與公鑰） */
  get configured() { return !!(this.workerUrl && this.publicKeyJwk) && !this.leakedPrivateKey; }

  /** 公鑰欄位誤貼成私鑰（含 d）：私鑰已經外流，必須重新產生金鑰 */
  get leakedPrivateKey() {
    try {
      const j = typeof this.publicKeyJwk === 'string' ? JSON.parse(this.publicKeyJwk) : this.publicKeyJwk;
      return !!(j && j.d);
    } catch { return false; }
  }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit(s) { this.listeners.forEach(fn => { try { fn(s); } catch {} }); }

  get deviceId() {
    let id = this.storage.getItem(DEVICE_KEY);
    if (!id || !/^[a-f0-9-]{16,64}$/.test(id)) {
      id = (crypto.randomUUID ? crypto.randomUUID() : randomHex(32)).toLowerCase();
      this.storage.setItem(DEVICE_KEY, id);
    }
    return id;
  }

  _load() { try { return JSON.parse(this.storage.getItem(this.storeKey) || 'null'); } catch { return null; } }
  _save(rec) { if (rec) this.storage.setItem(this.storeKey, JSON.stringify(rec)); else this.storage.removeItem(this.storeKey); }

  /** 讀出存好的授權碼（遮掉中間，用於顯示） */
  get maskedKey() {
    const k = this._load()?.key;
    return k ? k.slice(0, 8) + '-••••••••-••••••••-' + k.slice(-8) : '';
  }

  /**
   * 目前狀態。只用本機資料（快）；需要時會在背景續期。
   * 回傳 { paid, plan, exp, email, devicesUsed, maxDevices, reason, message }
   */
  async status({ refresh = true } = {}) {
    const rec = this._load();
    if (this.leakedPrivateKey) return { paid: false, reason: 'leaked_key', message: '設定錯誤：公鑰欄位貼成了私鑰。私鑰已公開，請用 keygen.html 重新產生一組金鑰。' };
    if (!this.configured) return { paid: false, reason: 'not_configured', message: '尚未設定授權伺服器' };
    if (!rec || !rec.token) return { paid: false, reason: rec?.lastError?.code || 'none', message: rec?.lastError?.message || '' };
    const payload = await this.verifyToken(rec.token);
    const now = this.now();
    // 防止把裝置時間調回去：時間比上次看到的早一天以上就不信任
    const clockBack = rec.seen && now < rec.seen - DAY;
    if (payload && !clockBack) {
      if (now > (rec.seen || 0)) { rec.seen = now; this._save(rec); }
      if (refresh && payload.exp - now < REFRESH_BEFORE && rec.key) this.refresh().catch(() => {});
      return { paid: true, plan: payload.plan, exp: payload.exp, email: rec.email, devicesUsed: rec.devicesUsed, maxDevices: rec.maxDevices };
    }
    // 通行證過期（或時間異常）：有授權碼就試著續期
    if (rec.key && refresh) {
      const r = await this.refresh();
      if (r.ok) return this.status({ refresh: false });
      if (r.offline) return { paid: false, reason: 'offline', message: '通行證已過期，請連上網路重新驗證' };
      return { paid: false, reason: r.code, message: r.message };
    }
    return { paid: false, reason: 'expired', message: '通行證已過期' };
  }

  /** 驗證通行證簽章與內容；正確回傳 payload，否則 null */
  async verifyToken(token) {
    try {
      const [body, sig] = String(token).split('.');
      if (!body || !sig) return null;
      const key = await this._publicKey();
      const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64urlDecode(sig), new TextEncoder().encode(body));
      if (!ok) return null;
      const p = JSON.parse(new TextDecoder().decode(b64urlDecode(body)));
      if (p.app !== this.app || p.dev !== this.deviceId || !(p.exp > this.now())) return null;
      return p;
    } catch { return null; }
  }

  async _publicKey() {
    if (!this._pubKey) {
      const jwk = typeof this.publicKeyJwk === 'string' ? JSON.parse(this.publicKeyJwk) : this.publicKeyJwk;
      const { d, key_ops, ...pub } = jwk;
      this._pubKey = await crypto.subtle.importKey('jwk', { ...pub, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    }
    return this._pubKey;
  }

  async _post(path, body) {
    if (!this.configured) return { ok: false, code: 'not_configured', message: '尚未設定授權伺服器' };
    try {
      const res = await this.fetch(this.workerUrl + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status >= 500 && data.code !== 'config') return { ok: false, offline: true, code: data.code || 'server', message: data.message || '伺服器暫時無法連線，請稍後再試' };
      return { status: res.status, ...data };
    } catch {
      return { ok: false, offline: true, code: 'network', message: '無法連線，請檢查網路' };
    }
  }

  /** 輸入授權碼啟用這台裝置 */
  async activate(licenseKey, deviceName = guessDeviceName()) {
    const key = String(licenseKey || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!KEY_PATTERN.test(key)) return { ok: false, code: 'bad_key', message: '授權碼格式不正確（應為 XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX）' };
    const r = await this._post('/activate', { app: this.app, license_key: key, device_id: this.deviceId, device_name: deviceName });
    return this._handleActivation(r, key);
  }

  /** 用存好的授權碼續期（同時只會有一個請求） */
  refresh() {
    if (!this._refreshing) {
      const rec = this._load();
      if (!rec?.key) return Promise.resolve({ ok: false, code: 'none', message: '' });
      this._refreshing = this._post('/activate', { app: this.app, license_key: rec.key, device_id: this.deviceId, device_name: rec.deviceName || guessDeviceName() })
        .then(r => this._handleActivation(r, rec.key))
        .finally(() => { this._refreshing = null; });
    }
    return this._refreshing;
  }

  async _handleActivation(r, key) {
    if (r.ok && r.token && await this.verifyToken(r.token)) {
      this._save({ key, token: r.token, email: r.email, plan: r.plan, devicesUsed: r.devices_used, maxDevices: r.max_devices, seen: this.now(), deviceName: guessDeviceName() });
      const s = await this.status({ refresh: false });
      this._emit(s);
      return { ok: true, ...s };
    }
    if (r.ok) return { ok: false, code: 'bad_token', message: '通行證驗證失敗：App 裡的公鑰和伺服器的私鑰不是同一組' };
    // 連不上或伺服器設定問題：保留原本的通行證（7 天內照常使用）
    if (r.offline || !FINAL_CODES.includes(r.code)) return { ok: false, code: r.code, message: r.message || '驗證失敗', offline: !!r.offline };
    // 明確被拒（退款、訂閱結束、裝置已滿…）：移除通行證，保留授權碼方便重試
    const rec = this._load();
    if (rec && rec.key === key) { delete rec.token; rec.lastError = { code: r.code, message: r.message }; this._save(rec); }
    this._emit({ paid: false, reason: r.code, message: r.message });
    return { ok: false, code: r.code, message: r.message || '驗證失敗', devices: r.devices };
  }

  /** 登出這台裝置（釋出名額）。沒網路時也會清除本機的通行證 */
  async deactivate() {
    const rec = this._load();
    let r = { ok: true };
    if (rec?.key) r = await this._post('/deactivate', { app: this.app, license_key: rec.key, device_id: this.deviceId });
    this._save(null);
    this._emit({ paid: false, reason: 'none' });
    return r.offline ? { ok: true, warning: '目前沒有網路，名額要等下次連線時才會釋出；如需要請聯絡老師重設。' } : { ok: true };
  }
}

/** 依瀏覽器資訊猜裝置名稱（顯示在「已使用的裝置」清單） */
export function guessDeviceName() {
  const ua = globalThis.navigator?.userAgent || '';
  const touch = globalThis.navigator?.maxTouchPoints > 1;
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (/Macintosh/.test(ua) && touch) ? 'iPad'
    : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : '裝置';
  const br = /CriOS|Chrome/.test(ua) && !/Edg/.test(ua) ? 'Chrome' : /Edg/.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : '';
  return (os + (br ? ' ' + br : '')).slice(0, 40);
}

function b64urlDecode(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function randomHex(n) {
  const a = new Uint8Array(n / 2);
  crypto.getRandomValues(a);
  return [...a].map(b => b.toString(16).padStart(2, '0')).join('');
}
