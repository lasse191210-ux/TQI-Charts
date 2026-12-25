// Rechentests für die Trade-Historie (Footprint, Big Trades) ab 1.9.15: node --test test/trades.test.mjs
// Eine nachgestellte Börse (feste Trade-Liste, Seiten rückwärts, wahlweise mit Sprung an eine Zeit), ein nachgestellter
// Browser-Speicher und nachgestellte Sperren. Geprüft wird gegen die Wahrheit: jede vollständig abgedeckte Minute muss
// genau die Trades der Börse enthalten – nichts doppelt, nichts fehlend.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BigTrades, Cov, FootprintData } from '../js/bigtrades.js';

const MIN = 60000, H = 3600e3;
const T0 = Date.UTC(2026, 11, 20, 0, 0, 0);

// ---------------------------------------------------------------- nachgestellte Welt
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
/** Trades über „hours“ Stunden: im Schnitt alle ~250 ms, oft mehrere in derselben Millisekunde (auch beide Seiten). */
function makeTrades(hours, seed = 7) {
  const r = rng(seed), out = [];
  let t = T0, p = 84000;
  while (t < T0 + hours * H) {
    const burst = r() < 0.25 ? 1 + Math.floor(r() * 6) : 1;
    const side = r() < 0.5;
    for (let k = 0; k < burst; k++) {
      p += (r() - 0.5) * 6;
      out.push({ t, p: Math.round(p * 10) / 10, q: Math.round((0.001 + r() * r() * 3) * 1000) / 1000, buy: r() < 0.85 ? side : !side });
    }
    t += 1 + Math.floor(r() * 500);
  }
  return out;
}
function lowerBound(tr, t) { let lo = 0, hi = tr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (tr[m].t < t) lo = m + 1; else hi = m; } return lo; }

