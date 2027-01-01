// Sternliste: Symbole mit Stern, wie die Sterne in TradingView. Sie stehen oben in der Watchlist (Abschnitt „Sternliste“)
// und in der Symbolsuche ganz oben. Gilt für alle Fenster und Zellen und wird mit „Sync PC ↔ Handy“ übertragen.
// Beim ersten Start einmal vorbelegt mit den Coins mit wenig BTC-Korrelation (LOW_CORR) – danach entscheidet nur der Nutzer.
// Ab 1.9.20: ein Stern lässt sich in der Symbolsuche an jeder Zeile setzen, also an jeder Börse. Die Börse wird je Coin
// gemerkt (eigener Speicher, damit ältere Versionen die Liste weiter lesen). Ohne gemerkte Börse gilt der Standard:
// Binance Perp – und nur für Coins, die es dort nicht gibt, Bybit Perp.
import { storage } from './util.js';
import { LOW_CORR } from './config.js';
import { MARKETS, ATAS_INFO, defaultMarket } from './exchanges.js';

export const STARS_KEY = 'tqi-charts:stars';
export const STAR_MK_KEY = 'tqi-charts:star-mk';

const mkMap = () => { const v = storage.get(STAR_MK_KEY, null); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; };
const okMarket = (m) => typeof m === 'string' && !!MARKETS[m] && !MARKETS[m].local;

export const stars = {
  /** Alle Symbole mit Stern, in der Reihenfolge, in der sie markiert wurden. */
  list() {
    const v = storage.get(STARS_KEY, null);
    if (Array.isArray(v)) return v.filter(b => typeof b === 'string' && b);
    const init = [...LOW_CORR];
    storage.set(STARS_KEY, init);
    return init;
  },
  has(b) { return this.list().includes(b); },
  /** Börse, an der der Stern gesetzt wurde (Markt-Kennung) – null: keine gemerkt, dann gilt der Standard. */
  market(b) { const m = mkMap()[b]; return okMarket(m) ? m : null; },
  /** Stern setzen oder an eine andere Börse hängen. market leer = Standard (Binance Perp). */
  set(b, market = null) {
    const l = this.list();
    if (!l.includes(b)) storage.set(STARS_KEY, [...l, b]);
    const map = mkMap();
    if (okMarket(market)) { if (map[b] === market) return; map[b] = market; }
    else { if (!(b in map)) return; delete map[b]; }
    storage.set(STAR_MK_KEY, map);
  },
  remove(b) {
    const l = this.list();
    if (l.includes(b)) storage.set(STARS_KEY, l.filter(x => x !== b));
    const map = mkMap();
    if (b in map) { delete map[b]; storage.set(STAR_MK_KEY, map); }
  },
  /** Stern an/aus; gibt zurück, ob das Symbol danach einen Stern hat. market: Börse für einen neuen Stern (leer = Standard). */
  toggle(b, market = null) {
    if (this.has(b)) { this.remove(b); return false; }
    this.set(b, market);
    return true;
  },
};

/**
 * Markt, auf dem ein Coin in Watchlist, Sternliste, Scanner und Alarm-Prüfung läuft: das ATAS-Symbol über ATAS, ein Coin
 * mit Stern an der Börse seines Sterns, alles andere auf Binance Perp (gibt es den Coin dort nicht: Bybit Perp).
 */
export function coinMarket(b) {
  const loc = ATAS_INFO && Object.values(MARKETS).find(m => m.local);
  if (loc && b === ATAS_INFO.symbol) return loc.id;
  return (stars.has(b) && stars.market(b)) || defaultMarket(b);
}
