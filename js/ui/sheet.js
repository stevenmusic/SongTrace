import { rehearsal } from './rehearsal.js';
import { openScoreExport } from './score-export.js';
import { createStudio } from './studio.js';
// 譜面畫面：顯示和弦譜、修改、播放
import { h, toast, openPanel, confirmDialog } from './dom.js';
import { nav } from '../app.js';
import { Editor } from '../model/project.js';
import { store } from '../model/store.js';
import { getSettings, setSetting, onSettingsChange } from '../settings.js';
import { renderLeadSheet } from './leadsheet.js';
import { renderJianpu } from './jianpu.js';
import { summaryBlock, openDiagrams } from './diagrams.js';
import { openChordEditor } from './chord-editor.js';
import { openSettings, chordSizeControl } from './settings-panel.js';
import { keyLabel, keyLabelZh } from '../theory/notes.js';
import { entitlement } from '../entitlement.js';
import { sheetHooks } from './sheet-hooks.js';

// 電腦或平板橫放、畫面夠寬：用寬版排版
const wideMQ = window.matchMedia('(min-width: 1100px) and (orientation: landscape)');

const fmtSec = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

export async function renderSheet(project, packedFeatures,pair=null,takes=[]) {
  const ed = new Editor(project, packedFeatures);
  const state = { mode: 'edit', playingBar: null, loop: null, abStep: 0 };
  const ctx = { sourceVideo:pair?.file,videoOffset:pair?.offset||0,ed, state, rerender: () => render(), project };

  ctx.instrumentTakes = Object.create(null);
  for (const take of takes) (ctx.instrumentTakes[take.mode] ??= {})[take.source] = take;
  ctx.saveInstrumentTake = async (mode, result, file = null) => {
    const take = await store.putInstrumentTake(project.id, mode, result, file);
    (ctx.instrumentTakes[mode] ??= {})[take.source] = take;
    if (!file && ctx.voice === mode && ctx.root?.isConnected) render();
    return take;
  };

  // ---------- 自動存檔 ----------
  let saveTimer = null;
  const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => store.putProject(ed.toProject()).catch(e => toast('存檔失敗：' + e.message)), 500); };
  const flush = () => { if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; return store.putProject(ed.toProject()); } };

  // ---------- 上方列 ----------
  const undoBtn = h('button', { class: 'icon-btn', 'aria-label': '復原', onclick: () => ed.undo() }, '↶', h('span', { class: 'lbl' }, '復原'));
  const redoBtn = h('button', { class: 'icon-btn', 'aria-label': '取消復原', onclick: () => ed.redo() }, '↷');
  const xmlBtn = h('button', { class: 'btn export-action', type: 'button', title: '匯出目前譜面 MusicXML', onclick: () => sheetHooks.exportMusicXML?.(ctx) }, 'MusicXML');
  const pdfBtn = h('button', { class: 'btn export-action primary', type: 'button', title: '匯出目前譜面 PDF', onclick: () => sheetHooks.exportPDF?.(ctx) }, 'PDF');
  const topbar = h('div', { class: 'topbar' },
    h('button', { class: 'icon-btn', 'aria-label': '返回', onclick: async () => { await flush(); nav.home(); } }, '‹'),
    h('h1', null, project.name),
    undoBtn, redoBtn,
    h('div', { class: 'desktop-exports no-print' }, xmlBtn, pdfBtn),
    h('button',{class:'btn mobile-score-export no-print',onclick:()=>openPanel(close=>h('div',null,
      h('h3',null,'匯出目前譜面'),
      h('div',{class:'row'},
        h('button',{class:'btn',disabled:xmlBtn.disabled,onclick:()=>{close();sheetHooks.exportMusicXML?.(ctx);}},'MusicXML'),
        h('button',{class:'btn primary',disabled:pdfBtn.disabled,onclick:()=>{close();sheetHooks.exportPDF?.(ctx);}},'PDF')),
      h('button',{class:'btn',onclick:close},'關閉')))},'匯出'),
    h('button', { class: 'icon-btn', 'aria-label': '更多', onclick: () => openMenu() }, '⋯'),
  );

  // ---------- 工具列 ----------
  const notationSeg = h('div', { class: 'seg' });
  const kinds = [['lead','Lead Sheet'],['piano','鋼琴'],['guitar','吉他'],['drums','鼓譜']];
  const leadViews=['staff','jianpu','chords'];
  let leadView=leadViews.includes(getSettings().view)?getSettings().view:(getSettings().leadView||'staff');
  const scoreNav=h('nav',{class:'score-nav no-print','aria-label':'譜種'});
  const viewSeg = h('div', { class: 'seg view-seg' });
  const modeSeg = h('div', { class: 'seg' });
  const transLabel = h('span', { style: { fontWeight: 700, minWidth: '64px', textAlign: 'center' } });
  const toolbar = h('div', { class: 'toolbar' },
    viewSeg,
    notationSeg,
    h('div', { class: 'seg' },
      h('button', { 'aria-label': '降半音', onclick: () => ed.transpose(-1) }, '♭ −'),
      transLabel,
      h('button', { 'aria-label': '升半音', onclick: () => ed.transpose(1) }, '♯ +'),
    ),
    h('span', { class: 'spacer' }),
    modeSeg,
  );
  // 滑到最右邊就拿掉淡出提示
  const edgeCheck = () => toolbar.classList.toggle('at-end', toolbar.scrollLeft + toolbar.clientWidth >= toolbar.scrollWidth - 4);
  toolbar.addEventListener('scroll', edgeCheck, { passive: true });
  const toolbarRO = typeof ResizeObserver === 'function' ? new ResizeObserver(edgeCheck) : null;
  toolbarRO?.observe(toolbar);

  let studio;
  ctx.studioRange=()=>studio && !studio.el.hidden && studio.el.offsetWidth ? studio.range() : null;
  function showExport(initial) {
    if(!entitlement.canExport){sheetHooks.openPaywall?.();return}
    ctx.player?.pause();
    openScoreExport(ed,project.name,studio&&!studio.el.hidden?studio.range():null,initial,currentView()==='piano'&&(!studio||studio.el.hidden)?(getSettings().pianoLevel||'mid'):'',getSettings().leftFeel||'auto');
  }
  const exportBtn=h('button',{class:'btn primary st-export',onclick:()=>showExport('')},'匯出樂譜 ↓');
  topbar.append(exportBtn);
  exportBtn.hidden=true;
  const toggleStudio=h('button',{class:'btn st-open','aria-pressed':'false',onclick:()=>{
    if(ctx.voice){ctx.voice=null;render()}
    if(!studio){
      studio=createStudio(ed,{notesAllowed:entitlement.paid, start:Math.max(0,state.playingBar??0),
        transport:()=>ctx.player,seek:t=>ctx.player?.seek(t),advanced:(bar,b)=>openChordEditor(ed,bar,b)});
      content.append(studio.el);
    } else studio.el.hidden=!studio.el.hidden;
    const shown=!studio.el.hidden;
    ctx.updateTransport?.();
    exportBtn.hidden=!shown;
    topbar.querySelector('.desktop-exports').classList.toggle('hidden',shown);
    scoreNav.hidden=toolbar.hidden=shown;
    toggleStudio.textContent=shown?'返回譜面':'編曲工作區';
    toggleStudio.classList.toggle('primary',!shown);
    toggleStudio.setAttribute('aria-pressed',String(shown));
    if(shown){stopPractice();studio.el.focus();window.scrollTo(0,0)}
    else render();
  }},'編曲工作區');
  toggleStudio.classList.add('primary');
  const practiceButton=h('button',{class:'btn rp-open','aria-pressed':'false',onclick:()=>{
    if(ctx.voice){ctx.voice=null;render();return}
    const view=currentView();
    ctx.startPractice(leadViews.includes(view)?'lead':view);
  }},'跟奏練習');
  if(entitlement.paid)topbar.insertBefore(practiceButton,undoBtn);
  topbar.insertBefore(toggleStudio,undoBtn);
  viewSeg.addEventListener('click',()=>{if(studio&&!studio.el.hidden)toggleStudio.click()});
  const head = h('div', { class: 'song-head' });
  const sheetWrap = h('div', { class: 'sheet-main' });
  // 電腦橫式：和弦圖放在右側欄，譜面在左邊用更寬的空間
  // 側欄放在前面：列印與窄螢幕時和弦圖仍排在譜的上方
  const side = h('aside', { class: 'sheet-side' });
  const layout = h('div', { class: 'sheet-layout' }, side, sheetWrap);
  const banner = h('div');
  const content = h('div', { class: 'content' }, banner, head, layout);
  const bottom = h('div', { class: 'editor-bottom' });
  const el = h('div', { class: 'screen editor-screen' }, topbar, scoreNav, toolbar, content, bottom);
  ctx.root = el;
  let barEls = new Map();

  function renderToolbar() {
    const s = getSettings();
    const one = s.numeralStyle === 'roman' ? 'I' : '1';
    notationSeg.replaceChildren(...[['letter', 'C'], ['roman', one], ['both', one + '+C']].map(([v, t]) =>
      h('button', { class: s.notation === v ? 'on' : '', 'aria-label': { letter: '英文和弦', roman: '級數', both: '級數加英文' }[v], onclick: () => setSetting('notation', v) }, t)));
    const view = currentView();
    const kind = leadViews.includes(view) ? 'lead' : view;
    scoreNav.replaceChildren(...kinds.map(([v,t]) => h('button',{
      type:'button', 'aria-pressed':String(kind===v), class:kind===v?'on':'',
      onclick:e=>{pickView(v==='lead'?leadView:v);scoreNav.children[kinds.findIndex(([id])=>id===v)]?.focus({preventScroll:true});}
    },t)));
    const lead=kind==='lead';
    viewSeg.classList.toggle('hidden',!lead);
    notationSeg.classList.toggle('hidden',!lead || view==='staff');
    modeSeg.classList.toggle('hidden',!lead || view==='staff');
    viewSeg.replaceChildren(...[['staff','五線'],['jianpu','簡譜'],['chords','和弦']].map(([v,t])=>
      h('button',{class:view===v?'on':'','aria-pressed':String(view===v),onclick:()=>pickView(v)},t)));
    modeSeg.replaceChildren(
      h('button', { class: state.mode === 'play' ? 'on' : '', onclick: () => { state.mode = 'play'; renderToolbar(); } }, '▶ 聆聽'),
      h('button', { class: state.mode === 'edit' ? 'on' : '', onclick: () => { state.mode = 'edit'; renderToolbar(); } }, '✎ 編輯'),
    );
    const t = ed.doc.transpose || 0;
    transLabel.textContent = keyLabel(ed.doc.key) + (t ? ` (${t > 0 ? '+' : ''}${t})` : '');
    xmlBtn.title = view === 'piano' ? '匯出目前程度的鋼琴譜 MusicXML' : '匯出旋律與和弦 MusicXML';
    pdfBtn.title = '將目前顯示的譜面儲存成 PDF';
    const localExport=['guitar','drums'].includes(view);
    xmlBtn.disabled=pdfBtn.disabled=localExport && !ctx.workspaceExport;
    undoBtn.disabled = !ed.canUndo;
    redoBtn.disabled = !ed.canRedo;
  }

  function renderHead() {
    const d = ed.doc;
    head.replaceChildren(...[
      h('h2', { class: 'print-only' }, project.name),
      h('div', { class: 'info' },
        h('span', null, '調：', h('button', { onclick: () => sheetHooks.openKeyPicker?.(ctx) }, keyLabelZh(d.key))),
        h('span', null, h('button', { 'aria-label': '調整速度', onclick: () => openTempo() }, d.tempo?.reliable === false ? '速度待確認' : `♩ = ${Math.round(d.bpm)}`), d.tempo?.reliable === false ? h('small', { class: 'muted' }, '（暫用格線）') : null),
        h('span', null, d.meter?.needsReview ? h('button', { title: '拍號或第一拍仍需核對', onclick: () => sheetHooks.openAlign?.(ctx) }, `${d.beatsPerBar}/4（第一拍待確認）`) : `${d.beatsPerBar}/4 拍`),
        entitlement.paid && d.melody.some(n => !n.i) ? h('button', { class: 'no-print',
          onclick: () => sheetHooks.openLyrics?.(ctx) }, d.lyrics ? '編輯歌詞' : '自動配詞') : null,
        d.transpose ? h('span', null, `已轉調 ${d.transpose > 0 ? '+' : ''}${d.transpose}`) : null,
      ),
      (() => {
        const { musicStart: ms, musicEnd: me } = ed.musicSpan();
        const parts = [];
        if (ms >= 3) parts.push(`開頭 ${fmtSec(ms)}`);
        if (me != null) parts.push(`${fmtSec(me)} 之後`);
        return parts.length ? h('p', { class: 'muted small' }, `音檔${parts.join('、')}沒有音樂（例如 MV 的對白、音效），已略過；小節從音樂開始的地方算起。`) : null;
      })(),
      leadViews.includes(currentView()) || currentView()==='piano' ? h('div', { class: 'legend' }, h('span', null, h('span', { class: 'chip' }), ' AI 沒把握的和弦'),
        h('span', null, state.mode === 'edit'
          ? (currentView() === 'chords' ? '點小節可以修改和弦' : currentView() === 'jianpu' ? '點音符改旋律與歌詞，點上方和弦改和弦' : currentView() === 'piano' ? '鋼琴譜依和弦與旋律自動編寫；改和弦或旋律後會跟著更新' : '五線譜只供檢視；修改請切到簡譜或和弦')
          : (currentView() === 'chords' ? '點小節從那裡播放' : '點音符從那裡播放'))) : null,
    ].filter(Boolean));
    const src = d.melodySource;
    banner.replaceChildren(...[src?.mix && d.melody?.length && h('div', { class: 'banner no-print' },
      h('div', { class: 'grow' }, `這次的旋律不是從人聲抓的：人聲分離失敗（${src.step}：${src.message}）。旋律改從完整混音抓，會混進伴奏的音。`,
        h('br'), h('span', { class: 'muted small' }, '可以截圖這段訊息回報；換一般瀏覽模式（不是私密瀏覽）或關掉其他分頁後再試。')),
      entitlement.paid && h('button', { class: 'btn primary', onclick: async () => {
        if (await confirmDialog('重新辨識旋律？目前的旋律修改會被取代（和弦不受影響，之後可以按「復原」找回）。', { ok: '重新辨識' })) sheetHooks.redoMelody?.(ctx);
      } }, '重新辨識旋律'),
    ), project.preview && h('div', { class: 'banner no-print' },
      h('div', { class: 'grow' }, '免費版只分析前 60 秒。', entitlement.paid ? '你已是付費會員，可以重新分析整首歌。' : '升級即可分析整首歌、匯出 MusicXML 與 PDF。'),
      entitlement.paid
        ? h('button', { class: 'btn primary', onclick: () => sheetHooks.reanalyze?.(ctx) }, '重新分析整首')
        : h('button', { class: 'btn primary', onclick: () => sheetHooks.openPaywall?.() }, '升級'),
    )].filter(Boolean));
  }

  // 簡譜與五線譜需要旋律，屬於付費功能
  function currentView() {
    const v = getSettings().view || 'staff';
    return v !== 'chords' && !entitlement.paid ? 'chords' : v;
  }
  function pickView(v) {
    if (v !== 'chords' && !entitlement.paid) {
      toast('簡譜、五線譜與鋼琴伴奏是付費功能');
      sheetHooks.openPaywall?.();
      return;
    }
    if(leadViews.includes(v)){leadView=v; if(getSettings().leadView!==v)setSetting('leadView',v);}
    if(getSettings().view!==v)setSetting('view',v);
  }

  ctx.startPractice=(mode)=>{
    if(!entitlement.paid){sheetHooks.openPaywall?.();return}
    if(studio&&!studio.el.hidden)toggleStudio.click();
    ctx.stopDrumPreview?.();
    state.abStep=0;state.abFirst=null;ctx.voice=mode;
    render();
  };
  function stopPractice(){ctx.practiceView?.destroy();ctx.practiceView=null;}
  function render() {
    stopPractice();
    ctx.workspaceExport=null;
    renderToolbar();
    renderHead();
    const view = currentView();
    if(ctx.studioRange()){ctx.barEls=new Map();return}
    el.classList.toggle('rehearsing',!!ctx.voice);
    ctx.updateTransport?.();
    practiceButton.textContent=ctx.voice?'返回全譜':'跟奏練習';
    practiceButton.setAttribute('aria-pressed',String(!!ctx.voice));
    if(ctx.voice){
      ctx.noteEls=null;
      ctx.barEls=barEls=new Map();
      layout.classList.remove('has-side');
      side.replaceChildren();
      ctx.practiceView=rehearsal(ctx,getSettings(),sheetHooks.openInstrumentAnalysis?m=>sheetHooks.openInstrumentAnalysis(ctx,m):null);
      sheetWrap.replaceChildren(ctx.practiceView.el);ctx.updateTransport?.();
      return;
    }
    const summary = entitlement.paid && leadViews.includes(view) ? summaryBlock(ed) : null;
    const useSide = wideMQ.matches;
    layout.classList.toggle('has-side', useSide);
    const innerWidth = sheetWrap.clientWidth - (useSide ? 32 : 0);
    const width = (innerWidth > 0 ? innerWidth : 0)
      || (content.clientWidth ? content.clientWidth - 32 : Math.min(window.innerWidth, wideMQ.matches ? 1440 : 980) - 32) - (useSide ? 316 : 0);
    const opts = {
      width,
      loop: state.loop,
      onBar: (bar, beat) => {
        if (state.mode === 'edit' && !state.abStep) {
          if (view === 'chords') openChordEditor(ed, bar, beat);
          else sheetHooks.editMelodyAt?.(ctx, bar, beat);
        } else sheetHooks.onPlayBar?.(ctx, bar, beat);
      },
      onSection: sec => sheetHooks.openSectionMenu?.(ctx, sec),
      onChord: (bar, beat) => {
        if (state.mode === 'edit' && !state.abStep) openChordEditor(ed, bar, beat);
        else sheetHooks.onPlayBar?.(ctx, bar, beat);
      },
      onNote: (note, piece) => {
        if (state.mode === 'edit' && !state.abStep) sheetHooks.openNoteEditor?.(ctx, note, piece);
        else sheetHooks.onPlayTick?.(ctx, piece.s);
      },
    };
    ctx.noteEls = null;
    let r;
    if (view === 'jianpu') { r = renderJianpu(ed, getSettings(), opts); ctx.noteEls = r.noteEls; }
    else if (view === 'staff' && sheetHooks.renderStaff) r = sheetHooks.renderStaff(ctx, opts);
    else if (view === 'piano' && sheetHooks.renderPiano) r = sheetHooks.renderPiano(ctx, opts);
    else if (view === 'guitar') r = sheetHooks.renderGuitarWorkspace(ctx, opts);
    else if (view === 'drums') r = sheetHooks.renderDrumWorkspace(ctx, opts);
    else r = renderLeadSheet(ed, getSettings(), opts);
    xmlBtn.disabled=pdfBtn.disabled=['guitar','drums'].includes(view) && !ctx.workspaceExport;
    barEls = r.barEls;
    ctx.barEls = barEls;
    sheetWrap.replaceChildren(...[useSide ? null : summary, r.el].filter(Boolean));
    // 寬版固定保留工具區；關掉和弦圖也不會失去段落導覽或捷徑。
    side.replaceChildren(...[useSide ? renderDesktopTools(view) : null, useSide ? summary : null].filter(Boolean));
    if (state.playingBar != null) barEls.get(state.playingBar)?.classList.add('playing');
  }
  function renderDesktopTools(view) {
    const tools = (view==='drums'||view==='guitar') ? [
      ['調整第一拍與小節線', () => sheetHooks.openAlign?.(ctx)],
      ['調整速度',openTempo],
    ] : [
      ['調整第一拍與小節線', () => sheetHooks.openAlign?.(ctx)],
      ['調整速度', openTempo],
      ['和弦圖與移調夾', () => { if (entitlement.paid) openDiagrams(ctx); else sheetHooks.openPaywall?.(); }],
      ['樂器辨識', () => sheetHooks.openInstrumentAnalysis?.(ctx)],
      ['自動配詞／編輯歌詞', () => sheetHooks.openLyrics?.(ctx)],
      ['設定', () => openSettings({ extra: sheetHooks.settingsExtra })],
    ];
    const sectionRows = ed.doc.sections.filter(sec => {
      for (let b = sec.startBar; b < sec.endBar; b++) if (barEls.has(b)) return true;
      return false;
    }).map(sec => {
      let first;
      for (let b = sec.startBar; b < sec.endBar && !first; b++) first = barEls.get(b);
      return h('button', { class: 'editor-section-link', type: 'button', onclick: () => {
        if (!first) return;
        const y = first.getBoundingClientRect().top + window.scrollY - topbar.offsetHeight - scoreNav.offsetHeight - toolbar.offsetHeight - 18;
        window.scrollTo({ top: Math.max(0, y), behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
      } }, h('span', { class: 'section-name' }, sec.label+(sec.repeatShift?' · '+(sec.repeatShift>0?'+':'')+sec.repeatShift+' 半音':'')), h('span', { class: 'section-range' }, (sec.startBar + 1) + '–' + sec.endBar));
    });
    return h('div', { class: 'desktop-tools no-print' },
      h('div', { class: 'desk-heading' }, '編輯工具'),
      h('div', { class: 'editor-tool-grid' }, tools.filter(([label]) => ['調整第一拍與小節線','調整速度','自動配詞／編輯歌詞'].includes(label)||label==='樂器辨識'&&sheetHooks.openInstrumentAnalysis)
        .map(([label, action]) => h('button', { type: 'button', class: 'editor-tool', onclick: action }, label))),
      sectionRows.length ? h('div', { class: 'desktop-outline' },
        h('div', { class: 'desk-heading' }, '段落導覽'),
        h('div', { class: 'section-links' }, sectionRows)) : null,
      h('p', { class: 'desktop-hint' }, view === 'staff' || view === 'piano' ? '切換到簡譜或和弦譜即可編輯音符或和弦。' : '點選譜面直接編輯；空白鍵播放或暫停。'),
    );
  }
  ctx.render = render;
  ctx.renderToolbar = renderToolbar;

  // ---------- 更多選單 ----------
  // 速度判錯（慢歌常被算成兩倍）時，一鍵減半或加倍；和弦會依新的拍子重新辨識（改過的和弦保留）
  function openTempo() {
    const bpm = Math.round(ed.doc.bpm);
    openPanel(close => h('div', null,
      h('h3', null, ed.doc.tempo?.reliable === false ? `速度待確認（暫用 ♩ = ${bpm}）` : `速度：♩ = ${bpm}`),
      ed.doc.tempo?.reliable === false ? h('p', { class: 'muted' }, '未找到可靠的週期性拍點，目前的小節線為暫用格線。請跟原曲核對後調整。') : null,
      ed.doc.tempo?.alternatives?.length ? h('p', { class: 'muted' }, '可能的半速／倍速：' + ed.doc.tempo.alternatives.map(n => Math.round(n) + ' BPM').join('、') + '。請以實際拍感確認。') : null,
      h('p', { class: 'muted' }, '跟著歌打拍子：如果你一拍時 App 算了兩拍，請按「減半」。慢歌常被算成兩倍（例如晴天應該是 70 左右，不是 140）。'),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', onclick: () => { close(); ed.changeBeatGrid('half'); toast(`速度改為 ${Math.round(ed.doc.bpm)}，和弦已重新辨識`); } }, `太快了：減半（${Math.round(bpm / 2)}）`),
        h('button', { class: 'btn', onclick: () => { close(); ed.changeBeatGrid('double'); toast(`速度改為 ${Math.round(ed.doc.bpm)}，和弦已重新辨識`); } }, `太慢了：加倍（${bpm * 2}）`)),
      h('p', { class: 'muted' }, '小節線位置不對，請用「⋯ → 調整第一拍與小節線」。'),
    ));
  }

  function openMenu() {
    const items = [
      ['🔠', '和弦字級大小', () => openPanel(close => h('div', null, h('h3', null, '和弦字級'), chordSizeControl(),
        h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: close }, '完成'))))],
      ['📏', '調整第一拍與小節線', () => sheetHooks.openAlign?.(ctx)],
      ['🎸', '和弦圖與移調夾', () => {
        if (!entitlement.paid) { toast('和弦圖是付費功能'); sheetHooks.openPaywall?.(); return; }
        openDiagrams(ctx);
      }],
      sheetHooks.openInstrumentAnalysis ? ['🎧', '樂器辨識', () => sheetHooks.openInstrumentAnalysis(ctx)] : null,
      sheetHooks.openGuitarTab ? ['🎸', '吉他獨奏 TAB', () => sheetHooks.openGuitarTab(ctx)] : null,
      ['🎤', '自動配詞／編輯歌詞', () => sheetHooks.openLyrics?.(ctx)],
      entitlement.paid ? ['🎵', '重新辨識旋律', async () => {
        if (await confirmDialog('重新辨識旋律？目前的旋律修改會被取代（和弦不受影響，之後可以按「復原」找回）。', { ok: '重新辨識' })) sheetHooks.redoMelody?.(ctx);
      }] : null,
      ed.doc.melody.length ? ['♫', '匯出旋律 MIDI', () => sheetHooks.exportMelodyMidi?.(ctx)] : null,
      window.innerWidth>=1000 && (leadViews.includes(currentView())||currentView()==='piano')?['⇩','匯出範圍與 MIDI',()=>showExport('')]:null,
      ['🎼', '匯出 MusicXML', () => sheetHooks.exportMusicXML?.(ctx)],
      ['📄', '匯出 PDF', () => window.innerWidth>=1000&&(leadViews.includes(currentView())||currentView()==='piano')?showExport('pdf'):sheetHooks.exportPDF?.(ctx)],
      window.innerWidth>=1000?['列印','列印目前譜面',()=>sheetHooks.exportPDF?.(ctx)]:null,
      project.source ? ['▶️', `開啟原影片（${project.source.platformName}）`, () => window.open(project.source.url, '_blank', 'noopener')] : null,
      ['✏️', '重新命名', () => rename()],
      ['🤖', '回到 AI 最初的結果', async () => {
        if (await confirmDialog('回到 AI 最初的結果？（之後仍可按「復原」找回目前的版本）', { ok: '回到原始結果' })) ed.resetToOriginal();
      }],
      ['🩺', '匯出診斷資料（辨識不準時傳給開發者）', () => sheetHooks.exportDebug?.(ctx)],
      ['⚙︎', '設定', () => openSettings({ extra: sheetHooks.settingsExtra })],
    ];
    openPanel(close => h('div', null,
      h('h3', null, '更多'),
      ...[['辨識與編輯',1,3,4,5,6],['樂譜與匯出',7,8,9,10,11],['作品與設定',0,2,12,13,14,15,16]].map(([title,...ids],i)=>
        h('details',{class:'rp-group',open:i===0||window.innerWidth<1000&&i===1},
          h('summary',null,title),h('ul',{class:'menu-list'},ids.map(id=>items[id]).filter(Boolean).map(([ic,label,fn])=>h('li',null,
            h('button',{onclick:()=>{close();fn()}},h('span',{class:'ic'},ic),label)))))),
    ));
  }

  function rename() {
    const input = h('input', { class: 'text', value: project.name });
    openPanel(close => h('div', null,
      h('h3', null, '重新命名'), input,
      h('div', { class: 'row end' },
        h('button', { class: 'btn', onclick: close }, '取消'),
        h('button', { class: 'btn primary', onclick: () => {
          const v = input.value.trim();
          if (v) { project.name = v; ed.project.name = v; topbar.querySelector('h1').textContent = v; render(); save(); }
          close();
        } }, '儲存')),
    ));
    setTimeout(() => input.focus(), 50);
  }

  // ---------- 事件 ----------
  ed.onChange(kind => {
    render();
    save();
    if (kind === 'undo') toast('已復原');
    if (kind === 'reset') toast('已回到 AI 最初的結果');
  });
  const offSettings = onSettingsChange(name => {
    if(name==='view' && currentView()!=='drums')ctx.stopDrumPreview?.();
    render();
  });
  let lastW = window.innerWidth;
  const onResize = () => { if (Math.abs(window.innerWidth - lastW) > 20) { lastW = window.innerWidth; render(); } };
  window.addEventListener('resize', onResize);
  // 轉向或視窗跨過寬版門檻時重新排版
  const onWide = () => { lastW = window.innerWidth; render(); };
  wideMQ.addEventListener?.('change', onWide);
  // 工具列黏在上方列正下方：用實際高度，不用寫死的數字（橫放手機、字級放大時高度會變）
  const topRO = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => {
      el.style.setProperty('--topbar-h', topbar.offsetHeight + 'px');
      el.style.setProperty('--score-nav-h', scoreNav.offsetHeight + 'px');
      el.style.setProperty('--toolbar-h', (toolbar.offsetHeight+scoreNav.offsetHeight) + 'px');
    }) : null;
  topRO?.observe(topbar);
  topRO?.observe(toolbar);
  topRO?.observe(scoreNav);
  const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
  document.addEventListener('visibilitychange', onHide);

  const extra = sheetHooks.mount?.(ctx, { bottom }) || {};
  requestAnimationFrame(render);
  render();

  return {
    el,
    destroy() {
      flush();
      stopPractice();studio?.destroy();
      offSettings();
      window.removeEventListener('resize', onResize);
      wideMQ.removeEventListener?.('change', onWide);
      topRO?.disconnect();
      toolbarRO?.disconnect();
      document.removeEventListener('visibilitychange', onHide);
      ctx.disposeDrums?.();
      extra.destroy && extra.destroy();
    },
  };
}
