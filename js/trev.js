// Trend-Reversal-Kerzen (ab 1.9.21) – wie ExoCharts „Trend Reversal“ und ATAS „RangeUS“ (dort: Tick Trend / Tick Reversal).
//
// Eine Kerze hat keine feste Dauer. Sie schließt, sobald der Kurs von ihrer Eröffnung aus
//  · um die Trend-Größe in Richtung der vorigen Kerze weitergelaufen ist (Trend-Kerze) oder
//  · um die Umkehr-Größe gegen die vorige Kerze gelaufen ist (Umkehr-Kerze).
// Die nächste Kerze eröffnet am Schlusskurs der vorigen. Fertige Kerzen haben deshalb nur auf der Seite der Eröffnung
// einen Docht. WEB3 Vince nutzt bei Bitcoin 120 zu 80 oder 96 zu 64 (in Ticks; die Tick-Größe ist hier einstellbar).
//
// Die Kerzen entstehen aus den einzelnen Trades der Börse – jede Kerze trägt ihre Footprint-Zellen (Verkauf / Kauf je
// Preisstufe) gleich mit. Live kommen die Trades aus einem eigenen Trade-Stream, die Historie rückwärts per REST
// (dieselbe Abfrage wie beim Footprint, über alle Fenster hinweg nacheinander). Sie wird in Stücken davorgesetzt:
// zuerst wenige Minuten, damit schnell etwas zu sehen ist, dann größere Stücke bis zur eingestellten Dauer. Jedes Stück
// ist eine eigene Kette; an der Naht endet seine letzte Kerze vorzeitig (cut) – so ändern sich Kerzen, die schon zu
// sehen sind, nie mehr.
import { Emitter, niceStep, sleep as realSleep } from './util.js';

/** Vorgaben im Menü der Zeiteinheiten: [Trend, Umkehr] in Ticks (WEB3 Vince). */
export const TREV_PRESETS = [[120, 80], [96, 64]];
export const TREV_DEFAULT = { on: false, trend: 120, rev: 80, tick: 0, mins: 120, back: '' };   // back = Zeiteinheit von vorher
export const TREV_MINS = [30, 60, 120, 240, 480];
/** Zeiteinheit, als die ein Trend-Reversal-Chart für alles andere gilt (Indikatoren, Zoom, Zeitachse). */
export const TREV_TF = '1m';
const MINUTE = 60000;
const q8 = (x) => Math.round(x * 1e8) / 1e8;
const gcd = (a, b) => { a = Math.abs(Math.round(a)); b = Math.abs(Math.round(b)); while (b) { [a, b] = [b, a % b]; } return a || 1; };
const okNum = (x, lo, hi) => Number.isFinite(+x) && +x >= lo && +x <= hi;

/** Einstellungen säubern (aus dem Speicher, aus einem Layout, aus der Eingabe). */
export function cleanTrev(t) {
  const o = { ...TREV_DEFAULT, ...(t && typeof t === 'object' ? t : {}) };
  return {
    on: o.on === true,
    trend: okNum(o.trend, 1, 100000) ? Math.round(+o.trend) : TREV_DEFAULT.trend,
    rev: okNum(o.rev, 1, 100000) ? Math.round(+o.rev) : TREV_DEFAULT.rev,
    tick: okNum(o.tick, 1e-9, 1e6) ? +o.tick : 0,
    mins: okNum(o.mins, 5, 1440) ? Math.round(+o.mins) : TREV_DEFAULT.mins,
    back: typeof o.back === 'string' && /^[0-9]{1,2}[mhDWM]$/.test(o.back) ? o.back : '',
  };
}
/** Name des Kerzen-Speichers: „trev:120:80:0:120“ (Trend, Umkehr, Tick-Größe – 0 = automatisch –, Minuten Historie). */
export const trevKey = (t) => { const c = cleanTrev(t); return `trev:${c.trend}:${c.rev}:${c.tick}:${c.mins}`; };
export const isTrevKey = (tf) => typeof tf === 'string' && tf.startsWith('trev:');
export function parseTrevKey(tf) { const [, a, b, c, d] = String(tf).split(':'); return cleanTrev({ trend: +a, rev: +b, tick: +c, mins: +d }); }
/** Kurzname für Leiste und Legende: „TR 120/80“. */
export const trevLabel = (t) => `TR ${t.trend}/${t.rev}`;
/**
 * Tick-Größe „automatisch“: bei Bitcoin 1 $ (120 zu 80 = 120 $ zu 80 $), sonst so, dass 120 Ticks etwa 0,13 % des Kurses
 * sind (derselbe Maßstab wie 120 $ bei Bitcoin um 90.000 $).
 */
