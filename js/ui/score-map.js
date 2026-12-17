// Canvas painters adapted from stevenmusic/ScrollScore index.html.
// All state belongs to one mounted SongTrace score, including layout caches.
export function scoreMap(mode,notes){
  const drums=mode==='drums';
  const events=drums?[{notes:notes.map(n=>({drum:true,key:n.p}))}]:[];
  const el=document.createElement('canvas');
  el.className='rp-map ss-'+(drums?'drums':'piano');
  el.setAttribute('role','img');
  el.setAttribute('aria-label',drums?'鼓組':'鋼琴鍵盤');
  const ctx=el.getContext('2d');
  const pitches=notes.map(n=>n.p).filter(Number.isFinite);
  let KB_LOW=12*Math.floor(pitches.reduce((a,b)=>Math.min(a,b),128)/12);
  let KB_HIGH=12*Math.ceil(pitches.reduce((a,b)=>Math.max(a,b),0)/12);
  if(!pitches.length){KB_LOW=21;KB_HIGH=108}
  if(KB_HIGH<=KB_LOW)KB_HIGH=KB_LOW+12;
  const KB_WHITE_KEYS=[],KB_WHITE_IDX={};
  for(let p=KB_LOW;p<=KB_HIGH;p++)if(!isBlackKey(p)){KB_WHITE_IDX[p]=KB_WHITE_KEYS.length;KB_WHITE_KEYS.push(p)}
  function isBlackKey(midi){ return [1,3,6,8,10].includes(((midi%12)+12)%12); }
const KB_PRESS = { white: 0.025, whiteMin: 1.5, whiteMax: 5, black: 0.04, blackMin: 1, blackMax: 4, topShade: 0.12, topAlpha: 0.32, sideAlpha: 0.18, blackShadow: 0.5 };
function kbPressDip(len, black){
  const P = KB_PRESS;
  return black ? Math.min(P.blackMax, Math.max(P.blackMin, len * P.black)) : Math.min(P.whiteMax, Math.max(P.whiteMin, len * P.white));
}
let kbShadowScale = 1;   // shadowBlur 不跟著 ctx 的縮放走:在放大 s 倍的小圖上畫光暈時要自己乘 s
function kbRoundRect(ctx, cx, cy, cw, ch, r){
  if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(cx, cy, cw, ch, r); }
  else { ctx.beginPath(); ctx.rect(cx, cy, cw, ch); }
}
// 一個白鍵(kw = 白鍵寬 − 1)/ 黑鍵(含投影到白鍵上的陰影),跟 drawKeyboardDirect 逐行相同
function drawWhiteKey(ctx, kx, y, kw, h, info){
  const staff = info && info.staff, attack = info && info.attack;
  let baseColor = staff === 2 ? ["#fff9ec", "#917f6b"] : staff === 1 ? ["#FFDA7A", "#C4901A"] : ["#FFFDF6", "#DDD6C4"];
  if (attack) baseColor = staff === 2 ? ["#ffffff", "#c9b9a3"] : ["#FFF3CC", "#F2B94B"];
  const g = ctx.createLinearGradient(kx, y, kx, y + h);
  g.addColorStop(0, baseColor[0]); g.addColorStop(0.85, baseColor[1]); g.addColorStop(1, baseColor[1]);
  if (staff) h -= kbPressDip(h, false);   // 按下的鍵往下沉:前緣(畫面下緣)縮短,露出底板(KB_PRESS)
  if (staff) { ctx.save(); ctx.shadowColor = staff === 2 ? "rgba(255,242,218,0.85)" : "rgba(242,185,75,0.85)"; ctx.shadowBlur = (attack ? 24 : 14) * kbShadowScale; }
  kbRoundRect(ctx, kx, y, kw, h, [3, 3, 6, 6]); ctx.fillStyle = g; ctx.fill();
  if (staff) ctx.restore();
  if (staff) {
    // 沉下去的鍵:後端被兩旁的鍵擋住的陰影 + 左右兩側的內陰影
    const sh = ctx.createLinearGradient(kx, y, kx, y + h * KB_PRESS.topShade);
    sh.addColorStop(0, "rgba(0,0,0," + KB_PRESS.topAlpha + ")"); sh.addColorStop(1, "rgba(0,0,0,0)");
    ctx.save(); kbRoundRect(ctx, kx, y, kw, h, [3, 3, 6, 6]); ctx.clip();
    ctx.fillStyle = sh; ctx.fillRect(kx, y, kw, h * KB_PRESS.topShade);
    const sw = Math.max(1, kw * 0.12);
    const sl = ctx.createLinearGradient(kx, 0, kx + sw, 0); sl.addColorStop(0, "rgba(0,0,0," + KB_PRESS.sideAlpha + ")"); sl.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = sl; ctx.fillRect(kx, y, sw, h);
    const sr = ctx.createLinearGradient(kx + kw, 0, kx + kw - sw, 0); sr.addColorStop(0, "rgba(0,0,0," + KB_PRESS.sideAlpha + ")"); sr.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = sr; ctx.fillRect(kx + kw - sw, y, sw, h);
    ctx.restore();
  }
  ctx.strokeStyle = "rgba(0,0,0,0.35)"; ctx.lineWidth = 1;
  kbRoundRect(ctx, kx, y, kw, h, [3, 3, 6, 6]); ctx.stroke();
  if (!staff) {   // 頂端高光只畫在沒按下的鍵(沉下去的鍵後端在陰影裡)
    ctx.strokeStyle = "rgba(255,255,255,0.5)"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(kx + 2, y + 1); ctx.lineTo(kx + kw - 2, y + 1); ctx.stroke();
  }
}
function drawBlackKey(ctx, kx, y, blackW, blackH, info){
  const staff = info && info.staff, attack = info && info.attack;
  let baseColor = staff === 2 ? ["#c9b9a3", "#766652"] : staff === 1 ? ["#F2B94B", "#8A6410"] : ["#3a3a3a", "#0a0a0a"];
  if (attack) baseColor = staff === 2 ? ["#fff6e6", "#917f6b"] : staff === 1 ? ["#FFE39A", "#C4901A"] : baseColor;
  const dip = staff ? kbPressDip(blackH, true) : 0;   // 按下的黑鍵往下沉:變短、投影變短(KB_PRESS)
  blackH -= dip;
  ctx.fillStyle = "rgba(0,0,0,0.45)";
  ctx.fillRect(kx - 1, y + blackH, blackW + 2, staff ? 6 * KB_PRESS.blackShadow : 6);
  const g = ctx.createLinearGradient(kx, y, kx, y + blackH);
  g.addColorStop(0, baseColor[0]); g.addColorStop(1, baseColor[1]);
  if (staff) { ctx.save(); ctx.shadowColor = staff === 2 ? "rgba(255,242,218,0.9)" : "rgba(242,185,75,0.9)"; ctx.shadowBlur = 12 * kbShadowScale; }
  kbRoundRect(ctx, kx, y, blackW, blackH, [2, 2, 4, 4]); ctx.fillStyle = g; ctx.fill();
  if (staff) ctx.restore();
  ctx.fillStyle = "rgba(255,255,255," + (staff ? 0.1 : 0.18) + ")";
  ctx.fillRect(kx + blackW * 0.15, y + 2, blackW * 0.3, blackH * 0.35);
}
function drawKeyboardDirect(ctx, x, y, w, h, activeMap){
  const whiteW = w / KB_WHITE_KEYS.length;
  // 底板陰影,讓整個鍵盤看起來有深度
  const baseGrad = ctx.createLinearGradient(0, y, 0, y + h);
  baseGrad.addColorStop(0, "#050403");
  baseGrad.addColorStop(1, "#0C0A07");
  ctx.fillStyle = baseGrad;
  ctx.fillRect(x, y, w, h);
  // 白鍵、黑鍵跟小圖版(drawKeyboardSprites)用同一組函式畫,兩邊才會一模一樣
  for (let i = 0; i < KB_WHITE_KEYS.length; i++) drawWhiteKey(ctx, x + i * whiteW, y, whiteW - 1, h, activeMap.get(KB_WHITE_KEYS[i]));
  const blackH = h * 0.6, blackW = whiteW * 0.62;
  for (let m = KB_LOW; m <= KB_HIGH; m++) {
    if (!isBlackKey(m)) continue;
    let leftWhite = m - 1;
    while (isBlackKey(leftWhite)) leftWhite--;
    const li = KB_WHITE_IDX[leftWhite];
    if (li === undefined) continue;
    drawBlackKey(ctx, x + (li + 1) * whiteW - blackW / 2, y, blackW, blackH, activeMap.get(m));
  }
}

