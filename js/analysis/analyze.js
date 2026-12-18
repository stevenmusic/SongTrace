import { reviewPedals } from './bass-cadence.js';
import { reviewRepeats } from './repeated-melody.js';
import { refineVocals } from './phrasing.js';
// 分析流程：音訊 → 特徵 → 拍點 → 小節 → 和弦 → 調性 → 段落
// 純運算、不碰 DOM，可在 Web Worker 和 Node（測試）中執行。
import { trackBass } from './bass.js';
import { computeFeatures } from './dsp.js';
import { detectBeats } from './beats.js';
import { beatFeatures, refineCadences, refineQualities, decodeChords, suppressMelody, KEY_PRIOR, musicMask, emissionScores, STATES } from './chords.js';
import { detectMeter, makeBars } from './meter.js';
import { detectKey, keyScores, withLengths } from './key.js';
import { pcOf } from '../theory/notes.js';
import { chordTones, isNC } from '../theory/chord.js';
import { detectSections } from './segments.js';
import { extractMelody, instrumentFill, recoverPhrases, snapshotMelody } from './melody.js';
import { resample, ANALYSIS_SR } from './resample.js';

// 測試／診斷可關閉新規則重跑 v40；一般混音不受影響。
export const VOCAL_MUSIC = { preserveSolo: true };

/** vocals：分離出來的人聲（和 signal 同取樣率），有的話旋律只從人聲抓 */
export function analyzeSignal(signal, sr, onProgress = () => {}, { melody = false, keepTrack = false, bass = false, vocals = null, melodyAudit = false } = {}) {
  const stage = (name, a, b) => p => onProgress({ stage: name, progress: a + (b - a) * p });
  // 一律在 22050Hz 分析（門檻都是在這個取樣率調的；不同裝置的結果才會一樣）
  if (sr !== ANALYSIS_SR) {
    signal = resample(signal, sr, ANALYSIS_SR);
    if (vocals) vocals = resample(vocals, sr, ANALYSIS_SR);
    sr = ANALYSIS_SR;
  }
  if (vocals && vocals.length !== signal.length) { const v = new Float32Array(signal.length); v.set(vocals.subarray(0, signal.length)); vocals = v; }
  const feat = computeFeatures(signal, sr, stage(melody ? '計算頻譜與音高' : '計算頻譜', 0, 0.75), { melody, vocals });
  const out = analyzeFeatures(feat, bass ? p => { if (p.progress < 1) onProgress(p); } : onProgress, { melody, melodyAudit });
  if (bass) {
    const report = stage('追蹤貝斯音符', 0.95, 1);
    out.doc.bassNotes = trackBass(signal, out.doc.beats, out.doc.noMusic, report);
    out.doc.chords = reviewPedals(out.doc);
    onProgress({ stage: '完成', progress: 1 });
  }
  // 測試用：留下逐格的音高軌跡
  if (melody) out.fromVocals = !!feat.fromVocals; // 旋律是不是從分離出來的人聲抓的
  if (keepTrack && feat.pitchTrack) out.track = { vocalDominant: feat.vocalDominant, pitch: feat.pitchTrack.pitch, rate: feat.onsetRate, tuning: feat.tuning, fromVocals: feat.fromVocals };
  return out;
}

