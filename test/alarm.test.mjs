// Rechentests ab 1.9.16: dauerhafte Alarme („nur einmal“ oder „dauerhaft“) – die Regel der Pause, das Wieder-scharf-Stellen
// in den Zeichnungs-Speichern und das Listen-Format zwischen den Geräten.
// Aufruf: node --test test/alarm.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

// nachgestellter Browser-Speicher
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => { mem.set(k, String(v)); }, removeItem: (k) => { mem.delete(k); },
  key: (i) => [...mem.keys()][i] ?? null, get length() { return mem.size; },
};
const R = await import('../js/alarmrepeat.js');
const B = await import('../js/alarmbell.js');
const P = await import('../js/remoteproto.js');
const W = await import('../js/alertwatch.js');
const read = (k) => JSON.parse(mem.get(k) || 'null');
const MIN = 60000;
const alarm = (o = {}) => ({ id: 'a1', type: 'alert', pts: [{ t: 0, p: 100 }, { t: 0, p: 100 }], cond: 'cross', ...o });

test('Pause-Regel: nur einmal bleibt aus, dauerhaft ruht und ist danach ein neuer Fall', () => {
  // nie ausgelöst: scharf, Kennung = rearm
  assert.equal(R.restUntil({ rearm: 0 }, 0), 0);
  assert.equal(R.armStamp({ rearm: 500, rep: 1 }, 0), 500);
  // nur einmal: nach dem Auslösen aus – bis er wieder scharf gestellt wird
  assert.equal(R.restUntil({ rearm: 0 }, 1000), Infinity);
  assert.equal(R.restUntil({ rearm: 2000 }, 1000), 0);
  assert.equal(R.armStamp({ rearm: 2000 }, 1000), 2000);
  // dauerhaft: ruht bis zum Ende der Pause; die Kennung des neuen Falls ist das Ende der Pause
  assert.equal(R.restUntil({ rearm: 0, rep: 1 }, 1000), 1000 + MIN);
  assert.equal(R.restUntil({ rearm: 0, rep: 5 }, 1000), 1000 + 5 * MIN);
  assert.equal(R.armStamp({ rearm: 0, rep: 1 }, 1000), 1000 + MIN);
  // von Hand wieder scharf gestellt (auch mitten in der Pause): sofort scharf
  assert.equal(R.restUntil({ rearm: 1500, rep: 60 }, 1000), 0);
  assert.equal(R.armStamp({ rearm: 1500, rep: 60 }, 1000), 1500);
});

test('Wieder scharf stellen: nur dauerhafte, nur nach der Pause, mit dem Ende der Pause als Zeitpunkt', () => {
  const t0 = 1_000_000;
  const items = [
    alarm({ id: 'once', fired: t0 }),                       // nur einmal: bleibt aus
    alarm({ id: 'rep', rep: true, fired: t0, rearm: 5 }),   // dauerhaft, Pause um
    alarm({ id: 'young', rep: true, fired: t0 + 50_000 }),  // dauerhaft, Pause läuft noch
    alarm({ id: 'live', rep: true }),                       // dauerhaft, scharf
    { id: 'line', type: 'hline', pts: [{ t: 0, p: 1 }, { t: 0, p: 1 }], rep: true, fired: t0 },
  ];
  assert.equal(R.repeatDue(items[1], t0 + MIN, MIN), true);
  assert.equal(R.repeatDue(items[1], t0 + MIN - 1, MIN), false);
  assert.equal(R.rearmList(items, t0 + MIN, MIN), true);
  assert.equal(items[0].fired, t0);
  assert.equal(items[1].fired, null);
  assert.equal(items[1].rearm, t0 + MIN, 'Ende der Pause, nicht „jetzt“');
  assert.equal(items[2].fired, t0 + 50_000);
  assert.equal(items[3].rearm, undefined);
  assert.equal(items[4].fired, t0, 'andere Zeichnungen bleiben unberührt');
  assert.equal(R.rearmList(items, t0 + MIN, MIN), false, 'zweiter Durchlauf ändert nichts');
  // lange aus gewesen: der Zeitpunkt bleibt das Ende der Pause
  const late = [alarm({ rep: true, fired: t0 })];
  R.rearmList(late, t0 + 500 * MIN, MIN);
  assert.equal(late[0].rearm, t0 + MIN);
});

