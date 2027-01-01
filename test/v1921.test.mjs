// Tests für Version 1.9.21 (ohne Browser): Trend-Reversal-Kerzen, TPO-Zeilengröße wie WEB3 Vince, Band 4.
// Aufruf: node --test test/v1921.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TrevChain, buildChain, fitTimes, packTrades, chunkBounds, TrevFeed, TrevStore, trevKey, parseTrevKey, cleanTrev, parseTrevInput, autoTick, trevLabel, isTrevKey } from '../js/trev.js';
import { autoRowSize } from '../js/calc/profile.js';

const chain = (o = {}) => new TrevChain({ trend: 120, rev: 80, rb: 2, grid: 40, ...o });
const vol = (b) => { let s = 0, k = 0; for (const c of b.cells.values()) { s += c[0]; k += c[1]; } return [s, k]; };

test('Trend-Reversal: erste Kerze ist Trend in beide Richtungen, Eröffnung liegt auf dem Raster', () => {
  const c = chain();
  c.add(1000, 90010, 1, true);
  assert.equal(c.bars.length, 1);
  assert.equal(c.bars[0].o, 90000);                 // 90010 auf das 40er-Raster
  assert.deepEqual([c.up, c.dn], [90120, 89880]);
  c.add(2000, 90119, 1, true);
  assert.equal(c.bars[0].done, undefined);
  c.add(3000, 90120, 2, false);                     // genau auf der Schwelle: schließt und gehört dazu
  const b = c.bars[0];
  assert.deepEqual([b.done, b.kind, b.c, b.h, b.l, b.v, b.bv], [true, 'trend', 90120, 90120, 90000, 4, 2]);
  assert.equal(c.cur, null);
  assert.equal(c.bars.length, 1);                   // die nächste Kerze eröffnet erst mit dem nächsten Trade
});

test('Trend-Reversal: nach einer Aufwärts-Kerze 120 weiter hoch = Trend, 80 runter = Umkehr', () => {
  const c = chain();
  c.add(1000, 90000, 1, true); c.add(2000, 90120, 1, true);          // Kerze 1 hoch (Trend)
  c.add(3000, 90100, 1, false);                                       // Kerze 2 eröffnet bei 90120
  assert.deepEqual([c.bars[1].o, c.up, c.dn], [90120, 90240, 90040]);
  c.add(4000, 90200, 1, true);                                        // läuft erst hoch (Docht oben bleibt nicht: siehe unten)
  c.add(5000, 90040, 1, false);                                       // 80 gegen die Richtung: Umkehr-Kerze
  const b = c.bars[1];
  assert.deepEqual([b.kind, b.o, b.c, b.h, b.l], ['rev', 90120, 90040, 90200, 90040]);
  // Umkehr-Kerze abwärts: Docht nur auf der Seite der Eröffnung (oben), Schluss = Tief
  assert.equal(b.l, b.c);
  // jetzt gilt abwärts: 120 runter = Trend, 80 hoch = Umkehr
  c.add(6000, 90030, 1, false);
  assert.deepEqual([c.bars[2].o, c.up, c.dn], [90040, 90120, 89920]);
  c.add(7000, 89920, 1, false);
  assert.deepEqual([c.bars[2].kind, c.bars[2].c], ['trend', 89920]);
});

test('Trend-Reversal: Trade über die Schwelle hinaus gehört zur nächsten Kerze, ein Sprung schließt mehrere Kerzen', () => {
  const c = chain();
  c.add(1000, 90000, 1, true);
  const closed = c.add(2000, 90130, 5, true);                         // über 90120 hinaus
  assert.equal(closed, 1);
  assert.deepEqual([c.bars[0].c, c.bars[0].v, c.bars[1].o, c.bars[1].v, c.bars[1].c], [90120, 1, 90120, 5, 90130]);
  // Sprung um 300: schließt 90240 und 90360, der Trade liegt in der vierten Kerze
  assert.equal(c.add(3000, 90420, 2, false), 2);
  assert.deepEqual(c.bars.map(b => [b.o, b.c, b.v]), [[90000, 90120, 1], [90120, 90240, 5], [90240, 90360, 0], [90360, 90420, 2]]);
  // Zeiten sind eindeutig und steigen, auch wenn mehrere Kerzen im selben Augenblick entstehen
  const ts = c.bars.map(b => b.t);
  assert.deepEqual(ts, [...ts].sort((a, b) => a - b));
  assert.equal(new Set(ts).size, ts.length);
  assert.ok(ts.every(t => t % 1000 === 0));
});

