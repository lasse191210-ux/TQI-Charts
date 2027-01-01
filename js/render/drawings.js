// Zeichenwerkzeuge wie in TradingView: Trendlinie, Strahl, horizontale Linie/Strahl, vertikale Linie,
// Rechteck, Fibonacci, Preisspanne (Messen), Text, Long-/Short-Position. Speicherung je Coin im Browser,
// getrennt je Fenster bzw. Zelle (Haupt-Chart = Slot 1); im Mehrfach-Layout auf Wunsch gekoppelt („Zeichnungen koppeln“).
// Ab 1.9.14 haben die Vorlagen „4 Charts“ und „TPO-Ansicht (wie MMT)“ eigene Einzeichnungen (TPL_DRAW in config.js).
// Die Ansicht „Ausführung“ (ab 1.9.15) zeigt in beiden Zellen die Einzeichnungen des normalen Charts.
// Ab 1.9.19 erscheinen die Einzeichnungen der MMT-Ansicht (TPO-Vorlage) zusätzlich in allen anderen Ansichten – nur zum Ansehen
// (this.ext); umgekehrt kommt nichts in die MMT-Ansicht.
import { storage, floorIndex, tfMs, fmtPct, fmtDateTime, rgba, uid, nf, fmtCompact, lowerBound, niceStep, cssColor, splitColor, joinColor } from '../util.js';
import { rangeProfile, autoRows } from '../calc/vprofile.js';
import { valueArea } from '../calc/profile.js';
import { drawProfile } from './vpdraw.js';
import { letterOf } from './tpo.js';
import { ALERT_CONDS } from '../alerts.js';
import { APP, TPL_DRAW } from '../config.js';
import { bellCfg } from '../alarmbell.js';

export const TOOLS = [
  ['cursor', 'Kreuz'], ['trend', 'Trendlinie'], ['ray', 'Strahl'], ['hline', 'Horizontale Linie'], ['hray', 'Horizontaler Strahl'],
  ['vline', 'Vertikale Linie'], ['channel', 'Paralleler Kanal'], ['arrow', 'Pfeil'], ['rect', 'Rechteck'], ['fib', 'Fibonacci Retracement'],
  ['measure', 'Datums- und Preisbereich'], ['prange', 'Preisbereich'], ['drange', 'Datumsbereich'],
  ['fvp', 'Fixed Range Volume Profile'], ['ftpo', 'Fixed Range TPO'], ['avwap', 'Anchored VWAP'],
  ['text', 'Text'], ['note', 'Notiz (Sprechblase)'], ['long', 'Long-Position'], ['short', 'Short-Position'], ['alert', 'Alarm (Preis)'],
];
/** Werkzeug-Gruppen der linken Leiste wie bei TradingView (Pfeil rechts am Knopf öffnet die Gruppe). */
export const TOOL_GROUPS = [
  ['cursor'], ['trend', 'ray', 'channel', 'arrow'], ['hline', 'hray', 'vline'], ['avwap'], ['fvp', 'ftpo'], ['rect'], ['fib'],
  ['measure', 'prange', 'drange'], ['text', 'note'], ['long', 'short'], ['alert'],
];
/** Tastenkürzel wie bei TradingView. */
export const TOOL_KEYS = { trend: 'Alt+T', hline: 'Alt+H', hray: 'Alt+J', vline: 'Alt+V', fib: 'Alt+F', rect: 'Alt+Shift+R' };
const ONE_POINT = new Set(['hline', 'hray', 'vline', 'text', 'long', 'short', 'avwap', 'alert']);
const FIB = [[0, '#787b86'], [0.236, '#f23645'], [0.382, '#ff9800'], [0.5, '#4caf50'], [0.618, '#089981'], [0.786, '#00bcd4'], [1, '#787b86'], [1.618, '#2962ff']];
export const COLORS = ['#2962ff', '#e91e63', '#7c3aed', '#f0a93b', '#26a69a', '#ef5350', '#131722', '#ffffff'];
/** Linien-Zeichnungen: Strichart, Beschriftung und Verlängern einstellbar (Rechtsklick → Einstellungen). */
export const LINE_TYPES = new Set(['trend', 'ray', 'hline', 'hray', 'vline', 'rect', 'channel', 'arrow']);
const RANGES = new Set(['measure', 'prange', 'drange']);
/** Stil-Eigenschaften, die eine Vorlage speichert (wie TradingView „Vorlage“): keine Preise, kein Text. */
export const STYLE_KEYS = {
  trend: ['color', 'width', 'dash', 'ext', 'extL'], ray: ['color', 'width', 'dash', 'extL'],
  hline: ['color', 'width', 'dash', 'axis'], hray: ['color', 'width', 'dash', 'axis'], vline: ['color', 'width', 'dash'],
  rect: ['color', 'width', 'dash', 'bgOn', 'bg'], fib: ['color', 'ext'], text: ['color', 'fs', 'bgOn', 'bg', 'bdOn', 'bd'],
  avwap: ['color', 'width', 'src', 'bands'], alert: ['color', 'width', 'cond'], ftpo: ['color', 'mode', 'block', 'vaPct', 'clip'], fvp: ['color', 'mode', 'rows', 'wf'],
  channel: ['color', 'width', 'dash', 'ext', 'extL', 'bgOn', 'bg', 'mid'], arrow: ['color', 'width', 'dash'], note: ['color', 'fs', 'bg', 'bdOn', 'bd'],
  measure: [], prange: [], drange: [], long: ['tc', 'sc'], short: ['tc', 'sc'],
};
/** Long-/Short-Position: Farben für Ziel (tc) und Stop (sc), Fläche mit Deckkraft – einstellbar ab 1.9.8. */
export const POS_COLORS = { tc: '#26a69a33', sc: '#ef535033' };
/** Helle Farbe? Dann dunkle Schrift auf dem Schild. */
const isLight = (hex) => { const n = parseInt(String(hex).replace('#', '').slice(0, 6), 16); return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 > 0.62; };
const dashOf = (d, hr) => (d === 'dashed' ? [6 * hr, 4 * hr] : d === 'dotted' ? [1.5 * hr, 3 * hr] : []);

export class Drawings {
  constructor(app) {
    this.app = app;
    this.items = [];
    this.ext = [];               // Einzeichnungen der MMT-Ansicht (nur zum Ansehen), siehe loadExt()
    this.tool = 'cursor';
    this.sel = null;
    this.pending = null;
    this.drag = null;
    this.hover = null;
    const self = this;
    this._axisViews = [];
    this._boxes = new WeakMap(); // Notiz-Boxen (für Treffer), nicht gespeichert
    this.prim = {
      attached({ chart, series, requestUpdate }) { self.chart = chart; self.series = series; self.requestUpdate = requestUpdate; },
      detached() { self.series = null; },
      updateAllViews() {},
      paneViews() { return [{ zOrder: () => 'top', renderer: () => ({ draw: (t) => self._draw(t) }) }]; },
      priceAxisViews() { return self._axisViews; },
    };
    this._bind();
    // andere Zelle / anderes Fenster hat Zeichnungen dieses Coins geändert → übernehmen
    window.addEventListener('storage', (e) => {
      // in der MMT-Ansicht wurde gezeichnet (anderes Fenster / andere Zelle) → hier mit anzeigen
      if (e.key && e.key === this._extKey) { this.loadExt(); this._axisViews = this._buildAxis(); this.requestUpdate?.(); return; }
      if (e.key !== (this._key || this.key) || this.drag || this.pending) return;
      try {
        const sel = this.sel?.id;
        this.items = (JSON.parse(e.newValue || '[]') || []).filter(x => x && x.type && Array.isArray(x.pts));
        this.sel = this.items.find(x => x.id === sel) || null;
        this._axisViews = this._buildAxis(); this.requestUpdate?.();
      } catch { /* egal */ }
    });
  }

