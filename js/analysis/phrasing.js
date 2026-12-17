// 弱唱與假音常只剩較高的泛音。以相鄰頻帶作為噪聲底，
// 保留諧波對比供記譜時複查，避免只看最響的基音。
import { tickTime, timeToTick, MIDI_LO as LOW, MIDI_HI as HIGH, N_BINS as WIDTH } from './melody.js';
const STEP = (WIDTH - 1) / (HIGH - LOW);
export function vocalSpectrum(sr, n, frames) {
  const data = new Uint8Array(frames * WIDTH);
  const bins = Array.from({ length: WIDTH }, (_, i) => {
    const pitch = LOW + i / STEP;
    const fundamental = 440 * 2 ** ((pitch - 69) / 12) * n / sr;
    const ks = [];
    for (let h = 1; h <= 16 && h * fundamental < Math.min(n / 2 - 4, 5200 * n / sr); h++) {
      ks.push(Math.round(h * fundamental));
    }
    return ks;
  });
  const weights = new Float32Array(n / 2);
  return { data, frame(i, m) {
    for (let k = 4; k < Math.min(n / 2 - 3, Math.ceil(5200 * n / sr) + 1); k++) {
      const peak = m[k] + 0.5 * (m[k - 1] + m[k + 1]);
      const base = 0.08 + 0.5 * (m[k - 3] + m[k + 3]);
      weights[k] = Math.log1p(peak / base) * Math.min(1, k / 40);
    }
    for (let j = 0; j < WIDTH; j++) {
      let score = 0;
      for (const k of bins[j]) score += weights[k];
      data[i * WIDTH + j] = Math.min(255, Math.round(score * 5));
    }
  } };
}

// 取母音較穩定的部分，不讓字頭的滑音決定整顆音。
// 原軌跡作為先驗，諧波證據夠清楚才可改八度。
function corePitch(feat, start, stop, original, center, scale) {
  const from = Math.max(0, Math.round((start + (stop - start) * 0.22) * feat.onsetRate));
  const end = Math.min(feat.pitchTrack.pitch.length, Math.round(stop * feat.onsetRate));
  if (end <= from) return original;
  const score = new Float32Array(WIDTH);
  let voiced = 0;
  for (let f = from; f < end; f++) {
    const p = feat.pitchTrack.pitch[f];
    if (p) voiced++;
    for (let j = 0; j < WIDTH; j++) {
      const q = LOW + j / STEP;
      score[j] += feat.partials[f * WIDTH + j] / 5 + (p ? Math.max(0, 1 - Math.abs(q - p)) * 6 : 0);
    }
  }
  let best = -Infinity, choice = original;
  for (let j = 0; j < WIDTH; j++) {
    const q = LOW + j / STEP, diff = Math.abs(q - original);
    if (diff > 2.5 && Math.abs(diff - 12) > 1.5) continue;
    const value = score[j] / (end - from) - 0.02 * (q - center) ** 2 - Math.min(1, diff) * 0.65 + (scale.has(Math.round(q - feat.tuning) % 12) ? 1.6 : 0);
    if (value > best) { best = value; choice = Math.round(q - feat.tuning); }
  }
  return best > 9 && voiced >= (end - from) / 4 ? choice : original;
}


