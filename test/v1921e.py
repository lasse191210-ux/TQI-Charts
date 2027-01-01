# Tests für Version 1.9.21, Teil 5: Sterne an den Zeichenwerkzeugen (Favoriten wie bei TradingView)
#  A) Ohne Stern gibt es keine Leiste; in der Zeichenleiste steht der Stern-Knopf.
#  B) Stern im Menü einer Gruppe: das Werkzeug erscheint in der Favoriten-Leiste im Chart (links), das Menü bleibt offen.
#  C) Menü „Favoriten“: alle Werkzeuge mit Stern; mehrere markieren → Reihenfolge wie markiert.
#  D) Klick in der Leiste wählt das Werkzeug (noch einmal: zurück zum Kreuz); damit lässt sich zeichnen.
#  E) Seite: links · rechts (vor der Preisskala) · aus.
#  F) Stern entfernen; ohne Sterne verschwindet die Leiste. G) Bleibt nach dem Neuladen, gilt für alle Fenster, wird abgeglichen.
#  H) Handy: keine Leiste.
# Aufruf: python3 test/v1921e.py  → Screenshots in test/out/v1921e_*.png
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, route_handler, ROOT
from v16 import FAKE_WS, LAST
import v193b
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1, 'mainMkV': 1}
MAIN = {**V, 'theme': 'light', 'rightOpen': False, 'market': 'binance-perp', 'base': 'BTC', 'symMem': False, 'tabsOn': False, 'template': 'leer', 'tf': '1h', 'fpAuto': False}
def preset(items):
    sets = ' '.join("localStorage.setItem(%s, %s);" % (json.dumps(k), json.dumps(json.dumps(v))) for k, v in items.items())
    return "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); %s }" % sets
BAR = """(() => { const b = document.getElementById('favbar'), r = b.getBoundingClientRect(), w = document.getElementById('chartwrap').getBoundingClientRect(); let ps = 0; try { ps = tqi.chart.priceScale('right').width(); } catch (e) {}
  return { shown: !b.hidden && getComputedStyle(b).display !== 'none', cls: b.className, tools: [...b.querySelectorAll('[data-ftool]')].map(x => x.dataset.ftool + (x.classList.contains('on') ? '*' : '')),
    box: [Math.round(r.left - w.left), Math.round(w.right - r.right), Math.round(r.top - w.top), Math.round(r.height)], ps: Math.round(ps), wrap: [Math.round(w.width), Math.round(w.height)], store: JSON.parse(localStorage.getItem('tqi-charts:tool-fav') || 'null'),
    star: document.querySelector('#tools [data-tt="fav"]') ? document.querySelector('#tools [data-tt="fav"]').classList.contains('fav-on') : null }; })()"""