  /**
   * Nummer des eigenen Speichers der Vorlage (ab 1.9.14), 0 = der normale Speicher des Coins. Die Vorlagen „4 Charts“ und
   * „TPO-Ansicht (wie MMT)“ haben eigene Einzeichnungen: was dort gezeichnet wird, bleibt dort, und die Einzeichnungen
   * des normalen Charts erscheinen dort nicht. Die vier Zellen des Layouts „4 Zeiteinheiten“ (Speicher 21 … 24) nutzen
   * immer den der Vorlage „4 Charts“ – ab 1.9.16 auch die beiden Zellen der Ausführung, wenn sie neben den „4 Charts“ stehen.
   */
  get store() {
    // Workspace (ab 1.9.18): alle Fenster zeigen dieselben Einzeichnungen je Coin – die des normalen Charts oder, wenn im
    // Workspace so gewählt, die der „4 Charts“. Nur ein TPO-Fenster behält die eigenen der TPO-Ansicht.
    if (APP.ws) return this.app.state.template === 'tpo' ? TPL_DRAW.tpo : APP.wsDraw === 'mtf' ? TPL_DRAW.mtf : 0;
    return (APP.slot >= 21 && APP.slot <= 24) || APP.exIn === 'mtf' ? TPL_DRAW.mtf : (TPL_DRAW[this.app.state.template] || 0);
  }
  /**
   * Speicher der MMT-Ansicht (TPO-Vorlage) dieses Coins – null, wenn diese Ansicht selbst die MMT-Ansicht ist (ab 1.9.19).
   * Was dort gezeichnet ist, erscheint in jeder anderen Ansicht mit (Einzel-Chart, 4 Charts, Ausführung, Workspace).
   */
  get extKey() { return this.store === TPL_DRAW.tpo ? null : 'tqi-charts:draw:s' + TPL_DRAW.tpo + ':' + this.app.state.base; }
  /** Einzeichnungen der MMT-Ansicht laden. Sie werden hier nur gezeichnet: nicht anklickbar, nicht gespeichert, geändert wird in der MMT-Ansicht. */
  loadExt() {
    const k = this.extKey; this._extKey = k;
    this.ext = k ? (storage.get(k, []) || []).filter(x => x && x.type && Array.isArray(x.pts)) : [];
  }
  /** Gemeinsamer Speicher der Vorlage (Haupt-Chart und gekoppelte Zellen). */
  get sharedKey() { const n = this.store; return 'tqi-charts:draw:' + (n ? 's' + n + ':' : '') + this.app.state.base; }
  /**
   * Eigene Zeichnungen je Fenster/Zelle; gekoppelt nur, wenn im Layout „Zeichnungen koppeln“ an ist. Das Layout
   * „4 Zeiteinheiten“ (Speicher 21 … 24) hat dafür einen eigenen Schalter, der anfangs an ist (ab 1.9.13).
   */
  get key() {
    // Ansicht „Ausführung“ (ab 1.9.15): beide Zellen zeigen immer die Einzeichnungen des normalen Charts – deine Linien
    // und Alarme stehen dort, wo du ausführst, und ein Alarm von dort gilt überall. Neben den „4 Charts“ (ab 1.9.16)
    // sind es die Einzeichnungen der „4 Charts“ (siehe store).
    if (APP.ex || APP.ws) return this.sharedKey;
    const m = storage.get('tqi-charts:multi', {}) || {};
    const linked = APP.embed && (APP.slot >= 21 ? m.drawMtf !== false : !!m.draw);
    return APP.slot > 1 && !linked ? 'tqi-charts:draw:s' + APP.slot + ':' + this.app.state.base : this.sharedKey;
  }
  load() {
    const key = this.key;
    let list = storage.get(key, null);
    // erste Öffnung eines eigenen Fensters/einer Zelle: bisherige Zeichnungen dieses Coins einmal übernehmen, danach getrennt
    if (list == null && key !== this.sharedKey) { list = storage.get(this.sharedKey, []); if (list.length) storage.set(key, list); }
    // gemerkt, aus welchem Speicher die Liste stammt: gespeichert wird immer dorthin zurück (nie in den einer anderen Vorlage)
    this._key = key; this._base = this.app.state.base;
    this.loadExt();
    this.items = (list || []).filter(x => x && x.type && Array.isArray(x.pts)); this.sel = null; this.pending = null; this._changed(false); this.app.recordHistory?.();
  }
  /**
   * Vorlage gewechselt (gleicher Coin, anderer Speicher)? Dann die Einzeichnungen der neuen Vorlage laden. „Rückgängig“
   * beginnt dabei neu, damit es nie Einzeichnungen der einen Vorlage in die andere schreibt. true = es wurde gewechselt.
   */
  sync() {
    if (this._key == null || this._base !== this.app.state.base || this.key === this._key) return false;
    this.drag = null;
    this.app.hist = { undo: [], redo: [], last: null };
    this.load();
    return true;
  }
  save() { storage.set(this._key || this.key, this.items); this.app.sync?.dirty(); this.app.remoteWatch?.soon(); }
  clearAll() { this.items = []; this.sel = null; this._changed(); }
  /** Löschen – ein Alarm, der an dieser Linie hängt, geht mit. */
  remove(it) { this.items = this.items.filter(x => x !== it && !(x.type === 'alert' && x.link?.k === 'draw' && x.link.id === it.id)); if (this.sel === it) this.sel = null; this._changed(); }
  /** Zeichnung kopieren (wie TradingView „Klonen“): leicht versetzt, damit man sie sieht. */
  clone(it) {
    const c = JSON.parse(JSON.stringify(it));
    c.id = uid(); c.locked = false;
    if (c.type === 'alert' && c.link) { delete c.link; delete c.ln; delete c.hold; delete c.lt; }   // Kopie eines Alarms an einer Linie: fester Alarm
    const dl = Math.max(2, Math.round(Math.abs(this.tToL(it.pts[1]?.t ?? it.pts[0].t) - this.tToL(it.pts[0].t)) * 0.1));
    c.pts = c.pts.map(q => ({ t: this.lToT(this.tToL(q.t) + dl), p: q.p }));
    this.items.push(c); this.sel = c; this._changed();
    return c;
  }
  /** Neue Zeichnung an einem Preis (Chart-Menü: horizontale Linie / Alarm hier). */
  addAt(type, p) {
    const b = this.app.bars, t = b[b.length - 1]?.t;
    if (!(p > 0) || t == null) return null;
    const it = this._create(type, { t, p });
    if (!it) return null;
    this.items.push(it); this.sel = it; this._changed();
    return it;
  }

  setTool(t) {
    this.tool = t;
    this.pending = null;
    if (t !== 'cursor') this.sel = null;
    this.app.ui.onTool(t);
    this._changed(false);
  }
  _changed(persist = true) {
    if (persist) { this.save(); this.app.recordHistory?.(); }
    this._axisViews = this._buildAxis();
    this.requestUpdate?.();
    this.app.ui.onDrawingSelect(this.sel);
  }

  /** Sichtbar? (ausgeblendet im Objektbaum, Sichtbarkeit je Zeiteinheit wie bei Indikatoren) */
  shown(it) { return !it.hidden && (!it.vis || this.app.visOnTf({ vis: it.vis })); }

  // ---------------------------------------------------------------- Koordinaten
  _step() { const tf = this.app.state.tf; return tfMs(tf === '1M' ? '1W' : tf); }
  tToL(t) {
    const b = this.app.bars, n = b.length;
    if (!n) return null;
    if (t >= b[n - 1].t) return n - 1 + (t - b[n - 1].t) / this._step();
    if (t <= b[0].t) return (t - b[0].t) / this._step();
    const i = floorIndex(b, t);
    const nx = b[i + 1];
    return i + (nx ? (t - b[i].t) / (nx.t - b[i].t) : 0);
  }
  lToT(l) {
    const b = this.app.bars, n = b.length;
    if (l >= n - 1) return b[n - 1].t + (l - (n - 1)) * this._step();
    if (l <= 0) return b[0].t + l * this._step();
    const i = Math.floor(l);
    return b[i].t + (l - i) * (b[i + 1].t - b[i].t);
  }
  tToX(t) {
    const l = this.tToL(t);
    if (l == null) return null;
    // logicalToCoordinate kann nur ganze Indizes – Zwischenwerte selbst interpolieren
    const ts = this.chart.timeScale(), f = Math.floor(l), x = ts.logicalToCoordinate(f);
    return x == null ? null : x + (l - f) * (ts.options().barSpacing || 6);
  }
  pToY(p) { return this.series?.priceToCoordinate(p) ?? null; }
  /** Punkt aus Mausposition (x, y in CSS-Pixeln relativ zum Chart). Zeit auf Kerzenmitte, Magnet optional. */
  pointAt(x, y) {
    const ts = this.chart.timeScale();
    let l = ts.coordinateToLogical(x);
    if (l == null) return null;
    l = Math.round(l);
    let p = this.series.coordinateToPrice(y);
    if (p == null) return null;
    const b = this.app.bars[Math.max(0, Math.min(this.app.bars.length - 1, l))];
    if (this.app.state.magnet && b && l >= 0 && l < this.app.bars.length) {
      let best = p, bd = Infinity;
      for (const v of [b.o, b.h, b.l, b.c]) { const d = Math.abs(this.pToY(v) - y); if (d < bd) { bd = d; best = v; } }
      if (bd < 30) p = best;
    }
    return { t: this.lToT(l), p };
  }