export function autoTick(base, px) {
  if (String(base || '').toUpperCase() === 'BTC') return 1;
  return px > 0 ? niceStep(px * 0.0013 / 120) : 1;
}
/** Eingabe „120/80“ oder „120 80 0,5“ → { trend, rev, tick } oder null. */
export function parseTrevInput(txt) {
  const m = String(txt || '').trim().replace(/,/g, '.').match(/^(\d+)\s*(?:\/|:|zu|\s)\s*(\d+)(?:\s*(?:\/|:|@|\s)\s*(\d*\.?\d+))?$/i);
  if (!m) return null;
  const trend = +m[1], rev = +m[2], tick = m[3] != null ? +m[3] : 0;
  if (!okNum(trend, 1, 100000) || !okNum(rev, 1, 100000) || (m[3] != null && !okNum(tick, 1e-9, 1e6))) return null;
  return { trend, rev, tick };
}

/**
 * Eine Kette Trend-Reversal-Kerzen. trend / rev = Größen in Preis, rb = Grund-Stufe der Footprint-Zellen (Zeile =
 * round(Preis / rb), wie beim Footprint), grid = Raster, auf dem die erste Eröffnung liegt (0 = erster Kurs).
 * Kerze: { t (ms, ganze Sekunde, eindeutig und steigend), rt (echter Beginn), te (letzter Trade), o, h, l, c, v, bv,
 * cells: Map(Zeile → [Verkauf, Kauf]), done, kind: 'trend' | 'rev', cut }.
 */
