// Big Trades wie ATAS: große Marktorders als Blasen. Eine Marktorder = alle Trades mit gleicher Zeit und Seite
// (Binance aggTrades einer Order über mehrere Preise haben denselben Zeitstempel).
// Dazu die Footprint-Daten (Bid/Ask je Minute und Preisstufe) aus denselben Trades.
//
// Ab 1.9.15 – Historie überall und dauerhaft:
//  · Die Trades kommen live aus dem Trade-Stream und rückwärts per REST. Gemerkt wird ms-genau, welche Zeitbereiche
//    vollständig sind (Cov). Geladen werden nur die Lücken – zuerst im sichtbaren Bereich des Charts, auch weit
//    zurück (Börsen mit Sprung an eine Zeit, z. B. Binance), danach rückwärts ab jetzt.
//  · Vollständige Minuten liegen im Browser (IndexedDB, js/fpstore.js) und werden beim nächsten Mal von dort geholt –
//    auch von anderen Fenstern. Nach einem Verbindungsabbruch wird die Lücke nachgeladen.
//  · Abfragen an eine Börse laufen über alle Fenster hinweg nacheinander (Web Locks), damit mehrere Fenster die
//    Grenze der Börse nicht überschreiten.
import { Emitter, sleep, storage, niceStep } from './util.js';

const KEEP_HOURS = 48;          // große Orders im Browser-Speicher (localStorage, wie bisher)
const KEEP_DAYS = 30;           // Footprint-Minuten in der IndexedDB
const SEC_HOURS = 24;           // Sekunden-Daten (Speed of Tape) nur für die letzten Stunden
const NOSEEK_HOURS = 24;        // Börsen ohne Sprung: wie bisher höchstens ein Tag am Stück
const DB_CHUNK = 12 * 3600e3;   // aus dem Speicher höchstens so viel je Schritt
const BATCH = 16;               // Seiten je Runde (danach wird gespeichert, und ein anderes Fenster kommt dran)
const SEAM_TRIES = 4;           // so oft vergeblich auf einen Trade nach dem Live-Beginn gewartet (≈ 4,5 s) → Naht gilt als geschlossen
const MAX_MIN = 30000;          // Minuten im Arbeitsspeicher (≈ 3 Wochen)
const MINUTE = 60000;
const RB_KEY = 'tqi-charts:fp-rb';
const keyOf = (t, buy) => t * 2 + (buy ? 1 : 0);
const floorMin = (t) => Math.floor(t / MINUTE) * MINUTE;
const ceilMin = (t) => Math.ceil(t / MINUTE) * MINUTE;

/** Abgedeckte Zeitbereiche [a, b) in ms – sortiert, ohne Überlappung. „Abgedeckt“ = alle Trades dieses Bereichs sind da. */
export class Cov {
  constructor(list) { this.l = []; if (Array.isArray(list)) for (const x of list) if (Array.isArray(x)) this.add(+x[0], +x[1]); }
  /** Bereich [a, b) dazunehmen; berührende und überlappende Stücke verschmelzen. */
  add(a, b) {
    if (!(a < b)) return;
    const l = this.l;
    let i = 0;
    while (i < l.length && l[i][1] < a) i++;
    let j = i;
    while (j < l.length && l[j][0] <= b) { a = Math.min(a, l[j][0]); b = Math.max(b, l[j][1]); j++; }
    l.splice(i, j - i, [a, b]);
  }
  /** Bereich [a, b) herausnehmen. */
  cut(a, b) {
    if (!(a < b)) return;
    const out = [];
    for (const [x, y] of this.l) {
      if (y <= a || x >= b) { out.push([x, y]); continue; }
      if (x < a) out.push([x, a]);
      if (y > b) out.push([b, y]);
    }
    this.l = out;
  }
  _at(t) {
    let lo = 0, hi = this.l.length - 1;
    while (lo <= hi) { const m = (lo + hi) >> 1, s = this.l[m]; if (t < s[0]) hi = m - 1; else if (t >= s[1]) lo = m + 1; else return s; }
    return null;
  }
  has(t) { return !!this._at(t); }
  covers(a, b) { const s = this._at(a); return !!s && s[1] >= b; }
  overlaps(a, b) { for (const [x, y] of this.l) if (x < b && y > a) return true; return false; }
  /** Beginn des Stücks, in dem t liegt (null = nicht abgedeckt). */
  startOf(t) { const s = this._at(t); return s ? s[0] : null; }
  /** Höchste Lücke innerhalb [a, b): [x, y) oder null. */
  gapTop(a, b) {
    if (!(a < b)) return null;
    let y = b;
    for (let i = this.l.length - 1; i >= 0; i--) {
      const [s, e] = this.l[i];
      if (s >= y) continue;                                  // liegt ganz darüber
      if (e >= y) { y = s; if (y <= a) return null; continue; } // deckt das obere Ende ab → darunter weitersuchen
      return [Math.max(a, e), y];
    }
    return [a, y];
  }
  /** Alle Lücken innerhalb [a, b), die höchste zuerst. */
  gaps(a, b) {
    const out = [];
    let y = b;
    while (a < y) { const g = this.gapTop(a, y); if (!g) break; out.push(g); y = g[0]; }
    return out;
  }
  /** Wie viel von [a, b) abgedeckt ist (ms). */
  measure(a, b) { let n = 0; for (const [x, y] of this.l) { const lo = Math.max(x, a), hi = Math.min(y, b); if (lo < hi) n += hi - lo; } return n; }
  /** Höchstes abgedecktes Stück innerhalb [a, b): [x, y) oder null. */
  topIn(a, b) {
    for (let i = this.l.length - 1; i >= 0; i--) { const [s, e] = this.l[i]; const x = Math.max(a, s), y = Math.min(b, e); if (x < y) return [x, y]; }
    return null;
  }
  list() { return this.l.map(x => [x[0], x[1]]); }
}

