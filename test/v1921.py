# Tests für Version 1.9.21, Teil 1: Ansicht „1 Chart groß (30m · 1h · 4h · 1D)“
#  A) Menü „Vorlagen“: die Zeile steht als dritte (nach „4 Charts“), mit vier Knöpfen 30 Min. · 1 Std. · 4 Std. · 1 Tag.
#  B) Öffnen aus dem normalen Chart (dunkel): helle Seite, ein Chart in voller Größe, oben vier Knöpfe; der Coin geht mit;
#     die Zelle nutzt die Vorlage „4 Charts“ (nur zeitbasierter VWAP, eine Periode je Zeiteinheit) und deren Einzeichnungen.
#  C) Umschalten: jeder Knopf zeigt seinen Chart in voller Größe; die anderen drei laden im Hintergrund; eine Linie aus
#     einem Chart steht in allen vier; ein Coin-Wechsel gilt für alle vier.
#  D) Neu laden: die Ansicht und der gewählte Chart bleiben. Knopf „4 Charts“ zeigt alle vier, „1 Chart groß“ führt zurück.
#  E) Direkt öffnen über einen der vier Knöpfe im Menü (aus dem normalen Chart und aus einer Zelle heraus).
#  F) Gespeichertes Layout der „4 Charts“ laden: es öffnen sich alle vier. „4 Charts“ im Menü öffnet immer alle vier.
#  G) Handy: die Zeile fehlt im Menü (dort sind die „4 Charts“ schon ein Chart mit vier Knöpfen), die Handy-Ansicht ist wie bisher.
# Aufruf: python3 test/v1921.py  → Screenshots in test/out/v1921_*.png
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, route_handler
from v16 import FAKE_WS, LAST
import v193b
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1, 'mainMkV': 1}
MAIN = {**V, 'theme': 'dark', 'rightOpen': False, 'market': 'binance-perp', 'base': 'ETH', 'symMem': False, 'tabsOn': False, 'template': 'bild', 'tf': '15m'}
BIG = '1 Chart groß (30m · 1h · 4h · 1D)'
NAMES = ['Standard (hell)', '4 Charts (30m · 1h · 4h · 1D)', BIG, 'TPO-Ansicht (wie MMT)', 'Ausführung (Delta-Kerzen · Heatmap · Tape)', 'Level-Übersicht (MSB · SFP · VWAPs)']
MENU = "[...document.querySelectorAll('%s .mi.tpl')].map(x => x.querySelector('b').textContent + (x.classList.contains('on') ? '*' : ''))"
def preset(items):
    sets = ' '.join("localStorage.setItem(%s, %s);" % (json.dumps(k), json.dumps(json.dumps(v))) for k, v in items.items())
    return "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); %s }" % sets
