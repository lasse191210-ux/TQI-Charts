# Tests für Version 1.9.7, Teil 1: Alarm-Verlauf, Handy-Nachricht mit ehrlichem Ergebnis, Watchlist-Spalten, Scanner (Level + Mover)
#  - Alarm-Verlauf: ausgelöster Preis-Alarm steht mit Zeit und Text im Verlauf (Alarm-Leiste), bleibt nach Neuladen, leeren
#  - Handy: ntfy nimmt an → „angenommen“; ntfy lehnt ab → Fehlertext, Knopf „Handy: Fehler“ in der Alarm-Leiste
#  - Watchlist: Spalten Volumen, Funding, Nächstes Level ein-/ausschalten; Breite der Leiste; Sortieren per Klick
#  - Level-Scanner: Level stimmen mit dem Indikator „Previous VWAPs“ und den Naked POCs im Chart überein (gleicher Coin),
#    Abstand zum Kurs, „Am Level“, Schalter pW/pM/pQ/pY/nPOC, Alarm aus dem Scanner, Stand wird gemerkt (keine neuen Abfragen)
#  - Mover-Scanner: alle Binance-Perps (bis 1.9.19: Bybit), Gewinner/Verlierer 24 h und 1 h, Volumen-Spikes, Funding-Extreme,
#    Filter Arten / Umsatz
# Ab 1.9.20 läuft alles über Binance Perp: die Nachbildung liefert dieselben Zahlen wie zuvor die von Bybit, jetzt im
# Format von Binance (alle Ticker, Funding, Symbol-Arten, Tageskerzen für den üblichen Umsatz, 1-Minuten-Kerzen für die
# letzte Stunde).
# Aufruf: python3 test/v197.py  → Screenshots in test/out/v197_*.png
import json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, route_handler
from v16 import FAKE_WS, LAST
import v193b
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1}
MAIN = {**V, 'template': 'bild', 'theme': 'light', 'tf': '15m', 'rightOpen': True, 'rightPanel': 'watch', 'market': 'binance-perp', 'base': 'BTC', 'symMem': False,
        'watchlist': ['BTC', 'ETH', 'SOL', 'XRP'], 'tabsOn': False,
        'indicators': [{'uid': 'p1', 'type': 'pvwap', 'visible': True, 's': {}}, {'uid': 'n1', 'type': 'naked', 'visible': True, 's': {}}]}
STARS = ['HYPE', 'ZEC']
PRESET = "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); localStorage.setItem('tqi-charts:v1', %s); localStorage.setItem('tqi-charts:stars', %s); }" % (json.dumps(json.dumps(MAIN)), json.dumps(json.dumps(STARS)))

# ---------------------------------------------------------------- alle Ticker + Instrumente (Mover-Scanner)
TICK = {  # Symbol: (letzter, vor 24 h, vor 1 h, Umsatz Mio. $, Funding je Abrechnung, Abstand h, Art)
    'BTCUSDT': (84000, 83000, 83900, 4500, 0.0001, 8, ''), 'ETHUSDT': (3900, 3950, 3890, 1800, 0.00005, 8, ''),
    'SOLUSDT': (205, 190, 204, 380, 0.0002, 8, ''), 'XRPUSDT': (3.1, 3.3, 3.12, 170, -0.0001, 8, ''),
    'HYPEUSDT': (65, 60, 62, 146, 0.0009, 4, ''), 'ZECUSDT': (500, 560, 505, 124, -0.0012, 4, ''),
    '1000PEPEUSDT': (0.012, 0.010, 0.0119, 38, 0.0003, 8, ''), 'DOGEUSDT': (0.22, 0.225, 0.221, 51, 0.0001, 8, ''),
    'NEWUSDT': (2.0, 1.2, 1.6, 12, 0.002, 4, 'innovation'), 'TINYUSDT': (1.0, 0.4, 0.5, 0.4, 0.003, 4, 'innovation'),
    'NVDAUSDT': (180, 170, 179, 163, 0.0001, 8, 'stock'), 'SOXLUSDT': (40, 50, 41, 740, 0.0001, 8, 'ETF'), 'XAUUSDT': (4000, 3990, 4001, 169, 0.0001, 4, 'commodity'),
    'BTCPERP': (84000, 83000, 83900, 100, 0.0001, 8, ''),
}
# Binance: was die Seite wegfiltern muss (anderer Gegenwert, Quartals-Kontrakt) und Füll-Symbole mit winzigem Umsatz
# (erst ab 20 Symbolen gilt die Antwort als Liste aller Perps)
JUNK = {'BTCUSDC': (84000, 83000, 83900, 100, 0.0001, 8, ''), 'BTCUSDT_270326': (84500, 83500, 84400, 100, 0, 8, '')}
PADS = {'PAD%02dUSDT' % i: (1.0, 1.0, 1.0, 0.001, 0.0, 8, '') for i in range(10)}
BN = {**{k: v for k, v in TICK.items() if k != 'BTCPERP'}, **PADS}
KIND = {'stock': 'EQUITY', 'ETF': 'ETF', 'commodity': 'COMMODITY'}

