// 作品編輯器：所有修改都經過這裡，才能復原／重做／回到 AI 原始結果
//
// doc 結構（v1；v2、v3 的欄位先預留）：
//   beats:   每拍的時間（秒）
//   bpm, beatsPerBar
//   bars:    每小節第一拍的拍索引（bars[0] 之前的拍子是弱起）
//   chords:  [{ b: 拍索引, root, q, bass, conf, alts, edited }]，每個和弦持續到下一個和弦
//   key:     全曲的調 { tonic, mode }
//   sections:[{ id, label, group, startBar, endBar, key: null | {tonic, mode} }]
//   transpose: 相對原曲轉了幾個半音
//   melody:  [{ s: 開始格, d: 長度（格）, p: MIDI 音高, l?: 歌詞 }]，一格 = 十六分音符（拍索引 × 4）
//   lyrics:  使用者貼上的歌詞原文（自動分配到音符上）
//   arrangements: {}（v3 鋼琴伴奏、吉他和弦圖）
import { decodeChords, beatFeatures, suppressMelody } from '../analysis/chords.js';
import { makeBars } from '../analysis/meter.js';
import { detectSections, sectionId } from '../analysis/segments.js';
import { applyLyrics, lyricTokens } from './lyrics.js';
export { lyricTokens };
import { unpackFeatures, musicFromRanges } from '../analysis/analyze.js';
import { bpmOf } from '../analysis/beats.js';
import { remapMelody } from '../analysis/melody.js';
import { sameChord, transposeChord } from '../theory/chord.js';
import { transposeKey, keyTonicPc, mod12 } from '../theory/notes.js';

const MAX_UNDO = 80;
const clone = o => JSON.parse(JSON.stringify(o));

export function normalizeDoc(doc) {
  doc.melody ??= [];
  doc.arrangements ??= {};
  doc.transpose ??= 0;
  if (!doc.chords.length || doc.chords[0].b !== 0) doc.chords.unshift({ b: 0, root: null, q: null, bass: null, conf: 1 });
  // 歌曲結尾多出來的拍子不併進最後一小節（不然會變成 5/4 之類的小節），另外切成小節
  const bpb = doc.beatsPerBar, nB = doc.beats?.length || 0, bars = doc.bars;
  if (bars?.length && bpb > 0) {
    const oldLen = bars.length;
    while (nB - bars[bars.length - 1] > bpb) bars.push(bars[bars.length - 1] + bpb);
    if (bars.length !== oldLen) for (const sec of doc.sections || []) if (sec.endBar >= oldLen) sec.endBar = bars.length;
  }
  return doc;
}

/** 匯出用的小節：最後一小節不滿一小節時補休止符到整小節 */
export function exportBars(ed) {
  const bars = ed.displayBars(), bpb = ed.doc.beatsPerBar, last = bars[bars.length - 1];
  if (last && !last.pickup && last.end - last.start < bpb && bars.length > 1) {
    // 結尾零頭沒有旋律：不印出來（不然譜最後會多一個空的全休止小節）；有旋律就補休止符到整小節
    const a = last.start * 4, b = last.end * 4;
    if (!(ed.doc.melody || []).some(n => n.s >= a && n.s < b)) bars.pop();
    else bars[bars.length - 1] = { ...last, end: last.start + bpb };
  }
  return bars;
}

export class Editor {
  constructor(project, packedFeatures) {
    this.project = project;
    this.doc = normalizeDoc(project.doc);
    this.undoStack = project.history?.undo || [];
    this.redoStack = project.history?.redo || [];
    this.packed = packedFeatures;
    this._feat = null;
    this._bf = null;
    this.listeners = new Set();
    this.coalesce = null;
  }

  // ---------- 事件 ----------
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(kind) { this.listeners.forEach(fn => fn(kind)); }