export class TrevChain {
  constructor({ trend, rev, rb, grid = 0 }) {
    this.T = trend; this.R = rev; this.rb = rb; this.grid = grid;
    this.eps = Math.min(trend, rev) * 1e-7;
    this.bars = [];
    this.cur = null;      // laufende Kerze (null: die nächste eröffnet mit dem nächsten Trade bei „pend“)
    this.pend = null;     // Eröffnungskurs der nächsten Kerze
    this.dir = 0;         // Richtung der zuletzt geschlossenen Kerze: 1 hoch, −1 runter, 0 noch keine
    this.up = NaN; this.dn = NaN;
  }
  _open(t, p0) {
    const last = this.bars[this.bars.length - 1];
    const b = { t: Math.max(Math.floor(t / 1000) * 1000, last ? last.t + 1000 : 0), rt: t, te: t, o: p0, h: p0, l: p0, c: p0, v: 0, bv: 0, cells: new Map() };
    this.bars.push(b); this.cur = b; this.pend = null;
    // nach einer Aufwärts-Kerze: weiter hoch = Trend, runter = Umkehr (und umgekehrt); die erste Kerze: Trend in beide Richtungen
    this.up = q8(p0 + (this.dir < 0 ? this.R : this.T));
    this.dn = q8(p0 - (this.dir > 0 ? this.R : this.T));
    return b;
  }
  _close(up) {
    const b = this.cur, cp = up ? this.up : this.dn, d = up ? 1 : -1;
    if (cp > b.h) b.h = cp;
    if (cp < b.l) b.l = cp;
    b.c = cp; b.done = true; b.kind = this.dir === 0 || this.dir === d ? 'trend' : 'rev';
    this.dir = d; this.cur = null; this.pend = cp;
  }
  /** Einen Trade einarbeiten. Gibt zurück, wie viele Kerzen dabei geschlossen haben. */
  add(t, p, q, buy) {
    let closed = 0;
    if (!this.cur) this._open(t, this.pend != null ? this.pend : (this.grid > 0 ? q8(Math.round(p / this.grid) * this.grid) : p));
    // über eine Schwelle hinaus: die Kerze schließt an der Schwelle, der Trade gehört zur nächsten
    for (let guard = 0; guard < 5000; guard++) {
      if (p > this.up + this.eps) { this._close(true); closed++; this._open(t, this.pend); } else if (p < this.dn - this.eps) { this._close(false); closed++; this._open(t, this.pend); } else break;
    }
    const b = this.cur;
    // (Rundungsrest am Kurs: ein Trade „fast genau“ auf der Schwelle liegt auf der Schwelle)
    if (Math.abs(p - this.up) <= this.eps) p = this.up; else if (Math.abs(p - this.dn) <= this.eps) p = this.dn;
    if (p > b.h) b.h = p;
    if (p < b.l) b.l = p;
    b.c = p; b.v += q; if (buy) b.bv += q; b.te = t;
    const r = Math.round(p / this.rb);
    let c = b.cells.get(r);
    if (!c) { c = [0, 0]; b.cells.set(r, c); }
    c[buy ? 1 : 0] += q;
    // genau auf der Schwelle: dieser Trade schließt die Kerze und gehört noch zu ihr
    if (p >= this.up - this.eps) { this._close(true); closed++; } else if (p <= this.dn + this.eps) { this._close(false); closed++; }
    return closed;
  }
  /** Kette beenden (Naht zum nächsten Stück): die laufende Kerze endet vorzeitig. */
  finish() { if (this.cur) { this.cur.done = true; this.cur.cut = true; this.cur = null; } return this.bars; }
}

/** Ein Stück Trades (aufsteigend nach Zeit) als Kette bauen. tr = { t: Float64Array, p: Float64Array, q: Float64Array (Kauf > 0, Verkauf < 0) }. */
export function buildChain(tr, par, { finish = false } = {}) {
  const ch = new TrevChain(par);
  const n = tr.t.length;
  for (let i = 0; i < n; i++) { const q = tr.q[i]; ch.add(tr.t[i], tr.p[i], Math.abs(q), q > 0); }
  if (finish) ch.finish();
  return ch;
}
/**
 * Zeiten eines älteren Stücks vor das nächste setzen: jede Kerze hat eine eindeutige, steigende Zeit (ganze Sekunden).
 * Liegen am Ende viele Kerzen in derselben Sekunde, rücken sie vor „before“ zusammen.
 */
export function fitTimes(bars, before) {
  let lim = before;
  for (let i = bars.length - 1; i >= 0; i--) {
    if (bars[i].t >= lim) bars[i].t = lim - 1000;
    lim = bars[i].t;
  }
  return bars;
}
/** Trades als kompaktes, aufsteigend sortiertes Stück. list = [{ t, p, q, buy, id? }]. */
export function packTrades(list) {
  const a = list.slice().sort((x, y) => x.t - y.t || (x.id || 0) - (y.id || 0));
  const n = a.length, t = new Float64Array(n), p = new Float64Array(n), q = new Float64Array(n);
  for (let i = 0; i < n; i++) { t[i] = a[i].t; p[i] = a[i].p; q[i] = a[i].buy ? a[i].q : -a[i].q; }
  return { t, p, q };
}