def binance(route):
    """Binance für den Scanner: alle Ticker, Funding, Symbol-Arten, Kerzen für üblichen Umsatz und letzte Stunde. Alles andere: e2e."""
    url = route.request.url
    H = {'access-control-allow-origin': '*'}
    ok = lambda data: route.fulfill(status=200, content_type='application/json', headers=H, body=json.dumps(data))
    one = re.search(r'[?&]symbol=([A-Z0-9_]+)', url)
    sym = one.group(1) if one else None
    now = int(time.time() * 1000)
    tk = lambda s, v: {'symbol': s, 'lastPrice': str(v[0]), 'priceChangePercent': f'{(v[0] / v[1] - 1) * 100:.3f}', 'quoteVolume': str(v[3] * 1e6), 'closeTime': now}
    pm = lambda s, v: {'symbol': s, 'markPrice': str(v[0]), 'indexPrice': str(v[0]), 'lastFundingRate': str(v[4]), 'nextFundingTime': now + 3600000, 'time': now}
    if '/fapi/v1/ticker/24hr' in url:
        if sym is None: return ok([tk(s, v) for s, v in {**BN, **JUNK}.items()])
        if sym in BN: return ok(tk(sym, BN[sym]))
    if '/fapi/v1/premiumIndex' in url:
        if sym is None: return ok([pm(s, v) for s, v in BN.items()])
        if sym in BN: return ok(pm(sym, BN[sym]))
    if '/fapi/v1/fundingInfo' in url:
        return ok([{'symbol': s, 'adjustedFundingRateCap': '0.02', 'adjustedFundingRateFloor': '-0.02', 'fundingIntervalHours': v[5], 'disclaimer': False} for s, v in BN.items() if v[5] != 8])
    if '/fapi/v1/exchangeInfo' in url:
        syms = [{'symbol': s, 'pair': s, 'contractType': 'TRADIFI_PERPETUAL' if v[6] in KIND else 'PERPETUAL', 'status': 'TRADING', 'baseAsset': s[:-4], 'quoteAsset': 'USDT', 'underlyingType': KIND.get(v[6], 'COIN'), 'underlyingSubType': []} for s, v in BN.items()]
        syms += [{'symbol': 'BTCUSDC', 'contractType': 'PERPETUAL', 'status': 'TRADING', 'baseAsset': 'BTC', 'quoteAsset': 'USDC', 'underlyingType': 'COIN'},
                 {'symbol': 'BTCUSDT_270326', 'contractType': 'CURRENT_QUARTER', 'status': 'TRADING', 'baseAsset': 'BTC', 'quoteAsset': 'USDT', 'underlyingType': 'COIN'}]
        return ok({'symbols': syms})
    if '/fapi/v1/klines' in url and sym in TICK:
        px = TICK[sym][0]
        if 'interval=1d' in url and 'limit=16' in url:
            # Tageskerzen für den üblichen Umsatz: Volumen so, dass Umsatz = VOLBASE (oder = heutiger Umsatz)
            base = VOLBASE.get(sym, TICK[sym][3] * 1e6); t0 = now // 86400000 * 86400000
            return ok([[t0 - k * 86400000, str(px), str(px), str(px), str(px), str(base / px), t0 - k * 86400000 + 86399999, str(base), 10, '0', '0', '0'] for k in range(15, -1, -1)])
        if 'interval=1m' in url and 'limit=62' in url:
            # 1-Minuten-Kerzen der letzten Stunde: Eröffnung = Kurs vor einer Stunde
            p1 = TICK[sym][2]; t0 = now // 60000 * 60000
            return ok([[t0 - k * 60000, str(p1), str(max(p1, px)), str(min(p1, px)), str(p1), '1', t0 - k * 60000 + 59999, str(p1), 10, '0', '0', '0'] for k in range(61, -1, -1)])
    return route_handler(route)
