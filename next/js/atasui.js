// Rechte Seitenleiste für ATAS (nur lokal): Orderbuch-Leiter wie Smart DOM, Smart Tape, News & Kalender, Konto.
// Alles nur anzeigen – gehandelt wird in ATAS.
import { fmtTime, fmtPrice, fmtCompact, nf, escapeHtml as esc, storage, DAY } from './util.js';
import { ATAS_INFO } from './exchanges.js';
import { roundTrips } from './indicators.js';

const $ = (s, r = document) => r.querySelector(s);
const n0 = nf(0), n2 = nf(2);
const SET = 'tqi-charts:atas-ui';
const money = (x) => (x > 0 ? '+' : x < 0 ? '−' : '') + n2.format(Math.abs(x)) + ' $';
const impDots = (i) => `<span class="an-imp i${i}">${'●'.repeat(Math.max(1, i))}${'○'.repeat(Math.max(0, 3 - Math.max(1, i)))}</span>`;
const numOrDash = (x) => (x == null || !Number.isFinite(+x) ? '–' : nf(Math.abs(x) >= 100 ? 0 : 2).format(x));

export class AtasPanels {
  constructor(app) {
    this.app = app;
    this.cfg = Object.assign({ levels: 30, tapeMin: 1, tapeBig: 25, newsOpen: {} }, storage.get(SET, {}) || {});
    this.center = null;
    this._raf = {};
    const br = app.atas;
    br.on('dom', () => this._soon('dom'));
    br.on('tape', () => this._soon('tape'));
    br.on('news', () => this._soon('news'));
    br.on('acct', () => this._soon('acct'));
  }
  save() { storage.set(SET, { levels: this.cfg.levels, tapeMin: this.cfg.tapeMin, tapeBig: this.cfg.tapeBig }); }
  get tz() { return this.app.tz; }
  /** Welche ATAS-Daten die offene Leiste braucht (für die Abfrage). */
  needs() {
    const st = this.app.state;
    if (!st.rightOpen) return [];
    const p = st.rightPanel, local = this.app.market.local;
    if (p === 'dom' && local) return ['dom'];
    if (p === 'tape' && local) return ['tape'];
    if (p === 'news') return ['news'];
    if (p === 'acct') return ['acct', 'dom'];
    return [];
  }
  _soon(k) {
    if (this._raf[k]) return;
    this._raf[k] = requestAnimationFrame(() => { this._raf[k] = 0; this.update(k); });
  }
  update(k) {
    if (k === 'dom' && $('#atDom')) this._domBody();
    if (k === 'dom' && $('#atAcct')) this._acctBody();
    if (k === 'tape' && $('#atTape')) this._tapeBody();
    if (k === 'news' && $('#atNews')) this._newsBody();
    if (k === 'acct' && $('#atAcct')) this._acctBody();
  }
  _nobook(body) {
    if (!ATAS_INFO) { body.innerHTML = '<div class="muted pad">Nur in der lokalen Version mit ATAS (http://127.0.0.1:47800/charts).</div>'; return true; }
    if (!ATAS_INFO.book) { body.innerHTML = '<div class="info-box">Im TQI-Indikator in ATAS unter „8. TQI Charts“ <b>Orderbuch, Heatmap & Smart Tape senden</b> einschalten und die Seite neu laden.</div>'; return true; }
    return false;
  }

