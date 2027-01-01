// Gespeicherte Layouts (ab 1.9.7): Anordnung (ein Chart, 2, 3, 4, Coin-Orderflow …) mit Coin, Börse, Zeiteinheit, Chart-Art
// und Vorlage jeder Zelle unter einem Namen merken, ein Klick lädt alles wieder. Die Indikatoren selbst hängen an der
// Vorlage (überall gleich), deshalb merkt das Layout nur, welche Vorlage in welcher Zelle liegt.
// Ab 1.9.15 wie bei TradingView: das Layout merkt auch das Design (hell / dunkel, Kerzen, Farben), den Zoom, die
// Seitenleiste und die Größen der Felder; das zuletzt gespeicherte oder geladene Layout einer Anordnung ist das „offene“
// (Speichern überschreibt es mit einem Klick, auf Wunsch von allein).
// Ab 1.9.16 merkt ein Layout der „4 Charts“ auch, ob die Ausführung daneben steht, samt ihren zwei Zellen und Größen.
import { storage } from './util.js';

export const LAYOUTS_KEY = 'tqi-charts:layouts';
export const APPLY_KEY = 'tqi-charts:layout-apply';
const MULTI_KEY = 'tqi-charts:multi';
const FIELDS = ['base', 'market', 'tf', 'chartType', 'template', 'theme', 'candles', 'chartCol', 'lineCol', 'rightOpen', 'rightPanel', 'sp', 'trev'];   // trev (ab 1.9.21): Trend-Reversal-Kerzen
/**
 * Speicher-Nummern der Zellen je Anordnung ('' = ein Chart). multi = Schalter der Layout-Seite: stehen in den „4 Charts“
 * die beiden Zellen der Ausführung daneben (mtfEx, ab 1.9.16), gehören sie dazu.
 */
export const layoutSlots = (lay, multi = null) => {
  const s = { '': [1], '2h': [1, 2], '2v': [1, 2], 3: [1, 2, 3], 4: [1, 2, 3, 4], cf: [1, 8, 9], of: [5, 6], of4: [7, 5, 6], mtf: [21, 22, 23, 24], ex: [27, 28] }[lay] || [1];
  return lay === 'mtf' && multi && multi.mtfEx === true ? [...s, 27, 28] : s;
};
const LAY_NAME = { '': '1 Chart', '2h': '2 nebeneinander', '2v': '2 übereinander', 3: '1 groß + 2', 4: '2 × 2', mtf: '4 Zeiteinheiten', ex: 'Ausführung', cf: 'Coin-Orderflow', of: 'Orderflow (ATAS)', of4: 'Chart + Orderflow (ATAS)' };
export const slotKey = (n) => (n > 1 ? 'tqi-charts:v1:s' + n : 'tqi-charts:v1');
/** Layouts mit einem Coin für alle Zellen: Name des Eintrags im Speicher der Layout-Seite und die Zelle, die ihn vorgibt. */
const ONE_COIN = { mtf: ['mtfCoin', 21], ex: ['exCoin', 27] };

export function listLayouts() {
  const l = storage.get(LAYOUTS_KEY, []);
  return Array.isArray(l) ? l.filter(x => x && x.id && x.name && x.cells) : [];
}
/** Kurzbeschreibung: „2 × 2 · HYPE 15m, SEI 15m, BTC 1h, ENA 15m“. */
export function layoutInfo(L) {
  const cells = layoutSlots(L.lay).map(n => L.cells[n]).filter(Boolean);
  const coins = cells.map(c => `${c.base || '?'} ${c.chartType === 'tpo' ? 'TPO' : c.tf || ''}`.trim());
  const uniq = L.lay === 'cf' || L.lay === 'ex' ? [cells[0]?.base || '?'] : coins;
  return `${LAY_NAME[L.lay] || L.lay} · ${uniq.join(', ')}${L.lay === 'mtf' && L.multi && L.multi.mtfEx === true ? ' · mit Ausführung' : ''}`;
}
/** Das „offene“ Layout einer Anordnung ('' = ein Chart): zuletzt dort gespeichert oder geladen – oder null. */
export function activeLayout(lay = '') {
  const m = storage.get(MULTI_KEY, {}) || {};
  const id = m.act && typeof m.act === 'object' ? m.act[lay || '1'] : null;
  return (id && listLayouts().find(x => x.id === id && (x.lay || '') === (lay || ''))) || null;
}
export function setActiveLayout(lay, id) {
  const m = storage.get(MULTI_KEY, {}) || {};
  const act = { ...(m.act && typeof m.act === 'object' ? m.act : {}) };
  if (id) act[lay || '1'] = id; else delete act[lay || '1'];
  storage.set(MULTI_KEY, { ...m, act });
}
/** Umbenennen; false, wenn der Name leer ist oder schon ein anderes Layout so heißt. */
export function renameLayout(id, name) {
  const nm = String(name || '').trim().slice(0, 40), list = listLayouts();
  const it = list.find(x => x.id === id);
  if (!nm || !it || list.some(x => x !== it && x.name.toLowerCase() === nm.toLowerCase())) return false;
  storage.set(LAYOUTS_KEY, list.map(x => (x === it ? { ...x, name: nm } : x)));
  return true;
}
/**
 * Aktuellen Stand festhalten. lay = Anordnung ('' = ein Chart), live = { Nummer: Stand } für Zellen, deren Stand noch
 * nicht gespeichert ist (der offene Chart), multi = Schalter der Layout-Seite (Fadenkreuz, Symbol, Zeichnungen, Seiten).
 */
