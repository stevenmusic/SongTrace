import {FEELS} from '../theory/left-hand.js';
// 鋼琴伴奏畫面：選程度、試聽、匯出；譜面用 OSMD 畫大譜表
import { spellMelody } from '../theory/chord.js';
import { parseName } from '../theory/notes.js';
import { h, toast } from './dom.js';
import { sheetHooks } from './sheet-hooks.js';
import { getSettings, setSetting } from '../settings.js';
import { arrangePiano, pianoSource, LEVELS } from '../theory/piano.js';
import { toPianoXML } from '../export/piano-xml.js';
import { toMidi } from '../export/midi.js';
import { shareFile, safeName } from '../export/share.js';
import { tickTime } from '../analysis/melody.js';
import { renderStaff } from './staff.js';

/** 目前程度的編曲（內容沒變就沿用） */
export function currentArrangement(ctx, { preview = true } = {}) {
  const level = getSettings().pianoLevel || 'mid';
  const src = pianoSource(ctx.ed, preview ? ctx.pianoLeftPreview?.bars : undefined);
  const feel=getSettings().leftFeel||'auto';
  const sig = level + feel + '|' + JSON.stringify([ctx.ed.doc.chords, ctx.ed.doc.melody, src.bars, src.bpm, src.beatsPerBar, ctx.ed.doc.beats, ctx.ed.doc.transpose, src.leftSimpleBars]);
  if (ctx._piano?.sig !== sig) {
    const arr = arrangePiano(src, level,feel);
    ctx._piano = { sig, arr, level, feel, events: null };
  }
  return ctx._piano;
}

/** 給合成器用的音符（秒） */
export function pianoEvents(ctx) {
  const pa = currentArrangement(ctx);
  if (!pa.events) {
    const doc = ctx.ed.doc, beats = doc.beats;
    // 換和弦的位置（格）：放鍵後用半踏板延長到下一個和弦（ScrollScore 沒有踏板記號時依和聲延長的做法）
    const changes = doc.chords.map(e => e.b * 4).sort((a, b) => a - b);
    const nextChange = k => { for (const c of changes) if (c > k) return c; return null; };
    const ev = [];
    const downbeats = new Set(doc.bars.map(b=>b*4));
    for (const [list, hand] of [[pa.arr.rh, 'rh'], [pa.arr.lh, 'lh']]) {
      for (const n of list) {
        const t = tickTime(beats, n.s), e = tickTime(beats, n.s + n.d);
        const nc = nextChange(n.s), h = nc != null ? tickTime(beats, nc) : null;
        const top = Math.max(...n.ps);
        const down = downbeats.has(n.s); // 跟作品實際小節線，包含弱起
        for (const p of n.ps) {
          // 力度：旋律（右手最高音）突出、伴奏收、低音不加重（ScrollScore 的旋律 +4／伴奏 −3 原則）
          const v = (hand === 'rh' ? (p === top ? 80 : 60) : 56) + (down ? 3 : 0);
          ev.push({ hand, t, d: Math.max(0.05, e - t - 0.02), p, v:hand==='lh'?(n.v??v):v, h:hand==='lh'?Math.min(h??e+.15,e+.15):h });
        }
      }
    }
    pa.events = ev.sort((a, b) => a.t - b.t);
  }
  return getSettings().leftSolo?pa.events.filter(n=>n.hand==='lh'):pa.events;
}

