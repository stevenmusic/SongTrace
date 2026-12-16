// 由目前作品和譜面種類建立適合 A4 的獨立列印版。
// 原本的畫面、捲動位置和編輯設定不受影響。PDF 使用瀏覽器的向量列印。
import { h, toast } from '../ui/dom.js';
import { renderLeadSheet } from '../ui/leadsheet.js';
import { renderJianpu } from '../ui/jianpu.js';
import { summaryBlock } from '../ui/diagrams.js';
import { renderPrintStaff } from '../ui/staff.js';
import { toMusicXML } from './musicxml.js';
import { safeName } from './share.js';
import { keyLabelZh } from '../theory/notes.js';

// A4 (210mm) - 24mm 左右邊界，96 DPI
const WIDTH = 700;
let active = null;

export async function printScore(ctx, settings, { xml = null, suffix = '' } = {}) {
  if (active) { toast('正在準備 PDF，請稍候'); return; }
  const title = ctx.project.name;
  const doc = ctx.ed.doc;
  const isStaff = settings.view === 'staff' || settings.view === 'piano';
  const root = h('article', { id: 'print-score', class: isStaff ? 'print-staff-document' : 'print-grid-document' });
  const oldTitle = document.title;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    active = null;
    root.remove();
    document.body.classList.remove('export-printing');
    document.title = oldTitle;
    window.removeEventListener('afterprint', cleanup);
  };
  active = root;
  document.body.append(root);

  try {
    toast('正在準備 A4 PDF…', 2500);
    if (isStaff) {
      const box = h('div', { class: 'print-staff-box' });
      root.append(box);
      await renderPrintStaff(box, xml || toMusicXML(ctx.ed, title), WIDTH);
      if (!box.querySelector('svg')) throw new Error('五線譜未成功繪製');
    } else {
      const printSettings = { ...settings, chordSize: Math.min(24, settings.chordSize) };
      root.style.setProperty('--chord-size', printSettings.chordSize + 'px');
      // 匯出的密度根據紙張，而不是原本的螢幕或側欄。
      const score = settings.view === 'jianpu'
        ? renderJianpu(ctx.ed, printSettings, { width: WIDTH })
        : renderLeadSheet(ctx.ed, printSettings, { width: WIDTH });
      root.append(h('header', { class: 'pdf-heading' },
        h('h1', null, title),
        h('p', null, `${keyLabelZh(doc.key)} · ${doc.tempo?.reliable === false ? '速度待確認' : '♩ = ' + Math.round(doc.bpm)} · ${doc.beatsPerBar}/4 拍${doc.meter?.needsReview ? '（第一拍待確認）' : ''}`)));
      const summary = summaryBlock(ctx.ed);
      if (summary) root.append(summary);
      root.append(score.el);
    }
    if (document.fonts?.ready) await document.fonts.ready;
    document.title = safeName(title + suffix);
    document.body.classList.add('export-printing');
    window.addEventListener('afterprint', cleanup, { once: true });
    toast(matchMedia('(pointer: fine) and (hover: hover)').matches
      ? '在列印視窗選擇「另存為 PDF」即可下載檔案。'
      : '在列印畫面選擇分享，然後儲存到檔案，即可存成 PDF。', 4000);
    // 畫面準備好才觸發列印；afterprint 會清除獨立的列印版。
    await new Promise(resolve => requestAnimationFrame(resolve));
    window.print();
  } catch (err) {
    cleanup();
    throw err;
  }
}
