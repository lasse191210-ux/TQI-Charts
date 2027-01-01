# Tests für Version 1.9.2: Sternliste wie in TradingView (Stern vor dem Symbol, Sternliste oben in der Watchlist und Symbolsuche),
# beim ersten Start einmal die Coins mit wenig BTC-Korrelation mit Stern. Webseite, lokales Terminal (127.0.0.1) und Handy.
# Seit 1.9.5: ein Stern pro Coin, Sternliste immer auf Bybit Perp.
# Aufruf: python3 test/v192.py  → Screenshots in test/out/v192_*.png
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT
from v16 import ctx_for
import v193b
from playwright.sync_api import sync_playwright

URL_LOCAL = 'http://127.0.0.1:8765/index.html'
URL_WEB = 'http://tqi.test:8765/index.html'
LOW = ['ZEC', 'HYPE', 'NEAR', 'ENA', 'TRX', 'PAXG', 'ALGO']
ROWS = "[...document.querySelectorAll('#rbody .wl-row')].map(r => r.dataset.base + (r.querySelector('.wl-star.on') ? '*' : ''))"
SECS = "[...document.querySelectorAll('#rbody .wl-sec span')].map(x => x.textContent.trim())"
STARS = "JSON.parse(localStorage.getItem('tqi-charts:stars'))"


def bybit_route(route):
    """Bybit/Coinbase-Kerzen wie in v193b, dazu Bybit-Ticker für die Preise der Sternliste (seit 1.9.5 auf Bybit Perp)."""
    url = route.request.url
    if 'api.bybit.com/v5/market/tickers' in url:
        sym = re.search(r'symbol=([A-Z0-9]+)', url).group(1)
        body = {'retCode': 0, 'result': {'list': [{'symbol': sym, 'lastPrice': '12.5', 'price24hPcnt': '0.012', 'turnover24h': '1000000'}]}}
        return route.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body=json.dumps(body))
    return v193b.other(route)


