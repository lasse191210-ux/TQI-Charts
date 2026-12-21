# Tests für Version 1.9.6, Teil 3: Footprint beim Reinzoomen, Orderflow-Feld (Tape + Orderbuch), Layout „Coin-Orderflow“
#  - Footprint kommt von allein, sobald die Kerzen breit genug sind (ohne Indikator in der Liste), geht beim Herauszoomen
#    wieder weg, lädt die Trades nur dann; abschaltbar; nicht im Linienchart
#  - Orderflow-Feld: Tape füllt sich live, gleiche Zeit + Seite = eine Order, Filter „ab … $“, Orderbuch mit Stufen,
#    Umschalter Tape / Buch, Coin-Wechsel per Nachricht
#  - Layout „Coin-Orderflow“: Chart · Tape + Orderbuch · Footprint-Chart (1 Min., hineingezoomt); die rechten Felder
#    folgen dem Coin des großen Charts, auch wenn „Symbol koppeln“ aus ist
# Aufruf: python3 test/v196c.py  → Screenshots in test/out/v196c_*.png
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, route_handler
from v16 import FAKE_WS, LAST
import v193b
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1}
MAIN = {**V, 'template': 'bild', 'theme': 'light', 'tf': '5m', 'rightOpen': False, 'market': 'binance-perp', 'base': 'BTC', 'symMem': False,
        'indicators': [{'uid': 'v1', 'type': 'vwap', 'visible': True, 's': {}}]}
