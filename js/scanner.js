// Scanner (ab 1.9.7):
//  - Level-Scanner: welche Coins der Watchlist stehen gerade an einem Level? Gerechnet wird mit denselben Indikatoren wie
//    im Chart („Previous VWAPs pW / pM / pQ / pY“ und die Naked POCs aus „Naked Levels“), mit deinen Einstellungen.
//  - Mover-Scanner über alle USDT-Perpetuals von Bybit: stärkste Bewegung (24 h, 1 h), Volumen-Spikes, Funding-Extreme.
// Die Level einer abgeschlossenen Woche / eines Monats ändern sich nicht mehr: sie werden im Browser gemerkt und nur neu
// geladen, wenn eine neue Periode beginnt. Naked POCs kommen nach jedem Session-Ende neu.
import { MARKETS, ATAS_INFO, getJson } from './exchanges.js';
import { BarStore } from './datafeed.js';
import { TYPES } from './indicators.js';
import { buildDayProfiles, autoRowSize } from './calc/profile.js';
import { Emitter, DAY, MIN, HOUR, tfMs, periodStart, sleep } from './util.js';

const LV_KEY = 'tqi-charts:scan-lv';
const VOL_KEY = 'tqi-charts:scan-vol';
const INST_KEY = 'tqi-charts:scan-inst';
export const SCAN_MARKET = 'bybit-perp';
/** Perioden der „Previous VWAPs“: Schalter im Indikator → Periode. */
export const LV_PERIODS = [['w', 'week', 'W'], ['m', 'month', 'M'], ['q', 'quarter', 'Q'], ['y', 'year', 'Y']];
export const SCAN_DEFAULT = { tab: 'level', near: 0.3, w: true, m: true, q: true, y: true, npoc: true, crypto: true, stock: false, other: false, minVol: 10 };

