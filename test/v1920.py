# Tests für Version 1.9.20, Teil 1: alles läuft über Binance Perp, Stern an jeder Börse
#  A) Watchlist und Sternliste stehen auf Binance Perp (bis 1.9.19: Sternliste, Alarm-Leiste und Scanner auf Bybit Perp);
#     ein Coin, den es bei Binance nicht gibt, läuft über Bybit Perp und trägt die Börse an der Zeile
#  B) Symbolsuche: Stern an jeder Zeile (jede Börse); der Coin öffnet aus der Sternliste auf der Börse seines Sterns;
#     umhängen, entfernen, Stern an der Binance-Zeile merkt keine Börse
#  C) Korrelations-Spalte rechnet mit Binance-Tageskerzen
#  D) Scanner „Mover“: alle USDT-Perpetuals von Binance (Quartals-Kontrakte, USDC und tote Symbole fehlen), 24 h, letzte
#     Stunde aus den 1-Minuten-Kerzen, Funding mit Abstand der Abrechnungen, Schalter Krypto / Aktien / Rohstoffe;
#     ein Klick öffnet Binance Perp
#  E) Einmalige Umstellung: ein Chart, seine Tabs, die „4 Charts“ und gespeicherte Layouts wechseln von Bybit Perp auf
#     Binance Perp (wo es den Coin dort gibt); was der Nutzer danach selbst auf Bybit stellt, bleibt
#  F) Handy: Watchlist und Symbolsuche
# Aufruf: python3 test/v1920.py  → Screenshots in test/out/v1920_*.png
import json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e2e
from e2e import serve, OUT, route_handler, FAKE_WS, LAST
import v193b
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1}
MAIN = {**V, 'template': 'leer', 'theme': 'light', 'tf': '15m', 'rightOpen': True, 'rightPanel': 'watch', 'market': 'binance-perp', 'base': 'BTC', 'symMem': False,
        'indicators': [], 'watchlist': ['BTC', 'ETH', 'SOL', 'DOGE', 'ADA', 'QQQQ']}
# XAU und TSLA: TradFi-Perpetuals bei Binance (für die Schalter des Scanners)
e2e.PERPS[:] = e2e.PERPS + ['XAUUSDT', 'TSLAUSDT']


def preset(state, extra=None):
    """Speicher einmal vorbelegen (bleibt über ein Neuladen erhalten)."""
    items = {'tqi-charts:v1': state, **(extra or {})}
    return "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); %s }" % ' '.join(
        'localStorage.setItem(%s, %s);' % (json.dumps(k), json.dumps(json.dumps(v))) for k, v in items.items())