  /** 套用一個修改。coalesceKey 相同的連續修改合併成一個復原步驟 */
  commit(fn, { coalesceKey = null, kind = 'edit' } = {}) {
    if (!coalesceKey || coalesceKey !== this.coalesce) {
      this.undoStack.push(JSON.stringify(this.doc));
      if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
      this.redoStack = [];
    }
    this.coalesce = coalesceKey;
    fn(this.doc);
    this.emit(kind);
  }
  endCoalesce() { this.coalesce = null; }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
  undo() {
    if (!this.canUndo) return;
    this.redoStack.push(JSON.stringify(this.doc));
    this.doc = JSON.parse(this.undoStack.pop());
    this.coalesce = null; this._bf = null;
    this.emit('undo');
  }
  redo() {
    if (!this.canRedo) return;
    this.undoStack.push(JSON.stringify(this.doc));
    this.doc = JSON.parse(this.redoStack.pop());
    this.coalesce = null; this._bf = null;
    this.emit('redo');
  }
  /** 回到 AI 最初的結果（這個動作本身也可以復原） */
  resetToOriginal() {
    this.commit(doc => {
      const o = normalizeDoc(clone(this.project.original));
      for (const k of Object.keys(doc)) delete doc[k];
      Object.assign(doc, o);
    }, { kind: 'reset' });
    this._bf = null;
  }

  // ---------- 查詢 ----------
  get nBeats() { return this.doc.beats.length; }

