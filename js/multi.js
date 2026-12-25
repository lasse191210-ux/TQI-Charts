// Mehrere Charts (wie TradingView-Layouts): 2 nebeneinander, 2 übereinander oder 4. Jede Zelle ist ein eigenes
// TQI Charts (Rahmen) mit eigener Zeiteinheit und eigenen Indikatoren. Zelle 1 = dein normaler Chart.
// Fadenkreuz und Symbol lassen sich zwischen den Zellen koppeln (postMessage über diese Seite); ab 1.9.12 bleibt das
// Fadenkreuz ohne den Schalter im eigenen Chart.
// Zeichnungen sind je Zelle getrennt; „Zeichnungen koppeln“ legt sie wieder in einen gemeinsamen Speicher je Coin
// (im Layout „4 Zeiteinheiten“ ab 1.9.13 von Anfang an). Ab 1.9.14 hat dieses Layout eigene Einzeichnungen, getrennt
// vom normalen Chart (Vorlage „4 Charts“), übernimmt das Design des normalen Charts und gibt beim Verlassen seinen Coin zurück.
import { ICON } from './icons.js';
import { storage } from './util.js';
import { ringBell } from './alarmbell.js';
import { LAYOUTS_KEY, slotKey, listLayouts, layoutInfo, snapshotLayout, saveLayout, deleteLayout, loadLayout } from './layouts.js';

