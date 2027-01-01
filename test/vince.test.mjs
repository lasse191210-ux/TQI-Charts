// Rechentests für SFP und MSB nach dem Framework von WEB3 Vince (ab 1.9.19): node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { genMinuteBars, aggregateTo } from './synth.mjs';
import { sfp, msb, msbVince, msbAfterSfp, breakMark, atrSma, aggBars } from '../js/calc/levels.js';
import { DAY, MIN, HOUR } from '../js/util.js';

const T0 = Date.UTC(2026, 9, 1);
const m1 = genMinuteBars({ start: T0, end: T0 + 30 * DAY, seed: 11 });
const m5 = aggregateTo(m1, 5 * MIN), m30 = aggregateTo(m1, 30 * MIN), h1 = aggregateTo(m1, HOUR), h4 = aggregateTo(m1, 4 * HOUR);
/** Kerze aus Eröffnung, Hoch, Tief, Schluss. */
const K = (o, h, l, c) => ({ t: 0, o, h, l, c, v: 1 });
const stamp = (bars, ms = 5 * MIN, t0 = T0) => { bars.forEach((b, i) => { b.t = t0 + i * ms; }); return bars; };

test('aggBars: 30-Min.-Kerzen ergeben dieselben 1-Std.- und 4-Std.-Kerzen wie die Börse', () => {
  const a = aggBars(m30, HOUR), b = aggBars(m30, 4 * HOUR);
  assert.equal(a.length, h1.length);
  assert.equal(b.length, h4.length);
  for (const [x, y] of [[a, h1], [b, h4]]) for (let i = 0; i < x.length; i++) {
    assert.equal(x[i].t, y[i].t);
    for (const k of ['o', 'h', 'l', 'c']) assert.equal(x[i][k], y[i][k]);
    assert.ok(Math.abs(x[i].v - y[i].v) < 1e-6 * y[i].v);
  }
});

test('atrSma: Durchschnitt der True Range über 14 Kerzen, vorher NaN', () => {
  const av = atrSma(h1);
  for (let i = 0; i < 13; i++) assert.ok(Number.isNaN(av[i]));
  for (const i of [13, 14, 100, h1.length - 1]) {
    let s = 0;
    for (let k = i - 13; k <= i; k++) { const pc = k ? h1[k - 1].c : h1[k].c; s += Math.max(h1[k].h - h1[k].l, Math.abs(h1[k].h - pc), Math.abs(h1[k].l - pc)); }
    assert.ok(Math.abs(av[i] - s / 14) < 1e-9 * av[i]);
  }
});

test('Marke: Körper der letzten Gegenkerze vor dem Extrem, Doji zählt nicht, höchstens K Kerzen zurück', () => {
  const bars = stamp([
    K(100, 106, 99, 105),   // 0 steigend, Schluss 105
    K(105, 105.5, 100, 101), // 1 fallend
    K(101, 104, 100.5, 101.1), // 2 Doji (Körper 0,1 von 3,5 Spanne)
    K(101, 101.5, 96, 97),   // 3 fallend
    K(97, 97.5, 92, 93),     // 4 Tief-Kerze
  ]);
  assert.deepEqual(breakMark(bars, 4, true), [105, 0]);          // Doji (2) wird übersprungen → Kerze 0
  assert.deepEqual(breakMark(bars, 4, true, 20, 0), [101.1, 2]);  // ohne Doji-Regel zählt die kleine steigende Kerze
  assert.equal(breakMark(bars, 4, true, 3), null);                // nur 3 Kerzen zurück: Kerze 0 ist zu weit weg
  assert.deepEqual(breakMark(bars, 4, false), [97, 3]);           // für den Bruch nach unten: letzte fallende Kerze, Körper-Unterkante
});