/* ── 鼓組面板視覺化:鼓譜沒有音高可以對應鋼琴鍵盤,改成畫一整組俯視的爵士鼓(鼓手坐在畫面下方往上看) ──
   整組鼓在一個固定的設計座標系(DRUM_KIT_W × DRUM_KIT_H)裡擺好,繪製時等比縮放到面板裡,
   各部位的相對位置、大小、互相遮疊的關係不管面板長寬比例如何都維持一致,看起來永遠是同一組鼓。
   面板比設計比例扁長時(桌機畫面、橫式匯出),只把「位置」往左右拉開一些,
   部位本身不變形,整組鼓才不會縮在正中間、兩側空一大片。
   拉開幅度不能太大(最多 1.3 倍),不然中鼓會被拉離大鼓、整組鼓散掉。
   擺位照右手鼓手的標準配置:Hi-Hat 左下、Crash 左上、兩顆中鼓架在大鼓上方、
   Floor Tom 右下、Ride 右側、第二片 Crash 在中鼓右上方。
   陣列順序就是繪製順序(由下往上疊):大鼓最底、鼓在中間、銅鈸架得比鼓高所以畫在最上面 */
const DRUM_KIT_W = 1000, DRUM_KIT_H = 300;
const DRUM_KIT_PIECES = [
  { id: "kick",     type: "kick",   label: "Kick",   x: 465, y: 198, w: 150, h: 150 },
  { id: "snare",    type: "drum",   label: "Snare",  x: 262, y: 222, r: 60, lugs: 10 },
  { id: "tomHi",    type: "drum",   label: "Tom 1",  x: 398, y: 104, r: 50, lugs: 6 },
  { id: "tomMid",   type: "drum",   label: "Tom 2",  x: 536, y: 104, r: 54, lugs: 6 },
  { id: "tomFloor", type: "drum",   label: "Floor",  x: 676, y: 222, r: 70, lugs: 8 },
  { id: "hihat",    type: "hihat",  label: "Hi-Hat", x: 84,  y: 222, r: 66 },
  { id: "crash1",   type: "cymbal", label: "Crash",  x: 158, y: 88,  r: 84 },
  // Splash、China 只在樂譜有用到時才畫(drumKitPieces),不然一般鼓譜的鼓組會因為多兩片而變小。
  // Splash 架在 Crash 與 Tom 1 之間的上方;China 跟第二片 Crash 稍微疊在一起(實際鼓組常見的疊架)
  { id: "splash",   type: "splash", label: "Splash", x: 298, y: 34,  r: 40, optional: [55] },
  { id: "crash2",   type: "cymbal", label: "Crash",  x: 692, y: 78,  r: 74 },
  { id: "china",    type: "china",  label: "China",  x: 800, y: 36,  r: 52, optional: [52] },
  { id: "ride",     type: "ride",   label: "Ride",   x: 868, y: 184, r: 98 }
];
// 目前樂譜要畫的鼓件(有用到 Splash/China 才加進來);events 換了才重算
let _drumKitPiecesCache = { ev: null, n: -1, list: null, key: "" };
function drumKitPieces(){
  const evs = typeof events !== "undefined" ? events : [];
  if (_drumKitPiecesCache.ev === evs && _drumKitPiecesCache.n === evs.length) return _drumKitPiecesCache.list;
  const used = new Set();
  for (const ev of evs) for (const n of ev.notes) if (n.drum) used.add(n.key);
  const list = DRUM_KIT_PIECES.filter(p => !p.optional || p.optional.some(k => used.has(k)));
  _drumKitPiecesCache = { ev: evs, n: evs.length, list, key: list.map(p => p.id).join(",") };
  return list;
}
// 每個部位在設計座標裡實際佔到的範圍(大鼓含踏板),用來算縮放與置中
function drumPieceExtent(p){
  if (p.type === "kick") return { hx: p.w / 2, top: p.h / 2, bottom: p.h / 2 + p.h * 0.16 };
  const e = p.r * (p.type === "drum" ? 1.06 : 1.02);
  return { hx: e, top: e, bottom: e };
}
function drumKitBounds(){
  const pieces = drumKitPieces();
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of pieces) {
    const e = drumPieceExtent(p);
    x0 = Math.min(x0, p.x - e.hx); x1 = Math.max(x1, p.x + e.hx);
    y0 = Math.min(y0, p.y - e.top); y1 = Math.max(y1, p.y + e.bottom);
  }
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
}
let _drumFitCache = { w: -1, h: -1, key: "" };
function fitDrumLayout(w, h){
  const pieces = drumKitPieces(), key = _drumKitPiecesCache.key;
  if (_drumFitCache.w === w && _drumFitCache.h === h && _drumFitCache.key === key) return _drumFitCache;
  const B = drumKitBounds();
  const pad = Math.min(w, h) * 0.06; // 留給打擊光暈的邊距,光暈才不會被面板邊緣切掉
  const s = Math.max(0.05, Math.min((w - pad * 2) / B.w, (h - pad * 2) / B.h));
  // 位置可以比尺寸多拉開一點,但每個部位(含自身半徑)都必須仍然完整落在面板內
  let sx = s * 1.3, sy = s * 1.3;
  for (const p of pieces) {
    const e = drumPieceExtent(p);
    const dx = Math.abs(p.x - B.cx);
    if (dx > 1) sx = Math.min(sx, (w / 2 - pad - e.hx * s) / dx);
    const dyTop = B.cy - p.y, dyBot = p.y - B.cy;
    if (dyTop > 1) sy = Math.min(sy, (h / 2 - pad - e.top * s) / dyTop);
    if (dyBot > 1) sy = Math.min(sy, (h / 2 - pad - e.bottom * s) / dyBot);
  }
  _drumFitCache = { w, h, key, B, s, sx: Math.max(s, sx), sy: Math.max(s, sy) };
  return _drumFitCache;
}

