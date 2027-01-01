// Footprint-Kerzen wie ATAS / TradingView: je Preisstufe Verkauf (Bid, links) × Kauf (Ask, rechts) der aggressiven
// Orders, POC und Value Area der Kerze, Imbalances (diagonal: Ask gegen Bid eine Stufe tiefer), Delta je Stufe
// und eine Statistik-Tabelle (Delta, Volumen, Delta %, Cum Delta …) unter der Kerze oder unten im Chart wie ATAS.
// Ab 1.9.15 lässt sich starkes Delta markieren (Rahmen um die Preisstufe und um das Delta der Kerze in der Tabelle).
// Ab 1.9.17 gibt es das Delta der Preisstufe als Balken (Füllung „deltaBar“, wie ATAS „Bid x Ask Delta Profile“): der
// Balken geht vom linken Rand zur Seite, je größer das Delta, desto länger; die Zahlen stehen darüber.
// Alles über die Einstellungen des Indikators „Footprint“ einstellbar.

const fmtV = (x, dec) => {
  if (!(x > 0)) return '0';
  if (x >= 1e6) return (x / 1e6).toFixed(1).replace('.', ',') + 'M';
  if (x >= 1e4) return (x / 1e3).toFixed(x >= 1e5 ? 0 : 1).replace('.', ',') + 'K';
  return x.toFixed(dec).replace('.', ',');
};
// Vorzeichen nur, wenn nach dem Runden etwas übrig bleibt (kein „−0,0“)
const fmtS = (x, dec) => { const s = fmtV(Math.abs(x), dec); return (/[1-9]/.test(s) ? (x > 0 ? '+' : x < 0 ? '−' : '') : '') + s; };
const niceMult = (m) => { const steps = [1, 2, 4, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000]; for (const s of steps) if (s >= m) return s; return Math.ceil(m / 1000) * 1000; };
const FONT = '-apple-system, "Segoe UI", Roboto, sans-serif';

/** Statistik-Zeilen (Reihenfolge wie in der Tabelle). */
export const FP_STATS = [
  ['sDelta', 'Delta'], ['sDeltaPct', 'Delta %'], ['sDeltaChg', 'Delta-Änderung'], ['sCum', 'Cum Delta'],
  ['sVol', 'Volumen'], ['sBuy', 'Kauf (Ask)'], ['sSell', 'Verkauf (Bid)'],
];

/** Reihenfolge und Namen wie die ATAS „Cluster Statistic“ (Einstellung „Reihenfolge der Tabelle“). */
export const FP_STATS_ATAS = [
  ['sBuy', 'Ask'], ['sSell', 'Bid'], ['sDelta', 'Delta'], ['sDeltaPct', 'Delta %'], ['sCum', 'Cum Delta'],
  ['sDeltaChg', 'Delta-Änderung'], ['sVol', 'Volumen'],
];

/**
 * fp: { bars: [{ i, t, o, h, l, c, cells: Map(Stufe → [bid, ask]) }], rb, o (Einstellungen) }
 * g:  { xOf, yOf, spacing, hr, vr, W, H, i0, i1, dark, bg }
 * Gibt zurück, ob gezeichnet wurde (zu weit herausgezoomt → false).
 */