class World {
  constructor(trades, { page = 37, seek = true, limited = 0, ignoreSeek = false, back = 0, strictSeek = false } = {}) {
    Object.assign(this, { trades, page, seek, limited, ignoreSeek, back, strictSeek });
    this.now = T0; this.pages = 0; this.fetched = 0; this.fail = 0; this.log = []; this.tooOld = 0; this.probes = 0;
  }
  /** Seiten rückwärts wie bei den Börsen. before = Sprung: nur Trades mit t < before, erste Seite mit upto. */
  source() {
    const w = this;
    return {
      seek: w.seek, host: 'fake', local: false, back: w.back || undefined,
      iter: ({ before } = {}) => (async function* () {
        // back: die Börse gibt nur Trades der letzten Zeit heraus (wie Binance Perp: 48 Std.) – Älteres wird abgewiesen
        const oldest = w.back ? w.now - w.back : -Infinity;
        if (Number.isFinite(before) && before <= oldest) { w.tooOld++; return; }
        if (w.limited) {
          const end = lowerBound(w.trades, w.now + 1), a = Math.max(0, end - w.limited);
          w.pages++; w.fetched += end - a;
          yield { trades: w.trades.slice(a, end), pace: 0, limited: true };
          return;
        }
        // strictSeek = wie Binance: der Sprung braucht einen Trade ab „before“ (er gibt die Nummer); gibt es noch keinen,
        // beginnt die Abfrage bei den jüngsten Trades – ohne „bis hierher vollständig“
        let jump = w.seek && !w.ignoreSeek && Number.isFinite(before) && before <= w.now;
        if (jump && w.strictSeek) { w.probes++; if (lowerBound(w.trades, before) >= lowerBound(w.trades, w.now + 1)) jump = false; }
        let end = jump ? lowerBound(w.trades, before) : lowerBound(w.trades, w.now + 1);
        let first = true;
        while (end > 0) {
          await Promise.resolve();
          if (w.fail > 0) { w.fail--; throw new Error('HTTP 429'); }
          if (w.trades[end - 1].t < oldest) { w.tooOld++; return; }
          const a = Math.max(0, end - w.page, lowerBound(w.trades, oldest));
          w.pages++; w.fetched += end - a;
          w.log.push([w.trades[a].t, w.trades[end - 1].t]);
          const pg = { trades: w.trades.slice(a, end), pace: 0 };
          if (jump && first) pg.upto = before;
          first = false; end = a;
          yield pg;
        }
      })(),
    };
  }
}
class FakeDb {
  constructor() { this.metas = new Map(); this.mins = new Map(); this.loads = 0; this.saves = 0; }
  async meta(k) { await Promise.resolve(); const m = this.metas.get(k); return m ? JSON.parse(JSON.stringify(m)) : null; }
  async load(k, a, b) { await Promise.resolve(); this.loads++; const out = []; for (const [key, v] of this.mins) { const [kk, mt] = JSON.parse(key); if (kk === k && mt >= a && mt < b) out.push(JSON.parse(JSON.stringify(v))); } return out.sort((x, y) => x.mt - y.mt); }
  async save(k, rb, add, recs) {
    await Promise.resolve(); this.saves++;
    const m = this.metas.get(k);
    if (m && m.rb !== rb) return false;
    const cov = new Cov(m ? m.cov : []);
    for (const [x, y] of add) { assert.ok(x % MIN === 0 && y % MIN === 0, 'Verzeichnis nur auf ganzen Minuten'); cov.add(x, y); }
    this.metas.set(k, { k, rb, cov: cov.list() });
    for (const r of recs) this.mins.set(JSON.stringify([k, r.mt]), JSON.parse(JSON.stringify({ mt: r.mt, r: r.r, s: r.s, o: r.o, ku: r.ku })));
    return true;
  }
  async prune(k, before) { const m = this.metas.get(k); if (m) { const c = new Cov(m.cov); c.cut(-Infinity, before); m.cov = c.list(); } for (const key of [...this.mins.keys()]) { const [kk, mt] = JSON.parse(key); if (kk === k && mt < before) this.mins.delete(key); } return true; }
  async clear(k) { this.metas.delete(k); for (const key of [...this.mins.keys()]) if (JSON.parse(key)[0] === k) this.mins.delete(key); return true; }
}
class FakeLocks {
  constructor() { this.q = new Map(); this.max = 0; this.busy = 0; }
  request(name, fn) {
    const prev = this.q.get(name) || Promise.resolve();
    const run = prev.then(async () => { this.busy++; this.max = Math.max(this.max, this.busy); try { return await fn(); } finally { this.busy--; } });
    this.q.set(name, run.catch(() => {}));
    return run;
  }
}
function memStore() { const m = new Map(); return { get: (k, d) => (m.has(k) ? JSON.parse(m.get(k)) : d), set: (k, v) => { m.set(k, JSON.stringify(v)); return true; }, del: (k) => m.delete(k) }; }
const tick = () => new Promise(r => setTimeout(r, 0));
function make(world, extra = {}) {
  // pause = Warten auf die Naht zum Live-Stück: dabei läuft die Uhr der Welt weiter
  const bt = new BigTrades({ source: () => world.source(), now: () => world.now, sleep: tick, pause: async (ms) => { world.now += ms; await tick(); }, visible: () => true, store: memStore(), wait: 0, ...extra });
  bt.fedTo = null;
  return bt;
}
/** Live-Trades bis „to“ einspielen (alle mit t > zuletzt eingespielt, höchstens bis zur Uhr der Welt). */
function feed(world, bt, to, from = bt.fedTo) {
  const tr = world.trades;
  let i = from == null ? lowerBound(tr, world.now) : lowerBound(tr, from + 1);
  for (; i < tr.length && tr[i].t <= to; i++) { world.now = Math.max(world.now, tr[i].t); bt.onTrade(tr[i]); }
  bt.fedTo = to; world.now = Math.max(world.now, to);
}
async function idle(bt, ms = 4000) {
  const t0 = Date.now();
  await tick();
  while (bt.loading && Date.now() - t0 < ms) await tick();
  assert.equal(bt.loading, false, 'Laden wird nicht fertig');
}
/** Wahrheit einer Minute: Map(Stufe → [bid, ask]). */
function truthMinute(trades, mt, rb) {
  const rows = new Map();
  for (let i = lowerBound(trades, mt); i < trades.length && trades[i].t < mt + MIN; i++) {
    const tr = trades[i], r = Math.round(tr.p / rb);
    let c = rows.get(r); if (!c) { c = [0, 0]; rows.set(r, c); }
    c[tr.buy ? 1 : 0] += tr.q;
  }
  return rows;
}
/** Alle ganzen Minuten in [a, b) prüfen: Daten = Wahrheit. Gibt die Zahl der geprüften Minuten zurück. */
function checkRange(world, bt, a, b, what = '') {
  let n = 0;
  for (let mt = Math.ceil(a / MIN) * MIN; mt + MIN <= b; mt += MIN) {
    assert.ok(bt.covered(mt, mt + MIN), `${what}: Minute ${new Date(mt).toISOString()} nicht abgedeckt`);
    const want = truthMinute(world.trades, mt, bt.data.rb), got = bt.data.min.get(mt)?.rows || new Map();
    assert.equal(got.size, want.size, `${what}: Stufen der Minute ${new Date(mt).toISOString()}`);
    for (const [r, c] of want) {
      const g = got.get(r);
      assert.ok(g && Math.abs(g[0] - c[0]) < 1e-6 && Math.abs(g[1] - c[1]) < 1e-6, `${what}: Minute ${new Date(mt).toISOString()} Stufe ${r}: ${g} statt ${c}`);
    }
    // Sekunden-Daten: Summe der Minute passt
    let sv = 0, sn = 0; for (let k = 0; k < 60; k++) { const x = bt.data.sec.get(mt / 1000 + k); if (x) { sv += x[0] + x[1]; sn += x[2]; } }
    let tv = 0, tn = 0; for (let i = lowerBound(world.trades, mt); i < world.trades.length && world.trades[i].t < mt + MIN; i++) { tv += world.trades[i].q; tn++; }
    if (mt >= bt.data.secFrom) assert.ok(Math.abs(sv - tv) < 1e-6 && sn === tn, `${what}: Sekunden-Daten der Minute ${new Date(mt).toISOString()}: ${sv}/${sn} statt ${tv}/${tn}`);
    n++;
  }
  return n;
}
/** Große Orders (gleiche Zeit + Seite) in [a, b) ab keep – Wahrheit gegen Liste. */
function checkOrders(world, bt, a, b, keep) {
  const want = new Map();
  for (let i = lowerBound(world.trades, a); i < world.trades.length && world.trades[i].t < b; i++) {
    const tr = world.trades[i], k = tr.t * 2 + (tr.buy ? 1 : 0);
    const o = want.get(k) || { q: 0, usd: 0 }; o.q += tr.q; o.usd += tr.p * tr.q; want.set(k, o);
  }
  const big = [...want.entries()].filter(([, o]) => o.usd >= keep);
  const got = new Map(bt.orders(keep).filter(o => o.t >= a && o.t < b).map(o => [o.t * 2 + (o.buy ? 1 : 0), o]));
  assert.equal(got.size, big.length, 'Zahl der großen Orders');
  for (const [k, o] of big) { const g = got.get(k); assert.ok(g && Math.abs(g.usd - o.usd) < 1e-3 * o.usd, 'große Order ' + k); }
  return big.length;
}

// ---------------------------------------------------------------- Cov
test('Cov: zusammenführen, herausnehmen, Lücken', () => {
  const c = new Cov();
  c.add(10, 20); c.add(30, 40); c.add(20, 25);
  assert.deepEqual(c.list(), [[10, 25], [30, 40]]);
  c.add(24, 31);
  assert.deepEqual(c.list(), [[10, 40]]);
  c.cut(15, 18);
  assert.deepEqual(c.list(), [[10, 15], [18, 40]]);
  assert.ok(c.has(10) && !c.has(15) && c.has(18) && !c.has(40));
  assert.ok(c.covers(18, 40) && !c.covers(14, 19) && !c.covers(39, 41));
  assert.deepEqual(c.gapTop(0, 50), [40, 50]);
  assert.deepEqual(c.gapTop(0, 40), [15, 18]);
  assert.deepEqual(c.gapTop(0, 16), [15, 16]);
  assert.deepEqual(c.gapTop(0, 15), [0, 10]);
  assert.equal(c.gapTop(10, 15), null);
  assert.equal(c.gapTop(20, 40), null);
  assert.deepEqual(c.topIn(0, 100), [18, 40]);
  assert.deepEqual(c.topIn(0, 17), [10, 15]);
  assert.equal(c.topIn(15, 18), null);
  c.add(50, Infinity);
  assert.ok(c.covers(60, 1e15) && c.covers(50, Infinity));
  assert.deepEqual(c.gapTop(0, Infinity), [40, 50]);
  c.cut(70, Infinity);
  assert.deepEqual(c.list(), [[10, 15], [18, 40], [50, 70]]);
  c.cut(-Infinity, 20);
  assert.deepEqual(c.list(), [[20, 40], [50, 70]]);
  assert.equal(c.startOf(55), 50);
  assert.equal(c.startOf(45), null);
});

