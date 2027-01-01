// Zeichen-Layer auf dem Hauptchart (Lightweight-Charts-Primitive):
// Linien je Kerze, gefüllte Bänder, horizontale Level ab Zeitpunkt, Boxen, Marker, Blasen,
// Beschriftungen (ohne Überlappung) und farbige Preis-Labels an der Achse.
import { floorIndex, tfMs, inkMap, fmtPct } from '../util.js';
import { volumeProfile, autoRows } from '../calc/vprofile.js';
import { drawProfile } from './vpdraw.js';
import { drawTpoOverlay } from './tpo.js';
import { drawFootprint } from './footprint.js';
import { drawLiqHeat, drawDomBars } from './liqheat.js';

export class Scene {
  constructor() { this.clear(); }
  clear() {
    this.lines = []; this.fills = []; this.levels = []; this.boxes = []; this.marks = [];
    this.bubbles = []; this.axis = []; this.barBoxes = []; this.profiles = []; this.tpos = []; this.barColors = []; this.vlines = []; this.footprints = []; this.heats = []; this.liqs = []; this.doms = []; this.execs = []; this.links = []; this.posLines = [];
  }
  /** Heatmap hinter den Kerzen (z. B. Gamma je Strike über die Zeit): { cols: [{ t, t1, cells: [[pLo, pHi, v], …] }], vmax, pos, neg, alpha } */
  heat(o) { this.heats.push(o); }
  /** Orderbuch-Heatmap aus ATAS (Liquidität je Preis über die Zeit): { src (AtasBridge), s (Einstellungen), tick } */
  liq(o) { this.liqs.push(o); }
  /** Aktuelles Orderbuch als Balken am rechten Rand: { src, s } */
  domBars(o) { this.doms.push(o); }
  /** Ausführung wie bei TradingView: Pfeil mit Spitze genau am Preis. { t, p, buy, text, color } */
  exec(o) { this.execs.push(o); }
  /** Verbindung Einstieg → Ausstieg (gestrichelt): { t0, p0, t1, p1, color } */
  link(o) { this.links.push(o); }
  /** Positions- oder Orderlinie mit Kästchen rechts (wie TradingView): { p, color, dash, tag, text, textBg, tagBg } */
  posLine(o) { this.posLines.push(Object.assign({ color: '#2962ff', dash: 'dashed', tag: '', text: '', alpha: 1 }, o)); }
  /** Footprint-Kerzen: { bars: [{ i, t, o, h, l, c, cells }], rb, o } – über den Kerzen gezeichnet. */
  footprint(o) { this.footprints.push(o); }
  /** Senkrechte Linie zu einem Zeitpunkt (Termine wie CPI/FOMC): { t, color, dash, label, lc, width } */
  vline(o) { this.vlines.push(Object.assign({ color: '#888', dash: 'dashed', width: 1, label: null, lc: null }, o)); }
  /** Kerze einfärben wie TradingView barcolor(): { t (Zeit der Chart-Kerze), color } – Körper, Rand und Docht. */
  barColor(o) { this.barColors.push(o); }
  /** TPO-Profile je Session im Kerzenchart: { sessions, o (Einstellungen), blockMs } */
  tpo(o) { this.tpos.push(o); }
  /** Volumenprofil: { prof | dyn, from, to, place, widthFrac, mode, Farben, pocLine, vaLines, extendPoc } */
  profile(o) { this.profiles.push(o); }
  /** name: Name der Linie für Alarme – auch dann, wenn die Beschriftung (label) im Chart ausgeschaltet ist. */
  /** Linie je Kerze. rebase: Vergleichswerte (z. B. Schlusskurse des Charts) – die Linie startet am ersten sichtbaren
   *  Bar auf derselben Höhe wie diese (Symbol vergleichen wie TradingView, prozentual). */
  line(vals, o = {}) { this.lines.push({ vals, color: o.color || '#888', width: o.width || 1, dash: o.dash || null, breaks: o.breaks || null, label: o.label || null, name: o.name || o.label || null, lc: o.lc || o.color, alpha: o.alpha ?? 1, rebase: o.rebase || null }); }
  fill(a, b, o = {}) { this.fills.push({ a, b, color: o.color || 'rgba(128,128,128,.15)', breaks: o.breaks || null }); }
  /** Horizontales Level: p, from (ms), to (ms | null = bis rechts), ext (Kerzen nach rechts statt bis Rand). */
  level(o) { const x = Object.assign({ width: 1, dash: null, color: '#888', label: null, lc: null, to: null, ext: null, alpha: 1 }, o); if (!x.name) x.name = x.label; this.levels.push(x); }
  box(o) { this.boxes.push(Object.assign({ fill: 'rgba(128,128,128,.15)', stroke: null, label: null, lc: null, to: null, ext: null, labelPos: 'right' }, o)); }
  barBox(o) { this.barBoxes.push(o); }
  mark(o) { this.marks.push(Object.assign({ shape: 'up', color: '#888', size: 7, text: null }, o)); }
  bubble(o) { this.bubbles.push(o); }
  axisLabel(p, text, bg, fg) { if (Number.isFinite(p)) this.axis.push({ p, text, bg, fg }); }
}

const DASH = { dashed: [6, 4], dotted: [1.5, 3], sparse: [2, 5] };
function isLight(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return false;
  const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (r * 299 + g * 587 + b * 114) / 1000 > 150;
}
function countdown(ms) {
  const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  const p = (v) => String(v).padStart(2, '0');
  if (d > 0) return `${d}T ${p(h)}:${p(m)}`;
  if (h > 0) return `${p(h)}:${p(m)}:${p(x)}`;
  return `${p(m)}:${p(x)}`;
}

