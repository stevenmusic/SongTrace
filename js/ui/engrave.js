// 記譜規則：直接沿用 ScrollScore 的排版規則（stevenmusic/ScrollScore index.html 第 3428–5873 行，commit 8c7130e），內容不改。
// 包含：送進 OSMD 前的 MusicXML 修正（連音、記號位置、延音線、隱藏記號、自動符尾、符桿方向、整小節休止）、
// OSMD 排版設定（圓滑線壓平、跨譜表琶音、和弦臨時記號）、畫完之後的 SVG 修正（Bravura 符頭與記號、延音線形狀、
// 速度記號、二度錯開、倚音圓滑線、段落框、力度對齊、文字避讓、加線符桿、小節號避讓、線條粗細）。
// 這些規則是針對 OSMD 2.0.0 寫的，所以本專案的五線譜也改用 OSMD 2.0.0（vendor/，BSD-3-Clause）。
// ScrollScore 改了規則時：重新複製同一段即可（見 README「記譜規則」）。
/* eslint-disable */
let ROOT = null;                 // 目前要處理的樂譜容器（ScrollScore 的 #score）
let lastRenderedXml = '';        // 目前畫的 MusicXML（部分規則用來判斷是不是鼓譜）
const $ = id => (id === 'score' && ROOT) ? ROOT : document.getElementById(id);

const HIDDEN_MARK_TAGS = new Set(["fermata", "accent", "strong-accent", "staccato", "tenuto", "staccatissimo", "detached-legato", "spiccato",
  "soft-accent", "stress", "unstress", "breath-mark", "caesura", "scoop", "plop", "doit", "falloff", "arpeggiate", "non-arpeggiate",
  "trill-mark", "turn", "delayed-turn", "inverted-turn", "shake", "wavy-line", "mordent", "inverted-mordent", "schleifer", "tremolo",
  "accidental-mark", "fingering", "string", "fret", "up-bow", "down-bow", "harmonic", "open-string", "stopped", "snap-pizzicato",
  "hammer-on", "pull-off", "bend", "tap", "heel", "toe", "fingernails", "dynamics", "slur", "glissando", "slide", "other-notation",
  "words", "rehearsal", "segno", "coda", "pedal", "metronome", "dashes", "bracket", "harmony", "lyric", "symbol", "other-direction"]);
