# Tests für Version 1.9.8: Long-/Short-Position – Farben für Ziel und Stop einstellbar
#  - Standard unverändert: Flächen grün / rot (20 %), Schilder #089981 / #f23645
#  - Einstellungen → „Farben“: Ziel und Stop über den Farbwähler (Farbe + Deckkraft); Fläche und Schild folgen
#  - Vorlage: „Als Standard speichern“ → neue Long-Positionen sehen genauso aus, Short bleibt unberührt
#  - Auswahlleiste: Knöpfe „Ziel“ und „Stop“ öffnen den Farbwähler direkt
#  - bleibt nach dem Neuladen; „Werkseinstellung“ stellt die alten Farben wieder her
# Aufruf: python3 test/v198.py  → Screenshots in test/out/v198_*.png
import io, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, route_handler
from v16 import FAKE_WS, LAST
import v193b
from PIL import Image
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1}
MAIN = {**V, 'template': 'bild', 'theme': 'light', 'tf': '15m', 'rightOpen': False, 'market': 'binance-perp', 'base': 'BTC', 'symMem': False, 'watchlist': ['BTC'], 'tabsOn': False, 'indicators': []}
PRESET = "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); localStorage.setItem('tqi-charts:v1', %s); }" % json.dumps(json.dumps(MAIN))

GEOM = """(i) => { const d = tqi.drawings, it = d.items.filter(x => x.type === 'long' || x.type === 'short')[i]; const g = d._geom(it);
  return { x1: Math.min(g.x1, g.x2), x2: Math.max(g.x1, g.x2), ye: g.y1, ys: d.pToY(it.stop), yt: d.pToY(it.target), tc: it.tc || null, sc: it.sc || null, type: it.type }; }"""