  // ---------------------------------------------------------------- Eingabe
  _bind() {
    const el = this.app.ui.chartEl;
    const layer = this.app.ui.drawLayer;
    const rel = (e, node) => { const r = node.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    // TQI Trader: Linien ziehen, Strg/Umschalt/Alt-Klick bzw. „antippen“ setzt Entry/Stop/Ziel (vor allen anderen Eingaben)
    el.addEventListener('pointerdown', (e) => {
      const T = this.app.trader;
      if (!T || !this.series || this.tool !== 'cursor' || e.button > 0) return;
      const { x, y } = rel(e, el);
      if (T.pick || ((e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) && T.open)) {
        const p = this.series.coordinateToPrice(y);
        if (p != null && T.chartClick(p, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey })) { e.preventDefault(); e.stopImmediatePropagation(); return; }
      }
      const W = el.clientWidth;
      const hit = x < W ? T.lines().find(l => l.drag && Math.abs((this.pToY(l.p) ?? -1e9) - y) < (e.pointerType === 'touch' ? 12 : 6)) : null;
      if (!hit) return;
      e.preventDefault(); e.stopImmediatePropagation();
      this._trDrag = { id: hit.id, p: hit.p };
      this.chart.applyOptions({ handleScroll: false, handleScale: false });
      try { el.setPointerCapture(e.pointerId); } catch { /* egal */ }
    }, true);
    el.addEventListener('pointermove', (e) => {
      const d = this._trDrag;
      if (!d) {
        const T = this.app.trader;
        if (T && e.pointerType === 'mouse' && this.tool === 'cursor' && this.series) {
          const { y } = rel(e, el);
          this._trHover = T.lines().some(l => l.drag && Math.abs((this.pToY(l.p) ?? -1e9) - y) < 6);
          if (this._trHover) el.style.cursor = 'ns-resize';
        }
        return;
      }
      e.stopImmediatePropagation();
      const { y } = rel(e, el);
      const p = this.series.coordinateToPrice(y);
      if (p == null) return;
      d.p = p;
      this.app.trader.dragLine(d.id, p, false);
      this._axisViews = this._buildAxis();
      this.requestUpdate?.();
    }, true);
    const trEnd = (e) => {
      const d = this._trDrag;
      if (!d) return;
      e.stopImmediatePropagation();
      this._trDrag = null;
      this.chart.applyOptions({ handleScroll: true, handleScale: true });
      this.app.trader.dragLine(d.id, d.p, true);
      this._changed(false);
    };
    el.addEventListener('pointerup', trEnd, true);
    el.addEventListener('pointercancel', trEnd, true);
    // Zeichnen: eigene Ebene fängt alle Eingaben ab
    layer.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const { x, y } = rel(e, el);
      const pt = this.pointAt(x, y);
      if (!pt) return;
      this._down = { x, y, at: Date.now() };
      if (!this.pending) {
        const it = this._create(this.tool, pt);
        if (!it) return;
        if (ONE_POINT.has(it.type)) { this._finish(it); return; }
        this.pending = it;
        try { layer.setPointerCapture(e.pointerId); } catch { /* egal */ }
      } else if (this.pending.type === 'channel' && !this.pending._st) {
        // Kanal: zweiter Klick setzt das Ende der Linie, danach bestimmt die Maus die Breite, dritter Klick fertig
        this.pending.pts[1] = pt; this.pending._st = 1; this.pending.off = 0;
        this.requestUpdate?.();
      } else {
        if (this.pending._st === 1) this.pending.off = pt.p - this._baseAt(this.pending, pt.t);
        else this.pending.pts[1] = pt;
        this._finish(this.pending);
      }
    });
    layer.addEventListener('pointermove', (e) => {
      const { x, y } = rel(e, el);
      const pt = this.pointAt(x, y);
      if (pt) {
        try { this.chart.setCrosshairPosition(pt.p, this.app.bars[Math.max(0, Math.min(this.app.bars.length - 1, Math.round(this.tToL(pt.t))))]?.t / 1000, this.series); } catch { /* egal */ }
        if (this.pending) {
          if (this.pending._st === 1) this.pending.off = pt.p - this._baseAt(this.pending, pt.t);
          else this.pending.pts[1] = pt;
          this.requestUpdate?.();
        }
      }
    });
    layer.addEventListener('pointerup', (e) => {
      if (!this.pending || !this._down) return;
      const { x, y } = rel(e, el);
      if (Math.hypot(x - this._down.x, y - this._down.y) > 8) { // gezogen: sofort fertig
        const pt = this.pointAt(x, y);
        if (this.pending.type === 'channel') { if (!this.pending._st) { if (pt) this.pending.pts[1] = pt; this.pending._st = 1; this.pending.off = 0; } return; }
        if (pt) this.pending.pts[1] = pt;
        this._finish(this.pending);
      }
    });
    layer.addEventListener('pointerleave', () => { try { this.chart.clearCrosshairPosition(); } catch { /* egal */ } });

    // Bearbeiten: vor dem Chart abfangen, wenn eine Zeichnung getroffen wird
    el.addEventListener('pointerdown', (e) => {
      if (this.tool !== 'cursor' || this.app.state.drawHide || e.button > 0) return;
      const { x, y } = rel(e, el);
      const hit = this._hit(x, y);
      if (!hit) { if (this.sel) { this.sel = null; this._changed(false); } return; }
      this.sel = hit.item;
      if (this.app.state.drawLock || hit.item.locked || hit.item.link) { this._changed(false); return; }   // Alarm an einer Linie: sein Stand kommt von ihr
      this.chart.applyOptions({ handleScroll: false, handleScale: false });
      this.drag = { ...hit, x0: x, y0: y, orig: JSON.parse(JSON.stringify(hit.item.pts)), origExtra: { ...hit.item } };
      try { el.setPointerCapture(e.pointerId); } catch { /* egal */ }
      this._changed(false);
    }, true);
    el.addEventListener('pointermove', (e) => {
      if (this.tool !== 'cursor') return;
      const { x, y } = rel(e, el);
      if (this.drag) { this._dragTo(x, y); return; }
      if (e.pointerType === 'mouse') {
        const h = this._hit(x, y);
        el.style.cursor = h ? (h.handle != null ? 'grab' : 'pointer') : (this._trHover ? 'ns-resize' : '');
      }
    }, true);
    const end = () => {
      if (!this.drag) return;
      this.drag = null;
      this.chart.applyOptions({ handleScroll: true, handleScale: true });
      this._changed();
    };
    el.addEventListener('pointerup', end, true);
    el.addEventListener('pointercancel', end, true);
    // Rechtsklick: auf einer Zeichnung → Menü der Zeichnung (Einstellungen, Klonen, Sperren, Löschen), sonst Chart-Menü
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.pending) return;
      const { x, y } = rel(e, el);
      const hit = !this.app.state.drawHide ? this._hit(x, y) : null;
      if (hit) { this.sel = hit.item; this._changed(false); this.app.ui.openDrawingMenu(hit.item, e.clientX, e.clientY); return; }
      const p = this.series && y < el.clientHeight - 26 ? this.series.coordinateToPrice(y) : null;
      this.app.ui.openChartMenu(e.clientX, e.clientY, p, { x, y });
    }, true);
    // Doppelklick auf eine Zeichnung → Einstellungen
    el.addEventListener('dblclick', (e) => {
      if (this.tool !== 'cursor' || this.app.state.drawHide) return;
      const { x, y } = rel(e, el);
      const hit = this._hit(x, y);
      if (!hit) return;
      e.preventDefault(); e.stopPropagation();
      this.sel = hit.item; this._changed(false);
      this.app.ui.openDrawingSettings(hit.item);
    }, true);
    window.addEventListener('keydown', (e) => {
      if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && this.sel) { this.remove(this.sel); e.preventDefault(); }
      if (e.key === 'Escape') { if (this.pending) { this.pending = null; this.requestUpdate?.(); } if (this.tool !== 'cursor') this.setTool('cursor'); else if (this.sel) { this.sel = null; this._changed(false); } }
    });
  }

  _create(type, pt) {
    const base = { id: uid(), type, pts: [pt, { ...pt }], color: type === 'long' || type === 'short' ? null : '#2962ff', width: 2 };
    if (type === 'hline' || type === 'hray') base.color = '#7c3aed';
    if (type === 'avwap') { base.color = '#2962ff'; base.width = 2; base.src = 'hlc3'; base.bands = 1; }
    // rep = dauerhaft (ab 1.9.16): klingelt bei jeder neuen Berührung; Vorgabe aus den Alarm-Einstellungen
    if (type === 'alert') { base.color = '#131722'; base.width = 1; base.cond = 'cross'; if (bellCfg().repeat) base.rep = true; this.app.alerts?.askPermission(); }
    if (type === 'ftpo') { base.color = '#131722'; base.width = 1; base.block = '30m'; base.vaPct = 68; base.clip = false; base.mode = 'letters'; }
    if (type === 'channel') { base.off = null; base.mid = true; }
    if (type === 'note') { base.color = '#ffffff'; base.bg = '#2962ff'; base.fs = 13; }
    if (type === 'text') {
      const txt = window.prompt('Text', '');
      if (!txt) { this.setTool('cursor'); return null; }
      base.text = txt; base.color = this.app.theme.dark ? '#e8e6e1' : '#131722';
    }
    // eigener Standard für dieses Werkzeug (Einstellungen → Vorlage → „Als Standard speichern“)
    const def = this.app.state.drawDefaults?.[type];
    if (def) for (const k of STYLE_KEYS[type] || []) if (def[k] !== undefined) base[k] = JSON.parse(JSON.stringify(def[k]));
    if (type === 'long' || type === 'short') {
      const r = Math.abs(pt.p) * 0.006;
      const sgn = type === 'long' ? 1 : -1;
      base.stop = pt.p - sgn * r; base.target = pt.p + sgn * 2 * r;
      base.pts[1] = { t: pt.t + 24 * this._step(), p: pt.p };
    }
    return base;
  }
  _finish(it) {
    if (it.type === 'channel') {
      delete it._st;
      if (!Number.isFinite(it.off) || !it.off) it.off = -(Math.abs(it.pts[1].p - it.pts[0].p) * 0.5 || it.pts[0].p * 0.01);
    }
    if (it.type === 'note' && !it.text) {
      const txt = window.prompt('Notiz', '');
      if (!txt || !txt.trim()) { this.pending = null; this.setTool('cursor'); this.requestUpdate?.(); return; }
      it.text = txt.trim();
    }
    this.pending = null;
    if (!this.items.includes(it)) this.items.push(it);
    this.sel = it;
    this.setTool('cursor');
    this._changed();
    if (it.type === 'ftpo') this.app.ensureNeeds();
  }

  _dragTo(x, y) {
    const d = this.drag, it = d.item;
    const pt = this.pointAt(x, y);
    if (!pt) return;
    if (it.type === 'alert') this.rearm(it);
    const p0 = this.pointAt(d.x0, d.y0);
    if (it.type === 'avwap') { it.pts[0] = { t: d.handle === 0 ? pt.t : this.lToT(Math.round(this.tToL(d.orig[0].t) + this.tToL(pt.t) - this.tToL(p0.t))), p: pt.p }; this._axisViews = this._buildAxis(); this.requestUpdate?.(); return; }
    if (d.handle === 'off') { it.off = pt.p - this._baseAt(it, pt.t); this._axisViews = this._buildAxis(); this.requestUpdate?.(); return; }
    if (d.handle === 'stop') it.stop = pt.p;
    else if (d.handle === 'target') it.target = pt.p;
    else if (d.handle === 'right') it.pts[1] = { t: pt.t, p: it.pts[0].p };
    else if (d.handle != null) it.pts[d.handle] = pt;
    else {
      // ganze Zeichnung verschieben
      const dl = this.tToL(pt.t) - this.tToL(p0.t), dp = pt.p - p0.p;
      it.pts = d.orig.map(q => ({ t: this.lToT(this.tToL(q.t) + dl), p: q.p + dp }));
      if (it.stop != null) { it.stop = d.origExtra.stop + dp; it.target = d.origExtra.target + dp; }
    }
    if ((it.type === 'long' || it.type === 'short') && d.handle === 0) {
      const dp = it.pts[0].p - d.orig[0].p;
      it.stop = d.origExtra.stop + dp; it.target = d.origExtra.target + dp; it.pts[1].p = it.pts[0].p;
    }
    this._axisViews = this._buildAxis();
    this.requestUpdate?.();
  }

  /** Preis der Grundlinie (Kanal) zu einem Zeitpunkt – linear in Kerzen gerechnet. */
  _baseAt(it, t) {
    const a = it.pts[0], b = it.pts[1];
    const l0 = this.tToL(a.t), l1 = this.tToL(b.t), l = this.tToL(t);
    if (l0 == null || l1 == null || l == null || l1 === l0) return a.p;
    return a.p + (b.p - a.p) * (l - l0) / (l1 - l0);
  }
  /**
   * Preis einer Linien-Zeichnung zu einem Zeitpunkt – so, wie sie im Chart liegt (linear in Kerzen, auf der Log-Skala gerade).
   * Für Alarme läuft eine Trendlinie nach rechts weiter. NaN, wo die Linie nicht liegt (Strahl nach links, vor ihrem Anfang).
   * Anchored VWAP: sein aktueller Wert; part = ±1, ±2, ±3 für das Band darüber / darunter (Standardabweichungen).
   */
  lineLevel(it, t = Date.now(), part = 0) {
    if (it.type === 'hline' || it.type === 'hray') return it.pts[0].p;
    if (it.type === 'avwap') {
      const r = this._avwap(it), n = r ? r.v.length : 0;
      if (!n) return NaN;
      const v = r.v[n - 1] + (+part || 0) * r.sd[n - 1];
      return v > 0 ? v : NaN;
    }
    if (it.type !== 'trend' && it.type !== 'ray') return NaN;
    const a = it.pts[0], b = it.pts[1];
    const la = this.tToL(a.t), lb = this.tToL(b.t), l = this.tToL(t);
    if (la == null || lb == null || l == null || la === lb) return NaN;
    if (it.type === 'ray') { if (lb < la || l < la) return NaN; }
    else if (l < Math.min(la, lb) && !it.extL) return NaN;
    const f = (l - la) / (lb - la);
    const v = this.app.state.log && a.p > 0 && b.p > 0 ? Math.exp(Math.log(a.p) + (Math.log(b.p) - Math.log(a.p)) * f) : a.p + (b.p - a.p) * f;
    return v > 0 ? v : NaN;
  }
  /** Kanal: Grundlinie und Parallele in Bildschirm-Koordinaten (CSS-Pixel), verlängert wie eingestellt. */
  _chanLines(it, W) {
    const g = this._geom(it);
    if (g.x1 == null || g.x2 == null || g.y1 == null || g.y2 == null) return null;
    const off = it._st === 1 || Number.isFinite(it.off) ? (it.off || 0) : null;
    const lines = [[g.x1, g.y1, g.x2, g.y2]];
    if (off != null && (it._st === 1 || it.off)) {
      const y1 = this.pToY(it.pts[0].p + off), y2 = this.pToY(it.pts[1].p + off);
      if (y1 != null && y2 != null) lines.push([g.x1, y1, g.x2, y2]);
    }
    if (g.x2 !== g.x1) for (const L of lines) {
      const k = (L[3] - L[1]) / (L[2] - L[0]), x1 = L[0], y1 = L[1];
      if (it.ext) { const xe = L[2] > x1 ? W : 0; L[3] = y1 + k * (xe - x1); L[2] = xe; }
      if (it.extL) { const xs = L[2] > x1 ? 0 : W; L[1] = y1 + k * (xs - x1); L[0] = xs; }
    }
    return lines;
  }

  // ---------------------------------------------------------------- Treffer
  /** Ausgelösten Alarm wieder scharf stellen – mit Zeitpunkt, damit ihn auch die anderen Geräte und der Wächter wieder prüfen. */
  rearm(it) {
    if (!it || it.type !== 'alert' || !it.fired) return false;
    it.fired = null; it.rearm = Date.now();
    return true;
  }
  /** Hängt ein scharfer Alarm an dieser Zeichnung? */
  _alarmOn(it) { const on = (x) => x.type === 'alert' && (!x.fired || x.rep === true) && x.link && x.link.k === 'draw' && x.link.id === it.id; return this.items.some(on) || this.ext.some(on); }
  _geom(it) {
    const a = it.pts[0], b = it.pts[1];
    return { x1: this.tToX(a.t), y1: this.pToY(a.p), x2: this.tToX(b.t), y2: this.pToY(b.p) };
  }
  _hit(x, y) {
    if (!this.series || this.app.focus) return null;
    const W = this.app.ui.chartEl.clientWidth;
    for (let k = this.items.length - 1; k >= 0; k--) {
      const it = this.items[k];
      if (!this.shown(it)) continue;
      const g = this._geom(it);
      if (g.y1 == null) continue;
      const near = (px, py) => px != null && py != null && Math.hypot(x - px, y - py) < 9;
      if (this.sel === it && it.type === 'avwap') {
        const r = this._avwap(it);
        if (r && near(this.tToX(this.app.bars[r.i0].t), this.pToY(r.v[0]))) return { item: it, handle: 0 };
      } else if (this.sel === it && (it.type === 'fvp' || it.type === 'ftpo')) {
        const b = it.type === 'fvp' ? this._fvpBox(it) : this._ftpoBox(it);
        const first = it.pts[0].t <= it.pts[1].t ? 0 : 1;
        if (b && near(b.xa, b.yt)) return { item: it, handle: first };
        if (b && near(b.xb, b.yb)) return { item: it, handle: 1 - first };
      } else if (this.sel === it) {
        if (it.type === 'long' || it.type === 'short') {
          if (near(g.x1, this.pToY(it.stop))) return { item: it, handle: 'stop' };
          if (near(g.x1, this.pToY(it.target))) return { item: it, handle: 'target' };
          if (near(g.x2, g.y1)) return { item: it, handle: 'right' };
          if (near(g.x1, g.y1)) return { item: it, handle: 0 };
        } else {
          if (near(g.x1, g.y1)) return { item: it, handle: 0 };
          if (!ONE_POINT.has(it.type) && near(g.x2, g.y2)) return { item: it, handle: 1 };
          if (it.type === 'channel' && it.off && g.x2 != null && near((g.x1 + g.x2) / 2, this.pToY((it.pts[0].p + it.pts[1].p) / 2 + it.off))) return { item: it, handle: 'off' };
        }
      }
      switch (it.type) {
        case 'avwap': {
          const r = this._avwap(it);
          if (!r) break;
          const l = Math.round(this.chart.timeScale().coordinateToLogical(x));
          const j = l - r.i0;
          if (j < 0 || j >= r.v.length) break;
          const ys = [r.v[j]];
          if (r.bands) for (let m = 1; m <= r.bands; m++) ys.push(r.v[j] + m * r.sd[j], r.v[j] - m * r.sd[j]);
          for (const p of ys) { const py = this.pToY(p); if (py != null && Math.abs(py - y) < 6) return { item: it }; }
          break;
        }
        case 'fvp': case 'ftpo': {
          const b = it.type === 'fvp' ? this._fvpBox(it) : this._ftpoBox(it);
          if (b && x >= b.xa - 4 && x <= b.xb + 4 && y >= b.yt - 4 && y <= b.yb + 4) return { item: it };
          break;
        }
        case 'hline': if (Math.abs(y - g.y1) < 6) return { item: it }; break;
        case 'alert': if (Math.abs(y - g.y1) < 6 && (!it.link || x >= W - 230)) return { item: it }; break;
        case 'hray': if (Math.abs(y - g.y1) < 6 && x >= g.x1 - 6) return { item: it }; break;
        case 'vline': if (g.x1 != null && Math.abs(x - g.x1) < 6) return { item: it }; break;
        case 'trend': case 'ray': {
          if (g.x1 == null || g.x2 == null) break;
          let x1 = g.x1, y1 = g.y1, x2 = g.x2, y2 = g.y2;
          const k2 = x2 !== x1 ? (y2 - y1) / (x2 - x1) : null;
          if (k2 != null && (it.type === 'ray' || it.ext)) { const xe = x2 > x1 ? W : 0; y2 = y1 + k2 * (xe - x1); x2 = xe; }
          if (k2 != null && it.extL) { const xs = g.x2 > g.x1 ? 0 : W; y1 = g.y1 + k2 * (xs - g.x1); x1 = xs; }
          if (segDist(x, y, x1, y1, x2, y2) < 6) return { item: it };
          break;
        }
        case 'channel': {
          const L = this._chanLines(it, W);
          if (!L) break;
          if (L.some(l => segDist(x, y, ...l) < 6)) return { item: it };
          if (L[1]) {
            const yAt = (l) => (l[2] === l[0] ? l[1] : l[1] + (l[3] - l[1]) * (x - l[0]) / (l[2] - l[0]));
            const xa = Math.min(L[0][0], L[0][2]), xb = Math.max(L[0][0], L[0][2]);
            const ya = yAt(L[0]), yb = yAt(L[1]);
            if (x >= xa && x <= xb && y >= Math.min(ya, yb) && y <= Math.max(ya, yb)) return { item: it };
          }
          break;
        }
        case 'arrow': if (g.x1 != null && g.x2 != null && segDist(x, y, g.x1, g.y1, g.x2, g.y2) < 6) return { item: it }; break;
        case 'note': {
          const b = this._boxes.get(it);
          if (b && x >= b.x - 3 && x <= b.x + b.w + 3 && y >= b.y - 3 && y <= b.y + b.h + 3) return { item: it };
          if (g.x1 != null && g.x2 != null && segDist(x, y, g.x1, g.y1, g.x2, g.y2) < 5) return { item: it };
          break;
        }
        case 'text': { const f = (it.fs || 13) / 13; if (g.x1 != null && x >= g.x1 - 4 && x <= g.x1 + 8 * f * (it.text?.length || 1) && Math.abs(y - g.y1) < 12 * f) return { item: it }; break; }
        case 'long': case 'short': {
          const ys = [this.pToY(it.stop), this.pToY(it.target)];
          if (g.x1 != null && x >= Math.min(g.x1, g.x2) && x <= Math.max(g.x1, g.x2) && y >= Math.min(...ys) && y <= Math.max(...ys)) return { item: it };
          break;
        }
        default: { // rect, fib, measure
          if (g.x1 == null || g.x2 == null) break;
          const l = Math.min(g.x1, g.x2) - 4, r = Math.max(g.x1, g.x2) + 4, t = Math.min(g.y1, g.y2) - 4, bt = Math.max(g.y1, g.y2) + 4;
          if (it.type === 'fib') {
            if (x >= l && x <= (it.ext ? W : r)) for (const [lv] of FIB) { const py = this.pToY(this._fibPrice(it, lv)); if (py != null && Math.abs(y - py) < 5) return { item: it }; }
          } else if (x >= l && x <= r && y >= t && y <= bt) return { item: it };
        }
      }
    }
    return null;
  }
  _fibPrice(it, lv) { return it.pts[1].p + lv * (it.pts[0].p - it.pts[1].p); }

  // ---------------------------------------------------------------- Achsen-Labels (horizontale Linien, Auswahl)
  _buildAxis() {
    const out = [];
    const add = (p, bg) => out.push({ coordinate: () => this.pToY(p) ?? -100, text: () => this.app.fmt(p), textColor: () => (lightCol(bg) ? '#131722' : '#fff'), backColor: () => bg, visible: () => true, tickVisible: () => true });
    for (const ln of this.app.trader?.lines() || []) add(this._trDrag?.id === ln.id ? this._trDrag.p : ln.p, ln.color);
    if (this.app.state.drawHide || this.app.focus) return out;
    for (const it of [...this.ext, ...this.items]) {
      if (!this.shown(it)) continue;
      if (it.type === 'avwap') { const r = this._avwap(it); if (r && r.v.length) add(r.v[r.v.length - 1], it.color); continue; }
      if (it.type === 'hline' || it.type === 'hray') { if (it.axis !== false) add(it.pts[0].p, splitColor(it.color).hex); }
      else if (it.type === 'alert') add(it.pts[0].p, it.fired ? '#787b86' : (this.app.theme.dark ? '#5d606b' : '#131722'));
      else if (it === this.sel && it.type === 'ftpo') {
        const p = this._ftpo(it);
        if (p && p.poc != null) { add(p.poc, '#e91e63'); add(p.vah, '#131722'); add(p.val, '#131722'); }
      }
      else if (it === this.sel && it.type === 'fvp') {
        const p = this._fvp(it);
        if (p) { add(p.poc, '#f0961e'); add(p.vah, '#5b7fe0'); add(p.val, '#5b7fe0'); }
      } else if (it === this.sel) {
        if (it.type === 'long' || it.type === 'short') { add(it.pts[0].p, '#2962ff'); add(it.stop, splitColor(it.sc || POS_COLORS.sc).hex); add(it.target, splitColor(it.tc || POS_COLORS.tc).hex); }
        else if (it.type === 'note') add(it.pts[0].p, splitColor(it.bg || '#2962ff').hex);
        else if (it.type !== 'vline' && it.type !== 'text') { add(it.pts[0].p, splitColor(it.color || '#2962ff').hex); add(it.pts[1].p, splitColor(it.color || '#2962ff').hex); }
      }
    }
    return out;
  }

  /** Zeilen der Legende (für Trader-Beschriftungen, damit sie nicht darunter liegen); kurz zwischengespeichert. */
  _legendRows() {
    const now = performance.now();
    if (this._lgc && now - this._lgc.t < 300) return this._lgc.rows;
    const rows = [];
    const ce = this.app.ui.chartEl, le = document.getElementById('legend');
    if (ce && le) {
      const c = ce.getBoundingClientRect();
      for (const r of le.querySelectorAll('.lg-row')) {
        const b = r.getBoundingClientRect();
        if (b.height > 0) rows.push({ top: b.top - c.top, bottom: b.bottom - c.top, right: b.right - c.left });
      }
    }
    this._lgc = { t: now, rows };
    return rows;
  }

  // ---------------------------------------------------------------- Zeichnen
  _draw(target) {
    if (!this.series) return;
    const trLines = this.app.trader?.lines() || [];
    // zuerst die Einzeichnungen der MMT-Ansicht (liegen unter den eigenen), dann die eigenen, zuletzt die gerade gezeichnete
    const own = this.ext.length ? [...this.ext, ...this.items] : this.items;
    const list = this.app.state.drawHide || this.app.focus ? [] : (this.pending ? [...own.filter(x => this.shown(x)), this.pending] : own.filter(x => this.shown(x)));
    if (!list.length && !trLines.length) return;
    const th = this.app.theme;
    target.useBitmapCoordinateSpace(({ context: ctx, bitmapSize, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
      const W = bitmapSize.width, H = bitmapSize.height;
      const X = (x) => x * hr, Y = (y) => y * vr;
      const font = (px, w = 500) => `${w} ${Math.round(px * vr)}px -apple-system, "Segoe UI", Roboto, sans-serif`;
      // TQI Trader: Entry / Stop / Ziel (ziehbar), Position, Orders – Beschriftung links wie im ATAS-Chart-Trader,
      // aber nicht unter der Legende (dann rechts daneben)
      const lgRows = trLines.length ? this._legendRows() : [];
      for (const ln of trLines) {
        const pp = this._trDrag?.id === ln.id ? this._trDrag.p : ln.p;
        const y0 = this.pToY(pp);
        if (y0 == null) continue;
        const yy = Math.round(Y(y0)) + 0.5;
        ctx.strokeStyle = ln.color; ctx.lineWidth = Math.max(1, ln.width * hr);
        ctx.setLineDash(ln.dash === 'dashed' ? [6 * hr, 4 * hr] : ln.dash === 'dotted' ? [2 * hr, 3 * hr] : ln.dash === 'sparse' ? [2 * hr, 6 * hr] : []);
        ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(W, yy); ctx.stroke(); ctx.setLineDash([]);
        ctx.font = font(10.5, 600);
        const tw = ctx.measureText(ln.label).width + 14 * hr;
        let lx = 8;
        for (const r of lgRows) if (y0 >= r.top - 10 && y0 <= r.bottom + 10) lx = Math.max(lx, r.right + 10);
        const bx = lx * hr, by = yy - 9 * vr;
        ctx.fillStyle = ln.color; roundRect(ctx, bx, by, tw + (ln.drag ? 10 * hr : 0), 18 * vr, 3 * hr); ctx.fill();
        ctx.fillStyle = lightCol(ln.color) ? '#131722' : '#ffffff';
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        if (ln.drag) { ctx.fillText('⇕', bx + 4 * hr, yy); ctx.fillText(ln.label, bx + 16 * hr, yy); } else ctx.fillText(ln.label, bx + 7 * hr, yy);
      }
      for (const it of list) {
        const g = this._geom(it);
        if (g.y1 == null && it.type !== 'vline') continue;
        const sel = it === this.sel || it === this.pending;
        const col = cssColor(it.color || '#2962ff');
        ctx.lineWidth = Math.max(1, (it.width || 1) * hr * (sel ? 1 : 0.85));
        ctx.strokeStyle = col; ctx.fillStyle = col;
        ctx.setLineDash(LINE_TYPES.has(it.type) ? dashOf(it.dash, hr) : []);
        const handles = [];
        switch (it.type) {
          case 'trend': case 'ray': {
            if (g.x1 == null || g.x2 == null) break;
            let x1 = g.x1, y1 = g.y1, x2 = g.x2, y2 = g.y2;
            const k = x2 !== x1 ? (y2 - y1) / (x2 - x1) : null;
            // Strahl bzw. „nach rechts/links verlängern“
            if (k != null && (it.type === 'ray' || it.ext)) { const xe = x2 > x1 ? W / hr : 0; y2 = y1 + k * (xe - x1); x2 = xe; }
            if (k != null && it.extL) { const xs = g.x2 > g.x1 ? 0 : W / hr; y1 = g.y1 + k * (xs - g.x1); x1 = xs; }
            ctx.beginPath(); ctx.moveTo(X(x1), Y(y1)); ctx.lineTo(X(x2), Y(y2)); ctx.stroke();
            // hängt ein Alarm an der Trendlinie, läuft sie für ihn nach rechts weiter: dünn gestrichelt bis zum jetzigen Stand
            if (k != null && it.type === 'trend' && !it.ext && this._alarmOn(it)) {
              const xr = Math.max(g.x1, g.x2), yr = g.x2 >= g.x1 ? g.y2 : g.y1, xn = this.tToX(Date.now());
              if (xn != null && xn > xr + 2) {
                ctx.save(); ctx.globalAlpha = 0.55; ctx.lineWidth = Math.max(1, hr); ctx.setLineDash([4 * hr, 4 * hr]);
                ctx.beginPath(); ctx.moveTo(X(xr), Y(yr)); ctx.lineTo(X(xn), Y(yr + k * (xn - xr))); ctx.stroke(); ctx.restore();
              }
            }
            handles.push([g.x1, g.y1], [g.x2, g.y2]);
            break;
          }
          case 'hline': {
            const y = Math.round(Y(g.y1)) + 0.5;
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
            if (g.x1 != null) handles.push([g.x1, g.y1]);
            break;
          }
          case 'hray': {
            if (g.x1 == null) break;
            const y = Math.round(Y(g.y1)) + 0.5;
            ctx.beginPath(); ctx.moveTo(X(g.x1), y); ctx.lineTo(W, y); ctx.stroke();
            handles.push([g.x1, g.y1]);
            break;
          }
          case 'vline': {
            if (g.x1 == null) break;
            const x = Math.round(X(g.x1)) + 0.5;
            ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
            handles.push([g.x1, g.y1 ?? 20]);
            break;
          }
          case 'rect': {
            if (g.x1 == null || g.x2 == null) break;
            // innen: Hintergrund (eigene Farbe mit Deckkraft), außen: Rand (Linienfarbe, -breite, -art)
            if (it.bgOn !== false) {
              ctx.fillStyle = it.bg ? cssColor(it.bg) : rgba(it.color || '#2962ff', it.fillA ?? 0.14);
              ctx.fillRect(X(Math.min(g.x1, g.x2)), Y(Math.min(g.y1, g.y2)), X(Math.abs(g.x2 - g.x1)), Y(Math.abs(g.y2 - g.y1)));
            }
            ctx.strokeRect(X(Math.min(g.x1, g.x2)), Y(Math.min(g.y1, g.y2)), X(Math.abs(g.x2 - g.x1)), Y(Math.abs(g.y2 - g.y1)));
            handles.push([g.x1, g.y1], [g.x2, g.y2]);
            break;
          }
          case 'fib': {
            if (g.x1 == null || g.x2 == null) break;
            const l = Math.min(g.x1, g.x2), r = it.ext ? W / hr : Math.max(g.x1, g.x2);
            ctx.font = font(10.5);
            ctx.textBaseline = 'bottom'; ctx.textAlign = 'left';
            let prevY = null;
            for (const [lv, c] of FIB) {
              const p = this._fibPrice(it, lv), y = this.pToY(p);
              if (y == null) continue;
              if (prevY != null) { ctx.fillStyle = rgba(c, 0.07); ctx.fillRect(X(l), Y(Math.min(prevY, y)), X(r - l), Y(Math.abs(y - prevY))); }
              prevY = y;
              ctx.strokeStyle = c; ctx.lineWidth = Math.max(1, hr);
              ctx.beginPath(); ctx.moveTo(X(l), Math.round(Y(y)) + 0.5); ctx.lineTo(X(r), Math.round(Y(y)) + 0.5); ctx.stroke();
              ctx.fillStyle = c;
              ctx.fillText(`${lv} (${this.app.fmt(p)})`, X(l) + 4 * hr, Y(y) - 2 * vr);
            }
            ctx.strokeStyle = rgba('#787b86', 0.6); ctx.setLineDash([4 * hr, 4 * hr]);
            ctx.beginPath(); ctx.moveTo(X(g.x1), Y(g.y1)); ctx.lineTo(X(g.x2), Y(g.y2)); ctx.stroke(); ctx.setLineDash([]);
            handles.push([g.x1, g.y1], [g.x2, g.y2]);
            break;
          }
          case 'measure': case 'prange': case 'drange': {
            if (g.x1 == null || g.x2 == null) break;
            const a = it.pts[0], b = it.pts[1];
            const up = b.p >= a.p;
            const showP = it.type !== 'drange', showD = it.type !== 'prange';
            const c = !showP ? '#2962ff' : up ? '#2962ff' : '#ef5350';
            ctx.fillStyle = rgba(c, 0.16);
            ctx.fillRect(X(Math.min(g.x1, g.x2)), Y(Math.min(g.y1, g.y2)), X(Math.abs(g.x2 - g.x1)), Y(Math.abs(g.y2 - g.y1)));
            ctx.strokeStyle = c; ctx.lineWidth = Math.max(1, hr);
            const mx = X((g.x1 + g.x2) / 2), my = Y((g.y1 + g.y2) / 2);
            if (showP) arrow(ctx, mx, Y(g.y1), mx, Y(g.y2), 6 * hr);
            if (showD) arrow(ctx, X(g.x1), my, X(g.x2), my, 6 * hr);
            if (it.type !== 'measure') { // Begrenzung wie TradingView: zwei Linien
              ctx.beginPath();
              if (showP) { ctx.moveTo(X(Math.min(g.x1, g.x2)), Math.round(Y(g.y1)) + 0.5); ctx.lineTo(X(Math.max(g.x1, g.x2)), Math.round(Y(g.y1)) + 0.5); ctx.moveTo(X(Math.min(g.x1, g.x2)), Math.round(Y(g.y2)) + 0.5); ctx.lineTo(X(Math.max(g.x1, g.x2)), Math.round(Y(g.y2)) + 0.5); }
              else { ctx.moveTo(Math.round(X(g.x1)) + 0.5, Y(Math.min(g.y1, g.y2))); ctx.lineTo(Math.round(X(g.x1)) + 0.5, Y(Math.max(g.y1, g.y2))); ctx.moveTo(Math.round(X(g.x2)) + 0.5, Y(Math.min(g.y1, g.y2))); ctx.lineTo(Math.round(X(g.x2)) + 0.5, Y(Math.max(g.y1, g.y2))); }
              ctx.stroke();
            }
            const dp = b.p - a.p, pct = dp / a.p * 100;
            const nb = Math.round(this.tToL(b.t) - this.tToL(a.t));
            const ms = Math.abs(b.t - a.t);
            const dur = ms >= 864e5 ? `${Math.floor(ms / 864e5)}T ${Math.round((ms % 864e5) / 36e5)}h` : `${Math.floor(ms / 36e5)}h ${Math.round((ms % 36e5) / 6e4)}m`;
            const lines = [];
            if (showP) lines.push(`${dp >= 0 ? '+' : '−'}${this.app.fmt(Math.abs(dp))} (${fmtPct(pct)})`);
            if (showD) lines.push(`${nb} Kerzen, ${dur}`);
            if (it.type === 'drange') { const v = this._rangeVol(a.t, b.t); if (v > 0) lines.push(`Vol ${fmtCompact(v)}`); }
            ctx.font = font(11.5, 600);
            const w = Math.max(...lines.map(l => ctx.measureText(l).width)) + 16 * hr, bh = (8 + 15 * lines.length) * vr;
            const bx = mx - w / 2, by = up ? Y(Math.min(g.y1, g.y2)) - bh - 6 * vr : Y(Math.max(g.y1, g.y2)) + 6 * vr;
            ctx.fillStyle = c; roundRect(ctx, bx, by, w, bh, 4 * hr); ctx.fill();
            ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            lines.forEach((l, k) => { ctx.font = font(k ? 11 : 11.5, k ? 500 : 600); ctx.fillText(l, mx, by + (11.5 + 15 * k) * vr); });
            if (it.type !== 'measure') handles.push([g.x1, g.y1], [g.x2, g.y2]);
            break;
          }
          case 'channel': {
            const L = this._chanLines(it, W / hr);
            if (!L) break;
            const [b0, b1] = L;
            if (b1 && it.bgOn !== false) {
              ctx.fillStyle = it.bg ? cssColor(it.bg) : rgba(it.color || '#2962ff', 0.12);
              ctx.beginPath(); ctx.moveTo(X(b0[0]), Y(b0[1])); ctx.lineTo(X(b0[2]), Y(b0[3])); ctx.lineTo(X(b1[2]), Y(b1[3])); ctx.lineTo(X(b1[0]), Y(b1[1])); ctx.closePath(); ctx.fill();
            }
            for (const l of L) { ctx.beginPath(); ctx.moveTo(X(l[0]), Y(l[1])); ctx.lineTo(X(l[2]), Y(l[3])); ctx.stroke(); }
            if (b1 && it.mid !== false) {
              ctx.save(); ctx.setLineDash([4 * hr, 4 * hr]); ctx.lineWidth = Math.max(1, hr); ctx.globalAlpha = 0.8;
              ctx.beginPath(); ctx.moveTo(X((b0[0] + b1[0]) / 2), Y((b0[1] + b1[1]) / 2)); ctx.lineTo(X((b0[2] + b1[2]) / 2), Y((b0[3] + b1[3]) / 2)); ctx.stroke(); ctx.restore();
            }
            handles.push([g.x1, g.y1], [g.x2, g.y2]);
            if (b1 && it.off) handles.push([(g.x1 + g.x2) / 2, this.pToY((it.pts[0].p + it.pts[1].p) / 2 + it.off)]);
            break;
          }
          case 'arrow': {
            if (g.x1 == null || g.x2 == null) break;
            const x1 = X(g.x1), y1 = Y(g.y1), x2 = X(g.x2), y2 = Y(g.y2);
            const ang = Math.atan2(y2 - y1, x2 - x1), hs = (9 + 2.5 * (it.width || 1)) * hr;
            const bx2 = x2 - Math.cos(ang) * hs * 0.6, by2 = y2 - Math.sin(ang) * hs * 0.6;
            ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(bx2, by2); ctx.stroke();
            ctx.setLineDash([]);
            ctx.beginPath(); ctx.moveTo(x2, y2);
            ctx.lineTo(x2 - hs * Math.cos(ang - 0.42), y2 - hs * Math.sin(ang - 0.42));
            ctx.lineTo(x2 - hs * Math.cos(ang + 0.42), y2 - hs * Math.sin(ang + 0.42));
            ctx.closePath(); ctx.fill();
            handles.push([g.x1, g.y1], [g.x2, g.y2]);
            break;
          }
          case 'note': {
            if (g.x1 == null || g.x2 == null) break;
            const fs = it.fs || 13, bg = cssColor(it.bg || '#2962ff');
            ctx.font = font(fs, 500);
            const lines = wrapText(ctx, it.text || (it === this.pending ? 'Notiz' : ''), 240 * hr);
            const lh = fs * 1.35 * vr, padX = 9 * hr, padY = 6 * vr;
            const tw = Math.max(1, ...lines.map(l => ctx.measureText(l).width));
            const bw = tw + 2 * padX, bh = lines.length * lh + 2 * padY;
            const cx = X(g.x2), cy = Y(g.y2), bx = cx - bw / 2, by = cy - bh / 2;
            this._boxes.set(it, { x: bx / hr, y: by / vr, w: bw / hr, h: bh / vr });
            // Spitze zur Ankerstelle (wie eine Sprechblase)
            const ax = X(g.x1), ay = Y(g.y1), dx = ax - cx, dy = ay - cy, dl = Math.hypot(dx, dy) || 1;
            const nx = -dy / dl * 8 * hr, ny = dx / dl * 8 * vr;
            ctx.fillStyle = bg;
            if (dl > 4) { ctx.beginPath(); ctx.moveTo(cx + nx, cy + ny); ctx.lineTo(ax, ay); ctx.lineTo(cx - nx, cy - ny); ctx.closePath(); ctx.fill(); }
            roundRect(ctx, bx, by, bw, bh, 5 * hr); ctx.fill();
            if (it.bdOn) { ctx.strokeStyle = cssColor(it.bd || '#787b86'); ctx.lineWidth = Math.max(1, hr); ctx.stroke(); }
            ctx.fillStyle = cssColor(it.color || '#ffffff'); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
            lines.forEach((l, k) => ctx.fillText(l, bx + padX, by + padY + lh * (k + 0.5)));
            ctx.beginPath(); ctx.arc(ax, ay, 2.5 * hr, 0, Math.PI * 2); ctx.fill();
            handles.push([g.x1, g.y1], [g.x2, g.y2]);
            break;
          }
          case 'avwap': {
            const r = this._avwap(it);
            if (!r) break;
            const ts = this.chart.timeScale();
            const xs = new Array(r.v.length);
            for (let j = 0; j < r.v.length; j++) { const xx = ts.logicalToCoordinate(r.i0 + j); xs[j] = xx == null ? null : X(xx); }
            const path = (vals, k) => {
              ctx.beginPath(); let pen = false;
              for (let j = 0; j < vals.length; j++) {
                const v = k ? vals[j] : vals[j];
                const py = this.pToY(v);
                if (xs[j] == null || py == null || !Number.isFinite(v)) { pen = false; continue; }
                if (!pen) { ctx.moveTo(xs[j], Y(py)); pen = true; } else ctx.lineTo(xs[j], Y(py));
              }
              ctx.stroke();
            };
            // Bänder (Fläche ±1σ, Linien ±1/2/3σ)
            if (r.bands) {
              const up1 = r.v.map((v, j) => v + r.sd[j]), dn1 = r.v.map((v, j) => v - r.sd[j]);
              ctx.fillStyle = rgba(col, 0.07);
              ctx.beginPath(); let started = false;
              for (let j = 0; j < up1.length; j++) { const py = this.pToY(up1[j]); if (xs[j] == null || py == null) continue; if (!started) { ctx.moveTo(xs[j], Y(py)); started = true; } else ctx.lineTo(xs[j], Y(py)); }
              for (let j = dn1.length - 1; j >= 0; j--) { const py = this.pToY(dn1[j]); if (xs[j] == null || py == null) continue; ctx.lineTo(xs[j], Y(py)); }
              ctx.closePath(); if (started) ctx.fill();
              ctx.strokeStyle = rgba(col, 0.6); ctx.lineWidth = Math.max(1, hr);
              for (let m = 1; m <= r.bands; m++) { path(r.v.map((v, j) => v + m * r.sd[j]), 1); path(r.v.map((v, j) => v - m * r.sd[j]), 1); }
            }
            ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, (it.width || 2) * hr);
            path(r.v, 0);
            // Anker und Name
            const ax = xs[0], ay = this.pToY(r.v[0]);
            if (ax != null && ay != null) { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(ax, Y(ay), 3.5 * hr, 0, Math.PI * 2); ctx.fill(); }
            const lj = r.v.length - 1, ly = this.pToY(r.v[lj]);
            if (xs[lj] != null && ly != null) {
              ctx.font = font(10.5, 600); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = col;
              ctx.fillText('AVWAP', xs[lj] + 8 * hr, Y(ly));
            }
            if (ax != null && ay != null) handles.push([ax / hr, ay]);
            break;
          }
          case 'fvp': {
            const b = this._fvpBox(it);
            if (!b) break;
            const p = b.p;
            ctx.fillStyle = rgba(col, sel ? 0.08 : 0.04);
            ctx.fillRect(X(b.xa), Y(b.yt), X(b.xb - b.xa), Y(b.yb - b.yt));
            if (sel) { ctx.strokeStyle = rgba(col, 0.6); ctx.lineWidth = Math.max(1, hr); ctx.strokeRect(X(b.xa), Y(b.yt), X(b.xb - b.xa), Y(b.yb - b.yt)); }
            const mode = it.mode || 'volume';
            drawProfile(ctx, p, {
              xa: X(b.xa), xb: X(b.xb), width: X(b.xb - b.xa) * (it.wf || 0.4), place: 'left', mode, va: true,
              color: rgba('#8c94a6', 0.5), vaColor: rgba('#6a8ee8', 0.5), pocColor: rgba('#f0961e', 0.9),
              buyColor: rgba('#26a69a', 0.55), sellColor: rgba('#ef5350', 0.55), pocLine: true, vaLines: true, lineColor: rgba('#5b7fe0', 0.85),
            }, { yOf: (pr) => { const yy = this.pToY(pr); return yy == null ? null : Y(yy); }, H, vr, hr });
            ctx.font = font(10.5, 600); ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
            const lab = (txt, price, c) => { const yy = this.pToY(price); if (yy == null) return; ctx.fillStyle = c; ctx.fillText(txt, X(b.xb) - 4 * hr, Y(yy) - 7 * vr); };
            lab(`POC ${this.app.fmt(p.poc)}`, p.poc, '#e08a14');
            lab(`VAH ${this.app.fmt(p.vah)}`, p.vah, '#5b7fe0');
            lab(`VAL ${this.app.fmt(p.val)}`, p.val, '#5b7fe0');
            ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.font = font(10.5, 500);
            ctx.fillStyle = th.dark ? '#b2b5be' : '#50535e';
            const dl = Number.isFinite(p.delta) ? ` · Δ ${p.delta >= 0 ? '+' : '−'}${fmtCompact(Math.abs(p.delta))}` : '';
            ctx.fillText(`Vol ${fmtCompact(p.total)}${dl}`, X(b.xa) + 2 * hr, Y(b.yb) + 4 * vr);
            handles.push([b.xa, b.yt], [b.xb, b.yb]);
            break;
          }
          case 'alert': {
            const y = Math.round(Y(g.y1)) + 0.5;
            const c = it.fired ? '#787b86' : (th.dark ? '#d1d4dc' : '#131722');
            const cond = (ALERT_CONDS.find(q => q[0] === (it.cond || 'cross')) || ALERT_CONDS[0])[1];
            // Alarm an einer Linie: Name der Linie dazu, und nur ein kurzes Stück rechts statt quer über den Chart
            const what = it.link ? ' · ' + (it.link.k === 'ind' ? it.link.label : (it.note || 'Linie')) : '';
            const txt = it.fired ? `Alarm ausgelöst · ${this.app.fmt(it.pts[0].p)}${what}${it.rep ? ' · wird wieder scharf' : ''}` : `Alarm${it.rep ? ' (dauerhaft)' : ''}: ${cond} ${this.app.fmt(it.pts[0].p)}${what}`;
            ctx.font = font(10.5, 600); ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
            const tw = ctx.measureText(txt).width;
            const bx = W - tw - 30 * hr;
            ctx.strokeStyle = c; ctx.lineWidth = Math.max(1, hr);
            ctx.setLineDash([6 * hr, 4 * hr]);
            ctx.beginPath(); ctx.moveTo(it.link ? Math.max(0, bx - 34 * hr) : 0, y); ctx.lineTo(W, y); ctx.stroke();
            ctx.setLineDash([]);
            bell(ctx, bx - 12 * hr, y - 13 * vr, 9 * hr, c);
            ctx.fillStyle = c; ctx.fillText(txt, W - 26 * hr, y - 3 * vr);
            if (g.x1 != null) handles.push([g.x1, g.y1]);
            break;
          }
          case 'ftpo': {
            const b = this._ftpoBox(it);
            if (!b) break;
            const p = b.p;
            const ink = th.dark ? '#d1d4dc' : '#131722';
            ctx.fillStyle = rgba(ink, sel ? 0.05 : 0.025);
            ctx.fillRect(X(b.xa), Y(b.yt), X(b.xb - b.xa), Y(b.yb - b.yt));
            if (sel) { ctx.strokeStyle = rgba(ink, 0.5); ctx.lineWidth = Math.max(1, hr); ctx.setLineDash([4 * hr, 3 * hr]); ctx.strokeRect(X(b.xa), Y(b.yt), X(b.xb - b.xa), Y(b.yb - b.yt)); ctx.setLineDash([]); }
            const boxW = X(b.xb - b.xa);
            const cw = Math.max(1.5 * hr, Math.min(12 * hr, boxW * 0.85 / Math.max(1, p.maxCount)));
            const yRow = (k) => { const yy = this.pToY((p.r0 + k) * p.rs); return yy == null ? null : Y(yy); };
            const rowH = Math.abs((yRow(0) ?? 0) - (yRow(1) ?? 0));
            const letters = it.mode !== 'blocks' && rowH >= 8 * vr && cw >= 6 * hr;
            const xa = X(b.xa);
            if (letters) { ctx.font = `600 ${Math.round(Math.max(7 * vr, Math.min(rowH * 0.9, cw * 1.1, 13 * vr)))}px -apple-system, "Segoe UI", Roboto, monospace`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; }
            for (let r = 0; r < p.rows.length; r++) {
              const list = p.rows[r];
              if (!list.length) continue;
              const yt = yRow(r + 1), yb = yRow(r);
              if (yt == null || yb == null || yb < -10 || yt > H + 10) continue;
              const isPoc = r === p.pocRow, inVa = r >= p.vaLo && r <= p.vaHi;
              if (letters) {
                ctx.fillStyle = isPoc ? '#e91e63' : rgba(ink, inVa ? 0.95 : 0.6);
                for (let j = 0; j < list.length; j++) ctx.fillText(letterOf(list[j]), xa + (j + 0.5) * cw, (yt + yb) / 2);
              } else {
                const h = Math.max(1, yb - yt - (yb - yt > 3 * vr ? 1 : 0));
                ctx.fillStyle = isPoc ? 'rgba(233,30,99,0.8)' : rgba(ink, inVa ? 0.5 : 0.25);
                ctx.fillRect(xa, yt, list.length * cw, h);
              }
            }
            const ln = (price, c, txt) => {
              const yy = this.pToY(price); if (yy == null) return;
              const y = Math.round(Y(yy)) + 0.5;
              ctx.strokeStyle = c; ctx.lineWidth = Math.max(1, hr);
              ctx.beginPath(); ctx.moveTo(xa, y); ctx.lineTo(X(b.xb), y); ctx.stroke();
              ctx.font = font(10.5, 600); ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'; ctx.fillStyle = c;
              ctx.fillText(`${txt} ${this.app.fmt(price)}`, X(b.xb) - 4 * hr, y - 2 * vr);
            };
            if (p.vah != null) { ln(p.vah, ink, 'VAH'); ln(p.val, ink, 'VAL'); }
            if (p.poc != null) ln(p.poc, '#e91e63', 'POC');
            ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.font = font(10.5, 500);
            ctx.fillStyle = th.dark ? '#b2b5be' : '#50535e';
            ctx.fillText(`TPO · ${p.n} Perioden à ${it.block || '30m'}${it.clip ? ' · Preisbereich' : ''}`, xa + 2 * hr, Y(b.yb) + 4 * vr);
            handles.push([b.xa, b.yt], [b.xb, b.yb]);
            break;
          }
          case 'text': {
            if (g.x1 == null) break;
            const fs = it.fs || 13;
            ctx.font = font(fs, 600); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
            if (it.bgOn || it.bdOn) {
              const tw = ctx.measureText(it.text || '').width, pad = 5 * hr, bh = fs * 1.6 * vr;
              roundRect(ctx, X(g.x1) - pad, Y(g.y1) - bh / 2, tw + 2 * pad, bh, 3 * hr);
              if (it.bgOn) { ctx.fillStyle = cssColor(it.bg || '#f0f3fa'); ctx.fill(); }
              if (it.bdOn) { ctx.strokeStyle = cssColor(it.bd || '#787b86'); ctx.lineWidth = Math.max(1, hr); ctx.stroke(); }
            }
            ctx.fillStyle = col; ctx.fillText(it.text || '', X(g.x1), Y(g.y1));
            if (sel) { const w = ctx.measureText(it.text || '').width; ctx.strokeStyle = rgba('#2962ff', 0.8); ctx.strokeRect(X(g.x1) - 3 * hr, Y(g.y1) - (fs * 0.75) * vr, w + 6 * hr, fs * 1.5 * vr); }
            break;
          }
          case 'long': case 'short': {
            if (g.x1 == null || g.x2 == null) break;
            const ye = Y(g.y1), ys = Y(this.pToY(it.stop)), yt = Y(this.pToY(it.target));
            const l = X(Math.min(g.x1, g.x2)), w = X(Math.abs(g.x2 - g.x1));
            // Flächen in den eingestellten Farben (Einstellungen → Farben); Schilder in derselben Farbe, deckend
            const tc = it.tc || POS_COLORS.tc, sc = it.sc || POS_COLORS.sc;
            ctx.fillStyle = rgba(tc); ctx.fillRect(l, Math.min(ye, yt), w, Math.abs(yt - ye));
            ctx.fillStyle = rgba(sc); ctx.fillRect(l, Math.min(ye, ys), w, Math.abs(ys - ye));
            ctx.strokeStyle = th.dark ? '#d1d4dc' : '#131722'; ctx.lineWidth = Math.max(1, hr);
            ctx.beginPath(); ctx.moveTo(l, Math.round(ye) + 0.5); ctx.lineTo(l + w, Math.round(ye) + 0.5); ctx.stroke();
            const e = it.pts[0].p, risk = Math.abs(e - it.stop), rew = Math.abs(it.target - e);
            const rr = risk > 0 ? rew / risk : 0;
            ctx.font = font(11, 600); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            const cx = l + w / 2;
            const tag = (txt, y, bg) => { const tw = ctx.measureText(txt).width + 12 * hr; ctx.fillStyle = bg; roundRect(ctx, cx - tw / 2, y - 9 * vr, tw, 18 * vr, 3 * hr); ctx.fill(); ctx.fillStyle = isLight(bg) ? '#131722' : '#fff'; ctx.fillText(txt, cx, y); };
            const dir = it.type === 'long' ? 1 : -1;
            tag(`Ziel ${this.app.fmt(it.target)} (${fmtPct(dir * (it.target - e) / e * 100)})`, yt + (yt < ye ? -12 : 12) * vr, tc === POS_COLORS.tc ? '#089981' : splitColor(tc).hex);
            tag(`Stop ${this.app.fmt(it.stop)} (${fmtPct(dir * (it.stop - e) / e * 100)})`, ys + (ys < ye ? -12 : 12) * vr, sc === POS_COLORS.sc ? '#f23645' : splitColor(sc).hex);
            tag(`${it.type === 'long' ? 'Long' : 'Short'} · R:R ${nf(2).format(rr)}`, ye + (yt < ye ? 12 : -12) * vr, '#2962ff');
            handles.push([g.x1, g.y1], [g.x1, this.pToY(it.stop)], [g.x1, this.pToY(it.target)], [g.x2, g.y1]);
            break;
          }
        }
        if (it.label && LINE_TYPES.has(it.type)) {
          // Beschriftung: waagerechte Linien rechts über der Linie, Trendlinie am Ende, senkrechte oben, Rechteck innen oben links
          ctx.setLineDash([]);
          ctx.font = font(11.5, 600); ctx.fillStyle = col; ctx.textBaseline = 'bottom';
          const tw = ctx.measureText(it.label).width;
          if ((it.type === 'hline' || it.type === 'hray') && g.y1 != null) { ctx.textAlign = 'right'; ctx.fillText(it.label, W - 8 * hr, Y(g.y1) - 3 * vr); }
          else if ((it.type === 'trend' || it.type === 'ray' || it.type === 'arrow' || it.type === 'channel') && g.x2 != null) { ctx.textAlign = g.x2 >= g.x1 ? 'right' : 'left'; ctx.fillText(it.label, X(g.x2), Y(g.y2) - 5 * vr); }
          else if (it.type === 'vline' && g.x1 != null) { ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText(it.label, X(g.x1) + 5 * hr, 8 * vr); }
          else if (it.type === 'rect' && g.x1 != null && g.x2 != null) { ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText(it.label, X(Math.min(g.x1, g.x2)) + 5 * hr, Y(Math.min(g.y1, g.y2)) + 4 * vr); }
          void tw;
        }
        if (sel) {
          ctx.setLineDash([]);
          for (const [hx, hy] of handles) {
            if (hx == null || hy == null) continue;
            ctx.beginPath(); ctx.arc(X(hx), Y(hy), 5 * hr, 0, Math.PI * 2);
            ctx.fillStyle = th.dark ? '#141413' : '#ffffff'; ctx.fill();
            ctx.strokeStyle = '#2962ff'; ctx.lineWidth = 1.5 * hr; ctx.stroke();
          }
        }
      }
    });
  }
}

