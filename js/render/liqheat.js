// Orderbuch-Heatmap wie in ATAS: Limit-Orders (Liquidität) je Preis über die Zeit hinter den Kerzen,
// hell = viele Kontrakte. Rechts am Rand das aktuelle Orderbuch (DOM) als Balken: Asks rot oben, Bids grün unten.
// Gezeichnet wird über ein Bild im Speicher (eine Spalte je Zeitschritt, eine Zeile je Preisstufe), skaliert auf die Kerzen.
import { heatSize } from '../atas.js';
import { floorIndex } from '../util.js';

export const LIQ_PALETTES = {
  // wie DeepDOM: Asks lila/magenta über dem Kurs, Bids grün darunter (zwei Verläufe)
  deepdom: { ask: ['#14061f', '#2c0b4a', '#4a1477', '#7022a8', '#9b35d6', '#c860f0', '#e7a6ff', '#f6dcff'], bid: ['#03150c', '#06301a', '#0b4f2b', '#11753e', '#1aa053', '#3fd277', '#93efb1', '#d9ffe6'] },
  // wie Bookmap: tiefes Lila → Magenta → Rot → Orange → Gelb → Weiß
  bookmap: ['#0d0620', '#24104f', '#4a157f', '#7c1a8f', '#b0207a', '#e0304f', '#ff6a2b', '#ffb21f', '#fff176', '#ffffff'],
  atas: ['#0b1c45', '#0f3a8f', '#1260c4', '#0b9bd6', '#19c7a5', '#7fe04a', '#f4e23a', '#ff9f1c', '#ff4a1c', '#fff4e6'],
  feuer: ['#2a0700', '#5c1200', '#9a2300', '#d64000', '#ff7300', '#ffaa00', '#ffdd55', '#ffffff'],
  grau: ['#0e0e10', '#2a2a2e', '#4a4a50', '#707078', '#9a9aa2', '#c8c8ce', '#ffffff'],
  // Weiß → Grau → Schwarz (ab 1.9.15, Ansicht „Ausführung“ im weißen Layout): leer = weiß, große Wände schwarz
  weissgrau: ['#f3f4f6', '#e4e6ea', '#d3d5db', '#bfc2c9', '#a6a9b2', '#898d97', '#6a6e79', '#494c56', '#272a31', '#000000'],
  // für das helle Design: wenig Liquidität fast durchsichtig, Wände kräftig (Asks pink/violett, Bids grün)
  hell: { ask: ['#fbf1f7', '#f5d9e9', '#eab5d5', '#dc88bb', '#c9579d', '#ad2e80', '#841661', '#560a3e'], bid: ['#f0f9f3', '#d6f0e0', '#aee3c4', '#7bd0a0', '#48b87b', '#229a5b', '#107440', '#064a27'] },
};

function hexRgb(h) {
  const m = /^#?([0-9a-f]{6})/i.exec(h || '');
  const n = m ? parseInt(m[1], 16) : 0x888888;
  return [n >> 16, (n >> 8) & 255, n & 255];
}

/** Farbtabelle je Byte (Größe log-kodiert) → RGBA als Uint32 (ImageData, little endian: ABGR). */
export function makeLut(pal, sMax, minSize, opacity, gamma, floor = 0.3) {
  const stops = pal.map(hexRgb);
  const lut = new Uint32Array(256);
  for (let b = 1; b < 256; b++) {
    const size = heatSize(b);
    if (size < minSize) continue;
    const x = Math.min(1, size / Math.max(1e-9, sMax));
    const xc = Math.pow(x, gamma);
    const f = xc * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(f)), w = f - i;
    const c0 = stops[i], c1 = stops[i + 1];
    const r = c0[0] + (c1[0] - c0[0]) * w, g = c0[1] + (c1[1] - c0[1]) * w, bl = c0[2] + (c1[2] - c0[2]) * w;
    // kleine Größen bleiben dunkel und laufen aus – nur echte Liquidität leuchtet (wie ATAS)
    const a = Math.round(255 * opacity * Math.min(1, floor + x * 6));
    lut[b] = (a << 24 | Math.round(bl) << 16 | Math.round(g) << 8 | Math.round(r)) >>> 0;
  }
  return lut;
}

const cache = new WeakMap();   // Heatmap-Stand → gebautes Bild