def main():
    srv = serve()
    errors, R, bad, reqs = [], {}, [], []
    def need(ok, msg):
        if not ok: bad.append(msg)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        def context(script, w=1500, h=900, mobile=False):
            c = browser.new_context(viewport={'width': w, 'height': h}, locale='de-DE', timezone_id='Europe/Berlin', has_touch=mobile, is_mobile=mobile, device_scale_factor=2 if mobile else 1)
            c.add_init_script(FAKE_WS.replace('%LAST%', str(LAST)))
            c.add_init_script(script)
            c.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), route_handler)
            c.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
            c.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), v193b.other)   # Bybit und Coinbase mit Kerzen (keine Ticker)
            c.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
            c.on('request', lambda r: reqs.append(r.url) if re.search(r'bybit|okx|coinbase|binance', r.url) else None)
            return c
        def page_of(ctx, tag):
            p = ctx.new_page()
            p.on('console', lambda m: errors.append(f'[{tag}] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
            p.on('pageerror', lambda e: errors.append(f'[pageerror {tag}] {e}'))
            p.on('dialog', lambda d: d.accept())
            return p
        rows_js = "[...document.querySelectorAll('%s .wl-row')].map(r => ({ b: r.dataset.base, m: r.dataset.m, px: r.querySelector('.wl-px')?.textContent || '', ex: r.querySelector('.wl-ex')?.textContent || '', star: !!r.querySelector('.wl-star.on') }))"

        # ================= A) Watchlist und Sternliste
        ctx = context(preset(MAIN, {'tqi-charts:stars': ['ETH', 'ZEC', 'QQQQ']}))
        p = page_of(ctx, 'pc')
        p.goto(URL); p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=30000)
        p.wait_for_function("document.querySelectorAll('#rbody .wl-row').length >= 6 && [...document.querySelectorAll('#rbody .wl-px')].filter(x => x.textContent && x.textContent !== '–').length >= 5", timeout=20000)
        p.wait_for_timeout(1200)
        rows = p.evaluate(rows_js % '#rbody')
        R['watchlist'] = [f"{r['b']}@{r['m']}{' [' + r['ex'] + ']' if r['ex'] else ''}" for r in rows]
        by = {r['b']: r for r in rows}
        need([r['b'] for r in rows] == ['BTC', 'ETH', 'ZEC', 'QQQQ', 'SOL', 'DOGE', 'ADA'], 'Reihenfolge der Watchlist: ' + str([r['b'] for r in rows]))
        need(all(by[b]['m'] == 'binance-perp' and not by[b]['ex'] for b in ['BTC', 'ETH', 'ZEC', 'SOL', 'DOGE', 'ADA']), 'nicht alle Coins auf Binance Perp: ' + str(R['watchlist']))
        need(by['QQQQ']['m'] == 'bybit-perp' and by['QQQQ']['ex'].upper() == 'BYBIT', 'Coin ohne Binance-Perp läuft nicht über Bybit (mit Börse an der Zeile): ' + str(by['QQQQ']))
        need(all(by[b]['px'] not in ('', '–') for b in ['BTC', 'ETH', 'ZEC', 'SOL']), 'Kurse fehlen: ' + str({b: by[b]['px'] for b in by}))
        need(by['ETH']['star'] and by['ZEC']['star'] and not by['SOL']['star'], 'Sterne falsch gezeichnet')
        R['kopf'] = p.evaluate("document.querySelector('#rhead .muted')?.textContent")
        need(R['kopf'] == 'Binance Perp', 'Überschrift der Watchlist: ' + str(R['kopf']))
        R['abschnitt'] = p.evaluate("document.querySelector('#rbody .star-sec')?.title")
        need('Bybit' not in (R['abschnitt'] or '') and 'Binance Perp' in (R['abschnitt'] or ''), 'Hinweis am Abschnitt der Sternliste: ' + str(R['abschnitt']))
        # Sternliste anklicken: öffnet Binance Perp (bis 1.9.19 Bybit Perp)
        p.click('#rbody .wl-row[data-base="ZEC"] b'); p.wait_for_function("tqi.state.base === 'ZEC' && tqi.bars.length > 100", timeout=15000); p.wait_for_timeout(600)
        R['stern_klick'] = p.evaluate("[tqi.state.base, tqi.state.market, document.querySelector('#symbtn, .sym-btn, #sym')?.textContent || '']")
        need(R['stern_klick'][:2] == ['ZEC', 'binance-perp'], 'Klick in der Sternliste öffnet nicht Binance Perp: ' + str(R['stern_klick']))
        # „Weitere Coins“ folgt nicht mehr der Börse des Charts: Chart auf Bitstamp, die Liste bleibt auf Binance Perp
        p.evaluate("tqi.setSymbol('BTC', 'bitstamp-spot')"); p.wait_for_function("tqi.state.market === 'bitstamp-spot' && tqi.bars.length > 100", timeout=15000); p.wait_for_timeout(800)
        rows = p.evaluate(rows_js % '#rbody')
        need(all(r['m'] == 'binance-perp' for r in rows if r['b'] != 'QQQQ'), 'Watchlist folgt der Börse des Charts: ' + str([(r['b'], r['m']) for r in rows]))
        p.click('#rbody .wl-row[data-base="SOL"] b'); p.wait_for_function("tqi.state.base === 'SOL' && tqi.bars.length > 100", timeout=15000)
        need(p.evaluate("tqi.state.market") == 'binance-perp', 'Klick in „Weitere Coins“ öffnet nicht Binance Perp: ' + p.evaluate("tqi.state.market"))
        p.evaluate("tqi.setSymbol('BTC', 'binance-perp')"); p.wait_for_function("tqi.state.base === 'BTC' && tqi.bars.length > 100", timeout=15000); p.wait_for_timeout(500)
        p.screenshot(path=os.path.join(OUT, 'v1920_01_watchlist.png'))

        # ================= B) Symbolsuche: Stern an jeder Zeile
        sym_rows = "[...document.querySelectorAll('#symList .sym-row')].map(r => ({ b: r.dataset.b, m: r.dataset.m, star: !!r.querySelector('button.sym-star'), on: !!r.querySelector('button.sym-star.on'), tip: r.querySelector('button.sym-star')?.title || '' }))"
        p.evaluate("tqi.ui.openSymbolDialog(false, 'SOL')"); p.wait_for_selector('#symList .sym-row'); p.wait_for_timeout(300)
        sr = p.evaluate(sym_rows)
        sol = [r for r in sr if r['b'] == 'SOL']
        R['suche_sol'] = [r['m'] + ('*' if r['on'] else '') for r in sol]
        need(len(sol) == 7 and all(r['star'] for r in sr), f'nicht jede Zeile hat einen Stern: {len(sol)} Zeilen für SOL, {sum(1 for r in sr if r["star"])} von {len(sr)} mit Stern')
        need(not any(r['on'] for r in sol), 'SOL hat schon einen Stern')
        need('OKX Perp' in next(r['tip'] for r in sol if r['m'] == 'okx-perp'), 'Hinweis am Stern nennt die Börse nicht')
        star = lambda m: p.click(f'#symList .sym-row[data-b="SOL"][data-m="{m}"] button.sym-star')
        mk = lambda: p.evaluate("[JSON.parse(localStorage.getItem('tqi-charts:stars')), JSON.parse(localStorage.getItem('tqi-charts:star-mk') || '{}')]")
        on_rows = lambda: [r['m'] for r in p.evaluate(sym_rows) if r['b'] == 'SOL' and r['on']]
        # Stern an OKX Perp
        star('okx-perp'); p.wait_for_timeout(250)
        R['stern_okx'] = mk()
        need(R['stern_okx'] == [['ETH', 'ZEC', 'QQQQ', 'SOL'], {'SOL': 'okx-perp'}], 'Stern an OKX nicht gemerkt: ' + str(R['stern_okx']))
        need(on_rows() == ['okx-perp'], 'Stern leuchtet nicht (nur) in der OKX-Zeile: ' + str(on_rows()))
        need(p.evaluate("document.querySelector('#symList .sym-row[data-b=\"SOL\"]').dataset.b") == 'SOL' and p.evaluate(sym_rows)[0]['b'] != 'BTC', 'Suche wurde beim Stern-Klick verlassen')
        wl = {r['b']: r for r in p.evaluate(rows_js % '#rbody')}
        need(wl['SOL']['m'] == 'okx-perp' and wl['SOL']['ex'].upper() == 'OKX' and wl['SOL']['star'], 'Watchlist zeigt SOL nicht auf OKX: ' + str(wl.get('SOL')))
        need([r['b'] for r in p.evaluate(rows_js % '#rbody')][:5] == ['BTC', 'ETH', 'ZEC', 'QQQQ', 'SOL'], 'SOL steht nicht in der Sternliste')
        p.screenshot(path=os.path.join(OUT, 'v1920_02_symbolsuche_stern.png'))
        # umhängen an Coinbase Spot
        star('coinbase-spot'); p.wait_for_timeout(250)
        need(mk() == [['ETH', 'ZEC', 'QQQQ', 'SOL'], {'SOL': 'coinbase-spot'}] and on_rows() == ['coinbase-spot'], 'Stern nicht umgehängt: ' + str(mk()) + str(on_rows()))
        # an die Binance-Zeile: Standard, keine Börse gemerkt
        star('binance-perp'); p.wait_for_timeout(250)
        need(mk() == [['ETH', 'ZEC', 'QQQQ', 'SOL'], {}] and on_rows() == ['binance-perp'], 'Stern an Binance Perp merkt eine Börse: ' + str(mk()) + str(on_rows()))
        # noch einmal auf den leuchtenden Stern: weg
        star('binance-perp'); p.wait_for_timeout(250)
        need(mk() == [['ETH', 'ZEC', 'QQQQ'], {}] and on_rows() == [], 'Stern nicht entfernt: ' + str(mk()))
        # wieder an OKX, Suche schließen: Klick in der Sternliste öffnet SOL auf OKX Perp
        star('okx-perp'); p.wait_for_timeout(250)
        p.keyboard.press('Escape'); p.wait_for_timeout(300)
        if p.evaluate("!!document.querySelector('#modal .mback')"): p.evaluate("tqi.ui.closeTopModal()")
        p.evaluate("(() => { window.__set = []; window.__orig = tqi.setSymbol.bind(tqi); tqi.setSymbol = (b, m) => { window.__set.push([b, m]); }; })()")
        p.click('#rbody .wl-row[data-base="SOL"] b'); p.wait_for_timeout(200)
        p.click('#rbody .wl-row[data-base="QQQQ"] b'); p.wait_for_timeout(200)
        p.click('#rbody .wl-row[data-base="ETH"] b'); p.wait_for_timeout(200)
        R['oeffnet'] = p.evaluate("window.__set")
        need(R['oeffnet'] == [['SOL', 'okx-perp'], ['QQQQ', 'bybit-perp'], ['ETH', 'binance-perp']], 'Sternliste öffnet die falsche Börse: ' + str(R['oeffnet']))
        p.evaluate("void (tqi.setSymbol = window.__orig)")   # „void“: sonst ruft Playwright die zurückgegebene Funktion auf
        # ein Coin, den es bei Binance nicht gibt: der Stern leuchtet in der Bybit-Zeile; ausdrücklich an Binance gesetzt, zählt das
        p.evaluate("tqi.ui.openSymbolDialog(false, 'QQQQ')"); p.wait_for_selector('#symList .sym-row'); p.wait_for_timeout(300)
        qq = [r['m'] for r in p.evaluate(sym_rows) if r['b'] == 'QQQQ' and r['on']]
        need(qq == ['bybit-perp'], 'Stern eines Coins ohne Binance-Perp leuchtet nicht in der Bybit-Zeile: ' + str(qq))
        p.click('#symList .sym-row[data-b="QQQQ"][data-m="binance-perp"] button.sym-star'); p.wait_for_timeout(250)
        need(mk()[1].get('QQQQ') == 'binance-perp', 'ausdrücklicher Stern an Binance Perp nicht gemerkt: ' + str(mk()))
        p.click('#symList .sym-row[data-b="QQQQ"][data-m="bybit-perp"] button.sym-star'); p.wait_for_timeout(250)
        need('QQQQ' not in mk()[1] and 'QQQQ' in mk()[0], 'Stern zurück an den Standard (Bybit, weil es den Coin bei Binance nicht gibt) merkt eine Börse: ' + str(mk()))
        p.evaluate("tqi.ui.closeTopModal()"); p.wait_for_timeout(200)
        # über Sync / anderes Fenster geändert: die Watchlist zeichnet neu
        p2 = page_of(ctx, 'pc2'); p2.goto(URL); p2.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=30000)
        p2.evaluate("localStorage.setItem('tqi-charts:star-mk', JSON.stringify({ SOL: 'bitstamp-spot' }))")
        p.wait_for_function("document.querySelector('#rbody .wl-row[data-base=\"SOL\"]')?.dataset.m === 'bitstamp-spot'", timeout=5000)
        p2.close()
        p.evaluate("localStorage.setItem('tqi-charts:star-mk', JSON.stringify({ SOL: 'okx-perp' })); tqi.ui.refreshStars()")

        # ================= C) Korrelation mit Binance-Tageskerzen
        p.wait_for_function("tqi.ui.corr.has('ETH') && tqi.ui.corr.has('DOGE')", timeout=20000)
        R['korr'] = p.evaluate("({ src: JSON.parse(localStorage.getItem('tqi-charts:corr')).src, eth: tqi.ui.corr.get('ETH'), titel: document.querySelector('#rbody .wl-row[data-base=\"ETH\"] .wl-rho i')?.title || '' })")
        need(R['korr']['src'] == 'binance-perp' and 'Binance Perp' in R['korr']['titel'], 'Korrelation nicht von Binance Perp: ' + str(R['korr']))
        day = [u for u in reqs if 'interval=1d' in u or 'interval=D' in u]
        need(any('fapi.binance.com' in u and 'symbol=ETHUSDT' in u for u in day), 'Tageskerzen für die Korrelation kommen nicht von Binance')
        need(not any('bybit' in u and 'ETHUSDT' in u for u in reqs), 'für ETH wird noch Bybit gefragt: ' + str([u for u in reqs if 'bybit' in u and 'ETHUSDT' in u][:3]))
        R['bybit_anfragen'] = sorted(set(re.sub(r'.*symbol=([A-Z0-9]+).*', r'\1', u) for u in reqs if 'api.bybit.com' in u))
        need(set(R['bybit_anfragen']) <= {'QQQQUSDT'}, 'Bybit wird für mehr als den Coin ohne Binance-Perp gefragt: ' + str(R['bybit_anfragen']))
        # alter Zwischenspeicher (Werte von Bybit, ohne Quelle): wird verworfen
        p.evaluate("localStorage.setItem('tqi-charts:corr', JSON.stringify({ t: Date.now(), v: { ETH: [0.123, 90, 0.1, 50] } })); tqi.ui.corr.clear(); tqi.ui.loadCorr()")
        p.wait_for_function("tqi.ui.corr.has('ETH') && JSON.parse(localStorage.getItem('tqi-charts:corr')).src === 'binance-perp'", timeout=20000)
        need(abs(p.evaluate("tqi.ui.corr.get('ETH').r") - 0.123) > 1e-6, 'alter Korrelations-Wert (Bybit) wurde übernommen')

        # ================= D) Scanner „Mover“ über alle Binance-Perps
        p.evaluate("tqi.setState({ rightOpen: true, rightPanel: 'scan' }); tqi.scan.setCfg({ tab: 'mover', minVol: 1, crypto: true, stock: false, other: false })")
        p.wait_for_function("tqi.scan.movers.length > 10 && !tqi.scan.hourBusy && tqi.scan.movers.some(x => Number.isFinite(x.chg1h))", timeout=40000)
        p.wait_for_timeout(1500)
        mv = p.evaluate("tqi.scan.movers.map(x => ({ sym: x.sym, base: x.base, last: x.last, chg: x.chg, chg1h: x.chg1h, to: x.to, fund: x.fund, fundH: x.fundH, type: x.type, g: x.g }))")
        syms = sorted(x['sym'] for x in mv)
        R['mover'] = {'anzahl': len(mv), 'erste': syms[:5]}
        need(syms == sorted(e2e.PERPS), 'Mover sind nicht genau die Binance-Perps: zu viel ' + str(sorted(set(syms) - set(e2e.PERPS))) + ', fehlt ' + str(sorted(set(e2e.PERPS) - set(syms))))
        need(not any(s in syms for s in ['BTCUSDT_270326', 'BTCUSDC', 'DEADUSDT', 'OLDUSDT']), 'Quartals-Kontrakt / USDC / totes Symbol in den Movern')
        m = {x['sym']: x for x in mv}
        need(m['1000PEPEUSDT']['base'] == 'PEPE' and m['BTCUSDT']['base'] == 'BTC', 'Coin-Name aus dem Symbol falsch: ' + str(m['1000PEPEUSDT']['base']))
        need(abs(m['ETHUSDT']['chg'] - e2e.chg_of('ETHUSDT')) < 1e-9 and abs(m['ETHUSDT']['to'] - e2e.vol_of('ETHUSDT')) < 1, '24-Stunden-Änderung / Umsatz von ETH falsch: ' + str(m['ETHUSDT']))
        need(abs(m['ETHUSDT']['fund'] - e2e.fund_of('ETHUSDT') * 100) < 1e-9, 'Funding von ETH falsch: ' + str(m['ETHUSDT']['fund']))
        need(m['SOLUSDT']['fundH'] == 4 and m['ETHUSDT']['fundH'] == 8, 'Abstand der Funding-Abrechnungen falsch: ' + str([m['SOLUSDT']['fundH'], m['ETHUSDT']['fundH']]))
        need(m['XAUUSDT']['type'] == 'commodity' and m['XAUUSDT']['g'] == 'o' and m['TSLAUSDT']['type'] == 'stock' and m['TSLAUSDT']['g'] == 's' and m['ETHUSDT']['g'] == 'c', 'Art der Symbole falsch: ' + str([m['XAUUSDT'], m['TSLAUSDT']]))
        # letzte Stunde: gegen die 1-Minuten-Kerzen nachgerechnet (Eröffnung der Kerze, in der „vor einer Stunde“ liegt)
        chk = p.evaluate("""async () => {
          const out = [];
          for (const sym of ['ETHUSDT', 'SOLUSDT', 'DOGEUSDT']) {
            const bars = await (await fetch('https://fapi.binance.com/fapi/v1/klines?symbol=' + sym + '&interval=1m&limit=62')).json();
            const x = tqi.scan.movers.find(m => m.sym === sym), h = tqi.scan.hour.get(sym), now = Date.now(), cut = now - 3600e3;
            let o = NaN; for (const b of bars) { if (+b[0] <= cut) o = +b[1]; else break; }
            out.push([sym, (x.last / o - 1) * 100, tqi.scan._chg1h(sym, x.last, now), x.chg1h, h ? h.bars.length : 0]);
          }
          return out;
        }""")
        R['stunde'] = [[c[0], round(c[1], 4), round(c[2], 4)] for c in chk]
        need(all(abs(c[1] - c[2]) < 1e-9 and abs(c[3] - c[2]) < 0.05 and c[4] >= 60 for c in chk), 'Änderung zur letzten Stunde stimmt nicht mit den 1-Minuten-Kerzen überein: ' + str(chk))
        # Anzeige: Texte, Zeilen öffnen Binance Perp, Schalter
        txt = p.evaluate("document.querySelector('#rbody').innerText + ' | ' + document.querySelector('#rhead').innerHTML")
        need('Bybit' not in txt and 'Alle USDT-Perpetuals von Binance' in txt, 'Scanner nennt noch Bybit oder nicht Binance')
        secs = p.evaluate("[...document.querySelectorAll('#rbody .sc-sec')].map(s => s.textContent.trim())")
        need(len(secs) == 4 and 'Letzte Stunde' in secs[1], 'Abschnitte des Scanners: ' + str(secs))
        rws = p.evaluate("[...document.querySelectorAll('#rbody .sc-row.mv')].map(r => [r.dataset.base, r.dataset.m])")
        need(len(rws) >= 15 and all(r[1] == 'binance-perp' for r in rws), 'Zeilen des Scanners öffnen nicht Binance Perp: ' + str(rws[:4]))
        need(not any(r[0] in ('XAU', 'TSLA') for r in rws), 'Aktien / Rohstoffe trotz ausgeschalteter Schalter in der Liste')
        n1 = p.evaluate("(() => { const h = [...document.querySelectorAll('#rbody .sc-sec')][1]; let n = 0, e = h.nextElementSibling; while (e && !e.classList.contains('sc-sec')) { if (e.classList.contains('sc-row')) n++; e = e.nextElementSibling; } return n; })()")
        need(n1 >= 4, f'Abschnitt „Letzte Stunde“ ist leer ({n1} Zeilen)')
        p.screenshot(path=os.path.join(OUT, 'v1920_03_scanner_mover.png'))
        target = next(r[0] for r in rws if r[0] not in ('BTC',))
        p.click(f'#rbody .sc-row.mv[data-base="{target}"]'); p.wait_for_function(f"tqi.state.base === '{target}' && tqi.bars.length > 100", timeout=15000)
        need(p.evaluate("tqi.state.market") == 'binance-perp', 'Klick im Scanner öffnet nicht Binance Perp')
        p.evaluate("tqi.scan.setCfg({ crypto: false, stock: true, other: true })"); p.wait_for_timeout(700)
        rws2 = sorted(set(p.evaluate("[...document.querySelectorAll('#rbody .sc-row.mv')].map(r => r.dataset.base)")))
        need(rws2 == ['TSLA', 'XAU'], 'Schalter Aktien / Rohstoffe zeigen: ' + str(rws2))
        p.evaluate("tqi.scan.setCfg({ crypto: true, stock: false, other: false, tab: 'level' })"); p.wait_for_timeout(500)
        # Level-Scanner: Coins der Watchlist mit ihrem Markt
        lv = p.evaluate("import('./js/scanui.js').then(m => m.scanCoins(tqi.ui).map(c => c.base + '@' + c.market))")
        R['level_coins'] = lv
        need('ETH@binance-perp' in lv and 'SOL@okx-perp' in lv and 'QQQQ@bybit-perp' in lv and 'BTC@binance-perp' in lv, 'Level-Scanner nimmt nicht die Märkte der Watchlist: ' + str(lv))
        # gemerkte Umsätze / Symbol-Arten von vor 1.9.20 (Bybit, ohne Quelle) werden nicht übernommen
        need(p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:scan-inst')).src") == 'binance-perp', 'gemerkte Symbol-Arten ohne Quelle')
        # Alarm-Leiste: ein Coin mit Alarm öffnet auf Binance Perp (bis 1.9.19 Bybit Perp)
        p.evaluate("tqi.setSymbol('BTC', 'binance-perp')"); p.wait_for_function("tqi.state.base === 'BTC' && tqi.bars.length > 100", timeout=15000)
        p.evaluate("tqi.ui.addAlertFor('ADA', 99, 'Test'); tqi.setState({ rightOpen: true, rightPanel: 'alerts' })"); p.wait_for_timeout(900)
        p.evaluate("(() => { window.__set = []; window.__orig = tqi.setSymbol.bind(tqi); tqi.setSymbol = (b, m) => { window.__set.push([b, m]); }; })()")
        hit = p.evaluate("(() => { const e = document.querySelector('#rbody .ap-sec[data-go=\"ADA\"]') || document.querySelector('#rbody [data-base=\"ADA\"]'); if (!e) return false; e.click(); return true; })()")
        p.wait_for_timeout(200)
        R['alarm_leiste'] = p.evaluate("window.__set")
        need(hit and R['alarm_leiste'] == [['ADA', 'binance-perp']], 'Alarm-Leiste öffnet nicht Binance Perp: ' + str(R['alarm_leiste']))
        p.evaluate("void (tqi.setSymbol = window.__orig)")   # „void“: sonst ruft Playwright die zurückgegebene Funktion auf
        ctx.close()

        # ================= E) Einmalige Umstellung
        # 1) Symbol-Liste von Binance noch nicht im Browser: der Chart lädt wie gespeichert und wechselt dann selbst
        old = {**MAIN, 'market': 'bybit-perp', 'base': 'ETH', 'rightOpen': False, 'tabs': [{'b': 'ETH', 'm': 'bybit-perp'}, {'b': 'SOL', 'm': 'bybit-perp'}, {'b': 'QQQQ', 'm': 'bybit-perp'}, {'b': 'BTC', 'm': 'bitstamp-spot'}]}
        extra = {'tqi-charts:multi': {'symMtf': True, 'mtfCoin': {'base': 'ETH', 'market': 'bybit-perp'}, 'exCoin': {'base': 'QQQQ', 'market': 'bybit-perp'}},
                 'tqi-charts:layouts': [{'id': 'l1', 'name': 'Mein Layout', 'lay': '2h', 'cells': {'1': {'base': 'SOL', 'market': 'bybit-perp', 'tf': '15m'}, '2': {'base': 'BTC', 'market': 'coinbase-spot', 'tf': '1h'}}}],
                 'tqi-charts:v1:s21': {**MAIN, 'market': 'bybit-perp', 'base': 'ETH'}, 'tqi-charts:v1:s22': {**MAIN, 'market': 'bybit-perp', 'base': 'QQQQ'}}
        ctx = context(preset(old, extra))
        p = page_of(ctx, 'umzug')
        p.goto(URL)
        p.wait_for_function("window.tqi && tqi.state.mainMkV === 1 && tqi.state.market === 'binance-perp' && tqi.bars.length > 100", timeout=30000); p.wait_for_timeout(1500)
        R['umzug'] = p.evaluate("({ chart: [tqi.state.base, tqi.state.market], tabs: tqi.state.tabs.map(t => t.b + '@' + t.m), multi: JSON.parse(localStorage.getItem('tqi-charts:multi')), lay: Object.values(JSON.parse(localStorage.getItem('tqi-charts:layouts'))[0].cells).map(c => c.base + '@' + c.market), s21: JSON.parse(localStorage.getItem('tqi-charts:v1:s21')).market, s22: JSON.parse(localStorage.getItem('tqi-charts:v1:s22')).market, gespeichert: JSON.parse(localStorage.getItem('tqi-charts:v1')).market, badge: document.body.innerText.includes('BINANCE') })")
        u = R['umzug']
        need(u['chart'] == ['ETH', 'binance-perp'] and u['gespeichert'] == 'binance-perp', 'Chart nicht umgestellt: ' + str(u['chart']))
        need(u['tabs'] == ['ETH@binance-perp', 'SOL@binance-perp', 'QQQQ@bybit-perp', 'BTC@bitstamp-spot'], 'Tabs nicht richtig umgestellt: ' + str(u['tabs']))
        need(u['multi']['mtfCoin']['market'] == 'binance-perp' and u['multi']['exCoin']['market'] == 'bybit-perp', '„4 Charts“ nicht umgestellt: ' + str(u['multi']))
        need(u['lay'] == ['SOL@binance-perp', 'BTC@coinbase-spot'], 'gespeichertes Layout nicht richtig umgestellt: ' + str(u['lay']))
        need(u['s21'] == 'binance-perp' and u['s22'] == 'bybit-perp', 'Zellen-Stände nicht richtig umgestellt: ' + str([u['s21'], u['s22']]))
        # 2) danach stellt der Nutzer selbst auf Bybit: bleibt – auch über ein Neuladen
        p.evaluate("tqi.setSymbol('ETH', 'bybit-perp')"); p.wait_for_function("tqi.state.market === 'bybit-perp' && tqi.bars.length > 100", timeout=15000); p.wait_for_timeout(800)
        p.evaluate("(() => { tqi.saveState ? tqi.saveState() : tqi._save(); })()"); p.wait_for_timeout(400)
        p.reload(); p.wait_for_function("window.tqi && tqi.bars.length > 100", timeout=30000); p.wait_for_timeout(2500)
        R['selbst_bybit'] = p.evaluate("[tqi.state.market, JSON.parse(localStorage.getItem('tqi-charts:v1')).market]")
        need(R['selbst_bybit'] == ['bybit-perp', 'bybit-perp'], 'vom Nutzer gewähltes Bybit Perp wurde wieder umgestellt: ' + str(R['selbst_bybit']))
        ctx.close()
        # 3) Symbol-Liste liegt schon im Browser: „4 Charts“ öffnen – die Zellen starten gleich auf Binance Perp, ohne Neuladen
        cells = {f'tqi-charts:v1:s{n}': {**MAIN, 'rightOpen': False, 'market': 'bybit-perp', 'base': 'ETH'} for n in (21, 22, 23, 24)}
        extra = {'tqi-charts:multi': {'symMtf': True, 'mtfCoin': {'base': 'ETH', 'market': 'bybit-perp'}}, 'tqi-charts:bn-perps': {'t': int(time.time() * 1000), 's': e2e.PERPS}, **cells}
        ctx = context(preset({**MAIN, 'market': 'bybit-perp', 'base': 'ETH', 'rightOpen': False}, extra))
        p = page_of(ctx, 'mtf')
        del reqs[:]
        loads = []
        p.on('load', lambda: loads.append(1))
        p.goto(URL + '?multi=mtf')
        p.wait_for_function("document.querySelectorAll('iframe').length >= 4 && [...document.querySelectorAll('iframe')].slice(0, 4).every(f => { try { return f.contentWindow.tqi && f.contentWindow.tqi.bars.length > 50; } catch { return false; } })", timeout=40000)
        p.wait_for_timeout(1500)
        R['mtf'] = p.evaluate("({ zellen: [...document.querySelectorAll('iframe')].slice(0, 4).map(f => f.contentWindow.tqi.state.base + '@' + f.contentWindow.tqi.state.market), multi: JSON.parse(localStorage.getItem('tqi-charts:multi')).mtfCoin, haupt: JSON.parse(localStorage.getItem('tqi-charts:v1')).market })")
        need(R['mtf']['zellen'] == ['ETH@binance-perp'] * 4, '„4 Charts“ starten nicht auf Binance Perp: ' + str(R['mtf']['zellen']))
        need(R['mtf']['multi'] == {'base': 'ETH', 'market': 'binance-perp'} and R['mtf']['haupt'] == 'binance-perp', '„4 Charts“: Speicher nicht umgestellt: ' + str(R['mtf']))
        need(len(loads) == 1, f'„4 Charts“ haben neu geladen ({len(loads)} Ladevorgänge)')
        need(not any('api.bybit.com' in x for x in reqs), '„4 Charts“ fragen noch Bybit: ' + str([x for x in reqs if 'api.bybit.com' in x][:2]))
        p.screenshot(path=os.path.join(OUT, 'v1920_04_vier_charts.png'))
        ctx.close()
        # 4) „4 Charts“ als erste Seite nach dem Update (Liste fehlt noch): einmal neu laden, dann Binance Perp
        ctx = context(preset({**MAIN, 'market': 'bybit-perp', 'base': 'ETH', 'rightOpen': False}, {'tqi-charts:multi': {'symMtf': True, 'mtfCoin': {'base': 'ETH', 'market': 'bybit-perp'}}, **cells}))
        p = page_of(ctx, 'mtf2')
        loads = []
        p.on('load', lambda: loads.append(1))
        p.goto(URL + '?multi=mtf')
        p.wait_for_function("localStorage.getItem('tqi-charts:main-mk') === '1'", timeout=30000)
        p.wait_for_timeout(1500)
        p.wait_for_function("document.querySelectorAll('iframe').length >= 4 && [...document.querySelectorAll('iframe')].slice(0, 4).every(f => { try { return f.contentWindow.tqi && f.contentWindow.tqi.bars.length > 50 && f.contentWindow.tqi.state.market === 'binance-perp'; } catch { return false; } })", timeout=40000)
        p.wait_for_timeout(1500)
        R['mtf_neu'] = {'ladevorgaenge': len(loads), 'zellen': p.evaluate("[...document.querySelectorAll('iframe')].slice(0, 4).map(f => f.contentWindow.tqi.state.base + '@' + f.contentWindow.tqi.state.market)"), 'multi': p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:multi')).mtfCoin")}
        need(len(loads) == 2, f'„4 Charts“ ohne Liste: {len(loads)} Ladevorgänge statt 2 (einmal neu laden)')
        need(R['mtf_neu']['zellen'] == ['ETH@binance-perp'] * 4 and R['mtf_neu']['multi']['market'] == 'binance-perp', '„4 Charts“ ohne Liste nicht umgestellt: ' + str(R['mtf_neu']))
        ctx.close()

        # ================= F) Handy
        ctx = context(preset({**MAIN, 'rightOpen': False}, {'tqi-charts:stars': ['ETH', 'QQQQ'], 'tqi-charts:star-mk': {'ETH': 'okx-perp'}}), w=390, h=780, mobile=True)
        p = page_of(ctx, 'handy')
        p.goto(URL); p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=30000); p.wait_for_timeout(1500)
        p.tap('#mbMore'); p.wait_for_selector('#mPanel .wl-row'); opened = 'Mehr'
        p.wait_for_function("[...document.querySelectorAll('#mPanel .wl-px')].filter(x => x.textContent && x.textContent !== '–').length >= 3", timeout=15000)
        p.wait_for_timeout(600)
        mrows = p.evaluate(rows_js % '#mPanel')
        R['handy'] = {'auf': opened, 'zeilen': [f"{r['b']}@{r['m']}{' [' + r['ex'] + ']' if r['ex'] else ''}" for r in mrows][:6]}
        if mrows:
            mb = {r['b']: r for r in mrows}
            need(mb['ETH']['m'] == 'okx-perp' and mb['ETH']['ex'].upper() == 'OKX' and mb['BTC']['m'] == 'binance-perp' and mb['QQQQ']['ex'].upper() == 'BYBIT', 'Handy-Watchlist: ' + str(R['handy']['zeilen']))
            over = p.evaluate("[...document.querySelectorAll('#mPanel .wl-row')].filter(r => r.scrollWidth > r.clientWidth + 1).length")
            need(over == 0, f'Handy-Watchlist: {over} Zeilen laufen über')
            p.screenshot(path=os.path.join(OUT, 'v1920_05_handy_watchlist.png'))
        else: bad.append('Handy: Watchlist ließ sich nicht öffnen (' + opened + ')')
        p.evaluate("tqi.ui.closeTopModal && tqi.ui.closeTopModal()"); p.wait_for_timeout(200)
        p.evaluate("tqi.ui.openSymbolDialog(false, 'ETH')"); p.wait_for_selector('#symList .sym-row'); p.wait_for_timeout(400)
        geo = p.evaluate("[...document.querySelectorAll('#symList .sym-row[data-b=\"ETH\"]')].map(r => { const s = r.querySelector('button.sym-star').getBoundingClientRect(), q = r.getBoundingClientRect(); return [Math.round(s.width), Math.round(s.height), r.scrollWidth <= r.clientWidth + 1, s.left >= q.left && s.right <= q.right, r.querySelector('button.sym-star').classList.contains('on') ? r.dataset.m : '']; })")
        R['handy_suche'] = geo
        need(len(geo) == 7 and all(g[0] >= 24 and g[1] >= 24 and g[2] and g[3] for g in geo), 'Handy-Symbolsuche: Stern zu klein oder Zeile läuft über: ' + str(geo))
        need([g[4] for g in geo if g[4]] == ['okx-perp'], 'Handy-Symbolsuche: Stern leuchtet nicht in der OKX-Zeile')
        p.tap('#symList .sym-row[data-b="ETH"][data-m="coinbase-spot"] button.sym-star'); p.wait_for_timeout(300)
        need(p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:star-mk')).ETH") == 'coinbase-spot', 'Handy: Stern lässt sich nicht antippen')
        p.screenshot(path=os.path.join(OUT, 'v1920_06_handy_symbolsuche.png'))
        ctx.close()
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:12]
    R['probleme'] = bad
    print(json.dumps(R, indent=1, ensure_ascii=False))
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
