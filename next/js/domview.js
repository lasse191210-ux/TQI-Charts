// TQI DOM – zwei Vorlagen, live aus ATAS (nur auf diesem PC, 127.0.0.1). Nur anzeigen, hier wird nie gehandelt.
//   „ATAS“     wie der ATAS Smart DOM: Verkäufe | Bid | Preis | Ask | Käufe | Volumen (Session)
//   „DeepDOM“  wie DeepCharts DeepDom: Liquiditäts-Heatmap (Verlauf) mit Trade-Blasen und Kurslinie,
//              rechts daneben Preis, Liquidität (Asks lila, Bids grün) und Volumenprofil
// Mausrad = Preis schieben · Strg/Shift + Mausrad = Zeilenhöhe · Doppelklick = auf den Kurs zentrieren.
import { AtasBridge, heatSize } from './atas.js';
import { ATAS_INFO } from './exchanges.js';
import { LIQ_PALETTES, makeLut, buildImage } from './render/liqheat.js';

const KEY = 'tqi-dom:v1';
const NUM = '600 {px}px Consolas, "Roboto Mono", "DejaVu Sans Mono", monospace';
const SANS = '{w} {px}px -apple-system, "Segoe UI", Roboto, sans-serif';
const nf = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });
const kfmt = (v) => v >= 1e5 ? (v / 1e3).toFixed(0) + 'K' : v >= 1e4 ? (v / 1e3).toFixed(1).replace('.', ',') + 'K' : nf.format(Math.round(v));

/** Farben der beiden Vorlagen. */
const THEMES = {
  atas: {
    bg: '#121418', row: '#15181d', rowAlt: '#181b21', round: '#1d2129', grid: 'rgba(255,255,255,.045)', head: '#1f232a', headTxt: '#9aa1ad',
    txt: '#d5d8de', mute: '#757b86', price: '#c7cbd3',
    bid: '#26a65b', ask: '#e0464e', bidBest: 'rgba(38,166,91,.32)', askBest: 'rgba(224,70,78,.32)',
    big: '#ffd54f', last: '#f5c518', lastTxt: '#111111', vol: '#4f7cc4', poc: '#f5c518', buy: '#26a65b', sell: '#e0464e',
  },
  deep: {
    bg: '#07060b', row: '#0a0910', rowAlt: '#0c0b13', round: '#100e18', grid: 'rgba(255,255,255,.035)', head: '#0f0d16', headTxt: '#8d86a3',
    txt: '#e4e0ef', mute: '#6f6886', price: '#b9b3cc',
    bid: '#2bd17e', ask: '#b05cff', bidBest: 'rgba(43,209,126,.25)', askBest: 'rgba(176,92,255,.25)',
    big: '#fff3b0', last: '#ffffff', lastTxt: '#07060b', vol: '#5b5378', poc: '#f6dcff', buy: '#22d3ee', sell: '#e040fb',
  },
};

const DEF = { style: 'atas', ticks: 1, rowH: 18, trades: 5, hist: 5, big: 0, bubMin: 0 };

