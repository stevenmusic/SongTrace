// 作品存放在手機的 IndexedDB：projects（作品資料）、audio（原始音檔）、features（分析特徵）
const DB_NAME = 'songtrace';
const DB_VERSION = 1;
let dbPromise = null;

function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('projects')) d.createObjectStore('projects', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('audio')) d.createObjectStore('audio');
        if (!d.objectStoreNames.contains('features')) d.createObjectStore('features');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('無法開啟手機的儲存空間'));
      // 另一個分頁還開著舊版時，資料庫會被擋住
      req.onblocked = () => reject(new Error('請關掉其他開著 SongTrace 的分頁，再重新整理'));
    });
    // 要求「持久保存」，降低 iOS 自動清除的機會
    navigator.storage?.persist?.().catch(() => {});
  }
  return dbPromise;
}

// 手機儲存空間沒回應時不要永遠卡住
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('手機的儲存空間沒有回應。請關掉其他開著 SongTrace 的分頁，或重新整理後再試一次')), ms))]);

function storeError(err) {
  if (err?.name === 'QuotaExceededError') return new Error('手機的儲存空間不足，請刪掉一些舊作品或釋放空間');
  return new Error('儲存失敗' + (err ? '（' + (err.message || err.name) + '）' : ''));
}

function tx(store, mode, fn) {
  return withTimeout(db(), 15000).then(d => withTimeout(new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    const req = fn(s);
    // Safari 寫入失敗時，錯誤先出現在「請求」上，交易本身的 error 還是 null，所以兩個都要看
    const fail = () => reject(storeError(req?.error || t.error));
    t.oncomplete = () => resolve(req ? req.result : undefined);
    t.onerror = fail;
    t.onabort = fail;
  }), 30000));
}

export const store = {
  // 固定鍵與隨機作品 ID 分開，避免升級舊資料庫。只保存唯讀目錄控制代碼。
  getMusicFolder: () => tx('features', 'readonly', s => s.get('music-folder')),
  putMusicFolder: dir => tx('features', 'readwrite', s => dir ? s.put(dir, 'music-folder') : s.delete('music-folder')),
  /** 作品列表（不含大資料），新到舊 */
  async listProjects() {
    const all = await tx('projects', 'readonly', s => s.getAll());
    return all
      .map(p => ({ id: p.id, name: p.name, updatedAt: p.updatedAt, duration: p.audio?.duration, preview: p.preview, key: p.doc?.key, source: p.source }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  },
  getProject: id => tx('projects', 'readonly', s => s.get(id)),
  putProject: p => tx('projects', 'readwrite', s => s.put(p)),
  /** 回傳 Blob。新版存成 { buf, type }（舊作品可能直接存 Blob） */
  async getAudio(id) {
    const v = await tx('audio', 'readonly', s => s.get(id));
    if (!v || v instanceof Blob) return v;
    return new Blob([v.buf], { type: v.type || '' });
  },
  /** iPhone 的 Safari 把 Blob 存進資料庫常會失敗，所以改存成原始資料 */
  async putAudio(id, blob) {
    const buf = await blob.arrayBuffer();
    return tx('audio', 'readwrite', s => s.put({ buf, type: blob.type || '' }, id));
  },
  getFeatures: id => tx('features', 'readonly', s => s.get(id)),
  putFeatures: (id, f) => tx('features', 'readwrite', s => s.put(f, id)),
  async deleteProject(id) {
    await tx('projects', 'readwrite', s => s.delete(id));
    await tx('audio', 'readwrite', s => s.delete(id));
    await tx('features', 'readwrite', s => s.delete(id));
  },
};

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