// ---------------------------------------------------------------- Anchored VWAP
/** VWAP ab der Anker-Kerze (Quelle hlc3/ohlc4/close) mit Standardabweichung je Kerze (wie TradingView „Anchored VWAP“). */
Drawings.prototype._avwap = function (it) {
  const bars = this.app.bars;
  if (!bars.length) return null;
  let i0 = Math.max(0, floorIndex(bars, it.pts[0].t));
  if (bars[i0] && bars[i0].t < it.pts[0].t && i0 + 1 < bars.length) i0++;
  const last = bars[bars.length - 1];
  const key = `${it.pts[0].t}|${bars.length}|${bars[0].t}|${last.c}|${last.v}|${it.src}`;
  if (it._av && it._av.key === key) return { ...it._av.r, bands: it.bands || 0 };
  const src = it.src || 'hlc3';
  const n = bars.length - i0;
  if (n <= 0) return null;
  const v = new Float64Array(n), sd = new Float64Array(n);
  let sv = 0, spv = 0, sp2v = 0;
  for (let j = 0; j < n; j++) {
    const b = bars[i0 + j];
    const p = src === 'close' ? b.c : src === 'ohlc4' ? (b.o + b.h + b.l + b.c) / 4 : (b.h + b.l + b.c) / 3;
    const w = b.v > 0 ? b.v : 1e-9;
    sv += w; spv += p * w; sp2v += p * p * w;
    const m = spv / sv;
    v[j] = m; sd[j] = Math.sqrt(Math.max(0, sp2v / sv - m * m));
  }
  const r = { i0, v, sd };
  Object.defineProperty(it, '_av', { value: { key, r }, writable: true, configurable: true, enumerable: false });
  return { ...r, bands: it.bands || 0 };
};

