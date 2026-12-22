// ATAS-Brücke (nur auf diesem PC, http://127.0.0.1:47800): Orderbuch-Heatmap (Liquiditätsverlauf), DOM, Smart Tape,
// News & Wirtschaftskalender und Konto (Position, offene Orders, Ausführungen) aus dem TQI-Indikator in ATAS.
// Nur lesen – hier wird nie gehandelt. Die CME-Daten verlassen den PC nicht.
import { Emitter } from './util.js';
import { ATAS_INFO } from './exchanges.js';

/** Größe einer Heatmap-Zelle: Byte b → Kontrakte (b = log2(1 + Größe) · 20). */
export const HEAT_K = 20;
export const heatSize = (b) => (b ? Math.pow(2, b / HEAT_K) - 1 : 0);

const RES = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
const GRP = [1, 2, 3, 4, 5, 8, 10, 16, 20, 25, 40, 50, 80, 100, 200, 400];
const snap = (list, x) => list.find(v => v >= x) ?? list[list.length - 1];

/** Binärformat des Indikators lesen: "TQH2" (bzw. "TQH1" ohne Kurs-Zeile), Zeilenhöhe (double), Anzahl (int32),
 *  je Spalte T (int64), P0 (int64), [Kurs-Zeile (int64)], n (uint16), n Bytes. Unter der Kurs-Zeile Bids, darüber Asks. */
export function parseHeat(buf) {
  const dv = new DataView(buf);
  const tag = buf.byteLength >= 16 ? String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3)) : '';
  if (tag !== 'TQH1' && tag !== 'TQH2') throw new Error('Heatmap: falsches Format');
  const withMid = tag === 'TQH2';
  const step = dv.getFloat64(4, true), n = dv.getInt32(12, true);
  const cols = new Array(n);
  let o = 16;
  for (let i = 0; i < n; i++) {
    const t = Number(dv.getBigInt64(o, true)), p0 = Number(dv.getBigInt64(o + 8, true));
    o += 16;
    let mid = null;
    if (withMid) { mid = Number(dv.getBigInt64(o, true)); o += 8; }
    const len = dv.getUint16(o, true);
    o += 2;
    cols[i] = { t, p0, mid: mid ?? p0 + ((len - 1) >> 1), v: new Uint8Array(buf, o, len) };
    o += len;
  }
  return { step, cols };
}

export class AtasBridge extends Emitter {
  constructor() {
    super();
    this.local = !!ATAS_INFO;
    this.heat = { cols: [], res: 0, g: 0, step: 0, from: 0, to: 0, live: false, ver: 0, err: null };
    this._hq = null;              // laufende/nächste Heatmap-Anfrage
    this.dom = null;
    this.tape = [];               // Smart Tape, älteste zuerst
    this._tapeIdx = new Map();    // k → Eintrag
    this._tapeAfter = 0;
    this.tapeHist = false;
    this.acct = null;
    this.news = null;
    this.err = {};
    this._want = { dom: 0, tape: 0, acct: 0, news: 0, heat: 0 };
    this._last = { dom: 0, tape: 0, acct: 0, news: 0, heat: 0 };
    this._busy = {};
    if (this.local) setInterval(() => this._poll(), 200);
  }

  /** Teile der Seite melden, was sie gerade brauchen (sonst wird nichts abgefragt). */
  need(kind) { this._want[kind] = Date.now(); }
  get bookOn() { return !!(ATAS_INFO && ATAS_INFO.book); }

  _poll() {
    const now = Date.now(), vis = document.visibilityState === 'visible';
    const every = { dom: vis ? 250 : 3000, tape: vis ? 500 : 3000, acct: vis ? 1000 : 5000, news: 30000, heat: vis ? 1000 : 10000 };
    for (const k of Object.keys(every)) {
      if (now - this._want[k] > 6000 || this._busy[k] || now - this._last[k] < every[k]) continue;
      this._last[k] = now;
      this._busy[k] = true;
      this['_load_' + k]().catch(e => { this.err[k] = e.message || String(e); }).finally(() => { this._busy[k] = false; });
    }
  }

