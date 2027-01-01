# Tests für Version 1.9.14
#  A) Vorlagen mit eigenen Einzeichnungen (ein Chart): „TPO-Ansicht (wie MMT)“ beginnt leer, was dort gezeichnet wird
#     (Linie, Alarm), bleibt dort; „Standard (hell)“ zeigt wieder die bisherigen; „Rückgängig“ greift nie in die andere
#     Vorlage; Alarme aus beiden Speichern werden gefunden; beim Symbolwechsel landet nichts im falschen Speicher
#  B) Menü „Vorlagen“: nur „Standard (hell)“, „4 Charts“ und „TPO-Ansicht (wie MMT)“ (plus die aktive, wenn es eine
#     andere ist), der Rest unter „Weitere Vorlagen …“; „Standard (hell)“ stellt das helle Design ein
#  C) „4 Charts“ (Layout „4 Zeiteinheiten“): eigene Einzeichnungen, getrennt vom normalen Chart, in allen vier Charts
#     dieselben; Zellen-Speicher von 1.9.12 wandern einmal in den normalen Chart; Schalter aus / an; ein Chart mit der
#     Vorlage „4 Charts“ zeigt dieselben
#  D) Überall derselbe Chart: „4 Charts“ im Menü öffnet die vier Charts mit dem Coin; eine andere Vorlage in einem der
#     vier Charts führt zurück zum einzelnen Chart (Coin und Vorlage gehen mit); „×“ nimmt den Coin mit; ohne „Symbol
#     koppeln“ bleibt der normale Chart, wie er war
#  E) Design: die vier Charts sehen aus wie der normale Chart (hell / dunkel, Farben); eine Änderung in einem der vier gilt
#     für den normalen Chart, die anderen drei und die Leiste; eine Änderung im normalen Chart kommt in den vieren an
#  F) Handy: Vorlagen-Liste mit drei Einträgen, „4 Charts“ öffnet die Handy-Ansicht, Vorlage im Chart dort führt zurück
#  G) Alarm-Wächter: Kurs vom offenen Chart für das ATAS-Symbol
# Aufruf: python3 test/v1914.py  → Screenshots in test/out/v1914_*.png
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, route_handler
from v16 import FAKE_WS, LAST
import v193b
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1}
TV = lambda uid, **s: {'uid': uid, 'type': 'tvwap', 'visible': True, 's': s}
BASE = {**V, 'theme': 'light', 'rightOpen': False, 'market': 'binance-perp', 'base': 'BTC', 'symMem': False, 'tabsOn': False}
MAIN = {**BASE, 'template': 'bild', 'tf': '15m', 'indicators': [TV('tvm')]}
CELL = lambda tf, base='BTC': {**BASE, 'base': base, 'template': 'mtf', 'tf': tf, 'indicators': [TV('tvc', auto=True)]}
MTF = {'tqi-charts:v1:s%d' % (21 + i): CELL(tf) for i, tf in enumerate(('30m', '1h', '4h', '1D'))}
MULTI12 = {'xhair': False, 'sym': False, 'draw': False, 'v5': 1, 'v12': 1, 'symMtf': True}                      # Stand von 1.9.12
MULTI13 = {**MULTI12, 'drawMtf': True}                                                                          # Stand von 1.9.13
def preset(items):
    sets = ' '.join("localStorage.setItem(%s, %s);" % (json.dumps(k), json.dumps(json.dumps(v))) for k, v in items.items())
    return "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); %s }" % sets
