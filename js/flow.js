// 作品流程：新增、開啟
import { go, nav } from './app.js';
import { h, toast } from './ui/dom.js';
import { store, newId } from './model/store.js';
import { decodeToMono } from './audio/decode.js';

export const flow = {
  settingsExtra: null,
  licenseBanner: null,

  async newProject(file) {
    const id = newId();
    const name = file.name.replace(/\.[^.]+$/, '') || '未命名';
    try {
      await store.putAudio(id, file);
      const { duration } = await decodeToMono(file, { maxSeconds: 5 });
      const now = Date.now();
      await store.putProject({ id, name, createdAt: now, updatedAt: now, audio: { duration, fileName: file.name, type: file.type }, doc: null });
      toast('已儲存：' + name);
      nav.home();
    } catch (e) {
      await store.deleteProject(id).catch(() => {});
      toast(e.message || '無法讀取這個檔案');
    }
  },

  async openProject(id) {
    const p = await store.getProject(id);
    if (!p) return toast('找不到這個作品');
    go(() => ({
      el: h('div', { class: 'screen' },
        h('div', { class: 'topbar' },
          h('button', { class: 'icon-btn', onclick: () => nav.home() }, '‹'),
          h('h1', null, p.name)),
        h('div', { class: 'content' }, h('p', null, `長度 ${Math.round(p.audio.duration)} 秒（分析功能在下一步加入）`))),
    }));
  },
};
