// Gespeicherte Layouts (ab 1.9.7): Anordnung (ein Chart, 2, 3, 4, Coin-Orderflow …) mit Coin, Börse, Zeiteinheit, Chart-Art
// und Vorlage jeder Zelle unter einem Namen merken, ein Klick lädt alles wieder. Die Indikatoren selbst hängen an der
// Vorlage (überall gleich), deshalb merkt das Layout nur, welche Vorlage in welcher Zelle liegt.
import { storage } from './util.js';

export const LAYOUTS_KEY = 'tqi-charts:layouts';
const APPLY_KEY = 'tqi-charts:layout-apply';
const MULTI_KEY = 'tqi-charts:multi';
const FIELDS = ['base', 'market', 'tf', 'chartType', 'template'];
/** Speicher-Nummern der Zellen je Anordnung ('' = ein Chart). */
export const layoutSlots = (lay) => ({ '': [1], '2h': [1, 2], '2v': [1, 2], 3: [1, 2, 3], 4: [1, 2, 3, 4], cf: [1, 8, 9], of: [5, 6], of4: [7, 5, 6], mtf: [21, 22, 23, 24] }[lay] || [1]);
const LAY_NAME = { '': '1 Chart', '2h': '2 nebeneinander', '2v': '2 übereinander', 3: '1 groß + 2', 4: '2 × 2', mtf: '4 Zeiteinheiten', cf: 'Coin-Orderflow', of: 'Orderflow (ATAS)', of4: 'Chart + Orderflow (ATAS)' };
export const slotKey = (n) => (n > 1 ? 'tqi-charts:v1:s' + n : 'tqi-charts:v1');

export function listLayouts() {
  const l = storage.get(LAYOUTS_KEY, []);
  return Array.isArray(l) ? l.filter(x => x && x.id && x.name && x.cells) : [];
}
/** Kurzbeschreibung: „2 × 2 · HYPE 15m, SEI 15m, BTC 1h, ENA 15m“. */
export function layoutInfo(L) {
  const cells = layoutSlots(L.lay).map(n => L.cells[n]).filter(Boolean);
  const coins = cells.map(c => `${c.base || '?'} ${c.chartType === 'tpo' ? 'TPO' : c.tf || ''}`.trim());
  const uniq = L.lay === 'cf' ? coins.slice(0, 1) : coins;
  return `${LAY_NAME[L.lay] || L.lay} · ${uniq.join(', ')}`;
}
/**
 * Aktuellen Stand festhalten. lay = Anordnung ('' = ein Chart), live = { Nummer: Stand } für Zellen, deren Stand noch
 * nicht gespeichert ist (der offene Chart), multi = Schalter der Layout-Seite (Fadenkreuz, Symbol, Zeichnungen, Seiten).
 */
export function snapshotLayout(lay, live = {}, multi = null) {
  const cells = {};
  for (const n of layoutSlots(lay)) {
    const st = live[n] || storage.get(slotKey(n), null);
    if (!st) continue;
    cells[n] = Object.fromEntries(FIELDS.filter(k => st[k] != null).map(k => [k, st[k]]));
  }
  const m = multi || storage.get(MULTI_KEY, {}) || {};
  // Fadenkreuz: ab 1.9.12 nur gekoppelt, wenn der Schalter an ist; symMtf / drawMtf = „Symbol koppeln“ und „Zeichnungen
  // koppeln“ im Layout „4 Zeiteinheiten“ (eigene Schalter, anfangs an)
  return { lay, cells, multi: lay ? { xhair: m.xhair === true, sym: !!m.sym, draw: !!m.draw, flip: !!m.flip, cf3: m.cf3 || 'fp', ...(lay === 'mtf' ? { symMtf: m.symMtf !== false, drawMtf: m.drawMtf !== false } : {}) } : null };
}
/** Unter einem Namen speichern (gleicher Name wird ersetzt). Gibt den Eintrag zurück. */
export function saveLayout(name, snap) {
  const nm = String(name || '').trim().slice(0, 40);
  if (!nm || !snap || !Object.keys(snap.cells || {}).length) return null;
  const list = listLayouts();
  const old = list.find(x => x.name.toLowerCase() === nm.toLowerCase());
  const item = { id: old ? old.id : Math.random().toString(36).slice(2, 10), name: nm, t: Date.now(), ...snap };
  storage.set(LAYOUTS_KEY, old ? list.map(x => (x === old ? item : x)) : [...list, item].slice(-30));
  return item;
}
export function deleteLayout(id) { storage.set(LAYOUTS_KEY, listLayouts().filter(x => x.id !== id)); }
/**
 * Layout laden: Auftrag für die Zellen hinterlegen (jede Zelle stellt sich beim Start selbst um) und die Adresse
 * zurückgeben, die zu öffnen ist ('./' = ein Chart, '?multi=4' …).
 */
export function loadLayout(L) {
  storage.set(APPLY_KEY, { id: L.id, t: Date.now(), cells: L.cells });
  // „4 Zeiteinheiten“: der Coin des gespeicherten Layouts gilt (nicht der zuletzt im Layout gewählte)
  const c = L.lay === 'mtf' ? L.cells[21] : null;
  if (L.lay) storage.set(MULTI_KEY, { ...(storage.get(MULTI_KEY, {}) || {}), ...(L.multi || {}), v5: 1, ...(L.lay === 'mtf' ? { mtfCoin: c && c.base ? { base: c.base, market: c.market || '' } : undefined } : {}) });
  return L.lay ? '?multi=' + encodeURIComponent(L.lay) : './';
}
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