test('Trend-Reversal: Zellen je Kerze ergeben das Volumen, Kauf und Verkauf getrennt', () => {
  const c = chain();
  let s = 7, total = 0, buyTot = 0, p = 90000;
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let i = 0; i < 20000; i++) {
    p = Math.round((p + (rnd() - 0.5) * 30) * 10) / 10; const q = Math.round(rnd() * 100) / 100, buy = rnd() > 0.5;
    c.add(1000 + i * 37, p, q, buy); total += q; if (buy) buyTot += q;
  }
  let v = 0, bv = 0;
  for (const b of c.bars) {
    const [sell, buy] = vol(b);
    assert.ok(Math.abs(sell + buy - b.v) < 1e-6 && Math.abs(buy - b.bv) < 1e-6);
    v += b.v; bv += b.bv;
    if (!b.done) continue;
    // fertige Kerze: Körper genau Trend- oder Umkehr-Größe, Schluss = Extrem (Docht nur an der Eröffnung)
    const body = Math.abs(b.c - b.o);
    assert.ok(Math.abs(body - (b.kind === 'trend' ? 120 : 80)) < 1e-6, 'Körper ' + body + ' ' + b.kind);
    assert.ok(b.c > b.o ? b.h === b.c : b.l === b.c);
    assert.equal(b.o % 40, 0);
  }
  assert.ok(Math.abs(v - total) < 1e-6 && Math.abs(bv - buyTot) < 1e-6);
  assert.ok(c.bars.length > 5 && c.bars.some(b => b.kind === 'rev') && c.bars.some(b => b.kind === 'trend'));
});

test('Trend-Reversal: Stück beenden, Zeiten vor das nächste Stück setzen, Stück-Grenzen', () => {
  const tr = packTrades([{ t: 5000, p: 100, q: 1, buy: true, id: 2 }, { t: 1000, p: 100, q: 1, buy: false, id: 1 }, { t: 5000, p: 221, q: 1, buy: true, id: 3 }]);
  assert.deepEqual([...tr.t], [1000, 5000, 5000]);
  assert.deepEqual([...tr.q], [-1, 1, 1]);
  const ch = buildChain(tr, { trend: 120, rev: 80, rb: 2, grid: 0 }, { finish: true });
  assert.equal(ch.bars.length, 2);
  assert.ok(ch.bars[1].cut && ch.bars[1].done && ch.cur === null);
  const bars = [{ t: 1000 }, { t: 9000 }, { t: 10000 }, { t: 11000 }];
  fitTimes(bars, 10000);
  assert.deepEqual(bars.map(b => b.t), [1000, 7000, 8000, 9000]);
  const M = 60000, t0 = 1e12;
  assert.deepEqual(chunkBounds(t0, 120).map(b => (t0 - b) / M), [3, 15, 45, 75, 105, 120]);
  assert.deepEqual(chunkBounds(t0, 30).map(b => (t0 - b) / M), [3, 15, 30]);
  assert.deepEqual(chunkBounds(t0, 10).map(b => (t0 - b) / M), [3, 10]);
});

