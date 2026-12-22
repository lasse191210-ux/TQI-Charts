// Handy-Nachricht (ntfy, Discord, Telegram): gemeinsam für die Charts (Preis- und Level-Alarme) und den Alarm-Wächter.
// Thema, Webhook und Bot-Token trägt der Nutzer selbst ein; sie bleiben nur in diesem Browser (nie in Vorlagen oder im Sync).
import { storage } from './util.js';

export const PUSH_KEY = 'tqi-charts:push';
export const NTFY_RE = /^[A-Za-z0-9_-]{8,64}$/;
export const DISCORD_RE = /^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;
export const TG_TOKEN_RE = /^\d{5,}:[\w-]{30,}$/;
/** Neues, schwer zu ratendes ntfy-Thema (jeder, der das Thema kennt, könnte mitlesen). */
export const newNtfyTopic = (prefix = 'tqi-') => prefix + Array.from(crypto.getRandomValues(new Uint8Array(12)), x => 'abcdefghijkmnpqrstuvwxyz23456789'[x % 32]).join('');

export const pushCfg = () => storage.get(PUSH_KEY, {}) || {};
export const setPushCfg = (v) => storage.set(PUSH_KEY, v);
/** Ist mindestens ein Weg aufs Handy eingetragen? */
export const pushReady = (p = pushCfg()) => !!((p.ntfy && NTFY_RE.test(p.ntfy)) || (p.discord && DISCORD_RE.test(p.discord)) || (p.tgToken && p.tgChat));
/** Namen der eingerichteten Wege („ntfy, Discord“). */
export const pushNames = (p = pushCfg()) => [p.ntfy && NTFY_RE.test(p.ntfy) ? 'ntfy' : '', p.discord ? 'Discord' : '', p.tgToken && p.tgChat ? 'Telegram' : ''].filter(Boolean).join(', ');

/**
 * Text aufs Handy schicken. ntfy antwortet lesbar: dort steht fest, ob die Nachricht angenommen wurde.
 * Discord und Telegram lassen sich aus dem Browser nur „blind“ ansprechen (kein lesbares Ergebnis).
 * Ergebnis: { sent, failed, errors: ['ntfy: …'], checked: Zahl der Wege mit bestätigter Annahme }.
 */
export async function sendPush(p, text, { urgent = false } = {}) {
  const jobs = [];
  if (p.ntfy && NTFY_RE.test(p.ntfy)) {
    // ntfy: einfache Anfrage (Text + Angaben in der Adresse), Preis-Alarme mit höchster Priorität (lauter Ton auf dem Handy)
    const q = new URLSearchParams({ title: urgent ? 'TQI Charts · Alarm' : 'TQI Charts', priority: urgent ? '5' : '4', tags: urgent ? 'rotating_light' : 'bell' });
    jobs.push(['ntfy', (async () => {
      const r = await fetch(`https://ntfy.sh/${encodeURIComponent(p.ntfy)}?${q}`, { method: 'POST', body: text.slice(0, 3500) });
      if (!r.ok) { let why = 'HTTP ' + r.status; try { const j = await r.json(); if (j && j.error) why = String(j.error).slice(0, 120); } catch { /* kein Text */ } throw new Error(why); }
      return true;
    })()]);
  }
  if (p.discord && DISCORD_RE.test(p.discord)) {
    const fd = new FormData();
    fd.append('content', text.slice(0, 1900));
    jobs.push(['Discord', fetch(p.discord, { method: 'POST', body: fd, mode: 'no-cors' }).then(() => false)]);
  }
  if (p.tgToken && TG_TOKEN_RE.test(p.tgToken) && p.tgChat) {
    const body = new URLSearchParams({ chat_id: String(p.tgChat), text: text.slice(0, 3500), disable_web_page_preview: 'true' });
    jobs.push(['Telegram', fetch(`https://api.telegram.org/bot${p.tgToken}/sendMessage`, { method: 'POST', body, mode: 'no-cors' }).then(() => false)]);
  }
  const r = await Promise.allSettled(jobs.map(j => j[1]));
  const errors = [];
  let checked = 0;
  r.forEach((x, i) => {
    if (x.status === 'rejected') errors.push(`${jobs[i][0]}: ${/failed to fetch|networkerror|load failed/i.test(String(x.reason?.message || x.reason)) ? 'nicht erreichbar (Internet, Werbeblocker oder der Browser blockiert die Anfrage)' : String(x.reason?.message || x.reason).slice(0, 140)}`);
    else if (x.value === true) checked++;
  });
  return { sent: jobs.length, failed: errors.length, errors, checked };
}
