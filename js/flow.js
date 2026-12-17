// 作品流程：新增（解碼 → 分析）、開啟、重新分析
import { go, nav } from './app.js';
import { h, toast, errMsg } from './ui/dom.js';
import { store, newId } from './model/store.js';
import { decodeToMono, videoToAudio } from './audio/decode.js';
import { isVideoFile } from './import/link.js';
import { entitlement } from './entitlement.js';
import { renderSheet } from './ui/sheet.js';
import { remapMelody } from './analysis/melody.js';
import { getSettings } from './settings.js';
import { bestSong, searchSongs, songInfo, canLookup } from './import/lyrics.js';
import { assignLyrics, matchLyrics } from './model/timed-lyrics.js';
import { applyLyrics } from './model/lyrics.js';

let recentVideo=null;
export const flow = {
  settingsExtra: null,
  licenseBanner: null,

  /** source：影音平台連結（{ url, platform, platformName }），name：預設名稱 */
  async newProject(file, { source = null, name: givenName = null } = {}) {
    const id = newId();
    const name = givenName || file.name.replace(/\.[^.]+$/, '') || '未命名';
    try {
      // 選好檔案後馬上換畫面，讓使用者知道有在處理（從 iCloud 下載大檔案可能要幾秒）
      await go(() => ({ el: h('div', { class: 'screen' },
        h('div', { class: 'topbar' }, h('h1', null, name)),
        h('div', { class: 'content' }, h('div', { class: 'center-col progress-wrap' },
          h('h2', null, '讀取檔案…'),
          h('div', { class: 'bar' }, h('div', { class: 'indeterminate' }))))) }));
      let audioBlob;
      if (!isVideoFile(file)) {
        // iPhone 的 Safari 直接把「選取的檔案」存進資料庫有時會失敗或卡住，先複製成記憶體裡的資料再存
        audioBlob = new Blob([await file.arrayBuffer()], { type: file.type || guessType(file.name) });
      } else {
        await go(() => ({ el: h('div', { class: 'screen' },
          h('div', { class: 'topbar' }, h('h1', null, name)),
          h('div', { class: 'content' }, h('div', { class: 'center-col progress-wrap' },
            h('h2', null, '讀取影片的聲音…'),
            h('p', { class: 'muted' }, '影片只在本機處理。這次可同步跟奏，資料庫只會儲存音訊。'),
            h('div', { class: 'bar' }, h('div', { class: 'indeterminate' }))))) }));
        audioBlob = await videoToAudio(file,offset=>{recentVideo={id,file,offset}});
      }
      await store.putAudio(id, audioBlob);
      const now = Date.now();
      const project = { id, name, createdAt: now, updatedAt: now, audio: { fileName: file.name, type: audioBlob.type }, doc: null, ...(source ? { source } : {}) };
      const ok = await analyzeProject(project, audioBlob);
      if (!ok) { await store.deleteProject(id); return nav.home(); }
      flow.openProject(id);
    } catch (e) {
      await store.deleteProject(id).catch(() => {});
      nav.home();
      toast(errMsg(e, '無法讀取這個檔案'), 6000);
    }
  },

  /** 付費後把免費版（60 秒）的作品重新完整分析 */
  async reanalyze(id) {
    const project = await store.getProject(id);
    const blob = await store.getAudio(id);
    if (!project || !blob) return toast('找不到原始音檔');
    const ok = await analyzeProject({ ...project, history: null }, blob);
    if (ok) toast('已重新分析完整歌曲');
    flow.openProject(id);
  },

  /** 只重新辨識旋律（和弦、小節線等修改都保留；可以復原） */
  async redoMelody(project) {
    await store.putProject(project);
    const blob = await store.getAudio(project.id);
    if (!blob) return toast('找不到原始音檔');
    const result = await analyzeProject(project, blob, { melodyOnly: true });
    if (result) {
      const p = await store.getProject(project.id);
      const undo = p.history?.undo || [];
      undo.push(JSON.stringify(p.doc));
      p.history = { undo: undo.slice(-30), redo: [] };
      p.doc.melody = remapMelody(result.melody || [], result.beats, p.doc.beats);
      p.doc.melodySource = result.melodySource;
      p.doc.vocalAssist = result.vocalAssist;
      p.doc.crepe = result.crepe;
      p.doc.vocalContour = result.vocalContour;
      if (p.doc.lyrics) {
        try {
          const match = matchLyrics(p.doc, p.doc.lyricLrc || p.doc.lyrics, {evidenceOnly:p.doc.lyricSource?.id!=null});
          assignLyrics(p.doc, match, p.doc.lyricSource);
        } catch { p.doc.melody = applyLyrics(p.doc.lyrics, p.doc.melody); }
      } else if (result.lyrics) {
        assignLyrics(p.doc, matchLyrics(p.doc, result.lyricLrc || result.lyrics, {evidenceOnly:result.lyricSource?.id!=null}), result.lyricSource);
      }
      p.updatedAt = Date.now();
      await store.putProject(p);
      toast(`已重新辨識旋律（${p.doc.melody.length} 個音）`);
    }
    flow.openProject(project.id);
  },

  async openProject(id) {
    const [p, feat, takes] = await Promise.all([
      store.getProject(id), store.getFeatures(id), store.getInstrumentTakes(id).catch(() => {
        toast('無法讀取已儲存的樂器辨識');
        return [];
      }),
    ]);
    if (!p || !p.doc) return toast('找不到這個作品');
    return go(renderSheet, p, feat, recentVideo?.id === id ? recentVideo : null, takes);
  },
};

