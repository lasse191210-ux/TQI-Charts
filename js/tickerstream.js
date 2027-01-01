// Kurs-Strom für die Alarm-Prüfung (Alarm-Wächter am PC und im Browser des VPS).
// Ab 1.9.20 über mehrere Börsen – jeder Coin bekommt seinen Kurs von dem Markt, auf dem er auch im Chart läuft:
//  - Binance Perp (Standard): ein gemeinsamer Strom der Trades (aggTrade) aller Coins – derselbe Strom wie im Chart,
//    jeder Trade zählt (kein Docht geht verloren).
//  - Bybit Perp (bis 1.9.19 für alles): Ticker der USDT-Perpetuals – für Coins, die es bei Binance nicht gibt. Die Coins
//    werden in Gruppen angemeldet. Lehnt Bybit eine Gruppe ab (ein Coin ist dort unbekannt, umbenannt oder ausgelistet),
//    werden ihre Coins einzeln angemeldet – so reißt ein unbekannter Coin die anderen nicht mit.
//  - jede andere Börse (der Stern des Coins hängt dort): der Trade-Strom dieser Börse, eine Verbindung je Coin.
// missing() nennt die Coins, für die seit dem Verbinden nichts kam (für die gibt es dort keinen Kurs).
// revive() verbindet eine hängende Verbindung neu (lange keine Nachricht, ohne dass der Browser ein Ende gemeldet hat).
import { LiveSocket, MARKETS, MAIN_MARKET, FALLBACK_MARKET, onBinancePerp } from './exchanges.js';

export const TICKER_MARKET = MAIN_MARKET;
/** Ohne Trade gilt ein Coin erst nach dieser Zeit als „ohne Kurs“ (ruhige Coins handeln nicht jede Sekunde). */
const QUIET_MS = 5 * 60000;
/** Coins je Binance-Verbindung (die Adresse nennt alle Ströme; so bleibt sie kurz genug). */
const BN_CHUNK = 150;
/** Lebenszeichen im Binance-Strom: der Mark Price von BTC kommt alle 3 Sekunden – auch wenn die Coins gerade nicht handeln. */
const BN_BEAT = 'btcusdt@markPrice';
/** Verbindung gilt als hängend, wenn so lange gar nichts kam (Ströme mit Lebenszeichen bzw. ohne). */
const HUNG_MS = 60000, HUNG_QUIET_MS = 5 * 60000;

/**
 * Börse, über die der Kurs eines Coins für die Alarm-Prüfung kommt. want = gewünschter Markt (Börse des Sterns), leer =
 * Standard. Binance Perp nur für Coins, die es dort sicher gibt (Symbol-Liste geladen) – sonst wie bisher Bybit Perp: ein
 * unbekanntes Symbol soll den gemeinsamen Binance-Strom nicht stören, und solange die Liste fehlt (Binance nicht
 * erreichbar), bleibt alles wie vor 1.9.20.
 */
export function alarmMarket(base, want = null) {
  const w = want && MARKETS[want] && !MARKETS[want].local ? want : MAIN_MARKET;
  if (w !== MAIN_MARKET) return w;
  if (onBinancePerp(MARKETS[MAIN_MARKET].inst(base)) === true) return MAIN_MARKET;
  return MARKETS[FALLBACK_MARKET] ? FALLBACK_MARKET : MAIN_MARKET;
}

