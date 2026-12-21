// Mehrere Charts (wie TradingView-Layouts): 2 nebeneinander, 2 übereinander oder 4. Jede Zelle ist ein eigenes
// TQI Charts (Rahmen) mit eigener Zeiteinheit und eigenen Indikatoren. Zelle 1 = dein normaler Chart.
// Fadenkreuz und auf Wunsch Symbol werden zwischen den Zellen gekoppelt (postMessage über diese Seite).
// Zeichnungen sind je Zelle getrennt; „Zeichnungen koppeln“ legt sie wieder in einen gemeinsamen Speicher je Coin.
import { ICON } from './icons.js';
import { storage } from './util.js';
import { ringBell } from './alarmbell.js';

export const LAYOUTS = [['2h', '2 nebeneinander', 2, 1], ['2v', '2 übereinander', 1, 2], ['3', '3 (1 groß + 2)', 2, 2], ['4', '4 (2 × 2)', 2, 2], ['of', 'Orderflow wie ATAS: Heatmap · Footprint · Orderbuch + Tape', 2, 2], ['of4', 'Chart + Orderflow: Chart · Heatmap · Footprint · Orderbuch + Tape', 2, 2]];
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

export function hostMulti(lay) {
  const L = LAYOUTS.find(x => x[0] === lay) || LAYOUTS[3];
  const cfg = { xhair: true, sym: false, draw: false, ...(storage.get(KEY, {}) || {}), lay: L[0] };
  // 1.9.5: jede Zelle behält ihr eigenes Symbol (HYPE, SEI, BTC, ENA gleichzeitig) – „Symbol koppeln“ einmal aus
  if (!cfg.v5) { cfg.sym = false; cfg.v5 = 1; }
  storage.set(KEY, cfg);
  const isOf = L[0] === 'of' || L[0] === 'of4';
  const n = L[0] === '3' || L[0] === 'of' ? 3 : L[2] * L[3];
  let sym = 'NQ';
  try { const x = new XMLHttpRequest(); x.open('GET', '/api/status', false); x.send(); const j = JSON.parse(x.responseText); if (j && j.atas !== false && j.symbol) sym = j.symbol; } catch { /* nicht lokal */ }
  document.title = 'TQI Charts · ' + L[1];
  document.body.className = 'multi-host';
  // Orderflow-Layout immer dunkel (wie ATAS / Bookmap), sonst wie der Haupt-Chart
  try { const th = isOf ? 'dark' : ((storage.get('tqi-charts:v1', {}) || {}).theme || 'light'); document.documentElement.dataset.theme = th; } catch { /* egal */ }
  const OC = isOf ? ofCells(L[0], sym) : null;
  document.body.innerHTML = `
    <header class="mh-bar">
      <a class="brand" href="./" title="Zurück zu einem Chart">${ICON.candles}<span>TQI <b>Charts</b></span></a>
      <span class="sep"></span>
      ${LAYOUTS.map(([k, l]) => `<button class="tb ${k === L[0] ? 'on' : ''}" data-lay="${k}" title="${l}">${layIcon(k)}</button>`).join('')}
      <span class="sep"></span>
      <label class="chk"><input type="checkbox" data-c="xhair" ${cfg.xhair ? 'checked' : ''}><i></i><span>Fadenkreuz koppeln</span></label>
      <label class="chk" title="Aus: jede Zelle zeigt ihr eigenes Symbol. An: ein Symbolwechsel gilt für alle Zellen."><input type="checkbox" data-c="sym" ${cfg.sym ? 'checked' : ''}><i></i><span>Symbol koppeln</span></label>
      <label class="chk" title="Aus: jede Zelle hat eigene Zeichnungen. An: alle Zellen zeigen dieselben Zeichnungen je Coin."><input type="checkbox" data-c="draw" ${cfg.draw ? 'checked' : ''}><i></i><span>Zeichnungen koppeln</span></label>
      <div class="grow"></div>
      <span class="muted" id="mhMsg" style="font-size:12px"></span>
      <button class="tb ws" id="mhOpt" title="TQI Terminal (Options) auf dem anderen Bildschirm öffnen">${ICON.grid}<span>Options auf 2. Bildschirm</span></button>
      <a class="tb" href="./">${ICON.close}<span>Ein Chart</span></a>
    </header>
    <main class="mh-grid lay-${L[0]}">${Array.from({ length: n }, (_, i) => `<div class="mh-cell" data-slot="${i + 1}" ${isOf && i === n - 1 ? 'data-noscale="1"' : ''}><iframe title="${isOf ? OC.titles[i] : 'Chart ' + (i + 1)}" src="${isOf ? OC.src[i] : `index.html?slot=${i + 1}&embed=1`}"></iframe></div>`).join('')}</main>`;
  document.getElementById('mhOpt').onclick = async () => {
    const r = await openOnOtherScreen(location.origin + '/', 'tqi-options');
    const m = document.getElementById('mhMsg');
    m.textContent = !r.ok ? 'Fenster blockiert – Pop-ups für diese Seite erlauben' : r.placed ? '' : 'Tipp: Fenster mit Win + Umschalt + Pfeil auf den anderen Bildschirm schieben';
  };
  document.querySelectorAll('[data-lay]').forEach(b => b.onclick = () => { location.search = '?multi=' + b.dataset.lay; });
  document.querySelectorAll('[data-c]').forEach(b => b.onchange = () => {
    cfg[b.dataset.c] = b.checked; storage.set(KEY, cfg);
    // Zeichnungen getrennt/gekoppelt: Zellen neu laden, damit sie den passenden Speicher lesen
    if (b.dataset.c === 'draw') for (const f of frames()) f.contentWindow?.location.reload();
  });
  const frames = () => [...document.querySelectorAll('.mh-cell iframe')];
  // Desktop-Ansicht auch in schmalen Zellen: Rahmen breiter rendern und verkleinern
  const fit = () => {
    for (const f of frames()) {
      const c = f.parentElement, w = c.clientWidth, h = c.clientHeight;
      const s = c.dataset.noscale ? 1 : Math.min(1, w / 900);
      f.style.width = (w / s) + 'px'; f.style.height = (h / s) + 'px';
      f.style.transform = s < 1 ? `scale(${s})` : '';
    }
  };
  new ResizeObserver(fit).observe(document.querySelector('.mh-grid'));
  fit();
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || !e.data || typeof e.data !== 'object') return;
    const m = e.data;
    // Preis-Alarm aus einer Zelle: hier im Hauptfenster klingeln (Ton ist hier sicher freigeschaltet)
    if (m.type === 'tqi-alarm' && typeof m.text === 'string') { ringBell(m.text.slice(0, 200)); return; }
    if (m.type === 'tqi-xhair' && !cfg.xhair) return;
    if (m.type === 'tqi-sym' && !cfg.sym) return;
    if (m.type !== 'tqi-xhair' && m.type !== 'tqi-sym') return;
    for (const f of frames()) if (f.contentWindow !== e.source) f.contentWindow?.postMessage(m, location.origin);
  });
}

function layIcon(k) {
  const r = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1"/>`;
  const body = k === '2h' ? r(4, 6, 9, 16) + r(15, 6, 9, 16) : k === '2v' ? r(5, 4, 18, 9) + r(5, 15, 18, 9) : k === '3' ? r(4, 6, 10, 16) + r(16, 6, 8, 7) + r(16, 15, 8, 7) : k === 'of' ? r(3, 5, 12, 18) + r(17, 5, 8, 9) + r(17, 16, 3.5, 7) + r(21.5, 16, 3.5, 7) : k === 'of4' ? r(4, 5, 9, 8) + r(15, 5, 9, 8) + r(4, 15, 9, 8) + r(15, 15, 4, 8) + r(20, 15, 4, 8) : r(4, 5, 9, 8) + r(15, 5, 9, 8) + r(4, 15, 9, 8) + r(15, 15, 9, 8);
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
}
