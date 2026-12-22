// Kurs-Stream für die Alarm-Prüfung (Alarm-Wächter am PC und im Browser des VPS): Ticker der USDT-Perpetuals von Bybit.
// Die Coins werden in Gruppen angemeldet. Lehnt Bybit eine Gruppe ab (ein Coin ist dort unbekannt, umbenannt oder
// ausgelistet), werden ihre Coins einzeln angemeldet – so reißt ein unbekannter Coin die anderen nicht mit.
// missing() nennt die Coins, für die seit dem Verbinden nichts kam (für die gibt es bei Bybit keinen Kurs).
import { LiveSocket, MARKETS } from './exchanges.js';

export const TICKER_MARKET = 'bybit-perp';

/**
 * bases: Coins · onPrice(Coin, letzter Kurs) · onAny(): bei jeder Ticker-Nachricht (optional) · onStatus wie bei LiveSocket.
 * Ergebnis: LiveSocket (start / stop) mit missing(nachMs) und seen(Coin).
 */
export function tickerStream({ name = 'ticker', bases, onPrice, onAny, onStatus }) {
  const mk = MARKETS[TICKER_MARKET];
  const byInst = new Map(bases.map(b => [mk.inst(b), b]));
  const st = { openT: 0, seen: new Set(), groups: new Map(), single: false };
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
      const p = +m.data.lastPrice;
      if (p > 0) onPrice(b, p);
      onAny?.();
    },
  });
  /** Coins ohne jede Nachricht, wenn die Verbindung schon mindestens so lange steht (sonst leer). */
  sock.missing = (after = 20000) => (st.openT && sock.ws && sock.ws.readyState === 1 && Date.now() - st.openT >= after ? bases.filter(b => !st.seen.has(b)) : []);
  sock.seen = (b) => st.seen.has(b);
  return sock;
}
