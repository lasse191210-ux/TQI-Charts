// Alarme ohne PC – Seite am PC: schickt die Alarm-Liste an den Wächter (Browser auf dem VPS) und übernimmt, was der
// Wächter gemeldet hat (Alarm als ausgelöst markieren, Eintrag im Verlauf). Nur das Fenster, das auch die Alarme aller
// Coins prüft (Alarm-Wächter des Browsers), spricht mit ntfy – so gibt es nichts doppelt.
import { RW_KEY, makeCode, publish, poll, unseen, listMessages } from './remoteproto.js';
import { NTFY_RE, newNtfyTopic, pushCfg } from './push.js';
import { allAlerts, markFired } from './alertwatch.js';
import { logAlarm } from './alarmlog.js';
import { ATAS_INFO } from './exchanges.js';
import { fmtPrice, fmtTime, claimOnce } from './util.js';

const read = () => { try { return JSON.parse(localStorage.getItem(RW_KEY) || 'null') || {}; } catch { return {}; } };
const POLL_MS = 30000, PING_MS = 3600e3, PONG_WAIT = 25000;

export class RemoteWatch {
  constructor(app) {
    this.app = app;
    this.cfg = read();
    this.pong = this.cfg.pong || null;      // letzte Antwort des Wächters: { t, n, since }
    this.pingT = 0; this.err = null; this.busy = false;
    this._pubT = 0;
    window.addEventListener('storage', (e) => {
      if (e.key === RW_KEY) { this.cfg = read(); this.pong = this.cfg.pong || this.pong; }
      else if (e.key && e.key.startsWith('tqi-charts:draw:')) this.soon();
    });
    setInterval(() => this.tick(), POLL_MS);
    setTimeout(() => this.tick(true), 4000);
  }
  get on() { return !!(this.cfg.on && NTFY_RE.test(this.cfg.topic || '')); }
  get lead() { return !!this.app.alertWatch?.lead; }
  save(patch) { this.cfg = { ...read(), ...patch }; try { localStorage.setItem(RW_KEY, JSON.stringify(this.cfg)); } catch { /* Speicher voll */ } }
  /** Zustand für die Anzeige: state = off | wait (gefragt, noch keine Antwort) | ok | lost (antwortet nicht) | err (ntfy nimmt nichts an). */
  status() {
    const now = Date.now(), p = this.pong;
    let state = 'off';
    if (this.on) {
      if (this.err) state = 'err';
      else if (p && now - p.t < PING_MS + 10 * 60000 && p.t >= (this.pingT || 0) - 5000) state = 'ok';
      else if (this.pingT && now - this.pingT < PONG_WAIT) state = 'wait';
      else state = p && now - p.t < PING_MS + 10 * 60000 ? 'ok' : 'lost';
    }
    return { on: this.on, state, n: p ? p.n : null, pongT: p ? p.t : 0, since: p ? p.since : 0, err: this.err, listT: this.cfg.listT || 0 };
  }
  /** Einschalten (legt beim ersten Mal das Abgleich-Thema an) bzw. ausschalten. */
  enable() { this.save({ on: true, topic: NTFY_RE.test(this.cfg.topic || '') ? this.cfg.topic : newNtfyTopic('tqiw-'), listHash: '' }); this.err = null; this.tick(true); }
  disable() { this.save({ on: false }); this.pong = null; this.err = null; }
  /** Neues Abgleich-Thema (alter Code wird ungültig). */
  reset() { this.save({ topic: newNtfyTopic('tqiw-'), lastT: 0, ids: [], listHash: '', pong: null, seen: {} }); this.pong = null; }
  /** Kopplungs-Code für den Wächter: Abgleich-Thema + deine Angaben fürs Handy. Enthält dein ntfy-Thema bzw. den Webhook. */
  code() { return makeCode({ topic: this.cfg.topic, push: pushCfg() }); }