test('FootprintData: Trade wieder herausnehmen, Minute einsetzen und ausgeben', () => {
  const d = new FootprintData(5);
  d.add(T0 + 1000, 84001, 1.5, true); d.add(T0 + 1000, 84001, 0.5, false); d.add(T0 + 2500, 84012, 2, true);
  d.add(T0 + 2500, 84012, -2, true, -1);
  assert.deepEqual([...d.min.get(T0).rows], [[16800, [0.5, 1.5]]]);
  assert.equal(d.sec.has(T0 / 1000 + 2), false);
  const x = d.dump(T0);
  assert.deepEqual(x.r, [16800, 0.5, 1.5]);
  assert.deepEqual(x.s, [1, 0.5, 1.5, 2]);
  const e = new FootprintData(5);
  e.add(T0 + 5000, 90000, 9, true);
  e.setMinute(T0, x.r, x.s);
  assert.deepEqual([...e.min.get(T0).rows], [[16800, [0.5, 1.5]]]);
  assert.deepEqual(e.sec.get(T0 / 1000 + 1), [0.5, 1.5, 2]);
  assert.equal(e.sec.has(T0 / 1000 + 5), false);
  assert.deepEqual(e.tot(T0, T0 + MIN), [0.5, 1.5]);
  assert.equal(e.dirty.has(T0), false);
});

// ---------------------------------------------------------------- Laden
const TR3 = makeTrades(3);

for (const seek of [true, false]) {
  test(`Historie rückwärts ab jetzt, Nahtstelle zu Live, Millisekunden über Seitengrenzen (${seek ? 'mit' : 'ohne'} Sprung)`, async () => {
    const w = new World(TR3, { seek });
    w.now = T0 + 2 * H + 1234;
    const bt = make(w);
    bt.start('fake', 'BTC', 50000, 84000); bt.footprint(true);
    feed(w, bt, w.now + 3000);
    bt.want(T0 + H + 5000, 4, null, 0);
    await idle(bt);
    feed(w, bt, w.now + 90000);
    await idle(bt);
    assert.ok(bt.fpFrom <= T0 + H + 5000, 'Ziel nicht erreicht: ' + (bt.fpFrom - T0));
    const n = checkRange(w, bt, T0 + H + 5000, bt.lastT, 'ab jetzt');
    assert.ok(n >= 59, 'zu wenige Minuten geprüft: ' + n);
    assert.ok(checkOrders(w, bt, Math.ceil((T0 + H + 5000) / MIN) * MIN, bt.lastT - 1000, 50000) > 5, 'keine großen Orders im Test');
    // nichts doppelt geladen: etwa so viele Trades geholt, wie im Bereich liegen
    const inRange = lowerBound(TR3, w.now) - lowerBound(TR3, T0 + H + 5000);
    assert.ok(w.fetched < inRange + 4 * w.page, `zu viel geladen: ${w.fetched} für ${inRange}`);
  });

  test(`Verbindungsabbruch: Lücke wird nachgeladen, nichts doppelt (${seek ? 'mit' : 'ohne'} Sprung)`, async () => {
    const w = new World(TR3, { seek });
    w.now = T0 + 2 * H;
    const bt = make(w);
    bt.start('fake', 'BTC', 50000, 84000); bt.footprint(true);
    feed(w, bt, w.now + 5000);
    bt.want(T0 + 1.5 * H, 4, null, 0);
    await idle(bt);
    const before = w.fetched;
    // Abbruch mitten in einer Millisekunde mit mehreren Trades: nur der erste davon kam noch an
    let i = lowerBound(TR3, w.now + 20000);
    while (!(TR3[i].t === TR3[i + 1].t)) i++;
    feed(w, bt, TR3[i].t - 1);
    bt.onTrade(TR3[i]);
    bt.liveBreak();
    assert.equal(bt.liveFrom, null);
    assert.ok(!bt.covered(TR3[i].t, TR3[i].t + 1), 'die angebrochene Millisekunde darf nicht als vollständig gelten');
    // 40 s später läuft der Stream wieder
    w.now = TR3[i].t + 40000;
    feed(w, bt, w.now + 4000, w.now);
    await idle(bt);
    feed(w, bt, w.now + 70000);
    await idle(bt);
    checkRange(w, bt, T0 + 1.5 * H, bt.lastT, 'nach Abbruch');
    const gapTrades = lowerBound(TR3, w.now) - i;
    assert.ok(w.fetched - before < gapTrades + 6 * w.page, `nach dem Abbruch zu viel geladen: ${w.fetched - before} für eine Lücke von ${gapTrades}`);
    // zweiter Abbruch ohne einen einzigen Trade dazwischen ändert nichts
    bt.liveBreak(); bt.liveBreak();
    feed(w, bt, w.now + 30000, w.now + 100);
    await idle(bt);
    feed(w, bt, w.now + 61000);
    await idle(bt);
    checkRange(w, bt, T0 + 1.5 * H, bt.lastT, 'nach zweitem Abbruch');
  });
}

