// 讀取 MusicXML（你打的正確答案），轉成「每拍一個和弦」的序列。瀏覽器與 Node 都能用。
import { pcOf } from '../../js/theory/notes.js';

/** 極簡 XML 解析：回傳 { name, attrs, children, text } 樹 */
export function parseXML(src) {
  src = src.replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<!DOCTYPE[\s\S]*?>/i, '');
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const re = /<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(src))) {
    const top = stack[stack.length - 1];
    if (m[5] != null) { top.text += decode(m[5]); continue; }
    if (m[1]) { stack.pop(); continue; }
    const attrs = {};
    m[3].replace(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, (_, k, a, b) => { attrs[k] = decode(a ?? b); });
    const node = { name: m[2], attrs, children: [], text: '' };
    top.children.push(node);
    if (!m[4]) stack.push(node);
  }
  return root;
}
const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const kid = (n, name) => n.children.find(c => c.name === name);
const kids = (n, name) => n.children.filter(c => c.name === name);
const txt = (n, name) => { const k = kid(n, name); return k ? k.text.trim() : null; };

const MAJ = ['major', 'dominant', 'major-seventh', 'major-sixth', 'dominant-ninth', 'major-ninth', 'dominant-11th', 'dominant-13th', 'major-11th', 'major-13th', 'augmented', 'augmented-seventh'];
const MIN = ['minor', 'minor-seventh', 'minor-sixth', 'minor-ninth', 'minor-11th', 'minor-13th', 'minor-major', 'major-minor', 'diminished', 'diminished-seventh', 'half-diminished'];
/** MusicXML 的 kind → 'maj' | 'min' | 'other'（sus、power 等）| null（N.C.） */
export function kindClass(kind) {
  if (!kind || kind === 'none') return null;
  if (MAJ.includes(kind)) return 'maj';
  if (MIN.includes(kind)) return 'min';
  return 'other';
}

/**
 * 回傳 { beats: [{ root, type, bass } | null], measures, title }
 * 以四分音符為一拍。弱起小節照實際長度計算。
 */
export function readLeadSheet(xmlText) {
  const doc = parseXML(xmlText);
  const score = kid(doc, 'score-partwise');
  if (!score) throw new Error('只支援 score-partwise 格式的 MusicXML');
  const title = txt(kid(score, 'work') || { children: [] }, 'work-title') || txt(score, 'movement-title') || '';
  const parts = kids(score, 'part');
  // 用第一個有和弦記號的聲部
  const part = parts.find(p => kids(p, 'measure').some(m => kid(m, 'harmony'))) || parts[0];
  if (!part) throw new Error('MusicXML 裡沒有聲部');
  let divisions = 1;
  let current = null;
  const beats = [];
  const melody = []; // [{ s, d, p }]，格 = 十六分音符，從第一拍算起
  let measures = 0;
  for (const meas of kids(part, 'measure')) {
    measures++;
    const base = beats.length * 4;
    let pos = 0, maxPos = 0;
    const changes = []; // [位置(divisions), 和弦]
    for (const el of meas.children) {
      if (el.name === 'attributes') {
        const d = txt(el, 'divisions');
        if (d) divisions = +d;
      } else if (el.name === 'harmony') {
        const off = kid(el, 'offset') ? +txt(el, 'offset') : 0;
        changes.push([pos + off, harmonyToChord(el)]);
      } else if (el.name === 'note') {
        if (kid(el, 'chord') || kid(el, 'grace')) continue;
        const dur = +(txt(el, 'duration') || 0);
        const pitch = kid(el, 'pitch');
        const voice = txt(el, 'voice') || '1';
        if (pitch && voice === '1') {
          const p = 12 * (+txt(pitch, 'octave') + 1) + pcOf(txt(pitch, 'step')) + Math.round(+(txt(pitch, 'alter') || 0));
          const s = base + Math.round(pos * 4 / divisions), d = Math.max(1, Math.round(dur * 4 / divisions));
          const tieStop = kids(el, 'tie').some(t => t.attrs?.type === 'stop');
          const prev = melody[melody.length - 1];
          if (tieStop && prev && prev.p === p && prev.s + prev.d === s) prev.d += d;
          else melody.push({ s, d, p });
        }
        pos += dur;
      } else if (el.name === 'backup') {
        pos -= +(txt(el, 'duration') || 0);
      } else if (el.name === 'forward') {
        pos += +(txt(el, 'duration') || 0);
      }
      maxPos = Math.max(maxPos, pos);
    }
    const nBeats = Math.max(1, Math.round(maxPos / divisions));
    changes.sort((a, b) => a[0] - b[0]);
    let ci = 0;
    for (let b = 0; b < nBeats; b++) {
      const t = b * divisions;
      while (ci < changes.length && changes[ci][0] <= t + divisions / 2 - 1e-9) { current = changes[ci][1]; ci++; }
      beats.push(current);
    }
  }
  return { beats, measures, title, melody };
}

function harmonyToChord(h) {
  const kindEl = kid(h, 'kind');
  const cls = kindClass(kindEl ? kindEl.text.trim() : 'major');
  const r = kid(h, 'root');
  if (!cls || !r) return null;
  const step = txt(r, 'root-step');
  const alter = +(txt(r, 'root-alter') || 0);
  if (!step) return null;
  const root = ((pcOf(step) + Math.round(alter)) % 12 + 12) % 12;
  let bass = null;
  const b = kid(h, 'bass');
  if (b) bass = ((pcOf(txt(b, 'bass-step')) + Math.round(+(txt(b, 'bass-alter') || 0))) % 12 + 12) % 12;
  return { root, type: cls, bass };
}
