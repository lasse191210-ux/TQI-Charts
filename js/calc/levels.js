// Institutionelle Level, SFP (Swing Failure Pattern), Volumen-Kerzen.
import { DAY, periodStart, periodPrev, lowerBound } from '../util.js';

/**
 * Level aus Tageskerzen (UTC-Tage). now = aktuelle Zeit.
 * Rückgabe: Liste {key, label, price, from}
 */
export function institutionalLevels(daily, now, opts = {}) {
  const out = [];
  if (!daily.length) return out;
  const o = Object.assign({ w52: true, pwHL: true, pmHL: true, pdHL: false, do: true, wo: true, mo: true, qo: false, yo: true, sma200: true, sma50: false }, opts);
  const today = periodStart(now, 'day');
  const idxToday = lowerBound(daily, today);
  const openAt = (t) => { const i = lowerBound(daily, t); return i < daily.length ? daily[i].o : NaN; };
  const hlRange = (a, b) => {
    let h = -Infinity, l = Infinity;
    for (let i = lowerBound(daily, a); i < daily.length && daily[i].t < b; i++) { if (daily[i].h > h) h = daily[i].h; if (daily[i].l < l) l = daily[i].l; }
    return Number.isFinite(h) ? { h, l } : null;
  };
  const week = periodStart(now, 'week'), month = periodStart(now, 'month'), quarter = periodStart(now, 'quarter'), year = periodStart(now, 'year');
  if (o.w52) {
    const r = hlRange(today - 364 * DAY, today + DAY);
    if (r) { out.push({ key: '52wH', label: '52w high', price: r.h, from: today }); out.push({ key: '52wL', label: '52w low', price: r.l, from: today }); }
  }
  if (o.pwHL) {
    const r = hlRange(periodPrev(week, 'week'), week);
    if (r) { out.push({ key: 'pwH', label: 'pw high', price: r.h, from: week }); out.push({ key: 'pwL', label: 'pw low', price: r.l, from: week }); }
  }
  if (o.pmHL) {
    const r = hlRange(periodPrev(month, 'month'), month);
    if (r) { out.push({ key: 'pmH', label: 'pm high', price: r.h, from: month }); out.push({ key: 'pmL', label: 'pm low', price: r.l, from: month }); }
  }
  if (o.pdHL) {
    const r = hlRange(today - DAY, today);
    if (r) { out.push({ key: 'pdH', label: 'pd high', price: r.h, from: today }); out.push({ key: 'pdL', label: 'pd low', price: r.l, from: today }); }
  }
  if (o.do && idxToday < daily.length && daily[idxToday].t === today) out.push({ key: 'do', label: 'do', price: daily[idxToday].o, from: today });
  if (o.wo) { const p = openAt(week); if (Number.isFinite(p)) out.push({ key: 'wo', label: 'wo', price: p, from: week }); }
  if (o.mo) { const p = openAt(month); if (Number.isFinite(p)) out.push({ key: 'mo', label: 'mo', price: p, from: month }); }
  if (o.qo) { const p = openAt(quarter); if (Number.isFinite(p)) out.push({ key: 'qo', label: 'qo', price: p, from: quarter }); }
  if (o.yo) { const p = openAt(year); if (Number.isFinite(p) && daily[0].t <= year) out.push({ key: 'yo', label: 'yo', price: p, from: year }); }
  const closes = daily.map(b => b.c);
  const smaLast = (n) => closes.length >= n ? closes.slice(-n).reduce((a, b) => a + b, 0) / n : NaN;
  if (o.sma200) { const v = smaLast(200); if (Number.isFinite(v)) out.push({ key: 'sma200', label: '200D SMA', price: v, from: today, sma: true }); }
  if (o.sma50) { const v = smaLast(50); if (Number.isFinite(v)) out.push({ key: 'sma50', label: '50D SMA', price: v, from: today, sma: true }); }
  return out;
}

/**
 * Swing Failure Pattern. Swing-Hoch/Tief mit `strength` Kerzen links und rechts.
 * Bearish: Hoch über offenem Swing-Hoch, Schluss mind. minDist darunter. Bullish umgekehrt.
 * Ein Swing gilt nach dem ersten Überschreiten als verbraucht.
 * margin (ab 1.9.19): „klar zurückschließen“ – der Schluss muss zusätzlich margin × ATR hinter dem Level liegen (0 = aus).
 */
