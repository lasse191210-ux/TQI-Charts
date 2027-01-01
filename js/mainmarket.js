// Einmalige Umstellung auf Binance Perp (ab 1.9.20): bis 1.9.19 öffneten die Sternliste, die Alarm-Leiste und der Scanner
// jeden Coin auf Bybit Perp – deshalb stehen gespeicherte Charts, Tabs, die „4 Charts“, Layouts und Workspaces oft dort.
// Was auf Bybit Perp steht, wechselt einmal auf Binance Perp, wenn es den Coin dort gibt. Danach bleibt, was der Nutzer
// selbst wählt (auch Bybit Perp).
//  - gespeicherte Chart-Stände (tqi-charts:v1, …:sN): Markt des Charts und der Tabs; Merker mainMkV im Stand selbst
//    (so wird auch ein Stand umgestellt, der später per Sync von einem Gerät mit alter Version kommt)
//  - gemeinsame Speicher (Layout-Seite, gespeicherte Layouts, Workspace): jedes Paar { base, market }; Merker je Browser
// Die Umstellung braucht die Symbol-Liste von Binance. Liegt sie schon im Browser, geschieht alles sofort beim Start der
// Seite – noch bevor ein Chart seinen Stand liest. Sonst wird sie geladen: der offene Chart wechselt dann selbst
// (App._mainMarketOnce), die Layout-Seiten laden einmal neu.
import { MARKETS, MAIN_MARKET, FALLBACK_MARKET, loadBinancePerps, onBinancePerp } from './exchanges.js';

const FLAG = 'tqi-charts:main-mk';
const SHARED = ['tqi-charts:multi', 'tqi-charts:layouts', 'tqi-charts:ws'];
const STATE_RE = /^tqi-charts:v1(:s\d+)?$/;
const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

/** Gibt es den Coin sicher als Perpetual bei Binance (Liste geladen und Coin dabei)? */
export const onMain = (b) => typeof b === 'string' && !!b && onBinancePerp(MARKETS[MAIN_MARKET].inst(b)) === true;
/** Ist die Symbol-Liste von Binance da? */
export const listReady = () => onBinancePerp(MARKETS[MAIN_MARKET].inst('BTC')) != null;

/**
 * In einem gespeicherten Objekt alle Paare { base, market } und { b, m } von Bybit Perp auf Binance Perp stellen, wenn es
 * den Coin dort gibt. Ergebnis: Anzahl der Änderungen.
 */
export function moveMarkets(o, there = onMain, depth = 0) {
  if (!o || typeof o !== 'object' || depth > 8) return 0;
  let n = 0;
  if (!Array.isArray(o)) {
    if (o.market === FALLBACK_MARKET && there(o.base)) { o.market = MAIN_MARKET; n++; }
    if (o.m === FALLBACK_MARKET && there(o.b)) { o.m = MAIN_MARKET; n++; }
  }
  for (const v of Array.isArray(o) ? o : Object.values(o)) if (v && typeof v === 'object') n += moveMarkets(v, there, depth + 1);
  return n;
}
/**
 * Einen Chart-Stand umstellen (Markt des Charts, Tabs) und als erledigt merken.
 * Ergebnis: 0 = war schon erledigt · 1 = nur der Merker ist neu (nichts stand auf Bybit Perp) · 2 = etwas umgestellt.
 */
export function moveState(st, there = onMain) {
  if (!st || typeof st !== 'object' || st.mainMkV >= 1) return 0;
  let n = 0;
  if (st.market === FALLBACK_MARKET && there(st.base)) { st.market = MAIN_MARKET; n++; }
  if (Array.isArray(st.tabs)) for (const t of st.tabs) if (t && t.m === FALLBACK_MARKET && there(t.b)) { t.m = MAIN_MARKET; n++; }
  st.mainMkV = 1;
  return n ? 2 : 1;
}

/**
 * Alles im Speicher dieses Browsers umstellen – nur wenn die Symbol-Liste schon da ist. Vor dem ersten Lesen der Stände
 * aufrufen (Start einer Seite im eigenen Fenster). Ergebnis: Anzahl der Speicher, in denen etwas umgestellt wurde
 * (der Merker allein zählt nicht), -1 = Liste fehlt noch.
 */
export function storesToMainNow() {
  if (!MARKETS[MAIN_MARKET] || !MARKETS[FALLBACK_MARKET]) return 0;
  if (!listReady()) return -1;
  let n = 0;
  const keys = [];
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && STATE_RE.test(k)) keys.push(k); } } catch { return 0; }
  for (const k of keys) { const st = read(k), r = st ? moveState(st) : 0; if (r && write(k, st) && r === 2) n++; }
  if (!(read(FLAG) >= 1)) {
    for (const k of SHARED) { const v = read(k); if (v && typeof v === 'object' && moveMarkets(v) && write(k, v)) n++; }
    write(FLAG, 1);
  }
  return n;
}
/** … oder die Liste erst laden und dann umstellen. Ergebnis: Anzahl geänderter Speicher (0 auch, wenn die Liste nicht kam). */
export async function storesToMain() {
  if (!(await loadBinancePerps())) return 0;
  return Math.max(0, storesToMainNow());
}
