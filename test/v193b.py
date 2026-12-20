# Tests für Version 1.9.3: Rolling VWAP wie WEB3 Vince („Mein eigener Indikator (RVWAP)“):
# 365 Tage auf 1D, 90/30 Tage auf 1h, 7 Tage auf 15m; BTC/ETH/SOL aus Binance + Coinbase + Bybit (Spot) zusammen; Standardabweichungs-Bänder.
# Coinbase und Bybit werden hier mit eigenen (leicht anderen) Preisen und Volumen simuliert, damit die Zusammenrechnung prüfbar ist.
# Aufruf: python3 test/v193b.py  → Screenshots in test/out/v193b_*.png
import json, os, re, sys, datetime
import numpy as np
from urllib.parse import urlparse, parse_qs
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, series, IV_MS, DAY, MIN
from v16 import ctx_for
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
# Börse: (Preisfaktor, Volumenfaktor)
F = {'binance': (1.0, 1.0), 'coinbase': (1.0004, 0.35), 'bybit': (0.9997, 0.6)}
CB_IV = {60: '1m', 300: '5m', 900: '15m', 3600: '1h', 21600: '6h', 86400: '1d'}
BY_IV = {'1': '1m', '3': '3m', '5': '5m', '15': '15m', '30': '30m', '60': '1h', '120': '2h', '240': '4h', '360': '6h', '720': '12h', 'D': '1d'}


def bars(iv, ex):
    T, O, H, L, C, V, _ = series(iv)
    pf, vf = F[ex]
    r2 = lambda x: np.round(x * pf, 2)
    return T, r2(O), r2(H), r2(L), r2(C), np.round(V * vf, 4)