test('Trend-Reversal: Einstellungen, Namen, Eingabe, Tick-Größe', () => {
  assert.equal(trevKey({ trend: 120, rev: 80 }), 'trev:120:80:0:120');
  assert.deepEqual(parseTrevKey('trev:96:64:0.5:60'), { on: false, trend: 96, rev: 64, tick: 0.5, mins: 60, back: '' });
  assert.ok(isTrevKey('trev:120:80:0:120') && !isTrevKey('1m') && !isTrevKey(null));
  assert.deepEqual(cleanTrev({ on: true, trend: -5, rev: 'x', tick: -1, mins: 99999 }), { on: true, trend: 120, rev: 80, tick: 0, mins: 120, back: '' });
  assert.equal(trevLabel({ trend: 96, rev: 64 }), 'TR 96/64');
  assert.deepEqual(parseTrevInput('120/80'), { trend: 120, rev: 80, tick: 0 });
  assert.deepEqual(parseTrevInput(' 96 zu 64 '), { trend: 96, rev: 64, tick: 0 });
  assert.deepEqual(parseTrevInput('120 80 0,5'), { trend: 120, rev: 80, tick: 0.5 });
  assert.equal(parseTrevInput('abc'), null);
  assert.equal(parseTrevInput('0/80'), null);
  assert.equal(autoTick('BTC', 61000), 1);
  assert.equal(autoTick('BTC', 140000), 1);
  assert.equal(autoTick('ETH', 3000), 0.05);       // 120 Ticks = 6 $ = 0,2 % (nächste glatte Stufe)
  assert.ok(autoTick('SOL', 150) > 0);
});

/** Quelle zum Testen: Live-Trades von Hand, Historie rückwärts in Seiten zu „per“ Trades. */
function fakeSource(hist, per = 50) {
  const src = { host: 'test', pages: 0, onTrade: null, stopped: false };
  src.socket = (onTrade) => { src.onTrade = onTrade; return { stop() { src.stopped = true; } }; };
  src.iter = ({ before }) => {
    let list = hist.filter(x => x.t < before).sort((a, b) => a.t - b.t || a.id - b.id);
    return { async next() { src.pages++; if (!list.length) return { done: true }; const page = list.splice(Math.max(0, list.length - per)); return { done: false, value: { trades: page, pace: 0 } }; } };
  };
  return src;
}
const wait = (ms) => new Promise(r => setTimeout(r, ms));

