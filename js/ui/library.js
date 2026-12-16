import { h, openPanel, toast } from './dom.js';
import { store } from '../model/store.js';
import { songInfo } from '../import/lyrics.js';

const playable = name => /\.(mp3|m4a|wav|aac|mp4|mov|m4v)$/i.test(name);
let memory = [];

export async function indexFolder(root, stopped = () => false) {
  const result = [], queue = [[root, '']];
  while (queue.length && !stopped()) {
    const [folder, path] = queue.pop();
    try {
      for await (const item of folder.values()) {
        if (stopped()) return [];
        if (item.name.startsWith('.')) continue;
        if (item.kind === 'directory') queue.push([item, path + item.name + '/']);
        else if (playable(item.name)) result.push({ name: item.name, path, file: () => item.getFile() });
      }
    } catch (e) { if (folder === root) throw e; }
  }
  return result;
}

export function findTracks(files, value) {
  const normalize = s => s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu, '');
  const words = value.trim().split(/\s+/).map(normalize);
  return files.filter(f => words.every(w => normalize(f.name).includes(w)))
    .sort((a, b) => Number(normalize(songInfo(b.name).title) === normalize(value)) -
      Number(normalize(songInfo(a.name).title) === normalize(value)) || a.name.localeCompare(b.name));
}

export function openLibrary(importFile) {
  const query = h('input', { class: 'text', type: 'search', placeholder: '輸入歌名或歌手', 'aria-label': '搜尋音樂資料夾' });
  const status = h('p', { class: 'muted small', role: 'status' });
  const list = h('ul', { class: 'list' });
  const pick = h('input', { type: 'file', multiple: true, class: 'hidden', accept: 'audio/*,video/*' });
  let folder, run = 0, closed = false, busy = false;
  const choose = async item => {
    if (busy) return;
    busy = true;
    try {
      const file = await item.file();
      if (closed) return;
      close();
      await importFile(file);
    } catch { toast('找不到檔案，請重新選取資料夾'); }
    finally { busy = false; }
  };
  function show() {
    const rows = findTracks(memory, query.value);
    status.textContent = memory.length ? '找到 ' + rows.length + ' 個檔案' + (rows.length > 30 ? '，顯示前 30 個' : '') : '請選取含有歌曲的資料夾或多個檔案';
    list.replaceChildren(...rows.slice(0, 30).map(item => h('li', null,
      h('button', { class: 'main', onclick: () => choose(item) },
        h('div', { class: 'title' }, item.name), h('div', { class: 'meta' }, item.path + ' · 點選分析')))));
  }
  query.oninput = show;
  query.onkeydown = e => {
    if (e.key !== 'Enter' || e.isComposing || !query.value.trim()) return;
    const rows = findTracks(memory, query.value);
    if (rows.length === 1) choose(rows[0]);
  };
  const scan = async dir => {
    const id = ++run;
    memory = [];
    list.replaceChildren();
    status.textContent = '正在讀取檔名…';
    try {
      const files = await indexFolder(dir, () => closed || run !== id);
      if (id !== run || closed) return;
      memory = files;
      folder = dir;
      reconnect.classList.add('hidden');
      show();
      try { await store.putMusicFolder(dir); }
      catch { status.textContent += '。此瀏覽器無法記住資料夾'; }
    } catch { status.textContent = '無法讀取，請重新選取或改用多選檔案'; }
  };
  const reconnect = h('button', { class: 'btn hidden', onclick: async () => {
    try { if (folder && await folder.requestPermission({ mode: 'read' }) === 'granted') return scan(folder); }
    catch {}
    status.textContent = '讀取權限已失效，請重新選取資料夾';
  } }, '重新授權');
  const select = window.showDirectoryPicker ? h('button', { class: 'btn primary', onclick: async () => {
    try { await scan(await window.showDirectoryPicker({ mode: 'read', id: 'music' })); }
    catch (e) { if (e.name !== 'AbortError') status.textContent = '無法開啟資料夾，可改用多選檔案'; }
  } }, '選擇資料夾') : null;
  pick.onchange = () => {
    if (!pick.files.length) return;
    run++;
    memory = Array.from(pick.files).filter(f => playable(f.name)).map(f => ({ name: f.name, path: '', file: () => f }));
    reconnect.classList.add('hidden');
    show();
  };
  const close = openPanel(() => h('div', null, h('h3', null, '從裝置找歌'),
    h('p', { class: 'muted small' }, '只搜尋你選取的檔案。支援的瀏覽器會記住資料夾，多選檔案只保留到關閉網頁。'),
    query, pick, h('div', { class: 'row', style: { flexWrap: 'wrap', marginTop: '10px' } },
      select, reconnect, h('button', { class: 'btn', onclick: () => pick.click() }, '多選檔案'),
      h('button', { class: 'btn', onclick: async () => {
        run++; folder = null; memory = []; pick.value = ''; reconnect.classList.add('hidden'); show();
        try { await store.putMusicFolder(null); } catch { toast('無法清除資料夾設定'); }
      } }, '忘記資料夾')),
    status, list, h('button', { class: 'btn block', onclick: () => close() }, '關閉')),
  { onClose: () => { closed = true; } });
  show();
  if (select) store.getMusicFolder().then(async dir => {
    if (!dir || closed || run) return;
    folder = dir;
    const permitted = await dir.queryPermission({ mode: 'read' });
    if (closed || run) return;
    if (permitted === 'granted') return scan(dir);
    reconnect.classList.remove('hidden');
    status.textContent = '請重新授權讀取「' + dir.name + '」';
  }).catch(() => {});
}
