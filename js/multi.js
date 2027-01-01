// Mehrere Charts (wie TradingView-Layouts): 2 nebeneinander, 2 übereinander oder 4. Jede Zelle ist ein eigenes
// TQI Charts (Rahmen) mit eigener Zeiteinheit und eigenen Indikatoren. Zelle 1 = dein normaler Chart.
// Fadenkreuz und Symbol lassen sich zwischen den Zellen koppeln (postMessage über diese Seite); ab 1.9.12 bleibt das
// Fadenkreuz ohne den Schalter im eigenen Chart.
// Zeichnungen sind je Zelle getrennt; „Zeichnungen koppeln“ legt sie wieder in einen gemeinsamen Speicher je Coin
// (im Layout „4 Zeiteinheiten“ ab 1.9.13 von Anfang an). Ab 1.9.14 hat dieses Layout eigene Einzeichnungen, getrennt
// vom normalen Chart (Vorlage „4 Charts“), übernimmt das Design des normalen Charts und gibt beim Verlassen seinen Coin zurück.
// Ab 1.9.15: Ansicht „Ausführung“ (Delta-Kerzen 30 Min. · Heatmap · Orderbuch · Tape, oben der nächste Alarm), die Felder
// lassen sich an den Trennern in der Größe ziehen, und das Layout lässt sich speichern wie bei TradingView (Speichern
// überschreibt das offene Layout, Speichern unter, Umbenennen, auf Wunsch von allein).
// Ab 1.9.16: die „Ausführung“ gibt es auch in den „4 Charts“ – als Spalte rechts neben den vier Charts (Schalter in der
// Leiste), am Handy als Knopf neben 30m · 1h · 4h · 1D.
import { ICON, coinBadge } from './icons.js';
import { storage, fmtPrice, nf, escapeHtml as esc } from './util.js';
import { ringBell } from './alarmbell.js';
import { MARKETS } from './exchanges.js';
import { APP, EX_SLOTS } from './config.js';
import { allAlerts } from './alertwatch.js';
import { lineAt } from './linealarm.js';
import { LAYOUTS_KEY, slotKey, layoutSlots, listLayouts, layoutInfo, snapshotLayout, saveLayout, deleteLayout, loadLayout, activeLayout, renameLayout, layoutPending } from './layouts.js';

export const LAYOUTS = [['2h', '2 nebeneinander', 2, 1], ['2v', '2 übereinander', 1, 2], ['3', '3 (1 groß + 2)', 2, 2], ['4', '4 (2 × 2)', 2, 2], ['mtf', '4 Zeiteinheiten: 30 Min. · 1 Std. · 4 Std. · 1 Tag – VWAP je Chart eine Stufe höher', 2, 2], ['ex', 'Ausführung: Delta-Kerzen 30 Min. · Heatmap · Orderbuch · Tape – oben dein nächster Alarm', 2, 1], ['cf', 'Coin-Orderflow: Chart mit deinen Leveln · Tape + Orderbuch · Footprint wie ATAS', 2, 2], ['of', 'Orderflow wie ATAS: Heatmap · Footprint · Orderbuch + Tape', 2, 2], ['of4', 'Chart + Orderflow: Chart · Heatmap · Footprint · Orderbuch + Tape', 2, 2]];
/**
 * Coin-Orderflow (ab 1.9.6): links groß dein normaler Chart, rechts oben Tape + Orderbuch der Börse, rechts unten ein
 * Footprint-Chart wie ATAS (1 Min., hineingezoomt). Die beiden rechten Felder folgen immer dem Coin des großen Charts.
 */
const cfCells = (b, m, theme, third = 'fp') => ({
  src: ['index.html?slot=1&embed=1', `index.html?view=flow&embed=1&m=${encodeURIComponent(m)}&b=${encodeURIComponent(b)}`,
    third === 'heat'
      // Heatmap: Orderbuch der Börse hinter den Kerzen (eigener Speicher 9, Vorlage „Heatmap für Coins“)
      ? `index.html?slot=9&embed=1&tpl=coinheat&tf=1m&m=${encodeURIComponent(m)}&b=${encodeURIComponent(b)}`
      : `index.html?slot=8&embed=1&tpl=atasfp&th=${theme === 'light' ? 'light' : 'dark'}&tf=1m&sp=64&m=${encodeURIComponent(m)}&b=${encodeURIComponent(b)}`],
  titles: ['Chart', 'Tape und Orderbuch', third === 'heat' ? 'Heatmap' : 'Footprint'],
});
/**
 * 4 Zeiteinheiten (ab 1.9.12): derselbe Coin in 30 Min., 1 Std., 4 Std. und 1 Tag. Eigene Speicher 21 … 24 (das Layout
 * „2 × 2“ mit seinen Coins bleibt, wie es ist), Vorlage „4 Zeiteinheiten“: der zeitbasierte VWAP geht je Chart eine Stufe
 * höher (Woche · Monat · Quartal · Jahr). pin = die Vorlage bleibt beim Coin-Wechsel. Ein Coin-Wechsel gilt hier für alle vier.
 */
export const MTF_TFS = ['30m', '1h', '4h', '1D'];
/** Handy oder schmales Fenster: dort zeigen die „4 Charts“ von sich aus einen Chart in voller Größe mit vier Knöpfen. */
export const MTF_PHONE_Q = '(max-width: 900px), (max-height: 500px) and (max-width: 1000px)';
/**
 * coin = Coin, mit dem eine Zelle startet, die noch nie offen war (sonst der des normalen Charts).
 * big = Ansicht „1 Chart groß“ (ab 1.9.21): one=1 in der Adresse sagt es der Zelle (Menü „Vorlagen“).
 */
const mtfCells = (coin, big = false) => ({
  src: MTF_TFS.map((tf, i) => `index.html?slot=${21 + i}&embed=1&tpl=mtf&pin=1&tf=${tf}${big ? '&one=1' : ''}${coin && coin.base && coin.market ? `&m=${encodeURIComponent(coin.market)}&b=${encodeURIComponent(coin.base)}` : ''}`),
  titles: ['30 Minuten', '1 Stunde', '4 Stunden', '1 Tag'],
});
/**
 * Ausführung (ab 1.9.15): links Delta-Kerzen 30 Min. (Speicher 27, Vorlage „ex“), rechts die Heatmap mit Orderbuch-Spalte
 * und Tape (Speicher 28, Vorlage „exheat“). Beide Zellen zeigen denselben Coin und die Einzeichnungen des normalen Charts.
 * host = 'mtf' (ab 1.9.16): dieselben zwei Zellen als Spalte neben den „4 Charts“ – dort zeigen sie die Einzeichnungen
 * dieser Ansicht (in=mtf in der Adresse sagt es der Zelle).
 */
const exCells = (coin, host) => {
  const q = (coin && coin.base && coin.market ? `&m=${encodeURIComponent(coin.market)}&b=${encodeURIComponent(coin.base)}` : '') + (host ? '&in=' + host : '');
  return {
    src: [`index.html?slot=${EX_SLOTS.fp}&embed=1&tpl=ex&pin=1&tf=30m${q}`, `index.html?slot=${EX_SLOTS.heat}&embed=1&tpl=exheat&pin=1&tf=1m${q}`],
    titles: ['Delta-Kerzen', 'Heatmap, Orderbuch und Tape'],
  };
};
/** Coin für die Ansicht „Ausführung“: nur Börsen mit eigenen Daten (nicht NQ über ATAS). */
const exCoinOk = (c) => !!(c && c.base && /^[A-Za-z0-9@._:/-]{1,24}$/.test(c.base) && MARKETS[c.market] && !MARKETS[c.market].local);
/**
 * Coin, den die Ausführung für den Coin c der „4 Charts“ zeigen kann – oder null (NQ über ATAS: dafür gibt es keine
 * Börsen-Daten). Nennt c keine Börse, gilt die des normalen Charts (main), sonst Binance Perp.
 */
export const exCoinFor = (c, main) => {
  if (!c || !c.base) return null;
  // (ATAS-Märkte am Namen erkennen: auf der öffentlichen Seite stehen sie gar nicht in der Liste der Börsen)
  if (c.market && (String(c.market).startsWith('atas') || (MARKETS[c.market] && MARKETS[c.market].local))) return null;
  const x = { base: c.base, market: c.market && MARKETS[c.market] ? c.market : (exCoinOk(main) ? main.market : 'binance-perp') };
  return exCoinOk(x) ? x : null;
};
const TF_TXT = { '1m': '1 Min.', '3m': '3 Min.', '5m': '5 Min.', '15m': '15 Min.', '30m': '30 Min.', '1h': '1 Std.', '2h': '2 Std.', '4h': '4 Std.', '6h': '6 Std.', '12h': '12 Std.', '1D': '1 Tag', '1W': '1 Woche', '1M': '1 Monat' };
/** Zellen des Orderflow-Layouts (eigener Speicher je Zelle, beim ersten Öffnen mit passender Vorlage). */
const OF_CELLS = (sym) => [
  `index.html?slot=5&embed=1&tpl=ofheat&tf=1m&m=atas-cme&b=${sym}`,
  `index.html?slot=6&embed=1&tpl=offoot&tf=5m&m=atas-cme&b=${sym}`,
  'index.html?view=tape&embed=1',
];
const OF_TITLES = ['Heatmap', 'Footprint', 'Orderbuch und Smart Tape'];
/** Orderflow-Layouts: Zellen und Namen (of4 = zusätzlich ein NQ-Chart mit Options-Leveln oben links). */
const ofCells = (k, sym) => k === 'of4'
  ? { src: [`index.html?slot=7&embed=1&tpl=nq&tf=5m&m=atas-cme&b=${sym}`, ...OF_CELLS(sym)], titles: ['Chart', ...OF_TITLES] }
  : { src: OF_CELLS(sym), titles: OF_TITLES };

/**
 * Zweites Fenster auf dem anderen Bildschirm öffnen (Chrome/Edge: „Fensterverwaltung“ erlauben).
 * Ohne Erlaubnis öffnet es normal – dann mit Win + Umschalt + Pfeil auf den anderen Bildschirm schieben.
 */
export async function openOnOtherScreen(url, name) {
  let feat = 'popup=no';
  try {
    if ('getScreenDetails' in window) {
      const d = await window.getScreenDetails();
      const cur = d.currentScreen, other = d.screens.find(x => x !== cur && (x.availLeft !== cur.availLeft || x.availTop !== cur.availTop));
      if (other) feat = `left=${other.availLeft},top=${other.availTop},width=${other.availWidth},height=${other.availHeight}`;
    }
  } catch { /* nicht erlaubt: normal öffnen */ }
  const w = window.open(url, name, feat);
  return { ok: !!w, placed: feat !== 'popup=no' };
}
const KEY = 'tqi-charts:multi';
/** Adresse eines Layouts. „4 Zeiteinheiten“ und „Ausführung“ nehmen den Coin des Charts mit, von dem man kommt (st = dessen Stand). */
export const layoutUrl = (lay, st, view = null) => '?multi=' + lay
  // „4 Charts“ (ab 1.9.21): one = 1 „1 Chart groß“ (tab = welcher der vier, 0 … 3) bzw. 0 = alle vier; ohne Angabe gilt die zuletzt gewählte Ansicht
  + (lay === 'mtf' && view && (view.one === 0 || view.one === 1) ? '&one=' + view.one + (view.one === 1 && Number.isInteger(view.tab) && view.tab >= 0 && view.tab <= 3 ? '&tab=' + view.tab : '') : '')
  + ((lay === 'mtf' || lay === 'ex') && st && st.base ? `&b=${encodeURIComponent(st.base)}&m=${encodeURIComponent(st.market || '')}` : '');
