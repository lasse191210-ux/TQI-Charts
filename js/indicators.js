// Alle Indikatoren: Einstellungen, Rechnung und Zeichnung.
// Hauptchart-Indikatoren zeichnen in die Scene (overlay.js), Panel-Indikatoren liefern Plots für eigene Panels.
import { DAY, MIN, periodStart, periodPrev, periodNext, nextTf, nf, fmtDayLabel, minutesToTf, rgba, mixHex, tfMs, niceStep, lowerBound, splitColor, weekStart, floorTf, INK, INK2, POC, Sessions, zonedTime, tzOffsetMs, fmtTime, fmtPrice } from './util.js';
import { ECON_EVENTS } from './config.js';
import { MARKETS, ATAS_INFO } from './exchanges.js';
import { sessionProfiles, rangeProfile } from './calc/vprofile.js';
import { buildTpoSessions } from './render/tpo.js';
import { anchoredVwap, compositeVwap, rollingVwap, sessionAlignedRolling, autoResolution, projectToChart, periodSummary } from './calc/vwap.js';
import { detectHvb, hvbProfile } from './calc/hvb.js';
import { mergeProfiles, profileLevels, findSingles, findUfa, firstTouch } from './calc/profile.js';
import { institutionalLevels, sfp, msb, msbVince, msbAfterSfp, aggBars, volumeCandles } from './calc/levels.js';
import { maLine, bollinger, rsi, macd, atr, cvd } from './calc/std.js';
import { cvdOnChart, cvdTrend, spotPerpText, cbBinanceText, driverRow, weightedFunding, oiShares } from './calc/flow.js';

const SRC = [['ohlc4', 'OHLC4'], ['hlc3', 'HLC3'], ['hl2', 'HL2'], ['close', 'Close']];
const PERIODS = [['day', 'Tag'], ['week', 'Woche'], ['month', 'Monat'], ['quarter', 'Quartal'], ['year', 'Jahr']];
const PERIOD_EN = { day: 'Daily', week: 'Weekly', month: 'Monthly', quarter: 'Quarterly', year: 'Yearly' };
// VWAP mit VAH / VAL: zusätzlich „Composite“ = mehrere Tage zusammen (heute plus die Tage davor), z. B. 3-Tage-Composite
const VW_PERIODS = [...PERIODS, ['comp', 'Composite: mehrere Tage zusammen (z. B. 3 Tage)']];
const vwDays = (s) => Math.max(2, Math.min(60, Math.round(+s.compDays) || 3));
/** Periode, in deren Takt der VWAP neu ansetzt (der Composite rückt jeden Tag einen Tag weiter). */
const vwKind = (s) => (s.period === 'comp' ? 'day' : s.period);
/** Erster Zeitpunkt, ab dem die laufende Periode Daten braucht. */
const vwFrom = (s, c) => (s.period === 'comp' ? periodStart(c.now, 'day', c.offset) - (vwDays(s) - 1) * DAY : periodStart(c.now, s.period, c.offset));
/** Kürzel vor den Namen der Linien – mehrere VWAPs auf einem Chart bleiben unterscheidbar (Tag ohne Kürzel wie bisher). */
const vwTag = (s) => (s.period === 'comp' ? vwDays(s) + 'D ' : { day: '', week: 'W ', month: 'M ', quarter: 'Q ', year: 'Y ' }[s.period] || '');
const vwCalc = (bars, s, c) => (s.period === 'comp'
  ? compositeVwap(bars, { source: s.source, days: vwDays(s), offset: c.offset })
  : anchoredVwap(bars, { source: s.source, period: s.period, offset: c.offset }));
const n2f = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
const n2 = (x) => n2f.format(x);

function bandArrays(vwap, sd, m) {
  const up = new Float64Array(vwap.length), dn = new Float64Array(vwap.length);
  for (let i = 0; i < vwap.length; i++) { up[i] = vwap[i] + m * sd[i]; dn[i] = vwap[i] - m * sd[i]; }
  return { up, dn };
}
const lastFinite = (a) => { for (let i = a.length - 1; i >= 0; i--) if (Number.isFinite(a[i])) return a[i]; return NaN; };
/** Börsen-Auswahl „Daten von“ (leer = wie Chart). VWAP-Werte hängen vom Volumen der Börse ab. */
const FEEDS = () => [['', 'wie Chart'], ...Object.values(MARKETS).map(m => [m.id, `${m.label} (${m.quote})`])];
const feedName = (id) => id && MARKETS[id] ? MARKETS[id].label : '';
/** Werte, die auf Kerzen einer anderen Börse gerechnet wurden, per Zeit auf die Chart-Kerzen legen. */
function mapToChart(cb, sb, r, tfms) {
  const n = cb.length, vwap = new Float64Array(n).fill(NaN), sd = new Float64Array(n).fill(NaN), isNew = new Uint8Array(n);
  let j = -1, lastPs = null;
  for (let i = 0; i < n; i++) {
    const t = cb[i].t;
    while (j + 1 < sb.length && sb[j + 1].t <= t) j++;
    if (j >= 0 && t - sb[j].t < tfms * 1.5 && Number.isFinite(r.vwap[j])) {
      vwap[i] = r.vwap[j]; sd[i] = r.sd[j];
      if (r.pStart[j] !== lastPs) { isNew[i] = 1; lastPs = r.pStart[j]; }
    }
  }
  return { ...r, vwap, sd, isNew };
}

// ============================================================================ TQI: VWAP mit VAH/VAL
const vwap = {
  type: 'vwap', name: 'VWAP mit VAH / VAL', cat: 'tqi', pane: 'main', multi: true,
  desc: 'VWAP je Tag/Woche/Monat oder als Composite über mehrere Tage (z. B. 3 Tage) mit ±1σ als VAH/VAL und Bändern 2–4 (wie VWAP Suite). Mehrfach hinzufügbar.',
  defaults: {
    period: 'day', compDays: 3, source: 'ohlc4', feed: '', line: true, b1: true, b2: true, b3: true, b4: true, m1: 1, m2: 2, m3: 3, m4: 4,
    zones: true, zoneColor: '#787b861f', outer: false, outerColor: '#787b860d', prev: false,
    pbox: true, pboxFill: '#787b8618', pboxLine: '#787b86', pboxLabels: false, pboxDays: 30,
    labels: true, lineLabel: true, axis: true,
    color: INK, c1: '#131722bf', c2: '#787b86cc', c3: '#787b86cc', c4: '#787b86cc', width: 1, bw: 1,
  },
  schema: [
    { sec: 'Berechnung' },
    { k: 'period', label: 'Periode (Anker)', t: 'select', opts: VW_PERIODS },
    { k: 'compDays', label: 'Composite: Anzahl Tage (heute + die Tage davor)', t: 'int', min: 2, max: 60, onIf: ['period', 'comp'] },
    { k: 'source', label: 'Quelle', t: 'select', opts: SRC },
    { k: 'feed', label: 'Daten von (Börse; leer = wie Chart)', t: 'select', opts: FEEDS },
    { k: 'm1', label: 'Multiplikator Band 1 (VAH / VAL)', t: 'num', min: 0, max: 20, step: 0.1 },
    { k: 'm2', label: 'Multiplikator Band 2', t: 'num', min: 0, max: 20, step: 0.1 },
    { k: 'm3', label: 'Multiplikator Band 3', t: 'num', min: 0, max: 20, step: 0.1 },
    { k: 'm4', label: 'Multiplikator Band 4', t: 'num', min: 0, max: 20, step: 0.1 },
    { k: 'prev', label: 'Vorperiode: pVWAP / pVAH / pVAL als Linien', t: 'bool' },
    { sec: 'Vortag als Box (VAH / VWAP / VAL) wie TradingView' },
    { k: 'pbox', label: 'Box der Vorperiode über jede Periode', t: 'bool', color: 'pboxFill' },
    { k: 'pboxLine', label: 'Linien VAH / VWAP / VAL (gepunktet)', t: 'color', offIf: ['pbox', false] },
    { k: 'pboxLabels', label: 'Namen an der Box (pVAH, pVWAP, pVAL)', t: 'bool', offIf: ['pbox', false] },
    { k: 'pboxDays', label: 'Wie viele Perioden zurück', t: 'int', min: 1, max: 1000, offIf: ['pbox', false] },
    { sec: 'Linien', tab: 'style' },
    { k: 'line', label: 'VWAP', t: 'bool', color: 'color', width: 'width' },
    { k: 'b1', label: 'Band 1 (VAH / VAL)', t: 'bool', color: 'c1', width: 'bw' },
    { k: 'b2', label: 'Band 2', t: 'bool', color: 'c2' },
    { k: 'b3', label: 'Band 3', t: 'bool', color: 'c3' },
    { k: 'b4', label: 'Band 4', t: 'bool', color: 'c4' },
    { sec: 'Hintergrund', tab: 'style' },
    { k: 'zones', label: 'Innere Zone (VAH bis VAL)', t: 'bool', color: 'zoneColor' },
    { k: 'outer', label: 'Äußere Zonen (Band 2 bis 4)', t: 'bool', color: 'outerColor' },
    { sec: 'Beschriftung', tab: 'style' },
    { k: 'labels', label: 'Namen an den Bändern (VAH, VAL, ±2σ …)', t: 'bool' },
    { k: 'lineLabel', label: 'Name an der VWAP-Linie', t: 'bool' },
    { k: 'axis', label: 'Preis-Labels auf der Preisskala', t: 'bool' },
  ],
  title(s) {
    const ms = [1, 2, 3, 4].filter(k => s['b' + k]).map(k => n2(s['m' + k]));
    return `VWAP ${s.period === 'comp' ? vwDays(s) + 'D Composite' : PERIOD_EN[s.period]} Bands ${s.source} ${ms.join(' ')}${s.feed ? ' · ' + feedName(s.feed) : ''}`;
  },
  needs(s, c) {
    if (s.feed && s.feed !== c.marketId && c.feedOk(s.feed)) return [{ tf: c.tf, from: Math.min(vwFrom(s, c), c.bars[0]?.t ?? c.now), market: s.feed }];
    return [{ tf: c.tf, from: vwFrom(s, c) }];
  },
  compute(s, c) {
    if (s.feed && s.feed !== c.marketId && c.feedOk(s.feed)) {
      const st = c.storeOf(s.feed, c.tf);
      if (!st) return null;
      return mapToChart(c.bars, st.bars, vwCalc(st.bars, s, c), c.tfMs);
    }
    return vwCalc(c.bars, s, c);
  },
  values(s, d, i) {
    const out = [];
    if (s.line) out.push({ v: d.vwap[i], color: s.color });
    if (s.b1) out.push({ v: d.vwap[i] + s.m1 * d.sd[i], color: splitColor(s.c1).hex }, { v: d.vwap[i] - s.m1 * d.sd[i], color: splitColor(s.c1).hex });
    return out;
  },
  draw(s, d, sc, c) {
    const th = c.theme;
    const br = d.isNew;
    const last = c.bars.length - 1;
    const solid = (col) => splitColor(col).hex;
    const tg = vwTag(s), kind = vwKind(s);
    const vwapHex = solid(s.color);
    const pinkBg = th.dark ? mixHex(vwapHex, th.bg, 0.8) : mixHex(vwapHex, th.bg, 0.28);
    const pinkFg = th.dark ? '#fff' : '#131722';
    const bands = [];
    for (let k = 1; k <= 4; k++) if (s['b' + k]) bands.push({ k, m: s['m' + k], col: s['c' + k], ...bandArrays(d.vwap, d.sd, s['m' + k]) });
    if (s.zones && s.b1) { const b1 = bands.find(b => b.k === 1); sc.fill(b1.up, b1.dn, { color: rgba(s.zoneColor, c.isTpo ? 0.45 : 1), breaks: br }); }
    if (s.outer) {
      for (let j = 1; j < bands.length; j++) {
        sc.fill(bands[j].up, bands[j - 1].up, { color: rgba(s.outerColor, 1 + 0.4 * j), breaks: br });
        sc.fill(bands[j - 1].dn, bands[j].dn, { color: rgba(s.outerColor, 1 + 0.4 * j), breaks: br });
      }
    }
    for (const b of bands) {
      const inner = b.k === 1;
      const hex = solid(b.col);
      const col = rgba(b.col);
      const w = inner ? s.bw : 1;
      sc.line(b.up, { color: col, width: w, breaks: br, label: s.labels ? (inner ? tg + 'VAH' : `${tg}+${n2(b.m)}σ`) : null, name: inner ? tg + 'VAH' : `${tg}+${n2(b.m)}σ`, lc: hex });
      sc.line(b.dn, { color: col, width: w, breaks: br, label: s.labels ? (inner ? tg + 'VAL' : `${tg}−${n2(b.m)}σ`) : null, name: inner ? tg + 'VAL' : `${tg}−${n2(b.m)}σ`, lc: hex });
      if (s.axis) {
        const bg = inner ? (th.dark ? mixHex(hex, th.bg, 0.8) : mixHex(hex, th.bg, 0.28)) : (th.dark ? mixHex(hex, th.bg, 0.7) : hex);
        const fg = inner ? pinkFg : '#fff';
        sc.axisLabel(b.up[last], null, bg, fg);
        sc.axisLabel(b.dn[last], null, bg, fg);
      }
    }
    if (s.line) {
      sc.line(d.vwap, { color: rgba(s.color), width: s.width, breaks: br, label: s.lineLabel ? tg + 'VWAP' : null, name: tg + 'VWAP', lc: vwapHex });
      if (s.axis) sc.axisLabel(d.vwap[last], null, pinkBg, pinkFg);
    }
    if (s.pbox && d.prev.length) {
      // wie „Time-Based Daily Bands“ in TradingView: über jedem Tag eine Box von VAL bis VAH des Vortags, gepunktet VAH / VWAP / VAL
      const n = d.prev.length, cur = periodStart(c.now, kind, c.offset);
      const pt = 'p' + tg;
      const startOf = (j) => (j < n ? d.prev[j].start : j === n ? cur : null);
      const endT = c.bars[last].t + c.tfMs;
      const lc = rgba(s.pboxLine);
      for (let k = Math.max(0, n - (s.pboxDays || 30)); k < n; k++) {
        const p = d.prev[k], from = startOf(k + 1);
        if (from == null || from > endT) continue;
        const to = startOf(k + 2) ?? endT;
        const hi = p.vwap + s.m1 * p.sd, lo = p.vwap - s.m1 * p.sd;
        sc.box({ from, to, top: hi, bottom: lo, fill: rgba(s.pboxFill) });
        sc.level({ p: hi, from, to, color: lc, dash: 'dotted', label: s.pboxLabels ? pt + 'VAH' : null, name: pt + 'VAH', lc: splitColor(s.pboxLine).hex });
        sc.level({ p: p.vwap, from, to, color: lc, dash: 'dotted', label: s.pboxLabels ? pt + 'VWAP' : null, name: pt + 'VWAP', lc: splitColor(s.pboxLine).hex });
        sc.level({ p: lo, from, to, color: lc, dash: 'dotted', label: s.pboxLabels ? pt + 'VAL' : null, name: pt + 'VAL', lc: splitColor(s.pboxLine).hex });
      }
    }
    if (s.prev && d.prev.length) {
      const p = d.prev[d.prev.length - 1];
      const from = periodStart(c.now, kind, c.offset);
      const col = rgba(s.color, 0.6);
      sc.level({ p: p.vwap, from, color: col, dash: 'dashed', label: s.labels ? `p${tg}VWAP` : null, name: `p${tg}VWAP`, lc: vwapHex });
      sc.level({ p: p.vwap + s.m1 * p.sd, from, color: col, dash: 'dashed', label: s.labels ? `p${tg}VAH` : null, name: `p${tg}VAH`, lc: vwapHex });
      sc.level({ p: p.vwap - s.m1 * p.sd, from, color: col, dash: 'dashed', label: s.labels ? `p${tg}VAL` : null, name: `p${tg}VAL`, lc: vwapHex });
    }
  },
};

// ============================================================================ TQI: Zeitbasierte VWAPs W / M / Q / Y (wie WEB3 Vince)
// Wie in „Trading mit VWAPs #4: Zeitbasierter VWAP“: je Periode der Developing VWAP ab Periodenbeginn (±1σ = VAH / VAL als Zone),
// über jeder Periode der Kasten der Periode davor (VAL bis VAH, gestrichelt VAH / VWAP / VAL). Alles in einer Farbe.
// Gerechnet auf einer festen Auflösung je Periode (oder der Chart-Zeiteinheit, wenn die gröber ist); laufende Periode live.
const TVP = [
  { k: 'w', kind: 'week', tag: 'W', name: 'Woche', res: '15m' },
  { k: 'm', kind: 'month', tag: 'M', name: 'Monat', res: '1h' },
  { k: 'q', kind: 'quarter', tag: 'Q', name: 'Quartal', res: '4h' },
  { k: 'y', kind: 'year', tag: 'Y', name: 'Jahr', res: '4h' },
];
const TV_COLOR = '#b4566a';
const tvRes = (P, chartTf) => (tfMs(chartTf) > tfMs(P.res) ? chartTf : P.res);
/**
 * „Automatisch nach Zeiteinheit“ (ab 1.9.12): je Chart nur eine Periode, mit der Zeiteinheit eine Stufe höher –
 * bis 30 Min. die Woche, 1–2 Std. der Monat, 4–12 Std. das Quartal, ab 1 Tag das Jahr.
 */
export const tvAutoKey = (tf) => { const m = tfMs(tf) / MIN; return m >= 1440 ? 'y' : m >= 240 ? 'q' : m >= 60 ? 'm' : 'w'; };
/** Eingeschaltete Perioden: die angehakten – oder mit „Automatisch“ die eine, die zur Zeiteinheit des Charts gehört. */
const tvOn = (s, tf) => (s.auto && tf ? TVP.filter(P => P.k === tvAutoKey(tf)) : TVP.filter(P => s[P.k]));
/** Abgeschlossene Perioden (prev) und laufende Periode (cur) je Periode – gemeinsam für beide VWAP-Indikatoren. */
function tvPeriods(s, c, withLines) {
  const per = [];
  const cb = c.bars, n = cb.length;
  for (const P of tvOn(s, c.tf)) {
    const res = tvRes(P, c.tf);
    const st = c.store(res);
    if (!st || !st.bars.length || !n) continue;
    const rb = st.bars;
    const r = anchoredVwap(rb, { source: s.source, period: P.kind, offset: c.offset });
    const x = { P, prev: r.prev, cur: r.cur };
    if (withLines) {
      // auf die Chart-Kerzen legen: Wert der letzten fertigen Kerze derselben Periode (letzte Chart-Kerze: laufender Wert)
      const vwap = new Float64Array(n).fill(NaN), sd = new Float64Array(n).fill(NaN), breaks = new Uint8Array(n);
      let j = -1, lastPs = NaN;
      for (let i = 0; i < n; i++) {
        const t = cb[i].t, ps = periodStart(t, P.kind, c.offset), close = nextTf(t, c.tf);
        if (ps !== lastPs) { breaks[i] = 1; lastPs = ps; }
        while (j + 1 < rb.length && nextTf(rb[j + 1].t, res) <= close) j++;
        const k = i === n - 1 ? rb.length - 1 : j;
        if (k >= 0 && r.pStart[k] === ps && Number.isFinite(r.vwap[k])) { vwap[i] = r.vwap[k]; sd[i] = r.sd[k]; }
      }
      Object.assign(x, { vwap, sd, breaks });
    }
    per.push(x);
  }
  return per;
}
/** Kasten + gestrichelte Linien VAH / VWAP / VAL einer Vorperiode über eine Periode (to = null: bis zum rechten Rand). */
function tvBox(sc, s, p, tag, from, to, labels) {
  const hex = splitColor(s.color).hex;
  const hi = p.vwap + p.sd, lo = p.vwap - p.sd;
  if (s.boxAlpha > 0) sc.box({ from, to, top: hi, bottom: lo, fill: rgba(hex, s.boxAlpha) });
  const lab = (nm) => (labels ? `p${tag} ${nm}` : null), nam = (nm) => `p${tag} ${nm}`;
  sc.level({ p: hi, from, to, color: rgba(hex, 0.75), dash: 'dashed', label: lab('VAH'), name: nam('VAH'), lc: hex });
  sc.level({ p: p.vwap, from, to, color: rgba(hex, 0.95), dash: 'dashed', width: 1, label: lab('VWAP'), name: nam('VWAP'), lc: hex });
  sc.level({ p: lo, from, to, color: rgba(hex, 0.75), dash: 'dashed', label: lab('VAL'), name: nam('VAL'), lc: hex });
  // weitere Bänder der Vorperiode (2., 3. und – ab 1.9.21 – 4. Standardabweichung)
  for (const m of [2, 3, 4]) {
    if (!s['b' + m]) continue;
    sc.level({ p: p.vwap + m * p.sd, from, to, color: rgba(hex, 0.5), dash: 'dotted', label: lab('+' + m + 'σ'), name: nam('+' + m + 'σ'), lc: hex });
    sc.level({ p: p.vwap - m * p.sd, from, to, color: rgba(hex, 0.5), dash: 'dotted', label: lab('−' + m + 'σ'), name: nam('−' + m + 'σ'), lc: hex });
  }
}
const tvwap = {
  type: 'tvwap', name: 'Zeitbasierte VWAPs W / M / Q / Y', cat: 'tqi', pane: 'main', multi: true,
  desc: 'Wie bei WEB3 Vince: je Woche, Monat, Quartal und Jahr der Developing VWAP ab Periodenbeginn mit ±1σ (VAH / VAL) als Zone, über jeder Periode der Kasten der Periode davor (VAH, VWAP, VAL). Alles in einer Farbe.',
  defaults: {
    auto: false, w: true, m: true, q: true, y: true, source: 'ohlc4',
    line: true, band: true, zoneAlpha: 0.045, width: 1, b2: false, b3: false, b4: false,
    box: true, boxAlpha: 0.025, boxLabels: true, boxN: 1000,
    labels: true, axis: true, color: TV_COLOR,
  },
  schema: [
    { sec: 'Perioden' },
    { k: 'auto', label: 'Automatisch nach Zeiteinheit – nur eine Periode je Chart: bis 30 Min. Woche · 1–2 Std. Monat · 4–12 Std. Quartal · ab 1 Tag Jahr', t: 'bool' },
    { k: 'w', label: 'Woche (Weekly VWAP)', t: 'bool', lockIf: ['auto', true] },
    { k: 'm', label: 'Monat (Monthly VWAP)', t: 'bool', lockIf: ['auto', true] },
    { k: 'q', label: 'Quartal (Quarterly VWAP)', t: 'bool', lockIf: ['auto', true] },
    { k: 'y', label: 'Jahr (Yearly VWAP)', t: 'bool', lockIf: ['auto', true] },
    { k: 'source', label: 'Quelle', t: 'select', opts: SRC },
    { k: 'color', label: 'Farbe (eine für alles)', t: 'color' },
    { sec: 'Developing VWAP (laufende Periode, ganze Historie)' },
    { k: 'line', label: 'VWAP', t: 'bool', width: 'width' },
    { k: 'band', label: '1. Band: VAH / VAL (±1σ) als Zone', t: 'bool' },
    { k: 'zoneAlpha', label: 'Deckkraft der Zone', t: 'num', min: 0, max: 1, step: 0.01, offIf: ['band', false] },
    { k: 'b2', label: '2. Band (±2σ) – auch im Kasten der Vorperiode', t: 'bool' },
    { k: 'b3', label: '3. Band (±3σ) – auch im Kasten der Vorperiode', t: 'bool' },
    { k: 'b4', label: '4. Band (±4σ) – auch im Kasten der Vorperiode (WEB3 Vince: Bänder 2, 3 und 4 als weitere Zonen und Ziele)', t: 'bool' },
    { sec: 'Kasten der Vorperiode (Previous VAH / VWAP / VAL)' },
    { k: 'box', label: 'Über jeder Periode der Kasten der Periode davor', t: 'bool' },
    { k: 'boxAlpha', label: 'Deckkraft des Kastens', t: 'num', min: 0, max: 1, step: 0.01, offIf: ['box', false] },
    { k: 'boxLabels', label: 'Namen am aktuellen Kasten (pW VAH, pW VWAP, pW VAL …)', t: 'bool', offIf: ['box', false] },
    { k: 'boxN', label: 'Wie viele Perioden zurück', t: 'int', min: 1, max: 1000, offIf: ['box', false] },
    { sec: 'Beschriftung', tab: 'style' },
    { k: 'labels', label: 'Namen an den Linien (W VWAP, M VAH …)', t: 'bool' },
    { k: 'axis', label: 'Preis-Labels der VWAPs auf der Preisskala', t: 'bool' },
  ],
  title(s, c) {
    // „Automatisch“: die Periode dieses Charts mit dem Zusatz „auto“ (ohne Chart, z. B. in der Indikator-Liste: nur „auto“)
    const tags = s.auto && !c?.tf ? 'auto' : (tvOn(s, c?.tf).map(P => P.tag).join(' ') || '–') + (s.auto ? ' (auto)' : '');
    return `VWAP ${tags}${s.box ? ' · Previous' : ''}`;
  },
  needs(s, c) {
    const first = c.bars.length ? Math.min(c.bars[0].t, c.now) : c.now;
    // ab der Periode vor der ersten Chart-Periode (für deren Kasten)
    return tvOn(s, c.tf).map(P => ({ tf: tvRes(P, c.tf), from: periodPrev(periodStart(first, P.kind, c.offset), P.kind, c.offset) }));
  },
  compute(s, c) { return { per: tvPeriods(s, c, true) }; },
  values(s, d, i) {
    const hex = splitColor(s.color).hex;
    return s.line ? d.per.map(x => ({ v: x.vwap[i], color: hex, label: x.P.tag + ' VWAP' })) : [];
  },
  draw(s, d, sc, c) {
    const last = c.bars.length - 1;
    if (last < 0) return;
    const hex = splitColor(s.color).hex;
    const t0 = c.bars[0].t, endT = c.bars[last].t + c.tfMs;
    for (const x of d.per) {
      const { P } = x;
      if (s.box && x.prev.length) {
        const np = x.prev.length;
        for (let k = Math.max(0, np - (s.boxN || 1000)); k < np; k++) {
          const from = periodNext(x.prev[k].start, P.kind, c.offset);
          if (from >= endT) continue;
          const nx = periodNext(from, P.kind, c.offset);
          if (nx <= t0) continue;
          tvBox(sc, s, x.prev[k], P.tag, from, Math.min(nx, endT), s.boxLabels && k === np - 1);
        }
      }
      if (s.band) {
        const b = bandArrays(x.vwap, x.sd, 1);
        if (s.zoneAlpha > 0) sc.fill(b.up, b.dn, { color: rgba(hex, s.zoneAlpha), breaks: x.breaks });
        sc.line(b.up, { color: rgba(hex, 0.5), width: 1, breaks: x.breaks, label: s.labels ? `${P.tag} VAH` : null, name: `${P.tag} VAH`, lc: hex });
        sc.line(b.dn, { color: rgba(hex, 0.5), width: 1, breaks: x.breaks, label: s.labels ? `${P.tag} VAL` : null, name: `${P.tag} VAL`, lc: hex });
      }
      for (const m of [2, 3, 4]) {
        if (!s['b' + m]) continue;
        const b = bandArrays(x.vwap, x.sd, m);
        sc.line(b.up, { color: rgba(hex, 0.38), width: 1, dash: 'dashed', breaks: x.breaks, label: s.labels ? `${P.tag} +${m}σ` : null, name: `${P.tag} +${m}σ`, lc: hex });
        sc.line(b.dn, { color: rgba(hex, 0.38), width: 1, dash: 'dashed', breaks: x.breaks, label: s.labels ? `${P.tag} −${m}σ` : null, name: `${P.tag} −${m}σ`, lc: hex });
      }
      if (s.line) {
        sc.line(x.vwap, { color: rgba(hex, 0.95), width: s.width, breaks: x.breaks, label: s.labels ? `${P.tag} VWAP` : null, name: `${P.tag} VWAP`, lc: hex });
        if (s.axis) sc.axisLabel(x.vwap[last], null, hex, '#fff');
      }
    }
  },
};
// ============================================================================ TQI: Previous VWAPs pW / pM / pQ / pY (wie WEB3 Vince)
// Nur die Werte der letzten abgeschlossenen Periode – Previous Week, Month, Quarter, Year: VAH, VWAP, VAL als Kasten mit
// gestrichelten Linien über der laufenden Periode bis zum rechten Rand. Eine Farbe.
const pvwap = {
  type: 'pvwap', name: 'Previous VWAPs pW / pM / pQ / pY', cat: 'tqi', pane: 'main', multi: true,
  desc: 'Nur die Vorperioden wie bei WEB3 Vince: Previous Week, Previous Month, Previous Quarter und Previous Year – VAH, VWAP und VAL (±1σ) der letzten Periode als Kasten über der laufenden Periode. Eine Farbe.',
  defaults: { w: true, m: true, q: true, y: true, source: 'ohlc4', b2: false, b3: false, b4: false, boxAlpha: 0.025, labels: true, color: TV_COLOR },
  schema: [
    { sec: 'Vorperioden' },
    { k: 'w', label: 'Previous Week (pW VAH / VWAP / VAL)', t: 'bool' },
    { k: 'm', label: 'Previous Month (pM)', t: 'bool' },
    { k: 'q', label: 'Previous Quarter (pQ)', t: 'bool' },
    { k: 'y', label: 'Previous Year (pY)', t: 'bool' },
    { k: 'source', label: 'Quelle', t: 'select', opts: SRC },
    { sec: 'Bänder der Vorperiode' },
    { k: 'b2', label: '2. Band (±2σ)', t: 'bool' },
    { k: 'b3', label: '3. Band (±3σ)', t: 'bool' },
    { k: 'b4', label: '4. Band (±4σ)', t: 'bool' },
    { sec: 'Darstellung', tab: 'style' },
    { k: 'color', label: 'Farbe (eine für alles)', t: 'color' },
    { k: 'boxAlpha', label: 'Deckkraft des Kastens (0 = nur Linien)', t: 'num', min: 0, max: 1, step: 0.01 },
    { k: 'labels', label: 'Namen (pW VAH, pM VWAP …)', t: 'bool' },
  ],
  title(s) { return 'Previous VWAP ' + (TVP.filter(P => s[P.k]).map(P => 'p' + P.tag).join(' ') || '–'); },
  needs(s, c) {
    return TVP.filter(P => s[P.k]).map(P => ({ tf: tvRes(P, c.tf), from: periodPrev(periodStart(c.now, P.kind, c.offset), P.kind, c.offset) }));
  },
  compute(s, c) {
    const out = [];
    for (const x of tvPeriods(s, c, false)) {
      const cur = periodStart(c.now, x.P.kind, c.offset);
      const p = x.prev[x.prev.length - 1];
      // nur die direkt vorherige Periode (fehlt sie in den Daten, lieber nichts zeigen)
      if (p && periodNext(p.start, x.P.kind, c.offset) === cur) out.push({ P: x.P, p, from: cur });
    }
    return { out };
  },
  draw(s, d, sc) {
    for (const x of d.out) tvBox(sc, s, x.p, x.P.tag, x.from, null, s.labels);
  },
};