test('Trend-Reversal-Speicher: Historie in Stücken vor die Live-Kerzen, lückenlos und ohne Doppelte', async () => {
  const M = 60000, T0 = 1700000000000;
  // 40 Minuten Historie, alle 2 Sekunden ein Trade, Kurs läuft in Wellen
  const hist = [];
  let id = 1;
  for (let t = T0 - 40 * M; t < T0; t += 2000) hist.push({ t, p: 90000 + Math.round(600 * Math.sin((t - T0) / 240000)), q: 1, buy: (id & 1) === 1, id: id++ });
  // zwei Trades in derselben Millisekunde über eine Seitengrenze hinweg
  hist.push({ t: T0 - 20 * M, p: 90001, q: 3, buy: true, id: id++ });
  const src = fakeSource(hist, 37);
  let now = T0;
  const o = { now: () => now, sleep: () => Promise.resolve(), locks: null };
  const st = new TrevStore('test-perp', 'BTC', trevKey({ trend: 120, rev: 80, tick: 1, mins: 30 }), () => src, o);
  let changes = 0, lives = 0;
  st.on('change', () => changes++); st.on('live', () => lives++);
  const p = st.loadLatest();
  await wait(5);
  // Live beginnt: erster Trade = Naht
  src.onTrade({ t: T0, p: 90000, q: 2, buy: true });
  src.onTrade({ t: T0 + 500, p: 90050, q: 1, buy: false });
  const bars0 = await p;
  assert.ok(bars0.length > 0);
  for (let i = 0; i < 200 && st.feed.state !== 'done'; i++) await wait(5);
  assert.equal(st.feed.state, 'done');
  // Stücke: 3 Min., 12 Min., 15 Min. (bis 30 Min.) – jüngstes zuerst
  assert.deepEqual(st.feed.chunks.map(c => [(T0 - c.a) / M, (T0 - c.b) / M]), [[3, 0], [15, 3], [30, 15]]);
  // alles aus den 30 Minuten ist genau einmal da (mit dem doppelten Zeitstempel), nichts davor
  const want = hist.filter(x => x.t >= T0 - 30 * M);
  const histV = st.bars.filter(b => b.rt < T0).reduce((s, b) => s + b.v, 0);
  assert.equal(histV, want.reduce((s, x) => s + x.q, 0));
  assert.equal(st.bars.filter(b => b.rt >= T0).reduce((s, b) => s + b.v, 0), 3);
  // Zeiten eindeutig und steigend über alle Nähte hinweg, jede Kerze über ihre Zeit zu finden
  const ts = st.bars.map(b => b.t);
  assert.deepEqual(ts, [...ts].sort((a, b) => a - b));
  assert.equal(new Set(ts).size, ts.length);
  assert.ok(st.bars.every(b => st.byT.get(b.t) === b));
  // an jeder Naht endet die letzte Kerze des älteren Stücks vorzeitig
  assert.equal(st.bars.filter(b => b.cut).length, 3);
  assert.ok(changes >= 3 && lives >= 2);
  // Footprint-Zellen wie beim Footprint des Charts
  const fp = st.fpApi();
  assert.equal(fp.src, 'trev');
  assert.equal(fp.rb, 2);
  const b = st.bars[5];
  assert.equal(fp.bar(b.t), b.cells);
  assert.equal(fp.bar(123).size, 0);
  const [sell, buy] = fp.tot(st.bars[0].t, st.bars[st.bars.length - 1].t + 1);
  assert.equal(sell + buy, histV + 3);
  assert.match(st.info(), /^Trend-Reversal 120 zu 80 · Tick 1 · Historie 30 Min\.$/);
  // live geht es an derselben Kette weiter; ein Trade vor der Naht wird nicht noch einmal gezählt
  const n = st.bars.length;
  src.onTrade({ t: T0 - 1, p: 90000, q: 50, buy: true });
  src.onTrade({ t: T0 + 2000, p: 90300, q: 1, buy: true });
  assert.ok(st.bars.length > n);
  assert.equal(st.bars.filter(b => b.rt >= T0).reduce((s, b) => s + b.v, 0), 4);
  // zweiter Speicher desselben Symbols (96/64) nutzt dieselben Trades, ohne neu zu laden
  const pages = src.pages;
  const st2 = new TrevStore('test-perp', 'BTC', trevKey({ trend: 96, rev: 64, tick: 1, mins: 30 }), () => src, o);
  await st2.loadLatest();
  assert.equal(src.pages, pages);
  assert.equal(st2.feed, st.feed);
  assert.equal(st2.bars.reduce((s, b) => s + b.v, 0), st.bars.reduce((s, b) => s + b.v, 0));
  assert.ok(st2.bars.length > st.bars.length);     // kleinere Kerzen → mehr davon
  assert.equal(st2.fpApi().rb, 2);
  st.dispose(); st2.dispose();
  st.feed === null && st2.feed === null || assert.fail('Speicher hängt noch am Feed');
  // nach dem letzten Speicher bleibt die Verbindung kurz offen (Umschalten), „stop“ schließt sie
  const f = TrevFeed.get('test-perp|BTC', src, o);
  assert.equal(src.stopped, false);
  f.stop();
  assert.equal(src.stopped, true);
});

test('Trend-Reversal-Speicher: Börse ohne ältere Trades – nur live; Tick-Größe automatisch', async () => {
  const src = { host: 'x', socket: (onTrade) => { src.onTrade = onTrade; return { stop() {} }; }, iter: null };
  const o = { now: () => Date.now(), sleep: () => Promise.resolve(), locks: null };
  const st = new TrevStore('x-perp', 'ETH', trevKey({ trend: 120, rev: 80, tick: 0, mins: 60 }), () => src, o);
  const p = st.loadLatest();
  await wait(5);
  const t = Date.now();
  src.onTrade({ t, p: 3000, q: 1, buy: true });
  const bars = await p;
  assert.equal(bars.length, 1);
  assert.equal(st.tick, 0.05);
  assert.deepEqual([st.cp.trend, st.cp.rev, st.cp.grid], [6, 4, 2]);
  src.onTrade({ t: t + 10, p: 3006.5, q: 1, buy: true });
  assert.equal(st.bars.length, 2);
  assert.match(st.info(), /Tick 0,05 \(auto\) · ohne Historie/);
  st.dispose(); TrevFeed.get('x-perp|ETH', src, o).stop();
});

