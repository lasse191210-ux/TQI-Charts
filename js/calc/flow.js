// Wer treibt die Bewegung? (ab 1.9.21, nach dem „WEB3Vince Framework“): CVD mehrerer Börsen im Vergleich, die Lesart aus
// Preis · Delta · Open Interest und das nach Open Interest gewichtete Funding. Reine Rechnung, ohne Browser.
import { periodStart } from '../util.js';

/** Delta einer Kerze: genau aus dem Taker-Kaufvolumen (bv) – oder, wo die Börse es nicht liefert, geschätzt aus der Kerze. */
export function barDelta(b, exact = true) {
  if (exact && Number.isFinite(b.bv)) return 2 * b.bv - b.v;
  const r = b.h - b.l;
  return r > 0 ? b.v * (b.c - b.o) / r : 0;
}

/**
 * CVD einer Quelle (Kerzen einer Börse) auf die Kerzen des Charts gelegt. Jede Chart-Kerze bekommt den Stand nach allen
 * Quell-Kerzen, die in ihr beginnen. Geteilt durch das mittlere Volumen je Quell-Kerze – so sind Börsen mit sehr
 * verschiedenem Umsatz in einem Feld vergleichbar („Vielfache des mittleren Kerzen-Volumens dieser Börse“).
 * values = mit Zurücksetzen (Tag / Woche) für die Linie, run = ohne Zurücksetzen (für die Richtung der letzten Kerzen).
 */
export function cvdOnChart(chart, src, { exact = true, reset = 'day', offset = 0 } = {}) {
  const n = chart.length, values = new Float64Array(n).fill(NaN), run = new Float64Array(n).fill(NaN);
  if (!n || !src || !src.length) return { values, run, mean: 0, n: 0 };
  let j = 0;
  while (j < src.length && src[j].t < chart[0].t) j++;
  const j0 = j;
  let cum = 0, all = 0, vol = 0, cnt = 0, lastP = null;
  for (let i = 0; i < n; i++) {
    const end = i + 1 < n ? chart[i + 1].t : Infinity;
    if (reset !== 'none') { const ps = periodStart(chart[i].t, reset, offset); if (ps !== lastP) { cum = 0; lastP = ps; } }
    while (j < src.length && src[j].t < end) { const d = barDelta(src[j], exact); cum += d; all += d; vol += src[j].v; cnt++; j++; }
    if (j > j0) { values[i] = cum; run[i] = all; }
  }
  const mean = cnt ? vol / cnt : 0;
  if (mean > 0) for (let i = 0; i < n; i++) { values[i] /= mean; run[i] /= mean; }
  return { values, run, mean, n: cnt };
}

/** Richtung über die letzten „look“ Kerzen: 1 kauft, −1 verkauft, 0 unentschieden (Änderung kleiner als „dead“ mittlere Kerzen-Volumen). */
export function cvdTrend(run, look = 20, dead = 0.5) {
  let b = run.length - 1;
  while (b >= 0 && !Number.isFinite(run[b])) b--;
  const a = b - look;
  if (b < 0 || a < 0 || !Number.isFinite(run[a])) return { d: NaN, dir: null };
  const d = run[b] - run[a];
  return { d, dir: d > dead ? 1 : d < -dead ? -1 : 0 };
}

const W3 = (d) => (d === 1 ? 'kauft' : d === -1 ? 'verkauft' : 'unentschieden');
/** Spot gegen Perp in Worten (WEB3 Vince: steigt der Preis nur durch Futures, während Spot verkauft, ist das Fundament schwächer). */
export function spotPerpText(perp, spot) {
  if (perp == null || spot == null) return null;
  if (perp === 1 && spot === 1) return 'Spot und Perp kaufen';
  if (perp === -1 && spot === -1) return 'Spot und Perp verkaufen';
  if (perp === 1 && spot === -1) return 'nur Futures kaufen, Spot verkauft – schwächeres Fundament';
  if (perp === -1 && spot === 1) return 'Spot kauft, Futures verkaufen';
  if (perp === 0 && spot === 0) return 'Spot und Perp unentschieden';
  return `Perp ${W3(perp)}, Spot ${W3(spot)}`;
}
/** Coinbase gegen Binance in Worten (kaufen beide, ist das nachhaltiger). */
export function cbBinanceText(cb, bn) {
  if (cb == null || bn == null) return null;
  if (cb === 1 && bn === 1) return 'Coinbase und Binance kaufen – nachhaltiger';
  if (cb === -1 && bn === -1) return 'Coinbase und Binance verkaufen';
  if (cb === 0 && bn === 0) return 'Coinbase und Binance unentschieden';
  return `Coinbase ${W3(cb)}, Binance ${W3(bn)}`;
}

/** Totzonen je Fenster in Stunden: Preis und Open Interest in %, Delta als Anteil am Volumen. */
export const driverDead = (hours) => ({ p: hours <= 1 ? 0.1 : hours <= 4 ? 0.2 : 0.4, oi: hours <= 1 ? 0.2 : hours <= 4 ? 0.4 : 0.8, d: 0.02 });
/**
 * Lesart aus Preis, Delta und Open Interest (Tabelle im Framework): dp, doi = Änderung in %, delta = Kauf − Verkauf,
 * vol = Volumen des Fensters. tone: 2 / −2 stark, 1 / −1 schwach, 0 nichts Klares.
 */
