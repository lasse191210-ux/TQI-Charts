# Tests für Version 1.9.7, Teil 2: gespeicherte Layouts, Orderbuch-Heatmap für Coins
#  - Layout eines einzelnen Charts speichern, umstellen, mit einem Klick wieder laden (ohne Neuladen), löschen
#  - Layout mit 4 Charts speichern (Coin, Zeiteinheit, Vorlage je Zelle), verstellen, laden: alle Zellen kommen zurück;
#    aus dem einzelnen Chart heraus laden öffnet die Layout-Seite
#  - Coin-Orderflow: Feld unten auf „Heatmap“ umschalten (eigene Zelle mit Vorlage „Heatmap für Coins“)
#  - Heatmap: mitgeschriebene Spalten = Dollar je Preiszeile des Buchs; Bündeln nach Zoom (Summe über Zeilen, größter
#    Stand je Zeitschritt), Bytes wie in der Zeichnung; Balken rechts; Legende; stoppt, wenn der Indikator weg ist
# Aufruf: python3 test/v197b.py  → Screenshots in test/out/v197b_*.png
import json, math, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, route_handler
from v16 import FAKE_WS, LAST
import v193b
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1}
MAIN = {**V, 'template': 'bild', 'theme': 'light', 'tf': '15m', 'rightOpen': False, 'market': 'binance-perp', 'base': 'BTC', 'symMem': False, 'tabsOn': False,
        'indicators': [{'uid': 'v1', 'type': 'vwap', 'visible': True, 's': {}}]}