// ============================================================================ TQI: Rolling VWAP + Z-Tabelle
const RV_SLOTS = [1, 2, 3, 4, 5, 6];
// WEB3 Vince („Mein eigener Indikator (RVWAP)“): OHLC4; 365 Tage auf 1D-Kerzen, 90 und 30 Tage auf 1h, 7 Tage auf 15m, 3 Tage auf 5m;
// bei BTC, ETH und SOL Volumen von Binance, Coinbase und Bybit zusammen; Standardabweichungs-Bänder ±1σ / ±2σ zum Einschalten.
const RV_AGG = ['binance-spot', 'coinbase-spot', 'bybit-spot'];
const RV_AGG_COINS = new Set(['BTC', 'ETH', 'SOL']);
const vinceRes = (days) => (days >= 180 ? '1D' : days >= 30 ? '1h' : days >= 7 ? '15m' : days >= 3 ? '5m' : '1m');
const RV_FEEDS = () => [['agg', 'Automatisch wie WEB3 Vince: BTC, ETH, SOL aus Binance + Coinbase + Bybit (Spot), sonst Chart'], ...FEEDS()];
const RV_RES = [['vince', 'Wie WEB3 Vince: 365 T. auf 1D, 90/30 T. auf 1h, 7 T. auf 15m, 3 T. auf 5m'], ['auto', 'Automatisch (max. Kerzen pro Fenster)']];
/** Börsen für den Rolling VWAP: mehrere (Aggregation), eine andere Börse oder null (= Chart-Daten). */
function rvFeeds(s, c) {
  if (s.feed === 'agg') {
    if (!c || !RV_AGG_COINS.has(String(c.base || '').toUpperCase())) return null;
    const ok = RV_AGG.filter(m => MARKETS[m] && (m === c.marketId || c.feedOk(m)));
    return ok.length ? ok : null;
  }
  if (s.feed && c && s.feed !== c.marketId && c.feedOk(s.feed)) return [s.feed];
  return null;
}
const rvwapDefaults = { source: 'ohlc4', feed: 'agg', resMode: 'vince', maxBars: 1000, band: 0.05, bandOpacity: 0.18, sd1: false, sd2: false, sd3: false, dotted: true, labels: true, axis: true, table: true, sessionAligned: false, color: '#787b86', width: 1 };
[[true, 365], [true, 90], [false, 30], [true, 7], [false, 14], [false, 1]].forEach(([on, d], i) => { rvwapDefaults['w' + (i + 1)] = on; rvwapDefaults['d' + (i + 1)] = d; });
const rvwap = {
  type: 'rvwap', name: 'Rolling VWAP (RVWAP)', cat: 'tqi', pane: 'main',
  desc: 'Rollierende VWAPs über 365/90/30/7/14/1 Tage wie der RVWAP von WEB3 Vince (365 T. auf 1D, 90/30 T. auf 1h, 7 T. auf 15m, 3 T. auf 5m; BTC/ETH/SOL aus Binance + Coinbase + Bybit), Standardabweichungs-Bänder und Z-Score-Tabelle.',
  defaults: rvwapDefaults,
  schema: [
    { sec: 'Berechnung' },
    { k: 'source', label: 'Quelle', t: 'select', opts: SRC },
    { k: 'feed', label: 'Daten von (Börse; TradingView BTCUSD = Bitstamp)', t: 'select', opts: RV_FEEDS },
    { k: 'resMode', label: 'Auflösung je Fenster', t: 'select', opts: RV_RES },
    { k: 'maxBars', label: 'Automatisch: max. Kerzen pro Fenster', t: 'int', min: 50, max: 5000, offIf: ['resMode', 'vince'] },
    { k: 'sessionAligned', label: 'Fenster ab Session-Anfang (statt rollierend)', t: 'bool' },
    { sec: 'Fenster' },
    ...RV_SLOTS.flatMap(i => [{ k: 'w' + i, label: `Fenster ${i} an`, t: 'bool' }, { k: 'd' + i, label: `Fenster ${i}: Tage`, t: 'int', min: 1, max: 3650 }]),
    { sec: 'Darstellung' },
    { k: 'sd1', label: '1. Band (±1σ, Linien)', t: 'bool' },
    { k: 'sd2', label: '2. Band (±2σ)', t: 'bool' },
    { k: 'sd3', label: '3. Band (±3σ)', t: 'bool' },
    { k: 'band', label: 'Band (× Standardabweichung, 0 = aus)', t: 'num', min: 0, max: 5, step: 0.01 },
    { k: 'bandOpacity', label: 'Deckkraft Band', t: 'num', min: 0, max: 1, step: 0.02 },
    { k: 'dotted', label: 'Linien gepunktet', t: 'bool' },
    { k: 'labels', label: 'Beschriftung rechts (7D, 90D …)', t: 'bool' },
    { k: 'axis', label: 'Preis-Labels an der Achse', t: 'bool' },
    { k: 'table', label: 'Z-Score-Tabelle', t: 'bool' },
    { k: 'color', label: 'Farbe', t: 'color' },
    { k: 'width', label: 'Linienbreite', t: 'int', min: 1, max: 5 },
  ],
  windows(s) { return RV_SLOTS.filter(i => s['w' + i] && s['d' + i] >= 1).map(i => ({ slot: i, days: s['d' + i], res: s.resMode === 'auto' ? autoResolution(s['d' + i], s.maxBars) : vinceRes(s['d' + i]) })); },
  title(s, c) {
    const res = s.resMode === 'auto' ? `(${s.maxBars} bars)` : '(' + this.windows(s).map(w => w.res).join('/') + ')';
    const feed = s.feed === 'agg' ? ' · Binance + Coinbase + Bybit' : (s.feed && (!c || s.feed !== c.marketId) ? ' · ' + feedName(s.feed) + (c && !c.feedOk(s.feed) ? ' n. v. → Chart' : '') : '');
    return `RVWAP ${s.source.toUpperCase()} ${res} ${this.windows(s).map(w => w.days).join(' ')}${feed}`;
  },
  needs(s, c) {
    const first = c.bars.length ? c.bars[0].t : c.now;
    const feeds = rvFeeds(s, c) || [undefined];
    return this.windows(s).flatMap(w => feeds.map(market => ({ tf: w.res, from: first - w.days * DAY - tfMs(w.res) * 2, market })));
  },
  compute(s, c) {
    const wins = [];
    const feeds = rvFeeds(s, c);
    for (const w of this.windows(s)) {
      // mehrere Börsen: alle Kerzen nach Zeit zusammenlegen – Summen aus Preis × Volumen über alle Börsen (wie aggregiertes Volumen)
      let bars = null;
      if (feeds && feeds.length > 1) {
        const all = [];
        for (const m of feeds) { const st = c.storeOf(m, w.res); if (st && st.bars.length) for (const b of st.bars) all.push(b); }
        all.sort((a, b) => a.t - b.t);
        bars = all;
      } else {
        const st = feeds ? c.storeOf(feeds[0], w.res) : c.store(w.res);
        bars = st ? st.bars : null;
      }
      if (!bars || !bars.length) continue;
      const resMs = tfMs(w.res);
      const vals = s.sessionAligned
        ? sessionAlignedRolling(bars, w.days, s.source, c.offset, w.res)
        : rollingVwap(bars, w.days * DAY, s.source, resMs);
      const pr = projectToChart(c.bars, c.tf, bars, w.res, vals);
      const vNow = vals.vwap[vals.vwap.length - 1], sNow = vals.sd[vals.sd.length - 1];
      const price = feeds && feeds.length === 1 ? bars[bars.length - 1].c : (c.bars.length ? c.bars[c.bars.length - 1].c : NaN);
      const ok = vals.full[vals.full.length - 1];
      wins.push({ label: w.days + 'D', days: w.days, res: w.res, vwap: pr.vwap, sd: pr.sd, now: ok ? vNow : NaN, z: ok && sNow > 0 ? (price - vNow) / sNow : NaN });
    }
    return { wins };
  },
  values(s, d, i) { return d.wins.map(w => ({ v: w.vwap[i], color: s.color, label: w.label })); },
  draw(s, d, sc, c) {
    const last = c.bars.length - 1;
    for (const w of d.wins) {
      if (s.band > 0) {
        const b = bandArrays(w.vwap, w.sd, s.band);
        sc.fill(b.up, b.dn, { color: rgba(s.color, s.bandOpacity) });
      }
      for (const m of [1, 2, 3]) {
        if (!s['sd' + m]) continue;
        const b = bandArrays(w.vwap, w.sd, m);
        sc.line(b.up, { color: rgba(s.color, m === 1 ? 0.8 : m === 2 ? 0.6 : 0.45), width: 1, dash: 'dashed', label: s.labels ? `${w.label} +${m}σ` : null, name: `${w.label} +${m}σ` });
        sc.line(b.dn, { color: rgba(s.color, m === 1 ? 0.8 : m === 2 ? 0.6 : 0.45), width: 1, dash: 'dashed', label: s.labels ? `${w.label} −${m}σ` : null, name: `${w.label} −${m}σ` });
      }
      sc.line(w.vwap, { color: s.color, width: s.width, dash: s.dotted ? 'dotted' : null, label: s.labels ? w.label : null, name: w.label });
      if (s.axis) sc.axisLabel(w.vwap[last], null, c.theme.dark ? '#4a4d57' : '#9598a1', '#fff');
    }
  },
};

// ============================================================================ TQI: High Volume Bars
const HVB_TF = [['chart', 'Chart-Zeiteinheit (wie TradingView)'], [1, '1 Min.'], [3, '3 Min.'], [5, '5 Min.'], [15, '15 Min.'], [30, '30 Min.'], [60, '1 Std.'], [240, '4 Std.']];
/** Level einer High Volume Bar nach rechts verfolgen: Ende bei der ersten Berührung (optional erst, nachdem der Preis
 *  das Level verlassen hat), sonst nach maxAge Kerzen entfernen. Gibt { end: Zeit | null, gone: bool } zurück. */
function hvbTrack(bars, i0, lo, hi, { touchLeft, maxAge, remove }) {
  let left = !touchLeft;
  for (let j = i0 + 1; j < bars.length; j++) {
    const b = bars[j], inside = b.l <= hi && b.h >= lo;
    if (!left) { if (!inside) left = true; continue; }
    if (inside) return { end: b.t, gone: false };
  }
  return { end: null, gone: remove && bars.length - 1 - i0 > maxAge };
}
const hvb = {
  type: 'hvb', name: 'High Volume Bars', cat: 'tqi', pane: 'main', multi: true,
  desc: 'Wie „High Volume Bars w3v“ in TradingView: Kerzen mit Volumen-Z-Score ≥ 2,5 über 144 Kerzen werden eingefärbt (steigend blau, fallend rosa). POC und Value Area der Kerze aus 1-Minuten-Daten; die Level laufen nach rechts, bis der Preis sie berührt.',
  defaults: {
    tfMin: 'chart', threshold: 2.5, length: 144, confirm: false, startOn: false, startDate: '2024-12-01', startTime: '02:00',
    mark: true, bull: '#90bff9', bear: '#faa1a4',
    pocLine: true, pocColor: '#00bcd4', pocStyle: 'dotted', pocWidth: 1, vaLines: false, vahColor: '#5d606b', valColor: '#5d606b',
    vaFill: true, vaColor: '#787b8633', vaPct: 68, removeOn: true, pocLife: 200, vaLife: 200,
    deltaShow: 'off', deltaPos: '#089981', deltaNeg: '#f23645', deltaSize: 'small',
    alerts: false, alertWhen: 'close',
    profile: '1m', rows: 100, maxActive: 100, touchLeft: true,
  },
  schema: [
    { sec: '1 · Signal' },
    { k: 'threshold', label: 'Volumen-Schwelle (Z-Score)', t: 'num', min: 0, max: 100, step: 0.1 },
    { k: 'length', label: 'Vergleich mit letzten N Kerzen', t: 'int', min: 2, max: 5000 },
    { k: 'confirm', label: 'Signal erst nach Kerzenschluss', t: 'bool' },
    { k: 'startOn', label: 'Erst ab Datum', t: 'bool' },
    { k: 'startDate', label: 'Datum', t: 'date', offIf: ['startOn', false] },
    { k: 'startTime', label: 'Uhrzeit (z. B. 02:00)', t: 'text', offIf: ['startOn', false] },
    { k: 'mark', label: 'Kerzen färben', t: 'bool' },
    { k: 'bull', label: 'Steigende Kerze', t: 'color', offIf: ['mark', false] },
    { k: 'bear', label: 'Fallende Kerze', t: 'color', offIf: ['mark', false] },
    { k: 'tfMin', label: 'Zeiteinheit', t: 'select', opts: HVB_TF },
    { sec: '2 · Level' },
    { k: 'pocLine', label: 'POC', t: 'bool', color: 'pocColor' },
    { k: 'pocStyle', label: 'POC Linienart', t: 'select', opts: [['dotted', 'gepunktet'], ['dashed', 'gestrichelt'], ['solid', 'durchgezogen']], offIf: ['pocLine', false] },
    { k: 'pocWidth', label: 'POC Linienbreite', t: 'int', min: 1, max: 4, offIf: ['pocLine', false] },
    { k: 'vaLines', label: 'VAH / VAL Linien', t: 'bool', color: 'vahColor' },
    { k: 'valColor', label: 'Farbe VAL', t: 'color', offIf: ['vaLines', false] },
    { k: 'vaFill', label: 'Value Area füllen', t: 'bool', color: 'vaColor' },
    { k: 'vaPct', label: 'Value Area %', t: 'num', min: 1, max: 100, step: 1 },
    { k: 'removeOn', label: 'Unberührte Level entfernen nach (Kerzen)', t: 'bool' },
    { k: 'pocLife', label: 'POC nach … Kerzen', t: 'int', min: 1, max: 100000, offIf: ['removeOn', false] },
    { k: 'vaLife', label: 'VA nach … Kerzen', t: 'int', min: 1, max: 100000, offIf: ['removeOn', false] },
    { sec: '3 · Geschätztes Delta' },
    { k: 'deltaShow', label: 'Anzeigen', t: 'select', opts: [['off', 'Aus'], ['label', 'Zahl an der Kerze']] },
    { k: 'deltaPos', label: 'Positiv', t: 'color', offIf: ['deltaShow', 'off'] },
    { k: 'deltaNeg', label: 'Negativ', t: 'color', offIf: ['deltaShow', 'off'] },
    { k: 'deltaSize', label: 'Schriftgröße', t: 'select', opts: [['small', 'klein'], ['normal', 'normal'], ['large', 'groß']], offIf: ['deltaShow', 'off'] },
    { sec: '4 · Alarme' },
    { k: 'alerts', label: 'Alarm bei neuer High Volume Bar', t: 'bool' },
    { k: 'alertWhen', label: 'Wann', t: 'select', opts: [['close', 'bei Kerzenschluss'], ['live', 'sofort (während der Kerze)']], offIf: ['alerts', false] },
    { sec: '5 · Erweitert' },
    { k: 'profile', label: 'Profil-Zeiteinheit', t: 'select', opts: [['1m', 'Automatisch (1 Min. bis 1-Std.-Kerzen)'], ['even', 'Kerze gleichmäßig verteilt']] },
    { k: 'rows', label: 'Profil-Zeilen', t: 'int', min: 5, max: 1000 },
    { k: 'maxActive', label: 'Max. aktive Level', t: 'int', min: 1, max: 1000 },
    { k: 'touchLeft', label: 'Berührung zählt erst, wenn der Preis das Level verlassen hat', t: 'bool' },
  ],
  bucketTf(s, c) { return !s.tfMin || s.tfMin === 'chart' ? (c?.tf || '15m') : (minutesToTf(+s.tfMin) || '15m'); },
  title(s) { return `High Volume Bars ${n2(s.threshold)} ${s.length}${s.tfMin && s.tfMin !== 'chart' ? ' · ' + s.tfMin + 'm' : ''}`; },
  needs(s, c) {
    const first = c.bars.length ? c.bars[0].t : c.now;
    const tf = this.bucketTf(s, c);
    const req = [];
    if (tf !== c.tf) req.push({ tf, from: first - (s.length + 4) * tfMs(tf) });
    if (s.profile === '1m') req.push({ tf: '1m', count: 240 });
    return req;
  },
  compute(s, c) {
    const tf = this.bucketTf(s, c);
    const bars = tf === c.tf ? c.bars : c.store(tf)?.bars;
    if (!bars || !bars.length) return { list: [] };
    const first = c.bars.length ? c.bars[0].t : 0;
    let start = -Infinity;
    if (s.startOn && s.startDate) { const t = new Date(`${s.startDate}T${/^\d{1,2}:\d{2}$/.test(s.startTime || '') ? s.startTime.padStart(5, '0') : '00:00'}`).getTime(); if (Number.isFinite(t)) start = t; }
    let list = detectHvb(bars, { length: s.length, threshold: s.threshold, confirm: s.confirm }).filter(h => h.t >= first && h.t >= start);
    list = list.slice(-s.maxActive);
    const bMs = tfMs(tf);
    for (const h of list) {
      let fine = null;
      // „Automatisch“ wie TradingView: 1 Minute bis 1-Std.-Kerzen, darüber gröber (weniger Daten)
      const ltf = bMs <= 3600e3 ? '1m' : bMs <= 4 * 3600e3 ? '5m' : bMs <= 86400e3 ? '30m' : '4h';
      if (s.profile === '1m') fine = bMs <= tfMs(ltf) ? [bars[h.i]] : c.fine(h.t, h.t + bMs, !h.finished, ltf);
      if (s.profile === 'even') fine = [{ t: h.t, o: h.o, h: h.h, l: h.l, c: h.c, v: h.v, bv: NaN }];
      h.prof = fine && fine.length ? hvbProfile(fine, h.l, h.h, { rows: s.rows, vaPct: s.vaPct }) : null;
      if (!h.prof) continue;
      // wie TradingView: Level laufen nach rechts bis zur ersten Berührung, unberührte verschwinden nach x Kerzen
      const o = { touchLeft: s.touchLeft !== false, remove: !!s.removeOn };
      h.poc = hvbTrack(bars, h.i, h.prof.poc, h.prof.poc, { ...o, maxAge: s.pocLife });
      h.va = hvbTrack(bars, h.i, h.prof.val, h.prof.vah, { ...o, maxAge: s.vaLife });
    }
    // Alarm bei neuer High Volume Bar (einmal je Kerze)
    const lastH = list[list.length - 1];
    if (s.alerts && lastH && (s.alertWhen === 'live' || lastH.finished) && lastH.t >= bars[bars.length - 2]?.t) c.hvbAlert?.(lastH, tf);
    return { list, tf };
  },
  draw(s, d, sc, c) {
    const fs = { small: 10, normal: 12, large: 14 }[s.deltaSize] || 10;
    for (const h of d.list) {
      if (s.mark) {
        // Kerzenkörper einfärben wie in TradingView (Rand und Docht bleiben); kleinere Chart-Zeiteinheit: alle Kerzen darin
        const i0 = c.idx(h.t);
        if (i0 != null) {
          const end = h.t + tfMs(d.tf);
          for (let i = i0; i < c.bars.length && (i === i0 || c.bars[i].t < end); i++) sc.barColor({ t: c.bars[i].t, color: h.bull ? s.bull : s.bear, prio: 2 });
        }
      }
      const p = h.prof;
      if (!p) continue;
      if (s.vaFill && !h.va?.gone) sc.box({ from: h.t, to: h.va?.end ?? null, top: p.vah, bottom: p.val, fill: rgba(s.vaColor) });
      if (s.vaLines && !h.va?.gone) {
        sc.level({ p: p.vah, from: h.t, to: h.va?.end ?? null, color: rgba(s.vahColor) });
        sc.level({ p: p.val, from: h.t, to: h.va?.end ?? null, color: rgba(s.valColor) });
      }
      if (s.pocLine && !h.poc?.gone) sc.level({ p: p.poc, from: h.t, to: h.poc?.end ?? null, color: rgba(s.pocColor), width: s.pocWidth || 1, dash: s.pocStyle === 'solid' ? null : (s.pocStyle || 'dotted') });
      if (s.deltaShow === 'label' && Number.isFinite(p.delta)) sc.mark({ t: h.t, p: p.delta >= 0 ? h.h : h.l, shape: 'text', below: p.delta < 0, text: (p.delta >= 0 ? '+' : '−') + fmtShort(Math.abs(p.delta)), color: p.delta >= 0 ? s.deltaPos : s.deltaNeg, fs });
    }
  },
};

// ============================================================================ TQI: VWAP-Level W M Q Y
const htfvwap = {
  type: 'htfvwap', name: 'VWAP-Level W / M / Q / Y', cat: 'tqi', pane: 'main', multi: true,
  desc: 'VWAP, VAH, VAL der laufenden und vorherigen Woche, Monat, Quartal, Jahr – dazu alle abgeschlossenen Quartale und Jahre ab einem Jahr – als kurze Marken rechts.',
  defaults: { w: false, pw: false, m: true, pm: true, q: true, pq: true, y: true, py: true, qs: true, qsFrom: 2024, ys: true, ysFrom: 2024, source: 'ohlc4', tickBars: 15, color: 'auto' },
  schema: [
    { sec: 'Level' },
    { k: 'w', label: 'Woche: VWAP / VAH / VAL', t: 'bool' }, { k: 'pw', label: 'Vorwoche', t: 'bool' },
    { k: 'm', label: 'Monat', t: 'bool' }, { k: 'pm', label: 'Vormonat', t: 'bool' },
    { k: 'q', label: 'Quartal', t: 'bool' }, { k: 'pq', label: 'Vorquartal', t: 'bool' },
    { k: 'y', label: 'Jahr', t: 'bool' }, { k: 'py', label: 'Vorjahr', t: 'bool' },
    { sec: 'Alle Quartale / Jahre' },
    { k: 'qs', label: 'Alle abgeschlossenen Quartale', t: 'bool' }, { k: 'qsFrom', label: 'Quartale ab Jahr', t: 'int', min: 2017, max: 2100 },
    { k: 'ys', label: 'Alle abgeschlossenen Jahre', t: 'bool' }, { k: 'ysFrom', label: 'Jahre ab Jahr', t: 'int', min: 2017, max: 2100 },
    { sec: 'Darstellung' },
    { k: 'source', label: 'Quelle', t: 'select', opts: SRC },
    { k: 'tickBars', label: 'Länge der Markierung (Kerzen)', t: 'int', min: 1, max: 500 },
    { k: 'color', label: 'Farbe (auto = Thema)', t: 'color', auto: true },
  ],
  title(s) { return 'VWAP-Level ' + ['w', 'm', 'q', 'y'].filter(k => s[k] || s['p' + k] || s[k + 's']).map(k => k.toUpperCase()).join(' '); },
  needs(s, c) {
    const req = [];
    if (s.w || s.pw || s.m || s.pm) req.push({ tf: '30m', from: periodPrev(periodStart(c.now, 'month'), 'month') });
    if (s.q || s.pq || s.y || s.py || s.qs || s.ys) {
      let from = periodPrev(periodStart(c.now, 'year'), 'year');
      if (s.qs) from = Math.min(from, Date.UTC(s.qsFrom, 0, 1));
      if (s.ys) from = Math.min(from, Date.UTC(s.ysFrom, 0, 1));
      req.push({ tf: '4h', from });
    }
    return req;
  },
  compute(s, c) {
    const out = [];
    const add = (bars, kind, key) => {
      if (!bars || !bars.length) return;
      const r = periodSummary(bars, { period: kind, source: s.source, offset: c.offset, allowPartial: false });
      if (s[key] && r.cur) out.push({ name: key, ...r.cur });
      if (s['p' + key] && r.prev) out.push({ name: 'p' + key, ...r.prev });
    };
    const m30 = c.store('30m')?.bars, h4 = c.store('4h')?.bars;
    add(m30, 'week', 'w'); add(m30, 'month', 'm'); add(h4, 'quarter', 'q'); add(h4, 'year', 'y');
    // alle abgeschlossenen Quartale / Jahre ab Jahr X (das letzte nicht doppelt, wenn „Vorquartal“ / „Vorjahr“ an ist)
    for (const [on, kind, fromY, dup] of [[s.qs, 'quarter', s.qsFrom, s.pq], [s.ys, 'year', s.ysFrom, s.py]]) {
      if (!on || !h4 || !h4.length) continue;
      const r = anchoredVwap(h4, { period: kind, source: s.source, offset: c.offset, allowPartial: false });
      const t0 = Date.UTC(fromY, 0, 1) + c.offset, last = r.prev.length ? r.prev[r.prev.length - 1].start : null;
      for (const x of r.prev) if (x.start >= t0 && !(dup && x.start === last)) out.push({ name: periodLabel(x.start - c.offset, kind) + ' ', vwap: x.vwap, sd: x.sd });
    }
    return { out };
  },
  draw(s, d, sc, c) {
    const col = s.color === 'auto' ? c.theme.levelText : s.color;
    const last = c.bars.length - 1;
    for (const x of d.out) {
      const from = c.bars[Math.max(0, last - s.tickBars)]?.t;
      for (const [nm, p] of [['VWAP', x.vwap], ['VAH', x.vwap + x.sd], ['VAL', x.vwap - x.sd]]) {
        sc.level({ p, from, ext: s.tickBars + 2, color: rgba(col, 0.9), width: nm === 'VWAP' ? 2 : 1, label: x.name + nm, lc: col });
      }
    }
  },
};

const periodLabel = (t, kind) => { const d = new Date(t); const y = d.getUTCFullYear(); return kind === 'quarter' ? 'Q' + (Math.floor(d.getUTCMonth() / 3) + 1) + ' ' + String(y).slice(2) : String(y); };
// ============================================================================ TQI: Value Areas (01–04)
const wkRange = (s) => { const a = Math.max(1, Math.min(52, Math.round(Math.min(s.wkFrom, s.wkTo)) || 1)), b = Math.max(1, Math.min(52, Math.round(Math.max(s.wkFrom, s.wkTo)) || 1)); return [a, b]; };
const va = {
  type: 'va', name: 'Value Areas & Composites', cat: 'tqi', pane: 'main', multi: true,
  desc: 'VAH / VAL (und POC) von Vortag, 3 Tagen, 7 Tagen, Vorwoche, 2 Wochen, diesem Monat, Vormonat, Wochen-Composites (1–10 Wochen), Quartalen und Jahren, eigene Composites und einzelne Vortage.',
  defaults: { pd: true, d3: true, d7: true, pw: true, w2: true, pm: true, poc: false, basis: 'vol', pct: 68, step: 2, wk: true, wkFrom: 1, wkTo: 10, wkColor: INK2, cm: true, qs: true, qsFrom: 2024, ys: true, ysFrom: 2024, qyColor: INK, comp1: true, comp1Days: 28, comp2: true, comp2Days: 56, range: false, rangeFrom: '2026-10-01', rangeTo: '2026-10-10', days: false, daysCount: 3, daysPoc: true, fill: 0, lineColor: 'auto', textColor: INK, periodColor: INK, compColor: INK2, rangeColor: INK2 },
  schema: [
    { sec: 'Value Areas' },
    { k: 'pd', label: 'pd (Vortag)', t: 'bool' }, { k: 'd3', label: '3d (letzte 3 Tage)', t: 'bool' }, { k: 'd7', label: '7d (letzte 7 Tage)', t: 'bool' },
    { k: 'pw', label: 'pw (Vorwoche)', t: 'bool' }, { k: 'w2', label: '2w (letzte 2 Wochen)', t: 'bool' }, { k: 'pm', label: 'pm (Vormonat)', t: 'bool' },
    { k: 'poc', label: 'POC der Value Areas zeigen', t: 'bool' },
    { k: 'basis', label: 'Berechnung aus', t: 'select', opts: [['vol', 'Volumen'], ['tpo', 'TPO'], ['both', 'beides']] },
    { k: 'pct', label: 'Value Area (%)', t: 'int', min: 50, max: 95 },
    { k: 'step', label: 'Stufen pro Schritt (ATAS-Methode = 2)', t: 'int', min: 1, max: 10 },
    { sec: 'Wochen-Composites' },
    { k: 'wk', label: 'Wochen-Composites anzeigen (je N abgeschlossene Wochen)', t: 'bool' },
    { k: 'wkFrom', label: 'Von (Wochen)', t: 'int', min: 1, max: 52 }, { k: 'wkTo', label: 'Bis (Wochen)', t: 'int', min: 1, max: 52 },
    { k: 'wkColor', label: 'Textfarbe Wochen-Composites', t: 'color' },
    { sec: 'Monat, Quartale, Jahre' },
    { k: 'cm', label: 'cm (dieser Monat, laufend)', t: 'bool' },
    { k: 'qs', label: 'Quartals-Composites (inkl. laufendem Quartal)', t: 'bool' }, { k: 'qsFrom', label: 'Quartale ab Jahr', t: 'int', min: 2017, max: 2100 },
    { k: 'ys', label: 'Jahres-Composites (inkl. laufendem Jahr)', t: 'bool' }, { k: 'ysFrom', label: 'Jahre ab Jahr', t: 'int', min: 2017, max: 2100 },
    { k: 'qyColor', label: 'Textfarbe Quartale / Jahre', t: 'color' },
    { sec: 'Eigene Composites' },
    { k: 'comp1', label: 'Composite 1 anzeigen', t: 'bool' }, { k: 'comp1Days', label: 'Composite 1: Tage', t: 'int', min: 2, max: 365 },
    { k: 'comp2', label: 'Composite 2 anzeigen', t: 'bool' }, { k: 'comp2Days', label: 'Composite 2: Tage', t: 'int', min: 2, max: 365 },
    { sec: 'Composite mit festem Datum' },
    { k: 'range', label: 'Datums-Composite anzeigen', t: 'bool' },
    { k: 'rangeFrom', label: 'Von (Datum)', t: 'date' }, { k: 'rangeTo', label: 'Bis (inklusive)', t: 'date' },
    { sec: 'Vortage einzeln' },
    { k: 'days', label: 'VAH / VAL / VPOC der letzten Tage', t: 'bool' },
    { k: 'daysCount', label: 'Anzahl Tage', t: 'int', min: 1, max: 30 },
    { k: 'daysPoc', label: 'VPOC zeigen', t: 'bool' },
    { sec: 'Farben' },
    { k: 'fill', label: 'Value Area als Fläche (Deckkraft, 0 = aus)', t: 'num', min: 0, max: 1, step: 0.02 },
    { k: 'lineColor', label: 'Linienfarbe (auto = Thema)', t: 'color', auto: true },
    { k: 'textColor', label: 'Textfarbe (pd, 3d, 7d, 2w)', t: 'color' },
    { k: 'periodColor', label: 'Textfarbe (pw, pm)', t: 'color' },
    { k: 'compColor', label: 'Textfarbe Composites', t: 'color' },
    { k: 'rangeColor', label: 'Textfarbe Datums-Composite', t: 'color' },
  ],
  title(s) { const [wa, wb] = wkRange(s), cov = (k) => s.wk && wa <= k && k <= wb; return 'Value Areas ' + [['pd', 'pd'], ['d3', '3d'], ['d7', '7d'], ['pw', 'pw', 1], ['w2', '2w', 2], ['pm', 'pm']].filter(([k, , w]) => s[k] && !(w && cov(w))).map(([, l]) => l).join(' ') + (s.cm ? ' cm' : '') + (s.wk ? ' · ' + wkRange(s).join('–') + 'w' : '') + (s.qs ? ' · Q' : '') + (s.ys ? ' · Y' : '') + (s.comp1 || s.comp2 ? ' · Comp' : ''); },
  needs(s, c) {
    const today = periodStart(c.now, 'day', c.offset);
    let from = today - 8 * DAY;
    if (s.w2 || s.pw) from = Math.min(from, periodStart(c.now, 'week', c.offset) - 14 * DAY);
    if (s.wk) from = Math.min(from, periodStart(c.now, 'week', c.offset) - (wkRange(s)[1] * 7 + 1) * DAY);
    if (s.cm) from = Math.min(from, periodStart(c.now, 'month', c.offset) - DAY);
    if (s.qs) from = Math.min(from, Date.UTC(s.qsFrom, 0, 1) + c.offset - DAY);
    if (s.ys) from = Math.min(from, Date.UTC(s.ysFrom, 0, 1) + c.offset - DAY);
    if (s.pm) from = Math.min(from, periodPrev(periodStart(c.now, 'month', c.offset), 'month', c.offset));
    if (s.comp1) from = Math.min(from, today - (s.comp1Days + 1) * DAY);
    if (s.comp2) from = Math.min(from, today - (s.comp2Days + 1) * DAY);
    if (s.days) from = Math.min(from, today - (s.daysCount + 1) * DAY);
    if (s.range) { const t = Date.parse(s.rangeFrom + 'T00:00:00Z'); if (Number.isFinite(t)) from = Math.min(from, t); }
    return [{ tf: '30m', from }, { tf: '1D', count: 60 }];
  },
  compute(s, c) {
    const days = c.profiles();
    if (!days) return { sets: [], single: [], today: periodStart(c.now, 'day', c.offset) };
    const today = periodStart(c.now, 'day', c.offset);
    const done = days.filter(d => d.complete && d.end <= today);
    const sets = [];
    const bases = s.basis === 'both' ? ['vol', 'tpo'] : [s.basis];
    const add = (key, label, list, color) => {
      if (!list.length) return;
      const p = list.length === 1 ? list[0] : mergeProfiles(list);
      for (const b of bases) {
        const lv = profileLevels(p, { basis: b, pct: s.pct, step: s.step });
        if (lv) sets.push({ key, label: label + (b === 'tpo' && s.basis === 'both' ? ' (tpo)' : ''), color, ...lv });
      }
    };
    const week = periodStart(c.now, 'week', c.offset), month = periodStart(c.now, 'month', c.offset);
    if (s.pd) add('pd', 'pd', done.slice(-1), s.textColor);
    if (s.d3) add('3d', '3d', done.slice(-3), s.textColor);
    if (s.d7) add('7d', '7d', done.slice(-7), s.textColor);
    const [wa, wb] = wkRange(s), inWk = (k) => s.wk && wa <= k && k <= wb;   // doppelte Linien vermeiden
    if (s.pw && !inWk(1)) add('pw', 'pw', done.filter(d => d.start >= week - 7 * DAY && d.start < week), s.periodColor);
    if (s.w2 && !inWk(2)) add('2w', '2w', done.filter(d => d.start >= week - 14 * DAY && d.start < week), s.textColor);
    const first = days.length ? days[0].start : Infinity;   // erster Tag mit Daten: unvollständige Zeiträume weglassen
    if (s.wk) for (let k = wa; k <= wb; k++) { const ws = week - k * 7 * DAY; if (first <= ws + DAY) add('w' + k, k + 'w', done.filter(d => d.start >= ws && d.start < week), s.wkColor); }
    if (s.pm) { const pm = periodPrev(month, 'month', c.offset); add('pm', 'pm', done.filter(d => d.start >= pm && d.start < month), s.periodColor); }
    if (s.cm) add('cm', 'cm', done.filter(d => d.start >= month), s.periodColor);
    // Quartale / Jahre: nur wenn die Daten den ganzen Zeitraum abdecken (sonst wäre das Profil unvollständig)
    for (const [on, kind, fromY] of [[s.qs, 'quarter', s.qsFrom], [s.ys, 'year', s.ysFrom]]) {
      if (!on) continue;
      const cur = periodStart(c.now, kind, c.offset);
      for (let ps = periodStart(Date.UTC(fromY, 0, 1) + c.offset, kind, c.offset); ps <= cur; ps = periodNext(ps, kind, c.offset)) {
        if (first > ps + DAY) continue;
        const pe = periodNext(ps, kind, c.offset);
        add(kind[0] + ps, periodLabel(ps - c.offset, kind), done.filter(d => d.start >= ps && d.start < pe), s.qyColor);
      }
    }
    if (s.comp1) add('c1', s.comp1Days + 'd comp', done.slice(-s.comp1Days), s.compColor);
    if (s.comp2) add('c2', s.comp2Days + 'd comp', done.slice(-s.comp2Days), s.compColor);
    if (s.range) {
      const a = Date.parse(s.rangeFrom + 'T00:00:00Z'), b = Date.parse(s.rangeTo + 'T00:00:00Z');
      if (Number.isFinite(a) && Number.isFinite(b)) add('rg', 'range', days.filter(d => d.start >= a && d.start <= b && d.complete), s.rangeColor);
    }
    const single = [];
    if (s.days) for (const d of done.slice(-s.daysCount)) { const lv = profileLevels(d, { basis: s.basis === 'tpo' ? 'tpo' : 'vol', pct: s.pct, step: s.step }); if (lv) single.push({ day: d.start, ...lv }); }
    return { sets, single, today };
  },
  draw(s, d, sc, c) {
    const line = s.lineColor === 'auto' ? c.theme.levelLine : s.lineColor;
    for (const x of d.sets) {
      if (s.fill > 0) sc.box({ from: d.today, top: x.vah, bottom: x.val, fill: rgba(x.color, s.fill) });
      sc.level({ p: x.vah, from: d.today, color: line, label: x.label + ' VAH', lc: x.color });
      sc.level({ p: x.val, from: d.today, color: line, label: x.label + ' VAL', lc: x.color });
      if (s.poc) sc.level({ p: x.poc, from: d.today, color: line, dash: 'dashed', label: x.label + ' POC', lc: x.color });
    }
    for (const x of d.single) {
      const lb = fmtDayLabel(x.day);
      sc.level({ p: x.vah, from: x.day, color: c.theme.levelDim, label: 'VAH ' + lb, lc: c.theme.levelDimText });
      sc.level({ p: x.val, from: x.day, color: c.theme.levelDim, label: 'VAL ' + lb, lc: c.theme.levelDimText });
      if (s.daysPoc) sc.level({ p: x.poc, from: x.day, color: c.theme.levelDim, dash: 'dashed', label: 'VPOC ' + lb, lc: c.theme.levelDimText });
    }
  },
};

