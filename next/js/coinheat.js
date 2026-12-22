// Orderbuch-Heatmap für Coins (ab 1.9.7): schreibt das öffentliche Orderbuch der Börse im Browser mit (alle 2 Sekunden)
// und liefert es der Heatmap-Zeichnung im selben Format wie die ATAS-Heatmap (eine Spalte je Zeitschritt, eine Zeile je Preisstufe).
// Grenzen: Die Börsen geben öffentlich nur einen Teil des Buchs heraus (Bybit: 1000 Stufen je Seite, Binance: 1000 Stufen +
// alle Änderungen), und eine Historie gibt es nicht – die Heatmap beginnt, wenn der Chart mit dem Indikator geöffnet wird.
import { Emitter, fmtCompact, fmtTime } from './util.js';
import { MARKETS } from './exchanges.js';
import { HEAT_K } from './atas.js';

const BASE_RES = 2;            // Sekunden je mitgeschriebener Spalte
const MAX_COLS = 5400;         // 3 Stunden
const RES = [2, 4, 10, 20, 30, 60, 120, 300, 600];
const GRP = [1, 2, 4, 5, 8, 10, 20, 40, 50, 100, 200, 400, 1000];
const snap = (list, x) => list.find(v => v >= x) ?? list[list.length - 1];
// Größe je Zeile in Dollar, 16 Bit logarithmisch: v = log2(1 + $ / 100) · 2048
const ENC = (usd) => (usd > 0 ? Math.min(65535, Math.max(1, Math.round(Math.log2(1 + usd / 100) * 2048))) : 0);
const DEC = new Float32Array(65536);
for (let i = 1; i < 65536; i++) DEC[i] = 100 * (Math.pow(2, i / 2048) - 1);
const EMPTY = () => ({ cols: [], res: 0, g: 0, step: 0, ver: 0, err: null, exact: true, unit: 0, key: '', rawN: 0, rawFirst: 0 });

export class CoinHeat extends Emitter {
  constructor() {
    super();
    this.key = ''; this.sock = null; this.book = null; this.status = 'off';
    this.tick = 0; this.step0 = 0; this.raw = []; this.t0 = 0; this.label = '';
    this.view = EMPTY();
    this._timer = 0; this._dom = null;
  }
  get active() { return !!this.sock; }
  /** Mitschreiben für diesen Markt und Coin starten (läuft schon derselbe, bleibt alles stehen). */
  start(marketId, base) {
    const key = marketId + '|' + base;
    if (this.key === key && this.sock) return;
    this.stop();
    const m = MARKETS[marketId];
    this.key = key; this.label = m ? m.label : '';
    if (!m || !m.dom || !m.ad.depthSocket) { this.view = { ...EMPTY(), err: 'für diese Börse gibt es kein öffentliches Orderbuch' }; return; }
    this.t0 = Date.now();
    this.sock = m.ad.depthSocket(m.inst(base), (b) => { this.book = b; }, (st) => { this.status = st; }, { depth: 1000 });
    this._timer = setInterval(() => this._snap(), BASE_RES * 1000);
  }
  stop() {
    clearInterval(this._timer); this._timer = 0;
    try { this.sock?.stop(); } catch { /* egal */ }
    this.sock = null; this.key = ''; this.book = null; this.raw = []; this.tick = 0; this.step0 = 0; this._dom = null;
    this.view = EMPTY();
  }
  /** Text für die Legende: Börse, seit wann, wie weit das Buch reicht. */
  note(tz) {
    if (this.view.err) return 'Heatmap: ' + this.view.err;
    if (!this.raw.length) return `Orderbuch ${this.label} · verbinde …`;
    const b = this.book;
    let rng = '';
    if (b && b.bids.length && b.asks.length) {
      const mid = (b.bids[0][0] + b.asks[0][0]) / 2;
      const r = Math.min(mid - b.bids[b.bids.length - 1][0], b.asks[b.asks.length - 1][0] - mid) / mid * 100;
      if (r > 0) rng = ` · Buch ± ${new Intl.NumberFormat('de-DE', { maximumFractionDigits: r < 1 ? 2 : 1 }).format(r)} %`;
    }
    return `Orderbuch ${this.label} · mitgeschrieben seit ${fmtTime(this.raw[0].t, tz)}${rng}`;
  }

  /** Alle 2 Sekunden: aktuelles Buch als Spalte merken (Dollar je Preiszeile). */
  _snap(now = Date.now()) {
    const b = this.book;
    if (!b || !b.bids.length || !b.asks.length || now - (b.t || 0) > 15000) return false;
    if (!this.step0) {
      // Preisstufe = kleinster Abstand nahe am Kurs; Zeilenhöhe so, dass das ganze Buch in höchstens ~900 Zeilen passt
      let tick = Infinity;
      for (const arr of [b.asks, b.bids]) for (let i = 1; i < Math.min(arr.length, 80); i++) { const d = Math.abs(arr[i][0] - arr[i - 1][0]); if (d > 1e-12 && d < tick) tick = d; }
      if (!Number.isFinite(tick)) return false;
      const span = b.asks[b.asks.length - 1][0] - b.bids[b.bids.length - 1][0];
      const g0 = snap(GRP, Math.max(1, span / tick / 900));
      tick = +tick.toPrecision(6);   // Abstände aus Gleitkommazahlen: 0,0999999 → 0,1
      this.tick = tick; this.step0 = +(tick * g0).toPrecision(10);
    }
    const st = this.step0, row = (p) => Math.floor(p / st + 1e-6);
    const lo = row(b.bids[b.bids.length - 1][0]), hi = row(b.asks[b.asks.length - 1][0]);
    const n = hi - lo + 1;
    if (!(n > 0) || n > 6000) return false;
    const usd = new Float32Array(n);
    for (const [p, q] of b.bids) usd[row(p) - lo] += p * q;
    for (const [p, q] of b.asks) usd[row(p) - lo] += p * q;
    const v = new Uint16Array(n);
    for (let k = 0; k < n; k++) v[k] = ENC(usd[k]);
    const t = Math.floor(now / (BASE_RES * 1000)) * BASE_RES * 1000;
    const col = { t, p0: lo, mid: row(b.bids[0][0]), v };
    const raw = this.raw;
    if (raw.length && raw[raw.length - 1].t >= t) raw[raw.length - 1] = col; else raw.push(col);
    if (raw.length > MAX_COLS) raw.splice(0, 300);
    this.emit('change');
    return true;
  }

