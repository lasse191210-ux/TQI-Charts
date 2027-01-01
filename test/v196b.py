# Tests für Version 1.9.6, Teil 2: Watchlist-Abteilungen mit Korrelation, Alarm-Leiste, Handy einrichten (QR-Code), Coin-Tabs
#  - Watchlist: Bitcoin (Main) · Korrelation (Altcoins) = Sterne · Weitere Coins; zuklappen; Pfeiltasten wechseln den Coin
#  - Spalte „Korr.“: Korrelation der Tagesrenditen mit BTC über 90 abgeschlossene Tage, gegen numpy geprüft
#    (ab 1.9.20 mit den Tageskerzen von Binance Perp, davor Bybit Perp – die Nachbildung liefert dieselben Kerzen im Binance-Format)
#  - Alarm-Leiste rechts: Alarme aller Coins je Coin, Zahl am Glocken-Knopf, löschen, wieder aktivieren, neuer Alarm, Coin öffnen
#  - Handy einrichten: QR-Code enthält das ntfy-Thema (mit OpenCV gelesen), „Test senden“ schickt an ntfy, Discord-Prüfung
#  - Coin-Tabs: neuer Coin = neuer Tab, anklicken wechselt, × und Mittelklick schließen, abschaltbar
# Aufruf: python3 test/v196b.py  → Screenshots in test/out/v196b_*.png
import json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from urllib.parse import urlparse, parse_qs
from e2e import serve, OUT, route_handler
from v16 import FAKE_WS, LAST
import v193b
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1}
MAIN = {**V, 'template': 'bild', 'theme': 'light', 'tf': '1h', 'rightOpen': True, 'rightPanel': 'watch', 'market': 'binance-perp', 'base': 'BTC', 'symMem': False,
        'watchlist': ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'ADA'], 'indicators': [{'uid': 'v1', 'type': 'vwap', 'visible': True, 's': {}}]}
STARS = ['ZEC', 'HYPE', 'TRX', 'ENA']
PRESET = """
if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1');
  const al = (id, p, cond, note, fired) => ({ id, type: 'alert', pts: [{ t: Date.now() - 3600e3, p }, { t: Date.now() - 3600e3, p }], color: '#131722', width: 1, cond, note, ...(fired ? { fired } : {}) });
  localStorage.setItem('tqi-charts:v1', %s);
  localStorage.setItem('tqi-charts:stars', %s);
  localStorage.setItem('tqi-charts:draw:HYPE', JSON.stringify([al('h1', 41.5, 'up', 'pW VAH'), al('h2', 36.2, 'down', '')]));
  localStorage.setItem('tqi-charts:draw:ENA', JSON.stringify([al('e1', 0.62, 'cross', 'nPOC', Date.now() - 7200e3)]));
}""" % (json.dumps(json.dumps(MAIN)), json.dumps(json.dumps(STARS)))

# ---- Tageskerzen für die Korrelation: 102 Tage bis heute (letzte = laufender Tag), Renditen je Coin festgelegt
DAY = 86400000
N = 102
rng = np.random.default_rng(42)
R_BTC = rng.normal(0, 0.02, N)
NOISE = {s: np.random.default_rng(i + 7).normal(0, 0.02, N) for i, s in enumerate(['ZEC', 'HYPE', 'ENA', 'ETH', 'SOL', 'XRP', 'DOGE', 'ADA'])}
RET = {'BTC': R_BTC, 'TRX': -R_BTC, 'ZEC': NOISE['ZEC'], 'HYPE': 0.5 * R_BTC + 0.9 * NOISE['HYPE'], 'ENA': 0.6 * R_BTC + 0.8 * NOISE['ENA'],
       'ETH': R_BTC + 0.3 * NOISE['ETH'], 'SOL': R_BTC + 0.5 * NOISE['SOL'], 'XRP': 0.8 * R_BTC + 0.6 * NOISE['XRP'], 'DOGE': R_BTC + 0.7 * NOISE['DOGE'], 'ADA': R_BTC + 0.6 * NOISE['ADA']}


