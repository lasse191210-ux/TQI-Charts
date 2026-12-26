// Rechentests ab 1.9.15: gespeicherte Layouts (wie bei TradingView) und die Orderbuch-Spalte.
// Aufruf: node --test test/layout.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

// nachgestellter Browser-Speicher
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => { mem.set(k, String(v)); }, removeItem: (k) => { mem.delete(k); },
  key: (i) => [...mem.keys()][i] ?? null, get length() { return mem.size; },
};
const L = await import('../js/layouts.js');
const B = await import('../js/bookcol.js');
const read = (k) => JSON.parse(mem.get(k) || 'null');
const MULTI = 'tqi-charts:multi';
const cell = (o = {}) => ({ base: 'BTC', market: 'binance-perp', tf: '30m', chartType: 'candles', template: 'ex', theme: 'light', candles: 'sw', chartCol: { tapeUp: '#a3a6af', tapeDn: '#000000' }, lineCol: null, sp: 96, indicators: [{ type: 'footprint' }], watchlist: ['BTC'], ...o });

test('Layout merkt Coin, Zeiteinheit, Vorlage, Design, Zoom und Größen – aber keine Indikatoren', () => {
  mem.clear();
  const snap = L.snapshotLayout('ex', { 27: cell(), 28: cell({ tf: '1m', chartType: 'line', template: 'exheat', sp: 8, lineCol: '#131722' }) }, { xhair: true, sym: false, draw: false, sz: { ex: { c: 0.5 }, 4: { c: 0.3, r: 0.6 } }, exCoin: { base: 'BTC', market: 'binance-perp' } });
  assert.deepEqual(Object.keys(snap.cells), ['27', '28']);
  assert.deepEqual(snap.cells[27], { base: 'BTC', market: 'binance-perp', tf: '30m', chartType: 'candles', template: 'ex', theme: 'light', candles: 'sw', chartCol: { tapeUp: '#a3a6af', tapeDn: '#000000' }, sp: 96 });
  assert.equal(snap.cells[28].lineCol, '#131722');
  assert.deepEqual(snap.multi.sz, { c: 0.5 }, 'nur die Größen dieser Anordnung');
  assert.equal(snap.multi.xhair, true);
  assert.ok(!('indicators' in snap.cells[27]) && !('watchlist' in snap.cells[27]));
});

test('Speichern macht das Layout zum offenen seiner Anordnung; gleicher Name überschreibt', () => {
  mem.clear();
  assert.equal(L.activeLayout('ex'), null);
  const a = L.saveLayout('Mein Layout', L.snapshotLayout('ex', { 27: cell(), 28: cell() }, {}));
  assert.equal(L.activeLayout('ex').id, a.id);
  assert.equal(L.activeLayout(''), null, 'der einzelne Chart hat kein offenes Layout');
  assert.equal(L.activeLayout('4'), null);
  const b = L.saveLayout('mein layout', L.snapshotLayout('ex', { 27: cell({ tf: '15m' }), 28: cell() }, {}));
  assert.equal(b.id, a.id, 'gleicher Name (Groß-/Kleinschreibung egal) = dasselbe Layout');
  assert.equal(L.listLayouts().length, 1);
  assert.equal(L.listLayouts()[0].cells[27].tf, '15m');
  const c = L.saveLayout('Chart', L.snapshotLayout('', { 1: cell({ template: 'bild', rightOpen: true, rightPanel: 'tape' }) }));
  assert.equal(L.activeLayout('').id, c.id);
  assert.equal(L.activeLayout('ex').id, a.id, 'je Anordnung ein offenes Layout');
  assert.deepEqual(read(MULTI).act, { ex: a.id, 1: c.id });
  assert.equal(c.cells[1].rightPanel, 'tape');
  assert.equal(L.saveLayout('  ', L.snapshotLayout('', { 1: cell() })), null, 'ohne Namen wird nichts gespeichert');
});

test('Umbenennen: nicht auf einen vergebenen Namen; Löschen schließt das offene Layout', () => {
  mem.clear();
  const a = L.saveLayout('Eins', L.snapshotLayout('ex', { 27: cell(), 28: cell() }, {}));
  const b = L.saveLayout('Zwei', L.snapshotLayout('ex', { 27: cell(), 28: cell() }, {}));
  assert.equal(L.activeLayout('ex').id, b.id);
  assert.equal(L.renameLayout(b.id, 'eins'), false);
  assert.equal(L.renameLayout(b.id, '   '), false);
  assert.equal(L.renameLayout(b.id, 'Drei'), true);
  assert.equal(L.activeLayout('ex').name, 'Drei');
  L.deleteLayout(a.id);
  assert.equal(L.activeLayout('ex').id, b.id, 'ein anderes Layout zu löschen ändert das offene nicht');
  L.deleteLayout(b.id);
  assert.equal(L.activeLayout('ex'), null);
  assert.ok(!('ex' in read(MULTI).act));
  assert.equal(L.listLayouts().length, 0);
});