/** 從特徵開始分析（測試時可以直接用存檔或診斷資料的特徵重跑，不需要原本的音檔） */
export function analyzeFeatures(feat, onProgress = () => {}, { melody = false, melodyAudit = false } = {}) {
  const audit = melody && melodyAudit === true ? { raw: [], grid: [], finished: [], fromVocals: !!feat.fromVocals } : null;
  onProgress({ stage: '偵測拍點與速度', progress: 0.77 });
  const { times, bpm, tempo } = detectBeats(feat);
  onProgress({ stage: '找小節線', progress: 0.82 });
  const rawBf = beatFeatures(feat, times);
  const { beatsPerBar, first, ambiguous } = detectMeter(rawBf, times, feat);
  const meter = { needsReview: ambiguous || !tempo.reliable };
  const bars = makeBars(first, times.length, beatsPerBar);
  let mel = [];
  if (melody) {
    onProgress({ stage: '辨識人聲旋律', progress: 0.84 });
    mel = extractMelody(feat, times, audit);
    if (audit) audit.extracted = snapshotMelody(mel);
  }
  const bf = suppressMelody(rawBf, mel);
  // 哪些拍子是音樂（MV 的對白、音效不是）：和弦一律 N.C.、不算旋律
  const music = musicMask(feat.trebleNotch ? beatFeatures({ ...feat, treble: feat.trebleNotch }, times) : rawBf);
  // 扣除人聲後的色度不能用來否定幾乎只有人聲的錄音。只在
  // 混音與分離音軌的殘差能量很小時，用未扣除的色度判斷旋律／顯示範圍；
  // 原本的和弦遮罩保留，避免把獨唱音誤當伴奏和弦。
  const solo = melody && VOCAL_MUSIC.preserveSolo && feat.fromVocals && feat.vocalDominant && feat.trebleRaw;
  const melodicMusic = solo ? musicMask(beatFeatures({ ...feat, treble: feat.trebleRaw }, times)) : music;
  mel = mel.filter(n => melodicMusic[Math.min(melodicMusic.length - 1, n.s >> 2)]);
  if (melody && feat.fromVocals && feat.mixSalience) mel = recoverPhrases(feat, times, bars, mel, melodicMusic);
  if (audit) audit.recovered = snapshotMelody(mel);
  if (feat.instTrack && !solo) mel = [...mel, ...instrumentFill(feat, times, bars, mel, music)].sort((a, b) => a.s - b.s);
  const noMusic = maskRanges(melodicMusic, times);
  const harmonicNoMusic = solo ? maskRanges(music, times) : null;
  onProgress({ stage: '辨識和弦', progress: 0.88 });
  const chords = decodeChords(bf, { bars, beatsPerBar, music });
  onProgress({ stage: '判斷調性與段落', progress: 0.93 });
  // 調性用含人聲的半音特徵
  const keyBf = feat.trebleRaw ? beatFeatures({ ...feat, treble: feat.trebleRaw }, times) : bf;
  const { key } = detectKey(withLengths(chords, bf.length), keyBf);
  const sections = detectSections({ bf, bars, chords, key, beatsPerBar, melody: mel });
  // 重複的段落（例如每次副歌）互相參考：一次聽不清楚的拍子，用其他次的聲音補足
  if (REPEAT.a) {
    const mixed = shareRepeats(bf, bars, sections, beatsPerBar);
    if (mixed) chords.splice(0, chords.length, ...decodeChords(mixed, { bars, beatsPerBar, music }));
  }
  detectModulations(sections, bars, withLengths(chords, bf.length), keyBf, key);
  // 知道調性（含各段轉調）之後，用調性的偏好再解一次：調外的怪和弦（多半是人聲或雜音）變少
  if (KEY_PRIOR.dia) {
    const beatKey = new Array(bf.length).fill(null);
    for (const sec of sections) {
      const k = sec.key || key, a = bars[sec.startBar] ?? 0, b = sec.endBar < bars.length ? bars[sec.endBar] : bf.length;
      for (let i = sec.startBar === 0 ? 0 : a; i < b && i < bf.length; i++) beatKey[i] = { tonic: pcOf(k.tonic), mode: k.mode };
    }
    const src = (REPEAT.a && shareRepeats(bf, bars, sections, beatsPerBar)) || bf;
    chords.splice(0, chords.length, ...decodeChords(src, { bars, beatsPerBar, music, keyAt: i => beatKey[i] || { tonic: pcOf(key.tonic), mode: key.mode } }));
  }
  if (REPEAT.a && REPEAT.mode === 'bars' && REPEAT.names) unifyNames(chords, bf, bars, beatsPerBar);
  refineQualities(chords, bf, keyBf);
  // 段落用最後確定的和弦再分一次：第一次分段時的和弦還沒經過「相似小節互相參考」和調性偏好，
  // 個別小節可能還是錯的（晴天第 49 小節少了 Cadd9，整段主歌就被叫成 Bridge）
  if (SECTIONS_AGAIN) {
    const again = detectSections({ bf, bars, chords, key, beatsPerBar, melody: mel });
    detectModulations(again, bars, withLengths(chords, bf.length), keyBf, key);
    sections.splice(0, sections.length, ...again);
  }
  const sectionKey = b => {
    for (let i = sections.length - 1; i >= 0; i--) {
      if (bars[sections[i].startBar] <= b) return sections[i].key || key;
    }
    return key;
  };
  refineCadences(chords, bf, b => pcOf(sectionKey(b).tonic));
  if (melody && feat.partials) {
    const scaleAt = b => {
      const local = sectionKey(b);
      const intervals = local.mode === 'minor' ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
      return new Set(intervals.map(x => (x + pcOf(local.tonic)) % 12));
    };
    mel = refineVocals(feat, times, bars, mel, scaleAt);
    sections.splice(0,sections.length,...reviewRepeats(sections,bars,times.length,mel));
  }
  onProgress({ stage: '完成', progress: 1 });
  return {
    doc: { beats: times, bpm, tempo, meter, beatsPerBar, bars, chords, key, sections, melody: mel, noMusic, ...(harmonicNoMusic ? { harmonicNoMusic } : {}), musicStart: noMusic.length && noMusic[0][0] <= times[0] ? noMusic[0][1] : 0 },
    features: packFeatures(feat),
    ...(audit ? { melodyAudit: { ...audit, dsp: snapshotMelody(mel) } } : {}),
  };
}