  async _json(url) {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error((await r.text().catch(() => '')) || 'HTTP ' + r.status);
    return r.json();
  }

  async _load_dom() {
    const j = await this._json('/api/dom?n=400');
    if (j && !j.error) { this.dom = j; this.err.dom = null; this.emit('dom'); }
  }

  async _load_tape() {
    const j = await this._json(`/api/tape?after=${this._tapeAfter}&n=${this._tapeAfter ? 4000 : 30000}`);
    if (!j || !Array.isArray(j.rows)) return;
    // Ids sind fortlaufend; neue Historie (Ids neu vergeben) erkennt man an kleineren Ids
    if (j.v < this._tapeAfter) { this.tape = []; this._tapeIdx.clear(); this._tapeAfter = 0; return this._load_tape(); }
    for (const x of j.rows) {
      const old = this._tapeIdx.get(x.k);
      if (old) Object.assign(old, x);
      else { this._tapeIdx.set(x.k, x); this.tape.push(x); }
      if (x.id > this._tapeAfter) this._tapeAfter = x.id;
    }
    if (j.hist && !this.tapeHist) { this.tapeHist = true; this.tape.sort((a, b) => a.t - b.t || a.id - b.id); }
    if (this.tape.length > 40000) { for (const x of this.tape.splice(0, this.tape.length - 30000)) this._tapeIdx.delete(x.k); }
    if (j.rows.length) this.emit('tape');
  }

  async _load_acct() {
    const j = await this._json('/api/account?from=' + (Date.now() - 30 * 864e5));
    const v = j && j.v;
    if (!this.acct || this.acct.v !== v || this.acct.ok !== j.ok || JSON.stringify(this.acct.pos) !== JSON.stringify(j.pos)) { this.acct = j; this.emit('acct'); }
  }

  async _load_news() {
    const j = await this._json('/api/news');
    this.news = j;
    this.emit('news');
  }

  /** Konto (Position, Orders, Ausführungen) – null, solange nichts geladen ist. */
  account() { this.need('acct'); return this.acct; }
  newsData() { this.need('news'); return this.news; }
  domData() { this.need('dom'); return this.dom; }

  // ------------------------------------------------------------ Footprint aus den ATAS-Kerzen (Bid/Ask je Preis, volle Historie)
  /** Footprint-Daten für Zeitrahmen tfMin ab from; lädt nach und frischt die letzten Kerzen alle 3 s auf. */
  fpFor(tfMin, from) {
    const f = this._fp;
    if (!f || f.tf !== tfMin || from < f.from - tfMin * 60000) { this._loadFp(tfMin, from, true); return f && f.tf === tfMin ? f : null; }
    if (Date.now() - f.at > 3000) this._loadFp(tfMin, f.last, false);
    return f;
  }
  async _loadFp(tfMin, from, full) {
    if (this._fpBusy) return;
    this._fpBusy = true;
    try {
      const j = await this._json(`/api/fp?res=${tfMin}&from=${Math.floor(from)}`);
      if (!j || !Array.isArray(j.bars)) throw new Error(j && j.error || 'kein Footprint');
      let f = this._fp;
      if (full || !f || f.tf !== tfMin) f = this._fp = { tf: tfMin, tick: +j.tick || 0.25, bars: new Map(), from: Infinity, last: 0, at: 0, ver: 0 };
      for (const [t, k0, arr] of j.bars) {
        const m = new Map();
        for (let i = 0; i + 1 < arr.length; i += 2) if (arr[i] || arr[i + 1]) m.set(k0 + i / 2, [+arr[i], +arr[i + 1]]);
        f.bars.set(+t, m);
        if (t < f.from) f.from = +t;
        if (t > f.last) f.last = +t;
      }
      if (full && !j.bars.length) f.from = Math.min(f.from, from);
      f.at = Date.now(); f.ver++;
      this.err.fp = null;
      this.emit('fp');
    } catch (e) { this.err.fp = e.message || String(e); if (this._fp) this._fp.at = Date.now(); }
    finally { this._fpBusy = false; }
  }

