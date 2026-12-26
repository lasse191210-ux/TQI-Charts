// Workspace (ab 1.9.18): Fenster frei anordnen, wie in einem Terminal (Vorbild: MMT). Statt einer festen Ansicht
// stellst du dir die Fläche selbst zusammen: Chart, Delta-Kerzen, Heatmap, TPO, Tape – jedes als eigenes Fenster.
//  · andocken: Reiter ziehen und auf einem Feld loslassen (links / rechts / oben / unten = teilen, Mitte = als Reiter dazu)
//  · Größe: Trenner zwischen den Feldern ziehen · groß zeigen: Doppelklick auf den Reiter
//  · Kopplung: Fenster mit dem gleichen Farbpunkt zeigen denselben Coin – Coin in einem wechseln, alle folgen
//  · mehrere Workspaces (1 … 9, Alt + Zahl), jeder mit eigenen Fenstern; ein Workspace je Bildschirm möglich
// Jedes Fenster ist ein eigenes TQI Charts in einem Rahmen (wie die Zellen der Layouts) mit eigenem Speicher ab Nummer 40.
// Die Anordnung selbst rechnet js/wstree.js.
import { ICON, coinBadge } from './icons.js';
import { WS_SLOT0, WS_SLOT1 } from './config.js';
import { storage, escapeHtml as esc } from './util.js';
import { ringBell } from './alarmbell.js';
import { MARKETS } from './exchanges.js';
import { slotKey } from './layouts.js';
import { exCoinFor, openOnOtherScreen, presetCoin, chartUrl, MTF_TFS } from './multi.js';
import { leaf, leaves, winIds, findLeaf, removeWin, activate, dock, layout, resize, addAuto, zoneAt, zoneRect, repair, build } from './wstree.js';

export const WS_KEY = 'tqi-charts:ws';
const GAP = 4, HEAD = 28, EDGE = 18, MAX_WINS = 12, MAX_WS = 9;
const BTC = { base: 'BTC', market: 'binance-perp' };

/**
 * Arten von Fenstern. min = Breite, ab der das Fenster unverkleinert gezeigt wird (darunter wird es wie die Zellen der
 * Layouts verkleinert). coinOnly = braucht Börsen-Daten (kein NQ über ATAS). noSlot = hat keinen eigenen Speicher.
 */
export const WS_KINDS = {
  chart: { name: 'Chart', short: 'Chart', icon: 'candles', min: 900, tip: 'Kerzen-Chart mit deinen Indikatoren, Einzeichnungen und Alarmen. Zeiteinheit und Vorlage wählst du im Fenster.' },
  fp: { name: 'Delta-Kerzen (Footprint)', short: 'Delta', icon: 'footprint', min: 780, coinOnly: true, tip: 'Bid × Ask je Preisstufe, das Delta als Balken, starkes Delta umrahmt, unten Ask / Bid / Delta.' },
  heat: { name: 'Heatmap · Orderbuch · Tape', short: 'Heatmap', icon: 'heatmap', min: 780, coinOnly: true, tip: 'Orderbuch über die Zeit, große Orders als Kreise, Volumen und CVD – daneben das Orderbuch und das Tape.' },
  tpo: { name: 'TPO (Market Profile)', short: 'TPO', icon: 'tpo', min: 900, tip: 'Market Profile je Tag mit Value Area und POC. Eigene Einzeichnungen.' },
  flow: { name: 'Tape + Orderbuch', short: 'Tape', icon: 'tape', coinOnly: true, noSlot: true, noscale: true, tip: 'Jede Market-Order und das Orderbuch der Börse, ohne Chart.' },
};
/** Kopplungen: Fenster mit derselben Farbe zeigen denselben Coin. */
export const WS_LINKS = [null, { k: 'A', name: 'Blau' }, { k: 'B', name: 'Orange' }, { k: 'C', name: 'Grün' }, { k: 'D', name: 'Violett' }];
const chart4 = MTF_TFS.map(tf => ({ kind: 'chart', tpl: 'mtf', tf }));
/**
 * Vorgaben für einen neuen Workspace. tree: Zahl = Fenster (Stelle in wins), ['row' | 'col', Kind …], [Kind, Anteil].
 * draw: 'mtf' = der Workspace zeigt die Einzeichnungen der „4 Charts“ statt die des normalen Charts.
 */
export const WS_PRESETS = [
  { k: 'exec', name: 'Chart + Ausführung', tip: 'Links dein Chart, rechts die Delta-Kerzen, darunter Heatmap · Orderbuch · Tape', wins: [{ kind: 'chart' }, { kind: 'fp' }, { kind: 'heat' }], tree: ['row', [0, 0.5], [['col', [1, 0.5], [2, 0.5]], 0.5]] },
  { k: 'mtfx', name: '4 Zeiteinheiten + Ausführung', tip: '30 Min. · 1 Std. · 4 Std. · 1 Tag, rechts Delta-Kerzen und Heatmap · Orderbuch · Tape', draw: 'mtf', wins: [...chart4, { kind: 'fp' }, { kind: 'heat' }], tree: ['row', [['col', ['row', 0, 1], ['row', 2, 3]], 0.68], [['col', 4, 5], 0.32]] },
  { k: 'mtf', name: '4 Zeiteinheiten', tip: '30 Min. · 1 Std. · 4 Std. · 1 Tag – der VWAP geht je Chart eine Stufe höher', draw: 'mtf', wins: chart4, tree: ['col', ['row', 0, 1], ['row', 2, 3]] },
  { k: 'tape', name: 'Chart + Tape', tip: 'Links dein Chart, rechts Tape und Orderbuch der Börse', wins: [{ kind: 'chart' }, { kind: 'flow' }], tree: ['row', [0, 0.72], [1, 0.28]] },
];
const mapSpec = (s, ids) => (typeof s === 'number' ? ids[s] : s[0] === 'row' || s[0] === 'col' ? [s[0], ...s.slice(1).map(k => mapSpec(k, ids))] : [mapSpec(s[0], ids), s[1]]);

const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const enc = encodeURIComponent;
const coinOk = (c) => !!(c && typeof c.base === 'string' && /^[A-Za-z0-9@._:/-]{1,24}$/.test(c.base) && (!c.market || /^[a-z0-9-]{1,32}$/.test(c.market)));

