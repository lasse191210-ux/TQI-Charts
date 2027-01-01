// TQI Charts – Hauptsteuerung: Chart, Daten, Indikatoren, Live-Updates.
import { createChart, CandlestickSeries, BarSeries, LineSeries, AreaSeries, HistogramSeries, CrosshairMode, LineStyle, PriceScaleMode } from './vendor/lightweight-charts.esm.js';
import { APP, TEMPLATES, TPL_VIEWS, DEFAULT_STATE, THEMES, CANDLE_STYLES, LOW_CORR_STEPS } from './config.js';
import { MARKETS, fetchBars, watchAtas, ATAS_INFO, MAIN_MARKET, FALLBACK_MARKET, loadBinancePerps, onPerpList } from './exchanges.js';
import { moveState, listReady } from './mainmarket.js';
import { DataHub } from './datafeed.js';
import { TYPES, BT_AUTO } from './indicators.js';
import { OverlayPrimitive, Scene } from './render/overlay.js';
import { Drawings } from './render/drawings.js';
import { TpoPaneView, buildTpoSessions } from './render/tpo.js';
import { BigTrades } from './bigtrades.js';
import { FpStore } from './fpstore.js';
import { OptionsData, GexMapData } from './options.js';
import { AtasBridge } from './atas.js';
import { AtasPanels } from './atasui.js';
import { Alerts } from './alerts.js';
import { ObjAlerts } from './objalerts.js';
import { AlertWatch, allAlerts } from './alertwatch.js';
import { lineAt } from './linealarm.js';
import { Trader } from './trader.js';
import { Replay } from './replay.js';
import { LevelAlerts } from './levelalerts.js';
import { Scanner } from './scanner.js';
import { CoinHeat } from './coinheat.js';
import { takePending } from './layouts.js';
import { RemoteWatch } from './remotewatch.js';
import { Journal } from './journal.js';
import { Sync } from './sync.js';
import { buildDayProfiles, autoRowSize, firstTouch } from './calc/profile.js';
import { trevKey, cleanTrev, trevLabel, TREV_TF } from './trev.js';
import { fundingHours } from './calc/flow.js';
import { heikinAshi } from './calc/std.js';
import * as U from './util.js';
import { UI } from './ui.js';

// Verbindung zum Options-Terminal (gleicher PC): Farbe und Dauer der Markierung, zusammengehörige Basiswerte
const LINK_COL = '#fde047', LINK_TTL = 30 * 60000;
// Indikatoren, die das Tape je Sekunde brauchen (ATAS Smart Tape bzw. alle Trades der Börse)
const TAPE_TYPES = ['speedtape', 'speedmark', 'effort'];
// brauchen mit ATAS das Smart Tape (Big Trades: Kreise direkt aus den ATAS-Orders)
const ATAS_TAPE_TYPES = [...TAPE_TYPES, 'bigtrades'];
const LINK_FAM = [['NQ', 'MNQ', 'NDX', 'QQQ'], ['ES', 'MES', 'SPX', 'SPY'], ['YM', 'MYM', 'DJX', 'DIA'], ['RTY', 'M2K', 'RUT', 'IWM'], ['BTC', 'IBIT'], ['ETH', 'ETHA']];

const TPO_BLOCKS = ['5m', '15m', '30m', '1h'];
const CROSS_STYLE = { solid: LineStyle.Solid, dotted: LineStyle.Dotted, dashed: LineStyle.Dashed, large: LineStyle.LargeDashed };
const INITIAL_BARS = { '1m': 1500, '3m': 1500, '5m': 1500, '15m': 1500, '30m': 1500, '1h': 1500, '2h': 1200, '4h': 1200, '6h': 1000, '12h': 1000, '1D': 1000, '1W': 400, '1M': 150 };


/** Kurzer Fingerabdruck der Werte (und Farben) vor dem Ende eines Pane-Plots: geändert → alles neu setzen. */
function paneSig(v, upto) {
  const vals = v.values, cols = v.colors;
  let c = 0, sum = 0, h = 0;
  for (let i = 0; i < upto && i < vals.length; i++) {
    const x = vals[i];
    if (Number.isFinite(x)) { c++; sum += x; }
    if (cols) { const t = cols[i]; if (t) h = (h * 31 + t.length * 7 + t.charCodeAt(t.length - 2)) | 0; }
  }
  return c + ':' + Math.round(sum * 1000) + ':' + h;
}

/** Gemeinsames Protokoll geänderter Indikator-Einstellungen (alle Fenster, Zellen und Symbole übernehmen sie). */
const IND_PATCH = 'tqi-charts:ind-patch';
/** Gemeinsame Indikator-Listen je Vorlage: dieselbe Vorlage zeigt überall dieselben Indikatoren (Symbol, Zelle, Fenster). */
const TPL_SHARED = 'tqi-charts:tpl-shared';
/**
 * 1.9.17: Footprint der Vorlage „Ausführung“ von „ganze Zelle in der Farbe des Vorzeichens“ auf „Delta als Balken“ –
 * nur wer die bisherige Vorgabe noch hat (eine eigene Wahl bleibt). Die Zahlen waren dort weiß (für die vollfarbigen
 * Zellen) und wären neben dem Balken auf Weiß nicht zu sehen: eigene weiße Schrift aus, Imbalances in der Schriftfarbe.
 * true = geändert.
 */
function exBars(ind) {
  if (!ind || ind.type !== 'footprint' || !ind.s || ind.s.fill !== 'deltaSolid' || ind.s.mode !== 'bidask') return false;
  const white = (c) => String(c || '').toLowerCase() === '#ffffff';
  ind.s.fill = 'deltaBar';
  if (ind.s.txtOwn && white(ind.s.txtCol)) ind.s.txtOwn = false;
  for (const k of ['imbBuyCol', 'imbSellCol']) if (white(ind.s[k])) ind.s[k] = '#131722';
  return true;
}
/** Schalter „Eigene Indikatoren je Symbol“ für alle Fenster und Zellen: { v: an/aus, t: Zeit }. */
const SYM_MODE = 'tqi-charts:sym-mode';

export class App {
  constructor(root) {
    this.root = root;
    let saved = U.storage.get(APP.key, null);
    this._fresh = !saved;
    // weitere Zelle im Mehrfach-Layout: beim ersten Mal vom Haupt-Chart übernehmen, andere Zeiteinheit
    if (!saved && APP.slot > 1) {
      const main = U.storage.get('tqi-charts:v1', null);
      if (main) saved = { ...main, tf: ['1h', '4h', '1D'][APP.slot - 2] || main.tf, rightOpen: APP.embed ? false : main.rightOpen, chartType: main.chartType === 'tpo' ? 'candles' : main.chartType, levelAlerts: main.levelAlerts };
    }
    this.state = U.mergeDefaults(DEFAULT_STATE, saved || {});
    if (saved && Array.isArray(saved.indicators)) this.state.indicators = saved.indicators.filter(x => TYPES[x.type]).map(x => ({ ...x, s: U.mergeDefaults(TYPES[x.type].defaults, x.s) }));
    if (!Array.isArray(this.state.indicators)) this.state.indicators = this.templateIndicators(this.state.template || 'bild');
    if (!MARKETS[this.state.market]) this.state.market = DEFAULT_STATE.market;
    this.migrate(saved);
    // neue Zelle mit Vorgaben aus der Adresse (Orderflow-Layout): Vorlage, Zeiteinheit, Symbol
    const ini = APP.init;
    if (this._fresh && ini && (ini.tpl || ini.tf || ini.market)) {
      if (ini.market && MARKETS[ini.market]) { this.state.market = ini.market; if (ini.base) this.state.base = ini.base; }
      if (ini.tf) this.state.tf = ini.tf;
      if (ini.tpl && TEMPLATES[ini.tpl]) {
        const T = TEMPLATES[ini.tpl];
        this.state.template = ini.tpl;
        this.state.indicators = this.templateIndicators(ini.tpl);
        if (T.theme) this.state.theme = T.theme;
        // Zelle im Coin-Orderflow: Design wie der große Chart statt des Designs der Vorlage
        if (ini.theme === 'light' || ini.theme === 'dark') this.state.theme = ini.theme;
        if (T.look?.candles) this.state.candles = T.look.candles;
        // look.reset (Ansicht „Ausführung“): festes Aussehen der Vorlage – eigene Chart-Farben des normalen Charts gelten hier nicht
        if (T.look) this.state.chartCol = { ...(T.look.reset ? U.deepClone(DEFAULT_STATE.chartCol) : (this.state.chartCol || {})), gridV: !!T.look.grid, gridH: !!T.look.grid, ...(T.look.tape ? { tapeUp: T.look.tape.up, tapeDn: T.look.tape.dn } : {}) };
        if (T.chart === 'line') this.state.chartType = 'line';
        // TPO-Fenster eines Workspace (ab 1.9.18): gleich als TPO-Chart starten (wie beim Wählen der Vorlage)
        else if (T.chart === 'tpo') { if (this.state.chartType !== 'tpo') { this.state.lastType = this.state.chartType; this.state.lastTf = this.state.tf; } this.state.chartType = 'tpo'; this.state.tf = this.state.tpo.block; }
        else if (T.look?.reset && !['candles', 'hollow', 'bars', 'ha'].includes(this.state.chartType)) this.state.chartType = 'candles';
        this.state.lineCol = T.look?.line || '';
      }
      if (APP.embed || APP.slot > 1) this.state.rightOpen = false;
    }
    // Ansicht „Ausführung“ (ab 1.9.15): die Heatmap-Zelle zeigt daneben immer das Tape (sie hat keine Symbol-Leiste zum Umschalten),
    // die Zelle mit den Delta-Kerzen beginnt ohne Seitenleiste
    if (APP.ex === 'heat') { this.state.rightOpen = true; this.state.rightPanel = 'tape'; }
    else if (APP.ex && this._fresh) this.state.rightOpen = false;
    // Zelle der „4 Charts“ (ab 1.9.14): Design (hell/dunkel, Kerzen, Farben) wie der normale Chart – überall derselbe Chart.
    // _lookSig = Kennung des zuletzt abgeglichenen Designs (null = diese Zelle gleicht nichts ab; die Ansicht „Ausführung“
    // hat ihr eigenes, weißes Aussehen)
    this._lookSig = APP.embed && ini?.pin && !APP.ex ? this._takeMainLook() : null;
    // Handy: Legende anfangs eingeklappt (übersichtlich wie die TradingView-App)
    if (!saved && matchMedia('(max-width: 760px)').matches) this.state.legendOpen = false;
    // Indikatoren überall gleich (ab 1.9.6): die Liste der Vorlage gilt für jedes Symbol, jede Zelle und jedes Fenster
    this._instId = U.uid();
    this._initShared();
    this.hub = new DataHub();
    this.bars = [];
    this.view = [];             // angezeigte Kerzen (z. B. Heikin Ashi)
    this.data = new Map();      // uid → Ergebnis der Rechnung
    this.panes = new Map();     // uid → { series: {key: api}, ind }
    this.ext = { oi: null, funding: null, drv: null, fundx: null };
    this.liqList = [];
    this.tape = [];
    this.fine = new Map();      // HVB 1m-Daten je Eimer
    this.fineQueue = [];
    this.loadSeq = 0;
    this.priceDec = 2;
    this.crossIdx = null;
    this._save = this._debounce(() => this.saveState(), 300);
    // neue Zelle mit fester Vorlage (Layout „4 Zeiteinheiten“): Stand gleich festhalten, damit sich das Layout sofort speichern lässt
    if (this._fresh && APP.init?.pin) this._save();
    this._recompute = U.frameThrottle(() => this.recompute(), matchMedia('(max-width: 760px)').matches ? 500 : 250);
    this._live = U.frameThrottle(() => this.liveUpdate(), 60);
    // Countdown bis Kerzenschluss am Preislabel
    setInterval(() => { if (document.visibilityState === 'visible') this.overlay?.requestUpdate?.(); }, 1000);
    this.opt = new OptionsData();
    this.opt.on('change', () => this._recompute());
    this.gexm = new GexMapData();
    this.gexm.on('change', () => this._recompute());
    // ATAS (nur lokal): Orderbuch-Heatmap, DOM, Smart Tape, News, Konto
    this.atas = new AtasBridge();
    this.atas.on('heat', () => this.overlay?.requestUpdate?.());
    this.atas.on('dom', () => { if (this._atasUse('liqheat')) this.overlay?.requestUpdate?.(); });
    this.atas.on('acct', () => { if (this._atasUse('mytrades')) this._recompute(); });
    this.atas.on('tape', () => { if (this._atasUse('liqheat', (s) => s.bubbles) || ATAS_TAPE_TYPES.some(t => this._atasUse(t))) this._recompute(); });
    this.atas.on('news', () => { if (this._atasUse('events', (s) => s.atas !== false)) this._recompute(); });
    this.atas.on('fp', () => { if (this._atasUse('footprint') || this._atasUse('effort')) this._recompute(); });
    if (this.atas.local) setInterval(() => this._atasNeeds(), 1500);
    // TQI Hub: ATAS geht an oder zu → neu laden (dann stimmen NQ-Daten, Heatmap und Konto)
    watchAtas((on) => {
      this.ui?.toast?.(on ? 'ATAS ist verbunden – lade NQ-Daten …' : 'ATAS ist zu – die Seite läuft weiter (TQI Hub), NQ pausiert', 'info', 4000);
      setTimeout(() => location.reload(), 2500);
    });
    // Options-Terminal → Chart: ein dort angeklickter Strike / Level wird hier als Linie markiert (gleicher PC, BroadcastChannel)
    this._link = null;
    try { this._bc = new BroadcastChannel('tqi-link'); this._bc.onmessage = (e) => this._onLink(e.data); } catch { /* alter Browser */ }
    // Trades für Big Trades und Footprint (ab 1.9.15 mit Speicher im Browser und Laden des sichtbaren Bereichs)
    this.bt = new BigTrades({
      source: (marketId, base) => {
        const m = MARKETS[marketId];
        if (!m || !m.ad.tradeHistory) return null;
        return { iter: (o) => m.ad.tradeHistory(m.inst(base), o), seek: !!m.ad.tradeSeek, back: m.ad.tradeBack, host: m.ad.hosts ? m.ad.hosts[0] : marketId.split('-')[0], local: !!m.local };
      },
      db: new FpStore(),
      locks: typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null,
    });
    this.bt.on('change', () => this._recompute());
    setInterval(() => this.bt.save(), 30000);
    window.addEventListener('pagehide', () => this.bt.save());
    this.alerts = new Alerts(this);
    this.objAlerts = new ObjAlerts(this);   // Alarme an Linien (Trendlinie, VWAP-Band …)
    this.lvAlerts = new LevelAlerts(this);
    // Alarm-Linien aller Symbole überwachen (ein Fenster je Browser übernimmt das)
    this.alertWatch = new AlertWatch(this);
    // Orderbuch-Heatmap für Coins: schreibt das Buch der Börse mit, solange der Indikator im Chart ist
    this.coinHeat = new CoinHeat();
    this.coinHeat.on('change', () => {
      if (document.visibilityState === 'visible') this.overlay?.requestUpdate?.();
      // erste Spalte da: Legende („mitgeschrieben seit …“) auffrischen
      if (this.coinHeat.raw.length === 1) this._recompute();
    });
    // Alarme ohne PC: Alarm-Liste an den Wächter auf dem VPS schicken, seine Meldungen übernehmen
    this.remoteWatch = new RemoteWatch(this);
    // Scanner: Level der Watchlist-Coins (wie im Chart gerechnet) und Mover über alle Binance-Perps
    this.scan = new Scanner(this);
    this.scan.on('change', () => this.ui?.onScanChange?.());
    // Indikator-Einstellungen gelten überall: Änderungen aus anderen Fenstern / Zellen übernehmen
    this._applyIndPatches(false);
    window.addEventListener('storage', (e) => {
      if (e.key === IND_PATCH) this._applyIndPatches(true);
      else if (e.key === TPL_SHARED) this._pullShared(true);
      else if (e.key === SYM_MODE) this._onSymMode();
      else if (e.key === 'tqi-charts:v1' && this._lookSig != null) { clearTimeout(this._lookT); this._lookT = setTimeout(() => this._onMainLook(), 250); }
    });
    // Ansicht „Ausführung“: ein Alarm dieses Coins wurde woanders gesetzt, gelöscht oder ausgelöst → Linien auffrischen
    if (APP.ex) window.addEventListener('storage', (e) => { if (e.key && e.key.startsWith('tqi-charts:draw:')) { this._xAlerts = null; this._recompute(); } });
    this.tpoSel = null;
    // Daten anderer Börsen (Indikator-Einstellung „Daten von“): alle 30 s abgleichen
    setInterval(() => this.refreshFeeds(), 30000);
  }