test('MSB nach dem PDF: Schluss über dem Körper der letzten steigenden Kerze vor dem Tief; Docht allein zählt nicht; danach abwechselnd', () => {
  const bars = stamp([
    ...Array.from({ length: 14 }, () => K(110, 110.5, 109.5, 110)),   // 0–13 ruhig (damit es einen ATR gibt), keine Richtung
    K(110, 111, 108, 109), K(109, 110, 107, 108), K(108, 109, 106.5, 107),   // 14–16 fallend
    K(107, 109, 106.8, 108.5),   // 17 steigend, Schluss 108,5  ← Marke für den Bruch nach oben
    K(108.5, 108.6, 104, 104.5), // 18 fallend
    K(104.5, 105, 100, 101),     // 19 Tief 100
    K(101, 109.5, 100.8, 108),   // 20 Docht über 108,5, Schluss darunter → kein Bruch
    K(108, 110, 107.5, 109.5),   // 21 Schluss 109,5 > 108,5 → Bruch nach oben
    K(109.5, 112, 109, 111.5),   // 22 steigend, Hoch 112
    K(111.5, 111.8, 110.6, 110.8), // 23 fallend, Schluss 110,8 ← Marke für den Bruch nach unten (letzte fallende Kerze vor dem Hoch 113)
    K(110.8, 113, 110.7, 112.6), // 24 Hoch 113
    K(112.6, 112.8, 110.9, 111), // 25 Schluss 111 > 110,8 → noch kein Bruch
    K(111, 111.2, 109, 109.4),   // 26 Schluss 109,4 < 110,8 → Bruch nach unten
    K(109.4, 110, 108, 109),     // 27 (laufende Kerze)
  ]);
  const r = msbVince(bars, { margin: 0 });
  assert.deepEqual(r.map(x => [x.i, x.type, x.price, x.swingI, x.extI]), [[21, 'bull', 108.5, 17, 19], [26, 'bear', 110.8, 23, 24]]);
  assert.equal(r[0].ext, 100);
  assert.equal(r[1].ext, 113);
  assert.deepEqual([r[0].t, r[0].swingT], [bars[21].t, bars[17].t]);
  // „sauberer Schluss“: der ATR an Kerze 21 ist rund 2,7 → mit 0,5 × ATR reicht der Schluss 109,5 (1,0 über der Marke) nicht
  assert.ok(Math.abs(atrSma(bars)[21] - 37.5 / 14) < 1e-9);
  assert.equal(msbVince(bars.slice(0, 23), { margin: 0.5 }).length, 0);
  assert.equal(msbVince(bars.slice(0, 23), { margin: 0.3 }).length, 1);
  // die laufende (letzte) Kerze zählt nicht
  assert.equal(msbVince(bars.slice(0, 22), { margin: 0 }).length, 0);
  assert.equal(msbVince(bars.slice(0, 22), { margin: 0, includeLive: true }).length, 1);
});

/** Unabhängige Nachrechnung des MSB nach dem PDF (bewusst anders geschrieben). */
function msbRef(bars, margin, K = 20, doji = 0.1) {
  const av = atrSma(bars), out = [];
  const mark = (s, up) => {
    const cand = [];
    for (let k = Math.max(0, s - K); k < s; k++) { const b = bars[k], body = up ? b.c - b.o : b.o - b.c; if (body > 0 && b.h > b.l && body >= doji * (b.h - b.l)) cand.push(k); }
    return cand.length ? cand[cand.length - 1] : -1;
  };
  let d = 0, lowFrom = 0, highFrom = 0;   // ab welcher Kerze das laufende Tief / Hoch gesucht wird
  for (let i = 1; i < bars.length - 1; i++) {
    let s = lowFrom, u = highFrom;
    for (let k = lowFrom; k <= i; k++) if (bars[k].l <= bars[s].l) s = k;
    for (let k = highFrom; k <= i; k++) if (bars[k].h >= bars[u].h) u = k;
    const a = Number.isFinite(av[i]) ? av[i] : 0;
    const ku = d <= 0 ? mark(s, true) : -1;
    if (ku >= 0 && bars[i].c > bars[ku].c + margin * a) { out.push([i, 1, bars[ku].c, ku, s]); d = 1; highFrom = s; lowFrom = i; continue; }
    const kd = d >= 0 ? mark(u, false) : -1;
    if (kd >= 0 && bars[i].c < bars[kd].c - margin * a) { out.push([i, -1, bars[kd].c, kd, u]); d = -1; lowFrom = u; highFrom = i; }
  }
  return out;
}