export const LAYOUTS = [['2h', '2 nebeneinander', 2, 1], ['2v', '2 übereinander', 1, 2], ['3', '3 (1 groß + 2)', 2, 2], ['4', '4 (2 × 2)', 2, 2], ['mtf', '4 Zeiteinheiten: 30 Min. · 1 Std. · 4 Std. · 1 Tag – VWAP je Chart eine Stufe höher', 2, 2], ['cf', 'Coin-Orderflow: Chart mit deinen Leveln · Tape + Orderbuch · Footprint wie ATAS', 2, 2], ['of', 'Orderflow wie ATAS: Heatmap · Footprint · Orderbuch + Tape', 2, 2], ['of4', 'Chart + Orderflow: Chart · Heatmap · Footprint · Orderbuch + Tape', 2, 2]];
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
/** coin = Coin, mit dem eine Zelle startet, die noch nie offen war (sonst der des normalen Charts). */
const mtfCells = (coin) => ({
  src: MTF_TFS.map((tf, i) => `index.html?slot=${21 + i}&embed=1&tpl=mtf&pin=1&tf=${tf}${coin && coin.base && coin.market ? `&m=${encodeURIComponent(coin.market)}&b=${encodeURIComponent(coin.base)}` : ''}`),
  titles: ['30 Minuten', '1 Stunde', '4 Stunden', '1 Tag'],
});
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
/** Adresse eines Layouts. „4 Zeiteinheiten“ nimmt den Coin des Charts mit, von dem man kommt (st = dessen Stand). */
export const layoutUrl = (lay, st) => '?multi=' + lay + (lay === 'mtf' && st && st.base ? `&b=${encodeURIComponent(st.base)}&m=${encodeURIComponent(st.market || '')}` : '');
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
function presetCoin(n, coin) {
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
  // „Symbol koppeln“: im Layout „4 Zeiteinheiten“ ein eigener Schalter, anfangs an (derselbe Coin in allen vier Charts)
  const symKey = isMtf ? 'symMtf' : 'sym';
  if (isMtf && typeof cfg.symMtf !== 'boolean') cfg.symMtf = true;
  // „Zeichnungen koppeln“: dort ab 1.9.13 ebenfalls ein eigener Schalter, anfangs an (eine Linie aus dem 1D steht in allen vier)
  const drawKey = isMtf ? 'drawMtf' : 'draw';
  if (isMtf && typeof cfg.drawMtf !== 'boolean') cfg.drawMtf = true;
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
  document.title = 'TQI Charts · ' + L[1];
  document.body.className = 'multi-host';
  // Orderflow-Layout immer dunkel (wie ATAS / Bookmap), sonst wie der Haupt-Chart
  try { const th = isOf ? 'dark' : ((storage.get('tqi-charts:v1', {}) || {}).theme || 'light'); document.documentElement.dataset.theme = th; } catch { /* egal */ }
  // Coin-Orderflow: Coin des Haupt-Charts (steht der auf NQ über ATAS, starten die Coin-Felder mit BTC auf Bybit Perp)
  const mainSt = storage.get('tqi-charts:v1', {}) || {};
  const cur = String(mainSt.market || '').startsWith('atas') || !mainSt.base ? { base: 'BTC', market: 'bybit-perp' } : { base: mainSt.base, market: mainSt.market || 'bybit-perp' };
  const third = cfg.cf3 === 'heat' ? 'heat' : 'fp';
  // Handy oder schmales Fenster (ab 1.9.13): „4 Zeiteinheiten“ als ein Chart in voller Größe mit vier Knöpfen statt vier
  // winziger Charts. Die anderen drei Zellen laden erst beim ersten Antippen und bleiben danach offen.
  // (zweite Bedingung = Handy quer; ein breites, nur niedriges Fenster am PC bleibt bei den vier Charts)
  const one = isMtf && matchMedia('(max-width: 900px), (max-height: 500px) and (max-width: 1000px)').matches;
  const tab0 = one ? Math.max(0, Math.min(3, cfg.mtfTab | 0)) : -1;
  if (isMtf && coin) for (const [i, s] of MTF_SLOTS.entries()) if (!one || i === tab0) presetCoin(s, coin);
  const OC = isOf ? ofCells(L[0], sym) : isCf ? cfCells(cur.base, cur.market, mainSt.theme || 'light', third) : isMtf ? mtfCells(coin) : null;
  const frameHtml = (i, src) => `<iframe title="${OC ? OC.titles[i] : 'Chart ' + (i + 1)}" src="${src || (OC ? OC.src[i] : `index.html?slot=${i + 1}&embed=1`)}"></iframe>`;
  const tabTf = (i) => ((storage.get(slotKey(MTF_SLOTS[i]), null) || {}).tf || MTF_TFS[i]);
  document.body.innerHTML = one ? `
    <header class="mh-bar one">
      <a class="brand" href="./" title="Zurück zu einem Chart">${ICON.candles}</a>
      <div class="mh-tabs">${MTF_TFS.map((_, i) => `<button class="tb mh-tab ${i === tab0 ? 'on' : ''}" data-tab="${i}" title="${OC.titles[i]}">${tabTf(i)}</button>`).join('')}</div>
      <div class="grow"></div>
      <a class="tb" href="./" title="Zurück zu einem Chart">${ICON.close}</a>
    </header>
    <main class="mh-grid lay-mtf one">${MTF_TFS.map((_, i) => `<div class="mh-cell ${i === tab0 ? 'on' : ''}" data-slot="${i + 1}" data-noscale="1">${i === tab0 ? frameHtml(i) : ''}</div>`).join('')}</main>` : `
    <header class="mh-bar">
      <a class="brand" href="./" title="Zurück zu einem Chart">${ICON.candles}<span>TQI <b>Charts</b></span></a>
      <span class="sep"></span>
      ${LAYOUTS.map(([k, l]) => `<button class="tb ${k === L[0] ? 'on' : ''}" data-lay="${k}" title="${l}">${layIcon(k)}</button>`).join('')}
      ${canFlip ? `<button class="tb ${cfg.flip ? 'on' : ''}" id="mhFlip" title="Seiten tauschen: großer Chart rechts, die zwei kleinen Felder links (noch einmal klicken: wieder zurück)"><svg viewBox="0 0 28 28" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 10h17M18 6l4 4-4 4M23 18H6M10 14l-4 4 4 4"/></svg></button>` : ''}
      ${isCf ? `<span class="fv-seg mh-seg" title="Feld unten: Footprint wie ATAS oder Orderbuch-Heatmap (Buch der Börse, beginnt beim Öffnen)"><button data-cf3="fp" class="${third === 'fp' ? 'on' : ''}">Footprint</button><button data-cf3="heat" class="${third === 'heat' ? 'on' : ''}">Heatmap</button></span>` : ''}
      <span class="sep"></span>
      <span class="mh-kop">Koppeln:</span>
      <label class="chk" title="Aus: das Fadenkreuz bleibt in dem Chart, über dem die Maus steht. An: es bewegt sich in allen Zellen mit."><input type="checkbox" data-c="xhair" ${cfg.xhair ? 'checked' : ''}><i></i><span>Fadenkreuz<em> koppeln</em></span></label>
      <label class="chk" title="Aus: jede Zelle zeigt ihr eigenes Symbol. An: ein Symbolwechsel gilt für alle Zellen."><input type="checkbox" data-c="${symKey}" ${cfg[symKey] ? 'checked' : ''}><i></i><span>Symbol<em> koppeln</em></span></label>
      <label class="chk" title="Aus: jede Zelle hat eigene Zeichnungen. An: alle Zellen zeigen dieselben Zeichnungen je Coin ${isMtf ? '(eigene dieses Layouts – die des normalen Charts bleiben draußen)' : '(dieselben wie im normalen Chart)'}."><input type="checkbox" data-c="${drawKey}" ${cfg[drawKey] ? 'checked' : ''}><i></i><span>Zeichnungen<em> koppeln</em></span></label>
      <div class="grow"></div>
      <span class="muted" id="mhMsg"></span>
      <div class="mh-lay"><button class="tb ws" id="mhLay" title="Layouts speichern und laden">${ICON.save}<span>Layouts</span></button><div class="menu mh-menu" id="mhLayMenu" hidden></div></div>
      <button class="tb ws" id="mhOpt" title="TQI Terminal (Options) auf dem anderen Bildschirm öffnen">${ICON.grid}<span>Options auf 2. Bildschirm</span></button>
      <a class="tb" id="mhOne" href="./" title="Zurück zu einem Chart">${ICON.close}<span>Ein Chart</span></a>
    </header>
    <main class="mh-grid lay-${L[0]}${canFlip && cfg.flip ? ' flip' : ''}">${Array.from({ length: n }, (_, i) => `<div class="mh-cell" data-slot="${i + 1}" ${(isOf && i === n - 1) || (isCf && i === 1) ? 'data-noscale="1"' : ''}>${frameHtml(i)}</div>`).join('')}</main>`;
  const frames = () => [...document.querySelectorAll('.mh-cell iframe')];
  // Desktop-Ansicht auch in schmalen Zellen: Rahmen breiter rendern und verkleinern
  const fit = () => {
    for (const f of frames()) {
      const c = f.parentElement, w = c.clientWidth, h = c.clientHeight;
      if (!w || !h) continue;   // Zelle gerade nicht zu sehen (Handy-Ansicht): Größe behalten
      const s = c.dataset.noscale ? 1 : Math.min(1, w / 900);
      f.style.width = (w / s) + 'px'; f.style.height = (h / s) + 'px';
      f.style.transform = s < 1 ? `scale(${s})` : '';
    }
  };
  new ResizeObserver(fit).observe(document.querySelector('.mh-grid'));
  fit();
  if (isMtf) {
    // zurück zum einzelnen Chart (Logo, „×“, „Ein Chart“): der Coin der vier Charts geht mit (ab 1.9.14). Ohne „Symbol
    // koppeln“ hat das Layout keinen gemeinsamen Coin – dann bleibt der normale Chart, wie er war.
    const liveCoin = () => {
      if (!cfg[symKey]) return null;
      if (coin && coin.base) return coin;
      for (const f of frames()) { try { const s = f.contentWindow?.tqi?.state; if (s && s.base) return { base: s.base, market: s.market || '' }; } catch { /* Zelle lädt noch */ } }
      return null;
    };
    for (const a of document.querySelectorAll('a[href="./"]')) a.addEventListener('click', (e) => { const c = liveCoin(); if (!c) return; e.preventDefault(); location.href = chartUrl(c); });
  }
  // Design geändert (im normalen Chart oder in einer der Zellen von „4 Zeiteinheiten“): die Leiste folgt
  let themeT = 0;
  if (!isOf) window.addEventListener('storage', (e) => {
    if (e.key !== 'tqi-charts:v1') return;
    clearTimeout(themeT);
    themeT = setTimeout(() => { try { document.documentElement.dataset.theme = (storage.get('tqi-charts:v1', {}) || {}).theme || 'light'; } catch { /* egal */ } }, 200);
  });
  if (one) {
    // Handy-Ansicht: Knöpfe 30m · 1h · 4h · 1D schalten zwischen den vier Charts um
    const cells = [...document.querySelectorAll('.mh-cell')], tabs = [...document.querySelectorAll('.mh-tab')];
    const show = (i) => {
      cfg.mtfTab = i; storage.set(KEY, cfg);
      cells.forEach((c, k) => c.classList.toggle('on', k === i));
      tabs.forEach((b, k) => b.classList.toggle('on', k === i));
      if (!cells[i].firstElementChild) {
        // erste Öffnung in dieser Sitzung: mit dem Coin, den die anderen Charts gerade zeigen
        if (coin) presetCoin(MTF_SLOTS[i], coin);
        cells[i].innerHTML = frameHtml(i, mtfCells(coin).src[i]);
      }
      fit();
    };
    tabs.forEach((b, i) => b.onclick = () => show(i));
    // andere Zeiteinheit in einem Chart gewählt: der Knopf zeigt sie
    window.addEventListener('storage', (e) => { const i = MTF_SLOTS.findIndex(s => slotKey(s) === e.key); if (i >= 0) tabs[i].textContent = tabTf(i); });
  } else {
    // Leiste passt sich der Breite an (ab 1.9.13), damit nichts ineinander läuft: erst die Namen der Knöpfe rechts weg
    // (Symbol und Tooltip bleiben), dann „koppeln“ nur noch einmal davor, dann der Schriftzug; reicht das nicht (Handy),
    // bricht die Leiste um.
    const bar = document.querySelector('.mh-bar'), msg = document.getElementById('mhMsg');
    const fitBar = () => {
      bar.classList.remove('t1', 't2', 't3', 't4', 't5');
      for (let lv = 1; lv <= 5 && (bar.scrollWidth > bar.clientWidth + 1 || msg.scrollWidth > msg.clientWidth + 1); lv++) bar.classList.add('t' + lv);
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
    document.querySelectorAll('[data-lay]').forEach(b => b.onclick = () => { location.search = '?multi=' + b.dataset.lay; });
    document.querySelectorAll('[data-c]').forEach(b => b.onchange = () => {
      cfg[b.dataset.c] = b.checked;
      // „4 Zeiteinheiten“ ohne „Symbol koppeln“: jede Zelle behält ihren Coin, das Layout gibt keinen mehr vor
      if (b.dataset.c === 'symMtf' && !b.checked) { coin = null; delete cfg.mtfCoin; }
      storage.set(KEY, cfg);
      // Zeichnungen getrennt/gekoppelt: Zellen neu laden, damit sie den passenden Speicher lesen
      if (b.dataset.c === drawKey) {
        if (isMtf && b.checked) mergeCellDrawings();
        for (const f of frames()) f.contentWindow?.location.reload();
      }
    });
    document.querySelectorAll('[data-cf3]').forEach(b => b.onclick = () => { if (cfg.cf3 === b.dataset.cf3 || (!cfg.cf3 && b.dataset.cf3 === 'fp')) return; cfg.cf3 = b.dataset.cf3; storage.set(KEY, cfg); location.reload(); });
    // gespeicherte Layouts: speichern, laden, löschen
    const layBtn = document.getElementById('mhLay'), layMenu = document.getElementById('mhLayMenu');
    const esc = (x) => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const drawLayMenu = () => {
      const list = listLayouts();
      layMenu.innerHTML = `<div class="mi act" data-lsave="1">${ICON.plus}<span>Dieses Layout speichern …</span></div>${list.length ? '<div class="msep">Gespeicherte Layouts</div>' + list.map(x => `<div class="mi tpl" data-lload="${x.id}" title="Laden"><b>${esc(x.name)}</b><small>${esc(layoutInfo(x))}</small><button class="tb icon del" data-ldel="${x.id}" title="Löschen">${ICON.trash}</button></div>`).join('') : '<div class="mi muted"><span>Noch nichts gespeichert. Coins, Zeiteinheiten und Vorlagen der Zellen einstellen, dann speichern.</span></div>'}`;
    };
    layBtn.onclick = (e) => { e.stopPropagation(); drawLayMenu(); layMenu.hidden = !layMenu.hidden; };
    document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.mh-lay')) layMenu.hidden = true; });
    window.addEventListener('blur', () => { layMenu.hidden = true; });
    layMenu.onclick = (e) => {
      const del = e.target.closest('[data-ldel]');
      if (del) { e.stopPropagation(); const x = listLayouts().find(y => y.id === del.dataset.ldel); if (x && confirm(`Layout „${x.name}“ löschen?`)) { deleteLayout(x.id); drawLayMenu(); } return; }
      if (e.target.closest('[data-lsave]')) {
        const name = prompt('Name für dieses Layout (z. B. „4 Coins“ oder „BTC Orderflow“)', '');
        if (!name || !name.trim()) return;
        // Stand der offenen Zellen direkt lesen (ab 1.9.13): eine Zelle, die noch nie verändert wurde, hat noch nichts
        // gespeichert und fehlte sonst im Layout
        const live = {};
        for (const f of frames()) {
          try {
            const s = +(new URL(f.src, location.href).searchParams.get('slot') || 0), st = f.contentWindow?.tqi?.state;
            if (s && st && st.base) live[s] = st;
          } catch { /* Zelle lädt noch */ }
        }
        const it = saveLayout(name, snapshotLayout(L[0], live, cfg));
        say(it ? `Layout „${it.name}“ gespeichert` : 'Speichern nicht möglich');
        layMenu.hidden = true; return;
      }
      const ld = e.target.closest('[data-lload]');
      if (ld) { const x = listLayouts().find(y => y.id === ld.dataset.lload); if (x) { const url = loadLayout(x); if (url === location.search) location.reload(); else location.href = url; } }
    };
    const flipBtn = document.getElementById('mhFlip');
    if (flipBtn) flipBtn.onclick = () => {
      cfg.flip = !cfg.flip; storage.set(KEY, cfg);
      flipBtn.classList.toggle('on', cfg.flip);
      document.querySelector('.mh-grid').classList.toggle('flip', cfg.flip);
      fit();
    };
  }
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || !e.data || typeof e.data !== 'object') return;
    const m = e.data;
    // Preis-Alarm aus einer Zelle: hier im Hauptfenster klingeln (Ton ist hier sicher freigeschaltet)
    if (m.type === 'tqi-alarm' && typeof m.text === 'string') { ringBell(m.text.slice(0, 200)); return; }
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
    if (m.type === 'tqi-xhair' && !cfg.xhair) return;
    if (m.type === 'tqi-sym' && !cfg[symKey]) return;
    if (m.type !== 'tqi-xhair' && m.type !== 'tqi-sym') return;
    // „4 Zeiteinheiten“: den gewählten Coin merken – für Zellen, die erst später laden (Handy), und fürs nächste Öffnen
    if (isMtf && m.type === 'tqi-sym' && typeof m.base === 'string') { coin = { base: m.base, market: m.market || coin?.market || '' }; cfg.mtfCoin = coin; storage.set(KEY, cfg); }
    for (const f of frames()) if (f.contentWindow !== e.source) f.contentWindow?.postMessage(m, location.origin);
  });
}

function layIcon(k) {
  const r = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1"/>`;
  const body = k === '2h' ? r(4, 6, 9, 16) + r(15, 6, 9, 16) : k === '2v' ? r(5, 4, 18, 9) + r(5, 15, 18, 9) : k === '3' ? r(4, 6, 10, 16) + r(16, 6, 8, 7) + r(16, 15, 8, 7) : k === 'cf' ? r(3, 5, 13, 18) + r(18, 5, 7, 8) + '<path d="M19.5 7.5h4M19.5 9.5h3M19.5 11.5h4" stroke-width="1"/>' + r(18, 15, 7, 8) + '<path d="M20 17v4M22 16.5v5M24 18v3" stroke-width="1"/>' : k === 'of' ? r(3, 5, 12, 18) + r(17, 5, 8, 9) + r(17, 16, 3.5, 7) + r(21.5, 16, 3.5, 7) : k === 'of4' ? r(4, 5, 9, 8) + r(15, 5, 9, 8) + r(4, 15, 9, 8) + r(15, 15, 4, 8) + r(20, 15, 4, 8) : k === 'mtf' ? r(4, 5, 9, 8) + r(15, 5, 9, 8) + r(4, 15, 9, 8) + r(15, 15, 9, 8) + '<path d="M6 11.2h5M17 10h5M6 18.8h5M17 17.6h5" stroke-width="1.2"/>' : r(4, 5, 9, 8) + r(15, 5, 9, 8) + r(4, 15, 9, 8) + r(15, 15, 9, 8);
  return `<svg viewBox="0 0 28 28" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${body}</svg>`;
}
export { layIcon };