/** 不是音樂的拍子 → 時間範圍 [[開始秒, 結束秒], …]（存在 doc 裡；改拍點後依時間換回拍子） */
function maskRanges(music, times) {
  const out = [];
  for (let i = 0; i < music.length;) {
    if (music[i]) { i++; continue; }
    let j = i; while (j < music.length && !music[j]) j++;
    out.push([i ? times[i] : 0, j < times.length ? times[j] : Infinity]);
    i = j;
  }
  return out.map(([a, b]) => [Math.round(a * 1000) / 1000, b === Infinity ? 1e9 : Math.round(b * 1000) / 1000]);
}
/** doc.noMusic → 每拍是不是音樂（拍子的中心落在範圍內就不是） */
export function musicFromRanges(ranges, beats) {
  const m = new Uint8Array(beats.length).fill(1);
  if (!ranges || !ranges.length) return m;
  beats.forEach((t, i) => { const c = t + 0.25 * ((beats[i + 1] ?? t + 0.5) - t); if (ranges.some(([a, b]) => c >= a && c < b)) m[i] = 0; });
  return m;
}

/** 存檔用的特徵（之後改拍點時重新計算和弦不必重新分析音檔） */
function packFeatures(feat) {
  const q = a => { const out = new Uint16Array(a.length); let m = 0; for (const v of a) if (v > m) m = v; for (let i = 0; i < a.length; i++) out[i] = m ? Math.round(65535 * Math.sqrt(a[i] / m)) : 0; return out; };
  return {
    chromaRate: feat.chromaRate, onsetRate: feat.onsetRate, duration: feat.duration, tuning: feat.tuning,
    treble: q(feat.treble), bass: q(feat.bass), rms: q(feat.rms),
    onset: q(feat.onset), lowOnset: q(feat.lowOnset),
    ...(feat.trebleRaw ? { trebleRaw: q(feat.trebleRaw) } : {}),
    ...(feat.tonalConcentration ? { tonalConcentration: Uint16Array.from(feat.tonalConcentration, v => Math.round(65535 * v)) } : {}),
  };
}

/** 讀回存檔的特徵（數值已壓縮，但比例關係不變） */
export function unpackFeatures(p) {
  const u = a => Float32Array.from(a, v => (v / 65535) ** 2);
  return { ...p, treble: u(p.treble), bass: u(p.bass), rms: u(p.rms), onset: u(p.onset), lowOnset: u(p.lowOnset), ...(p.trebleRaw ? { trebleRaw: u(p.trebleRaw) } : {}),
    ...(p.tonalConcentration ? { tonalConcentration: Float32Array.from(p.tonalConcentration, v => v / 65535) } : {}) };
}

