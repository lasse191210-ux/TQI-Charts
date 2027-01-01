# Tests für Version 1.9.15
#  A) Vorlage „Footprint + Tape (wie ATAS)“: steht unter „Weitere Vorlagen …“ (im Menü selbst steht als vierte die
#     Ansicht „Ausführung“, siehe test/v1915b.py); beim Auswählen 1 Min., hineingezoomt,
#     am PC das Tape offen; Footprint Bid × Ask mit Delta-Farbe und Tabelle in ATAS-Reihenfolge; das Design bleibt, wie es
#     ist; Tape im ATAS-Stil (ganze Zeile farbig, Spalte Menge) nur in dieser Vorlage; Handy; Vorlage per Adresse.
#  B) Footprint-Historie: der sichtbare Bereich wird geladen – auch weit zurück, ohne alles dazwischen (Sprung an die
#     Zeit); die Zellen stimmen mit den Trades der (nachgestellten) Börse überein; älter als 48 Std. wird bei Binance Perp
#     nicht gefragt; nach Neuladen kommt alles aus dem Browser-Speicher (keine neue Abfrage), auch in einem zweiten
#     Fenster; nach einem Abbruch des Streams hängt die Historie wieder zusammen.
# Aufruf: python3 test/v1915.py  → Screenshots in test/out/v1915_*.png
import json, math, os, re, sys, time
from urllib.parse import urlparse, parse_qs
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e2e
from e2e import serve, OUT, route_handler
from v16 import FAKE_WS, LAST
import v193b
from playwright.sync_api import sync_playwright

ORIGIN = 'http://tqi.test:8765'
URL = ORIGIN + '/index.html'
MIN, HOUR = 60_000, 3_600_000
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1}
MAIN = {**V, 'template': 'bild', 'theme': 'light', 'tf': '15m', 'rightOpen': False, 'market': 'binance-perp', 'base': 'BTC', 'symMem': False, 'watchlist': ['BTC', 'ETH'], 'tabsOn': False, 'indicators': []}
NAMES = ['Standard (hell)', '4 Charts (30m · 1h · 4h · 1D)', 'TPO-Ansicht (wie MMT)', 'Ausführung (Delta-Kerzen · Heatmap · Tape)', 'Level-Übersicht (MSB · SFP · VWAPs)']   # ab 1.9.19 als fünfte die „Level-Übersicht“
# ab 1.9.21 steht am PC als dritte Zeile die Ansicht „1 Chart groß“ (am Handy nicht: dort sind die „4 Charts“ schon ein Chart)
NAMES_PC = NAMES[:2] + ['1 Chart groß (30m · 1h · 4h · 1D)'] + NAMES[2:]
MENU = "[...document.querySelectorAll('%s .mi.tpl')].map(x => x.querySelector('b').textContent + (x.classList.contains('on') ? '*' : ''))"
STATE = """(() => { const bt = tqi.bt, r = tqi.chart.timeScale().getVisibleLogicalRange(), fp = tqi.overlay.scene.footprints[0];
  return { tpl: tqi.state.template, tf: tqi.state.tf, sp: tqi.chart.timeScale().options().barSpacing, right: [tqi.state.rightOpen, tqi.state.rightPanel], theme: tqi.state.theme,
    candles: tqi.state.candles, ind: tqi.state.indicators.map(x => [x.type, x.s.mode, x.s.fill, x.s.statsPos, x.s.statsOrder, !!x.s.sBuy, !!x.s.sSell, !!x.s.sCum]),
    fp: fp ? fp.bars.length : 0, info: bt.info(), rb: bt.data ? bt.data.rb : 0, n: tqi.bars.length, vis: r && [Math.floor(r.from), Math.ceil(r.to)], seek: bt.seekOk }; })()"""
# sichtbarer Bereich (ohne die laufende Kerze) vollständig da und nichts lädt mehr
COVERED = """(() => { const r = tqi.chart.timeScale().getVisibleLogicalRange(); if (!r || !tqi.bt.active) return false;
  const b = tqi.bars, i0 = Math.max(0, Math.floor(r.from)), i1 = Math.min(b.length - 1, Math.ceil(r.to));
  return i1 > i0 && tqi.bt.covered(b[i0].t, b[i1].t) && !tqi.bt.loading; })()"""
