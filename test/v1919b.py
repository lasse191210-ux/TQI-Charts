# Tests für Version 1.9.19, Teil 2: Einzeichnungen der MMT-Ansicht (TPO-Vorlage) erscheinen auch in den anderen Ansichten.
#  A) In der MMT-Ansicht gezeichnet → im Einzel-Chart zu sehen (nur zum Ansehen: nicht anklickbar), mit Preis an der Achse.
#  B) Umgekehrt: was im Einzel-Chart gezeichnet wird, kommt nicht in die MMT-Ansicht; der Speicher der MMT-Ansicht bleibt unverändert.
#  C) In den 4 Charts: alle vier Zellen zeigen die MMT-Einzeichnungen zusätzlich zu den eigenen; die MMT-Ansicht zeigt deren nicht.
#  D) Live: Wird in der MMT-Ansicht (anderes Fenster) gezeichnet, erscheint es im offenen Einzel-Chart ohne Neuladen.
#  E) Anderer Coin: dessen MMT-Einzeichnungen, nicht die von BTC. „Zeichnungen ausblenden“ blendet auch die aus der MMT-Ansicht aus.
#  F) Handy: dasselbe im Einzel-Chart.
# Aufruf: python3 test/v1919b.py  → Screenshots in test/out/v1919b_*.png
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, route_handler
from v16 import FAKE_WS, LAST
import v193b
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1}
MAIN = {**V, 'theme': 'light', 'rightOpen': False, 'market': 'binance-perp', 'base': 'BTC', 'symMem': False, 'tabsOn': False, 'template': 'bild', 'tf': '30m'}
MMT, OWN, MTF = 'tqi-charts:draw:s26:BTC', 'tqi-charts:draw:BTC', 'tqi-charts:draw:s25:BTC'
def preset(items):
    sets = ' '.join("localStorage.setItem(%s, %s);" % (json.dumps(k), json.dumps(json.dumps(v))) for k, v in items.items())
    return "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); %s }" % sets