/* 鼓組面板剛好需要的高度(使用者反映,2026-10:鼓組上下有黑色空位):鼓組被寬度限制住時,面板再高也只是上下多出黑邊。
   找出「再高鼓組也不會變大、位置也不會再拉開」的最小高度,畫面上與匯出影片的面板都不超過這個高度,多出來的空間給樂譜 */
function drumKitNaturalH(w){
  const sW = fitDrumLayout(w, w * 4).s;   // 只受寬度限制時的大小
  let lo = 1, hi = w * 4;
  for (let k = 0; k < 30; k++) {
    const mid = (lo + hi) / 2, f = fitDrumLayout(w, mid);
    if (f.s >= sW * 0.999 && f.sy >= f.sx * 0.999) hi = mid; else lo = mid;
  }
  return Math.ceil(hi);
}

function mixColor(base, accent, t, alpha){
  t = Math.max(0, Math.min(1, t));
  const r = Math.round(base[0] + (accent[0] - base[0]) * t);
  const g = Math.round(base[1] + (accent[1] - base[1]) * t);
  const b = Math.round(base[2] + (accent[2] - base[2]) * t);
  return "rgba(" + r + "," + g + "," + b + "," + alpha + ")";
}
function mixColor2(base, accent, t){ // 同 mixColor,但回傳 [r,g,b] 陣列,給需要兩段混色的地方用
  t = Math.max(0, Math.min(1, t));
  return base.map((v, i) => v + (accent[i] - v) * t);
}
// 銅鈸=偏亮的香檳金、鼓皮=深一點的琥珀金,同一個暖色家族(跟琴鍵發光同一套視覺語言)
const DRUM_ACCENT = [242, 185, 75], CYMBAL_ACCENT = [255, 226, 150];

/* 打擊光暈 + 往外擴散的漣漪。用徑向漸層畫光暈,不用 shadowBlur:
   匯出影片每幀都要整組重畫,shadowBlur 在大畫布上很吃效能。
   ripples:這個鼓件最近每一下各自一圈(p 擴散進度 0~1、v 力度強度),滾奏/裝飾音看得出一下一下;
   光暈範圍跟著強度變大(重音的光暈比一般擊打大) */