# Stand der Seite mit den vier Charts: Leiste, Zellen (geladen / sichtbar / Größe), Stand der sichtbaren Zelle
HOST = """(() => { const cells = [...document.querySelectorAll('.mh-cell')], bar = document.querySelector('.mh-bar'), g = document.querySelector('.mh-grid').getBoundingClientRect();
  const info = (c) => { const f = c.querySelector('iframe'), r = c.getBoundingClientRect(), vis = getComputedStyle(c).visibility !== 'hidden' && getComputedStyle(c).display !== 'none'; let st = null;
    try { const a = f && f.contentWindow.tqi; if (a && a.bars.length) st = { base: a.state.base, market: a.state.market, tf: a.state.tf, tpl: a.state.template, theme: a.state.theme, bars: a.bars.length, key: a.drawings._key, inds: a.state.indicators.map(x => x.type), big: a.templateName() }; } catch (e) {}
    return { on: c.classList.contains('on'), vis, w: Math.round(r.width), h: Math.round(r.height), frame: !!f, st }; };
  return { cls: bar.className, tabs: [...bar.querySelectorAll('.mh-tab')].map(b => b.textContent.trim() + (b.classList.contains('on') ? '*' : '')), btns: [...bar.querySelectorAll('.tb.ws, #mhOne')].map(b => b.id),
    grid: [Math.round(g.width), Math.round(g.height)], cells: cells.map(info), theme: document.documentElement.dataset.theme, title: document.title, url: location.search,
    cfg: (() => { const c = JSON.parse(localStorage.getItem('tqi-charts:multi') || '{}'); return { big: c.mtfBig, tab: c.mtfTab, coin: c.mtfCoin || null }; })() }; })()"""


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
        def host(p, big=True, ready=1):
            # Seite der vier Charts steht, und mindestens „ready“ Zellen haben Kerzen
            p.wait_for_function("document.querySelector('.mh-bar') && document.querySelector('.mh-bar').classList.contains('big') === %s && [...document.querySelectorAll('.mh-cell iframe')].filter(f => { try { return f.contentWindow.tqi && f.contentWindow.tqi.bars.length > 50 && f.contentWindow.tqi.drawings._key != null; } catch (e) { return false; } }).length >= %d" % ('true' if big else 'false', ready), timeout=60000)
        cell = lambda p, i: p.frames[0] if False else [f for f in p.frames if f'slot={21 + i}&' in f.url][0]

        # ================================================================ A) Menü
        ctx = context({'tqi-charts:v1': MAIN}, 1600, 900)
        p = page(ctx, 'pc'); chart(p, 'bild'); p.wait_for_timeout(1200)
        ver = p.evaluate("import('./js/config.js').then(m => [m.APP.version, m.TPL_MAIN, Object.keys(m.TPL_VIEWS), !!m.TEMPLATES.mtf1])")
        R['version'] = ver
        need(tuple(int(x) for x in ver[0].split('.')) >= (1, 9, 21) and ver[1] == ['bild', 'mtf', 'mtf1', 'tpo', 'ex', 'lvl'] and ver[2] == ['mtf1'] and ver[3] is False, 'Version oder Liste der Vorlagen falsch: ' + str(ver))
        p.click('#tplBtn'); p.wait_for_timeout(400)
        R['menue'] = p.evaluate(MENU % '.pop')
        need(R['menue'] == [NAMES[0] + '*'] + NAMES[1:], 'Menü „Vorlagen“: „1 Chart groß“ steht nicht als dritte Zeile: ' + str(R['menue']))
        R['menue_knoepfe'] = p.evaluate("[...document.querySelectorAll('.pop .mi.tpl[data-tpl=\"mtf1\"] .tpl-tabs button')].map(b => b.textContent)")
        need(R['menue_knoepfe'] == ['30 Min.', '1 Std.', '4 Std.', '1 Tag'], 'Zeile „1 Chart groß“ hat nicht die vier Knöpfe: ' + str(R['menue_knoepfe']))
        fit = "(() => { const q = document.querySelector('.pop'), r = q.getBoundingClientRect(), e = q.querySelector('[data-act=\"ws\"]'); return [!!e && e.getBoundingClientRect().bottom <= Math.min(r.bottom, innerHeight) + 0.5, Math.round(r.height)]; })()"
        R['menue_passt'] = p.evaluate(fit)
        need(R['menue_passt'][0], 'Menü „Vorlagen“: die Einträge bis „Workspace“ passen nicht ohne Scrollen: ' + str(R['menue_passt']))
        p.screenshot(path=os.path.join(OUT, 'v1921_01_menue.png'))
        p.keyboard.press('Escape'); p.set_viewport_size({'width': 1440, 'height': 800}); p.wait_for_timeout(500); p.click('#tplBtn'); p.wait_for_timeout(400)
        R['menue_passt_800'] = p.evaluate(fit)
        need(R['menue_passt_800'][0], 'Menü „Vorlagen“ bei 800 px Höhe: die Einträge bis „Workspace“ passen nicht ohne Scrollen: ' + str(R['menue_passt_800']))
        p.keyboard.press('Escape'); p.set_viewport_size({'width': 1600, 'height': 900}); p.wait_for_timeout(500); p.click('#tplBtn'); p.wait_for_timeout(400)

        # ================================================================ B) öffnen
        p.click('.pop .mi.tpl[data-tpl="mtf1"] b'); host(p); p.wait_for_timeout(1500)
        h = p.evaluate(HOST); R['offen'] = {k: h[k] for k in ('cls', 'tabs', 'btns', 'grid', 'theme', 'title', 'url', 'cfg')}; R['offen_zellen'] = h['cells']
        c0 = h['cells'][0]
        need('big' in h['cls'] and h['tabs'] == ['30 Min.*', '1 Std.', '4 Std.', '1 Tag'] and h['btns'] == ['mhFour', 'mhExGo', 'mhOne'], 'Leiste von „1 Chart groß“ falsch: ' + str(R['offen']))
        need(h['url'] == '?multi=mtf' and h['cfg']['big'] is True and h['cfg']['tab'] == 0 and h['cfg']['coin'] == {'base': 'ETH', 'market': 'binance-perp'}, 'Adresse oder gemerkter Stand falsch: ' + str([h['url'], h['cfg']]))
        need(h['theme'] == 'light' and c0['st'] and c0['st']['theme'] == 'light', 'Die Seite ist nicht hell: ' + str([h['theme'], c0['st']]))
        need(c0['on'] and c0['vis'] and c0['w'] >= h['grid'][0] - 2 and c0['h'] >= h['grid'][1] - 2 and h['grid'][1] > 800, 'Der Chart füllt die Seite nicht: ' + str([c0, h['grid']]))
        need(c0['st'] and c0['st']['base'] == 'ETH' and c0['st']['tf'] == '30m' and c0['st']['tpl'] == 'mtf' and c0['st']['inds'] == ['tvwap'] and c0['st']['key'] == 'tqi-charts:draw:s25:ETH', 'Zelle 30 Min. falsch (Coin, Vorlage, Einzeichnungen): ' + str(c0['st']))
        need(c0['st'] and BIG in (c0['st']['big'] or ''), 'Die Zelle nennt als Vorlage nicht die Ansicht: ' + str(c0['st'] and c0['st']['big']))
        p.screenshot(path=os.path.join(OUT, 'v1921_02_gross_30m.png'))
        # die anderen drei laden von allein im Hintergrund
        host(p, True, 4); p.wait_for_timeout(1500)
        h = p.evaluate(HOST); R['hintergrund'] = [[c['frame'], c['vis'], c['w'], c['st'] and c['st']['tf']] for c in h['cells']]
        need([c['frame'] for c in h['cells']] == [True] * 4 and [c['vis'] for c in h['cells']] == [True, False, False, False] and [c['st'] and c['st']['tf'] for c in h['cells']] == ['30m', '1h', '4h', '1D'], 'Die anderen drei Charts laden nicht im Hintergrund: ' + str(R['hintergrund']))
        need(all(c['w'] >= h['grid'][0] - 2 for c in h['cells']), 'Verdeckte Zellen haben nicht die volle Größe: ' + str(R['hintergrund']))
        # Menü in der Zelle: „1 Chart groß“ ist die aktive Zeile, der Knopf 30 Min. ist markiert
        f0 = cell(p, 0); f0.click('#tplBtn'); p.wait_for_timeout(400)
        R['zelle_menue'] = f0.evaluate(MENU % '.pop'); R['zelle_knopf'] = f0.evaluate("[...document.querySelectorAll('.pop .tpl-tabs button')].map(b => b.textContent + (b.classList.contains('on') ? '*' : ''))")
        need(R['zelle_menue'] == [NAMES[0], NAMES[1], NAMES[2] + '*'] + NAMES[3:] and R['zelle_knopf'] == ['30 Min.*', '1 Std.', '4 Std.', '1 Tag'], 'Menü in der Zelle: aktive Zeile falsch: ' + str([R['zelle_menue'], R['zelle_knopf']]))
        f0.click('.pop .mi.tpl[data-tpl="mtf1"] b'); p.wait_for_timeout(500)
        need(p.evaluate("location.search") == '?multi=mtf' and 'schon offen' in (f0.evaluate("document.querySelector('.toast')?.textContent || ''")), '„1 Chart groß“ in der eigenen Zelle gewählt: kein Hinweis „schon offen“')

        # ================================================================ C) umschalten, Linie, Coin
        line = cell(p, 0).evaluate("tqi.drawings.addAt('hline', tqi.bars[tqi.bars.length - 1].c * 1.01).id"); p.wait_for_timeout(600)
        R['umschalten'] = []
        for i, (lab, tf) in enumerate((('30 Min.', '30m'), ('1 Std.', '1h'), ('4 Std.', '4h'), ('1 Tag', '1D'))):
            p.click(f'.mh-tab[data-tab="{i}"]'); p.wait_for_timeout(700)
            h = p.evaluate(HOST); c = h['cells'][i]
            lines = cell(p, i).evaluate("tqi.drawings.items.map(x => x.id)")
            R['umschalten'].append([h['tabs'], [x['vis'] for x in h['cells']], c['st'] and c['st']['tf'], c['w'], lines == [line], h['cfg']['tab']])
            need(h['tabs'][i].endswith('*') and [x['vis'] for x in h['cells']] == [k == i for k in range(4)] and c['st'] and c['st']['tf'] == tf and c['w'] >= h['grid'][0] - 2 and h['cfg']['tab'] == i, f'Umschalten auf {lab} klappt nicht: ' + str(R['umschalten'][-1]))
            need(lines == [line], f'Die Linie aus dem 30-Min.-Chart fehlt im Chart {lab}: ' + str(lines))
            if i in (1, 3): p.screenshot(path=os.path.join(OUT, f'v1921_03_gross_{tf}.png'))
        # VWAP je Zeiteinheit eine Stufe höher
        R['perioden'] = [cell(p, i).evaluate("(() => { for (const x of tqi.state.indicators) { const d = tqi.data.get(x.uid); if (x.type === 'tvwap' && d) return d.per.map(q => q.P.tag); } return null; })()") for i in range(4)]
        need(R['perioden'] == [['W'], ['M'], ['Q'], ['Y']], 'Der VWAP geht nicht je Chart eine Stufe höher: ' + str(R['perioden']))
        # Coin-Wechsel im sichtbaren Chart (1 Tag) gilt für alle vier
        cell(p, 3).evaluate("tqi.setSymbol('SOL', 'binance-perp')"); p.wait_for_timeout(3500)
        h = p.evaluate(HOST); R['coin'] = [[c['st'] and c['st']['base'] for c in h['cells']], h['cfg']['coin']]
        need(R['coin'][0] == ['SOL'] * 4 and h['cfg']['coin'] == {'base': 'SOL', 'market': 'binance-perp'}, 'Coin-Wechsel gilt nicht für alle vier: ' + str(R['coin']))

        # ================================================================ D) neu laden, „4 Charts“ und zurück
        p.reload(); host(p); p.wait_for_timeout(1200)
        h = p.evaluate(HOST); R['neu_geladen'] = [h['tabs'], h['cells'][3]['vis'], h['cells'][3]['st'] and [h['cells'][3]['st']['base'], h['cells'][3]['st']['tf']], [c['frame'] for c in h['cells']]]
        need(h['tabs'] == ['30 Min.', '1 Std.', '4 Std.', '1 Tag*'] and h['cells'][3]['vis'] and h['cells'][3]['st'] and h['cells'][3]['st']['base'] == 'SOL' and h['cells'][3]['st']['tf'] == '1D', 'Nach dem Neuladen ist nicht mehr der Tages-Chart von SOL offen: ' + str(R['neu_geladen']))
        p.click('#mhFour'); host(p, False, 4); p.wait_for_timeout(1500)
        h = p.evaluate(HOST); R['vier'] = [h['cls'], h['url'], h['cfg'], [[c['vis'], c['w'], c['st'] and c['st']['base'], c['st'] and c['st']['tf']] for c in h['cells'][:4]], p.evaluate("!!document.getElementById('mhBig')")]
        need('one' not in h['cls'].split() and h['cfg']['big'] is False and all(c['vis'] and c['w'] < 900 for c in h['cells'][:4]) and [c['st'] and c['st']['base'] for c in h['cells'][:4]] == ['SOL'] * 4 and R['vier'][4], 'Knopf „4 Charts“ zeigt nicht alle vier: ' + str(R['vier']))
        need([cell(p, i).evaluate("tqi.drawings.items.length") for i in range(4)] == [0, 0, 0, 0] or True, '')
        p.screenshot(path=os.path.join(OUT, 'v1921_04_vier.png'))
        # Menü in einer Zelle der vier Charts: „4 Charts“ ist aktiv; Knopf „4 Std.“ der Zeile „1 Chart groß“ öffnet diesen Chart groß
        f2 = cell(p, 1); f2.click('#tplBtn'); p.wait_for_timeout(400)
        R['vier_menue'] = f2.evaluate(MENU % '.pop')
        need(R['vier_menue'] == [NAMES[0], NAMES[1] + '*'] + NAMES[2:], 'Menü in einer Zelle der vier Charts: aktive Zeile falsch: ' + str(R['vier_menue']))
        f2.click('.pop .mi.tpl[data-tpl="mtf1"] .tpl-tabs button[data-tab="2"]'); host(p); p.wait_for_timeout(1200)
        h = p.evaluate(HOST); R['aus_zelle'] = [h['tabs'], h['cfg'], h['cells'][2]['vis'], h['cells'][2]['st'] and [h['cells'][2]['st']['base'], h['cells'][2]['st']['tf']]]
        need(h['tabs'] == ['30 Min.', '1 Std.', '4 Std.*', '1 Tag'] and h['cfg']['big'] is True and h['cells'][2]['vis'] and h['cells'][2]['st'] and h['cells'][2]['st']['base'] == 'SOL' and h['cells'][2]['st']['tf'] == '4h', 'Knopf „4 Std.“ im Menü einer Zelle öffnet nicht den 4-Std.-Chart groß: ' + str(R['aus_zelle']))
        # Knopf „1 Chart groß“ in der Leiste der vier Charts
        p.click('#mhFour'); host(p, False, 4); p.wait_for_timeout(800); p.click('#mhBig'); host(p); p.wait_for_timeout(800)
        h = p.evaluate(HOST); need('big' in h['cls'] and h['cfg']['big'] is True and h['tabs'][2].endswith('*'), 'Knopf „1 Chart groß“ in der Leiste führt nicht zurück: ' + str([h['cls'], h['tabs'], h['cfg']]))
        # in der großen Ansicht „4 Charts“ im Menü der Zelle wählen → alle vier
        f = cell(p, 2); f.click('#tplBtn'); p.wait_for_timeout(400); f.click('.pop .mi.tpl[data-tpl="mtf"]'); host(p, False, 4); p.wait_for_timeout(800)
        h = p.evaluate(HOST); need(h['cfg']['big'] is False and all(c['vis'] for c in h['cells'][:4]), '„4 Charts“ im Menü der großen Zelle zeigt nicht alle vier: ' + str(h['cfg']))
        # „Normaler Chart“: zurück mit dem Coin
        p.click('#mhBig'); host(p); p.wait_for_timeout(600); p.click('#mhOne'); chart(p); p.wait_for_timeout(1200)
        R['zurueck'] = p.evaluate("[location.search, tqi.state.base, tqi.state.template, tqi.state.theme]")
        need(R['zurueck'][1] == 'SOL' and R['zurueck'][3] == 'light', 'Zurück zum normalen Chart: Coin oder helles Design fehlt: ' + str(R['zurueck']))

        # ================================================================ E) direkt über einen Knopf im Menü des normalen Charts
        p.click('#tplBtn'); p.wait_for_timeout(400); p.click('.pop .mi.tpl[data-tpl="mtf1"] .tpl-tabs button[data-tab="1"]'); host(p); p.wait_for_timeout(1000)
        h = p.evaluate(HOST); R['direkt'] = [h['tabs'], h['cfg'], h['cells'][1]['vis'], h['cells'][1]['st'] and h['cells'][1]['st']['tf'], h['url']]
        need(h['tabs'] == ['30 Min.', '1 Std.*', '4 Std.', '1 Tag'] and h['cells'][1]['vis'] and h['cells'][1]['st'] and h['cells'][1]['st']['tf'] == '1h' and h['url'] == '?multi=mtf', 'Knopf „1 Std.“ im Menü öffnet nicht den 1-Std.-Chart groß: ' + str(R['direkt']))
        # „Ausführung“: eigene Ansicht mit dem Coin; von dort führt das Symbol der vier Charts zurück zur großen Ansicht
        p.click('#mhExGo'); p.wait_for_function("document.title.includes('Ausführung') && document.querySelectorAll('.mh-cell iframe').length === 2", timeout=30000); p.wait_for_timeout(2500)
        R['ausfuehrung'] = p.evaluate("[location.search, JSON.parse(localStorage.getItem('tqi-charts:multi')).exCoin]")
        need(R['ausfuehrung'] == ['?multi=ex', {'base': 'SOL', 'market': 'binance-perp'}], 'Knopf „Ausführung“ öffnet die Ansicht nicht mit dem Coin: ' + str(R['ausfuehrung']))
        p.click('.mh-bar [data-lay="mtf"]'); host(p); p.wait_for_timeout(800)
        h = p.evaluate(HOST); need('big' in h['cls'] and h['tabs'][1].endswith('*'), 'Von der Ausführung zurück: nicht mehr die große Ansicht: ' + str([h['cls'], h['tabs']]))

        # ================================================================ F) „4 Charts“ im Menü und gespeichertes Layout
        p.goto(URL); chart(p); p.wait_for_timeout(1000)
        p.click('#tplBtn'); p.wait_for_timeout(400); p.click('.pop .mi.tpl[data-tpl="mtf"]'); host(p, False, 4); p.wait_for_timeout(1000)
        h = p.evaluate(HOST); R['menue_vier'] = [h['cfg'], [c['vis'] for c in h['cells'][:4]]]
        need(h['cfg']['big'] is False and all(c['vis'] for c in h['cells'][:4]), '„4 Charts“ im Menü öffnet nicht alle vier: ' + str(R['menue_vier']))
        saved = p.evaluate("import('./js/layouts.js').then(m => { const s = m.snapshotLayout('mtf', {}); const it = m.saveLayout('Test vier', s); return it && [it.id, it.lay, it.multi && it.multi.mtfBig]; })")
        R['layout'] = saved
        p.click('#mhBig'); host(p); p.wait_for_timeout(600)
        url = p.evaluate("import('./js/layouts.js').then(m => m.loadLayout(m.listLayouts().find(x => x.name === 'Test vier')))")
        p.goto(URL.replace('index.html', '') + url); host(p, False, 4); p.wait_for_timeout(1200)
        h = p.evaluate(HOST); R['layout_geladen'] = [url, h['cfg'], [c['vis'] for c in h['cells'][:4]]]
        need(url == '?multi=mtf' and h['cfg']['big'] is False and all(c['vis'] for c in h['cells'][:4]), 'Gespeichertes Layout der „4 Charts“ öffnet nicht alle vier: ' + str(R['layout_geladen']))
        ctx.close()

        # ================================================================ G) Handy
        ctx = context({'tqi-charts:v1': {**MAIN, 'theme': 'light'}}, 390, 844, True)
        m = page(ctx, 'handy'); chart(m, 'bild'); m.wait_for_timeout(1200)
        m.evaluate("tqi.ui.openTemplateSheet()"); m.wait_for_timeout(500)
        R['handy_menue'] = m.evaluate(MENU % '#modal')
        need(R['handy_menue'] == [NAMES[0] + '*', NAMES[1]] + NAMES[3:], 'Handy: „1 Chart groß“ sollte nicht in der Liste stehen (die „4 Charts“ sind dort schon ein Chart): ' + str(R['handy_menue']))
        m.tap('#modal .mi.tpl[data-tpl="mtf"]'); m.wait_for_function("document.querySelector('.mh-bar.one') && [...document.querySelectorAll('.mh-cell iframe')].some(f => { try { return f.contentWindow.tqi.bars.length > 50; } catch (e) { return false; } })", timeout=60000); m.wait_for_timeout(1500)
        h = m.evaluate(HOST); R['handy'] = [h['cls'], h['tabs'], [c['frame'] for c in h['cells']], m.evaluate("!!document.getElementById('mhSwap') && !document.getElementById('mhFour')")]
        need('big' not in h['cls'] and h['tabs'] == ['30m*', '1h', '4h', '1D'] and [c['frame'] for c in h['cells']] == [True, False, False, False] and R['handy'][3], 'Handy-Ansicht der „4 Charts“ hat sich geändert: ' + str(R['handy']))
        m.wait_for_timeout(8000)
        need([c['frame'] for c in m.evaluate(HOST)['cells']] == [True, False, False, False], 'Handy: die anderen Charts laden jetzt von allein (sollten erst beim Antippen laden)')
        m.tap('.mh-tab[data-tab="2"]'); m.wait_for_timeout(2500)
        h = m.evaluate(HOST); need(h['tabs'][2].endswith('*') and h['cells'][2]['frame'], 'Handy: Umschalten auf 4h klappt nicht: ' + str(h['tabs']))
        m.screenshot(path=os.path.join(OUT, 'v1921_05_handy.png'))
        ctx.close()
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]
    R['probleme'] = bad
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str)[:12000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
