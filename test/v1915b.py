# Tests für Version 1.9.15, Teil 2: Ansicht „Ausführung“, Layout speichern wie bei TradingView, starkes Delta
#  A) „Ausführung“ im Menü „Vorlagen“ öffnet das Layout mit dem Coin des Charts: links Delta-Kerzen 30 Min. (Bid × Ask,
#     Tabelle Ask / Bid / Delta), rechts Heatmap (Linie, Weiß → Grau → Schwarz, Kreise, Volumen, CVD) mit Orderbuch-Spalte
#     und Tape im ATAS-Stil. Weißes Layout, auch wenn der normale Chart dunkel ist und eigene Farben hat. Titelzeile steht
#     genau über den Spalten der Zelle; die Orderbuch-Spalte liegt auf der Höhe der Preise im Chart.
#  B) Alarme: beide Zellen zeigen die Einzeichnungen des normalen Charts; ein Alarm aus den „4 Charts“ erscheint als
#     Linie; oben stehen der nächste Alarm und der Abstand zum Kurs.
#  C) Coin-Wechsel gilt für beide Zellen; „Ein Chart“ nimmt den Coin mit; eine andere Vorlage in einer Zelle führt zum
#     einzelnen Chart; NQ über ATAS gibt es dort nicht.
#  D) Größen der Felder: Trenner ziehen, Doppelklick zurück – auch im 2 × 2 und im Layout „1 groß + 2“ (getauscht).
#  E) Layout speichern wie bei TradingView: Speichern unter, Speichern (ein Klick, Strg + S), Umbenennen, Laden stellt
#     Coin, Zeiteinheit, Design, Zoom und Größen wieder her, automatisch speichern, Löschen; ein Layout im alten Format
#     lässt Design und Größen, wie sie sind. Einzelner Chart: Design, Zoom und Seitenleiste gehören zum Layout.
#  F) Starkes Delta: Rahmen um starke Preisstufen und um das Delta starker Kerzen, abschaltbar.
#  G) Wecker: Knopf „Ausführung … öffnen“.
#  H) Handy: drei Knöpfe Delta · Heatmap · Tape, beide Zellen laden, Zeile mit dem nächsten Alarm.
# Aufruf: python3 test/v1915b.py  → Screenshots in test/out/v1915b_*.png
import io, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e2e
from e2e import serve, OUT, route_handler, LAST, FACT
import v193b
from PIL import Image
from playwright.sync_api import sync_playwright

ORIGIN = 'http://tqi.test:8765'
URL = ORIGIN + '/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1}
BASE = {**V, 'rightOpen': False, 'market': 'binance-perp', 'base': 'BTC', 'symMem': False, 'tabsOn': False, 'watchlist': ['BTC', 'ETH']}
# normaler Chart: dunkel, mit eigenen Kerzenfarben – die Ansicht „Ausführung“ bleibt trotzdem weiß
MAIN_DARK = {**BASE, 'template': 'bild', 'theme': 'dark', 'candles': 'tv', 'tf': '15m', 'indicators': [], 'chartCol': {'up': '#00ff00', 'down': '#ff00ff', 'bg': '#101010', 'gridV': True, 'gridH': True}}
MAIN = {**BASE, 'template': 'bild', 'theme': 'light', 'tf': '15m', 'indicators': []}
NAME_EX = 'Ausführung (Delta-Kerzen · Heatmap · Tape)'
# simulierter WebSocket mit eigenem Kurs je Coin (BTC, ETH …): Trades, Orderbuch-Änderungen
FAKE_WS = """
(() => {
  const LAST = %LAST%, FACT = %FACT%;
  const fac = (u) => { const m = /\\/([a-z0-9]+)@/.exec(u) || /streams=([a-z0-9]+)@/.exec(u); const s = m ? m[1].toUpperCase() : 'BTCUSDT'; for (const k in FACT) if (s.startsWith(k)) return FACT[k]; return 1 / 1000; };
  const PX = (window.__px = window.__px || {});
  class FakeWS {
    constructor(url) {
      this.url = url; this.readyState = 0; this.f = fac(url); this.k = String(this.f);
      if (!PX[this.k]) PX[this.k] = LAST * this.f;
      window.__ws = (window.__ws || []).concat([url]);
      setTimeout(() => { this.readyState = 1; this.onopen && this.onopen({}); this._start(); }, 120);
    }
    _emit(obj) { if (this.readyState === 1 && this.onmessage) this.onmessage({ data: JSON.stringify(obj) }); }
    _start() {
      const u = this.url, k = this.k, combined = u.includes('/stream?');
      if (u.includes('aggTrade')) {
        this._t = setInterval(() => {
          const n = 1 + Math.floor(Math.random() * 4);
          for (let i = 0; i < n; i++) {
            PX[k] *= 1 + (Math.random() - 0.5) * 0.0004;
            const big = Math.random() < 0.04, q = (big ? 4 + Math.random() * 12 : Math.random() * 0.4) / (this.f * 1 || 1) * this.f / this.f;
            const d = { e: 'aggTrade', E: Date.now(), s: 'X', a: 1, p: PX[k].toFixed(1), q: q.toFixed(3), f: 1, l: 1, T: Date.now(), m: Math.random() < 0.5 };
            this._emit(combined ? { stream: 'x@aggTrade', data: d } : d);
          }
        }, 120);
      }
      if (u.includes('@depth@100ms')) {
        let id = 1001, prev = 995;
        this._d = setInterval(() => {
          const px = PX[k], b = [], a = [];
          for (let i = 0; i < 12; i++) { const j = Math.floor(Math.random() * 400); b.push([(px - 0.1 - j * 0.5).toFixed(1), (Math.random() < 0.15 ? 0 : Math.random() * 4).toFixed(3)]); a.push([(px + 0.1 + j * 0.5).toFixed(1), (Math.random() < 0.15 ? 0 : Math.random() * 4).toFixed(3)]); }
          const U = prev + 1, uu = id;
          this._emit({ e: 'depthUpdate', E: Date.now(), T: Date.now(), s: 'X', U: id === 1001 ? 995 : U, u: uu, pu: id === 1001 ? 990 : prev, b, a });
          prev = uu; id += 3;
        }, 100);
      }
    }
    send() {}
    close() { this.readyState = 3; clearInterval(this._t); clearInterval(this._d); this.onclose && this.onclose({}); }
  }
  FakeWS.CONNECTING = 0; FakeWS.OPEN = 1; FakeWS.CLOSING = 2; FakeWS.CLOSED = 3;
  window.WebSocket = FakeWS;
})();
""".replace('%LAST%', str(LAST)).replace('%FACT%', json.dumps(FACT))


def preset(items):
    sets = ' '.join("localStorage.setItem(%s, %s);" % (json.dumps(k), json.dumps(json.dumps(v))) for k, v in items.items())
    return "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); %s }" % sets


