// Alarme ohne PC (ab 1.9.7): gemeinsames Protokoll zwischen dem Chart am PC und dem Alarm-Wächter (z. B. im Browser des VPS).
// Die beiden tauschen sich über ein eigenes, zufälliges ntfy-Thema aus („Abgleich-Thema“, nicht das Thema fürs Handy):
// der PC schickt die Liste der Alarme, der Wächter meldet ausgelöste Alarme zurück. ntfy hebt Nachrichten 12 Stunden auf,
// deshalb wiederholt der Wächter seinen Stand regelmäßig. Über das Thema laufen nur Coin, Preis, Richtung und Notiz der Alarme.
import { NTFY_RE, DISCORD_RE, TG_TOKEN_RE } from './push.js';

export const RW_KEY = 'tqi-charts:remote';       // am PC: { on, topic, lastT, ids, listHash, listT, seen: {id: t}, pong }
export const WV_KEY = 'tqi-charts:watcher';      // im Wächter: { topic, push, items, fired, lastT, ids, listT, log, px }
const HOST = 'https://ntfy.sh/';
const b64e = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64d = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));

/** Kopplungs-Code: Abgleich-Thema und die Angaben fürs Handy (damit der Wächter selbst aufs Handy schicken kann). */
export function makeCode({ topic, push }) {
  const p = {};
  if (push?.ntfy && NTFY_RE.test(push.ntfy)) p.n = push.ntfy;
  if (push?.discord && DISCORD_RE.test(push.discord)) p.d = push.discord;
  if (push?.tgToken && TG_TOKEN_RE.test(push.tgToken) && push.tgChat) p.g = [push.tgToken, String(push.tgChat)];
  return 'TQIW1.' + b64e(JSON.stringify({ v: 1, s: topic, p }));
}
export function parseCode(str) {
  const m = /TQIW1\.([A-Za-z0-9_-]+)/.exec(String(str || '').trim());
  if (!m) throw new Error('Das ist kein Kopplungs-Code (er beginnt mit TQIW1.)');
  let j;
  try { j = JSON.parse(b64d(m[1])); } catch { throw new Error('Der Code ist unvollständig – bitte noch einmal ganz kopieren'); }
  if (!j || j.v !== 1 || !NTFY_RE.test(j.s || '')) throw new Error('Der Code passt nicht zu dieser Version');
  const p = j.p || {}, push = {};
  if (p.n && NTFY_RE.test(p.n)) push.ntfy = p.n;
  if (p.d && DISCORD_RE.test(p.d)) push.discord = p.d;
  if (Array.isArray(p.g) && TG_TOKEN_RE.test(p.g[0] || '') && p.g[1]) { push.tgToken = p.g[0]; push.tgChat = String(p.g[1]); }
  return { topic: j.s, push };
}

/** Nachricht ins Abgleich-Thema (leise, niedrigste Priorität). Wirft einen Fehler mit dem Grund, wenn ntfy sie nicht annimmt. */
export async function publish(topic, obj) {
  const body = JSON.stringify({ v: 1, ...obj });
  if (body.length > 3900) throw new Error('Nachricht zu lang');
  let r;
  try { r = await fetch(HOST + encodeURIComponent(topic) + '?priority=1', { method: 'POST', body }); }
  catch { throw new Error('ntfy nicht erreichbar (Internet, Werbeblocker oder der Browser blockiert die Anfrage)'); }
  if (!r.ok) { let why = 'HTTP ' + r.status; try { const j = await r.json(); if (j?.error) why = String(j.error).slice(0, 100); } catch { /* kein Text */ } throw new Error('ntfy: ' + why); }
  return true;
}
/**
 * Nachrichten seit einem Zeitpunkt (sinceSec = Unix-Sekunden der letzten gesehenen Nachricht, sonst die letzten 12 Stunden).
 * Bewusst nach Zeit statt nach Nachrichten-Kennung: eine Kennung, die bei ntfy schon verfallen ist, soll den Abgleich nie
 * blockieren. Schon gesehene Nachrichten sortiert der Aufrufer über ihre Kennung aus (siehe unseen).
 */
export async function poll(topic, sinceSec) {
  let r;
  const since = sinceSec > 0 ? String(Math.max(0, Math.floor(sinceSec) - 2)) : '12h';
  try { r = await fetch(`${HOST}${encodeURIComponent(topic)}/json?poll=1&since=${encodeURIComponent(since)}`, { cache: 'no-store' }); }
  catch { throw new Error('ntfy nicht erreichbar'); }
  if (!r.ok) throw new Error('ntfy: HTTP ' + r.status);
  const out = [];
  for (const line of (await r.text()).split('\n')) {
    if (!line.trim()) continue;
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (!m || m.event !== 'message' || typeof m.message !== 'string') continue;
    let d; try { d = JSON.parse(m.message); } catch { continue; }
    if (d && d.v === 1 && typeof d.k === 'string') out.push({ id: String(m.id || ''), time: (+m.time || 0) * 1000, d });
  }
  return out;
}
/** Nur die noch nicht gesehenen Nachrichten; ids = Liste der zuletzt gesehenen Kennungen (wird fortgeschrieben, höchstens 300). */
export function unseen(msgs, ids) {
  const have = new Set(ids);
  const out = [];
  for (const m of msgs) { if (!m.id || have.has(m.id)) continue; have.add(m.id); ids.push(m.id); out.push(m); }
  if (ids.length > 300) ids.splice(0, ids.length - 300);
  return out;
}
/** Alarm-Liste in Nachrichten zerlegen (jede höchstens ~3000 Zeichen). Eintrag: [id, Coin, Preis, Bedingung, Notiz, wieder scharf seit]. */
export function listMessages(items, seq, t = Date.now()) {
  const rows = items.map(o => [String(o.id).slice(0, 24), String(o.base).slice(0, 16), +o.p, o.cond === 'up' ? 'u' : o.cond === 'down' ? 'd' : 'c', String(o.note || '').slice(0, 40), +o.rearm || 0]);
  const parts = [[]];
  let len = 0;
  for (const r of rows) {
    const l = JSON.stringify(r).length + 1;
    if (len + l > 3000 && parts[parts.length - 1].length) { parts.push([]); len = 0; }
    parts[parts.length - 1].push(r); len += l;
  }
  return parts.map((a, i) => ({ k: 'list', t, seq, i, n: parts.length, a }));
}
export const condOf = (c) => (c === 'u' ? 'up' : c === 'd' ? 'down' : 'cross');
