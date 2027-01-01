// Preis-Alarme: Alarm-Linien (Zeichenwerkzeug „Alarm“) werden bei jedem Trade geprüft – die des offenen Charts hier,
// die aller anderen Symbole im Alarm-Wächter (alertwatch.js), damit du das Symbol nicht offen haben musst.
// Ein Alarm klingelt nur einmal und ist dann aus – oder er ist „dauerhaft“ (ab 1.9.16, siehe alarmrepeat.js): dann wird er
// nach einer kurzen Pause von allein wieder scharf und klingelt bei jeder neuen Berührung.
// Auslösung: Wecker (klingelt bis zum Wegklicken), Hinweis im Chart, Vibration, System-Benachrichtigung und – wenn eingerichtet –
// Nachricht aufs Handy (ntfy, Discord, Telegram). Funktioniert, solange TQI Charts offen ist (PC reicht, auch im Hintergrund).
import { fmtPrice, claimOnce, alarmClaimKey } from './util.js';
import { APP } from './config.js';
import { ATAS_INFO } from './exchanges.js';
import { ringBell, bellCfg } from './alarmbell.js';
import { coinMarket } from './stars.js';
import { logAlarm } from './alarmlog.js';

export const ALERT_CONDS = [['cross', 'kreuzt'], ['up', 'steigt über'], ['down', 'fällt unter']];

export class Alerts {
  constructor(app) {
    this.app = app;
    this.lastPrice = null;
    this.ctx = null;
    // Ton auf dem Handy erst nach einer Berührung möglich: AudioContext beim ersten Antippen freischalten
    const unlock = () => {
      try {
        if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
        if (this.ctx.state === 'suspended') this.ctx.resume();
      } catch { /* kein Ton */ }
      window.removeEventListener('pointerdown', unlock, true);
    };
    window.addEventListener('pointerdown', unlock, true);
  }

  /** Alle Alarm-Linien des aktuellen Coins. */
  list() { return (this.app.drawings?.items || []).filter(x => x.type === 'alert'); }

  /** Nach dem Wechsel des Symbols: neu anfangen (kein Auslösen durch Sprung zum neuen Kurs). */
  reset() { this.lastPrice = null; this.app.objAlerts?.reset(); }

  check(price) {
    const prev = this.lastPrice;
    this.lastPrice = price;
    if (prev == null) return;
    const oa = this.app.objAlerts;
    for (const it of this.list()) {
      if (it.fired) { if (it.link) oa?.mem.delete(it.id); continue; }   // ausgelöst: gemerkte Seite vergessen (wieder scharf = neu anfangen)
      // Alarm an einer Linie (Trendlinie, VWAP-Band …): die Linie bewegt sich selbst – eigene Prüfung mit ihrem Stand von jetzt
      if (it.link && oa) { const r = oa.check(it, price); if (r) this.fire(it, r.up, price); continue; }
      if (prev === price) continue;
      const p = it.pts[0].p;
      const up = prev < p && price >= p, dn = prev > p && price <= p;
      const c = it.cond || 'cross';
      if ((c === 'cross' && (up || dn)) || (c === 'up' && up) || (c === 'down' && dn)) this.fire(it, up, price);
    }
  }

  fire(it, up, price) {
    const a = this.app;
    it.fired = Date.now();
    a.drawings._changed();
    if (!claimOnce(alarmClaimKey(it.id, it.rearm), 30000)) return; // schon in einer anderen Zelle / einem anderen Fenster gemeldet
    this.announce({ base: a.state.base, level: it.pts[0].p, up, price, note: it.note, id: it.id, rearm: it.rearm, t: it.fired });
  }

  /** Ausgelösten Preis-Alarm melden: Wecker, Hinweis, Vibration, System-Benachrichtigung, Handy. */
  announce({ base, level, up, price, note, id, push, rearm, t }) {
    const a = this.app;
    const own = base === a.state.base;
    const name = own ? a.market.ticker(base) : base;
    const dec = own ? a.priceDec : undefined;
    const txt = `${name} ${up ? '↑' : '↓'} ${fmtPrice(level, dec)}${note ? ' · ' + note : ''}`;
    const full = txt + ` (Kurs ${fmtPrice(price, dec)})`;
    logAlarm({ k: 'p', b: base, x: full, id, after: rearm });
    a.ui.toast('🔔 Alarm: ' + full, 'alert', 12000);
    // Alarme auf allen Geräten: hat ein anderes Gerät oder der Wächter schon gemeldet, keine zweite Handy-Nachricht;
    // sonst aufs Handy schicken und den anderen Bescheid geben (mit dem Ergebnis: ging die Handy-Nachricht raus?)
    const viaVps = !!id && !!a.remoteWatch?.firedRemotely(id, rearm);
    const la = a.lvAlerts;
    const sent = push !== false && !viaVps && la?.cfg.push && la.pushReady ? la.send('🔔 Alarm: ' + full, { urgent: true }).catch(() => null) : null;
    if (id && !viaVps && a.remoteWatch?.on) {
      Promise.resolve(sent).then((r) => {
        // ps = 1: Nachricht ist raus – oder bewusst abgeschaltet; ps = 0: nicht eingerichtet oder fehlgeschlagen (dann schickt der Wächter)
        const ps = sent ? (r && r.sent > r.failed ? 1 : 0) : (la?.pushReady ? 1 : 0);
        a.remoteWatch.onLocalFire({ id, base, level, up, price, note, ps, t });
      });
    }
    this.ring(full, { id, base, level });
  }

  /** Klingeln ohne Handy-Nachricht: Wecker bzw. Ton und Vibration, System-Benachrichtigung. */
  ring(full, { id, base, level } = {}) {
    const bell = bellCfg().bell;
    if (bell) {
      // Coin des Alarms (ab 1.9.15): der Wecker bietet dann „Ausführung … öffnen“ an. Nicht für NQ & Co. über ATAS;
      // Börse (ab 1.9.20) = die des Coins: Binance Perp – oder die Börse, an der sein Stern hängt (bis 1.9.19 die des offenen Charts)
      const coin = base && !(ATAS_INFO && base === ATAS_INFO.symbol) ? { base, market: coinMarket(base) } : {};
      // im Mehrfach-Layout klingelt das Hauptfenster (dort ist der Ton sicher freigeschaltet)
      if (APP.embed) { try { window.parent.postMessage({ type: 'tqi-alarm', text: full, ...coin }, location.origin); } catch { ringBell(full, coin); } } else ringBell(full, coin);
    } else {
      this.beep();
      try { navigator.vibrate?.([200, 100, 200]); } catch { /* egal */ }
    }
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        const n = new Notification('TQI Charts · Alarm', { body: full, tag: 'tqi-' + (id || base + level), renotify: true, requireInteraction: bell });
        n.onclick = () => { window.focus(); n.close(); };
      }
    } catch { /* manche Browser nur über Service Worker */ }
  }

  beep() {
    try {
      if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const ctx = this.ctx;
      const t = ctx.currentTime;
      for (const [k, f] of [[0, 880], [0.22, 1175], [0.44, 880]]) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + k);
        g.gain.exponentialRampToValueAtTime(0.25, t + k + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + k + 0.18);
        o.connect(g).connect(ctx.destination);
        o.start(t + k); o.stop(t + k + 0.2);
      }
    } catch { /* kein Ton */ }
  }

  /** Nach Nutzer-Aktion aufrufen (Browser verlangen das): Erlaubnis für Benachrichtigungen. */
  askPermission() {
    try {
      if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch?.(() => {});
    } catch { /* egal */ }
  }
  get permission() { return 'Notification' in window ? Notification.permission : 'unsupported'; }
}
