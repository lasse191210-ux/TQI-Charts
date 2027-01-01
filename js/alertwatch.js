// Alarm-Wächter: prüft die Alarm-Linien ALLER Symbole, nicht nur die des offenen Charts – du musst das Symbol nicht offen haben.
// Genau ein Fenster bzw. eine Zelle je Browser ist Wächter (Herzschlag im Speicher, übernimmt automatisch, wenn es zugeht).
// Kurse (ab 1.9.20): je Coin von dem Markt, auf dem er auch im Chart läuft – Binance Perp (Trade-Strom), bei einem Stern an
// einer anderen Börse von dort; Coins, die es bei Binance nicht gibt, wie bisher über Bybit Perp. Das ATAS-Symbol (z. B. NQ)
// über ATAS. Siehe tickerstream.js.
// Ausgelöste Alarme werden in den Zeichnungen markiert, damit sie in keinem Fenster noch einmal klingeln.
import { MARKETS, ATAS_INFO, onPerpList, loadBinancePerps } from './exchanges.js';
import { tickerStream, alarmMarket, TICKER_MARKET } from './tickerstream.js';
import { stars } from './stars.js';
import { claimOnce, alarmClaimKey, uid } from './util.js';
import { lineAt, crossMoving } from './linealarm.js';
import { repeatPauseMs } from './alarmbell.js';
import { rearmDue, rearmList } from './alarmrepeat.js';

const LEAD = 'tqi-charts:alarm-leader';
const DRAW = 'tqi-charts:draw:';
const STALE = 90000; // Wächter gilt nach 90 s ohne Herzschlag als weg (Hintergrund-Tabs takten langsamer)
export const WATCH_MARKET = TICKER_MARKET;

const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* Speicher voll */ } };

/**
 * Alle aktiven (noch nicht ausgelösten) Alarm-Linien aus allen Zeichnungs-Speichern: Basis → Liste.
 * includeFired: auch die ausgelösten. resting (ab 1.9.16): zusätzlich die ausgelösten dauerhaften Alarme – sie ruhen nur
 * und werden nach ihrer Pause wieder scharf; liegt derselbe Alarm noch irgendwo scharf, zählt die scharfe Kopie.
 */
export function allAlerts({ includeFired = false, resting = false } = {}) {
  const out = new Map();
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith(DRAW)) continue;
    const list = read(k);
    if (!Array.isArray(list)) continue;
    const base = k.slice(DRAW.length).replace(/^s\d+:/, '');
    for (const it of list) {
      if (!it || it.type !== 'alert' || !Array.isArray(it.pts) || !(it.pts[0]?.p > 0)) continue;
      if (it.fired && !includeFired && !(resting && it.rep === true)) continue;
      const l = out.get(base) || [];
      let e = l.find(x => x.id === it.id);
      if (e && resting && e.fired && !it.fired) { e.fired = 0; e.rearm = it.rearm || 0; e.p = it.pts[0].p; }
      // Alarm an einer Linie: ln = schräge Linie zum Nachrechnen, dyn = der Stand bewegt sich, hold = ruht bis dahin
      if (!e) { e = { id: it.id, base, p: it.pts[0].p, cond: it.cond || 'cross', note: it.note || '', fired: it.fired || 0, rearm: it.rearm || 0, rep: it.rep === true, keys: [], ln: Array.isArray(it.ln) ? it.ln : null, dyn: !!it.link, hold: +it.hold || 0, lt: +it.lt || 0 }; l.push(e); }
      e.keys.push(k);
      out.set(base, l);
    }
  }
  return out;
}

/**
 * Alarm in allen Speichern als ausgelöst markieren (er kann in mehreren Zellen/Fenstern als Kopie liegen).
 * again (ab 1.9.16): ein dauerhafter Alarm hat – von einem anderen Gerät gemeldet – noch einmal ausgelöst, bevor er hier
 * wieder scharf gestellt war: dann zählt der neue Zeitpunkt (die Pause läuft ab dem letzten Auslösen).
 */
export function markFired(id, keys, t = Date.now(), again = false) {
  for (const k of new Set(keys)) {
    const list = read(k);
    if (!Array.isArray(list)) continue;
    let hit = false;
    for (const it of list) if (it && it.id === id && (!it.fired || (again && it.fired < t))) { it.fired = t; hit = true; }
    if (hit) write(k, list);
  }
}

