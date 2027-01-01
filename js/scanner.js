// Scanner (ab 1.9.7):
//  - Level-Scanner: welche Coins der Watchlist stehen gerade an einem Level? Gerechnet wird mit denselben Indikatoren wie
//    im Chart („Previous VWAPs pW / pM / pQ / pY“ und die Naked POCs aus „Naked Levels“), mit deinen Einstellungen.
//  - Mover-Scanner über alle USDT-Perpetuals von Binance (bis 1.9.19: Bybit): stärkste Bewegung (24 h, 1 h),
//    Volumen-Spikes, Funding-Extreme.
// Die Level einer abgeschlossenen Woche / eines Monats ändern sich nicht mehr: sie werden im Browser gemerkt und nur neu
// geladen, wenn eine neue Periode beginnt. Naked POCs kommen nach jedem Session-Ende neu.
import { MARKETS, ATAS_INFO, MAIN_MARKET, getJson, binancePerpTickers } from './exchanges.js';
import { BarStore } from './datafeed.js';
import { TYPES } from './indicators.js';
import { buildDayProfiles, autoRowSize } from './calc/profile.js';
import { Emitter, DAY, MIN, HOUR, tfMs, periodStart, sleep } from './util.js';
import { rollingVwap } from './calc/vwap.js';
import { barDelta, driverRow, spotPerpText } from './calc/flow.js';

const LV_KEY = 'tqi-charts:scan-lv';
const VOL_KEY = 'tqi-charts:scan-vol';
const INST_KEY = 'tqi-charts:scan-inst';
const FIND_KEY = 'tqi-charts:scan-find';
/** „Finden“ (ab 1.9.21): Fenster des Rolling VWAP in Tagen und Fenster für „Wer treibt?“ in Stunden. */
export const FIND_WINS = [365, 90], FLOW_HOURS = [4, 24];
/** Beschleunigung („zieht an“ / „lässt nach“): die letzte Stunde läuft klar stärker als der Schnitt der letzten 24 Stunden. */
export function accel(chg, chg1h) {
  if (!Number.isFinite(chg1h) || !Number.isFinite(chg)) return null;
  return chg1h > 0.3 && chg1h > chg / 8 ? 1 : chg1h < -0.3 && chg1h < chg / 8 ? -1 : 0;
}
/** Rolling VWAP 365 und 90 Tage aus Tageskerzen (OHLC4, wie der Indikator): { v365, s365, v90, s90, vb (üblicher Tagesumsatz) }. */
export function rvStats(daily, now = Date.now()) {
  const out = { v365: NaN, s365: NaN, v90: NaN, s90: NaN, vb: 0, n: daily.length };
  if (!daily.length) return out;
  for (const d of FIND_WINS) {
    const r = rollingVwap(daily, d * DAY, 'ohlc4', DAY), i = daily.length - 1;
    // nur, wenn das Fenster wirklich gefüllt ist (junge Coins haben noch kein Jahr)
    if (r.full[i] && r.sd[i] > 0) { out['v' + d] = r.vwap[i]; out['s' + d] = r.sd[i]; }
  }
  const day = Math.floor(now / DAY) * DAY;
  const done = daily.filter(b => b.t < day && b.v > 0).slice(-14);
  if (done.length >= 5) out.vb = median(done.map(b => b.v * (b.o + b.h + b.l + b.c) / 4));
  return out;
}
export const SCAN_MARKET = MAIN_MARKET;
/** Perioden der „Previous VWAPs“: Schalter im Indikator → Periode. */
export const LV_PERIODS = [['w', 'week', 'W'], ['m', 'month', 'M'], ['q', 'quarter', 'Q'], ['y', 'year', 'Y']];
export const SCAN_DEFAULT = { tab: 'level', near: 0.3, w: true, m: true, q: true, y: true, npoc: true, crypto: true, stock: false, other: false, minVol: 10, findWin: 365, flowH: 24 };

const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* Speicher voll */ } };
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN; };

/**
 * Art eines Binance-Symbols (Eintrag aus exchangeInfo) – mit denselben Namen wie zuvor bei Bybit: '' = Krypto, 'stock',
 * 'ETF', 'commodity', 'forex'. Alles außer den TradFi-Perpetuals ist Krypto. Bei den TradFi-Perpetuals entscheidet, was
 * Binance zur Art des Basiswerts nennt; sagt das nichts, der Name (Gold, Silber, Öl … = Rohstoff, Währungen = Forex),
 * sonst Aktie.
 */
