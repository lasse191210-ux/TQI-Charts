# Tests für Version 1.9.21, Teil 4: Scanner „Finden“ (Coins finden)
#  A) Dritter Reiter „Finden“ neben Level und Mover; Abschnitte: Am Rolling VWAP · darunter · darüber · zieht an ·
#     Neue Longs · Neue Shorts · Nur Futures kaufen.
#  B) Abstand zum Rolling VWAP (365 und 90 Tage, aus Tageskerzen, OHLC4) stimmt mit der Nachrechnung überein.
#  C) Umschalter 365 T. / 90 T. und 4 Std. / 24 Std.; „Wer treibt?“ passt zu Preis, Delta und Open Interest der Nachbildung;
#     „Nur Futures kaufen“ zeigt den Coin, dessen Spot-Markt verkauft, während der Perp kauft.
#  D) Glocke: Alarm am Rolling VWAP des Coins. Klick auf eine Zeile öffnet den Coin auf Binance Perp.
#  E) Mover und Level sind wie bisher.
# Aufruf: python3 test/v1921d.py  → Screenshots in test/out/v1921d_*.png
import json, math, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e2e
from e2e import serve, OUT, route_handler, MIN, HOUR, DAY, NOW
from v16 import FAKE_WS, LAST
import v193b
import numpy as np
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1, 'mainMkV': 1}
MAIN = {**V, 'theme': 'light', 'rightOpen': True, 'rightPanel': 'scan', 'market': 'binance-perp', 'base': 'BTC', 'symMem': False, 'tabsOn': False, 'template': 'leer', 'tf': '1h', 'fpAuto': False,
        'scan': {'tab': 'find', 'minVol': 1}}
def preset(items):
    sets = ' '.join("localStorage.setItem(%s, %s);" % (json.dumps(k), json.dumps(json.dumps(v))) for k, v in items.items())
    return "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); %s }" % sets
HDR = {'Access-Control-Allow-Origin': '*'}
def js(route, obj): route.fulfill(status=200, content_type='application/json', headers=HDR, body=json.dumps(obj))
FALL = {'ETHUSDT'}          # bei diesen Symbolen fällt das Open Interest, sonst steigt es
FLIP = 'SOLUSDT'            # dieser Coin: der Perp kauft (80 % Käufe) und steigt stetig, der Spot-Markt verkauft (20 % Käufe)
def extra(route):
    u = urlparse(route.request.url); q = parse_qs(u.query); p = u.path
    if p.endswith('/openInterestHist') and 'startTime' not in q:
        # wie Binance ohne Zeitangabe: die neuesten Punkte
        sym = q.get('symbol', ['BTCUSDT'])[0]; ms = {'5m': 5 * MIN, '15m': 15 * MIN, '1h': HOUR}[q.get('period', ['15m'])[0]]; n = int(q.get('limit', ['30'])[0])
        t1 = NOW // ms * ms; k = -1 if sym in FALL else 1
        return js(route, [{'symbol': sym, 'sumOpenInterest': f'{80000 * (1 + k * 0.0012 * i):.3f}', 'sumOpenInterestValue': '1', 'timestamp': int(t1 - (n - 1 - i) * ms)} for i in range(n)])
    if p.endswith('/klines') and q.get('symbol', [''])[0] == FLIP and q.get('interval', [''])[0] == '15m':
        rows = e2e.klines(q); perp = u.netloc.startswith('fapi'); n = len(rows); base = float(rows[0][1])
        out = []
        for i, r in enumerate(rows):
            o, c = base * (1 + 0.0003 * i), base * (1 + 0.0003 * (i + 1))      # stetig steigend: +0,03 % je Kerze
            out.append([r[0], f'{o:.6f}', f'{c * 1.0002:.6f}', f'{o * 0.9998:.6f}', f'{c:.6f}', r[5], r[6], r[7], r[8], f'{float(r[5]) * (0.8 if perp else 0.2):.6f}', r[10], r[11]])
        return js(route, out)
    return route_handler(route)