/** Bild aus den Spalten i0..i1 bauen (eine Spalte je Zeitschritt, oben = höchster Preis). */
export function buildImage(h, i0, i1, lutB, lutA, lutKey) {
  let c = cache.get(h);
  const key = `${h.ver}|${i0}|${i1}|${lutKey}`;
  if (c && c.key === key) return c;
  let lo = Infinity, hi = -Infinity;
  for (let i = i0; i <= i1; i++) { const x = h.cols[i]; if (x.p0 < lo) lo = x.p0; if (x.p0 + x.v.length - 1 > hi) hi = x.p0 + x.v.length - 1; }
  const W = i1 - i0 + 1, H = hi - lo + 1;
  if (!(W > 0 && H > 0) || W * H > 16e6) return null;
  const cv = c?.cv && c.cv.width >= W && c.cv.height >= H && c.cv.width <= W * 2 && c.cv.height <= H * 2 ? c.cv : document.createElement('canvas');
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const g = cv.getContext('2d');
  const img = g.createImageData(W, H);
  const d = new Uint32Array(img.data.buffer);
  for (let x = 0; x < W; x++) {
    const col = h.cols[i0 + x], v = col.v, base = hi - col.p0, cut = col.mid - col.p0;   // bis cut: Bids, darüber Asks
    for (let k = 0; k < v.length; k++) {
      const b = v[k];
      if (b) d[(base - k) * W + x] = (k <= cut ? lutB : lutA)[b];
    }
  }
  g.putImageData(img, 0, 0);
  c = { key, cv, lo, hi, i0, i1, W, H };
  cache.set(h, c);
  return c;
}

/** Index der ersten Spalte mit t >= x. */
function lowerBound(cols, x) {
  let a = 0, b = cols.length;
  while (a < b) { const m = (a + b) >> 1; if (cols[m].t < x) a = m + 1; else b = m; }
  return a;
}