export function refineVocals(feat, beats, bars, notes, scaleAt) {
  const time = k => tickTime(beats, k);
  const onsets = new Map();
  feat.syllables.forEach((t, i) => {
    const k = Math.round(timeToTick(beats, t + 0.03));
    onsets.set(k, Math.max(onsets.get(k) || 0, feat.syllableDip[i]));
  });
  const result = notes.filter(n => !bars.length || n.s < bars[0] * 4).map(n => ({ ...n }));
  for (let i = 0; i < bars.length; i++) {
    const start = bars[i] * 4, end = (bars[i + 1] ?? beats.length) * 4;
    const part = notes.filter(n => n.s >= start && n.s < end).map(n => ({ ...n }));
    if (part.length < 3 || part.some(n => n.i)) { result.push(...part); continue; }
    const scale = scaleAt(bars[i]);
    const pitches = part.map(n => n.p).sort((a, b) => a - b);
    const center = pitches[pitches.length >> 1];
    const attacks = [];
    for (let k = start; k < end; k++) if (onsets.get(k) >= 5) attacks.push(k);
    const sync = attacks.filter(k => k % 2 === 0).length;
    const regular = sync >= 3 && sync >= attacks.length * 0.6 && part.length <= (end - start) / 2 + 1;
    const aligned = alignPulses(feat, beats, start, end, part, onsets, center, scale);
    if (aligned) {
      const prev = result.at(-1);
      if (prev && prev.s + prev.d > aligned[0].s) prev.d = aligned[0].s - prev.s;
      result.push(...aligned);
      continue;
    }
    const line = part;
    for (let j = 0; j < line.length; j++) {
      const n = line[j], l = line[j - 1] || result.at(-1), r = line[j + 1];
      const e = n.s + n.d;
      // 相鄰字大多落在八分格上，字頭有氣音時才提早一格。
      if (regular && n.d <= 3 && !(onsets.get(n.s) >= 12) && n.s % 2 && (onsets.get(n.s - 1) || n.d === 1) &&
          (!r || r.s > n.s + 1) && (!l || l.s + l.d < n.s || (l.d >= 3 && l.s >= start))) {
        if (l && l.s + l.d === n.s) l.d--;
        n.s--;
        n.d++;
      }
      n.p = corePitch(feat, time(n.s), time(e), n.p, center, scale);
    }
    result.push(...articulate(line, onsets, start, end));
  }
  if (feat.mixSalience) supportQuietNotes(feat, beats, bars, result);
  const filled = recoverEdges(feat, beats, result, onsets);
  reviewPulses(feat, beats, bars, filled, onsets);
  return reviewArticulation(feat, beats, restoreSyllables(feat, beats, filled, onsets), onsets);
}
function alignPulses(feat, beats, start, end, line, onsets, center, scale) {
  const built = [];
  const time = k => tickTime(beats, k);
  const step = time(start + 2) - time(start);
  // 快速連字、明確的反拍或密集的十六分音符，保留原始切分。
  if (line.filter(n => onsets.get(n.s) >= 14).length >= line.length * 0.7) return null;
  if (step < 0.32 || line.length < 4 || (end - start) % 2) return null;
  let even = 0, odd = 0;
  for (let k = start; k < end; k++) if (onsets.get(k) >= 5) {
    if (k % 2) odd++; else even++;
  }
  if (even + odd > (end - start) / 2 + 1 || odd > even || even < 3 || line.length > (end - start) / 2 + 1) return null;
  for (let k = start; k < end; k += 2) {
    const candidates = line.filter(n => n.s < k + 2 && n.s + n.d > k);
    if (!candidates.length) {
      // 連結音中間的短缺口：兩端同音且邊界仍有人聲才延長。
      const left = built.at(-1), right = line.find(n => n.s >= k + 2);
      if (left && right && left.p === right.p && left.s + left.d === k && right.s === k + 2 &&
          feat.pitchTrack.pitch.subarray(Math.round(time(k) * feat.onsetRate), Math.round(time(k + 2) * feat.onsetRate)).some(p => p && Math.abs(p - left.p) < 1)) left.d += 2;
      continue;
    }
    if (candidates.some(n => n.s === k + 1 && onsets.get(n.s) >= 12)) return null;
    const n = candidates.at(-1);
    const prev = built.at(-1);
    const a = Math.round(time(k) * feat.onsetRate), b = Math.round(time(k + 2) * feat.onsetRate);
    const pitches = Array.from(feat.pitchTrack.pitch.subarray(a, b)).filter(Boolean);
    const late = n.s === k + 1;
    if (candidates.length === 1 && late && !onsets.get(k) && n.d >= 2 && pitches.length < (b - a) * 0.78) {
      built.push({ ...n, d: 1 });
      continue;
    }
    const probe = pitches.slice(Math.floor(pitches.length / 3)).sort((x, y) => x - y);
    const median = probe[Math.floor(probe.length / 2)];
    const base = median && Math.abs(median - n.p) <= 3 ? Math.round(median - feat.tuning) : n.p;
    const p = n.s + n.d > end && k + 2 === end ? n.p : corePitch(feat, time(k), time(k + 2), base, center, scale);
    if (prev && prev.s + prev.d === k && prev.p === p && n.s < k && !(onsets.get(k) >= 7)) {
      prev.d += 2;
    } else {
      built.push({ s: k, d: 2, p, ...(n.y && n.s >= k || onsets.get(k) >= 7 ? { y: 1 } : {}) });
    }
  }
  const last = line.at(-1), tail = built.at(-1);
  if (tail && last.s + last.d > end) tail.d = last.s + last.d - tail.s;
  return built.length ? built : null;
}

