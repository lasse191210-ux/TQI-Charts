// Sternliste: Symbole mit Stern, wie die Sterne in TradingView. Sie stehen oben in der Watchlist (Abschnitt „Sternliste“)
// und in der Symbolsuche ganz oben. Gilt für alle Fenster und Zellen und wird mit „Sync PC ↔ Handy“ übertragen.
// Beim ersten Start einmal vorbelegt mit den Coins mit wenig BTC-Korrelation (LOW_CORR) – danach entscheidet nur der Nutzer.
import { storage } from './util.js';
import { LOW_CORR } from './config.js';

export const STARS_KEY = 'tqi-charts:stars';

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
  /** Stern an/aus; gibt zurück, ob das Symbol danach einen Stern hat. */
  toggle(b) {
    const l = this.list();
    const next = l.includes(b) ? l.filter(x => x !== b) : [...l, b];
    storage.set(STARS_KEY, next);
    return next.includes(b);
  },
};