// ============================================================================ TQI: Naked Levels (05–10)
const naked = {
  type: 'naked', name: 'Naked Levels (POC, UFA, Singles, Tails)', cat: 'tqi', pane: 'main',
  desc: 'Unberührte POCs, Unfinished Auctions, Single Prints und Tails aus dem 30-Min-Market-Profile. Ein Level zählt nur, solange es nicht berührt wurde.',
  defaults: { poc: true, pocBasis: 'vol', ufa: true, ufaMin: 2, singles: true, minSingle: 3, tails: true, minTail: 3, zoneEnd: 'touch', zoneTouched: 'end', touchClose: 'session', touchedDashed: true, tol: 0, history: false, maxHistory: 300, lookback: 60, labelDate: true, rows: 0, pocColor: POC, ufaColor: 'auto', singleColor: INK2, sellTail: INK, buyTail: INK2, boxOpacity: 0.14 },
  schema: [
    { sec: 'Naked POC' },
    { k: 'poc', label: 'Naked POC anzeigen', t: 'bool' },
    { k: 'pocBasis', label: 'POC aus', t: 'select', opts: [['vol', 'Volumen'], ['tpo', 'TPO'], ['both', 'beides']] },
    { k: 'pocColor', label: 'Farbe', t: 'color' },
    { sec: 'Naked UFA (Unfinished Auction)' },
    { k: 'ufa', label: 'Naked UFA anzeigen', t: 'bool' },
    { k: 'ufaMin', label: 'Min. TPOs am Extrem', t: 'int', min: 2, max: 50 },
    { k: 'ufaColor', label: 'Farbe (auto = Thema)', t: 'color', auto: true },
    { sec: 'Single Prints' },
    { k: 'singles', label: 'Single Prints anzeigen', t: 'bool' },
    { k: 'minSingle', label: 'Min. Zeilen', t: 'int', min: 1, max: 1000 },
    { k: 'singleColor', label: 'Farbe', t: 'color' },
    { sec: 'Tails' },
    { k: 'tails', label: 'Tails anzeigen', t: 'bool' },
    { k: 'minTail', label: 'Min. Zeilen', t: 'int', min: 1, max: 1000 },
    { k: 'sellTail', label: 'Farbe Selling Tail (oben)', t: 'color' },
    { k: 'buyTail', label: 'Farbe Buying Tail (unten)', t: 'color' },
    { sec: 'Berührte Level' },
    { k: 'zoneEnd', label: 'Singles/Tails gelten als erledigt bei', t: 'select', opts: [['touch', 'Berührung'], ['fill', 'komplett gefüllt']] },
    { k: 'zoneTouched', label: 'Berührte Singles/Tails', t: 'select', opts: [['end', 'bis zur ersten Berührung zeichnen, dann schließen'], ['hide', 'ausblenden'], ['extend', 'bis Session-Ende weiterlaufen lassen']] },
    { k: 'touchClose', label: 'Berührte Level schließen', t: 'select', opts: [['session', 'nach Session-Ende'], ['now', 'sofort']] },
    { k: 'touchedDashed', label: 'Berührte Level gestrichelt', t: 'bool' },
    { k: 'tol', label: 'Gilt als berührt ab Abstand (Preis)', t: 'num', min: 0, max: 100000, step: 0.1 },
    { k: 'history', label: 'Geschlossene Level im Verlauf stehen lassen', t: 'bool' },
    { k: 'maxHistory', label: 'Max. geschlossene Level', t: 'int', min: 0, max: 5000 },
    { sec: 'Allgemein' },
    { k: 'lookback', label: 'Historie (Tage)', t: 'int', min: 5, max: 365 },
    { k: 'labelDate', label: 'Datum in der Beschriftung', t: 'bool' },
    { k: 'boxOpacity', label: 'Box-Deckkraft', t: 'num', min: 0, max: 1, step: 0.02 },
  ],
  title(s) { return 'Naked ' + [['poc', 'POC'], ['ufa', 'UFA'], ['singles', 'Singles'], ['tails', 'Tails']].filter(([k]) => s[k]).map(([, l]) => l).join(' '); },
  needs(s, c) { return [{ tf: '30m', from: c.sessStart(c.now) - (s.lookback + 1) * DAY }, { tf: '1D', count: 60 }]; },
  compute(s, c) {
    const days = c.profiles(s.rows);
    if (!days) return { items: [] };
    const m30 = c.store('30m').bars;
    const minStart = c.sessStart(c.now) - s.lookback * DAY;
    const items = [];
    // Berührung im Chart genauer als die 30-Min.-Kerze (bei kleinerer Zeiteinheit)
    const refine = (tt, lo, hi) => {
      if (tt == null || s.zoneEnd === 'fill' || !(c.tfMs < 30 * MIN)) return tt;
      for (let i = lowerBound(c.bars, tt); i < c.bars.length && c.bars[i].t < tt + 30 * MIN; i++) { const b = c.bars[i]; if (b.l <= hi + s.tol && b.h >= lo - s.tol) return b.t; }
      return tt;
    };
    const status = (touchedAt) => {
      if (touchedAt == null) return 'open';
      if (s.touchClose === 'session') {
        const x = c.sess.last(touchedAt);
        const end = x ? x[1] : periodStart(touchedAt, 'day', c.offset) + DAY;
        return c.now < end ? 'touched' : 'closed';
      }
      return 'closed';
    };
    for (const d of days) {
      if (!d.complete || d.end > c.now || d.start < minStart) continue;
      const lb = s.labelDate ? ' ' + fmtDayLabel(d.day ?? d.start) : '';
      if (s.poc) {
        const bases = s.pocBasis === 'both' ? ['vol', 'tpo'] : [s.pocBasis];
        for (const b of bases) {
          const lv = profileLevels(d, { basis: b, pct: 68, step: c.vaStep || 2 });
          if (!lv) continue;
          const tt = firstTouch(m30, d.end, lv.poc, lv.poc, { tol: s.tol });
          items.push({ kind: 'poc', p: lv.poc, from: d.start, touched: tt, st: status(tt), label: 'nPOC' + (s.pocBasis === 'both' && b === 'tpo' ? ' (tpo)' : '') + lb });
        }
      }
      if (s.ufa) {
        const u = findUfa(d, { minTpos: s.ufaMin });
        for (const [side, p] of [['high', u.high], ['low', u.low]]) {
          if (p == null) continue;
          const tt = firstTouch(m30, d.end, p, p, { tol: s.tol });
          items.push({ kind: 'ufa', p, from: d.start, touched: tt, st: status(tt), label: 'UFA ' + side + lb });
        }
      }
      if (s.singles || s.tails) {
        const z = findSingles(d, { minSingle: s.minSingle, minTail: s.minTail });
        const zones = [];
        if (s.singles) for (const x of z.singles) zones.push({ kind: 'single', ...x, label: 'Single Prints' + lb });
        if (s.tails && z.sellTail) zones.push({ kind: 'sellTail', ...z.sellTail, label: 'Selling Tail' + lb });
        if (s.tails && z.buyTail) zones.push({ kind: 'buyTail', ...z.buyTail, label: 'Buying Tail' + lb });
        for (const x of zones) {
          const tt = refine(firstTouch(m30, d.end, x.bottom, x.top, { tol: s.tol, mode: s.zoneEnd === 'fill' ? 'fill' : 'touch' }), x.bottom, x.top);
          // Standard: sofort geschlossen – die Box endet dort, wo der Preis sie zum ersten Mal berührt
          items.push({ ...x, from: d.start, touched: tt, st: tt != null && (s.zoneTouched || 'end') !== 'extend' ? 'closed' : status(tt) });
        }
      }
    }
    return { items };
  },
  draw(s, d, sc, c) {
    const ufaCol = s.ufaColor === 'auto' ? c.theme.ufa : s.ufaColor;
    const seen = (c._nkSeen ||= new Set()); // gleiche Zone nicht doppelt (Key Levels + Naked Levels)
    let hist = 0;
    for (let k = d.items.length - 1; k >= 0; k--) {
      const x = d.items[k];
      const zone = x.kind !== 'poc' && x.kind !== 'ufa';
      const key = x.kind + '|' + x.from + '|' + (zone ? x.top + '|' + x.bottom : x.p);
      if (seen.has(key)) continue;
      seen.add(key);
      const closed = x.st === 'closed';
      // berührte Singles/Tails: Box vom Entstehen bis zur ersten Berührung (ohne Namen), danach nichts mehr
      if (zone && closed && (s.zoneTouched || 'end') === 'end') {
        const col = x.kind === 'single' ? s.singleColor : x.kind === 'sellTail' ? s.sellTail : s.buyTail;
        sc.box({ from: x.from, to: x.touched, top: x.top, bottom: x.bottom, fill: rgba(col, s.boxOpacity * 0.75), stroke: null, label: null });
        continue;
      }
      if (closed) { if (!s.history || hist++ >= s.maxHistory) continue; }
      const dash = (x.st === 'touched' && s.touchedDashed) || closed ? 'dashed' : null;
      const to = closed ? x.touched : null;
      const alpha = closed ? 0.45 : 1;
      if (x.kind === 'poc' || x.kind === 'ufa') {
        const col = x.kind === 'poc' ? s.pocColor : ufaCol;
        sc.level({ p: x.p, from: x.from, to, color: col, dash, alpha, label: closed ? null : x.label, lc: col });
      } else {
        const col = x.kind === 'single' ? s.singleColor : x.kind === 'sellTail' ? s.sellTail : s.buyTail;
        sc.box({ from: x.from, to, top: x.top, bottom: x.bottom, fill: rgba(col, s.boxOpacity * (closed ? 0.5 : 1)), stroke: dash ? rgba(col, 0.7) : null, dash: 'dashed', label: closed ? null : x.label, lc: col });
      }
    }
  },
};

// ============================================================================ TQI: Volume Profile
const VP_PERIODS = [['day', 'Tag (Session)'], ['rth', 'RTH (09:30–16:00 New York)'], ['eth', 'Overnight (18:00–09:30 New York)'], ['week', 'Woche'], ['month', 'Monat'], ['visible', 'Sichtbarer Bereich (VPVR)']];
const VP_SPAN = { day: DAY, rth: DAY, eth: DAY, week: 7 * DAY, month: 31 * DAY };
const NY = 'America/New_York';
/** US-Sitzungen rückwärts (Mo–Fr): RTH 09:30–16:00 New York, Overnight 18:00 (Vortag) – 09:30. Nur begonnene. */
export function usSessions(now, count, kind) {
  const out = [];
  const loc = new Date(now + tzOffsetMs(NY, now));
  const y = loc.getUTCFullYear(), m = loc.getUTCMonth(), d = loc.getUTCDate();
  for (let k = 0; out.length < count && k < count * 3 + 7; k++) {
    const day = new Date(Date.UTC(y, m, d - k));
    const wd = day.getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const Y = day.getUTCFullYear(), M = day.getUTCMonth() + 1, D = day.getUTCDate();
    let s0, e0;
    if (kind === 'rth') { s0 = zonedTime(NY, Y, M, D, 9, 30); e0 = zonedTime(NY, Y, M, D, 16, 0); }
    else { const p = new Date(Date.UTC(Y, M - 1, D - 1)); s0 = zonedTime(NY, p.getUTCFullYear(), p.getUTCMonth() + 1, p.getUTCDate(), 18, 0); e0 = zonedTime(NY, Y, M, D, 9, 30); }
    if (s0 > now) continue;
    out.unshift([s0, e0]);
  }
  return out;
}
const vpInd = {
  type: 'vp', name: 'Volume Profile', cat: 'tqi', pane: 'main', multi: true,
  desc: 'Volumenprofil je Tag / Woche / Monat (Session Volume) oder für den sichtbaren Bereich (VPVR) – mit POC, Value Area, Kauf/Verkauf oder Delta je Preis.',
  defaults: { period: 'day', count: 7, mode: 'volume', rows: 0, rowsN: 80, vaPct: 70, width: 35, place: 'left', va: true, pocLine: true, extendPoc: true, vaLines: false, axis: true, source: 'auto', opacity: 0.45, color: '#9598a1', vaColor: '#5d606b', pocColor: POC, buyColor: INK2, sellColor: INK },
  schema: [
    { sec: 'Berechnung' },
    { k: 'period', label: 'Profil je', t: 'select', opts: VP_PERIODS },
    { k: 'count', label: 'Anzahl Profile (Tag/Woche/Monat)', t: 'int', min: 1, max: 60 },
    { k: 'rows', label: 'Zeilengröße in Preis (0 = automatisch)', t: 'num', min: 0, max: 1e6, step: 0.01 },
    { k: 'rowsN', label: 'Zeilen im sichtbaren Bereich (automatisch)', t: 'int', min: 10, max: 400 },
    { k: 'vaPct', label: 'Value Area (%)', t: 'int', min: 50, max: 95 },
    { k: 'source', label: 'Daten', t: 'select', opts: [['auto', 'automatisch (feinste sinnvolle)'], ['1m', '1 Min.'], ['5m', '5 Min.'], ['15m', '15 Min.'], ['30m', '30 Min.'], ['1h', '1 Std.'], ['chart', 'Chart-Kerzen']] },
    { sec: 'Darstellung' },
    { k: 'mode', label: 'Anzeige', t: 'select', opts: [['volume', 'Volumen'], ['bidask', 'Kauf / Verkauf'], ['delta', 'Delta']] },
    { k: 'width', label: 'Breite (% der Periode bzw. des Charts)', t: 'int', min: 5, max: 100 },
    { k: 'place', label: 'Ausrichtung', t: 'select', opts: [['left', 'links'], ['right', 'rechts']] },
    { k: 'va', label: 'Value Area farbig', t: 'bool' },
    { k: 'pocLine', label: 'POC-Linie', t: 'bool' },
    { k: 'extendPoc', label: 'Naked POC bis rechts verlängern', t: 'bool' },
    { k: 'vaLines', label: 'VAH / VAL Linien', t: 'bool' },
    { k: 'axis', label: 'Preis-Labels (aktuelles Profil)', t: 'bool' },
    { k: 'opacity', label: 'Deckkraft', t: 'num', min: 0.05, max: 1, step: 0.05 },
    { k: 'color', label: 'Farbe Volumen', t: 'color' },
    { k: 'vaColor', label: 'Farbe Value Area', t: 'color' },
    { k: 'pocColor', label: 'Farbe POC', t: 'color' },
    { k: 'buyColor', label: 'Farbe Kauf', t: 'color' },
    { k: 'sellColor', label: 'Farbe Verkauf', t: 'color' },
  ],
  title(s) {
    const m = { volume: '', bidask: ' Kauf/Verkauf', delta: ' Delta' }[s.mode];
    return s.period === 'visible' ? 'Volume Profile sichtbar' + m : `Volume Profile ${{ day: 'Session', rth: 'RTH', eth: 'Overnight', week: 'Woche', month: 'Monat' }[s.period]} ${s.count}${m}`;
  },
  srcTf(s, c) {
    if (s.source === 'chart' || s.period === 'visible') return c.tf;
    if (s.source !== 'auto') return s.source;
    const span = s.count * (VP_SPAN[s.period] || DAY);
    for (const tf of ['1m', '3m', '5m', '15m', '30m', '1h', '4h']) if (span / tfMs(tf) <= 8000) return tf;
    return '4h';
  },
  rs(s, c) {
    if (s.rows > 0) return s.rows;
    const base = c.rowSize();
    return s.period === 'week' ? niceStep(base * 2.5) : s.period === 'month' ? niceStep(base * 5) : base;
  },
  firstStart(s, c) {
    if (s.period === 'rth' || s.period === 'eth') { const w = usSessions(c.now, s.count, s.period); return w.length ? w[0][0] : c.now - DAY; }
    let t = periodStart(c.now, s.period, c.offset);
    for (let k = 1; k < s.count; k++) t = periodStart(t - 1, s.period, c.offset);
    return t;
  },
  needs(s, c) {
    if (s.period === 'visible') return [];
    return [{ tf: '1D', count: 60 }, { tf: this.srcTf(s, c), from: this.firstStart(s, c) }];
  },
  compute(s, c) {
    if (s.period === 'visible') return { dyn: true };
    const tf = this.srcTf(s, c);
    const bars = tf === c.tf ? c.bars : c.store(tf)?.bars;
    if (!bars || !bars.length) return { list: [] };
    const rs = this.rs(s, c);
    const list = s.period === 'rth' || s.period === 'eth'
      ? usSessions(c.now, s.count, s.period).map(([t0, t1]) => { const p = rangeProfile(bars, t0, t1, rs, { vaPct: s.vaPct }); return p ? { start: t0, end: t1, prof: p, live: c.now < t1 } : null; }).filter(Boolean)
      : sessionProfiles(bars, { period: s.period, offset: c.offset, count: s.count, rs, vaPct: s.vaPct, now: c.now });
    if (s.extendPoc) for (const x of list) x.naked = !x.live && firstTouch(bars, x.end, x.prof.poc, x.prof.poc) == null;
    return { list, tf };
  },
  draw(s, d, sc) {
    const o = s.opacity;
    const common = {
      mode: s.mode, place: s.place, va: s.va, widthFrac: s.width / 100,
      color: rgba(s.color, o), vaColor: rgba(s.vaColor, o), pocColor: rgba(s.pocColor, Math.min(1, o + 0.4)),
      buyColor: rgba(s.buyColor, o), sellColor: rgba(s.sellColor, o), pocLine: s.pocLine, vaLines: s.vaLines, lineColor: rgba(s.vaColor, 0.85),
    };
    if (d.dyn) { sc.profile({ ...common, id: s, dyn: { rs: s.rows, rowsN: s.rowsN, vaPct: s.vaPct } }); return; }
    for (const x of d.list) sc.profile({ ...common, prof: x.prof, from: x.start, to: x.end, extendPoc: s.pocLine && x.naked });
    const cur = d.list[d.list.length - 1];
    if (s.axis && cur) {
      sc.axisLabel(cur.prof.poc, null, s.pocColor, '#fff');
      if (s.vaLines) { sc.axisLabel(cur.prof.vah, null, s.vaColor, '#fff'); sc.axisLabel(cur.prof.val, null, s.vaColor, '#fff'); }
    }
  },
};

// ============================================================================ TQI: TPO im Kerzenchart
const TPO_BLOCK_OPTS = [['5m', '5 Minuten'], ['15m', '15 Minuten'], ['30m', '30 Minuten (klassisch)'], ['1h', '60 Minuten']];
const tpoInd = {
  type: 'tpo', name: 'TPO (Market Profile)', cat: 'tqi', pane: 'main',
  desc: 'Market Profile je Tag direkt im Kerzenchart (TPO und Kerzen zusammen): Buchstaben oder Blöcke, POC, Value Area, Initial Balance, Single Prints.',
  defaults: { block: '30m', rows: 0, vaPct: 68, ibMin: 60, count: 2, display: 'letters', colors: 'mono', mono: 'auto', opacity: 0.8, width: 1, poc: true, pocColor: POC, va: true, vaColor: INK, vaFill: false, vaFillColor: INK2, vaFillOpacity: 0.06, lines: 'profile', names: true, axis: true, ib: false, ibColor: INK2, singles: false, singleColor: INK2, sticky: false },
  schema: [
    { sec: 'Profil' },
    { k: 'block', label: 'Zeit pro Buchstabe (TPO-Periode)', t: 'select', opts: TPO_BLOCK_OPTS },
    { k: 'rows', label: 'Tick-Größe (Zeilengröße in Preis, 0 = automatisch)', t: 'num', min: 0, max: 1e6, step: 0.01 },
    { k: 'vaPct', label: 'Value Area (%)', t: 'int', min: 50, max: 95 },
    { k: 'ibMin', label: 'Initial Balance (Minuten)', t: 'int', min: 5, max: 480 },
    { k: 'count', label: 'Anzahl Tage', t: 'int', min: 1, max: 30 },
    { sec: 'TPOs', tab: 'style' },
    { k: 'display', label: 'TPOs als', t: 'select', opts: [['letters', 'Buchstaben'], ['blocks', 'Blöcke'], ['auto', 'automatisch (Buchstaben beim Reinzoomen)']] },
    { k: 'colors', label: 'Farben', t: 'select', opts: [['mono', 'einfarbig (schwarz)'], ['gradient', 'Verlauf über den Tag']] },
    { k: 'mono', label: 'Farbe der Buchstaben (auto = schwarz bzw. hell im dunklen Design)', t: 'color', auto: true },
    { k: 'opacity', label: 'Deckkraft TPOs', t: 'num', min: 0.05, max: 1, step: 0.05 },
    { sec: 'Linien', tab: 'style' },
    { k: 'poc', label: 'POC', t: 'bool', color: 'pocColor' },
    { k: 'va', label: 'VAH / VAL', t: 'bool', color: 'vaColor' },
    { k: 'vaFill', label: 'Value Area hinterlegen', t: 'bool', color: 'vaFillColor' },
    { k: 'vaFillOpacity', label: 'Deckkraft Value Area', t: 'num', min: 0, max: 1, step: 0.02 },
    { k: 'width', label: 'Linienbreite', t: 'width' },
    { k: 'lines', label: 'Linien bis', t: 'select', opts: [['profile', 'Ende des Profils'], ['session', 'Ende des Tages']] },
    { k: 'names', label: 'Namen an den Linien (POC, VAH, VAL)', t: 'bool' },
    { k: 'axis', label: 'Preis-Labels an der Achse (heute)', t: 'bool' },
    { k: 'ib', label: 'Initial Balance (Balken links)', t: 'bool', color: 'ibColor' },
    { k: 'singles', label: 'Single Prints hervorheben', t: 'bool', color: 'singleColor' },
    { k: 'sticky', label: 'Profil am linken Rand festhalten beim Scrollen (sonst bleibt es an seinem Tag stehen)', t: 'bool' },
  ],
  title(s) { return `TPO ${s.block} · VA ${s.vaPct} %`; },
  needs(s, c) { return [{ tf: s.block, from: c.sess.back(c.now, s.count) - DAY }, { tf: '1D', count: 60 }]; },
  compute(s, c) {
    if (c.isTpo) return { sessions: [] };
    const bars = s.block === c.tf ? c.bars : c.store(s.block)?.bars;
    if (!bars || !bars.length) return { sessions: [] };
    const from = c.sess.back(c.now, s.count - 1);
    const sub = bars.slice(lowerBound(bars, from));
    const rs = s.rows > 0 ? s.rows : c.rowSize();
    const sessions = buildTpoSessions(sub, { rowSize: rs, sess: c.sess, blockMs: tfMs(s.block), vaPct: s.vaPct, ibMin: s.ibMin, step: c.vaStep });
    return { sessions: sessions.slice(-s.count), rs, blockMs: tfMs(s.block) };
  },
  values(s, d) {
    const cur = d.sessions?.[d.sessions.length - 1];
    if (!cur || cur.poc == null) return [];
    return [{ v: cur.poc, color: s.pocColor }, { v: cur.vah, color: s.vaColor }, { v: cur.val, color: s.vaColor }];
  },
  draw(s, d, sc) {
    if (!d.sessions.length) return;
    sc.tpo({ sessions: d.sessions, o: s, blockMs: d.blockMs });
    const cur = d.sessions[d.sessions.length - 1];
    if (s.axis && cur.poc != null) {
      if (s.poc) sc.axisLabel(cur.poc, null, s.pocColor, '#fff');
      if (s.va) { sc.axisLabel(cur.vah, null, s.vaColor, '#fff'); sc.axisLabel(cur.val, null, s.vaColor, '#fff'); }
    }
  },
};

// Level zeichnen: 'short' = kurze Marke rechts (übersichtlich), sonst ab Entstehung bis zum Rand
function drawLevel(sc, c, s, o) {
  const last = c.bars.length - 1;
  if (s.lines === 'short' && last >= 0) {
    const n = Math.min(18, last);
    sc.level({ ...o, from: c.bars[last - n].t, ext: n + 3 });
  } else sc.level(o);
}