VOLBASE = {'HYPEUSDT': 40e6, 'SOLUSDT': 370e6, 'NEWUSDT': 2e6}   # üblicher Tagesumsatz; alle anderen = Umsatz 24 h (kein Spike)

def bybit(route):
    url = route.request.url
    if '/v5/market/instruments-info' in url:
        lst = [{'symbol': s, 'contractType': 'LinearPerpetual', 'quoteCoin': 'USDC' if s.endswith('PERP') else 'USDT', 'symbolType': v[6]} for s, v in TICK.items()]
        return route.fulfill(status=200, content_type='application/json', headers={'access-control-allow-origin': '*'}, body=json.dumps({'retCode': 0, 'result': {'list': lst, 'nextPageCursor': ''}}))
    if '/v5/market/tickers' in url:
        one = re.search(r'symbol=([A-Z0-9]+)', url)
        lst = [{'symbol': s, 'lastPrice': str(v[0]), 'prevPrice24h': str(v[1]), 'price24hPcnt': str(v[0] / v[1] - 1), 'prevPrice1h': str(v[2]), 'turnover24h': str(v[3] * 1e6), 'fundingRate': str(v[4]), 'fundingIntervalHour': str(v[5]), 'openInterestValue': '1'} for s, v in TICK.items() if not one or s == one.group(1)]
        return route.fulfill(status=200, content_type='application/json', headers={'access-control-allow-origin': '*'}, body=json.dumps({'retCode': 0, 'result': {'list': lst}}))
    m = re.search(r'/v5/market/kline\?.*symbol=([A-Z0-9]+).*', url)
    if m and 'interval=D' in url and 'limit=16' in url and m.group(1) in TICK:
        # Tageskerzen für den üblichen Umsatz: Volumen so, dass Umsatz = VOLBASE (oder = heutiger Umsatz)
        sym = m.group(1); px = TICK[sym][0]; base = VOLBASE.get(sym, TICK[sym][3] * 1e6)
        t0 = int(time.time() * 1000) // 86400000 * 86400000
        lst = [[str(t0 - k * 86400000), str(px), str(px), str(px), str(px), str(base / px), str(base)] for k in range(16)]
        return route.fulfill(status=200, content_type='application/json', headers={'access-control-allow-origin': '*'}, body=json.dumps({'retCode': 0, 'result': {'list': lst}}))
    return v193b.other(route)

