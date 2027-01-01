// Rechentests ab 1.9.20: alles läuft über Binance Perp – Symbol-Liste von Binance, Standard-Markt, Stern an jeder Börse,
// Börse der Alarm-Prüfung, Listen-Format zwischen den Geräten, einmalige Umstellung gespeicherter Stände, Art der Symbole.
// Aufruf: node --test test/v1920.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

// nachgestellter Browser-Speicher
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => { mem.set(k, String(v)); }, removeItem: (k) => { mem.delete(k); },
  key: (i) => [...mem.keys()][i] ?? null, get length() { return mem.size; },
};
const read = (k) => JSON.parse(mem.get(k) || 'null');
// nachgestelltes Netz: Antwort je Adresse
let NET = {}, CALLS = [];
globalThis.fetch = async (url) => {
  CALLS.push(String(url));
  const hit = Object.keys(NET).find(k => String(url).includes(k));
  if (!hit) return { ok: false, status: 503, text: async () => '{"msg":"aus"}' };
  const v = typeof NET[hit] === 'function' ? NET[hit](String(url)) : NET[hit];
  return { ok: true, status: 200, text: async () => JSON.stringify(v) };
};

const X = await import('../js/exchanges.js');
const S = await import('../js/stars.js');
const T = await import('../js/tickerstream.js');
const P = await import('../js/remoteproto.js');
const M = await import('../js/mainmarket.js');
const SC = await import('../js/scanner.js');
const DAY = 864e5;
const tick = (symbol, o = {}) => ({ symbol, lastPrice: '10', priceChangePercent: '1.5', quoteVolume: '2000000', closeTime: Date.now(), ...o });

test('ohne Symbol-Liste: Binance Perp ist der Standard, „gibt es dort?“ ist noch offen', () => {
  assert.equal(X.MAIN_MARKET, 'binance-perp');
  assert.equal(X.FALLBACK_MARKET, 'bybit-perp');
  assert.equal(X.onBinancePerp('BTCUSDT'), null);
  assert.equal(X.defaultMarket('BTC'), 'binance-perp');
  assert.equal(X.defaultMarket('GIBTESNICHT'), 'binance-perp');
  // Alarm-Prüfung: solange die Liste fehlt, wie bis 1.9.19 über Bybit Perp (kein unbekanntes Symbol im Binance-Strom)
  assert.equal(T.alarmMarket('BTC'), 'bybit-perp');
  assert.equal(T.alarmMarket('BTC', 'okx-perp'), 'okx-perp');
  assert.equal(M.listReady(), false);
  assert.equal(M.storesToMainNow(), -1);
});

test('Liste nicht ladbar: nichts wird behauptet, frühestens nach einer Minute wird wieder gefragt', async () => {
  NET = {}; CALLS = [];
  assert.equal(await X.loadBinancePerps(), false);
  const n = CALLS.length;
  assert.ok(n >= 1);
  assert.equal(await X.loadBinancePerps(), false);
  assert.equal(CALLS.length, n, 'kein zweiter Versuch innerhalb einer Minute');
  assert.equal(X.onBinancePerp('BTCUSDT'), null);
  X._test.bn.failT = 0;
});

test('alle Ticker von Binance: Quartals-Kontrakte, USDC, tote und kurslose Symbole fallen weg', async () => {
  const many = Array.from({ length: 24 }, (_, i) => tick('C' + String(i).padStart(2, '0') + 'USDT'));
  NET = { '/fapi/v1/ticker/24hr': [
    tick('BTCUSDT', { lastPrice: '60000', priceChangePercent: '-2.25', quoteVolume: '9000000000' }), tick('ETHUSDT'), tick('1000PEPEUSDT'), ...many,
    tick('BTCUSDT_270326'), tick('BTCUSDC'), tick('ALTUSDT', { closeTime: Date.now() - 30 * DAY }), tick('NULLUSDT', { lastPrice: '0' }), tick('币安人生USDT'), { foo: 1 }, null,
  ] };
  let told = 0;
  const off = X.onPerpList(() => { told++; });
  const list = await X.binancePerpTickers();
  assert.equal(list.length, 27);
  assert.deepEqual(list[0], { sym: 'BTCUSDT', last: 60000, chg: -2.25, to: 9e9 });
  assert.equal(told, 1, 'Liste zum ersten Mal da: Bescheid');
  for (const s of ['BTCUSDT', 'ETHUSDT', '1000PEPEUSDT', 'C00USDT']) assert.equal(X.onBinancePerp(s), true);
  for (const s of ['BTCUSDT_270326', 'BTCUSDC', 'ALTUSDT', 'NULLUSDT', 'XYZUSDT']) assert.equal(X.onBinancePerp(s), false);
  assert.equal(read('tqi-charts:bn-perps').s.length, 27);
  // dieselbe Liste noch einmal: kein neuer Bescheid; frisch: keine neue Abfrage
  await X.binancePerpTickers();
  assert.equal(told, 1);
  CALLS = [];
  assert.equal(await X.loadBinancePerps(), true);
  assert.equal(CALLS.length, 0);
  off();
  assert.equal(M.listReady(), true);
});