test('Alle Speicher: fällige Alarme werden überall scharf – außer im Speicher des offenen Charts', () => {
  mem.clear();
  const t0 = 2_000_000;
  mem.set('tqi-charts:draw:BTC', JSON.stringify([alarm({ id: 'b', rep: true, fired: t0 })]));
  mem.set('tqi-charts:draw:s25:BTC', JSON.stringify([alarm({ id: 'b', rep: true, fired: t0 }), alarm({ id: 'c', fired: t0 })]));
  mem.set('tqi-charts:draw:ETH', JSON.stringify([alarm({ id: 'e', rep: true, fired: t0 + 30_000 })]));
  mem.set('tqi-charts:other', JSON.stringify([alarm({ id: 'x', rep: true, fired: t0 })]));
  mem.set('tqi-charts:draw:SOL', '{kaputt');
  const changed = R.rearmDue(t0 + MIN, MIN, 'tqi-charts:draw:BTC');
  assert.deepEqual(changed, ['tqi-charts:draw:s25:BTC']);
  assert.equal(read('tqi-charts:draw:BTC')[0].fired, t0, 'den Speicher des offenen Charts stellt der Chart selbst um');
  assert.equal(read('tqi-charts:draw:s25:BTC')[0].fired, null);
  assert.equal(read('tqi-charts:draw:s25:BTC')[0].rearm, t0 + MIN);
  assert.equal(read('tqi-charts:draw:s25:BTC')[1].fired, t0, 'nur einmal: bleibt aus');
  assert.equal(read('tqi-charts:draw:ETH')[0].fired, t0 + 30_000, 'Pause läuft noch');
  assert.equal(read('tqi-charts:other')[0].fired, t0, 'kein Zeichnungs-Speicher');
  assert.deepEqual(R.rearmDue(t0 + 2 * MIN, MIN), ['tqi-charts:draw:BTC', 'tqi-charts:draw:ETH']);
});

test('Umstellen: ein Alarm überall, alle Alarme auf einmal', () => {
  mem.clear();
  mem.set('tqi-charts:draw:BTC', JSON.stringify([alarm({ id: 'b' }), alarm({ id: 'c' }), { id: 'l', type: 'hline', pts: [{ t: 0, p: 1 }, { t: 0, p: 1 }] }]));
  mem.set('tqi-charts:draw:s2:BTC', JSON.stringify([alarm({ id: 'b' })]));
  mem.set('tqi-charts:draw:ETH', JSON.stringify([alarm({ id: 'e', rep: true })]));
  assert.equal(R.setRepeatId('b', true), 2, 'beide Kopien');
  assert.equal(read('tqi-charts:draw:BTC')[0].rep, true);
  assert.equal(read('tqi-charts:draw:BTC')[1].rep, undefined);
  assert.equal(read('tqi-charts:draw:s2:BTC')[0].rep, true);
  assert.equal(R.setRepeatId('b', true), 0, 'schon so');
  assert.equal(R.setRepeatId('b', false, 'tqi-charts:draw:BTC'), 1, 'ohne den Speicher des offenen Charts');
  assert.equal(read('tqi-charts:draw:BTC')[0].rep, true);
  assert.equal('rep' in read('tqi-charts:draw:s2:BTC')[0], false, '„nur einmal“ wird nicht gespeichert');
  assert.equal(R.setRepeatAll(true), 2, 'c und die Kopie von b; b im Haupt-Speicher und e sind es schon');
  assert.ok(read('tqi-charts:draw:BTC').filter(x => x.type === 'alert').every(x => x.rep === true));
  assert.equal(read('tqi-charts:draw:BTC')[2].rep, undefined, 'Linien bekommen nichts');
  assert.equal(R.setRepeatAll(false), 4);
  assert.ok(![...mem.values()].some(v => v.includes('"rep"')));
});

