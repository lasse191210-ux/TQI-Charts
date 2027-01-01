// Alarme auf allen Geräten – Seite des Charts (PC, Handy): schickt die Liste der eigenen Alarme an die anderen verbundenen
// Geräte und an den Wächter (Browser auf dem VPS), prüft die Alarme der anderen Geräte mit und übernimmt, was andere
// gemeldet haben (Alarm als ausgelöst markieren, klingeln, Eintrag im Verlauf). Nur das Fenster, das auch die Alarme aller
// Coins prüft (Alarm-Wächter des Browsers), spricht mit ntfy – so gibt es nichts doppelt.
//   – Alarm am Handy gesetzt, PC offen: der PC prüft ihn mit, klingelt und schickt die Handy-Nachricht.
//   – Alarm am PC gesetzt: der PC klingelt und schickt aufs Handy; ist das Handy offen, meldet es den Alarm auch.
//   – alles aus: der Wächter auf dem VPS prüft und schickt aufs Handy; die Geräte melden es beim nächsten Öffnen nach.
// Dauerhafte Alarme (ab 1.9.16, siehe alarmrepeat.js): sie bleiben auch ausgelöst in der Liste (mit Pause und Zeitpunkt),
// damit die anderen Geräte und der Wächter sie nach der Pause von allein wieder prüfen – auch wenn dieses Gerät dann aus ist.
import { RW_KEY, makeCode, makeJoin, parseJoin, publish, poll, unseen, listMessages, takeList, liveUrl } from './remoteproto.js';
import { NTFY_RE, newNtfyTopic, pushCfg } from './push.js';
import { allAlerts, markFired } from './alertwatch.js';
import { lineAt } from './linealarm.js';
import { logAlarm } from './alarmlog.js';
import { ATAS_INFO, LiveSocket } from './exchanges.js';
import { stars } from './stars.js';
import { fmtPrice, fmtTime, claimOnce, alarmClaimKey } from './util.js';
import { repeatMin, repeatPauseMs } from './alarmbell.js';
import { restUntil, armStamp, repTol } from './alarmrepeat.js';

const read = () => { try { return JSON.parse(localStorage.getItem(RW_KEY) || 'null') || {}; } catch { return {}; } };
const POLL_MS = 30000, PING_MS = 3600e3, PONG_WAIT = 25000;
const FOREIGN_WAIT = 2000;          // Alarm eines anderen Geräts: so lange hat dieses Vorrang beim Melden
const RING_MAX_AGE = 3 * 60000;     // nachgemeldete Alarme klingeln nur, wenn sie frisch sind
const newId = () => newNtfyTopic('').slice(0, 8);