/**
 * Adresse des einzelnen Charts beim Verlassen der „4 Charts“ (ab 1.9.14): der Coin geht mit (c = { base, market }), auf
 * Wunsch auch die Vorlage, die in einem der vier Charts gewählt wurde – überall derselbe Chart, wie bei TradingView.
 */
export const chartUrl = (c, tpl) => {
  const q = [];
  if (c && c.base) { q.push('b=' + encodeURIComponent(c.base)); if (c.market) q.push('m=' + encodeURIComponent(c.market)); }
  if (tpl) q.push('tpl=' + encodeURIComponent(tpl));
  return './' + (q.length ? '?' + q.join('&') : '');
};
const MTF_SLOTS = [21, 22, 23, 24];
const DRAW = 'tqi-charts:draw:';
/** Speicher der Einzeichnungen des Layouts „4 Zeiteinheiten“ je Coin (= TPL_DRAW.mtf in config.js): getrennt vom normalen Chart. */
const MTF_STORE = 's25:';
/**
 * Layout „4 Zeiteinheiten“: Coin einer Zelle vorgeben, bevor sie lädt (Coin des Charts, von dem man kommt, bzw. der Coin
 * der anderen Zellen). Die Zelle hat eine feste Vorlage, ein Symbolwechsel ändert dort nur Coin und Börse – deshalb reicht
 * es, beides in ihrem gespeicherten Stand einzutragen. Eine Zelle, die noch nie offen war, bekommt den Coin über ihre Adresse.
 */
export function presetCoin(n, coin) {
  const st = storage.get(slotKey(n), null);
  if (!st || !coin || !coin.base) return;
  const market = coin.market || st.market;
  if (st.base !== coin.base || st.market !== market) storage.set(slotKey(n), { ...st, base: coin.base, market });
}
/**
 * Layout „4 Zeiteinheiten“ mit gekoppelten Zeichnungen (ab 1.9.13 von Anfang an): was nur in einer der vier Zellen liegt,
 * in den gemeinsamen Speicher des Layouts übernehmen (nichts geht verloren) und die Zellen-Speicher leeren – so bleibt
 * auch kein Alarm in einer alten Kopie zurück. Ab 1.9.14 ist das der eigene Speicher des Layouts, nicht mehr der des
 * normalen Charts (store = '' führt stattdessen in den normalen Chart zusammen – nur für die einmalige Umstellung).
 */
function mergeCellDrawings(store = MTF_STORE) {
  const keys = [];
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && /^tqi-charts:draw:s2[1-4]:/.test(k)) keys.push(k); } } catch { return; }
  for (const k of keys) {
    const own = storage.get(k, null), sharedKey = DRAW + store + k.replace(/^tqi-charts:draw:s\d+:/, '');
    if (Array.isArray(own) && own.length) {
      const shared = storage.get(sharedKey, []);
      const list = Array.isArray(shared) ? shared : [];
      const have = new Set(list.map(x => x && x.id));
      const add = own.filter(x => x && x.id && !have.has(x.id));
      if (add.length && !storage.set(sharedKey, [...list, ...add])) continue;   // Speicher voll: Zellen-Speicher behalten
    }
    storage.del(k);
  }
}

/**
 * Feld-Größen: c = Anteil der ersten Spalte (bei „1 groß + 2“ die des großen Charts), r = Anteil der oberen Zeile.
 * „4 Charts“ mit Ausführung (ab 1.9.16): x = Anteil der Ausführungs-Spalte an der ganzen Breite (c teilt dann nur den Rest
 * unter den Charts auf), xr = Anteil der Delta-Kerzen an der Höhe dieser Spalte.
 */
const clampF = (x) => Math.max(0.15, Math.min(0.85, x));
// (Vorgabe 30 %: bei Full HD werden die vier Charts und die zwei Zellen der Ausführung dann etwa gleich stark verkleinert)
const X_DEF = 0.3, clampX = (x) => Math.max(0.2, Math.min(0.7, x));
/** Ab dieser Fensterbreite ist die Ausführung neben den „4 Charts“ beim ersten Öffnen an (darunter wird alles zu klein). */
const EX_WIDE = 1800;
const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };

export function hostMulti(lay) {
  const L = LAYOUTS.find(x => x[0] === lay) || LAYOUTS[3];
  const cfg = { xhair: false, sym: false, draw: false, ...(storage.get(KEY, {}) || {}), lay: L[0] };
  // 1.9.5: jede Zelle behält ihr eigenes Symbol (HYPE, SEI, BTC, ENA gleichzeitig) – „Symbol koppeln“ einmal aus
  if (!cfg.v5) { cfg.sym = false; cfg.v5 = 1; }
  // 1.9.12: das Fadenkreuz bleibt im eigenen Chart – „Fadenkreuz koppeln“ einmal aus, auch in den gespeicherten Layouts
  // (dort stand es nur, weil es bisher von allein an war). Der Schalter bleibt und gilt danach wieder wie gewählt.
  if (!cfg.v12) {
    cfg.xhair = false; cfg.v12 = 1;
    const ls = listLayouts();
    if (ls.some(x => x.multi?.xhair)) storage.set(LAYOUTS_KEY, ls.map(x => (x.multi?.xhair ? { ...x, multi: { ...x.multi, xhair: false } } : x)));
  }
  const isOf = L[0] === 'of' || L[0] === 'of4';
  const isCf = L[0] === 'cf';
  const isMtf = L[0] === 'mtf';
  const isEx = L[0] === 'ex';
  // Handy oder schmales Fenster (ab 1.9.13): „4 Zeiteinheiten“ als ein Chart in voller Größe mit vier Knöpfen statt vier
  // winziger Charts. Die anderen drei Zellen laden erst beim ersten Antippen und bleiben danach offen.
  // (zweite Bedingung = Handy quer; ein breites, nur niedriges Fenster am PC bleibt bei den vier Charts)
  // „Ausführung“ (ab 1.9.15): dort drei Knöpfe – Delta-Kerzen · Heatmap · Tape. Beide Zellen laden gleich, damit die
  // Heatmap sofort mitschreibt und die Historie der Delta-Kerzen schon lädt.
  // „1 Chart groß“ (ab 1.9.21): dieselbe Ansicht am PC, wenn sie gewählt ist – one=1 / one=0 in der Adresse (Menü
  // „Vorlagen“, Knöpfe „1 Chart groß“ / „4 Charts“), sonst die zuletzt gewählte. tab = welcher der vier Charts offen ist.
  // Am PC laden die anderen drei kurz danach im Hintergrund, damit das Umschalten sofort geht.
  const phone = isMtf && matchMedia(MTF_PHONE_Q).matches;
  if (isMtf) {
    const q = new URLSearchParams(location.search), o = q.get('one'), t = q.get('tab');
    if (o === '1' || o === '0') cfg.mtfBig = o === '1';
    if (o === '1' && /^[0-3]$/.test(t || '')) { cfg.mtfTab = +t; cfg.mtfTabC = +t; }
    if (o != null || t != null) history.replaceState(null, '', location.pathname + '?multi=mtf' + (q.get('b') ? `&b=${encodeURIComponent(q.get('b'))}` + (q.get('m') ? `&m=${encodeURIComponent(q.get('m'))}` : '') : ''));
  }
  const big = isMtf && !phone && cfg.mtfBig === true;
  const one = phone || big
    || (isEx && matchMedia('(max-width: 1100px), (max-height: 500px) and (max-width: 1200px)').matches);
  // Ausführung in den „4 Charts“ (ab 1.9.16): rechts neben den vier Charts eine Spalte mit den beiden Zellen der Ansicht
  // „Ausführung“ – oben die Delta-Kerzen, unten Heatmap · Orderbuch · Tape. Gleicher Coin, Einzeichnungen der „4 Charts“.
  // Schalter in der Leiste; beim ersten Öffnen an, wenn das Fenster breit genug ist (Full HD und mehr). Am Handy gibt es
  // stattdessen einen Knopf neben 30m · 1h · 4h · 1D – dort laden die beiden Zellen erst beim ersten Antippen.
  if (isMtf && !one && typeof cfg.mtfEx !== 'boolean') cfg.mtfEx = window.innerWidth >= EX_WIDE;
  const withEx = isMtf && !one && cfg.mtfEx === true;
  // „Symbol koppeln“: im Layout „4 Zeiteinheiten“ ein eigener Schalter, anfangs an (derselbe Coin in allen vier Charts)
  const symKey = isMtf ? 'symMtf' : 'sym';
  if (isMtf && typeof cfg.symMtf !== 'boolean') cfg.symMtf = true;
  // „Zeichnungen koppeln“: dort ab 1.9.13 ebenfalls ein eigener Schalter, anfangs an (eine Linie aus dem 1D steht in allen vier)
  const drawKey = isMtf ? 'drawMtf' : 'draw';
  if (isMtf && typeof cfg.drawMtf !== 'boolean') cfg.drawMtf = true;
  const mainSt = storage.get('tqi-charts:v1', {}) || {};
  // „4 Zeiteinheiten“ öffnet mit dem Coin des Charts, von dem man kommt (?multi=mtf&b=…&m=…), sonst mit dem zuletzt im
  // Layout gewählten. Nur solange „Symbol koppeln“ an ist – sonst behält jede Zelle ihren eigenen Coin.
  let coin = null;
  if (isMtf) {
    const q = new URLSearchParams(location.search), b = q.get('b'), m = q.get('m');
    if (b) history.replaceState(null, '', location.pathname + '?multi=mtf');
    if (cfg.symMtf) {
      if (b && /^[A-Za-z0-9@._:/-]{1,24}$/.test(b) && (!m || /^[a-z0-9-]{1,32}$/.test(m))) cfg.mtfCoin = { base: b, market: m || '' };
      coin = cfg.mtfCoin && cfg.mtfCoin.base ? cfg.mtfCoin : null;
    } else delete cfg.mtfCoin;
  }
  // „Ausführung“ (ab 1.9.15): beide Zellen zeigen immer denselben Coin – den des Charts, von dem man kommt, sonst den
  // zuletzt dort gewählten, sonst den des normalen Charts. NQ über ATAS gibt es hier nicht (dann bleibt der letzte Coin).
  if (isEx) {
    const q = new URLSearchParams(location.search), b = q.get('b'), m = q.get('m');
    if (b) history.replaceState(null, '', location.pathname + '?multi=ex');
    const main = { base: mainSt.base, market: mainSt.market };
    const local = !!(m && (m.startsWith('atas') || (MARKETS[m] && MARKETS[m].local)));
    const want = b && !local ? { base: b, market: m && MARKETS[m] ? m : (exCoinOk(main) ? main.market : 'binance-perp') } : null;
    const c = exCoinOk(want) ? want : exCoinOk(cfg.exCoin) ? cfg.exCoin : exCoinOk(main) ? main : { base: 'BTC', market: 'binance-perp' };
    coin = cfg.exCoin = { base: c.base, market: c.market };
  }
  // 1.9.14: das Layout hat eigene Einzeichnungen, getrennt vom normalen Chart, und beginnt leer. Was bis dahin noch in einer
  // der vier Zellen lag (Stand 1.9.12: Kopie der Einzeichnungen des normalen Charts plus Eigenes), kommt einmal in den
  // normalen Chart – dorthin hat es 1.9.13 beim Öffnen ohnehin gelegt – und die Zellen-Speicher werden geleert.
  if (isMtf && !cfg.v14) { mergeCellDrawings(''); cfg.v14 = 1; }
  storage.set(KEY, cfg);
  if (isMtf && cfg.drawMtf) mergeCellDrawings();
  const n = L[0] === '3' || L[0] === 'of' || isCf ? 3 : L[2] * L[3];
  // 1.9.6: in den Layouts „1 groß + 2“ lässt sich die Seite tauschen (großer Chart rechts, die zwei Felder links)
  const canFlip = L[0] === '3' || isCf;
  let sym = 'NQ';
  try { const x = new XMLHttpRequest(); x.open('GET', '/api/status', false); x.send(); const j = JSON.parse(x.responseText); if (j && j.atas !== false && j.symbol) sym = j.symbol; } catch { /* nicht lokal */ }
  document.title = 'TQI Charts · ' + (isEx ? 'Ausführung' : big ? '1 Chart groß (30 Min. · 1 Std. · 4 Std. · 1 Tag)' : L[1]);
  document.body.className = 'multi-host';
  // Orderflow-Layout immer dunkel (wie ATAS / Bookmap), „Ausführung“ wie ihre Zellen (weißes Layout), sonst wie der Haupt-Chart
  const exTheme = () => ((storage.get(slotKey(EX_SLOTS.fp), null) || {}).theme === 'dark' ? 'dark' : 'light');
  try { const th = isOf ? 'dark' : isEx ? exTheme() : (mainSt.theme || 'light'); document.documentElement.dataset.theme = th; } catch { /* egal */ }
  // Coin-Orderflow: Coin des Haupt-Charts (steht der auf NQ über ATAS, starten die Coin-Felder mit BTC auf Binance Perp)
  const cur = String(mainSt.market || '').startsWith('atas') || !mainSt.base ? { base: 'BTC', market: 'binance-perp' } : { base: mainSt.base, market: mainSt.market || 'binance-perp' };
  const third = cfg.cf3 === 'heat' ? 'heat' : 'fp';
  // Handy-Ansicht der „4 Charts“: Knöpfe 0 … 3 = die vier Charts, ab 1.9.16 dazu 4 … 6 = Delta · Heatmap · Tape (Ausführung)
  // („1 Chart groß“ am PC kennt nur die vier Charts: die Ausführung ist dort ein Knopf zur eigenen Ansicht)
  const tab0 = !one ? -1 : isEx ? Math.max(0, Math.min(2, cfg.exTab | 0))
    : big ? Math.max(0, Math.min(3, (cfg.mtfTab >= 4 ? cfg.mtfTabC : cfg.mtfTab) | 0)) : Math.max(0, Math.min(6, cfg.mtfTab | 0));
  if (isMtf && coin) for (const [i, s] of MTF_SLOTS.entries()) if (!one || i === tab0) presetCoin(s, coin);
  // Coin der beiden Ausführungs-Zellen. In der Ansicht „Ausführung“ der dort gewählte; in den „4 Charts“ der Coin der vier
  // Charts – gibt es dafür keine Börsen-Daten (NQ über ATAS) oder ist „Symbol koppeln“ aus, der zuletzt dort gezeigte.
  const mainC = { base: mainSt.base, market: mainSt.market };
  const exPick = (c) => exCoinFor(c, mainC);
  let xCoin = isEx ? coin : null;
  if (isMtf) {
    xCoin = (cfg.symMtf ? exPick(coin) || exPick(storage.get(slotKey(MTF_SLOTS[0]), null)) : null)
      || (exCoinOk(cfg.exCoin) ? { base: cfg.exCoin.base, market: cfg.exCoin.market } : null) || exPick(mainC) || { base: 'BTC', market: 'binance-perp' };
  }
  if (withEx) { cfg.exCoin = { base: xCoin.base, market: xCoin.market }; storage.set(KEY, cfg); }
  if (isEx || withEx) for (const s of [EX_SLOTS.fp, EX_SLOTS.heat]) presetCoin(s, xCoin);
  const OC = isOf ? ofCells(L[0], sym) : isCf ? cfCells(cur.base, cur.market, mainSt.theme || 'light', third) : isMtf ? mtfCells(coin, big) : isEx ? exCells(coin) : null;
  const frameHtml = (i, src) => `<iframe title="${OC ? OC.titles[i] : 'Chart ' + (i + 1)}" src="${src || (OC ? OC.src[i] : `index.html?slot=${i + 1}&embed=1`)}"></iframe>`;
  const tabTf = (i) => ((storage.get(slotKey(MTF_SLOTS[i]), null) || {}).tf || MTF_TFS[i]);
  // (ab 1.9.21: mit Trend-Reversal-Kerzen steht dort „TR 120/80“)
  const exTf = () => { const s = storage.get(slotKey(EX_SLOTS.fp), null) || {}; return s.trev && s.trev.on === true ? `TR ${s.trev.trend}/${s.trev.rev}` : TF_TXT[s.tf || '30m'] || '30 Min.'; };
  const EX_SMALL = 'Bid × Ask je Preisstufe, Delta als Balken, unten Ask / Bid / Delta', EX_SMALL_V = 'als Profile, Werte in US-Dollar, POC je Kerze (wie WEB3 Vince)';
  // Umschalter in der Titelzeile der Delta-Kerzen (ab 1.9.21): Zeitkerzen · TR 120/80 · TR 96/64 und „Vince-Profil“
  const exKzHtml = `<span class="mh-kz" id="exKz"><span class="fv-seg" title="Kerzen dieser Zelle: Zeitkerzen oder Trend-Reversal-Kerzen ohne feste Dauer (wie ExoCharts „Trend Reversal“ und ATAS „RangeUS“). WEB3 Vince nimmt bei Bitcoin 120 zu 80 oder 96 zu 64. Eigene Größen: im Chart über das Menü der Zeiteinheiten."><button data-kz="tf">30 Min.</button><button data-kz="120/80">TR 120/80</button><button data-kz="96/64">TR 96/64</button></span><button class="mh-vince" data-kz="vince" title="Footprint wie WEB3 Vince zeigen: als Profile (Volumen-Balken je Preisstufe), Werte in US-Dollar, POC jeder Kerze. Noch einmal klicken: wieder deine Delta-Kerzen.">Vince-Profil</button></span>`;
  const brandOne = `<a class="brand" href="./" title="Zurück zu einem Chart">${ICON.candles}</a>`, closeOne = `<a class="tb" href="./" title="Zurück zu einem Chart">${ICON.close}</a>`;
  const grid = () => document.querySelector('.mh-grid');
  // Die beiden Zellen der „Ausführung“ mit ihrer Titelzeile. num = mit „1 · 2 · 3“ (eigene Ansicht); chip = die Alarm-Anzeige
  // steht in der Titelzeile der Delta-Kerzen (in den „4 Charts“ – dort ist die Leiste oben schon voll).
  const exCellHtml = (X, i0, num, chip) => `
      <div class="mh-cell ex" data-slot="${i0 + 1}" data-ex="fp"><div class="mh-cap"><span class="mh-cs"><b id="exCapA">${num ? '1 · ' : ''}Delta-Kerzen ${exTf()}</b><small id="exCapS">${EX_SMALL}</small></span>${exKzHtml}${chip ? '<button class="mh-chip none" id="exChip"></button>' : ''}</div><div class="mh-frame" data-min="780"><iframe title="${X.titles[0]}" src="${X.src[0]}"></iframe></div></div>
      <div class="mh-cell ex" data-slot="${i0 + 2}" data-ex="heat"><div class="mh-cap"><span class="mh-cs"><b>${num ? '2 · ' : ''}Heatmap</b><small>Orderbuch über die Zeit · Kreise = große Orders · unten Volumen, CVD</small></span><span class="mh-cs fix" id="exCapOb"><b>Orderbuch</b><small id="exCapBase"></small></span><span class="mh-cs fix" id="exCapTape"><b>${num ? '3 · ' : ''}Tape</b><small>jede Market-Order</small></span></div><div class="mh-frame" data-min="780"><iframe title="${X.titles[1]}" src="${X.src[1]}"></iframe></div></div>`;
  const X_TABS = ['Delta', 'Heatmap', 'Tape'], X_TIPS = ['Delta-Kerzen (Bid × Ask)', 'Orderbuch-Heatmap mit Orderbuch', 'Tape: jede Market-Order'];
  if (one && isEx) {
    document.body.innerHTML = `
    <header class="mh-bar one">${brandOne}
      <div class="mh-tabs">${X_TABS.map((t, i) => `<button class="tb mh-tab ${i === tab0 ? 'on' : ''}" data-tab="${i}" title="${X_TIPS[i]}">${t}</button>`).join('')}</div>
      <div class="grow"></div>${closeOne}
    </header>
    <button class="mh-alarm" id="exChip" hidden></button>
    <main class="mh-grid lay-ex one stack">${[0, 1].map(i => `<div class="mh-cell ${i === (tab0 ? 1 : 0) ? 'on' : ''}" data-slot="${i + 1}" data-noscale="1">${frameHtml(i)}</div>`).join('')}</main>`;
  } else if (one) {
    // (der Knopf rechts neben den Zeiteinheiten wechselt zur Ausführung und zurück; ihre Knöpfe und Zellen entstehen unten)
    const tabsHtml = `<div class="mh-tabs">${MTF_TFS.map((_, i) => `<button class="tb mh-tab ${i === tab0 ? 'on' : ''}" data-tab="${i}" title="${OC.titles[i]}">${big ? TF_TXT[tabTf(i)] || tabTf(i) : tabTf(i)}</button>`).join('')}</div>`;
    // „1 Chart groß“ am PC (ab 1.9.21): Schriftzug, die vier Knöpfe, daneben der Weg zu allen vier Charts und zur Ausführung.
    // Die Zellen liegen übereinander (stack) und behalten ihre Größe – so können die anderen drei im Hintergrund laden.
    document.body.innerHTML = big ? `
    <header class="mh-bar one sw big">
      <a class="brand" href="./" title="Zurück zum normalen Chart">${ICON.candles}<span>TQI <b>Charts</b></span></a>
      <span class="sep"></span>
      ${tabsHtml}
      <span class="sep"></span>
      <button class="tb ws" id="mhFour" title="Alle vier Charts nebeneinander zeigen (30 Min. · 1 Std. · 4 Std. · 1 Tag)">${layIcon('mtf')}<span>4 Charts</span></button>
      <button class="tb ws" id="mhExGo" title="Ansicht „Ausführung“ öffnen: Delta-Kerzen · Heatmap · Orderbuch · Tape – gleicher Coin">${layIcon('ex')}<span>Ausführung</span></button>
      <div class="grow"></div>
      <a class="tb" id="mhOne" href="./" title="Zurück zum normalen Chart">${ICON.close}<span>Normaler Chart</span></a>
    </header>
    <button class="mh-alarm" id="exChip" hidden></button>
    <main class="mh-grid lay-mtf one stack">${MTF_TFS.map((_, i) => `<div class="mh-cell ${i === tab0 ? 'on' : ''}" data-slot="${i + 1}" data-noscale="1">${i === tab0 ? frameHtml(i) : ''}</div>`).join('')}</main>` : `
    <header class="mh-bar one sw">${brandOne}
      ${tabsHtml}
      <button class="tb mh-swap" id="mhSwap" title="Ausführung: Delta-Kerzen · Heatmap · Tape (gleicher Coin)">${layIcon('ex')}</button>
      <div class="grow"></div>${closeOne}
    </header>
    <button class="mh-alarm" id="exChip" hidden></button>
    <main class="mh-grid lay-mtf one">${MTF_TFS.map((_, i) => `<div class="mh-cell ${i === tab0 ? 'on' : ''}" data-slot="${i + 1}" data-noscale="1">${i === tab0 ? frameHtml(i) : ''}</div>`).join('')}</main>`;
  } else {
    // „Ausführung“: statt der Schalter zum Koppeln (der Coin gilt immer für beide Zellen) stehen Coin und nächster Alarm in der Leiste
    const kop = isEx ? `<span class="mh-ex" id="exCoin"></span><button class="mh-chip none" id="exChip"></button>` : `
      <span class="mh-kop">Koppeln:</span>
      <label class="chk" title="Aus: das Fadenkreuz bleibt in dem Chart, über dem die Maus steht. An: es bewegt sich in allen Zellen mit."><input type="checkbox" data-c="xhair" ${cfg.xhair ? 'checked' : ''}><i></i><span>Fadenkreuz<em> koppeln</em></span></label>
      <label class="chk" title="Aus: jede Zelle zeigt ihr eigenes Symbol. An: ein Symbolwechsel gilt für alle Zellen."><input type="checkbox" data-c="${symKey}" ${cfg[symKey] ? 'checked' : ''}><i></i><span>Symbol<em> koppeln</em></span></label>
      <label class="chk" title="Aus: jede Zelle hat eigene Zeichnungen. An: alle Zellen zeigen dieselben Zeichnungen je Coin ${isMtf ? '(eigene dieses Layouts – die des normalen Charts bleiben draußen)' : '(dieselben wie im normalen Chart)'}."><input type="checkbox" data-c="${drawKey}" ${cfg[drawKey] ? 'checked' : ''}><i></i><span>Zeichnungen<em> koppeln</em></span></label>`;
    // „4 Charts“ mit Ausführung: die Spalte rechts ist ein eigenes Feld über beide Zeilen mit zwei Zellen darin
    const cells = isEx ? exCellHtml(OC, 0, true, false)
      : Array.from({ length: n }, (_, i) => `<div class="mh-cell" data-slot="${i + 1}" ${(isOf && i === n - 1) || (isCf && i === 1) ? 'data-noscale="1"' : ''}>${frameHtml(i)}</div>`).join('')
        + (withEx ? `<div class="mh-exwrap">${exCellHtml(exCells(xCoin, 'mtf'), n, false, true)}</div>` : '');
    const exTip = 'Ausführung neben den vier Charts ein- oder ausblenden: Delta-Kerzen 30 Min. · Heatmap · Orderbuch · Tape – gleicher Coin, gleiche Einzeichnungen';
    document.body.innerHTML = `
    <header class="mh-bar${isEx ? ' ex' : ''}">
      <a class="brand" href="./" title="Zurück zu einem Chart">${ICON.candles}<span>TQI <b>Charts</b></span></a>
      <span class="sep"></span>
      ${LAYOUTS.map(([k, l]) => `<button class="tb ${k === L[0] ? 'on' : ''}" data-lay="${k}" title="${l}">${layIcon(k)}</button>`).join('')}
      <button class="tb" id="mhWs" title="Workspace: Chart, Delta-Kerzen, Heatmap, TPO und Tape als Fenster frei anordnen, andocken und koppeln (wie MMT)">${layIcon('ws')}</button>
      ${canFlip ? `<button class="tb ${cfg.flip ? 'on' : ''}" id="mhFlip" title="Seiten tauschen: großer Chart rechts, die zwei kleinen Felder links (noch einmal klicken: wieder zurück)"><svg viewBox="0 0 28 28" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 10h17M18 6l4 4-4 4M23 18H6M10 14l-4 4 4 4"/></svg></button>` : ''}
      ${isCf ? `<span class="fv-seg mh-seg" title="Feld unten: Footprint wie ATAS oder Orderbuch-Heatmap (Buch der Börse, beginnt beim Öffnen)"><button data-cf3="fp" class="${third === 'fp' ? 'on' : ''}">Footprint</button><button data-cf3="heat" class="${third === 'heat' ? 'on' : ''}">Heatmap</button></span>` : ''}
      <span class="sep"></span>${kop}
      ${isMtf ? `<button class="tb ws ${withEx ? 'on' : ''}" id="mhEx" title="${exTip}">${layIcon('ex')}<span>Ausführung</span></button>` : ''}
      ${isMtf ? `<button class="tb ws" id="mhBig" title="Statt vier kleiner Charts einen großen zeigen – oben umschalten zwischen 30 Min. · 1 Std. · 4 Std. · 1 Tag (gleiche Charts, gleiche Einzeichnungen)">${layIcon('one')}<span>1 Chart groß</span></button>` : ''}
      <div class="grow"></div>
      <span class="muted" id="mhMsg"></span>
      <div class="mh-lay"><button class="tb ws" id="mhLay" title="Layout speichern und laden (wie bei TradingView)">${ICON.save}<span>Layouts</span></button><div class="menu mh-menu" id="mhLayMenu" hidden></div></div>
      <button class="tb ws" id="mhOpt" title="TQI Terminal (Options) auf dem anderen Bildschirm öffnen">${ICON.grid}<span>Options auf 2. Bildschirm</span></button>
      <a class="tb" id="mhOne" href="./" title="Zurück zu einem Chart">${ICON.close}<span>Ein Chart</span></a>
    </header>
    <main class="mh-grid lay-${L[0]}${canFlip && cfg.flip ? ' flip' : ''}${withEx ? ' withex' : ''}">${cells}</main>`;
  }
  const frames = () => [...document.querySelectorAll('.mh-cell iframe')];
  // Zellen der Ausführung (Speicher 27 / 28) unter den Rahmen finden – in den „4 Charts“ stehen sie hinter den vier Charts
  const slotOf = (f) => { try { return +(new URL(f.src, location.href).searchParams.get('slot') || 0); } catch { return 0; } };
  const exFrame = (k) => frames().find(f => slotOf(f) === EX_SLOTS[k]) || null;
  const isExWin = (w) => !!w && (exFrame('fp')?.contentWindow === w || exFrame('heat')?.contentWindow === w);
  const exWrap = () => document.querySelector('.mh-exwrap');
  // ---------------------------------------------------------------- Größen der Felder (ab 1.9.15): Trenner ziehen
  const hasC = !one && L[2] > 1, hasR = !one && L[3] > 1;
  // erstes Feld über beide Zeilen („1 groß + 2“): der waagerechte Trenner liegt nur in der anderen Spalte
  const span1 = L[0] === '3' || isCf || L[0] === 'of';
  const sizes = () => (cfg.sz && typeof cfg.sz === 'object' && cfg.sz[L[0]] && typeof cfg.sz[L[0]] === 'object' ? cfg.sz[L[0]] : {});
  const applySizes = () => {
    if (one) return;
    const g = grid(), z = sizes(), flip = canFlip && cfg.flip;
    const c = hasC && +z.c > 0 ? clampF(+z.c) : null, r = hasR && +z.r > 0 ? clampF(+z.r) : null;
    const fr = (a) => `minmax(0, ${+a.toFixed(4)}fr)`;
    if (withEx) {
      // drei Spalten: die Ausführung bekommt ihren Anteil x, die zwei Spalten der Charts teilen sich den Rest
      const x = +z.x > 0 ? clampX(+z.x) : X_DEF, cc = c == null ? 0.5 : c, xr = +z.xr > 0 ? clampF(+z.xr) : null;
      g.style.gridTemplateColumns = `${fr(cc * (1 - x))} ${fr((1 - cc) * (1 - x))} ${fr(x)}`;
      exWrap().style.gridTemplateRows = xr == null ? '' : `${fr(xr)} ${fr(1 - xr)}`;
    } else g.style.gridTemplateColumns = c == null ? '' : (flip ? `${fr(1 - c)} ${fr(c)}` : `${fr(c)} ${fr(1 - c)}`);
    g.style.gridTemplateRows = r == null ? '' : `${fr(r)} ${fr(1 - r)}`;
  };
  const TIP = 'Ziehen: Felder größer oder kleiner · Doppelklick: zurück zur Vorgabe';
  const splitV = hasC ? el(`<div class="mh-split v" data-split="c" title="${TIP}"></div>`) : null;
  const splitH = hasR ? el(`<div class="mh-split h" data-split="r" title="${TIP}"></div>`) : null;
  // „4 Charts“ mit Ausführung: Trenner zwischen den Charts und der Spalte, und in der Spalte zwischen ihren zwei Zellen
  const splitX = withEx ? el(`<div class="mh-split v" data-split="x" title="${TIP}"></div>`) : null;
  const splitXR = withEx ? el(`<div class="mh-split h" data-split="xr" title="${TIP}"></div>`) : null;
  const placeSplits = () => {
    if (one || (!splitV && !splitH)) return;
    const cs = getComputedStyle(grid()), gap = parseFloat(cs.columnGap) || 0;
    const cols = cs.gridTemplateColumns.split(' ').map(parseFloat).filter(Number.isFinite), rows = cs.gridTemplateRows.split(' ').map(parseFloat).filter(Number.isFinite);
    const nc = withEx ? 3 : 2;
    if (splitV) { splitV.hidden = cols.length !== nc; if (cols.length === nc) splitV.style.left = (cols[0] + gap / 2) + 'px'; }
    if (splitX) { splitX.hidden = cols.length !== 3; if (cols.length === 3) splitX.style.left = (cols[0] + gap + cols[1] + gap / 2) + 'px'; }
    if (splitH) {
      splitH.hidden = rows.length !== 2;
      if (rows.length === 2) {
        splitH.style.top = (rows[0] + gap / 2) + 'px';
        const flip = canFlip && cfg.flip;
        // mit Ausführung reicht der waagerechte Trenner nur über die Charts – die Spalte daneben teilt sich selbst
        if (withEx && cols.length === 3) { splitH.style.left = '0'; splitH.style.width = (cols[0] + gap + cols[1]) + 'px'; }
        else if (span1 && cols.length === 2) { splitH.style.left = (flip ? 0 : cols[0] + gap) + 'px'; splitH.style.width = (flip ? cols[0] : cols[1]) + 'px'; }
        else { splitH.style.left = '0'; splitH.style.width = '100%'; }
      }
    }
    if (splitXR) {
      const ws = getComputedStyle(exWrap()), wr = ws.gridTemplateRows.split(' ').map(parseFloat).filter(Number.isFinite);
      splitXR.hidden = wr.length !== 2;
      if (wr.length === 2) splitXR.style.top = (wr[0] + (parseFloat(ws.rowGap) || 0) / 2) + 'px';
    }
  };
  // Titelzeile der Heatmap-Zelle („Ausführung“): „Orderbuch“ und „Tape“ stehen genau über ihrer Spalte in der Zelle
  const capFit = () => {
    const f = exFrame('heat'), ob = document.getElementById('exCapOb'), tp = document.getElementById('exCapTape');
    if (!f || !ob || !tp) return;
    let wo = 140, wt = 300, s = 1;
    try {
      const c = f.parentElement; s = Math.min(1, c.clientWidth / (+c.dataset.min || 900));
      const d = f.contentDocument, o = d && d.getElementById('obcol'), r = d && d.getElementById('right');
      if (d && d.body && d.body.classList.contains('ex-cell')) { wo = o && !o.hidden ? o.getBoundingClientRect().width : 0; wt = r ? r.getBoundingClientRect().width : 0; }
    } catch { /* Zelle lädt noch */ }
    const set = (e, w) => { const v = w > 0 ? Math.round(w * s) + 'px' : ''; if (e.style.width !== v) e.style.width = v; if (e.hidden !== !(w > 0)) e.hidden = !(w > 0); };
    set(ob, wo); set(tp, wt);
  };
  // Desktop-Ansicht auch in schmalen Zellen: Rahmen breiter rendern und verkleinern
  const fit = () => {
    for (const f of frames()) {
      const c = f.parentElement, w = c.clientWidth, h = c.clientHeight;
      if (!w || !h) continue;   // Zelle gerade nicht zu sehen (Handy-Ansicht): Größe behalten
      const s = c.dataset.noscale ? 1 : Math.min(1, w / (+c.dataset.min || 900));
      f.style.width = (w / s) + 'px'; f.style.height = (h / s) + 'px';
      f.style.transform = s < 1 ? `scale(${s})` : '';
    }
    if ((isEx || withEx) && !one) capFit();
    placeSplits();
  };
  applySizes();
  if (splitV) grid().appendChild(splitV);
  if (splitH) grid().appendChild(splitH);
  if (splitX) grid().appendChild(splitX);
  if (splitXR) exWrap().appendChild(splitXR);
  new ResizeObserver(fit).observe(grid());
  fit();
  let autoSoon = () => {};   // „Automatisch speichern“ (unten, nur mit der vollen Leiste)
  let fitBar = () => {};     // Leiste an die Breite anpassen (unten, nur mit der vollen Leiste)
  let fitQueued = false;
  const fitSoon = () => { if (fitQueued) return; fitQueued = true; requestAnimationFrame(() => { fitQueued = false; fit(); }); };
  for (const [h, axis] of [[splitV, 'c'], [splitH, 'r'], [splitX, 'x'], [splitXR, 'xr']]) {
    if (!h) continue;
    h.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      e.preventDefault();
      try { h.setPointerCapture(e.pointerId); } catch { /* egal */ }
      const g = grid();
      g.classList.add('sizing'); h.classList.add('on');
      const move = (ev) => {
        const b = g.getBoundingClientRect(), wb = withEx ? exWrap().getBoundingClientRect() : null;
        let f;
        if (axis === 'x') f = clampX(1 - (ev.clientX - b.left) / b.width);                 // Anteil der Ausführungs-Spalte
        else if (axis === 'xr') f = clampF((ev.clientY - wb.top) / wb.height);             // Anteil der Delta-Kerzen in der Spalte
        else if (axis === 'c' && wb) f = clampF((ev.clientX - b.left) / Math.max(1, wb.left - b.left));   // nur unter den Charts
        else f = clampF(axis === 'c' ? (ev.clientX - b.left) / b.width : (ev.clientY - b.top) / b.height);
        if (axis === 'c' && canFlip && cfg.flip) f = 1 - f;   // gemerkt wird immer der Anteil des großen Charts
        cfg.sz = { ...(cfg.sz && typeof cfg.sz === 'object' ? cfg.sz : {}), [L[0]]: { ...sizes(), [axis]: Math.round(f * 1000) / 1000 } };
        applySizes(); fitSoon();
      };
      const up = () => {
        h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up);
        g.classList.remove('sizing'); h.classList.remove('on');
        storage.set(KEY, cfg); fit(); autoSoon();
      };
      h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
    });
    // Doppelklick: zurück zur Vorgabe der Anordnung
    h.addEventListener('dblclick', () => { const z = { ...sizes() }; delete z[axis]; cfg.sz = { ...(cfg.sz && typeof cfg.sz === 'object' ? cfg.sz : {}), [L[0]]: z }; storage.set(KEY, cfg); applySizes(); fit(); autoSoon(); });
  }
  // zurück zum einzelnen Chart (Logo, „×“, „Ein Chart“): der Coin des Layouts geht mit (ab 1.9.14). Ohne „Symbol
  // koppeln“ hat das Layout keinen gemeinsamen Coin – dann bleibt der normale Chart, wie er war.
  const liveCoin = () => {
    if (!isMtf && !isEx) return null;
    if (!isEx && !cfg[symKey]) return null;
    if (coin && coin.base) return coin;
    for (const f of frames()) { try { if (isMtf && isExWin(f.contentWindow)) continue; const s = f.contentWindow?.tqi?.state; if (s && s.base) return { base: s.base, market: s.market || '' }; } catch { /* Zelle lädt noch */ } }
    return null;
  };
  if (isMtf || isEx) for (const a of document.querySelectorAll('a[href="./"]')) a.addEventListener('click', (e) => { const c = liveCoin(); if (!c) return; e.preventDefault(); location.href = chartUrl(c); });
  // Design geändert (im normalen Chart oder in einer der Zellen von „4 Zeiteinheiten“): die Leiste folgt
  let themeT = 0;
  if (!isOf) window.addEventListener('storage', (e) => {
    if (e.key !== (isEx ? slotKey(EX_SLOTS.fp) : 'tqi-charts:v1')) return;
    clearTimeout(themeT);
    themeT = setTimeout(() => { try { document.documentElement.dataset.theme = isEx ? exTheme() : ((storage.get('tqi-charts:v1', {}) || {}).theme || 'light'); } catch { /* egal */ } }, 200);
  });
  // ---------------------------------------------------------------- „Ausführung“: Coin und nächster Alarm in der Leiste
  let paintEx = () => {};
  let exTab = () => {};      // Handy-Ansicht der „Ausführung“: Knopf wählen (unten)
  // (ab 1.9.16 auch in den „4 Charts“: dort gilt alles für den Coin der Ausführungs-Zellen, xCoin)
  if (isEx || withEx || (one && isMtf)) {
    const fp = (p) => fmtPrice(p, Number.isInteger(p) && p >= 100 ? 0 : undefined);
    const livePx = () => {
      for (const f of frames()) { try { const a = f.contentWindow?.tqi; if (a && a.state.base === xCoin.base && a.bars.length) return a.bars[a.bars.length - 1].c; } catch { /* Zelle lädt noch */ } }
      return null;
    };
    let sig = '';
    paintEx = () => {
      const coin = xCoin;
      const mk = MARKETS[coin.market];
      const ce = document.getElementById('exCoin'), cb = document.getElementById('exCapBase'), ca = document.getElementById('exCapA');
      const head = `<b>Ausführung</b>${coinBadge(coin.base, 18)}<b>${esc(mk ? mk.ticker(coin.base) : coin.base)}</b><small>${esc(mk ? mk.label : '')}</small>`;
      if (ce && ce.dataset.k !== coin.base + '|' + coin.market) { ce.dataset.k = coin.base + '|' + coin.market; ce.innerHTML = head; }
      if (cb && cb.textContent !== coin.base) cb.textContent = coin.base;
      // Umschalter der Kerzen: Stand der Zelle (live, sonst aus ihrem Speicher)
      let fa = null;
      try { fa = exFrame('fp')?.contentWindow?.tqi || null; } catch { /* Zelle lädt noch */ }
      const fs = (fa && fa.state) || storage.get(slotKey(EX_SLOTS.fp), null) || {};
      const tv = fs.trev || {}, trOn = tv.on === true, vince = !!(fs.indicators || []).find(x => x.type === 'footprint')?.s?.vince;
      const tfTxt = TF_TXT[trOn ? (tv.back || '30m') : (fs.tf || '30m')] || '30 Min.';
      const ta = (isEx ? '1 · ' : '') + (vince ? 'Footprint-Profile ' : 'Delta-Kerzen ') + (trOn ? `TR ${tv.trend}/${tv.rev}` : tfTxt);
      if (ca && ca.textContent !== ta) ca.textContent = ta;
      const kz = document.getElementById('exKz'), cs = document.getElementById('exCapS');
      if (cs && cs.textContent !== (vince ? EX_SMALL_V : EX_SMALL)) cs.textContent = vince ? EX_SMALL_V : EX_SMALL;
      const ksig = [trOn, tv.trend, tv.rev, tfTxt, vince].join('|');
      if (kz && kz.dataset.k !== ksig) {
        kz.dataset.k = ksig;
        for (const b of kz.querySelectorAll('[data-kz]')) {
          const k = b.dataset.kz;
          if (k === 'tf') { b.textContent = tfTxt; b.classList.toggle('on', !trOn); }
          else if (k === 'vince') b.classList.toggle('on', vince);
          else b.classList.toggle('on', trOn && k === tv.trend + '/' + tv.rev);
        }
      }
      const chip = document.getElementById('exChip');
      if (!chip) return;
      // alle scharfen Alarme dieses Coins, aus allen Speichern (normaler Chart, „4 Charts“, TPO-Ansicht, Fenster)
      let list = [];
      try { list = (allAlerts().get(coin.base) || []).map(o => ({ p: o.ln ? lineAt(o.ln, Date.now()) : o.p, note: o.note })).filter(x => x.p > 0); } catch { /* Speicher nicht lesbar */ }
      const px = livePx();
      let html, title, cls;
      if (!list.length) {
        cls = 'none'; html = `<span>Kein Alarm für ${esc(coin.base)}</span>`;
        title = 'Alarm setzen: im Chart rechtsklicken und „Alarm hier“ wählen – oder links die Glocke nehmen';
      } else {
        if (px > 0) list.sort((x, y) => Math.abs(x.p - px) - Math.abs(y.p - px));
        // (Abstand ab 1 $ mit zwei Nachkommastellen – „80,70 $“ statt „80,700 $“, das wie achtzigtausend aussieht)
        const dist = (x) => { if (!(px > 0)) return ''; const d = Math.abs(x.p - px), pc = d / px * 100; return d === 0 ? 'Kurs am Alarm' : `Kurs noch ${fmtPrice(d, d >= 100 ? 0 : d >= 1 ? 2 : undefined)} $ (${nf(pc < 1 ? 2 : 1).format(pc)} %) ${px < x.p ? 'darunter' : 'darüber'}`; };
        const near = list[0], d0 = dist(near);
        cls = 'on';
        html = `${ICON.alert}<span>Alarm ${fp(near.p)}${d0 ? ' · ' + d0 : ''}${list.length > 1 ? ` · +${list.length - 1}` : ''}</span>`;
        title = list.slice(0, 12).map(x => `Alarm ${fp(x.p)}${x.note ? ' · ' + x.note : ''}${dist(x) ? ' – ' + dist(x) : ''}`).join('\n') + '\nKlicken: alle Alarme';
      }
      // Handy: ohne Alarm keine eigene Zeile – und in den „4 Charts“ nur, solange die Ausführung gezeigt wird
      const hide = one && (cls === 'none' || (isMtf && !(cfg.mtfTab >= 4)));
      const k = cls + html + title + (hide ? '0' : '1');
      if (k === sig) return;
      sig = k;
      chip.className = (one ? 'mh-alarm ' : 'mh-chip ') + cls; chip.innerHTML = html; chip.title = title;
      if (one) chip.hidden = hide;
      fitBar();
    };
    // Klick auf die Alarm-Anzeige: alle Alarme (Liste in der Zelle mit den Delta-Kerzen; am Handy erst dorthin wechseln)
    // Umschalter: Zeitkerzen · TR 120/80 · TR 96/64 · Vince-Profil – wirkt in der Zelle der Delta-Kerzen
    document.getElementById('exKz')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-kz]');
      let a = null;
      try { a = exFrame('fp')?.contentWindow?.tqi || null; } catch { /* Zelle lädt noch */ }
      if (!b || !a || !a.bars) return;
      const k = b.dataset.kz;
      if (k === 'tf') a.setTrev(null);
      else if (k === 'vince') { const x = a.state.indicators.find(i => i.type === 'footprint'); if (x) a.updateIndicator(x.uid, { ...x.s, vince: !x.s.vince }, { local: true }); }
      else { const [t, r] = k.split('/').map(Number); a.setTrev({ trend: t, rev: r }); }
      setTimeout(paintEx, 60);
    });
    document.getElementById('exChip')?.addEventListener('click', () => { exTab(0); try { exFrame('fp')?.contentWindow?.tqi?.ui?.openAlerts?.(); } catch { /* Zelle lädt noch */ } });
    paintEx();
    setInterval(() => { if (document.visibilityState === 'visible') { paintEx(); if (!one) capFit(); } }, 1000);
  }
  if (one && isEx) {
    // Handy-Ansicht: Knöpfe Delta · Heatmap · Tape. Heatmap und Tape sind dieselbe Zelle – „Tape“ zeigt es dort bildschirmfüllend.
    const cells = [...document.querySelectorAll('.mh-cell')], tabs = [...document.querySelectorAll('.mh-tab')];
    const show = (i) => {
      cfg.exTab = i; storage.set(KEY, cfg);
      cells.forEach((c, k) => c.classList.toggle('on', k === (i ? 1 : 0)));
      tabs.forEach((b, k) => b.classList.toggle('on', k === i));
      try { exFrame('heat')?.contentWindow?.postMessage({ type: 'tqi-ex-view', view: i === 2 ? 'tape' : 'heat' }, location.origin); } catch { /* Zelle lädt noch */ }
      fit();
    };
    tabs.forEach((b, i) => b.onclick = () => show(i));
    exTab = show;
  } else if (one) {
    // Handy-Ansicht: Knöpfe 30m · 1h · 4h · 1D schalten zwischen den vier Charts um. Ab 1.9.16 wechselt der Knopf daneben
    // zur Ausführung (Knöpfe Delta · Heatmap · Tape, Nummern 4 … 6) und zurück. Ihre beiden Zellen entstehen erst beim
    // ersten Antippen und bleiben danach offen (die Heatmap schreibt weiter mit, auch während ein Chart gezeigt wird).
    const main = grid(), tabsEl = document.querySelector('.mh-tabs'), swap = document.getElementById('mhSwap');
    const cells = [...document.querySelectorAll('.mh-cell')];
    let xCells = null;
    let lastTf = tab0 < 4 ? tab0 : Math.max(0, Math.min(3, cfg.mtfTabC | 0)), lastX = tab0 >= 4 ? tab0 : 4;
    const ensureEx = () => {
      if (xCells) return;
      for (const s of [EX_SLOTS.fp, EX_SLOTS.heat]) presetCoin(s, xCoin);
      cfg.exCoin = { base: xCoin.base, market: xCoin.market };
      const X = exCells(xCoin, 'mtf');
      xCells = ['fp', 'heat'].map((k, i) => main.appendChild(el(`<div class="mh-cell xs" data-slot="${5 + i}" data-ex="${k}" data-noscale="1"><iframe title="${X.titles[i]}" src="${X.src[i]}"></iframe></div>`)));
    };
    const paintTabs = (i) => {
      const exec = i >= 4;
      tabsEl.innerHTML = exec
        ? X_TABS.map((t, k) => `<button class="tb mh-tab ${k + 4 === i ? 'on' : ''}" data-tab="${k + 4}" title="${X_TIPS[k]}">${t}</button>`).join('')
        : MTF_TFS.map((_, k) => `<button class="tb mh-tab ${k === i ? 'on' : ''}" data-tab="${k}" title="${OC.titles[k]}">${tabText(k)}</button>`).join('');
      if (!swap) return;
      // der Knopf zeigt, wohin er führt
      swap.innerHTML = layIcon(exec ? 'mtf' : 'ex');
      swap.title = exec ? 'Zurück zu den vier Charts (30m · 1h · 4h · 1D)' : 'Ausführung: Delta-Kerzen · Heatmap · Tape (gleicher Coin)';
      swap.classList.toggle('on', exec);
    };
    const tabText = (k) => (big ? TF_TXT[tabTf(k)] || tabTf(k) : tabTf(k));
    // Zelle laden (erste Öffnung in dieser Sitzung): mit dem Coin, den die anderen Charts gerade zeigen
    const fill = (i) => {
      if (cells[i].firstElementChild) return;
      if (coin) presetCoin(MTF_SLOTS[i], coin);
      cells[i].innerHTML = frameHtml(i, mtfCells(coin, big).src[i]);
    };
    const show = (i) => {
      const exec = i >= 4;
      cfg.mtfTab = i;
      if (exec) lastX = i; else { lastTf = i; cfg.mtfTabC = i; }
      if (exec) ensureEx();
      storage.set(KEY, cfg);
      paintTabs(i);
      cells.forEach((c, k) => c.classList.toggle('on', !exec && k === i));
      if (xCells) xCells.forEach((c, k) => c.classList.toggle('on', exec && k === (i === 4 ? 0 : 1)));
      if (exec) {
        // Heatmap und Tape sind dieselbe Zelle – „Tape“ zeigt es dort bildschirmfüllend
        try { exFrame('heat')?.contentWindow?.postMessage({ type: 'tqi-ex-view', view: i === 6 ? 'tape' : 'heat' }, location.origin); } catch { /* Zelle lädt noch */ }
      } else fill(i);
      paintEx(); fit();
      // am PC: Tastatur gleich im sichtbaren Chart (Symbol tippen, Kürzel der Zeichenwerkzeuge)
      if (big) { try { cells[i].querySelector('iframe')?.contentWindow?.focus(); } catch { /* Zelle lädt noch */ } }
    };
    tabsEl.onclick = (e) => { const b = e.target.closest('[data-tab]'); if (b) show(+b.dataset.tab); };
    if (swap) swap.onclick = () => show(cfg.mtfTab >= 4 ? lastTf : lastX);
    exTab = big ? () => {} : (k) => show(4 + k);
    // andere Zeiteinheit in einem Chart gewählt: der Knopf zeigt sie
    window.addEventListener('storage', (e) => { const i = MTF_SLOTS.findIndex(s => slotKey(s) === e.key); if (i >= 0 && !(cfg.mtfTab >= 4)) { const b = tabsEl.querySelector(`[data-tab="${i}"]`); if (b) b.textContent = tabText(i); } });
    if (tab0 >= 4) show(tab0);
    if (big) {
      // Zustand merken (ein Aufruf über tab=… hat ihn oben schon gesetzt)
      if (cfg.mtfTab !== tab0) { cfg.mtfTab = tab0; cfg.mtfTabC = tab0; storage.set(KEY, cfg); }
      // die anderen drei Charts kurz nach dem ersten laden – danach ist das Umschalten sofort da
      let pre = 0;
      const preload = () => { for (const i of MTF_TFS.keys()) fill(i); fit(); };
      const first = cells[tab0].querySelector('iframe');
      const arm = (ms) => { clearTimeout(pre); pre = setTimeout(preload, ms); };
      if (first) first.addEventListener('load', () => arm(1500), { once: true });
      arm(6000);
      const go = (url) => { location.search = url; };
      document.getElementById('mhFour').onclick = () => go(layoutUrl('mtf', liveCoin(), { one: 0 }));
      document.getElementById('mhExGo').onclick = () => { const c = exPick(liveCoin() || coin) || xCoin; go(layoutUrl('ex', c)); };
    }
  } else {
    // Leiste passt sich der Breite an (ab 1.9.13), damit nichts ineinander läuft: erst die Namen der Knöpfe rechts weg
    // (Symbol und Tooltip bleiben), dann „koppeln“ nur noch einmal davor, dann der Schriftzug; reicht das nicht (Handy),
    // bricht die Leiste um.
    const bar = document.querySelector('.mh-bar'), msg = document.getElementById('mhMsg'), chip = bar.querySelector('#exChip');
    const over = (e) => !!e && e.scrollWidth > e.clientWidth + 1;
    fitBar = () => {
      bar.classList.remove('t1', 't2', 't3', 't4', 't5');
      // der Text der Alarm-Anzeige („Ausführung“) soll ganz zu lesen sein: vorher weichen die Beschriftungen der Knöpfe
      for (let lv = 1; lv <= 5 && (over(bar) || over(msg) || over(chip && chip.querySelector('span'))); lv++) bar.classList.add('t' + lv);
    };
    new ResizeObserver(fitBar).observe(bar);
    fitBar();
    // Meldung zeigen; sie verschwindet nach ein paar Sekunden wieder, damit die Leiste ihre Beschriftungen zurückbekommt
    let sayT = 0;
    const say = (t) => { msg.textContent = t; fitBar(); clearTimeout(sayT); if (t) sayT = setTimeout(() => { msg.textContent = ''; fitBar(); }, 8000); };
    document.getElementById('mhOpt').onclick = async () => {
      const r = await openOnOtherScreen(location.origin + '/', 'tqi-options');
      say(!r.ok ? 'Fenster blockiert – Pop-ups für diese Seite erlauben' : r.placed ? '' : 'Tipp: Fenster mit Win + Umschalt + Pfeil auf den anderen Bildschirm schieben');
    };
    // zwischen „4 Charts“ und „Ausführung“ geht der Coin mit (ab 1.9.16), wie beim Öffnen aus dem einzelnen Chart
    document.querySelectorAll('[data-lay]').forEach(b => b.onclick = () => {
      const k = b.dataset.lay, c = (k === 'mtf' || k === 'ex') && k !== L[0] ? (isEx ? xCoin : liveCoin()) : null;
      location.search = layoutUrl(k, c);
    });
    // Workspace (ab 1.9.18): der Coin der Ansicht geht mit
    document.getElementById('mhWs').onclick = () => { const c = isEx ? xCoin : liveCoin(); location.search = '?multi=ws' + (c && c.base ? `&b=${encodeURIComponent(c.base)}&m=${encodeURIComponent(c.market || '')}` : ''); };
    document.querySelectorAll('[data-c]').forEach(b => b.onchange = () => {
      cfg[b.dataset.c] = b.checked;
      // „4 Zeiteinheiten“ ohne „Symbol koppeln“: jede Zelle behält ihren Coin, das Layout gibt keinen mehr vor
      if (b.dataset.c === 'symMtf' && !b.checked) { coin = null; delete cfg.mtfCoin; }
      storage.set(KEY, cfg);
      autoSoon();
      // Zeichnungen getrennt/gekoppelt: Zellen neu laden, damit sie den passenden Speicher lesen
      if (b.dataset.c === drawKey) {
        if (isMtf && b.checked) mergeCellDrawings();
        for (const f of frames()) f.contentWindow?.location.reload();
      }
    });
    document.querySelectorAll('[data-cf3]').forEach(b => b.onclick = () => { if (cfg.cf3 === b.dataset.cf3 || (!cfg.cf3 && b.dataset.cf3 === 'fp')) return; cfg.cf3 = b.dataset.cf3; storage.set(KEY, cfg); location.reload(); });
    // ---------------------------------------------------------------- Layout speichern und laden (ab 1.9.15 wie bei TradingView)
    // Das zuletzt hier gespeicherte oder geladene Layout ist das „offene“: sein Name steht auf dem Knopf, „Speichern“
    // überschreibt es mit einem Klick (auch Strg + S), „Speichern unter“ legt ein neues an.
    const layBtn = document.getElementById('mhLay'), layMenu = document.getElementById('mhLayMenu');
    // Die Layout-Seite hält ihre Schalter selbst (cfg): was die Layout-Verwaltung daneben im Speicher ändert, übernehmen
    const syncAct = () => { const m = storage.get(KEY, {}) || {}; if (m.act) cfg.act = m.act; else delete cfg.act; };
    const act = () => activeLayout(L[0]);
    const paintLay = () => {
      const a = act();
      layBtn.querySelector('span').textContent = a ? a.name : 'Layouts';
      layBtn.classList.toggle('named', !!a);
      layBtn.title = a ? `Layout „${a.name}“ – speichern, umbenennen oder ein anderes laden` : 'Layout speichern und laden (wie bei TradingView)';
      fitBar();
    };
    // Stand der offenen Zellen direkt lesen (ab 1.9.13): eine Zelle, die noch nie verändert wurde, hat noch nichts
    // gespeichert und fehlte sonst im Layout. Ab 1.9.15 mit Design und Zoom jeder Zelle.
    const snap = () => {
      const live = {};
      for (const f of frames()) {
        try {
          const s = +(new URL(f.src, location.href).searchParams.get('slot') || 0), app = f.contentWindow?.tqi, st = app?.state;
          if (s && st && st.base) live[s] = typeof app.layoutCell === 'function' ? app.layoutCell() : st;
        } catch { /* Zelle lädt noch */ }
      }
      return snapshotLayout(L[0], live, cfg);
    };
    const save = (name, quiet) => {
      storage.set(KEY, cfg);
      const it = saveLayout(name, snap());
      syncAct();
      if (!quiet) say(it ? `Layout „${it.name}“ gespeichert` : 'Speichern nicht möglich');
      paintLay();
      return it;
    };
    const saveAs = () => {
      const name = prompt('Name für dieses Layout (z. B. „4 Coins“ oder „BTC Ausführung“)', '');
      if (name && name.trim()) save(name);
    };
    const quickSave = () => { const a = act(); if (a) save(a.name); else saveAs(); };
    // „Automatisch speichern“: Änderungen (Coin, Zeiteinheit, Design, Zoom, Größen der Felder) wandern nach kurzer Ruhe
    // von allein in das offene Layout – wie bei TradingView. Nicht, solange ein gerade geladenes Layout noch übernommen wird.
    let autoT = 0;
    const cellKeys = layoutSlots(L[0], cfg).map(slotKey);
    autoSoon = () => {
      if (!cfg.autoSave) return;
      clearTimeout(autoT);
      autoT = setTimeout(() => {
        if (!cfg.autoSave) return;
        if (layoutPending()) { autoSoon(); return; }
        const a = act();
        if (a) save(a.name, true);
      }, 2500);
    };
    window.addEventListener('storage', (e) => { if (cellKeys.includes(e.key)) autoSoon(); else if (e.key === LAYOUTS_KEY) paintLay(); });
    const drawLayMenu = () => {
      const list = listLayouts(), a = act();
      layMenu.innerHTML = `${a ? `<div class="mi act" data-lcur="1" title="Überschreibt „${esc(a.name)}“ mit dem jetzigen Stand (Strg + S)">${ICON.save}<span>„${esc(a.name)}“ speichern</span><small>Strg + S</small></div>` : ''}
        <div class="mi act" data-lsave="1" title="Merkt Coin, Zeiteinheit, Chart-Art, Vorlage, Design und Zoom jeder Zelle und die Größen der Felder">${ICON.plus}<span>${a ? 'Speichern unter …' : 'Dieses Layout speichern …'}</span></div>
        ${a ? `<div class="mi act" data-lren="1">${ICON.pencil}<span>Umbenennen …</span></div>` : ''}
        <div class="mi lay" data-lauto="1" title="An: Änderungen wandern von allein in das offene Layout (wie bei TradingView). Aus: nur, wenn du „Speichern“ drückst."><span><b>Automatisch speichern</b></span><small class="muted">${cfg.autoSave ? (a ? 'an' : 'an – gilt, sobald ein Layout offen ist') : 'aus'}</small><i class="sw-t ${cfg.autoSave ? 'on' : ''}"></i></div>
        ${list.length ? '<div class="msep">Gespeicherte Layouts</div>' + list.map(x => `<div class="mi tpl ${a && a.id === x.id ? 'on' : ''}" data-lload="${x.id}" title="Laden"><b>${esc(x.name)}</b><small>${esc(layoutInfo(x))}</small><button class="tb icon del" data-ldel="${x.id}" title="Löschen">${ICON.trash}</button></div>`).join('') : '<div class="mi muted"><span>Noch nichts gespeichert. Coins, Zeiteinheiten und Vorlagen der Zellen einstellen, Felder in die passende Größe ziehen, dann speichern.</span></div>'}`;
    };
    layBtn.onclick = (e) => { e.stopPropagation(); drawLayMenu(); layMenu.hidden = !layMenu.hidden; };
    document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.mh-lay')) layMenu.hidden = true; });
    window.addEventListener('blur', () => { layMenu.hidden = true; });
    layMenu.onclick = (e) => {
      const del = e.target.closest('[data-ldel]');
      if (del) { e.stopPropagation(); const x = listLayouts().find(y => y.id === del.dataset.ldel); if (x && confirm(`Layout „${x.name}“ löschen?`)) { deleteLayout(x.id); syncAct(); drawLayMenu(); paintLay(); } return; }
      if (e.target.closest('[data-lcur]')) { layMenu.hidden = true; quickSave(); return; }
      if (e.target.closest('[data-lsave]')) { layMenu.hidden = true; saveAs(); return; }
      if (e.target.closest('[data-lren]')) {
        const a = act();
        layMenu.hidden = true;
        if (!a) return;
        const name = prompt('Neuer Name für dieses Layout', a.name);
        if (!name || !name.trim() || name.trim() === a.name) return;
        say(renameLayout(a.id, name) ? `Layout heißt jetzt „${name.trim().slice(0, 40)}“` : 'Diesen Namen gibt es schon');
        paintLay(); return;
      }
      if (e.target.closest('[data-lauto]')) { cfg.autoSave = !cfg.autoSave; storage.set(KEY, cfg); drawLayMenu(); if (cfg.autoSave) autoSoon(); return; }
      const ld = e.target.closest('[data-lload]');
      if (ld) { const x = listLayouts().find(y => y.id === ld.dataset.lload); if (x) { clearTimeout(autoT); const url = loadLayout(x); if (url === location.search) location.reload(); else location.href = url; } }
    };
    // Strg + S (auch aus einer Zelle heraus, siehe linkSlot): das offene Layout speichern
    window.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && !e.altKey && String(e.key).toLowerCase() === 's') { e.preventDefault(); quickSave(); } });
    window.addEventListener('message', (e) => { if (e.origin === location.origin && e.data && e.data.type === 'tqi-save-layout') quickSave(); });
    paintLay();
    // „4 Charts“: Ausführung daneben ein- oder ausblenden (die Seite baut sich neu auf; ein offenes Layout mit
    // „Automatisch speichern“ merkt sich die Wahl gleich)
    const exBtn = document.getElementById('mhEx');
    if (exBtn) exBtn.onclick = () => {
      cfg.mtfEx = !withEx; storage.set(KEY, cfg);
      clearTimeout(autoT);
      if (cfg.autoSave) { const a = act(); if (a) save(a.name, true); }
      location.reload();
    };
    // „4 Charts“ → „1 Chart groß“ (ab 1.9.21): dieselben vier Charts, aber einer in voller Größe mit Knöpfen zum Umschalten
    const bigBtn = document.getElementById('mhBig');
    if (bigBtn) bigBtn.onclick = () => { location.search = layoutUrl('mtf', liveCoin(), { one: 1 }); };
    const flipBtn = document.getElementById('mhFlip');
    if (flipBtn) flipBtn.onclick = () => {
      cfg.flip = !cfg.flip; storage.set(KEY, cfg);
      flipBtn.classList.toggle('on', cfg.flip);
      grid().classList.toggle('flip', cfg.flip);
      applySizes(); fit(); autoSoon();
    };
  }
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || !e.data || typeof e.data !== 'object') return;
    const m = e.data;
    // Preis-Alarm aus einer Zelle: hier im Hauptfenster klingeln (Ton ist hier sicher freigeschaltet)
    if (m.type === 'tqi-alarm' && typeof m.text === 'string') { ringBell(m.text.slice(0, 200), { base: typeof m.base === 'string' ? m.base : null, market: typeof m.market === 'string' ? m.market : null }); return; }
    if (isCf) {
      // Coin-Orderflow: Tape/Orderbuch und Footprint folgen immer dem großen Chart (Zelle 1), nie umgekehrt
      const fs = frames(), lead = fs[0]?.contentWindow;
      if (m.type === 'tqi-sym') {
        if (e.source !== lead || typeof m.base !== 'string') return;
        cur.base = m.base; cur.market = String(m.market || '').startsWith('atas') ? cur.market : (m.market || cur.market);
        for (const f of fs.slice(1)) f.contentWindow?.postMessage({ type: 'tqi-sym', base: cur.base, market: cur.market }, location.origin);
        return;
      }
      if ((m.type === 'tqi-ready' || m.type === 'tqi-flow-ready') && e.source !== lead) { e.source?.postMessage({ type: 'tqi-sym', base: cur.base, market: cur.market }, location.origin); return; }
    }
    // Ausführungs-Zellen in den „4 Charts“ (ab 1.9.16): Spalte daneben bzw. am Handy hinter dem Knopf
    const exIn = isMtf && (withEx || one), fromEx = exIn && isExWin(e.source);
    if ((isEx || fromEx) && m.type === 'tqi-ready') {
      // Zelle ist bereit: Titelzeile ausrichten, Alarm-Anzeige füllen; am Handy der Heatmap-Zelle sagen, ob gerade das Tape gefragt ist
      if (one && e.source === exFrame('heat')?.contentWindow) e.source.postMessage({ type: 'tqi-ex-view', view: (isEx ? cfg.exTab === 2 : cfg.mtfTab === 6) ? 'tape' : 'heat' }, location.origin);
      fit(); paintEx();
      return;
    }
    // das Fadenkreuz der Ausführungs-Zellen bleibt immer im eigenen Chart
    if (m.type === 'tqi-xhair' && (isEx || fromEx || !cfg.xhair)) return;
    if (m.type !== 'tqi-xhair' && m.type !== 'tqi-sym') return;
    if (exIn && m.type === 'tqi-sym') {
      if (typeof m.base !== 'string') return;
      const post = (f, c) => f.contentWindow?.postMessage({ type: 'tqi-sym', base: c.base, market: c.market }, location.origin);
      if (fromEx) {
        // Coin in einer Ausführungs-Zelle gewechselt: die andere folgt immer, mit „Symbol koppeln“ auch die vier Charts
        const c = { base: m.base, market: m.market || xCoin.market };
        if (!exCoinOk(c)) return;
        xCoin = c; cfg.exCoin = { base: c.base, market: c.market };
        if (cfg[symKey]) { coin = { base: c.base, market: c.market }; cfg.mtfCoin = coin; }
        storage.set(KEY, cfg);
        for (const f of frames()) if (f.contentWindow !== e.source && (cfg[symKey] || isExWin(f.contentWindow))) post(f, c);
        paintEx();
        return;
      }
      if (!cfg[symKey]) return;
      // Coin in einem der vier Charts gewechselt: die anderen drei folgen – und die Ausführung, wenn es für den Coin
      // Börsen-Daten gibt (bei NQ über ATAS behält sie ihren Coin)
      coin = { base: m.base, market: m.market || coin?.market || '' }; cfg.mtfCoin = coin;
      const xc = exPick(coin);
      if (xc) { xCoin = xc; cfg.exCoin = { base: xc.base, market: xc.market }; }
      storage.set(KEY, cfg);
      for (const f of frames()) {
        if (f.contentWindow === e.source) continue;
        if (!isExWin(f.contentWindow)) f.contentWindow?.postMessage(m, location.origin);
        else if (xc) post(f, xc);
      }
      if (xc) paintEx();
      return;
    }
    if (m.type === 'tqi-sym' && !isEx && !cfg[symKey]) return;
    // „4 Zeiteinheiten“: den gewählten Coin merken – für Zellen, die erst später laden (Handy), und fürs nächste Öffnen
    if (isMtf && m.type === 'tqi-sym' && typeof m.base === 'string') { coin = { base: m.base, market: m.market || coin?.market || '' }; cfg.mtfCoin = coin; storage.set(KEY, cfg); }
    // „Ausführung“: derselbe Coin in beiden Zellen, Leiste und Alarm-Anzeige folgen
    if (isEx && m.type === 'tqi-sym') {
      const c = { base: m.base, market: m.market || coin.market };
      if (!exCoinOk(c)) return;
      coin = xCoin = cfg.exCoin = c; storage.set(KEY, cfg); paintEx();
    }
    // (ein gekoppeltes Fadenkreuz der vier Charts geht nicht in die Ausführungs-Zellen)
    for (const f of frames()) if (f.contentWindow !== e.source && !(exIn && isExWin(f.contentWindow))) f.contentWindow?.postMessage(m, location.origin);
  });
}

function layIcon(k) {
  const r = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1"/>`;
  const body = k === 'one' ? r(4, 6, 20, 16) + '<path d="M8 3.5h3M12.5 3.5h3M17 3.5h3" stroke-linecap="round"/>' : k === 'ws' ? r(4, 5, 12, 10) + r(18, 5, 6, 10) + r(4, 17, 8, 6) + r(14, 17, 10, 6) : k === '2h' ? r(4, 6, 9, 16) + r(15, 6, 9, 16) : k === '2v' ? r(5, 4, 18, 9) + r(5, 15, 18, 9) : k === '3' ? r(4, 6, 10, 16) + r(16, 6, 8, 7) + r(16, 15, 8, 7) : k === 'cf' ? r(3, 5, 13, 18) + r(18, 5, 7, 8) + '<path d="M19.5 7.5h4M19.5 9.5h3M19.5 11.5h4" stroke-width="1"/>' + r(18, 15, 7, 8) + '<path d="M20 17v4M22 16.5v5M24 18v3" stroke-width="1"/>' : k === 'of' ? r(3, 5, 12, 18) + r(17, 5, 8, 9) + r(17, 16, 3.5, 7) + r(21.5, 16, 3.5, 7) : k === 'of4' ? r(4, 5, 9, 8) + r(15, 5, 9, 8) + r(4, 15, 9, 8) + r(15, 15, 4, 8) + r(20, 15, 4, 8) : k === 'mtf' ? r(4, 5, 9, 8) + r(15, 5, 9, 8) + r(4, 15, 9, 8) + r(15, 15, 9, 8) + '<path d="M6 11.2h5M17 10h5M6 18.8h5M17 17.6h5" stroke-width="1.2"/>' : k === 'ex' ? r(3, 5, 10, 18) + '<path d="M5.5 9h5M5.5 12h5M5.5 15h5M5.5 18h5" stroke-width="1"/>' + r(14.5, 5, 6, 18) + '<path d="M16 17l1.5-4 1.5 2 1-5" stroke-width="1"/>' + r(22, 5, 3, 18) : r(4, 5, 9, 8) + r(15, 5, 9, 8) + r(4, 15, 9, 8) + r(15, 15, 9, 8);
  return `<svg viewBox="0 0 28 28" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${body}</svg>`;
}
export { layIcon };

/** In einer Zelle: Fadenkreuz und Symbol an die anderen Zellen melden bzw. übernehmen. */
export function linkSlot(app, slot) {
  if (window.parent === window) return;
  // Ein Kreuz, das eine andere Zelle hier gesetzt hat, meldet die Chart-Bibliothek gleich darauf selbst als Bewegung –
  // ohne Maus-Ereignis (sourceEvent). Das wird nicht zurückgeschickt: sonst spielten sich die gekoppelten Zellen das Kreuz
  // ohne Ende gegenseitig zu, auch wenn die Maus längst stillsteht (bis 1.9.15 so). remoteT = Zeit des zuletzt von außen
  // gesetzten Kreuzes (null = gelöscht), remoteUntil = bis dahin gilt jede Meldung ohne Maus-Ereignis als Echo.
  let remote = false, lastSend = 0, remoteUntil = 0, remoteT;
  app.chart.subscribeCrosshairMove((p) => {
    if (remote) return;
    if (p && p.sourceEvent) remoteT = undefined;
    else if (performance.now() < remoteUntil || (remoteT !== undefined && (p && p.time != null ? p.time : null) === remoteT)) return;
    const now = performance.now();
    if (now - lastSend < 30 && p?.time != null) return;
    lastSend = now;
    const t = p && p.time != null && p.point ? p.time * 1000 : null;
    const price = t != null && p.point ? app.series.coordinateToPrice(p.point.y) : null;
    window.parent.postMessage({ type: 'tqi-xhair', slot, t, price, base: app.state.base }, location.origin);
  });
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || !e.data) return;
    const m = e.data;
    if (m.type === 'tqi-xhair') {
      remote = true;
      remoteUntil = performance.now() + 250; remoteT = null;
      app._tapCross = null;   // das Kreuz der anderen Zelle ersetzt ein hier angetipptes
      try {
        if (m.t == null || !app.bars.length) app.chart.clearCrosshairPosition();
        else {
          const bars = app.bars;
          let i = bars.length - 1;
          while (i > 0 && bars[i].t > m.t) i--;
          const b = bars[i];
          const price = m.base === app.state.base && Number.isFinite(m.price) ? m.price : b.c;
          remoteT = b.t / 1000;
          app.chart.setCrosshairPosition(price, b.t / 1000, app.series);
        }
      } catch { /* egal */ }
      setTimeout(() => { remote = false; }, 0);
    } else if (m.type === 'tqi-sym' && (m.base !== app.state.base || m.market !== app.state.market)) {
      app._symRemote = true;
      app.setSymbol(m.base, m.market);
    } else if (m.type === 'tqi-ex-view' && APP.ex === 'heat') {
      // Handy-Ansicht der „Ausführung“: diese Zelle zeigt die Heatmap oder bildschirmfüllend das Tape
      app.ui.exView?.(m.view);
    }
  });
  // Fenster eines Workspace: Alt + 1 … 9 wechselt den Workspace – auch wenn gerade ein Fenster die Tasten bekommt
  if (APP.ws) window.addEventListener('keydown', (e) => {
    const k = /^Digit([1-9])$/.exec(e.code || '');
    if (k && e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); window.parent.postMessage({ type: 'tqi-ws-key', n: +k[1] }, location.origin); }
  });
  // dem Layout melden, dass die Zelle bereit ist (Coin-Orderflow schickt dann den Coin des großen Charts)
  window.parent.postMessage({ type: 'tqi-ready', slot }, location.origin);
}