test('MSB nach dem PDF gegen eine unabhängige Nachrechnung (5 Min., 30 Min., 1 Std.)', () => {
  for (const [bars, margin] of [[m5.slice(0, 3000), 0.05], [m30, 0.05], [h1, 0], [m5.slice(3000, 5000), 0.2]]) {
    const a = msbVince(bars, { margin }).map(x => [x.i, x.type === 'bull' ? 1 : -1, x.price, x.swingI, x.extI]);
    const b = msbRef(bars, margin);
    assert.ok(a.length > 20, 'zu wenige Brüche für einen Vergleich: ' + a.length);
    assert.deepEqual(a, b);
    for (let k = 1; k < a.length; k++) assert.notEqual(a[k][1], a[k - 1][1], 'Brüche wechseln sich ab');
  }
});

test('MSB nach dem PDF schaut nicht in die Zukunft: spätere Kerzen ändern frühere Brüche nicht', () => {
  const full = msbVince(m5.slice(0, 4000), { margin: 0.05 });
  for (const cut of [500, 1234, 2500, 3999]) {
    const part = msbVince(m5.slice(0, cut), { margin: 0.05 });
    assert.deepEqual(part, full.filter(x => x.i < cut - 1));
  }
});

test('SFP: „klar zurückschließen“ – ein knapper Schluss zurück zählt mit Abstand nicht mehr', () => {
  const mk = (h, l, c) => ({ t: 0, o: c, h, l, c, v: 1 });
  const bars = [];
  for (let i = 0; i < 14; i++) bars.push(mk(100 + (i % 2), 96 + (i % 2), 98 + (i % 2)));   // ruhige Kerzen, Spanne 4 → ATR 4
  bars.push(mk(110, 104, 106));                                                            // Swing-Hoch 110 (Index 14)
  for (let i = 0; i < 3; i++) bars.push(mk(105 - i, 101 - i, 103 - i));
  bars.push(mk(111, 107.5, 109.9));   // über 110, Schluss 109,9: nur 0,1 darunter
  bars.push(mk(108, 104, 106));
  stamp(bars, HOUR);
  assert.equal(sfp(bars, { strength: 3 }).length, 1);
  assert.equal(sfp(bars, { strength: 3, margin: 0.05 }).length, 0);     // 0,05 × ATR (rund 5,1) = 0,26 > 0,1
  const r = sfp(bars, { strength: 3, margin: 0.01 });                   // 0,01 × ATR = 0,05 < 0,1
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].i, r[0].type, r[0].price, r[0].ext, r[0].swingI], [18, 'bear', 110, 111, 14]);
});

