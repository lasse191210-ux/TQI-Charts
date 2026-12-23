// Alarme an Linien – die reinen Rechen-Helfer ohne Abhängigkeiten (Chart, Wächter über alle Symbole, Wächter-Seite auf dem VPS).
/** Zeichnungen, an die ein Alarm gehängt werden kann. */
export const LINKABLE = new Set(['trend', 'ray', 'hline', 'hray', 'avwap']);
/** So lange ruht ein Alarm, nachdem seine Linie neu angesetzt hat (die Bänder liegen dann erst alle am Kurs). */
export const HOLD_MS = 30 * 60000;
/** Springt der Stand um mehr als diesen Anteil, gilt das als neue Linie – kein Auslösen durch den Sprung. */
export const JUMP = 0.0015;

/** Linie zum Nachrechnen: [t1, p1, t2, p2, log]. null, wenn sie nach rechts nicht weiterläuft (Strahl nach links, senkrecht). */
export function lineOf(it, log = false) {
  if (!it || !Array.isArray(it.pts) || it.pts.length < 2) return null;
  let a = it.pts[0], b = it.pts[1];
  if (!(a.p > 0) || !(b.p > 0) || a.t === b.t) return null;
  if (it.type === 'ray') { if (b.t < a.t) return null; }
  else if (it.type === 'trend') { if (b.t < a.t) [a, b] = [b, a]; }
  else return null;
  return [a.t, a.p, b.t, b.p, log ? 1 : 0];
}
/** Preis der Linie zu einem Zeitpunkt (linear in der Zeit; mit log gerade auf logarithmischer Skala). NaN vor ihrem Anfang. */
export function lineAt(ln, t = Date.now()) {
  if (!Array.isArray(ln) || ln.length < 4) return NaN;
  const [t1, p1, t2, p2, log] = ln;
  if (!(t2 > t1) || t < t1) return NaN;
  const f = (t - t1) / (t2 - t1);
  const v = log && p1 > 0 && p2 > 0 ? Math.exp(Math.log(p1) + (Math.log(p2) - Math.log(p1)) * f) : p1 + (p2 - p1) * f;
  return v > 0 ? v : NaN;
}
/**
 * Kreuzt der Kurs eine Linie, die sich selbst bewegt? mem merkt sich je Alarm die Seite und den letzten Stand:
 * { side: −1 unter / +1 über der Linie, p: letzter Stand }. Rückgabe { up } beim Kreuzen, sonst null.
 * Springt die Linie (neuer Anker, verschoben), wird nur die Seite neu gemerkt – der Sprung selbst löst nichts aus.
 * stamp: Kennung des Alarm-Zustands (Zeit des letzten Scharfstellens). Ändert sie sich, fängt das Merken neu an – ein
 * wieder scharf gestellter Alarm meldet sich nicht sofort wegen einer Seite von vor Stunden.
 */
export function crossMoving(mem, price, p, cond = 'cross', stamp = 0) {
  if (mem.stamp !== stamp) { mem.side = null; mem.p = 0; mem.stamp = stamp; }
  if (!Number.isFinite(p) || !(p > 0) || !Number.isFinite(price)) return null;
  const jumped = mem.p > 0 && Math.abs(p - mem.p) / mem.p > JUMP;
  const was = jumped ? null : mem.side;
  mem.p = p;
  const side = price > p ? 1 : price < p ? -1 : 0;
  if (side !== 0) mem.side = side; else if (jumped) mem.side = null;
  if (was == null) return null;
  const up = was < 0 && price >= p, dn = was > 0 && price <= p;
  if ((cond === 'cross' && (up || dn)) || (cond === 'up' && up) || (cond === 'down' && dn)) return { up };
  return null;
}