test('zu kurze Antwort (Störung bei Binance) ersetzt die gemerkte Liste nicht', async () => {
  NET = { '/fapi/v1/ticker/24hr': [tick('BTCUSDT'), tick('ETHUSDT')] };
  const list = await X.binancePerpTickers();
  assert.equal(list.length, 2);
  assert.equal(X.onBinancePerp('C05USDT'), true, 'alte Liste gilt weiter');
});

test('Standard-Markt: Binance Perp – nur ein Coin, den es dort nicht gibt, läuft über Bybit Perp', () => {
  assert.equal(X.defaultMarket('BTC'), 'binance-perp');
  assert.equal(X.defaultMarket('PEPE'), 'binance-perp', '1000PEPEUSDT');
  assert.equal(X.defaultMarket('XYZ'), 'bybit-perp');
  assert.equal(S.coinMarket('ETH'), 'binance-perp');
  assert.equal(S.coinMarket('XYZ'), 'bybit-perp');
});

test('Stern an jeder Börse: die Börse wird je Coin gemerkt, ohne gemerkte Börse gilt der Standard', () => {
  mem.delete('tqi-charts:stars'); mem.delete('tqi-charts:star-mk');
  assert.deepEqual(S.stars.list(), ['ZEC', 'HYPE', 'NEAR', 'ENA', 'TRX', 'PAXG', 'ALGO'], 'einmal vorbelegt');
  mem.set('tqi-charts:stars', JSON.stringify(['ETH']));
  assert.equal(S.stars.market('ETH'), null);
  assert.equal(S.coinMarket('ETH'), 'binance-perp');
  // Stern von ETH an OKX hängen
  S.stars.set('ETH', 'okx-perp');
  assert.deepEqual(read('tqi-charts:stars'), ['ETH'], 'die Liste selbst bleibt, wie ältere Versionen sie lesen');
  assert.deepEqual(read('tqi-charts:star-mk'), { ETH: 'okx-perp' });
  assert.equal(S.coinMarket('ETH'), 'okx-perp');
  // neuer Stern an Coinbase Spot
  assert.equal(S.stars.toggle('BTC', 'coinbase-spot'), true);
  assert.deepEqual(S.stars.list(), ['ETH', 'BTC']);
  assert.equal(S.coinMarket('BTC'), 'coinbase-spot');
  // zurück auf den Standard: der Eintrag verschwindet
  S.stars.set('ETH', null);
  assert.deepEqual(read('tqi-charts:star-mk'), { BTC: 'coinbase-spot' });
  assert.equal(S.coinMarket('ETH'), 'binance-perp');
  // Stern weg: auch die gemerkte Börse – der Coin läuft wieder über den Standard
  assert.equal(S.stars.toggle('BTC'), false);
  assert.deepEqual(S.stars.list(), ['ETH']);
  assert.deepEqual(read('tqi-charts:star-mk'), {});
  assert.equal(S.coinMarket('BTC'), 'binance-perp');
  // unbekannte Börse oder Reste im Speicher (Sync von einem anderen Gerät): zählen nicht
  mem.set('tqi-charts:star-mk', JSON.stringify({ ETH: 'gibt-es-nicht', DOGE: 'okx-perp' }));
  assert.equal(S.stars.market('ETH'), null);
  assert.equal(S.coinMarket('ETH'), 'binance-perp');
  assert.equal(S.coinMarket('DOGE'), 'bybit-perp', 'DOGE hat keinen Stern (und steht hier nicht in der Binance-Liste): die gemerkte Börse gilt nicht');
  // ein Stern an Binance Perp für einen Coin, den die Liste nicht kennt: ausdrücklich gemerkt
  S.stars.set('XYZ', 'binance-perp');
  assert.equal(S.coinMarket('XYZ'), 'binance-perp');
  S.stars.remove('XYZ');
  mem.delete('tqi-charts:star-mk');
});

