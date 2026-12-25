# Tests für Version 1.9.10
#  A) Handy – Fadenkreuz: ein Finger verschiebt immer den Chart (auch nach langem Drücken), das Kreuz hängt nicht mehr
#     am Finger; Antippen setzt es, beim Verschieben bleibt es stehen, dieselbe Stelle noch einmal = weg. PC unverändert.
#  B) Vorlage „Footprint weiß (Delta + Tape)“: weiß, Footprint Delta je Stufe in voller Farbe (positiv hellgrau, negativ
#     schwarz, Zahlen weiß), Tape in denselben Farben; beim Auswählen 1 Min., hineingezoomt, am PC Tape offen; bleibt nach
#     Coin-Wechsel und Neuladen hineingezoomt; Tape-Farben in den Chart-Einstellungen; zurück zum Design beim Wechsel der
#     Vorlage; Handy; Layout „Coin-Orderflow“ (Tape folgt der Footprint-Zelle).
# Aufruf: python3 test/v1910.py  → Screenshots in test/out/v1910_*.png
import io, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, route_handler
from v16 import FAKE_WS, LAST
import v193b
from PIL import Image
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1}
GREY, BLACK = '#a3a6af', '#000000'
RGB_GREY, RGB_BLACK = 'rgb(163, 166, 175)', 'rgb(0, 0, 0)'


