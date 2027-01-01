// Favoriten der Zeichenwerkzeuge (ab 1.9.21, wie die Sterne in TradingView): Werkzeuge mit Stern stehen in einer eigenen
// kleinen Leiste im Chart – links oder rechts. Gilt für alle Fenster und Zellen und wird mit „Sync PC ↔ Handy“ übertragen.
import { storage } from './util.js';

export const TOOL_FAV_KEY = 'tqi-charts:tool-fav';
const SIDES = ['left', 'right', 'off'];
const read = () => {
  const x = storage.get(TOOL_FAV_KEY, null);
  const list = x && Array.isArray(x.list) ? [...new Set(x.list.filter(t => typeof t === 'string' && /^[a-z]{2,12}$/.test(t)))].slice(0, 30) : [];
  return { list, side: x && SIDES.includes(x.side) ? x.side : 'left' };
};
export const toolFav = {
  /** { list: Werkzeuge in der Reihenfolge, in der sie markiert wurden, side: 'left' | 'right' | 'off' } */
  get: read,
  has(t) { return read().list.includes(t); },
  /** Stern setzen oder wegnehmen. Gibt zurück, ob das Werkzeug jetzt einen Stern hat. */
  toggle(t) {
    const c = read(), i = c.list.indexOf(t);
    if (i >= 0) c.list.splice(i, 1); else c.list.push(t);
    storage.set(TOOL_FAV_KEY, c);
    return i < 0;
  },
  setSide(side) { const c = read(); c.side = SIDES.includes(side) ? side : 'left'; storage.set(TOOL_FAV_KEY, c); },
};