test('Speicher: zweite Sitzung holt Gespeichertes von dort und lädt nur die Lücke', async () => {
  const w = new World(TR3), db = new FakeDb(), store = memStore();
  w.now = T0 + 1.5 * H;
  let bt = make(w, { db, store });
  bt.start('fake', 'BTC', 50000, 84000); bt.footprint(true);
  feed(w, bt, w.now + 3000);
  bt.want(T0 + 0.5 * H, 4, null, 0);
  await idle(bt);
  feed(w, bt, w.now + 5 * MIN);
  await idle(bt);
  bt.save();
  await tick(); await tick();
  const first = w.fetched, end1 = bt.lastT;
  const m = await db.meta('fake|BTC');
  assert.ok(m && m.cov.length === 1 && m.cov[0][0] <= T0 + 0.5 * H + MIN && m.cov[0][1] >= Math.floor(end1 / MIN) * MIN, 'Verzeichnis: ' + JSON.stringify(m && m.cov));
  assert.ok(db.mins.size >= 60, 'zu wenige Minuten gespeichert: ' + db.mins.size);
  bt.stop();
  // 20 Minuten später, neue Sitzung
  w.now = end1 + 20 * MIN; w.fetched = 0; w.pages = 0;
  bt = make(w, { db, store });
  bt.start('fake', 'BTC', 50000, 84000); bt.footprint(true);
  feed(w, bt, w.now + 2000, w.now);
  bt.want(T0 + 0.5 * H, 4, null, 0);
  await idle(bt);
  feed(w, bt, w.now + 2 * MIN);
  await idle(bt);
  checkRange(w, bt, T0 + 0.5 * H + MIN, bt.lastT, 'zweite Sitzung');
  const gap = lowerBound(TR3, w.now) - lowerBound(TR3, Math.floor(end1 / MIN) * MIN);
  assert.ok(w.fetched < gap + 5 * w.page && w.fetched < first / 2, `zweite Sitzung lädt zu viel: ${w.fetched} (Lücke ${gap}, erste Sitzung ${first})`);
  assert.ok(db.loads >= 1);
  assert.ok(checkOrders(w, bt, T0 + 0.5 * H + MIN, bt.lastT - 1000, 50000) > 5);
  // weiter zurück als gespeichert: nur das Stück darunter kommt von der Börse
  const f0 = w.fetched;
  bt.want(T0 + 0.25 * H, 4, null, 0);
  await idle(bt);
  checkRange(w, bt, T0 + 0.25 * H, bt.lastT, 'weiter zurück');
  const below = lowerBound(TR3, T0 + 0.5 * H + MIN) - lowerBound(TR3, T0 + 0.25 * H);
  assert.ok(w.fetched - f0 < below + 5 * w.page, `weiter zurück lädt zu viel: ${w.fetched - f0} für ${below}`);
});

test('Sichtbarer Bereich weit zurück: nur dieser wird geladen (Sprung), der Rest bleibt Lücke', async () => {
  const w = new World(TR3), db = new FakeDb();
  w.now = T0 + 2.9 * H;
  const bt = make(w, { db });
  bt.start('fake', 'BTC', 50000, 84000); bt.footprint(true);
  feed(w, bt, w.now + 2000);
  const win = [T0 + 20 * MIN, T0 + 40 * MIN];
  bt.want(w.now - 5 * MIN, 1, win, 100);
  await idle(bt);
  checkRange(w, bt, win[0], win[1], 'Fenster');
  assert.ok(bt.covered(win[0], win[1]));
  assert.ok(!bt.covered(T0 + 60 * MIN, T0 + 61 * MIN), 'zwischen Fenster und jetzt darf nichts geladen sein');
  const inWin = lowerBound(TR3, win[1]) - lowerBound(TR3, win[0]), recent = lowerBound(TR3, w.now) - lowerBound(TR3, w.now - 5 * MIN);
  assert.ok(w.fetched < inWin + recent + 8 * w.page, `zu viel geladen: ${w.fetched} für ${inWin} + ${recent}`);
  // Fenster verschoben (überlappt): nur das neue Stück
  const f0 = w.fetched;
  bt.want(w.now - 5 * MIN, 1, [T0 + 10 * MIN, T0 + 30 * MIN], 100);
  await idle(bt);
  checkRange(w, bt, T0 + 10 * MIN, T0 + 40 * MIN, 'Fenster verschoben');
  const add = lowerBound(TR3, T0 + 20 * MIN) - lowerBound(TR3, T0 + 10 * MIN);
  assert.ok(w.fetched - f0 < add + 4 * w.page, `verschobenes Fenster lädt zu viel: ${w.fetched - f0} für ${add}`);
  // Footprint-Historie aus (0 Stunden): kein Fenster; und älter als die Aufbewahrung (30 Tage) wird nicht geladen
  const f1 = w.fetched;
  bt.want(w.now - 5 * MIN, 1, [T0, T0 + 5 * MIN], 0);
  await idle(bt);
  assert.equal(bt.win, null);
  assert.ok(!bt.covered(T0 + MIN, T0 + 2 * MIN) && w.fetched - f1 < 3 * w.page, 'ohne Footprint-Historie geladen');
  bt.want(w.now - 5 * MIN, 1, [T0 - 40 * 24 * H, T0 - 40 * 24 * H + 5 * MIN], 2);
  await idle(bt);
  assert.equal(bt.win, null, 'Fenster älter als 30 Tage');
  bt.want(w.now - 5 * MIN, 1, [T0 - 31 * 24 * H, T0 + 5 * MIN], 2);
  assert.ok(bt.win && bt.win[0] > T0 - 30.1 * 24 * H, 'Fenster wird auf 30 Tage gekürzt');
  bt.want(w.now - 5 * MIN, 1, null, 2);
  await idle(bt);
  // das Ziel folgt der Ansicht: wieder vorn → Älteres wird nicht weiter geladen
  const f2 = w.fetched;
  bt.want(T0 + 30 * MIN, 1, null, 2);
  bt.want(w.now - 5 * MIN, 1, null, 2);
  await idle(bt);
  assert.ok(w.fetched - f2 < 4 * w.page, 'lädt nach dem Zurückschieben weiter: ' + (w.fetched - f2));
  // gespeichert wird auch das einzelne Stück; eine neue Sitzung zeigt es sofort
  await bt._persist();
  const m = await db.meta('fake|BTC');
  assert.ok(m.cov.length >= 2 && m.cov[0][0] === T0 + 10 * MIN && m.cov[0][1] === T0 + 40 * MIN, 'Verzeichnis: ' + JSON.stringify(m.cov.map(x => [(x[0] - T0) / MIN, (x[1] - T0) / MIN])));
  bt.stop();
  w.fetched = 0;
  const b2 = make(w, { db });
  b2.start('fake', 'BTC', 50000, 84000); b2.footprint(true);
  feed(w, b2, w.now + 2000, w.now);
  b2.want(w.now - MIN, 1, [T0 + 12 * MIN, T0 + 38 * MIN], 100);
  await idle(b2);
  checkRange(w, b2, T0 + 12 * MIN, T0 + 38 * MIN, 'neue Sitzung, Fenster aus dem Speicher');
  assert.ok(w.fetched < (lowerBound(TR3, w.now + 2000) - lowerBound(TR3, bt.lastT - MIN)) + 6 * w.page, 'neue Sitzung lädt das Fenster neu: ' + w.fetched);
});