export function hostDom(root, opts = {}) {
  document.body.classList.add('tape-host');
  let cfg = { ...DEF };
  try { Object.assign(cfg, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { /* egal */ }
  if (opts.style) cfg.style = opts.style;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch { /* egal */ } };
  root.innerHTML = domMarkup(cfg);
  const atas = opts.atas || new AtasBridge();
  const view = new DomView(root.querySelector('.dv'), atas, cfg, save);
  return view;
}

/** Nur die Leiste + Fläche (zum Einbetten, z. B. in der Tape-Ansicht). */
export function domMarkup(cfg) {
  return `<div class="dv">
    <div class="dv-bar">
      <b class="dv-title">DOM</b><span class="dv-sym muted"></span>
      <div class="dv-seg" role="group" aria-label="Vorlage">
        <button data-style="atas" class="${cfg.style === 'atas' ? 'on' : ''}" title="Wie der ATAS Smart DOM">ATAS</button>
        <button data-style="deep" class="${cfg.style === 'deep' ? 'on' : ''}" title="Wie DeepCharts DeepDom: Heatmap + Leiter">DeepDOM</button>
      </div>
      <div class="grow"></div>
      <label class="mini" title="Ticks je Zeile">Stufe <select data-k="ticks">${[1, 2, 4, 5, 10, 20].map(v => `<option value="${v}" ${v === cfg.ticks ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="mini dv-only-atas" title="Zeitraum für die Spalten Verkäufe/Käufe">Trades <select data-k="trades">${[[1, '1 Min'], [5, '5 Min'], [15, '15 Min'], [60, '1 Std'], [0, 'Session']].map(([v, l]) => `<option value="${v}" ${v === cfg.trades ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="mini dv-only-deep" title="Länge des Heatmap-Verlaufs">Verlauf <select data-k="hist">${[[1, '1 Min'], [3, '3 Min'], [5, '5 Min'], [15, '15 Min'], [30, '30 Min']].map(([v, l]) => `<option value="${v}" ${v === cfg.hist ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="mini" title="Große Orders hervorheben ab so vielen Kontrakten (0 = automatisch)">groß <input data-k="big" type="number" min="0" step="1" value="${cfg.big}"></label>
      <button class="tb sm dv-center" title="Auf den Kurs zentrieren (Doppelklick)">⊙</button>
    </div>
    <canvas class="dv-cv"></canvas>
  </div>`;
}

export class DomView {
  constructor(el, atas, cfg, save) {
    this.el = el; this.atas = atas; this.cfg = cfg; this.save = save || (() => {});
    this.cv = el.querySelector('.dv-cv');
    this.ctx = this.cv.getContext('2d');
    this.center = null; this.userAt = 0; this._dirty = true; this._lut = null;
    el.dataset.style = cfg.style;
    el.querySelectorAll('.dv-seg button').forEach(b => b.onclick = () => {
      cfg.style = b.dataset.style; el.dataset.style = cfg.style; this.save();
      el.querySelectorAll('.dv-seg button').forEach(x => x.classList.toggle('on', x === b));
      this._dirty = true;
    });
    el.querySelectorAll('[data-k]').forEach(i => i.onchange = () => {
      cfg[i.dataset.k] = Math.max(0, +i.value || 0) || (i.dataset.k === 'ticks' ? 1 : 0);
      if (i.dataset.k === 'ticks') this.center = null;
      this.save(); this._dirty = true;
    });
    el.querySelector('.dv-center').onclick = () => { this.center = null; this.userAt = 0; this._dirty = true; };
    this.cv.addEventListener('dblclick', () => { this.center = null; this.userAt = 0; this._dirty = true; });
    this.cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.shiftKey) { cfg.rowH = Math.max(11, Math.min(32, cfg.rowH + (e.deltaY < 0 ? 1 : -1))); this.save(); }
      else if (this.center != null) { this.center += (e.deltaY < 0 ? 3 : -3); this.userAt = Date.now(); }
      this._dirty = true;
    }, { passive: false });
    for (const k of ['dom', 'tape', 'heat']) atas.on(k, () => { this._dirty = true; });
    new ResizeObserver(() => { this._dirty = true; }).observe(this.cv);
    const tick = () => {
      atas.need('dom'); atas.need('tape');
      if (this.cfg.style === 'deep') atas.need('heat');
      if (this._dirty || this.cfg.style === 'deep') { this._dirty = false; try { this.draw(); } catch (e) { console.error('DOM', e); } }
    };
    setInterval(tick, 120);
    tick();
  }

  // ------------------------------------------------------------ Zeichnen
  draw() {
    const cv = this.cv, dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth, h = cv.clientHeight;
    if (w < 50 || h < 50) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const T = THEMES[this.cfg.style] || THEMES.atas;
    ctx.fillStyle = T.bg; ctx.fillRect(0, 0, w, h);
    const d = this.atas.dom;
    const sym = this.el.querySelector('.dv-sym');
    if (sym) sym.textContent = (d?.sym || ATAS_INFO?.book?.sym || ATAS_INFO?.symbol || '') + ' · ATAS';
    if (!d || !d.b) {
      ctx.fillStyle = T.mute; ctx.font = SANS.replace('{w}', '400').replace('{px}', 13); ctx.textAlign = 'center';
      ctx.fillText(ATAS_INFO ? (this.atas.err.dom || 'Warte auf das Orderbuch aus ATAS …') : 'Nur auf dem PC mit ATAS (http://127.0.0.1:47800)', w / 2, h / 2);
      return;
    }
    const tick = d.tick || 0.25, g = Math.max(1, this.cfg.ticks | 0), rp = tick * g;   // Preis je Zeile
    const kOf = (p) => Math.floor(p / rp + 1e-9);
    const last = d.last ?? (d.bb + d.ba) / 2;
    const kl = kOf(last);
    const headH = 22, footH = 22, rowH = this.cfg.rowH;
    const bodyT = headH, bodyB = h - footH, bodyH = bodyB - bodyT;
    const N = Math.max(5, Math.floor(bodyH / rowH));
    // Mitte bleibt stehen, bis der Kurs aus dem mittleren Bereich läuft (kein Springen bei jedem Tick)
    if (this.center == null || (Date.now() - this.userAt > 10000 && Math.abs(kl - this.center) > N * 0.3)) this.center = kl;
    const kTop = this.center + Math.floor(N / 2), kBot = kTop - N + 1;
    const yOfK = (k) => bodyT + (kTop - k) * rowH;
    const yOfP = (p) => bodyT + (kTop + 1 - p / rp) * rowH;   // stetig (für Heatmap und Linien)

    // Daten auf Zeilen bündeln
    const sum = (m, k, v) => m.set(k, (m.get(k) || 0) + v);
    const bids = new Map(), asks = new Map(), vb = new Map(), vs = new Map();
    for (const [p, q] of d.b) sum(bids, kOf(p), q);
    for (const [p, q] of d.a) sum(asks, kOf(p), q);
    for (const [p, b, s] of d.v || []) { sum(vb, kOf(p), b); sum(vs, kOf(p), s); }
    const tb = new Map(), ts = new Map();   // Trades je Zeile im Zeitfenster (Smart Tape)
    if (this.cfg.style === 'atas') {
      if (this.cfg.trades > 0) {
        const from = Date.now() - this.cfg.trades * 60000, tp = this.atas.tape;
        for (let i = tp.length - 1; i >= 0 && tp[i].t >= from; i--) {
          const x = tp[i], k0 = kOf(Math.min(x.p0, x.p1)), k1 = kOf(Math.max(x.p0, x.p1)), n = k1 - k0 + 1;
          for (let k = k0; k <= k1; k++) sum(x.s > 0 ? tb : ts, k, x.v / n);
        }
      } else { for (const [k, v] of vb) tb.set(k, v); for (const [k, v] of vs) ts.set(k, v); }
    }
    let maxQ = 1, maxV = 1, maxT = 1, pocK = null, pocV = 0, sb = 0, sa = 0;
    const qs = [];
    for (let k = kBot; k <= kTop; k++) {
      const b = bids.get(k) || 0, a = asks.get(k) || 0;
      if (b) { qs.push(b); sb += b; } if (a) { qs.push(a); sa += a; }
      maxQ = Math.max(maxQ, b, a);
      maxT = Math.max(maxT, tb.get(k) || 0, ts.get(k) || 0);
    }
    for (const [k, v] of vb) { const t = v + (vs.get(k) || 0); if (t > pocV) { pocV = t; pocK = k; } if (k >= kBot && k <= kTop) maxV = Math.max(maxV, t); }
    // „groß“: fest oder automatisch = 4 × Median der sichtbaren Größen
    qs.sort((x, y) => x - y);
    const big = this.cfg.big > 0 ? this.cfg.big : (qs.length ? Math.max(5, qs[qs.length >> 1] * 4) : Infinity);
    const kb = d.bb != null ? kOf(d.bb) : null, ka = d.ba != null ? kOf(d.ba) : null;
    const dec = Math.min(6, (String(rp).split('.')[1] || '').length);
    const pf = new Intl.NumberFormat('de-DE', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    const env = { ctx, w, h, T, d, rp, kTop, kBot, kl, kb, ka, rowH, bodyT, bodyB, yOfK, yOfP, bids, asks, vb, vs, tb, ts, maxQ, maxV, maxT, pocK, big, pf, sb, sa, headH, footH, tick };
    if (this.cfg.style === 'deep') this._drawDeep(env); else this._drawAtas(env);
  }

  /** Zeilen-Hintergrund und Preis-Spalte (beide Vorlagen). */
  _rows(e, x0, x1) {
    const { ctx, T, kTop, kBot, yOfK, rowH, rp } = e;
    for (let k = kTop; k >= kBot; k--) {
      const y = yOfK(k);
      const round = Math.abs((k * rp) % (rp * 10)) < 1e-9 || Math.abs((k * rp) % (rp * 10) - rp * 10) < 1e-9;
      ctx.fillStyle = round ? T.round : (k & 1) ? T.rowAlt : T.row;
      ctx.fillRect(x0, y, x1 - x0, rowH);
      ctx.fillStyle = T.grid; ctx.fillRect(x0, y + rowH - 1, x1 - x0, 1);
    }
  }

  _priceCol(e, x0, x1, opt = {}) {
    const { ctx, T, kTop, kBot, yOfK, rowH, rp, kl, pf } = e;
    const fs = Math.max(10, Math.min(13, rowH - 5));
    for (let k = kTop; k >= kBot; k--) {
      const y = yOfK(k);
      const isLast = k === kl;
      const round = Math.abs((k * rp) % (rp * 10)) < 1e-9 || Math.abs((k * rp) % (rp * 10) - rp * 10) < 1e-9;
      if (isLast) { ctx.fillStyle = T.last; ctx.fillRect(x0 + 1, y + 1, x1 - x0 - 2, rowH - 2); }
      ctx.font = NUM.replace('{px}', fs);
      ctx.fillStyle = isLast ? T.lastTxt : round ? T.txt : T.price;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(pf.format(k * rp), (x0 + x1) / 2, y + rowH / 2 + 0.5);
    }
    if (opt.sep !== false) { ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.fillRect(x0, e.bodyT, 1, e.bodyB - e.bodyT); ctx.fillRect(x1 - 1, e.bodyT, 1, e.bodyB - e.bodyT); }
  }

  _head(e, cols) {
    const { ctx, T, w, headH } = e;
    ctx.fillStyle = T.head; ctx.fillRect(0, 0, w, headH);
    ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.fillRect(0, headH - 1, w, 1);
    ctx.font = SANS.replace('{w}', '600').replace('{px}', 11); ctx.fillStyle = T.headTxt; ctx.textBaseline = 'middle';
    for (const [label, x0, x1, al] of cols) {
      ctx.textAlign = al || 'center';
      ctx.fillText(label, al === 'left' ? x0 + 6 : al === 'right' ? x1 - 6 : (x0 + x1) / 2, headH / 2);
    }
  }

  _foot(e) {
    const { ctx, T, w, h, footH, sb, sa, d, tick } = e;
    const y = h - footH;
    ctx.fillStyle = T.head; ctx.fillRect(0, y, w, footH);
    ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.fillRect(0, y, w, 1);
    ctx.textBaseline = 'middle';
    ctx.font = SANS.replace('{w}', '600').replace('{px}', 11);
    ctx.textAlign = 'left'; ctx.fillStyle = T.bid; ctx.fillText('Σ Bid ' + kfmt(sb), 8, y + footH / 2);
    ctx.textAlign = 'right'; ctx.fillStyle = T.ask; ctx.fillText('Σ Ask ' + kfmt(sa), w - 8, y + footH / 2);
    const imb = sb + sa > 0 ? Math.round((sb - sa) / (sb + sa) * 100) : 0;
    const spread = d.bb != null && d.ba != null ? Math.round((d.ba - d.bb) / tick) : null;
    ctx.textAlign = 'center'; ctx.fillStyle = T.mute;
    ctx.fillText(`Spread ${spread ?? '–'} Tick · Buch ${imb > 0 ? '+' : imb < 0 ? '−' : ''}${Math.abs(imb)} % ${imb >= 0 ? 'Bid' : 'Ask'}`, w / 2, y + footH / 2);
  }

  // ------------------------------------------------------------ Vorlage „ATAS Smart DOM“
  _drawAtas(e) {
    const { ctx, T, w, kTop, kBot, yOfK, rowH, bids, asks, vb, vs, tb, ts, maxQ, maxV, maxT, pocK, big, kb, ka } = e;
    // Spalten: Verkäufe | Bid | Preis | Ask | Käufe | Volumen – Preis-Spalte so breit wie der längste Preis,
    // in schmalen Fenstern ohne Verkäufe/Käufe (die stehen dann im Smart Tape daneben)
    const fs = Math.max(10, Math.min(13, rowH - 5));
    ctx.font = NUM.replace('{px}', fs);
    const pw = Math.ceil(ctx.measureText(e.pf.format(kTop * e.rp)).width) + 18;
    const narrow = w < 430;
    const fr = narrow ? [0, 0.3, 0, 0.3, 0, 0.4] : [0.13, 0.2, 0, 0.2, 0.13, 0.34];
    const rest = Math.max(60, w - pw);
    const ws = fr.map((f, i) => i === 2 ? pw : f * rest);
    const xs = [0]; for (const x of ws) xs.push(xs[xs.length - 1] + x);
    const [xS, xB, xP, xA, xK, xV, xE] = xs;
    this._rows(e, 0, w);
    const num = (t, x, y, al, col, bold) => { ctx.font = (bold ? '800 ' : '600 ') + NUM.slice(4).replace('{px}', fs); ctx.textAlign = al; ctx.fillStyle = col; ctx.fillText(t, x, y); };
    ctx.textBaseline = 'middle';
    for (let k = kTop; k >= kBot; k--) {
      const y = yOfK(k), ym = y + rowH / 2 + 0.5, ih = rowH - 3;
      // Verkäufe / Käufe im Zeitfenster
      const s = ts.get(k) || 0, b = tb.get(k) || 0;
      if (!narrow && s > 0.5) { ctx.fillStyle = hexA(T.sell, 0.07 + 0.43 * s / maxT); ctx.fillRect(xS + 1, y + 1, xB - xS - 2, ih + 1); num(kfmt(s), (xS + xB) / 2, ym, 'center', T.txt, s >= big); }
      if (!narrow && b > 0.5) { ctx.fillStyle = hexA(T.buy, 0.07 + 0.43 * b / maxT); ctx.fillRect(xK + 1, y + 1, xV - xK - 2, ih + 1); num(kfmt(b), (xK + xV) / 2, ym, 'center', T.txt, b >= big); }
      // Bid: Balken vom Preis nach links, Ask: vom Preis nach rechts
      const qb = bids.get(k) || 0, qa = asks.get(k) || 0;
      if (k === kb) { ctx.fillStyle = T.bidBest; ctx.fillRect(xB, y, xP - xB, rowH - 1); }
      if (k === ka) { ctx.fillStyle = T.askBest; ctx.fillRect(xA, y, xK - xA, rowH - 1); }
      if (qb > 0) {
        const len = Math.max(2, (xP - xB - 4) * qb / maxQ);
        ctx.fillStyle = hexA(qb >= big ? T.big : T.bid, qb >= big ? 0.75 : 0.5);
        ctx.fillRect(xP - 2 - len, y + 2, len, ih - 1);
        num(nf.format(qb), xP - 6, ym, 'right', qb >= big ? '#111' : T.txt, qb >= big);
      }
      if (qa > 0) {
        const len = Math.max(2, (xK - xA - 4) * qa / maxQ);
        ctx.fillStyle = hexA(qa >= big ? T.big : T.ask, qa >= big ? 0.75 : 0.5);
        ctx.fillRect(xA + 2, y + 2, len, ih - 1);
        num(nf.format(qa), xA + 6, ym, 'left', qa >= big ? '#111' : T.txt, qa >= big);
      }
      // Volumen (Session): Balken + Zahl, POC hervorgehoben, Farbe nach Überhang Kauf/Verkauf
      const v1 = vb.get(k) || 0, v2 = vs.get(k) || 0, vt = v1 + v2;
      if (vt > 0) {
        const len = Math.max(2, (xE - xV - 44) * vt / maxV);
        const dom = (v1 - v2) / vt;
        ctx.fillStyle = k === pocK ? hexA(T.poc, 0.85) : hexA(dom >= 0 ? T.buy : T.sell, 0.25 + 0.35 * Math.min(1, Math.abs(dom) * 2));
        ctx.fillRect(xV + 3, y + 2, len, ih - 1);
        num(kfmt(vt), xE - 6, ym, 'right', k === pocK ? T.poc : T.mute, k === pocK);
      }
    }
    this._priceCol(e, xP, xA);
    // Trennlinien
    ctx.fillStyle = 'rgba(255,255,255,.06)';
    for (const x of narrow ? [xV] : [xB, xK, xV]) ctx.fillRect(Math.round(x), e.bodyT, 1, e.bodyB - e.bodyT);
    this._head(e, (narrow ? [] : [['Verk.', xS, xB], ['Käufe', xK, xV]]).concat([['Bid', xB, xP, 'right'], ['Preis', xP, xA], ['Ask', xA, xK, 'left'], ['Volumen', xV, xE, 'right']]));
    this._foot(e);
  }

  // ------------------------------------------------------------ Vorlage „DeepDOM“
  _drawDeep(e) {
    const { ctx, T, w, kTop, kBot, yOfK, yOfP, rowH, bids, asks, vb, vs, maxQ, maxV, pocK, big, bodyT, bodyB, kl, rp } = e;
    const fs0 = Math.max(10, Math.min(13, rowH - 5));
    ctx.font = NUM.replace('{px}', fs0);
    const pw = Math.ceil(ctx.measureText(e.pf.format(kTop * rp)).width) + 18;
    const ladder = Math.max(pw + 150, Math.round(w * 0.4));
    const xH1 = w - ladder, xP1 = xH1 + pw, xL1 = xP1 + Math.round((ladder - pw) * 0.62), xV1 = w;
    // Hintergrund der Leiter
    this._rows(e, xH1, w);
    // ---- Heatmap-Verlauf links
    const now = Date.now(), win = Math.max(1, this.cfg.hist) * 60000, t0 = now - win;
    const xOfT = (t) => (t - t0) / win * xH1;
    ctx.save();
    ctx.beginPath(); ctx.rect(0, bodyT, xH1, bodyB - bodyT); ctx.clip();
    ctx.fillStyle = '#050309'; ctx.fillRect(0, bodyT, xH1, bodyB - bodyT);
    const pTop = (kTop + 1) * rp, pBot = kBot * rp;
    const hm = this.atas.heatFor(t0, now, xH1, bodyB - bodyT, pTop - pBot, e.tick);
    if (hm && hm.cols && hm.cols.length) this._heat(ctx, hm, xOfT, yOfP, xH1, t0);
    // Zeitlinien je Minute
    ctx.fillStyle = 'rgba(255,255,255,.05)';
    const stepT = win <= 5 * 60000 ? 60000 : win <= 15 * 60000 ? 3 * 60000 : 5 * 60000;
    for (let t = Math.ceil(t0 / stepT) * stepT; t < now; t += stepT) ctx.fillRect(Math.round(xOfT(t)), bodyT, 1, bodyB - bodyT);
    // Kurslinie und Trade-Blasen aus dem Smart Tape
    const tp = this.atas.tape;
    let i0 = tp.length; while (i0 > 0 && tp[i0 - 1].t >= t0) i0--;
    if (i0 < tp.length) {
      ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 1.3; ctx.beginPath();
      let first = true;
      const ht = e.tick / 2;
      for (let i = i0; i < tp.length; i++) { const x = xOfT(tp[i].t), y = yOfP(tp[i].p1 + ht); if (first) { ctx.moveTo(x, y); first = false; } else ctx.lineTo(x, y); }
      ctx.lineTo(xH1, yOfP((e.d.last ?? tp[tp.length - 1].p1) + ht)); ctx.stroke();
      // Blasen: automatisch die größten ~6 % (oder fest ab „groß“)
      const vols = []; for (let i = i0; i < tp.length; i++) vols.push(tp[i].v);
      vols.sort((a, b) => a - b);
      const bm = this.cfg.bubMin > 0 ? this.cfg.bubMin : Math.max(3, vols[Math.floor(vols.length * 0.94)] || 1);
      const vmax = Math.max(bm, vols[vols.length - 1] || 1);
      for (let i = i0; i < tp.length; i++) {
        const x = tp[i];
        if (x.v < bm) continue;
        const r = 3 + 13 * Math.sqrt((x.v - bm + 1) / (vmax - bm + 1));
        const cx = xOfT(x.t), cy = yOfP((x.p0 + x.p1) / 2 + e.tick / 2);
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = hexA(x.s > 0 ? T.buy : T.sell, 0.55); ctx.fill();
        ctx.lineWidth = 1; ctx.strokeStyle = hexA(x.s > 0 ? T.buy : T.sell, 0.95); ctx.stroke();
        if (r >= 9) { ctx.font = SANS.replace('{w}', '700').replace('{px}', 10); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(kfmt(x.v), cx, cy + 0.5); }
      }
    }
    // Kurs als Linie über die ganze Breite
    const yl = yOfK(kl) + rowH / 2;
    ctx.restore();
    ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, yl); ctx.lineTo(xH1, yl); ctx.stroke(); ctx.setLineDash([]);
    // Zeitachse unten im Heatmap-Bereich
    ctx.font = SANS.replace('{w}', '400').replace('{px}', 10); ctx.fillStyle = T.mute; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    for (let t = Math.ceil(t0 / stepT) * stepT; t < now; t += stepT) {
      const dt = new Date(t); ctx.fillText(`${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`, xOfT(t), bodyB - 3);
    }
    // ---- Leiter: Preis | Liquidität (Asks lila über dem Kurs, Bids grün darunter) | Volumenprofil
    const fs = Math.max(10, Math.min(13, rowH - 5));
    ctx.textBaseline = 'middle';
    for (let k = kTop; k >= kBot; k--) {
      const y = yOfK(k), ym = y + rowH / 2 + 0.5, ih = rowH - 3;
      const qa = asks.get(k) || 0, qb = bids.get(k) || 0, q = qa || qb;
      if (q > 0) {
        const isA = qa > 0, col = isA ? T.ask : T.bid, len = Math.max(2, (xL1 - xP1 - 6) * q / maxQ);
        ctx.fillStyle = hexA(q >= big ? T.big : col, q >= big ? 0.8 : 0.55);
        ctx.fillRect(xP1 + 3, y + 2, len, ih - 1);
        ctx.font = (q >= big ? '800 ' : '600 ') + NUM.slice(4).replace('{px}', fs); ctx.textAlign = 'right';
        ctx.fillStyle = q >= big ? T.big : T.txt; ctx.fillText(nf.format(q), xL1 - 5, ym);
      }
      const v1 = vb.get(k) || 0, v2 = vs.get(k) || 0, vt = v1 + v2;
      if (vt > 0) {
        const len = Math.max(1, (xV1 - xL1 - 4) * vt / maxV);
        ctx.fillStyle = k === pocK ? hexA(T.poc, 0.8) : hexA(T.vol, 0.75);
        ctx.fillRect(xL1 + 2, y + 2, len, ih - 1);
      }
    }
    this._priceCol(e, xH1, xP1);
    ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.fillRect(xL1, bodyT, 1, bodyB - bodyT);
    this._head(e, [[`Heatmap · ${this.cfg.hist} Min`, 0, xH1, 'left'], ['Preis', xH1, xP1], ['Liquidität', xP1, xL1], ['Vol.', xL1, xV1]]);
    this._foot(e);
  }

  _heat(ctx, h, xOfT, yOfP, xMax, t0) {
    const cols = h.cols;
    let i0 = 0; while (i0 < cols.length && cols[i0].t < t0 - h.res * 1000) i0++;
    const i1 = cols.length - 1;
    if (i1 < i0) return;
    // Skala automatisch (99,5 %-Wert), Farben wie DeepDOM (Asks lila, Bids grün)
    const hist = new Uint32Array(256); let n = 0;
    for (let i = i0; i <= i1; i++) { const v = cols[i].v; for (let k = 0; k < v.length; k++) if (v[k]) { hist[v[k]]++; n++; } }
    let bmax = 255; if (n) { let acc = 0; for (let x = 1; x < 256; x++) { acc += hist[x]; if (acc >= n * 0.995) { bmax = x; break; } } }
    // höher skaliert als im Chart: normale Liquidität bleibt dunkel, nur große Orders leuchten (wie DeepDom)
    const sMax = Math.pow(1.1, Math.round(Math.log(Math.max(1, heatSize(bmax) * 1.8)) / Math.log(1.1)));
    const key = 'dv|' + sMax.toFixed(1);
    if (!this._lut || this._lut.key !== key) this._lut = { key, b: makeLut(LIQ_PALETTES.deepdom.bid, sMax, 0, 0.95, 1.05), a: makeLut(LIQ_PALETTES.deepdom.ask, sMax, 0, 0.95, 1.05) };
    const img = buildImage(h, i0, i1, this._lut.b, this._lut.a, key);
    if (!img) return;
    // Heatmap-Zeile r = Preisstufen r·step … r·step + step − Tick → in der Leiter von r·step bis (r + 1)·step
    const rowStep = h.step;
    const yA = yOfP((img.hi + 1) * rowStep), yB = yOfP(img.lo * rowStep);
    const xa = Math.max(0, xOfT(cols[i0].t)), xb = Math.min(xMax, xOfT(Date.now()));
    ctx.save(); ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img.cv, 0, 0, img.W, img.H, xa, yA, xb - xa, yB - yA);
    ctx.restore();
  }
}

function hexA(hex, a) {
  const m = /^#?([0-9a-f]{6})/i.exec(hex || '');
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}
