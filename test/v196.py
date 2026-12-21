# Tests für Version 1.9.6, Teil 1: Indikatoren überall gleich
#  - Umzug: „Eigene Indikatoren je Symbol“ einmal aus, der Stand des Haupt-Charts wird die gemeinsame Liste der Vorlage
#  - gleicher Satz bei jedem Symbol (dazu / weg bleibt beim Wechsel), nach Neuladen noch da
#  - 4er-Layout: eine Zelle mit altem eigenem Stand übernimmt die gemeinsame Liste; dazu, weg, aus-/einblenden und
#    Einstellungen in einer Zelle gelten live in allen Zellen
#  - Vorlagen: andere Vorlage in einer Zelle ändert die anderen nicht; ihre Liste ist überall dieselbe
#  - Schalter zurück auf „je Symbol“ gilt für alle Zellen; wieder an: die Zelle, in der umgeschaltet wird, gibt die Liste vor
#  - neues Fenster (Slot 10) startet mit der gemeinsamen Liste
# Aufruf: python3 test/v196.py  → Screenshots in test/out/v196_*.png
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, route_handler
from v16 import FAKE_WS, LAST
import v193b
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1}
MAIN = {**V, 'template': 'bild', 'theme': 'light', 'tf': '1h', 'rightOpen': False, 'market': 'bybit-perp', 'base': 'BTC', 'symMem': True,
        'indicators': [{'uid': 'v1', 'type': 'vwap', 'visible': True, 's': {}}, {'uid': 'k1', 'type': 'keylevels', 'visible': True, 's': {}},
                       {'uid': 'p1', 'type': 'pvwap', 'visible': True, 's': {}}],
        'tplState': {'keylevels': [{'uid': 'kk', 'type': 'keylevels', 'visible': True, 's': {}}, {'uid': 'kv', 'type': 'vwap', 'visible': True, 's': {}}]},
        'perSym': {'coin:ETH': {'tpl': 'bild', 'ind': [{'uid': 'e1', 'type': 'rsi', 'visible': True, 's': {}}], 'ct': 'candles', 'k': 'coin', 't': 5}}}
# Zelle 2 hat aus 1.9.5 einen eigenen, anderen Stand
CELL2 = {**V, 'template': 'bild', 'theme': 'light', 'tf': '4h', 'rightOpen': False, 'market': 'bybit-perp', 'base': 'SOL', 'symMem': True,
         'indicators': [{'uid': 'z1', 'type': 'macd', 'visible': True, 's': {}}]}
PRESET = "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); localStorage.setItem('tqi-charts:v1', %s); localStorage.setItem('tqi-charts:v1:s2', %s); }" % (
    json.dumps(json.dumps(MAIN)), json.dumps(json.dumps(CELL2)))