function binancePart(name, bases, emit, onStatus) {
  const mk = MARKETS['binance-perp'];
  const byInst = new Map(bases.map(b => [mk.inst(b), b]));
  const st = { openT: 0, seen: new Set(), t0: Date.now() };
  const url = 'wss://fstream.binance.com/market/stream?streams=' + [...byInst.keys()].map(s => s.toLowerCase() + '@aggTrade').join('/') + '/' + BN_BEAT;
  const sock = new LiveSocket({
    url, name, onStatus,
    onOpen: () => { st.openT = Date.now(); st.seen.clear(); },
    onMessage: (m) => {
      const d = m && typeof m === 'object' ? (m.data || m) : null;
      if (!d) return;
      if (d.e !== 'aggTrade') { if (d.e === 'markPriceUpdate') emit(null, 0); return; }   // Lebenszeichen
      const b = byInst.get(d.s);
      if (!b) return;
      st.seen.add(b);
      emit(b, +d.p);
    },
  });
  return {
    start: () => sock.start(), stop: () => sock.stop(),
    missing: (after) => (st.openT && sock.ws && sock.ws.readyState === 1 && Date.now() - st.openT >= Math.max(after, QUIET_MS) ? bases.filter(b => !st.seen.has(b)) : []),
    seen: (b) => st.seen.has(b),
    revive: (now) => { if (now - Math.max(sock.lastMsg || 0, st.t0) > HUNG_MS) { st.t0 = now; sock._reconnectNow(); return true; } return false; },
  };
}

function bybitPart(name, bases, emit, onStatus) {
  const mk = MARKETS['bybit-perp'];
  const byInst = new Map(bases.map(b => [mk.inst(b), b]));
  const st = { openT: 0, seen: new Set(), groups: new Map(), single: false, t0: Date.now() };
  const sock = new LiveSocket({
    url: 'wss://stream.bybit.com/v5/public/linear', name, onStatus,
    ping: { ms: 20000, data: { op: 'ping' } },
    onOpen: (s) => {
      st.openT = Date.now(); st.seen.clear(); st.groups.clear(); st.single = false;
      const all = [...byInst.keys()];
      for (let i = 0; i < all.length; i += 10) {
        const part = all.slice(i, i + 10), id = 'g.' + i;
        st.groups.set(id, part);
        s.send({ op: 'subscribe', req_id: id, args: part.map(x => 'tickers.' + x) });
      }
    },
    onMessage: (m, s) => {
      if (!m || typeof m !== 'object') return;
      if (m.op === 'subscribe') {
        if (m.success !== false) return;
        const id = String(m.req_id || '');
        if (id.startsWith('s.')) return;                    // einzelner Coin abgelehnt: den gibt es bei Bybit nicht
        let part = st.groups.get(id);
        if (part) st.groups.delete(id);
        else if (!st.single) { part = [...byInst.keys()]; st.single = true; st.groups.clear(); }   // Antwort ohne Kennung: einmal alle einzeln
        if (part && part.length > 1) for (const x of part) if (!st.seen.has(byInst.get(x))) s.send({ op: 'subscribe', req_id: 's.' + x, args: ['tickers.' + x] });
        return;
      }
      if (typeof m.topic !== 'string' || !m.topic.startsWith('tickers.') || !m.data) return;
      const b = byInst.get(m.data.symbol || m.topic.slice(8));
      if (!b) return;
      st.seen.add(b);
      emit(b, +m.data.lastPrice);   // Ticker ohne neuen Kurs (nur Geld/Brief): zählt als Lebenszeichen
    },
  });
  return {
    start: () => sock.start(), stop: () => sock.stop(),
    /** Coins ohne jede Nachricht, wenn die Verbindung schon mindestens so lange steht (sonst leer). */
    missing: (after) => (st.openT && sock.ws && sock.ws.readyState === 1 && Date.now() - st.openT >= after ? bases.filter(b => !st.seen.has(b)) : []),
    seen: (b) => st.seen.has(b),
    revive: (now) => { if (now - Math.max(sock.lastMsg || 0, st.t0) > HUNG_MS) { st.t0 = now; sock._reconnectNow(); return true; } return false; },
  };
}