function drawHitGlow(ctx, cx, cy, R, accent, intensity, ripples){
  const c = accent[0] + "," + accent[1] + "," + accent[2];
  if (intensity > 0) {
    const outer = R * (1.3 + 0.3 * intensity);
    const g = ctx.createRadialGradient(cx, cy, R * 0.7, cx, cy, outer);
    g.addColorStop(0, "rgba(" + c + "," + (0.55 * intensity) + ")");
    g.addColorStop(1, "rgba(" + c + ",0)");
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, outer, 0, Math.PI * 2); ctx.fill();
  }
  if (!ripples) return;
  for (const r of ripples) {
    const a = 0.75 * r.v * Math.pow(1 - r.p, 1.3);
    if (a < 0.02) continue;

    ctx.strokeStyle = "rgba(" + c + "," + a.toFixed(3) + ")";
    ctx.lineWidth = Math.max(1, R * (0.018 + 0.026 * r.v) * (1 - 0.5 * r.p));
    ctx.beginPath(); ctx.arc(cx, cy, R * (1.04 + r.p * (0.28 + 0.26 * r.v)), 0, Math.PI * 2); ctx.stroke();
  }
}
/* 落地陰影:鼓件底下一片柔和的暗影,整組鼓才像放在地上(以前每個鼓件像浮在黑色背景上)。
   銅鈸架得比較高,陰影離得遠、比較淡 */
function drawPieceShadow(ctx, cx, cy, R, high){
  const ox = R * (high ? 0.1 : 0.05), oy = R * (high ? 0.2 : 0.11), a = high ? 0.32 : 0.5;
  const g = ctx.createRadialGradient(cx + ox, cy + oy, R * 0.6, cx + ox, cy + oy, R * 1.2);
  g.addColorStop(0, "rgba(0,0,0," + a + ")");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(cx + ox, cy + oy, R * 1.2, 0, Math.PI * 2); ctx.fill();
}

/* 部位名稱:字級跟著部位實際畫出來的尺寸走(匯出畫布大,字才會跟著放大),但不小於 KIT_LABEL_MIN_PX、
   寬度不超過部位的 1.7 倍半徑。鼓組面板裡先收集起來(_kitLabelQueue),全部部位畫完才一起畫在最上層
   (以前跟著部位一起畫,後面部位的光暈/陰影/漣漪會蓋上去)。
   全有或全無(2026-10,使用者反映「有的名字不見了」後請 Claude 評估):每個名字都能用 ≥ 7px 而且放得進自己的部位才寫,
   只要有一個做不到,整個面板都不寫。實測照比例的字級:手機直式 5.3~8.8px(放大到 7px 放得下 → 寫)、
   手機橫放(面板 64px 高)3.1~5.1px(放大會比鼓還寬 → 不寫)、平板/桌機 7.2~11.9px、匯出影片 10px 以上 */
const KIT_LABEL_MIN_PX = 7;
let _kitLabelQueue = null;
const kitLabelFont = fs => "700 " + fs.toFixed(1) + "px 'Noto Serif TC', serif";   // 跟 ScrollScore 標題同一套字型(Noto Serif TC)
function kitLabelSize(ctx, R, text){
  let fontSize = Math.min(Math.max(R * 0.32, KIT_LABEL_MIN_PX), 42);
  ctx.font = kitLabelFont(fontSize);
  const tw = ctx.measureText(text).width, maxW = R * 1.7;
  if (tw > maxW) fontSize *= maxW / tw;
  return fontSize;
}
function drawPieceLabel(ctx, cx, cy, R, text, color, fontSize){
  if (_kitLabelQueue) { _kitLabelQueue.push([cx, cy, R, text, color]); return; }
  if (fontSize == null) fontSize = kitLabelSize(ctx, R, text);
  if (fontSize < KIT_LABEL_MIN_PX - 0.05) return;
  ctx.font = kitLabelFont(fontSize);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = color;
  ctx.fillText(text, cx, cy);
}

/* 鼓(小鼓/中鼓/落地鼓)俯視:鉻色鼓框 + 一圈螺絲耳 + 霧面白鼓皮。
   rimIntensity 是邊擊(cross stick)專用:棒子打在鼓框上,所以亮的是鼓框不是鼓皮。
   打擊時鼓皮靠鼓手那側(下方)多一個鼓棒落點的亮點 */
function drawDrumTop(ctx, cx, cy, R, lugs, intensity, rimIntensity, label, ripples){
  drawHitGlow(ctx, cx, cy, R, DRUM_ACCENT, Math.max(intensity, rimIntensity), ripples);
  // 螺絲耳:沿鼓框外緣均勻分布,先畫,讓鼓框蓋住內側一半
  ctx.fillStyle = "#8d9197";
  for (let i = 0; i < lugs; i++) {
    const a = (i / lugs) * Math.PI * 2 + Math.PI / lugs;
    ctx.save();
    ctx.translate(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
    ctx.rotate(a);
    ctx.beginPath();
    ctx.rect(-R * 0.03, -R * 0.045, R * 0.09, R * 0.09);
    ctx.fill();
    ctx.restore();
  }
  // 鼓框:斜向線性漸層做出金屬反光
  const hoop = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
  hoop.addColorStop(0, mixColor([232, 234, 238], DRUM_ACCENT, rimIntensity, 1));
  hoop.addColorStop(0.5, mixColor([128, 132, 140], DRUM_ACCENT, rimIntensity, 1));
  hoop.addColorStop(1, mixColor([52, 55, 60], DRUM_ACCENT, rimIntensity * 0.7, 1));
  ctx.fillStyle = hoop;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
  // 鼓皮:霧面白(coated),光源在左上
  const head = ctx.createRadialGradient(cx - R * 0.28, cy - R * 0.32, R * 0.05, cx, cy, R * 0.9);
  head.addColorStop(0, mixColor([252, 251, 247], DRUM_ACCENT, intensity * 0.55, 1));
  head.addColorStop(0.65, mixColor([231, 227, 218], DRUM_ACCENT, intensity * 0.75, 1));
  head.addColorStop(1, mixColor([188, 182, 170], DRUM_ACCENT, intensity * 0.6, 1));
  ctx.fillStyle = head;
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.9, 0, Math.PI * 2); ctx.fill();
  // 鼓棒落點:鼓手那側(下方)偏中間,打下去瞬間一個小亮點
  if (intensity > 0.05) {
    const hx = cx - R * 0.08, hy = cy + R * 0.22;
    const hg = ctx.createRadialGradient(hx, hy, 0, hx, hy, R * 0.32);
    hg.addColorStop(0, "rgba(255,246,222," + (0.85 * intensity).toFixed(3) + ")");
    hg.addColorStop(1, "rgba(255,246,222,0)");
    ctx.fillStyle = hg;
    ctx.beginPath(); ctx.arc(hx, hy, R * 0.32, 0, Math.PI * 2); ctx.fill();
  }
  // 鼓皮邊緣的 collar(鼓皮翻過鼓身邊緣形成的一圈微陰影)
  ctx.strokeStyle = "rgba(0,0,0,0.12)";
  ctx.lineWidth = Math.max(0.5, R * 0.03);
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.85, 0, Math.PI * 2); ctx.stroke();
  // 左上角的柔和反光
  ctx.strokeStyle = "rgba(255,255,255,0.6)";
  ctx.lineWidth = Math.max(1, R * 0.04);
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.72, Math.PI * 1.08, Math.PI * 1.42); ctx.stroke();
  drawPieceLabel(ctx, cx, cy, R, label, "rgba(40,30,20,0.82)");
}