/** 顯示進度畫面並分析；成功回傳 true */
async function analyzeProject(project, blob, { melodyOnly = false } = {}) {
  let cancelled = false, worker = null;
  const lookup = new AbortController();
  const bar = h('div');
  const pct = h('div', { class: 'pct' }, '0%');
  const stage = h('div', { class: 'stage' }, '讀取音檔…');
  await go(() => ({
    el: h('div', { class: 'screen' },
      h('div', { class: 'topbar' }, h('h1', null, project.name)),
      h('div', { class: 'content' }, h('div', { class: 'center-col progress-wrap' },
        h('h2', null, melodyOnly ? '辨識旋律中' : '分析中'),
        stage,
        h('div', { class: 'bar' }, bar),
        pct,
        h('p', { class: 'muted small' }, '分析全部在這台裝置上進行。請保持畫面開啟。'),
        h('button', { class: 'btn', onclick: () => { cancelled = true; lookup.abort(); worker?.terminate(); done(false); } }, '取消'),
      ))),
  }));
  const set = (p, text) => {
    const v = Math.round(p * 100);
    bar.style.width = v + '%';
    pct.textContent = v + '%';
    if (text) stage.textContent = text;
  };
  let done;
  const finished = new Promise(r => { done = r; });

  (async () => {
    try {
      set(0.01, '解碼音檔…');
      const maxSeconds = entitlement.maxSeconds;
      const melody = entitlement.paid || melodyOnly;
      const { signal, sampleRate, duration, stereo } = await decodeToMono(blob, { maxSeconds, stereo: melody });
      if (cancelled) return;
      if (signal.length < sampleRate * 4) throw new Error('音檔太短（至少需要 4 秒）');
      set(0.05, '準備分析…');
      worker = new Worker(new URL('./analysis/worker.js', import.meta.url), { type: 'module' });
      const analyzedSeconds = signal.length / sampleRate;
      worker.onmessage = async e => {
        const m = e.data;
        if (m.type === 'progress') set(0.05 + 0.95 * m.progress, m.stage + '…');
        else if (m.type === 'error') { worker.terminate(); toast('分析失敗：' + errMsg(m.message), 5000); done(false); }
        else if (m.type === 'done') {
          worker.terminate();
          const { doc, features } = m.result;
          // 人聲分離失敗：明確告訴使用者（旋律改從混音抓，會混進伴奏的音）
          if (doc.melodySource?.mix) toast(`人聲分離失敗（${doc.melodySource.step}：${doc.melodySource.message}），旋律改從完整混音抓，會比較不準。`, 9000);
          let beforeLyrics = null;
          if (melody && doc.melody.some(n => !n.i) && !project.doc?.lyrics && getSettings().autoLyrics) {
            const info = songInfo(project.name);
            const timeout = setTimeout(() => lookup.abort(), 10000);
            try {
              set(0.99, '查詢歌詞並對齊人聲…');
              const rows = canLookup(info) ? await searchSongs(info, duration, lookup.signal) : [];
              if (cancelled) return;
              const song = bestSong(rows, info);
              if (song) {
                const match = matchLyrics(doc, song.text, {evidenceOnly:true});
                beforeLyrics = JSON.stringify(doc);
                assignLyrics(doc, match, { id: song.id, title: song.title, artist: song.artist });
                toast('已配詞 ' + match.placed + ' / ' + match.total + ' 字', 6500);
              } else toast('沒有確定的版本，可從「⋯ → 自動配詞」選歌', 6000);
            } catch {
              if (!cancelled) toast('未能自動配詞，樂譜照常儲存。請從「⋯ → 自動配詞」再試一次', 6000);
            } finally { clearTimeout(timeout); }
          }
          if (cancelled) return;
          const failed = [doc.vocalAssist === 'fallback' && 'Basic Pitch',doc.crepe === 'fallback' && 'CREPE'].filter(Boolean);
            if(failed.length)toast(failed.join('、')+' 複查未完成，已保留其他辨識結果。',7000);
          if (melodyOnly) { done(doc); return; }
          if (project.doc?.lyrics && melody) {
            try { assignLyrics(doc, matchLyrics(doc, project.doc.lyricLrc || project.doc.lyrics, {evidenceOnly:project.doc.lyricSource?.id!=null}), project.doc.lyricSource); }
            catch { doc.lyrics = project.doc.lyrics; doc.melody = applyLyrics(doc.lyrics, doc.melody); }
          }
          const now = Date.now();
          const full = {
            ...project,
            updatedAt: now,
            audio: { ...project.audio, duration },
            analyzedSeconds,
            preview: analyzedSeconds < duration - 0.5,
            doc,
            original: JSON.parse(JSON.stringify(doc)),
            history: { undo: beforeLyrics ? [beforeLyrics] : [], redo: [] },
          };
          try {
            await store.putFeatures(project.id, features);
            await store.putProject(full);
            done(true);
          } catch (err) {
            toast(errMsg(err, '儲存失敗'), 6000);
            done(false);
          }
        }
      };
      worker.onerror = e => { e?.preventDefault?.(); toast('分析失敗：' + errMsg(e), 5000); done(false); };
      // 傳遞所有權，不複製記憶體
      worker.postMessage({ signal, sampleRate, stereo, options: { melody, crepe: true } }, [signal.buffer, ...(stereo || []).map(c => c.buffer)]);
    } catch (e) {
      toast(errMsg(e, '分析失敗'), 5000);
      done(false);
    }
  })();
  return finished;
}

function guessType(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  return { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/mp4' }[ext] || '';
}