  /** Alte gespeicherte Stände anpassen (neue Farben, Session, Vorlagen). */
  migrate(saved) {
    const st = this.state;
    if (!saved) { st.colorsV = 2; st.tplV = 2; st.btV = 3; st.exV = 1; st.paintV = 1; st.hvbV = 1; st.vwapV = 1; st.levelsV = 1; st.tvwapV = 2; st.rvwapV = 1; st.bandsV = 1; st.shareV = 1; st.favLowCorr = LOW_CORR_STEPS.at(-1)[0]; st.favLowCorrAtas = 1; return; }
    // 1.9.6: Indikatoren überall gleich – „Eigene Indikatoren je Symbol“ einmal aus (die Sätze je Symbol bleiben gespeichert)
    if ((saved.shareV || 0) < 1) { st.symMem = false; st.shareV = 1; }
    if ((saved.tplV || 0) < 2) {
      // Standard-Vorlage = Einstellung vom PC (26.11.). War sie aus Versehen in „Nur Key Levels“ (2. Vorlage) gebaut,
      // wird sie von dort 1:1 in die Standard-Vorlage verschoben und „Nur Key Levels“ wieder auf Werkseinstellung gesetzt.
      st.tplState ||= {};
      const KL = new Set(['tpo', 'keylevels', 'sfp']);
      const custom = (l) => Array.isArray(l) && l.some(x => !KL.has(x.type)) && l.length >= 5;
      const klList = st.template === 'keylevels' ? st.indicators : st.tplState.keylevels;
      let list;
      if (custom(klList)) {
        list = klList.filter(x => TYPES[x.type]).map(x => ({ ...U.deepClone(x), uid: x.uid || U.uid(), s: U.mergeDefaults(TYPES[x.type].defaults, x.s) }));
        delete st.tplState.keylevels;
        if (st.template === 'keylevels') st.template = 'bild';
      } else {
        const old = st.template === 'bild' ? st.indicators : (st.tplState.bild || []);
        list = TEMPLATES.bild.list.map(x => {
          const prev = (old || []).find(o => o.type === x.type);
          const s0 = prev ? U.mergeDefaults(TYPES[x.type].defaults, prev.s) : U.mergeDefaults(TYPES[x.type].defaults, st.myDefaults?.[x.type] || {});
          return { uid: prev?.uid || U.uid(), type: x.type, visible: x.visible !== false, s: Object.assign(s0, x.s || {}), ...(prev?.vis ? { vis: prev.vis } : {}) };
        });
      }
      if (st.template === 'bild') { st.indicators = list; delete st.tplState.bild; }
      else st.tplState.bild = list;
      st.tplV = 2;
    }
    if ((saved.btV || 0) < 2) {
      // Big Trades wie ATAS: Auto-Filter „stark“, jede Order einzeln, graue Kreise ohne Zahl (alte Einstellung: viel zu viele Blasen)
      const D = TYPES.bigtrades.defaults;
      const fix = (ind) => { if (ind?.type === 'bigtrades') ind.s = { ...U.deepClone(D), hours: ind.s?.hours ?? D.hours }; };
      for (const l of [st.indicators || [], ...Object.values(st.tplState || {}), ...(st.userTpls || []).map(t => t.list || [])]) for (const ind of l) fix(ind);
      if (st.myDefaults?.bigtrades) delete st.myDefaults.bigtrades;
      st.btV = 2;
    }
    const allInds = () => [st.indicators || [], ...Object.values(st.tplState || {}), ...(st.userTpls || []).map(t => t.list || [])].flat().filter(Boolean);
    if ((saved.btV || 0) < 3) {
      // Big Trades: innen (Füllung) und außen (Rand) je eigene Farbe mit Deckkraft (Farbwähler wie TradingView)
      for (const ind of allInds()) {
        if (ind.type !== 'bigtrades' || !ind.s || ind.s.opacity == null) continue;
        const b = U.splitColor(ind.s.buy || '#787b86'), v = U.splitColor(ind.s.sell || '#787b86');
        Object.assign(ind.s, { buy: U.joinColor(b.hex, ind.s.opacity * b.a), sell: U.joinColor(v.hex, ind.s.opacity * v.a), bBuy: U.joinColor(b.hex, 0.95), bSell: U.joinColor(v.hex, 0.95), bw: ind.s.border === false ? 0 : 1 });
        delete ind.s.opacity; delete ind.s.border;
      }
      st.btV = 3;
    }
    if ((saved.exV || 0) < 1) {
      // 1.9.17: Delta-Kerzen der Ansicht „Ausführung“ zeigen das Delta der Preisstufe als Balken
      if (st.template === 'ex') for (const ind of st.indicators || []) exBars(ind);
      for (const ind of st.tplState?.ex || []) exBars(ind);
      st.exV = 1;
    }
    if ((saved.levelsV || 0) < 1) {
      // 1.9.1: Composites mit Vormonat; VWAP-Level nur noch große Zeiträume (Monat, Quartal, Jahr – keine Woche) – auch in den Sätzen je Symbol
      const big = { w: false, pw: false, m: true, pm: true, q: true, pq: true, y: true, py: true };
      for (const ind of [...allInds(), ...Object.values(st.perSym || {}).flatMap(v => v?.ind || [])].filter(Boolean)) {
        if (!ind.s) continue;
        if (ind.type === 'va') ind.s.pm = true;
        if (ind.type === 'htfvwap') Object.assign(ind.s, big);
      }
      if (st.myDefaults?.va) st.myDefaults.va.pm = true;
      if (st.myDefaults?.htfvwap) Object.assign(st.myDefaults.htfvwap, big);
      st.levelsV = 1;
    }
    if ((saved.tvwapV || 0) < 1) {
      // 1.9.3: Zeitbasierte VWAPs W/M/Q/Y (Box der Vorperiode wie WEB3 Vince) überall dort dazu, wo schon VWAPs im Chart sind
      const lists = [st.indicators, ...Object.values(st.tplState || {}), ...Object.values(st.perSym || {}).map(v => v?.ind), ...(st.userTpls || []).map(t => t?.list)].filter(Array.isArray);
      for (const l of lists) {
        if (l.some(x => x?.type === 'tvwap')) continue;
        let at = -1;
        l.forEach((x, i) => { if (x && (x.type === 'vwap' || x.type === 'rvwap')) at = i; });
        if (at < 0) continue;
        l.splice(at + 1, 0, { uid: U.uid(), type: 'tvwap', visible: true, s: U.deepClone(TYPES.tvwap.defaults) });
      }
      st.tvwapV = 1;
    }
    if ((saved.bandsV || 0) < 1) {
      // 1.9.5: Rolling VWAP mit Bändern 1/2/3 einzeln (sd1–sd3) statt eines Multiplikators (dev/devM aus 1.9.3)
      const rawCur = new Map((saved.indicators || []).filter(x => x?.type === 'rvwap').map(x => [x.uid, x.s || {}]));
      const conv = (s0, s1) => { if (s0?.dev) { const m = Math.min(3, Math.max(1, Math.round(+s0.devM || 1))); s1['sd' + m] = true; } };
      for (const x of st.indicators) if (x.type === 'rvwap' && rawCur.has(x.uid)) conv(rawCur.get(x.uid), x.s);
      const raw = [...Object.values(st.tplState || {}), ...Object.values(st.perSym || {}).map(v => v?.ind), ...(st.userTpls || []).map(t => t?.list)].filter(Array.isArray);
      for (const l of raw) for (const x of l) if (x?.type === 'rvwap' && x.s) { conv(x.s, x.s); delete x.s.dev; delete x.s.devM; }
      st.bandsV = 1;
    }
    if ((saved.tvwapV || 0) < 2) {
      // 1.9.4: Zeitbasierte VWAPs in einer Farbe wie bei WEB3 Vince (statt vier Farben, keine Liste aller Quartale);
      // dazu der Indikator „Previous VWAPs pW / pM / pQ / pY“ (zum Einschalten), VWAP-Level ohne die Liste aller Quartale
      const lists = [st.indicators, ...Object.values(st.tplState || {}), ...Object.values(st.perSym || {}).map(v => v?.ind), ...(st.userTpls || []).map(t => t?.list)].filter(Array.isArray);
      for (const l of lists) {
        const i = l.findIndex(x => x?.type === 'tvwap');
        if (i >= 0) {
          l[i].s = U.deepClone(TYPES.tvwap.defaults);
          if (!l.some(x => x?.type === 'pvwap')) l.splice(i + 1, 0, { uid: U.uid(), type: 'pvwap', visible: false, s: U.deepClone(TYPES.pvwap.defaults) });
        }
        for (const x of l) if (x?.type === 'htfvwap' && x.s) x.s.qs = false;
      }
      if (st.myDefaults?.htfvwap) st.myDefaults.htfvwap.qs = false;
      delete st.myDefaults?.tvwap;
      st.tvwapV = 2;
    }
    if ((saved.hvbV || 0) < 1) {
      // High Volume Bars wie „High Volume Bars w3v“ in TradingView: Kerzen blau/rosa, POC türkis gepunktet, VA grau, Chart-Zeiteinheit
      for (const ind of allInds()) {
        if (ind.type !== 'hvb' || !ind.s) continue;
        const o = ind.s, D = TYPES.hvb.defaults;
        const va = U.splitColor(o.vaColor || '#787b86');
        Object.assign(o, { tfMin: 'chart', bull: D.bull, bear: D.bear, pocColor: D.pocColor, pocStyle: 'dotted', pocWidth: 1, vaColor: U.joinColor(va.hex, o.vaOpacity ?? 0.2), deltaShow: o.delta ? 'label' : 'off', removeOn: true, touchLeft: true });
        delete o.vaOpacity; delete o.delta; delete o.markColor;
      }
      st.hvbV = 1;
    }
    if ((saved.paintV || 0) < 1) {
      // Volumen-Kerzen werden jetzt eingefärbt wie in TradingView (statt Kasten): Schwarz wäre von fallenden Kerzen nicht zu unterscheiden → POC-Pink
      for (const ind of allInds()) {
        if (ind.type !== 'volcandles' || !ind.s) continue;
        if (!ind.s.extremeColor || /^#131722/i.test(ind.s.extremeColor)) ind.s.extremeColor = '#e91e63';
        delete ind.s.opacity;
      }
      st.paintV = 1;
    }
    if ((saved.colorsV || 0) < 2) {
      // zweifarbig (Schwarz/Grau, POC pink): Farben der Indikatoren auf die neuen Standardwerte setzen
      for (const ind of [st.indicators || [], ...Object.values(st.tplState || {})].flat()) {
        const T = TYPES[ind?.type];
        if (!T) continue;
        for (const f of T.schema || []) {
          for (const k of [f.t === 'color' ? f.k : null, typeof f.color === 'string' ? f.color : null]) if (k && k in T.defaults) ind.s[k] = T.defaults[k];
        }
        if (ind.type === 'keylevels') ind.s.lines = 'full';
        if (ind.type === 'rvwap' && !ind.s.feed) ind.s.feed = 'bitstamp-spot';
      }
      st.tpo = { ...st.tpo, colors: 'mono' };
      st.colorsV = 2;
    }
    if ((saved.rvwapV || 0) < 1) {
      // 1.9.3: Rolling VWAP wie WEB3 Vince – der bisherige Standard „Bitstamp“ wird zur Aggregation Binance + Coinbase + Bybit (BTC, ETH, SOL)
      for (const ind of [...allInds(), ...Object.values(st.perSym || {}).flatMap(v => v?.ind || [])].filter(Boolean)) {
        if (ind.type === 'rvwap' && ind.s && ind.s.feed === 'bitstamp-spot') ind.s.feed = 'agg';
      }
      if (st.myDefaults?.rvwap?.feed === 'bitstamp-spot') st.myDefaults.rvwap.feed = 'agg';
      st.rvwapV = 1;
    }
    const favV = saved.favLowCorr || 0, favTo = LOW_CORR_STEPS.at(-1)[0];
    if (favV < favTo) {
      // Coins mit wenig BTC-Korrelation je Stufe einmal ans Ende der Watchlist, ohne Doppelte; nicht im ATAS-Modus.
      // Nur neue Stufen: was der Nutzer danach gelöscht hat, kommt nicht wieder.
      let wl = Array.isArray(st.watchlist) ? st.watchlist : [];
      if (!MARKETS[st.market]?.local) for (const [v, list] of LOW_CORR_STEPS) if (v > favV) wl = [...wl, ...list.filter(b => !wl.includes(b))];
      st.watchlist = wl; st.favLowCorr = favTo;
    }
    // Lokales Terminal (ATAS, NQ): die Coins mit wenig BTC-Korrelation einmal nachtragen – sie öffnen auf Binance Perp
    if (!saved.favLowCorrAtas) {
      if (MARKETS[st.market]?.local || ATAS_INFO) {
        const wl = Array.isArray(st.watchlist) ? st.watchlist : [];
        st.watchlist = [...wl, ...LOW_CORR_STEPS.flatMap(([, l]) => l).filter((b, i, all) => all.indexOf(b) === i && !wl.includes(b))];
      }
      st.favLowCorrAtas = 1;
    }
  }

  // ---------------------------------------------------------------- Start
  async init() {
    this.ui = new UI(this);
    this.trader = new Trader(this);
    this.replay = new Replay(this);
    this.journal = new Journal(this);
    this.atasUi = new AtasPanels(this);
    this.sync = new Sync(this);
    this.ui.build();
    this.createChart();
    this.drawings = new Drawings(this);
    this.applyTheme();
    this.hub.on('trade', (tr) => this.onTrade(tr));
    this.hub.on('liq', (lq) => this.onLiq(lq));
    this.hub.on('status', (st) => {
      this.ui.setStatus(st);
      // Stream abgerissen: das Live-Stück der Trades endet hier, die Lücke wird nach dem Wiederverbinden nachgeladen
      if (st !== 'live') this.bt.liveBreak();
    });
    this.hub.on('resync', (store) => { if (store === this.chartStore) this.fullRender(); else this._recompute(); });
    this._takeUrlCoin();
    // Symbol-Liste von Binance Perp (welche Coins gibt es dort?): nebenher laden; kommt sie neu oder ändert sie sich,
    // Watchlist und Sternliste neu zeichnen (ein Coin, den es dort nicht gibt, läuft dann über Bybit Perp)
    onPerpList(() => { this.ui.refreshStars(); this.ui.loadWatchlist(); });
    loadBinancePerps();
    // die Vorlage aus der Adresse, sobald die ersten Kerzen stehen (ab da ginge es auch von Hand über das Menü)
    this._onFirstBars = () => this._takeUrlTemplate();
    this.ui.renderAll();
    await this.loadSymbol();
    this.applyPendingLayout();
    this._mainMarketOnce();
    this.sync.start();
    if (this.trader.open) this.trader.start();
    // Vorlage per Link (#tpl=TQI1....) übernehmen – beim Öffnen und wenn der Link in der offenen Seite eingefügt wird
    const tplFromHash = () => {
      if (!/[#&]tpl=TQI1\./.test(location.hash)) return;
      const code = location.hash;
      history.replaceState(null, '', location.pathname + location.search);
      try { this.ui.openImport(this.parseTemplate(code)); } catch (e) { this.ui.toast(e.message, 'error'); }
    };
    tplFromHash();
    window.addEventListener('hashchange', tplFromHash);
    // Gerät verbinden per Link vom QR-Code (#w=TQIJ1.…) – nur im Hauptfenster
    if (!APP.embed) { this.ui.checkJoinLink(); window.addEventListener('hashchange', () => this.ui.checkJoinLink()); }
    setInterval(() => this.refreshExt(false), 60000);
    setInterval(() => { this.ui.tickClock(); this.ui.checkPaneLayout(); }, 1000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.onWake(); });
  }

  /**
   * Einmalig (1.9.20): alles läuft über Binance Perp. Steht dieser Chart noch auf Bybit Perp (dorthin führten bis 1.9.19
   * die Sternliste, die Alarm-Leiste und der Scanner), wechselt er auf Binance Perp, wenn es den Coin dort gibt – ebenso
   * seine Tabs. Meist ist das beim Start der Seite schon im Speicher geschehen (mainmarket.js); hier der Fall, dass die
   * Symbol-Liste von Binance beim Start noch fehlte. Danach bleibt, was der Nutzer selbst wählt.
   */
  async _mainMarketOnce() {
    const st = this.state;
    if (st.mainMkV >= 1 || !MARKETS[MAIN_MARKET] || !MARKETS[FALLBACK_MARKET] || this.market?.local) return;
    if (!listReady() && !(await loadBinancePerps())) return;   // Binance nicht erreichbar: beim nächsten Start noch einmal
    if (st.mainMkV >= 1) return;
    const was = st.market, base = st.base;
    // nur der Merker ist neu (nichts stand auf Bybit Perp): kein eigenes Speichern – er wird mit dem nächsten Speichern
    // festgehalten. Eine frische Zelle soll nichts ablegen, bevor sich bei ihr etwas ändert.
    if (moveState(st) !== 2) return;
    if (st.market !== was && base === st.base) {
      // noch einmal über den normalen Weg (lädt den Chart neu, sagt es bei „Symbol koppeln“ den anderen Zellen)
      st.market = was;
      if (this.replay?.on) { st.mainMkV = 0; return; }
      this.setSymbol(base, MAIN_MARKET);
    } else { this._save(); this.ui.renderTabs?.(); }
  }

  /**
   * Zurück aus den „4 Charts“ (./?b=…&m=…&tpl=…, ab 1.9.14): der normale Chart übernimmt den Coin, der dort offen war –
   * noch vor dem ersten Laden, damit nicht erst der alte Coin erscheint. Überall derselbe Chart, wie bei TradingView.
   */
  _takeUrlCoin() {
    const ini = APP.init;
    if (APP.embed || APP.slot !== 1 || this._fresh || !ini || !ini.base) return;
    const b = String(ini.base), mk = ini.market && MARKETS[ini.market] ? ini.market : this.state.market;
    if (!/^[A-Za-z0-9@._:/-]{1,24}$/.test(b) || (b === this.state.base && mk === this.state.market)) return;
    this._swapSymbolSet(b, mk);
    Object.assign(this.state, { base: b, market: mk });
    this.saveState();   // gleich festhalten (nicht erst nach der üblichen Wartezeit): der Wechsel soll auch bei schnellem Weiterklicken gelten
  }
  /** … und danach die Vorlage, die in einem der vier Charts gewählt wurde. Die Angaben verschwinden aus der Adresse. */
  _takeUrlTemplate() {
    const ini = APP.init;
    if (APP.embed || APP.slot !== 1 || !ini || !(ini.tpl || ini.base || ini.market)) return;
    const k = ini.tpl, st = this.state;
    // wie ein Klick im Menü „Vorlagen“ – auch wenn der Chart die Vorlage schon hat (dann stellt z. B. „Standard (hell)“ nur das helle Design ein)
    if (k && !this._fresh && (TEMPLATES[k] || (st.userTpls || []).some(t => t.id === k))) {
      this.applyTemplate(k, { user: true });
      this.saveState();
      this.ui.toast('Vorlage: ' + this.templateName(k), 'info', 2000);
    }
    try { history.replaceState(null, '', location.pathname + location.hash); } catch { /* egal */ }
  }

  /**
   * Stand dieses Charts für ein gespeichertes Layout (ab 1.9.15 wie bei TradingView): Coin, Börse, Zeiteinheit, Chart-Art
   * und Vorlage, dazu das Design (hell / dunkel, Kerzen, Farben), der Zoom (Kerzenabstand) und die Seitenleiste.
   * Die Indikatoren gehören zur Vorlage (überall gleich) und stehen deshalb nicht im Layout.
   */
  layoutCell() {
    const st = this.state;
    const c = { base: st.base, market: st.market, tf: st.tf, chartType: st.chartType, template: st.template, trev: cleanTrev(st.trev) };
    // „4 Charts“ übernehmen ihr Design vom normalen Chart: dort nichts festhalten
    if (this._lookSig == null) Object.assign(c, U.deepClone({ theme: st.theme, candles: st.candles, chartCol: st.chartCol || {}, lineCol: st.lineCol || '' }));
    if (!APP.embed) { c.rightOpen = !!st.rightOpen; c.rightPanel = st.rightPanel; }
    const sp = this.chart && !this.isTpo ? this.chart.timeScale().options().barSpacing : 0;
    if (sp > 0) c.sp = Math.round(sp * 100) / 100;
    return c;
  }
  /**
   * Gespeichertes Layout wurde geladen: diese Zelle stellt Vorlage, Coin, Zeiteinheit und Chart-Art darauf um – ab
   * 1.9.15 auch Design, Seitenleiste und Zoom, soweit das Layout sie enthält (ältere Layouts lassen sie, wie sie sind).
   */
  applyPendingLayout() {
    const c = takePending(APP.slot);
    if (!c) return false;
    const st = this.state;
    try {
      if (c.template && c.template !== st.template && (TEMPLATES[c.template] || (st.userTpls || []).some(t => t.id === c.template))) this.applyTemplate(c.template);
      // Design nach der Vorlage (sie bringt sonst ihr eigenes mit); nicht in den „4 Charts“ (Design des normalen Charts)
      if (this._lookSig == null && (c.theme === 'light' || c.theme === 'dark')) {
        const look = { theme: c.theme, candles: typeof c.candles === 'string' ? c.candles : st.candles, chartCol: c.chartCol && typeof c.chartCol === 'object' ? { ...U.deepClone(DEFAULT_STATE.chartCol), ...U.deepClone(c.chartCol) } : st.chartCol };
        const lineCol = 'lineCol' in c ? (c.lineCol || '') : (st.lineCol || '');
        if (this._lookSigOf(this._lookOf(look)) !== this._lookSigOf(this._lookOf(st)) || lineCol !== (st.lineCol || '')) {
          Object.assign(st, look, { lineCol });
          this._save(); this.applyTheme(); this.ui.renderAll();
        }
      }
      if (c.chartType && c.chartType !== st.chartType && c.chartType !== 'tpo') this.setChartType(c.chartType);
      // Seitenleiste (nur im einzelnen Chart und in eigenen Fenstern – die Zellen eines Layouts haben ihre feste Aufteilung)
      if (!APP.embed && typeof c.rightOpen === 'boolean' && (c.rightOpen !== !!st.rightOpen || (c.rightOpen && c.rightPanel && c.rightPanel !== st.rightPanel))) {
        st.rightOpen = c.rightOpen; if (c.rightPanel) st.rightPanel = c.rightPanel;
        this._save(); this.ui.renderAll();
        if (st.rightPanel === 'trader' && st.rightOpen) this.trader?.start();
      }
      const seq = this.loadSeq;
      const mk = c.market && MARKETS[c.market] ? c.market : st.market;
      if (c.base && (c.base !== st.base || mk !== st.market)) this.setSymbol(c.base, mk);
      if (c.chartType === 'tpo' && !this.isTpo) this.setChartType('tpo');
      // Trend-Reversal-Kerzen (ab 1.9.21) gehören zum Layout; ein Layout ohne sie stellt zurück auf seine Zeiteinheit
      else if (c.trev && c.trev.on === true) this.setTrev(c.trev);
      else if (c.tf && (c.tf !== this.state.tf || this.state.trev?.on) && U.TIMEFRAMES.some(x => x.id === c.tf)) this.setTf(c.tf);
      // Zoom: nach dem Laden der Kerzen (applySpacing), sonst gleich
      if (c.sp > 0 && c.chartType !== 'tpo') {
        this._layoutSp = Math.max(0.5, Math.min(400, +c.sp));
        if (seq === this.loadSeq && !this.isTpo) { this.chart.timeScale().applyOptions({ barSpacing: this._layoutSp }); this._layoutSp = 0; }
      }
    } catch (e) { console.error('Layout', e); }
    return true;
  }

  templateIndicators(key) {
    const t = TEMPLATES[key] || TEMPLATES.bild;
    const mine = this.state?.myDefaults || {};
    return t.list.map(x => ({ uid: U.uid(), type: x.type, visible: x.visible !== false, s: Object.assign(U.deepClone(TYPES[x.type].defaults), mine[x.type] ? U.mergeDefaults(TYPES[x.type].defaults, mine[x.type]) : {}, x.s || {}) }));
  }

  get market() { return MARKETS[this.state.market]; }
  get tf() { return this.state.tf; }
  /**
   * Trend-Reversal-Kerzen (ab 1.9.21): eingeschaltet und hier möglich (Börse mit eigenen Trades, kein TPO-Chart). Für alles
   * andere gilt der Chart dann als 1-Minuten-Chart (state.tf) – nur die Kerzen selbst kommen aus dem Trend-Reversal-Speicher.
   */
  get isTrev() { return !!this.state.trev?.on && !this.isTpo && !this.market.local; }
  /** Name des Kerzen-Speichers dieses Charts: die Zeiteinheit oder die Trend-Reversal-Größen. */
  get barTf() { return this.isTrev ? trevKey(this.state.trev) : this.state.tf; }
  /** Zeiteinheit in Worten für Leiste und Legende: „TR 120/80“ bzw. null (normale Zeiteinheit). */
  get trevName() { return this.isTrev ? trevLabel(cleanTrev(this.state.trev)) : null; }
  get theme() {
    const base = THEMES[this.state.theme] || THEMES.dark;
    const style = this.state.candles === 'auto' ? (base.dark ? 'tv' : 'sw') : this.state.candles;
    const cs = CANDLE_STYLES[style] || CANDLE_STYLES.tv;
    const candles = { ...(cs.up ? cs : (base.dark ? cs.dark : cs.light)) };
    // eigene Chart-Farben (Einstellungen → Chart, wie ATAS): 'auto' = aus dem Design
    const o = this.state.chartCol || {};
    const set = (v) => v && v !== 'auto';
    for (const k of ['up', 'down', 'borderUp', 'borderDown', 'wickUp', 'wickDown']) if (set(o[k])) candles[k] = U.cssColor(o[k]);
    const th = { ...base, candles };
    if (set(o.bg)) th.bg = U.splitColor(o.bg).hex;
    if (set(o.grid)) th.grid = U.cssColor(o.grid);
    if (set(o.text)) th.text = U.splitColor(o.text).hex;
    if (set(o.crosshair)) th.crosshair = U.cssColor(o.crosshair);
    if (set(o.border)) th.border = U.cssColor(o.border);
    return th;
  }
  get display() { return this.state.display; }
  get isTpo() { return this.state.chartType === 'tpo'; }
  get tpoBlockMs() { return U.tfMs(this.state.tpo.block); }
  get tz() { return this.state.tz === 'utc' ? 'UTC' : U.localTz(); }
  get offset() { return (this.state.sessionOffsetMin || 0) * U.MIN; }
  /** Sessions für TPO / Key Levels (00:00 UTC, CME oder eigene Zeiten). */
  get sess() {
    const c = this.state.session || {};
    const key = JSON.stringify([c.mode, c.start, c.end, c.tz, this.state.sessionOffsetMin]);
    if (this._sessKey !== key) { this._sessKey = key; this._sess = new U.Sessions({ mode: c.mode, start: c.start, end: c.end, tz: c.tz, offset: this.offset }); }
    return this._sess;
  }
  get vaStep() { return this.state.vaStep === 1 ? 1 : 2; }
  /** Für Indikator-Titel: welche Börsen-Daten verfügbar sind, dazu die Zeiteinheit (VWAP „Automatisch nach Zeiteinheit“). */
  titleCtx() { const b = this.state.base; return { marketId: this.state.market, tf: this.state.tf, feedOk: (m) => !this._feedFailed?.has(`${m}|${b}`) }; }
  fmt(p, dec) { return U.fmtPrice(p, dec ?? this.priceDec); }

  /** Nachricht vom Options-Terminal: {t:'lvl', sym, k (Strike), s0 (Spot dort), label, id}. Gleicher Strike nochmal = Markierung aus. */
  _onLink(m) {
    if (!m || m.t !== 'lvl') return;
    if (m.clear) { this._link = null; this._recompute(); return; }
    const base = this.state.base, last = this.bars[this.bars.length - 1]?.c, k = +m.k, s0 = +m.s0;
    if (!(last > 0) || !Number.isFinite(k)) return;
    const fam = (x) => LINK_FAM.find(f => f.includes(String(x || '').toUpperCase())) || [String(x || '').toUpperCase()];
    if (!fam(base).includes(String(m.sym || '').toUpperCase())) return; // anderer Basiswert: hier nichts zeichnen
    const same = String(m.sym || '').toUpperCase() === String(base).toUpperCase();
    let p = k;
    if (!same && s0 > 0) {
      const r = last / s0;
      // gleicher Basiswert/Index (z. B. NDX → NQ): Abstand übernehmen wie bei den Options-Leveln; ETF (QQQ → NQ): Verhältnis
      if (Math.abs(r - 1) < 0.08) p = k + (last - s0); else if (r > 2 || r < 0.5) p = k * r; else return;
    }
    if (this._link && this._link.k === k && this._link.sym === m.sym && Date.now() - this._link.t < LINK_TTL) this._link = null;
    else {
      const nm = m.label || 'Strike', sfx = same ? '' : ' ' + m.sym;
      this._link = { p, k, sym: m.sym, t: Date.now(), label: `${nm} ${this.fmt(k, Number.isInteger(k) ? 0 : undefined)}${sfx} · Terminal`, edge: same ? `${nm} (Terminal)` : `${nm} ${this.fmt(k, Number.isInteger(k) ? 0 : undefined)}${sfx} (Terminal) ≈` };
    }
    try { this._bc?.postMessage({ t: 'ack', id: m.id, base, on: !!this._link }); } catch { /* egal */ }
    this._recompute();
  }

  saveState() { this._syncDrawings(); this._pushLook(); U.storage.set(APP.key, this.state); this.sync?.dirty(); }
  /** Vorlage mit eigenen Einzeichnungen gewählt oder verlassen (ab 1.9.14): die Einzeichnungen dieser Vorlage laden. */
  _syncDrawings() { if (this.drawings?.sync()) this.ui?.renderAll?.(); }

  // ---------------------------------------------------------------- „4 Charts“: Design wie der normale Chart (ab 1.9.14)
  /** Design eines Stands: hell/dunkel, Kerzen-Stil und Chart-Farben. */
  _lookOf(st) { return { theme: st.theme || DEFAULT_STATE.theme, candles: st.candles || DEFAULT_STATE.candles, chartCol: { ...DEFAULT_STATE.chartCol, ...(st.chartCol || {}) } }; }
  _lookSigOf(l) { return JSON.stringify([l.theme, l.candles, Object.keys(l.chartCol).sort().map(k => [k, l.chartCol[k]])]); }
  _mainLook() { const main = U.storage.get('tqi-charts:v1', null); return main && typeof main === 'object' && !Array.isArray(main) ? this._lookOf(main) : null; }
  /** Zelle der „4 Charts“: Design des normalen Charts übernehmen. Gibt dessen Kennung zurück (null = es gibt keinen). */
  _takeMainLook() {
    const l = this._mainLook();
    if (!l) return null;
    Object.assign(this.state, l);
    return this._lookSigOf(l);
  }
  /** In einer der vier Zellen wurde das Design geändert: es gilt auch für den normalen Chart (und so für die anderen drei). */
  _pushLook() {
    if (this._lookSig == null) return;
    const l = this._lookOf(this.state), sig = this._lookSigOf(l);
    if (sig === this._lookSig) return;
    const main = U.storage.get('tqi-charts:v1', null);
    if (main && typeof main === 'object' && !Array.isArray(main)) U.storage.set('tqi-charts:v1', { ...main, ...l });
    this._lookSig = sig;
  }
  /** Der normale Chart oder eine andere der vier Zellen hat das Design geändert: übernehmen. */
  _onMainLook() {
    const l = this._mainLook();
    if (!l || this._lookSig == null) return;
    const sig = this._lookSigOf(l);
    if (sig === this._lookSig) return;
    Object.assign(this.state, l);
    this._lookSig = sig;
    this._save();
    if (this.chart && this.ui) { this.applyTheme(); this.ui.renderAll(); }
  }
  setState(patch, { reload = false, render = true } = {}) {
    Object.assign(this.state, patch);
    this._save();
    if (reload) this.loadSymbol();
    else if (render) { this.ui.renderAll(); this._recompute(); }
  }

  // ---------------------------------------------------------------- Chart
  createChart() {
    const el = this.ui.chartEl;
    const th = this.theme;
    this.chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: 'solid', color: th.bg }, textColor: th.text, fontSize: 11,
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Ubuntu, "Helvetica Neue", sans-serif',
        attributionLogo: false,
        panes: { separatorColor: th.border, separatorHoverColor: 'rgba(120,123,134,0.25)', enableResize: true },
      },
      grid: { vertLines: { color: th.grid }, horzLines: { color: th.grid } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: th.border, scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: {
        borderColor: th.border, timeVisible: true, secondsVisible: false, rightOffset: 12, barSpacing: 7, minBarSpacing: 0.4,
        tickMarkFormatter: (t, type) => this.tickLabel(t * 1000, type),
      },
      localization: { locale: 'de-DE', timeFormatter: (t) => this.crossTime(t * 1000) },
      handleScale: { axisPressedMouseMove: { time: true, price: true } },
      kineticScroll: { touch: true, mouse: false },
      // Handy: ein Finger verschiebt immer den Chart – langes Drücken greift nicht mehr das Fadenkreuz (es hing sonst am
      // Finger und blieb bis zum nächsten Antippen hängen). Das Kreuz setzt jetzt das Antippen, siehe tapCross unten.
      trackingMode: { longTap: false },
    });
    this.overlay = new OverlayPrimitive(this);
    this.makeMainSeries();
    this.chart.subscribeCrosshairMove((p) => {
      const idx = p && p.logical != null && p.point ? Math.round(p.logical) : null;
      this.crossIdx = idx != null && idx >= 0 && idx < this.bars.length ? idx : null;
      this.ui.updateLegend();
    });
    this.chart.timeScale().subscribeVisibleLogicalRangeChange((r) => this.onRange(r));
    // TPO-Chart: Profil antippen → auswählen (zusammenfügen / teilen)
    this.chart.subscribeClick((p) => {
      if (!this.isTpo || !p || p.logical == null || !p.point) return;
      if (this._ptrType === 'touch' && !this._cleanTap(p)) return;   // Handy: nicht nach dem Zoomen oder wenn das Chart-Menü aufging
      if (this.drawings && (this.drawings.tool !== 'cursor' || this.drawings.sel)) return;
      this.selectTpo(Math.round(p.logical));
    });
    // Handy: Antippen setzt das Fadenkreuz an diese Stelle (zum Ablesen), dieselbe Stelle noch einmal = wieder weg.
    // Ziehen verschiebt nur den Chart – das Kreuz bleibt stehen, statt wie früher am Finger zu hängen.
    // Merker je Berührung: wo sie begann, ob ein zweiter Finger dazukam (Zoomen) oder das Chart-Menü aufging (langes Drücken, Android).
    el.addEventListener('pointerdown', (e) => {
      this._ptrType = e.pointerType;
      if (e.pointerType !== 'touch') { this._touch = null; return; }
      if (e.isPrimary || !this._touch) this._touch = { x: e.clientX, y: e.clientY, multi: false, menu: false };
      else this._touch.multi = true;
    }, true);
    el.addEventListener('contextmenu', () => { if (this._touch) this._touch.menu = true; }, true);
    el.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' && this._tapCross) this._tapCross = null; }, true);   // Maus übernimmt das Kreuz
    const tapCross = (p) => {
      if (!this._cleanTap(p) || !p.point || p.logical == null || !this.series || !this.bars.length) return;
      if (this.drawings && (this.drawings.tool !== 'cursor' || this.drawings.sel)) return;   // beim Zeichnen führt die Zeichen-Ebene das Kreuz; eine angetippte Zeichnung wird nur ausgewählt
      const pane = p.paneIndex || 0;
      const last = this._tapCross;
      if (last && last.pane === pane && Math.hypot(last.x - p.point.x, last.y - p.point.y) < 22) { this.clearTapCross(); return; }
      // Preis an der angetippten Höhe: im Chart-Feld über die Kerzen, in einem Indikator-Feld über dessen Reihe an der rechten Skala
      let ser = null, price = null;
      for (const s of this._paneSeries(pane)) {
        let v = null;
        try { v = s.coordinateToPrice(p.point.y); } catch { /* egal */ }
        if (v != null && Number.isFinite(v)) { ser = s; price = v; break; }
      }
      if (!ser) return;
      const i = Math.max(0, Math.min(this.bars.length - 1, Math.round(p.logical)));
      try { this.chart.setCrosshairPosition(price, this.bars[i].t / 1000, ser); } catch { return; }
      this._tapCross = { x: p.point.x, y: p.point.y, pane };
      this.crossIdx = i;
      this.ui.updateLegend();
    };
    this.chart.subscribeClick(tapCross);
    this.chart.subscribeDblClick(tapCross);   // zweimal schnell auf das Kreuz getippt zählt als Doppeltipp: auch dann ausblenden
    new ResizeObserver(() => this.ui.placePaneLegends()).observe(el);
  }
  /** Handy: war das wirklich ein Antippen? Nicht nach dem Zoomen mit zwei Fingern, nicht wenn das Chart-Menü aufging (langes
   *  Drücken, Android) und nicht, wenn der Finger gewandert ist. */
  _cleanTap(p) {
    const t = this._touch, ev = p && p.sourceEvent;
    if (this._ptrType !== 'touch' || !t || t.multi || t.menu) return false;
    return !ev || !Number.isFinite(ev.clientX) || Math.hypot(ev.clientX - t.x, ev.clientY - t.y) < 14;
  }
  /** Reihen eines Chart-Felds, an denen sich die Höhe in einen Wert umrechnen lässt: im Kerzen-Feld die Kerzen, sonst zuerst
   *  die Reihen an der rechten Skala (an ihr richtet die Chart-Bibliothek die waagerechte Linie des Kreuzes aus). */
  _paneSeries(pane) {
    let list = [];
    try { list = this.chart.panes()[pane]?.getSeries() || []; } catch { /* egal */ }
    if (list.includes(this.series)) return [this.series];
    const right = (s) => { try { return (s.options().priceScaleId || 'right') === 'right'; } catch { return false; } };
    return [...list.filter(right), ...list.filter(s => !right(s))];
  }
  /** Handy: das angetippte Fadenkreuz wieder ausblenden. */
  clearTapCross() {
    if (!this._tapCross) return;
    this._tapCross = null;
    try { this.chart.clearCrosshairPosition(); } catch { /* egal */ }
    this.crossIdx = null;
    this.ui.updateLegend();
  }

  crossTime(t) {
    const tf = this.state.tf;
    const o = { timeZone: this.tz, weekday: 'short', day: '2-digit', month: 'short', year: '2-digit', hourCycle: 'h23' };
    if (!['1D', '1W', '1M'].includes(tf)) { o.hour = '2-digit'; o.minute = '2-digit'; }
    return new Intl.DateTimeFormat('de-DE', o).format(t);
  }
  refreshTimeFormat() {
    this.chart.applyOptions({
      localization: { timeFormatter: (t) => this.crossTime(t * 1000) },
      timeScale: { tickMarkFormatter: (t, type) => this.tickLabel(t * 1000, type) },
    });
  }

  tickLabel(t, type) {
    const tz = this.tz;
    const p = new Intl.DateTimeFormat('de-DE', { timeZone: tz, year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(t);
    const g = (k) => p.find(x => x.type === k)?.value || '';
    switch (type) {
      case 0: return g('year');
      case 1: return g('month').replace('.', '');
      case 2: return g('day').replace('.', '');
      default: return `${g('hour')}:${g('minute')}`;
    }
  }

  makeMainSeries() {
    if (this.series) {
      this.series.detachPrimitive(this.overlay);
      if (this.drawings) this.series.detachPrimitive(this.drawings.prim);
      this.chart.removeSeries(this.series);
    }
    const c = this.theme.candles;
    const fmt = { type: 'custom', formatter: (p) => U.fmtPrice(p, this.priceDec), minMove: Math.pow(10, -this.priceDec) };
    const type = this.state.chartType;
    if (type === 'tpo') {
      this.tpoView = new TpoPaneView(this);
      this.series = this.chart.addCustomSeries(this.tpoView, { priceFormat: fmt, priceLineVisible: true, lastValueVisible: false, priceLineColor: '#e91e63' });
    } else if (type === 'bars') this.series = this.chart.addSeries(BarSeries, { upColor: c.borderUp === '#131722' ? '#131722' : c.up, downColor: c.down, thinBars: false, priceFormat: fmt });
    else if (type === 'line') this.series = this.chart.addSeries(LineSeries, { color: this.state.lineCol || '#2962ff', lineWidth: this.state.lineCol ? 1.5 : 2, priceFormat: fmt });
    else if (type === 'area') this.series = this.chart.addSeries(AreaSeries, { lineColor: '#2962ff', topColor: 'rgba(41,98,255,0.28)', bottomColor: 'rgba(41,98,255,0.02)', lineWidth: 2, priceFormat: fmt });
    else {
      const hollow = type === 'hollow';
      this.series = this.chart.addSeries(CandlestickSeries, {
        upColor: hollow ? 'rgba(0,0,0,0)' : c.up, downColor: c.down,
        wickUpColor: c.wickUp, wickDownColor: c.wickDown, borderUpColor: c.borderUp, borderDownColor: c.borderDown,
        borderVisible: this.state.chartCol?.borderVis !== false, priceFormat: fmt,
      });
    }
    // Preislinie gepunktet; weiße Kerzen auf weißem Grund → Linie in Randfarbe
    const sameAsBg = (c.up || '').toLowerCase() === (this.theme.bg || '').toLowerCase();
    this.series.applyOptions({ lastValueVisible: false, priceLineVisible: this.state.chartCol?.priceLine !== false, priceLineStyle: LineStyle.Dotted, ...(type !== 'tpo' && sameAsBg ? { priceLineColor: c.borderUp } : {}) });
    this.series.attachPrimitive(this.overlay);
    if (this.drawings) this.series.attachPrimitive(this.drawings.prim);
    this.chart.panes()[0]?.setStretchFactor(5);
    if (this.view.length) this.series.setData(this.seriesData(this.view));
  }

  applyTheme() {
    const th = this.theme;
    document.documentElement.dataset.theme = this.state.theme;
    U.applyTapeVars(U.tapeColors(this.state));
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', th.dark ? '#141413' : '#ffffff');
    this.chart.applyOptions({
      layout: { background: { type: 'solid', color: th.bg }, textColor: th.text, panes: { separatorColor: th.border } },
      grid: { vertLines: { color: th.grid, visible: this.state.chartCol?.gridV !== false }, horzLines: { color: th.grid, visible: this.state.chartCol?.gridH !== false } },
      rightPriceScale: { borderColor: th.border },
      timeScale: { borderColor: th.border },
      crosshair: {
        vertLine: { color: th.crosshair, style: CROSS_STYLE[this.state.chartCol?.crossStyle] ?? LineStyle.LargeDashed, labelBackgroundColor: th.dark ? '#363a45' : '#131722' },
        horzLine: { color: th.crosshair, style: CROSS_STYLE[this.state.chartCol?.crossStyle] ?? LineStyle.LargeDashed, labelBackgroundColor: th.dark ? '#363a45' : '#131722' },
      },
    });
    this.makeMainSeries();
    this.applyScaleMode();
    for (const uid of [...this.panes.keys()]) this.removePane(uid);
    this.fullRender();
  }

  applyScaleMode() {
    const mode = this.state.log ? PriceScaleMode.Logarithmic : this.state.pct ? PriceScaleMode.Percentage : PriceScaleMode.Normal;
    this.chart.priceScale('right').applyOptions({ mode, autoScale: true });
  }

  seriesData(view) {
    const t = this.state.chartType;
    if (t === 'tpo') return view.map(b => ({ time: b.t / 1000, o: b.o, h: b.h, l: b.l, c: b.c }));
    if (t === 'line' || t === 'area') return view.map(b => ({ time: b.t / 1000, value: b.c }));
    // eingefärbte Kerzen (z. B. Volumen-Kerzen) wie TradingView barcolor(): Körper, Rand und Docht in der Farbe
    const bc = this._barCols;
    if (bc && bc.size) {
      if (t === 'bars') return view.map(b => { const c = bc.get(b.t); return c ? { time: b.t / 1000, open: b.o, high: b.h, low: b.l, close: b.c, color: c } : { time: b.t / 1000, open: b.o, high: b.h, low: b.l, close: b.c }; });
      return view.map(b => { const c = bc.get(b.t); return c ? { time: b.t / 1000, open: b.o, high: b.h, low: b.l, close: b.c, color: c } : { time: b.t / 1000, open: b.o, high: b.h, low: b.l, close: b.c }; });
    }
    return view.map(b => ({ time: b.t / 1000, open: b.o, high: b.h, low: b.l, close: b.c }));
  }
  /** Kerzenfarben aus den Indikatoren übernehmen; neu zeichnen nur, wenn sich etwas geändert hat. */
  applyBarColors(scene) {
    const t = this.state.chartType;
    const map = new Map();
    // höhere Priorität gewinnt (High Volume Bars vor Volumen-Kerzen), bei Gleichstand der spätere Indikator
    const pr = new Map();
    if (t !== 'tpo' && t !== 'line' && t !== 'area') for (const x of scene.barColors || []) {
      if (x.t == null || !x.color) continue;
      const q = x.prio || 0;
      if (pr.has(x.t) && pr.get(x.t) > q) continue;
      pr.set(x.t, q); map.set(x.t, U.cssColor(x.color));
    }
    let sig = '';
    for (const [k, v] of map) sig += k + v;
    if (sig === this._barColSig) return;
    this._barColSig = sig;
    this._barCols = map;
    if (this.view.length && this.series) this.series.setData(this.seriesData(this.view));
  }
  makeView() { return this.state.chartType === 'ha' ? heikinAshi(this.bars) : this.bars; }

  // ---------------------------------------------------------------- Symbol laden
  async loadSymbol() {
    const seq = ++this.loadSeq;
    const { market: mk, base, tf } = this.state;
    this.ui.setLoading(true, `${this.market.ticker(base)} · ${this.market.label}`);
    this.replay?.reset();
    this.hub.stopLive();
    this.hub.prune(mk, base);
    this.ext = { oi: null, funding: null, drv: null, fundx: null };
    this.liqList = []; this.tape = []; this.fine.clear(); this.fineQueue = [];
    this.data.clear();
    this._barCols = null; this._barColSig = null; this._loadedAt = Date.now();
    this.hist = { undo: [], redo: [], last: null };
    this.alerts?.reset();
    this.lvAlerts?.reset();
    this.tpoSel = null; this.crossIdx = null;
    if (this._tapCross) { this._tapCross = null; try { this.chart.clearCrosshairPosition(); } catch { /* egal */ } }
    this.trader?.onSymbol();
    for (const uid of [...this.panes.keys()]) this.removePane(uid);
    if (this.chartStoreOff) this.chartStoreOff();
    const btf = this.barTf;
    const st = this.hub.store(mk, base, btf);
    this.chartStore = st;
    try {
      await st.loadLatest(INITIAL_BARS[tf] || 1500);
      if (seq === this.loadSeq) this.hub.dropTrev(st);   // andere Trend-Reversal-Speicher (andere Größen) schließen
    } catch (e) {
      if (seq !== this.loadSeq) return;
      this.ui.setLoading(false);
      // Trend-Reversal-Kerzen ließen sich nicht aufbauen (keine Trades von der Börse): zurück zu Zeitkerzen
      if (st.isTrev) {
        this.hub.dropTrev();
        const tv = cleanTrev(this.state.trev);
        Object.assign(this.state, { trev: { ...tv, on: false }, tf: tv.back || tf }); this._save(); this.ui.renderAll();
        this.ui.toast(`Trend-Reversal-Kerzen für ${this.market.ticker(base)}: ${e.message || e} – zurück zu Zeitkerzen`, 'error', 7000);
        return this.loadSymbol();
      }
      const good = this.lastGood;
      // ATAS zu (TQI Hub hält die Seite): Hinweis im Chart, NQ kommt von selbst (Seite lädt neu, sobald ATAS läuft)
      if (this.market.local && ATAS_INFO?.offline) {
        this.bars = []; this.view = []; this.series.setData([]);
        this.overlay.setScene(new Scene());
        this.ui.chartNote(`ATAS ist zu – ${ATAS_INFO.symbol} kommt automatisch, sobald ATAS mit dem TQI-Indikator läuft.`, [['BTC (Binance) öffnen', () => { this.ui.chartNote(null); this.setSymbol('BTC', 'binance-perp'); }]]);
        return;
      }
      this.ui.toast(`${this.market.ticker(base)} auf ${this.market.label} nicht verfügbar (${e.message || e}).${good ? ' Zurück zu ' + MARKETS[good.market].ticker(good.base) + '.' : ''}`, 'error', 7000);
      if (good && (good.market !== mk || good.base !== base || good.tf !== tf)) {
        this._swapSymbolSet(good.base, good.market); // Indikatoren des vorherigen Symbols zurückholen
        Object.assign(this.state, good); this._save(); this.ui.renderAll();
        return this.loadSymbol();
      }
      this.bars = []; this.view = []; this.series.setData([]);
      this.overlay.setScene(new Scene());
      return;
    }
    this.lastGood = { market: mk, base, tf };
    if (seq !== this.loadSeq) return;
    this.ui.chartNote?.(null);
    const offChange = st.on('change', () => { if (st === this.chartStore) this.fullRender(); });
    // Trend-Reversal: die Kerzen schreiben sich aus dem eigenen Trade-Stream fort; „info“ = Stand der Historie (Legende)
    const offLive = st.isTrev ? st.on('live', () => { if (st === this.chartStore) this._live(); }) : null;
    const offInfo = st.isTrev ? st.on('info', () => { if (st === this.chartStore) this._recompute(); }) : null;
    this.chartStoreOff = () => { offChange(); offLive?.(); offInfo?.(); };
    this.bars = st.bars;
    this.priceDec = U.priceDecimals(this.bars[this.bars.length - 1]?.c || 1);
    this.makeMainSeries();
    this.fullRender();
    if (!this.isTpo) this.chart.timeScale().scrollToRealTime();
    this.applySpacing();
    this.syncBigTrades();
    this.ui.setLoading(false);
    this.drawings.load();
    this.hub.startLive(mk, base, btf);
    this.ui.renderAll();
    // einmal nach dem ersten Laden (z. B. Vorlage aus der Adresse); lädt das selbst neu, übernimmt der neue Lauf
    if (this._onFirstBars) { const f = this._onFirstBars; this._onFirstBars = null; f(); if (seq !== this.loadSeq) return; }
    await this.ensureNeeds();
    if (seq !== this.loadSeq) return;
    this.recompute();
    this.refreshExt(true);
    this.ui.loadWatchlist();
    this.ui.reconnectDom();
  }

  /** Alles neu zeichnen (nach Laden / Historie / Abgleich). */
  fullRender() {
    if (!this.chartStore) return;
    const r = this.chart.timeScale().getVisibleLogicalRange();
    const prevFirst = this._firstT;
    this.bars = this.replay?.on ? this.chartStore.bars.slice(0, U.lowerBound(this.chartStore.bars, this.replay.t) + 1) : this.chartStore.bars;
    this.view = this.makeView();
    this.series.setData(this.seriesData(this.view));
    this._seriesLen = this.view.length;
    this._firstT = this.bars[0]?.t;
    this._forceNext = true;
    // beim Nachladen älterer Kerzen die Ansicht stabil halten
    if (r && prevFirst != null && this._firstT < prevFirst) {
      const added = U.lowerBound(this.bars, prevFirst);
      if (added > 0) this.chart.timeScale().setVisibleLogicalRange({ from: r.from + added, to: r.to + added });
    }
    this.recompute();
  }

  onRange(r) {
    // Footprint beim Reinzoomen: beim Überschreiten der Schwelle die Trades holen (bzw. nicht mehr) und neu zeichnen
    if (r && this.bars.length && this.fpAutoOn() !== !!this._fpAuto) { this._fpAuto = !this._fpAuto; this.syncBigTrades(); this._recompute(); }
    if (r && this.bt.active && this.bars.length) this._btWant(r);
    // Footprint: nah an den Rand des zuletzt berechneten Bereichs gescrollt → dort neu berechnen
    if (r && this._fpWin) {
      const [w0, w1] = this._fpWin, n = this.bars.length;
      if ((Math.floor(r.from) - 40 < w0 && w0 > 0) || (Math.ceil(r.to) + 40 > w1 && w1 < n - 1)) this._recompute();
    }
    if (!r || !this.chartStore || this._loadingOlder) return;
    if (r.from < 30 && !this.chartStore.done && this.bars.length) {
      this._loadingOlder = true;
      this.ui.setHistoryLoading(true);
      this.chartStore.loadOlder(1000).then(async () => { await this.ensureNeeds(); }).catch(e => this.ui.toast('Ältere Daten: ' + e.message, 'error'))
        .finally(() => { this._loadingOlder = false; this.ui.setHistoryLoading(false); });
    }
  }

  /** Daten nachladen, die die Indikatoren brauchen (höhere Zeiteinheiten usw.). */
  async ensureNeeds() {
    const ctx = this.makeCtx();
    const req = new Map();
    const add = (tf, from, count, market, base) => {
      const ob = base && base !== this.state.base ? base : null;
      const key = (market && market !== this.state.market ? market : '') + '|' + tf + (ob ? '|' + ob : '');
      const r = req.get(key) || { tf, market: market || null, base: ob, from: Infinity, count: 0 };
      if (from != null) r.from = Math.min(r.from, from);
      if (count) r.count = Math.max(r.count, count);
      req.set(key, r);
    };
    add('1D', null, 400);
    for (const it of this.drawings?.items || []) if (it.type === 'ftpo') add(it.block || '30m', Math.min(it.pts[0].t, it.pts[1].t) - U.DAY, 0);
    for (const ind of this.state.indicators) {
      const T = TYPES[ind.type];
      if (!T || !T.needs) continue;
      try { for (const n of T.needs(ind.s, ctx)) add(n.tf, n.from ?? null, n.count ?? 0, n.market && MARKETS[n.market] ? n.market : null, n.base || null); } catch (e) { console.error(e); }
    }
    const { market: mk, base } = this.state;
    const seq = this.loadSeq;
    const jobs = [];
    for (const r of req.values()) {
      const tf = r.tf;
      const st = this.hub.store(r.market || mk, r.base || base, tf);
      jobs.push((async () => {
        try {
          if (!st.bars.length) {
            const byFrom = Number.isFinite(r.from) ? Math.ceil((Date.now() - r.from) / U.tfMs(tf)) + 3 : 0;
            await st.loadLatest(Math.min(Math.max(r.count, byFrom, 50), 40000));
          }
          if (Number.isFinite(r.from)) await st.ensureFrom(r.from);
        } catch (e) {
          console.warn('Daten', r.market || mk, r.base || base, tf, e);
          if (r.base && !st.bars.length) { (this._feedFailed ||= new Set()).add(`${r.market || mk}|${r.base}`); this.ui.toast(`${r.base} gibt es auf ${this.market.label} nicht`, 'info', 3500); this.ui.renderLegend(); return; }
          if (r.market && !st.bars.length) {
            // Coin auf dieser Börse nicht vorhanden → Indikator rechnet mit den Chart-Daten
            (this._feedFailed ||= new Set()).add(`${r.market}|${base}`);
            this.ui.toast(`${MARKETS[r.market].label}: ${base} nicht verfügbar – Rolling VWAP rechnet mit den Chart-Daten`, 'info', 4000);
            this.ui.renderLegend();
          }
        }
      })());
    }
    await Promise.all(jobs);
    if (seq !== this.loadSeq) return;
    this._recompute();
  }

  // ---------------------------------------------------------------- Rechnen und zeichnen
  makeCtx() {
    const { market: mk, base, tf } = this.state;
    const app = this;
    const profCache = new Map();
    const sess = this.sess;
    const rp = this.replay?.on ? this.replay : null;
    const cut = rp ? rp.cut : Infinity;
    const now = rp ? cut : Date.now();
    const clip = (s, t) => (s && s.bars.length ? (rp ? rp.slice(s, t) : s) : null);
    const store = (t) => clip(app.hub.stores.get(`${mk}|${base}|${t}`), t);
    return {
      bars: this.bars, tf, tfMs: U.tfMs(tf), now, offset: this.offset, isTpo: this.isTpo, replay: !!rp, tz: this.tz,
      market: this.market, marketId: mk, base, theme: this.theme, display: this.display,
      sess, vaStep: this.vaStep,
      store,
      /** Einstellungen des ersten Indikators einer Art auf diesem Chart (sichtbare zuerst), z. B. für den MSB die des SFP. */
      indOf: (type) => { const l = this.state.indicators.filter(x => x.type === type); return (l.find(x => x.visible) || l[0])?.s || null; },
      /** Kerzen einer anderen Börse (gleicher Coin), z. B. für den Rolling VWAP „wie TradingView“. */
      feedOk: (m) => !this._feedFailed?.has(`${m}|${base}`),
      storeOf: (m, t) => { if (!m || m === mk) return store(t); return clip(app.hub.stores.get(`${m}|${base}|${t}`), t); },
      /** Kerzen eines anderen Coins (Symbol vergleichen), gleiche Börse. */
      symStore: (b, t) => clip(app.hub.stores.get(`${mk}|${b}|${t}`), t),
      symFailed: (b) => !!this._feedFailed?.has(`${mk}|${b}`),
      rowSize: () => this.rowSize(),
      profiles: (rs) => {
        const r = rs > 0 ? rs : this.rowSize();
        if (profCache.has(r)) return profCache.get(r);
        const m30 = store('30m');
        const p = m30 ? buildDayProfiles(m30.bars, { rowSize: r, sess, now }) : null;
        profCache.set(r, p);
        return p;
      },
      /** Beginn der aktuellen (bzw. letzten) Session. */
      sessStart: (t) => { const x = sess.last(t); return x ? x[0] : U.periodStart(t, 'day', this.offset); },
      idx: (t) => { if (!this.bars.length || t < this.bars[0].t) return null; return U.floorIndex(this.bars, t); },
      fine: (t0, t1, live, tf) => { const f = this.fineBars(t0, t1, live, tf); return f && rp ? f.filter(b => b.t < cut) : f; },
      ext: (k) => this.ext[k],
      bigTrades: (min) => { const l = this.bt.active ? this.bt.orders(min > 0 ? min : this.autoBigUsd()) : []; return rp ? l.filter(o => o.t < cut) : l; },
      /** ATAS Smart Tape (NQ lokal): zusammengefasste Market-Orders { t, p0, p1, v, s } – sonst null. */
      atasTape: () => { if (!(this.market.local && this.atas.local && !ATAS_INFO?.offline)) return null; const tp = this.atas.tape; return rp ? tp.filter(o => o.t < cut) : tp; },
      autoBig: () => this.autoBigUsd(),
      avgMinVol: () => this.avgMinVol(),
      hvbAlert: (h, tf) => this.hvbAlert(h, tf),
      btInfo: () => this.bt.info(),
      /** Tape je Sekunde (Speed of Tape, Effort): { sec: Map(Sekunde → [Verkauf, Kauf, Orders]), from, src } oder null. */
      tapeSec: () => this.tapeSeconds(),
      /** Footprint-Daten (Bid/Ask je Preisstufe) aus den Trades: bar(t0, t1), from = ab hier vollständig. */
      fp: () => {
        // Trend-Reversal-Kerzen (ab 1.9.21): jede Kerze trägt ihre Zellen selbst (aus denselben Trades gebaut)
        if (this.chartStore?.isTrev) return this.bars.length ? this.chartStore.fpApi(cut) : null;
        // ATAS: Footprint direkt aus den ATAS-Kerzen (volle Historie, wie im ATAS-Footprint)
        if (this.market.local && this.atas.local && !ATAS_INFO?.offline) {
          const tm = U.tfMs(this.state.tf) / 60000;
          if (tm >= 1 && tm <= 240 && Number.isInteger(tm)) {
            const f = this.atas.fpFor(tm, (this.bars[Math.max(0, this.bars.length - 400)]?.t) ?? Date.now() - 86400e3);
            if (!f) return null;
            // Summen [Verkauf, Kauf] der ATAS-Kerzen in [a, b) – für das Cum Delta seit Session-Beginn
            const tot = (a, b) => { let sell = 0, buy = 0; for (const [t0, cells] of f.bars) { if (t0 < a || t0 >= b || t0 > cut) continue; for (const c of cells.values()) { sell += c[0]; buy += c[1]; } } return [sell, buy]; };
            return { bar: (t0) => (t0 <= cut ? f.bars.get(t0) : null) || new Map(), from: f.from, rb: f.tick, src: 'atas', covered: (t0) => t0 >= f.from, some: (t0, t1) => t1 > f.from, tot, start: (t) => (t >= f.from ? f.from : null) };
          }
        }
        // from = ab hier zusammenhängend bis jetzt; covered / some = ist dieser Bereich vollständig bzw. überhaupt etwas da
        // (ab 1.9.15 auch einzelne, weiter zurückliegende Stücke); tot = Summen [Verkauf, Kauf] ohne die Zellen aufzubauen
        const f = this.bt.fp, bt = this.bt;
        return f && bt.key === `${mk}|${base}` ? {
          bar: (t0, t1) => f.bar(t0, Math.min(t1, cut)), from: bt.fpFrom, rb: f.rb,
          covered: (t0, t1) => bt.covered(t0, Math.min(t1, cut)), some: (t0, t1) => bt.cov.overlaps(t0, Math.min(t1, cut)),
          tot: (t0, t1) => f.tot(t0, Math.min(t1, cut)), start: (t) => bt.cov.startOf(t),
        } : null; },
      /** Sichtbare Kerzen [i0, i1] mit Rand (für Indikatoren, die nur dort rechnen – z. B. der Footprint). */
      vis: (pad = 0) => {
        const r = this.chart ? this.chart.timeScale().getVisibleLogicalRange() : null, n = this.bars.length;
        if (!r || !n) return [Math.max(0, n - 800), n - 1];
        return [Math.max(0, Math.floor(r.from) - pad), Math.min(n - 1, Math.ceil(r.to) + pad)];
      },
      /** Der Footprint hat für diesen Bereich gerechnet (bei Verlassen wird neu gerechnet). */
      fpWin: (w) => { this._fpWin = w; },
      options: (cur, maxAge, src) => this.opt.get(cur, maxAge, src),
      gexmap: (sym, from) => this.gexm.get(sym, from),
      atas: this.atas,
      coinHeat: this.coinHeat,
      liqs: () => (rp ? this.liqList.filter(x => x.t < cut) : this.liqList),
    };
  }

  /** Tape je Sekunde: ATAS – aus dem Smart Tape (zusammengefasste Orders), sonst aus allen Trades der Börse. */
  tapeSeconds() {
    if (this.market.local && this.atas.local && !ATAS_INFO?.offline) {
      const tp = this.atas.tape, last = tp[tp.length - 1];
      const key = tp.length + '|' + (last ? last.id + ':' + last.v : 0);
      if (this._tsec && this._tsec.key === key) return this._tsec;
      const sec = new Map();
      for (const x of tp) {
        const st = Math.floor(x.t / 1000);
        let a = sec.get(st);
        if (!a) { a = [0, 0, 0]; sec.set(st, a); }
        a[x.s > 0 ? 1 : 0] += x.v; a[2]++;
      }
      this._tsec = { key, sec, from: tp.length ? tp[0].t : Infinity, src: 'atas', what: 'Orders' };
      return this._tsec;
    }
    const f = this.bt.fp;
    // Sekunden-Daten gibt es nur für die letzten Stunden (secFrom), auch wenn die Historie weiter zurückreicht
    if (f && this.bt.key === `${this.state.market}|${this.state.base}`) return { sec: f.sec, from: Math.max(this.bt.fpFrom, f.secFrom), src: 'trades', what: 'Trades' };
    return null;
  }

  /** Ist ein ATAS-Indikator dieser Art sichtbar (optional mit Bedingung an die Einstellungen)? */
  _atasUse(type, cond) {
    return this.state.indicators.some(x => x.type === type && x.visible && this.visOnTf(x) && (!cond || cond(x.s || {})));
  }
  /** Der Brücke sagen, welche ATAS-Daten gerade gebraucht werden (nur dann wird abgefragt). */
  _atasNeeds() {
    const b = this.atas;
    if (this._atasUse('liqheat')) { b.need('heat'); if (this._atasUse('liqheat', (s) => s.dom !== false)) b.need('dom'); if (this._atasUse('liqheat', (s) => s.bubbles)) b.need('tape'); }
    if (this._atasUse('mytrades')) b.need('acct');
    if (ATAS_TAPE_TYPES.some(t => this._atasUse(t))) b.need('tape');
    if (this._atasUse('events', (s) => s.atas !== false)) b.need('news');
    for (const k of this.atasUi?.needs() || []) b.need(k);
  }

  tpoRowSize() { return this.state.tpo.rowSize > 0 ? this.state.tpo.rowSize : this.rowSize(); }

  /** TPO-Profile je Session berechnen, Achsen-Labels und Naked POCs ergänzen. */
  updateTpo(scene, ctx) {
    const o = this.state.tpo;
    const ed = this.tpoEdits();
    const sessions = buildTpoSessions(this.bars, { rowSize: this.tpoRowSize(), sess: this.sess, blockMs: this.tpoBlockMs, vaPct: o.vaPct, ibMin: o.ibMin, step: this.vaStep, merges: ed.merges, splits: ed.splits });
    this.tpoSessions = sessions;
    this.tpoView.setSessions(sessions, o);
    const cur = sessions[sessions.length - 1];
    const th = this.theme;
    if (cur) {
      if (o.poc && cur.poc != null) scene.axisLabel(cur.poc, null, '#e91e63', '#fff');
      if (o.va && cur.vah != null) { scene.axisLabel(cur.vah, null, th.dark ? '#d1d4dc' : '#131722', th.dark ? '#131722' : '#fff'); scene.axisLabel(cur.val, null, th.dark ? '#d1d4dc' : '#131722', th.dark ? '#131722' : '#fff'); }
    }
    if (o.nakedPoc) {
      const done = sessions.slice(Math.max(0, sessions.length - 41), -1);
      for (const s of done) {
        if (s.poc == null || s.n < 4) continue;
        if (firstTouch(this.bars, s.end, s.poc, s.poc) != null) continue;
        scene.level({ p: s.poc, from: s.start, color: 'rgba(233,30,99,0.85)', dash: 'dashed', label: 'nPOC ' + U.fmtDayLabel(s.day0 ?? s.start), lc: '#e91e63' });
      }
    }
  }

  rowSize() {
    if (this.state.tpoRow > 0) return this.state.tpoRow;
    const d = this.hub.stores.get(`${this.state.market}|${this.state.base}|1D`);
    return d && d.bars.length ? autoRowSize(d.bars, this.state.tpoVince === true) : U.niceStep((this.bars[this.bars.length - 1]?.c || 100) * 0.0005);
  }
  /** High Volume Bars: Alarm einmal je neuer Kerze (Ton, Hinweis, Systembenachrichtigung wie bei Preis-Alarmen). */
  hvbAlert(h, tf) {
    const key = `${this.state.market}|${this.state.base}|${tf}|${h.t}`;
    this._hvbSeen ||= new Set();
    if (this._hvbSeen.has(key)) return;
    const first = !this._hvbSeen.size;
    this._hvbSeen.add(key);
    if (first && Date.now() - this._loadedAt < 5000) return; // beim Laden keine alten Signale melden
    const name = this.market.ticker(this.state.base);
    const txt = `High Volume Bar ${name} ${tf}: ${h.bull ? 'steigend' : 'fallend'}, Z-Score ${U.nf(1).format(h.z)}`;
    if (U.claimOnce('hvb|' + key, 6 * 3600e3)) this.lvAlerts.notify(txt, 'High Volume Bar', { push: this.lvAlerts.cfg.hvb });
  }
  /** Notwert, solange noch kein Durchschnittsvolumen bekannt ist (USD). */
  autoBigUsd() {
    const b = this.state.base;
    return b === 'BTC' ? 1500000 : b === 'ETH' ? 600000 : ['SOL', 'BNB', 'XRP'].includes(b) ? 200000 : 60000;
  }
  /** Durchschnittliches Volumen pro Minute (Coins) der letzten 24 Std. aus den Chart-Kerzen – Grundlage für den
   *  Auto-Filter der Big Trades (wie ATAS: „Durchschnittsvolumen, Ausreißer markieren“). */
  avgMinVol() {
    const b = this.bars;
    if (b.length < 2) return null;
    const last = b[b.length - 1];
    const key = `${this.state.market}|${this.state.base}|${this.state.tf}|${b.length}|${last.t}`;
    if (this._amv?.key === key) return this._amv.v;
    const step = U.tfMs(this.state.tf);
    let v = 0, mins = 0;
    if (step >= U.DAY) { const x = b[b.length - 2]; v = x.v; mins = step / U.MIN; }
    else for (let i = b.length - 2; i >= 0 && b[i].t >= last.t - U.DAY; i--) { if (b[i].v > 0) { v += b[i].v; mins += step / U.MIN; } }
    const res = mins > 0 && v > 0 ? v / mins : null;
    this._amv = { key, v: res };
    return res;
  }
  /** Aktuelle Big-Trades-Schwelle in USD (für das Trades-Tape und zum Merken der Orders). */
  bigUsd() {
    const ind = this.state.indicators.find(x => x.type === 'bigtrades');
    const px = this.bars[this.bars.length - 1]?.c;
    const amv = this.avgMinVol();
    if (!ind || !px) return this.autoBigUsd();
    const s = ind.s;
    const q = s.auto ? (BT_AUTO[s.intensity] ?? BT_AUTO.strong) * (amv || 0) : +s.minVol || 0;
    return q > 0 ? q * px : this.autoBigUsd();
  }

  recompute(force = false) {
    if (!this.bars.length) return;
    this._forcePanes = force || this._forceNext;
    this._forceNext = false;
    const ctx = this.makeCtx();
    const scene = new Scene();
    let hidden = null;
    for (const ind of this.state.indicators) {
      const T = TYPES[ind.type];
      if (!T) continue;
      let d = null;
      const on = ind.visible && this.visOnTf(ind);
      if (on) { try { d = T.compute(ind.s, ctx); } catch (e) { console.error(ind.type, e); } }
      this.data.set(ind.uid, d);
      if (T.pane === 'own') { try { this.updatePane(on ? ind : { ...ind, visible: false }, T, d); } catch (e) { console.error(ind.type, e); const p = this.panes.get(ind.uid); if (p) p.lens = {}; } continue; }
      if (!on || !d || !T.draw) continue;
      // im Fokus nichts zeigen, aber trotzdem sammeln (für die Level-Alarme)
      const sc = this.focus ? (hidden ||= new Scene()) : scene;
      const n0 = sc.levels.length, n1 = sc.lines.length, n2 = sc.boxes.length;
      try { T.draw(ind.s, d, sc, ctx); } catch (e) { console.error(ind.type, e); }
      // Herkunft merken: Art (für die Level-Alarme) und der einzelne Indikator (für Alarme auf genau diese Linie)
      for (let k = n0; k < sc.levels.length; k++) { sc.levels[k].src = ind.type; sc.levels[k].uid = ind.uid; }
      for (let k = n1; k < sc.lines.length; k++) { sc.lines[k].src = ind.type; sc.lines[k].uid = ind.uid; }
      for (let k = n2; k < sc.boxes.length; k++) sc.boxes[k].src = ind.type;
    }
    // Footprint beim Reinzoomen (wie ATAS): ohne eigenen Indikator in der Liste, sobald die Kerzen breit genug sind
    this._fpAuto = this.fpAutoOn();
    if (this._fpAuto) {
      try { const s = this._fpAutoSettings(), d = TYPES.footprint.compute(s, ctx); this._fpAutoNote = d?.note || ''; if (d) TYPES.footprint.draw(s, d, scene, ctx); } catch (e) { console.error('footprint', e); }
    }
    // aus dem Options-Terminal angeklickter Strike / Level
    const lk = this._link;
    if (lk && !this.focus) {
      if (Date.now() - lk.t > LINK_TTL) this._link = null;
      else { scene.level({ p: lk.p, color: LINK_COL, width: 2, dash: 'dashed', label: lk.label, lc: LINK_COL, edge: lk.edge }); scene.axisLabel(lk.p, null, LINK_COL, '#111111'); }
    }
    try { this.lvAlerts?.update(hidden || scene); } catch (e) { console.error('Level-Alarme', e); }
    try { this.objAlerts?.refresh(hidden || scene); } catch (e) { console.error('Alarme auf Linien', e); }
    if (!this.focus) this.journal?.draw(scene, this.replay?.on ? this.replay.cut : Infinity);
    // Ansicht „Ausführung“: Alarme dieses Coins aus anderen Speichern (z. B. in den „4 Charts“ gesetzt) als Linie zeigen –
    // nach den Alarm-Zielen oben, damit an diesen Linien nicht noch ein Alarm hängt
    if (APP.ex && !this.focus) { try { this._drawOtherAlerts(scene); } catch (e) { console.error('Alarme', e); } }
    if (this.isTpo && this.tpoView && !this.focus) this.updateTpo(scene, ctx);
    this.applyBarColors(scene);
    // überzählige Panels entfernen
    for (const uid of [...this.panes.keys()]) if (!this.state.indicators.some(x => x.uid === uid)) this.removePane(uid);
    this.overlay.setScene(scene);
    this.ui.updateLegend();
    this.ui.updateZTable();
    this.ui.updateDriverBox();
    this.ui.updateHeader();
    if (this._paneLayoutDirty) { this._paneLayoutDirty = false; this.ui.placePaneLegends(); }
  }

  /**
   * Ansicht „Ausführung“: Alarme dieses Coins, die nicht in den Einzeichnungen dieses Charts liegen (z. B. in den
   * „4 Charts“ oder der TPO-Ansicht gesetzt). Die Liste wird höchstens alle 5 Sekunden neu gelesen.
   */
  _otherAlerts() {
    const now = Date.now(), base = this.state.base, key = this.drawings?._key || '';
    const c = this._xAlerts;
    if (c && c.base === base && c.key === key && now - c.t < 5000) return c.list;
    let list = [];
    try { list = (allAlerts().get(base) || []).filter(o => !o.keys.includes(key)); } catch { /* Speicher nicht lesbar */ }
    this._xAlerts = { base, key, t: now, list };
    return list;
  }
  _drawOtherAlerts(scene) {
    const from = this.bars[0]?.t;
    if (from == null) return;
    const NAME = { 25: '4 Charts', 26: 'TPO-Ansicht' };
    for (const o of this._otherAlerts()) {
      const p = o.ln ? lineAt(o.ln, Date.now()) : o.p;
      if (!(p > 0)) continue;
      const m = /:draw:s(\d+):/.exec(o.keys[0] || '');
      // (neben den „4 Charts“ sind die Alarme des normalen Charts die „fremden“ – dort steht dann „Chart“ dabei)
      const src = m ? (NAME[m[1]] || (+m[1] >= 10 && +m[1] <= 20 ? 'Fenster' : 'Layout')) : (APP.exIn ? 'Chart' : '');
      scene.level({ p, from, color: '#131722', dash: 'dashed', label: `Alarm ${this.fmt(p)}${src ? ' · ' + src : ''}`, lc: '#131722' });
      scene.axisLabel(p, null, '#131722', '#ffffff');
    }
  }

  // ---------------------------------------------------------------- Panels (eigene Fenster unter dem Chart)
  updatePane(ind, T, d) {
    let p = this.panes.get(ind.uid);
    if (!p) {
      const paneIndex = this.chart.panes().length;
      const series = {};
      for (const pl of T.plots) {
        const def = pl.kind === 'hist' ? HistogramSeries : LineSeries;
        const opts = {
          priceFormat: { type: 'custom', formatter: (v) => this.paneFmt(ind.type, v), minMove: 1e-9 },
          lastValueVisible: true, priceLineVisible: false,
          ...(pl.kind === 'line' ? { lineWidth: pl.width || 1, crosshairMarkerRadius: 3 } : {}),
        };
        series[pl.key] = this.chart.addSeries(def, opts, paneIndex);
      }
      const first = Object.values(series)[0];
      const pane = first.getPane();
      pane.setStretchFactor(1);
      this.chart.panes()[0].setStretchFactor(5);
      if (T.hlines) for (const h of T.hlines(ind.s)) first.createPriceLine({ price: h, color: this.theme.dark ? '#555' : '#bbb', lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false });
      p = { series, ind, lens: {} };
      this.panes.set(ind.uid, p);
      this._paneLayoutDirty = true;
    }
    p.ind = ind;
    const plots = d?.plots || {};
    const n = this.bars.length, firstT = this.bars[0]?.t;
    const pt = (v, i) => {
      const val = v.values[i], time = this.bars[i].t / 1000;
      if (!Number.isFinite(val)) return { time };
      return v.colors ? { time, value: val, color: U.cssColor(U.inkMap(v.colors[i], this.theme.dark)) } : { time, value: val };
    };
    for (const pl of T.plots) {
      const s = p.series[pl.key];
      const v = plots[pl.key];
      const vis = !!ind.visible && !!v;
      if (p.vis?.[pl.key] !== vis) { s.applyOptions({ visible: vis }); (p.vis ||= {})[pl.key] = vis; }
      if (!v) { if (p.lens[pl.key]) { s.setData([]); p.lens[pl.key] = 0; } continue; }
      if (v.color && p.col?.[pl.key] !== v.color + this.theme.dark) { s.applyOptions({ color: U.cssColor(U.inkMap(v.color, this.theme.dark)) }); (p.col ||= {})[pl.key] = v.color + this.theme.dark; }
      const prevN = p.lens[pl.key] || 0;
      // Nur das Ende neu, wenn sich davor nichts geändert hat (Werte, die später kommen – z. B. Tape aus ATAS –, ändern auch ältere Kerzen)
      const same = p.sig?.[pl.key] === paneSig(v, prevN - 2);
      if (!this._forcePanes && p.firstT === firstT && prevN && n >= prevN && n - prevN <= 2 && same) {
        // nur das Ende hat sich geändert (Live)
        for (let i = Math.max(0, prevN - 1); i < n; i++) s.update(pt(v, i));
      } else {
        const data = new Array(n);
        for (let i = 0; i < n; i++) data[i] = pt(v, i);
        s.setData(data);
      }
      p.lens[pl.key] = n;
      (p.sig ||= {})[pl.key] = paneSig(v, n - 2);
    }
    p.firstT = firstT;
  }
  paneFmt(type, v) {
    if (!Number.isFinite(v)) return '';
    if (type === 'funding' || type === 'fundx') return U.nf(4).format(v) + ' %';
    if (type === 'rsi') return U.nf(2).format(v);
    if (type === 'macd' || type === 'atr') return U.fmtPrice(v, Math.min(6, this.priceDec + 1));
    return U.fmtCompact(v, 2);
  }
  removePane(uid) {
    const p = this.panes.get(uid);
    if (!p) return;
    for (const s of Object.values(p.series)) { try { this.chart.removeSeries(s); } catch { /* schon weg */ } }
    this.panes.delete(uid);
    this._paneLayoutDirty = true;
  }

  // ---------------------------------------------------------------- Live
  onTrade(tr) {
    if (this.bt.active) this.bt.onTrade(tr);
    this.alerts.check(tr.p);
    this.alertWatch?.feed(this.state.base, tr.p);
    this.lvAlerts.check(tr.p);
    // Tape und große Trades (gleicher Zeitstempel + Seite = eine Marktorder)
    const usd = tr.p * tr.q;
    const last = this.tape[this.tape.length - 1];
    if (last && last.t === tr.t && last.buy === tr.buy) {
      last.usd += usd; last.q += tr.q; last.p = (last.p * (last.q - tr.q) + tr.p * tr.q) / last.q;
    } else {
      this.tape.push({ t: tr.t, p: tr.p, q: tr.q, usd, buy: tr.buy });
      if (this.tape.length > 600) this.tape.splice(0, 200);
    }
    this.ui.tapeDirty = true;
    this._live();
  }
  onLiq(lq) {
    this.liqList.push({ ...lq, usd: lq.p * lq.q });
    if (this.liqList.length > 3000) this.liqList.splice(0, 500);
    this.tape.push({ t: lq.t, p: lq.p, q: lq.q, usd: lq.p * lq.q, liq: lq.side });
    this.ui.tapeDirty = true;
  }

  liveUpdate() {
    if (this.replay?.on) { this.ui.renderTape(); return; } // Bar Replay: Chart bleibt beim Replay-Zeitpunkt
    if (!this.chartStore || this.chartStore.bars !== this.bars) { if (this.chartStore) this.fullRender(); return; }
    const n = this.bars.length;
    if (!n) return;
    const from = Math.max(0, Math.min(this._seriesLen ?? n, n) - 1);
    this.view = this.state.chartType === 'ha' ? heikinAshi(this.bars) : this.bars;
    for (const x of this.seriesData(this.view.slice(from))) this.series.update(x);
    this._seriesLen = n;
    this._recompute();
    this.ui.updateHeader();
    this.ui.renderTape();
  }

  /** Bar Replay: eine (oder mehrere) Kerzen weiter – nur die neuen Kerzen an die Serie geben. */
  replayStep() {
    const all = this.chartStore?.bars;
    if (!all || !this.replay?.on) return;
    const n = U.lowerBound(all, this.replay.t) + 1;
    const prev = this._seriesLen ?? n;
    this.bars = all.slice(0, n);
    this.view = this.makeView();
    if (n < prev) this.series.setData(this.seriesData(this.view));
    else for (const x of this.seriesData(this.view.slice(Math.max(0, prev - 1)))) this.series.update(x);
    this._seriesLen = n;
    this.recompute();
    this.ui.updateHeader();
  }

  onWake() {
    // nach Handy-Sperre: Lücke schließen
    if (!this.chartStore) return;
    const last = this.chartStore.last;
    // (Trend-Reversal-Kerzen haben keine feste Dauer: eine alte letzte Kerze heißt dort nicht, dass etwas fehlt)
    if (this.chartStore.isTrev) { this.fullRender(); return; }
    if (last && Date.now() - last.t > 3 * U.tfMs(this.tf === '1M' ? '1W' : this.tf)) this.loadSymbol();
    else this.chartStore.resyncTail(5).then(() => this.fullRender()).catch(() => {});
  }

  // ---------------------------------------------------------------- Zusatzdaten (OI, Funding, 1m für HVB)
  async refreshExt(force) {
    const need = (t) => this.state.indicators.some(x => x.type === t);
    const m = this.market, inst = m.inst(this.state.base), tf = this.tf, seq = this.loadSeq;
    const from = this.bars[0]?.t;
    if (need('oi') && m.oi && m.ad.fetchOI && (force || !this.ext.oi || Date.now() - this.ext.oi.at > 110000)) {
      try {
        const r = await m.ad.fetchOI(inst, tf, { startTime: from });
        if (seq === this.loadSeq) { this.ext.oi = { ...r, at: Date.now() }; this._recompute(); }
      } catch (e) { console.warn('OI', e); }
    }
    if (need('funding') && m.funding && m.ad.fetchFunding) {
      try {
        if (force || !this.ext.funding || Date.now() - this.ext.funding.at > 30 * 60000) {
          const pts = await m.ad.fetchFunding(inst, { startTime: from });
          if (seq === this.loadSeq) this.ext.funding = { points: pts, at: Date.now(), live: this.ext.funding?.live };
        }
        const live = await m.ad.fetchPremium(inst).catch(() => null);
        if (seq === this.loadSeq && this.ext.funding) { this.ext.funding.live = live; this._recompute(); }
      } catch (e) { console.warn('Funding', e); }
    }
    // „Wer treibt die Bewegung?“ (ab 1.9.21): Open Interest der letzten 26 Stunden in 5-Minuten-Schritten
    if (need('driver') && m.oi && m.ad.fetchOI && (force || !this.ext.drv || Date.now() - this.ext.drv.at > 110000)) {
      try {
        const r = await m.ad.fetchOI(inst, '5m', { startTime: Date.now() - 26 * 3600e3 });
        if (seq === this.loadSeq) { this.ext.drv = { ...r, at: Date.now() }; this._recompute(); }
      } catch (e) { console.warn('OI 5m', e); }
    }
    // Funding über mehrere Börsen (ab 1.9.21): Verlauf alle 30 Minuten, Schätzwert und Open Interest jede Minute
    if (need('fundx')) {
      const base = this.state.base, old = this.ext.fundx;
      const full = force || !old || Date.now() - old.at > 30 * 60000;
      const list = [];
      for (const id of ['binance-perp', 'bybit-perp', 'okx-perp']) {
        const M = MARKETS[id], prev = old && old.list.find(e => e.id === id);
        if (!M || !M.ad.fetchFunding) continue;
        const sym = M.inst(base), e = { id, points: prev ? prev.points : [], hours: prev ? prev.hours : 8, live: NaN, next: NaN, oiUsd: prev ? prev.oiUsd : NaN };
        try {
          if (full) { e.points = await M.ad.fetchFunding(sym, { startTime: Math.max(from || 0, Date.now() - 120 * U.DAY) }); e.hours = fundingHours(e.points); }
          if (!e.points.length) continue;
          const live = await M.ad.fetchPremium(sym).catch(() => null);
          if (live && Number.isFinite(live.rate)) { e.live = live.rate; e.next = live.next; }
          const mark = (live && live.mark > 0 ? live.mark : 0) || this.bars[this.bars.length - 1]?.c || 0;
          const oi = M.ad.fetchOiNow ? await M.ad.fetchOiNow(sym, mark).catch(() => null) : null;
          if (oi && oi.usd > 0) e.oiUsd = oi.usd;
          list.push(e);
        } catch (err) { if (prev && prev.points.length) list.push(prev); else console.warn('Funding', id, err); }
        if (seq !== this.loadSeq) return;
      }
      this.ext.fundx = { list, at: full ? Date.now() : old.at };
      this._recompute();
    }
  }

  /** Feinere Kerzen (Standard 1 Min.) für das Profil einer Kerze: aus dem geladenen Speicher oder einzeln nachladen. */
  fineBars(t0, t1, live, tf = '1m') {
    const st = this.hub.stores.get(`${this.state.market}|${this.state.base}|${tf}`);
    if (st && st.bars.length && st.bars[0].t <= t0) {
      const i = U.lowerBound(st.bars, t0);
      return st.bars.slice(i, U.lowerBound(st.bars, t1));
    }
    const key = tf === '1m' ? t0 : `${tf}|${t0}`;
    const c = this.fine.get(key);
    if (c && c !== 'pending') return c;
    if (!c) { this.fine.set(key, 'pending'); this.fineQueue.push([t0, t1, tf, key]); this._pumpFine(); }
    return null;
  }
  async _pumpFine() {
    if (this._finePumping) return;
    this._finePumping = true;
    const seq = this.loadSeq;
    try {
      while (this.fineQueue.length && seq === this.loadSeq) {
        const batch = this.fineQueue.splice(-2);
        await Promise.all(batch.map(async ([t0, t1, tf = '1m', key = t0]) => {
          try {
            const n = Math.max(1, Math.round((t1 - t0) / U.tfMs(tf)));
            const bars = await fetchBars(this.state.market, this.state.base, tf, { endTime: t1 - 1, count: n });
            this.fine.set(key, bars.filter(b => b.t >= t0 && b.t < t1));
          } catch { this.fine.delete(key); }
        }));
        this._recompute();
        await U.sleep(120);
      }
    } finally { this._finePumping = false; }
  }

  /** Speicher anderer Börsen (für „Daten von“) per REST auffrischen. */
  refreshFeeds() {
    if (document.visibilityState !== 'visible') return;
    const { market: mk, base } = this.state;
    // andere Börsen desselben Coins (Rolling VWAP) und andere Coins (Symbol vergleichen)
    const cmp = new Set(this.state.indicators.filter(x => x.type === 'compare' && x.visible).map(x => String(x.s.sym || '').toUpperCase()));
    const list = [...this.hub.stores.values()].filter(s => s.bars.length && ((s.base === base && s.marketId !== mk) || (s.marketId === mk && cmp.has(s.base))));
    if (!list.length) return;
    (async () => {
      for (const s of list) { try { await s.resyncTail(3); } catch { /* später */ } await U.sleep(200); }
      this._recompute();
    })();
  }

  // ---------------------------------------------------------------- TPO-Chart: Profile zusammenfügen / teilen (wie MMT)
  tpoEdits() {
    const k = `${this.state.market}|${this.state.base}`;
    const e = this.state.tpoEdits?.[k];
    return e ? { merges: e.merges || [], splits: e.splits || [] } : { merges: [], splits: [] };
  }
  setTpoEdits(e) {
    const k = `${this.state.market}|${this.state.base}`;
    this.state.tpoEdits = { ...(this.state.tpoEdits || {}), [k]: { merges: e.merges, splits: e.splits } };
    if (!e.merges.length && !e.splits.length) delete this.state.tpoEdits[k];
    this._save();
    this.recompute(true);
    this.ui.renderTpoBar();
  }
  tpoLabel(s) {
    const day = (t) => { const x = this.sess.of(t) || this.sess.last(t); return U.fmtDayLabel(x ? x[2] : t); };
    const sx = this.sess.of(s.start);
    const t = (x) => U.fmtTime(x, this.tz);
    if (s.merged) return `${day(s.start)}–${day(s.end - 1)}`;
    if (sx && (s.start !== sx[0] || s.end !== sx[1])) return `${day(s.start)} ${t(s.start)}–${t(s.end)}`;
    return day(s.start);
  }
  tpoSessionAt(i) { return (this.tpoSessions || []).find(s => i >= s.first && i < s.first + s.n) || null; }
  selectTpo(i) {
    const s = i == null ? null : this.tpoSessionAt(i);
    this.tpoSel = s && this.tpoSel !== s.start ? s.start : null;
    this.tpoClickT = s ? this.bars[Math.max(0, Math.min(this.bars.length - 1, i))].t : null;
    this.ui.renderTpoBar();
    this.recompute(true);
  }
  mergeTpo(dir) {
    const list = this.tpoSessions || [];
    const k = list.findIndex(s => s.start === this.tpoSel);
    const nb = list[k + dir];
    if (k < 0 || !nb) { this.ui.toast('Kein ' + (dir < 0 ? 'vorheriges' : 'nächstes') + ' Profil', 'info', 1800); return; }
    const a = list[k];
    let lo = Math.min(a.start, nb.start), hi = Math.max(a.end, nb.end);
    const e = this.tpoEdits();
    const keep = [];
    for (const m of e.merges) { if (m[1] > lo && m[0] < hi) { lo = Math.min(lo, m[0]); hi = Math.max(hi, m[1]); } else keep.push(m); }
    keep.push([lo, hi]);
    this.tpoSel = lo;
    this.setTpoEdits({ merges: keep, splits: e.splits });
  }
  unmergeTpo() {
    const e = this.tpoEdits();
    const merges = e.merges.filter(m => m[0] !== this.tpoSel);
    if (merges.length === e.merges.length) { this.ui.toast('Dieses Profil ist nicht zusammengefügt', 'info', 1800); return; }
    this.setTpoEdits({ merges, splits: e.splits });
  }
  splitTpo() {
    const t = this.tpoClickT;
    const s = (this.tpoSessions || []).find(x => x.start === this.tpoSel);
    if (t == null || !s || t <= s.start) { this.ui.toast('Tippe zuerst auf die Stelle im Profil, an der geteilt werden soll', 'info', 2500); return; }
    const q = Math.floor(t / this.tpoBlockMs) * this.tpoBlockMs;
    const e = this.tpoEdits();
    const merges = [];
    for (const m of e.merges) { if (q > m[0] && q < m[1]) { merges.push([m[0], q], [q, m[1]]); } else merges.push(m); }
    const sx = this.sess.of(q);
    const inDay = sx && q > sx[0];
    const splits = inDay && !e.splits.includes(q) ? [...e.splits, q] : e.splits;
    this.tpoSel = q;
    this.setTpoEdits({ merges: merges.filter(m => m[1] > m[0]), splits });
  }
  resetTpoEdits() { this.tpoSel = null; this.setTpoEdits({ merges: [], splits: [] }); }

  // ---------------------------------------------------------------- Indikatoren verwalten
  addIndicator(type, opts = {}) {
    const T = TYPES[type];
    if (!T) return;
    const ex = this.state.indicators.find(x => x.type === type);
    if (ex && !T.multi) { ex.visible = true; this.afterIndicatorChange(); return ex; }
    const mine = this.state.myDefaults?.[type];
    const ind = { uid: U.uid(), type, visible: true, s: Object.assign(U.deepClone(T.defaults), mine ? U.mergeDefaults(T.defaults, mine) : {}, opts) };
    this.state.indicators.push(ind);
    this.afterIndicatorChange(true);
    return ind;
  }
  removeIndicator(uid) {
    this.state.indicators = this.state.indicators.filter(x => x.uid !== uid);
    this.removePane(uid);
    this.data.delete(uid);
    this.afterIndicatorChange();
  }
  /** Sichtbarkeit je Zeiteinheit (Reiter „Sichtbarkeit“ wie bei TradingView). */
  visOnTf(ind) {
    const v = ind.vis;
    if (!v) return true;
    const tf = this.state.tf;
    const cls = /m$/.test(tf) ? 'min' : /h$/.test(tf) ? 'hour' : tf === '1D' ? 'day' : 'week';
    return v[cls] !== false;
  }
  toggleIndicator(uid) {
    const x = this.state.indicators.find(i => i.uid === uid);
    if (x) { x.visible = !x.visible; this.afterIndicatorChange(); }
  }
  updateIndicator(uid, s, { local = false } = {}) {
    const x = this.state.indicators.find(i => i.uid === uid);
    if (!x) return;
    const old = x.s;
    x.s = s;
    if (!local) this._shareIndSettings(x, old, s);
    if (TYPES[x.type].pane === 'own') this.removePane(uid);
    this.afterIndicatorChange(true);
  }
  /**
   * Wie TradingView: eine geänderte Einstellung (z. B. Farbe Schwarz) gilt für diesen Indikator überall – bei jedem Symbol,
   * in jeder Vorlage, in jeder Zelle und jedem Fenster. Übertragen werden nur die geänderten Werte; gleiche Indikatoren
   * werden nach ihrer Reihenfolge zugeordnet (1. VWAP ↔ 1. VWAP).
   */
  _shareIndSettings(x, old, s) {
    const patch = {};
    for (const k of Object.keys(s || {})) if (JSON.stringify(s[k]) !== JSON.stringify(old?.[k])) patch[k] = U.deepClone(s[k]);
    if (!Object.keys(patch).length) return;
    const ord = this.state.indicators.filter(i => i.type === x.type).indexOf(x);
    this._patchLists(x.type, ord, patch, x);
    this._patchShared(x.type, ord, patch);
    // an andere Fenster/Zellen gesammelt weitergeben (beim Ziehen am Farbregler nicht bei jedem Schritt)
    const k = x.type + '|' + ord;
    this._outPatch ||= new Map();
    this._outPatch.set(k, { type: x.type, ord, patch: { ...(this._outPatch.get(k)?.patch || {}), ...patch } });
    clearTimeout(this._outPatchT);
    this._outPatchT = setTimeout(() => this._flushIndPatches(), 400);
  }
  _flushIndPatches() {
    const out = [...(this._outPatch || new Map()).values()];
    this._outPatch = new Map();
    if (!out.length) return;
    const log = (U.storage.get(IND_PATCH, []) || []).slice(-(150 - out.length));
    let t = Math.max(Date.now(), ...log.map(p => p.t + 1));
    for (const o of out) log.push({ ...o, t: t++, src: this._instId });
    U.storage.set(IND_PATCH, log);
    this.state.indPatchT = t - 1;
    this._save();
  }
  /** Einen Patch auf alle Indikator-Listen dieses Fensters anwenden; true, wenn der aktuelle Chart betroffen ist. */
  _patchLists(type, ord, patch, skip) {
    const st = this.state;
    const lists = [st.indicators, ...Object.values(st.tplState || {}), ...Object.values(st.perSym || {}).map(v => v?.ind), ...(st.userTpls || []).map(t => t?.list)].filter(Array.isArray);
    let cur = false;
    for (const l of lists) {
      const y = l.filter(i => i && i.type === type)[ord];
      if (!y || y === skip) continue;
      y.s = { ...(y.s || {}), ...U.deepClone(patch) };
      if (l === st.indicators) cur = true;
    }
    if (ord === 0) (st.myDefaults ||= {})[type] = { ...(st.myDefaults?.[type] || {}), ...U.deepClone(patch) };
    return cur;
  }
  /** Änderungen anderer Fenster übernehmen (beim Start und live über das Speicher-Ereignis). */
  _applyIndPatches(live) {
    const log = U.storage.get(IND_PATCH, []) || [];
    const t0 = this.state.indPatchT || 0;
    const todo = log.filter(p => p && p.t > t0 && p.src !== this._instId && TYPES[p.type] && p.patch);
    if (!todo.length) return;
    let cur = false;
    for (const p of todo) cur = this._patchLists(p.type, p.ord, p.patch, null) || cur;
    this.state.indPatchT = Math.max(t0, ...todo.map(p => p.t));
    if (cur) this.state.indicators = this.state.indicators.map(x => ({ ...x, s: U.mergeDefaults(TYPES[x.type].defaults, x.s) }));
    if (!live) return;
    if (cur) {
      for (const x of this.state.indicators) if (TYPES[x.type].pane === 'own') this.removePane(x.uid);
      this.afterIndicatorChange(true);
    } else this._save();
  }
  // ---------------------------------------------------------------- Indikatoren überall gleich (je Vorlage)
  /** true: die Indikatoren einer Vorlage sind überall dieselben – jedes Symbol, jede Zelle, jedes Fenster. */
  get indShare() { return this.state.symMem === false; }
  _fixList(list) { return (list || []).filter(x => x && TYPES[x.type]).map(x => ({ ...x, uid: x.uid || U.uid(), s: U.mergeDefaults(TYPES[x.type].defaults, x.s) })); }
  _sharedGet() { const v = U.storage.get(TPL_SHARED, null); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
  /** Gemeinsame Liste einer Vorlage (oder null, wenn es keine gibt bzw. der Modus aus ist). */
  _sharedList(key) {
    if (!this.indShare || !key) return null;
    const v = this._sharedGet()[key];
    return v && Array.isArray(v.list) ? v.list : null;
  }
  /** Beim Start (und beim Einschalten): Schalter übernehmen, gemeinsame Liste der aktiven Vorlage laden bzw. anlegen. */
  _initShared() {
    const st = this.state;
    const mode = U.storage.get(SYM_MODE, null);
    if (mode && typeof mode.v === 'boolean' && mode.t > (st.symModeT || 0)) { st.symMem = mode.v; st.symModeT = mode.t; }
    if (!this.indShare) return false;
    st.sharedT ||= {};
    const sh = this._sharedGet(), K = st.template;
    if (!K || !Array.isArray(st.indicators)) return false;
    // Vorlagen ohne gemeinsame Liste anlegen: der Haupt-Chart gibt sie vor (seine aktive Vorlage und seine gemerkten Vorlagen),
    // danach dieser Chart – so kommen alle Fenster und Zellen zum selben Stand, egal welcher zuerst startet
    const main = APP.key !== 'tqi-charts:v1' ? U.storage.get('tqi-charts:v1', null) : null;
    const ok = (l) => Array.isArray(l) && l.length;
    // dritter Eintrag: Liste ist schon auf dem Stand von 1.9.17 (Delta als Balken umgestellt bzw. danach selbst gewählt) –
    // der eigene Stand ist es immer (migrate lief), der des Haupt-Charts nur, wenn er schon so gespeichert wurde
    const seeds = [], mainDone = (main?.exV || 0) >= 1;
    if (main) { if (main.template && ok(main.indicators)) seeds.push([main.template, main.indicators, mainDone]); for (const [k, l] of Object.entries(main.tplState || {})) if (ok(l)) seeds.push([k, l, mainDone]); }
    seeds.push([K, st.indicators, true]);
    for (const [k, l] of Object.entries(st.tplState || {})) if (ok(l)) seeds.push([k, l, true]);
    const exDone = (k, done) => (k === 'ex' && done ? { v: 1 } : {});
    let wrote = false;
    for (const [k, l, done] of seeds) {
      if (sh[k] && Array.isArray(sh[k].list)) continue;
      sh[k] = { ...exDone(k, done), t: 1, list: U.deepClone(l), src: this._instId }; wrote = true;
    }
    if ((st.sharedT[K] || 0) > (sh[K]?.t || 0)) {
      // dieser Stand ist neuer als der gemeinsame (z. B. nach „Sync PC ↔ Handy“): er wird der gemeinsame
      sh[K] = { ...exDone(K, true), t: st.sharedT[K], list: U.deepClone(st.indicators), src: this._instId }; wrote = true;
    }
    // 1.9.17: auch eine gemeinsame Liste der „Ausführung“ aus 1.9.15/1.9.16 einmal auf „Delta als Balken“ (v merkt:
    // erledigt – wer danach wieder die volle Farbe wählt, behält sie)
    if (sh.ex && Array.isArray(sh.ex.list) && !(sh.ex.v >= 1)) {
      let ch = false;
      for (const ind of sh.ex.list) ch = exBars(ind) || ch;
      sh.ex.v = 1;
      if (ch) { sh.ex.t = Math.max(Date.now(), (sh.ex.t || 0) + 1); sh.ex.src = this._instId; }
      wrote = true;
    }
    if (wrote) U.storage.set(TPL_SHARED, sh);
    return this._pullShared(false);
  }
  /** Geänderte gemeinsame Listen übernehmen (beim Start und live über das Speicher-Ereignis). true = aktueller Chart geändert. */
  _pullShared(live) {
    const st = this.state;
    if (!this.indShare) return false;
    const sh = this._sharedGet();
    st.sharedT ||= {}; st.tplState ||= {};
    const sig = (l) => JSON.stringify(l || []);
    let next = null, any = false;
    for (const [key, v] of Object.entries(sh)) {
      if (!v || !Array.isArray(v.list) || !(v.t > (st.sharedT[key] || 0))) continue;
      st.sharedT[key] = v.t; any = true;
      const list = this._fixList(U.deepClone(v.list));
      if (key !== st.template) st.tplState[key] = list;
      else if (sig(list) !== sig(st.indicators)) next = list;
    }
    if (next) {
      const keep = new Set(next.map(x => x.uid));
      if (live) for (const uid of [...this.panes.keys()]) this.removePane(uid);
      if (this.data) for (const uid of [...this.data.keys()]) if (!keep.has(uid)) this.data.delete(uid);
      st.indicators = next;
      if (live) { this._remote = true; try { this.afterIndicatorChange(true); } finally { this._remote = false; } }
    } else if (any && live) this._save();
    return !!next;
  }
  /** Eigene Änderung an der Indikator-Liste (dazu, weg, ein/aus, Einstellungen, Reihenfolge) für alle sichtbar machen. */
  _pushShared() {
    if (!this.indShare || this._remote || !this.state.template) return;
    this._shKey = this.state.template;
    clearTimeout(this._shT);
    this._shT = setTimeout(() => this._flushShared(), 250);
  }
  _flushShared() {
    clearTimeout(this._shT);
    const K = this._shKey, st = this.state;
    this._shKey = null;
    if (!K || !this.indShare || K !== st.template || !Array.isArray(st.indicators)) return;
    const sh = this._sharedGet();
    const list = U.deepClone(st.indicators);
    if (sh[K] && JSON.stringify(sh[K].list) === JSON.stringify(list)) return;
    const t = Math.max(Date.now(), (sh[K]?.t || 0) + 1);
    sh[K] = { ...(K === 'ex' ? { v: 1 } : {}), t, list, src: this._instId };
    if (!U.storage.set(TPL_SHARED, sh)) return;
    (st.sharedT ||= {})[K] = t;
    this._save();
  }
  /** Einstellungs-Änderung auch in den gemeinsamen Listen der anderen Vorlagen nachziehen (die aktive schreibt _pushShared). */
  _patchShared(type, ord, patch) {
    if (!this.indShare) return;
    const sh = this._sharedGet(), st = this.state;
    let ch = false, t = Date.now();
    for (const [key, v] of Object.entries(sh)) {
      if (key === st.template || !v || !Array.isArray(v.list)) continue;
      const y = v.list.filter(i => i && i.type === type)[ord];
      if (!y) continue;
      y.s = { ...(y.s || {}), ...U.deepClone(patch) };
      v.t = t = Math.max(t, (v.t || 0) + 1); v.src = this._instId; ch = true;
      (st.sharedT ||= {})[key] = v.t;
    }
    if (ch) U.storage.set(TPL_SHARED, sh);
  }
  /** Schalter „Eigene Indikatoren je Symbol“ – gilt für alle Fenster und Zellen. Aus = Indikatoren überall gleich. */
  setSymMode(on) {
    const st = this.state;
    this._flushShared();
    st.symMem = !!on; st.symModeT = Date.now();
    U.storage.set(SYM_MODE, { v: st.symMem, t: st.symModeT });
    if (!on) {
      // der Chart, in dem umgeschaltet wird, gibt die gemeinsame Liste vor
      this._enterShare();
      this._shKey = st.template; this._flushShared();
    }
    this._save();
  }
  _onSymMode() {
    const was = this.state.symMem;
    const mode = U.storage.get(SYM_MODE, null);
    if (!mode || typeof mode.v !== 'boolean' || !(mode.t > (this.state.symModeT || 0)) || mode.v === was) return;
    this.state.symModeT = mode.t;
    if (mode.v) { this.state.symMem = true; this._save(); }
    else this._enterShare();
    this.ui?.renderTopbar?.();
  }
  /** In den gemeinsamen Modus wechseln, während der Chart läuft. */
  _enterShare() {
    const before = JSON.stringify(this.state.indicators || []);
    this.state.symMem = false;
    this._initShared();
    if (JSON.stringify(this.state.indicators || []) !== before) {
      for (const uid of [...this.panes.keys()]) this.removePane(uid);
      this._remote = true; try { this.afterIndicatorChange(true); } finally { this._remote = false; }
    } else this._save();
  }
  /**
   * Gemeinsamer Modus: alle Symbole derselben Art teilen die Indikatoren. Nur beim Wechsel der Art (Coin ↔ NQ über ATAS)
   * merkt sich jede Art ihre Vorlage und Chart-Art. Gibt true zurück, wenn die Liste gewechselt wurde.
   */
  _swapKindSet(market) {
    const st = this.state;
    const kOld = this._symKind(st.market), kNew = this._symKind(market || st.market);
    if (kOld === kNew) return false;
    this._flushShared();
    st.tplState ||= {};
    st.kindTpl = { ...(st.kindTpl || {}), [kOld]: { tpl: st.template, ct: st.chartType } };
    if (st.template) st.tplState[st.template] = U.deepClone(st.indicators || []);
    let next = st.kindTpl[kNew];
    if (!next) {
      // erster Wechsel: der zuletzt benutzte Satz dieser Art aus „Eigene Indikatoren je Symbol“, sonst die Standard-Vorlage
      const old = Object.values(st.perSym || {}).filter(v => v && v.k === kNew).sort((a, b) => b.t - a.t)[0];
      next = old ? { tpl: old.tpl, ct: old.ct, ind: old.ind } : { tpl: kNew === 'fut' && TEMPLATES.nq ? 'nq' : 'bild' };
    }
    const key = next.tpl || 'bild';
    const user = (st.userTpls || []).find(t => t.id === key);
    const list = this._sharedList(key) || st.tplState[key] || next.ind || user?.list || null;
    for (const uid of [...this.panes.keys()]) this.removePane(uid);
    st.template = key;
    st.indicators = list ? this._fixList(U.deepClone(list)) : this.templateIndicators(key);
    const ct = next.ct;
    if (ct && ct !== st.chartType) {
      if (ct === 'tpo') { st.lastType = st.chartType; st.lastTf = st.tf; st.chartType = 'tpo'; if (st.tpo?.block) st.tf = st.tpo.block; }
      else if (st.chartType === 'tpo') { st.chartType = ct; if (st.lastTf) st.tf = st.lastTf; }
      else st.chartType = ct;
    }
    this._shKey = key; this._flushShared();
    return true;
  }

  /** Vorlage wechseln. Der Stand der bisherigen Vorlage wird gemerkt und beim Zurückwechseln wiederhergestellt. */
  applyTemplate(key, { user: picked = false } = {}) {
    const st = this.state;
    st.tplState ||= {};
    const prev = st.template;
    this._flushShared();
    if (prev) st.tplState[prev] = U.deepClone(st.indicators);
    for (const uid of [...this.panes.keys()]) this.removePane(uid);
    st.template = key;
    const user = (st.userTpls || []).find(t => t.id === key);
    const saved = this._sharedList(key) || st.tplState[key];
    const fix = (list) => list.filter(x => TYPES[x.type]).map(x => ({ ...x, uid: x.uid || U.uid(), s: U.mergeDefaults(TYPES[x.type].defaults, x.s) }));
    if (saved) st.indicators = fix(U.deepClone(saved));
    else if (user) st.indicators = fix(U.deepClone(user.list)).map(x => ({ ...x, uid: U.uid() }));
    else st.indicators = this.templateIndicators(key);
    this.afterIndicatorChange(true);
    const chartOf = (k) => (st.userTpls || []).find(t => t.id === k)?.chart || TEMPLATES[k]?.chart || null;
    st.lineCol = TEMPLATES[key]?.look?.line || '';
    if (chartOf(key) === 'tpo' && !this.isTpo) this.setChartType('tpo');
    else if (chartOf(prev) === 'tpo' && chartOf(key) !== 'tpo' && this.isTpo) this.toggleTpo();
    // Vorlagen mit Linie (Orderflow-Heatmap): Linie an, beim Wechsel zurück zu Kerzen
    else if (chartOf(key) === 'line' && st.chartType !== 'line') this.setChartType('line');
    else if (chartOf(prev) === 'line' && chartOf(key) !== 'line' && st.chartType === 'line') this.setChartType('candles');
    else if (st.chartType === 'line') this.series?.applyOptions({ color: st.lineCol || '#2962ff', lineWidth: st.lineCol ? 1.5 : 2 });
    // Vorlagen mit eigenem Aussehen (Übersichtlich hell / dunkel): Design, Kerzen schwarz/weiß, ohne Gitter
    const T = TEMPLATES[key];
    // Tape-Farben gehören zu der Vorlage, die sie mitbringt („Footprint weiß“): beim Wechsel in eine Vorlage ohne eigene
    // Tape-Farben gilt wieder das Design – außer du hast sie inzwischen selbst geändert
    const pt = TEMPLATES[prev]?.look?.tape;
    if (pt && !T?.look?.tape && st.chartCol?.tapeUp === pt.up && st.chartCol?.tapeDn === pt.dn) {
      st.chartCol = { ...st.chartCol, tapeUp: 'auto', tapeDn: 'auto' };
      this._save();
      U.applyTapeVars(null);
    }
    if (T?.theme || T?.look) {
      if (T.theme) st.theme = T.theme;
      if (T.look) {
        st.candles = T.look.candles || st.candles;
        const auto = { up: 'auto', down: 'auto', borderUp: 'auto', borderDown: 'auto', wickUp: 'auto', wickDown: 'auto', bg: 'auto', grid: 'auto', text: 'auto', crosshair: 'auto', border: 'auto', tapeUp: 'auto', tapeDn: 'auto' };
        st.chartCol = { ...st.chartCol, ...auto, borderVis: true, gridV: !!T.look.grid, gridH: !!T.look.grid, ...(T.look.tape ? { tapeUp: T.look.tape.up, tapeDn: T.look.tape.dn } : {}) };
      }
      this._save();
      this.applyTheme();
      this.ui.renderAll();
    }
    // in der Liste ausgewählt: Vorlagen mit fertiger Ansicht stellen Zeiteinheit, Zoom und Tape gleich mit ein
    if (picked && T) this._templateView(T);
  }
  /** Fertige Ansicht einer Vorlage (z. B. „Footprint weiß“): passende Zeiteinheit, hineinzoomen, am PC das Tape daneben. */
  _templateView(T) {
    const st = this.state;
    if (T.panel && !this.ui.mobile && !APP.embed && !(st.rightOpen && st.rightPanel === T.panel)) {
      st.rightOpen = true; st.rightPanel = T.panel;
      this._save();
      this.ui.renderAll();
    }
    const z = T.zoom;
    if (!z || this.isTpo) return;
    if (z.tf && U.tfMs(st.tf) > U.tfMs(z.maxTf || z.tf)) { this.setTf(z.tf); return; }   // nach dem Laden zoomt applySpacing hinein
    const ts = this.chart.timeScale(), zz = this._tplZoom();
    if (zz && (ts.options().barSpacing || 0) < zz.barSpacing) { ts.applyOptions(zz); ts.scrollToRealTime(); }
  }
  /** Zoom einer Vorlage mit fertiger Ansicht (Kerzenabstand, Platz rechts) – am Handy schmaler, damit mehr Kerzen ins Bild passen. */
  _tplZoom() {
    const z = TEMPLATES[this.state.template]?.zoom;
    if (!z || this.isTpo || U.tfMs(this.state.tf) > U.tfMs(z.maxTf || '1h')) return null;
    // ro = Platz rechts in Kerzen (breite Footprint-Kerzen: wenig, sonst bliebe ein großes Stück leer)
    return this.ui.mobile ? { barSpacing: z.spMobile || z.sp, rightOffset: 1 } : { barSpacing: z.sp, rightOffset: z.ro ?? 4 };
  }
  /** Aktuelle Indikatoren als eigene Vorlage sichern (oder eine eigene Vorlage überschreiben). */
  saveUserTemplate(name, id = null) {
    const st = this.state;
    st.userTpls ||= [];
    const list = U.deepClone(st.indicators);
    let t = id && st.userTpls.find(x => x.id === id);
    if (t) { t.list = list; t.name = name || t.name; t.chart = this.isTpo ? 'tpo' : null; }
    else { t = { id: 'u' + U.uid(), name: name || 'Meine Vorlage', list, chart: this.isTpo ? 'tpo' : null }; st.userTpls.push(t); }
    st.tplState ||= {};
    delete st.tplState[t.id];
    st.template = t.id;
    this._save();
    this.ui.renderAll();
    return t;
  }
  deleteUserTemplate(id) {
    const st = this.state;
    st.userTpls = (st.userTpls || []).filter(t => t.id !== id);
    if (st.tplState) delete st.tplState[id];
    if (st.template === id) st.template = null;
    this._save();
  }
  /** Aktuelle Vorlage auf den Ursprung zurücksetzen (eigene Vorlage: gespeicherter Stand, sonst Werkseinstellung). */
  resetTemplate() {
    const st = this.state;
    const key = st.template || 'bild';
    if (st.tplState) delete st.tplState[key];
    st.template = null;
    this.applyTemplate(key);
    if (st.tplState) delete st.tplState[key];
  }
  /** Aktuelle Indikatoren (mit Einstellungen) in eine andere Vorlage kopieren. */
  copyTemplateTo(target) {
    const st = this.state;
    const list = U.deepClone(st.indicators).map(x => ({ ...x, uid: U.uid() }));
    const user = (st.userTpls || []).find(t => t.id === target);
    if (user) user.list = U.deepClone(list);
    st.tplState ||= {};
    st.tplState[target] = list;
    this._save();
  }
  /** Vorlage als Code (nur Abweichungen von den Standardwerten), z. B. zum Übertragen aufs Handy. */
  exportTemplate() {
    const inds = this.state.indicators.filter(x => TYPES[x.type]).map(x => {
      const D = TYPES[x.type].defaults, d = {};
      for (const [k, v] of Object.entries(x.s)) if (JSON.stringify(v) !== JSON.stringify(D[k])) d[k] = v;
      return { t: x.type, v: x.visible ? 1 : 0, ...(Object.keys(d).length ? { s: d } : {}), ...(x.vis ? { vis: x.vis } : {}) };
    });
    const obj = { v: 1, n: this.templateName(), c: this.isTpo ? 'tpo' : null, i: inds };
    const bytes = new TextEncoder().encode(JSON.stringify(obj));
    let bin = ''; for (const b of bytes) bin += String.fromCharCode(b);
    return 'TQI1.' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  shareLink() { return location.origin + location.pathname + '#tpl=' + this.exportTemplate(); }
  /** Code oder Link → { name, chart, list } */
  parseTemplate(code) {
    const m = /TQI1\.([A-Za-z0-9_-]+)/.exec(String(code || ''));
    if (!m) throw new Error('Kein gültiger Vorlagen-Code');
    let b = m[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b.length % 4) b += '=';
    const bin = atob(b), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const obj = JSON.parse(new TextDecoder().decode(bytes));
    if (!obj || !Array.isArray(obj.i)) throw new Error('Vorlagen-Code unvollständig');
    const list = obj.i.filter(x => TYPES[x.t]).map(x => ({ uid: U.uid(), type: x.t, visible: !!x.v, s: U.mergeDefaults(TYPES[x.t].defaults, x.s || {}), ...(x.vis ? { vis: x.vis } : {}) }));
    return { name: obj.n || 'Importierte Vorlage', chart: obj.c || null, list };
  }
  /** Importierte Vorlage übernehmen: in eine bestehende Vorlage (z. B. 'bild') oder als neue eigene Vorlage. */
  applyImported(imp, target) {
    const st = this.state;
    if (target === 'new') {
      st.userTpls ||= [];
      const t = { id: 'u' + U.uid(), name: imp.name, list: U.deepClone(imp.list), chart: imp.chart };
      st.userTpls.push(t);
      target = t.id;
    }
    st.tplState ||= {};
    if (st.template === target) st.template = null;
    st.tplState[target] = imp.list;
    this.applyTemplate(target);
  }

  templateName(key = this.state.template) {
    // Zelle der Ansicht „1 Chart groß“ (ab 1.9.21): sie nutzt die Vorlage „4 Charts“, heißt in der Leiste aber wie die Ansicht
    if (APP.big && key === this.state.template) { const v = Object.values(TPL_VIEWS).find(x => x.of === key); if (v) return v.name; }
    return (this.state.userTpls || []).find(t => t.id === key)?.name || TEMPLATES[key]?.name || 'Eigene Einstellungen';
  }
  // ---------------------------------------------------------------- Rückgängig / Wiederholen (Strg+Z / Strg+Y)
  _snap() { return JSON.stringify({ base: this.state.base, d: this.drawings?.items || [], i: this.state.indicators }); }
  /** Nach jeder Änderung an Zeichnungen oder Indikatoren aufrufen: alter Stand wandert auf den Rückgängig-Stapel. */
  recordHistory() {
    if (this._restoring) return;
    const now = this._snap();
    const h = (this.hist ||= { undo: [], redo: [], last: null });
    if (h.last && h.last !== now) {
      const prev = JSON.parse(h.last);
      if (prev.base === this.state.base) { h.undo.push(h.last); if (h.undo.length > 100) h.undo.shift(); h.redo = []; }
    }
    h.last = now;
  }
  undo(redo = false) {
    const h = this.hist;
    const from = redo ? h?.redo : h?.undo, to = redo ? h?.undo : h?.redo;
    if (!from?.length) { this.ui.toast(redo ? 'Nichts zum Wiederholen' : 'Nichts rückgängig zu machen', 'info', 1400); return; }
    const snap = from.pop();
    to.push(this._snap());
    const o = JSON.parse(snap);
    this._restoring = true;
    try {
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      if (!same(o.i, this.state.indicators)) {
        const keep = new Set(o.i.map(x => x.uid));
        for (const uid of [...this.panes.keys()]) if (!keep.has(uid)) this.removePane(uid);
        for (const x of o.i) { const cur = this.state.indicators.find(y => y.uid === x.uid); if (cur && TYPES[x.type]?.pane === 'own' && !same(cur.s, x.s)) this.removePane(x.uid); }
        this.state.indicators = o.i;
        this.afterIndicatorChange(true);
      }
      if (this.drawings && !same(o.d, this.drawings.items)) { this.drawings.items = o.d; this.drawings.sel = null; this.drawings._changed(true); }
    } finally { this._restoring = false; }
    h.last = this._snap();
    this.ui.toast(redo ? 'Wiederholt' : 'Rückgängig', 'info', 900);
  }
  /** Fokus: nur Kerzen (Indikatoren und Zeichnungen kurz ausblenden, ohne etwas zu ändern). */
  toggleFocus(force) {
    this.focus = force ?? !this.focus;
    document.body.classList.toggle('focus-mode', this.focus);
    this.recompute(true);
    this.drawings?._changed(false);
    this.ui.renderTopbar?.();
    this.ui.toast(this.focus ? 'Fokus: nur Kerzen (Alt+K zum Zurückschalten)' : 'Fokus aus', 'info', 1600);
  }
  afterIndicatorChange(needData = false) {
    this._syncDrawings();
    this._pushShared();
    this._save();
    this.recordHistory();
    this.syncBigTrades();
    this.ui.renderTopbar();
    this.ui.renderMobile();
    this.ui.renderLegend();
    this.recompute();
    if (needData) { this.ensureNeeds().then(() => this.refreshExt(true)); }
  }

  // ---------------------------------------------------------------- Symbol / Zeiteinheit
  /** Schlüssel für „Eigene Indikatoren je Symbol“: NQ & Co. über ATAS getrennt von den Coins (gleicher Name möglich). */
  _symKind(market) { return String(market || '').startsWith('atas') ? 'fut' : 'coin'; }
  /**
   * Eigene Indikatoren je Symbol (Standard an, abschaltbar im Vorlagen-Menü): beim Wechsel den Satz (Vorlage + Indikatoren
   * mit Einstellungen) des alten Symbols merken und den des neuen laden. Ein Symbol ohne eigenen Satz übernimmt beim ersten
   * Mal den aktuellen Satz, wenn es dieselbe Art ist (Coin → Coin); bei einer anderen Art (Coin ↔ NQ über ATAS) den zuletzt
   * benutzten Satz dieser Art, sonst deren Standard-Vorlage. Gibt true zurück, wenn der Satz gewechselt wurde.
   */
  _swapSymbolSet(base, market) {
    const st = this.state;
    if (!base) return false;
    // Zelle mit fester Vorlage (Layout „4 Zeiteinheiten“): Vorlage und Indikatoren bleiben bei jedem Symbol
    if (APP.init?.pin) return false;
    if (st.symMem === false) return this._swapKindSet(market);
    const kOld = this._symKind(st.market), kNew = this._symKind(market || st.market);
    const keyOld = kOld + ':' + st.base, keyNew = kNew + ':' + base;
    if (keyOld === keyNew) return false;
    const per = st.perSym = { ...(st.perSym || {}) };
    per[keyOld] = { tpl: st.template, ind: U.deepClone(st.indicators || []), ct: st.chartType, k: kOld, t: Date.now() };
    let next = per[keyNew];
    if (!next) {
      if (kNew === kOld) return false; // gleiche Art: aktueller Satz gilt erst einmal auch für das neue Symbol
      next = Object.values(per).filter(v => v && v.k === kNew).sort((a, b) => b.t - a.t)[0];
      if (!next) {
        const key = kNew === 'fut' && TEMPLATES.nq ? 'nq' : 'bild';
        next = { tpl: key, ind: st.tplState?.[key] || this.templateIndicators(key) };
      }
    }
    const fix = (list) => (list || []).filter(x => TYPES[x.type]).map(x => ({ ...x, uid: x.uid || U.uid(), s: U.mergeDefaults(TYPES[x.type].defaults, x.s) }));
    for (const uid of [...this.panes.keys()]) this.removePane(uid);
    if (next.tpl !== undefined) st.template = next.tpl;
    st.indicators = fix(U.deepClone(next.ind));
    // Chart-Art des Symbols (z. B. Coins als TPO, NQ als Kerzen); TPO nutzt seine Buchstaben-Periode als Zeiteinheit
    const ct = next.ct;
    if (ct && ct !== st.chartType) {
      if (ct === 'tpo') { st.lastType = st.chartType; st.lastTf = st.tf; st.chartType = 'tpo'; if (st.tpo?.block) st.tf = st.tpo.block; }
      else if (st.chartType === 'tpo') { st.chartType = ct; if (st.lastTf) st.tf = st.lastTf; }
      else st.chartType = ct;
    }
    return true;
  }
  setSymbol(base, market) {
    this._swapSymbolSet(base, market);
    const patch = { base };
    if (market) patch.market = market;
    this.setState(patch, { reload: true });
    // Mehrfach-Layout: „Symbol koppeln“
    if (APP.embed && !this._symRemote) window.parent.postMessage({ type: 'tqi-sym', base, market: market || this.state.market }, location.origin);
    this._symRemote = false;
  }
  setTf(tf) {
    // (eine Zeiteinheit gewählt: Trend-Reversal-Kerzen sind damit aus – auch bei „1m“, als das der Chart so lange galt)
    const trev = this.state.trev?.on ? cleanTrev(this.state.trev) : null;
    if (tf === this.state.tf && !trev) return;
    const patch = { tf };
    if (trev) patch.trev = { ...trev, on: false };
    if (this.isTpo) {
      if (TPO_BLOCKS.includes(tf)) patch.tpo = { ...this.state.tpo, block: tf };
      else { patch.chartType = 'candles'; this.ui.toast('TPO gibt es mit 5, 15, 30 oder 60 Min. pro Buchstabe – zurück zu Kerzen', 'info', 3000); }
    }
    this.setState(patch, { reload: true });
  }
  /**
   * Trend-Reversal-Kerzen ein- oder umstellen (ab 1.9.21): par = { trend, rev, tick?, mins? } in Ticks; null = aus, zurück
   * zur Zeiteinheit von vorher. Der Chart gilt dabei als 1-Minuten-Chart (Indikatoren, Zoom), die Kerzen kommen aus den Trades.
   */
  setTrev(par) {
    const st = this.state, cur = cleanTrev(st.trev);
    if (!par) { if (cur.on) this.setState({ trev: { ...cur, on: false }, tf: cur.back || st.tf }, { reload: true }); return; }
    if (this.market.local) { this.ui.toast('Trend-Reversal-Kerzen gibt es für Coins (Börsen mit eigenen Trades), nicht für ' + this.market.ticker(st.base) + ' über ATAS', 'info', 4500); return; }
    if (this.replay?.on) this.replay.toggle();
    const next = cleanTrev({ ...cur, ...par, on: true, back: cur.on ? cur.back : st.tf });
    const patch = { trev: next, tf: TREV_TF };
    if (st.chartType === 'tpo') patch.chartType = st.lastType && st.lastType !== 'tpo' ? st.lastType : 'candles';
    if (cur.on && trevKey(cur) === trevKey(next) && st.tf === TREV_TF && !patch.chartType) return;
    this.setState(patch, { reload: true });
  }
  setChartType(t) {
    const wasTpo = this.isTpo;
    if (t === 'tpo' && !wasTpo) { this.state.lastType = this.state.chartType; this.state.lastTf = this.state.tf; }
    this.state.chartType = t;
    this._save();
    // TPO nutzt immer die eingestellte TPO-Periode (Standard 30 Min. wie ATAS)
    if (t === 'tpo' && this.state.tf !== this.state.tpo.block) { this.state.tf = this.state.tpo.block; this._save(); this.ui.renderAll(); this.loadSymbol(); return; }
    this.view = this.makeView(); this.makeMainSeries(); this.applySpacing(); this.ui.renderAll();
    if (t === 'tpo' || wasTpo) this.recompute(true);
  }
  /** Big Trades: Historie/Live nur, wenn der Indikator da ist; anderes Symbol → neu. */
  /** Orderbuch der Börse mitschreiben, solange die Heatmap im Chart eines Coins sichtbar ist. */
  syncCoinHeat() {
    const on = !this.market.local && this.market.dom && !this.replay?.on && this.state.indicators.some(x => x.type === 'liqheat' && x.visible && this.visOnTf(x));
    if (on) this.coinHeat.start(this.state.market, this.state.base);
    else if (this.coinHeat.key) this.coinHeat.stop();
    this.ui?.syncBookCol?.();   // Orderbuch-Spalte neben der Preisachse (gleiche Bedingung, eigene Einstellung)
  }
  syncBigTrades() {
    this.syncCoinHeat();
    const ind = this.state.indicators.find(x => x.type === 'bigtrades' && x.visible);
    // Footprint (und Absorption ohne Kaufvolumen in den Kerzen) brauchen alle Trades
    // (Trend-Reversal-Kerzen tragen ihre Footprint-Zellen selbst: dafür muss die Trade-Historie nicht noch einmal laden)
    const trev = !!this.chartStore?.isTrev;
    const fpOn = (!trev && this.fpAutoOn()) || this.state.indicators.some(x => x.visible && ((x.type === 'footprint' && !trev) || TAPE_TYPES.includes(x.type) || (x.type === 'absorption' && !Number.isFinite(this.bars[this.bars.length - 1]?.bv))));
    const key = `${this.state.market}|${this.state.base}`;
    if ((ind || fpOn) && this.bars.length) {
      // merken ab einem Viertel der kleinsten Auto-Schwelle (Schwach) bzw. der halben festen Mindestgröße
      const px = this.bars[this.bars.length - 1].c, amv = this.avgMinVol();
      const keep = ind ? Math.min(amv ? BT_AUTO.weak * amv * px / 4 : this.autoBigUsd() / 8, ind.s.auto ? Infinity : (+ind.s.minVol || 0) * px / 2 || Infinity) : this.autoBigUsd() / 4;
      this.bt.start(this.state.market, this.state.base, keep, px);
      this.bt.footprint(fpOn);
      this._btWant(this.chart.timeScale().getVisibleLogicalRange());
    } else if (this.bt.active && this.bt.key !== key) this.bt.stop();
    else if (this.bt.fp && !fpOn) this.bt.footprint(false);
    if (!this.state.indicators.some(x => x.type === 'footprint' && x.visible) && !this.fpAutoOn()) this._fpWin = null;
  }
  /**
   * Der Trade-Historie sagen, was gebraucht wird: zusammenhängend zurück bis zur ersten sichtbaren Kerze (höchstens die
   * Stunden von Big Trades / Speed of Tape) – und, wenn der Footprint gerade gezeichnet wird, den sichtbaren Bereich
   * selbst, auch weit zurück (höchstens die Stunden des Footprints).
   */
  _btWant(r) {
    const n = this.bars.length;
    if (!n || !this.bt.active) return;
    const i0 = r ? Math.max(0, Math.min(n - 1, Math.floor(r.from))) : Math.max(0, n - 100);
    const h = this.btHours();
    let win = null;
    if (r && h.fp > 0 && this.fpDrawn()) {
      const i1 = Math.max(i0, Math.min(n - 1, Math.ceil(r.to)));
      // dazu links eine halbe Bildbreite Vorrat (das Sichtbare kommt zuerst); höchstens 600 Kerzen auf einmal –
      // weiter herausgezoomt wird der Footprint ohnehin nicht gezeichnet
      const a = Math.max(0, i0 - Math.ceil((i1 - i0) / 2), i1 - 600);
      win = [this.bars[a].t, this.bars[i1].t + U.tfMs(this.state.tf)];
    }
    this.bt.want(this.bars[i0].t, h.other, win, h.fp);
  }
  /** Stunden Historie: other = Big Trades / Speed of Tape (zusammenhängend ab jetzt), fp = Footprint (so weit zurück darf der sichtbare Bereich geladen werden). */
  btHours() {
    let other = 0, fp = 0;
    for (const x of this.state.indicators) {
      if (!x.visible) continue;
      if (x.type === 'footprint') fp = Math.max(fp, +x.s.hours || 0);
      else if (x.type === 'bigtrades' || TAPE_TYPES.includes(x.type)) other = Math.max(other, +x.s.hours || (TAPE_TYPES.includes(x.type) ? 2 : 0));
    }
    if (this.fpAutoOn()) fp = Math.max(fp, +this._fpAutoSettings().hours || 2);
    if (this.chartStore?.isTrev) fp = 0;
    return { other, fp };
  }
  /** Wird der Footprint gerade gezeichnet (Indikator sichtbar bzw. automatisch beim Hineinzoomen, und weit genug hineingezoomt)? */
  fpDrawn() {
    if (!this.chart || this.isTpo) return false;
    const x = this.state.indicators.find(i => i.type === 'footprint' && i.visible && this.visOnTf(i));
    if (!x && !this.fpAutoOn()) return false;
    const s = x ? x.s : this._fpAutoSettings();
    if (U.tfMs(this.state.tf) > U.tfMs(s.maxTf || '1h')) return false;
    return (this.chart.timeScale().options().barSpacing || 0) >= (s.minSpacing || 34);
  }
  // ---------------------------------------------------------------- Footprint beim Reinzoomen (wie ATAS)
  /** Einstellungen dafür: der Footprint aus der Liste (auch ausgeblendet), sonst die eigenen Standardwerte bzw. die Werkseinstellung. */
  _fpAutoSettings() {
    const x = this.state.indicators.find(i => i.type === 'footprint');
    return x ? x.s : U.mergeDefaults(TYPES.footprint.defaults, this.state.myDefaults?.footprint || {});
  }
  /**
   * true, wenn der Footprint von allein gezeigt wird: Schalter an (Chart-Einstellungen), Kerzenchart bis zur höchsten
   * Footprint-Zeiteinheit, weit genug hineingezoomt und kein sichtbarer Footprint-Indikator, der ohnehin zeichnet.
   */
  fpAutoOn() {
    const st = this.state;
    if (st.fpAuto === false || this.isTpo || this.focus || !this.chart || this.replay?.on) return false;
    if (!['candles', 'hollow', 'bars', 'ha'].includes(st.chartType)) return false;
    if (st.indicators.some(x => x.type === 'footprint' && x.visible && this.visOnTf(x))) return false;
    const s = this._fpAutoSettings();
    if (U.tfMs(st.tf) > U.tfMs(s.maxTf || '1h')) return false;
    const sp = this.chart.timeScale().options().barSpacing || 0;
    // an ab der Breite, ab der der Footprint zeichnet; erst etwas darunter wieder aus (kein Flackern an der Grenze)
    return sp >= (s.minSpacing || 34) - (this._fpAuto ? 4 : 0);
  }
  /** TPO-Knopf: TPO im Kerzenchart ein/aus. Im eigenen TPO-Chart: zurück zum vorherigen Charttyp und zur vorherigen Zeiteinheit. */
  toggleTpo() {
    if (!this.isTpo) {
      const ind = this.state.indicators.find(x => x.type === 'tpo');
      if (ind) this.toggleIndicator(ind.uid); else this.addIndicator('tpo');
      return;
    }
    const tf = this.state.lastTf;
    this.state.lastTf = null;
    const back = this.state.lastType && this.state.lastType !== 'tpo' ? this.state.lastType : 'candles';
    if (tf && tf !== this.state.tf) { this.state.chartType = back; this.state.tf = tf; this._save(); this.ui.renderAll(); this.loadSymbol(); }
    else this.setChartType(back);
  }
  get tpoOverlayOn() { return this.isTpo || this.state.indicators.some(x => x.type === 'tpo' && x.visible); }
  setTpo(patch) {
    const block = patch.block && patch.block !== this.state.tpo.block ? patch.block : null;
    this.state.tpo = { ...this.state.tpo, ...patch };
    this._save();
    if (block) { this.state.tf = block; this._save(); this.loadSymbol(); return; }
    this.recompute(true);
    this.ui.renderLegend();
  }
  /** Kerzenabstand: TPO braucht breite Spalten für die Buchstaben, rechts Platz bis Tagesende. */
  applySpacing() {
    const ts = this.chart.timeScale();
    if (this.isTpo) {
      const perDay = Math.round(U.DAY / this.tpoBlockMs);
      const last = this.bars[this.bars.length - 1];
      const sx = last ? this.sess.last(last.t) : null;
      const s0 = sx ? sx[0] : (last ? U.periodStart(last.t, 'day', this.offset) : 0);
      const done = last ? Math.floor((last.t - s0) / this.tpoBlockMs) + 1 : 0;
      ts.applyOptions({ barSpacing: this.ui.mobile ? 7 : 10, rightOffset: Math.max(6, Math.min(perDay + 2, perDay - done + 3)), minBarSpacing: 0.5 });
      // Ansicht: aktuelle Session ganz (Desktop zusätzlich die vorherige)
      if (last) {
        const start = U.lowerBound(this.bars, s0);
        requestAnimationFrame(() => ts.setVisibleLogicalRange({ from: start - (this.ui.mobile ? 1.5 : perDay + 1), to: start + perDay + 1.5 }));
      }
    } else if (APP.init?.sp > 0) ts.applyOptions({ barSpacing: Math.min(200, APP.init.sp), rightOffset: 4 });   // Footprint-Zelle: hineingezoomt starten
    // Vorlage mit fertiger Ansicht („Footprint weiß“): auch nach Coin- oder Zeiteinheit-Wechsel hineingezoomt, sonst wäre der Footprint weg
    else if (this._tplZoom()) ts.applyOptions(this._tplZoom());
    else ts.applyOptions({ barSpacing: 7, rightOffset: 12 });
    // gerade geladenes Layout: sein Zoom gilt einmal (Kerzenabstand wie beim Speichern)
    if (this._layoutSp > 0 && !this.isTpo) { ts.applyOptions({ barSpacing: this._layoutSp }); this._layoutSp = 0; }
  }
  setTheme(theme) { this.state.theme = theme; this._save(); this.applyTheme(); this.ui.renderAll(); }

  /** Zeitraum-Knöpfe unten (wie TradingView: Zeitraum + passende Zeiteinheit). */
  async setRange(key) {
    const map = { '1D': ['1m', U.DAY], '5D': ['5m', 5 * U.DAY], '1M': ['30m', 30 * U.DAY], '3M': ['1h', 91 * U.DAY], '6M': ['2h', 182 * U.DAY], '1Y': ['1D', 365 * U.DAY], 'ALL': ['1W', 0] };
    const [tf, span] = map[key];
    if (tf !== this.state.tf) { this.state.tf = tf; this._save(); await this.loadSymbol(); }
    const now = Date.now();
    if (span) {
      await this.chartStore.ensureFrom(now - span);
      this.fullRender();
      const from = U.lowerBound(this.bars, now - span);
      this.chart.timeScale().setVisibleLogicalRange({ from, to: this.bars.length + 5 });
    } else this.chart.timeScale().fitContent();
  }

  screenshot() {
    const c = this.chart.takeScreenshot(true, false);
    const out = document.createElement('canvas');
    out.width = c.width; out.height = c.height + 44;
    const g = out.getContext('2d');
    g.fillStyle = this.theme.bg; g.fillRect(0, 0, out.width, out.height);
    g.drawImage(c, 0, 44);
    g.fillStyle = this.theme.text; g.font = '600 18px -apple-system, Segoe UI, Roboto, sans-serif';
    const last = this.bars[this.bars.length - 1];
    g.fillText(`${this.market.ticker(this.state.base)} · ${this.tf} · ${this.market.label}   ${last ? this.fmt(last.c) : ''}`, 14, 28);
    g.font = '13px -apple-system, Segoe UI, Roboto, sans-serif';
    g.textAlign = 'right';
    g.fillText(`TQI Charts · ${U.fmtDateTime(Date.now(), this.tz)}`, out.width - 14, 28);
    out.toBlob((b) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b);
      a.download = `TQI_${this.state.base}_${this.tf}_${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    });
  }

  _debounce(fn, ms) { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; }
}