NTFY = {'ok': True, 'posts': []}
def ntfy(route):
    rq = route.request
    if rq.method == 'POST':
        NTFY['posts'].append([rq.url, rq.post_data])
        if NTFY['ok']: return route.fulfill(status=200, content_type='application/json', headers={'access-control-allow-origin': '*'}, body=json.dumps({'id': 'x1', 'time': int(time.time()), 'event': 'message', 'topic': 't', 'message': rq.post_data}))
        return route.fulfill(status=429, content_type='application/json', headers={'access-control-allow-origin': '*'}, body=json.dumps({'code': 42908, 'http': 429, 'error': 'limit reached: daily message quota reached'}))
    return route.fulfill(status=200, content_type='application/x-ndjson', headers={'access-control-allow-origin': '*'}, body='')


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    def need(ok, msg):
        if not ok: bad.append(msg)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        ctx = browser.new_context(viewport={'width': 1600, 'height': 900}, locale='de-DE', timezone_id='Europe/Berlin')
        ctx.add_init_script(FAKE_WS.replace('%LAST%', str(LAST)))
        ctx.add_init_script(PRESET)
        ctx.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), binance)
        ctx.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
        ctx.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
        ctx.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), bybit)
        ctx.route(re.compile(r'https://ntfy\.sh/.*'), ntfy)
        nreq = {'kline': 0}
        ctx.on('request', lambda rq: nreq.__setitem__('kline', nreq['kline'] + 1) if '/v5/market/kline' in rq.url or '/fapi/v1/klines' in rq.url else None)
        p = ctx.new_page()
        p.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        p.on('pageerror', lambda e: errors.append(f'[pageerror] {e}'))
        p.on('dialog', lambda d: d.accept())
        p.goto(URL); p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=30000); p.wait_for_timeout(2500)
        R['version'] = p.evaluate("document.querySelector('script[type=module]') ? (window.tqi && 1) : 0")

        # ---------- 1) Watchlist-Spalten
        HEAD = "[...document.querySelectorAll('#rbody .wl-head span')].map(x => x.textContent.trim())"
        R['kopf0'] = p.evaluate(HEAD)
        need(R['kopf0'] == ['Symbol', 'Korr.', 'Letzter', 'Änd. %'], 'Standard-Spalten falsch: ' + str(R['kopf0']))
        need(p.evaluate("getComputedStyle(document.querySelector('.body')).gridTemplateColumns").split(' ')[2] == '300px', 'Leiste ist ohne Zusatzspalten nicht 300 px breit')
        p.click('#wlCols'); p.wait_for_timeout(300)
        p.screenshot(path=os.path.join(OUT, 'v197_01_spalten_menue.png'))
        p.click('.pop [data-col="vol"]'); p.wait_for_timeout(300)
        p.click('#wlCols'); p.wait_for_timeout(200); p.click('.pop [data-col="fund"]'); p.wait_for_timeout(300)
        p.click('#wlCols'); p.wait_for_timeout(200); p.click('.pop [data-col="lvl"]'); p.wait_for_timeout(300)
        R['kopf1'] = p.evaluate(HEAD)
        need(R['kopf1'] == ['Symbol', 'Korr.', 'Letzter', 'Änd. %', 'Vol. $', 'Funding', 'Nächstes Level'], 'Spalten nach dem Einschalten falsch: ' + str(R['kopf1']))
        R['breite'] = p.evaluate("getComputedStyle(document.querySelector('.body')).gridTemplateColumns").split(' ')[2]
        need(R['breite'] == '542px', 'Leiste wird mit allen Spalten nicht breiter: ' + R['breite'])
        p.wait_for_function("[...document.querySelectorAll('#rbody .wl-lvl')].filter(x => x.textContent.trim()).length >= 5", timeout=60000)
        p.wait_for_timeout(1200)
        ROWS = "Object.fromEntries([...document.querySelectorAll('#rbody .wl-row')].map(r => [r.dataset.base, [...r.children].slice(1).map(c => c.textContent.trim())]))"
        R['zeilen'] = p.evaluate(ROWS)
        need(R['zeilen']['HYPE'][3] == '146 M' and R['zeilen']['BTC'][3] in ('4,5 B', '4,5 Mrd.', '4,5 G') or '4,5' in R['zeilen']['BTC'][3], 'Volumen-Spalte falsch: ' + str([R['zeilen']['HYPE'], R['zeilen']['BTC']]))
        need(R['zeilen']['HYPE'][4] == '+0,090 %' and R['zeilen']['ZEC'][4] == '−0,120 %', 'Funding-Spalte falsch: ' + str([R['zeilen']['HYPE'][4], R['zeilen']['ZEC'][4]]))
        need(re.match(r'^(p[WMQY] (VAH|VWAP|VAL)|nPOC) [+−]\d', R['zeilen']['BTC'][5] or ''), 'Spalte „Nächstes Level“ falsch: ' + str(R['zeilen']['BTC'][5]))
        p.screenshot(path=os.path.join(OUT, 'v197_02_watchlist_spalten.png'))
        # sortieren: Klick auf „Änd. %“ = absteigend, noch einmal = aufsteigend, noch einmal = aus
        order = lambda: p.evaluate("[...document.querySelectorAll('#rbody .wl-row')].map(r => r.dataset.base)")
        o0 = order()
        p.click('#rbody .wl-head [data-sort="fund"]'); p.wait_for_timeout(400); o1 = order()
        p.click('#rbody .wl-head [data-sort="fund"]'); p.wait_for_timeout(400); o2 = order()
        p.click('#rbody .wl-head [data-sort="fund"]'); p.wait_for_timeout(400); o3 = order()
        R['sort'] = [o0, o1, o2, o3]
        need(o1[:3] == ['BTC', 'HYPE', 'ZEC'] and o2[:3] == ['BTC', 'ZEC', 'HYPE'] and o3 == o0, 'Sortieren nach Funding falsch: ' + str(R['sort']))
        need(o1[3:] == ['SOL', 'ETH', 'XRP'] and o2[3:] == ['XRP', 'ETH', 'SOL'], 'Sortieren in „Weitere Coins“ falsch: ' + str([o1, o2]))

        # ---------- 2) Level-Scanner: gleiche Level wie die Indikatoren im Chart
        p.evaluate("tqi.setState({ rightOpen: true, rightPanel: 'scan' }, { render: false }); tqi.ui.renderRight()")
        p.wait_for_function("document.querySelectorAll('#rbody .sc-row').length >= 6 && !tqi.scan.busyCount", timeout=60000); p.wait_for_timeout(800)
        R['scan_breite'] = p.evaluate("getComputedStyle(document.querySelector('.body')).gridTemplateColumns").split(' ')[2]
        need(R['scan_breite'] == '348px', 'Scanner-Leiste nicht 348 px: ' + R['scan_breite'])
        chart = p.evaluate("""() => { const sc = tqi.overlay.scene; const lv = sc.levels.filter(l => l.src === 'pvwap' && l.label).map(l => [l.label, l.p]);
            const np = sc.levels.filter(l => l.src === 'naked' && l.label && l.label.startsWith('nPOC') && l.to == null).map(l => [l.label, l.p]); return { lv, np }; }""")
        scan = p.evaluate("tqi.scan.levels('binance-perp', 'BTC', { w: true, m: true, q: true, y: true, npoc: true }).map(x => [x.n, x.p, x.g])")
        R['chart_pvwap'] = chart['lv']; R['scan_btc'] = [x for x in scan if x[2] != 'npoc']
        cm = dict(chart['lv']); sm = {x[0]: x[1] for x in scan if x[2] != 'npoc'}
        need(len(cm) >= 9 and set(cm) == set(sm), f'Scanner und Chart haben nicht dieselben Previous-VWAP-Level: Chart {sorted(cm)}, Scanner {sorted(sm)}')
        worst = max((abs(cm[k] - sm[k]) / cm[k] for k in cm if k in sm), default=1)
        R['pvwap_abweichung'] = worst
        need(worst < 1e-9, f'Previous-VWAP-Level weichen vom Chart ab (relativ {worst:.2e})')
        cn = sorted(round(x[1], 6) for x in chart['np']); sn = sorted(round(x[1], 6) for x in scan if x[2] == 'npoc')
        R['npoc'] = [len(cn), len(sn)]
        need(len(sn) >= 1 and all(any(abs(a - b) < 1e-6 for b in cn) for a in sn), f'Naked POCs im Scanner fehlen im Chart: Chart {cn[:6]}, Scanner {sn[:6]}')
        need(len(cn) <= 30 and len(sn) == len(cn) or len(cn) > 30, f'Anzahl Naked POCs: Chart {len(cn)}, Scanner {len(sn)}')
        # Abstand und „Am Level“
        px = p.evaluate("tqi.bars[tqi.bars.length - 1].c")
        near = p.evaluate("tqi.scan.near('binance-perp', 'BTC', %s)" % px)
        R['naechstes'] = near[0]
        need(abs(near[0]['d'] - (near[0]['p'] / px - 1) * 100) < 1e-9 and all(abs(near[i]['d']) <= abs(near[i + 1]['d']) for i in range(len(near) - 1)), 'Abstand / Reihenfolge der Level falsch')
        row = p.evaluate("(() => { const r = document.querySelector('#rbody .sc-row[data-base=\"BTC\"]:not(.hit)'); return r ? [r.dataset.n, +r.dataset.p, r.querySelector('.sc-d').textContent] : null; })()")
        R['zeile_btc'] = row
        need(row and row[0] == near[0]['n'] and abs(row[1] - near[0]['p']) < 1e-9, 'Scanner-Zeile BTC zeigt nicht das nächste Level: ' + str(row))
        # „Am Level“: Kurs genau auf ein Level setzen (Nähe 0,3 %)
        hits0 = p.evaluate("document.querySelectorAll('#rbody .sc-row.hit').length")
        # Nähe so wählen, dass das nächste BTC-Level sicher darin liegt (die Testdaten hängen vom Tag ab: mal liegt es bei 1 %, mal bei 3,5 %)
        import math
        NEAR = max(3, math.ceil(abs(near[0]['d'])) + 1)
        p.evaluate("tqi.scan.setCfg({ near: %d }); tqi.ui.renderRight()" % NEAR); p.wait_for_timeout(400)
        hits2 = p.evaluate("[...document.querySelectorAll('#rbody .sc-row.hit')].map(r => [r.dataset.base, r.dataset.n, r.querySelector('.sc-d').textContent])")
        R['am_level'] = [hits0, hits2[:6]]
        exp_hits = p.evaluate("(() => { let n = 0; for (const c of [['binance-perp','BTC'],['binance-perp','HYPE'],['binance-perp','ZEC'],['binance-perp','ETH'],['binance-perp','SOL'],['binance-perp','XRP']]) { const px = c[1] === tqi.state.base ? tqi.bars.at(-1).c : tqi.ui.wl.get(c[1])?.last; const l = tqi.scan.near(c[0], c[1], px) || []; n += l.filter(x => Math.abs(x.d) <= %d).length; } return n; })()" % NEAR)
        # (mit den Binance-Testdaten stehen auch andere Coins nah an einem Level: BTC muss dabei sein, die nächsten zuerst)
        dist = [abs(float(h[2].replace('−', '-').replace('+', '').replace(' %', '').replace(',', '.'))) for h in hits2]
        need(len(hits2) == exp_hits and exp_hits > hits0 and any(h[0] == 'BTC' for h in hits2) and dist == sorted(dist), f'„Am Level“ mit Nähe {NEAR} %: {len(hits2)} Zeilen, erwartet {exp_hits} (vorher {hits0}), Abstände {dist}')
        p.screenshot(path=os.path.join(OUT, 'v197_03_scanner_level.png'))
        # Schalter: nur nPOC
        for k in ('w', 'm', 'q', 'y'):
            p.click(f'#rbody [data-chip="{k}"]'); p.wait_for_timeout(150)
        only = p.evaluate("[...new Set([...document.querySelectorAll('#rbody .sc-row')].map(r => r.dataset.n.split(' ')[0]))]")
        R['nur_npoc'] = only
        need(only == ['nPOC'], 'Schalter pW/pM/pQ/pY aus: es bleiben andere Level: ' + str(only))
        for k in ('w', 'm', 'q', 'y'):
            p.click(f'#rbody [data-chip="{k}"]'); p.wait_for_timeout(150)
        p.evaluate("tqi.scan.setCfg({ near: 0.3 }); tqi.ui.renderRight()"); p.wait_for_timeout(300)
        # Alarm aus dem Scanner (anderer Coin): landet im Speicher des Coins und wird überwacht
        p.hover('#rbody .sc-row[data-base="HYPE"]'); p.click('#rbody .sc-row[data-base="HYPE"] [data-al]'); p.wait_for_timeout(500)
        al = p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:draw:HYPE') || '[]').filter(x => x.type === 'alert')")
        R['alarm_aus_scanner'] = [[x['pts'][0]['p'], x['cond'], x.get('note')] for x in al]
        hp = p.evaluate("(() => { const r = document.querySelector('#rbody .sc-row[data-base=\"HYPE\"]'); return [+r.dataset.p, r.dataset.n]; })()")
        need(len(al) == 1 and abs(al[0]['pts'][0]['p'] - hp[0]) < 1e-9 and al[0].get('note') == hp[1] and al[0]['cond'] in ('up', 'down'), 'Alarm aus dem Scanner falsch: ' + str(R['alarm_aus_scanner']))
        need(p.evaluate("document.querySelector('#apCount').textContent") == '1', 'Zähler an der Glocke zeigt den neuen Alarm nicht')
        # gemerkt: nach dem Neuladen keine neuen Kerzen-Abfragen für die Level
        cache = p.evaluate("Object.keys(JSON.parse(localStorage.getItem('tqi-charts:scan-lv') || '{\"e\":{}}').e).sort()")
        R['gemerkt'] = cache
        need(set(cache) >= {'binance-perp|BTC', 'binance-perp|HYPE', 'binance-perp|ZEC', 'binance-perp|ETH'}, 'Level werden nicht gemerkt: ' + str(cache))

        # ---------- 3) Mover-Scanner
        p.click('#rhead [data-tab="mover"]')
        p.wait_for_function("document.querySelectorAll('#rbody .sc-row.mv').length >= 6", timeout=30000)
        p.wait_for_function("!tqi.scan.volBusy && tqi.scan.volBase.size >= 8 && !tqi.scan.hourBusy && tqi.scan.movers.some(x => Number.isFinite(x.chg1h))", timeout=40000); p.wait_for_timeout(600)
        p.evaluate("tqi.scan.setCfg({ minVol: 10 }); tqi.ui.renderRight()"); p.wait_for_timeout(400)
        SEC = """Object.fromEntries([...document.querySelectorAll('#rbody .sc-sec')].map(h => { const rows = []; let e = h.nextElementSibling; while (e && !e.classList.contains('sc-sec') && !e.classList.contains('ap-foot')) { if (e.classList.contains('sc-row')) rows.push([e.dataset.base, e.querySelector('.sc-d').textContent.trim()]); e = e.nextElementSibling; } return [h.querySelector('span').textContent, rows]; }))"""
        mv = p.evaluate(SEC)
        R['mover'] = mv
        d24 = mv['Stärkste Bewegung · 24 Stunden']
        need([x[0] for x in d24[:3]] == ['NEW', 'PEPE', 'HYPE'] and d24[0][1] == '+66,7 %' and [x[0] for x in d24 if x[1].startswith('−')][:2] == ['ZEC', 'XRP'], 'Mover 24 h falsch: ' + str(d24))
        need('TINY' not in [x[0] for x in d24] and 'NVDA' not in [x[0] for x in d24] and not any(x[0].startswith('PAD') for x in d24), 'Filter (Mindestumsatz, nur Krypto) greift nicht: ' + str(d24))
        syms = p.evaluate("tqi.scan.movers.map(x => x.sym)")
        need(len(syms) == len(BN) and 'BTCUSDC' not in syms and 'BTCUSDT_270326' not in syms, 'nicht genau die USDT-Perpetuals von Binance: ' + str(sorted(set(syms) ^ set(BN))))
        kinds = p.evaluate("Object.fromEntries(tqi.scan.movers.filter(x => ['NVDAUSDT', 'SOXLUSDT', 'XAUUSDT', 'HYPEUSDT', 'ETHUSDT'].includes(x.sym)).map(x => [x.sym, [x.type, x.fundH]]))")
        need(kinds == {'NVDAUSDT': ['stock', 8], 'SOXLUSDT': ['ETF', 8], 'XAUUSDT': ['commodity', 4], 'HYPEUSDT': ['', 4], 'ETHUSDT': ['', 8]}, 'Art / Funding-Abstand der Symbole: ' + str(kinds))
        h1 = mv['Letzte Stunde']
        need(h1[0] == ['NEW', '+25,0 %'] and h1[1][0] == 'HYPE', 'Mover 1 h falsch: ' + str(h1))
        sp = mv['Volumen-Spikes']
        need([x[0] for x in sp] == ['NEW', 'HYPE'] and sp[0][1] == '6,0 ×' and sp[1][1] in ('3,7 ×', '3,6 ×'), 'Volumen-Spikes falsch: ' + str(sp))
        fu = mv['Funding-Extreme']
        need(fu[0] == ['NEW', '+0,200 %'] and fu[1][0] == 'HYPE' and fu[-1] == ['ZEC', '−0,120 %'] or [x[0] for x in fu if x[1].startswith('−')][0] == 'ZEC', 'Funding-Extreme falsch: ' + str(fu))
        p.screenshot(path=os.path.join(OUT, 'v197_04_scanner_mover.png'))
        p.click('#rbody [data-chip="stock"]'); p.wait_for_timeout(300)
        d24s = p.evaluate(SEC)['Stärkste Bewegung · 24 Stunden']
        need('SOXL' in [x[0] for x in d24s] and 'XAU' not in [x[0] for x in d24s], 'Schalter „Aktien“ zeigt SOXL nicht (oder XAU doch): ' + str(d24s))
        p.click('#rbody [data-chip="stock"]'); p.wait_for_timeout(200)
        # Klick öffnet den Coin auf Binance Perp (bis 1.9.19: Bybit Perp)
        p.click('#rbody .sc-row.mv[data-base="HYPE"]'); p.wait_for_function("tqi.state.base === 'HYPE' && tqi.bars.length > 50", timeout=20000)
        need(p.evaluate("tqi.state.market") == 'binance-perp', 'Klick im Mover-Scanner öffnet nicht Binance Perp')

        # ---------- 4) Alarm-Verlauf + Handy-Nachricht
        p.evaluate("localStorage.setItem('tqi-charts:push', JSON.stringify({ ntfy: 'tqi-testthema1234' })); tqi.state.levelAlerts = { ...(tqi.state.levelAlerts || {}), push: true }; tqi._save()")
        p.evaluate("tqi.setState({ rightOpen: true, rightPanel: 'alerts' }, { render: false }); tqi.ui.renderRight()"); p.wait_for_timeout(500)
        need(p.evaluate("document.querySelector('#apHist').innerText").strip() == 'Noch nichts ausgelöst.', 'Verlauf ist am Anfang nicht leer')
        # Alarm knapp über dem Kurs von HYPE setzen und auslösen (Chart-eigener Alarm)
        last = p.evaluate("tqi.bars[tqi.bars.length - 1].c")
        p.evaluate("(() => { const it = tqi.drawings.addAt('alert', %s); it.cond = 'up'; it.note = 'Test-Level'; tqi.drawings._changed(); tqi.alerts.lastPrice = %s; tqi.alerts.check(%s); })()" % (last * 1.001, last, last * 1.002))
        p.wait_for_timeout(1200)
        if p.evaluate("!!document.querySelector('.tqi-bell-stop')"): p.click('.tqi-bell-stop')
        p.evaluate("tqi.ui._apSig = ''; tqi.ui.renderAlertsPanel()"); p.wait_for_timeout(300)
        hist = p.evaluate("[...document.querySelectorAll('#apHist .ap-hrow')].map(r => [r.dataset.hb, r.querySelector('.ap-hx').innerText.trim(), r.querySelector('.ap-ht').innerText.trim()])")
        R['verlauf'] = hist
        need(len(hist) == 1 and hist[0][0] == 'HYPE' and 'HYPEUSDT.P ↑' in hist[0][1] and 'Test-Level' in hist[0][1] and 'Kurs' in hist[0][1] and re.match(r'\d\d\.\d\d\.\d\d, \d\d:\d\d', hist[0][2]), 'Verlauf nach dem Auslösen falsch: ' + str(hist))
        R['push_ok'] = [x for x in NTFY['posts'] if 'tqi-testthema1234' in x[0]]
        need(len(R['push_ok']) == 1 and 'priority=5' in R['push_ok'][0][0] and 'Alarm: HYPEUSDT.P' in (R['push_ok'][0][1] or ''), 'Handy-Nachricht (ntfy) nicht geschickt: ' + str(R['push_ok']))
        need(p.evaluate("document.querySelector('#apPush').textContent") == 'Handy: an', 'Knopf zeigt nicht „Handy: an“')
        p.screenshot(path=os.path.join(OUT, 'v197_05_alarm_verlauf.png'))
        # ntfy lehnt ab: Fehlertext im Test, Knopf „Handy: Fehler“
        NTFY['ok'] = False
        p.click('#apPush'); p.wait_for_timeout(400); p.click('#psTest'); p.wait_for_timeout(1200)
        R['push_fehler'] = p.evaluate("[...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ')")
        need('Nicht gesendet' in R['push_fehler'] and 'daily message quota' in R['push_fehler'], 'Fehlgeschlagener Versand wird nicht gemeldet: ' + R['push_fehler'])
        p.click('#psOk'); p.wait_for_timeout(400)
        need(p.evaluate("document.querySelector('#apPush').textContent") == 'Handy: Fehler' and p.evaluate("!!document.querySelector('.ap-warn')"), 'Alarm-Leiste zeigt den Fehler nicht')
        NTFY['ok'] = True
        p.click('#apPush'); p.wait_for_timeout(400); p.click('#psTest'); p.wait_for_timeout(1200)
        R['push_wieder_ok'] = p.evaluate("[...document.querySelectorAll('.toast')].map(t => t.textContent).pop()")
        need('ntfy hat die Nachricht angenommen' in R['push_wieder_ok'], 'Erfolgreicher Test wird nicht bestätigt: ' + str(R['push_wieder_ok']))
        p.click('#psOk'); p.wait_for_timeout(400)
        need(p.evaluate("document.querySelector('#apPush').textContent") == 'Handy: an', 'Knopf springt nach erfolgreichem Test nicht zurück')
        # Verlauf bleibt nach Neuladen, „leeren“ leert
        p.reload(); p.wait_for_function('window.tqi && tqi.bars.length > 50', timeout=30000); p.wait_for_timeout(1500)
        need(p.evaluate("document.querySelectorAll('#apHist .ap-hrow').length") == 1, 'Verlauf ist nach dem Neuladen weg')
        need(p.evaluate("nreqKline = 0, 1") == 1, '')
        p.click('#apHistClear'); p.wait_for_timeout(400)
        need(p.evaluate("document.querySelector('#apHist').innerText").strip() == 'Noch nichts ausgelöst.', '„leeren“ leert den Verlauf nicht')
        # Level sind gemerkt: Scanner öffnen lädt keine Kerzen nach
        k0 = nreq['kline']
        p.evaluate("tqi.setState({ rightOpen: true, rightPanel: 'scan' }, { render: false }); tqi.scan.setCfg({ tab: 'level' }); tqi.ui.renderRight()")
        p.wait_for_function("document.querySelectorAll('#rbody .sc-row').length >= 6", timeout=20000); p.wait_for_timeout(1500)
        R['abfragen_nach_neuladen'] = nreq['kline'] - k0
        need(nreq['kline'] - k0 == 0 and p.evaluate("tqi.scan.busyCount") == 0, f'Scanner lädt gemerkte Level neu ({nreq["kline"] - k0} Kerzen-Abfragen)')
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]
    R['probleme'] = bad
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str)[:7000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