CELL = """(() => { const st = tqi.state, cc = st.chartCol || {}; return { tpl: st.template, tf: st.tf, base: st.base, mk: st.market, ct: st.chartType, theme: st.theme, candles: st.candles,
  col: [cc.up || 'auto', cc.bg || 'auto', !!cc.gridV, !!cc.gridH, cc.tapeUp, cc.tapeDn], line: st.lineCol || null, right: [!!st.rightOpen, st.rightPanel],
  inds: st.indicators.map(x => x.type), sp: tqi.chart.timeScale().options().barSpacing, cls: document.body.className.split(' ').sort().join(' '),
  widgets: getComputedStyle(document.getElementById('widgets')).display, key: tqi.drawings._key, look: tqi._lookSig }; })()"""
HOST = """(() => { const q = (s) => document.querySelector(s); return { title: document.title, theme: document.documentElement.dataset.theme,
  coin: q('#exCoin')?.innerText.replace(/\\s+/g, ' ').trim(), chip: q('#exChip')?.innerText.trim(), chipCls: q('#exChip')?.className, chipTitle: q('#exChip')?.title,
  caps: [...document.querySelectorAll('.mh-cs')].filter(x => !x.hidden).map(x => [x.innerText.replace(/\\s+/g, ' ').trim(), Math.round(x.getBoundingClientRect().width)]),
  cols: getComputedStyle(q('.mh-grid')).gridTemplateColumns.split(' ').map(x => Math.round(parseFloat(x))), rows: getComputedStyle(q('.mh-grid')).gridTemplateRows.split(' ').map(x => Math.round(parseFloat(x))),
  lay: q('#mhLay span')?.textContent, on: q('.mh-bar [data-lay].on')?.dataset.lay, url: location.search }; })()"""
MCFG = "JSON.parse(localStorage.getItem('tqi-charts:multi') || '{}')"
LAYS = "JSON.parse(localStorage.getItem('tqi-charts:layouts') || '[]')"
ORANGE = (255, 149, 0)