export class AlertWatch {
  constructor(app) {
    this.app = app;
    this.me = uid();
    this.lead = false;
    this.items = new Map();
    this.prev = new Map();
    this.mem = new Map();   // Alarme an Linien: Seite und letzter Stand je Alarm
    this.sock = null; this.sockKey = '';
    this.src = new Map();   // Coin → Markt, von dem sein Kurs gerade kommt
    this.local = null; this.localKey = '';
    this._t = 0;
    // Symbol-Liste von Binance Perp: sobald sie da ist (oder sich ändert), die Kurs-Verbindungen neu verteilen
    onPerpList(() => this._soon());
    this._beat();
    setInterval(() => this._beat(), 5000);
    window.addEventListener('storage', (e) => {
      if (!e.key) return;
      if (e.key.startsWith(DRAW)) this._soon();
      else if (e.key === LEAD) this._readLead();
    });
    window.addEventListener('pagehide', () => { if (this.lead) { try { localStorage.removeItem(LEAD); } catch { /* egal */ } } });
  }
  /** Herzschlag: Wächter bleiben oder werden, wenn keiner (mehr) da ist. */
  _beat() {
    const l = read(LEAD), now = Date.now();
    if (!l || l.id === this.me || now - (+l.t || 0) > STALE) write(LEAD, { id: this.me, t: now });
    if (this.lead) loadBinancePerps();   // fragt nur, wenn die Liste fehlt oder älter als 12 Stunden ist
    this._readLead();
    this.rearmRepeating(now);
  }
  /**
   * Dauerhafte Alarme (ab 1.9.16): ist die Pause nach dem Auslösen um, werden sie von allein wieder scharf – genau wie
   * mit dem Knopf „wieder aktivieren“ (neuer Zeitpunkt in rearm, damit auch die anderen Geräte sie wieder prüfen).
   * Das macht nur der Wächter, für alle Speicher; die Liste des offenen Charts stellt er im Chart um (der schreibt sie
   * zurück). Die Alarm-Leiste zeichnet sich selbst neu (sie schaut alle paar Sekunden nach).
   */
  rearmRepeating(now = Date.now()) {
    if (!this.lead) return false;
    const pause = repeatPauseMs(), d = this.app.drawings;
    const ownKey = d && d._key ? d._key : null;
    let any = false;
    if (ownKey && !d.drag && !d.pending && rearmList(d.items, now, pause)) { d._changed(); any = true; }
    if (rearmDue(now, pause, ownKey).length) { any = true; this.app.sync?.dirty?.(); this.app.remoteWatch?.soon?.(); }
    if (any) this.refresh();
    return any;
  }
  _readLead() {
    const l = read(LEAD);
    const lead = !!l && l.id === this.me;
    if (lead !== this.lead) { this.lead = lead; if (!lead) this._close(); }
    if (this.lead) this._soon();
  }
  _soon() { clearTimeout(this._t); this._t = setTimeout(() => this.refresh(), 300); }
  /** Liste der Alarme neu lesen und die Kurs-Verbindungen anpassen. */
  refresh() {
    if (!this.lead) return;
    this.items = allAlerts();
    // Alarme der anderen verbundenen Geräte (Handy, PC) mit prüfen – ohne die, die es hier auch gibt
    const foreign = this.app.remoteWatch?.foreignAlerts?.();
    if (foreign && foreign.size) {
      const have = new Set();
      for (const l of this.items.values()) for (const o of l) have.add(o.id);
      for (const [base, list] of foreign) {
        const add = list.filter(o => !have.has(o.id));
        if (add.length) this.items.set(base, [...(this.items.get(base) || []), ...add]);
      }
    }
    const crypto = [], loc = ATAS_INFO && Object.values(MARKETS).find(m => m.local);
    let localBase = null;
    for (const b of this.items.keys()) {
      if (loc && b === ATAS_INFO.symbol) localBase = b;
      else if (!(ATAS_INFO && b === ATAS_INFO.symbol)) crypto.push(b);
    }
    for (const b of [...this.prev.keys()]) if (!this.items.has(b)) this.prev.delete(b);
    if (this.mem.size) { const ids = new Set(); for (const l of this.items.values()) for (const o of l) ids.add(o.id); for (const id of [...this.mem.keys()]) if (!ids.has(id)) this.mem.delete(id); }
    // Kurs-Strom für alle Coins mit Alarm, je Coin von seinem Markt (Stern an einer anderen Börse: von dort)
    // (Alarm eines anderen Geräts ohne eigenen Stern hier: die Börse, die das Gerät mitgeschickt hat)
    const want = (b) => (stars.has(b) && stars.market(b)) || (this.items.get(b) || []).find(o => o.m)?.m || null;
    const mkOf = new Map(crypto.sort().map(b => [b, alarmMarket(b, want(b))]));
    const key = crypto.map(b => b + '@' + mkOf.get(b)).join(',');
    if (key !== this.sockKey) {
      this.sock?.stop(); this.sock = null; this.sockKey = key;
      // Kurs kommt jetzt von einer anderen Börse: den letzten Kurs der alten nicht mit dem ersten der neuen vergleichen
      // (die Kurse zweier Börsen liegen ein Stück auseinander – eine Linie dazwischen würde sonst fälschlich auslösen)
      for (const b of crypto) if (this.src.has(b) && this.src.get(b) !== mkOf.get(b)) this._forget(b);
      this.src = mkOf;
      if (crypto.length) {
        this.sock = tickerStream({ name: 'alarm-ticker', bases: crypto, marketOf: (b) => mkOf.get(b), onPrice: (b, p) => this.check(b, p) }).start();
      }
    }
    // ATAS-Symbol (lokales Terminal): eigener Trade-Stream – außer der Chart zeigt es gerade selbst live
    const lk = localBase && !(this.app.state.base === localBase && this.app.market?.local) ? localBase : '';
    if (lk !== this.localKey) {
      this.local?.stop(); this.local = null; this.localKey = lk;
      if (lk && loc) this.local = loc.ad.tradeSocket(loc.inst(lk), (tr) => this.check(lk, tr.p), () => {});
    }
  }
  /** Letzten Kurs und gemerkte Seite eines Coins verwerfen (seine Kurs-Quelle hat gewechselt). */
  _forget(base) {
    this.prev.delete(base);
    for (const o of this.items.get(base) || []) this.mem.delete(o.id);
  }
  /**
   * Kurs vom offenen Chart (ab 1.9.14). Zeigt der Chart das ATAS-Symbol selbst live, läuft dafür kein eigener Kurs-Strom –
   * der Chart prüft aber nur die Alarme seiner eigenen Einzeichnungen. Liegen weitere Alarme dieses Symbols in einem
   * anderen Speicher (andere Vorlage mit eigenen Einzeichnungen, anderes Fenster), werden sie hierüber geprüft.
   */
  feed(base, price) { if (this.lead && !this.localKey && this.app.market?.local) this.check(base, price); }
  /** Neuer Kurs eines Symbols: kreuzt er eine Alarm-Linie seit dem letzten Kurs? */
  check(base, price) {
    const prev = this.prev.get(base);
    this.prev.set(base, price);
    if (prev == null || prev === price) return;
    const list = this.items.get(base);
    if (!list) return;
    const now = Date.now(), own = this.app.state.base === base ? this.app.drawings?.items : null;
    for (const it of [...list]) {
      if (it.dyn || it.ln) {
        // Alarm an einer Linie: der offene Chart dieses Symbols prüft ihn selbst (mit dem Stand von jetzt)
        if (own && own.some(x => x.id === it.id)) continue;
        const p = it.ln ? lineAt(it.ln, now) : it.p;
        let m = this.mem.get(it.id);
        if (!m) this.mem.set(it.id, m = {});
        if (!Number.isFinite(p)) continue;
        if (it.hold > now) { m.side = price > p ? 1 : price < p ? -1 : m.side; m.p = p; continue; }
        const r = crossMoving(m, price, p, it.cond, it.rearm || 0);
        if (r) { it.p = p; this.fire(it, r.up, price); }
        continue;
      }
      const up = prev < it.p && price >= it.p, dn = prev > it.p && price <= it.p;
      const c = it.cond;
      if ((c === 'cross' && (up || dn)) || (c === 'up' && up) || (c === 'down' && dn)) this.fire(it, up, price);
    }
  }
  fire(it, up, price) {
    const list = this.items.get(it.base) || [];
    this.items.set(it.base, list.filter(x => x !== it));
    this.mem.delete(it.id);
    if (!claimOnce(alarmClaimKey(it.id, it.rearm), 30000)) return; // schon von einem Chart / einem anderen Fenster gemeldet
    const t = Date.now();
    // Alarm eines anderen Geräts: hier klingeln; Handy-Nachricht und Meldung an die anderen regelt der Abgleich
    if (it.foreign) { this.app.remoteWatch?.foreignFired(it, up, price, t); return; }
    markFired(it.id, it.keys, t);
    // eigener Chart zeigt denselben Alarm: dort auch als ausgelöst markieren
    const own = this.app.drawings?.items?.find(x => x.id === it.id);
    if (own && !own.fired) { own.fired = t; this.app.drawings._changed(); }
    this.app.alerts?.announce({ base: it.base, level: it.p, up, price, note: it.note, id: it.id, rearm: it.rearm, t });
  }
  _close() { this.sock?.stop(); this.sock = null; this.sockKey = ''; this.local?.stop(); this.local = null; this.localKey = ''; }
}
