// 標準 MIDI 檔（Type 1）。速度表跟著原曲的拍點走，所以和原曲錄音一起放進 GarageBand 時會對齊。
const PPQ = 480, PER_TICK = PPQ / 4; // 一格（十六分音符）= 120

function vlq(n) {
  const b = [n & 0x7f];
  while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80);
  return b;
}
const u32 = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const text = s => Array.from(new TextEncoder().encode(s));

function chunk(type, data) { return [...text(type), ...u32(data.length), ...data]; }

/** events：[{ t（MIDI tick）, b:[bytes] }] → 音軌資料 */
function trackData(events, name) {
  events.sort((x, y) => x.t - y.t || x.o - y.o);
  const out = [0, 0xff, 0x03, ...vlq(text(name).length), ...text(name)];
  let last = 0;
  for (const e of events) { out.push(...vlq(Math.max(0, e.t - last)), ...e.b); last = Math.max(last, e.t); }
  out.push(0, 0xff, 0x2f, 0);
  return out;
}

/**
 * tracks：[{ name, notes:[{ s, d, ps }], channel, velocity }]（格）
 * beats：拍點時間（秒）。回傳 Uint8Array
 */
export function toMidi(tracks, beats, title = 'SongTrace', beatsPerBar = 4) {
  // 開頭的空白（第一拍之前）用幾個四分音符表示，速度設成剛好等於那段時間
  const lead = Math.max(0, beats[0] || 0);
  const pre = lead > 0.01 ? Math.ceil(lead / 10) : 0;
  const off = pre * PPQ;
  const tempo = [];
  const us = sec => Math.max(1, Math.min(0xffffff, Math.round(sec * 1e6)));
  const tempoEv = (t, sec) => tempo.push({ t, o: 0, b: [0xff, 0x51, 0x03, ...u32(us(sec)).slice(1)] });
  if (pre) tempoEv(0, lead / pre);
  for (let i = 0; i < beats.length; i++) {
    const ibi = i + 1 < beats.length ? beats[i + 1] - beats[i] : (beats[i] - beats[i - 1] || 0.5);
    tempoEv(off + i * PPQ, ibi);
  }
  const conductor = trackData([...tempo, { t: 0, o: 0, b: [0xff, 0x58, 0x04, beatsPerBar, 2, 24, 8] }], title);
  const chunks = [chunk('MTrk', conductor)];
  for (const tr of tracks) {
    const ch = tr.channel || 0, vel = tr.velocity || 80;
    const ev = [{ t: 0, o: 0, b: [0xc0 | ch, tr.program || 0] }];
    for (const n of tr.notes) {
      if (n.s < 0) continue;
      const a = off + Math.round(n.s * PER_TICK);
      const b = Math.max(a+1, off + Math.round((n.s + n.d) * PER_TICK) - (tr.performed ? 0 : 10));
      for (const p of n.ps) {
        if (p < 0 || p > 127) continue;
        ev.push({ t: a, o: 2, b: [0x90 | ch, p, n.v??vel] });
        ev.push({ t: b, o: 1, b: [0x80 | ch, p, 0] });
      }
    }
    chunks.push(chunk('MTrk', trackData(ev, tr.name)));
  }
  const header = chunk('MThd', [0, 1, 0, chunks.length, (PPQ >> 8) & 255, PPQ & 255]);
  return new Uint8Array([...header, ...chunks.flat()]);
}

/** 未量化的辨識結果（以秒計）。120 BPM，只為換算時間，不改原音的速度。 */
export function toDetectedMidi(events, mode, title = 'SongTrace') {
  const drum = mode === 'drums', ch = drum ? 9 : 0;
  const program = { piano: 0, guitar: 24, bass: 33 }[mode] ?? 0;
  const at = sec => Math.round(sec * PPQ * 2);
  const data = [{ t: 0, o: 0, b: [0xff, 0x51, 3, 0x07, 0xa1, 0x20] }];
  if (!drum) data.push({ t: 0, o: 0, b: [0xc0 | ch, program] });
  for (const { t, d, p, velocity } of events) {
    if (!Number.isInteger(p) || p < 0 || p > 127 || !Number.isFinite(t) || !Number.isFinite(d) || t < 0 || d <= 0) continue;
    const start = at(t), end = Math.max(start + 1, at(t + d));
    const v = Number.isFinite(velocity) ? Math.max(1, Math.min(127, Math.round(velocity))) : 80;
    data.push({ t: start, o: 2, b: [0x90 | ch, p, v] }, { t: end, o: 1, b: [0x80 | ch, p, 0] });
  }
  return Uint8Array.from([...chunk('MThd', [0, 0, 0, 1, PPQ >> 8, PPQ & 255]), ...chunk('MTrk', trackData(data, title))]);
}