  /**
   * Spalten für den sichtbaren Bereich (gleiche Schnittstelle wie die ATAS-Heatmap). Auflösung (Sekunden je Spalte) und
   * Bündelung (Zeilen je Bildzeile) folgen dem Zoom. Je Zeitschritt zählt der größte Stand, damit kurze Wände sichtbar bleiben.
   */
  heatFor(from, to, wPx, hPx, pSpan) {
    const v = this.view;
    if (!this.raw.length || !this.step0) return v;
    const span = Math.max(1000, to - from);
    const res = snap(RES, span / Math.max(50, wPx / 1.5) / 1000);
    const g = snap(GRP, Math.max(1, (pSpan / this.step0) / Math.max(50, hPx)));
    if (v.key !== this.key || v.res !== res || v.g !== g || v.rawFirst !== this.raw[0].t) this._build(res, g, 0);
    else if (v.rawN !== this.raw.length || v.rawLast !== this.raw[this.raw.length - 1]) this._build(res, g, Math.max(0, v.rawN - 1));
    return this.view;
  }
  _build(res, g, fromRaw) {
    const raw = this.raw, ms = res * 1000;
    const old = this.view;
    const cols = fromRaw > 0 ? old.cols : [];
    const unit = 2000 * g;       // Dollar je Größen-Einheit (die Zeichnung rechnet mit 1 Byte je Zelle)
    let i = fromRaw;
    // angefangenen Zeitschritt neu rechnen
    if (i > 0) { const T = Math.floor(raw[i].t / ms) * ms; while (i > 0 && Math.floor(raw[i - 1].t / ms) * ms === T) i--; while (cols.length && cols[cols.length - 1].t >= T) cols.pop(); }
    while (i < raw.length) {
      const T = Math.floor(raw[i].t / ms) * ms;
      let j = i, lo = Infinity, hi = -Infinity;
      while (j < raw.length && Math.floor(raw[j].t / ms) * ms === T) {
        const c = raw[j];
        lo = Math.min(lo, Math.floor(c.p0 / g)); hi = Math.max(hi, Math.floor((c.p0 + c.v.length - 1) / g));
        j++;
      }
      const n = hi - lo + 1;
      const acc = new Float32Array(n), tmp = new Float32Array(n);
      for (let k = i; k < j; k++) {
        const c = raw[k], cv = c.v;
        tmp.fill(0);
        for (let r = 0; r < cv.length; r++) if (cv[r]) tmp[Math.floor((c.p0 + r) / g) - lo] += DEC[cv[r]];
        for (let r = 0; r < n; r++) if (tmp[r] > acc[r]) acc[r] = tmp[r];
      }
      const bytes = new Uint8Array(n);
      for (let r = 0; r < n; r++) if (acc[r] > 0) bytes[r] = Math.min(255, Math.max(1, Math.round(Math.log2(1 + acc[r] / unit) * HEAT_K)));
      cols.push({ t: T, p0: lo, mid: Math.floor(raw[j - 1].mid / g), v: bytes });
      i = j;
    }
    const next = { cols, res, g, step: +(this.step0 * g).toPrecision(10), ver: (old.ver || 0) + 1, err: null, exact: true, unit, key: this.key, rawN: raw.length, rawFirst: raw[0].t, rawLast: raw[raw.length - 1] };
    // nur neue Spalten: dasselbe Objekt weiterführen (die Zeichnung behält dann ihr Bild im Speicher und baut es nur neu auf)
    if (fromRaw > 0) Object.assign(old, next); else this.view = next;
  }

  /** Aktuelles Orderbuch als Balken am rechten Rand: Dollar je Zeile (in Tsd. $), Zeilen wie in der Heatmap. */
  domData() {
    const b = this.book, st = this.view.step;
    if (!b || !b.bids.length || !b.asks.length || !(st > 0)) return null;
    if (this._dom && this._dom.t === b.t && this._dom.tick === st) return this._dom;
    const grp = (arr) => {
      const m = new Map();
      for (const [p, q] of arr) { const r = Math.floor(p / st + 1e-6); m.set(r, (m.get(r) || 0) + p * q / 1000); }
      return [...m].map(([r, k]) => [(r + 0.5) * st, k]);
    };
    const bb = grp(b.bids).sort((x, y) => y[0] - x[0]), aa = grp(b.asks).sort((x, y) => x[0] - y[0]);
    this._dom = { t: b.t, b: bb, a: aa, tick: st, bb: bb[0]?.[0], ba: aa[0]?.[0], fmt: (k) => fmtCompact(k * 1000, k >= 1000 ? 1 : 0) };
    return this._dom;
  }
}
