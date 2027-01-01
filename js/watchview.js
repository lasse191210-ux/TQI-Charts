// Alarm-Wächter (ab 1.9.7): schlanke Seite ohne Chart (?view=watch), die z. B. im Browser des VPS offen bleibt.
// Sie bekommt die Preis-Alarme aller verbundenen Geräte (PC, Handy – über ein eigenes ntfy-Thema, je Gerät eine Liste),
// prüft die Kurse rund um die Uhr und schickt die Handy-Nachricht – auch wenn PC und Handy aus sind.
// Kurse (ab 1.9.20): Binance Perp (Trade-Strom); hängt der Stern eines Coins an einer anderen Börse, von dort (das Gerät
// schickt die Börse mit); Coins, die es bei Binance nicht gibt, wie bis 1.9.19 über Bybit Perp. Siehe tickerstream.js.
// Der Kopplungs-Code (enthält das ntfy-Thema bzw. den Webhook fürs Handy) wird hier eingefügt und bleibt nur in diesem Browser.
// Dauerhafte Alarme (ab 1.9.16, siehe alarmrepeat.js): nach dem Auslösen ruhen sie nur für ihre Pause und werden hier von
// allein wieder geprüft – auch wenn kein Gerät an ist, das sie wieder scharf stellen könnte.
import { MARKETS, MAIN_MARKET, FALLBACK_MARKET, onPerpList, loadBinancePerps } from './exchanges.js';
import { tickerStream, alarmMarket } from './tickerstream.js';
import { WV_KEY, parseCode, publish, poll, unseen, listMessages, takeList } from './remoteproto.js';
import { lineAt, crossMoving } from './linealarm.js';
import { restUntil, armStamp, repTol } from './alarmrepeat.js';
import { sendPush, pushNames, pushReady } from './push.js';
import { APP } from './config.js';
import { fmtPrice, fmtDateTime, fmtTime, escapeHtml as esc, nf, localTz } from './util.js';

const POLL_MS = 15000, GRACE_MS = 5000, STATE_MS = 6 * 3600e3, NO_PX_MS = 20000, PUSH_MAX_AGE = 10 * 60000;
const read = () => { try { return JSON.parse(localStorage.getItem(WV_KEY) || 'null') || {}; } catch { return {}; } };

