// Dauerhafte Alarme (ab 1.9.16): ein Alarm klingelt entweder nur einmal und ist dann aus (wie bisher) – oder er ist
// „dauerhaft“ (rep): er klingelt bei jeder neuen Berührung. Nach dem Auslösen ruht er eine kurze Pause (sonst klingelte er
// im Sekundentakt, solange der Kurs an der Stelle hin- und herpendelt) und ist danach von allein wieder scharf.
// Die Regel ist überall dieselbe und hängt nur an zwei Zeiten: wann er zuletzt ausgelöst hat und wie lang die Pause ist.
// So kommen Chart, Alarm-Wächter des Browsers, die anderen Geräte und der Wächter auf dem VPS ohne Absprache zum selben
// Ergebnis – auch wenn das Gerät, an dem der Alarm gesetzt wurde, gerade aus ist.
// Am eigenen Gerät wird der Alarm nach der Pause wirklich umgestellt (wie mit „wieder aktivieren“); das macht der
// Alarm-Wächter des Browsers (alertwatch.js) in allen Zeichnungs-Speichern, auch für andere Coins.
const DRAW = 'tqi-charts:draw:';

/** Uhren verschiedener Geräte gehen nie ganz gleich: so viel Spielraum bei Vergleichen über Geräte hinweg. */
export const REP_TOL = 5000;
/** Spielraum für eine Pause dieser Länge (bei sehr kurzen Pausen höchstens die halbe Pause). */
export const repTol = (pauseMs) => Math.min(REP_TOL, Math.max(0, pauseMs) / 2);

/**
 * Bis wann ruht ein Alarm? o: { rearm, rep } – rearm = Zeitpunkt des letzten Scharfstellens, rep = Pause in Minuten
 * (0 / fehlt: klingelt nur einmal); last = wann er zuletzt ausgelöst hat (0 = nie).
 * Rückgabe: 0 = scharf (nie ausgelöst oder seither wieder scharf gestellt), ein Zeitpunkt = ruht bis dahin (dauerhaft),
 * Infinity = ausgelöst und bleibt aus.
 */
export function restUntil(o, last) {
  if (!(last > 0) || (+o.rearm || 0) > last) return 0;
  const rep = +o.rep || 0;
  return rep > 0 ? last + rep * 60000 : Infinity;
}
/**
 * Kennung des aktuellen Falls: seit wann der Alarm scharf ist. Wie rearm – nur dass ein dauerhafter Alarm nach seiner
 * Pause als neuer Fall zählt (er darf sich wieder melden, und das Merken einer Linie fängt neu an).
 */
export function armStamp(o, last) {
  const u = restUntil(o, last);
  return u > 0 && u < Infinity ? Math.max(+o.rearm || 0, u) : +o.rearm || 0;
}

/** Ist dieser Alarm dauerhaft, ausgelöst und seine Pause um? */
export const repeatDue = (it, now, pauseMs) => !!it && it.type === 'alert' && it.rep === true && it.fired > 0 && now - it.fired >= pauseMs;

/**
 * Fällige Alarme einer Liste wieder scharf stellen. rearm bekommt das Ende der Pause (nicht „jetzt“): so nennen alle
 * Geräte denselben Zeitpunkt, und ein Auslösen, das ein anderes Gerät kurz danach meldet, zählt als neuer Fall.
 * true = etwas geändert.
 */
export function rearmList(items, now, pauseMs) {
  let hit = false;
  for (const it of items || []) if (repeatDue(it, now, pauseMs)) { it.rearm = Math.max(+it.rearm || 0, it.fired + pauseMs); it.fired = null; hit = true; }
  return hit;
}

/**
 * Dasselbe in allen Zeichnungs-Speichern des Browsers. skip = der Speicher, dessen Liste der offene Chart selbst im
 * Speicher hält: den stellt der Chart selbst um und schreibt ihn zurück (sonst überschriebe er die Änderung beim
 * nächsten Speichern). Gibt die geänderten Speicher zurück.
 */
export function rearmDue(now, pauseMs, skip = null) {
  const keys = [], changed = [];
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(DRAW) && k !== skip) keys.push(k); } } catch { return changed; }
  for (const k of keys) {
    let list = null;
    try { list = JSON.parse(localStorage.getItem(k) || 'null'); } catch { /* unlesbar: lassen */ }
    if (!Array.isArray(list) || !rearmList(list, now, pauseMs)) continue;
    try { localStorage.setItem(k, JSON.stringify(list)); changed.push(k); } catch { /* Speicher voll */ }
  }
  return changed;
}

/**
 * Alle Alarme in allen Zeichnungs-Speichern auf „dauerhaft“ bzw. „nur einmal“ stellen (Knopf „für alle übernehmen“).
 * skip wie oben. Gibt die Zahl der geänderten Alarme zurück.
 */
export function setRepeatAll(on, skip = null) {
  const keys = [];
  let n = 0;
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(DRAW) && k !== skip) keys.push(k); } } catch { return n; }
  for (const k of keys) {
    let list = null;
    try { list = JSON.parse(localStorage.getItem(k) || 'null'); } catch { /* unlesbar: lassen */ }
    if (!Array.isArray(list)) continue;
    const m = setRepeatList(list, on);
    if (!m) continue;
    try { localStorage.setItem(k, JSON.stringify(list)); n += m; } catch { /* Speicher voll */ }
  }
  return n;
}
/** Dasselbe für eine Liste; Rückgabe: Zahl der geänderten Alarme. */
export function setRepeatList(items, on) {
  let n = 0;
  for (const it of items || []) {
    if (!it || it.type !== 'alert' || (it.rep === true) === !!on) continue;
    if (on) it.rep = true; else delete it.rep;
    n++;
  }
  return n;
}
/** Einen Alarm (id) in allen Zeichnungs-Speichern umstellen – er kann in mehreren Zellen/Fenstern als Kopie liegen. */
export function setRepeatId(id, on, skip = null) {
  const keys = [];
  let n = 0;
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(DRAW) && k !== skip) keys.push(k); } } catch { return n; }
  for (const k of keys) {
    let list = null;
    try { list = JSON.parse(localStorage.getItem(k) || 'null'); } catch { /* unlesbar: lassen */ }
    if (!Array.isArray(list)) continue;
    const m = setRepeatList(list.filter(it => it && it.id === id), on);
    if (!m) continue;
    try { localStorage.setItem(k, JSON.stringify(list)); n += m; } catch { /* Speicher voll */ }
  }
  return n;
}