  /** 顯示用的小節：含弱起（num = 0） */
  displayBars() {
    const { bars } = this.doc;
    const out = [];
    if (bars[0] > 0) out.push({ index: -1, num: 0, start: 0, end: bars[0], pickup: true });
    bars.forEach((s, i) => out.push({ index: i, num: i + 1, start: s, end: i + 1 < bars.length ? bars[i + 1] : this.nBeats }));
    // 音樂開始前、結束後（MV 開頭／結尾的對話、音效）整個小節都不顯示，小節從第一個有音樂的小節開始編號
    const { musicStart: ms, musicEnd: me } = this.musicSpan();
    if (!(ms >= 3) && !(me != null)) return out; // 只差一兩秒不用略過
    const beats = this.doc.beats;
    const tEnd = b => (b.end < beats.length ? beats[b.end] : Infinity);
    const shown = out.filter(b => (!(ms >= 3) || tEnd(b) > ms + 0.05) && (me == null || beats[b.start] < me - 0.05));
    if (!shown.length) return out;
    const off = shown[0].num - (shown[0].pickup ? 0 : 1);
    return shown.map(b => ({ ...b, num: b.num - off }));
  }
  /** 有音樂的範圍：{ musicStart（秒，開頭略過的長度）, musicEnd（秒，結尾略過時才有）} */
  musicSpan() {
    const doc = this.doc;
    const r = doc.noMusic || (doc.musicStart ? [[0, doc.musicStart]] : []);
    const beats = doc.beats, last = beats.length ? beats[beats.length - 1] : 0;
    const head = r.find(([a]) => a <= (beats[0] ?? 0) + 0.05);
    const tail = r.find(([a, b]) => b >= last && a > (beats[0] ?? 0) + 0.05);
    // 結尾至少 3 秒才略過
    return { musicStart: head ? head[1] : 0, musicEnd: tail && last - tail[0] >= 3 ? tail[0] : null };
  }
  barRange(i) {
    const { bars } = this.doc;
    if (i < 0) return [0, bars[0]];
    return [bars[i], i + 1 < bars.length ? bars[i + 1] : this.nBeats];
  }
  /** 段落涵蓋的拍子範圍（第一段包含弱起） */
  sectionBeats(sec) {
    const { bars } = this.doc;
    const a = sec.startBar === 0 ? 0 : bars[sec.startBar];
    const b = sec.endBar < bars.length ? bars[sec.endBar] : this.nBeats;
    return [a, b];
  }
  sectionOfBar(i) {
    const bi = Math.max(0, i);
    return this.doc.sections.find(s => bi >= s.startBar && bi < s.endBar) || this.doc.sections[this.doc.sections.length - 1];
  }
  sectionOfBeat(b) {
    return this.doc.sections.find(s => { const [x, y] = this.sectionBeats(s); return b >= x && b < y; });
  }
  keyOfSection(sec) { return (sec && sec.key) || this.doc.key; }
  keyAtBeat(b) { return this.keyOfSection(this.sectionOfBeat(b)); }
  eventIndexAt(b) {
    const c = this.doc.chords;
    let lo = 0, hi = c.length - 1, ans = 0;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (c[m].b <= b) { ans = m; lo = m + 1; } else hi = m - 1; }
    return ans;
  }
  chordAt(b) { return this.doc.chords[this.eventIndexAt(b)]; }
  beatAtTime(t) {
    const B = this.doc.beats;
    let lo = 0, hi = B.length - 1, ans = 0;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (B[m] <= t) { ans = m; lo = m + 1; } else hi = m - 1; }
    return ans;
  }
  beatTime(b) {
    const B = this.doc.beats;
    if (b < B.length) return B[b];
    const ibi = B.length > 1 ? B[B.length - 1] - B[B.length - 2] : 0.5;
    return B[B.length - 1] + (b - B.length + 1) * ibi;
  }
  /** 同組（連動）的其他段落 */
  linkedSections(sec) {
    return this.doc.sections.filter(s => s !== sec && s.group === sec.group);
  }

  /** 只記小節邊界與手別，不修改音符、和弦或原始結果。 */
  pianoRangePlan(from, to, hand, simple) {
    if (!['left','right','both'].includes(hand)) throw Error('請選擇要調整的手');
    const bars = this.displayBars();
    const a = bars.findIndex(b => b.num === from), z = bars.findIndex(b => b.num === to);
    if (a < 0 || z < a) throw Error('請檢查起訖小節');
    const keys = bars.map(b => b.start + ':' + b.end);
    const selected = keys.slice(a,z+1);
    const out = {};
    for (const side of ['left','right']) {
      const key = side + 'SimpleBars';
      const existing = this.doc.arrangements?.[key];
      if (hand !== side && hand !== 'both') continue;
      const after = new Set(Array.isArray(existing) ? existing : []);
      for (const bar of selected) simple ? after.add(bar) : after.delete(bar);
      out[key] = keys.filter(bar => after.has(bar));
    }
    return out;
  }
  setPianoRange(from, to, hand, simple) {
    const after = this.pianoRangePlan(from, to, hand, simple);
    const changes = Object.entries(after).filter(([key,bars]) => {
      const prev = this.doc.arrangements?.[key];
      const before = Array.isArray(prev) ? prev : [];
      return before.length !== bars.length || before.some((b,i) => b !== bars[i]);
    });
    if (!changes.length) return false;
    this.commit(doc => {
      for (const [key,bars] of changes) {
        if (bars.length) doc.arrangements[key] = bars;
        else delete doc.arrangements[key];
      }
    }, { kind: 'piano-range' });
    return true;
  }
  pianoLeftPlan(from, to, simple) { return this.pianoRangePlan(from,to,'left',simple).leftSimpleBars; }
  setPianoLeft(from, to, simple) { return this.setPianoRange(from,to,'left',simple); }

  // ---------- 和弦 ----------
  /** 在第 b 拍放一個和弦（從這拍開始）。linked：同組段落一起改 */
  setChord(b, chord, { linked = true, coalesceKey } = {}) {
    this.commit(doc => {
      const from = keyTonicPc(this.keyAtBeat(b));
      for (const t of this.targets(b, linked)) {
        // 連動到不同調的段落（例如轉調後的副歌）時，依調的差距移調
        const shift = mod12(keyTonicPc(this.keyAtBeat(t)) - from);
        placeChord(doc, t, shift && chord.root != null ? transposeChord(chord, shift) : chord);
      }
    }, { coalesceKey });
  }
  /** 刪除第 b 拍的換和弦點（延續前一個和弦） */
  clearChange(b, { linked = true, coalesceKey } = {}) {
    if (b === 0) return this.setChord(0, { root: null, q: null, bass: null }, { linked, coalesceKey });
    this.commit(doc => {
      for (const t of this.targets(b, linked)) {
        const i = doc.chords.findIndex(e => e.b === t);
        if (i > 0) doc.chords.splice(i, 1);
        mergeSame(doc);
      }
    }, { coalesceKey });
  }
  targets(b, linked) {
    const out = [b];
    if (!linked) return out;
    const sec = this.sectionOfBeat(b);
    if (!sec) return out;
    const off = b - this.doc.bars[sec.startBar];
    for (const o of this.linkedSections(sec)) {
      const [x, y] = this.sectionBeats(o);
      const t = this.doc.bars[o.startBar] + off;
      if (t >= x && t < y && t >= 0) out.push(t);
    }
    return out;
  }

  // ---------- 拍點與小節線 ----------
  get features() {
    if (!this._feat && this.packed) this._feat = unpackFeatures(this.packed);
    return this._feat;
  }
  beatFeats() {
    if (!this._bf && this.features) this._bf = suppressMelody(beatFeatures(this.features, this.doc.beats), this.doc.melody);
    return this._bf;
  }
  /** 小節線改變後：沒被手動改過的和弦依新的小節重新辨識（改過的保留） */
  realign(doc) {
    const bf = this.beatFeats();
    if (!bf) return;
    const fixed = [];
    doc.chords.forEach((e, i) => {
      if (!e.edited) return;
      const end = i + 1 < doc.chords.length ? doc.chords[i + 1].b : doc.beats.length;
      fixed.push({ ...e, end });
    });
    // 調性偏好（跟第一次分析一樣）：和弦是用原調辨識的，所以把顯示用的調移回原調
    const keyPc = k => ({ tonic: mod12(keyTonicPc(k) - (doc.transpose || 0)), mode: k.mode });
    const keyAt = i => { const sec = this.sectionOfBeatIn(doc, i); return keyPc((sec && sec.key) || doc.key); };
    // 不是音樂的地方（MV 的對白、音效）：舊資料只有 musicStart
    const ranges = doc.harmonicNoMusic ?? doc.noMusic ?? (doc.musicStart ? [[0, doc.musicStart]] : []);
    const music = musicFromRanges(ranges, doc.beats);
    doc.chords = decodeChords(bf, { bars: doc.bars, beatsPerBar: doc.beatsPerBar, fixedEvents: fixed, keyAt, music })
      .map(e => (doc.transpose && !e.edited ? { ...transposeChord(e, doc.transpose), alts: e.alts?.map(x => transposeChord(x, doc.transpose)) } : e));
    mergeSame(doc);
    normalizeDoc(doc);
  }
  sectionOfBeatIn(doc, b) {
    const { bars } = doc;
    return doc.sections.find(s => { const x = s.startBar === 0 ? 0 : bars[s.startBar]; const y = s.endBar < bars.length ? bars[s.endBar] : doc.beats.length; return b >= x && b < y; });
  }
  /** 設定第一拍：beat 成為某小節的第一拍，前後依拍號重新畫小節線 */
  setFirstDownbeat(beat) {
    this.commit(doc => {
      const bpb = doc.beatsPerBar;
      const oldBars = doc.bars.length;
      doc.bars = makeBars(beat % bpb, doc.beats.length, bpb);
      doc.meter = { needsReview: false, manual: true };
      this.fixSections(doc, oldBars);
      this.realign(doc);
    }, { kind: 'bars' });
  }
  /** 拖動第 i 條小節線到 beat，後面的小節線一起移動 */
  moveBarLine(i, beat) {
    if (i === 0) return this.setFirstDownbeat(beat);
    const { bars, beats, beatsPerBar: bpb } = this.doc;
    if (beat <= bars[i - 1] || beat >= beats.length) return;
    const delta = beat - bars[i];
    if (!delta) return;
    this.commit(doc => {
      const oldBars = doc.bars.length;
      doc.bars = doc.bars.map((s, k) => (k >= i ? s + delta : s)).filter(s => s < doc.beats.length);
      let last = doc.bars[doc.bars.length - 1];
      while (last + bpb < doc.beats.length) { last += bpb; doc.bars.push(last); }
      this.fixSections(doc, oldBars);
      this.realign(doc);
    }, { kind: 'bars' });
  }
  setMeter(bpb) {
    this.commit(doc => {
      const first = doc.bars[0] ?? 0;
      const oldBars = doc.bars.length;
      doc.beatsPerBar = bpb;
      doc.meter = { needsReview: false, manual: true };
      doc.bars = makeBars(first % bpb, doc.beats.length, bpb);
      this.fixSections(doc, oldBars, true);
      this.realign(doc);
    }, { kind: 'bars' });
  }
  /** 拍點整體調整：'double'（速度×2）、'half'（速度÷2）、'shift'（往後移半拍） */
  changeBeatGrid(op) {
    this.commit(doc => {
      const old = doc.beats;
      let nb = [];
      if (op === 'double') {
        old.forEach((t, i) => { nb.push(t); if (i + 1 < old.length) nb.push((t + old[i + 1]) / 2); });
      } else if (op === 'half') {
        const firstBar = doc.bars[0] ?? 0;
        nb = old.filter((_, i) => (i - firstBar) % 2 === 0);
      } else if (op === 'shift') {
        for (let i = 0; i + 1 < old.length; i++) nb.push((old[i] + old[i + 1]) / 2);
      }
      nb = nb.map(t => Math.round(t * 1000) / 1000);
      const near = t => { let best = 0; for (let i = 0; i < nb.length; i++) if (Math.abs(nb[i] - t) < Math.abs(nb[best] - t)) best = i; return best; };
      const firstBeat = near(old[doc.bars[0] ?? 0]);
      const barTimes = doc.bars.map(b => old[b]);
      doc.chords = doc.chords.map(e => ({ ...e, b: near(old[e.b]) })).filter((e, i, a) => !i || e.b !== a[i - 1].b);
      doc.melody = remapMelody(doc.melody || [], old, nb);
      if (doc.bassNotes) doc.bassNotes = remapMelody(doc.bassNotes, old, nb);
      doc.beats = nb;
      doc.bpm = bpmOf(nb);
      if (doc.tempo) doc.tempo = { reliable: true, alternatives: [], manual: true };
      const oldBars = doc.bars.length;
      doc.bars = makeBars(firstBeat % doc.beatsPerBar, nb.length, doc.beatsPerBar);
      // 段落依時間對應到新的小節
      const barNear = t => { let best = 0; doc.bars.forEach((b, i) => { if (Math.abs(nb[b] - t) < Math.abs(nb[doc.bars[best]] - t)) best = i; }); return best; };
      doc.sections.forEach(s => { s.startBar = barNear(barTimes[s.startBar] ?? Infinity); });
      this._bf = null;
      this.fixSections(doc, oldBars, true);
      this.realign(doc);
    }, { kind: 'bars' });
  }
  /** 小節數改變後修正段落範圍；沒被手動改過段落時重新辨識段落 */
  fixSections(doc, oldBarCount, force = false) {
    const nb = doc.bars.length;
    if (!doc.sectionsEdited && (force || nb !== oldBarCount) && this.beatFeats()) {
      doc.sections = detectSections({ bf: this.beatFeats(), bars: doc.bars, chords: doc.chords, key: doc.key, melody: doc.melody });
      return;
    }
    const secs = doc.sections.sort((a, b) => a.startBar - b.startBar);
    secs.forEach((s, i) => {
      s.startBar = Math.max(0, Math.min(s.startBar, nb - 1));
      if (i === 0) s.startBar = 0;
    });
    doc.sections = secs.filter((s, i) => i === 0 || s.startBar > secs[i - 1].startBar);
    doc.sections.forEach((s, i) => { s.endBar = i + 1 < doc.sections.length ? doc.sections[i + 1].startBar : nb; });
  }

  // ---------- 調性 ----------
  transpose(semis) {
    if (!semis) return;
    this.commit(doc => {
      doc.chords = doc.chords.map(e => ({ ...transposeChord(e, semis), alts: e.alts?.map(a => transposeChord(a, semis)) }));
      doc.key = transposeKey(doc.key, semis);
      doc.sections.forEach(s => { if (s.key) s.key = transposeKey(s.key, semis); });
      const before = doc.transpose || 0;
      doc.transpose = ((before + semis + 6) % 12 + 12) % 12 - 6;
      // 旋律移動的半音數用「轉調前後的差」，繞一圈時不會越移越高
      const shift = doc.transpose - before;
      doc.melody = (doc.melody || []).map(n => ({ ...n, p: n.p + shift }));
      if (doc.bassNotes) doc.bassNotes = doc.bassNotes.map(n => ({ ...n, p: n.p + shift }));
    }, { kind: 'transpose' });
  }
  setSongKey(key) { this.commit(doc => { doc.key = key; }); }

  // ---------- 旋律與歌詞 ----------
  /** 修改第 s 格開始的音：patch 可含 p、d、l。變長時會蓋掉後面重疊的音 */
  setNote(s, patch, { coalesceKey } = {}) {
    this.commit(doc => {
      const n = doc.melody.find(x => x.s === s);
      if (!n) return;
      Object.assign(n, patch);
      if (n.l === '' || n.l == null) delete n.l;
      fitMelody(doc, n, this.nBeats * 4);
    }, { coalesceKey, kind: 'melody' });
    this._bf = null;
  }
  /** 在第 s 格放一個新的音（例如原本是休止符的地方） */
  insertNote(s, d, p, { coalesceKey } = {}) {
    this.commit(doc => {
      doc.melody = doc.melody.filter(x => x.s !== s);
      const n = { s, d, p };
      doc.melody.push(n);
      fitMelody(doc, n, this.nBeats * 4);
    }, { coalesceKey, kind: 'melody' });
    this._bf = null;
  }
  deleteNote(s, { coalesceKey } = {}) {
    this.commit(doc => { doc.melody = doc.melody.filter(x => x.s !== s); }, { coalesceKey, kind: 'melody' });
    this._bf = null;
  }
  /** 貼上歌詞：一行對一句、拖腔不重複放字、前奏間奏的樂器音不放字（見 lyrics.js） */
  setLyrics(text) {
    this.commit(doc => {
      doc.lyrics = text;
      delete doc.lyricLrc;
      delete doc.lyricSource;
      doc.melody = applyLyrics(text, doc.melody.sort((a, b) => a.s - b.s));
    }, { kind: 'melody' });
  }

  // ---------- 和弦圖 ----------
  setCapo(inst, capo) {
    this.commit(doc => { doc.arrangements.capo = { ...(doc.arrangements.capo || {}), [inst]: capo }; }, { kind: 'arrangement' });
  }
  setVoicing(inst, chordKey, index) {
    this.commit(doc => {
      const v = doc.arrangements.voicing ||= {};
      v[inst] = { ...(v[inst] || {}), [chordKey]: index };
    }, { kind: 'arrangement', coalesceKey: 'voicing-' + inst + chordKey });
  }

  // ---------- 段落 ----------
  updateSection(id, patch) {
    this.commit(doc => {
      const s = doc.sections.find(x => x.id === id);
      Object.assign(s, patch);
      doc.sectionsEdited = true;
    });
  }
  splitSection(id, atBar) {
    this.commit(doc => {
      const i = doc.sections.findIndex(x => x.id === id);
      const s = doc.sections[i];
      if (atBar <= s.startBar || atBar >= s.endBar) return;
      const t = { ...s, id: sectionId(), startBar: atBar, group: s.group + "'" };
      s.endBar = atBar;
      doc.sections.splice(i + 1, 0, t);
      doc.sectionsEdited = true;
    });
  }
  mergeWithNext(id) {
    this.commit(doc => {
      const i = doc.sections.findIndex(x => x.id === id);
      if (i < 0 || i + 1 >= doc.sections.length) return;
      doc.sections[i].endBar = doc.sections[i + 1].endBar;
      doc.sections.splice(i + 1, 1);
      doc.sectionsEdited = true;
    });
  }

  /** 存檔用 */
  toProject() {
    return {
      ...this.project,
      doc: this.doc,
      history: { undo: this.undoStack.slice(-30), redo: this.redoStack.slice(-30) },
      updatedAt: Date.now(),
    };
  }
}