test('TPO-Zeilengröße wie WEB3 Vince: Durchschnitt der letzten 14 fertigen Tage geteilt durch 125', () => {
  const d = [];
  for (let i = 0; i < 40; i++) d.push({ h: 100000 + 2000 + i * 50, l: 100000 });
  const r14 = d.slice(-15, -1).reduce((s, b) => s + b.h - b.l, 0) / 14;
  const v = autoRowSize(d, true);
  assert.ok(Math.abs(v - r14 / 125) / v < 0.05);
  assert.equal(v, 29);                               // 3625 / 125 = 29
  assert.equal(autoRowSize(d), 50);                  // Standard: Median von 20 Tagen / 100, glatte Zahl
  assert.equal(autoRowSize(d, false), 50);
  assert.ok(autoRowSize([{ h: 1.2, l: 1.0 }, { h: 1.25, l: 1.0 }, { h: 1.3, l: 1.0 }], true) > 0);
});

// ---------------------------------------------------------------- Wer treibt die Bewegung? (CVD-Vergleich, Preis · Delta · OI, Funding gewichtet)
import { barDelta, cvdOnChart, cvdTrend, spotPerpText, cbBinanceText, driverVerdict, driverRow, driverDead, fundingHours, weightedFunding, oiShares } from '../js/calc/flow.js';

test('Delta einer Kerze: genau aus den Taker-Käufen, sonst aus der Kerze geschätzt', () => {
  assert.equal(barDelta({ o: 1, h: 2, l: 1, c: 2, v: 10, bv: 7 }), 4);
  assert.equal(barDelta({ o: 1, h: 3, l: 1, c: 2, v: 10 }), 5);            // ohne bv: v · (c − o) / (h − l)
  assert.equal(barDelta({ o: 1, h: 3, l: 1, c: 2, v: 10, bv: 7 }, false), 5);
  assert.equal(barDelta({ o: 1, h: 1, l: 1, c: 1, v: 10 }), 0);
});

test('CVD-Vergleich: Quelle auf die Chart-Kerzen gelegt, Maßstab = mittleres Kerzen-Volumen, Zurücksetzen je Tag', () => {
  const H = 3600e3, D = 86400e3, t0 = Date.UTC(2026, 11, 30, 22);
  const chart = [0, 1, 2, 3].map(i => ({ t: t0 + i * H }));                // 22, 23, 00, 01 Uhr UTC
  // Quelle in halben Stunden: jede Kerze Volumen 10, Kauf 7 → Delta +4
  const src = [];
  for (let i = -2; i < 8; i++) src.push({ t: t0 + i * H / 2, o: 1, h: 2, l: 1, c: 2, v: 10, bv: 7 });
  const r = cvdOnChart(chart, src, { reset: 'day' });
  assert.equal(r.mean, 10);
  assert.equal(r.n, 8);                                                    // die zwei Kerzen vor dem Chart zählen nicht
  assert.deepEqual([...r.values].map(x => +x.toFixed(6)), [0.8, 1.6, 0.8, 1.6]);   // um Mitternacht UTC auf null
  assert.deepEqual([...r.run].map(x => +x.toFixed(6)), [0.8, 1.6, 2.4, 3.2]);
  const none = cvdOnChart(chart, src, { reset: 'none' });
  assert.deepEqual([...none.values].map(x => +x.toFixed(6)), [0.8, 1.6, 2.4, 3.2]);
  // Quelle beginnt später: davor bleibt die Linie leer
  const late = cvdOnChart(chart, src.filter(b => b.t >= t0 + 2 * H), { reset: 'none' });
  assert.ok(Number.isNaN(late.values[0]) && Number.isNaN(late.values[1]) && late.values[2] > 0);
  assert.equal(cvdOnChart(chart, []).n, 0);
  assert.equal(D, 86400e3);
});