def main():
    srv = serve()
    errors, R = [], {}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])

        def ctx_with(st, **kw):
            c = ctx_for(browser, st, **kw)
            c.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), bybit_route)  # 1.9.5 bis 1.9.19: Sternliste auf Bybit Perp; ab 1.9.20 Binance Perp – Bybit nur noch für Coins, die es dort nicht gibt
            c.on('page', lambda pg: (pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None),
                                     pg.on('pageerror', lambda e: None if 'sessionStorage' in str(e) else errors.append(f'[pageerror] {e}'))))
            return c

        st_web = {'template': 'clean', 'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'favLowCorr': 2, 'theme': 'light', 'tf': '30m',
                  'rightOpen': True, 'rightPanel': 'watch', 'watchlist': ['BTC', 'ETH', 'SOL'], 'indicators': []}
        # 1) Webseite, noch keine Sterne gespeichert → einmal die Coins mit wenig Korrelation
        ctx = ctx_with(st_web)
        p = ctx.new_page()
        p.goto(URL_WEB); p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=20000); p.wait_for_timeout(3000)
        R['stars0'] = p.evaluate(STARS)
        R['rows0'] = p.evaluate(ROWS)
        R['secs0'] = p.evaluate(SECS)
        R['prices0'] = p.evaluate("[...document.querySelectorAll('#rbody .wl-row')].every(r => /\\d/.test(r.querySelector('.wl-px').textContent))")
        p.screenshot(path=os.path.join(OUT, 'v192_01_sternliste.png'))
        # Stern an BTC: kommt ans Ende der Sternliste; Stern weg bei ZEC (nicht in der Watchlist): verschwindet
        p.click('#rbody .wl-row[data-base="BTC"] .wl-star'); p.wait_for_timeout(300)
        p.click('#rbody .wl-row[data-base="ZEC"] .wl-star'); p.wait_for_timeout(300)
        R['stars1'] = p.evaluate(STARS)
        R['rows1'] = p.evaluate(ROWS)
        R['base_after_star'] = p.evaluate('tqi.state.base')  # Klick auf den Stern wechselt nicht das Symbol
        # Neu laden: bleibt
        p.reload(); p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=20000); p.wait_for_timeout(2000)
        R['rows_reload'] = p.evaluate(ROWS)
        # Klick auf eine Zeile der Sternliste öffnet den Coin
        p.click('#rbody .wl-row[data-base="HYPE"] .wl-sym b')
        p.wait_for_function("tqi.state.base === 'HYPE' && tqi.bars.length > 100", timeout=20000); p.wait_for_timeout(1500)
        R['open_hype'] = p.evaluate("tqi.state.market + ' ' + tqi.state.base")
        # Symbolsuche: Sternliste zuerst, Stern im Dialog schaltet um und die Watchlist zieht mit
        p.evaluate('tqi.ui.openSymbolDialog()'); p.wait_for_timeout(500)
        R['dlg_first'] = p.evaluate("[...new Set([...document.querySelectorAll('#symList .sym-row')].map(r => r.dataset.b))].slice(0, 8)")
        R['dlg_on'] = p.evaluate("[...document.querySelectorAll('#symList .sym-row')].filter(r => r.querySelector('.sym-star.on')).length > 0")
        p.screenshot(path=os.path.join(OUT, 'v192_02_symbolsuche.png'))
        p.click('#symList .sym-row[data-b="SOL"] button.sym-star'); p.wait_for_timeout(300)
        R['dlg_sol'] = p.evaluate(STARS)
        R['dlg_open'] = p.evaluate("!!document.querySelector('#symList')")
        R['rows_after_dlg'] = p.evaluate(ROWS)
        p.keyboard.press('Escape'); p.wait_for_timeout(200)
        # Suchbegriff: Treffer mit Stern zuerst
        p.evaluate("tqi.ui.openSymbolDialog(false, 'A')"); p.wait_for_timeout(400)
        R['dlg_term'] = p.evaluate("[...new Set([...document.querySelectorAll('#symList .sym-row')].map(r => r.dataset.b))].slice(0, 6)")
        ctx.close()

        # 2) Lokales Terminal (ATAS-Modus ohne ATAS): NQ bleibt in der Watchlist, Coins mit Stern oben auf Binance Perp
        ctx = ctx_with({})
        p = ctx.new_page()
        p.add_init_script("localStorage.removeItem('tqi-charts:v1')")
        p.goto(URL_LOCAL); p.wait_for_function('window.tqi', timeout=20000); p.wait_for_timeout(3000)
        if not p.evaluate("tqi.state.rightOpen && tqi.state.rightPanel === 'watch'"):
            p.evaluate("tqi.setState({ rightOpen: true, rightPanel: 'watch' }, { render: false }); tqi.ui.renderRight(); document.body.classList.remove('right-closed')"); p.wait_for_timeout(800)
        R['local_rows'] = p.evaluate("[...document.querySelectorAll('#rbody .wl-row')].map(r => r.dataset.base + '@' + r.dataset.m + (r.querySelector('.wl-star.on') ? '*' : ''))")
        p.screenshot(path=os.path.join(OUT, 'v192_03_lokal.png'))
        ctx.close()

        # 3) Handy: „Mehr“ → Watchlist mit Sternliste, Stern antippen schließt das Blatt nicht
        ctx = ctx_with(dict(st_web, rightOpen=False), w=390, h=844, mobile=True)
        p = ctx.new_page()
        p.goto(URL_WEB); p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=20000); p.wait_for_timeout(2000)
        p.evaluate('tqi.ui.openMoreSheet()'); p.wait_for_timeout(1500)
        R['m_rows'] = p.evaluate("[...document.querySelectorAll('#mPanel .wl-row')].map(r => r.dataset.base + (r.querySelector('.wl-star.on') ? '*' : ''))")
        R['m_secs'] = p.evaluate("[...document.querySelectorAll('#mPanel .wl-sec span')].map(x => x.textContent.trim())")
        p.screenshot(path=os.path.join(OUT, 'v192_04_handy.png'))
        p.tap('#mPanel .wl-row[data-base="ETH"] .wl-star'); p.wait_for_timeout(400)
        R['m_eth'] = p.evaluate("[...document.querySelectorAll('#mPanel .wl-row')].map(r => r.dataset.base + (r.querySelector('.wl-star.on') ? '*' : ''))")
        R['m_base'] = p.evaluate('tqi.state.base')
        ctx.close()
        browser.close()
    srv.shutdown()
    # seit 1.9.6: Abteilungen – Bitcoin (Main) ganz oben, dann „Korrelation (Altcoins)“ = Sterne, dann „Weitere Coins“
    SEC = ['Bitcoin · Main', 'Korrelation (Altcoins)', 'Weitere Coins']
    w0 = ['BTC'] + [b + '*' for b in LOW] + ['ETH', 'SOL']
    exp = {
        'default_stars': R['stars0'] == LOW,
        'sternliste_oben': R['rows0'] == w0 and R['secs0'] == SEC,
        'prices': R['prices0'] is True,
        'toggle': R['stars1'] == [b for b in LOW if b != 'ZEC'] + ['BTC'] and R['rows1'] == ['BTC*'] + [b + '*' for b in LOW if b != 'ZEC'] + ['ETH', 'SOL'],
        'star_click_no_switch': R['base_after_star'] == 'BTC',
        'reload': R['rows_reload'] == R['rows1'],
        'open_from_star': R['open_hype'] == 'binance-perp HYPE',   # ab 1.9.20 öffnet die Sternliste Binance Perp (1.9.5 bis 1.9.19: Bybit Perp)
        'dialog_first': R['dlg_first'][:7] == [b for b in LOW if b != 'ZEC'] + ['BTC'] and R['dlg_on'] is True,
        'dialog_toggle': R['dlg_sol'][-1] == 'SOL' and R['dlg_open'] is True and 'SOL*' in R['rows_after_dlg'],
        'dialog_term': all(b in R['dlg_term'][:2] for b in ['PAXG', 'ALGO']) or R['dlg_term'][0] in LOW,
        'local': R['local_rows'][:2] == ['NQ@atas-cme', 'BTC@binance-perp'] and all(x.endswith('@binance-perp*') for x in R['local_rows'][2:]) and len(R['local_rows']) == len(LOW) + 2,
        'mobile': R['m_secs'] == SEC and R['m_rows'][:len(LOW) + 1] == ['BTC'] + [b + '*' for b in LOW],
        'mobile_toggle': 'ETH*' in R['m_eth'] and R['m_base'] == 'BTC',
        'no_errors': not errors,
    }
    print(json.dumps(R, indent=1, ensure_ascii=False))
    print(json.dumps(exp, indent=1))
    if errors: print('FEHLER:', *errors[:10], sep='\n  ')
    sys.exit(0 if all(exp.values()) else 1)


if __name__ == '__main__':
    main()