test('Lange Pause (Handy geschlafen): danach lädt nur, was angesehen wird – die Lücke erst beim Zurückschieben', async () => {
  const w = new World(TR3);
  w.now = T0 + 1 * H;
  const bt = make(w);
  bt.start('fake', 'BTC', 50000, 84000); bt.footprint(true);
  feed(w, bt, w.now + 5000);
  bt.want(w.now - 3 * MIN, 4, null, 2);
  await idle(bt);
  const end1 = bt.lastT;
  bt.liveBreak();
  // 70 Minuten später ist der Stream wieder da; angesehen werden die letzten 3 Minuten
  w.now = T0 + 2 * H + 10 * MIN;
  const f0 = w.fetched;
  feed(w, bt, w.now + 3000, w.now);
  bt.want(w.now - 3 * MIN, 4, null, 2);
  await idle(bt);
  checkRange(w, bt, w.now - 3 * MIN, bt.lastT, 'nach der Pause');
  const recent = lowerBound(TR3, w.now) - lowerBound(TR3, w.now - 3 * MIN);
  assert.ok(w.fetched - f0 < recent + 5 * w.page, `nach der Pause zu viel geladen: ${w.fetched - f0} für ${recent}`);
  assert.ok(!bt.covered(end1 + 5 * MIN, end1 + 6 * MIN), 'die Pause darf nicht ungefragt geladen werden');
  assert.ok(bt.fpFrom > end1 + 30 * MIN, 'zusammenhängend erst ab nach der Pause');
  // zurückgeschoben bis vor die Pause: jetzt wird sie geladen, alles hängt wieder zusammen
  bt.want(end1 - 2 * MIN, 4, null, 2);
  await idle(bt);
  checkRange(w, bt, end1 - 2 * MIN, bt.lastT, 'Pause nachgeladen');
  assert.ok(bt.fpFrom <= end1 - 2 * MIN);
});

test('Börse gibt nur die letzten Stunden heraus (wie Binance Perp 48 Std.): Älteres nur aus dem Speicher', async () => {
  const db = new FakeDb();
  // Sitzung 1: ein Fenster laden, solange die Börse es noch herausgibt
  const w = new World(TR3, { back: 1 * H });
  w.now = T0 + 1 * H;
  const b1 = make(w, { db });
  b1.start('fake', 'BTC', 50000, 84000); b1.footprint(true);
  feed(w, b1, w.now + 2000);
  const old = [T0 + 20 * MIN, T0 + 40 * MIN];
  b1.want(w.now - 2 * MIN, 0, old, 2);
  await idle(b1);
  checkRange(w, b1, old[0], old[1], 'Sitzung 1');
  await b1._persist();
  b1.stop();
  assert.equal(w.tooOld, 0);
  // Sitzung 2, fast zwei Stunden später: das alte Fenster liegt jetzt hinter der Grenze der Börse
  w.now = T0 + 2.9 * H; w.fetched = 0; w.pages = 0;
  const b2 = make(w, { db });
  b2.start('fake', 'BTC', 50000, 84000); b2.footprint(true);
  feed(w, b2, w.now + 2000, w.now);
  b2.want(w.now - 2 * MIN, 0, [T0 + 10 * MIN, T0 + 45 * MIN], 2);
  await idle(b2);
  checkRange(w, b2, old[0], old[1], 'Sitzung 2: aus dem Speicher');
  assert.ok(!b2.covered(T0 + 12 * MIN, T0 + 13 * MIN), 'was nie geladen war, bleibt leer');
  assert.equal(w.tooOld, 0, 'hinter der Grenze der Börse darf nicht gefragt werden');
  const recent = lowerBound(TR3, w.now + 2000) - lowerBound(TR3, w.now - 2 * MIN);
  assert.ok(w.fetched < recent + 4 * w.page, `altes Fenster von der Börse geladen: ${w.fetched}`);
  // ein Fenster, das die Grenze schneidet: geladen wird der Teil, den die Börse noch herausgibt
  const edge = w.now - 1 * H;
  b2.want(w.now - 2 * MIN, 0, [edge - 10 * MIN, edge + 10 * MIN], 2);
  await idle(b2);
  assert.ok(b2.covered(edge + 2 * MIN, edge + 10 * MIN), 'Teil innerhalb der Grenze fehlt');
  assert.ok(!b2.covered(edge - 5 * MIN, edge - 4 * MIN));
  checkRange(w, b2, edge + 2 * MIN, edge + 10 * MIN, 'an der Grenze');
  // innerhalb der Grenze geht es wie gewohnt
  b2.want(w.now - 2 * MIN, 0, [w.now - 50 * MIN, w.now - 40 * MIN], 2);
  await idle(b2);
  checkRange(w, b2, w.now - 50 * MIN, w.now - 40 * MIN, 'innerhalb der Grenze');
});