export function driverVerdict({ dp, delta, vol, doi }, dead = driverDead(1)) {
  const P = !Number.isFinite(dp) ? null : dp > dead.p ? 1 : dp < -dead.p ? -1 : 0;
  const D = !(vol > 0) || !Number.isFinite(delta) ? null : delta / vol > dead.d ? 1 : delta / vol < -dead.d ? -1 : 0;
  const O = !Number.isFinite(doi) ? null : doi > dead.oi ? 1 : doi < -dead.oi ? -1 : 0;
  const r = (text, tone) => ({ P, D, O, text, tone });
  if (P == null || D == null || O == null) return r('Daten fehlen', 0);
  if (P === 1 && D === 1 && O === 1) return r('Neue Longs – starke Bewegung', 2);
  if (P === 1 && D === 1 && O === -1) return r('Shorts werden geschlossen – kein starkes Kaufsignal', 1);
  if (P === -1 && D === -1 && O === 1) return r('Neue Shorts – starker Verkaufsdruck', -2);
  if (P === -1 && D === -1 && O === -1) return r('Longs werden geschlossen – kein starkes Verkaufssignal', -1);
  if (P === 0) return r('Preis seitwärts', 0);
  return r('gemischt – kein klares Bild', 0);
}
/**
 * Eine Zeile „Wer treibt die Bewegung?“ über die letzten „hours“ Stunden: bars = feine Kerzen (aufsteigend, mit bv),
 * oi = Punkte { t, v } des Open Interest, now = Zeitpunkt.
 */
export function driverRow(bars, oi, hours, now) {
  const from = now - hours * 3600e3;
  let i0 = bars.length;
  while (i0 > 0 && bars[i0 - 1].t >= from) i0--;
  const n = bars.length;
  // das Fenster muss wirklich abgedeckt sein (die erste Kerze darf höchstens eine Kerze nach „from“ beginnen)
  const step = n > 1 ? bars[n - 1].t - bars[n - 2].t : 0;
  if (!n || i0 >= n || i0 === 0 && bars[0].t > from + step) return { hours, ...driverVerdict({}) };
  let delta = 0, vol = 0, exact = true;
  for (let i = i0; i < n; i++) { if (!Number.isFinite(bars[i].bv)) exact = false; delta += barDelta(bars[i], true); vol += bars[i].v; }
  const dp = (bars[n - 1].c / bars[i0].o - 1) * 100;
  let doi = NaN;
  if (oi && oi.length) {
    let a = -1;
    for (let k = 0; k < oi.length; k++) { if (oi[k].t <= from) a = k; else break; }
    if (a < 0 && oi[0].t <= from + 15 * 60000) a = 0;
    const b = oi.length - 1;
    if (a >= 0 && b > a && oi[a].v > 0 && now - oi[b].t < Math.max(20 * 60000, hours * 3600e3 / 4)) doi = (oi[b].v / oi[a].v - 1) * 100;
  }
  return { hours, dp, delta, vol, doi, exact, ...driverVerdict({ dp, delta: exact ? delta : NaN, vol, doi }, driverDead(hours)) };
}

/** Abstand der Funding-Zeitpunkte in Stunden (aus den letzten Punkten), Standard 8. */
export function fundingHours(points) {
  const n = points ? points.length : 0;
  if (n < 2) return 8;
  const ds = [];
  for (let i = Math.max(1, n - 6); i < n; i++) ds.push(points[i].t - points[i - 1].t);
  ds.sort((a, b) => a - b);
  const h = Math.round(ds[Math.floor(ds.length / 2)] / 3600e3);
  return h >= 1 && h <= 24 ? h : 8;
}
/**
 * Funding mehrerer Börsen, nach Open Interest gewichtet, auf 8 Stunden umgerechnet und in %.
 * ends = Ende jeder Chart-Kerze (ms); list = [{ points: [{ t, v }], oiUsd, hours, live }] – live (Schätzwert des laufenden
 * Intervalls) gilt für die letzte Kerze. Ohne Open Interest (keine Börse meldet eins) zählen alle gleich.
 */
export function weightedFunding(ends, list) {
  const n = ends.length, out = new Float64Array(n).fill(NaN);
  const use = list.filter(x => x && x.points && x.points.length);
  if (!use.length) return out;
  const anyOi = use.some(x => x.oiUsd > 0);
  const w = use.map(x => (anyOi ? (x.oiUsd > 0 ? x.oiUsd : 0) : 1));
  const idx = use.map(() => -1);
  for (let i = 0; i < n; i++) {
    let sum = 0, ws = 0;
    for (let k = 0; k < use.length; k++) {
      const p = use[k].points;
      while (idx[k] + 1 < p.length && p[idx[k] + 1].t < ends[i]) idx[k]++;
      let v = idx[k] >= 0 && ends[i] - p[idx[k]].t < 3 * (use[k].hours || 8) * 3600e3 + 3600e3 ? p[idx[k]].v : NaN;
      if (i === n - 1 && Number.isFinite(use[k].live)) v = use[k].live;
      if (!Number.isFinite(v) || !(w[k] > 0)) continue;
      sum += v * (8 / (use[k].hours || 8)) * 100 * w[k]; ws += w[k];
    }
    if (ws > 0) out[i] = sum / ws;
  }
  return out;
}
/** Anteile der Börsen am Open Interest (0 … 1), gleiche Reihenfolge wie list. */
export function oiShares(list) {
  const tot = list.reduce((s, x) => s + (x.oiUsd > 0 ? x.oiUsd : 0), 0);
  return list.map(x => (tot > 0 && x.oiUsd > 0 ? x.oiUsd / tot : tot > 0 ? 0 : 1 / list.length));
}
