// Alarme auf allen Geräten (ab 1.9.7, mehrere Geräte ab 1.9.9): gemeinsames Protokoll zwischen den Charts (PC, Handy)
// und dem Alarm-Wächter (z. B. im Browser des VPS). Alle tauschen sich über ein eigenes, zufälliges ntfy-Thema aus
// („Abgleich-Thema“, nicht das Thema fürs Handy): jedes Gerät schickt die Liste seiner Alarme, wer einen Alarm auslöst,
// meldet es den anderen. ntfy hebt Nachrichten 12 Stunden auf, deshalb wiederholt der Wächter seinen Stand regelmäßig.
// Über das Thema laufen nur Coin, Preis, Richtung und Notiz der Alarme.
//   list  { t, seq, i, n, a: Zeilen, dv: Gerät, dn: Name }      Liste der eigenen Alarme eines Geräts (in Teilen)
//   fired { by: 'pc' | 'vps', dv, dn, id, base, p, px, up, note, ps, t }   ausgelöst; ps = 1: Handy-Nachricht ist raus (oder
//         bewusst abgeschaltet), ps = 0: konnte nicht schicken – dann schickt der Wächter
//   drop  { dv, t }                                               Liste eines Geräts verwerfen
//   ping  { t, dv }   pong / state { t, n, since, m: 1, ver, dvs, fired }      Wächter lebt (m = kennt mehrere Geräte)
import { NTFY_RE, DISCORD_RE, TG_TOKEN_RE } from './push.js';

export const RW_KEY = 'tqi-charts:remote';       // am Gerät: { on, topic, role, dev, name, lastT, ids, listHash, listT, seen: {id: t}, pong, foreign: {Gerät: {t, name, items}}, multi, wSeen }
export const WV_KEY = 'tqi-charts:watcher';      // im Wächter: { topic, push, lists: {Gerät: {t, name, items}}, items, fired, lastT, ids, log, px }
const HOST = 'https://ntfy.sh/';
/** Live-Verbindung zum Abgleich-Thema: meldet neue Nachrichten sofort (auch in einem Fenster im Hintergrund). */
export const liveUrl = (topic) => 'wss://ntfy.sh/' + encodeURIComponent(topic) + '/ws';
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
  if (!m && /TQIJ1\./.test(String(str || ''))) throw new Error('Das ist der Code zum Verbinden eines Handys. Für den Wächter am PC bei „Wächter auf dem VPS“ auf „Code kopieren“ drücken.');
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

/** Code zum Verbinden eines weiteren Geräts (Handy): enthält nur das Abgleich-Thema, nichts fürs Handy. */
export function makeJoin(topic) { return 'TQIJ1.' + b64e(JSON.stringify({ v: 1, s: topic })); }
/** Nimmt den Geräte-Code (TQIJ1), einen Link mit „#w=…“ oder notfalls den Wächter-Code (TQIW1) – gebraucht wird nur das Thema. */
export function parseJoin(str) {
  const m = /TQI[JW]1\.([A-Za-z0-9_-]+)/.exec(String(str || '').trim());
  if (!m) throw new Error('Das ist kein Code zum Verbinden (er beginnt mit TQIJ1.)');
  let j;
  try { j = JSON.parse(b64d(m[1])); } catch { throw new Error('Der Code ist unvollständig – bitte noch einmal ganz kopieren'); }
  if (!j || j.v !== 1 || !NTFY_RE.test(j.s || '')) throw new Error('Der Code passt nicht zu dieser Version');
  return { topic: j.s };
}

/**
 * Nachricht ins Abgleich-Thema (leise, niedrigste Priorität). Wirft einen Fehler mit dem Grund, wenn ntfy sie nicht annimmt.
 * keepalive: die Anfrage läuft zu Ende, auch wenn die Seite gerade in den Hintergrund geht (Handy).
 */