function fixWs(w) {
  const wins = {};
  for (const [id, x] of Object.entries(w.wins || {})) if (x && WS_KINDS[x.kind] && Number.isInteger(+id) && +id > 0) wins[+id] = x;
  const ids = Object.keys(wins).map(Number), links = {};
  for (const [g, c] of Object.entries(w.links && typeof w.links === 'object' ? w.links : {})) if (WS_LINKS[+g] && coinOk(c)) links[+g] = { base: c.base, market: c.market || '' };
  return { id: String(w.id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'w0', name: String(w.name || 'Workspace').slice(0, 40), wins, links, root: repair(w.root, ids), max: wins[w.max] ? +w.max : null, tab: wins[w.tab] ? +w.tab : null, ...(w.draw === 'mtf' ? { draw: 'mtf' } : {}) };
}
/** Alle Workspaces aus dem Speicher (geprüft und repariert). */
export function loadStore() {
  const s = storage.get(WS_KEY, null);
  const st = s && typeof s === 'object' && Array.isArray(s.list) ? { v: 1, cur: s.cur || null, seq: +s.seq || 0, list: s.list, xhair: !!s.xhair } : { v: 1, cur: null, seq: 0, list: [], xhair: false };
  st.list = st.list.filter(w => w && w.id).map(fixWs);
  st.seq = Math.max(st.seq, 0, ...st.list.flatMap(w => Object.keys(w.wins).map(Number)));
  return st;
}
/** Adresse eines Fensters. coin = Coin für den ersten Start (danach steht er im Speicher des Fensters). */
export function winSrc(w, coin, draw) {
  const cq = coin && coin.base ? `&m=${enc(coin.market || '')}&b=${enc(coin.base)}` : '';
  if (w.kind === 'flow') return `index.html?view=flow&embed=1${cq}`;
  const base = `index.html?slot=${w.slot}&embed=1&ws=1${draw === 'mtf' ? '&in=mtf' : ''}`;
  if (w.kind === 'fp') return `${base}&ex=fp&tpl=ex&pin=1&tf=${enc(w.tf || '30m')}${cq}`;
  if (w.kind === 'heat') return `${base}&ex=heat&tpl=exheat&pin=1&tf=1m${cq}`;
  if (w.kind === 'tpo') return `${base}&tpl=tpo${cq}`;
  return `${base}${w.tpl ? '&tpl=' + enc(w.tpl) : ''}${w.tf ? '&tf=' + enc(w.tf) : ''}${cq}`;
}

export function hostWorkspace() {
  const q = new URLSearchParams(location.search);
  const mainSt = storage.get('tqi-charts:v1', {}) || {};
  const mainC = { base: mainSt.base, market: mainSt.market };
  // Handy oder schmales Fenster: ein Fenster in voller Größe, oben ein Knopf je Fenster
  const one = matchMedia('(max-width: 900px), (max-height: 500px) and (max-width: 1000px)').matches;
  let store = loadStore();
  let ws = null;
  const frames = new Map();   // Fenster-Nummer → { box, el, ready }
  let lastCells = [], lastSplits = [], dragK = -1;

  document.body.className = 'multi-host ws-host';
  try { document.documentElement.dataset.theme = mainSt.theme === 'dark' ? 'dark' : 'light'; } catch { /* egal */ }
  const brand = `<a class="brand" href="./" title="Zurück zu einem Chart">${ICON.candles}${one ? '' : '<span>TQI <b>Charts</b></span>'}</a>`;
  document.body.innerHTML = one ? `
    <header class="mh-bar one ws-bar1">${brand}
      <div class="mh-tabs ws-tabs1" id="wsTabs1"></div>
      <div class="grow"></div>
      <button class="tb" id="wsMore" title="Workspace, Fenster hinzufügen">${ICON.more}</button>
      <a class="tb" id="mhOne" href="./" title="Zurück zu einem Chart">${ICON.close}</a>
    </header>
    <main class="ws-desk one" id="wsDesk"><div class="ws-empty" id="wsEmpty"></div><div class="ws-heads" id="wsHeads"></div><div class="ws-splits" id="wsSplits"></div><div class="ws-drop" id="wsDrop" hidden></div></main>` : `
    <header class="mh-bar ws-bar">${brand}
      <span class="sep"></span>
      <div class="ws-list" id="wsList"></div>
      <span class="sep"></span>
      <button class="tb ws" id="wsAdd" title="Fenster hinzufügen: Chart, Delta-Kerzen, Heatmap, TPO, Tape">${ICON.plus}<span>Fenster</span></button>
      <span class="ws-chips" id="wsChips"></span>
      <label class="chk" title="Aus: das Fadenkreuz bleibt in dem Chart, über dem die Maus steht. An: es bewegt sich in den Charts mit derselben Kopplung mit."><input type="checkbox" id="wsX" ${store.xhair ? 'checked' : ''}><i></i><span>Fadenkreuz<em> koppeln</em></span></label>
      <div class="grow"></div>
      <span class="muted" id="mhMsg"></span>
      <button class="tb ws" id="wsMore" title="Workspace: umbenennen, Vorgaben, anderer Bildschirm, sichern">${ICON.layers}<span>Workspace</span></button>
      <a class="tb" id="mhOne" href="./" title="Zurück zu einem Chart">${ICON.close}<span>Ein Chart</span></a>
    </header>
    <main class="ws-desk" id="wsDesk"><div class="ws-empty" id="wsEmpty"></div><div class="ws-heads" id="wsHeads"></div><div class="ws-splits" id="wsSplits"></div><div class="ws-drop" id="wsDrop" hidden></div></main>`;
  const $ = (s) => document.querySelector(s);
  const desk = $('#wsDesk'), heads = $('#wsHeads'), splitsEl = $('#wsSplits'), dropEl = $('#wsDrop'), msg = $('#mhMsg');
  let sayT = 0;
  const say = (t) => { if (!msg) return; msg.textContent = t; clearTimeout(sayT); if (t) sayT = setTimeout(() => { msg.textContent = ''; }, 7000); };

  // ---------------------------------------------------------------- Speicher
  /** Stand festhalten: nur dieser Workspace wird ersetzt – was ein anderes Browser-Fenster an den übrigen geändert hat, bleibt. */
  const commit = () => {
    const s = loadStore();
    const i = s.list.findIndex(x => x.id === ws.id);
    if (i >= 0) s.list[i] = ws; else s.list.push(ws);
    s.seq = Math.max(s.seq, store.seq); s.cur = ws.id; s.xhair = !!store.xhair;
    store = s;
    storage.set(WS_KEY, s);
  };
  const nextId = () => { store.seq = Math.max(loadStore().seq, store.seq) + 1; return store.seq; };
  const allocSlot = (taken = []) => {
    const used = new Set(taken);
    for (const w of [...loadStore().list, ws].filter(Boolean)) for (const x of Object.values(w.wins)) if (x.slot) used.add(x.slot);
    for (let n = WS_SLOT0; n <= WS_SLOT1; n++) if (!used.has(n)) { storage.del(slotKey(n)); return n; }
    return 0;
  };
  const ids = () => Object.keys(ws.wins).map(Number);
  const order = () => { const o = winIds(ws.root); return [...o, ...ids().filter(i => !o.includes(i))]; };

  // ---------------------------------------------------------------- Coins und Kopplung
  /** Coin, den ein Fenster zeigen soll (der seiner Kopplung) – für Fenster mit Börsen-Daten nie NQ über ATAS. */
  const coinFor = (w, fresh) => {
    const K = WS_KINDS[w.kind], g = w.link ? ws.links[w.link] : null;
    if (K.coinOnly) return exCoinFor(g, mainC) || (fresh ? exCoinFor(mainC, mainC) || BTC : null);
    // (ein Coin, dessen Börse es hier nicht gibt – z. B. NQ über ATAS auf der öffentlichen Seite – wird keinem Fenster aufgezwungen)
    return g && g.base && MARKETS[g.market] ? g : null;
  };
  const liveState = (id) => {
    const f = frames.get(id), w = ws.wins[id];
    try { const cw = f?.el.contentWindow, st = cw?.tqi?.state || cw?.tqiFlow?.state; if (st && st.base) return st; } catch { /* lädt noch */ }
    return w && w.slot ? storage.get(slotKey(w.slot), null) : null;
  };
  const sendCoin = (id, c) => {
    const w = ws.wins[id];
    if (!w) return;
    const cc = WS_KINDS[w.kind].coinOnly ? exCoinFor(c, mainC) : c;
    if (!cc || !cc.base || !MARKETS[cc.market]) return;
    const f = frames.get(id);
    if (f && f.ready) { try { f.el.contentWindow.postMessage({ type: 'tqi-sym', base: cc.base, market: cc.market }, location.origin); } catch { /* egal */ } }
    else if (!f && w.slot) presetCoin(w.slot, cc);   // (ein Fenster, das gerade lädt, bekommt den Coin, sobald es sich meldet)
  };
  const titleOf = (id) => {
    const w = ws.wins[id];
    if (!w) return '';
    const K = WS_KINDS[w.kind], st = liveState(id);
    const base = (st && st.base) || (w.link && ws.links[w.link] ? ws.links[w.link].base : '') || '';
    const tf = w.kind === 'chart' ? (st && st.chartType === 'tpo' ? 'TPO' : (st && st.tf) || w.tf || '') : w.kind === 'fp' ? (st && st.tf) || w.tf || '30m' : '';
    return [K.short, base, tf].filter(Boolean).join(' · ');
  };

  // ---------------------------------------------------------------- Fenster (Rahmen)
  const ensureFrame = (id) => {
    const w = ws.wins[id], K = WS_KINDS[w.kind];
    const fresh = !w.slot || !storage.get(slotKey(w.slot), null);
    const c = coinFor(w, fresh);
    if (w.slot && c) presetCoin(w.slot, c);
    const box = el(`<div class="ws-win" data-win="${id}"><iframe title="${esc(K.name)}" src="${winSrc(w, c, ws.draw)}"></iframe></div>`);
    desk.insertBefore(box, heads);
    const f = { box, el: box.firstElementChild, ready: false };
    frames.set(id, f);
    return f;
  };
  const dropFrames = () => { for (const f of frames.values()) f.box.remove(); frames.clear(); };
  const winOf = (src) => { for (const [id, f] of frames) if (f.el.contentWindow === src) return id; return null; };

  const tabHtml = (id, on) => {
    const w = ws.wins[id], L = WS_LINKS[w.link || 0];
    return `<div class="ws-tab${on ? ' on' : ''}" data-win="${id}" title="Ziehen: woanders andocken · Doppelklick: groß zeigen und zurück">`
      + `<button class="ws-dot${L ? ' l' + w.link : ''}" data-link="${id}" title="${L ? `Kopplung ${L.k} (${L.name}): gleicher Coin wie die anderen Fenster mit diesem Punkt` : 'Keine Kopplung: dieses Fenster hat seinen eigenen Coin'} – klicken zum Ändern"></button>`
      + `<span class="ws-tt">${esc(titleOf(id))}</span><button class="ws-x" data-close="${id}" title="Fenster schließen">${ICON.close}</button></div>`;
  };
  const emptyHtml = () => `<div class="ws-ebox"><h2>Dieser Workspace ist noch leer</h2><p>Womit willst du anfangen? Danach kannst du jedes Fenster verschieben, in der Größe ziehen, schließen und weitere über „Fenster“ hinzufügen.</p>
    <div class="ws-pre">${WS_PRESETS.map(p => `<button class="ws-card" data-preset="${p.k}"><b>${esc(p.name)}</b><small>${esc(p.tip)}</small></button>`).join('')}</div></div>`;

  function render() {
    const W = desk.clientWidth, H = desk.clientHeight;
    if (!W || !H || !ws) return;
    const all = ids();
    for (const [id, f] of frames) if (!ws.wins[id]) { f.box.remove(); frames.delete(id); }
    if (desk.classList.contains('empty') !== !all.length || (!all.length && !$('#wsEmpty').firstChild)) { desk.classList.toggle('empty', !all.length); $('#wsEmpty').innerHTML = all.length ? '' : emptyHtml(); }
    let cells = [], splits = [];
    if (one) {
      const id = ws.wins[ws.tab] ? ws.tab : order()[0];
      if (id != null) cells = [{ leaf: { t: 'tabs', wins: [id], act: id }, x: 0, y: 0, w: W, h: H, bare: true }];
    } else if (ws.max != null && ws.wins[ws.max] && findLeaf(ws.root, ws.max)) {
      cells = [{ leaf: { ...findLeaf(ws.root, ws.max), act: ws.max }, x: 0, y: 0, w: W, h: H }];
    } else ({ cells, splits } = layout(ws.root, { x: 0, y: 0, w: W, h: H }, GAP));
    lastCells = cells; lastSplits = splits;
    heads.innerHTML = cells.filter(c => !c.bare).map(c => `<div class="ws-head" style="left:${c.x}px;top:${c.y}px;width:${c.w}px">
      <div class="ws-tabrow">${c.leaf.wins.map(id => tabHtml(id, id === c.leaf.act)).join('')}</div>
      <button class="ws-hb" data-max="${c.leaf.act}" title="${ws.max != null ? 'Zurück zur Anordnung' : 'Fenster groß zeigen'} (auch: Doppelklick auf den Reiter)">${ws.max != null ? ICON.fullExit : ICON.full}</button></div>`).join('');
    const shown = new Set();
    for (const c of cells) {
      const id = c.leaf.act, K = WS_KINDS[ws.wins[id].kind], hh = c.bare ? 0 : HEAD, h = Math.max(0, c.h - hh);
      shown.add(id);
      const f = frames.get(id) || ensureFrame(id);
      Object.assign(f.box.style, { left: c.x + 'px', top: (c.y + hh) + 'px', width: c.w + 'px', height: h + 'px' });
      // schmale Fenster: breiter rendern und verkleinern, damit die Bedienung des Charts hineinpasst (wie die Zellen der Layouts)
      const s = one || K.noscale ? 1 : Math.min(1, c.w / K.min);
      f.el.style.width = (c.w / s) + 'px'; f.el.style.height = (h / s) + 'px'; f.el.style.transform = s < 1 ? `scale(${s})` : '';
    }
    for (const [id, f] of frames) f.box.classList.toggle('off', !shown.has(id));
    splitsEl.innerHTML = splits.map((s, k) => `<div class="ws-split ${s.dir}${k === dragK ? ' on' : ''}" data-k="${k}" style="left:${s.x}px;top:${s.y}px;width:${s.w}px;height:${s.h}px" title="Ziehen: Felder größer oder kleiner · Doppelklick: gleich groß"></div>`).join('');
    if (one) paintTabs1();
  }
  const refreshTitles = () => { for (const t of heads.querySelectorAll('.ws-tab')) { const s = t.querySelector('.ws-tt'), v = titleOf(+t.dataset.win); if (s && s.textContent !== v) s.textContent = v; } if (one) paintTabs1(); paintChips(); };

  // ---------------------------------------------------------------- Leiste
  const short1 = (id) => { const w = ws.wins[id], st = liveState(id); return w.kind === 'chart' ? (st && st.chartType !== 'tpo' && st.tf) || w.tf || 'Chart' : WS_KINDS[w.kind].short; };
  let tabs1Sig = '';
  // Handy: das Heatmap-Fenster hat zwei Knöpfe – Heatmap und Tape (dasselbe Fenster, das Tape dann bildschirmfüllend)
  let tapeOn = false;
  const sendView = (id) => {
    const f = frames.get(id), w = ws.wins[id];
    if (!one || !f || !f.ready || !w || w.kind !== 'heat') return;
    try { f.el.contentWindow.postMessage({ type: 'tqi-ex-view', view: tapeOn ? 'tape' : 'heat' }, location.origin); } catch { /* egal */ }
  };
  function paintTabs1() {
    const box = $('#wsTabs1');
    if (!box) return;
    const cur = ws.wins[ws.tab] ? ws.tab : order()[0];
    const btn = (id, on, label, view) => `<button class="tb mh-tab${on ? ' on' : ''}" data-win="${id}"${view ? ` data-view="${view}"` : ''} title="${esc(titleOf(id))}">${esc(label)}</button>`;
    const html = order().map(id => (ws.wins[id].kind === 'heat'
      ? btn(id, id === cur && !tapeOn, 'Heatmap') + btn(id, id === cur && tapeOn, 'Tape', 'tape')
      : btn(id, id === cur, short1(id)))).join('');
    if (html !== tabs1Sig) { tabs1Sig = html; box.innerHTML = html; }
  }
  let chipSig = '';
  function paintChips() {
    const box = $('#wsChips');
    if (!box) return;
    const used = [...new Set(Object.values(ws.wins).map(w => w.link).filter(Boolean))].sort();
    const html = used.map(g => {
      const c = ws.links[g], mk = c && MARKETS[c.market];
      return `<span class="ws-chip" title="Kopplung ${WS_LINKS[g].k} (${WS_LINKS[g].name}): diese Fenster zeigen denselben Coin. Coin in einem davon wechseln – die anderen folgen."><i class="ws-dot l${g}"></i>${c && c.base ? coinBadge(c.base, 16) + `<b>${esc(mk ? mk.ticker(c.base) : c.base)}</b>` : '<b>–</b>'}</span>`;
    }).join('');
    if (html !== chipSig) { chipSig = html; box.innerHTML = html; }
  }
  function paintBar() {
    document.title = 'TQI Charts · ' + ws.name;
    const list = $('#wsList');
    if (list) list.innerHTML = store.list.slice(0, MAX_WS).map((w, i) => `<button class="tb ws-w${w.id === ws.id ? ' on' : ''}" data-ws="${w.id}" title="Workspace „${esc(w.name)}“ · Alt + ${i + 1}${w.id === ws.id ? ' · Doppelklick: umbenennen' : ''}"><b>${i + 1}</b><span>${esc(w.name)}</span></button>`).join('')
      + (store.list.length < MAX_WS ? `<button class="tb ws-new" id="wsNew" title="Neuer Workspace">${ICON.plus}</button>` : '');
    chipSig = null; paintChips();
  }

  // ---------------------------------------------------------------- Fenster hinzufügen, schließen, groß zeigen
  const makeWin = (spec, taken) => {
    const K = WS_KINDS[spec.kind], w = { kind: spec.kind, link: 1 };
    if (spec.tpl) w.tpl = spec.tpl;
    if (spec.tf) w.tf = spec.tf;
    if (!K.noSlot) { w.slot = allocSlot(taken); if (!w.slot) return null; }
    return w;
  };
  function addWin(kind) {
    if (ids().length >= MAX_WINS) { say(`Mehr als ${MAX_WINS} Fenster in einem Workspace machen den Browser langsam – nimm dafür einen zweiten Workspace`); return null; }
    const w = makeWin({ kind }, []);
    if (!w) { say('Kein freier Speicher für ein weiteres Fenster'); return null; }
    const id = nextId();
    ws.wins[id] = w;
    ws.max = null; ws.tab = id;
    // (Handy: als Reiter in das letzte Feld – dort ist es der letzte Knopf)
    ws.root = one ? (ws.root ? dock(ws.root, id, leaves(ws.root).at(-1).wins[0], 'center') : leaf(id)) : addAuto(ws.root, id, { x: 0, y: 0, w: desk.clientWidth, h: desk.clientHeight }, GAP);
    commit(); render(); paintBar();
    return id;
  }
  function closeWin(id) {
    const w = ws.wins[id];
    if (!w) return;
    ws.root = removeWin(ws.root, id);
    delete ws.wins[id];
    if (ws.max === id) ws.max = null;
    if (ws.tab === id) ws.tab = null;
    const f = frames.get(id);
    if (f) { f.box.remove(); frames.delete(id); }
    // (der Rahmen speichert beim Schließen noch einmal: danach erst seinen Speicher leeren)
    if (w.slot) { storage.del(slotKey(w.slot)); setTimeout(() => { if (!loadStore().list.some(x => Object.values(x.wins).some(y => y.slot === w.slot))) storage.del(slotKey(w.slot)); }, 800); }
    commit(); render(); paintBar();
  }
  const toggleMax = (id) => { if (one || !ws.wins[id]) return; ws.max = ws.max === id ? null : id; if (ws.max != null) ws.root = activate(ws.root, id); commit(); render(); };
  function applyPreset(k, coin) {
    const P = WS_PRESETS.find(p => p.k === k);
    if (!P) return;
    for (const id of ids()) closeWin(id);
    const taken = [], made = [];
    for (const spec of P.wins) { const w = makeWin(spec, taken); if (!w) break; if (w.slot) taken.push(w.slot); const id = nextId(); ws.wins[id] = w; made.push(id); }
    ws.root = made.length === P.wins.length ? build(mapSpec(P.tree, made)) : repair(null, made);
    if (P.draw === 'mtf') ws.draw = 'mtf'; else delete ws.draw;
    if (coinOk(coin)) ws.links[1] = { base: coin.base, market: coin.market || '' };
    ws.max = null; ws.tab = made[0] ?? null;
    commit(); render(); paintBar();
  }

  // ---------------------------------------------------------------- Workspaces
  const newWs = (name) => ({ id: 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: String(name || '').trim().slice(0, 40) || 'Workspace', wins: {}, links: {}, root: null, max: null, tab: null });
  function openWs(id) {
    const fresh = loadStore(), next = fresh.list.find(x => x.id === id);
    if (!next || (ws && next.id === ws.id)) return;
    dropFrames();
    store = fresh; ws = next; store.cur = ws.id;
    storage.set(WS_KEY, store);
    history.replaceState(null, '', location.pathname + '?multi=ws&w=' + enc(ws.id));
    tabs1Sig = null; render(); paintBar();
  }
  function createWs() {
    if (loadStore().list.length >= MAX_WS) { say(`Mehr als ${MAX_WS} Workspaces gibt es nicht – lösche einen, den du nicht brauchst`); return; }
    const name = prompt('Name für den neuen Workspace (z. B. „BTC Ausführung“ oder „Übersicht“)', 'Workspace ' + (store.list.length + 1));
    if (name == null) return;
    const w = newWs(name);
    // der neue Workspace beginnt mit dem Coin, den du gerade ansiehst
    const c = ws && (ws.links[1] || Object.values(ws.links)[0]);
    if (c && c.base) w.links[1] = { base: c.base, market: c.market || '' };
    const s = loadStore(); s.list.push(w); storage.set(WS_KEY, s);
    openWs(w.id);
  }
  function renameWs() {
    const name = prompt('Neuer Name für diesen Workspace', ws.name);
    if (!name || !name.trim()) return;
    ws.name = name.trim().slice(0, 40); commit(); paintBar();
  }
  function duplicateWs() {
    if (loadStore().list.length >= MAX_WS) { say(`Mehr als ${MAX_WS} Workspaces gibt es nicht`); return; }
    const copy = newWs(ws.name + ' (Kopie)'), map = {}, taken = [];
    for (const id of order()) {
      const w = ws.wins[id], n = { ...w };
      if (w.slot) { n.slot = allocSlot(taken); if (!n.slot) continue; taken.push(n.slot); const st = storage.get(slotKey(w.slot), null) || liveState(id); if (st) storage.set(slotKey(n.slot), st); }
      const nid = nextId(); map[id] = nid; copy.wins[nid] = n;
    }
    const swap = (n) => (n.t === 'tabs' ? { ...n, wins: n.wins.map(x => map[x]).filter(x => x != null), act: map[n.act] } : { ...n, kids: n.kids.map(swap) });
    copy.root = repair(ws.root ? swap(ws.root) : null, Object.values(map));
    copy.links = JSON.parse(JSON.stringify(ws.links)); if (ws.draw) copy.draw = ws.draw;
    commit();
    const s = loadStore(); s.list.push(copy); s.seq = Math.max(s.seq, store.seq); storage.set(WS_KEY, s);
    openWs(copy.id);
    say(`Kopie angelegt: „${copy.name}“`);
  }
  function deleteWs() {
    if (!confirm(`Workspace „${ws.name}“ mit seinen ${ids().length} Fenstern löschen?`)) return;
    const gone = ws;
    dropFrames();
    for (const w of Object.values(gone.wins)) if (w.slot) storage.del(slotKey(w.slot));
    const s = loadStore(); s.list = s.list.filter(x => x.id !== gone.id);
    if (!s.list.length) s.list.push(newWs('Workspace 1'));
    s.cur = s.list[0].id; storage.set(WS_KEY, s);
    setTimeout(() => { for (const w of Object.values(gone.wins)) if (w.slot) storage.del(slotKey(w.slot)); }, 800);
    ws = null; openWs(s.cur);
  }
  function exportWs() {
    const wins = {}; for (const id of order()) { const w = ws.wins[id], st = liveState(id) || {}; wins[id] = { kind: w.kind, link: w.link || 0, ...(w.tpl ? { tpl: w.tpl } : {}), tf: st.tf || w.tf || undefined, base: st.base || undefined, market: st.market || undefined, template: st.template || undefined }; }
    const data = { app: 'TQI Charts', kind: 'workspace', v: 1, name: ws.name, draw: ws.draw || null, root: ws.root, wins, links: ws.links };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
    a.download = 'TQI Workspace ' + ws.name.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim() + '.json';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    say('Workspace als Datei gesichert');
  }
  /** Workspace aus einer gesicherten Datei anlegen (Text der Datei). Wirft bei ungültigem Inhalt. */
  function importWs(text) {
    const d = JSON.parse(text);
    if (!d || d.kind !== 'workspace' || !d.wins || typeof d.wins !== 'object') throw new Error('keine Workspace-Datei');
    if (loadStore().list.length >= MAX_WS) throw new Error(`mehr als ${MAX_WS} Workspaces gibt es nicht`);
    const w = newWs(d.name || 'Import'), map = {}, taken = [];
    for (const [oid, x] of Object.entries(d.wins).slice(0, MAX_WINS)) {
      if (!x || !WS_KINDS[x.kind]) continue;
      const tpl = typeof x.tpl === 'string' && /^[a-z0-9_-]{1,24}$/i.test(x.tpl) ? x.tpl : null, tf = typeof x.tf === 'string' && /^[0-9]{1,3}[mhDWM]$/.test(x.tf) ? x.tf : null;
      const n = makeWin({ kind: x.kind, tpl, tf }, taken);
      if (!n) break;
      if (n.slot) taken.push(n.slot);
      n.link = WS_LINKS[+x.link] ? +x.link : 0;
      const nid = nextId(); map[oid] = nid; w.wins[nid] = n;
    }
    const swap = (n) => (!n || typeof n !== 'object' ? null : n.t === 'tabs' && Array.isArray(n.wins) ? { t: 'tabs', wins: n.wins.map(x => map[x]).filter(x => x != null), act: map[n.act] } : Array.isArray(n.kids) ? { t: n.t === 'col' ? 'col' : 'row', kids: n.kids.map(swap).filter(Boolean), sz: Array.isArray(n.sz) ? n.sz.map(Number) : [] } : null);
    w.root = repair(swap(d.root), Object.values(map));
    for (const [g, c] of Object.entries(d.links && typeof d.links === 'object' ? d.links : {})) if (WS_LINKS[+g] && coinOk(c)) w.links[+g] = { base: c.base, market: c.market || '' };
    if (d.draw === 'mtf') w.draw = 'mtf';
    if (ws) commit();
    const s = loadStore(); s.list.push(w); s.seq = Math.max(s.seq, store.seq); storage.set(WS_KEY, s);
    openWs(w.id);
    return w;
  }

  // ---------------------------------------------------------------- Menüs
  let popEl = null;
  const closePop = () => { if (popEl) { popEl.remove(); popEl = null; } };
  function pop(anchor, html, onPick) {
    closePop();
    const m = el(`<div class="menu ws-pop">${html}</div>`);
    document.body.appendChild(m);
    const r = anchor.getBoundingClientRect();
    m.style.left = Math.max(6, Math.min(innerWidth - m.offsetWidth - 6, r.left)) + 'px';
    m.style.top = Math.max(6, Math.min(innerHeight - m.offsetHeight - 6, r.bottom + 4)) + 'px';
    m.onclick = (e) => { const it = e.target.closest('[data-a]'); if (!it) return; closePop(); onPick(it.dataset.a); };
    popEl = m; m._anchor = anchor;
  }
  document.addEventListener('pointerdown', (e) => { if (popEl && !popEl.contains(e.target) && !popEl._anchor.contains(e.target)) closePop(); }, true);
  window.addEventListener('blur', closePop);
  const menuBtn = (btn, open) => { if (btn) btn.onclick = () => { if (popEl && popEl._anchor === btn) closePop(); else open(btn); }; };
  const kindItems = () => Object.entries(WS_KINDS).map(([k, K]) => `<div class="mi tpl" data-a="add:${k}"><b>${esc(K.name)}</b><small>${esc(K.tip)}</small></div>`).join('');
  const onMenu = (a) => {
    const [k, v] = a.split(':');
    if (k === 'add') addWin(v);
    else if (k === 'ws') openWs(v);
    else if (k === 'new') createWs();
    else if (k === 'ren') renameWs();
    else if (k === 'dup') duplicateWs();
    else if (k === 'del') deleteWs();
    else if (k === 'close') { const id = ws.wins[ws.tab] ? ws.tab : order()[0]; if (id != null) closeWin(id); }
    else if (k === 'pre') { if (!ids().length || confirm('Die Fenster dieses Workspace werden durch die Vorgabe ersetzt. Fortfahren?')) applyPreset(v, ws.links[1] || mainC); }
    else if (k === 'draw') { if ((ws.draw || 'main') !== v) { if (v === 'mtf') ws.draw = 'mtf'; else delete ws.draw; commit(); dropFrames(); render(); say(v === 'mtf' ? 'Dieser Workspace zeigt jetzt die Einzeichnungen der „4 Charts“' : 'Dieser Workspace zeigt jetzt die Einzeichnungen des normalen Charts'); } }
    else if (k === 'scr') openOnOtherScreen(location.origin + location.pathname + '?multi=ws&w=' + enc(v), 'tqi-ws-' + v).then(r => say(!r.ok ? 'Fenster blockiert – Pop-ups für diese Seite erlauben' : r.placed ? '' : 'Tipp: Fenster mit Win + Umschalt + Pfeil auf den anderen Bildschirm schieben'));
    else if (k === 'exp') exportWs();
    else if (k === 'imp') { const inp = el('<input type="file" accept=".json,application/json" hidden>'); inp.onchange = async () => { try { const w = importWs(await inp.files[0].text()); say(`Workspace „${w.name}“ eingelesen`); } catch (err) { say('Einlesen nicht möglich: ' + (err.message || err)); } }; document.body.appendChild(inp); inp.click(); inp.remove(); }
    else if (k === 'go') location.search = '?multi=' + v;
  };
  menuBtn($('#wsAdd'), (b) => pop(b, kindItems(), onMenu));
  menuBtn($('#wsMore'), (b) => {
    const others = store.list.filter(x => x.id !== ws.id);
    const draw = ws.draw === 'mtf' ? 'mtf' : 'main';
    pop(b, (one ? `<div class="msep">Workspace</div>${store.list.map((w, i) => `<div class="mi${w.id === ws.id ? ' on' : ''}" data-a="ws:${w.id}"><span>${i + 1} · ${esc(w.name)}</span></div>`).join('')}
        <div class="mi act" data-a="new">${ICON.plus}<span>Neuer Workspace …</span></div>
        <div class="msep">Fenster hinzufügen</div>${kindItems()}
        ${ids().length ? `<div class="mi act" data-a="close">${ICON.trash}<span>Dieses Fenster schließen</span></div>` : ''}
        <div class="msep">Dieser Workspace</div>` : '')
      + `<div class="mi act" data-a="ren">${ICON.pencil}<span>Umbenennen …</span></div>
        <div class="mi act" data-a="dup">${ICON.copy}<span>Duplizieren</span></div>
        <div class="msep">Vorgabe laden (ersetzt die Fenster)</div>
        ${WS_PRESETS.map(p => `<div class="mi tpl" data-a="pre:${p.k}"><b>${esc(p.name)}</b><small>${esc(p.tip)}</small></div>`).join('')}
        <div class="msep">Einzeichnungen und Alarm-Linien in diesem Workspace</div>
        <div class="mi${draw === 'main' ? ' on' : ''}" data-a="draw:main"><span>wie im normalen Chart</span></div>
        <div class="mi${draw === 'mtf' ? ' on' : ''}" data-a="draw:mtf"><span>die der „4 Charts“</span></div>
        ${one ? '' : `<div class="msep">Auf einem anderen Bildschirm öffnen</div>${others.length ? others.map(w => `<div class="mi act" data-a="scr:${w.id}">${ICON.grid}<span>„${esc(w.name)}“</span></div>`).join('') : '<div class="mi muted"><span>Lege mit „+“ einen zweiten Workspace an – dann kannst du ihn hier auf den anderen Bildschirm holen.</span></div>'}`}
        <div class="msep">Sichern</div>
        <div class="mi act" data-a="exp">${ICON.download}<span>Als Datei sichern</span></div>
        <div class="mi act" data-a="imp">${ICON.share}<span>Aus Datei einlesen …</span></div>
        <div class="mi act" data-a="del">${ICON.trash}<span>Workspace löschen</span></div>
        <div class="msep">Feste Ansichten</div>
        <div class="mi act" data-a="go:mtf">${ICON.grid}<span>4 Charts</span></div>
        <div class="mi act" data-a="go:ex">${ICON.cols}<span>Ausführung</span></div>`, onMenu);
  });
  function linkMenu(id, anchor) {
    const w = ws.wins[id];
    pop(anchor, `<div class="msep">Kopplung: gleicher Coin in allen Fenstern mit dieser Farbe</div>`
      + WS_LINKS.map((L, g) => {
        const c = g ? ws.links[g] : null, mk = c && MARKETS[c.market];
        return `<div class="mi${(w.link || 0) === g ? ' on' : ''}" data-a="${g}"><i class="ws-dot${g ? ' l' + g : ''}"></i><span>${g ? `${L.k} · ${L.name}${c && c.base ? ' – ' + esc(mk ? mk.ticker(c.base) : c.base) : ''}` : 'Keine (eigener Coin)'}</span></div>`;
      }).join(''), (a) => {
      const g = +a;
      w.link = g;
      if (g) { const c = ws.links[g]; if (c && c.base) sendCoin(id, c); else { const st = liveState(id); if (st && st.base) ws.links[g] = { base: st.base, market: st.market || '' }; } }
      commit(); render(); paintBar();
    });
  }
  const list = $('#wsList');
  if (list) {
    let last = { id: null, t: 0 };
    list.onclick = (e) => {
      if (e.target.closest('#wsNew')) { createWs(); return; }
      const b = e.target.closest('[data-ws]');
      if (!b) return;
      const id = b.dataset.ws, now = performance.now();
      if (id === ws.id) { if (last.id === id && now - last.t < 450) { last = { id: null, t: 0 }; renameWs(); } else last = { id, t: now }; return; }
      last = { id: null, t: 0 };
      openWs(id);
    };
  }
  const xh = $('#wsX');
  if (xh) xh.onchange = () => { store.xhair = xh.checked; commit(); };
  const tabs1 = $('#wsTabs1');
  if (tabs1) tabs1.onclick = (e) => { const b = e.target.closest('[data-win]'); if (!b) return; ws.tab = +b.dataset.win; tapeOn = b.dataset.view === 'tape'; commit(); render(); sendView(ws.tab); };
  // zurück zum einzelnen Chart: der Coin der ersten Kopplung geht mit
  $('#mhOne').addEventListener('click', (e) => { const c = ws && (ws.links[1] || Object.values(ws.links)[0]); if (c && c.base) { e.preventDefault(); location.href = chartUrl(c); } });
  document.querySelector('.brand').addEventListener('click', (e) => { const c = ws && (ws.links[1] || Object.values(ws.links)[0]); if (c && c.base) { e.preventDefault(); location.href = chartUrl(c); } });

  // ---------------------------------------------------------------- Maus: Reiter, Andocken, Trenner
  desk.addEventListener('click', (e) => {
    const x = e.target.closest('[data-close]'); if (x) { closeWin(+x.dataset.close); return; }
    const d = e.target.closest('[data-link]'); if (d) { linkMenu(+d.dataset.link, d); return; }
    const m = e.target.closest('[data-max]'); if (m) { toggleMax(+m.dataset.max); return; }
    const p = e.target.closest('[data-preset]'); if (p) applyPreset(p.dataset.preset, ws.links[1] || mainC);
  });
  function beginDrag(id) {
    const ghost = el(`<div class="ws-ghost">${esc(titleOf(id))}</div>`);
    document.body.appendChild(ghost);
    const cells = lastCells, box = { x: 0, y: 0, w: desk.clientWidth, h: desk.clientHeight }, many = ids().length > 1;
    let target = null;
    return {
      at(cx, cy) {
        ghost.style.left = (cx + 14) + 'px'; ghost.style.top = (cy + 14) + 'px';
        const r = desk.getBoundingClientRect(), x = cx - r.left, y = cy - r.top;
        target = null;
        if (many && x >= 0 && y >= 0 && x <= box.w && y <= box.h) {
          const edge = x < EDGE ? 'left' : x > box.w - EDGE ? 'right' : y < EDGE ? 'top' : y > box.h - EDGE ? 'bottom' : null;
          const c = cells.find(k => x >= k.x && x <= k.x + k.w && y >= k.y && y <= k.y + k.h);
          if (edge) target = { win: null, zone: edge, rect: zoneRect(box, edge, true) };
          else if (c) {
            const zone = zoneAt(c, x, y), own = c.leaf.wins.includes(id);
            if (!own) target = { win: c.leaf.wins[0], zone, rect: zoneRect(c, zone) };
            else if (c.leaf.wins.length > 1 && zone !== 'center') target = { win: c.leaf.wins.find(v => v !== id), zone, rect: zoneRect(c, zone) };
          }
        }
        dropEl.hidden = !target;
        if (target) Object.assign(dropEl.style, { left: target.rect.x + 'px', top: target.rect.y + 'px', width: target.rect.w + 'px', height: target.rect.h + 'px' });
      },
      done(ok) {
        ghost.remove(); dropEl.hidden = true;
        if (ok && target) { ws.root = dock(ws.root, id, target.win, target.zone); commit(); render(); }
      },
    };
  }
  let lastDown = { id: null, t: 0 };
  heads.addEventListener('pointerdown', (e) => {
    const tab = e.target.closest('.ws-tab');
    if (!tab || e.button || e.target.closest('.ws-dot, .ws-x')) return;
    e.preventDefault();
    const id = +tab.dataset.win, now = performance.now();
    // Doppelklick selbst erkennen: der Reiter wird beim ersten Klick neu gezeichnet
    if (lastDown.id === id && now - lastDown.t < 400) { lastDown = { id: null, t: 0 }; toggleMax(id); return; }
    lastDown = { id, t: now };
    if (ws.max != null) { if (ws.max !== id) { ws.max = id; ws.root = activate(ws.root, id); commit(); render(); } return; }
    const lf = findLeaf(ws.root, id);
    if (lf && lf.act !== id) { ws.root = activate(ws.root, id); commit(); render(); }
    const x0 = e.clientX, y0 = e.clientY;
    let drag = null;
    desk.classList.add('press');
    const move = (ev) => {
      if (!drag) { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return; drag = beginDrag(id); }
      drag.at(ev.clientX, ev.clientY);
    };
    const end = (ev) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end); window.removeEventListener('keydown', key);
      desk.classList.remove('press');
      if (drag) drag.done(!!ev && ev.type === 'pointerup');
    };
    const key = (ev) => { if (ev.key === 'Escape') end(null); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end); window.addEventListener('keydown', key);
  });
  splitsEl.addEventListener('pointerdown', (e) => {
    const h = e.target.closest('.ws-split');
    if (!h || e.button) return;
    e.preventDefault();
    const k = +h.dataset.k, s = lastSplits[k], root0 = ws.root, p0 = s.dir === 'v' ? e.clientX : e.clientY;
    let d = 0, raf = 0;
    dragK = k; desk.classList.add('press'); h.classList.add('on');
    const move = (ev) => {
      d = ((s.dir === 'v' ? ev.clientX : ev.clientY) - p0) / Math.max(1, s.total);
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; ws.root = resize(root0, s.path, s.i, d); render(); });
    };
    const end = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      cancelAnimationFrame(raf); dragK = -1; desk.classList.remove('press');
      if (d !== 0) { ws.root = resize(root0, s.path, s.i, d); commit(); render(); } else h.classList.remove('on');
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  });
  // Doppelklick auf einen Trenner: die zwei Nachbarn gleich groß
  splitsEl.addEventListener('dblclick', (e) => {
    const h = e.target.closest('.ws-split');
    if (!h) return;
    const s = lastSplits[+h.dataset.k];
    let n = ws.root; for (const i of s.path) n = n.kids[i];
    ws.root = resize(ws.root, s.path, s.i, (n.sz[s.i] + n.sz[s.i + 1]) / 2 - n.sz[s.i]);
    commit(); render();
  });

  // ---------------------------------------------------------------- Nachrichten der Fenster
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || !e.data || typeof e.data !== 'object') return;
    const m = e.data;
    // Preis-Alarm aus einem Fenster: hier klingeln (der Ton ist hier sicher freigeschaltet)
    if (m.type === 'tqi-alarm' && typeof m.text === 'string') { ringBell(m.text.slice(0, 200), { base: typeof m.base === 'string' ? m.base : null, market: typeof m.market === 'string' ? m.market : null }); return; }
    const id = winOf(e.source), w = id != null ? ws.wins[id] : null;
    if (!w) return;
    if (m.type === 'tqi-ready' || m.type === 'tqi-flow-ready') {
      frames.get(id).ready = true;
      const c = coinFor(w, false);
      if (c) sendCoin(id, c);
      sendView(id);
      refreshTitles();
      return;
    }
    if (m.type === 'tqi-sym') {
      if (!coinOk(m)) return;
      const c = { base: m.base, market: m.market || '' };
      if (w.link) {
        ws.links[w.link] = c; commit();
        for (const oid of ids()) if (oid !== id && ws.wins[oid].link === w.link) sendCoin(oid, c);
      }
      setTimeout(refreshTitles, 60);
      return;
    }
    if (m.type === 'tqi-xhair') {
      // nur zwischen Charts derselben Kopplung – Delta-Kerzen und Heatmap behalten ihr eigenes Kreuz
      if (!store.xhair || !w.link || (w.kind !== 'chart' && w.kind !== 'tpo')) return;
      for (const [oid, f] of frames) { const o = ws.wins[oid]; if (oid !== id && f.ready && o && o.link === w.link && (o.kind === 'chart' || o.kind === 'tpo') && !f.box.classList.contains('off')) f.el.contentWindow?.postMessage(m, location.origin); }
      return;
    }
    if (m.type === 'tqi-save-layout') { say('Der Workspace speichert sich von allein'); return; }
    if (m.type === 'tqi-ws-key' && Number.isInteger(m.n)) { const x = store.list[m.n - 1]; if (x) openWs(x.id); }
  });
  window.addEventListener('keydown', (e) => {
    const m = /^Digit([1-9])$/.exec(e.code || '');
    if (m && e.altKey && !e.ctrlKey && !e.metaKey) { const x = store.list[+m[1] - 1]; if (x) { e.preventDefault(); openWs(x.id); } }
  });
  // ein anderes Browser-Fenster hat etwas geändert (Workspace dort umgebaut, neuer Workspace, Design des normalen Charts)
  window.addEventListener('storage', (e) => {
    if (e.key === 'tqi-charts:v1') { try { document.documentElement.dataset.theme = (storage.get('tqi-charts:v1', {}) || {}).theme === 'dark' ? 'dark' : 'light'; } catch { /* egal */ } return; }
    if (e.key && e.key.startsWith('tqi-charts:v1:s')) { setTimeout(refreshTitles, 50); return; }
    if (e.key !== WS_KEY || !ws) return;
    const fresh = loadStore(), mine = fresh.list.find(x => x.id === ws.id);
    store = fresh;
    if (xh) xh.checked = !!store.xhair;
    if (!mine) { const id = fresh.list[0] && fresh.list[0].id; ws = null; dropFrames(); if (id) openWs(id); return; }
    if (JSON.stringify(mine) !== JSON.stringify(ws)) { const redraw = (mine.draw || '') !== (ws.draw || ''); ws = mine; if (redraw) dropFrames(); render(); }
    paintBar();
  });
  new ResizeObserver(() => render()).observe(desk);
  // Leiste passt sich der Breite an: erst die Namen der anderen Workspaces weg, dann die Coins der Kopplungen, dann die
  // Beschriftungen der Knöpfe, zuletzt Schriftzug und Name
  const bar = document.querySelector('.ws-bar');
  if (bar) {
    const over = () => bar.scrollWidth > bar.clientWidth + 1;
    const fitBar = () => { bar.classList.remove('n1', 'n2', 'n3', 'n4'); for (let lv = 1; lv <= 4 && over(); lv++) bar.classList.add('n' + lv); };
    new ResizeObserver(fitBar).observe(bar);
    new MutationObserver(fitBar).observe($('#wsList'), { childList: true, subtree: true });
  }
  setInterval(() => { if (document.visibilityState === 'visible' && ws) refreshTitles(); }, 1500);

  // ---------------------------------------------------------------- Start
  // Coin des Charts, von dem man kommt (?multi=ws&b=…&m=…): die erste Kopplung zeigt ihn
  const qb = q.get('b'), qm = q.get('m');
  const from = qb && coinOk({ base: qb, market: qm || '' }) ? { base: qb, market: qm && MARKETS[qm] ? qm : (MARKETS[mainC.market] ? mainC.market : '') } : null;
  const want = q.get('w');
  const first = store.list.find(x => x.id === want) || store.list.find(x => x.id === store.cur) || store.list[0];
  if (first) {
    ws = first; store.cur = ws.id;
    if (from && Object.values(ws.wins).some(w => w.link === 1)) ws.links[1] = from;
    commit();
  } else {
    // allererster Aufruf: ein Workspace mit Chart, Delta-Kerzen und Heatmap – zum Ausprobieren und Umbauen
    ws = newWs('Workspace 1');
    applyPreset('exec', from || (coinOk(mainC) ? mainC : BTC));
  }
  history.replaceState(null, '', location.pathname + '?multi=ws&w=' + enc(ws.id));
  render(); paintBar();
  // (für Tests und zum Nachsehen in der Konsole)
  window.tqiWs = { get ws() { return ws; }, get store() { return store; }, frames, addWin, closeWin, openWs, applyPreset, importWs, render, toggleMax };
}