export function binanceKind(x) {
  if (!x || x.contractType !== 'TRADIFI_PERPETUAL') return '';
  const txt = [x.underlyingType, ...(Array.isArray(x.underlyingSubType) ? x.underlyingSubType : [])].map(String).join(' ').toUpperCase();
  if (/COMMOD|METAL|ENERGY|AGRI/.test(txt)) return 'commodity';
  if (/FOREX|CURRENC|(^|[^A-Z])FX([^A-Z]|$)/.test(txt)) return 'forex';
  if (/ETF|FUND/.test(txt)) return 'ETF';
  if (/EQUIT|STOCK|SHARE/.test(txt)) return 'stock';
  const b = String(x.baseAsset || '').toUpperCase();
  if (/^(XAU|XAG|XPT|XPD|XCU|GOLD|SILVER|PLATINUM|PALLADIUM|COPPER|CL|WTI|BRENT|UKOIL|USOIL|NG|NATGAS)/.test(b)) return 'commodity';
  if (/^(EUR|GBP|JPY|AUD|CHF|CAD|NZD|CNH)/.test(b)) return 'forex';
  return 'stock';
}

export class Scanner extends Emitter {
  constructor(app) {
    super();
    this.app = app;
    this.lv = new Map();          // 'markt|coin' → Eintrag
    this.queue = [];
    this.running = 0;
    this.pending = new Set();
    this.movers = [];
    this.mvT = 0; this.mvErr = null;
    this.volBase = new Map();     // Symbol → mittlerer Tagesumsatz in $ (14 Tage)
    this.volT = 0; this.volBusy = false;
    this.inst = null;             // { kind: Symbol → Art (leer = Krypto, stock, ETF, commodity, forex), fundH: Symbol → Stunden, fundOk }
    this.hour = new Map();        // Symbol → { t, bars: [[Zeit, Eröffnung] …] } – 1-Minuten-Kerzen der letzten Stunde
    this.hourBusy = false;
    this.rv = new Map();          // „Finden“: Symbol → { t, v365, s365, v90, s90, vb } (Rolling VWAP aus Tageskerzen)
    this.rvBusy = false;
    this.flow = new Map();        // „Finden“: Symbol → { t, drv: { 4: Zeile, 24: Zeile }, sp: { 4: [Perp, Spot], 24: … } }
    this.flowBusy = false;
    const fc = read(FIND_KEY);
    if (fc && fc.src === SCAN_MARKET && fc.v) for (const [k, x] of Object.entries(fc.v)) if (Array.isArray(x) && Date.now() - x[0] < 6 * HOUR) this.rv.set(k, { t: x[0], v365: x[1] ?? NaN, s365: x[2] ?? NaN, v90: x[3] ?? NaN, s90: x[4] ?? NaN, vb: x[5] || 0 });
    const c = read(LV_KEY);
    if (c && c.v === 1 && c.e && typeof c.e === 'object') for (const [k, e] of Object.entries(c.e)) if (e && e.t) this.lv.set(k, e);
    const v = read(VOL_KEY);
    // (gemerkte Umsätze von vor 1.9.20 stammen von Bybit: nicht übernehmen)
    if (v && v.src === SCAN_MARKET && v.t && v.v && Date.now() - v.t < 12 * HOUR) { this.volT = v.t; for (const [k, x] of Object.entries(v.v)) this.volBase.set(k, x); }
  }
  get cfg() { return { ...SCAN_DEFAULT, ...(this.app.state.scan || {}) }; }
  setCfg(patch) { this.app.state.scan = { ...this.cfg, ...patch }; this.app._save(); this.emit('change'); }