// ============================================================================ TQI: Key Levels (nur das Wichtige)
/** VAH / VAL / POC über eine Zeitspanne: jede Kerze = eine TPO-Periode. */
function rangeLevels(bars, t0, t1, { rs, basis, pct, step = 2 }) {
  if (!bars || !bars.length) return null;
  const i0 = lowerBound(bars, t0), i1 = lowerBound(bars, t1) - 1;
  if (i1 < i0) return null;
  let lo = Infinity, hi = -Infinity;
  for (let i = i0; i <= i1; i++) { if (bars[i].l < lo) lo = bars[i].l; if (bars[i].h > hi) hi = bars[i].h; }
  const r0 = Math.floor(lo / rs), n = Math.floor(hi / rs) - r0 + 1;
  if (!(n > 0) || n > 50000) return null;
  const tpo = new Float64Array(n), vol = new Float64Array(n);
  for (let i = i0; i <= i1; i++) {
    const b = bars[i];
    const a = Math.floor(b.l / rs) - r0, z = Math.floor(b.h / rs) - r0;
    const per = b.v / (z - a + 1);
    for (let k = a; k <= z; k++) { tpo[k] += 1; vol[k] += per; }
  }
  return profileLevels({ rowLo: r0, tpo, vol, rowSize: rs }, { basis, pct, step });
}
const KL_TAG = { pd: 'Vortag', pw: 'Vorwoche', pq: 'Vorquartal', py: 'Vorjahr' };
const keylevels = {
  type: 'keylevels', name: 'Key Levels (TPO)', cat: 'tqi', pane: 'main',
  desc: 'Nur die wichtigen Level: Naked POC, Tails, Single Prints, VAH/VAL/POC vom Vortag (TPO), 52-Wochen-Tief sowie VAH/VAL/POC von Vorwoche, Vorquartal und Vorjahr.',
  defaults: {
    basis: 'tpo', pct: 68, npoc: true, tails: true, singles: true, minSingle: 3, minTail: 2, lookback: 20, tailEnd: 'end',
    pd: true, pw: true, pq: true, py: true, w52l: true, w52h: false, rows: 0,
    names: true, dates: true, axis: false, width: 1, pocDash: true, lines: 'full',
    pdColor: INK, pwColor: INK, pqColor: INK, pyColor: INK, pocColor: POC, npocColor: POC, w52Color: INK,
    singleColor: INK2, sellTail: INK, buyTail: INK2, boxOpacity: 0.12,
  },
  schema: [
    { sec: 'Level' },
    { k: 'npoc', label: 'Naked POC (nPOC)', t: 'bool', color: 'npocColor' },
    { k: 'tails', label: 'Tails (Buying / Selling Tail)', t: 'bool' },
    { k: 'singles', label: 'Single Prints', t: 'bool', color: 'singleColor' },
    { k: 'pd', label: 'Vortag VAH / VAL / POC', t: 'bool', color: 'pdColor' },
    { k: 'pw', label: 'Vorwoche VAH / VAL / POC', t: 'bool', color: 'pwColor' },
    { k: 'pq', label: 'Vorquartal VAH / VAL / POC', t: 'bool', color: 'pqColor' },
    { k: 'py', label: 'Vorjahr VAH / VAL / POC', t: 'bool', color: 'pyColor' },
    { k: 'w52l', label: '52-Wochen-Tief', t: 'bool', color: 'w52Color' },
    { k: 'w52h', label: '52-Wochen-Hoch', t: 'bool' },
    { sec: 'Berechnung' },
    { k: 'basis', label: 'VAH / VAL / POC aus', t: 'select', opts: [['tpo', 'TPO'], ['vol', 'Volumen']] },
    { k: 'pct', label: 'Value Area (%)', t: 'int', min: 50, max: 95 },
    { k: 'rows', label: 'Zeilengröße (Preis, 0 = wie TPO automatisch)', t: 'num', min: 0, max: 1e6, step: 0.01 },
    { k: 'lookback', label: 'nPOC / Singles / Tails: letzte Tage', t: 'int', min: 2, max: 120 },
    { k: 'minSingle', label: 'Single Prints: min. Zeilen', t: 'int', min: 1, max: 100 },
    { k: 'minTail', label: 'Tails: min. Zeilen', t: 'int', min: 1, max: 100 },
    { k: 'tailEnd', label: 'Berührte Singles / Tails', t: 'select', opts: [['end', 'bis zur ersten Berührung zeichnen, dann schließen'], ['hide', 'ausblenden'], ['extend', 'bis Session-Ende weiterlaufen lassen']] },
    { sec: 'Stil', tab: 'style' },
    { k: 'lines', label: 'Linien', t: 'select', opts: [['full', 'ab Entstehung bis zum Rand (durchgezogen)'], ['short', 'nur kurz rechts']] },
    { k: 'dates', label: 'Datum an den Namen (pdVAL 25.11.)', t: 'bool' },
    { k: 'width', label: 'Linienbreite', t: 'width' },
    { k: 'pocDash', label: 'POC gestrichelt', t: 'bool' },
    { k: 'pocColor', label: 'Farbe POC (pd, pw, pq, py)', t: 'color' },
    { k: 'names', label: 'Namen an den Linien (pdVAH, nPOC …)', t: 'bool' },
    { k: 'axis', label: 'Preis-Labels an der Achse', t: 'bool' },
    { k: 'sellTail', label: 'Farbe Selling Tail', t: 'color' },
    { k: 'buyTail', label: 'Farbe Buying Tail', t: 'color' },
    { k: 'boxOpacity', label: 'Deckkraft Singles / Tails', t: 'num', min: 0, max: 1, step: 0.02 },
  ],
  title(s) {
    const l = [];
    if (s.npoc) l.push('nPOC'); if (s.tails) l.push('Tails'); if (s.singles) l.push('Singles');
    for (const k of ['pd', 'pw', 'pq', 'py']) if (s[k]) l.push(k);
    if (s.w52l || s.w52h) l.push('52W');
    return 'Key Levels ' + l.join(' ');
  },
  nakedS(s) {
    return { ...naked.defaults, poc: s.npoc, pocBasis: s.basis, ufa: false, singles: s.singles, minSingle: s.minSingle, tails: s.tails, minTail: s.minTail, zoneTouched: s.tailEnd || 'end', lookback: s.lookback, labelDate: s.dates !== false, rows: s.rows, history: false, pocColor: s.npocColor, singleColor: s.singleColor, sellTail: s.sellTail, buyTail: s.buyTail, boxOpacity: s.boxOpacity };
  },
  needs(s, c) {
    const today = c.sessStart(c.now);
    const req = [{ tf: '30m', from: Math.min(today - (s.lookback + 1) * DAY, weekStart(c.now) - 9 * DAY) }, { tf: '1D', count: 400 }];
    if (s.pq) req.push({ tf: '1h', from: periodPrev(periodStart(c.now, 'quarter', c.offset), 'quarter', c.offset) });
    if (s.py) req.push({ tf: '4h', from: periodPrev(periodStart(c.now, 'year', c.offset), 'year', c.offset) });
    return req;
  },
  compute(s, c) {
    const out = { lines: [], naked: null, w52: null };
    const days = c.profiles(s.rows);
    const opt = { basis: s.basis, pct: s.pct, step: c.vaStep || 2 };
    if (days && s.pd) {
      const d = [...days].reverse().find(x => x.complete && x.end <= c.now);
      const lv = d && profileLevels(d, opt);
      if (lv) out.lines.push({ tag: 'pd', from: d.start, date: fmtDayLabel(d.day ?? d.start), ...lv });
    }
    if (days && s.pw) {
      const cur = c.sess.last(c.now);
      const ws = weekStart(cur ? cur[2] : c.now), pws = ws - 7 * DAY;
      const sel = days.filter(x => (x.day ?? x.start) >= pws && (x.day ?? x.start) < ws);
      const lv = sel.length && profileLevels(mergeProfiles(sel), opt);
      if (lv) out.lines.push({ tag: 'pw', from: sel[0].start, date: fmtDayLabel(pws), ...lv });
    }
    const base = s.rows > 0 ? s.rows : c.rowSize();
    if (s.pq) {
      const qs = periodStart(c.now, 'quarter', c.offset), pqs = periodPrev(qs, 'quarter', c.offset);
      const lv = rangeLevels(c.store('1h')?.bars, pqs, qs, { rs: niceStep(base * 4), basis: s.basis, pct: s.pct, step: opt.step });
      const d = new Date(pqs);
      if (lv) out.lines.push({ tag: 'pq', from: pqs, date: `Q${Math.floor(d.getUTCMonth() / 3) + 1} ${d.getUTCFullYear()}`, ...lv });
    }
    if (s.py) {
      const ys = periodStart(c.now, 'year', c.offset), pys = periodPrev(ys, 'year', c.offset);
      const lv = rangeLevels(c.store('4h')?.bars, pys, ys, { rs: niceStep(base * 10), basis: s.basis, pct: s.pct, step: opt.step });
      if (lv) out.lines.push({ tag: 'py', from: pys, date: String(new Date(pys).getUTCFullYear()), ...lv });
    }
    if (s.w52l || s.w52h) {
      const d1 = c.store('1D')?.bars;
      if (d1) {
        const from = c.now - 364 * DAY;
        let lo = { p: Infinity, t: 0 }, hi = { p: -Infinity, t: 0 };
        for (let i = lowerBound(d1, from); i < d1.length; i++) { const b = d1[i]; if (b.l < lo.p) lo = { p: b.l, t: b.t }; if (b.h > hi.p) hi = { p: b.h, t: b.t }; }
        const last = c.bars[c.bars.length - 1];
        if (last && last.l < lo.p) lo = { p: last.l, t: last.t };
        if (last && last.h > hi.p) hi = { p: last.h, t: last.t };
        out.w52 = { lo, hi };
      }
    }
    if (s.npoc || s.tails || s.singles) out.naked = naked.compute(this.nakedS(s), c);
    return out;
  },
  draw(s, d, sc, c) {
    for (const L of d.lines) {
      const col = s[L.tag + 'Color'];
      const nm = (k) => s.names ? L.tag + k + (s.dates !== false && L.date ? ' ' + L.date : '') : null;
      drawLevel(sc, c, s, { p: L.vah, from: L.from, color: col, width: s.width, label: nm('VAH'), lc: col });
      drawLevel(sc, c, s, { p: L.val, from: L.from, color: col, width: s.width, label: nm('VAL'), lc: col });
      drawLevel(sc, c, s, { p: L.poc, from: L.from, color: s.pocColor || col, width: s.width, dash: s.pocDash ? 'dashed' : null, label: nm('POC'), lc: s.pocColor || col });
      if (s.axis) { sc.axisLabel(L.vah, null, col, '#fff'); sc.axisLabel(L.val, null, col, '#fff'); sc.axisLabel(L.poc, null, s.pocColor || col, '#fff'); }
    }
    if (d.w52) {
      for (const [on, x, nm] of [[s.w52l, d.w52.lo, '52W Low'], [s.w52h, d.w52.hi, '52W High']]) {
        if (!on || !Number.isFinite(x.p)) continue;
        drawLevel(sc, c, s, { p: x.p, from: x.t, color: s.w52Color, width: s.width + 1, label: s.names ? nm : null, lc: s.w52Color });
        if (s.axis) sc.axisLabel(x.p, null, s.w52Color, '#fff');
      }
    }
    if (d.naked) {
      const pocs = d.lines.map(L => [L.poc, L.from]);
      let items = d.naked.items.filter(x => !(x.kind === 'poc' && pocs.some(([p, f]) => f === x.from && Math.abs(p - x.p) < 1e-9 + Math.abs(p) * 1e-9)));
      if (!s.names) items = items.map(x => ({ ...x, label: null }));
      if (s.lines === 'short') {
        // nur offene Level, als kurze Marken bzw. kurze Zonen rechts
        const last = c.bars.length - 1, n = Math.min(18, last);
        items = items.filter(x => x.st !== 'closed');
        for (const x of items) {
          const col = x.kind === 'poc' ? s.npocColor : x.kind === 'single' ? s.singleColor : x.kind === 'sellTail' ? s.sellTail : s.buyTail;
          const dash = x.st === 'touched' ? 'dashed' : null;
          if (x.kind === 'poc') sc.level({ p: x.p, from: c.bars[last - n].t, ext: n + 3, color: col, dash, width: s.width, label: x.label, lc: col });
          else sc.box({ from: c.bars[last - n].t, ext: n + 3, top: x.top, bottom: x.bottom, fill: rgba(col, s.boxOpacity), stroke: dash ? rgba(col, 0.7) : null, dash: 'dashed', label: x.label, lc: col });
        }
      } else naked.draw(this.nakedS(s), { items }, sc, c);
    }
  },
};

// ============================================================================ Orderflow: Options-Level (Deribit)
const optionsInd = {
  type: 'options', name: 'Options-Level (Deribit / ATAS)', cat: 'of', pane: 'main',
  desc: 'Level aus dem Options-Open-Interest, gleiche Rechnung wie im TQI Terminal: Call Resistance, Put Support, HVL (Gamma-Flip), Max Pain, erwartete Spanne, Call/Put Wall, GEX 1–10, 0DTE und Major Wall. BTC und ETH über Deribit. NQ/ES über ATAS (nur auf diesem PC): aus den ATAS-Optionen oder – ohne ATAS Ultra – aus den CBOE-Ketten NDX + QQQ bzw. SPX + SPY (15 Min. verzögert), auf den Future-Kurs verschoben.',
  defaults: {
    cr: true, ps: true, hvl: true, maxPain: true, em1d: true, em1w: false, walls: false, gex: false, gexN: 5, odte: false, major: false,
    offset: 'auto', lines: 'short', names: true, axis: true, edge: true, width: 1, refresh: 60, src: 'auto',
    crColor: INK, psColor: INK, hvlColor: INK, mpColor: INK2, emColor: INK2, wallColor: INK, gexColor: INK2, odteColor: INK2, majorColor: INK,
  },
  schema: [
    { sec: 'Level' },
    { k: 'cr', label: 'Call Resistance (Decke)', t: 'bool', color: 'crColor' },
    { k: 'ps', label: 'Put Support (Boden)', t: 'bool', color: 'psColor' },
    { k: 'hvl', label: 'HVL (Gamma-Flip)', t: 'bool', color: 'hvlColor' },
    { k: 'maxPain', label: 'Max Pain (nächster Verfall)', t: 'bool', color: 'mpColor' },
    { k: 'em1d', label: 'Erwartete Spanne 1 Tag (1σ)', t: 'bool', color: 'emColor' },
    { k: 'em1w', label: 'Erwartete Spanne 1 Woche (1σ)', t: 'bool' },
    { k: 'walls', label: 'Call Wall / Put Wall', t: 'bool', color: 'wallColor' },
    { k: 'gex', label: 'GEX 1–10 (Reaktionszonen)', t: 'bool', color: 'gexColor' },
    { k: 'gexN', label: 'Anzahl GEX-Level', t: 'int', min: 1, max: 10 },
    { k: 'odte', label: '0DTE: Decke, Boden, Flip, Gamma Wall', t: 'bool', color: 'odteColor' },
    { k: 'major', label: 'Major Wall (meistes Gamma)', t: 'bool', color: 'majorColor' },
    { sec: 'Daten' },
    { k: 'src', label: 'Quelle bei NQ / ES (ATAS)', t: 'select', opts: [['auto', 'automatisch: ATAS-Optionen, sonst CBOE'], ['cboe', 'CBOE: NDX + QQQ bzw. SPX + SPY (15 Min. verzögert)'], ['atas', 'nur ATAS-Optionen (ATAS Ultra)']] },
    { k: 'offset', label: 'Preis-Anpassung an den Chart', t: 'select', opts: [['auto', 'automatisch (Abstand Chart ↔ Deribit-Index)'], ['none', 'keine (Strikes wie bei Deribit)']] },
    { k: 'refresh', label: 'Aktualisieren alle (Sekunden)', t: 'int', min: 15, max: 3600 },
    { sec: 'Stil', tab: 'style' },
    { k: 'lines', label: 'Linien', t: 'select', opts: [['short', 'kurz rechts (übersichtlich)'], ['full', 'über den ganzen Chart']] },
    { k: 'width', label: 'Linienbreite', t: 'width' },
    { k: 'names', label: 'Namen an den Linien', t: 'bool' },
    { k: 'axis', label: 'Preis-Labels auf der Preisskala', t: 'bool' },
    { k: 'edge', label: 'Call Resistance, Put Support, HVL außerhalb des Bildes am Rand zeigen', t: 'bool' },
  ],
  title(s) { return 'Options-Level ' + [['cr', 'CR'], ['ps', 'PS'], ['hvl', 'HVL'], ['maxPain', 'MaxPain'], ['em1d', '1D'], ['walls', 'Walls'], ['gex', 'GEX'], ['odte', '0DTE']].filter(([k]) => s[k]).map(([, l]) => l).join(' '); },
  needs() { return []; },
  compute(s, c) {
    const atas = !!(ATAS_INFO && c.base === ATAS_INFO.symbol);
    const cur = ['BTC', 'ETH'].includes(c.base) || atas ? c.base : null;
    if (!cur) return { lv: [], note: ATAS_INFO ? 'nur BTC, ETH (Deribit) und ' + ATAS_INFO.symbol + ' (ATAS)' : 'nur BTC und ETH (Deribit)' };
    const src0 = atas ? 'ATAS' : 'Deribit';
    const e = c.options(cur, (atas ? Math.min(s.refresh, 15) : s.refresh) * 1000, atas ? s.src : 'auto');
    const src = e?.src || src0;
    const m = e?.m;
    if (!m) return { lv: [], note: e?.err ? src0 + ': ' + e.err : 'lädt ' + src0 + '-Optionen …' };
    const last = c.bars[c.bars.length - 1];
    // verzögerte CBOE-Kette: Abstand Future ↔ Index zur Zeit des CBOE-Kurses (sonst stünde die Bewegung seit damals mit drin)
    let ref = last?.c;
    if (m.dataT) { const i = c.idx(m.dataT); if (i != null && c.bars[i]) ref = c.bars[i].c; }
    const off = s.offset === 'auto' && ref ? ref - m.S0 : 0;
    const lv = [];
    const add = (on, p, name, color, dash, w, edge) => { if (on && Number.isFinite(p)) lv.push({ p: p + off, name, color, dash, w, edge: !!edge }); };
    add(s.cr, m.cr, 'Call Resistance', s.crColor, null, 2, true);
    add(s.ps, m.ps, 'Put Support', s.psColor, null, 2, true);
    add(s.hvl, m.hvl, 'HVL', s.hvlColor, 'dashed', 1, true);
    add(s.maxPain, m.maxPain, 'Max Pain', s.mpColor, 'dashed', 1);
    add(s.em1d, m.dMax, '1D Max', s.emColor, 'dotted', 1); add(s.em1d, m.dMin, '1D Min', s.emColor, 'dotted', 1);
    add(s.em1w, m.wMax, '1W Max', s.emColor, 'dotted', 1); add(s.em1w, m.wMin, '1W Min', s.emColor, 'dotted', 1);
    add(s.walls, m.callWall, 'Call Wall', s.wallColor, null, 1); add(s.walls, m.putWall, 'Put Wall', s.wallColor, null, 1);
    add(s.major, m.major, 'Major Wall', s.majorColor, null, 3);
    if (s.odte) { add(true, m.cr0, '0DTE Decke', s.odteColor, 'dashed', 1); add(true, m.ps0, '0DTE Boden', s.odteColor, 'dashed', 1); add(true, m.hvl0, '0DTE Flip', s.odteColor, 'dotted', 1); add(true, m.gw0, '0DTE Gamma Wall', s.odteColor, null, 1); }
    if (s.gex) for (const g of m.gex.slice(0, s.gexN)) add(true, g.k, `GEX ${g.n}${g.net >= 0 ? ' ▼' : ' ▲'}`, s.gexColor, 'sparse', 1);
    const age = Math.round((Date.now() - m.t) / 1000);
    return { lv, note: `${src} · ${age < 90 ? age + ' s' : Math.round(age / 60) + ' Min.'} alt` };
  },
  draw(s, d, sc, c) {
    for (const x of d.lv) {
      drawLevel(sc, c, s, { p: x.p, from: null, color: x.color, dash: x.dash, width: Math.max(1, s.width + (x.w - 1)), label: s.names ? x.name : null, lc: x.color, edge: s.edge !== false && x.edge ? x.name : null });
      if (s.axis && x.w >= 2) sc.axisLabel(x.p, null, x.color, '#fff');
    }
  },
};

// ============================================================================ Orderflow: Gamma-Heatmap (GEX je Strike über die Zeit, vom ATAS-Indikator)
const gexHeatInd = {
  type: 'gexheat', name: 'Gamma-Heatmap & Gamma-Knoten (ATAS)', cat: 'of', pane: 'main',
  desc: 'Netto-GEX je Strike über die Zeit hinter den Kerzen: kräftige Farbe = viel Gamma. Positiv (Händler long Gamma) bremst Bewegungen, negativ beschleunigt sie. Gamma-Knoten = die stärksten Strikes jetzt. Der ATAS-Indikator zeichnet jede Minute auf, auch wenn die Seite zu ist.',
  defaults: { opacity: 0.5, range: 3, posColor: '#26a69a', negColor: '#ef5350', nodes: true, nodesN: 3, names: true, axis: true, lines: 'full' },
  schema: [
    { sec: 'Heatmap' },
    { k: 'opacity', label: 'Deckkraft', t: 'num', min: 0.1, max: 1, step: 0.05 },
    { k: 'range', label: 'Strikes um den Kurs (± %)', t: 'num', min: 0.5, max: 10, step: 0.5 },
    { k: 'posColor', label: 'Positives Gamma (bremst)', t: 'color' },
    { k: 'negColor', label: 'Negatives Gamma (beschleunigt)', t: 'color' },
    { sec: 'Gamma-Knoten' },
    { k: 'nodes', label: 'Gamma-Knoten (stärkste Strikes jetzt)', t: 'bool' },
    { k: 'nodesN', label: 'Anzahl', t: 'int', min: 1, max: 10 },
    { k: 'lines', label: 'Linien', t: 'select', opts: [['full', 'über den ganzen Chart'], ['short', 'kurz rechts']] },
    { k: 'names', label: 'Namen an den Linien', t: 'bool' },
    { k: 'axis', label: 'Preis-Labels auf der Preisskala', t: 'bool' },
  ],
  title() { return 'Gamma-Heatmap'; },
  needs() { return []; },
  compute(s, c) {
    const atas = !!(ATAS_INFO && c.base === ATAS_INFO.symbol);
    if (!atas) return { note: ATAS_INFO ? 'nur ' + ATAS_INFO.symbol + ' (ATAS)' : 'nur in der lokalen Version mit ATAS' };
    if (!c.bars.length) return {};
    const e = c.gexmap(c.base, c.bars[0].t);
    if (!e || !e.rows.length) return { note: e?.err ? 'ATAS: ' + e.err : 'lädt Gamma-Verlauf …' };
    const step = Math.max(60000, c.tfMs || 60000);
    const lastRow = e.rows[e.rows.length - 1];
    const px = c.bars[c.bars.length - 1].c, lo = px * (1 - s.range / 100), hi = px * (1 + s.range / 100);
    const ks = lastRow.g.map(x => x[0]).filter(k => k >= lo && k <= hi).sort((a, b) => a - b);
    let gap = Infinity;
    for (let i = 1; i < ks.length; i++) gap = Math.min(gap, ks[i] - ks[i - 1]);
    if (!Number.isFinite(gap)) gap = px * 0.001;
    // je Kerze der letzte Stand darin; Lücken (Indikator aus) bleiben leer
    const cols = [], abs = [];
    let bucket = null;
    for (const r of e.rows) {
      const b = Math.floor(r.t / step);
      if (bucket !== null && b === bucket) cols[cols.length - 1].r = r;
      else { cols.push({ b, r }); bucket = b; }
    }
    const out = [];
    for (const { b, r } of cols) {
      if (!r.g) continue;
      const cells = [];
      for (const [k, g] of r.g) { if (k < lo || k > hi) continue; cells.push([k - gap / 2, k + gap / 2, g]); abs.push(Math.abs(g)); }
      out.push({ t: b * step, t1: b * step + step, cells });
    }
    abs.sort((a, b) => a - b);
    const vmax = abs.length ? (abs[Math.min(abs.length - 1, Math.floor(abs.length * 0.97))] || abs[abs.length - 1]) : 1;
    const nodes = s.nodes ? lastRow.g.filter(([k]) => k >= lo && k <= hi).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, s.nodesN).map(([k, g]) => ({ k, g })) : [];
    const age = Math.max(0, Math.round((Date.now() - lastRow.t) / 60000));
    return { cols: out, vmax, nodes, note: `ATAS · ${e.rows.length} Min. Verlauf · Stand ${age < 2 ? 'aktuell' : 'vor ' + age + ' Min.'}` };
  },
  draw(s, d, sc, c) {
    if (d.cols && d.cols.length) sc.heat({ cols: d.cols, vmax: d.vmax, pos: s.posColor, neg: s.negColor, alpha: s.opacity });
    for (const n of d.nodes || []) {
      const col = n.g >= 0 ? s.posColor : s.negColor;
      const v = Math.abs(n.g), txt = (n.g >= 0 ? '+' : '−') + (v >= 1e9 ? (v / 1e9).toFixed(1) + ' B' : (v / 1e6).toFixed(0) + ' M');
      drawLevel(sc, c, s, { p: n.k, from: null, color: col, width: 1, label: s.names ? 'γ ' + txt : null, lc: col });
      if (s.axis) sc.axisLabel(n.k, null, col, '#fff');
    }
  },
};

// ============================================================================ Orderflow: Orderbuch-Heatmap & DOM (ATAS)
const atasBook = (c) => !!(ATAS_INFO && ATAS_INFO.book && c.atas && c.base === ATAS_INFO.book.sym);
const liqHeatInd = {
  type: 'liqheat', name: 'Orderbuch-Heatmap & DOM', cat: 'of', pane: 'main',
  desc: 'Wie die Heatmap in ATAS: Limit-Orders (Liquidität) je Preis über die Zeit hinter den Kerzen – je kräftiger, desto mehr. Rechts das aktuelle Orderbuch als Balken. NQ: jede Sekunde aus deinem ATAS-Orderbuch (Rithmic), nur auf diesem PC, mit großen Orders aus dem Smart Tape als Blasen. Coins (ab 1.9.7): aus dem öffentlichen Orderbuch der Börse, im Browser mitgeschrieben – beginnt, sobald der Chart offen ist (keine Historie), und reicht so weit, wie die Börse das Buch herausgibt (Bybit Perp: 1000 Stufen je Seite). Größen bei Coins in Dollar.',
  defaults: { palette: 'auto', auto: true, contrast: 1, maxSize: 300, minSize: 0, gamma: 0.75, floor: 0.3, opacity: 0.95, dark: true, bg: '#050309', bgAlpha: 0.94, dom: true, domW: 110, domAlpha: 0.8, bidCol: '#2bd17e', askCol: '#b05cff', domLabels: true, col: false, colW: 140, bubbles: true, bubMin: 0, bubBuy: '#22d3ee', bubSell: '#e040fb', hint: true },
  schema: [
    { sec: 'Heatmap' },
    { k: 'palette', label: 'Farben', t: 'select', opts: [['auto', 'Automatisch (dunkles Design: DeepDOM · helles Design: helle Farben ohne dunklen Hintergrund)'], ['hell', 'Hell (Asks pink, Bids grün – für helles Design)'], ['weissgrau', 'Weiß → Grau → Schwarz (für helles Design)'], ['deepdom', 'DeepDOM (Asks lila, Bids grün)'], ['bookmap', 'Bookmap (Lila → Gelb)'], ['atas', 'ATAS (Blau → Gelb → Rot)'], ['feuer', 'Feuer'], ['grau', 'Grau']] },
    { k: 'auto', label: 'Skala automatisch (größte 0,5 % = volle Farbe)', t: 'bool' },
    { k: 'contrast', label: 'Kontrast (höher = kleinere Orders heller)', t: 'num', min: 0.3, max: 5, step: 0.1 },
    { k: 'maxSize', label: 'Volle Farbe ab Kontrakten – Coins: ab Tsd. $ (wenn nicht automatisch)', t: 'num', min: 1, max: 100000, step: 1 },
    { k: 'minSize', label: 'Kleiner als … Kontrakte ausblenden – Coins: Tsd. $', t: 'num', min: 0, max: 10000, step: 1 },
    { k: 'gamma', label: 'Verlauf (klein = mehr Mittelfarben)', t: 'num', min: 0.2, max: 1.5, step: 0.05 },
    { k: 'floor', label: 'Grundton kleiner Orders (0 = ausblenden, ruhiger)', t: 'num', min: 0, max: 0.6, step: 0.02 },
    { k: 'opacity', label: 'Deckkraft', t: 'num', min: 0.1, max: 1, step: 0.05 },
    { k: 'dark', label: 'Dunkler Hintergrund wie ATAS', t: 'bool', color: 'bg' },
    { k: 'bgAlpha', label: 'Hintergrund Deckkraft', t: 'num', min: 0, max: 1, step: 0.05 },
    { sec: 'Orderbuch rechts (DOM)' },
    { k: 'dom', label: 'Aktuelles Orderbuch als Balken am rechten Rand', t: 'bool' },
    { k: 'domW', label: 'Breite (Pixel)', t: 'int', min: 40, max: 400 },
    { k: 'domAlpha', label: 'Deckkraft', t: 'num', min: 0.1, max: 1, step: 0.05 },
    { k: 'askCol', label: 'Asks (Verkaufsorders)', t: 'color' },
    { k: 'bidCol', label: 'Bids (Kauforders)', t: 'color' },
    { k: 'domLabels', label: 'Größe an großen Balken', t: 'bool' },
    { sec: 'Orderbuch als Spalte (Coins)' },
    { k: 'col', label: 'Eigene Spalte neben der Preisachse: Ask- und Bid-Menge je Preisstufe', t: 'bool' },
    { k: 'colW', label: 'Breite der Spalte (Pixel)', t: 'int', min: 80, max: 260 },
    { sec: 'Smart Tape als Blasen' },
    { k: 'bubbles', label: 'Große Market-Orders (ATAS Smart Tape) als Blasen', t: 'bool' },
    { k: 'bubMin', label: 'ab Kontrakten (0 = automatisch: größte 4 %)', t: 'int', min: 0, max: 5000 },
    { k: 'bubBuy', label: 'Käufe', t: 'color' },
    { k: 'bubSell', label: 'Verkäufe', t: 'color' },
  ],
  title() { return 'Orderbuch-Heatmap'; },
  needs() { return []; },
  compute(s, c) {
    // Coins: öffentliches Orderbuch der Börse, im Browser mitgeschrieben
    if (c.market && !c.market.local && c.coinHeat) {
      if (!c.market.dom) return { note: `${c.market.label} hat kein öffentliches Orderbuch – z. B. Bybit Perp oder Binance Perp wählen` };
      return { on: true, coin: true, note: c.coinHeat.note(c.tz) };
    }
    if (!ATAS_INFO) return { note: 'nur in der lokalen Version mit ATAS (127.0.0.1:47800/charts)' };
    if (!ATAS_INFO.book) return { note: 'ATAS: im TQI-Indikator „Orderbuch, Heatmap & Smart Tape senden“ einschalten, dann Seite neu laden' };
    if (!atasBook(c)) return { note: 'nur ' + ATAS_INFO.book.sym + ' (Orderbuch aus ATAS)' };
    const h = c.atas.heat;
    const err = c.atas.err?.heat;
    const res = h.res ? (h.res >= 60 ? h.res / 60 + ' Min.' : h.res + ' Sek.') : '';
    let bubbles = null;
    if (s.bubbles) {
      c.atas.need('tape');
      const t0 = c.bars[0]?.t ?? 0, tp = c.atas.tape;
      let min = +s.bubMin || 0;
      if (!(min > 0) && tp.length) { const v = tp.map(x => x.v).sort((a, b) => a - b); min = Math.max(2, v[Math.floor(v.length * 0.96)] || 2); }
      bubbles = tp.filter(x => x.v >= min && x.t >= t0);
    }
    return { on: true, bubbles, note: err ? 'Heatmap: ' + err : `ATAS-Orderbuch · ${res ? 'je ' + res : 'lädt …'}${h.g > 1 ? ' · ' + h.g + ' Ticks je Zeile' : ''}` };
  },
  draw(s0, d, sc, c) {
    if (!d.on) return;
    // „Automatisch“: im hellen Design helle Farben ohne dunklen Hintergrund (schwarze Kerzen bleiben lesbar)
    const s = s0.palette === 'auto' ? { ...s0, palette: c.theme.dark ? 'deepdom' : 'hell', ...(c.theme.dark ? {} : { dark: false, bidCol: s0.bidCol === '#2bd17e' ? '#229a5b' : s0.bidCol, askCol: s0.askCol === '#b05cff' ? '#c9579d' : s0.askCol }) } : s0;
    if (d.coin) {
      sc.liq({ src: c.coinHeat, s, tick: c.coinHeat.step0 || 1 });
      if (s.dom) sc.domBars({ src: c.coinHeat, s });
      return;
    }
    sc.liq({ src: c.atas, s, tick: ATAS_INFO.book.tick });
    if (s.dom) sc.domBars({ src: c.atas, s });
    if (d.bubbles && d.bubbles.length) {
      const max = Math.max(...d.bubbles.map(x => x.v));
      for (const x of d.bubbles) {
        const r = 2 + 8 * Math.sqrt(x.v / Math.max(1, max));
        const col = x.s > 0 ? s.bubBuy : x.s < 0 ? s.bubSell : '#9e9e9e';
        sc.bubble({ t: x.t, p: x.p1 || x.p0, r, fill: rgba(col, 0.45), stroke: rgba(col, 0.95), lw: 1, text: r >= 9.5 ? String(Math.round(x.v)) : null, tc: '#fff' });
      }
    }
  },
};

