# Tests für Version 1.9.11
#  A) Indikatoren mehrfach (z. B. fünfmal „VWAP mit VAH / VAL“) und Composite-VWAP über mehrere Tage: Indikator-Fenster,
#     Einstellungen (Feld „Anzahl Tage“ nur bei Periode Composite), Werte gegen eine eigene Nachrechnung, Namen der Linien
#     je Periode, Kasten der Vorperiode, Neuladen.
#  B) MSB-Indikator: Liste gegen eine eigene Nachrechnung in Python, Zeichnung (Linie + „MSB“), Fortsetzungen (BOS), Docht.
#  C) Alarme auf Linien: Auswahl, Alarm an einer Indikator-Linie (wandert mit, kreuzt → Alarm, Sprung → kein Alarm),
#     Alarm an einer Trendlinie (Glocke in der Leiste, läuft nach rechts weiter, Wächter und Abgleich rechnen sie nach),
#     Rechtsklick-Menü, Löschen, Handy.
# Aufruf: python3 test/v1911.py  → Screenshots in test/out/v1911_*.png
import json, math, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, route_handler
from v16 import FAKE_WS, LAST
import v193b
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1}
DAY = 86400000
isnan = lambda v: v is None or (isinstance(v, float) and math.isnan(v))


def preset(main):
    return "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); localStorage.setItem('tqi-charts:v1', %s); }" % json.dumps(json.dumps(main))


