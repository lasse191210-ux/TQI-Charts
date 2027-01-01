# Tests für Version 1.9.21, Teil 3: „Wer treibt die Bewegung?“ und die Schalter
#  A) CVD-Vergleich (Binance Perp · Binance Spot · Coinbase Spot): drei Linien in einem Feld, Werte = CVD geteilt durch das
#     mittlere Kerzen-Volumen der Börse (nachgerechnet), Lesart in Worten in der Legende.
#  B) Funding über mehrere Börsen: Binance, Bybit, OKX nach Open Interest gewichtet (nachgerechnet), Anteile in der Legende.
#  C) Kasten „Wer treibt die Bewegung?“ rechts im Chart: Zeilen 1 / 4 / 24 Std. mit Preis, Delta, Open Interest (nachgerechnet);
#     steht rechts unter der Z-Tabelle, nicht links.
#  D) VWAP-Band 4 (Schalter) beim zeitbasierten VWAP und den Previous VWAPs.
#  E) TPO-Zeilengröße wie WEB3 Vince (Schalter in den Einstellungen).
#  F) Indikatoren stehen in der Liste; aus- und wieder einschalten.
# Aufruf: python3 test/v1921c.py  → Screenshots in test/out/v1921c_*.png
import json, math, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e2e
from e2e import serve, OUT, route_handler, MIN, HOUR, NOW
from v16 import FAKE_WS, LAST
import v193b
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1, 'mainMkV': 1}
MAIN = {**V, 'theme': 'light', 'rightOpen': False, 'market': 'binance-perp', 'base': 'BTC', 'symMem': False, 'tabsOn': False, 'template': 'leer', 'tf': '30m', 'fpAuto': False}
OI_BN = 80000.0                     # Binance: Open Interest in BTC
OI_BY, OI_OK = 2.0e9, 1.0e9         # Bybit, OKX: in US-Dollar
F_BN, F_BY, F_OK = 0.00006, 0.0001, 0.0002
def preset(items):
    sets = ' '.join("localStorage.setItem(%s, %s);" % (json.dumps(k), json.dumps(json.dumps(v))) for k, v in items.items())
    return "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); %s }" % sets