// ---------------------------------------------------------------- Fixed Range Volume Profile
Drawings.prototype._fvpSource = function (t0, t1) {
  // feinste geladene Zeiteinheit, die den Bereich abdeckt (z. B. 1m vom Volume Profile), sonst Chart-Kerzen
  const app = this.app, chartMs = this._step();
  let best = null;
  for (const st of app.hub.storesFor(app.state.market, app.state.base)) {
    const ms = tfMs(st.tf);
    if (!st.bars.length || ms >= chartMs || st.bars[0].t > t0 || (t1 - t0) / ms > 50000) continue;
    if (!best || ms < tfMs(best.tf)) best = st;
  }
  return best ? best.bars : app.bars;
};
Drawings.prototype._fvp = function (it) {
  const bars = this.app.bars;
  if (!bars.length) return null;
  const step = this._step();
  const t0 = Math.min(it.pts[0].t, it.pts[1].t), t1 = Math.max(it.pts[0].t, it.pts[1].t) + step;
  const src = this._fvpSource(t0, t1);
  const last = src[src.length - 1];
  let lo = Infinity, hi = -Infinity;
  const i0 = floorIndex(bars, t0), i1 = Math.min(bars.length - 1, floorIndex(bars, t1 - 1));
  for (let i = Math.max(0, i0); i <= i1; i++) { if (bars[i].l < lo) lo = bars[i].l; if (bars[i].h > hi) hi = bars[i].h; }
  if (!Number.isFinite(lo)) return null;
  const rs = it.rows > 0 ? it.rows : autoRows(lo, hi, it.rowsN || 70);
  const key = `${t0}|${t1}|${rs}|${src.length}|${last?.t}|${last?.c}|${last?.v}`;
  if (!it._c || it._c.key !== key) Object.defineProperty(it, '_c', { value: { key, p: rangeProfile(src, t0, t1, rs, { vaPct: it.vaPct || 70 }) }, writable: true, configurable: true, enumerable: false });
  return it._c.p;
};
Drawings.prototype._fvpBox = function (it) {
  const p = this._fvp(it);
  if (!p) return null;
  const ts = this.chart.timeScale();
  const half = (ts.options().barSpacing || 6) / 2;
  const t0 = Math.min(it.pts[0].t, it.pts[1].t), t1 = Math.max(it.pts[0].t, it.pts[1].t);
  const xa = this.tToX(t0), xb = this.tToX(t1), yt = this.pToY(p.hi), yb = this.pToY(p.lo);
  if (xa == null || xb == null || yt == null || yb == null) return null;
  return { p, xa: xa - half, xb: xb + half, yt, yb };
};

