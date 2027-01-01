# Tests für Version 1.9.16: die „Ausführung“ in den „4 Charts“
#  A) „4 Charts“ aus dem Menü „Vorlagen“ (Full HD, frisch): rechts neben den vier Charts steht die Spalte mit den beiden
#     Zellen der Ausführung (Delta-Kerzen oben, Heatmap · Orderbuch · Tape unten), gleicher Coin, weißes Layout,
#     Titelzeilen, Schalter „Ausführung“ in der Leiste an.
#  B) Einzeichnungen: die Spalte zeigt die der „4 Charts“ (Linie aus dem 1D steht in den Delta-Kerzen, ein Alarm aus den
#     Delta-Kerzen in allen vier Charts); der normale Chart bleibt unberührt; sein Alarm erscheint gestrichelt mit
#     „· Chart“; in der Titelzeile steht der nächste Alarm.
#  C) Coin-Wechsel: aus einem Chart und aus der Ausführung für alle sechs; ohne „Symbol koppeln“ nur für die zwei Zellen
#     der Ausführung; welcher Coin für die Ausführung taugt (NQ über ATAS nicht).
#  D) Trenner: Spalte breiter / schmaler, ihre zwei Zellen, die Charts – jeder für sich; Doppelklick zurück; bleibt gemerkt.
#  E) Schalter aus: wieder nur die vier Charts; an: Spalte wieder da.
#  F) Layout speichern / laden: merkt die Spalte, ihre Zellen und Größen; ein Layout ohne Spalte blendet sie aus.
#  G) Fadenkreuz koppeln gilt nur für die vier Charts; „4 Charts“ im Menü einer Ausführungs-Zelle: schon offen.
#  H) Wechsel „4 Charts“ ↔ „Ausführung“ über die Leiste nimmt den Coin mit; die eigene Ansicht zeigt weiter die
#     Einzeichnungen des normalen Charts.
#  I) Schmaleres Fenster (1600 px): beim ersten Öffnen aus, Leiste ungekürzt; der Schalter blendet die Spalte ein.
#  J) Handy: Knopf neben 30m · 1h · 4h · 1D wechselt zu Delta · Heatmap · Tape und zurück; die Zellen laden erst beim
#     Antippen; Zeile mit dem nächsten Alarm nur in der Ausführung; der Stand bleibt über ein Neuladen.
# Aufruf: python3 test/v1916.py  → Screenshots in test/out/v1916_*.png
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e2e
from e2e import serve, OUT, route_handler, LAST
import v193b
from v1915b import FAKE_WS, preset, MAIN, CELL, MCFG, LAYS, URL
from playwright.sync_api import sync_playwright

HOSTX = """(() => { const q = (s) => document.querySelector(s), g = q('.mh-grid'), w = q('.mh-exwrap');
  const px = (s) => s.split(' ').map(x => Math.round(parseFloat(x)));
  const fs = [...document.querySelectorAll('.mh-cell iframe')], chip = q('#exChip'), sr = q('.mh-split[data-split="r"]');
  return { cls: g.className, cols: px(getComputedStyle(g).gridTemplateColumns), rows: px(getComputedStyle(g).gridTemplateRows), xrows: w ? px(getComputedStyle(w).gridTemplateRows) : null,
    w: g.clientWidth, h: g.clientHeight, ex: q('#mhEx') ? q('#mhEx').classList.contains('on') : null, bar: q('.mh-bar').className,
    slots: fs.map(f => +new URL(f.src).searchParams.get('slot')), in: fs.map(f => new URL(f.src).searchParams.get('in')),
    caps: [...document.querySelectorAll('.mh-cs')].filter(x => !x.hidden).map(x => x.innerText.replace(/\\s+/g, ' ').trim()),
    chip: chip ? [chip.innerText.trim(), chip.className, !!chip.closest('.mh-cap'), chip.title] : null,
    splits: [...document.querySelectorAll('.mh-split')].filter(x => !x.hidden).map(x => x.dataset.split).sort(),
    rw: sr && !sr.hidden ? Math.round(sr.getBoundingClientRect().width) : null,
    lay: q('#mhLay span') ? q('#mhLay span').textContent : null, on: q('.mh-bar [data-lay].on') ? q('.mh-bar [data-lay].on').dataset.lay : null, url: location.search }; })()"""
PHONE = """(() => { const q = (s) => document.querySelector(s), chip = q('#exChip'), bar = q('.mh-bar');
  return { tabs: [...document.querySelectorAll('.mh-tab')].map(b => b.textContent + (b.classList.contains('on') ? '*' : '')), swap: [q('#mhSwap').classList.contains('on'), q('#mhSwap').title],
    cells: [...document.querySelectorAll('.mh-cell')].map(c => { const s = getComputedStyle(c); return (c.dataset.ex || c.dataset.slot) + ':' + (s.display !== 'none' && s.visibility !== 'hidden' ? 'zu sehen' : 'verdeckt'); }),
    slots: [...document.querySelectorAll('.mh-cell iframe')].map(f => +new URL(f.src).searchParams.get('slot')),
    chip: [chip.hidden, chip.innerText.trim()], fits: bar.scrollWidth <= bar.clientWidth + 1 }; })()"""