test('Alarm-Prüfung: Binance Perp nur für Coins aus der Liste, sonst Bybit Perp; ein Stern woanders gilt', () => {
  assert.equal(T.TICKER_MARKET, 'binance-perp');
  assert.equal(T.alarmMarket('BTC'), 'binance-perp');
  assert.equal(T.alarmMarket('PEPE'), 'binance-perp');
  assert.equal(T.alarmMarket('XYZ'), 'bybit-perp');
  assert.equal(T.alarmMarket('BTC', 'coinbase-spot'), 'coinbase-spot');
  assert.equal(T.alarmMarket('XYZ', 'okx-perp'), 'okx-perp');
  assert.equal(T.alarmMarket('XYZ', 'binance-perp'), 'bybit-perp', 'nicht in der Liste: nicht in den Binance-Strom');
  assert.equal(T.alarmMarket('BTC', 'unsinn'), 'binance-perp');
});

test('Alarm-Liste zwischen den Geräten: die Börse als zehntes Feld, ältere Versionen lesen sie nicht', () => {
  const items = [
    { id: 'a', base: 'ETH', p: 3000, cond: 'up', note: 'x', rearm: 0 },
    { id: 'b', base: 'SOL', p: 200, cond: 'cross', note: '', rearm: 5, m: 'okx-perp' },
    { id: 'c', base: 'BTC', p: 60000, cond: 'down', note: '', rearm: 0, rep: 15, fired: 777, m: 'coinbase-spot' },
    { id: 'd', base: 'ADA', p: 1, cond: 'cross', note: '', rearm: 0, ln: [1, 2, 3, 4, 0], dyn: 1, m: 'bybit-perp' },
    { id: 'e', base: 'XRP', p: 3, cond: 'cross', note: '', rearm: 0, m: 'Böse<script>' },
  ];
  const msgs = P.listMessages(items, 1, 1000, { id: 'pc', name: 'PC' });
  const rows = msgs[0].a;
  assert.equal(rows[0].length, 6, 'ohne Börse: Zeile wie bisher');
  assert.deepEqual(rows[1].slice(6), [0, 0, 0, 'okx-perp']);
  assert.deepEqual(rows[2].slice(6), [0, 15, 777, 'coinbase-spot']);
  assert.deepEqual(rows[3].slice(6), [[1, 2, 3, 4, 0], 0, 0, 'bybit-perp']);
  assert.equal(rows[4].length, 6, 'ungültige Börse wird nicht geschickt');
  const got = P.takeList(new Map(), msgs[0], 1000);
  assert.equal(got.items.length, 5);
  assert.equal(got.items[0].m, undefined);
  assert.equal(got.items[1].m, 'okx-perp');
  assert.equal(got.items[1].rep, undefined, 'die aufgefüllten Nullen sind keine Pause');
  assert.equal(got.items[2].m, 'coinbase-spot');
  assert.equal(got.items[2].rep, 15);
  assert.equal(got.items[2].fired, 777);
  assert.deepEqual(got.items[3].ln, [1, 2, 3, 4, 0]);
  assert.equal(got.items[3].m, 'bybit-perp');
  // eine fremde Liste mit Unsinn im zehnten Feld
  const bad = P.takeList(new Map(), { k: 'list', seq: 2, i: 0, n: 1, a: [['z', 'ETH', 5, 'c', '', 0, 0, 0, 0, 'x y'], ['y', 'ETH', 6, 'c', '', 0, 0, 0, 0, 42]] }, 1000);
  assert.equal(bad.items.length, 2);
  assert.equal(bad.items[0].m, undefined);
  assert.equal(bad.items[1].m, undefined);
});

