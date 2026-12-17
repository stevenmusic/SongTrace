// 調整第一拍與小節線：拖動把手，和弦會依新的小節自動重新對齊
import { h, toast } from './dom.js';
import { getSettings } from '../settings.js';
import { chordText } from '../theory/chord.js';

const CELL = 58; // 每拍寬度（px）

export function openAlign(ctx) {
  const { ed } = ctx;
  const layer = document.getElementById('sheet-layer');
  const overlay = h('div', { class: 'screen', style: { position: 'fixed', inset: 0, zIndex: 40, background: 'var(--bg)', overflowY: 'auto' } });
  layer.append(overlay);
  let selBeat = null;
  let playhead = null, raf = 0;

  const close = () => { cancelAnimationFrame(raf); ctx.player?.pause(); overlay.remove(); ctx.render(); };

  function strength(b) {
    const f = ed.features;
    if (!f) return 0.5;
    const i = Math.round(ed.doc.beats[b] * f.onsetRate);
    let m = 0;
    for (let k = i - 2; k <= i + 2; k++) if (f.onset[k] > m) m = f.onset[k];
    return m;
  }

  function render(scrollTo) {
    const doc = ed.doc;
    const n = doc.beats.length;
    const settings = getSettings();
    const strip = h('div', { class: 'align-strip', style: { width: (n * CELL + 40) + 'px' } });
    let maxS = 1e-9;
    const st = [];
    for (let b = 0; b < n; b++) { st.push(strength(b)); maxS = Math.max(maxS, st[b]); }
    for (let b = 0; b < n; b++) {
      const cell = h('div', {
        class: 'beat-cell' + (b === selBeat ? ' sel' : ''),
        style: { left: (b * CELL + 20) + 'px', width: CELL + 'px' },
        onclick: () => { selBeat = b; render(); ctx.player?.playFrom(doc.beats[b], { stopAfter: 2 * doc.beatsPerBar * (60 / (doc.bpm || 100)), clickBeats: doc.beats }); followPlayhead(); },
      },
      h('div', { class: 'energy', style: { height: Math.max(4, 90 * st[b] / maxS) + 'px' } }),
      h('span', { class: 'bn' }, posLabel(b)));
      strip.append(cell);
    }
    // 和弦名稱
    for (const e of doc.chords) {
      const key = ed.keyAtBeat(e.b);
      const t = chordText(e, key, settings);
      strip.append(h('div', { class: 'align-chord', style: { left: (e.b * CELL + 24) + 'px' } }, t));
    }
    // 小節線
    doc.bars.forEach((b, i) => {
      const line = h('div', { class: 'bar-line' + (i === 0 ? ' first' : ''), style: { left: (b * CELL + 20) + 'px' } },
        h('div', { class: 'handle' }, String(i + 1)));
      attachDrag(line, i, b);
      strip.append(line);
    });
    playhead = h('div', { class: 'playhead hidden' });
    strip.append(playhead);
    const wrap = h('div', { class: 'align-wrap' }, strip);

    overlay.replaceChildren(
      h('div', { class: 'topbar' },
        h('h1', null, '調整第一拍與小節線'),
        h('button', { class: 'icon-btn', 'aria-label': '復原', disabled: !ed.canUndo, onclick: () => { ed.undo(); render(true); } }, '↶'),
        h('button', { class: 'btn primary', onclick: close }, '完成')),
      h('div', { class: 'content' },
        h('p', { style: { margin: '0 0 6px' } }, '紅色把手是第 1 小節的第一拍，拖到正確的拍子上即可處理弱起。拖曳藍色小節線，後面的小節線會一起移動。和弦會自動重新對齊（你改過的和弦會保留）。'),
        h('p', { class: 'muted small', style: { margin: 0 } }, '點任一拍可以從那裡試聽（有節拍聲）。'),
        wrap,
        selBeat != null ? h('div', { class: 'row' },
          h('button', { class: 'btn primary', onclick: () => { ed.setFirstDownbeat(selBeat); toast('已設為第一拍'); render(true); } }, `把第 ${selBeat + 1} 拍設為小節第一拍`),
        ) : null,
        h('div', { class: 'label' }, '拍號'),
        h('div', { class: 'seg' }, [2, 3, 4].map(n => h('button', { class: doc.beatsPerBar === n ? 'on' : '', onclick: () => { ed.setMeter(n); render(true); } }, `${n}/4`))),
        h('div', { class: 'label' }, '拍點整體不對時'),
        h('div', { class: 'row' },
          h('button', { class: 'btn', onclick: () => { ed.changeBeatGrid('double'); toast(`速度改為 ${Math.round(ed.doc.bpm)}`); render(true); } }, '速度 ×2'),
          h('button', { class: 'btn', onclick: () => { ed.changeBeatGrid('half'); toast(`速度改為 ${Math.round(ed.doc.bpm)}`); render(true); } }, '速度 ÷2'),
          h('button', { class: 'btn', onclick: () => { ed.changeBeatGrid('shift'); render(true); } }, '拍點移半拍'),
        ),
        h('p', { class: 'muted small' }, `目前：♩ = ${Math.round(doc.bpm)}，共 ${doc.bars.length} 小節${doc.bars[0] ? `，弱起 ${doc.bars[0]} 拍` : ''}`),
      ),
    );
    if (scrollTo !== false) {
      const target = selBeat ?? doc.bars[0] ?? 0;
      requestAnimationFrame(() => { wrap.scrollLeft = Math.max(0, target * CELL - 80); });
    }
  }

  function posLabel(b) {
    const { bars } = ed.doc;
    let i = -1;
    for (let k = 0; k < bars.length && bars[k] <= b; k++) i = k;
    return i < 0 ? '·' : String(b - bars[i] + 1);
  }

  function attachDrag(line, i, startBeat) {
    let x0 = 0, dragging = false, target = startBeat;
    line.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation();
      dragging = true; x0 = e.clientX; target = startBeat;
      line.setPointerCapture(e.pointerId);
      line.classList.add('dragging');
    });
    line.addEventListener('pointermove', e => {
      if (!dragging) return;
      const dx = e.clientX - x0;
      target = Math.max(0, Math.min(ed.doc.beats.length - 1, startBeat + Math.round(dx / CELL)));
      line.style.left = (target * CELL + 20) + 'px';
    });
    const end = () => {
      if (!dragging) return;
      dragging = false;
      line.classList.remove('dragging');
      if (target !== startBeat) {
        if (i > 0 && target <= ed.doc.bars[i - 1]) { toast('不能拖過前一條小節線'); render(false); return; }
        ed.moveBarLine(i, target);
        selBeat = target;
        render(false);
      }
    };
    line.addEventListener('pointerup', end);
    line.addEventListener('pointercancel', end);
  }

  function followPlayhead() {
    cancelAnimationFrame(raf);
    const tick = () => {
      const p = ctx.player;
      if (!p || p.paused) { playhead?.classList.add('hidden'); return; }
      const t = p.currentTime;
      const b = ed.beatAtTime(t);
      const B = ed.doc.beats;
      const frac = b + 1 < B.length ? (t - B[b]) / (B[b + 1] - B[b]) : 0;
      playhead.classList.remove('hidden');
      playhead.style.left = ((b + Math.max(0, Math.min(1, frac))) * CELL + 20) + 'px';
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }

  render();
}