// ---------------------------------------------------------------- Fixed Range TPO
/** TPO-Profil über einen frei gewählten Zeitraum (optional nur im gezogenen Preisbereich). */
Drawings.prototype._ftpo = function (it) {
  const app = this.app, bars = app.bars;
  if (!bars.length) return null;
  const step = this._step();
  const t0 = Math.min(it.pts[0].t, it.pts[1].t), t1 = Math.max(it.pts[0].t, it.pts[1].t) + step;
  const block = it.block || '30m', blockMs = tfMs(block);
  const st = app.hub.stores.get(`${app.state.market}|${app.state.base}|${block}`);
  const src = st && st.bars.length && st.bars[0].t <= t0 ? st.bars : bars;
  const last = src[src.length - 1];
  const pLo = Math.min(it.pts[0].p, it.pts[1].p), pHi = Math.max(it.pts[0].p, it.pts[1].p);
  const rsBase = app.tpoRowSize ? app.tpoRowSize() : app.rowSize();
  const key = `${t0}|${t1}|${block}|${it.clip ? pLo + '|' + pHi : ''}|${it.vaPct}|${rsBase}|${app.vaStep}|${src.length}|${last?.t}|${last?.h}|${last?.l}`;
  if (it._t && it._t.key === key) return it._t.p;
  // Perioden (Blöcke) bilden
  const per = [];
  for (let i = lowerBound(src, t0); i < src.length && src[i].t < t1; i++) {
    const b = src[i], k = Math.floor(b.t / blockMs) * blockMs;
    const x = per[per.length - 1];
    if (x && x.t === k) { if (b.h > x.h) x.h = b.h; if (b.l < x.l) x.l = b.l; } else per.push({ t: k, h: b.h, l: b.l });
  }
  let p = null;
  if (per.length) {
    let lo = Infinity, hi = -Infinity;
    for (const x of per) { if (x.l < lo) lo = x.l; if (x.h > hi) hi = x.h; }
    if (it.clip) { lo = Math.max(lo, pLo); hi = Math.min(hi, pHi); }
    if (hi > lo) {
      let rs = it.rows > 0 ? it.rows : rsBase;
      if ((hi - lo) / rs > 600) rs = niceStep((hi - lo) / 300);
      const r0 = Math.floor(lo / rs), n = Math.floor(hi / rs) - r0 + 1;
      const rows = Array.from({ length: n }, () => []);
      per.forEach((x, k) => {
        const a = Math.max(0, Math.floor(Math.max(x.l, lo) / rs) - r0), z = Math.min(n - 1, Math.floor(Math.min(x.h, hi) / rs) - r0);
        for (let r = a; r <= z; r++) rows[r].push(k);
      });
      const counts = rows.map(r => r.length);
      const va = valueArea(counts, it.vaPct || 68, app.vaStep || 2);
      p = { rows, r0, rs, n: per.length, lo: r0 * rs, hi: (r0 + n) * rs, maxCount: Math.max(...counts) };
      if (va) Object.assign(p, { pocRow: va.poc, vaLo: va.lo, vaHi: va.hi, poc: (r0 + va.poc + 0.5) * rs, vah: (r0 + va.hi + 1) * rs, val: (r0 + va.lo) * rs });
    }
  }
  Object.defineProperty(it, '_t', { value: { key, p }, writable: true, configurable: true, enumerable: false });
  return p;
};
Drawings.prototype._ftpoBox = function (it) {
  const p = this._ftpo(it);
  if (!p) return null;
  const half = (this.chart.timeScale().options().barSpacing || 6) / 2;
  const t0 = Math.min(it.pts[0].t, it.pts[1].t), t1 = Math.max(it.pts[0].t, it.pts[1].t);
  const xa = this.tToX(t0), xb = this.tToX(t1), yt = this.pToY(p.hi), yb = this.pToY(p.lo);
  if (xa == null || xb == null || yt == null || yb == null) return null;
  return { p, xa: xa - half, xb: xb + half, yt, yb };
};