export function renderPianoView(ctx, opts) {
  const s = getSettings();
  const pa = currentArrangement(ctx);
  const levelName = LEVELS.find(l => l.id === pa.level)?.name || '';
  const xml = toPianoXML(ctx.ed, ctx.project.name, pa.arr, levelName);
  const lv = LEVELS.find(l => l.id === pa.level);
  const toggle = (key, label) => h('button', {
    class: 'chip-btn' + (s[key] ? ' on' : ''), 'aria-pressed': String(!!s[key]),
    onclick: () => { ctx.synthUnlock?.(); setSetting(key, !s[key]); },
  }, (s[key] ? '✓ ' : '') + label);
  const controls = h('div', { class: 'piano-controls no-print' },
    h('div', { class: 'seg' }, LEVELS.map(l => h('button', {
      class: l.id === pa.level ? 'on' : '', onclick: () => setSetting('pianoLevel', l.id),
    }, l.name))),
    h('details',null,h('summary',null,'左手編排'),h('div',{class:'row wrap'}, 
      FEELS.map(f=>h('button',{class:'chip-btn'+(pa.feel===f.id?' on':''),onclick:()=>setSetting('leftFeel',f.id)},f.name)),
      toggle('leftSolo','鋼琴只聽左手'))),
    leftRangeControls(ctx),
    h('p', { class: 'muted' }, lv ? lv.desc : ''),
    h('div', { class: 'row wrap' },
      toggle('pianoSound', '🎹 播放鋼琴'),
      toggle('pianoOriginal', '🎧 播放原曲'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'chip-btn', onclick: () => sheetHooks.openInstrumentAnalysis?.(ctx) }, '辨識原演奏'),
      h('button', { class: 'chip-btn', onclick: () => exportMidi(ctx, currentArrangement(ctx, { preview: false }), levelName) }, '匯出 MIDI'),
    ),
  );
  const status = h('p', { class: 'muted piano-status' }, pianoStatusText(ctx));
  ctx.pianoStatusEl = status;
  controls.append(status);
  const bass = ctx.ed.doc.bassNotes;
  if (bass?.length) {
    controls.append(h('details', null,
      h('summary', null, '原曲低音估計 · ' + bass.length + ' 音'),
      h('p', { class: 'muted' }, '依混音估算，可能含鋼琴左手或吉他低音。音名按小節排列，數字代表八度。'),
      h('button', { class: 'chip-btn', onclick: () => exportBass(ctx) }, '匯出貝斯 MIDI'),
      bassSummary(ctx.ed)));
  }
  if (s.pianoSound) ctx.preparePiano?.();
  const staff = renderStaff(ctx, { width: opts.width, xml });
  return { el: h('div', { class: 'piano-view' }, controls, staff.el), barEls: staff.barEls };
}

function leftRangeControls(ctx) {
  const {ed}=ctx, bars=ed.displayBars();
  if (!bars.length) return null;
  const initial=bars.find(b=>b.index===ctx.state.playingBar)?.num ?? bars[0].num;
  const range=ctx.pianoLeftRange ??= {from:initial,to:initial};
  const find=num=>bars.some(b=>b.num===num);
  if (!find(range.from)||!find(range.to)) {range.from=initial;range.to=initial;}
  const barOptions=()=>bars.map(b=>h('option',{value:b.num},b.pickup?'弱起':String(b.num)));
  const from=h('select',{'aria-label':'左手起始小節'},barOptions());
  const to=h('select',{'aria-label':'左手結束小節'},barOptions());
  from.value=range.from;to.value=range.to;
  const status=h('p',{class:'muted',role:'status'});
  const draft=ctx.pianoLeftPreview;
  const active=new Set(ed.doc.arrangements?.leftSimpleBars||[]);
  const count=bars.filter(b=>active.has(b.start+':'+b.end)).length;
  status.textContent=draft ? '預覽中，尚未存檔；匯出仍使用已套用的版本。'
    : count ? '這首作品有 '+count+' 小節已簡化。' : '將選段左手改為每次換和弦一個低音，右手和原稿不變。';
  const refresh=()=>{ctx.pianoLeftOpen=true;ctx.rerender();ctx.syncPiano?.(true);};
  function choose() {
    range.from=Number(from.value);range.to=Number(to.value);ctx.pianoLeftOpen=true;
    if(ctx.pianoLeftPreview){ctx.pianoLeftPreview=null;refresh();}
  }
  from.onchange=()=>{if(Number(from.value)>Number(to.value))to.value=from.value;choose();};to.onchange=choose;
  const run=fn=>()=>{try{fn();}catch(err){status.textContent=err.message;}};
  const btn=(label,action,attrs={})=>h('button',{type:'button',class:'chip-btn',onclick:run(action),...attrs},label);
  return h('details',{class:'piano-left-range',open:!!ctx.pianoLeftOpen,ontoggle:e=>{
    if(e.currentTarget.isConnected)ctx.pianoLeftOpen=e.currentTarget.open;
  }},
    h('summary',null,'簡化指定小節的左手'),
    h('div',{class:'row wrap'},h('label',null,'從 ',from),h('label',null,' 到 ',to)),
    h('div',{class:'row wrap'},
      btn(draft?'比較已儲存版本':'預覽單音左手',()=>{
        ctx.pianoLeftPreview=draft?null:{bars:ed.pianoLeftPlan(range.from,range.to,true)};
        refresh();
      }),
      btn('跳到選段',()=>{
        if(!ctx.player)throw Error('這份作品沒有可播放的原始音檔');
        const t=ed.beatTime(bars.find(b=>b.num===range.from).start);
        const loop=ctx.player.loop;
        if(loop&&(t<loop[0]||t>=loop[1]))throw Error('請先關閉目前的 A–B 循環');
        ctx.player.seek(t);ctx.syncPiano?.(true);
      }),
      btn('套用左手簡化',()=>{
        ctx.pianoLeftPreview=null;ctx.pianoLeftOpen=true;
        if(!ed.setPianoLeft(range.from,range.to,true))refresh();
      }),
      btn('還原選段左手',()=>{
        ctx.pianoLeftPreview=null;ctx.pianoLeftOpen=true;
        if(!ed.setPianoLeft(range.from,range.to,false))refresh();
      },{disabled:!count})),
    status);
}