test('CVD-Vergleich: Richtung und Lesart in Worten', () => {
  const up = Float64Array.from({ length: 30 }, (_, i) => i * 0.2), flat = new Float64Array(30).fill(3);
  assert.equal(cvdTrend(up, 20).dir, 1);
  assert.equal(cvdTrend(up.map(x => -x), 20).dir, -1);
  assert.equal(cvdTrend(flat, 20).dir, 0);
  assert.equal(cvdTrend(new Float64Array(5), 20).dir, null);
  assert.equal(spotPerpText(1, -1), 'nur Futures kaufen, Spot verkauft – schwächeres Fundament');
  assert.equal(spotPerpText(1, 1), 'Spot und Perp kaufen');
  assert.equal(spotPerpText(-1, 0), 'Perp verkauft, Spot unentschieden');
  assert.equal(spotPerpText(null, 1), null);
  assert.equal(cbBinanceText(1, 1), 'Coinbase und Binance kaufen – nachhaltiger');
  assert.equal(cbBinanceText(-1, 1), 'Coinbase verkauft, Binance kauft');
});

test('Wer treibt die Bewegung? – die vier Fälle aus dem Framework', () => {
  const d = driverDead(1);
  assert.deepEqual([driverVerdict({ dp: 1, delta: 50, vol: 100, doi: 1 }, d).text, driverVerdict({ dp: 1, delta: 50, vol: 100, doi: 1 }, d).tone], ['Neue Longs – starke Bewegung', 2]);
  assert.equal(driverVerdict({ dp: 1, delta: 50, vol: 100, doi: -1 }, d).text, 'Shorts werden geschlossen – kein starkes Kaufsignal');
  assert.deepEqual([driverVerdict({ dp: -1, delta: -50, vol: 100, doi: 1 }, d).text, driverVerdict({ dp: -1, delta: -50, vol: 100, doi: 1 }, d).tone], ['Neue Shorts – starker Verkaufsdruck', -2]);
  assert.equal(driverVerdict({ dp: -1, delta: -50, vol: 100, doi: -1 }, d).text, 'Longs werden geschlossen – kein starkes Verkaufssignal');
  assert.equal(driverVerdict({ dp: 1, delta: -50, vol: 100, doi: 1 }, d).text, 'gemischt – kein klares Bild');
  assert.equal(driverVerdict({ dp: 0.01, delta: 50, vol: 100, doi: 1 }, d).text, 'Preis seitwärts');
  assert.equal(driverVerdict({ dp: 1, delta: 50, vol: 100 }, d).text, 'Daten fehlen');
  // eine Zeile aus 5-Minuten-Kerzen und Open-Interest-Punkten
  const M5 = 300e3, now = Date.UTC(2026, 11, 31, 12);
  const bars = [], oi = [];
  for (let i = 0; i < 300; i++) { const t = now - (300 - i) * M5, p = 90000 + i * 10; bars.push({ t, o: p, h: p + 12, l: p - 2, c: p + 10, v: 100, bv: 60 }); oi.push({ t, v: 80000 + i * 20 }); }
  const r1 = driverRow(bars, oi, 1, now);
  assert.equal(r1.text, 'Neue Longs – starke Bewegung');
  assert.ok(Math.abs(r1.dp - (bars[299].c / bars[288].o - 1) * 100) < 1e-9 && r1.delta === 12 * 20 && r1.vol === 1200 && r1.doi > 0.2);
  assert.equal(driverRow(bars, oi.map(x => ({ t: x.t, v: 200000 - x.v })), 4, now).text, 'Shorts werden geschlossen – kein starkes Kaufsignal');
  assert.equal(driverRow(bars.slice(-10), oi, 4, now).text, 'Daten fehlen');           // Fenster nicht abgedeckt
  assert.equal(driverRow(bars, oi.slice(0, 200), 1, now).text, 'Daten fehlen');        // Open Interest zu alt
  assert.equal(driverRow(bars.map(b => ({ ...b, bv: undefined })), oi, 1, now).text, 'Daten fehlen');   // Börse ohne Taker-Volumen
});

