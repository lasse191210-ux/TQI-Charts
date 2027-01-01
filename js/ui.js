// Oberfläche: Toolbar, Zeichenleiste, Legende, Z-Tabelle, Panels rechts (Watchlist, Trades, Orderbuch),
// Dialoge (Symbol, Indikatoren, Einstellungen), Handy-Leiste.
import { ICON, TOOL_ICON, CHART_TYPES, coinBadge } from './icons.js';
import { TOOLS, COLORS, LINE_TYPES, STYLE_KEYS, TOOL_GROUPS, TOOL_KEYS, POS_COLORS } from './render/drawings.js';
import { TYPES, REGISTRY, CATEGORIES } from './indicators.js';
import { MARKETS, ATAS_INFO, MAIN_MARKET, defaultMarket } from './exchanges.js';
import { APP, COINS, COIN_NAME, TEMPLATES, TPL_MAIN, TPL_VIEWS, CANDLE_STYLES } from './config.js';
import { ALERT_CONDS } from './alerts.js';
import { LINKABLE } from './linealarm.js';
import { LA_GROUPS, LA_DEFAULT, DISCORD_RE, TG_TOKEN_RE, NTFY_RE, newNtfyTopic } from './levelalerts.js';
import { allAlerts } from './alertwatch.js';
import { bellCfg, setBellCfg, ringBell, repeatMin, repeatPauseMs, REPEAT_MINUTES } from './alarmbell.js';
import { setRepeatAll, setRepeatList, setRepeatId } from './alarmrepeat.js';
import { alarmLog, clearAlarmLog } from './alarmlog.js';
import { LAYOUTS, layIcon, layoutUrl, chartUrl, openOnOtherScreen, MTF_PHONE_Q } from './multi.js';
import { TOKEN_RE } from './sync.js';
import { stars, STARS_KEY, STAR_MK_KEY, coinMarket } from './stars.js';
import { qrSvg } from './qr.js';
import { TREV_PRESETS, TREV_MINS, cleanTrev, parseTrevInput } from './trev.js';
import { toolFav, TOOL_FAV_KEY } from './toolfav.js';
import { parseJoin } from './remoteproto.js';
import { renderScan, scanCoins } from './scanui.js';
import { listLayouts, layoutInfo, snapshotLayout, saveLayout, deleteLayout, loadLayout, activeLayout } from './layouts.js';
import { BookCol } from './bookcol.js';
import { TIMEFRAMES, fmtPrice, fmtPct, fmtCompact, fmtTime, fmtDateTime, tzOffsetLabel, escapeHtml as esc, nf, deepClone, mergeDefaults, niceStep, periodStart, cssColor, splitColor, joinColor, mixHex, SESSION_MODES } from './util.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
/**
 * Eingegebenen Preis lesen: „3.000,5“ (deutsch) und „3000.5“ gehen beide. Ist nicht klar, ob ein Punkt Tausender- oder
 * Dezimalzeichen ist („0.153“ / „3.000“), gilt die Lesart, die näher am aktuellen Kurs liegt.
 */