const HIDDEN_KEEP_IN_NOTATIONS = new Set(["tied", "tuplet"]);
let hiddenTempoMarks = [];   // [{mi: 第幾小節(0 起算), bpm}],見 hideInvisibleMarksMusicXML
function hideHiddenTempoMarks(o){
  try {
    for (const h of hiddenTempoMarks) {
      const sm = o.Sheet.SourceMeasures[h.mi];
      if (!sm || !sm.TempoExpressions) continue;
      const keep = sm.TempoExpressions.filter(te => !(te.InstantaneousTempo && (!Number.isFinite(h.bpm) || Math.abs(te.InstantaneousTempo.TempoInBpm - h.bpm) < 0.5)));
      sm.TempoExpressions.length = 0; sm.TempoExpressions.push(...keep);
    }
  } catch (e) { console.warn("hideHiddenTempoMarks", e); }
}
// OSMD 2.0.0 碰到會當掉(整首載不進來)的寫法,只改畫譜用的 XML、照原意補齊:
// ① 移八度記號(octave-shift)有開始沒結束 → 在那個聲部最後一小節結尾補結束(移八度照原檔一直到曲尾,音高不變)
// ② 裝飾音上的 triple-sharp 臨時記號(OSMD 沒有這個符號,setUpperAccidental 讀不到字形)→ 不畫這個小記號,裝飾音照樣畫、照樣演奏
// 歌詞疊字:OSMD 依歌詞撐開音符間距只看「長歌詞超過門檻多少」,第二段以後的歌詞比較長、音符又密(八分音符一字一音)時
// 相鄰兩個字還是疊在一起(music21 語料 Aloha Oe 第 14 小節「Fare-well」)。排完後量同一段歌詞相鄰兩個字的實際位置,
// 疊到(或連字號放不下)就把那一小節的 WidthFactor 加大,再排一次(最多 LYRIC_FIT.iters 次;沒有歌詞的樂譜不會重排)
const LYRIC_FIT = { gap: 0.5, dash: 1.4, max: 3, iters: 2 };
function widenMeasuresForLyrics(o){
  const need = new Map();
  try {
    for (const page of o.GraphicSheet.MusicPages) for (const sys of page.MusicSystems) for (const sl of sys.StaffLines) {
      const byVerse = new Map();
      for (const gm of sl.Measures) for (const se of gm.staffEntries || []) for (const le of se.LyricsEntries || []) {
        const ps = le.GraphicalLabel && le.GraphicalLabel.PositionAndShape;
        if (!ps || !le.LyricsEntry || !String(le.LyricsEntry.Text || "").trim()) continue;
        const x = ps.AbsolutePosition.x, v = le.LyricsEntry.VerseNumber;
        if (!byVerse.has(v)) byVerse.set(v, []);
        byVerse.get(v).push({ x, l: x + ps.BorderLeft, r: x + ps.BorderRight, dash: !!(le.hasDashFromLyricWord && le.hasDashFromLyricWord()), sm: gm.parentSourceMeasure });
      }
      for (const arr of byVerse.values()) {
        arr.sort((a, b) => a.x - b.x);
        for (let i = 1; i < arr.length; i++) {
          const A = arr[i - 1], B = arr[i], d = B.x - A.x;
          const deficit = A.r + (A.dash ? LYRIC_FIT.dash : LYRIC_FIT.gap) - B.l;
          if (deficit <= 0.05 || d <= 0.5 || !A.sm) continue;
          need.set(A.sm, Math.max(need.get(A.sm) || 1, (d + deficit) / d));
        }
      }
    }
  } catch (e) { console.warn("widenMeasuresForLyrics", e); return false; }
  let changed = false;
  for (const [sm, f] of need) {
    const w0 = sm.WidthFactor || 1, w = Math.min(LYRIC_FIT.max, w0 * f * 1.04);
    if (w > w0 + 0.01) { sm.WidthFactor = w; changed = true; }
  }
  return changed;
}
function osmdCrashGuardMusicXML(xmlText){
  if (!/octave-shift|triple-sharp/.test(xmlText)) return xmlText;
  try {
    const doc = new DOMParser().parseFromString(xmlText, "text/xml");
    if (doc.getElementsByTagName("parsererror")[0]) return xmlText;
    let changed = false;
    for (const am of Array.from(doc.getElementsByTagName("accidental-mark"))) {
      if (am.textContent.trim() !== "triple-sharp") continue;
      am.parentNode.removeChild(am); changed = true;
    }
    for (const part of Array.from(doc.getElementsByTagName("part"))) {
      const open = new Map();   // number → size
      for (const os of Array.from(part.getElementsByTagName("octave-shift"))) {
        const num = os.getAttribute("number") || "1", type = os.getAttribute("type");
        if (type === "up" || type === "down") open.set(num, os.getAttribute("size") || "8");
        else if (type === "stop") open.delete(num);
      }
      if (!open.size) continue;
      const ms = part.getElementsByTagName("measure"), last = ms[ms.length - 1];
      if (!last) continue;
      for (const [num, size] of open) {
        const dir = doc.createElement("direction"), dt = doc.createElement("direction-type"), os = doc.createElement("octave-shift");
        os.setAttribute("type", "stop"); os.setAttribute("number", num); os.setAttribute("size", size);
        dt.appendChild(os); dir.appendChild(dt); last.appendChild(dir); changed = true;
      }
    }
    return changed ? new XMLSerializer().serializeToString(doc) : xmlText;
  } catch (e) { console.warn("osmdCrashGuardMusicXML", e); return xmlText; }
}
// 連音沒寫開始/結束標記(畫譜用的 XML;TUPLET_FIX):有的檔案只寫 <time-modification>,沒有 <tuplet>,
// OSMD 會照一般音符排間距,音符擠出小節線、跟下一小節的音疊在一起。同一小節同一聲部完全沒有 <tuplet> 時,
// 連續同比例的音照時值湊滿一組(總長 = 實際個數 × 最短的音)補上開始/結束(不畫括號);湊不滿就不動。播放照原檔。
const TUPLET_FIX = { on: true };
function tupletTagsMusicXML(xmlText){
  if (!TUPLET_FIX.on || !/<time-modification/.test(xmlText) || /<sign>\s*percussion/.test(xmlText)) return xmlText;   // 鼓譜先不動
  try {
    const doc = new DOMParser().parseFromString(xmlText, "text/xml");
    if (doc.getElementsByTagName("parsererror")[0]) return xmlText;
    const kid = (el, n) => Array.from(el.children).find(c => c.nodeName === n);
    const txt = (el, n) => { const c = kid(el, n); return c ? c.textContent.trim() : ""; };
    const addTup = (note, type) => {
      let nt = kid(note, "notations");
      if (!nt) { nt = doc.createElement("notations"); const after = Array.from(note.children).find(c => ["lyric", "play", "listen"].includes(c.nodeName)); note.insertBefore(nt, after || null); }
      const t = doc.createElement("tuplet"); t.setAttribute("type", type); if (type === "start") t.setAttribute("bracket", "no");
      nt.appendChild(t);
    };
    let changed = false;
    for (const m of Array.from(doc.getElementsByTagName("measure"))) {
      if (!m.getElementsByTagName("time-modification")[0]) continue;
      const seqs = new Map();
      for (const e of Array.from(m.children)) {
        if (e.nodeName !== "note" || kid(e, "grace") || kid(e, "chord")) continue;
        const k = (txt(e, "staff") || "1") + "|" + (txt(e, "voice") || "1");
        if (!seqs.has(k)) seqs.set(k, []);
        seqs.get(k).push(e);
      }
      for (const notes of seqs.values()) {
        if (notes.some(e => e.getElementsByTagName("tuplet")[0])) continue;
        let grp = [], ratio = "", cum = 0, minD = Infinity;
        const reset = () => { grp = []; ratio = ""; cum = 0; minD = Infinity; };
        for (const e of notes) {
          const tm = kid(e, "time-modification"), d = parseFloat(txt(e, "duration")) || 0;
          if (!tm || !(d > 0)) { reset(); continue; }
          const a = parseFloat(txt(tm, "actual-notes")), r = txt(tm, "actual-notes") + ":" + txt(tm, "normal-notes");
          if (!(a > 1)) { reset(); continue; }
          if (r !== ratio) reset();
          ratio = r; grp.push(e); cum += d; minD = Math.min(minD, d);
          const span = a * minD;
          if (Math.abs(cum - span) < 1e-6 * span) {
            if (grp.length >= 2) { addTup(grp[0], "start"); addTup(grp[grp.length - 1], "stop"); changed = true; }
            reset();
          } else if (cum > span) reset();
        }
      }
    }
    return changed ? new XMLSerializer().serializeToString(doc) : xmlText;
  } catch (e) { console.warn("tupletTagsMusicXML", e); return xmlText; }
}
// 記號的 <offset>(畫譜用的 XML;DIR_OFFSET):MuseScore 等用「往前/往後挪多少」擺力度/文字,OSMD 完全不理,
// 記號被畫在錯的拍子(上一小節結尾的 f 疊到下一小節第一拍的 sf 上)。照挪動量算出時間:離同一譜表的起音不到一個十六分音符
// 就把 <direction> 搬到那個音前面,在長音中間就用 backup/forward 放在那個時間;拿掉 <offset>。之後同一譜表、同一時間、同一側、字型一樣的斜體文字合併成一行
// (「piu」「cresc.」兩個記號疊在一起 → 「piu cresc.」)。播放照原檔。
const DIR_OFFSET = { on: true, mergeWords: true, snap: 0.25 };   // snap:離起音幾拍(四分音符)以內就對齊那個音
function directionOffsetsMusicXML(xmlText){
  if (!DIR_OFFSET.on || !/<direction\b/.test(xmlText) || /<sign>\s*percussion/.test(xmlText)) return xmlText;   // 鼓譜先不動
  try {
    const doc = new DOMParser().parseFromString(xmlText, "text/xml");
    if (doc.getElementsByTagName("parsererror")[0]) return xmlText;
    const kid = (el, n) => Array.from(el.children).find(c => c.nodeName === n);
    const txt = (el, n) => { const c = kid(el, n); return c ? c.textContent.trim() : ""; };
    let changed = false, div = 1;
    for (const m of Array.from(doc.getElementsByTagName("measure"))) {
      // 每個元素的時間(這一小節內,以 divisions 計)
      const walk = () => {
        let pos = 0, last = 0; const out = [];
        for (const e of Array.from(m.children)) {
          if (e.nodeName === "attributes") { const dv = parseFloat(txt(e, "divisions")); if (dv > 0) div = dv; }
          if (e.nodeName === "backup") pos -= parseFloat(txt(e, "duration")) || 0;
          else if (e.nodeName === "forward") pos += parseFloat(txt(e, "duration")) || 0;
          else if (e.nodeName === "note") {
            if (kid(e, "grace") || kid(e, "cue")) { out.push({ e, t: pos }); continue; }
            const ch = !!kid(e, "chord"), st = ch ? last : pos;
            out.push({ e, t: st, onset: !ch, end: st + (parseFloat(txt(e, "duration")) || 0) });
            if (!ch) { last = pos; pos += parseFloat(txt(e, "duration")) || 0; }
          } else out.push({ e, t: pos });
        }
        return out;
      };
      if (m.getElementsByTagName("offset")[0]) {
        const items = walk();
        const onsets = items.filter(o => o.onset);
        for (const o of items) {
          if (o.e.nodeName !== "direction") continue;
          const off = kid(o.e, "offset"); if (!off) continue;
          const d = parseFloat(off.textContent) || 0;
          o.e.removeChild(off); changed = true;
          if (Math.abs(d) < 1e-9) continue;
          const staff = txt(o.e, "staff") || "1";
          const cands = onsets.filter(n => (txt(n.e, "staff") || "1") === staff);
          if (!cands.length) continue;
          const far = items.reduce((a, x) => Math.max(a, x.end || x.t), 0);
          const target = Math.max(0, Math.min(far > 0 ? far - 1e-6 : 0, o.t + d));
          const best = cands.reduce((a, b) => Math.abs(b.t - target) < Math.abs(a.t - target) ? b : a);
          if (Math.abs(best.t - target) <= div * DIR_OFFSET.snap) {          // 離起音不到一個十六分音符:對齊那個音
            if (Math.abs(best.t - o.t) > 1e-9) m.insertBefore(o.e, best.e);
          } else {                                                             // 在長音中間:用 backup/forward 放在原本的時間
            const dd = Math.round(target - o.t); if (!dd) continue;
            const mk = (tag, v) => { const e = doc.createElement(tag), du = doc.createElement("duration"); du.textContent = String(v); e.appendChild(du); return e; };
            m.insertBefore(mk(dd < 0 ? "backup" : "forward", Math.abs(dd)), o.e);
            m.insertBefore(mk(dd < 0 ? "forward" : "backup", Math.abs(dd)), o.e.nextSibling);
          }
        }
      }
      if (!DIR_OFFSET.mergeWords) continue;
      // 同一時間、同一譜表、同一側的斜體文字合併
      const groups = new Map();
      for (const o of walk()) {
        if (o.e.nodeName !== "direction") continue;
        const dts = Array.from(o.e.children).filter(c => c.nodeName === "direction-type");
        if (dts.length !== 1) continue;
        const ws = Array.from(dts[0].children);
        if (ws.length !== 1 || ws[0].nodeName !== "words") continue;
        const w = ws[0];
        if (w.getAttribute("font-style") !== "italic" || /bold/.test(w.getAttribute("font-weight") || "")) continue;
        if (w.getAttribute("print-object") === "no" || kid(o.e, "offset")) continue;
        const k = Math.round(o.t * 1e4) + "|" + (txt(o.e, "staff") || "1") + "|" + (o.e.getAttribute("placement") || "") + "|" + (w.getAttribute("font-size") || "");
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push({ dir: o.e, w });
      }
      for (const g of groups.values()) {
        if (g.length < 2) continue;
        const head = g[0];
        head.w.textContent = g.map(x => x.w.textContent.trim()).filter(Boolean).join(" ");
        for (const x of g.slice(1)) {
          // <sound> 留著(搬到第一個)
          const snd = kid(x.dir, "sound"); if (snd && !kid(head.dir, "sound")) head.dir.appendChild(snd);
          x.dir.parentNode.removeChild(x.dir);
        }
        changed = true;
      }
    }
    return changed ? new XMLSerializer().serializeToString(doc) : xmlText;
  } catch (e) { console.warn("directionOffsetsMusicXML", e); return xmlText; }
}
// 延音線接不到下一個音(畫譜用的 XML;TIE_FIX):延音線一定接到同一聲部、剛好在這個音結束時開始的同一個音高。
// 樂譜檔常有錯的(A♭ 接到 A、接到另一個聲部的同音),OSMD 會往後找同一聲部下一個同音高的音、畫成一條穿過好幾小節的長線。
// 找不到合法的終點就不畫這條延音線(播放照原檔)。
const TIE_FIX = { on: true };
function tieTargetsMusicXML(xmlText){
  if (!TIE_FIX.on || !/<tied?\b[^>]*type="start"/.test(xmlText)) return xmlText;
  try {
    const doc = new DOMParser().parseFromString(xmlText, "text/xml");
    if (doc.getElementsByTagName("parsererror")[0]) return xmlText;
    const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    const kid = (el, n) => Array.from(el.children).find(c => c.nodeName === n);
    const txt = (el, n) => { const c = kid(el, n); return c ? c.textContent.trim() : ""; };
    let changed = false;
    for (const part of Array.from(doc.getElementsByTagName("part"))) {
      let div = 1, t = 0;
      const starts = [], have = new Set();
      const key = (s, v, p, tt) => s + "|" + v + "|" + p + "|" + Math.round(tt * 1e4);
      for (const m of Array.from(part.children).filter(c => c.nodeName === "measure")) {
        let pos = t, far = t, last = t, lastDur = 0, lastV = "1";
        for (const e of Array.from(m.children)) {
          if (e.nodeName === "attributes") { const d = parseFloat(txt(e, "divisions")); if (d > 0) div = d; }
          else if (e.nodeName === "backup") pos -= (parseFloat(txt(e, "duration")) || 0) / div;
          else if (e.nodeName === "forward") { pos += (parseFloat(txt(e, "duration")) || 0) / div; far = Math.max(far, pos); }
          else if (e.nodeName === "note") {
            if (kid(e, "grace") || kid(e, "cue")) continue;
            const isCh = !!kid(e, "chord");
            const dur = (parseFloat(txt(e, "duration")) || 0) / div;
            const st = isCh ? last : pos;
            if (!isCh) { last = pos; pos += dur; lastDur = dur; lastV = txt(e, "voice") || "1"; }
            far = Math.max(far, pos);
            const pe = kid(e, "pitch");
            if (!pe) continue;
            const midi = 12 * (parseInt(txt(pe, "octave")) || 0) + (STEP[txt(pe, "step")] || 0) + Math.round(parseFloat(txt(pe, "alter")) || 0);
            const s = txt(e, "staff") || "1", v = txt(e, "voice") || (isCh ? lastV : "1");   // 和弦裡沒寫 voice 的音照和弦第一個音
            have.add(key(s, v, midi, st));
            const nt = kid(e, "notations");
            const tieEls = Array.from(e.children).filter(c => c.nodeName === "tie" && c.getAttribute("type") === "start")
              .concat(nt ? Array.from(nt.children).filter(c => c.nodeName === "tied" && c.getAttribute("type") === "start") : []);
            if (tieEls.length) starts.push({ ks: [key(s, v, midi, st + dur), key(s, v, midi, st + (isCh ? lastDur : dur))], tieEls });   // 和弦裡長度寫得不一樣時照和弦長度也算
          }
        }
        t = far;
      }
      for (const st of starts) {
        if (st.ks.some(k => have.has(k))) continue;
        for (const el of st.tieEls) el.parentNode.removeChild(el);
        changed = true;
      }
    }
    return changed ? new XMLSerializer().serializeToString(doc) : xmlText;
  } catch (e) { console.warn("tieTargetsMusicXML", e); return xmlText; }
}
function hideInvisibleMarksMusicXML(xmlText){
  hiddenTempoMarks = [];
  if (!/print-object="no"/.test(xmlText)) return xmlText;
  try {
    const doc = new DOMParser().parseFromString(xmlText, "text/xml");
    if (doc.getElementsByTagName("parsererror")[0]) return xmlText;
    const kill = new Set();
    // 隱藏的速度記號:OSMD 會用 <sound tempo> 自己再生一個「♩ = N」,記下第幾小節、多少速度,載入後從那一小節的速度標記清單刪掉
    // (hideHiddenTempoMarks;那一小節的 TempoInBPM 已經讀好,播放速度不變)
    hiddenTempoMarks = [];
    const part0 = doc.getElementsByTagName("part")[0];
    if (part0) Array.from(part0.getElementsByTagName("measure")).forEach((m, mi) => {
      for (const met of Array.from(m.getElementsByTagName("metronome"))) {
        if (met.getAttribute("print-object") !== "no") continue;
        const dir = met.closest("direction"), snd = dir && Array.from(dir.children).find(c => c.nodeName === "sound" && c.getAttribute("tempo"));
        const pm = met.getElementsByTagName("per-minute")[0];
        hiddenTempoMarks.push({ mi, bpm: snd ? parseFloat(snd.getAttribute("tempo")) : (pm ? parseFloat(pm.textContent) : NaN) });
      }
    });
    for (const el of Array.from(doc.getElementsByTagName("*"))) {
      if (el.getAttribute("print-object") !== "no") continue;
      if (el.nodeName === "notations") { for (const c of Array.from(el.children)) if (!HIDDEN_KEEP_IN_NOTATIONS.has(c.nodeName)) kill.add(c); el.removeAttribute("print-object"); }
      else if (HIDDEN_MARK_TAGS.has(el.nodeName)) kill.add(el);
    }
    if (!kill.size) return xmlText;
    const parents = new Set();
    for (const el of kill) { if (el.parentNode) { parents.add(el.parentNode); el.parentNode.removeChild(el); } }
    // 空掉的容器往上清:articulations / ornaments / technical / notations / direction-type / direction
    const isEmpty = el => !Array.from(el.children).length;
    let queue = Array.from(parents);
    while (queue.length) {
      const el = queue.shift(), up = el.parentNode;
      if (!up || !el.nodeName) continue;
      const name = el.nodeName;
      if (["articulations", "ornaments", "technical", "notations", "direction-type"].includes(name) && isEmpty(el)) { up.removeChild(el); queue.push(up); continue; }
      if (name === "direction" && !Array.from(el.children).some(c => c.nodeName === "direction-type")) {
        if (Array.from(el.children).some(c => c.nodeName === "sound")) {
          const dt = doc.createElement("direction-type"); dt.appendChild(doc.createElement("words")); el.insertBefore(dt, el.firstChild);
        } else up.removeChild(el);
      }
    }
    return new XMLSerializer().serializeToString(doc);
  } catch (e) { console.warn("hideInvisibleMarksMusicXML 失敗,照原檔顯示:", e); return xmlText; }
}
function tameFarDirectionsMusicXML(xmlText){
  try {
    if (!/default-y="-?\d{3}/.test(xmlText)) return xmlText;
    const doc = new DOMParser().parseFromString(xmlText, "text/xml");
    let changed = false;
    for (const part of Array.from(doc.getElementsByTagName("part"))) {
      const stavesEl = part.getElementsByTagName("staves")[0];
      const nStaves = stavesEl ? parseInt(stavesEl.textContent, 10) || 1 : 1;
      for (const dir of Array.from(part.getElementsByTagName("direction"))) {
        const pedal = dir.getElementsByTagName("pedal")[0];
        const staffEl = Array.from(dir.children).find(c => c.nodeName === "staff");
        if (pedal && nStaves > 1 && staffEl && parseInt(staffEl.textContent, 10) < nStaves && dir.getAttribute("placement") !== "above") {
          staffEl.textContent = String(nStaves); changed = true;
        }
        for (const el of Array.from(dir.getElementsByTagName("*"))) {
          const y = parseFloat(el.getAttribute("default-y"));
          if (Number.isFinite(y) && Math.abs(y) > 120) { el.removeAttribute("default-y"); changed = true; }
        }
      }
    }
    return changed ? new XMLSerializer().serializeToString(doc) : xmlText;
  } catch (e) { console.warn("tameFarDirectionsMusicXML 失敗,照原檔顯示:", e); return xmlText; }
}
/* 鼓譜記譜規則(大鼓 + hi-hat 符桿朝上、沒寫符桿一律朝上、演奏記號一律放上方、符尾一律水平)暫時停用(使用者要求,2026-10):
   所有鼓譜照匯入檔案的排版顯示(符桿方向、記號位置、符尾照原檔;Guitar Pro 檔照 Guitar Pro 的排版轉換)。
   程式保留,改回 true 即恢復。只剩兩個「OSMD 相容」轉換照常做(不做的話原檔的記號會畫錯或不見):
   MuseScore 4 的 <technical><open/> → <open-string/>、邊擊 slashed 符頭 → x */
const DRUM_ENGRAVING_RULES = false;
function drumStemFixMusicXML(xmlText){
  if (!/sign>\s*percussion/.test(xmlText)) return xmlText;
  try { return drumStemFixCore(xmlText); }
  catch (e) { console.warn("drumStemFixMusicXML 失敗,照原檔顯示:", e); return xmlText; }   // 記譜美化失敗不能讓整份樂譜載入失敗
}
function drumStemFixCore(xmlText){
  const doc = new DOMParser().parseFromString(xmlText, "text/xml");
  const elems = el => { const out = []; if (!el || !el.childNodes) return out; for (const c of Array.from(el.childNodes)) if (c.nodeType === 1) out.push(c); return out; };
  const kid = (el, name) => { for (const c of elems(el)) if (c.nodeName === name) return c; return null; };
  const gmOf = {};   // score-instrument id → GM 鼓號
  for (const mi of Array.from(doc.getElementsByTagName("midi-instrument"))) {
    const u = kid(mi, "midi-unpitched");
    if (u && mi.getAttribute("id")) gmOf[mi.getAttribute("id")] = parseInt(u.textContent, 10) - 1;
  }
  const kind = note => {
    const ins = kid(note, "instrument"), gm = ins ? gmOf[ins.getAttribute("id")] : undefined;
    if (gm === 35 || gm === 36) return "kick";
    if (gm === 42 || gm === 46) return "hh";
    if (gm !== undefined) return null;
    const up = kid(note, "unpitched"), st = up && kid(up, "display-step"), oc = up && kid(up, "display-octave");
    if (!st || !oc) return null;
    const pos = st.textContent.trim() + oc.textContent.trim();
    return (pos === "E4" || pos === "F4") ? "kick" : pos === "G5" ? "hh" : null;
  };
  const AFTER_STEM = ["notehead", "notehead-text", "staff", "beam", "notations", "lyric", "play", "listen"];
  let changed = false;
  for (const m of Array.from(doc.getElementsByTagName("measure"))) {
    const groups = [];
    for (const el of elems(m)) {
      if (el.nodeName !== "note" || kid(el, "rest")) continue;
      if (kid(el, "chord") && groups.length) groups[groups.length - 1].push(el); else groups.push([el]);
      // 邊擊(cross stick):MuseScore 匯出成 slashed 符頭,OSMD 不會畫,會變成一般小鼓符頭(看起來像正常擊打)。
      // 鼓譜(有 <unpitched> 的音)改成 x 符頭(小鼓位置上的 x,常見的邊擊寫法)
      const nh = kid(el, "notehead");
      if (nh && kid(el, "unpitched") && /^(back )?slashed$/.test(nh.textContent.trim())) { nh.textContent = "x"; changed = true; }
    }
    if (DRUM_ENGRAVING_RULES) for (const g of groups) {
      const kinds = g.map(kind);
      if (!kinds.includes("kick") || !kinds.includes("hh")) continue;
      for (const n of g) {
        let stem = kid(n, "stem");
        if (!stem) {
          stem = doc.createElement("stem");
          const before = AFTER_STEM.map(t => kid(n, t)).find(Boolean);
          n.insertBefore(stem, before || null);
        }
        if (stem.textContent !== "up") { stem.textContent = "up"; changed = true; }
      }
    }
    // 沒寫符桿方向的鼓譜音符:一律朝上(單聲部鼓譜的慣例;OSMD 自己決定的話會照音高,小鼓以上變成朝下)。
    // 有寫的照原檔,作者刻意把腳(大鼓)分成朝下的第二聲部時不動
    if (DRUM_ENGRAVING_RULES) for (const g of groups) {
      if (g.some(n => kid(n, "stem"))) continue;
      for (const n of g) {
        const stem = doc.createElement("stem"); stem.textContent = "up";
        n.insertBefore(stem, AFTER_STEM.map(t => kid(n, t)).find(Boolean) || null); changed = true;
      }
    }
    // 鼓譜的演奏記號(開放 hi-hat 的「o」、重音…)一律在上方,不管這拍有哪些鼓件(使用者要求:畫面與匯出影片都一樣)
    for (const g of groups) for (const n of g) {
      const nt = kid(n, "notations");
      if (nt) for (const box of elems(nt)) {
        if (box.nodeName !== "articulations" && box.nodeName !== "technical") continue;
        // MuseScore 4 把開放 hi-hat 的「o」匯出成 <technical><open/>(MusicXML 4.0),OSMD 只認得 <open-string/>,
        // 不換的話「o」整個不見;換成 open-string 畫出來是同一個「o」
        if (box.nodeName === "technical") for (const a of elems(box)) if (a.nodeName === "open") {
          const o = doc.createElement("open-string");
          for (const at of Array.from(a.attributes)) o.setAttribute(at.name, at.value);
          box.replaceChild(o, a); changed = true;
        }
        if (DRUM_ENGRAVING_RULES) for (const a of elems(box)) if (a.getAttribute("placement") !== "above") { a.setAttribute("placement", "above"); changed = true; }
      }
    }
  }
  return changed ? new XMLSerializer().serializeToString(doc) : xmlText;
}

/* 有音高樂器(鋼琴、吉他)的符桿方向:原檔沒寫 <stem> 時 OSMD 一律朝上,不符合記譜慣例。只補沒寫的,有寫的照原檔:
   - 同一譜表、同一小節有兩個以上聲部:最小的聲部(上聲部)朝上,其他朝下
   - 只有一個聲部:看離中線最遠的音(和弦取最高、最低兩音比較;同一組符尾的音一起看),在中線以上朝下、以下朝上,一樣遠朝下
   中線依譜號:高音譜號 B4、低音譜號 D3、中音譜號 C4,含 clef-octave-change(吉他的高音譜號下方 8 是 B3)。
   鼓譜(percussion)由 drumStemFixMusicXML 處理,TAB 譜不動;倚音不動 */
function stemConventionMusicXML(xmlText){
  try { return stemConventionCore(xmlText); }
  catch (e) { console.warn("stemConventionMusicXML 失敗,照原檔顯示:", e); return xmlText; }
}
function stemConventionCore(xmlText){
  if (!/<note[\s>]/.test(xmlText)) return xmlText;
  const doc = new DOMParser().parseFromString(xmlText, "text/xml");
  const elems = el => { const out = []; if (!el || !el.childNodes) return out; for (const c of Array.from(el.childNodes)) if (c.nodeType === 1) out.push(c); return out; };
  const kid = (el, name) => { for (const c of elems(el)) if (c.nodeName === name) return c; return null; };
  const txt = (el, name) => { const c = kid(el, name); return c ? c.textContent.trim() : null; };
  const STEP = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
  const NO_STEM = new Set(["whole", "breve", "long", "maxima"]);
  const AFTER_STEM = ["notehead", "notehead-text", "staff", "beam", "notations", "lyric", "play", "listen"];
  const middleOf = clef => {   // 中線的音位(C0 = 0,每個音名 +1、每個八度 +7);null = 打擊/TAB 不處理
    const sign = txt(clef, "sign"), line = parseInt(txt(clef, "line") || "0", 10), oct = parseInt(txt(clef, "clef-octave-change") || "0", 10);
    const base = sign === "G" ? 32 : sign === "F" ? 24 : sign === "C" ? 28 : null;   // G4 / F3 / C4 所在的線
    if (base == null) return null;
    const L = line || (sign === "G" ? 2 : sign === "F" ? 4 : 3);
    return base + (3 - L) * 2 + oct * 7;
  };
  let changed = false;
  for (const part of Array.from(doc.getElementsByTagName("part"))) {
    const middle = { 1: 34 };   // 譜表 → 中線音位(預設高音譜號)
    for (const m of Array.from(part.getElementsByTagName("measure"))) {
      // 依序走一遍:更新譜號、把音符分成「和弦組」並記下譜表/聲部/符尾組
      const groups = [];
      const beamOpen = {};   // 聲部 → 目前的符尾組 id
      let beamId = 0;
      for (const el of elems(m)) {
        if (el.nodeName === "attributes") {
          for (const c of elems(el)) if (c.nodeName === "clef") middle[parseInt(c.getAttribute("number") || "1", 10)] = middleOf(c);
          continue;
        }
        if (el.nodeName !== "note") continue;
        if (kid(el, "chord") && groups.length) { groups[groups.length - 1].notes.push(el); continue; }
        const staff = parseInt(txt(el, "staff") || "1", 10), voice = txt(el, "voice") || "1";
        const g = { notes: [el], staff, voice, mid: middle[staff] !== undefined ? middle[staff] : 34, beam: null };
        const b1 = elems(el).find(c => c.nodeName === "beam" && (c.getAttribute("number") || "1") === "1");
        const key = staff + "/" + voice;
        if (b1) {
          const v = b1.textContent.trim();
          if (v === "begin" || beamOpen[key] == null) beamOpen[key] = ++beamId;
          g.beam = beamOpen[key];
          if (v === "end") beamOpen[key] = null;
        }
        groups.push(g);
      }
      // 這小節每個譜表有幾個聲部(休止符也算)
      const voicesOn = {};
      for (const g of groups) (voicesOn[g.staff] = voicesOn[g.staff] || new Set()).add(g.voice);
      const usable = g => g.mid != null && !g.notes.some(n => kid(n, "rest") || kid(n, "grace") || kid(n, "unpitched")) && !NO_STEM.has(txt(g.notes[0], "type") || "");
      const pos = n => { const p = kid(n, "pitch"); return p ? STEP[txt(p, "step")] + 7 * parseInt(txt(p, "octave"), 10) : null; };
      // 決定方向:符尾組一起決定
      const decided = new Map();
      const decide = list => {
        const vs = voicesOn[list[0].staff];
        if (vs && vs.size > 1) {
          const top = [...vs].sort((a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0))[0];
          return list[0].voice === top ? "up" : "down";
        }
        let hi = -1e9, lo = 1e9;
        for (const g of list) for (const n of g.notes) { const p = pos(n); if (p == null) continue; hi = Math.max(hi, p - g.mid); lo = Math.min(lo, p - g.mid); }
        if (hi === -1e9) return null;
        return Math.abs(hi) >= Math.abs(lo) ? (hi >= 0 ? "down" : "up") : (lo >= 0 ? "down" : "up");
      };
      const byBeam = new Map();
      for (const g of groups) if (g.beam != null) (byBeam.get(g.beam) || byBeam.set(g.beam, []).get(g.beam)).push(g);
      for (const g of groups) {
        if (!usable(g) || g.notes.some(n => kid(n, "stem"))) continue;
        const list = g.beam != null ? byBeam.get(g.beam).filter(usable) : [g];
        // 同一組符尾裡只要有一個音原檔寫了方向,就整組照那個方向
        const given = list.flatMap(x => x.notes).map(n => kid(n, "stem")).find(Boolean);
        let dir = given ? given.textContent.trim() : (decided.get(g.beam) || decide(list));
        if (!dir) continue;
        if (g.beam != null) decided.set(g.beam, dir);
        for (const n of g.notes) {
          const stem = doc.createElement("stem"); stem.textContent = dir;
          n.insertBefore(stem, AFTER_STEM.map(t => kid(n, t)).find(Boolean) || null);
          changed = true;
        }
      }
    }
  }
  return changed ? new XMLSerializer().serializeToString(doc) : xmlText;
}

/* 連音邊界的第二條以上符尾斷開(使用者反映 2026-10:〈甲乙丙丁〉第 48 小節左手兩個十六分音符跟後面的十六分音符三連音
   兩條線全部連在一起,應該只連一條):印刷慣例是第一條(八分音符那條)連整組,第二條以上在連音的頭尾斷開,一看就知道哪幾個是連音。
   同一組符尾(第 1 條 begin~end)裡有連音也有一般音符時才動:第 2 條以上在連音與一般音符交界處斷開(兩組連音相接,例如兩組十六分
   三連音連成六個,各版本習慣不同,照原檔;第一版連這種也斷,貝多芬 Op.10-1 第 83~98 小節被改),
   重新寫 begin/continue/end,單獨剩一個的畫短符尾(在組的開頭朝右、其他朝左)。原檔本來就斷開的照原檔;只改畫譜用的 XML */
function tupletSecondaryBeamsMusicXML(xmlText){
  if (!/<time-modification/.test(xmlText) || !/<beam[\s>]/.test(xmlText)) return xmlText;
  const doc = new DOMParser().parseFromString(xmlText, "text/xml");
  const kid = (el, name) => { for (const c of el.children) if (c.tagName === name) return c; return null; };
  let changed = false;
  for (const part of Array.from(doc.getElementsByTagName("part"))) {
    for (const m of Array.from(part.getElementsByTagName("measure"))) {
      const voices = new Map(), tupId = new Map(), wasTup = new Map();
      for (const el of Array.from(m.children)) {
        if (el.tagName !== "note" || kid(el, "grace") || kid(el, "chord")) continue;
        const key = (kid(el, "staff") ? kid(el, "staff").textContent.trim() : "1") + ":" + (kid(el, "voice") ? kid(el, "voice").textContent.trim() : "1");
        const tm = kid(el, "time-modification"), nt = kid(el, "notations");
        const tStart = !!(nt && Array.from(nt.getElementsByTagName("tuplet")).some(t => t.getAttribute("type") === "start"));
        let id = tupId.get(key) || 0;
        if (tm && (tStart || !wasTup.get(key))) id++;
        tupId.set(key, id); wasTup.set(key, !!tm);
        const beams = {};
        for (const b of Array.from(el.children)) if (b.tagName === "beam") beams[parseInt(b.getAttribute("number") || "1", 10)] = b;
        if (!voices.has(key)) voices.set(key, []);
        voices.get(key).push({ el, seg: tm ? "t" + id : "n", beams });
      }
      for (const list of voices.values()) {
        // 第 1 條符尾分組
        const groups = []; let cur = null;
        for (const x of list) {
          const b1 = x.beams[1], v = b1 ? b1.textContent.trim() : "";
          if (v === "begin") { cur = [x]; groups.push(cur); }
          else if ((v === "continue" || v === "end") && cur) { cur.push(x); if (v === "end") cur = null; }
          else cur = null;
        }
        for (const g of groups) {
          if (g.length < 2 || !g.some(x => x.seg === "n") || g.every(x => x.seg === "n")) continue;
          const maxL = Math.max(...g.map(x => Math.max(...Object.keys(x.beams).map(Number))));
          for (let L = 2; L <= maxL; L++) {
            const val = g.map(x => x.beams[L] ? x.beams[L].textContent.trim() : "");
            const has = val.map(v => v === "begin" || v === "continue" || v === "end");
            const link = i => i >= 0 && i + 1 < g.length && has[i] && has[i + 1] && val[i] !== "end" && val[i + 1] !== "begin" && (g[i].seg === "n") === (g[i + 1].seg === "n");
            for (let i = 0; i < g.length; i++) {
              if (!has[i]) continue;
              const l = link(i - 1), r = link(i);
              const nv = l && r ? "continue" : r ? "begin" : l ? "end" : (i === 0 ? "forward hook" : "backward hook");
              if (nv !== val[i]) { g[i].beams[L].textContent = nv; changed = true; }
            }
          }
        }
      }
    }
  }
  return changed ? new XMLSerializer().serializeToString(doc) : xmlText;
}
/* 檔案完全沒有 <beam> 時自動補上符尾連結(有些程式或 AI 產生的 MusicXML 不寫 beam,OSMD 就會把
   每個八分、十六分音符各自畫成單獨的旗子)。只要檔案裡有任何 <beam> 就完全照原檔,不去動作者的寫法。
   不用 OSMD 內建的 autoBeam:它把同一小節所有聲部混在一起分組,鼓譜手腳分兩個聲部時會連錯或連不起來。
   規則:每個聲部各自分組;單拍子以四分音符為一組,複拍子(6/8、9/8、12/8、3/8)以附點四分為一組;
   4/4、2/4、2/2 若相鄰兩拍都剛好是兩個八分音符就連成四個一組;休止符、四分以上的音、跨組的音會中斷符尾;
   十六分以下的第二、三條符尾照前後音的長短接續,單獨一個時畫短符尾(hook) */
function autoBeamMusicXML(xmlText){
  if (/<beam[\s>]/.test(xmlText)) return xmlText;
  const doc = new DOMParser().parseFromString(xmlText, "text/xml");
  const BEAMS = { eighth: 1, "16th": 2, "32nd": 3, "64th": 4, "128th": 5 };
  const kid = (el, name) => { for (const c of el.children) if (c.tagName === name) return c; return null; };
  const num = (el, name, def) => { const c = el && kid(el, name); const v = c ? parseFloat(c.textContent) : NaN; return isFinite(v) ? v : def; };
  let changed = false;
  for (const part of Array.from(doc.getElementsByTagName("part"))) {
    let div = 1, beats = 4, beatType = 4;
    for (const m of Array.from(part.getElementsByTagName("measure"))) {
      const voices = new Map();
      let pos = 0, maxPos = 0;
      for (const el of Array.from(m.children)) {
        if (el.tagName === "attributes") {
          div = num(el, "divisions", div);
          const t = kid(el, "time");
          if (t && kid(t, "beats")) {
            const b = kid(t, "beats").textContent.split("+").reduce((s, x) => s + (parseFloat(x) || 0), 0);
            if (b > 0) { beats = b; beatType = num(t, "beat-type", beatType); }
          }
        } else if (el.tagName === "backup") pos -= num(el, "duration", 0);
        else if (el.tagName === "forward") { pos += num(el, "duration", 0); maxPos = Math.max(maxPos, pos); }
        else if (el.tagName === "note") {
          if (kid(el, "grace") || kid(el, "chord")) continue;
          const dur = num(el, "duration", 0);
          const key = num(el, "staff", 1) + ":" + (kid(el, "voice") ? kid(el, "voice").textContent.trim() : "1");
          const typ = kid(el, "type") ? kid(el, "type").textContent.trim() : "";
          if (!voices.has(key)) voices.set(key, []);
          voices.get(key).push({ el, start: pos, dur, rest: !!kid(el, "rest"), n: BEAMS[typ] || 0, tup: !!kid(el, "time-modification") });
          pos += dur; maxPos = Math.max(maxPos, pos);
        }
      }
      const fullLen = beats * div * 4 / beatType;
      const offset = m.getAttribute("implicit") === "yes" && maxPos < fullLen - 1e-6 ? fullLen - maxPos : 0; // 弱起小節對齊到小節尾端
      const compound = beatType === 8 && beats % 3 === 0;
      const G = compound ? div * 1.5 : beatType === 16 && beats % 3 === 0 ? div * 0.75 : div;
      const pairable = !compound && (beatType === 4 || beatType === 2) && (beats === 2 || beats === 4);
      const gi = (x) => Math.floor((x + offset) / G + 1e-6);
      for (const list of voices.values()) {
        const runs = [];
        let cur = null;
        for (const e of list) {
          const g = gi(e.start), ok = !e.rest && e.n > 0 && Math.ceil((e.start + e.dur + offset) / G - 1e-6) - 1 === g; // 結尾也要在同一組內
          if (ok && cur && cur.g === g) cur.items.push(e);
          else { if (cur) runs.push(cur); cur = ok ? { g, items: [e] } : null; }
        }
        if (cur) runs.push(cur);
        const merged = [];
        for (const r of runs) {
          const prev = merged[merged.length - 1];
          const twoEighths = (q) => q.items.length === 2 && q.items.every(e => e.n === 1 && !e.tup) &&
            Math.abs(q.items[0].start + offset - q.g * G) < 1e-6 && Math.abs(q.items[1].start - q.items[0].start - G / 2) < 1e-6;
          if (pairable && prev && prev.g % 2 === 0 && r.g === prev.g + 1 && !prev.merged && twoEighths(prev) && twoEighths(r) &&
              list.indexOf(r.items[0]) === list.indexOf(prev.items[1]) + 1) { prev.items.push(...r.items); prev.merged = true; }
          else merged.push(r);
        }
        for (const r of merged) {
          const it = r.items;
          if (it.length < 2) continue;
          it.forEach((e, i) => {
            const after = Array.from(e.el.children).find(c => ["notations", "lyric", "play", "listen"].includes(c.tagName)) || null;
            for (let L = 1; L <= e.n; L++) {
              const p = i > 0 && it[i - 1].n >= L, nx = i < it.length - 1 && it[i + 1].n >= L;
              const v = p && nx ? "continue" : p ? "end" : nx ? "begin" : i === 0 ? "forward hook" : "backward hook";
              const b = doc.createElement("beam");
              b.setAttribute("number", String(L));
              b.textContent = v;
              e.el.insertBefore(b, after);
            }
          });
          changed = true;
        }
      }
    }
  }
  return changed ? new XMLSerializer().serializeToString(doc) : xmlText;
}

/* 連續整小節休止符一律拆開成各自獨立的一小節休止,不要合併顯示成一個多小節的休止記號。
   有些記譜軟體匯出時會用 <measure-style><multiple-rest> 把連續休止的小節標成一組
   (畫面上會變成一條粗線加數字的合併休止符),這裡直接把這種分組標記清掉,讓每個小節
   都各自畫出自己的休止符號,方便照著小節數一小節一小節數過去 */
function splitRestMeasures(xmlText){
  const doc = new DOMParser().parseFromString(xmlText, "text/xml");
  let changed = false;
  for (const ms of Array.from(doc.getElementsByTagName("measure-style"))) {
    const mr = ms.getElementsByTagName("multiple-rest")[0];
    if (!mr) continue;
    changed = true;
    ms.removeChild(mr);
    if (!ms.hasChildNodes()) {
      const attrs = ms.parentNode;
      attrs.removeChild(ms);
      if (attrs && !attrs.hasChildNodes()) attrs.parentNode.removeChild(attrs);
    }
  }
  return changed ? new XMLSerializer().serializeToString(doc) : xmlText;
}

/* 跟 splitRestMeasures 相反:把連續的整小節休止符合併成一個多小節休止記號。
   有些記譜軟體匯出時,連續整小節休止符只有部分被標成合併的多小節休止符
   (例如4小節連續休止,卻寫成「1小節單獨+從第2小節開始的3小節群組」這種被切開的寫法),
   這裡自己重新掃描整份樂譜:不管原本檔案怎麼分組,只要是連續的整小節休止(且不是被反覆
   記號中斷),一律合併成一個小節群組,總數正確標在第一小節,其餘小節的分組標記清掉。 */
function mergeRestMeasures(xmlText){
  const doc = new DOMParser().parseFromString(xmlText, "text/xml");
  let changed = false;
  for (const part of Array.from(doc.getElementsByTagName("part"))) {
    const measures = Array.from(part.getElementsByTagName("measure"));
    let runStart = -1;
    const flushRun = (endExclusive) => {
      if (runStart < 0) return;
      const runLen = endExclusive - runStart;
      if (runLen >= 2) {
        changed = true;
        for (let i = runStart; i < endExclusive; i++) {
          const m = measures[i];
          let attrs = m.getElementsByTagName("attributes")[0];
          if (i === runStart) {
            if (!attrs) { attrs = doc.createElement("attributes"); m.insertBefore(attrs, m.firstChild); }
            let ms = attrs.getElementsByTagName("measure-style")[0];
            if (!ms) { ms = doc.createElement("measure-style"); attrs.appendChild(ms); }
            let mr = ms.getElementsByTagName("multiple-rest")[0];
            if (!mr) { mr = doc.createElement("multiple-rest"); ms.appendChild(mr); }
            mr.textContent = String(runLen);
          } else if (attrs) {
            const ms = attrs.getElementsByTagName("measure-style")[0];
            if (ms) {
              const mr = ms.getElementsByTagName("multiple-rest")[0];
              if (mr) ms.removeChild(mr);
              if (!ms.hasChildNodes()) attrs.removeChild(ms);
            }
            if (!attrs.hasChildNodes()) m.removeChild(attrs);
          }
        }
      }
      runStart = -1;
    };
    measures.forEach((m, idx) => {
      const hasRepeat = Array.from(m.getElementsByTagName("barline")).some(b => b.getElementsByTagName("repeat").length > 0);
      const notes = Array.from(m.getElementsByTagName("note"));
      const isRestMeasure = !hasRepeat && notes.length > 0 &&
        notes.every(n => n.getElementsByTagName("rest").length > 0);
      if (isRestMeasure) {
        if (runStart < 0) runStart = idx;
      } else {
        flushRun(idx);
      }
    });
    flushRun(measures.length);
  }
  return changed ? new XMLSerializer().serializeToString(doc) : xmlText;
}

/* OSMD(實際上是底層的VexFlow)畫符桿時用固定長度,不會因為音符離譜表越遠(加線越多)
   就自動加長——這是VexFlow已知、目前這個版本還沒修的限制(官方倉庫issue #1679仍開著)。
   標準記譜慣例是加線音符的符桿要延伸到接近譜表中線,不然看起來會斷開、很不自然。
   這裡在OSMD繪製完成後,直接修改輸出的SVG:只處理「單音、沒有被歸在同一組符尾(beam)裡」
   的音符(和弦、符尾group的符桿邏輯更複雜,故意跳過避免弄亂原本的排版),
   逐一算出每個音符所在譜表的中線位置,加線音符就把符桿的自由端接到中線上。 */
/* Guitar Pro 匯入的吉他:為了播放音高正確,譜號寫成「低八度的高音譜號」(clef-octave-change −1),但 Guitar Pro 原本的
   畫面沒有譜號下的小 8(見 gpToMusicXML)。OSMD 把小 8 畫成譜號群組裡的第二個 path,拿掉它 */
function hideClefOctaveMarks(root){
  const svg = (root || $("score")).querySelector("svg");
  if (!svg) return;
  for (const g of svg.querySelectorAll(".vf-clef")) {
    const paths = g.querySelectorAll("path");
    for (let i = 1; i < paths.length; i++) paths[i].remove();
  }
}
/* 段落記號(rehearsal,例如 A、Verse、Intro)的方框改成圓角方形(使用者要求,2026-10:跟 App 原生按鈕一樣的圓角方形)。
   VexFlow 的 StaveSection 畫成 <rect fill="none" stroke-width="2">,後面接一個空 path 與粗體文字;圓角 = 框高 × 0.25 */
/* 和弦名稱(使用者 2026-10 截圖:播放軸上端的三角形壓到 B♭maj7、♭ 前後空很大):
   ① 每個和弦名稱的 SVG 節點加 class ss-chord,播放軸/小節色塊的上端照「最高的音符 + 留白」與「和弦名稱上緣 + CHORD_PAD_SP 格」取較高的,
      和弦名稱一定在色塊裡、不被播放軸壓到;段落記號(Chorus 方框)在和弦名稱上面,維持在色塊外(跟小節號一樣是標示)
   ② ♭ ♯:Times New Roman 沒有這兩個字,iPhone 會借別的字型,字寬比字母還寬,看起來像「B ♭ maj7」。
      量出實際字寬,超過 ACC_W 個字高就把升降記號和後面的字往左收(兩邊各收一半) */
const CHORD_PAD_SP = 0.5, CHORD_ACC_W = 0.42, REHEARSAL_LIFT = 0.8, REHEARSAL_GAP_SP = 0.2;
function tagChordSymbols(o){
  try {
    for (const row of o.GraphicSheet.MeasureList) for (const m of row || []) {
      if (!m) continue;
      for (const se of m.staffEntries || []) for (const c of se.graphicalChordContainers || []) {
        const node = c.GraphicalLabel && c.GraphicalLabel.SVGNode;
        if (!node || !node.classList) continue;
        node.classList.add("ss-chord");
        const t = node.tagName && node.tagName.toLowerCase() === "text" ? node : node.querySelector && node.querySelector("text");
        if (t) tightenChordAccidentals(t);
      }
    }
  } catch (e) {}
}
function tightenChordAccidentals(t){
  const str = t.textContent || "";
  if (!/[♭♯𝄫𝄪]/u.test(str) || t.querySelector("tspan")) return;
  const fs = parseFloat(t.getAttribute("font-size")) || 12, NS = "http://www.w3.org/2000/svg";
  const parts = str.split(/([♭♯𝄫𝄪])/u).filter(x => x !== "");
  t.textContent = "";
  const spans = parts.map(p => { const sp = document.createElementNS(NS, "tspan"); sp.textContent = p; t.appendChild(sp); return sp; });
  let shift = 0;   // 前一個升降記號留下、要從這個字開始往左收的量
  for (const sp of spans) {
    let dx = -shift; shift = 0;
    if (/[♭♯𝄫𝄪]/u.test(sp.textContent)) {
      let w = 0; try { w = sp.getComputedTextLength(); } catch (e) {}
      const extra = w - CHORD_ACC_W * fs * [...sp.textContent].length;
      if (extra > 0.5) { dx -= extra / 2; shift = extra / 2; }
    }
    if (Math.abs(dx) > 0.01) sp.setAttribute("dx", dx.toFixed(2));
  }
}
/* 兩個譜表中間的文字(使用者 2026-10:「rall. 應該在兩個譜表中間,不能偏一邊」):OSMD 把上譜表的「下方」記號貼著上譜表放、
   下譜表的「上方」記號貼著下譜表放。鋼琴譜慣例是兩譜表中間的文字/力度置中。畫完後:每個這樣的文字,在它左右範圍內找出兩個譜表之間
   真正空著的一段(避開音符、符桿、加線、圓滑線、其他文字),放得下就移到那段的正中間;同一個位置疊了好幾個記號時不動(照 OSMD 疊法) */
/* 鋼琴譜兩個譜表中間的力度記號與漸強漸弱放在同一條水平線上(使用者 2026-12:「兩個都改好」——專業排版檢查時發現
   〈The Entertainer〉第 8 小節的漸弱 + p 掉得比第 6 小節的漸強 + f 低很多)。Gould《Behind Bars》:鍵盤音樂兩手共用的力度記號
   放在兩個譜表正中間。OSMD 只把相距 2 格以內的力度記號對齊,各組的高度照各自底下的音符決定,所以一組高一組低。
   這裡把同一樂器上下兩譜表之間的力度字(f、p…)與髮夾(漸強/漸弱楔形)照位置串成一組(相距 DYN_ALIGN.chain 格以內),
   整組一起往兩譜表正中間移;中間碰到音符/符尾/圓滑線就停在最靠近中間又不碰的位置(留 DYN_ALIGN.pad 格),都不行照原位。 */
/* 上下兩個譜表算不算同一位鍵盤手(兩譜表中間的記號共用):同一個樂器,或樂器名稱拿掉左右手字樣後一樣
   (有的檔案把大譜表存成「piano (right)」「piano (left)」兩個樂器),或兩個都是鍵盤類樂器名稱 */
const KEYBOARD_NAME_RE = /piano|pf\b|pno|klavier|clavier|keyboard|organ|orgel|harpsichord|cembalo|celesta|harp|鋼琴|钢琴|ピアノ|風琴|豎琴/i;
function staffPairShared(up, dn){
  const a = up.ParentStaff.ParentInstrument, b = dn.ParentStaff.ParentInstrument;
  if (a === b) return true;
  const nm = i => String((i && (i.Name || i.NameLabel && i.NameLabel.text)) || "").toLowerCase();
  const base = s => s.replace(/[()\[\].:]/g, " ").replace(/\b(right|left|rh|lh|r h|l h|upper|lower|treble|bass|1|2|i|ii)\b|右手|左手|上|下/g, " ").replace(/\s+/g, " ").trim();
  const na = nm(a), nb = nm(b);
  if (!na || !nb) return false;
  if (base(na) && base(na) === base(nb)) return true;
  return KEYBOARD_NAME_RE.test(na) && KEYBOARD_NAME_RE.test(nb);
}
const DYN_ALIGN = { on: true, chain: 3, pad: 0.4, step: 1 };
function alignDynamicsBetweenStaves(o, root){
  if (!DYN_ALIGN.on) return 0;
  try {
    const svg = (root || $("score")).querySelector("svg");
    if (!svg || !o || !o.GraphicSheet) return 0;
    const tr = el => { const m = /translate\(\s*([-\d.]+)[ ,]+([-\d.]+)/.exec(el.getAttribute("transform") || ""); return m ? [parseFloat(m[1]), parseFloat(m[2])] : [0, 0]; };
    // 髮夾的兩條線:<g class="vf-line"><path d="M x y L x y"> 照起點座標找回來
    const linePaths = [...svg.querySelectorAll(".vf-line path")].map(p => { const m = /^\s*M\s*([-\d.e]+)[ ,]+([-\d.e]+)/.exec(p.getAttribute("d") || ""); return m ? { p, x: +m[1], y: +m[2], used: false } : null; }).filter(Boolean);
    const texts = [...svg.querySelectorAll("text")];
    const groups = new Map();   // 譜表間隙 → 這個間隙裡的力度記號
    let staffs = [];
    for (const page of o.GraphicSheet.MusicPages) for (const sys of page.MusicSystems) {
      const SL = sys.StaffLines;
      for (const sl of SL) staffs.push({ x: sl.PositionAndShape.AbsolutePosition.x * 10, y: sl.PositionAndShape.AbsolutePosition.y * 10, w: (sl.PositionAndShape.Size.width || 1e7) * 10, h: 40 });
      for (let i = 0; i < SL.length; i++) for (const ae of SL[i].AbstractExpressions || []) {
        const src = ae.SourceExpression; if (!src) continue;
        const below = ae.Placement === 1, above = ae.Placement === 0;
        const up = below && i + 1 < SL.length ? SL[i] : above && i > 0 ? SL[i - 1] : null;
        const dn = below && i + 1 < SL.length ? SL[i + 1] : above && i > 0 ? SL[i] : null;
        if (!up || !dn || !staffPairShared(up, dn)) continue;
        const key = up.PositionAndShape.AbsolutePosition.y + "|" + sys.Id + "|" + i;
        const gapTop = (up.PositionAndShape.AbsolutePosition.y + 4) * 10, gapBot = dn.PositionAndShape.AbsolutePosition.y * 10;
        let nodes = [], box = null, ref = null;
        if ("DynEnum" in src) {
          const L = ae.Label || ae.label;
          if (!L || !L.SVGNode || !L.SVGNode.getBBox) continue;
          const b = L.SVGNode.getBBox(), str = L.SVGNode.textContent;
          // OSMD 同一個字有時畫兩份(位置一樣),一起移
          nodes = [L.SVGNode, ...texts.filter(t => !L.SVGNode.contains(t) && t.textContent === str && (() => { const c = t.getBBox(); return Math.abs(c.x - b.x) < 0.5 && Math.abs(c.y - b.y) < 0.5; })()).map(t => t.parentNode && t.parentNode.classList && t.parentNode.classList.contains("vf-text") ? t.parentNode : t)];
          box = { x: b.x, y: b.y + b.height * 0.22, w: b.width, h: b.height * 0.73 };   // 扣掉字型上下留白
          ref = box.y + box.h / 2;
        } else if (ae.lines && ae.lines.length && "isWedge" in src) {
          const sp = SL[i].PositionAndShape.AbsolutePosition;
          for (const ln of ae.lines) {
            const sx = (sp.x + ln.Start.x) * 10, sy = (sp.y + ln.Start.y) * 10;
            const hit = linePaths.find(q => !q.used && Math.abs(q.x - sx) < 0.6 && Math.abs(q.y - sy) < 0.6);
            if (hit) { hit.used = true; nodes.push(hit.p); }
          }
          if (nodes.length !== ae.lines.length) continue;
          const bs = nodes.map(n => n.getBBox());
          const x0 = Math.min(...bs.map(b => b.x)), x1 = Math.max(...bs.map(b => b.x + b.width)), y0 = Math.min(...bs.map(b => b.y)), y1 = Math.max(...bs.map(b => b.y + b.height));
          box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }; ref = (y0 + y1) / 2;
        } else continue;
        if (nodes.some(n => tr(n)[1] !== 0)) continue;   // 已經被別的步驟移過
        if (!groups.has(key)) groups.set(key, { gapTop, gapBot, items: [] });
        groups.get(key).items.push({ nodes, box, ref });
      }
    }
    if (!groups.size) return 0;
    const own = new Set();
    for (const g of groups.values()) for (const it of g.items) for (const n of it.nodes) own.add(n);
    const obs = [];
    for (const el of svg.querySelectorAll("path, text, rect, line, polygon, polyline, ellipse, circle")) {
      if ([...own].some(n => n === el || n.contains(el))) continue;
      let b; try { b = el.getBBox(); } catch (e) { continue; }
      if (!b || (b.width < 0.01 && b.height < 0.01)) continue;
      if (b.height < 1.6 && b.width > 40) continue;   // 譜線(下面整片加)
      if (b.width < 2.2 && b.height > 30 && el.tagName.toLowerCase() === "rect") continue;   // 小節線
      const t = tr(el);
      if (el.tagName.toLowerCase() === "text") { const desc = /[gjpqyf,;]/.test(el.textContent); obs.push({ x: b.x + t[0], y: b.y + t[1] + b.height * 0.22, w: b.width, h: b.height * (desc ? 0.73 : 0.6), el: null }); continue; }
      obs.push({ x: b.x + t[0], y: b.y + t[1], w: b.width, h: b.height, el, dx: t[0], dy: t[1] });
    }
    for (const st of staffs) obs.push({ x: st.x, y: st.y, w: st.w, h: st.h, el: null });
    const clear = R => {
      for (const ob of obs) {
        if (ob.x > R.x + R.w || ob.x + ob.w < R.x || ob.y > R.y + R.h || ob.y + ob.h < R.y) continue;
        if (!ob.el) return false;
        const el = ob.el;
        if (el.tagName.toLowerCase() === "path" && el.getTotalLength && (ob.w > R.w * 1.5 || ob.h > R.h * 1.5)) {   // 圓滑線等大曲線:沿線取點
          const L = el.getTotalLength(), step = Math.max(0.5, L / 1500);
          for (let t = 0; t <= L; t += step) { const p = el.getPointAtLength(t), x = p.x + ob.dx, y = p.y + ob.dy; if (x > R.x && x < R.x + R.w && y > R.y && y < R.y + R.h) return false; }
          continue;
        }
        return false;
      }
      return true;
    };
    const pad = DYN_ALIGN.pad * 10;
    let moved = 0;
    for (const g of groups.values()) {
      const its = g.items.sort((a, b) => a.box.x - b.box.x);
      const chains = [];
      for (const it of its) {
        const c = chains[chains.length - 1];
        if (c && it.box.x - c.x1 <= DYN_ALIGN.chain * 10) { c.items.push(it); c.x1 = Math.max(c.x1, it.box.x + it.box.w); }
        else chains.push({ items: [it], x1: it.box.x + it.box.w });
      }
      const mid = (g.gapTop + g.gapBot) / 2;
      for (const c of chains) {
        // 每一個(力度字、髮夾)各自對到正中間:同一串裡的 f/p 跟髮夾在同一條水平線上(OSMD 原本把字放得比髮夾低/高)
        const d0 = c.items.map(it => mid - it.ref);
        if (d0.every(d => Math.abs(d) < 1)) continue;
        const ok = f => c.items.every((it, j) => clear({ x: it.box.x - pad, y: it.box.y + d0[j] * f - pad, w: it.box.w + 2 * pad, h: it.box.h + 2 * pad }));
        // 從正中間往原位找,第一個不碰的
        const n = Math.max(1, Math.ceil(Math.max(...d0.map(Math.abs)) / (DYN_ALIGN.step * 10)));
        let best = null;
        for (let k = 0; k < n; k++) { const f = 1 - k / n; if (ok(f)) { best = f; break; } }
        if (best == null) continue;
        c.items.forEach((it, j) => {
          const dy = d0[j] * best;
          if (Math.abs(dy) >= 0.3) for (const nd of it.nodes) nd.setAttribute("transform", `translate(0 ${dy.toFixed(2)})`);
          obs.push({ x: it.box.x, y: it.box.y + dy, w: it.box.w, h: it.box.h, el: null });
        });
        moved++;
      }
      // 沒有動的力度字也標起來,不讓 centerBetweenStaffLabels 單獨移開(會跟髮夾分家)
      for (const it of g.items) it.nodes.forEach(nd => nd.dataset && (nd.dataset.dynAlign = "1"));
    }
    return moved;
  } catch (e) { console.warn("alignDynamicsBetweenStaves", e); return 0; }
}
function centerBetweenStaffLabels(o, root){
  try {
    const svg = (root || $("score")).querySelector("svg");
    if (!svg || !o || !o.GraphicSheet) return;
    const items = [];
    for (const page of o.GraphicSheet.MusicPages) for (const sys of page.MusicSystems) {
      const SL = sys.StaffLines;
      for (let i = 0; i < SL.length; i++) for (const ae of SL[i].AbstractExpressions || []) {
        const L = ae.Label || ae.label;
        if (!L || !L.SVGNode || !L.SVGNode.getBBox) continue;
        if (L.SVGNode.dataset && L.SVGNode.dataset.dynAlign) continue;   // 力度記號由 alignDynamicsBetweenStaves 整組處理
        const below = ae.Placement === 1, above = ae.Placement === 0;
        const up = below && i + 1 < SL.length ? SL[i] : above && i > 0 ? SL[i - 1] : null;
        const dn = below && i + 1 < SL.length ? SL[i + 1] : above && i > 0 ? SL[i] : null;
        if (!up || !dn || !staffPairShared(up, dn)) continue;
        items.push({ node: L.SVGNode, gapTop: (up.PositionAndShape.AbsolutePosition.y + 4) * 10, gapBot: dn.PositionAndShape.AbsolutePosition.y * 10 });
      }
    }
    if (!items.length) return;
    const own = new Set(items.map(it => it.node));
    // 障礙物:SVG 裡所有畫出來的東西(不含這些文字、譜線、跨兩譜表的小節線/大括號)
    const obs = [];
    for (const el of svg.querySelectorAll("path, text, rect, line, polygon")) {
      if (el.closest && [...own].some(n => n.contains(el))) continue;
      let b; try { b = el.getBBox(); } catch (e) { continue; }
      if (!b || (b.width < 0.01 && b.height < 0.01)) continue;
      if (b.height < 1.5 && b.width > 60) continue;   // 譜線
      obs.push({ x: b.x, y: b.y, width: b.width, height: b.height, el });
    }
    // 同一位置疊了好幾個(x 範圍重疊、在同一個譜表間隙)就不動
    const boxes = items.map(it => ({ it, b: it.node.getBBox() }));
    const seen = new Set();
    for (const x of boxes) {
      if (seen.has(x.it.node)) continue;
      const dup = boxes.filter(y => y !== x && Math.abs(y.b.x - x.b.x) < 0.5 && Math.abs(y.b.y - x.b.y) < 0.5);   // OSMD 有時同一個記號畫兩次
      dup.forEach(y => seen.add(y.it.node));
      const crowd = boxes.some(y => y !== x && !dup.includes(y) && y.it.gapTop === x.it.gapTop && y.b.x < x.b.x + x.b.width && x.b.x < y.b.x + y.b.width);
      if (crowd) continue;
      const { gapTop, gapBot } = x.it, b = x.b, h = b.height;
      // 同一個字 OSMD 有時畫了第二份(不在記號清單裡):位置一樣的文字當成自己,跟著一起移
      const same = q => q.el.tagName.toLowerCase() === "text" && Math.abs(q.x - b.x) < 0.5 && Math.abs(q.y - b.y) < 0.5;
      const extraEls = obs.filter(same).map(q => q.el.parentNode && q.el.parentNode.classList && q.el.parentNode.classList.contains("vf-text") ? q.el.parentNode : q.el);
      let lo = gapTop, hi = gapBot;   // 找出包含文字目前位置的那段空白
      const mid0 = b.y + h / 2;
      for (const q of obs) {
        if (same(q)) continue;
        if (q.x > b.x + b.width + 4 || q.x + q.width < b.x - 4) continue;
        if (q.height > gapBot - gapTop + 30 && q.width < 3) continue;   // 跨兩譜表的小節線
        const qt = q.y, qb = q.y + q.height;
        if (qb <= gapTop || qt >= gapBot) continue;
        if (qb <= mid0) lo = Math.max(lo, qb); else if (qt >= mid0) hi = Math.min(hi, qt); else { lo = hi = mid0; break; }
      }
      const pad = 2;
      if (hi - lo < h + 2 * pad) continue;
      // 目標:兩個譜表正中間(看字的實際筆畫:有 l/d/大寫的字從 0.7 個字高算起,有 g/p/y 的往下 0.2),碰到音符就在空白範圍內往回收
      const tEl = x.it.node.tagName.toLowerCase() === "text" ? x.it.node : x.it.node.querySelector("text");
      let vis = mid0;
      if (tEl) {
        const base = parseFloat(tEl.getAttribute("y")), fs = parseFloat(tEl.getAttribute("font-size")) || h, str = tEl.textContent || "";
        if (isFinite(base)) vis = base - (/[A-Zbdfhklt0-9]/.test(str) ? 0.7 : 0.47) * fs / 2 + (/[gjpqy]/.test(str) ? 0.2 : 0) * fs / 2;
      }
      let dy = (gapTop + gapBot) / 2 - vis;
      dy = Math.max(lo + pad - b.y, Math.min(hi - pad - (b.y + h), dy));
      if (Math.abs(dy) < 0.5) continue;
      for (const n of new Set([x.it.node, ...dup.map(y => y.it.node), ...extraEls])) n.setAttribute("transform", `translate(0 ${dy.toFixed(2)})`);
    }
  } catch (e) { console.warn("centerBetweenStaffLabels", e); }
}
/* 文字後面的延長虛線(使用者 2026-10:「rall. - - - - - 這種感覺,但橫線不見了」):MusicXML 的 <words> 接 <dashes type="start"> 到
   <dashes type="stop">,OSMD 只畫漸強漸弱文字的虛線、速度文字(rall./rit./accel.)與一般文字的虛線都不畫。這裡照原檔的位置自己畫:
   從文字右邊畫到停止的位置(小節裡的時間換算成 x;停在小節結尾就畫到小節線前),跨行時每一行各畫一段 */
function parseWordDashes(xml){
  const out = [];
  let doc; try { doc = new DOMParser().parseFromString(xml, "application/xml"); } catch (e) { return out; }
  const part = doc.getElementsByTagName("part")[0];
  if (!part) return out;
  const measures = Array.from(part.getElementsByTagName("measure")), open = {};
  let div = 1;
  measures.forEach((m, mi) => {
    let t = 0, far = 0;
    const evs = [];
    for (const ch of Array.from(m.children)) {
      const tag = ch.tagName, dur = () => { const d = ch.getElementsByTagName("duration")[0]; return d ? parseFloat(d.textContent) || 0 : 0; };
      if (tag === "attributes") { const d = ch.getElementsByTagName("divisions")[0]; if (d) div = parseFloat(d.textContent) || div; }
      else if (tag === "backup") t -= dur();
      else if (tag === "forward") t += dur();
      else if (tag === "note") { if (!ch.getElementsByTagName("chord")[0] && !ch.getElementsByTagName("grace")[0]) t += dur(); }
      else if (tag === "direction") {
        const off = ch.getElementsByTagName("offset")[0], tt = t + (off ? parseFloat(off.textContent) || 0 : 0);
        for (const d of Array.from(ch.getElementsByTagName("dashes"))) {
          const num = d.getAttribute("number") || "1", type = d.getAttribute("type");
          const w = ch.getElementsByTagName("words")[0], st = ch.getElementsByTagName("staff")[0];
          evs.push({ type, num, t: tt, text: w ? w.textContent.trim() : "", staff: st ? parseInt(st.textContent, 10) || 1 : 1 });
        }
      }
      if (t > far) far = t;
    }
    for (const e of evs) {
      const pos = far > 0 ? Math.max(0, Math.min(1, e.t / far)) : 0;
      if (e.type === "start") open[e.num] = { text: e.text, staff: e.staff, mi, pos };
      else if (e.type === "stop" && open[e.num]) { const a = open[e.num]; delete open[e.num]; if (a.text) out.push({ ...a, stopMi: mi, stopPos: pos }); }
    }
  });
  return out;
}
function drawWordDashes(o, root, xml){
  try {
    const svg = (root || $("score")).querySelector("svg");
    if (!svg || !o || !o.GraphicSheet || !xml || !/<dashes/.test(xml)) return;
    const ML = o.GraphicSheet.MeasureList, NS = "http://www.w3.org/2000/svg";
    // 小節裡的時間位置 → SVG 的 x(照這一小節各音的位置內插;小節結尾 = 小節線)
    const xAt = (gm, pos) => {
      const ps = gm.PositionAndShape, x0 = ps.AbsolutePosition.x * 10, x1 = (ps.AbsolutePosition.x + ps.Size.width) * 10;
      const pts = [];
      for (const se of gm.staffEntries || []) pts.push([se.relInMeasureTimestamp.RealValue / Math.max(1e-6, gm.parentSourceMeasure.Duration.RealValue), se.PositionAndShape.AbsolutePosition.x * 10]);
      pts.sort((a, b) => a[0] - b[0]);
      if (pos >= 0.999) return x1 - 6;
      let pA = [0, pts.length ? pts[0][1] : x0], pB = [1, x1];
      for (const p of pts) { if (p[0] <= pos + 1e-6) pA = p; else { pB = p; break; } }
      return pA[1] + (pB[1] - pA[1]) * ((pos - pA[0]) / Math.max(1e-6, pB[0] - pA[0]));
    };
    for (const d of parseWordDashes(xml)) {
      const row0 = ML[d.mi], row1 = ML[d.stopMi];
      if (!row0 || !row1) continue;
      const si = Math.max(0, d.staff - 1), gm0 = row0[si] || row0[0];
      // 找文字:這一小節所在那行的記號裡,文字一樣、離開始位置最近的
      let label = null, best = Infinity;
      const sl0 = gm0.ParentStaffLine, sys = sl0 && sl0.ParentMusicSystem;
      if (!sys) continue;
      const startX = xAt(gm0, d.pos);
      for (const sl of sys.StaffLines) for (const ae of sl.AbstractExpressions || []) {
        const L = ae.Label || ae.label;
        if (!L || !L.SVGNode || !L.Label || L.Label.text.trim() !== d.text) continue;
        const bb = L.SVGNode.getBBox(), dist = Math.abs(bb.x - startX);
        if (dist < best) { best = dist; label = L.SVGNode; }
      }
      if (!label) continue;
      const bb = label.getBBox(), tr = /translate\(0 (-?[\d.]+)\)/.exec(label.getAttribute("transform") || ""), ty = tr ? parseFloat(tr[1]) : 0;
      const yRel = bb.y + ty + bb.height * 0.62 - sl0.PositionAndShape.AbsolutePosition.y * 10;   // 文字 x 高度的中間
      // 一行一段
      let segStart = bb.x + bb.width + 8, curSL = sl0;
      const flush = (x2, sl) => {
        if (x2 - segStart < 12) return;
        const y = sl.PositionAndShape.AbsolutePosition.y * 10 + yRel;
        const pth = document.createElementNS(NS, "path");
        pth.setAttribute("d", `M${segStart.toFixed(1)} ${y.toFixed(1)}L${x2.toFixed(1)} ${y.toFixed(1)}`);
        pth.setAttribute("stroke", "#000000"); pth.setAttribute("stroke-width", "1.3"); pth.setAttribute("stroke-dasharray", "6 6"); pth.setAttribute("fill", "none");
        pth.classList.add("ss-dashes");
        svg.appendChild(pth);
      };
      for (let mi = d.mi; mi <= d.stopMi; mi++) {
        const gm = ML[mi] && (ML[mi][si] || ML[mi][0]);
        if (!gm) continue;
        const sl = gm.ParentStaffLine;
        if (sl !== curSL) {   // 換行:上一行畫到最後一小節結尾,新的一行從第一個音前面開始
          const prev = ML[mi - 1] && (ML[mi - 1][si] || ML[mi - 1][0]);
          if (prev) flush(xAt(prev, 1), curSL);
          curSL = sl;
          const fx = (gm.staffEntries && gm.staffEntries[0]) ? gm.staffEntries[0].PositionAndShape.AbsolutePosition.x * 10 : gm.PositionAndShape.AbsolutePosition.x * 10;
          segStart = fx - 4;
        }
        if (mi === d.stopMi) flush(xAt(gm, d.stopPos), curSL);
      }
    }
  } catch (e) { console.warn("drawWordDashes", e); }
}
/* 小節數字不跟任何符號重疊(使用者反映 2026-10:「有的地方跟圓滑線重疊了」;〈甲乙丙丁〉第 11、31 小節的數字壓在跨小節線的延音線上):
   畫完後每個小節數字(OSMD MusicSystem.MeasureNumberLabels)跟 SVG 裡其他畫出來的東西比(譜線、小節線不算;大的路徑〔圓滑線、延音線〕
   沿著線取點比,不是比外框)。真的重疊時(使用者選的做法,2026-10:位置盡量一致)先左右挪 1 格以內、高度不變(MNUM_SHIFTS),
   挪不開才往上移到那些東西上面 MNUM_GAP(OSMD 單位,10 = 一格),再檢查一次(最多 8 次)。
   畫面與翻頁式都用;檢查工具 tools/audiotest/measure_number_check.mjs */
const MNUM_GAP = 2;
const MNUM_SHIFTS = [-2, 2, -4, 4, -6, 6, -8, 8, -10, 10];   // 左右挪的候選(OSMD 單位,10 = 一格),最多 1 格
function avoidMeasureNumberOverlap(o, root){
  try {
    const svg = (root || $("score")).querySelector("svg");
    if (!svg || !o || !o.GraphicSheet) return 0;
    const labels = [];
    for (const page of o.GraphicSheet.MusicPages) for (const sys of page.MusicSystems) for (const l of sys.MeasureNumberLabels || []) if (l.SVGNode && l.SVGNode.getBBox) labels.push(l.SVGNode);
    if (!labels.length) return 0;
    const inLabel = el => labels.some(n => n === el || n.contains(el));   // SVGNode 是包著 <text> 的 <g>
    const dyOf = el => { const m = /translate\(\s*[-\d.]+[ ,]+([-\d.]+)/.exec(el.getAttribute("transform") || ""); return m ? parseFloat(m[1]) : 0; };
    const obs = [];
    for (const el of svg.querySelectorAll("path, text, rect, line, polygon, polyline, ellipse, circle")) {
      if (inLabel(el)) continue;
      let b; try { b = el.getBBox(); } catch (e) { continue; }
      if (!b || (b.width < 0.01 && b.height < 0.01)) continue;
      if (b.height < 1.6 && b.width > 40) continue;    // 譜線
      if (b.width < 2.2 && b.height > 30 && el.tagName.toLowerCase() === "rect") continue;    // 小節線(OSMD 畫成 rect;符桿也細長但是 path,不能排除)
      const dy = dyOf(el);
      obs.push({ x: b.x, y: b.y + dy, w: b.width, h: b.height, el, dy });
    }
    const hitY = (el, ob, R) => {   // 碰到的話回傳碰到的部分最上面的 y,沒碰到回傳 null
      const big = el.tagName.toLowerCase() === "path" && (ob.w > R.width * 1.5 || ob.h > R.height * 1.5) && el.getTotalLength;
      if (!big) return ob.y;
      let top = null;
      const L = el.getTotalLength(), step = Math.max(0.5, L / 1500);
      for (let t = 0; t <= L; t += step) {
        const p = el.getPointAtLength(t), y = p.y + ob.dy;
        if (p.x > R.x && p.x < R.x + R.width && y > R.y && y < R.y + R.height) top = top == null ? y : Math.min(top, y);
      }
      return top;
    };
    // 跟障礙物真的重疊才算(pad 0;以前留 0.5 邊,只是貼很近的 0.2~0.4 格也被移,使用者 2026-10:「位置會不一致」)
    const collide = (b, dx, dy, pad = 0) => {
      const R = { x: b.x + dx - pad, y: b.y + dy - pad, width: b.width + 2 * pad, height: b.height + 2 * pad };
      let top = null;
      for (const ob of obs) {
        if (ob.x > R.x + R.width || ob.x + ob.w < R.x || ob.y > R.y + R.height || ob.y + ob.h < R.y) continue;
        const y = hitY(ob.el, ob, R);
        if (y != null) top = top == null ? y : Math.min(top, y);
      }
      return top;
    };
    let moved = 0;
    for (const node of labels) {
      const b = node.getBBox();
      if (collide(b, 0, 0) == null) { node.removeAttribute("transform"); continue; }
      moved++;
      // ① 先左右挪(1 格以內,高度不變),小的先試
      let dx = null;
      for (const d of MNUM_SHIFTS) if (collide(b, d, 0, MNUM_GAP / 2) == null) { dx = d; break; }   // 挪過去的位置要留一點空隙,不要剛好貼著
      if (dx != null) { node.setAttribute("transform", `translate(${dx} 0)`); continue; }
      // ② 挪不開才往上移到擋住的東西上面
      let lift = 0;
      for (let it = 0; it < 8; it++) {
        const top = collide(b, 0, -lift);
        if (top == null) break;
        lift += (b.y - lift + b.height) - top + MNUM_GAP;
      }
      node.setAttribute("transform", `translate(0 ${(-lift).toFixed(2)})`);   // getBBox 不含自己的 transform,所以位移自己算
    }
    return moved;
  } catch (e) { console.warn("measure numbers", e); return 0; }
}
/* 表情文字、力度記號不壓到音符/線條(2026-10,使用者要求「繼續檢查,確保沒有任何寫法上的錯誤」;tools/audiotest/engrave_check.mjs 找到的:
   Gretchaninov〈A Boring Story〉第 10 小節「poco rall.」壓到圓滑線、舒伯特〈An die Musik〉第 21 小節「fp」壓到下面譜表的符桿)。
   每個 StaffLine.AbstractExpressions 的文字(centerBetweenStaffLabels 之後、drawWordDashes 之前),真的碰到別的東西(符頭、符桿、
   符尾線、圓滑線、延音線、其他文字…;大的路徑沿線取點)時,往離開自己譜表的方向移(在譜表上方就往上、下方就往下),
   移到剛好不碰 + EXPR_GAP;所有譜表的五線範圍也算障礙(不會移進別的譜表);最多 EXPR_MAX 單位(10 = 一格),
   上下移不開就原高度左右挪 1 格以內(MNUM_SHIFTS),都不行就照原位。
   力度記號只上下移(要跟音符對齊),OSMD 同一個字畫兩份的一起移 */
const EXPR_GAP = 2, EXPR_MAX = 40;
function avoidExpressionOverlap(o, root){
  try {
    const svg = (root || $("score")).querySelector("svg");
    if (!svg || !o || !o.GraphicSheet) return 0;
    const items = [], staffs = [];
    for (const page of o.GraphicSheet.MusicPages) for (const sys of page.MusicSystems) for (const sl of sys.StaffLines) {
      const top = sl.PositionAndShape.AbsolutePosition.y * 10, x0 = sl.PositionAndShape.AbsolutePosition.x * 10;
      staffs.push({ x: x0, y: top, w: (sl.PositionAndShape.Size.width || 1e7) * 10, h: 40 });
      for (const ae of sl.AbstractExpressions || []) {
        const L = ae.Label || ae.label;
        if (L && L.SVGNode && L.SVGNode.getBBox) items.push({ node: L.SVGNode, top, bot: top + 40 });
      }
    }
    if (!items.length) return 0;
    const tr = el => { const m = /translate\(\s*([-\d.]+)[ ,]+([-\d.]+)/.exec(el.getAttribute("transform") || ""); return m ? [parseFloat(m[1]), parseFloat(m[2])] : [0, 0]; };
    // 標籤的 SVGNode 是包著 <text> 的 <g>;OSMD 同一個字常畫兩份(兩個 <g>,位置一樣),一起移、只移最外層(裡面的 <text> 不能再移一次)
    const tops = [...svg.querySelectorAll("text")].map(t => { let n = t; while (n.parentNode && n.parentNode !== svg && n.parentNode.tagName.toLowerCase() === "g" && !n.parentNode.classList.contains("staffline") && n.parentNode.childElementCount === 1) n = n.parentNode; return n; });
    const seen = new Set();
    for (const it of items) {
      if (seen.has(it.node)) { it.skip = true; continue; }
      const b = it.node.getBBox(), t0 = tr(it.node), s = it.node.textContent;
      it.group = [...new Set(tops.filter(n => n === it.node || (n.textContent === s && !n.contains(it.node) && !it.node.contains(n) && (() => { const c = n.getBBox(), u = tr(n); return Math.abs(c.x + u[0] - b.x - t0[0]) < 0.5 && Math.abs(c.y + u[1] - b.y - t0[1]) < 0.5; })())))];
      if (!it.group.includes(it.node)) it.group.push(it.node);
      for (const n of it.group) seen.add(n);
    }
    const own = new Set(items.flatMap(it => it.group || []));
    const obs = [];
    for (const el of svg.querySelectorAll("path, text, rect, line, polygon, polyline, ellipse, circle")) {
      if ([...own].some(n => n === el || n.contains(el))) continue;
      let b; try { b = el.getBBox(); } catch (e) { continue; }
      if (!b || (b.width < 0.01 && b.height < 0.01)) continue;
      if (b.height < 1.6 && b.width > 40) continue;    // 譜線(下面另外整片加)
      if (b.width < 2.2 && b.height > 30 && el.tagName.toLowerCase() === "rect") continue;    // 小節線(OSMD 畫成 rect;符桿也細長但是 path,不能排除)
      const t = tr(el);
      // 文字(和弦名稱、其他標籤)的外框也扣掉字型上下留白,跟移動的文字同一套(不然文字跟文字之間會多空一截)
      if (el.tagName.toLowerCase() === "text") { const desc = /[gjpqyf,;]/.test(el.textContent); obs.push({ x: b.x + t[0], y: b.y + t[1] + b.height * 0.22, w: b.width, h: b.height * (desc ? 0.73 : 0.6), el, txt: true, dx: t[0], dy: t[1] }); continue; }
      obs.push({ x: b.x + t[0], y: b.y + t[1], w: b.width, h: b.height, el, dx: t[0], dy: t[1] });
    }
    for (const st of staffs) obs.push({ x: st.x, y: st.y, w: st.w, h: st.h, el: null, dx: 0, dy: 0 });
    const hit = (ob, R) => {   // 碰到的部分的 [最上, 最下] y,沒碰到 null
      if (!ob.el || ob.txt) return [ob.y, ob.y + ob.h];
      const el = ob.el, big = el.tagName.toLowerCase() === "path" && (ob.w > R.width * 1.5 || ob.h > R.height * 1.5) && el.getTotalLength;
      if (!big) return [ob.y, ob.y + ob.h];
      let lo = null, hi = null;
      const L = el.getTotalLength(), step = Math.max(0.5, L / 1500);
      for (let t = 0; t <= L; t += step) {
        const p = el.getPointAtLength(t), x = p.x + ob.dx, y = p.y + ob.dy;
        if (x > R.x && x < R.x + R.width && y > R.y && y < R.y + R.height) { lo = lo == null ? y : Math.min(lo, y); hi = hi == null ? y : Math.max(hi, y); }
      }
      return lo == null ? null : [lo, hi];
    };
    const collide = (R, skip) => {
      let lo = null, hi = null;
      for (const ob of obs) {
        if (skip && ob.el && skip.has(ob.el)) continue;
        if (ob.x > R.x + R.width || ob.x + ob.w < R.x || ob.y > R.y + R.height || ob.y + ob.h < R.y) continue;
        const h = hit(ob, R);
        if (h) { lo = lo == null ? h[0] : Math.min(lo, h[0]); hi = hi == null ? h[1] : Math.max(hi, h[1]); }
      }
      return lo == null ? null : [lo, hi];
    };
    let moved = 0;
    for (const it of items) {
      if (it.skip) continue;
      const b0 = it.node.getBBox(), t0 = tr(it.node);
      // 文字外框含字型上下留白:上緣內縮 22%、下緣 18%,接近筆畫
      const desc = /[gjpqyf,;]/.test(it.node.textContent);   // 有下伸筆畫(力度記號的斜體 f、p 也往下伸)時下緣不縮
      const R0 = { x: b0.x + t0[0] + 0.3, y: b0.y + t0[1] + b0.height * 0.22, width: b0.width - 0.6, height: b0.height * (desc ? 0.73 : 0.6) };
      if (!(R0.width > 0)) continue;
      const cy = R0.y + R0.height / 2;
      const dir = cy < it.top ? -1 : cy > it.bot ? 1 : 0;
      if (!dir || !collide(R0)) continue;
      // 文字往右碰到同一排、在它後面的另一個記號(「sempre」接「p」):先試著整段往左挪到剛好在它前面(印刷慣例 sempre p),最多 EXPR_MAX
      {
        const nxt = obs.filter(ob => ob.txt && ob.el && ob.x > R0.x + 1 && ob.x < R0.x + R0.width && ob.y < R0.y + R0.height && ob.y + ob.h > R0.y);
        if (nxt.length) {
          const sx = Math.min(...nxt.map(ob => ob.x)) - EXPR_GAP - (R0.x + R0.width);
          if (sx < 0 && -sx <= EXPR_MAX && !collide({ x: R0.x + sx - EXPR_GAP / 2, y: R0.y, width: R0.width + EXPR_GAP / 2, height: R0.height })) {
            for (const n of it.group) { const t = tr(n); n.setAttribute("transform", `translate(${(t[0] + sx).toFixed(2)} ${t[1].toFixed(2)})`); }
            for (const n of it.group) { const b = n.getBBox(), t = tr(n); obs.push({ x: b.x + t[0], y: b.y + t[1], w: b.width, h: b.height, el: n, dx: t[0], dy: t[1] }); }
            moved++; continue;
          }
        }
      }
      let d = 0, ok = false;
      for (let k = 0; k < 10 && Math.abs(d) <= EXPR_MAX; k++) {
        const R = { x: R0.x, y: R0.y + d, width: R0.width, height: R0.height };
        const c = collide(R);
        if (!c) { ok = true; break; }
        d = dir < 0 ? d - ((R.y + R.height) - c[0] + EXPR_GAP) : d + (c[1] - R.y + EXPR_GAP);
      }
      let dx = 0;
      if (!ok || Math.abs(d) > EXPR_MAX) {   // 上下移不開(兩個譜表中間空間不夠):原高度左右挪 1 格以內(力度記號稍微偏左也還對得到音符)
        d = 0;
        for (const x of MNUM_SHIFTS) if (!collide({ x: R0.x + x - EXPR_GAP / 2, y: R0.y - EXPR_GAP / 2, width: R0.width + EXPR_GAP, height: R0.height + EXPR_GAP })) { dx = x; ok = true; break; }
        if (!ok) continue;
      }
      for (const n of it.group) { const t = tr(n); n.setAttribute("transform", `translate(${(t[0] + dx).toFixed(2)} ${(t[1] + d).toFixed(2)})`); }
      // 新位置也是之後其他文字的障礙
      for (const n of it.group) { const b = n.getBBox(), t = tr(n); obs.push({ x: b.x + t[0], y: b.y + t[1], w: b.width, h: b.height, el: n, dx: t[0], dy: t[1] }); }
      moved++;
    }
    // 移完以後兩個文字疊在同一排(各自往外移、剛好移到一起):左邊那個往左挪到剛好在右邊那個前面,不行就右邊那個往右
    {
      const live = items.filter(it => !it.skip);
      const boxOf = it => { const b = it.node.getBBox(), t = tr(it.node), desc = /[gjpqyf,;]/.test(it.node.textContent);
        return { x: b.x + t[0] + 0.3, y: b.y + t[1] + b.height * 0.22, width: b.width - 0.6, height: b.height * (desc ? 0.73 : 0.6) }; };
      const shift = (it, dx) => { for (const n of it.group) { const t = tr(n); n.setAttribute("transform", `translate(${(t[0] + dx).toFixed(2)} ${t[1].toFixed(2)})`); }
        for (const n of it.group) { const b = n.getBBox(), t = tr(n); obs.push({ x: b.x + t[0], y: b.y + t[1], w: b.width, h: b.height, el: n, dx: t[0], dy: t[1] }); } };
      for (let i = 0; i < live.length; i++) for (let j = 0; j < live.length; j++) {
        if (i === j) continue;
        const A = boxOf(live[i]), B = boxOf(live[j]);
        if (!(A.x < B.x && A.x + A.width > B.x && A.y < B.y + B.height && A.y + A.height > B.y)) continue;   // A 在左、右端壓到 B
        const need = A.x + A.width + EXPR_GAP - B.x;
        if (need > EXPR_MAX) continue;
        const skA = new Set(live[i].group), skB = new Set(live[j].group);
        if (!collide({ x: A.x - need - EXPR_GAP / 2, y: A.y, width: A.width, height: A.height }, skA)) { shift(live[i], -need); moved++; }
        else if (!collide({ x: B.x + need, y: B.y, width: B.width + EXPR_GAP / 2, height: B.height }, skB)) { shift(live[j], need); moved++; }
      }
    }
    moved += compactStackedExpressions(items, collide, tr, svg);
    return moved;
  } catch (e) { console.warn("expressions", e); return 0; }
}
/* 譜表上方的文字疊太多層時往下收(使用者反映 2026-10:〈甲乙丙丁〉第 51、52 小節「(Long hold)」越過小節線,
   下一小節的「a tempo」被 OSMD 推到它上面一層,上方疊了 Outro / a tempo / (Long hold) / 和弦名稱「太多排了」)。
   ① 下面那個文字往左挪(最多自己寬度的一半 − 0.2 格,右端仍在原本中心之後 = 還蓋著自己的音),挪到跟上面那個左右不再重疊
   ② 上面那個往下移回下面那一排的高度(最多移到跟下面那個同一條底線,碰到任何東西就停在不碰的位置)。
   只動 OSMD 疊起來的那一對;挪不開(碰到東西)就照原位 */
function compactStackedExpressions(items, collide, tr, svg){
  const rect = it => {
    const n = it.node, b = n.getBBox(), t = tr(n), desc = /[gjpqyf,;]/.test(n.textContent);
    return { x: b.x + t[0] + 0.3, y: b.y + t[1] + b.height * 0.22, width: b.width - 0.6, height: b.height * (desc ? 0.73 : 0.6) };
  };
  const live = items.filter(it => !it.skip && it.group);
  const others = (self, R) => live.some(o => o !== self && o.top === self.top && (() => { const Q = rect(o); return Q.x < R.x + R.width && Q.x + Q.width > R.x && Q.y < R.y + R.height && Q.y + Q.height > R.y; })());
  const free = (it, R) => !collide(R, new Set(it.group)) && !others(it, R);   // 自己之前移動時也被加進障礙,要排除
  const shift = (it, dx, dy) => { for (const n of it.group) { const t = tr(n); n.setAttribute("transform", `translate(${(t[0] + dx).toFixed(2)} ${(t[1] + dy).toFixed(2)})`); } };
  const grow = (R, g) => ({ x: R.x - g, y: R.y - g, width: R.width + 2 * g, height: R.height + 2 * g });
  let moved = 0;
  for (const up of live) {
    const U = rect(up);
    if (!(U.y + U.height < up.top)) continue;   // 只處理譜表上方的
    // 正下方(左右重疊、上緣在 U 下面)最近的另一個文字
    let low = null, LR = null;
    for (const o of live) {
      if (o === up || o.top !== up.top) continue;
      const Q = rect(o);
      if (Q.y < U.y + U.height - 1 || Q.x >= U.x + U.width || Q.x + Q.width <= U.x) continue;
      if (!low || Q.y < LR.y) { low = o; LR = Q; }
    }
    if (!low) continue;
    const need = LR.x + LR.width - U.x + COMPACT_GAP_X;       // 下面那個往左挪多少才跟上面那個左右分開(中間留 1 格)
    if (need <= COMPACT_GAP_X - EXPR_GAP || need > LR.width / 2 - EXPR_GAP) continue;
    const dy = (LR.y + LR.height) - (U.y + U.height);         // 上面那個往下移回同一條底線
    const L2 = { x: LR.x - need, y: LR.y, width: LR.width, height: LR.height };
    if (!free(low, grow(L2, EXPR_GAP / 2))) continue;
    shift(low, -need, 0);
    // 往下移:從同一條底線開始往上找第一個不碰的位置(整段都碰就不動)
    let d = null;
    for (let k = dy; k > 0.5; k -= 1) { if (free(up, grow({ x: U.x, y: U.y + k, width: U.width, height: U.height }, EXPR_GAP))) { d = k; break; } }
    if (d == null) { shift(low, need, 0); continue; }        // 收不下來就兩個都放回原位
    shift(up, 0, d);
    moved += 2;
  }
  // 段落記號(roundRehearsalBoxes 已往上挪過)跟著往下收:底下的文字收下來以後,方框跟正下方最高的東西保持 REHEARSAL_GAP(以前固定在
  // 疊三層時的高度,中間空一大截)。只往下、不往上
  if (moved && svg) for (const r of svg.querySelectorAll("rect.ss-reh")) {
    const grp = []; let n = r;
    while (n && (grp.push(n), !(n.tagName.toLowerCase() === "text"))) n = n.nextElementSibling;
    const box = grp.reduce((a, el) => { const b = el.getBBox(), t = tr(el); if (!(b.width > 0 && b.height > 0)) return a; const q = { x: b.x + t[0], y: b.y + t[1], x2: b.x + t[0] + b.width, y2: b.y + t[1] + b.height }; return a ? { x: Math.min(a.x, q.x), y: Math.min(a.y, q.y), x2: Math.max(a.x2, q.x2), y2: Math.max(a.y2, q.y2) } : q; }, null);
    if (!box) continue;
    const skip = new Set(grp), R = k => ({ x: box.x, y: box.y + k, width: box.x2 - box.x, height: box.y2 - box.y + REHEARSAL_GAP });
    const busy = Q => collide(Q, skip) || live.some(o => { const P = rect(o); return P.x < Q.x + Q.width && P.x + P.width > Q.x && P.y < Q.y + Q.height && P.y + P.height > Q.y; });   // 上面收過的文字用目前位置
    if (busy(R(0))) continue;
    let d = 0;
    while (d < 200 && !busy(R(d + 1))) d += 1;
    if (d >= 200 || d < 2) continue;
    for (const el of grp) { const t = tr(el); el.setAttribute("transform", `translate(${t[0].toFixed(2)} ${(t[1] + d).toFixed(2)})`); }
  }
  return moved;
}
const COMPACT_GAP_X = 10;   // 收成同一排時,兩個文字左右至少隔 1 格
const REHEARSAL_GAP = 13;   // 段落記號方框下緣離底下的東西(= OSMD 原本離和弦名稱半格 + REHEARSAL_LIFT 0.8 格)
function roundRehearsalBoxes(root){
  const svg = (root || $("score")).querySelector("svg");
  if (!svg) return;
  for (const r of svg.querySelectorAll('rect[fill="none"][stroke-width="2"]')) {
    let n = r.nextElementSibling;
    while (n && n.tagName.toLowerCase() === "path" && !n.getAttribute("d")) n = n.nextElementSibling;
    if (!n || n.tagName.toLowerCase() !== "text" || n.getAttribute("font-weight") !== "bold") continue;
    const rad = (parseFloat(r.getAttribute("height")) || 0) * 0.25;
    r.setAttribute("rx", rad.toFixed(2)); r.setAttribute("ry", rad.toFixed(2));
    // 往上挪 REHEARSAL_LIFT 格(OSMD 固定只離和弦名稱半格,播放軸/小節色塊要包住和弦名稱就會碰到方框;2026-10 使用者截圖)
    if (!r.classList.contains("ss-reh")) {
      r.classList.add("ss-reh");
      for (let el = r; el && el !== n.nextElementSibling; el = el.nextElementSibling) el.setAttribute("transform", `translate(0 ${-REHEARSAL_LIFT * 10})`);
    }
  }
}
// 符頭換成 Bravura 的輪廓(使用者 2026-12:「常常覺得音符形狀太圓,不夠橢圓」→ 選 A)。
// OSMD 2.0 只內建舊版 VexFlow 字型(Gonville 系,符頭高 1.05 格、長短軸比 1.37);設 DefaultVexFlowNoteFont="bravura" 沒有作用。
// Bravura(Steinberg / Dorico 預設,SMuFL 標準字型,SIL OFL 1.1)符頭高剛好 1 格、長短軸比 1.46。
// 畫完後找出舊字型的實心/二分/全音符符頭路徑(比對輪廓的每個端點,倚音等縮小的也認得),照同一個位置與縮放換成 Bravura:
// 寬度對齊舊字型(符桿接在原本的位置,差 ≤ 2%),高度照 Bravura 真實比例(1 格)
const BRAVURA_HEADS = {
  on: true,
  sp: 373 / 1.047,   // 舊字型 1 格 = 幾個輪廓單位(實心符頭高 373 單位 = 1.047 格)
  glyphs: [
    { old: "m 262 186 b 273 186 266 186 272 186 b 274 186 273 186 274 186 b 285 186 274 186 280 186 b 428 48 375 181 428 122 b 386 -68 428 12 416 -29 b 155 -187 329 -145 236 -187 b 12 -111 92 -187 38 -162 b 0 -51 4 -91 0 -72 b 262 186 0 58 122 179",
      bra: "m 140 -180 b 425 60 268 -180 425 -62 b 285 180 425 134 367 180 b 0 -60 127 180 0 63 b 140 -180 0 -135 62 -180 z", h: 360 },
    { old: "m 262 186 b 273 186 266 186 272 186 b 274 186 273 186 274 186 b 285 186 274 186 280 186 b 428 48 375 181 428 122 b 386 -68 428 12 416 -29 b 155 -187 329 -145 236 -187 b 12 -111 92 -187 38 -162 b 0 -51 4 -91 0 -72 b 262 186 0 58 122 179 m 366 131 b 352 134 362 133 357 134 b 219 81 321 134 269 115 b 47 -111 126 23 50 -62 b 47 -112 47 -111 47 -112 b 77 -136 47 -129 58 -136 b 264 -45 118 -136 194 -101 b 382 109 336 12 382 76 b 366 131 382 120 377 129",
      bra: "m 140 -180 b 425 60 377 -180 425 13 b 282 180 425 134 366 180 b 0 -60 68 180 0 14 b 140 -180 0 -137 60 -180 z m 108 -125 b 50 -92 78 -125 60 -109 b 42 -63 46 -84 42 -73 b 318 121 42 7 251 121 b 372 91 346 121 361 108 b 380 63 376 82 380 73 b 108 -125 380 1 177 -125 z", h: 360 },
    { old: "m 274 184 b 307 186 285 186 296 186 b 616 22 465 186 597 116 b 619 -1 617 13 619 5 b 308 -187 619 -104 483 -187 b 0 -1 133 -187 0 -102 b 5 36 0 11 1 23 b 274 184 29 115 141 176 m 289 161 b 272 162 284 162 277 162 b 171 41 209 162 171 108 b 205 -73 171 5 182 -34 b 345 -163 243 -133 298 -163 b 436 -98 385 -163 420 -142 b 446 -43 443 -80 446 -62 b 289 161 446 47 377 147",
      bra: "m 311 180 b 0 3 120 180 0 101 b 297 -180 0 -94 82 -180 b 608 3 533 -180 608 -98 b 311 180 608 105 445 180 z m 160 91 b 274 148 176 141 229 148 b 452 -45 373 148 452 42 b 386 -141 452 -89 433 -130 b 341 -147 372 -145 356 -147 b 206 -72 289 -147 236 -112 b 156 56 177 -39 156 10 b 160 91 156 68 157 79 z", h: 360 },
  ],
};
let _bravuraPrep = null;
function bravuraPrep(){
  if (_bravuraPrep) return _bravuraPrep;
  const parse = o => {   // VexFlow 輪廓:m x y / b x y x1 y1 x2 y2(終點在前)/ z
    const t = o.trim().split(/\s+/), cmds = [];
    for (let i = 0; i < t.length;) {
      const c = t[i++];
      if (c === "m") { cmds.push({ c, p: [+t[i], +t[i + 1]] }); i += 2; }
      else if (c === "b") { cmds.push({ c, p: [+t[i], +t[i + 1]], c1: [+t[i + 2], +t[i + 3]], c2: [+t[i + 4], +t[i + 5]] }); i += 6; }
      else if (c === "z") cmds.push({ c });
    }
    return cmds;
  };
  const ext = cmds => { const xs = [], ys = []; for (const k of cmds) for (const q of [k.p, k.c1, k.c2]) if (q) { xs.push(q[0]); ys.push(q[1]); } return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }; };
  _bravuraPrep = BRAVURA_HEADS.glyphs.map(g => {
    const old = parse(g.old), bra = parse(g.bra), eo = ext(old), eb = ext(bra);
    const kx = (eo.x1 - eo.x0) / (eb.x1 - eb.x0), ky = BRAVURA_HEADS.sp / g.h;
    const oyc = (eo.y0 + eo.y1) / 2, byc = (eb.y0 + eb.y1) / 2;
    const map = q => [eo.x0 + (q[0] - eb.x0) * kx, oyc + (q[1] - byc) * ky];
    return {
      pts: old.filter(k => k.p).map(k => k.p),
      subs: old.filter(k => k.c === "m").length,
      bra: bra.map(k => ({ c: k.c, p: k.p && map(k.p), c1: k.c1 && map(k.c1), c2: k.c2 && map(k.c2) })),
    };
  });
  return _bravuraPrep;
}
function bravuraNoteheads(root){
  if (!BRAVURA_HEADS.on) return 0;
  const svg = (root || $("score")).querySelector("svg");
  if (!svg) return 0;
  const G = bravuraPrep();
  let n = 0;
  for (const path of svg.querySelectorAll(".vf-notehead path, .vf-stavetempo > path")) {
    const d = path.getAttribute("d");
    if (!d || path.dataset.bravura) continue;
    // SVG 路徑的端點(M/L/C 的最後一組座標);開頭常有一個單獨的 M(輪廓原點),跳過
    const segs = d.match(/[MLCZ][^MLCZ]*/gi) || [];
    const pts = []; let subs = 0;
    for (let i = 0; i < segs.length; i++) {
      const c = segs[i][0].toUpperCase();
      const nums = (segs[i].slice(1).match(/-?[\d.]+(?:e-?\d+)?/gi) || []).map(Number);
      if (c === "Z" || nums.length < 2) continue;
      if (c === "M" && i + 1 < segs.length && segs[i + 1][0].toUpperCase() === "M") continue;
      if (c === "M") subs++;
      pts.push([nums[nums.length - 2], nums[nums.length - 1]]);
    }
    for (const g of G) {
      if (pts.length !== g.pts.length || subs !== g.subs) continue;
      // 解出縮放 s 與原點:svgX = ox + x·s、svgY = oy − y·s(用第一點與最遠的一點)
      let far = 1, best = 0;
      for (let i = 1; i < g.pts.length; i++) { const dd = Math.hypot(g.pts[i][0] - g.pts[0][0], g.pts[i][1] - g.pts[0][1]); if (dd > best) { best = dd; far = i; } }
      const dxg = g.pts[far][0] - g.pts[0][0];
      if (!dxg) continue;
      const s = (pts[far][0] - pts[0][0]) / dxg;
      if (!(s > 0)) continue;
      const ox = pts[0][0] - g.pts[0][0] * s, oy = pts[0][1] + g.pts[0][1] * s;
      const tol = Math.max(0.05, best * s * 0.01);
      if (!g.pts.every((q, i) => Math.abs(ox + q[0] * s - pts[i][0]) <= tol && Math.abs(oy - q[1] * s - pts[i][1]) <= tol)) continue;
      const P = q => (ox + q[0] * s).toFixed(2) + " " + (oy - q[1] * s).toFixed(2);
      path.setAttribute("d", g.bra.map(k => k.c === "m" ? "M" + P(k.p) : k.c === "b" ? "C" + P(k.c1) + " " + P(k.c2) + " " + P(k.p) : "Z").join(""));
      path.dataset.bravura = "1";
      n++;
      break;
    }
  }
  return n;
}
// 其他記號也換成 Bravura(使用者 2026-12:「讓譜面看起來更漂亮、整齊,像 Henle 一樣」→ 選 1+2)。
// OSMD 內建的舊字型(Gonville 系)跟 Bravura 混用時,符頭是 Bravura、譜號/臨時記號/休止符/拍號/符尾旗/演奏記號是舊字型,
// 筆畫粗細與造型不一致。畫完後照符頭同一套做法:比對舊字型輪廓的每個端點,認出是哪個記號、在哪個位置與縮放,
// 換成 Bravura 的輪廓(vexflow 4.2.5 的 bravura_glyphs,SIL OFL 1.1),1 格對 1 格。
// 對齊(每種記號跟舊字型對齊哪裡,位置才不會跑掉):譜號 左緣 + 原點(G 線/F 線/C 線);臨時記號 右緣 + 原點(跟符頭的距離不變),
// 寬度照舊字型(Bravura 的 ♭♯ 寬 10~15%,OSMD 的調號/臨時記號間距是照舊字型排的,不縮的話 7 個降記號會擠在一起);
// 拍號數字與 C/¢ 中心;休止符 左右中心 + 原點(兩種字型都以中間線為準);八分音符符尾旗 左緣 + 原點(接在符桿尾端);
// 重音/斷音/迴音/波音 中心;延長記號、顫音 中心 + 靠音符那一邊。
// 也換:十六分音符符尾旗(左緣 + 原點)、逆波音(Bravura 名稱 ornamentShortTrill)、換氣記號、楔形斷音、上弓/下弓、斜線迴音;
// 楔形斷音/上下弓/換氣記號的 Bravura 輪廓比舊字型高很多,OSMD 照舊大小擺位置,所以縮到舊的高度。
// 沒換的:三十二分以上的符尾旗(Bravura 要配合加長的符桿)、倍全休止符、臨時記號的括號、琶音波浪線(一段一段接起來,長度對不上)、震音斜線(Bravura 的斜線較粗,照 OSMD 的間距會黏成一塊)。鼓譜照原樣(使用者:「鼓譜先不動」)。
// 表格由 scratchpad 的 gen.mjs 產生:p = 舊字型輪廓的端點、s = 子路徑數、b = 已經對齊到舊字型座標的 Bravura 輪廓
const BRAVURA_SYMBOLS = { on: true, dyn: true };
const BRAVURA_GLYPHS = {
  gClef: { s: 4, p: "488 1499 495 1500 541 1465 679 1078 677 1050 477 642 443 609 431 596 431 592 438 562 449 508 460 458 481 355 481 355 490 356 528 358 558 356 839 95 847 22 631 -303 620 -309 620 -310 631 -359 646 -435 660 -496 672 -588 664 -653 383 -875 201 -810 129 -680 274 -530 351 -553 412 -669 287 -805 279 -805 285 -809 383 -830 586 -718 626 -584 619 -528 612 -495 577 -324 577 -324 568 -326 528 -334 465 -338 24 -11 -1 145 96 442 322 714 352 745 345 782 332 843 315 921 303 984 295 1082 413 1426 488 1499 549 1301 541 1301 411 1207 355 1004 359 942 371 881 385 818 392 782 392 782 434 828 607 1165 608 1193 597 1270 549 1301 398 528 393 555 392 555 317 470 190 298 127 70 155 -77 468 -303 519 -299 568 -284 568 -284 563 -263 534 -120 511 -13 496 61 480 133 469 187 468 188 416 162 337 13 413 -124 428 -144 428 -149 409 -166 394 -162 240 77 240 77 430 342 436 344 426 394 398 528 548 194 526 195 519 195 514 195 518 177 539 79 552 15 566 -48 594 -187 605 -240 612 -266 612 -266 641 -248 744 -98 751 -40 548 194", b: "m 534.4 591.8 b 543.3 618.5 532.4 608.6 534.4 609.6 b 814.4 1161.8 697.6 762 814.4 943.1 b 721.4 1493.3 814.4 1285.5 779.8 1408.2 b 647.2 1564.5 699.6 1524.9 663 1564.5 b 555.1 1496.3 627.4 1564.5 582.9 1527.9 b 414.6 1052.9 449.3 1379.5 414.6 1201.4 b 435.4 819.4 414.6 970.8 425.5 877.8 b 422.5 784.7 438.4 802.6 439.4 799.6 b -1 123.7 216.7 615.5 -1 411.7 b 517.5 -359.2 -1 -123.7 168.2 -359.2 b 616.5 -350.3 550.2 -359.2 587.8 -356.2 b 637.3 -363.2 631.3 -347.3 634.3 -346.4 b 675.9 -650.2 654.1 -459.2 675.9 -582.9 b 449.3 -886.7 675.9 -860.9 533.4 -886.7 b 335.5 -845.1 372.1 -886.7 335.5 -863.9 b 381 -820.4 335.5 -835.2 348.3 -831.2 b 476 -686.8 425.5 -807.5 476 -769.9 b 339.4 -541.3 476 -608.6 426.5 -541.3 b 187 -705.6 244.4 -541.3 187 -617.5 b 458.2 -938.1 187 -797.6 242.4 -938.1 b 738.2 -653.1 553.2 -938.1 738.2 -894.6 b 697.6 -347.3 738.2 -571 712.5 -436.4 b 715.5 -323.6 694.7 -330.5 695.7 -332.5 b 954.9 15.8 859.9 -266.2 954.9 -145.5 b 611.6 359.2 954.9 197.9 821.3 359.2 b 570 384.9 574.9 359.2 574.9 359.2 z m 668.9 1343.9 b 754.1 1227.1 715.5 1343.9 754.1 1305.3 b 506.7 842.1 754.1 1068.8 618.5 940.1 b 487.9 854 496.8 833.2 490.8 835.2 b 478.9 984.6 481.9 890.6 478.9 939.1 b 668.9 1343.9 478.9 1207.3 581.9 1343.9 z m 513.6 373.1 b 491.8 339.4 517.5 346.4 517.5 347.3 b 285 62.3 367.1 296.9 285 184.1 b 449.3 -190 285 -65.3 352.3 -156.4 b 487.9 -197.9 461.1 -194 478 -197.9 b 504.7 -182.1 498.7 -197.9 504.7 -191 b 483.9 -164.3 504.7 -172.2 493.8 -168.2 b 381 -11.9 423.5 -138.5 381 -77.2 b 523.5 155.4 381 70.3 436.4 130.6 b 552.2 143.5 546.2 161.3 549.2 159.3 l 623.4 -281 b 603.6 -300.8 626.4 -296.9 624.4 -296.9 b 523.5 -307.8 580.9 -304.8 552.2 -307.8 b 112.8 28.7 274.1 -307.8 112.8 -169.2 b 245.4 359.2 112.8 112.8 127.6 225.6 b 463.1 561.1 331.5 454.2 396.8 507.7 b 483.9 556.1 478 573 480.9 571 z m 611.6 146.5 b 627.4 166.3 608.6 164.3 610.6 168.2 b 838.2 -65.3 743.2 156.4 838.2 59.4 b 704.6 -268.2 838.2 -155.4 783.7 -227.6 b 681.8 -259.3 687.8 -276.1 684.8 -276.1 z" },
  cClef: { s: 2, p: "0 0 0 703 81 703 164 703 164 0 164 -705 81 -705 0 -705 0 0 225 0 225 703 246 703 268 703 268 366 268 30 274 36 314 79 413 302 432 327 449 306 611 115 651 122 728 316 729 388 671 635 581 662 477 637 475 635 477 634 503 627 545 556 491 480 465 474 379 563 389 602 541 691 582 694 865 462 873 392 865 317 639 84 612 83 511 116 504 120 504 120 469 59 432 -1 469 -61 504 -122 504 -122 511 -117 612 -84 665 -91 869 -338 873 -392 798 -595 581 -695 406 -626 381 -563 465 -477 545 -559 503 -628 477 -635 475 -637 477 -638 581 -663 671 -637 729 -391 728 -317 623 -117 611 -116 449 -308 432 -328 413 -303 314 -80 274 -37 268 -31 268 -367 268 -705 246 -705 225 -705 225 0", b: "m 327.6 686.8 b 297.9 716.5 327.6 706.6 317.7 716.5 l 296.9 716.5 b 266.2 686.8 276.1 716.5 266.2 706.6 l 266.2 -686.8 b 296.9 -716.5 266.2 -706.6 276.1 -716.5 l 297.9 -716.5 b 327.6 -686.8 317.7 -716.5 327.6 -706.6 l 327.6 -62.3 b 340.4 -54.4 327.6 -51.5 334.5 -52.4 b 467.1 -262.2 378 -64.3 437.4 -100.9 b 494.8 -297.9 472 -285 479.9 -297.9 b 524.5 -259.3 510.6 -297.9 517.6 -284 b 676.9 -126.7 543.3 -196.9 575.9 -126.7 b 795.6 -404.7 769.9 -126.7 795.6 -217.7 b 644.2 -675.9 795.6 -591.8 762 -675.9 b 522.5 -637.3 624.4 -675.9 522.5 -667 b 561.1 -615.5 522.5 -629.4 546.3 -621.5 b 618.5 -522.5 589.8 -605.6 618.5 -576.9 b 521.5 -424.5 618.5 -460.2 576.9 -424.5 b 411.7 -541.3 460.2 -424.5 411.7 -466.1 b 660.1 -721.4 411.7 -631.4 489.8 -721.4 b 996.5 -408.7 893.6 -721.4 996.5 -557.1 b 698.6 -75.2 996.5 -212.8 887.7 -75.2 b 611.6 -88.1 657.1 -75.2 629.4 -83.1 b 570 -87.1 596.7 -93 582.9 -95 b 518.5 0 550.2 -74.2 518.5 -28.7 b 570 87.1 518.5 28.7 550.2 74.2 b 611.6 88.1 582.9 95 596.7 93 b 698.6 75.2 629.4 83.1 657.1 75.2 b 996.5 408.7 887.7 75.2 996.5 212.8 b 660.1 721.4 996.5 557.1 893.6 721.4 b 411.7 541.3 489.8 721.4 411.7 631.4 b 521.5 424.5 411.7 466.1 460.2 424.5 b 618.5 522.5 576.9 424.5 618.5 460.2 b 561.1 615.5 618.5 576.9 589.8 605.6 b 522.5 637.3 546.3 621.5 522.5 629.4 b 644.2 675.9 522.5 667 624.4 675.9 b 795.6 404.7 762 675.9 795.6 591.8 b 676.9 126.7 795.6 217.7 769.9 126.7 b 524.5 259.3 575.9 126.7 543.3 196.9 b 494.8 297.9 517.6 284 510.6 297.9 b 467.1 262.2 479.9 297.9 472 285 b 340.4 54.4 437.4 100.9 378 64.3 b 327.6 62.3 334.5 52.4 327.6 51.5 z m 29.7 716.5 b 0 686.8 9.9 716.5 0 706.6 l 0 -686.8 b 29.7 -716.5 0 -706.6 9.9 -716.5 l 152.4 -716.5 b 182.1 -686.8 172.2 -716.5 182.1 -706.6 l 182.1 686.8 b 152.4 716.5 182.1 706.6 172.2 716.5 z" },
  fClef: { s: 3, p: "307 349 332 351 443 340 741 47 744 0 660 -303 28 -755 14 -756 -1 -741 21 -720 567 -56 568 -11 442 285 325 319 93 177 84 154 84 154 88 156 159 177 257 134 294 41 171 -97 156 -98 6 74 6 80 307 349 839 215 845 216 862 213 899 163 872 117 847 111 808 130 796 162 839 215 839 -112 845 -112 862 -115 899 -165 872 -210 847 -217 808 -198 796 -165 839 -112", b: "m 365.1 373.1 b 5.9 55.4 116.8 373.1 5.9 192 b 181.1 -156.4 5.9 -58.4 65.3 -156.4 b 332.5 -5.9 271.1 -156.4 332.5 -94 b 195.9 142.5 332.5 85.1 265.2 142.5 b 124.7 132.6 157.3 142.5 142.5 132.6 b 100.9 158.3 105.9 132.6 100.9 143.5 b 332.5 319.6 100.9 214.7 187 319.6 b 549.2 -52.4 482.9 319.6 549.2 171.2 b 19.8 -861.9 549.2 -450.3 352.3 -672.9 b -1 -887.7 6.9 -868.9 -1 -876.8 b 17.8 -904.5 -1 -896.6 4.9 -904.5 b 41.6 -897.6 24.7 -904.5 32.6 -902.5 b 763 -39.6 391.9 -726.4 763 -473 b 365.1 373.1 763 207.8 611.6 373.1 z m 902.5 256.3 b 824.3 178.1 858 256.3 824.3 222.7 b 902.5 99.9 824.3 133.6 858 99.9 b 980.7 178.1 946 99.9 980.7 133.6 b 902.5 256.3 980.7 222.7 946 256.3 z m 903.5 -100.9 b 826.3 -178.1 859.9 -100.9 826.3 -133.6 b 903.5 -255.3 826.3 -222.7 859.9 -255.3 b 980.7 -178.1 948 -255.3 980.7 -222.7 b 903.5 -100.9 980.7 -133.6 948 -100.9 z" },
  timeSigCommon: { s: 1, p: "294 322 318 323 360 320 526 217 543 166 447 70 445 70 359 159 368 201 442 245 455 244 460 244 460 244 454 248 325 291 285 287 144 -2 281 -290 304 -291 524 -105 541 -84 556 -101 549 -138 334 -322 302 -324 13 -101 -1 -1 294 322", b: "m 304.2 355.8 b -21.4 -15.3 101.4 355.8 -21.4 176.6 b 71.7 -260.8 -21.4 -108.4 13.3 -189.5 b 289.4 -356.7 126.1 -326.1 204.3 -356.7 b 576.4 -88.6 538.8 -356.7 576.4 -130.1 b 554.6 -56.9 576.4 -56.9 560.5 -56.9 b 532.8 -82.6 542.7 -56.9 532.8 -58.9 b 330.9 -309.2 532.8 -266.7 376.5 -309.2 b 153.8 38.1 215.2 -309.2 153.8 -196.4 b 339.8 322.1 153.8 273.6 262.7 322.1 b 443.8 273.6 413.1 322.1 443.8 287.5 b 418 241.9 443.8 260.8 438.8 241.9 b 328 137.1 360.6 241.9 328 180.6 b 437.8 30.2 328 55.9 398.2 30.2 b 545.7 152.9 437.8 30.2 545.7 34.1 b 304.2 355.8 545.7 338.9 330.9 355.8 z" },
  timeSigCutCommon: { s: 2, p: "289 545 298 546 318 533 319 428 319 327 334 327 526 223 543 172 447 76 445 76 359 165 368 205 441 251 455 249 460 248 460 248 454 254 334 295 319 295 319 4 319 -287 321 -285 328 -285 524 -99 541 -79 556 -97 548 -133 334 -317 322 -319 319 -319 319 -424 319 -471 313 -541 298 -548 279 -534 277 -424 277 -317 273 -317 13 -95 0 2 182 295 274 324 277 324 277 427 279 533 289 545 277 2 277 291 268 288 144 1 276 -284 277 -285 277 2", b: "m 547.2 -59.9 b 533.3 -83.6 541.2 -59.9 533.3 -61.9 b 330.4 -309.3 533.3 -265.7 376 -309.3 b 293.8 -304.3 316.6 -309.3 304.7 -307.3 b 279 -283.5 287.9 -303.3 279 -294.4 l 279 281.5 b 314.6 317.2 279 291.4 304.7 315.2 b 339.4 318.1 323.5 318.1 332.4 318.1 b 443.3 269.7 411.6 318.1 443.3 283.5 b 417.5 238 443.3 258.8 439.3 238 b 327.5 133.1 360.1 238 327.5 176.6 b 437.3 27.2 327.5 52.9 397.7 27.2 b 546.2 149.9 437.3 27.2 546.2 32.2 b 294.8 350.8 546.2 289.4 416.5 350.8 b 279 383.5 286.9 352.8 279 376.5 l 279 487.4 b 253.3 512.1 279 499.2 269.1 512.1 b 229.5 487.4 242.4 512.1 229.5 499.2 l 229.5 362.7 b 212.7 339.9 229.5 352.8 215.7 339.9 l 174.1 325.1 b -19.9 -16.3 45.4 269.7 -19.9 118.2 b 202.8 -344.9 -19.9 -150.9 65.2 -309.3 b 229.5 -380.5 212.7 -348.8 229.5 -367.6 l 229.5 -489.4 b 253.3 -514.1 229.5 -502.2 242.4 -514.1 b 279 -489.4 269.1 -514.1 279 -502.2 l 279 -377.5 b 294.8 -357.7 279 -368.6 284.9 -361.7 b 575.9 -86.6 537.3 -352.8 575.9 -131.1 b 553.1 -59.9 573.9 -59.9 560 -59.9 z m 229.5 -235 b 220.6 -251.9 229.5 -247.9 225.6 -251.9 b 213.7 -247.9 217.6 -251.9 215.7 -250.9 b 155.3 34.1 175.1 -193.5 155.3 -97.5 b 209.7 253.8 155.3 143 178.1 210.3 b 213.7 256.8 210.7 256.8 212.7 256.8 b 229.5 234 220.6 256.8 229.5 245.9 z" },
  flag8thUp: { s: 1, p: "-24 -161 -24 -5 -20 -5 0 -24 171 -315 317 -660 187 -1014 161 -1034 141 -1013 152 -991 266 -682 174 -430 -23 -317 -24 -161", b: "m 315.4 -1126.1 b 352 -878.7 315.4 -1126.1 352 -990.6 b 188.8 -390.9 352 -700.6 277.8 -533.4 b 33.4 -18.8 115.5 -278.1 56.2 -155.4 b 2.7 12.9 28.4 4 17.6 12.9 b -24 -8.9 -12.1 12.9 -24 8.9 l -24 -349.3 b 257 -680.8 70 -366.1 205.6 -560.1 b 290.7 -894.6 277.8 -729.3 290.7 -810.5 b 257 -1090.5 290.7 -958.9 280.8 -1026.2 b 252.1 -1111.3 254.1 -1098.4 252.1 -1105.4 b 274.9 -1152.9 252.1 -1134.1 266.9 -1146.9 b 315.4 -1126.1 283.8 -1158.8 308.5 -1149.9 z" },
  flag8thDown: { s: 1, p: "230 1031 238 1032 259 1014 367 662 364 602 232 317 57 120 -1 18 -19 4 -21 4 -21 159 -21 315 -16 315 96 335 315 695 313 738 224 991 216 1013 230 1031", b: "m 321.4 1082.6 b 351.1 887.7 341.2 1023.2 351.1 952 b 293.7 635.3 351.1 803.5 315.5 683.8 b -21 336.5 241.2 515.6 170 400.8 l -21 1 b 1.8 -19.8 -21 -12.9 -9.1 -19.8 b 36.4 11.9 14.6 -19.8 33.4 -11.9 b 238.3 383 60.1 146.5 166 271.1 b 415.4 871.8 328.3 524.5 415.4 693.7 b 374.8 1130.1 415.4 983.6 386.7 1084.6 b 352.1 1151.9 370.9 1145.9 362 1151.9 b 321.4 1082.6 331.3 1151.9 306.6 1124.2 z" },
  accidentalFlat: { s: 2, p: "-8 631 -1 632 19 620 20 383 20 148 21 151 137 199 182 191 251 84 228 0 100 -142 23 -215 0 -229 -20 -216 -21 -212 -21 201 -21 616 -20 620 -8 631 110 131 96 133 89 133 24 87 20 80 20 -37 20 -156 23 -152 144 81 144 83 110 131", b: "m -6.8 -242.4 b 4.1 -249.4 -2.6 -248.4 0.8 -249.4 b 11.6 -246.4 8.3 -249.4 11.6 -246.4 b 107 -159.3 47.6 -222.7 76.9 -184.1 b 251 81.1 214.2 -71.2 251 15.8 b 143 217.7 251 162.3 198.3 213.8 b 76.9 194 122.1 217.7 93.7 206.8 b 50.1 174.2 69.4 187 56 174.2 b 44.3 175.2 47.6 174.2 46.8 174.2 b 30.9 199.9 35.9 179.1 30.9 190 b 39.3 601.7 31.7 230.6 39.3 573 b 16.7 625.4 39.3 617.5 28.4 625.4 b -21 585.8 -0.9 625.4 -20.2 611.6 b -6.8 -242.4 -21 585.8 -16 -227.6 z m 35.9 -115.8 b 31.7 26.7 35.9 -115.8 31.7 -29.7 b 34.2 72.2 31.7 49.5 33.4 67.3 b 118.8 142.5 42.6 100.9 91.1 142.5 b 168.1 59.4 153.9 142.5 168.1 95 b 61 -132.6 168.1 -16.8 112.9 -94 b 49.3 -136.6 56 -135.6 52.6 -136.6 b 35.9 -115.8 38.4 -136.6 35.9 -122.7 z" },
  accidentalNatural: { s: 2, p: "10 460 20 462 39 449 40 446 40 326 40 205 127 227 220 249 227 247 238 237 239 233 239 -106 239 -448 238 -451 219 -463 198 -451 197 -448 197 -324 197 -201 110 -223 17 -245 10 -242 0 -233 0 -230 0 108 0 446 0 449 10 460 197 22 197 70 196 116 196 116 118 97 40 77 40 -18 40 -112 119 -93 197 -73 197 22", b: "m 200.5 258.3 b 194.6 256.3 197.5 258.3 196.5 256.3 b 67.2 223.6 194.6 256.3 103.7 223.6 b 52.3 230.6 58.3 223.6 52.3 225.6 l 52.3 469.1 b 35.6 485.9 52.3 479 44.4 485.9 l 16.8 485.9 b 0 469.1 6.9 485.9 0 479 l 0 -265.2 b 12.8 -278.1 0 -273.1 4 -278.1 l 15.8 -276.1 b 21.7 -275.1 16.8 -276.1 19.8 -276.1 b 162 -232.6 41.5 -266.2 120.5 -232.6 b 186.7 -248.4 176.8 -232.6 186.7 -236.5 l 186.7 -460.2 b 203.4 -477 186.7 -470.1 193.6 -477 l 222.2 -477 b 239 -460.2 230.1 -477 239 -470.1 l 239 255.3 b 227.1 266.2 239 262.2 233.1 266.2 b 222.2 265.2 226.2 266.2 223.2 266.2 z m 52.3 55.4 b 173.8 112.8 52.3 75.2 139.3 112.8 b 186.7 105.9 181.7 112.8 186.7 110.8 l 186.7 -41.6 b 70.1 -99.9 186.7 -67.3 105.7 -99.9 b 52.3 -91 59.3 -99.9 52.3 -97 z" },
  accidentalSharp: { s: 2, p: "217 535 225 537 245 524 246 521 247 390 247 258 273 265 306 270 322 259 323 208 322 158 288 140 247 130 247 65 247 20 247 -88 273 -81 306 -76 318 -81 323 -123 323 -138 323 -154 318 -195 269 -210 249 -216 247 -216 247 -349 246 -483 245 -487 225 -499 206 -487 205 -483 205 -355 205 -227 204 -227 181 -233 138 -244 117 -249 115 -385 115 -523 114 -526 95 -538 74 -526 73 -523 73 -391 72 -260 72 -260 19 -273 0 -260 0 -209 0 -162 1 -158 61 -134 73 -131 73 -22 72 86 72 86 19 74 0 86 0 137 0 184 1 188 61 212 73 215 73 348 73 481 74 485 95 498 103 495 114 485 115 481 115 353 115 226 121 226 159 235 198 247 205 248 205 384 205 521 206 524 217 535 205 9 205 119 205 119 182 113 138 102 117 97 115 -12 115 -122 121 -120 159 -111 198 -101 205 -98 205 9", b: "m 306.8 168.2 b 323 192 315.8 172.2 323 184.1 l 323 293.9 b 313.1 304.8 323 300.8 318.5 304.8 b 306.8 303.8 311.3 304.8 309.5 304.8 b 274.4 290.9 306.8 303.8 280.7 291.9 b 256.4 308.8 265.4 290.9 256.4 297.9 l 256.4 482.9 b 238.4 498.8 256.4 491.8 248.3 498.8 b 217.7 482.9 225.8 498.8 217.7 491.8 l 217.7 297.9 b 200.6 256.3 215.9 284 212.3 265.2 b 118.8 220.7 185.3 246.4 141.3 226.6 b 103.5 249.4 108 220.7 103.5 237.5 l 103.5 420.6 b 85.5 436.4 103.5 428.5 94.5 436.4 b 64.8 420.6 72.9 436.4 64.8 428.5 l 64.8 227.6 b 49.5 190 64.8 207.8 56.7 194 b 15.3 174.2 41.4 185.1 15.3 174.2 b 0 151.4 6.3 171.2 0 159.3 l 0 49.5 b 11.7 36.6 0 41.6 3.6 36.6 l 14.4 38.6 b 45 52.4 15.3 38.6 35.1 47.5 l 46.8 54.4 b 64.8 28.7 56.7 54.4 64.8 39.6 l 64.8 -112.8 b 50.4 -145.5 64.8 -128.6 58.5 -141.5 b 15.3 -161.3 43.2 -148.4 15.3 -161.3 b 0 -184.1 6.3 -164.3 0 -175.2 l 0 -285 b 11.7 -297.9 0 -293.9 3.6 -297.9 l 14.4 -296.9 b 45 -284 15.3 -296.9 33.3 -288 b 49.5 -282 46.8 -282 47.7 -282 b 64.8 -304.8 58.5 -282 64.8 -297.9 l 64.8 -479.9 b 81.9 -495.8 64.8 -488.9 72.9 -495.8 b 103.5 -479.9 94.5 -495.8 103.5 -488.9 l 103.5 -282 b 117 -250.4 103.5 -263.2 109.8 -253.3 l 195.2 -214.7 b 197 -214.7 195.2 -214.7 197 -214.7 l 199.7 -213.7 b 217.7 -239.5 211.4 -213.7 217.7 -230.6 l 217.7 -417.6 b 234.8 -433.4 217.7 -426.5 225.8 -433.4 b 256.4 -417.6 248.3 -433.4 256.4 -426.5 l 256.4 -214.7 b 270.8 -182.1 256.4 -203.9 261.8 -187 b 306.8 -166.2 279.8 -178.1 306.8 -166.2 b 323 -142.5 315.8 -162.3 323 -151.4 l 323 -41.6 b 313.1 -29.7 323 -34.6 318.5 -29.7 b 306.8 -31.7 311.3 -29.7 309.5 -29.7 l 273.5 -45.5 b 256.4 -19.8 265.4 -45.5 256.4 -36.6 l 256.4 112.8 b 273.5 154.4 256.4 122.7 262.7 149.4 z m 217.7 -64.3 b 118.8 -120.7 209.6 -93 149.4 -120.7 b 103.5 -113.8 111.6 -120.7 105.3 -118.7 b 99.9 -42.6 100.8 -107.9 99.9 -77.2 b 103.5 62.3 99.9 1 100.8 51.5 b 197.9 116.8 106.2 87.1 165.5 116.8 b 217.7 107.9 206.9 116.8 215 113.8 b 223.1 26.7 220.4 100.9 223.1 65.3 b 217.7 -64.3 223.1 -11.9 220.4 -51.5 z" },
  accidentalDoubleSharp: { s: 1, p: "0 124 0 187 61 187 122 187 122 138 122 91 153 61 183 30 213 61 243 91 243 138 243 187 306 187 367 187 367 124 367 61 321 61 274 61 243 30 213 0 243 -31 274 -62 321 -62 367 -62 367 -124 367 -188 306 -188 243 -188 243 -140 243 -93 213 -62 183 -31 153 -62 122 -93 122 -140 122 -188 61 -188 0 -188 0 -124 0 -62 46 -62 92 -62 123 -31 153 0 123 30 92 61 46 61 0 61 0 124", b: "m 282.5 -45.5 b 212.4 1 266 -36.6 212.4 -8.9 b 282.5 49.5 212.4 21.8 260.8 42.6 b 286.6 49.5 283.5 49.5 284.5 49.5 l 295.9 48.5 b 356.7 62.3 313.4 48.5 341.2 51.5 b 367 113.8 363.9 70.3 367 91 b 301 181.1 367 172.2 361.8 181.1 b 240.2 171.2 274.2 181.1 247.4 178.1 b 233 115.8 235 166.3 233 141.5 b 184.5 48.5 225.8 99.9 202.1 48.5 b 134 115.8 162.9 48.5 139.2 95 b 121.6 171.2 134 139.5 128.9 165.3 b 68 181.1 115.5 178.1 91.8 181.1 b 7.2 171.2 43.3 181.1 16.5 178.1 b 0 118.8 3.1 168.2 0 143.5 b 7.2 62.3 0 93 3.1 67.3 b 70.1 48.5 17.5 54.4 44.3 48.5 b 84.5 49.5 75.3 48.5 80.4 49.5 b 154.6 3 101 41.6 154.6 12.9 b 86.6 -45.5 154.6 -15.8 107.2 -38.6 l 71.1 -45.5 b 7.2 -55.4 44.3 -45.5 16.5 -48.5 b 0 -109.8 3.1 -59.4 0 -84.1 b 7.2 -164.3 0 -135.6 3.1 -161.3 b 67 -178.1 17.5 -172.2 41.2 -178.1 b 121.6 -164.3 88.7 -178.1 112.4 -174.2 b 134 -109.8 130.9 -156.4 134 -132.6 b 136.1 -103.9 134 -107.9 135 -105.9 b 182.5 -44.5 145.4 -84.1 162.9 -44.5 b 233 -109.8 202.1 -44.5 226.8 -90.1 b 240.2 -164.3 233 -135.6 235 -159.3 b 300 -178.1 250.5 -172.2 274.2 -178.1 b 367 -112.8 356.7 -178.1 367 -164.3 b 356.7 -55.4 367 -88.1 361.8 -62.3 b 296.9 -45.5 348.4 -48.5 321.6 -45.5 z" },
  accidentalDoubleFlat: { s: 3, p: "-8 631 -1 632 19 620 20 383 20 148 21 151 140 199 206 179 210 176 210 396 210 617 212 621 231 632 250 620 251 383 251 148 254 151 370 199 415 191 483 84 461 0 332 -142 255 -215 231 -229 216 -223 210 -158 210 -120 210 -29 205 -34 100 -142 23 -215 -1 -229 -20 -216 -21 -212 -21 201 -21 616 -20 620 -8 631 110 131 96 133 89 133 24 87 20 80 20 -37 20 -156 23 -152 144 81 144 83 110 131 341 131 328 133 322 133 257 87 251 80 251 -37 251 -156 255 -152 375 81 375 83 341 131", b: "m 363.8 214.7 b 305.9 192 341.7 214.7 326.4 204.8 b 277 174.2 297.4 187 288 174.2 b 271 175.2 274.4 174.2 271.9 174.2 b 258.2 199.9 262.5 178.1 258.2 188 b 265.9 599.7 258.2 229.6 265.9 573 b 242.9 622.4 265.9 615.5 254.8 622.4 b 204.6 585.8 226.7 622.4 207.2 609.6 b 208 192 204.6 585.8 205.5 390.9 b 145.9 214.7 190.1 206.8 168.9 214.7 l 138.2 214.7 b 81.2 192 115.2 214.7 100.7 204.8 b 51.4 174.2 70.9 187 62.4 174.2 b 45.4 175.2 48.8 174.2 48 174.2 b 31.8 199.9 36.9 178.1 31.8 188 b 40.3 599.7 31.8 229.6 40.3 573 b 17.3 622.4 40.3 615.5 29.2 622.4 b -21 585.8 -0.6 622.4 -20.1 609.6 b -6.5 -242.4 -21 585.8 -15 -229.6 b 4.5 -249.4 -2.3 -248.4 1.1 -249.4 b 12.2 -246.4 8.8 -249.4 12.2 -246.4 b 109.3 -159.3 50.5 -223.6 81.2 -184.1 b 212.3 -49.5 154.4 -122.7 188.4 -84.1 b 220.8 -242.4 214 -156.4 216.5 -237.5 b 230.1 -249.4 224.2 -248.4 227.6 -249.4 b 237.8 -246.4 234.4 -249.4 237.8 -246.4 b 333.2 -161.3 275.3 -223.6 305.1 -184.1 b 483 81.1 443.8 -71.2 483 15.8 b 371.5 214.7 483 161.3 428.5 213.8 z m 60.7 -132.6 b 50.5 -136.6 57.3 -135.6 52.2 -136.6 b 36.9 -113.8 40.3 -136.6 36.9 -122.7 b 32.6 25.7 36.9 -113.8 32.6 -29.7 b 35.2 71.3 32.6 48.5 34.3 65.3 b 122 142.5 42.9 99.9 93.1 142.5 b 171.4 58.4 159.5 142.5 171.4 94 b 60.7 -132.6 171.4 -21.8 116.1 -93 z m 286.3 -132.6 b 275.3 -136.6 282.1 -135.6 277.8 -136.6 b 262.5 -113.8 265.9 -136.6 262.5 -122.7 b 258.2 38.6 262.5 -113.8 258.2 -15.8 b 259.9 71.3 258.2 54.4 258.2 67.3 b 347.6 142.5 266.8 99.9 318.7 142.5 b 377.4 128.6 360.4 142.5 369.8 138.5 b 396.2 58.4 388.5 110.8 396.2 87.1 b 286.3 -132.6 396.2 -21.8 341.7 -93 z" },
  articAccentAbove: { s: 1, p: "-330 155 -322 156 -315 156 -298 147 -19 30 2 26 24 -1 2 -27 -19 -31 -298 -148 -322 -158 -348 -131 -344 -117 -328 -104 -127 -8 -106 0 -127 6 -328 102 -344 116 -348 130 -330 155", b: "m 60.7 -26.7 b 79.5 -1 79.5 -21.8 79.5 -11.9 b 60.7 24.7 79.5 10.9 79.5 18.8 l -366.8 170.2 b -379.7 173.2 -371.8 171.2 -377.7 173.2 b -400.5 153.4 -391.6 173.2 -396.5 164.3 b -403.5 138.5 -402.5 147.4 -403.5 143.5 b -383.7 118.7 -403.5 131.6 -399.5 124.7 b -61.1 8.9 -383.7 118.7 -75.9 14.8 b -51.2 -1 -54.1 7.9 -51.2 3 b -63 -10.9 -51.2 -5 -54.1 -7.9 b -383.7 -118.8 -78.9 -14.9 -383.7 -118.8 b -403.5 -140.5 -399.5 -126.7 -403.5 -133.6 b -400.5 -153.4 -403.5 -144.5 -402.5 -149.4 b -380.7 -175.2 -396.5 -163.3 -390.6 -175.2 b -374.8 -173.2 -379.7 -175.2 -376.7 -175.2 z" },
  articStaccatoAbove: { s: 1, p: "54 66 65 68 122 37 133 -1 104 -58 66 -69 10 -38 0 -1 54 66", b: "m 126.4 -1 b 66 59.4 126.4 32.7 99.7 59.4 b 6.6 -1 33.3 59.4 6.6 32.7 b 66 -60.4 6.6 -33.7 33.3 -60.4 b 126.4 -1 99.7 -60.4 126.4 -33.7 z" },
  fermataAbove: { s: 2, p: "-31 487 -1 488 434 104 441 27 439 12 419 0 404 5 398 30 0 351 -59 348 -400 30 -405 5 -420 0 -441 12 -442 27 -435 104 -31 487 -13 131 -1 133 51 105 61 70 51 34 -1 6 -46 27 -62 69 -13 131", b: "m -3 318.6 b 376 39.6 300.8 318.6 362.2 94 b 379 29.7 377 35.6 377 30.7 b 408.7 0 388.9 9.9 394.8 0 b 428.5 19.8 421.6 0 428.5 4.9 b 427.5 33.6 428.5 23.8 428.5 27.7 b 0 473 338.4 470.1 41.6 473 b -427.5 33.6 -45.5 473 -340.4 470.1 b -429.5 17.8 -429.5 27.7 -429.5 22.8 b -410.7 0 -429.5 4 -421.6 0 b -382 29.7 -397.8 0 -390.9 9.9 b -378 42.6 -381 30.7 -379 36.6 b -3 318.6 -361.2 100.9 -296.9 318.6 z m 77.2 78.2 b -2 155.4 77.2 119.7 41.6 155.4 b -78.2 78.2 -42.6 155.4 -78.2 119.7 b -2 0 -78.2 35.6 -42.6 0 b 77.2 78.2 41.6 0 77.2 35.6 z" },
  fermataBelow: { s: 2, p: "-428 -2 -421 0 -406 -6 -400 -31 -1 -352 58 -349 398 -31 404 -6 419 -1 439 -13 439 -29 434 -105 0 -489 -68 -484 -441 -36 -441 -30 -428 -2 -13 -9 -1 -8 50 -36 61 -72 50 -106 -1 -134 -46 -115 -62 -72 -13 -9", b: "m -3.5 -319.6 b -378.5 -42.6 -297.4 -319.6 -361.7 -100.9 b -382.5 -29.7 -379.5 -36.6 -381.5 -31.7 b -411.2 0 -391.4 -9.9 -398.3 0 b -430 -18.8 -422.1 0 -430 -4 b -428 -34.6 -430 -22.8 -430 -28.7 b -0.5 -473 -340.9 -470.1 -46 -473 b 427 -34.6 41.1 -473 337.9 -470.1 b 428 -19.8 428 -28.7 428 -23.7 b 408.2 0 428 -5.9 421.1 0 b 378.5 -29.7 394.3 0 388.4 -9.9 b 375.5 -39.6 376.5 -31.7 376.5 -35.6 b -3.5 -319.6 361.7 -94 300.3 -319.6 z m 76.7 -78.2 b -2.5 0 76.7 -35.6 41.1 0 b -78.7 -78.2 -43.1 0 -78.7 -35.6 b -2.5 -155.4 -78.7 -119.7 -43.1 -155.4 b 76.7 -78.2 41.1 -155.4 76.7 -119.7 z" },
  restWhole: { s: 1, p: "0 -87 0 0 223 0 447 0 447 -87 447 -174 223 -174 0 -174 0 -87", b: "m 424.4 -155.4 l 424.4 -23.7 b 387.8 12.9 424.4 -3 407.6 12.9 l 59.2 12.9 b 22.6 -23.7 38.4 12.9 22.6 -3 l 22.6 -155.4 b 59.2 -192 22.6 -175.2 38.4 -192 l 387.8 -192 b 424.4 -155.4 407.6 -192 424.4 -175.2 z" },
  restHalf: { s: 1, p: "0 86 0 173 223 173 447 173 447 86 447 0 223 0 0 0 0 86", b: "m 424.4 34.6 l 424.4 165.3 b 387.8 201.9 424.4 187 407.6 201.9 l 59.2 201.9 b 22.6 165.3 38.4 201.9 22.6 187 l 22.6 34.6 b 59.2 -3 22.6 13.9 38.4 -3 l 387.8 -3 b 424.4 34.6 407.6 -3 424.4 13.9 z" },
  restQuarter: { s: 1, p: "49 505 53 506 70 496 81 485 96 473 111 459 122 449 134 438 182 396 255 330 292 291 292 290 292 284 283 270 209 36 288 -170 299 -184 300 -191 285 -206 280 -206 247 -201 176 -222 114 -340 172 -471 185 -492 181 -502 171 -508 152 -498 0 -284 0 -260 1 -238 148 -140 209 -148 215 -149 215 -149 215 -149 201 -136 157 -97 96 -41 17 34 17 37 17 38 25 56 110 298 46 474 38 491 49 505", b: "m 67.9 -54.4 b 129.2 -139.5 90.6 -83.1 111.4 -109.8 b 138.1 -159.3 132.2 -145.5 138.1 -156.4 b 136.1 -165.3 138.1 -161.3 138.1 -164.3 b 121.3 -172.2 134.2 -171.2 128.2 -172.2 b 98.5 -168.2 115.4 -172.2 103.5 -169.2 b 92.6 -168.2 96.6 -168.2 93.6 -168.2 l 80.7 -164.3 b -42 -300.8 6.5 -164.3 -42 -230.6 b 123.3 -521.5 -42 -372.1 19.4 -441.4 b 160.9 -534.4 135.2 -530.4 149 -534.4 b 182.7 -525.5 170.8 -534.4 180.7 -531.4 b 184.6 -515.6 183.6 -521.5 184.6 -518.5 b 161.9 -481.9 184.6 -502.7 173.8 -491.8 b 125.3 -430.5 144.1 -481.9 128.2 -443.3 b 119.3 -392.9 121.3 -418.6 119.3 -405.7 b 209.4 -289 119.3 -334.5 149 -289 b 322.2 -313.7 250.9 -289 297.4 -304.8 l 323.2 -314.7 b 335.1 -316.7 329.1 -316.7 332.1 -316.7 b 342 -310.7 339 -316.7 342 -314.7 b 289.5 -229.6 342 -293.9 304.4 -246.4 b 190.6 -31.7 235.1 -164.3 190.6 -110.8 b 190.6 -26.7 190.6 -29.7 190.6 -28.7 l 192.6 -16.8 b 192.6 -12.9 192.6 -15.8 192.6 -13.9 b 286.6 196.9 197.5 70.3 249 138.5 b 291.5 217.7 290.5 203.9 291.5 210.8 b 286.6 245.4 291.5 232.6 286.6 245.4 b 51 520.5 286.6 245.4 75.8 495.8 b 25.3 531.4 44.1 527.4 34.2 531.4 b -3.4 501.7 11.5 531.4 -3.4 521.5 b 2.6 479 -3.4 494.8 -1.4 486.9 b 89.6 288 8.5 463.1 89.6 390.9 b 4.5 106.9 89.6 235.5 67.9 174.2 b -16.2 65.3 -10.3 93 -16.2 77.2 b -1.4 31.7 -16.2 45.5 -1.4 31.7 z" },
  rest8th: { s: 1, p: "88 302 103 303 202 224 205 199 178 129 175 126 182 127 307 249 313 259 329 267 349 247 201 -263 182 -273 163 -260 161 -256 217 -59 272 129 272 129 264 122 140 80 36 115 0 194 88 302", b: "m 189.3 152.4 b 93.4 248.4 189.3 204.8 146.8 248.4 b -1.6 152.4 40.9 248.4 -1.6 204.8 b 36.9 80.2 -1.6 122.7 15.2 97 b 114.1 55.4 59.7 64.3 86.4 55.4 b 169.6 65.3 133.9 55.4 153.7 59.4 b 221 87.1 189.3 71.3 202.2 77.2 b 227.9 88.1 224 88.1 226 88.1 b 234.9 75.2 233.9 88.1 234.9 83.1 b 233.9 59.4 234.9 71.3 234.9 65.3 b 101.3 -339.4 228.9 38.6 127 -245.4 b 141.8 -357.2 101.3 -356.2 133.9 -357.2 b 192.3 -343.4 157.7 -357.2 177.5 -355.3 b 335.8 159.3 196.3 -340.4 335.8 159.3 b 350.6 214.7 341.7 185.1 348.7 207.8 b 332.8 237.5 350.6 229.6 335.8 236.5 b 318 232.6 330.9 237.5 325.9 237.5 b 189.3 138.5 307.1 223.6 235.9 138.5 z" },
  rest16th: { s: 1, p: "189 302 204 303 303 224 306 199 279 129 276 126 281 127 408 249 412 259 430 267 450 247 200 -605 182 -616 163 -602 161 -598 217 -402 272 -213 272 -213 264 -219 140 -262 36 -226 0 -145 17 -84 103 -38 191 -91 205 -141 178 -212 175 -215 182 -213 307 -93 372 129 372 129 364 122 240 80 137 115 99 194 189 302", b: "m 293.8 158.3 b 196.8 255.3 293.8 212.8 250.2 255.3 b 99.8 158.3 143.4 255.3 99.8 212.8 b 213.6 61.4 99.8 99.9 159.2 61.4 b 324.5 93 252.2 61.4 291.8 74.2 b 334.3 95 329.4 94 331.4 95 b 341.3 85.1 339.3 95 341.3 93 b 259.1 -171.2 341.3 62.3 269 -149.4 b 188.9 -214.7 247.3 -197.9 209.7 -214.7 b 190.9 -200.9 190.9 -209.8 190.9 -204.8 b 93.9 -103.9 190.9 -146.5 146.3 -103.9 b -3.1 -200.9 39.5 -103.9 -3.1 -146.5 b 110.7 -297.9 -3.1 -259.3 56.3 -297.9 b 217.6 -268.2 148.3 -297.9 184.9 -285 b 223.5 -276.1 220.5 -268.2 223.5 -271.1 l 222.5 -278.1 b 222.5 -279.1 222.5 -279.1 222.5 -279.1 l 87 -682.8 b 87 -683.8 87 -682.8 87 -683.8 l 85 -685.8 b 129.5 -712.5 85 -698.6 97.8 -712.5 b 183.9 -679.8 171.1 -712.5 178 -695.7 l 349.2 -136.6 b 412.5 80.2 385.8 -15.8 412.5 80.2 b 451.1 223.6 412.5 80.2 448.2 204.8 b 453.1 229.6 451.1 226.6 453.1 227.6 b 438.3 245.4 453.1 237.5 441.2 243.4 b 423.4 239.5 431.3 245.4 427.4 242.4 b 293.8 143.5 412.5 230.6 341.3 145.5 z" },
  rest32nd: { s: 1, p: "289 644 304 645 404 566 406 541 379 471 377 467 382 470 509 591 513 601 530 609 551 588 200 -605 182 -616 163 -602 161 -598 217 -402 272 -213 272 -213 264 -219 140 -262 36 -226 0 -145 17 -84 103 -38 191 -91 205 -141 178 -212 175 -215 182 -213 307 -93 372 129 372 129 364 122 240 80 137 115 99 195 118 256 204 303 292 249 306 199 279 129 276 126 281 127 408 248 473 470 473 470 465 464 341 421 236 458 200 537 289 644", b: "m 519.4 596.7 b 503.6 591.8 512.5 596.7 508.5 593.8 b 374 497.8 493.7 583.9 422.5 497.8 l 374 510.6 b 278 606.6 374 564.1 331.4 606.6 b 181 510.6 224.5 606.6 181 564.1 b 220.6 439.4 181 481.9 197.8 456.2 b 260.2 418.6 231.5 428.5 246.3 423.5 b 297.8 413.6 272 415.6 282.9 413.6 b 405.6 444.3 334.4 413.6 373 427.5 b 411.6 446.3 407.6 446.3 409.6 446.3 b 427.4 421.6 421.5 446.3 427.4 431.5 l 425.4 418.6 b 425.4 417.6 425.4 418.6 425.4 417.6 l 370 190 b 292.8 138.5 363.1 166.3 315.6 138.5 b 294.8 151.4 294.8 142.5 294.8 146.5 b 197.8 248.4 294.8 204.8 250.3 248.4 b 100.8 151.4 143.4 248.4 100.8 204.8 b 140.4 80.2 100.8 122.7 117.7 97 b 179 59.4 152.3 70.3 165.2 64.3 b 217.6 54.4 190.9 57.4 203.8 54.4 b 324.5 85.1 254.2 54.4 291.8 68.3 b 328.4 87.1 325.5 87.1 327.5 87.1 b 338.3 68.3 336.4 87.1 338.3 75.2 l 281.9 -165.3 b 208.7 -214.7 275 -194.9 230.5 -213.7 b 210.7 -200.9 210.7 -209.8 210.7 -204.8 b 113.7 -103.9 210.7 -146.5 168.1 -103.9 b 16.7 -200.9 61.3 -103.9 16.7 -146.5 b 130.5 -297.9 16.7 -259.3 76.1 -297.9 b 242.3 -266.2 169.1 -297.9 208.7 -285 b 246.3 -265.2 243.3 -265.2 244.3 -265.2 b 254.2 -273.1 250.3 -265.2 254.2 -269.2 b 153.3 -680.8 254.2 -279.1 156.3 -670.9 b 152.3 -689.7 152.3 -683.8 152.3 -686.8 b 190.9 -712.5 152.3 -700.6 160.2 -712.5 b 246.3 -682.8 236.4 -712.5 240.4 -698.6 b 495.7 431.5 250.3 -665 495.7 431.5 b 532.3 575.9 495.7 431.5 529.3 558.1 b 534.3 581.9 532.3 578.9 534.3 579.9 b 519.4 596.7 534.3 593.8 522.4 596.7 z" },
  articMarcatoAbove: { s: 1, p: "-8 -1 -1 0 16 -11 83 -186 148 -358 148 -363 127 -385 112 -378 54 -226 0 -81 -55 -226 -114 -378 -129 -385 -149 -363 -149 -358 -84 -186 -19 -11 -8 -1", b: "m 11.9 -31.7 b -2 -23.8 7.9 -26.8 4 -23.8 b -15.8 -31.7 -11.9 -23.8 -15.8 -31.7 l -167.2 -361.2 b -168.2 -368.2 -168.2 -364.2 -168.2 -365.2 b -158.3 -384 -168.2 -375.1 -166.3 -383 b -151.4 -385 -157.3 -385 -153.4 -385 b -135.6 -375.1 -145.5 -385 -138.5 -383 b -56.4 -199.9 -135.6 -375.1 -59.4 -205.9 b -50.5 -196 -54.4 -197 -53.4 -196 b -41.6 -199.9 -47.5 -196 -44.5 -197 b 39.6 -375.1 -40.6 -205.9 39.6 -375.1 b 55.4 -384 43.5 -381 49.5 -384 l 152.4 -384 b 167.2 -368.2 162.3 -383 167.2 -377.1 b 166.2 -361.2 167.2 -365.2 167.2 -362.2 z" },
  articTenutoAbove: { s: 1, p: "20 376 167 377 296 376 318 347 296 316 159 315 21 316 0 345 20 376", b: "m 365.8 311.9 b 400.5 346.5 398.5 311.9 400.5 327.7 b 365.8 380.1 400.5 364.3 400.5 380.1 l -48.8 380.1 b -82.5 346.5 -82.5 380.1 -82.5 364.3 b -48.8 311.9 -82.5 327.7 -82.5 311.9 z" },
  flag16thUp: { s: 1, p: "-24 -147 -24 -5 -20 -5 -1 -19 58 -123 196 -278 317 -570 294 -713 289 -724 294 -735 317 -873 235 -1132 209 -1165 189 -1177 171 -1164 168 -1154 181 -1132 269 -891 269 -881 262 -814 258 -800 142 -628 -8 -589 -20 -589 -24 -589 -24 -449 -24 -308 -20 -308 -1 -322 58 -424 194 -580 259 -660 261 -663 264 -656 269 -587 264 -521 262 -512 258 -498 142 -326 -8 -287 -20 -287 -24 -287 -24 -147", b: "m 363.9 -1134.1 b 373.8 -977.7 368.9 -1127.1 373.8 -1046 l 373.8 -946 b 332.3 -774.8 373.8 -886.7 358 -828.3 b 331.3 -762 332.3 -770.9 331.3 -767.9 b 332.3 -752.1 331.3 -760 331.3 -757 b 367.9 -571 336.2 -744.2 367.9 -658.1 b 363.9 -520.5 367.9 -553.2 366.9 -537.3 b 209.5 -272.1 349.1 -423.5 312.5 -383 b 28.4 -15.8 132.4 -190 53.2 -166.2 b -0.2 3 25.5 0 8.7 3 b -24 -11.9 -8.2 3 -24 -1 l -24 -564.1 l -17.1 -564.1 b 270.9 -769.9 71 -567 172.9 -570 b 316.4 -981.7 303.6 -838.2 316.4 -907.4 b 305.5 -1108.3 316.4 -1023.2 312.5 -1065.8 b 303.6 -1121.2 303.6 -1114.3 303.6 -1117.2 b 335.2 -1158.8 303.6 -1140 315.4 -1158.8 b 363.9 -1134.1 345.1 -1158.8 355 -1152.9 z m 273.9 -654.1 b 196.7 -556.1 251.1 -618.5 226.4 -589.8 b 34.4 -327.6 130.4 -479 64.1 -444.3 b 33.4 -323.6 33.4 -326.6 33.4 -324.6 b 53.2 -308.7 33.4 -317.7 41.3 -308.7 l 64.1 -308.7 b 274.9 -459.2 151.2 -308.7 228.3 -388.9 b 313.4 -585.8 300.6 -495.8 313.4 -540.3 b 312.5 -614.5 313.4 -595.7 313.4 -604.6 b 302.6 -651.1 309.5 -625.4 309.5 -640.3 b 283.8 -660.1 300.6 -655.1 290.7 -660.1 b 273.9 -654.1 279.8 -660.1 276.8 -658.1 z" },
  flag16thDown: { s: 1, p: "302 1031 308 1032 330 1016 362 867 340 738 336 727 340 717 362 591 257 323 204 272 20 56 -1 18 -19 4 -21 4 -21 140 -21 276 -12 277 167 333 319 598 311 664 310 673 304 664 204 548 20 333 -1 292 -19 280 -21 280 -21 416 -21 552 -12 553 167 609 319 874 294 992 288 1011 302 1031", b: "m 321.4 1120.2 b 287.8 760 342.2 1000.5 342.2 870.8 b -14.1 553.2 189.8 560.1 74 556.1 l -21 553.2 l -21 1 b 2.8 -12.9 -21 -5.9 -11.1 -12.9 b 31.4 5.9 13.6 -12.9 28.5 -9.9 b 380.8 510.6 66.1 225.6 347.1 286 b 384.7 561.1 383.7 525.5 384.7 543.3 b 349.1 742.2 384.7 648.2 354.1 734.3 b 348.1 752.1 348.1 745.2 348.1 748.1 b 349.1 764.9 348.1 758 349.1 761 b 379.8 1126.1 400.6 871.8 402.5 1011.4 b 345.1 1156.8 371.9 1158.8 362 1156.8 b 321.4 1120.2 328.3 1155.8 316.4 1144 z m 300.6 650.2 b 319.4 640.3 308.5 650.2 318.4 645.2 b 329.3 604.6 326.3 629.4 326.3 615.5 b 331.3 575.9 331.3 593.8 331.3 583.9 b 292.7 449.3 331.3 528.4 318.4 485.9 b 67.1 298.9 245.2 379 154.2 298.9 l 56.2 298.9 b 36.4 313.7 44.3 298.9 36.4 306.8 b 37.4 317.7 36.4 314.7 36.4 316.7 b 214.5 546.3 67.1 434.4 147.2 467.1 b 290.7 644.2 244.2 578.9 268 606.6 b 300.6 650.2 293.7 648.2 296.7 650.2 z" },
  ornamentMordentInverted: { s: 1, p: "-219 173 -213 174 -202 173 -114 86 -28 0 40 84 117 174 122 174 132 173 295 11 307 -1 336 34 374 76 381 77 401 56 400 48 223 -172 210 -176 201 -174 112 -87 27 0 -42 -86 -118 -174 -123 -176 -133 -174 -296 -12 -308 0 -337 -34 -375 -77 -382 -79 -402 -58 -401 -49 -224 172 -219 173", b: "m -92.5 -10.4 l -219.2 146 b -263.7 173.7 -229.1 158.8 -238 170.7 b -294.4 160.8 -273.6 173.7 -281.5 170.7 b -501.2 -71.8 -360.7 89.5 -430 8.4 b -517.1 -104.4 -508.2 -80.7 -517.1 -90.6 b -488.4 -118.3 -517.1 -113.3 -510.1 -118.3 b -446.8 -100.5 -475.5 -118.3 -462.6 -114.3 l -360.7 -23.3 b -344.9 -17.3 -355.8 -19.3 -350.8 -17.3 b -322.1 -34.2 -337.9 -17.3 -332 -23.3 b -199.4 -165.8 -316.2 -42.1 -210.3 -151.9 b -170.7 -175.7 -193.5 -172.7 -182.6 -175.7 b -144 -168.7 -159.8 -175.7 -148.9 -172.7 l 10.4 -29.2 b 31.2 -17.3 20.3 -19.3 27.2 -17.3 b 53.9 -34.2 39.1 -17.3 43 -21.3 b 178.6 -165.8 61.8 -42.1 165.8 -151.9 b 207.3 -175.7 183.6 -172.7 195.4 -175.7 b 234 -168.7 218.2 -175.7 228.1 -172.7 b 496.3 115.3 243.9 -159.8 477.5 93.5 b 516.1 147.9 504.2 126.2 516.1 142 b 477.5 173.7 516.1 161.8 490.3 173.7 b 451.7 163.8 468.6 173.7 460.6 168.7 b 322.1 11.4 435.9 150.9 337.9 26.2 b 295.4 -3.5 311.2 1.5 302.3 -3.5 b 270.6 11.4 285.5 -3.5 278.6 3.5 b 149.9 151.9 257.8 24.2 163.8 139 b 117.3 171.7 138 163.8 127.2 171.7 b 82.6 160.8 104.4 171.7 95.5 170.7 b 50 125.2 69.8 148.9 59.9 136.1 b -77.7 -10.4 10.4 80.6 -31.2 35.1 b -92.5 -10.4 -82.6 -16.3 -88.6 -16.3 z" },
  breathMarkComma: { s: 1, p: "78 233 87 233 187 140 193 102 43 -113 27 -119 19 -108 29 -97 102 13 92 51 91 54 84 54 8 104 -1 142 78 233", b: "m 90.1 233 b -11.2 144.5 29.1 233 -11.2 193.7 b 68.5 64.9 -11.2 96.3 22.3 64.9 b 107.8 35.4 103.9 64.9 107.8 35.4 b 110.7 19.6 109.8 29.5 110.7 25.5 b 88.1 -35.4 110.7 0 100.9 -18.7 b 24.2 -90.5 64.5 -66.9 27.2 -87.5 b 13.4 -105.2 19.3 -93.4 13.4 -96.4 l 14.4 -106.2 b 24.2 -119 16.4 -116.1 20.3 -119 b 165.8 -21.7 71.4 -119 143.2 -57.1 b 203.2 113 194.3 22.6 203.2 71.7 l 203.2 122.9 b 90.1 233 203.2 189.7 155 233 z" },
  articStaccatissimoAbove: { s: 1, p: "-72 252 -73 254 0 254 72 254 70 252 0 -1 -72 252", b: "m -0.8 254 b -43.4 234.8 -23 254 -42.2 246.2 b -0.8 -1 -43.4 222.2 -20.6 -1 b 42.4 234.2 20.8 -1 42.4 214.4 b -0.8 254 42.4 246.8 22.6 254 z" },
  stringsUpBow: { s: 1, p: "-137 381 -130 383 -111 371 -55 224 0 80 54 224 112 377 127 384 148 362 148 356 83 183 16 9 -1 0 -14 5 -84 183 -149 356 -149 362 -137 381", b: "m 0 -6 b 13.7 5.5 6.6 -6 12.1 -1.1 l 97.5 367.6 l 97.5 370.3 b 86 384 97.5 376.9 93.2 382.4 l 83.3 384 b 69.6 373.6 76.7 384 71.3 380.2 l -0.5 70.1 l -70.1 373.6 b -84.3 384 -72.3 380.2 -77.7 384 l -87 384 b -98.5 371.4 -93.6 382.4 -98.5 376.9 b -97.5 367.6 -98.5 369.8 -98.5 368.7 l -14.7 5.5 b 0 -6 -13.1 -1.1 -7.6 -6 z" },
  stringsDownBow: { s: 2, p: "-9 215 0 217 19 205 20 142 20 84 23 84 144 -27 148 -66 36 -213 0 -219 -145 -104 -149 -68 -24 84 -21 84 -21 142 -19 205 -9 215 -21 -15 -23 41 -23 41 -76 11 -108 -65 -1 -176 107 -65 74 11 20 41 20 -15 19 -74 0 -87 -19 -74 -21 -15", b: "m -179 217 b -214.2 180.8 -198 217 -214.2 200.8 l -214.2 -202.8 b -198 -219 -214.2 -212.3 -205.6 -219 l -179 -219 b -161.9 -202.8 -170.4 -219 -161.9 -212.3 l -161.9 21.8 b 0 45.6 -161.9 37.1 -80.9 45.6 b 161.8 21.8 80.9 45.6 161.8 37.1 l 161.8 -202.8 b 178.9 -219 161.8 -212.3 169.4 -219 l 197 -219 b 213.2 -202.8 205.6 -219 213.2 -212.3 l 213.2 180.8 b 178 217 213.2 200.8 197 217 z" },
  ornamentTurnSlash: { s: 1, p: "-10 276 -2 277 17 265 19 163 19 68 39 45 277 -95 289 -97 378 0 378 11 302 83 242 66 208 56 148 120 200 186 261 198 420 45 421 22 257 -198 242 -198 20 -105 19 -104 19 -183 19 -216 12 -273 -2 -278 -21 -266 -23 -165 -23 -69 -44 -47 -250 86 -295 94 -315 91 -381 5 -355 -56 -299 -81 -246 -68 -212 -58 -168 -77 -151 -122 -179 -174 -239 -195 -257 -197 -423 -5 -423 0 -277 194 -247 197 -24 104 -23 102 -23 181 -21 265 -10 276", b: "m 1 282 b -21.8 259.3 -16.8 282 -21.8 274.1 l -21.8 116.8 b -29.7 95 -21.8 100.9 -23.8 95 b -70.3 120.7 -37.6 95 -44.5 104.9 b -180.1 153.4 -102.9 140.5 -138.6 153.4 b -328.6 -8.9 -274.1 153.4 -328.6 82.1 b -201.9 -155.4 -328.6 -111.8 -263.2 -155.4 b -121.7 -93 -157.4 -155.4 -121.7 -135.6 b -173.2 -41.6 -121.7 -61.4 -143.5 -41.6 b -245.4 -74.2 -214.8 -41.6 -215.7 -74.2 b -292.9 -7.9 -270.2 -74.2 -292.9 -44.5 b -199.9 83.1 -292.9 53.4 -250.4 83.1 b -46.5 -27.7 -154.4 83.1 -108.9 40.6 b -24.7 -76.2 -27.7 -47.5 -24.7 -50.5 l -24.7 -260.3 b -2 -283 -24.7 -275.1 -19.8 -283 b 20.8 -260.3 14.8 -283 20.8 -275.1 l 20.8 -117.8 b 27.7 -96 20.8 -101.9 20.8 -96 b 69.3 -121.7 36.6 -96 43.5 -105.9 b 179.1 -154.4 101.9 -141.5 137.5 -154.4 b 326.6 7.9 273.1 -154.4 326.6 -83.1 b 199.9 154.4 326.6 110.8 261.2 154.4 b 120.7 92 156.3 154.4 120.7 134.6 b 171.2 40.6 120.7 60.4 141.5 40.6 b 244.4 73.2 212.8 40.6 214.7 73.2 b 290.9 6.9 268.2 73.2 290.9 43.5 b 198.9 -84.1 290.9 -54.4 248.4 -84.1 b 44.5 26.7 153.4 -84.1 107.9 -41.6 b 23.7 75.2 26.7 46.5 23.7 49.5 l 23.7 259.3 b 1 282 23.7 274.1 17.8 282 z" },
  ornamentTrill: { s: 2, p: "-32 520 -29 521 -23 519 -20 513 -21 506 -31 474 -53 402 -66 352 -68 349 -57 349 -32 351 123 370 137 371 170 356 171 355 216 366 280 378 287 378 332 349 338 319 332 301 242 280 242 280 235 288 235 292 236 302 220 337 216 340 210 335 159 276 118 149 81 34 -8 13 -8 13 -14 20 -8 44 -2 66 -2 66 -2 66 -43 41 -114 4 -144 0 -242 99 -242 109 -212 219 -185 312 -185 312 -189 312 -259 312 -321 310 -334 312 -340 319 -336 326 -291 337 -247 347 -210 348 -172 348 -168 363 -145 442 -133 452 -77 489 -32 520 57 334 53 335 44 334 -70 316 -78 309 -108 202 -141 81 -140 74 -117 49 -107 52 16 127 42 217 49 241 73 320 57 334", b: "m 6.9 570 b -11.9 565.1 1 570 -6.9 567 l -81.2 542.3 b -105.9 519.5 -94 538.3 -100 534.4 l -157.4 393.9 b -168.2 377 -162.3 380 -164.3 377 b -195 389.9 -174.2 377 -182.1 384 b -255.3 402.8 -215.7 398.8 -233.6 402.8 b -372.1 302.8 -322.6 402.8 -372.1 363.2 b -278.1 221.7 -372.1 259.3 -342.4 221.7 b -233.6 224.6 -261.3 221.7 -242.5 224.6 b -229.6 220.7 -230.6 224.6 -229.6 223.6 b -233.6 205.8 -229.6 217.7 -230.6 213.8 l -249.4 168.2 b -277.1 71.3 -265.2 129.6 -277.1 100.9 b -195 0 -277.1 30.7 -249.4 0 b -50.5 165.3 -121.7 0 -50.5 59.4 b -68.3 262.2 -50.5 198.9 -55.4 230.6 b -73.2 276.1 -71.3 269.2 -73.2 272.1 b -41.6 304.8 -73.2 285 -64.3 291.9 l -32.7 308.8 b 78.2 358.2 16.8 338.4 51.4 358.2 b 97 337.4 91 358.2 97 354.3 b 88.1 295.9 97 322.6 92 305.8 l -15.8 37.6 b -19.8 22.8 -18.8 30.7 -19.8 26.7 b -4 13.9 -19.8 16.8 -15.8 13.9 l 65.3 13.9 b 88.1 30.7 78.2 13.9 82.1 16.8 l 181.1 262.2 b 276.1 361.2 198.9 308.8 245.4 361.2 b 290.9 353.3 285 361.2 290.9 358.2 b 259.3 295.9 290.9 340.4 259.3 335.5 b 310.7 250.4 259.3 267.2 281 250.4 b 370.1 328.5 344.4 250.4 370.1 279.1 b 295.9 404.7 370.1 370.1 349.3 404.7 b 207.8 360.2 259.3 404.7 229.6 384 b 188 340.4 194.9 346.4 193.9 340.4 b 175.1 371.1 181.1 340.4 186 350.3 b 112.8 402.8 165.3 389.9 143.5 402.8 b -28.7 358.2 55.4 402.8 1 374.1 b -63.3 343.4 -47.5 348.3 -55.4 343.4 b -67.3 347.3 -65.3 343.4 -67.3 344.4 b -60.4 369.1 -67.3 353.3 -63.3 361.2 l 10.9 545.3 b 15.8 561.1 13.8 552.2 15.8 557.1 b 6.9 570 15.8 567 12.9 570 z m -255.3 370.1 b -182.1 335.5 -239.5 370.1 -182.1 357.2 b -188 317.7 -182.1 331.5 -185.1 324.6 l -194 302.8 b -225.6 276.1 -200.9 285 -206.8 280.1 b -275.1 269.2 -243.4 272.1 -261.3 269.2 b -333.5 311.7 -322.6 269.2 -333.5 291.9 b -255.3 370.1 -333.5 337.4 -312.7 370.1 z m -102.9 251.4 b -83.1 163.3 -90.1 251.4 -83.1 176.1 b -162.3 43.5 -83.1 100.9 -121.7 43.5 b -178.1 61.4 -174.2 43.5 -178.1 50.5 b -167.2 104.9 -178.1 72.2 -172.2 91 b -110.8 241.5 -167.2 106.9 -165.3 106.9 b -102.9 251.4 -108.9 249.4 -106.9 251.4 z" },
  ornamentTurn: { s: 1, p: "-262 197 -247 197 -118 162 40 45 277 -95 289 -97 378 0 378 11 302 83 242 66 208 56 148 120 201 186 261 198 420 45 421 22 245 -199 238 -198 -44 -47 -250 86 -295 94 -315 91 -381 4 -355 -56 -298 -81 -246 -68 -212 -58 -178 -69 -151 -122 -171 -167 -239 -195 -257 -197 -423 -5 -412 65 -262 197", b: "m 199.9 154.9 b 120.7 92.5 156.3 154.9 120.7 135.1 b 171.2 41.1 120.7 60.9 141.5 41.1 b 244.4 73.7 212.8 41.1 214.7 73.7 b 290.9 6.4 268.2 73.7 290.9 44 b 198.9 -84.6 290.9 -54.9 248.4 -84.6 b 44.5 22.3 153.4 -84.6 105.9 -46 b -180.1 152.9 -24.7 99.4 -88.1 152.9 b -328.6 -9.4 -274.1 152.9 -328.6 81.6 b -201.9 -155.9 -328.6 -111.3 -263.2 -155.9 b -121.7 -93.5 -157.4 -155.9 -121.7 -136.1 b -173.2 -42.1 -121.7 -61.9 -143.5 -42.1 b -245.4 -74.7 -214.8 -42.1 -215.7 -74.7 b -292.9 -7.4 -270.2 -74.7 -292.9 -45 b -199.9 83.6 -292.9 53.9 -250.4 83.6 b -46.5 -23.3 -154.4 83.6 -107.9 45 b 179.1 -154.9 23.7 -100.4 86.1 -154.9 b 326.6 8.4 273.1 -154.9 326.6 -83.6 b 199.9 154.9 326.6 110.3 261.2 154.9 z" },
  ornamentMordent: { s: 1, p: "-10 273 -4 274 16 262 17 158 17 56 62 112 117 174 122 174 132 173 295 11 307 -1 336 34 374 76 381 77 401 56 400 48 223 -172 210 -176 201 -174 112 -87 27 0 21 -6 17 -12 17 -147 17 -210 10 -292 -2 -299 -21 -287 -24 -174 -24 -63 -66 -117 -121 -176 -125 -176 -296 -12 -308 0 -337 -34 -375 -77 -382 -79 -402 -58 -401 -49 -224 170 -212 174 -202 173 -39 11 -28 -1 -25 1 -24 4 -24 130 -23 260 -10 273", b: "m 19.8 74.6 l 19.8 266.6 l -24.7 266.6 l -24.7 26.1 l -66.3 -22.4 b -86.1 -22.4 -71.3 -29.3 -80.2 -29.3 b -221.7 135.9 -137.6 38 -213.8 126 b -265.2 161.7 -232.6 146.8 -241.5 159.7 b -296.9 148.8 -278.1 161.7 -285 156.7 l -500.7 -81.8 b -519.5 -115.4 -508.7 -90.7 -519.5 -104.5 b -490.8 -129.3 -519.5 -123.3 -511.6 -129.3 b -433.4 -94.6 -468.1 -129.3 -448.3 -109.5 b -378 -46.1 -414.6 -79.8 -397.8 -62 b -346.4 -28.3 -364.2 -35.3 -354.3 -28.3 b -325.6 -45.2 -339.4 -28.3 -333.5 -33.3 l -200.9 -177.8 b -173.2 -187.7 -195.9 -184.7 -184.1 -187.7 b -147.5 -178.7 -163.3 -187.7 -152.4 -184.7 b -27.7 -74.8 -132.6 -170.8 -50.5 -94.6 l -27.7 -291.6 l 17.8 -291.6 l 17.8 -36.2 b 35.6 -29.3 23.7 -32.3 29.7 -29.3 b 58.4 -45.2 42.5 -29.3 49.5 -33.3 b 182.1 -177.8 63.3 -54.1 169.2 -163.9 b 208.8 -187.7 188 -184.7 198.9 -187.7 b 236.5 -178.7 220.7 -187.7 230.6 -184.7 b 498.7 104.3 247.4 -170.8 479.9 83.5 l 500.7 109.2 b 518.5 136.9 509.6 117.1 518.5 127 b 480.9 161.7 518.5 151.8 492.8 161.7 b 455.2 151.8 471 161.7 463.1 156.7 b 324.6 0.4 440.4 138.9 341.4 16.2 b 298.8 -13.5 312.7 -9.5 305.8 -13.5 b 273.1 0.4 289 -13.5 280 -6.6 b 153.4 141.9 262.2 12.2 168.2 129 b 117.8 161.7 140.5 152.8 129.6 161.7 b 86.1 148.8 106.9 161.7 99 158.7 b 53.4 113.2 73.2 138.9 63.3 124.1 z" },
  timeSig0: { s: 4, p: "236 648 246 648 288 646 472 513 514 347 462 163 257 44 50 163 0 347 40 513 236 648 277 614 253 616 242 616 170 499 159 348 166 222 201 91 257 76 311 91 347 222 353 348 344 499 277 614 257 -1 258 -1 255 -1 257 -1 257 673 258 673 255 673 257 673", b: "m 546.3 335.5 b 256.5 673 546.3 522.5 417.3 673 b -32.3 335.5 96.7 673 -32.3 522.5 b 256.5 -1 -32.3 149.5 96.7 -1 b 546.3 335.5 417.3 -1 546.3 149.5 z m 256.5 631.9 b 357.5 344.9 311.7 631.9 357.5 503.8 b 256.5 59.8 357.5 187.8 311.7 59.8 b 155.6 344.9 200.4 59.8 155.6 187.8 b 256.5 631.9 155.6 503.8 200.4 631.9 z" },
  timeSig1: { s: 3, p: "126 637 129 638 198 638 266 638 269 635 274 631 277 627 277 395 279 156 329 88 344 69 337 55 333 54 197 54 61 54 58 55 50 69 65 88 80 97 117 156 117 345 117 528 100 503 38 406 14 383 -1 398 4 415 16 437 72 539 100 596 121 632 126 637 171 -1 172 -1 170 -1 171 -1 171 673 172 673 170 673 171 673", b: "m -20.6 353.3 b -26.2 335.5 -20.6 353.3 -26.2 344.9 b -11.3 316.8 -26.2 329 -22.5 320.6 b 0.9 314 -6.6 315 -1 314 b 19.6 326.2 14 314 19.6 326.2 b 92.5 444.9 19.6 326.2 77.6 418.7 b 105.6 458 97.2 454.3 102.8 458 b 114 439.3 111.2 458 114 447.7 l 114 91.5 b 54.2 41.1 114 60.7 82.2 41.1 b 31.7 20.5 44.8 41.1 31.7 36.4 b 60.7 -1 31.7 5.5 43.9 -1 l 347.7 -1 b 369.2 20.5 369.2 -1 369.2 20.5 b 349.6 41.1 369.2 20.5 369.2 41.1 b 305.6 87.8 330 41.1 305.6 65.4 l 305.6 642.2 b 279.5 673 305.6 663.7 298.2 672.1 b 209.4 668.3 260.8 673 227.1 668.3 b 139.2 672.1 183.2 668.3 159.8 669.3 b 132.7 673 136.4 672.1 133.6 673 b 108.4 647.8 118.7 673 114 659.9 z" },
  timeSig2: { s: 3, p: "197 648 216 648 258 646 419 546 432 489 356 342 235 278 69 170 69 169 69 169 74 173 209 222 310 195 371 179 396 181 428 202 442 212 458 197 441 148 299 44 288 45 250 61 122 99 73 91 28 63 14 54 1 62 -1 65 -1 79 0 99 2 113 164 309 285 470 287 487 171 595 155 595 142 592 145 589 179 527 132 455 104 451 27 530 29 555 197 648 228 -1 230 -1 227 -1 228 -1 228 673 230 673 227 673 228 673", b: "m 489.5 217.9 b 473.9 236.2 489.5 233.4 483.1 236.2 b 456.5 221.5 462.9 236.2 459.3 230.7 l 455.6 220.6 b 404.3 162 441.9 187.6 431.8 162 b 381.4 166.6 397 162 390.6 163.8 b 342.1 181.2 364 173 354.9 173.9 b 199.2 212.4 315.5 191.3 253.2 212.4 b 150.7 205 182.7 212.4 165.3 209.6 b 321 299.4 180 251.8 291.7 292 b 495.9 472.4 413.5 325 495.9 362.6 b 236.7 673 495.9 612.6 359.5 673 b -2.3 589.7 144.2 673 62.7 664.8 b -38.9 493.5 -24.3 562.2 -38.9 529.2 b -27 436.7 -38.9 475.2 -35.2 456.9 b 81.1 364.4 -7.8 395.5 33.4 364.4 b 173.6 480.7 161.6 364.4 173.6 447.7 b 82 589.7 173.6 559.4 82 563.1 b 186.4 640 84.7 608 108.5 640 b 305.4 513.7 303.6 640 305.4 551.2 b 111.3 244.4 305.4 392.8 206.5 302.1 b -35.2 47.5 38.9 197.7 -12.3 133.6 l -36.2 43.9 b -2.3 -1 -36.2 26.5 -21.5 -1 b 120.4 79.6 27 -1 42.6 79.6 b 310 8.2 173.6 79.6 192.8 8.2 b 489.5 217.9 366.8 8.2 468.4 13.7 z" },
  timeSig3: { s: 3, p: "174 648 191 648 225 648 402 523 404 503 402 484 264 373 257 370 257 370 264 369 409 202 318 72 200 43 23 113 0 169 77 249 77 249 152 174 103 102 103 102 147 94 153 94 265 206 264 226 147 355 126 371 147 388 254 474 259 502 182 592 156 595 115 592 111 591 115 588 152 524 92 449 76 448 -1 530 20 581 174 648 204 -1 205 -1 202 -1 204 -1 204 673 205 673 202 673 204 673", b: "m 207.7 671.1 b 202.1 671.1 205.9 671.1 204.9 671.1 l 192.8 673 b 187.2 673 190.9 673 189 673 b -45 524.2 71.1 673 -45 595.3 b 64.5 415.6 -45 480.2 -18.8 420.3 l 71.1 415.6 b 160 502.6 131 415.6 160 458.6 l 160 513.9 b 116 569.1 156.3 563.5 122.6 566.3 b 88.9 587.8 109.5 571.9 88.9 569.1 l 88.9 593.4 b 145 627.1 91.7 615.9 133.8 627.1 b 270.5 523.2 260.2 627.1 270.5 555.1 l 270.5 513.9 b 106.6 370.6 270.5 413.7 190.9 374.4 b 73.9 348.2 92.6 369.7 73.9 362.2 b 107.6 331.3 73.9 331.3 97.3 331.3 b 275.1 208.7 263 331.3 275.1 226.5 b 172.2 49.6 275.1 66.4 202.1 49.6 b 160 51.4 167.5 49.6 161.9 51.4 b 122.6 73 149.7 52.4 123.5 52.4 l 122.6 79.5 b 153.5 168.4 122.6 109.5 152.5 129.1 b 56.1 265.8 153.5 224.6 114.1 265.8 b 42.1 263.9 51.4 265.8 46.7 265.8 b -23.5 229.3 18.7 260.2 -6.6 247.1 b -52.5 146.9 -45.9 208.7 -52.5 176.9 b 177.8 -1 -49.7 42.1 45.8 0.9 l 190 -1 b 460.5 186.2 323.8 -1 460.5 67.3 l 460.5 195.6 b 423.1 290.1 458.6 234.9 448.3 260.2 b 391.2 318.2 414.6 300.4 404.3 309.8 l 362.2 334.1 l 318.2 346.3 b 304.2 352.9 311.7 348.2 307 348.2 b 303.2 359.4 303.2 355.7 303.2 357.5 b 308.8 371.6 303.2 365 304.2 370.6 b 350 383.7 323.8 376.3 337.9 377.2 b 432.4 506.4 404.3 410 432.4 444.6 b 207.7 671.1 432.4 630.9 263.9 667.4 z" },
  timeSig4: { s: 3, p: "174 637 232 638 277 638 378 638 381 635 389 623 382 609 366 589 313 528 245 451 209 410 155 348 84 267 59 240 59 240 151 238 242 238 242 303 243 371 289 426 303 441 317 456 338 483 360 506 371 520 386 527 400 519 401 440 401 377 401 238 426 238 453 237 465 217 460 202 426 197 401 197 401 180 451 88 468 69 461 55 458 54 321 54 185 54 182 55 175 69 191 88 240 180 240 197 125 197 73 195 8 197 0 212 0 212 20 242 163 610 174 637 234 -1 235 -1 232 -1 234 -1 234 673 235 673 232 673 234 673", b: "m 404.6 235.5 l 404.6 524.4 b 388.7 546.8 404.6 534.6 403.7 546.8 b 361.6 534.6 376.6 546.8 370 544 l 233.5 380.4 b 221.4 348.6 228.9 372.9 221.4 365.4 l 221.4 235.5 l 40 235.5 b 367.2 649.6 147.5 327.1 363.5 632.8 l 368.1 653.4 b 348.5 673 368.1 665.5 358.8 673 b 256.9 671.1 336.4 673 281.2 671.1 b 161.6 673 232.6 671.1 171.8 673 b 130.7 647.8 149.4 673 130.7 669.3 b -42.2 237.4 130.7 481.4 -2 293.5 l -49.7 226.2 b -49.7 225.2 -49.7 226.2 -49.7 225.2 l -51.6 223.4 b -55.3 207.5 -54.4 216.8 -55.3 212.1 b -28.2 185 -55.3 194.4 -45 185 l 221.4 185 l 221.4 100 b 168.1 53.2 221.4 63.5 192.4 53.2 b 137.2 27 146.6 53.2 137.2 41.1 b 162.5 -1 137.2 14 141.9 -1 l 449.5 -1 b 476.6 27 462.6 -1 476.6 8.3 b 446.7 54.2 476.6 45.7 459.8 54.2 b 404.6 105.6 433.6 54.2 404.6 62.6 l 404.6 185 l 502.8 185 b 523.3 210.3 516.8 185 523.3 194.4 b 502.8 235.5 523.3 226.2 517.7 235.5 z" },
  timeSig5: { s: 3, p: "47 637 53 638 69 634 210 610 363 634 382 638 392 634 397 623 393 610 298 505 212 494 65 517 61 517 61 517 51 408 51 408 51 408 61 412 125 434 185 441 409 244 401 191 197 43 159 47 23 123 0 180 76 260 92 259 152 183 100 112 95 111 95 111 129 98 148 97 264 235 265 248 210 398 179 408 174 408 53 369 34 359 17 374 39 628 47 637 204 -1 205 -1 202 -1 204 -1 204 673 205 673 202 673 204 673", b: "m 33.4 419.4 b 40.9 508 33.4 419.4 39.1 495.8 b 60.7 525 41.9 518.4 48.5 525 l 66.4 525 b 199.3 512.7 79.6 522.2 143.7 512.7 b 394.4 643.8 387.8 512.7 394.4 622.1 b 375.6 672.1 394.4 660.7 390.7 672.1 b 208.7 659.8 358.6 672.1 252.1 659.8 b 25.9 673 165.4 659.8 48.5 670.2 b -7.1 650.4 1.4 673 -5.2 660.7 l -22.2 348.7 l -22.2 345.9 b 5.1 326.1 -22.2 328 -8.1 326.1 b 35.3 352.5 19.3 326.1 20.2 338.4 b 127.7 397.7 48.5 366.6 81.5 397.7 b 267.2 221.5 173.9 397.7 267.2 372.3 b 152.2 52.7 267.2 71.6 187.1 52.7 b 121.1 56.5 140.9 52.7 130.5 52.7 b 104.1 76.3 113.5 61.2 106 66.9 b 121.1 95.2 104.1 85.7 113.5 90.4 b 172 185.6 152.2 114 172 147.9 b 66.4 292.2 172 246 124.8 292.2 b -41.1 191.3 -7.1 292.2 -36.3 238.4 b -42 166.8 -42 182.8 -42 175.3 b 198.4 -1 -42 54.6 31.5 -1 b 451 221.5 360.5 -1 451 98.9 b 226.7 444.9 451 345 350.1 444.9 b 45.7 406.2 147.5 444.9 89 431.7 b 39.1 404.3 43.8 404.3 40.9 404.3 b 33.4 413.8 33.4 404.3 33.4 410 z" },
  timeSig6: { s: 4, p: "255 648 274 648 314 646 450 555 454 530 375 451 328 467 300 526 352 598 356 599 352 602 288 616 210 584 164 433 160 374 160 374 160 374 168 377 258 395 366 367 475 223 472 197 349 65 259 43 167 69 4 290 0 349 20 467 255 648 269 363 257 363 210 345 186 226 187 198 213 95 257 76 270 77 321 156 329 229 321 301 269 363 236 -1 238 -1 235 -1 236 -1 236 673 238 673 235 673 236 673", b: "m 355.9 447.4 b 463.6 549.4 413 447.4 463.6 491.4 b 462.6 564.4 463.6 555.1 463.6 558.8 b 270.7 673 449.5 650.5 343.7 673 b 24.5 530.7 168.7 672.1 73.2 622.5 b -27.9 338.8 -5.4 473.6 -27.9 402.5 l -27.9 334.1 b 13.3 147.8 -27 271.4 -15.7 201.2 b 248.3 -1 68.5 47.7 135 -1 b 425.2 47.7 309.1 -1 376.5 9.3 b 502.9 206.8 472 86.1 502.9 146 b 299.8 402.5 502.9 312.6 403.7 402.5 b 177.1 355.7 256.7 402.5 211.8 386.5 b 168.7 352.8 174.3 352.8 171.5 352.8 b 156.5 384.7 160.3 352.8 156.5 363.1 b 268.9 641.2 160.3 634.6 239.8 641.2 b 312.9 620.6 295.1 641.2 312.9 634.6 b 279.2 570 312.9 601.9 287.6 585.9 b 269.8 530.7 272.6 557.9 269.8 543.8 b 290.4 475.5 269.8 510.1 276.3 490.5 b 355.9 447.4 299.8 457.7 338.1 447.4 z m 244.5 337.9 b 324.1 187.2 287.6 337.9 324.1 270.5 b 244.5 35.5 324.1 102.9 287.6 35.5 b 165.9 187.2 201.5 35.5 165.9 102.9 b 244.5 337.9 165.9 270.5 201.5 337.9 z" },
  timeSig7: { s: 3, p: "147 648 166 649 313 598 340 587 341 587 412 628 427 638 439 632 442 623 430 569 352 369 300 259 273 84 265 55 261 54 181 54 99 54 96 55 91 61 89 63 89 77 147 263 261 401 378 541 382 548 375 544 240 495 129 535 84 560 76 559 31 487 14 470 1 477 0 480 0 553 0 627 1 630 16 638 23 635 49 626 96 638 104 639 117 644 147 648 220 -1 221 -1 219 -1 220 -1 220 673 221 673 219 673 220 673", b: "m 491.4 612.1 b 468.9 665.5 491.4 648.6 491.4 665.5 b 440.8 651.4 467.1 665.5 445.5 660.8 b 378 557.7 430.5 634.6 411.8 557.7 b 169 673 344.3 557.7 281.5 673 b 51.8 624.3 91.2 673 70.5 641.1 b 15.2 599.9 33 606.4 24.6 600.8 b -20.4 631.8 4 599.9 -12.9 618.6 b -36.3 641.1 -22.3 637.4 -29.8 641.1 b -49.4 625.2 -42.9 641.1 -49.4 637.4 l -49.4 403 b -34.4 381.5 -49.4 403 -48.5 381.5 b -14.8 407.7 -24.1 381.5 -20.4 392.7 b 77.1 520.2 -0.7 441.5 16.2 520.2 b 274 419 131.5 520.2 196.2 419 b 341.5 447.1 312.4 419 331.1 438.6 b 353.6 452.7 346.1 449.9 350.8 452.7 b 363 440.5 359.3 452.7 362.1 449 b 178.3 231.5 363 403 259.9 327.1 b 85.5 41.2 126.8 171.5 85.5 93.7 b 110.9 -1 85.5 12.1 85.5 -1 b 199 11.2 135.2 -1 165.2 11.2 b 309.6 -1 232.7 11.2 295.5 -1 b 331.1 48.7 322.7 -1 331.1 10.2 b 491.4 606.4 331.1 274.6 491.4 467.7 z" },
  timeSig8: { s: 5, p: "217 648 245 649 453 516 458 478 412 370 411 369 415 365 488 231 472 165 243 43 63 104 0 233 73 365 77 369 72 374 29 476 217 648 258 605 242 606 157 552 160 541 319 413 337 403 338 406 359 476 258 605 138 326 130 330 130 330 107 305 84 231 243 86 249 87 347 156 344 172 156 319 138 326 243 -1 245 -1 242 -1 243 -1 243 673 245 673 242 673 243 673", b: "m 394.9 383 b 472.6 520.3 441.9 412.8 472.6 455.3 b 246.7 673 472.6 653.1 281.9 673 b -7.2 495 95.8 673 -7.2 604.3 b 105.8 321.5 -7.2 404.7 43.4 356.8 b -13.5 164.3 38 289 -13.5 246.6 b 232.3 -1 -13.5 51.4 103.1 -1 b 501.5 230.3 362.4 -1 501.5 55 b 394.9 383 501.5 308.9 456.3 351.4 z m 327.1 412.8 b 112.1 552.8 223.2 448.9 112.1 471.5 b 244 635.1 112.1 607.9 187.1 635.1 b 395.8 523 285.6 635.1 395.8 614.3 b 327.1 412.8 395.8 471.5 370.5 437.2 z m 226.8 42.4 b 60.6 170.7 140.1 42.4 60.6 86.6 b 163.6 292.6 60.6 223.1 105.8 270.9 b 354.2 138.1 258.5 251.1 354.2 224 b 226.8 42.4 354.2 86.6 314.5 42.4 z" },
  timeSig9: { s: 4, p: "191 646 212 649 255 644 458 448 475 342 460 244 193 44 91 69 19 161 21 181 98 241 170 186 172 166 121 94 117 93 121 90 185 76 270 119 308 259 313 317 313 317 313 317 304 315 216 295 145 308 19 398 0 469 24 551 191 646 227 614 215 616 202 614 152 535 144 463 152 391 216 328 280 391 288 463 280 535 227 614 236 -1 238 -1 235 -1 236 -1 236 673 238 673 235 673 236 673", b: "m 119.1 225.5 b 11.4 123.5 62 225.5 11.4 181.5 b 12.4 108.5 11.4 117.9 11.4 114.1 b 203.3 -1 25.5 22.4 131.3 -1 b 450.5 142.2 306.3 0.9 401.8 50.5 b 502.9 334.1 480.4 199.3 502.9 270.5 l 502.9 338.8 b 461.7 525.1 502 401.5 490.7 470.8 b 226.7 673 405.5 625.3 340 673 b 49.8 625.3 165.9 673 98.5 663.6 b -27.9 466.1 3 586.9 -27.9 526 b 175.2 270.5 -27.9 360.3 71.3 270.5 b 297.9 317.3 218.3 270.5 263.2 286.4 b 306.3 320.1 300.7 320.1 303.5 320.1 b 318.5 288.3 314.7 320.1 318.5 309.8 b 206.1 31.8 314.7 38.3 235.2 31.8 b 162.1 52.4 179.9 31.8 162.1 38.3 b 195.8 102.9 162.1 71.1 187.4 87 b 205.2 142.2 202.4 115.1 205.2 129.1 b 184.6 197.5 205.2 162.8 198.7 182.5 b 119.1 225.5 175.2 215.2 135.9 225.5 z m 230.5 335.1 b 150.9 485.8 187.4 335.1 150.9 402.5 b 230.5 637.4 150.9 570 187.4 637.4 b 309.1 485.8 273.5 637.4 309.1 570 b 230.5 335.1 309.1 402.5 273.5 335.1 z" },
  percClef: { s: 2, p: "0 0 0 347 76 347 153 347 153 0 153 -348 76 -348 0 -348 0 0 308 -1 308 347 386 347 464 347 464 -1 464 -348 386 -348 308 -348 308 -1", b: "m 194 -326.8 l 194 325.8 b 177.2 347 194 337.3 187.3 347 l 16.9 347 b 0 325.8 7.6 347 0 337.3 l 0 -326.8 b 16.9 -348 0 -338.3 7.6 -348 l 177.2 -348 b 194 -326.8 187.3 -348 194 -338.3 z m 464 325.8 b 447.1 347 464 337.3 456.4 347 l 286.8 347 b 270 325.8 276.7 347 270 337.3 l 270 -326.8 b 286.8 -348 270 -338.3 276.7 -348 l 447.1 -348 b 464 -326.8 456.4 -348 464 -338.3 z" },
  percClefSmall: { s: 2, p: "0 0 0 277 61 277 122 277 122 0 122 -278 61 -278 0 -278 0 0 246 -1 246 277 308 277 370 277 370 -1 370 -278 308 -278 246 -278 246 -1", b: "m 154.7 -261 l 154.7 260 b 141.3 277 154.7 269.3 149.3 277 l 13.5 277 b 0 260 6.1 277 0 269.3 l 0 -261 b 13.5 -278 0 -270.3 6.1 -278 l 141.3 -278 b 154.7 -261 149.3 -278 154.7 -270.3 z m 370 260 b 356.5 277 370 269.3 363.9 277 l 228.7 277 b 215.3 260 220.7 277 215.3 269.3 l 215.3 -261 b 228.7 -278 215.3 -270.3 220.7 -278 l 356.5 -278 b 370 -261 363.9 -278 370 -270.3 z" },
  wiggleArpeggiatoUp: { s: 1, p: "138 371 142 373 178 342 228 251 228 244 176 147 123 73 121 62 145 13 153 -2 149 -9 144 -11 129 -1 61 87 58 113 110 215 163 287 166 299 141 348 133 360 133 363 138 371", b: "m 56.2 129.4 b 160.8 -38.8 56.2 15.9 137.4 -13.9 b 176 -47.8 166.9 -44.8 170.9 -47.8 b 187.2 -28.9 183.1 -47.8 187.2 -38.8 b 183.1 -10 187.2 -22.9 186.1 -15.9 b 165.8 55.7 173 11.9 165.8 28.9 b 229.8 246.9 165.8 120.4 229.8 134.4 b 100.9 417.1 229.8 359.3 124.2 408.1 b 95.8 418.1 97.8 418.1 96.8 418.1 b 87.7 410.1 90.7 418.1 87.7 414.1 b 97.8 384.2 87.7 401.1 93.8 390.2 b 121.2 332.5 111 365.3 121.2 351.4 b 120.2 316.5 121.2 328.5 121.2 322.5 b 89.7 238.9 116.1 287.7 99.9 263.8 b 56.2 129.4 74.5 208 56.2 167.2 z" },
  arrowheadBlackDown: { s: 1, p: "138 473 142 474 164 459 191 402 181 353 178 349 179 348 185 349 255 376 272 381 298 355 288 330 171 34 166 13 144 1 121 15 115 33 0 330 -10 355 13 381 31 376 132 345 136 345 137 355 145 378 152 415 137 452 133 464 138 473", b: "m 146 1 b 310.5 417.3 200.9 160.4 310.5 407.1 b 293.2 438.6 310.5 426.4 303.4 438.6 l 292.2 436.6 b 146 386.8 270.9 425.4 151.1 386.8 b -5.2 436.6 139.9 386.8 21.2 422.3 l -6.3 438.6 b -22.5 417.3 -16.4 438.6 -22.5 426.4 b 146 1 -22.5 407.1 90.2 160.4 z" },
  arrowheadBlackUp: { s: 1, p: "136 460 142 462 166 449 171 428 288 131 298 115 299 106 273 81 255 86 155 116 152 116 149 108 141 83 134 48 149 9 153 -1 149 -9 144 -11 122 2 95 61 107 108 108 113 107 113 102 113 31 86 14 80 -10 106 0 131 115 430 136 460", b: "m 146.5 462 b -22 44.7 90.7 302.6 -22 54.9 b -5.8 24.4 -22 36.6 -15.9 24.4 l -4.7 25.4 b 146.5 75.2 21.7 40.7 140.4 75.2 b 292.7 25.4 151.6 75.2 271.4 37.6 l 293.7 24.4 b 311 44.7 303.9 24.4 311 36.6 b 146.5 462 311 54.9 201.4 302.6 z" },
};
const BRAVURA_DYN = {
  p: { a: 14.64, o: "m 10.97 10.97 b 8.11 9.92 9.72 10.97 8.83 10.56 b 7.28 9.11 7.56 9.44 7.44 9.11 b 6.83 10.08 7.08 9.11 7.19 9.39 b 4.92 10.92 6.56 10.56 5.97 10.92 b 0.03 6.97 2.56 10.92 1.28 9.25 b -0.25 6.19 -0.17 6.61 -0.25 6.39 b 0.19 5.75 -0.25 5.92 -0.03 5.75 b 0.83 6.36 0.47 5.75 0.64 6 b 3.53 9.39 2 8.36 2.81 9.39 b 3.97 8.92 3.83 9.39 3.97 9.19 b 3.72 7.92 3.97 8.61 3.83 8.19 l -1.19 -4.28 b -1.81 -4.67 -1.33 -4.61 -1.39 -4.67 l -3.03 -4.67 b -3.56 -5.19 -3.39 -4.67 -3.56 -4.83 b -3.08 -5.67 -3.56 -5.53 -3.39 -5.67 l 4.64 -5.67 b 5.17 -5.17 5 -5.67 5.17 -5.53 b 4.67 -4.67 5.17 -4.83 5 -4.67 l 3.08 -4.67 b 2.72 -4.56 2.83 -4.67 2.72 -4.67 b 2.81 -4.28 2.72 -4.53 2.75 -4.39 l 4.61 0.19 b 4.97 0.67 4.67 0.39 4.75 0.67 b 5.92 -0.03 5.17 0.67 5.28 0.28 b 7.67 -0.39 6.47 -0.33 7 -0.39 b 14.64 7.39 11.53 -0.39 14.64 3.61 b 10.97 10.97 14.64 9.72 13.19 10.97 z m 9.89 9.47 b 10.81 8 10.56 9.47 10.81 8.89 b 6.75 0.97 10.81 6.03 8.67 0.97 b 5.75 2.25 6.08 0.97 5.75 1.39 b 6.53 5 5.75 3.08 6.08 3.89 l 7.33 6.97 b 9.89 9.47 7.89 8.33 8.92 9.47 z" },
  m: { a: 17.84, o: "m 14.67 10.97 b 11.97 9.72 13.53 10.97 12.61 10.39 b 11.36 9.17 11.56 9.33 11.53 9.17 b 11.03 10 11.17 9.17 11.28 9.47 b 9.28 10.97 10.81 10.53 10.28 10.97 b 6.56 9.72 8.11 10.97 7.19 10.39 b 5.97 9.17 6.17 9.33 6.11 9.17 b 5.64 10 5.75 9.17 5.89 9.44 b 4.08 10.92 5.39 10.53 4.83 10.92 b -0.53 6.97 1.97 10.92 0.72 9.19 b -0.81 6.19 -0.72 6.61 -0.81 6.39 b -0.36 5.75 -0.81 5.92 -0.61 5.75 b 0.25 6.28 -0.08 5.75 0.03 5.97 b 2.97 9.39 1.44 8.33 2.25 9.39 b 3.39 8.92 3.28 9.39 3.39 9.19 b 3.17 7.92 3.39 8.61 3.28 8.19 l 0.25 0.67 b 0.11 0.25 0.17 0.47 0.11 0.36 b 0.56 0 0.11 0.08 0.25 0 l 2.53 0 b 3.17 0.47 2.89 0 3 0.08 l 5.75 6.97 b 7.97 8.97 6.25 8.11 7.08 8.97 b 8.56 8.39 8.44 8.97 8.56 8.72 b 8.17 6.92 8.56 7.92 8.39 7.47 b 5.64 0.67 8.17 6.89 8.11 6.89 b 5.53 0.25 5.56 0.47 5.53 0.36 b 5.97 0 5.53 0.08 5.64 0 l 7.92 0 b 8.56 0.47 8.28 0 8.39 0.08 l 11.17 6.97 b 13.36 8.97 11.64 8.11 12.47 8.97 b 13.97 8.39 13.83 8.97 13.97 8.72 b 11.47 1.19 13.97 7 11.47 2.89 b 13.28 -0.39 11.47 0.17 12.11 -0.39 b 17.47 2.83 14.81 -0.39 16.19 0.72 b 17.83 3.67 17.72 3.25 17.83 3.47 b 17.47 4.03 17.83 3.92 17.67 4.03 b 16.89 3.53 17.19 4.03 17.08 3.83 b 14.83 1.36 16.11 2.33 15.36 1.36 b 14.53 1.72 14.61 1.36 14.53 1.47 b 16.83 8.81 14.53 3.11 16.83 6.61 b 14.67 10.97 16.83 9.81 16.33 10.97 z" },
  f: { a: 14.56, o: "m 0.64 10.56 b 0 9.92 0.19 10.56 0 10.36 b 0.61 9.33 0 9.53 0.19 9.33 l 2.92 9.33 b 3.25 9.17 3.17 9.33 3.25 9.33 b 3.17 8.75 3.25 9.08 3.19 8.97 l 0.64 0 b -2.81 -5.19 -0.47 -3.92 -1.19 -5.19 b -3.53 -4.83 -3.33 -5.19 -3.53 -5.03 b -2.56 -4.33 -3.53 -4.53 -3.17 -4.72 b -1.75 -2.83 -2.08 -4 -1.75 -3.47 b -3.56 -1.19 -1.75 -1.81 -2.47 -1.19 b -5.64 -3.39 -4.75 -1.19 -5.64 -2.17 b -2.64 -6.08 -5.64 -5.17 -4.33 -6.08 b 4.47 0.47 0.39 -6.08 2.28 -4.03 b 7.47 8.81 5.64 2.92 6.53 5.39 l 7.53 8.83 b 8.03 9.33 7.53 8.97 7.83 9.33 l 10.64 9.33 b 11.28 9.97 11.08 9.33 11.28 9.53 b 10.67 10.56 11.28 10.36 11.08 10.56 l 8.28 10.56 b 7.89 10.75 8 10.56 7.89 10.56 b 7.97 11.25 7.89 10.89 7.92 11 b 11.64 16.83 8.75 14.72 9.64 16.83 b 12.28 16.53 11.97 16.83 12.28 16.75 b 11.64 16.11 12.28 16.28 12.08 16.33 b 10.81 14.61 11.11 15.89 10.81 15.33 b 12.61 12.92 10.81 13.47 11.61 12.92 b 14.56 15.08 13.64 12.92 14.56 13.61 b 11.11 17.75 14.56 16.56 13.64 17.75 b 3.75 11.17 7.25 17.75 5.08 15 b 2.97 10.56 3.56 10.56 3.53 10.56 z" },
  r: { a: 11.08, o: "m 9 10.97 b 6.53 9.72 7.97 10.97 7.11 10.39 b 5.97 9.17 6.17 9.33 6.11 9.17 b 5.64 10 5.75 9.17 5.92 9.36 b 4.03 10.92 5.39 10.53 4.83 10.92 b -0.53 6.97 2.08 10.92 0.75 9.36 b -0.81 6.19 -0.72 6.61 -0.81 6.39 b -0.36 5.75 -0.81 5.92 -0.61 5.75 b 0.25 6.28 -0.08 5.75 0.08 5.97 b 2.97 9.39 1.44 8.36 2.25 9.39 b 3.39 8.92 3.28 9.39 3.39 9.19 b 3.17 7.92 3.39 8.61 3.28 8.19 l 0.25 0.67 b 0.11 0.25 0.17 0.47 0.11 0.36 b 0.56 0 0.11 0.08 0.25 0 l 2.53 0 b 3.17 0.47 2.89 0 3 0.08 l 5.75 6.97 b 8.44 9.75 6.28 8.28 7.56 9.75 b 8.83 9.53 8.67 9.75 8.83 9.67 b 7.97 7.92 8.83 9.17 7.97 9.03 b 9.39 6.64 7.97 7.11 8.56 6.64 b 11.08 8.83 10.36 6.64 11.08 7.44 b 9 10.97 11.08 10 10.47 10.97 z" },
  s: { a: 9.16, o: "m 5.89 10.92 b 1.89 7.61 3.53 10.92 1.89 9.72 b 4.03 4.47 1.89 6.19 2.64 5.44 b 5.56 2.36 5.19 3.67 5.56 3.17 b 3.53 0.56 5.56 1.47 4.81 0.56 b 1.83 1.17 2.53 0.56 1.83 0.89 b 2.53 1.56 1.83 1.36 2.08 1.28 b 3.08 2.72 2.89 1.81 3.08 2.19 b 1.64 4.03 3.08 3.53 2.39 4.03 b 0 2.17 0.67 4.03 0 3.25 b 3.47 -0.39 0 0.83 1.36 -0.39 b 8.08 3.33 6.08 -0.39 8.08 1 b 6.11 6.44 8.08 4.44 7.67 5.28 b 4.19 8.72 4.67 7.53 4.19 7.97 b 5.92 10.03 4.19 9.36 4.67 10.03 b 7.17 9.61 6.61 10.03 7.17 9.89 b 6.67 9.25 7.17 9.44 6.97 9.44 b 6.28 8.28 6.44 9.03 6.28 8.72 b 7.67 7 6.28 7.47 6.89 7 b 9.17 8.53 8.64 7 9.17 7.75 b 5.89 10.92 9.17 10 7.92 10.92 z" },
  z: { a: 9.76, o: "m 9.25 10.72 b 8.28 10.47 8.92 10.72 8.72 10.61 b 6.64 10.28 7.83 10.36 7.19 10.28 b 2.61 10.64 4.25 10.28 3.08 10.64 b 1.89 10.11 2.19 10.64 2 10.47 l 0.92 7.33 b 0.81 6.72 0.83 7.08 0.81 6.89 b 1.25 6.33 0.81 6.44 1 6.33 b 1.83 6.92 1.53 6.33 1.67 6.56 l 2.25 7.75 b 2.67 8.25 2.36 8 2.44 8.25 b 4.67 8.11 2.83 8.25 3.53 8.11 b 6.19 8.39 5.39 8.11 5.97 8.39 b 5.44 7.47 6.36 8.39 5.47 7.53 l -0.72 1.25 b -1.19 0.44 -1.03 0.92 -1.19 0.75 b -0.67 -0.03 -1.19 0.17 -1 -0.03 b 0.11 0.44 -0.33 -0.03 -0.08 0.28 b 1.08 0.83 0.44 0.67 0.75 0.83 b 4.97 -0.39 2.19 0.83 3 -0.39 b 8.25 2.83 7.19 -0.39 8.25 1.19 b 6.81 4.61 8.25 4.08 7.53 4.61 b 5.47 3.19 6.08 4.61 5.47 4.03 b 6.56 2 5.47 2.44 6 2 b 7.19 2.19 6.97 2 7.08 2.19 b 7.33 2.08 7.28 2.19 7.33 2.17 b 7.17 1.67 7.33 2 7.25 1.83 b 6.36 1.25 7 1.39 6.72 1.25 b 3.25 2.64 5.17 1.25 4.81 2.64 b 2.36 2.39 2.72 2.64 2.47 2.39 b 2.83 3.08 2.36 2.39 2.64 2.89 l 9.25 9.39 b 9.75 10.28 9.56 9.72 9.75 9.97 b 9.25 10.72 9.75 10.56 9.53 10.72 z" },
};
let _bravuraSymPrep = null;
function bravuraParseOutline(o){
  const t = o.trim().split(/\s+/), cmds = [];
  for (let i = 0; i < t.length;) {
    const c = t[i++];
    if (c === "m" || c === "l") { cmds.push({ c, p: [+t[i], +t[i + 1]] }); i += 2; }
    else if (c === "b") { cmds.push({ c, p: [+t[i], +t[i + 1]], c1: [+t[i + 2], +t[i + 3]], c2: [+t[i + 4], +t[i + 5]] }); i += 6; }
    else if (c === "q") { cmds.push({ c, p: [+t[i], +t[i + 1]], c1: [+t[i + 2], +t[i + 3]] }); i += 4; }
    else if (c === "z") cmds.push({ c });
  }
  return cmds;
}
// SVG 路徑的端點(M/L/C/Q 的最後一組座標);開頭單獨的 M(輪廓原點)跳過
function svgPathEndpoints(d){
  const segs = d.match(/[MLCQZ][^MLCQZ]*/gi) || [];
  const pts = []; let subs = 0;
  for (let i = 0; i < segs.length; i++) {
    const c = segs[i][0].toUpperCase();
    if (c === "Z") continue;
    const nums = (segs[i].slice(1).match(/-?[\d.]+(?:e-?\d+)?/gi) || []).map(Number);
    if (nums.length < 2) continue;
    if (c === "M" && i + 1 < segs.length && segs[i + 1][0].toUpperCase() === "M") continue;
    if (c === "M") subs++;
    pts.push([nums[nums.length - 2], nums[nums.length - 1]]);
  }
  return { pts, subs };
}
function bravuraSymbolsPrep(){
  if (_bravuraSymPrep) return _bravuraSymPrep;
  const byN = new Map();
  for (const [name, g] of Object.entries(BRAVURA_GLYPHS)) {
    const a = g.p.split(" ").map(Number), pts = [];
    for (let i = 0; i + 1 < a.length; i += 2) pts.push([a[i], a[i + 1]]);
    let far = 1, best = 0;
    for (let i = 1; i < pts.length; i++) { const dd = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (dd > best) { best = dd; far = i; } }
    const e = { name, pts, subs: g.s, far, best, cmds: bravuraParseOutline(g.b) };
    if (!byN.has(pts.length)) byN.set(pts.length, []);
    byN.get(pts.length).push(e);
  }
  return (_bravuraSymPrep = byN);
}
function bravuraOutlineD(cmds, ox, oy, s){
  const P = q => (ox + q[0] * s).toFixed(2) + " " + (oy - q[1] * s).toFixed(2);
  return cmds.map(k => k.c === "m" ? "M" + P(k.p) : k.c === "l" ? "L" + P(k.p) : k.c === "b" ? "C" + P(k.c1) + " " + P(k.c2) + " " + P(k.p) : k.c === "q" ? "Q" + P(k.c1) + " " + P(k.p) : "Z").join("");
}
function bravuraSymbols(root){
  if (!BRAVURA_SYMBOLS.on) return 0;
  const svg = (root || $("score")).querySelector("svg");
  if (!svg) return 0;
  // 鼓譜也換(使用者 2026-12:共用記號鼓譜也用 Bravura;X 符頭等鼓特有的照舊,記譜規則不動)
  const byN = bravuraSymbolsPrep();
  let n = 0;
  for (const path of svg.querySelectorAll('path[fill^="#000000"]')) {   // 含透明的(#00000000,隱藏的休止符也要換,不然位置跟看得到的對不上)
    if (path.dataset.bravura) continue;
    const d = path.getAttribute("d");
    if (!d || d.length < 40 || /A/i.test(d)) continue;
    const { pts, subs } = svgPathEndpoints(d);
    const cand = byN.get(pts.length);
    if (!cand) continue;
    for (const g of cand) {
      if (subs !== g.subs) continue;
      // 縮放 s 與原點:svgX = ox + x·s、svgY = oy − y·s(用第一點與最遠的一點)
      const s = Math.hypot(pts[g.far][0] - pts[0][0], pts[g.far][1] - pts[0][1]) / g.best;
      if (!(s > 0)) continue;
      const ox = pts[0][0] - g.pts[0][0] * s, oy = pts[0][1] + g.pts[0][1] * s;
      const tol = Math.max(0.05, g.best * s * 0.01);
      if (!g.pts.every((q, i) => Math.abs(ox + q[0] * s - pts[i][0]) <= tol && Math.abs(oy - q[1] * s - pts[i][1]) <= tol)) continue;
      path.setAttribute("d", bravuraOutlineD(g.cmds, ox, oy, s));
      path.dataset.bravura = g.name;
      path.dataset.bs = s.toFixed(5);
      n++;
      break;
    }
  }
  bravuraFixDigits(svg);
  n += bravuraBrace(svg);
  return n;
}
// 換完之後的兩個修正:
// ① 兩位數拍號(12/8、10/4)與兩位數連音(10、12):Bravura 數字比舊字型寬約兩成,照舊字型各自的中心擺會左右疊在一起。同一列數字照 Bravura 的寬度
//    重新排(間隔 0.12 格),整列跟舊的一樣置中,最多比舊的寬 0.1 格,再寬就整列水平壓到這個寬度
// ② 八度譜號上下的小「8」「15」(畫在 vf-modifiers):Bravura 譜號的上下緣比舊字型遠(高音譜號各約 0.18 格、低音譜號下面 0.4 格),
//    數字照舊位置會碰到譜號,跟著譜號往外移
const BRAVURA_CLEF_EXT = { gClef: [65, 63], fClef: [22, 148], cClef: [18, 16] };   // 舊字型單位:Bravura 比舊的 [上緣高、下緣低] 多少
function bravuraFixDigits(svg){
  const box = p => { try { const b = p.getBBox(); return { l: b.x, r: b.x + b.width, t: b.y, b: b.y + b.height }; } catch (e) { return null; } };
  // 拍號(.vf-timesignature)與連音數字(畫在小節裡,同一個 <g>)都用同樣的字形;同一個 <g>、同一高度、左右相鄰的數字算一列
  const byParent = new Map();
  for (const p of svg.querySelectorAll('path[data-bravura^="timeSig"]')) {
    if (!/^timeSig\d$/.test(p.dataset.bravura) || p.closest(".vf-modifiers")) continue;
    const B = box(p); if (!B) continue;
    const k = p.closest(".vf-timesignature") || p.parentNode;
    if (!byParent.has(k)) byParent.set(k, []);
    byParent.get(k).push({ p, B });
  }
  for (const list of byParent.values()) {
    const rows = [];
    list.sort((a, b) => a.B.l - b.B.l);
    for (const it of list) {
      const cy = (it.B.t + it.B.b) / 2, h = it.B.b - it.B.t;
      let row = rows.find(r => Math.abs(r.cy - cy) < h * 0.3 && it.B.l - r.items[r.items.length - 1].B.r < h * 0.4);
      if (!row) rows.push(row = { cy, items: [] });
      row.items.push(it);
    }
    for (const row of rows) {
      if (row.items.length < 2) continue;
      row.items.sort((a, b) => a.B.l - b.B.l);
      const s = parseFloat(row.items[0].p.dataset.bs) || 0;
      const oldL = row.items[0].B.l, oldR = row.items[row.items.length - 1].B.r;   // 舊的中心位置附近(Bravura 已置中在舊數字上)
      const centers = row.items.map(it => (it.B.l + it.B.r) / 2);
      const oldW = (centers[centers.length - 1] - centers[0]);
      const gap = 0.12 * s * 356.25;   // 0.12 格(s × 356.25 = 1 格)
      const total = row.items.reduce((w, it) => w + (it.B.r - it.B.l), 0) + gap * (row.items.length - 1);
      const mid = (oldL + oldR) / 2;
      const allowed = (oldW + (row.items[0].B.r - row.items[0].B.l) / 2 + (row.items[row.items.length - 1].B.r - row.items[row.items.length - 1].B.l) / 2) + 0.1 * s * 356.25;   // 最多比舊的寬 0.1 格(再寬左邊會碰到小節線/調號)
      const sx = total > allowed ? allowed / total : 1;
      let x = mid - total * sx / 2;
      for (const it of row.items) {
        const w = it.B.r - it.B.l;
        it.p.setAttribute("transform", `translate(${(x - it.B.l * sx).toFixed(3)} 0) scale(${sx.toFixed(4)} 1)`);
        x += (w + gap) * sx;
      }
    }
  }
  const clefs = [...svg.querySelectorAll('path[data-bravura$="Clef"]')].map(p => ({ p, B: box(p), name: p.dataset.bravura, s: parseFloat(p.dataset.bs) || 0 })).filter(c => c.B);
  for (const p of svg.querySelectorAll('path[data-bravura^="timeSig"]')) {
    if (p.closest(".vf-timesignature")) continue;
    const B = box(p); if (!B) continue;
    const cx = (B.l + B.r) / 2, cy = (B.t + B.b) / 2;
    let best = null, bd = Infinity;
    for (const c of clefs) { if (cx < c.B.l - 5 || cx > c.B.r + 5) continue; const d = Math.min(Math.abs(cy - c.B.t), Math.abs(cy - c.B.b)); if (d < bd) { bd = d; best = c; } }
    if (!best || bd > 40) continue;
    const e = BRAVURA_CLEF_EXT[best.name]; if (!e) continue;
    const below = cy > (best.B.t + best.B.b) / 2;
    const dy = (below ? e[1] + 40 : -e[0] - 40) * best.s;   // 再多留 0.11 格
    p.setAttribute("transform", `translate(0 ${dy.toFixed(3)})`);
  }
}
// 力度記號(p、mf、sfz…)換成 Bravura 的力度字形:OSMD 用 Times New Roman 粗斜體文字畫,跟 Bravura 的音符不同風格。
// 最後一步才做(前面的避讓都量文字的範圍):文字留著(透明,範圍不變),同一個 <g> 裡加 Bravura 字形,
// 跟文字左右中心、底線對齊;字形大小 = Bravura 標準大小(跟原本的字差不多高)。不是純力度字母的文字不動
function bravuraDynamics(root){
  if (!BRAVURA_SYMBOLS.on || !BRAVURA_SYMBOLS.dyn) return 0;
  const svg = (root || $("score")).querySelector("svg");
  if (!svg) return 0;
  // 鼓譜也換(使用者 2026-12:共用記號鼓譜也用 Bravura;X 符頭等鼓特有的照舊,記譜規則不動)
  if (!bravuraDynamics.prep) bravuraDynamics.prep = Object.fromEntries(Object.entries(BRAVURA_DYN).map(([c, g]) => [c, { a: g.a, cmds: bravuraParseOutline(g.o) }]));
  const G = bravuraDynamics.prep;
  let n = 0;
  for (const t of svg.querySelectorAll('text[font-style="italic"][font-weight="bold"]')) {
    if (t.dataset.bravuraDyn) continue;
    const s = t.textContent.trim();
    if (!/^[pmfrsz]{1,6}$/.test(s) || !/^(p+|m[pf]|f+|f+p|s?f+z?|sf+p+|r?f+z|rf|sfz?p|fz|sffz|sfp+|rinf)$/.test(s)) continue;
    const fs = parseFloat(t.getAttribute("font-size")) || 23;
    const k = fs / 23;   // 字級 23px(zoom 0.9 時)= Bravura 標準大小
    let w = 0;
    const parts = [];
    for (const ch of s) { const g = G[ch]; if (!g) { w = -1; break; } parts.push([g, w]); w += (ch === "f" ? g.a * 0.78 : g.a + 0.6) * k; }   // f 的上鉤伸到右邊,下一個字母要靠進去
    if (w <= 0) continue;
    let tw = 0;
    try { tw = t.getComputedTextLength(); } catch (e) {}
    const x0 = parseFloat(t.getAttribute("x")) + (tw > 0 ? (tw - w) / 2 : 0), y0 = parseFloat(t.getAttribute("y"));
    if (!isFinite(x0) || !isFinite(y0)) continue;
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", parts.map(([g, dx]) => bravuraOutlineD(g.cmds, x0 + dx, y0, k)).join(""));
    p.setAttribute("fill", t.getAttribute("fill") || "#000000");
    p.setAttribute("stroke", "none");
    p.setAttribute("class", "ss-dyn");
    t.parentNode.insertBefore(p, t.nextSibling);
    t.setAttribute("fill-opacity", "0");
    t.dataset.bravuraDyn = "1";
    n++;
  }
  return n;
}
// 線條粗細照 Bravura / SMuFL 的建議值(1 格 = 10 單位):譜線 0.13 格、符桿 0.12、加線 0.16、細小節線 0.16
// (OSMD:譜線 0.10、符桿 0.15、加線 0.10、細小節線 0.13)。譜線太細、符桿太粗,是舊字型時代 VexFlow 的預設;
// Henle/Bärenreiter 等印刷樂譜也是譜線比符桿粗。只改畫好的線寬,位置不動(細小節線往左右各加寬一半)。鼓譜照原樣
const LINE_WEIGHTS = { on: true, staff: 1.3, stemMul: 0.8, ledger: 1.6, barline: 1.6 };
function engraveLineWeights(root){
  if (!LINE_WEIGHTS.on) return 0;
  const svg = (root || $("score")).querySelector("svg");
  if (!svg) return 0;
  // 鼓譜也換(使用者 2026-12:共用記號鼓譜也用 Bravura;X 符頭等鼓特有的照舊,記譜規則不動)
  let n = 0;
  const L = LINE_WEIGHTS;
  for (const p of svg.querySelectorAll('.vf-measure > path[fill="none"][stroke-width="1"]')) {
    if (!/^M[\d.\-e]+ ([\d.\-e]+)L[\d.\-e]+ \1$/.test(p.getAttribute("d") || "")) continue;   // 水平的譜線
    p.setAttribute("stroke-width", L.staff); n++;
  }
  for (const p of svg.querySelectorAll(".vf-stem path, path.vf-stem")) {
    if (p.dataset.lw) continue;
    const w = parseFloat(p.getAttribute("stroke-width"));
    if (w > 0) { p.setAttribute("stroke-width", (w * L.stemMul).toFixed(2)); p.dataset.lw = "1"; n++; }
  }
  for (const p of svg.querySelectorAll('.vf-ledgers > path[fill="none"]')) { p.setAttribute("stroke-width", L.ledger); n++; }
  // 細小節線:實心 rect,寬 1 + 外框 0.3(畫出來 1.3)
  for (const r of svg.querySelectorAll('.vf-measure > rect[fill="#000000"], .vf-connector > rect[fill="#000000"]')) {
    if (r.dataset.lw) continue;
    const w = parseFloat(r.getAttribute("width")), sw = parseFloat(r.getAttribute("stroke-width")) || 0;
    if (!(w > 0.5 && w < 1.5) || !(parseFloat(r.getAttribute("height")) > 15)) continue;
    const nw = L.barline - sw, x = parseFloat(r.getAttribute("x"));
    r.setAttribute("x", (x - (nw - w) / 2).toFixed(3)); r.setAttribute("width", nw.toFixed(3)); r.dataset.lw = "1"; n++;
  }
  n += engraveHeavyBarlines(svg);
  return n;
}
// 終止線與反覆記號的粗線(2026-12,使用者:「改」):OSMD 的粗線 0.33 格、跟細線只隔約 0.16 格,end 反覆的點離細線 0.09 格,
// 跟 Bravura 符頭放在一起顯得單薄擠。照 Bravura / SMuFL engravingDefaults:粗線 0.5 格(thickBarlineThickness)、
// 粗細兩線間隔 0.4 格(barlineSeparation)、反覆點離細線 0.16 格(repeatBarlineDotSeparation)。
// 粗線外側(譜表結尾/開頭那邊)不動,往細線那側加粗;細線與反覆點跟著往音符那側移。跨譜表的連接線(vf-connector)照同一套
const HEAVY_BARLINE = { on: true, thick: 5, sep: 4, dotSep: 1.6 };
function engraveHeavyBarlines(svg){
  if (!HEAVY_BARLINE.on) return 0;
  const H = HEAVY_BARLINE;
  const rects = [...svg.querySelectorAll('.vf-measure > rect[fill="#000000"], .vf-connector > rect[fill="#000000"]')]
    .map(r => ({ r, x: +r.getAttribute("x"), y: +r.getAttribute("y"), w: +r.getAttribute("width"), h: +r.getAttribute("height"), sw: parseFloat(r.getAttribute("stroke-width")) || 0 }))
    .filter(o => o.h > 15 && o.w > 0 && o.w < 12);
  let dots = null;
  const getDots = () => dots || (dots = [...svg.querySelectorAll(".vf-measure > path")].filter(p => /A/.test(p.getAttribute("d") || "") && !p.dataset.hb)
    .map(p => { try { const b = p.getBBox(); return { p, l: b.x, r: b.x + b.width, cy: b.y + b.height / 2, rad: b.width / 2 }; } catch (e) { return null; } }).filter(Boolean));
  let ink = null;   // 音符那側的東西(符頭、符桿、符尾旗、臨時記號/附點、休止符),細線與反覆點往內移不能碰到
  const getInk = () => ink || (ink = [...svg.querySelectorAll(".vf-stavenote path, .vf-notehead path, .vf-modifiers path, .vf-stem path, .vf-flag path, .vf-beam path, .vf-keysignature path, .vf-timesignature path, .vf-clef path")]
    .filter(p => p.getAttribute("fill") !== "#00000000")
    .map(p => { try { const b = p.getBBox(); const m = (p.getAttribute("transform") || "").match(/translate\(([-\d.]+)/); const dx = m ? +m[1] : 0;
      return { l: b.x + dx, r: b.x + b.width + dx, t: b.y, u: b.y + b.height }; } catch (e) { return null; } }).filter(Boolean));
  // 先每條粗線各自量(細線、反覆點、離音符多遠),同一個位置(各譜表 + 跨譜表連接線)用同一組數字,上下才對齊。
  // 三種:結尾型(細 粗,粗線右緣不動)、開頭型(粗 細,左緣不動)、前後反覆連在一起(細 粗 細,粗線中心不動、兩邊各加粗一半)
  const items = [];
  for (const T of rects) {
    if (!(T.w > 2) || T.r.dataset.hb) continue;
    const tl = T.x - T.sw / 2, tr = T.x + T.w + T.sw / 2;   // 看得到的左右緣
    // 同一高度、在旁邊(不是被粗線蓋住的前一小節小節線)的細線
    const thin = rects.filter(o => o !== T && o.w < 2 && Math.abs(o.y - T.y) < 0.5 && Math.abs(o.h - T.h) < 0.5)
      .map(o => ({ o, l: o.x - o.sw / 2, r: o.x + o.w + o.sw / 2 }));
    const L = thin.filter(t => t.r <= tl + 0.2 && tl - t.r < 6), Rt = thin.filter(t => t.l >= tr - 0.2 && t.l - tr < 6);
    if (L.length > 1 || Rt.length > 1 || (!L.length && !Rt.length)) continue;
    const mode = L.length && Rt.length ? "both" : L.length ? "end" : "begin";
    const anchor = mode === "both" ? (tl + tr) / 2 : mode === "end" ? tr : tl;
    const sides = [];
    for (const [t, dir] of [[L[0], -1], [Rt[0], 1]]) {
      if (!t) continue;
      const U = x => (x - anchor) * dir;                // 離基準多遠,往音符那側變大
      const dots = getDots().filter(d => !d.p.dataset.hb && d.cy >= T.y && d.cy <= T.y + T.h)
        .filter(d => { const g = dir < 0 ? t.l - d.r : d.l - t.r; return g > -0.5 && g < 8; });
      const inner0 = dots.length ? Math.max(...dots.map(d => Math.max(U(d.l), U(d.r)))) : Math.max(U(t.l), U(t.r));
      let limit = Infinity;   // 最近的音符那側東西(這條線的高度範圍、目前最內側之外)
      for (const b of getInk()) {
        if (b.u < T.y || b.t > T.y + T.h) continue;
        const near = Math.min(U(b.l), U(b.r));
        if (near >= inner0 - 0.5) limit = Math.min(limit, near);
      }
      sides.push({ t, dir, dots, room: limit - 2,   // 至少留 0.2 格
        sep0: dir < 0 ? tl - t.r : t.l - tr, thinW: t.r - t.l,
        dotW: dots.length ? Math.max(...dots.map(d => d.r - d.l)) : 0,
        dotSep0: dots.length ? Math.min(...dots.map(d => dir < 0 ? t.l - d.r : d.l - t.r)) : Infinity });
    }
    items.push({ T, mode, anchor, tw0: tr - tl, sides });
  }
  let n = 0;
  const done = new Set();
  for (const it of items) {
    if (done.has(it)) continue;
    const grp = items.filter(o => !done.has(o) && o.mode === it.mode && Math.abs(o.anchor - it.anchor) < 0.6);
    grp.forEach(o => done.add(o));
    const sides = grp.flatMap(o => o.sides);
    const half = it.mode === "both" ? 0.5 : 1;            // 粗線往這一側伸出多少(兩邊都有細線時各一半)
    const tw0 = Math.min(...grp.map(o => o.tw0)), sep0 = Math.min(...sides.map(o => o.sep0)), dotSep0 = Math.min(...sides.map(o => o.dotSep0));
    let tw = H.thick, sep = H.sep, dsep = H.dotSep;
    const short = () => Math.max(...sides.map(o => tw * half + sep + o.thinW + (o.dots.length ? dsep + o.dotW : 0) - o.room));
    if (short() > 0) sep = Math.max(Math.min(sep0, H.sep), sep - short());                 // 空間不夠:先縮兩線間隔
    if (short() > 0) tw = Math.max(Math.min(tw0, H.thick), tw - short() / half);           // 再縮粗線
    if (short() > 0 && sides.some(o => o.dots.length)) dsep = Math.max(Math.min(dotSep0, H.dotSep), dsep - short());
    for (const o of grp) {
      const { T, anchor } = o;
      const l = it.mode === "both" ? anchor - tw / 2 : it.mode === "end" ? anchor - tw : anchor;
      T.r.setAttribute("x", (l + T.sw / 2).toFixed(3));
      T.r.setAttribute("width", (tw - T.sw).toFixed(3)); T.r.dataset.hb = "1";
      for (const sd of o.sides) {
        const { t, dir } = sd;
        const edge = anchor + dir * (tw * half + sep);   // 細線靠粗線那側
        const shift = dir < 0 ? edge - t.r : edge - t.l;
        if (!t.o.r.dataset.hb) { t.o.r.setAttribute("x", (t.o.x + shift).toFixed(3)); t.o.r.dataset.hb = "1"; }
        const nl = t.l + shift, nr = t.r + shift;
        for (const d of sd.dots) {
          if (d.p.dataset.hb) continue;
          const dx = dir < 0 ? (nl - dsep) - d.r : (nr + dsep) - d.l;
          d.p.setAttribute("transform", `translate(${dx.toFixed(3)} 0)`); d.p.dataset.hb = "1";
        }
      }
      n++;
    }
  }
  // 雙細線(段落結束 ‖):OSMD 兩條只隔 0.14 格,跟上面 0.4 格不一致。右邊那條不動,左邊那條往音符那側移到隔 0.4 格(空間不夠就少移)
  const thins = rects.filter(o => o.w < 2 && !o.r.dataset.hb).map(o => ({ o, l: o.x - o.sw / 2, r: o.x + o.w + o.sw / 2 }));
  const pairs = [];
  for (const b2 of thins) {
    const a2 = thins.filter(o => o !== b2 && Math.abs(o.o.y - b2.o.y) < 0.5 && Math.abs(o.o.h - b2.o.h) < 0.5 && b2.l - o.r > 0.2 && b2.l - o.r < 3);
    if (a2.length !== 1) continue;
    if (rects.some(o => o.w > 2 && Math.abs(o.y - b2.o.y) < 0.5 && o.x < b2.r + 6 && o.x + o.w > a2[0].l - 6)) continue;
    const A = a2[0];
    let limit = Infinity;
    for (const k of getInk()) {
      if (k.u < b2.o.y || k.t > b2.o.y + b2.o.h) continue;
      if (k.r <= A.l + 0.5) limit = Math.min(limit, A.l - k.r);
    }
    pairs.push({ A, B: b2, gap0: b2.l - A.r, room: limit - 2 });
  }
  const pdone = new Set();
  for (const pr of pairs) {
    if (pdone.has(pr)) continue;
    const grp = pairs.filter(o => !pdone.has(o) && Math.abs(o.B.l - pr.B.l) < 0.6);
    grp.forEach(o => pdone.add(o));
    const room = Math.max(0, Math.min(...grp.map(o => o.room)));
    for (const o of grp) {
      const sh = Math.max((o.B.l - H.sep) - o.A.r, -room);   // 往左(音符那側)移,最多移到離音符 0.2 格
      if (!(sh < -0.05)) continue;
      o.A.o.r.setAttribute("x", (o.A.o.x + sh).toFixed(3)); o.A.o.r.dataset.hb = "1"; o.B.o.r.dataset.hb = "1";
      n++;
    }
  }
  return n;
}
// 鋼琴/合奏的大括號換成 Bravura(brace,U+E000):舊的是 VexFlow 手畫的曲線,粗細均勻、兩端鈍;Bravura 中間尖、兩端細。
// 照舊大括號的高度等比例放大(1 格 = 250 字型單位,高 997),右緣對齊舊的右緣
const BRAVURA_BRACE_D = "M20 498C49 516 82 587 82 646C82 651 82 657 81 662C74 722 44 815 44 869C44 921 67 971 72 980C75 986 77 987 77 990C77 993 74 997 71 997C69 997 67 995 63 990C41 963 14 905 14 805C14 706 49 666 49 603C49 556 30 530 2 498C20 478 49 462 49 397C49 327 14 265 14 192C14 92 41 34 63 6C67 1 69 0 71 0C74 0 77 3 77 6C77 9 76 11 72 17C67 25 44 75 44 128C44 181 74 275 81 334C82 339 82 344 82 350C82 409 49 480 20 498Z";
function bravuraBrace(svg){
  let n = 0;
  for (const p of svg.querySelectorAll(".vf-brace path")) {
    if (p.dataset.bravura) continue;
    let b; try { b = p.getBBox(); } catch (e) { continue; }
    if (!(b.height > 20)) continue;
    const s = b.height / 997, R = b.x + b.width, B = b.y + b.height;
    const nums = BRAVURA_BRACE_D.match(/-?[\d.]+|[A-Za-z]/g);
    let out = "", k = 0;
    for (const tok of nums) {
      if (/[A-Za-z]/.test(tok)) { out += tok; k = 0; continue; }
      const v = +tok;
      out += (k % 2 === 0 ? (R - (82 - v) * s) : (B - v * s)).toFixed(2) + (k % 2 === 0 ? " " : " ");
      k++;
    }
    p.setAttribute("d", out.trim());
    p.setAttribute("stroke", "none");
    p.dataset.bravura = "brace";
    n++;
  }
  return n;
}
// 延音線照長度決定高度(使用者 2026-12:「確認音符形狀跟排版符合專業樂譜」):VexFlow 的 StaveTie
// 不管多長外緣都拱 0.6 格(二次曲線),相鄰兩個短音之間只有 1.4 格寬的延音線變成尖尖的小帽子。
// 改成三次曲線(控制點在兩端往內 25%,中段平、兩端圓)+ 高度照長度:外緣 0.25 + 0.075×長度 格,
// 0.33~0.6 格(4.7 格以上跟以前一樣高),中間粗 0.2 格(跟以前一樣)。只改畫好的路徑。
const TIE_SHAPE = { on: true, base: 0.25, per: 0.075, min: 0.33, max: 0.6, thick: 0.2, inset: 0.25 };
function reshapeTies(root){
  if (!TIE_SHAPE.on) return 0;
  const r = root || document.getElementById("score"); if (!r) return 0;
  const okShape = /^\s*M[^A-Za-z]+Q[^A-Za-z]+Q[^A-Za-z]+Z\s*$/;
  let n = 0;
  for (const p of r.querySelectorAll(".vf-stavetie path")) {
    if (p.dataset.tieShape) continue;
    const d = p.getAttribute("d") || ""; if (!okShape.test(d)) continue;
    const v = (d.match(/-?\d*\.?\d+(?:e-?\d+)?/gi) || []).map(Number); if (v.length !== 10 || v.some(x => !isFinite(x))) continue;
    const [x0, y0, , c1y, x1, y1, , c2y] = v;
    const L = Math.abs(x1 - x0); if (!(L > 0)) continue;
    const mid = (y0 + y1) / 2, dir = Math.sign(c1y - mid) || Math.sign(c2y - mid) || -1;
    const sp = 10, H = Math.min(TIE_SHAPE.max, Math.max(TIE_SHAPE.min, TIE_SHAPE.base + TIE_SHAPE.per * L / sp)) * sp;
    const hIn = H - TIE_SHAPE.thick * sp, k = 1 / 0.75;        // 三次曲線中點 = 0.75 × 控制點高度
    const ax = x0 + (x1 - x0) * TIE_SHAPE.inset, bx = x1 - (x1 - x0) * TIE_SHAPE.inset;
    const f = (t) => +t.toFixed(3);
    const yo = (y) => f(y + dir * H * k), yi = (y) => f(y + dir * hIn * k);
    p.setAttribute("d", `M${f(x0)} ${f(y0)}C${f(ax)} ${yi(y0)} ${f(bx)} ${yi(y1)} ${f(x1)} ${f(y1)}C${f(bx)} ${yo(y1)} ${f(ax)} ${yo(y0)} ${f(x0)} ${f(y0)}Z`);
    p.dataset.tieShape = "1"; n++;
  }
  return n;
}
// 速度記號「♩ = 56」(2026-12 專業排版檢查):VexFlow 的 StaveTempo 把「 = 56」緊貼在音符符桿後面(看起來是「♩= 56」),
// 一般樂譜等號兩邊各空一格。畫完把數字那段往右挪 TEMPO_GAP 格。
const TEMPO_GAP = 0.35;
function spaceTempoMarks(root){
  const r = root || document.getElementById("score"); if (!r) return 0;
  let n = 0;
  for (const t of r.querySelectorAll(".vf-bpm text")) {
    if (t.dataset.tempoGap) continue;
    const x = parseFloat(t.getAttribute("x")); if (!isFinite(x)) continue;
    t.setAttribute("x", +(x + TEMPO_GAP * 10).toFixed(3)); t.dataset.tempoGap = "1"; n++;
  }
  return n;
}
/* 速度文字與節拍器記號放同一行(使用者 2026-12:「兩個都改好」——專業排版檢查時發現 Clementi 小奏鳴曲「♩ = 156」疊在「Allegro」上面一層):
   印刷慣例(Gould《Behind Bars》、Henle/Bärenreiter)是一行「**Allegro** ♩ = 156」。OSMD 把速度文字(粗體 <words>)與 <metronome> 畫成
   兩個東西、上下疊。畫完後:每個節拍器記號(.vf-stavetempo)找上下相鄰(間距 ≤ TEMPO_INLINE.gapY 格;〈The Entertainer〉「Not fast」與「♩ = 72」差 3 格)、左右有重疊的粗體文字,
   把節拍器記號移到文字右邊 TEMPO_INLINE.gapX 格、等號後的數字跟文字同一條底線;移過去會碰到東西就照原位。 */
const TEMPO_INLINE = { on: true, gapX: 0.8, gapY: 4, pad: 0.2 };
function inlineTempoMarks(root){
  if (!TEMPO_INLINE.on) return 0;
  try {
    const svg = (root || $("score")).querySelector("svg"); if (!svg) return 0;
    const tr = el => { let x = 0, y = 0; for (let e = el; e && e !== svg; e = e.parentNode) { const m = /translate\(\s*([-\d.]+)[ ,]+([-\d.]+)/.exec((e.getAttribute && e.getAttribute("transform")) || ""); if (m) { x += +m[1]; y += +m[2]; } } return [x, y]; };
    const box = el => { const b = el.getBBox(), t = tr(el); return { x: b.x + t[0], y: b.y + t[1], w: b.width, h: b.height }; };
    const hit = (a, b) => !(a.x > b.x + b.w || a.x + a.w < b.x || a.y > b.y + b.h || a.y + a.h < b.y);
    let n = 0;
    for (const g of svg.querySelectorAll(".vf-stavetempo")) {
      if (g.dataset.tempoInline || g.getAttribute("transform")) continue;
      const bpm = g.querySelector(".vf-bpm text"); if (!bpm) continue;
      const G = box(g);
      // 粗體文字:不是力度、不是段落記號、不是小節號
      let best = null;
      for (const t of svg.querySelectorAll("text")) {
        if (g.contains(t) || !/bold/i.test(t.getAttribute("font-weight") || "") || /italic/i.test(t.getAttribute("font-style") || "")) continue;
        if (t.closest(".ss-reh") || !/[A-Za-z\u00C0-\u024F\u3040-\u30FF\u4E00-\u9FFF]{2}/.test(t.textContent)) continue;
        const B = box(t);
        if (B.x > G.x + G.w || B.x + B.w < G.x - 20) continue;   // 左右要重疊(或差 2 格內)
        const gap = B.y >= G.y ? B.y - (G.y + G.h) : G.y - (B.y + B.h);
        if (gap > TEMPO_INLINE.gapY * 10 || gap < -G.h * 0.5) continue;
        if (!best || Math.abs(B.x - G.x) < Math.abs(best.B.x - G.x)) best = { t, B };
      }
      if (!best) continue;
      const tb = parseFloat(best.t.getAttribute("y")) + tr(best.t)[1], bb = parseFloat(bpm.getAttribute("y")) + tr(bpm)[1];
      if (!isFinite(tb) || !isFinite(bb)) continue;
      const dx = best.B.x + best.B.w + TEMPO_INLINE.gapX * 10 - G.x, dy = tb - bb;
      const R = { x: G.x + dx - TEMPO_INLINE.pad * 10, y: G.y + dy - TEMPO_INLINE.pad * 10, w: G.w + TEMPO_INLINE.pad * 20, h: G.h + TEMPO_INLINE.pad * 20 };
      let ok = true;
      for (const el of svg.querySelectorAll("path, text, rect, line, polygon, polyline, ellipse, circle")) {
        if (g.contains(el) || el === best.t || best.t.parentNode === el) continue;
        let b; try { b = box(el); } catch (e) { continue; }
        if (!b.w && !b.h) continue;
        if (b.h < 1.6 && b.w > 40) continue;   // 譜線
        if (el.tagName.toLowerCase() === "text") { b = { x: b.x, y: b.y + b.h * 0.22, w: b.w, h: b.h * 0.6 }; }
        if (hit(R, b)) { ok = false; break; }
      }
      if (!ok) continue;
      g.setAttribute("transform", `translate(${dx.toFixed(2)} ${dy.toFixed(2)})`);
      g.dataset.tempoInline = "1"; n++;
    }
    return n;
  } catch (e) { console.warn("inlineTempoMarks", e); return 0; }
}
/* 兩個聲部相差二度的符頭錯開(VOICE_SECOND / offsetVoiceSeconds,使用者 2026-12「做 1-3」,專業排版檢查時發現):同一譜表同一時間,
   符桿朝上的聲部比符桿朝下的聲部高一個二度時,兩個符頭疊在一起(蕭邦 Op.10-4 第 45 小節)。
   印刷慣例(Gould《Behind Bars》):上面的音放在右邊、下面的音放在左邊,兩個符頭並排。OSMD(VexFlow)沒有錯開。
   畫完後:優先把符桿朝上那個音整組(符頭、符桿、旗、附點)往右移一個符頭寬;它有符尾連線或升降記號(移過去會壓到另一個符頭)時改把
   下面那個往左移;它也有符尾連線或附點時不動。移過去會碰到別的音符就不動。鼓譜不套用(鼓譜照原檔)。 */
const VOICE_SECOND = { on: true };
function offsetVoiceSeconds(o, root){
  if (!VOICE_SECOND.on) return 0;
  try {
    const svg = (root || $("score")).querySelector("svg");
    if (!svg || !o || !o.GraphicSheet) return 0;
    if (/<sign>\s*percussion/.test(typeof lastRenderedXml === "string" ? lastRenderedXml : "")) return 0;   // 鼓譜照原檔
    const el = sn => sn && sn.attrs && svg.querySelector("#vf-" + CSS.escape(sn.attrs.id));
    const hasMod = (sn, cat) => (sn.modifiers || []).some(m => m.getCategory && m.getCategory() === cat);
    const headBoxes = g => [...g.querySelectorAll(".vf-notehead path")].map(p => p.getBBox());
    const allHeads = [...svg.querySelectorAll(".vf-stavenote")].map(g => ({ g, B: headBoxes(g) }));
    let n = 0;
    for (const row of o.GraphicSheet.MeasureList) for (const gm of row || []) {
      if (!gm || !gm.staffEntries) continue;
      for (const se of gm.staffEntries) {
        const vs = (se.graphicalVoiceEntries || []).map(ve => ve.notes && ve.notes[0] && ve.notes[0].vfnote && ve.notes[0].vfnote[0]).filter(sn => sn && sn.getKeyProps && !(sn.isRest && sn.isRest()) && (!sn.getCategory || sn.getCategory() === "stavenotes"));
        if (vs.length < 2) continue;
        for (const up of vs) for (const dn of vs) {
          if (up === dn || up.getStemDirection() !== 1 || dn.getStemDirection() !== -1) continue;
          const lowUp = Math.min(...up.getKeyProps().map(k => k.line)), highDn = Math.max(...dn.getKeyProps().map(k => k.line));
          if (Math.abs(lowUp - highDn - 0.5) > 1e-6) continue;   // 只處理二度
          const gu = el(up), gd = el(dn); if (!gu || !gd || gu.getAttribute("transform") || gd.getAttribute("transform")) continue;
          const hu = headBoxes(gu), hd = headBoxes(gd); if (!hu.length || !hd.length) continue;
          const xu = Math.min(...hu.map(b => b.x)), xd = Math.min(...hd.map(b => b.x)), w = Math.max(...hd.map(b => b.width), ...hu.map(b => b.width));
          if (Math.abs(xu - xd) > w * 0.5) continue;   // 已經錯開
          const canUp = !up.beam && !hasMod(up, "accidentals");
          const canDn = !dn.beam && !hasMod(dn, "dots");
          const tries = []; if (canUp) tries.push([gu, hu, xd + w - xu]); if (canDn) tries.push([gd, hd, xu - w - xd]);
          for (const [g, H, dx] of tries) {
            const moved = H.map(b => ({ l: b.x + dx + 0.3, r: b.x + b.width + dx - 0.3, t: b.y + 0.3, b: b.y + b.height - 0.3 }));
            const hit = allHeads.some(A => A.g !== gu && A.g !== gd && A.B.some(b => moved.some(m => m.l < b.x + b.width && b.x < m.r && m.t < b.y + b.height && b.y < m.b)));
            if (hit) continue;
            g.setAttribute("transform", `translate(${dx.toFixed(2)} 0)`); g.dataset.voiceSecond = "1"; n++; break;
          }
        }
      }
    }
    return n;
  } catch (e) { console.warn("offsetVoiceSeconds", e); return 0; }
}
/* 倚音圓滑線不穿過別的符頭(GRACE_SLUR / fixGraceSlurs,使用者 2026-12「做 1-3」,專業排版檢查時發現):VexFlow 的倚音圓滑線
   從倚音左緣畫到主音右邊再過去一點、固定往下彎,主音底下緊貼著另一個聲部的音時(莫札特〈紫羅蘭〉第 4/9/11 小節:左手 B3 下面 G3)
   圓滑線從那個符頭中間穿過。印刷慣例(Gould):倚音圓滑線很短,從倚音符頭下方(符桿朝上時)接到主音符頭的左下方或左邊。
   畫完後:倚音圓滑線碰到「倚音與主音以外」的符頭時,改從倚音符頭下緣中間接到 ① 主音符頭左下 ② 主音符頭左邊中間,
   拱高從 GRACE_SLUR.heights 大的試到小的,第一個不碰任何別的符頭的就用;都不行照原樣。沒有碰到的倚音圓滑線不動。鼓譜不套用。 */
const GRACE_SLUR = { on: true, heights: [4, 3.5, 3, 2.5, 2, 1.5], thick: 1.6, gap: 1.2, pad: 0.6 };
function fixGraceSlurs(root){
  if (!GRACE_SLUR.on) return 0;
  try {
    const svg = (root || $("score")).querySelector("svg"); if (!svg) return 0;
    if (/<sign>\s*percussion/.test(typeof lastRenderedXml === "string" ? lastRenderedXml : "")) return 0;
    const ties = [...svg.querySelectorAll(".vf-stavetie path")]; if (!ties.length) return 0;
    const base = svg.getCTM(); const inv = base ? base.inverse() : null;
    const boxOf = el => { const b = el.getBBox(); let m = null; try { const c = el.getCTM(); m = inv && c ? inv.multiply(c) : null; } catch (e) {}
      if (!m) return { l: b.x, t: b.y, r: b.x + b.width, b: b.y + b.height };
      const p = new DOMPoint(b.x, b.y).matrixTransform(m), q = new DOMPoint(b.x + b.width, b.y + b.height).matrixTransform(m);
      return { l: Math.min(p.x, q.x), t: Math.min(p.y, q.y), r: Math.max(p.x, q.x), b: Math.max(p.y, q.y) }; };
    const heads = [...svg.querySelectorAll(".vf-notehead path")].map(el => Object.assign(boxOf(el), { el })).filter(h => h.r > h.l && h.b > h.t);
    if (heads.length < 3) return 0;
    const hs = heads.map(h => h.b - h.t).sort((a, b) => a - b), med = hs[hs.length >> 1];
    const isGrace = h => (h.b - h.t) < med * 0.8 && (h.r - h.l) < med * 1.1;
    const cub = (a, b, c, d, t) => { const u = 1 - t; return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d; };
    const hits = (pts, skip, pad) => heads.some(h => !skip.includes(h) && pts.some(([x, y]) => x > h.l + pad && x < h.r - pad && y > h.t + pad && y < h.b - pad));
    const f = t => +t.toFixed(3);
    let n = 0;
    for (const p of ties) {
      if (p.dataset.graceSlur) continue;
      const v = ((p.getAttribute("d") || "").match(/-?\d*\.?\d+(?:e-?\d+)?/gi) || []).map(Number);
      if (!/^\s*M[^A-Za-z]+C/.test(p.getAttribute("d") || "") || v.length < 8 || v.some(x => !isFinite(x))) continue;
      const P = [[v[0], v[1]], [v[2], v[3]], [v[4], v[5]], [v[6], v[7]]];
      const near = (pt, h) => pt[0] > h.l - 3 && pt[0] < h.r + 3 && pt[1] > h.t - 8 && pt[1] < h.b + 8;
      let G = null, gi = -1;
      for (const [i, pt] of [[0, P[0]], [1, P[3]]]) { const c = heads.find(h => isGrace(h) && near(pt, h)); if (c) { G = c; gi = i; break; } }
      if (!G) continue;
      const other = gi === 0 ? P[3] : P[0], gy = (G.t + G.b) / 2;
      const cand = heads.filter(h => h !== G && !isGrace(h) && h.l > G.r - 1 && h.l < Math.max(other[0], G.r) + 3);
      if (!cand.length) continue;
      const M = cand.reduce((a, h) => Math.abs((h.t + h.b) / 2 - gy) + (h.l - G.r) * 0.2 < Math.abs((a.t + a.b) / 2 - gy) + (a.l - G.r) * 0.2 ? h : a);
      const mid = (P[0][1] + P[3][1]) / 2, dir = Math.sign((P[1][1] + P[2][1]) / 2 - mid) || 1;
      const sample = Q => Array.from({ length: 25 }, (_, i) => [cub(Q[0][0], Q[1][0], Q[2][0], Q[3][0], i / 24), cub(Q[0][1], Q[1][1], Q[2][1], Q[3][1], i / 24)]);
      // 主音的符桿在圓滑線那一側(圓滑線在下、符桿朝下;在上、朝上):照印刷慣例接到符桿尾端,不穿過符桿
      let stem = null;
      try { const g = M.el.closest(".vf-stavenote"), se = g && g.querySelector(".vf-stem path"); if (se) { const b = boxOf(se); if (dir > 0 ? b.b > M.b + 5 : b.t < M.t - 5) stem = b; } } catch (e) {}
      const crossStem = Q => { if (!stem) return false; const sx = (stem.l + stem.r) / 2, pts = sample(Q);   // 線段跨過符桿那條直線、交點在符桿中段
        for (let i = 1; i < pts.length; i++) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; if ((x0 - sx) * (x1 - sx) > 0 || x0 === x1) continue;
          const y = y0 + (y1 - y0) * (sx - x0) / (x1 - x0); if (y > stem.t + 2 && y < stem.b - 2) return true; } return false; };
      const touchG = sample(P).some(([x, y]) => x > G.l + 1 && x < G.r - 1 && y > G.t + 1 && y < G.b - 1);   // 起點壓在倚音符頭上
      if (!hits(sample(P), [G, M], 0.5) && !crossStem(P) && !touchG) continue;     // 沒碰到別的符頭/主音符桿/倚音符頭:照原樣
      const S = [(G.l + G.r) / 2, dir > 0 ? G.b + GRACE_SLUR.gap : G.t - GRACE_SLUR.gap];
      const mcy = (M.t + M.b) / 2, mw = M.r - M.l;
      const ends = [[M.l + mw * 0.3, dir > 0 ? M.b + GRACE_SLUR.gap : M.t - GRACE_SLUR.gap], [M.l - GRACE_SLUR.gap, mcy + dir * 1.5]];
      if (stem) ends.unshift([stem.l - GRACE_SLUR.gap * 1.5, dir > 0 ? stem.b + GRACE_SLUR.gap : stem.t - GRACE_SLUR.gap]);
      let done = false;
      for (const E of ends) {
        if (E[0] - S[0] < 4) continue;
        for (const H of GRACE_SLUR.heights) {
          const k = 1 / 0.75, ax = S[0] + (E[0] - S[0]) * 0.25, bx = E[0] - (E[0] - S[0]) * 0.25;
          const yo = y => y + dir * H * k, yi = y => y + dir * (H - GRACE_SLUR.thick) * k;
          const outer = [S, [ax, yo(S[1])], [bx, yo(E[1])], E];
          if (hits(sample(outer), [G, M], -GRACE_SLUR.pad) || crossStem(outer)) continue;
          if (hits(sample(outer).slice(0, 22), [G], 0.3) ) continue;      // 不穿過主音本身(終點附近除外)
          p.setAttribute("d", `M${f(S[0])} ${f(S[1])}C${f(ax)} ${f(yi(S[1]))} ${f(bx)} ${f(yi(E[1]))} ${f(E[0])} ${f(E[1])}C${f(bx)} ${f(yo(E[1]))} ${f(ax)} ${f(yo(S[1]))} ${f(S[0])} ${f(S[1])}Z`);
          p.dataset.graceSlur = "1"; n++; done = true; break;
        }
        if (done) break;
      }
    }
    return n;
  } catch (e) { console.warn("fixGraceSlurs", e); return 0; }
}
/* 圓滑線外面的裝飾音記號(liftSlurOrnaments,跟 slurSnapEnds 一起):圓滑線端點拉回到有裝飾音記號(顫音、迴音…)的音旁邊之後,
   把那個音在圓滑線那一側的記號(含記號上的升降)整組往外移到離圓滑線 SLUR_ORN_GAP 格。 */
const SLUR_ORN_IDS = new Set(), SLUR_ORN_GAP = 0.4;
function liftSlurOrnaments(root){
  let n = 0;
  try {
    const svg = (root || $("score")).querySelector("svg"); if (!svg || !SLUR_ORN_IDS.size) return 0;
    const curves = [...svg.querySelectorAll(".vf-curve path")].map(p => { const b = p.getBBox(); return { p, b, pts: null }; });
    const ptsOf = c => { if (!c.pts) { const L = c.p.getTotalLength(), N = Math.max(40, Math.ceil(L / 2)); c.pts = Array.from({ length: N + 1 }, (_, i) => c.p.getPointAtLength(L * i / N)); } return c.pts; };
    for (const id of SLUR_ORN_IDS) {
      const g = svg.querySelector("#vf-" + CSS.escape(id)); if (!g) continue;
      const hb = [...g.querySelectorAll(".vf-notehead path")].map(p => p.getBBox()); if (!hb.length) continue;
      const ht = Math.min(...hb.map(b => b.y)), hbot = Math.max(...hb.map(b => b.y + b.height));
      const mods = [...g.querySelectorAll(".vf-modifiers path")].map(p => ({ p, b: p.getBBox() }));
      for (const up of [true, false]) {
        const side = mods.filter(m => up ? m.b.y + m.b.height < ht - 2 : m.b.y > hbot + 2);
        if (!side.length) continue;
        const l = Math.min(...side.map(m => m.b.x)) - 1, r = Math.max(...side.map(m => m.b.x + m.b.width)) + 1;
        const t = Math.min(...side.map(m => m.b.y)), bt = Math.max(...side.map(m => m.b.y + m.b.height));
        let lim = null;
        for (const c of curves) {
          if (c.b.x > r || c.b.x + c.b.width < l) continue;
          for (const q of ptsOf(c)) if (q.x >= l && q.x <= r && (up ? q.y < ht : q.y > hbot)) lim = lim == null ? q.y : (up ? Math.min(lim, q.y) : Math.max(lim, q.y));
        }
        if (lim == null) continue;
        const dy = up ? Math.min(0, lim - SLUR_ORN_GAP * 10 - bt) : Math.max(0, lim + SLUR_ORN_GAP * 10 - t);
        if (Math.abs(dy) < 0.05) continue;
        for (const m of side) m.p.setAttribute("transform", `translate(0 ${dy.toFixed(2)})`);
        n++;
      }
    }
  } catch (e) { console.warn("liftSlurOrnaments", e); }
  SLUR_ORN_IDS.clear();
  return n;
}
function extendLedgerLineStems(root){
  const svg = (root || $("score")).querySelector("svg");
  if (!svg) return;
  // 符尾(beam)的範圍要連高度一起比:以前只比 x,另一個譜表剛好有符尾經過的音(〈甲乙丙丁〉第 45 小節左手 A4,上面右手是十六分音符)
  // 被當成「屬於符尾」跳過,符桿沒有接到中線(使用者反映 2026-10)
  const beamBoxes = Array.from(svg.querySelectorAll(".vf-beam")).map(b => b.getBBox());
  const onBeam = (x, tip) => beamBoxes.some(bb => x >= bb.x - 2 && x <= bb.x + bb.width + 2 && tip >= bb.y - 3 && tip <= bb.y + bb.height + 3);
  for (const staffGroup of Array.from(svg.querySelectorAll(".staffline"))) {
    // 這個staffline底下所有量測用的5條譜線是「水平、貫穿整個系統寬度」的path,
    // 用這個特徵跟同樣是水平線但很短的加線(ledger line,只有音符頭寬度)區分開來,
    // 不然加線會被誤認成譜線,把整個譜表範圍越算越大
    const linePaths = Array.from(staffGroup.querySelectorAll("path")).filter(p => {
      const d = p.getAttribute("d") || "";
      const m = d.match(/^M([\d.]+) ([\d.]+)L([\d.]+) ([\d.]+)$/);
      if (!m) return false;
      const [, x1, y1, x2, y2] = m.map(Number);
      return Math.abs(y1 - y2) < 0.01 && Math.abs(x2 - x1) > 40; // 加線通常只有10~20寬,譜線遠寬於此
    });
    if (linePaths.length < 2) continue;
    const ys = linePaths.map(p => parseFloat(p.getAttribute("d").match(/^M[\d.]+ ([\d.]+)/)[1]));
    const topY = Math.min(...ys), bottomY = Math.max(...ys);
    const middleY = (topY + bottomY) / 2;
    const halfGap = (bottomY - topY) / 8; // 5條線4個間隔,取半個間隔當「還在譜表內」的容許範圍
    for (const sn of Array.from(staffGroup.querySelectorAll(".vf-stavenote"))) {
      const stemPath = sn.querySelector(".vf-stem path");
      if (!stemPath) continue;
      const m = (stemPath.getAttribute("d") || "").match(/^M([\d.]+) ([\d.]+)L[\d.]+ ([\d.]+)$/);
      if (!m) continue;
      const heads = Array.from(sn.querySelectorAll(".vf-notehead")).map(h => { const bb = h.getBBox(); return bb.y + bb.height / 2; });
      if (!heads.length) continue;
      const x = parseFloat(m[1]), y0 = parseFloat(m[2]), y1 = parseFloat(m[3]);
      const hMid = (Math.min(...heads) + Math.max(...heads)) / 2;
      const tipIs1 = Math.abs(y1 - hMid) >= Math.abs(y0 - hMid), tipY = tipIs1 ? y1 : y0;
      const up = tipY < hMid;
      // 離符桿尾端最近的符頭(和弦也算,以前和弦整個跳過):它在譜表外(有加線)時,符桿要接到中線
      const near = up ? Math.min(...heads) : Math.max(...heads);
      const hasLedger = near < topY - halfGap || near > bottomY + halfGap;
      if (!hasLedger) continue;
      // 只延長「往中線方向」而且還沒到中線的符桿。往譜表外的符桿(下加線的音符桿朝下、上加線的朝上)不動——
      // 以前不分方向一律接到中線,朝下的符桿被翻成往上、接在符頭左側(使用者反映鼓譜踏板 hi-hat,2026-10)
      if ((tipY - near) * (middleY - near) <= 0 || Math.abs(tipY - near) >= Math.abs(middleY - near)) continue;
      if (onBeam(x, tipY)) continue; // 屬於符尾,跳過避免弄亂角度
      stemPath.setAttribute("d", tipIs1 ? `M${x} ${y0}L${x} ${middleY}` : `M${x} ${middleY}L${x} ${y1}`);
      // 單音的符尾旗(八分/十六分音符)跟著符桿尾端移動
      const flag = sn.querySelector(".vf-flag");
      if (flag) { const dy = middleY - tipY, t = flag.getAttribute("transform") || ""; flag.setAttribute("transform", `translate(0 ${dy.toFixed(2)}) ${t}`.trim()); }
    }
  }
}

/* ── 渲染 + 建立時間軸 ─────────────────────── */
/* 圓滑線拱形(使用者要求,2026-10:參考一般樂譜,高音譜與低音譜不要離太遠、不允許重疊、可以調圓滑線的拱形)。
   單行排版的上下距離取「整首最擠的一點」,量出來撐開距離的主要是圓滑線:關掉圓滑線時 莫札特 K331-3 15.4 → 7.5 格、
   蕭邦第一號敘事曲 35.4 → 22.6、德布西 15.1 → 11.2(一般樂譜約 6~10 格)。OSMD 先把兩端接在音符上、
   再用固定的切線角度決定控制點,長圓滑線常常拱得比「越過中間的音符」需要的高很多(莫札特第 121~124 小節
   低音譜一條跨 4 小節的圓滑線拱到低音譜上方 11 格)。這裡在 OSMD 算完之後把兩個控制點往兩端連線收:
   找出「整條線離中間所有東西(音符、符桿、加線、之前的圓滑線…,OSMD 的上/下輪廓線)至少 SLUR_FLAT.clear 格」
   的最小拱高,不比原本高、也不低於 min(SLUR_FLAT.minH, 寬度 × SLUR_FLAT.minRatio),再用新的曲線更新輪廓線。
   兩端各 SLUR_FLAT.endSkip 格內不檢查(端點本來就貼著音符)。不會跟任何東西重疊(檢查的就是 OSMD 用來排距離的輪廓線) */
const SLUR_FLAT = { clear: 0.6, minH: 1.2, minRatio: 0.2, endSkip: 1, minLen: 6, shapes: [0.25, 0.18, 0.12, 0.07] };
if (window.SLUR_FLAT_OVERRIDE) Object.assign(SLUR_FLAT, window.SLUR_FLAT_OVERRIDE);
/* 跨兩個譜表的琶音(使用者反映 2026-10:第 28 小節琶音從左手延伸到右手,網頁上左手那段不見了)。MuseScore 匯出跨譜表琶音時
   兩個譜表各寫一個 <arpeggiate>(編號不同),只有一個音的那一手 OSMD 不畫(VexFlow 的 Stroke 只畫兩個音以上的和弦)。
   這裡把「同一個時間點、另一個譜表也有琶音」的單音琶音接到那一條線上:畫的時候把線延長到單音那一手的符頭。
   兩個譜表都是和弦(各自兩個音以上)時照原檔分開畫 */
const crossArp = { single: new Map(), strokes: new Map() };
function installCrossStaffArpeggio(){
  const M = window.opensheetmusicdisplay && opensheetmusicdisplay.VexFlowMeasure;
  if (!M || !M.prototype.createArpeggio || M.prototype.__ssArp) return;
  const orig = M.prototype.createArpeggio;
  M.prototype.__ssArp = true;
  let patched = false;
  const patchDraw = st => {
    if (patched) return;
    patched = true;
    const P = Object.getPrototypeOf(st), draw = P.draw;
    P.draw = function(){
      const others = this.__ssArpOthers;
      if (!others || !others.length) return draw.call(this);
      const mc = this.getModifierContext(), prevAll = this.all_voices;
      // 畫右手時左手那一行的 stave 可能還沒定位(OSMD 畫到哪一小節才設座標),所以左手音的高度改用
      // 「相對自己譜表的位置 + 兩個譜表在 OSMD 版面上的距離」換算
      let myM, myY; try { myM = this.__ssArpMeasure; myY = this.note.stave.y; } catch (e) { return draw.call(this); }
      const fake = others.map(o => ({ getYs: () => { try {
        const dy = (o.measure.PositionAndShape.AbsolutePosition.y - myM.PositionAndShape.AbsolutePosition.y) * 10;
        const r = o.note.getYs().map(y => y - o.note.stave.y + myY + dy); return r;
      } catch (e) { return []; } } }));
      this.getModifierContext = () => ({ getModifiers: cat => mc.getModifiers(cat).concat(fake) });
      this.all_voices = true;
      try { return draw.call(this); }
      finally { delete this.getModifierContext; this.all_voices = prevAll; }
    };
  };
  const link = (st, rec) => { if (st.__ssArpStaff !== rec.staff) (st.__ssArpOthers || (st.__ssArpOthers = [])).push(rec); };
  M.prototype.createArpeggio = function(gve){
    orig.call(this, gve);
    try {
      if (!gve || !gve.parentVoiceEntry || !gve.parentVoiceEntry.Arpeggio || !gve.vfStaveNote || !gve.notes) return;
      const se = gve.parentStaffEntry;
      const key = this.MeasureNumber + "@" + se.getAbsoluteTimestamp().RealValue.toFixed(6);
      const staff = this.ParentStaff ? this.ParentStaff.idInMusicSheet : 0;
      if (gve.notes.length === 1) {
        const rec = { note: gve.vfStaveNote, staff, measure: this };
        (crossArp.single.get(key) || crossArp.single.set(key, []).get(key)).push(rec);
        for (const st of crossArp.strokes.get(key) || []) link(st, rec);
        return;
      }
      const st = (gve.vfStaveNote.modifiers || []).find(x => x && x.getCategory && x.getCategory() === "strokes");
      if (!st) return;
      st.__ssArpStaff = staff; st.__ssArpMeasure = this; patchDraw(st);
      (crossArp.strokes.get(key) || crossArp.strokes.set(key, []).get(key)).push(st);
      for (const r of crossArp.single.get(key) || []) link(st, r);
    } catch (e) {}
  };
}
/* 和弦名稱的升降記號用 ♭ ♯(使用者反映 2026-10:「Bbm6、Bbmaj7 的降記號沒有正確顯示」——OSMD 預設寫成英文字母 b、#)。
   OSMD 內建這組符號(resetChordAccidentalTexts 第二個參數),換了之後 m7♭5 這類名稱也要重建一次才會跟著換 */
function useMusicalChordAccidentals(R){
  installChordAddNames();
  try {
    if (!R || !R.ChordAccidentalTexts || typeof R.resetChordAccidentalTexts !== "function") return;
    R.resetChordAccidentalTexts(R.ChordAccidentalTexts, true);
    if (R.ChordSymbolLabelTexts && typeof R.resetChordSymbolLabelTexts === "function") R.resetChordSymbolLabelTexts(R.ChordSymbolLabelTexts);
  } catch (e) {}
}
/* 加音和弦照一般寫法(使用者反映 2026-12:樂譜寫 Fadd9,網頁顯示 F(9))。MusicXML 的加音是 <degree-type>add</degree-type>,
   OSMD 一律寫成括號 (9)——那是七和弦以上「延伸音」的寫法(C7(9)、Cmaj7(13))。三和弦(大、小、增、減、sus)上的加音改成:
   大三/sus → add9(Fadd9、E♭sus2add9 少見照寫)、小/增/減 → m(add9);sus 加 7 → 7sus4(F7sus4,MuseScore 匯出成 sus4 + add 7)。
   七和弦以上、有升降的加音(♭9、♯11)照 OSMD 原本的括號;只改顯示,播放/和聲分析讀原檔 */
function installChordAddNames(){
  const OS = window.opensheetmusicdisplay, C = OS && OS.ChordSymbolContainer, E = OS && OS.ChordSymbolEnum, D = OS && OS.ChordDegreeText;
  if (!C || !E || !D || typeof C.calculateChordText !== "function" || C.calculateChordText.__ssAdd) return;
  const orig = C.calculateChordText;
  const triad = new Set([E.major, E.minor, E.augmented, E.diminished, E.suspendedsecond, E.suspendedfourth]);
  const sus = new Set([E.suspendedsecond, E.suspendedfourth]);
  const wrapped = function(t, e, i){
    const s = orig.call(this, t, e, i);
    try {
      if (!t || t.NumeralText !== undefined || !triad.has(t.ChordKind)) return s;
      const adds = (t.ChordDegrees || []).filter(d => d && d.text === D.add);
      if (!adds.length) return s;
      const accNone = OS.AccidentalEnum ? OS.AccidentalEnum.NONE : undefined;
      const str = d => (d.alteration !== accNone && typeof t.getTextForAccidental === "function" ? t.getTextForAccidental(d.alteration) : "") + d.value;
      const paren = "(" + adds.map(str).join(",") + ")";
      const at = s.indexOf(paren);
      if (at < 0) return s;   // 被 OSMD 的自訂和弦名稱吃掉了,照原本
      const plain = adds.filter(d => d.alteration === accNone);
      // MusicXML represents a dominant suspended seventh as sus4 with an added flat seventh.
      if (sus.has(t.ChordKind) && adds.length===1 && /^[♭b]7$/.test(str(adds[0]))) {
        return s.slice(0,at).replace(/sus([24])$/, "7sus$1")+s.slice(at+paren.length);
      }
      if (plain.length !== adds.length) return s;   // 有升降的加音照括號
      let head = s.slice(0, at), rest = s.slice(at + paren.length), vals = plain.map(d => String(d.value));
      if (sus.has(t.ChordKind) && vals.includes("7")) {
        const lab = t.ChordKind === E.suspendedfourth ? "sus4" : "sus2";
        if (head.endsWith(lab)) { head = head.slice(0, -lab.length) + "7" + lab; vals = vals.filter(v => v !== "7"); }
      }
      if (!vals.length) return head + rest;
      const add = "add" + vals.join(",");
      return head + (t.ChordKind === E.major || sus.has(t.ChordKind) ? add : "(" + add + ")") + rest;
    } catch (err) { return s; }
  };
  wrapped.__ssAdd = true;
  C.calculateChordText = wrapped;
}
/* Guitar Pro 的和弦名稱照原字顯示(numeral-root text),一樣把根音/低音後面的 b、# 與 b5/#9 這類換成 ♭ ♯ */
function prettyChordName(name){
  return String(name || "")
    .replace(/^([A-G])b(?![a-z])/, "$1♭").replace(/^([A-G])bb/, "$1𝄫").replace(/^([A-G])b(?=m|M|\d|s|a|d|\+|\(|\/|$)/, "$1♭").replace(/^([A-G])#/, "$1♯")
    .replace(/\/([A-G])b/, "/$1♭").replace(/\/([A-G])#/, "/$1♯")
    .replace(/([(,\s]|\d)b(5|6|9|13)/g, "$1♭$2").replace(/([(,\s]|\d)#(5|9|11)/g, "$1♯$2");
}
/* 圓滑線端點貼回音符(使用者反映 2026-10:〈甲乙丙丁〉第 44 小節圓滑線接到跳音的地方,結尾沒有接在音符旁邊、掉到譜表第一線下面):
   OSMD(依上下輪廓擺放)有時把端點推到離自己的音好幾格遠(那個例子:C5 符頭底部 2.0 格,端點 5.3 格)。
   符桿朝另一邊(圓滑線在下、符桿朝上,或反過來)時,端點應該在符頭外 SLUR_SNAP.gap 格;符頭那一側有跳音/保持音/跳弓記號時
   放在記號外面(印刷慣例:跳音點在圓滑線裡面)。OSMD 的端點比這個位置遠 SLUR_SNAP.far 格以上才拉回;拉回後拱形照圓滑線拱形那套重算
   (離中間的音符至少 SLUR_FLAT.clear 格)。符桿朝圓滑線那邊的(端點本來就該在符桿尾端附近)不動 */
const SLUR_SNAP = { gap: 0.4, far: 0.8, art: { 6: 0.7, 7: 0.6, 8: 0.7, 9: 0.6, 2: 0.7 } };   // 記號佔的格數:staccato 6、staccatissimo 7、tenuto 8、spiccato 9、detached legato 2(OSMD ArticulationEnum)
function slurSnapEnds(gs){
  let moved = false;
  try {
    const below = gs.placement === 1, slur = gs.slur;   // PlacementEnum:Above 0、Below 1
    if (!slur) return false;
    const line = gs.staffEntries[0].parentMeasure.ParentStaffLine, sy = line.PositionAndShape.AbsolutePosition.y;
    const fix = (pt, note, ses) => {
      if (!pt || !note) return;
      let ve = null;
      for (const se of ses) for (const v of se.graphicalVoiceEntries) if (v.notes.some(n => n.sourceNote === note)) ve = v;
      if (!ve || ve.parentStaffEntry.parentMeasure.ParentStaffLine !== line) return;
      const stem = ve.parentVoiceEntry.StemDirection;   // StemDirectionType:Up 0、Down 1、None 2
      const stemSide = below ? stem === 1 : stem === 0;
      if (stemSide && !ve.parentVoiceEntry.OrnamentContainer) return;
      const ps = ve.PositionAndShape, top = ps.AbsolutePosition.y - sy + ps.BorderMarginTop, bot = ps.AbsolutePosition.y - sy + ps.BorderMarginBottom;
      if (!isFinite(top) || !isFinite(bot)) return;
      // 指法、裝飾音記號(顫音、迴音…)、不認得的演奏記號(延長記號等)在那一側時不拉回:OSMD 原本的端點已經讓開它們
      // (布拉姆斯小提琴協奏曲第 1 小節:拉回後壓到指法「4」)
      const pve = ve.parentVoiceEntry;
      if ((pve.TechnicalInstructions || []).length || ve.notes.some(n => n.sourceNote && n.sourceNote.Fingering)) return;
      // 裝飾音記號(顫音、迴音…)在那一側:照印刷慣例(Gould)圓滑線從音符旁邊開始、裝飾音記號放在圓滑線外面
      // (〈致克羅伊〉第 2 小節以前起點離音符 6 格)。輪廓線在這個音的範圍改成符頭,畫完 liftSlurOrnaments 把記號往外移
      let orn = null;
      if (pve.OrnamentContainer && /<sign>\s*percussion/.test(typeof lastRenderedXml === "string" ? lastRenderedXml : "")) return;   // 鼓譜照舊
      if (pve.OrnamentContainer) {
        const op = pve.OrnamentContainer.placement;              // 0 上、1 下,沒寫在上面
        if ((op === 1) === below) {
          let ht = Infinity, hb = -Infinity;
          for (const gn of ve.notes) { const q = gn.PositionAndShape; if (!q) continue; const y = q.AbsolutePosition.y - sy; ht = Math.min(ht, y + q.BorderMarginTop); hb = Math.max(hb, y + q.BorderMarginBottom); }
          const sn = ve.notes[0] && ve.notes[0].vfnote && ve.notes[0].vfnote[0];
          if (!isFinite(ht) || !sn || !sn.attrs) return;
          // 符桿在圓滑線那一側:端點在符桿尾端(沒有符尾連線的音,符桿長 3.5 格 = 符頭中心往外 3.5)
          if (stemSide) { if (sn.beam) return; orn = { ve, id: sn.attrs.id, v: below ? hb - 0.5 + 3.5 : ht + 0.5 - 3.5 }; }
          else orn = { ve, id: sn.attrs.id, v: below ? hb : ht };
        }
      }
      if (stemSide && !orn) return;
      let art = 0;
      for (const a of pve.Articulations || []) {
        const e = a.articulationEnum != null ? a.articulationEnum : a;
        const place = a.placement;   // 沒寫就是符頭那一側
        const onSide = place == null || place === 2 || place === (below ? 1 : 0);
        if (!onSide) continue;
        if (!SLUR_SNAP.art[e]) return;
        art = Math.max(art, SLUR_SNAP.art[e]);
      }
      const target = orn ? (below ? orn.v + SLUR_SNAP.gap + art : orn.v - SLUR_SNAP.gap - art) : (below ? bot + SLUR_SNAP.gap + art : top - SLUR_SNAP.gap - art);
      if (below ? pt.y > target + SLUR_SNAP.far : pt.y < target - SLUR_SNAP.far) { pt.y = target; moved = true; if (orn) (gs.__orn = gs.__orn || []).push(orn); }
    };
    fix(gs.bezierStartPt, slur.StartNote, [gs.staffEntries[0]]);
    fix(gs.bezierEndPt, slur.EndNote, [gs.staffEntries[gs.staffEntries.length - 1]]);
  } catch (e) { return false; }
  return moved;
}
function installSlurFlattening(){
  const G = window.opensheetmusicdisplay && opensheetmusicdisplay.GraphicalSlur;
  if (!G || !G.prototype.calculateCurve || G.prototype.__ssFlat) return;
  const orig = G.prototype.calculateCurve;
  G.prototype.__ssFlat = true;
  G.prototype.calculateCurve = function(rules){
    let line = null, x0i = 0, skyPre = null, botPre = null;
    try {
      const a = this.staffEntries[0], b = this.staffEntries[this.staffEntries.length - 1];
      line = a.parentMeasure.ParentStaffLine;
      const su = rules.SamplingUnit, n = line.SkyLine.length;
      const xa = a.parentMeasure.PositionAndShape.RelativePosition.x + a.PositionAndShape.RelativePosition.x - 6;
      const xb = b.parentMeasure.PositionAndShape.RelativePosition.x + b.parentMeasure.PositionAndShape.Size.width + 6;
      x0i = Math.max(0, Math.floor(xa * su));
      const x1i = Math.min(n, Math.ceil(xb * su) + 2);
      skyPre = line.SkyLine.slice(x0i, x1i); botPre = line.BottomLine.slice(x0i, x1i);
    } catch (e) { line = null; }
    orig.call(this, rules);
    if (!this.bezierStartPt || !this.bezierEndPt) return;
    // OSMD 本身的問題:起點跟終點在同一個位置(長度 0)時角度除以 0,控制點變 NaN,SVG 報錯(舒伯特 D.899-3 開踏板記號時)。
    // 控制點放回端點上(什麼都不畫),不報錯
    { const C = [this.bezierStartControlPt, this.bezierEndControlPt], E = [this.bezierStartPt, this.bezierEndPt];
      if (C.some(c => !c || !isFinite(c.x) || !isFinite(c.y))) {
        this.bezierStartControlPt = { x: E[0].x, y: E[0].y }; this.bezierEndControlPt = { x: E[1].x, y: E[1].y };
        return;
      } }
    const keep = [this.bezierStartPt, this.bezierStartControlPt, this.bezierEndControlPt, this.bezierEndPt].map(p => ({ x: p.x, y: p.y }));
    const moved = slurSnapEnds(this);
    if (!line) return;
    try {
      const P0 = this.bezierStartPt, P1 = this.bezierStartControlPt, P2 = this.bezierEndControlPt, P3 = this.bezierEndPt;
      const above = (P1.y + P2.y) / 2 < (P0.y + P3.y) / 2;
      const su = rules.SamplingUnit, arr = above ? line.SkyLine : line.BottomLine, pre = above ? skyPre : botPre;
      for (let i = 0; i < pre.length; i++) arr[x0i + i] = pre[i];             // 拿掉 OSMD 用原本曲線更新的輪廓
      // 曲線形狀:控制點 = 端點沿連線往內 a×長度、往外(圓滑線那一側)偏 H。a 小 = 兩端陡、中間平(長圓滑線的印刷慣例)
      const dx = P3.x - P0.x, dy = P3.y - P0.y, len = Math.hypot(dx, dy) || 1;
      let nx = -dy / len, ny = dx / len;                                       // 連線的法向量,轉到圓滑線那一側
      const side = ((P1.x + P2.x) / 2 - (P0.x + P3.x) / 2) * nx + ((P1.y + P2.y) / 2 - (P0.y + P3.y) / 2) * ny;
      if (side < 0) { nx = -nx; ny = -ny; }
      const N = Math.max(16, Math.ceil(Math.abs(dx) * su));
      const bez = (C1, C2) => { const pts = []; for (let i = 0; i <= N; i++) { const t = i / N, u = 1 - t; pts.push({ x: u*u*u*P0.x + 3*u*u*t*C1.x + 3*u*t*t*C2.x + t*t*t*P3.x, y: u*u*u*P0.y + 3*u*u*t*C1.y + 3*u*t*t*C2.y + t*t*t*P3.y }); } return pts; };
      const shape = (a, H) => [{ x: P0.x + a * dx + H * nx, y: P0.y + a * dy + H * ny }, { x: P3.x - a * dx + H * nx, y: P3.y - a * dy + H * ny }];
      const height = pts => { let h = 0; for (const p of pts) h = Math.max(h, ((p.x - P0.x) * nx + (p.y - P0.y) * ny)); return h; };
      // 侵入量:曲線進到「離輪廓 clear 格」範圍內最深多少(0 = 完全沒碰到)
      const intrude = pts => { let v = 0; for (const p of pts) {
        if (p.x < Math.min(P0.x, P3.x) + SLUR_FLAT.endSkip || p.x > Math.max(P0.x, P3.x) - SLUR_FLAT.endSkip) continue;
        const i = Math.floor(p.x * su) - x0i;
        for (const j of [i - 1, i, i + 1]) { if (j < 0 || j >= pre.length) continue; v = Math.max(v, above ? p.y - (pre[j] - SLUR_FLAT.clear) : (pre[j] + SLUR_FLAT.clear) - p.y); }
      } return v; };
      // OSMD 的上/下輪廓線最少到譜表的第一線/第五線(輪廓線在譜表範圍內被墊平):端點在譜表裡面時(跳音記號旁、
      // 譜表中間的音),「離輪廓 clear 格」等於要離第五線 0.6 格,曲線被迫先往外拱出譜表再回來(〈甲乙丙丁〉第 44 小節
      // F4 → C5 跳音,拱高 1.9 格)。譜表裡面那一段改用圓滑線底下實際的音符(staff entry 的外框 + 演奏記號)當障礙物,
      // 相鄰兩個音之間線性內插(符尾線在中間);譜表外面的輪廓照舊
      { const floorV = above ? 0 : 4, ent = [];
        try {
          const lx = line.PositionAndShape.AbsolutePosition.x, ly = line.PositionAndShape.AbsolutePosition.y;
          for (const se of this.staffEntries) {
            if (se.parentMeasure.ParentStaffLine !== line) continue;
            const ps = se.PositionAndShape, ax = ps.AbsolutePosition.x - lx, ay = ps.AbsolutePosition.y - ly;
            let v = above ? ay + ps.BorderMarginTop : ay + ps.BorderMarginBottom, art = 0;
            for (const ve of se.graphicalVoiceEntries) for (const a of ve.parentVoiceEntry.Articulations || []) {
              const place = a.placement, onSide = place == null || place === 2 || place === (above ? 0 : 1);
              if (onSide) art = Math.max(art, SLUR_SNAP.art[a.articulationEnum != null ? a.articulationEnum : a] || 0.7);
            }
            v = above ? v - art : v + art;
            if (isFinite(v)) ent.push({ l: ax + ps.BorderMarginLeft, r: ax + ps.BorderMarginRight, v });
          }
        } catch (e) { ent.length = 0; }
        if (ent.length) {
          ent.sort((p, q) => p.l - q.l);
          for (let i = 0; i < pre.length; i++) {
            if (Math.abs(pre[i] - floorV) > 1e-6) continue;                    // 譜表外面有東西:照輪廓線
            const x = (x0i + i) / su;
            let v = null, k = 0;
            for (; k < ent.length && ent[k].r < x; k++);
            if (k < ent.length && ent[k].l <= x) v = ent[k].v;
            else if (k > 0 && k < ent.length) v = ent[k - 1].v + (ent[k].v - ent[k - 1].v) * (x - ent[k - 1].r) / Math.max(1e-6, ent[k].l - ent[k - 1].r);
            if (v == null) continue;                                             // 圓滑線範圍外:照輪廓線
            pre[i] = above ? Math.max(floorV, v) : Math.min(floorV, v);           // 不比原本的輪廓更外面
          }
        }
        // 端點拉回到裝飾音記號裡面的音:這個音的範圍輪廓改成符頭(記號之後移到圓滑線外面)
        for (const o of this.__orn || []) {
          try {
            const q = o.ve.PositionAndShape, lx = line.PositionAndShape.AbsolutePosition.x;
            const l = q.AbsolutePosition.x - lx + q.BorderMarginLeft, r = q.AbsolutePosition.x - lx + q.BorderMarginRight;
            for (let i = 0; i < pre.length; i++) { const x = (x0i + i) / su; if (x >= l - 0.5 && x <= r + 0.5) pre[i] = o.v; }
            SLUR_ORN_IDS.add(o.id);
          } catch (e) {}
        } }
      const orig1 = bez(P1, P2), h1 = height(orig1);
      // 原本的曲線有些地方就已經比 clear 近(端點附近、跟別的圓滑線很近):只要不比原本更近就可以
      const v1 = moved ? 1e-3 : intrude(orig1) + 1e-3;   // 端點拉回音符旁邊之後原本的控制點不能用,一定重算、不能碰到中間的音
      const hMin = Math.min(SLUR_FLAT.minH, SLUR_FLAT.minRatio * len);
      let best = null;
      if ((h1 > hMin * 1.15 && len >= SLUR_FLAT.minLen) || moved) for (const a of SLUR_FLAT.shapes) {   // 短的圓滑線本來就不高,不用找
        // 拱高約 0.75H:找最小、不碰到東西的 H(二分搜尋)
        let lo = hMin / 0.75, hi = Math.max(lo, h1 / 0.75 * 1.5, moved ? 12 : 0);
        if (intrude(bez(...shape(a, hi))) > v1) continue;
        if (intrude(bez(...shape(a, lo))) > v1) { for (let it = 0; it < 16; it++) { const m = (lo + hi) / 2; if (intrude(bez(...shape(a, m))) <= v1) hi = m; else lo = m; } lo = hi; }
        const pts = bez(...shape(a, lo)), h = height(pts);
        if (!best || h < best.h * 0.9) best = { a, H: lo, h };                  // 差不多高時用前面(比較圓)的形狀
      }
      const useNew = best && (moved || best.h < h1 * 0.9);
      if (useNew) { const [C1, C2] = shape(best.a, best.H); P1.x = C1.x; P1.y = C1.y; P2.x = C2.x; P2.y = C2.y; }
      else if (moved) {   // 端點拉回音符旁邊後找不到不碰到中間音符的拱形:整條照 OSMD 原本的(寧可離音符遠一點,不能穿過音符)
        [P0, P1, P2, P3].forEach((p, k) => { p.x = keep[k].x; p.y = keep[k].y; });
      }
      for (const p of bez(P1, P2)) {                                             // 用新的曲線更新輪廓(跟 OSMD 一樣更新兩個取樣點)
        const i = Math.floor(p.x * su);
        for (const j of [i, i + 1]) { if (j < 0 || j >= arr.length) continue; arr[j] = above ? Math.min(arr[j], p.y) : Math.max(arr[j], p.y); }
      }
    } catch (err) { console.warn("slur flatten", err); }
  };
}

// ---------------- SongTrace 接口（流程同 ScrollScore 的 renderScore）----------------

/** 送進 OSMD 前的 MusicXML 修正 */
export function engraveXML(xml) {
  const beamed = stemConventionMusicXML(tupletSecondaryBeamsMusicXML(autoBeamMusicXML(drumStemFixMusicXML(tameFarDirectionsMusicXML(
    hideInvisibleMarksMusicXML(tieTargetsMusicXML(directionOffsetsMusicXML(tupletTagsMusicXML(osmdCrashGuardMusicXML(xml))))))))));
  return splitRestMeasures(beamed);
}

/** 建立 OSMD 之後、load 之前：排版設定與 OSMD 修補 */
export function engraveSetup(osmd) {
  installSlurFlattening();
  installCrossStaffArpeggio(); crossArp.single.clear(); crossArp.strokes.clear();
  osmd.EngravingRules.SlurPlacementUseSkyBottomLine = true;
  useMusicalChordAccidentals(osmd.EngravingRules);
  osmd.EngravingRules.AutoGenerateMultipleRestMeasuresFromRestMeasures = false;
  osmd.EngravingRules.RenderPedals = false;
  osmd.EngravingRules.TabBeamsRendered = false;
}

/** load 之後、render 之前 */
export function engraveAfterLoad(osmd, xml) {
  lastRenderedXml = xml;
  hideHiddenTempoMarks(osmd);
}

/** render（含歌詞加寬重排） */
export function engraveRender(osmd) {
  crossArp.single.clear(); crossArp.strokes.clear(); osmd.render();
  for (let k = 0; k < LYRIC_FIT.iters && widenMeasuresForLyrics(osmd); k++) { crossArp.single.clear(); crossArp.strokes.clear(); osmd.render(); }
}

/** 畫完之後的 SVG 修正。root：包住 OSMD SVG 的元素 */
export function engraveSVG(osmd, root) {
  ROOT = root;
  const skip = (typeof window !== 'undefined' && window.ENGRAVE_SKIP) || [];   // 除錯用：window.ENGRAVE_SKIP = ['reshapeTies']
  const step = (name, fn) => { if (skip.includes(name) || skip === 'all') return; try { fn(); } catch (e) { console.warn('記譜規則 ' + name + ' 失敗', e); } };
  step('bravuraNoteheads', () => bravuraNoteheads(root));
  step('bravuraSymbols', () => bravuraSymbols(root));
  step('reshapeTies', () => reshapeTies(root));
  step('spaceTempoMarks', () => spaceTempoMarks(root));
  step('offsetVoiceSeconds', () => offsetVoiceSeconds(osmd, root));
  step('fixGraceSlurs', () => fixGraceSlurs(root));
  step('liftSlurOrnaments', () => liftSlurOrnaments(root));
  step('roundRehearsalBoxes', () => roundRehearsalBoxes(root));
  step('tagChordSymbols', () => tagChordSymbols(osmd));
  step('alignDynamicsBetweenStaves', () => alignDynamicsBetweenStaves(osmd, root));
  step('centerBetweenStaffLabels', () => centerBetweenStaffLabels(osmd, root));
  step('avoidExpressionOverlap', () => avoidExpressionOverlap(osmd, root));
  step('inlineTempoMarks', () => inlineTempoMarks(root));
  step('drawWordDashes', () => drawWordDashes(osmd, root, lastRenderedXml));
  step('extendLedgerLineStems', () => extendLedgerLineStems(root));
  step('avoidMeasureNumberOverlap', () => avoidMeasureNumberOverlap(osmd, root));
  step('bravuraDynamics', () => bravuraDynamics(root));
  step('engraveLineWeights', () => engraveLineWeights(root));
}
