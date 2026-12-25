// Orderbuch-Spalte neben der Preisachse (ab 1.9.15): das aktuelle Buch der Börse als Balken je Preisstufe mit der Menge
// daneben – Asks (Verkaufsorders) über dem Kurs, Bids (Kauforders) darunter, jede Zeile genau auf der Höhe ihres Preises
// im Chart, oben und unten die Summe. Wie die DOM-Spalte neben der Heatmap in ATAS.
// Gehört zum Indikator „Orderbuch-Heatmap & DOM“ (Einstellung „Eigene Spalte neben der Preisachse“) und zeigt das Buch,
// das die Heatmap ohnehin mitschreibt (js/coinheat.js). Nur für Coins mit öffentlichem Orderbuch.
import { fmtCompact, nf, tapeColors, cssColor } from './util.js';

const MIN_ROW = 17;   // Zeilenhöhe in Pixel: auch die geteilte Zeile am Kurs (Ask oben, Bid unten) bleibt lesbar
/** Kleinster glatter Schritt ≥ x (1 · 2 · 2,5 · 5 × Zehnerpotenz). */
export function stepAtLeast(x) {
  if (!(x > 0) || !Number.isFinite(x)) return 1;
  const e = Math.pow(10, Math.floor(Math.log10(x)));
  for (const m of [1, 2, 2.5, 5, 10]) { const s = +(m * e).toPrecision(6); if (s >= x * (1 - 1e-9)) return s; }
  return +(10 * e).toPrecision(6);
}
/**
 * Buch zu Zeilen der Höhe step zusammenfassen: Zeile k = Preise [k · step, (k + 1) · step). Gibt Map(k → [Bid, Ask]) in
 * Coins zurück. In der Zeile am Kurs können beide Seiten stehen (der Spread liegt mitten in ihr).
 */
export function groupBook(book, step) {
  const rows = new Map();
  if (!book || !(step > 0)) return rows;
  const add = (arr, side) => {
    for (const [p, q] of arr || []) {
      if (!(q > 0) || !(p > 0)) continue;
      const k = Math.floor(p / step + 1e-9);
      let r = rows.get(k);
      if (!r) { r = [0, 0]; rows.set(k, r); }
      r[side] += q;
    }
  };
  add(book.bids, 0); add(book.asks, 1);
  return rows;
}
/** Nachkommastellen der Mengen: richtet sich nach der größten sichtbaren Zeile (BTC je 100 $: ganze Zahlen). */
export function qtyDec(ref) { return ref >= 30 ? 0 : ref >= 3 ? 1 : ref >= 0.3 ? 2 : 3; }
export function fmtQty(q, dec) { return q >= 10000 ? fmtCompact(q, 1) : nf(dec).format(q); }