/* 大鼓俯視:從上面看是一段橫躺的圓筒(前後兩個鼓框),鼓手那一側(下方)接著踏板。
   中鼓架在大鼓上方,所以大鼓上半段會被中鼓蓋住,跟實體鼓組一樣。
   踏板(2026-10 改大):踏板底座 + 連桿 + 毛氈鼓槌,平常鼓槌離鼓皮一段距離,打下去往前貼上鼓皮,踏板被踩下(變短變暗) */
function drawKickTop(ctx, cx, cy, W, H, intensity, label, ripples){
  const x0 = cx - W / 2, y0 = cy - H / 2, y1 = cy + H / 2;
  // 大鼓是長方形,圓形漣漪套上去很怪:光暈 + 鼓身外框一圈圈往外擴的方框
  drawHitGlow(ctx, cx, cy + H * 0.1, W * 0.62, DRUM_ACCENT, intensity, null);
  // 鼓身:酒紅亮漆,橫向漸層做出圓筒的立體感
  const shell = ctx.createLinearGradient(x0, 0, x0 + W, 0);
  shell.addColorStop(0, mixColor([46, 14, 12], DRUM_ACCENT, intensity * 0.35, 1));
  shell.addColorStop(0.35, mixColor([128, 38, 30], DRUM_ACCENT, intensity * 0.55, 1));
  shell.addColorStop(0.5, mixColor([160, 58, 44], DRUM_ACCENT, intensity * 0.65, 1));
  shell.addColorStop(0.7, mixColor([104, 28, 22], DRUM_ACCENT, intensity * 0.5, 1));
  shell.addColorStop(1, mixColor([36, 10, 9], DRUM_ACCENT, intensity * 0.3, 1));
  ctx.fillStyle = shell;
  ctx.fillRect(x0, y0, W, H);
  // 鼓身上的木紋/漆面反光(一條縱向亮帶)
  const gloss = ctx.createLinearGradient(x0, 0, x0 + W, 0);
  gloss.addColorStop(0.36, "rgba(255,220,200,0)");
  gloss.addColorStop(0.44, "rgba(255,220,200,0.16)");
  gloss.addColorStop(0.52, "rgba(255,220,200,0)");
  ctx.fillStyle = gloss;
  ctx.fillRect(x0, y0, W, H);
  // 前後兩個鼓框
  const hoopH = H * 0.08;
  const hoop = ctx.createLinearGradient(x0, 0, x0 + W, 0);
  hoop.addColorStop(0, "#1c1d20"); hoop.addColorStop(0.45, "#9aa0a8"); hoop.addColorStop(1, "#1c1d20");
  ctx.fillStyle = hoop;
  ctx.fillRect(x0 - W * 0.02, y0, W * 1.04, hoopH);
  ctx.fillRect(x0 - W * 0.02, y1 - hoopH, W * 1.04, hoopH);
  if (intensity > 0) {
    ctx.strokeStyle = "rgba(" + DRUM_ACCENT.join(",") + "," + (0.85 * intensity) + ")";
    ctx.lineWidth = Math.max(1, W * 0.025);
    ctx.strokeRect(x0 - W * 0.03, y0 - W * 0.01, W * 1.06, H + W * 0.02);
  }
  for (const r of ripples || []) {
    const a = 0.7 * r.v * Math.pow(1 - r.p, 1.3);
    if (a < 0.02) continue;
    const g = W * (0.04 + r.p * (0.08 + 0.07 * r.v));
    ctx.strokeStyle = "rgba(" + DRUM_ACCENT.join(",") + "," + a.toFixed(3) + ")";
    ctx.lineWidth = Math.max(1, W * (0.012 + 0.014 * r.v) * (1 - 0.5 * r.p));
    ctx.strokeRect(x0 - g, y0 - g, W + g * 2, H + g * 2);
  }
  // 踏板:底座(踏下去時變短、變暗,像腳往下踩) + 連桿 + 毛氈鼓槌
  const pedalTop = y1 + H * 0.015, pedalH = H * 0.145 * (1 - 0.18 * intensity), pedalW = W * 0.26;
  ctx.fillStyle = "#24262a";
  ctx.beginPath();
  ctx.moveTo(cx - pedalW * 0.42, pedalTop); ctx.lineTo(cx + pedalW * 0.42, pedalTop);
  ctx.lineTo(cx + pedalW * 0.5, pedalTop + pedalH); ctx.lineTo(cx - pedalW * 0.5, pedalTop + pedalH);
  ctx.closePath(); ctx.fill();
  const plate = ctx.createLinearGradient(0, pedalTop, 0, pedalTop + pedalH);
  plate.addColorStop(0, mixColor([96, 100, 108], DRUM_ACCENT, intensity * 0.3, 1));
  plate.addColorStop(1, mixColor([58, 61, 67], DRUM_ACCENT, intensity * 0.2, 1));
  ctx.fillStyle = plate;
  ctx.fillRect(cx - pedalW * 0.3, pedalTop + pedalH * 0.12, pedalW * 0.6, pedalH * 0.76);
  // 鼓槌:平常停在離鼓皮約 0.09H 的地方,打下去貼上鼓皮
  const beaterR = W * 0.05;
  const beaterY = y1 + beaterR * 0.35 + (1 - intensity) * H * 0.075;
  ctx.strokeStyle = "#a7acb4";
  ctx.lineWidth = Math.max(1, W * 0.014);
  ctx.beginPath(); ctx.moveTo(cx, pedalTop + pedalH * 0.85); ctx.lineTo(cx, beaterY); ctx.stroke();
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.beginPath(); ctx.arc(cx + beaterR * 0.15, beaterY + beaterR * 0.25, beaterR, 0, Math.PI * 2); ctx.fill();
  const felt = ctx.createRadialGradient(cx - beaterR * 0.3, beaterY - beaterR * 0.3, beaterR * 0.1, cx, beaterY, beaterR);
  felt.addColorStop(0, mixColor([250, 247, 240], DRUM_ACCENT, intensity * 0.6, 1));
  felt.addColorStop(1, mixColor([196, 190, 178], DRUM_ACCENT, intensity * 0.5, 1));
  ctx.fillStyle = felt;
  ctx.beginPath(); ctx.arc(cx, beaterY, beaterR, 0, Math.PI * 2); ctx.fill();
  // 名稱寫在沒被中鼓蓋住的下半段
  drawPieceLabel(ctx, cx, cy + H * 0.2, W * 0.42, label, "rgba(255,238,220,0.9)");
}