export function drawLiqHeat(ctx, o, env) {
  const { bars, xOf, yOf, W, H, hr, vr2, vr, series, step, lastIdx } = env;
  const s = o.s, src = o.src;
  if (!src || !bars.length) return;
  const lastT = bars[lastIdx].t;
  const timeAt = (i) => {
    if (i <= 0) return bars[0].t + i * step;
    if (i >= lastIdx) return lastT + (i - lastIdx) * step;
    const f = Math.floor(i), a = bars[f], b = bars[f + 1];
    return a.t + (i - f) * (b.t - a.t);
  };
  const fracH = (t) => {
    if (t <= bars[0].t) return (t - bars[0].t) / step;
    if (t >= lastT) return lastIdx + (t - lastT) / step;
    const i = floorIndex(bars, t), nx = bars[i + 1];
    return i + (nx ? (t - bars[i].t) / (nx.t - bars[i].t) : 0);
  };
  const pTop = series.coordinateToPrice(0), pBot = series.coordinateToPrice(H / vr2);
  if (pTop == null || pBot == null) return;
  const tick = o.tick || 0.25;
  const t0 = timeAt(vr.from - 0.5), t1 = Math.min(timeAt(vr.to + 0.5), Date.now() + 1000);
  const h = src.heatFor(t0, t1, W / hr, H / vr2, Math.abs(pTop - pBot), tick);
  const cols = h.cols;
  if (!cols || !cols.length) {
    if (h.err && s.hint !== false) hint(ctx, 'Heatmap: ' + h.err, W, vr2, hr);
    return;
  }
  const resMs = h.res * 1000;
  // sichtbare Spalten (mit etwas Rand)
  let i0 = Math.max(0, lowerBound(cols, t0 - resMs) - 1), i1 = Math.min(cols.length - 1, lowerBound(cols, t1 + resMs));
  if (i1 < i0) return;
  // Coins: Größen stehen in Dollar (h.unit = Dollar je Einheit), die Einstellungen in Tsd. $
  const uk = h.unit > 0 ? 1000 / h.unit : 1;
  // Skala: Auto = 99,5 %-Wert der sichtbaren Zellen (Histogramm der Bytes, schnell)
  let sMax = (+s.maxSize || 300) * uk;
  if (s.auto !== false) {
    const hist = new Uint32Array(256);
    let n = 0;
    const stepI = Math.max(1, Math.floor((i1 - i0 + 1) / 600));
    for (let i = i0; i <= i1; i += stepI) { const v = cols[i].v; for (let k = 0; k < v.length; k++) { const b = v[k]; if (b) { hist[b]++; n++; } } }
    if (n > 0) {
      let acc = 0, b = 255;
      const want = n * 0.995;
      for (let x = 1; x < 256; x++) { acc += hist[x]; if (acc >= want) { b = x; break; } }
      sMax = heatSize(b);
    }
    sMax /= Math.max(0.2, +s.contrast || 1);
    // nicht bei jedem Bild springen: auf 10 % runden
    sMax = Math.pow(1.1, Math.round(Math.log(Math.max(1, sMax)) / Math.log(1.1)));
  }
  const pal = LIQ_PALETTES[s.palette] || LIQ_PALETTES.deepdom;
  const lutKey = `${s.palette}|${sMax.toFixed(1)}|${s.minSize}|${uk}|${s.opacity}|${s.gamma}|${s.floor}`;
  if (!o._lutB || o._lutKey !== lutKey) {
    const op = Math.max(0.05, Math.min(1, +s.opacity || 0.95)), gm = +s.gamma || 0.75, mn = (+s.minSize || 0) * uk;
    const fl = Number.isFinite(+s.floor) ? Math.max(0, Math.min(1, +s.floor)) : 0.3;
    o._lutB = makeLut(Array.isArray(pal) ? pal : pal.bid, sMax, mn, op, gm, fl);
    o._lutA = Array.isArray(pal) ? o._lutB : makeLut(pal.ask, sMax, mn, op, gm, fl);
    o._lutKey = lutKey;
  }
  // ganzes geladenes Stück als Bild, wenn es nicht zu groß ist (dann bleibt es beim Verschieben gleich)
  let b0 = i0, b1 = i1;
  if (cols.length <= 6000) { b0 = 0; b1 = cols.length - 1; }
  let img = buildImage(h, b0, b1, o._lutB, o._lutA, lutKey);
  if (!img) { img = buildImage(h, i0, i1, o._lutB, o._lutA, lutKey); b0 = i0; }
  if (!img) return;

  // ATAS: Zeilen liegen um einen halben Tick versetzt (Tick-Mitte); Coins: Zeile k = [k · Höhe, (k + 1) · Höhe)
  const rowStep = h.step, tk = h.exact ? 0 : rowStep / h.g;
  const priceTop = (img.hi * rowStep) + rowStep - tk / 2, priceBot = img.lo * rowStep - tk / 2;
  // dunkler Hintergrund wie in ATAS (nur, wo es Daten gibt)
  const xFirst = xOf(fracH(cols[0].t) - 0.5);
  if (s.dark !== false && xFirst != null && xFirst < W) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, s.bgAlpha ?? 0.9));
    ctx.fillStyle = s.bg || '#060a12';
    const xa = Math.max(0, Math.round(xFirst));
    ctx.fillRect(xa, 0, W - xa, H);
    ctx.restore();
  }
  // senkrecht: linear (normale Skala) → ein Bild; logarithmisch → in Streifen
  const yA = yOf(priceTop), yB = yOf(priceBot);
  if (yA == null || yB == null) return;
  const yMid = yOf((priceTop + priceBot) / 2);
  const strips = yMid != null && Math.abs(yMid - (yA + yB) / 2) > 1.5 ? 24 : 1;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  const blit = (sx, sw, xa, xb) => {
    if (xb <= xa) return;
    if (strips === 1) { ctx.drawImage(img.cv, sx, 0, sw, img.H, xa, yA, xb - xa, yB - yA); return; }
    for (let k = 0; k < strips; k++) {
      const r0 = Math.floor(img.H * k / strips), r1 = Math.floor(img.H * (k + 1) / strips);
      if (r1 <= r0) continue;
      const pa = priceTop - r0 * rowStep, pb = priceTop - r1 * rowStep;
      const ya = yOf(pa), yb = yOf(pb);
      if (ya == null || yb == null || yb < 0 || ya > H) continue;
      ctx.drawImage(img.cv, sx, r0, sw, r1 - r0, xa, ya, xb - xa, yb - ya);
    }
  };
  // Spalten zu Läufen zusammenfassen, solange Zeit und Breite gleichmäßig sind (eine Zeichnung je Lauf)
  let runA = -1, runXa = 0, runW = 0, prevXb = 0, lastEnd = -1e9;
  const flush = (end) => { if (runA >= 0) { blit(runA - b0, end - runA + 1, runXa, prevXb); lastEnd = prevXb; } runA = -1; };
  for (let i = Math.max(i0, b0); i <= Math.min(i1, img.i1); i++) {
    const c = cols[i];
    // kleine Lücken (eine fehlende Sekunde/Spalte) überbrücken: Spalte bis zur nächsten ziehen
    const ta = c.t, tb = i + 1 < cols.length && cols[i + 1].t - c.t <= resMs * 3.01 ? cols[i + 1].t : c.t + resMs;
    const xa0 = xOf(fracH(ta) - 0.5), xb0 = xOf(fracH(Math.min(tb, Math.max(ta + 1000, Date.now()))) - 0.5);
    if (xa0 == null || xb0 == null) { flush(i - 1); continue; }
    const xa = Math.round(xa0), xb = Math.max(xa + 1, Math.round(xb0));
    if (xb < 0 || xa > W) { flush(i - 1); continue; }
    const w = xb0 - xa0;
    const contiguous = runA >= 0 && Math.abs(xa - prevXb) <= 1 && Math.abs(w - runW) < 0.02 && c.t - cols[i - 1].t <= resMs * 1.01;
    if (!contiguous) { flush(i - 1); runA = i; runXa = Math.abs(xa - lastEnd) <= 1 ? lastEnd : xa; runW = w; }
    prevXb = xb;
  }
  flush(Math.min(i1, img.i1));
  ctx.restore();
}