// 短暫失聲時，檢查前後相同長度的樂句。至少半數位置及主要音高
// 要吻合，並要有當下混音或人聲的證據；不搬移另一句的節奏。
function supportQuietNotes(feat, beats, bars, notes) {
  const time = k => tickTime(beats, k);
  const coverage = (s, e) => {
    const p = feat.pitchTrack.pitch.subarray(Math.round(time(s) * feat.onsetRate), Math.round(time(e) * feat.onsetRate));
    return p.filter(Boolean).length / Math.max(1, p.length);
  };
  for (let i = 0; i + 2 < bars.length; i++) {
    const a = bars[i] * 4, b = bars[i + 2] * 4, length = b - a;
    if (coverage(a, b) > 0.2) continue;
    const quiet = notes.filter(n => n.s >= a && n.s < b && !n.i);
    if (quiet.length < length / 3) continue;
    for (const offset of [length, -length]) {
      if (a + offset < 0 || b + offset >= beats.length * 4 || coverage(a + offset, b + offset) < 0.5) continue;
      const other = notes.filter(n => !n.i && n.s >= a + offset && n.s < b + offset);
      const pairs = quiet.map(n => [n, other.find(m => m.s === n.s + offset)]);
      const matches = pairs.filter(([n, m]) => m && Math.abs(n.p - m.p) <= 1);
      if (matches.length < quiet.length / 2 || new Set(matches.map(([n]) => n.p)).size < 3) continue;
      for (const [n, m] of pairs) {
        if (!m || coverage(n.s, n.s + n.d) > 0.35) continue;
        const from = Math.round(time(n.s) * feat.onsetRate);
        const end = Math.min(feat.pitchTrack.pitch.length, Math.round(time(n.s + n.d) * feat.onsetRate));
        if (end <= from || n.p < LOW || n.p > HIGH || m.p < LOW || m.p > HIGH) continue;
        const evidence = p => {
          let mix = 0, vocal = 0, contrast = 0;
          for (let t = from; t < end; t++) {
            const idx = t * WIDTH + (p - LOW) * STEP;
            mix += feat.mixSalience[idx];
            vocal += feat.salience[idx];
            contrast += feat.partials[idx] / 5;
          }
          return { mix, vocal, contrast: contrast / (end - from) };
        };
        const here = evidence(n.p), repeated = evidence(m.p);
        // 混音較大聲可能只是伴奏。鄰音要在人聲與泛音兩項都勝出。
        const near = Math.abs(n.p - m.p) <= 2;
        if (repeated.mix > 0.15 * here.mix && (near
            ? repeated.vocal > here.vocal && repeated.contrast > here.contrast
            : repeated.contrast >= here.contrast - 0.8)) n.p = m.p;
        // 兩句的音高相近時，也檢查夾在滑音之間、更清楚的穩定音。
        if (near) for (const delta of [-2, -1, 1, 2]) {
          const p = n.p + delta;
          if (p < LOW || p > HIGH) continue;
          const alt = evidence(p);
          if (alt.mix > 0.25 * here.mix && alt.vocal > 1.5 * here.vocal && alt.contrast > here.contrast + 1.5) {
            n.p = p;
            break;
          }
        }
      }
      break;
    }
  }
}