export function drawFootprint(ctx, fp, g) {
  const o = fp.o, rb = fp.rb;
  const sp = g.spacing; // Abstand der Kerzen in CSS-Pixeln
  if (sp < (o.minSpacing || 34)) return false;
  const vis = fp.bars.filter(b => b.i >= g.i0 && b.i <= g.i1);
  if (!vis.length) return true;
  const mode = o.mode || 'bidask';
  // Zeilenhöhe: feste Stufe oder automatisch ≥ 13 px je Zeile
  const ref = vis[vis.length - 1].c;
  const y1 = g.yOf(ref), y2 = g.yOf(ref + 100 * rb);
  if (y1 == null || y2 == null) return true;
  const pxPerRb = Math.abs(y1 - y2) / 100 / g.vr; // CSS-Pixel je Grund-Stufe
  const mult = o.row > 0 ? Math.max(1, Math.round(o.row / rb)) : niceMult(Math.max(1, 13 / Math.max(1e-9, pxPerRb)));
  const row = mult * rb;
  const rowPx = pxPerRb * mult;
  const colW = sp * Math.max(0.4, Math.min(1, (+o.width || 94) / 100)) * g.hr;
  const fs = +o.fontSize > 0 ? +o.fontSize : Math.max(8, Math.min(12, rowPx * 0.72, sp / 7.5));
  const showNum = rowPx >= Math.min(9, fs * 0.8) && sp >= (o.numSpacing || 60);
  const ratio = Math.max(1, (+o.ratio || 250) / 100), minImb = +o.minImb || 0;
  const bidCol = o.bidCol || '#f23645', askCol = o.askCol || '#089981';
  const posCol = o.posCol || askCol, negCol = o.negCol || bidCol;
  const imbBuy = o.imbBuyCol || askCol, imbSell = o.imbSellCol || bidCol;
  const imbStyle = o.imbStyle || 'text';
  const txtBase = g.dark ? '#d1d4dc' : '#131722';
  const txt = o.txtOwn && o.txtCol ? o.txtCol : txtBase;
  const muted = g.dark ? 'rgba(209,212,220,.35)' : 'rgba(19,23,34,.3)';
  const fill = !o.fill || o.fill === 'auto' ? ({ delta: 'delta', deltaProfile: 'none', volume: 'volume', profile: 'profile', bidaskDelta: 'none' }[mode] || 'none') : o.fill;
  const hideZero = !!o.hideZero, deltaHi = +o.deltaHi || 0;
  const withCandle = o.candle !== false;
  const statsPos = o.stats === false ? 'off' : (o.statsPos || 'candle');
  const rows = (o.statsOrder === 'atas' ? FP_STATS_ATAS : FP_STATS).filter(([k]) => k === 'sDelta' || k === 'sVol' ? o[k] !== false : !!o[k]);
  const px = (n) => Math.round(n * g.vr);

  // Cum Delta über alle geladenen Kerzen (für die Statistik)
  const cum = new Map(); const dlt = new Map();
  // cum0 (vom Indikator): Stand vor dieser Kerze – neue Session oder Beginn eines geladenen Stücks; gap: Kerze davor fehlt
  { let s = 0, prev = null; for (const b of fp.bars) { let d = 0; for (const c of b.cells.values()) d += c[1] - c[0]; if (b.cum0 != null) s = b.cum0; if (b.gap) prev = null; s += d; cum.set(b.i, s); dlt.set(b.i, [d, prev]); prev = d; } }
  const statCols = [];

  // Zellen je Kerze auf Zeilenhöhe zusammenfassen
  const aggs = new Map();
  for (const b of vis) {
    const agg = new Map();
    for (const [r, c] of b.cells) {
      const k = Math.floor(r / mult);
      const x = agg.get(k);
      if (x) { x[0] += c[0]; x[1] += c[1]; } else agg.set(k, [c[0], c[1]]);
    }
    aggs.set(b, agg);
  }
  // Delta als Balken (ab 1.9.17): Länge = Betrag des Deltas der Preisstufe. Maßstab über alle sichtbaren Kerzen – so sind
  // die Balken von Kerze zu Kerze vergleichbar; als „voll“ gilt das stärkste Fünfzigstel, damit ein einzelner Ausreißer die
  // anderen nicht zusammendrückt – oder je Kerze (barScale: 'bar': die stärkste Stufe jeder Kerze füllt die Breite).
  const barFill = fill === 'deltaBar';
  let barAll = 0;
  if (barFill && o.barScale !== 'bar') {
    const ds = [];
    for (const agg of aggs.values()) for (const c of agg.values()) { const d = Math.abs(c[1] - c[0]); if (d > 0) ds.push(d); }
    ds.sort((x, y) => x - y);
    if (ds.length) barAll = ds.length >= 40 ? ds[Math.min(ds.length - 1, Math.floor(ds.length * 0.98))] : ds[ds.length - 1];
  }
  // Starkes Delta markieren (ab 1.9.15, wie die kräftigen Zellen in ATAS): Preisstufen mit besonders großem Delta bekommen
  // einen Rahmen in der Markier-Farbe, in der Tabelle unten ebenso das Delta von Kerzen mit besonders großem Delta.
  // Stark = feste Grenze (strongMin) oder automatisch die größten strongPct % der sichtbaren Preisstufen; bei den Kerzen
  // das 2,2-Fache des mittleren (Median) Betrags der berechneten Kerzen.
  const strongOn = !!o.strong, strongCol = o.strongCol || '#ff9500';
  let thrCell = Infinity, thrBar = Infinity;
  if (strongOn) {
    if (+o.strongMin > 0) thrCell = +o.strongMin;
    else {
      const ds = [];
      for (const agg of aggs.values()) for (const c of agg.values()) if (c[0] + c[1] > 0) ds.push(Math.abs(c[1] - c[0]));
      ds.sort((x, y) => x - y);
      const pct = Math.max(1, Math.min(30, +o.strongPct || 6));
      if (ds.length >= 12) thrCell = ds[Math.min(ds.length - 1, Math.floor(ds.length * (1 - pct / 100)))];
      else if (ds.length) thrCell = ds[ds.length - 1] * 0.6;
      if (!(thrCell > 0)) thrCell = Infinity;
    }
    const bd = [];
    for (const v of dlt.values()) bd.push(Math.abs(v[0]));
    bd.sort((x, y) => x - y);
    if (bd.length >= 6) { const med = bd[bd.length >> 1]; if (med > 0) thrBar = med * 2.2; }
  }

  ctx.save();
  ctx.textBaseline = 'middle';
  for (const b of vis) {
    const agg = aggs.get(b);
    if (!agg.size) continue;
    let kMin = Infinity, kMax = -Infinity, maxV = 0, pocK = null, sumB = 0, sumA = 0, maxD = 0;
    for (const [k, c] of agg) {
      if (k < kMin) kMin = k; if (k > kMax) kMax = k;
      const v = c[0] + c[1];
      if (v > maxV) { maxV = v; pocK = k; }
      sumB += c[0]; sumA += c[1];
      maxD = Math.max(maxD, Math.abs(c[1] - c[0]));
    }
    // Trend-Reversal-Kerzen (ab 1.9.21) schließen an ihrer Schwelle, auch wenn dort kein Trade lag (der Trade jenseits der
    // Schwelle gehört schon zur nächsten Kerze). Die Zellen reichen deshalb bis zum Hoch und Tief der Kerze (leere Stufen),
    // sonst schaute oben oder unten die Kerze darunter hervor. Stufe eines Kurses wie bei den Trades: round(Kurs / rb).
    if (fp.full && Number.isFinite(b.h) && Number.isFinite(b.l)) {
      const kh = Math.floor(Math.round(b.h / rb) / mult), kl = Math.floor(Math.round(b.l / rb) / mult);
      if (kh > kMax && kh - kMax <= 500) kMax = kh;
      if (kl < kMin && kMin - kl <= 500) kMin = kl;
    }
    // ganze Kontrakte (NQ, ES …) ohne Nachkommastellen, Krypto-Mengen mit
    let ints = true; for (const c of agg.values()) if (c[0] % 1 || c[1] % 1) { ints = false; break; }
    const dec = ints || maxV >= 100 ? 0 : maxV >= 10 ? 1 : 2;
    const xc = g.xOf(b.i);
    if (xc == null) continue;
    const xl = xc - colW / 2, xr = xc + colW / 2;
    const yTop = g.yOf((kMax + 1) * row), yBot = g.yOf(kMin * row);
    if (yTop == null || yBot == null) continue;
    // Hintergrund (verdeckt die Kerze darunter)
    ctx.fillStyle = g.bg;
    ctx.fillRect(xl, yTop, colW, yBot - yTop);
    const up = b.c >= b.o;
    // schmale Kerze links (Docht + Körper) wie im ATAS-Footprint
    if (withCandle) {
      const cx = xl + 3 * g.hr;
      ctx.strokeStyle = up ? askCol : bidCol; ctx.lineWidth = Math.max(1, g.hr);
      const yh = g.yOf(b.h), yl = g.yOf(b.l), yo = g.yOf(b.o), yc = g.yOf(b.c);
      if (yh != null && yl != null) { ctx.beginPath(); ctx.moveTo(cx, yh); ctx.lineTo(cx, yl); ctx.stroke(); }
      if (yo != null && yc != null) { ctx.fillStyle = up ? askCol : bidCol; ctx.fillRect(cx - 2 * g.hr, Math.min(yo, yc), 4 * g.hr, Math.max(g.vr, Math.abs(yc - yo))); }
    }
    const cellL = xl + (withCandle ? 8 : 1) * g.hr, cellW = xr - cellL;
    // Zahlen müssen in die Zelle passen (Krypto hat Nachkommastellen): erst eine Nachkommastelle weniger,
    // dann kleinere Schrift, dann (Bid × Ask + Delta) das Delta weglassen, zuletzt ganze Zahlen –
    // passt nichts, nur Farben (weiter hineinzoomen).
    let dd = dec, fsz = fs, wDel = 0, numOk = showNum;
    if (showNum) {
      let mb = 0, ma = 0, md = 0, mv = 0;
      for (const c of agg.values()) { if (c[0] > mb) mb = c[0]; if (c[1] > ma) ma = c[1]; const x = Math.abs(c[1] - c[0]); if (x > md) md = x; if (c[0] + c[1] > mv) mv = c[0] + c[1]; }
      const room = cellW - 4 * g.hr;
      const tw = (t, f, bold) => { ctx.font = `${bold ? 700 : 400} ${px(f)}px ${FONT}`; return ctx.measureText(t).width; };
      const fonts = [...new Set([fs, Math.max(7, fs - 1), Math.max(7, fs - 2)])];
      const tryFit = (withD, decs) => {
        for (const f of fonts) for (const dc of decs) {
          if (mode === 'delta' || mode === 'deltaProfile') { if (tw(fmtS(-md, dc), f, true) <= room) return [dc, f, 0]; continue; }
          if (mode === 'volume') { if (tw(fmtV(mv, dc), f) <= room) return [dc, f, 0]; continue; }
          const w2 = 2 * Math.max(tw(fmtV(mb, dc), f, true), tw(fmtV(ma, dc), f, true)) + 10 * g.hr;
          const wd = withD ? tw(fmtS(-md, dc), f, true) + 8 * g.hr : 0;
          if (w2 + wd <= room) return [dc, f, wd];
        }
        return null;
      };
      const prim = [...new Set([dec, Math.min(dec, 1)])], withD = mode === 'bidaskDelta';
      const r = tryFit(withD, prim) || (withD && tryFit(false, prim)) || tryFit(withD, [0]) || (withD && tryFit(false, [0]));
      if (r) [dd, fsz, wDel] = r; else numOk = false;
    }
    // Imbalances: Ask auf Stufe k gegen Bid auf Stufe k−1, Bid auf Stufe k gegen Ask auf Stufe k+1
    const askImb = new Set(), bidImb = new Set();
    for (const [k, c] of agg) {
      const below = agg.get(k - 1), above = agg.get(k + 1);
      if (c[1] >= minImb && c[1] > 0 && c[1] >= ratio * (below ? below[0] : 0) && (below ? below[0] > 0 : c[1] >= Math.max(minImb, maxV * 0.05))) askImb.add(k);
      if (c[0] >= minImb && c[0] > 0 && c[0] >= ratio * (above ? above[1] : 0) && (above ? above[1] > 0 : c[0] >= Math.max(minImb, maxV * 0.05))) bidImb.add(k);
    }
    // Value Area der Kerze (vom POC aus die größere Nachbarstufe dazunehmen, bis X % erreicht)
    let vaLo = null, vaHi = null;
    if (o.va && pocK != null) {
      const tot = sumA + sumB, goal = tot * Math.max(0.1, Math.min(1, (+o.vaPct || 70) / 100));
      let lo = pocK, hi = pocK, acc = maxV;
      const vol = (k) => { const c = agg.get(k); return c ? c[0] + c[1] : 0; };
      while (acc < goal && (lo > kMin || hi < kMax)) {
        const dn = lo > kMin ? vol(lo - 1) : -1, upv = hi < kMax ? vol(hi + 1) : -1;
        if (upv >= dn) { hi++; acc += Math.max(0, upv); } else { lo--; acc += Math.max(0, dn); }
      }
      vaLo = lo; vaHi = hi;
    }
    for (let k = kMin; k <= kMax; k++) {
      const c = agg.get(k) || [0, 0];
      const yt = g.yOf((k + 1) * row), yb = g.yOf(k * row);
      if (yt == null || yb == null) continue;
      const h = yb - yt, ch = Math.max(1, h - g.vr), cy = yt + 0.5 * g.vr;
      const v = c[0] + c[1], d = c[1] - c[0];
      let barLen = 0;   // Füllung „Delta als Balken“: Länge des Balkens dieser Stufe (die Zahlen wechseln darüber die Farbe)
      // Zelle einfärben
      if (barFill) {
        ctx.fillStyle = g.dark ? 'rgba(209,212,220,.04)' : 'rgba(19,23,34,.04)';
        ctx.fillRect(cellL, cy, cellW, ch);
        const scale = barAll > 0 ? barAll : maxD;
        if (scale > 0 && d !== 0) {
          barLen = Math.max(2 * g.hr, Math.min(1, Math.abs(d) / scale) * cellW);
          ctx.fillStyle = d > 0 ? posCol : negCol;
          ctx.fillRect(cellL, cy, barLen, ch);
        }
      } else if (fill === 'profile' || fill === 'volumeBar') {
        // wie ATAS-Cluster: Balken = Volumen der Stufe, Farbe nach Überhang (Kauf / Verkauf)
        const a = maxV > 0 ? v / maxV : 0, dom = v > 0 ? d / v : 0;
        ctx.fillStyle = g.dark ? 'rgba(209,212,220,.035)' : 'rgba(19,23,34,.03)';
        ctx.fillRect(cellL, cy, cellW, ch);
        ctx.fillStyle = fill === 'profile' ? hexA(dom >= 0 ? posCol : negCol, 0.16 + 0.55 * Math.min(1, Math.abs(dom) * 1.6)) : (g.dark ? 'rgba(209,212,220,.22)' : 'rgba(19,23,34,.16)');
        if (v > 0) ctx.fillRect(cellL, cy, Math.max(1, a * cellW), ch);
      } else if (fill === 'delta') {
        const a = maxD > 0 ? Math.min(1, Math.abs(d) / maxD) : 0;
        ctx.fillStyle = d >= 0 ? hexA(posCol, 0.08 + a * 0.5) : hexA(negCol, 0.08 + a * 0.5);
        ctx.fillRect(cellL, cy, cellW, ch);
      } else if (fill === 'deltaSolid') {
        // volle Farbe je Vorzeichen, ohne Abstufung (z. B. hellgrau / schwarz mit weißen Zahlen); Stufen ohne Handel bleiben leer
        ctx.fillStyle = v > 0 ? (d >= 0 ? posCol : negCol) : (g.dark ? 'rgba(209,212,220,.025)' : 'rgba(19,23,34,.025)');
        ctx.fillRect(cellL, cy, cellW, ch);
      } else if (fill === 'dominance') {
        const dom = v > 0 ? d / v : 0;
        ctx.fillStyle = hexA(dom >= 0 ? posCol : negCol, 0.06 + 0.5 * Math.min(1, Math.abs(dom)));
        ctx.fillRect(cellL, cy, cellW, ch);
      } else if (fill === 'volume') {
        const a = maxV > 0 ? v / maxV : 0;
        ctx.fillStyle = g.dark ? `rgba(209,212,220,${0.04 + a * 0.22})` : `rgba(19,23,34,${0.03 + a * 0.16})`;
        ctx.fillRect(cellL, cy, cellW, ch);
      } else {
        ctx.fillStyle = g.dark ? 'rgba(209,212,220,.025)' : 'rgba(19,23,34,.025)';
        ctx.fillRect(cellL, cy, cellW, ch);
      }
      // Delta-Profil: Balken vom Mittelstrich nach rechts (Plus) oder links (Minus)
      if (mode === 'deltaProfile' && maxD > 0 && d !== 0) {
        const half = cellW / 2, len = Math.max(1, Math.abs(d) / maxD * (half - 2 * g.hr));
        ctx.fillStyle = hexA(d > 0 ? posCol : negCol, 0.75);
        ctx.fillRect(d > 0 ? cellL + half : cellL + half - len, cy + 0.15 * ch, len, ch * 0.7);
      }
      // Imbalance als Zellfarbe (Hälfte der Seite)
      if (imbStyle !== 'text') {
        if (askImb.has(k)) { ctx.fillStyle = hexA(imbBuy, 0.38); ctx.fillRect(cellL + cellW / 2, cy, cellW / 2, ch); }
        if (bidImb.has(k)) { ctx.fillStyle = hexA(imbSell, 0.38); ctx.fillRect(cellL, cy, cellW / 2, ch); }
      }
      // Value Area: schmaler Strich am rechten Rand
      if (vaLo != null && k >= vaLo && k <= vaHi) { ctx.fillStyle = hexA(o.vaCol || '#787b86', 0.85); ctx.fillRect(xr - 2 * g.hr, yt, 2 * g.hr, h); }
      // POC
      if (k === pocK && o.poc !== false) {
        const pc = o.pocCol || '#e91e63';
        if (o.pocStyle === 'fill') { ctx.fillStyle = hexA(pc, 0.32); ctx.fillRect(cellL, cy, cellW, ch); }
        else if (o.pocStyle === 'line') { ctx.fillStyle = pc; ctx.fillRect(cellL, (yt + yb) / 2 - g.vr, cellW, 2 * g.vr); }
        else { ctx.strokeStyle = pc; ctx.lineWidth = Math.max(1, 1.2 * g.hr); ctx.strokeRect(cellL + 0.5, yt + g.vr, cellW - 1, Math.max(1, h - 2 * g.vr)); }
      }
      // starkes Delta: Rahmen in der Markier-Farbe (liegt über dem POC-Rahmen)
      const strong = strongOn && v > 0 && Math.abs(d) >= thrCell;
      if (strong) {
        const lw = Math.max(1.5, Math.min(2.5, h / (7 * g.vr))) * g.hr;
        ctx.strokeStyle = strongCol; ctx.lineWidth = lw;
        ctx.strokeRect(cellL + lw / 2, cy + lw / 2, cellW - lw, Math.max(1, ch - lw));
      }
      if (!numOk) {
        if (imbStyle === 'text') {
          if (askImb.has(k)) { ctx.fillStyle = imbBuy; ctx.fillRect(xr - 3 * g.hr, yt + g.vr, 3 * g.hr, Math.max(1, h - 2 * g.vr)); }
          if (bidImb.has(k)) { ctx.fillStyle = imbSell; ctx.fillRect(cellL, yt + g.vr, 3 * g.hr, Math.max(1, h - 2 * g.vr)); }
        }
        continue;
      }
      const ym = (yt + yb) / 2;
      const hiD = (deltaHi > 0 && Math.abs(d) >= deltaHi) || strong;
      // vollfarbige Zelle: eigene Textfarbe, sonst hell auf dunkel / dunkel auf hell – nie in der Zellfarbe.
      // Delta als Balken: neben dem Balken die normale Schriftfarbe, auf dem Balken eine, die sich von seiner Farbe abhebt
      // (dunkel auf hellen, weiß auf dunklen Balken) – dafür werden die Zahlen ein zweites Mal gezeichnet, auf den Balken
      // beschnitten.
      const solid = fill === 'deltaSolid';
      const cellTxt = solid ? (v > 0 ? (o.txtOwn && o.txtCol ? o.txtCol : onColor(d >= 0 ? posCol : negCol)) : txtBase) : txt;
      const nums = (over) => {
        if (mode === 'delta' || mode === 'deltaProfile') {
          if (hideZero && d === 0) return;
          ctx.font = `${hiD ? 800 : 600} ${px(fsz)}px ${FONT}`;
          ctx.fillStyle = over || (solid ? cellTxt : hiD ? (d >= 0 ? posCol : negCol) : cellTxt);
          if (mode === 'deltaProfile') {
            // Zahl auf der freien Seite neben dem Balken
            ctx.textAlign = d >= 0 ? 'right' : 'left';
            ctx.fillText(fmtS(d, dd), cellL + cellW / 2 + (d >= 0 ? -3 : 3) * g.hr, ym);
          } else { ctx.textAlign = 'center'; ctx.fillText(fmtS(d, dd), cellL + cellW / 2, ym); }
        } else if (mode === 'volume') {
          if (hideZero && v === 0) return;
          ctx.font = `${px(fsz)}px ${FONT}`;
          ctx.textAlign = 'center'; ctx.fillStyle = over || cellTxt;
          ctx.fillText(fmtV(v, dd), cellL + cellW / 2, ym);
        } else {
          // Bid × Ask (optional mit Delta rechts)
          const wD = wDel;
          const mid = cellL + (cellW - wD) / 2;
          const boldB = bidImb.has(k) && imbStyle !== 'cell', boldA = askImb.has(k) && imbStyle !== 'cell';
          ctx.textAlign = 'right';
          ctx.font = `${boldB || strong ? 700 : 400} ${px(fsz)}px ${FONT}`;
          ctx.fillStyle = over || (boldB ? imbSell : cellTxt);
          if (!(hideZero && c[0] === 0)) ctx.fillText(fmtV(c[0], dd), mid - 4 * g.hr, ym);
          ctx.textAlign = 'left';
          ctx.font = `${boldA || strong ? 700 : 400} ${px(fsz)}px ${FONT}`;
          ctx.fillStyle = over || (boldA ? imbBuy : cellTxt);
          if (!(hideZero && c[1] === 0)) ctx.fillText(fmtV(c[1], dd), mid + 4 * g.hr, ym);
          if (fill !== 'profile') {
            ctx.fillStyle = over || muted; ctx.textAlign = 'center';
            ctx.font = `${px(fsz * 0.85)}px ${FONT}`;
            ctx.fillText('×', mid, ym);
          }
          if (wD > 0 && !(hideZero && d === 0)) {
            ctx.textAlign = 'right';
            ctx.font = `${hiD ? 800 : 600} ${px(fsz)}px ${FONT}`;
            ctx.fillStyle = over || (solid ? cellTxt : d >= 0 ? posCol : negCol);
            ctx.fillText(fmtS(d, dd), xr - 4 * g.hr, ym);
          }
        }
      };
      nums(null);
      if (barLen > 0) {
        ctx.save();
        ctx.beginPath(); ctx.rect(cellL, cy, barLen, ch); ctx.clip();
        nums(onColor(d > 0 ? posCol : negCol));
        ctx.restore();
      }
    }
    // gestapelte Imbalances (≥ N übereinander) als Balken am Rand
    const stackN = Math.max(2, +o.stackN || 3);
    if (o.stacked !== false) for (const [set, col, x] of [[askImb, imbBuy, xr - 2 * g.hr], [bidImb, imbSell, cellL - 3 * g.hr]]) {
      let run = [];
      const flush = () => {
        if (run.length >= stackN) {
          const yt = g.yOf((run[run.length - 1] + 1) * row), yb = g.yOf(run[0] * row);
          if (yt != null && yb != null) { ctx.fillStyle = col; ctx.fillRect(x, yt, 2 * g.hr, yb - yt); }
        }
        run = [];
      };
      for (let k = kMin; k <= kMax + 1; k++) { if (set.has(k)) run.push(k); else flush(); }
    }
    // Rahmen der Kerze nach Delta (optional)
    const bd = sumA - sumB;
    if (o.outline) { ctx.strokeStyle = hexA(bd >= 0 ? posCol : negCol, 0.9); ctx.lineWidth = Math.max(1, g.hr); ctx.strokeRect(xl + 0.5, yTop + 0.5, colW - 1, yBot - yTop - 1); }
    const [dNow, dPrev] = dlt.get(b.i) || [bd, null];
    const st = { xc, xl, colW, delta: bd, vol: sumA + sumB, buy: sumA, sell: sumB, pct: sumA + sumB > 0 ? bd / (sumA + sumB) * 100 : 0, chg: dPrev == null ? null : dNow - dPrev, cum: cum.get(b.i) ?? bd, dec: ints || Math.max(sumA, sumB) >= 100 ? 0 : 1, strong: strongOn && Math.abs(bd) >= thrBar };
    // Statistik unter der Kerze
    if (statsPos === 'candle' && rows.length) {
      const fz = +o.fontSize > 0 ? Math.max(7, +o.fontSize - 1) : Math.max(8, Math.min(11, sp / 8));
      let yy = yBot + 9 * g.vr;
      for (const [k] of rows) {
        const [t, col] = statText(k, st, posCol, negCol, g.dark);
        const mark = k === 'sDelta' && st.strong;   // starkes Delta der Kerze: fett in der Markier-Farbe
        ctx.font = `${mark ? 800 : k === 'sDelta' ? 600 : 400} ${px(fz)}px ${FONT}`; ctx.textAlign = 'center'; ctx.fillStyle = mark ? strongCol : col;
        ctx.fillText(t, xc, yy); yy += (fz + 3) * g.vr;
      }
    }
    statCols.push(st);
    if (b.partial) { // Kerze nur teilweise geladen
      ctx.fillStyle = g.dark ? 'rgba(20,20,19,.55)' : 'rgba(255,255,255,.55)';
      ctx.fillRect(xl, yTop, colW, yBot - yTop);
    }
  }
  // Statistik-Tabelle unten im Chart (wie ATAS „Cluster Statistic“)
  if (statsPos === 'bottom' && rows.length && statCols.length) drawStatTable(ctx, statCols, rows, g, { fs, posCol, negCol, txt, strongCol });
  ctx.restore();
  return true;
}