def orange(png, box=None):
    """Zahl der Bildpunkte in der Markier-Farbe (Rahmen um starkes Delta)."""
    im = Image.open(io.BytesIO(png)).convert('RGB')
    if box: im = im.crop(box)
    n = 0
    for r, g, b in im.getdata():
        if abs(r - ORANGE[0]) < 14 and abs(g - ORANGE[1]) < 22 and b < 40: n += 1
    return n


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    def need(ok, msg):
        if not ok: bad.append(msg)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        NAMES = iter(['Mein Layout', 'Zweites', 'Umbenannt', 'Chart hell', 'Chart zwei'])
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
            # Namensfrage: der vorgemerkte Text; Rückfragen (Löschen) bestätigen
            if d.type == 'prompt': d.accept(answer['text'] if answer['text'] is not None else '')
            else: d.accept()
        def page(ctx, tag, url=URL):
            p = ctx.new_page(); p.on('console', log(tag)); p.on('pageerror', lambda e: errors.append(f'[pageerror {tag}] {e}')); p.on('dialog', dialog)
            p.goto(url)
            return p
        def chart(p, base=None, tpl=None, n=100):
            p.wait_for_function("window.tqi && tqi.bars.length > %d && tqi.drawings._key != null" % n + (f" && tqi.state.base === '{base}'" if base else '') + (f" && tqi.state.template === '{tpl}'" if tpl else ''), timeout=40000)
        def cells(h, base=None, tfa='30m'):
            """Die beiden Zellen der Ansicht, sobald sie stehen: (Delta-Kerzen, Heatmap)."""
            h.wait_for_function("document.querySelectorAll('.mh-cell iframe').length === 2", timeout=20000)
            h.wait_for_function("[...document.querySelectorAll('.mh-cell iframe')].every(f => f.contentWindow && f.contentWindow.tqi && f.contentWindow.tqi.bars.length > 50)", timeout=60000)
            A = [f for f in h.frames if 'slot=27' in f.url][0]; B = [f for f in h.frames if 'slot=28' in f.url][0]
            cond = " && tqi.bars.length > 50 && tqi.drawings._key != null" + (f" && tqi.state.base === '{base}'" if base else '')
            A.wait_for_function(f"window.tqi && tqi.state.template === 'ex' && tqi.state.tf === '{tfa}'" + cond, timeout=60000)
            B.wait_for_function("window.tqi && tqi.state.template === 'exheat'" + cond, timeout=60000)
            return A, B
        def menu(p, key=None):
            p.click('#tplBtn'); p.wait_for_timeout(350)
            if key: p.click(f'.pop .mi.tpl[data-tpl="{key}"]')
        def laymenu(h, sel=None):
            h.click('#mhLay'); h.wait_for_timeout(300)
            if sel: h.click('#mhLayMenu ' + sel); h.wait_for_timeout(700)
        def drag(h, sel, dx=0, dy=0):
            b = h.locator(sel).bounding_box()
            x, y = b['x'] + b['width'] / 2, b['y'] + b['height'] / 2
            h.mouse.move(x, y); h.mouse.down(); h.mouse.move(x + dx / 2, y + dy / 2, steps=4); h.mouse.move(x + dx, y + dy, steps=4); h.mouse.up(); h.wait_for_timeout(500)

        # =================================================================== A) Menü öffnet die Ansicht
        ctx = context({'tqi-charts:v1': {**MAIN_DARK, 'base': 'ETH'}})
        p = page(ctx, 'chart'); chart(p, 'ETH'); p.wait_for_timeout(800)
        ver = p.evaluate("import('./js/config.js').then(m => [m.APP.version, m.TPL_MAIN, m.EX_SLOTS, !!m.TEMPLATES.exheat.hidden, m.TEMPLATES.ex.name])")
        R['version'] = ver
        need(tuple(int(x) for x in ver[0].split('.')) >= (1, 9, 15) and ver[1:] == [['bild', 'mtf', 'mtf1', 'tpo', 'ex', 'lvl'], {'fp': 27, 'heat': 28}, True, NAME_EX], 'Version oder Einstellungen falsch: ' + str(ver))
        menu(p)
        R['menue'] = p.evaluate("[...document.querySelectorAll('.pop .mi.tpl')].map(x => x.dataset.tpl)")
        need(R['menue'] == ['bild', 'mtf', 'mtf1', 'tpo', 'ex', 'lvl'], 'Menü „Vorlagen“ zeigt nicht die vier Haupt-Vorlagen: ' + str(R['menue']))
        with p.expect_navigation(): p.click('.pop .mi.tpl[data-tpl="ex"]')
        A, B = cells(p, 'ETH'); p.wait_for_timeout(2500)
        a, b, hst = A.evaluate(CELL), B.evaluate(CELL), p.evaluate(HOST)
        R['zelle_delta'], R['zelle_heat'], R['seite'] = a, b, hst
        white = ['auto', 'auto', False, False, '#a3a6af', '#000000']
        need(a['tpl'] == 'ex' and a['tf'] == '30m' and a['base'] == 'ETH' and a['mk'] == 'binance-perp' and a['ct'] == 'candles' and a['inds'] == ['footprint'] and a['sp'] == 96 and a['right'][0] is False, 'Zelle Delta-Kerzen falsch eingestellt: ' + str(a))
        need(b['tpl'] == 'exheat' and b['tf'] == '1m' and b['base'] == 'ETH' and b['ct'] == 'line' and b['inds'] == ['liqheat', 'bigtrades', 'volume', 'cvd'] and b['sp'] == 8 and b['right'] == [True, 'tape'] and b['line'] == '#131722', 'Zelle Heatmap falsch eingestellt: ' + str(b))
        need(all(x['theme'] == 'light' and x['candles'] == 'sw' and x['col'] == white and x['look'] is None for x in (a, b)) and hst['theme'] == 'light', 'Ansicht ist nicht im weißen Layout (normaler Chart: dunkel, eigene Farben): ' + str([a['theme'], a['candles'], a['col'], b['col'], hst['theme']]))
        need(all(x['widgets'] == 'none' and 'ex-cell' in x['cls'] and x['key'] == 'tqi-charts:draw:ETH' for x in (a, b)) and 'ex-heat' in b['cls'] and 'ob-on' in b['cls'], 'Zellen: Symbol-Leiste, Klassen oder Speicher der Einzeichnungen falsch: ' + str([a['cls'], b['cls'], a['widgets'], a['key']]))
        need(p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:v1')).theme") == 'dark', 'Der normale Chart hat sein Design verloren')
        fp = A.evaluate("(() => { const s = tqi.state.indicators[0].s; return [s.mode, s.fill, s.statsPos, s.statsOrder, s.sBuy, s.sSell, s.sCum, s.strong, s.posCol, s.negCol]; })()")
        need(fp == ['bidask', 'deltaBar', 'bottom', 'atas', True, True, True, True, '#a3a6af', '#000000'], 'Footprint der Delta-Kerzen falsch eingestellt: ' + str(fp))
        hs = B.evaluate("(() => { const s = tqi.state.indicators[0].s; return [s.palette, s.dark, s.dom, s.col, s.bubbles]; })()")
        need(hs == ['weissgrau', False, False, True, False], 'Heatmap der Ansicht falsch eingestellt: ' + str(hs))
        need(hst['on'] == 'ex' and hst['title'] == 'TQI Charts · Ausführung' and hst['coin'] == 'Ausführung ETH ETHUSDT.P Binance Perp' and hst['chip'] == 'Kein Alarm für ETH' and 'none' in hst['chipCls'] and hst['url'] == '?multi=ex', 'Leiste der Ansicht falsch: ' + str(hst))
        # Titelzeile: „Orderbuch“ und „Tape“ stehen genau über ihrer Spalte in der Zelle
        A.wait_for_function("(tqi.overlay.scene.footprints[0]?.bars.length || 0) > 1", timeout=40000)
        B.wait_for_function("tqi.ui.bookCol.on && tqi.ui.bookCol.last && tqi.ui.bookCol.last.rows > 2", timeout=40000)
        B.wait_for_function("document.querySelectorAll('#tapeList .tp-row').length > 8", timeout=20000); p.wait_for_timeout(1500)
        geo = B.evaluate("(() => { const r = (id) => document.getElementById(id).getBoundingClientRect(); return { ob: [Math.round(r('obcol').left), Math.round(r('obcol').width)], right: [Math.round(r('right').left), Math.round(r('right').width)], chartTop: Math.round(r('chart').top), obTop: Math.round(r('obcol').top), w: innerWidth }; })()")
        hst = p.evaluate(HOST); R['titel'] = [hst['caps'], geo]
        caps = dict((c[0].split(' ')[0] + ' ' + c[0].split(' ')[1] if c[0][0].isdigit() else c[0].split(' ')[0], c[1]) for c in hst['caps'])
        need([c[0] for c in hst['caps']][0].startswith('1 · Delta-Kerzen 30 Min.') and caps.get('Orderbuch') == geo['ob'][1] == 140 and caps.get('3 ·') == geo['right'][1] == 300 and geo['chartTop'] == geo['obTop'], 'Titelzeile passt nicht zu den Spalten der Heatmap-Zelle: ' + str(R['titel']))
        # Tape im ATAS-Stil in den Farben des weißen Layouts
        tp = B.evaluate("(() => { const box = document.getElementById('tapeList'), up = box.querySelector('.tp-row.up'), dn = box.querySelector('.tp-row.dn'); return { atas: box.classList.contains('atas'), head: [...box.previousElementSibling.children].map(x => x.textContent), cols: up ? up.children.length : 0, vars: [getComputedStyle(document.documentElement).getPropertyValue('--tp-up').trim(), getComputedStyle(document.documentElement).getPropertyValue('--tp-dn').trim()], bg: [up && getComputedStyle(up).backgroundColor, dn && getComputedStyle(dn).backgroundColor] }; })()")
        R['tape'] = tp
        need(tp['atas'] and tp['head'] == ['Zeit', 'Preis', 'Menge', '$'] and tp['cols'] == 4 and tp['vars'] == ['#a3a6af', '#000000'] and tp['bg'][0] != tp['bg'][1], 'Tape nicht im ATAS-Stil in Grau / Schwarz: ' + str(tp))
        # Orderbuch-Spalte: Zeilen auf der Höhe der Preise – über dem Kurs schwarz (Ask), darunter grau (Bid)
        ob = B.evaluate("""(() => { const bc = tqi.ui.bookCol, cv = bc.cv, g = cv.getContext('2d'), dpr = cv.width / bc.el.clientWidth, st = bc.step, px = tqi.bars[tqi.bars.length - 1].c;
          const at = (p) => { const k = Math.floor(p / st), y = tqi.series.priceToCoordinate((k + 0.5) * st); const d = g.getImageData(Math.round(3 * dpr), Math.round(y * dpr), 1, 1).data; return [Math.round(y), d[0], d[1], d[2], d[3]]; };
          const book = tqi.coinHeat.book, sum = (arr, lo, hi) => arr.filter(x => x[0] >= lo && x[0] < hi).reduce((s, x) => s + x[1], 0), k2 = Math.floor(px / st) + 2;
          return { step: st, last: bc.last, ask: at(px + 2 * st), bid: at(px - 2 * st), ph: tqi.chart.panes()[0].getHeight(), h: bc.el.clientHeight, wantAsk: sum(book.asks, k2 * st, (k2 + 1) * st), tick: tqi.coinHeat.tick, title: bc.el.title }; })()""")
        R['orderbuch'] = ob
        need(ob['last']['rows'] >= 4 and ob['last']['sumA'] > 0 and ob['last']['sumB'] > 0 and ob['ask'][1:] == [0, 0, 0, 255] and ob['bid'][1:] == [163, 166, 175, 255] and ob['step'] >= ob['tick'] > 0 and 'ETH' in ob['title'], 'Orderbuch-Spalte: Zeilen, Farben oder Lage falsch: ' + str(ob))
        p.screenshot(path=os.path.join(OUT, 'v1915b_01_ausfuehrung.png'))

        # =================================================================== B) Alarme
        lastp = A.evaluate("tqi.bars[tqi.bars.length - 1].c")
        ida = A.evaluate("(p) => { const it = tqi.drawings.addAt('alert', p); tqi.drawings.sel = null; tqi.drawings._changed(); return it.id; }", round(lastp * 1.01))
        B.wait_for_function("(id) => tqi.drawings.items.some(x => x.id === id)", arg=ida, timeout=10000)
        p.wait_for_function("document.getElementById('exChip').classList.contains('on')", timeout=10000)
        hst = p.evaluate(HOST); R['alarm'] = [hst['chip'], hst['chipTitle']]
        need(re.match(r'^Alarm [\d.]+ · Kurs noch [\d.,]+ \$ \(\d+,\d+ %\) darunter$', hst['chip'] or '') is not None and 'Klicken: alle Alarme' in hst['chipTitle'], 'Alarm-Anzeige falsch: ' + str(R['alarm']))
        need(p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:draw:ETH')).length") == 1 and p.evaluate("Object.keys(localStorage).filter(k => /draw:s2[78]:/.test(k)).length") == 0, 'Alarm der Ansicht liegt nicht im Speicher des normalen Charts')
        # Alarm aus den „4 Charts“ (anderer Speicher), näher am Kurs: Linie in beiden Zellen, oben der nächste
        p.evaluate("(p) => localStorage.setItem('tqi-charts:draw:s25:ETH', JSON.stringify([{ id: 'vier1', type: 'alert', pts: [{ t: Date.now(), p }, { t: Date.now(), p }], color: '#131722', width: 1, cond: 'cross' }]))", round(lastp * 0.996))
        for f in (A, B):
            f.evaluate("window.dispatchEvent(new StorageEvent('storage', { key: 'tqi-charts:draw:s25:ETH' }))")
            f.wait_for_function("tqi.overlay.scene.levels.some(x => /^Alarm .* · 4 Charts$/.test(x.label || ''))", timeout=10000)
        p.wait_for_function("document.getElementById('exChip').innerText.includes('+1')", timeout=10000)
        hst = p.evaluate(HOST); R['alarm2'] = [hst['chip'], A.evaluate("tqi.overlay.scene.levels.filter(x => /^Alarm/.test(x.label || '')).map(x => x.label)"), B.evaluate("tqi.drawings.items.length")]
        need('darüber' in hst['chip'] and hst['chip'].endswith('· +1') and len(R['alarm2'][1]) == 1 and R['alarm2'][2] == 1, 'Alarm aus den „4 Charts“ fehlt oder der nächste steht nicht oben: ' + str(R['alarm2']))
        p.wait_for_timeout(600)
        p.screenshot(path=os.path.join(OUT, 'v1915b_02_alarme.png'))

        # =================================================================== C) Coin-Wechsel, zurück zum einzelnen Chart
        B.evaluate("tqi.setSymbol('BTC', 'binance-perp')")
        A, B = cells(p, 'BTC'); p.wait_for_timeout(1500)
        hst = p.evaluate(HOST); cfg = p.evaluate(MCFG)
        R['coin'] = [hst['coin'], hst['chip'], cfg.get('exCoin'), [c[0] for c in hst['caps'] if c[0].startswith('Orderbuch')]]
        need(hst['coin'] == 'Ausführung BTC BTCUSDT.P Binance Perp' and hst['chip'] == 'Kein Alarm für BTC' and cfg.get('exCoin') == {'base': 'BTC', 'market': 'binance-perp'} and R['coin'][3] == ['Orderbuch BTC'], 'Coin-Wechsel gilt nicht für beide Zellen und die Leiste: ' + str(R['coin']))
        need(A.evaluate("tqi.drawings._key") == 'tqi-charts:draw:BTC' and A.evaluate("tqi.state.template") == 'ex', 'Nach dem Coin-Wechsel: Speicher oder Vorlage der Zelle falsch')

        # =================================================================== D) Größen der Felder
        w0 = hst['cols']
        need(abs(w0[0] / sum(w0) - 0.42) < 0.01, 'Vorgabe der Spalten ist nicht 42 / 58: ' + str(w0))
        drag(p, '.mh-split.v', dx=180)
        hst = p.evaluate(HOST); cfg = p.evaluate(MCFG); R['ziehen'] = [w0, hst['cols'], cfg.get('sz')]
        need(abs(hst['cols'][0] - w0[0] - 180) <= 3 and abs(cfg['sz']['ex']['c'] - hst['cols'][0] / 1920) < 0.01, 'Trenner ziehen ändert die Größe nicht richtig: ' + str(R['ziehen']))
        iw = p.evaluate("[...document.querySelectorAll('.mh-cell iframe')].map(f => Math.round(f.getBoundingClientRect().width))")
        need(abs(iw[0] - hst['cols'][0]) <= 2 and abs(iw[1] - hst['cols'][1]) <= 2, 'Zellen füllen ihre Felder nach dem Ziehen nicht: ' + str([iw, hst['cols']]))
        p.screenshot(path=os.path.join(OUT, 'v1915b_03_groesse.png'))

        # =================================================================== E) Layout speichern wie bei TradingView
        need(hst['lay'] == 'Layouts', 'Knopf „Layouts“ zeigt schon einen Namen: ' + str(hst['lay']))
        laymenu(p)
        R['menue_leer'] = p.evaluate("[...document.querySelectorAll('#mhLayMenu .mi')].map(x => x.innerText.replace(/\\s+/g, ' ').trim().slice(0, 40))")
        need(R['menue_leer'][0] == 'Dieses Layout speichern …' and 'Automatisch speichern aus' in R['menue_leer'][1] and p.evaluate("!document.querySelector('#mhLayMenu [data-lcur]') && !document.querySelector('#mhLayMenu [data-lren]')"), 'Layout-Menü ohne offenes Layout falsch: ' + str(R['menue_leer']))
        answer['text'] = next(NAMES); p.click('#mhLayMenu [data-lsave]'); p.wait_for_timeout(700)
        L = p.evaluate(LAYS); hst = p.evaluate(HOST); cfg = p.evaluate(MCFG)
        R['gespeichert'] = [hst['lay'], [(x['name'], x['lay'], sorted(x['cells'])) for x in L], L[0]['multi'].get('sz'), {k: L[0]['cells']['27'].get(k) for k in ('base', 'tf', 'template', 'theme', 'candles', 'sp')}, L[0]['cells']['28'].get('sp'), 'rightOpen' in L[0]['cells']['28'], cfg.get('act')]
        need(hst['lay'] == 'Mein Layout' and R['gespeichert'][1] == [('Mein Layout', 'ex', ['27', '28'])] and abs(L[0]['multi']['sz']['c'] - cfg['sz']['ex']['c']) < 1e-9 and R['gespeichert'][3] == {'base': 'BTC', 'tf': '30m', 'template': 'ex', 'theme': 'light', 'candles': 'sw', 'sp': 96} and R['gespeichert'][4] == 8 and R['gespeichert'][5] is False and cfg['act'] == {'ex': L[0]['id']}, 'Gespeichertes Layout unvollständig: ' + str(R['gespeichert']))
        need(L[0]['cells']['27']['chartCol'].get('tapeDn') == '#000000', 'Design (Chart-Farben) fehlt im Layout')
        laymenu(p)
        info = p.evaluate("[...document.querySelectorAll('#mhLayMenu [data-lload]')].map(x => [x.innerText.replace(/\\s+/g, ' ').trim(), x.classList.contains('on')])")
        need(info == [['Mein Layout Ausführung · BTC', True]] and p.evaluate("!!document.querySelector('#mhLayMenu [data-lcur]') && !!document.querySelector('#mhLayMenu [data-lren]')"), 'Layout-Menü mit offenem Layout falsch: ' + str(info))
        p.mouse.click(600, 500); p.wait_for_timeout(200)
        # zweites Layout: anderer Coin, 15 Min., andere Größe, anderer Zoom, dunkle Delta-Kerzen
        A.evaluate("tqi.setSymbol('ETH', 'binance-perp')"); A, B = cells(p, 'ETH')
        A.evaluate("tqi.setTf('15m')"); A.wait_for_function("tqi.state.tf === '15m' && tqi.bars.length > 50", timeout=40000); p.wait_for_timeout(800)
        A.evaluate("tqi.chart.timeScale().applyOptions({ barSpacing: 70 })")
        A.evaluate("tqi.setTheme('dark')"); p.wait_for_timeout(700)
        p.locator('.mh-split.v').dblclick(); p.wait_for_timeout(500)
        hst = p.evaluate(HOST); R['zweites_vor'] = [hst['cols'], hst['theme'], hst['caps'][0][0][:26]]
        need(abs(hst['cols'][0] / 1920 - 0.42) < 0.01 and 'c' not in p.evaluate(MCFG)['sz']['ex'] and hst['theme'] == 'dark' and hst['caps'][0][0].startswith('1 · Delta-Kerzen 15 Min.'), 'Doppelklick auf den Trenner, Design der Leiste oder Titel folgen nicht: ' + str(R['zweites_vor']))
        answer['text'] = next(NAMES); laymenu(p, '[data-lsave]')
        need(p.evaluate(HOST)['lay'] == 'Zweites' and len(p.evaluate(LAYS)) == 2, '„Speichern unter“ legt kein zweites Layout an')
        p.screenshot(path=os.path.join(OUT, 'v1915b_04_zweites_layout.png'))
        # erstes laden: Coin, Zeiteinheit, Design, Zoom und Größe wie beim Speichern
        laymenu(p)
        with p.expect_navigation(): p.evaluate("[...document.querySelectorAll('#mhLayMenu [data-lload]')].find(x => x.innerText.includes('Mein Layout')).click()")
        A, B = cells(p, 'BTC'); p.wait_for_function("document.documentElement.dataset.theme === 'light'", timeout=15000); p.wait_for_timeout(2500)
        a = A.evaluate(CELL); hst = p.evaluate(HOST)
        R['geladen'] = [a['base'], a['tf'], a['theme'], a['sp'], hst['cols'], hst['lay'], hst['theme']]
        need(a['base'] == 'BTC' and a['tf'] == '30m' and a['theme'] == 'light' and a['sp'] == 96 and abs(hst['cols'][0] - R['ziehen'][1][0]) <= 2 and hst['lay'] == 'Mein Layout' and B.evaluate("tqi.state.base") == 'BTC', 'Laden stellt das Layout nicht wieder her: ' + str(R['geladen']))
        # die Kurs-Linie der Heatmap bleibt nach dem Neuladen dunkel (bis 1.9.14 ging die Linienfarbe einer Vorlage beim Neuladen verloren)
        R['linie'] = B.evaluate("[tqi.state.lineCol, tqi.series.options().color, tqi.state.chartType]")
        need(R['linie'] == ['#131722', '#131722', 'line'], 'Kurs-Linie der Heatmap ist nach dem Neuladen nicht mehr dunkel: ' + str(R['linie']))
        # … und das zweite: ETH, 15 Min., dunkel, Zoom 70, Vorgabe-Größe
        laymenu(p)
        with p.expect_navigation(): p.evaluate("[...document.querySelectorAll('#mhLayMenu [data-lload]')].find(x => x.innerText.includes('Zweites')).click()")
        A, B = cells(p, 'ETH', '15m'); p.wait_for_function("document.documentElement.dataset.theme === 'dark'", timeout=15000); p.wait_for_timeout(2500)
        a = A.evaluate(CELL); hst = p.evaluate(HOST)
        R['geladen2'] = [a['base'], a['tf'], a['theme'], a['sp'], hst['cols'], hst['lay'], B.evaluate("tqi.state.theme")]
        need(a['tf'] == '15m' and a['theme'] == 'dark' and a['sp'] == 70 and abs(hst['cols'][0] / 1920 - 0.42) < 0.01 and hst['lay'] == 'Zweites' and R['geladen2'][6] == 'light', 'Zweites Layout nicht wiederhergestellt: ' + str(R['geladen2']))
        # Speichern mit einem Klick und mit Strg + S (auch aus einer Zelle heraus): überschreibt das offene Layout
        A.evaluate("tqi.setTheme('light')"); p.wait_for_timeout(600)
        laymenu(p, '[data-lcur]')
        L = p.evaluate(LAYS); z = [x for x in L if x['name'] == 'Zweites'][0]
        need(len(L) == 2 and z['cells']['27']['theme'] == 'light' and 'gespeichert' in p.evaluate("document.getElementById('mhMsg').textContent"), '„Speichern“ überschreibt das offene Layout nicht: ' + str([len(L), z['cells']['27']['theme']]))
        A.evaluate("tqi.setTf('30m')"); A.wait_for_function("tqi.state.tf === '30m' && tqi.bars.length > 50", timeout=40000); p.wait_for_timeout(600)
        A.evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', ctrlKey: true, bubbles: true, cancelable: true }))"); p.wait_for_timeout(900)
        z = [x for x in p.evaluate(LAYS) if x['name'] == 'Zweites'][0]
        need(z['cells']['27']['tf'] == '30m', 'Strg + S in einer Zelle speichert das Layout nicht')
        # Umbenennen
        answer['text'] = next(NAMES); laymenu(p, '[data-lren]')
        need(p.evaluate(HOST)['lay'] == 'Umbenannt' and sorted(x['name'] for x in p.evaluate(LAYS)) == ['Mein Layout', 'Umbenannt'], 'Umbenennen falsch: ' + str([x['name'] for x in p.evaluate(LAYS)]))
        # Automatisch speichern: eine Änderung wandert von allein ins offene Layout
        laymenu(p, '[data-lauto]')
        need(p.evaluate(MCFG).get('autoSave') is True and p.evaluate("document.querySelector('#mhLayMenu [data-lauto] .sw-t').classList.contains('on')"), 'Schalter „Automatisch speichern“ geht nicht an')
        p.mouse.click(600, 500); p.wait_for_timeout(200)
        drag(p, '.mh-split.v', dx=-120)
        p.wait_for_function("(JSON.parse(localStorage.getItem('tqi-charts:layouts')).find(x => x.name === 'Umbenannt').multi.sz || {}).c > 0", timeout=10000)
        A.evaluate("tqi.setTf('1h')"); A.wait_for_function("tqi.state.tf === '1h' && tqi.bars.length > 50", timeout=40000)
        p.wait_for_function("JSON.parse(localStorage.getItem('tqi-charts:layouts')).find(x => x.name === 'Umbenannt').cells['27'].tf === '1h'", timeout=12000)
        z = [x for x in p.evaluate(LAYS) if x['name'] == 'Umbenannt'][0]; R['auto'] = [z['multi'].get('sz'), z['cells']['27']['tf']]
        need(abs(z['multi']['sz']['c'] - (0.42 - 120 / 1920)) < 0.012, 'Automatisch gespeicherte Größe falsch: ' + str(R['auto']))
        laymenu(p, '[data-lauto]'); p.mouse.click(600, 500)
        need(p.evaluate(MCFG).get('autoSave') is False, 'Schalter „Automatisch speichern“ geht nicht aus')
        # Löschen des offenen Layouts: der Knopf heißt wieder „Layouts“
        laymenu(p)
        p.evaluate("[...document.querySelectorAll('#mhLayMenu [data-lload]')].find(x => x.innerText.includes('Umbenannt')).querySelector('[data-ldel]').click()"); p.wait_for_timeout(500)
        need(p.evaluate(HOST)['lay'] == 'Layouts' and [x['name'] for x in p.evaluate(LAYS)] == ['Mein Layout'] and 'ex' not in (p.evaluate(MCFG).get('act') or {}), 'Löschen des offenen Layouts falsch')
        p.mouse.click(600, 500)
        # Layout im alten Format (vor 1.9.15: ohne Design, Zoom, Größen): lädt Coin und Zeiteinheit, lässt den Rest
        p.evaluate("""() => { const l = JSON.parse(localStorage.getItem('tqi-charts:layouts'));
          l.push({ id: 'alt1', name: 'Altes Format', t: Date.now(), lay: 'ex', cells: { 27: { base: 'BTC', market: 'binance-perp', tf: '30m', chartType: 'candles', template: 'ex' }, 28: { base: 'BTC', market: 'binance-perp', tf: '1m', chartType: 'line', template: 'exheat' } }, multi: { xhair: false, sym: false, draw: false, flip: false, cf3: 'fp' } });
          localStorage.setItem('tqi-charts:layouts', JSON.stringify(l)); }""")
        A.evaluate("tqi.setTheme('dark')"); p.wait_for_timeout(600)
        cols_before = p.evaluate(HOST)['cols']
        laymenu(p)
        with p.expect_navigation(): p.evaluate("[...document.querySelectorAll('#mhLayMenu [data-lload]')].find(x => x.innerText.includes('Altes Format')).click()")
        A, B = cells(p, 'BTC'); p.wait_for_timeout(2000)
        a = A.evaluate(CELL); hst = p.evaluate(HOST); R['alt'] = [a['base'], a['tf'], a['theme'], hst['cols'], cols_before, hst['lay']]
        need(a['base'] == 'BTC' and a['tf'] == '30m' and a['theme'] == 'dark' and hst['cols'] == cols_before and hst['lay'] == 'Altes Format', 'Layout im alten Format: ' + str(R['alt']))
        A.evaluate("tqi.setTheme('light')"); p.wait_for_timeout(600)

        # =================================================================== F) Starkes Delta
        p.locator('.mh-split.v').dblclick(); p.wait_for_timeout(600)
        A.wait_for_function("(tqi.overlay.scene.footprints[0]?.bars.length || 0) > 3 && !tqi.bt.loading", timeout=60000); p.wait_for_timeout(1200)
        shot = lambda: A.locator('#chart').screenshot()
        n_on = orange(shot())
        A.evaluate("(() => { tqi.state.indicators[0].s.strong = false; tqi.recompute(true); })()"); p.wait_for_timeout(700)
        n_off = orange(shot())
        A.evaluate("(() => { tqi.state.indicators[0].s.strong = true; tqi.recompute(true); })()"); p.wait_for_timeout(700)
        R['delta_zellen'] = [n_on, n_off]
        need(n_on > 150 and n_off == 0, 'Rahmen um starke Preisstufen fehlen oder gehen nicht aus: ' + str(R['delta_zellen']))
        # eine Kerze mit sehr großem Delta: ihr Delta in der Tabelle bekommt den Rahmen
        box = A.evaluate("""(() => { const b = tqi.bars, i = b.length - 3, t = b[i].t + 60000, d = tqi.bt.data, rb = d.rb;
          for (let k = 0; k < 6; k++) d.add(t + k * 1000, b[i].c + k * rb * 4, 4000, true);
          tqi.recompute(true);
          const x = tqi.chart.timeScale().logicalToCoordinate(i), el = document.getElementById('chart').getBoundingClientRect(), ph = tqi.chart.panes()[0].getHeight();
          return { x, ph, w: el.width, sp: tqi.chart.timeScale().options().barSpacing }; })()""")
        p.wait_for_timeout(800)
        png = shot()
        tbl = orange(png, (int(box['x'] - box['sp'] / 2), int(box['ph'] - 130), int(box['x'] + box['sp'] / 2), int(box['ph'])))
        st = A.evaluate("(() => { const fp = tqi.overlay.scene.footprints[0]; return fp.bars.length; })()")
        R['delta_kerze'] = [tbl, box, st]
        need(tbl > 60, 'Delta einer Kerze mit starkem Delta ist in der Tabelle nicht umrahmt: ' + str(R['delta_kerze']))
        p.screenshot(path=os.path.join(OUT, 'v1915b_05_starkes_delta.png'))

        # =================================================================== C2) andere Vorlage in einer Zelle → einzelner Chart; „Ein Chart“
        A.evaluate("tqi.ui.pickTemplate('ex')"); p.wait_for_timeout(400)
        need(p.url.endswith('?multi=ex') and A.evaluate("tqi.state.template") == 'ex', '„Ausführung“ in der eigenen Zelle gewählt: Seite hat gewechselt')
        B.evaluate("tqi.setSymbol('ETH', 'binance-perp')"); A, B = cells(p, 'ETH')
        with p.expect_navigation(): p.click('#mhOne')
        chart(p, 'ETH', 'bild'); R['ein_chart'] = [p.url, p.evaluate("tqi.state.base + ' ' + tqi.state.template + ' ' + tqi.state.theme")]
        need(p.evaluate("tqi.state.base") == 'ETH' and p.evaluate("tqi.state.theme") == 'dark' and 'multi' not in p.url, '„Ein Chart“ nimmt den Coin nicht mit oder ändert das Design: ' + str(R['ein_chart']))
        p.goto(ORIGIN + '/index.html?multi=ex'); A, B = cells(p, 'ETH')
        with p.expect_navigation(): B.evaluate("tqi.ui.pickTemplate('tpo')")
        chart(p, 'ETH', 'tpo'); p.wait_for_timeout(500)
        need(p.evaluate("tqi.state.chartType") == 'tpo' and 'multi' not in p.url, 'Andere Vorlage in einer Zelle führt nicht zum einzelnen Chart')
        p.evaluate("tqi.ui.pickTemplate('bild')"); chart(p, 'ETH', 'bild'); p.wait_for_timeout(600)
        ctx.close()

        # =================================================================== E2) Einzelner Chart: Design, Zoom und Seitenleiste im Layout
        ctx = context({'tqi-charts:v1': MAIN}, 1500, 850)
        p = page(ctx, 'einzeln'); chart(p, 'BTC'); p.wait_for_timeout(800)
        p.evaluate("(() => { tqi.setState({ rightOpen: true, rightPanel: 'tape' }); tqi.chart.timeScale().applyOptions({ barSpacing: 21 }); })()"); p.wait_for_timeout(400)
        answer['text'] = next(NAMES)
        p.click('#layoutBtn'); p.wait_for_timeout(300); p.click('.pop [data-lsave]'); p.wait_for_timeout(600)
        L = p.evaluate(LAYS); c1 = L[0]['cells']['1']
        R['chart_layout'] = [L[0]['name'], L[0]['lay'], {k: c1.get(k) for k in ('theme', 'rightOpen', 'rightPanel', 'sp', 'tf')}]
        need(R['chart_layout'] == ['Chart hell', '', {'theme': 'light', 'rightOpen': True, 'rightPanel': 'tape', 'sp': 21, 'tf': '15m'}], 'Layout des einzelnen Charts unvollständig: ' + str(R['chart_layout']))
        p.evaluate("(() => { tqi.setTheme('dark'); tqi.setState({ rightOpen: false }); tqi.chart.timeScale().applyOptions({ barSpacing: 5 }); tqi.setTf('1h'); })()")
        p.wait_for_function("tqi.state.tf === '1h' && tqi.bars.length > 100", timeout=40000); p.wait_for_timeout(800)
        # Strg + S überschreibt nicht ungefragt ein anderes: es speichert das offene („Chart hell“) – hier erst „Speichern unter“
        answer['text'] = next(NAMES)
        p.click('#layoutBtn'); p.wait_for_timeout(300)
        need(p.evaluate("!!document.querySelector('.pop [data-lcur]') && document.querySelector('.pop [data-lload].on b').textContent") == 'Chart hell', 'Layout-Menü des Charts zeigt das offene Layout nicht')
        p.click('.pop [data-lsave]'); p.wait_for_timeout(600)
        need([x['name'] for x in p.evaluate(LAYS)] == ['Chart hell', 'Chart zwei'], '„Speichern unter“ im einzelnen Chart falsch')
        p.click('#layoutBtn'); p.wait_for_timeout(300)
        p.evaluate("[...document.querySelectorAll('.pop [data-lload]')].find(x => x.innerText.includes('Chart hell')).click()")
        p.wait_for_function("tqi.state.tf === '15m' && tqi.state.theme === 'light' && tqi.bars.length > 100", timeout=40000); p.wait_for_timeout(1500)
        st = p.evaluate("[tqi.state.theme, tqi.state.rightOpen, tqi.state.rightPanel, tqi.chart.timeScale().options().barSpacing, document.documentElement.dataset.theme, document.body.classList.contains('right-closed')]")
        R['chart_geladen'] = st
        need(st == ['light', True, 'tape', 21, 'light', False], 'Layout des einzelnen Charts stellt Design, Seitenleiste oder Zoom nicht wieder her: ' + str(st))
        # (der Chart übernimmt einen per Programm gesetzten Zoom erst mit dem nächsten Bild – darauf warten, sonst
        # speichert Strg + S je nach Zufall noch den alten Zoom; mit der Maus gezoomt ist er sofort da)
        p.evaluate("tqi.chart.timeScale().applyOptions({ barSpacing: 33 })")
        p.wait_for_function("tqi.chart.timeScale().options().barSpacing === 33", timeout=10000)
        p.keyboard.press('Control+s'); p.wait_for_timeout(700)
        R['chart_strg_s'] = [[x['name'], x['cells']['1'].get('sp')] for x in p.evaluate(LAYS)] + [p.evaluate("[tqi.chart.timeScale().options().barSpacing, document.activeElement && document.activeElement.tagName, JSON.parse(localStorage.getItem('tqi-charts:multi') || '{}').act || null, tqi.bars.length, tqi.state.tf]")]
        need([x for x in p.evaluate(LAYS) if x['name'] == 'Chart hell'][0]['cells']['1']['sp'] == 33 and len(p.evaluate(LAYS)) == 2, 'Strg + S im einzelnen Chart speichert das offene Layout nicht: ' + str(R['chart_strg_s']))
        p.screenshot(path=os.path.join(OUT, 'v1915b_06_chart_layout.png'))

        # =================================================================== G) Wecker: „Ausführung … öffnen“
        p.evaluate("import('./js/alarmbell.js').then(m => { m.setBellCfg({ vol: 0 }); m.ringBell('Test ohne Coin'); })"); p.wait_for_timeout(300)
        need(p.evaluate("document.querySelector('.tqi-bell-go').hidden") is True, 'Wecker ohne Coin zeigt den Knopf zur Ausführung')
        p.click('.tqi-bell-stop'); p.wait_for_timeout(200)
        p.evaluate("tqi.alerts.ring('ETHUSDT.P ↑ 4.000 (Kurs 4.001)', { id: 'x1', base: 'ETH', level: 4000 })"); p.wait_for_timeout(300)
        R['wecker'] = p.evaluate("[document.querySelector('.tqi-bell-go').hidden, document.querySelector('.tqi-bell-go').textContent]")
        need(R['wecker'] == [False, 'Ausführung ETH öffnen'], 'Wecker: Knopf zur Ausführung fehlt: ' + str(R['wecker']))
        p.screenshot(path=os.path.join(OUT, 'v1915b_07_wecker.png'))
        with p.expect_navigation(): p.click('.tqi-bell-go')
        A, B = cells(p, 'ETH'); p.wait_for_timeout(800)
        need(p.url.endswith('?multi=ex') and p.evaluate("!document.querySelector('.tqi-bell')") and p.evaluate(HOST)['coin'] == 'Ausführung ETH ETHUSDT.P Binance Perp', 'Knopf im Wecker öffnet die Ausführung des Coins nicht: ' + p.url)
        # Alarm aus einer Zelle: klingelt im Hauptfenster, mit dem Knopf
        A.evaluate("tqi.alerts.ring('ETHUSDT.P ↓ 3.000', { id: 'x2', base: 'ETH', level: 3000 })"); p.wait_for_timeout(400)
        need(p.evaluate("document.querySelector('.tqi-bell-go') && !document.querySelector('.tqi-bell-go').hidden && document.querySelector('.tqi-bell-go').textContent") == 'Ausführung ETH öffnen', 'Alarm aus einer Zelle klingelt nicht mit dem Knopf im Hauptfenster')
        p.click('.tqi-bell-stop')

        # =================================================================== D2) Trenner in anderen Layouts
        p.goto(ORIGIN + '/index.html?multi=4')
        p.wait_for_function("document.querySelectorAll('.mh-cell iframe').length === 4 && document.querySelectorAll('.mh-split').length === 2", timeout=20000); p.wait_for_timeout(1500)
        g0 = p.evaluate(HOST)
        drag(p, '.mh-split.h', dy=-150); drag(p, '.mh-split.v', dx=200)
        g1 = p.evaluate(HOST); R['vier'] = [g0['cols'], g0['rows'], g1['cols'], g1['rows'], p.evaluate(MCFG)['sz'].get('4')]
        need(abs(g1['rows'][0] - g0['rows'][0] + 150) <= 3 and abs(g1['cols'][0] - g0['cols'][0] - 200) <= 3, '2 × 2: Trenner ziehen falsch: ' + str(R['vier']))
        # (nicht an der Kreuzung der beiden Trenner klicken: dort liegt der waagerechte oben)
        p.locator('.mh-split.h').dblclick(position={'x': 60, 'y': 5}); p.locator('.mh-split.v').dblclick(position={'x': 5, 'y': 60}); p.wait_for_timeout(400)
        need(p.evaluate(HOST)['cols'] == g0['cols'] and p.evaluate(HOST)['rows'] == g0['rows'], '2 × 2: Doppelklick stellt die Vorgabe nicht wieder her')
        # „1 groß + 2“ getauscht: der große Chart liegt rechts, gemerkt wird sein Anteil
        p.goto(ORIGIN + '/index.html?multi=3')
        p.wait_for_function("document.querySelectorAll('.mh-cell iframe').length === 3 && document.querySelectorAll('.mh-split').length === 2", timeout=20000); p.wait_for_timeout(1200)
        p.click('#mhFlip'); p.wait_for_timeout(500)
        g0 = p.evaluate(HOST)
        drag(p, '.mh-split.v', dx=-150)
        g1 = p.evaluate(HOST); sz = p.evaluate(MCFG)['sz']['3']
        hs = p.evaluate("(() => { const r = document.querySelector('.mh-split.h').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width)]; })()")
        R['drei'] = [g0['cols'], g1['cols'], sz, hs]
        need(g0['cols'][0] < g0['cols'][1] and abs(g1['cols'][0] - g0['cols'][0] + 150) <= 3 and abs(sz['c'] - g1['cols'][1] / 1500) < 0.01 and hs[0] == 0 and abs(hs[1] - g1['cols'][0]) <= 2, '„1 groß + 2“ getauscht: Trenner falsch: ' + str(R['drei']))
        p.screenshot(path=os.path.join(OUT, 'v1915b_08_drei_getauscht.png'))
        p.click('#mhFlip'); p.wait_for_timeout(300)
        ctx.close()

        # =================================================================== H) Handy
        mc = context({'tqi-charts:v1': MAIN, 'tqi-charts:draw:BTC': [{'id': 'h1', 'type': 'alert', 'pts': [{'t': int(e2e.NOW) - 3600_000, 'p': round(LAST * 1.004)}, {'t': int(e2e.NOW) - 3600_000, 'p': round(LAST * 1.004)}], 'color': '#131722', 'width': 1, 'cond': 'cross'}]}, 390, 844, mobile=True)
        m = page(mc, 'handy'); chart(m, 'BTC'); m.wait_for_timeout(600)
        m.evaluate("tqi.ui.openMoreSheet()"); m.wait_for_timeout(400)
        need(m.evaluate("!!document.querySelector('#modal .row-btn[data-k=\"ex\"]')"), 'Handy: Eintrag „Ausführung“ fehlt unter „Mehr“')
        with m.expect_navigation(): m.tap('#modal .row-btn[data-k="ex"]')
        A, B = cells(m, 'BTC'); m.wait_for_timeout(2500)
        hm = m.evaluate("""({ tabs: [...document.querySelectorAll('.mh-tab')].map(x => x.textContent + (x.classList.contains('on') ? '*' : '')), frames: document.querySelectorAll('.mh-cell iframe').length,
          vis: [...document.querySelectorAll('.mh-cell')].map(c => getComputedStyle(c).visibility), size: [...document.querySelectorAll('.mh-cell iframe')].map(f => [Math.round(f.getBoundingClientRect().width), Math.round(f.getBoundingClientRect().height) > 500]),
          chip: document.getElementById('exChip').innerText.trim(), chipHidden: document.getElementById('exChip').hidden, split: document.querySelectorAll('.mh-split').length, url: location.search })""")
        R['handy'] = hm
        need(hm['tabs'] == ['Delta*', 'Heatmap', 'Tape'] and hm['frames'] == 2 and hm['vis'] == ['visible', 'hidden'] and hm['size'] == [[390, True], [390, True]] and hm['split'] == 0 and hm['url'] == '?multi=ex', 'Handy-Ansicht falsch aufgebaut: ' + str(hm))
        need(re.match(r'^Alarm [\d.]+ · Kurs noch .* darunter$', hm['chip']) is not None and hm['chipHidden'] is False, 'Handy: Zeile mit dem nächsten Alarm fehlt: ' + str(hm['chip']))
        need(A.evaluate("tqi.ui.mobile && tqi.chart.timeScale().options().barSpacing") == 62 and B.evaluate("tqi.coinHeat.active"), 'Handy: Delta-Kerzen nicht hineingezoomt oder die Heatmap schreibt im Hintergrund nicht mit')
        A.wait_for_function("(tqi.overlay.scene.footprints[0]?.bars.length || 0) > 1", timeout=40000); m.wait_for_timeout(600)
        m.screenshot(path=os.path.join(OUT, 'v1915b_09_handy_delta.png'))
        m.tap('.mh-tab[data-tab="1"]'); m.wait_for_timeout(1200)
        B.wait_for_function("tqi.ui.bookCol.on && tqi.ui.bookCol.last && tqi.ui.bookCol.last.rows > 2", timeout=30000)
        hb = [m.evaluate("[...document.querySelectorAll('.mh-cell')].map(c => getComputedStyle(c).visibility)"), B.evaluate("[document.body.classList.contains('ex-tape'), Math.round(document.getElementById('obcol').getBoundingClientRect().width), getComputedStyle(document.getElementById('right')).display]")]
        R['handy_heat'] = hb
        need(hb == [['hidden', 'visible'], [False, 84, 'none']], 'Handy, Knopf „Heatmap“: ' + str(hb))
        m.screenshot(path=os.path.join(OUT, 'v1915b_10_handy_heatmap.png'))
        m.tap('.mh-tab[data-tab="2"]'); m.wait_for_timeout(1200)
        B.wait_for_function("document.querySelectorAll('#tapeList .tp-row').length > 8", timeout=20000)
        ht = B.evaluate("(() => { const r = document.getElementById('right').getBoundingClientRect(); return [document.body.classList.contains('ex-tape'), Math.round(r.width), Math.round(r.height) > 500, document.getElementById('tapeList').classList.contains('atas')]; })()")
        R['handy_tape'] = ht
        need(ht == [True, 390, True, True] and m.evaluate(MCFG).get('exTab') == 2, 'Handy, Knopf „Tape“: ' + str(ht))
        m.screenshot(path=os.path.join(OUT, 'v1915b_11_handy_tape.png'))
        # neu laden: der zuletzt gewählte Knopf gilt wieder
        m.reload(); A, B = cells(m, 'BTC'); m.wait_for_timeout(1500)
        need(m.evaluate("[...document.querySelectorAll('.mh-tab')].findIndex(x => x.classList.contains('on'))") == 2 and B.evaluate("document.body.classList.contains('ex-tape')"), 'Handy: nach dem Neuladen steht nicht wieder das Tape da')
        with m.expect_navigation(): m.tap('.mh-bar.one a.tb')
        chart(m, 'BTC'); need('multi' not in m.url, 'Handy: „×“ führt nicht zurück zum Chart')
        mc.close()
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