ST = "(() => ({ tpl: tqi.state.template, own: tqi.drawings.items.map(x => x.id), ext: tqi.drawings.ext.map(x => x.id), key: tqi.drawings._key, extKey: tqi.drawings._extKey || null, sel: tqi.drawings.sel ? tqi.drawings.sel.id : null }))()"
AXIS = "tqi.drawings._axisViews.map(v => v.text())"
STORE = lambda k: "localStorage.getItem(%s)" % json.dumps(k)


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    def need(ok, msg):
        if not ok: bad.append(msg)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        def context(items, w=1600, h=900, mobile=False):
            c = browser.new_context(viewport={'width': w, 'height': h}, locale='de-DE', timezone_id='Europe/Berlin', is_mobile=mobile, has_touch=mobile, device_scale_factor=2 if mobile else 1)
            c.add_init_script(FAKE_WS.replace('%LAST%', str(LAST)))
            if items: c.add_init_script(preset(items))
            c.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), route_handler)
            c.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
            c.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
            c.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), v193b.other)
            return c
        log = lambda tag: (lambda m: errors.append(f'[{tag}] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        def page(ctx, tag, url=URL):
            p = ctx.new_page(); p.on('console', log(tag)); p.on('pageerror', lambda e: errors.append(f'[pageerror {tag}] {e}')); p.on('dialog', lambda d: d.accept())
            p.goto(url)
            return p
        def chart(p, tpl=None, n=100):
            p.wait_for_function("window.tqi && tqi.bars.length > %d && tqi.drawings._key != null" % n + (f" && tqi.state.template === '{tpl}'" if tpl else ''), timeout=40000)
        def tpl(p, key):
            p.evaluate(f"tqi.applyTemplate('{key}')"); chart(p, key); p.wait_for_timeout(1500)
        last = "tqi.bars[tqi.bars.length - 1].c"

        # ================================================================ A) in der MMT-Ansicht zeichnen → im Einzel-Chart sehen
        ctx = context({'tqi-charts:v1': MAIN}, 1600, 900)
        p = page(ctx, 'pc'); chart(p, 'bild'); p.wait_for_timeout(1200)
        own1 = p.evaluate(f"tqi.drawings.addAt('hline', {last} * 0.985).id"); p.keyboard.press('Escape'); p.wait_for_timeout(200)
        tpl(p, 'tpo')
        st = p.evaluate(ST); R['mmt_leer'] = st
        need(st['own'] == [] and st['ext'] == [] and st['extKey'] is None and st['key'] == MMT, 'MMT-Ansicht zeigt fremde Einzeichnungen oder hat einen falschen Speicher: ' + str(st))
        m1 = p.evaluate(f"tqi.drawings.addAt('hline', {last} * 1.012).id")
        m2 = p.evaluate(f"(() => {{ const b = tqi.bars, n = b.length; const it = {{ id: 'mmt-trend', type: 'trend', pts: [{{ t: b[n - 60].t, p: b[n - 60].l }}, {{ t: b[n - 8].t, p: b[n - 8].h }}], color: '#e91e63', width: 2 }}; tqi.drawings.items.push(it); tqi.drawings._changed(); return it.id; }})()")
        p.keyboard.press('Escape'); p.wait_for_timeout(300)
        mmt_store = p.evaluate(STORE(MMT)); price1 = p.evaluate("tqi.drawings.items.find(x => x.type === 'hline').pts[0].p")
        tpl(p, 'bild')
        st = p.evaluate(ST); R['einzel'] = st; ax = p.evaluate(AXIS)
        need(st['own'] == [own1] and st['ext'] == [m1, m2] and st['key'] == OWN and st['extKey'] == MMT, 'Einzel-Chart zeigt die MMT-Einzeichnungen nicht zusätzlich: ' + str(st))
        need(p.evaluate(f"tqi.fmt({price1})") in ax, 'Preis der MMT-Linie fehlt an der Achse: ' + str(ax))
        # nicht anklickbar: Klick auf die MMT-Linie wählt nichts aus, Klick auf die eigene Linie wählt sie aus
        box = p.evaluate("(() => { const r = tqi.ui.chartEl.getBoundingClientRect(); return [r.left, r.top]; })()")
        y_m = p.evaluate(f"tqi.drawings.pToY({price1})"); y_o = p.evaluate("tqi.drawings.pToY(tqi.drawings.items[0].pts[0].p)")
        p.mouse.click(box[0] + 500, box[1] + y_m); p.wait_for_timeout(250); sel_m = p.evaluate(ST)['sel']
        p.mouse.click(box[0] + 500, box[1] + y_o); p.wait_for_timeout(250); sel_o = p.evaluate(ST)['sel']
        R['klick'] = [sel_m, sel_o]
        need(sel_m is None and sel_o == own1, 'Klick: MMT-Linie darf nicht auswählbar sein, die eigene schon: ' + str(R['klick']))
        p.keyboard.press('Escape'); p.mouse.move(800, 880); p.wait_for_timeout(300)
        p.screenshot(path=os.path.join(OUT, 'v1919b_01_einzel_mit_mmt.png'))

        # ================================================================ B) umgekehrt kommt nichts in die MMT-Ansicht
        own2 = p.evaluate(f"tqi.drawings.addAt('hline', {last} * 0.97).id"); p.keyboard.press('Escape'); p.wait_for_timeout(300)
        need(p.evaluate(STORE(MMT)) == mmt_store, 'Zeichnen im Einzel-Chart hat den Speicher der MMT-Ansicht verändert')
        need(json.loads(p.evaluate(STORE(OWN)) or '[]') and [x['id'] for x in json.loads(p.evaluate(STORE(OWN)))] == [own1, own2], 'eigene Einzeichnungen falsch gespeichert')
        # „Alle Zeichnungen löschen“ im Einzel-Chart lässt die MMT-Einzeichnungen stehen
        tpl(p, 'tpo'); st = p.evaluate(ST); R['mmt_danach'] = st
        need(st['own'] == [m1, m2] and st['ext'] == [], 'MMT-Ansicht zeigt nicht genau die eigenen Einzeichnungen: ' + str(st))
        p.mouse.move(800, 880); p.wait_for_timeout(300); p.screenshot(path=os.path.join(OUT, 'v1919b_02_mmt_nur_eigene.png'))

        # ================================================================ E) Zeichnungen ausblenden / anderer Coin
        tpl(p, 'bild')
        p.evaluate("tqi.state.drawHide = true; tqi.drawings._changed(false)"); p.wait_for_timeout(200)
        need(p.evaluate(AXIS) == [], '„Zeichnungen ausblenden“ blendet die MMT-Einzeichnungen nicht aus: ' + str(p.evaluate(AXIS)))
        p.evaluate("tqi.state.drawHide = false; tqi.drawings._changed(false)")
        p.evaluate("localStorage.setItem('tqi-charts:draw:s26:ETH', JSON.stringify([{ id: 'eth-mmt', type: 'hline', pts: [{ t: tqi.bars[10].t, p: tqi.bars[10].c }, { t: tqi.bars[10].t, p: tqi.bars[10].c }], color: '#2962ff', width: 1 }]))")
        p.evaluate("tqi.setSymbol ? tqi.setSymbol('ETH') : tqi.setBase('ETH')"); p.wait_for_function("tqi.state.base === 'ETH' && tqi.bars.length > 100", timeout=30000); p.wait_for_timeout(1200)
        st = p.evaluate(ST); R['eth'] = st
        need(st['ext'] == ['eth-mmt'] and st['own'] == [] and st['extKey'] == 'tqi-charts:draw:s26:ETH', 'anderer Coin: falsche MMT-Einzeichnungen: ' + str(st))
        p.evaluate("tqi.setSymbol ? tqi.setSymbol('BTC') : tqi.setBase('BTC')"); p.wait_for_function("tqi.state.base === 'BTC' && tqi.bars.length > 100", timeout=30000); p.wait_for_timeout(1000)
        need(p.evaluate(ST)['ext'] == [m1, m2], 'zurück auf BTC: MMT-Einzeichnungen fehlen')

        # ================================================================ D) live: in einem zweiten Fenster in der MMT-Ansicht zeichnen
        q = page(ctx, 'pc2', URL); chart(q, 'bild'); q.wait_for_timeout(800)
        p.evaluate("tqi.applyTemplate('tpo')"); chart(p, 'tpo'); p.wait_for_timeout(1000)
        m3 = p.evaluate(f"tqi.drawings.addAt('hline', {last} * 1.02).id"); p.wait_for_timeout(1200)
        R['live'] = q.evaluate(ST)['ext']
        need(R['live'] == [m1, m2, m3], 'offener Einzel-Chart übernimmt eine neue MMT-Einzeichnung nicht ohne Neuladen: ' + str(R['live']))
        q.close()

        # ================================================================ C) 4 Charts
        p.goto(URL + '?multi=mtf'); p.wait_for_timeout(1500)
        cells = p.frames[1:]
        for f in cells: f.wait_for_function("window.tqi && tqi.bars.length > 60 && tqi.drawings._key != null", timeout=40000)
        p.wait_for_timeout(2500)
        mt1 = cells[0].evaluate(f"tqi.drawings.addAt('hline', {last} * 0.99).id"); p.wait_for_timeout(1500)
        R['vier'] = [f.evaluate(ST) for f in cells]
        need(len(cells) == 4 and all(x['ext'] == [m1, m2, m3] and x['own'] == [mt1] and x['key'] == MTF for x in R['vier']), '4 Charts: MMT-Einzeichnungen fehlen in einer Zelle oder eigene falsch: ' + str([(x['own'], x['ext'], x['key']) for x in R['vier']]))
        need(json.loads(p.evaluate(STORE(MMT))) and [x['id'] for x in json.loads(p.evaluate(STORE(MMT)))] == [m1, m2, m3], '4 Charts haben den Speicher der MMT-Ansicht verändert')
        p.mouse.move(800, 890); p.wait_for_timeout(400); p.screenshot(path=os.path.join(OUT, 'v1919b_03_vier_charts_mit_mmt.png'))
        ctx.close()

        # ================================================================ F) Handy
        ctx = context({'tqi-charts:v1': MAIN, MMT: json.loads(mmt_store)}, 390, 844, True)
        m = page(ctx, 'handy'); chart(m, 'bild'); m.wait_for_timeout(2000)
        R['handy'] = m.evaluate(ST)
        need(R['handy']['ext'] == [m1, m2] and R['handy']['own'] == [], 'Handy: MMT-Einzeichnungen fehlen im Einzel-Chart: ' + str(R['handy']))
        m.screenshot(path=os.path.join(OUT, 'v1919b_04_handy.png'))
        ctx.close()
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]; R['probleme'] = bad
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str)[:5000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