export function parsePriceNear(str, near) {
  const t = String(str ?? '').trim().replace(/[\s$€]/g, '');
  if (!t || /[^0-9.,]/.test(t)) return NaN;
  const de = parseFloat(t.replace(/\./g, '').replace(',', '.'));
  const en = parseFloat(t.replace(/,/g, ''));
  if (t.includes(',') && !t.includes('.')) { const many = (t.match(/,/g) || []).length > 1; if (!many) return de; }
  const ok = (x) => Number.isFinite(x) && x > 0;
  if (!ok(de)) return en; if (!ok(en)) return de;
  if (!(near > 0)) return t.includes(',') ? de : en;
  return Math.abs(Math.log(de / near)) <= Math.abs(Math.log(en / near)) ? de : en;
}
/** Spalten der Watchlist: Schlüssel, Kopf, Erklärung, Name im Menü. */
const WL_COLS = [
  ['rho', 'Korr.', 'Korrelation der Tagesrenditen mit BTC über 90 Tage (Binance Perp). Niedrig = läuft eigenständig.', 'Korrelation zu BTC'],
  ['px', 'Letzter', 'Letzter Kurs', 'Letzter Kurs'],
  ['chg', 'Änd. %', 'Änderung in den letzten 24 Stunden', 'Änderung 24 h in %'],
  ['vol', 'Vol. $', 'Umsatz der letzten 24 Stunden in Dollar', 'Volumen 24 h'],
  ['fund', 'Funding', 'Funding-Rate je Abrechnung (nur Perpetuals). Plus: Longs zahlen an Shorts.', 'Funding-Rate'],
  ['lvl', 'Nächstes Level', 'Abstand zum nächsten Level (pW / pM / pQ / pY-VWAP, Naked POC) wie im Scanner', 'Abstand zum nächsten Level'],
];
const WL_COLS_DEFAULT = { rho: true, px: true, chg: true, vol: false, fund: false, lvl: false };
const TF_SHORT = { '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '2h': '2h', '4h': '4h', '6h': '6h', '12h': '12h', '1D': 'D', '1W': 'W', '1M': 'M' };
const TF_LEGEND = { '1m': '1', '3m': '3', '5m': '5', '15m': '15', '30m': '30', '1h': '60', '2h': '120', '4h': '240', '6h': '360', '12h': '720', '1D': '1D', '1W': '1W', '1M': '1M' };

export class UI {
  constructor(app) {
    this.app = app;
    this.mq = matchMedia('(max-width: 760px)');
    this.tapeDirty = false;
    this.wl = new Map();
    this.domSock = null;
    this.book = null;
    this.corr = new Map();   // Coin → Korrelation mit BTC (Tagesrenditen, 90 Tage)
  }
  get mobile() { return this.mq.matches; }
  get chartEl() { return $('#chart'); }
  get drawLayer() { return $('#drawLayer'); }

  // ================================================================ Aufbau
  build() {
    const a = this.app;
    // Zelle der Ansicht „Ausführung“ (ab 1.9.15): ohne die Symbol-Leiste rechts; die Heatmap-Zelle zeigt immer das Tape
    if (APP.ex) document.body.classList.add('ex-cell', 'ex-' + APP.ex);
    // Orderbuch-Spalte neben der Preisachse (Indikator „Orderbuch-Heatmap & DOM“)
    this.bookCol = new BookCol(a, $('#obcol'));
    setInterval(() => this.bookCol.tick(), 200);
    $('#brandLogo').innerHTML = logoSvg();
    $('#tfMore').innerHTML = ICON.chev;
    $('#indBtn').innerHTML = `${ICON.fx}<span>Indikatoren</span>`;
    $('#tplBtn').innerHTML = `${ICON.grid}<span>Vorlagen</span>`;
    $('#setBtn').innerHTML = ICON.gear; $('#shotBtn').innerHTML = ICON.camera; $('#fullBtn').innerHTML = ICON.full;
    $('#symBtn').onclick = () => this.openSymbolDialog();
    $('#tfMore').onclick = (e) => this.openTfPop(e.currentTarget);
    $('#typeBtn').onclick = (e) => this.openTypePop(e.currentTarget);
    $('#indBtn').onclick = () => this.openIndicatorDialog();
    $('#tpoBtn').onclick = () => this.app.toggleTpo();
    $('#tplBtn').onclick = (e) => this.openTemplatePop(e.currentTarget);
    $('#layerBtn').innerHTML = `${ICON.layers}<span>Ebenen</span>`;
    $('#layerBtn').onclick = (e) => this.openLayers(e.currentTarget);
    $('#themeBtn').onclick = () => a.setTheme(a.state.theme === 'dark' ? 'light' : 'dark');
    $('#setBtn').onclick = () => this.openSettings();
    $('#shotBtn').onclick = () => a.screenshot();
    $('#fullBtn').onclick = () => this.toggleFullscreen();
    $('#installBtn').innerHTML = `${ICON.install}<span>App installieren</span>`;
    $('#installBtn').onclick = () => this.installApp();
    $('#layoutBtn').innerHTML = layIcon('4');
    $('#layoutBtn').onclick = (e) => {
      const saved = listLayouts();
      // das „offene“ Layout dieses Charts (zuletzt hier gespeichert oder geladen): ein Klick überschreibt es (ab 1.9.15, auch Strg + S)
      const cur = APP.slot === 1 && !APP.embed ? activeLayout('') : null;
      const box = el(`<div class="menu">${LAYOUTS.map(([k, l]) => `<div class="mi act" data-lay="${k}">${layIcon(k)}<span>${l}</span></div>`).join('')}<div class="msep">Gespeicherte Layouts</div>${saved.map(x => `<div class="mi tpl ${cur && cur.id === x.id ? 'on' : ''}" data-lload="${x.id}" title="Laden"><b>${esc(x.name)}</b><small>${esc(layoutInfo(x))}</small><button class="tb icon del" data-ldel="${x.id}" title="Layout löschen">${ICON.trash}</button></div>`).join('')}${cur ? `<div class="mi act" data-lcur="1" title="Überschreibt „${esc(cur.name)}“ mit dem jetzigen Stand (Strg + S)">${ICON.save}<span>„${esc(cur.name)}“ speichern</span></div>` : ''}<div class="mi act" data-lsave="1" title="Merkt Coin, Börse, Zeiteinheit, Chart-Art, Vorlage, Design, Zoom und Seitenleiste. In einem Layout mit mehreren Charts speicherst du oben über „Layouts“ alle Zellen.">${ICON.save}<span>${cur ? 'Speichern unter …' : 'Diesen Chart als Layout speichern …'}</span></div><div class="msep"></div><div class="mi act" data-newwin="1" title="Öffnet TQI Charts in einem weiteren Fenster mit eigenem Speicher">${ICON.plus}<span>Neues Fenster (eigene Einstellungen und Zeichnungen)</span></div><div class="msep"></div><div class="mi muted"><span>Jede Zelle hat eigene Zeiteinheit, Indikatoren und Zeichnungen. Fadenkreuz und Zeichnungen im Layout koppelbar.</span></div></div>`);
      box.onclick = (ev) => {
        const del = ev.target.closest('[data-ldel]');
        if (del) { ev.stopPropagation(); const x = listLayouts().find(y => y.id === del.dataset.ldel); if (x && confirm(`Layout „${x.name}“ löschen?`)) { deleteLayout(x.id); this.closePop?.(); } return; }
        if (ev.target.closest('[data-lcur]')) { this.closePop?.(); this.saveChartLayout(false); return; }
        if (ev.target.closest('[data-lsave]')) { this.closePop?.(); this.saveChartLayout(true); return; }
        const ld = ev.target.closest('[data-lload]');
        if (ld) {
          const x = listLayouts().find(y => y.id === ld.dataset.lload);
          if (!x) return;
          this.app.saveState?.();
          const url = loadLayout(x);
          this.closePop?.();
          // ein Chart im Hauptfenster: ohne Neuladen umstellen; sonst die Layout-Seite öffnen
          if (!x.lay && APP.slot === 1 && !APP.embed) { this.app.applyPendingLayout(); return; }
          location.href = url;
          return;
        }
        if (ev.target.closest('[data-newwin]')) {
          // Fenster-Speicher 10 … 20 (Layout-Zellen nutzen 1 … 9 und 21 … 24): der erste, dessen Fenster gerade nicht offen ist.
          // Ein geschlossenes Fenster kommt so mit seinen Einstellungen und Zeichnungen wieder.
          const isOpen = (k) => Date.now() - (+localStorage.getItem('tqi-charts:alive:s' + k) || 0) < 90000;
          let n = 10; while (n < 20 && isOpen(n)) n++;
          try { localStorage.setItem('tqi-charts:alive:s' + n, String(Date.now())); } catch { /* Speicher voll */ }
          openOnOtherScreen(location.origin + location.pathname + '?slot=' + n, 'tqi-win-' + n).then(r => { if (!r.ok) this.toast('Fenster blockiert – Pop-ups für diese Seite erlauben', 'error'); });
          this.closePop?.(); return;
        }
        // „4 Zeiteinheiten“ öffnet mit dem Coin dieses Charts (Stand vorher sichern, neue Zellen übernehmen ihn)
        const it = ev.target.closest('[data-lay]'); if (it) { this.app.saveState?.(); location.href = layoutUrl(it.dataset.lay, this.app.state); }
      };
      this.pop(e.currentTarget, box);
    };
    // Heatmap-Zelle der „Ausführung“: Breite von Tape und Orderbuch-Spalte folgt der Zellen-Breite
    if (APP.ex === 'heat') {
      this._exNarrow = window.innerWidth < 900;
      window.addEventListener('resize', () => { const n = window.innerWidth < 900; if (n !== this._exNarrow) { this._exNarrow = n; this.renderRight(); } });
    }
    $('#replayBtn').innerHTML = `${ICON.replay}<span>Replay</span>`;
    $('#replayBtn').onclick = () => (this.app.isTrev ? this.toast('Bar Replay gibt es für Zeitkerzen, nicht für Trend-Reversal-Kerzen', 'info', 3500) : this.app.replay.toggle());
    $('#traderBtn').innerHTML = `${ICON.trade}<span>Trader</span>`;
    $('#traderBtn').onclick = () => this.app.trader?.toggle();
    this.renderInstall();
    $('#fsExit').innerHTML = ICON.fullExit;
    $('#fsExit').onclick = () => this.toggleFullscreen(false);
    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && this.full && !this.mobile) this.toggleFullscreen(false); });
    this.mq.addEventListener('change', () => { this.renderAll(); setTimeout(() => this.placePaneLegends(), 50); });
    // Legende: Aktionen per Delegation
    $('#legend').addEventListener('click', (e) => this.onLegendClick(e));
    $('#paneLegends').addEventListener('click', (e) => this.onLegendClick(e));
    $('#legend').addEventListener('dblclick', (e) => { const r = e.target.closest('[data-uid]'); if (r) this.openIndicatorSettings(r.dataset.uid); });
    $('#legend').addEventListener('contextmenu', (e) => {
      const r = e.target.closest('[data-uid]');
      if (!r) return;
      e.preventDefault(); e.stopPropagation();
      const a = this.app, uid = r.dataset.uid, ind = a.state.indicators.find(i => i.uid === uid);
      if (!ind) return;
      this.ctxMenu(e.clientX, e.clientY, [
        { label: 'Einstellungen …', icon: 'gear', act: () => this.openIndicatorSettings(uid) },
        { label: ind.visible ? 'Ausblenden' : 'Einblenden', icon: ind.visible ? 'eyeOff' : 'eye', act: () => a.toggleIndicator(uid) },
        'sep',
        { label: 'Entfernen', icon: 'trash', danger: true, act: () => a.removeIndicator(uid) },
      ]);
    });
    window.addEventListener('keydown', (e) => this.onKey(e));
    document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.pop') && !e.target.closest('[data-pop]')) this.closePop(); });
    setInterval(() => { if (this.tapeDirty) this.renderTape(); }, 400);
    setInterval(() => this.loadWatchlist(), 15000);
    // Alarm-Leiste: neue, ausgelöste oder gelöschte Alarme (auch aus anderen Fenstern) ohne Zutun zeigen
    setInterval(() => { const st = this.app.state; if (st.rightOpen && st.rightPanel === 'alerts' && !this.mobile) this.renderAlertsPanel(true); else this.renderAlertCount(); }, 2500);
    // Scanner: Mover alle 30 s, Level-Abstände alle 5 s (nur solange die Leiste offen und die Seite sichtbar ist)
    setInterval(() => {
      const st = this.app.state;
      if (!(st.rightOpen && st.rightPanel === 'scan') || this.mobile || document.visibilityState !== 'visible') return;
      if (this.app.scan.cfg.tab === 'mover') this.app.scan.loadMovers(); else renderScan(this, true);
    }, 5000);
    // Sterne aus einem anderen Fenster desselben Browsers: Watchlist neu zeichnen
    window.addEventListener('storage', (e) => { if (e.key === STARS_KEY || e.key === STAR_MK_KEY) this.refreshStars(); if (e.key === TOOL_FAV_KEY) this.renderFavBar(); });
  }

  /**
   * Diesen Chart als Layout speichern (ab 1.9.15 wie bei TradingView): mit Design, Zoom und Seitenleiste. ask = nach
   * einem Namen fragen („Speichern unter“); sonst überschreibt es das offene Layout – gibt es keins, wird gefragt.
   */
  saveChartLayout(ask = false) {
    const cur = APP.slot === 1 && !APP.embed ? activeLayout('') : null;
    let name = !ask && cur ? cur.name : null;
    if (!name) { name = prompt('Name für dieses Layout (z. B. „BTC TPO“)', ''); if (!name || !name.trim()) return null; }
    this.app.saveState?.();
    const it = saveLayout(name, snapshotLayout('', { 1: this.app.layoutCell() }));
    this.toast(it ? `Layout „${it.name}“ gespeichert${!ask && cur ? '' : ' – im Layout-Menü mit einem Klick laden'}` : 'Speichern nicht möglich', it ? 'info' : 'error', !ask && cur ? 1800 : 3500);
    return it;
  }
  /** Handy-Ansicht der „Ausführung“: die Heatmap-Zelle zeigt die Heatmap oder – bildschirmfüllend – das Tape. */
  exView(view) {
    const tape = view === 'tape', st = this.app.state;
    document.body.classList.toggle('ex-tape', tape);
    if (!tape) return;
    if (!(st.rightOpen && st.rightPanel === 'tape')) { st.rightOpen = true; st.rightPanel = 'tape'; this.renderRight(); }
    this.renderTape();
  }

  /**
   * Sternliste hat sich geändert: offene Watchlist (rechts bzw. Handy) neu zeichnen. Hängt ein Stern jetzt an einer
   * anderen Börse, kommen auch die Kurse für die Alarme dieses Coins von dort (Alarm-Wächter hier und auf dem VPS).
   */
  refreshStars() {
    const st = this.app.state;
    if (st.rightOpen && st.rightPanel === 'watch') this.renderRight();
    this._mWatchRender?.();
    this.app.alertWatch?._soon?.();
    this.app.remoteWatch?.soon?.();
  }

  renderAll() {
    this.renderTopbar();
    this.renderTools();
    this.renderLegend();
    this.renderRight();
    this.renderBottom();
    this.renderMobile();
    this.updateHeader();
    document.body.classList.toggle('right-closed', !this.app.state.rightOpen);
  }

  // ================================================================ Toolbar oben
  renderTopbar() {
    const a = this.app, st = a.state, m = a.market;
    $('#symBtn').innerHTML = `${coinBadge(st.base, 20)}<span class="sym-t">${esc(m.ticker(st.base))}</span><span class="sym-x">${m.badge}</span>`;
    // Trend-Reversal-Kerzen (ab 1.9.21): keine Zeiteinheit ist aktiv, daneben steht „TR 120/80“ (öffnet das Menü)
    const tr = a.trevName;
    $('#tfs').innerHTML = st.favTfs.map(tf => `<button class="tb tf ${!tr && tf === st.tf ? 'on' : ''}" data-tf="${tf}">${TF_SHORT[tf]}</button>`).join('')
      + (tr ? `<button class="tb tf on" data-trev="1" title="Trend-Reversal-Kerzen: Größe ändern oder zurück zu Zeitkerzen">${esc(tr)}</button>` : st.favTfs.includes(st.tf) ? '' : `<button class="tb tf on" data-tf="${st.tf}">${TF_SHORT[st.tf]}</button>`);
    $$('#tfs [data-tf]').forEach(b => b.onclick = () => a.setTf(b.dataset.tf));
    $$('#tfs [data-trev]').forEach(b => b.onclick = () => this.openTfPop($('#tfMore') || b));
    $('#typeBtn').innerHTML = ICON[st.chartType === 'tpo' ? (st.lastType && st.lastType !== 'tpo' ? st.lastType : 'candles') : st.chartType] || ICON.candles;
    $('#tpoBtn').innerHTML = `${ICON.tpo}<span>TPO</span>`;
    $('#tpoBtn').classList.toggle('on', a.tpoOverlayOn);
    $('#typeBtn').title = 'Charttyp: ' + (CHART_TYPES.find(x => x[0] === st.chartType)?.[1] || '');
    $('#themeBtn').innerHTML = st.theme === 'dark' ? ICON.sun : ICON.moon;
    $('#layerBtn')?.classList.toggle('on', !!a.focus);
    $('#themeBtn').title = st.theme === 'dark' ? 'Helles Design (wie TradingView-Bild)' : 'Dunkles Design';
    this.renderTabs();
  }
  /** „App installieren“ zeigen, wenn der Browser es anbietet (nicht in der installierten App selbst). */
  get isStandalone() { return matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches || navigator.standalone === true; }
  renderInstall() {
    const b = $('#installBtn');
    if (b) b.hidden = this.isStandalone || !window.__installEvt;
  }
  async installApp() {
    const e = window.__installEvt;
    if (e) {
      e.prompt();
      const r = await e.userChoice.catch(() => null);
      if (r?.outcome === 'accepted') window.__installEvt = null;
      this.renderInstall();
      return;
    }
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    const body = el(`<div class="setdlg"><div class="info-box">${this.isStandalone ? 'Du nutzt TQI Charts bereits als App.' : ios
      ? 'iPhone / iPad: in Safari unten auf „Teilen“ tippen → „Zum Home-Bildschirm“.'
      : 'PC: in Chrome oder Edge oben rechts in der Adressleiste auf das Symbol „App installieren“ klicken (oder Menü ⋮ → „Streamen, speichern und teilen“ → „Seite als App installieren“). Danach startet TQI Charts in einem eigenen Fenster, mit eigenem Symbol im Startmenü und in der Taskleiste.'}</div>
      <div class="dlg-foot"><div class="grow"></div><button class="tb primary" id="inOk">OK</button></div></div>`);
    const close = this.modal('Als App installieren', body);
    $('#inOk', body).onclick = close;
  }
  setStatus(st) {
    const map = { live: ['Live', 'ok'], connecting: ['verbindet …', 'warn'], reconnecting: ['neu verbinden …', 'warn'], off: ['offline', 'off'] };
    this._lastStatus = st;
    const [txt, cls] = this.app.replay?.on ? ['Replay', 'warn'] : map[st] || map.off;
    for (const id of ['#status', '#mstatus']) { const e = $(id); if (e) { e.className = 'status ' + cls; e.querySelector('span').textContent = txt; } }
  }
  setLoading(on, text = '') {
    const l = $('#loading');
    l.classList.toggle('on', on);
    l.querySelector('span').textContent = on ? `Lade ${text} …` : '';
  }
  setHistoryLoading(on) { $('#histLoad').classList.toggle('on', on); }
  /** Bleibender Hinweis mitten im Chart (z. B. ATAS zu), mit Knöpfen; null entfernt ihn. */
  chartNote(msg, buttons = []) {
    $('#chartNote')?.remove();
    if (!msg) return;
    const box = el(`<div id="chartNote" class="chart-note"><div>${esc(msg)}</div>${buttons.length ? `<div class="cn-btns">${buttons.map((b, i) => `<button class="tb" data-i="${i}">${esc(b[0])}</button>`).join('')}</div>` : ''}</div>`);
    box.querySelectorAll('[data-i]').forEach(b => b.onclick = () => buttons[+b.dataset.i][1]());
    ($(".chartwrap") || document.body).appendChild(box);
  }
  toast(msg, kind = 'info', ms = 4000) {
    const t = el(`<div class="toast ${kind}">${esc(msg)}</div>`);
    $('#toasts').appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, ms);
  }
  /** Vollbild-Chart: nur der Chart (Handy: ohne Kopf und Leiste unten; PC: ohne Seitenleisten) + Browser-Vollbild, wo möglich. */
  toggleFullscreen(on = !this.full) {
    this.full = on;
    document.body.classList.toggle('fullchart', on);
    try {
      if (on && document.fullscreenEnabled && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
      if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    } catch { /* iPhone: kein Browser-Vollbild, CSS reicht */ }
    $('#fullBtn').innerHTML = on ? ICON.fullExit : ICON.full;
    const mf = $('#mhFull'); if (mf) mf.innerHTML = on ? ICON.fullExit : ICON.full;
    setTimeout(() => { this.placePaneLegends(); this.app.overlay.requestUpdate?.(); }, 60);
  }

  // ================================================================ Zeichenleiste links
  renderTools() {
    const a = this.app, st = a.state;
    const tool = a.drawings?.tool || 'cursor';
    // Gruppen wie bei TradingView: der Knopf zeigt das zuletzt gewählte Werkzeug der Gruppe, der Pfeil rechts öffnet die Gruppe
    const NAME = Object.fromEntries(TOOLS);
    const pick = st.toolPick || {};
    const cell = (g, gi) => {
      const t = g.includes(tool) ? tool : (g.includes(pick[gi]) ? pick[gi] : g[0]);
      const tip = NAME[t] + (TOOL_KEYS[t] ? ` (${TOOL_KEYS[t]})` : '');
      return `<div class="tg"><button class="tool ${g.includes(tool) ? 'on' : ''}" data-tool="${t}" title="${esc(tip)}">${ICON[TOOL_ICON[t]]}</button>${g.length > 1 ? `<button class="tg-more" data-grp="${gi}" title="Weitere: ${esc(g.map(x => NAME[x]).join(', '))}">${ICON.chevR}</button>` : ''}</div>`;
    };
    let html = TOOL_GROUPS.map(cell).join('');
    html += '<div class="tsep"></div>';
    html += `<button class="tool ${st.magnet ? 'on' : ''}" data-tt="magnet" title="Magnet (an Kerzen einrasten)">${ICON.magnet}</button>`;
    html += `<button class="tool ${st.drawLock ? 'on' : ''}" data-tt="drawLock" title="Zeichnungen sperren">${st.drawLock ? ICON.lock : ICON.unlock}</button>`;
    html += `<button class="tool ${st.drawHide ? 'on' : ''}" data-tt="drawHide" title="Zeichnungen ausblenden">${st.drawHide ? ICON.eyeOff : ICON.eye}</button>`;
    html += `<button class="tool" data-tt="clear" title="Alle Zeichnungen löschen">${ICON.trash}</button>`;
    html += '<div class="tsep"></div>';
    html += `<button class="tool" data-tt="undo" title="Rückgängig (Strg+Z)">${ICON.undo}</button><button class="tool" data-tt="redo" title="Wiederholen (Strg+Y)">${ICON.redo}</button>`;
    html += `<button class="tool" data-tt="tree" title="Objektbaum: alle Indikatoren und Zeichnungen">${ICON.tree}</button>`;
    html += `<button class="tool ${toolFav.get().list.length ? 'fav-on' : ''}" data-tt="fav" title="Favoriten: Werkzeuge mit Stern stehen in einer eigenen Leiste im Chart – links oder rechts (wie bei TradingView)">${toolFav.get().list.length ? ICON.starFill : ICON.star}</button>`;
    const box = $('#tools');
    box.innerHTML = `<div class="tools-in">${html}</div>`;
    $$('[data-tool]', box).forEach(b => b.onclick = () => a.drawings.setTool(b.dataset.tool));
    $$('[data-grp]', box).forEach(b => b.onclick = (e) => { e.stopPropagation(); this.openToolGroup(+b.dataset.grp, b); });
    $$('[data-tt]', box).forEach(b => b.onclick = () => {
      const k = b.dataset.tt;
      if (k === 'clear') { if (a.drawings.items.length && confirm('Alle Zeichnungen für ' + a.state.base + ' löschen?')) a.drawings.clearAll(); return; }
      if (k === 'undo' || k === 'redo') { a.undo(k === 'redo'); return; }
      if (k === 'tree') { this.openObjects(); return; }
      if (k === 'fav') { this.openToolFav(b); return; }
      a.setState({ [k]: !st[k] }, { render: false });
      this.renderTools();
      a.drawings._changed(false);
    });
    this.renderFavBar();
  }
  // ================================================================ Favoriten der Zeichenwerkzeuge (ab 1.9.21, wie TradingView)
  /** Leiste im Chart mit den Werkzeugen mit Stern – links oder rechts (rechts: vor der Preisskala). */
  renderFavBar() {
    const bar = $('#favbar');
    if (!bar) return;
    const a = this.app, f = toolFav.get(), NAME = Object.fromEntries(TOOLS), tool = a.drawings?.tool || 'cursor';
    const list = f.list.filter(t => NAME[t] && TOOL_ICON[t]);
    if (!list.length || f.side === 'off') { bar.hidden = true; return; }
    bar.hidden = false;
    bar.className = 'favbar ' + (f.side === 'right' ? 'fav-r' : 'fav-l');   // (nicht „right“: so heißt die Seitenleiste)
    bar.innerHTML = `<button class="fav-h" data-favmenu title="Favoriten ändern · Leiste nach links oder rechts">${ICON.starFill}</button>`
      + list.map(t => `<button class="tool ${t === tool ? 'on' : ''}" data-ftool="${t}" title="${esc(NAME[t] + (TOOL_KEYS[t] ? ` (${TOOL_KEYS[t]})` : ''))}">${ICON[TOOL_ICON[t]]}</button>`).join('');
    $$('[data-ftool]', bar).forEach(b => b.onclick = () => this.pickTool(a.drawings.tool === b.dataset.ftool ? 'cursor' : b.dataset.ftool));
    $('[data-favmenu]', bar).onclick = (e) => { e.stopPropagation(); this.openToolFav(e.currentTarget); };
    this.placeFavBar();
  }
  placeFavBar() {
    const bar = $('#favbar');
    if (!bar || bar.hidden || !this.app.chart) return;
    try { bar.style.right = bar.classList.contains('fav-r') ? (this.app.chart.priceScale('right').width() + 8) + 'px' : ''; } catch { /* egal */ }
  }
  /** Zeile eines Werkzeugs mit Stern (Menü der Gruppe und Menü „Favoriten“). */
  toolRow(t, NAME) {
    const fav = toolFav.has(t);
    return `<div class="mi act ${t === this.app.drawings.tool ? 'on' : ''}" data-t="${t}">${ICON[TOOL_ICON[t]]}<span>${esc(NAME[t])}</span>${TOOL_KEYS[t] ? `<small class="muted">${TOOL_KEYS[t]}</small>` : ''}<button class="star ${fav ? 'on' : ''}" data-fav="${t}" title="${fav ? 'Stern entfernen' : 'Stern: in die Favoriten-Leiste'}">${fav ? ICON.starFill : ICON.star}</button></div>`;
  }
  /** Menü „Favoriten“: alle Werkzeuge mit Stern zum An- und Abwählen, dazu die Seite der Leiste. */
  openToolFav(anchor) {
    const NAME = Object.fromEntries(TOOLS);
    const draw = () => {
      const f = toolFav.get();
      return `${TOOLS.filter(([t]) => t !== 'cursor').map(([t]) => this.toolRow(t, NAME)).join('')}
        <div class="msep">Leiste mit den Favoriten</div>
        <div class="fav-side"><span class="fv-seg">${[['left', 'links'], ['right', 'rechts'], ['off', 'aus']].map(([k, l]) => `<button data-side="${k}" class="${f.side === k ? 'on' : ''}">${l}</button>`).join('')}</span><span>${f.list.length ? f.list.length + (f.list.length === 1 ? ' Werkzeug' : ' Werkzeuge') + ' mit Stern' : 'Stern anklicken, um ein Werkzeug aufzunehmen'}</span></div>`;
    };
    const box = el(`<div class="menu toolgrp toolfav">${draw()}</div>`);
    box.onclick = (e) => {
      const st = e.target.closest('[data-fav]'), sd = e.target.closest('[data-side]'), it = e.target.closest('[data-t]');
      if (st) { e.stopPropagation(); toolFav.toggle(st.dataset.fav); box.innerHTML = draw(); this.renderTools(); return; }
      if (sd) { e.stopPropagation(); toolFav.setSide(sd.dataset.side); box.innerHTML = draw(); this.renderFavBar(); return; }
      if (it) { this.closePop(); this.pickTool(it.dataset.t); }
    };
    this.pop(anchor, box, { side: 'right', title: 'Favoriten der Zeichenwerkzeuge' });
  }
  /** Gruppe der Werkzeugleiste aufklappen (wie TradingView). */
  openToolGroup(gi, anchor) {
    const a = this.app, g = TOOL_GROUPS[gi];
    if (!g) return;
    const NAME = Object.fromEntries(TOOLS);
    const box = el(`<div class="menu toolgrp">${g.map(t => this.toolRow(t, NAME)).join('')}</div>`);
    let close = null;
    box.onclick = (e) => {
      // Stern (ab 1.9.21): Werkzeug in die Favoriten-Leiste aufnehmen oder herausnehmen – das Menü bleibt offen
      const fv = e.target.closest('[data-fav]');
      if (fv) { e.stopPropagation(); toolFav.toggle(fv.dataset.fav); box.innerHTML = g.map(t => this.toolRow(t, NAME)).join(''); this.renderTools(); return; }
      const it = e.target.closest('[data-t]');
      if (!it) return;
      this.closePop(); close?.();
      this.pickTool(it.dataset.t);
    };
    close = this.pop(anchor, box, { side: 'right', title: 'Werkzeuge' });
  }
  /** Werkzeug wählen und als sichtbares Werkzeug seiner Gruppe merken. */
  pickTool(t) {
    const a = this.app, st = a.state;
    const gi = TOOL_GROUPS.findIndex(g => g.includes(t));
    if (gi >= 0 && TOOL_GROUPS[gi].length > 1) { st.toolPick = { ...(st.toolPick || {}), [gi]: t }; a._save(); }
    a.drawings.setTool(t);
    this.renderTools();
  }
  onTool(t) {
    this.drawLayer.classList.toggle('on', t !== 'cursor');
    $$('#tools [data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
    $$('#favbar [data-ftool]').forEach(b => b.classList.toggle('on', b.dataset.ftool === t));
    if (t !== 'cursor' && !$(`#tools [data-tool="${t}"]`)) this.renderTools();
    if (t === 'channel') this.toast(this.mobile ? 'Tippe Start und Ende der Linie, dann die Breite des Kanals' : 'Klick: Start, Ende der Linie, dann Breite des Kanals', 'info', 2600);
    else if (t === 'note') this.toast(this.mobile ? 'Tippe auf die Stelle, dann wohin die Notiz soll' : 'Klick auf die Stelle, dann wohin die Notiz soll', 'info', 2200);
    else if (this.mobile && t !== 'cursor') this.toast(['hline', 'hray', 'vline', 'text', 'long', 'short', 'avwap'].includes(t) ? 'Tippe auf den Chart' : t === 'alert' ? 'Tippe auf den Preis für den Alarm' : 'Tippe Startpunkt, dann Endpunkt', 'info', 1800);
  }
  onDrawingSelect(sel) {
    const bar = $('#selbar');
    if (!sel) { bar.classList.remove('on'); bar.innerHTML = ''; return; }
    // Alarm: die Leiste hat viele Knöpfe mit Text – am Handy bricht sie in zwei Zeilen um, statt die Knöpfe zusammenzuschieben
    bar.classList.toggle('wrap', sel.type === 'alert');
    const isPos = sel.type === 'long' || sel.type === 'short' || ['measure', 'prange', 'drange'].includes(sel.type);
    const ck = sel.type === 'note' ? 'bg' : 'color';
    if (sel.type === 'alert' || sel.type === 'ftpo') { this._selbarSpecial(bar, sel); return; }
    bar.innerHTML = (isPos ? '' : COLORS.map(c => `<button class="sw ${sel[ck] === c ? 'on' : ''}" data-c="${c}" style="--c:${c}"></button>`).join('') + (sel.type === 'note' || sel.type === 'text' ? '' : '<span class="vsep"></span>' +
      [1, 2, 3].map(w => `<button class="wbtn ${sel.width === w ? 'on' : ''}" data-w="${w}"><i style="height:${w}px"></i></button>`).join(''))) +
      (sel.type === 'fib' ? `<button class="tb ${sel.ext ? 'on' : ''}" data-ext="1" title="nach rechts verlängern">→</button>` : '') +
      (sel.type === 'long' || sel.type === 'short' ? ['tc', 'sc'].map(k => `<button class="tb pc" data-pc="${k}" title="Farbe ${k === 'tc' ? 'Ziel' : 'Stop'} ändern"><i style="--c:${splitColor(sel[k] || POS_COLORS[k]).hex}"></i>${k === 'tc' ? 'Ziel' : 'Stop'}</button>`).join('') : '') +
      (sel.type === 'avwap' ? `<span class="vsep"></span><button class="tb" data-bands="1" title="Bänder: aus / ±1σ / ±1σ ±2σ / ±1σ ±2σ ±3σ">σ ${['aus', '1', '1 2', '1 2 3'][sel.bands || 0]}</button><button class="tb" data-src="1" title="Quelle">${(sel.src || 'hlc3').toUpperCase()}</button>` : '') +
      (LINKABLE.has(sel.type) ? `<span class="vsep"></span><button class="tb icon ${this.app.objAlerts.ofDrawing(sel) ? 'on' : ''}" data-bell="1" title="${this.app.objAlerts.ofDrawing(sel) ? 'Alarm dieser Linie entfernen' : 'Alarm auf diese Linie – er wandert mit ihr mit'}">${ICON.alert}</button>` : '') +
      `<span class="vsep"></span><button class="tb icon" data-set="1" title="Einstellungen (auch Rechtsklick / Doppelklick)">${ICON.gear}</button><button class="tb icon" data-del="1" title="Löschen">${ICON.trash}</button>`;
    bar.classList.add('on');
    const d = this.app.drawings;
    $('[data-bell]', bar)?.addEventListener('click', () => { this._lineAlarmItem(sel).act(); this.onDrawingSelect(sel); });
    $('[data-set]', bar).onclick = () => this.openDrawingSettings(sel);
    $$('[data-c]', bar).forEach(b => b.onclick = () => { sel[ck] = b.dataset.c; if (ck === 'bg') sel.color = ['#ffffff', '#f0a93b'].includes(b.dataset.c) ? '#131722' : '#ffffff'; d._changed(); this.onDrawingSelect(sel); });
    $$('[data-w]', bar).forEach(b => b.onclick = () => { sel.width = +b.dataset.w; d._changed(); });
    $('[data-ext]', bar)?.addEventListener('click', () => { sel.ext = !sel.ext; d._changed(); });
    $$('[data-pc]', bar).forEach(b => b.onclick = () => { const k = b.dataset.pc; this.openColorPicker(b, sel[k] || POS_COLORS[k], (c) => { sel[k] = c; d._changed(); $('i', b).style.setProperty('--c', splitColor(c).hex); }); });
    $('[data-bands]', bar)?.addEventListener('click', () => { sel.bands = ((sel.bands || 0) + 1) % 4; d._changed(); });
    $('[data-src]', bar)?.addEventListener('click', () => { const l = ['hlc3', 'ohlc4', 'close']; sel.src = l[(l.indexOf(sel.src || 'hlc3') + 1) % l.length]; d._changed(); });
    $('[data-del]', bar).onclick = () => d.remove(sel);
  }

  /** Auswahlleiste für Alarm-Linien und Fixed Range TPO. */
  _selbarSpecial(bar, sel) {
    const d = this.app.drawings;
    if (sel.type === 'alert') {
      const cond = ALERT_CONDS.find(c => c[0] === (sel.cond || 'cross')) || ALERT_CONDS[0];
      bar.innerHTML = `<span class="sb-t" ${sel.link ? 'title="Der Alarm hängt an einer Linie und wandert mit ihr mit"' : ''}>🔔 ${esc(this.app.fmt(sel.pts[0].p))}${sel.link ? ' · ' + esc(sel.link.k === 'ind' ? sel.link.label : 'Linie') : ''}</span><button class="tb" data-cond="1" title="Bedingung">${cond[1]}</button>` +
        `<button class="tb ${sel.rep ? 'on' : ''}" data-rep="1" title="${sel.rep ? `Dauerhaft: klingelt bei jeder neuen Berührung, frühestens wieder nach ${esc(repeatText())} – klicken: nur einmal` : 'Klingelt nur einmal und ist dann aus – klicken: dauerhaft (bei jeder neuen Berührung)'}">${sel.rep ? 'dauerhaft' : 'einmal'}</button>` +
        (sel.fired ? `<button class="tb" data-arm="1" title="Wieder scharf schalten">wieder aktivieren</button>` : '') +
        `<button class="tb" data-note="1" title="Notiz">Notiz</button><button class="tb" data-list="1">alle Alarme</button><span class="vsep"></span><button class="tb icon" data-set="1" title="Einstellungen">${ICON.gear}</button><button class="tb icon" data-del="1" title="Löschen">${ICON.trash}</button>`;
      $('[data-cond]', bar).onclick = () => { const k = ALERT_CONDS.findIndex(c => c[0] === (sel.cond || 'cross')); sel.cond = ALERT_CONDS[(k + 1) % ALERT_CONDS.length][0]; d.rearm(sel); d._changed(); };
      $('[data-arm]', bar)?.addEventListener('click', () => { d.rearm(sel); d._changed(); });
      $('[data-rep]', bar).onclick = () => this.setAlarmRepeat(sel.id, !sel.rep);
      $('[data-note]', bar).onclick = () => { const t = prompt('Notiz zum Alarm', sel.note || ''); if (t != null) { sel.note = t.trim(); d._changed(); } };
      $('[data-list]', bar).onclick = () => this.openAlerts();
    } else {
      bar.innerHTML = `<span class="sb-t">TPO</span><button class="tb" data-mode="1" title="Darstellung">${sel.mode === 'blocks' ? 'Blöcke' : 'Buchstaben'}</button>` +
        `<button class="tb" data-block="1" title="Zeit pro Buchstabe">${sel.block || '30m'}</button><button class="tb" data-va="1" title="Value Area">VA ${sel.vaPct || 68} %</button>` +
        `<button class="tb ${sel.clip ? 'on' : ''}" data-clip="1" title="Nur im gezogenen Preisbereich zählen">Preisbereich</button><span class="vsep"></span><button class="tb icon" data-set="1" title="Einstellungen">${ICON.gear}</button><button class="tb icon" data-del="1" title="Löschen">${ICON.trash}</button>`;
      $('[data-mode]', bar).onclick = () => { sel.mode = sel.mode === 'blocks' ? 'letters' : 'blocks'; d._changed(); };
      $('[data-block]', bar).onclick = () => { const l = ['5m', '15m', '30m', '1h']; sel.block = l[(l.indexOf(sel.block || '30m') + 1) % l.length]; d._changed(); this.app.ensureNeeds(); };
      $('[data-va]', bar).onclick = () => { const l = [68, 70, 80]; sel.vaPct = l[(l.indexOf(sel.vaPct || 68) + 1) % l.length]; d._changed(); };
      $('[data-clip]', bar).onclick = () => { sel.clip = !sel.clip; d._changed(); };
    }
    $('[data-del]', bar).onclick = () => d.remove(sel);
    $('[data-set]', bar).onclick = () => this.openDrawingSettings(sel);
    bar.classList.add('on');
  }

  // ================================================================ Rechtsklick-Menüs (wie TradingView / ATAS)
  /** Kontextmenü an der Mausposition. items: { label, icon, act, danger, hint } oder 'sep'. */
  ctxMenu(x, y, items) {
    this.closePop();
    const box = el(`<div class="pop ctxmenu"><div class="menu">${items.map((it, i) => it === 'sep' ? '<div class="msep"></div>'
      : `<div class="mi act ${it.danger ? 'danger' : ''}" data-i="${i}">${it.icon ? ICON[it.icon] || '' : '<i class="noico"></i>'}<span>${esc(it.label)}</span>${it.hint ? `<small class="muted">${esc(it.hint)}</small>` : ''}</div>`).join('')}</div></div>`);
    $('#pop').appendChild(box);
    const w = box.offsetWidth, h = box.offsetHeight;
    box.style.left = Math.max(4, Math.min(x, window.innerWidth - w - 4)) + 'px';
    box.style.top = Math.max(4, Math.min(y, window.innerHeight - h - 4)) + 'px';
    box.addEventListener('contextmenu', (e) => e.preventDefault());
    box.onclick = (e) => {
      const it = e.target.closest('[data-i]');
      if (!it) return;
      this.closePop();
      items[+it.dataset.i].act?.();
    };
    const off = () => { this.closePop(); window.removeEventListener('wheel', off); window.removeEventListener('resize', off); window.removeEventListener('keydown', esc1); };
    const esc1 = (e) => { if (e.key === 'Escape') off(); };
    window.addEventListener('wheel', off, { once: true, passive: true });
    window.addEventListener('resize', off, { once: true });
    window.addEventListener('keydown', esc1);
  }
  // ================================================================ Ebenen und Objektbaum
  /** Ebenen-Menü: Gruppen von Indikatoren mit einem Tipp ein/aus, Fokus, Zeichnungen, Objektbaum. */
  openLayers(anchor) {
    const a = this.app, st = a.state;
    const box = el(`<div class="menu wide layers"></div>`);
    const draw = () => {
      const rows = LAYERS.map(([k, name, types]) => {
        const inds = st.indicators.filter(i => types.includes(i.type));
        const on = inds.some(i => i.visible);
        return inds.length ? `<div class="mi lay" data-layer="${k}"><span>${name}</span><small class="muted">${inds.length}</small><i class="sw-t ${on ? 'on' : ''}"></i></div>` : '';
      }).join('');
      box.innerHTML = `${rows}
        <div class="mi lay" data-layer="draw"><span>Zeichnungen</span><small class="muted">${a.drawings.items.length}</small><i class="sw-t ${st.drawHide ? '' : 'on'}"></i></div>
        <div class="msep"></div>
        <div class="mi act" data-act="focus">${ICON.focus}<span>${a.focus ? 'Fokus beenden' : 'Fokus: nur Kerzen'} <small class="muted">Alt+K</small></span></div>
        <div class="mi act" data-act="tree">${ICON.tree}<span>Objektbaum …</span></div>
        <div class="mi act" data-act="range">${ICON.layers}<span>Level nur in Kursnähe: ${+st.display.levelRange > 0 ? '± ' + st.display.levelRange + ' %' : 'aus'}</span></div>`;
    };
    draw();
    box.onclick = (e) => {
      const l = e.target.closest('[data-layer]'), act = e.target.closest('[data-act]')?.dataset.act;
      if (l) {
        const k = l.dataset.layer;
        if (k === 'draw') { a.setState({ drawHide: !st.drawHide }, { render: false }); this.renderTools(); a.drawings._changed(false); }
        else {
          const types = LAYERS.find(x => x[0] === k)[2];
          const inds = st.indicators.filter(i => types.includes(i.type));
          const on = !inds.some(i => i.visible);
          for (const i of inds) i.visible = on;
          a.afterIndicatorChange(true);
        }
        draw();
        return;
      }
      if (act === 'focus') { this.closePop(); this.closeTopModal(); a.toggleFocus(); }
      if (act === 'tree') { this.closePop(); this.closeTopModal(); this.openObjects(); }
      if (act === 'range') {
        const steps = [0, 2, 3, 5, 10];
        const cur = +st.display.levelRange || 0;
        st.display = { ...st.display, levelRange: steps[(steps.indexOf(cur) + 1) % steps.length] || 0 };
        a._save(); a.recompute(true); draw();
      }
    };
    if (this.mobile) { const close = this.modal('Ebenen', box); box.addEventListener('click', (e) => { if (e.target.closest('[data-act="focus"],[data-act="tree"]')) close(); }); }
    else this.pop(anchor, box);
  }
  /** Objektbaum wie TradingView: alle Indikatoren und Zeichnungen – ein/aus, sperren, Einstellungen, löschen. */
  openObjects() {
    const a = this.app, st = a.state, d = a.drawings;
    const NAME = Object.fromEntries(TOOLS);
    const body = el(`<div class="setdlg objtree"></div>`);
    const draw = () => {
      const inds = st.indicators.map(i => `<div class="ot-row" data-uid="${i.uid}"><button class="tb icon sm" data-oi="vis" title="ein/aus">${i.visible ? ICON.eye : ICON.eyeOff}</button><span class="ot-n ${i.visible ? '' : 'off'}">${esc(TYPES[i.type]?.title?.(i.s, a.titleCtx()) || TYPES[i.type]?.name || i.type)}</span><button class="tb icon sm" data-oi="set" title="Einstellungen">${ICON.gear}</button><button class="tb icon sm" data-oi="del" title="Entfernen">${ICON.trash}</button></div>`).join('');
      const items = d.items.map((it, k) => `<div class="ot-row" data-k="${k}"><button class="tb icon sm" data-od="vis" title="ein/aus">${it.hidden ? ICON.eyeOff : ICON.eye}</button><button class="tb icon sm" data-od="lock" title="sperren">${it.locked ? ICON.lock : ICON.unlock}</button><span class="ot-n ${it.hidden ? 'off' : ''}"><i class="ot-c" style="background:${cssColor((it.type === 'note' ? it.bg : it.color) || '#787b86')}"></i>${esc(NAME[it.type] || it.type)} <small class="muted">${it.type === 'text' || it.type === 'note' ? esc(it.text || '') : it.type === 'vline' ? '' : a.fmt(it.pts[0].p)}${it.label ? ' · ' + esc(it.label) : ''}${it.vis ? ' · nur manche Zeiteinheiten' : ''}</small></span><button class="tb icon sm" data-od="set" title="Einstellungen">${ICON.gear}</button><button class="tb icon sm" data-od="del" title="Löschen">${ICON.trash}</button></div>`).join('');
      body.innerHTML = `<div class="f-sec">Indikatoren (${st.indicators.length})</div>${inds || '<div class="muted pad">keine</div>'}
        <div class="f-sec">Zeichnungen ${esc(st.base)} (${d.items.length})</div>${items || '<div class="muted pad">keine</div>'}
        <div class="dlg-foot"><button class="tb" data-all="show">alle zeigen</button><button class="tb" data-all="hide">alle ausblenden</button><button class="tb danger" data-all="del">alle Zeichnungen löschen</button><div class="grow"></div><button class="tb primary" data-all="ok">Fertig</button></div>`;
    };
    draw();
    const close = this.modal('Objektbaum', body, { wide: true });
    body.onclick = (e) => {
      const b = e.target.closest('[data-oi],[data-od],[data-all]');
      if (!b) return;
      const row = b.closest('.ot-row');
      if (b.dataset.oi) {
        const uid = row.dataset.uid;
        if (b.dataset.oi === 'vis') a.toggleIndicator(uid);
        if (b.dataset.oi === 'set') { close(); this.openIndicatorSettings(uid); return; }
        if (b.dataset.oi === 'del') a.removeIndicator(uid);
      } else if (b.dataset.od) {
        const it = d.items[+row.dataset.k];
        if (!it) return;
        if (b.dataset.od === 'vis') { it.hidden = !it.hidden; d._changed(); }
        if (b.dataset.od === 'lock') { it.locked = !it.locked; d._changed(); }
        if (b.dataset.od === 'set') { close(); this.openDrawingSettings(it); return; }
        if (b.dataset.od === 'del') d.remove(it);
      } else {
        const v = b.dataset.all;
        if (v === 'ok') { close(); return; }
        if (v === 'show' || v === 'hide') { for (const it of d.items) it.hidden = v === 'hide'; d._changed(); }
        if (v === 'del' && d.items.length && confirm(`Alle ${d.items.length} Zeichnungen auf ${st.base} löschen?`)) d.clearAll();
      }
      draw();
    };
  }

  /** Rechtsklick auf eine Zeichnung. */
  openDrawingMenu(it, x, y) {
    const d = this.app.drawings;
    const items = [
      { label: 'Einstellungen …', icon: 'gear', act: () => this.openDrawingSettings(it) },
      { label: 'Klonen', icon: 'copy', act: () => d.clone(it) },
      { label: it.locked ? 'Entsperren' : 'Sperren', icon: it.locked ? 'unlock' : 'lock', act: () => { it.locked = !it.locked; d._changed(); } },
    ];
    if (it.type === 'alert') items.push({ label: 'Alle Alarme …', icon: 'alert', act: () => this.openAlerts() });
    // Alarm an diese Linie hängen: er wandert mit ihr mit (Trendlinie und Strahl laufen dafür nach rechts weiter)
    if (LINKABLE.has(it.type)) items.push(this._lineAlarmItem(it));
    items.push('sep', { label: 'Löschen', icon: 'trash', danger: true, hint: 'Entf', act: () => d.remove(it) });
    this.ctxMenu(x, y, items);
  }
  /** Menü-Eintrag „Alarm auf diese Linie“ bzw. – wenn schon einer dranhängt – „Alarm dieser Linie entfernen“. */
  _lineAlarmItem(it) {
    const a = this.app, oa = a.objAlerts, has = oa.ofDrawing(it);
    if (has) return { label: 'Alarm dieser Linie entfernen', icon: 'alert', act: () => { a.drawings.remove(has); this.toast('Alarm entfernt', 'info', 1500); } };
    return { label: 'Alarm auf diese Linie (wandert mit)', icon: 'alert', act: () => this.addLineAlarm(oa.targets().find(t => t.k === 'draw' && t.id === it.id && !t.part)) };
  }
  /** Scharfen Alarm an dieser Linie (target aus objAlerts.targets()) wieder entfernen. */
  removeLineAlarm(target) {
    const a = this.app, it = a.objAlerts.activeOn(target);
    if (!it) return false;
    a.drawings.remove(it);
    this.toast(`Alarm auf ${target.name} entfernt`, 'info', 1800);
    if (a.state.rightOpen && a.state.rightPanel === 'alerts' && !this.mobile) { this._apSig = ''; this.renderAlertsPanel(); }
    this.renderAlertCount?.();
    return true;
  }
  /** Alarm an eine Zeichnung oder Indikator-Linie hängen (target aus objAlerts.targets()) und kurz melden. */
  addLineAlarm(target) {
    const a = this.app;
    if (!target) { this.toast('An dieser Stelle läuft die Linie nicht weiter (Strahl nach links?) – dort ist kein Alarm möglich', 'error', 4000); return null; }
    if (a.objAlerts.activeOn(target)) { this.toast(`An ${target.name} hängt schon ein Alarm`, 'info', 2500); return null; }
    a.alerts.askPermission();
    const it = a.objAlerts.add(target);
    if (!it) { this.toast('Alarm konnte nicht gesetzt werden', 'error'); return null; }
    this.toast(`🔔 Alarm auf ${target.name}: jetzt bei ${a.fmt(it.pts[0].p)}, wandert mit`, 'info', 3000);
    // Wächter auf dem VPS noch mit einer Version vor 1.9.11: er kennt Linien erst nach einem Neuladen (einmal je Sitzung sagen)
    const old = a.remoteWatch?.watcherOlder?.('1.9.11');
    if (old && !this._wOldHint) {
      this._wOldHint = true;
      this.toast(`Wächter auf dem VPS läuft noch mit Version ${old}: dort einmal neu laden (F5), dann rechnet er Linien selbst mit. Bis dahin nimmt er den zuletzt gemeldeten Stand.`, 'info', 12000);
    }
    if (a.state.rightOpen && a.state.rightPanel === 'alerts' && !this.mobile) { this._apSig = ''; this.renderAlertsPanel(); }
    this.renderAlertCount?.();
    return it;
  }
  /** Auswahl „Alarm auf Linie“: alle Zeichnungen und Indikator-Linien des Charts mit ihrem aktuellen Stand. */
  openLineAlarmPicker() {
    const a = this.app, oa = a.objAlerts;
    const list = oa.targets();
    const last = a.bars[a.bars.length - 1]?.c;
    const row = (t, i) => {
      const d = last > 0 ? (t.p / last - 1) * 100 : null;
      return `<button class="la-row ${t.has ? 'has' : ''}" data-i="${i}"><span class="la-n"><b>${esc(t.name)}</b><small>${esc(t.sub || '')}</small></span><span class="la-p">${esc(a.fmt(t.p))}${d != null ? `<small>${d >= 0 ? '+' : '−'}${nf(2).format(Math.abs(d))} %</small>` : ''}</span><span class="la-b" title="${t.has ? 'Hier hängt schon ein Alarm – antippen entfernt ihn' : ''}">${t.has ? '🔔' : ''}</span></button>`;
    };
    const draws = list.map((t, i) => [t, i]).filter(([t]) => t.k === 'draw'), inds = list.map((t, i) => [t, i]).filter(([t]) => t.k === 'ind').sort((x, y) => y[0].p - x[0].p);
    const body = el(`<div class="setdlg ladlg">
      <div class="info-box">Der Alarm hängt an der Linie und wandert mit ihr mit. Er meldet sich, wenn der Kurs sie kreuzt – mit Wecker und Handy-Nachricht wie jeder Alarm. Linien mit 🔔 haben schon einen: antippen entfernt ihn.</div>
      ${draws.length ? `<div class="wl-sec">Zeichnungen</div><div class="la-list">${draws.map(([t, i]) => row(t, i)).join('')}</div>` : ''}
      ${inds.length ? `<div class="wl-sec">Linien der Indikatoren</div><div class="la-list">${inds.map(([t, i]) => row(t, i)).join('')}</div>` : ''}
      ${list.length ? '' : '<div class="muted pad">In diesem Chart gibt es gerade keine Linie, an die ein Alarm passt. Zeichne eine Trendlinie oder füge einen Indikator mit Linien hinzu (z. B. VWAP mit VAH / VAL).</div>'}
      <div class="dlg-foot"><div class="grow"></div><button class="tb primary" id="laOk">Fertig</button></div></div>`);
    const close = this.modal('Alarm auf Linie · ' + a.market.ticker(a.state.base), body);
    $('#laOk', body).onclick = close;
    $$('.la-row', body).forEach(b => b.onclick = () => {
      const t = list[+b.dataset.i];
      if (!t) return;
      if (t.has ? this.removeLineAlarm(t) : this.addLineAlarm(t)) close();
    });
  }
  /** Rechtsklick in den Chart: Chart-Einstellungen, Linie/Alarm am Preis, Trader, Ansicht. at = Stelle im Chart (CSS-Pixel). */
  openChartMenu(x, y, price, at = null) {
    const a = this.app, d = a.drawings, st = a.state;
    const p = price > 0 ? price : null;
    const ps = p ? a.fmt(p) : '';
    const items = [
      { label: 'Chart-Einstellungen (Farben, Kerzen) …', icon: 'candles', act: () => this.openChartSettings() },
      { label: 'Einstellungen (Session, TPO, Zeitzone) …', icon: 'gear', act: () => this.openSettings() },
      { label: 'Indikatoren …', icon: 'fx', hint: '/', act: () => this.openIndicatorDialog() },
      { label: 'Vorlagen …', icon: 'grid', act: () => this.openTemplateSheet() },
      { label: 'Objektbaum …', icon: 'tree', act: () => this.openObjects() },
      { label: 'Journal …', icon: 'trade', act: () => a.journal?.open() },
    ];
    if (p) {
      items.push('sep',
        { label: `Horizontale Linie bei ${ps}`, icon: 'hline', act: () => d.addAt('hline', p) },
        { label: `Alarm bei ${ps}`, icon: 'alert', act: () => d.addAt('alert', p) });
      // Indikator-Linien unter dem Mauszeiger: Alarm, der an der Linie hängt und mit ihr mitwandert
      for (const t of at ? a.objAlerts.near(at.x, at.y) : []) {
        items.push(t.has ? { label: `Alarm auf ${t.name} entfernen`, icon: 'alert', act: () => this.removeLineAlarm(t) }
          : { label: `Alarm auf ${t.name} (wandert mit)`, icon: 'alert', act: () => this.addLineAlarm(t) });
      }
      items.push({ label: 'Alarm auf eine Linie …', icon: 'alert', act: () => this.openLineAlarmPicker() });
      if (a.trader?.open) {
        const T = a.trader;
        items.push(
          { label: `Trader: Entry ${ps}`, icon: 'trade', act: () => T.dragLine('entry', p, true) },
          { label: `Trader: Stop ${ps}`, icon: 'trade', act: () => T.dragLine('stop', p, true) },
          { label: `Trader: Ziel ${ps}`, icon: 'trade', act: () => T.dragLine('target', p, true) });
      }
      items.push({ label: `Preis kopieren (${ps})`, icon: 'copy', act: () => { navigator.clipboard?.writeText(String(+p.toFixed(a.priceDec))).then(() => this.toast('Preis kopiert', 'info', 1500)).catch(() => {}); } });
    }
    items.push('sep',
      { label: 'Rückgängig', icon: 'undo', hint: 'Strg+Z', act: () => a.undo() },
      { label: a.focus ? 'Fokus beenden' : 'Fokus: nur Kerzen', icon: 'focus', hint: 'Alt+K', act: () => a.toggleFocus() },
      { label: 'Ansicht zurücksetzen', icon: 'reset', act: () => { a.chart.priceScale('right').setAutoScale(true); a.chart.timeScale().scrollToRealTime(); } },
      { label: st.drawHide ? 'Zeichnungen einblenden' : 'Zeichnungen ausblenden', icon: st.drawHide ? 'eye' : 'eyeOff', act: () => { a.setState({ drawHide: !st.drawHide }, { render: false }); this.renderTools(); d._changed(false); } });
    if (d.items.length) items.push({ label: `Alle Zeichnungen löschen (${d.items.length}) …`, icon: 'trash', danger: true, act: () => { if (confirm(`Alle ${d.items.length} Zeichnungen auf ${st.base} löschen?`)) d.clearAll(); } });
    this.ctxMenu(x, y, items);
  }

  /** Einstellungen einer Zeichnung wie in TradingView: außen (Rand) und innen (Hintergrund) je Farbe mit Deckkraft,
   *  Text, Koordinaten; unten „Vorlage“: als Standard für neue Zeichnungen speichern, eigene Vorlagen, Werkseinstellung. */
  openDrawingSettings(it) {
    const a = this.app, d = a.drawings, ty = it.type, st = a.state;
    const NAME = Object.fromEntries(TOOLS);
    const isLine = LINE_TYPES.has(ty), isPos = ty === 'long' || ty === 'short', isRange = ['measure', 'prange', 'drange'].includes(ty);
    const one = ['hline', 'hray', 'vline', 'text', 'avwap', 'alert'].includes(ty);
    const keys = STYLE_KEYS[ty] || [];
    const FACTORY = {
      color: ty === 'hline' || ty === 'hray' ? '#7c3aed' : ty === 'alert' || ty === 'ftpo' ? '#131722' : ty === 'text' ? (a.theme.dark ? '#e8e6e1' : '#131722') : ty === 'note' ? '#ffffff' : '#2962ff',
      width: ty === 'alert' || ty === 'ftpo' ? 1 : 2, dash: 'solid', ext: false, extL: false, axis: true, bgOn: ty !== 'text', bg: ty === 'note' ? '#2962ff' : null, mid: true,
      fs: 13, bdOn: false, bd: '#787b86', src: 'hlc3', bands: 1, cond: 'cross', mode: ty === 'ftpo' ? 'letters' : 'volume', block: '30m', vaPct: 68, clip: false, rows: 0, wf: 0.4,
      tc: POS_COLORS.tc, sc: POS_COLORS.sc,
    };
    const hexOf = (c) => splitColor(c || '#2962ff').hex;
    const read = () => ({
      color: it.color || FACTORY.color, width: it.width || 1, dash: it.dash || 'solid', label: it.label || '',
      bgOn: ty === 'text' ? !!it.bgOn : it.bgOn !== false, bg: it.bg || (ty === 'text' ? (a.theme.dark ? '#2a2e39' : '#f0f3fa') : ty === 'note' ? '#2962ff' : joinColor(hexOf(it.color), ty === 'channel' ? 0.12 : it.fillA ?? 0.14)),
      mid: it.mid !== false, vMin: it.vis?.min !== false, vHour: it.vis?.hour !== false, vDay: it.vis?.day !== false, vWeek: it.vis?.week !== false,
      ext: !!it.ext, extL: !!it.extL, axis: it.axis !== false, text: it.text || '', fs: it.fs || 13, bdOn: !!it.bdOn, bd: it.bd || '#787b86', locked: !!it.locked,
      src: it.src || 'hlc3', bands: it.bands ?? 1, cond: it.cond || 'cross', note: it.note || '',
      tc: it.tc || POS_COLORS.tc, sc: it.sc || POS_COLORS.sc,
      mode: it.mode || FACTORY.mode, block: it.block || '30m', vaPct: it.vaPct || 68, clip: !!it.clip, rows: it.rows || 0, wf: it.wf || 0.4,
      p0: +(+it.pts[0].p).toFixed(a.priceDec), p1: +(+it.pts[1].p).toFixed(a.priceDec), stop: it.stop != null ? +(+it.stop).toFixed(a.priceDec) : 0, target: it.target != null ? +(+it.target).toFixed(a.priceDec) : 0,
    });
    let cur = read();
    const step = Math.pow(10, -a.priceDec);
    const schema = [];
    // außen: Linie bzw. Rand
    if (!isPos && !isRange) {
      schema.push({ sec: ty === 'rect' || ty === 'channel' ? 'Außen (Rand)' : ty === 'text' || ty === 'note' ? 'Text' : 'Linie' });
      schema.push({ k: 'color', label: ty === 'rect' || ty === 'channel' ? 'Farbe Linien' : ty === 'note' ? 'Textfarbe' : 'Farbe', t: 'color' });
      if (isLine || ['avwap', 'alert'].includes(ty)) schema.push({ k: 'width', label: ty === 'rect' ? 'Randbreite' : 'Linienbreite', t: 'width' });
      if (isLine) schema.push({ k: 'dash', label: 'Linienart', t: 'select', opts: [['solid', 'durchgezogen'], ['dashed', 'gestrichelt'], ['dotted', 'gepunktet']] });
    }
    if (ty === 'text' || ty === 'note') schema.push({ k: 'text', label: ty === 'note' ? 'Text („ | “ = neue Zeile)' : 'Text', t: 'text' }, { k: 'fs', label: 'Schriftgröße', t: 'int', min: 8, max: 48 });
    // innen: Hintergrund
    if (ty === 'rect' || ty === 'text' || ty === 'channel') {
      schema.push({ sec: ty === 'text' ? 'Hintergrund und Rahmen' : 'Innen (Hintergrund)' });
      schema.push({ k: 'bgOn', label: 'Hintergrund', t: 'bool', color: 'bg' });
      if (ty === 'text') schema.push({ k: 'bdOn', label: 'Rahmen', t: 'bool', color: 'bd' });
    }
    if (ty === 'note') schema.push({ sec: 'Sprechblase' }, { k: 'bg', label: 'Hintergrund', t: 'color' }, { k: 'bdOn', label: 'Rahmen', t: 'bool', color: 'bd' });
    if (ty === 'trend' || ty === 'fib' || ty === 'ray' || ty === 'hline' || ty === 'hray' || isLine) schema.push({ sec: 'Weitere' });
    if (ty === 'channel') schema.push({ k: 'mid', label: 'Mittellinie (gestrichelt)', t: 'bool' });
    if (ty === 'trend' || ty === 'fib' || ty === 'channel') schema.push({ k: 'ext', label: 'nach rechts verlängern', t: 'bool' });
    if (ty === 'trend' || ty === 'ray' || ty === 'channel') schema.push({ k: 'extL', label: 'nach links verlängern', t: 'bool' });
    if (ty === 'hline' || ty === 'hray') schema.push({ k: 'axis', label: 'Preis auf der Skala zeigen', t: 'bool' });
    if (isLine) schema.push({ k: 'label', label: 'Beschriftung', t: 'text' });
    if (ty === 'avwap') schema.push({ sec: 'Anchored VWAP' }, { k: 'src', label: 'Quelle', t: 'select', opts: [['hlc3', 'HLC3'], ['ohlc4', 'OHLC4'], ['close', 'Close']] }, { k: 'bands', label: 'Bänder', t: 'select', opts: [[0, 'aus'], [1, '±1σ'], [2, '±1σ ±2σ'], [3, '±1σ ±2σ ±3σ']] });
    if (ty === 'alert') schema.push({ sec: 'Alarm' }, { k: 'cond', label: 'Bedingung', t: 'select', opts: ALERT_CONDS.map(c => [c[0], c[1]]) }, { k: 'note', label: 'Notiz', t: 'text' });
    if (ty === 'ftpo') schema.push({ sec: 'TPO' }, { k: 'mode', label: 'Darstellung', t: 'select', opts: [['letters', 'Buchstaben'], ['blocks', 'Blöcke']] }, { k: 'block', label: 'Zeit pro Buchstabe', t: 'select', opts: [['5m', '5 Min.'], ['15m', '15 Min.'], ['30m', '30 Min.'], ['1h', '1 Std.']] }, { k: 'vaPct', label: 'Value Area %', t: 'select', opts: [[68, '68 %'], [70, '70 %'], [80, '80 %']] }, { k: 'clip', label: 'Nur im gezogenen Preisbereich zählen', t: 'bool' });
    if (ty === 'fvp') schema.push({ sec: 'Volume Profile' }, { k: 'mode', label: 'Anzeige', t: 'select', opts: [['volume', 'Volumen'], ['bidask', 'Kauf / Verkauf'], ['delta', 'Delta']] }, { k: 'rows', label: 'Zeilenhöhe (0 = automatisch)', t: 'num', min: 0, max: 1e6, step }, { k: 'wf', label: 'Breite des Profils', t: 'num', min: 0.1, max: 1, step: 0.05 });
    // Long-/Short-Position: Farben für Ziel und Stop (Fläche mit Deckkraft, das Schild nimmt dieselbe Farbe deckend)
    if (isPos) schema.push({ sec: 'Farben' }, { k: 'tc', label: 'Ziel', t: 'color' }, { k: 'sc', label: 'Stop', t: 'color' });
    if (!isRange) {
      schema.push({ sec: 'Koordinaten' });
      if (isPos) schema.push({ k: 'p0', label: 'Entry', t: 'num', step, min: 0 }, { k: 'stop', label: 'Stop', t: 'num', step, min: 0 }, { k: 'target', label: 'Ziel', t: 'num', step, min: 0 });
      else if (ty !== 'vline') schema.push({ k: 'p0', label: one ? 'Preis' : 'Preis 1', t: 'num', step, min: 0 });
      if (!one && !isPos) schema.push({ k: 'p1', label: ty === 'note' ? 'Preis Notiz' : 'Preis 2', t: 'num', step, min: 0 });
    }
    // Sichtbarkeit je Zeiteinheit wie bei TradingView
    schema.push({ sec: 'Sichtbarkeit (Zeiteinheiten)' }, { k: 'vMin', label: 'Minuten', t: 'bool' }, { k: 'vHour', label: 'Stunden', t: 'bool' }, { k: 'vDay', label: 'Tage', t: 'bool' }, { k: 'vWeek', label: 'Wochen und Monate', t: 'bool' });
    schema.push({ sec: 'Sonstiges' }, { k: 'locked', label: 'Sperren (nicht verschiebbar)', t: 'bool' });
    const body = el(`<div class="setdlg"><div class="form" id="dsForm">${formHtml(schema, cur)}</div>
      <div class="dlg-foot">${keys.length ? `<div class="dd-wrap"><button class="tb" id="dsTpl">Vorlage ${ICON.chev}</button></div>` : ''}<button class="tb icon danger" id="dsDel" title="Löschen">${ICON.trash}</button><button class="tb icon" id="dsClone" title="Klonen">${ICON.copy}</button><div class="grow"></div><button class="tb primary" id="dsOk">Ok</button></div></div>`);
    const close = this.modal(NAME[ty] || 'Zeichnung', body);
    const has = (k) => schema.some(f => f.k === k || f.color === k);
    const apply = () => {
      for (const k of ['color', 'width', 'dash', 'ext', 'extL', 'axis', 'fs', 'locked', 'src', 'cond', 'mode', 'block', 'clip', 'rows', 'wf', 'bgOn', 'bg', 'bdOn', 'bd', 'mid', 'tc', 'sc']) if (has(k)) it[k] = cur[k];
      const vis = { min: !!cur.vMin, hour: !!cur.vHour, day: !!cur.vDay, week: !!cur.vWeek };
      if (Object.values(vis).every(Boolean)) delete it.vis; else it.vis = vis;
      if (has('bands')) it.bands = +cur.bands;
      if (has('vaPct')) it.vaPct = +cur.vaPct;
      if (has('label')) it.label = String(cur.label || '').trim();
      if (has('note')) it.note = String(cur.note || '').trim();
      if (has('text') && String(cur.text).trim()) it.text = String(cur.text).trim();
      if (has('p0') && cur.p0 > 0) { it.pts[0].p = cur.p0; if (one || isPos) it.pts[1].p = cur.p0; }
      if (has('p1') && cur.p1 > 0) it.pts[1].p = cur.p1;
      if (has('stop') && cur.stop > 0) it.stop = cur.stop;
      if (has('target') && cur.target > 0) it.target = cur.target;
      if (ty === 'alert') d.rearm(it);
      delete it.fillA;
      d._changed();
      if (ty === 'ftpo') a.ensureNeeds();
    };
    const rerender = () => { $('#dsForm', body).innerHTML = formHtml(schema, cur); this.bindForm($('#dsForm', body), cur, (imm) => { if (imm) apply(); }); };
    this.bindForm($('#dsForm', body), cur, (imm) => { if (imm) apply(); });
    // Stil übernehmen (Vorlage / Standard / Werkseinstellung)
    const useStyle = (props) => { for (const k of keys) if (props[k] !== undefined) it[k] = deepClone(props[k]); if (keys.includes('bg') && props.bg === null) delete it.bg; delete it.fillA; d._changed(); cur = read(); rerender(); };
    const styleNow = () => { apply(); const o = {}; for (const k of keys) if (it[k] !== undefined) o[k] = deepClone(it[k]); return o; };
    $('#dsTpl', body)?.addEventListener('click', (e) => {
      e.stopPropagation();
      const list = (st.drawTpls?.[ty] || []);
      const def = st.drawDefaults?.[ty];
      const menu = el(`<div class="dd-menu up">
        <button data-v="def">Als Standard für neue „${esc(NAME[ty] || ty)}“ speichern</button>
        <button data-v="save">Als Vorlage speichern …</button>
        ${list.length ? '<div class="dd-sep"></div>' + list.map((t, i) => `<div class="dd-row"><button data-v="use" data-i="${i}">${esc(t.name)}</button><button class="dd-x" data-v="del" data-i="${i}" title="Vorlage löschen">✕</button></div>`).join('') : ''}
        <div class="dd-sep"></div>
        ${def ? '<button data-v="apply">Standard anwenden</button>' : ''}
        <button data-v="factory">Werkseinstellung${def ? ' (eigenen Standard löschen)' : ''}</button></div>`);
      const wrap = $('.dd-wrap', body);
      $('.dd-menu', wrap)?.remove();
      wrap.appendChild(menu);
      const off = (ev) => { if (!menu.contains(ev.target)) { menu.remove(); document.removeEventListener('pointerdown', off, true); } };
      setTimeout(() => document.addEventListener('pointerdown', off, true));
      menu.onclick = (ev) => {
        const b = ev.target.closest('[data-v]');
        if (!b) return;
        const v = b.dataset.v, i = +b.dataset.i;
        if (v === 'def') { (st.drawDefaults ||= {})[ty] = styleNow(); a._save(); this.toast(`Neue „${NAME[ty]}“ sehen jetzt immer so aus`, 'info', 2500); }
        if (v === 'save') { const n = prompt('Name der Vorlage', NAME[ty] || 'Vorlage'); if (n && n.trim()) { (st.drawTpls ||= {})[ty] = [...list.filter(t => t.name !== n.trim()), { name: n.trim(), props: styleNow() }]; a._save(); this.toast('Vorlage gespeichert: ' + n.trim(), 'info', 2000); } }
        if (v === 'use' && list[i]) useStyle(list[i].props);
        if (v === 'del' && list[i]) { st.drawTpls[ty] = list.filter((_, j) => j !== i); a._save(); }
        if (v === 'apply' && def) useStyle(def);
        if (v === 'factory') { if (st.drawDefaults) delete st.drawDefaults[ty]; a._save(); useStyle(FACTORY); }
        menu.remove();
      };
    });
    $('#dsDel', body).onclick = () => { close(); d.remove(it); };
    $('#dsClone', body).onclick = () => { close(); d.clone(it); };
    $('#dsOk', body).onclick = () => { apply(); close(); };
  }

  /** Liste aller Alarme (aktueller Coin). */
  openAlerts() {
    const a = this.app, al = a.alerts;
    const list = al.list().sort((x, y) => y.pts[0].p - x.pts[0].p);
    const perm = al.permission;
    const own = new Set(list.map(x => x.id));
    const others = [...allAlerts().values()].flat().filter(o => !own.has(o.id)).sort((x, y) => x.base.localeCompare(y.base) || y.p - x.p);
    const pp = a.lvAlerts.push, push = [pp.ntfy && NTFY_RE.test(pp.ntfy) ? 'ntfy' : '', pp.discord ? 'Discord' : '', pp.tgToken && pp.tgChat ? 'Telegram' : ''].filter(Boolean).join(', ');
    const rws = a.remoteWatch?.status?.(), foreign = a.remoteWatch?.foreignList?.() || [];
    const rcfg = bellCfg();
    const repBtn = (on) => `<button class="tb sm al-repb ${on ? 'on' : ''}" data-rep title="${on ? 'Dauerhaft: klingelt bei jeder neuen Berührung – tippen: nur einmal' : 'Klingelt nur einmal und ist dann aus – tippen: dauerhaft'}">${on ? 'dauerhaft' : 'einmal'}</button>`;
    const rwTxt = !rws || !rws.on ? 'aus' : rws.state === 'ok' ? 'Wächter aktiv' : rws.state === 'solo' ? 'verbunden' : rws.state === 'wait' ? '…' : rws.state === 'err' ? 'Fehler' : 'Wächter antwortet nicht';
    const body = el(`<div class="setdlg"><div class="alert-list">${list.length ? list.map(it => `<div class="al-row ${it.fired ? 'fired' : ''}" data-id="${it.id}"><b>${esc(a.fmt(it.pts[0].p))}</b><span>${esc((ALERT_CONDS.find(c => c[0] === (it.cond || 'cross')) || ALERT_CONDS[0])[1])}${it.note ? ' · ' + esc(it.note) : ''}</span><span class="muted">${it.fired ? (it.rep ? 'ruht bis ' + esc(fmtTime(it.fired + repeatPauseMs(), a.tz, true)) : 'ausgelöst ' + esc(fmtDateTime(it.fired, a.tz))) : 'aktiv'}</span>${repBtn(it.rep)}${it.fired ? '<button class="tb" data-arm>aktivieren</button>' : ''}<button class="tb icon" data-del title="Löschen">${ICON.trash}</button></div>`).join('') : '<div class="muted pad">Noch keine Alarme. Werkzeug „Alarm“ (Glocke) wählen und auf den Preis tippen.</div>'}</div>
      <div class="f-row f-chk" style="margin:8px 0 2px;padding:0 18px"><label class="chk"><input type="checkbox" id="alBell" ${bellCfg().bell ? 'checked' : ''}><i></i><span>Wecker: klingelt, bis du ihn wegklickst</span></label><button class="tb sm" id="alBellTest">Ton testen</button></div>
      <div class="f-row al-rep" style="padding:0 18px" title="Nur einmal: der Alarm klingelt beim ersten Berühren und ist dann aus. Dauerhaft: er bleibt und klingelt bei jeder neuen Berührung. Je Alarm umschalten: Knopf „einmal / dauerhaft“ in seiner Zeile."><label for="alRep">Neue Alarme klingeln</label><select id="alRep"><option value="0" ${rcfg.repeat ? '' : 'selected'}>nur einmal</option><option value="1" ${rcfg.repeat ? 'selected' : ''}>dauerhaft (jedes Mal)</option></select></div>
      <div class="f-row al-rep" style="padding:0 18px" title="Damit ein dauerhafter Alarm nicht im Sekundentakt klingelt, solange der Kurs an der Stelle hin- und herpendelt"><label for="alRepMin">Dauerhaft: frühestens wieder nach</label><select id="alRepMin">${repeatOpts()}</select></div>
      <div class="f-row al-rep" style="padding:0 18px" title="Stellt alle Alarme, die es schon gibt (alle Coins), auf das, was oben bei „Neue Alarme klingeln“ gewählt ist"><label>Auch für die Alarme, die es schon gibt</label><button class="tb sm" id="alRepAll">übernehmen</button></div>
      ${others.length ? `<div class="wl-sec" style="margin-top:8px">Alarme anderer Symbole – werden mit überwacht</div><div class="alert-list">${others.map(o => `<div class="al-row" data-oid="${esc(o.id)}"><b>${esc(o.base)} ${esc(fmtPrice(o.p))}</b><span>${esc((ALERT_CONDS.find(c => c[0] === o.cond) || ALERT_CONDS[0])[1])}${o.note ? ' · ' + esc(o.note) : ''}</span><span class="muted">aktiv</span>${repBtn(o.rep)}<button class="tb icon" data-odel title="Löschen">${ICON.trash}</button></div>`).join('')}</div>` : ''}
      <div class="info-box">Alarme <b>aller Symbole</b> werden geprüft, solange TQI Charts offen ist – auch im Hintergrund und auch, wenn gerade ein anderes Symbol offen ist (PC reicht; das Handy bekommt die Nachricht).${perm === 'granted' ? ' System-Benachrichtigung ist erlaubt.' : perm === 'denied' ? ' System-Benachrichtigungen sind im Browser blockiert.' : ''} Handy: ${push ? '<b>eingerichtet</b> (' + esc(push) + ')' : '<b>noch nicht eingerichtet</b> – unten „Handy-Nachricht“ öffnen'}.</div>
      ${foreign.length ? `<div class="wl-sec" style="margin-top:8px">Andere Geräte – werden mit überwacht</div><div class="alert-list">${foreign.map(o => `<div class="al-row ${o.fired ? 'fired' : ''}"><b>${esc(o.base)} ${esc(fmtPrice(o.p))}</b><span>${esc(o.dev)} · ${esc((ALERT_CONDS.find(c => c[0] === o.cond) || ALERT_CONDS[0])[1])}${o.note ? ' · ' + esc(o.note) : ''}${+o.rep > 0 ? ' · dauerhaft' : ''}${o.fired ? (+o.rep > 0 ? ' · ruht' : ' · ausgelöst') : ''}</span></div>`).join('')}</div>` : ''}
      <button class="row-btn" id="alRemote">${ICON.alert}<span>Geräte verbinden: Alarme auf Handy, PC und VPS</span><b>${esc(rwTxt)}</b></button>
      <button class="row-btn" id="alLevels">${ICON.layers}<span>Handy-Nachricht (ntfy / Discord / Telegram) und Level-Alarme</span><b>${push ? 'Handy an' : 'Handy aus'}</b></button>
      <div class="dlg-foot">${perm === 'default' ? '<button class="tb" id="alPerm">Benachrichtigungen erlauben</button>' : ''}<button class="tb" id="alNew">${ICON.alert}<span>Alarm beim aktuellen Kurs</span></button><button class="tb" id="alLine" title="Alarm an eine Linie hängen (Trendlinie, VWAP, Band …) – er wandert mit ihr mit">${ICON.alert}<span>Alarm auf Linie</span></button><div class="grow"></div><button class="tb primary" id="alOk">Fertig</button></div></div>`);
    const close = this.modal('Alarme · ' + a.market.ticker(a.state.base), body);
    // nur die eigenen Zeilen dieses Coins (die Zeilen „anderer Symbole“ und „anderer Geräte“ haben eigene bzw. keine Knöpfe)
    $$('.al-row[data-id]', body).forEach(row => {
      const it = list.find(x => x.id === row.dataset.id);
      if (!it) return;
      $('[data-del]', row).onclick = () => { a.drawings.remove(it); close(); this.openAlerts(); };
      $('[data-arm]', row)?.addEventListener('click', () => { it.fired = null; it.rearm = Date.now(); a.drawings._changed(); close(); this.openAlerts(); });
      $('[data-rep]', row).onclick = () => { this.setAlarmRepeat(it.id, !it.rep); close(); this.openAlerts(); };
    });
    $('#alRep', body).onchange = (e) => { setBellCfg({ repeat: e.target.value === '1' }); this._apSig = ''; };
    $('#alRepMin', body).onchange = (e) => { setBellCfg({ repeatMin: +e.target.value || 1 }); a.remoteWatch?.soon?.(); };
    $('#alRepAll', body).onclick = () => {
      const on = !!bellCfg().repeat;
      this.setAllAlarmsRepeat(on);
      close(); this.openAlerts();
      this.toast(on ? 'Alle Alarme sind jetzt dauerhaft: sie klingeln bei jeder neuen Berührung' : 'Alle Alarme klingeln jetzt nur noch einmal', 'info', 3500);
    };
    $('#alPerm', body)?.addEventListener('click', () => { al.askPermission(); setTimeout(() => { close(); this.openAlerts(); }, 1500); });
    $('#alNew', body).onclick = () => { if (this.newAlertPrompt()) { close(); this.openAlerts(); } };
    $('#alLine', body).onclick = () => { close(); this.openLineAlarmPicker(); };
    $('#alOk', body).onclick = close;
    $('#alLevels', body).onclick = () => { close(); this.openLevelAlerts(); };
    $('#alRemote', body).onclick = () => { close(); this.openRemoteWatch(); };
    $('#alBell', body).onchange = (e) => setBellCfg({ bell: e.target.checked });
    $('#alBellTest', body).onclick = () => { ringBell('Test: so klingt der Wecker'); };
    $$('[data-oid]', body).forEach(row => {
      $('[data-rep]', row).onclick = () => { const o = others.find(x => x.id === row.dataset.oid); if (o) { this.setAlarmRepeat(o.id, !o.rep); close(); this.openAlerts(); } };
      $('[data-odel]', row).onclick = () => {
        const o = others.find(x => x.id === row.dataset.oid);
        if (!o) return;
        // aus allen Speichern löschen, in denen dieser Alarm liegt
        for (const k of new Set(o.keys)) { try { const l = JSON.parse(localStorage.getItem(k) || '[]'); localStorage.setItem(k, JSON.stringify(l.filter(x => x && x.id !== o.id))); } catch { /* egal */ } }
        a.alertWatch?.refresh(); close(); this.openAlerts();
      };
    });
  }

  /**
   * Alarme ohne PC: ein Wächter-Fenster (z. B. im Browser des VPS) prüft die Preis-Alarme rund um die Uhr und schickt die
   * Handy-Nachricht, auch wenn dieser PC aus ist. Hier: einschalten, Kopplungs-Code kopieren, Zustand des Wächters sehen.
   */
  /** Text für den Knopf in der Alarm-Leiste bzw. im Alarm-Dialog: Zustand der Geräte-Verbindung und des Wächters. */
  remoteLabel(rw = this.app.remoteWatch?.status?.()) {
    if (!rw || !rw.on) return 'Geräte verbinden (Handy, VPS)';
    return rw.state === 'ok' ? 'Ohne PC: Wächter aktiv' + (rw.n != null ? ' (' + rw.n + ')' : '') : rw.state === 'wait' ? 'Ohne PC: frage Wächter …' : rw.state === 'solo' ? `Geräte verbunden${rw.devices.length ? ' (' + (rw.devices.length + 1) + ')' : ''} · ohne Wächter` : rw.state === 'err' ? 'Geräte: Fehler beim Abgleich' : 'Ohne PC: Wächter antwortet nicht';
  }
  /**
   * Alarme auf allen Geräten: PC und Handy verbinden (ein Alarm, egal wo gesetzt, klingelt am offenen PC und kommt aufs
   * Handy) und – für rund um die Uhr – das Wächter-Fenster auf dem VPS koppeln.
   */
  openRemoteWatch() {
    const a = this.app, rw = a.remoteWatch, la = a.lvAlerts;
    const page = location.origin + location.pathname;
    const url = page + '?view=watch';
    const local = /^(localhost|127\.|\[::1\])/.test(location.hostname);   // lokales Terminal: vom Handy aus nicht erreichbar, deshalb kein QR-Code
    const body = el('<div class="setdlg pushdlg"></div>');
    let timer = 0;
    const close = this.modal('Alarme auf allen Geräten', body, { wide: true, onClose: () => clearInterval(timer) });
    const copy = (txt, ok) => navigator.clipboard?.writeText(txt).then(() => this.toast(ok, 'info', 2500)).catch(() => this.toast('Kopieren nicht möglich – der Browser erlaubt es hier nicht', 'error'));
    const draw = () => {
      const s = rw.status(), pushOk = la.pushReady, own = s.role !== 'join';
      const wTxt = !s.on ? 'aus' : s.state === 'err' ? 'Fehler: ' + esc(s.err || '') : s.state === 'ok' ? `<b>aktiv</b> – überwacht ${s.n ?? '?'} ${s.n === 1 ? 'Alarm' : 'Alarme'}, läuft seit ${esc(fmtDateTime(s.since || s.pongT, a.tz))}, zuletzt gemeldet ${esc(fmtTime(s.pongT, a.tz))}` : s.state === 'wait' ? 'frage den Wächter …' : s.state === 'solo' ? 'noch nicht eingerichtet – ohne Wächter laufen die Alarme, solange ein verbundenes Gerät TQI Charts offen hat' : '<b>antwortet nicht</b> – ist das Wächter-Fenster auf dem VPS offen und gekoppelt?';
      const devs = s.devices.map(d => `<div class="rw-dev"><b>${esc(d.name)}</b><span class="muted">${d.n} ${d.n === 1 ? 'Alarm' : 'Alarme'}${d.t ? ' · Liste von ' + esc(fmtDateTime(d.t, a.tz)) : ''}</span><button class="tb sm" data-drop="${esc(d.id)}" title="Dieses Gerät gibt es nicht mehr: seine Alarme überall entfernen">entfernen</button></div>`).join('');
      const join = s.on ? rw.joinCode() : '';
      body.innerHTML = `<div class="info-box">Verbinde deine Geräte: Ein Alarm, den du am <b>Handy oder am PC</b> setzt, wird von jedem offenen Gerät mit geprüft und überall gemeldet – der PC klingelt, das Handy bekommt die Nachricht. Mit dem Wächter-Fenster auf dem VPS läuft das rund um die Uhr, auch wenn PC und Handy aus sind. Doppelte Nachrichten gibt es nicht.</div>
        <div class="push-card"><h4>Dieses Gerät<small>${esc(s.name)}${s.on ? (own ? '' : ' · mit einem anderen Gerät verbunden') : ''}</small></h4>
          <ol><li>Handy-Nachricht: ${pushOk ? '<b>eingerichtet</b> (' + esc(this.pushNamesText()) + ')' : own ? '<b>noch nicht eingerichtet</b> – <button class="tb sm" id="rwPush">Handy einrichten</button>' : 'schickt das Gerät, das sie eingerichtet hat, bzw. der Wächter'}</li>
            <li>Einschalten: <label class="chk" style="display:inline-flex;vertical-align:middle"><input type="checkbox" id="rwOn" ${s.on ? 'checked' : ''}><i></i><span>Alarme mit meinen Geräten teilen</span></label></li></ol>
          ${s.on ? `<div class="muted">Alarm-Liste zuletzt geschickt: ${s.listT ? esc(fmtDateTime(s.listT, a.tz)) + ' (' + (rw.cfg.listN ?? 0) + ' Alarme)' : 'noch nicht'}${rw.lead ? '' : ' · ein anderes Fenster dieses Browsers übernimmt den Abgleich'}</div>` : ''}
          ${s.on && !s.multi ? '<div class="ap-warn">Das Wächter-Fenster auf dem VPS läuft noch mit einer älteren Version – dort einmal neu laden (F5), dann prüft es auch die Alarme dieses Geräts.</div>' : ''}</div>
        ${s.on ? `<div class="push-card"><h4>Handy oder weiteres Gerät verbinden</h4>
          <div class="push-nt">${local ? '' : `<div class="push-qr" id="rwQr" title="Mit der Handy-Kamera scannen: öffnet TQI Charts am Handy und verbindet es"></div>`}
            <ol>${local ? '' : '<li>Am Handy den <b>QR-Code mit der Kamera scannen</b> – TQI Charts öffnet sich und fragt, ob es verbinden soll.</li>'}
              <li>${local ? 'Am' : 'Oder am'} anderen Gerät: Alarme → „Geräte verbinden“ → Code einfügen. <button class="tb sm" id="rwJoinCopy">Geräte-Code kopieren</button></li>
              <li>Fertig: Alarme, die du dort setzt, prüfen ab jetzt auch dieses Gerät und der Wächter.</li></ol></div>
          ${devs ? `<div class="rw-devs"><div class="muted">Verbundene Geräte</div>${devs}</div>` : `<div class="muted">${own ? 'Noch kein anderes Gerät verbunden.' : 'Verbunden – die anderen Geräte erscheinen hier, sobald sie ihre Alarme geschickt haben.'}</div>`}</div>` : `<div class="push-card"><h4>Schon auf einem anderen Gerät eingeschaltet?</h4>
          <div class="muted">Dort: Alarme → „Geräte verbinden“ → „Geräte-Code kopieren“ (oder den QR-Code scannen). Code hier einfügen:</div>
          <div class="rw-join"><input id="rwJoinIn" type="text" autocomplete="off" spellcheck="false" placeholder="TQIJ1.…"><button class="tb primary" id="rwJoinBtn">Verbinden</button></div><div class="muted" id="rwJoinMsg"></div></div>`}
        <div class="push-card"><h4>Wächter auf dem VPS<small>rund um die Uhr, auch wenn alles aus ist</small></h4>
          ${own ? `<ol><li>Auf dem VPS im Browser (Edge oder Chrome) diese Adresse öffnen:<br><b class="push-topic">${esc(url)}</b> <button class="tb sm" id="rwUrl">Adresse kopieren</button></li>
            <li><button class="tb sm" id="rwCode" ${s.on ? '' : 'disabled'}>Code kopieren</button> und im Wächter-Fenster einfügen, „Koppeln“ drücken. Fenster offen lassen (minimieren geht).</li></ol>` : '<div class="muted">Der Wächter wird an dem Gerät gekoppelt, an dem du die Verbindung eingeschaltet hast (meist der PC).</div>'}
          <div class="rw-stat ${s.state}">${wTxt}</div></div>
        <div class="info-box">Geteilt werden Preis-Alarme für Coins (Kurse von Binance Perp; hängt der Stern eines Coins an einer anderen Börse, von dort – und Coins, die es bei Binance nicht gibt, über Bybit Perp). Alarme für NQ und Level-Alarme (pdVAH, nPOC …) laufen weiter nur am PC; ihre Meldung kommt trotzdem aufs Handy. Ein Alarm wird an dem Gerät gelöscht, an dem du ihn gesetzt hast. Der Wächter-Code enthält dein ntfy-Thema bzw. deinen Webhook – nur auf deinem eigenen VPS einfügen; der Geräte-Code enthält nur das Abgleich-Thema. Darüber laufen bei ntfy nur Coin, Preis, Richtung und Notiz der Alarme. Nach einem Neustart des VPS das Wächter-Fenster wieder öffnen (es merkt sich die Kopplung).</div>
        <div class="dlg-foot"><button class="tb" id="rwPing" ${s.on ? '' : 'disabled'}>Wächter jetzt fragen</button>${own ? `<button class="tb" id="rwNew" ${s.on ? '' : 'disabled'} title="Neues Abgleich-Thema: alle Codes werden ungültig, Wächter und Geräte müssen neu verbunden werden">Neuer Code</button>` : ''}<div class="grow"></div><button class="tb primary" id="rwOk">Fertig</button></div>`;
      if (join && !local) $('#rwQr', body).innerHTML = qrSvg(page + '#w=' + join, { size: 148 });
      $('#rwPush', body)?.addEventListener('click', () => { close(); this.openPushSetup(); });
      $('#rwOn', body).onchange = (e) => { if (e.target.checked) { rw.enable(); rw.ping(); } else rw.disable(); this._apSig = ''; draw(); };
      $('#rwUrl', body)?.addEventListener('click', () => copy(url, 'Adresse kopiert – auf dem VPS im Browser einfügen'));
      $('#rwCode', body)?.addEventListener('click', () => { if (!la.pushReady && !confirm('Es ist noch keine Handy-Nachricht eingerichtet. Der Wächter würde Alarme dann nur protokollieren. Trotzdem kopieren?')) return; copy(rw.code(), 'Code kopiert – im Wächter-Fenster auf dem VPS einfügen'); });
      $('#rwJoinCopy', body)?.addEventListener('click', () => copy(join, 'Geräte-Code kopiert – am anderen Gerät unter Alarme → „Geräte verbinden“ einfügen'));
      $('#rwJoinBtn', body)?.addEventListener('click', () => {
        try { rw.join($('#rwJoinIn', body).value); this.toast('Verbunden: Alarme von diesem Gerät laufen jetzt auch über deine anderen Geräte', 'info', 5000); this._apSig = ''; draw(); }
        catch (e) { $('#rwJoinMsg', body).textContent = e.message; }
      });
      $$('[data-drop]', body).forEach(b => b.onclick = () => { if (confirm('Dieses Gerät entfernen? Seine Alarme werden auf allen Geräten und beim Wächter nicht mehr geprüft.')) { rw.dropDevice(b.dataset.drop); this._apSig = ''; draw(); } });
      $('#rwPing', body).onclick = () => { rw.ping(); draw(); };
      $('#rwNew', body)?.addEventListener('click', () => { if (confirm('Neuen Code erzeugen? Der Wächter und alle Geräte müssen danach neu verbunden werden.')) { rw.reset(); rw.publishList(true); draw(); } });
      $('#rwOk', body).onclick = () => { close(); if (a.state.rightPanel === 'alerts') this.renderAlertsPanel(); };
    };
    draw();
    if (rw.on) rw.ping();
    // Zustand nachführen, ohne die Schalter unter dem Finger wegzuziehen
    let last = '';
    timer = setInterval(() => { const s = rw.status(); const sig = [s.on, s.state, s.n, s.pongT, s.listT, s.err, s.multi, s.devices.map(d => d.id + d.n + d.t).join()].join('|'); if (last && sig !== last && !body.contains(document.activeElement)) draw(); last = sig; }, 1500);
  }
  /** Link vom QR-Code (…#w=TQIJ1.…): dieses Gerät nach Rückfrage mit den anderen verbinden. Der Code verschwindet sofort aus der Adresse. */
  checkJoinLink() {
    const m = /[#&]w=(TQIJ1\.[A-Za-z0-9_-]+)/.exec(location.hash || '');
    if (!m) return;
    try { history.replaceState(null, '', location.pathname + location.search); } catch { /* egal */ }
    const rw = this.app.remoteWatch;
    if (!rw) return;
    let topic;
    try { topic = parseJoin(m[1]).topic; } catch (e) { this.toast(e.message, 'error', 6000); return; }
    if (rw.on && rw.cfg.topic === topic) { this.toast('Dieses Gerät ist schon verbunden', 'info', 3500); return; }
    const body = el(`<div class="setdlg"><div class="info-box">Dieses Gerät mit deinen anderen Geräten verbinden? Alarme, die du hier setzt, prüfen dann auch dein PC und der Wächter auf dem VPS – und die Nachricht kommt aufs Handy, auch wenn diese Seite zu ist.${rw.on ? '<br><b>Achtung:</b> Dieses Gerät hat schon eine eigene Verbindung – sie wird ersetzt.' : ''}</div>
      <div class="dlg-foot"><button class="tb" id="jlNo">Abbrechen</button><div class="grow"></div><button class="tb primary" id="jlYes">Verbinden</button></div></div>`);
    const close = this.modal('Gerät verbinden', body);
    $('#jlNo', body).onclick = close;
    $('#jlYes', body).onclick = () => {
      close();
      try { rw.join(m[1]); this._apSig = ''; this.toast('Verbunden. Setz hier einen Alarm – er wird jetzt auch von deinen anderen Geräten geprüft.', 'info', 7000); }
      catch (e) { this.toast(e.message, 'error', 6000); }
    };
  }
  pushNamesText() { const pp = this.app.lvAlerts.push; return [pp.ntfy && NTFY_RE.test(pp.ntfy) ? 'ntfy' : '', pp.discord ? 'Discord' : '', pp.tgToken && pp.tgChat ? 'Telegram' : ''].filter(Boolean).join(', '); }

  /** Ergebnis eines Versands in Worten: ntfy bestätigt die Annahme, Discord und Telegram lassen sich nicht prüfen. */
  pushResultText(r) {
    if (r.failed) return 'Nicht gesendet – ' + r.errors.join(' · ');
    if (r.checked && r.checked === r.sent) return 'ntfy hat die Nachricht angenommen – kommt sie auf dem Handy an?';
    if (r.checked) return 'ntfy hat die Nachricht angenommen, Discord / Telegram sind abgeschickt – kommt sie auf dem Handy an?';
    return 'Abgeschickt – kommt die Nachricht auf dem Handy an?';
  }

  /**
   * Handy-Nachricht Schritt für Schritt einrichten: Discord (Webhook in einem eigenen Kanal – am einfachsten, wenn Discord
   * schon auf dem Handy ist) oder ntfy (App ohne Konto, Thema als QR-Code). Telegram und Level-Alarme stehen unter „Mehr“.
   */
  openPushSetup() {
    const a = this.app, la = a.lvAlerts, p0 = la.push;
    let topic = p0.ntfy && NTFY_RE.test(p0.ntfy) ? p0.ntfy : newNtfyTopic();
    const first = !la.pushReady;
    const body = el(`<div class="setdlg pushdlg">
      <div class="push-card"><h4>Discord<small>am einfachsten, wenn Discord schon auf deinem Handy ist</small></h4>
        <ol><li>In deinem Server einen Kanal anlegen, z. B. <b>#alarme</b> (privat, nur für dich).</li>
          <li>Kanal bearbeiten → Integrationen → Webhooks → <b>Neuer Webhook</b> → <b>Webhook-URL kopieren</b>.</li>
          <li>Hier einfügen: <input id="psDc" type="password" autocomplete="off" spellcheck="false" placeholder="https://discord.com/api/webhooks/…" value="${esc(p0.discord || '')}"></li>
          <li>Am Handy in Discord: Kanal lange drücken → Benachrichtigungen → <b>Alle Nachrichten</b>.</li></ol></div>
      <div class="push-card"><h4>ntfy<small>App ohne Konto, lauter Ton bei Preis-Alarmen</small><label class="chk"><input type="checkbox" id="psNtOn" ${p0.ntfy ? 'checked' : ''}><i></i><span>benutzen</span></label></h4>
        <div class="push-nt"><div class="push-qr" id="psQr" title="Mit der Handy-Kamera scannen: öffnet dein Thema bei ntfy"></div>
          <ol><li>App <b>ntfy</b> aufs Handy laden (App Store oder Play Store).</li>
            <li>In der App auf „+“ und dieses Thema eintragen. Der QR-Code öffnet es am Handy zum Kopieren:<br><b class="push-topic" id="psTopic"></b> <button class="tb sm" id="psCopy">kopieren</button> <button class="tb sm" id="psNew" title="Neues, zufälliges Thema">neu</button></li>
            <li>Unten „Test senden“ drücken.</li></ol></div></div>
      <div class="f-row f-chk" style="padding:0 18px"><label class="chk"><input type="checkbox" id="psOn" ${la.cfg.push || first ? 'checked' : ''}><i></i><span>Alarme aufs Handy schicken</span></label></div>
      <div class="info-box">Webhook und Thema bleiben nur in diesem Browser, gehen nur an Discord bzw. ntfy und landen nicht in Vorlagen, Links oder im Sync. Das Thema ist wie ein Passwort. Die Nachricht geht raus, solange TQI Charts auf dem PC offen ist – oder rund um die Uhr über den Wächter auf deinem VPS (Alarm-Liste → „Alarme ohne PC“). Tailscale brauchst du dafür nicht. „Test senden“ zeigt, ob ntfy die Nachricht angenommen hat.</div>
      <div class="dlg-foot"><button class="tb" id="psTest">Test senden</button><button class="tb" id="psMore" title="Telegram, Level-Alarme (Kurs berührt pdVAH, nPOC …)">Mehr: Telegram, Level-Alarme</button><div class="grow"></div><button class="tb primary" id="psOk">Fertig</button></div></div>`);
    const close = this.modal('Handy-Nachricht einrichten', body, { wide: true });
    const show = () => {
      $('#psTopic', body).textContent = topic;
      $('#psQr', body).innerHTML = qrSvg('https://ntfy.sh/' + topic, { size: 132 });
    };
    show();
    const save = () => {
      const dc = $('#psDc', body).value.trim();
      if (dc && !DISCORD_RE.test(dc)) { this.toast('Discord: das sieht nicht wie eine Webhook-URL aus (https://discord.com/api/webhooks/…)', 'error', 5000); return false; }
      la.push = { ...la.push, discord: dc, ntfy: $('#psNtOn', body).checked ? topic : '' };
      a.state.levelAlerts = { ...(a.state.levelAlerts || {}), push: $('#psOn', body).checked };
      a._save();
      this._apSig = '';
      return true;
    };
    $('#psDc', body).addEventListener('change', save);
    $('#psNtOn', body).onchange = save;
    $('#psOn', body).onchange = save;
    $('#psCopy', body).onclick = () => { $('#psNtOn', body).checked = true; save(); navigator.clipboard?.writeText(topic).then(() => this.toast('Thema kopiert', 'info', 1500)).catch(() => this.toast('Kopieren nicht möglich – Thema von Hand markieren', 'error')); };
    $('#psNew', body).onclick = () => {
      if (p0.ntfy && !confirm('Neues Thema erzeugen? Das Handy muss dann das neue Thema abonnieren.')) return;
      topic = newNtfyTopic(); show(); if ($('#psNtOn', body).checked) save();
    };
    $('#psTest', body).onclick = async () => {
      // wer hier testet, will ntfy benutzen, wenn kein Discord-Webhook eingetragen ist
      if (!$('#psDc', body).value.trim() && !(la.push.tgToken && la.push.tgChat)) $('#psNtOn', body).checked = true;
      if (!save()) return;
      if (!la.pushReady) { this.toast('Erst einen Discord-Webhook einfügen oder ntfy benutzen', 'error'); return; }
      const r = await la.send(`✅ TQI Charts: Test-Alarm (${a.market.ticker(a.state.base)} ${a.fmt(a.bars[a.bars.length - 1]?.c || 0)})`, { urgent: true });
      this.toast(this.pushResultText(r), r.failed ? 'error' : 'info', r.failed ? 9000 : 5000);
      this._apSig = '';
    };
    $('#psMore', body).onclick = () => { if (save()) { close(); this.openLevelAlerts(); } };
    $('#psOk', body).onclick = () => { if (save()) { close(); if (a.state.rightPanel === 'alerts') this.renderAlertsPanel(); } };
  }

  // ================================================================ Coin-Tabs über dem Chart (wie Browser-Tabs)
  /** Tabs der geöffneten Coins: anklicken = wechseln, × oder Mittelklick = schließen, + = Coin in neuem Tab suchen. */
  renderTabs() {
    const a = this.app, st = a.state, box = $('#symtabs');
    if (!box) return;
    const on = st.tabsOn !== false && !APP.embed && !this.mobile;
    document.body.classList.toggle('has-tabs', on);
    if (!on) { if (box.innerHTML) box.innerHTML = ''; return; }
    const tabs = (Array.isArray(st.tabs) ? st.tabs : []).filter(t => t && t.b && MARKETS[t.m]).map(t => ({ b: t.b, m: t.m }));
    const cur = tabs.find(t => t.b === st.base);
    if (cur) cur.m = st.market;
    else {
      tabs.push({ b: st.base, m: st.market });
      while (tabs.length > 12) tabs.splice(tabs.findIndex(t => t.b !== st.base), 1);   // älteste zuerst schließen
    }
    if (JSON.stringify(tabs) !== JSON.stringify(st.tabs)) { st.tabs = tabs; a._save(); }
    box.innerHTML = tabs.map(t => {
      const x = this.wl.get(t.b);
      return `<button class="stab ${t.b === st.base ? 'on' : ''}" data-b="${esc(t.b)}" data-m="${t.m}" title="${esc(MARKETS[t.m].ticker(t.b))} · ${esc(MARKETS[t.m].label)}">${coinBadge(t.b, 16)}<b>${esc(t.b)}</b><i class="stab-ch ${x ? (x.chg >= 0 ? 'up' : 'dn') : ''}" data-ch="${esc(t.b)}">${x ? fmtPct(x.chg, 1) : ''}</i>${tabs.length > 1 ? `<span class="stab-x" data-x title="Tab schließen (auch Mittelklick)">${ICON.close}</span>` : ''}</button>`;
    }).join('') + `<button class="stab add" id="stabAdd" title="Coin in neuem Tab öffnen (oder einfach lostippen)">${ICON.plus}</button>`;
    const shut = (b) => {
      const i = tabs.findIndex(t => t.b === b);
      if (i < 0 || tabs.length < 2) return;
      const nb = tabs[i + 1] || tabs[i - 1];
      st.tabs = tabs.filter(t => t.b !== b); a._save();
      if (b === st.base) a.setSymbol(nb.b, nb.m); else this.renderTabs();
    };
    $$('.stab[data-b]', box).forEach(t => {
      t.onclick = (e) => { if (e.target.closest('[data-x]')) { shut(t.dataset.b); return; } if (t.dataset.b !== st.base) a.setSymbol(t.dataset.b, t.dataset.m); };
      t.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); shut(t.dataset.b); } };
    });
    $('#stabAdd', box).onclick = () => this.openSymbolDialog(false);
    box.querySelector('.stab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /** Sync zwischen PC und Handy über ein privates GitHub Gist (Token trägt der Nutzer selbst ein). */
  openSync() {
    const a = this.app, sy = a.sync, c = sy.cfg;
    const last = c.lastAt ? new Date(c.lastAt).toLocaleString('de-DE') : 'noch nie';
    const body = el(`<div class="setdlg"><div class="form">
      <div class="f-row"><label for="syTok">GitHub-Token (nur „gist“)</label><span class="f-ctl"><input id="syTok" type="password" autocomplete="off" spellcheck="false" placeholder="ghp_… oder github_pat_…" value="${esc(c.token || '')}"></span></div>
      <div class="f-row f-chk"><label class="chk"><input type="checkbox" id="syAuto" ${c.auto ? 'checked' : ''}><i></i><span>Automatisch (nach Änderungen hochladen, beim Start neueren Stand holen)</span></label></div>
      <div class="f-row"><label>Zuletzt abgeglichen</label><span class="f-ctl muted">${esc(last)}${c.gistId ? ' · Gist ' + esc(c.gistId.slice(0, 8)) + '…' : ''}</span></div>
      <div class="info-box">Synchronisiert werden Einstellungen, Indikatoren, Vorlagen, Zeichnungen, Level-Alarme und Journal-Notizen – <b>nicht</b> die Bybit-Schlüssel, nicht Discord/Telegram und nicht der Token selbst.<br>
      Token anlegen: github.com → Settings → Developer settings → Personal access tokens → <b>Tokens (classic)</b> → „Generate new token“ → nur den Haken <b>gist</b> setzen. Den Token trägst du auf PC und Handy selbst ein; er bleibt nur in diesem Browser. Gespeichert wird ein <b>privates</b> Gist „TQI Charts Sync“.</div>
    </div>
    <div class="dlg-foot stack"><button class="tb" id="syUp">Hochladen (dieses Gerät → Gist)</button><button class="tb" id="syDown">Herunterladen (Gist → dieses Gerät)</button><button class="tb" id="syDel">Token löschen</button><div class="grow"></div><button class="tb primary" id="syOk">Fertig</button></div></div>`);
    const close = this.modal('Sync PC ↔ Handy', body, { wide: true });
    const save = () => {
      const tok = $('#syTok', body).value.trim();
      if (tok && !TOKEN_RE.test(tok)) { this.toast('Das sieht nicht wie ein GitHub-Token aus (ghp_… oder github_pat_…)', 'error', 5000); return false; }
      sy.cfg = { ...sy.cfg, token: tok, auto: $('#syAuto', body).checked };
      return true;
    };
    $('#syTok', body).addEventListener('change', save);
    $('#syAuto', body).addEventListener('change', save);
    const run = async (btn, fn) => {
      if (!save()) return;
      if (!sy.ready) { this.toast('Erst den GitHub-Token eintragen', 'error'); return; }
      btn.disabled = true;
      try { await fn(); } catch (e) { this.toast('Sync: ' + (e.message || e), 'error', 6000); }
      btn.disabled = false;
    };
    $('#syUp', body).onclick = (e) => run(e.currentTarget, async () => { const at = await sy.push(true); this.toast('Hochgeladen (' + new Date(at).toLocaleTimeString('de-DE') + ') – auf dem anderen Gerät „Herunterladen“', 'info', 5000); close(); this.openSync(); });
    $('#syDown', body).onclick = (e) => run(e.currentTarget, async () => { if (confirm('Stand aus dem Gist übernehmen? Die Einstellungen und Zeichnungen auf diesem Gerät werden ersetzt.')) await sy.pull(); });
    $('#syDel', body).onclick = () => { if (confirm('GitHub-Token aus diesem Browser löschen? (Das Gist bleibt bei GitHub.)')) { sy.cfg = { ...sy.cfg, token: '', auto: false }; $('#syTok', body).value = ''; $('#syAuto', body).checked = false; } };
    $('#syOk', body).onclick = () => { if (save()) close(); };
  }

  /** Level-Alarme (Kurs berührt Level / läuft in Zone, neue Signale, Termine) und Push aufs Handy. */
  openLevelAlerts() {
    const a = this.app, la = a.lvAlerts;
    const cur = { ...LA_DEFAULT, ...(a.state.levelAlerts || {}) };
    cur.groups = { ...LA_DEFAULT.groups, ...(a.state.levelAlerts?.groups || {}) };
    for (const [k] of LA_GROUPS) cur['g_' + k] = !!cur.groups[k];
    const push = la.push;
    const schema = [
      { sec: 'Level-Alarme' },
      { k: 'on', label: 'Level-Alarme einschalten', t: 'bool' },
      { sec: 'Kurs berührt ein Level von …' },
      ...LA_GROUPS.map(([k, n]) => ({ k: 'g_' + k, label: n, t: 'bool' })),
      { k: 'zones', label: 'Kurs läuft in eine Zone (Tails, Single Prints, Absorption)', t: 'bool' },
      { k: 'cooldown', label: 'Gleiches Level frühestens wieder nach (Min.)', t: 'int', min: 1, max: 1440 },
      { sec: 'Signale und Termine' },
      { k: 'absorption', label: 'Neue Absorption (Indikator „Absorption“)', t: 'bool' },
      { k: 'bigtrades', label: 'Neuer Big Trade (Filter des Indikators)', t: 'bool' },
      { k: 'hvb', label: 'High Volume Bar auch aufs Handy', t: 'bool' },
      { k: 'events', label: 'Termine (CPI, FOMC, NFP …) vorher melden', t: 'bool' },
      { k: 'eventsMin', label: 'Minuten vorher', t: 'int', min: 1, max: 240, offIf: ['events', false] },
      { sec: 'Aufs Handy' },
      { k: 'push', label: 'Alarme auch aufs Handy schicken (ntfy / Discord / Telegram)', t: 'bool' },
    ];
    const body = el(`<div class="setdlg"><div class="form"><div id="laForm">${formHtml(schema, cur)}</div>
      <div class="push-form">
        <div class="f-row"><label for="pNt">ntfy-Thema (am einfachsten)</label><span class="f-ctl"><input id="pNt" type="text" autocomplete="off" spellcheck="false" placeholder="z. B. tqi-…" value="${esc(push.ntfy || '')}"><button class="tb sm" id="pNtNew" title="Neues, zufälliges Thema erzeugen">neu</button></span></div>
        <div class="info-box"><b>ntfy (ohne Konto):</b> 1. App „ntfy“ aufs Handy laden (Android / iPhone). 2. Hier „neu“ drücken. 3. In der App auf „+“ und genau dieses Thema eintragen: <b id="pNtShow">${esc(push.ntfy || '–')}</b>. 4. „Test senden“. Preis-Alarme kommen mit höchster Dringlichkeit (lauter Ton). Das Thema ist wie ein Passwort – nicht weitergeben.</div>
        <div class="f-row"><label for="pDc">Discord Webhook-URL</label><span class="f-ctl"><input id="pDc" type="password" autocomplete="off" spellcheck="false" placeholder="https://discord.com/api/webhooks/…" value="${esc(push.discord || '')}"></span></div>
        <div class="f-row"><label for="pTgT">Telegram Bot-Token</label><span class="f-ctl"><input id="pTgT" type="password" autocomplete="off" spellcheck="false" placeholder="123456:ABC…" value="${esc(push.tgToken || '')}"></span></div>
        <div class="f-row"><label for="pTgC">Telegram Chat-ID</label><span class="f-ctl"><input id="pTgC" type="text" autocomplete="off" spellcheck="false" placeholder="z. B. 123456789" value="${esc(push.tgChat || '')}"><button class="tb sm" id="pTgGet" title="Chat-ID holen (vorher dem Bot /start schreiben)">holen</button></span></div>
        <div class="info-box">Webhook und Bot-Token trägst du selbst ein. Sie bleiben nur in diesem Browser, gehen nur an Discord bzw. Telegram und landen nicht in Vorlagen, Links oder dem Sync. <b>Discord:</b> Kanal → Integrationen → Webhooks → „Neuer Webhook“ → URL kopieren. <b>Telegram:</b> bei @BotFather „/newbot“ → Token kopieren, deinem Bot „/start“ schreiben, dann „holen“. Alarme laufen, solange TQI Charts offen ist (PC reicht – die Meldung kommt aufs Handy).</div>
      </div></div>
      <div class="dlg-foot"><button class="tb" id="pTest">Test senden</button><button class="tb" id="pClear">Zugangsdaten löschen</button><div class="grow"></div><button class="tb primary" id="laOk">Fertig</button></div></div>`);
    const close = this.modal('Handy-Nachricht und Level-Alarme', body, { wide: true });
    const save = () => {
      const o = { ...cur, groups: {} };
      for (const [k] of LA_GROUPS) { o.groups[k] = !!cur['g_' + k]; delete o['g_' + k]; }
      a.state.levelAlerts = o;
      a._save();
      if (o.on) a.alerts.askPermission();
      a.recompute();
    };
    this.bindForm($('#laForm', body), cur, () => save());
    const savePush = () => {
      const dc = $('#pDc', body).value.trim(), tk = $('#pTgT', body).value.trim(), ch = $('#pTgC', body).value.trim(), nt = $('#pNt', body).value.trim();
      if (nt && !NTFY_RE.test(nt)) { this.toast('ntfy: Thema nur aus Buchstaben, Zahlen, - und _ (8–64 Zeichen)', 'error'); return false; }
      if (dc && !DISCORD_RE.test(dc)) { this.toast('Discord: das sieht nicht wie eine Webhook-URL aus', 'error'); return false; }
      if (tk && !TG_TOKEN_RE.test(tk)) { this.toast('Telegram: das sieht nicht wie ein Bot-Token aus', 'error'); return false; }
      if (ch && !/^-?\d{3,}$|^@\w{4,}$/.test(ch)) { this.toast('Telegram: Chat-ID ist eine Zahl (oder @kanal)', 'error'); return false; }
      la.push = { ntfy: nt, discord: dc, tgToken: tk, tgChat: ch };
      $('#pNtShow', body).textContent = nt || '–';
      return true;
    };
    for (const id of ['#pNt', '#pDc', '#pTgT', '#pTgC']) $(id, body).addEventListener('change', savePush);
    $('#pNtNew', body).onclick = () => {
      if ($('#pNt', body).value.trim() && !confirm('Neues Thema erzeugen? Das Handy muss dann das neue Thema abonnieren.')) return;
      $('#pNt', body).value = newNtfyTopic(); savePush();
    };
    $('#pTgGet', body).onclick = async () => {
      try { const idv = await la.telegramChatId($('#pTgT', body).value.trim()); $('#pTgC', body).value = idv; savePush(); this.toast('Chat-ID gefunden: ' + idv, 'info'); }
      catch (e) { this.toast('Telegram: ' + (e.message || e), 'error', 6000); }
    };
    $('#pTest', body).onclick = async () => {
      if (!savePush()) return;
      if (!la.pushReady) { this.toast('Erst ein ntfy-Thema (oder Discord / Telegram) eintragen', 'error'); return; }
      const r = await la.send(`✅ TQI Charts: Test-Alarm (${a.market.ticker(a.state.base)} ${a.fmt(a.bars[a.bars.length - 1]?.c || 0)})`, { urgent: true });
      this.toast(this.pushResultText(r), r.failed ? 'error' : 'info', r.failed ? 9000 : 5000);
      this._apSig = '';
    };
    $('#pClear', body).onclick = () => { if (confirm('ntfy-Thema, Webhook und Bot-Token aus diesem Browser löschen?')) { la.push = {}; for (const id of ['#pNt', '#pDc', '#pTgT', '#pTgC']) $(id, body).value = ''; $('#pNtShow', body).textContent = '–'; } };
    $('#laOk', body).onclick = () => { if (savePush()) close(); };
  }

  /** TPO-Chart: Leiste für das ausgewählte Profil (zusammenfügen / teilen wie MMT). */
  renderTpoBar() {
    const a = this.app;
    let bar = $('#tpoBar');
    if (!bar) { bar = el('<div id="tpoBar" class="tpo-bar"></div>'); $('#chartwrap').appendChild(bar); }
    const s = a.isTpo && a.tpoSel != null ? (a.tpoSessions || []).find(x => x.start === a.tpoSel) : null;
    if (!s) { bar.classList.remove('on'); bar.innerHTML = ''; return; }
    const ed = a.tpoEdits();
    const merged = ed.merges.some(m => m[0] === s.start);
    bar.innerHTML = `<span class="sb-t">${esc(a.tpoLabel(s))}</span>
      <button class="tb" data-m="-1" title="Mit dem Profil links zusammenfügen">${ICON.merge}<span>◀ zusammen</span></button>
      <button class="tb" data-m="1" title="Mit dem Profil rechts zusammenfügen">${ICON.merge}<span>zusammen ▶</span></button>
      <button class="tb" data-split title="An der angetippten Stelle teilen">${ICON.split}<span>hier teilen</span></button>
      ${merged ? '<button class="tb" data-unmerge>trennen</button>' : ''}
      ${ed.merges.length || ed.splits.length ? '<button class="tb" data-reset title="Alle Änderungen an den Profilen zurücksetzen">alle zurück</button>' : ''}
      <button class="tb icon" data-x title="Schließen">${ICON.close}</button>`;
    $$('[data-m]', bar).forEach(b => b.onclick = () => a.mergeTpo(+b.dataset.m));
    $('[data-split]', bar).onclick = () => a.splitTpo();
    $('[data-unmerge]', bar)?.addEventListener('click', () => a.unmergeTpo());
    $('[data-reset]', bar)?.addEventListener('click', () => a.resetTpoEdits());
    $('[data-x]', bar).onclick = () => { a.tpoSel = null; this.renderTpoBar(); a.recompute(true); };
    bar.classList.add('on');
  }

  // ================================================================ Legende
  renderLegend() {
    const a = this.app, st = a.state, m = a.market;
    const main = st.indicators.filter(x => TYPES[x.type].pane !== 'own');
    const name = m.local ? `${COIN_NAME[st.base] || st.base}` : `${COIN_NAME[st.base] || st.base} / ${m.quote === 'USD' ? 'US-Dollar' : 'TetherUS'}${m.type === 'Perp' ? ' Perp' : ''}`;
    $('#legend').innerHTML = `
      <div class="lg-row lg-main">
        <span class="lg-sym" title="${esc(m.label)}">${esc(name)} · ${a.trevName || TF_LEGEND[st.tf]} · ${m.badge}</span>
        <span class="lg-ohlc" id="lgOhlc"></span>
      </div>
      <div class="lg-inds ${st.legendOpen ? '' : 'closed'}">
        ${a.isTpo ? `<div class="lg-row lg-ind" data-tpo="1"><span class="lg-title">TPO ${st.tpo.block} · Zeile ${a.fmt(a.tpoRowSize())} · VA ${st.tpo.vaPct} %</span><span class="lg-vals" id="tpoVals"></span><span class="lg-acts"><button data-act="tposet" title="TPO-Einstellungen">${ICON.gear}</button></span></div>` : ''}
        ${main.map(x => this.legendRow(x)).join('')}
      </div>
      ${main.length ? `<button class="lg-toggle" data-act="lgtoggle" title="Indikatoren ein-/ausklappen">${st.legendOpen ? ICON.chevUp : ICON.chev}<span>${main.length}</span></button>` : ''}`;
    this.renderPaneLegends();
    this.updateLegend();
  }
  legendRow(x) {
    const T = TYPES[x.type];
    return `<div class="lg-row lg-ind ${x.visible ? '' : 'off'}" data-uid="${x.uid}">
      <span class="lg-title">${esc(T.title(x.s, this.app.titleCtx()))}</span>
      <span class="lg-vals" data-vals></span>
      <span class="lg-acts">
        <button data-act="eye" title="${x.visible ? 'Ausblenden' : 'Einblenden'}">${x.visible ? ICON.eye : ICON.eyeOff}</button>
        <button data-act="set" title="Einstellungen">${ICON.gear}</button>
        <button data-act="del" title="Entfernen">${ICON.close}</button>
      </span></div>`;
  }
  onLegendClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b) {
      // Handy: Tippen auf eine Zeile zeigt Augen-/Einstellungs-Knopf (wie TradingView-App)
      const row = e.target.closest('.lg-ind, .plg');
      if (row && this.mobile) { const was = row.classList.contains('open'); $$('.lg-ind.open, .plg.open').forEach(r => r.classList.remove('open')); row.classList.toggle('open', !was); }
      return;
    }
    const a = this.app;
    if (b.dataset.act === 'lgtoggle') { a.state.legendOpen = !a.state.legendOpen; a._save(); this.renderLegend(); return; }
    if (b.dataset.act === 'tposet') { this.openTpoSettings(); return; }
    const uid = b.closest('[data-uid]')?.dataset.uid;
    if (!uid) return;
    if (b.dataset.act === 'eye') a.toggleIndicator(uid);
    if (b.dataset.act === 'set') this.openIndicatorSettings(uid);
    if (b.dataset.act === 'del') a.removeIndicator(uid);
  }
  updateLegend() {
    const a = this.app;
    const bars = a.bars;
    if (!bars.length) { $('#lgOhlc') && ($('#lgOhlc').innerHTML = ''); return; }
    const i = a.crossIdx != null && a.crossIdx < bars.length ? a.crossIdx : bars.length - 1;
    $('#legend')?.classList.toggle('xhair', a.crossIdx != null);
    const b = bars[i], p = bars[i - 1];
    const ch = p ? b.c - p.c : b.c - b.o, chp = p ? ch / p.c * 100 : 0;
    const cls = b.c >= b.o ? 'up' : 'dn';
    const o = $('#lgOhlc');
    if (o) o.innerHTML = `<span>O<b class="${cls}">${a.fmt(b.o)}</b></span><span>H<b class="${cls}">${a.fmt(b.h)}</b></span><span>L<b class="${cls}">${a.fmt(b.l)}</b></span><span>C<b class="${cls}">${a.fmt(b.c)}</b></span><b class="${ch >= 0 ? 'up' : 'dn'} chg">${ch >= 0 ? '+' : '−'}${a.fmt(Math.abs(ch))} (${fmtPct(chp)})</b>`;
    const tv = $('#tpoVals');
    if (tv && a.tpoSessions?.length) {
      const s = a.tpoSessions.find(x => i >= x.first && i < x.first + x.n) || a.tpoSessions[a.tpoSessions.length - 1];
      tv.innerHTML = s && s.poc != null ? `<span class="muted">POC</span><b style="color:#e91e63">${a.fmt(s.poc)}</b><span class="muted">VA</span><b style="color:#7c3aed">${a.fmt(s.val)} – ${a.fmt(s.vah)}</b><span class="muted">IB</span><b style="color:#2962ff">${a.fmt(s.ibLo)} – ${a.fmt(s.ibHi)}</b>` : '';
    }
    for (const row of $$('#legend .lg-ind[data-uid]')) {
      const ind = a.state.indicators.find(x => x.uid === row.dataset.uid);
      const T = ind && TYPES[ind.type];
      const d = ind && a.data.get(ind.uid);
      const box = row.querySelector('[data-vals]');
      if (!T || !d || !T.values || !ind.visible) { box.innerHTML = d?.note ? `<i>${esc(d.note)}</i>` : ''; continue; }
      const vals = T.values(ind.s, d, i).filter(v => Number.isFinite(v.v));
      box.innerHTML = vals.map(v => `<b style="color:${v.color}">${a.fmt(v.v)}</b>`).join('');
    }
    this.updatePaneValues(i);
  }

  // Panels unter dem Chart: Legenden an den Panel-Rand setzen
  renderPaneLegends() {
    const a = this.app;
    const box = $('#paneLegends');
    const list = a.state.indicators.filter(x => TYPES[x.type].pane === 'own');
    box.innerHTML = list.map(x => `<div class="plg ${x.visible ? '' : 'off'}" data-uid="${x.uid}">
      <span class="lg-title">${esc(TYPES[x.type].title(x.s, this.app.titleCtx()))}</span><span class="lg-vals" data-vals></span>
      <span class="lg-acts"><button data-act="eye">${x.visible ? ICON.eye : ICON.eyeOff}</button><button data-act="set">${ICON.gear}</button><button data-act="del">${ICON.close}</button></span></div>`).join('');
    this.placePaneLegends();
  }
  placePaneLegends() {
    const a = this.app;
    if (!a.chart) return;
    const wrapR = $('#chartwrap').getBoundingClientRect();
    for (const node of $$('#paneLegends .plg')) {
      const p = a.panes.get(node.dataset.uid);
      const first = p && Object.values(p.series)[0];
      const pane = first?.getPane?.();
      const pe = pane?.getHTMLElement?.();
      if (!pe) { node.style.display = 'none'; continue; }
      const r = pe.getBoundingClientRect();
      node.style.display = '';
      node.style.top = (r.top - wrapR.top + 4) + 'px';
      node.style.left = (r.left - wrapR.left + 8) + 'px';
    }
    this.placeZTable();
  }
  placeZTable() {
    const z = $('#ztable'), dv = $('#drvbox');
    if (!z || !this.app.chart) return;
    try {
      const w = this.app.chart.priceScale('right').width() + 10;
      if (this._zR !== w) { this._zR = w; z.style.right = w + 'px'; if (dv) dv.style.right = w + 'px'; this.placeFavBar(); }
      // Handy: unten rechts im Hauptchart (über den Panels), sonst oben rechts
      const zh = z.classList.contains('on') ? z.offsetHeight : 0;
      const top = this.mobile ? Math.max(8, this.app.chart.panes()[0].getHeight() - z.offsetHeight - 10) + 'px' : '8px';
      if (z.style.top !== top) z.style.top = top;
      // Kasten „Wer treibt die Bewegung?“ (ab 1.9.21): rechts unter der Z-Tabelle (Handy: darüber)
      if (dv) {
        const dt = (this.mobile ? Math.max(8, this.app.chart.panes()[0].getHeight() - zh - dv.offsetHeight - (zh ? 16 : 10)) : 8 + (zh ? zh + 6 : 0)) + 'px';
        if (dv.style.top !== dt) dv.style.top = dt;
      }
    } catch { /* egal */ }
  }
  // ================================================================ Kasten „Wer treibt die Bewegung?“ (Preis · Delta · Open Interest)
  updateDriverBox() {
    const a = this.app, box = $('#drvbox');
    if (!box) return;
    const ind = a.state.indicators.find(x => x.type === 'driver' && x.visible && a.visOnTf(x));
    const d = ind && a.data.get(ind.uid);
    if (!d) { if (box.classList.contains('on')) { box.classList.remove('on'); this.placeZTable(); } return; }
    const SHORT = { 2: 'Neue Longs', 1: 'Shorts schließen', '-2': 'Neue Shorts', '-1': 'Longs schließen' };
    const arrow = (x) => (x === 1 ? '▲' : x === -1 ? '▼' : x === 0 ? '→' : '–'), cls = (x) => (x === 1 ? 'zp' : x === -1 ? 'zn' : '');
    const pct = (v) => (Number.isFinite(v) ? nf(Math.abs(v) < 10 ? 1 : 0).format(Math.abs(v)) + ' %' : '');
    const html = `<div class="drv-h" title="Nach dem WEB3Vince Framework: sagt, wie stabil eine Bewegung ist – kein Einstiegssignal">Wer treibt die Bewegung?</div>` + (d.rows.length ? `<table><thead><tr><td></td><td>Preis</td><td>Delta</td><td>OI</td><td></td></tr></thead><tbody>${d.rows.map(r => {
      const tone = r.tone > 0 ? 'zp' : r.tone < 0 ? 'zn' : '';
      return `<tr title="${esc(r.text)}"><td>${esc(r.label)}</td><td class="${cls(r.P)}">${arrow(r.P)} ${pct(r.dp)}</td><td class="${cls(r.D)}">${r.D == null ? '–' : r.D === 1 ? '+' : r.D === -1 ? '−' : '±'}</td><td class="${cls(r.O)}">${arrow(r.O)} ${pct(r.doi)}</td><td class="drv-t ${tone}${Math.abs(r.tone) === 2 ? ' strong' : ''}">${esc(SHORT[r.tone] || (r.P === 0 ? 'seitwärts' : r.P == null || r.D == null || r.O == null ? 'Daten fehlen' : 'gemischt'))}</td></tr>`;
    }).join('')}</tbody></table>` : '') + (d.note ? `<div class="drv-n">${esc(d.note)}</div>` : '');
    if (box.innerHTML !== html) box.innerHTML = html;
    if (!box.classList.contains('on')) box.classList.add('on');
    this.placeZTable();
  }
  checkPaneLayout() {
    const a = this.app;
    if (!a.chart) return;
    const sig = a.chart.panes().map(p => p.getHeight()).join(',');
    if (sig !== this._paneSig) { this._paneSig = sig; this.placePaneLegends(); }
  }
  updatePaneValues(i) {
    const a = this.app;
    for (const node of $$('#paneLegends .plg')) {
      const ind = a.state.indicators.find(x => x.uid === node.dataset.uid);
      const d = ind && a.data.get(ind.uid);
      const box = node.querySelector('[data-vals]');
      if (!d) { box.innerHTML = ''; continue; }
      if (d.note) { box.innerHTML = `<i>${esc(d.note)}</i>`; continue; }
      const T = TYPES[ind.type];
      box.innerHTML = T.plots.map(pl => {
        const v = d.plots?.[pl.key];
        if (!v) return '';
        let x = v.values[i];
        if (!Number.isFinite(x)) { for (let k = i; k >= Math.max(0, i - 3); k--) if (Number.isFinite(v.values[k])) { x = v.values[k]; break; } }
        if (!Number.isFinite(x)) return '';
        const col = v.colors ? v.colors[i] : v.color;
        return `<b style="color:${col || 'inherit'}">${a.paneFmt(ind.type, x)}</b>`;
      }).join('') + (d.read ? `<i class="plg-read">${esc(d.read)}</i>` : '');   // Lesart in Worten (CVD-Vergleich, Funding gewichtet)
    }
  }

  // ================================================================ Z-Tabelle (RVWAP)
  updateZTable() {
    const a = this.app;
    const z = $('#ztable');
    const ind = a.state.indicators.find(x => x.type === 'rvwap' && x.visible && x.s.table);
    const d = ind && a.data.get(ind.uid);
    if (!d || !d.wins?.length) { z.classList.remove('on'); return; }
    z.classList.add('on');
    z.innerHTML = `<table><tbody>${d.wins.slice().sort((p, q) => q.days - p.days).map(w => {
      const v = w.z;
      const cls = !Number.isFinite(v) ? '' : v >= 2 ? 'zp2' : v > 0 ? 'zp' : v <= -2 ? 'zn2' : 'zn';
      return `<tr><td>${w.label}</td><td class="${cls}">${Number.isFinite(v) ? (v > 0 ? '+' : v < 0 ? '−' : '') + nf(1).format(Math.abs(v)) : '–'}</td></tr>`;
    }).join('')}</tbody></table>`;
    z.title = 'Z-Score: Abstand des Kurses zum Rolling VWAP in Standardabweichungen';
    this.placeZTable();
  }

  // ================================================================ Kopf (Preis), Titel
  updateHeader() {
    const a = this.app, st = a.state, m = a.market;
    const last = a.bars[a.bars.length - 1];
    let chg = NaN, chgAbs = NaN;
    const d = a.hub.stores.get(`${st.market}|${st.base}|1D`);
    if (last && d && d.bars.length) {
      const today = periodStart(Date.now(), 'day');
      const bar = d.bars[d.bars.length - 1];
      const open = bar.t === today ? bar.o : bar.c;
      chgAbs = last.c - open; chg = chgAbs / open * 100;
    }
    const px = last ? a.fmt(last.c) : '–';
    const win = APP.slot >= 10 && APP.slot <= 20 ? `Fenster ${APP.slot - 8} · ` : '';
    document.title = win + (last ? `${m.ticker(st.base)} ${px} · TQI Charts` : 'TQI Charts');
    const mh = $('#mhead');
    const key = `${st.market}|${st.base}`;
    if (mh && mh.dataset.key === key && $('.mh-px', mh)) {
      $('.mh-px b', mh).textContent = px;
      const sp = $('.mh-px span', mh);
      sp.className = chg >= 0 ? 'up' : 'dn';
      sp.textContent = Number.isFinite(chg) ? `${chgAbs >= 0 ? '+' : '−'}${a.fmt(Math.abs(chgAbs))} (${fmtPct(chg)})` : '';
    } else if (mh) {
      mh.dataset.key = key;
      const nm = m.local ? `${COIN_NAME[st.base] || st.base}` : `${COIN_NAME[st.base] || st.base} / ${m.quote === 'USD' ? 'Dollar' : 'TetherUS'}${m.type === 'Perp' ? ' Perp' : ''}`;
      mh.innerHTML = `<div class="mh-title">
          <button class="mh-sym" id="mhSym">${coinBadge(st.base, 24)}<b>${esc(nm)}</b><span class="status" id="mstatus"><i></i><span></span></span></button>
          <div class="mh-px"><b>${px}</b><span class="${chg >= 0 ? 'up' : 'dn'}">${Number.isFinite(chg) ? `${chgAbs >= 0 ? '+' : '−'}${a.fmt(Math.abs(chgAbs))} (${fmtPct(chg)})` : ''}</span></div>
        </div>
        <button class="mh-full" id="mhFull" title="Vollbild-Chart">${this.full ? ICON.fullExit : ICON.full}</button>`;
      $('#mhSym').onclick = () => this.openSymbolDialog();
      $('#mhFull').onclick = () => this.toggleFullscreen();
      this.setStatus(a.hub.status);
    }
    const wr = $(`.wl-row[data-base="${st.base}"] .wl-px`);
    if (wr && last) wr.textContent = px;
  }

  // ================================================================ Unten
  renderBottom() {
    const a = this.app, st = a.state;
    const ranges = [['1D', '1T'], ['5D', '5T'], ['1M', '1M'], ['3M', '3M'], ['6M', '6M'], ['1Y', '1J'], ['ALL', 'Alles']];
    $('#bottombar').innerHTML = `
      <div class="ranges">${ranges.map(([k, l]) => `<button class="tb sm" data-range="${k}">${l}</button>`).join('')}</div>
      <div class="grow"></div>
      <button class="tb sm clock" id="clock" title="Zeitzone wechseln"></button>
      <span class="sep"></span>
      <button class="tb sm ${st.pct ? 'on' : ''}" data-scale="pct" title="Prozent-Skala">%</button>
      <button class="tb sm ${st.log ? 'on' : ''}" data-scale="log" title="Log-Skala">log</button>
      <button class="tb sm" data-scale="auto" title="Automatisch skalieren">auto</button>`;
    $$('[data-range]').forEach(b => b.onclick = () => a.setRange(b.dataset.range));
    $('#clock').onclick = () => { a.setState({ tz: st.tz === 'utc' ? 'local' : 'utc' }, { render: false }); a.refreshTimeFormat(); this.tickClock(); };
    $$('[data-scale]').forEach(b => b.onclick = () => {
      const k = b.dataset.scale;
      if (k === 'auto') { a.chart.priceScale('right').setAutoScale(true); a.chart.timeScale().scrollToRealTime(); return; }
      if (k === 'pct') a.setState({ pct: !st.pct, log: false }, { render: false });
      if (k === 'log') a.setState({ log: !st.log, pct: false }, { render: false });
      a.applyScaleMode(); this.renderBottom();
    });
    this.tickClock();
  }
  tickClock() {
    const c = $('#clock');
    if (!c) return;
    const tz = this.app.tz;
    c.textContent = `${fmtTime(Date.now(), tz, true)} (${tz === 'UTC' ? 'UTC' : tzOffsetLabel(tz)})`;
  }

  // ================================================================ Rechts: Watchlist / Trades / Orderbuch
  renderRight() {
    const a = this.app, st = a.state;
    const tabs = [['watch', 'Watchlist', ICON.list], ['alerts', 'Alarme aller Coins', ICON.alert], ['scan', 'Scanner: Coins am Level, stärkste Bewegung, Volumen-Spikes, Funding', ICON.scan], ['tape', a.market.local ? 'Smart Tape (ATAS)' : 'Trades', ICON.tape], ['dom', a.market.local ? 'Orderbuch (ATAS)' : 'Orderbuch', ICON.dom], ['trader', 'TQI Trader', ICON.trade]];
    // ATAS (nur lokal): News & Wirtschaftskalender, Konto (nur anzeigen)
    if (ATAS_INFO) tabs.splice(5, 0, ['news', 'News & Kalender (ATAS)', ICON.news], ['acct', 'Konto (ATAS)', ICON.wallet]);
    $('#widgets').innerHTML = tabs.map(([k, l, ic]) => `<button class="wbtn2 ${st.rightOpen && st.rightPanel === k ? 'on' : ''}" data-panel="${k}" title="${l}">${ic}${k === 'alerts' ? '<i class="wb-n" id="apCount"></i>' : ''}</button>`).join('');
    this.renderAlertCount();
    $$('#widgets [data-panel]').forEach(b => b.onclick = () => {
      const k = b.dataset.panel;
      if (st.rightOpen && st.rightPanel === k) a.setState({ rightOpen: false }, { render: false });
      else a.setState({ rightOpen: true, rightPanel: k }, { render: false });
      this.renderRight();
      document.body.classList.toggle('right-closed', !a.state.rightOpen);
      if (k === 'trader' && a.state.rightOpen) a.trader.start();
      a.trader.redraw();
    });
    const p = st.rightPanel;
    const head = $('#rhead'), body = $('#rbody');
    $('#traderBtn')?.classList.toggle('on', !!a.trader?.open);
    body.onmouseenter = body.onmouseleave = null; this._wlHover = false;
    if (p === 'watch') {
      head.innerHTML = `<b>Watchlist</b><span class="muted" title="Alle Coins der Liste laufen über Binance Perp – außer du hast den Stern eines Coins in der Symbolsuche an einer anderen Börse gesetzt (dann steht die Börse an der Zeile).">${ATAS_INFO && a.market.local ? `${esc(ATAS_INFO.symbol)} über ATAS · Coins über Binance` : MARKETS[MAIN_MARKET].label}</span><div class="grow"></div><button class="tb icon" id="wlCols" title="Spalten wählen: Korrelation, Kurs, 24h-%, Volumen, Funding, Abstand zum nächsten Level">${ICON.cols}</button><button class="tb icon" id="wlAdd" title="Symbol hinzufügen">${ICON.plus}</button>`;
      const top = body.scrollTop;
      body.innerHTML = this.wlHeadHtml() + this.wlListHtml(18, true);
      body.scrollTop = top;
      this.applyWlCols(body);
      $('#wlAdd').onclick = () => this.openSymbolDialog(true);
      $('#wlCols').onclick = (e) => this.openWlCols(e.currentTarget);
      $$('.wl-head [data-sort]', body).forEach(h => h.onclick = () => {
        const k = h.dataset.sort, cur = st.wlSort;
        st.wlSort = !cur || cur.k !== k ? { k, d: -1 } : cur.d === -1 ? { k, d: 1 } : null;
        a._save(); this.renderRight();
      });
      $$('.wl-row', body).forEach(r => r.onclick = (e) => {
        if (e.target.closest('[data-star]')) { stars.toggle(r.dataset.base); this.renderRight(); return; }
        if (e.target.closest('[data-rm]')) { a.setState({ watchlist: st.watchlist.filter(x => x !== r.dataset.base) }, { render: false }); this.renderRight(); return; }
        a.setSymbol(r.dataset.base, r.dataset.m);
      });
      $$('.wl-sec[data-sec]', body).forEach(h => h.onclick = () => { st.wlFold = { ...(st.wlFold || {}), [h.dataset.sec]: !st.wlFold?.[h.dataset.sec] }; a._save(); this.renderRight(); });
      // Pfeiltasten hoch/runter wechseln den Coin, solange die Maus über der Watchlist steht (wie in TradingView)
      body.onmouseenter = () => { this._wlHover = true; }; body.onmouseleave = () => { this._wlHover = false; };
      this._wlHover = body.matches(':hover');
      this.loadWatchlist();
      this.loadCorr();
    } else if (p === 'alerts') {
      this.renderAlertsPanel(false);
    } else if (p === 'scan') {
      renderScan(this, false);
      this.loadWatchlist();
    } else if (p === 'tape' && a.market.local && a.atasUi) {
      a.atasUi.tape(head, body);
    } else if (p === 'dom' && a.market.local && a.atasUi) {
      a.atasUi.dom(head, body);
    } else if (p === 'news' && a.atasUi) {
      a.atasUi.news(head, body);
    } else if (p === 'acct' && a.atasUi) {
      a.atasUi.acct(head, body);
    } else if (p === 'tape') {
      head.innerHTML = `<b>Trades</b><span class="muted">${a.market.label}</span><div class="grow"></div><label class="mini">ab <input id="tapeMin" type="number" min="0" step="1000" value="${st.tapeMin || 0}"> $</label>`;
      body.innerHTML = `<div class="tp-head"><span>Zeit</span><span>Preis</span><span>Größe $</span></div><div id="tapeList" class="tape"></div>`;
      $('#tapeMin').onchange = (e) => { a.setState({ tapeMin: Math.max(0, +e.target.value || 0) }, { render: false }); this.renderTape(); };
      this.renderTape();
    } else if (p === 'trader') {
      a.trader.renderInto(head, body);
    } else if (p === 'dom') {
      head.innerHTML = `<b>Orderbuch</b><span class="muted">${a.market.label}</span><div class="grow"></div><label class="mini">Schritt <select id="domStep">${[0, 0.01, 0.1, 1, 5, 10, 25, 50, 100].map(v => `<option value="${v}" ${+st.domStep === v ? 'selected' : ''}>${v === 0 ? 'auto' : nf(v < 1 ? 2 : 0).format(v)}</option>`).join('')}</select></label>`;
      body.innerHTML = `<div id="domBox" class="dom"><div class="muted pad">${a.market.dom ? 'verbinde …' : 'Für diese Börse gibt es kein öffentliches Orderbuch.'}</div></div>`;
      $('#domStep').onchange = (e) => { a.setState({ domStep: +e.target.value }, { render: false }); this.renderDom(); };
    }
    this.reconnectDom();
    // Breite der Leiste: Watchlist mit zusätzlichen Spalten und der Scanner brauchen mehr Platz; in der Heatmap-Zelle der
    // Ansicht „Ausführung“ in schmalen Zellen etwas weniger, damit der Heatmap Platz bleibt
    const rw = p === 'watch' ? this.wlWidth() : p === 'scan' ? 348 : APP.ex === 'heat' && window.innerWidth < 900 ? 240 : 300;
    if (rw !== this._rw) { this._rw = rw; document.body.style.setProperty('--rw', rw + 'px'); }
    this.syncBookCol();
  }
  /**
   * Orderbuch-Spalte neben der Preisachse zeigen oder wegnehmen: an, solange ein sichtbarer Indikator „Orderbuch-Heatmap
   * & DOM“ die Einstellung „Eigene Spalte“ hat und die Börse ein öffentliches Orderbuch liefert (nicht im TPO-Chart).
   */
  syncBookCol() {
    const a = this.app, bc = this.bookCol;
    if (!bc) return;
    const ind = !a.market.local && a.market.dom && !a.isTpo ? a.state.indicators.find(x => x.type === 'liqheat' && x.visible && x.s.col && a.visOnTf(x)) : null;
    const on = !!ind;
    if (on) {
      const w = Math.max(80, Math.min(260, Math.round(+ind.s.colW || 140)));
      const ww = APP.ex === 'heat' && window.innerWidth < 900 ? Math.min(w, 112) : w;
      if (ww !== this._obw) { this._obw = ww; document.body.style.setProperty('--obw', ww + 'px'); }
    }
    if (on !== bc.on) { bc.set(on); document.body.classList.toggle('ob-on', on); }
  }

  // ---------------------------------------------------------------- Watchlist-Spalten (ab 1.9.7)
  /** Eingeschaltete Spalten in fester Reihenfolge. Auf dem Handy bleiben es die drei wichtigsten. */
  wlCols() {
    const c = { ...WL_COLS_DEFAULT, ...(this.app.state.wlCols || {}) };
    const keys = WL_COLS.map(x => x[0]).filter(k => c[k]);
    return this.mobile ? keys.filter(k => ['rho', 'px', 'chg'].includes(k)) : keys;
  }
  wlWidth() { return 300 + this.wlCols().reduce((n, k) => n + ({ vol: 60, fund: 64, lvl: 118 }[k] || 0), 0); }
  applyWlCols(box) {
    const w = { rho: '34px', px: 'minmax(62px, 1fr)', chg: '58px', vol: '54px', fund: '58px', lvl: '112px' };
    box.style.setProperty('--wlc', ['minmax(84px, 1.2fr)', ...this.wlCols().map(k => w[k])].join(' '));
  }
  wlHeadHtml() {
    const sort = this.app.state.wlSort;
    return `<div class="wl-head"><span>Symbol</span>${this.wlCols().map(k => { const c = WL_COLS.find(x => x[0] === k); return `<span class="wl-h-${k} ${sort?.k === k ? 'sorted' : ''}" data-sort="${k}" title="${c[2]} – klicken: sortieren">${c[1]}${sort?.k === k ? (sort.d < 0 ? ' ↓' : ' ↑') : ''}</span>`; }).join('')}</div>`;
  }
  /** Wert einer Spalte zum Sortieren (fehlt er, steht die Zeile unten). */
  wlSortVal(b, k) {
    const t = this.wl.get(b);
    if (k === 'rho') return this.corr.get(b)?.r;
    if (k === 'px') return t?.last;
    if (k === 'chg') return t?.chg;
    if (k === 'vol') return t?.vol;
    if (k === 'fund') return t?.fund;
    if (k === 'lvl') { const n = this.wlLevel(b); return n ? -Math.abs(n.d) : undefined; }
    return undefined;
  }
  /** Nächstes Level eines Coins (aus dem Level-Scanner) oder null. */
  wlLevel(b) {
    const a = this.app, t = this.wl.get(b);
    const px = (b === a.state.base ? a.bars[a.bars.length - 1]?.c : null) ?? t?.last;
    if (!(px > 0) || (ATAS_INFO && b === ATAS_INFO.symbol)) return null;
    return a.scan.nearest(stars.has(b) ? this.starMarket(b) : this.wlMarket(b), b, px);
  }
  /** Inhalt einer Zelle der Watchlist. */
  wlCellHtml(b, k) {
    const t = this.wl.get(b);
    if (k === 'rho') return `<span class="wl-rho" data-rho="${esc(b)}">${this.rhoHtml(b)}</span>`;
    if (k === 'px') return `<span class="wl-px">${t?.last != null ? fmtPrice(t.last) : '…'}</span>`;
    if (k === 'chg') return `<span class="wl-ch ${(t?.chg ?? 0) >= 0 ? 'up' : 'dn'}">${t && Number.isFinite(t.chg) ? fmtPct(t.chg) : ''}</span>`;
    if (k === 'vol') return `<span class="wl-vol" title="Umsatz der letzten 24 Stunden in $">${t && t.vol > 0 ? fmtCompact(t.vol, t.vol >= 1e9 ? 1 : 0) : ''}</span>`;
    if (k === 'fund') return `<span class="wl-fund ${t && t.fund > 0.03 ? 'hi' : t && t.fund < 0 ? 'neg' : ''}" title="${t && Number.isFinite(t.fund) ? 'Funding-Rate je Abrechnung' + (t.fundH ? ' (alle ' + t.fundH + ' Stunden)' : '') + '. Plus: Longs zahlen an Shorts.' : 'Funding nur bei Perpetuals'}">${t && Number.isFinite(t.fund) ? (t.fund >= 0 ? '+' : '−') + nf(3).format(Math.abs(t.fund)) + ' %' : ''}</span>`;
    if (k === 'lvl') {
      const n = this.wlLevel(b);
      return `<span class="wl-lvl ${n && Math.abs(n.d) <= this.app.scan.cfg.near ? 'hit' : ''}" title="${n ? `Nächstes Level: ${esc(n.n)} bei ${esc(fmtPrice(n.p))} (${n.d >= 0 ? 'über' : 'unter'} dem Kurs). Auswahl der Level im Scanner.` : 'Nächstes Level (pW / pM / pQ / pY-VWAP, Naked POC) – wird geladen'}">${n ? `<i>${esc(n.n.replace(/^nPOC.*/, 'nPOC'))}</i> ${(n.d >= 0 ? '+' : '−') + nf(Math.abs(n.d) < 10 ? 2 : 1).format(Math.abs(n.d))} %` : ''}</span>`;
    }
    return '';
  }
  /** Menü: Spalten ein- und ausschalten. */
  openWlCols(anchor) {
    const st = this.app.state, c = { ...WL_COLS_DEFAULT, ...(st.wlCols || {}) };
    const box = el(`<div class="menu w300">${WL_COLS.map(([k, , t, name]) => `<div class="mi lay" data-col="${k}" title="${t}"><span><b>${name}</b></span><i class="sw-t ${c[k] ? 'on' : ''}"></i></div>`).join('')}<div class="msep"></div><div class="mi muted"><span>Klick auf einen Spaltenkopf sortiert die Abteilungen. Die Level kommen aus dem Scanner (Radar rechts).</span></div></div>`);
    box.onclick = (e) => {
      const it = e.target.closest('[data-col]'); if (!it) return;
      st.wlCols = { ...c, [it.dataset.col]: !c[it.dataset.col] };
      if (st.wlSort && !st.wlCols[st.wlSort.k]) st.wlSort = null;
      this.app._save(); this.closePop(); this.renderRight();
    };
    this.pop(anchor, box);
  }
  /** Neuer Alarm an einem Preis für irgendeinen Coin (z. B. aus dem Scanner): im offenen Chart als Linie, sonst im Speicher des Coins. */
  addAlertFor(base, p, note = '') {
    const a = this.app;
    if (!(p > 0) || !/^[A-Z0-9]{1,20}$/.test(base)) return false;
    const last = (base === a.state.base ? a.bars[a.bars.length - 1]?.c : null) ?? this.wl.get(base)?.last;
    const cond = last > 0 ? (p > last ? 'up' : 'down') : 'cross';
    if (base === a.state.base) {
      const it = a.drawings.addAt('alert', p);
      if (!it) return false;
      it.cond = cond; if (note) it.note = note;
      a.drawings._changed();
    } else {
      const key = 'tqi-charts:draw:' + base, t = Math.floor(Date.now() / 60000) * 60000;
      let list = [];
      try { const l = JSON.parse(localStorage.getItem(key) || '[]'); if (Array.isArray(l)) list = l; } catch { /* neu anfangen */ }
      list.push({ id: Math.random().toString(36).slice(2, 10), type: 'alert', pts: [{ t, p }, { t, p }], color: '#131722', width: 1, cond, ...(bellCfg().repeat ? { rep: true } : {}), ...(note ? { note } : {}) });
      try { localStorage.setItem(key, JSON.stringify(list)); } catch { this.toast('Speicher voll – Alarm nicht gesetzt', 'error'); return false; }
      a.alerts?.askPermission(); a.alertWatch?.refresh(); a.sync?.dirty(); a.remoteWatch?.soon();
    }
    this.toast(`Alarm gesetzt: ${base} ${cond === 'up' ? '↑' : cond === 'down' ? '↓' : '↕'} ${fmtPrice(p)}${note ? ' · ' + note : ''}${bellCfg().repeat ? ' · dauerhaft' : ''}`, 'info', 3500);
    this.renderAlertCount();
    return true;
  }

  /**
   * Eine Watchlist-Zeile: Stern, Coin, letzter Kurs, Änderung; rm = Knopf „Entfernen“ (nur Watchlist, nicht Sternliste).
   * Läuft der Coin nicht über Binance Perp (Stern an einer anderen Börse, oder es gibt ihn dort nicht), steht die Börse klein
   * unter dem Namen (so bleibt der Name in der schmalen Spalte ganz lesbar).
   */
  wlRowHtml(b, badge, rm, star = false) {
    const st = this.app.state, t = this.wl.get(b), on = stars.has(b), m = star ? this.starMarket(b) : this.wlMarket(b);
    return `<div class="wl-row ${b === st.base ? 'on' : ''}" data-base="${esc(b)}" data-m="${m}">
          <span class="wl-sym"><button class="wl-star ${on ? 'on' : ''}" data-star="${esc(b)}" title="${on ? 'Stern entfernen' : 'Stern setzen – kommt in „Korrelation (Altcoins)“'}">${on ? ICON.starFill : ICON.star}</button>${coinBadge(b, badge)}${m !== MAIN_MARKET && !MARKETS[m].local
            ? `<span class="wl-nm" title="${esc(MARKETS[m].ticker(b))} · ${esc(b)} läuft hier über ${esc(MARKETS[m].label)}${stars.market(b) === m ? ' (dort hängt der Stern)' : ' (bei Binance gibt es ihn nicht als Perpetual)'}"><b>${esc(b)}</b><small class="wl-ex">${esc(MARKETS[m].exchange + (MARKETS[m].type === 'Spot' && Object.values(MARKETS).some(x => x.exchange === MARKETS[m].exchange && x.type !== 'Spot') ? ' Spot' : ''))}</small></span>`
            : `<b title="${esc(MARKETS[m].ticker(b))} · ${esc(MARKETS[m].label)}">${esc(b)}</b>`}</span>
          ${this.wlCols().map(k => this.wlCellHtml(b, k)).join('')}
          ${rm ? `<button class="wl-x" data-rm="${esc(b)}" title="Entfernen">${ICON.close}</button>` : ''}
        </div>`;
  }
  /** Haupt-Symbole ganz oben in der Watchlist: Bitcoin (im lokalen Terminal davor das ATAS-Symbol, z. B. NQ). */
  wlMain() { return [...new Set([...(ATAS_INFO ? [ATAS_INFO.symbol] : []), 'BTC'])]; }
  /**
   * Watchlist in Abteilungen wie in TradingView (ab 1.9.6), jede zum Auf- und Zuklappen:
   * Bitcoin (Main) ganz oben · „Korrelation (Altcoins)“ = alle Coins mit Stern · „Weitere Coins“ = der Rest.
   * Alles auf Binance Perp, außer ein Stern hängt an einer anderen Börse (die Zeile zeigt dann die Börse).
   */
  wlListHtml(badge, rm) {
    const st = this.app.state, fold = st.wlFold || {};
    const main = this.wlMain(), fav = stars.list().filter(b => !main.includes(b));
    let rest = st.watchlist.filter(b => !fav.includes(b) && !main.includes(b)), favS = fav;
    const so = st.wlSort;
    if (so && this.wlCols().includes(so.k)) {
      const by = (l) => l.map((b, i) => [b, this.wlSortVal(b, so.k), i]).sort((x, y) => (Number.isFinite(x[1]) ? 0 : 1) - (Number.isFinite(y[1]) ? 0 : 1) || (Number.isFinite(x[1]) ? so.d * (x[1] - y[1]) : 0) || x[2] - y[2]).map(x => x[0]);
      rest = by(rest); favS = by(fav);
    }
    const sec = (k, title, hint, rows, cls = '') => !rows.length ? '' :
      `<div class="wl-sec ${cls} ${fold[k] ? 'folded' : ''}" data-sec="${k}" title="${hint} – klicken zum Auf-/Zuklappen"><i class="wl-chev">${ICON.chev}</i><span>${title}</span><small>${rows.length}</small></div>` + (fold[k] ? '' : rows.join(''));
    return sec('main', main.length > 1 ? 'Main' : 'Bitcoin · Main', 'Dein Hauptmarkt', main.map(b => this.wlRowHtml(b, badge, false, stars.has(b))))
      + sec('corr', 'Korrelation (Altcoins)', 'Alle Coins mit Stern – auf Binance Perp oder an der Börse, an der du den Stern gesetzt hast', favS.map(b => this.wlRowHtml(b, badge, false, true)), 'star-sec')
      + sec('rest', 'Weitere Coins', 'Restliche Watchlist', rest.map(b => this.wlRowHtml(b, badge, rm)));
  }
  /** Korrelation eines Coins mit BTC als kleiner Wert (0,46) – leer bei BTC, ATAS-Symbolen und solange sie nicht geladen ist. */
  rhoHtml(b) {
    const c = this.corr.get(b);
    if (!c || !Number.isFinite(c.r)) return '';
    // Rang-Korrelation und „gleiche Richtung“ dazu: einzelne Ausreißer-Tage (Crash, Pump) verzerren den normalen Wert
    const more = (Number.isFinite(c.rs) ? ` Rang-Korrelation ${nf(2).format(c.rs)} (einzelne Ausreißer-Tage zählen dort nicht stärker als andere).` : '')
      + (Number.isFinite(c.same) ? ` An ${c.same} % der Tage, an denen BTC sich mehr als 1 % bewegt, läuft der Coin in dieselbe Richtung.` : '');
    return `<i class="${c.r < 0.5 ? 'lo' : c.r < 0.7 ? 'mid' : 'hi'}" title="Korrelation mit BTC: ${nf(2).format(c.r)} (Tagesrenditen, ${c.n} Tage, Binance Perp).${more} Unter 0,5 läuft der Coin weitgehend eigenständig.">${nf(2).format(c.r)}</i>`;
  }
  /**
   * Korrelation der Tagesrenditen jedes Watchlist-Coins mit BTC über 90 Tage (abgeschlossene Tageskerzen): BTC von Binance
   * Perp, der Coin von seinem Markt (Binance Perp – oder die Börse seines Sterns). Wird 6 Stunden im Browser gemerkt; neue
   * Coins werden nachgeladen. Werte von vor 1.9.20 (Bybit Perp) werden einmal neu gerechnet.
   */
  async loadCorr() {
    const a = this.app, st = a.state, mk = MARKETS[MAIN_MARKET];
    if (!mk?.ad?.fetchPage || this._corrBusy) return;
    if (!(st.rightOpen && st.rightPanel === 'watch' && !this.mobile) && !this._mWatch) return;   // nur, wenn die Watchlist zu sehen ist
    const KEY = 'tqi-charts:corr', MAXAGE = 6 * 3600e3, N = 90;
    let cache = null;
    try { cache = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { /* egal */ }
    if (!cache || typeof cache !== 'object' || cache.src !== MAIN_MARKET || !(Date.now() - cache.t < MAXAGE)) { cache = { t: Date.now(), src: MAIN_MARKET, v: {} }; this.corr.clear(); }
    for (const [b, x] of Object.entries(cache.v || {})) if (Array.isArray(x)) this.corr.set(b, { r: x[0], n: x[1], rs: x[2], same: x[3] });
    const skip = new Set(['BTC', ...(ATAS_INFO ? [ATAS_INFO.symbol] : [])]);
    const todo = [...new Set([...stars.list(), ...st.watchlist])].filter(b => !skip.has(b) && !(b in cache.v));
    const paint = () => { for (const e of $$('.wl-rho[data-rho]')) e.innerHTML = this.rhoHtml(e.dataset.rho); };
    paint();
    if (!todo.length) return;
    this._corrBusy = true;
    try {
      const rets = async (b) => {
        const cm = b === 'BTC' ? mk : (MARKETS[coinMarket(b)] || mk);
        const m1 = cm.ad?.fetchPage && cm.ad.intervals?.['1D'] && !cm.local ? cm : mk;
        const bars = await m1.ad.fetchPage(m1.inst(b), '1D', { limit: N + 12 });
        const day = Math.floor(Date.now() / 864e5) * 864e5;           // laufende Tageskerze weglassen
        const done = bars.filter(k => k.t < day && k.c > 0);
        const m = new Map();
        for (let i = 1; i < done.length; i++) m.set(done[i].t, Math.log(done[i].c / done[i - 1].c));
        return m;
      };
      const btc = this._corrBtc && Date.now() - this._corrBtc.t < MAXAGE ? this._corrBtc.m : await rets('BTC');
      this._corrBtc = { t: Date.now(), m: btc };
      for (let i = 0; i < todo.length; i += 4) {
        await Promise.allSettled(todo.slice(i, i + 4).map(async (b) => {
          try {
            const m = await rets(b);
            const ts = [...m.keys()].filter(t => btc.has(t)).sort((x, y) => x - y).slice(-N);
            if (ts.length < 30) { cache.v[b] = [null, ts.length]; return; }
            const x = ts.map(t => btc.get(t)), y = ts.map(t => m.get(t));
            const mx = x.reduce((p, c) => p + c, 0) / x.length, my = y.reduce((p, c) => p + c, 0) / y.length;
            let sxy = 0, sxx = 0, syy = 0;
            for (let k = 0; k < x.length; k++) { sxy += (x[k] - mx) * (y[k] - my); sxx += (x[k] - mx) ** 2; syy += (y[k] - my) ** 2; }
            const r = sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
            // Rang-Korrelation (Spearman) und Anteil der Tage mit gleicher Richtung, wenn BTC sich mehr als 1 % bewegt
            const rk = (v) => { const o = v.map((e, k) => [e, k]).sort((p, q) => p[0] - q[0]), out = new Array(v.length); for (let k = 0; k < o.length;) { let j = k; while (j + 1 < o.length && o[j + 1][0] === o[k][0]) j++; for (let q = k; q <= j; q++) out[o[q][1]] = (k + j) / 2 + 1; k = j + 1; } return out; };
            const rx = rk(x), ry = rk(y), mr = (x.length + 1) / 2;
            let rxy = 0, rxx = 0, ryy = 0, same = 0, moved = 0;
            for (let k = 0; k < x.length; k++) {
              rxy += (rx[k] - mr) * (ry[k] - mr); rxx += (rx[k] - mr) ** 2; ryy += (ry[k] - mr) ** 2;
              if (Math.abs(x[k]) > 0.01) { moved++; if (Math.sign(x[k]) === Math.sign(y[k])) same++; }
            }
            const rs = rxx > 0 && ryy > 0 ? Math.round(rxy / Math.sqrt(rxx * ryy) * 1000) / 1000 : null;
            const sm = moved >= 10 ? Math.round(same / moved * 100) : null;
            cache.v[b] = [r == null ? null : Math.round(r * 1000) / 1000, ts.length, rs, sm];
            if (r != null) this.corr.set(b, { r, n: ts.length, rs, same: sm });
          } catch { /* auf dieser Börse nicht vorhanden: ohne Wert */ }
        }));
        paint();
      }
      try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* Speicher voll */ }
    } catch { /* BTC nicht geladen: später noch einmal */ } finally { this._corrBusy = false; }
  }

  // ================================================================ Rechts: Alarme aller Coins
  /** Alle Alarm-Linien je Symbol: die des offenen Charts direkt aus dem Chart, alle anderen aus den Zeichnungs-Speichern. */
  alertGroups() {
    const a = this.app, st = a.state;
    const own = a.alerts.list().map(it => ({ id: it.id, base: st.base, p: it.pts[0].p, cond: it.cond || 'cross', note: it.note || '', fired: it.fired || 0, rep: it.rep === true, own: it, dyn: !!it.link }));
    const ids = new Set(own.map(x => x.id));
    const groups = new Map();
    if (own.length) groups.set(st.base, own);
    for (const [base, list] of allAlerts({ includeFired: true })) {
      const l = list.filter(x => !ids.has(x.id));
      if (l.length) groups.set(base, [...(groups.get(base) || []), ...l]);
    }
    const rank = (b) => b === st.base ? 0 : b === 'BTC' ? 1 : 2;
    return [...groups.entries()].sort((x, y) => rank(x[0]) - rank(y[0]) || x[0].localeCompare(y[0]))
      .map(([base, list]) => [base, list.sort((x, y) => (!!x.fired - !!y.fired) || y.p - x.p)]);
  }
  /**
   * Einen Alarm auf „dauerhaft“ bzw. „nur einmal“ stellen (ab 1.9.16) – überall, wo er liegt (offener Chart, andere
   * Vorlagen, Zellen und Coins).
   */
  setAlarmRepeat(id, on) {
    const a = this.app, d = a.drawings;
    const own = d.items.find(x => x.id === id && x.type === 'alert');
    if (own) { if (on) own.rep = true; else delete own.rep; d._changed(); }
    setRepeatId(id, on, d._key || null);
    a.alertWatch?.refresh(); a.remoteWatch?.soon?.();
    if (!own) a.sync?.dirty?.();
  }
  /** Alle Alarme aller Coins auf „dauerhaft“ bzw. „nur einmal“ stellen. */
  setAllAlarmsRepeat(on) {
    const a = this.app, d = a.drawings;
    if (setRepeatList(d.items, on)) d._changed();
    setRepeatAll(on, d._key || null);
    a.alertWatch?.refresh(); a.sync?.dirty?.(); a.remoteWatch?.soon?.();
  }
  /** Zahl der aktiven Alarme am Glocken-Knopf rechts. */
  renderAlertCount() {
    const e = $('#apCount');
    if (!e) return;
    let n = 0;
    try { n = this.alertGroups().reduce((k, [, l]) => k + l.filter(x => !x.fired).length, 0); } catch { /* Chart noch nicht bereit */ }
    e.textContent = n ? String(n) : ''; e.hidden = !n;
  }
  /** Neuer Alarm für das offene Symbol bei einem eingegebenen Preis. */
  newAlertPrompt() {
    const a = this.app, last = a.bars[a.bars.length - 1];
    if (!last) return false;
    const v = prompt(`Alarm für ${a.market.ticker(a.state.base)} bei Preis`, String(Math.round(last.c * 1e6) / 1e6).replace('.', ','));
    if (v == null) return false;
    const p = parsePriceNear(v, last.c);
    if (!(p > 0)) { this.toast('Ungültiger Preis', 'error'); return false; }
    const it = a.drawings._create('alert', { t: last.t, p });
    it.cond = p > last.c ? 'up' : 'down';
    a.drawings._finish(it);
    return true;
  }
  /** Alarm-Leiste rechts: alle Alarme aller Coins, je Coin gruppiert. soft = nur neu zeichnen, wenn sich etwas geändert hat. */
  renderAlertsPanel(soft = false) {
    const a = this.app, st = a.state, head = $('#rhead'), body = $('#rbody');
    if (!head || !body || !a.alerts) return;
    const groups = this.alertGroups();
    const lastOf = (base) => base === st.base ? a.bars[a.bars.length - 1]?.c : this.wl.get(base)?.last;
    const pushOn = !!(a.lvAlerts.cfg.push && a.lvAlerts.pushReady);
    const log = alarmLog();
    let lastPush = null; try { lastPush = JSON.parse(localStorage.getItem('tqi-charts:push-last') || 'null'); } catch { /* egal */ }
    const pushErr = pushOn && lastPush && lastPush.failed ? (lastPush.errors || []).join(' · ') : '';
    const histFold = !!st.wlFold?.hist, histAll = !!this._apHistAll;
    const rw = a.remoteWatch?.status?.() || null;
    const foreign = a.remoteWatch?.foreignList?.() || [];
    const sig = JSON.stringify([st.base, pushOn, pushErr, histFold, histAll, log.length, log[0]?.t || 0, rw && [rw.on, rw.state, rw.n, rw.devices.length], foreign.map(o => [o.id, o.p, o.cond, o.dev, o.fired || 0, +o.rep || 0]), bellCfg().bell, bellCfg().repeat, groups.map(([b, l]) => [b, Math.round((lastOf(b) || 0) / (l[0]?.p || 1) * 2000), l.map(o => [o.id, o.p, o.cond, o.note, o.fired || 0, !!o.rep])])]);
    this.renderAlertCount();
    if (soft && sig === this._apSig && $('#apList', body)) return;
    this._apSig = sig;
    const nAct = groups.reduce((n, [, l]) => n + l.filter(x => !x.fired).length, 0);
    const cond = (c) => (ALERT_CONDS.find(x => x[0] === c) || ALERT_CONDS[0])[1];
    head.innerHTML = `<b>Alarme</b><span class="muted">${nAct} aktiv · alle Coins</span><div class="grow"></div><button class="tb sm" id="apLine" title="Alarm an eine Linie hängen (Trendlinie, VWAP, Band …) – er wandert mit ihr mit">auf Linie</button><button class="tb icon" id="apNew" title="Neuer Alarm für ${esc(a.market.ticker(st.base))} (im Chart: Alt+A beim aktuellen Kurs)">${ICON.plus}</button>`;
    const top = body.scrollTop;
    body.innerHTML = `<div class="ap-top"><label class="chk" title="Der Wecker klingelt, bis du ihn wegklickst (höchstens 5 Minuten)"><input type="checkbox" id="apBell" ${bellCfg().bell ? 'checked' : ''}><i></i><span>Wecker</span></label><label class="chk" title="Neue Alarme dauerhaft: sie bleiben und klingeln bei jeder neuen Berührung (frühestens wieder nach ${esc(repeatText())}) statt nur einmal. Je Alarm umschalten: „1×“ bzw. „∞“ in seiner Zeile."><input type="checkbox" id="apRep" ${bellCfg().repeat ? 'checked' : ''}><i></i><span>Dauerhaft</span></label><div class="grow"></div><button class="tb sm ${pushOn && !pushErr ? 'ok' : 'warn'}" id="apPush" title="${pushErr ? 'Die letzte Handy-Nachricht ging nicht raus: ' + esc(pushErr) : 'Nachricht aufs Handy, wenn ein Alarm auslöst'}">${pushErr ? 'Handy: Fehler' : pushOn ? 'Handy: an' : 'Handy einrichten'}</button></div>
      ${pushErr ? `<div class="ap-warn">Die letzte Handy-Nachricht ging nicht raus (${esc(pushErr)}). Auf „Handy: Fehler“ drücken und „Test senden“.</div>` : ''}
      <div id="apList">${groups.length ? groups.map(([base, list]) => {
        const last = lastOf(base);
        return `<div class="wl-sec ap-sec ${base === st.base ? 'cur' : ''}" data-go="${esc(base)}" title="${base === st.base ? 'Dieser Chart' : 'Klicken: ' + esc(base) + ' öffnen'}">${coinBadge(base, 16)}<span>${esc(base)}</span><small>${list.filter(x => !x.fired).length} aktiv${last > 0 ? ' · ' + esc(fmtPrice(last)) : ''}</small></div>`
          + list.map(o => {
            const d = last > 0 ? (o.p / last - 1) * 100 : null;
            return `<div class="ap-row ${o.fired ? 'fired' : ''}" data-id="${esc(o.id)}" data-base="${esc(base)}"><span class="ap-dir ${o.cond}">${o.cond === 'up' ? '↑' : o.cond === 'down' ? '↓' : '↕'}</span><span class="ap-main" ${o.dyn ? 'title="Der Alarm hängt an einer Linie und wandert mit ihr mit"' : ''}><b>${esc(fmtPrice(o.p))}</b><small>${o.dyn ? '↝ ' : ''}${esc(cond(o.cond))}${o.note ? ' · ' + esc(o.note) : ''}</small></span><span class="ap-st">${o.fired ? (o.rep ? 'ruht bis<br>' + esc(fmtTime(o.fired + repeatPauseMs(), a.tz, true)) : 'ausgelöst<br>' + esc(fmtDateTime(o.fired, a.tz))) : d != null ? 'noch ' + (d >= 0 ? '+' : '−') + nf(Math.abs(d) < 10 ? 2 : 1).format(Math.abs(d)) + ' %' : 'aktiv'}</span><button class="tb icon ap-rep ${o.rep ? 'on' : ''}" data-rep title="${o.rep ? 'Dauerhaft: klingelt bei jeder neuen Berührung – klicken: nur einmal' : 'Klingelt nur einmal und ist dann aus – klicken: dauerhaft'}">${o.rep ? '∞' : '1×'}</button>${o.fired ? `<button class="tb icon" data-arm title="Wieder aktivieren">${ICON.reset}</button>` : ''}<button class="tb icon" data-del title="Löschen">${ICON.trash}</button></div>`;
          }).join('');
      }).join('') : '<div class="muted pad">Noch keine Alarme. Oben auf „+“ drücken, im Chart Alt+A (Alarm beim aktuellen Kurs) oder das Werkzeug „Alarm“ (Glocke) wählen und auf den Preis tippen.</div>'}</div>
      ${foreign.length ? `<div class="wl-sec ap-sec ap-fsec" title="Alarme, die du an einem anderen verbundenen Gerät gesetzt hast – dieses Gerät prüft sie mit. Löschen: am jeweiligen Gerät."><span>Andere Geräte</span><small>${foreign.filter(o => !o.fired).length} aktiv · werden hier mit geprüft</small></div>` + foreign.map(o => {
        const last = lastOf(o.base), d = last > 0 ? (o.p / last - 1) * 100 : null;
        return `<div class="ap-row ap-frow ${o.fired ? 'fired' : ''}" data-fbase="${esc(o.base)}" title="${esc(o.base)} öffnen"><span class="ap-dir ${o.cond}">${o.cond === 'up' ? '↑' : o.cond === 'down' ? '↓' : '↕'}</span><span class="ap-main"><b>${esc(o.base)} ${esc(fmtPrice(o.p))}</b><small>${esc(o.dev)} · ${esc(cond(o.cond))}${+o.rep > 0 ? ' · dauerhaft' : ''}${o.note ? ' · ' + esc(o.note) : ''}</small></span><span class="ap-st">${o.fired ? (+o.rep > 0 ? 'ruht' : 'ausgelöst') : d != null ? `noch ${d >= 0 ? '+' : '−'}${nf(Math.abs(d) < 10 ? 2 : 1).format(Math.abs(d))} %` : 'aktiv'}</span></div>`;
      }).join('') : ''}
      <div class="wl-sec ap-hist-h ${histFold ? 'folded' : ''}" id="apHistH" title="Was hat wann ausgelöst – klicken zum Auf-/Zuklappen"><i class="wl-chev">${ICON.chev}</i><span>Verlauf</span><small>${log.length}</small>${log.length && !histFold ? '<button class="tb sm" id="apHistClear" title="Verlauf leeren">leeren</button>' : ''}</div>
      ${histFold ? '' : `<div id="apHist">${log.length ? log.slice(0, histAll ? 300 : 40).map(o => `<div class="ap-hrow" data-hb="${esc(o.b || '')}" title="${esc(o.x)}${o.b ? ' – klicken: ' + esc(o.b) + ' öffnen' : ''}"><span class="ap-ht">${esc(fmtDateTime(o.t, a.tz))}</span><span class="ap-hx">${o.k === 'l' ? '<i class="ap-hk">Level</i>' : o.k === 's' ? '<i class="ap-hk">Signal</i>' : ''}${o.src === 'vps' ? '<i class="ap-hk vps" title="Vom Alarm-Wächter auf dem VPS gemeldet">VPS</i>' : ''}${esc(o.x)}</span></div>`).join('') + (log.length > 40 && !histAll ? `<button class="row-btn" id="apHistMore"><span>Alle ${log.length} Einträge zeigen</span></button>` : '') : '<div class="muted pad">Noch nichts ausgelöst.</div>'}</div>`}
      <div class="ap-foot muted">Geprüft werden die Alarme aller Coins, solange TQI Charts in einem Fenster offen ist – auch im Hintergrund.${rw ? `<br><button class="tb sm ${rw.on ? (rw.state === 'ok' || rw.state === 'solo' ? 'ok' : rw.state === 'wait' ? '' : 'warn') : ''}" id="apRemote" title="Handy und PC verbinden: Alarme klingeln überall – mit dem Wächter auf dem VPS auch, wenn alles aus ist">${esc(this.remoteLabel(rw))}</button>` : ''}</div>`;
    body.scrollTop = top;
    $('#apNew').onclick = () => { if (this.newAlertPrompt()) this.renderAlertsPanel(); };
    $('#apLine').onclick = () => this.openLineAlarmPicker();
    $('#apBell', body).onchange = (e) => { setBellCfg({ bell: e.target.checked }); this._apSig = ''; };
    $('#apRep', body).onchange = (e) => { setBellCfg({ repeat: e.target.checked }); this._apSig = ''; this.toast(e.target.checked ? 'Neue Alarme sind dauerhaft: sie klingeln bei jeder neuen Berührung' : 'Neue Alarme klingeln nur einmal', 'info', 2500); };
    $('#apPush', body).onclick = () => this.openPushSetup();
    $('#apHistH', body).onclick = (e) => {
      if (e.target.closest('#apHistClear')) { if (confirm('Alarm-Verlauf leeren?')) { clearAlarmLog(); this._apSig = ''; this.renderAlertsPanel(); } return; }
      st.wlFold = { ...(st.wlFold || {}), hist: !histFold }; a._save(); this.renderAlertsPanel();
    };
    $('#apHistMore', body)?.addEventListener('click', () => { this._apHistAll = true; this.renderAlertsPanel(); });
    $$('.ap-hrow[data-hb]', body).forEach(r => r.onclick = () => { const b = r.dataset.hb; if (/^[A-Z0-9]{1,20}$/.test(b) && b !== st.base) a.setSymbol(b, this.starMarket(b)); });
    $('#apRemote', body)?.addEventListener('click', () => this.openRemoteWatch());
    $$('.ap-frow[data-fbase]', body).forEach(r => r.onclick = () => { const b = r.dataset.fbase; if (b !== st.base) a.setSymbol(b, this.starMarket(b)); });
    const find = (row) => groups.find(([b]) => b === row.dataset.base)?.[1].find(o => o.id === row.dataset.id);
    const rewrite = (o, fn) => { for (const k of new Set(o.keys || [])) { try { const l = JSON.parse(localStorage.getItem(k) || '[]'); localStorage.setItem(k, JSON.stringify(fn(l))); } catch { /* egal */ } } a.alertWatch?.refresh(); };
    $$('.ap-sec[data-go]', body).forEach(h => h.onclick = () => { if (h.dataset.go !== st.base) a.setSymbol(h.dataset.go, this.starMarket(h.dataset.go)); });
    $$('.ap-row', body).forEach(row => {
      row.onclick = (e) => {
        const o = find(row);
        if (!o) return;
        if (e.target.closest('[data-del]')) {
          if (o.own) a.drawings.remove(o.own); else rewrite(o, (l) => l.filter(x => x && x.id !== o.id));
          this.renderAlertsPanel(); return;
        }
        if (e.target.closest('[data-rep]')) { this.setAlarmRepeat(o.id, !o.rep); this._apSig = ''; this.renderAlertsPanel(); return; }
        if (e.target.closest('[data-arm]')) {
          if (o.own) { o.own.fired = null; o.own.rearm = Date.now(); a.drawings._changed(); } else rewrite(o, (l) => { for (const x of l) if (x && x.id === o.id) { x.fired = null; x.rearm = Date.now(); } return l; });
          this.renderAlertsPanel(); return;
        }
        if (row.dataset.base !== st.base) a.setSymbol(row.dataset.base, this.starMarket(row.dataset.base));
      };
    });
  }

  /**
   * Markt eines Eintrags in Watchlist, Sternliste, Alarm-Leiste und Scanner (ab 1.9.20 überall derselbe): immer Binance
   * Perp – außer der Coin hat einen Stern an einer anderen Börse (Symbolsuche) oder es gibt ihn bei Binance nicht als
   * Perpetual (dann Bybit Perp). Das ATAS-Symbol (z. B. NQ) öffnet über ATAS. Siehe coinMarket in stars.js.
   */
  wlMarket(b) { return coinMarket(b); }
  starMarket(b) { return coinMarket(b); }

  async loadWatchlist() {
    const a = this.app, st = a.state;
    const scanLv = st.rightOpen && st.rightPanel === 'scan' && a.scan.cfg.tab !== 'mover' && !this.mobile;
    const wlOpen = (st.rightOpen && (st.rightPanel === 'watch' || st.rightPanel === 'alerts' || scanLv)) || this._mWatch;
    const tabsOn = document.body.classList.contains('has-tabs');
    if (!wlOpen && !tabsOn) return;
    if (document.visibilityState !== 'visible') return;
    // Watchlist offen: alle Coins; nur Tabs: die Coins der Tabs; Alarm-Leiste: die Coins mit Alarm (Abstand zum Kurs)
    const alertSyms = st.rightOpen && st.rightPanel === 'alerts' ? [...allAlerts().keys()].filter(b => !(ATAS_INFO && b === ATAS_INFO.symbol)) : [];
    const wlShown = (st.rightOpen && st.rightPanel === 'watch') || this._mWatch;
    const cols = this.wlCols();
    const syms = [...new Set([...(wlShown || scanLv ? [...this.wlMain(), ...stars.list(), ...st.watchlist] : []), ...(tabsOn ? (st.tabs || []).map(t => t.b) : []), ...alertSyms])];
    // Level für die Spalte „Nächstes Level“ kommen aus dem Scanner (einmal je Coin, dann gemerkt)
    if (wlShown && cols.includes('lvl')) a.scan.want(scanCoins(this));
    const wantFund = wlShown && cols.includes('fund');
    await Promise.allSettled(syms.map(async (b) => {
      const m = MARKETS[stars.has(b) ? this.starMarket(b) : this.wlMarket(b)];
      if (!m?.ad?.fetchTicker) return;
      try { const t = await m.ad.fetchTicker(m.inst(b), { funding: wantFund }); this.wl.set(b, t); } catch { /* nicht auf dieser Börse */ }
    }));
    this.paintWatchlist();
    for (const e of $$('#symtabs [data-ch]')) { const t = this.wl.get(e.dataset.ch); if (t) { e.textContent = fmtPct(t.chg, 1); e.className = 'stab-ch ' + (t.chg >= 0 ? 'up' : 'dn'); } }
    if (scanLv) renderScan(this, true);
  }
  /** Kurse und übrige Spalten in die Zeilen der Watchlist schreiben (ohne die Liste neu aufzubauen). */
  paintWatchlist() {
    const st = this.app.state, cols = this.wlCols();
    // sortiert nach einer Spalte: stimmt die Reihenfolge nicht mehr, die Liste neu aufbauen
    if (st.wlSort && st.rightOpen && st.rightPanel === 'watch' && !this.mobile && cols.includes(st.wlSort.k)) {
      const now = $$('#rbody .wl-row').map(r => r.dataset.base).join(',');
      const box = document.createElement('div'); box.innerHTML = this.wlListHtml(18, true);
      if ($$('.wl-row', box).map(r => r.dataset.base).join(',') !== now) { this.renderRight(); return; }
    }
    for (const r of $$('.wl-row')) {
      const b = r.dataset.base, t = this.wl.get(b);
      const px = r.querySelector('.wl-px'), ch = r.querySelector('.wl-ch');
      if (!t) { if (px) px.textContent = '–'; continue; }
      if (px) {
        const old = px.dataset.v ? +px.dataset.v : null;
        px.textContent = fmtPrice(t.last); px.dataset.v = t.last;
        if (old != null && old !== t.last) { px.classList.remove('flash-up', 'flash-dn'); void px.offsetWidth; px.classList.add(t.last > old ? 'flash-up' : 'flash-dn'); }
      }
      if (ch) { ch.textContent = Number.isFinite(t.chg) ? fmtPct(t.chg) : ''; ch.className = 'wl-ch ' + (t.chg >= 0 ? 'up' : 'dn'); }
      for (const k of ['vol', 'fund', 'lvl']) { const e = r.querySelector('.wl-' + k); if (e) e.outerHTML = this.wlCellHtml(b, k); }
    }
  }
  /** Der Scanner hat neue Level oder Mover: offene Scanner-Leiste bzw. Spalte „Nächstes Level“ auffrischen. */
  onScanChange() {
    const st = this.app.state;
    if (st.rightOpen && st.rightPanel === 'scan' && !this.mobile) renderScan(this, true);
    else if (((st.rightOpen && st.rightPanel === 'watch') || this._mWatch) && this.wlCols().includes('lvl')) this.paintWatchlist();
  }

  renderTape() {
    this.tapeDirty = false;
    const box = $('#tapeList') || $('#mTape');
    if (!box) return;
    const a = this.app;
    const min = a.state.tapeMin || 0;
    const big = a.bigUsd();
    const rows = [];
    // Tape im ATAS-Stil (Vorlage „Footprint + Tape“): ganze Zeile in der Farbe der Seite, dazu die Menge
    const atas = TEMPLATES[a.state.template]?.tape === 'atas';
    if (box._atas !== atas) {
      box._atas = atas;
      box.classList.toggle('atas', atas);
      const head = box.previousElementSibling;
      if (head && head.classList.contains('tp-head')) {
        head.classList.toggle('atas', atas);
        head.innerHTML = atas ? '<span>Zeit</span><span>Preis</span><span>Menge</span><span>$</span>' : '<span>Zeit</span><span>Preis</span><span>Größe $</span>';
      }
    }
    const qty = (q) => (q >= 10000 ? fmtCompact(q, 1) : nf(q >= 100 ? 0 : q >= 10 ? 1 : q >= 1 ? 2 : 3).format(q));
    for (let k = a.tape.length - 1; k >= 0 && rows.length < 120; k--) {
      const x = a.tape[k];
      if (x.usd < min) continue;
      if (atas && !x.liq) { rows.push(`<div class="tp-row ${x.buy ? 'up' : 'dn'} ${x.usd >= big ? 'big' : x.usd >= big / 4 ? 'mid' : ''}"><span>${fmtTime(x.t, a.tz, true)}</span><span>${a.fmt(x.p)}</span><span>${qty(x.q)}</span><span>${fmtCompact(x.usd, 1)}</span></div>`); continue; }
      if (x.liq) rows.push(`<div class="tp-row liq ${x.liq === 'long' ? 'dn' : 'up'}"><span>${fmtTime(x.t, a.tz, true)}</span><span>${a.fmt(x.p)}</span><span>⚡ ${x.liq === 'long' ? 'Long' : 'Short'} ${fmtCompact(x.usd, 1)}</span></div>`);
      else rows.push(`<div class="tp-row ${x.buy ? 'up' : 'dn'} ${x.usd >= big ? 'big' : x.usd >= big / 4 ? 'mid' : ''}"><span>${fmtTime(x.t, a.tz, true)}</span><span>${a.fmt(x.p)}</span><span>${fmtCompact(x.usd, 1)}</span></div>`);
    }
    box.innerHTML = rows.join('') || '<div class="muted pad">Warte auf Trades …</div>';
  }

  reconnectDom() {
    const a = this.app, st = a.state;
    const want = st.rightOpen && st.rightPanel === 'dom' && a.market.dom && (!this.mobile || this._mDom);
    const key = `${st.market}|${st.base}`;
    if (!want) { if (this.domSock) { this.domSock.stop(); this.domSock = null; this.domKey = null; } return; }
    if (this.domSock && this.domKey === key) return;
    if (this.domSock) this.domSock.stop();
    this.book = null;
    this.domKey = key;
    this.domSock = a.market.ad.depthSocket(a.market.inst(st.base), (b) => { this.book = b; this._domDirty = true; if (!this._domRaf) this._domRaf = requestAnimationFrame(() => { this._domRaf = 0; this.renderDom(); }); }, () => {});
  }
  renderDom() {
    const box = $('#domBox') || $('#mDom');
    if (!box || !this.book) return;
    const a = this.app;
    const { bids, asks } = this.book;
    if (!bids.length || !asks.length) return;
    const mid = (bids[0][0] + asks[0][0]) / 2;
    let step = +a.state.domStep || niceStep(mid * 0.0015 / 16);
    const group = (arr, side) => {
      const m = new Map();
      for (const [p, q] of arr) {
        const k = side === 'b' ? Math.floor(p / step) * step : Math.ceil(p / step) * step;
        m.set(k, (m.get(k) || 0) + q);
      }
      return [...m].sort((x, y) => side === 'b' ? y[0] - x[0] : x[0] - y[0]).slice(0, 16);
    };
    const gb = group(bids, 'b'), ga = group(asks, 'a');
    const max = Math.max(...gb.map(x => x[1]), ...ga.map(x => x[1]), 1e-9);
    const dec = Math.max(0, -Math.floor(Math.log10(step)));
    const row = (p, q, side) => `<div class="dm-row ${side}"><i style="width:${(q / max * 100).toFixed(1)}%"></i><span>${fmtPrice(p, Math.min(dec, a.priceDec))}</span><span>${fmtCompact(q * p, 1)}</span><span>${nf(q >= 100 ? 0 : 3).format(q)}</span></div>`;
    const spread = asks[0][0] - bids[0][0];
    box.innerHTML = `<div class="dm-head"><span>Preis</span><span>$</span><span>Menge</span></div>` +
      ga.slice().reverse().map(([p, q]) => row(p, q, 'ask')).join('') +
      `<div class="dm-mid"><b>${a.fmt(mid)}</b><span>Spread ${a.fmt(spread)}</span></div>` +
      gb.map(([p, q]) => row(p, q, 'bid')).join('');
  }

  // ================================================================ Handy
  renderMobile() {
    const a = this.app, st = a.state;
    $('#mbar').innerHTML = `
      <button class="mb-pill" id="mbSym">${coinBadge(st.base, 26)}<b>${esc(a.market.ticker(st.base).replace('.P', ''))}</b><span>${a.trevName || TF_SHORT[st.tf]}</span></button>
      <div class="mb-group">
        <button class="mb-btn mb-tpo ${a.tpoOverlayOn ? 'on' : ''}" id="mbTpo" title="TPO / Market Profile">TPO</button>
        <button class="mb-btn ${$('#tools').classList.contains('mopen') ? 'on' : ''}" id="mbDraw" title="Zeichnen">${ICON.pencil}</button>
        <button class="mb-btn" id="mbInd" title="Indikatoren">${ICON.fx}</button>
        <button class="mb-btn" id="mbMore" title="Mehr">${ICON.more}</button>
      </div>`;
    $('#mbSym').onclick = () => this.openMobileSymTf();
    $('#mbDraw').onclick = () => { $('#tools').classList.toggle('mopen'); this.renderMobile(); };
    $('#mbTpo').onclick = () => this.app.toggleTpo();
    $('#mbInd').onclick = () => this.openIndicatorDialog();
    $('#mbMore').onclick = () => this.openMoreSheet();
  }
  openMobileSymTf() {
    const a = this.app, st = a.state;
    const body = el(`<div class="sheet-list">
      <button class="row-btn" data-sym>${ICON.search}<span>Symbol suchen</span><b>${esc(a.market.ticker(st.base))}</b></button>
      <div class="sec-t">Zeiteinheit</div>
      <div class="tf-grid">${TIMEFRAMES.map(t => `<button class="chip ${!a.isTrev && t.id === st.tf ? 'on' : ''}" data-tf="${t.id}">${TF_SHORT[t.id]}</button>`).join('')}</div>
      <div class="sec-t">Trend-Reversal-Kerzen (Footprint)</div>
      <div class="tf-grid">${this.trevChoices().map(([l, on, k]) => `<button class="chip ${on ? 'on' : ''}" data-trevk="${k}">${esc(l)}</button>`).join('')}</div>
      <div class="sec-t">Charttyp</div>
      <div class="tf-grid">${CHART_TYPES.map(([k, l]) => `<button class="chip ${k === st.chartType ? 'on' : ''}" data-type="${k}">${ICON[k]}<span>${l}</span></button>`).join('')}</div>
    </div>`);
    const close = this.modal('Symbol & Zeiteinheit', body);
    $('[data-sym]', body).onclick = () => { close(); this.openSymbolDialog(); };
    $$('[data-tf]', body).forEach(b => b.onclick = () => { close(); a.setTf(b.dataset.tf); });
    $$('[data-trevk]', body).forEach(b => b.onclick = () => { close(); this.pickTrev(b.dataset.trevk); });
    $$('[data-type]', body).forEach(b => b.onclick = () => { close(); a.setChartType(b.dataset.type); });
  }
  openMoreSheet() {
    const a = this.app, st = a.state;
    const body = el(`<div class="sheet-list">
      <div class="seg" id="mSeg"><button data-k="watch" class="on">Watchlist</button><button data-k="tape">Trades</button><button data-k="dom">Orderbuch</button></div>
      <div id="mPanel" class="mpanel"></div>
      <div class="sec-t">Mehr</div>
      <button class="row-btn" data-k="tpl">${ICON.grid}<span>Vorlagen</span></button>
      ${APP.embed ? '' : `<button class="row-btn" data-k="mtf">${layIcon('mtf')}<span>4 Zeiteinheiten (30m · 1h · 4h · 1D)</span></button>`}
      ${APP.embed || a.market.local ? '' : `<button class="row-btn" data-k="ex">${layIcon('ex')}<span>Ausführung (Delta-Kerzen · Heatmap · Tape)</span></button>`}
      <button class="row-btn" data-k="layers">${ICON.layers}<span>Ebenen ein/aus</span></button>
      <button class="row-btn" data-k="tree">${ICON.tree}<span>Objektbaum</span><b>${st.indicators.length + a.drawings.items.length || ''}</b></button>
      <button class="row-btn" data-k="focus">${ICON.focus}<span>${a.focus ? 'Fokus beenden' : 'Fokus: nur Kerzen'}</span></button>
      <button class="row-btn" data-k="undo">${ICON.undo}<span>Rückgängig</span></button>
      <button class="row-btn" data-k="replay">${ICON.replay}<span>${a.replay.on ? 'Bar Replay beenden' : 'Bar Replay'}</span></button>
      <button class="row-btn" data-k="alerts">${ICON.alert}<span>Alarme</span><b>${a.alerts.list().filter(x => !x.fired).length || ''}</b></button>
      <button class="row-btn" data-k="trader">${ICON.trade}<span>TQI Trader</span></button>
      <button class="row-btn" data-k="journal">${ICON.tree}<span>Journal (Bybit-Trades)</span></button>
      <button class="row-btn" data-k="chartset">${ICON.candles}<span>Chart-Einstellungen (Farben, Kerzen)</span></button>
      ${this.isStandalone ? '' : `<button class="row-btn" data-k="install">${ICON.install}<span>Als App installieren</span></button>`}
      <button class="row-btn" data-k="theme">${st.theme === 'dark' ? ICON.sun : ICON.moon}<span>${st.theme === 'dark' ? 'Helles Design' : 'Dunkles Design'}</span></button>
      <button class="row-btn" data-k="shot">${ICON.camera}<span>Screenshot speichern</span></button>
      <button class="row-btn" data-k="sync">${ICON.layers}<span>Sync PC ↔ Handy</span></button>
      <button class="row-btn" data-k="set">${ICON.gear}<span>Einstellungen</span></button>
    </div>`);
    const close = this.modal('Mehr', body, { onClose: () => { this._mWatch = false; this._mDom = false; this._mWatchRender = null; this.reconnectDom(); } });
    const show = (k) => {
      $$('#mSeg button', body).forEach(b => b.classList.toggle('on', b.dataset.k === k));
      const p = $('#mPanel', body);
      this._mWatch = k === 'watch'; this._mDom = k === 'dom'; this._mWatchRender = null;
      if (k === 'watch') {
        p.innerHTML = this.wlListHtml(20, false);
        this.applyWlCols(p);
        $$('.wl-row', p).forEach(r => r.onclick = (e) => {
          if (e.target.closest('[data-star]')) { stars.toggle(r.dataset.base); show('watch'); return; }
          close(); a.setSymbol(r.dataset.base, r.dataset.m);
        });
        $$('.wl-sec[data-sec]', p).forEach(h => h.onclick = () => { st.wlFold = { ...(st.wlFold || {}), [h.dataset.sec]: !st.wlFold?.[h.dataset.sec] }; a._save(); show('watch'); });
        this.loadCorr();
        this._mWatchRender = () => show('watch');
        this.loadWatchlist();
      } else if (k === 'tape') {
        p.innerHTML = `<div class="tp-head"><span>Zeit</span><span>Preis</span><span>Größe $</span></div><div id="mTape" class="tape"></div>`;
        this.renderTape();
      } else {
        p.innerHTML = `<div id="mDom" class="dom"><div class="muted pad">${a.market.dom ? 'verbinde …' : 'Für diese Börse gibt es kein öffentliches Orderbuch.'}</div></div>`;
        const prev = { open: st.rightOpen, panel: st.rightPanel };
        st.rightOpen = true; st.rightPanel = 'dom';
        this.reconnectDom();
        st.rightOpen = prev.open; st.rightPanel = prev.panel;
        this.renderDom();
      }
    };
    $$('#mSeg button', body).forEach(b => b.onclick = () => show(b.dataset.k));
    show('watch');
    $$('[data-k].row-btn', body).forEach(b => b.onclick = () => {
      const k = b.dataset.k;
      close();
      if (k === 'tpl') this.openTemplateSheet();
      // Handy: Layout „4 Zeiteinheiten“ mit dem Coin dieses Charts (ein Chart in voller Größe, oben vier Knöpfe)
      if (k === 'mtf') { a.saveState?.(); location.href = layoutUrl('mtf', st, { one: 0 }); }
      // Handy: Ansicht „Ausführung“ mit dem Coin dieses Charts (oben drei Knöpfe: Delta · Heatmap · Tape)
      if (k === 'ex') { a.saveState?.(); location.href = layoutUrl('ex', st); }
      if (k === 'layers') this.openLayers();
      if (k === 'tree') this.openObjects();
      if (k === 'focus') a.toggleFocus();
      if (k === 'undo') a.undo();
      if (k === 'replay') { if (a.isTrev) this.toast('Bar Replay gibt es für Zeitkerzen, nicht für Trend-Reversal-Kerzen', 'info', 3500); else a.replay.toggle(); }
      if (k === 'alerts') this.openAlerts();
      if (k === 'trader') a.trader?.toggle(true);
      if (k === 'journal') a.journal?.open();
      if (k === 'chartset') this.openChartSettings();
      if (k === 'install') this.installApp();
      if (k === 'theme') a.setTheme(st.theme === 'dark' ? 'light' : 'dark');
      if (k === 'shot') a.screenshot();
      if (k === 'set') this.openSettings();
      if (k === 'sync') this.openSync();
    });
  }

  // ================================================================ Popover
  pop(anchor, content, { side = 'below', title = '' } = {}) {
    this.closePop();
    if (this.mobile) return this.modal(title, content);
    const r = anchor.getBoundingClientRect();
    const p = el('<div class="pop"></div>');
    p.appendChild(content);
    $('#pop').appendChild(p);
    if (side === 'right') {
      p.style.top = Math.max(4, Math.min(r.top - 4, window.innerHeight - p.offsetHeight - 8)) + 'px';
      // (passt es rechts nicht mehr ins Fenster – Favoriten-Leiste am rechten Rand –, klappt das Menü nach links auf)
      const left = r.right + 6;
      p.style.left = (left + p.offsetWidth > window.innerWidth - 4 ? Math.max(4, r.left - p.offsetWidth - 6) : left) + 'px';
    } else {
      p.style.top = (r.bottom + 4) + 'px';
      p.style.left = Math.min(r.left, window.innerWidth - p.offsetWidth - 8) + 'px';
    }
    return () => this.closePop();
  }
  closePop() { $('#pop').innerHTML = ''; }
  openTfPop(anchor) {
    const a = this.app, st = a.state;
    const tv = cleanTrev(st.trev);
    const box = el(`<div class="menu">${TIMEFRAMES.map(t => `<div class="mi ${!a.isTrev && t.id === st.tf ? 'on' : ''}" data-tf="${t.id}"><span>${t.label}</span><button class="star ${st.favTfs.includes(t.id) ? 'on' : ''}" data-fav="${t.id}" title="Favorit">${st.favTfs.includes(t.id) ? ICON.starFill : ICON.star}</button></div>`).join('')}
      <div class="msep" title="Kerzen ohne feste Dauer, wie ExoCharts „Trend Reversal“ und ATAS „RangeUS“: eine Kerze schließt, wenn der Kurs um die erste Zahl weiterläuft (Trend) oder um die zweite umkehrt. Aus den Trades der Börse, mit Footprint. WEB3 Vince: 120 zu 80 oder 96 zu 64 bei Bitcoin.">Trend-Reversal-Kerzen (Footprint)</div>
      ${this.trevChoices().map(([l, on, k]) => `<div class="mi ${on ? 'on' : ''}" data-trevk="${k}"><span>${esc(l)}</span></div>`).join('')}
      ${a.isTrev ? `<div class="mi" data-trevk="mins" title="So viele Minuten zurück werden die Trades geladen (Binance Perp: etwa 1 Minute Ladezeit je Stunde)"><span>Historie: ${tv.mins >= 60 ? tv.mins / 60 + ' Std.' : tv.mins + ' Min.'} …</span></div>` : ''}
    </div>`);
    box.onclick = (e) => {
      const tk = e.target.closest('[data-trevk]');
      if (tk) { this.closePop(); this.pickTrev(tk.dataset.trevk); return; }
      const f = e.target.closest('[data-fav]');
      if (f) {
        e.stopPropagation();
        const id = f.dataset.fav;
        const fav = st.favTfs.includes(id) ? st.favTfs.filter(x => x !== id) : [...st.favTfs, id].sort((x, y) => TIMEFRAMES.findIndex(t => t.id === x) - TIMEFRAMES.findIndex(t => t.id === y));
        a.setState({ favTfs: fav }, { render: false }); this.renderTopbar(); this.openTfPop(anchor); return;
      }
      const it = e.target.closest('[data-tf]');
      if (it) { this.closePop(); a.setTf(it.dataset.tf); }
    };
    this.pop(anchor, box);
  }
  /** Auswahl der Trend-Reversal-Kerzen: [Beschriftung, aktiv?, Schlüssel] – Vorgaben von WEB3 Vince, eigene Werte, aus. */
  trevChoices() {
    const a = this.app, tv = cleanTrev(a.state.trev), on = a.isTrev;
    const preset = (x) => on && tv.trend === x[0] && tv.rev === x[1];
    const own = on && !TREV_PRESETS.some(preset);
    return [
      ...TREV_PRESETS.map(x => [`${x[0]} zu ${x[1]}`, preset(x), x.join('/')]),
      [own ? `Eigene Größe: ${tv.trend} zu ${tv.rev} …` : 'Eigene Größe …', own, 'own'],
      ...(on ? [[`Tick-Größe: ${tv.tick > 0 ? String(tv.tick).replace('.', ',') : 'automatisch'} …`, false, 'tick'], ['Aus (zurück zu Zeitkerzen)', false, 'off']] : []),
    ];
  }
  /** Im Menü gewählt: Vorgabe („120/80“), eigene Größe, Tick-Größe, Historie oder aus. */
  pickTrev(k) {
    const a = this.app, tv = cleanTrev(a.state.trev);
    if (k === 'off') { a.setTrev(null); return; }
    if (k === 'own') {
      const v = prompt('Trend-Reversal-Kerzen: Trend zu Umkehr in Ticks, z. B. 120/80 oder 96/64.\nOptional dahinter die Tick-Größe im Preis, z. B. 120/80/0,5 (ohne Angabe bleibt sie, wie sie ist).', `${tv.trend}/${tv.rev}`);
      if (v == null) return;
      const p = parseTrevInput(v);
      if (!p) { this.toast('Das habe ich nicht verstanden – bitte so: 120/80', 'error', 3500); return; }
      a.setTrev({ trend: p.trend, rev: p.rev, ...(p.tick > 0 ? { tick: p.tick } : {}) });
      return;
    }
    if (k === 'tick') {
      const v = prompt('Tick-Größe im Preis (was ein Tick wert ist). Leer oder 0 = automatisch: bei Bitcoin 1 $, sonst etwa ein Hunderttausendstel des Kurses.\n120 zu 80 mit Tick 1 heißt: 120 $ Trend, 80 $ Umkehr.', tv.tick > 0 ? String(tv.tick).replace('.', ',') : '');
      if (v == null) return;
      const x = +String(v).trim().replace(',', '.');
      if (String(v).trim() !== '' && !(x >= 0 && x <= 1e6)) { this.toast('Bitte eine Zahl eingeben, z. B. 1 oder 0,5', 'error', 3500); return; }
      a.setTrev({ tick: x > 0 ? x : 0 });
      return;
    }
    if (k === 'mins') {
      const i = TREV_MINS.indexOf(tv.mins), nx = TREV_MINS[(i + 1) % TREV_MINS.length];
      a.setTrev({ mins: nx });
      this.toast(`Trend-Reversal: Historie ${nx >= 60 ? nx / 60 + ' Std.' : nx + ' Min.'} – lädt nach`, 'info', 3000);
      return;
    }
    const p = parseTrevInput(k);
    if (p) a.setTrev({ trend: p.trend, rev: p.rev });
  }
  openTypePop(anchor) {
    const a = this.app;
    const box = el(`<div class="menu">${CHART_TYPES.map(([k, l]) => `<div class="mi ${k === a.state.chartType ? 'on' : ''}" data-type="${k}">${ICON[k]}<span>${l}</span></div>`).join('')}</div>`);
    box.onclick = (e) => { const it = e.target.closest('[data-type]'); if (it) { this.closePop(); a.setChartType(it.dataset.type); } };
    this.pop(anchor, box);
  }
  openTemplatePop(anchor) {
    const box = this.templateList(() => this.closePop());
    this.pop(anchor, box);
    // ab 1.9.19 (fünf Vorlagen): das Menü nutzt die ganze Höhe unter der Leiste, statt nach 70 % des Fensters abzuschneiden
    const p = box.closest('.pop');
    if (p) p.style.maxHeight = Math.max(100, window.innerHeight - p.getBoundingClientRect().top - 8) + 'px';   // nie höher als der Platz (kleine Fenster im Workspace)
  }
  openTemplateSheet() { let close; const box = this.templateList(() => close?.()); close = this.modal('Vorlagen', box); }
  templateList(done) {
    const a = this.app, st = a.state;
    const user = st.userTpls || [];
    const cur = st.template;
    const isUser = user.some(t => t.id === cur);
    // ab 1.9.14 stehen hier nur „Standard (hell)“, „4 Charts“ und „TPO-Ansicht (wie MMT)“ – und die gerade aktive Vorlage,
    // falls es eine andere ist. Alle übrigen liegen unter „Weitere Vorlagen …“.
    const { shown, rest } = this.templateSplit();
    const box = el(`<div class="menu wide">
      <div class="mi lay" data-act="symmem" title="An: die Indikatoren einer Vorlage sind überall dieselben – bei jedem Coin, in jeder Zelle und jedem Fenster, bis du sie entfernst (NQ über ATAS behält seine eigene Vorlage). Aus: jedes Symbol merkt sich seinen eigenen Satz wie bis 1.9.5."><span><b>Indikatoren überall gleich</b></span><small class="muted">${st.symMem === false ? 'an – jeder Coin, jede Zelle, jedes Fenster' : 'aus – eigener Satz für ' + esc(a.market.ticker(st.base))}</small><i class="sw-t ${st.symMem === false ? 'on' : ''}"></i></div>
      <div class="msep">Vorlagen</div>
      ${shown.map(k => this.templateRow(k)).join('')}
      ${rest.length ? `<div class="mi act" data-act="more">${ICON.grid}<span>Weitere Vorlagen (${rest.length}) …</span></div>` : ''}
      ${APP.ws ? '' : `<div class="mi act" data-act="ws" title="Statt einer festen Ansicht: Chart, Delta-Kerzen, Heatmap, TPO und Tape als Fenster, die du frei anordnest, andockst und koppelst – mit dem Coin dieses Charts">${ICON.cols}<span>Workspace: Fenster frei anordnen (wie MMT) …</span></div>`}
      ${user.length ? '<div class="msep">Meine Vorlagen</div>' + user.map(t => `<div class="mi tpl ${cur === t.id ? 'on' : ''}" data-tpl="${t.id}"><b>${esc(t.name)}</b><small>${t.list.length} Indikatoren${t.chart === 'tpo' ? ' · TPO-Chart' : ''}</small><button class="tb icon del" data-deltpl="${t.id}" title="Vorlage löschen">${ICON.trash}</button></div>`).join('') : ''}
      <div class="msep">Einstellungen bleiben beim Wechseln erhalten</div>
      <div class="mi act" data-act="save">${ICON.plus}<span>Aktuellen Chart als neue Vorlage speichern …</span></div>
      <div class="mi act" data-act="copy">${ICON.copy}<span>Diese Indikatoren in eine andere Vorlage kopieren …</span></div>
      <div class="mi act" data-act="share">${ICON.share}<span>Vorlage teilen / aufs Handy übertragen …</span></div>
      <div class="mi act" data-act="import">${ICON.download}<span>Vorlage importieren (Code einfügen) …</span></div>
      ${isUser ? `<div class="mi act" data-act="over">${ICON.copy}<span>„${esc(a.templateName())}“ mit aktuellem Stand überschreiben</span></div>` : ''}
      ${cur ? `<div class="mi act" data-act="reset">${ICON.reset}<span>„${esc(a.templateName())}“ auf ${isUser ? 'gespeicherten Stand' : 'Werkseinstellung'} zurücksetzen</span></div>` : ''}
    </div>`);
    box.onclick = (e) => {
      const del = e.target.closest('[data-deltpl]');
      if (del) { e.stopPropagation(); if (confirm('Vorlage löschen?')) { a.deleteUserTemplate(del.dataset.deltpl); done(); this.toast('Vorlage gelöscht', 'info', 1800); } return; }
      const act = e.target.closest('[data-act]');
      if (act) {
        done();
        if (act.dataset.act === 'symmem') {
          a.setSymMode(st.symMem === false);
          this.toast(st.symMem ? 'Aus: jedes Symbol merkt sich wieder seinen eigenen Indikator-Satz' : 'Indikatoren überall gleich: was du hinzufügst oder entfernst, gilt für alle Coins, Zellen und Fenster', 'info', 3600);
        }
        if (act.dataset.act === 'save') { const n = prompt('Name der Vorlage', 'Meine Vorlage'); if (n != null) { a.saveUserTemplate(n.trim() || 'Meine Vorlage'); this.toast('Vorlage gespeichert: ' + (n.trim() || 'Meine Vorlage'), 'info', 2200); } }
        if (act.dataset.act === 'over') { a.saveUserTemplate(null, cur); this.toast('Vorlage aktualisiert', 'info', 1800); }
        if (act.dataset.act === 'more') this.openMoreTemplates();
        if (act.dataset.act === 'ws') { a.saveState?.(); window.top.location.href = new URL('?multi=ws' + (st.base ? `&b=${encodeURIComponent(st.base)}&m=${encodeURIComponent(st.market || '')}` : ''), location.href).href; }
        if (act.dataset.act === 'copy') this.openCopyTemplate();
        if (act.dataset.act === 'share') this.openShareTemplate();
        if (act.dataset.act === 'import') {
          const code = prompt('Vorlagen-Code oder Link einfügen');
          if (code) { try { this.openImport(a.parseTemplate(code)); } catch (err) { this.toast(err.message, 'error'); } }
        }
        if (act.dataset.act === 'reset') { if (confirm('Vorlage zurücksetzen? Deine Änderungen in dieser Vorlage gehen verloren.')) { a.resetTemplate(); this.toast('Vorlage zurückgesetzt', 'info', 1800); } }
        return;
      }
      const it = e.target.closest('[data-tpl]');
      // (Zeile „1 Chart groß“: ein Klick auf eine der vier Zeiteinheiten öffnet gleich diesen Chart)
      if (it) { const tb = e.target.closest('[data-tab]'); done(); this.pickTemplate(it.dataset.tpl, tb ? +tb.dataset.tab : null); }
    };
    return box;
  }
  /** Vorlagen fürs Menü: die drei Haupt-Vorlagen (plus die aktive, wenn es eine andere ist) und der Rest. */
  templateSplit() {
    const cur = this.app.state.template;
    // Ansichten (TPL_VIEWS, ab 1.9.21): „1 Chart groß“ steht nur dort, wo die „4 Charts“ wirklich vier Charts zeigen –
    // am Handy sind sie von sich aus ein Chart mit vier Knöpfen; im Workspace gibt es dafür Fenster
    let phone = false;
    try { phone = window.top.matchMedia(MTF_PHONE_Q).matches; } catch { /* fremder Rahmen */ }
    const main = TPL_MAIN.filter(k => TEMPLATES[k] || (TPL_VIEWS[k] && !phone && !APP.ws));
    const shown = [...main, ...(TEMPLATES[cur] && !main.includes(cur) ? [cur] : [])];
    // hidden = gehört zu einem Layout (rechte Zelle der „Ausführung“) und steht in keiner Liste
    return { shown, rest: Object.keys(TEMPLATES).filter(k => !shown.includes(k) && !TEMPLATES[k].hidden) };
  }
  templateRow(k) {
    const v = TPL_VIEWS[k], t = v || TEMPLATES[k];
    // Zelle der Ansicht „1 Chart groß“: dort ist diese Zeile die aktive, nicht „4 Charts“
    const cur = this.app.state.template, on = v ? !!APP.big && cur === v.of : cur === k && !(APP.big && Object.values(TPL_VIEWS).some(x => x.of === k));
    const tabs = v && v.tabs ? `<span class="tpl-tabs">${v.tabs.map((x, i) => `<button type="button" data-tab="${i}" class="${on && this.app.state.tf === ['30m', '1h', '4h', '1D'][i] && APP.slot === 21 + i ? 'on' : ''}" title="${esc(x)} in voller Größe öffnen">${esc(x)}</button>`).join('')}</span>` : '';
    return `<div class="mi tpl ${on ? 'on' : ''}" data-tpl="${k}"><b>${esc(t.name)}</b><small>${esc(t.desc)}</small>${tabs}</div>`;
  }
  /** Alle übrigen eingebauten Vorlagen (NQ, Orderflow, Footprint …) – ab 1.9.14 nicht mehr im Menü selbst. */
  openMoreTemplates() {
    const body = el(`<div class="setdlg"><div class="menu wide tpl-more">${this.templateSplit().rest.map(k => this.templateRow(k)).join('')}</div></div>`);
    const close = this.modal('Weitere Vorlagen', body);
    body.onclick = (e) => { const it = e.target.closest('[data-tpl]'); if (it) { close(); this.pickTemplate(it.dataset.tpl); } };
  }
  /**
   * Vorlage gewählt (ab 1.9.14). „4 Charts“ ist die Ansicht mit vier Charts: sie öffnet sich mit dem Coin dieses Charts.
   * In einem der vier Charts führt eine andere eingebaute Vorlage zurück zum einzelnen Chart – mit dem Coin, der dort
   * gerade offen ist. Alles andere stellt die Vorlage in diesem Chart um.
   */
  pickTemplate(key, tab = null) {
    const a = this.app, st = a.state;
    // Zelle eines Layouts mit fester Vorlage: „4 Charts“ oder (ab 1.9.15) „Ausführung“
    const inLay = APP.embed && !!APP.init?.pin, cellLay = !inLay ? null : APP.ex ? 'ex' : 'mtf';
    // „1 Chart groß“ (ab 1.9.21) ist dieselbe Ansicht wie „4 Charts“, nur mit einem Chart in voller Größe
    const view = TPL_VIEWS[key] || null;
    // „4 Charts“ und „Ausführung“ sind Ansichten mit mehreren Feldern: sie öffnen sich mit dem Coin dieses Charts
    const lay = view ? view.of : key === 'mtf' || key === 'ex' ? key : null;
    // welche Fassung der „4 Charts“: 1 = ein Chart groß (tab = welcher), 0 = alle vier
    const how = lay === 'mtf' ? { one: view ? 1 : 0, ...(view && Number.isInteger(tab) ? { tab } : {}) } : null;
    // Fenster eines Workspace (ab 1.9.18): „4 Charts“ und „Ausführung“ gibt es dort als Fenster bzw. Vorgabe, Delta-Kerzen
    // und Heatmap behalten ihre Vorlage – nichts führt aus dem Workspace hinaus
    if (APP.ws) {
      if (lay) { this.toast('Im Workspace gibt es das als Fenster: oben „Fenster“ (Delta-Kerzen, Heatmap) oder unter „Workspace“ die Vorgabe „4 Zeiteinheiten“', 'info', 5500); return; }
      if (APP.ex) { if (key !== st.template) this.toast('Dieses Fenster zeigt immer ' + (APP.ex === 'fp' ? 'die Delta-Kerzen' : 'die Heatmap') + '. Für eine andere Vorlage: oben „Fenster“ → Chart', 'info', 4500); return; }
      a.applyTemplate(key, { user: true });
      this.toast('Vorlage: ' + a.templateName(key), 'info', 2000);
      return;
    }
    // (auch aus einer Ausführungs-Zelle heraus, die neben den „4 Charts“ steht)
    // schon offen: dieselbe Ansicht in derselben Fassung (und, bei „1 Chart groß“, kein anderer der vier Charts gewählt)
    const sameHow = lay !== 'mtf' || (!!APP.big === !!view && !(view && Number.isInteger(tab) && APP.slot !== 21 + tab));
    if (lay && (lay === cellLay || (lay === 'mtf' && APP.exIn === 'mtf')) && sameHow) { this.toast('Diese Ansicht ist schon offen', 'info', 1800); return; }
    if (lay === 'ex' && a.market.local) { this.toast('Die Ansicht „Ausführung“ gibt es für Coins (Binance, Bybit …), nicht für ' + a.market.ticker(st.base) + ' über ATAS', 'info', 4500); return; }
    if (lay) {
      // „1 Chart groß“ kommt als helle Seite (die vier Charts übernehmen das Design des normalen Charts)
      if (view && view.theme && st.theme !== view.theme) a.setTheme(view.theme);
      a.saveState?.();
      window.top.location.href = new URL(layoutUrl(lay, st, how), location.href).href;
      return;
    }
    if (cellLay === 'ex' && key === st.template) return;
    if (inLay && key !== st.template && TEMPLATES[key]) { a.saveState?.(); window.top.location.href = new URL(chartUrl({ base: st.base, market: st.market }, key), location.href).href; return; }
    a.applyTemplate(key, { user: true });
    this.toast('Vorlage: ' + a.templateName(key), 'info', 2000);
  }

  /** Chart-Einstellungen wie in ATAS: Kerzenfarben (Körper, Rand, Docht), Hintergrund, Gitter, Fadenkreuz, Schrift, Preislinie. */
  openChartSettings() {
    const a = this.app, st = a.state;
    const cur = { ...st.chartCol, countdown: st.countdown !== false, symLabel: st.symLabel !== false, tabsOn: st.tabsOn !== false, fpAuto: st.fpAuto !== false };
    const schema = [
      { sec: 'Kerzen' },
      { k: 'up', label: 'Körper steigend', t: 'color', auto: true },
      { k: 'down', label: 'Körper fallend', t: 'color', auto: true },
      { k: 'borderVis', label: 'Kerzenrand zeichnen', t: 'bool' },
      { k: 'borderUp', label: 'Rand steigend', t: 'color', auto: true },
      { k: 'borderDown', label: 'Rand fallend', t: 'color', auto: true },
      { k: 'wickUp', label: 'Docht steigend', t: 'color', auto: true },
      { k: 'wickDown', label: 'Docht fallend', t: 'color', auto: true },
      { sec: 'Hintergrund und Gitter' },
      { k: 'bg', label: 'Hintergrund', t: 'color', auto: true },
      { k: 'gridV', label: 'Senkrechte Gitterlinien', t: 'bool' },
      { k: 'gridH', label: 'Waagerechte Gitterlinien', t: 'bool' },
      { k: 'grid', label: 'Farbe Gitter', t: 'color', auto: true },
      { k: 'border', label: 'Farbe Skalenrand', t: 'color', auto: true },
      { sec: 'Fadenkreuz, Schrift, Preis' },
      { k: 'crosshair', label: 'Farbe Fadenkreuz', t: 'color', auto: true },
      { k: 'crossStyle', label: 'Fadenkreuz-Linie', t: 'select', opts: [['large', 'lang gestrichelt'], ['dashed', 'gestrichelt'], ['dotted', 'gepunktet'], ['solid', 'durchgezogen']] },
      { k: 'text', label: 'Schriftfarbe (Skalen)', t: 'color', auto: true },
      { k: 'priceLine', label: 'Linie am letzten Preis', t: 'bool' },
      { k: 'countdown', label: 'Countdown bis Kerzenschluss', t: 'bool' },
      { k: 'symLabel', label: 'Symbolname am Preis', t: 'bool' },
      { sec: 'Tape (Trades)' },
      { k: 'tapeUp', label: 'Käufe', t: 'color', auto: true },
      { k: 'tapeDn', label: 'Verkäufe', t: 'color', auto: true },
      { sec: 'Oberfläche' },
      { k: 'tabsOn', label: 'Coin-Tabs über dem Chart (wie Browser-Tabs)', t: 'bool' },
      { k: 'fpAuto', label: 'Footprint beim Reinzoomen zeigen (wie ATAS)', t: 'bool' },
    ];
    const PRESETS = {
      tv: { up: '#26a69a', down: '#ef5350', borderUp: '#26a69a', borderDown: '#ef5350', wickUp: '#26a69a', wickDown: '#ef5350' },
      sw: { up: '#ffffff', down: '#131722', borderUp: '#131722', borderDown: '#131722', wickUp: '#131722', wickDown: '#131722' },
      atas: { up: '#00c78c', down: '#ff4d4d', borderUp: '#00c78c', borderDown: '#ff4d4d', wickUp: '#9aa0a6', wickDown: '#9aa0a6' },
      hollow: { up: '#00000000', down: '#131722', borderUp: '#131722', borderDown: '#131722', wickUp: '#131722', wickDown: '#131722' },
    };
    const body = el(`<div class="setdlg"><div class="tv-presets"><span>Vorlagen:</span><button class="tb" data-pre="tv">Grün / Rot</button><button class="tb" data-pre="atas">ATAS</button><button class="tb" data-pre="sw">Schwarz / Weiß</button><button class="tb" data-pre="hollow">Hohl</button></div>
      <div class="form" id="csForm">${formHtml(schema, cur)}</div>
      <div class="dlg-foot"><button class="tb" id="csReset">Alles automatisch (Design)</button><div class="grow"></div><button class="tb primary" id="csOk">Fertig</button></div></div>`);
    const close = this.modal('Chart-Einstellungen', body);
    const apply = () => {
      // „auto“ abgewählt: mit der Farbe weitermachen, die gerade zu sehen ist
      const th = a.theme;
      for (const f of schema) if (f.t === 'color' && cur[f.k] === '#888888') {
        const v = ['up', 'down', 'borderUp', 'borderDown', 'wickUp', 'wickDown'].includes(f.k) ? th.candles[f.k] : f.k === 'tapeUp' ? (th.dark ? '#26a69a' : '#089981') : f.k === 'tapeDn' ? (th.dark ? '#ef5350' : '#f23645') : th[f.k];
        if (typeof v === 'string' && v.startsWith('#')) cur[f.k] = v;
      }
      const { countdown, symLabel, tabsOn, fpAuto, ...col } = cur;
      st.chartCol = { ...st.chartCol, ...col };
      st.countdown = countdown; st.symLabel = symLabel; st.tabsOn = tabsOn;
      if (st.fpAuto !== fpAuto) { st.fpAuto = fpAuto; a.syncBigTrades(); a.recompute(); }
      a._save();
      a.applyTheme();
      this.renderAll();
    };
    const rerender = () => { $('#csForm', body).innerHTML = formHtml(schema, cur); this.bindForm($('#csForm', body), cur, (imm) => { if (imm) apply(); }, rerender); };
    this.bindForm($('#csForm', body), cur, (imm) => { if (imm) apply(); }, rerender);
    $$('[data-pre]', body).forEach(b => b.onclick = () => { Object.assign(cur, PRESETS[b.dataset.pre]); apply(); rerender(); });
    $('#csReset', body).onclick = () => { for (const f of schema) if (f.t === 'color') cur[f.k] = 'auto'; apply(); rerender(); };
    $('#csOk', body).onclick = close;
  }

  /** Indikatoren der aktuellen Vorlage in eine andere kopieren (z. B. versehentlich in die falsche gebaut). */
  openCopyTemplate() {
    const a = this.app, st = a.state;
    const all = [...Object.entries(TEMPLATES).map(([k, t]) => [k, t.name]), ...(st.userTpls || []).map(t => [t.id, t.name])].filter(([k]) => k !== st.template);
    const body = el(`<div class="setdlg"><div class="info-box">Kopiert alle ${st.indicators.length} Indikatoren mit ihren Einstellungen aus „${esc(a.templateName())}“. Der bisherige Inhalt der Ziel-Vorlage wird ersetzt.</div>
      <div class="menu wide">${all.map(([k, n]) => `<div class="mi tpl" data-to="${k}"><b>${esc(n)}</b></div>`).join('')}</div></div>`);
    const close = this.modal('Kopieren nach …', body);
    body.onclick = (e) => {
      const it = e.target.closest('[data-to]');
      if (!it) return;
      close();
      a.copyTemplateTo(it.dataset.to);
      a.applyTemplate(it.dataset.to);
      this.toast(`Kopiert nach „${a.templateName(it.dataset.to)}“`, 'info', 2500);
    };
  }
  /** Vorlage als Code/Link teilen – auf dem Handy in der App unter Vorlagen → importieren einfügen. */
  openShareTemplate() {
    const a = this.app;
    const code = a.exportTemplate(), link = a.shareLink();
    const body = el(`<div class="setdlg">
      <div class="info-box"><b>So kommt die Vorlage aufs Handy:</b><br>1. „Code kopieren“ und dir selbst schicken (z. B. WhatsApp, Discord).<br>2. Auf dem Handy den Code kopieren, TQI Charts öffnen → Vorlagen → „Vorlage importieren“ → einfügen.<br>Der Link öffnet die Vorlage im Browser (die Home-Bildschirm-App auf dem iPhone hat einen eigenen Speicher, dort den Code nehmen).</div>
      <textarea class="codebox" readonly rows="4">${esc(code)}</textarea>
      <div class="dlg-foot stack"><button class="tb" id="shCode">${ICON.copy}<span>Code kopieren</span></button><button class="tb" id="shLink">Link kopieren</button>${navigator.share ? '<button class="tb" id="shShare">Teilen …</button>' : ''}<div class="grow"></div><button class="tb primary" id="shOk">Fertig</button></div></div>`);
    const close = this.modal('Vorlage teilen: ' + a.templateName(), body);
    const copy = async (txt, what) => {
      try { await navigator.clipboard.writeText(txt); this.toast(what + ' kopiert', 'info', 1800); }
      catch { const ta = $('.codebox', body); ta.value = txt; ta.select(); document.execCommand?.('copy'); this.toast(what + ' markiert – kopieren mit Strg+C', 'info', 2500); }
    };
    $('#shCode', body).onclick = () => copy(code, 'Code');
    $('#shLink', body).onclick = () => copy(link, 'Link');
    $('#shShare', body)?.addEventListener('click', () => navigator.share({ title: 'TQI Charts Vorlage', text: code }).catch(() => {}));
    $('#shOk', body).onclick = close;
  }
  /** Importierte Vorlage: als Standard übernehmen oder als neue Vorlage speichern. */
  openImport(imp) {
    const a = this.app;
    const body = el(`<div class="setdlg"><div class="info-box">„${esc(imp.name)}“ mit ${imp.list.length} Indikatoren: ${esc(imp.list.map(x => TYPES[x.type].name).join(', '))}.</div>
      <div class="dlg-foot stack"><button class="tb primary" id="imStd">Als „Standard“ übernehmen</button><button class="tb" id="imNew">Als neue Vorlage</button><div class="grow"></div><button class="tb" id="imNo">Abbrechen</button></div></div>`);
    const close = this.modal('Vorlage importieren', body);
    $('#imStd', body).onclick = () => { close(); a.applyImported(imp, 'bild'); this.toast('Standard-Vorlage übernommen', 'info', 2200); };
    $('#imNew', body).onclick = () => { close(); a.applyImported(imp, 'new'); this.toast('Neue Vorlage gespeichert', 'info', 2200); };
    $('#imNo', body).onclick = close;
  }

  // ================================================================ Dialoge
  modal(title, content, { onClose, wide = false } = {}) {
    const root = $('#modal');
    const m = el(`<div class="mback"><div class="mdlg ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <div class="dlg-head">${title ? `<b>${esc(title)}</b>` : ''}<div class="grow"></div><button class="tb icon" data-close title="Schließen">${ICON.close}</button></div>
      <div class="mbody"></div></div></div>`);
    $('.mbody', m).appendChild(content);
    root.appendChild(m);
    const close = () => { if (!m.isConnected) return; m.remove(); onClose?.(); };
    m.addEventListener('pointerdown', (e) => { if (e.target === m) close(); });
    $('[data-close]', m).onclick = close;
    m._close = close;
    requestAnimationFrame(() => m.classList.add('on'));
    return close;
  }
  closeTopModal() { const ms = $$('#modal .mback'); const m = ms[ms.length - 1]; if (m) { m._close(); return true; } return false; }

  openSymbolDialog(addToWatch = false, prefill = '') {
    const a = this.app, st = a.state;
    let mk = addToWatch ? st.market : 'all';
    const body = el(`<div class="symdlg">
      <div class="search">${ICON.search}<input id="symQ" placeholder="Symbol oder Name (z. B. BTC, Solana)" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(prefill)}"></div>
      <div class="chips" id="symMk">${[['all', 'Alle Börsen'], ...Object.values(MARKETS).map(m => [m.id, m.label])].map(([k, l]) => `<button class="chip ${k === mk ? 'on' : ''}" data-mk="${k}">${l}</button>`).join('')}</div>
      <div class="symlist" id="symList"></div></div>`);
    const close = this.modal(addToWatch ? 'Zur Watchlist hinzufügen' : 'Symbol suchen', body, { wide: true });
    const q = $('#symQ', body);
    const render = () => {
      const term = q.value.trim().toUpperCase();
      let coins = COINS.filter(([b, n]) => !term || b.includes(term) || n.toUpperCase().includes(term));
      if (term && /^[A-Z0-9]{2,12}$/.test(term) && !COINS.some(([b]) => b === term)) coins = [[term, 'eigenes Symbol'], ...coins];
      // Sternliste zuerst (ohne Suchbegriff auch eigene Symbole mit Stern)
      const fav = stars.list();
      if (!term) for (const b of [...fav].reverse()) if (!coins.some(([x]) => x === b)) coins.unshift([b, COIN_NAME[b] || 'eigenes Symbol']);
      coins = [...coins.filter(([b]) => fav.includes(b)).sort((x, y) => fav.indexOf(x[0]) - fav.indexOf(y[0])), ...coins.filter(([b]) => !fav.includes(b))];
      const mks = mk === 'all' ? Object.values(MARKETS) : [MARKETS[mk]];
      const rows = [];
      // ATAS-Markt nur mit dem Symbol aus ATAS, Krypto-Börsen ohne es
      for (const [b, n] of coins.slice(0, 60)) for (const m of mks) { if (ATAS_INFO && (m.local ? b !== ATAS_INFO.symbol : b === ATAS_INFO.symbol)) continue; rows.push({ b, n, m }); }
      // Stern an jeder Zeile (ab 1.9.20), also an jeder Börse: ein Stern je Coin – er leuchtet in der Zeile der Börse, auf
      // der der Coin aus der Sternliste öffnet. Ein Klick in einer anderen Zeile hängt ihn dorthin um.
      const starMk = new Map(fav.map(b => [b, coinMarket(b)]));
      $('#symList', body).innerHTML = rows.slice(0, 240).map(r => {
        const has = starMk.has(r.b), on = has && starMk.get(r.b) === r.m.id;
        const tip = on ? 'Stern entfernen' : has ? `Stern hierher umhängen – ${r.b} öffnet dann aus der Sternliste auf ${r.m.label}` : `Stern setzen – ${r.b} kommt in die Sternliste und öffnet auf ${r.m.label}`;
        return `<div class="sym-row ${r.b === st.base && r.m.id === st.market ? 'on' : ''}" data-b="${r.b}" data-m="${r.m.id}">
        <button class="sym-star ${on ? 'on' : ''}" data-star="${esc(r.b)}" data-sm="${r.m.id}" title="${esc(tip)}">${on ? ICON.starFill : ICON.star}</button>${coinBadge(r.b, 24)}<b>${esc(r.m.ticker(r.b))}</b><span class="nm">${esc(r.n)}</span><span class="grow"></span><span class="mk">${esc(r.m.desc)}</span><span class="ex">${r.m.badge}</span></div>`;
      }).join('') || '<div class="muted pad">Nichts gefunden</div>';
    };
    q.oninput = render;
    $('#symMk', body).onclick = (e) => { const c = e.target.closest('[data-mk]'); if (!c) return; mk = c.dataset.mk; $$('#symMk .chip', body).forEach(x => x.classList.toggle('on', x === c)); render(); };
    $('#symList', body).onclick = (e) => {
      const sb = e.target.closest('[data-star]');
      if (sb) {
        e.stopPropagation();
        const b = sb.dataset.star, m = sb.dataset.sm;
        // Stern in der Zeile seiner Börse: weg. Sonst setzen bzw. umhängen – die Börse wird nur gemerkt, wenn sie vom
        // Standard (Binance Perp) abweicht; so folgt ein Stern ohne eigene Börse weiter dem Standard.
        if (stars.has(b) && coinMarket(b) === m) stars.remove(b);
        else stars.set(b, !MARKETS[m] || MARKETS[m].local || m === defaultMarket(b) ? null : m);
        render(); this.refreshStars(); return;
      }
      const r = e.target.closest('[data-b]');
      if (!r) return;
      close();
      if (addToWatch) { if (!st.watchlist.includes(r.dataset.b)) a.setState({ watchlist: [...st.watchlist, r.dataset.b] }, { render: false }); this.renderRight(); }
      else a.setSymbol(r.dataset.b, r.dataset.m);
    };
    q.onkeydown = (e) => { if (e.key === 'Enter') { const f = $('#symList .sym-row', body); f?.click(); } };
    render();
    setTimeout(() => { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 30);
  }

  openIndicatorDialog() {
    const a = this.app;
    let cat = 'tqi';
    const body = el(`<div class="inddlg">
      <div class="search">${ICON.search}<input id="indQ" placeholder="Indikator suchen" autocomplete="off"></div>
      <div class="ind-cols"><nav class="ind-cats" id="indCats"></nav><div class="ind-list" id="indList"></div></div></div>`);
    const close = this.modal('Indikatoren', body, { wide: true });
    const render = () => {
      const q = $('#indQ', body).value.trim().toLowerCase();
      $('#indCats', body).innerHTML = [...CATEGORIES, ['active', `Aktiv (${a.state.indicators.length})`]].map(([k, l]) => `<button class="${k === cat && !q ? 'on' : ''}" data-cat="${k}">${l}</button>`).join('');
      let list;
      if (q) list = REGISTRY.filter(t => (t.name + ' ' + t.desc).toLowerCase().includes(q)).map(t => ({ T: t }));
      else if (cat === 'active') list = a.state.indicators.map(x => ({ T: TYPES[x.type], ind: x }));
      else list = REGISTRY.filter(t => t.cat === cat).map(t => ({ T: t }));
      $('#indList', body).innerHTML = list.map(({ T, ind }) => {
        const active = ind || a.state.indicators.find(x => x.type === T.type);
        return `<div class="ind-row" data-type="${T.type}" ${ind ? `data-uid="${ind.uid}"` : ''}>
          <div class="ind-tx"><b>${esc(ind ? T.title(ind.s) : T.name)}</b><small>${esc(T.desc)}</small></div>
          ${active ? `<span class="tag">${ind && !ind.visible ? 'ausgeblendet' : 'aktiv'}</span>` : ''}
          ${ind ? `<button class="tb icon" data-set="${ind.uid}" title="Einstellungen">${ICON.gear}</button><button class="tb icon" data-del="${ind.uid}" title="Entfernen">${ICON.trash}</button>` : `<button class="tb add" data-add="${T.type}">${active && !T.multi ? 'Einstellungen' : '+ Hinzufügen'}</button>`}
        </div>`;
      }).join('') || '<div class="muted pad">Keine Indikatoren</div>';
    };
    $('#indQ', body).oninput = render;
    $('#indCats', body).onclick = (e) => { const b = e.target.closest('[data-cat]'); if (b) { cat = b.dataset.cat; $('#indQ', body).value = ''; render(); } };
    $('#indList', body).onclick = (e) => {
      const add = e.target.closest('[data-add]'), set = e.target.closest('[data-set]'), del = e.target.closest('[data-del]');
      if (set) { this.openIndicatorSettings(set.dataset.set); return; }
      if (del) { a.removeIndicator(del.dataset.del); render(); return; }
      const row = e.target.closest('[data-type]');
      const type = add?.dataset.add || (row && !row.dataset.uid ? row.dataset.type : null);
      if (!type) return;
      const T = TYPES[type];
      const ex = a.state.indicators.find(x => x.type === type);
      if (ex && !T.multi) { this.openIndicatorSettings(ex.uid); return; }
      a.addIndicator(type);
      this.toast(T.name + ' hinzugefügt', 'info', 1600);
      if (this.mobile) close(); else render();
    };
    render();
    if (!this.mobile) setTimeout(() => $('#indQ', body).focus(), 30);
  }

  /** Einstellungen wie TradingView: Reiter Eingaben / Stil / Sichtbarkeit, Standardwerte-Menü, Abbrechen / Ok. */
  openIndicatorSettings(uid) {
    const a = this.app;
    const ind = a.state.indicators.find(x => x.uid === uid);
    if (!ind) return;
    const T = TYPES[ind.type];
    const orig = deepClone(ind.s), origVis = deepClone(ind.vis || null);
    let cur = deepClone(ind.s);
    const vis = Object.assign({ min: true, hour: true, day: true, week: true }, ind.vis || {});
    const tabs = splitSchema(T.schema);
    const order = [['inputs', 'Eingaben'], ['style', 'Stil'], ['vis', 'Sichtbarkeit']].filter(([k]) => k === 'vis' || tabs[k].length);
    let tab = order[0][0];
    const body = el(`<div class="setdlg tvdlg">
      <div class="tv-tabs">${order.map(([k, l]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="form" id="frm"></div>
      <div class="dlg-foot"><div class="dd-wrap"><button class="tb" id="fDef">Standardwerte ${ICON.chev}</button></div><div class="grow"></div><button class="tb" id="fCancel">Abbrechen</button><button class="tb primary" id="fOk">Ok</button></div></div>`);
    const close = this.modal(T.name, body);
    const render = () => {
      $$('.tv-tabs button', body).forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
      if (tab === 'vis') {
        $('#frm', body).innerHTML = `<div class="f-sec">Anzeigen auf Zeiteinheiten</div>` + [['min', 'Minuten', '1 – 30 Min.'], ['hour', 'Stunden', '1 – 12 Std.'], ['day', 'Tage', '1 T'], ['week', 'Wochen und Monate', '1 W, 1 M']]
          .map(([k, l, r]) => `<div class="f-row f-chk"><label class="chk"><input type="checkbox" data-vis="${k}" ${vis[k] ? 'checked' : ''}><i></i><span>${l}</span></label><span class="f-ctl muted">${r}</span></div>`).join('');
      } else $('#frm', body).innerHTML = groupsHtml(tabs[tab], cur);
    };
    render();
    const apply = () => {
      ind.vis = Object.values(vis).every(Boolean) ? undefined : { ...vis };
      a.updateIndicator(uid, deepClone(cur));
      this.renderLegend();
    };
    let tmr;
    const later = () => { clearTimeout(tmr); tmr = setTimeout(apply, 200); };
    $('.tv-tabs', body).onclick = (e) => { const b = e.target.closest('[data-tab]'); if (b) { tab = b.dataset.tab; render(); } };
    $('#frm', body).addEventListener('change', (e) => { const v = e.target.dataset.vis; if (v) { vis[v] = e.target.checked; apply(); } });
    this.bindForm($('#frm', body), cur, (immediate) => immediate ? (clearTimeout(tmr), apply()) : later(), render);
    $('#fDef', body).onclick = (e) => {
      e.stopPropagation();
      const mine = a.state.myDefaults?.[ind.type];
      const menu = el(`<div class="dd-menu">
        <button data-d="factory">Auf Werkseinstellungen zurücksetzen</button>
        ${mine ? '<button data-d="mine">Meine Standardwerte laden</button>' : ''}
        <button data-d="save">Als meine Standardwerte speichern</button>
        ${mine ? '<button data-d="forget">Meine Standardwerte löschen</button>' : ''}</div>`);
      const wrap = $('.dd-wrap', body);
      $('.dd-menu', wrap)?.remove();
      wrap.appendChild(menu);
      const off = (ev) => { if (!menu.contains(ev.target)) { menu.remove(); document.removeEventListener('pointerdown', off, true); } };
      setTimeout(() => document.addEventListener('pointerdown', off, true));
      menu.onclick = (ev) => {
        const d = ev.target.closest('[data-d]')?.dataset.d;
        if (!d) return;
        if (d === 'factory') { cur = deepClone(T.defaults); }
        if (d === 'mine') { cur = mergeDefaults(T.defaults, mine); }
        if (d === 'save') { (a.state.myDefaults ||= {})[ind.type] = deepClone(cur); a._save(); this.toast('Als Standard für neue „' + T.name + '“ gespeichert', 'info', 2500); }
        if (d === 'forget') { delete a.state.myDefaults[ind.type]; a._save(); }
        menu.remove();
        this.bindForm($('#frm', body), cur, (immediate) => immediate ? (clearTimeout(tmr), apply()) : later(), render);
        render(); apply();
      };
    };
    $('#fCancel', body).onclick = () => { ind.vis = origVis || undefined; a.updateIndicator(uid, orig); this.renderLegend(); close(); };
    $('#fOk', body).onclick = () => { clearTimeout(tmr); apply(); close(); };
  }

  /**
   * Formular-Ereignisse: Eingaben, Farbwähler (Palette + Deckkraft), Linienbreite.
   * onChange(immediate) wird nach jeder Änderung gerufen. Bindet sich je Container nur einmal (Daten über Getter).
   */
  bindForm(box, cur, onChange, rerender) {
    box._fs = { cur, onChange, rerender };
    if (box._bound) return;
    box._bound = true;
    const st = () => box._fs;
    box.addEventListener('input', (e) => { if (e.target.dataset.k && e.target.dataset.t !== 'bool') { readField(e.target, st().cur); st().onChange(false); } });
    box.addEventListener('change', (e) => {
      if (!e.target.dataset.k) return;
      readField(e.target, st().cur);
      if (e.target.dataset.auto != null) st().rerender?.();
      // abhängige Felder aus- bzw. einschalten (z. B. Min. Volumen nur ohne Auto-Filter)
      $$('[data-offk]', box).forEach(x => { const off = (String(st().cur[x.dataset.offk]) === x.dataset.offv) === !x.dataset.offn; x.disabled = off; x.closest('.f-row')?.classList.toggle('off', off); });
      st().onChange(true);
    });
    box.addEventListener('click', (e) => {
      const sw = e.target.closest('.cswatch');
      if (sw) {
        e.preventDefault();
        const k = sw.dataset.sw;
        this.openColorPicker(sw, st().cur[k], (c) => { st().cur[k] = c; sw.style.setProperty('--c', cssColor(c)); sw.classList.remove('auto'); st().onChange(true); });
        return;
      }
      const wb = e.target.closest('.wpick [data-w]');
      if (wb) {
        e.preventDefault();
        const k = wb.parentElement.dataset.wk;
        st().cur[k] = +wb.dataset.w;
        $$('[data-w]', wb.parentElement).forEach(x => x.classList.toggle('on', x === wb));
        st().onChange(true);
      }
    });
  }

  /** Farbwähler wie TradingView: Palette, zuletzt benutzt, eigene Farbe (+), Deckkraft. */
  openColorPicker(anchor, value, onPick) {
    $('.cpick')?.remove();
    const a = this.app;
    let { hex, a: op } = splitColor(value === 'auto' ? '#787b86' : value);
    const recent = (a.state.recentColors || []).slice(0, 10);
    const pop = el(`<div class="cpick" role="dialog" aria-label="Farbe">
      <div class="cp-grid">${TV_PALETTE.map(row => row.map(c => `<button data-c="${c}" style="--c:${c}" class="${c === hex ? 'on' : ''}" title="${c}"></button>`).join('')).join('')}</div>
      ${recent.length ? `<div class="cp-recent">${recent.map(c => `<button data-c="${c}" style="--c:${c}"></button>`).join('')}</div>` : ''}
      <div class="cp-row"><label class="cp-add" title="Eigene Farbe">+<input type="color" value="${hex}"></label><span class="cp-cur" style="--c:${cssColor(joinColor(hex, op))}"></span></div>
      <div class="cp-op"><span>Deckkraft</span><input type="range" min="0" max="100" step="1" value="${Math.round(op * 100)}"><b>${Math.round(op * 100)} %</b></div>
    </div>`);
    document.body.appendChild(pop);
    // Lage: am Feld (PC) bzw. unten mittig (Handy)
    if (!this.mobile) {
      const r = anchor.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
      let x = Math.min(window.innerWidth - w - 8, Math.max(8, r.right - w)), y = r.bottom + 6;
      if (y + h > window.innerHeight - 8) y = Math.max(8, r.top - h - 6);
      pop.style.left = x + 'px'; pop.style.top = y + 'px';
    } else pop.classList.add('sheet');
    const emit = (remember) => {
      const c = joinColor(hex, op);
      $('.cp-cur', pop).style.setProperty('--c', cssColor(c));
      $$('.cp-grid [data-c]', pop).forEach(b => b.classList.toggle('on', b.dataset.c === hex));
      onPick(c);
      if (remember) { a.state.recentColors = [hex, ...(a.state.recentColors || []).filter(x => x !== hex)].slice(0, 10); a._save(); }
    };
    pop.addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (b) { hex = b.dataset.c; emit(true); } });
    $('.cp-add input', pop).addEventListener('input', (e) => { hex = e.target.value; emit(false); });
    $('.cp-add input', pop).addEventListener('change', (e) => { hex = e.target.value; emit(true); });
    $('.cp-op input', pop).addEventListener('input', (e) => { op = +e.target.value / 100; $('.cp-op b', pop).textContent = e.target.value + ' %'; emit(false); });
    const off = (ev) => { if (!pop.contains(ev.target) && ev.target !== anchor) { pop.remove(); document.removeEventListener('pointerdown', off, true); document.removeEventListener('keydown', esc2, true); } };
    const esc2 = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); pop.remove(); document.removeEventListener('pointerdown', off, true); document.removeEventListener('keydown', esc2, true); } };
    setTimeout(() => { document.addEventListener('pointerdown', off, true); document.addEventListener('keydown', esc2, true); });
  }

  openTpoSettings() {
    const a = this.app;
    const schema = [
      { sec: 'Profil' },
      { k: 'block', label: 'Zeit pro Buchstabe', t: 'select', opts: [['5m', '5 Minuten'], ['15m', '15 Minuten'], ['30m', '30 Minuten (klassisch)'], ['1h', '60 Minuten']] },
      { k: 'rowSize', label: 'Zeilengröße in Preis (0 = automatisch)', t: 'num', min: 0, max: 100000, step: 0.01 },
      { k: 'vaPct', label: 'Value Area (%)', t: 'int', min: 50, max: 95 },
      { k: 'ibMin', label: 'Initial Balance (Minuten)', t: 'int', min: 5, max: 480 },
      { sec: 'Darstellung' },
      { k: 'display', label: 'TPOs als', t: 'select', opts: [['auto', 'automatisch (Buchstaben beim Reinzoomen)'], ['letters', 'Buchstaben'], ['blocks', 'Blöcke']] },
      { k: 'colors', label: 'Farben', t: 'select', opts: [['gradient', 'Verlauf über den Tag'], ['mono', 'einfarbig']] },
      { k: 'poc', label: 'POC', t: 'bool' },
      { k: 'va', label: 'Value Area (VAH / VAL)', t: 'bool' },
      { k: 'vaFill', label: 'Value Area hinterlegen', t: 'bool' },
      { k: 'extendVa', label: 'VA-Linien bis Tagesende', t: 'bool' },
      { k: 'ib', label: 'Initial Balance (blauer Balken)', t: 'bool' },
      { k: 'openClose', label: 'Open / Close markieren', t: 'bool' },
      { k: 'singles', label: 'Single Prints hervorheben', t: 'bool' },
      { k: 'nakedPoc', label: 'Naked POCs nach rechts verlängern', t: 'bool' },
      { k: 'vp', label: 'Volumenprofil rechts', t: 'bool' },
      { k: 'vpWidth', label: 'Breite Volumenprofil (Anteil)', t: 'num', min: 0.1, max: 0.8, step: 0.05 },
    ];
    const cur = { ...a.state.tpo };
    const body = el(`<div class="setdlg"><div class="form">${formHtml(schema, cur)}</div>
      <div class="dlg-foot"><button class="tb" id="tReset">Standard</button><div class="grow"></div><button class="tb primary" id="tOk">Fertig</button></div></div>`);
    const close = this.modal('TPO (Market Profile)', body);
    this.bindForm($('.form', body), cur, () => a.setTpo({ ...cur }));
    $('#tOk', body).onclick = close;
    $('#tReset', body).onclick = () => { close(); a.setTpo({ block: '30m', rowSize: 0, display: 'auto', colors: 'gradient', vaPct: 68, ibMin: 60, poc: true, va: true, vaFill: true, ib: true, openClose: true, singles: true, vp: true, vpWidth: 0.3, nakedPoc: true, extendVa: false }); };
  }

  openSettings() {
    const a = this.app, st = a.state;
    const schema = [
      { sec: 'Session (TPO, Key Levels, Naked Levels)' },
      { k: 'sx.mode', label: 'Session', t: 'select', opts: SESSION_MODES },
      { k: 'sx.start', label: 'Eigene Session: Beginn (HH:MM)', t: 'text' },
      { k: 'sx.end', label: 'Eigene Session: Ende (HH:MM)', t: 'text' },
      { k: 'sx.tz', label: 'Eigene Session: Zeitzone', t: 'select', opts: [['Europe/Berlin', 'Berlin'], ['UTC', 'UTC'], ['America/New_York', 'New York'], ['America/Chicago', 'Chicago'], ['Europe/London', 'London'], ['Asia/Tokyo', 'Tokio']] },
      { k: 'sessionOffsetMin', label: 'Nur bei 00:00 UTC: Tagesbeginn verschieben (Minuten)', t: 'int', min: -720, max: 720 },
      { sec: 'Market Profile' },
      { k: 'tpoRow', label: 'TPO-Zeilengröße in Preis (0 = automatisch)', t: 'num', min: 0, max: 100000, step: 0.01 },
      { k: 'tpoVince', label: 'Automatische Zeilengröße wie WEB3 Vince: Tagesspanne der letzten 14 Tage ÷ 125 (etwa 125 Zeilen je Tag) – aus: mittlere Tagesspanne von 20 Tagen ÷ 100', t: 'bool' },
      { k: 'vaStep', label: 'Value Area: Zeilen pro Schritt', t: 'select', opts: [[2, '2 Zeilen (ATAS / CBOT-Methode)'], [1, '1 Zeile']] },
      { sec: 'Darstellung' },
      { k: 'theme', label: 'Design', t: 'select', opts: [['dark', 'Dunkel'], ['light', 'Hell (wie TradingView-Bild)']] },
      { k: 'candles', label: 'Kerzenfarben', t: 'select', opts: [['auto', 'automatisch (Dunkel: Grün/Rot, Hell: Schwarz/Weiß)'], ...Object.entries(CANDLE_STYLES).map(([k, v]) => [k, v.name])] },
      { k: 'tz', label: 'Zeitzone', t: 'select', opts: [['local', 'Lokal (' + tzOffsetLabel(Intl.DateTimeFormat().resolvedOptions().timeZone) + ')'], ['utc', 'UTC']] },
      { sec: 'Level-Beschriftung' },
      { k: 'd.labelSize', label: 'Schriftgröße', t: 'int', min: 8, max: 18 },
      { k: 'd.labelOffset', label: 'Abstand rechts (Kerzen)', t: 'int', min: 0, max: 100 },
      { k: 'd.labelNoOverlap', label: 'Beschriftungen nicht überlappen', t: 'bool' },
      { k: 'd.labelBg', label: 'Beschriftung mit Hintergrund', t: 'bool' },
      { k: 'd.labelMerge', label: 'Beschriftungen auf gleicher Höhe zusammenfassen (pdPOC · nPOC)', t: 'bool' },
      { sec: 'Übersicht' },
      { k: 'd.levelRange', label: 'Level und Zonen nur in Kursnähe zeigen (± %, 0 = alle)', t: 'num', min: 0, max: 100, step: 0.5 },
      // gilt für diesen Browser (alle Fenster und Zellen), wie der Wecker – steht auch im Alarm-Fenster
      { sec: 'Alarme' },
      { k: 'al.repeat', label: 'Neue Alarme klingeln', t: 'select', opts: [['once', 'nur einmal'], ['rep', 'dauerhaft (jedes Mal)']] },
      { k: 'al.repeatMin', label: 'Dauerhaft: frühestens wieder nach', t: 'select', opts: repeatChoices() },
    ];
    const sx = st.session || {};
    const flat = { theme: st.theme, candles: st.candles, tz: st.tz, sessionOffsetMin: st.sessionOffsetMin, tpoRow: st.tpoRow, tpoVince: st.tpoVince === true, vaStep: st.vaStep === 1 ? 1 : 2, 'sx.mode': sx.mode || 'utc', 'sx.start': sx.start || '02:00', 'sx.end': sx.end || '22:00', 'sx.tz': sx.tz || 'Europe/Berlin' };
    for (const [k, v] of Object.entries(st.display)) flat['d.' + k] = v;
    flat['al.repeat'] = bellCfg().repeat ? 'rep' : 'once'; flat['al.repeatMin'] = repeatMin();
    const body = el(`<div class="setdlg"><div class="form">${formHtml(schema, flat)}</div>
      <div class="info-box">
        <b>${APP.name} ${APP.version}</b><br>
        Daten: öffentliche Schnittstellen von Binance, Bybit, OKX, Coinbase und Bitstamp, direkt im Browser. Einstellungen, Zeichnungen und Watchlist werden nur in diesem Browser gespeichert.<br>
        Charts: TradingView Lightweight Charts™ Copyright (c) 2026 TradingView, Inc. <a href="https://www.tradingview.com/" target="_blank" rel="noopener">tradingview.com</a> (Apache-2.0).<br>
        Aktuelle TPO-Zeile: ${a.fmt(a.rowSize())} · Session: ${esc(a.sess.label())} · Kerzen geladen: ${nf(0).format(a.bars.length)}<br>
        Tipp: Wie ATAS mit deiner Session = „eigene Zeiten“ 02:00–22:00 Berlin. CME-Futures liegen um die Futures-Prämie über Krypto-Spot/Perp.
      </div>
      <button class="row-btn" id="sSync">${ICON.layers}<span>Sync PC ↔ Handy (GitHub Gist)</span><b>${a.sync?.cfg.auto && a.sync?.ready ? 'automatisch' : a.sync?.ready ? 'von Hand' : 'aus'}</b></button>
      <div class="dlg-foot"><button class="tb danger" id="sReset">Alles zurücksetzen</button><button class="tb" id="sChart">${ICON.candles}<span>Chart-Farben &amp; Kerzen …</span></button><div class="grow"></div><button class="tb primary" id="sOk">Fertig</button></div></div>`);
    const close = this.modal('Einstellungen', body);
    $('#sChart', body).onclick = () => { close(); this.openChartSettings(); };
    $('#sSync', body).onclick = () => { close(); this.openSync(); };
    this.bindForm($('.form', body), flat, (immediate) => {
      if (!immediate) return;
      const disp = {};
      for (const [k, v] of Object.entries(flat)) if (k.startsWith('d.')) disp[k.slice(2)] = v;
      const rc = bellCfg(), rOn = flat['al.repeat'] === 'rep', rMin = +flat['al.repeatMin'] || 1;
      if (rOn !== !!rc.repeat || rMin !== repeatMin()) { setBellCfg({ repeat: rOn, repeatMin: rMin }); a.remoteWatch?.soon?.(); this._apSig = ''; }
      const themeChanged = flat.theme !== st.theme || flat.candles !== st.candles;
      const okHm = (v, d) => /^\d{1,2}:\d{2}$/.test(String(v).trim()) ? String(v).trim().padStart(5, '0') : d;
      const nsx = { mode: flat['sx.mode'], start: okHm(flat['sx.start'], sx.start || '02:00'), end: okHm(flat['sx.end'], sx.end || '22:00'), tz: flat['sx.tz'] };
      const sessChanged = flat.sessionOffsetMin !== st.sessionOffsetMin || flat.tpoRow !== st.tpoRow || !!flat.tpoVince !== (st.tpoVince === true) || +flat.vaStep !== (st.vaStep === 1 ? 1 : 2) || JSON.stringify(nsx) !== JSON.stringify(st.session || {});
      Object.assign(st, { theme: flat.theme, candles: flat.candles, tz: flat.tz, sessionOffsetMin: flat.sessionOffsetMin, tpoRow: flat.tpoRow, tpoVince: !!flat.tpoVince, vaStep: +flat.vaStep === 1 ? 1 : 2, session: nsx, display: mergeDefaults(st.display, disp) });
      a._save();
      if (themeChanged) a.applyTheme();
      a.refreshTimeFormat();
      this.renderAll();
      if (sessChanged) { a.ensureNeeds(); if (a.isTpo) a.applySpacing(); }
      a.recompute(true);
    });
    $('#sOk', body).onclick = close;
    $('#sReset', body).onclick = () => {
      if (!confirm('Alle Einstellungen, Indikatoren und die Watchlist zurücksetzen? Zeichnungen bleiben erhalten.')) return;
      localStorage.removeItem(APP.key);
      location.reload();
    };
  }

  // ================================================================ Tastatur
  onKey(e) {
    if (e.key === 'Escape') {
      if (this.closeTopModal()) { e.preventDefault(); return; }
      if (this.app.replay?.selecting && !this.app.replay.on) { this.app.replay.exit(); return; }
      this.closePop(); return;
    }
    if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    if (this.app.replay?.onKey(e)) { e.preventDefault(); return; }
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey && e.code === 'KeyZ') { e.preventDefault(); this.app.undo(e.shiftKey); return; }
    if (mod && !e.altKey && e.code === 'KeyY') { e.preventDefault(); this.app.undo(true); return; }
    // Strg + S: Layout speichern wie bei TradingView (ab 1.9.15) – in einer Zelle speichert die Layout-Seite alle Zellen
    if (mod && !e.altKey && !e.shiftKey && e.code === 'KeyS') {
      e.preventDefault();
      if (APP.embed) { try { window.parent.postMessage({ type: 'tqi-save-layout' }, location.origin); } catch { /* egal */ } }
      else if (APP.slot === 1) this.saveChartLayout(false);
      return;
    }
    if (e.altKey && !mod && e.code === 'KeyK') { e.preventDefault(); this.app.toggleFocus(); return; }
    if (e.altKey && !mod && !$('#modal .mback')) {
      const k = e.code.replace('Key', '');
      const t = e.shiftKey ? { R: 'rect' }[k] : { T: 'trend', H: 'hline', J: 'hray', V: 'vline', F: 'fib' }[k];
      if (t) { e.preventDefault(); this.pickTool(t); return; }
      if (!e.shiftKey && k === 'A') { e.preventDefault(); const last = this.app.bars[this.app.bars.length - 1]; if (last) this.app.drawings.addAt('alert', last.c); return; }
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if ($('#modal .mback')) return;
    // Pfeil hoch/runter: nächster Coin, solange die Maus über der Watchlist steht (wie in TradingView)
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && this._wlHover && this.app.state.rightPanel === 'watch') {
      const rows = $$('#rbody .wl-row');
      const i = rows.findIndex(r => r.classList.contains('on'));
      const n = rows[i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1)];
      e.preventDefault();
      if (n && n !== rows[i]) { this.app.setSymbol(n.dataset.base, n.dataset.m); setTimeout(() => $('#rbody .wl-row.on')?.scrollIntoView({ block: 'nearest' }), 60); }
      return;
    }
    if (e.key === '/') { e.preventDefault(); this.openIndicatorDialog(); return; }
    if (/^[a-zA-Z]$/.test(e.key) && !['Delete', 'Backspace'].includes(e.key)) { e.preventDefault(); this.openSymbolDialog(false, e.key.toUpperCase()); return; }
    if (/^[0-9]$/.test(e.key)) { e.preventDefault(); this.openTfQuick(e.key); }
  }
  openTfQuick(first) {
    const body = el(`<div class="tfq"><input id="tfqI" value="${first}" autocomplete="off"><small>Zahl = Minuten, h = Stunden, D/W/M · Enter</small></div>`);
    const close = this.modal('Zeiteinheit', body);
    const i = $('#tfqI', body);
    setTimeout(() => { i.focus(); i.setSelectionRange(1, 1); }, 20);
    i.onkeydown = (e) => {
      if (e.key !== 'Enter') return;
      const v = i.value.trim();
      let tf = null;
      const m = /^(\d+)\s*([mhdwMHDW]?)$/.exec(v);
      if (m) {
        const n = +m[1], u = m[2];
        if (!u || u === 'm') tf = TIMEFRAMES.find(t => t.min === n)?.id;
        else if (u.toLowerCase() === 'h') tf = TIMEFRAMES.find(t => t.min === n * 60)?.id;
        else if (u.toLowerCase() === 'd' && n === 1) tf = '1D';
        else if (u.toLowerCase() === 'w' && n === 1) tf = '1W';
        else if (u === 'M' && n === 1) tf = '1M';
      }
      close();
      if (tf) this.app.setTf(tf); else this.toast('Zeiteinheit nicht verfügbar: ' + v, 'error');
    };
  }
}