/** 歌詞切成「一個音一個字」 */

/** 改過的音 n 若和其他音重疊，縮短或移除其他音；並限制在曲子範圍內 */
function fitMelody(doc, n, maxTick) {
  n.d = Math.max(1, Math.min(n.d, maxTick - n.s));
  doc.melody = doc.melody.filter(x => {
    if (x === n) return true;
    if (x.s >= n.s && x.s < n.s + n.d) return false;      // 被蓋掉
    if (x.s < n.s && x.s + x.d > n.s) x.d = n.s - x.s;     // 前一個音縮短
    return true;
  }).sort((a, b) => a.s - b.s);
}

/** 把和弦放在第 b 拍 */
export function placeChord(doc, b, chord) {
  const ev = { b, root: chord.root ?? null, q: chord.root == null ? null : chord.q, bass: chord.root == null ? null : chord.bass ?? null, conf: 1, edited: true };
  if (chord.root != null && chord.ext && chord.ext.length) ev.ext = [...chord.ext];
  const i = doc.chords.findIndex(e => e.b === b);
  if (i >= 0) {
    ev.alts = doc.chords[i].alts;
    doc.chords[i] = ev;
  } else {
    let k = doc.chords.findIndex(e => e.b > b);
    if (k < 0) k = doc.chords.length;
    doc.chords.splice(k, 0, ev);
  }
  mergeSame(doc);
}

/** 相鄰相同的和弦合併 */
export function mergeSame(doc) {
  doc.chords = doc.chords.filter((e, i, a) => i === 0 || !sameChord(e, a[i - 1]));
}