/** Aktuelles Orderbuch als Balken am rechten Rand (wie ATAS „DOM Levels“): Asks rot über dem Kurs, Bids grün darunter. */
export function drawDomBars(ctx, o, env) {
  const { yOf, W, H, hr, vr2 } = env;
  const s = o.s, d = o.src && o.src.domData();
  if (!d || !d.b || !d.a) return;
  const tick = d.tick || 0.25;
  const maxW = Math.min((+s.domW || 140) * hr, W * 0.3);
  const vis = [];
  for (const [p, q] of d.b) { const y = yOf(p); if (y != null && y >= -10 && y <= H + 10) vis.push([p, q, -1, y]); }
  for (const [p, q] of d.a) { const y = yOf(p); if (y != null && y >= -10 && y <= H + 10) vis.push([p, q, 1, y]); }
  if (!vis.length) return;
  const sizes = vis.map(x => x[1]).sort((a, b) => a - b);
  const ref = Math.max(1, sizes[Math.min(sizes.length - 1, Math.floor(sizes.length * 0.98))]);
  const rowH = Math.abs((yOf(d.b[0]?.[0] ?? 0) ?? 0) - (yOf((d.b[0]?.[0] ?? 0) + tick) ?? 0));
  const hgt = Math.max(1, rowH > 3 * vr2 ? rowH - vr2 : rowH);
  ctx.save();
  ctx.globalAlpha = Math.max(0.1, Math.min(1, s.domAlpha ?? 0.75));
  const fz = Math.round(9 * vr2);
  ctx.font = `600 ${fz}px -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
  for (const [p, q, side, y] of vis) {
    const w = Math.max(1, Math.min(1, q / ref) * maxW);
    const best = (side < 0 && p === d.bb) || (side > 0 && p === d.ba);
    ctx.fillStyle = side < 0 ? (s.bidCol || '#26a69a') : (s.askCol || '#ef5350');
    ctx.globalAlpha = (s.domAlpha ?? 0.75) * (best ? 1 : 0.85);
    ctx.fillRect(W - w, Math.round(y - hgt / 2), w, hgt);
    if (s.domLabels !== false && hgt >= 8 * vr2 && q >= ref * 0.5) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(d.fmt ? d.fmt(q) : String(Math.round(q)), W - 3 * hr, y);
    }
  }
  ctx.restore();
}

function hint(ctx, text, W, vr2, hr) {
  ctx.save();
  ctx.font = `${Math.round(11 * vr2)}px -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  ctx.fillStyle = 'rgba(239,83,80,.85)';
  ctx.fillText(text.slice(0, 140), W / 2, 26 * vr2);
  ctx.restore();
}