MENU = "[...document.querySelectorAll('.pop .menu.toolgrp .mi[data-t]')].map(x => x.dataset.t + (x.querySelector('.star.on') ? '*' : ''))"


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    def need(ok, msg):
        if not ok: bad.append(msg)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        def context(w=1600, h=900, mobile=False):
            c = browser.new_context(viewport={'width': w, 'height': h}, locale='de-DE', timezone_id='Europe/Berlin', is_mobile=mobile, has_touch=mobile, device_scale_factor=2 if mobile else 1)
            c.add_init_script(FAKE_WS.replace('%LAST%', str(LAST)))
            c.add_init_script(preset({'tqi-charts:v1': MAIN}))
            c.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), route_handler)
            c.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
            c.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
            c.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), v193b.other)
            return c
        log = lambda tag: (lambda m: errors.append(f'[{tag}] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        ctx = context()
        p = ctx.new_page(); p.on('console', log('pc')); p.on('pageerror', lambda e: errors.append(f'[pageerror] {e}')); p.on('dialog', lambda d: d.accept())
        p.goto(URL); p.wait_for_function("window.tqi && tqi.bars.length > 100 && tqi.drawings._key != null", timeout=40000); p.wait_for_timeout(800)

        # ================================================================ A) ohne Stern
        b = p.evaluate(BAR); R['start'] = b
        need(not b['shown'] and b['store'] is None and b['star'] is False, 'Ohne Stern sollte es keine Leiste geben: ' + str(b))
        # ================================================================ B) Stern im Menü der Gruppe (Trendlinie, Strahl, Kanal, Pfeil)
        p.hover('#tools .tg:nth-child(2)'); p.click('#tools [data-grp="1"]'); p.wait_for_timeout(300)
        R['gruppe'] = p.evaluate(MENU)
        need(R['gruppe'] == ['trend', 'ray', 'channel', 'arrow'], 'Menü der Gruppe falsch: ' + str(R['gruppe']))
        p.click('.pop .mi[data-t="ray"] .star'); p.wait_for_timeout(300)
        b = p.evaluate(BAR); R['ein_stern'] = [b['shown'], b['cls'], b['tools'], b['store'], p.evaluate(MENU), b['star']]
        need(b['shown'] and b['cls'] == 'favbar fav-l' and b['tools'] == ['ray'] and b['store'] == {'list': ['ray'], 'side': 'left'} and p.evaluate(MENU) == ['trend', 'ray*', 'channel', 'arrow'] and b['star'] is True, 'Stern im Menü der Gruppe wirkt nicht (oder das Menü schließt): ' + str(R['ein_stern']))
        need(p.evaluate("tqi.drawings.tool") == 'cursor', 'Der Klick auf den Stern hat das Werkzeug gewählt (sollte nur markieren)')
        p.keyboard.press('Escape'); p.mouse.click(800, 500); p.wait_for_timeout(200)
        # ================================================================ C) Menü „Favoriten“
        p.click('#tools [data-tt="fav"]'); p.wait_for_timeout(300)
        allm = p.evaluate(MENU); R['favoriten_menue'] = allm
        need(len(allm) == 20 and 'ray*' in allm and 'cursor' not in [x.strip('*') for x in allm], 'Menü „Favoriten“ zeigt nicht alle Werkzeuge: ' + str(allm))
        p.click('.pop .mi[data-t="hline"] .star'); p.wait_for_timeout(150); p.click('.pop .mi[data-t="rect"] .star'); p.wait_for_timeout(150); p.click('.pop .mi[data-t="alert"] .star'); p.wait_for_timeout(300)
        b = p.evaluate(BAR); R['vier'] = [b['tools'], b['box'], b['wrap']]
        need(b['tools'] == ['ray', 'hline', 'rect', 'alert'] and b['box'][0] <= 12 and b['box'][2] > 100 and b['box'][2] + b['box'][3] < b['wrap'][1] - 100, 'Leiste mit vier Werkzeugen: Reihenfolge oder Platz (links, mittig) falsch: ' + str(R['vier']))
        p.screenshot(path=os.path.join(OUT, 'v1921e_01_favoriten_menue.png'))
        # ================================================================ E) Seite
        p.click('.pop [data-side="right"]'); p.wait_for_timeout(300)
        b = p.evaluate(BAR); R['rechts'] = [b['cls'], b['box'], b['ps']]
        need(b['cls'] == 'favbar fav-r' and b['shown'] and b['store']['side'] == 'right' and abs(b['box'][1] - (b['ps'] + 8)) <= 2, 'Leiste rechts steht nicht vor der Preisskala: ' + str(R['rechts']))
        p.click('.pop [data-side="off"]'); p.wait_for_timeout(300)
        need(not p.evaluate(BAR)['shown'], 'Seite „aus“ blendet die Leiste nicht aus')
        p.click('.pop [data-side="right"]'); p.wait_for_timeout(300)
        p.keyboard.press('Escape'); p.mouse.click(800, 500); p.wait_for_timeout(300)
        p.screenshot(path=os.path.join(OUT, 'v1921e_02_leiste_rechts.png'))
        # ================================================================ D) wählen und zeichnen
        p.click('#favbar [data-ftool="hline"]'); p.wait_for_timeout(200)
        b = p.evaluate(BAR)
        need(p.evaluate("tqi.drawings.tool") == 'hline' and 'hline*' in b['tools'], 'Klick in der Leiste wählt das Werkzeug nicht: ' + str(b['tools']))
        n0 = p.evaluate("tqi.drawings.items.length")
        p.mouse.click(700, 420); p.wait_for_timeout(400)
        R['gezeichnet'] = [n0, p.evaluate("tqi.drawings.items.map(x => x.type)")]
        need(R['gezeichnet'][1] == ['hline'], 'Mit dem Werkzeug aus der Leiste lässt sich nicht zeichnen: ' + str(R['gezeichnet']))
        p.click('#favbar [data-ftool="rect"]'); p.wait_for_timeout(150); p.click('#favbar [data-ftool="rect"]'); p.wait_for_timeout(200)
        need(p.evaluate("tqi.drawings.tool") == 'cursor', 'Zweiter Klick auf dasselbe Werkzeug führt nicht zurück zum Kreuz')
        # ================================================================ G) neu laden, anderes Fenster
        p.reload(); p.wait_for_function("window.tqi && tqi.bars.length > 100 && tqi.drawings._key != null", timeout=40000); p.wait_for_timeout(800)
        b = p.evaluate(BAR); R['neu_geladen'] = [b['tools'], b['cls']]
        need(b['shown'] and b['tools'] == ['ray', 'hline', 'rect', 'alert'] and b['cls'] == 'favbar fav-r', 'Favoriten sind nach dem Neuladen weg: ' + str(R['neu_geladen']))
        p2 = ctx.new_page(); p2.on('pageerror', lambda e: errors.append(f'[pageerror 2] {e}'))
        p2.goto(URL + '?slot=2&embed=1'); p2.wait_for_function("window.tqi && tqi.bars.length > 100", timeout=40000); p2.wait_for_timeout(600)
        need(p2.evaluate(BAR)['tools'] == ['ray', 'hline', 'rect', 'alert'], 'Favoriten gelten nicht für ein anderes Fenster / eine andere Zelle')
        # Stern im einen Fenster entfernen → das andere folgt
        p.click('#favbar [data-favmenu]'); p.wait_for_timeout(300); p.click('.pop .mi[data-t="ray"] .star'); p.wait_for_timeout(600)
        need(p.evaluate(BAR)['tools'] == ['hline', 'rect', 'alert'] and p2.evaluate(BAR)['tools'] == ['hline', 'rect', 'alert'], 'Stern entfernt: nicht in beiden Fenstern übernommen: ' + str([p.evaluate(BAR)['tools'], p2.evaluate(BAR)['tools']]))
        p2.close()
        # ================================================================ F) alle Sterne weg
        for t in ('hline', 'rect', 'alert'): p.click(f'.pop .mi[data-t="{t}"] .star'); p.wait_for_timeout(150)
        b = p.evaluate(BAR); R['leer'] = [b['shown'], b['store'], b['star']]
        need(not b['shown'] and b['store']['list'] == [] and b['star'] is False, 'Ohne Sterne sollte die Leiste verschwinden: ' + str(R['leer']))
        need("'tqi-charts:tool-fav'" in open(os.path.join(ROOT, 'js', 'sync.js'), encoding='utf-8').read(), 'Favoriten werden nicht zwischen den Geräten abgeglichen')
        ctx.close()
        # ================================================================ H) Handy
        ctx = context(390, 844, True)
        m = ctx.new_page(); m.on('pageerror', lambda e: errors.append(f'[pageerror handy] {e}'))
        m.goto(URL); m.wait_for_function("window.tqi && tqi.bars.length > 100", timeout=40000)
        m.evaluate("localStorage.setItem('tqi-charts:tool-fav', JSON.stringify({ list: ['hline', 'rect'], side: 'left' })); tqi.ui.renderTools()"); m.wait_for_timeout(400)
        need(not m.evaluate(BAR)['shown'], 'Handy: die Favoriten-Leiste sollte dort nicht im Chart stehen')
        ctx.close()
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]
    R['probleme'] = bad
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str)[:6000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