/**
 * Footprint-Daten: Kauf- (Ask) und Verkaufsvolumen (Bid) der aggressiven Orders je Minute und Preisstufe.
 * Grundlage für Footprint-Kerzen (beliebige Zeiteinheit, Stufen = Vielfache von rb) und Delta je Kerze.
 */
export class FootprintData {
  constructor(rb, secFrom = -Infinity) {
    this.rb = rb;
    this.secFrom = secFrom;   // Sekunden-Daten erst ab hier (Speicher sparen)
    this.min = new Map(); // Minute → { ver, rows: Map(Stufe → [bid, ask]) }
    this.sec = new Map(); // Sekunde → [Verkauf, Kauf, Trades] (Speed of Tape, Effort)
    this.cache = new Map();
    this.dirty = new Set(); // Minuten, die sich seit dem letzten Speichern geändert haben
    this.version = 0;
  }
  /** n = −1 (mit negativem q): einen schon gezählten Trade wieder herausnehmen. */
  add(t, p, q, buy, n = 1) {
    const mt = Math.floor(t / 60000) * 60000;
    let m = this.min.get(mt);
    if (!m) { m = { ver: 0, rows: new Map() }; this.min.set(mt, m); }
    const r = Math.round(p / this.rb);
    let c = m.rows.get(r);
    if (!c) { c = [0, 0]; m.rows.set(r, c); }
    c[buy ? 1 : 0] += q;
    if (n < 0) { if (c[0] < 1e-9) c[0] = 0; if (c[1] < 1e-9) c[1] = 0; if (!c[0] && !c[1]) m.rows.delete(r); }
    m.ver++; this.version++; this.dirty.add(mt);
    if (t < this.secFrom) return;
    const st = Math.floor(t / 1000);
    let x = this.sec.get(st);
    if (!x) { x = [0, 0, 0]; this.sec.set(st, x); }
    x[buy ? 1 : 0] += q; x[2] += n;
    if (n < 0 && x[2] <= 0) this.sec.delete(st);
  }
  /**
   * Eine Minute aus dem Speicher einsetzen – ersetzt, was für diese Minute schon da ist.
   * r = [Stufe, Bid, Ask, …], s = [Sekunde 0 … 59, Verkauf, Kauf, Trades, …] oder null.
   */
  setMinute(mt, r, s) {
    const rows = new Map();
    for (let i = 0; i + 2 < r.length; i += 3) rows.set(r[i], [r[i + 1], r[i + 2]]);
    const old = this.min.get(mt);
    if (rows.size || old) this.min.set(mt, { ver: (old ? old.ver : 0) + 1, rows });
    this.version++; this.dirty.delete(mt);
    if (mt + MINUTE <= this.secFrom) return;
    const s0 = mt / 1000;
    for (let k = 0; k < 60; k++) this.sec.delete(s0 + k);
    if (s) for (let i = 0; i + 3 < s.length; i += 4) this.sec.set(s0 + s[i], [s[i + 1], s[i + 2], s[i + 3]]);
  }
  /** Eine Minute zum Speichern: { r, s, ver }. */
  dump(mt) {
    const m = this.min.get(mt), r = [], s = [];
    if (m) for (const [k, c] of m.rows) r.push(k, c[0], c[1]);
    const s0 = mt / 1000;
    for (let k = 0; k < 60; k++) { const x = this.sec.get(s0 + k); if (x) s.push(k, x[0], x[1], x[2]); }
    return { r, s, ver: m ? m.ver : 0 };
  }
  /** Zellen einer Kerze [t0, t1): Map(Stufe → [bid, ask]) – fertige Kerzen werden zwischengespeichert. */
  bar(t0, t1) {
    const a = Math.floor(t0 / 60000) * 60000;
    let ver = 0;
    for (let mt = a; mt < t1; mt += 60000) { const m = this.min.get(mt); if (m) ver += m.ver * 1 + mt % 997; }
    const k = t0 + '|' + t1, hit = this.cache.get(k);
    if (hit && hit.ver === ver) return hit.cells;
    const cells = new Map();
    for (let mt = a; mt < t1; mt += 60000) {
      const m = this.min.get(mt);
      if (!m) continue;
      for (const [r, c] of m.rows) { const x = cells.get(r); if (x) { x[0] += c[0]; x[1] += c[1]; } else cells.set(r, [c[0], c[1]]); }
    }
    this.cache.set(k, { ver, cells });
    if (this.cache.size > 6000) this.cache.clear();
    return cells;
  }
  /** Summen [Verkauf, Kauf] über [t0, t1) – schnell, ohne die Zellen aufzubauen (Cum Delta). */
  tot(t0, t1) {
    let b = 0, a = 0;
    for (let mt = Math.floor(t0 / 60000) * 60000; mt < t1; mt += 60000) {
      const m = this.min.get(mt);
      if (!m) continue;
      if (m.tv !== m.ver) { let x = 0, y = 0; for (const c of m.rows.values()) { x += c[0]; y += c[1]; } m.tb = x; m.ta = y; m.tv = m.ver; }
      b += m.tb; a += m.ta;
    }
    return [b, a];
  }
  /** Alte Minuten verwerfen (Speicher). */
  prune(before) {
    for (const mt of this.min.keys()) if (mt < before) { this.min.delete(mt); this.dirty.delete(mt); }
    const sb = Math.floor(before / 1000);
    for (const k of this.sec.keys()) if (k < sb) this.sec.delete(k);
    this.cache.clear();
  }
}
/** Grund-Stufe für Footprint-Zellen: etwa 1/20000 des Preises, glatte Zahl (BTC ≈ 5, ETH ≈ 0,2). */
export function footprintStep(px) { return px > 0 ? niceStep(px / 20000) : 1; }