def daily(base):
    t0 = int(time.time() * 1000) // DAY * DAY
    T = [t0 - (N - 1 - i) * DAY for i in range(N)]
    C = 100 * np.exp(np.cumsum(RET[base]))
    return T, C


def expected(base):
    """Wie in der Seite: laufende Tageskerze weg, Renditen der abgeschlossenen Tage, die letzten 90 gemeinsamen."""
    _, cb = daily('BTC'); _, cx = daily(base)
    rb = np.diff(np.log(cb[:-1]))[-90:]; rx = np.diff(np.log(cx[:-1]))[-90:]
    return float(np.corrcoef(rb, rx)[0, 1])


def expected_more(base):
    """Rang-Korrelation (Spearman) und Anteil gleicher Richtung an Tagen, an denen BTC sich mehr als 1 % bewegt."""
    _, cb = daily('BTC'); _, cx = daily(base)
    rb = np.diff(np.log(cb[:-1]))[-90:]; rx = np.diff(np.log(cx[:-1]))[-90:]
    rank = lambda v: np.argsort(np.argsort(v)).astype(float)   # ohne Bindungen (zufällige Kommazahlen)
    rs = float(np.corrcoef(rank(rb), rank(rx))[0, 1])
    mv = np.abs(rb) > 0.01
    return rs, int(np.floor(np.mean(np.sign(rb[mv]) == np.sign(rx[mv])) * 100 + 0.5))


def binance_route(route):
    """Binance Perp (ab 1.9.20 die Quelle für Watchlist, Sternliste und Korrelation): Tageskerzen mit festgelegten Renditen, Kurse je Coin."""
    url = route.request.url
    q = parse_qs(urlparse(url).query)
    hdr = {'Access-Control-Allow-Origin': '*'}
    sym = q.get('symbol', [''])[0]; base = sym.replace('USDT', '')
    if '/fapi/v1/klines' in url and q.get('interval', [''])[0] == '1d' and q.get('limit', [''])[0] == '102' and base in RET:
        T, C = daily(base)
        rows = [[T[i], f'{C[i-1] if i else C[i]:.6f}', f'{max(C[i], C[i-1] if i else C[i]) * 1.01:.6f}', f'{min(C[i], C[i-1] if i else C[i]) * 0.99:.6f}', f'{C[i]:.6f}', '1000', T[i] + DAY - 1, '100000', 10, '500', '50000', '0'] for i in range(N)]
        return route.fulfill(status=200, content_type='application/json', headers=hdr, body=json.dumps(rows))
    if '/fapi/v1/ticker/24hr' in url and sym and base != 'BTC':
        px = {'HYPE': 40.0, 'ENA': 0.6, 'ZEC': 500.0, 'TRX': 0.28}.get(base, 10.0)
        return route.fulfill(status=200, content_type='application/json', headers=hdr, body=json.dumps({'symbol': sym, 'lastPrice': str(px), 'priceChangePercent': '1.23', 'quoteVolume': '1000000'}))
    return route_handler(route)


def bybit_route(route):
    url = route.request.url
    q = parse_qs(urlparse(url).query)
    hdr = {'Access-Control-Allow-Origin': '*'}
    sym = q.get('symbol', [''])[0]; base = sym.replace('USDT', '')
    if '/v5/market/kline' in url and q.get('interval', [''])[0] == 'D' and q.get('limit', [''])[0] == '102' and base in RET:
        T, C = daily(base)
        rows = [[str(T[i]), f'{C[i-1] if i else C[i]:.6f}', f'{max(C[i], C[i-1] if i else C[i]) * 1.01:.6f}', f'{min(C[i], C[i-1] if i else C[i]) * 0.99:.6f}', f'{C[i]:.6f}', '1000', '100000'] for i in range(N)]
        return route.fulfill(status=200, content_type='application/json', headers=hdr, body=json.dumps({'retCode': 0, 'result': {'list': rows[::-1]}}))
    if '/v5/market/tickers' in url:
        px = {'BTC': LAST, 'HYPE': 40.0, 'ENA': 0.6, 'ZEC': 500.0, 'TRX': 0.28}.get(base, 10.0)
        return route.fulfill(status=200, content_type='application/json', headers=hdr, body=json.dumps({'retCode': 0, 'result': {'list': [{'symbol': sym, 'lastPrice': str(px), 'price24hPcnt': '0.0123', 'turnover24h': '1000000'}]}}))
    return v193b.other(route)


