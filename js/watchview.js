// Alarm-Wächter (ab 1.9.7): schlanke Seite ohne Chart (?view=watch), die z. B. im Browser des VPS offen bleibt.
// Sie bekommt die Preis-Alarme vom PC (über ein eigenes ntfy-Thema), prüft die Kurse rund um die Uhr über den
// Ticker-Stream von Bybit (USDT-Perpetuals) und schickt die Handy-Nachricht – auch wenn der PC aus ist.
// Der Kopplungs-Code (enthält das ntfy-Thema bzw. den Webhook fürs Handy) wird hier eingefügt und bleibt nur in diesem Browser.
import { MARKETS } from './exchanges.js';
import { tickerStream, TICKER_MARKET } from './tickerstream.js';
import { WV_KEY, parseCode, publish, poll, unseen, condOf } from './remoteproto.js';
import { sendPush, pushNames, pushReady } from './push.js';
import { APP } from './config.js';
import { fmtPrice, fmtDateTime, fmtTime, escapeHtml as esc, nf, localTz } from './util.js';

const POLL_MS = 15000, GRACE_MS = 5000, STATE_MS = 6 * 3600e3, MARKET = TICKER_MARKET, NO_PX_MS = 20000;
const read = () => { try { return JSON.parse(localStorage.getItem(WV_KEY) || 'null') || {}; } catch { return {}; } };