test('einmalige Umstellung: Bybit Perp → Binance Perp, wo es den Coin dort gibt', () => {
  const there = (b) => b === 'BTC' || b === 'ETH';
  const o = { mtfCoin: { base: 'ETH', market: 'bybit-perp' }, exCoin: { base: 'XYZ', market: 'bybit-perp' }, x: [{ b: 'BTC', m: 'bybit-perp' }, { b: 'BTC', m: 'okx-perp' }],
    cells: { 1: { base: 'BTC', market: 'bybit-perp', tf: '15m' }, 2: { base: 'BTC', market: 'coinbase-spot' } }, market: 'bybit-perp', feed: 'bybit-perp' };
  assert.equal(M.moveMarkets(o, there), 3);
  assert.equal(o.mtfCoin.market, 'binance-perp');
  assert.equal(o.exCoin.market, 'bybit-perp', 'gibt es bei Binance nicht: bleibt');
  assert.deepEqual(o.x, [{ b: 'BTC', m: 'binance-perp' }, { b: 'BTC', m: 'okx-perp' }]);
  assert.equal(o.cells[1].market, 'binance-perp');
  assert.equal(o.cells[2].market, 'coinbase-spot', 'andere Börsen bleiben');
  assert.equal(o.market, 'bybit-perp', 'ohne Coin daneben: nichts zu entscheiden');
  assert.equal(o.feed, 'bybit-perp', 'Einstellungen von Indikatoren bleiben');
  assert.equal(M.moveMarkets(o, there), 0);
  // Chart-Stand: Markt und Tabs, genau einmal
  const st = { base: 'ETH', market: 'bybit-perp', tabs: [{ b: 'ETH', m: 'bybit-perp' }, { b: 'XYZ', m: 'bybit-perp' }, { b: 'BTC', m: 'bitstamp-spot' }] };
  assert.equal(M.moveState(st, there), 2);
  assert.equal(st.market, 'binance-perp');
  assert.deepEqual(st.tabs.map(t => t.m), ['binance-perp', 'bybit-perp', 'bitstamp-spot']);
  assert.equal(st.mainMkV, 1);
  // danach wählt der Nutzer selbst Bybit: bleibt
  st.market = 'bybit-perp';
  assert.equal(M.moveState(st, there), 0);
  assert.equal(st.market, 'bybit-perp');
  // nichts auf Bybit: nur der Merker ist neu (dafür wird nichts eigens gespeichert)
  const st2 = { base: 'BTC', market: 'binance-perp', tabs: [{ b: 'XYZ', m: 'bybit-perp' }] };
  assert.equal(M.moveState(st2, there), 1);
  assert.equal(st2.mainMkV, 1);
  assert.equal(st2.tabs[0].m, 'bybit-perp');
});

test('Umstellung im Speicher des Browsers: alle Chart-Stände und die gemeinsamen Speicher', () => {
  mem.set('tqi-charts:v1', JSON.stringify({ base: 'BTC', market: 'bybit-perp', tabs: [{ b: 'BTC', m: 'bybit-perp' }] }));
  mem.set('tqi-charts:v1:s21', JSON.stringify({ base: 'ETH', market: 'bybit-perp' }));
  mem.set('tqi-charts:v1:s22', JSON.stringify({ base: 'XYZ', market: 'bybit-perp' }));
  mem.set('tqi-charts:v1:s23', JSON.stringify({ base: 'ETH', market: 'bybit-perp', mainMkV: 1 }));
  mem.set('tqi-charts:multi', JSON.stringify({ mtfCoin: { base: 'ETH', market: 'bybit-perp' }, symMtf: true }));
  mem.set('tqi-charts:layouts', JSON.stringify([{ id: 'l1', name: 'A', lay: '2h', cells: { 1: { base: 'BTC', market: 'bybit-perp' }, 2: { base: 'XYZ', market: 'bybit-perp' } } }]));
  mem.set('tqi-charts:draw:BTC', JSON.stringify([{ id: 'z', base: 'BTC', market: 'bybit-perp' }]));
  const n = M.storesToMainNow();
  assert.equal(n, 4, 'zwei Stände umgestellt (einer hat nur den Merker bekommen, einer war schon erledigt) und zwei gemeinsame Speicher');
  assert.equal(read('tqi-charts:v1').market, 'binance-perp');
  assert.equal(read('tqi-charts:v1').tabs[0].m, 'binance-perp');
  assert.equal(read('tqi-charts:v1:s21').market, 'binance-perp');
  assert.equal(read('tqi-charts:v1:s22').market, 'bybit-perp');
  assert.equal(read('tqi-charts:v1:s22').mainMkV, 1);
  assert.equal(read('tqi-charts:v1:s23').market, 'bybit-perp', 'schon erledigt: vom Nutzer gewählt, bleibt');
  assert.equal(read('tqi-charts:multi').mtfCoin.market, 'binance-perp');
  assert.equal(read('tqi-charts:layouts')[0].cells[1].market, 'binance-perp');
  assert.equal(read('tqi-charts:layouts')[0].cells[2].market, 'bybit-perp');
  assert.equal(read('tqi-charts:draw:BTC')[0].market, 'bybit-perp', 'Zeichnungen werden nicht angefasst');
  assert.equal(read('tqi-charts:main-mk'), 1);
  // zweiter Lauf: nichts mehr zu tun – auch ein Layout, das der Nutzer danach mit Bybit speichert, bleibt
  mem.set('tqi-charts:multi', JSON.stringify({ mtfCoin: { base: 'ETH', market: 'bybit-perp' } }));
  assert.equal(M.storesToMainNow(), 0);
  assert.equal(read('tqi-charts:multi').mtfCoin.market, 'bybit-perp');
});