/** Wachsender Trade-Speicher (live). */
class Raw {
  constructor() { this.n = 0; this.t = new Float64Array(4096); this.p = new Float64Array(4096); this.q = new Float64Array(4096); }
  push(t, p, q, buy) {
    if (this.n === this.t.length) for (const k of ['t', 'p', 'q']) { const a = new Float64Array(this.n * 2); a.set(this[k]); this[k] = a; }
    this.t[this.n] = t; this.p[this.n] = p; this.q[this.n] = buy ? q : -q; this.n++;
  }
  view() { return { t: this.t.subarray(0, this.n), p: this.p.subarray(0, this.n), q: this.q.subarray(0, this.n) }; }
  /** Alles vor „before“ verwerfen (Speicher). */
  trim(before) {
    let i = 0; while (i < this.n && this.t[i] < before) i++;
    if (i < 1000) return 0;
    for (const k of ['t', 'p', 'q']) this[k].copyWithin(0, i, this.n);
    this.n -= i;
    return i;
  }
}

/** Grenzen der Historien-Stücke vor t0 (jüngstes zuerst): 3 Min., 12 Min., dann je 30 Min. bis „mins“. */
export function chunkBounds(t0, mins) {
  const out = [];
  let b = t0;
  const end = t0 - mins * MINUTE;
  for (const len of [3, 12]) { if (b - len * MINUTE <= end) break; b -= len * MINUTE; out.push(b); }
  while (b - 30 * MINUTE > end) { b -= 30 * MINUTE; out.push(b); }
  out.push(end);
  return out;
}

const FEEDS = new Map();
const LIVE_KEEP = 8 * 60 * MINUTE;   // Live-Trades im Speicher (zum Umschalten zwischen 120/80 und 96/64 ohne neues Laden)
const GRACE = 45000;                 // so lange bleibt die Verbindung nach dem letzten Chart noch offen

/**
 * Trades eines Symbols für Trend-Reversal-Kerzen: eigener Live-Stream und Historie in Stücken. Ein Feed je Markt und
 * Coin, geteilt von allen Kerzen-Speichern (verschiedene Größen) dieses Fensters.
 * src = { socket(onTrade, onStatus) → { stop }, iter(opts) → AsyncIterator von Seiten { trades, pace, limited }, host }.
 */