T = "tqi.state.indicators.map(i => i.type + (i.visible ? '' : '-'))"


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    def need(ok, msg):
        if not ok: bad.append(msg)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        ctx = browser.new_context(viewport={'width': 1440, 'height': 860}, locale='de-DE', timezone_id='Europe/Berlin')
        ctx.add_init_script(FAKE_WS.replace('%LAST%', str(LAST)))
        ctx.add_init_script(PRESET)
        ctx.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), route_handler)
        ctx.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
        ctx.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
        ctx.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), v193b.other)
        log = lambda tag: (lambda m: errors.append(f'[{tag}] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        p = ctx.new_page()
        p.on('console', log('main')); p.on('pageerror', lambda e: errors.append(f'[pageerror] {e}'))
        ready = lambda f, n=100: f.wait_for_function(f'window.tqi && tqi.bars.length > {n}', timeout=30000)
        p.goto(URL); ready(p); p.wait_for_timeout(1500)
        # ---------- 1) Umzug
        R['umzug'] = p.evaluate("({ symMem: tqi.state.symMem, shareV: tqi.state.shareV, list: %s, shared: Object.keys(JSON.parse(localStorage.getItem('tqi-charts:tpl-shared') || '{}')) })" % T)
        need(R['umzug']['symMem'] is False and R['umzug']['shareV'] == 1, 'Umzug: Schalter nicht aus')
        need(R['umzug']['list'] == ['vwap', 'keylevels', 'pvwap'] and 'bild' in R['umzug']['shared'], 'Umzug: Liste oder gemeinsamer Speicher falsch: ' + str(R['umzug']))
        # ---------- 2) gleicher Satz bei jedem Symbol
        sym = lambda f, b: (f.evaluate(f"tqi.setSymbol('{b}')"), f.wait_for_function(f"tqi.state.base === '{b}' && tqi.bars.length > 50", timeout=30000), f.wait_for_timeout(700))
        sym(p, 'ETH'); R['eth'] = p.evaluate(T)
        need(R['eth'] == ['vwap', 'keylevels', 'pvwap'], 'ETH zeigt einen anderen Satz: ' + str(R['eth']))
        p.evaluate("tqi.addIndicator('rsi')"); p.wait_for_timeout(500)
        sym(p, 'SOL'); R['sol'] = p.evaluate(T)
        p.evaluate("tqi.removeIndicator(tqi.state.indicators.find(i => i.type === 'vwap').uid)"); p.wait_for_timeout(500)
        sym(p, 'BTC'); R['btc'] = p.evaluate(T)
        need(R['sol'] == ['vwap', 'keylevels', 'pvwap', 'rsi'], 'RSI fehlt nach Symbolwechsel: ' + str(R['sol']))
        need(R['btc'] == ['keylevels', 'pvwap', 'rsi'], 'Entfernter VWAP ist bei BTC wieder da: ' + str(R['btc']))
        p.reload(); ready(p); p.wait_for_timeout(800)
        R['nach_neuladen'] = p.evaluate(T)
        need(R['nach_neuladen'] == ['keylevels', 'pvwap', 'rsi'], 'Nach Neuladen anderer Satz: ' + str(R['nach_neuladen']))
        p.screenshot(path=os.path.join(OUT, 'v196_01_ein_chart.png'))
        p.close()
        # ---------- 3) 4er-Layout
        h = ctx.new_page()
        h.on('pageerror', lambda e: errors.append(f'[pageerror multi] {e}')); h.on('console', log('multi'))
        h.goto(URL + '?multi=4'); h.wait_for_timeout(1500)
        fr = sorted([f for f in h.frames if 'slot=' in f.url], key=lambda f: int(re.search(r'slot=(\d+)', f.url).group(1)))
        for f in fr: ready(f, 50)
        h.wait_for_timeout(2500)
        lists = lambda: [f.evaluate(T) for f in fr]
        R['zellen_start'] = lists()
        need(all(l == ['keylevels', 'pvwap', 'rsi'] for l in R['zellen_start']), 'Zellen starten nicht mit der gemeinsamen Liste: ' + str(R['zellen_start']))
        need(fr[1].evaluate('tqi.state.symMem') is False and fr[1].evaluate('tqi.state.base') == 'SOL', 'Zelle 2: Schalter oder Symbol falsch')
        fr[0].evaluate("tqi.addIndicator('ma')"); h.wait_for_timeout(1500)
        R['nach_dazu'] = lists()
        need(all(l == ['keylevels', 'pvwap', 'rsi', 'ma'] for l in R['nach_dazu']), 'MA aus Zelle 1 kommt nicht überall an: ' + str(R['nach_dazu']))
        fr[2].evaluate("tqi.removeIndicator(tqi.state.indicators.find(i => i.type === 'rsi').uid)"); h.wait_for_timeout(1500)
        R['nach_weg'] = lists()
        need(all(l == ['keylevels', 'pvwap', 'ma'] for l in R['nach_weg']), 'RSI aus Zelle 3 entfernt, aber nicht überall weg: ' + str(R['nach_weg']))
        fr[1].evaluate("tqi.toggleIndicator(tqi.state.indicators.find(i => i.type === 'keylevels').uid)"); h.wait_for_timeout(1500)
        R['nach_ausblenden'] = lists()
        need(all(l == ['keylevels-', 'pvwap', 'ma'] for l in R['nach_ausblenden']), 'Ausblenden gilt nicht überall: ' + str(R['nach_ausblenden']))
        fr[3].evaluate("(() => { const q = tqi.state.indicators.find(i => i.type === 'pvwap'); tqi.updateIndicator(q.uid, {...q.s, color: '#0a0b0c'}); })()"); h.wait_for_timeout(1800)
        R['farbe'] = [f.evaluate("tqi.state.indicators.find(i => i.type === 'pvwap').s.color") for f in fr]
        need(all(c == '#0a0b0c' for c in R['farbe']), 'Einstellung gilt nicht überall: ' + str(R['farbe']))
        R['panes'] = [f.evaluate("[...tqi.panes.keys()].length") for f in fr]
        h.screenshot(path=os.path.join(OUT, 'v196_02_layout.png'))
        # ---------- 4) Vorlagen
        fr[1].evaluate("tqi.applyTemplate('keylevels')"); h.wait_for_timeout(1500)
        R['vorlage_zelle2'] = lists()
        need(R['vorlage_zelle2'][1] == ['keylevels', 'vwap'] and R['vorlage_zelle2'][0] == ['keylevels-', 'pvwap', 'ma'] and R['vorlage_zelle2'][3] == ['keylevels-', 'pvwap', 'ma'],
             'Vorlagenwechsel in Zelle 2 wirkt falsch: ' + str(R['vorlage_zelle2']))
        fr[1].evaluate("tqi.addIndicator('macd')"); h.wait_for_timeout(1500)
        fr[0].evaluate("tqi.applyTemplate('keylevels')"); h.wait_for_timeout(1200)
        R['vorlage_zelle1'] = fr[0].evaluate(T)
        need(R['vorlage_zelle1'] == ['keylevels', 'vwap', 'macd'], '„Nur Key Levels“ ist in Zelle 1 nicht dieselbe Liste: ' + str(R['vorlage_zelle1']))
        # Einstellung in „Nur Key Levels“ → gleicher Indikator in der Standard-Vorlage (andere Zellen) übernimmt sie
        fr[0].evaluate("(() => { const q = tqi.state.indicators.find(i => i.type === 'keylevels'); tqi.updateIndicator(q.uid, {...q.s, w52h: !q.s.w52h}); return q.s.w52h; })()"); h.wait_for_timeout(1800)
        fr[0].evaluate("tqi.applyTemplate('bild')"); fr[1].evaluate("tqi.applyTemplate('bild')"); h.wait_for_timeout(1800)
        R['zurueck'] = lists()
        need(all(l == ['keylevels-', 'pvwap', 'ma'] for l in R['zurueck']), 'Zurück zur Standard-Vorlage: Listen verschieden: ' + str(R['zurueck']))
        R['patch_ueber_vorlagen'] = [f.evaluate("tqi.state.indicators.find(i => i.type === 'keylevels').s.w52h") for f in fr]
        need(len(set(R['patch_ueber_vorlagen'])) == 1 and R['patch_ueber_vorlagen'][0] is True, 'Einstellung aus „Nur Key Levels“ kommt in der Standard-Vorlage nicht überall an: ' + str(R['patch_ueber_vorlagen']))
        # ---------- 5) Schalter
        fr[0].evaluate("tqi.setSymMode(true)"); h.wait_for_timeout(1200)
        R['schalter_an'] = [f.evaluate('tqi.state.symMem') for f in fr]
        need(all(v is True for v in R['schalter_an']), 'Schalter „je Symbol“ gilt nicht in allen Zellen: ' + str(R['schalter_an']))
        fr[0].evaluate("tqi.addIndicator('atr')"); h.wait_for_timeout(1500)
        R['je_symbol'] = lists()
        need(R['je_symbol'][0] == ['keylevels-', 'pvwap', 'ma', 'atr'] and all(l == ['keylevels-', 'pvwap', 'ma'] for l in R['je_symbol'][1:]), 'Je-Symbol-Modus: Listen falsch: ' + str(R['je_symbol']))
        fr[0].evaluate("tqi.setSymMode(false)"); h.wait_for_timeout(1800)
        R['wieder_gleich'] = lists()
        need(all(l == ['keylevels-', 'pvwap', 'ma', 'atr'] for l in R['wieder_gleich']) and all(f.evaluate('tqi.state.symMem') is False for f in fr), 'Wieder überall gleich: Listen falsch: ' + str(R['wieder_gleich']))
        # Menü-Zeile
        fr[0].evaluate("tqi.ui.openTemplateSheet()"); h.wait_for_timeout(400)
        R['menue'] = fr[0].evaluate("document.querySelector('[data-act=\"symmem\"]').innerText.replace(/\\n+/g, ' | ')")
        need('Indikatoren überall gleich' in R['menue'] and 'an' in R['menue'], 'Menü-Zeile falsch: ' + R['menue'])
        fr[0].evaluate("tqi.ui.closeTopModal()")
        # Art-Wechsel (Coin ↔ NQ über ATAS): jede Art behält ihre Vorlage
        R['art'] = fr[3].evaluate("(() => { const a = tqi; const before = a.state.template; a._swapKindSet('atas-cme'); const fut = [a.state.template, a.state.indicators.length]; a.state.market = 'atas-cme';"
                                   " a._swapKindSet('bybit-perp'); a.state.market = 'bybit-perp'; a.afterIndicatorChange(true); return { before, fut, after: a.state.template, list: a.state.indicators.map(i => i.type) }; })()")
        need(R['art']['before'] == 'bild' and R['art']['after'] == 'bild' and R['art']['fut'][0] != 'bild' and R['art']['list'] == ['keylevels', 'pvwap', 'ma', 'atr'], 'Art-Wechsel falsch: ' + str(R['art']))
        h.close()
        # ---------- 6) neues Fenster
        w = ctx.new_page(); w.on('pageerror', lambda e: errors.append(f'[pageerror fenster] {e}')); w.on('console', log('fenster'))
        w.goto(URL + '?slot=10'); ready(w); w.wait_for_timeout(800)
        R['fenster'] = w.evaluate(T)
        need(R['fenster'] == ['keylevels-', 'pvwap', 'ma', 'atr'], 'Neues Fenster startet mit anderer Liste: ' + str(R['fenster']))
        w.close()
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]
    R['probleme'] = bad
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str)[:6000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