function statText(k, st, posCol, negCol, dark) {
  const grey = dark ? '#9598a1' : '#6a6d78';
  switch (k) {
    case 'sDelta': return ['Δ ' + fmtS(st.delta, st.dec), st.delta >= 0 ? posCol : negCol];
    case 'sDeltaPct': return ['Δ% ' + fmtS(Math.round(st.pct), 0), st.pct >= 0 ? posCol : negCol];
    case 'sDeltaChg': return st.chg == null ? ['ΔΔ –', grey] : ['ΔΔ ' + fmtS(st.chg, st.dec), st.chg >= 0 ? posCol : negCol];
    case 'sCum': return ['ΣΔ ' + fmtS(st.cum, st.dec), st.cum >= 0 ? posCol : negCol];
    case 'sVol': return ['V ' + fmtV(st.vol, st.dec), grey];
    case 'sBuy': return ['K ' + fmtV(st.buy, st.dec), posCol];
    case 'sSell': return ['Vk ' + fmtV(st.sell, st.dec), negCol];
  }
  return ['', grey];
}

function drawStatTable(ctx, cols, rows, g, { fs, posCol, negCol, txt, strongCol }) {
  const fz = Math.max(8, Math.min(11, fs));
  const rh = Math.round((fz + 7) * g.vr), n = rows.length;
  const top = g.H - n * rh - 2 * g.vr;
  const labW = Math.round(78 * g.hr);
  const key = { sDelta: 'delta', sDeltaPct: 'pct', sDeltaChg: 'chg', sCum: 'cum', sVol: 'vol', sBuy: 'buy', sSell: 'sell' };
  // Grundfläche
  ctx.fillStyle = g.dark ? 'rgba(12,12,16,.92)' : 'rgba(255,255,255,.94)';
  ctx.fillRect(0, top - 2 * g.vr, g.W, n * rh + 4 * g.vr);
  ctx.textBaseline = 'middle';
  rows.forEach(([k, label], r) => {
    const y = top + r * rh, f = key[k];
    let mx = 0; for (const c of cols) { const v = c[f]; if (v != null) mx = Math.max(mx, Math.abs(v)); }
    for (const c of cols) {
      const v = c[f];
      if (v == null) continue;
      const a = mx > 0 ? Math.abs(v) / mx : 0;
      const signed = f !== 'vol' && f !== 'buy' && f !== 'sell';
      const base = signed ? (v >= 0 ? posCol : negCol) : f === 'buy' ? posCol : f === 'sell' ? negCol : (g.dark ? '#d1d4dc' : '#131722');
      const al = signed || f !== 'vol' ? 0.12 + 0.55 * a : 0.06 + 0.3 * a;
      ctx.fillStyle = hexA(base, al);
      ctx.fillRect(c.xl + 0.5 * g.hr, y + 0.5 * g.vr, c.colW - g.hr, rh - g.vr);
      ctx.font = `${f === 'delta' ? 600 : 400} ${Math.round(fz * g.vr)}px ${FONT}`;
      // Schrift muss auf der Zelle lesbar bleiben (z. B. Schwarz als Delta-Farbe im hellen Design, weiße Schrift auf hellen Zellen)
      const cellLum = lumOf(base) * al + (g.dark ? 0.07 : 0.96) * (1 - al), txtLum = lumOf(txt);
      ctx.textAlign = 'center'; ctx.fillStyle = txtLum < 0.5 && cellLum < 0.42 ? '#ffffff' : txtLum >= 0.5 && cellLum > 0.6 ? '#131722' : txt;
      const t = f === 'pct' ? fmtS(Math.round(v), 0) + ' %' : signed ? fmtS(v, c.dec) : fmtV(v, c.dec);
      // Kerze mit starkem Delta: ihr Delta fett, mit Rahmen in der Markier-Farbe
      const mark = f === 'delta' && c.strong;
      if (mark) ctx.font = `800 ${Math.round(fz * g.vr)}px ${FONT}`;
      ctx.fillText(t, c.xc, y + rh / 2);
      if (mark) {
        const lw = 2 * g.hr;
        ctx.strokeStyle = strongCol || '#ff9500'; ctx.lineWidth = lw;
        ctx.strokeRect(c.xl + 0.5 * g.hr + lw / 2, y + 0.5 * g.vr + lw / 2, c.colW - g.hr - lw, rh - g.vr - lw);
      }
    }
    // Beschriftung links
    ctx.fillStyle = g.dark ? 'rgba(12,12,16,.96)' : 'rgba(255,255,255,.97)';
    ctx.fillRect(0, y, labW, rh);
    ctx.font = `600 ${Math.round(fz * g.vr)}px ${FONT}`; ctx.textAlign = 'left';
    ctx.fillStyle = g.dark ? '#9598a1' : '#6a6d78';
    ctx.fillText(label, 6 * g.hr, y + rh / 2);
    ctx.fillStyle = g.dark ? 'rgba(255,255,255,.06)' : 'rgba(0,0,0,.06)';
    ctx.fillRect(0, y + rh - g.vr, g.W, g.vr);
  });
}

/** Helligkeit einer Farbe 0 … 1 (#rrggbb). */
function lumOf(hex) {
  const m = /^#?([0-9a-f]{6})/i.exec(hex || '');
  if (!m) return 0.5;
  const n = parseInt(m[1], 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
}

/** Lesbare Schrift auf einer vollfarbigen Zelle: dunkel auf hellen, weiß auf dunklen Farben. */
function onColor(hex) {
  const m = /^#?([0-9a-f]{6})/i.exec(hex || '');
  if (!m) return '#ffffff';
  const n = parseInt(m[1], 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 > 0.62 ? '#131722' : '#ffffff';
}

function hexA(hex, a) {
  const m = /^#?([0-9a-f]{6})/i.exec(hex || '');
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a.toFixed(3)})`;
}