HDR = {'Access-Control-Allow-Origin': '*'}
def js(route, obj): route.fulfill(status=200, content_type='application/json', headers=HDR, body=json.dumps(obj))
def extra(route):
    u = urlparse(route.request.url); q = parse_qs(u.query); p = u.path
    if p.endswith('/fapi/v1/openInterest'): return js(route, {'openInterest': f'{OI_BN:.3f}', 'symbol': q.get('symbol', ['BTCUSDT'])[0], 'time': NOW})
    if 'bybit' in u.netloc and p.endswith('/funding/history'):
        return js(route, {'retCode': 0, 'result': {'list': [{'symbol': 'BTCUSDT', 'fundingRate': f'{F_BY:.6f}', 'fundingRateTimestamp': str(NOW // (8 * HOUR) * (8 * HOUR) - i * 8 * HOUR)} for i in range(60)]}})
    if 'bybit' in u.netloc and p.endswith('/tickers'):
        return js(route, {'retCode': 0, 'result': {'list': [{'symbol': 'BTCUSDT', 'markPrice': f'{LAST:.2f}', 'indexPrice': f'{LAST:.2f}', 'fundingRate': f'{F_BY:.6f}', 'nextFundingTime': str(NOW + 2 * HOUR), 'openInterest': '23000', 'openInterestValue': f'{OI_BY:.2f}'}]}})
    if 'okx' in u.netloc and p.endswith('/funding-rate-history'):
        return js(route, {'code': '0', 'data': [{'instId': 'BTC-USDT-SWAP', 'fundingRate': f'{F_OK:.6f}', 'realizedRate': f'{F_OK:.6f}', 'fundingTime': str(NOW // (8 * HOUR) * (8 * HOUR) - i * 8 * HOUR)} for i in range(60)]})
    if 'okx' in u.netloc and p.endswith('/funding-rate'):
        return js(route, {'code': '0', 'data': [{'instId': 'BTC-USDT-SWAP', 'fundingRate': f'{F_OK:.6f}', 'nextFundingTime': str(NOW + 2 * HOUR), 'fundingTime': str(NOW)}]})
    if 'okx' in u.netloc and p.endswith('/open-interest'):
        return js(route, {'code': '0', 'data': [{'instId': 'BTC-USDT-SWAP', 'instType': 'SWAP', 'oi': '1000000', 'oiCcy': '11000', 'oiUsd': f'{OI_OK:.2f}', 'ts': str(NOW)}]})
    if 'bybit' in u.netloc or 'coinbase' in u.netloc: return v193b.other(route)
    return route_handler(route)

DATA = "(() => { const o = {}; for (const x of tqi.state.indicators) { const d = tqi.data.get(x.uid); o[x.type] = d || null; } return o; })()"
# CVD-Vergleich nachrechnen: Perp aus den Chart-Kerzen (genau), Spot aus dem Speicher von Binance Spot
CVD = """(() => { const x = tqi.state.indicators.find(i => i.type === 'cvdx'), d = tqi.data.get(x.uid), b = tqi.bars, n = b.length, i0 = Math.max(0, n - 1000);
  const day = (t) => Math.floor(t / 864e5);
  const own = (src, exact) => { let cum = 0, vol = 0, cnt = 0, last = null, j = 0; while (j < src.length && src[j].t < b[i0].t) j++; let val = NaN;
    for (let i = i0; i < n; i++) { const end = i + 1 < n ? b[i + 1].t : Infinity; if (day(b[i].t) !== last) { cum = 0; last = day(b[i].t); }
      while (j < src.length && src[j].t < end) { const s = src[j]; cum += exact ? 2 * s.bv - s.v : (s.h > s.l ? s.v * (s.c - s.o) / (s.h - s.l) : 0); vol += s.v; cnt++; j++; } val = cum; }
    return val / (vol / cnt); };
  const st = (m) => tqi.hub.stores.get(m + '|BTC|' + tqi.state.tf);
  const lastOf = (k) => { const v = d.plots[k] && d.plots[k].values; return v ? v[n - 1] : null; };
  return { keys: Object.keys(d.plots), read: d.read, dirs: d.dirs, note: d.note || null, perp: [lastOf('perp'), own(b, true)], spot: [lastOf('spot'), st('binance-spot') ? own(st('binance-spot').bars, true) : null], cb: [lastOf('cb'), st('coinbase-spot') ? own(st('coinbase-spot').bars, false) : null],
    firstFinite: d.plots.perp ? Array.from(d.plots.perp.values).findIndex(Number.isFinite) : -1, n, i0 }; })()"""
DRV = """(() => { const x = tqi.state.indicators.find(i => i.type === 'driver'), d = tqi.data.get(x.uid), st = tqi.hub.stores.get('binance-perp|BTC|5m'), oi = tqi.ext.drv;
  const box = document.getElementById('drvbox'), r = box.getBoundingClientRect(), z = document.getElementById('ztable').getBoundingClientRect(), ch = document.querySelector('#chart, .chart-wrap, #chartWrap') || document.body;
  const now = Date.now();
  const calc = (h) => { const from = now - h * 3600e3, b = st.bars; let i0 = b.length; while (i0 > 0 && b[i0 - 1].t >= from) i0--; let delta = 0, vol = 0; for (let i = i0; i < b.length; i++) { delta += 2 * b[i].bv - b[i].v; vol += b[i].v; }
    const dp = (b[b.length - 1].c / b[i0].o - 1) * 100; let a = -1; for (let k = 0; k < oi.points.length; k++) { if (oi.points[k].t <= from) a = k; else break; } const doi = a >= 0 ? (oi.points[oi.points.length - 1].v / oi.points[a].v - 1) * 100 : null; return { dp, share: delta / vol, doi }; };
  return { rows: d.rows.map(q => ({ label: q.label, dp: q.dp, D: q.D, P: q.P, O: q.O, doi: q.doi, text: q.text, tone: q.tone, share: q.delta / q.vol })), calc: [1, 4, 24].map(calc), note: d.note,
    on: box.classList.contains('on'), box: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], z: [document.getElementById('ztable').classList.contains('on'), Math.round(z.bottom)], w: innerWidth,
    html: [...box.querySelectorAll('tbody tr')].map(t => t.textContent.replace(/\\s+/g, ' ').trim()), bars5: st.bars.length, oiN: oi.points.length }; })()"""


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    def need(ok, msg):
        if not ok: bad.append(msg)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        def context(items, w=1600, h=900):
            c = browser.new_context(viewport={'width': w, 'height': h}, locale='de-DE', timezone_id='Europe/Berlin')
            c.add_init_script(FAKE_WS.replace('%LAST%', str(LAST)))
            if items: c.add_init_script(preset(items))
            c.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), extra)
            c.route(re.compile(r'https://(www\.okx)\.com.*'), extra)
            c.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
            c.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), extra)
            return c
        log = lambda tag: (lambda m: errors.append(f'[{tag}] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        ctx = context({'tqi-charts:v1': MAIN})
        p = ctx.new_page(); p.on('console', log('pc')); p.on('pageerror', lambda e: errors.append(f'[pageerror] {e}')); p.on('dialog', lambda d: d.accept())
        p.goto(URL)
        p.wait_for_function("window.tqi && tqi.bars.length > 100 && tqi.drawings._key != null", timeout=40000); p.wait_for_timeout(800)

        # ================================================================ F) in der Liste
        R['liste'] = p.evaluate("import('./js/indicators.js').then(m => ['cvdx', 'driver', 'fundx'].map(t => m.TYPES[t] && [m.TYPES[t].name, m.TYPES[t].cat, m.TYPES[t].pane]))")
        need(R['liste'] == [['CVD-Vergleich (Spot · Perp · Coinbase)', 'of', 'own'], ['Wer treibt die Bewegung? (Preis · Delta · Open Interest)', 'of', 'main'], ['Funding über mehrere Börsen (nach Open Interest gewichtet)', 'of', 'own']], 'Neue Indikatoren fehlen in der Liste: ' + str(R['liste']))

        # ================================================================ A) CVD-Vergleich
        p.evaluate("tqi.addIndicator('cvdx')")
        p.wait_for_function("(() => { const x = tqi.state.indicators.find(i => i.type === 'cvdx'), d = x && tqi.data.get(x.uid); return d && d.plots && d.plots.perp && d.plots.spot && d.plots.cb; })()", timeout=40000); p.wait_for_timeout(1500)
        # (Live-Kurse kurz anhalten: sonst ändert sich die letzte Kerze zwischen Rechnung und Nachrechnung)
        p.evaluate("tqi.hub.stopLive()"); p.wait_for_timeout(300); p.evaluate("tqi.recompute()"); p.wait_for_timeout(700)
        c = p.evaluate(CVD); R['cvd'] = c
        p.evaluate("tqi.hub.startLive(tqi.state.market, tqi.state.base, tqi.barTf)")
        close = lambda a, b: a is not None and b is not None and abs(a - b) <= 1e-6 * max(1.0, abs(b))
        need(c['keys'] == ['perp', 'spot', 'cb'] and close(*c['perp']) and close(*c['spot']) and close(*c['cb']), 'CVD-Vergleich: Werte stimmen nicht mit der Nachrechnung überein: ' + str([c['keys'], c['perp'], c['spot'], c['cb']]))
        need(c['firstFinite'] == c['i0'] and c['n'] - c['i0'] <= 1000, 'CVD-Vergleich: Linie sollte die letzten 1000 Kerzen abdecken: ' + str([c['firstFinite'], c['i0'], c['n']]))
        need(isinstance(c['read'], str) and ('Spot' in c['read'] or 'Perp' in c['read']) and 'Coinbase' in c['read'] and all(c['dirs'].get(k) in (-1, 0, 1) for k in ('perp', 'spot', 'cb')), 'CVD-Vergleich: Lesart in Worten fehlt: ' + str([c['read'], c['dirs']]))
        R['cvd_legende'] = p.evaluate("[...document.querySelectorAll('#paneLegends .plg')].map(x => x.textContent.replace(/\\s+/g, ' ').trim())")
        need(any(c['read'] in t for t in R['cvd_legende']), 'CVD-Vergleich: die Lesart steht nicht in der Legende des Feldes: ' + str(R['cvd_legende']))

        # ================================================================ B) Funding gewichtet
        p.evaluate("tqi.addIndicator('fundx')")
        p.wait_for_function("(() => { const x = tqi.state.indicators.find(i => i.type === 'fundx'), d = x && tqi.data.get(x.uid); return d && d.plots && d.plots.f && tqi.ext.fundx && tqi.ext.fundx.list.length === 3; })()", timeout=40000); p.wait_for_timeout(1200)
        f = p.evaluate("(() => { const x = tqi.state.indicators.find(i => i.type === 'fundx'), d = tqi.data.get(x.uid), v = d.plots.f.values, n = v.length; return { last: v[n - 1], prev: v[n - 40], read: d.read, shares: d.shares, list: d.list, ext: tqi.ext.fundx.list.map(e => [e.id, e.points.length, e.hours, e.live, e.oiUsd]), lines: Object.keys(d.plots) }; })()")
        R['funding'] = f
        w = [OI_BN * round(LAST, 2), OI_BY, OI_OK]; tot = sum(w)   # (die Seite rechnet mit dem Mark-Preis, zwei Nachkommastellen)
        want_last = (F_BN * w[0] + F_BY * w[1] + F_OK * w[2]) / tot * 100
        need(f['list'] == ['Binance', 'Bybit', 'OKX'] and abs(f['last'] - want_last) < 1e-9 and all(abs(a - b / tot) < 1e-9 for a, b in zip(f['shares'], w)), 'Funding gewichtet: letzter Wert oder Anteile falsch: ' + str([f['last'], want_last, f['shares'], [x / tot for x in w]]))
        need(all(e[1] > 10 and e[2] == 8 for e in f['ext']) and abs(f['ext'][0][4] - w[0]) < 1 and f['ext'][1][4] == OI_BY and f['ext'][2][4] == OI_OK, 'Funding gewichtet: Daten der Börsen falsch: ' + str(f['ext']))
        need('Binance' in f['read'] and 'Bybit' in f['read'] and 'OKX' in f['read'] and '% des OI' in f['read'] and f['lines'] == ['f'], 'Funding gewichtet: Legende falsch: ' + str([f['read'], f['lines']]))
        # Verlauf: Binance schwankt (Nachbildung), Bybit und OKX konstant → gewichteter Wert in der Vergangenheit ≠ letzter Wert, aber endlich
        need(f['prev'] is not None and math.isfinite(f['prev']), 'Funding gewichtet: kein Verlauf: ' + str(f['prev']))
        # einzelne Börsen als Linien; eine Börse abschalten
        p.evaluate("(() => { const x = tqi.state.indicators.find(i => i.type === 'fundx'); tqi.updateIndicator(x.uid, { ...x.s, lines: true, ok: false }, { local: true }); })()"); p.wait_for_timeout(1200)
        f2 = p.evaluate("(() => { const x = tqi.state.indicators.find(i => i.type === 'fundx'), d = tqi.data.get(x.uid), v = d.plots.f.values; return { last: v[v.length - 1], lines: Object.keys(d.plots), list: d.list, bn: d.plots.bn.values[v.length - 1], by: d.plots.by.values[v.length - 1] }; })()")
        R['funding_ohne_okx'] = f2
        need(f2['list'] == ['Binance', 'Bybit'] and f2['lines'] == ['f', 'bn', 'by'] and abs(f2['last'] - (F_BN * w[0] + F_BY * w[1]) / (w[0] + w[1]) * 100) < 1e-9 and abs(f2['bn'] - F_BN * 100) < 1e-12 and abs(f2['by'] - F_BY * 100) < 1e-12, 'Funding ohne OKX / mit Linien falsch: ' + str(f2))

        # ================================================================ C) Kasten „Wer treibt die Bewegung?“
        p.evaluate("tqi.addIndicator('driver')")
        p.wait_for_function("(() => { const x = tqi.state.indicators.find(i => i.type === 'driver'), d = x && tqi.data.get(x.uid); return d && d.rows && d.rows.length === 3 && d.rows.every(r => r.P != null) && document.getElementById('drvbox').classList.contains('on'); })()", timeout=40000); p.wait_for_timeout(800)
        d = p.evaluate(DRV); R['treiber'] = d
        sgn = lambda x, dead: 1 if x > dead else -1 if x < -dead else 0
        for row, cal, h in zip(d['rows'], d['calc'], (1, 4, 24)):
            dead_p = 0.1 if h <= 1 else 0.2 if h <= 4 else 0.4; dead_o = 0.2 if h <= 1 else 0.4 if h <= 4 else 0.8
            need(abs(row['dp'] - cal['dp']) < 0.05 and abs(row['doi'] - cal['doi']) < 1e-6 and abs(row['share'] - cal['share']) < 0.01, f'Kasten, Fenster {h} Std.: Werte weichen von der Nachrechnung ab: ' + str([row, cal]))
            want = {(1, 1, 1): 'Neue Longs – starke Bewegung', (1, 1, -1): 'Shorts werden geschlossen – kein starkes Kaufsignal', (-1, -1, 1): 'Neue Shorts – starker Verkaufsdruck', (-1, -1, -1): 'Longs werden geschlossen – kein starkes Verkaufssignal'}
            key = (row['P'], row['D'], row['O'])
            need(row['text'] == (want.get(key) or ('Preis seitwärts' if row['P'] == 0 else 'gemischt – kein klares Bild')), f'Kasten, Fenster {h} Std.: Lesart passt nicht zu Preis / Delta / OI: ' + str(row))
            need(row['O'] == sgn(row['doi'], dead_o), f'Kasten, Fenster {h} Std.: Richtung des Open Interest falsch: ' + str(row))
        need(d['on'] and len(d['html']) == 3 and d['html'][0].startswith('1 Std.') and d['box'][0] > d['w'] * 0.6 and d['box'][2] <= d['w'], 'Der Kasten steht nicht rechts im Chart: ' + str([d['on'], d['html'], d['box'], d['w']]))
        p.screenshot(path=os.path.join(OUT, 'v1921c_01_indikatoren.png'))
        # mit Z-Tabelle (Rolling VWAP): der Kasten rückt darunter
        p.evaluate("tqi.addIndicator('rvwap')"); p.wait_for_function("document.getElementById('ztable').classList.contains('on')", timeout=40000); p.wait_for_timeout(1200)
        d2 = p.evaluate(DRV); R['treiber_mit_z'] = [d2['box'], d2['z']]
        need(d2['z'][0] and d2['box'][1] >= d2['z'][1], 'Der Kasten überdeckt die Z-Tabelle: ' + str(R['treiber_mit_z']))
        # ausschalten: Kasten weg; wieder an
        p.evaluate("tqi.toggleIndicator(tqi.state.indicators.find(i => i.type === 'driver').uid)"); p.wait_for_timeout(600)
        need(not p.evaluate("document.getElementById('drvbox').classList.contains('on')"), 'Kasten bleibt nach dem Ausschalten des Indikators stehen')
        p.evaluate("tqi.toggleIndicator(tqi.state.indicators.find(i => i.type === 'driver').uid)"); p.wait_for_timeout(600)
        need(p.evaluate("document.getElementById('drvbox').classList.contains('on')"), 'Kasten kommt nach dem Einschalten nicht wieder')

        # ================================================================ D) Band 4
        p.evaluate("tqi.addIndicator('tvwap'); tqi.addIndicator('pvwap')"); p.wait_for_timeout(2500)
        names = "(() => { const s = tqi.overlay.scene; return [...new Set([...(s.lines || []).map(l => l.name), ...(s.levels || []).map(l => l.name)].filter(x => x && /4σ/.test(x)))].sort(); })()"
        R['band4_aus'] = p.evaluate(names)
        need(R['band4_aus'] == [], 'Band 4 ist ohne den Schalter zu sehen: ' + str(R['band4_aus']))
        p.evaluate("(() => { for (const t of ['tvwap', 'pvwap']) { const x = tqi.state.indicators.find(i => i.type === t); tqi.updateIndicator(x.uid, { ...x.s, b4: true }, { local: true }); } })()"); p.wait_for_timeout(2000)
        R['band4_an'] = p.evaluate(names)
        need(any(x.startswith('W ') for x in R['band4_an']) and any(x.startswith('pW ') for x in R['band4_an']) and any('+4σ' in x for x in R['band4_an']) and any('−4σ' in x for x in R['band4_an']), 'Band 4 fehlt mit dem Schalter: ' + str(R['band4_an']))
        R['band4_schema'] = p.evaluate("import('./js/indicators.js').then(m => [m.TYPES.tvwap.schema.some(f => f.k === 'b4'), m.TYPES.pvwap.schema.some(f => f.k === 'b4'), m.TYPES.tvwap.defaults.b4, m.TYPES.pvwap.defaults.b4])")
        need(R['band4_schema'] == [True, True, False, False], 'Band 4: Schalter fehlt in den Einstellungen oder ist von sich aus an: ' + str(R['band4_schema']))

        # ================================================================ E) TPO-Zeilengröße wie WEB3 Vince
        row = "(() => { const d = tqi.hub.stores.get('binance-perp|BTC|1D').bars; const r = d.slice(-15, -1).map(b => b.h - b.l); return [tqi.rowSize(), r.reduce((a, b) => a + b, 0) / r.length / 125, tqi.state.tpoVince]; })()"
        r0 = p.evaluate(row)
        p.evaluate("tqi.ui.openSettings && tqi.ui.openSettings()"); p.wait_for_timeout(500)
        R['tpo_schalter'] = p.evaluate("[...document.querySelectorAll('#modal label, #modal .row, #modal .f')].some(x => /wie WEB3 Vince: Tagesspanne der letzten 14 Tage/.test(x.textContent))")
        p.keyboard.press('Escape'); p.wait_for_timeout(200)
        p.evaluate("tqi.setState({ tpoVince: true })"); p.wait_for_timeout(500)
        r1 = p.evaluate(row); R['tpo'] = [r0, r1]
        need(r0[2] is False and r1[2] is True and abs(r1[0] - r1[1]) / r1[1] < 0.06 and r0[0] != r1[0], 'TPO-Zeilengröße wie WEB3 Vince: Wert falsch: ' + str(R['tpo']))
        p.reload(); p.wait_for_function("window.tqi && tqi.bars.length > 100 && tqi.hub.stores.get('binance-perp|BTC|1D') && tqi.hub.stores.get('binance-perp|BTC|1D').bars.length > 20", timeout=40000); p.wait_for_timeout(500)
        need(p.evaluate("tqi.state.tpoVince") is True and abs(p.evaluate("tqi.rowSize()") - r1[0]) < 1e-9, 'TPO-Schalter geht beim Neuladen verloren')
        ctx.close()
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]
    R['probleme'] = bad
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str)[:9000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