// 連續快字需有一串規律的子音谷底。孤立的淺谷保留為轉音。
function articulate(line, onsets, start, end) {
  let rapid = 0;
  for (let k = start + 1; k < end; k++) if (onsets.get(k) >= 5 && onsets.get(k - 1) >= 5) rapid++;
  if (rapid < 4) return line;
  const out = [];
  for (const n of line) {
    let current = { ...n };
    for (let k = n.s + 1; k < Math.min(end, n.s + n.d); k++) {
      if (!(onsets.get(k) >= 8) || !(onsets.get(k - 1) >= 5 || onsets.get(k + 1) >= 5)) continue;
      out.push({ ...current, d: k - current.s });
      current = { s: k, d: n.s + n.d - k, p: n.p, y: 1 };
    }
    out.push(current);
  }
  return out;
}

// 音量短暫落到追蹤門檻下時，檢查弱音的泛音與原始顯著度。
// 只補有聲音的空隙，保留真正的休止。
function recoverEdges(feat, beats, notes, onsets) {
  const out = [];
  for (const n of notes) {
    const l = out.at(-1);
    if (l && !l.i && !n.i) {
      const s = l.s + l.d, gap = n.s - s;
      if (gap > 0 && gap <= 2 && tickTime(beats, s + 2) - tickTime(beats, s) >= 0.32) {
        const a = Math.round(tickTime(beats, s) * feat.onsetRate);
        const b = Math.min(feat.pitchTrack.pitch.length, Math.round(tickTime(beats, n.s) * feat.onsetRate));
        const mid = (l.p + n.p) / 2;
        let best = 0, candidate = null;
        for (let p = Math.max(LOW, Math.floor(mid - 9)); p <= Math.min(HIGH, mid + 9); p++) {
          let energy = 0, contrast = 0;
          for (let t = a; t < b; t++) {
            const idx = t * WIDTH + (p - LOW) * STEP;
            contrast += feat.partials[idx] / 5;
            energy += feat.salience[idx];
          }
          const score = contrast / (b - a) + Math.min(3, energy / (b - a) / 4);
          if (score > best && energy > 3 * (b - a)) { best = score; candidate = p; }
        }
        if (gap === 1 && n.s % 2 && onsets.get(n.s) >= 7 && n.p !== l.p) {
          // 有清楚換氣訊號就保留休止。
          if (candidate !== n.p) candidate = null;
        }
        if (best >= 14 && candidate === l.p) l.d += gap;
        else if (best >= 14 && candidate === n.p && !onsets.has(n.s)) { n.s = s; n.d += gap; }
        else if (best >= 16 && s % 2 === 0 && gap === 2 && candidate != null && candidate !== n.p) {
          out.push({ s, d: gap, p: candidate });
        }
      }
    }
    out.push(n);
  }
  return out;
}