def coinbase(url):
    q = parse_qs(urlparse(url).query)
    g = int(q['granularity'][0]); iv = CB_IV[g]
    s = datetime.datetime.fromisoformat(q['start'][0].replace('Z', '+00:00')).timestamp() * 1000
    e = datetime.datetime.fromisoformat(q['end'][0].replace('Z', '+00:00')).timestamp() * 1000
    T, O, H, L, C, V = bars(iv, 'coinbase')
    idx = np.flatnonzero((T >= s) & (T <= e))[-300:][::-1]
    return [[int(T[i] // 1000), float(L[i]), float(H[i]), float(O[i]), float(C[i]), float(V[i])] for i in idx]


def bybit(url):
    q = parse_qs(urlparse(url).query)
    iv = BY_IV[q['interval'][0]]; limit = int(q.get('limit', ['1000'])[0])
    T, O, H, L, C, V = bars(iv, 'bybit')
    m = np.ones(len(T), bool)
    if 'end' in q: m &= T <= int(q['end'][0])
    if 'start' in q: m &= T >= int(q['start'][0])
    idx = np.flatnonzero(m)[-limit:][::-1]
    return {'retCode': 0, 'result': {'list': [[str(int(T[i])), f'{O[i]:.2f}', f'{H[i]:.2f}', f'{L[i]:.2f}', f'{C[i]:.2f}', f'{V[i]:.4f}', '0'] for i in idx]}}


def other(route):
    url = route.request.url
    hdr = {'Access-Control-Allow-Origin': '*'}
    if 'coinbase' in url and '/candles' in url:
        return route.fulfill(status=200, content_type='application/json', headers=hdr, body=json.dumps(coinbase(url)))
    if 'bybit' in url and '/v5/market/kline' in url:
        return route.fulfill(status=200, content_type='application/json', headers=hdr, body=json.dumps(bybit(url)))
    return route.fulfill(status=404, content_type='application/json', headers=hdr, body='{}')


def expected_now(iv, days, exchanges):
    """Rolling VWAP an der letzten Kerze: alle Kerzen der Börsen mit t > t_letzte − Fenster (wie im Pine-Original), OHLC4."""
    num = den = 0.0
    t_last = max(bars(iv, ex)[0][-1] for ex in exchanges)
    for ex in exchanges:
        T, O, H, L, C, V = bars(iv, ex)
        m = T > t_last - days * DAY
        src = (O + H + L + C) / 4
        num += (src[m] * V[m]).sum(); den += V[m].sum()
    return num / den


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        st = {'template': 'bild', 'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 1, 'favLowCorr': 2,
              'theme': 'light', 'tf': '1h', 'rightOpen': False, 'market': 'binance-perp', 'base': 'BTC',
              'indicators': [{'uid': 'r1', 'type': 'rvwap', 'visible': True, 's': {'feed': 'bitstamp-spot', 'w3': True}}]}
        ctx = ctx_for(browser, st)
        ctx.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), other)
        p = ctx.new_page()
        p.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        p.on('pageerror', lambda e: errors.append(f'[pageerror] {e}'))
        p.goto(URL); p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=20000)
        p.wait_for_function("(() => { const d = tqi.data.get('r1'); return d && d.wins && d.wins.length >= 4 && d.wins.every(w => Number.isFinite(w.now)); })()", timeout=40000)
        # warten, bis alle drei Börsen fertig geladen sind (Coinbase liefert nur 300 Kerzen je Abfrage), dann neu rechnen
        p.wait_for_function("['binance-spot', 'coinbase-spot', 'bybit-spot'].every(m => ['15m', '1h', '1D'].every(t => (tqi.hub.stores.get(m + '|BTC|' + t)?.bars.length || 0) > 400))", timeout=60000)
        p.wait_for_timeout(1500); p.evaluate('tqi.recompute ? tqi.recompute() : tqi._recompute()'); p.wait_for_timeout(1500)
        R['feed_nach_migration'] = p.evaluate("tqi.state.indicators.find(i => i.uid === 'r1').s.feed")
        if R['feed_nach_migration'] != 'agg': bad.append('Migration Bitstamp → Aggregation fehlt: ' + str(R['feed_nach_migration']))
        R['legende'] = p.evaluate("tqi.ui && document.querySelector('#legend') ? [...document.querySelectorAll('#legend *')].map(e => e.textContent).find(t => t && t.startsWith('RVWAP')) : null")
        W = p.evaluate("tqi.data.get('r1').wins.map(w => ({ label: w.label, days: w.days, res: w.res, now: w.now }))")
        R['fenster'] = W
        want = {365: '1D', 90: '1h', 30: '1h', 7: '15m'}
        for w in W:
            if w['days'] in want and w['res'] != want[w['days']]: bad.append(f"{w['days']}D: Auflösung {w['res']} statt {want[w['days']]}")
        stores = p.evaluate("[...tqi.hub.stores.keys()].filter(k => k.includes('|BTC|'))")
        R['stores'] = sorted(stores)
        for m in ('binance-spot|BTC|15m', 'coinbase-spot|BTC|15m', 'bybit-spot|BTC|15m'):
            if m not in stores: bad.append('Daten fehlen: ' + m)
        # Werte gegen eigene Rechnung: alle drei Börsen zusammen (7 Tage aus 15m, 30 Tage aus 1h, 365 Tage aus 1D)
        for w in W:
            iv = {'1D': '1d', '1h': '1h', '15m': '15m'}.get(w['res'])
            if not iv: continue
            exp = expected_now(iv, w['days'], ['binance', 'coinbase', 'bybit'])
            one = expected_now(iv, w['days'], ['binance'])
            rel = abs(w['now'] - exp) / exp
            R[f"{w['days']}D"] = dict(app=round(w['now'], 2), drei_boersen=round(exp, 2), nur_binance=round(one, 2), rel_fehler=rel)
            if rel > 1e-9: bad.append(f"{w['days']}D: {w['now']:.4f} ≠ erwartet {exp:.4f} (nur Binance wäre {one:.4f})")
        # Standardabweichungs-Bänder ±2σ an, nur 30 Tage sichtbar (wie im Video)
        p.evaluate("(() => { const i = tqi.state.indicators.find(x => x.uid === 'r1'); tqi.updateIndicator(i.uid, {...i.s, dev: true, devM: 2, w1: false, w2: false, w4: false}); })()")
        p.wait_for_timeout(2500)
        L = p.evaluate("tqi.overlay.scene.lines.filter(l => l.label).map(l => l.label)")
        R['linien_mit_baendern'] = L
        for t in ('30D', '30D +2σ', '30D −2σ'):
            if t not in L: bad.append('Linie fehlt: ' + t)
        p.screenshot(path=os.path.join(OUT, 'v193b_01_30d_2sigma.png'))
        # Einstellungen
        p.evaluate("tqi.ui.openIndicatorSettings('r1')"); p.wait_for_timeout(700)
        p.screenshot(path=os.path.join(OUT, 'v193b_02_einstellungen.png'))
        p.evaluate("tqi.ui.closeTopModal && tqi.ui.closeTopModal()")
        # anderer Coin (keine Aggregation): XRP rechnet mit den Chart-Daten
        p.evaluate("tqi.setSymbol('XRP')"); p.wait_for_function("tqi.state.base === 'XRP' && tqi.bars.length > 100", timeout=20000); p.wait_for_timeout(3000)
        R['xrp'] = p.evaluate("(() => { const i = tqi.state.indicators.find(x => x.type === 'rvwap'); const d = i && tqi.data.get(i.uid); return d ? d.wins.map(w => [w.label, Number.isFinite(w.now)]) : null; })()")
        R['xrp_stores'] = p.evaluate("[...tqi.hub.stores.keys()].filter(k => k.includes('|XRP|') && !k.startsWith('binance-perp'))")
        if R['xrp_stores']: bad.append('XRP lädt andere Börsen: ' + str(R['xrp_stores']))
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]
    R['probleme'] = bad
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str)[:5000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