export class RemoteWatch {
  constructor(app) {
    this.app = app;
    this.cfg = read();
    this.pong = this.cfg.pong || null;      // letzte Antwort des Wächters: { t, n, since, ver }
    this.pingT = 0; this.err = null; this.busy = false;
    this._pubT = 0; this._dirty = false;
    this.parts = new Map();                 // Listen in Teilen
    this.others = new Set();                // Alarme, die ein anderes Gerät oder der Wächter gemeldet hat
    this.live = null; this.liveKey = '';
    // Stand aus Version 1.9.7/1.9.8 (noch ohne Geräte-Kennung): eine vergeben, sonst hielte dieses Gerät seine eigene Liste für fremd
    if (this.cfg.on && !this.cfg.dev) this.save({ dev: newId(), role: this.cfg.role || 'own' });
    window.addEventListener('storage', (e) => {
      if (e.key === RW_KEY) { this.cfg = read(); this.pong = this.cfg.pong || this.pong; this.app.alertWatch?.refresh(); }
      else if (e.key && e.key.startsWith('tqi-charts:draw:')) this.soon();
    });
    // Handy: geht die Seite in den Hintergrund, die Liste sofort schicken; kommt sie zurück, sofort abgleichen
    const flush = () => { if (this._dirty) this.publishList(false, { keepalive: true }); };
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); else this.tick(true); });
    window.addEventListener('pagehide', flush);
    setInterval(() => this.tick(), POLL_MS);
    setTimeout(() => this.tick(true), 4000);
  }
  get on() { return !!(this.cfg.on && NTFY_RE.test(this.cfg.topic || '')); }
  get lead() { return !!this.app.alertWatch?.lead; }
  /** Name dieses Geräts in den Listen der anderen. */
  get name() { return this.cfg.name || (this.app.ui?.mobile ? 'Handy' : 'PC'); }
  save(patch) { this.cfg = { ...read(), ...patch }; try { localStorage.setItem(RW_KEY, JSON.stringify(this.cfg)); } catch { /* Speicher voll */ } }
  /**
   * Zustand für die Anzeige: state = off | wait (Wächter gefragt, noch keine Antwort) | ok (Wächter läuft) |
   * solo (verbunden, aber nie ein Wächter gesehen) | lost (Wächter antwortet nicht mehr) | err (ntfy nimmt nichts an).
   */
  status() {
    const now = Date.now(), p = this.pong;
    let state = 'off';
    if (this.on) {
      const fresh = p && now - p.t < PING_MS + 10 * 60000;
      if (this.err) state = 'err';
      else if (fresh && p.t >= (this.pingT || 0) - 5000) state = 'ok';
      else if (this.pingT && now - this.pingT < PONG_WAIT) state = 'wait';
      else state = fresh ? 'ok' : this.cfg.wSeen ? 'lost' : 'solo';
    }
    const devices = Object.entries(this.cfg.foreign || {}).map(([id, f]) => ({ id, name: f.name || 'Gerät', n: (f.items || []).length, t: f.t || 0 })).sort((a, b) => a.name.localeCompare(b.name));
    return {
      on: this.on, state, n: p ? p.n : null, pongT: p ? p.t : 0, since: p ? p.since : 0, err: this.err, listT: this.cfg.listT || 0,
      role: this.cfg.role || 'own', name: this.name, devices, multi: this.cfg.multi !== false, wSeen: !!this.cfg.wSeen,
    };
  }
  /**
   * Läuft der Wächter noch mit einer älteren Version als `min`? Rückgabe: seine Version, sonst ''. Nur wenn ein Wächter
   * geantwortet und seine Version genannt hat (ab 1.9.9; ohne Angabe – z. B. Antwort von vor diesem Stand – kein Hinweis).
   */
  watcherOlder(min) {
    if (!this.on || !this.cfg.wSeen || !this.pong) return '';
    const v = this.pong.ver || '';
    if (!v) return '';
    const a = v.split('.').map(Number), b = String(min).split('.').map(Number);
    for (let i = 0; i < Math.max(a.length, b.length); i++) { const x = a[i] || 0, y = b[i] || 0; if (x !== y) return x < y ? v : ''; }
    return '';
  }
  /** Einschalten (legt beim ersten Mal das Abgleich-Thema an) bzw. ausschalten. */
  enable() {
    this.save({ on: true, role: this.cfg.role || 'own', dev: this.cfg.dev || newId(), topic: NTFY_RE.test(this.cfg.topic || '') ? this.cfg.topic : newNtfyTopic('tqiw-'), listHash: '' });
    this.err = null; this.tick(true);
  }
  /** Mit einer vorhandenen Verbindung verbinden (Code oder Link von einem anderen Gerät). */
  join(code) {
    const { topic } = parseJoin(code);
    this.save({ on: true, role: 'join', dev: this.cfg.dev || newId(), topic, lastT: 0, ids: [], listHash: '', listT: 0, pong: null, seen: {}, foreign: {}, multi: true, wSeen: false });
    this.pong = null; this.err = null; this.others.clear(); this.parts.clear();
    this.app.alertWatch?.refresh();
    this.tick(true).then(() => this.ping());
    return topic;
  }
  /** Ausschalten: den anderen sagen, dass dieses Gerät keine Alarme mehr teilt. */
  disable() {
    if (this.on && this.lead && this._maySend()) this._sendList([]).catch(() => { /* dann verfällt die Liste von selbst nicht – am anderen Gerät „entfernen“ */ });
    this.save({ on: false, listHash: '' });
    this.pong = null; this.err = null;
    this._live();
    this.app.alertWatch?.refresh();
  }
  /** Neues Abgleich-Thema (alte Codes werden ungültig). */
  reset() { this.save({ topic: newNtfyTopic('tqiw-'), role: 'own', lastT: 0, ids: [], listHash: '', pong: null, seen: {}, foreign: {}, wSeen: false }); this.pong = null; this.others.clear(); this.app.alertWatch?.refresh(); this._live(); }
  /** Kopplungs-Code für den Wächter: Abgleich-Thema + deine Angaben fürs Handy. Enthält dein ntfy-Thema bzw. den Webhook. */
  code() { return makeCode({ topic: this.cfg.topic, push: pushCfg() }); }
  /** Code zum Verbinden eines weiteren Geräts (nur das Abgleich-Thema). */
  joinCode() { return makeJoin(this.cfg.topic); }
  /** Die Liste eines anderen Geräts verwerfen (es gibt es nicht mehr) – auch bei den anderen und beim Wächter. */
  dropDevice(dv) {
    const foreign = { ...(this.cfg.foreign || {}) };
    delete foreign[dv];
    this.save({ foreign });
    this.app.alertWatch?.refresh();
    if (this.on) publish(this.cfg.topic, { k: 'drop', dv, t: Date.now(), by: this.cfg.dev }).catch((e) => { this.err = String(e.message || e); });
  }

  /** Aktive Preis-Alarme aller Coins (ohne das ATAS-Symbol – dafür gibt es auf den anderen Geräten keine Kurse). */
  collect() {
    const out = [], now = Date.now(), rep = repeatMin();
    this._lp ||= new Map();   // Alarme an Linien: zuletzt gemeldeter Stand { p, t }
    const ids = new Set();
    for (const [base, list] of allAlerts({ resting: true })) {
      if (ATAS_INFO && base === ATAS_INFO.symbol) continue;
      // hängt der Stern des Coins an einer bestimmten Börse, prüfen auch die anderen mit den Kursen von dort (ab 1.9.20)
      const sm = stars.has(base) ? stars.market(base) : null;
      for (const o of list) {
        const x = { id: o.id, base, p: o.p, cond: o.cond, note: o.note, rearm: o.rearm || 0 };
        if (sm) x.m = sm;
        // dauerhaft: die Pause mitgeben – und ruht er gerade, auch seit wann (die anderen prüfen ihn danach wieder)
        if (o.rep) { x.rep = rep; if (o.fired) x.fired = o.fired; }
        if (o.dyn || o.ln) {
          // ruht gerade (Linie hat neu angesetzt): die anderen prüfen ihn so lange nicht
          if (o.hold > now) continue;
          const cur = o.ln ? lineAt(o.ln, now) : o.p;
          if (!(cur > 0)) continue;
          // der Stand bewegt sich ständig: nur neu melden, wenn er sich merklich geändert hat, und für alle Alarme zusammen
          // im selben Viertelstunden-Takt – sonst ginge bei jeder kleinen Bewegung (und je Alarm einzeln) eine Nachricht raus.
          // Schräge Linien rechnen die anderen selbst nach (ln).
          ids.add(o.id);
          const last = this._lp.get(o.id), slot = Math.floor(now / (15 * 60000));
          if (!last || (slot !== last.slot && Math.abs(cur - last.p) / cur >= 0.0005)) this._lp.set(o.id, { p: cur, slot });
          x.p = this._lp.get(o.id).p;
          if (o.ln) x.ln = o.ln;
          x.dyn = 1;
        }
        out.push(x);
      }
    }
    for (const id of [...this._lp.keys()]) if (!ids.has(id)) this._lp.delete(id);
    return out.sort((a, b) => (a.base + a.id).localeCompare(b.base + b.id));
  }
  /** Alarme der anderen Geräte, die hier mit geprüft werden: Map Coin → Liste (ohne schon gemeldete). */
  foreignAlerts() {
    const out = new Map();
    if (!this.on) return out;
    const seen = this.cfg.seen || {}, now = Date.now();
    for (const f of Object.values(this.cfg.foreign || {})) {
      for (const o of f.items || []) {
        // schon gemeldet: aus – ein dauerhafter Alarm ruht nur und ist nach seiner Pause wieder scharf (als neuer Fall)
        const last = Math.max(+seen[o.id] || 0, +o.fired || 0);
        if (restUntil(o, last) > now) continue;
        const l = out.get(o.base) || [];
        if (!l.some(x => x.id === o.id)) l.push({ id: o.id, base: o.base, p: o.p, cond: o.cond, note: o.note, rearm: armStamp(o, last), fired: 0, keys: [], foreign: f.name || 'Gerät', ln: o.ln || null, dyn: !!o.dyn, hold: 0, m: o.m || null });
        out.set(o.base, l);
      }
    }
    return out;
  }
  /** Für die Anzeige: alle Alarme der anderen Geräte mit Gerätename. */
  foreignList() {
    const out = [];
    const seen = this.cfg.seen || {}, now = Date.now();
    if (this.on) for (const f of Object.values(this.cfg.foreign || {})) for (const o of f.items || []) { const last = Math.max(+seen[o.id] || 0, +o.fired || 0); out.push({ ...o, dev: f.name || 'Gerät', fired: restUntil(o, last) > now ? last : 0 }); }
    return out.sort((a, b) => a.base.localeCompare(b.base) || b.p - a.p);
  }
  /** Ein Wächter mit alter Version kennt nur eine Liste: dann schickt nur das Gerät, das die Verbindung angelegt hat. */
  _maySend() { return !(this.cfg.role === 'join' && this.cfg.wSeen && this.cfg.multi === false); }
  soon() { this._dirty = true; clearTimeout(this._soon); this._soon = setTimeout(() => this.publishList(), this.app.ui?.mobile ? 700 : 3000); }
  async _sendList(items, opts) {
    const seq = Date.now();
    for (const m of listMessages(items, seq, seq, { id: this.cfg.dev, name: this.name })) await publish(this.cfg.topic, m, opts);
  }
  /** Liste schicken, wenn sie sich geändert hat (oder alle 6 Stunden, damit sie bei ntfy nicht verfällt). */
  async publishList(force = false, { keepalive = false } = {}) {
    if (!this.on || !this.lead || !this._maySend()) return false;
    const items = this.collect();
    const hash = JSON.stringify(items);
    if (!force && hash === this.cfg.listHash && Date.now() - (this.cfg.listT || 0) < 6 * 3600e3) { this._dirty = false; return false; }
    if (!keepalive && Date.now() - this._pubT < 2500) { this.soon(); return false; }
    this._pubT = Date.now();
    try {
      await this._sendList(items, { keepalive });
      this.save({ listHash: hash, listT: Date.now(), listN: items.length });
      this._dirty = false; this.err = null;
      return true;
    } catch (e) { this.err = String(e.message || e); return false; }
  }
  _fired(o) {
    return publish(this.cfg.topic, { k: 'fired', by: 'pc', dv: this.cfg.dev, dn: this.name, id: o.id, base: o.base, p: +o.level || 0, px: +o.price || 0, up: o.up ? 1 : 0, note: String(o.note || '').slice(0, 40), ps: o.ps ? 1 : 0, t: o.t || Date.now() })
      .then(() => { this.err = null; }, (e) => { this.err = String(e.message || e); });
  }
  _note(id, t) { this.save({ seen: { ...(this.cfg.seen || {}), [id]: t } }); }
  /** Dieses Gerät hat einen eigenen Alarm ausgelöst: den anderen und dem Wächter sagen (ps: Handy-Nachricht ist raus). */
  onLocalFire({ id, base, level, up, price, note, ps = 1, t }) {
    if (!this.on || !id) return;
    this._fired({ id, base, level, up, price, note, ps, t });
  }
  /**
   * Ein Alarm eines anderen Geräts ist hier ausgelöst: sofort hier melden (Wecker, Hinweis, Verlauf). Aufs Handy schicken
   * und den anderen Bescheid geben erst nach kurzer Wartezeit – ist das Gerät, das ihn gesetzt hat, selbst an, meldet es zuerst.
   */
  foreignFired(it, up, price, t = Date.now()) {
    const a = this.app;
    this.others.delete(it.id);   // neuer Fall (dauerhafter Alarm nach seiner Pause): was andere früher gemeldet haben, zählt nicht mehr
    this._note(it.id, t);
    const full = `${it.base} ${up ? '↑' : '↓'} ${fmtPrice(it.p)}${it.note ? ' · ' + it.note : ''} (Kurs ${fmtPrice(price)})`;
    logAlarm({ t, k: 'p', b: it.base, x: full, id: it.id, src: 'dev', after: it.rearm });
    a.ui?.toast?.(`🔔 Alarm (${it.foreign}): ${full}`, 'alert', 12000);
    a.alerts?.ring(full, { id: it.id, base: it.base, level: it.p });
    a.alertWatch?.refresh();
    setTimeout(async () => {
      if (!this.on || this.others.has(it.id)) return;   // inzwischen von einem anderen Gerät oder vom Wächter gemeldet
      const la = a.lvAlerts;
      let ps = la?.pushReady ? 1 : 0;
      if (la?.cfg.push && la.pushReady) { const r = await la.send('🔔 Alarm: ' + full, { urgent: true }).catch(() => null); ps = r && r.sent > r.failed ? 1 : 0; }
      if (this.others.has(it.id)) return;
      this._fired({ id: it.id, base: it.base, level: it.p, up, price, note: it.note, ps, t });
    }, FOREIGN_WAIT);
  }
  /**
   * Hat ein anderes Gerät oder der Wächter diesen Alarm schon gemeldet (dann keine zweite Handy-Nachricht)?
   * rearm: seit wann der Alarm hier scharf ist – eine Meldung von davor gehört zu einem früheren Fall (wieder scharf
   * gestellt oder ein dauerhafter Alarm nach seiner Pause) und zählt nicht.
   */
  firedRemotely(id, rearm = 0) { const t = this.cfg.seen?.[id]; return !!t && Date.now() - t < 10 * 60000 && !((+rearm || 0) > t); }
  async ping() {
    if (!this.on) return;
    this.pingT = Date.now();
    try { await publish(this.cfg.topic, { k: 'ping', t: this.pingT, dv: this.cfg.dev }); this.err = null; } catch (e) { this.err = String(e.message || e); }
    setTimeout(() => this.tick(true), 6000);
    setTimeout(() => this.tick(true), 16000);
  }
  /** Live-Verbindung zum Abgleich-Thema (nur im Fenster, das abgleicht): neue Nachrichten kommen sofort. */
  _live() {
    const want = this.on && this.lead ? this.cfg.topic : '';
    if (want === this.liveKey) return;
    this.live?.stop(); this.live = null; this.liveKey = want;
    if (!want) return;
    this.live = new LiveSocket({
      url: liveUrl(want), name: 'abgleich',
      onMessage: (m) => { if (m && m.event === 'message') { clearTimeout(this._kick); this._kick = setTimeout(() => this.tick(true), 150); } },
    }).start();
  }
  /** Regelmäßig: Nachrichten der anderen holen, Liste abgleichen, ab und zu nachfragen, ob der Wächter noch läuft. */
  async tick(now = false) {
    this._live();
    if (!this.on || !this.lead) return;
    if (this.busy) { if (now) this._again = true; return; }
    if (!now && document.visibilityState !== 'visible' && Date.now() - (this._lastPoll || 0) < 4 * POLL_MS) return;   // im Hintergrund seltener
    this.busy = true;
    try {
      this._lastPoll = Date.now();
      const me = this.cfg.dev;
      const ids = [...(this.cfg.ids || [])];
      const msgs = unseen(await poll(this.cfg.topic, this.cfg.lastT || 0), ids);
      let lastT = this.cfg.lastT || 0;
      const seen = { ...(this.cfg.seen || {}) };
      const foreign = { ...(this.cfg.foreign || {}) };
      const patch = {};
      const fired = [];
      let lists = false;
      for (const m of msgs) {
        lastT = Math.max(lastT, Math.floor(m.time / 1000));
        const d = m.d, mine = !!d.dv && d.dv === me;
        if (d.k === 'fired' && d.id && !mine) {
          const t = +d.t || m.time;
          this.others.add(d.id);
          if (!seen[d.id] || t > seen[d.id] + 1000) { fired.push([d, t, +seen[d.id] || 0]); seen[d.id] = t; }
        } else if (d.k === 'list' && d.dv && !mine) {
          const got = takeList(this.parts, d, m.time);
          if (got && got.t >= (foreign[got.dv]?.t || 0)) {
            // wieder scharf geschaltete Alarme: hier auch wieder scharf
            for (const o of got.items) if (seen[o.id] && o.rearm > seen[o.id]) { delete seen[o.id]; this.others.delete(o.id); }
            foreign[got.dv] = { t: got.t, name: got.name, items: got.items };
            lists = true;
          }
        } else if (d.k === 'drop' && d.dv && d.dv !== me) {
          if (foreign[d.dv] && (+d.t || m.time) >= (foreign[d.dv].t || 0)) { delete foreign[d.dv]; lists = true; }
        } else if (d.k === 'pong' || d.k === 'state') {
          const p = { t: +d.t || m.time, n: +d.n || 0, since: +d.since || 0, ver: /^\d+(\.\d+){1,3}$/.test(String(d.ver || '')) ? String(d.ver) : '' };
          if (!this.pong || p.t >= this.pong.t) this.pong = p;
          patch.wSeen = true; patch.multi = +d.m >= 1;
          for (const [id, t] of d.fired || []) if (!seen[id]) { seen[id] = +t; this.others.add(id); fired.push([{ id, by: 'vps' }, +t, 0]); }
        }
      }
      for (const [id, t] of Object.entries(seen)) if (Date.now() - t > 14 * 864e5) delete seen[id];
      // Geräte ohne Alarme nach 14 Tagen vergessen; höchstens 8 Geräte
      for (const [dv, f] of Object.entries(foreign)) if (!(f.items || []).length && Date.now() - (f.t || 0) > 14 * 864e5) { delete foreign[dv]; lists = true; }
      for (const dv of Object.keys(foreign).sort((a, b) => (foreign[b].t || 0) - (foreign[a].t || 0)).slice(8)) { delete foreign[dv]; lists = true; }
      if (msgs.length || lists) this.save({ lastT, ids, seen, pong: this.pong, foreign, ...patch });
      for (const [d, t, prev] of fired) this._remoteFired(d, t, prev);
      if (lists || fired.length) this.app.alertWatch?.refresh();
      this.err = null;
      await this.publishList();
      if (Date.now() - (this.pingT || 0) > PING_MS && !(this.pong && Date.now() - this.pong.t < PING_MS)) this.ping();
    } catch (e) { this.err = String(e.message || e); }
    finally { this.busy = false; if (this._again) { this._again = false; setTimeout(() => this.tick(true), 50); } }
  }
  /**
   * Ein anderes Gerät oder der Wächter hat einen Alarm ausgelöst: hier als ausgelöst markieren, in den Verlauf schreiben
   * und – wenn es gerade erst passiert ist – klingeln (ohne noch eine Handy-Nachricht).
   * prev: wann dieser Alarm davor zuletzt von anderen gemeldet wurde (0 = noch nie).
   */
  _remoteFired(d, t, prev = 0) {
    const a = this.app;
    let hit = null;
    for (const [base, list] of allAlerts({ includeFired: true })) for (const o of list) if (o.id === d.id) hit = { ...o, base };
    let info, rearm = 0;   // rearm: wann der Alarm zuletzt scharf gestellt wurde – was davor im Verlauf steht, ist ein anderer Fall
    if (hit) {
      if ((hit.rearm || 0) > t) return;
      // schon ausgelöst: fertig – außer ein dauerhafter Alarm hat nach seiner Pause noch einmal ausgelöst, während dieses
      // Gerät aus war (der Wächter prüft ihn dann von allein weiter): das ist ein neuer Fall
      const pause = repeatPauseMs();
      const again = !!hit.fired && hit.rep && t - hit.fired >= pause - repTol(pause);
      if (hit.fired && !again) return;
      rearm = again ? Math.min(t, Math.max(hit.rearm || 0, hit.fired + pause)) : hit.rearm || 0;
      claimOnce(alarmClaimKey(hit.id, rearm), 30000);
      markFired(hit.id, hit.keys, t, again);
      const own = a.drawings?.items?.find(x => x.id === hit.id);
      if (own && (!own.fired || (again && own.fired < t))) { own.fired = t; a.drawings._changed(); }
      info = { base: hit.base, p: hit.p, up: d.up != null ? !!d.up : hit.cond !== 'down', note: hit.note, px: +d.px || 0 };
    } else {
      // Alarm eines anderen Geräts: Angaben aus der Meldung, sonst aus dessen Liste
      let f = null;
      for (const x of Object.values(this.cfg.foreign || {})) for (const o of x.items || []) if (o.id === d.id) f = o;
      const base = /^[A-Z0-9]{1,16}$/.test(String(d.base || '')) ? String(d.base) : f?.base, p = +d.p > 0 ? +d.p : f?.p;
      if (!base || !(p > 0)) return;                          // Sammelmeldung ohne Einzelheiten: nichts zu zeigen
      // inzwischen wieder scharf gestellt (Meldung von vorher, z. B. beim Öffnen nachgelesen): das ist der alte Fall – er darf
      // den wieder scharfen Alarm hier nicht als „schon gemeldet“ sperren
      const stale = (f?.rearm || 0) > t;
      // dauerhafter Alarm, der davor schon einmal gemeldet war: innerhalb seiner Pause ist es dieselbe Berührung (ein
      // zweites Gerät meldet sie auch) – danach ein neuer Fall, scharf seit dem Ende der Pause
      const rest = f && !stale && prev > 0 ? restUntil(f, prev) : 0;
      if (rest > 0 && rest < Infinity && t < rest - repTol(rest - prev)) return;
      const stamp = stale ? -1 : rest > 0 && rest < Infinity ? Math.min(t, Math.max(f.rearm || 0, rest)) : f?.rearm;
      if (!claimOnce(alarmClaimKey(d.id, stamp), 30000)) return;   // hier schon gemeldet (dieses Gerät hat ihn selbst mit geprüft)
      rearm = stale ? 0 : +stamp || 0;
      info = { base, p, up: d.up != null ? !!d.up : f?.cond !== 'down', note: String(d.note || f?.note || '').slice(0, 40), px: +d.px || 0 };
    }
    const who = d.by === 'vps' ? 'vom Wächter auf dem VPS gemeldet' : `von ${String(d.dn || 'einem anderen Gerät').slice(0, 20)} gemeldet`;
    const txt = `${info.base} ${info.up ? '↑' : '↓'} ${fmtPrice(info.p)}${info.note ? ' · ' + info.note : ''}${info.px > 0 ? ` (Kurs ${fmtPrice(info.px)})` : ''}`;
    if (logAlarm({ t, k: 'p', b: info.base, x: txt, id: d.id, src: d.by === 'vps' ? 'vps' : 'dev', after: rearm })) {
      a.ui?.toast?.(`🔔 Alarm um ${fmtTime(t, a.tz)} (${who}): ${txt}`, 'alert', 10000);
      if (Date.now() - t < RING_MAX_AGE) a.alerts?.ring(txt, { id: d.id, base: info.base, level: info.p });
    }
  }
}
