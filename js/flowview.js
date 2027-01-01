// Orderflow-Feld für Coins ohne Chart (Zelle im Layout „Chart + Tape + Footprint“): links das Tape (Trades wie im
// ATAS Smart Tape: Marktorders mit gleicher Zeit und Seite = eine Order), rechts das Orderbuch – live von der Börse.
// Das Feld folgt dem Coin des großen Charts (Nachricht „tqi-sym“ vom Layout). Nur anzeigen, hier wird nie gehandelt.
import { MARKETS } from './exchanges.js';
import { storage, fmtPrice, fmtCompact, fmtTime, localTz, niceStep, nf, escapeHtml as esc, tapeColors, applyTapeVars } from './util.js';
import { coinBadge } from './icons.js';

const KEY = 'tqi-charts:flow';
const MAX_ROWS = 400;

export function hostFlow(root, init = {}) {
  document.body.classList.add('flow-host');
  const main = storage.get('tqi-charts:v1', {}) || {};
  // Design und Tape-Farben wie der Haupt-Chart. Im Layout „Coin-Orderflow“ gilt die Footprint-Zelle (Speicher 8), sobald sie
  // eigene Tape-Farben hat (Vorlage „Footprint weiß“): Tape und Footprint gehören dort zusammen.
  const embedded = window.parent !== window;
  const look = () => {
    const m = storage.get('tqi-charts:v1', {}) || {};
    const fp = embedded ? storage.get('tqi-charts:v1:s8', null) : null;
    const src = fp && tapeColors(fp) ? fp : m;
    document.documentElement.dataset.theme = (src.theme || 'dark') === 'light' ? 'light' : 'dark';
    applyTapeVars(tapeColors(src));
  };
  look();
  window.addEventListener('storage', (e) => { if (!e.key || e.key === 'tqi-charts:v1' || e.key === 'tqi-charts:v1:s8') look(); });
  const cfg = { min: 0, step: 0, show: 'both', ...(storage.get(KEY, {}) || {}) };
  const save = () => storage.set(KEY, cfg);
  const tz = localTz();
  const S = {
    market: MARKETS[init.market] && !MARKETS[init.market].local ? init.market : (MARKETS[main.market] && !MARKETS[main.market].local ? main.market : 'binance-perp'),
    base: init.base || (MARKETS[main.market]?.local ? 'BTC' : main.base) || 'BTC',
    rows: [],           // Tape, neueste zuletzt: { t, p, q, usd, buy, n }
    book: null, last: null, status: 'off',
    win: [],            // Trades der letzten 60 s für Kauf/Verkauf und Tempo
    tSock: null, dSock: null, dirtyT: false, dirtyD: false, seq: 0,
  };
  root.innerHTML = `<div class="fv">
    <header class="fv-head"><span id="fvSym"></span><span class="status off" id="fvStat"><i></i><span></span></span><div class="grow"></div>
      <span class="fv-seg" id="fvShow"><button data-v="both">Tape + Buch</button><button data-v="tape">Tape</button><button data-v="dom">Buch</button></span></header>
    <div class="fv-body" id="fvBody">
      <section class="fv-col" id="fvTapeCol">
        <div class="fv-bar"><b>Tape</b><div class="fv-flow" id="fvFlow" title="Kauf gegen Verkauf (Marktorders) in den letzten 60 Sekunden"><i></i></div><span class="muted" id="fvRate"></span><div class="grow"></div><label class="mini" title="Nur Orders ab dieser Größe zeigen">ab <input id="fvMin" type="number" min="0" step="1000" value="${+cfg.min || 0}"> $</label></div>
        <div class="tp-head"><span>Zeit</span><span>Preis</span><span>Größe $</span></div>
        <div class="tape fv-scroll" id="fvTape"></div>
      </section>
      <section class="fv-col" id="fvDomCol">
        <div class="fv-bar"><b>Orderbuch</b><div class="grow"></div><label class="mini">Schritt <select id="fvStep">${[0, 0.0001, 0.001, 0.01, 0.1, 1, 5, 10, 25, 50, 100].map(v => `<option value="${v}" ${+cfg.step === v ? 'selected' : ''}>${v === 0 ? 'auto' : nf(v < 1 ? 4 : 0).format(v)}</option>`).join('')}</select></label></div>
        <div class="dom fv-scroll" id="fvDom"></div>
      </section>
    </div></div>`;
  const $ = (s) => root.querySelector(s);
  const mk = () => MARKETS[S.market];

  const head = () => {
    $('#fvSym').innerHTML = `${coinBadge(S.base, 18)}<b>${esc(mk().ticker(S.base))}</b><small class="muted">${esc(mk().label)}</small>`;
    for (const b of root.querySelectorAll('#fvShow button')) b.classList.toggle('on', b.dataset.v === cfg.show);
    $('#fvBody').dataset.show = cfg.show;
  };
  const status = (st) => {
    S.status = st;
    const e = $('#fvStat');
    e.className = 'status ' + (st === 'live' ? 'ok' : st === 'off' ? 'off' : 'warn');
    e.lastElementChild.textContent = st === 'live' ? 'Live' : st === 'off' ? 'offline' : 'verbinde …';
  };

  // ---------------------------------------------------------------- Tape
  /** Trade aufnehmen: gleiche Millisekunde und Seite wie der letzte = dieselbe Marktorder (mehrere Teilausführungen). */
  const push = (tr, hist = false) => {
    const usd = tr.p * tr.q, last = S.rows[S.rows.length - 1];
    if (last && last.t === tr.t && last.buy === tr.buy) { last.q += tr.q; last.usd += usd; last.p = tr.p; last.n++; }
    else { S.rows.push({ t: tr.t, p: tr.p, q: tr.q, usd, buy: !!tr.buy, n: 1 }); if (S.rows.length > MAX_ROWS * 3) S.rows.splice(0, S.rows.length - MAX_ROWS * 2); }
    S.last = tr.p;
    if (!hist) S.win.push([tr.t, usd, !!tr.buy]);
    S.dirtyT = true;
  };
  /** Schwelle „große Order“: das 12-Fache der mittleren Order der letzten 300 Zeilen, mindestens der Filter. */
  const bigUsd = () => {
    const v = S.rows.slice(-300).map(r => r.usd).sort((a, b) => a - b);
    const med = v.length ? v[v.length >> 1] : 0;
    return Math.max(med * 12, (+cfg.min || 0) * 4, 1);
  };
  const drawTape = () => {
    S.dirtyT = false;
    const box = $('#fvTape');
    if (!box) return;
    const min = +cfg.min || 0, big = bigUsd();
    const dec = S.last != null ? undefined : 2;
    const out = [];
    for (let k = S.rows.length - 1; k >= 0 && out.length < MAX_ROWS; k--) {
      const x = S.rows[k];
      if (x.usd < min) continue;
      out.push(`<div class="tp-row ${x.buy ? 'up' : 'dn'} ${x.usd >= big ? 'big' : x.usd >= big / 4 ? 'mid' : ''}"><span>${fmtTime(x.t, tz, true)}</span><span>${fmtPrice(x.p, dec)}</span><span>${fmtCompact(x.usd, 1)}</span></div>`);
    }
    box.innerHTML = out.join('') || '<div class="muted pad">Warte auf Trades …</div>';
    // Kauf gegen Verkauf und Tempo der letzten 60 Sekunden
    const now = Date.now();
    while (S.win.length && now - S.win[0][0] > 60000) S.win.shift();
    let buy = 0, sell = 0;
    for (const [, usd, b] of S.win) { if (b) buy += usd; else sell += usd; }
    const tot = buy + sell, f = $('#fvFlow');
    f.firstElementChild.style.width = (tot > 0 ? buy / tot * 100 : 50).toFixed(1) + '%';
    f.classList.toggle('empty', !(tot > 0));
    const r = $('#fvRate');
    r.textContent = tot > 0 ? `${fmtCompact(buy - sell, 1).replace(/^(?=\d)/, '+')} $ · ${S.win.length}/Min.` : '';
    r.title = tot > 0 ? `Letzte 60 Sekunden: Kauf ${fmtCompact(buy, 1)} $, Verkauf ${fmtCompact(sell, 1)} $, ${S.win.length} Marktorders` : '';
  };

  // ---------------------------------------------------------------- Orderbuch
  const drawDom = () => {
    S.dirtyD = false;
    const box = $('#fvDom');
    if (!box) return;
    if (!mk().dom) { box.innerHTML = '<div class="muted pad">Für diese Börse gibt es kein öffentliches Orderbuch.</div>'; return; }
    if (!S.book || !S.book.bids.length || !S.book.asks.length) { box.innerHTML = '<div class="muted pad">verbinde …</div>'; return; }
    const { bids, asks } = S.book;
    const mid = (bids[0][0] + asks[0][0]) / 2;
    const n = Math.max(8, Math.min(40, Math.floor((box.clientHeight - 60) / 42)));
    const step = +cfg.step || niceStep(mid * 0.0015 / 16);
    const group = (arr, side) => {
      const m = new Map();
      for (const [p, q] of arr) { const k = side === 'b' ? Math.floor(p / step + 1e-9) * step : Math.ceil(p / step - 1e-9) * step; m.set(k, (m.get(k) || 0) + q); }
      return [...m].sort((x, y) => side === 'b' ? y[0] - x[0] : x[0] - y[0]).slice(0, n);
    };
    const gb = group(bids, 'b'), ga = group(asks, 'a');
    const max = Math.max(...gb.map(x => x[1]), ...ga.map(x => x[1]), 1e-9);
    const dec = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
    const row = (p, q, side) => `<div class="dm-row ${side}"><i style="width:${(q / max * 100).toFixed(1)}%"></i><span>${fmtPrice(p, dec)}</span><span>${fmtCompact(q * p, 1)}</span><span>${nf(q >= 100 ? 0 : 3).format(q)}</span></div>`;
    const sb = gb.reduce((s, x) => s + x[1] * x[0], 0), sa = ga.reduce((s, x) => s + x[1] * x[0], 0);
    box.innerHTML = `<div class="dm-head"><span>Preis</span><span>$</span><span>Menge</span></div>`
      + ga.slice().reverse().map(([p, q]) => row(p, q, 'ask')).join('')
      + `<div class="dm-mid"><b>${fmtPrice(mid, dec + 1)}</b><span title="Summe der gezeigten Kauf- gegen Verkaufsorders">Bids ${fmtCompact(sb, 1)} · Asks ${fmtCompact(sa, 1)} · Spread ${fmtPrice(asks[0][0] - bids[0][0], dec + 1)}</span></div>`
      + gb.map(([p, q]) => row(p, q, 'bid')).join('');
  };

  // ---------------------------------------------------------------- Verbindungen
  const connect = () => {
    const seq = ++S.seq;
    S.tSock?.stop(); S.dSock?.stop(); S.tSock = S.dSock = null;
    S.rows = []; S.win = []; S.book = null; S.last = null; S.dirtyT = S.dirtyD = true;
    head(); status('wait');
    const m = mk(), inst = m.inst(S.base);
    // die letzten Trades vorab (Bybit: 1.000, Binance: mehr), damit das Tape nicht leer startet
    (async () => {
      try {
        const it = m.ad.tradeHistory?.(inst, { from: Date.now() - 20 * 60000 });
        if (!it) return;
        const first = await it.next();
        if (seq !== S.seq || first.done || !first.value?.trades?.length) return;
        const live = S.rows; S.rows = [];
        for (const tr of first.value.trades.slice().sort((a, b) => a.t - b.t).slice(-1500)) push(tr, true);
        const cut = S.rows.length ? S.rows[S.rows.length - 1].t : 0;
        for (const r of live) if (r.t > cut) S.rows.push(r);
        S.dirtyT = true;
      } catch { /* ohne Vorlauf: das Tape füllt sich live */ }
    })();
    S.tSock = m.ad.tradeSocket(inst, (tr) => { if (seq === S.seq) push(tr); }, (st) => { if (seq === S.seq) status(st === 'live' || st === 'open' ? 'live' : st === 'off' ? 'off' : 'wait'); });
    if (m.dom && m.ad.depthSocket) S.dSock = m.ad.depthSocket(inst, (b) => { if (seq === S.seq) { S.book = b; S.dirtyD = true; } }, () => {});
  };
  const setSymbol = (base, market) => {
    const mkt = MARKETS[market] && !MARKETS[market].local ? market : S.market;
    if (!base || (base === S.base && mkt === S.market)) return;
    S.base = base; S.market = mkt;
    connect();
  };

  root.querySelector('#fvShow').onclick = (e) => { const b = e.target.closest('[data-v]'); if (b) { cfg.show = b.dataset.v; save(); head(); S.dirtyD = S.dirtyT = true; } };
  $('#fvMin').onchange = (e) => { cfg.min = Math.max(0, +e.target.value || 0); save(); S.dirtyT = true; };
  $('#fvStep').onchange = (e) => { cfg.step = +e.target.value || 0; save(); S.dirtyD = true; };
  // Coin des großen Charts übernehmen (Layout schickt „tqi-sym“)
  window.addEventListener('message', (e) => { if (e.origin === location.origin && e.data && e.data.type === 'tqi-sym' && typeof e.data.base === 'string') setSymbol(e.data.base, e.data.market); });
  setInterval(() => { if (document.visibilityState !== 'visible') return; if (S.dirtyT) drawTape(); if (S.dirtyD) drawDom(); }, 250);
  setInterval(() => { S.dirtyT = true; }, 2000);   // Tempo-Anzeige altert auch ohne neue Trades
  new ResizeObserver(() => { S.dirtyD = true; }).observe($('#fvDom'));
  connect();
  // dem Layout sagen, dass das Feld bereit ist (es schickt dann den Coin des großen Charts)
  try { if (window.parent !== window) window.parent.postMessage({ type: 'tqi-flow-ready' }, location.origin); } catch { /* egal */ }
  return { state: S, cfg, setSymbol, drawTape, drawDom, push, bigUsd };
}