export function sfp(bars, { strength = 5, minDist = 0, maxSwings = 5, margin = 0, includeLive = false } = {}) {
  const out = [];
  const highs = [], lows = [];
  const n = bars.length;
  const end = includeLive ? n : n - 1;
  const av = margin > 0 ? atrSma(bars) : null;
  for (let i = 0; i < end; i++) {
    const k = i - strength;
    if (k >= strength) {
      let ph = true, pl = true;
      for (let j = k - strength; j <= k + strength; j++) {
        if (j === k) continue;
        if (bars[j].h >= bars[k].h) ph = false;
        if (bars[j].l <= bars[k].l) pl = false;
        if (!ph && !pl) break;
      }
      if (ph) { highs.push({ k, p: bars[k].h }); if (highs.length > maxSwings) highs.shift(); }
      if (pl) { lows.push({ k, p: bars[k].l }); if (lows.length > maxSwings) lows.shift(); }
    }
    const b = bars[i];
    // Abstand, den der Schluss hinter dem Level haben muss (ohne ATR-Wert – ganz am Anfang der Daten – kein SFP)
    const md = av ? (Number.isFinite(av[i]) ? minDist + margin * av[i] : Infinity) : minDist;
    for (let s = highs.length - 1; s >= 0; s--) {
      const sw = highs[s];
      if (sw.k + strength >= i) continue;
      if (b.h > sw.p) {
        if (b.c < sw.p - md) out.push({ i, t: b.t, type: 'bear', price: sw.p, swingI: sw.k, swingT: bars[sw.k].t, ext: b.h });
        highs.splice(s, 1);
      }
    }
    for (let s = lows.length - 1; s >= 0; s--) {
      const sw = lows[s];
      if (sw.k + strength >= i) continue;
      if (b.l < sw.p) {
        if (b.c > sw.p + md) out.push({ i, t: b.t, type: 'bull', price: sw.p, swingI: sw.k, swingT: bars[sw.k].t, ext: b.l });
        lows.splice(s, 1);
      }
    }
  }
  return out;
}

/**
 * Market Structure Break (MSB). Swing-Hoch/Tief mit `strength` Kerzen links und rechts (wie beim SFP).
 * Bruch nach oben: Schluss über dem letzten bestätigten Swing-Hoch, Bruch nach unten: Schluss unter dem letzten bestätigten
 * Swing-Tief (mit wick = true zählt schon der Docht). Ein Docht darüber mit Schluss zurück ist kein Bruch (das ist der SFP).
 * kind 'msb': der Bruch dreht die Struktur (erster Bruch nach oben nach einem Bruch nach unten und umgekehrt),
 * kind 'bos': weiterer Bruch in dieselbe Richtung (Fortsetzung). Jeder Swing zählt nur einmal.
 */
export function msb(bars, { strength = 5, wick = false, includeLive = false } = {}) {
  const out = [];
  const n = bars.length, end = includeLive ? n : n - 1;
  const st = Math.max(1, Math.round(strength) || 1);
  let hi = null, lo = null, dir = 0;
  for (let i = 0; i < end; i++) {
    const k = i - st;
    if (k >= st) {
      let ph = true, pl = true;
      for (let j = k - st; j <= k + st; j++) {
        if (j === k) continue;
        if (bars[j].h >= bars[k].h) ph = false;
        if (bars[j].l <= bars[k].l) pl = false;
        if (!ph && !pl) break;
      }
      if (ph) hi = { k, p: bars[k].h };
      if (pl) lo = { k, p: bars[k].l };
    }
    const b = bars[i];
    if (hi && (wick ? b.h : b.c) > hi.p) {
      out.push({ i, t: b.t, type: 'bull', kind: dir === 1 ? 'bos' : 'msb', price: hi.p, swingI: hi.k, swingT: bars[hi.k].t });
      dir = 1; hi = null;
    } else if (lo && (wick ? b.l : b.c) < lo.p) {
      out.push({ i, t: b.t, type: 'bear', kind: dir === -1 ? 'bos' : 'msb', price: lo.p, swingI: lo.k, swingT: bars[lo.k].t });
      dir = -1; lo = null;
    }
  }
  return out;
}