/** 中途轉調：段落（至少 8 小節）的調明顯和全曲不同時，記在段落上 */
export function detectModulations(sections, bars, events, bf, songKey) {
  const songPc = pcOf(songKey.tonic);
  for (const sec of sections) {
    if (sec.endBar - sec.startBar < 8) continue;
    const a = bars[sec.startBar], b = sec.endBar < bars.length ? bars[sec.endBar] : bf.length;
    const scores = keyScores(events, bf, a, b);
    const best = scores[0];
    const song = scores.find(x => x.tonic === songPc && x.mode === songKey.mode);
    // 關係大小調不算轉調
    const relative = (best.mode !== songKey.mode) && ((best.tonic - songPc + 12) % 12 === (best.mode === 'minor' ? 9 : 3));
    if (best.tonic === songPc && best.mode === songKey.mode) continue;
    if (relative || best.score - song.score < 0.12) continue;
    // 真的轉調一定會出現原調以外的和弦（段落結尾停在屬和弦不算）
    if (outsideShare(events, a, b, songPc, songKey.mode) < 0.15) continue;
    sec.key = detectKey(events, bf, a, b).key;
  }
}

/** 段落中「有原調音階以外的音」的和弦占幾成（以拍數計） */
function outsideShare(events, from, to, tonic, mode) {
  const scale = (mode === 'minor' ? [0, 2, 3, 5, 7, 8, 10, 11] : [0, 2, 4, 5, 7, 9, 11]).map(i => (tonic + i) % 12);
  let all = 0, out = 0;
  for (const e of events) {
    const s = Math.max(e.b, from), t = Math.min(e.b + e.len, to);
    if (t <= s || isNC(e)) continue;
    all += t - s;
    if (chordTones(e).some(pc => !scale.includes(pc))) out += t - s;
  }
  return all ? out / all : 0;
}

/**
 * 同一組（連動）且長度相同的段落，逐拍把半音特徵和同組平均混合。
 * 回傳新的特徵陣列；沒有可用的重複段落時回傳 null。
 */
/**
 * 重複的地方互相參考：一次聽不清楚的拍子，用其他次的聲音補足。
 * mode 'bars'：每一小節去整首歌找「聲音最像的其他小節」（同一拍位一起比，高音＋低音），
 *   相似度 ≥ sim 的最多 max 個，把它們同一拍的特徵加權平均後，和自己的混合（自己佔 1 - a）。
 *   不依賴段落切得對不對：晴天主歌的兩小節循環（Em7 Cadd9 | G D/F#）出現十幾次，
 *   同類小節彼此相似度 85～96%，不同類 50～70%。
 * mode 'sections'：舊做法，只有段落名稱相同、長度也一樣才互相參考。
 */
export const SECTIONS_AGAIN = 1;
export const REPEAT = { a: 0.5, mode: 'bars', sim: 0.85, max: 16, bass: 1, tie: 0.98, names: 1, ext: 0.03 };
export function shareRepeats(bf, bars, sections, beatsPerBar = 4) {
  return REPEAT.mode === 'bars' ? shareSimilarBars(bf, bars, beatsPerBar) : shareSections(bf, bars, sections);
}

/** 每個完整小節（第一拍）→ 相似的其他小節 [[第一拍, 相似度], …]（由高到低，最多 max 個） */
export function similarBars(bf, bars, bpb) {
  const full = bars.filter((b, k) => b + bpb <= bf.length && (k + 1 >= bars.length || bars[k + 1] - b === bpb));
  const map = new Map();
  if (full.length < 2) return map;
  const vec = full.map(b => {
    const v = [];
    for (let i = 0; i < bpb; i++) v.push(...bf[b + i].treble, ...bf[b + i].bass);
    const n = Math.hypot(...v) || 1;
    return v.map(x => x / n);
  });
  // 每拍最強的低音：高音很像但低音不同的小節（例如 Abm 和 B、A 和 C#m）不能互相參考。
  // 兩個低音差不多一樣強（前一個和弦的低音還在響、新的剛進來）時兩個都算，有一個對上就好
  const tops = a => { const m = Math.max(...a); let x = 0; if (m > 0) a.forEach((v, p) => { if (v >= REPEAT.tie * m) x |= 1 << p; }); return x; };
  const low = full.map(b => Array.from({ length: bpb }, (_, i) => tops(bf[b + i].bass)));
  const need = Math.ceil(REPEAT.bass * bpb - 1e-9);
  full.forEach((b, k) => {
    const nb = [];
    full.forEach((c, j) => {
      if (j === k) return;
      if (low[k].filter((x, i) => x & low[j][i]).length < need) return;
      let d = 0; for (let x = 0; x < vec[k].length; x++) d += vec[k][x] * vec[j][x];
      if (d >= REPEAT.sim) nb.push([c, d]);
    });
    if (!nb.length) return;
    nb.sort((x, y) => y[1] - x[1]); nb.length = Math.min(nb.length, REPEAT.max);
    map.set(b, nb);
  });
  return map;
}