def main():
    srv = serve()
    errors, R, bad, ntfy, dialogs = [], {}, [], [], []
    def need(ok, msg):
        if not ok: bad.append(msg)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        ctx = browser.new_context(viewport={'width': 1500, 'height': 900}, locale='de-DE', timezone_id='Europe/Berlin')
        ctx.add_init_script(FAKE_WS.replace('%LAST%', str(LAST)))
        ctx.add_init_script(PRESET)
        ctx.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), binance_route)
        ctx.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
        ctx.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
        ctx.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), bybit_route)
        ctx.route(re.compile(r'https://ntfy\.sh/.*'), lambda r: (ntfy.append({'url': r.request.url, 'body': r.request.post_data}), r.fulfill(status=200, body='{}'))[-1])
        p = ctx.new_page()
        p.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        p.on('pageerror', lambda e: errors.append(f'[pageerror] {e}'))
        answer = {'v': None}
        p.on('dialog', lambda d: (dialogs.append([d.type, d.message[:80]]), d.accept(answer['v']) if d.type == 'prompt' and answer['v'] is not None else d.accept())[-1])
        ready = lambda b=None: (p.wait_for_function(f"window.tqi && tqi.bars.length > 50{'' if b is None else chr(38) * 2 + ' tqi.state.base === ' + repr(b)}", timeout=30000), p.wait_for_timeout(900))
        p.goto(URL); ready(); p.wait_for_timeout(2500)
        # ---------- 1) Abteilungen und Korrelation
        ROWS = "[...document.querySelectorAll('#rbody .wl-row')].map(r => r.dataset.base)"
        R['abteilungen'] = p.evaluate("[...document.querySelectorAll('#rbody .wl-sec')].map(x => [x.querySelector('span').textContent, +x.querySelector('small').textContent])")
        R['zeilen'] = p.evaluate(ROWS)
        need(R['abteilungen'] == [['Bitcoin · Main', 1], ['Korrelation (Altcoins)', 4], ['Weitere Coins', 5]], 'Abteilungen falsch: ' + str(R['abteilungen']))
        need(R['zeilen'] == ['BTC'] + STARS + ['ETH', 'SOL', 'XRP', 'DOGE', 'ADA'], 'Reihenfolge falsch: ' + str(R['zeilen']))
        p.wait_for_function("document.querySelectorAll('#rbody .wl-rho i').length >= 9", timeout=20000)
        shown = p.evaluate("Object.fromEntries([...document.querySelectorAll('#rbody .wl-row')].map(r => [r.dataset.base, [r.querySelector('.wl-rho').textContent.trim(), r.querySelector('.wl-rho i')?.className || '']]))")
        R['korr'] = {}
        for b in STARS + ['ETH', 'SOL', 'XRP', 'DOGE', 'ADA']:
            e = expected(b); got = shown[b][0].replace('−', '-').replace(',', '.')
            R['korr'][b] = [shown[b][0], round(e, 3), shown[b][1]]
            need(got != '' and abs(float(got) - e) <= 0.0051, f'Korrelation {b}: Seite {shown[b][0]}, erwartet {e:.3f}')
            need(shown[b][1] == ('lo' if e < 0.5 else 'mid' if e < 0.7 else 'hi'), f'Korrelation {b}: Farbe {shown[b][1]} bei {e:.2f}')
        need(shown['BTC'][0] == '', 'BTC zeigt eine Korrelation mit sich selbst')
        # im Hinweis: Rang-Korrelation und „gleiche Richtung“ (gegen einzelne Ausreißer-Tage)
        cache = p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:corr')).v")
        R['korr_rang'] = {}
        for b in STARS + ['ETH', 'SOL', 'XRP', 'DOGE', 'ADA']:
            rs, same = expected_more(b)
            R['korr_rang'][b] = [cache[b][2], round(rs, 3), cache[b][3], same]
            need(cache[b][2] is not None and abs(cache[b][2] - rs) <= 0.0011 and cache[b][3] == same, f'Rang-Korrelation / gleiche Richtung {b}: Seite {cache[b][2:]}, erwartet {rs:.3f} / {same}')
        tip = p.evaluate("document.querySelector('#rbody .wl-row[data-base=\"HYPE\"] .wl-rho i').title")
        R['korr_hinweis'] = tip
        need('Rang-Korrelation' in tip and 'dieselbe Richtung' in tip, 'Hinweis ohne Rang-Korrelation: ' + tip)
        R['korr_cache'] = p.evaluate("Object.keys(JSON.parse(localStorage.getItem('tqi-charts:corr')).v).length")
        p.screenshot(path=os.path.join(OUT, 'v196b_01_watchlist.png'))
        # zuklappen
        p.click('#rbody .wl-sec[data-sec="rest"]'); p.wait_for_timeout(300)
        R['zugeklappt'] = [p.evaluate(ROWS), p.evaluate("tqi.state.wlFold"), p.evaluate("document.querySelector('#rbody .wl-sec[data-sec=\"rest\"]').classList.contains('folded')")]
        need(R['zugeklappt'][0] == ['BTC'] + STARS and R['zugeklappt'][1] == {'rest': True} and R['zugeklappt'][2], 'Zuklappen falsch: ' + str(R['zugeklappt']))
        p.click('#rbody .wl-sec[data-sec="rest"]'); p.wait_for_timeout(300)
        need(len(p.evaluate(ROWS)) == 10, 'Aufklappen zeigt nicht wieder alle Zeilen')
        # Pfeiltasten (Maus über der Watchlist)
        p.hover('#rbody .wl-row[data-base="BTC"]'); p.keyboard.press('ArrowDown'); ready('ZEC')
        R['pfeil_runter'] = p.evaluate("[tqi.state.base, tqi.state.market]")
        p.keyboard.press('ArrowDown'); ready('HYPE'); p.keyboard.press('ArrowUp'); ready('ZEC'); p.keyboard.press('ArrowUp'); ready('BTC')
        need(R['pfeil_runter'] == ['ZEC', 'binance-perp'], 'Pfeil runter öffnet nicht ZEC auf Binance Perp: ' + str(R['pfeil_runter']))
        p.mouse.move(600, 400); p.keyboard.press('ArrowDown'); p.wait_for_timeout(500)
        need(p.evaluate('tqi.state.base') == 'BTC', 'Pfeiltaste wechselt den Coin, obwohl die Maus über dem Chart steht')
        # ---------- 2) Coin-Tabs
        TABS = "[...document.querySelectorAll('#symtabs .stab[data-b]')].map(t => t.dataset.b + (t.classList.contains('on') ? '*' : ''))"
        R['tabs'] = p.evaluate(TABS)
        need(R['tabs'] == ['BTC*', 'ZEC', 'HYPE'] and p.evaluate("document.body.classList.contains('has-tabs')"), 'Tabs falsch: ' + str(R['tabs']))
        p.click('#symtabs .stab[data-b="HYPE"]'); ready('HYPE')
        need(p.evaluate(TABS) == ['BTC', 'ZEC', 'HYPE*'], 'Tab-Klick wechselt nicht: ' + str(p.evaluate(TABS)))
        p.hover('#symtabs .stab[data-b="HYPE"]'); p.click('#symtabs .stab[data-b="HYPE"] .stab-x'); ready('ZEC')
        R['tab_zu'] = p.evaluate(TABS)
        need(R['tab_zu'] == ['BTC', 'ZEC*'], 'Aktiven Tab schließen: ' + str(R['tab_zu']))
        p.click('#symtabs .stab[data-b="BTC"]', button='middle'); p.wait_for_timeout(500)
        need(p.evaluate(TABS) == ['ZEC*'] and p.evaluate("document.querySelectorAll('#symtabs .stab-x').length") == 0, 'Mittelklick schließt nicht / letzter Tab hat ein ×: ' + str(p.evaluate(TABS)))
        p.click('#stabAdd'); p.wait_for_timeout(400)
        need(p.evaluate("!!document.querySelector('#symList')"), '„+“ öffnet die Symbolsuche nicht')
        p.keyboard.press('Escape'); p.wait_for_timeout(200)
        p.evaluate("tqi.setSymbol('BTC', 'binance-perp')"); ready('BTC')
        h0 = p.evaluate("document.getElementById('chartwrap').getBoundingClientRect().top")
        p.evaluate("tqi.state.tabsOn = false; tqi.ui.renderTopbar()"); p.wait_for_timeout(300)
        h1 = p.evaluate("document.getElementById('chartwrap').getBoundingClientRect().top")
        R['tabs_aus'] = [h0, h1, p.evaluate("document.body.classList.contains('has-tabs')")]
        need(h0 - h1 == 30 and not R['tabs_aus'][2], 'Tabs ausschalten: ' + str(R['tabs_aus']))
        p.evaluate("tqi.state.tabsOn = true; tqi.ui.renderTopbar()"); p.wait_for_timeout(300)
        # ---------- 3) Alarm-Leiste
        need(p.evaluate("document.getElementById('apCount').textContent") == '2', 'Zahl am Glocken-Knopf: ' + p.evaluate("document.getElementById('apCount').textContent"))
        p.click('#widgets [data-panel="alerts"]'); p.wait_for_timeout(800)
        GR = "[...document.querySelectorAll('#apList .ap-sec')].map(x => x.dataset.go)"
        AR = "[...document.querySelectorAll('#apList .ap-row')].map(r => r.dataset.base + ' ' + r.dataset.id + (r.classList.contains('fired') ? ' ausgelöst' : ''))"
        R['alarme'] = [p.evaluate(GR), p.evaluate(AR), p.evaluate("document.querySelector('#rhead .muted').textContent")]
        need(R['alarme'][0] == ['ENA', 'HYPE'] and R['alarme'][1] == ['ENA e1 ausgelöst', 'HYPE h1', 'HYPE h2'] and R['alarme'][2].startswith('2 aktiv'), 'Alarm-Leiste falsch: ' + str(R['alarme']))
        # neuer Alarm für BTC über „+“ (Preis über dem Kurs → „steigt über“), deutsche Schreibweise mit Tausenderpunkt
        last = p.evaluate("tqi.bars.at(-1).c")
        up = round(last * 1.02); answer['v'] = f'{up:,}'.replace(',', '.') + ',5'
        p.click('#apNew'); p.wait_for_timeout(700)
        own = p.evaluate("tqi.alerts.list().map(x => [x.pts[0].p, x.cond])")
        R['neu'] = [answer['v'], own, p.evaluate(GR)]
        need(own == [[up + 0.5, 'up']] and R['neu'][2] == ['BTC', 'ENA', 'HYPE'], 'Neuer Alarm falsch: ' + str(R['neu']))
        p.wait_for_timeout(3200)   # Kurse der Coins mit Alarm kommen → Abstand zum Kurs
        R['abstand'] = p.evaluate("[...document.querySelectorAll('#apList .ap-row .ap-st')].map(x => x.textContent.trim())")
        # BTC: der Chart läuft ab 1.9.20 auf Binance Perp, dort bewegt sich der nachgestellte Live-Kurs – deshalb gegen den
        # Kurs von jetzt rechnen (die Anzeige darf dem Kurs ein paar Hundertstel hinterherhinken) statt fest „+2,0 %“
        now_px = p.evaluate("tqi.bars.at(-1).c")
        m0 = re.match(r'^noch \+(\d+),(\d+) %$', R['abstand'][0])
        d0 = float(m0.group(1) + '.' + m0.group(2)) if m0 else None
        need(d0 is not None and abs(d0 - ((up + 0.5) / now_px - 1) * 100) < 0.15 and 1.0 < d0 < 3.0, f'Abstand zum Kurs (BTC) falsch: {R["abstand"][0]} bei Kurs {now_px} und Alarm {up + 0.5}')
        need(R['abstand'][2].startswith('noch +3,75') and R['abstand'][3].startswith('noch −9,50'), 'Abstand zum Kurs falsch: ' + str(R['abstand']))
        p.screenshot(path=os.path.join(OUT, 'v196b_02_alarme.png'))
        # ausgelösten ENA-Alarm wieder aktivieren, HYPE h2 löschen
        p.click('#apList .ap-row[data-id="e1"] [data-arm]'); p.wait_for_timeout(500)
        p.hover('#apList .ap-row[data-id="h2"]'); p.click('#apList .ap-row[data-id="h2"] [data-del]'); p.wait_for_timeout(500)
        R['nach_aendern'] = [p.evaluate(AR), p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:draw:ENA'))[0].fired ?? null"), p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:draw:HYPE')).map(x => x.id)"), p.evaluate("document.getElementById('apCount').textContent")]
        need(R['nach_aendern'] == [['BTC ' + p.evaluate("tqi.alerts.list()[0].id"), 'ENA e1', 'HYPE h1'], None, ['h1'], '3'], 'Aktivieren / Löschen falsch: ' + str(R['nach_aendern']))
        # Klick auf den Coin öffnet ihn; seine Alarme stehen dann oben (aus dem Chart) und nicht doppelt
        p.click('#apList .ap-sec[data-go="HYPE"]'); ready('HYPE'); p.wait_for_timeout(800)
        R['nach_wechsel'] = [p.evaluate("tqi.state.market"), p.evaluate(GR), p.evaluate(AR)]
        need(R['nach_wechsel'][0] == 'binance-perp' and R['nach_wechsel'][1][0] == 'HYPE' and sorted(R['nach_wechsel'][2]) == sorted(['HYPE h1', 'BTC ' + R['nach_aendern'][0][0].split(' ')[1], 'ENA e1']), 'Nach Coin-Wechsel: ' + str(R['nach_wechsel']))
        # ---------- 4) Handy einrichten
        need(p.evaluate("document.getElementById('apPush').textContent") == 'Handy einrichten', 'Knopf „Handy einrichten“ fehlt')
        p.click('#apPush'); p.wait_for_timeout(600)
        topic = p.evaluate("document.getElementById('psTopic').textContent")
        qr = p.locator('#psQr svg'); qr.screenshot(path=os.path.join(OUT, 'v196b_qr.png'))
        import cv2
        img = cv2.imread(os.path.join(OUT, 'v196b_qr.png')); img = cv2.resize(img, None, fx=3, fy=3, interpolation=cv2.INTER_NEAREST)
        txt, _, _ = cv2.QRCodeDetector().detectAndDecode(img)
        R['qr'] = [topic, txt]
        need(re.fullmatch(r'tqi-[a-z2-9]{12}', topic or '') and txt == 'https://ntfy.sh/' + topic, 'QR-Code enthält nicht das Thema: ' + str(R['qr']))
        p.fill('#psDc', 'https://example.com/hook'); p.dispatch_event('#psDc', 'change'); p.wait_for_timeout(300)
        R['discord_falsch'] = p.evaluate("[...document.querySelectorAll('#toasts .toast')].map(t => t.textContent).filter(t => t.includes('Discord')).length")
        need(R['discord_falsch'] >= 1 and not p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:push') || '{}').discord"), 'Falsche Discord-Adresse wurde angenommen')
        p.fill('#psDc', ''); p.dispatch_event('#psDc', 'change')
        p.screenshot(path=os.path.join(OUT, 'v196b_03_handy.png'))
        p.click('#psTest'); p.wait_for_timeout(1200)
        R['test_senden'] = [ntfy[:1], p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:push')).ntfy"), p.evaluate("tqi.state.levelAlerts.push")]
        need(len(ntfy) == 1 and topic in ntfy[0]['url'] and 'Test-Alarm' in (ntfy[0]['body'] or '') and R['test_senden'][1] == topic and R['test_senden'][2] is True, '„Test senden“ falsch: ' + str(R['test_senden']))
        p.click('#psOk'); p.wait_for_timeout(500)
        need(p.evaluate("document.getElementById('apPush').textContent") == 'Handy: an', 'Leiste zeigt nach dem Einrichten nicht „Handy: an“')
        R['dialoge'] = dialogs
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]
    R['probleme'] = bad
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str)[:7000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