test('Laden: Größen und Coin des Layouts gelten; ein altes Layout (ohne Größen) lässt sie, wie sie sind', () => {
  mem.clear();
  mem.set(MULTI, JSON.stringify({ xhair: false, sz: { ex: { c: 0.3 }, 4: { c: 0.7 } }, exCoin: { base: 'SOL', market: 'bybit-perp' }, autoSave: true }));
  const a = L.saveLayout('Neu', L.snapshotLayout('ex', { 27: cell({ base: 'ETH' }), 28: cell({ base: 'ETH' }) }, { sz: { ex: { c: 0.55 } } }));
  mem.set(MULTI, JSON.stringify({ ...read(MULTI), sz: { ex: { c: 0.3 }, 4: { c: 0.7 } } }));
  assert.equal(L.loadLayout(a), '?multi=ex');
  let m = read(MULTI);
  assert.deepEqual(m.sz, { ex: { c: 0.55 }, 4: { c: 0.7 } }, 'Größen dieser Anordnung aus dem Layout, die anderer Anordnungen bleiben');
  assert.deepEqual(m.exCoin, { base: 'ETH', market: 'binance-perp' });
  assert.equal(m.autoSave, true, 'Schalter der Seite bleiben');
  assert.equal(m.act.ex, a.id);
  assert.equal(L.layoutPending(), true);
  assert.equal(L.takePending(27).base, 'ETH');
  assert.equal(L.takePending(28).base, 'ETH');
  assert.equal(L.layoutPending(), false, 'alle Zellen haben übernommen');
  // Layout im Format vor 1.9.15: ohne Größen, ohne Design
  const old = { id: 'alt', name: 'Alt', t: 1, lay: 'ex', cells: { 27: { base: 'BTC', market: 'binance-perp', tf: '30m', chartType: 'candles', template: 'ex' } }, multi: { xhair: false, sym: false, draw: false, flip: false, cf3: 'fp' } };
  mem.set('tqi-charts:layouts', JSON.stringify([...L.listLayouts(), old]));
  L.loadLayout(old);
  m = read(MULTI);
  assert.deepEqual(m.sz, { ex: { c: 0.55 }, 4: { c: 0.7 } });
  assert.equal(m.act.ex, 'alt');
  const c = L.takePending(27);
  assert.ok(!('theme' in c) && !('sp' in c), 'altes Layout bringt kein Design und keinen Zoom mit');
  // einzelner Chart
  const s = L.saveLayout('Chart', L.snapshotLayout('', { 1: cell() }));
  assert.equal(L.loadLayout(s), './');
  assert.equal(read(MULTI).act[1], s.id);
});

test('Kurzbeschreibung der Layouts', () => {
  mem.clear();
  const a = L.saveLayout('A', L.snapshotLayout('ex', { 27: cell({ base: 'HYPE' }), 28: cell({ base: 'HYPE', tf: '1m' }) }, {}));
  assert.equal(L.layoutInfo(a), 'Ausführung · HYPE');
  const b = L.saveLayout('B', L.snapshotLayout('2h', { 1: cell({ base: 'BTC', tf: '15m' }), 2: cell({ base: 'ETH', tf: '1h' }) }, {}));
  assert.equal(L.layoutInfo(b), '2 nebeneinander · BTC 15m, ETH 1h');
  assert.deepEqual(L.layoutSlots('ex'), [27, 28]);
});