/** Andere Börse: der Trade-Strom des Marktes, eine Verbindung je Coin. */
function tradePart(marketId, base, emit, onStatus) {
  const mk = MARKETS[marketId];
  const st = { openT: 0, seen: false, live: false, t0: Date.now() };
  let sock = null;
  return {
    start: () => {
      if (sock || !mk?.ad?.tradeSocket) { if (!sock) onStatus('off'); return; }
      st.t0 = Date.now();
      sock = mk.ad.tradeSocket(mk.inst(base), (tr) => { st.seen = true; emit(base, tr ? +tr.p : 0); },
        (s) => { if (s === 'live' && !st.live) { st.openT = Date.now(); st.seen = false; } st.live = s === 'live'; onStatus(s); });
    },
    stop: () => { sock?.stop(); sock = null; st.live = false; },
    missing: (after) => (st.live && st.openT && !st.seen && Date.now() - st.openT >= Math.max(after, QUIET_MS) ? [base] : []),
    seen: (b) => b === base && st.seen,
    // ohne Lebenszeichen im Strom: ein ruhiger Coin darf länger still sein
    revive: (now) => { if (sock && now - Math.max(sock.lastMsg || 0, st.t0) > HUNG_QUIET_MS) { st.t0 = now; sock._reconnectNow(); return true; } return false; },
  };
}

/**
 * bases: Coins · marketOf(Coin): Markt-Kennung je Coin (fertig entschieden, siehe alarmMarket; ohne Angabe der Standard) ·
 * onPrice(Coin, letzter Kurs, Markt) · onAny(): bei jeder Kurs-Nachricht (optional) · onStatus('live' | 'connecting' |
 * 'reconnecting' | 'off'): 'live' erst, wenn alle Verbindungen stehen.
 * Ergebnis: start / stop, missing(nachMs), seen(Coin), market(Coin), revive() (hängende Verbindungen neu aufbauen) und
 * beat: true, wenn mindestens eine Verbindung laufend etwas schickt (Binance: Lebenszeichen, Bybit: Ticker) – nur dann
 * sagt „lange nichts gekommen“ etwas über die Verbindung aus.
 */
export function tickerStream({ name = 'ticker', bases, marketOf, onPrice, onAny, onStatus }) {
  const mkOf = new Map(), groups = new Map();
  for (const b of bases) {
    const want = marketOf ? marketOf(b) : null;
    const m = want && MARKETS[want] && !MARKETS[want].local ? want : alarmMarket(b);
    mkOf.set(b, m);
    if (!groups.has(m)) groups.set(m, []);
    groups.get(m).push(b);
  }
  const stat = [];
  const tell = () => {
    if (!onStatus) return;
    onStatus(!stat.length || stat.every(x => x === 'off') ? 'off' : stat.every(x => x === 'live') ? 'live' : stat.some(x => x === 'reconnecting') ? 'reconnecting' : 'connecting');
  };
  const parts = [];
  const add = (make) => { const i = stat.length; stat.push('off'); parts.push(make((s) => { stat[i] = s; tell(); })); };
  for (const [m, list] of groups) {
    const emit = (b, p) => { if (p > 0) onPrice(b, p, m); onAny?.(); };
    if (m === 'binance-perp') for (let i = 0; i < list.length; i += BN_CHUNK) { const part = list.slice(i, i + BN_CHUNK); add((os) => binancePart(name, part, emit, os)); }
    else if (m === 'bybit-perp') add((os) => bybitPart(name, list, emit, os));
    else for (const b of list) add((os) => tradePart(m, b, emit, os));
  }
  const api = {
    start() { for (const p of parts) p.start(); return api; },
    stop() { for (const p of parts) p.stop(); },
    /** Coins ohne jede Nachricht, wenn die Verbindung schon mindestens so lange steht (sonst leer). */
    missing(after = 20000) { return parts.flatMap(p => p.missing(after)); },
    seen(b) { return parts.some(p => p.seen(b)); },
    market(b) { return mkOf.get(b) || null; },
    beat: groups.has('binance-perp') || groups.has('bybit-perp'),
    /** Verbindungen, über die zu lange gar nichts kam, neu aufbauen. Ergebnis: Anzahl. */
    revive(now = Date.now()) { let n = 0; for (const p of parts) if (p.revive(now)) n++; return n; },
  };
  return api;
}
