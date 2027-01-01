# Tests für Version 1.9.19: Vorlage „Level-Übersicht (MSB · SFP · VWAPs)“
#  A) Einstellungen: Version, die Vorlage steht als fünfte im Menü „Vorlagen“, sie bringt kein eigenes Aussehen mit.
#  B) Wählen: genau vier Indikatoren (zeitbasierter VWAP automatisch und ohne Kasten, Previous VWAPs, SFP, MSB), helles
#     Design; Kerzen, Farben und Gitter des normalen Charts bleiben; Einzeichnungen sind dieselben wie im normalen Chart.
#  C) Je Zeiteinheit eine Periode: 30 Min. Woche · 1 Std. Monat · 4 Std. Quartal · 1 Tag Jahr; die Previous VWAPs zeigen
#     die Vorperioden, SFP und MSB finden Marken.
#  D) Zurück zu „Standard (hell)“: dessen Indikatoren sind wieder da, die der Level-Übersicht bleiben gemerkt.
#  E) Handy: die Vorlage steht in der Liste und lässt sich wählen.
# Aufruf: python3 test/v1919.py  → Screenshots in test/out/v1919_*.png
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, route_handler
from v16 import FAKE_WS, LAST
import v193b
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1}
# eigener Chart: Gitter nur waagerecht, eigene Kerzenfarbe – das darf die Vorlage nicht anfassen
COL = {'up': '#ffffff', 'down': '#1f2937', 'borderUp': 'auto', 'borderDown': 'auto', 'wickUp': 'auto', 'wickDown': 'auto', 'borderVis': True, 'bg': 'auto', 'grid': 'auto', 'gridV': False, 'gridH': True,
       'text': 'auto', 'crosshair': 'auto', 'crossStyle': 'large', 'border': 'auto', 'priceLine': True, 'tapeUp': 'auto', 'tapeDn': 'auto'}
MAIN = {**V, 'theme': 'light', 'rightOpen': False, 'market': 'binance-perp', 'base': 'BTC', 'symMem': False, 'tabsOn': False, 'template': 'bild', 'tf': '30m', 'chartCol': COL}
NAMES = ['Standard (hell)', '4 Charts (30m · 1h · 4h · 1D)', 'TPO-Ansicht (wie MMT)', 'Ausführung (Delta-Kerzen · Heatmap · Tape)', 'Level-Übersicht (MSB · SFP · VWAPs)']
# ab 1.9.21 steht am PC als dritte Zeile die Ansicht „1 Chart groß“ (am Handy nicht: dort sind die „4 Charts“ schon ein Chart)
NAMES_PC = NAMES[:2] + ['1 Chart groß (30m · 1h · 4h · 1D)'] + NAMES[2:]
MENU = "[...document.querySelectorAll('%s .mi.tpl')].map(x => x.querySelector('b').textContent + (x.classList.contains('on') ? '*' : ''))"
def preset(items):
    sets = ' '.join("localStorage.setItem(%s, %s);" % (json.dumps(k), json.dumps(json.dumps(v))) for k, v in items.items())
    return "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); %s }" % sets
# Stand des Charts: Vorlage, Indikatoren mit den Einstellungen, auf die es ankommt, Aussehen, Speicher der Einzeichnungen
ST = """(() => { const st = tqi.state, by = (t) => st.indicators.find(x => x.type === t);
  return { tpl: st.template, tf: st.tf, theme: st.theme, candles: st.candles, col: [st.chartCol.down, st.chartCol.gridV, st.chartCol.gridH],
    inds: st.indicators.map(x => x.type + (x.visible === false ? ' (aus)' : '')), tv: by('tvwap') && [by('tvwap').s.auto, by('tvwap').s.box, by('tvwap').s.band, by('tvwap').s.labels],
    pv: by('pvwap') && [by('pvwap').s.w, by('pvwap').s.m, by('pvwap').s.q, by('pvwap').s.y, by('pvwap').s.boxAlpha], key: tqi.drawings._key, bars: tqi.bars.length }; })()"""
