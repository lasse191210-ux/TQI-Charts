// Rechentests ab 1.9.15: „Starkes Delta markieren“ im Footprint (Rahmen um starke Preisstufen und um das Delta starker
// Kerzen in der Tabelle); ab 1.9.17: „Delta als Balken“ (Länge = Stärke des Deltas der Preisstufe).
// Gezeichnet wird auf eine nachgestellte Zeichenfläche, die jeden Aufruf mitschreibt.
// Aufruf: node --test test/footprint.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { drawFootprint } from '../js/render/footprint.js';

const MARK = '#ff9500';
/**
 * Zeichenfläche, die Rahmen (strokeRect) mit ihrer Farbe, gefüllte Flächen (fillRect) und alle Texte mit ihrer Schrift
 * merkt – bei Texten auch, auf welche Fläche gerade beschnitten ist (clip: [x, y, w, h] oder null).
 */
function canvas() {
  const ops = { rects: [], texts: [], fills: [] };
  let path = null, clip = null; const stack = [];
  const ctx = new Proxy({ strokeStyle: '', fillStyle: '', font: '', lineWidth: 1 }, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'measureText') return (s) => ({ width: String(s).length * 5 });
      if (k === 'strokeRect') return (x, y, w, h) => { ops.rects.push({ col: t.strokeStyle, x, y, w, h, lw: t.lineWidth }); };
      if (k === 'fillRect') return (x, y, w, h) => { ops.fills.push({ col: t.fillStyle, x, y, w, h }); };
      if (k === 'fillText') return (s, x, y) => { ops.texts.push({ s: String(s), x, y, font: t.font, col: t.fillStyle, clip }); };
      if (k === 'save') return () => { stack.push(clip); };
      if (k === 'restore') return () => { clip = stack.pop() ?? null; };
      if (k === 'beginPath') return () => { path = null; };
      if (k === 'rect') return (x, y, w, h) => { path = [x, y, w, h]; };
      if (k === 'clip') return () => { clip = path; };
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

// ---------------------------------------------------------------- Delta als Balken (ab 1.9.17)
// Maße der nachgestellten Fläche: Kerze i liegt bei x = 60 + 100·i, Spalte 94 breit, links 8 für die schmale Kerze →
// Zelle von x = 21 + 100·i, 86 breit; Zeile k von y = 900 − 30·(k + 1), Balkenhöhe 29.
const GREY = '#a3a6af', BLACK = '#000000', CELL_W = 86;
const cellX = (i) => 60 + i * 100 - 47 + 8;
const barsOf = (ops) => ops.fills.filter(f => (f.col === GREY || f.col === BLACK) && f.h === 29 && f.y < 880);
const rowOf = (f) => Math.round((900 - f.y - 0.5) / 30 - 1);

test('Delta als Balken: je größer das Delta, desto länger – vom linken Rand, Farbe nach Vorzeichen', () => {
  // eine Kerze: Delta 0, +20, −40, +80 … (die stärkste Stufe füllt bei „je Kerze“ die ganze Breite)
  const D = [0, 20, -40, 80, -10, 5, 0, 60, -80, 40];
  const bs = bars(1, (i, k) => D[k]);
  const b = barsOf(draw(bs, { fill: 'deltaBar', barScale: 'bar' }));
  const by = Object.fromEntries(b.map(f => [rowOf(f), f]));
  assert.deepEqual(Object.keys(by).map(Number).sort((x, y) => x - y), [1, 2, 3, 4, 5, 7, 8, 9], 'Stufen ohne Delta haben keinen Balken');
  for (const f of b) assert.equal(f.x, cellX(0), 'beginnt am linken Rand der Zelle');
  assert.equal(by[3].w, CELL_W); assert.equal(by[8].w, CELL_W);
  assert.ok(Math.abs(by[2].w - CELL_W / 2) < 1e-9, 'halbes Delta: halbe Länge');
  assert.ok(Math.abs(by[1].w - CELL_W / 4) < 1e-9);
  assert.ok(Math.abs(by[7].w - CELL_W * 0.75) < 1e-9);
  assert.ok(by[5].w >= 2 && by[5].w < CELL_W / 10, 'kleines Delta: kurzer Balken, aber sichtbar');
  assert.deepEqual([by[1].col, by[3].col, by[7].col, by[9].col], [GREY, GREY, GREY, GREY], 'Kauf-Überhang in der Plus-Farbe');
  assert.deepEqual([by[2].col, by[4].col, by[8].col], [BLACK, BLACK, BLACK], 'Verkauf-Überhang in der Minus-Farbe');
});

test('Delta als Balken: Länge über alle sichtbaren Kerzen vergleichbar – oder je Kerze', () => {
  // Kerze 0: stärkste Stufe 40, Kerze 1: stärkste Stufe 80
  const bs = bars(2, (i, k) => (k === 4 ? (i ? 80 : 40) : k === 6 ? (i ? -20 : -10) : 0));
  const len = (o) => { const b = barsOf(draw(bs, { fill: 'deltaBar', ...o })); return (i, k) => b.find(f => f.x === cellX(i) && rowOf(f) === k).w; };
  const all = len({});   // Vorgabe: alle sichtbaren Kerzen
  assert.equal(all(1, 4), CELL_W);
  assert.ok(Math.abs(all(0, 4) - CELL_W / 2) < 1e-9, 'halb so starkes Delta in der anderen Kerze: halbe Länge');
  assert.ok(Math.abs(all(1, 6) - CELL_W / 4) < 1e-9);
  const per = len({ barScale: 'bar' });
  assert.equal(per(0, 4), CELL_W, 'je Kerze: die stärkste Stufe jeder Kerze füllt die Breite');
  assert.equal(per(1, 4), CELL_W);
  assert.ok(Math.abs(per(0, 6) - CELL_W / 4) < 1e-9);
});

test('Delta als Balken: ein einzelner Ausreißer drückt die anderen Balken nicht zusammen', () => {
  // 8 Kerzen × 10 Stufen, überall Delta 10 – nur eine Stufe mit 1000
  const bs = bars(8, (i, k) => (i === 3 && k === 5 ? 1000 : 10));
  const b = barsOf(draw(bs, { fill: 'deltaBar' }));
  assert.equal(b.length, 80);
  assert.equal(b.find(f => f.x === cellX(3) && rowOf(f) === 5).w, CELL_W, 'der Ausreißer ist voll');
  assert.equal(b.filter(f => f.w === CELL_W).length, 80, 'die übrigen sind es auch (als „voll“ gilt das stärkste Fünfzigstel, hier 10)');
});

test('Delta als Balken: Zahlen neben dem Balken in der Schriftfarbe, auf dem Balken dunkel (hell) bzw. weiß (dunkel)', () => {
  const D = [0, 20, -40, 80, 0, 0, 0, 0, 0, 0];
  const ops = draw(bars(1, (i, k) => D[k]), { fill: 'deltaBar', barScale: 'bar' });
  const at = (k) => ops.texts.filter(t => Math.abs(t.y - (900 - 30 * k - 15)) < 0.01 && t.y < 880);
  // Stufe ohne Delta (Zeile 4): Zahlen einmal, ohne Beschnitt
  assert.ok(at(4).length >= 2 && at(4).every(t => t.clip === null));
  // Stufe 2 (Delta −40, schwarzer Balken über die halbe Zelle): alle Zahlen zweimal – normal und weiß, beschnitten auf den Balken
  const base = at(2).filter(t => t.clip === null), over = at(2).filter(t => t.clip);
  assert.deepEqual(base.map(t => t.s).sort(), over.map(t => t.s).sort());
  assert.ok(base.some(t => t.s === '70') && base.some(t => t.s === '30'), 'Bid 70 × Ask 30');
  assert.ok(base.filter(t => t.s !== '×').every(t => t.col === '#131722'), 'neben dem Balken: Schriftfarbe des Charts');
  assert.ok(over.every(t => t.col === '#ffffff'), 'auf dem schwarzen Balken: weiß');
  assert.deepEqual(over[0].clip, [cellX(0), 900 - 30 * 3 + 0.5, CELL_W / 2, 29], 'beschnitten genau auf den Balken');
  // Stufe 3 (Delta +80, grauer Balken): auf dem hellen Balken dunkel
  assert.ok(at(3).filter(t => t.clip).every(t => t.col === '#131722'));
  // die bisherige Art „volle Farbe“ bleibt, wie sie war: kein Balken-Beschnitt
  const solid = draw(bars(1, (i, k) => D[k]), {});
  assert.ok(solid.texts.every(t => t.clip === null));
});