export class OverlayPrimitive {
  constructor(app) {
    this.app = app;
    this.scene = new Scene();
    this._axisViews = [];
    this._dyn = new WeakMap();
    this._paneBack = { zOrder: () => 'bottom', renderer: () => ({ draw: (t) => this._draw(t, 'back') }) };
    this._paneFront = { zOrder: () => 'normal', renderer: () => ({ draw: (t) => this._draw(t, 'front') }) };
    this._axisPane = { zOrder: () => 'top', renderer: () => ({ draw: (t) => this._drawLastLabel(t) }) };
    this._paneFp = { zOrder: () => 'top', renderer: () => ({ draw: (t) => this._drawFootprints(t) }) };
  }
  priceAxisPaneViews() { return [this._axisPane]; }

  /** Letzter Preis an der Achse wie TradingView: Farbe der letzten Kerze, darunter Zeit bis Kerzenschluss. */
  _drawLastLabel(target) {
    const s = this.series, bars = this.app.bars;
    if (!s || !bars || !bars.length) return;
    const last = bars[bars.length - 1];
    const y = s.priceToCoordinate(last.c);
    if (y == null) return;
    const cs = this.app.theme.candles;
    const up = last.c >= last.o;
    const bg = up ? cs.up : cs.down, border = up ? cs.borderUp : cs.borderDown;
    const fg = isLight(bg) ? '#131722' : '#ffffff';
    const tf = this.app.state.tf;
    const left = last.t + tfMs(tf === '1M' ? '1W' : tf) - Date.now();
    // (Trend-Reversal-Kerzen haben keine feste Dauer – dort gibt es keinen Countdown)
    const cd = this.app.state.countdown !== false && !this.app.isTrev && left > 0 && left < 400 * 864e5 ? countdown(left) : null;
    target.useBitmapCoordinateSpace(({ context: ctx, bitmapSize, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
      const W = bitmapSize.width;
      const h = (cd ? 31 : 18) * vr;
      const top = Math.round(y * vr - 9 * vr);
      ctx.fillStyle = bg;
      ctx.fillRect(0, top, W, h);
      if (isLight(bg)) { ctx.strokeStyle = border; ctx.lineWidth = Math.max(1, hr); ctx.strokeRect(0.5 * hr, top + 0.5 * vr, W - hr, h - vr); }
      ctx.fillStyle = fg; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.font = `${Math.round(11 * vr)}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      ctx.fillText(this.app.fmt(last.c), 6 * hr, top + 9 * vr);
      if (cd) { ctx.globalAlpha = 0.85; ctx.fillText(cd, 6 * hr, top + 22.5 * vr); ctx.globalAlpha = 1; }
    });
  }
  attached({ chart, series, requestUpdate }) { this.chart = chart; this.series = series; this.requestUpdate = requestUpdate; }
  detached() { this.chart = null; this.series = null; }
  paneViews() { return [this._paneBack, this._paneFront, this._paneFp]; }
  /** Footprint über den Kerzen (eigene Ebene ganz oben, verdeckt die Kerze darunter). */
  _drawFootprints(target) {
    const sc = this.scene, bars = this.app.bars;
    if (!sc.footprints.length || !this.chart || !this.series || !bars.length) return;
    const ts = this.chart.timeScale(), series = this.series;
    const vr = ts.getVisibleLogicalRange();
    if (!vr) return;
    target.useBitmapCoordinateSpace(({ context: ctx, bitmapSize, horizontalPixelRatio: hr, verticalPixelRatio: vr2 }) => {
      const spacing = ts.options().barSpacing || 6;
      const xOf = (i) => { const x = ts.logicalToCoordinate(i); return x == null ? null : x * hr; };
      const yOf = (p) => { const y = series.priceToCoordinate(p); return y == null ? null : y * vr2; };
      const i0 = Math.max(0, Math.floor(vr.from) - 1), i1 = Math.min(bars.length - 1, Math.ceil(vr.to) + 1);
      const th = this.app.theme;
      let ok = true;
      for (const fp of sc.footprints) {
        try { ok = drawFootprint(ctx, fp, { xOf, yOf, spacing, hr, vr: vr2, W: bitmapSize.width, H: bitmapSize.height, i0, i1, dark: th.dark, bg: th.bg || (th.dark ? '#141413' : '#ffffff') }) && ok; } catch (e) { console.error('Footprint', e); }
      }
      // Über dem Footprint: Rahmen (Speed of Tape, Volumen-Kerzen …) und Big-Trades-Blasen, sonst wären sie verdeckt
      {
        const lastIdx = bars.length - 1;
        const step = tfMs(this.app.state.tf === '1M' ? '1W' : this.app.state.tf);
        const idxOfTime = (t) => {
          if (t == null) return null;
          if (t <= bars[0].t) return 0;
          const lastT = bars[lastIdx].t;
          if (t >= lastT + step) return lastIdx + (t - lastT) / step;
          return floorIndex(bars, t);
        };
        const xOfF = (i) => { const f = Math.floor(i); const x = ts.logicalToCoordinate(f); return x == null ? null : (x + (i - f) * spacing) * hr; };
        const barW = Math.max(1, spacing * hr);
        for (const bb of sc.barBoxes) {
          if (!bb.stroke || bb.i < i0 || bb.i > i1) continue;
          const x = xOfF(bb.i), y1 = yOf(bb.top), y2 = yOf(bb.bottom);
          if (x == null || y1 == null || y2 == null) continue;
          const w = Math.max(3 * hr, barW * (bb.wf || 1.1));
          ctx.strokeStyle = bb.stroke; ctx.lineWidth = Math.max(1, 1.5 * hr);
          ctx.strokeRect(x - w / 2, Math.min(y1, y2) - 2 * vr2, w, Math.abs(y2 - y1) + 4 * vr2);
        }
        drawBubbles(ctx, sc.bubbles, { idxOfTime, xOf: xOfF, yOf, i0, i1, hr, vr2 });
      }
      if (!ok) {
        ctx.font = `${Math.round(11 * vr2)}px -apple-system, "Segoe UI", Roboto, sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.fillStyle = th.dark ? 'rgba(209,212,220,.6)' : 'rgba(19,23,34,.5)';
        ctx.fillText('Footprint: weiter hineinzoomen', bitmapSize.width / 2, 8 * vr2);
      }
    });
  }
  updateAllViews() { /* Koordinaten werden beim Zeichnen berechnet */ }
  priceAxisViews() { return this._axisViews; }