test('Einstieg „SFP + MSB“: nach dem 1-Std.-SFP der erste 5-Min.-Schluss über der Marke; nimmt der Kurs das SFP-Tief vorher heraus, ist der Plan raus', () => {
  const H = HOUR, t = T0 + 10 * H;                // SFP-Kerze 10:00 bis 11:00
  const flat = (n, p) => Array.from({ length: n }, () => K(p, p + 0.5, p - 0.5, p));
  const build = (after) => stamp([
    ...flat(14, 105),                              // 08:50 … 09:55 (Index 0–13), ruhig, ATR rund 1
    K(105, 105.2, 104, 104.2),                     // 14 = 10:00 fallend
    K(104.2, 105.6, 104.1, 105.4),                 // 15 = 10:05 steigend, Schluss 105,4 ← Marke
    K(105.4, 105.5, 102, 102.5),                   // 16 fallend
    K(102.5, 103, 99, 100),                        // 17 = 10:15 Tief 99 (Extrem des SFP)
    ...flat(7, 101),                               // 18–24 = 10:20 … 10:50
    K(101, 103, 100.8, 102.8),                     // 25 = 10:55, letzte Kerze in der SFP-Kerze: Schluss 102,8 < 105,4
    ...after,
  ], 5 * MIN, t - 14 * 5 * MIN);
  const sfps = [{ t, type: 'bull' }];
  // a) Bruch in der dritten Kerze nach dem Stundenschluss
  let bars = build([K(102.8, 104, 102.5, 103.8), K(103.8, 105.9, 103.5, 105.3), K(105.3, 107, 105.2, 106.8), K(106.8, 107.5, 106, 107), K(107, 107.2, 106.5, 107)]);
  let r = msbAfterSfp(sfps, H, bars, 5 * MIN, { margin: 0.05 });
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].i, r[0].type, r[0].price, r[0].swingI, r[0].extI, r[0].ext, r[0].sfpT], [28, 'bull', 105.4, 15, 17, 99, t]);
  assert.equal(r[0].t, t + H + 2 * 5 * MIN);
  // doppelt gemeldetes SFP (eine Kerze nimmt zwei Swings heraus) → trotzdem nur ein Einstieg
  assert.equal(msbAfterSfp([...sfps, ...sfps], H, bars, 5 * MIN, { margin: 0.05 }).length, 1);
  // b) vorher fällt der Kurs unter das SFP-Tief 99 → kein Einstieg, auch wenn später ein Schluss über der Marke kommt
  bars = build([K(102.8, 103, 98.5, 99.5), K(99.5, 105.9, 99.4, 105.3), K(105.3, 107, 105.2, 106.8), K(106.8, 107.5, 106, 107), K(107, 107.2, 106.5, 107)]);
  assert.equal(msbAfterSfp(sfps, H, bars, 5 * MIN, { margin: 0.05 }).length, 0);
  // c) zu spät: höchstens 2 Stunden (24 Kerzen) nach dem Stundenschluss
  bars = build([...flat(24, 102), K(102, 107, 101.8, 106.8), K(106.8, 107.5, 106, 107), K(107, 107.2, 106.5, 107)]);
  assert.equal(msbAfterSfp(sfps, H, bars, 5 * MIN, { margin: 0.05 }).length, 0);
  bars = build([...flat(23, 102), K(102, 107, 101.8, 106.8), K(106.8, 107.5, 106, 107), K(107, 107.2, 106.5, 107)]);
  assert.equal(msbAfterSfp(sfps, H, bars, 5 * MIN, { margin: 0.05 }).length, 1);
  // d) schon die letzte 5-Min.-Kerze der SFP-Kerze schließt über der Marke → Einstieg mit dem Stundenschluss
  bars = build([K(102.8, 104, 102.5, 103.8), K(103.8, 104, 103, 103.5), K(103.5, 104, 103, 103.5)]);
  bars[25] = { ...bars[25], h: 106.2, c: 106 };
  r = msbAfterSfp(sfps, H, bars, 5 * MIN, { margin: 0.05 });
  assert.deepEqual([r.length, r[0].i, r[0].t], [1, 25, t + 55 * MIN]);
  // e) Short gespiegelt
  const flip = (b) => ({ t: b.t, o: 210 - b.o, h: 210 - b.l, l: 210 - b.h, c: 210 - b.c, v: 1 });
  bars = build([K(102.8, 104, 102.5, 103.8), K(103.8, 105.9, 103.5, 105.3), K(105.3, 107, 105.2, 106.8), K(106.8, 107.5, 106, 107), K(107, 107.2, 106.5, 107)]).map(flip);
  r = msbAfterSfp([{ t, type: 'bear' }], H, bars, 5 * MIN, { margin: 0.05 });
  assert.deepEqual([r.length, r[0].i, r[0].type, +r[0].price.toFixed(6), r[0].ext], [1, 28, 'bear', 104.6, 111]);
});

