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
      req.onerror = () => reject(req.error);
    });
    // 要求「持久保存」，降低 iOS 自動清除的機會
    navigator.storage?.persist?.().catch(() => {});
  }
  return dbPromise;
}

function tx(store, mode, fn) {
  return db().then(d => new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    const req = fn(s);
    t.oncomplete = () => resolve(req ? req.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('儲存失敗'));
  }));
}

export const store = {
  /** 作品列表（不含大資料），新到舊 */
  async listProjects() {
    const all = await tx('projects', 'readonly', s => s.getAll());
    return all
      .map(p => ({ id: p.id, name: p.name, updatedAt: p.updatedAt, duration: p.audio?.duration, preview: p.preview, key: p.doc?.key, source: p.source }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  },
  getProject: id => tx('projects', 'readonly', s => s.get(id)),
  putProject: p => tx('projects', 'readwrite', s => s.put(p)),
  getAudio: id => tx('audio', 'readonly', s => s.get(id)),
  putAudio: (id, blob) => tx('audio', 'readwrite', s => s.put(blob, id)),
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