test('Funding über mehrere Börsen: nach Open Interest gewichtet, auf 8 Stunden umgerechnet', () => {
  const H = 3600e3, t0 = Date.UTC(2026, 11, 30);
  const p8 = [0, 8, 16, 24].map(h => ({ t: t0 + h * H, v: 0.0001 }));
  const p4 = [0, 4, 8, 12, 16, 20, 24].map(h => ({ t: t0 + h * H, v: 0.0002 }));
  assert.equal(fundingHours(p8), 8);
  assert.equal(fundingHours(p4), 4);
  assert.equal(fundingHours([]), 8);
  const ends = [t0 + 9 * H, t0 + 17 * H, t0 + 25 * H];
  // Börse A: 0,01 % je 8 Std., 3 Mrd. OI · Börse B: 0,02 % je 4 Std. = 0,04 % je 8 Std., 1 Mrd. OI → (0,01·3 + 0,04·1) / 4 = 0,0175 %
  const list = [{ points: p8, oiUsd: 3e9, hours: 8 }, { points: p4, oiUsd: 1e9, hours: 4 }];
  const w = weightedFunding(ends, list);
  assert.ok([...w].every(x => Math.abs(x - 0.0175) < 1e-9));
  assert.deepEqual(oiShares(list), [0.75, 0.25]);
  // Schätzwert des laufenden Intervalls gilt für die letzte Kerze
  const wl = weightedFunding(ends, [{ ...list[0], live: 0.0005 }, list[1]]);
  assert.ok(Math.abs(wl[2] - (0.05 * 3 + 0.04 * 1) / 4) < 1e-9 && Math.abs(wl[1] - 0.0175) < 1e-9);
  // ohne Open Interest zählen alle gleich
  const eq = weightedFunding(ends, list.map(x => ({ ...x, oiUsd: NaN })));
  assert.ok(Math.abs(eq[0] - 0.025) < 1e-9);
  assert.deepEqual(oiShares(list.map(x => ({ ...x, oiUsd: NaN }))), [0.5, 0.5]);
  // eine Börse ohne Open Interest fällt aus der Gewichtung, wenn eine andere eins meldet
  assert.ok(Math.abs(weightedFunding(ends, [list[0], { ...list[1], oiUsd: NaN }])[0] - 0.01) < 1e-9);
  // zu alte Punkte gelten nicht mehr
  assert.ok(Number.isNaN(weightedFunding([t0 + 60 * H], [{ points: p8, oiUsd: 1, hours: 8 }])[0]));
});

import { accel, rvStats, FIND_WINS, FLOW_HOURS } from '../js/scanner.js';
test('Scanner „Finden“: „zieht an“, Rolling VWAP aus Tageskerzen', () => {
  assert.equal(accel(-5, 0.5), 1);            // Nachzügler dreht: letzte Stunde klar stärker als der 24-Stunden-Schnitt
  assert.equal(accel(10, 0.5), 0);            // läuft nur im Schnitt weiter
  assert.equal(accel(10, 2), 1);
  assert.equal(accel(5, -0.5), -1);
  assert.equal(accel(1, 0.1), 0);
  assert.equal(accel(NaN, 1), null);
  assert.deepEqual([FIND_WINS, FLOW_HOURS], [[365, 90], [4, 24]]);
  const D = 86400e3, now = Date.UTC(2026, 11, 31, 12), t0 = Math.floor(now / D) * D;
  // 400 Tage, Kurs 100 (erste 200 Tage) dann 200, Volumen immer 10 → VWAP der letzten 365 Tage aus 165 × 100 und 200 × 200
  const daily = [];
  for (let i = 399; i >= 0; i--) { const p = i >= 200 ? 100 : 200; daily.push({ t: t0 - i * D, o: p, h: p, l: p, c: p, v: 10 }); }
  const r = rvStats(daily, now);
  const want = (165 * 100 + 200 * 200) / 365;
  assert.ok(Math.abs(r.v365 - want) < 1e-9, r.v365 + ' ≠ ' + want);
  assert.ok(Math.abs(r.s365 - Math.sqrt((165 * 100 ** 2 + 200 * 200 ** 2) / 365 - want ** 2)) < 1e-9);
  assert.ok(Number.isNaN(r.v90));              // 90 Tage lang derselbe Kurs: keine Streuung, also kein Z-Score
  assert.equal(r.vb, 10 * 200);               // üblicher Tagesumsatz: Median der letzten 14 fertigen Tage
  // junger Coin (noch kein Jahr Daten): kein 365-Tage-Wert
  const young = rvStats(daily.slice(-120), now);
  assert.ok(Number.isNaN(young.v365) && young.n === 120);
  assert.deepEqual(rvStats([], now).vb, 0);
});