// 慢歌中一個字可能在八分音符後半就滑向下一音。用相似小節
// 提供候選，但必須有本地音高支持；不直接複製整句或覆寫反拍。
function reviewPulses(feat, beats, bars, notes, onsets) {
  const frame = k => Math.round(tickTime(beats, k) * feat.onsetRate);
  const track = (a, b) => Array.from(feat.pitchTrack.pitch.subarray(frame(a), frame(b)))
    .filter(Boolean).map(p => p - feat.tuning);
  const near = (ps, p) => ps.filter(x => Math.abs(x - p) <= 0.75).length;
  const grid = [];
  for (const n of notes) for (let k = n.s; k < n.s + n.d; k++) grid[k] = n;
  const original = grid.map(n => n.p);
  for (let i = 0; i + 1 < bars.length; i++) {
    const start = bars[i] * 4, end = bars[i + 1] * 4, len = end - start;
    if (tickTime(beats, start + 2) - tickTime(beats, start) < 0.32) continue;
    const line = grid.slice(start, end);
    if (line.some(n => n.i) || new Set(line.filter(Boolean)).size < 3) continue;
    let offset = null, best = -Infinity;
    for (let j = 0; j + 1 < bars.length; j++) {
      if (j === i || 4 * (bars[j + 1] - bars[j]) !== len) continue;
      const delta = bars[j] * 4 - start;
      const same = line.filter((n, t) => n && !grid[start + delta + t]?.i &&
        original[start + t] === original[start + delta + t]);
      // 優先採用鄰近且沒有太多切分的相似樂句。
      const split = line.filter((_, t) => t % 2 === 0 &&
        original[start + delta + t] !== original[start + delta + t + 1]);
      const score = same.length - 2 * Math.log2(Math.abs(j - i)) - split.length;
      if (same.length > len * 0.55 && score > best && new Set(same.map(n => original[n.s])).size >= 3) {
        best = score;
        offset = delta;
      }
    }
    for (let k = start; k + 2 <= end; k += 2) {
      const a = grid[k], b = grid[k + 1], next = grid[k + 2];
      if (!a || b?.i || next?.i || onsets.get(k + 1) >= 12) continue;
      const ps = track(k, k + 2);
      const other = offset == null ? null : original[k + offset];
      const ref = other && other === original[k + offset + 1] ? other : null;
      if (!b) {
        if (a.s === k && a.d === 1 && ref === a.p && near(ps, ref) >= 4) a.d++;
        continue;
      }
      // 跨拍長音回到原音之前，尾端可能已換字。半音需有完整的穩定尾音，
      // 大跳則需確認已經離開原音，避免顫音造成碎音。
      if (a === b && a.s < k && a.s + a.d === k + 2 && next?.s === k + 2 && next.p === a.p &&
          ps.length >= 6 && a.s % 2 === 0) {
        const tail = track(k + 1, k + 2);
        const p = tail.length ? Math.round(tail.reduce((v, x) => v + x, 0) / tail.length) : a.p;
        const step = tail.length >= 5 && Math.abs(p - a.p) === 1 && near(tail, p) === tail.length &&
          near(tail, a.p) <= tail.length / 4 && near(ps, p) > ps.length * 0.55;
        const peak = Math.round(ps.at(-1));
        const jump = Math.abs(peak - a.p) >= 3 && near(ps, peak) >= 4 && near(ps, a.p) < ps.length / 3;
        if (step || jump) {
          a.d -= 2;
          notes.splice(notes.indexOf(a) + 1, 0, { s: k, d: 2, p: step ? p : peak });
          continue;
        }
      }
      if (a === b && a.s === k && a.d === 2 && ref && ref !== a.p) {
        if (ps.length >= 4 && near(ps, ref) > ps.length * 0.6 && near(ps, a.p) < ps.length * 0.8 &&
            (next?.p === ref || grid[k - 1]?.p === ref)) a.p = ref;
      }
      // 伴奏暫時蓋住人聲時，用字頭諧波確認相同樂句的弱起音。
      if (a === b && a.s === k && a.d === 2 && ref && ref !== a.p && !ps.length) {
        const strength = p => {
          if (p < LOW || p > HIGH) return 0;
          let sum = 0;
          for (let t = frame(k); t < frame(k + 1); t++) sum += feat.partials[t * WIDTH + (p - LOW) * STEP] / 5;
          return sum / Math.max(1, frame(k + 1) - frame(k));
        };
        if (strength(ref) > 9 && strength(ref) > strength(a.p) * 0.9) a.p = ref;
      }
      if (a !== b && a.s < k && b.d === 1 && ref && ref !== a.p && next?.s === k + 2) {
        const head = track(k, k + 1);
        if (head.length >= 4 && near(head, ref) >= head.length / 2 && near(head, a.p) === 0) {
          a.d--;
          b.s = k;
          b.d = 2;
          b.p = ref;
        }
      }
      // 同音夾住的短暫失聲，需有重複樂句、前後實音及弱音軌跡佐證。
      if (a === b && a.s === k && a.d === 2 && ref && Math.abs(a.p - ref) === 1 &&
          k >= start + 3 && !grid[k - 2] && grid[k - 1]?.d === 1 && grid[k - 3]?.p === ref &&
          original[k - 2 + offset] === ref && near(track(k - 1, k + 2), ref) >= 6) {
        const prev = grid[k - 1];
        prev.s--;
        prev.d++;
        prev.p = a.p = ref;
      }
    }
  }
}

