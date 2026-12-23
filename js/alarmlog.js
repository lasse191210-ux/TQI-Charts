// Alarm-Verlauf: was hat wann ausgelöst (Preis-Alarme, Level-Alarme, Meldungen vom Alarm-Wächter auf dem VPS).
// Liegt im Browser-Speicher und gilt für alle Fenster und Zellen; die neuesten 300 Einträge bleiben.
const KEY = 'tqi-charts:alarm-log';
const MAX = 300;

const read = () => { try { const l = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(l) ? l : []; } catch { return []; } };

/** Verlauf, neueste zuerst: { t, k: 'p' Preis-Alarm | 'l' Level-Alarm | 's' Signal, b: Coin, x: Text, id?, src?: 'vps' }. */
export function alarmLog() { return read(); }

/** Eintrag anhängen. Derselbe Alarm (id) wird nur einmal je 10 Minuten aufgenommen (PC und VPS melden beide).
 *  after: Zeitpunkt, seit dem der Alarm wieder scharf ist – Einträge davor sind ein anderer Fall und zählen nicht als doppelt. */
export function logAlarm(e) {
  if (!e || !e.x) return false;
  const t = +e.t || Date.now();
  const list = read(), after = +e.after || 0;
  if (e.id && list.some(o => o.id === e.id && Math.abs((+o.t || 0) - t) < 600000 && !((+o.t || 0) < after && after <= t))) return false;
  list.unshift({ t, k: e.k || 'p', b: String(e.b || '').slice(0, 20), x: String(e.x).slice(0, 240), ...(e.id ? { id: String(e.id).slice(0, 40) } : {}), ...(e.src ? { src: String(e.src).slice(0, 8) } : {}) });
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX))); } catch { /* Speicher voll */ }
  return true;
}
export function clearAlarmLog() { try { localStorage.removeItem(KEY); } catch { /* egal */ } }
export const ALARM_LOG_KEY = KEY;