function shareSimilarBars(bf, bars, bpb) {
  const map = similarBars(bf, bars, bpb);
  if (!map.size) return null;
  const out = bf.map(x => ({ ...x }));
  const w = REPEAT.a;
  for (const [b, nb] of map) {
    const W = nb.reduce((s, x) => s + x[1], 0);
    for (let i = 0; i < bpb; i++) {
      const tr = new Array(12).fill(0), bs = new Array(12).fill(0);
      for (const [c, d] of nb) for (let p = 0; p < 12; p++) { tr[p] += d / W * bf[c + i].treble[p]; bs[p] += d / W * bf[c + i].bass[p]; }
      const o = bf[b + i];
      out[b + i] = { ...o, treble: o.treble.map((v, p) => (1 - w) * v + w * tr[p]), bass: o.bass.map((v, p) => (1 - w) * v + w * bs[p]) };
    }
  }
  return out;
}

/**
 * 同一種和弦進行用同一個和弦名稱：Em 和 Em7、C 和 Cadd9／Cmaj7 只差一個延伸音，一小節一小節各自判斷時常常跳來跳去
 * （晴天前奏沒有人聲，清楚聽得到 Em7、Cadd9；主歌同樣的進行，吉他的 D 比較小聲，各自判斷就變成 Em、C）。
 * 做法：
 *   1. 和弦骨架（每個和弦的拍位、根音、大小調）完全一樣的小節算同一組。
 *      低音：組裡多數寫成轉位（D/F#），而這一小節那幾拍最強的低音也是它，就一起寫成轉位。
 *   2. 組裡再依「聲音相似」分成幾群；每群把同一個和弦的分數加總、除以拍數。
 *   3. 只要有一群清楚聽到延伸音（比三和弦平均每拍多 REPEAT.ext 分），其他不明確的小節沿用它；各自清楚的延伸音保留。
 * 不改根音、大小調、拍子；屬七（B7）、掛留、減和弦的名稱不動。
 */