// ============================================================================ Konto: Ausführungen, Position, Orders (ATAS, nur anzeigen)
const MONTHS = 'FGHJKMNQUVXZ';
/** Gehört der Kontrakt zum Chart? NQZ6, NQZ6@CME, MNQZ6 (Micro, gleicher Kurs) → NQ. */
function secMatches(sec, root, micro) {
  const x = String(sec || '').toUpperCase().replace(/^[@/]/, '');
  const re = new RegExp(`^(${micro ? 'M?' : ''})${root}[${MONTHS}]\\d{1,2}(?![A-Z])`);
  return re.exec(x);
}
/** Ein- und Ausstiege paaren (FIFO): Runden mit Einstieg, Ausstieg, Menge und Punkten. */
export function roundTrips(execs) {
  const lots = [], trips = [];
  for (const e of execs) {
    let q = e.vol;
    while (q > 1e-9 && lots.length && lots[0].side !== e.side) {
      const l = lots[0], m = Math.min(q, l.q);
      trips.push({ t0: l.t, p0: l.p, t1: e.t, p1: e.price, q: m, long: l.side > 0, pts: (e.price - l.p) * l.side, pv: e.pv });
      l.q -= m; q -= m;
      if (l.q <= 1e-9) lots.shift();
    }
    if (q > 1e-9) lots.push({ t: e.t, p: e.price, q, side: e.side });
  }
  return { trips, open: lots };
}
const money = (x) => (x > 0 ? '+' : x < 0 ? '−' : '') + new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(x)) + ' $';
const myTradesInd = {
  type: 'mytrades', name: 'Meine Trades (ATAS-Konto)', cat: 'of', pane: 'main',
  desc: 'Dein Konto aus ATAS (z. B. Lucid über Rithmic) wie bei TradingView: Pfeile an jeder Ausführung (Kauf blau, Verkauf rot, Spitze genau am Preis), Linie vom Ein- zum Ausstieg (grün/rot nach Ergebnis), Positionslinie mit offenem Gewinn und deine offenen Orders (TP/SL). Nur anzeigen – hier wird nicht gehandelt.',
  defaults: { arrows: true, text: 'qty', links: true, pos: true, orders: true, micro: true, buyCol: '#2962ff', sellCol: '#f23645', winCol: '#089981', lossCol: '#f23645', days: 30 },
  schema: [
    { sec: 'Ausführungen' },
    { k: 'arrows', label: 'Pfeile an den Ausführungen', t: 'bool' },
    { k: 'text', label: 'Text am Pfeil', t: 'select', opts: [['none', 'keiner'], ['qty', 'Menge'], ['qtyPx', 'Menge @ Preis'], ['side', 'Kauf / Verkauf + Menge']] },
    { k: 'buyCol', label: 'Kauf', t: 'color' },
    { k: 'sellCol', label: 'Verkauf', t: 'color' },
    { k: 'links', label: 'Einstieg → Ausstieg verbinden', t: 'bool' },
    { k: 'winCol', label: 'Gewinn-Trade', t: 'color' },
    { k: 'lossCol', label: 'Verlust-Trade', t: 'color' },
    { k: 'micro', label: 'Micro-Kontrakte mitzeigen (MNQ im NQ-Chart)', t: 'bool' },
    { k: 'days', label: 'Tage zurück', t: 'int', min: 1, max: 30 },
    { sec: 'Position & Orders' },
    { k: 'pos', label: 'Positionslinie mit offenem Gewinn', t: 'bool' },
    { k: 'orders', label: 'Offene Orders (TP, SL, Limit, Stop)', t: 'bool' },
  ],
  title() { return 'Meine Trades'; },
  needs() { return []; },
  compute(s, c) {
    if (!ATAS_INFO) return { note: 'nur in der lokalen Version mit ATAS (127.0.0.1:47800/charts)' };
    if (!c.atas) return { note: '' };
    const a = c.atas.account();
    if (!a) return { note: 'lädt Konto …' };
    if (a.off) return { note: 'ATAS: im TQI-Indikator „Konto … (nur anzeigen)“ einschalten' };
    const root = String(c.base || '').toUpperCase().replace(/^M(?=NQ|ES|YM|2K|GC|CL)/, '');
    const pv0 = +a.pv || 20;
    const since = c.now - s.days * DAY;
    const all = (a.execs || []).filter(e => e.t >= since);
    let execs = all.map(e => {
      const m = secMatches(e.sec, root, s.micro);
      if (!m) return null;
      const micro = m[1] === 'M' && !/^M/.test(String(a.code || '').toUpperCase());
      return { ...e, pv: micro ? pv0 / 10 : pv0 };
    }).filter(Boolean);
    // unbekanntes Kontrakt-Format (anderer Anbieter): dann alle Ausführungen zeigen
    const anyMatch = (a.execs || []).some(e => secMatches(e.sec, root, true));
    if (!execs.length && all.length && !anyMatch) execs = all.map(e => ({ ...e, pv: pv0 }));
    execs.sort((x, y) => x.t - y.t);
    const rt = roundTrips(execs);
    const pos = a.pos && Math.abs(+a.pos.vol) > 0 && (secMatches(a.pos.sec || a.code, root, true) || !anyMatch) ? a.pos : null;
    const today = c.sessStart ? c.sessStart(c.now) : c.now - (c.now % DAY);
    const todayTrips = rt.trips.filter(t => t.t1 >= today);
    const pnlToday = todayTrips.reduce((x, t) => x + t.pts * t.q * t.pv, 0);
    const parts = [`${todayTrips.length} Trades heute ${money(pnlToday)}`];
    if (pos) parts.push(`${pos.vol > 0 ? 'Long' : 'Short'} ${Math.abs(pos.vol)} @ ${fmtPrice(pos.avg)} · offen ${money(+pos.pnl || 0)}`);
    return { execs, trips: rt.trips, pos, orders: (a.orders || []).filter(o => secMatches(o.sec || a.code, root, true) || !o.sec), pv: pv0, note: (a.account ? 'Konto ' + a.account + ' · ' : '') + parts.join(' · ') };
  },
  draw(s, d, sc, c) {
    if (!d.execs) return;
    const t0 = c.bars[0]?.t ?? 0;
    if (s.links) for (const t of d.trips) {
      if (t.t1 < t0) continue;
      sc.link({ t0: t.t0, p0: t.p0, t1: t.t1, p1: t.p1, color: t.pts >= 0 ? s.winCol : s.lossCol, alpha: 0.85 });
    }
    if (s.arrows) for (const e of d.execs) {
      if (e.t < t0) continue;
      const q = Number.isInteger(e.vol) ? e.vol : +e.vol.toFixed(2);
      const text = s.text === 'none' ? null : s.text === 'qtyPx' ? `${e.side > 0 ? '+' : '−'}${q} @ ${fmtPrice(e.price)}` : s.text === 'side' ? `${e.side > 0 ? 'Kauf' : 'Verkauf'} ${q}` : `${e.side > 0 ? '+' : '−'}${q}`;
      sc.exec({ t: e.t, p: e.price, buy: e.side > 0, text, color: e.side > 0 ? s.buyCol : s.sellCol });
    }
    const pos = d.pos;
    if (s.pos && pos) {
      const long = pos.vol > 0, pnl = +pos.pnl || 0;
      sc.posLine({ p: +pos.avg, color: long ? s.buyCol : s.sellCol, dash: 'dashed', tag: `${long ? 'LONG' : 'SHORT'} ${Math.abs(pos.vol)}`, text: money(pnl), textBg: pnl >= 0 ? s.winCol : s.lossCol, right: 70 });
      sc.axisLabel(+pos.avg, null, long ? s.buyCol : s.sellCol, '#fff');
    }
    if (s.orders) for (const o of d.orders) {
      const px = o.type === 'Stop' || o.type === 'StopLimit' ? (+o.trigger || +o.price) : +o.price;
      if (!(px > 0)) continue;
      const closing = pos && Math.sign(pos.vol) === -o.side;
      const name = closing ? (o.type === 'Limit' ? 'TP' : o.type.startsWith('Stop') ? 'SL' : 'Order') : (o.type === 'Limit' ? 'LMT' : o.type === 'Stop' ? 'STP' : o.type === 'StopLimit' ? 'STP LMT' : 'Order');
      const col = closing ? (name === 'TP' ? s.winCol : s.lossCol) : (o.side > 0 ? s.buyCol : s.sellCol);
      const q = +o.left || +o.qty;
      const proj = closing ? (px - pos.avg) * Math.sign(pos.vol) * Math.min(q, Math.abs(pos.vol)) * d.pv : null;
      sc.posLine({ p: px, color: col, dash: 'dotted', tag: `${name} ${q}`, text: proj != null ? money(proj) : fmtPrice(px), textBg: 'rgba(19,23,34,.92)', textColor: '#fff', right: 70 });
      sc.axisLabel(px, null, col, '#fff');
    }
  },
};

// ============================================================================ TQI: SFP
// ---------------------------------------------------------------------------- SFP und MSB auf einer anderen Zeiteinheit als der Chart (ab 1.9.19)
// Framework von WEB3 Vince, Einstieg „SFP + MSB“: das SFP auf der hohen Zeitebene, der nächste MSB eine Ebene tiefer ist der Auslöser.
// Seine üblichen Paare: H1 + M5, H4 + M30, H12 + H1. „Automatisch“ wählt das Paar nach dem Chart:
// bis 30 Min. → SFP 1 Std. und MSB 5 Min. · 1 bis 2 Std. → 4 Std. und 30 Min. · ab 4 Std. → 12 Std. und 1 Std. (ab dem Tageschart das SFP auf dem Chart selbst).
const SM_TF = [['auto', 'Automatisch (nach dem Chart)'], ['chart', 'Wie der Chart'], ['5m', '5 Minuten'], ['15m', '15 Minuten'], ['30m', '30 Minuten'], ['1h', '1 Stunde'], ['4h', '4 Stunden'], ['12h', '12 Stunden'], ['1D', '1 Tag']];
/** [Zeiteinheit SFP, Zeiteinheit MSB] für einen Chart. */
export function smPair(tf) { const m = tfMs(tf) / MIN; return m <= 30 ? ['1h', '5m'] : m < 240 ? ['4h', '30m'] : m < 1440 ? ['12h', '1h'] : [tf, '1h']; }
const smTf = (v, tf, k) => (!v || v === 'auto' ? smPair(tf)[k] : v === 'chart' ? tf : v);
/** Lässt sich die Zeiteinheit aus den Chart-Kerzen bilden (gröber, glatt teilbar, höchstens ein Tag: an UTC ausgerichtet wie an der Börse)? */
const smAgg = (c, ms) => ms > c.tfMs && ms <= DAY && ms % c.tfMs === 0;
/** Kerzen einer Zeiteinheit: die des Charts, daraus gebildete gröbere (ohne Nachladen) oder nachgeladene. null = (noch) nicht da. */
function smBars(c, tf) {
  const ms = tfMs(tf);
  if (ms === c.tfMs) return c.bars;
  if (smAgg(c, ms)) {
    const a = aggBars(c.bars, ms);
    if (a.length && c.bars[0].t !== a[0].t) a.shift();   // die erste Kerze ist unvollständig
    return a;
  }
  return c.store(tf)?.bars || null;
}
/** Nachladen, was sich nicht aus dem Chart bilden lässt – höchstens SM_MAX Kerzen zurück (5 Min.: rund 3 Wochen). */
const SM_MAX = 6000;
function smNeeds(c, tf) {
  const ms = tfMs(tf);
  if (ms === c.tfMs || smAgg(c, ms)) return [];
  return [{ tf, from: Math.max(c.bars.length ? c.bars[0].t : 0, c.now - SM_MAX * ms), count: 1500 }];
}
/**
 * Kerze im Chart zu einem Zeitraum [t0, t1) einer anderen Zeiteinheit: mit side 'h' / 'l' die Kerze, die darin das Hoch / Tief gemacht hat,
 * sonst die letzte. Ist der Chart gröber, die Kerze, in der der Zeitraum liegt. −1 = liegt vor den geladenen Kerzen.
 */
function smBarOf(c, t0, t1, side) {
  const b = c.bars;
  if (!b.length || t1 <= b[0].t) return -1;
  const i0 = lowerBound(b, t0), i1 = lowerBound(b, t1) - 1;
  if (i1 < i0) return i1;
  let x = side ? i0 : i1;
  if (side === 'h') { for (let i = i0 + 1; i <= i1; i++) if (b[i].h > b[x].h) x = i; }
  else if (side === 'l') { for (let i = i0 + 1; i <= i1; i++) if (b[i].l < b[x].l) x = i; }
  return x;
}
/** SFPs auf ihrer eigenen Zeiteinheit (Einstellungen des SFP-Indikators). */
function sfpOnTf(s, c) {
  const tf = smTf(s.tf, c.tf, 0), ms = tfMs(tf), bars = smBars(c, tf);
  const list = bars && bars.length > 2 ? sfp(bars, { strength: s.strength, minDist: s.minDist, maxSwings: s.maxSwings, margin: s.margin }) : [];
  return { tf, ms, bars, list };
}

const sfpInd = {
  type: 'sfp', name: 'SFP (Swing Failure Pattern)', cat: 'tqi', pane: 'main', multi: true,
  desc: 'Hoch/Tief über einen offenen Swing, Schluss klar zurück im Level. Zeiteinheit automatisch nach dem Chart (Paare von WEB3 Vince): bis zum 30-Min.-Chart die 1-Std.-Kerze, bei 1 Std. die 4-Std.-Kerze, ab 4 Std. die 12-Std.-Kerze.',
  defaults: { tf: 'auto', strength: 5, minDist: 0, margin: 0.05, maxSwings: 5, lines: true, bear: INK, bull: INK2 },
  schema: [
    { k: 'tf', label: 'Zeiteinheit des SFP', t: 'select', opts: SM_TF },
    { k: 'strength', label: 'Swing-Stärke (Kerzen links/rechts)', t: 'int', min: 1, max: 50 },
    { k: 'margin', label: 'Klar zurückschließen: mind. x × ATR hinter dem Level (0 = aus)', t: 'num', min: 0, max: 5, step: 0.01 },
    { k: 'minDist', label: 'Schluss mind. so weit zurück im Level (Preis)', t: 'num', min: 0, max: 100000, step: 0.1 },
    { k: 'maxSwings', label: 'Max. offene Swings je Seite', t: 'int', min: 1, max: 50 },
    { k: 'lines', label: 'Linie vom Swing zum SFP', t: 'bool' },
    { k: 'bear', label: 'Farbe bearish SFP (am Hoch)', t: 'color' },
    { k: 'bull', label: 'Farbe bullish SFP (am Tief)', t: 'color' },
  ],
  title(s, c) {
    // Zeiteinheit nur nennen, wenn sie eine andere ist als die des Charts
    const tf = c?.tf ? smTf(s.tf, c.tf, 0) : null;
    return `SFP ${s.strength}` + (tf && tf !== c.tf ? ` · ${tf}` : '') + (!s.tf || s.tf === 'auto' ? ' (auto)' : '');
  },
  needs(s, c) { return smNeeds(c, smTf(s.tf, c.tf, 0)); },
  compute(s, c) {
    const S = sfpOnTf(s, c);
    if (S.bars === c.bars) return { list: S.list, tf: S.tf };
    // andere Zeiteinheit: Marke an die Chart-Kerze, die in der SFP-Kerze das Hoch / Tief gemacht hat; Linie ab der Kerze des Swings
    const list = [];
    for (const x of S.list) {
      const side = x.type === 'bear' ? 'h' : 'l';
      const i = smBarOf(c, x.t, x.t + S.ms, side);
      if (i < 0) continue;
      const k = smBarOf(c, x.swingT, x.swingT + S.ms, side);
      list.push({ ...x, i, t: c.bars[i].t, swingI: k, swingT: k >= 0 ? c.bars[k].t : x.swingT, srcT: x.t });
    }
    return { list, tf: S.tf, other: true, wait: !S.bars };
  },
  draw(s, d, sc, c) {
    const text = d.other ? 'sfp ' + d.tf : 'sfp';
    for (const x of d.list) {
      const col = x.type === 'bear' ? s.bear : s.bull;
      // Marke einer anderen Zeiteinheit („sfp 1h“) ist breiter als eine Kerze: mit Rand in der Hintergrundfarbe, damit sie lesbar bleibt
      sc.mark({ i: x.i, p: x.type === 'bear' ? c.bars[x.i].h : c.bars[x.i].l, shape: 'text', color: col, text, below: x.type !== 'bear', halo: d.other ? c.theme?.bg : null });
      if (s.lines) sc.level({ p: x.price, from: x.swingT, to: x.t, color: rgba(col, 0.75), width: 1 });
    }
  },
};

// ============================================================================ TQI: MSB (Market Structure Break)
// Gegenstück zum SFP: dort nur der Docht über dem Swing und Schluss zurück, hier der Schluss darüber – die Struktur bricht.
// Ab 1.9.19 nach dem Framework von WEB3 Vince: Marke = Körper der letzten Gegenkerze vor dem Extrem, sauberer Schluss jenseits davon.
const MSB_MODES = [['entry', 'Einstieg: erster Bruch nach einem SFP'], ['all', 'Alle Brüche (Körper der letzten Gegenkerze)'], ['swing', 'Alle Brüche über Swing-Hoch / -Tief (wie bisher)']];
const msbInd = {
  type: 'msb', name: 'MSB (Market Structure Break)', cat: 'tqi', pane: 'main', multi: true,
  desc: 'Strukturbruch nach dem Framework von WEB3 Vince: sauberer Schlusskurs jenseits der Marke (Körper der letzten Gegenkerze vor dem Extrem). Gezeigt wird der erste Bruch nach einem SFP, also der Einstieg „SFP + MSB“. Zeiteinheit automatisch nach dem Chart: bis zum 30-Min.-Chart die 5-Min.-Kerze, bei 1 Std. die 30-Min.-Kerze, ab 4 Std. die 1-Std.-Kerze.',
  defaults: { mode: 'entry', tf: 'auto', margin: 0.05, strength: 5, wick: false, bos: false, lines: true, bear: INK, bull: INK2 },
  schema: [
    { k: 'mode', label: 'Was zeigen', t: 'select', opts: MSB_MODES },
    { k: 'tf', label: 'Zeiteinheit des Strukturbruchs', t: 'select', opts: SM_TF },
    { k: 'margin', label: 'Sauberer Schluss: mind. x × ATR jenseits der Marke', t: 'num', min: 0, max: 5, step: 0.01, offIf: ['mode', 'swing'] },
    { k: 'strength', label: 'Swing-Stärke (Kerzen links/rechts)', t: 'int', min: 1, max: 50, onIf: ['mode', 'swing'] },
    { k: 'wick', label: 'Schon der Docht zählt als Bruch (sonst nur der Schlusskurs)', t: 'bool', onIf: ['mode', 'swing'] },
    { k: 'bos', label: 'Auch Fortsetzungen zeigen (BOS: weiterer Bruch in dieselbe Richtung)', t: 'bool', onIf: ['mode', 'swing'] },
    { k: 'lines', label: 'Linie von der Marke zur Bruch-Kerze', t: 'bool' },
    { k: 'bull', label: 'Farbe bullischer MSB (Bruch nach oben)', t: 'color' },
    { k: 'bear', label: 'Farbe bärischer MSB (Bruch nach unten)', t: 'color' },
  ],
  title(s, c) {
    const tf = c?.tf ? smTf(s.tf, c.tf, 1) : null;
    const t = (tf && tf !== c.tf ? ' ' + tf : '') + (!s.tf || s.tf === 'auto' ? ' (auto)' : '');
    if (s.mode === 'swing') return `MSB ${s.strength}${s.wick ? ' Docht' : ''}${s.bos ? ' + BOS' : ''}` + (t ? ' ·' + t : '');
    return 'MSB' + t + (s.mode === 'all' ? ' · alle' : ' · nach SFP');
  },
  needs(s, c) {
    const out = smNeeds(c, smTf(s.tf, c.tf, 1));
    if (s.mode !== 'swing' && s.mode !== 'all') out.push(...smNeeds(c, smTf((c.indOf?.('sfp') || sfpInd.defaults).tf, c.tf, 0)));
    return out;
  },
  compute(s, c) {
    const tf = smTf(s.tf, c.tf, 1), ms = tfMs(tf), bars = smBars(c, tf);
    if (!bars || bars.length < 3) return { list: [], tf, other: ms !== c.tfMs, wait: true };
    let ev;
    if (s.mode === 'swing') ev = msb(bars, { strength: s.strength, wick: s.wick });
    else if (s.mode === 'all') ev = msbVince(bars, { margin: s.margin });
    else {
      // Einstieg „SFP + MSB“: die SFPs so, wie sie der SFP-Indikator dieses Charts zeigt (ohne ihn: mit dessen Standardwerten)
      const S = sfpOnTf(c.indOf?.('sfp') || sfpInd.defaults, c);
      ev = S.bars ? msbAfterSfp(S.list, S.ms, bars, ms, { margin: s.margin }) : [];
    }
    if (bars === c.bars) return { list: ev, tf };
    // andere Zeiteinheit: auf die Chart-Kerzen umrechnen (Bruch-Kerze und Kerze der Marke)
    const list = [];
    for (const x of ev) {
      const i = smBarOf(c, x.t, x.t + ms, null);
      if (i < 0) continue;
      const k = smBarOf(c, x.swingT, x.swingT + ms, null);
      list.push({ ...x, i, t: c.bars[i].t, swingI: k >= 0 ? k : i, swingT: k >= 0 ? c.bars[k].t : c.bars[i].t, srcT: x.t });
    }
    return { list, tf, other: true, coarse: ms < c.tfMs };
  },
  draw(s, d, sc, c) {
    const tag = d.other ? ' ' + d.tf : '';
    for (const x of d.list) {
      if (x.kind === 'bos' && !s.bos) continue;
      const up = x.type === 'bull', col = up ? s.bull : s.bear;
      // Marke und Bruch in derselben Chart-Kerze (tiefere Zeiteinheit): die Linie eine Kerze früher beginnen, sonst ist sie nicht zu sehen
      const from = x.swingI < x.i ? x.swingT : c.bars[Math.max(0, x.i - 1)].t;
      if (s.lines) sc.level({ p: x.price, from, to: x.t, color: rgba(col, x.kind === 'bos' ? 0.55 : 0.9), width: 1, dash: x.kind === 'bos' ? 'dashed' : null });
      const text = (x.kind === 'bos' ? 'BOS' : 'MSB') + tag;
      // Bruch einer tieferen Zeiteinheit: die Linie ist nur ein, zwei Kerzen lang und liegt in den Kerzen – die Beschriftung deshalb
      // außen an die Kerze des Bruchs (nach oben: über das Hoch, nach unten: unter das Tief; das SFP davor steht auf der anderen Seite)
      if (d.coarse) sc.mark({ i: x.i, p: up ? c.bars[x.i].h : c.bars[x.i].l, shape: 'text', color: col, text, below: !up, fs: 10, halo: c.theme?.bg });
      // sonst mittig an der Linie: beim Bruch nach oben darüber, beim Bruch nach unten darunter (dort stehen keine Kerzen)
      else sc.mark({ i: Math.round((x.swingI + x.i) / 2), p: x.price, shape: 'text', color: col, text, below: !up, fs: 10 });
    }
  },
};

// ============================================================================ TQI: Institutionelle Level
const inst = {
  type: 'inst', name: 'Institutionelle Level', cat: 'tqi', pane: 'main',
  desc: '52-Wochen-Hoch/Tief, Vorwoche/Vormonat/Vortag Hoch/Tief, Daily/Weekly/Monthly/Quarterly/Yearly Open, 200-/50-Tage-Durchschnitt.',
  defaults: { w52: true, pwHL: true, pmHL: true, pdHL: false, do: true, wo: true, mo: true, qo: false, yo: true, sma200: true, sma50: false, textColor: 'auto', lineColor: 'auto', sma200Color: INK2, sma50Color: INK2 },
  schema: [
    { k: 'w52', label: '52w high / low', t: 'bool' }, { k: 'pwHL', label: 'pw high / low (Vorwoche)', t: 'bool' },
    { k: 'pmHL', label: 'pm high / low (Vormonat)', t: 'bool' }, { k: 'pdHL', label: 'pd high / low (Vortag)', t: 'bool' },
    { k: 'do', label: 'do (Daily Open)', t: 'bool' }, { k: 'wo', label: 'wo (Weekly Open)', t: 'bool' }, { k: 'mo', label: 'mo (Monthly Open)', t: 'bool' },
    { k: 'qo', label: 'qo (Quarterly Open)', t: 'bool' }, { k: 'yo', label: 'yo (Yearly Open)', t: 'bool' },
    { k: 'sma200', label: '200-Tage-Durchschnitt', t: 'bool' }, { k: 'sma50', label: '50-Tage-Durchschnitt', t: 'bool' },
    { sec: 'Farben' },
    { k: 'textColor', label: 'Textfarbe (auto = Thema)', t: 'color', auto: true },
    { k: 'lineColor', label: 'Linienfarbe (auto = Thema)', t: 'color', auto: true },
    { k: 'sma200Color', label: 'Farbe 200-Tage', t: 'color' }, { k: 'sma50Color', label: 'Farbe 50-Tage', t: 'color' },
  ],
  title() { return 'Institutionelle Level'; },
  needs() { return [{ tf: '1D', count: 400 }]; },
  compute(s, c) { const d = c.store('1D'); return { list: d ? institutionalLevels(d.bars, c.now, s) : [] }; },
  draw(s, d, sc, c) {
    const tc = s.textColor === 'auto' ? c.theme.levelText : s.textColor;
    const lc = s.lineColor === 'auto' ? c.theme.levelLine : s.lineColor;
    for (const x of d.list) {
      const col = x.key === 'sma200' ? s.sma200Color : x.key === 'sma50' ? s.sma50Color : lc;
      sc.level({ p: x.price, from: x.from, color: col, dash: x.key.endsWith('o') ? 'dashed' : null, label: x.label, lc: x.sma ? col : tc });
    }
  },
};

// ============================================================================ TQI: Volumen-Kerzen
const volcandles = {
  type: 'volcandles', name: 'Volumen-Kerzen färben', cat: 'tqi', pane: 'main',
  desc: 'Kerzen mit sehr hohem Volumen (Z-Score gegen die letzten 200 Kerzen) einfärben wie in TradingView: Körper, Rand und Docht in der Farbe.',
  defaults: { lookback: 200, sd: 3, sdExtreme: 5, onlyExtreme: false, color: INK2, extremeColor: POC },
  schema: [
    { k: 'lookback', label: 'Vergleich mit letzten X Kerzen', t: 'int', min: 20, max: 5000 },
    { k: 'sd', label: 'Hoch ab x Standardabweichungen', t: 'num', min: 0, max: 100, step: 0.1 },
    { k: 'sdExtreme', label: 'Extrem ab x Standardabweichungen', t: 'num', min: 0, max: 100, step: 0.1 },
    { k: 'onlyExtreme', label: 'Nur extreme Kerzen', t: 'bool' },
    { sec: 'Farben', tab: 'style' },
    { k: 'color', label: 'Farbe hoch', t: 'color' }, { k: 'extremeColor', label: 'Farbe extrem', t: 'color' },
  ],
  title(s) { return `Volumen-Kerzen ${s.lookback} ${n2(s.sd)} ${n2(s.sdExtreme)}`; },
  needs() { return []; },
  compute(s, c) { return { list: volumeCandles(c.bars, s) }; },
  draw(s, d, sc) {
    for (const x of d.list) {
      if (s.onlyExtreme && x.level < 2) continue;
      sc.barColor({ t: x.t, color: x.level === 2 ? s.extremeColor : s.color, prio: 1 });
    }
  },
};

// ============================================================================ Orderflow: Panels
const volume = {
  type: 'volume', name: 'Volumen', cat: 'of', pane: 'own',
  desc: 'Volumen je Kerze, wahlweise nach Kerzenrichtung oder nach Delta (Taker-Kauf − Verkauf) gefärbt.',
  defaults: { mode: 'delta', maLen: 20, ma: true, up: INK2, down: INK },
  schema: [
    { k: 'mode', label: 'Färbung', t: 'select', opts: [['delta', 'nach Delta'], ['dir', 'nach Kerze']] },
    { k: 'ma', label: 'Durchschnitt', t: 'bool' }, { k: 'maLen', label: 'Durchschnitt Länge', t: 'int', min: 2, max: 500 },
    { k: 'up', label: 'Farbe Kauf', t: 'color' }, { k: 'down', label: 'Farbe Verkauf', t: 'color' },
  ],
  plots: [{ key: 'v', kind: 'hist', title: 'Vol' }, { key: 'ma', kind: 'line', title: 'MA', width: 1 }],
  title(s) { return `Volumen${s.mode === 'delta' ? ' (Delta)' : ''}`; },
  needs() { return []; },
  compute(s, c) {
    const n = c.bars.length;
    const v = new Float64Array(n), colors = new Array(n);
    const upA = rgba(s.up, 0.55), dnA = rgba(s.down, 0.55);
    for (let i = 0; i < n; i++) {
      const b = c.bars[i];
      v[i] = b.v;
      const byDelta = s.mode === 'delta' && Number.isFinite(b.bv);
      colors[i] = byDelta ? (2 * b.bv - b.v >= 0 ? upA : dnA) : (b.c >= b.o ? upA : dnA);
    }
    const out = { v: { values: v, colors } };
    if (s.ma) { const m = new Float64Array(n).fill(NaN); let acc = 0; for (let i = 0; i < n; i++) { acc += v[i]; if (i >= s.maLen) acc -= v[i - s.maLen]; if (i >= s.maLen - 1) m[i] = acc / s.maLen; } out.ma = { values: m, color: c.theme.dark ? '#b2b5be' : '#5d606b' }; }
    return { plots: out };
  },
};