test('Einstellungen: Vorgabe „nur einmal“, Pause 1 Minute; alte Einstellungen bleiben gültig', () => {
  mem.clear();
  assert.equal(B.bellCfg().repeat, false);
  assert.equal(B.repeatMin(), 1);
  assert.equal(B.repeatPauseMs(), MIN);
  mem.set('tqi-charts:alarm', JSON.stringify({ bell: false, vol: 0.4 }));   // Stand von vor 1.9.16
  assert.deepEqual(B.bellCfg(), { bell: false, vol: 0.4, repeat: false, repeatMin: 1 });
  B.setBellCfg({ repeat: true, repeatMin: 15 });
  assert.deepEqual(B.bellCfg(), { bell: false, vol: 0.4, repeat: true, repeatMin: 15 });
  assert.equal(B.repeatPauseMs(), 15 * MIN);
  B.setBellCfg({ repeatMin: 100000 });
  assert.equal(B.repeatMin(), 240, 'höchstens 4 Stunden');
  B.setBellCfg({ repeatMin: 'x' });
  assert.equal(B.repeatMin(), 1);
  assert.deepEqual(B.REPEAT_MINUTES.map(x => x[0]), [1, 5, 15, 60]);
});

test('Liste der Alarme aus den Speichern: ruhende dauerhafte Alarme gehören dazu, ausgelöste einmalige nicht', () => {
  mem.clear();
  mem.set('tqi-charts:draw:BTC', JSON.stringify([alarm({ id: 'live' }), alarm({ id: 'once', fired: 5 }), alarm({ id: 'rest', rep: true, fired: 7, rearm: 3 }), alarm({ id: 'both', rep: true, fired: 9 })]));
  mem.set('tqi-charts:draw:s25:BTC', JSON.stringify([alarm({ id: 'both', rep: true, rearm: 4, pts: [{ t: 0, p: 101 }, { t: 0, p: 101 }] })]));
  const ids = (m) => (m.get('BTC') || []).map(o => o.id).sort();
  assert.deepEqual(ids(W.allAlerts()), ['both', 'live'], 'wie bisher: nur die scharfen');
  assert.deepEqual(ids(W.allAlerts({ includeFired: true })), ['both', 'live', 'once', 'rest']);
  const rest = W.allAlerts({ resting: true });
  assert.deepEqual(ids(rest), ['both', 'live', 'rest']);
  const by = Object.fromEntries(rest.get('BTC').map(o => [o.id, o]));
  assert.equal(by.rest.fired, 7);
  assert.equal(by.rest.rep, true);
  assert.equal(by.live.rep, false);
  assert.equal(by.both.fired, 0, 'liegt er noch irgendwo scharf, zählt die scharfe Kopie');
  assert.equal(by.both.rearm, 4);
  assert.equal(by.both.p, 101);
  assert.deepEqual(by.both.keys.sort(), ['tqi-charts:draw:BTC', 'tqi-charts:draw:s25:BTC']);
});

test('Ausgelöst markieren: ein dauerhafter Alarm kann noch einmal ausgelöst haben', () => {
  mem.clear();
  mem.set('tqi-charts:draw:BTC', JSON.stringify([alarm({ id: 'r', rep: true, fired: 100 }), alarm({ id: 'n' })]));
  W.markFired('r', ['tqi-charts:draw:BTC'], 500);
  assert.equal(read('tqi-charts:draw:BTC')[0].fired, 100, 'ohne „again“ bleibt der erste Zeitpunkt (wie bisher)');
  W.markFired('r', ['tqi-charts:draw:BTC'], 500, true);
  assert.equal(read('tqi-charts:draw:BTC')[0].fired, 500);
  W.markFired('r', ['tqi-charts:draw:BTC'], 300, true);
  assert.equal(read('tqi-charts:draw:BTC')[0].fired, 500, 'nie zurück');
  W.markFired('n', ['tqi-charts:draw:BTC'], 700);
  assert.equal(read('tqi-charts:draw:BTC')[1].fired, 700);
});

