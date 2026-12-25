# Tests für Version 1.9.13
#  A) Leiste der Layout-Seite passt sich der Breite an: nichts läuft ineinander (1600 … 960 px, Handy bricht um), alle
#     Knöpfe bleiben erreichbar; Meldungen werden nicht abgeschnitten
#  B) Layout speichern nimmt auch Zellen mit, die noch nie verändert wurden (2 × 2 direkt nach dem Öffnen)
#  C) „4 Zeiteinheiten“: Zeichnungen von Anfang an gekoppelt (eigener Schalter); was bisher nur in einer Zelle lag, wird
#     übernommen, die Zellen-Speicher sind danach leer; neue Linie steht in allen vier; Schalter aus / wieder an
#     (ab 1.9.14 hat das Layout eigene Einzeichnungen: Übernommenes liegt im normalen Chart, das Layout beginnt leer –
#     die Erwartungen hier sind daran angepasst, ausführlich in test/v1914.py)
#  D) „4 Zeiteinheiten“ öffnet mit dem Coin des Charts, von dem man kommt (Layout-Menü), sonst mit dem zuletzt im Layout
#     gewählten; ohne „Symbol koppeln“ wird nichts vorgegeben; ein gespeichertes Layout bringt seinen Coin mit
#  E) Handy-Ansicht: ein Chart in voller Größe mit vier Knöpfen, die anderen laden beim ersten Antippen mit dem aktuellen
#     Coin; Knopf zeigt die Zeiteinheit der Zelle; gemerkter Knopf nach dem Neuladen; Eintrag im Menü „Mehr“; Handy quer;
#     ein breites, niedriges Fenster am PC bleibt bei vier Charts
#  F) Symbol-Leiste rechts bleibt bei geschlossener Seitenleiste in ihrer Spalte (Chart und Layout-Zelle)
# Aufruf: python3 test/v1913.py  → Screenshots in test/out/v1913_*.png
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
MULTI12 = {'xhair': False, 'sym': False, 'draw': False, 'v5': 1, 'v12': 1, 'symMtf': True}   # Stand von 1.9.12
def preset(items):
    sets = ' '.join("localStorage.setItem(%s, %s);" % (json.dumps(k), json.dumps(json.dumps(v))) for k, v in items.items())
    return "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); %s }" % sets
PER = "(() => { const i = tqi.state.indicators.find(x => x.type === 'tvwap'); const d = i && tqi.data.get(i.uid); return d ? d.per.map(x => x.P.tag) : null; })()"
ST = "tqi.state.base + ' ' + tqi.state.tf + ' ' + tqi.state.template"
BAR = """(() => { const bar = document.querySelector('.mh-bar'); const kids = [...bar.querySelectorAll(':scope > *, :scope .mh-lay > button')].filter(k => k.offsetParent !== null && !k.classList.contains('grow') && !k.classList.contains('mh-lay'));
  let ov = 0; for (const a of kids) for (const b of kids) { if (a === b) continue; const x = a.getBoundingClientRect(), y = b.getBoundingClientRect(); if (x.width && y.width && x.left < y.right - 0.5 && y.left < x.right - 0.5 && x.top < y.bottom - 0.5 && y.top < x.bottom - 0.5) ov++; }
  const out = kids.filter(k => k.getBoundingClientRect().right > innerWidth + 0.5 || k.getBoundingClientRect().left < -0.5).length;
  const need = ['#mhLay', '#mhOpt', '#mhOne', '[data-c="xhair"]', '[data-lay="4"]', '[data-lay="mtf"]'].filter(s => { const e = bar.querySelector(s); return !e || e.offsetParent === null; });
  return { cls: bar.className.replace('mh-bar', '').trim(), ov, out, need, h: bar.offsetHeight, doc: document.documentElement.scrollWidth <= innerWidth }; })()"""