export class BigTrades extends Emitter {
  /**
   * opts (alles optional, für Tests ersetzbar):
   *   source(marketId, base) → { iter(opt) → Seiten rückwärts, seek (Sprung an eine Zeit möglich), host, local } | null
   *   db      Speicher für Footprint-Minuten (FpStore) oder null
   *   locks   navigator.locks oder null
   *   now(), sleep(ms), visible(), store (localStorage-Hülle)
   */
  constructor(opts = {}) {
    super();
    this.o = {
      source: () => null, db: null, locks: null, now: () => Date.now(), sleep,
      visible: () => typeof document === 'undefined' || document.visibilityState === 'visible',
      store: storage, wait: 3000, ...opts,
    };
    if (!this.o.pause) this.o.pause = this.o.sleep;   // Warten auf die Naht (in Tests eigene Uhr)
    this.key = null;
    this.list = [];
    this.keys = new Set();
    this.data = null;
    this.fpWanted = false;
  }
  get active() { return !!this.key; }
  get storeKey() { return 'tqi-charts:big:' + this.key; }
  /** Footprint-Daten, wenn sie gebraucht werden (gesammelt wird immer, sobald Trades geladen werden). */
  get fp() { return this.fpWanted && this.key ? this.data : null; }

  /** keepUsd = ab dieser Größe merken (der Anzeige-Filter liegt meist darüber); px = Kurs (für die Preisstufe). */
  start(marketId, base, keepUsd, px = 0) {
    const key = `${marketId}|${base}`;
    if (this.key === key) { this.keepUsd = Math.min(this.keepUsd, keepUsd); return; }
    this.stop();
    const now = this.o.now();
    Object.assign(this, { key, marketId, base, keepUsd });
    this.src = this.o.source(marketId, base) || { iter: null, seek: false, host: marketId, local: true };
    this.list = []; this.keys = new Set(); this.pending = null; this.sorted = true;
    // boundary = Beginn des Live-Stücks dieser Sitzung (zunächst die Uhr, genau ab dem ersten Live-Trade)
    this.started = now; this.boundary = now; this.liveSeen = false;
    this.liveFrom = null; this.lastT = -Infinity; this.liveEdge = []; this.liveHead = [];
    this.cov = new Cov();        // was im Arbeitsspeicher vollständig ist
    this.dbCov = null;           // was gespeichert ist (auf Minuten), null = noch nicht nachgesehen
    this.dbAt = 0;
    this.knownTop = null;        // ohne Live-Stream: bis hierher reicht die jüngste Seite
    this.floor = -Infinity;      // tiefer liefert die Börse nichts (nur letzte Trades)
    this.target = now; this.win = null;
    this.its = [];               // offene Abfragen: { it, pos, edge }
    this.stucks = [];            // zurückgestellte Lücken { a, b, n, until }: die Börse hatte dafür nichts Neues (je Lücke gezählt)
    this.loading = false; this.done = false; this.limited = false; this.error = null;
    this.seekOk = !!this.src.seek;
    this.pace = 0;
    this.data = new FootprintData(this._rb(key, px), now - SEC_HOURS * 3600e3);
    this.store = this.o.db && !this.src.local ? this.o.db : null;
    const saved = this.o.store.get(this.storeKey, null);
    if (saved && Array.isArray(saved.l)) for (const [t, p, q, b] of saved.l) if (t < this.boundary) this._push({ t, p, q, buy: !!b, usd: p * q });
    this.emit('change');
  }
  stop() {
    this.save();
    this.key = null; this.list = []; this.keys = new Set(); this.its = []; this.pending = null; this.data = null; this.loading = false;
  }
  /** Preisstufe des Coins: einmal festgelegt, bleibt sie gleich (sonst passten gespeicherte Minuten nicht mehr). */
  _rb(key, px) {
    const all = this.o.store.get(RB_KEY, {}) || {};
    let rb = +all[key];
    if (!(rb > 0) || (px > 0 && (px / rb > 400000 || px / rb < 1000))) {
      rb = footprintStep(px);
      if (px > 0) { all[key] = rb; this.o.store.set(RB_KEY, all); }
    }
    return rb;
  }
  /** Footprint wird gebraucht (ja/nein). Gesammelt wird ohnehin – so ist er sofort da, wenn man hineinzoomt. */
  footprint(on) { this.fpWanted = !!on; }
  /** Ab hier reicht die zusammenhängende Historie bis jetzt (für Speed of Tape, Effort, Delta). */
  get fpFrom() {
    if (!this.key) return Infinity;
    const top = this.liveFrom ?? this.knownTop;
    if (top == null) return Infinity;
    const s = this.cov.startOf(this.liveFrom != null ? top : top - 1);
    return s == null ? Infinity : s;
  }
  /** Sind alle Trades von [t0, t1) da? Die laufende Kerze zählt mit, solange live Trades kommen (Live-Stück ohne Ende). */
  covered(t0, t1) { return !!this.key && this.cov.covers(t0, t1); }
  /** Gibt es für [t0, t1) überhaupt etwas (auch unvollständig)? */
  some(t0, t1) { return !!this.key && this.cov.overlaps(t0, t1); }