export function snapshotLayout(lay, live = {}, multi = null) {
  const cells = {};
  const m = multi || storage.get(MULTI_KEY, {}) || {};
  for (const n of layoutSlots(lay, m)) {
    const st = live[n] || storage.get(slotKey(n), null);
    if (!st) continue;
    cells[n] = Object.fromEntries(FIELDS.filter(k => st[k] != null).map(k => [k, st[k]]));
  }
  // Größen der Felder (ab 1.9.15): Anteil der ersten Spalte bzw. Zeile dieser Anordnung
  const sz = m.sz && typeof m.sz === 'object' && m.sz[lay] && typeof m.sz[lay] === 'object' ? { ...m.sz[lay] } : null;
  // Fadenkreuz: ab 1.9.12 nur gekoppelt, wenn der Schalter an ist; symMtf / drawMtf = „Symbol koppeln“ und „Zeichnungen
  // koppeln“ im Layout „4 Zeiteinheiten“ (eigene Schalter, anfangs an); mtfEx = die Ausführung steht daneben (ab 1.9.16)
  return { lay, cells, multi: lay ? { xhair: m.xhair === true, sym: !!m.sym, draw: !!m.draw, flip: !!m.flip, cf3: m.cf3 || 'fp', ...(lay === 'mtf' ? { symMtf: m.symMtf !== false, drawMtf: m.drawMtf !== false, mtfEx: m.mtfEx === true } : {}), ...(sz ? { sz } : {}) } : null };
}
/**
 * Unter einem Namen speichern (gleicher Name wird ersetzt). Gibt den Eintrag zurück; er ist danach das offene Layout
 * seiner Anordnung (ab 1.9.15).
 */
export function saveLayout(name, snap) {
  const nm = String(name || '').trim().slice(0, 40);
  if (!nm || !snap || !Object.keys(snap.cells || {}).length) return null;
  const list = listLayouts();
  const old = list.find(x => x.name.toLowerCase() === nm.toLowerCase());
  const item = { id: old ? old.id : Math.random().toString(36).slice(2, 10), name: nm, t: Date.now(), ...snap };
  if (!storage.set(LAYOUTS_KEY, old ? list.map(x => (x === old ? item : x)) : [...list, item].slice(-30))) return null;
  setActiveLayout(snap.lay || '', item.id);
  return item;
}
export function deleteLayout(id) {
  const it = listLayouts().find(x => x.id === id);
  storage.set(LAYOUTS_KEY, listLayouts().filter(x => x.id !== id));
  // war es das offene Layout seiner Anordnung, ist dort jetzt keins mehr offen
  const m = storage.get(MULTI_KEY, {}) || {};
  if (it && m.act && m.act[it.lay || '1'] === id) setActiveLayout(it.lay || '', null);
}
/**
 * Layout laden: Auftrag für die Zellen hinterlegen (jede Zelle stellt sich beim Start selbst um) und die Adresse
 * zurückgeben, die zu öffnen ist ('./' = ein Chart, '?multi=4' …).
 */
export function loadLayout(L) {
  storage.set(APPLY_KEY, { id: L.id, t: Date.now(), cells: L.cells });
  const old = storage.get(MULTI_KEY, {}) || {};
  // „4 Zeiteinheiten“ und „Ausführung“: der Coin des gespeicherten Layouts gilt (nicht der zuletzt im Layout gewählte)
  const one = ONE_COIN[L.lay], c = one ? L.cells[one[1]] : null;
  if (L.lay) {
    const { sz, ...sw } = L.multi || {};
    storage.set(MULTI_KEY, {
      ...old, ...sw, v5: 1,
      ...(one ? { [one[0]]: c && c.base ? { base: c.base, market: c.market || '' } : undefined } : {}),
      // (gespeichert wird es dort, wo alle vier zu sehen sind – „1 Chart groß“ ist danach wieder nur einen Klick entfernt)
      ...(L.lay === 'mtf' ? { mtfBig: false } : {}),
      // Größen der Felder: die des Layouts; ein Layout ohne Angabe (vor 1.9.15 gespeichert) lässt sie, wie sie sind
      ...(sz && typeof sz === 'object' ? { sz: { ...(old.sz && typeof old.sz === 'object' ? old.sz : {}), [L.lay]: sz } } : {}),
    });
  }
  setActiveLayout(L.lay || '', L.id);
  return L.lay ? '?multi=' + encodeURIComponent(L.lay) : './';
}
/** Wartet noch eine Zelle darauf, ein gerade geladenes Layout zu übernehmen? (so lange nicht von allein speichern) */
export function layoutPending() { const p = storage.get(APPLY_KEY, null); return !!(p && p.cells && Date.now() - p.t < 120000 && Object.keys(p.cells).length); }
/** Auftrag für diese Zelle (höchstens 2 Minuten alt) holen und abhaken. */
export function takePending(slot) {
  const p = storage.get(APPLY_KEY, null);
  if (!p || !p.cells || !(Date.now() - p.t < 120000)) { if (p) storage.del(APPLY_KEY); return null; }
  const c = p.cells[slot];
  if (!c) return null;
  const rest = { ...p.cells }; delete rest[slot];
  if (Object.keys(rest).length) storage.set(APPLY_KEY, { ...p, cells: rest }); else storage.del(APPLY_KEY);
  return c;
}