export function pianoStatusText(ctx) {
  const st = ctx.pianoStatus || {};
  if (st.state === 'loading') return `鋼琴音色下載中… ${Math.round((st.p || 0) * 100)}%（第一次需要網路，之後存在手機上）`;
  if (st.state === 'ready') return '鋼琴音色：Salamander 三角鋼琴（ScrollScore 調整版）';
  if (st.state === 'error') return '鋼琴音色下載失敗，先用簡單的音色播放';
  return '';
}

function bassSummary(ed) {
  const doc = ed.doc;
  const list = h('ol', { style: { maxHeight: '14rem', overflow: 'auto' } });
  let i = 0;
  doc.bars.forEach((start, index) => {
    const end = (doc.bars[index + 1] ?? doc.beats.length) * 4;
    const notes = [];
    while (i < doc.bassNotes.length && doc.bassNotes[i].s < end) {
      const { s, p } = doc.bassNotes[i++];
      if (s >= start * 4) {
        const name = spellMelody(p, ed.keyAtBeat(s >> 2), ed.chordAt(s >> 2));
        notes.push(name + (Math.floor((p - parseName(name).alter) / 12) - 1));
      }
    }
    list.append(h('li', null, notes.join('  ') || '—'));
  });
  return list;
}

async function exportBass(ctx) {
  const { bassNotes, beats, beatsPerBar } = ctx.ed.doc;
  const notes = bassNotes.map(({ s, d, p }) => ({ s, d, ps: [p] }));
  const data = toMidi([{ name: 'Bass', channel: 1, program: 33, notes }], beats, ctx.project.name, beatsPerBar);
  const result = await shareFile(new Blob([data], { type: 'audio/midi' }), safeName(ctx.project.name) + '-貝斯.mid');
  if (result === 'downloaded') toast('已下載貝斯 MIDI');
}

async function exportXML(ctx, xml, levelName) {
  const r = await shareFile(new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' }), `${safeName(ctx.project.name)}-鋼琴${levelName}.musicxml`);
  if (r === 'downloaded') toast('已下載鋼琴譜，可用 MuseScore 開啟');
}

async function exportMidi(ctx, pa, levelName) {
  const data = toMidi([
    { name: '右手', notes: pa.arr.rh, channel: 0, velocity: 84 },
    { name: '左手', notes: pa.arr.lh, channel: 1, velocity: 70 },
  ], ctx.ed.doc.beats, ctx.project.name, ctx.ed.doc.beatsPerBar);
  const r = await shareFile(new Blob([data], { type: 'audio/midi' }), `${safeName(ctx.project.name)}-鋼琴${levelName}.mid`);
  if (r === 'downloaded') toast('已下載 MIDI，可用 GarageBand 開啟（速度跟原曲對齊）');
}