/** Gröbere Kerzen aus feineren bilden (an UTC ausgerichtet), z. B. 30-Min.-Kerzen → 1-Std.-Kerzen. */
export function aggBars(bars, ms) {
  const out = [];
  let cur = null;
  for (const b of bars) {
    const t = Math.floor(b.t / ms) * ms;
    if (!cur || cur.t !== t) { cur = { t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v || 0 }; out.push(cur); }
    else { if (b.h > cur.h) cur.h = b.h; if (b.l < cur.l) cur.l = b.l; cur.c = b.c; cur.v += b.v || 0; }
  }
  return out;
}

/** ATR als einfacher Durchschnitt der True Range über n Kerzen (NaN, solange keine n Kerzen da sind) – wie im Backtest. */
export function atrSma(bars, n = 14) {
  const out = new Float64Array(bars.length).fill(NaN);
  let sum = 0;
  const tr = new Float64Array(bars.length);
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i], pc = i ? bars[i - 1].c : b.c;
    tr[i] = Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
    sum += tr[i];
    if (i >= n) sum -= tr[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

/**
 * Marke für den Strukturbruch nach dem Framework von WEB3 Vince: der Körper der letzten Gegenkerze vor dem Extrem.
 * up = true (Bruch nach oben): Körper-Oberkante (= Schluss) der letzten steigenden Kerze vor der Tief-Kerze s.
 * up = false: Körper-Unterkante der letzten fallenden Kerze vor der Hoch-Kerze s. Ein Doji (Körper < doji × Spanne) zählt nicht,
 * dann gilt die nächste echte Kerze davor. Höchstens K Kerzen zurück. Rückgabe [Preis, Kerze] oder null.
 */
export function breakMark(bars, s, up, K = 20, doji = 0.1) {
  for (let k = s - 1; k >= 0 && k >= s - K; k--) {
    const b = bars[k], rng = b.h - b.l, body = up ? b.c - b.o : b.o - b.c;
    if (body > 0 && rng > 0 && body >= doji * rng) return [b.c, k];
  }
  return null;
}

/**
 * Market Structure Break nach dem Framework von WEB3 Vince (ab 1.9.19): Die Marke ist nicht das Swing-Hoch, sondern der Körper
 * der letzten Gegenkerze – beim Bruch nach oben die letzte steigende Kerze vor dem Tief, beim Bruch nach unten die letzte fallende
 * vor dem Hoch. Bruch = Schlusskurs jenseits der Marke, mindestens margin × ATR („sauberer Schluss“). Macht der Kurs vorher ein neues
 * Extrem, wandert die Marke mit. Brüche wechseln sich ab (oben, unten, oben …). Dieselbe Regel wie im Backtest.
 */
export function msbVince(bars, { margin = 0.05, K = 20, doji = 0.1, includeLive = false } = {}) {
  const out = [];
  const n = bars.length, end = includeLive ? n : n - 1;
  if (end < 2) return out;
  const av = atrSma(bars);
  let d = 0, s = 0, u = 0; // d: letzter Bruch (+1 oben, −1 unten, 0 offen) · s: Tief-Kerze · u: Hoch-Kerze
  for (let i = 1; i < end; i++) {
    const b = bars[i];
    if (b.l <= bars[s].l) s = i;
    if (b.h >= bars[u].h) u = i;
    const a = Number.isFinite(av[i]) ? av[i] : 0;
    let up = null, dn = null;
    if (d <= 0) { const m = breakMark(bars, s, true, K, doji); if (m && b.c > m[0] + margin * a) up = m; }
    if (!up && d >= 0) { const m = breakMark(bars, u, false, K, doji); if (m && b.c < m[0] - margin * a) dn = m; }
    if (up) {
      out.push({ i, t: b.t, type: 'bull', kind: 'msb', price: up[0], swingI: up[1], swingT: bars[up[1]].t, extI: s, ext: bars[s].l });
      d = 1;
      let x = s; for (let k = s; k <= i; k++) if (bars[k].h >= bars[x].h) x = k;
      u = x; s = i;
    } else if (dn) {
      out.push({ i, t: b.t, type: 'bear', kind: 'msb', price: dn[0], swingI: dn[1], swingT: bars[dn[1]].t, extI: u, ext: bars[u].h });
      d = -1;
      let x = u; for (let k = u; k <= i; k++) if (bars[k].l <= bars[x].l) x = k;
      s = x; u = i;
    }
  }
  return out;
}

/**
 * Einstieg „SFP + MSB“ (Framework von WEB3 Vince): nach jedem SFP der hohen Zeiteinheit der erste Schluss der tiefen Zeiteinheit
 * jenseits der Marke (Körper der letzten Gegenkerze vor dem SFP-Extrem). Gezählt wird ab der letzten tiefen Kerze innerhalb der
 * SFP-Kerze (sie schließt zusammen mit ihr), höchstens maxWait Kerzen lang (sonst 2 hohe Kerzen). Nimmt der Kurs vorher das
 * SFP-Extrem heraus, ist der Plan erledigt. sfps: [{ t, type }] mit t = Beginn der SFP-Kerze. Dieselbe Regel wie im Backtest.
 * Rückgabe je Auslöser: { i, t, type, kind: 'msb', price (Marke), swingI/swingT (Kerze der Marke), extI, ext (SFP-Extrem = Stop), sfpT }.
 */
export function msbAfterSfp(sfps, htfMs, bars, ltfMs, { margin = 0.05, K = 20, doji = 0.1, maxWait = 0, includeLive = false } = {}) {
  const out = [];
  const n = bars.length, end = includeLive ? n : n - 1;
  if (end < 2 || !sfps.length) return out;
  const av = atrSma(bars), wait = maxWait > 0 ? maxWait : Math.round(2 * htfMs / ltfMs);
  const seen = new Set();
  for (const f of sfps) {
    const te = f.t + htfMs, up = f.type === 'bull';
    // eine Kerze kann mehrere offene Swings auf einmal herausnehmen: der Einstieg danach ist derselbe
    const key = f.t * 2 + (up ? 1 : 0);
    if (seen.has(key)) continue;
    seen.add(key);
    if (bars[0].t > f.t) continue;                    // tiefe Kerzen reichen nicht bis zum Beginn der SFP-Kerze zurück
    const i0 = lowerBound(bars, f.t), i1 = lowerBound(bars, te) - 1;
    if (i1 < 1 || i1 < i0 || i1 >= end) continue;
    let s = i0;
    for (let k = i0; k <= i1; k++) if (up ? bars[k].l < bars[s].l : bars[k].h > bars[s].h) s = k;
    const m = breakMark(bars, s, up, K, doji);
    if (!m) continue;
    for (let i = i1; i < end && i <= i1 + wait; i++) {
      const b = bars[i];
      if (i > i1 && (up ? b.l < bars[s].l : b.h > bars[s].h)) break;
      const a = Number.isFinite(av[i]) ? av[i] : NaN;
      if (Number.isFinite(a) && (up ? b.c > m[0] + margin * a : b.c < m[0] - margin * a)) {
        out.push({ i, t: b.t, type: f.type, kind: 'msb', price: m[0], swingI: m[1], swingT: bars[m[1]].t, extI: s, ext: up ? bars[s].l : bars[s].h, sfpT: f.t });
        break;
      }
    }
  }
  return out;
}

/** Kerzen mit auffällig hohem Volumen (Vergleich mit den letzten lookback Kerzen, ohne die aktuelle). */
export function volumeCandles(bars, { lookback = 200, sd = 3, sdExtreme = 5 } = {}) {
  const out = [];
  let s = 0, s2 = 0;
  for (let i = 0; i < bars.length; i++) {
    if (i >= lookback) {
      const mean = s / lookback, dev = Math.sqrt(Math.max(0, s2 / lookback - mean * mean));
      if (dev > 0) {
        const z = (bars[i].v - mean) / dev;
        if (z >= sdExtreme) out.push({ i, t: bars[i].t, z, level: 2 });
        else if (z >= sd) out.push({ i, t: bars[i].t, z, level: 1 });
      }
    }
    const v = bars[i].v;
    s += v; s2 += v * v;
    if (i >= lookback) { const o = bars[i - lookback].v; s -= o; s2 -= o * o; }
  }
  return out;
}