const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* Speicher voll */ } };
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN; };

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
    this.inst = null;             // Symbol → Art (leer = Krypto, innovation, stock, ETF, commodity, forex)
    const c = read(LV_KEY);
    if (c && c.v === 1 && c.e && typeof c.e === 'object') for (const [k, e] of Object.entries(c.e)) if (e && e.t) this.lv.set(k, e);
    const v = read(VOL_KEY);
    if (v && v.t && v.v && Date.now() - v.t < 12 * HOUR) { this.volT = v.t; for (const [k, x] of Object.entries(v.v)) this.volBase.set(k, x); }
  }
  get cfg() { return { ...SCAN_DEFAULT, ...(this.app.state.scan || {}) }; }
  setCfg(patch) { this.app.state.scan = { ...this.cfg, ...patch }; this.app._save(); this.emit('change'); }

  // ================================================================ Level
  /** Einstellungen des Indikators aus der eigenen Liste (falls er im Chart ist), sonst die Standardwerte. */
  _set(type) { const i = this.app.state.indicators.find(x => x.type === type); return { ...TYPES[type].defaults, ...(i ? i.s : {}) }; }
  /** Alles, wovon die Level abhängen: ändert sich etwas daran, wird neu gerechnet. */
  envSig() {
    const a = this.app, st = a.state, v = this._set('pvwap'), n = this._set('naked');
    return [a.sess.key, a.offset, a.vaStep, st.tpoRow || 0, v.source, n.pocBasis, n.tol, n.lookback, n.touchClose].join('|');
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
      const rowAuto = tpoRow || (d1 && d1.bars.length ? autoRowSize(d1.bars) : 0);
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

  // ================================================================ Mover (alle USDT-Perpetuals von Bybit)
  /** Art jedes Symbols (Krypto, Aktie, ETF, Rohstoff, Forex) – einmal am Tag von Bybit. */
  async _instTypes() {
    if (this.inst) return this.inst;
    const c = read(INST_KEY);
    if (c && c.t && Date.now() - c.t < DAY && c.v) { this.inst = new Map(Object.entries(c.v)); return this.inst; }
    const map = new Map();
    let cursor = '';
    for (let g = 0; g < 5; g++) {
      const j = await getJson(`https://api.bybit.com/v5/market/instruments-info?category=linear&limit=1000${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`, { retries: 1 });
      for (const x of j.result?.list || []) if (x.contractType === 'LinearPerpetual' && x.quoteCoin === 'USDT') map.set(x.symbol, String(x.symbolType || ''));
      cursor = j.result?.nextPageCursor || '';
      if (!cursor) break;
    }
    if (map.size) { this.inst = map; write(INST_KEY, { t: Date.now(), v: Object.fromEntries(map) }); }
    return map;
  }
  /** Gruppe für die Schalter: c = Krypto, s = Aktien & ETF, o = Rohstoffe & Forex. */
  static group(type) { return type === 'stock' || type === 'ETF' ? 's' : type === 'commodity' || type === 'forex' ? 'o' : 'c'; }
  async loadMovers(force = false) {
    const now = Date.now();
    if (this._mvBusy || (!force && now - this.mvT < 20000)) return;
    this._mvBusy = true;
    try {
      const mk = MARKETS[SCAN_MARKET];
      const [j, types] = await Promise.all([getJson('https://api.bybit.com/v5/market/tickers?category=linear', { retries: 1 }), this._instTypes().catch(() => new Map())]);
      const out = [];
      for (const x of j.result?.list || []) {
        const sym = String(x.symbol || '');
        if (!sym.endsWith('USDT') || (types.size && !types.has(sym))) continue;
        const last = +x.lastPrice, p24 = +x.prevPrice24h, p1 = +x.prevPrice1h;
        if (!(last > 0)) continue;
        const b0 = sym.slice(0, -4), b1 = b0.replace(/^1000/, '');
        const base = b1 !== b0 && mk && mk.inst(b1) === sym ? b1 : b0;
        out.push({
          sym, base, last, chg: p24 > 0 ? (last / p24 - 1) * 100 : NaN, chg1h: p1 > 0 ? (last / p1 - 1) * 100 : NaN,
          to: +x.turnover24h || 0, fund: Number.isFinite(+x.fundingRate) && x.fundingRate !== '' ? +x.fundingRate * 100 : NaN, fundH: +x.fundingIntervalHour || 0,
          type: types.get(sym) || '', g: Scanner.group(types.get(sym) || ''),
        });
      }
      this.movers = out; this.mvT = Date.now(); this.mvErr = null;
    } catch (e) { this.mvErr = String(e?.message || e).slice(0, 80); }
    finally { this._mvBusy = false; this.emit('change'); }
    this._loadVolBase();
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
      write(VOL_KEY, { t: this.volT || Date.now(), v: Object.fromEntries(this.volBase) });
    } finally { this.volBusy = false; this.emit('change'); }
  }
  /** Listen für die Anzeige, nach den Schaltern (Arten, Mindestumsatz) gefiltert. */
  moverLists(cfg = this.cfg) {
    const min = Math.max(0, +cfg.minVol || 0) * 1e6;
    const ok = (x) => x.to >= min && ((x.g === 'c' && cfg.crypto) || (x.g === 's' && cfg.stock) || (x.g === 'o' && cfg.other));
    const l = this.movers.filter(ok);
    const by = (f, n, dir) => l.filter(x => Number.isFinite(f(x))).sort((a, b) => dir * (f(b) - f(a))).slice(0, n);
    const spikes = l.map(x => ({ ...x, vr: this.volBase.get(x.sym) > 0 ? x.to / this.volBase.get(x.sym) : NaN })).filter(x => x.vr >= 1.5).sort((a, b) => b.vr - a.vr).slice(0, 8);
    return {
      n: l.length,
      up: by(x => x.chg, 6, 1).filter(x => x.chg > 0), dn: by(x => x.chg, 6, -1).filter(x => x.chg < 0),
      up1: by(x => x.chg1h, 5, 1).filter(x => x.chg1h > 0), dn1: by(x => x.chg1h, 5, -1).filter(x => x.chg1h < 0),
      spikes, volReady: this.volBase.size > 0, volBusy: this.volBusy,
      fHi: by(x => x.fund, 5, 1).filter(x => x.fund > 0), fLo: by(x => x.fund, 5, -1).filter(x => x.fund < 0),
    };
  }
}