export class TrevFeed extends Emitter {
  constructor(key, src, o = {}) {
    super();
    this.key = key; this.src = src;
    this.o = { now: () => Date.now(), sleep: realSleep, locks: typeof navigator !== 'undefined' ? navigator.locks : null, ...o };
    this.raw = new Raw();
    this.chunks = [];       // geladene Stücke, jüngstes zuerst: { a, b, tr }
    this.liveT0 = null;     // Zeit des ersten Live-Trades = Naht zur Historie
    this.mins = 0;          // so weit zurück wird geladen (größter Wunsch aller Speicher)
    this.loaded = 0;        // bis hierher (ms) stehen fertige Stücke
    this.reach = 0;         // bis hierher (ms) sind Seiten geladen (Anzeige des Fortschritts)
    this.state = 'idle';    // idle | live | hist | done | error
    this.err = '';
    this.refs = 0;
    this.sock = null;
    this._run = 0;
    this._off = 0;
  }
  static get(key, src, o) {
    let f = FEEDS.get(key);
    if (!f) { f = new TrevFeed(key, src, o); FEEDS.set(key, f); }
    return f;
  }
  attach(mins) {
    clearTimeout(this._off);
    this.refs++;
    const more = mins > this.mins;
    if (more) this.mins = mins;
    if (!this.sock) this._start();
    else if (more && this.liveT0 != null) this._history();   // mehr Historie gewünscht: ab dem ältesten Stück weiterladen
  }
  detach() {
    this.refs = Math.max(0, this.refs - 1);
    if (this.refs) return;
    clearTimeout(this._off);
    this._off = setTimeout(() => { if (!this.refs) this.stop(); }, GRACE);
  }
  stop() {
    clearTimeout(this._off); clearTimeout(this._t0);
    this._run++;
    try { this.sock?.stop(); } catch { /* egal */ }
    this.sock = null;
    if (FEEDS.get(this.key) === this) FEEDS.delete(this.key);
  }
  _start() {
    this.state = 'live';
    this.sock = this.src.socket((tr) => this._onTrade(tr), (st) => { this.sockState = st; this.emit('status', st); });
    // ruhiger Markt: kommt 3 Sekunden lang kein Trade, gilt „jetzt“ als Naht
    this._t0 = setTimeout(() => { if (this.liveT0 == null && this.sock) { this.liveT0 = this.o.now(); this._history(); } }, 3000);
  }
  _onTrade(tr) {
    if (!(tr.p > 0) || !(tr.q >= 0) || !Number.isFinite(tr.t)) return;
    // Ausreißer (falsche Ticks): mehr als 20 % vom letzten Kurs weg
    if (this.lastP > 0 && Math.abs(tr.p / this.lastP - 1) > 0.2) return;
    if (this.liveT0 == null) { this.liveT0 = tr.t; clearTimeout(this._t0); this._history(); }
    else if (tr.t < this.liveT0) return;
    this.lastP = tr.p;
    this.raw.push(tr.t, tr.p, tr.q, tr.buy);
    this.emit('trade', tr);
    if (this.raw.n % 20000 === 0) { const cut = this.raw.trim(this.o.now() - LIVE_KEEP); if (cut) this.emit('trim', cut); }
  }
  _locked(fn) {
    const L = this.o.locks;
    return L && L.request ? L.request('tqi-rest:' + (this.src.host || this.key), fn) : fn();
  }
  /** Historie rückwärts ab der Naht laden, in Stücken. */
  async _history() {
    if (!this.src.iter) { this.state = 'done'; this.emit('progress'); return; }
    const run = ++this._run, alive = () => run === this._run;
    const t0 = this.liveT0;
    // schon geladene Stücke bleiben; weiter ab dem ältesten
    let from = this.chunks.length ? this.chunks[this.chunks.length - 1].a : t0;
    const bounds = chunkBounds(t0, this.mins).filter(b => b < from);
    if (!bounds.length) { this.state = 'done'; this.emit('progress'); return; }
    this.state = 'hist'; this.err = ''; this.emit('progress');
    let it = this.src.iter({ before: from });
    let buf = [], fails = 0, bi = 0;
    const flush = (lo, final) => {
      // alles ab lo ist vollständig: als Stück [lo, from) abgeben
      const use = [], rest = [];
      for (const x of buf) (x.t >= lo ? use : rest).push(x);
      buf = rest;
      if (use.length || final) { const ch = { a: lo, b: from, tr: packTrades(use) }; this.chunks.push(ch); from = lo; this.loaded = lo; this.reach = Math.min(this.reach || lo, lo); this.emit('chunk', ch); }
    };
    try {
      while (alive() && bi < bounds.length) {
        let r;
        try { r = await this._locked(() => it.next()); fails = 0; } catch (e) {
          if (!alive()) return;
          if (++fails > 3) throw e;
          await this.o.sleep([2000, 5000, 15000][fails - 1]);
          if (!alive()) return;
          // neu ansetzen unterhalb dessen, was schon da ist
          const lowest = buf.reduce((m, x) => Math.min(m, x.t), from);
          buf = buf.filter(x => x.t > lowest);
          it = this.src.iter({ before: lowest + 1 });
          continue;
        }
        if (!alive()) return;
        if (r.done) { flush(bounds[bounds.length - 1], true); bi = bounds.length; break; }
        const page = r.value || {};
        let minT = Infinity;
        for (const x of page.trades || []) {
          if (!(x.p > 0) || !(x.q > 0) || !Number.isFinite(x.t) || x.t >= from) continue;
          buf.push(x);
          if (x.t < minT) minT = x.t;
        }
        // die tiefste Millisekunde einer Seite kann auf der nächsten weitergehen: Stücke enden erst darüber
        while (bi < bounds.length && minT < bounds[bi]) { flush(bounds[bi], false); bi++; }
        if (Number.isFinite(minT)) { this.reach = Math.min(this.reach || t0, Math.max(minT, bounds[bounds.length - 1])); this.emit('progress'); }
        if (page.limited) { flush(Number.isFinite(minT) ? minT + 1 : from, true); bi = bounds.length; break; }
        if (page.pace > 0 && bi < bounds.length) await this.o.sleep(page.pace);
      }
      if (alive()) { this.state = 'done'; this.emit('progress'); }
    } catch (e) {
      if (!alive()) return;
      this.state = 'error'; this.err = String(e && e.message || e).slice(0, 120); this.emit('progress');
    }
  }
}