def hexrgb(h): h = h.lstrip('#'); return tuple(int(h[k:k + 2], 16) for k in (0, 2, 4))
def mix(base, col, a): return tuple(round(b * (1 - a) + c * a) for b, c in zip(base, col))
def near(a, b, tol=4): return all(abs(x - y) <= tol for x, y in zip(a, b))


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    def need(ok, msg):
        if not ok: bad.append(msg)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        ctx = browser.new_context(viewport={'width': 1500, 'height': 900}, locale='de-DE', timezone_id='Europe/Berlin')
        ctx.add_init_script(FAKE_WS.replace('%LAST%', str(LAST)))
        ctx.add_init_script(PRESET)
        ctx.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), route_handler)
        ctx.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
        ctx.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
        ctx.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), v193b.other)
        page = ctx.new_page()
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        page.on('pageerror', lambda e: errors.append('pageerror ' + str(e)))
        page.on('dialog', lambda d: d.accept())
        page.goto(URL); page.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=30000); page.wait_for_timeout(1500)
        chart = page.locator('#chart')
        box = chart.bounding_box()

        def shot_img():
            page.mouse.move(box['x'] + 5, box['y'] + box['height'] - 5); page.wait_for_timeout(250)
            return Image.open(io.BytesIO(chart.screenshot())).convert('RGB')
        def mode_color(img, x0, x1, y):
            cnt = {}
            for x in range(int(x0), int(x1)):
                for dy in (-2, -1, 0, 1, 2):
                    c = img.getpixel((x, int(y) + dy)); cnt[c] = cnt.get(c, 0) + 1
            return max(cnt, key=cnt.get)
        def look(i=0):
            """Farben messen: Fläche Ziel / Stop (gegen den Chart ohne Zeichnungen) und die beiden Schilder."""
            g = page.evaluate(GEOM, i)
            page.evaluate("tqi.setState({ drawHide: true }, { render: false }); tqi.drawings.render?.(); tqi.requestRender?.()"); page.wait_for_timeout(250)
            base = shot_img()
            page.evaluate("tqi.setState({ drawHide: false }, { render: false }); tqi.drawings.render?.(); tqi.requestRender?.()"); page.wait_for_timeout(250)
            img = shot_img()
            px = int(g['x1'] + 16)
            yT, yS = int((g['ye'] + g['yt']) / 2), int((g['ye'] + g['ys']) / 2)
            cx = (g['x1'] + g['x2']) / 2
            up = g['yt'] < g['ye']
            tagT = mode_color(img, cx - 44, cx - 24, g['yt'] + (-12 if up else 12))
            tagS = mode_color(img, cx - 44, cx - 24, g['ys'] + (12 if up else -12))
            return {'g': g, 'baseT': base.getpixel((px, yT)), 'baseS': base.getpixel((px, yS)), 'zoneT': img.getpixel((px, yT)), 'zoneS': img.getpixel((px, yS)), 'tagT': tagT, 'tagS': tagS}
        def pick(sw_sel, hexcol, opacity=None):
            page.click(sw_sel); page.wait_for_timeout(200)
            page.evaluate("""([c, o]) => { const p = document.querySelector('.cpick'); const i = p.querySelector('.cp-add input'); i.value = c; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true }));
              if (o != null) { const r = p.querySelector('.cp-op input'); r.value = o; r.dispatchEvent(new Event('input', { bubbles: true })); } }""", [hexcol, opacity])
            page.wait_for_timeout(120)
        def place(tool, dx, dy):
            page.evaluate(f"tqi.drawings.setTool('{tool}')")
            page.mouse.click(box['x'] + dx, box['y'] + dy); page.wait_for_timeout(250)

        # ================================================================ 1) Standard wie bisher
        place('long', 640, 330)
        a = look(0)
        R['standard'] = {k: a[k] for k in ('zoneT', 'zoneS', 'tagT', 'tagS')}
        need(a['g']['tc'] is None and a['g']['sc'] is None, 'neue Position hat schon eigene Farben')
        need(near(a['zoneT'], mix(a['baseT'], hexrgb('#26a69a'), 0.2)), f"Standard Ziel-Fläche falsch: {a['zoneT']} statt {mix(a['baseT'], hexrgb('#26a69a'), 0.2)}")
        need(near(a['zoneS'], mix(a['baseS'], hexrgb('#ef5350'), 0.2)), f"Standard Stop-Fläche falsch: {a['zoneS']} statt {mix(a['baseS'], hexrgb('#ef5350'), 0.2)}")
        need(near(a['tagT'], hexrgb('#089981'), 2) and near(a['tagS'], hexrgb('#f23645'), 2), f"Standard-Schilder falsch: {a['tagT']} {a['tagS']}")

        # ================================================================ 2) Einstellungen → Farben
        page.evaluate("tqi.ui.openDrawingSettings(tqi.drawings.items.at(-1))"); page.wait_for_timeout(300)
        R['dialog'] = page.evaluate("[...document.querySelectorAll('#modal .f-sec')].map(x => x.textContent.trim())")
        R['farbfelder'] = page.evaluate("[...document.querySelectorAll('#modal .cswatch')].map(x => x.dataset.sw)")
        need('Farben' in R['dialog'] and R['farbfelder'] == ['tc', 'sc'], f"Abschnitt „Farben“ fehlt: {R['dialog']} {R['farbfelder']}")
        need(page.locator('#dsTpl').count() == 1, 'Knopf „Vorlage“ fehlt bei der Position')
        pick('#modal [data-sw="tc"]', '#2962ff', 35); page.keyboard.press('Escape'); page.wait_for_timeout(120)
        pick('#modal [data-sw="sc"]', '#ff9800', 30)
        page.screenshot(path=os.path.join(OUT, 'v198_01_einstellungen_farben.png'))
        page.keyboard.press('Escape'); page.wait_for_timeout(120)
        page.click('#modal #dsOk'); page.wait_for_timeout(250)
        b = look(0)
        R['eigene'] = {'tc': b['g']['tc'], 'sc': b['g']['sc'], 'zoneT': b['zoneT'], 'zoneS': b['zoneS'], 'tagT': b['tagT'], 'tagS': b['tagS']}
        need(b['g']['tc'] == '#2962ff59' and b['g']['sc'] == '#ff98004d', f"Farben nicht gespeichert: {b['g']['tc']} {b['g']['sc']}")
        need(near(b['zoneT'], mix(b['baseT'], hexrgb('#2962ff'), 89 / 255)), f"Ziel-Fläche folgt der Farbe nicht: {b['zoneT']} statt {mix(b['baseT'], hexrgb('#2962ff'), 89 / 255)}")
        need(near(b['zoneS'], mix(b['baseS'], hexrgb('#ff9800'), 77 / 255)), f"Stop-Fläche folgt der Farbe nicht: {b['zoneS']} statt {mix(b['baseS'], hexrgb('#ff9800'), 77 / 255)}")
        need(near(b['tagT'], hexrgb('#2962ff'), 2) and near(b['tagS'], hexrgb('#ff9800'), 2), f"Schilder folgen der Farbe nicht: {b['tagT']} {b['tagS']}")
        page.evaluate("tqi.drawings.sel = null; tqi.ui.onDrawingSelect(null)")
        page.screenshot(path=os.path.join(OUT, 'v198_02_eigene_farben.png'))

        # ================================================================ 3) Als Standard speichern: neue Long gleich, Short unberührt
        page.evaluate("tqi.ui.openDrawingSettings(tqi.drawings.items.find(x => x.type === 'long'))"); page.wait_for_timeout(300)
        page.click('#dsTpl'); page.wait_for_timeout(200)
        R['vorlage_menue'] = page.evaluate("[...document.querySelectorAll('.dd-menu button')].map(b => b.innerText.trim())")
        page.click('.dd-menu [data-v=def]'); page.wait_for_timeout(200)
        page.click('#modal #dsOk'); page.wait_for_timeout(200)
        R['standard_gespeichert'] = page.evaluate("tqi.state.drawDefaults?.long")
        need(R['standard_gespeichert'] == {'tc': '#2962ff59', 'sc': '#ff98004d'}, f"Standard nicht gespeichert: {R['standard_gespeichert']}")
        place('long', 300, 300)
        place('short', 950, 300)
        R['neu'] = page.evaluate("tqi.drawings.items.filter(x => x.type === 'long' || x.type === 'short').map(x => [x.type, x.tc || null, x.sc || null])")
        need(R['neu'][1] == ['long', '#2962ff59', '#ff98004d'], f"neue Long-Position übernimmt den Standard nicht: {R['neu']}")
        need(R['neu'][2] == ['short', None, None], f"Short-Position hat fremde Farben: {R['neu']}")
        c = look(2)
        need(near(c['tagT'], hexrgb('#089981'), 2) and near(c['tagS'], hexrgb('#f23645'), 2), f"Short-Schilder nicht im Standard: {c['tagT']} {c['tagS']}")
        need(near(c['zoneT'], mix(c['baseT'], hexrgb('#26a69a'), 0.2)) and near(c['zoneS'], mix(c['baseS'], hexrgb('#ef5350'), 0.2)), f"Short-Flächen nicht im Standard: {c['zoneT']} {c['zoneS']}")

        # ================================================================ 4) Auswahlleiste: Knöpfe „Ziel“ und „Stop“
        page.evaluate("(() => { const it = tqi.drawings.items.find(x => x.type === 'short'); tqi.drawings.sel = it; tqi.ui.onDrawingSelect(it); })()"); page.wait_for_timeout(200)
        R['leiste'] = page.evaluate("[...document.querySelectorAll('#selbar [data-pc]')].map(b => [b.dataset.pc, b.textContent.trim(), b.querySelector('i').style.getPropertyValue('--c')])")
        need(R['leiste'] == [['tc', 'Ziel', '#26a69a'], ['sc', 'Stop', '#ef5350']], f"Auswahlleiste falsch: {R['leiste']}")
        pick('#selbar [data-pc="sc"]', '#9c27b0')
        page.screenshot(path=os.path.join(OUT, 'v198_03_auswahlleiste_farbwaehler.png'))
        page.keyboard.press('Escape'); page.wait_for_timeout(150)
        R['leiste_nachher'] = page.evaluate("(() => { const it = tqi.drawings.items.find(x => x.type === 'short'); return [it.tc || null, it.sc || null, document.querySelector('#selbar [data-pc=sc] i').style.getPropertyValue('--c')]; })()")
        need(R['leiste_nachher'] == [None, '#9c27b033', '#9c27b0'], f"Farbe über die Auswahlleiste nicht übernommen: {R['leiste_nachher']}")
        d = look(2)
        need(near(d['tagS'], hexrgb('#9c27b0'), 2) and near(d['zoneS'], mix(d['baseS'], hexrgb('#9c27b0'), 0.2)), f"Short-Stop folgt der Leiste nicht: {d['tagS']} {d['zoneS']}")
        need(near(d['tagT'], hexrgb('#089981'), 2), f"Short-Ziel hat sich mit geändert: {d['tagT']}")

        # ================================================================ 5) helle Farbe: dunkle Schrift auf dem Schild
        page.evaluate("(() => { const it = tqi.drawings.items.find(x => x.type === 'short'); it.tc = '#ffeb3b66'; tqi.drawings._changed(); })()"); page.wait_for_timeout(200)
        g = page.evaluate(GEOM, 2); img = shot_img()
        cx = (g['x1'] + g['x2']) / 2; y = g['yt'] + (12 if g['yt'] > g['ye'] else -12)
        cols = {}
        for x in range(int(cx - 60), int(cx + 60)):
            for dy in range(-6, 7):
                p = img.getpixel((x, int(y) + dy)); cols[p] = cols.get(p, 0) + 1
        dark = sum(n for p, n in cols.items() if sum(p) < 150); white = sum(n for p, n in cols.items() if min(p) > 245)
        R['helles_schild'] = {'dunkle_pixel': dark, 'weisse_pixel': white}
        need(dark > 40 and white == 0, f"Schrift auf hellem Schild nicht dunkel: {R['helles_schild']}")
        page.screenshot(path=os.path.join(OUT, 'v198_04_helle_farbe.png'))

        # ================================================================ 6) bleibt nach dem Neuladen
        page.wait_for_timeout(600)
        page.reload(); page.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=30000); page.wait_for_timeout(1200)
        R['nach_reload'] = page.evaluate("tqi.drawings.items.filter(x => x.type === 'long' || x.type === 'short').map(x => [x.type, x.tc || null, x.sc || null])")
        need(R['nach_reload'] == [['long', '#2962ff59', '#ff98004d'], ['long', '#2962ff59', '#ff98004d'], ['short', '#ffeb3b66', '#9c27b033']], f"Farben nach dem Neuladen weg: {R['nach_reload']}")
        e = look(0)
        need(near(e['tagT'], hexrgb('#2962ff'), 2) and near(e['tagS'], hexrgb('#ff9800'), 2), f"nach dem Neuladen falsche Schilder: {e['tagT']} {e['tagS']}")

        # ================================================================ 7) Werkseinstellung
        page.evaluate("tqi.ui.openDrawingSettings(tqi.drawings.items.find(x => x.type === 'long'))"); page.wait_for_timeout(300)
        page.click('#dsTpl'); page.wait_for_timeout(200)
        page.click('.dd-menu [data-v=factory]'); page.wait_for_timeout(200)
        page.click('#modal #dsOk'); page.wait_for_timeout(250)
        f = look(0)
        R['werk'] = {'tc': f['g']['tc'], 'sc': f['g']['sc'], 'standard': page.evaluate("tqi.state.drawDefaults?.long ?? null"), 'tagT': f['tagT'], 'tagS': f['tagS']}
        need(f['g']['tc'] == '#26a69a33' and f['g']['sc'] == '#ef535033' and R['werk']['standard'] is None, f"Werkseinstellung falsch: {R['werk']}")
        need(near(f['tagT'], hexrgb('#089981'), 2) and near(f['tagS'], hexrgb('#f23645'), 2), f"Schilder nach Werkseinstellung falsch: {f['tagT']} {f['tagS']}")
        need(near(f['zoneT'], mix(f['baseT'], hexrgb('#26a69a'), 0.2)) and near(f['zoneS'], mix(f['baseS'], hexrgb('#ef5350'), 0.2)), 'Flächen nach Werkseinstellung falsch')
        ctx.close()

        # ================================================================ 8) Handy: Auswahlleiste unten, Farbwähler als Blatt
        mctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='de-DE', timezone_id='Europe/Berlin')
        mctx.add_init_script(FAKE_WS.replace('%LAST%', str(LAST)))
        mctx.add_init_script(PRESET)
        mctx.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), route_handler)
        mctx.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
        mctx.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
        mctx.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), v193b.other)
        mp = mctx.new_page()
        mp.on('console', lambda m: errors.append('[handy] ' + m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        mp.on('pageerror', lambda e: errors.append('[handy] pageerror ' + str(e)))
        mp.goto(URL); mp.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=30000); mp.wait_for_timeout(1500)
        mb = mp.locator('#chart').bounding_box()
        mp.evaluate("tqi.drawings.setTool('long')")
        mp.touchscreen.tap(mb['x'] + mb['width'] * 0.45, mb['y'] + mb['height'] * 0.4); mp.wait_for_timeout(400)
        R['handy_position'] = mp.evaluate("tqi.drawings.items.filter(x => x.type === 'long').length")
        mp.evaluate("(() => { const it = tqi.drawings.items.find(x => x.type === 'long'); tqi.drawings.sel = it; tqi.ui.onDrawingSelect(it); })()"); mp.wait_for_timeout(250)
        R['handy_leiste'] = mp.evaluate("[...document.querySelectorAll('#selbar [data-pc]')].map(b => { const r = b.getBoundingClientRect(); return [b.textContent.trim(), r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.width > 30 && r.height >= 26]; })")
        need(R['handy_position'] == 1 and R['handy_leiste'] == [['Ziel', True], ['Stop', True]], f"Handy: Knöpfe Ziel / Stop nicht sichtbar: {R['handy_position']} {R['handy_leiste']}")
        mp.tap('#selbar [data-pc="tc"]'); mp.wait_for_timeout(300)
        R['handy_blatt'] = mp.evaluate("(() => { const p = document.querySelector('.cpick'); if (!p) return null; const r = p.getBoundingClientRect(); return [p.classList.contains('sheet'), r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1]; })()")
        need(R['handy_blatt'] == [True, True], f"Handy: Farbwähler öffnet nicht als Blatt: {R['handy_blatt']}")
        mp.tap('.cpick .cp-grid [data-c="#2962ff"]'); mp.wait_for_timeout(200)
        mp.screenshot(path=os.path.join(OUT, 'v198_05_handy_farbwaehler.png'))
        R['handy_farbe'] = mp.evaluate("tqi.drawings.items.find(x => x.type === 'long').tc")
        need(R['handy_farbe'] == '#2962ff33', f"Handy: Farbe nicht übernommen: {R['handy_farbe']}")
        mctx.close(); browser.close()
    srv.shutdown()
    print(json.dumps(R, indent=1, ensure_ascii=False, default=str))
    for e in errors[:10]: print('FEHLER', e[:300])
    for b in bad: print('PROBLEM', b)
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
