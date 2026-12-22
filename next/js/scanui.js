// Scanner-Leiste rechts (ab 1.9.7): Level-Scanner und Mover-Scanner.
import { ICON, coinBadge } from './icons.js';
import { MARKETS, ATAS_INFO } from './exchanges.js';
import { stars } from './stars.js';
import { SCAN_MARKET, LV_PERIODS } from './scanner.js';
import { fmtPrice, fmtCompact, fmtTime, escapeHtml as esc, nf } from './util.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const pct = (x, dec) => (x >= 0 ? '+' : '−') + nf(dec ?? (Math.abs(x) < 10 ? 2 : 1)).format(Math.abs(x)) + ' %';

/** Coins der Watchlist mit ihrem Markt (wie die Zeilen der Watchlist: Stern = Bybit Perp, sonst Börse des Charts). */
export function scanCoins(ui) {
  const st = ui.app.state;
  const list = [...new Set([...ui.wlMain(), ...stars.list(), ...st.watchlist])].filter(b => !(ATAS_INFO && b === ATAS_INFO.symbol));
  return list.map(b => ({ base: b, market: stars.has(b) ? ui.starMarket(b) : ui.wlMarket(b) })).filter(x => MARKETS[x.market] && !MARKETS[x.market].local);
}
const lastOf = (ui, b) => (b === ui.app.state.base ? ui.app.bars[ui.app.bars.length - 1]?.c : null) ?? ui.wl.get(b)?.last;