  /** Aktive Preis-Alarme aller Coins (ohne das ATAS-Symbol – dafür gibt es auf dem VPS keine Kurse). */
  collect() {
    const out = [];
    for (const [base, list] of allAlerts()) {
      if (ATAS_INFO && base === ATAS_INFO.symbol) continue;
      for (const o of list) out.push({ id: o.id, base, p: o.p, cond: o.cond, note: o.note, rearm: o.rearm || 0 });
    }
    return out.sort((a, b) => (a.base + a.id).localeCompare(b.base + b.id));
  }
  soon() { clearTimeout(this._soon); this._soon = setTimeout(() => this.publishList(), 3000); }
  /** Liste schicken, wenn sie sich geändert hat (oder alle 6 Stunden, damit sie bei ntfy nicht verfällt). */
  async publishList(force = false) {
    if (!this.on || !this.lead) return false;
    const items = this.collect();
    const hash = JSON.stringify(items);
    if (!force && hash === this.cfg.listHash && Date.now() - (this.cfg.listT || 0) < 6 * 3600e3) return false;
    if (Date.now() - this._pubT < 2500) { this.soon(); return false; }
    this._pubT = Date.now();
    try {
      const seq = Date.now();
      for (const m of listMessages(items, seq)) await publish(this.cfg.topic, m);
      this.save({ listHash: hash, listT: Date.now(), listN: items.length });
      this.err = null;
      return true;
    } catch (e) { this.err = String(e.message || e); return false; }
  }
  /** Der PC hat selbst ausgelöst: dem Wächter sagen, damit er nicht noch einmal aufs Handy schickt. */
  onLocalFire({ id, base }) {
    if (!this.on || !id) return;
    publish(this.cfg.topic, { k: 'fired', by: 'pc', id, base, t: Date.now() }).then(() => { this.err = null; }, (e) => { this.err = String(e.message || e); });
  }
  /** Hat der Wächter diesen Alarm schon gemeldet (dann keine zweite Handy-Nachricht)? */
  firedRemotely(id) { const t = this.cfg.seen?.[id]; return !!t && Date.now() - t < 10 * 60000; }
  async ping() {
    if (!this.on) return;
    this.pingT = Date.now();
    try { await publish(this.cfg.topic, { k: 'ping', t: this.pingT }); this.err = null; } catch (e) { this.err = String(e.message || e); }
    setTimeout(() => this.tick(true), 6000);
    setTimeout(() => this.tick(true), 16000);
  }
  /** Regelmäßig: Meldungen des Wächters holen, Liste abgleichen, ab und zu nachfragen, ob er noch läuft. */
  async tick(now = false) {
    if (!this.on || !this.lead || this.busy) return;
    if (!now && document.visibilityState !== 'visible' && Date.now() - (this._lastPoll || 0) < 4 * POLL_MS) return;   // im Hintergrund seltener
    this.busy = true;
    try {
      this._lastPoll = Date.now();
      const ids = [...(this.cfg.ids || [])];
      const msgs = unseen(await poll(this.cfg.topic, this.cfg.lastT || 0), ids);
      let lastT = this.cfg.lastT || 0;
      const seen = { ...(this.cfg.seen || {}) };
      for (const m of msgs) {
        lastT = Math.max(lastT, Math.floor(m.time / 1000));
        const d = m.d;
        if (d.k === 'fired' && d.by === 'vps' && d.id) { seen[d.id] = +d.t || m.time; this._remoteFired(d, +d.t || m.time); }
        else if (d.k === 'pong' || d.k === 'state') {
          const p = { t: +d.t || m.time, n: +d.n || 0, since: +d.since || 0 };
          if (!this.pong || p.t >= this.pong.t) this.pong = p;
          for (const [id, t] of d.fired || []) if (!seen[id]) { seen[id] = +t; this._remoteFired({ id }, +t); }
        }
      }
      for (const [id, t] of Object.entries(seen)) if (Date.now() - t > 14 * 864e5) delete seen[id];
      if (msgs.length) this.save({ lastT, ids, seen, pong: this.pong });
      this.err = null;
      await this.publishList();
      if (Date.now() - (this.pingT || 0) > PING_MS && !(this.pong && Date.now() - this.pong.t < PING_MS)) this.ping();
    } catch (e) { this.err = String(e.message || e); }
    finally { this.busy = false; }
  }
  /** Der Wächter hat einen Alarm ausgelöst: hier als ausgelöst markieren und in den Verlauf schreiben. */
  _remoteFired(d, t) {
    const a = this.app;
    let hit = null;
    for (const [base, list] of allAlerts({ includeFired: true })) for (const o of list) if (o.id === d.id) hit = { ...o, base };
    if (!hit || hit.fired || (hit.rearm || 0) > t) return;
    claimOnce('alert|' + hit.id, 30000);
    markFired(hit.id, hit.keys, t);
    const own = a.drawings?.items?.find(x => x.id === hit.id);
    if (own && !own.fired) { own.fired = t; a.drawings._changed(); }
    const up = d.up != null ? !!d.up : hit.cond !== 'down';
    const txt = `${hit.base} ${up ? '↑' : '↓'} ${fmtPrice(hit.p)}${hit.note ? ' · ' + hit.note : ''}${d.px > 0 ? ` (Kurs ${fmtPrice(+d.px)})` : ''}`;
    if (logAlarm({ t, k: 'p', b: hit.base, x: txt, id: hit.id, src: 'vps' })) a.ui?.toast?.(`🔔 Alarm um ${fmtTime(t, a.tz)} (vom Wächter auf dem VPS gemeldet): ${txt}`, 'alert', 10000);
    a.alertWatch?.refresh();
  }
}