export function hostWatch(root) {
  const tz = localTz();
  let S = { topic: '', push: {}, items: [], fired: {}, lastT: 0, ids: [], log: [], px: {}, ...read() };
  const save = () => { try { localStorage.setItem(WV_KEY, JSON.stringify(S)); } catch { /* Speicher voll */ } };
  const R = {
    since: Date.now(), sock: null, sockKey: '', sockSt: 'off', lastTick: 0, prev: new Map(), parts: new Map(),
    syncT: 0, syncErr: null, pushErr: null, pongT: 0, stateT: 0, pending: new Map(), locked: null, pollBusy: false, tickT: 0, noPx: new Set(),
  };
  document.title = 'TQI Alarm-Wächter';
  document.body.classList.add('flow-host');
  document.documentElement.dataset.theme = 'light';
  root.innerHTML = `<div class="wv">
    <header class="wv-head"><b>TQI Charts · Alarm-Wächter</b><span class="status off" id="wvStat"><i></i><span></span></span><div class="grow"></div><span class="muted">Version ${esc(APP.version)}</span></header>
    <main class="wv-main" id="wvMain"></main></div>`;
  const $ = (s) => root.querySelector(s);
  const paired = () => !!S.topic;
  const active = () => (S.items || []).filter(o => !S.fired[o.id]);
  const log = (text, kind = '') => { S.log = [{ t: Date.now(), x: String(text).slice(0, 200), k: kind }, ...(S.log || [])].slice(0, 100); save(); };

  // ---------------------------------------------------------------- Anzeige
  function render() {
    const main = $('#wvMain');
    if (!main) return;
    if (R.locked === false) { main.innerHTML = `<div class="wv-card"><h3>Der Wächter läuft schon in einem anderen Tab</h3><p class="muted">Dieses Fenster kannst du schließen.</p></div>`; return; }
    if (!paired()) {
      if ($('#wvCode')) return;   // Eingabe nicht überschreiben
      main.innerHTML = `<div class="wv-card"><h3>Mit deinem PC koppeln</h3>
        <ol><li>Am PC in TQI Charts rechts auf die Glocke → unten <b>„Alarme ohne PC“</b> → <b>„Code kopieren“</b>.</li>
          <li>Hier einfügen und auf „Koppeln“ drücken.</li><li>Dieses Fenster offen lassen (minimieren geht).</li></ol>
        <textarea id="wvCode" rows="3" spellcheck="false" autocomplete="off" placeholder="TQIW1.…"></textarea>
        <div class="wv-row"><button class="tb primary" id="wvPair">Koppeln</button><span class="muted" id="wvPairMsg"></span></div>
        <p class="muted">Der Code enthält dein ntfy-Thema bzw. deinen Discord-Webhook fürs Handy. Er bleibt nur in diesem Browser und geht nur an ntfy bzw. Discord.</p></div>`;
      $('#wvPair').onclick = () => {
        try {
          const c = parseCode($('#wvCode').value);
          S = { ...S, topic: c.topic, push: c.push, items: [], fired: {}, lastT: 0, ids: [], listT: 0, px: {} };
          log('Gekoppelt' + (pushReady(c.push) ? ' · Handy: ' + pushNames(c.push) : ' · ohne Handy-Nachricht'));
          save(); render(); tick(true);
        } catch (e) { $('#wvPairMsg').textContent = e.message; }
      };
      return;
    }
    const act = active(), now = Date.now();
    const stale = act.length && R.lastTick && now - R.lastTick > 60000;
    // Coins, für die Bybit keinen Kurs liefert (dort unbekannt, umbenannt oder ausgelistet): diese Alarme prüft niemand
    // (einmal je Coin ins Protokoll; gemerkt, solange es den Alarm gibt und kein Kurs kommt – auch über ein Neu-Verbinden)
    const actB = new Set(act.map(o => o.base));
    for (const b of R.sock?.missing ? R.sock.missing(NO_PX_MS) : []) if (actB.has(b) && !R.noPx.has(b)) { R.noPx.add(b); log(`${b}: Bybit liefert keinen Kurs (Coin dort unbekannt, umbenannt oder ausgelistet) – dieser Alarm wird hier nicht geprüft`, 'err'); }
    for (const b of [...R.noPx]) if (!actB.has(b) || R.sock?.seen?.(b)) R.noPx.delete(b);
    const miss = R.noPx;
    const nMiss = act.filter(o => miss.has(o.base)).length;
    const rows = act.slice().sort((a, b) => a.base.localeCompare(b.base) || b.p - a.p).map(o => {
      const px = R.prev.get(o.base), d = px > 0 ? (o.p / px - 1) * 100 : null;
      return `<div class="wv-al"><b>${esc(o.base)}</b><span class="${o.cond}">${o.cond === 'up' ? '↑' : o.cond === 'down' ? '↓' : '↕'} ${esc(fmtPrice(o.p))}</span><span class="muted">${esc(o.note || '')}</span><span class="wv-d">${px > 0 ? esc(fmtPrice(px)) : miss.has(o.base) ? '' : '…'}</span><span class="wv-d ${miss.has(o.base) ? 'warn' : ''}">${miss.has(o.base) ? 'kein Kurs' : d != null ? (d >= 0 ? '+' : '−') + nf(Math.abs(d) < 10 ? 2 : 1).format(Math.abs(d)) + ' %' : ''}</span></div>`;
    }).join('');
    main.innerHTML = `<div class="wv-card">
        <div class="wv-kv"><span>Kurse</span><b class="${R.sockSt === 'live' && !stale && !nMiss ? 'ok' : act.length ? 'warn' : ''}">${!act.length ? 'keine Alarme – nichts zu prüfen' : R.sockSt === 'live' && !stale ? 'live (Bybit Perp)' + (R.lastTick ? ' · letzter Kurs ' + esc(fmtTime(R.lastTick, tz, true)) : '') + (nMiss ? ` · ${nMiss} ${nMiss === 1 ? 'Alarm' : 'Alarme'} ohne Kurs` : '') : 'verbinde …'}</b></div>
        <div class="wv-kv"><span>Abgleich mit dem PC</span><b class="${R.syncErr ? 'warn' : 'ok'}">${R.syncErr ? esc(R.syncErr) : R.syncT ? 'zuletzt ' + esc(fmtTime(R.syncT, tz, true)) : 'läuft …'}</b></div>
        <div class="wv-kv"><span>Handy</span><b class="${pushReady(S.push) && !R.pushErr ? 'ok' : 'warn'}">${R.pushErr ? 'letzte Nachricht ging nicht raus: ' + esc(R.pushErr) : pushReady(S.push) ? esc(pushNames(S.push)) : 'nicht eingerichtet – am PC „Handy einrichten“ und neu koppeln'}</b></div>
        <div class="wv-kv"><span>Läuft seit</span><b>${esc(fmtDateTime(R.since, tz))}</b></div>
        <div class="wv-row"><button class="tb" id="wvTest">Test aufs Handy</button><button class="tb" id="wvUnpair">Entkoppeln</button><span class="muted" id="wvMsg"></span></div></div>
      <div class="wv-card"><h3>Aktive Alarme <small>${act.length}</small></h3>${rows ? `<div class="wv-al head"><b>Coin</b><span>Alarm</span><span>Notiz</span><span class="wv-d">Kurs</span><span class="wv-d">Abstand</span></div>` + rows : '<p class="muted">Noch keine. Am PC einen Alarm setzen – er erscheint hier nach spätestens einer Minute.</p>'}
        <p class="muted">Nur Coins (Kurse der USDT-Perpetuals von Bybit). Alarme für NQ und Level-Alarme prüft weiter der PC.</p></div>
      <div class="wv-card"><h3>Protokoll</h3>${(S.log || []).length ? S.log.slice(0, 40).map(l => `<div class="wv-log ${l.k || ''}"><span class="muted">${esc(fmtDateTime(l.t, tz))}</span><span>${esc(l.x)}</span></div>`).join('') : '<p class="muted">leer</p>'}</div>`;
    $('#wvTest').onclick = async () => {
      if (!pushReady(S.push)) { $('#wvMsg').textContent = 'Kein Handy eingerichtet'; return; }
      const r = await sendPush(S.push, '✅ TQI Alarm-Wächter: Test vom VPS', { urgent: true });
      R.pushErr = r.failed ? r.errors.join(' · ') : null;
      log(r.failed ? 'Test nicht gesendet: ' + r.errors.join(' · ') : 'Test aufs Handy geschickt' + (r.checked ? ' (von ntfy angenommen)' : ''), r.failed ? 'err' : '');
      render();
    };
    $('#wvUnpair').onclick = () => { if (!confirm('Entkoppeln? Der Wächter prüft dann keine Alarme mehr.')) return; S = { topic: '', push: {}, items: [], fired: {}, lastT: 0, ids: [], listT: 0, log: S.log, px: {} }; save(); connect(); render(); };
    const st = $('#wvStat');
    st.className = 'status ' + (act.length ? (R.sockSt === 'live' && !stale && !nMiss ? 'ok' : 'warn') : 'off');
    st.querySelector('span').textContent = act.length ? `${act.length - nMiss} ${act.length - nMiss === 1 ? 'Alarm' : 'Alarme'} überwacht` + (nMiss ? ` · ${nMiss} ohne Kurs` : '') : 'bereit';
    document.title = (act.length ? `● ${act.length} ` : '') + 'TQI Alarm-Wächter';
  }

  // ---------------------------------------------------------------- Kurse
  function connect() {
    const mk = MARKETS[MARKET];
    const bases = [...new Set(active().map(o => o.base))].sort();
    const key = bases.join(',');
    if (key === R.sockKey && (R.sock || !bases.length)) return;
    R.sock?.stop(); R.sock = null; R.sockKey = key;
    for (const b of [...R.prev.keys()]) if (!bases.includes(b)) R.prev.delete(b);
    if (!bases.length || !mk) { R.sockSt = 'off'; return; }
    // letzter bekannter Kurs von vor dem Neustart (höchstens 6 Stunden alt): ein Durchbruch in der Pause löst beim ersten Kurs aus
    for (const b of bases) { const s = S.px?.[b]; if (!R.prev.has(b) && s && Date.now() - s[1] < 6 * 3600e3) R.prev.set(b, s[0]); }
    R.sock = tickerStream({
      name: 'watcher-ticker', bases, onPrice: check, onStatus: (st) => { R.sockSt = st; },
      // Fenster im Hintergrund: Browser lassen wiederholte Zeitgeber nur noch einmal je Minute laufen, Nachrichten der
      // Börse kommen aber sofort – der Abgleich mit dem PC hängt deshalb zusätzlich an den Kursen
      onAny: () => { if (Date.now() - R.tickT > POLL_MS + 3000) tick(); },
    }).start();
  }
  function check(base, price) {
    R.lastTick = Date.now();
    const prev = R.prev.get(base);
    R.prev.set(base, price);
    if (prev == null || prev === price) return;
    for (const it of active()) {
      if (it.base !== base || R.pending.has(it.id)) continue;
      const up = prev < it.p && price >= it.p, dn = prev > it.p && price <= it.p;
      if ((it.cond === 'cross' && (up || dn)) || (it.cond === 'up' && up) || (it.cond === 'down' && dn)) fire(it, up, price);
    }
  }
  /** Alarm ausgelöst: kurz warten, ob der PC ihn schon gemeldet hat – sonst aufs Handy schicken und dem PC melden. */
  function fire(it, up, price) {
    const t = Date.now();
    R.pending.set(it.id, t);
    setTimeout(async () => {
      try { await sync(); } catch { /* ohne Abgleich trotzdem melden */ }
      R.pending.delete(it.id);
      if (S.fired[it.id]) { render(); return; }   // der PC war schneller
      S.fired[it.id] = t;
      const txt = `${it.base} ${up ? '↑' : '↓'} ${fmtPrice(it.p)}${it.note ? ' · ' + it.note : ''} (Kurs ${fmtPrice(price)})`;
      let note = '';
      if (pushReady(S.push)) {
        const r = await sendPush(S.push, '🔔 Alarm: ' + txt, { urgent: true });
        R.pushErr = r.failed ? r.errors.join(' · ') : null;
        note = r.failed ? ' – Handy-Nachricht ging NICHT raus: ' + r.errors.join(' · ') : ' – aufs Handy geschickt';
      } else note = ' – kein Handy eingerichtet';
      log('Alarm: ' + txt + note, 'fire');
      publish(S.topic, { k: 'fired', by: 'vps', id: it.id, base: it.base, p: it.p, px: price, up: up ? 1 : 0, t }).catch((e) => { R.syncErr = String(e.message || e); });
      save(); connect(); render();
    }, GRACE_MS);
  }

  // ---------------------------------------------------------------- Abgleich mit dem PC
  async function sync() {
    if (!paired() || R.pollBusy) return;
    R.pollBusy = true;
    try {
      if (!Array.isArray(S.ids)) S.ids = [];
      const msgs = unseen(await poll(S.topic, S.lastT || 0), S.ids);
      let changed = false;
      for (const m of msgs) {
        S.lastT = Math.max(S.lastT || 0, Math.floor(m.time / 1000));
        const d = m.d;
        if (d.k === 'list' && Array.isArray(d.a)) {
          // Liste kann aus mehreren Teilen bestehen: erst übernehmen, wenn alle da sind
          const k = String(d.seq), got = R.parts.get(k) || { n: +d.n || 1, p: new Map(), t: +d.t || m.time };
          got.p.set(+d.i || 0, d.a); R.parts.set(k, got);
          if (got.p.size >= got.n && got.t >= (S.listT || 0)) {
            const items = [];
            for (let i = 0; i < got.n; i++) for (const r of got.p.get(i) || []) {
              if (!Array.isArray(r) || !(+r[2] > 0) || !/^[A-Z0-9]{1,16}$/.test(String(r[1]))) continue;
              items.push({ id: String(r[0]).slice(0, 24), base: String(r[1]), p: +r[2], cond: condOf(r[3]), note: String(r[4] || '').slice(0, 40), rearm: +r[5] || 0 });
            }
            // wieder scharf geschaltete Alarme: hier auch wieder scharf
            for (const o of items) if (S.fired[o.id] && o.rearm > S.fired[o.id]) delete S.fired[o.id];
            S.items = items.slice(0, 300); S.listT = got.t; changed = true;
            for (const key of [...R.parts.keys()]) if (+key <= +k) R.parts.delete(key);
          }
        } else if (d.k === 'fired' && d.by === 'pc' && d.id) {
          if (!S.fired[d.id]) { S.fired[d.id] = +d.t || m.time; changed = true; }
        } else if (d.k === 'ping') {
          if (Date.now() - R.pongT > 20000 && Date.now() - (+d.t || m.time) < 120000) { R.pongT = Date.now(); publish(S.topic, { k: 'pong', t: Date.now(), n: active().length, since: R.since }).catch(() => {}); }
        }
      }
      // alte Einträge aufräumen (14 Tage), Stand regelmäßig wiederholen (ntfy hebt Nachrichten 12 Stunden auf)
      for (const [id, t] of Object.entries(S.fired)) if (Date.now() - t > 14 * 864e5) delete S.fired[id];
      R.syncT = Date.now(); R.syncErr = null;
      if (Date.now() - R.stateT > STATE_MS) { R.stateT = Date.now(); publish(S.topic, { k: 'state', t: Date.now(), n: active().length, since: R.since, fired: Object.entries(S.fired).slice(-60) }).catch(() => {}); }
      if (changed || msgs.length) { save(); connect(); }
    } catch (e) { R.syncErr = String(e.message || e); }
    finally { R.pollBusy = false; }
  }
  async function tick(now = false) {
    if (R.locked === false) return;
    R.tickT = Date.now();
    if (paired()) {
      await sync();
      connect();
      // hängende Verbindung: neu verbinden, wenn eine Minute lang kein Kurs kam
      if (R.sock && active().length && Date.now() - Math.max(R.sock.lastMsg || 0, R.lastTick) > 60000) R.sock._reconnectNow();
      // letzte Kurse merken (für einen Neustart des Browsers)
      S.px = Object.fromEntries([...R.prev].map(([b, p]) => [b, [p, Date.now()]])); save();
    }
    render();
    void now;
  }

  // nur ein Wächter je Browser; die Sperre hält den Tab außerdem wach (Browser frieren Tabs mit Sperre nicht ein)
  const start = () => { connect(); tick(true); setInterval(() => tick(), POLL_MS); setInterval(render, 5000); };
  if (navigator.locks?.request) {
    navigator.locks.request('tqi-alarm-watcher', { ifAvailable: true }, (lock) => {
      if (!lock) { R.locked = false; render(); return undefined; }
      R.locked = true; start();
      return new Promise(() => {});
    }).catch(() => { R.locked = true; start(); });
  } else { R.locked = true; start(); }
  render();
  return { get state() { return S; }, run: R, tick, check, sync, render };
}
