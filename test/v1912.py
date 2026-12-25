# Tests für Version 1.9.12: Layout „4 Zeiteinheiten“, VWAP „Automatisch nach Zeiteinheit“, Fadenkreuz bleibt im eigenen Chart
#  A) Zuordnung Zeiteinheit → Periode: bis 30 Min. Woche · 1–2 Std. Monat · 4–12 Std. Quartal · ab 1 Tag Jahr
#  B) ein Chart mit „Zeitbasierte VWAPs“ auf „Automatisch“: je Zeiteinheit genau eine Periode (Linien, Titel, Werte wie mit
#     dem einzelnen Haken); Einstellungen: Haken W / M / Q / Y gesperrt, solange „Automatisch“ an ist; ohne „Automatisch“ wie bisher
#  C) Layout „4 Zeiteinheiten“ (?multi=mtf): vier eigene Zellen (Speicher 21 … 24) mit 30m / 1h / 4h / 1D, Vorlage „mtf“,
#     VWAP W / M / Q / Y; Haupt-Chart und das Layout 2 × 2 bleiben unberührt; Coin-Wechsel gilt für alle vier (eigener Schalter,
#     der Schalter des 2 × 2 bleibt aus), Vorlage bleibt beim Coin-Wechsel; speichern, neu laden, laden
#  D) Fadenkreuz: einmalig aus (auch in gespeicherten Layouts), bleibt im eigenen Chart; mit dem Schalter wieder gekoppelt,
#     die Wahl bleibt nach dem Neuladen
#  E) Layout-Menü im einzelnen Chart: Eintrag „4 Zeiteinheiten“ öffnet die Layout-Seite
# Aufruf: python3 test/v1912.py  → Screenshots in test/out/v1912_*.png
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
MAIN_AUTO = {**BASE, 'template': 'leer', 'tf': '15m', 'indicators': [TV('tv1', auto=True)]}
# Stand wie bei einem Nutzer vor 1.9.12: Haupt-Chart 15m mit „Standard“, Fadenkreuz gekoppelt, ein gespeichertes 4er-Layout
MAIN_OLD = {**BASE, 'template': 'bild', 'tf': '15m', 'indicators': [TV('tvm')]}
OLD_MULTI = {'xhair': True, 'sym': False, 'draw': False, 'v5': 1}
OLD_LAYOUTS = [{'id': 'l1', 'name': '4 Coins', 't': 1, 'lay': '4', 'cells': {str(i): {'base': b, 'market': 'binance-perp', 'tf': '15m', 'chartType': 'candles', 'template': 'bild'} for i, b in zip((1, 2, 3, 4), ('HYPE', 'ZEC', 'BTC', 'ENA'))},
                'multi': {'xhair': True, 'sym': False, 'draw': False, 'flip': False, 'cf3': 'fp'}}]
def preset(main, extra=None):
    items = {'tqi-charts:v1': main, **(extra or {})}
    sets = ' '.join("localStorage.setItem(%s, %s);" % (json.dumps(k), json.dumps(json.dumps(v))) for k, v in items.items())
    return "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); %s }" % sets