  save() {
    if (!this.key) return;
    const cut = this.o.now() - KEEP_HOURS * 3600e3;
    const l = this._sorted().filter(x => x.t >= cut).slice(-8000).map(x => [x.t, +x.p.toPrecision(8), +x.q.toPrecision(6), x.buy ? 1 : 0]);
    this.o.store.set(this.storeKey, { v: 1, l });
    this._persist().catch(() => {});
  }
  _push(o) {
    const k = keyOf(o.t, o.buy);
    if (this.keys.has(k)) return false;
    this.keys.add(k);
    const last = this.list[this.list.length - 1];
    if (last && last.t > o.t) this.sorted = false;
    this.list.push(o);
    return true;
  }
  _sorted() {
    if (!this.sorted) { this.list.sort((a, b) => a.t - b.t); this.sorted = true; }
    return this.list;
  }

  /**
   * Live-Trade (einzelner aggTrade). Gleiche Zeit + Seite wie der vorige → gleiche Marktorder.
   * Der erste Trade eines Live-Stücks markiert nur die Grenze: er selbst und alles davor kommt mit der Historie.
   * So fehlt an der Nahtstelle kein Trade, und keiner zählt doppelt – unabhängig von der Uhr des Geräts.
   */
  onTrade(tr) {
    if (!this.key || !(tr.p > 0) || !(tr.q > 0)) return;
    if (this.liveFrom == null) {
      this.liveFrom = tr.t + 1; this.lastT = tr.t; this.liveEdge = []; this.liveHead = [tr];
      if (!this.liveSeen) { this.liveSeen = true; this.boundary = tr.t + 1; }
      this.cov.add(this.liveFrom, Infinity);
      this._aim();
      this._pump();
      return;
    }
    // weitere Trades derselben Millisekunde wie der erste: gemerkt für den Fall, dass die Börse die Naht nicht bestätigt
    if (tr.t < this.liveFrom) { if (tr.t === this.liveFrom - 1) this.liveHead.push(tr); return; }
    if (this.stucks.length && !this.loading && this._retryDue()) this._pump();
    this.data.add(tr.t, tr.p, tr.q, tr.buy);
    if (tr.t > this.lastT) { this.lastT = tr.t; this.liveEdge = [tr]; } else if (tr.t === this.lastT) this.liveEdge.push(tr);
    // laufende Orders dieser Millisekunde: je Seite eine (auch wenn Kauf und Verkauf sich in derselben ms abwechseln)
    let pd = this.pending;
    if (pd && pd.t !== tr.t) { if (this._flush()) this.emit('change'); pd = null; }
    if (!pd) pd = this.pending = { t: tr.t, o: [null, null] };
    const k = tr.buy ? 1 : 0, was = pd.o[k] ? pd.o[k].usd : 0;
    const o = pd.o[k] || (pd.o[k] = { t: tr.t, buy: tr.buy, q: 0, usd: 0, p: tr.p });
    o.q += tr.q; o.usd += tr.p * tr.q; o.p = o.usd / o.q;
    if (o.usd >= this.keepUsd && was < this.keepUsd) this.emit('change');
  }
  /** Die laufenden Orders (letzte Millisekunde) in die Liste übernehmen. true = es kam eine dazu. */
  _flush() {
    const pd = this.pending;
    this.pending = null;
    let any = false;
    if (pd) for (const o of pd.o) if (o && o.usd >= this.keepUsd && this._push({ t: o.t, p: o.p, q: o.q, buy: o.buy, usd: o.usd })) any = true;
    return any;
  }
  /**
   * Der Live-Stream ist abgerissen (oder wird neu verbunden): das Live-Stück endet beim letzten Trade. Dessen
   * Millisekunde kann unvollständig sein – ihre Trades kommen wieder heraus und mit der Lücke neu. Der nächste
   * Live-Trade beginnt ein neues Stück, die Lücke dazwischen wird nachgeladen.
   */
  liveBreak() {
    if (!this.key || this.liveFrom == null) return;
    const end = Math.max(this.lastT, this.liveFrom);
    for (const tr of this.liveEdge) this.data.add(tr.t, tr.p, -tr.q, tr.buy, -1);
    if (this.pending && this.pending.t >= end) this.pending = null; else this._flush();
    this.cov.cut(end, Infinity);
    this.knownTop = Math.max(this.knownTop ?? -Infinity, end);
    this.liveFrom = null; this.liveEdge = [];
    this.emit('change');
  }

  /** Alle Orders ab minUsd (inkl. der gerade laufenden). */
  orders(minUsd) {
    const out = this._sorted().filter(x => x.usd >= minUsd);
    const pd = this.pending;
    if (pd) for (const o of pd.o) if (o && o.usd >= minUsd) out.push({ ...o });
    return out;
  }