PRESET = "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); localStorage.setItem('tqi-charts:v1', %s); }" % json.dumps(json.dumps(MAIN))
CELL = "tqi.state.base + ' ' + tqi.state.market + ' ' + tqi.state.tf + ' ' + tqi.state.chartType + ' ' + tqi.state.template"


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
        names = []
        def dialog(d):
            if d.type == 'prompt': d.accept(names.pop(0) if names else 'Layout')
            else: d.accept()
        ready = lambda pg, n=50: pg.wait_for_function(f'window.tqi && tqi.bars.length > {n}', timeout=30000)

        # ---------- 1) ein Chart: speichern, verstellen, laden
        p = ctx.new_page(); p.on('console', log('chart')); p.on('pageerror', lambda e: errors.append(f'[pageerror chart] {e}')); p.on('dialog', dialog)
        p.goto(URL); ready(p, 100); p.wait_for_timeout(1500)
        p.evaluate("tqi.setSymbol('ETH')"); p.wait_for_function("tqi.state.base === 'ETH' && tqi.bars.length > 50", timeout=20000)
        p.evaluate("tqi.setTf('1h')"); p.wait_for_function("tqi.state.tf === '1h' && tqi.bars.length > 50", timeout=20000); p.wait_for_timeout(600)
        names.append('ETH Stunde')
        p.click('#layoutBtn'); p.wait_for_timeout(300); p.click('.pop [data-lsave]'); p.wait_for_timeout(500)
        R['gespeichert'] = p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:layouts')).map(x => [x.name, x.lay, x.cells])")
        # ab 1.9.15 hält ein Layout auch Design, Zoom und Seitenleiste fest (wie bei TradingView) – der Kern bleibt, wie er war
        g = R['gespeichert']
        c1 = g[0][2].get('1', {}) if len(g) == 1 and isinstance(g[0][2], dict) else {}
        need(len(g) == 1 and g[0][:2] == ['ETH Stunde', ''] and list(g[0][2]) == ['1'] and {k: c1.get(k) for k in ('base', 'market', 'tf', 'chartType', 'template')} == {'base': 'ETH', 'market': 'binance-perp', 'tf': '1h', 'chartType': 'candles', 'template': 'bild'}, 'Layout eines Charts falsch gespeichert: ' + str(R['gespeichert']))
        need(c1.get('theme') in ('light', 'dark') and isinstance(c1.get('chartCol'), dict) and isinstance(c1.get('rightOpen'), bool) and (c1.get('sp') or 0) > 0, 'Layout eines Charts ohne Design, Zoom oder Seitenleiste (ab 1.9.15): ' + str(c1))
        p.evaluate("tqi.setSymbol('SOL')"); p.wait_for_function("tqi.state.base === 'SOL' && tqi.bars.length > 50", timeout=20000)
        p.evaluate("tqi.setTf('5m'); tqi.applyTemplate('leer')"); p.wait_for_timeout(1500)
        need(p.evaluate(CELL) == 'SOL binance-perp 5m candles leer', 'Verstellen hat nicht geklappt: ' + p.evaluate(CELL))
        p.click('#layoutBtn'); p.wait_for_timeout(300)
        R['menue'] = p.evaluate("[...document.querySelectorAll('.pop [data-lload]')].map(x => x.innerText.replace(/\\n/g, ' | '))")
        need(R['menue'] == ['ETH Stunde | 1 Chart · ETH 1h'], 'Layout-Menü zeigt das gespeicherte Layout nicht richtig: ' + str(R['menue']))
        p.screenshot(path=os.path.join(OUT, 'v197b_01_layout_menue.png'))
        p.evaluate("window.__keep = 1")
        p.click('.pop [data-lload]')
        p.wait_for_function("tqi.state.base === 'ETH' && tqi.state.tf === '1h' && tqi.state.template === 'bild' && tqi.bars.length > 50", timeout=20000); p.wait_for_timeout(800)
        R['geladen'] = [p.evaluate(CELL), p.evaluate("window.__keep === 1"), p.evaluate("tqi.state.indicators.map(i => i.type)"), p.evaluate("localStorage.getItem('tqi-charts:layout-apply')")]
        need(R['geladen'] == ['ETH binance-perp 1h candles bild', True, ['vwap'], None], 'Laden eines Chart-Layouts falsch (soll ohne Neuladen umstellen): ' + str(R['geladen']))

        # ---------- 2) vier Charts: speichern, verstellen, laden
        h = ctx.new_page(); h.on('console', log('layout')); h.on('pageerror', lambda e: errors.append(f'[pageerror layout] {e}')); h.on('dialog', dialog)
        h.goto(URL + '?multi=4'); h.wait_for_timeout(1500)
        cells = lambda: h.frames[1:]
        for f in cells(): f.wait_for_function('window.tqi && tqi.bars.length > 50', timeout=40000)
        want = [('HYPE', '15m'), ('ZEC', '5m'), ('BTC', '4h'), ('ENA', '1h')]
        for f, (b, tf) in zip(cells(), want):
            f.evaluate(f"tqi.setSymbol('{b}')"); f.wait_for_function(f"tqi.state.base === '{b}' && tqi.bars.length > 50", timeout=30000)
            f.evaluate(f"tqi.setTf('{tf}')"); f.wait_for_function(f"tqi.state.tf === '{tf}' && tqi.bars.length > 50", timeout=30000)
        cells()[2].evaluate("tqi.applyTemplate('leer')")
        h.wait_for_timeout(1200)
        names.append('4 Coins')
        h.click('#mhLay'); h.wait_for_timeout(300)
        h.screenshot(path=os.path.join(OUT, 'v197b_02_layout_seite_menue.png'))
        h.click('#mhLayMenu [data-lsave]'); h.wait_for_timeout(600)
        L4 = h.evaluate("JSON.parse(localStorage.getItem('tqi-charts:layouts')).find(x => x.name === '4 Coins')")
        R['vier_gespeichert'] = [L4['lay'], {k: [v['base'], v['tf'], v['template']] for k, v in L4['cells'].items()}, L4['multi']]
        need(L4['lay'] == '4' and [L4['cells'][str(i)]['base'] + ' ' + L4['cells'][str(i)]['tf'] for i in (1, 2, 3, 4)] == ['HYPE 15m', 'ZEC 5m', 'BTC 4h', 'ENA 1h'] and L4['cells']['3']['template'] == 'leer' and L4['multi']['sym'] is False, '4er-Layout falsch gespeichert: ' + str(R['vier_gespeichert']))
        need(h.evaluate("document.getElementById('mhMsg').textContent") == 'Layout „4 Coins“ gespeichert', 'Meldung nach dem Speichern fehlt')
        # verstellen
        for f in cells():
            f.evaluate("tqi.setSymbol('SOL')"); f.wait_for_function("tqi.state.base === 'SOL' && tqi.bars.length > 50", timeout=30000)
            f.evaluate("tqi.setTf('1m')"); f.wait_for_function("tqi.state.tf === '1m' && tqi.bars.length > 50", timeout=30000)
        cells()[2].evaluate("tqi.applyTemplate('bild')"); h.wait_for_timeout(1000)
        # laden (Seite lädt neu)
        h.click('#mhLay'); h.wait_for_timeout(300)
        R['vier_menue'] = h.evaluate("[...document.querySelectorAll('#mhLayMenu [data-lload]')].map(x => x.innerText.replace(/\\n/g, ' | '))")
        need('4 Coins | 2 × 2 · HYPE 15m, ZEC 5m, BTC 4h, ENA 1h' in R['vier_menue'] and len(R['vier_menue']) == 2, 'Menü der Layout-Seite falsch: ' + str(R['vier_menue']))
        with h.expect_navigation(): h.click('#mhLayMenu [data-lload]:nth-of-type(3)') if False else h.evaluate("document.querySelectorAll('#mhLayMenu [data-lload]')[1].click()")
        h.wait_for_timeout(1500)
        for f in cells(): f.wait_for_function('window.tqi && tqi.bars.length > 50', timeout=40000)
        for f, (b, tf) in zip(cells(), want):
            f.wait_for_function(f"tqi.state.base === '{b}' && tqi.state.tf === '{tf}' && tqi.bars.length > 50", timeout=40000)
        h.wait_for_timeout(1200)
        R['vier_geladen'] = [f.evaluate(CELL) for f in cells()]
        need(R['vier_geladen'] == ['HYPE binance-perp 15m candles bild', 'ZEC binance-perp 5m candles bild', 'BTC binance-perp 4h candles leer', 'ENA binance-perp 1h candles bild'], 'Laden des 4er-Layouts falsch: ' + str(R['vier_geladen']))
        need(h.evaluate("localStorage.getItem('tqi-charts:layout-apply')") is None, 'Auftrag bleibt nach dem Laden liegen')
        h.screenshot(path=os.path.join(OUT, 'v197b_03_vier_geladen.png'))
        # aus dem einzelnen Chart laden: öffnet die Layout-Seite
        for f in cells()[:1]:
            f.evaluate("tqi.setSymbol('SOL')"); f.wait_for_function("tqi.state.base === 'SOL' && tqi.bars.length > 50", timeout=30000)
        h.wait_for_timeout(600); h.close()
        p.click('#layoutBtn'); p.wait_for_timeout(300)
        with p.expect_navigation(): p.evaluate("[...document.querySelectorAll('.pop [data-lload]')].find(x => x.innerText.includes('4 Coins')).click()")
        p.wait_for_timeout(1500)
        R['von_chart'] = p.evaluate("location.search")
        need(R['von_chart'] == '?multi=4', 'Laden aus dem einzelnen Chart öffnet nicht die Layout-Seite: ' + R['von_chart'])
        f1 = p.frames[1]; f1.wait_for_function("window.tqi && tqi.state.base === 'HYPE' && tqi.bars.length > 50", timeout=40000)
        # löschen
        p.click('#mhLay'); p.wait_for_timeout(300)
        p.evaluate("document.querySelector('#mhLayMenu [data-ldel]').click()"); p.wait_for_timeout(400)
        R['nach_loeschen'] = p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:layouts')).map(x => x.name)")
        need(R['nach_loeschen'] == ['4 Coins'], 'Löschen falsch: ' + str(R['nach_loeschen']))
        p.close()

        # ---------- 3) Coin-Orderflow: Feld unten als Heatmap
        c = ctx.new_page(); c.on('console', log('cf')); c.on('pageerror', lambda e: errors.append(f'[pageerror cf] {e}')); c.on('dialog', dialog)
        c.goto(URL + '?multi=cf'); c.wait_for_timeout(1500)
        need('slot=8' in c.frames[3].url, 'Coin-Orderflow startet nicht mit dem Footprint-Feld')
        with c.expect_navigation(): c.click('[data-cf3="heat"]')
        c.wait_for_timeout(1500)
        fr = c.frames[1:]
        R['cf_heat'] = re.sub(r'^.*index\.html', '', fr[2].url)
        need('slot=9' in fr[2].url and 'tpl=coinheat' in fr[2].url, 'Heatmap-Feld falsch: ' + R['cf_heat'])
        fr[2].wait_for_function('window.tqi && tqi.bars.length > 50', timeout=40000)
        fr[2].wait_for_function("tqi.coinHeat.raw.length >= 2", timeout=30000)
        R['cf_heat_zelle'] = fr[2].evaluate("({ tpl: tqi.state.template, theme: tqi.state.theme, ind: tqi.state.indicators.map(i => i.type), key: tqi.coinHeat.key, liqs: tqi.overlay.scene.liqs.length })")
        need(R['cf_heat_zelle']['tpl'] == 'coinheat' and R['cf_heat_zelle']['theme'] == 'dark' and R['cf_heat_zelle']['ind'][0] == 'liqheat' and R['cf_heat_zelle']['key'].startswith('binance-perp|') and R['cf_heat_zelle']['liqs'] == 1, 'Heatmap-Zelle falsch: ' + str(R['cf_heat_zelle']))
        need(c.evaluate("JSON.parse(localStorage.getItem('tqi-charts:multi')).cf3") == 'heat', 'Wahl „Heatmap“ wird nicht gespeichert')
        c.wait_for_timeout(2500); c.screenshot(path=os.path.join(OUT, 'v197b_04_coin_orderflow_heatmap.png'))
        c.close()

        # ---------- 4) Heatmap: Rechnung
        q = ctx.new_page(); q.on('console', log('heat')); q.on('pageerror', lambda e: errors.append(f'[pageerror heat] {e}')); q.on('dialog', dialog)
        q.goto(URL); ready(q, 100); q.wait_for_timeout(1000)
        q.evaluate("tqi.setSymbol('BTC')"); q.wait_for_function("tqi.state.base === 'BTC' && tqi.bars.length > 50", timeout=20000)
        q.evaluate("tqi.setTf('1m')"); q.wait_for_function("tqi.state.tf === '1m' && tqi.bars.length > 50", timeout=20000)
        need(q.evaluate("tqi.coinHeat.key") == '' and q.evaluate("!tqi.coinHeat.active"), 'Heatmap schreibt mit, obwohl der Indikator fehlt')
        q.evaluate("tqi.addIndicator('liqheat')"); q.wait_for_timeout(800)
        need(q.evaluate("tqi.coinHeat.key") == 'binance-perp|BTC' and q.evaluate("tqi.coinHeat.active"), 'Heatmap startet nicht mit dem Indikator')
        q.wait_for_function("tqi.coinHeat.raw.length >= 1", timeout=20000); q.wait_for_timeout(900)
        R['legende'] = q.evaluate("document.querySelector('#legend').innerText")
        need('Orderbuch Binance Perp · mitgeschrieben seit' in R['legende'] and 'Buch ±' in R['legende'], 'Legende der Heatmap falsch: ' + R['legende'][:300])
        # eigene Stände einspielen: Verbindung anhalten, Buch selbst setzen
        calc = q.evaluate("""() => {
          const H = tqi.coinHeat; H.sock.stop(); clearInterval(H._timer); H.raw = []; H.step0 = 0; H.tick = 0;
          const px = 80000, T0 = Math.floor(Date.now() / 600000) * 600000 - 3600000;
          const book = (shift, wall) => { const bids = [], asks = [];
            for (let i = 0; i < 300; i++) bids.push([+(px - 0.5 - i * 0.5 + shift).toFixed(1), 1 + (i === 40 ? wall : 0)]);
            for (let i = 0; i < 300; i++) asks.push([+(px + i * 0.5 + shift).toFixed(1), 2 + (i === 60 ? 2 * wall : 0)]);
            return { bids, asks, t: 0 }; };
          // 1 Stunde, alle 2 s; die Wand im Bid (Zeile 40) steht nur in den ersten 20 Minuten, ab Minute 30 liegt das Buch 20 $ höher
          let n = 0;
          for (let t = T0; t < T0 + 3600000; t += 2000) { const m = (t - T0) / 60000; const b = book(m >= 30 ? 20 : 0, m < 20 ? 50 : 0); b.t = t; H.book = b; if (H._snap(t)) n++; }
          const raw0 = H.raw[0], dec = (v) => 100 * (Math.pow(2, v / 2048) - 1);
          const row = (p) => Math.floor(p / H.step0 + 1e-6) - raw0.p0;
          const out = { n, tick: H.tick, step0: H.step0, rows: raw0.v.length, p0: raw0.p0 * H.step0, mid: raw0.mid * H.step0,
            bid0: dec(raw0.v[row(px - 0.5)]), ask0: dec(raw0.v[row(px)]), wall: dec(raw0.v[row(px - 0.5 - 20)]), askWall: dec(raw0.v[row(px + 30)]) };
          // Ansicht 1: ganz hineingezoomt (2 s je Spalte, 1 Zeile je Bildzeile)
          let v = H.heatFor(T0, T0 + 120000, 1200, 800, 300);
          out.v1 = { res: v.res, g: v.g, step: v.step, n: v.cols.length, unit: v.unit, exact: v.exact, b: v.cols[0].v[row(px - 0.5 - 20)], bExp: Math.round(Math.log2(1 + (79979.5 * 51) / v.unit) * 20), mid: v.cols[0].mid * v.step };
          // Ansicht 2: ganze Stunde auf 600 px, 300 $ auf 60 px → 60 s je Spalte, 10 Zeilen (5 $) je Bildzeile
          v = H.heatFor(T0, T0 + 3600000, 90, 60, 300);
          const g = v.g, c0 = v.cols[0], c25 = v.cols.find(c => c.t === T0 + 25 * 60000), c40 = v.cols.find(c => c.t === T0 + 40 * 60000);
          const vrow = (c, p) => Math.floor(p / v.step + 1e-6) - c.p0;
          const sumRow = (lo, shift, wall) => { let s = 0; for (let i = 0; i < 300; i++) { const pb = +(px - 0.5 - i * 0.5 + shift).toFixed(1), pa = +(px + i * 0.5 + shift).toFixed(1); if (Math.floor(pb / v.step + 1e-6) === lo) s += pb * (1 + (i === 40 ? wall : 0)); if (Math.floor(pa / v.step + 1e-6) === lo) s += pa * (2 + (i === 60 ? 2 * wall : 0)); } return s; };
          const wr = Math.floor((px - 20.5) / v.step + 1e-6);
          out.v2 = { res: v.res, g, step: v.step, n: v.cols.length, unit: v.unit,
            wand: c0.v[vrow(c0, px - 20.5)], wandExp: Math.min(255, Math.round(Math.log2(1 + sumRow(wr, 0, 50) / v.unit) * 20)),
            ohneWand: c25.v[vrow(c25, px - 20.5)], ohneWandExp: Math.round(Math.log2(1 + sumRow(wr, 0, 0) / v.unit) * 20),
            verschoben: [c40.p0 * v.step, c0.p0 * v.step], mid40: c40.mid * v.step };
          // Ansicht bleibt gleich → nur neue Spalten kommen dazu
          const ver = v.ver, n0 = v.cols.length; const b2 = book(20, 0); b2.t = T0 + 3600000; H.book = b2; H._snap(T0 + 3600000);
          const v3 = H.heatFor(T0, T0 + 3600000, 90, 60, 300);
          out.anhang = [v3.cols.length - n0, v3.ver > ver, v3 === v];
          const d = H.domData();
          out.dom = { tick: d.tick, nb: d.b.length, na: d.a.length, b0: d.b[0], a0: d.a[0], sumB: d.b.reduce((s, x) => s + x[1], 0), expB: b2.bids.reduce((s, x) => s + x[0] * x[1], 0) / 1000, fmt: d.fmt(1234) };
          return out; }""")
        R['rechnung'] = calc
        need(calc['n'] == 1800 and calc['tick'] == 0.5 and calc['step0'] == 0.5 and calc['rows'] == 600, 'Mitschreiben: Stufe / Zeilen falsch: ' + str({k: calc[k] for k in ('n', 'tick', 'step0', 'rows')}))
        rel = lambda a, b: abs(a - b) / b
        need(rel(calc['bid0'], 79999.5) < 1e-3 and rel(calc['ask0'], 160000) < 1e-3 and rel(calc['wall'], 79979.5 * 51) < 1e-3 and rel(calc['askWall'], 80030 * 102) < 1e-3, 'Dollar je Zeile falsch: ' + str({k: calc[k] for k in ('bid0', 'ask0', 'wall', 'askWall')}))
        need(calc['p0'] == 79850 and calc['mid'] == 79999.5, 'Unterkante / Zeile des besten Bids falsch: ' + str([calc['p0'], calc['mid']]))
        v1, v2 = calc['v1'], calc['v2']
        need(v1['res'] == 2 and v1['g'] == 1 and v1['step'] == 0.5 and v1['n'] == 1800 and v1['exact'] is True and v1['b'] == v1['bExp'] and v1['mid'] == 79999.5, 'Ansicht hineingezoomt falsch: ' + str(v1))
        need(v2['res'] == 60 and v2['g'] == 10 and v2['step'] == 5 and v2['n'] == 60 and v2['wand'] == v2['wandExp'] and v2['ohneWand'] == v2['ohneWandExp'] and v2['wand'] > v2['ohneWand'] + 20, 'Ansicht herausgezoomt (Bündeln, größter Stand je Minute) falsch: ' + str(v2))
        need(v2['verschoben'] == [79870, 79850] and v2['mid40'] == 80015, 'Verschobenes Buch (ab Minute 30 um 20 $ höher) falsch: ' + str(v2))
        need(calc['anhang'] == [1, True, True], 'Neue Spalte wird nicht angehängt (gleiches Objekt, neue Fassung): ' + str(calc['anhang']))
        dm = calc['dom']
        need(dm['tick'] == 5 and dm['nb'] == 30 and dm['na'] == 30 and rel(dm['sumB'], dm['expB']) < 1e-9 and dm['b0'][0] == 80017.5 and dm['a0'][0] == 80022.5 and dm['fmt'] == '1,2 M', 'Balken rechts (Orderbuch) falsch: ' + str(dm))
        # Bild: die letzte Stunde zeigen – Buch um den Kurs des Charts, Wände wandern mit
        q.evaluate("""() => { const H = tqi.coinHeat; H.raw = []; H.step0 = 0; H.tick = 0; H.view = { cols: [], res: 0, g: 0, step: 0, ver: 0, err: null, exact: true, unit: 0, key: '', rawN: 0, rawFirst: 0 };
          const bars = tqi.bars, T1 = Math.floor(Date.now() / 2000) * 2000, T0 = T1 - 3600000;
          const pxAt = (t) => { let i = bars.length - 1; while (i > 0 && bars[i].t > t) i--; return bars[i].c; };
          let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
          const walls = [[-120, 60], [-260, 35], [90, 45], [210, 80], [340, 30]];
          for (let t = T0; t <= T1; t += 2000) { const px = Math.round(pxAt(t) * 2) / 2, bids = [], asks = [], m = (t - T0) / 60000;
            const base = Math.round(pxAt(T0) / 50) * 50;
            for (let i = 0; i < 800; i++) { const pb = px - 0.5 - i * 0.5, pa = px + i * 0.5;
              let qb = 0.3 + 2 * rnd() * rnd(), qa = 0.3 + 2 * rnd() * rnd();
              for (const [off, q] of walls) { const lv = base + off + (m > 35 && off === 90 ? 60 : 0); if (!(off === 210 && m > 20 && m < 30)) { if (Math.abs(pb - lv) < 0.3) qb += q; if (Math.abs(pa - lv) < 0.3) qa += q; } }
              bids.push([pb, qb]); asks.push([pa, qa]); }
            H.book = { bids, asks, t }; H._snap(t); }
          tqi.chart.timeScale().setVisibleRange({ from: (T0 - 15 * 60000) / 1000, to: T1 / 1000 }); }""")
        q.wait_for_timeout(1500); q.screenshot(path=os.path.join(OUT, 'v197b_05_heatmap_hell.png'))
        q.evaluate("tqi.setTheme('dark')"); q.wait_for_timeout(1500); q.screenshot(path=os.path.join(OUT, 'v197b_06_heatmap_dunkel.png'))
        # Indikator ausblenden → Mitschreiben stoppt; anderer Coin → neues Buch
        uid = q.evaluate("tqi.state.indicators.find(i => i.type === 'liqheat').uid")
        q.evaluate(f"tqi.toggleIndicator('{uid}')"); q.wait_for_timeout(500)
        need(q.evaluate("tqi.coinHeat.key") == '' and q.evaluate("tqi.coinHeat.raw.length") == 0, 'Mitschreiben stoppt nicht beim Ausblenden')
        q.evaluate(f"tqi.toggleIndicator('{uid}'); tqi.setSymbol('ETH')"); q.wait_for_function("tqi.state.base === 'ETH' && tqi.bars.length > 50", timeout=20000); q.wait_for_timeout(600)
        need(q.evaluate("tqi.coinHeat.key") == 'binance-perp|ETH', 'Nach dem Coin-Wechsel läuft das falsche Buch: ' + q.evaluate("tqi.coinHeat.key"))
        # Börse ohne Orderbuch: Hinweis statt Heatmap
        q.evaluate("tqi.setSymbol('BTC', 'coinbase-spot')"); q.wait_for_function("tqi.state.market === 'coinbase-spot' && tqi.bars.length > 50", timeout=20000); q.wait_for_timeout(800)
        R['ohne_buch'] = q.evaluate("document.querySelector('#legend').innerText")
        need('kein öffentliches Orderbuch' in R['ohne_buch'] and q.evaluate("tqi.coinHeat.key") == '', 'Börse ohne Orderbuch: kein Hinweis: ' + R['ohne_buch'][:200])
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]
    R['probleme'] = bad
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str)[:7000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
