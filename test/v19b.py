# Tests für Version 1.9 im lokalen Terminal (127.0.0.1 = ATAS-Modus, hier ohne laufendes ATAS):
# Coins mit wenig BTC-Korrelation in der Watchlist, NQ und Coins in einer Liste, Klick öffnet den Coin auf Binance Perp.
# Aufruf: python3 test/v19b.py  → Screenshots in test/out/v19b_*.png
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT
from v16 import ctx_for
from playwright.sync_api import sync_playwright

URL_LOCAL = 'http://127.0.0.1:8765/index.html'
URL_WEB = 'http://tqi.test:8765/index.html'
LOW = ['ZEC', 'HYPE', 'NEAR', 'ENA', 'TRX', 'PAXG', 'ALGO']


def main():
    srv = serve()
    errors, R = [], {}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])

        def ctx_with(st):
            c = ctx_for(browser, st)
            c.add_init_script("try { if (!localStorage.getItem('tqi-charts:stars')) localStorage.setItem('tqi-charts:stars', '[]'); } catch (e) {}")  # ab 1.9.2: ohne Sterne wie in 1.9
            c.on('page', lambda pg: (pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None),
                                     pg.on('pageerror', lambda e: None if 'sessionStorage' in str(e) else errors.append(f'[pageerror] {e}'))))
            return c

        # 1) gespeicherter lokaler Stand von 1.8: NQ + BTC, ohne die Coins
        st = {'market': 'atas-cme', 'base': 'NQ', 'template': 'nq', 'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'favLowCorr': 2,
              'theme': 'dark', 'tf': '5m', 'rightOpen': True, 'rightPanel': 'watch', 'watchlist': ['NQ', 'BTC'], 'indicators': []}
        ctx = ctx_with(st)
        p = ctx.new_page()
        p.goto(URL_LOCAL); p.wait_for_function('window.tqi', timeout=20000); p.wait_for_timeout(4000)
        R['local_watch'] = p.evaluate('tqi.state.watchlist')
        R['rows'] = p.evaluate("[...document.querySelectorAll('#rbody .wl-row')].map(r => r.dataset.base + '@' + r.dataset.m)")
        R['head'] = p.evaluate("document.querySelector('#rhead .muted')?.textContent")
        p.screenshot(path=os.path.join(OUT, 'v19b_01_watchlist_lokal.png'))
        # Klick auf ALGO in der Liste: öffnet ALGO auf Binance Perp
        p.click('#rbody .wl-row[data-base="ALGO"]')
        p.wait_for_function("tqi.state.base === 'ALGO' && tqi.bars.length > 100", timeout=20000); p.wait_for_timeout(2500)
        R['algo'] = p.evaluate("tqi.state.market + ' ' + tqi.state.base")
        R['rows_on_coin'] = p.evaluate("[...document.querySelectorAll('#rbody .wl-row')].map(r => r.dataset.base + '@' + r.dataset.m)")
        R['prices'] = p.evaluate("[...document.querySelectorAll('#rbody .wl-row')].filter(r => r.dataset.base !== 'NQ').every(r => /\\d/.test(r.querySelector('.wl-px').textContent))")
        p.screenshot(path=os.path.join(OUT, 'v19b_02_algo.png'))
        # NQ-Zeile zeigt auf ATAS
        R['nq_row'] = p.evaluate("document.querySelector('#rbody .wl-row[data-base=\"NQ\"]')?.dataset.m")
        ctx.close()

        # 2) frischer lokaler Stand: NQ + die Coins
        ctx = ctx_with({})
        p = ctx.new_page()
        p.add_init_script("localStorage.removeItem('tqi-charts:v1')")
        p.goto(URL_LOCAL); p.wait_for_function('window.tqi', timeout=20000); p.wait_for_timeout(3000)
        R['fresh_local'] = p.evaluate('tqi.state.watchlist')
        ctx.close()

        # 3) Webseite (kein ATAS): Watchlist und Märkte wie bisher
        st_web = {'template': 'bild', 'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'favLowCorr': 2, 'theme': 'light', 'tf': '15m',
                  'rightOpen': True, 'rightPanel': 'watch', 'watchlist': ['BTC', 'ETH'], 'indicators': []}
        ctx = ctx_with(st_web)
        p = ctx.new_page()
        p.goto(URL_WEB); p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=20000); p.wait_for_timeout(2500)
        R['web_watch'] = p.evaluate('tqi.state.watchlist')
        R['web_rows'] = p.evaluate("[...document.querySelectorAll('#rbody .wl-row')].map(r => r.dataset.base + '@' + r.dataset.m)")
        ctx.close()
        browser.close()
    srv.shutdown()
    exp = {
        'local_migrated': R['local_watch'] == ['NQ', 'BTC'] + LOW,
        'rows_markets': R['rows'][0] == 'NQ@atas-cme' and all(x.endswith('@binance-perp') for x in R['rows'][1:]),
        'click_algo': R['algo'] == 'binance-perp ALGO',
        'rows_on_coin': R['rows_on_coin'][0] == 'NQ@atas-cme' and all(x.endswith('@binance-perp') for x in R['rows_on_coin'][1:]),
        'prices': R['prices'] is True,
        'fresh_local': R['fresh_local'][0] == 'NQ' and all(b in R['fresh_local'] for b in LOW),
        'web_unchanged': R['web_watch'] == ['BTC', 'ETH'] and R['web_rows'] == ['BTC@binance-perp', 'ETH@binance-perp'],
        'no_errors': not errors,
    }
    print(json.dumps(R, indent=1, ensure_ascii=False))
    print(json.dumps(exp, indent=1))
    if errors: print('FEHLER:', *errors[:10], sep='\n  ')
    sys.exit(0 if all(exp.values()) else 1)


if __name__ == '__main__':
    main()