/** Volumen aller Kerzen zwischen zwei Zeitpunkten (Datumsbereich). */
Drawings.prototype._rangeVol = function (t0, t1) {
  const bars = this.app.bars;
  if (!bars.length) return 0;
  const a = Math.min(t0, t1), b = Math.max(t0, t1);
  let v = 0;
  for (let i = Math.max(0, lowerBound(bars, a)); i < bars.length && bars[i].t <= b; i++) v += bars[i].v || 0;
  return v;
};
/** Text auf mehrere Zeilen umbrechen (max. Breite in Bildpunkten). */
function wrapText(ctx, text, maxW) {
  const out = [];
  for (const para of String(text).split(/\n|\s\|\s/)) {
    let line = '';
    for (const w of para.split(/\s+/).filter(Boolean)) {
      const t = line ? line + ' ' + w : w;
      if (line && ctx.measureText(t).width > maxW) { out.push(line); line = w; } else line = t;
    }
    out.push(line);
  }
  return out.length ? out : [''];
}
function bell(ctx, x, y, s, c) {
  ctx.save();
  ctx.strokeStyle = c; ctx.fillStyle = c; ctx.lineWidth = Math.max(1, s / 7);
  ctx.beginPath();
  ctx.moveTo(x + s * 0.15, y + s * 0.75);
  ctx.quadraticCurveTo(x + s * 0.2, y + s * 0.05, x + s * 0.5, y + s * 0.05);
  ctx.quadraticCurveTo(x + s * 0.8, y + s * 0.05, x + s * 0.85, y + s * 0.75);
  ctx.closePath(); ctx.stroke();
  ctx.beginPath(); ctx.arc(x + s * 0.5, y + s * 0.9, s * 0.12, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
function lightCol(c) {
  const m = /^#?([0-9a-f]{6})/i.exec(c || '');
  if (!m) return false;
  const n = parseInt(m[1], 16);
  return (((n >> 16) & 255) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 150;
}
function segDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function arrow(ctx, x1, y1, x2, y2, s) {
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  const a = Math.atan2(y2 - y1, x2 - x1);
  ctx.beginPath(); ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - s * Math.cos(a - 0.45), y2 - s * Math.sin(a - 0.45));
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - s * Math.cos(a + 0.45), y2 - s * Math.sin(a + 0.45));
  ctx.stroke();
}
export { fmtDateTime };