VISBARS = """(() => { const r = tqi.chart.timeScale().getVisibleLogicalRange(), b = tqi.bars, i0 = Math.max(0, Math.floor(r.from)), i1 = Math.min(b.length - 1, Math.ceil(r.to));
  const fp = tqi.overlay.scene.footprints[0], ms = tqi.tfMs ? tqi.tfMs() : (b[1].t - b[0].t);
  return { i0, i1, t0: b[i0].t, t1: b[i1].t, ms, drawn: fp ? fp.bars.filter(x => x.i >= i0 && x.i < i1).map(x => [x.i, !!x.partial]) : [] }; })()"""
MINUTE = "(mt) => { const m = tqi.bt.data.min.get(mt); return m ? [...m.rows].map(([k, c]) => [k, c[0], c[1]]) : null; }"
BARCELLS = "([t0, t1]) => [...tqi.bt.data.bar(t0, t1)].map(([k, c]) => [k, c[0], c[1]])"
COV = "tqi.bt.cov.list().map(x => [x[0], x[1] === Infinity ? null : x[1]])"
TAPE = """(sel) => { const box = document.querySelector(sel), head = box.previousElementSibling;
  const up = box.querySelector('.tp-row.up:not(.liq)'), dn = box.querySelector('.tp-row.dn:not(.liq)'), css = (e, p) => e ? getComputedStyle(e)[p] : null;
  return { atas: box.classList.contains('atas'), head: [...head.children].map(x => x.textContent), headAtas: head.classList.contains('atas'),
    cols: up ? up.children.length : 0, upBg: css(up, 'backgroundColor'), dnBg: css(dn, 'backgroundColor'), upCol: css(up && up.children[1], 'color'), text: getComputedStyle(document.documentElement).getPropertyValue('--text').trim(),
    rows: box.querySelectorAll('.tp-row').length }; }"""


def preset(main):
    return "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); localStorage.setItem('tqi-charts:v1', %s); }" % json.dumps(json.dumps(main))