test('„4 Charts“ mit Ausführung (ab 1.9.16): das Layout merkt die Spalte, ihre zwei Zellen und ihre Größen', () => {
  mem.clear();
  const four = { 21: cell({ template: 'mtf', tf: '30m' }), 22: cell({ template: 'mtf', tf: '1h' }), 23: cell({ template: 'mtf', tf: '4h' }), 24: cell({ template: 'mtf', tf: '1D' }) };
  const live = { ...four, 27: cell({ base: 'ETH' }), 28: cell({ base: 'ETH', tf: '1m', template: 'exheat' }) };
  assert.deepEqual(L.layoutSlots('mtf'), [21, 22, 23, 24]);
  assert.deepEqual(L.layoutSlots('mtf', { mtfEx: true }), [21, 22, 23, 24, 27, 28]);
  assert.deepEqual(L.layoutSlots('mtf', { mtfEx: false }), [21, 22, 23, 24]);
  assert.deepEqual(L.layoutSlots('ex', { mtfEx: true }), [27, 28], 'andere Anordnungen kümmert der Schalter nicht');
  assert.deepEqual(L.layoutSlots('4', { mtfEx: true }), [1, 2, 3, 4]);
  // mit Spalte: sechs Zellen, Schalter und Größen (x = Anteil der Spalte, xr = Anteil der Delta-Kerzen darin)
  const mit = L.snapshotLayout('mtf', live, { mtfEx: true, sz: { mtf: { c: 0.4, r: 0.45, x: 0.35, xr: 0.6 } } });
  assert.deepEqual(Object.keys(mit.cells), ['21', '22', '23', '24', '27', '28']);
  assert.equal(mit.multi.mtfEx, true);
  assert.deepEqual(mit.multi.sz, { c: 0.4, r: 0.45, x: 0.35, xr: 0.6 });
  // ohne Spalte: nur die vier Charts – auch wenn die Zellen der Ausführung offen waren oder noch gespeichert sind
  mem.set('tqi-charts:v1:s27', JSON.stringify(cell()));
  const ohne = L.snapshotLayout('mtf', live, { mtfEx: false });
  assert.deepEqual(Object.keys(ohne.cells), ['21', '22', '23', '24']);
  assert.equal(ohne.multi.mtfEx, false);
  assert.equal(L.snapshotLayout('mtf', four, {}).multi.mtfEx, false, 'ohne Angabe: aus');
  assert.ok(!('mtfEx' in L.snapshotLayout('4', { 1: cell() }, { mtfEx: true }).multi), 'der Schalter gehört nur zu den „4 Charts“');
  // Laden stellt den Schalter; ein Layout von vor 1.9.16 (ohne Angabe) lässt ihn, wie er ist
  const a = L.saveLayout('Mit', mit), b = L.saveLayout('Ohne', ohne);
  mem.set(MULTI, JSON.stringify({ mtfEx: false, symMtf: true }));
  assert.equal(L.loadLayout(a), '?multi=mtf');
  assert.equal(read(MULTI).mtfEx, true);
  assert.deepEqual(read(MULTI).sz.mtf, { c: 0.4, r: 0.45, x: 0.35, xr: 0.6 });
  assert.deepEqual(Object.keys(read('tqi-charts:layout-apply').cells), ['21', '22', '23', '24', '27', '28']);
  L.loadLayout(b);
  assert.equal(read(MULTI).mtfEx, false);
  const alt = { id: 'alt', name: 'Alt', lay: 'mtf', cells: { 21: cell(), 22: cell(), 23: cell(), 24: cell() }, multi: { xhair: false, sym: false, draw: false, symMtf: true, drawMtf: true } };
  mem.set(MULTI, JSON.stringify({ mtfEx: true }));
  L.loadLayout(alt);
  assert.equal(read(MULTI).mtfEx, true, 'altes Layout ohne Angabe lässt die Spalte, wie sie ist');
  // Kurzbeschreibung nennt die Spalte
  assert.ok(L.layoutInfo(a).endsWith(' · mit Ausführung'), L.layoutInfo(a));
  assert.ok(!L.layoutInfo(b).includes('Ausführung'), L.layoutInfo(b));
});

test('Orderbuch-Spalte: Schritt der Zeilen ist glatt und nie kleiner als verlangt', () => {
  for (const [x, want] of [[0.7, 1], [1, 1], [1.2, 2], [2.1, 2.5], [2.6, 5], [5.5, 10], [37, 50], [100, 100], [130, 200], [0.013, 0.02], [0.00041, 0.0005], [9999, 10000]]) {
    const s = B.stepAtLeast(x);
    assert.ok(Math.abs(s - want) < want * 1e-9, `Schritt für ${x}: ${s} statt ${want}`);
    assert.ok(s >= x * (1 - 1e-9));
  }
  assert.equal(B.stepAtLeast(0), 1);
  assert.equal(B.stepAtLeast(NaN), 1);
});

test('Orderbuch-Spalte: Buch in Zeilen zusammenfassen (Summe bleibt, Spread-Zeile hat beide Seiten)', () => {
  const bids = [], asks = [];
  for (let i = 0; i < 400; i++) { bids.push([84520 - 0.1 - i * 0.5, 0.5 + (i % 3)]); asks.push([84520 + 0.1 + i * 0.5, 0.25 + (i % 4)]); }
  const rows = B.groupBook({ bids, asks }, 100);
  let sb = 0, sa = 0;
  for (const r of rows.values()) { sb += r[0]; sa += r[1]; }
  const tot = (arr) => arr.reduce((s, x) => s + x[1], 0);
  assert.ok(Math.abs(sb - tot(bids)) < 1e-9 && Math.abs(sa - tot(asks)) < 1e-9, 'nichts geht verloren');
  const mid = rows.get(845);   // Zeile 84.500 … 84.600: Bids bis 84.519,9 und Asks ab 84.520,1
  assert.ok(mid[0] > 0 && mid[1] > 0);
  assert.equal(rows.get(846)[0], 0, 'über dem Kurs nur Asks');
  assert.equal(rows.get(844)[1], 0, 'unter dem Kurs nur Bids');
  // Preis genau auf der Grenze gehört zur oberen Zeile
  assert.deepEqual([...B.groupBook({ bids: [[84500, 2]], asks: [[84600, 3]] }, 100)], [[845, [2, 0]], [846, [0, 3]]]);
  assert.equal(B.groupBook(null, 100).size, 0);
  assert.equal(B.groupBook({ bids, asks }, 0).size, 0);
});

test('Orderbuch-Spalte: Zahlenformat richtet sich nach der größten Zeile', () => {
  assert.equal(B.qtyDec(94), 0); assert.equal(B.qtyDec(12), 1); assert.equal(B.qtyDec(0.8), 2); assert.equal(B.qtyDec(0.05), 3);
  assert.equal(B.fmtQty(13.4, 0), '13'); assert.equal(B.fmtQty(4.26, 1), '4,3'); assert.equal(B.fmtQty(1234567, 0), '1,2 M');
});