/** Scanner zeichnen. soft = nur neu zeichnen, wenn sich die Anzeige ändert (Kurse alle paar Sekunden). */
export function renderScan(ui, soft = false) {
  const a = ui.app, sc = a.scan, cfg = sc.cfg, head = $('#rhead'), body = $('#rbody');
  if (!head || !body) return;
  const tab = cfg.tab === 'mover' ? 'mover' : 'level';
  let html = '', sig = '';
  if (tab === 'level') {
    const coins = scanCoins(ui);
    sc.want(coins);
    const rows = [], hits = [];
    let missing = 0, failed = 0;
    for (const c of coins) {
      const e = sc.entry(c.market, c.base), px = lastOf(ui, c.base);
      if (!e) { missing++; continue; }
      if (e.err) { failed++; continue; }
      const all = px > 0 ? sc.near(c.market, c.base, px, cfg) : null;
      if (!all || !all.length) { if (!(px > 0)) missing++; continue; }
      rows.push({ ...c, px, lv: all[0] });
      for (const x of all) if (Math.abs(x.d) <= cfg.near) hits.push({ ...c, px, lv: x });
    }
    hits.sort((x, y) => Math.abs(x.lv.d) - Math.abs(y.lv.d));
    rows.sort((x, y) => Math.abs(x.lv.d) - Math.abs(y.lv.d));
    const row = (r, hit) => `<div class="sc-row ${hit ? 'hit' : ''} ${r.base === a.state.base ? 'on' : ''}" data-base="${esc(r.base)}" data-m="${r.market}" data-p="${r.lv.p}" data-n="${esc(r.lv.n)}" title="${esc(r.base)} ${esc(fmtPrice(r.px))} · ${esc(r.lv.n)} bei ${esc(fmtPrice(r.lv.p))}${r.lv.touched ? ' (heute schon berührt)' : ''} – klicken: Chart öffnen">
        <span class="sc-sym">${coinBadge(r.base, 16)}<b>${esc(r.base)}</b></span><span class="sc-lv ${r.lv.g === 'npoc' ? 'poc' : ''}">${esc(r.lv.n)}${r.lv.touched ? ' ·' : ''}</span><span class="sc-p">${esc(fmtPrice(r.lv.p))}</span><span class="sc-d ${r.lv.d >= 0 ? 'up' : 'dn'}">${pct(r.lv.d)}</span><button class="tb icon" data-al title="Alarm an diesem Level setzen">${ICON.alert}</button></div>`;
    const busy = sc.busyCount;
    const stamp = coins.map(c => sc.entry(c.market, c.base)?.t || 0).filter(Boolean).sort((x, y) => x - y)[0];
    html = `<div class="sc-top"><div class="sc-chips">${[...LV_PERIODS.map(([k, , tag]) => [k, 'p' + tag, `Previous ${{ W: 'Week', M: 'Month', Q: 'Quarter', Y: 'Year' }[tag]}: VAH, VWAP, VAL`]), ['npoc', 'nPOC', 'Naked POCs (unberührte Tages-POCs)']].map(([k, l, t]) => `<button class="chip ${cfg[k] ? 'on' : ''}" data-chip="${k}" title="${t}">${l}</button>`).join('')}</div>
        <label class="mini" title="Ein Coin steht „am Level“, wenn der Kurs höchstens so weit entfernt ist">Nähe <select id="scNear">${[0.1, 0.2, 0.3, 0.5, 1, 2].map(v => `<option value="${v}" ${+cfg.near === v ? 'selected' : ''}>${nf(1).format(v)} %</option>`).join('')}</select></label></div>
      <div class="wl-sec sc-sec"><span>Am Level</span><small>${hits.length}</small></div>
      ${hits.length ? hits.map(r => row(r, true)).join('') : `<div class="muted pad sm">Gerade steht kein Coin näher als ${nf(1).format(cfg.near)} % an einem Level.</div>`}
      <div class="wl-sec sc-sec"><span>Nächstes Level je Coin</span><small>${rows.length}</small></div>
      ${rows.map(r => row(r, false)).join('') || (busy || missing ? '<div class="muted pad sm">lade Level …</div>' : '<div class="muted pad sm">Keine Level – oben pW, pM, pQ, pY oder nPOC einschalten.</div>')}
      <div class="ap-foot muted">${busy ? `<b>Lade ${busy} ${busy === 1 ? 'Coin' : 'Coins'} …</b> ` : ''}Gerechnet wie im Chart: „Previous VWAPs“ (VAH / VWAP / VAL = VWAP ± 1σ) und die Naked POCs aus „Naked Levels“, mit deinen Einstellungen und deiner Session. Coins: deine Watchlist. Abstand: plus = Level liegt über dem Kurs.${failed ? ` ${failed} ${failed === 1 ? 'Coin' : 'Coins'} ohne Daten auf dieser Börse.` : ''}${stamp ? ` Stand ${esc(fmtTime(stamp, a.tz))}.` : ''}</div>`;
    sig = JSON.stringify([tab, a.state.base, cfg, busy, failed, hits.map(r => [r.base, r.lv.n, Math.round(r.lv.d * 100)]), rows.map(r => [r.base, r.lv.n, Math.round(r.lv.d * 100)])]);
  } else {
    sc.loadMovers();
    const L = sc.moverLists(cfg);
    const mrow = (x, val, cls, extra = '') => `<div class="sc-row mv ${x.base === a.state.base ? 'on' : ''}" data-base="${esc(x.base)}" data-m="${SCAN_MARKET}" title="${esc(x.sym)} · Umsatz 24 h ${esc(fmtCompact(x.to, 1))} $${x.type ? ' · ' + esc(x.type === 'stock' ? 'Aktie' : x.type === 'innovation' ? 'Innovation Zone' : x.type) : ''} – klicken: Chart öffnen">
        <span class="sc-sym">${coinBadge(x.base, 16)}<b>${esc(x.base)}</b></span><span class="sc-x muted">${extra}</span><span class="sc-p">${esc(fmtPrice(x.last))}</span><span class="sc-d ${cls}">${val}</span></div>`;
    const sec = (title, hint, rows) => `<div class="wl-sec sc-sec" title="${hint}"><span>${title}</span></div>${rows || '<div class="muted pad sm">–</div>'}`;
    const two = (up, dn, f, extra) => up.map(x => mrow(x, pct(f(x), 1), 'up', extra(x))).join('') + dn.map(x => mrow(x, pct(f(x), 1), 'dn', extra(x))).join('');
    const vol = (x) => fmtCompact(x.to, 0) + ' $';
    html = `<div class="sc-top"><div class="sc-chips">${[['crypto', 'Krypto', 'Coins (auch Innovation Zone)'], ['stock', 'Aktien', 'Aktien- und ETF-Perpetuals (NVDA, QQQ, SOXL …)'], ['other', 'Rohstoffe', 'Rohstoffe und Forex (Gold, Öl …)']].map(([k, l, t]) => `<button class="chip ${cfg[k] ? 'on' : ''}" data-chip="${k}" title="${t}">${l}</button>`).join('')}</div>
        <label class="mini" title="Nur Symbole mit mindestens so viel Umsatz in 24 Stunden">ab <select id="scMin">${[1, 5, 10, 25, 50, 100].map(v => `<option value="${v}" ${+cfg.minVol === v ? 'selected' : ''}>${v} Mio. $</option>`).join('')}</select></label></div>
      ${sc.mvErr && !sc.movers.length ? `<div class="ap-warn">Bybit antwortet nicht (${esc(sc.mvErr)}).</div>` : ''}
      ${!sc.movers.length && !sc.mvErr ? '<div class="muted pad sm">lade alle Bybit-Perps …</div>' : `
      ${sec('Stärkste Bewegung · 24 Stunden', 'Größte Gewinner und Verlierer der letzten 24 Stunden', two(L.up, L.dn, x => x.chg, vol))}
      ${sec('Letzte Stunde', 'Größte Bewegung gegenüber dem Kurs vor einer Stunde', two(L.up1, L.dn1, x => x.chg1h, x => pct(x.chg, 0) + ' 24 h'))}
      ${sec('Volumen-Spikes', 'Umsatz der letzten 24 Stunden gegen den üblichen Tagesumsatz (Median der letzten 14 Tage)', L.spikes.length ? L.spikes.map(x => mrow(x, nf(1).format(x.vr) + ' ×', x.chg >= 0 ? 'up' : 'dn', pct(x.chg, 1))).join('') : `<div class="muted pad sm">${L.volBusy || !L.volReady ? 'rechne üblichen Umsatz …' : 'Kein Symbol über dem 1,5-fachen seines üblichen Umsatzes.'}</div>`)}
      ${sec('Funding-Extreme', 'Höchste und niedrigste Funding-Rate (je Abrechnung; dahinter der Abstand der Abrechnungen). Hoch = Longs zahlen, negativ = Shorts zahlen.', L.fHi.map(x => mrow(x, (x.fund >= 0 ? '+' : '−') + nf(3).format(Math.abs(x.fund)) + ' %', 'up', x.fundH ? 'alle ' + x.fundH + ' h' : '')).join('') + L.fLo.map(x => mrow(x, (x.fund >= 0 ? '+' : '−') + nf(3).format(Math.abs(x.fund)) + ' %', 'dn', x.fundH ? 'alle ' + x.fundH + ' h' : '')).join(''))}`}
      <div class="ap-foot muted">Alle USDT-Perpetuals von Bybit${L.n ? ` (${L.n} nach Filter)` : ''}, neu alle 30 Sekunden.${sc.mvT ? ` Stand ${esc(fmtTime(sc.mvT, a.tz, true))}.` : ''}</div>`;
    const k = (l, f) => l.map(x => [x.base, Math.round(f(x) * 10)]);
    sig = JSON.stringify([tab, a.state.base, cfg, sc.mvErr, sc.movers.length, L.volBusy, k(L.up, x => x.chg), k(L.dn, x => x.chg), k(L.up1, x => x.chg1h), k(L.dn1, x => x.chg1h), k(L.spikes, x => x.vr), k(L.fHi, x => x.fund * 100), k(L.fLo, x => x.fund * 100)]);
  }
  if (soft && sig === ui._scSig && $('.sc-top', body)) return;
  ui._scSig = sig;
  head.innerHTML = `<b>Scanner</b><span class="fv-seg sc-seg"><button data-tab="level" class="${tab === 'level' ? 'on' : ''}" title="Welche Coins stehen an einem Level?">Level</button><button data-tab="mover" class="${tab === 'mover' ? 'on' : ''}" title="Stärkste Bewegung, Volumen-Spikes, Funding – alle Bybit-Perps">Mover</button></span><div class="grow"></div><button class="tb icon" id="scReload" title="Neu laden">${ICON.reset}</button>`;
  const top = body.scrollTop;
  body.innerHTML = html;
  body.scrollTop = top;
  $$('[data-tab]', head).forEach(b => b.onclick = () => { sc.setCfg({ tab: b.dataset.tab }); renderScan(ui); });
  $('#scReload', head).onclick = () => {
    if (tab === 'level') { for (const c of scanCoins(ui)) { const e = sc.entry(c.market, c.base); if (e) e.t = 0, e.env = ''; } }
    else sc.loadMovers(true);
    renderScan(ui);
  };
  $$('[data-chip]', body).forEach(b => b.onclick = () => { sc.setCfg({ [b.dataset.chip]: !cfg[b.dataset.chip] }); renderScan(ui); });
  $('#scNear', body)?.addEventListener('change', (e) => { sc.setCfg({ near: +e.target.value }); renderScan(ui); });
  $('#scMin', body)?.addEventListener('change', (e) => { sc.setCfg({ minVol: +e.target.value }); renderScan(ui); });
  $$('.sc-row', body).forEach(r => r.onclick = (e) => {
    if (e.target.closest('[data-al]')) { ui.addAlertFor(r.dataset.base, +r.dataset.p, r.dataset.n); return; }
    if (r.dataset.base !== a.state.base || r.dataset.m !== a.state.market) a.setSymbol(r.dataset.base, r.dataset.m);
  });
}