export async function publish(topic, obj, { keepalive = false } = {}) {
  const body = JSON.stringify({ v: 1, ...obj });
  if (body.length > 3900) throw new Error('Nachricht zu lang');
  let r;
  try { r = await fetch(HOST + encodeURIComponent(topic) + '?priority=1', { method: 'POST', body, keepalive }); }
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
/** Alarm-Liste in Nachrichten zerlegen (jede höchstens ~3000 Zeichen). Eintrag: [id, Coin, Preis, Bedingung, Notiz, wieder scharf seit]
 *  und ab 1.9.11 bei Alarmen an einer Linie ein siebtes Feld: die schräge Linie [t1, p1, t2, p2, log] zum Nachrechnen oder
 *  1 = der Preis ist der letzte Stand einer Indikator-Linie (bewegt sich). Ältere Versionen lesen nur die ersten sechs.
 *  Ab 1.9.16 bei dauerhaften Alarmen zwei weitere Felder: die Pause in Minuten und – wenn er gerade ruht – wann er zuletzt
 *  ausgelöst hat (das siebte Feld ist dann 0, wenn es sonst fehlte). Ältere Versionen lesen sie nicht.
 *  Ab 1.9.20 als zehntes Feld die Börse (Markt-Kennung), wenn der Stern des Coins an einer bestimmten Börse hängt – die
 *  anderen Geräte und der Wächter prüfen den Alarm dann mit den Kursen von dort (Felder davor sind dann 0, wenn sie fehlten). */
export function listMessages(items, seq, t = Date.now(), dev = null) {
  const rows = items.map(o => {
    const r = [String(o.id).slice(0, 24), String(o.base).slice(0, 16), +o.p, o.cond === 'up' ? 'u' : o.cond === 'down' ? 'd' : 'c', String(o.note || '').slice(0, 40), +o.rearm || 0];
    if (Array.isArray(o.ln) && o.ln.length >= 4) r.push(o.ln.slice(0, 5).map(Number)); else if (o.dyn) r.push(1);
    if (+o.rep > 0) { if (r.length < 7) r.push(0); r.push(+o.rep); if (+o.fired > 0) r.push(+o.fired); }
    if (typeof o.m === 'string' && MARKET_RE.test(o.m)) { while (r.length < 9) r.push(0); r.push(o.m); }
    return r;
  });
  const parts = [[]];
  let len = 0;
  for (const r of rows) {
    const l = JSON.stringify(r).length + 1;
    if (len + l > 3000 && parts[parts.length - 1].length) { parts.push([]); len = 0; }
    parts[parts.length - 1].push(r); len += l;
  }
  return parts.map((a, i) => ({ k: 'list', t, seq, i, n: parts.length, a, ...(dev ? { dv: String(dev.id), dn: String(dev.name || '').slice(0, 20) } : {}) }));
}
export const condOf = (c) => (c === 'u' ? 'up' : c === 'd' ? 'down' : 'cross');
/** Markt-Kennung in einer Alarm-Liste (z. B. okx-perp). */
const MARKET_RE = /^[a-z0-9-]{3,24}$/;
/**
 * Teile einer Liste sammeln. parts: Map (bleibt beim Aufrufer), d: Nachricht, time: Zeit der Nachricht.
 * Ergebnis, sobald alle Teile da sind: { dv, name, t, items } – sonst null. Listen ohne Gerät (Version 1.9.7/1.9.8) zählen als „pc“.
 */
export function takeList(parts, d, time) {
  if (!d || d.k !== 'list' || !Array.isArray(d.a)) return null;
  const dv = /^[A-Za-z0-9_-]{1,24}$/.test(String(d.dv || '')) ? String(d.dv) : 'pc';
  const k = dv + '|' + String(d.seq);
  const got = parts.get(k) || { n: +d.n || 1, p: new Map(), t: +d.t || time };
  got.p.set(+d.i || 0, d.a); parts.set(k, got);
  if (got.p.size < got.n) return null;
  const items = [];
  for (let i = 0; i < got.n; i++) for (const r of got.p.get(i) || []) {
    if (!Array.isArray(r) || !(+r[2] > 0) || !/^[A-Z0-9]{1,16}$/.test(String(r[1]))) continue;
    const x = { id: String(r[0]).slice(0, 24), base: String(r[1]), p: +r[2], cond: condOf(r[3]), note: String(r[4] || '').slice(0, 40), rearm: +r[5] || 0 };
    if (Array.isArray(r[6]) && r[6].length >= 4 && r[6].slice(0, 4).every(v => Number.isFinite(+v))) { x.ln = r[6].slice(0, 5).map(Number); x.dyn = 1; }
    else if (r[6] === 1) x.dyn = 1;
    if (+r[7] > 0) { x.rep = Math.min(240, +r[7]); if (+r[8] > 0) x.fired = +r[8]; }
    if (typeof r[9] === 'string' && MARKET_RE.test(r[9])) x.m = r[9];
    items.push(x);
  }
  // fertige und ältere Teile dieses Geräts wegräumen
  for (const key of [...parts.keys()]) if (key.startsWith(dv + '|') && +key.slice(dv.length + 1) <= +d.seq) parts.delete(key);
  return { dv, name: String(d.dn || (dv === 'pc' ? 'PC' : 'Gerät')).slice(0, 20), t: got.t, items: items.slice(0, 300) };
}