  // ================================================================ Level
  /** Einstellungen des Indikators aus der eigenen Liste (falls er im Chart ist), sonst die Standardwerte. */
  _set(type) { const i = this.app.state.indicators.find(x => x.type === type); return { ...TYPES[type].defaults, ...(i ? i.s : {}) }; }
  /** Alles, wovon die Level abhängen: ändert sich etwas daran, wird neu gerechnet. */
  envSig() {
    const a = this.app, st = a.state, v = this._set('pvwap'), n = this._set('naked');
    return [a.sess.key, a.offset, a.vaStep, st.tpoRow || 0, st.tpoVince ? 'v' : '', v.source, n.pocBasis, n.tol, n.lookback, n.touchClose].join('|');
  }
  key(market, base) { return market + '|' + base; }
  entry(market, base) { return this.lv.get(this.key(market, base)) || null; }
  stale(e, now = Date.now()) {
    if (!e || e.env !== this.envSig()) return true;
    if (e.err) return now - e.t > 10 * MIN;
    const off = this.app.offset;
    for (const [k, kind] of LV_PERIODS) if (!e.per?.[k] || e.per[k].cur !== periodStart(now, kind, off)) return true;
    return now >= (e.nUntil || 0) || now - e.t > 6 * HOUR;
  }
  /** Diese Coins werden gebraucht: fehlende oder veraltete nachladen (zwei gleichzeitig). */
  want(list) {
    for (const { market, base } of list) {
      const m = MARKETS[market];
      if (!m || m.local || !base || (ATAS_INFO && base === ATAS_INFO.symbol)) continue;
      const k = this.key(market, base);
      if (this.pending.has(k) || !this.stale(this.lv.get(k))) continue;
      this.pending.add(k); this.queue.push({ market, base, k });
    }
    this._pump();
  }
  get busyCount() { return this.pending.size; }
  _pump() {
    while (this.running < 2 && this.queue.length) {
      const job = this.queue.shift();
      this.running++;
      this._compute(job.market, job.base).then((e) => { this.lv.set(job.k, e); }, (err) => {
        this.lv.set(job.k, { t: Date.now(), env: this.envSig(), err: String(err?.message || err).slice(0, 80) });
      }).finally(() => {
        this.running--; this.pending.delete(job.k);
        this._saveSoon(); this.emit('change');
        this._pump();
      });
    }
  }
  _saveSoon() {
    clearTimeout(this._st);
    this._st = setTimeout(() => {
      // höchstens 80 Coins merken (die zuletzt gerechneten)
      const all = [...this.lv.entries()].filter(([, e]) => !e.err).sort((a, b) => b[1].t - a[1].t).slice(0, 80);
      write(LV_KEY, { v: 1, e: Object.fromEntries(all) });
    }, 1500);
  }