PER = "(() => { const i = tqi.state.indicators.find(x => x.type === 'tvwap'); const d = i && tqi.data.get(i.uid); return d ? d.per.map(x => x.P.tag) : null; })()"
LINES = "[...new Set(tqi.overlay.scene.lines.map(l => l.name).filter(n => /^[WMQY] /.test(n || '')))].sort()"
TITLE = "[...document.querySelectorAll('#legend .lg-title')].map(x => x.textContent).filter(t => t.startsWith('VWAP'))"
CELL = "tqi.state.base + ' ' + tqi.state.tf + ' ' + tqi.state.template"
TAGS = {'1m': 'W', '5m': 'W', '15m': 'W', '30m': 'W', '1h': 'M', '2h': 'M', '4h': 'Q', '12h': 'Q', '1D': 'Y', '1W': 'Y'}


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    def need(ok, msg):
        if not ok: bad.append(msg)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        def context(pre, w=1600, h=900):
            c = browser.new_context(viewport={'width': w, 'height': h}, locale='de-DE', timezone_id='Europe/Berlin')
            c.add_init_script(FAKE_WS.replace('%LAST%', str(LAST)))
            if pre: c.add_init_script(pre)
            c.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), route_handler)
            c.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
            c.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
            c.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), v193b.other)
            return c
        log = lambda tag: (lambda m: errors.append(f'[{tag}] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        names = []
        def dialog(d):
            if d.type == 'prompt': d.accept(names.pop(0) if names else 'Layout')
            else: d.accept()
        def page(ctx, tag, url=URL):
            p = ctx.new_page(); p.on('console', log(tag)); p.on('pageerror', lambda e: errors.append(f'[pageerror {tag}] {e}')); p.on('dialog', dialog)
            p.goto(url)
            return p
        ready = lambda pg, n=50: pg.wait_for_function(f'window.tqi && tqi.bars.length > {n}', timeout=40000)
        def settle(f, tf, tag):
            f.wait_for_function(f"tqi.state.tf === '{tf}' && tqi.bars.length > 50 && (() => {{ const i = tqi.state.indicators.find(x => x.type === 'tvwap'); const d = i && tqi.data.get(i.uid); return !!d && d.per.length === 1 && d.per[0].P.tag === '{tag}' && Number.isFinite(d.per[0].vwap[d.per[0].vwap.length - 1]); }})()", timeout=40000)

        # ================================================================ A) + B) ein Chart, „Automatisch“
        ctx = context(preset(MAIN_AUTO))
        p = page(ctx, 'chart'); ready(p, 100); p.wait_for_timeout(1200)
        R['zuordnung'] = p.evaluate("async () => { const m = await import('./js/indicators.js'); const u = await import('./js/util.js'); return Object.fromEntries(u.TIMEFRAMES.map(t => [t.id, m.tvAutoKey(t.id)])); }")
        need(R['zuordnung'] == {'1m': 'w', '3m': 'w', '5m': 'w', '15m': 'w', '30m': 'w', '1h': 'm', '2h': 'm', '4h': 'q', '6h': 'q', '12h': 'q', '1D': 'y', '1W': 'y', '1M': 'y'}, 'Zuordnung Zeiteinheit → Periode falsch: ' + str(R['zuordnung']))
        R['auto'] = {}
        for tf in ('15m', '30m', '1h', '4h', '1D'):
            if p.evaluate("tqi.state.tf") != tf: p.evaluate(f"tqi.setTf('{tf}')")
            settle(p, tf, TAGS[tf]); p.wait_for_timeout(500)
            R['auto'][tf] = [p.evaluate(PER), p.evaluate(LINES), p.evaluate(TITLE)]
            t = TAGS[tf]
            need(R['auto'][tf] == [[t], sorted([f'{t} VAH', f'{t} VAL', f'{t} VWAP']), [f'VWAP {t} (auto) · Previous']], f'Automatisch auf {tf} falsch: ' + str(R['auto'][tf]))
        # Werte wie mit dem einzelnen Haken (1h → Monat)
        p.evaluate("tqi.setTf('1h')"); settle(p, '1h', 'M'); p.wait_for_timeout(400)
        last = "(() => { const d = tqi.data.get('tv1').per[0]; return [d.vwap[d.vwap.length - 1], d.sd[d.sd.length - 1], d.prev.length]; })()"
        a = p.evaluate(last)
        p.evaluate("tqi.updateIndicator('tv1', { ...tqi.state.indicators[0].s, auto: false, w: false, m: true, q: false, y: false })")
        p.wait_for_function("document.querySelector('#legend .lg-title')?.textContent === 'VWAP M · Previous'", timeout=20000); p.wait_for_timeout(600)
        b = p.evaluate(last)
        R['wie_haken'] = [a, b]
        need(a[2] >= 1 and abs(a[0] - b[0]) / b[0] < 2e-4 and abs(a[1] - b[1]) / b[1] < 5e-3, 'Automatisch (1h) rechnet anders als der Haken „Monat“: ' + str(R['wie_haken']))
        # ohne „Automatisch“ wie bisher: alle angehakten Perioden
        p.evaluate("tqi.updateIndicator('tv1', { ...tqi.state.indicators[0].s, auto: false, w: true, m: true, q: true, y: true })")
        p.wait_for_function("(() => { const d = tqi.data.get('tv1'); return d && d.per.length === 4; })()", timeout=40000); p.wait_for_timeout(500)
        R['wie_bisher'] = [p.evaluate(PER), p.evaluate(TITLE)]
        need(R['wie_bisher'] == [['W', 'M', 'Q', 'Y'], ['VWAP W M Q Y · Previous']], 'Ohne „Automatisch“ nicht wie bisher: ' + str(R['wie_bisher']))
        # Einstellungen: Haken gesperrt, solange „Automatisch“ an ist
        p.evaluate("tqi.ui.openIndicatorSettings('tv1')"); p.wait_for_selector('input[data-k="auto"]'); p.wait_for_timeout(300)
        dis = "['w', 'm', 'q', 'y'].map(k => document.querySelector(`input[data-k=\"${k}\"]`).disabled)"
        R['dialog_aus'] = [p.evaluate("document.querySelector('input[data-k=\"auto\"]').checked"), p.evaluate(dis)]
        p.evaluate("document.querySelector('input[data-k=\"auto\"]').click()"); p.wait_for_timeout(500)
        R['dialog_an'] = [p.evaluate("document.querySelector('input[data-k=\"auto\"]').checked"), p.evaluate(dis), p.evaluate("[...document.querySelectorAll('input[data-k=\"w\"], input[data-k=\"y\"]')].map(x => x.closest('.f-row').classList.contains('off'))")]
        need(R['dialog_aus'] == [False, [False] * 4] and R['dialog_an'] == [True, [True] * 4, [True, True]], 'Einstellungen: Sperre der Haken W / M / Q / Y falsch: ' + str([R['dialog_aus'], R['dialog_an']]))
        p.screenshot(path=os.path.join(OUT, 'v1912_01_einstellungen_automatisch.png'))
        settle(p, '1h', 'M')
        need(p.evaluate("tqi.state.indicators[0].s.auto") is True and p.evaluate(TITLE) == ['VWAP M (auto) · Previous'], 'Haken „Automatisch“ im Fenster wirkt nicht: ' + str(p.evaluate(TITLE)))
        p.keyboard.press('Escape'); p.wait_for_timeout(300)
        # Vorlage „4 Zeiteinheiten“ im einzelnen Chart wählbar
        R['vorlage'] = p.evaluate("(() => { tqi.applyTemplate('mtf'); return [tqi.state.template, tqi.state.indicators.map(i => [i.type, i.s.auto]), tqi.tplName ? tqi.tplName('mtf') : null]; })()")
        need(R['vorlage'][:2] == ['mtf', [['tvwap', True]]], 'Vorlage „4 Zeiteinheiten“ falsch: ' + str(R['vorlage']))
        ctx.close()

        # ================================================================ C) Layout „4 Zeiteinheiten“
        ctx = context(preset(MAIN_OLD, {'tqi-charts:multi': OLD_MULTI, 'tqi-charts:layouts': OLD_LAYOUTS}))
        h = page(ctx, 'mtf', URL + '?multi=mtf'); h.wait_for_timeout(1500)
        cells = lambda: h.frames[1:]
        need(len(cells()) == 4, 'Layout „4 Zeiteinheiten“ hat nicht 4 Zellen: ' + str(len(cells())))
        R['adressen'] = [re.sub(r'^.*index\.html', '', f.url) for f in cells()]
        need(R['adressen'] == [f'?slot={21 + i}&embed=1&tpl=mtf&pin=1&tf={tf}' for i, tf in enumerate(('30m', '1h', '4h', '1D'))], 'Adressen der Zellen falsch: ' + str(R['adressen']))
        want = [('30m', 'W'), ('1h', 'M'), ('4h', 'Q'), ('1D', 'Y')]
        for f in cells(): f.wait_for_function('window.tqi && tqi.bars.length > 50', timeout=40000)
        for f, (tf, tag) in zip(cells(), want): settle(f, tf, tag)
        h.wait_for_timeout(1500)
        R['zellen'] = [[f.evaluate(CELL), f.evaluate(PER), f.evaluate(TITLE), f.evaluate("tqi.state.indicators.map(i => [i.type, i.s.auto])"), f.evaluate("tqi.state.theme")] for f in cells()]
        need(R['zellen'] == [[f'BTC {tf} mtf', [tag], [f'VWAP {tag} (auto) · Previous'], [['tvwap', True]], 'light'] for tf, tag in want], 'Zellen des Layouts falsch: ' + str(R['zellen']))
        uids = [f.evaluate("tqi.state.indicators[0].uid") for f in cells()]
        need(len(set(uids)) == 1, 'Die vier Zellen teilen nicht dieselbe Indikator-Liste: ' + str(uids))
        st = h.evaluate("({ main: JSON.parse(localStorage.getItem('tqi-charts:v1')), s2: localStorage.getItem('tqi-charts:v1:s2'), s21: !!localStorage.getItem('tqi-charts:v1:s21'), multi: JSON.parse(localStorage.getItem('tqi-charts:multi')), lay: JSON.parse(localStorage.getItem('tqi-charts:layouts')) })")
        R['speicher'] = [st['main']['tf'], st['main']['template'], st['s2'], st['s21'], st['multi'], st['lay'][0]['multi']]
        need(st['main']['tf'] == '15m' and st['main']['template'] == 'bild' and st['s2'] is None and st['s21'] is True, 'Haupt-Chart oder 2 × 2 wurden angefasst: ' + str(R['speicher'][:4]))
        m = st['multi']
        need(m.get('xhair') is False and m.get('v12') == 1 and m.get('symMtf') is True and m.get('sym') is False, 'Schalter falsch (Fadenkreuz aus, Symbol im Layout an, im 2 × 2 aus): ' + str(m))
        need(st['lay'][0]['multi']['xhair'] is False and st['lay'][0]['multi']['sym'] is False and st['lay'][0]['cells']['1']['base'] == 'HYPE', 'Gespeichertes Layout: Fadenkreuz nicht ausgeschaltet oder Rest verändert: ' + str(st['lay'][0]))
        R['leiste'] = h.evaluate("({ on: document.querySelector('.mh-bar [data-lay].on')?.dataset.lay, n: document.querySelectorAll('.mh-bar [data-lay]').length, xhair: document.querySelector('[data-c=\"xhair\"]').checked, sym: document.querySelector('[data-c=\"symMtf\"]')?.checked, breit: document.querySelector('.mh-bar').scrollWidth <= document.querySelector('.mh-bar').clientWidth, titel: document.title })")
        # (ab 1.9.15 neun Layout-Knöpfe: „Ausführung“ ist dazugekommen)
        need(R['leiste'] == {'on': 'mtf', 'n': 9, 'xhair': False, 'sym': True, 'breit': True, 'titel': R['leiste']['titel']} and R['leiste']['titel'].startswith('TQI Charts · 4 Zeiteinheiten'), 'Leiste der Layout-Seite falsch: ' + str(R['leiste']))
        h.wait_for_timeout(800); h.screenshot(path=os.path.join(OUT, 'v1912_02_vier_zeiteinheiten_hell.png'))
        # gleich nach dem Öffnen speicherbar (jede Zelle hat ihren Stand schon abgelegt)
        names.append('Sofort')
        h.click('#mhLay'); h.wait_for_timeout(300); h.click('#mhLayMenu [data-lsave]'); h.wait_for_timeout(500)
        R['sofort'] = h.evaluate("(() => { const l = JSON.parse(localStorage.getItem('tqi-charts:layouts')); const x = l.find(y => y.name === 'Sofort'); const r = [document.getElementById('mhMsg').textContent, x ? Object.keys(x.cells) : null]; localStorage.setItem('tqi-charts:layouts', JSON.stringify(l.filter(y => y.name !== 'Sofort'))); return r; })()")
        need(R['sofort'] == ['Layout „Sofort“ gespeichert', ['21', '22', '23', '24']], 'Layout lässt sich direkt nach dem Öffnen nicht vollständig speichern: ' + str(R['sofort']))

        # ---------- D) Fadenkreuz bleibt im eigenen Chart
        def hover(i, fx=0.5, fy=0.5):
            bx = h.query_selector(f'.mh-cell:nth-child({i})').bounding_box()
            h.mouse.move(bx['x'] + bx['width'] * (fx - 0.03), bx['y'] + bx['height'] * fy); h.wait_for_timeout(120)
            h.mouse.move(bx['x'] + bx['width'] * fx, bx['y'] + bx['height'] * fy); h.wait_for_timeout(500)
        cross = lambda: [f.evaluate("tqi.crossIdx != null") for f in cells()]
        hover(1); R['kreuz_aus'] = cross()
        need(R['kreuz_aus'] == [True, False, False, False], 'Fadenkreuz bewegt sich in anderen Charts mit: ' + str(R['kreuz_aus']))
        h.screenshot(path=os.path.join(OUT, 'v1912_03_fadenkreuz_nur_eigener_chart.png'))
        h.check('[data-c="xhair"]', force=True); h.wait_for_timeout(200)
        hover(1, 0.4); R['kreuz_an'] = cross()
        need(R['kreuz_an'] == [True, True, True, True], 'Schalter „Fadenkreuz koppeln“ koppelt nicht: ' + str(R['kreuz_an']))
        h.reload(); h.wait_for_timeout(1200)
        for f, (tf, tag) in zip(cells(), want): settle(f, tf, tag)
        need(h.evaluate("document.querySelector('[data-c=\"xhair\"]').checked") is True, 'Gewählte Kopplung geht beim Neuladen verloren (Umstellung läuft mehrfach)')
        h.uncheck('[data-c="xhair"]', force=True); h.wait_for_timeout(200)
        h.mouse.move(5, 5); h.wait_for_timeout(300)

        # ---------- Coin-Wechsel gilt für alle vier, Vorlage bleibt
        cells()[1].evaluate("tqi.setSymbol('ETH')")
        for f, (tf, tag) in zip(cells(), want):
            f.wait_for_function("tqi.state.base === 'ETH' && tqi.bars.length > 50", timeout=40000); settle(f, tf, tag)
        h.wait_for_timeout(600)
        R['coin_alle'] = [[f.evaluate(CELL), f.evaluate(PER)] for f in cells()]
        need(R['coin_alle'] == [[f'ETH {tf} mtf', [tag]] for tf, tag in want], 'Coin-Wechsel gilt nicht für alle vier Charts: ' + str(R['coin_alle']))
        # Schalter aus: nur die eine Zelle; der Schalter des 2 × 2 bleibt aus
        h.uncheck('[data-c="symMtf"]', force=True); h.wait_for_timeout(200)
        cells()[0].evaluate("tqi.setSymbol('SOL')"); cells()[0].wait_for_function("tqi.state.base === 'SOL' && tqi.bars.length > 50", timeout=40000); h.wait_for_timeout(1200)
        R['coin_einzeln'] = [f.evaluate("tqi.state.base") for f in cells()] + [h.evaluate("JSON.parse(localStorage.getItem('tqi-charts:multi')).sym"), h.evaluate("JSON.parse(localStorage.getItem('tqi-charts:multi')).symMtf")]
        need(R['coin_einzeln'] == ['SOL', 'ETH', 'ETH', 'ETH', False, False], 'Schalter „Symbol koppeln“ im Layout falsch: ' + str(R['coin_einzeln']))
        h.check('[data-c="symMtf"]', force=True); h.wait_for_timeout(200)
        cells()[0].evaluate("tqi.setSymbol('BTC')")
        for f, (tf, tag) in zip(cells(), want):
            f.wait_for_function("tqi.state.base === 'BTC' && tqi.bars.length > 50", timeout=40000); settle(f, tf, tag)
        # eigene Indikatoren je Symbol (alte Art): die Vorlage der Zelle bleibt trotzdem
        R['fest'] = cells()[3].evaluate("(() => { const st = tqi.state; st.symMem = true; st.perSym = { 'coin:XRP': { tpl: 'leer', ind: [], k: 'coin', t: 1 } }; const sw = tqi._swapSymbolSet('XRP', 'binance-perp'); st.symMem = false; st.perSym = {}; return [sw, st.template, st.indicators.length]; })()")
        need(R['fest'] == [False, 'mtf', 1], 'Vorlage der Zelle bleibt beim Symbolwechsel nicht: ' + str(R['fest']))
        # andere Zeiteinheit in einer Zelle: der VWAP geht mit
        cells()[0].evaluate("tqi.setTf('4h')"); settle(cells()[0], '4h', 'Q'); h.wait_for_timeout(400)
        R['tf_wechsel'] = cells()[0].evaluate(TITLE)
        need(R['tf_wechsel'] == ['VWAP Q (auto) · Previous'], 'VWAP folgt der Zeiteinheit der Zelle nicht: ' + str(R['tf_wechsel']))
        cells()[0].evaluate("tqi.setTf('30m')"); settle(cells()[0], '30m', 'W'); h.wait_for_timeout(800)

        # ---------- speichern, verstellen, neu laden (kein Zurücksetzen), laden
        names.append('Top-down')
        h.click('#mhLay'); h.wait_for_timeout(300); h.click('#mhLayMenu [data-lsave]'); h.wait_for_timeout(600)
        LT = h.evaluate("JSON.parse(localStorage.getItem('tqi-charts:layouts')).find(x => x.name === 'Top-down')")
        R['gespeichert'] = [LT['lay'], {k: [v['base'], v['tf'], v['template']] for k, v in LT['cells'].items()}, LT['multi']]
        need(LT['lay'] == 'mtf' and R['gespeichert'][1] == {str(21 + i): ['BTC', tf, 'mtf'] for i, (tf, _) in enumerate(want)} and LT['multi']['symMtf'] is True and LT['multi']['xhair'] is False and LT['multi']['sym'] is False, 'Layout „4 Zeiteinheiten“ falsch gespeichert: ' + str(R['gespeichert']))
        h.click('#mhLay'); h.wait_for_timeout(300)
        R['menue'] = h.evaluate("[...document.querySelectorAll('#mhLayMenu [data-lload]')].map(x => x.innerText.replace(/\\n/g, ' | '))")
        need('Top-down | 4 Zeiteinheiten · BTC 30m, BTC 1h, BTC 4h, BTC 1D' in R['menue'], 'Menü zeigt das gespeicherte Layout nicht richtig: ' + str(R['menue']))
        h.mouse.click(700, 500); h.wait_for_timeout(200)
        cells()[3].evaluate("tqi.setTf('1W')"); settle(cells()[3], '1W', 'Y'); h.wait_for_timeout(900)
        h.reload(); h.wait_for_timeout(1200)
        for f in cells(): f.wait_for_function('window.tqi && tqi.bars.length > 20', timeout=40000)
        R['nach_neuladen'] = [f.evaluate(CELL) for f in cells()]
        need(R['nach_neuladen'] == ['BTC 30m mtf', 'BTC 1h mtf', 'BTC 4h mtf', 'BTC 1W mtf'], 'Neuladen setzt die Zellen zurück: ' + str(R['nach_neuladen']))
        h.click('#mhLay'); h.wait_for_timeout(300)
        with h.expect_navigation(): h.evaluate("[...document.querySelectorAll('#mhLayMenu [data-lload]')].find(x => x.innerText.includes('Top-down')).click()")
        h.wait_for_timeout(1200)
        for f, (tf, tag) in zip(cells(), want): settle(f, tf, tag)
        R['geladen'] = [f.evaluate(CELL) for f in cells()]
        need(R['geladen'] == [f'BTC {tf} mtf' for tf, _ in want] and h.evaluate("localStorage.getItem('tqi-charts:layout-apply')") is None, 'Laden des gespeicherten Layouts falsch: ' + str(R['geladen']))

        # ---------- das Layout 2 × 2 bleibt, wie es war (Haupt-Chart, andere Zeiteinheiten, VWAP wie in der Vorlage)
        with h.expect_navigation(): h.click('.mh-bar [data-lay="4"]')
        h.wait_for_timeout(1200)
        for f in cells(): f.wait_for_function('window.tqi && tqi.bars.length > 50', timeout=40000)
        cells()[1].wait_for_function("(() => { const d = tqi.data.get(tqi.state.indicators.find(x => x.type === 'tvwap')?.uid); return d && d.per.length === 4; })()", timeout=40000); h.wait_for_timeout(800)
        R['zwei_mal_zwei'] = [[re.sub(r'^.*index\.html', '', f.url), f.evaluate(CELL)] for f in cells()] + [cells()[1].evaluate(PER), h.evaluate("[document.querySelector('[data-c=\"xhair\"]').checked, document.querySelector('[data-c=\"sym\"]').checked]")]
        need(R['zwei_mal_zwei'] == [[f'?slot={i + 1}&embed=1', f'BTC {tf} bild'] for i, tf in enumerate(('15m', '1h', '4h', '1D'))] + [['W', 'M', 'Q', 'Y'], [False, False]], 'Layout 2 × 2 hat sich geändert: ' + str(R['zwei_mal_zwei']))
        hover(1); R['kreuz_2x2'] = cross()
        need(R['kreuz_2x2'] == [True, False, False, False], 'Fadenkreuz im 2 × 2 bewegt sich in anderen Charts mit: ' + str(R['kreuz_2x2']))
        h.close()

        # ---------- E) Layout-Menü im einzelnen Chart
        p = page(ctx, 'menue'); ready(p, 100); p.wait_for_timeout(800)
        p.click('#layoutBtn'); p.wait_for_timeout(300)
        R['chart_menue'] = p.evaluate("[...document.querySelectorAll('.pop [data-lay]')].map(x => [x.dataset.lay, x.innerText.trim().slice(0, 44), !!x.querySelector('svg')])")
        need(any(x[0] == 'mtf' and x[1].startswith('4 Zeiteinheiten: 30 Min. · 1 Std. · 4 Std.') and x[2] for x in R['chart_menue']) and [x[0] for x in R['chart_menue']] == ['2h', '2v', '3', '4', 'mtf', 'ex', 'cf', 'of', 'of4'], 'Layout-Menü im Chart ohne „4 Zeiteinheiten“: ' + str(R['chart_menue']))
        p.screenshot(path=os.path.join(OUT, 'v1912_04_layout_menue.png'))
        with p.expect_navigation(): p.click('.pop [data-lay="mtf"]')
        p.wait_for_timeout(1200)
        need(p.evaluate("location.search") == '?multi=mtf' and len(p.frames) == 5, 'Eintrag „4 Zeiteinheiten“ öffnet die Layout-Seite nicht')
        ctx.close()

        # ================================================================ dunkel, schmaler Bildschirm, neuer Nutzer ohne gespeicherten Stand
        ctx = context(preset({**MAIN_OLD, 'theme': 'dark', 'base': 'ETH'}), 1366, 768)
        d = page(ctx, 'dunkel', URL + '?multi=mtf'); d.wait_for_timeout(1500)
        fr = d.frames[1:]
        for f, (tf, tag) in zip(fr, want): settle(f, tf, tag)
        d.wait_for_timeout(1500)
        R['dunkel'] = [[f.evaluate(CELL), f.evaluate("tqi.state.theme")] for f in fr] + [d.evaluate("document.querySelector('.mh-bar').scrollWidth <= document.querySelector('.mh-bar').clientWidth")]
        need(R['dunkel'] == [[f'ETH {tf} mtf', 'dark'] for tf, _ in want] + [True], 'Dunkles Design / Coin des Haupt-Charts / Leiste bei 1366 px falsch: ' + str(R['dunkel']))
        d.screenshot(path=os.path.join(OUT, 'v1912_05_vier_zeiteinheiten_dunkel_1366.png'))
        ctx.close()
        ctx = context(None, 1280, 720)
        n = page(ctx, 'neu', URL + '?multi=mtf'); n.wait_for_timeout(1500)
        fr = n.frames[1:]
        for f, (tf, tag) in zip(fr, want): settle(f, tf, tag)
        R['neu'] = [f.evaluate(CELL) for f in fr] + [n.evaluate("JSON.parse(localStorage.getItem('tqi-charts:multi')).xhair"), n.evaluate("document.querySelector('.mh-bar').scrollWidth <= document.querySelector('.mh-bar').clientWidth")]
        need(R['neu'] == [f'BTC {tf} mtf' for tf, _ in want] + [False, True], 'Neuer Nutzer: Layout / Fadenkreuz / Leiste bei 1280 px falsch: ' + str(R['neu']))
        n.screenshot(path=os.path.join(OUT, 'v1912_06_neuer_nutzer_1280.png'))
        ctx.close()
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]
    R['probleme'] = bad
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str)[:9000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