  /**
   * Sagen, was gebraucht wird (bei jedem Verschieben des Charts):
   *  · zusammenhängend ab jetzt zurück bis zur Zeit t (erste sichtbare Kerze) – höchstens maxHours (Big Trades, Speed
   *    of Tape) bzw. bei Börsen ohne Sprung an eine Zeit auch fpHours (Footprint, höchstens NOSEEK_HOURS), wie bisher;
   *  · win = [t0, t1): der Bereich, in dem der Footprint gerade gezeichnet wird – er kommt zuerst, auch wenn er weit
   *    zurückliegt: aus dem Speicher (jede Börse, bis KEEP_DAYS zurück) und von der Börse, wenn sie an eine Zeit
   *    springen kann und so alte Trades noch herausgibt (src.back, z. B. Binance Perp 48 Std.). fpHours = 0 = aus.
   * Das Ziel folgt der Ansicht: wer wieder nach vorn schiebt, lädt Älteres nicht weiter (was da ist, bleibt).
   */
  want(t, maxHours = 4, win = null, fpHours = 0) {
    if (!this.key) return;
    this.wantArgs = [t, maxHours, win, fpHours];
    this._aim();
    this._pump();
  }
  /** Ziele aus dem letzten want() neu setzen – gerechnet ab dem jetzigen Live-Stück (nach einem Abbruch ab dem neuen). */
  _aim() {
    const [t, maxHours, win, fpHours] = this.wantArgs || [Infinity, 0, null, 0];
    const H = 3600e3, b = this.liveFrom ?? this.knownTop ?? this.boundary;
    const contig = Math.max(maxHours, this.seekOk ? 0 : Math.min(fpHours, NOSEEK_HOURS));
    this.target = Math.max(Math.min(t, b), b - contig * H);
    const w = fpHours > 0 && win ? [Math.max(win[0], b - KEEP_DAYS * 24 * H), win[1]] : null;
    this.win = w && w[0] < w[1] ? w : null;
  }
  /** Tiefer gibt die Börse nichts heraus: gemerkt (floor) bzw. ihre feste Grenze (src.back = so weit zurück ab jetzt). */
  _netFloor() { return Math.max(this.floor, this.src.back > 0 ? this.o.now() - this.src.back : -Infinity); }
  /** Gewünschte Bereiche [a, b, istFenster], der wichtigste zuerst: sichtbares Fenster, dann zusammenhängend ab jetzt. */
  _ranges() {
    const top = this.liveFrom ?? this.knownTop ?? Infinity, out = [];
    if (this.win && this.win[0] < Math.min(this.win[1], top)) out.push([this.win[0], Math.min(this.win[1], top), true]);
    if (this.target < top) out.push([this.target, top, false]);
    return out;
  }

  /**
   * Liegt die Lücke [a, b) (noch) in einem Bereich, der gebraucht wird und den die Börse liefern kann? Eine zurückgestellte
   * Lücke, die nach dem Verschieben des Charts niemand mehr braucht, wird nicht weiter abgewartet (siehe _pump).
   */
  _wantsGap(a, b) {
    const fl = this._netFloor();
    for (const [ra, rb, isWin] of this._ranges()) {
      if (isWin && !this.seekOk) continue;
      const lo = Math.max(ra, fl);
      if (lo < rb && a < rb && b > lo) return true;
    }
    return false;
  }
  /** Ist [a, b) (noch) genau eine Lücke? */
  _isGap(a, b) { const g = this.cov.gapTop(a, b); return !!g && g[0] === a && g[1] === b; }
  /** Eintrag der zurückgestellten Lücke [a, b) – oder null. */
  _stuckOf(a, b) { for (const s of this.stucks) if (s.a === a && s.b === b) return s; return null; }
  /** Die zurückgestellte Naht zum Live-Stück, sonst die erste zurückgestellte Lücke – oder null (Anzeige, Tests). */
  get stuck() { return this.stucks.find(s => s.b === this.liveFrom) || this.stucks[0] || null; }
  /** Ist eine zurückgestellte Lücke wieder an der Reihe (Wartezeit um), und wird sie noch gebraucht? */
  _retryDue() {
    const now = this.o.now();
    for (const s of this.stucks) if (now >= s.until && this._wantsGap(s.a, s.b)) return true;
    return false;
  }
  /**
   * Die höchste Lücke, die von der Börse geladen werden kann: erst im sichtbaren Fenster (mit Sprung), dann rückwärts
   * ab jetzt. Zurückgestellte Lücken (stucks) werden übersprungen, bis ihre Wartezeit um ist – jede für sich gezählt:
   * sonst setzten sich zwei Lücken, für die die Börse nichts Neues hat, gegenseitig immer wieder auf Anfang, und es
   * würde ohne Ende alle 1–2 Sekunden nachgefragt.
   */
  _nextGap() {
    const fl = this._netFloor(), now = this.o.now();
    // was inzwischen (teilweise) geladen ist, ist nicht mehr zurückgestellt
    if (this.stucks.length) this.stucks = this.stucks.filter(s => this._isGap(s.a, s.b));
    for (const [a, b, isWin] of this._ranges()) {
      if (isWin && !this.seekOk) continue;
      const lo = Math.max(a, fl);
      if (!(lo < b)) continue;
      if (!this.stucks.length) { const g = this.cov.gapTop(lo, b); if (g) return g; continue; }
      for (const g of this.cov.gaps(lo, b)) { const st = this._stuckOf(g[0], g[1]); if (!st || now >= st.until) return g; }
    }
    return null;
  }