/**
 * Kerzen-Speicher für Trend-Reversal-Kerzen – dieselbe Schnittstelle wie der normale Kerzen-Speicher (datafeed.js).
 * feedOf(marketId, base) liefert die Quelle der Trades (siehe TrevFeed).
 */
export class TrevStore extends Emitter {
  constructor(marketId, base, tf, feedOf, o = {}) {
    super();
    this.marketId = marketId; this.base = base; this.tf = tf;
    this.isTrev = true;
    this.par = parseTrevKey(tf);
    this.bars = [];
    this.byT = new Map();
    this.done = true;        // „ältere Kerzen nachladen“ gibt es hier nicht – die Historie kommt von allein
    this.version = 0;
    this.lastResync = 0;
    this._feedOf = feedOf; this._o = o;
    this.feed = null;
    this.chain = null;       // laufende Kette (ab der Naht)
    this.tick = this.par.tick;
    this._offs = [];
    this._first = null;
  }
  get key() { return `${this.marketId}|${this.base}|${this.tf}`; }
  get last() { return this.bars[this.bars.length - 1]; }
  get label() { return trevLabel(this.par); }
  /** Größen in Preis – steht erst fest, wenn der erste Kurs da ist (Tick-Größe „automatisch“). */
  _params(px) {
    if (this.cp) return this.cp;
    const tick = this.par.tick > 0 ? this.par.tick : autoTick(this.base, px);
    this.tick = tick;
    const trend = q8(this.par.trend * tick), rev = q8(this.par.rev * tick);
    this.cp = { trend, rev, rb: niceStep(trend / 60), grid: q8(gcd(this.par.trend, this.par.rev) * tick) };
    return this.cp;
  }
  _add(list, front) {
    if (!list.length) return;
    for (const b of list) this.byT.set(b.t, b);
    if (front) this.bars = list.concat(this.bars); else for (const b of list) this.bars.push(b);
  }
  _start() {
    if (this.feed) return;
    const src = this._feedOf(this.marketId, this.base);
    if (!src || !src.socket) throw new Error('keine Trades von dieser Börse');
    const f = this.feed = TrevFeed.get(`${this.marketId}|${this.base}`, src, this._o);
    // was der Feed schon hat (anderer Kerzen-Speicher desselben Symbols lief schon): daraus aufbauen
    const raw = f.raw.view();
    if (raw.t.length) { const cp = this._params(raw.p[0]); this.chain = buildChain(raw, cp); this._add(this.chain.bars, false); }
    for (const ch of f.chunks) this._chunk(ch, true);
    this._offs.push(f.on('trade', (tr) => this._trade(tr)));
    this._offs.push(f.on('chunk', (ch) => this._chunk(ch, false)));
    this._offs.push(f.on('progress', () => this.emit('info')));
    this._offs.push(f.on('trim', () => { /* Kerzen bleiben, nur die rohen Trades werden weniger */ }));
    f.attach(this.par.mins);
  }
  _trade(tr) {
    if (!this.chain) this.chain = new TrevChain(this._params(tr.p));
    const n0 = this.chain.bars.length;
    this.chain.add(tr.t, tr.p, tr.q, tr.buy);
    const bars = this.chain.bars;
    for (let i = n0; i < bars.length; i++) {
      const b = bars[i];
      // Zeit eindeutig halten, auch gegenüber dem, was schon davor steht
      const last = this.bars[this.bars.length - 1];
      if (last && b.t <= last.t) b.t = last.t + 1000;
      this.byT.set(b.t, b); this.bars.push(b);
    }
    if (this.bars.length > 30000) { for (const b of this.bars.splice(0, 5000)) this.byT.delete(b.t); this.version++; this.emit('change', 'trim'); }
    this.version++;
    if (this._first) { const f = this._first; this._first = null; f(); }
    this.emit('live');
  }
  _chunk(ch, quiet) {
    if (!ch.tr.t.length) { if (!quiet) this.emit('info'); return; }
    const cp = this._params(ch.tr.p[ch.tr.p.length - 1]);
    const bars = buildChain(ch.tr, cp, { finish: true }).bars;
    const next = this.bars[0];
    if (next) fitTimes(bars, next.t);
    this._add(bars, true);
    this.version++;
    if (this._first) { const f = this._first; this._first = null; f(); }
    if (!quiet) { this.emit('change', 'older'); this.emit('info'); }
  }
  /** Start: sobald die ersten Kerzen da sind (erstes Stück Historie, höchstens ein paar Sekunden Wartezeit). */
  async loadLatest() {
    this._start();
    const f = this.feed, o = f.o;
    const t0 = o.now();
    const ready = () => this.bars.length > 0 && (f.chunks.length > 0 || f.state === 'done' || f.state === 'error' || o.now() - t0 > 6000);
    while (!ready()) {
      if (o.now() - t0 > 20000) throw new Error('keine Trades empfangen');
      if (this._gone) throw new Error('abgebrochen');
      await new Promise((res) => { this._first = res; setTimeout(res, 250); });
    }
    return this.bars;
  }
  loadOlder() { return Promise.resolve(0); }
  ensureFrom() { return Promise.resolve(this.bars); }
  resyncTail() { return Promise.resolve(); }
  applyTrade() { return false; }   // (die Trades kommen aus dem eigenen Stream)
  /** Footprint-Zellen je Kerze – dieselbe Form wie die Footprint-Daten des Charts (app.makeCtx → fp). */
  fpApi(cut = Infinity) {
    const from = this.bars.length ? this.bars[0].t : Infinity, E = new Map();
    const tot = (a, b) => { let sell = 0, buy = 0; for (const x of this.bars) { if (x.t < a) continue; if (x.t >= b || x.t > cut) break; buy += x.bv; sell += x.v - x.bv; } return [sell, buy]; };
    return { bar: (t0) => (t0 <= cut ? this.byT.get(t0)?.cells : null) || E, from, rb: this.cp ? this.cp.rb : 1, src: 'trev', covered: () => true, some: () => true, tot, start: (t) => (t >= from ? from : null), note: this.info() };
  }
  /** Stand in Worten: Größen und wie weit die Historie geladen ist. */
  info() {
    const f = this.feed, cp = this.cp;
    const tick = cp ? ` · Tick ${String(this.tick).replace('.', ',')}` + (this.par.tick > 0 ? '' : ' (auto)') : '';
    let hist = '';
    if (f && f.liveT0 != null) {
      const got = Math.max(0, Math.round((f.liveT0 - (f.reach || f.loaded || f.liveT0)) / MINUTE));
      hist = f.state === 'hist' ? ` · lädt Historie: ${got} von ${f.mins} Min.` : f.state === 'error' ? ` · Historie unvollständig (${got} Min.): ${f.err}` : !f.src.iter ? ' · ohne Historie (diese Börse gibt keine älteren Trades heraus)' : ` · Historie ${got} Min.`;
    }
    return `Trend-Reversal ${this.par.trend} zu ${this.par.rev}${tick}${hist}`;
  }
  dispose() {
    this._gone = true;
    for (const off of this._offs) off();
    this._offs = [];
    if (this.feed) this.feed.detach();
    this.feed = null;
    if (this._first) { const f = this._first; this._first = null; f(); }
  }
}