/** In einer Zelle: Fadenkreuz und Symbol an die anderen Zellen melden bzw. übernehmen. */
export function linkSlot(app, slot) {
  if (window.parent === window) return;
  let remote = false, lastSend = 0;
  app.chart.subscribeCrosshairMove((p) => {
    if (remote) return;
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
      app._tapCross = null;   // das Kreuz der anderen Zelle ersetzt ein hier angetipptes
      try {
        if (m.t == null || !app.bars.length) app.chart.clearCrosshairPosition();
        else {
          const bars = app.bars;
          let i = bars.length - 1;
          while (i > 0 && bars[i].t > m.t) i--;
          const b = bars[i];
          const price = m.base === app.state.base && Number.isFinite(m.price) ? m.price : b.c;
          app.chart.setCrosshairPosition(price, b.t / 1000, app.series);
        }
      } catch { /* egal */ }
      setTimeout(() => { remote = false; }, 0);
    } else if (m.type === 'tqi-sym' && (m.base !== app.state.base || m.market !== app.state.market)) {
      app._symRemote = true;
      app.setSymbol(m.base, m.market);
    }
  });
  // dem Layout melden, dass die Zelle bereit ist (Coin-Orderflow schickt dann den Coin des großen Charts)
  window.parent.postMessage({ type: 'tqi-ready', slot }, location.origin);
}