  async _pump() {
    if (this.loading || !this.key || !this.data) return;
    const key = this.key, d = this.data, same = () => this.key === key && this.data === d;
    this.loading = true; this.error = null;
    let fails = 0;
    try {
      // kurz auf den ersten Live-Trade warten: er legt die Grenze zwischen Historie und Live fest
      while (same() && !this.liveSeen && this.o.now() - this.started < this.o.wait) await this.o.sleep(50);
      while (same()) {
        if (this.store) await this._dbRefresh();
        if (!same()) return;
        // erst alles Gewünschte aus dem Speicher – auch Älteres, das die Börse nicht mehr herausgibt
        const part = this._dbNext();
        if (part) { await this._fromDb(part); if (same()) this.emit('change'); continue; }
        const gap = this._nextGap();
        if (!gap) {
          // Nur noch die Naht zum Live-Stück ist offen: kurz warten und wieder versuchen, bis ein späterer Trade sie
          // bestätigt – oder sie nach SEAM_TRIES Versuchen als geschlossen gilt (ruhiger Markt). Gewartet wird nur,
          // solange die Naht noch gebraucht wird: wer den Chart inzwischen weit zurückgeschoben hat, braucht sie nicht
          // mehr – sonst bliebe „lädt Historie …“ für immer stehen (sie kommt wieder dran, sobald sie gebraucht wird).
          const st = this.liveFrom != null ? this.stucks.find(x => x.b === this.liveFrom) : null;
          if (st && this.src.iter && st.n <= SEAM_TRIES && this._wantsGap(st.a, st.b)) { await this.o.pause(250); continue; }
          break;
        }
        if (!this.src.iter) { this.done = true; this.limited = true; break; }
        if (!this.o.visible()) { await this.o.sleep(1000); continue; }
        try {
          await this._locked(() => this._pages(key, d));
          fails = 0;                                      // weiter oben in der Schleife: nächste Lücke, Naht abwarten oder fertig
        } catch (e) {
          if (!same()) return;
          this.its = [];
          this.error = e && e.message ? e.message : String(e);
          if (++fails > 4) { console.warn('Trade-Historie', e); break; }
          this.emit('change');
          await this.o.sleep(Math.min(30000, 2000 * fails * fails));
          if (same()) this.error = null;
        }
      }
    } finally {
      if (same()) { this.loading = false; this._trim(); this.emit('change'); }
    }
  }
  /** Abfragen an eine Börse nacheinander – über alle Fenster hinweg. */
  _locked(fn) {
    const L = this.o.locks;
    return L && L.request ? L.request('tqi-rest:' + (this.src.host || this.marketId), fn) : fn();
  }
  /** Eine Runde Seiten. false = nichts mehr zu tun (oder gerade nichts ladbar). */
  async _pages(key, d) {
    const same = () => this.key === key && this.data === d;
    let more = true;
    for (let i = 0; i < BATCH && same(); i++) {
      if (this.store) await this._dbRefresh(i === 0);   // hat inzwischen ein anderes Fenster gespeichert?
      if (!same()) return false;
      if (this._dbNext()) break;                         // erst aus dem Speicher (macht die Schleife in _pump)
      const gap = this._nextGap();
      if (!gap) { more = false; break; }
      const ok = await this._page(gap);
      if (!same()) return false;
      this.emit('change');
      // Neue Abfrage, aber die Lücke ist geblieben, wie sie war: die Börse hat dafür nichts Neues. Typisch ist die letzte
      // Millisekunde vor dem Live-Beginn – sie gilt erst als vollständig, wenn ein späterer Trade da ist. Diese Lücke
      // zurückstellen (erst die anderen laden) und später wieder versuchen: 0,3 s, 0,6 s … höchstens alle 30 s,
      // angestoßen vom nächsten Live-Trade oder vom nächsten Verschieben des Charts.
      const stuck = this._newQ && this._isGap(gap[0], gap[1]);
      if (stuck) {
        let st = this._stuckOf(gap[0], gap[1]);
        if (!st) { st = { a: gap[0], b: gap[1], n: 0, until: 0 }; this.stucks.push(st); if (this.stucks.length > 8) this.stucks.shift(); }
        st.n++; st.until = this.o.now() + Math.min(30000, 300 * 2 ** (st.n - 1));
      }
      if (this.pace > 0) await this.o.sleep(this.pace);
      if (!ok && !stuck) break;
    }
    if (same()) await this._persist();
    return more;
  }
  /**
   * Eine Seite Trades für die Lücke [a, b). Die Seiten kommen rückwärts; die tiefste Millisekunde einer Seite kann auf
   * der nächsten weitergehen – ihre Trades werden zurückgehalten, bis sie vollständig ist. Gezählt wird nur, was noch
   * nicht abgedeckt ist. false = diese Abfrage ist am Ende.
   */
  async _page(gap) {
    const key = this.key, d = this.data, seek = this.seekOk;
    // passende offene Abfrage: genau an der Lücke – sonst (ohne Sprung) die nächsthöhere, sie überspringt Bekanntes
    let q = this.its.find(x => x.pos === gap[1]);
    if (!q && !seek) q = this.its.filter(x => x.pos != null && x.pos > gap[1]).sort((x, y) => x.pos - y.pos)[0];
    this._newQ = !q;
    if (!q) {
      q = { it: this.src.iter(seek && Number.isFinite(gap[1]) ? { before: gap[1] } : {}), pos: null, edge: [], want: gap[1] };
      this.its.push(q);
      if (this.its.length > 3) this.its.splice(0, this.its.length - 3);
    }
    const r = await q.it.next();
    if (this.key !== key || this.data !== d) return false;
    const drop = () => { const i = this.its.indexOf(q); if (i >= 0) this.its.splice(i, 1); };
    const noMore = (t) => { this.floor = Math.max(this.floor, Number.isFinite(t) ? t : this.o.now()); };
    if (r.done) {
      // nichts Älteres mehr von der Börse: was zurückgehalten war, ist vollständig; tiefer wird nicht mehr gefragt
      if (q.pos != null) { this._apply(q.edge); this.cov.add(q.pos - 1, q.pos); noMore(q.pos - 1); } else noMore(gap[1]);
      drop(); this.done = true;
      return false;
    }
    const page = r.value || {}, trades = [];
    let minT = Infinity, maxT = -Infinity;
    for (const tr of page.trades || []) {
      if (!(tr.p > 0) || !(tr.q > 0) || !Number.isFinite(tr.t)) continue;
      trades.push(tr);
      if (tr.t < minT) minT = tr.t;
      if (tr.t > maxT) maxT = tr.t;
    }
    this.pace = +page.pace || 0;
    if (!trades.length) { if (page.limited) { drop(); this.limited = true; this.done = true; noMore(gap[1]); return false; } return true; }
    // obere Grenze der Seite: bei einem Sprung sagt sie die Börse (upto). Sonst beginnt die Abfrage bei den jüngsten
    // Trades – deren letzte Millisekunde gilt als unvollständig (dort kann gerade noch ein Trade dazukommen).
    let pos = q.pos;
    const first = pos == null;
    if (first) {
      pos = Number.isFinite(page.upto) ? page.upto : maxT;
      if (!Number.isFinite(page.upto)) {
        this.knownTop = Math.max(this.knownTop ?? -Infinity, pos);
        // Sprung verlangt, aber die Börse hat von vorn geliefert: weit entfernte Bereiche so nicht laden (wäre alles dazwischen)
        if (seek && Number.isFinite(q.want) && q.want < minT - 15 * MINUTE) { this.seekOk = false; this._aim(); }
        // Naht zum Live-Stück: die Börse zeigt auch nach mehreren Versuchen (≈ 4,5 s) keinen Trade ab dem Live-Beginn.
        // Dann ist seit dem letzten Trade dieser Seite nichts mehr passiert (ruhiger Markt) – die Seite gilt bis zum
        // Live-Beginn als vollständig. Kennt die Börse den ersten Live-Trade selbst (noch) nicht, zählt er aus dem Stream.
        const st = this._stuckOf(gap[0], gap[1]);
        if (st && st.n >= SEAM_TRIES && gap[1] === this.liveFrom && maxT < gap[1]) {
          pos = gap[1];
          if (maxT < gap[1] - 1) for (const tr of this.liveHead) trades.push(tr);
        }
      }
    }
    const final = !!page.limited;
    const use = [], hold = [];
    for (const tr of (q.edge.length ? q.edge.concat(trades) : trades)) {
      if (tr.t >= pos) continue;
      if (tr.t > minT) use.push(tr); else hold.push(tr);
    }
    this._apply(use);
    const lo = minT + 1;
    if (lo < pos) this.cov.add(lo, pos);
    q.pos = lo; q.edge = final ? [] : hold;
    if (final) { drop(); this.limited = true; this.done = true; noMore(lo); return false; }
    return true;
  }
  /** Vollständige Millisekunden zählen – nur, was noch nicht abgedeckt ist. Gleiche Zeit + Seite = eine Order. */
  _apply(trades) {
    if (!trades.length) return;
    const d = this.data, cov = this.cov, groups = new Map();
    for (const tr of trades) {
      if (cov.has(tr.t)) continue;
      d.add(tr.t, tr.p, tr.q, tr.buy);
      const k = keyOf(tr.t, tr.buy);
      let o = groups.get(k);
      if (!o) { o = { t: tr.t, buy: tr.buy, q: 0, usd: 0 }; groups.set(k, o); }
      o.q += tr.q; o.usd += tr.p * tr.q;
    }
    for (const o of groups.values()) this._hist(o);
  }
  _hist(o) { if (o.usd >= this.keepUsd && o.q > 0) this._push({ t: o.t, p: o.usd / o.q, q: o.q, buy: o.buy, usd: o.usd }); }