PRESET = "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); localStorage.setItem('tqi-charts:v1', %s); }" % json.dumps(json.dumps(MAIN))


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
        ctx.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), route_handler)
        ctx.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
        ctx.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
        ctx.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), v193b.other)
        log = lambda tag: (lambda m: errors.append(f'[{tag}] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        # ---------- 1) Footprint beim Reinzoomen
        p = ctx.new_page(); p.on('console', log('chart')); p.on('pageerror', lambda e: errors.append(f'[pageerror chart] {e}'))
        p.goto(URL); p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=30000); p.wait_for_timeout(2500)
        ST = "({ auto: !!tqi._fpAuto, fp: !!tqi.bt.fp, sc: tqi.overlay.scene.footprints.length, bars: tqi.overlay.scene.footprints[0]?.bars.length || 0, sp: tqi.chart.timeScale().options().barSpacing })"
        R['fp_weit'] = p.evaluate(ST)
        need(not R['fp_weit']['auto'] and not R['fp_weit']['fp'] and R['fp_weit']['sc'] == 0, 'Footprint ist schon herausgezoomt an: ' + str(R['fp_weit']))
        p.evaluate("tqi.chart.timeScale().applyOptions({ barSpacing: 64 })")
        p.wait_for_function("tqi._fpAuto === true && !!tqi.bt.fp", timeout=8000)
        p.wait_for_function("(tqi.overlay.scene.footprints[0]?.bars.length || 0) > 0", timeout=25000)
        R['fp_nah'] = p.evaluate(ST)
        R['fp_liste'] = p.evaluate("tqi.state.indicators.map(i => i.type)")
        need(R['fp_nah']['sc'] == 1 and R['fp_liste'] == ['vwap'], 'Footprint beim Reinzoomen fehlt oder steht in der Indikator-Liste: ' + str(R['fp_nah']) + str(R['fp_liste']))
        p.wait_for_timeout(600); p.screenshot(path=os.path.join(OUT, 'v196c_01_footprint_zoom.png'))
        p.evaluate("tqi.chart.timeScale().applyOptions({ barSpacing: 8 })"); p.wait_for_timeout(900)
        R['fp_wieder_weit'] = p.evaluate(ST)
        need(not R['fp_wieder_weit']['auto'] and not R['fp_wieder_weit']['fp'] and R['fp_wieder_weit']['sc'] == 0, 'Footprint bleibt nach dem Herauszoomen an: ' + str(R['fp_wieder_weit']))
        p.evaluate("tqi.state.fpAuto = false; tqi.chart.timeScale().applyOptions({ barSpacing: 64 })"); p.wait_for_timeout(900)
        need(not p.evaluate("tqi._fpAuto") and p.evaluate("tqi.overlay.scene.footprints.length") == 0, 'Abgeschaltet, aber der Footprint kommt trotzdem')
        p.evaluate("tqi.state.fpAuto = true; tqi.setChartType('line')"); p.wait_for_timeout(900)
        need(not p.evaluate("tqi.fpAutoOn()"), 'Footprint auch im Linienchart')
        p.evaluate("tqi.setChartType('candles')"); p.wait_for_timeout(600)
        # sichtbarer Footprint-Indikator in der Liste: der zeichnet, der automatische hält sich raus
        p.evaluate("tqi.addIndicator('footprint')"); p.wait_for_timeout(1200)
        R['fp_mit_indikator'] = p.evaluate("({ auto: tqi.fpAutoOn(), sc: tqi.overlay.scene.footprints.length })")
        need(R['fp_mit_indikator'] == {'auto': False, 'sc': 1}, 'Mit Footprint-Indikator doppelt oder gar nicht: ' + str(R['fp_mit_indikator']))
        p.evaluate("tqi.removeIndicator(tqi.state.indicators.find(i => i.type === 'footprint').uid); tqi.chart.timeScale().applyOptions({ barSpacing: 8 })"); p.wait_for_timeout(600)
        p.close()
        # ---------- 2) Orderflow-Feld allein
        f = ctx.new_page(); f.on('console', log('flow')); f.on('pageerror', lambda e: errors.append(f'[pageerror flow] {e}'))
        f.set_viewport_size({'width': 620, 'height': 700})
        f.goto(URL + '?view=flow&m=binance-perp&b=BTC')
        f.wait_for_function("window.tqiFlow && document.querySelectorAll('#fvTape .tp-row').length > 8 && document.querySelectorAll('#fvDom .dm-row').length > 10", timeout=30000)
        f.wait_for_timeout(1500)
        R['feld'] = f.evaluate("({ sym: document.getElementById('fvSym').innerText.replace(/\\n/g, ' '), stat: document.getElementById('fvStat').innerText.trim(), tape: document.querySelectorAll('#fvTape .tp-row').length, ask: document.querySelectorAll('#fvDom .dm-row.ask').length, bid: document.querySelectorAll('#fvDom .dm-row.bid').length, rate: document.getElementById('fvRate').textContent })")
        need('BTCUSDT.P' in R['feld']['sym'] and R['feld']['stat'] == 'Live' and R['feld']['ask'] >= 8 and R['feld']['ask'] == R['feld']['bid'] and '/Min.' in R['feld']['rate'], 'Orderflow-Feld falsch: ' + str(R['feld']))
        asks = f.evaluate("[...document.querySelectorAll('#fvDom .dm-row.ask span:first-of-type')].map(x => parseFloat(x.textContent.replace(/\\./g, '').replace(',', '.')))")
        bids = f.evaluate("[...document.querySelectorAll('#fvDom .dm-row.bid span:first-of-type')].map(x => parseFloat(x.textContent.replace(/\\./g, '').replace(',', '.')))")
        need(len(asks) >= 8 and asks == sorted(asks, reverse=True) and bids == sorted(bids, reverse=True), 'Orderbuch nicht sortiert (Preise von oben nach unten fallend): ' + str([asks[:3], bids[:3]]))
        # gleiche Zeit + Seite = eine Order; Filter
        R['zusammen'] = f.evaluate("(() => { const F = tqiFlow, t = Date.now() + 5000, n0 = F.state.rows.length; F.push({ t, p: 100000, q: 10, buy: true }); F.push({ t, p: 100001, q: 40, buy: true }); F.push({ t, p: 100001, q: 1, buy: false }); const a = F.state.rows.at(-2), b = F.state.rows.at(-1); return [F.state.rows.length - n0, a.n, Math.round(a.usd), a.p, b.n, b.buy]; })()")
        need(R['zusammen'] == [2, 2, 5000040, 100001, 1, False], 'Zusammenfassen gleicher Zeit + Seite falsch: ' + str(R['zusammen']))
        f.evaluate("tqiFlow.drawTape()")
        R['gross_order'] = f.evaluate("[document.querySelector('#fvTape .tp-row:nth-child(2)').className, document.querySelector('#fvTape .tp-row:nth-child(2)').innerText.replace(/\\s+/g, ' ')]")
        need('big' in R['gross_order'][0] and 'up' in R['gross_order'][0] and '5,0 M' in R['gross_order'][1], 'Große Order nicht hervorgehoben: ' + str(R['gross_order']))
        f.fill('#fvMin', '250000'); f.dispatch_event('#fvMin', 'change'); f.wait_for_timeout(500)
        R['filter'] = f.evaluate("[document.querySelectorAll('#fvTape .tp-row').length, JSON.parse(localStorage.getItem('tqi-charts:flow')).min]")
        need(1 <= R['filter'][0] <= 60 and R['filter'][1] == 250000, 'Filter „ab … $“ falsch: ' + str(R['filter']))
        f.fill('#fvMin', '0'); f.dispatch_event('#fvMin', 'change')
        f.click('#fvShow [data-v="tape"]'); f.wait_for_timeout(300)
        need(f.evaluate("getComputedStyle(document.getElementById('fvDomCol')).display") == 'none', 'Umschalter „Tape“ blendet das Orderbuch nicht aus')
        f.click('#fvShow [data-v="both"]'); f.wait_for_timeout(300)
        f.screenshot(path=os.path.join(OUT, 'v196c_02_feld.png'))
        f.evaluate("window.postMessage({ type: 'tqi-sym', base: 'ETH', market: 'binance-perp' }, location.origin)"); f.wait_for_timeout(800)
        R['feld_eth'] = f.evaluate("[document.getElementById('fvSym').innerText.replace(/\\n/g, ' '), tqiFlow.state.base]")
        need('ETHUSDT.P' in R['feld_eth'][0] and R['feld_eth'][1] == 'ETH', 'Coin-Wechsel per Nachricht falsch: ' + str(R['feld_eth']))
        f.close()
        # ---------- 3) Layout „Coin-Orderflow“
        h = ctx.new_page(); h.on('console', log('layout')); h.on('pageerror', lambda e: errors.append(f'[pageerror layout] {e}'))
        h.goto(URL + '?multi=cf'); h.wait_for_timeout(2000)
        fr = h.frames[1:]
        R['zellen'] = [re.sub(r'^.*index\.html', '', x.url) for x in fr]
        need(len(fr) == 3 and 'slot=1&' in fr[0].url and 'view=flow' in fr[1].url and 'slot=8' in fr[2].url and 'tpl=atasfp' in fr[2].url, 'Zellen des Layouts falsch: ' + str(R['zellen']))
        fr[0].wait_for_function('window.tqi && tqi.bars.length > 50', timeout=30000); fr[2].wait_for_function('window.tqi && tqi.bars.length > 50', timeout=30000)
        fr[1].wait_for_function("window.tqiFlow && document.querySelectorAll('#fvTape .tp-row').length > 3", timeout=30000)
        h.wait_for_timeout(2500)
        R['fp_zelle'] = fr[2].evaluate("({ tpl: tqi.state.template, tf: tqi.state.tf, base: tqi.state.base, market: tqi.state.market, first: tqi.state.indicators[0]?.type, sp: tqi.chart.timeScale().options().barSpacing, theme: tqi.state.theme })")
        need(R['fp_zelle'] == {'tpl': 'atasfp', 'tf': '1m', 'base': 'BTC', 'market': 'binance-perp', 'first': 'footprint', 'sp': 64, 'theme': 'light'}, 'Footprint-Zelle falsch: ' + str(R['fp_zelle']))
        fr[2].wait_for_function("(tqi.overlay.scene.footprints[0]?.bars.length || 0) > 0", timeout=30000)
        need(h.evaluate("JSON.parse(localStorage.getItem('tqi-charts:multi')).sym") is False, '„Symbol koppeln“ sollte für diesen Test aus sein')
        h.wait_for_timeout(1000); h.screenshot(path=os.path.join(OUT, 'v196c_03_layout.png'))
        fr[0].evaluate("tqi.setSymbol('ETH')"); fr[0].wait_for_function("tqi.state.base === 'ETH'", timeout=15000)
        fr[2].wait_for_function("tqi.state.base === 'ETH' && tqi.bars.length > 50", timeout=20000)
        fr[1].wait_for_function("tqiFlow.state.base === 'ETH'", timeout=10000)
        R['folgt'] = [fr[1].evaluate("tqiFlow.state.base + '@' + tqiFlow.state.market"), fr[2].evaluate("tqi.state.base + '@' + tqi.state.market + ' ' + tqi.state.tf + ' ' + tqi.state.template")]
        need(R['folgt'] == ['ETH@binance-perp', 'ETH@binance-perp 1m atasfp'], 'Felder folgen dem großen Chart nicht: ' + str(R['folgt']))
        # der große Chart behält seine Vorlage (Indikatoren hängen an der Vorlage, nicht an der Zelle)
        R['gross'] = [fr[0].evaluate("tqi.state.template"), fr[0].evaluate("tqi.state.indicators.map(i => i.type)")]
        need(R['gross'] == ['bild', ['vwap']], 'Großer Chart hat die Vorlage der Footprint-Zelle übernommen: ' + str(R['gross']))
        # Wechsel im Footprint-Feld ändert den großen Chart nicht
        fr[2].evaluate("tqi.setSymbol('SOL')"); h.wait_for_timeout(1500)
        need(fr[0].evaluate("tqi.state.base") == 'ETH', 'Coin-Wechsel im Footprint-Feld hat den großen Chart umgestellt')
        # Seiten tauschen: großer Chart rechts, die zwei Felder links; bleibt nach dem Neuladen
        box = lambda i: h.evaluate("(i) => { const r = document.querySelectorAll('.mh-cell')[i].getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; }", i)
        R['seiten_vorher'] = [box(0), box(1), box(2)]
        h.click('#mhFlip'); h.wait_for_timeout(500)
        R['seiten_getauscht'] = [box(0), box(1), box(2)]
        a0, a1, a2 = R['seiten_getauscht']
        need(R['seiten_vorher'][0][0] == 0 and a0[0] > a1[0] and a1[0] == 0 and a2[0] == 0 and a2[1] > a1[1] and a0[2] > a1[2] and a0[0] + a0[2] == 1600, 'Seiten tauschen falsch: ' + str(R['seiten_getauscht']))
        need(h.evaluate("JSON.parse(localStorage.getItem('tqi-charts:multi')).flip") is True, 'Seiten tauschen wird nicht gespeichert')
        h.wait_for_timeout(800); h.screenshot(path=os.path.join(OUT, 'v196c_04_layout_getauscht.png'))
        h.click('#mhFlip'); h.wait_for_timeout(300)
        need([box(0), box(1), box(2)] == R['seiten_vorher'], 'Zurücktauschen stellt die alte Anordnung nicht wieder her')
        # Layout-Menü zeigt das neue Layout
        R['layout_knopf'] = h.evaluate("document.querySelector('[data-lay=\"cf\"]')?.title")
        need(R['layout_knopf'] and R['layout_knopf'].startswith('Coin-Orderflow'), 'Knopf für das Layout fehlt')
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]
    R['probleme'] = bad
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str)[:6000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