/** Unabhängige Nachrechnung des Einstiegs „SFP + MSB“. */
function entryRef(sfps, htf, bars, ltf, margin, K = 20, doji = 0.1) {
  const av = atrSma(bars), out = [], n = bars.length - 1, done = new Set();
  for (const f of sfps) {
    const up = f.type === 'bull', key = f.t + f.type;
    if (done.has(key)) continue; done.add(key);
    const inside = []; bars.forEach((b, i) => { if (b.t >= f.t && b.t < f.t + htf) inside.push(i); });
    if (!inside.length || bars[0].t > f.t) continue;
    const last = inside[inside.length - 1];
    if (last < 1 || last >= n) continue;
    let s = inside[0];
    for (const k of inside) if (up ? bars[k].l < bars[s].l : bars[k].h > bars[s].h) s = k;
    let km = -1;
    for (let k = s - 1; k >= Math.max(0, s - K) && km < 0; k--) { const b = bars[k], body = up ? b.c - b.o : b.o - b.c; if (body > 0 && body >= doji * (b.h - b.l)) km = k; }
    if (km < 0) continue;
    const wait = Math.round(2 * htf / ltf);
    for (let i = last; i < n && i <= last + wait; i++) {
      if (i > last && (up ? bars[i].l < bars[s].l : bars[i].h > bars[s].h)) break;
      if (Number.isFinite(av[i]) && (up ? bars[i].c > bars[km].c + margin * av[i] : bars[i].c < bars[km].c - margin * av[i])) { out.push([i, f.type, bars[km].c, km, s, f.t]); break; }
    }
  }
  return out;
}

test('Einstieg „SFP + MSB“ gegen eine unabhängige Nachrechnung (SFP 1 Std. + MSB 5 Min., 4 Std. + 30 Min.)', () => {
  for (const [hb, htf, lb, ltf, strength] of [[h1, HOUR, m5, 5 * MIN, 5], [h1, HOUR, m5, 5 * MIN, 1], [h4, 4 * HOUR, m30, 30 * MIN, 1]]) {
    const sfps = sfp(hb, { strength, margin: 0.05 });
    const a = msbAfterSfp(sfps, htf, lb, ltf, { margin: 0.05 }).map(x => [x.i, x.type, x.price, x.swingI, x.extI, x.sfpT]);
    const b = entryRef(sfps, htf, lb, ltf, 0.05);
    assert.ok(sfps.length >= 8 && a.length >= 4, `zu wenige Fälle: ${sfps.length} SFPs, ${a.length} Einstiege`);
    assert.deepEqual(a, b);
    // jeder Einstieg liegt nach dem Beginn seiner SFP-Kerze und höchstens zwei hohe Kerzen nach deren Schluss
    for (const x of a) { const t = lb[x[0]].t; assert.ok(t >= x[5] + htf - ltf && t <= x[5] + 3 * htf); }
  }
});

test('Einstieg „SFP + MSB“ schaut nicht in die Zukunft', () => {
  const sfps = sfp(h1, { strength: 1, margin: 0.05 });
  const full = msbAfterSfp(sfps, HOUR, m5, 5 * MIN, { margin: 0.05 });
  for (const cut of [2000, 4321, 7000]) {
    const tCut = m5[cut].t;
    // nur SFPs, deren Stundenkerze zum Schnitt schon geschlossen ist (so sieht es der Chart live)
    const known = sfp(h1.filter(b => b.t < tCut), { strength: 1, margin: 0.05 });
    const part = msbAfterSfp(known, HOUR, m5.slice(0, cut), 5 * MIN, { margin: 0.05 });
    assert.deepEqual(part, full.filter(x => x.i < cut - 1 && x.sfpT + HOUR <= m5[cut - 1].t));
  }
});

test('Der alte MSB (Swing-Hoch / -Tief) bleibt unverändert wählbar', () => {
  const r = msb(m30, { strength: 5 });
  assert.ok(r.length > 10);
  assert.ok(r.every(x => x.kind === 'msb' || x.kind === 'bos'));
});