# Was die Indikatoren gerechnet haben: Periode des zeitbasierten VWAP, Vorperioden, Zahl der SFP / MSB
CALC = """(() => { const out = {}; for (const x of tqi.state.indicators) { const d = tqi.data.get(x.uid) || null; if (!d) continue;
    if (x.type === 'tvwap') out.tv = d.per.map(p => p.P.tag); if (x.type === 'pvwap') out.pv = d.out.map(p => 'p' + p.P.tag);
    if (x.type === 'sfp') out.sfp = d.list.length; if (x.type === 'msb') out.msb = d.list.filter(m => m.kind !== 'bos').length; } return out; })()"""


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
        def chart(p, tpl=None, tf=None, n=100):
            p.wait_for_function("window.tqi && tqi.bars.length > %d && tqi.drawings._key != null" % n + (f" && tqi.state.template === '{tpl}'" if tpl else '') + (f" && tqi.state.tf === '{tf}'" if tf else ''), timeout=40000)

        # ================================================================ A) Einstellungen und Menü
        ctx = context({'tqi-charts:v1': MAIN}, 1600, 900)
        p = page(ctx, 'pc'); chart(p, 'bild'); p.wait_for_timeout(1500)
        ver = p.evaluate("import('./js/config.js').then(m => [m.APP.version, m.TPL_MAIN, !!m.TEMPLATES.lvl, m.TEMPLATES.lvl && [m.TEMPLATES.lvl.name, m.TEMPLATES.lvl.theme, m.TEMPLATES.lvl.look || null, m.TEMPLATES.lvl.list.map(x => x.type)], m.TPL_DRAW.lvl || null])")
        R['version'] = ver
        need(tuple(int(x) for x in ver[0].split('.')) >= (1, 9, 19) and ver[1] == ['bild', 'mtf', 'mtf1', 'tpo', 'ex', 'lvl'] and ver[2] and ver[3] == [NAMES[4], 'light', None, ['tvwap', 'pvwap', 'sfp', 'msb']] and ver[4] is None, 'Version oder Vorlage falsch: ' + str(ver))
        before = p.evaluate(ST); R['vorher'] = before
        line = p.evaluate("tqi.drawings.addAt('hline', tqi.bars[tqi.bars.length - 1].c * 1.01).id"); p.wait_for_timeout(300)
        p.click('#tplBtn'); p.wait_for_timeout(400)
        R['menue'] = p.evaluate(MENU % '.pop')
        need(R['menue'] == [NAMES_PC[0] + '*'] + NAMES_PC[1:], 'Menü „Vorlagen“ zeigt die Level-Übersicht nicht als fünfte: ' + str(R['menue']))
        # die fünf Vorlagen, „Weitere Vorlagen“ und „Workspace“ stehen ohne Scrollen im Menü (auch bei 800 px Höhe, wie am MacBook);
        # was darunter kommt (speichern, kopieren …), scrollt wie bisher
        fit = "(() => { const q = document.querySelector('.pop'), r = q.getBoundingClientRect(), in_ = (sel) => { const e = q.querySelector(sel); return !!e && e.getBoundingClientRect().bottom <= Math.min(r.bottom, innerHeight) + 0.5; }; return [in_('.mi.tpl[data-tpl=lvl]') && in_('[data-act=more]') && in_('[data-act=ws]'), Math.round(r.bottom) <= innerHeight, Math.round(r.height)]; })()"
        R['menue_passt'] = p.evaluate(fit)
        need(R['menue_passt'][:2] == [True, True], 'Menü „Vorlagen“: die neue Vorlage oder die Einträge darunter sind abgeschnitten: ' + str(R['menue_passt']))
        p.screenshot(path=os.path.join(OUT, 'v1919_01_menue.png'))
        p.keyboard.press('Escape'); p.set_viewport_size({'width': 1440, 'height': 800}); p.wait_for_timeout(500); p.click('#tplBtn'); p.wait_for_timeout(400)
        R['menue_passt_800'] = p.evaluate(fit)
        need(R['menue_passt_800'][:2] == [True, True], 'Menü „Vorlagen“ bei 800 px Höhe: die neue Vorlage oder die Einträge darunter sind abgeschnitten: ' + str(R['menue_passt_800']))
        p.screenshot(path=os.path.join(OUT, 'v1919_01b_menue_800.png'))
        p.keyboard.press('Escape'); p.set_viewport_size({'width': 1600, 'height': 900}); p.wait_for_timeout(500); p.click('#tplBtn'); p.wait_for_timeout(400)

        # ================================================================ B) wählen
        p.click('.pop .mi.tpl[data-tpl="lvl"]'); chart(p, 'lvl'); p.wait_for_timeout(2500)
        st = p.evaluate(ST); R['gewaehlt'] = st
        need(st['inds'] == ['tvwap', 'pvwap', 'sfp', 'msb'] and st['tv'] == [True, False, True, True] and st['pv'] == [True, True, True, True, 0], 'Indikatoren der Level-Übersicht falsch: ' + str(st))
        need(st['theme'] == 'light' and st['candles'] == before['candles'] and st['col'] == before['col'] == ['#1f2937', False, True], 'Aussehen des Charts wurde verändert: ' + str([before, st]))
        need(st['key'] == before['key'] == 'tqi-charts:draw:BTC' and p.evaluate("tqi.drawings.items.map(x => x.id)") == [line], 'Einzeichnungen sind nicht die des normalen Charts: ' + str(st['key']))

        # ================================================================ C) je Zeiteinheit eine Periode
        R['perioden'] = {}
        for tf, tag in (('30m', 'W'), ('1h', 'M'), ('4h', 'Q'), ('1D', 'Y')):
            if p.evaluate("tqi.state.tf") != tf: p.evaluate(f"tqi.setTf('{tf}')")
            chart(p, 'lvl', tf, 60); p.wait_for_timeout(3500)
            c = p.evaluate(CALC); R['perioden'][tf] = c
            need(c.get('tv') == [tag], f'{tf}: zeitbasierter VWAP zeigt nicht genau die Periode {tag}: ' + str(c))
            need(len(c.get('pv') or []) >= 2 and (c.get('sfp') or 0) > 0 and (c.get('msb') or 0) > 0, f'{tf}: Previous VWAPs, SFP oder MSB fehlen: ' + str(c))
            p.screenshot(path=os.path.join(OUT, f'v1919_02_level_uebersicht_{tf}.png'))

        # Vorschau ohne die Test-Linie (für die Bilder)
        p.evaluate("tqi.drawings.items.slice().forEach(x => tqi.drawings.remove(x))"); p.keyboard.press('Escape'); p.mouse.move(800, 860)
        for tf in ('30m', '4h'):
            p.evaluate(f"tqi.setTf('{tf}')"); chart(p, 'lvl', tf, 60); p.wait_for_timeout(3500); p.mouse.move(800, 890)
            p.screenshot(path=os.path.join(OUT, f'v1919_04_vorschau_{tf}.png'))
        line = p.evaluate("tqi.drawings.addAt('hline', tqi.bars[tqi.bars.length - 1].c * 1.01).id"); p.wait_for_timeout(300)
        # ================================================================ D) zurück zu „Standard (hell)“ und wieder hin
        p.evaluate("tqi.setTf('30m')"); chart(p, 'lvl', '30m'); p.wait_for_timeout(1200)
        p.click('#tplBtn'); p.wait_for_timeout(400); p.click('.pop .mi.tpl[data-tpl="bild"]'); chart(p, 'bild'); p.wait_for_timeout(2000)
        back = p.evaluate(ST); R['zurueck'] = back
        need(back['inds'] == before['inds'] and back['col'] == before['col'] and back['key'] == before['key'] and p.evaluate("tqi.drawings.items.map(x => x.id)") == [line], '„Standard (hell)“ ist nach der Level-Übersicht nicht wie vorher: ' + str(back))
        p.evaluate("tqi.applyTemplate('lvl')"); chart(p, 'lvl'); p.wait_for_timeout(1500)
        need(p.evaluate(ST)['inds'] == ['tvwap', 'pvwap', 'sfp', 'msb'], 'Level-Übersicht hat nach dem Wechsel nicht mehr ihre vier Indikatoren')
        ctx.close()

        # ================================================================ E) Handy
        ctx = context({'tqi-charts:v1': MAIN}, 390, 844, True)
        m = page(ctx, 'handy'); chart(m, 'bild'); m.wait_for_timeout(1500)
        m.evaluate("tqi.ui.openTemplateSheet()"); m.wait_for_timeout(500)
        R['handy_menue'] = m.evaluate(MENU % '#modal')
        need(R['handy_menue'] == [NAMES[0] + '*'] + NAMES[1:], 'Handy: Vorlagen-Liste falsch: ' + str(R['handy_menue']))
        m.tap('#modal .mi.tpl[data-tpl="lvl"]'); chart(m, 'lvl'); m.wait_for_timeout(3000)
        R['handy'] = m.evaluate(ST)
        need(R['handy']['inds'] == ['tvwap', 'pvwap', 'sfp', 'msb'], 'Handy: Level-Übersicht falsch: ' + str(R['handy']))
        m.screenshot(path=os.path.join(OUT, 'v1919_03_handy.png'))
        ctx.close()
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]
    R['probleme'] = bad
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str)[:9000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
