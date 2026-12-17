import { getSettings, setSetting } from '../settings.js';
import { entitlement } from '../entitlement.js';
import { openLibrary } from './library.js';
// 首頁：上傳音檔、作品列表
import { h, toast, errMsg, confirmDialog, fmtDate, fmtTime } from './dom.js';
import { store } from '../model/store.js';
import { openSettings } from './settings-panel.js';
import { flow } from '../flow.js';
import { openLinkImport, pendingBanner } from './link-import.js';
import { isVideoFile } from '../import/link.js';

const ACCEPT = 'audio/*,video/*,.mp3,.m4a,.wav,.aac,.mp4,.mov,.m4v';

export async function renderHome() {
  const fileInput = h('input', { type: 'file', accept: ACCEPT, class: 'hidden' });
  fileInput.addEventListener('change', () => {
    const f = fileInput.files[0];
    if (!f) return;
    if (!/\.(mp3|m4a|wav|aac)$/i.test(f.name) && !/^audio\//.test(f.type) && !isVideoFile(f)) {
      fileInput.value = '';
      toast('只支援 mp3、m4a、wav 音檔，或 mov、mp4 影片', 4000);
      return;
    }
    // 讀完檔案才清掉選取：iPhone 先清掉的話，有時候檔案就讀不到了
    flow.newProject(f).finally(() => { fileInput.value = ''; });
  });

  const list = h('ul', { class: 'list' });
  const listWrap = h('div', {class:'works'}, h('div', { class: 'section-title' }, '我的作品'), list);

  const pendingWrap = h('div');
  const refreshPending = () => pendingWrap.replaceChildren(...[pendingBanner(refreshPending)].filter(Boolean));
  refreshPending();

  const search = h('input', {type:'search', placeholder:'搜尋作品', 'aria-label':'搜尋作品'});
  listWrap.insertBefore(search,list);
  function filter(){
    const query=search.value.trim().toLowerCase();
    for(const li of list.children)li.hidden=!!query&&!li.querySelector('.title')?.textContent.toLowerCase().includes(query);
  }
  search.oninput=filter;
  async function refresh() {
    let items = [];
    try { items = await store.listProjects(); } catch (e) { toast('無法讀取作品：' + errMsg(e)); }
    if (!items.length) {
      list.replaceChildren(h('li', { class: 'empty', style: { justifyContent: 'center' } }, '還沒有作品。先匯入一首歌吧！'));
      return;
    }
    list.replaceChildren(...items.map(p => h('li', null,
      h('button', { class: 'main', onclick: () => flow.openProject(p.id) },
        h('div', { class: 'title' }, p.name),
        h('div', { class: 'meta' }, [
          fmtDate(p.updatedAt),
          p.duration ? fmtTime(p.duration) : null,
          p.preview ? '免費版前 60 秒' : null,
          p.source ? '🔗 ' + p.source.platformName : null,
        ].filter(Boolean).join(' · ')),
      ),
      h('button', {
        class: 'icon-btn', 'aria-label': '刪除', onclick: async () => {
          if (await confirmDialog(`刪除「${p.name}」？`, { ok: '刪除', danger: true })) {
            await store.deleteProject(p.id);
            refresh().then(filter);
          }
        },
      }, '🗑'),
    )));
  }

  const el = h('div', { class: 'screen home-screen' },
    h('div', { class: 'topbar' },
      h('h1', null, 'SongTrace｜聽歌記譜'),
      h('button', { class: 'icon-btn', 'aria-label': '設定', onclick: () => openSettings({ extra: flow.settingsExtra }) }, '⚙︎'),
    ),
    h('div', { class: 'content' },
      h('div', { class: 'center-col' },
        flow.licenseBanner ? flow.licenseBanner() : null,
        pendingWrap,
        h('div', { class: 'hero' },
          h('h2', null, '聽歌記譜'),
          h('p', null, '拖入音檔或影片，自動辨識和弦與段落。'),
          h('button', { class: 'btn primary big block', onclick: () => openLibrary(file => flow.newProject(file)) }, '搜尋裝置裡的歌曲'),
          h('button', { class: 'btn big block', style: { marginTop: '10px' }, onclick: () => fileInput.click() }, '＋ 選取音檔或影片'),
          entitlement.paid ? h('label', { style: { display: 'block', marginTop: '14px' } },
              h('input',{type:'checkbox',checked:getSettings().crepe,onchange:e=>setSetting('crepe',e.target.checked)}),
              ' CREPE 人聲基頻複查',
              h('span',{class:'muted small',style:{display:'block',marginTop:'4px'}},
                '在本機追蹤音高並顯示曲線。四分鐘歌曲可能多花約一至兩分鐘。')) : null,
entitlement.paid ? h('label', { style: { display: 'block', marginTop: '14px' } },
            h('input', { type: 'checkbox', checked: getSettings().autoLyrics, onchange: e => setSetting('autoLyrics', e.target.checked) }),
            ' 匯入時自動查歌詞並配到音符',
            h('span', { class: 'muted small', style: { display: 'block', marginTop: '4px' } },
              '開啟後會記住設定。從檔名推測歌名和歌手，並將這兩項資訊傳送至 LRCLIB，音檔不會上傳。')) : null,
          h('button', { class: 'btn big block', style: { marginTop: '10px' }, onclick: () => openLinkImport() }, '從影音連結匯入'),
          h('p', { class: 'muted small', style: { marginTop: '10px' } }, '支援 mp3、m4a、wav，以及螢幕錄影的 mov、mp4。檔案只存在這台裝置，不會上傳。'),
        ),
        listWrap,
        fileInput,
      ),
    ),
  );
  const hero=el.querySelector('.hero');
  hero.ondragover=e=>{e.preventDefault();hero.classList.add('over')};
  hero.ondragleave=()=>hero.classList.remove('over');
  hero.ondrop=e=>{
    e.preventDefault();hero.classList.remove('over');
    const file=e.dataTransfer.files[0];
    if(!file)return;
    if(!/^(audio|video)\//.test(file.type)&&!/[.](mp3|wav|m4a|aac|mp4|mov|m4v)$/i.test(file.name))return toast('請拖入音檔或影片');
    flow.newProject(file);
  };
  refresh().then(filter);
  return { el };
}