/* 銅鈸俯視:青銅漸層 + 車床紋(同心細圈) + 金屬交叉反光 + 中央鈸碗 + 氈墊螺帽。
   bellIntensity 只給 Ride 用:敲鈴心(ride bell)時只亮中間的鈸碗,一眼就能跟一般 ride 區分。
   opts.sway(約 −1~1):打擊後的晃動——鈸面沿一條斜軸稍微傾斜(壓扁一點、往一邊偏)、反光帶跟著轉;
   opts.style:"china"(深色、邊緣上翹的一圈)、"splash"(小而亮) */
const CYMBAL_PALETTE = {
  normal: [[246, 222, 150], [206, 164, 86], [150, 110, 50], [96, 68, 30]],
  splash: [[250, 232, 170], [222, 184, 104], [166, 124, 58], [108, 78, 34]],
  china:  [[226, 176, 112], [178, 116, 58], [122, 70, 30], [74, 40, 16]]
};
function drawCymbalTop(ctx, cx, cy, R, intensity, bellIntensity, bellRatio, opts){
  const sway = (opts && opts.sway) || 0, style = (opts && opts.style) || "normal";
  drawHitGlow(ctx, cx, cy, R, CYMBAL_ACCENT, intensity, opts && opts.ripples);
  ctx.save();
  if (sway) {
    // 晃動:沿 −35° 的軸傾斜(垂直於軸的方向壓扁最多 9%),整片往傾斜那側偏一點
    const axis = -0.6;
    ctx.translate(cx, cy);
    ctx.rotate(axis);
    ctx.translate(R * 0.035 * sway, 0);
    ctx.scale(1, 1 - 0.09 * Math.min(1, Math.abs(sway)));
    ctx.rotate(-axis);
    ctx.translate(-cx, -cy);
  }
  const pal = CYMBAL_PALETTE[style] || CYMBAL_PALETTE.normal;
  const fx = cx - R * 0.2 + R * 0.18 * sway, fy = cy - R * 0.25;
  const body = ctx.createRadialGradient(fx, fy, R * 0.05, cx, cy, R);
  body.addColorStop(0, mixColor(pal[0], CYMBAL_ACCENT, intensity, 1));
  body.addColorStop(0.4, mixColor(pal[1], CYMBAL_ACCENT, intensity * 0.85, 1));
  body.addColorStop(0.8, mixColor(pal[2], CYMBAL_ACCENT, intensity * 0.6, 1));
  body.addColorStop(1, mixColor(pal[3], CYMBAL_ACCENT, intensity * 0.4, 1));
  ctx.fillStyle = body;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
  // 車床紋:一圈圈明暗交錯的細紋
  ctx.lineWidth = Math.max(0.5, R * 0.012);
  const lathe = style === "china" ? 9 : 14, edge = style === "china" ? 0.8 : 1;
  for (let k = 0; k < lathe; k++) {
    const t = bellRatio + (edge - bellRatio) * (k + 0.5) / lathe;
    ctx.strokeStyle = k % 2 ? "rgba(255,245,210,0.13)" : "rgba(60,38,10,0.13)";
    ctx.beginPath(); ctx.arc(cx, cy, R * t, 0, Math.PI * 2); ctx.stroke();
  }
  // China:最外圈往上翹的一圈(較亮的外緣 + 內側一條摺線陰影)
  if (style === "china") {
    ctx.lineWidth = R * 0.17;

    ctx.strokeStyle = mixColor([196, 138, 76], CYMBAL_ACCENT, intensity * 0.6, 0.85);
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.905, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = Math.max(1, R * 0.025);
    ctx.strokeStyle = "rgba(40,18,4,0.55)";
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.815, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = "rgba(255,232,190,0.35)";
    ctx.lineWidth = Math.max(0.5, R * 0.015);
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.975, Math.PI * 1.05, Math.PI * 1.5); ctx.stroke();
  }
  // 金屬鈸面特有的交叉反光(兩道對角亮帶),晃動時跟著轉;舊版瀏覽器沒有 createConicGradient 就略過
  if (ctx.createConicGradient) {
    const sheen = ctx.createConicGradient(-Math.PI / 4 + sway * 0.7, cx, cy);
    sheen.addColorStop(0, "rgba(255,255,255,0.28)");
    sheen.addColorStop(0.1, "rgba(255,255,255,0)");
    sheen.addColorStop(0.4, "rgba(255,255,255,0)");
    sheen.addColorStop(0.5, "rgba(255,255,255,0.22)");
    sheen.addColorStop(0.6, "rgba(255,255,255,0)");
    sheen.addColorStop(0.9, "rgba(255,255,255,0)");
    sheen.addColorStop(1, "rgba(255,255,255,0.28)");
    ctx.fillStyle = sheen;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
  }
  ctx.strokeStyle = "rgba(40,26,8,0.7)";
  ctx.lineWidth = Math.max(1, R * 0.02);
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
  // 鈸碗
  const bR = R * bellRatio;
  if (bellIntensity > 0) drawHitGlow(ctx, cx, cy, bR * 1.9, CYMBAL_ACCENT, Math.min(1, bellIntensity * 1.3), null);
  const bell = ctx.createRadialGradient(cx - bR * 0.35, cy - bR * 0.4, bR * 0.1, cx, cy, bR);
  // 鈸碗本來就是亮金色,混入同色系的 accent 幾乎看不出變化,鈴心打擊改成閃近白色
  const BELL_FLASH = [255, 252, 236];
  const bellBase = style === "china" ? [[236, 196, 140], [140, 88, 40]] : [[255, 238, 180], [168, 124, 58]];
  bell.addColorStop(0, mixColor(mixColor2(bellBase[0], CYMBAL_ACCENT, intensity), BELL_FLASH, bellIntensity, 1));
  bell.addColorStop(1, mixColor(mixColor2(bellBase[1], CYMBAL_ACCENT, intensity * 0.7), BELL_FLASH, bellIntensity * 0.85, 1));
  ctx.fillStyle = bell;
  ctx.beginPath(); ctx.arc(cx, cy, bR, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "rgba(60,38,10,0.35)";
  ctx.lineWidth = Math.max(0.5, R * 0.012);
  ctx.stroke();
  // 氈墊 + 螺帽
  ctx.fillStyle = "#2a2522";
  ctx.beginPath(); ctx.arc(cx, cy, Math.max(1.5, R * 0.055), 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#b9bcc2";
  ctx.beginPath(); ctx.arc(cx, cy, Math.max(0.8, R * 0.025), 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

/* Hi-Hat:上下兩片。閉合時下片只露出一圈細邊;開放打擊時上片往上抬、兩片錯開,
   露出較大的下片邊緣和中間的陰影縫隙,名稱也換成「Open」,開/閉一眼就分得出來。開放時上片會晃 */
function drawHiHatTop(ctx, cx, cy, R, closedI, openI, ripples, sway){
  const lift = R * 0.13 * openI;
  const I = Math.max(closedI, openI);
  drawCymbalTop(ctx, cx + R * 0.05 + lift * 0.3, cy + R * 0.06 + lift * 0.4, R * 0.98, I * 0.6, 0, 0.26);
  if (lift > 0.5) {
    ctx.fillStyle = "rgba(0,0,0," + (0.35 * openI) + ")";
    ctx.beginPath(); ctx.arc(cx - lift * 0.1, cy - lift * 0.1, R * 1.01, 0, Math.PI * 2); ctx.fill();
  }
  drawCymbalTop(ctx, cx - lift * 0.4, cy - lift * 0.6, R, I, 0, 0.26, { ripples, sway });
  drawPieceLabel(ctx, cx - lift * 0.4, cy - lift * 0.6 + R * 0.55, R, openI > 0.3 ? "Open" : "Hi-Hat", "rgba(48,30,6,0.85)");
}

// labelsOn:App 畫面只在一般解析度螢幕寫鼓件名稱(2026-10 使用者決定:畫布是 CSS 像素,高解析度螢幕上小字會糊,
// 又不想提高解析度吃效能;不會糊的就寫),匯出影片(畫布夠大、字 10px 以上)照常寫
function drawDrumKit(ctx, x, y, w, h, activeMap, labelsOn = true){
  const baseGrad = ctx.createLinearGradient(0, y, 0, y + h);
  baseGrad.addColorStop(0, "#050403");
  baseGrad.addColorStop(1, "#0C0A07");
  ctx.fillStyle = baseGrad;
  ctx.fillRect(x, y, w, h);

  const fit = fitDrumLayout(w, h);
  const B = fit.B;
  const px = v => x + w / 2 + (v - B.cx) * fit.sx;
  const py = v => y + h / 2 + (v - B.cy) * fit.sy;
  // 鼓底下的地毯:一片很淡的暖色橢圓,讓整組鼓有「放在同一塊地上」的整體感,而不是零件浮在黑色背景上
  const rugRx = (B.w * fit.sx) * 0.52, rugRy = (B.h * fit.sy) * 0.58;
  const rug = ctx.createRadialGradient(x + w / 2, y + h / 2, 0, x + w / 2, y + h / 2, rugRx);
  rug.addColorStop(0, "rgba(92,64,40,0.22)");
  rug.addColorStop(1, "rgba(92,64,40,0)");
  ctx.save();
  ctx.translate(x + w / 2, y + h / 2); ctx.scale(1, rugRy / rugRx); ctx.translate(-(x + w / 2), -(y + h / 2));
  ctx.fillStyle = rug;
  ctx.beginPath(); ctx.arc(x + w / 2, y + h / 2, rugRx, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  const s = fit.s;
  _kitLabelQueue = [];
  const act = id => activeMap.get(id) || 0;
  const rip = id => (activeMap.ripples && activeMap.ripples.get(id)) || null;
  const sw = id => (activeMap.sway && activeMap.sway.get(id)) || 0;
  for (const p of drumKitPieces()) {
    const cx = px(p.x), cy = py(p.y);
    // 陰影跟著繪製順序畫:後畫的鼓件(例如中鼓)的陰影會落在先畫的(大鼓)上面
    if (p.type === "kick") {
      const W = p.w * s, H = p.h * s;
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.fillRect(cx - W / 2 + W * 0.04, cy - H / 2 + H * 0.06, W * 1.02, H * 1.0);
    } else drawPieceShadow(ctx, cx, cy, p.r * s, p.type !== "drum");
    switch (p.type) {
      case "kick":   drawKickTop(ctx, cx, cy, p.w * s, p.h * s, act("kick"), p.label, rip("kick")); break;
      case "drum": {
        const rips = p.id === "snare" ? (rip("snare") || []).concat(rip("snareRim") || []) : rip(p.id);
        drawDrumTop(ctx, cx, cy, p.r * s, p.lugs, act(p.id), p.id === "snare" ? act("snareRim") : 0, p.label, rips);
        break;
      }
      case "hihat":  drawHiHatTop(ctx, cx, cy, p.r * s, act("hihat"), act("hihatOpen"), (rip("hihat") || []).concat(rip("hihatOpen") || []), sw("hihatOpen")); break;
      case "ride":
        drawCymbalTop(ctx, cx, cy, p.r * s, act("ride"), act("rideBell"), 0.24, { ripples: (rip("ride") || []).concat(rip("rideBell") || []), sway: sw("ride") });
        drawPieceLabel(ctx, cx, cy + p.r * s * 0.55, p.r * s * 0.85, p.label, "rgba(48,30,6,0.85)");
        break;
      default: {
        const style = p.type === "china" ? "china" : p.type === "splash" ? "splash" : "normal";
        drawCymbalTop(ctx, cx, cy, p.r * s, act(p.id), 0, style === "china" ? 0.17 : 0.2, { ripples: rip(p.id), sway: sw(p.id), style });
        // 小片的 Splash 字放大一點才讀得到
        drawPieceLabel(ctx, cx, cy + p.r * s * 0.55, p.r * s * (p.type === "splash" ? 1.15 : 0.9), p.label, style === "china" ? "rgba(255,236,206,0.92)" : "rgba(48,30,6,0.85)");
      }
    }
  }
  // 名稱最後一起畫(不會被其他部位的光暈、陰影、漣漪蓋住);有任何一個太小或放不下就全部不寫
  const showLabels = labelsOn; const labels = _kitLabelQueue; _kitLabelQueue = null;
  const sizes = labels.map(l => kitLabelSize(ctx, l[2], l[3]));
  if (showLabels && sizes.every(fs => fs >= KIT_LABEL_MIN_PX - 0.05)) labels.forEach((l, i) => drawPieceLabel(ctx, ...l, sizes[i]));
}

const DRUM_PIECES = {
  35: "kick", 36: "kick",
  38: "snare", 40: "snare", 39: "snare",
  37: "snareRim", // 邊擊:亮鼓框而不是鼓皮
  42: "hihat", 44: "hihat",
  46: "hihatOpen",
  48: "tomHi", 50: "tomHi",
  45: "tomMid", 47: "tomMid",
  41: "tomFloor", 43: "tomFloor",
  49: "crash1", 55: "splash",
  57: "crash2", 52: "china",
  51: "ride", 59: "ride",
  53: "rideBell" // 鈴心:只亮中間的鈸碗
};


  let signature='',recent=[],now=0;
  function draw(){
    const w=el.clientWidth,h=el.clientHeight;
    if(!w||!h)return;
    const scale=Math.min(2,window.devicePixelRatio||1);
    kbShadowScale=scale;
    if(el.width!==Math.round(w*scale)||el.height!==Math.round(h*scale)){
      el.width=Math.round(w*scale);el.height=Math.round(h*scale);
    }
    ctx.save();
    ctx.setTransform(scale,0,0,scale,0,0);
    const active=new Map();
    if(drums){
      active.ripples=new Map();
      for(const n of recent){
        const part=DRUM_PIECES[n.p]||({tom:'tomMid',snare:'snare',kick:'kick',cymbal:'hihat'})[n.type];
        const age=Math.max(0,now-n.t);
        active.set(part,Math.max(active.get(part)||0,Math.max(0,1-age/.22)));
        if(!active.ripples.has(part))active.ripples.set(part,[]);
        active.ripples.get(part).push({p:Math.min(1,age/.36),v:1});
      }
      drawDrumKit(ctx,0,0,w,h,active);
    }else{
      for(const n of recent)active.set(n.p,{staff:n.staff===2?2:1,attack:now-n.t<.11});
      drawKeyboardDirect(ctx,0,0,w,h,active);
    }
    ctx.restore();
  }
  const resize=new ResizeObserver(draw);
  resize.observe(el);
  return {el,page(){},highlight(playing,time){
    now=time;
    recent=drums?notes.filter(n=>n.t<=time+.012&&time-n.t<.36):playing;
    const next=recent.map(n=>n.p+'/'+n.t+'/'+(drums?Math.floor((time-n.t)*30):Number(time-n.t<.11))).join(',');
    if(next!==signature){signature=next;draw()}
  },destroy(){resize.disconnect()}};
}