// 先保留音高與滑音的判斷，再以人聲起音找被合併的同音字。
// 密集的十六分節奏可借相鄰拍的節奏，單獨的滑音不靠格線切割。
function restoreSyllables(feat, beats, notes, onsets) {
  const frame = k => Math.round(tickTime(beats, k) * feat.onsetRate);
  const track = (k, end) => Array.from(feat.pitchTrack.pitch.subarray(frame(k), frame(end)))
    .filter(Boolean).map(p => p - feat.tuning);
  const dip = k => onsets.get(k) || 0;
  const density = b => [0, 1, 2, 3].filter(i => dip(b * 4 + i) >= 4).length;
  const fast = b => density(b) >= 2 &&
    [-2, -1, 0].some(i => density(b + i) + density(b + i + 1) + density(b + i + 2) >= 8);
  const at = new Map(notes.filter(n => !n.i).map(n => [n.s, n]));
  const partial = (k, p) => {
    if (p < LOW || p > HIGH) return 0;
    let sum = 0;
    for (let t = frame(k); t < frame(k + 1); t++) sum += feat.partials[t * WIDTH + (p - LOW) * STEP] / 5;
    return sum / Math.max(1, frame(k + 1) - frame(k));
  };
  const out = [];
  for (const n of notes) {
    // 連字第一個較輕的字可能整格未達基音門檻。只在原有休止中補有泛音的一格。
    const prev = out.at(-1), lead = n.s - 1;
    if (!n.i && prev && !prev.i && prev.s + prev.d <= lead && lead % 4 === 0 &&
        tickTime(beats, n.s) - tickTime(beats, lead) >= 0.14 &&
        dip(n.s) >= 10 && dip(n.s + 1) >= 7 && dip(n.s + 2) >= 5 && partial(lead, n.p) >= 11) {
      out.push({ s: lead, d: 1, p: n.p, y: 1 });
    }
    if (n.i || n.d < 2) { out.push(n); continue; }
    const end = n.s + n.d;
    const cuts = [], hints = [], turns = new Map();
    for (let k = n.s + 1; k < end; k++) {
      const beat = Math.floor(k / 4);
      const seconds = tickTime(beats, k + 1) - tickTime(beats, k);
      if (seconds < 0.1) continue;
      if (dip(k) >= 4) hints.push(k);
      const ps = track(k, k + 1);
      const stable = ps.length >= 3 && ps.filter(p => Math.abs(p - n.p) <= 1).length >= ps.length / 2;
      const burst = fast(beat) && seconds >= 0.14;
      const repeated = dip(k - 1) >= 5 && dip(k + 1) >= 5;
      const inside = (k % 4 === 2 && (n.d >= 3 || dip(k) >= 4) && dip(k + 1) >= 5) ||
        (k % 4 === 1 && n.s < k - 1 && dip(k + 1) >= 8 && density(beat - 1) >= 2 && n.d === 3);
      const chain = dip(k) >= 6 && (k % 4 !== 0 || dip(k) >= 12) && (k % 4 !== 1 || dip(k) >= 8);
      const pickup = k % 4 === 1 && dip(k) >= 15 && dip(k + 1) >= 5;
      const pair = dip(k) >= 7 && repeated && dip(k - 2) >= 4 && k % 4 === 3;
      // 氣音會使追蹤器暫時沒有基音。連續快字的缺口需有下一字及當下泛音佐證。
      const next = at.get(k + 1);
      const linked = inside && next && Math.abs(next.p - n.p) <= 2 && dip(k + 1) >= 12;
      const tail = k % 4 === 3 && n.d === 2 && dip(k) >= 4 && dip(k + 1) >= 10 && dip(k - 1) < 4;
      const downbeat = k % 4 === 0 && n.s % 2 === 1 && n.d >= 4 && dip(k - 1) >= 12 &&
        (fast(beat - 1) || dip(k) >= 4);
      const accent = k % 4 === 0 && n.s % 2 === 0 && k === n.s + 2 && end === k + 2 &&
        !ps.length && partial(k, n.p) >= 12 && partial(k, n.p) > partial(k - 1, n.p) * 1.25;
      // 短音先離開前音，再折返或級進。兩格的泛音強弱須交換，避免把顫音寫成快字。
      const left = at.get(n.s - 2);
      if (seconds >= 0.14 && n.d === 2 && n.s % 2 === 0 && next && left?.d === 2 &&
          Math.abs(left.p - n.p) >= 1 && Math.abs(left.p - n.p) <= 2 &&
          (next.p === n.p || next.p - left.p === left.p - n.p) &&
          (dip(k) >= 4 || dip(k + 1) >= 10) && partial(k, left.p) >= 8 &&
          partial(k, left.p) > partial(k, n.p) + 0.4 && partial(k - 1, n.p) > partial(k - 1, left.p) + 0.5) {
        turns.set(k, left.p);
        cuts.push(k);
      } else if (accent || (downbeat || tail) && stable) cuts.push(k);
      else if ((burst || fast(beat - 1) && fast(beat + 1)) && linked && partial(k, next.p) >= 7) cuts.push(k);
      else if (burst && (ps.length >= 3 || dip(k) >= 12) &&
          (chain || inside || dip(k) >= 4 && repeated && k % 4 >= 2)) cuts.push(k);
      else if ((pickup && (stable || partial(k, n.p) >= 6)) ||
          (stable && (pair || (dip(k) >= 12 && n.d >= 4)))) cuts.push(k);
    }
    let start = n.s;
    for (const stop of [...cuts, end]) {
      const part = { ...n, s: start, d: stop - start };
      if (start !== n.s) {
        part.y = 1;
        const ps = track(start, stop).sort((x, y) => x - y);
        const p = Math.round(ps[Math.floor(ps.length / 2)]);
        const next = at.get(stop);
        if (ps.length < 3 && next && Math.abs(next.p - n.p) <= 2 && dip(stop) >= 12) part.p = next.p;
        if (ps.length >= 3 && Math.abs(p - n.p) <= 3 && ps.filter(x => Math.abs(x - p) < 0.6).length >= ps.length * 0.6) part.p = p;
      }
      if (turns.has(start)) part.p = turns.get(start);
      const weak = hints.filter(k => k > start && k < stop).sort((a, b) => dip(b) - dip(a));
      if (weak.length) part.cuts = weak.map(k => k - start);
      out.push(part);
      start = stop;
    }
  }
  return out;
}
// Check the lower octave using the fundamental AND the odd third harmonic.
// Both must be local peaks in the same frames; an octave-equivalent chroma alone is insufficient.
function lowerOctave(feat, frames, p) {
  const band=feat.vocalBand;
  if(!band || p-12<LOW) return false;
  const k=440*2**((p-81)/12)*band.binScale;
  if(k<12 || 3*k+6>=band.stride)return false;
  let votes=0;
  for(let i=frames[0];i<frames[1];i++){
    const at=i*band.stride, sample=j=>band.values[at+j]||0;
    const peak=h=>{
      const b=Math.round(h*k),r=Math.max(1,Math.round(.027*h*k));
      let value=0;
      for(let j=b-r;j<=b+r;j++)value=Math.max(value,sample(j));
      return value>2*Math.max(sample(b-r-2),sample(b+r+2))?value:0;
    };
    const fund=peak(1),third=peak(3),upper=peak(2);
    if(fund>.12 && third>.15 && Math.min(fund,third)>.25*upper && third>upper) votes++;
  }
  return votes>=Math.max(3,(frames[1]-frames[0])*.22);
}