  /** Level eines Coins rechnen – mit denselben Funktionen und Einstellungen wie die Indikatoren im Chart. */
  async _compute(market, base) {
    const app = this.app, now = Date.now(), offset = app.offset, sess = app.sess, env = this.envSig();
    const old = this.lv.get(this.key(market, base));
    const reuse = old && !old.err && old.env === env ? old : null;
    const S = new Map();
    const store = (tf) => S.get(tf) || null;
    const load = async (tf, from, count) => {
      let st = S.get(tf);
      if (!st) { st = new BarStore(market, base, tf); S.set(tf, st); }
      const byFrom = from != null ? Math.ceil((now - from) / tfMs(tf)) + 3 : 0;
      if (!st.bars.length) await st.loadLatest(Math.min(Math.max(count || 0, byFrom, 50), 40000));
      if (from != null) await st.ensureFrom(from);
    };
    const sessStart = (t) => { const x = sess.last(t); return x ? x[0] : periodStart(t, 'day', offset); };
    const baseCtx = { now, offset, sess, vaStep: app.vaStep, base, marketId: market, market: MARKETS[market], store, storeOf: (m, t) => store(t), feedOk: () => true, sessStart, theme: app.theme, replay: false, tz: app.tz };

    // ---- Previous VWAPs: nur die Perioden neu laden, die gewechselt haben (15m / 1h / 4h wie im Chart bis 15 Min.)
    const per = {};
    const sV = this._set('pvwap');
    const todo = [];
    for (const [k, kind] of LV_PERIODS) {
      const cur = periodStart(now, kind, offset);
      if (reuse?.per?.[k] && reuse.per[k].cur === cur) per[k] = reuse.per[k];
      else { per[k] = { cur }; todo.push(k); }
    }
    if (todo.length) {
      const s = { ...sV, w: false, m: false, q: false, y: false };
      for (const k of todo) s[k] = true;
      const ctx = { ...baseCtx, tf: '15m', tfMs: 15 * MIN, bars: [] };
      for (const n of TYPES.pvwap.needs(s, ctx)) await load(n.tf, n.from ?? null, n.count || 0);
      ctx.bars = store('15m')?.bars || store('1h')?.bars || store('4h')?.bars || [];
      const d = TYPES.pvwap.compute(s, ctx);
      for (const x of d.out || []) if (Number.isFinite(x.p?.vwap) && Number.isFinite(x.p?.sd)) per[x.P.k] = { cur: x.from, vwap: x.p.vwap, sd: x.p.sd };
    }

    // ---- Naked POCs (30-Min.-Profile wie „Naked Levels“)
    const sN = { ...this._set('naked'), poc: true, ufa: false, singles: false, tails: false, history: false };
    for (const n of TYPES.naked.needs(sN, baseCtx)) await load(n.tf, n.from ?? null, n.count || 0);
    const m30 = store('30m'), d1 = store('1D');
    let npoc = [], last = NaN;
    if (m30 && m30.bars.length) {
      last = m30.bars[m30.bars.length - 1].c;
      const tpoRow = app.state.tpoRow > 0 ? app.state.tpoRow : 0;
      const rowAuto = tpoRow || (d1 && d1.bars.length ? autoRowSize(d1.bars, app.state.tpoVince === true) : 0);
      const cache = new Map();
      const ctx = {
        ...baseCtx, tf: '30m', tfMs: 30 * MIN, bars: m30.bars,
        profiles: (rs) => { const r = rs > 0 ? rs : rowAuto; if (!(r > 0)) return null; if (!cache.has(r)) cache.set(r, buildDayProfiles(m30.bars, { rowSize: r, sess, now })); return cache.get(r); },
      };
      const d = TYPES.naked.compute(sN, ctx);
      npoc = (d.items || []).filter(x => x.kind === 'poc' && (x.st === 'open' || x.st === 'touched') && Number.isFinite(x.p))
        .map(x => ({ p: x.p, n: x.label, st: x.st === 'touched' ? 1 : 0 }));
      // nur die 30 nächsten zum Kurs merken
      npoc.sort((a, b) => Math.abs(a.p - last) - Math.abs(b.p - last));
      npoc = npoc.slice(0, 30);
    }
    const sx = sess.of(now) || sess.last(now);
    const nUntil = sx && sx[1] > now ? sx[1] + 2 * MIN : periodStart(now, 'day', offset) + DAY + 2 * MIN;
    return { t: now, env, per, npoc, nUntil, last };
  }

  /** Alle Level eines Coins als Liste { n: Name, p: Preis, g: Gruppe (w, m, q, y, npoc), st } – nach den Schaltern gefiltert. */
  levels(market, base, cfg = this.cfg) {
    const e = this.entry(market, base);
    if (!e || e.err) return null;
    const out = [];
    for (const [k, , tag] of LV_PERIODS) {
      const p = e.per?.[k];
      if (!cfg[k] || !p || !Number.isFinite(p.vwap)) continue;
      out.push({ n: `p${tag} VAH`, p: p.vwap + p.sd, g: k }, { n: `p${tag} VWAP`, p: p.vwap, g: k }, { n: `p${tag} VAL`, p: p.vwap - p.sd, g: k });
    }
    if (cfg.npoc) for (const x of e.npoc || []) out.push({ n: x.n, p: x.p, g: 'npoc', st: x.st });
    return out;
  }
  /**
   * Nächstes Level zum Kurs: { n, p, g, d: Abstand in % (plus = Level liegt über dem Kurs), touched }.
   * Ein Naked POC, den der Kurs seit der letzten Rechnung überlaufen hat, gilt als „berührt“.
   */
  nearest(market, base, price, cfg = this.cfg) {
    const all = this.near(market, base, price, cfg);
    return all && all.length ? all[0] : null;
  }
  /** Alle Level, sortiert nach Abstand zum Kurs. */
  near(market, base, price, cfg = this.cfg) {
    const lv = this.levels(market, base, cfg);
    if (!lv || !(price > 0)) return null;
    const e = this.entry(market, base);
    return lv.map(x => {
      const crossed = x.g === 'npoc' && e.last > 0 && ((e.last < x.p && price >= x.p) || (e.last > x.p && price <= x.p));
      return { ...x, d: (x.p / price - 1) * 100, touched: !!x.st || crossed };
    }).sort((a, b) => Math.abs(a.d) - Math.abs(b.d));
  }

