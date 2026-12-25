// Rechentests ab 1.9.15: „Starkes Delta markieren“ im Footprint (Rahmen um starke Preisstufen und um das Delta starker
// Kerzen in der Tabelle). Gezeichnet wird auf eine nachgestellte Zeichenfläche, die jeden Aufruf mitschreibt.
// Aufruf: node --test test/footprint.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { drawFootprint } from '../js/render/footprint.js';

const MARK = '#ff9500';
/** Zeichenfläche, die Rahmen (strokeRect) mit ihrer Farbe und alle Texte mit ihrer Schrift merkt. */
function canvas() {
  const ops = { rects: [], texts: [] };
  const ctx = new Proxy({ strokeStyle: '', fillStyle: '', font: '', lineWidth: 1 }, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'measureText') return (s) => ({ width: String(s).length * 5 });
      if (k === 'strokeRect') return (x, y, w, h) => { ops.rects.push({ col: t.strokeStyle, x, y, w, h, lw: t.lineWidth }); };
      if (k === 'fillText') return (s, x, y) => { ops.texts.push({ s: String(s), x, y, font: t.font, col: t.fillStyle }); };
      return () => {};
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  return { ctx, ops };
}
/** n Kerzen à 10 Preisstufen; delta(i, k) gibt das Delta der Stufe (Volumen je Stufe 100). */
function bars(n, delta) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const cells = new Map();
    for (let k = 0; k < 10; k++) { const d = delta(i, k); cells.set(1000 + k, [50 - d / 2, 50 + d / 2]); }
    out.push({ i, t: i * 1800e3, o: 1000, h: 1010, l: 1000, c: 1005, cells });
  }
  return out;
}
const G = { xOf: (i) => 60 + i * 100, yOf: (p) => 900 - (p - 1000) * 30, spacing: 100, hr: 1, vr: 1, W: 1400, H: 1000, i0: 0, i1: 99, dark: false, bg: '#ffffff' };
const O = { mode: 'bidask', fill: 'deltaSolid', row: 1, statsPos: 'bottom', statsOrder: 'atas', sBuy: true, sSell: true, sDelta: true, sVol: true, posCol: '#a3a6af', negCol: '#000000', pocCol: '#5d606b', pocStyle: 'box', poc: true, strongCol: MARK, numSpacing: 56 };
const draw = (bs, o) => { const { ctx, ops } = canvas(); assert.equal(drawFootprint(ctx, { bars: bs, rb: 1, o: { ...O, ...o } }, G), true); return ops; };
const marks = (ops) => ops.rects.filter(r => r.col === MARK);

test('Starkes Delta aus: kein Rahmen in der Markier-Farbe', () => {
  const bs = bars(8, (i, k) => (i === 3 && k === 4 ? 90 : ((i * 7 + k * 3) % 9) - 4));
  assert.equal(marks(draw(bs, { strong: false })).length, 0);
  assert.equal(marks(draw(bs, {})).length, 0, 'Standard ist aus');
});

test('Automatisch: die größten 6 % der sichtbaren Preisstufen bekommen den Rahmen', () => {
  // 8 Kerzen × 10 Stufen = 80 Zellen; fünf davon mit sehr großem Delta (beide Richtungen)
  const big = new Set(['1|2', '3|4', '3|5', '6|0', '7|9']);
  const bs = bars(8, (i, k) => (big.has(i + '|' + k) ? (k % 2 ? -80 : 80) : ((i * 7 + k * 3) % 9) - 4));
  const m = marks(draw(bs, { strong: true, strongPct: 6 }));
  // Rahmen der Zellen (über der Tabelle); Zeile k liegt bei y = 900 − (k + 1) · 30
  const cells = m.filter(r => r.y < 880).map(r => Math.round((r.x - 60 + 47) / 100) + '|' + Math.round((900 - r.y) / 30 - 1)).sort();
  assert.deepEqual(cells, [...big].sort());
  for (const r of m.filter(q => q.y < 880)) assert.ok(r.lw >= 1.5 && r.w > 60, 'Rahmen ist kräftig und so breit wie die Zelle');
  // Zahlen der starken Stufe fett
  assert.ok(draw(bs, { strong: true }).texts.some(t => /^700 /.test(t.font) && t.s === '90'), 'starke Stufe: Zahlen fett (Ask 90)');
});

test('Feste Grenze: Delta je Preisstufe ab …', () => {
  const bs = bars(8, (i, k) => (i === 2 ? (k + 1) * 10 : 2));   // Kerze 2: Delta 10, 20 … 100
  const cells = (o) => marks(draw(bs, { strong: true, ...o })).filter(r => r.y < 880).length;
  assert.equal(cells({ strongMin: 60 }), 5, 'Delta 60 … 100');
  assert.equal(cells({ strongMin: 95 }), 1);
  assert.equal(cells({ strongMin: 500 }), 0);
});

test('Kerze mit starkem Delta: ihr Delta in der Tabelle ist umrahmt und fett', () => {
  // sieben ruhige Kerzen (Delta ±10 je Kerze), eine mit Delta +300
  const bs = bars(8, (i, k) => (i === 5 ? 30 : (k === 0 ? (i % 2 ? 10 : -10) : 0)));
  const ops = draw(bs, { strong: true, strongMin: 1e9 });
  const tbl = marks(ops).filter(r => r.y > 880);
  assert.equal(tbl.length, 1, 'genau eine Kerze');
  assert.ok(Math.abs(tbl[0].x + tbl[0].w / 2 - G.xOf(5)) < 2, 'unter Kerze 5');
  assert.ok(ops.texts.some(t => t.s === '+300' && /^800 /.test(t.font)), 'Delta fett');
  assert.equal(marks(draw(bs, { strong: false })).length, 0);
  // weniger als sechs Kerzen: zu wenig für einen Vergleich, nichts wird markiert
  assert.equal(marks(draw(bs.slice(3), { strong: true, strongMin: 1e9 })).filter(r => r.y > 880).length, 0);
});

test('Statistik unter der Kerze: starkes Delta fett in der Markier-Farbe', () => {
  const bs = bars(8, (i, k) => (i === 5 ? 30 : (k === 0 ? (i % 2 ? 10 : -10) : 0)));
  const ops = draw(bs, { strong: true, strongMin: 1e9, statsPos: 'candle' });
  const t = ops.texts.filter(x => x.col === MARK);
  assert.deepEqual(t.map(x => x.s), ['Δ +300']);
});