alert = lambda i, p: {'id': i, 'type': 'alert', 'pts': [{'t': int(e2e.NOW) - 3600_000, 'p': p}, {'t': int(e2e.NOW) - 3600_000, 'p': p}], 'color': '#131722', 'width': 1, 'cond': 'cross'}


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    def need(ok, msg):
        if not ok: bad.append(msg)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        answer = {'text': None}
        def context(items, w=1920, h=1080, mobile=False):
            c = browser.new_context(viewport={'width': w, 'height': h}, locale='de-DE', timezone_id='Europe/Berlin', is_mobile=mobile, has_touch=mobile, device_scale_factor=2 if mobile else 1)
            c.add_init_script(FAKE_WS)
            if items: c.add_init_script(preset(items))
            c.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), route_handler)
            c.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
            c.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
            c.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), v193b.other)
            return c
        log = lambda tag: (lambda m: errors.append(f'[{tag}] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        def dialog(d):
            if d.type == 'prompt': d.accept(answer['text'] if answer['text'] is not None else '')
            else: d.accept()
        def page(ctx, tag, url=URL):
            p = ctx.new_page(); p.on('console', log(tag)); p.on('pageerror', lambda e: errors.append(f'[pageerror {tag}] {e}')); p.on('dialog', dialog)
            p.goto(url)
            return p
        def chart(p, base=None):
            p.wait_for_function("window.tqi && tqi.bars.length > 100 && tqi.drawings._key != null" + (f" && tqi.state.base === '{base}'" if base else ''), timeout=40000)
        def ready(h, slots, base=None, timeout=60000):
            """Wartet, bis genau diese Zellen stehen (und den Coin zeigen); gibt sie nach Speicher-Nummer zurück."""
            h.wait_for_function("(s) => JSON.stringify([...document.querySelectorAll('.mh-cell iframe')].map(f => +new URL(f.src).searchParams.get('slot'))) === JSON.stringify(s)", arg=slots, timeout=20000)
            bases = base if isinstance(base, dict) else {s: base for s in slots}
            h.wait_for_function("""(b) => [...document.querySelectorAll('.mh-cell iframe')].every(f => { const a = f.contentWindow && f.contentWindow.tqi, s = new URL(f.src).searchParams.get('slot');
              return a && a.bars.length > 50 && a.drawings._key != null && (!b[s] || (a.state.base === b[s] && a.drawings._key.endsWith(':' + b[s]))); })""", arg={str(k): v for k, v in bases.items()}, timeout=timeout)
            return {int(re.search(r'slot=(\d+)', f.url).group(1)): f for f in h.frames if 'slot=' in f.url}
        bases = lambda F: [F[k].evaluate("tqi.state.base") for k in sorted(F)]
        def laymenu(h, sel=None):
            h.click('#mhLay'); h.wait_for_timeout(300)
            if sel: h.click('#mhLayMenu ' + sel); h.wait_for_timeout(700)
        def drag(h, sel, dx=0, dy=0, at=None):
            b = h.locator(sel).bounding_box()
            x, y = (b['x'] + at[0], b['y'] + at[1]) if at else (b['x'] + b['width'] / 2, b['y'] + b['height'] / 2)
            h.mouse.move(x, y); h.mouse.down(); h.mouse.move(x + dx / 2, y + dy / 2, steps=4); h.mouse.move(x + dx, y + dy, steps=4); h.mouse.up(); h.wait_for_timeout(500)
        near = lambda a, b, tol=0.012: abs(a - b) <= tol
        ALL6, FOUR = [21, 22, 23, 24, 27, 28], [21, 22, 23, 24]

        # =================================================================== A) Öffnen aus dem Menü „Vorlagen“
        ctx = context({'tqi-charts:v1': {**MAIN, 'base': 'ETH'}})
        p = page(ctx, 'chart'); chart(p, 'ETH'); p.wait_for_timeout(600)
        R['version'] = p.evaluate("import('./js/config.js').then(m => m.APP.version)")
        need(tuple(int(x) for x in R['version'].split('.')) >= (1, 9, 16), 'Version falsch: ' + str(R['version']))
        # welcher Coin taugt für die Ausführung? (NQ über ATAS nicht; ohne Börse die des normalen Charts, sonst Binance Perp)
        R['coin_regel'] = p.evaluate("""import('./js/multi.js').then(m => [m.exCoinFor({ base: 'BTC', market: 'binance-perp' }, null), m.exCoinFor({ base: 'NQ', market: 'atas-cme' }, { base: 'BTC', market: 'bybit-perp' }),
          m.exCoinFor({ base: 'SOL', market: '' }, { base: 'BTC', market: 'bybit-perp' }), m.exCoinFor({ base: 'SOL' }, { base: 'NQ', market: 'atas-cme' }), m.exCoinFor(null, null), m.exCoinFor({ base: '<x>', market: 'binance-perp' }, null)])""")
        need(R['coin_regel'] == [{'base': 'BTC', 'market': 'binance-perp'}, None, {'base': 'SOL', 'market': 'bybit-perp'}, {'base': 'SOL', 'market': 'binance-perp'}, None, None], 'Coin-Regel der Ausführung falsch: ' + str(R['coin_regel']))
        p.click('#tplBtn'); p.wait_for_timeout(350)
        with p.expect_navigation(): p.click('.pop .mi.tpl[data-tpl="mtf"]')
        F = ready(p, ALL6, 'ETH'); p.wait_for_timeout(2500)
        h, cfg = p.evaluate(HOSTX), p.evaluate(MCFG)
        R['seite'] = h
        need(h['slots'] == ALL6 and h['in'] == [None] * 4 + ['mtf', 'mtf'] and 'withex' in h['cls'] and h['ex'] is True and cfg.get('mtfEx') is True and h['on'] == 'mtf', 'Spalte mit der Ausführung fehlt in den „4 Charts“ (Full HD, frisch): ' + str(h))
        need(len(h['cols']) == 3 and near(h['cols'][2] / h['w'], 0.30) and abs(h['cols'][0] - h['cols'][1]) <= 1 and abs(h['rows'][0] - h['rows'][1]) <= 1 and abs(h['xrows'][0] - h['xrows'][1]) <= 1, 'Aufteilung falsch (Vorgabe 35 / 35 / 30 %, Zeilen je zur Hälfte): ' + str([h['cols'], h['rows'], h['xrows'], h['w']]))
        need(h['splits'] == ['c', 'r', 'x', 'xr'] and abs(h['rw'] - (h['cols'][0] + h['cols'][1])) <= 6, 'Trenner fehlen oder der waagerechte reicht nicht genau über die Charts: ' + str([h['splits'], h['rw'], h['cols']]))
        need(len(h['caps']) == 4 and h['caps'][0].startswith('Delta-Kerzen 30 Min.') and h['caps'][1].startswith('Heatmap') and h['caps'][2] == 'Orderbuch ETH' and h['caps'][3].startswith('Tape'), 'Titelzeilen der Spalte falsch: ' + str(h['caps']))
        need(h['chip'][:3] == ['Kein Alarm für ETH', 'mh-chip none', True] and h['bar'] == 'mh-bar', 'Alarm-Anzeige steht nicht in der Titelzeile der Delta-Kerzen, oder die Leiste ist bei 1920 px gekürzt: ' + str([h['chip'], h['bar']]))
        C = {k: F[k].evaluate(CELL) for k in ALL6}
        R['zellen'] = {k: [C[k]['tpl'], C[k]['tf'], C[k]['base'], C[k]['theme'], C[k]['candles'], C[k]['key'], C[k]['right']] for k in ALL6}
        need([C[k]['tpl'] for k in FOUR] == ['mtf'] * 4 and [C[k]['tf'] for k in FOUR] == ['30m', '1h', '4h', '1D'], 'Die vier Charts sind verstellt: ' + str(R['zellen']))
        need(C[27]['tpl'] == 'ex' and C[27]['tf'] == '30m' and C[27]['inds'] == ['footprint'] and C[28]['tpl'] == 'exheat' and C[28]['tf'] == '1m' and C[28]['inds'] == ['liqheat', 'bigtrades', 'volume', 'cvd'] and C[28]['right'] == [True, 'tape'] and C[28]['ct'] == 'line', 'Zellen der Ausführung falsch eingestellt: ' + str([C[27], C[28]]))
        need(all(C[k]['theme'] == 'light' and C[k]['candles'] == 'sw' and C[k]['look'] is None for k in (27, 28)) and 'ex-cell' in C[27]['cls'] and 'ex-heat' in C[28]['cls'] and 'ob-on' in C[28]['cls'], 'Zellen der Ausführung nicht im weißen Layout oder ohne Orderbuch-Spalte: ' + str([C[27]['cls'], C[28]['cls']]))
        need(all(C[k]['key'] == 'tqi-charts:draw:s25:ETH' for k in ALL6), 'Nicht alle sechs Felder nutzen die Einzeichnungen der „4 Charts“: ' + str([C[k]['key'] for k in ALL6]))
        p.screenshot(path=os.path.join(OUT, 'v1916_01_vier_charts_mit_ausfuehrung.png'))

        # =================================================================== B) Einzeichnungen und Alarme
        last = F[21].evaluate("tqi.bars[tqi.bars.length - 1].c")
        lid = F[24].evaluate("(p) => tqi.drawings.addAt('hline', p).id", last * 1.012)
        for k in (27, 28, 21): F[k].wait_for_function("(id) => tqi.drawings.items.some(x => x.id === id)", arg=lid, timeout=10000)
        aid = F[27].evaluate("(p) => { const it = tqi.drawings.addAt('alert', p); tqi.drawings.sel = null; tqi.drawings._changed(); return it.id; }", round(last * 1.03))
        for k in (21, 22, 23, 24, 28): F[k].wait_for_function("(id) => tqi.drawings.items.some(x => x.id === id)", arg=aid, timeout=10000)
        p.wait_for_function("document.getElementById('exChip').classList.contains('on')", timeout=10000)
        h = p.evaluate(HOSTX)
        R['einzeichnungen'] = [p.evaluate("(JSON.parse(localStorage.getItem('tqi-charts:draw:s25:ETH')) || []).map(x => x.type).sort()"), p.evaluate("localStorage.getItem('tqi-charts:draw:ETH')"), p.evaluate("Object.keys(localStorage).filter(k => /draw:s2[78]:/.test(k))"), h['chip'][0]]
        need(R['einzeichnungen'][:3] == [['alert', 'hline'], None, []], 'Linie und Alarm liegen nicht (nur) im Speicher der „4 Charts“: ' + str(R['einzeichnungen']))
        need(re.match(r'^Alarm [\d.]+ · Kurs noch [\d.,]+ \$ \(\d+,\d+ %\) darunter$', h['chip'][0] or '') is not None and 'Klicken: alle Alarme' in h['chip'][3], 'Alarm-Anzeige in der Titelzeile falsch: ' + str(h['chip']))
        # Alarm des normalen Charts, näher am Kurs: in der Spalte gestrichelt mit „· Chart“, in der Titelzeile der nächste
        p.evaluate("(a) => localStorage.setItem('tqi-charts:draw:ETH', JSON.stringify([a]))", alert('chart1', round(last * 0.98)))
        for k in (27, 28):
            F[k].evaluate("window.dispatchEvent(new StorageEvent('storage', { key: 'tqi-charts:draw:ETH' }))")
            F[k].wait_for_function("tqi.overlay.scene.levels.some(x => /^Alarm .* · Chart$/.test(x.label || ''))", timeout=10000)
        p.wait_for_function("document.getElementById('exChip').innerText.includes('+1')", timeout=10000)
        h = p.evaluate(HOSTX)
        R['alarm_chart'] = [h['chip'][0], F[27].evaluate("tqi.overlay.scene.levels.filter(x => /^Alarm/.test(x.label || '')).map(x => x.label.replace(/[\\d.,]+/, '#'))"), F[28].evaluate("tqi.drawings.items.length"), F[21].evaluate("tqi.drawings.items.length")]
        need('darüber' in h['chip'][0] and h['chip'][0].endswith('· +1') and R['alarm_chart'][1] == ['Alarm # · Chart'] and R['alarm_chart'][2:] == [2, 2], 'Alarm des normalen Charts fehlt als gestrichelte Linie, oder der nächste steht nicht oben: ' + str(R['alarm_chart']))
        p.wait_for_timeout(500)
        p.screenshot(path=os.path.join(OUT, 'v1916_02_alarme.png'))

        # =================================================================== C) Coin-Wechsel
        F[22].evaluate("tqi.setSymbol('BTC', 'binance-perp')")
        F = ready(p, ALL6, 'BTC'); p.wait_for_timeout(1200)
        h, cfg = p.evaluate(HOSTX), p.evaluate(MCFG)
        R['coin_aus_chart'] = [bases(F), cfg.get('mtfCoin'), cfg.get('exCoin'), h['caps'][2], h['chip'][0], [F[k].evaluate("tqi.state.template") for k in (27, 28)]]
        need(R['coin_aus_chart'] == [['BTC'] * 6, {'base': 'BTC', 'market': 'binance-perp'}, {'base': 'BTC', 'market': 'binance-perp'}, 'Orderbuch BTC', 'Kein Alarm für BTC', ['ex', 'exheat']], 'Coin-Wechsel in einem Chart gilt nicht für alle sechs Felder: ' + str(R['coin_aus_chart']))
        F[28].evaluate("tqi.setSymbol('ETH', 'binance-perp')")
        F = ready(p, ALL6, 'ETH'); p.wait_for_timeout(1200)
        cfg = p.evaluate(MCFG)
        R['coin_aus_ausfuehrung'] = [bases(F), cfg.get('mtfCoin'), cfg.get('exCoin')]
        need(R['coin_aus_ausfuehrung'] == [['ETH'] * 6, {'base': 'ETH', 'market': 'binance-perp'}, {'base': 'ETH', 'market': 'binance-perp'}], 'Coin-Wechsel in der Ausführung gilt nicht für alle sechs Felder: ' + str(R['coin_aus_ausfuehrung']))
        # ohne „Symbol koppeln“: jeder Chart für sich, die zwei Zellen der Ausführung gemeinsam
        p.click('.mh-bar label.chk:has(input[data-c="symMtf"])'); p.wait_for_timeout(300)
        F[21].evaluate("tqi.setSymbol('SOL', 'binance-perp')")
        F = ready(p, ALL6, {21: 'SOL'}); p.wait_for_timeout(1500)
        r1 = bases(F)
        F[27].evaluate("tqi.setSymbol('BTC', 'binance-perp')")
        F = ready(p, ALL6, {27: 'BTC', 28: 'BTC'}); p.wait_for_timeout(1500)
        cfg = p.evaluate(MCFG)
        R['coin_ungekoppelt'] = [cfg.get('symMtf'), r1, bases(F), cfg.get('mtfCoin'), cfg.get('exCoin')]
        need(R['coin_ungekoppelt'] == [False, ['SOL', 'ETH', 'ETH', 'ETH', 'ETH', 'ETH'], ['SOL', 'ETH', 'ETH', 'ETH', 'BTC', 'BTC'], None, {'base': 'BTC', 'market': 'binance-perp'}], 'Ohne „Symbol koppeln“: Coin-Wechsel falsch verteilt: ' + str(R['coin_ungekoppelt']))
        p.click('.mh-bar label.chk:has(input[data-c="symMtf"])'); p.wait_for_timeout(300)
        F[23].evaluate("tqi.setSymbol('BTC', 'binance-perp')")
        F = ready(p, ALL6, 'BTC'); p.wait_for_timeout(600)
        F[21].evaluate("tqi.setSymbol('ETH', 'binance-perp')")
        F = ready(p, ALL6, 'ETH'); p.wait_for_timeout(1500)

        # =================================================================== D) Trenner
        h0 = p.evaluate(HOSTX)
        drag(p, '.mh-split[data-split="x"]', dx=-192, at=(5, 60))
        h1, c1 = p.evaluate(HOSTX), p.evaluate(MCFG)
        need(near(h1['cols'][2] / h1['w'], 0.40) and abs(h1['cols'][0] - h1['cols'][1]) <= 1 and near(c1['sz']['mtf']['x'], 0.40) and h1['xrows'] == h0['xrows'] and h1['rows'] == h0['rows'], 'Trenner zwischen Charts und Spalte zieht nicht richtig: ' + str([h0['cols'], h1['cols'], c1.get('sz')]))
        drag(p, '.mh-exwrap .mh-split[data-split="xr"]', dy=104)
        h2, c2 = p.evaluate(HOSTX), p.evaluate(MCFG)
        need(near(h2['xrows'][0] / sum(h2['xrows']), 0.60, 0.02) and near(c2['sz']['mtf']['xr'], 0.60, 0.02) and h2['rows'] == h0['rows'] and h2['cols'] == h1['cols'], 'Trenner in der Spalte zieht nicht richtig (nur ihre zwei Zellen): ' + str([h2['xrows'], h2['rows'], c2.get('sz')]))
        drag(p, '.mh-split[data-split="c"]', dx=-115, at=(5, 60))
        h3, c3 = p.evaluate(HOSTX), p.evaluate(MCFG)
        need(near(h3['cols'][0] / (h3['cols'][0] + h3['cols'][1]), 0.40, 0.02) and near(c3['sz']['mtf']['c'], 0.40, 0.02) and abs(h3['cols'][2] - h2['cols'][2]) <= 1, 'Trenner zwischen den Charts verschiebt die Spalte oder teilt falsch: ' + str([h3['cols'], c3.get('sz')]))
        drag(p, '.mh-split[data-split="r"]', dy=-104)
        h4, c4 = p.evaluate(HOSTX), p.evaluate(MCFG)
        need(near(h4['rows'][0] / sum(h4['rows']), 0.40, 0.02) and near(c4['sz']['mtf']['r'], 0.40, 0.02) and h4['xrows'] == h2['xrows'], 'Waagerechter Trenner der Charts verstellt auch die Spalte: ' + str([h4['rows'], h4['xrows'], c4.get('sz')]))
        R['trenner'] = [h0['cols'], h1['cols'], h2['xrows'], h3['cols'], h4['rows'], c4['sz']['mtf']]
        p.screenshot(path=os.path.join(OUT, 'v1916_03_groessen_gezogen.png'))
        # die Zellen passen sich an (kein leerer Rand, nichts abgeschnitten)
        fitq = p.evaluate("[...document.querySelectorAll('.mh-cell iframe')].map(f => { const c = f.parentElement, s = /scale\\(([\\d.]+)\\)/.exec(f.style.transform), k = s ? +s[1] : 1; return [Math.round(parseFloat(f.style.width) * k) - c.clientWidth, Math.round(parseFloat(f.style.height) * k) - c.clientHeight]; })")
        need(all(abs(a) <= 1 and abs(b) <= 1 for a, b in fitq), 'Zellen füllen ihr Feld nach dem Ziehen nicht genau: ' + str(fitq))
        p.dblclick('.mh-split[data-split="x"]', position={'x': 5, 'y': 60}); p.wait_for_timeout(500)
        h5, c5 = p.evaluate(HOSTX), p.evaluate(MCFG)
        need(near(h5['cols'][2] / h5['w'], 0.30) and 'x' not in c5['sz']['mtf'] and near(c5['sz']['mtf']['c'], 0.40, 0.02), 'Doppelklick stellt die Vorgabe der Spalte nicht wieder her: ' + str([h5['cols'], c5.get('sz')]))
        drag(p, '.mh-split[data-split="x"]', dx=-96, at=(5, 60))
        with p.expect_navigation(): p.reload()
        F = ready(p, ALL6, 'ETH'); p.wait_for_timeout(1500)
        h6 = p.evaluate(HOSTX)
        R['trenner_neu_geladen'] = [h6['cols'], h6['rows'], h6['xrows']]
        need(near(h6['cols'][2] / h6['w'], 0.35) and near(h6['cols'][0] / (h6['cols'][0] + h6['cols'][1]), 0.40, 0.02) and near(h6['rows'][0] / sum(h6['rows']), 0.40, 0.02) and near(h6['xrows'][0] / sum(h6['xrows']), 0.60, 0.02), 'Größen sind nach dem Neuladen nicht mehr da: ' + str(R['trenner_neu_geladen']))

        # =================================================================== F) Layout speichern (mit Spalte)
        answer['text'] = 'Vier plus Ausführung'
        laymenu(p, '[data-lsave]')
        L = p.evaluate(LAYS)
        R['layout_mit'] = [[x['name'], x['lay'], sorted(x['cells'], key=int), x['multi'].get('mtfEx'), x['multi'].get('sz'), x['cells'].get('27', {}).get('template'), x['cells'].get('28', {}).get('base')] for x in L]
        need(len(L) == 1 and R['layout_mit'][0][:4] == ['Vier plus Ausführung', 'mtf', ['21', '22', '23', '24', '27', '28'], True] and near(L[0]['multi']['sz']['x'], 0.35) and near(L[0]['multi']['sz']['xr'], 0.60, 0.02) and R['layout_mit'][0][5:] == ['ex', 'ETH'], 'Layout merkt Spalte, Zellen oder Größen nicht: ' + str(R['layout_mit']))
        laymenu(p)
        R['layout_text'] = p.evaluate("[...document.querySelectorAll('#mhLayMenu [data-lload] small')].map(x => x.textContent)")
        need(len(R['layout_text']) == 1 and R['layout_text'][0].endswith('· mit Ausführung'), 'Beschreibung des Layouts nennt die Ausführung nicht: ' + str(R['layout_text']))
        p.keyboard.press('Escape'); p.mouse.click(600, 500); p.wait_for_timeout(300)

        # =================================================================== E) Schalter aus / an
        with p.expect_navigation(): p.click('#mhEx')
        F = ready(p, FOUR, 'ETH'); p.wait_for_timeout(1200)
        h, cfg = p.evaluate(HOSTX), p.evaluate(MCFG)
        R['aus'] = h
        need(h['slots'] == FOUR and 'withex' not in h['cls'] and h['ex'] is False and cfg.get('mtfEx') is False and h['splits'] == ['c', 'r'] and len(h['cols']) == 2 and h['xrows'] is None and h['chip'] is None, 'Schalter aus: die Spalte ist noch da: ' + str(h))
        need(near(h['cols'][0] / h['w'], 0.40, 0.02) and near(h['rows'][0] / sum(h['rows']), 0.40, 0.02) and abs(h['rw'] - h['w']) <= 2, 'Schalter aus: die vier Charts haben ihre Größen nicht mehr: ' + str([h['cols'], h['rows'], h['rw']]))
        p.screenshot(path=os.path.join(OUT, 'v1916_04_schalter_aus.png'))
        F[21].evaluate("tqi.setSymbol('BTC', 'binance-perp')")
        F = ready(p, FOUR, 'BTC'); p.wait_for_timeout(800)
        answer['text'] = 'Nur vier'
        laymenu(p, '[data-lsave]')
        L = p.evaluate(LAYS)
        R['layout_ohne'] = [[x['name'], sorted(x['cells'], key=int), x['multi'].get('mtfEx')] for x in L]
        need(R['layout_ohne'] == [['Vier plus Ausführung', ['21', '22', '23', '24', '27', '28'], True], ['Nur vier', ['21', '22', '23', '24'], False]], 'Layout ohne Spalte falsch gespeichert: ' + str(R['layout_ohne']))
        # erstes Layout laden: Spalte, Coin und Größen sind wieder da
        laymenu(p)
        with p.expect_navigation(): p.evaluate("[...document.querySelectorAll('#mhLayMenu [data-lload]')].find(x => x.innerText.includes('Vier plus')).click()")
        F = ready(p, ALL6, 'ETH'); p.wait_for_timeout(1500)
        h, cfg = p.evaluate(HOSTX), p.evaluate(MCFG)
        R['layout_geladen'] = [h['slots'], h['cols'], h['xrows'], h['lay'], bases(F), cfg.get('mtfEx')]
        need(h['slots'] == ALL6 and h['ex'] is True and near(h['cols'][2] / h['w'], 0.35) and near(h['xrows'][0] / sum(h['xrows']), 0.60, 0.02) and h['lay'] == 'Vier plus Ausführung' and bases(F) == ['ETH'] * 6, 'Layout mit Spalte lädt nicht vollständig: ' + str(R['layout_geladen']))
        laymenu(p)
        with p.expect_navigation(): p.evaluate("[...document.querySelectorAll('#mhLayMenu [data-lload]')].find(x => x.innerText.includes('Nur vier')).click()")
        F = ready(p, FOUR, 'BTC'); p.wait_for_timeout(1000)
        h = p.evaluate(HOSTX)
        need(h['slots'] == FOUR and h['ex'] is False and h['lay'] == 'Nur vier', 'Layout ohne Spalte blendet sie nicht aus: ' + str(h))
        with p.expect_navigation(): p.click('#mhEx')
        F = ready(p, ALL6, 'BTC'); p.wait_for_timeout(1500)
        need(p.evaluate(HOSTX)['slots'] == ALL6 and p.evaluate(MCFG).get('mtfEx') is True, 'Schalter an: die Spalte kommt nicht wieder')

        # =================================================================== G) Fadenkreuz, Vorlagen-Menü einer Zelle
        p.click('.mh-bar label.chk:has(input[data-c="xhair"])'); p.wait_for_timeout(300)
        for k in ALL6: F[k].evaluate("window.__xh = 0; window.addEventListener('message', (e) => { if (e.data && e.data.type === 'tqi-xhair') window.__xh++; })")
        box = p.locator('.mh-cell[data-slot="1"]').bounding_box()
        for i in range(8): p.mouse.move(box['x'] + box['width'] * 0.35 + i * 9, box['y'] + box['height'] * 0.5 + i * 3); p.wait_for_timeout(60)
        p.wait_for_timeout(400)
        x1 = [F[k].evaluate("window.__xh") for k in ALL6]
        # Maus in die Delta-Kerzen (das Verlassen des Charts geht noch an die anderen drei), dann dort bewegen: nichts geht hinaus
        box = p.locator('.mh-cell[data-ex="fp"]').bounding_box()
        p.mouse.move(box['x'] + box['width'] * 0.4, box['y'] + box['height'] * 0.5); p.wait_for_timeout(900)
        x2 = [F[k].evaluate("window.__xh") for k in ALL6]
        for i in range(1, 9): p.mouse.move(box['x'] + box['width'] * 0.4 + i * 9, box['y'] + box['height'] * 0.5 + i * 3); p.wait_for_timeout(60)
        p.wait_for_timeout(500)
        x3 = [F[k].evaluate("window.__xh") for k in ALL6]
        R['fadenkreuz'] = [x1, x2, x3]
        need(min(x1[1:4]) > 0 and x1[4:] == [0, 0] and x3 == x2 and x3[4:] == [0, 0], 'Fadenkreuz koppeln: die Ausführung macht mit oder die vier Charts nicht: ' + str(R['fadenkreuz']))
        p.click('.mh-bar label.chk:has(input[data-c="xhair"])'); p.wait_for_timeout(200)
        F[27].evaluate("tqi.ui.pickTemplate('mtf')"); p.wait_for_timeout(600)
        R['schon_offen'] = [p.evaluate("location.search"), F[27].evaluate("[...document.querySelectorAll('.toast')].map(t => t.textContent)")]
        need(R['schon_offen'][0] == '?multi=mtf' and any('schon offen' in t for t in R['schon_offen'][1]), '„4 Charts“ im Menü einer Ausführungs-Zelle lädt die Seite neu, statt „schon offen“ zu melden: ' + str(R['schon_offen']))

        # =================================================================== H) Wechsel zur eigenen Ansicht und zurück
        with p.expect_navigation(): p.click('.mh-bar [data-lay="ex"]')
        F = ready(p, [27, 28], 'BTC'); p.wait_for_timeout(1500)
        R['zur_ausfuehrung'] = [p.evaluate("location.search"), [f.url.split('index.html')[1] for f in p.frames if 'slot=' in f.url], [F[k].evaluate("tqi.drawings._key") for k in (27, 28)], p.evaluate(MCFG).get('exCoin')]
        need(R['zur_ausfuehrung'][0] == '?multi=ex' and not any(re.search(r'[?&]in=', u) for u in R['zur_ausfuehrung'][1]) and R['zur_ausfuehrung'][2] == ['tqi-charts:draw:BTC'] * 2 and R['zur_ausfuehrung'][3] == {'base': 'BTC', 'market': 'binance-perp'}, 'Eigene Ansicht „Ausführung“: Coin geht nicht mit, oder sie zeigt nicht die Einzeichnungen des normalen Charts: ' + str(R['zur_ausfuehrung']))
        F[28].evaluate("tqi.setSymbol('SOL', 'binance-perp')")
        F = ready(p, [27, 28], 'SOL'); p.wait_for_timeout(800)
        with p.expect_navigation(): p.click('.mh-bar [data-lay="mtf"]')
        F = ready(p, ALL6, 'SOL'); p.wait_for_timeout(1500)
        R['zurueck'] = [p.evaluate("location.search"), bases(F), [F[k].evaluate("tqi.drawings._key") for k in (21, 27, 28)]]
        need(R['zurueck'] == ['?multi=mtf', ['SOL'] * 6, ['tqi-charts:draw:s25:SOL'] * 3], 'Zurück in die „4 Charts“: Coin geht nicht mit oder falscher Speicher: ' + str(R['zurueck']))
        ctx.close()

        # =================================================================== I) schmaleres Fenster: beim ersten Öffnen aus
        nc = context({'tqi-charts:v1': MAIN}, 1600, 900)
        n = page(nc, 'schmal', URL + '?multi=mtf&b=BTC&m=binance-perp')
        F = ready(n, FOUR, 'BTC'); n.wait_for_timeout(1200)
        h, cfg = n.evaluate(HOSTX), n.evaluate(MCFG)
        R['schmal'] = [h['slots'], h['ex'], cfg.get('mtfEx'), h['bar'], h['cols']]
        # ab 1.9.21 steht der Knopf „1 Chart groß“ mit in der Leiste (braucht ungekürzt 1657 px): bei 1600 px darf deshalb die erste Stufe greifen
        # (nur „Options auf 2. Bildschirm“ als Symbol), mehr nicht
        lab = n.evaluate("['#mhEx', '#mhBig', '#mhLay', '#mhOne'].map(s => getComputedStyle(document.querySelector(s + ' span')).display !== 'none')")
        R['schmal'].append(lab)
        need(h['slots'] == FOUR and h['ex'] is False and cfg.get('mtfEx') is False and h['bar'] in ('mh-bar', 'mh-bar t1') and all(lab) and abs(h['cols'][0] - h['cols'][1]) <= 1, 'Bei 1600 px ist die Spalte von allein an, oder die Leiste ist mehr als eine Stufe gekürzt: ' + str(R['schmal']))
        with n.expect_navigation(): n.click('#mhEx')
        F = ready(n, ALL6, 'BTC'); n.wait_for_timeout(1500)
        h = n.evaluate(HOSTX)
        need(h['slots'] == ALL6 and h['ex'] is True and near(h['cols'][2] / h['w'], 0.30), 'Bei 1600 px blendet der Schalter die Spalte nicht ein: ' + str(h))
        n.screenshot(path=os.path.join(OUT, 'v1916_05_1600px.png'))
        nc.close()

        # =================================================================== J) Handy
        mc = context({'tqi-charts:v1': MAIN, 'tqi-charts:draw:s25:BTC': [alert('h1', round(LAST * 1.03))]}, 393, 852, mobile=True)
        m = page(mc, 'handy', URL + '?multi=mtf&b=BTC&m=binance-perp')
        F = ready(m, [21], 'BTC'); m.wait_for_timeout(1200)
        a = m.evaluate(PHONE)
        R['handy_charts'] = a
        need(a['tabs'] == ['30m*', '1h', '4h', '1D'] and a['swap'][0] is False and a['swap'][1].startswith('Ausführung') and a['slots'] == [21] and a['chip'][0] is True and a['fits'] and a['cells'] == ['1:zu sehen', '2:verdeckt', '3:verdeckt', '4:verdeckt'], 'Handy, „4 Charts“: Knöpfe, Zellen oder Leiste falsch: ' + str(a))
        m.screenshot(path=os.path.join(OUT, 'v1916_06_handy_charts.png'))
        m.tap('#mhSwap')
        F = ready(m, [21, 27, 28], 'BTC'); m.wait_for_timeout(2500)
        b = m.evaluate(PHONE)
        R['handy_delta'] = [b, m.evaluate(MCFG).get('mtfTab'), [f.url.split('index.html')[1][-7:] for f in m.frames if 'slot=2' in f.url and 'slot=21' not in f.url], [F[k].evaluate("tqi.drawings._key") for k in (27, 28)]]
        need(b['tabs'] == ['Delta*', 'Heatmap', 'Tape'] and b['swap'][0] is True and b['swap'][1].startswith('Zurück') and b['cells'] == ['1:verdeckt', '2:verdeckt', '3:verdeckt', '4:verdeckt', 'fp:zu sehen', 'heat:verdeckt'] and b['fits'] and R['handy_delta'][1] == 4, 'Handy: der Knopf wechselt nicht zur Ausführung (Delta): ' + str(R['handy_delta']))
        need(b['chip'][0] is False and b['chip'][1].startswith('Alarm ') and 'darunter' in b['chip'][1] and R['handy_delta'][2] == ['&in=mtf'] * 2 and R['handy_delta'][3] == ['tqi-charts:draw:s25:BTC'] * 2, 'Handy: Zeile mit dem nächsten Alarm fehlt, oder die Zellen zeigen nicht die Einzeichnungen der „4 Charts“: ' + str(R['handy_delta']))
        m.screenshot(path=os.path.join(OUT, 'v1916_07_handy_delta.png'))
        m.tap('.mh-tab[data-tab="5"]'); m.wait_for_timeout(1500)
        c5 = [m.evaluate(PHONE), 'ex-tape' in F[28].evaluate("document.body.className")]
        m.screenshot(path=os.path.join(OUT, 'v1916_08_handy_heatmap.png'))
        m.tap('.mh-tab[data-tab="6"]'); m.wait_for_timeout(1500)
        c6 = [m.evaluate(PHONE), 'ex-tape' in F[28].evaluate("document.body.className"), m.evaluate(MCFG).get('mtfTab')]
        R['handy_heat_tape'] = [c5[0]['tabs'], c5[0]['cells'][4:], c5[1], c6[0]['tabs'], c6[0]['cells'][4:], c6[1], c6[2]]
        need(R['handy_heat_tape'] == [['Delta', 'Heatmap*', 'Tape'], ['fp:verdeckt', 'heat:zu sehen'], False, ['Delta', 'Heatmap', 'Tape*'], ['fp:verdeckt', 'heat:zu sehen'], True, 6], 'Handy: Heatmap / Tape schalten nicht richtig: ' + str(R['handy_heat_tape']))
        # zurück zu den Charts: die Zellen der Ausführung bleiben geladen, die Alarm-Zeile verschwindet; anderer Chart
        m.tap('#mhSwap'); m.wait_for_timeout(800)
        d = m.evaluate(PHONE)
        m.tap('.mh-tab[data-tab="1"]')
        F = ready(m, [21, 22, 27, 28], 'BTC'); m.wait_for_timeout(800)
        e = m.evaluate(PHONE); cfg = m.evaluate(MCFG)
        R['handy_zurueck'] = [d['tabs'], d['cells'], d['chip'][0], d['slots'], e['tabs'], e['cells'][:2], [cfg.get('mtfTab'), cfg.get('mtfTabC')]]
        need(R['handy_zurueck'] == [['30m*', '1h', '4h', '1D'], ['1:zu sehen', '2:verdeckt', '3:verdeckt', '4:verdeckt', 'fp:verdeckt', 'heat:verdeckt'], True, [21, 27, 28], ['30m', '1h*', '4h', '1D'], ['1:verdeckt', '2:zu sehen'], [1, 1]], 'Handy: zurück zu den Charts falsch: ' + str(R['handy_zurueck']))
        # Coin-Wechsel in einem Chart gilt auch für die (verdeckte) Ausführung
        F[22].evaluate("tqi.setSymbol('ETH', 'binance-perp')")
        F = ready(m, [21, 22, 27, 28], 'ETH'); m.wait_for_timeout(800)
        # der Knopf führt zum zuletzt gezeigten Feld der Ausführung (Tape); der Stand bleibt über ein Neuladen
        m.tap('#mhSwap'); m.wait_for_timeout(800)
        f1 = m.evaluate(PHONE)
        with m.expect_navigation(): m.reload()
        F = ready(m, [27, 28], 'ETH'); m.wait_for_timeout(2500)
        g = m.evaluate(PHONE)
        m.tap('#mhSwap')
        F = ready(m, [22, 27, 28], 'ETH'); m.wait_for_timeout(800)
        k = m.evaluate(PHONE)
        R['handy_neu_geladen'] = [f1['tabs'], g['tabs'], g['slots'], g['cells'], 'ex-tape' in F[28].evaluate("document.body.className"), k['tabs'], k['slots'], k['chip'][0]]
        need(R['handy_neu_geladen'] == [['Delta', 'Heatmap', 'Tape*'], ['Delta', 'Heatmap', 'Tape*'], [27, 28], ['1:verdeckt', '2:verdeckt', '3:verdeckt', '4:verdeckt', 'fp:verdeckt', 'heat:zu sehen'], True, ['30m', '1h*', '4h', '1D'], [22, 27, 28], True], 'Handy: Stand nach dem Neuladen falsch: ' + str(R['handy_neu_geladen']))
        mc.close()
        # schmales Handy (360 px): die Leiste passt in beiden Zuständen
        sc = context({'tqi-charts:v1': MAIN}, 360, 760, mobile=True)
        s = page(sc, 'handy schmal', URL + '?multi=mtf&b=BTC&m=binance-perp')
        ready(s, [21], 'BTC'); s.wait_for_timeout(600)
        f1 = s.evaluate(PHONE)['fits']
        s.tap('#mhSwap'); ready(s, [21, 27, 28], 'BTC'); s.wait_for_timeout(600)
        R['handy_360'] = [f1, s.evaluate(PHONE)['fits']]
        need(R['handy_360'] == [True, True], 'Handy mit 360 px: die Leiste läuft über: ' + str(R['handy_360']))
        sc.close()
        browser.close()
    srv.shutdown()
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str))
    errs = [e for e in errors if 'favicon' not in e and 'manifest' not in e]
    print('\nKonsolen-Fehler:', len(errs))
    for e in errs[:20]: print('  ', e[:300])
    print('\nNicht bestanden:', len(bad))
    for x in bad: print('  ✗', x[:700])
    if bad or errs: sys.exit(1)
    print('OK')


if __name__ == '__main__':
    main()