def msb_py(bars, strength=5, wick=False):
    """Eigene Nachrechnung des MSB (ohne die laufende letzte Kerze)."""
    out, hi, lo, d = [], None, None, 0
    n = len(bars)
    for i in range(n - 1):
        k = i - strength
        if k >= strength:
            w = range(k - strength, k + strength + 1)
            if all(bars[j]['h'] < bars[k]['h'] for j in w if j != k): hi = k
            if all(bars[j]['l'] > bars[k]['l'] for j in w if j != k): lo = k
        b = bars[i]
        if hi is not None and (b['h'] if wick else b['c']) > bars[hi]['h']:
            out.append([i, 'bull', 'bos' if d == 1 else 'msb', bars[hi]['h'], hi]); d = 1; hi = None
        elif lo is not None and (b['l'] if wick else b['c']) < bars[lo]['l']:
            out.append([i, 'bear', 'bos' if d == -1 else 'msb', bars[lo]['l'], lo]); d = -1; lo = None
    return out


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
        def page_of(c, tag, url=URL):
            p = c.new_page()
            p.on('console', lambda m: errors.append(f'[{tag}] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
            p.on('pageerror', lambda e: errors.append(f'[pageerror {tag}] {e}'))
            p.on('dialog', lambda d: d.accept())
            p.goto(url)
            return p
        ready = lambda p: (p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=30000), p.wait_for_timeout(1500))
        plain = {**V, 'template': 'leer', 'theme': 'light', 'tf': '15m', 'rightOpen': False, 'market': 'binance-perp', 'base': 'BTC', 'symMem': False, 'watchlist': ['BTC', 'ETH'], 'tabsOn': False, 'indicators': [], 'fpAuto': False}
        unbell = lambda p: p.evaluate("(() => { const b = document.querySelector('.tqi-bell'); if (!b) return false; b.querySelector('button')?.click(); b.remove(); return true; })()")

        # =================================================================== A) mehrfach + Composite
        c = context(plain)
        p = page_of(c, 'pc'); ready(p)
        R['version'] = p.evaluate("import('./js/config.js').then(m => m.APP.version)")
        need(tuple(int(x) for x in R['version'].split('.')) >= (1, 9, 11), 'Version: ' + str(R['version']))   # ab 1.9.11 (spätere Versionen laufen denselben Test)
        # Indikator-Fenster: „VWAP mit VAH / VAL“ fünfmal hinzufügen – der Knopf bleibt „+ Hinzufügen“
        p.evaluate("tqi.ui.openIndicatorDialog()"); p.wait_for_timeout(300)
        BTN = "document.querySelector('#indList .ind-row[data-type=\"vwap\"] [data-add]')"
        R['knopf_vorher'] = p.evaluate(BTN + ".textContent.trim()")
        for _ in range(5):
            p.evaluate(BTN + ".click()"); p.wait_for_timeout(150)
        R['knopf_nachher'] = p.evaluate(BTN + ".textContent.trim()")
        R['anzahl'] = p.evaluate("tqi.state.indicators.filter(x => x.type === 'vwap').length")
        R['aktiv_reiter'] = p.evaluate("document.querySelector('#indCats [data-cat=\"active\"]').textContent")
        need(R['knopf_vorher'] == '+ Hinzufügen' and R['knopf_nachher'] == '+ Hinzufügen' and R['anzahl'] == 5, f"VWAP lässt sich nicht fünfmal hinzufügen: {R['knopf_vorher']} / {R['knopf_nachher']} / {R['anzahl']}")
        need('5' in R['aktiv_reiter'], 'Reiter „Aktiv“ zählt nicht 5: ' + R['aktiv_reiter'])
        # ein Indikator, der nur einmal geht (Footprint), öffnet beim zweiten Mal weiter die Einstellungen
        R['einmal'] = p.evaluate("(() => { const T = tqi.ui; const n0 = tqi.state.indicators.length; tqi.addIndicator('footprint'); tqi.addIndicator('footprint'); const n = tqi.state.indicators.filter(x => x.type === 'footprint').length; tqi.removeIndicator(tqi.state.indicators.find(x => x.type === 'footprint').uid); return n; })()")
        need(R['einmal'] == 1, 'Footprint sollte nur einmal gehen: ' + str(R['einmal']))
        p.keyboard.press('Escape'); p.wait_for_timeout(200)
        p.evaluate("document.querySelector('.modal .x, .modal [data-close], .modal-close')?.click()"); p.wait_for_timeout(200)
        uids = p.evaluate("tqi.state.indicators.filter(x => x.type === 'vwap').map(x => x.uid)")
        # Einstellungen des zweiten: Feld „Anzahl Tage“ ist nur bei Periode „Composite“ an
        p.evaluate("(u) => tqi.ui.openIndicatorSettings(u)", uids[1]); p.wait_for_timeout(300)
        R['feld_aus'] = p.evaluate("[document.querySelector('#f_compDays').disabled, [...document.querySelector('#f_period').options].map(o => o.value)]")
        p.select_option('#f_period', 'comp'); p.wait_for_timeout(250)
        R['feld_an'] = p.evaluate("document.querySelector('#f_compDays').disabled")
        need(R['feld_aus'][0] is True and R['feld_an'] is False and R['feld_aus'][1] == ['day', 'week', 'month', 'quarter', 'year', 'comp'], f"Feld „Anzahl Tage“: {R['feld_aus']} → {R['feld_an']}")
        p.fill('#f_compDays', '3'); p.dispatch_event('#f_compDays', 'change'); p.wait_for_timeout(200)
        p.click('#fOk'); p.wait_for_timeout(300)
        # die anderen über die Einstellungen im Speicher: Woche, Monat, 5-Tage-Composite; der erste bleibt Tag
        p.evaluate("""(u) => { const a = tqi; const set = (k, s) => a.updateIndicator(u[k], { ...a.state.indicators.find(x => x.uid === u[k]).s, ...s });
          set(2, { period: 'week' }); set(3, { period: 'month' }); set(4, { period: 'comp', compDays: 5, source: 'hlc3', pbox: false }); }""", uids)
        p.wait_for_timeout(2500)
        R['titel'] = p.evaluate("(u) => u.map(x => { const i = tqi.state.indicators.find(y => y.uid === x); return [i.s.period, i.s.compDays, document.querySelector('#legend')?.textContent.includes('3D Composite')]; })", uids)
        need([x[0] for x in R['titel']] == ['day', 'comp', 'week', 'month', 'comp'] and R['titel'][1][1] == 3 and R['titel'][1][2], 'Perioden der fünf VWAPs: ' + str(R['titel']))
        # Werte gegen eine eigene Nachrechnung (an der letzten fertigen Kerze und an Tagesgrenzen davor)
        snap = p.evaluate("""(u) => { const a = tqi; const d3 = a.data.get(u[1]), d5 = a.data.get(u[4]), dw = a.data.get(u[2]); const N = d3.vwap.length;
          return { N, bars: a.bars.slice(0, N).map(b => [b.t, b.o, b.h, b.l, b.c, b.v]), v3: [...d3.vwap], s3: [...d3.sd], new3: [...d3.isNew], prev3: d3.prev, v5: [...d5.vwap], vw: [...dw.vwap] }; }""", uids)
        B, N = snap['bars'], snap['N']
        def comp(i, days, src):
            ds = B[i][0] // DAY * DAY; win = ds - (days - 1) * DAY
            if B[0][0] > win: return None
            pv = v = pv2 = 0.0
            for k in range(i + 1):
                if B[k][0] >= win:
                    t, o, h, l, cl, vol = B[k]
                    px = (o + h + l + cl) / 4 if src == 'ohlc4' else (h + l + cl) / 3
                    pv += px * vol; v += vol; pv2 += px * px * vol
            m = pv / v
            return m, max(0.0, pv2 / v - m * m) ** 0.5
        days = sorted({b[0] // DAY * DAY for b in B})
        idx_new = [i for i in range(1, N) if B[i][0] // DAY != B[i - 1][0] // DAY]
        probe = sorted({N - 2, N - 50, idx_new[-1], idx_new[-1] - 1, idx_new[-2], idx_new[3] + 7})
        R['comp3'] = []
        for i in probe:
            e = comp(i, 3, 'ohlc4'); g = snap['v3'][i]
            R['comp3'].append([i, g, e and e[0]])
            need(e is not None and g is not None and abs(g - e[0]) <= 1e-6 * e[0] and abs(snap['s3'][i] - e[1]) <= 1e-5 * max(1.0, e[1]), f'3-Tage-Composite an Kerze {i}: Seite {g} / {snap["s3"][i]}, erwartet {e}')
        e5 = comp(N - 2, 5, 'hlc3')
        need(abs(snap['v5'][N - 2] - e5[0]) <= 1e-6 * e5[0], f'5-Tage-Composite (HLC3): Seite {snap["v5"][N - 2]}, erwartet {e5[0]}')
        # vor drei ganzen Tagen Daten: nichts; an jedem Tagesbeginn ein neuer Ansatz
        first3 = next(i for i in range(N) if not isnan(snap['v3'][i]))
        need(B[first3][0] == days[1] + 2 * DAY if B[0][0] > days[0] else B[first3][0] == days[0] + 2 * DAY, f'Erster Wert des 3-Tage-Composite an der falschen Stelle: {first3}')
        need(all(snap['new3'][i] == 1 for i in idx_new) and sum(snap['new3']) == len(idx_new) + 1, 'Neuansatz nicht an jedem Tagesbeginn')
        need(len(snap['prev3']) >= 8 and abs(snap['prev3'][-1]['vwap'] - snap['v3'][idx_new[-1] - 1]) < 1e-6, 'Endwert des Vortags (für den Kasten) stimmt nicht')
        # Mittwoch: 3 Tage zurück = seit Montag = Wochen-VWAP (nur wenn die letzte fertige Kerze an einem Mittwoch liegt)
        import datetime
        if datetime.datetime.fromtimestamp(B[N - 2][0] / 1000, datetime.timezone.utc).weekday() == 2:
            need(abs(snap['v3'][N - 2] - snap['vw'][N - 2]) <= 1e-6 * snap['vw'][N - 2], 'Mittwoch: 3-Tage-Composite sollte dem Wochen-VWAP gleichen')
            R['mittwoch'] = True
        # Namen der Linien: Tag ohne Kürzel, sonst W / M / 3D / 5D – und jede Linie gehört zu ihrem Indikator
        R['namen'] = p.evaluate("(u) => u.map(x => [...new Set(tqi.overlay.scene.lines.filter(l => l.uid === x).map(l => l.label))].filter(l => /VWAP|VAH|VAL/.test(l)).sort())", uids)
        need(R['namen'] == [['VAH', 'VAL', 'VWAP'], ['3D VAH', '3D VAL', '3D VWAP'], ['W VAH', 'W VAL', 'W VWAP'], ['M VAH', 'M VAL', 'M VWAP'], ['5D VAH', '5D VAL', '5D VWAP']], 'Namen der VWAP-Linien: ' + str(R['namen']))
        # Kasten der Vorperiode beim Composite: über dem heutigen Tag der Composite bis gestern
        R['kasten'] = p.evaluate("""(u) => { const a = tqi, d = a.data.get(u[1]), n = d.prev.length, p = d.prev[n - 1]; const today = Math.floor(a.bars.at(-1).t / 864e5) * 864e5;
          const bx = a.overlay.scene.boxes.filter(b => b.from === today && Math.abs(b.top - (p.vwap + p.sd)) < 1e-6 && Math.abs(b.bottom - (p.vwap - p.sd)) < 1e-6); return [bx.length, p.start === today - 864e5]; }""", uids)
        need(R['kasten'] == [1, True], 'Kasten „Composite bis gestern“ über dem heutigen Tag fehlt: ' + str(R['kasten']))
        p.screenshot(path=os.path.join(OUT, 'v1911_01_fuenf_vwaps.png'))
        # einen entfernen, neu laden: vier bleiben mit ihren Einstellungen
        p.evaluate("(u) => tqi.removeIndicator(u[3])", uids); p.wait_for_timeout(600)
        p.reload(); ready(p); p.wait_for_timeout(1200)
        R['nach_neuladen'] = p.evaluate("tqi.state.indicators.filter(x => x.type === 'vwap').map(x => [x.s.period, x.s.compDays])")
        need(R['nach_neuladen'] == [['day', 3], ['comp', 3], ['week', 3], ['comp', 5]], 'Nach dem Neuladen: ' + str(R['nach_neuladen']))
        need(p.evaluate("tqi.overlay.scene.lines.some(l => l.label === '3D VWAP') && tqi.overlay.scene.lines.some(l => l.label === '5D VAH')"), 'Composite-Linien fehlen nach dem Neuladen')

        # =================================================================== B) MSB
        p.evaluate("tqi.state.indicators.slice().forEach(x => tqi.removeIndicator(x.uid))"); p.wait_for_timeout(400)
        # ab 1.9.19 ist die Vorgabe der Einstieg „SFP + MSB“; die Regel von hier (Swing-Hoch / -Tief auf den Chart-Kerzen) ist eine Einstellung
        mu = p.evaluate("tqi.addIndicator('msb', { mode: 'swing', tf: 'chart' }).uid"); p.wait_for_timeout(1200)
        ms = p.evaluate("""(u) => { const a = tqi, d = a.data.get(u); const sc = a.overlay.scene; const n = a.bars.length;
          return { list: d.list.map(x => [x.i, x.type, x.kind, x.price, x.swingI]), bars: a.bars.map(b => ({ h: b.h, l: b.l, c: b.c })), n,
                   lines: sc.levels.filter(l => l.uid === u).length, marks: sc.marks.filter(m => m.text === 'MSB').length, bos: sc.marks.filter(m => m.text === 'BOS').length, title: document.querySelector('#legend').textContent.includes('MSB 5'),
                   one: d.list.filter(x => x.kind === 'msb').slice(-1).map(x => ({ ...x, mark: sc.marks.find(m => m.text === 'MSB' && m.p === x.price && m.i === Math.round((x.swingI + x.i) / 2)), level: sc.levels.find(l => l.uid === u && l.p === x.price && l.from === x.swingT && l.to === x.t) }))[0] }; }""", mu)
        exp = msb_py(ms['bars'][:ms['n']])
        # die Seite hat vielleicht schon eine Kerze mehr gerechnet als die mitgelesene Liste: bis zur vorletzten vergleichen
        cut = lambda l: [x for x in l if x[0] < ms['n'] - 2]
        R['msb'] = {'anzahl': len(ms['list']), 'msb': sum(1 for x in ms['list'] if x[2] == 'msb'), 'bos': sum(1 for x in ms['list'] if x[2] == 'bos'), 'linien': ms['lines'], 'marken': ms['marks']}
        need(cut(ms['list']) == cut(exp) and len(exp) > 30, f"MSB-Liste weicht von der Nachrechnung ab: {len(ms['list'])} / {len(exp)}")
        need(ms['marks'] == R['msb']['msb'] and ms['lines'] == R['msb']['msb'] and ms['bos'] == 0 and ms['title'], f"MSB-Zeichnung: {ms['marks']} Marken, {ms['lines']} Linien, {ms['bos']} BOS, erwartet {R['msb']['msb']}")
        one = ms['one']
        need(one and one['mark'] and one['level'] and one['mark']['below'] == (one['type'] == 'bear'), 'Letzter MSB: Linie vom Swing zur Bruch-Kerze oder Beschriftung fehlt: ' + str(one))
        # Fortsetzungen dazu, Docht statt Schluss
        p.evaluate("(u) => tqi.updateIndicator(u, { ...tqi.state.indicators.find(x => x.uid === u).s, bos: true })", mu); p.wait_for_timeout(700)
        R['msb_bos'] = p.evaluate("(u) => [tqi.overlay.scene.marks.filter(m => m.text === 'BOS').length, tqi.data.get(u).list.filter(x => x.kind === 'bos').length, tqi.overlay.scene.levels.filter(l => l.uid === u && l.dash === 'dashed').length]", mu)
        need(R['msb_bos'][0] == R['msb_bos'][1] > 0 and R['msb_bos'][2] == R['msb_bos'][1], 'BOS werden nicht gezeigt: ' + str(R['msb_bos']))
        p.screenshot(path=os.path.join(OUT, 'v1911_02_msb.png'))
        p.evaluate("(u) => tqi.updateIndicator(u, { ...tqi.state.indicators.find(x => x.uid === u).s, wick: true, strength: 3 })", mu); p.wait_for_timeout(900)
        w = p.evaluate("(u) => ({ list: tqi.data.get(u).list.map(x => [x.i, x.type, x.kind, x.price, x.swingI]), bars: tqi.bars.map(b => ({ h: b.h, l: b.l, c: b.c })), n: tqi.bars.length })", mu)
        expw = msb_py(w['bars'][:w['n']], 3, True)
        cutw = lambda l: [x for x in l if x[0] < w['n'] - 2]
        need(cutw(w['list']) == cutw(expw) and w['list'] != ms['list'], 'MSB mit Docht und Stärke 3 weicht von der Nachrechnung ab')
        # MSB und SFP gehen mehrfach
        R['mehrfach'] = p.evaluate("(() => { tqi.addIndicator('msb'); tqi.addIndicator('sfp'); tqi.addIndicator('sfp'); return [tqi.state.indicators.filter(x => x.type === 'msb').length, tqi.state.indicators.filter(x => x.type === 'sfp').length]; })()")
        need(R['mehrfach'] == [2, 2], 'MSB / SFP mehrfach: ' + str(R['mehrfach']))
        c.close()

        # =================================================================== C) Alarme auf Linien
        withv = {**plain, 'rightOpen': True, 'rightPanel': 'alerts', 'indicators': [{'uid': 'vw1', 'type': 'vwap', 'visible': True, 's': {'period': 'week', 'b2': False, 'b3': False, 'b4': False, 'pbox': False, 'labels': False, 'lineLabel': False, 'axis': False}}]}
        c = context(withv)
        p = page_of(c, 'alarm'); ready(p); p.wait_for_timeout(800)
        # wie in seinen Vorlagen: Namen an den Linien aus – die Linien lassen sich trotzdem für Alarme wählen
        R['ohne_namen'] = p.evaluate("tqi.overlay.scene.lines.filter(l => l.uid === 'vw1').map(l => [l.label, l.name]).sort((x, y) => x[1] < y[1] ? -1 : 1)")
        need(R['ohne_namen'] == [[None, 'W VAH'], [None, 'W VAL'], [None, 'W VWAP']], 'Linien ohne Beschriftung, aber mit Namen für Alarme: ' + str(R['ohne_namen']))
        R['ziele'] = p.evaluate("tqi.objAlerts.targets().map(t => [t.k, t.name])")
        need(sorted(R['ziele']) == [['ind', 'W VAH'], ['ind', 'W VAL'], ['ind', 'W VWAP']], 'Linien zur Auswahl: ' + str(R['ziele']))
        # Auswahl über die Alarm-Leiste
        p.click('#apLine'); p.wait_for_timeout(350)
        R['auswahl'] = p.evaluate("[...document.querySelectorAll('.la-row')].map(r => r.querySelector('b').textContent)")
        need(R['auswahl'] == ['W VAH', 'W VWAP', 'W VAL'], 'Auswahl „Alarm auf Linie“ (nach Preis sortiert): ' + str(R['auswahl']))
        p.screenshot(path=os.path.join(OUT, 'v1911_03_auswahl.png'))
        p.evaluate("[...document.querySelectorAll('.la-row')].find(r => r.querySelector('b').textContent === 'W VAH').click()"); p.wait_for_timeout(700)
        ST = """() => { const a = tqi; const it = a.alerts.list().find(x => x.link && x.link.k === 'ind'); const ln = a.overlay.scene.lines.find(l => l.uid === 'vw1' && l.name === 'W VAH');
          return it ? { link: it.link, p: it.pts[0].p, line: ln && ln.vals[ln.vals.length - 1], cond: it.cond, note: it.note, fired: !!it.fired, dlg: !!document.querySelector('.ladlg'),
            row: [...document.querySelectorAll('.ap-row')].map(r => r.textContent.replace(/\\s+/g, ' ').trim()), stored: JSON.parse(localStorage.getItem(a.drawings.key)).filter(x => x.type === 'alert').map(x => [x.link && x.link.k, x.pts[0].p]) } : null; }"""
        s = p.evaluate(ST)
        R['ind_alarm'] = s
        need(s and s['link'] == {'k': 'ind', 'uid': 'vw1', 'label': 'W VAH', 'name': 'VWAP Weekly Bands ohlc4 1'} and s['cond'] == 'cross' and not s['dlg'], 'Alarm an W VAH nicht richtig angelegt: ' + str(s))
        need(s and abs(s['p'] - s['line']) < 1e-6 * s['line'] and s['note'].startswith('W VAH'), 'Alarm steht nicht auf dem Stand der Linie: ' + str(s))
        need(s and any('↝' in r and 'W VAH' in r for r in s['row']) and s['stored'] and s['stored'][0][0] == 'ind', 'Alarm-Leiste / Speicher: ' + str(s and [s['row'], s['stored']]))
        # wandert mit: der Stand folgt der Linie, wenn sie sich ändert (hier: andere Quelle → leicht anderer Wert, kein Sprung)
        p.wait_for_timeout(5500)
        s2 = p.evaluate(ST)
        need(abs(s2['p'] - s2['line']) < 1e-6 * s2['line'], 'Nach ein paar Sekunden steht der Alarm nicht mehr auf der Linie: ' + str([s2['p'], s2['line']]))
        # im Chart: kurzes Stück rechts mit dem Namen der Linie, nicht ziehbar, Treffer nur rechts
        R['im_chart'] = p.evaluate("""() => { const a = tqi, d = a.drawings, it = a.alerts.list()[0]; const W = a.ui.chartEl.clientWidth, y = d.pToY(it.pts[0].p);
          return { rechts: !!d._hit(W - 60, y), links: !!d._hit(120, y), y: Math.round(y) }; }""")
        need(R['im_chart']['rechts'] and not R['im_chart']['links'], 'Treffer des Alarms an der Linie: ' + str(R['im_chart']))
        # Kreuzen: Kurs von unter der Linie darüber → Alarm (einmal); davor nichts
        fired = p.evaluate("""() => { const a = tqi, al = a.alerts, it = al.list()[0], lv = it.pts[0].p; al.lastPrice = null; a.objAlerts.reset();
          al.check(lv - 60); al.check(lv - 25); const before = !!it.fired; al.check(lv + 4); const after = !!it.fired; al.check(lv - 30); al.check(lv + 9);
          return { before, after, toasts: [...document.querySelectorAll('.toast')].map(t => t.textContent).filter(t => t.includes('Alarm:')), bell: document.querySelector('.tqi-bell')?.textContent.replace(/\\s+/g, ' ').trim() }; }""")
        R['kreuzen'] = fired
        need(fired['before'] is False and fired['after'] is True and len(fired['toasts']) == 1 and '↑' in fired['toasts'][0] and 'W VAH' in fired['toasts'][0], 'Kreuzen der Linie: ' + str(fired))
        need(fired['bell'] and 'W VAH' in fired['bell'], 'Wecker ohne Namen der Linie: ' + str(fired['bell']))
        unbell(p)
        # wieder scharf stellen: nicht sofort wieder auslösen (die Seite von vorher gilt nicht mehr), mit Zeitstempel für die
        # anderen Geräte, und beim nächsten echten Kreuzen sofort wieder melden (auch innerhalb von 30 Sekunden)
        ra = p.evaluate("""async () => { const a = tqi, d = a.drawings, al = a.alerts, it = al.list()[0]; const sleep = (ms) => new Promise(r => setTimeout(r, ms));
          const was = !!it.fired; await sleep(700);
          const ok = d.rearm(it); d._changed(); await sleep(1300);            // laufender Handel liegt weit unter der Linie
          const quiet = !it.fired, stamp = it.rearm > 0, claim = localStorage.getItem('tqi-claim:alert|' + it.id + '|' + it.rearm);
          const lv = it.pts[0].p; al.lastPrice = null; a.objAlerts.reset(); al.check(lv - 40); al.check(lv - 30); al.check(lv + 5);
          const again = !!it.fired, toasts = [...document.querySelectorAll('.toast')].filter(t => t.textContent.includes('Alarm:') && t.textContent.includes('W VAH')).length;
          return { was, ok, quiet, stamp, claim, again, toasts }; }""")
        R['wieder_scharf'] = ra
        need(ra['was'] and ra['ok'] and ra['quiet'] and ra['stamp'] and ra['claim'] is None, 'Wieder scharf stellen: ' + str(ra))
        need(ra['again'] and ra['toasts'] == 2, 'Nach dem Scharfstellen meldet sich der Alarm beim nächsten Kreuzen nicht: ' + str(ra))
        unbell(p)
        # die Linie springt über den laufenden Kurs hinweg (andere Einstellung): kein Alarm durch den Sprung.
        # Der Kurs kommt hier vom laufenden Handel (nicht von Hand), damit sich nichts vermischt; neuer Alarm an dem Band,
        # das auf der Seite des Kurses liegt.
        jump = p.evaluate("""async () => { const a = tqi, al = a.alerts, d = a.drawings; const sleep = (ms) => new Promise(r => setTimeout(r, ms));
          al.list().forEach(x => d.remove(x)); a.objAlerts.reset(); al.lastPrice = null;
          const val = (label) => { const l = a.overlay.scene.lines.find(l => l.uid === 'vw1' && l.name === label); return l.vals[l.vals.length - 1]; };
          const vw = val('W VWAP'), sd = val('W VAH') - vw, P = a.bars[a.bars.length - 1].c;
          const label = P < vw ? 'W VAL' : 'W VAH', cur = val(label);
          const target = cur < P ? P * 1.01 : P * 0.99, m1 = Math.abs(target - vw) / sd;
          const it = a.objAlerts.add(a.objAlerts.targets().find(t => t.name === label));
          await sleep(1500);                                   // der laufende Handel merkt sich die Seite
          const lv = it.pts[0].p, side0 = (a.objAlerts.mem.get(it.id) || {}).side, f0 = !!it.fired;
          a.updateIndicator('vw1', { ...a.state.indicators[0].s, m1 }); await sleep(1500);   // Band springt auf die andere Seite des Kurses
          const P2 = a.bars[a.bars.length - 1].c, lv2 = it.pts[0].p, side1 = (a.objAlerts.mem.get(it.id) || {}).side, f1 = !!it.fired;
          // jetzt kreuzt der Kurs die neue Linie wirklich
          const s = P2 > lv2 ? 1 : -1; al.check(lv2 + s * 30); al.check(lv2 - s * 12); const f2 = !!it.fired;
          a.objAlerts.reset(); al.lastPrice = null;
          return { label, m1, P, lv, side0, f0, P2, lv2, side1, f1, f2, toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).filter(t => t.includes('Alarm:') && t.includes(label)).pop() }; }""")
        R['sprung'] = jump
        need((jump['P'] - jump['lv']) * (jump['P2'] - jump['lv2']) < 0 and abs(jump['lv2'] - jump['lv']) > 0.005 * jump['lv'], 'Sprung der Linie: sie ist nicht über den Kurs gesprungen: ' + str(jump))
        need(jump['side0'] in (1, -1) and jump['side1'] == -jump['side0'] and jump['f0'] is False and jump['f1'] is False, 'Sprung der Linie hat einen Alarm ausgelöst oder die Seite nicht neu gemerkt: ' + str(jump))
        need(jump['f2'] is True and jump['toast'] and ('↓' if jump['P2'] > jump['lv2'] else '↑') in jump['toast'], 'Nach dem Sprung löst echtes Kreuzen nicht aus: ' + str(jump))
        unbell(p)
        # Bar Replay: der Chart steht an einem alten Zeitpunkt, die Alarm-Kurse kommen weiter live – der Alarm an der Indikator-Linie
        # bleibt auf seinem letzten echten Stand (sonst gäbe es falsche Alarme), danach wandert er wieder mit
        rp = p.evaluate("""async () => { const a = tqi, d = a.drawings, oa = a.objAlerts; const sleep = (ms) => new Promise(r => setTimeout(r, ms));
          a.alerts.list().forEach(x => d.remove(x));
          const it = oa.add(oa.targets().find(t => t.name === 'W VWAP')); await sleep(200);
          const live = it.pts[0].p, val = () => { const l = a.overlay.scene.lines.find(l => l.uid === 'vw1' && l.name === 'W VWAP'); let v = NaN; for (let i = l.vals.length - 1; i >= 0 && !Number.isFinite(v); i--) v = l.vals[i]; return v; };
          a.replay.start(a.bars[a.bars.length - 200].t); await sleep(900); oa.refresh();
          const inReplay = { on: !!a.replay.on, line: val(), alarm: it.pts[0].p, fired: !!it.fired };
          a.replay.exit(); await sleep(900); oa.refresh();
          const after = { on: !!a.replay.on, line: val(), alarm: it.pts[0].p };
          d.remove(it);
          return { live, inReplay, after }; }""")
        R['replay'] = rp
        need(rp['inReplay']['on'] and abs(rp['inReplay']['line'] - rp['live']) > 1 and rp['inReplay']['alarm'] == rp['live'] and not rp['inReplay']['fired'], 'Bar Replay: der Alarm läuft der alten Linie nach: ' + str(rp))
        need(not rp['after']['on'] and abs(rp['after']['alarm'] - rp['after']['line']) < 1e-6 * rp['after']['line'], 'Nach dem Replay wandert der Alarm nicht wieder mit: ' + str(rp))
        # Trendlinie: Glocke in der Auswahlleiste, Alarm hängt daran, läuft nach rechts weiter
        tr = p.evaluate("""() => { const a = tqi, d = a.drawings, B = a.bars, n = B.length; a.alerts.list().forEach(x => d.remove(x));
          const it = { id: 'tl1', type: 'trend', pts: [{ t: B[n - 60].t, p: B[n - 60].l * 0.985 }, { t: B[n - 20].t, p: B[n - 20].l * 0.99 }], color: '#2962ff', width: 2 };
          d.items.push(it); d.sel = it; d._changed(); return { bell: !!document.querySelector('#selbar [data-bell]'), on: document.querySelector('#selbar [data-bell]')?.classList.contains('on') }; }""")
        need(tr['bell'] and tr['on'] is False, 'Glocke in der Leiste der Trendlinie: ' + str(tr))
        p.click('#selbar [data-bell]'); p.wait_for_timeout(600)
        ta = p.evaluate("""async () => { const a = tqi, d = a.drawings, src = d.items.find(x => x.id === 'tl1'), al = a.objAlerts.ofDrawing(src); const { lineAt } = await import('./js/linealarm.js'); const now = Date.now();
          const B = a.bars, n = B.length, slope = (src.pts[1].p - src.pts[0].p) / (src.pts[1].t - src.pts[0].t);
          return { link: al && al.link, note: al && al.note, p: al && al.pts[0].p, soll: src.pts[0].p + slope * (now - src.pts[0].t), chart: d.lineLevel(src, now), ln: al && al.ln, viaLn: al && lineAt(al.ln, now),
            in2h: [d.lineLevel(src, now + 7200e3), al && lineAt(al.ln, now + 7200e3), src.pts[0].p + slope * (now + 7200e3 - src.pts[0].t)], vorAnfang: d.lineLevel(src, src.pts[0].t - 3600e3),
            on: document.querySelector('#selbar [data-bell]')?.classList.contains('on'), fort: d._alarmOn(src), toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).pop() }; }""")
        R['trend_alarm'] = ta
        need(ta['link'] == {'k': 'draw', 'id': 'tl1'} and ta['note'] == 'Trendlinie' and ta['on'] is True and ta['fort'] is True, 'Alarm an der Trendlinie: ' + str(ta))
        need(abs(ta['p'] - ta['soll']) < 2e-5 * ta['soll'] and abs(ta['chart'] - ta['soll']) < 1e-6 * ta['soll'] and abs(ta['viaLn'] - ta['soll']) < 1e-6 * ta['soll'], 'Stand der Trendlinie jetzt: ' + str([ta['p'], ta['chart'], ta['viaLn'], ta['soll']]))
        need(all(abs(v - ta['in2h'][2]) < 1e-6 * ta['in2h'][2] for v in ta['in2h'][:2]) and isnan(ta['vorAnfang']), 'Trendlinie in 2 Stunden / vor ihrem Anfang: ' + str([ta['in2h'], ta['vorAnfang']]))
        p.screenshot(path=os.path.join(OUT, 'v1911_04_trendlinie.png'))
        # Kreuzen der Trendlinie; der Wächter über alle Symbole und der Abgleich kennen die Linie
        tf = p.evaluate("""async () => { const a = tqi, d = a.drawings, al = a.alerts, it = a.objAlerts.ofDrawing(d.items.find(x => x.id === 'tl1')); const lv = it.pts[0].p;
          al.lastPrice = null; a.objAlerts.reset(); al.check(lv + 80); al.check(lv + 30); const f1 = !!it.fired; al.check(lv - 6); const f2 = !!it.fired;
          it.fired = null; a.objAlerts.reset(); al.lastPrice = null; d._changed(); await new Promise(r => setTimeout(r, 200));
          const { allAlerts } = await import('./js/alertwatch.js'); const w = (allAlerts().get('BTC') || []).find(x => x.id === it.id);
          const coll = a.remoteWatch.collect().find(x => x.id === it.id);
          const { listMessages, takeList } = await import('./js/remoteproto.js'); const back = takeList(new Map(), listMessages([coll], 1, 1, { id: 'd', name: 'PC' })[0], 1).items[0];
          return { f1, f2, toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).filter(t => t.includes('Alarm:')).pop(), w: w && { ln: w.ln, dyn: w.dyn, p: w.p }, coll, back, itln: it.ln }; }""")
        R['trend_kreuzen'] = {k: tf[k] for k in ('f1', 'f2', 'toast')}
        need(tf['f1'] is False and tf['f2'] is True and tf['toast'] and '↓' in tf['toast'] and 'Trendlinie' in tf['toast'], 'Kreuzen der Trendlinie: ' + str(R['trend_kreuzen']))
        need(tf['w'] and tf['w']['ln'] == tf['itln'] and tf['w']['dyn'] is True, 'Wächter kennt die Linie nicht: ' + str(tf['w']))
        need(tf['coll'] and tf['coll'].get('ln') == tf['itln'] and tf['coll'].get('dyn') == 1 and tf['back'].get('ln') == tf['itln'], 'Abgleich überträgt die Linie nicht: ' + str([tf['coll'], tf['back']]))
        unbell(p)
        # der Stand für die anderen Geräte wird nicht bei jeder kleinen Bewegung neu gemeldet (gleicher Wert beim zweiten Sammeln)
        R['abgleich_ruhe'] = p.evaluate("""async () => { const a = tqi, Q = 15 * 60000; const t1 = Date.now(), x1 = a.remoteWatch.collect(); await new Promise(r => setTimeout(r, 1200)); const x2 = a.remoteWatch.collect();
          return JSON.stringify(x1) === JSON.stringify(x2) || Math.floor(t1 / Q) !== Math.floor(Date.now() / Q); }""")
        need(R['abgleich_ruhe'] is True, 'Der Abgleich würde bei jeder kleinen Bewegung der Linie neu senden')
        # Linie verschieben: Alarm wandert mit und löst dadurch nicht aus; Rechtsklick-Menü der Zeichnung und einer Indikator-Linie
        mv = p.evaluate("""async () => { const a = tqi, d = a.drawings, src = d.items.find(x => x.id === 'tl1'), it = a.objAlerts.ofDrawing(src), al = a.alerts; const lv = it.pts[0].p;
          al.lastPrice = null; a.objAlerts.reset(); al.check(lv + 50); al.check(lv + 40);
          src.pts.forEach(q => { q.p += 500; }); d._changed(); a.objAlerts.refresh(); const lv2 = it.pts[0].p;
          al.check(lv + 45); al.check(lv + 35); const fired = !!it.fired; a.objAlerts.reset(); al.lastPrice = null; return { moved: lv2 - lv, fired }; }""")
        R['verschoben'] = mv
        need(abs(mv['moved'] - 500) < 1 and mv['fired'] is False, 'Linie verschoben: ' + str(mv))
        menu = p.evaluate("""async () => { const a = tqi, d = a.drawings, src = d.items.find(x => x.id === 'tl1'); const sleep = (ms) => new Promise(r => setTimeout(r, ms));
          const entries = () => [...document.querySelectorAll('.ctxmenu .mi span')].map(e => e.textContent.trim());
          const click = (txt) => { const e = [...document.querySelectorAll('.ctxmenu .mi')].find(e => e.textContent.includes(txt)); if (e) e.click(); return !!e; };
          // Menü der Trendlinie: hängt ein Alarm dran → „entfernen“, sonst „Alarm auf diese Linie“
          a.ui.openDrawingMenu(src, 300, 300); const m1 = entries(); click('Alarm dieser Linie entfernen'); await sleep(200);
          const n1 = a.alerts.list().length;
          a.ui.openDrawingMenu(src, 300, 300); const m2 = entries(); click('Alarm auf diese Linie'); await sleep(200);
          const n2 = a.alerts.list().length, back = !!a.objAlerts.ofDrawing(src);
          // Rechtsklick auf die Linie eines Indikators: „Alarm auf W VWAP (wandert mit)“
          const ln = a.overlay.scene.lines.find(l => l.uid === 'vw1' && l.name === 'W VWAP');
          // Stelle auf der Linie, an der keine Zeichnung liegt: die Trendlinie (Kerze −60 … −20) kann die W VWAP je nach
          // Kursverlauf kreuzen, und eine Zeichnung hat beim Rechtsklick Vorrang – deshalb links bzw. rechts von ihr
          const at = (k) => [d.chart.timeScale().logicalToCoordinate(k), d.pToY(ln.vals[k])];
          const i = [100, 90, 80, 10, 5, 40].map(k => a.bars.length - k).find(k => { const [qx, qy] = at(k); return qx > 20 && qy > 0 && qy < a.ui.chartEl.clientHeight - 100 && !d._hit(qx, qy) && !d._hit(qx, qy + 60); }) ?? a.bars.length - 40; const [x, y] = at(i);
          const r = a.ui.chartEl.getBoundingClientRect(); a.ui.chartEl.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + x, clientY: r.top + y }));
          await sleep(150); const m3 = entries(); const near = a.objAlerts.near(x, y).map(t => t.name), weg = a.objAlerts.near(x, y + 60).map(t => t.name);
          click('Alarm auf W VWAP'); await sleep(250);
          a.objAlerts.refresh(); const lnNow = a.overlay.scene.lines.find(l => l.uid === 'vw1' && l.name === 'W VWAP');   // das Bild kann inzwischen neu gerechnet sein
          const ind = a.alerts.list().filter(q => q.link && q.link.k === 'ind').map(q => [q.link.label, Math.abs(q.pts[0].p - lnNow.vals[lnNow.vals.length - 1]) < 1e-6 * q.pts[0].p]);
          // Stelle ohne Linie: nur der allgemeine Eintrag
          a.ui.chartEl.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + x, clientY: r.top + y + 60 }));
          await sleep(150); const m4 = entries(); a.ui.closePop();
          return { m1, n1, m2, n2, back, m3, near, weg, ind, m4, sichtbar: y > 0 && y < r.height }; }""")
        R['menue'] = menu
        need('Alarm dieser Linie entfernen' in menu['m1'] and menu['n1'] == 0 and 'Alarm auf diese Linie (wandert mit)' in menu['m2'] and menu['n2'] == 1 and menu['back'], 'Menü der Trendlinie: ' + str(menu))
        need(menu['near'] == ['W VWAP'] and menu['weg'] == [] and 'Alarm auf W VWAP (wandert mit)' in menu['m3'] and 'Alarm auf eine Linie …' in menu['m3'] and menu['ind'] == [['W VWAP', True]], 'Rechtsklick auf eine Indikator-Linie: ' + str(menu))
        need(not any('wandert mit' in t for t in menu['m4']) and 'Alarm auf eine Linie …' in menu['m4'], 'Rechtsklick neben der Linie: ' + str(menu['m4']))
        # Zeichnung löschen: ihr Alarm geht mit, der an der Indikator-Linie bleibt
        R['loeschen'] = p.evaluate("(() => { const a = tqi, d = a.drawings; const n0 = a.alerts.list().length; d.remove(d.items.find(x => x.id === 'tl1')); return [n0, a.alerts.list().map(x => x.link && x.link.k)]; })()")
        need(R['loeschen'] == [2, ['ind']], 'Alarm der gelöschten Linie bleibt: ' + str(R['loeschen']))
        # Indikator entfernen: sein Alarm bleibt als fester Alarm am letzten Stand stehen (er wandert nur nicht mehr)
        R['ind_weg'] = p.evaluate("""async () => { const a = tqi, it = a.alerts.list()[0], p0 = it.pts[0].p; a.removeIndicator('vw1'); await new Promise(r => setTimeout(r, 700)); a.objAlerts.refresh();
          return [a.alerts.list().length, a.alerts.list()[0].pts[0].p === p0, a.objAlerts.targets().length]; }""")
        need(R['ind_weg'] == [1, True, 0], 'Indikator entfernt: Alarm sollte am letzten Stand stehen bleiben: ' + str(R['ind_weg']))
        # Anchored VWAP (Zeichnung): Alarm an der Linie selbst (Glocke) und an einem Band (Auswahl); kein zweiter an derselben Linie
        av = p.evaluate("""async () => { const a = tqi, d = a.drawings, oa = a.objAlerts, B = a.bars, n = B.length; const sleep = (ms) => new Promise(r => setTimeout(r, ms));
          a.alerts.list().forEach(x => d.remove(x));
          const it = d._create('avwap', { t: B[n - 80].t, p: B[n - 80].l }); it.bands = 2; d.items.push(it); d.sel = it; d._changed(); await sleep(100);
          const names = oa.targets().map(t => t.name);
          const bell = document.querySelector('#selbar [data-bell]'); const hasBell = !!bell; bell?.click(); await sleep(250);
          const own = () => { let sv = 0, spv = 0, sp2 = 0; for (let i = n - 80; i < a.bars.length; i++) { const b = a.bars[i], px = (b.h + b.l + b.c) / 3, w = b.v > 0 ? b.v : 1e-9; sv += w; spv += px * w; sp2 += px * px * w; } const m = spv / sv; return [m, Math.sqrt(Math.max(0, sp2 / sv - m * m))]; };
          a.ui.openLineAlarmPicker(); await sleep(200);
          const rows = () => [...document.querySelectorAll('.la-row')].map(r => [r.querySelector('b').textContent, r.classList.contains('has')]);
          const r1 = rows();
          [...document.querySelectorAll('.la-row')].find(r => r.querySelector('b').textContent === 'Anchored VWAP −1σ').click(); await sleep(250);
          oa.refresh(); const [m, sd] = own();
          const al = a.alerts.list().map(x => ({ link: x.link, note: x.note, p: x.pts[0].p, ln: x.ln || null }));
          // zweiter Alarm an derselben Linie: abgelehnt
          const dup = a.ui.addLineAlarm(oa.targets().find(t => t.name === 'Anchored VWAP −1σ')), n2 = a.alerts.list().length;
          const { allAlerts } = await import('./js/alertwatch.js'); d._changed(); await sleep(50);
          const w = (allAlerts().get('BTC') || []).map(x => [x.dyn, x.ln]);
          // Anker verschieben: der Stand springt mit, ohne dass der laufende Handel etwas auslöst
          it.pts[0].t = B[n - 30].t; it.pts[1].t = B[n - 30].t; d._changed(); oa.refresh(); await sleep(1300);
          const moved = a.alerts.list().map(x => [x.link.part || 0, x.pts[0].p, !!x.fired]);
          // in der Auswahl: Zeile mit Glocke antippen entfernt den Alarm
          a.ui.openLineAlarmPicker(); await sleep(200); const r2 = rows();
          [...document.querySelectorAll('.la-row')].find(r => r.querySelector('b').textContent === 'Anchored VWAP').click(); await sleep(250);
          const n3 = a.alerts.list().map(x => x.link.part || 0);
          d.remove(it); const n4 = a.alerts.list().length;
          return { names, hasBell, r1, al, soll: [m, m - sd], dup: !!dup, n2, w, moved, r2, n3, n4 }; }""")
        R['avwap'] = av
        need(av['names'] == ['Anchored VWAP', 'Anchored VWAP +1σ', 'Anchored VWAP −1σ', 'Anchored VWAP +2σ', 'Anchored VWAP −2σ'] and av['hasBell'], 'Anchored VWAP: Linien zur Auswahl / Glocke: ' + str([av['names'], av['hasBell']]))
        need(av['r1'][0] == ['Anchored VWAP', True] and all(not r[1] for r in av['r1'][1:]), 'Anchored VWAP: nach der Glocke sollte nur die Linie selbst einen Alarm haben: ' + str(av['r1']))
        need(len(av['al']) == 2 and av['al'][0]['link'].get('part') is None and av['al'][1]['link'].get('part') == -1 and av['al'][1]['note'] == 'Anchored VWAP −1σ' and all(x['ln'] is None for x in av['al']), 'Anchored VWAP: Alarme: ' + str(av['al']))
        need(abs(av['al'][0]['p'] - av['soll'][0]) < 1e-6 * av['soll'][0] and abs(av['al'][1]['p'] - av['soll'][1]) < 1e-6 * av['soll'][1], 'Anchored VWAP: Stand ' + str([x['p'] for x in av['al']]) + ' erwartet ' + str(av['soll']))
        need(av['dup'] is False and av['n2'] == 2, 'Zweiter Alarm an derselben Linie sollte abgelehnt werden: ' + str([av['dup'], av['n2']]))
        need(av['w'] == [[True, None], [True, None]], 'Anchored VWAP im Wächter: ' + str(av['w']))
        need(all(abs(mv[1] - x['p']) > 1e-9 and mv[2] is False for mv, x in zip(av['moved'], av['al'])), 'Anchored VWAP: Anker verschoben: ' + str(av['moved']))
        need(av['r2'][0][1] is True and av['n3'] == [-1] and av['n4'] == 0, 'Anchored VWAP: Alarm über die Auswahl entfernen / mit der Zeichnung löschen: ' + str([av['r2'], av['n3'], av['n4']]))
        # Alarm-Fenster am PC: Knopf „Alarm auf Linie“; ohne Linien im Chart ein Hinweis statt einer leeren Liste
        p.evaluate("tqi.ui.openAlerts()"); p.wait_for_timeout(300)
        need(p.evaluate("!!document.querySelector('#alLine')"), 'PC: Knopf „Alarm auf Linie“ fehlt im Alarm-Fenster')
        p.click('#alLine'); p.wait_for_timeout(350)
        R['leer'] = p.evaluate("[document.querySelectorAll('.la-row').length, (document.querySelector('.ladlg') || document.body).innerText.replace(/\\s+/g, ' ').slice(0, 200)]")
        need(R['leer'][0] == 0, 'Auswahl ohne Linien sollte leer sein: ' + str(R['leer']))
        p.keyboard.press('Escape'); p.wait_for_timeout(200)
        # Wächter über alle Symbole: Alarm an einer Linie eines anderen Coins (ETH) aus dem Speicher – mit Linie nachgerechnet
        wt = p.evaluate("""async () => { const a = tqi, now = Date.now(); const { lineAt } = await import('./js/linealarm.js');
          const ln = [now - 3600e3, 3000, now + 3600e3, 3100, 0];
          localStorage.setItem('tqi-charts:draw:ETH', JSON.stringify([{ id: 'eth1', type: 'alert', pts: [{ t: now, p: 3050 }, { t: now, p: 3050 }], cond: 'cross', note: 'Trendlinie', link: { k: 'draw', id: 'x' }, ln },
            { id: 'eth2', type: 'alert', pts: [{ t: now, p: 2900 }, { t: now, p: 2900 }], cond: 'cross', note: 'ruht', link: { k: 'ind', uid: 'u', label: 'VAH' }, hold: now + 600e3 }]));
          const w = a.alertWatch; w.lead = true; w.refresh(); const got = []; const orig = w.fire.bind(w); w.fire = (it, up, price) => { got.push([it.id, up, Math.round(it.p), price]); };
          const lv = lineAt(ln, Date.now());
          w.check('ETH', lv - 20); w.check('ETH', lv - 10); const n1 = got.length; w.check('ETH', lv + 2); const n2 = got.length;
          w.check('ETH', 2950); w.check('ETH', 2890); const n3 = got.length;   // eth2 ruht: kein Alarm (nur eth1 wieder zurück nach unten)
          w.fire = orig; localStorage.removeItem('tqi-charts:draw:ETH'); w.refresh();
          return { lv, n1, n2, got, n3 }; }""")
        R['waechter'] = wt
        need(wt['n1'] == 0 and wt['n2'] == 1 and wt['got'][0][0] == 'eth1' and wt['got'][0][1] is True and abs(wt['got'][0][2] - wt['lv']) < 2, 'Wächter rechnet die Linie nicht nach: ' + str(wt))
        need(all(g[0] == 'eth1' for g in wt['got']), 'Ein ruhender Alarm hat im Wächter ausgelöst: ' + str(wt['got']))
        c.close()

        # ---- Handy: Alarme → „Alarm auf Linie“, Trendlinie antippen → Glocke
        mc = context({**withv, 'rightOpen': False}, mobile=True)
        m = page_of(mc, 'handy'); ready(m); m.wait_for_timeout(800)
        # Alarm-Fenster mit einem Alarm auf einem anderen Coin: alle Knöpfe müssen gehen (früher blieben sie dann tot)
        m.evaluate("tqi.ui.addAlertFor('SOL', 150, 'anderer Coin')"); m.wait_for_timeout(300)
        m.evaluate("tqi.ui.openAlerts()"); m.wait_for_timeout(350)
        R['handy_fenster'] = m.evaluate("[document.querySelectorAll('.al-row[data-oid]').length, !!document.querySelector('#alOk')]")
        m.tap('#alOk'); m.wait_for_timeout(300)
        R['handy_fenster'].append(m.evaluate("!document.querySelector('#alOk')"))
        need(R['handy_fenster'] == [1, True, True], 'Handy: Alarm-Fenster mit Alarmen anderer Coins – „Fertig“ geht nicht: ' + str(R['handy_fenster']))
        m.evaluate("tqi.ui.openAlerts()"); m.wait_for_timeout(350)
        need(m.evaluate("!!document.querySelector('#alLine')"), 'Handy: Knopf „Alarm auf Linie“ fehlt im Alarm-Fenster')
        m.tap('#alLine'); m.wait_for_timeout(400)
        R['handy_auswahl'] = m.evaluate("[...document.querySelectorAll('.la-row')].map(r => r.querySelector('b').textContent)")
        m.screenshot(path=os.path.join(OUT, 'v1911_05_handy_auswahl.png'))
        m.evaluate("[...document.querySelectorAll('.la-row')].find(r => r.querySelector('b').textContent === 'W VAL').click()"); m.wait_for_timeout(600)
        R['handy_alarm'] = m.evaluate("tqi.alerts.list().map(x => [x.link && x.link.label, !!x.ln])")
        need(R['handy_auswahl'] == ['W VAH', 'W VWAP', 'W VAL'] and R['handy_alarm'] == [['W VAL', False]], 'Handy: Alarm auf Linie: ' + str([R['handy_auswahl'], R['handy_alarm']]))
        hb = m.evaluate("""() => { const a = tqi, d = a.drawings, B = a.bars, n = B.length; const it = { id: 'tl2', type: 'ray', pts: [{ t: B[n - 50].t, p: B[n - 50].h * 1.01 }, { t: B[n - 10].t, p: B[n - 10].h * 1.012 }], color: '#2962ff', width: 2 };
          d.items.push(it); d.sel = it; d._changed(); return !!document.querySelector('#selbar [data-bell]'); }""")
        need(hb, 'Handy: Glocke in der Leiste des Strahls fehlt')
        m.tap('#selbar [data-bell]'); m.wait_for_timeout(500)
        R['handy_strahl'] = m.evaluate("tqi.alerts.list().map(x => [x.link && x.link.k, x.note, !!x.ln])")
        need(['draw', 'Strahl', True] in R['handy_strahl'], 'Handy: Alarm am Strahl: ' + str(R['handy_strahl']))
        m.screenshot(path=os.path.join(OUT, 'v1911_06_handy_strahl.png'))
        mc.close()
        browser.close()
    srv.shutdown()
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str))
    errors = [e for e in errors if 'favicon' not in e]
    if errors: print('KONSOLE:', *errors[:12], sep='\n  ')
    bad = [b for b in bad if b]
    if bad: print('FEHLER:', *bad, sep='\n  - ')
    print('OK' if not bad and not errors else 'NICHT OK')
    return 0 if not bad and not errors else 1


if __name__ == '__main__':
    sys.exit(main())