  // ================================================================ Mover (alle USDT-Perpetuals von Binance)
  /**
   * Art jedes Symbols (Krypto, Aktie, ETF, Rohstoff, Forex) und der Abstand der Funding-Abrechnungen – einmal am Tag von
   * Binance. kind enthält nur handelbare USDT-Perpetuals; ist die Abfrage nicht gelungen, bleibt kind leer (dann wird
   * nichts ausgefiltert und alles zählt als Krypto).
   */
  async _instTypes() {
    if (this.inst) return this.inst;
    const c = read(INST_KEY);
    if (c && c.src === SCAN_MARKET && c.t && Date.now() - c.t < DAY && c.v) {
      this.inst = { kind: new Map(Object.entries(c.v)), fundH: new Map(Object.entries(c.f || {})), fundOk: !!c.fo };
      return this.inst;
    }
    const [info, fi] = await Promise.all([
      getJson('https://fapi.binance.com/fapi/v1/exchangeInfo', { retries: 1, timeout: 30000 }),
      getJson('https://fapi.binance.com/fapi/v1/fundingInfo', { retries: 0 }).catch(() => null),
    ]);
    const kind = new Map(), fundH = new Map();
    for (const x of info?.symbols || []) {
      if (!x || x.quoteAsset !== 'USDT' || x.status !== 'TRADING') continue;
      if (x.contractType !== 'PERPETUAL' && x.contractType !== 'TRADIFI_PERPETUAL') continue;
      kind.set(String(x.symbol), binanceKind(x));
    }
    // Binance nennt nur die Symbole mit abweichendem Abstand – alle anderen rechnen alle 8 Stunden ab
    if (Array.isArray(fi)) for (const x of fi) if (+x?.fundingIntervalHours > 0) fundH.set(String(x.symbol), +x.fundingIntervalHours);
    const out = { kind, fundH, fundOk: Array.isArray(fi) };
    if (kind.size) { this.inst = out; write(INST_KEY, { t: Date.now(), src: SCAN_MARKET, v: Object.fromEntries(kind), f: Object.fromEntries(fundH), fo: out.fundOk ? 1 : 0 }); }
    return out;
  }
  /** Gruppe für die Schalter: c = Krypto, s = Aktien & ETF, o = Rohstoffe & Forex. */
  static group(type) { return type === 'stock' || type === 'ETF' ? 's' : type === 'commodity' || type === 'forex' ? 'o' : 'c'; }
  async loadMovers(force = false) {
    const now = Date.now();
    if (this._mvBusy || (!force && now - this.mvT < 20000)) return;
    this._mvBusy = true;
    try {
      const mk = MARKETS[SCAN_MARKET];
      const [tick, prem, info] = await Promise.all([
        binancePerpTickers(),
        getJson('https://fapi.binance.com/fapi/v1/premiumIndex', { retries: 1 }).catch(() => null),
        this._instTypes().catch(() => ({ kind: new Map(), fundH: new Map(), fundOk: false })),
      ]);
      const fund = new Map();
      if (Array.isArray(prem)) for (const x of prem) if (x && x.lastFundingRate !== undefined && x.lastFundingRate !== '' && Number.isFinite(+x.lastFundingRate)) fund.set(String(x.symbol), +x.lastFundingRate * 100);
      const out = [], t = Date.now();
      for (const x of tick) {
        if (info.kind.size && !info.kind.has(x.sym)) continue;    // nicht (mehr) als Perpetual handelbar
        const b0 = x.sym.slice(0, -4), b1 = b0.replace(/^1000/, '');
        const base = b1 !== b0 && mk && mk.inst(b1) === x.sym ? b1 : b0;
        const type = info.kind.get(x.sym) || '';
        out.push({
          sym: x.sym, base, last: x.last, chg: x.chg, chg1h: this._chg1h(x.sym, x.last, t),
          to: x.to, fund: fund.has(x.sym) ? fund.get(x.sym) : NaN, fundH: info.fundH.get(x.sym) || (info.fundOk ? 8 : 0),
          type, g: Scanner.group(type),
        });
      }
      this.movers = out; this.mvT = Date.now(); this.mvErr = null;
    } catch (e) { this.mvErr = String(e?.message || e).slice(0, 80); }
    finally { this._mvBusy = false; this.emit('change'); }
    // nacheinander, damit die vielen kleinen Abfragen dem Chart nicht die Leitung nehmen
    await this._loadHour();
    this._loadVolBase();
  }
  /** Gehört das Symbol nach den Schaltern (Art, Mindestumsatz) in die Listen? */
  _shown(x, cfg = this.cfg) {
    return x.to >= Math.max(0, +cfg.minVol || 0) * 1e6 && ((x.g === 'c' && cfg.crypto) || (x.g === 's' && cfg.stock) || (x.g === 'o' && cfg.other));
  }
  /**
   * Änderung gegenüber dem Kurs vor einer Stunde in %. Binance liefert sie nicht mit den Tickern (Bybit tat es): der Kurs
   * vor einer Stunde kommt aus den 1-Minuten-Kerzen der letzten Stunde (Eröffnung der Kerze, in der „vor einer Stunde“
   * liegt – auf unter eine Minute genau). NaN, solange die Kerzen fehlen oder zu alt sind.
   */
  _chg1h(sym, last, now = Date.now()) {
    const h = this.hour.get(sym);
    if (!h || !(last > 0) || now - h.t > 12 * MIN) return NaN;
    const cut = now - HOUR;
    let p = NaN;
    for (const [t, o] of h.bars) { if (t <= cut) p = o; else break; }
    return p > 0 ? (last / p - 1) * 100 : NaN;
  }
  /** 1-Minuten-Kerzen der letzten Stunde je Symbol, alle 5 Minuten neu – nur für die Symbole, die die Schalter gerade zeigen. */
  async _loadHour() {
    if (this.hourBusy || !this.movers.length) return;
    const mk = MARKETS[SCAN_MARKET];
    if (!mk?.ad?.fetchPage) return;
    const cfg = this.cfg, now = Date.now();
    const todo = this.movers.filter(x => this._shown(x, cfg) && !(now - (this.hour.get(x.sym)?.t || 0) < 5 * MIN)).sort((a, b) => b.to - a.to).slice(0, 500);
    if (!todo.length) return;
    this.hourBusy = true;
    const apply = () => { const t = Date.now(); for (const x of this.movers) x.chg1h = this._chg1h(x.sym, x.last, t); };
    try {
      for (let i = 0; i < todo.length; i += 5) {
        await Promise.allSettled(todo.slice(i, i + 5).map(async (x) => {
          const bars = await mk.ad.fetchPage(x.sym, '1m', { limit: 62 });
          if (bars.length) this.hour.set(x.sym, { t: Date.now(), bars: bars.map(b => [b.t, b.o]) });
        }));
        if (i % 50 === 45) { apply(); this.emit('change'); }
        await sleep(150);
      }
    } finally { this.hourBusy = false; apply(); this.emit('change'); }
  }
  /** Üblicher Tagesumsatz (Median der letzten 14 abgeschlossenen Tage) für die 150 umsatzstärksten Symbole – 12 Stunden gemerkt. */
  async _loadVolBase() {
    if (this.volBusy || !this.movers.length) return;
    const mk = MARKETS[SCAN_MARKET];
    if (!mk?.ad?.fetchPage) return;
    const fresh = Date.now() - this.volT < 12 * HOUR;
    const top = this.movers.slice().sort((a, b) => b.to - a.to).slice(0, 150).filter(x => !(fresh && this.volBase.has(x.sym)));
    if (!top.length) return;
    this.volBusy = true;
    try {
      const day = Math.floor(Date.now() / DAY) * DAY;
      for (let i = 0; i < top.length; i += 6) {
        await Promise.allSettled(top.slice(i, i + 6).map(async (x) => {
          const bars = await mk.ad.fetchPage(x.sym, '1D', { limit: 16 });
          const done = bars.filter(b => b.t < day && b.v > 0).slice(-14);
          if (done.length >= 5) this.volBase.set(x.sym, median(done.map(b => b.v * (b.o + b.h + b.l + b.c) / 4)));
          else this.volBase.set(x.sym, 0);
        }));
        if (i % 30 === 24) this.emit('change');
        await sleep(120);
      }
      if (!fresh) this.volT = Date.now();
      write(VOL_KEY, { t: this.volT || Date.now(), src: SCAN_MARKET, v: Object.fromEntries(this.volBase) });
    } finally { this.volBusy = false; this.emit('change'); }
  }
  // ================================================================ Finden (ab 1.9.21, nach „Coins finden“ im WEB3Vince Framework)
  /** Coins für „Finden“: die 40 umsatzstärksten nach den Schaltern, dazu die Coins der Watchlist (höchstens 70). */
  findUniverse(extra = []) {
    const cfg = this.cfg;
    const top = this.movers.filter(x => this._shown(x, cfg)).sort((a, b) => b.to - a.to).slice(0, 40);
    const want = new Set(extra.map(b => String(b).toUpperCase())), have = new Set(top.map(x => x.sym));
    return [...top, ...this.movers.filter(x => want.has(x.base) && !have.has(x.sym))].slice(0, 70);
  }
  /** Daten für „Finden“ laden: Rolling VWAP (alle 6 Stunden) und „Wer treibt?“ (alle 5 Minuten). */
  async loadFind(extra = []) {
    await this.loadMovers();
    const list = this.findUniverse(extra);
    await this._loadRv(list);
    await this._loadFlow(list);
  }
  async _loadRv(list) {
    const mk = MARKETS[SCAN_MARKET];
    if (this.rvBusy || !mk?.ad?.fetchPage) return;
    const now = Date.now();
    const todo = list.filter(x => !(now - (this.rv.get(x.sym)?.t || 0) < 6 * HOUR));
    if (!todo.length) return;
    this.rvBusy = true;
    try {
      for (let i = 0; i < todo.length; i += 5) {
        await Promise.allSettled(todo.slice(i, i + 5).map(async (x) => {
          const bars = await mk.ad.fetchPage(x.sym, '1D', { limit: 400 });
          this.rv.set(x.sym, { t: Date.now(), ...rvStats(bars) });
        }));
        this.emit('change');
        await sleep(150);
      }
      const v = {};
      for (const [k, x] of this.rv) v[k] = [x.t, x.v365, x.s365, x.v90, x.s90, x.vb].map(y => (Number.isFinite(y) ? y : null));
      write(FIND_KEY, { src: SCAN_MARKET, v });
    } finally { this.rvBusy = false; this.emit('change'); }
  }
  async _loadFlow(list) {
    const mk = MARKETS[SCAN_MARKET], sp = MARKETS['binance-spot'];
    if (this.flowBusy || !mk?.ad?.fetchPage) return;
    const now = Date.now();
    const todo = list.filter(x => !(now - (this.flow.get(x.sym)?.t || 0) < 5 * MIN));
    if (!todo.length) return;
    this.flowBusy = true;
    const dir = (bars, h, t) => {
      if (!bars || !bars.length) return null;
      let d = 0, v = 0;
      for (const b of bars) if (b.t >= t - h * HOUR) { d += barDelta(b, true); v += b.v; }
      return v > 0 ? (d / v > 0.02 ? 1 : d / v < -0.02 ? -1 : 0) : null;
    };
    try {
      for (let i = 0; i < todo.length; i += 4) {
        await Promise.allSettled(todo.slice(i, i + 4).map(async (x) => {
          const [perp, spot, oi] = await Promise.all([
            mk.ad.fetchPage(x.sym, '15m', { limit: 100 }),
            sp?.ad?.fetchPage ? sp.ad.fetchPage(sp.inst(x.base), '15m', { limit: 100 }).catch(() => null) : null,
            getJson(`https://fapi.binance.com/futures/data/openInterestHist?symbol=${x.sym}&period=15m&limit=100`, { retries: 0 }).catch(() => null),
          ]);
          const t = Date.now(), pts = Array.isArray(oi) ? oi.map(o => ({ t: +o.timestamp, v: +o.sumOpenInterest })).filter(o => o.v > 0).sort((a, b) => a.t - b.t) : [];
          const e = { t, drv: {}, sp: {} };
          for (const h of FLOW_HOURS) { e.drv[h] = driverRow(perp, pts, h, t); e.sp[h] = [dir(perp, h, t), dir(spot, h, t)]; }
          this.flow.set(x.sym, e);
        }));
        if (i % 20 === 16) this.emit('change');
        await sleep(200);
      }
    } finally { this.flowBusy = false; this.emit('change'); }
  }
  /** Zeilen und Listen für „Finden“. extra = Coins der Watchlist. */
  findLists(extra = [], cfg = this.cfg) {
    const W = FIND_WINS.includes(+cfg.findWin) ? +cfg.findWin : 365, H = FLOW_HOURS.includes(+cfg.flowH) ? +cfg.flowH : 24;
    const rows = this.findUniverse(extra).map(x => {
      const r = this.rv.get(x.sym), f = this.flow.get(x.sym);
      const z = (d) => (r && r['s' + d] > 0 && x.last > 0 ? (x.last - r['v' + d]) / r['s' + d] : NaN);
      const vb = this.volBase.get(x.sym) > 0 ? this.volBase.get(x.sym) : r ? r.vb : 0;
      return { ...x, z365: z(365), z90: z(90), z: z(W), vw: r ? r['v' + W] : NaN, v365: r ? r.v365 : NaN, v90: r ? r.v90 : NaN, rvol: vb > 0 ? x.to / vb : NaN, acc: accel(x.chg, x.chg1h),
        drv: f ? f.drv[H] : null, sp: f ? f.sp[H] : null };
    });
    const fin = rows.filter(x => Number.isFinite(x.z));
    const at = [];
    for (const x of rows) for (const d of FIND_WINS) { const zz = x['z' + d]; if (Number.isFinite(zz) && Math.abs(zz) <= 0.15) at.push({ ...x, d, zz, p: x['v' + d] }); }
    at.sort((a, b) => Math.abs(a.zz) - Math.abs(b.zz));
    return {
      W, H, n: rows.length, ready: fin.length, rvBusy: this.rvBusy, flowBusy: this.flowBusy, flowReady: rows.some(x => x.drv),
      at: at.slice(0, 8),
      worst: fin.slice().sort((a, b) => a.z - b.z).filter(x => x.z < 0).slice(0, 6),
      top: fin.slice().sort((a, b) => b.z - a.z).filter(x => x.z > 0).slice(0, 6),
      pull: rows.filter(x => x.acc === 1 && x.rvol >= 1).sort((a, b) => b.rvol - a.rvol).slice(0, 6),
      longs: rows.filter(x => x.drv && x.drv.tone === 2).sort((a, b) => b.drv.dp - a.drv.dp).slice(0, 6),
      shorts: rows.filter(x => x.drv && x.drv.tone === -2).sort((a, b) => a.drv.dp - b.drv.dp).slice(0, 6),
      futOnly: rows.filter(x => x.sp && x.sp[0] === 1 && x.sp[1] === -1).sort((a, b) => b.to - a.to).slice(0, 6),
      rows,
    };
  }
  /** Listen für die Anzeige, nach den Schaltern (Arten, Mindestumsatz) gefiltert. */
  moverLists(cfg = this.cfg) {
    const l = this.movers.filter(x => this._shown(x, cfg));
    const by = (f, n, dir) => l.filter(x => Number.isFinite(f(x))).sort((a, b) => dir * (f(b) - f(a))).slice(0, n);
    const spikes = l.map(x => ({ ...x, vr: this.volBase.get(x.sym) > 0 ? x.to / this.volBase.get(x.sym) : NaN })).filter(x => x.vr >= 1.5).sort((a, b) => b.vr - a.vr).slice(0, 8);
    return {
      n: l.length,
      up: by(x => x.chg, 6, 1).filter(x => x.chg > 0), dn: by(x => x.chg, 6, -1).filter(x => x.chg < 0),
      up1: by(x => x.chg1h, 5, 1).filter(x => x.chg1h > 0), dn1: by(x => x.chg1h, 5, -1).filter(x => x.chg1h < 0),
      spikes, volReady: this.volBase.size > 0, volBusy: this.volBusy, hourBusy: this.hourBusy, hourReady: l.some(x => Number.isFinite(x.chg1h)),
      fHi: by(x => x.fund, 5, 1).filter(x => x.fund > 0), fLo: by(x => x.fund, 5, -1).filter(x => x.fund < 0),
    };
  }
}