const cvdInd = {
  type: 'cvd', name: 'CVD (Cumulative Volume Delta)', cat: 'of', pane: 'own',
  desc: 'Laufende Summe aus Taker-Käufen minus Taker-Verkäufen. Historie nur bei Binance, sonst ab Seitenstart live.',
  defaults: { reset: 'none', style: 'line', color: INK, pos: INK2, neg: INK },
  schema: [
    { k: 'reset', label: 'Zurücksetzen', t: 'select', opts: [['none', 'nie'], ['day', 'jeden Tag'], ['week', 'jede Woche']] },
    { k: 'style', label: 'Darstellung', t: 'select', opts: [['line', 'Linie'], ['hist', 'Delta je Kerze']] },
    { k: 'color', label: 'Farbe (Linie)', t: 'color' },
    { k: 'pos', label: 'Delta positiv (Balken)', t: 'color' },
    { k: 'neg', label: 'Delta negativ (Balken)', t: 'color' },
  ],
  plots: [{ key: 'cvd', kind: 'line', title: 'CVD', width: 2 }, { key: 'd', kind: 'hist', title: 'Δ' }],
  title(s) { return `CVD${s.reset !== 'none' ? ' (' + (s.reset === 'day' ? 'Tag' : 'Woche') + ')' : ''}`; },
  needs() { return []; },
  compute(s, c) {
    const r = cvd(c.bars, { reset: s.reset, offset: c.offset });
    const plots = {};
    if (s.style === 'line') plots.cvd = { values: r.cum, color: s.color };
    else plots.d = { values: r.delta, colors: Array.from(r.delta, x => x >= 0 ? rgba(s.pos || INK2, 0.75) : rgba(s.neg || INK, 0.75)) };
    const note = c.market.delta ? null : 'Delta-Historie nur bei Binance';
    return { plots, note };
  },
};

const oiInd = {
  type: 'oi', name: 'Open Interest', cat: 'of', pane: 'own',
  desc: 'Offene Kontrakte (Perps). Binance liefert die letzten 30 Tage, Bybit mehr.',
  defaults: { unit: 'coin', color: INK },
  schema: [{ k: 'unit', label: 'Einheit', t: 'select', opts: [['coin', 'Coins'], ['usd', 'USD']] }, { k: 'color', label: 'Farbe', t: 'color' }],
  plots: [{ key: 'oi', kind: 'line', title: 'OI', width: 2 }],
  async: 'oi',
  title() { return 'Open Interest'; },
  needs() { return []; },
  compute(s, c) {
    const pts = c.ext('oi');
    if (!c.market.oi) return { plots: {}, note: 'Open Interest gibt es nur für Perps (Binance, Bybit)' };
    if (!pts) return { plots: {}, note: 'lädt …' };
    const vals = stepToBars(c.bars, c.tf, pts.points, s.unit === 'usd' ? (p, b) => (p.usd ?? p.v * b.c) : (p) => p.v);
    return { plots: { oi: { values: vals, color: s.color } } };
  },
};

const fundingInd = {
  type: 'funding', name: 'Funding Rate', cat: 'of', pane: 'own',
  desc: 'Funding der Perps in % je Intervall, plus aktueller Schätzwert.',
  defaults: { pos: INK2, neg: INK },
  schema: [{ k: 'pos', label: 'Farbe positiv', t: 'color' }, { k: 'neg', label: 'Farbe negativ', t: 'color' }],
  plots: [{ key: 'f', kind: 'hist', title: 'Funding %' }],
  async: 'funding',
  title() { return 'Funding Rate %'; },
  needs() { return []; },
  compute(s, c) {
    if (!c.market.funding) return { plots: {}, note: 'Funding gibt es nur für Perps' };
    const pts = c.ext('funding');
    if (!pts) return { plots: {}, note: 'lädt …' };
    const vals = stepToBars(c.bars, c.tf, pts.points, (p) => p.v * 100);
    if (pts.live && Number.isFinite(pts.live.rate) && vals.length) vals[vals.length - 1] = pts.live.rate * 100;
    return { plots: { f: { values: vals, colors: Array.from(vals, x => x >= 0 ? rgba(s.pos, 0.7) : rgba(s.neg, 0.7)) } } };
  },
};

/** Punkte (t, v) als Treppe auf Kerzen legen: Wert des letzten Punkts bis Kerzenende. */
function stepToBars(bars, tf, points, get) {
  const n = bars.length;
  const out = new Float64Array(n).fill(NaN);
  if (!points || !points.length) return out;
  let j = -1;
  const step = tfMs(tf === '1M' ? '1W' : tf);
  for (let i = 0; i < n; i++) {
    const end = bars[i].t + step;
    while (j + 1 < points.length && points[j + 1].t < end) j++;
    if (j >= 0 && bars[i].t - points[j].t < Math.max(step * 3, 9 * 3600e3)) out[i] = get(points[j], bars[i]);
  }
  return out;
}

/** kurz: 1,2M · 345K · 12,5 · 0,85 */
function fmtShort(x) {
  const a = Math.abs(x);
  const f = (v, d) => v.toFixed(d).replace('.', ',');
  if (a >= 1e9) return f(a / 1e9, 1) + 'B';
  if (a >= 1e6) return f(a / 1e6, a >= 1e7 ? 0 : 1) + 'M';
  if (a >= 1e4) return f(a / 1e3, 0) + 'K';
  if (a >= 1e3) return f(a / 1e3, 1) + 'K';
  if (a >= 100) return f(a, 0);
  if (a >= 10) return f(a, 1);
  return f(a, 2);
}
/** Auto-Filter wie ATAS (Stark / Mittel / Schwach): Mindestgröße = Faktor × Durchschnittsvolumen pro Minute (24 Std.).
 *  Gemessen an Binance BTCUSDT Perp (26.11.2026, 8 Stunden über den Tag, Ø 95 BTC/Min.): stark ≈ 1 Order pro Stunde,
 *  mittel ≈ 3–4, schwach ≈ 10 – in ruhigen Stunden weniger, in hektischen mehr. Vorher (fest 200.000 $): ≈ 200 pro Stunde. */
export const BT_AUTO = { strong: 0.6, medium: 0.4, weak: 0.25 };
const BT_LOC = [['any', 'überall'], ['high', 'am Hoch'], ['low', 'am Tief'], ['hl', 'am Hoch oder Tief'], ['body', 'im Kerzenkörper'], ['upper', 'im oberen Docht'], ['lower', 'im unteren Docht']];
/** Preis-Lage in der Kerze (wie ATAS „Price Location“); Hoch/Tief = oberes bzw. unteres Zehntel der Kerze. */
export function btLocOk(loc, p, b) {
  if (!b || loc === 'any') return true;
  const tol = Math.max((b.h - b.l) * 0.1, 1e-12);
  const top = Math.max(b.o, b.c), bot = Math.min(b.o, b.c);
  switch (loc) {
    case 'high': return p >= b.h - tol;
    case 'low': return p <= b.l + tol;
    case 'hl': return p >= b.h - tol || p <= b.l + tol;
    case 'body': return p >= bot && p <= top;
    case 'upper': return p > top;
    case 'lower': return p < bot;
    default: return true;
  }
}
// Big Trades aus dem ATAS Smart Tape. Auto-Filter über die Verteilung der Ordergrößen (wie ATAS „Auto Filter“):
// stark = größte 0,5 %, mittel = 1 %, schwach = 2 % – mindestens 5 Kontrakte.
const BT_TAPE_Q = { strong: 0.995, medium: 0.99, weak: 0.98 };
function bigFromTape(s, c, tp, px) {
  let thr;
  if (s.auto) {
    const vs = [];
    for (const x of tp) if (x.v > 0) vs.push(x.v);
    vs.sort((a, b) => a - b);
    const q = BT_TAPE_Q[s.intensity] ?? BT_TAPE_Q.strong;
    thr = vs.length >= 200 ? Math.max(5, vs[Math.min(vs.length - 1, Math.floor(vs.length * q))]) : 25;
  } else thr = Math.max(1, +s.minVol || 0);
  const maxV = +s.maxVol > 0 ? +s.maxVol : Infinity;
  const mult = c.market?.mult || ATAS_INFO?.mult || 20;
  let list = [];
  for (const x of tp) {
    if (!(x.v >= thr && x.v <= maxV)) continue;
    const p = Number.isFinite(x.p1) ? (Number.isFinite(x.p0) ? (x.p0 + x.p1) / 2 : x.p1) : x.p0;
    if (!Number.isFinite(p)) continue;
    list.push({ t: x.t, p, q: x.v, usd: x.v * p * mult, buy: x.s > 0 });
  }
  if (s.loc && s.loc !== 'any') list = list.filter(x => { const i = c.idx(x.t); return btLocOk(s.loc, x.p, i == null ? null : c.bars[i]); });
  if (s.group === 'bar') {
    const map = new Map();
    for (const x of list) {
      const bt = floorTf(x.t, c.tf), k = bt + (x.buy ? 'b' : 's');
      const g = map.get(k);
      if (g) { g.usd += x.usd; g.q += x.q; g.pq += x.p * x.q; g.n++; } else map.set(k, { t: bt, buy: x.buy, usd: x.usd, q: x.q, pq: x.p * x.q, n: 1 });
    }
    list = [...map.values()].map(g => ({ t: g.t, buy: g.buy, usd: g.usd, q: g.q, p: g.pq / g.q, n: g.n })).sort((a, b) => a.t - b.t);
  }
  const from = tp.length ? tp[0].t : null;
  return { list: list.slice(-s.maxBubbles), thr, note: `≥ ${fmtShort(thr)} Kontrakte · ATAS Smart Tape` + (from ? ` ab ${fmtTime(from, c.tz || 'UTC')}` : ' (wartet auf ATAS …)') };
}

const bigtrades = {
  type: 'bigtrades', name: 'Big Trades', cat: 'of', pane: 'main',
  desc: 'Große Marktorders als Kreise wie ATAS Big Trades (Cumulative Trades: alle Trades mit gleicher Zeit und Seite = eine Order). Auto-Filter Stark/Mittel/Schwach oder feste Mindestgröße in Coins. Live und rückwärts nachgeladen.',
  defaults: { auto: true, intensity: 'strong', minVol: 25, maxVol: 0, loc: 'any', group: 'none', hours: 4, fixed: false, size: 7, minSize: 4, maxSize: 34, text: false, unit: 'coin', buy: INK2 + '73', sell: INK2 + '73', bBuy: INK2 + 'f2', bSell: INK2 + 'f2', bw: 1, textColor: '#ffffff', maxBubbles: 1500 },
  schema: [
    { sec: 'Berechnung (Cumulative Trades)' },
    { k: 'auto', label: 'Auto-Filter', t: 'bool' },
    { k: 'intensity', label: 'Auto-Filter Stärke', t: 'select', opts: [['strong', 'Stark – nur die größten (BTC ≈ 1 pro Std.)'], ['medium', 'Mittel (BTC ≈ 3–4 pro Std.)'], ['weak', 'Schwach (BTC ≈ 10 pro Std.)']], offIf: ['auto', false] },
    { k: 'minVol', label: 'Min. Volumen (Coins)', t: 'num', min: 0, max: 1e9, step: 0.1, offIf: ['auto', true] },
    { k: 'maxVol', label: 'Max. Volumen (0 = ohne)', t: 'num', min: 0, max: 1e9, step: 0.1 },
    { sec: 'Filter' },
    { k: 'loc', label: 'Preis-Lage in der Kerze', t: 'select', opts: BT_LOC },
    { k: 'hours', label: 'Historie nachladen (Stunden)', t: 'int', min: 0, max: 24 },
    { sec: 'Darstellung', tab: 'style' },
    { k: 'group', label: 'Anzeige', t: 'select', opts: [['none', 'jede Order einzeln (wie ATAS)'], ['bar', 'je Kerze zusammengefasst']] },
    { k: 'fixed', label: 'Feste Größe', t: 'bool' },
    { k: 'size', label: 'Größe', t: 'num', min: 1, max: 40, step: 1 },
    { k: 'minSize', label: 'Mindestgröße', t: 'num', min: 1, max: 40, step: 1, offIf: ['fixed', true] },
    { k: 'maxSize', label: 'Maximalgröße', t: 'num', min: 2, max: 80, step: 1, offIf: ['fixed', true] },
    { k: 'text', label: 'Volumen im Kreis anzeigen', t: 'bool' },
    { k: 'unit', label: 'Volumen in', t: 'select', opts: [['coin', 'Coins (wie ATAS)'], ['usd', 'USD']] },
    { sec: 'Innen (Füllung)', tab: 'style' },
    { k: 'buy', label: 'Füllung Kauf', t: 'color' },
    { k: 'sell', label: 'Füllung Verkauf', t: 'color' },
    { sec: 'Außen (Rand)', tab: 'style' },
    { k: 'bBuy', label: 'Rand Kauf', t: 'color' },
    { k: 'bSell', label: 'Rand Verkauf', t: 'color' },
    { k: 'bw', label: 'Randbreite (0 = ohne)', t: 'num', min: 0, max: 6, step: 0.5 },
    { k: 'textColor', label: 'Farbe Zahl', t: 'color' },
    { k: 'maxBubbles', label: 'Max. Kreise', t: 'int', min: 10, max: 10000 },
  ],
  title(s) { return 'Big Trades ' + (s.auto ? 'Auto ' + ({ strong: 'stark', medium: 'mittel', weak: 'schwach' }[s.intensity] || 'stark') : '≥ ' + fmtShort(s.minVol)); },
  needs() { return []; },
  compute(s, c) {
    const px = c.bars[c.bars.length - 1]?.c || 0;
    // NQ über ATAS: Big Trades direkt aus dem ATAS Smart Tape (eine Zeile = eine zusammengefasste Market-Order)
    const tp = c.atasTape ? c.atasTape() : null;
    if (tp) return bigFromTape(s, c, tp, px);
    const amv = c.avgMinVol();
    // Mindestgröße in Coins: Auto = Faktor × Durchschnittsvolumen pro Minute, sonst fest
    let thr = s.auto ? (BT_AUTO[s.intensity] ?? BT_AUTO.strong) * (amv || 0) : +s.minVol || 0;
    if (!(thr > 0)) thr = px > 0 ? c.autoBig() / px : 0;
    const maxV = +s.maxVol > 0 ? +s.maxVol : Infinity;
    let list = c.bigTrades(thr * px * 0.97).filter(x => x.q >= thr && x.q <= maxV);
    if (s.loc && s.loc !== 'any') list = list.filter(x => { const i = c.idx(x.t); return btLocOk(s.loc, x.p, i == null ? null : c.bars[i]); });
    if (s.group === 'bar') {
      // je Kerze und Seite ein Kreis: Summe der großen Orders, Preis = mittlerer Preis (nach Menge)
      const map = new Map();
      for (const x of list) {
        const bt = floorTf(x.t, c.tf), k = bt + (x.buy ? 'b' : 's');
        const g = map.get(k);
        if (g) { g.usd += x.usd; g.q += x.q; g.pq += x.p * x.q; g.n++; }
        else map.set(k, { t: bt, buy: x.buy, usd: x.usd, q: x.q, pq: x.p * x.q, n: 1 });
      }
      list = [...map.values()].map(g => ({ t: g.t, buy: g.buy, usd: g.usd, q: g.q, p: g.pq / g.q, n: g.n })).sort((a, b) => a.t - b.t);
    }
    const info = c.btInfo();
    return { list: list.slice(-s.maxBubbles), thr, note: (thr > 0 ? '≥ ' + fmtShort(thr) + ' ' + c.base + (s.unit === 'usd' && px ? ' (' + fmtShort(thr * px) + ' $)' : '') + ' · ' : '') + info };
  },
  draw(s, d, sc) {
    const lo = Math.min(s.minSize, s.maxSize), hi = Math.max(s.minSize, s.maxSize);
    for (const x of d.list) {
      // Größe wie ATAS: abhängig vom Volumen im Verhältnis zur Mindestgröße (Fläche ~ Volumen), begrenzt durch Min/Max
      const r = s.fixed ? s.size : Math.max(lo, Math.min(hi, s.size * Math.sqrt(x.q / (d.thr || x.q))));
      sc.bubble({ t: x.t, p: x.p, r, fill: rgba(x.buy ? s.buy : s.sell), stroke: s.bw > 0 ? rgba(x.buy ? s.bBuy : s.bSell) : null, lw: s.bw, text: s.text ? fmtShort(s.unit === 'usd' ? x.usd : x.q) : null, tc: rgba(s.textColor || '#ffffff') });
    }
  },
};

const liq = {
  type: 'liq', name: 'Liquidationen', cat: 'of', pane: 'main',
  desc: 'Liquidationen live (Binance Perps). Rot = Longs liquidiert, Grün = Shorts liquidiert.',
  defaults: { minUsd: 10000, long: INK, short: INK2 },
  schema: [{ k: 'minUsd', label: 'Mindestgröße USD', t: 'int', min: 0, max: 100000000 }, { k: 'long', label: 'Farbe Long-Liq.', t: 'color' }, { k: 'short', label: 'Farbe Short-Liq.', t: 'color' }],
  title(s) { return 'Liquidationen ≥ ' + nf(0).format(s.minUsd) + ' $'; },
  needs() { return []; },
  compute(s, c) { return { list: c.liqs().filter(x => x.usd >= s.minUsd), note: c.market.liq ? null : 'nur Binance Perp' }; },
  draw(s, d, sc) {
    for (const x of d.list) sc.mark({ t: x.t, p: x.p, shape: 'diamond', size: Math.max(3, Math.min(10, Math.sqrt(x.usd / 20000) * 3)), color: x.side === 'long' ? s.long : s.short });
  },
};

// ============================================================================ Standard
const ma = {
  type: 'ma', name: 'Gleitender Durchschnitt', cat: 'std', pane: 'main', multi: true,
  desc: 'EMA oder SMA.',
  defaults: { kind: 'ema', length: 200, source: 'close', color: INK, width: 1 },
  schema: [
    { k: 'kind', label: 'Typ', t: 'select', opts: [['ema', 'EMA'], ['sma', 'SMA']] },
    { k: 'length', label: 'Länge', t: 'int', min: 1, max: 2000 },
    { k: 'source', label: 'Quelle', t: 'select', opts: [['close', 'Close'], ...SRC.filter(x => x[0] !== 'close')] },
    { k: 'color', label: 'Farbe', t: 'color' }, { k: 'width', label: 'Linienbreite', t: 'int', min: 1, max: 5 },
  ],
  title(s) { return `${s.kind.toUpperCase()} ${s.length} ${s.source}`; },
  needs() { return []; },
  compute(s, c) { return { v: maLine(c.bars, { length: s.length, type: s.kind, source: s.source }) }; },
  values(s, d, i) { return [{ v: d.v[i], color: s.color }]; },
  draw(s, d, sc) { sc.line(d.v, { color: s.color, width: s.width }); },
};

const bb = {
  type: 'bb', name: 'Bollinger Bänder', cat: 'std', pane: 'main', multi: true,
  desc: 'SMA ± k × Standardabweichung.',
  defaults: { length: 20, mult: 2, source: 'close', color: INK2, fill: 0.06 },
  schema: [
    { k: 'length', label: 'Länge', t: 'int', min: 2, max: 500 }, { k: 'mult', label: 'Multiplikator', t: 'num', min: 0.1, max: 10, step: 0.1 },
    { k: 'source', label: 'Quelle', t: 'select', opts: [['close', 'Close'], ...SRC.filter(x => x[0] !== 'close')] },
    { k: 'color', label: 'Farbe', t: 'color' }, { k: 'fill', label: 'Füllung (Deckkraft)', t: 'num', min: 0, max: 1, step: 0.02 },
  ],
  title(s) { return `BB ${s.length} ${n2(s.mult)}`; },
  needs() { return []; },
  compute(s, c) { return bollinger(c.bars, s); },
  values(s, d, i) { return [{ v: d.mid[i], color: s.color }, { v: d.up[i], color: s.color }, { v: d.dn[i], color: s.color }]; },
  draw(s, d, sc) {
    if (s.fill > 0) sc.fill(d.up, d.dn, { color: rgba(s.color, s.fill) });
    sc.line(d.mid, { color: rgba(s.color, 0.8) });
    sc.line(d.up, { color: s.color }); sc.line(d.dn, { color: s.color });
  },
};

const rsiInd = {
  type: 'rsi', name: 'RSI', cat: 'std', pane: 'own', multi: true,
  desc: 'Relative Strength Index.',
  defaults: { length: 14, color: INK, ob: 70, os: 30 },
  schema: [{ k: 'length', label: 'Länge', t: 'int', min: 2, max: 200 }, { k: 'ob', label: 'Überkauft', t: 'int', min: 50, max: 100 }, { k: 'os', label: 'Überverkauft', t: 'int', min: 0, max: 50 }, { k: 'color', label: 'Farbe', t: 'color' }],
  plots: [{ key: 'rsi', kind: 'line', title: 'RSI', width: 1 }],
  hlines(s) { return [s.ob, 50, s.os]; },
  title(s) { return `RSI ${s.length}`; },
  needs() { return []; },
  compute(s, c) { return { plots: { rsi: { values: rsi(c.bars, s), color: s.color } } }; },
};

const macdInd = {
  type: 'macd', name: 'MACD', cat: 'std', pane: 'own', multi: true,
  desc: 'Moving Average Convergence Divergence.',
  defaults: { fast: 12, slow: 26, signal: 9 },
  schema: [{ k: 'fast', label: 'Schnell', t: 'int', min: 1, max: 200 }, { k: 'slow', label: 'Langsam', t: 'int', min: 1, max: 400 }, { k: 'signal', label: 'Signal', t: 'int', min: 1, max: 200 }],
  plots: [{ key: 'hist', kind: 'hist', title: 'Hist' }, { key: 'line', kind: 'line', title: 'MACD', width: 1 }, { key: 'sig', kind: 'line', title: 'Signal', width: 1 }],
  title(s) { return `MACD ${s.fast} ${s.slow} ${s.signal}`; },
  needs() { return []; },
  compute(s, c) {
    const r = macd(c.bars, s);
    return { plots: { hist: { values: r.hist, colors: Array.from(r.hist, x => x >= 0 ? rgba(INK2, 0.6) : rgba(INK, 0.6)) }, line: { values: r.line, color: INK }, sig: { values: r.sig, color: INK2 } } };
  },
};

const atrInd = {
  type: 'atr', name: 'ATR', cat: 'std', pane: 'own', multi: true,
  desc: 'Average True Range.',
  defaults: { length: 14, color: INK },
  schema: [{ k: 'length', label: 'Länge', t: 'int', min: 1, max: 500 }, { k: 'color', label: 'Farbe', t: 'color' }],
  plots: [{ key: 'atr', kind: 'line', title: 'ATR', width: 1 }],
  title(s) { return `ATR ${s.length}`; },
  needs() { return []; },
  compute(s, c) { return { plots: { atr: { values: atr(c.bars, s), color: s.color } } }; },
};

// ============================================================================ TQI: Session-Boxen (Asia, London, New York)
const SESS_TZ = [['Europe/Berlin', 'Berlin'], ['Europe/London', 'London'], ['America/New_York', 'New York'], ['America/Chicago', 'Chicago'], ['Asia/Tokyo', 'Tokio'], ['UTC', 'UTC']];
const SESS_KEYS = [['a', 'Asia'], ['l', 'London'], ['n', 'New York']];
const sessionsInd = {
  type: 'sessions', name: 'Session-Boxen (Asia, London, New York)', cat: 'tqi', pane: 'main',
  desc: 'Box mit Hoch und Tief je Handels-Session. Hoch/Tief laufen danach weiter bis zur ersten Berührung (wie die Naked Levels).',
  defaults: {
    days: 5, maxTf: '1h', weekend: false, hl: 'touch', mid: false, labels: true, range: false, fillA: 7,
    a_on: true, a_name: 'Asia', a_start: '01:00', a_end: '09:00', a_tz: 'Europe/Berlin', a_col: '#7c4dff',
    l_on: true, l_name: 'London', l_start: '09:00', l_end: '15:30', l_tz: 'Europe/Berlin', l_col: '#2962ff',
    n_on: true, n_name: 'New York', n_start: '09:30', n_end: '16:00', n_tz: 'America/New_York', n_col: '#ff9800',
  },
  schema: [
    { sec: '1 · Allgemein' },
    { k: 'days', label: 'Anzahl Tage', t: 'int', min: 1, max: 60 },
    { k: 'maxTf', label: 'Nur zeigen bis Zeiteinheit', t: 'select', opts: [['15m', '15 Min.'], ['30m', '30 Min.'], ['1h', '1 Std.'], ['4h', '4 Std.']] },
    { k: 'weekend', label: 'Auch am Wochenende', t: 'bool' },
    { k: 'hl', label: 'Hoch / Tief nach der Session', t: 'select', opts: [['touch', 'bis zur ersten Berührung'], ['right', 'immer bis rechts'], ['none', 'nicht zeigen']] },
    { k: 'mid', label: 'Mitte (50 %) zeigen', t: 'bool' },
    { k: 'labels', label: 'Name in der Box', t: 'bool' },
    { k: 'range', label: 'Spanne (Hoch − Tief) im Namen', t: 'bool', offIf: ['labels', false] },
    { k: 'fillA', label: 'Deckkraft der Box (%)', t: 'int', min: 0, max: 60 },
    ...SESS_KEYS.flatMap(([k, n], j) => [
      { sec: `${j + 2} · ${n}` },
      { k: k + '_on', label: 'zeigen', t: 'bool', color: k + '_col' },
      { k: k + '_name', label: 'Name', t: 'text', offIf: [k + '_on', false] },
      { k: k + '_start', label: 'Beginn (HH:MM)', t: 'text', offIf: [k + '_on', false] },
      { k: k + '_end', label: 'Ende (HH:MM)', t: 'text', offIf: [k + '_on', false] },
      { k: k + '_tz', label: 'Zeitzone', t: 'select', opts: SESS_TZ, offIf: [k + '_on', false] },
    ]),
  ],
  title(s) { return 'Sessions ' + SESS_KEYS.filter(([k]) => s[k + '_on']).map(([k]) => s[k + '_name']).join(' '); },
  needs() { return []; },
  compute(s, c) {
    const bars = c.bars;
    if (!bars.length || c.isTpo) return { list: [] };
    if (c.tfMs > tfMs(s.maxTf || '1h')) return { list: [], off: true };
    const lastT = bars[bars.length - 1].t, out = [];
    for (const [k] of SESS_KEYS) {
      if (!s[k + '_on']) continue;
      let S;
      try { S = new Sessions({ mode: 'custom', start: s[k + '_start'], end: s[k + '_end'], tz: s[k + '_tz'] }); } catch { continue; }
      const list = [];
      for (let cur = S.last(lastT + c.tfMs - 1), g = 0; cur && list.length < s.days && g < s.days * 3 + 10; cur = S.last(cur[0] - 1), g++) {
        const wd = new Date(cur[2]).getUTCDay();
        if (!s.weekend && (wd === 0 || wd === 6)) continue;
        list.push(cur);
      }
      for (const [st, en] of list) {
        if (en <= bars[0].t) continue;
        let i = lowerBound(bars, st), hi = -Infinity, lo = Infinity, i0 = i;
        for (; i < bars.length && bars[i].t < en; i++) { const b = bars[i]; if (b.h > hi) hi = b.h; if (b.l < lo) lo = b.l; }
        if (!Number.isFinite(hi) || i === i0) continue;
        const live = lastT + c.tfMs <= en;
        let hiTouch = null, loTouch = null;
        if (!live) for (let j = i; j < bars.length; j++) {
          if (hiTouch == null && bars[j].h >= hi) hiTouch = bars[j].t;
          if (loTouch == null && bars[j].l <= lo) loTouch = bars[j].t;
          if (hiTouch != null && loTouch != null) break;
        }
        out.push({ k, st, en, lastIn: bars[i - 1].t, hi, lo, live, hiTouch, loTouch, name: s[k + '_name'] || '', color: s[k + '_col'] });
      }
    }
    return { list: out };
  },
  draw(s, d, sc, c) {
    const fa = Math.max(0, Math.min(60, +s.fillA || 0)) / 100;
    for (const x of d.list) {
      const col = x.color;
      const lab = s.labels ? (s.range ? `${x.name} ${fmtPrice(x.hi - x.lo)} (${n2((x.hi - x.lo) / x.lo * 100)} %)` : x.name) : null;
      sc.box({ from: x.st, to: x.lastIn, top: x.hi, bottom: x.lo, fill: rgba(col, fa), stroke: rgba(col, 0.55), label: lab, lc: col, labelPos: 'top' });
      if (s.mid) sc.level({ p: (x.hi + x.lo) / 2, from: x.st, to: x.lastIn, color: rgba(col, 0.6), dash: 'dotted' });
      if (x.live || s.hl === 'none') continue;
      for (const [p, touch, tag] of [[x.hi, x.hiTouch, 'H'], [x.lo, x.loTouch, 'L']]) {
        if (s.hl === 'touch' && touch != null) sc.level({ p, from: x.lastIn, to: touch, color: rgba(col, 0.7), dash: 'dotted' });
        else sc.level({ p, from: x.lastIn, color: rgba(col, 0.8), dash: 'dotted', label: `${x.name} ${tag}`, lc: col });
      }
    }
    void c;
  },
};