SCAN = """(() => { const body = document.getElementById('rbody'), head = document.getElementById('rhead');
  const secs = []; let cur = null;
  for (const e of body.children) { if (e.classList.contains('sc-sec')) { cur = { title: e.textContent.trim(), rows: [] }; secs.push(cur); } else if (e.classList.contains('sc-row') && cur) cur.rows.push({ base: e.dataset.base, m: e.dataset.m, p: e.dataset.p || null, txt: [...e.querySelectorAll('span')].map(s => s.textContent.trim()), bell: !!e.querySelector('[data-al]') }); else if (cur && e.classList.contains('muted')) cur.empty = e.textContent.trim(); }
  return { tabs: [...head.querySelectorAll('[data-tab]')].map(b => b.textContent + (b.classList.contains('on') ? '*' : '')), chips: [...body.querySelectorAll('.sc-chips .chip')].map(b => b.textContent + (b.classList.contains('on') ? '*' : '')), secs, foot: (body.querySelector('.ap-foot') || {}).textContent || '' }; })()"""
LISTS = """(() => { const sc = tqi.scan, L = sc.findLists(['BTC', 'ETH', 'SOL']); const pick = (x) => ({ base: x.base, last: x.last, z365: x.z365, z90: x.z90, rvol: x.rvol, acc: x.acc, chg: x.chg, chg1h: x.chg1h, drv: x.drv && { P: x.drv.P, D: x.drv.D, O: x.drv.O, tone: x.drv.tone, dp: x.drv.dp, doi: x.drv.doi, text: x.drv.text }, sp: x.sp });
  return { W: L.W, H: L.H, n: L.n, ready: L.ready, flowReady: L.flowReady, rows: L.rows.map(pick), at: L.at.map(x => [x.base, x.d, x.zz]), worst: L.worst.map(x => x.base), top: L.top.map(x => x.base), pull: L.pull.map(x => x.base), longs: L.longs.map(x => x.base), shorts: L.shorts.map(x => x.base), futOnly: L.futOnly.map(x => x.base),
    rv: Object.fromEntries([...sc.rv].slice(0, 80).map(([k, v]) => [k, [v.v365, v.s365, v.v90, v.s90, v.vb]])) }; })()"""


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    def need(ok, msg):
        if not ok: bad.append(msg)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        c = browser.new_context(viewport={'width': 1600, 'height': 1000}, locale='de-DE', timezone_id='Europe/Berlin')
        c.add_init_script(FAKE_WS.replace('%LAST%', str(LAST)))
        c.add_init_script(preset({'tqi-charts:v1': MAIN}))
        c.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), extra)
        c.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
        c.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
        c.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), v193b.other)
        p = c.new_page()
        p.on('console', lambda m: errors.append(f'[pc] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        p.on('pageerror', lambda e: errors.append(f'[pageerror] {e}')); p.on('dialog', lambda d: d.accept())
        p.goto(URL)
        p.wait_for_function("window.tqi && tqi.bars.length > 100 && tqi.drawings._key != null", timeout=40000)
        p.wait_for_function("(() => { const L = tqi.scan.findLists(['BTC', 'ETH', 'SOL']); return L.n > 5 && L.ready >= L.n && !L.rvBusy && !L.flowBusy && L.rows.every(x => x.drv); })()", timeout=120000); p.wait_for_timeout(1500)

        # ================================================================ A) Reiter und Abschnitte
        s = p.evaluate(SCAN); R['anzeige'] = {'tabs': s['tabs'], 'chips': s['chips'], 'secs': [[x['title'], len(x['rows']), x.get('empty')] for x in s['secs']], 'foot': s['foot'][:80]}
        need(s['tabs'] == ['Level', 'Mover', 'Finden*'] and s['chips'] == ['365 T.*', '90 T.', '4 Std.', '24 Std.*'], 'Reiter oder Schalter falsch: ' + str([s['tabs'], s['chips']]))
        titles = [x['title'] for x in s['secs']]
        need(titles == ['Am Rolling VWAP', 'Am weitesten darunter · 365 Tage', 'Am weitesten darüber · 365 Tage', 'Zieht an mit Volumen', 'Neue Longs · 24 Std.', 'Neue Shorts · 24 Std.', 'Nur Futures kaufen · 24 Std.'], 'Abschnitte falsch: ' + str(titles))
        L = p.evaluate(LISTS); R['listen'] = {k: L[k] for k in ('W', 'H', 'n', 'ready', 'flowReady', 'at', 'worst', 'top', 'pull', 'longs', 'shorts', 'futOnly')}
        p.screenshot(path=os.path.join(OUT, 'v1921d_01_finden.png'))

        # ================================================================ B) Abstand zum Rolling VWAP nachrechnen
        def stats(factor, days):
            T, O, H, Lo, C, Vv, _ = e2e.series('1d', factor)
            T, O, H, Lo, C, Vv = T[-400:], O[-400:], H[-400:], Lo[-400:], C[-400:], Vv[-400:]
            m = (T[-1] - T) < days * DAY
            src = (O + H + Lo + C) / 4
            vw = float((src[m] * Vv[m]).sum() / Vv[m].sum()); sd = math.sqrt(max(0.0, float((Vv[m] * src[m] ** 2).sum() / Vv[m].sum()) - vw * vw))
            return vw, sd
        R['z'] = {}
        for base in ('BTC', 'ETH', 'SOL'):
            row = next((x for x in L['rows'] if x['base'] == base), None)
            f = e2e.FACT[base]
            v365, s365 = stats(f, 365); v90, s90 = stats(f, 90)
            want = [(row['last'] - v365) / s365, (row['last'] - v90) / s90] if row else None
            R['z'][base] = [row and [row['z365'], row['z90']], want]
            need(row is not None and abs(row['z365'] - want[0]) < 2e-3 and abs(row['z90'] - want[1]) < 2e-3, f'{base}: Abstand zum Rolling VWAP weicht von der Nachrechnung ab: ' + str(R['z'][base]))
        fin = [x for x in L['rows'] if x['z365'] is not None]
        neg = sorted([x for x in fin if x['z365'] < 0], key=lambda x: x['z365'])[:6]; pos = sorted([x for x in fin if x['z365'] > 0], key=lambda x: -x['z365'])[:6]
        need(L['worst'] == [x['base'] for x in neg] and L['top'] == [x['base'] for x in pos] and len(L['worst']) + len(L['top']) > 0, '„darunter“ / „darüber“ sind nicht nach dem Abstand sortiert: ' + str([L['worst'], L['top']]))
        need(all(abs(a[2]) <= 0.15 for a in L['at']), '„Am Rolling VWAP“ enthält Coins, die nicht am VWAP stehen: ' + str(L['at']))
        # ================================================================ C) Wer treibt?
        want_txt = {(1, 1, 1): 2, (1, 1, -1): 1, (-1, -1, 1): -2, (-1, -1, -1): -1}
        for x in L['rows']:
            d = x['drv']
            need(d is not None and d['tone'] == want_txt.get((d['P'], d['D'], d['O']), 0), f"{x['base']}: Lesart passt nicht zu Preis / Delta / OI: " + str(d))
            need(d is None or d['O'] == (-1 if x['base'] == 'ETH' else 1), f"{x['base']}: Richtung des Open Interest falsch (Nachbildung: {'fällt' if x['base'] == 'ETH' else 'steigt'}): " + str(d))
        need(L['longs'] == [x['base'] for x in sorted([x for x in L['rows'] if x['drv']['tone'] == 2], key=lambda x: -x['drv']['dp'])[:6]] and L['shorts'] == [x['base'] for x in sorted([x for x in L['rows'] if x['drv']['tone'] == -2], key=lambda x: x['drv']['dp'])[:6]], 'Listen „Neue Longs“ / „Neue Shorts“ falsch: ' + str([L['longs'], L['shorts']]))
        sol = next(x for x in L['rows'] if x['base'] == 'SOL'); btc = next(x for x in L['rows'] if x['base'] == 'BTC')
        R['spot_perp'] = {'SOL': sol['sp'], 'BTC': btc['sp'], 'futOnly': L['futOnly']}
        need(btc['sp'][0] == btc['sp'][1] and sol['sp'] == [1, -1], 'Spot gegen Perp: BTC sollte gleich laufen, bei SOL kauft der Perp und Spot verkauft (Nachbildung): ' + str(R['spot_perp']))
        need(L['futOnly'] == ['SOL'], '„Nur Futures kaufen“ sollte genau SOL zeigen: ' + str(R['spot_perp']))
        # SOL: Preis steigt, Delta positiv, Open Interest steigt → neue Longs
        need(sol['drv']['tone'] == 2 and sol['drv']['text'] == 'Neue Longs – starke Bewegung' and 'SOL' in L['longs'], 'SOL sollte unter „Neue Longs“ stehen: ' + str(sol['drv']))
        srow = [r for x in s['secs'] if x['title'].startswith('Neue Longs') for r in x['rows'] if r['base'] == 'SOL']
        need(len(srow) == 1 and any('OI +' in t for t in srow[0]['txt']), 'Zeile „Neue Longs“ für SOL fehlt in der Anzeige: ' + str(srow))
        # Umschalter
        p.click('#rbody [data-set="findWin:90"]'); p.wait_for_timeout(500); p.click('#rbody [data-set="flowH:4"]'); p.wait_for_timeout(500)
        s2 = p.evaluate(SCAN); L2 = p.evaluate(LISTS)
        R['umgeschaltet'] = [s2['chips'], [x['title'] for x in s2['secs']], p.evaluate("[tqi.state.scan.findWin, tqi.state.scan.flowH]")]
        need(s2['chips'] == ['365 T.', '90 T.*', '4 Std.*', '24 Std.'] and s2['secs'][1]['title'] == 'Am weitesten darunter · 90 Tage' and s2['secs'][4]['title'] == 'Neue Longs · 4 Std.' and R['umgeschaltet'][2] == [90, 4], 'Umschalter 90 T. / 4 Std. wirken nicht: ' + str(R['umgeschaltet']))
        neg90 = sorted([x for x in L2['rows'] if x['z90'] is not None and x['z90'] < 0], key=lambda x: x['z90'])[:6]
        need(L2['W'] == 90 and L2['H'] == 4 and L2['worst'] == [x['base'] for x in neg90], 'Nach dem Umschalten auf 90 Tage ist nicht nach dem 90-Tage-Abstand sortiert: ' + str(L2['worst']))
        p.click('#rbody [data-set="findWin:365"]'); p.wait_for_timeout(400); p.click('#rbody [data-set="flowH:24"]'); p.wait_for_timeout(400)

        # ================================================================ D) Glocke und Klick
        s3 = p.evaluate(SCAN)
        sec = next((x for x in s3['secs'][1:3] if x['rows']), None)
        row = next((r for r in sec['rows'] if r['base'] != 'BTC'), sec['rows'][0])
        need(row['bell'] and row['p'] and float(row['p']) > 0 and row['m'] == 'binance-perp', 'Zeile ohne Glocke oder ohne Preis des Rolling VWAP: ' + str(row))
        rvk = row['base'] + 'USDT' if (row['base'] + 'USDT') in L['rv'] else next(k for k in L['rv'] if k.endswith(row['base'] + 'USDT'))
        need(abs(float(row['p']) - L['rv'][rvk][0]) < 1e-9 * max(1, L['rv'][rvk][0]), 'Die Glocke setzt den Alarm nicht am Rolling VWAP: ' + str([row['p'], L['rv'][rvk][0]]))
        p.click(f'#rbody .sc-row[data-base="{row["base"]}"] [data-al]'); p.wait_for_timeout(600)
        al = p.evaluate("import('./js/alertwatch.js').then(m => [...m.allAlerts()].map(([b, l]) => [b, l.map(o => [o.p, o.note || ''])]))")
        R['alarm'] = [row['base'], row['p'], al]
        need(any(b == row['base'] and any(abs(o[0] - float(row['p'])) < 1e-9 * max(1, o[0]) and 'RVWAP 365' in o[1] for o in l) for b, l in al), 'Alarm am Rolling VWAP wurde nicht angelegt: ' + str(R['alarm']))
        p.click(f'#rbody .sc-row[data-base="{row["base"]}"] .sc-sym'); p.wait_for_function(f"tqi.state.base === '{row['base']}' && tqi.bars.length > 50", timeout=40000); p.wait_for_timeout(800)
        need(p.evaluate("tqi.state.market") == 'binance-perp', 'Klick auf eine Zeile öffnet nicht Binance Perp')

        # ================================================================ E) Mover und Level wie bisher
        p.click('#rhead [data-tab="mover"]'); p.wait_for_timeout(1500)
        m = p.evaluate(SCAN); R['mover'] = [m['tabs'], [x['title'] for x in m['secs']]]
        need(m['tabs'] == ['Level', 'Mover*', 'Finden'] and [x['title'] for x in m['secs']][:2] == ['Stärkste Bewegung · 24 Stunden', 'Letzte Stunde'], 'Mover-Reiter hat sich verändert: ' + str(R['mover']))
        p.click('#rhead [data-tab="level"]'); p.wait_for_timeout(1500)
        lv = p.evaluate(SCAN); R['level'] = [lv['tabs'], [x['title'] for x in lv['secs']]]
        need(lv['tabs'] == ['Level*', 'Mover', 'Finden'] and [x['title'] for x in lv['secs']][0].startswith('Am Level'), 'Level-Reiter hat sich verändert: ' + str(R['level']))
        c.close()
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]
    R['probleme'] = bad
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str)[:7000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