export function reviewArticulation(feat,beats,notes,onsets){
  const frame=k=>Math.max(0,Math.round(tickTime(beats,k)*feat.onsetRate));
  const pitches=(k,end)=>Array.from(feat.pitchTrack.pitch.subarray(frame(k),frame(end))).filter(Boolean);
  const out=[];
  for(let i=0;i<notes.length;i++){
    const n={...notes[i]},l=out.at(-1),r=notes[i+1];
    const k=n.s;
    if(!n.i && n.d===2 && tickTime(beats,k+2)-tickTime(beats,k)>=.32){
      if(l && r && !l.i && !r.i && l.s+l.d===k && r.s===k+2 &&
          n.p>l.p && n.p>r.p && onsets.get(k)>=8 &&
          lowerOctave(feat,[frame(k),frame(k+1)],n.p))n.p-=12;
      // Undo an eighth-note snap if the voice only reaches the new pitch on the last sixteenth.
      if(l && r && !l.i && !r.i && l.s+l.d===k && l.d===2 && r.s===k+2 && r.p===n.p &&
          k%4===2 && Math.abs(l.p-n.p)>=1 && Math.abs(l.p-n.p)<=4 &&
          !(onsets.get(k)>=4) && onsets.get(k+1)>=5 && onsets.get(k+2)>=5){
        const before=pitches(k,k+1),after=pitches(k+1,k+2);
        const matches=(ps,p)=>ps.filter(x=>Math.abs(x-p-12*Math.round((x-p)/12))<.7).length;
        if(before.length>=3&&after.length>=3&&matches(before,l.p)>before.length/2&&matches(after,n.p)>after.length/2){
          l.d++;n.s++;n.d--;n.y=1;
        }
      }
    }
    out.push(n);
  }
  return reviewReleases(feat,beats,out);
}
// Evaluate vocal energy relative to both sides of a possible boundary.
// Weak consonants alone must not trigger a repeated note or erase a quiet voiced note.
function reviewReleases(feat,beats,notes){
  const band=feat.vocalBand;
  if(!band)return notes;
  const frame=k=>Math.round(tickTime(beats,k)*feat.onsetRate);
  const levels=new Map();
  function energy(k){
    if(levels.has(k))return levels.get(k);
    const values=[];
    for(let i=frame(k);i<frame(k+1);i++){
      let power=0;
      for(let j=10;j<band.stride;j++)power+=band.values[i*band.stride+j]**2;
      values.push(10*Math.log10(power+1e-10));
    }
    values.sort((a,b)=>a-b);
    const mid=values[Math.floor(values.length/2)]??-100;
    levels.set(k,mid);return mid;
  }
  function voiced(k){
    return feat.pitchTrack.pitch.subarray(frame(k),frame(k+1)).filter(Boolean).length>=3;
  }
  const out=[];
  for(let i=0;i<notes.length;i++){
    const n={...notes[i]},prev=out.at(-1),next=notes[i+1];
    const s=n.s, end=s+n.d;
    if(n.i||frame(s+1)-frame(s)<6){out.push(n);continue}
    if(prev&&!prev.i&&prev.s+prev.d===s&&prev.p===n.p&&n.d>=2&&!voiced(s)){
      // A breath between two equal pitches may be quantized as a regular attack.
      if(voiced(s+1)&&Math.min(energy(s-1),energy(s+1))-energy(s)>=10){
        n.s++;n.d--;n.y=1;
        if(next&&!next.i&&next.s===end&&next.p===n.p&&n.d===1){
          // Keep a real second articulation if its energy has a second valley.
          let floor=Infinity;
          for(let f=frame(end)-2;f<=frame(end)+2;f++){
            let sum=0;
            for(let j=10;j<band.stride;j++)sum+=band.values[f*band.stride+j]**2;
            floor=Math.min(floor,10*Math.log10(sum+1e-10));
          }
          if(Math.min(energy(end-1),energy(end))-floor<5){
            n.d+=next.d;i++;
          }
        }
      }else if(n.d===2&&!voiced(s+1)&&energy(s-1)-energy(s)>12&&energy(s-1)-energy(s+1)>17){
        // The tail has no tracked fundamental. Keep the event for review, not a fabricated pitch correction.
        n.review='weak-tail';
      }
    }
    if(n.d>=4&&next&&!next.i&&next.s===end&&
        Math.min(energy(end-3),energy(end))-Math.max(energy(end-2),energy(end-1))>14&&
        !voiced(end-2)&&!voiced(end-1)) n.d-=2;
    out.push(n);
  }
  return out;
}