  // ---------------------------------------------------------------- Speicher (IndexedDB)
  /** Verzeichnis des Gespeicherten neu lesen (höchstens alle paar Sekunden; force = jetzt). */
  async _dbRefresh(force) {
    const st = this.store;
    if (!st) return;
    if (!force && this.dbCov && this.o.now() - this.dbAt < 4000) return;
    const key = this.key, d = this.data;
    const meta = await st.meta(key);
    if (this.key !== key || this.data !== d) return;
    this.dbAt = this.o.now();
    if (meta === undefined) { this.store = null; return; }               // Speicher nicht benutzbar → ohne
    // einmal je Seitenaufruf bei allen Coins aufräumen (auch bei denen, die nicht mehr geöffnet werden)
    if (st.sweep && !st._swept) { st._swept = true; st.sweep(this.o.now() - KEEP_DAYS * 86400e3).catch(() => {}); }
    if (meta && meta.rb !== d.rb) { await st.clear(key); if (this.key === key) this.dbCov = new Cov(); return; } // anderes Raster: neu beginnen
    const c = new Cov(meta ? meta.cov : []);
    if (!this.dbCov) {
      const old = this.o.now() - KEEP_DAYS * 86400e3;
      if (c.l.length && c.l[0][0] < old) { c.cut(-Infinity, old); st.prune(key, old); }
    }
    this.dbCov = c;
  }
  /**
   * Das höchste gespeicherte Stück, das gebraucht wird und noch nicht im Arbeitsspeicher ist: ganze Minuten [x, y),
   * höchstens DB_CHUNK – oder null. Gesucht wird in allen Lücken der gewünschten Bereiche, auch dort, wo die Börse
   * nichts mehr herausgibt.
   */
  _dbNext() {
    if (!this.store || !this.dbCov) return null;
    // die laufende Minute nie aus dem Speicher ersetzen (sie füllt sich hier gerade live)
    const lim = this.liveFrom != null ? floorMin(this.lastT - 2000) : Infinity;
    for (const [a, b] of this._ranges()) {
      for (const g of this.cov.gaps(a, Math.min(b, lim))) {
        const part = this.dbCov.topIn(g[0], g[1]);
        if (!part) continue;
        const y = Math.min(ceilMin(part[1]), lim), x = Math.max(floorMin(part[0]), y - DB_CHUNK);
        if (x < y) return [x, y];
      }
    }
    return null;
  }
  /** Ein gespeichertes Stück [x, y) (aus _dbNext) holen. */
  async _fromDb(part) {
    const st = this.store;
    const [x, y] = part;
    const key = this.key, d = this.data;
    const recs = await st.load(key, x, y);
    if (this.key !== key || this.data !== d) return true;
    if (!recs) { this.dbCov.cut(x, y); return true; }                    // Lesen ging nicht → dieses Stück eben neu laden
    for (const r of recs) {
      d.setMinute(r.mt, r.r || [], r.s || null);
      const o = r.o;
      if (o) for (let i = 0; i + 3 < o.length; i += 4) { const usd = o[i + 1] * o[i + 2]; if (usd >= this.keepUsd) this._push({ t: o[i], p: o[i + 1], q: o[i + 2], buy: !!o[i + 3], usd }); }
    }
    this.cov.add(x, y);
    if (this.seekOk) this.its = [];                                       // offene Abfragen passen nicht mehr zum Stand
    return true;
  }
  /** Vollständige Minuten speichern (alle 30 s, nach jeder Lade-Runde und beim Verlassen der Seite). */
  async _persist() {
    const st = this.store, d = this.data, key = this.key;
    if (!st || !d || !key || this._saving) return;
    // die laufende Minute ist erst fertig, wenn ein späterer Trade da ist
    const lim = this.liveFrom != null ? this.lastT : Infinity;
    const add = [];
    for (const [a, b] of this.cov.l) { const x = ceilMin(Math.max(a, 0)), y = floorMin(Math.min(b, lim)); if (x < y) add.push([x, y]); }
    if (!add.length) return;
    const inAdd = (mt) => add.some(([x, y]) => mt >= x && mt < y);
    const list = this._sorted(), recs = [];
    for (const mt of d.dirty) {
      if (!inAdd(mt)) continue;
      const rec = d.dump(mt);
      rec.mt = mt; rec.ku = this.keepUsd; rec.o = [];
      let lo = 0, hi = list.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].t < mt) lo = m + 1; else hi = m; }
      for (let i = lo; i < list.length && list[i].t < mt + MINUTE; i++) rec.o.push(list[i].t, list[i].p, list[i].q, list[i].buy ? 1 : 0);
      recs.push(rec);
    }
    if (!recs.length && this.dbCov && add.every(([x, y]) => this.dbCov.covers(x, y))) return;
    this._saving = true;
    try {
      const ok = await st.save(key, d.rb, add, recs);
      if (ok && this.key === key && this.data === d) {
        for (const r of recs) { const m = d.min.get(r.mt); if (!m || m.ver === r.ver) d.dirty.delete(r.mt); }
        if (this.dbCov) for (const [x, y] of add) this.dbCov.add(x, y);
      }
    } finally { this._saving = false; }
  }
  /** Arbeitsspeicher begrenzen: sehr alte, schon gespeicherte Minuten wieder freigeben (sie liegen im Speicher). */
  _trim() {
    const d = this.data;
    if (!d || d.min.size <= MAX_MIN || !this.store) return;
    const keys = [...d.min.keys()].sort((a, b) => a - b);
    let cut = keys[keys.length - Math.floor(MAX_MIN * 0.75)];
    const keep = Math.min(this.target, this.win ? this.win[0] : Infinity) - 3600e3;
    cut = Math.min(cut, floorMin(keep));
    for (const mt of d.dirty) if (mt < cut) cut = mt;                     // Ungespeichertes bleibt
    if (!(cut > keys[0])) return;
    d.prune(cut);
    this.cov.cut(-Infinity, cut);
    this.its = []; this.done = false;
  }

  info() {
    if (!this.key) return '';
    let from = this.fpFrom;
    if (!(from > 0) && this.data) { from = Infinity; for (const mt of this.data.min.keys()) if (mt < from) from = mt; }
    const mins = Number.isFinite(from) ? Math.max(0, Math.round((this.boundary - from) / 60000)) : 0;
    const span = mins >= 90 ? `${(mins / 60).toFixed(1).replace('.', ',')} Std.` : `${mins} Min.`;
    if (this.error) return `Historie: Fehler · live`;
    if (this.limited) return `Historie ${span} (Börse liefert nur letzte Trades) · live`;
    // sichtbarer Bereich (Footprint) noch nicht vollständig: so weit ist er – bzw. warum dort nichts mehr kommt
    const w = this.win;
    if (w) {
      const top = Math.min(w[1], this.liveFrom ?? this.knownTop ?? this.o.now()), fl = this._netFloor();
      if (w[0] < top && !this.cov.covers(w[0], top)) {
        const a = Math.max(w[0], fl);
        if (this.seekOk && a < top && !this.cov.covers(a, top)) {
          const pct = Math.min(99, Math.floor(this.cov.measure(a, top) / (top - a) * 100));
          return this.loading ? `lädt diesen Bereich … ${pct} %` : `dieser Bereich: ${pct} % geladen`;
        }
        if (this.src.back > 0 && w[0] < this.o.now() - this.src.back) return `älter als ${Math.round(this.src.back / 3600e3)} Std. – gibt die Börse nicht mehr heraus`;
      }
    }
    if (this.loading) return `lädt Historie … ${span}`;
    return `Historie ${span} · live`;
  }
}