  setScene(scene) {
    // dunkles Design: Schwarz (#131722) der zweifarbigen Indikatoren wird hellgrau, sonst wären Linien unsichtbar
    if (this.app.theme.dark) {
      const m = (c) => inkMap(c, true);
      for (const x of scene.lines) { x.color = m(x.color); x.lc = m(x.lc); }
      for (const x of scene.fills) x.color = m(x.color);
      for (const x of scene.levels) { x.color = m(x.color); x.lc = m(x.lc); }
      for (const x of scene.boxes) { x.fill = m(x.fill); x.stroke = m(x.stroke); x.lc = m(x.lc); }
      for (const x of scene.marks) x.color = m(x.color);
      for (const x of scene.bubbles) { x.fill = m(x.fill); x.stroke = m(x.stroke); }
      for (const x of scene.barBoxes) { x.fill = m(x.fill); x.stroke = m(x.stroke); }
      for (const x of scene.barColors) x.color = m(x.color);
      for (const x of scene.vlines) { x.color = m(x.color); x.lc = m(x.lc); }
      for (const x of scene.axis) if (typeof x.bg === 'string' && (/^#131722/i.test(x.bg) || x.bg.startsWith('rgba(19,23,34,'))) { x.bg = m(x.bg); x.fg = '#131722'; }
    }
    // Übersicht: Level und Zonen nur in Kursnähe (Einstellungen → „Level nur in Kursnähe“, 0 = alle)
    const rng = +this.app.state.display?.levelRange || 0;
    const last = this.app.bars?.[this.app.bars.length - 1]?.c;
    if (rng > 0 && last > 0) {
      const lo = last * (1 - rng / 100), hi = last * (1 + rng / 100);
      scene.levels = scene.levels.filter(x => x.p >= lo && x.p <= hi);
      scene.boxes = scene.boxes.filter(x => Math.max(x.top, x.bottom) >= lo && Math.min(x.top, x.bottom) <= hi);
      scene.axis = scene.axis.filter(x => x.p >= lo && x.p <= hi);
    }
    this.scene = scene;
    const s = this.series;
    const dec = this.app.priceDec;
    this._axisViews = scene.axis.map(a => ({
      coordinate: () => s ? (s.priceToCoordinate(a.p) ?? -100) : -100,
      text: () => a.text ?? this.app.fmt(a.p, dec),
      textColor: () => a.fg,
      backColor: () => a.bg,
      visible: () => true,
      tickVisible: () => true,
    }));
    this.requestUpdate?.();
  }

  // ---------------------------------------------------------------- Zeichnen
  _draw(target, layer) {
    const chart = this.chart, series = this.series;
    if (!chart || !series) return;
    const bars = this.app.bars;
    if (!bars || !bars.length) return;
    const ts = chart.timeScale();
    const vr = ts.getVisibleLogicalRange();
    if (!vr) return;
    const sc = this.scene;
    target.useBitmapCoordinateSpace(({ context: ctx, bitmapSize, horizontalPixelRatio: hr, verticalPixelRatio: vr2 }) => {
      const W = bitmapSize.width, H = bitmapSize.height;
      const i0 = Math.max(0, Math.floor(vr.from) - 2), i1 = Math.min(bars.length - 1, Math.ceil(vr.to) + 2);
      // logicalToCoordinate kann nur ganze Indizes – Zwischenwerte selbst interpolieren
      const spacing = ts.options().barSpacing || 6;
      const xOf = (i) => { const f = Math.floor(i); const x = ts.logicalToCoordinate(f); return x == null ? null : (x + (i - f) * spacing) * hr; };
      const yOf = (p) => { const y = series.priceToCoordinate(p); return y == null ? null : y * vr2; };
      const barW = Math.max(1, (ts.options().barSpacing || 6) * hr);
      const lastIdx = bars.length - 1;
      const step = tfMs(this.app.state.tf === '1M' ? '1W' : this.app.state.tf);
      const idxOfTime = (t) => {
        if (t == null) return null;
        if (t <= bars[0].t) return 0;
        const lastT = bars[lastIdx].t;
        if (t >= lastT + step) return lastIdx + (t - lastT) / step;
        return floorIndex(bars, t);
      };
      const rightX = W;
      const labelOff = (this.app.display.labelOffset ?? 3);
      const labelX = xOf(lastIdx + labelOff);
      const labels = layer === 'front' ? (this._backLabels || []) : [];
      const fontPx = Math.round((this.app.display.labelSize || 10) * vr2);
      ctx.save();
      ctx.lineJoin = 'round';

      if (layer === 'back') {
        // Orderbuch-Heatmap (ATAS) ganz hinten, darüber das aktuelle Orderbuch am rechten Rand
        for (const lq of sc.liqs) {
          try { drawLiqHeat(ctx, lq, { bars, xOf, yOf, W, H, hr, vr2, vr, series, step, lastIdx }); } catch (e) { console.error('Orderbuch-Heatmap', e); }
        }
        for (const dm of sc.doms) {
          try { drawDomBars(ctx, dm, { yOf, W, H, hr, vr2 }); } catch (e) { console.error('DOM', e); }
        }
        // Heatmaps (Gamma je Strike über die Zeit) ganz hinten
        if (sc.heats.length) {
          const fracH = (t) => {
            if (t <= bars[0].t) return (t - bars[0].t) / step;
            const lastT = bars[lastIdx].t;
            if (t >= lastT) return lastIdx + (t - lastT) / step;
            const i = floorIndex(bars, t), nx = bars[i + 1];
            return i + (nx ? (t - bars[i].t) / (nx.t - bars[i].t) : 0);
          };
          for (const hm of sc.heats) {
            try {
              const shades = (hex) => { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); const n = m ? parseInt(m[1], 16) : 0x888888; const r = n >> 16, g = (n >> 8) & 255, b = n & 255; return Array.from({ length: 21 }, (_, q) => `rgba(${r},${g},${b},${(q / 20 * hm.alpha).toFixed(3)})`); };
              const P = shades(hm.pos), N = shades(hm.neg), vmax = hm.vmax || 1;
              for (const col of hm.cols) {
                const xa0 = xOf(fracH(col.t) - 0.5), xb0 = xOf(fracH(col.t1) - 0.5);
                if (xa0 == null || xb0 == null || xb0 < 0 || xa0 > W) continue;
                // auf ganze Pixel runden: Nachbarspalten stoßen genau aneinander (keine Streifen)
                const xa = Math.round(xa0), w = Math.max(1, Math.round(xb0) - xa);
                for (const [p0, p1, v] of col.cells) {
                  const q = Math.min(20, Math.round(Math.pow(Math.min(1, Math.abs(v) / vmax), 0.7) * 20));
                  if (q < 1) continue;
                  const y0 = yOf(p1), y1 = yOf(p0);
                  if (y0 == null || y1 == null || y1 < 0 || y0 > H) continue;
                  ctx.fillStyle = v >= 0 ? P[q] : N[q];
                  const ya = Math.round(y0);
                  ctx.fillRect(xa, ya, w, Math.max(1, Math.round(y1) - ya));
                }
              }
            } catch (e) { console.error('Heatmap', e); }
          }
        }
        // TPO (Market Profile) im Kerzenchart
        if (sc.tpos.length) {
          const fracIdx = (t) => {
            if (t <= bars[0].t) return (t - bars[0].t) / step;
            const lastT = bars[lastIdx].t;
            if (t >= lastT) return lastIdx + (t - lastT) / step;
            const i = floorIndex(bars, t), nx = bars[i + 1];
            return i + (nx ? (t - bars[i].t) / (nx.t - bars[i].t) : 0);
          };
          const xOfTime = (t) => xOf(fracIdx(t) - 0.5);
          for (const tp of sc.tpos) {
            try {
              drawTpoOverlay(ctx, tp.sessions, tp.o, { xOfTime, cellW: (tp.blockMs / step) * spacing * hr, yOf, W, H, hr, vr: vr2, dark: this.app.theme.dark }, tp.blockMs);
            } catch (e) { console.error('TPO', e); }
          }
        }
        // Volumenprofile (Session, Sichtbereich)
        for (const pr of sc.profiles) {
          try { this._profile(ctx, pr, { xOf, yOf, idxOfTime, W, H, hr, vr2, vr, bars, lastIdx }); } catch (e) { console.error('Profil', e); }
        }
        // gefüllte Bänder
        for (const f of sc.fills) {
          ctx.fillStyle = f.color;
          let open = false, upper = [], lower = [];
          const flush = () => {
            if (upper.length > 1) {
              ctx.beginPath();
              ctx.moveTo(upper[0][0], upper[0][1]);
              for (let k = 1; k < upper.length; k++) ctx.lineTo(upper[k][0], upper[k][1]);
              for (let k = lower.length - 1; k >= 0; k--) ctx.lineTo(lower[k][0], lower[k][1]);
              ctx.closePath(); ctx.fill();
            }
            upper = []; lower = []; open = false;
          };
          for (let i = i0; i <= i1; i++) {
            const a = f.a[i], b = f.b[i];
            if (!Number.isFinite(a) || !Number.isFinite(b) || (f.breaks && f.breaks[i] && open)) { flush(); if (!Number.isFinite(a) || !Number.isFinite(b)) continue; }
            const x = xOf(i), ya = yOf(a), yb = yOf(b);
            if (x == null || ya == null || yb == null) continue;
            upper.push([x, ya]); lower.push([x, yb]); open = true;
          }
          flush();
        }
        // Boxen (Single Prints, Tails, HVB-Value-Area …)
        for (const b of sc.boxes) {
          const ia = idxOfTime(b.from);
          if (ia == null || ia > i1 + 2) continue;
          const xa = b.from < bars[0].t ? 0 : xOf(ia);
          let xb;
          if (b.to != null) { const ib = idxOfTime(b.to); xb = xOf(ib); }
          else if (b.ext != null) xb = xOf(ia + b.ext);
          else xb = rightX;
          if (xa == null || xb == null || xb < 0 || xa > W) continue;
          if (b.ext != null && b.to == null && ia + b.ext < i0) continue;
          const y1 = yOf(b.top), y2 = yOf(b.bottom);
          if (y1 == null || y2 == null) continue;
          const yt = Math.min(y1, y2), hgt = Math.max(1, Math.abs(y2 - y1));
          ctx.fillStyle = b.fill;
          ctx.fillRect(xa, yt, Math.max(1, xb - xa), hgt);
          if (b.stroke) {
            ctx.strokeStyle = b.stroke; ctx.lineWidth = Math.max(1, hr);
            ctx.setLineDash(b.dash ? DASH[b.dash].map(v => v * hr) : []);
            ctx.strokeRect(Math.round(xa) + 0.5, Math.round(yt) + 0.5, Math.max(1, xb - xa), hgt);
            ctx.setLineDash([]);
          }
          if (b.label && b.labelPos === 'top') labels.push({ x: Math.max(xa, 0) + 4 * hr, y: yt + fontPx * 0.5 + 3 * vr2, text: b.label, color: b.lc || b.stroke || '#888', align: 'left', top: true });
          else if (b.label) labels.push({ x: b.to == null && b.ext == null ? labelX : xb + 4 * hr, y: yt + hgt / 2, text: b.label, color: b.lc || b.stroke || '#888', align: 'left' });
        }
        // Senkrechte Linien (Termine): Linie über die ganze Höhe, Name oben als Fähnchen
        if (sc.vlines.length) {
          const lastT = bars[lastIdx].t;
          const fi = (t) => (t >= lastT + step ? lastIdx + (t - lastT) / step : t <= bars[0].t ? (t - bars[0].t) / step : floorIndex(bars, t));
          const used = [];
          for (const v of sc.vlines) {
            const x0 = xOf(fi(v.t));
            if (x0 == null || x0 < -20 || x0 > W + 20) continue;
            const x = Math.round(x0) + 0.5;
            ctx.strokeStyle = v.color; ctx.lineWidth = Math.max(1, v.width * hr);
            ctx.setLineDash(v.dash ? DASH[v.dash].map(d => d * hr) : []);
            ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); ctx.setLineDash([]);
            if (v.label) {
              ctx.font = `600 ${Math.round(10 * vr2)}px -apple-system, "Segoe UI", Roboto, sans-serif`;
              const tw = ctx.measureText(v.label).width + 8 * hr, th = 15 * vr2;
              let y = 4 * vr2;
              while (used.some(u => Math.abs(u.x - x) < (u.w + tw) / 2 && Math.abs(u.y - y) < th)) y += th + 2 * vr2;
              used.push({ x, y, w: tw });
              ctx.fillStyle = v.color;
              ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x - tw / 2, y, tw, th, 3 * hr) : ctx.rect(x - tw / 2, y, tw, th); ctx.fill();
              ctx.fillStyle = v.lc || (isLight(v.color) ? '#131722' : '#ffffff');
              ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
              ctx.fillText(v.label, x, y + th / 2 + 0.5 * vr2);
            }
          }
        }
        this._backLabels = labels;
        // Rahmen um einzelne Kerzen (Volumen-Kerzen, HVB)
        for (const bb of sc.barBoxes) {
          if (bb.i < i0 || bb.i > i1) continue;
          const x = xOf(bb.i), y1 = yOf(bb.top), y2 = yOf(bb.bottom);
          if (x == null || y1 == null || y2 == null) continue;
          const w = Math.max(3 * hr, barW * (bb.wf || 1.1));
          ctx.fillStyle = bb.fill || 'transparent';
          if (bb.fill) ctx.fillRect(x - w / 2, Math.min(y1, y2) - 2 * vr2, w, Math.abs(y2 - y1) + 4 * vr2);
          if (bb.stroke) { ctx.strokeStyle = bb.stroke; ctx.lineWidth = Math.max(1, hr); ctx.strokeRect(x - w / 2, Math.min(y1, y2) - 2 * vr2, w, Math.abs(y2 - y1) + 4 * vr2); }
        }
      } else {
        // Linien je Kerze
        for (const ln of sc.lines) {
          ctx.strokeStyle = ln.color; ctx.lineWidth = Math.max(1, ln.width * hr);
          ctx.globalAlpha = ln.alpha;
          ctx.setLineDash(ln.dash ? DASH[ln.dash].map(v => v * hr) : []);
          ctx.beginPath();
          let pen = false;
          let f = 1, iA = -1;
          if (ln.rebase) {
            for (let i = Math.max(0, Math.ceil(vr.from)); i <= i1; i++) if (Number.isFinite(ln.vals[i]) && ln.vals[i] > 0 && Number.isFinite(ln.rebase[i])) { iA = i; f = ln.rebase[i] / ln.vals[i]; break; }
            if (iA < 0) { ctx.globalAlpha = 1; continue; }
          }
          for (let i = i0; i <= i1; i++) {
            const v = ln.vals[i] * f;
            if (!Number.isFinite(v)) { pen = false; continue; }
            const x = xOf(i), y = yOf(v);
            if (x == null || y == null) { pen = false; continue; }
            if (!pen || (ln.breaks && ln.breaks[i])) { ctx.moveTo(x, y); pen = true; } else ctx.lineTo(x, y);
          }
          ctx.stroke();
          ctx.globalAlpha = 1;
          if (ln.label) {
            let k = lastIdx;
            while (k > 0 && !Number.isFinite(ln.vals[k])) k--;
            const v = ln.vals[k] * f;
            const y = Number.isFinite(v) ? yOf(v) : null;
            const text = ln.rebase ? `${ln.label} ${fmtPct((ln.vals[k] / ln.vals[iA] - 1) * 100)}` : ln.label;
            if (y != null) labels.push({ x: xOf(lastIdx) + 6 * hr, y, text, color: ln.lc || ln.color, align: 'left' });
          }
        }
        ctx.setLineDash([]);
        // horizontale Level
        const edges = [];
        for (const lv of sc.levels) {
          const y = yOf(lv.p);
          // wichtige Level außerhalb des Bildes: kleiner Hinweis am oberen/unteren Rand (z. B. „▲ Call Resistance 27.250 (+248)“)
          if (lv.edge && y != null && (y < 0 || y > H)) edges.push({ up: y < 0, lv });
          if (y == null || y < -50 || y > H + 50) { continue; }
          const ia = idxOfTime(lv.from);
          let xa = lv.from == null || lv.from < bars[0].t ? 0 : xOf(ia);
          let xb;
          if (lv.to != null) xb = xOf(idxOfTime(lv.to));
          else if (lv.ext != null) xb = xOf((ia ?? lastIdx) + lv.ext);
          else xb = rightX;
          if (lv.fromIdx != null) xa = xOf(lv.fromIdx);
          if (xa == null || xb == null || xb < 0 || xa > W) continue;
          if (lv.label && lv.to == null && lv.ext == null && labelX != null) xb = Math.min(xb, labelX - 4 * hr);
          ctx.strokeStyle = lv.color; ctx.lineWidth = Math.max(1, lv.width * hr);
          ctx.globalAlpha = lv.alpha;
          ctx.setLineDash(lv.dash ? DASH[lv.dash].map(v => v * hr) : []);
          const yy = Math.round(y) + (Math.round(lv.width * hr) % 2 ? 0.5 : 0);
          ctx.beginPath(); ctx.moveTo(Math.max(0, xa), yy); ctx.lineTo(Math.min(W, xb), yy); ctx.stroke();
          ctx.globalAlpha = 1;
          if (lv.label) {
            const lx = lv.to != null ? xb + 4 * hr : (lv.ext != null ? xb + 4 * hr : labelX);
            labels.push({ x: lx, y, text: lv.label, color: lv.lc || lv.color, align: 'left' });
          }
        }
        ctx.setLineDash([]);
        // Blasen (große Trades) – mit Footprint zeichnet sie die Footprint-Ebene darüber
        if (!sc.footprints.length) drawBubbles(ctx, sc.bubbles, { idxOfTime, xOf, yOf, i0, i1, hr, vr2 });
        // Marker
        ctx.font = `600 ${Math.round(9 * vr2)}px -apple-system, "Segoe UI", Roboto, sans-serif`;
        for (const m of sc.marks) {
          const i = m.i != null ? m.i : idxOfTime(m.t);
          if (i == null || i < i0 || i > i1) continue;
          const x = xOf(i), y0 = yOf(m.p);
          if (x == null || y0 == null) continue;
          const s = m.size * hr;
          if (m.shape === 'text') {
            // nur Text (z. B. „sfp“ wie in ATAS): über dem Hoch bzw. unter dem Tief
            ctx.fillStyle = m.color;
            ctx.font = `600 ${Math.round((m.fs || 10.5) * vr2)}px -apple-system, "Segoe UI", Roboto, sans-serif`;
            ctx.textAlign = 'center'; ctx.textBaseline = m.below ? 'top' : 'bottom';
            // halo (ab 1.9.19): Rand in der Hintergrundfarbe, damit die Schrift auch über Nachbarkerzen lesbar bleibt
            if (m.halo) { ctx.lineJoin = 'round'; ctx.lineWidth = 3 * vr2; ctx.strokeStyle = m.halo; ctx.strokeText(m.text || '', x, m.below ? y0 + 4 * vr2 : y0 - 4 * vr2); }
            ctx.fillText(m.text || '', x, m.below ? y0 + 4 * vr2 : y0 - 4 * vr2);
            ctx.font = `600 ${Math.round(9 * vr2)}px -apple-system, "Segoe UI", Roboto, sans-serif`;
            continue;
          }
          const up = m.shape === 'up';
          const y = up ? y0 + 6 * vr2 + s : y0 - 6 * vr2 - s;
          ctx.fillStyle = m.color;
          ctx.beginPath();
          if (m.shape === 'diamond') {
            ctx.moveTo(x, y0 - s); ctx.lineTo(x + s, y0); ctx.lineTo(x, y0 + s); ctx.lineTo(x - s, y0); ctx.closePath();
          } else if (up) {
            ctx.moveTo(x, y - s); ctx.lineTo(x + s * 0.9, y + s * 0.6); ctx.lineTo(x - s * 0.9, y + s * 0.6); ctx.closePath();
          } else {
            ctx.moveTo(x, y + s); ctx.lineTo(x + s * 0.9, y - s * 0.6); ctx.lineTo(x - s * 0.9, y - s * 0.6); ctx.closePath();
          }
          ctx.fill();
          if (m.text) {
            ctx.textAlign = 'center';
            ctx.textBaseline = up ? 'top' : 'bottom';
            ctx.fillText(m.text, x, up ? y + s + 2 * vr2 : y - s - 2 * vr2);
          }
        }
        // Konto: Verbindungslinien, Ausführungs-Pfeile, Positions- und Orderlinien (wie TradingView)
        if (sc.links.length || sc.execs.length || sc.posLines.length) {
          try { this._drawTrades(ctx, sc, { xOf, yOf, idxOfTime, i0, i1, W, H, hr, vr2, bars, lastIdx, step }); } catch (e) { console.error('Trades', e); }
        }
        // Beschriftungen ohne Überlappung
        this._drawLabels(ctx, labels, fontPx, W, H, vr2, hr);
        if (edges.length) { try { this._drawEdges(ctx, edges, { W, H, hr, vr2, fontPx, last: bars[lastIdx].c, domW: sc.doms.length ? Math.min((+sc.doms[0].s?.domW || 140) * hr, W * 0.3) : 0 }); } catch (e) { console.error('Rand-Level', e); } }
        // Symbolname am letzten Preis (wie TradingView)
        if (this.app.state.symLabel !== false) {
          const last = bars[lastIdx], y = yOf(last.c);
          if (y != null) {
            const txt = this.app.market.ticker(this.app.state.base).replace('.P', '');
            ctx.font = `500 ${Math.round(11 * vr2)}px -apple-system, "Segoe UI", Roboto, sans-serif`;
            const w = ctx.measureText(txt).width;
            ctx.fillStyle = this.app.theme.labelBg; ctx.fillRect(W - w - 8 * hr, y - 8 * vr2, w + 8 * hr, 16 * vr2);
            ctx.fillStyle = this.app.theme.text; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
            ctx.fillText(txt, W - 4 * hr, y);
          }
        }
        this._backLabels = [];
      }
      ctx.restore();
    });
  }

  _drawTrades(ctx, sc, env) {
    const { xOf, yOf, idxOfTime, i0, i1, W, H, hr, vr2, bars, lastIdx, step } = env;
    // genaue x-Position innerhalb der Kerze (Zeit der Ausführung)
    const xAt = (t) => {
      if (t < bars[0].t) return null;
      const i = idxOfTime(t);
      if (i == null) return null;
      const f = Math.floor(i), nx = bars[f + 1];
      const frac = f >= lastIdx ? (t - bars[lastIdx].t) / step : nx ? (t - bars[f].t) / (nx.t - bars[f].t) : 0;
      return xOf(f + Math.max(0, Math.min(0.999, frac)) - 0.5);
    };
    ctx.save();
    for (const l of sc.links) {
      const xa = xAt(l.t0), xb = xAt(l.t1), ya = yOf(l.p0), yb = yOf(l.p1);
      if (xa == null || xb == null || ya == null || yb == null || Math.max(xa, xb) < 0 || Math.min(xa, xb) > W) continue;
      ctx.strokeStyle = l.color; ctx.globalAlpha = l.alpha ?? 0.8; ctx.lineWidth = Math.max(1, (l.width || 1) * hr);
      ctx.setLineDash([4 * hr, 3 * hr]);
      ctx.beginPath(); ctx.moveTo(xa, ya); ctx.lineTo(xb, yb); ctx.stroke();
    }
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    const fz = Math.round(10 * vr2);
    ctx.font = `600 ${fz}px -apple-system, "Segoe UI", Roboto, sans-serif`;
    for (const e of sc.execs) {
      const x0 = xAt(e.t), y = yOf(e.p);
      if (x0 == null || y == null || x0 < -20 || x0 > W + 20) continue;
      const x = Math.round(x0) + 0.5;
      const hw = 5.5 * hr, hh = 6 * vr2, sw = 1.25 * hr, sl = 7 * vr2;
      const dir = e.buy ? 1 : -1;   // Kauf: Pfeil zeigt von unten nach oben auf den Preis
      ctx.fillStyle = e.color || (e.buy ? '#2962ff' : '#f23645');
      ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = Math.max(1, 0.75 * hr);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + hw, y + dir * hh);
      ctx.lineTo(x + sw, y + dir * hh);
      ctx.lineTo(x + sw, y + dir * (hh + sl));
      ctx.lineTo(x - sw, y + dir * (hh + sl));
      ctx.lineTo(x - sw, y + dir * hh);
      ctx.lineTo(x - hw, y + dir * hh);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      if (e.text) {
        ctx.textAlign = 'center'; ctx.textBaseline = e.buy ? 'top' : 'bottom';
        ctx.fillText(e.text, x, y + dir * (hh + sl + 2 * vr2));
      }
    }
    // Positions-/Orderlinien: Linie über die ganze Breite, rechts ein Kästchen [Menge | Text]
    const used = [];
    for (const pl of sc.posLines) {
      const y0 = yOf(pl.p);
      if (y0 == null || y0 < -20 || y0 > H + 20) continue;
      const y = Math.round(y0) + 0.5;
      ctx.globalAlpha = pl.alpha;
      ctx.strokeStyle = pl.color; ctx.lineWidth = Math.max(1, (pl.width || 1) * hr);
      ctx.setLineDash(pl.dash ? DASH[pl.dash].map(v => v * hr) : []);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      ctx.font = `600 ${Math.round(11 * vr2)}px -apple-system, "Segoe UI", Roboto, sans-serif`;
      const pad = 5 * hr, bh = 18 * vr2;
      const tw = pl.tag ? ctx.measureText(pl.tag).width + 2 * pad : 0;
      const xw = pl.text ? ctx.measureText(pl.text).width + 2 * pad : 0;
      let bx = W - (pl.right ?? 90) * hr - tw - xw;
      let by = y - bh / 2;
      while (used.some(u => Math.abs(u - by) < bh + 1)) by += bh + 2 * vr2;
      used.push(by);
      if (pl.tag) {
        ctx.fillStyle = pl.tagBg || pl.color;
        ctx.fillRect(bx, by, tw, bh);
        ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(pl.tag, bx + tw / 2, by + bh / 2 + 0.5 * vr2);
      }
      if (pl.text) {
        ctx.fillStyle = pl.textBg || 'rgba(19,23,34,.92)';
        ctx.fillRect(bx + tw, by, xw, bh);
        ctx.strokeStyle = pl.color; ctx.lineWidth = Math.max(1, hr);
        ctx.strokeRect(bx + tw + 0.5, by + 0.5, xw - 1, bh - 1);
        ctx.fillStyle = pl.textColor || '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(pl.text, bx + tw + xw / 2, by + bh / 2 + 0.5 * vr2);
      }
    }
    ctx.restore();
  }

  _profile(ctx, pr, env) {
    const { xOf, yOf, idxOfTime, W, H, hr, vr2, vr, bars, lastIdx } = env;
    let p = pr.prof, xa, xb, width;
    if (pr.dyn) {
      const a = Math.max(0, Math.ceil(vr.from)), b = Math.min(lastIdx, Math.floor(vr.to));
      if (b < a) return;
      let lo = Infinity, hi = -Infinity;
      for (let i = a; i <= b; i++) { if (bars[i].l < lo) lo = bars[i].l; if (bars[i].h > hi) hi = bars[i].h; }
      const rs = pr.dyn.rs > 0 ? pr.dyn.rs : autoRows(lo, hi, pr.dyn.rowsN || 80);
      const key = `${a}|${b}|${rs}|${bars.length}|${bars[b].c}|${bars[b].v}|${pr.dyn.vaPct}`;
      let c = this._dyn.get(pr.id);
      if (!c || c.key !== key) { c = { key, p: volumeProfile(bars, a, b, rs, { vaPct: pr.dyn.vaPct }) }; this._dyn.set(pr.id, c); }
      p = c.p;
      if (!p) return;
      width = W * pr.widthFrac;
      if (pr.place === 'left') { xa = 2 * hr; xb = xa + width; } else { xb = W - 2 * hr; xa = xb - width; }
    } else {
      if (!p) return;
      const ia = pr.from <= bars[0].t ? -0.5 : idxOfTime(pr.from) - 0.5;
      const ib = idxOfTime(pr.to) - 0.5;
      xa = xOf(ia); xb = xOf(ib);
      if (xa == null || xb == null || xb < 0 || xa > W) return;
      width = Math.max(0, xb - xa) * pr.widthFrac;
    }
    drawProfile(ctx, p, {
      xa, xb, width, place: pr.place, mode: pr.mode, va: pr.va,
      color: pr.color, vaColor: pr.vaColor, pocColor: pr.pocColor, buyColor: pr.buyColor, sellColor: pr.sellColor,
      pocLine: pr.pocLine, vaLines: pr.vaLines, lineColor: pr.lineColor, pocTo: pr.extendPoc ? W : null,
    }, { yOf, H, vr: vr2, hr });
  }

  /** Level außerhalb des sichtbaren Bereichs als kleine Marke am Rand, nächstes zuerst. */
  _drawEdges(ctx, edges, { W, H, hr, vr2, fontPx, last, domW }) {
    const dec = this.app.priceDec;
    ctx.font = `600 ${fontPx}px -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    const padX = 6 * hr, h = fontPx + 8 * vr2, gap = 4 * vr2;
    const right = W - domW - 8 * hr;
    for (const up of [true, false]) {
      const list = edges.filter(e => e.up === up).sort((a, b) => Math.abs(a.lv.p - last) - Math.abs(b.lv.p - last)).slice(0, 3);
      list.forEach((e, k) => {
        const d = e.lv.p - last;
        const name = typeof e.lv.edge === 'string' ? e.lv.edge : (e.lv.label || '');
        const txt = `${up ? '▲' : '▼'} ${name} ${this.app.fmt(e.lv.p, dec)} (${d >= 0 ? '+' : '−'}${this.app.fmt(Math.abs(d), dec)})`;
        const w = ctx.measureText(txt).width + padX * 2;
        const x = Math.max(4 * hr, right - w);
        const y = up ? 6 * vr2 + k * (h + gap) : H - 6 * vr2 - h - k * (h + gap);
        const col = e.lv.lc || e.lv.color;
        ctx.globalAlpha = 0.88; ctx.fillStyle = this.app.theme.dark ? '#0b0b10' : '#ffffff';
        ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, 4 * hr) : ctx.rect(x, y, w, h); ctx.fill();
        ctx.globalAlpha = 1; ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, hr); ctx.stroke();
        ctx.fillStyle = col; ctx.fillText(txt, x + padX, y + h / 2);
      });
    }
  }

  _drawLabels(ctx, labels, fontPx, W, H, vr2, hr) {
    if (!labels.length) return;
    const d = this.app.display;
    ctx.font = `${fontPx}px -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const gap = fontPx + 2 * vr2;
    // Beschriftungen fast auf gleicher Höhe zu einer Zeile zusammenfassen („pdPOC 26.11. · nPOC 26.11.“)
    if (d.labelMerge !== false && labels.length > 1) {
      labels.sort((a, b) => a.y - b.y);
      const out = [];
      for (const l of labels) {
        const prev = out[out.length - 1];
        if (prev && Math.abs(prev.y - l.y) < gap * 0.75 && Math.abs(prev.x - l.x) < 40 * hr && !prev.text.split(' · ').includes(l.text)) { prev.text += ' · ' + l.text; continue; }
        if (prev && Math.abs(prev.y - l.y) < 1 && prev.text === l.text) continue;
        out.push({ ...l });
      }
      labels = out;
    }
    if (d.labelNoOverlap !== false) {
      // nach x gruppieren (Spalten), dann vertikal auseinanderschieben
      labels.sort((a, b) => a.y - b.y);
      const cols = [];
      for (const l of labels) {
        let col = cols.find(c => Math.abs(c.x - l.x) < 40 * hr);
        if (!col) { col = { x: l.x, items: [] }; cols.push(col); }
        col.items.push(l);
      }
      for (const c of cols) {
        let prev = -Infinity;
        for (const l of c.items) { if (l.y < prev + gap) l.y = prev + gap; prev = l.y; }
      }
    }
    for (const l of labels) {
      if (l.x == null || l.y < -gap || l.y > H + gap) continue;
      const w = ctx.measureText(l.text).width;
      const x = Math.min(l.x, W - w - 4 * hr);
      if (d.labelBg) {
        ctx.fillStyle = this.app.theme.labelBg;
        ctx.fillRect(x - 2 * hr, l.y - fontPx / 2 - 1, w + 4 * hr, fontPx + 2);
      }
      ctx.fillStyle = l.color;
      ctx.fillText(l.text, x, l.y);
    }
  }
}

/** Blasen der großen Trades (Big Trades) zeichnen – Bitmap-Koordinaten. */
function drawBubbles(ctx, bubbles, { idxOfTime, xOf, yOf, i0, i1, hr, vr2 }) {
  for (const bu of bubbles) {
    const i = idxOfTime(bu.t);
    if (i == null || i < i0 || i > i1) continue;
    const x = xOf(i), y = yOf(bu.p);
    if (x == null || y == null) continue;
    const r = bu.r * hr;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = bu.fill; ctx.fill();
    if (bu.stroke) { ctx.strokeStyle = bu.stroke; ctx.lineWidth = Math.max(0.5, (bu.lw ?? 1)) * hr; ctx.stroke(); }
    if (bu.text && r >= 10 * hr) {
      const fz = Math.max(8, Math.min(12, (r / hr) * 0.55));
      ctx.font = `700 ${Math.round(fz * vr2)}px -apple-system, "Segoe UI", Roboto, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = bu.tc || '#fff';
      ctx.fillText(bu.text, x, y + 0.5 * vr2);
    }
  }
}