  // ------------------------------------------------------------ Orderbuch (Leiter wie ATAS Smart DOM)
  dom(head, body) {
    head.innerHTML = `<b>Orderbuch</b><span class="muted">${esc(ATAS_INFO?.book?.sym || ATAS_INFO?.symbol || '')} · ATAS</span><div class="grow"></div>
      <label class="mini">Stufen <select id="atLv">${[15, 20, 30, 40, 60, 100].map(v => `<option ${v === this.cfg.levels ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <button class="tb sm" id="atCenter" title="Auf den Kurs zentrieren">⊙</button>`;
    if (this._nobook(body)) return;
    body.innerHTML = `<div class="at-dom-head"><span>Bid</span><span>Preis</span><span>Ask</span><span>Volumen</span></div><div id="atDom" class="at-dom"><div class="muted pad">verbinde …</div></div>`;
    $('#atLv').onchange = (e) => { this.cfg.levels = +e.target.value; this.save(); this.center = null; this._domBody(true); };
    $('#atCenter').onclick = () => { this.center = null; this._domBody(true); };
    this.app.atas.need('dom');
    this._domBody(true);
  }
  _domBody(scroll) {
    const box = $('#atDom');
    const d = this.app.atas.dom;
    if (!box || !d || !d.b) return;
    const tick = d.tick || 0.25, dec = Math.min(8, (String(tick).split('.')[1] || '').length);
    const pf = new Intl.NumberFormat('de-DE', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    const last = d.last ?? (d.bb + d.ba) / 2;
    const N = this.cfg.levels;
    const k = (p) => Math.round(p / tick);
    const kl = k(last);
    // Mitte bleibt stehen, bis der Kurs ein Drittel der Leiter wandert (kein Springen bei jedem Tick)
    if (this.center == null || Math.abs(kl - this.center) > N / 3) { this.center = kl; scroll = true; }
    const bids = new Map(d.b.map(([p, q]) => [k(p), q])), asks = new Map(d.a.map(([p, q]) => [k(p), q]));
    const vol = new Map((d.v || []).map(([p, b, s]) => [k(p), [b, s]]));
    let maxQ = 1, maxV = 1;
    for (let x = this.center - N; x <= this.center + N; x++) {
      maxQ = Math.max(maxQ, bids.get(x) || 0, asks.get(x) || 0);
      const v = vol.get(x); if (v) maxV = Math.max(maxV, v[0] + v[1]);
    }
    const kb = d.bb != null ? k(d.bb) : null, ka = d.ba != null ? k(d.ba) : null;
    const rows = [];
    for (let x = this.center + N; x >= this.center - N; x--) {
      const b = bids.get(x), a = asks.get(x), v = vol.get(x);
      const cls = [x === kl ? 'last' : '', x === kb ? 'bb' : '', x === ka ? 'ba' : '', x * tick % (tick * 4 * 10) === 0 ? 'round' : ''].join(' ');
      const vt = v ? v[0] + v[1] : 0;
      rows.push(`<div class="at-row ${cls}">
        <span class="c-b">${b ? `<i style="width:${(b / maxQ * 100).toFixed(1)}%"></i><em>${n0.format(b)}</em>` : ''}</span>
        <span class="c-p">${pf.format(x * tick)}</span>
        <span class="c-a">${a ? `<i style="width:${(a / maxQ * 100).toFixed(1)}%"></i><em>${n0.format(a)}</em>` : ''}</span>
        <span class="c-v">${vt ? `<i class="vb" style="width:${(v[0] / maxV * 100).toFixed(1)}%"></i><i class="vs" style="left:${(v[0] / maxV * 100).toFixed(1)}%;width:${(v[1] / maxV * 100).toFixed(1)}%"></i><em>${fmtCompact(vt, vt >= 1e4 ? 1 : 0)}</em>` : ''}</span>
      </div>`);
    }
    box.innerHTML = rows.join('');
    if (scroll) { const r = box.querySelector('.at-row.last') || box.children[N]; r?.scrollIntoView({ block: 'center' }); }
  }

  // ------------------------------------------------------------ Smart Tape
  tape(head, body) {
    head.innerHTML = `<b class="nowrap">Smart Tape</b><span class="muted">ATAS</span><div class="grow"></div>
      <label class="mini" title="Nur Orders ab so vielen Kontrakten">ab <input id="atTMin" type="number" min="1" step="1" value="${this.cfg.tapeMin}"></label>
      <label class="mini" title="Ab so vielen Kontrakten fett und farbig hinterlegt">groß <input id="atTBig" type="number" min="1" step="1" value="${this.cfg.tapeBig}"></label>`;
    if (this._nobook(body)) return;
    body.innerHTML = `<div class="tp-head at-tp"><span>Zeit</span><span>Preis</span><span>Kontr.</span></div><div id="atTape" class="tape"></div>`;
    $('#atTMin').onchange = (e) => { this.cfg.tapeMin = Math.max(1, +e.target.value || 1); this.save(); this._tapeBody(); };
    $('#atTBig').onchange = (e) => { this.cfg.tapeBig = Math.max(1, +e.target.value || 1); this.save(); this._tapeBody(); };
    this.app.atas.need('tape');
    this._tapeBody();
  }
  _tapeBody() {
    const box = $('#atTape');
    if (!box) return;
    const t = this.app.atas.tape, min = this.cfg.tapeMin, big = this.cfg.tapeBig;
    const rows = [];
    for (let i = t.length - 1; i >= 0 && rows.length < 250; i--) {
      const x = t[i];
      if (x.v < min) continue;
      const cls = x.s > 0 ? 'up' : x.s < 0 ? 'dn' : '';
      const sz = x.v >= big ? 'big' : x.v >= big / 3 ? 'mid' : '';
      const px = x.p1 !== x.p0 ? `${fmtPrice(x.p0)}<small>→${fmtPrice(x.p1)}</small>` : fmtPrice(x.p1);
      rows.push(`<div class="tp-row at-tp ${cls} ${sz}"><span>${fmtTime(x.t, this.tz, true)}</span><span>${px}</span><span>${n0.format(x.v)}</span></div>`);
    }
    box.innerHTML = rows.join('') || `<div class="muted pad">${this.app.atas.err.tape ? esc(this.app.atas.err.tape) : 'Warte auf Trades …'}</div>`;
  }

  // ------------------------------------------------------------ News & Wirtschaftskalender
  news(head, body) {
    head.innerHTML = `<b>News & Kalender</b><span class="muted">ATAS</span><div class="grow"></div>`;
    if (!ATAS_INFO) { body.innerHTML = '<div class="muted pad">Nur in der lokalen Version mit ATAS.</div>'; return; }
    body.innerHTML = '<div id="atNews" class="at-news"><div class="muted pad">lädt …</div></div>';
    this.app.atas.need('news');
    this._newsBody();
  }
  _newsBody() {
    const box = $('#atNews');
    const n = this.app.atas.news;
    if (!box) return;
    if (!n) { box.innerHTML = `<div class="muted pad">${esc(this.app.atas.err.news || 'lädt …')}</div>`; return; }
    if (!n.ok) { box.innerHTML = `<div class="info-box">${esc(n.status || 'News aus ATAS nicht verfügbar')}<br><span class="muted">Im TQI-Indikator „News & Wirtschaftskalender von ATAS“ einschalten (ab ATAS-Version mit „Market News“).</span></div>`; return; }
    const now = Date.now(), tz = this.tz;
    const dayKey = (t) => new Date(t).toLocaleDateString('de-DE', { timeZone: tz === 'UTC' ? 'UTC' : tz || undefined, weekday: 'short', day: '2-digit', month: '2-digit' });
    const evs = (n.events || []).filter(e => e.t >= now - 18 * 3600e3 && e.t <= now + 7 * DAY);
    let cal = '', lastDay = '';
    const next = evs.find(e => e.t > now && e.imp >= 2);
    for (const e of evs) {
      const dk = dayKey(e.t);
      if (dk !== lastDay) { cal += `<div class="an-day">${esc(dk)}</div>`; lastDay = dk; }
      const beat = e.act != null && e.est != null ? (e.act > e.est ? 'up' : e.act < e.est ? 'dn' : '') : '';
      cal += `<div class="an-ev ${e.t < now ? 'past' : ''} ${e === next ? 'next' : ''} imp${e.imp}">
        <span class="an-t">${fmtTime(e.t, tz)}</span><span class="an-c">${esc(e.country)}</span>${impDots(e.imp)}
        <span class="an-n">${esc(e.type)}${e.period ? ` <small>${esc(e.period)}</small>` : ''}</span>
        <span class="an-v"><b class="${beat}">${numOrDash(e.act)}</b><small>Prog. ${numOrDash(e.est)} · vorher ${numOrDash(e.prev)}</small></span>
      </div>`;
    }
    const arts = (n.news || []).slice(0, 80);
    const open = this.cfg.newsOpen || {};
    const list = arts.map((a, i) => `<div class="an-art ${open[a.t + a.title] ? 'open' : ''}" data-k="${esc(a.t + a.title)}">
      <i class="an-pol" style="background:${a.pol > 0.2 ? 'var(--up)' : a.pol < -0.2 ? 'var(--dn)' : 'var(--border2)'}"></i>
      <div><div class="an-h"><span class="muted">${fmtTime(a.t, tz)}</span> ${esc(a.title)}</div>
      ${a.text ? `<div class="an-x">${esc(a.text)}${a.link ? ` <a href="${esc(a.link)}" target="_blank" rel="noopener noreferrer">Quelle ↗</a>` : ''}</div>` : ''}
      ${a.tags ? `<div class="an-tags">${esc(a.tags)}</div>` : ''}</div></div>`).join('');
    box.innerHTML = `<div class="an-sec">Wirtschaftskalender</div>${cal || '<div class="muted pad">Keine Termine.</div>'}
      <div class="an-sec">Nachrichten</div>${list || '<div class="muted pad">Noch keine Nachrichten.</div>'}
      <div class="an-foot muted">${esc(n.status || '')}</div>`;
    box.querySelectorAll('.an-art').forEach(el => el.onclick = (e) => {
      if (e.target.closest('a')) return;
      const k = el.dataset.k;
      this.cfg.newsOpen = { ...(this.cfg.newsOpen || {}), [k]: !el.classList.contains('open') };
      el.classList.toggle('open');
    });
  }

  // ------------------------------------------------------------ Konto (nur anzeigen)
  acct(head, body) {
    head.innerHTML = `<b>Konto</b><span class="muted">ATAS · nur anzeigen</span><div class="grow"></div>`;
    if (!ATAS_INFO) { body.innerHTML = '<div class="muted pad">Nur in der lokalen Version mit ATAS.</div>'; return; }
    body.innerHTML = '<div id="atAcct" class="at-acct"><div class="muted pad">lädt …</div></div>';
    this.app.atas.need('acct');
    this._acctBody();
  }
  _acctBody() {
    const box = $('#atAcct');
    const a = this.app.atas.acct;
    if (!box) return;
    if (!a) { box.innerHTML = `<div class="muted pad">${esc(this.app.atas.err.acct || 'lädt …')}</div>`; return; }
    if (a.off) { box.innerHTML = '<div class="info-box">Im TQI-Indikator in ATAS „Konto: Position, Orders, Ausführungen (nur anzeigen)“ einschalten.</div>'; return; }
    const tz = this.tz, pv = +a.pv || 20;
    const execs = (a.execs || []).slice().sort((x, y) => x.t - y.t);
    const rt = roundTrips(execs.map(e => ({ ...e, pv })));
    const s0 = this.app.sess?.last?.(Date.now())?.[0] ?? (Date.now() - (Date.now() % DAY));
    const today = rt.trips.filter(t => t.t1 >= s0);
    const pnlT = today.reduce((x, t) => x + t.pts * t.q * t.pv, 0);
    const fees = execs.filter(e => e.t >= s0).reduce((x, e) => x + (+e.fee || 0), 0);
    const wins = today.filter(t => t.pts > 0).length;
    const pos = a.pos && Math.abs(+a.pos.vol) > 0 ? a.pos : null;
    const last = this.app.atas.dom?.last;
    const card = (l, v, cls = '') => `<div class="ac-card"><small>${l}</small><b class="${cls}">${v}</b></div>`;
    box.innerHTML = `
      <div class="ac-top"><span class="ac-acc">${esc(a.account || 'Konto')}</span><span class="muted">${esc(a.code || '')}</span></div>
      <div class="ac-cards">
        ${card('Kontostand', n2.format(+a.balance || 0) + ' $')}
        ${card('Heute (Trades)', money(pnlT), pnlT > 0 ? 'up' : pnlT < 0 ? 'dn' : '')}
        ${card('Offen', money(+a.openPnl || +(pos?.pnl) || 0), (+a.openPnl || +(pos?.pnl) || 0) >= 0 ? 'up' : 'dn')}
        ${card('Trefferquote heute', today.length ? Math.round(wins / today.length * 100) + ' % (' + today.length + ')' : '–')}
        ${card('Gebühren heute', n2.format(fees) + ' $')}
        ${card('Geschlossen (ATAS)', money(+a.closedPnl || 0), (+a.closedPnl || 0) >= 0 ? 'up' : 'dn')}
      </div>
      <div class="an-sec">Position</div>
      ${pos ? `<div class="ac-pos ${pos.vol > 0 ? 'long' : 'short'}"><b>${pos.vol > 0 ? 'LONG' : 'SHORT'} ${Math.abs(pos.vol)}</b><span>@ ${fmtPrice(+pos.avg)}</span>${last ? `<span class="muted">Kurs ${fmtPrice(last)} (${n2.format((last - pos.avg) * Math.sign(pos.vol))} Pkt.)</span>` : ''}<b class="${+pos.pnl >= 0 ? 'up' : 'dn'}">${money(+pos.pnl || 0)}</b></div>` : '<div class="muted pad">flat – keine Position</div>'}
      <div class="an-sec">Offene Orders</div>
      ${(a.orders || []).length ? a.orders.map(o => { const px = o.type.startsWith('Stop') ? (+o.trigger || +o.price) : +o.price; return `<div class="ac-ord"><span class="${o.side > 0 ? 'up' : 'dn'}">${o.side > 0 ? 'Kauf' : 'Verkauf'}</span><span>${esc(o.type)}</span><span>${o.left || o.qty}</span><b>${fmtPrice(px)}</b></div>`; }).join('') : '<div class="muted pad">keine</div>'}
      <div class="an-sec">Trades heute</div>
      ${today.length ? today.slice().reverse().map(t => `<div class="ac-trip"><span class="${t.long ? 'up' : 'dn'}">${t.long ? 'Long' : 'Short'} ${t.q}</span><span class="muted">${fmtTime(t.t0, tz)}–${fmtTime(t.t1, tz)}</span><b class="${t.pts >= 0 ? 'up' : 'dn'}">${money(t.pts * t.q * t.pv)}</b><small>${fmtPrice(t.p0)} → ${fmtPrice(t.p1)} · ${t.pts >= 0 ? '+' : ''}${n2.format(t.pts)} Pkt.</small></div>`).join('') : '<div class="muted pad">noch keine</div>'}
      <div class="an-sec">Ausführungen</div>
      ${execs.slice(-40).reverse().map(e => `<div class="ac-ex"><span class="muted">${fmtTime(e.t, tz, true)}</span><span class="${e.side > 0 ? 'up' : 'dn'}">${e.side > 0 ? 'Kauf' : 'Verkauf'} ${e.vol}</span><span>${fmtPrice(e.price)}</span><span class="muted">${esc(e.sec || '')}</span></div>`).join('') || '<div class="muted pad">keine</div>'}
      <div class="an-foot muted">Nur anzeigen: Orders gibst du in ATAS auf. Pfeile im Chart: Indikator „Meine Trades (ATAS-Konto)“.</div>`;
  }
}