def preset(main):
    return "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); localStorage.setItem('tqi-charts:v1', %s); }" % json.dumps(json.dumps(main))


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    def need(ok, msg):
        if not ok: bad.append(msg)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])

        def context(main, mobile=False):
            kw = dict(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True) if mobile else dict(viewport={'width': 1500, 'height': 900})
            c = browser.new_context(locale='de-DE', timezone_id='Europe/Berlin', **kw)
            c.add_init_script(FAKE_WS.replace('%LAST%', str(LAST)))
            c.add_init_script(preset(main))
            c.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), route_handler)
            c.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
            c.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
            c.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), v193b.other)
            return c
        def pick(pg, key, tap=False):
            """Vorlage im Menü wählen. Ab 1.9.14 stehen dort nur die drei Haupt-Vorlagen und die aktive; alle anderen
            liegen unter „Weitere Vorlagen …“."""
            go = pg.tap if tap else pg.click
            if not pg.evaluate("!!document.querySelector('.pop .mi.tpl, #modal .mi.tpl')"): pg.click('#tplBtn'); pg.wait_for_timeout(250)
            if not pg.evaluate("!!document.querySelector('.mi.tpl[data-tpl=\"%s\"]')" % key): go('.mi.act[data-act="more"]'); pg.wait_for_timeout(350)
            go('.mi.tpl[data-tpl="%s"]' % key)
        def page_of(c, tag, url=URL):
            p = c.new_page()
            p.on('console', lambda m: errors.append(f'[{tag}] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
            p.on('pageerror', lambda e: errors.append(f'[pageerror {tag}] {e}'))
            p.on('dialog', lambda d: d.accept())
            p.goto(url)
            return p
        ready = lambda p: (p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=30000), p.wait_for_timeout(1500))

        # =================================================================== A) Handy: Fadenkreuz
        plain = {**V, 'template': 'leer', 'theme': 'light', 'tf': '15m', 'rightOpen': False, 'market': 'binance-perp', 'base': 'BTC', 'symMem': False, 'watchlist': ['BTC', 'ETH'], 'tabsOn': False, 'indicators': [], 'fpAuto': False}
        mc = context(plain, mobile=True)
        m = page_of(mc, 'handy'); ready(m)
        cdp = mc.new_cdp_session(m)
        b = m.locator('#chart').bounding_box()
        R['option'] = m.evaluate("tqi.chart.options().trackingMode")
        need(R['option'].get('longTap') is False, 'Option trackingMode.longTap ist nicht aus: ' + str(R['option']))
        m.evaluate("window.__x = []; tqi.chart.subscribeCrosshairMove(p => __x.push(p && p.point ? [Math.round(p.point.x), Math.round(p.point.y)] : null))")
        def touch(kind, x=None, y=None):
            cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [] if x is None else [{'x': x, 'y': y, 'id': 1}]})
        def drag(hold_ms, dx, x0=None, y0=None, steps=8):
            x0 = x0 or b['x'] + b['width'] * 0.62; y0 = y0 or b['y'] + b['height'] * 0.55
            m.evaluate("__x.length = 0")
            r0 = m.evaluate("tqi.chart.timeScale().getVisibleLogicalRange()")
            touch('touchStart', x0, y0); m.wait_for_timeout(hold_ms)
            for i in range(1, steps + 1):
                touch('touchMove', x0 + dx * i / steps, y0); m.wait_for_timeout(16)
            touch('touchEnd'); m.wait_for_timeout(700)
            r1 = m.evaluate("tqi.chart.timeScale().getVisibleLogicalRange()")
            return {'scroll': round(r1['from'] - r0['from'], 1), 'kreuz': len([p for p in m.evaluate("__x") if p])}
        ST = "({ tap: tqi._tapCross && [Math.round(tqi._tapCross.x), Math.round(tqi._tapCross.y)], idx: tqi.crossIdx, xh: document.getElementById('legend')?.classList.contains('xhair') })"
        R['ziehen'] = [drag(20, 120), drag(450, 120), drag(20, 120), drag(900, -120)]
        need(all(abs(g['scroll']) >= 5 for g in R['ziehen']), 'Ein Finger verschiebt den Chart nicht immer (auch nach langem Drücken): ' + str(R['ziehen']))
        need(all(g['kreuz'] == 0 for g in R['ziehen']) and m.evaluate(ST) == {'tap': None, 'idx': None, 'xh': False}, 'Beim Verschieben bewegt sich ein Fadenkreuz mit: ' + str(R['ziehen']) + ' ' + str(m.evaluate(ST)))
        # Antippen setzt das Kreuz, Verschieben lässt es an seiner Stelle
        tx, ty = b['x'] + 150, b['y'] + 300
        m.touchscreen.tap(tx, ty); m.wait_for_timeout(500)
        R['angetippt'] = m.evaluate(ST)
        need(R['angetippt']['tap'] == [150, 300] and R['angetippt']['idx'] is not None and R['angetippt']['xh'], 'Antippen setzt das Fadenkreuz nicht: ' + str(R['angetippt']))
        m.screenshot(path=os.path.join(OUT, 'v1910_01_handy_kreuz.png'))
        img = Image.open(io.BytesIO(m.screenshot())).convert('RGB')
        # waagerechte und senkrechte Linie des Kreuzes an der angetippten Stelle (gestrichelt: irgendwo auf der Linie nicht weiß)
        row = [img.getpixel((x, int(ty * 2))) for x in range(20, 560, 1)]
        dark = lambda px: sum(1 for c in px if sum(c) < 600)
        # die senkrechte Linie rastet auf die Kerzenmitte ein: in der Nähe der angetippten Stelle suchen
        col = max((dark([img.getpixel((x, y)) for y in range(int(b['y'] * 2) + 150, int((b['y'] + b['height']) * 2) - 150)]) for x in range(int(tx * 2) - 16, int(tx * 2) + 17)))
        R['linien'] = [dark(row), col]
        need(R['linien'][0] > 60 and R['linien'][1] > 100, 'Das Fadenkreuz ist an der angetippten Stelle nicht zu sehen: ' + str(R['linien']))
        g1 = drag(20, 110, b['x'] + 250, b['y'] + 480); s1 = m.evaluate(ST)
        g2 = drag(450, 110, b['x'] + 250, b['y'] + 480); s2 = m.evaluate(ST)
        R['ziehen_mit_kreuz'] = [g1, s1, g2, s2]
        need(abs(g1['scroll']) >= 5 and abs(g2['scroll']) >= 5 and s1['tap'] == [150, 300] and s2['tap'] == [150, 300], 'Mit gesetztem Kreuz: Chart verschiebt sich nicht oder das Kreuz wandert mit: ' + str(R['ziehen_mit_kreuz']))
        need(s1['idx'] != R['angetippt']['idx'] and s2['idx'] != s1['idx'], 'Die Legende folgt nicht der Kerze unter dem stehenden Kreuz: ' + str([R['angetippt']['idx'], s1['idx'], s2['idx']]))
        img = Image.open(io.BytesIO(m.screenshot())).convert('RGB')
        R['linie_nach_ziehen'] = dark([img.getpixel((x, int(ty * 2))) for x in range(20, 560, 1)])
        need(R['linie_nach_ziehen'] > 60, 'Nach dem Verschieben ist das Kreuz nicht mehr an seiner Stelle zu sehen: ' + str(R['linie_nach_ziehen']))
        m.touchscreen.tap(tx + 80, ty + 120); m.wait_for_timeout(400)
        R['woanders'] = m.evaluate(ST)
        need(R['woanders']['tap'] == [230, 420], 'Woanders antippen versetzt das Kreuz nicht: ' + str(R['woanders']))
        m.touchscreen.tap(tx + 84, ty + 124); m.wait_for_timeout(400)   # 0,4 s nach dem Setzen = Doppeltipp
        R['weg'] = m.evaluate(ST)
        need(R['weg'] == {'tap': None, 'idx': None, 'xh': False}, 'Dieselbe Stelle noch einmal (schnell, Doppeltipp) blendet das Kreuz nicht aus: ' + str(R['weg']))
        m.wait_for_timeout(700); m.touchscreen.tap(tx, ty); m.wait_for_timeout(900)
        need(m.evaluate(ST)['tap'] == [150, 300], 'Kreuz lässt sich nach dem Ausblenden nicht wieder setzen')
        m.touchscreen.tap(tx + 3, ty - 4); m.wait_for_timeout(900)                  # langsam (kein Doppeltipp)
        need(m.evaluate(ST) == {'tap': None, 'idx': None, 'xh': False}, 'Dieselbe Stelle noch einmal (langsam) blendet das Kreuz nicht aus: ' + str(m.evaluate(ST)))
        # Coin-Wechsel räumt das Kreuz ab
        m.wait_for_timeout(700); m.touchscreen.tap(tx, ty); m.wait_for_timeout(300)
        need(m.evaluate(ST)['tap'] == [150, 300], 'Kreuz vor dem Coin-Wechsel nicht gesetzt')
        m.evaluate("tqi.setSymbol('ETH')"); m.wait_for_function("tqi.state.base === 'ETH' && tqi.bars.length > 100", timeout=20000); m.wait_for_timeout(600)
        need(m.evaluate(ST) == {'tap': None, 'idx': None, 'xh': False}, 'Nach dem Coin-Wechsel steht das Kreuz noch: ' + str(m.evaluate(ST)))
        # Zeichnen am Handy: das Antippen gehört der Zeichnung, kein Kreuz-Merker
        m.evaluate("tqi.drawings.setTool ? tqi.drawings.setTool('hline') : (tqi.drawings.tool = 'hline')"); m.wait_for_timeout(200)
        m.touchscreen.tap(tx, ty + 60); m.wait_for_timeout(500)
        R['zeichnen'] = m.evaluate("[tqi._tapCross, tqi.drawings.items.length, tqi.drawings.tool]")
        need(R['zeichnen'][0] is None, 'Beim Zeichnen setzt das Antippen zusätzlich das Kreuz: ' + str(R['zeichnen']))
        mc.close()

        # ---- A2) Antippen ist robust: langsam gedrückt, schnell woanders, nach dem Zoomen, im Indikator-Feld, auf einer Zeichnung
        mc = context({**plain, 'indicators': [{'uid': 'r1', 'type': 'rsi', 'visible': True, 's': {}}]}, mobile=True)
        m = page_of(mc, 'handy2'); ready(m)
        cdp = mc.new_cdp_session(m)
        b = m.locator('#chart').bounding_box()
        def touches(kind, pts):
            cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(pts)]})
        ST2 = "({ tap: tqi._tapCross && [Math.round(tqi._tapCross.x), Math.round(tqi._tapCross.y), tqi._tapCross.pane], idx: tqi.crossIdx, xh: document.getElementById('legend')?.classList.contains('xhair') })"
        tx, ty = b['x'] + 150, b['y'] + 200
        # langsam antippen: 0,6 s halten, ohne zu bewegen (früher startete das den Fadenkreuz-Modus, ohne ihn passierte gar nichts)
        touches('touchStart', [(tx, ty)]); m.wait_for_timeout(600); touches('touchEnd', []); m.wait_for_timeout(500)
        R['langsam'] = m.evaluate(ST2)
        need(R['langsam']['tap'] == [150, 200, 0] and R['langsam']['xh'], 'Langsames Antippen (0,6 s gedrückt) setzt das Kreuz nicht: ' + str(R['langsam']))
        # zweimal schnell hintereinander an verschiedenen Stellen: auch das zweite Antippen zählt
        m.wait_for_timeout(800)
        m.touchscreen.tap(tx + 10, ty + 40); m.wait_for_timeout(150); m.touchscreen.tap(tx + 130, ty + 90); m.wait_for_timeout(500)
        R['schnell_woanders'] = m.evaluate(ST2)
        need(R['schnell_woanders']['tap'] == [280, 290, 0], 'Schnelles zweites Antippen an anderer Stelle wird verschluckt: ' + str(R['schnell_woanders']))
        # mit zwei Fingern zoomen: das Kreuz bleibt, wie es ist (kein Setzen, kein Ausblenden)
        m.wait_for_timeout(800)
        sp0 = m.evaluate("tqi.chart.timeScale().options().barSpacing")
        for rest in (False, True):   # beide Finger auseinander / erster Finger ruht
            y0 = b['y'] + (300 if not rest else 290)
            touches('touchStart', [(b['x'] + 120, y0)]); m.wait_for_timeout(30)
            touches('touchStart', [(b['x'] + 120, y0), (b['x'] + 260, y0)]); m.wait_for_timeout(30)
            for k in range(1, 9):
                touches('touchMove', [(b['x'] + 120 - (0 if rest else 6 * k), y0), (b['x'] + 260 + 6 * k, y0)]); m.wait_for_timeout(16)
            touches('touchEnd', [(b['x'] + 120 - (0 if rest else 48), y0)]); m.wait_for_timeout(30)
            touches('touchEnd', []); m.wait_for_timeout(600)
        R['zoomen'] = [m.evaluate(ST2)['tap'], sp0, round(m.evaluate("tqi.chart.timeScale().options().barSpacing"), 2)]
        need(R['zoomen'][0] == [280, 290, 0] and R['zoomen'][2] > sp0 + 1, 'Zoomen mit zwei Fingern verstellt das Kreuz oder zoomt nicht: ' + str(R['zoomen']))
        m.touchscreen.tap(b['x'] + 284, b['y'] + 292); m.wait_for_timeout(900)
        need(m.evaluate(ST2)['tap'] is None, 'Kreuz nach dem Zoomen nicht ausblendbar')
        # Indikator-Feld (RSI): das Kreuz steht dort, wo getippt wurde (waagerechte Linie im RSI-Feld, nicht im Kerzen-Feld)
        ph = m.evaluate("tqi.chart.panes().map((p, i) => tqi.chart.paneSize(i).height)")
        y2 = b['y'] + ph[0] + ph[1] * 0.5
        m.touchscreen.tap(tx, y2); m.wait_for_timeout(600)
        R['rsi_feld'] = m.evaluate(ST2)
        m.screenshot(path=os.path.join(OUT, 'v1910_02_handy_kreuz_rsi.png'))
        img = Image.open(io.BytesIO(m.screenshot())).convert('RGB')
        dark = lambda px: sum(1 for c in px if sum(c) < 600)
        line = max(dark([img.getpixel((xx, int(y2 * 2) + dy)) for xx in range(20, 560)]) for dy in (-2, -1, 0, 1, 2))
        R['rsi_linie'] = line
        need(R['rsi_feld']['tap'] is not None and R['rsi_feld']['tap'][2] == 1 and abs(R['rsi_feld']['tap'][1] - ph[1] * 0.5) < 3 and R['rsi_feld']['xh'], 'Antippen im RSI-Feld setzt das Kreuz nicht dort: ' + str(R['rsi_feld']))
        need(line > 150, 'Im RSI-Feld ist die waagerechte Linie des Kreuzes nicht an der angetippten Höhe: ' + str(line))
        m.touchscreen.tap(tx, y2); m.wait_for_timeout(900)
        need(m.evaluate(ST2)['tap'] is None, 'Kreuz im RSI-Feld nicht ausblendbar')
        # eine Zeichnung antippen wählt sie nur aus – kein Kreuz; daneben tippen hebt die Auswahl auf und setzt das Kreuz
        m.evaluate("(() => { const d = tqi.drawings; const p = tqi.series.coordinateToPrice(260); const t = tqi.bars[tqi.bars.length - 30].t; d.items.push({ id: 'h1', type: 'hline', pts: [{ t, p }, { t, p }], color: '#7c3aed', width: 2 }); d._changed(); })()")
        m.wait_for_timeout(400)
        m.touchscreen.tap(b['x'] + 200, b['y'] + 260); m.wait_for_timeout(600)
        R['zeichnung'] = [m.evaluate(ST2)['tap'], m.evaluate("tqi.drawings.sel && tqi.drawings.sel.id")]
        need(R['zeichnung'] == [None, 'h1'], 'Zeichnung antippen: nicht nur ausgewählt: ' + str(R['zeichnung']))
        m.touchscreen.tap(b['x'] + 200, b['y'] + 120); m.wait_for_timeout(900)
        R['daneben'] = [m.evaluate(ST2)['tap'], m.evaluate("tqi.drawings.sel && tqi.drawings.sel.id")]
        need(R['daneben'] == [[200, 120, 0], None], 'Neben die Zeichnung tippen: ' + str(R['daneben']))
        mc.close()

        # PC: Maus wie bisher – das Kreuz folgt der Maus, ein Klick setzt keinen Handy-Merker
        dc = context(plain)
        d = page_of(dc, 'pc-maus'); ready(d)
        db = d.locator('#chart').bounding_box()
        d.mouse.move(db['x'] + 400, db['y'] + 300); d.wait_for_timeout(200)
        i1 = d.evaluate("tqi.crossIdx")
        d.mouse.move(db['x'] + 700, db['y'] + 350); d.wait_for_timeout(200)
        i2 = d.evaluate("tqi.crossIdx")
        d.mouse.click(db['x'] + 700, db['y'] + 350); d.wait_for_timeout(200)
        R['maus'] = [i1, i2, d.evaluate("tqi._tapCross || null")]
        need(i1 is not None and i2 is not None and i2 > i1 and R['maus'][2] is None, 'PC: Fadenkreuz folgt der Maus nicht wie bisher: ' + str(R['maus']))
        dc.close()

        # =================================================================== B) Vorlage „Footprint weiß (Delta + Tape)“
        dark_main = {**V, 'template': 'bild', 'theme': 'dark', 'tf': '15m', 'rightOpen': False, 'market': 'binance-perp', 'base': 'BTC', 'symMem': False, 'watchlist': ['BTC', 'ETH'], 'tabsOn': False,
                     'indicators': [{'uid': 'v1', 'type': 'vwap', 'visible': True, 's': {}}]}
        c = context(dark_main)
        p = page_of(c, 'vorlage'); ready(p)
        INFO = """({ tpl: tqi.state.template, tf: tqi.state.tf, theme: tqi.state.theme, sp: tqi.chart.timeScale().options().barSpacing, ro: tqi.chart.timeScale().options().rightOffset,
          right: [tqi.state.rightOpen, tqi.state.rightPanel], col: [tqi.state.chartCol.tapeUp, tqi.state.chartCol.tapeDn], candles: tqi.state.candles, grid: [tqi.state.chartCol.gridV, tqi.state.chartCol.gridH],
          vars: [getComputedStyle(document.documentElement).getPropertyValue('--tp-up').trim(), getComputedStyle(document.documentElement).getPropertyValue('--tp-dn').trim()],
          ind: tqi.state.indicators.map(i => i.type), fp: tqi.overlay.scene.footprints[0]?.bars.length || 0 })"""
        LIQ = """(sel) => { tqi.tape.push({ t: Date.now(), p: tqi.bars[tqi.bars.length - 1].c, usd: 12345678, buy: true, liq: 'short' }); tqi.ui.renderTape();
          const r = document.querySelector(sel + ' .tp-row.liq'); if (!r) return null;
          const [a, b, c] = [...r.children].map(x => x.getBoundingClientRect()), next = r.nextElementSibling && r.nextElementSibling.getBoundingClientRect();
          return { row: Math.round(r.getBoundingClientRect().height), text: Math.round(c.height), gap1: Math.round(b.left - a.right), gap2: Math.round(c.left - b.right), below: next ? Math.round(next.top - c.bottom) : 0, label: r.children[2].textContent, color: getComputedStyle(r).color }; }"""
        TAPE = """(sel) => { const up = document.querySelector(sel + ' .tp-row.up:not(.liq) span:nth-child(2)'), dn = document.querySelector(sel + ' .tp-row.dn:not(.liq) span:nth-child(2)');
          return [up && getComputedStyle(up).color, dn && getComputedStyle(dn).color, document.querySelectorAll(sel + ' .tp-row').length]; }"""
        p.click('#tplBtn'); p.wait_for_timeout(300); p.click('.mi.act[data-act="more"]'); p.wait_for_timeout(350)
        R['menue'] = p.evaluate("(() => { const e = document.querySelector('.mi.tpl[data-tpl=\"fpweiss\"]'); return e ? [e.querySelector('b').textContent, e.querySelector('small').textContent.slice(0, 60)] : null; })()")
        need(R['menue'] and R['menue'][0] == 'Footprint weiß (Delta + Tape)', 'Vorlage fehlt in der Liste: ' + str(R['menue']))
        p.screenshot(path=os.path.join(OUT, 'v1910_02_vorlagen_liste.png'))
        pick(p, 'fpweiss')
        p.wait_for_function("tqi.state.tf === '1m' && tqi.bars.length > 100", timeout=30000)
        p.wait_for_function("(tqi.overlay.scene.footprints[0]?.bars.length || 0) > 5", timeout=30000)
        p.wait_for_function("document.querySelectorAll('#tapeList .tp-row').length > 8", timeout=20000)
        p.wait_for_timeout(2000)
        R['gewaehlt'] = p.evaluate(INFO)
        want = {'tpl': 'fpweiss', 'tf': '1m', 'theme': 'light', 'sp': 64, 'ro': 4, 'right': [True, 'tape'], 'col': [GREY, BLACK], 'candles': 'sw', 'grid': [False, False], 'vars': [GREY, BLACK], 'ind': ['footprint']}
        need(all(R['gewaehlt'][k] == v for k, v in want.items()) and R['gewaehlt']['fp'] > 5, 'Vorlage stellt die Ansicht nicht fertig ein: ' + str(R['gewaehlt']))
        R['footprint'] = p.evaluate("(() => { const s = tqi.state.indicators[0].s; return { mode: s.mode, fill: s.fill, pos: s.posCol, neg: s.negCol, ask: s.askCol, bid: s.bidCol, own: s.txtOwn, txt: s.txtCol, stacked: s.stacked, hours: s.hours }; })()")
        need(R['footprint'] == {'mode': 'delta', 'fill': 'deltaSolid', 'pos': GREY, 'neg': BLACK, 'ask': GREY, 'bid': BLACK, 'own': True, 'txt': '#ffffff', 'stacked': False, 'hours': 6}, 'Footprint-Einstellungen der Vorlage falsch: ' + str(R['footprint']))
        R['tape_pc'] = p.evaluate(TAPE, '#tapeList')
        need(R['tape_pc'][0] == RGB_GREY and R['tape_pc'][1] == RGB_BLACK, 'Tape in der Seitenleiste nicht hellgrau / schwarz: ' + str(R['tape_pc']))
        # Liquidations-Zeile („⚡ Short 12,3 M“): in einer Zeile, ohne in die nächste Zeile oder in den Preis zu laufen; Farbe wie das Tape
        R['liq_pc'] = p.evaluate(LIQ, '#tapeList')
        need(R['liq_pc'] and R['liq_pc']['text'] <= R['liq_pc']['row'] and R['liq_pc']['gap1'] >= 0 and R['liq_pc']['gap2'] >= 0 and R['liq_pc']['below'] >= 0 and R['liq_pc']['color'] == RGB_GREY,
             'Liquidations-Zeile im Tape (PC) nicht einzeilig oder falsche Farbe: ' + str(R['liq_pc']))
        # Farben im Chart: volle Flächen hellgrau und schwarz, kein Grün / Rot im Footprint
        cb = p.locator('#chart').bounding_box()
        p.mouse.move(cb['x'] + cb['width'] - 30, cb['y'] + cb['height'] - 10); p.wait_for_timeout(300)
        img = Image.open(io.BytesIO(p.locator('#chart').screenshot())).convert('RGB')
        W, H = img.size
        cnt = {'grau': 0, 'schwarz': 0, 'gruen_rot': 0, 'weiss': 0}
        px = img.load()
        for y in range(70, H - 40):
            for x in range(0, W - 90):
                r, g, bl = px[x, y]
                if abs(r - 163) < 3 and abs(g - 166) < 3 and abs(bl - 175) < 3: cnt['grau'] += 1
                elif r < 3 and g < 3 and bl < 3: cnt['schwarz'] += 1
                elif r > 252 and g > 252 and bl > 252: cnt['weiss'] += 1
                elif (g > r + 60 and g > bl + 20) or (r > g + 90 and r > bl + 90): cnt['gruen_rot'] += 1
        R['pixel'] = cnt
        need(cnt['grau'] > 4000 and cnt['schwarz'] > 4000 and cnt['gruen_rot'] < 40, 'Footprint nicht in vollem Hellgrau / Schwarz (oder noch Grün / Rot im Chart): ' + str(cnt))
        # weiße Zahlen in den Zellen: in einer schwarzen und in einer grauen Zelle gibt es weiße Bildpunkte
        def cell_has_white(target):
            for y in range(80, H - 60, 3):
                run = 0
                for x in range(0, W - 90):
                    r, g, bl = px[x, y]
                    ok = (abs(r - target[0]) < 3 and abs(g - target[1]) < 3 and abs(bl - target[2]) < 3)
                    run = run + 1 if ok else 0
                    if run == 12:   # linker Rand einer Zelle: bis zum rechten Rand nach Weiß suchen
                        for x2 in range(x, min(W - 90, x + 60)):
                            if all(v > 235 for v in px[x2, y]): return True
            return False
        R['zahlen_weiss'] = [cell_has_white((0, 0, 0)), cell_has_white((163, 166, 175))]
        need(all(R['zahlen_weiss']), 'Keine weißen Zahlen in schwarzen bzw. grauen Zellen: ' + str(R['zahlen_weiss']))
        p.screenshot(path=os.path.join(OUT, 'v1910_03_vorlage_pc.png'))
        # Coin-Wechsel: bleibt hineingezoomt (sonst wäre der Footprint weg)
        p.evaluate("tqi.setSymbol('ETH')"); p.wait_for_function("tqi.state.base === 'ETH' && tqi.bars.length > 100", timeout=20000); p.wait_for_timeout(1200)
        R['eth'] = p.evaluate("[tqi.chart.timeScale().options().barSpacing, tqi.state.tf, tqi.state.template]")
        need(R['eth'] == [64, '1m', 'fpweiss'], 'Nach dem Coin-Wechsel nicht mehr hineingezoomt: ' + str(R['eth']))
        # zurück zu BTC (die simulierte Börse liefert nur für BTC Trades)
        p.evaluate("tqi.setSymbol('BTC')"); p.wait_for_function("tqi.state.base === 'BTC' && tqi.bars.length > 100", timeout=20000); p.wait_for_timeout(800)
        # 15 Min.: normale Kerzen-Ansicht (Footprint nur bis 5 Min. hineingezoomt)
        p.evaluate("tqi.setTf('15m')"); p.wait_for_function("tqi.state.tf === '15m' && tqi.bars.length > 100", timeout=20000); p.wait_for_timeout(800)
        need(p.evaluate("tqi.chart.timeScale().options().barSpacing") == 7, 'Bei 15 Min. sollte der Chart nicht hineingezoomt starten')
        p.evaluate("tqi.setTf('5m')"); p.wait_for_function("tqi.state.tf === '5m' && tqi.bars.length > 100", timeout=20000); p.wait_for_timeout(800)
        need(p.evaluate("tqi.chart.timeScale().options().barSpacing") == 64, 'Bei 5 Min. sollte der Chart hineingezoomt starten')
        # Neuladen: alles bleibt
        p.reload(); ready(p); p.wait_for_timeout(1500)
        R['neu_geladen'] = p.evaluate(INFO)
        need(R['neu_geladen']['tpl'] == 'fpweiss' and R['neu_geladen']['theme'] == 'light' and R['neu_geladen']['sp'] == 64 and R['neu_geladen']['vars'] == [GREY, BLACK] and R['neu_geladen']['right'] == [True, 'tape'], 'Nach dem Neuladen stimmt die Ansicht nicht: ' + str(R['neu_geladen']))
        # Chart-Einstellungen: Tape-Farben stehen dort und lassen sich ändern / zurücksetzen
        p.evaluate("tqi.ui.openChartSettings()"); p.wait_for_timeout(300)
        R['einstellungen'] = p.evaluate("[...document.querySelectorAll('#csForm [data-sw=\"tapeUp\"], #csForm [data-sw=\"tapeDn\"]')].map(e => getComputedStyle(e).getPropertyValue('--c').trim())")
        need(R['einstellungen'] == [GREY, BLACK], 'Tape-Farben fehlen in den Chart-Einstellungen: ' + str(R['einstellungen']))
        p.click('#csReset'); p.wait_for_timeout(400)
        R['zurueck'] = p.evaluate("[tqi.state.chartCol.tapeUp, tqi.state.chartCol.tapeDn, getComputedStyle(document.documentElement).getPropertyValue('--tp-up').trim()]")
        need(R['zurueck'] == ['auto', 'auto', ''], '„Alles automatisch“ setzt die Tape-Farben nicht zurück: ' + str(R['zurueck']))
        p.wait_for_function("document.querySelectorAll('#tapeList .tp-row.up:not(.liq)').length > 2 && document.querySelectorAll('#tapeList .tp-row.dn:not(.liq)').length > 2", timeout=15000)
        R['tape_design'] = p.evaluate(TAPE, '#tapeList')
        need(R['tape_design'][0] == 'rgb(8, 153, 129)' and R['tape_design'][1] == 'rgb(242, 54, 69)', 'Ohne eigene Farben sollte das Tape grün / rot sein: ' + str(R['tape_design']))
        p.click('#csOk'); p.wait_for_timeout(200)
        # Vorlage zurücksetzen und in eine andere wechseln: Tape-Farben der Vorlage gehen mit ihr
        pick(p, 'leer'); p.wait_for_timeout(600)
        pick(p, 'fpweiss'); p.wait_for_timeout(1200)
        need(p.evaluate("[tqi.state.chartCol.tapeUp, tqi.state.chartCol.tapeDn]") == [GREY, BLACK], 'Erneutes Auswählen bringt die Tape-Farben nicht zurück')
        p.click('#tplBtn'); p.wait_for_timeout(200); p.click('.mi.tpl[data-tpl="bild"]'); p.wait_for_timeout(900)
        R['andere_vorlage'] = p.evaluate("[tqi.state.template, tqi.state.chartCol.tapeUp, tqi.state.chartCol.tapeDn, getComputedStyle(document.documentElement).getPropertyValue('--tp-up').trim(), tqi.state.indicators.map(i => i.type)]")
        need(R['andere_vorlage'] == ['bild', 'auto', 'auto', '', ['vwap']], 'Wechsel in eine andere Vorlage: Tape-Farben oder Indikatoren falsch: ' + str(R['andere_vorlage']))
        # selbst geänderte Tape-Farben bleiben beim Wechsel der Vorlage
        pick(p, 'fpweiss'); p.wait_for_timeout(1200)
        p.evaluate("tqi.state.chartCol = { ...tqi.state.chartCol, tapeUp: '#2962ff' }; tqi._save(); tqi.applyTheme()"); p.wait_for_timeout(300)
        p.click('#tplBtn'); p.wait_for_timeout(200); p.click('.mi.tpl[data-tpl="bild"]'); p.wait_for_timeout(900)
        R['eigene_farbe'] = p.evaluate("[tqi.state.chartCol.tapeUp, getComputedStyle(document.documentElement).getPropertyValue('--tp-up').trim()]")
        need(R['eigene_farbe'] == ['#2962ff', '#2962ff'], 'Selbst gewählte Tape-Farbe geht beim Wechsel der Vorlage verloren: ' + str(R['eigene_farbe']))
        # volle Farbe ohne eigene Textfarbe: Schrift automatisch lesbar (weiß auf Schwarz, dunkel auf Hell) – kein Fehler
        pick(p, 'fpweiss'); p.wait_for_timeout(1500)
        p.evaluate("(() => { const i = tqi.state.indicators[0]; tqi.setIndicator ? tqi.setIndicator(i.uid, { txtOwn: false, posCol: '#e8e8e8' }) : (Object.assign(i.s, { txtOwn: false, posCol: '#e8e8e8' }), tqi.recompute(true)); })()"); p.wait_for_timeout(900)
        p.screenshot(path=os.path.join(OUT, 'v1910_04_volle_farbe_auto_text.png'))
        c.close()

        # ---------- Handy: Vorlage über „Mehr → Vorlagen“, Tape unter „Mehr → Trades“
        mc = context(dark_main, mobile=True)
        m = page_of(mc, 'handy-vorlage'); ready(m)
        m.evaluate("tqi.ui.openTemplateSheet()"); m.wait_for_timeout(300)
        pick(m, 'fpweiss', tap=True)
        m.wait_for_function("tqi.state.tf === '1m' && tqi.bars.length > 100", timeout=30000)
        m.wait_for_function("(tqi.overlay.scene.footprints[0]?.bars.length || 0) > 2", timeout=30000); m.wait_for_timeout(2000)
        R['handy'] = m.evaluate(INFO)
        need(R['handy']['tpl'] == 'fpweiss' and R['handy']['sp'] == 52 and R['handy']['ro'] == 1 and R['handy']['right'][0] is False and R['handy']['vars'] == [GREY, BLACK] and R['handy']['theme'] == 'light', 'Handy: Vorlage falsch eingestellt: ' + str(R['handy']))
        vis = m.evaluate("(() => { const r = tqi.chart.timeScale().getVisibleLogicalRange(); return Math.round(r.to - r.from); })()")
        R['handy_kerzen'] = vis
        need(4 <= vis <= 9, 'Handy: es sollten etwa 5 bis 7 Footprint-Kerzen ins Bild passen: ' + str(vis))
        m.screenshot(path=os.path.join(OUT, 'v1910_05_vorlage_handy.png'))
        m.evaluate("tqi.ui.openMoreSheet()"); m.wait_for_timeout(300)
        m.tap('#mSeg button[data-k="tape"]'); m.wait_for_function("document.querySelectorAll('#mTape .tp-row').length > 5", timeout=15000); m.wait_for_timeout(500)
        R['tape_handy'] = m.evaluate(TAPE, '#mTape')
        need(R['tape_handy'][0] == RGB_GREY and R['tape_handy'][1] == RGB_BLACK, 'Handy: Tape nicht hellgrau / schwarz: ' + str(R['tape_handy']))
        R['liq_handy'] = m.evaluate(LIQ, '#mTape')
        need(R['liq_handy'] and R['liq_handy']['text'] <= R['liq_handy']['row'] and R['liq_handy']['gap1'] >= 0 and R['liq_handy']['gap2'] >= 0 and R['liq_handy']['below'] >= 0,
             'Liquidations-Zeile im Tape (Handy) nicht einzeilig: ' + str(R['liq_handy']))
        m.screenshot(path=os.path.join(OUT, 'v1910_06_tape_handy.png'))
        mc.close()

        # ---------- Layout „Coin-Orderflow“: das Tape folgt der Footprint-Zelle (Design + Farben), sobald sie die Vorlage hat
        c = context(dark_main)
        h = page_of(c, 'layout', URL + '?multi=cf'); h.wait_for_timeout(2000)
        fr = h.frames[1:]
        fr[0].wait_for_function('window.tqi && tqi.bars.length > 50', timeout=30000); fr[2].wait_for_function('window.tqi && tqi.bars.length > 50', timeout=30000)
        fr[1].wait_for_function("window.tqiFlow && document.querySelectorAll('#fvTape .tp-row').length > 3", timeout=30000)
        h.wait_for_timeout(1500)
        FLOW = """(() => { const up = document.querySelector('#fvTape .tp-row.up span:nth-child(2)'), dn = document.querySelector('#fvTape .tp-row.dn span:nth-child(2)');
          return { theme: document.documentElement.dataset.theme, up: up && getComputedStyle(up).color, dn: dn && getComputedStyle(dn).color, v: getComputedStyle(document.documentElement).getPropertyValue('--tp-up').trim() }; })()"""
        R['flow_vorher'] = fr[1].evaluate(FLOW)
        need(R['flow_vorher']['theme'] == 'dark' and R['flow_vorher']['v'] == '' and R['flow_vorher']['up'] == 'rgb(38, 166, 154)', 'Layout: Tape sollte anfangs wie der Haupt-Chart aussehen: ' + str(R['flow_vorher']))
        fr[2].evaluate("tqi.applyTemplate('fpweiss', { user: true })")
        fr[2].wait_for_function("(tqi.overlay.scene.footprints[0]?.bars.length || 0) > 0", timeout=30000)
        fr[1].wait_for_function("document.documentElement.dataset.theme === 'light'", timeout=10000); h.wait_for_timeout(800)
        R['flow_nachher'] = fr[1].evaluate(FLOW)
        need(R['flow_nachher'] == {'theme': 'light', 'up': RGB_GREY, 'dn': RGB_BLACK, 'v': GREY}, 'Layout: Tape folgt der Footprint-Zelle nicht: ' + str(R['flow_nachher']))
        R['zelle'] = fr[2].evaluate("[tqi.state.template, tqi.state.theme, tqi.state.rightOpen, tqi.chart.timeScale().options().barSpacing, tqi.state.tf]")
        need(R['zelle'] == ['fpweiss', 'light', False, 64, '1m'], 'Layout: Footprint-Zelle falsch (kein Tape-Feld in der Zelle öffnen): ' + str(R['zelle']))
        need(fr[0].evaluate("[tqi.state.template, tqi.state.theme]") == ['bild', 'dark'], 'Layout: der große Chart darf sich nicht ändern')
        h.wait_for_timeout(800); h.screenshot(path=os.path.join(OUT, 'v1910_07_layout.png'))
        fr[2].evaluate("tqi.applyTemplate('atasfp', { user: true })"); fr[1].wait_for_function("document.documentElement.dataset.theme === 'dark'", timeout=10000); h.wait_for_timeout(500)
        R['flow_zurueck'] = fr[1].evaluate(FLOW)
        need(R['flow_zurueck']['theme'] == 'dark' and R['flow_zurueck']['v'] == '', 'Layout: nach dem Wechsel der Vorlage sollte das Tape wieder dem Haupt-Chart folgen: ' + str(R['flow_zurueck']))
        c.close()
        browser.close()
    srv.shutdown()
    print(json.dumps(R, ensure_ascii=False, indent=1))
    errors = [e for e in errors if 'favicon' not in e]
    if errors: print('KONSOLE:', *errors[:12], sep='\n  ')
    if bad: print('FEHLER:', *bad, sep='\n  - ')
    print('OK' if not bad and not errors else 'NICHT OK')
    return 0 if not bad and not errors else 1


if __name__ == '__main__':
    sys.exit(main())