def truth(t0, t1, rb):
    """Zellen [Stufe → (bid, ask)] aus den Trades der nachgestellten Börse für [t0, t1) – unabhängig von der Seite gerechnet."""
    rows = {}
    m0 = int((t0 - int(e2e.t1[0])) // MIN)
    for m in range(m0, m0 + int((t1 - t0) // MIN)):
        for x in e2e.agg_trades({'symbol': ['BTCUSDT'], 'fromId': [str(m * e2e.K_TR)], 'limit': [str(e2e.K_TR)]}):
            assert t0 <= x['T'] < t1, 'Test selbst falsch: Trade außerhalb der Kerze'
            k = math.floor(float(x['p']) / rb + 0.5)          # wie Math.round in JS
            c = rows.setdefault(k, [0.0, 0.0])
            c[0 if x['m'] else 1] += float(x['q'])           # m = Käufer war Maker → Verkauf (Bid)
    return rows


def same(got, want):
    if got is None: return 'keine Daten'
    g = {int(k): (a, b) for k, a, b in got}
    if set(g) != set(want): return f'Stufen verschieden: {len(g)} statt {len(want)}'
    for k, (a, b) in want.items():
        if abs(g[k][0] - a) > 1e-6 or abs(g[k][1] - b) > 1e-6: return f'Stufe {k}: {g[k]} statt {(a, b)}'
    return ''


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    REQ = []   # (Zeit, Parameter) jeder Trade-Abfrage an die Börse
    def need(ok, msg):
        if not ok: bad.append(msg)
    def handler(route):
        u = route.request.url
        if '/aggTrades' in u: REQ.append((time.time(), {k: v[0] for k, v in parse_qs(urlparse(u).query).items()}))
        return route_handler(route)
    # Nummer des ersten Trades einer Zeit bei der nachgestellten Börse (für „wurde dort gefragt?“)
    id_at = lambda t: int((t - int(e2e.t1[0])) // MIN) * e2e.K_TR
    def asked(t0, t1, since=0):
        """Trade-Abfragen (ab Index since), die in den Zeitraum [t0, t1) fallen: Sprung an eine Zeit oder Seite mit Nummern von dort."""
        out = []
        for _, q in REQ[since:]:
            if 'startTime' in q and t0 <= int(q['startTime']) < t1: out.append(q)
            elif 'fromId' in q and id_at(t0) - 1000 < int(q['fromId']) < id_at(t1): out.append(q)
        return out
    with sync_playwright() as pw:
        # der Test-Rechner gilt als sichere Herkunft, damit die Sperren zwischen Fenstern (Web Locks) wie auf der echten Seite da sind
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server', '--unsafely-treat-insecure-origin-as-secure=' + ORIGIN])

        def context(main, mobile=False):
            kw = dict(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True) if mobile else dict(viewport={'width': 1500, 'height': 900})
            c = browser.new_context(locale='de-DE', timezone_id='Europe/Berlin', **kw)
            c.add_init_script(FAKE_WS.replace('%LAST%', str(LAST)))
            c.add_init_script(preset(main))
            c.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), handler)
            c.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
            c.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
            c.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), v193b.other)
            return c
        def page_of(c, tag, url=URL):
            p = c.new_page()
            p.on('console', lambda m: errors.append(f'[{tag}] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
            p.on('pageerror', lambda e: errors.append(f'[pageerror {tag}] {e}'))
            p.on('dialog', lambda d: d.accept())
            p.goto(url)
            return p
        ready = lambda p, n=100: (p.wait_for_function(f'window.tqi && tqi.bars.length > {n}', timeout=40000), p.wait_for_timeout(1200))
        def look(p, back_bars, width=None):
            """Chart so schieben, dass die rechte Kante back_bars Kerzen vor der letzten liegt (Breite bleibt)."""
            p.evaluate("([back, w]) => { const ts = tqi.chart.timeScale(), r = ts.getVisibleLogicalRange(), ww = w || (r.to - r.from), to = tqi.bars.length - 1 - back; ts.setVisibleLogicalRange({ from: to - ww, to }); }", [back_bars, width])
        def covered(p, timeout=60000):
            p.wait_for_function(COVERED, timeout=timeout); p.wait_for_timeout(400)

        # =================================================================== A) Vorlage am PC
        c = context(MAIN)
        p = page_of(c, 'pc'); ready(p)
        ver = p.evaluate("import('./js/config.js').then(m => [m.APP.version, m.TPL_MAIN, !!m.TEMPLATES.fpatas, m.TEMPLATES.fpatas && [m.TEMPLATES.fpatas.theme || null, m.TEMPLATES.fpatas.look || null]])")
        R['version'] = ver
        need(tuple(int(x) for x in ver[0].split('.')) >= (1, 9, 15) and ver[1] == ['bild', 'mtf', 'mtf1', 'tpo', 'ex', 'lvl'] and ver[2] and ver[3] == [None, None], 'Version oder Vorlage falsch: ' + str(ver))
        R['locks'] = p.evaluate("!!navigator.locks && !!tqi.bt.o.locks && !!tqi.bt.o.db")
        need(R['locks'], 'Sperren zwischen Fenstern oder Speicher fehlen im Test-Browser')
        p.click('#tplBtn'); p.wait_for_timeout(350)
        R['menue'] = p.evaluate(MENU % '.pop')
        need(R['menue'] == [NAMES_PC[0] + '*'] + NAMES_PC[1:], 'Menü „Vorlagen“ zeigt nicht die vier Haupt-Vorlagen: ' + str(R['menue']))
        p.screenshot(path=os.path.join(OUT, 'v1915_01_menue.png'))
        candles0 = p.evaluate("tqi.state.candles")
        # „Footprint + Tape (wie ATAS)“ liegt unter „Weitere Vorlagen …“; die Zelle „Ausführung · Heatmap“ steht in keiner Liste
        p.click('.pop [data-act="more"]'); p.wait_for_timeout(400)
        R['weitere'] = p.evaluate("[...document.querySelectorAll('#modal .tpl-more .mi.tpl')].map(x => x.dataset.tpl)")
        need('fpatas' in R['weitere'] and 'exheat' not in R['weitere'] and 'ex' not in R['weitere'], '„Weitere Vorlagen“: Liste falsch: ' + str(R['weitere']))
        p.click('#modal .tpl-more .mi.tpl[data-tpl="fpatas"]')
        p.wait_for_function("tqi.state.tf === '1m' && tqi.state.template === 'fpatas' && tqi.bars.length > 100", timeout=40000)
        p.wait_for_function("(tqi.overlay.scene.footprints[0]?.bars.length || 0) > 2", timeout=40000)
        covered(p)
        st = p.evaluate(STATE); R['vorlage'] = st
        need(st['tpl'] == 'fpatas' and st['tf'] == '1m' and st['sp'] == 84 and st['right'] == [True, 'tape'], 'Vorlage stellt Ansicht nicht ein (1 Min., hineingezoomt, Tape offen): ' + str(st))
        need(st['theme'] == 'light' and st['candles'] == candles0, 'Vorlage hat das Design geändert: ' + str([st['theme'], st['candles'], candles0]))
        need(st['ind'] == [['footprint', 'bidask', 'delta', 'bottom', 'atas', True, True, True]], 'Footprint der Vorlage falsch eingestellt: ' + str(st['ind']))
        p.wait_for_function("document.querySelectorAll('#tapeList .tp-row').length > 8", timeout=20000); p.wait_for_timeout(500)
        tp = p.evaluate(TAPE, '#tapeList'); R['tape'] = tp
        need(tp['atas'] and tp['headAtas'] and tp['head'] == ['Zeit', 'Preis', 'Menge', '$'] and tp['cols'] == 4, 'Tape nicht im ATAS-Stil (4 Spalten mit Menge): ' + str(tp))
        need(tp['upBg'] not in (None, 'rgba(0, 0, 0, 0)') and tp['dnBg'] not in (None, 'rgba(0, 0, 0, 0)') and tp['upBg'] != tp['dnBg'], 'Tape: Zeilen nicht in der Farbe der Seite: ' + str(tp))
        p.screenshot(path=os.path.join(OUT, 'v1915_02_vorlage_hell.png'))

        # =================================================================== B) Historie
        rb = st['rb']
        vb = p.evaluate(VISBARS); R['sichtbar'] = {k: vb[k] for k in ('i0', 'i1')}
        need(len(vb['drawn']) >= 5 and not any(x[1] for x in vb['drawn'][:-1]), 'Sichtbare Kerzen nicht alle als vollständiger Footprint gezeichnet: ' + str(vb['drawn']))
        # Zellen = Trades der Börse (drei Minuten aus dem sichtbaren Bereich)
        for i in (vb['i1'] - 2, vb['i1'] - 5, vb['i0'] + 1):
            mt = p.evaluate("(i) => tqi.bars[i].t", i)
            if mt + MIN > int(e2e.t1[-1]) + MIN: continue
            d = same(p.evaluate(MINUTE, mt), truth(mt, mt + MIN, rb))
            need(d == '', f'Footprint der Minute {i} stimmt nicht mit den Trades überein: {d}')
        n_live = len(REQ)
        R['abfragen_start'] = n_live
        # ---- weit zurück (18 Std.): nur dieses Fenster wird geladen
        back = 18 * 60
        tfar = p.evaluate("(back) => tqi.bars[tqi.bars.length - 1 - back].t", back)
        look(p, back)
        try: p.wait_for_function("tqi.bt.info().includes('diesen Bereich')", timeout=6000); R['info_laden'] = p.evaluate("tqi.bt.info()")
        except Exception: R['info_laden'] = None
        covered(p)
        vf = p.evaluate(VISBARS)
        cov = p.evaluate(COV); R['stuecke'] = len(cov)
        new = REQ[n_live:]
        R['abfragen_fern'] = [len(new), len([q for _, q in new if 'startTime' in q])]
        need(len(cov) >= 2 and cov[0][1] is not None and cov[0][1] < tfar + 2 * HOUR, 'Fernes Fenster nicht als eigenes Stück geladen: ' + str(len(cov)))
        need(not p.evaluate("(t) => tqi.bt.cov.overlaps(t, t + 60000)", tfar + 9 * HOUR), 'Zwischen dem fernen Fenster und jetzt wurde geladen')
        need(1 <= len([q for _, q in new if 'startTime' in q and abs(int(q['startTime']) - tfar) < 2 * HOUR]) <= 3, 'Kein Sprung an die Zeit des fernen Fensters: ' + str([q for _, q in new][:4]))
        need(len(new) <= 14, 'Fernes Fenster: zu viele Abfragen: ' + str(len(new)))
        need(R['info_laden'] is not None, 'Anzeige „lädt diesen Bereich …“ erschien nicht')
        need(len(vf['drawn']) >= 5 and not any(x[1] for x in vf['drawn']), 'Fernes Fenster nicht als Footprint gezeichnet: ' + str(vf['drawn']))
        for i in (vf['i1'] - 2, vf['i0'] + 2):
            mt = p.evaluate("(i) => tqi.bars[i].t", i)
            d = same(p.evaluate(MINUTE, mt), truth(mt, mt + MIN, rb))
            need(d == '', f'Fernes Fenster, Minute {i}: Footprint stimmt nicht mit den Trades überein: {d}')
        R['info_fern'] = p.evaluate("tqi.bt.info()")
        p.screenshot(path=os.path.join(OUT, 'v1915_03_weit_zurueck.png'))
        far1m = [vf['t0'], vf['t1']]

        # ---- 5 Min.: älter als 48 Std. wird bei Binance Perp nicht gefragt; 40 Std. zurück lädt
        p.evaluate("tqi.setTf('5m')"); p.wait_for_function("tqi.state.tf === '5m' && tqi.bars.length > 800", timeout=40000); p.wait_for_timeout(1500)
        now = int(time.time() * 1000)
        n0 = len(REQ)
        look(p, 60 * 12)
        p.wait_for_timeout(5000)
        vo = p.evaluate(VISBARS)
        old = [q for _, q in REQ[n0:] if ('startTime' in q and int(q['startTime']) < now - 48 * HOUR) or ('fromId' in q and int(q['fromId']) < id_at(now - 48 * HOUR) - 1000)]
        R['alt'] = {'abfragen': len(old), 'info': p.evaluate("tqi.bt.info()"), 'gezeichnet': len(vo['drawn'])}
        need(not old, 'Älter als 48 Std. wurde bei der Börse gefragt: ' + str(old[:3]))
        need('48 Std.' in R['alt']['info'] and not vo['drawn'], 'Hinweis „älter als 48 Std.“ fehlt oder dort ist ein Footprint: ' + str(R['alt']))
        p.screenshot(path=os.path.join(OUT, 'v1915_04_aelter_als_48h.png'))
        look(p, 40 * 12)
        covered(p, 90000)
        v40 = p.evaluate(VISBARS)
        need(len(v40['drawn']) >= 5 and not any(x[1] for x in v40['drawn']), '40 Std. zurück (5 Min.): nicht als Footprint gezeichnet: ' + str(v40['drawn']))
        t5 = p.evaluate("(i) => tqi.bars[i].t", v40['i1'] - 3)
        d = same(p.evaluate(BARCELLS, [t5, t5 + 5 * MIN]), truth(t5, t5 + 5 * MIN, rb))
        need(d == '', '5-Min.-Kerze 40 Std. zurück stimmt nicht mit den Trades überein: ' + d)
        far5m = [v40['t0'], v40['t1']]
        p.evaluate("tqi.bt.save()"); p.wait_for_timeout(1500)

        # ---- Neuladen: alles Gesehene kommt aus dem Browser-Speicher, ohne neue Abfrage
        p.reload(); ready(p)
        p.wait_for_function("tqi.state.tf === '5m' && tqi.bt.active && tqi.bt.dbCov && tqi.bt.dbCov.l.length >= 2", timeout=40000)
        R['gespeichert'] = p.evaluate("tqi.bt.dbCov.l.length")
        n1 = len(REQ)
        look(p, 40 * 12)
        covered(p, 30000)
        again = asked(far5m[0] - HOUR, far5m[1] + HOUR, n1)
        R['neu_geladen_5m'] = len(again)
        need(not again, 'Nach dem Neuladen wurde das gespeicherte Fenster (5 Min., 40 Std. zurück) wieder bei der Börse gefragt: ' + str(again[:3]))
        d = same(p.evaluate(BARCELLS, [t5, t5 + 5 * MIN]), truth(t5, t5 + 5 * MIN, rb))
        need(d == '', 'Aus dem Speicher: 5-Min.-Kerze stimmt nicht: ' + d)
        v40b = p.evaluate(VISBARS)
        need(len(v40b['drawn']) >= 5 and not any(x[1] for x in v40b['drawn']), 'Aus dem Speicher: nicht als Footprint gezeichnet: ' + str(v40b['drawn']))
        p.screenshot(path=os.path.join(OUT, 'v1915_05_aus_dem_speicher.png'))

        # ---- zweites Fenster (gleicher Coin, 1 Min.): das ferne 1-Min.-Fenster kommt ebenfalls aus dem Speicher
        q = page_of(c, 'fenster2', URL + '?slot=11'); ready(q)
        # (ein neues Fenster beginnt mit dem Stand des Haupt-Charts: Vorlage schon da, Zeiteinheit 5 Min.)
        q.evaluate("(tqi.state.template === 'fpatas' || tqi.applyTemplate('fpatas', { user: true }), tqi.state.tf === '1m' || tqi.setTf('1m'))")
        q.wait_for_function("tqi.state.tf === '1m' && tqi.state.template === 'fpatas' && tqi.bars.length > 1200", timeout=40000); q.wait_for_timeout(2500)
        n2 = len(REQ)
        q.evaluate("(t) => { const ts = tqi.chart.timeScale(), r = ts.getVisibleLogicalRange(), w = r.to - r.from; let i = tqi.bars.length - 1; while (i > 0 && tqi.bars[i].t > t) i--; ts.setVisibleLogicalRange({ from: i - w, to: i }); }", far1m[1])
        q.wait_for_timeout(600)
        try: q.wait_for_function("(([a, b]) => tqi.bt.covered(a, b))", arg=[far1m[0] + 2 * MIN, far1m[1] - MIN], timeout=30000); ok2 = True
        except Exception: ok2 = False
        q.wait_for_timeout(1500)
        again = asked(far1m[0] + MIN, far1m[1], n2)
        R['fenster2'] = {'da': ok2, 'neu_gefragt': len(again), 'sperren': q.evaluate("!!tqi.bt.o.locks")}
        need(ok2 and not again, 'Zweites Fenster: gespeichertes Fenster nicht aus dem Speicher geholt: ' + str(R['fenster2']) + ' ' + str(again[:3]))
        mt = p.evaluate("(t) => Math.floor(t / 60000) * 60000", far1m[1] - 3 * MIN)
        d = same(q.evaluate(MINUTE, mt), truth(mt, mt + MIN, rb))
        need(d == '', 'Zweites Fenster: Minute aus dem Speicher stimmt nicht: ' + d)
        q.screenshot(path=os.path.join(OUT, 'v1915_06_zweites_fenster.png'))
        q.close()

        # ---- Stream bricht ab und kommt wieder: die Historie hängt danach wieder am Live-Stück
        p.evaluate("tqi.setTf('1m')"); p.wait_for_function("tqi.state.tf === '1m' && tqi.bars.length > 800", timeout=40000); p.wait_for_timeout(1000)
        p.evaluate("tqi.chart.timeScale().scrollToRealTime()"); covered(p)
        p.wait_for_function("tqi.bt.liveFrom != null && tqi.bt.fpFrom < tqi.bt.liveFrom", timeout=30000)
        lf0 = p.evaluate("tqi.bt.liveFrom")
        p.evaluate("tqi.hub.sock._reconnectNow ? tqi.hub.sock._reconnectNow() : tqi.hub.sock.sock._reconnectNow()")
        p.wait_for_function("(lf) => tqi.bt.liveFrom != null && tqi.bt.liveFrom > lf", arg=lf0, timeout=20000)
        p.wait_for_function("(lf) => tqi.bt.fpFrom < lf && !tqi.bt.loading", arg=lf0, timeout=40000)
        R['abbruch'] = p.evaluate("(lf) => ({ neu: tqi.bt.liveFrom > lf, zusammen: tqi.bt.fpFrom < lf, stuecke_oben: tqi.bt.cov.list().slice(-1)[0][1] === Infinity })", lf0)
        need(R['abbruch']['neu'] and R['abbruch']['zusammen'], 'Nach dem Abbruch des Streams hängt die Historie nicht wieder zusammen: ' + str(R['abbruch']))

        # ---- zurück zur Standard-Vorlage: Tape wieder wie gewohnt
        p.click('#tplBtn'); p.wait_for_timeout(350)
        p.click('.pop .mi.tpl[data-tpl="bild"]'); p.wait_for_function("tqi.state.template === 'bild'", timeout=20000); p.wait_for_timeout(1500)
        if not p.evaluate("tqi.state.rightOpen && tqi.state.rightPanel === 'tape'"): p.evaluate("tqi.setState({ rightOpen: true, rightPanel: 'tape' })")
        p.wait_for_function("document.querySelectorAll('#tapeList .tp-row').length > 5", timeout=20000); p.wait_for_timeout(700)
        tb = p.evaluate(TAPE, '#tapeList'); R['tape_standard'] = tb
        need(not tb['atas'] and not tb['headAtas'] and tb['head'] == ['Zeit', 'Preis', 'Größe $'] and tb['cols'] == 3, 'Tape bleibt außerhalb der Vorlage im ATAS-Stil: ' + str(tb))
        c.close()

        # =================================================================== dunkles Design bleibt dunkel; Vorlage per Adresse
        c = context({**MAIN, 'theme': 'dark', 'base': 'ETH'})
        p = page_of(c, 'dunkel', URL + '?tpl=fpatas&b=BTC&m=binance-perp')
        p.wait_for_function("window.tqi && tqi.state.template === 'fpatas' && tqi.state.tf === '1m' && tqi.bars.length > 100", timeout=40000)
        p.wait_for_function("(tqi.overlay.scene.footprints[0]?.bars.length || 0) > 2", timeout=40000); covered(p)
        sd = p.evaluate(STATE); R['dunkel'] = {k: sd[k] for k in ('tpl', 'tf', 'sp', 'right', 'theme')}
        need(sd['theme'] == 'dark' and sd['sp'] == 84 and sd['right'] == [True, 'tape'] and p.evaluate("tqi.state.base") == 'BTC' and 'tpl=' not in p.url, 'Vorlage per Adresse / dunkles Design: ' + str(R['dunkel']) + ' ' + p.url)
        p.wait_for_function("document.querySelectorAll('#tapeList .tp-row').length > 8", timeout=20000); p.wait_for_timeout(500)
        p.screenshot(path=os.path.join(OUT, 'v1915_07_vorlage_dunkel.png'))
        c.close()

        # =================================================================== Handy
        mc = context(MAIN, mobile=True)
        m = page_of(mc, 'handy'); ready(m)
        m.evaluate("tqi.ui.openTemplateSheet()"); m.wait_for_timeout(400)
        R['handy_menue'] = m.evaluate(MENU % '#modal')
        need(R['handy_menue'] == [NAMES[0] + '*'] + NAMES[1:], 'Handy: Vorlagen-Liste falsch: ' + str(R['handy_menue']))
        m.tap('#modal [data-act="more"]'); m.wait_for_timeout(500)
        m.tap('#modal .tpl-more .mi.tpl[data-tpl="fpatas"]')
        m.wait_for_function("tqi.state.tf === '1m' && tqi.state.template === 'fpatas' && tqi.bars.length > 100", timeout=40000)
        m.wait_for_function("(tqi.overlay.scene.footprints[0]?.bars.length || 0) > 2", timeout=40000); covered(m)
        sm = m.evaluate(STATE); R['handy'] = {k: sm[k] for k in ('tpl', 'tf', 'sp', 'right', 'theme', 'fp')}
        need(sm['sp'] == 60 and sm['theme'] == 'light' and sm['right'][0] is False, 'Handy: Vorlage falsch eingestellt: ' + str(R['handy']))
        m.screenshot(path=os.path.join(OUT, 'v1915_08_handy.png'))
        m.evaluate("tqi.ui.openMoreSheet()"); m.wait_for_timeout(300)
        m.tap('#mSeg button[data-k="tape"]'); m.wait_for_function("document.querySelectorAll('#mTape .tp-row').length > 5", timeout=15000); m.wait_for_timeout(600)
        tm = m.evaluate(TAPE, '#mTape'); R['tape_handy'] = tm
        need(tm['atas'] and tm['head'] == ['Zeit', 'Preis', 'Menge', '$'] and tm['cols'] == 4, 'Handy: Tape nicht im ATAS-Stil: ' + str(tm))
        m.screenshot(path=os.path.join(OUT, 'v1915_09_tape_handy.png'))
        mc.close()
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]
    R['probleme'] = bad
    print(json.dumps(R, indent=1, ensure_ascii=False))
    print('OK' if not bad and not errors else 'FEHLER')
    sys.exit(0 if not bad and not errors else 1)


if __name__ == '__main__':
    main()