// ============================================================================ TQI: RTH Initial Balance
const IB_EXT = { none: [], '1': [1], '0.5,1': [0.5, 1], '1,1.5,2': [1, 1.5, 2], '0.5,1,1.5,2,3': [0.5, 1, 1.5, 2, 3], '1,2,3': [1, 2, 3] };
const ibInd = {
  type: 'ib', name: 'RTH Initial Balance (IB)', cat: 'tqi', pane: 'main',
  desc: 'Erste Stunde der US-Hauptsitzung (RTH 09:30–10:30 New York): IB-Hoch, IB-Tief, Mitte und Erweiterungen (Vielfache der IB-Spanne). Zeiten einstellbar.',
  defaults: {
    start: '09:30', ibMin: 60, end: '16:00', tz: 'America/New_York', days: 5, weekdays: true,
    box: true, mid: true, ext: '1,1.5,2', extendTo: 'session', labels: true, labelsPast: false, range: true,
    color: INK, fill: INK2 + '1a', extColor: INK2, midColor: INK2,
  },
  schema: [
    { sec: '1 · Zeiten' },
    { k: 'start', label: 'RTH-Beginn (HH:MM)', t: 'text' },
    { k: 'ibMin', label: 'Länge der IB', t: 'select', opts: [[15, '15 Min.'], [30, '30 Min.'], [60, '60 Min. (Standard)'], [90, '90 Min.'], [120, '2 Std.']] },
    { k: 'end', label: 'RTH-Ende (HH:MM)', t: 'text' },
    { k: 'tz', label: 'Zeitzone', t: 'select', opts: SESS_TZ },
    { k: 'days', label: 'Anzahl Tage', t: 'int', min: 1, max: 60 },
    { k: 'weekdays', label: 'Nur Montag bis Freitag', t: 'bool' },
    { sec: '2 · Anzeige' },
    { k: 'box', label: 'IB als Box (während der IB)', t: 'bool', color: 'fill' },
    { k: 'mid', label: 'IB-Mitte (50 %)', t: 'bool', color: 'midColor' },
    { k: 'ext', label: 'Erweiterungen (× IB-Spanne)', t: 'select', opts: [['none', 'keine'], ['1', '1×'], ['0.5,1', '0,5× 1×'], ['1,1.5,2', '1× 1,5× 2×'], ['1,2,3', '1× 2× 3×'], ['0.5,1,1.5,2,3', '0,5× 1× 1,5× 2× 3×']], color: 'extColor' },
    { k: 'extendTo', label: 'Linien bis', t: 'select', opts: [['session', 'Ende der RTH'], ['right', 'heute bis rechts, sonst RTH-Ende']] },
    { k: 'labels', label: 'Beschriftung (IBH, IBL …)', t: 'bool' },
    { k: 'labelsPast', label: 'auch an vergangenen Tagen', t: 'bool', offIf: ['labels', false] },
    { k: 'range', label: 'IB-Spanne in der Box', t: 'bool' },
    { sec: '3 · Farben', tab: 'style' },
    { k: 'color', label: 'IB-Hoch / -Tief', t: 'color' },
  ],
  title(s) { return `RTH IB ${s.start} ${s.ibMin}m`; },
  needs(s, c) { return c.tfMs <= 5 * MIN ? [] : [{ tf: '5m', count: Math.min(5000, (s.days + 2) * 300) }]; },
  compute(s, c) {
    if (!c.bars.length || c.tfMs >= DAY) return { list: [] };
    const src = c.tfMs <= 5 * MIN ? c.bars : c.store('5m')?.bars;
    if (!src || !src.length) return { list: [] };
    let S;
    try { S = new Sessions({ mode: 'custom', start: s.start, end: s.end, tz: s.tz }); } catch { return { list: [] }; }
    const ibMs = (+s.ibMin || 60) * MIN, lastT = src[src.length - 1].t, step = c.tfMs <= 5 * MIN ? c.tfMs : 5 * MIN;
    const out = [];
    for (let cur = S.last(lastT + step - 1), g = 0; cur && out.length < s.days && g < s.days * 3 + 10; cur = S.last(cur[0] - 1), g++) {
      const [st, en, day] = cur;
      const wd = new Date(day).getUTCDay();
      if (s.weekdays && (wd === 0 || wd === 6)) continue;
      const ibEnd = st + ibMs;
      let i = lowerBound(src, st), hi = -Infinity, lo = Infinity, n = 0;
      for (; i < src.length && src[i].t < ibEnd; i++) { if (src[i].h > hi) hi = src[i].h; if (src[i].l < lo) lo = src[i].l; n++; }
      if (!n) { if (st < src[0].t) break; continue; }
      const live = lastT + step <= ibEnd; // IB läuft noch
      // erster Ausbruch nach der IB (innerhalb der RTH)
      let up = null, dn = null;
      for (let j = i; j < src.length && src[j].t < en; j++) { if (up == null && src[j].h > hi) up = src[j].t; if (dn == null && src[j].l < lo) dn = src[j].t; if (up != null && dn != null) break; }
      out.push({ st, ibEnd, en, hi, lo, live, up, dn, today: lastT < en });
    }
    return { list: out.reverse() };
  },
  draw(s, d, sc, c) {
    const ext = IB_EXT[s.ext] || [];
    const nf2 = (x) => n2(x);
    for (const x of d.list) {
      const R = x.hi - x.lo;
      const to = x.today && s.extendTo === 'right' ? null : x.en - 1;
      const lab = s.labels && (x.today || s.labelsPast);
      if (s.box) sc.box({ from: x.st, to: Math.min(x.ibEnd - 1, c.now), top: x.hi, bottom: x.lo, fill: s.fill, stroke: rgba(s.color, 0.35), label: s.range ? `IB ${fmtPrice(R)} (${nf2(R / x.lo * 100)} %)` : 'IB', lc: s.color, labelPos: 'top' });
      if (x.live) continue;
      sc.level({ p: x.hi, from: x.st, to, color: s.color, width: 1, label: lab ? 'IBH' : null, name: 'IBH', lc: s.color });
      sc.level({ p: x.lo, from: x.st, to, color: s.color, width: 1, label: lab ? 'IBL' : null, name: 'IBL', lc: s.color });
      if (s.mid) sc.level({ p: (x.hi + x.lo) / 2, from: x.st, to, color: s.midColor, dash: 'dotted', label: lab ? 'IB Mitte' : null, name: 'IB Mitte', lc: s.midColor });
      for (const k of ext) {
        const t = String(k).replace('.', ',') + '×';
        sc.level({ p: x.hi + k * R, from: x.ibEnd, to, color: rgba(s.extColor, 0.8), dash: 'dashed', label: lab ? `IBH +${t}` : null, name: `IBH +${t}`, lc: s.extColor });
        sc.level({ p: x.lo - k * R, from: x.ibEnd, to, color: rgba(s.extColor, 0.8), dash: 'dashed', label: lab ? `IBL −${t}` : null, name: `IBL −${t}`, lc: s.extColor });
      }
    }
  },
};

// ============================================================================ Wirtschaftstermine (CPI, FOMC …)
const eventsInd = {
  type: 'events', name: 'Termine: CPI, FOMC, NFP, PPI', cat: 'tqi', pane: 'main',
  desc: 'Senkrechte Linien zu den US-Terminen (Uhrzeit New York, automatisch in deine Zeit umgerechnet). Kommender Termin mit Countdown.',
  defaults: { fomc: true, fomcCol: '#f23645', cpi: true, cpiCol: '#2962ff', nfp: true, nfpCol: '#ff9800', ppi: false, ppiCol: '#7c4dff', next: true, dash: 'dashed', atas: true, atasCol: '#ab47bc', atasImp: 3 },
  schema: [
    { k: 'fomc', label: 'FOMC Zinsentscheid (20:00 dt. Zeit)', t: 'bool', color: 'fomcCol' },
    { k: 'cpi', label: 'CPI Inflation (14:30)', t: 'bool', color: 'cpiCol' },
    { k: 'nfp', label: 'NFP Arbeitsmarkt (14:30)', t: 'bool', color: 'nfpCol' },
    { k: 'ppi', label: 'PPI Erzeugerpreise (14:30)', t: 'bool', color: 'ppiCol' },
    { k: 'next', label: 'Nächsten Termin mit Countdown zeigen', t: 'bool' },
    { k: 'dash', label: 'Linienart', t: 'select', opts: [['dashed', 'gestrichelt'], ['dotted', 'gepunktet'], ['solid', 'durchgezogen']] },
    { sec: 'Wirtschaftskalender aus ATAS (lokale Version)' },
    { k: 'atas', label: 'Weitere US-Termine aus ATAS (Market News)', t: 'bool', color: 'atasCol' },
    { k: 'atasImp', label: 'ab Wichtigkeit', t: 'select', opts: [[3, 'hoch'], [2, 'mittel und hoch'], [1, 'alle']] },
  ],
  title(s) {
    const now = Date.now();
    let next = null;
    for (const [k, ev] of Object.entries(ECON_EVENTS)) {
      if (!s[k]) continue;
      for (const d of ev.days) { const [y, m, dd] = d.split('-').map(Number); const t = zonedTime('America/New_York', y, m, dd, ev.at[0], ev.at[1]); if (t > now && (!next || t < next.t)) next = { t, name: ev.name }; }
    }
    return 'Termine ' + Object.keys(ECON_EVENTS).filter(k => s[k]).map(k => ECON_EVENTS[k].name).join(' ') + (s.next && next ? ` · nächster: ${next.name} ${countdownShort(next.t - now)}` : '');
  },
  needs() { return []; },
  compute(s, c) {
    const list = [];
    for (const [k, ev] of Object.entries(ECON_EVENTS)) {
      if (!s[k]) continue;
      for (const d of ev.days) {
        const [y, m, dd] = d.split('-').map(Number);
        list.push({ k, name: ev.name, t: zonedTime('America/New_York', y, m, dd, ev.at[0], ev.at[1]) });
      }
    }
    // Termine aus dem ATAS-Kalender (nur lokal): doppelte (gleiche Minute wie oben) weglassen
    if (s.atas !== false && c.atas && c.atas.local) {
      const n = c.atas.newsData();
      const have = new Set(list.map(x => Math.round(x.t / MIN)));
      const seen = new Set();
      for (const e of n?.events || []) {
        if (!(e.imp >= +s.atasImp) || !/^(US|USA|United States)$/i.test(e.country || '')) continue;
        const m = Math.round(e.t / MIN);
        if (have.has(m) || seen.has(m)) continue;
        seen.add(m);
        const name = String(e.type || 'Termin').replace(/\s*\(.*?\)\s*/g, ' ').trim();
        const val = e.act != null ? ` ${nf(Math.abs(e.act) >= 100 ? 0 : 1).format(e.act)}${e.est != null ? ' / Prog. ' + nf(Math.abs(e.est) >= 100 ? 0 : 1).format(e.est) : ''}` : '';
        list.push({ k: 'atas', name: (name.length > 26 ? name.slice(0, 25) + '…' : name) + val, t: e.t });
      }
    }
    list.sort((a, b) => a.t - b.t);
    const now = c.now;
    const next = list.find(x => x.t > now) || null;
    return { list, next };
  },
  draw(s, d, sc, c) {
    const first = c.bars[0]?.t ?? 0;
    for (const x of d.list) {
      if (x.t < first - c.tfMs) continue;
      if (x.t > c.now + 45 * DAY) break;
      const col = s[x.k + 'Col'];
      let label = x.name;
      if (s.next && d.next && x === d.next) label += ' · ' + countdownShort(x.t - c.now);
      sc.vline({ t: x.t, color: rgba(col, 0.75), dash: s.dash === 'solid' ? null : s.dash, label, lc: '#ffffff' });
    }
  },
};
function countdownShort(ms) {
  const m = Math.max(0, Math.round(ms / MIN)), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mi = m % 60;
  return d > 0 ? `in ${d}T ${h}h` : h > 0 ? `in ${h}h ${mi}m` : `in ${mi}m`;
}

// ============================================================================ Symbol vergleichen
const compareInd = {
  type: 'compare', name: 'Symbol vergleichen', cat: 'std', pane: 'main', multi: true,
  desc: 'Anderen Coin als Linie über die Kerzen legen – startet am ersten sichtbaren Bar auf gleicher Höhe, rechts die Veränderung in % (wie TradingView „Vergleichen“).',
  defaults: { sym: 'ETH', color: '#ff9800', width: 2 },
  schema: [
    { k: 'sym', label: 'Coin (z. B. ETH, SOL, XRP)', t: 'text' },
    { k: 'color', label: 'Farbe', t: 'color' },
    { k: 'width', label: 'Linienbreite', t: 'width' },
  ],
  title(s) { return 'Vergleich ' + String(s.sym || '').toUpperCase().trim(); },
  needs(s, c) {
    const b = String(s.sym || '').toUpperCase().trim();
    return b && b !== c.base && /^[A-Z0-9]{2,12}$/.test(b) ? [{ tf: c.tf, count: Math.min(5000, c.bars.length + 20), base: b }] : [];
  },
  compute(s, c) {
    const b = String(s.sym || '').toUpperCase().trim();
    if (!b || b === c.base) return null;
    const st = c.symStore(b, c.tf);
    if (!st) return null;
    const ob = st.bars, n = c.bars.length;
    const vals = new Array(n).fill(NaN), ref = new Array(n);
    let j = 0;
    for (let i = 0; i < n; i++) {
      const t = c.bars[i].t;
      ref[i] = c.bars[i].c;
      while (j < ob.length && ob[j].t < t) j++;
      if (j < ob.length && ob[j].t === t) vals[i] = ob[j].c;
    }
    return { vals, ref, sym: b };
  },
  draw(s, d, sc) { sc.line(d.vals, { color: s.color, width: s.width, label: d.sym, rebase: d.ref }); },
};

// ============================================================================ Orderflow: Footprint
const footprintInd = {
  type: 'footprint', name: 'Footprint (Bid × Ask, Delta)', cat: 'of', pane: 'main',
  desc: 'Verkauf (Bid) × Kauf (Ask) der aggressiven Orders je Preisstufe in jeder Kerze – aus den Trades der Börse bzw. den ATAS-Kerzen. Komplett einstellbar: Bid × Ask, Delta je Stufe, Delta-Profil, Volumen; Zellfarben nach Delta oder Volumen; Imbalances, POC, Value Area; Statistik-Tabelle mit Delta, Delta %, Delta-Änderung, Cum Delta, Volumen (unter der Kerze oder unten wie ATAS). Zum Lesen hineinzoomen.',
  defaults: {
    mode: 'bidask', fill: 'auto', barScale: 'all', row: 0, width: 94, candle: true, fontSize: 0, numSpacing: 60, hideZero: false, outline: false, unit: 'coin', vince: false,
    deltaHi: 0, strong: false, strongPct: 6, strongMin: 0, strongCol: '#ff9500', statsPos: 'candle', statsOrder: 'std', stats: true, sDelta: true, sVol: true, sDeltaPct: false, sDeltaChg: false, sCum: false, sBuy: false, sSell: false,
    ratio: 250, minImb: 0, imbStyle: 'text', stacked: true, stackN: 3,
    poc: true, pocCol: POC, pocStyle: 'box', va: false, vaCol: '#787b86', vaPct: 70,
    hours: 2, maxTf: '1h',
    bidCol: '#f23645', askCol: '#089981', posCol: '#089981', negCol: '#f23645', imbBuyCol: '#00c853', imbSellCol: '#ff1744', txtOwn: false, txtCol: '#d1d4dc',
  },
  schema: [
    { sec: '1 · Darstellung' },
    { k: 'vince', label: 'Wie WEB3 Vince zeigen: als Profile (Volumen-Balken je Preisstufe), Werte in US-Dollar, POC jeder Kerze – aus: wieder deine Einstellungen unten', t: 'bool' },
    { k: 'unit', label: 'Werte in', t: 'select', opts: [['coin', 'Coins (Stückzahl)'], ['usd', 'US-Dollar (Stückzahl × Preis)']], offIf: ['vince', true] },
    { k: 'mode', label: 'Anzeige', t: 'select', opts: [['bidask', 'Bid × Ask (wie ATAS BidAsk)'], ['bidaskDelta', 'Bid × Ask + Delta je Stufe'], ['profile', 'Bid × Ask mit Volumen-Balken (wie ATAS Cluster)'], ['delta', 'Delta je Preisstufe'], ['deltaProfile', 'Delta-Profil (Balken links − / rechts +)'], ['volume', 'Volumen je Preisstufe']] },
    { k: 'fill', label: 'Zellen einfärben nach', t: 'select', opts: [['auto', 'automatisch (passend zur Anzeige)'], ['delta', 'Delta der Stufe'], ['deltaSolid', 'Delta der Stufe, volle Farbe (ohne Abstufung)'], ['deltaBar', 'Delta der Stufe als Balken (je größer, desto länger)'], ['dominance', 'Kauf/Verkauf-Überhang in %'], ['volume', 'Volumen (grau)'], ['volumeBar', 'Volumen als Balken (grau)'], ['profile', 'Volumen-Balken, Farbe nach Überhang'], ['none', 'gar nicht']] },
    { k: 'barScale', label: 'Delta-Balken: volle Länge hat', t: 'select', opts: [['all', 'das stärkste Delta aller sichtbaren Kerzen (vergleichbar)'], ['bar', 'das stärkste Delta jeder Kerze']], onIf: ['fill', 'deltaBar'] },
    { k: 'row', label: 'Preisstufe (0 = automatisch nach Zoom)', t: 'num', min: 0, max: 100000, step: 0.01 },
    { k: 'width', label: 'Breite der Kerze (% des Abstands)', t: 'int', min: 40, max: 100 },
    { k: 'candle', label: 'Schmale Kerze links (Docht + Körper)', t: 'bool' },
    { k: 'outline', label: 'Rahmen um die Kerze in Delta-Farbe', t: 'bool' },
    { k: 'fontSize', label: 'Schriftgröße (0 = automatisch)', t: 'int', min: 0, max: 18 },
    { k: 'numSpacing', label: 'Zahlen ab Kerzenbreite (Pixel)', t: 'int', min: 30, max: 200 },
    { k: 'hideZero', label: 'Nullen ausblenden', t: 'bool' },
    { sec: '2 · Delta & Statistik' },
    { k: 'deltaHi', label: 'Delta fett/farbig ab (0 = aus)', t: 'num', min: 0, max: 1e9, step: 1 },
    { k: 'strong', label: 'Starkes Delta markieren: Rahmen um die Preisstufe und um das Delta der Kerze in der Tabelle', t: 'bool', color: 'strongCol' },
    { k: 'strongPct', label: 'Stark = die größten … % der sichtbaren Preisstufen', t: 'int', min: 1, max: 30, offIf: ['strong', false] },
    { k: 'strongMin', label: 'Oder feste Grenze: Delta je Preisstufe ab … (0 = automatisch nach %)', t: 'num', min: 0, max: 1e9, step: 0.1, offIf: ['strong', false] },
    { k: 'statsPos', label: 'Statistik', t: 'select', opts: [['candle', 'unter jeder Kerze'], ['bottom', 'Tabelle unten im Chart (wie ATAS Cluster Statistic)'], ['off', 'aus']] },
    { k: 'statsOrder', label: 'Reihenfolge der Tabelle', t: 'select', opts: [['std', 'Delta zuerst'], ['atas', 'wie ATAS (Ask, Bid, Delta, …)']] },
    { k: 'sDelta', label: 'Delta', t: 'bool' },
    { k: 'sDeltaPct', label: 'Delta % (Delta / Volumen)', t: 'bool' },
    { k: 'sDeltaChg', label: 'Delta-Änderung zur Vorkerze', t: 'bool' },
    { k: 'sCum', label: 'Cum Delta (seit Tagesbeginn, sonst ab der ersten geladenen Kerze)', t: 'bool' },
    { k: 'sVol', label: 'Volumen', t: 'bool' },
    { k: 'sBuy', label: 'Kaufvolumen (Ask)', t: 'bool' },
    { k: 'sSell', label: 'Verkaufsvolumen (Bid)', t: 'bool' },
    { sec: '3 · Imbalances (diagonal)' },
    { k: 'ratio', label: 'Imbalance ab (%)', t: 'int', min: 110, max: 2000 },
    { k: 'minImb', label: 'Mindestvolumen, 0 = aus', t: 'num', min: 0, max: 1e9, step: 0.001 },
    { k: 'imbStyle', label: 'Imbalance zeigen als', t: 'select', opts: [['text', 'farbige, fette Zahl'], ['cell', 'farbige Zelle'], ['both', 'beides']] },
    { k: 'stacked', label: 'Gestapelte Imbalances als Balken am Rand', t: 'bool' },
    { k: 'stackN', label: 'Gestapelt ab (Stufen)', t: 'int', min: 2, max: 10 },
    { sec: '4 · POC & Value Area je Kerze' },
    { k: 'poc', label: 'POC je Kerze', t: 'bool', color: 'pocCol' },
    { k: 'pocStyle', label: 'POC als', t: 'select', opts: [['box', 'Rahmen'], ['fill', 'gefüllte Zelle'], ['line', 'Linie']] },
    { k: 'va', label: 'Value Area als Strich rechts', t: 'bool', color: 'vaCol' },
    { k: 'vaPct', label: 'Value Area (%)', t: 'int', min: 10, max: 100 },
    { sec: '5 · Daten' },
    { k: 'hours', label: 'Historie laden (Stunden, 0 = aus) – Binance lädt stattdessen, was du ansiehst (Perp: letzte 48 Std.)', t: 'int', min: 0, max: 24 },
    { k: 'maxTf', label: 'Nur zeigen bis Zeiteinheit', t: 'select', opts: [['5m', '5 Min.'], ['15m', '15 Min.'], ['1h', '1 Std.'], ['4h', '4 Std.']] },
    { sec: 'Farben', tab: 'style' },
    { k: 'bidCol', label: 'Verkauf (Bid)', t: 'color' }, { k: 'askCol', label: 'Kauf (Ask)', t: 'color' },
    { k: 'posCol', label: 'Delta positiv', t: 'color' }, { k: 'negCol', label: 'Delta negativ', t: 'color' },
    { k: 'imbBuyCol', label: 'Imbalance Kauf', t: 'color' }, { k: 'imbSellCol', label: 'Imbalance Verkauf', t: 'color' },
    { k: 'txtOwn', label: 'Eigene Textfarbe', t: 'bool', color: 'txtCol' },
  ],
  title(s) { return 'Footprint ' + (s.vince ? 'wie Vince (Profile, US-Dollar)' : ({ profile: 'Bid × Ask', bidask: 'Bid × Ask', bidaskDelta: 'Bid × Ask + Δ', delta: 'Delta', deltaProfile: 'Delta-Profil', volume: 'Volumen' }[s.mode] || '') + (s.unit === 'usd' ? ' US-Dollar' : '')) + ' ' + s.ratio + ' %'; },
  needs() { return []; },
  compute(s, c) {
    const fp = c.fp();
    if (c.isTpo || c.tfMs > tfMs(s.maxTf || '1h')) return { bars: [], rb: 1, note: 'nur bis ' + s.maxTf };
    if (!fp) return { bars: [], rb: 1, note: 'lädt …' };
    const bars = c.bars, out = [], n = bars.length;
    // Ab 1.9.15 nur der sichtbare Bereich (mit Rand) – dafür überall in der Historie, nicht nur am Ende. Gezeigt wird
    // jede Kerze, zu der Trades da sind; „partial“ = noch nicht vollständig geladen.
    const [v0, v1] = c.vis ? c.vis(240) : [Math.max(0, n - 800), n - 1];
    if (c.fpWin) c.fpWin([v0, v1]);
    const covered = fp.covered || ((t0) => t0 >= fp.from), some = fp.some || ((t0, t1) => t1 > fp.from);
    for (let i = v1; i >= v0; i--) {
      const b = bars[i], t1 = b.t + c.tfMs;
      if (!some(b.t, t1)) continue;
      const cells = fp.bar(b.t, t1);
      if (!cells.size) continue;
      out.push({ i, t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, cells, partial: !covered(b.t, t1) });
    }
    out.reverse();
    // Cum Delta wie die Session-Delta in ATAS: seit Beginn der Session (Tag). Ist der Tag nicht lückenlos geladen, ab der
    // ersten geladenen Kerze des zusammenhängenden Stücks. cum0 = Stand vor der Kerze, gap = Kerze davor fehlt.
    let prev = null, sess = null;
    for (const x of out) {
      const ss = c.sessStart ? c.sessStart(x.t) : 0;
      const adj = prev != null && x.i === prev + 1;
      if (!adj || ss !== sess) {
        if (!adj) x.gap = true;
        if (fp.tot && fp.start) {
          const a = fp.start(x.t - 1), from = Math.max(ss, a == null ? x.t : a);
          const tt = from < x.t ? fp.tot(from, x.t) : [0, 0];
          x.cum0 = tt[1] - tt[0];
        } else x.cum0 = 0;
      }
      prev = x.i; sess = ss;
    }
    return { bars: out, rb: fp.rb, full: fp.src === 'trev', note: fp.note || (fp.src === 'atas' ? 'aus den ATAS-Kerzen (volle Historie)' : c.btInfo()) };
  },
  draw(s, d, sc) {
    if (!d.bars.length) return;
    // „Wie WEB3 Vince“ (ab 1.9.21, Schalter): als Profile, Werte in US-Dollar, POC je Kerze – die eigenen Einstellungen bleiben
    let o = s.vince ? { ...s, mode: 'profile', fill: 'auto', poc: true, unit: 'usd' } : s, bars = d.bars;
    // Werte in US-Dollar: jede Zelle mal ihren Preis; Grenzen, die in Coins eingestellt sind, gehen mit dem Kurs mit
    if (o.unit === 'usd') {
      const rb = d.rb, px = bars[bars.length - 1].c;
      bars = bars.map(b => {
        const cells = new Map();
        for (const [r, c] of b.cells) { const p = r * rb; cells.set(r, [c[0] * p, c[1] * p]); }
        return { ...b, cells, ...(b.cum0 != null ? { cum0: b.cum0 * b.o } : {}) };
      });
      o = { ...o, minImb: (+o.minImb || 0) * px, deltaHi: (+o.deltaHi || 0) * px, strongMin: (+o.strongMin || 0) * px };
    }
    sc.footprint({ bars, rb: d.rb, o, full: !!d.full });
  },
};

// ============================================================================ Orderflow: Speed of Tape & Deep Effort Zones
// Speed of Tape wie DeepCharts: Volumen (oder Anzahl Orders/Trades) in einem gleitenden Fenster von N Sekunden.
// Je Kerze das schnellste Fenster („Spitze“) mit dessen Delta (Farbe) bzw. der Durchschnitt aller Fenster.
// Filter wie DeepCharts: Filter Min / Filter Max und Standardabweichung (über die letzten Kerzen).
// Quelle: ATAS Smart Tape (NQ, lokal) bzw. alle Trades der Börse (Krypto).
function tapeSpeed(c, secs, input) {
  const memo = c._speed || (c._speed = new Map());
  const key = secs + '|' + input;
  if (memo.has(key)) return memo.get(key);
  const n = c.bars.length;
  const r = { peak: new Float64Array(n).fill(NaN), pdel: new Float64Array(n).fill(NaN), avg: new Float64Array(n).fill(NaN), part: new Uint8Array(n), live: NaN, liveD: NaN, src: null, from: Infinity };
  memo.set(key, r);
  const ts = c.tapeSec ? c.tapeSec() : null;
  if (!ts || !ts.sec || !ts.sec.size || !n) return r;
  r.src = ts; r.from = ts.from;
  const sec = ts.sec, W = Math.max(1, Math.round(secs) || 10), tf = c.tfMs, now = Math.min(c.now ?? Date.now(), Date.now());
  let i0 = n - 1; while (i0 > 0 && c.bars[i0 - 1].t + tf > ts.from) i0--;
  const ring = new Float64Array(W), ringD = new Float64Array(W);
  for (let i = i0; i < n; i++) {
    const b = c.bars[i];
    if (b.t + tf <= ts.from) continue;
    const s0 = Math.floor(b.t / 1000), s1 = Math.floor(Math.min(b.t + tf, now) / 1000) + 1;
    ring.fill(0); ringD.fill(0);
    let wv = 0, wd = 0, k = 0, best = -1, bestD = 0, sum = 0, cnt = 0;
    for (let st = s0 - W + 1; st < s1; st++) {
      const a = sec.get(st);
      const v = a ? (input === 'orders' ? a[2] : a[0] + a[1]) : 0, dv = a ? a[1] - a[0] : 0;
      wv += v - ring[k]; wd += dv - ringD[k]; ring[k] = v; ringD[k] = dv; k = (k + 1) % W;
      if (st >= s0) { if (wv > best) { best = wv; bestD = wd; } sum += wv; cnt++; }
    }
    r.peak[i] = Math.max(0, best); r.pdel[i] = bestD; r.avg[i] = cnt ? sum / cnt : 0; r.part[i] = b.t < ts.from ? 1 : 0;
    if (i === n - 1) { r.live = wv; r.liveD = wd; }
  }
  return r;
}
/** Schwelle je Kerze: Filter Min und/oder Mittelwert + k·Standardabweichung der letzten L Werte. */
function speedThreshold(vals, s, L = 100) {
  const n = vals.length, thr = new Float64Array(n).fill(NaN), k = +s.sd || 0, fmin = +s.fmin || 0;
  let sum = 0, sq = 0, m = 0;
  const q = [];
  for (let i = 0; i < n; i++) {
    let t = fmin > 0 ? fmin : 0;
    if (k > 0 && m >= 10) { const mean = sum / m, sd = Math.sqrt(Math.max(0, sq / m - mean * mean)); t = Math.max(t, mean + k * sd); }
    thr[i] = t > 0 ? t : NaN;
    const v = vals[i];
    if (Number.isFinite(v)) { q.push(v); sum += v; sq += v * v; m++; if (q.length > L) { const o = q.shift(); sum -= o; sq -= o * o; m--; } }
  }
  return thr;
}
const SPEED_SCHEMA = [
  { sec: '1 · Berechnung (wie DeepCharts)' },
  { k: 'input', label: 'Input Data', t: 'select', opts: [['volume', 'Volumen'], ['orders', 'Orders / Trades (Anzahl)']] },
  { k: 'secs', label: 'Number Seconds (Fenster in Sekunden)', t: 'int', min: 1, max: 600 },
  { k: 'value', label: 'Wert je Kerze', t: 'select', opts: [['peak', 'schnellstes Fenster der Kerze (Spitze)'], ['avg', 'Durchschnitt der Fenster']] },
  { k: 'fmin', label: 'Filter Min (0 = aus)', t: 'num', min: 0, max: 1e9, step: 1 },
  { k: 'fmax', label: 'Filter Max (0 = aus)', t: 'num', min: 0, max: 1e9, step: 1 },
  { k: 'sd', label: 'Std Dev Filter (× Standardabweichung, 0 = aus)', t: 'num', min: 0, max: 10, step: 0.1 },
  { sec: 'Farben', tab: 'style' },
  { k: 'bull', label: 'Bull (Delta positiv)', t: 'color' }, { k: 'bear', label: 'Bear (Delta negativ)', t: 'color' },
];
const SPEED_DEF = { input: 'volume', secs: 10, value: 'peak', fmin: 0, fmax: 0, sd: 2, bull: '#26c6da', bear: '#ec407a', hours: 2 };
function speedCompute(s, c) {
  const r = tapeSpeed(c, +s.secs || 10, s.input);
  const vals = s.value === 'avg' ? r.avg : r.peak;
  const thr = speedThreshold(vals, s);
  const fmax = +s.fmax || 0;
  const ok = new Uint8Array(vals.length);
  for (let i = 0; i < vals.length; i++) { const v = vals[i]; ok[i] = Number.isFinite(v) && v > 0 && (!Number.isFinite(thr[i]) || v >= thr[i]) && (!(fmax > 0) || v <= fmax) && Number.isFinite(thr[i]) ? 1 : 0; }
  const unit = s.input === 'orders' ? (r.src?.what || 'Orders') : 'Volumen';
  const note = !r.src ? (c.market?.local ? 'wartet auf das Smart Tape aus ATAS …' : 'sammelt Trades … (Historie lädt)')
    : `${unit} je ${s.secs} Sek. · Daten ab ${fmtTime(r.from, c.tz || 'UTC')}` + (Number.isFinite(r.live) ? ` · jetzt ${nf(0).format(Math.round(r.live))}` : '');
  return { vals, thr, ok, pdel: r.pdel, part: r.part, note };
}

const speedTapeInd = {
  type: 'speedtape', name: 'Speed of Tape (Histogramm)', cat: 'of', pane: 'own',
  desc: 'Wie schnell das Tape läuft – wie DeepCharts „Speed of Tape (Instant)“: Volumen (oder Anzahl Orders) im gleitenden Fenster von N Sekunden (Standard 10). Je Kerze das schnellste Fenster, Farbe nach Delta (Kauf türkis, Verkauf pink). Hell = über dem Filter (Mittelwert + k × Standardabweichung bzw. Filter Min/Max). Hohe Balken bestätigen Ausbrüche, immer kürzere Balken nach einem langen Move deuten auf Erschöpfung. NQ: aus dem ATAS Smart Tape.',
  defaults: { ...SPEED_DEF },
  schema: SPEED_SCHEMA,
  plots: [{ key: 'sp', kind: 'hist', title: 'Speed' }, { key: 'thr', kind: 'line', title: 'Filter', width: 1 }],
  title(s) { return `Speed of Tape ${s.secs} s · ${s.input === 'orders' ? 'Orders' : 'Volumen'}`; },
  needs() { return []; },
  compute(s, c) {
    const d = speedCompute(s, c);
    const colors = new Array(d.vals.length);
    for (let i = 0; i < d.vals.length; i++) {
      const col = (d.pdel[i] ?? 0) >= 0 ? s.bull : s.bear;
      colors[i] = rgba(col, d.ok[i] ? 0.95 : d.part[i] ? 0.2 : 0.38);
    }
    return { plots: { sp: { values: d.vals, colors }, thr: { values: d.thr, color: c.theme.dark ? 'rgba(209,212,220,.55)' : 'rgba(19,23,34,.5)' } }, note: d.note };
  },
};