export function hostWatch(root) {
  const tz = localTz();
  let S = { topic: '', push: {}, lists: null, items: [], fired: {}, lastT: 0, ids: [], log: [], px: {}, ...read() };
  // Stand aus Version 1.9.7/1.9.8 (eine Liste): als Liste des PCs übernehmen
  if (!S.lists || typeof S.lists !== 'object') S.lists = (S.items || []).length ? { pc: { t: S.listT || 0, name: 'PC', items: S.items } } : {};
  const save = () => { try { localStorage.setItem(WV_KEY, JSON.stringify(S)); } catch { /* Speicher voll */ } };
  /** Alle Alarme aller Geräte zusammen (jeder nur einmal), mit dem Namen des Geräts. */
  const union = () => {
    const out = [], have = new Set();
    for (const f of Object.values(S.lists).sort((a, b) => (a.t || 0) - (b.t || 0))) for (const o of f.items || []) { if (have.has(o.id)) continue; have.add(o.id); out.push({ ...o, dev: f.name || 'Gerät' }); }
    return out.slice(0, 300);
  };
  S.items = union();
  const R = {
    since: Date.now(), sock: null, sockKey: '', sockSt: 'off', lastTick: 0, lastAny: 0, prev: new Map(), src: new Map(), parts: new Map(),
    syncT: 0, syncErr: null, pushErr: null, pongT: 0, stateT: 0, pending: new Map(), locked: null, pollBusy: false, tickT: 0, noPx: new Set(),
    mem: new Map(),   // Alarme an Linien: Seite und letzter Stand je Alarm
  };
  document.title = 'TQI Alarm-Wächter';
  document.body.classList.add('flow-host');
  document.documentElement.dataset.theme = 'light';
  root.innerHTML = `<div class="wv">
    <header class="wv-head"><b>TQI Charts · Alarm-Wächter</b><span class="status off" id="wvStat"><i></i><span></span></span><div class="grow"></div><span class="muted">Version ${esc(APP.version)}</span></header>
    <main class="wv-main" id="wvMain"></main></div>`;
  const $ = (s) => root.querySelector(s);
  const paired = () => !!S.topic;
  /** Wann hat dieser Alarm zuletzt ausgelöst (hier gemerkt oder vom Gerät in seiner Liste genannt)? 0 = nie. */
  const lastFire = (o) => Math.max(+S.fired[o.id] || 0, +o.fired || 0);
  /** Scharfe Alarme: nie ausgelöst, wieder scharf gestellt – oder dauerhaft und die Pause ist um. */
  const active = (now = Date.now()) => (S.items || []).filter(o => restUntil(o, lastFire(o)) <= now);
  /** Alarme, für die Kurse gebraucht werden: die scharfen und die dauerhaften, die gerade nur ruhen. */
  const watched = () => (S.items || []).filter(o => restUntil(o, lastFire(o)) < Infinity);
  const log = (text, kind = '') => { S.log = [{ t: Date.now(), x: String(text).slice(0, 200), k: kind }, ...(S.log || [])].slice(0, 100); save(); };

  // ---------------------------------------------------------------- Anzeige
  function render() {
    const main = $('#wvMain');
    if (!main) return;
    if (R.locked === false) { main.innerHTML = `<div class="wv-card"><h3>Der Wächter läuft schon in einem anderen Tab</h3><p class="muted">Dieses Fenster kannst du schließen.</p></div>`; return; }
    if (!paired()) {
      if ($('#wvCode')) return;   // Eingabe nicht überschreiben
      main.innerHTML = `<div class="wv-card"><h3>Mit deinem PC koppeln</h3>
        <ol><li>Am PC in TQI Charts rechts auf die Glocke → unten <b>„Geräte verbinden“</b> → bei „Wächter auf dem VPS“ auf <b>„Code kopieren“</b>.</li>
          <li>Hier einfügen und auf „Koppeln“ drücken.</li><li>Dieses Fenster offen lassen (minimieren geht).</li></ol>
        <textarea id="wvCode" rows="3" spellcheck="false" autocomplete="off" placeholder="TQIW1.…"></textarea>
        <div class="wv-row"><button class="tb primary" id="wvPair">Koppeln</button><span class="muted" id="wvPairMsg"></span></div>
        <p class="muted">Der Code enthält dein ntfy-Thema bzw. deinen Discord-Webhook fürs Handy. Er bleibt nur in diesem Browser und geht nur an ntfy bzw. Discord.</p></div>`;
      $('#wvPair').onclick = () => {
        try {
          const c = parseCode($('#wvCode').value);
          S = { ...S, topic: c.topic, push: c.push, lists: {}, items: [], fired: {}, lastT: 0, ids: [], listT: 0, px: {} };
          log('Gekoppelt' + (pushReady(c.push) ? ' · Handy: ' + pushNames(c.push) : ' · ohne Handy-Nachricht'));
          save(); render(); tick(true);
        } catch (e) { $('#wvPairMsg').textContent = e.message; }
      };
      return;
    }
    const act = watched(), now = Date.now();
    // „steht“: eine Minute lang kam gar nichts mehr – weder ein Kurs noch das Lebenszeichen der Börse. (Kommen alle Kurse
    // von Börsen ohne Lebenszeichen – Sterne an Coinbase, OKX … –, darf ein ruhiger Coin länger still sein.)
    const lastIn = Math.max(R.lastTick, R.lastAny);
    const stale = act.length && lastIn && now - lastIn > (R.sock?.beat === false ? 5 * 60000 : 60000);
    // Coins, für die keine Börse einen Kurs liefert (unbekannt, umbenannt oder ausgelistet): diese Alarme prüft niemand
    // (einmal je Coin ins Protokoll; gemerkt, solange es den Alarm gibt und kein Kurs kommt – auch über ein Neu-Verbinden)
    const actB = new Set(act.map(o => o.base));
    for (const b of R.sock?.missing ? R.sock.missing(NO_PX_MS) : []) if (actB.has(b) && !R.noPx.has(b)) { R.noPx.add(b); log(`${b}: ${MARKETS[R.src.get(b)]?.label || 'die Börse'} liefert keinen Kurs (Coin dort unbekannt, umbenannt oder ausgelistet) – dieser Alarm wird hier nicht geprüft`, 'err'); }
    for (const b of [...R.noPx]) if (!actB.has(b) || R.sock?.seen?.(b)) R.noPx.delete(b);
    const miss = R.noPx;
    const nMiss = act.filter(o => miss.has(o.base)).length;
    const devs = Object.values(S.lists).filter(f => (f.items || []).length).map(f => `${f.name || 'Gerät'} (${f.items.length})`).sort();
    const many = Object.keys(S.lists).length > 1;
    // Alarm an einer Linie: schräge Linien mit dem Stand von jetzt, sonst der zuletzt gemeldete Stand
    const lvl = (o) => { const v = o.ln ? lineAt(o.ln, now) : o.p; return Number.isFinite(v) ? v : o.p; };
    const rows = act.slice().sort((a, b) => a.base.localeCompare(b.base) || lvl(b) - lvl(a)).map(o => {
      const px = R.prev.get(o.base), d = px > 0 ? (lvl(o) / px - 1) * 100 : null;
      return `<div class="wv-al"><b>${esc(o.base)}</b><span class="${o.cond}">${o.cond === 'up' ? '↑' : o.cond === 'down' ? '↓' : '↕'} ${esc(fmtPrice(lvl(o)))}</span><span class="muted">${many ? `<i class="wv-dev">${esc(o.dev || '')}</i> ` : ''}${o.dyn ? '<i class="wv-dev" title="Der Alarm hängt an einer Linie und wandert mit ihr mit">Linie</i> ' : ''}${+o.rep > 0 ? '<i class="wv-dev" title="Dauerhafter Alarm: klingelt bei jeder neuen Berührung, frühestens wieder nach seiner Pause">dauerhaft</i> ' : ''}${esc(o.note || '')}</span><span class="wv-d">${px > 0 ? esc(fmtPrice(px)) : miss.has(o.base) ? '' : '…'}</span><span class="wv-d ${miss.has(o.base) ? 'warn' : ''}">${miss.has(o.base) ? 'kein Kurs' : restUntil(o, lastFire(o)) > now ? 'ruht bis ' + esc(fmtTime(restUntil(o, lastFire(o)), tz, true)) : d != null ? (d >= 0 ? '+' : '−') + nf(Math.abs(d) < 10 ? 2 : 1).format(Math.abs(d)) + ' %' : ''}</span></div>`;
    }).join('');
    main.innerHTML = `<div class="wv-card">
        <div class="wv-kv"><span>Kurse</span><b class="${R.sockSt === 'live' && !stale && !nMiss ? 'ok' : act.length ? 'warn' : ''}">${!act.length ? 'keine Alarme – nichts zu prüfen' : R.sockSt === 'live' && !stale ? 'live (' + esc(srcText()) + ')' + (R.lastTick ? ' · letzter Kurs ' + esc(fmtTime(R.lastTick, tz, true)) : '') + (nMiss ? ` · ${nMiss} ${nMiss === 1 ? 'Alarm' : 'Alarme'} ohne Kurs` : '') : 'verbinde …'}</b></div>
        <div class="wv-kv"><span>Abgleich mit den Geräten</span><b class="${R.syncErr ? 'warn' : 'ok'}">${R.syncErr ? esc(R.syncErr) : R.syncT ? 'zuletzt ' + esc(fmtTime(R.syncT, tz, true)) : 'läuft …'}</b></div>
        <div class="wv-kv"><span>Geräte</span><b>${devs.length ? esc(devs.join(' · ')) : 'noch keine Alarme bekommen'}</b></div>
        <div class="wv-kv"><span>Handy</span><b class="${pushReady(S.push) && !R.pushErr ? 'ok' : 'warn'}">${R.pushErr ? 'letzte Nachricht ging nicht raus: ' + esc(R.pushErr) : pushReady(S.push) ? esc(pushNames(S.push)) : 'nicht eingerichtet – am PC „Handy einrichten“ und neu koppeln'}</b></div>
        <div class="wv-kv"><span>Läuft seit</span><b>${esc(fmtDateTime(R.since, tz))}</b></div>
        <div class="wv-row"><button class="tb" id="wvTest">Test aufs Handy</button><button class="tb" id="wvUnpair">Entkoppeln</button><span class="muted" id="wvMsg"></span></div></div>
      <div class="wv-card"><h3>Aktive Alarme <small>${act.length}</small></h3>${rows ? `<div class="wv-al head"><b>Coin</b><span>Alarm</span><span>${many ? 'Gerät · Notiz' : 'Notiz'}</span><span class="wv-d">Kurs</span><span class="wv-d">Abstand</span></div>` + rows : '<p class="muted">Noch keine. Am PC oder Handy einen Alarm setzen – er erscheint hier nach spätestens einer Minute.</p>'}
        <p class="muted">Nur Coins. Kurse von Binance Perp – hängt der Stern eines Coins an einer anderen Börse, von dort; Coins, die es bei Binance nicht gibt, über Bybit Perp. Alarme für NQ und Level-Alarme prüft weiter der PC.</p></div>
      <div class="wv-card"><h3>Protokoll</h3>${(S.log || []).length ? S.log.slice(0, 40).map(l => `<div class="wv-log ${l.k || ''}"><span class="muted">${esc(fmtDateTime(l.t, tz))}</span><span>${esc(l.x)}</span></div>`).join('') : '<p class="muted">leer</p>'}</div>`;
    $('#wvTest').onclick = async () => {
      if (!pushReady(S.push)) { $('#wvMsg').textContent = 'Kein Handy eingerichtet'; return; }
      const r = await sendPush(S.push, '✅ TQI Alarm-Wächter: Test vom VPS', { urgent: true });
      R.pushErr = r.failed ? r.errors.join(' · ') : null;
      log(r.failed ? 'Test nicht gesendet: ' + r.errors.join(' · ') : 'Test aufs Handy geschickt' + (r.checked ? ' (von ntfy angenommen)' : ''), r.failed ? 'err' : '');
      render();
    };
    $('#wvUnpair').onclick = () => { if (!confirm('Entkoppeln? Der Wächter prüft dann keine Alarme mehr.')) return; S = { topic: '', push: {}, lists: {}, items: [], fired: {}, lastT: 0, ids: [], listT: 0, log: S.log, px: {} }; save(); connect(); render(); };
    const st = $('#wvStat');
    st.className = 'status ' + (act.length ? (R.sockSt === 'live' && !stale && !nMiss ? 'ok' : 'warn') : 'off');
    st.querySelector('span').textContent = act.length ? `${act.length - nMiss} ${act.length - nMiss === 1 ? 'Alarm' : 'Alarme'} überwacht` + (nMiss ? ` · ${nMiss} ohne Kurs` : '') : 'bereit';
    document.title = (act.length ? `● ${act.length} ` : '') + 'TQI Alarm-Wächter';
  }

  // ---------------------------------------------------------------- Kurse
  /** Börse je Coin: die vom Gerät mitgeschickte (Stern dort), sonst Binance Perp – gibt es den Coin dort nicht, Bybit Perp. */
  function marketsOf(list) {
    const want = new Map();
    for (const o of list) if (o.m && !want.has(o.base)) want.set(o.base, o.m);
    return new Map([...new Set(list.map(o => o.base))].sort().map(b => [b, alarmMarket(b, want.get(b))]));
  }
  /** Für die Anzeige: von welchen Börsen die Kurse gerade kommen. */
  function srcText() {
    const ids = [...new Set(R.src.values())];
    const rank = (m) => (m === MAIN_MARKET ? 0 : m === FALLBACK_MARKET ? 2 : 1);
    return ids.sort((a, b) => rank(a) - rank(b)).map(m => MARKETS[m]?.label || m).join(' · ') || MARKETS[MAIN_MARKET].label;
  }
  function connect() {
    const mkOf = marketsOf(watched());
    const bases = [...mkOf.keys()];
    const key = bases.map(b => b + '@' + mkOf.get(b)).join(',');
    if (key === R.sockKey && (R.sock || !bases.length)) return;
    R.sock?.stop(); R.sock = null; R.sockKey = key;
    for (const b of [...R.prev.keys()]) if (!bases.includes(b)) R.prev.delete(b);
    // Kurs kommt jetzt von einer anderen Börse: den letzten Kurs der alten nicht mit dem ersten der neuen vergleichen
    // (die Kurse zweier Börsen liegen ein Stück auseinander – ein Alarm dazwischen würde sonst fälschlich auslösen)
    for (const b of bases) if (R.src.has(b) && R.src.get(b) !== mkOf.get(b)) { R.prev.delete(b); for (const o of S.items || []) if (o.base === b) R.mem.delete(o.id); }
    R.src = mkOf;
    if (!bases.length) { R.sockSt = 'off'; return; }
    // letzter bekannter Kurs von vor dem Neustart (höchstens 6 Stunden alt): ein Durchbruch in der Pause löst beim ersten Kurs
    // aus – nur wenn er von derselben Börse stammt (gemerkte Kurse von vor 1.9.20 sind von Bybit Perp)
    for (const b of bases) { const s = S.px?.[b]; if (!R.prev.has(b) && s && Date.now() - s[1] < 6 * 3600e3 && (s[2] || FALLBACK_MARKET) === mkOf.get(b)) R.prev.set(b, s[0]); }
    R.sock = tickerStream({
      name: 'watcher-ticker', bases, marketOf: (b) => mkOf.get(b), onPrice: check, onStatus: (st) => { R.sockSt = st; },
      // Fenster im Hintergrund: Browser lassen wiederholte Zeitgeber nur noch einmal je Minute laufen, Nachrichten der
      // Börse kommen aber sofort – der Abgleich mit dem PC hängt deshalb zusätzlich an den Kursen
      onAny: () => { R.lastAny = Date.now(); if (R.lastAny - R.tickT > POLL_MS + 3000) tick(); },
    }).start();
  }
  function check(base, price) {
    const now = R.lastTick = Date.now();
    const prev = R.prev.get(base);
    R.prev.set(base, price);
    if (prev == null || prev === price) return;
    for (const it of active(now)) {
      if (it.base !== base || R.pending.has(it.id)) continue;
      if (it.dyn || it.ln) {
        // Alarm an einer Linie (ab 1.9.11): schräge Linien hier nachrechnen, sonst der zuletzt gemeldete Stand; der Stand
        // bewegt sich – deshalb die Seite merken, statt nur den letzten Kurs zu vergleichen
        const p = it.ln ? lineAt(it.ln, now) : it.p;
        let m = R.mem.get(it.id);
        if (!m) R.mem.set(it.id, m = {});
        const r = crossMoving(m, price, p, it.cond, armStamp(it, lastFire(it)));
        if (r) fire({ ...it, p }, r.up, price);
        continue;
      }
      const up = prev < it.p && price >= it.p, dn = prev > it.p && price <= it.p;
      if ((it.cond === 'cross' && (up || dn)) || (it.cond === 'up' && up) || (it.cond === 'down' && dn)) fire(it, up, price);
    }
  }
  /** Alarm ausgelöst: kurz warten, ob der PC ihn schon gemeldet hat – sonst aufs Handy schicken und dem PC melden. */
  function fire(it, up, price) {
    const t = Date.now(), before = lastFire(it);
    R.pending.set(it.id, t);
    setTimeout(async () => {
      try { await sync(); } catch { /* ohne Abgleich trotzdem melden */ }
      R.pending.delete(it.id);
      // der PC war schneller (bei einem dauerhaften Alarm: es gibt eine neuere Meldung als die vom letzten Mal)
      if (lastFire((S.items || []).find(o => o.id === it.id) || it) > before) { render(); return; }
      S.fired[it.id] = t;
      const txt = `${it.base} ${up ? '↑' : '↓'} ${fmtPrice(it.p)}${it.note ? ' · ' + it.note : ''} (Kurs ${fmtPrice(price)})`;
      log('Alarm: ' + txt + await phone(txt), 'fire');
      publish(S.topic, { k: 'fired', by: 'vps', id: it.id, base: it.base, p: it.p, px: price, up: up ? 1 : 0, note: it.note || '', ps: 1, t }).catch((e) => { R.syncErr = String(e.message || e); });
      save(); connect(); render();
    }, GRACE_MS);
  }
  /** Handy-Nachricht schicken; Ergebnis als Text fürs Protokoll. */
  async function phone(txt) {
    if (!pushReady(S.push)) return ' – kein Handy eingerichtet';
    const r = await sendPush(S.push, '🔔 Alarm: ' + txt, { urgent: true });
    R.pushErr = r.failed ? r.errors.join(' · ') : null;
    return r.failed ? ' – Handy-Nachricht ging NICHT raus: ' + r.errors.join(' · ') : ' – aufs Handy geschickt';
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
        if (d.k === 'list' && !d.rl) {
          // je Gerät eine Liste (kann aus mehreren Teilen bestehen: erst übernehmen, wenn alle da sind)
          const got = takeList(R.parts, d, m.time);
          if (got && got.t >= (S.lists[got.dv]?.t || 0)) {
            // wieder scharf geschaltete Alarme: hier auch wieder scharf
            for (const o of got.items) if (S.fired[o.id] && o.rearm > S.fired[o.id]) delete S.fired[o.id];
            if (!S.lists[got.dv] && got.dv !== 'pc') log(`Gerät verbunden: ${got.name}`);
            S.lists[got.dv] = { t: got.t, name: got.name, items: got.items };
            changed = true;
          }
        } else if (d.k === 'drop' && d.dv) {
          if (S.lists[d.dv] && (+d.t || m.time) >= (S.lists[d.dv].t || 0)) { log(`Gerät entfernt: ${S.lists[d.dv].name || d.dv}`); delete S.lists[d.dv]; changed = true; }
        } else if (d.k === 'fired' && d.by === 'pc' && d.id) {
          const t = +d.t || m.time, prev = +S.fired[d.id] || 0, known = S.items.find(o => o.id === d.id);
          // neu: noch nicht gemeldet – oder ein dauerhafter Alarm, der nach seiner Pause noch einmal ausgelöst hat
          if (!prev || (known && +known.rep > 0 && t >= prev + known.rep * 60000 - repTol(known.rep * 60000))) {
            S.fired[d.id] = t; changed = true;
            // das Gerät konnte nicht aufs Handy schicken (nicht eingerichtet oder Fehler): dann von hier
            if (d.ps === 0 && Date.now() - t < PUSH_MAX_AGE) {
              const it = S.items.find(o => o.id === d.id);
              const base = it?.base || (/^[A-Z0-9]{1,16}$/.test(String(d.base || '')) ? String(d.base) : ''), p = it?.p || +d.p;
              if (base && p > 0) {
                const note = it?.note || String(d.note || '').slice(0, 40);
                const txt = `${base} ${d.up ? '↑' : '↓'} ${fmtPrice(p)}${note ? ' · ' + note : ''}${+d.px > 0 ? ` (Kurs ${fmtPrice(+d.px)})` : ''}`;
                phone(txt).then((res) => { log(`Alarm (gemeldet von ${String(d.dn || 'einem Gerät').slice(0, 20)}): ${txt}${res}`, 'fire'); render(); });
              }
            }
          }
        } else if (d.k === 'ping') {
          if (Date.now() - R.pongT > 20000 && Date.now() - (+d.t || m.time) < 120000) { R.pongT = Date.now(); R.wantPong = true; }
        }
      }
      // Geräte ohne Alarme nach 14 Tagen vergessen; höchstens 8 Geräte
      for (const [dv, f] of Object.entries(S.lists)) if (!(f.items || []).length && Date.now() - (f.t || 0) > 14 * 864e5) { delete S.lists[dv]; changed = true; }
      for (const dv of Object.keys(S.lists).sort((a, b) => (S.lists[b].t || 0) - (S.lists[a].t || 0)).slice(8)) { delete S.lists[dv]; changed = true; }
      if (changed) S.items = union();
      if (R.wantPong) { R.wantPong = false; publish(S.topic, { k: 'pong', t: Date.now(), n: watched().length, since: R.since, m: 1, ver: APP.version, dvs: Object.keys(S.lists).length }).catch(() => {}); }
      // alte Einträge aufräumen (14 Tage), Stand regelmäßig wiederholen (ntfy hebt Nachrichten 12 Stunden auf)
      for (const [id, t] of Object.entries(S.fired)) if (Date.now() - t > 14 * 864e5) delete S.fired[id];
      R.syncT = Date.now(); R.syncErr = null;
      if (Date.now() - R.stateT > STATE_MS) {
        R.stateT = Date.now();
        publish(S.topic, { k: 'state', t: Date.now(), n: watched().length, since: R.since, m: 1, ver: APP.version, dvs: Object.keys(S.lists).length, fired: Object.entries(S.fired).slice(-60) }).catch(() => {});
        // Listen der Geräte weiterreichen (ntfy hebt nur 12 Stunden auf): ein Gerät, das länger aus war, bekommt sie so trotzdem
        relay().catch(() => {});
      }
      if (changed || msgs.length) { save(); connect(); }
    } catch (e) { R.syncErr = String(e.message || e); }
    finally { R.pollBusy = false; }
  }
  /** Die Listen aller Geräte noch einmal ins Thema stellen (mit ihrer ursprünglichen Zeit), damit sie nicht verfallen. */
  async function relay() {
    let seq = Date.now();
    for (const [dv, f] of Object.entries(S.lists)) {
      if (!(f.items || []).length || dv === 'pc') continue;
      for (const msg of listMessages(f.items, seq++, f.t || Date.now(), { id: dv, name: f.name })) await publish(S.topic, { ...msg, rl: 1 });
    }
  }
  async function tick(now = false) {
    if (R.locked === false) return;
    R.tickT = Date.now();
    if (paired()) {
      await sync();
      connect();
      // hängende Verbindung: neu verbinden, wenn eine Minute lang gar nichts kam (bei Börsen ohne Lebenszeichen: 5 Minuten)
      if (R.sock && watched().length) R.sock.revive();
      // Symbol-Liste von Binance Perp frisch halten (fragt nur, wenn sie fehlt oder älter als 12 Stunden ist)
      loadBinancePerps();
      // letzte Kurse merken (für einen Neustart des Browsers), mit der Börse, von der sie stammen
      S.px = Object.fromEntries([...R.prev].map(([b, p]) => [b, [p, Date.now(), R.src.get(b) || '']])); save();
    }
    render();
    void now;
  }

  // nur ein Wächter je Browser; die Sperre hält den Tab außerdem wach (Browser frieren Tabs mit Sperre nicht ein)
  const start = () => {
    // Symbol-Liste von Binance Perp: sobald sie da ist (oder sich ändert), die Kurs-Verbindungen neu verteilen
    onPerpList(() => { connect(); render(); });
    loadBinancePerps();
    connect(); tick(true); setInterval(() => tick(), POLL_MS); setInterval(render, 5000);
  };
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
