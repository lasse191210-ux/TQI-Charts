# Tests für Version 1.9: Eigene Indikatoren je Symbol (z. B. NQ nur das Wichtigste, Coins eigene), abschaltbar im Vorlagen-Menü.
# Seit 1.9.6 ist „Indikatoren überall gleich“ der Standard; dieser Test schaltet den Satz je Symbol zuerst ein und prüft ihn dann wie bisher.
# Aufruf: python3 test/v19.py  → Screenshots in test/out/v19_*.png
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT
from v16 import ctx_for
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
SET = "tqi.state.indicators.map(x => x.type).sort().join(',')"


def main():
    srv = serve()
    errors, R = [], {}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        # gespeicherter Stand von 1.8 (ohne symMem/perSym), leere Indikatoren
        st = {'template': 'bild', 'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'favLowCorr': 2, 'theme': 'light', 'tf': '15m',
              'rightOpen': True, 'rightPanel': 'watch', 'watchlist': ['BTC', 'ETH', 'HYPE'], 'indicators': []}
        ctx = ctx_for(browser, st)
        ctx.on('page', lambda pg: (pg.on('console', lambda m: errors.append(f'{m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None),
                                   # das Test-Startskript (sessionStorage) läuft auch in leeren Hilfs-Dokumenten – kein Fehler der App
                                   pg.on('pageerror', lambda e: None if 'sessionStorage' in str(e) else errors.append(f'[pageerror] {e}'))))
        p = ctx.new_page()
        p.goto(URL)
        ready = 'window.tqi && tqi.bars.length > 100 && !document.querySelector(".loading.on")'
        p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=20000); p.wait_for_timeout(1500)

        def go(base):
            p.evaluate(f"tqi.setSymbol('{base}')")
            p.wait_for_function(f"tqi.state.base === '{base}' && tqi.bars.length > 100 && tqi.chartStore && tqi.chartStore.bars === tqi.bars", timeout=20000)
            p.wait_for_timeout(1200)
            return p.evaluate(SET)

        R['default_on'] = p.evaluate("tqi.state.symMem")
        p.evaluate("tqi.setSymMode(true)"); p.wait_for_timeout(400)
        R['switched_on'] = p.evaluate("tqi.state.symMem")
        # BTC: VWAP + SFP
        p.evaluate("tqi.addIndicator('vwap'); tqi.addIndicator('sfp')"); p.wait_for_timeout(800)
        R['btc'] = p.evaluate(SET)
        # ETH zum ersten Mal: übernimmt den Coin-Satz, dann eigenen bauen (SFP weg, Key Levels dazu)
        R['eth_first'] = go('ETH')
        p.evaluate("tqi.removeIndicator(tqi.state.indicators.find(x => x.type === 'sfp').uid); tqi.addIndicator('keylevels')"); p.wait_for_timeout(800)
        R['eth_own'] = p.evaluate(SET)
        p.evaluate("tqi.setChartType('tpo')"); p.wait_for_timeout(2500)   # ETH als TPO-Chart
        R['btc_back'] = go('BTC')
        R['ct_btc'] = p.evaluate("tqi.state.chartType + ' ' + tqi.state.tf")
        R['eth_back'] = go('ETH')
        R['ct_eth'] = p.evaluate("tqi.state.chartType + ' ' + tqi.state.tf")
        p.screenshot(path=os.path.join(OUT, 'v19_00_eth_tpo.png'))
        R['hype_first'] = go('HYPE')
        R['saved_keys'] = sorted(p.evaluate("Object.keys(JSON.parse(localStorage.getItem('tqi-charts:v1')).perSym || {})"))
        p.screenshot(path=os.path.join(OUT, 'v19_01_hype.png'))

        # NQ über ATAS (andere Art): ohne gemerkten Satz die NQ-Vorlage, zurück zu BTC wieder der BTC-Satz (ohne NQ-Daten zu laden)
        p.evaluate("tqi.setSymbol('BTC')"); p.wait_for_timeout(2500)
        R['nq_swap'] = p.evaluate("""() => { const a = tqi, s = a.state;
            a._swapSymbolSet('NQ', 'atas-cme'); const nq = { tpl: s.template, set: s.indicators.map(x => x.type).sort().join(',') };
            s.base = 'NQ'; s.market = 'atas-cme';
            a.state.indicators = a.state.indicators.filter(x => x.type === 'vwap');   // NQ: nur das Wichtigste
            a._swapSymbolSet('BTC', 'binance-perp'); const btc = { tpl: s.template, set: s.indicators.map(x => x.type).sort().join(',') };
            s.base = 'BTC'; s.market = 'binance-perp';
            a._swapSymbolSet('NQ', 'atas-cme'); const nq2 = s.indicators.map(x => x.type).sort().join(',');
            s.base = 'NQ'; s.market = 'atas-cme';
            a._swapSymbolSet('BTC', 'binance-perp'); s.base = 'BTC'; s.market = 'binance-perp';
            return { nq, btc, nq2, keys: Object.keys(s.perSym).sort() }; }""")
        p.evaluate("tqi.loadSymbol()"); p.wait_for_timeout(2500)

        # Schalter im Vorlagen-Menü: aus → alle Symbole teilen wieder einen Satz
        p.click('#tplBtn'); p.wait_for_timeout(400)
        p.screenshot(path=os.path.join(OUT, 'v19_02_vorlagen_menue.png'))
        p.click('.pop [data-act="symmem"]'); p.wait_for_timeout(600)
        R['off'] = p.evaluate("tqi.state.symMem")
        before = p.evaluate(SET)
        R['off_eth'] = go('ETH') == before
        p.click('#tplBtn'); p.wait_for_timeout(400); p.click('.pop [data-act="symmem"]'); p.wait_for_timeout(600)
        R['on_again'] = p.evaluate("tqi.state.symMem")

        # Neu laden: Stand bleibt
        p.reload(); p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=20000); p.wait_for_timeout(1500)
        R['after_reload'] = {'base': p.evaluate('tqi.state.base'), 'set': p.evaluate(SET), 'symMem': p.evaluate('tqi.state.symMem')}
        R['btc_after_reload'] = go('BTC')
        R['version'] = p.evaluate("document.querySelector('script') && (window.APPV || '')") or ''

        browser.close()
    srv.shutdown()
    exp = {
        'default_shared': R['default_on'] is False and R['switched_on'] is True,
        'btc': R['btc'] == 'sfp,vwap',
        'eth_first': R['eth_first'] == 'sfp,vwap',
        'eth_own': R['eth_own'] == 'keylevels,vwap',
        'btc_back': R['btc_back'] == 'sfp,vwap',
        'eth_back': R['eth_back'] == 'keylevels,vwap',
        'charttype': R['ct_btc'] == 'candles 15m' and R['ct_eth'] == 'tpo 30m',
        'hype_first': R['hype_first'] == 'keylevels,vwap',
        'saved': R['saved_keys'] == ['coin:BTC', 'coin:ETH'] or R['saved_keys'] == ['coin:BTC', 'coin:ETH', 'coin:HYPE'],
        'nq_template': R['nq_swap']['nq']['tpl'] == 'nq' and 'options' in R['nq_swap']['nq']['set'],
        'nq_back_btc': R['nq_swap']['btc']['set'] == 'sfp,vwap',
        'nq_remembered': R['nq_swap']['nq2'] == 'vwap',
        'off': R['off'] is False and R['off_eth'] is True,
        'on_again': R['on_again'] is True,
        'reload': R['after_reload']['symMem'] is True and R['after_reload']['base'] == 'ETH',
        'btc_after_reload': R['btc_after_reload'] == 'sfp,vwap',
        'no_errors': not errors,
    }
    print(json.dumps(R, indent=1, ensure_ascii=False))
    print(json.dumps(exp, indent=1))
    if errors: print('FEHLER:', *errors[:10], sep='\n  ')
    sys.exit(0 if all(exp.values()) else 1)


if __name__ == '__main__':
    main()