const speedMarkInd = {
  type: 'speedmark', name: 'Speed of Tape (Kerzen markieren)', cat: 'of', pane: 'main',
  desc: 'Wie DeepCharts „Speed of Tape“: markiert Kerzen, in denen das Tape über dem Filter lief (schnellstes N-Sekunden-Fenster ≥ Mittelwert + k × Standardabweichung bzw. Filter Min, ≤ Filter Max). Rahmen und Füllung nach Delta: Bull = Käufer beschleunigen, Bear = Verkäufer beschleunigen.',
  defaults: { ...SPEED_DEF, fill: 0.18 },
  schema: [...SPEED_SCHEMA, { k: 'fill', label: 'Füllung (Deckkraft)', t: 'num', min: 0, max: 1, step: 0.02 }],
  title(s) { return `Speed of Tape ${s.secs} s ≥ ${s.sd > 0 ? n2(s.sd) + 'σ' : s.fmin}`; },
  needs() { return []; },
  compute(s, c) { const d = speedCompute(s, c); return { ok: d.ok, pdel: d.pdel, note: d.note }; },
  draw(s, d, sc, c) {
    for (let i = 0; i < d.ok.length; i++) {
      if (!d.ok[i]) continue;
      const b = c.bars[i], col = (d.pdel[i] ?? 0) >= 0 ? s.bull : s.bear;
      sc.barBox({ i, top: b.h, bottom: b.l, fill: rgba(col, +s.fill || 0), stroke: rgba(col, 0.95), wf: 1.35 });
    }
  },
};

// Deep Effort Zones – nachgebaut nach DeepCharts „Deep-M Effort (NQ)“ (Formel nicht veröffentlicht; beschrieben sind:
// Zonen für den Weg des geringsten Widerstands, grün = aufwärts, lila = abwärts, eingebauter gleitender Durchschnitt).
// Hier: Kerzen mit ungewöhnlich viel Effort (Volumen, Tape-Tempo, Delta als z-Werte über die letzten Kerzen) werden zur Zone.
// Richtung = Ergebnis der Kerze (Schluss oben/unten). Lief das Delta gegen das Ergebnis, sind die Aggressoren gefangen
// (Effort ohne Ergebnis, Wyckoff) – die Zone zeigt dann ebenfalls den Weg des geringsten Widerstands. Zone = Kern der Kerze
// (50 % des Volumens um den POC aus dem Footprint, sonst der Kerzenkörper), läuft bis ein Schlusskurs sie durchbricht.
const effortInd = {
  type: 'effort', name: 'Deep Effort Zones (wie DeepCharts)', cat: 'of', pane: 'main',
  desc: 'Nachbau von DeepCharts „Deep-M Effort“: Zonen, an denen außergewöhnlich viel Aufwand (Volumen, Tempo des Tapes, Delta) gehandelt wurde. Grün = Weg des geringsten Widerstands nach oben, lila = nach unten. „gefangen“ = Delta lief gegen das Ergebnis (Effort ohne Ergebnis). Die Zone bleibt, bis ein Schlusskurs sie durchbricht – Stopps lassen sich hinter Effort-Zonen nachziehen. Dazu der gleitende Durchschnitt mit Farbwechsel. DeepCharts nutzt dafür 40-Range-Kerzen; hier auf Zeitkerzen (z. B. 1 Min.).',
  defaults: { thr: 1.8, look: 100, useSpeed: true, secs: 10, minDelta: 1, zone: 'core', maxZones: 12, broken: false, maxBars: 400, labels: true, bull: '#00e676', bear: '#b05cff', opacity: 0.16, ma: true, maKind: 'ema', maLen: 21, maColor: 'slope', maWidth: 2, hours: 2 },
  schema: [
    { sec: '1 · Effort' },
    { k: 'thr', label: 'Effort ab (z-Wert, höher = seltener)', t: 'num', min: 0.5, max: 6, step: 0.1 },
    { k: 'look', label: 'Vergleich mit den letzten Kerzen', t: 'int', min: 20, max: 1000 },
    { k: 'useSpeed', label: 'Tempo des Tapes einrechnen (Speed of Tape)', t: 'bool' },
    { k: 'secs', label: 'Tempo-Fenster (Sekunden)', t: 'int', min: 1, max: 600 },
    { k: 'minDelta', label: '|Delta| mind. × Durchschnitt', t: 'num', min: 0, max: 10, step: 0.1 },
    { sec: '2 · Zonen' },
    { k: 'zone', label: 'Zone', t: 'select', opts: [['core', 'Kern der Kerze (50 % Volumen um den POC)'], ['body', 'Kerzenkörper'], ['wick', 'ganze Kerze (Hoch–Tief)']] },
    { k: 'maxZones', label: 'Max. offene Zonen', t: 'int', min: 1, max: 100 },
    { k: 'maxBars', label: 'Zone höchstens (Kerzen)', t: 'int', min: 10, max: 5000 },
    { k: 'broken', label: 'Durchbrochene Zonen weiter zeigen', t: 'bool' },
    { k: 'labels', label: 'Beschriftung (E / gefangen)', t: 'bool' },
    { sec: '3 · Gleitender Durchschnitt' },
    { k: 'ma', label: 'Gleitender Durchschnitt', t: 'bool' },
    { k: 'maKind', label: 'Typ', t: 'select', opts: [['ema', 'EMA'], ['sma', 'SMA']] },
    { k: 'maLen', label: 'Länge', t: 'int', min: 2, max: 500 },
    { k: 'maColor', label: 'Auto Color', t: 'select', opts: [['slope', 'Slope (steigend grün, fallend lila)'], ['price', 'Kurs über/unter der Linie'], ['none', 'eine Farbe']] },
    { k: 'maWidth', label: 'Linienbreite', t: 'int', min: 1, max: 5 },
    { sec: 'Farben', tab: 'style' },
    { k: 'bull', label: 'Ask Color (Weg nach oben)', t: 'color' }, { k: 'bear', label: 'Bid Color (Weg nach unten)', t: 'color' },
    { k: 'opacity', label: 'Opacity', t: 'num', min: 0, max: 1, step: 0.02 },
  ],
  title(s) { return `Deep Effort Zones ${n2(s.thr)}σ${s.ma ? ' · ' + s.maKind.toUpperCase() + ' ' + s.maLen : ''}`; },
  needs() { return []; },
  compute(s, c) {
    const bars = c.bars, n = bars.length, L = Math.max(20, +s.look || 100);
    const fp = c.fp ? c.fp() : null;
    const delta = new Float64Array(n).fill(NaN);
    for (let i = 0; i < n; i++) {
      const b = bars[i];
      if (Number.isFinite(b.bv) && b.v > 0) { delta[i] = 2 * b.bv - b.v; continue; }
      if (fp && b.t + c.tfMs > fp.from) { const cells = fp.bar(b.t, b.t + c.tfMs); if (cells && cells.size) { let d = 0; for (const x of cells.values()) d += x[1] - x[0]; delta[i] = d; } }
    }
    const sp = s.useSpeed ? tapeSpeed(c, +s.secs || 10, 'volume').peak : null;
    // gleitende Statistik (Mittel, Standardabweichung) über die letzten L Kerzen
    const roll = (get) => {
      const mu = new Float64Array(n).fill(NaN), sd = new Float64Array(n).fill(NaN);
      let sum = 0, sq = 0, m = 0; const q = [];
      for (let i = 0; i < n; i++) {
        if (m >= Math.min(20, L)) { const me = sum / m; mu[i] = me; sd[i] = Math.sqrt(Math.max(1e-12, sq / m - me * me)); }
        const v = get(i);
        if (Number.isFinite(v)) { q.push(v); sum += v; sq += v * v; m++; if (q.length > L) { const o = q.shift(); sum -= o; sq -= o * o; m--; } }
      }
      return { mu, sd };
    };
    const rv = roll(i => bars[i].v), rd = roll(i => Math.abs(delta[i])), rs = sp ? roll(i => sp[i]) : null;
    const zones = [];
    const rb = fp?.rb || c.market?.tick || 0;
    for (let i = 1; i < n; i++) {
      const b = bars[i];
      if (!Number.isFinite(rv.mu[i]) || !(b.v > 0)) continue;
      const zs = [(b.v - rv.mu[i]) / rv.sd[i]];
      const ad = Math.abs(delta[i]);
      if (Number.isFinite(ad) && Number.isFinite(rd.mu[i])) zs.push((ad - rd.mu[i]) / rd.sd[i]);
      if (rs && Number.isFinite(sp[i]) && Number.isFinite(rs.mu[i])) zs.push((sp[i] - rs.mu[i]) / rs.sd[i]);
      const E = zs.reduce((a, x) => a + x, 0) / zs.length;
      if (E < (+s.thr || 1.8)) continue;
      if (Number.isFinite(ad) && Number.isFinite(rd.mu[i]) && ad < (+s.minDelta || 0) * rd.mu[i]) continue;
      const rng = b.h - b.l, clv = rng > 0 ? (b.c - b.l) / rng : 0.5;
      const dir = clv >= 0.5 ? 1 : -1;
      const dl = delta[i];
      const trapped = Number.isFinite(dl) && dl !== 0 && Math.sign(dl) !== dir;
      // Zone: Kern (50 % Volumen um den POC) aus dem Footprint, sonst Körper bzw. ganze Kerze
      let top = Math.max(b.o, b.c), bot = Math.min(b.o, b.c);
      if (s.zone === 'wick') { top = b.h; bot = b.l; }
      else if (s.zone === 'core' && fp) {
        const cells = fp.bar(b.t, b.t + c.tfMs);
        if (cells && cells.size) {
          const lv = [...cells.entries()].map(([k, x]) => [k, x[0] + x[1]]).sort((a, z) => a[0] - z[0]);
          let tot = 0, pi = 0; lv.forEach(([, v], j) => { tot += v; if (v > lv[pi][1]) pi = j; });
          let lo = pi, hi = pi, acc = lv[pi][1];
          while (acc < tot * 0.5 && (lo > 0 || hi < lv.length - 1)) { const dn = lo > 0 ? lv[lo - 1][1] : -1, up = hi < lv.length - 1 ? lv[hi + 1][1] : -1; if (up >= dn) { hi++; acc += up; } else { lo--; acc += dn; } }
          bot = lv[lo][0] * fp.rb; top = (lv[hi][0] + 1) * fp.rb;
        }
      }
      // sichtbar bleiben: mindestens 2 Stufen bzw. ein Viertel der Kerzenspanne (innerhalb Hoch–Tief)
      const minH = Math.max(2 * (rb || 0), rng * 0.25);
      if (top - bot < minH) { const m = (top + bot) / 2, h = minH / 2; top = Math.min(b.h, m + h); bot = Math.max(b.l, m - h); if (top - bot < minH) { if (top >= b.h) bot = Math.max(b.l, top - minH); else top = Math.min(b.h, bot + minH); } }
      zones.push({ i, t: b.t, top, bot, dir, trapped, E, end: null, endT: null });
    }
    // Lebensdauer: bis ein Schlusskurs die Zone gegen die Richtung durchbricht (grün: Schluss darunter, lila: Schluss darüber)
    const maxBars = Math.max(10, +s.maxBars || 400);
    for (const z of zones) {
      for (let j = z.i + 1; j < n && j <= z.i + maxBars; j++) {
        const cl = bars[j].c;
        if ((z.dir > 0 && cl < z.bot) || (z.dir < 0 && cl > z.top)) { z.end = j; z.endT = bars[j].t; break; }
      }
      if (z.end == null && z.i + maxBars < n - 1) { z.end = z.i + maxBars; z.endT = bars[z.end].t; z.expired = true; }
    }
    const open = zones.filter(z => z.end == null).slice(-Math.max(1, +s.maxZones || 12));
    const shown = s.broken ? zones.filter(z => z.end != null && !z.expired).slice(-Math.max(1, +s.maxZones || 12)).concat(open) : open;
    // gleitender Durchschnitt mit Farbwechsel
    let ma = null, up = null, dn = null;
    if (s.ma) {
      ma = maLine(bars, { length: +s.maLen || 21, type: s.maKind || 'ema', source: 'close' });
      up = new Float64Array(n).fill(NaN); dn = new Float64Array(n).fill(NaN);
      for (let i = 1; i < n; i++) {
        if (!Number.isFinite(ma[i])) continue;
        const isUp = s.maColor === 'price' ? bars[i].c >= ma[i] : s.maColor === 'none' ? true : ma[i] >= ma[i - 1];
        (isUp ? up : dn)[i] = ma[i];
        // Übergänge verbinden
        if (Number.isFinite(ma[i - 1])) { const prevUp = Number.isFinite(up[i - 1]); if (prevUp !== isUp) (isUp ? up : dn)[i - 1] = ma[i - 1]; }
      }
    }
    // Bias: jüngste offene Zone + Steigung des Durchschnitts
    const lastZ = open[open.length - 1];
    const slope = ma && n > 2 && Number.isFinite(ma[n - 1]) && Number.isFinite(ma[n - 2]) ? Math.sign(ma[n - 1] - ma[n - 2]) : 0;
    const bias = lastZ ? lastZ.dir : slope;
    const note = `Bias ${bias > 0 ? '↑ (grün)' : bias < 0 ? '↓ (lila)' : '–'} · ${open.length} offene Zone${open.length === 1 ? '' : 'n'}` + (s.useSpeed && !(c.tapeSec && c.tapeSec()) ? ' · ohne Tape-Tempo (noch keine Daten)' : '');
    return { zones: shown, up, dn, note };
  },
  draw(s, d, sc, c) {
    for (const z of d.zones) {
      const col = z.dir > 0 ? s.bull : s.bear, broken = z.end != null;
      sc.box({ from: z.t, to: z.endT, top: z.top, bottom: z.bot, fill: rgba(col, (+s.opacity || 0.16) * (broken ? 0.45 : 1)), stroke: rgba(col, broken ? 0.4 : 0.85),
        label: s.labels ? (z.trapped ? 'gefangen' : 'E') : null, lc: col, labelPos: 'top' });
    }
    if (d.up) sc.line(d.up, { color: s.maColor === 'none' ? s.bull : s.bull, width: s.maWidth });
    if (d.dn) sc.line(d.dn, { color: s.bear, width: s.maWidth });
  },
};

// ============================================================================ Orderflow: Absorption
const absorptionInd = {
  type: 'absorption', name: 'Absorption (Delta gegen Preis)', cat: 'of', pane: 'main',
  desc: 'Starkes Delta in eine Richtung, aber der Preis kommt kaum weiter (Mehr-Kerzen-Absorption), optional mit Delta-Flip als Bestätigung. Zone läuft bis zur ersten Berührung. Delta aus den Kerzen der Börse (Binance) bzw. aus dem Footprint.',
  defaults: { win: 2, k: 1.5, prog: 0.3, look: 50, flip: true, zone: 'touch', bull: '#089981', bear: '#f23645', text: 'A', maxZones: 30 },
  schema: [
    { sec: '1 · Regeln' },
    { k: 'win', label: 'Kerzen (Cluster)', t: 'select', opts: [[1, '1 Kerze'], [2, '2 Kerzen'], [3, '3 Kerzen']] },
    { k: 'k', label: 'Delta mind. × Durchschnitt (je Kerze)', t: 'num', min: 0.5, max: 10, step: 0.1 },
    { k: 'prog', label: 'Preis kommt höchstens so weit (× Ø-Kerzenspanne)', t: 'num', min: 0, max: 2, step: 0.05 },
    { k: 'look', label: 'Durchschnitt über letzte Kerzen', t: 'int', min: 10, max: 500 },
    { k: 'flip', label: 'Bestätigung: Delta dreht in der nächsten Kerze (Delta-Flip)', t: 'bool' },
    { sec: '2 · Anzeige' },
    { k: 'zone', label: 'Zone', t: 'select', opts: [['touch', 'bis zur ersten Berührung'], ['right', 'immer bis rechts'], ['none', 'keine Zone']] },
    { k: 'maxZones', label: 'Max. Zonen', t: 'int', min: 1, max: 200 },
    { k: 'text', label: 'Zeichen am Signal', t: 'text' },
    { k: 'bull', label: 'Käufer absorbieren (bullish)', t: 'color' }, { k: 'bear', label: 'Verkäufer absorbieren (bearish)', t: 'color' },
  ],
  title(s) { return `Absorption ${s.win}K ${n2(s.k)}×${s.flip ? ' Flip' : ''}`; },
  needs() { return []; },
  compute(s, c) {
    const bars = c.bars, n = bars.length;
    const delta = new Float64Array(n).fill(NaN);
    const fp = c.fp();
    let src = 0;
    for (let i = 0; i < n; i++) {
      const b = bars[i];
      if (Number.isFinite(b.bv) && b.v > 0) { delta[i] = 2 * b.bv - b.v; src |= 1; continue; }
      if (fp && b.t >= fp.from) { const cells = fp.bar(b.t, b.t + c.tfMs); if (cells.size) { let d = 0; for (const x of cells.values()) d += x[1] - x[0]; delta[i] = d; src |= 2; } }
    }
    const w = Math.max(1, Math.min(3, +s.win || 2)), L = Math.max(10, +s.look || 50);
    const out = [];
    let lastBull = -1, lastBear = -1;
    for (let i = L + w; i < n; i++) {
      // Durchschnitt |Delta| und Kerzenspanne vor dem Fenster
      let sa = 0, na = 0, sr = 0;
      for (let j = i - w - L + 1; j <= i - w; j++) { if (Number.isFinite(delta[j])) { sa += Math.abs(delta[j]); na++; } sr += bars[j].h - bars[j].l; }
      if (na < L * 0.6) continue;
      const avgD = sa / na, avgR = sr / L;
      let sum = 0, allNeg = true, allPos = true, ok = true, lo = Infinity, hi = -Infinity, iLo = i, iHi = i;
      for (let j = i - w + 1; j <= i; j++) {
        const d = delta[j];
        if (!Number.isFinite(d)) { ok = false; break; }
        sum += d; if (d >= 0) allNeg = false; if (d <= 0) allPos = false;
        if (bars[j].l < lo) { lo = bars[j].l; iLo = j; } if (bars[j].h > hi) { hi = bars[j].h; iHi = j; }
      }
      if (!ok) continue;
      const open = bars[i - w + 1].o, close = bars[i].c;
      const nxt = i + 1 < n ? delta[i + 1] : NaN;
      // Verkäufer aggressiv, Preis fällt kaum → Käufer absorbieren (bullish)
      if (allNeg && sum <= -s.k * avgD * w && open - close <= s.prog * avgR && i - w >= lastBull) {
        if (s.flip && !(nxt > 0)) continue;
        const bodyLo = Math.min(bars[iLo].o, bars[iLo].c);
        out.push({ dir: 1, i, mi: s.flip ? i + 1 : i, from: bars[i - w + 1].t, bottom: lo, top: bodyLo > lo ? bodyLo : lo + 0.15 * avgR, sum });
        lastBull = i;
        continue;
      }
      // Käufer aggressiv, Preis steigt kaum → Verkäufer absorbieren (bearish)
      if (allPos && sum >= s.k * avgD * w && close - open <= s.prog * avgR && i - w >= lastBear) {
        if (s.flip && !(nxt < 0)) continue;
        const bodyHi = Math.max(bars[iHi].o, bars[iHi].c);
        out.push({ dir: -1, i, mi: s.flip ? i + 1 : i, from: bars[i - w + 1].t, top: hi, bottom: bodyHi < hi ? bodyHi : hi - 0.15 * avgR, sum });
        lastBear = i;
      }
    }
    // Zone bis zur ersten Berührung nach dem Signal
    for (const x of out) {
      x.touch = null;
      for (let j = x.mi + 1; j < n; j++) {
        if (x.dir > 0 ? bars[j].l <= x.top : bars[j].h >= x.bottom) { x.touch = bars[j].t; break; }
      }
    }
    return { list: out, note: src ? null : 'kein Delta: Börse liefert kein Kaufvolumen – Footprint hinzufügen' };
  },
  draw(s, d, sc, c) {
    const bars = c.bars;
    const list = d.list.slice(-Math.max(1, s.maxZones || 30));
    for (const x of d.list) {
      const b = bars[x.mi];
      if (!b) continue;
      const col = x.dir > 0 ? s.bull : s.bear;
      sc.mark({ i: x.mi, p: x.dir > 0 ? b.l : b.h, shape: 'text', text: s.text || 'A', color: col, below: x.dir > 0, fs: 11 });
    }
    if (s.zone === 'none') return;
    for (const x of list) {
      const col = x.dir > 0 ? s.bull : s.bear;
      const to = s.zone === 'touch' ? x.touch : null;
      sc.box({ from: x.from, to: to ?? null, top: x.top, bottom: x.bottom, fill: rgba(col, 0.13), stroke: rgba(col, 0.45), label: to == null ? 'Abs' : null, lc: col });
    }
  },
};


// ============================================================================ Orderflow: Wer treibt die Bewegung? (ab 1.9.21)
// Nach dem „WEB3Vince Framework“ (Werkzeuge und Tracking): diese Daten sagen, wie stabil eine Bewegung ist – kein Einstieg.
//  · CVD-Vergleich: Spot gegen Futures und Coinbase gegen Binance.
//  · Preis · Delta · Open Interest: neue Longs / Shorts oder nur geschlossene Positionen.
//  · Funding über mehrere Börsen, nach Open Interest gewichtet.
const CVDX_SRC = [['perp', 'binance-perp', 'Binance Perp', 'Perp'], ['spot', 'binance-spot', 'Binance Spot', 'Spot'], ['cb', 'coinbase-spot', 'Coinbase Spot', 'Coinbase']];
const CVDX_BARS = 1000;   // so viele Chart-Kerzen zurück (ältere bleiben leer – die anderen Börsen müssten sonst sehr viel laden)
const cvdxInd = {
  type: 'cvdx', name: 'CVD-Vergleich (Spot · Perp · Coinbase)', cat: 'of', pane: 'own',
  desc: 'Wie bei WEB3 Vince: das CVD von Binance Perp, Binance Spot und Coinbase Spot in einem Feld. Steigt der Preis nur durch Futures, während Spot verkauft, steht die Bewegung auf schwächerem Fundament; kaufen Coinbase und Binance beide, ist sie nachhaltiger. Jede Linie in Vielfachen des mittleren Kerzen-Volumens ihrer Börse – so sind sie vergleichbar. Binance genau aus den Taker-Käufen; Coinbase liefert die nicht, dort ist das Delta aus den Kerzen geschätzt.',
  defaults: { perp: true, spot: true, cb: true, reset: 'day', look: 20, read: true, perpCol: INK, spotCol: '#2962ff', cbCol: '#f59e0b' },
  schema: [
    { k: 'perp', label: 'Binance Perp (Futures)', t: 'bool', color: 'perpCol' },
    { k: 'spot', label: 'Binance Spot', t: 'bool', color: 'spotCol' },
    { k: 'cb', label: 'Coinbase Spot (Delta aus den Kerzen geschätzt)', t: 'bool', color: 'cbCol' },
    { k: 'reset', label: 'Zurücksetzen', t: 'select', opts: [['none', 'nie'], ['day', 'jeden Tag'], ['week', 'jede Woche']] },
    { k: 'look', label: 'Lesart über die letzten … Kerzen', t: 'int', min: 3, max: 500 },
    { k: 'read', label: 'Lesart in Worten zeigen (wer kauft, wer verkauft)', t: 'bool' },
  ],
  plots: [{ key: 'perp', kind: 'line', title: 'Perp', width: 2 }, { key: 'spot', kind: 'line', title: 'Spot', width: 2 }, { key: 'cb', kind: 'line', title: 'Coinbase', width: 2 }],
  title(s) { return 'CVD ' + (CVDX_SRC.filter(([k]) => s[k]).map(x => x[3]).join(' · ') || '–'); },
  needs(s, c) {
    const n = c.bars.length, first = n ? c.bars[Math.max(0, n - CVDX_BARS)].t : null;
    return CVDX_SRC.filter(([k, m]) => s[k] && m !== c.marketId && MARKETS[m] && c.feedOk(m)).map(([, m]) => ({ tf: c.tf, market: m, from: first, count: 300 }));
  },
  compute(s, c) {
    const n = c.bars.length, plots = {}, dirs = {}, miss = [];
    const i0 = Math.max(0, n - CVDX_BARS), chart = i0 ? c.bars.slice(i0) : c.bars;
    for (const [k, m, label] of CVDX_SRC) {
      if (!s[k]) continue;
      const own = m === c.marketId;
      const st = own ? null : c.storeOf(m, c.tf);
      const src = own ? chart : st && st.bars;
      if (!src || !src.length) { if (!own && (!MARKETS[m] || !c.feedOk(m))) miss.push(label); continue; }
      const r = cvdOnChart(chart, src, { exact: !!MARKETS[m] && MARKETS[m].delta === true, reset: s.reset, offset: c.offset });
      if (!r.n) continue;
      const vals = new Float64Array(n).fill(NaN);
      vals.set(r.values, i0);
      plots[k] = { values: vals, color: s[k + 'Col'] };
      dirs[k] = cvdTrend(r.run, s.look).dir;
    }
    if (!Object.keys(plots).length) return { plots: {}, dirs, note: miss.length ? miss.join(', ') + ': für diesen Coin nicht verfügbar' : 'lädt …' };
    const parts = [spotPerpText(dirs.perp, dirs.spot), cbBinanceText(dirs.cb, dirs.spot != null ? dirs.spot : dirs.perp)].filter(Boolean);
    return { plots, dirs, miss, read: s.read === false ? '' : parts.join(' · ') + (miss.length ? ` · ohne ${miss.join(', ')}` : '') };
  },
};

const DRV_WINS = [[1, 'h1', '1 Std.'], [4, 'h4', '4 Std.'], [24, 'h24', '24 Std.']];
const driverInd = {
  type: 'driver', name: 'Wer treibt die Bewegung? (Preis · Delta · Open Interest)', cat: 'of', pane: 'main',
  desc: 'Kleiner Kasten rechts im Chart, nach der Tabelle im WEB3Vince Framework: steigt der Preis mit positivem Delta und steigendem Open Interest, kommen neue Longs (starke Bewegung); fällt das Open Interest dabei, werden nur Shorts geschlossen (kein starkes Kaufsignal) – nach unten entsprechend. Über 1, 4 und 24 Stunden, aus den 5-Minuten-Kerzen und dem Open Interest der Börse. Kein Einstiegssignal: es sagt, wie stabil eine Bewegung ist.',
  defaults: { h1: true, h4: true, h24: true },
  schema: DRV_WINS.map(([, k, l]) => ({ k, label: 'Fenster ' + l, t: 'bool' })),
  async: 'drv',
  title() { return 'Wer treibt die Bewegung?'; },
  needs() { return [{ tf: '5m', count: 320 }]; },
  compute(s, c) {
    if (!c.market.oi) return { rows: [], note: 'Open Interest gibt es nur für Perps (Binance, Bybit)' };
    const st = c.store('5m'), oi = c.ext('drv');
    if (!st || !st.bars.length || !oi) return { rows: [], note: 'lädt …' };
    const rows = DRV_WINS.filter(([, k]) => s[k] !== false).map(([h, , label]) => ({ label, ...driverRow(st.bars, oi.points, h, c.now) }));
    return { rows, note: c.market.delta ? null : 'Delta gibt es nur bei Binance' };
  },
  draw() { /* der Kasten rechts wird von der Oberfläche gezeichnet (ui.updateDriverBox) */ },
};

const FUNDX = [['bn', 'binance-perp', 'Binance'], ['by', 'bybit-perp', 'Bybit'], ['ok', 'okx-perp', 'OKX']];
const fundxInd = {
  type: 'fundx', name: 'Funding über mehrere Börsen (nach Open Interest gewichtet)', cat: 'of', pane: 'own',
  desc: 'Wie bei WEB3 Vince: die nach Open Interest gewichtete Funding-Rate von Binance, Bybit und OKX, auf 8 Stunden umgerechnet. Stark negativ heißt, dass die Mehrheit short ist (das kann einen Short Squeeze antreiben); dreht es nach einem Anstieg ins Positive, ist die Mehrheit long. Gewichtet wird mit dem heutigen Open Interest jeder Börse – auch für die Vergangenheit.',
  defaults: { bn: true, by: true, ok: true, lines: false, read: true, pos: INK2, neg: INK, bnCol: '#f59e0b', byCol: '#2962ff', okCol: '#787b86' },
  schema: [
    ...FUNDX.map(([k, , l]) => ({ k, label: l, t: 'bool', color: k + 'Col' })),
    { k: 'lines', label: 'Dazu jede Börse einzeln als Linie', t: 'bool' },
    { k: 'read', label: 'Aktuelle Werte und Anteile am Open Interest zeigen', t: 'bool' },
    { k: 'pos', label: 'Farbe positiv', t: 'color' }, { k: 'neg', label: 'Farbe negativ', t: 'color' },
  ],
  plots: [{ key: 'f', kind: 'hist', title: 'gewichtet %' }, ...FUNDX.map(([k, , l]) => ({ key: k, kind: 'line', title: l, width: 1 }))],
  async: 'fundx',
  title(s) { return 'Funding gewichtet (' + (FUNDX.filter(([k]) => s[k] !== false).map(x => x[2]).join(' · ') || '–') + ') % je 8 Std.'; },
  needs() { return []; },
  compute(s, c) {
    const x = c.ext('fundx');
    if (!x) return { plots: {}, note: 'lädt …' };
    const list = FUNDX.filter(([k]) => s[k] !== false).map(([k, id, label]) => ({ k, label, ...(x.list.find(e => e.id === id) || {}) })).filter(e => e.points && e.points.length);
    if (!list.length) return { plots: {}, note: 'Funding für diesen Coin auf keiner der Börsen gefunden' };
    const n = c.bars.length, ends = new Float64Array(n);
    for (let i = 0; i < n; i++) ends[i] = i + 1 < n ? c.bars[i + 1].t : c.bars[i].t + c.tfMs;
    const vals = weightedFunding(ends, list);
    const plots = { f: { values: vals, colors: Array.from(vals, v => (v >= 0 ? rgba(s.pos, 0.7) : rgba(s.neg, 0.7))) } };
    if (s.lines) for (const e of list) plots[e.k] = { values: weightedFunding(ends, [{ ...e, oiUsd: 1 }]), color: s[e.k + 'Col'] };
    const sh = oiShares(list), f4 = nf(4);
    const now = (e) => (Number.isFinite(e.live) ? e.live : e.points[e.points.length - 1].v) * (8 / (e.hours || 8)) * 100;
    const read = s.read === false ? '' : list.map((e, i) => `${e.label} ${f4.format(now(e))} % (${Math.round(sh[i] * 100)} % des OI)`).join(' · ');
    return { plots, read, shares: sh, list: list.map(e => e.label) };
  },
};

export const REGISTRY = [vwap, tvwap, pvwap, rvwap, hvb, tpoInd, keylevels, optionsInd, gexHeatInd, liqHeatInd, myTradesInd, htfvwap, va, vpInd, naked, sfpInd, msbInd, inst, sessionsInd, ibInd, eventsInd, volcandles, volume, cvdInd, cvdxInd, oiInd, fundingInd, fundxInd, driverInd, bigtrades, footprintInd, speedTapeInd, speedMarkInd, effortInd, absorptionInd, liq, ma, bb, rsiInd, macdInd, atrInd, compareInd];
export const TYPES = Object.fromEntries(REGISTRY.map(t => [t.type, t]));
export const CATEGORIES = [['tqi', 'Meine Indikatoren (TQI)'], ['of', 'Orderflow'], ['std', 'Standard']];