test('Listen zwischen den Geräten: Pause und letzter Zeitpunkt reisen mit, ältere Versionen lesen wie bisher', () => {
  const items = [
    { id: 'a', base: 'BTC', p: 100, cond: 'up', note: 'n', rearm: 5 },
    { id: 'b', base: 'BTC', p: 101, cond: 'cross', note: '', rearm: 6, rep: 1 },
    { id: 'c', base: 'ETH', p: 9, cond: 'down', note: '', rearm: 0, rep: 15, fired: 777 },
    { id: 'd', base: 'ETH', p: 8, cond: 'cross', note: '', rearm: 0, ln: [1, 2, 3, 4, 0], dyn: 1, rep: 5 },
    { id: 'e', base: 'ETH', p: 7, cond: 'cross', note: '', rearm: 0, dyn: 1, rep: 0.5, fired: 9 },
  ];
  const msgs = P.listMessages(items, 1, 1000, { id: 'dev1', name: 'Handy' });
  assert.equal(msgs.length, 1);
  const rows = msgs[0].a;
  assert.deepEqual(rows[0], ['a', 'BTC', 100, 'u', 'n', 5], 'ohne „dauerhaft“ unverändert');
  assert.deepEqual(rows[1], ['b', 'BTC', 101, 'c', '', 6, 0, 1]);
  assert.deepEqual(rows[2], ['c', 'ETH', 9, 'd', '', 0, 0, 15, 777]);
  assert.deepEqual(rows[3], ['d', 'ETH', 8, 'c', '', 0, [1, 2, 3, 4, 0], 5]);
  assert.deepEqual(rows[4], ['e', 'ETH', 7, 'c', '', 0, 1, 0.5, 9]);
  const got = P.takeList(new Map(), msgs[0], 1000);
  assert.equal(got.dv, 'dev1');
  const by = Object.fromEntries(got.items.map(o => [o.id, o]));
  assert.deepEqual(by.a, { id: 'a', base: 'BTC', p: 100, cond: 'up', note: 'n', rearm: 5 });
  assert.deepEqual(by.b, { id: 'b', base: 'BTC', p: 101, cond: 'cross', note: '', rearm: 6, rep: 1 });
  assert.deepEqual(by.c, { id: 'c', base: 'ETH', p: 9, cond: 'down', note: '', rearm: 0, rep: 15, fired: 777 });
  assert.equal(by.d.rep, 5); assert.equal(by.d.dyn, 1); assert.deepEqual(by.d.ln, [1, 2, 3, 4, 0]);
  assert.equal(by.e.dyn, 1); assert.equal(by.e.rep, 0.5); assert.equal(by.e.fired, 9);
  // der Wächter reicht Listen weiter: dabei geht nichts verloren
  const again = P.takeList(new Map(), P.listMessages(got.items, 2, 1000, { id: 'dev1', name: 'Handy' })[0], 1000);
  assert.deepEqual(again.items, got.items);
  // so liest eine ältere Version (nur die ersten sieben Felder): die 0 im siebten Feld ist für sie „keine Linie“
  const old = (r) => ({ id: r[0], base: r[1], p: +r[2], rearm: +r[5] || 0, ln: Array.isArray(r[6]) && r[6].length >= 4, dyn: Array.isArray(r[6]) || r[6] === 1 });
  assert.deepEqual(old(rows[1]), { id: 'b', base: 'BTC', p: 101, rearm: 6, ln: false, dyn: false });
  assert.deepEqual(old(rows[3]), { id: 'd', base: 'ETH', p: 8, rearm: 0, ln: true, dyn: true });
  assert.deepEqual(old(rows[4]), { id: 'e', base: 'ETH', p: 7, rearm: 0, ln: false, dyn: true });
});

test('Über Geräte hinweg: ruht bei allen gleich lang, eine Meldung in der Pause ist dieselbe Berührung', () => {
  const o = { id: 'b', rearm: 6, rep: 1 };
  const t1 = 10_000_000;
  // alle rechnen vom selben Zeitpunkt: gleiche Ruhe, gleiche Kennung des neuen Falls
  assert.equal(R.restUntil(o, t1), t1 + MIN);
  assert.equal(R.armStamp(o, t1), t1 + MIN);
  // eine zweite Meldung zwei Sekunden später (PC und Wächter melden dieselbe Berührung) liegt in der Pause
  assert.ok(t1 + 2000 < R.restUntil(o, t1) - R.repTol(MIN));
  assert.equal(R.repTol(MIN), 5000); assert.equal(R.repTol(3000), 1500, 'sehr kurze Pause: höchstens die Hälfte');
  // das Gerät stellt ihn mit dem Ende der Pause scharf: bei den anderen zählt das als „seither wieder scharf“
  const own = [alarm({ id: 'b', rep: true, fired: t1, rearm: 6 })];
  R.rearmList(own, t1 + MIN + 3000, MIN);
  assert.equal(R.restUntil({ ...o, rearm: own[0].rearm }, t1), 0);
  // hat ein anderes Gerät kurz nach der Pause schon wieder ausgelöst, ruht er dort trotzdem weiter (kein doppeltes Klingeln)
  const t2 = t1 + MIN + 1000;
  assert.equal(R.restUntil({ ...o, rearm: own[0].rearm }, t2), t2 + MIN);
});