/** Ebenen: Indikator-Gruppen, die man mit einem Tipp ein- und ausschalten kann. */
const LAYERS = [
  ['levels', 'Level (Key Levels, Naked, IB, Sessions, Termine …)', ['keylevels', 'naked', 'inst', 'htfvwap', 'va', 'sfp', 'options', 'sessions', 'events', 'ib']],
  ['vwap', 'VWAPs (VWAP-Bänder, Rolling VWAP)', ['vwap', 'rvwap', 'compare']],
  ['profile', 'Profile (TPO, Volume Profile)', ['tpo', 'vp']],
  ['flow', 'Orderflow (Big Trades, HVB, Volumen, CVD, OI …)', ['bigtrades', 'hvb', 'volcandles', 'liq', 'volume', 'cvd', 'oi', 'funding', 'footprint', 'absorption']],
  ['std', 'Standard (EMA, Bollinger, RSI, MACD, ATR)', ['ma', 'bb', 'rsi', 'macd', 'atr']],
];

// ================================================================ Formulare
const TV_BASE = ['#f23645', '#ff9800', '#ffeb3b', '#4caf50', '#089981', '#00bcd4', '#2962ff', '#673ab7', '#9c27b0', '#e91e63'];
const TV_PALETTE = [
  ['#ffffff', '#d1d4dc', '#b2b5be', '#9598a1', '#787b86', '#5d606b', '#434651', '#2a2e39', '#131722', '#000000'],
  TV_BASE,
  TV_BASE.map(c => mixHex(c, '#ffffff', 0.18)),
  TV_BASE.map(c => mixHex(c, '#ffffff', 0.36)),
  TV_BASE.map(c => mixHex(c, '#ffffff', 0.58)),
  TV_BASE.map(c => mixHex(c, '#ffffff', 0.8)),
  TV_BASE.map(c => mixHex(c, '#000000', 0.72)),
  TV_BASE.map(c => mixHex(c, '#000000', 0.5)),
];
const STYLE_SEC = /Darstellung|Farbe|Stil|Linien|TPOs|Hintergrund|Beschriftung|Anzeige/i;
/** Schema in Reiter aufteilen: Abschnitte mit tab: 'style' (oder Stil-Namen) → Stil; Farben aus Eingaben → Stil/Farben. */
function splitSchema(schema) {
  const tabs = { inputs: [], style: [] };
  let g = null, gt = 'inputs';
  const colors = { sec: 'Farben', fields: [] };
  for (const f of schema) {
    if (f.sec) { gt = f.tab || (STYLE_SEC.test(f.sec) ? 'style' : 'inputs'); g = { sec: f.sec, fields: [] }; tabs[gt].push(g); continue; }
    if (!g) { g = { sec: null, fields: [] }; gt = 'inputs'; tabs.inputs.push(g); }
    if (gt === 'inputs' && (f.t === 'color' || f.t === 'width')) colors.fields.push(f); else g.fields.push(f);
  }
  if (colors.fields.length) tabs.style.push(colors);
  for (const k of Object.keys(tabs)) tabs[k] = tabs[k].filter(x => x.fields.length);
  return tabs;
}
function groupsHtml(groups, s) {
  return groups.map(g => (g.sec ? `<div class="f-sec">${esc(g.sec)}</div>` : '') + g.fields.map(f => fieldHtml(f, s)).join('')).join('');
}
/** Pause der dauerhaften Alarme als Text („1 Minute“). */
function repeatText() {
  const m = repeatMin(), hit = REPEAT_MINUTES.find(x => x[0] === m);
  return hit ? hit[1] : m < 1 ? Math.round(m * 60) + ' Sekunden' : nf(m % 1 ? 1 : 0).format(m) + ' Minuten';
}
/** Auswahl der Pause; ein eingestellter Wert, der nicht in der Liste steht, bleibt wählbar. */
function repeatChoices() { const m = repeatMin(); return REPEAT_MINUTES.some(x => x[0] === m) ? REPEAT_MINUTES : [[m, repeatText()], ...REPEAT_MINUTES]; }
function repeatOpts() { const m = repeatMin(); return repeatChoices().map(([v, t]) => `<option value="${v}" ${v === m ? 'selected' : ''}>${esc(t)}</option>`).join(''); }
function formHtml(schema, s) {
  const out = [];
  for (const f of schema) out.push(f.sec ? `<div class="f-sec">${esc(f.sec)}</div>` : fieldHtml(f, s));
  return out.join('');
}
function swatchHtml(k, v) {
  const auto = v === 'auto';
  return `<button type="button" class="cswatch ${auto ? 'auto' : ''}" data-sw="${k}" style="--c:${auto ? 'transparent' : cssColor(v)}" title="Farbe wählen"></button>`;
}
function widthHtml(k, v) {
  return `<span class="wpick" data-wk="${k}">${[1, 2, 3, 4].map(w => `<button type="button" class="${+v === w ? 'on' : ''}" data-w="${w}" title="${w} px"><i style="height:${w}px"></i></button>`).join('')}</span>`;
}
function fieldHtml(f, s) {
  const v = s[f.k];
  const id = 'f_' + f.k.replace(/\W/g, '_');
  if (f.t === 'bool') {
    const extra = (f.color ? swatchHtml(f.color, s[f.color]) : '') + (f.width ? widthHtml(f.width, s[f.width]) : '');
    // lockIf: Haken gesperrt, solange das andere Feld den Wert hat (z. B. die Perioden bei „Automatisch nach Zeiteinheit“)
    // onIf (ab 1.9.19): umgekehrt – der Haken gilt nur, solange das andere Feld den Wert hat (z. B. „Docht zählt“ nur bei der Swing-Regel)
    const lk = f.lockIf || f.onIf, neg = !f.lockIf && !!f.onIf, off = !!lk && (String(s[lk[0]]) === String(lk[1])) === !neg;
    return `<div class="f-row f-chk${off ? ' off' : ''}"><label class="chk"><input type="checkbox" data-k="${f.k}" data-t="bool" ${v ? 'checked' : ''}${lk ? ` data-offk="${lk[0]}" data-offv="${lk[1]}"${neg ? ' data-offn="1"' : ''}${off ? ' disabled' : ''}` : ''}><i></i><span>${esc(f.label)}</span></label>${extra ? `<span class="f-ctl">${extra}</span>` : ''}</div>`;
  }
  let input;
  switch (f.t) {
    case 'int': case 'num': input = `<input id="${id}" type="number" inputmode="decimal" data-k="${f.k}" data-t="${f.t}" value="${v}" ${f.min != null ? `min="${f.min}"` : ''} ${f.max != null ? `max="${f.max}"` : ''} step="${f.step || 1}">`; break;
    case 'select': input = `<select id="${id}" data-k="${f.k}" data-t="select">${(typeof f.opts === 'function' ? f.opts() : f.opts).map(([k, l]) => `<option value="${k}" ${String(k) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`; break;
    case 'date': input = `<input id="${id}" type="date" data-k="${f.k}" data-t="date" value="${esc(v)}">`; break;
    case 'text': input = `<input id="${id}" type="text" data-k="${f.k}" data-t="text" value="${esc(v ?? '')}" maxlength="40">`; break;
    case 'width': input = widthHtml(f.k, v); break;
    case 'color': {
      const auto = v === 'auto';
      input = (f.auto ? `<label class="mini"><input type="checkbox" data-k="${f.k}" data-t="auto" data-auto ${auto ? 'checked' : ''}> auto</label>` : '') + swatchHtml(f.k, v);
      break;
    }
    default: input = esc(String(v));
  }
  if (f.color && f.t !== 'color') input += ' ' + swatchHtml(f.color, s[f.color]);
  // offIf: aus, wenn das andere Feld den Wert hat · onIf: nur an, wenn es ihn hat
  const cond = f.offIf || f.onIf;
  if (cond) {
    const off = (String(s[cond[0]]) === String(cond[1])) === !!f.offIf;
    input = input.replace(/<(input|select)\b/, `<$1 data-offk="${cond[0]}" data-offv="${cond[1]}" ${f.onIf ? 'data-offn="1"' : ''} ${off ? 'disabled' : ''}`);
    return `<div class="f-row ${off ? 'off' : ''}"><label for="${id}">${esc(f.label)}</label><span class="f-ctl">${input}</span></div>`;
  }
  return `<div class="f-row"><label for="${id}">${esc(f.label)}</label><span class="f-ctl">${input}</span></div>`;
}
function readField(t, s) {
  const k = t.dataset.k;
  if (!k) return;
  const ty = t.dataset.t;
  if (ty === 'bool') s[k] = t.checked;
  else if (ty === 'int') { const v = parseInt(t.value, 10); if (Number.isFinite(v)) s[k] = clampNum(v, t); }
  else if (ty === 'num') { const v = parseFloat(String(t.value).replace(',', '.')); if (Number.isFinite(v)) s[k] = clampNum(v, t); }
  else if (ty === 'select') { const cur = s[k]; s[k] = typeof cur === 'number' ? +t.value : t.value; }
  else if (ty === 'date') s[k] = t.value;
  else if (ty === 'text') s[k] = t.value;
  else if (ty === 'color') s[k] = t.value;
  else if (ty === 'auto') s[k] = t.checked ? 'auto' : '#888888';
}
function clampNum(v, t) {
  const mn = t.min !== '' ? parseFloat(t.min) : -Infinity, mx = t.max !== '' ? parseFloat(t.max) : Infinity;
  return Math.min(mx, Math.max(mn, v));
}
function toHex(c) {
  if (!c) return '#888888';
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  if (/^#[0-9a-f]{3}$/i.test(c)) return '#' + c.slice(1).split('').map(x => x + x).join('');
  return '#888888';
}
function logoSvg() {
  return `<svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><rect x="1" y="1" width="30" height="30" rx="7" fill="currentColor" opacity=".12"/><path d="M9 21V13M9 11V8M16 24V15M16 13v-2M23 19v-9M23 8V6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><rect x="7.2" y="13" width="3.6" height="6" rx="1" fill="#e91e63"/><rect x="14.2" y="11" width="3.6" height="8" rx="1" fill="currentColor"/><rect x="21.2" y="10" width="3.6" height="6" rx="1" fill="#7c3aed"/></svg>`;
}