test('Börse liefert nur die letzten Trades (wie Bybit): alles Gesammelte kommt aus dem Speicher wieder – auch weit zurück', async () => {
  const db = new FakeDb(), w = new World(TR3, { seek: false, limited: 200 });
  const session = async (from, mins) => {
    w.now = from;
    const bt = make(w, { db });
    bt.start('fake', 'BTC', 50000, 84000); bt.footprint(true);
    feed(w, bt, from + 1000, from);
    bt.want(from - MIN, 1, null, 2);
    await idle(bt);
    feed(w, bt, from + mins * MIN);
    await bt._persist();
    bt.stop();
  };
  await session(T0 + 20 * MIN, 12);      // gesammelt: etwa 0:20 – 0:32
  await session(T0 + 70 * MIN, 12);      // gesammelt: etwa 1:10 – 1:22
  w.now = T0 + 2.5 * H; w.fetched = 0;
  const bt = make(w, { db });
  bt.start('fake', 'BTC', 50000, 84000); bt.footprint(true);
  feed(w, bt, w.now + 1000, w.now);
  // zusammenhängend gewünscht: 2 Std. zurück → das jüngere Stück (1:10 – 1:22) liegt darin, hinter einer Lücke
  bt.want(T0 + 1 * H, 2, null, 2);
  await idle(bt);
  checkRange(w, bt, T0 + 71 * MIN, T0 + 81 * MIN, 'gespeichertes Stück hinter der Lücke');
  assert.ok(!bt.covered(T0 + 100 * MIN, T0 + 101 * MIN), 'die Lücke selbst kann die Börse nicht füllen');
  // weit zurückgeschoben: das ältere Stück kommt über das sichtbare Fenster, obwohl die Börse nicht springen kann
  bt.want(T0 + 2 * H, 2, [T0 + 15 * MIN, T0 + 40 * MIN], 2);
  await idle(bt);
  checkRange(w, bt, T0 + 21 * MIN, T0 + 31 * MIN, 'älteres Stück über das Fenster');
  assert.ok(w.fetched <= 3 * 200, 'Börse mit nur letzten Trades wird nicht weiter gefragt: ' + w.fetched);
});

test('Ruhiger Markt nach dem Live-Beginn (Sprung braucht einen späteren Trade): Naht schließt sich nach kurzem Warten, ohne dauernd nachzufragen', async () => {
  // dicht bis 1:00:00, dann der erste Live-Trade (mit weiteren Trades in derselben Millisekunde), danach fünf Minuten nichts
  let i0 = lowerBound(TR3, T0 + 1 * H);
  while (!(TR3[i0].t === TR3[i0 + 1].t && TR3[i0 - 1].t < TR3[i0].t)) i0++;
  const first = TR3[i0];
  const TRQ = TR3.filter(x => x.t <= first.t || x.t > first.t + 5 * MIN);
  for (const know of [true, false]) {
    // know = false: die Börse kennt den ersten Live-Trade nie (wie die nachgestellte Börse im Browser-Test) – er zählt dann aus dem Stream
    const list = know ? TRQ : TRQ.filter(x => x.t !== first.t);
    const w = new World(list, { strictSeek: true });
    w.now = first.t;
    const bt = make(w);
    bt.start('fake', 'BTC', 50000, 84000); bt.footprint(true);
    for (const tr of TRQ) if (tr.t === first.t) bt.onTrade(tr);      // alle Trades dieser Millisekunde kommen live
    bt.fedTo = first.t;
    bt.want(w.now - 3 * MIN, 1, null, 2);
    assert.ok(!bt.covered(first.t, first.t + 1), 'die Millisekunde des ersten Live-Trades gilt nicht sofort als vollständig');
    await idle(bt);
    assert.ok(w.now - first.t < 30000, 'Naht braucht zu lange: ' + (w.now - first.t));
    assert.ok(bt.covered(first.t - 3 * MIN, first.t + 1), 'Naht nicht geschlossen');
    assert.ok(bt.fpFrom <= first.t - 3 * MIN, 'Historie hängt nicht am Live-Stück');
    // nötig sind die Seiten für die 3 Minuten Historie – dazu höchstens eine Handvoll Versuche an der Naht
    const base = Math.ceil((lowerBound(list, first.t + 1) - lowerBound(list, first.t - 3 * MIN)) / w.page) + 1;
    assert.ok(w.pages + w.probes < base + 12, `fragt im ruhigen Markt dauernd nach: ${w.pages} Seiten, ${w.probes} Sprünge (nötig ${base})`);
    // die Minute der Naht stimmt mit der Wahrheit (alle Trades, auch die der ersten Live-Millisekunde, genau einmal)
    const mt = Math.floor(first.t / MIN) * MIN;
    const want = truthMinute(TRQ, mt, bt.data.rb), got = bt.data.min.get(mt)?.rows || new Map();
    assert.equal(got.size, want.size, 'Stufen der Naht-Minute (' + (know ? 'Börse kennt den Trade' : 'Börse kennt ihn nicht') + ')');
    for (const [r, c] of want) { const g = got.get(r); assert.ok(g && Math.abs(g[0] - c[0]) < 1e-6 && Math.abs(g[1] - c[1]) < 1e-6, `Naht-Minute Stufe ${r}: ${g} statt ${c}`); }
    // später kommen wieder Trades: nichts fehlt, nichts doppelt
    w.now = Math.max(w.now, first.t + 5 * MIN);
    feed(w, bt, first.t + 7 * MIN);
    await idle(bt);
    if (know) checkRange(w, bt, first.t - 2 * MIN, first.t + 6 * MIN, 'über die Naht');
    bt.stop();
  }
});