test('Art der Binance-Symbole für die Schalter des Scanners', () => {
  const k = SC.binanceKind;
  assert.equal(k({ contractType: 'PERPETUAL', underlyingType: 'COIN', baseAsset: 'BTC' }), '');
  assert.equal(k({ contractType: 'PERPETUAL', underlyingType: 'COIN', underlyingSubType: ['Meme'], baseAsset: 'XAUT' }), '', 'kein TradFi-Perp: Krypto');
  assert.equal(k({ contractType: 'TRADIFI_PERPETUAL', underlyingType: 'COMMODITY', baseAsset: 'XAU' }), 'commodity');
  assert.equal(k({ contractType: 'TRADIFI_PERPETUAL', underlyingType: 'EQUITY', baseAsset: 'TSLA' }), 'stock');
  assert.equal(k({ contractType: 'TRADIFI_PERPETUAL', underlyingType: 'TRADFI', underlyingSubType: ['ETF'], baseAsset: 'QQQ' }), 'ETF');
  assert.equal(k({ contractType: 'TRADIFI_PERPETUAL', underlyingType: 'FOREX', baseAsset: 'EUR' }), 'forex');
  // Binance nennt nichts Brauchbares: der Name entscheidet, sonst Aktie
  assert.equal(k({ contractType: 'TRADIFI_PERPETUAL', underlyingType: 'X', baseAsset: 'XAG' }), 'commodity');
  assert.equal(k({ contractType: 'TRADIFI_PERPETUAL', baseAsset: 'EUR' }), 'forex');
  assert.equal(k({ contractType: 'TRADIFI_PERPETUAL', baseAsset: 'NVDA' }), 'stock');
  assert.equal(SC.Scanner.group('stock'), 's');
  assert.equal(SC.Scanner.group('ETF'), 's');
  assert.equal(SC.Scanner.group('commodity'), 'o');
  assert.equal(SC.Scanner.group('forex'), 'o');
  assert.equal(SC.Scanner.group(''), 'c');
  assert.equal(SC.SCAN_MARKET, 'binance-perp');
});

test('Scanner: Änderung zur letzten Stunde aus den 1-Minuten-Kerzen', () => {
  const sc = Object.create(SC.Scanner.prototype);
  sc.hour = new Map();
  const now = Date.UTC(2026, 11, 31, 12, 0, 30), MIN = 60000;
  // Kerzen von vor 61 Minuten bis jetzt; Eröffnung = 100 + Minuten-Nummer
  const bars = Array.from({ length: 62 }, (_, i) => [now - 30000 - (61 - i) * MIN, 100 + i]);
  sc.hour.set('AUSDT', { t: now, bars });
  // „vor einer Stunde“ = 11:00:30 → liegt in der Kerze von 11:00 (Nummer 1, Eröffnung 101)
  assert.ok(Math.abs(sc._chg1h('AUSDT', 111.1, now) - 10) < 1e-9);
  // vier Minuten später (Kerzen nicht neu geladen): Kerze von 11:04 (Nummer 5, Eröffnung 105)
  assert.ok(Math.abs(sc._chg1h('AUSDT', 105, now + 4 * MIN) - 0) < 1e-9);
  // Kerzen zu alt oder nicht da: kein Wert
  assert.ok(Number.isNaN(sc._chg1h('AUSDT', 105, now + 13 * MIN)));
  assert.ok(Number.isNaN(sc._chg1h('BUSDT', 105, now)));
  // Coin erst seit 20 Minuten gelistet: keine Kerze von vor einer Stunde → kein Wert
  sc.hour.set('NEUUSDT', { t: now, bars: bars.slice(-20) });
  assert.ok(Number.isNaN(sc._chg1h('NEUUSDT', 105, now)));
});