const FAMILY = { maj: 'M', maj7: 'M', add9: 'M', min: 'm', m7: 'm' };
const BASE = { M: 'maj', m: 'min' };
export function unifyNames(chords, bf, bars, bpb) {
  const map = similarBars(bf, bars, bpb);
  if (!map.size) return;
  const S = emissionScores(bf);
  const idx = new Map(STATES.map((st, k) => [st.root + ':' + st.q, k]));
  const sorted = [...chords].sort((x, y) => x.b - y.b);
  const end = k => (k + 1 < sorted.length ? sorted[k + 1].b : bf.length);
  // 每個完整小節裡的和弦：[{ e, o（拍位）, L（在這小節裡幾拍） }]
  // 所有完整小節（沒有相似小節的也算：和弦骨架一樣就同一組）
  const full = bars.filter((b, k) => b + bpb <= bf.length && (k + 1 >= bars.length || bars[k + 1] - b === bpb));
  const inBar = new Map();
  for (const B of full) {
    const list = [];
    sorted.forEach((e, k) => { const s = Math.max(e.b, B), t = Math.min(end(k), B + bpb); if (t > s) list.push({ e, o: s - B, L: t - s }); });
    inBar.set(B, list);
  }
  const fam = e => (e.root == null ? 'N' : FAMILY[e.q] || e.q);
  const skel = B => inBar.get(B).map(({ e, o }) => `${o}:${e.root}:${fam(e)}`).join('|');
  // 聲音相似的小節連成群（相似關係不一定雙向，當成無向圖）
  const comp = new Map();
  const adj = new Map(full.map(B => [B, new Set()]));
  for (const [B, nb] of map) for (const [c] of nb) if (adj.has(c)) { adj.get(B).add(c); adj.get(c).add(B); }
  for (const B of full) {
    if (comp.has(B)) continue;
    const stack = [B]; comp.set(B, B);
    while (stack.length) for (const c of adj.get(stack.pop())) if (!comp.has(c) && skel(c) === skel(B)) { comp.set(c, B); stack.push(c); }
  }
  const groups = new Map();
  for (const B of full) { const k = skel(B); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(B); }
  for (const bs of groups.values()) {
    if (bs.length < 2) continue; // 只出現一次的進行：維持原本的判斷
    const n = inBar.get(bs[0]).length;
    for (let j = 0; j < n; j++) {
      const { e: e0 } = inBar.get(bs[0])[j];
      // 轉位：組裡多數寫成同一個低音（D/F#），這一小節自己這幾拍最強的低音也是它 → 一起寫成轉位
      const cnt = new Map();
      for (const B of bs) { const x = inBar.get(B)[j].e.bass; cnt.set(x, (cnt.get(x) || 0) + 1); }
      const [maj, mc] = [...cnt].reduce((a, b) => (b[1] > a[1] ? b : a));
      if (maj != null && mc * 2 > bs.length) for (const B of bs) {
        const { e, o, L } = inBar.get(B)[j];
        if (e.bass === maj) continue;
        const v = new Array(12).fill(0);
        for (let i = 0; i < L; i++) for (let p = 0; p < 12; p++) v[p] += bf[B + o + i].bass[p];
        if (v.indexOf(Math.max(...v)) === maj) e.bass = maj;
      }
      const F = FAMILY[e0.q];
      if (!F) continue;
      const cands = Object.keys(FAMILY).filter(q => FAMILY[q] === F && idx.has(e0.root + ':' + q));
      // 每群：每個名稱的平均每拍分數
      const per = new Map();
      for (const B of bs) {
        const { o, L } = inBar.get(B)[j], c = comp.get(B);
        if (!per.has(c)) per.set(c, { n: 0, tot: Object.fromEntries(cands.map(q => [q, 0])) });
        const g = per.get(c);
        for (let i = 0; i < L; i++) { g.n++; for (const q of cands) g.tot[q] += S[B + o + i][idx.get(e0.root + ':' + q)]; }
      }
      let best = BASE[F], gain = REPEAT.ext;
      for (const { n: m, tot } of per.values()) {
        for (const q of cands) { const d = (tot[q] - tot[BASE[F]]) / m; if (q !== BASE[F] && d > gain) { gain = d; best = q; } }
      }
      // 同一進行也可能從 Cmaj7 改彈 Cadd9。當地的延伸音持續勝過三和弦時，
      // 保留該處的名稱，避免整首被另一個較響的延伸音覆寫。
      const local = new Map();
      for (const B of bs) {
        const { e, o, L } = inBar.get(B)[j];
        if (!local.has(e)) local.set(e, []);
        for (let i = 0; i < L; i++) local.get(e).push(S[B + o + i]);
      }
      const index = q => idx.get(e0.root + ':' + q);
      for (const [e, rows] of local) {
        e.q = best;
        let margin = REPEAT.ext;
        for (const q of cands) {
          if (q === BASE[F]) continue;
          const gains = rows.map(row => row[index(q)] - row[index(BASE[F])]);
          const avg = gains.reduce((a, b) => a + b, 0) / rows.length;
          if (avg > margin && gains.filter(d => d > 0).length > rows.length / 2) {
            margin = avg;
            e.q = q;
          }
        }
      }
    }
  }
}

function shareSections(bf, bars, sections) {
  const startBeat = k => (k < bars.length ? bars[k] : bf.length);
  const groups = new Map();
  for (const sec of sections) {
    const a = startBeat(sec.startBar), b = Math.min(bf.length, startBeat(sec.endBar));
    if (b - a < 4) continue;
    const key = sec.group + ':' + (b - a);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(a);
  }
  let out = null;
  for (const [key, starts] of groups) {
    if (starts.length < 2) continue;
    const len = +key.split(':').pop();
    out ??= bf.map(x => ({ ...x }));
    for (let i = 0; i < len; i++) {
      const tr = new Array(12).fill(0), bs = new Array(12).fill(0);
      for (const a of starts) for (let p = 0; p < 12; p++) { tr[p] += bf[a + i].treble[p] / starts.length; bs[p] += bf[a + i].bass[p] / starts.length; }
      for (const a of starts) {
        const o = bf[a + i], w = REPEAT.a;
        out[a + i] = {
          ...o,
          treble: o.treble.map((v, p) => (1 - w) * v + w * tr[p]),
          bass: o.bass.map((v, p) => (1 - w) * v + w * bs[p]),
        };
      }
    }
  }
  return out;
}