ST = "tqi.state.base + ' ' + tqi.state.tf + ' ' + tqi.state.template"
D = 'tqi-charts:draw:'
STORES = "Object.fromEntries(Object.keys(localStorage).filter(k => k.startsWith('tqi-charts:draw:')).sort().map(k => [k.slice(16), JSON.parse(localStorage.getItem(k)).map(x => x.id).sort()]))"
IDS = "tqi.drawings.items.map(x => x.id).sort()"
MENU = "[...document.querySelectorAll('%s .mi.tpl')].map(x => x.querySelector('b').textContent + (x.classList.contains('on') ? '*' : ''))"
# ab 1.9.15 steht als vierte die Ansicht „Ausführung“ dabei
NAMES = ['Standard (hell)', '4 Charts (30m · 1h · 4h · 1D)', 'TPO-Ansicht (wie MMT)', 'Ausführung (Delta-Kerzen · Heatmap · Tape)', 'Level-Übersicht (MSB · SFP · VWAPs)']   # ab 1.9.19 als fünfte die „Level-Übersicht“
# ab 1.9.21 steht am PC als dritte Zeile die Ansicht „1 Chart groß“ (am Handy nicht: dort sind die „4 Charts“ schon ein Chart)
NAMES_PC = NAMES[:2] + ['1 Chart groß (30m · 1h · 4h · 1D)'] + NAMES[2:]
ALERTS = "import('./js/alertwatch.js').then(m => Object.fromEntries([...m.allAlerts()].map(([b, l]) => [b, l.map(o => [o.id, o.keys.map(k => k.slice(16)).sort()]).sort()])))"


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
        ready = lambda f, n=50: f.wait_for_function(f'window.tqi && tqi.bars.length > {n}', timeout=40000)
        def settle(f, tf, base=None, tpl='mtf'):
            f.wait_for_function(f"window.tqi && tqi.state.tf === '{tf}' && tqi.state.template === '{tpl}'" + (f" && tqi.state.base === '{base}'" if base else '') + " && tqi.bars.length > 50 && tqi.drawings._key != null", timeout=40000)
        TFS = ('30m', '1h', '4h', '1D')
        cells = lambda h: h.frames[1:]
        def all_cells(h, base=None):
            for f, tf in zip(cells(h), TFS): settle(f, tf, base)
        mcfg = lambda h: h.evaluate("JSON.parse(localStorage.getItem('tqi-charts:multi') || '{}')")
        mainst = lambda h: h.evaluate("JSON.parse(localStorage.getItem('tqi-charts:v1'))")
        def chart(p, base=None, tpl=None, n=100):
            p.wait_for_function("window.tqi && tqi.bars.length > %d && tqi.drawings._key != null" % n + (f" && tqi.state.base === '{base}'" if base else '') + (f" && tqi.state.template === '{tpl}'" if tpl else ''), timeout=40000)
        def menu(p, key=None, sel='.pop'):
            """Menü „Vorlagen“ öffnen und (wenn key) die Vorlage anklicken."""
            p.click('#tplBtn'); p.wait_for_timeout(350)
            if key: p.click(f'{sel} .mi.tpl[data-tpl="{key}"]')

        # ================================================================ A) eigene Einzeichnungen je Vorlage (ein Chart)
        ctx = context({'tqi-charts:v1': MAIN}, 1500, 850)
        p = page(ctx, 'vorlagen'); chart(p); p.wait_for_timeout(1000)
        ver = p.evaluate("import('./js/config.js').then(m => [m.APP.version, m.TPL_DRAW, m.TPL_MAIN, Object.keys(m.TEMPLATES).length])")
        R['version'] = ver
        need(tuple(int(x) for x in ver[0].split('.')) >= (1, 9, 14) and ver[1] == {'mtf': 25, 'tpo': 26} and ver[2] == ['bild', 'mtf', 'mtf1', 'tpo', 'ex', 'lvl'], 'Version oder Einstellungen der Vorlagen falsch: ' + str(ver))
        nrest = ver[3] - len(NAMES) - 1   # „Ausführung · Heatmap“ (Zelle des Layouts) steht in keiner Liste
        n = p.evaluate("(() => { const c = tqi.bars[tqi.bars.length - 1].c; return [tqi.drawings.addAt('hline', c * 1.01).id, tqi.drawings.addAt('hline', c * 0.985).id, tqi.drawings.addAt('alert', c * 3).id]; })()"); p.wait_for_timeout(400)
        N = sorted(n)
        p.screenshot(path=os.path.join(OUT, 'v1914_01_standard_mit_einzeichnungen.png'))
        # ---- B) Menü: nur die drei, der Rest unter „Weitere Vorlagen …“
        menu(p)
        R['menue'] = [p.evaluate(MENU % '.pop'), p.evaluate("document.querySelector('.pop [data-act=\"more\"]')?.innerText.trim()")]
        need(R['menue'] == [[NAMES_PC[0] + '*'] + NAMES_PC[1:], f'Weitere Vorlagen ({nrest}) …'], 'Menü „Vorlagen“ zeigt nicht genau die Haupt-Vorlagen: ' + str(R['menue']))
        p.screenshot(path=os.path.join(OUT, 'v1914_02_menue.png'))
        # ---- „TPO-Ansicht (wie MMT)“: leer, eigener Speicher
        p.click('.pop .mi.tpl[data-tpl="tpo"]')
        p.wait_for_function("tqi.state.template === 'tpo' && tqi.state.chartType === 'tpo' && tqi.state.tf === '30m' && tqi.bars.length > 100 && tqi.drawings._key === 'tqi-charts:draw:s26:BTC'", timeout=40000); p.wait_for_timeout(1200)
        R['tpo_leer'] = [p.evaluate(IDS), p.evaluate(STORES), p.evaluate("tqi.state.indicators.length")]
        need(R['tpo_leer'] == [[], {'BTC': N}, 0], '„TPO-Ansicht (wie MMT)“ ist nicht leer oder hat den Speicher des normalen Charts verändert: ' + str(R['tpo_leer']))
        p.screenshot(path=os.path.join(OUT, 'v1914_03_tpo_leer.png'))
        t = p.evaluate("(() => { const c = tqi.bars[tqi.bars.length - 1].c; return [tqi.drawings.addAt('hline', c * 1.03).id, tqi.drawings.addAt('alert', c * 4).id]; })()"); p.wait_for_timeout(400)
        T = sorted(t)
        R['tpo_neu'] = [p.evaluate(IDS), p.evaluate(STORES)]
        need(R['tpo_neu'] == [T, {'BTC': N, 's26:BTC': T}], 'Neue Einzeichnungen der TPO-Vorlage liegen nicht nur in ihrem Speicher: ' + str(R['tpo_neu']))
        # Alarme aus beiden Speichern werden gefunden (der Wächter prüft alle Speicher eines Coins)
        R['alarme'] = p.evaluate(ALERTS)
        need(R['alarme'] == {'BTC': sorted([[n[2], ['BTC']], [t[1], ['s26:BTC']]])}, 'Alarm-Wächter findet die Alarme nicht in beiden Speichern: ' + str(R['alarme']))
        # zurück zu „Standard (hell)“: die bisherigen Einzeichnungen, nicht die der TPO-Vorlage
        menu(p, 'bild')
        p.wait_for_function("tqi.state.template === 'bild' && tqi.state.chartType === 'candles' && tqi.state.tf === '15m' && tqi.bars.length > 100 && tqi.drawings._key === 'tqi-charts:draw:BTC'", timeout=40000); p.wait_for_timeout(1200)
        R['standard'] = [p.evaluate(IDS), p.evaluate(STORES), p.evaluate("tqi.state.theme")]
        need(R['standard'] == [N, {'BTC': N, 's26:BTC': T}, 'light'], 'Zurück in „Standard (hell)“: Einzeichnungen falsch: ' + str(R['standard']))
        # „Rückgängig“ direkt nach dem Wechsel greift nicht in die andere Vorlage; danach funktioniert es normal
        p.keyboard.press('Control+z'); p.wait_for_timeout(400)
        u1 = [p.evaluate(IDS), p.evaluate(STORES)]
        x = p.evaluate("tqi.drawings.addAt('hline', tqi.bars[tqi.bars.length - 1].c * 0.97).id"); p.wait_for_timeout(300)
        u2 = p.evaluate(IDS)
        p.keyboard.press('Control+z'); p.wait_for_timeout(400)
        u3 = [p.evaluate(IDS), p.evaluate(STORES)]
        R['rueckgaengig'] = [u1[0] == N, u1[1] == {'BTC': N, 's26:BTC': T}, u2 == sorted(N + [x]), u3[0] == N, u3[1] == {'BTC': N, 's26:BTC': T}]
        need(all(R['rueckgaengig']), '„Rückgängig“ nach dem Wechsel der Vorlage falsch: ' + str([u1, u2, u3]))
        # Symbolwechsel: solange der neue Coin lädt, wird nichts in dessen Speicher geschrieben (alte Liste ≠ neuer Coin)
        mid = p.evaluate("(() => { tqi.setSymbol('ETH'); tqi.drawings._changed(); return [localStorage.getItem('tqi-charts:draw:ETH'), JSON.parse(localStorage.getItem('tqi-charts:draw:BTC')).length]; })()")
        chart(p, 'ETH'); p.wait_for_timeout(600)
        R['symbolwechsel'] = [mid, p.evaluate(IDS), p.evaluate(STORES)]
        need(mid == [None, 3] and R['symbolwechsel'][1] == [] and R['symbolwechsel'][2] == {'BTC': N, 's26:BTC': T}, 'Beim Symbolwechsel landen Einzeichnungen im Speicher des neuen Coins: ' + str(R['symbolwechsel']))
        p.evaluate("tqi.setSymbol('BTC')"); chart(p, 'BTC'); p.wait_for_timeout(600)
        need(p.evaluate(IDS) == N, 'Zurück zu BTC: Einzeichnungen fehlen')
        # ---- „Weitere Vorlagen …“: alle übrigen; eine davon gewählt → sie steht danach als vierte im Menü, Einzeichnungen bleiben
        menu(p); p.click('.pop [data-act="more"]'); p.wait_for_timeout(400)
        more = p.evaluate(MENU % '#modal')
        p.screenshot(path=os.path.join(OUT, 'v1914_04_weitere_vorlagen.png'))
        p.click('#modal .mi.tpl[data-tpl="clean"]'); p.wait_for_function("tqi.state.template === 'clean'", timeout=20000); p.wait_for_timeout(1200)
        menu(p)
        R['weitere'] = [len(more), 'Übersichtlich (hell)' in more, not any(x.rstrip('*') in NAMES for x in more), p.evaluate(MENU % '.pop'), p.evaluate("document.querySelector('.pop [data-act=\"more\"]')?.innerText.trim()"), p.evaluate(IDS) == N, p.evaluate("tqi.drawings._key")]
        need(R['weitere'] == [nrest, True, True, NAMES_PC + ['Übersichtlich (hell)*'], f'Weitere Vorlagen ({nrest - 1}) …', True, D + 'BTC'], '„Weitere Vorlagen“ falsch: ' + str(R['weitere']) + ' ' + str(more))
        # ---- „Standard (hell)“ stellt das helle Design ein (hier vorher dunkel)
        p.keyboard.press('Escape'); p.wait_for_timeout(200)
        p.evaluate("tqi.setTheme('dark')"); p.wait_for_timeout(500)
        if not p.evaluate("!!document.querySelector('.pop .mi.tpl')"): p.click('#tplBtn'); p.wait_for_timeout(350)
        p.click('.pop .mi.tpl[data-tpl="bild"]'); p.wait_for_function("tqi.state.template === 'bild'", timeout=20000); p.wait_for_timeout(1000)
        R['hell'] = [p.evaluate("tqi.state.theme"), p.evaluate("document.documentElement.dataset.theme"), p.evaluate(IDS) == N]
        need(R['hell'] == ['light', 'light', True], '„Standard (hell)“ stellt nicht das helle Design ein: ' + str(R['hell']))
        # ---- G) Alarm-Wächter: Kurs vom offenen Chart nur für das lokale ATAS-Symbol ohne eigenen Kurs-Strom
        R['feed'] = p.evaluate("""(() => { const f = tqi.alertWatch.feed, out = [];
          const run = (lead, localKey, local) => { const calls = []; f.call({ lead, localKey, app: { market: { local } }, check: (b, x) => calls.push([b, x]) }, 'NQ', 5); return calls.length; };
          return [run(true, '', true), run(false, '', true), run(true, 'NQ', true), run(true, '', false)]; })()""")
        need(R['feed'] == [1, 0, 0, 0], 'Alarm-Wächter: Kurs vom offenen Chart wird falsch weitergegeben: ' + str(R['feed']))
        ctx.close()

        # ================================================================ C) „4 Charts“: eigene Einzeichnungen
        ctx = context({'tqi-charts:v1': MAIN, 'tqi-charts:multi': MULTI12, **MTF})
        p = page(ctx, 'vier'); chart(p); p.wait_for_timeout(800)
        # Stand von 1.9.12: eine Linie im normalen Chart (a); in Zelle 1 eine Kopie davon plus eine eigene (b), in Zelle 4 Kopie plus Alarm (al)
        ids = p.evaluate("(() => { const c = tqi.bars[tqi.bars.length - 1].c; const a = tqi.drawings.addAt('hline', c * 1.02), b = tqi.drawings.addAt('hline', c * 0.98), al = tqi.drawings.addAt('alert', c * 3); const all = JSON.parse(JSON.stringify(tqi.drawings.items)); const pick = (...x) => all.filter(i => x.includes(i.id)); tqi.drawings.items = tqi.drawings.items.filter(i => i.id === a.id); tqi.drawings.sel = null; tqi.drawings.save(); localStorage.setItem('tqi-charts:draw:s21:BTC', JSON.stringify(pick(a.id, b.id))); localStorage.setItem('tqi-charts:draw:s24:BTC', JSON.stringify(pick(a.id, al.id))); localStorage.setItem('tqi-charts:draw:s2:BTC', JSON.stringify(pick(b.id))); return [a.id, b.id, al.id]; })()")
        p.wait_for_timeout(400)
        A = sorted(ids)
        need(p.evaluate(STORES) == {'BTC': [ids[0]], 's21:BTC': sorted(ids[:2]), 's24:BTC': sorted([ids[0], ids[2]]), 's2:BTC': [ids[1]]}, 'Test-Voraussetzung Einzeichnungen falsch: ' + str(p.evaluate(STORES)))
        p.goto(URL + '?multi=mtf'); p.wait_for_timeout(1000)
        all_cells(p); p.wait_for_timeout(800)
        R['vier_leer'] = [[f.evaluate(IDS) for f in cells(p)], p.evaluate(STORES), [f.evaluate("tqi.drawings._key") for f in cells(p)], mcfg(p).get('v14'), mcfg(p).get('drawMtf')]
        need(R['vier_leer'] == [[[]] * 4, {'BTC': A, 's2:BTC': [ids[1]]}, [D + 's25:BTC'] * 4, 1, True], '„4 Charts“ beginnen nicht leer bzw. die Zellen-Speicher von 1.9.12 sind nicht in den normalen Chart gewandert: ' + str(R['vier_leer']))
        p.screenshot(path=os.path.join(OUT, 'v1914_05_vier_charts_leer.png'))
        # neue Linie im 1D und ein Alarm im 1h: in allen vier, im eigenen Speicher, nicht im normalen Chart
        nid = cells(p)[3].evaluate("tqi.drawings.addAt('hline', tqi.bars[tqi.bars.length - 1].c * 1.05).id"); p.wait_for_timeout(700)
        aid = cells(p)[1].evaluate("tqi.drawings.addAt('alert', tqi.bars[tqi.bars.length - 1].c * 5).id"); p.wait_for_timeout(700)
        F = sorted([nid, aid])
        R['vier_neu'] = [[f.evaluate(IDS) == F for f in cells(p)], p.evaluate(STORES), cells(p)[0].evaluate(ALERTS)]
        need(R['vier_neu'] == [[True] * 4, {'BTC': A, 's25:BTC': F, 's2:BTC': [ids[1]]}, {'BTC': sorted([[ids[2], ['BTC']], [aid, ['s25:BTC']]])}], 'Neue Einzeichnungen der „4 Charts“ stehen nicht in allen vier oder nicht nur im eigenen Speicher: ' + str(R['vier_neu']))
        p.screenshot(path=os.path.join(OUT, 'v1914_06_vier_charts_linie.png'))
        tip = p.evaluate("document.querySelector('[data-c=\"drawMtf\"]').closest('label').title")
        need('eigene dieses Layouts' in tip and 'dieselben wie im normalen Chart' not in tip, 'Hinweis am Schalter „Zeichnungen koppeln“ falsch: ' + tip)
        # Schalter aus: jede Zelle für sich (startet mit einer Kopie der Einzeichnungen des Layouts); wieder an: zusammengeführt im Speicher des Layouts
        p.uncheck('[data-c="drawMtf"]', force=True); p.wait_for_timeout(1500)
        all_cells(p); p.wait_for_timeout(500)
        own = cells(p)[0].evaluate("tqi.drawings.addAt('hline', tqi.bars[tqi.bars.length - 1].c * 0.9).id"); p.wait_for_timeout(700)
        R['vier_getrennt'] = [[own in f.evaluate(IDS) for f in cells(p)], [len(f.evaluate(IDS)) for f in cells(p)], sorted(k for k in p.evaluate(STORES) if re.match(r's2[1-4]:', k)), p.evaluate(STORES)['BTC'] == A]
        need(R['vier_getrennt'] == [[True, False, False, False], [3, 2, 2, 2], ['s21:BTC', 's22:BTC', 's23:BTC', 's24:BTC'], True], 'Schalter „Zeichnungen koppeln“ aus trennt nicht: ' + str(R['vier_getrennt']))
        p.check('[data-c="drawMtf"]', force=True); p.wait_for_timeout(1500)
        all_cells(p); p.wait_for_timeout(500)
        F2 = sorted(F + [own])
        R['vier_wieder'] = [[f.evaluate(IDS) == F2 for f in cells(p)], p.evaluate(STORES)]
        need(R['vier_wieder'] == [[True] * 4, {'BTC': A, 's25:BTC': F2, 's2:BTC': [ids[1]]}], 'Wieder koppeln führt nicht im Speicher des Layouts zusammen: ' + str(R['vier_wieder']))
        # ein Chart mit der Vorlage „4 Charts“ zeigt dieselben Einzeichnungen, mit „Standard (hell)“ wieder die normalen
        p.goto(URL); chart(p); p.wait_for_timeout(600)
        one = [p.evaluate(IDS)]
        p.evaluate("tqi.applyTemplate('mtf')"); p.wait_for_function("tqi.drawings._key === 'tqi-charts:draw:s25:BTC'", timeout=20000); p.wait_for_timeout(600)
        one.append(p.evaluate(IDS))
        p.evaluate("tqi.applyTemplate('bild')"); p.wait_for_function("tqi.drawings._key === 'tqi-charts:draw:BTC'", timeout=20000); p.wait_for_timeout(600)
        one.append(p.evaluate(IDS))
        R['ein_chart'] = [one[0] == A, one[1] == F2, one[2] == A, p.evaluate(STORES) == {'BTC': A, 's25:BTC': F2, 's2:BTC': [ids[1]]}]
        need(all(R['ein_chart']), 'Ein Chart mit der Vorlage „4 Charts“: Einzeichnungen falsch: ' + str(one))
        ctx.close()
        # Stand von 1.9.13 (gekoppelt mit dem normalen Chart, keine Zellen-Speicher): die vier Charts beginnen leer, der normale Chart behält alles
        ctx = context({'tqi-charts:v1': MAIN, 'tqi-charts:multi': MULTI13, **MTF, D + 'BTC': [{'id': 'alt1', 'type': 'hline', 'pts': [{'t': 1766000000000, 'p': 86000}, {'t': 1766000000000, 'p': 86000}], 'color': '#7e57c2', 'width': 1}, {'id': 'alt2', 'type': 'alert', 'pts': [{'t': 1766000000000, 'p': 250000}, {'t': 1766000000000, 'p': 250000}], 'color': '#131722', 'width': 1, 'cond': 'cross'}]})
        p = page(ctx, 'von 1.9.13', URL + '?multi=mtf'); p.wait_for_timeout(1000)
        all_cells(p); p.wait_for_timeout(600)
        R['von_1913'] = [[f.evaluate(IDS) for f in cells(p)], p.evaluate(STORES)]
        need(R['von_1913'] == [[[]] * 4, {'BTC': ['alt1', 'alt2']}], 'Nach 1.9.13: die vier Charts zeigen noch Einzeichnungen des normalen Charts: ' + str(R['von_1913']))
        ctx.close()

        # ================================================================ D) überall derselbe Chart: Coin und Vorlage gehen mit
        ctx = context({'tqi-charts:v1': {**MAIN, 'base': 'ETH'}, 'tqi-charts:multi': MULTI13, **MTF})
        p = page(ctx, 'wechsel'); chart(p, 'ETH'); p.wait_for_timeout(600)
        p.click('#tplBtn'); p.wait_for_timeout(350)
        with p.expect_navigation(): p.click('.pop .mi.tpl[data-tpl="mtf"]')
        p.wait_for_timeout(800)
        all_cells(p, 'ETH'); p.wait_for_timeout(500)
        R['menue_oeffnet'] = [p.evaluate("location.search"), [f.evaluate(ST) for f in cells(p)], mainst(p)['template']]
        need(R['menue_oeffnet'] == ['?multi=mtf', [f'ETH {tf} mtf' for tf in TFS], 'bild'], '„4 Charts“ im Menü öffnet nicht die vier Charts mit dem Coin: ' + str(R['menue_oeffnet']))
        # Coin dort wechseln; in einem der vier Charts „TPO-Ansicht (wie MMT)“ wählen → einzelner Chart, Coin und Vorlage gehen mit
        cells(p)[1].evaluate("tqi.setSymbol('SOL')")
        all_cells(p, 'SOL'); p.wait_for_timeout(600)
        f = cells(p)[2]
        f.click('#tplBtn'); p.wait_for_timeout(350)
        R['menue_zelle'] = f.evaluate(MENU % '.pop')
        need(R['menue_zelle'] == [NAMES_PC[0], NAMES_PC[1] + '*'] + NAMES_PC[2:], 'Menü „Vorlagen“ in einem der vier Charts falsch: ' + str(R['menue_zelle']))
        with p.expect_navigation(): f.click('.pop .mi.tpl[data-tpl="tpo"]')
        p.wait_for_function("window.tqi && tqi.state.template === 'tpo' && tqi.state.chartType === 'tpo' && tqi.state.base === 'SOL' && tqi.bars.length > 50 && tqi.drawings._key === 'tqi-charts:draw:s26:SOL' && location.search === ''", timeout=40000); p.wait_for_timeout(800)
        R['zurueck_tpo'] = p.evaluate("[location.pathname.endsWith('/'), location.search, tqi.state.base, tqi.state.market, tqi.state.template, tqi.state.chartType, window.top === window]")
        need(R['zurueck_tpo'] == [True, '', 'SOL', 'binance-perp', 'tpo', 'tpo', True], 'Vorlage in einem der vier Charts führt nicht zum einzelnen Chart mit Coin und Vorlage: ' + str(R['zurueck_tpo']))
        # von dort wieder in die vier Charts und „Standard (hell)“ wählen (der normale Chart hat die Vorlage noch nicht)
        p.click('#tplBtn'); p.wait_for_timeout(350)
        with p.expect_navigation(): p.click('.pop .mi.tpl[data-tpl="mtf"]')
        p.wait_for_timeout(800)
        all_cells(p, 'SOL'); p.wait_for_timeout(500)
        f = cells(p)[0]
        f.evaluate("tqi.setTheme('dark')"); p.wait_for_timeout(900)
        f.click('#tplBtn'); p.wait_for_timeout(350)
        with p.expect_navigation(): f.click('.pop .mi.tpl[data-tpl="bild"]')
        p.wait_for_function("window.tqi && tqi.state.template === 'bild' && tqi.state.chartType === 'candles' && tqi.state.base === 'SOL' && tqi.bars.length > 50 && tqi.drawings._key === 'tqi-charts:draw:SOL' && location.search === ''", timeout=40000); p.wait_for_timeout(800)
        R['zurueck_standard'] = p.evaluate("[tqi.state.base, tqi.state.template, tqi.state.chartType, tqi.state.theme, tqi.state.tf]")
        need(R['zurueck_standard'] == ['SOL', 'bild', 'candles', 'light', '15m'], '„Standard (hell)“ aus einem der vier Charts: falsch: ' + str(R['zurueck_standard']))
        # „Standard (hell)“ noch einmal, obwohl der normale Chart die Vorlage schon hat (dunkel gestellt): helles Design
        p.goto(URL + '?multi=mtf'); p.wait_for_timeout(800)
        all_cells(p, 'SOL'); p.wait_for_timeout(400)
        f = cells(p)[1]
        f.evaluate("tqi.setTheme('dark')"); p.wait_for_timeout(900)
        need(mainst(p)['theme'] == 'dark', 'Test-Voraussetzung: normaler Chart sollte jetzt dunkel sein')
        f.click('#tplBtn'); p.wait_for_timeout(350)
        with p.expect_navigation(): f.click('.pop .mi.tpl[data-tpl="bild"]')
        p.wait_for_function("window.tqi && tqi.state.template === 'bild' && tqi.bars.length > 50 && location.search === '' && tqi.state.theme === 'light'", timeout=40000)
        # „Weitere Vorlagen“ in einem der vier Charts
        p.goto(URL + '?multi=mtf'); p.wait_for_timeout(800)
        all_cells(p, 'SOL'); p.wait_for_timeout(400)
        f = cells(p)[3]
        f.click('#tplBtn'); p.wait_for_timeout(350); f.click('.pop [data-act="more"]'); p.wait_for_timeout(400)
        with p.expect_navigation(): f.click('#modal .mi.tpl[data-tpl="leer"]')
        p.wait_for_function("window.tqi && tqi.state.template === 'leer' && tqi.state.base === 'SOL' && tqi.bars.length > 50 && location.search === ''", timeout=40000)
        need(p.evaluate("tqi.state.indicators.length") == 0 and mainst(p)['template'] == 'leer', '„Weitere Vorlagen“ aus einem der vier Charts: Vorlage „Nur Kerzen“ nicht übernommen oder nicht gleich gespeichert')
        # „×“ / „Ein Chart“ nimmt den Coin mit; ohne „Symbol koppeln“ bleibt der normale Chart, wie er war
        p.goto(URL + '?multi=mtf'); p.wait_for_timeout(800)
        all_cells(p, 'SOL'); p.wait_for_timeout(400)
        cells(p)[0].evaluate("tqi.setSymbol('BTC')")
        all_cells(p, 'BTC'); p.wait_for_timeout(600)
        need(mainst(p)['base'] == 'SOL', 'Coin-Wechsel in den vier Charts darf den normalen Chart erst beim Zurückgehen ändern')
        with p.expect_navigation(): p.click('#mhOne')
        p.wait_for_function("window.tqi && tqi.state.base === 'BTC' && tqi.bars.length > 50 && location.search === ''", timeout=40000)
        R['x_coin'] = p.evaluate("[tqi.state.base, tqi.state.market, tqi.state.template, location.search]") + [mainst(p)['base']]
        need(R['x_coin'] == ['BTC', 'binance-perp', 'leer', '', 'BTC'], '„Ein Chart“ nimmt den Coin nicht mit (oder speichert ihn nicht gleich): ' + str(R['x_coin']))
        p.goto(URL + '?multi=mtf'); p.wait_for_timeout(800)
        all_cells(p, 'BTC'); p.wait_for_timeout(400)
        p.uncheck('[data-c="symMtf"]', force=True); p.wait_for_timeout(300)
        cells(p)[0].evaluate("tqi.setSymbol('ETH')"); cells(p)[0].wait_for_function("tqi.state.base === 'ETH' && tqi.bars.length > 50", timeout=40000); p.wait_for_timeout(600)
        with p.expect_navigation(): p.click('.mh-bar a.brand')
        chart(p, n=50)
        R['x_ungekoppelt'] = p.evaluate("[tqi.state.base, location.search]")
        need(R['x_ungekoppelt'] == ['BTC', ''], 'Ohne „Symbol koppeln“ darf der normale Chart seinen Coin behalten: ' + str(R['x_ungekoppelt']))
        ctx.close()

        # ================================================================ E) Design: die vier Charts wie der normale Chart
        dark = {**MAIN, 'theme': 'dark', 'chartCol': {'up': '#00aa55', 'gridV': False}}
        ctx = context({'tqi-charts:v1': dark, 'tqi-charts:multi': MULTI13, **MTF})
        p = page(ctx, 'design', URL + '?multi=mtf'); p.wait_for_timeout(1000)
        all_cells(p); p.wait_for_timeout(700)
        LOOK = "[tqi.state.theme, tqi.state.chartCol.up, tqi.state.chartCol.gridV, document.documentElement.dataset.theme]"
        R['design'] = [[f.evaluate(LOOK) for f in cells(p)], p.evaluate("document.documentElement.dataset.theme")]
        need(R['design'] == [[['dark', '#00aa55', False, 'dark']] * 4, 'dark'], 'Die vier Charts übernehmen das Design des normalen Charts nicht: ' + str(R['design']))
        p.screenshot(path=os.path.join(OUT, 'v1914_07_vier_charts_dunkel.png'))
        # in einem der vier geändert (hell, andere Kerzenfarbe): normaler Chart, die anderen drei und die Leiste folgen
        cells(p)[2].evaluate("(() => { tqi.state.chartCol = { ...tqi.state.chartCol, up: '#123456' }; tqi.setTheme('light'); })()"); p.wait_for_timeout(1600)
        m = mainst(p)
        R['design_zelle'] = [[f.evaluate(LOOK) for f in cells(p)], p.evaluate("document.documentElement.dataset.theme"), [m['theme'], m['chartCol'].get('up'), m['chartCol'].get('gridV'), m['template'], m['tf'], len(m['indicators'])]]
        need(R['design_zelle'] == [[['light', '#123456', False, 'light']] * 4, 'light', ['light', '#123456', False, 'bild', '15m', 1]], 'Design-Änderung in einem der vier Charts kommt nicht überall an (oder verändert sonst etwas am normalen Chart): ' + str(R['design_zelle']))
        # im normalen Chart geändert (anderes Fenster): die vier folgen
        q = page(ctx, 'design haupt'); chart(q); q.wait_for_timeout(500)
        q.evaluate("tqi.setTheme('dark')"); q.wait_for_timeout(1800)
        R['design_haupt'] = [[f.evaluate(LOOK)[0] for f in cells(p)], p.evaluate("document.documentElement.dataset.theme"), mainst(p)['theme']]
        need(R['design_haupt'] == [['dark'] * 4, 'dark', 'dark'], 'Design-Änderung im normalen Chart kommt in den vier Charts nicht an: ' + str(R['design_haupt']))
        q.close()
        # eine Zelle ändert nichts am Design: der normale Chart bleibt unberührt (z. B. andere Zeiteinheit)
        before = json.dumps(mainst(p), sort_keys=True)
        cells(p)[0].evaluate("tqi.setTf('15m')"); cells(p)[0].wait_for_function("tqi.state.tf === '15m' && tqi.bars.length > 50", timeout=40000); p.wait_for_timeout(900)
        need(json.dumps(mainst(p), sort_keys=True) == before, 'Eine Zelle schreibt in den normalen Chart, obwohl sich am Design nichts geändert hat')
        ctx.close()

        # ================================================================ F) Handy
        ctx = context({'tqi-charts:v1': {**MAIN, 'base': 'ETH'}, 'tqi-charts:multi': MULTI13, **MTF}, 390, 844, True)
        m = page(ctx, 'handy'); chart(m, 'ETH', n=50); m.wait_for_timeout(800)
        m.tap('#mbMore'); m.wait_for_timeout(500)
        m.tap('.row-btn[data-k="tpl"]'); m.wait_for_timeout(500)
        R['handy_menue'] = [m.evaluate(MENU % '#modal'), m.evaluate("document.querySelector('#modal [data-act=\"more\"]')?.innerText.trim()")]
        need(R['handy_menue'] == [[NAMES[0] + '*'] + NAMES[1:], f'Weitere Vorlagen ({nrest}) …'], 'Handy: Vorlagen-Liste falsch: ' + str(R['handy_menue']))
        m.screenshot(path=os.path.join(OUT, 'v1914_08_handy_vorlagen.png'))
        with m.expect_navigation(): m.tap('#modal .mi.tpl[data-tpl="mtf"]')
        m.wait_for_timeout(800)
        settle(cells(m)[0], '30m', 'ETH'); m.wait_for_timeout(800)
        R['handy_vier'] = m.evaluate("({ one: document.querySelector('.mh-bar').classList.contains('one'), tabs: [...document.querySelectorAll('.mh-tab')].map(x => x.textContent + (x.classList.contains('on') ? '*' : '')), search: location.search })")
        need(R['handy_vier'] == {'one': True, 'tabs': ['30m*', '1h', '4h', '1D'], 'search': '?multi=mtf'}, 'Handy: „4 Charts“ öffnet nicht die Ansicht mit vier Knöpfen: ' + str(R['handy_vier']))
        lid = cells(m)[0].evaluate("tqi.drawings.addAt('hline', tqi.bars[tqi.bars.length - 1].c * 1.03).id"); m.wait_for_timeout(500)
        m.tap('.mh-tab[data-tab="3"]'); m.wait_for_timeout(500)
        settle(cells(m)[1], '1D', 'ETH'); m.wait_for_timeout(600)
        R['handy_linie'] = [cells(m)[1].evaluate(IDS) == [lid], m.evaluate(STORES)]
        need(R['handy_linie'] == [True, {'s25:ETH': [lid]}], 'Handy: Linie aus dem 30m steht nicht im 1D bzw. liegt im falschen Speicher: ' + str(R['handy_linie']))
        m.screenshot(path=os.path.join(OUT, 'v1914_09_handy_vier_charts.png'))
        # Vorlage im Chart dort wählen → zurück zum einzelnen Chart
        f = cells(m)[1]
        f.evaluate("tqi.ui.openTemplateSheet()"); m.wait_for_timeout(500)
        need(f.evaluate(MENU % '#modal') == [NAMES[0], NAMES[1] + '*'] + NAMES[2:], 'Handy: Vorlagen-Liste in den vier Charts falsch')
        with m.expect_navigation(): f.tap('#modal .mi.tpl[data-tpl="bild"]')
        m.wait_for_function("window.tqi && tqi.state.template === 'bild' && tqi.state.base === 'ETH' && tqi.bars.length > 50 && location.search === '' && tqi.drawings._key != null", timeout=40000); m.wait_for_timeout(600)
        R['handy_zurueck'] = m.evaluate("[tqi.state.base, tqi.state.template, tqi.state.theme, " + IDS + ", !!document.querySelector('#mbSym')]")
        need(R['handy_zurueck'] == ['ETH', 'bild', 'light', [], True], 'Handy: „Standard (hell)“ aus den vier Charts führt nicht zurück: ' + str(R['handy_zurueck']))
        ctx.close()
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]
    R['probleme'] = bad
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str)[:14000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