  // ------------------------------------------------------------ Heatmap
  /**
   * Spalten für den sichtbaren Bereich. Auflösung (Sekunden je Spalte) und Bündelung (Ticks je Zeile) folgen dem Zoom,
   * beim Wechsel bleibt das Alte sichtbar, bis das Neue da ist.
   */
  heatFor(from, to, wPx, hPx, pSpan, tick) {
    this.need('heat');
    const now = Date.now();
    const span = Math.max(1000, to - from);
    let res = snap(RES, span / Math.max(50, wPx / 1.5) / 1000);
    if (res < 5 && from < now - 29 * 60000) res = 5;
    const g = snap(GRP, Math.max(1, (pSpan / Math.max(tick, 1e-9)) / Math.max(50, hPx)));
    const h = this.heat;
    const margin = span * 0.5;
    const ok = h.res === res && h.g === g && from >= h.from && (to <= h.to || h.live);
    if (!ok) {
      const want = { res, g, from: Math.floor(from - margin), to: to + margin >= now - 5000 ? now : Math.ceil(to + margin) };
      const q = this._hq;
      const retry = this.err.heat && now - (this._heatErrAt || 0) > 5000;
      if (!q || retry || q.res !== res || q.g !== g || want.from < q.from || (!q.live && want.to > q.to)) this._queueHeat(want);
    }
    return h;
  }

  _queueHeat(w) {
    w.live = w.to >= Date.now() - 5000;
    this._hq = w;
    if (this._heatBusy) return;
    this._heatBusy = true;
    (async () => {
      try {
        while (this._hq && this._hq !== this._heatDone) {
          const q = this._hq;
          const r = await fetch(`/api/heat?from=${q.from}&to=${q.live ? '' : q.to}&res=${q.res}&g=${q.g}`, { cache: 'no-store' });
          if (!r.ok) throw new Error((await r.text().catch(() => '')) || 'HTTP ' + r.status);
          const d = parseHeat(await r.arrayBuffer());
          this._heatDone = q;
          if (this._hq !== q) continue;   // inzwischen anders gezoomt
          this.heat = { cols: d.cols, res: q.res, g: q.g, step: d.step, from: q.from, to: q.live ? Date.now() : q.to, live: q.live, ver: (this.heat.ver || 0) + 1, err: null };
          this.err.heat = null;
          this.emit('heat');
        }
      } catch (e) {
        this.err.heat = e.message || String(e);
        this.heat.err = this.err.heat;
        this._heatErrAt = Date.now();
        this.emit('heat');
        this._heatDone = this._hq;
      } finally { this._heatBusy = false; }
    })();
  }

  /** Laufend: neue Spalten am rechten Rand anhängen (jede Sekunde bzw. je Spalte). */
  async _load_heat() {
    const h = this.heat;
    if (!h.live || !h.res || this._heatBusy) return;
    const last = h.cols.length ? h.cols[h.cols.length - 1].t : h.from;
    const r = await fetch(`/api/heat?from=${last}&res=${h.res}&g=${h.g}`, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = parseHeat(await r.arrayBuffer());
    if (this.heat !== h || !d.cols.length) return;
    while (h.cols.length && h.cols[h.cols.length - 1].t >= d.cols[0].t) h.cols.pop();
    for (const c of d.cols) h.cols.push(c);
    // vorne kürzen, wenn es sehr viele werden
    if (h.cols.length > 20000) { const cut = h.cols.length - 15000; h.cols.splice(0, cut); h.from = h.cols[0].t; }
    h.to = Date.now();
    h.ver++;
    this.emit('heat');
  }
}