test('Naht noch offen und der Chart wird weit zurückgeschoben: Laden wird fertig, die Naht kommt dran, sobald sie wieder gebraucht wird', async () => {
  // Wie im Browser gleich nach dem Öffnen: der Sprung braucht einen späteren Trade (strictSeek), die Naht zum Live-Stück
  // ist deshalb zunächst zurückgestellt. Schiebt man in diesem Moment weit zurück, braucht die Naht niemand mehr –
  // ohne die Prüfung in _pump wartete das Laden dann für immer auf sie („lädt Historie …“ blieb stehen).
  let i0 = lowerBound(TR3, T0 + 2.5 * H);
  while (!(TR3[i0 - 1].t < TR3[i0].t && TR3[i0].t < TR3[i0 + 1].t)) i0++;
  const first = TR3[i0];
  const TRQ = TR3.filter(x => x.t <= first.t || x.t > first.t + 5 * MIN);   // danach fünf Minuten kein Trade
  const w = new World(TRQ, { strictSeek: true });
  w.now = first.t;
  const bt = make(w);
  try {
  bt.start('fake', 'BTC', 50000, 84000); bt.footprint(true);
  bt.onTrade(first); bt.fedTo = first.t;
  // Ansicht vorn: nur das Fenster der sichtbaren Kerzen (Footprint), keine zusammenhängende Historie (0 Std., mit Sprung)
  bt.want(first.t - 10 * MIN, 0, [first.t - 10 * MIN, first.t + MIN], 2);
  for (let k = 0; k < 200 && !bt.stuck; k++) await tick();
  assert.ok(bt.stuck && bt.stuck.b === bt.liveFrom, 'die Naht ist zurückgestellt');
  // weit zurück – die Naht liegt in keinem gewünschten Bereich mehr
  const win = [T0 + 20 * MIN, T0 + 40 * MIN];
  bt.want(win[0], 0, win, 2);
  await idle(bt);
  checkRange(w, bt, win[0], win[1], 'Fenster weit zurück');
  assert.ok(!bt.covered(first.t, first.t + 1), 'die Naht ist noch offen (niemand braucht sie)');
  // Live-Trades stoßen das Laden nicht bei jedem Trade neu an, solange die Naht niemand braucht
  let pumps = 0;
  const pump = bt._pump.bind(bt);
  bt._pump = () => { pumps++; return pump(); };
  w.now = Math.max(w.now, first.t + 5 * MIN);
  feed(w, bt, first.t + 7 * MIN);
  await idle(bt);
  assert.equal(pumps, 0, 'Laden wird bei jedem Live-Trade angestoßen, obwohl nichts gebraucht wird');
  // wieder nach vorn: jetzt wird die Naht gebraucht – sie schließt sich, nichts fehlt, nichts doppelt
  bt.want(first.t - 10 * MIN, 0, [first.t - 10 * MIN, first.t + 8 * MIN], 2);
  await idle(bt);
  assert.ok(bt.covered(first.t - 10 * MIN, first.t + 6 * MIN), 'Naht nicht geschlossen');
  checkRange(w, bt, first.t - 9 * MIN, first.t + 6 * MIN, 'wieder vorn: über die Naht');
  assert.equal(bt.stuck, null, 'nichts mehr zurückgestellt');
  } finally { bt.stop(); }   // auch im Fehlerfall: sonst liefe das Laden weiter, und der Testlauf endete nie
});

test('Zwei Lücken, für die die Börse nichts Neues hat: jede wird für sich gezählt – Laden wird fertig, kein Nachfragen ohne Ende', async () => {
  // Die Börse (REST) kennt Trades nur bis „end“, der Stream läuft weiter (so die nachgestellte Börse im Browser-Test; echt:
  // REST hängt dem Stream hinterher). Nach einem kurzen Abbruch des Streams gibt es zwei Lücken, die sich nicht füllen
  // lassen: die vor dem ersten Live-Stück und die Naht zum zweiten. Mit nur einem Merker setzten sie sich gegenseitig
  // immer wieder auf den ersten Versuch zurück – die Naht schloss sich nie, und es wurde ohne Ende nachgefragt.
  const end = T0 + 2 * H;
  const rest = TR3.filter(x => x.t <= end), live = TR3.filter(x => x.t > end + 10000);
  const w = new World(rest, { strictSeek: true });
  const L1 = live[0].t;
  w.now = L1;
  const bt = make(w);
  try {
    bt.start('fake', 'BTC', 50000, 84000); bt.footprint(true);
    let i = 0;
    for (; live[i].t < L1 + 8000; i++) { w.now = live[i].t; bt.onTrade(live[i]); }
    bt.liveBreak();                                           // Stream reißt ab …
    while (live[i].t < L1 + 11000) i++;                       // … drei Sekunden fehlen …
    w.now = live[i].t; bt.onTrade(live[i++]);                 // … und kommt wieder
    const L2 = w.now, from = L1 - 10 * MIN;
    bt.want(from, 1, null, 2);
    const stream = () => { while (i < live.length && live[i].t <= w.now) bt.onTrade(live[i++]); };
    for (let k = 0; k < 6000 && bt.loading; k++) { await tick(); stream(); }
    assert.equal(bt.loading, false, 'Laden wird nicht fertig: zwei zurückgestellte Lücken setzen sich gegenseitig zurück');
    assert.ok(bt.covered(from, w.now), 'nicht alles bis jetzt abgedeckt: ' + JSON.stringify(bt.cov.list().map(x => [Math.round((x[0] - end) / 100) / 10, x[1] === Infinity ? null : Math.round((x[1] - end) / 100) / 10])));
    assert.ok(w.now - L2 < 30000, 'die Naht braucht zu lange: ' + (w.now - L2) + ' ms');
    assert.ok(w.probes < 30, 'fragt zu oft nach: ' + w.probes + ' Sprünge, ' + w.pages + ' Seiten');
    assert.equal(bt.stuck, null, 'nichts mehr zurückgestellt');
    checkRange(w, bt, from + MIN, end - MIN, 'Historie bis zum Ende der Börsen-Daten');
    // danach ist Ruhe: weitere Live-Trades lösen keine Abfragen mehr aus
    const n1 = w.pages + w.probes;
    for (let k = 0; k < 300; k++) { w.now += 100; stream(); await tick(); }
    assert.equal(bt.loading, false, 'lädt wieder');
    assert.equal(w.pages + w.probes, n1, 'fragt weiter nach, obwohl alles da ist');
  } finally { bt.stop(); }
});

test('Börse sagt Sprung zu, liefert aber von vorn: weit entfernte Bereiche werden dann nicht geladen', async () => {
  const w = new World(TR3, { ignoreSeek: true });
  w.now = T0 + 2.9 * H;
  const bt = make(w);
  bt.start('fake', 'BTC', 50000, 84000); bt.footprint(true);
  feed(w, bt, w.now + 2000);
  bt.want(w.now - 5 * MIN, 0.2, [T0 + 20 * MIN, T0 + 40 * MIN], 100);
  await idle(bt);
  assert.equal(bt.seekOk, false);
  assert.ok(!bt.covered(T0 + 25 * MIN, T0 + 26 * MIN), 'das ferne Fenster darf ohne Sprung nicht von der Börse kommen');
  assert.equal(bt._nextGap() === null || bt._nextGap()[0] >= w.now - 0.2 * H - MIN, true, 'Lücke nur noch zusammenhängend ab jetzt');
  // zusammenhängend ab jetzt geht es weiter (wie bei Börsen ohne Sprung), aber nicht bis zum fernen Fenster in einem Zug
  checkRange(w, bt, w.now - 5 * MIN, bt.lastT, 'ohne Sprung weiter');
});

