// Scanner-Leiste rechts (ab 1.9.7): Level-Scanner und Mover-Scanner.
import { ICON, coinBadge } from './icons.js';
import { MARKETS, ATAS_INFO } from './exchanges.js';
import { stars } from './stars.js';
import { SCAN_MARKET, LV_PERIODS, FIND_WINS, FLOW_HOURS } from './scanner.js';
import { fmtPrice, fmtCompact, fmtTime, escapeHtml as esc, nf } from './util.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const pct = (x, dec) => (x >= 0 ? '+' : '−') + nf(dec ?? (Math.abs(x) < 10 ? 2 : 1)).format(Math.abs(x)) + ' %';

/** Coins der Watchlist mit ihrem Markt (wie die Zeilen der Watchlist: Binance Perp – oder die Börse, an der der Stern hängt). */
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
  const tab = cfg.tab === 'mover' ? 'mover' : cfg.tab === 'find' ? 'find' : 'level';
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
  } else if (tab === 'find') {
    // ---------------------------------------------------------------- Finden (ab 1.9.21): Coins am / weit weg vom Rolling VWAP,
    // „zieht an“ mit Volumen und wer die Bewegung treibt – nach „Coins finden“ und „Wer treibt die Bewegung?“ im Framework
    const extra = scanCoins(ui).map(c => c.base);
    sc.loadFind(extra);
    const L = sc.findLists(extra, cfg);
    const zf = (z) => (Number.isFinite(z) ? (z >= 0 ? '+' : '−') + nf(1).format(Math.abs(z)) + ' σ' : '–');
    const rv = (x) => (Number.isFinite(x.rvol) ? 'RVOL ' + nf(1).format(x.rvol) : '');
    const acc = (x) => (x.acc === 1 ? 'zieht an' : x.acc === -1 ? 'lässt nach' : '');
    // „zieht an“ / „lässt nach“ als kleiner Pfeil hinter dem Kürzel (der ausgeschriebene Text passte nicht in die schmale Spalte)
    const accMark = (x) => (x.acc === 1 ? '<i class="sc-acc up" title="zieht an: die letzte Stunde läuft klar stärker als der Schnitt der letzten 24 Stunden">↗</i>' : x.acc === -1 ? '<i class="sc-acc dn" title="lässt nach: die letzte Stunde läuft klar schwächer als der Schnitt der letzten 24 Stunden">↘</i>' : '');
    const tip = (x) => `${esc(x.sym)} · Abstand zum Rolling VWAP: 365 Tage ${zf(x.z365)}, 90 Tage ${zf(x.z90)}${Number.isFinite(x.rvol) ? ' · RVOL ' + nf(2).format(x.rvol) + ' (Umsatz 24 h gegen den üblichen Tagesumsatz)' : ''}${acc(x) ? ' · ' + acc(x) : ''}${x.drv && x.drv.text ? ' · ' + L.H + ' Std.: ' + esc(x.drv.text) : ''} – klicken: Chart öffnen`;
    const frow = (x, val, cls, mid, al) => `<div class="sc-row ${al ? '' : 'mv'} ${x.base === a.state.base ? 'on' : ''}" data-base="${esc(x.base)}" data-m="${SCAN_MARKET}"${al ? ` data-p="${al.p}" data-n="${esc(al.n)}"` : ''} title="${tip(x)}">
        <span class="sc-sym">${coinBadge(x.base, 16)}<b>${esc(x.base)}</b>${accMark(x)}</span><span class="sc-x muted">${mid}</span><span class="sc-p">${esc(fmtPrice(x.last))}</span><span class="sc-d ${cls}">${val}</span>${al ? `<button class="tb icon" data-al title="Alarm setzen, wenn ${esc(x.base)} diesen Rolling VWAP erreicht (${esc(fmtPrice(al.p))})">${ICON.alert}</button>` : ''}</div>`;
    const other = (x) => { const o = L.W === 365 ? 90 : 365; return `${o} T. ${zf(x['z' + o])}`; };
    const sec = (title, hint, rows, empty) => `<div class="wl-sec sc-sec" title="${hint}"><span>${title}</span></div>${rows || `<div class="muted pad sm">${empty || '–'}</div>`}`;
    const wait = L.rvBusy || (!L.ready && L.n) ? 'rechne Rolling VWAP …' : '–', waitF = L.flowBusy || !L.flowReady ? 'lade Delta und Open Interest …' : 'gerade keiner';
    const drow = (x) => frow(x, pct(x.drv.dp, 1), x.drv.dp >= 0 ? 'up' : 'dn', `OI ${pct(x.drv.doi, 1)}`);
    html = `<div class="sc-top find"><div class="sc-chips">${FIND_WINS.map(d => `<button class="chip ${L.W === d ? 'on' : ''}" data-set="findWin:${d}" title="Rolling VWAP über ${d} Tage (aus Tageskerzen, OHLC4): danach sind „darunter“ und „darüber“ sortiert">${d} T.</button>`).join('')}<span class="sc-gap"></span>${FLOW_HOURS.map(h => `<button class="chip ${L.H === h ? 'on' : ''}" data-set="flowH:${h}" title="„Wer treibt?“ über die letzten ${h} Stunden">${h} Std.</button>`).join('')}</div>
        <label class="mini" title="Nur Symbole mit mindestens so viel Umsatz in 24 Stunden">ab <select id="scMin">${[1, 5, 10, 25, 50, 100].map(v => `<option value="${v}" ${+cfg.minVol === v ? 'selected' : ''}>${v} Mio. $</option>`).join('')}</select></label></div>
      ${sc.mvErr && !sc.movers.length ? `<div class="ap-warn">Binance antwortet nicht (${esc(sc.mvErr)}).</div>` : ''}
      ${!sc.movers.length && !sc.mvErr ? '<div class="muted pad sm">lade alle Binance-Perps …</div>' : `
      ${sec('Am Rolling VWAP', 'Der Kurs steht an seinem Rolling VWAP über 90 oder 365 Tage (Z-Score nahe 0) – WEB3 Vince schaut dann in den Chart. Glocke: Alarm an diesem VWAP.', L.at.map(x => frow(x, zf(x.zz), x.zz >= 0 ? 'up' : 'dn', `RVWAP ${x.d} T.`, { p: x.p, n: 'RVWAP ' + x.d + ' T.' })).join(''), L.ready ? 'gerade keiner' : wait)}
      ${sec(`Am weitesten darunter · ${L.W} Tage`, 'Nachzügler („Worst“): am weitesten unter dem Rolling VWAP, in Standardabweichungen. Glocke: Alarm, wenn der Coin seinen Rolling VWAP erreicht (Z-Score 0).', L.worst.map(x => frow(x, zf(x.z), 'dn', other(x), { p: x.vw, n: 'RVWAP ' + L.W + ' T.' })).join(''), wait)}
      ${sec(`Am weitesten darüber · ${L.W} Tage`, 'Am weitesten über dem Rolling VWAP („Top“). Glocke: Alarm am Rolling VWAP.', L.top.map(x => frow(x, zf(x.z), 'up', other(x), { p: x.vw, n: 'RVWAP ' + L.W + ' T.' })).join(''), wait)}
      ${sec('Zieht an mit Volumen', 'Die letzte Stunde läuft klar stärker als der Schnitt der letzten 24 Stunden, und der Umsatz liegt mindestens beim Üblichen (RVOL ab 1,0).', L.pull.map(x => frow(x, 'RVOL ' + nf(1).format(x.rvol), 'up', `1 h ${pct(x.chg1h, 1)} · ${zf(x.z)}`)).join(''), 'gerade keiner')}
      ${sec(`Neue Longs · ${L.H} Std.`, 'Preis steigt, Delta positiv, Open Interest steigt: neue Longs, starke Bewegung (Tabelle im WEB3Vince Framework).', L.longs.map(drow).join(''), waitF)}
      ${sec(`Neue Shorts · ${L.H} Std.`, 'Preis fällt, Delta negativ, Open Interest steigt: neue Shorts, starker Verkaufsdruck.', L.shorts.map(drow).join(''), waitF)}
      ${sec(`Nur Futures kaufen · ${L.H} Std.`, 'Perp kauft (CVD steigt), Spot verkauft: die Bewegung steht auf schwächerem Fundament.', L.futOnly.map(x => frow(x, pct(x.chg, 1), x.chg >= 0 ? 'up' : 'dn', 'Spot verkauft')).join(''), waitF)}`}
      <div class="ap-foot muted">${L.n} Coins: die 40 umsatzstärksten Binance-Perps nach deinem Filter und deine Watchlist. Rolling VWAP aus Tageskerzen (alle 6 Stunden neu), „Wer treibt?“ aus 15-Minuten-Kerzen von Binance Perp und Spot und dem Open Interest (alle 5 Minuten). Kein Einstiegssignal: der Scanner zeigt, welchen Chart du öffnen sollst.</div>`;
    const k = (l, f) => l.map(x => [x.base, Math.round(f(x) * 10)]);
    sig = JSON.stringify([tab, a.state.base, cfg, sc.mvErr, sc.movers.length, L.rvBusy, L.flowBusy, L.ready, L.flowReady, L.at.map(x => [x.base, x.d, Math.round(x.zz * 20)]), k(L.worst, x => x.z), k(L.top, x => x.z), k(L.pull, x => x.rvol), k(L.longs, x => x.drv.dp), k(L.shorts, x => x.drv.dp), L.futOnly.map(x => x.base)]);
  } else {
    sc.loadMovers();
    const L = sc.moverLists(cfg);
    const mrow = (x, val, cls, extra = '') => `<div class="sc-row mv ${x.base === a.state.base ? 'on' : ''}" data-base="${esc(x.base)}" data-m="${SCAN_MARKET}" title="${esc(x.sym)} · Umsatz 24 h ${esc(fmtCompact(x.to, 1))} $${x.type ? ' · ' + esc(x.type === 'stock' ? 'Aktie' : x.type === 'innovation' ? 'Innovation Zone' : x.type) : ''} – klicken: Chart öffnen">
        <span class="sc-sym">${coinBadge(x.base, 16)}<b>${esc(x.base)}</b></span><span class="sc-x muted">${extra}</span><span class="sc-p">${esc(fmtPrice(x.last))}</span><span class="sc-d ${cls}">${val}</span></div>`;
    const sec = (title, hint, rows) => `<div class="wl-sec sc-sec" title="${hint}"><span>${title}</span></div>${rows || '<div class="muted pad sm">–</div>'}`;
    const two = (up, dn, f, extra) => up.map(x => mrow(x, pct(f(x), 1), 'up', extra(x))).join('') + dn.map(x => mrow(x, pct(f(x), 1), 'dn', extra(x))).join('');
    const vol = (x) => fmtCompact(x.to, 0) + ' $';
    html = `<div class="sc-top"><div class="sc-chips">${[['crypto', 'Krypto', 'Coins'], ['stock', 'Aktien', 'Aktien- und ETF-Perpetuals (NVDA, QQQ, SOXL …)'], ['other', 'Rohstoffe', 'Rohstoffe und Forex (Gold, Öl …)']].map(([k, l, t]) => `<button class="chip ${cfg[k] ? 'on' : ''}" data-chip="${k}" title="${t}">${l}</button>`).join('')}</div>
        <label class="mini" title="Nur Symbole mit mindestens so viel Umsatz in 24 Stunden">ab <select id="scMin">${[1, 5, 10, 25, 50, 100].map(v => `<option value="${v}" ${+cfg.minVol === v ? 'selected' : ''}>${v} Mio. $</option>`).join('')}</select></label></div>
      ${sc.mvErr && !sc.movers.length ? `<div class="ap-warn">Binance antwortet nicht (${esc(sc.mvErr)}).</div>` : ''}
      ${!sc.movers.length && !sc.mvErr ? '<div class="muted pad sm">lade alle Binance-Perps …</div>' : `
      ${sec('Stärkste Bewegung · 24 Stunden', 'Größte Gewinner und Verlierer der letzten 24 Stunden', two(L.up, L.dn, x => x.chg, vol))}
      ${sec('Letzte Stunde', 'Größte Bewegung gegenüber dem Kurs vor einer Stunde (aus den 1-Minuten-Kerzen von Binance, alle 5 Minuten neu geladen)', two(L.up1, L.dn1, x => x.chg1h, x => pct(x.chg, 0) + ' 24 h') || (L.hourBusy || !L.hourReady ? '<div class="muted pad sm">rechne die letzte Stunde …</div>' : ''))}
      ${sec('Volumen-Spikes', 'Umsatz der letzten 24 Stunden gegen den üblichen Tagesumsatz (Median der letzten 14 Tage)', L.spikes.length ? L.spikes.map(x => mrow(x, nf(1).format(x.vr) + ' ×', x.chg >= 0 ? 'up' : 'dn', pct(x.chg, 1))).join('') : `<div class="muted pad sm">${L.volBusy || !L.volReady ? 'rechne üblichen Umsatz …' : 'Kein Symbol über dem 1,5-fachen seines üblichen Umsatzes.'}</div>`)}
      ${sec('Funding-Extreme', 'Höchste und niedrigste Funding-Rate (je Abrechnung; dahinter der Abstand der Abrechnungen). Hoch = Longs zahlen, negativ = Shorts zahlen.', L.fHi.map(x => mrow(x, (x.fund >= 0 ? '+' : '−') + nf(3).format(Math.abs(x.fund)) + ' %', 'up', x.fundH ? 'alle ' + x.fundH + ' h' : '')).join('') + L.fLo.map(x => mrow(x, (x.fund >= 0 ? '+' : '−') + nf(3).format(Math.abs(x.fund)) + ' %', 'dn', x.fundH ? 'alle ' + x.fundH + ' h' : '')).join(''))}`}
      <div class="ap-foot muted">Alle USDT-Perpetuals von Binance${L.n ? ` (${L.n} nach Filter)` : ''}, neu alle 30 Sekunden.${sc.mvT ? ` Stand ${esc(fmtTime(sc.mvT, a.tz, true))}.` : ''}</div>`;
    const k = (l, f) => l.map(x => [x.base, Math.round(f(x) * 10)]);
    sig = JSON.stringify([tab, a.state.base, cfg, sc.mvErr, sc.movers.length, L.volBusy, L.hourBusy, L.hourReady, k(L.up, x => x.chg), k(L.dn, x => x.chg), k(L.up1, x => x.chg1h), k(L.dn1, x => x.chg1h), k(L.spikes, x => x.vr), k(L.fHi, x => x.fund * 100), k(L.fLo, x => x.fund * 100)]);
  }
  if (soft && sig === ui._scSig && $('.sc-top', body)) return;
  ui._scSig = sig;
  head.innerHTML = `<b>Scanner</b><span class="fv-seg sc-seg"><button data-tab="level" class="${tab === 'level' ? 'on' : ''}" title="Welche Coins stehen an einem Level?">Level</button><button data-tab="mover" class="${tab === 'mover' ? 'on' : ''}" title="Stärkste Bewegung, Volumen-Spikes, Funding – alle Binance-Perps">Mover</button><button data-tab="find" class="${tab === 'find' ? 'on' : ''}" title="Coins finden: Abstand zum Rolling VWAP (90 / 365 Tage), RVOL, „zieht an“ und wer die Bewegung treibt">Finden</button></span><div class="grow"></div><button class="tb icon" id="scReload" title="Neu laden">${ICON.reset}</button>`;
  const top = body.scrollTop;
  body.innerHTML = html;
  body.scrollTop = top;
  $$('[data-tab]', head).forEach(b => b.onclick = () => { sc.setCfg({ tab: b.dataset.tab }); renderScan(ui); });
  $('#scReload', head).onclick = () => {
    if (tab === 'level') { for (const c of scanCoins(ui)) { const e = sc.entry(c.market, c.base); if (e) e.t = 0, e.env = ''; } }
    else if (tab === 'find') { sc.rv.clear(); sc.flow.clear(); sc.loadMovers(true).then(() => sc.loadFind(scanCoins(ui).map(c => c.base))); }
    else sc.loadMovers(true);
    renderScan(ui);
  };
  $$('[data-set]', body).forEach(b => b.onclick = () => { const [key, v] = b.dataset.set.split(':'); sc.setCfg({ [key]: +v }); renderScan(ui); });
  $$('[data-chip]', body).forEach(b => b.onclick = () => { sc.setCfg({ [b.dataset.chip]: !cfg[b.dataset.chip] }); renderScan(ui); });
  $('#scNear', body)?.addEventListener('change', (e) => { sc.setCfg({ near: +e.target.value }); renderScan(ui); });
  $('#scMin', body)?.addEventListener('change', (e) => { sc.setCfg({ minVol: +e.target.value }); renderScan(ui); });
  $$('.sc-row', body).forEach(r => r.onclick = (e) => {
    if (e.target.closest('[data-al]')) { ui.addAlertFor(r.dataset.base, +r.dataset.p, r.dataset.n); return; }
    if (r.dataset.base !== a.state.base || r.dataset.m !== a.state.market) a.setSymbol(r.dataset.base, r.dataset.m);
  });
}