export class BookCol {
  constructor(app, el) {
    this.app = app; this.el = el; this.cv = el.querySelector('canvas');
    this.on = false; this._sig = ''; this.step = 0; this.last = null;
  }
  /** Spalte zeigen oder wegnehmen. */
  set(on) {
    on = !!on;
    if (on === this.on) return;
    this.on = on; this._sig = '';
    this.el.hidden = !on;
    if (!on) { this.step = 0; this.last = null; }
  }
  /** Regelmäßig aufgerufen: neu zeichnen, wenn sich das Buch, die Preisskala oder die Größe geändert hat. */
  tick() {
    if (!this.on || document.visibilityState !== 'visible') return;
    const a = this.app, s = a.series, ch = a.coinHeat;
    const W = this.el.clientWidth, H = this.el.clientHeight;
    if (!W || !H) return;
    const n = a.bars.length, px = n ? a.bars[n - 1].c : 0;
    let ph = H, y0 = null, y1 = null;
    try { ph = a.chart.panes()[0].getHeight(); if (s && px > 0) { y0 = s.priceToCoordinate(px); y1 = s.priceToCoordinate(px * 1.01); } } catch { /* Chart baut sich gerade um */ }
    const b = ch ? ch.book : null;
    const sig = [W, H, ph, y0, y1, px, b ? b.t : 0, a.state.theme, a.state.chartCol?.tapeUp, a.state.chartCol?.tapeDn, ch ? ch.key : ''].join('|');
    if (sig === this._sig) return;
    this._sig = sig;
    this.draw(W, H, ph, px);
  }
  draw(W, H, ph, px) {
    const a = this.app, s = a.series, cv = this.cv;
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const th = a.theme, dark = !!th.dark;
    const tc = tapeColors(a.state);
    // Farben wie das Tape (weißes Layout: Verkaufsseite schwarz, Kaufseite hellgrau), sonst rot / blau
    const askCol = tc && tc.dn ? cssColor(tc.dn) : (dark ? 'rgba(239, 68, 68, .62)' : 'rgba(242, 54, 69, .7)');
    const bidCol = tc && tc.up ? cssColor(tc.up) : (dark ? 'rgba(125, 211, 252, .5)' : 'rgba(8, 153, 129, .6)');
    const ink = th.text, FONT = '-apple-system, "Segoe UI", Roboto, sans-serif';
    const note = (t) => { g.fillStyle = dark ? '#858379' : '#787b86'; g.font = `11px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, W / 2, Math.min(ph, H) / 2); };
    this.last = null;
    const ch = a.coinHeat, book = ch ? ch.book : null;
    if (!book || !book.bids || !book.asks || !book.bids.length || !book.asks.length || !s || !(px > 0)) { note('verbinde …'); return; }
    const yOf = (p) => { try { return s.priceToCoordinate(p); } catch { return null; } };
    const ya = yOf(px), yb = yOf(px * 1.001);
    if (ya == null || yb == null || !(Math.abs(ya - yb) > 0)) return;
    // Zeilenhöhe: mindestens MIN_ROW Pixel und nie feiner als die Preisstufe der Börse
    const pxPerPrice = Math.abs(ya - yb) / (px * 0.001);
    const tick = ch.tick > 0 ? ch.tick : 0;
    const step = stepAtLeast(Math.max(MIN_ROW / pxPerPrice, tick));
    this.step = step;
    const rows = groupBook(book, step);
    const vis = [];
    for (const [k, r] of rows) {
      const yt = yOf((k + 1) * step), ybt = yOf(k * step);
      if (yt == null || ybt == null) continue;
      const top = Math.min(yt, ybt), bot = Math.max(yt, ybt);
      if (bot < 2 || top > ph - 2) continue;
      vis.push({ k, top, bot, bid: r[0], ask: r[1] });
    }
    if (!vis.length) { note('Buch liegt außerhalb'); return; }
    let ref = 0, sumA = 0, sumB = 0;
    const all = [];
    for (const r of vis) { if (r.ask > ref) ref = r.ask; if (r.bid > ref) ref = r.bid; sumA += r.ask; sumB += r.bid; if (r.ask > 0) all.push(r.ask); if (r.bid > 0) all.push(r.bid); }
    all.sort((x, y) => x - y);
    const big = all[Math.min(all.length - 1, Math.floor(all.length * 0.9))] || Infinity;
    const dec = qtyDec(ref), numW = 44, maxW = Math.max(12, W - numW);
    g.save();
    g.beginPath(); g.rect(0, 0, W, ph); g.clip();
    g.textBaseline = 'middle'; g.textAlign = 'right';
    const bar = (q, side, top, bot) => {
      if (!(q > 0)) return;
      const h = Math.max(3, Math.min(18, bot - top - 2)), yc = (top + bot) / 2;
      const w = Math.max(3, Math.sqrt(q / ref) * maxW);
      g.fillStyle = side ? askCol : bidCol;
      g.fillRect(0, Math.round(yc - h / 2), Math.round(w), Math.round(h));
      if (bot - top >= 8) {
        g.fillStyle = ink;
        g.font = `${q >= big ? 800 : 600} ${bot - top >= 11 ? 11 : 10}px ${FONT}`;
        g.fillText(fmtQty(q, dec), W - 8, yc + 0.5);
      }
    };
    for (const r of vis) {
      if (r.ask > 0 && r.bid > 0) {
        // Zeile am Kurs: der Spread liegt mitten in ihr – oben ihr Ask-Teil, unten ihr Bid-Teil, geteilt in der Mitte
        // (beide Zahlen bleiben lesbar; die Zeile ist mindestens MIN_ROW hoch)
        const m = (r.top + r.bot) / 2;
        bar(r.ask, 1, r.top, m); bar(r.bid, 0, m, r.bot);
      } else if (r.ask > 0) bar(r.ask, 1, r.top, r.bot);
      else bar(r.bid, 0, r.top, r.bot);
    }
    // Kurs: gestrichelte Linie
    g.strokeStyle = dark ? 'rgba(255, 255, 255, .55)' : 'rgba(19, 23, 34, .6)';
    g.lineWidth = 1; g.setLineDash([4, 3]);
    g.beginPath(); g.moveTo(0, Math.round(ya) + 0.5); g.lineTo(W, Math.round(ya) + 0.5); g.stroke();
    g.setLineDash([]);
    // Summen der sichtbaren Zeilen als Kopf- und Fußzeile der Spalte: Ask oben, Bid unten (deckend, darunter steht nichts halb)
    const HEAD = 22;
    const strip = (label, v, y, col, lineY) => {
      g.fillStyle = th.bg;
      g.fillRect(0, y, W, HEAD);
      g.strokeStyle = dark ? 'rgba(255, 255, 255, .12)' : 'rgba(19, 23, 34, .12)';
      g.beginPath(); g.moveTo(0, lineY + 0.5); g.lineTo(W, lineY + 0.5); g.stroke();
      g.fillStyle = col; g.font = `700 11px ${FONT}`;
      g.textAlign = 'left'; g.fillText(label, 8, y + HEAD / 2 + 0.5);
      g.textAlign = 'right'; g.fillText(fmtQty(v, dec), W - 8, y + HEAD / 2 + 0.5);
    };
    strip('Ask', sumA, 0, tc && tc.dn ? cssColor(tc.dn) : (dark ? '#f87171' : '#d32f2f'), HEAD - 1);
    if (ph > 3 * HEAD) strip('Bid', sumB, ph - HEAD, tc && tc.up ? (dark ? cssColor(tc.up) : '#6b6f7a') : (dark ? '#7dd3fc' : '#067a67'), ph - HEAD);
    g.restore();
    this.last = { step, rows: vis.length, sumA, sumB, ref, dec };
    this.el.title = `Orderbuch ${ch.label || ''}: ruhende Verkaufsorders (Ask, oben) und Kauforders (Bid, unten) je ${nf(step < 1 ? Math.min(8, Math.max(0, -Math.floor(Math.log10(step)))) : (step % 1 ? 1 : 0)).format(step)} – Menge in ${a.state.base}`;
  }
}