test('Börse liefert nur die letzten Trades: kein endloses Nachfragen, Abdeckung stimmt', async () => {
  const w = new World(TR3, { seek: false, limited: 500 });
  w.now = T0 + 2 * H;
  const bt = make(w);
  bt.start('fake', 'BTC', 50000, 84000); bt.footprint(true);
  feed(w, bt, w.now + 2000);
  bt.want(T0 + H, 4, null, 6);
  await idle(bt);
  assert.equal(bt.limited, true);
  assert.ok(w.pages <= 2, 'zu oft gefragt: ' + w.pages);
  const from = bt.fpFrom;
  assert.ok(from > T0 + H && from < w.now, 'Beginn der Historie: ' + (from - T0));
  feed(w, bt, w.now + 2 * MIN);
  checkRange(w, bt, from, bt.lastT, 'nur letzte Trades');
  assert.match(bt.info(), /Börse liefert nur letzte Trades/);
  // nach einem Abbruch wird einmal neu gefragt, dann ist Ruhe
  bt.liveBreak();
  w.now += 30000;
  feed(w, bt, w.now + 3000, w.now);
  await idle(bt);
  feed(w, bt, w.now + 61000);
  await idle(bt);
  assert.ok(w.pages <= 4, 'nach dem Abbruch zu oft gefragt: ' + w.pages);
  checkRange(w, bt, from, bt.lastT, 'nur letzte Trades, nach Abbruch');
});

test('Zwei Fenster, ein Speicher: nur eines lädt, beide haben danach alles', async () => {
  // Seiten wie bei einer echten Börse: eine Seite reicht über etwa eine Minute, eine Runde über viele Minuten
  const w = new World(TR3, { page: 300 }), db = new FakeDb(), locks = new FakeLocks();
  w.now = T0 + 2 * H;
  const a = make(w, { db, locks }), b = make(w, { db, locks });
  for (const bt of [a, b]) { bt.start('fake', 'BTC', 50000, 84000); bt.footprint(true); }
  feed(w, a, w.now + 2000, w.now - 1); feed(w, b, w.now, w.now - 2001);
  a.want(T0 + H, 4, null, 0); b.want(T0 + H, 4, null, 0);
  await idle(a, 8000); await idle(b, 8000);
  // ein paar Minuten weiter, damit auch die Minute des Starts fertig und gespeichert ist
  const to = w.now + 3 * MIN;
  feed(w, a, to); feed(w, b, to);
  a.save(); b.save();
  await tick(); await tick();
  a.want(T0 + H, 4, null, 0); b.want(T0 + H, 4, null, 0);
  await idle(a, 8000); await idle(b, 8000);
  checkRange(w, a, T0 + H, a.lastT, 'Fenster A');
  checkRange(w, b, T0 + H, b.lastT, 'Fenster B');
  assert.equal(locks.max, 1, 'zwei Abfragen gleichzeitig');
  const inRange = lowerBound(TR3, w.now) - lowerBound(TR3, T0 + H);
  assert.ok(w.fetched < inRange * 1.25, `zusammen zu viel geladen: ${w.fetched} für ${inRange}`);
});

test('Fehler der Börse: es wird erneut versucht, die Daten stimmen trotzdem', async () => {
  const w = new World(TR3);
  w.now = T0 + 2 * H;
  const bt = make(w);
  bt.start('fake', 'BTC', 50000, 84000); bt.footprint(true);
  feed(w, bt, w.now + 2000);
  w.fail = 2;
  bt.want(T0 + 1.8 * H, 4, null, 0);
  await idle(bt, 20000);
  feed(w, bt, w.now + 61000);
  await idle(bt);
  assert.equal(bt.error, null);
  checkRange(w, bt, T0 + 1.8 * H, bt.lastT, 'nach Fehlern');
});

test('Ohne Live-Trades (ruhiger Coin): Historie kommt trotzdem, die Naht stimmt, sobald Trades kommen', async () => {
  const w = new World(TR3, { seek: true });
  w.now = T0 + 2 * H;
  const bt = make(w);
  bt.start('fake', 'BTC', 50000, 84000); bt.footprint(true);
  bt.want(T0 + 1.9 * H, 4, null, 0);
  await idle(bt);
  assert.ok(bt.fpFrom <= T0 + 1.9 * H, 'Historie ohne Live-Stream fehlt');
  assert.ok(!bt.covered(w.now - 1, w.now + 10), 'ohne Live-Stream darf „jetzt“ nicht als vollständig gelten');
  const p0 = w.pages;
  await idle(bt);
  assert.equal(w.pages, p0, 'fragt ohne Grund weiter');
  // später kommen Trades
  w.now += 45000;
  feed(w, bt, w.now + 3000, w.now);
  await idle(bt);
  feed(w, bt, w.now + 61000);
  await idle(bt);
  checkRange(w, bt, T0 + 1.9 * H, bt.lastT, 'später live');
});

test('Anderes Raster im Speicher: wird verworfen statt falsch gemischt', async () => {
  const w = new World(TR3), db = new FakeDb();
  w.now = T0 + 2 * H;
  await db.save('fake|BTC', 0.5, [[T0, T0 + H]], [{ mt: T0, r: [1, 2, 3], s: [], o: [], ku: 1 }]);
  const bt = make(w, { db });
  bt.start('fake', 'BTC', 50000, 84000); bt.footprint(true);
  feed(w, bt, w.now + 2000);
  bt.want(T0 + 1.9 * H, 4, null, 0);
  await idle(bt);
  feed(w, bt, w.now + 2 * MIN);
  await idle(bt);
  await bt._persist();
  const m = await db.meta('fake|BTC');
  assert.equal(m.rb, bt.data.rb);
  assert.ok(m.cov[0][0] >= T0 + 1.8 * H, 'altes Verzeichnis nicht verworfen: ' + JSON.stringify(m.cov));
  checkRange(w, bt, T0 + 1.9 * H, bt.lastT, 'nach Verwerfen');
});