DKEYS = "Object.keys(localStorage).filter(k => /^tqi-charts:draw:/.test(k)).sort()"
IDS = "tqi.drawings.items.map(x => x.id).sort()"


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
        names = []
        def dialog(d):
            if d.type == 'prompt': d.accept(names.pop(0) if names else 'Layout')
            else: d.accept()
        def page(ctx, tag, url=URL):
            p = ctx.new_page(); p.on('console', log(tag)); p.on('pageerror', lambda e: errors.append(f'[pageerror {tag}] {e}')); p.on('dialog', dialog)
            p.goto(url)
            return p
        ready = lambda f, n=50: f.wait_for_function(f'window.tqi && tqi.bars.length > {n}', timeout=40000)
        def settle(f, tf, tag, base=None):
            f.wait_for_function(f"window.tqi && tqi.state.tf === '{tf}'" + (f" && tqi.state.base === '{base}'" if base else '') + f" && tqi.bars.length > 50 && (() => {{ const i = tqi.state.indicators.find(x => x.type === 'tvwap'); const d = i && tqi.data.get(i.uid); return !!d && d.per.length === 1 && d.per[0].P.tag === '{tag}'; }})()", timeout=40000)
        want = [('30m', 'W'), ('1h', 'M'), ('4h', 'Q'), ('1D', 'Y')]
        cells = lambda h: h.frames[1:]
        mcfg = lambda h: h.evaluate("JSON.parse(localStorage.getItem('tqi-charts:multi') || '{}')")

        # ================================================================ A) Leiste passt sich der Breite an
        R['leiste'] = {}
        for lay in ('4', 'cf', '3'):
            for w in (1600, 1366, 1280, 1100, 960):
                ctx = context({'tqi-charts:v1': MAIN}, w, 700)
                h = page(ctx, f'leiste {lay} {w}', URL + '?multi=' + lay); h.wait_for_timeout(1200)
                r = h.evaluate(BAR); R['leiste'][f'{lay} {w}'] = [r['cls'], r['ov'], r['out'], r['h']]
                need(r['ov'] == 0 and r['out'] == 0 and not r['need'] and r['doc'], f'Leiste {lay} bei {w} px: überlappt, ragt hinaus oder Knopf fehlt: ' + str(r))
                if w == 1600: need(r['cls'] == '' and r['h'] == 42, f'Leiste {lay} bei 1600 px ist ohne Not gekürzt: ' + str(r))
                if (lay, w) in (('4', 1280), ('cf', 1280), ('4', 960)): h.screenshot(path=os.path.join(OUT, f'v1913_01_leiste_{lay}_{w}.png'), clip={'x': 0, 'y': 0, 'width': w, 'height': 120})
                if (lay, w) == ('4', 1280):
                    need(r['cls'] == 't1' and h.evaluate("getComputedStyle(document.querySelector('#mhOpt span')).display") == 'none' and h.evaluate("document.querySelector('#mhOpt svg').getBoundingClientRect().width > 10"), '1280 px: erwartet nur „Options auf 2. Bildschirm“ als Symbol: ' + str(r))
                    # Meldung nach dem Speichern wird nicht abgeschnitten
                    for f in cells(h): ready(f)
                    names.append('Leisten-Test')
                    h.click('#mhLay'); h.wait_for_timeout(300); h.click('#mhLayMenu [data-lsave]'); h.wait_for_timeout(500)
                    m = h.evaluate("(() => { const m = document.getElementById('mhMsg'); return [m.textContent, m.scrollWidth <= m.clientWidth + 1]; })()")
                    r2 = h.evaluate(BAR); R['leiste']['4 1280 Meldung'] = [m, r2['cls'], r2['ov'], r2['out']]
                    need(m == ['Layout „Leisten-Test“ gespeichert', True] and r2['ov'] == 0 and r2['out'] == 0, '1280 px: Meldung abgeschnitten oder Leiste überlappt danach: ' + str([m, r2]))
                ctx.close()
        ctx = context({'tqi-charts:v1': MAIN}, 390, 844, True)
        h = page(ctx, 'leiste handy', URL + '?multi=4'); h.wait_for_timeout(1500)
        r = h.evaluate(BAR); R['leiste']['4 Handy'] = [r['cls'], r['ov'], r['out'], r['h']]
        need(r['cls'].endswith('t5') and r['ov'] == 0 and r['out'] == 0 and not r['need'] and r['doc'] and r['h'] > 60, 'Handy: Leiste des 2 × 2 bricht nicht sauber um: ' + str(r))
        ctx.close()

        # ================================================================ B) Layout speichern: auch unveränderte Zellen
        ctx = context({'tqi-charts:v1': MAIN})
        h = page(ctx, 'speichern', URL + '?multi=4'); h.wait_for_timeout(1200)
        for f in cells(h): ready(f)
        h.wait_for_timeout(1200)
        untouched = h.evaluate("[2, 3, 4].map(n => localStorage.getItem('tqi-charts:v1:s' + n))")
        names.append('Frisch')
        h.click('#mhLay'); h.wait_for_timeout(300); h.click('#mhLayMenu [data-lsave]'); h.wait_for_timeout(500)
        L = h.evaluate("JSON.parse(localStorage.getItem('tqi-charts:layouts')).find(x => x.name === 'Frisch')")
        R['frisch'] = [untouched, {k: [v['base'], v['tf'], v['template']] for k, v in L['cells'].items()}, h.evaluate("document.getElementById('mhMsg').textContent")]
        need(untouched == [None, None, None], 'Test-Voraussetzung: Zellen 2 … 4 sollten noch nichts gespeichert haben: ' + str(untouched))
        need(R['frisch'][1] == {'1': ['BTC', '15m', 'bild'], '2': ['BTC', '1h', 'bild'], '3': ['BTC', '4h', 'bild'], '4': ['BTC', '1D', 'bild']}, 'Layout direkt nach dem Öffnen: unveränderte Zellen fehlen: ' + str(R['frisch']))
        # laden, nachdem der Haupt-Chart inzwischen etwas anderes zeigt: alle vier Zellen stellen sich um
        cells(h)[0].evaluate("tqi.setSymbol('ETH')"); cells(h)[0].wait_for_function("tqi.state.base === 'ETH' && tqi.bars.length > 50", timeout=40000); h.wait_for_timeout(700)
        h.reload(); h.wait_for_timeout(1000)
        for f in cells(h): ready(f)
        before = [f.evaluate("tqi.state.base") for f in cells(h)]
        h.click('#mhLay'); h.wait_for_timeout(300)
        with h.expect_navigation(): h.evaluate("[...document.querySelectorAll('#mhLayMenu [data-lload]')].find(x => x.innerText.includes('Frisch')).click()")
        h.wait_for_timeout(1000)
        for f in cells(h): f.wait_for_function("window.tqi && tqi.state.base === 'BTC' && tqi.bars.length > 50", timeout=40000)
        R['frisch_geladen'] = [before, [f.evaluate(ST) for f in cells(h)]]
        need(before == ['ETH'] * 4 and R['frisch_geladen'][1] == ['BTC 15m bild', 'BTC 1h bild', 'BTC 4h bild', 'BTC 1D bild'], 'Laden eines Layouts mit unveränderten Zellen falsch: ' + str(R['frisch_geladen']))
        ctx.close()

        # ================================================================ C) Zeichnungen im Layout „4 Zeiteinheiten“
        ctx = context({'tqi-charts:v1': MAIN, 'tqi-charts:multi': MULTI12, **MTF})
        p = page(ctx, 'zeichnen'); ready(p, 100); p.wait_for_timeout(800)
        # eine Linie im normalen Chart; dazu „von gestern“ je eine eigene Linie in Zelle 1 und ein Alarm in Zelle 4 (weit weg vom Kurs)
        ids = p.evaluate("(() => { const c = tqi.bars[tqi.bars.length - 1].c; const a = tqi.drawings.addAt('hline', c * 1.02), b = tqi.drawings.addAt('hline', c * 0.98), al = tqi.drawings.addAt('alert', c * 3); const all = JSON.parse(JSON.stringify(tqi.drawings.items)); const pick = (...x) => all.filter(i => x.includes(i.id)); tqi.drawings.items = tqi.drawings.items.filter(i => i.id === a.id); tqi.drawings.sel = null; tqi.drawings.save(); localStorage.setItem('tqi-charts:draw:s21:BTC', JSON.stringify(pick(a.id, b.id))); localStorage.setItem('tqi-charts:draw:s24:BTC', JSON.stringify(pick(a.id, al.id))); localStorage.setItem('tqi-charts:draw:s2:BTC', JSON.stringify(pick(b.id))); return [a.id, b.id, al.id]; })()")
        p.wait_for_timeout(400)
        R['z_vorher'] = [p.evaluate(DKEYS), p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:draw:BTC')).length")]
        need(R['z_vorher'] == [['tqi-charts:draw:BTC', 'tqi-charts:draw:s21:BTC', 'tqi-charts:draw:s24:BTC', 'tqi-charts:draw:s2:BTC'], 1], 'Test-Voraussetzung Zeichnungen falsch: ' + str(R['z_vorher']))
        p.goto(URL + '?multi=mtf'); p.wait_for_timeout(1200)
        for f, (tf, tag) in zip(cells(p), want): settle(f, tf, tag)
        p.wait_for_timeout(800)
        allids = sorted(ids)
        R['z_gekoppelt'] = [mcfg(p).get('drawMtf'), mcfg(p).get('draw'), p.evaluate(DKEYS), sorted(x['id'] for x in p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:draw:BTC'))")) == allids, [f.evaluate(IDS) == [] for f in cells(p)], p.evaluate("[document.querySelector('[data-c=\"drawMtf\"]').checked, !!document.querySelector('[data-c=\"draw\"]')]")]
        need(R['z_gekoppelt'] == [True, False, ['tqi-charts:draw:BTC', 'tqi-charts:draw:s2:BTC'], True, [True] * 4, [True, False]], 'Zeichnungen nicht gekoppelt bzw. bisherige nicht in den normalen Chart übernommen (Speicher 2 des 2 × 2 muss bleiben; ab 1.9.14 beginnt das Layout leer): ' + str(R['z_gekoppelt']))
        # neue Linie im 1D steht sofort in allen vier (ab 1.9.14 im eigenen Speicher des Layouts, nicht mehr im normalen Chart)
        nid = cells(p)[3].evaluate("tqi.drawings.addAt('hline', tqi.bars[tqi.bars.length - 1].c * 1.05).id"); p.wait_for_timeout(700)
        R['z_neu'] = [[nid in f.evaluate(IDS) for f in cells(p)], nid in [x['id'] for x in p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:draw:BTC'))")], p.evaluate(DKEYS)]
        need(R['z_neu'] == [[True] * 4, False, ['tqi-charts:draw:BTC', 'tqi-charts:draw:s25:BTC', 'tqi-charts:draw:s2:BTC']], 'Neue Linie aus dem 1D steht nicht in allen vier Charts: ' + str(R['z_neu']))
        p.screenshot(path=os.path.join(OUT, 'v1913_02_zeichnungen_gekoppelt.png'))
        # Schalter aus: jede Zelle wieder für sich (startet mit einer Kopie); wieder an: zusammengeführt, Zellen-Speicher leer
        p.uncheck('[data-c="drawMtf"]', force=True); p.wait_for_timeout(1500)
        for f, (tf, tag) in zip(cells(p), want): settle(f, tf, tag)
        p.wait_for_timeout(500)
        own = cells(p)[0].evaluate("tqi.drawings.addAt('hline', tqi.bars[tqi.bars.length - 1].c * 0.9).id"); p.wait_for_timeout(700)
        R['z_getrennt'] = [[own in f.evaluate(IDS) for f in cells(p)], [len(f.evaluate(IDS)) for f in cells(p)], len([k for k in p.evaluate(DKEYS) if re.search(r':s2[1-4]:', k)]), mcfg(p).get('drawMtf')]
        need(R['z_getrennt'] == [[True, False, False, False], [2, 1, 1, 1], 4, False], 'Schalter „Zeichnungen koppeln“ aus trennt nicht: ' + str(R['z_getrennt']))
        p.check('[data-c="drawMtf"]', force=True); p.wait_for_timeout(1500)
        for f, (tf, tag) in zip(cells(p), want): settle(f, tf, tag)
        p.wait_for_timeout(500)
        R['z_wieder'] = [[own in f.evaluate(IDS) for f in cells(p)], [len(f.evaluate(IDS)) for f in cells(p)], p.evaluate(DKEYS)]
        need(R['z_wieder'] == [[True] * 4, [2] * 4, ['tqi-charts:draw:BTC', 'tqi-charts:draw:s25:BTC', 'tqi-charts:draw:s2:BTC']], 'Wieder koppeln führt die Zeichnungen nicht zusammen: ' + str(R['z_wieder']))
        # gespeichertes Layout merkt sich den Schalter
        names.append('Mit Zeichnungen')
        p.click('#mhLay'); p.wait_for_timeout(300); p.click('#mhLayMenu [data-lsave]'); p.wait_for_timeout(500)
        LM = p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:layouts')).find(x => x.name === 'Mit Zeichnungen').multi")
        need(LM.get('drawMtf') is True and LM.get('symMtf') is True and LM.get('draw') is False, 'Gespeichertes Layout ohne die Schalter des Layouts: ' + str(LM))

        # ================================================================ D) Coin des Charts, von dem man kommt
        need(mcfg(p).get('mtfCoin') is None, 'Ohne Coin-Wechsel sollte das Layout noch keinen Coin vorgeben: ' + str(mcfg(p)))
        p.goto(URL); ready(p, 100); p.wait_for_timeout(600)
        p.evaluate("tqi.setSymbol('ETH')"); p.wait_for_function("tqi.state.base === 'ETH' && tqi.bars.length > 50", timeout=40000)
        p.click('#layoutBtn'); p.wait_for_timeout(300)
        with p.expect_navigation(): p.click('.pop [data-lay="mtf"]')
        p.wait_for_timeout(600)
        first = [f.evaluate("window.tqi ? tqi.state.base : null") for f in cells(p)]
        for f, (tf, tag) in zip(cells(p), want): settle(f, tf, tag, 'ETH')
        R['coin_vom_chart'] = [p.evaluate("location.search"), first, [f.evaluate(ST) for f in cells(p)], mcfg(p).get('mtfCoin'), p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:v1')).base")]
        need(R['coin_vom_chart'][0] == '?multi=mtf' and all(x in (None, 'ETH') for x in first) and R['coin_vom_chart'][2] == [f'ETH {tf} mtf' for tf, _ in want] and R['coin_vom_chart'][3] == {'base': 'ETH', 'market': 'binance-perp'} and R['coin_vom_chart'][4] == 'ETH', 'Layout öffnet nicht mit dem Coin des Charts (oder lädt erst den alten Coin): ' + str(R['coin_vom_chart']))
        # Coin im Layout wechseln, neu laden und ohne Chart-Coin öffnen: der zuletzt gewählte bleibt
        cells(p)[2].evaluate("tqi.setSymbol('SOL')")
        for f, (tf, tag) in zip(cells(p), want): settle(f, tf, tag, 'SOL')
        p.wait_for_timeout(600)
        p.reload(); p.wait_for_timeout(600)
        for f, (tf, tag) in zip(cells(p), want): settle(f, tf, tag, 'SOL')
        R['coin_bleibt'] = [[f.evaluate("tqi.state.base") for f in cells(p)], mcfg(p).get('mtfCoin'), p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:v1')).base")]
        need(R['coin_bleibt'] == [['SOL'] * 4, {'base': 'SOL', 'market': 'binance-perp'}, 'ETH'], 'Zuletzt im Layout gewählter Coin bleibt nicht (oder der Haupt-Chart wurde verändert): ' + str(R['coin_bleibt']))
        # eine Zelle „verstellt“ (z. B. am Handy nie geöffnet): beim Öffnen zieht das Layout sie auf den Coin der anderen
        p.goto(URL); ready(p, 100)
        p.evaluate("(() => { const k = 'tqi-charts:v1:s22', s = JSON.parse(localStorage.getItem(k)); s.base = 'BTC'; localStorage.setItem(k, JSON.stringify(s)); })()")
        p.goto(URL + '?multi=mtf'); p.wait_for_timeout(600)
        for f, (tf, tag) in zip(cells(p), want): settle(f, tf, tag, 'SOL')
        need([f.evaluate("tqi.state.base") for f in cells(p)] == ['SOL'] * 4, 'Layout gleicht eine abweichende Zelle nicht an')
        # gespeichertes Layout bringt seinen Coin mit (hier BTC), nicht den zuletzt gewählten
        p.click('#mhLay'); p.wait_for_timeout(300)
        p.evaluate("[...document.querySelectorAll('#mhLayMenu [data-lload]')].find(x => x.innerText.includes('Mit Zeichnungen')).click()")
        p.wait_for_timeout(1500)
        for f, (tf, tag) in zip(cells(p), want): settle(f, tf, tag, 'BTC')
        R['coin_layout'] = [[f.evaluate("tqi.state.base") for f in cells(p)], mcfg(p).get('mtfCoin')]
        need(R['coin_layout'] == [['BTC'] * 4, {'base': 'BTC', 'market': 'binance-perp'}], 'Gespeichertes Layout lädt nicht mit seinem Coin: ' + str(R['coin_layout']))
        # ohne „Symbol koppeln“: nichts wird vorgegeben
        p.uncheck('[data-c="symMtf"]', force=True); p.wait_for_timeout(300)
        cells(p)[0].evaluate("tqi.setSymbol('SOL')"); cells(p)[0].wait_for_function("tqi.state.base === 'SOL' && tqi.bars.length > 50", timeout=40000); p.wait_for_timeout(700)
        p.goto(URL); ready(p, 100); p.wait_for_timeout(400)
        p.click('#layoutBtn'); p.wait_for_timeout(300)
        with p.expect_navigation(): p.click('.pop [data-lay="mtf"]')
        p.wait_for_timeout(800)
        for f in cells(p): ready(f)
        R['coin_ungekoppelt'] = [[f.evaluate("tqi.state.base") for f in cells(p)], mcfg(p).get('mtfCoin'), p.evaluate("location.search")]
        need(R['coin_ungekoppelt'] == [['SOL', 'BTC', 'BTC', 'BTC'], None, '?multi=mtf'], 'Ohne „Symbol koppeln“ wird trotzdem ein Coin vorgegeben: ' + str(R['coin_ungekoppelt']))
        ctx.close()
        # neue Zellen (Layout noch nie geöffnet) starten mit dem Coin des Charts, auch wenn der gespeicherte Haupt-Stand älter ist
        ctx = context({'tqi-charts:v1': MAIN})
        p = page(ctx, 'neu', URL + '?multi=mtf&b=SOL&m=binance-perp'); p.wait_for_timeout(600)
        for f, (tf, tag) in zip(cells(p), want): settle(f, tf, tag, 'SOL')
        R['coin_neu'] = [[re.sub(r'^.*index\.html', '', f.url) for f in cells(p)][0], [f.evaluate(ST) for f in cells(p)], p.evaluate("location.search")]
        need(R['coin_neu'] == ['?slot=21&embed=1&tpl=mtf&pin=1&tf=30m&m=binance-perp&b=SOL', [f'SOL {tf} mtf' for tf, _ in want], '?multi=mtf'], 'Neue Zellen starten nicht mit dem Coin des Charts: ' + str(R['coin_neu']))
        ctx.close()

        # ================================================================ E) Handy-Ansicht
        ctx = context({'tqi-charts:v1': {**MAIN, 'base': 'ETH'}, 'tqi-charts:multi': MULTI12, **MTF}, 390, 844, True)
        m = page(ctx, 'handy'); ready(m, 50); m.wait_for_timeout(800)
        m.tap('#mbMore'); m.wait_for_timeout(500)
        R['handy_menue'] = m.evaluate("[...document.querySelectorAll('.row-btn')].map(x => x.innerText.trim()).filter(t => t.startsWith('4 Zeit'))")
        need(R['handy_menue'] == ['4 Zeiteinheiten (30m · 1h · 4h · 1D)'], 'Handy: Eintrag „4 Zeiteinheiten“ fehlt im Menü „Mehr“: ' + str(R['handy_menue']))
        m.screenshot(path=os.path.join(OUT, 'v1913_03_handy_mehr.png'))
        with m.expect_navigation(): m.tap('.row-btn[data-k="mtf"]')
        m.wait_for_timeout(800)
        settle(cells(m)[0], '30m', 'W', 'ETH'); m.wait_for_timeout(800)
        R['handy'] = m.evaluate("({ one: document.querySelector('.mh-bar').classList.contains('one'), tabs: [...document.querySelectorAll('.mh-tab')].map(x => x.textContent + (x.classList.contains('on') ? '*' : '')), frames: document.querySelectorAll('.mh-cell iframe').length, vis: [...document.querySelectorAll('.mh-cell')].map(c => getComputedStyle(c).display), doc: document.documentElement.scrollWidth <= innerWidth, bar: document.querySelector('.mh-bar').scrollWidth <= innerWidth, search: location.search })")
        c0 = cells(m)[0].evaluate("({ w: innerWidth, h: innerHeight, handy: !!document.querySelector('#mbSym') && getComputedStyle(document.querySelector('.mbar')).display !== 'none', st: " + ST + ", per: " + PER + ", chart: tqi.chart.timeScale().width() > 150, menu: !!document.querySelector('.row-btn[data-k=\"mtf\"]') })")
        R['handy']['zelle'] = c0
        need(R['handy']['one'] and R['handy']['tabs'] == ['30m*', '1h', '4h', '1D'] and R['handy']['frames'] == 1 and R['handy']['vis'] == ['block', 'none', 'none', 'none'] and R['handy']['doc'] and R['handy']['bar'] and R['handy']['search'] == '?multi=mtf', 'Handy-Ansicht: Aufbau falsch: ' + str(R['handy']))
        need(c0['w'] == 390 and c0['h'] > 700 and c0['handy'] and c0['st'] == 'ETH 30m mtf' and c0['per'] == ['W'] and c0['chart'], 'Handy-Ansicht: Chart nicht in voller Größe oder falscher Coin / VWAP: ' + str(c0))
        m.screenshot(path=os.path.join(OUT, 'v1913_04_handy_30m.png'))
        # 1D antippen: lädt jetzt erst, der 30m-Chart bleibt im Hintergrund offen
        m.tap('.mh-tab[data-tab="3"]'); m.wait_for_timeout(500)
        settle(cells(m)[1], '1D', 'Y', 'ETH'); m.wait_for_timeout(600)
        R['handy_1d'] = [m.evaluate("[...document.querySelectorAll('.mh-tab')].map(x => x.textContent + (x.classList.contains('on') ? '*' : ''))"), len(cells(m)), m.evaluate("[...document.querySelectorAll('.mh-cell')].map(c => getComputedStyle(c).display)"), cells(m)[1].evaluate("[innerWidth, " + ST + ", tqi.chart.timeScale().width() > 150]"), mcfg(m).get('mtfTab')]
        need(R['handy_1d'] == [['30m', '1h', '4h', '1D*'], 2, ['none', 'none', 'none', 'block'], [390, 'ETH 1D mtf', True], 3], 'Handy: Knopf 1D falsch: ' + str(R['handy_1d']))
        m.screenshot(path=os.path.join(OUT, 'v1913_05_handy_1d.png'))
        # Coin im 1D wechseln: der offene 30m folgt im Hintergrund, der 4h (noch nie geöffnet) startet gleich mit dem neuen Coin
        cells(m)[1].evaluate("tqi.setSymbol('SOL')")
        settle(cells(m)[1], '1D', 'Y', 'SOL'); settle(cells(m)[0], '30m', 'W', 'SOL'); m.wait_for_timeout(500)
        m.tap('.mh-tab[data-tab="2"]'); m.wait_for_timeout(400)
        f4 = cells(m)[2]
        first = f4.evaluate("window.tqi ? tqi.state.base : null")
        settle(f4, '4h', 'Q', 'SOL')
        R['handy_coin'] = [first, [f.evaluate(ST) for f in cells(m)], m.evaluate("JSON.parse(localStorage.getItem('tqi-charts:v1:s22')).base"), mcfg(m).get('mtfCoin')]
        need(first in (None, 'SOL') and R['handy_coin'][1] == ['SOL 30m mtf', 'SOL 1D mtf', 'SOL 4h mtf'] and R['handy_coin'][3] == {'base': 'SOL', 'market': 'binance-perp'}, 'Handy: Coin-Wechsel kommt in den anderen Charts nicht an: ' + str(R['handy_coin']))
        # zurück zum 30m: Chart hat wieder seine volle Größe; andere Zeiteinheit dort: der Knopf zeigt sie
        m.tap('.mh-tab[data-tab="0"]'); m.wait_for_timeout(900)
        back = cells(m)[0].evaluate("[innerWidth, innerHeight > 700, tqi.chart.timeScale().width() > 150]")
        cells(m)[0].evaluate("tqi.setTf('15m')"); settle(cells(m)[0], '15m', 'W', 'SOL'); m.wait_for_timeout(900)
        R['handy_zurueck'] = [back, m.evaluate("[...document.querySelectorAll('.mh-tab')].map(x => x.textContent + (x.classList.contains('on') ? '*' : ''))")]
        need(R['handy_zurueck'] == [[390, True, True], ['15m*', '1h', '4h', '1D']], 'Handy: zurück zum ersten Chart oder Beschriftung des Knopfs falsch: ' + str(R['handy_zurueck']))
        cells(m)[0].evaluate("tqi.setTf('30m')"); settle(cells(m)[0], '30m', 'W', 'SOL'); m.wait_for_timeout(700)
        # neu laden: der gemerkte Knopf (30m) ist offen, nur dieser Chart lädt; der 1h bekommt den Coin beim ersten Antippen
        m.tap('.mh-tab[data-tab="3"]'); m.wait_for_timeout(500)
        m.reload(); m.wait_for_timeout(800)
        settle(cells(m)[0], '1D', 'Y', 'SOL')
        m.tap('.mh-tab[data-tab="1"]'); m.wait_for_timeout(400)
        settle(cells(m)[1], '1h', 'M', 'SOL')
        R['handy_neu'] = [len(cells(m)), m.evaluate("[...document.querySelectorAll('.mh-tab')].map(x => x.textContent + (x.classList.contains('on') ? '*' : ''))"), [f.evaluate(ST) for f in cells(m)]]
        need(R['handy_neu'] == [2, ['30m', '1h*', '4h', '1D'], ['SOL 1D mtf', 'SOL 1h mtf']], 'Handy: nach dem Neuladen falsch: ' + str(R['handy_neu']))
        # „×“ führt zurück zum normalen Chart (ab 1.9.14 mit dem Coin, der in den vier Charts zuletzt offen war)
        with m.expect_navigation(): m.tap('.mh-bar.one a.tb')
        m.wait_for_function("window.tqi && tqi.bars.length > 50 && tqi.state.base === 'SOL' && location.search === ''", timeout=40000)
        need(m.evaluate("location.search") == '' and m.evaluate("tqi.state.base") == 'SOL', 'Handy: „×“ führt nicht zurück zum normalen Chart')
        ctx.close()
        # Handy quer: ebenfalls ein Chart; breites, niedriges Fenster am PC: vier Charts
        ctx = context({'tqi-charts:v1': MAIN, **MTF}, 844, 390, True)
        q = page(ctx, 'quer', URL + '?multi=mtf'); q.wait_for_timeout(800)
        settle(cells(q)[0], '30m', 'W')
        q.wait_for_timeout(800)
        wq = cells(q)[0].evaluate("(() => { const w = document.querySelector('.widgets').getBoundingClientRect(), b = document.querySelector('.widgets button').getBoundingClientRect(), c = document.querySelector('.chartwrap').getBoundingClientRect(); return [Math.round(w.width), b.left >= c.right - 0.5, b.right <= innerWidth + 0.5, innerWidth]; })()")
        R['quer'] = [q.evaluate("document.querySelector('.mh-bar').classList.contains('one')"), len(cells(q)), wq]
        need(R['quer'] == [True, 1, [46, True, True, 844]], 'Handy quer: Ansicht oder Symbol-Leiste rechts falsch: ' + str(R['quer']))
        q.screenshot(path=os.path.join(OUT, 'v1913_06_handy_quer.png'))
        ctx.close()
        ctx = context({'tqi-charts:v1': MAIN, **MTF}, 1600, 480)
        d = page(ctx, 'niedrig', URL + '?multi=mtf'); d.wait_for_timeout(1500)
        need(len(cells(d)) == 4 and not d.evaluate("document.querySelector('.mh-bar').classList.contains('one')"), 'Breites, niedriges Fenster am PC zeigt nicht die vier Charts')
        ctx.close()

        # ================================================================ F) Symbol-Leiste rechts bei geschlossener Seitenleiste
        ctx = context({'tqi-charts:v1': {**MAIN, 'rightOpen': True}}, 1400, 800)
        p = page(ctx, 'leiste rechts'); ready(p, 100); p.wait_for_timeout(800)
        RAIL = "(() => { const w = document.querySelector('.widgets').getBoundingClientRect(), b = document.querySelector('.widgets button').getBoundingClientRect(), c = document.querySelector('.chartwrap').getBoundingClientRect(); return [Math.round(w.left), Math.round(w.width), Math.round(b.left), b.left >= c.right - 0.5, document.body.classList.contains('right-closed'), Math.round(c.width)]; })()"
        a = p.evaluate(RAIL)
        p.evaluate("(() => { const w = document.querySelector('.widgets'); (w.querySelector('.on') || w.querySelector('button')).click(); })()"); p.wait_for_timeout(700)
        b = p.evaluate(RAIL)
        R['leiste_rechts'] = [a, b]
        need(a[:5] == [1354, 46, 1360, True, False] and b[:5] == [1354, 46, 1360, True, True] and b[5] == a[5] + 300, 'Symbol-Leiste rechts rutscht bei geschlossener Seitenleiste: ' + str(R['leiste_rechts']))
        p.screenshot(path=os.path.join(OUT, 'v1913_07_leiste_rechts_zu.png'), clip={'x': 1100, 'y': 0, 'width': 300, 'height': 360})
        ctx.close()
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]
    R['probleme'] = bad
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str)[:12000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
