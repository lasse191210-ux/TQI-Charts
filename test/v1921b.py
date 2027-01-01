# Tests für Version 1.9.21, Teil 2: Trend-Reversal-Kerzen (wie ExoCharts „Trend Reversal“ / ATAS „RangeUS“)
#  A) Menü der Zeiteinheiten: Abschnitt „Trend-Reversal-Kerzen (Footprint)“ mit 120 zu 80, 96 zu 64, eigene Größe.
#  B) 120 zu 80 wählen: der Chart zeigt Kerzen ohne feste Dauer aus den Trades der Börse – Körper genau 120 (Trend) oder 80
#     (Umkehr), Docht nur an der Eröffnung, Zeiten eindeutig und steigend; Leiste und Legende zeigen „TR 120/80“.
#  C) Historie: lädt in Stücken davor (3 Min., 12 Min., je 30 Min.) bis 120 Min.; das Volumen stimmt mit den Trades überein.
#  D) Live: neue Kerzen entstehen aus dem Trade-Stream.
#  E) Footprint: jede Kerze hat ihre Zellen (Verkauf × Kauf je Preisstufe) – Summe = Volumen der Kerze; Hinweis in der Legende.
#  F) 96 zu 64: mehr Kerzen, ohne die Trades neu zu laden. Eigene Größe und Tick-Größe über die Eingabe.
#  G) Zeiteinheit wählen: wieder Zeitkerzen; „Aus“ führt zur Zeiteinheit von vorher. Linie bleibt. Replay meldet sich ab.
#  H) Neu laden im Trend-Reversal-Chart: kommt so wieder. Gespeichertes Layout merkt sich die Kerzen.
#  I) Ansicht „Ausführung“: Umschalter in der Titelzeile der Delta-Kerzen (Zeit · TR 120/80 · TR 96/64) und „Vince-Profil“.
#  J) Handy: Auswahl im Blatt „Symbol & Zeiteinheit“.
# Aufruf: python3 test/v1921b.py  → Screenshots in test/out/v1921b_*.png
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e2e
from e2e import serve, OUT, route_handler, MIN
from v16 import FAKE_WS, LAST
import v193b
import numpy as np
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1, 'mainMkV': 1}
MAIN = {**V, 'theme': 'light', 'rightOpen': False, 'market': 'binance-perp', 'base': 'BTC', 'symMem': False, 'tabsOn': False, 'template': 'leer', 'tf': '5m', 'fpAuto': False}
K = 40          # Trades je Minute
STEP = MIN // K
def preset(items):
    sets = ' '.join("localStorage.setItem(%s, %s);" % (json.dumps(k), json.dumps(json.dumps(v))) for k, v in items.items())
    return "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); %s }" % sets

# Trades mit glattem Kursweg: je Minute Eröffnung → erstes Extrem → zweites Extrem → Schluss (wie eine echte Kerze entsteht)
def trade(i):
    m, j = divmod(i, K)
    o, h, l, c = float(e2e.o1[m]), float(e2e.h1[m]), float(e2e.l1[m]), float(e2e.c1[m])
    way = [o, l, h, c] if c >= o else [o, h, l, c]
    x = j / (K - 1) * 3
    k = min(2, int(x)); f = x - k
    p = way[k] + (way[k + 1] - way[k]) * f
    buy = j < int(round(K * float(e2e.b1[m]) / float(e2e.v1[m])))
    return {'a': i, 'p': f'{p:.1f}', 'q': f'{float(e2e.v1[m]) / K:.4f}', 'f': i, 'l': i, 'T': int(e2e.t1[m] + j * STEP), 'm': not buy}
REQ = []
def agg(route):
    u = urlparse(route.request.url); q = parse_qs(u.query)
    REQ.append(u.query)
    n = len(e2e.t1); max_id = n * K - 1
    limit = min(1000, int(q.get('limit', ['500'])[0]))
    if 'fromId' in q:
        a = int(q['fromId'][0]); b = min(max_id, a + limit - 1)
    elif 'startTime' in q:
        ts = int(q['startTime'][0]); m = int(np.searchsorted(e2e.t1, ts // MIN * MIN))
        if m >= n: return route.fulfill(status=200, content_type='application/json', body='[]')
        j = 0 if e2e.t1[m] > ts else -(-(ts - int(e2e.t1[m])) // STEP)
        a = m * K + j; b = min(max_id, a + limit - 1)
    else:
        b = max_id; a = max(0, b - limit + 1)
    route.fulfill(status=200, content_type='application/json', body=json.dumps([trade(i) for i in range(a, b + 1)]))

# Stand des Charts
ST = """(() => { const a = tqi, s = a.chartStore, b = a.bars, f = s.feed || null;
  const ts = b.map(x => x.t); let mono = true; for (let i = 1; i < ts.length; i++) if (!(ts[i] > ts[i - 1])) mono = false;
  const done = b.filter(x => x.done && !x.cut), body = (x) => Math.round(Math.abs(x.c - x.o) * 100) / 100;
  const sizes = {}; for (const x of done) { const k = x.kind + ' ' + body(x); sizes[k] = (sizes[k] || 0) + 1; }
  const wick = done.every(x => (x.c > x.o ? x.h === x.c : x.l === x.c));
  return { trev: a.isTrev, store: s.tf, tf: a.state.tf, par: a.state.trev, n: b.length, mono, whole: ts.every(t => t % 1000 === 0), sizes, wick, cut: b.filter(x => x.cut).length,
    vol: b.reduce((q, x) => q + x.v, 0), volHist: f ? b.filter(x => x.rt < f.liveT0).reduce((q, x) => q + x.v, 0) : null, live: f ? b.filter(x => x.rt >= f.liveT0).length : null,
    feed: f && { state: f.state, liveT0: f.liveT0, mins: f.mins, chunks: f.chunks.map(c => [Math.round((f.liveT0 - c.a) / 60000 * 10) / 10, Math.round((f.liveT0 - c.b) / 60000 * 10) / 10, c.tr.t.length]), refs: f.refs, raw: f.raw.n },
    info: s.info ? s.info() : null, tick: s.tick, cp: s.cp || null,
    top: [...document.querySelectorAll('#tfs .tb.tf')].map(x => x.textContent.trim() + (x.classList.contains('on') ? '*' : '')), legend: (document.querySelector('.lg-sym') || {}).textContent || '',
    stores: [...a.hub.stores.keys()].filter(k => k.includes('trev')), series: a._seriesLen }; })()"""
FP = """(() => { const x = tqi.state.indicators.find(i => i.type === 'footprint'); const d = x && tqi.data.get(x.uid); if (!d) return null;
  let ok = true, cells = 0; for (const b of d.bars) { let s = 0; for (const c of b.cells.values()) { s += c[0] + c[1]; cells++; } const bar = tqi.bars[b.i]; if (Math.abs(s - bar.v) > 1e-6) ok = false; }
  return { n: d.bars.length, rb: d.rb, ok, cells, note: d.note, vince: x.s.vince, unit: x.s.unit }; })()"""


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
            c.route(re.compile(r'https://fapi\.binance\.com/fapi/v1/aggTrades.*'), agg)
            c.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
            c.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
            c.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), v193b.other)
            return c
        log = lambda tag: (lambda m: errors.append(f'[{tag}] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        ANSWER = {'v': None}
        def on_dialog(d):
            if d.type == 'prompt' and ANSWER['v'] is not None: d.accept(ANSWER['v'])
            else: d.accept()
        def page(ctx, tag, url=URL):
            p = ctx.new_page(); p.on('console', log(tag)); p.on('pageerror', lambda e: errors.append(f'[pageerror {tag}] {e}')); p.on('dialog', on_dialog)
            p.goto(url)
            return p
        def chart(p, n=50, trev=None):
            p.wait_for_function("window.tqi && tqi.bars.length > %d && tqi.drawings._key != null" % n + ('' if trev is None else " && tqi.isTrev === %s && !!tqi.chartStore.isTrev === %s" % (('true',) * 2 if trev else ('false',) * 2)), timeout=40000)
        def hist_done(p): p.wait_for_function("tqi.chartStore.feed && tqi.chartStore.feed.state === 'done'", timeout=90000)

        # ================================================================ A) Menü
        ctx = context({'tqi-charts:v1': MAIN}, 1600, 900)
        p = page(ctx, 'pc'); chart(p, 100, False); p.wait_for_timeout(1000)
        p.click('#tfMore'); p.wait_for_timeout(300)
        R['menue'] = p.evaluate("[...document.querySelectorAll('.pop [data-trevk]')].map(x => x.textContent.trim() + (x.classList.contains('on') ? '*' : ''))")
        need(R['menue'] == ['120 zu 80', '96 zu 64', 'Eigene Größe …'], 'Menü der Zeiteinheiten: Abschnitt Trend-Reversal falsch: ' + str(R['menue']))
        p.screenshot(path=os.path.join(OUT, 'v1921b_01_menue.png'))

        # ================================================================ B) 120 zu 80
        t_bar = p.evaluate("tqi.bars[tqi.bars.length - 1].t")
        p.click('.pop [data-trevk="120/80"]'); chart(p, 3, True); p.wait_for_timeout(800)
        s = p.evaluate(ST); R['an'] = {k: s[k] for k in ('trev', 'store', 'tf', 'par', 'n', 'mono', 'whole', 'wick', 'top', 'legend', 'tick', 'cp', 'stores', 'info')}
        need(s['trev'] and s['store'] == 'trev:120:80:0:120' and s['tf'] == '1m' and s['par'] == {'on': True, 'trend': 120, 'rev': 80, 'tick': 0, 'mins': 120, 'back': '5m'}, 'Trend-Reversal ist nicht an: ' + str(R['an']))
        need(s['tick'] == 1 and s['cp'] == {'trend': 120, 'rev': 80, 'rb': 2, 'grid': 40}, 'Größen falsch (Bitcoin: Tick 1 $): ' + str([s['tick'], s['cp']]))
        need('TR 120/80*' in s['top'] and not any(x.endswith('*') and not x.startswith('TR') for x in s['top']) and 'TR 120/80' in s['legend'], 'Leiste oder Legende zeigen nicht „TR 120/80“: ' + str([s['top'], s['legend']]))
        # ================================================================ C) Historie
        hist_done(p); p.wait_for_timeout(800)
        s = p.evaluate(ST); R['historie'] = {k: s[k] for k in ('n', 'mono', 'whole', 'sizes', 'wick', 'cut', 'feed', 'info', 'live', 'series')}
        f = s['feed']
        need(f['state'] == 'done' and [c[:2] for c in f['chunks']] == [[3, 0], [15, 3], [45, 15], [75, 45], [105, 75], [120, 105]], 'Historie nicht in den erwarteten Stücken: ' + str(f))
        need(s['mono'] and s['whole'] and s['n'] > 40 and s['series'] == s['n'], 'Zeiten der Kerzen nicht eindeutig / steigend, oder der Chart zeigt nicht alle: ' + str([s['mono'], s['whole'], s['n'], s['series']]))
        need(set(s['sizes']) <= {'trend 120', 'rev 80'} and s['sizes'].get('trend 120', 0) > 5 and s['sizes'].get('rev 80', 0) > 5 and s['wick'], 'Kerzen haben nicht genau Trend- oder Umkehr-Größe (oder Docht an der falschen Seite): ' + str(s['sizes']))
        need(s['cut'] == 6, 'An jeder Naht der Stücke sollte genau eine Kerze vorzeitig enden: ' + str(s['cut']))
        # Volumen der Historie = Summe der Trades im Fenster [Naht − 120 Min., Naht)
        t0 = f['liveT0']; lo = t0 - 120 * MIN
        ids = [i for i in range(max(0, (len(e2e.t1) - 130) * K), len(e2e.t1) * K) if lo <= int(e2e.t1[i // K] + (i % K) * STEP) < t0]
        want = sum(float(trade(i)['q']) for i in ids)
        R['volumen'] = [round(s['volHist'], 4), round(want, 4), len(ids), sum(c[2] for c in f['chunks'])]
        need(abs(s['volHist'] - want) < 1e-6 * max(1, want) and len(ids) == sum(c[2] for c in f['chunks']), 'Volumen der Historie stimmt nicht mit den Trades überein: ' + str(R['volumen']))
        need(re.match(r'^Trend-Reversal 120 zu 80 · Tick 1 \(auto\) · Historie 120 Min\.$', s['info'] or '') is not None, 'Hinweis zum Stand falsch: ' + str(s['info']))
        p.screenshot(path=os.path.join(OUT, 'v1921b_02_tr_120_80.png'))
        # ================================================================ D) live
        n0, v0 = s['n'], s['vol']
        p.wait_for_function("tqi.bars.length >= %d" % (n0 + 3), timeout=60000)
        s2 = p.evaluate(ST); R['live'] = [n0, s2['n'], s2['live'], s2['mono'], s2['series']]
        need(s2['n'] >= n0 + 3 and s2['mono'] and s2['vol'] > v0 and abs(s2['series'] - s2['n']) <= 1 and set(s2['sizes']) <= {'trend 120', 'rev 80'}, 'Live entstehen keine neuen Kerzen (oder mit falscher Größe): ' + str([R['live'], s2['sizes']]))
        # ================================================================ E) Footprint
        p.evaluate("tqi.addIndicator('footprint')"); p.wait_for_timeout(600)
        p.evaluate("tqi.chart.timeScale().applyOptions({ barSpacing: 90 }); tqi.chart.timeScale().scrollToRealTime()"); p.wait_for_timeout(1500)
        fp = p.evaluate(FP); R['footprint'] = fp
        need(fp and fp['n'] > 5 and fp['ok'] and fp['rb'] == 2 and fp['cells'] > 50 and 'Trend-Reversal 120 zu 80' in (fp['note'] or ''), 'Footprint der Trend-Reversal-Kerzen falsch: ' + str(fp))
        need(p.evaluate("!tqi.bt.active || !tqi.bt.fpWanted"), 'Die Trade-Historie des normalen Footprints lädt zusätzlich (sollte hier nicht nötig sein)')
        p.mouse.move(700, 880); p.wait_for_timeout(300)
        p.screenshot(path=os.path.join(OUT, 'v1921b_03_footprint.png'))
        # Kerzen schließen an ihrer Schwelle, auch wenn dort kein Trade lag: die Zellen müssen bis zum Hoch und Tief der Kerze
        # reichen (leere Stufen) – sonst schaut dort die Kerze darunter hervor. Geprüft am Zeichner selbst mit einer gestellten
        # Kerze: fällt von 100 auf 60, gehandelt wurde nur zwischen 90 und 100. Der Grund darunter ist schwarz („Kerze darunter“).
        # Mit dem Kennzeichen der Trend-Reversal-Kerzen ist die Kerze bis 60 hell belegt, ohne (Zeitkerzen) nur bis 90.
        cov = p.evaluate("""import('./js/render/footprint.js').then(m => {
          const s = tqi.state.indicators.find(i => i.type === 'footprint').s;
          const run = (full) => { const cv = document.createElement('canvas'); cv.width = 300; cv.height = 400; const ctx = cv.getContext('2d');
            ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, 300, 400);
            const cells = new Map(); for (let r = 45; r <= 50; r++) cells.set(r, [1, 2]);
            const bar = { i: 0, t: 0, o: 100, h: 100, l: 60, c: 60, cells };
            const yOf = (pr) => 380 - (pr - 50) * 6;
            const ok = m.drawFootprint(ctx, { bars: [bar], rb: 2, o: { ...s, stats: false }, full }, { xOf: () => 150, yOf, spacing: 120, hr: 1, vr: 1, W: 300, H: 400, i0: 0, i1: 0, dark: false, bg: '#ffffff' });
            const px = (pr) => { const d = ctx.getImageData(200, Math.round(yOf(pr)), 1, 1).data; return d[0] + d[1] + d[2] > 600; };
            return [ok, px(95), px(80), px(66), px(54)]; };
          return [run(true), run(false)]; })""")
        R['zellen_bis_schwelle'] = cov
        need(cov == [[True, True, True, True, False], [True, True, False, False, False]], 'Footprint: Zellen reichen bei Trend-Reversal-Kerzen nicht bis zur Schwelle (oder bei Zeitkerzen zu weit): ' + str(cov))
        # ================================================================ F) 96 zu 64, eigene Größe, Tick-Größe
        nreq = len(REQ)
        p.click('#tfMore'); p.wait_for_timeout(300)
        R['menue_an'] = p.evaluate("[...document.querySelectorAll('.pop [data-trevk]')].map(x => x.textContent.trim() + (x.classList.contains('on') ? '*' : ''))")
        need(R['menue_an'] == ['120 zu 80*', '96 zu 64', 'Eigene Größe …', 'Tick-Größe: automatisch …', 'Aus (zurück zu Zeitkerzen)', 'Historie: 2 Std. …'], 'Menü im Trend-Reversal-Chart falsch: ' + str(R['menue_an']))
        p.click('.pop [data-trevk="96/64"]'); p.wait_for_function("tqi.chartStore.tf === 'trev:96:64:0:120' && tqi.bars.length > 20", timeout=30000); p.wait_for_timeout(1500)
        s3 = p.evaluate(ST); R['96_64'] = [s3['n'], s3['sizes'], s3['top'], len(REQ) - nreq, s3['stores'], s3['feed']['refs'], s3['par']]
        need(s3['n'] > s2['n'] and set(s3['sizes']) <= {'trend 96', 'rev 64'} and 'TR 96/64*' in s3['top'] and s3['mono'], '96 zu 64: Kerzen falsch: ' + str(R['96_64']))
        need(len(REQ) == nreq and s3['stores'] == ['binance-perp|BTC|trev:96:64:0:120'] and s3['feed']['refs'] == 1, '96 zu 64: Trades wurden neu geladen oder der alte Speicher blieb offen: ' + str(R['96_64']))
        need(s3['par']['back'] == '5m', 'Die Zeiteinheit von vorher ging beim Umstellen verloren: ' + str(s3['par']))
        ANSWER['v'] = '60 zu 40'
        p.click('#tfMore'); p.wait_for_timeout(300); p.click('.pop [data-trevk="own"]'); p.wait_for_function("tqi.chartStore.tf === 'trev:60:40:0:120' && tqi.bars.length > 20", timeout=30000); p.wait_for_timeout(800)
        s4 = p.evaluate(ST); R['eigene'] = [s4['n'], s4['sizes'], s4['top']]
        need(set(s4['sizes']) <= {'trend 60', 'rev 40'} and 'TR 60/40*' in s4['top'] and s4['n'] > s3['n'], 'Eigene Größe 60 zu 40 falsch: ' + str(R['eigene']))
        ANSWER['v'] = '0,5'
        p.click('#tfMore'); p.wait_for_timeout(300); p.click('.pop [data-trevk="tick"]'); p.wait_for_function("tqi.chartStore.tf === 'trev:60:40:0.5:120' && tqi.bars.length > 20", timeout=30000); p.wait_for_timeout(800)
        s5 = p.evaluate(ST); R['tick'] = [s5['n'], s5['sizes'], s5['info'], s5['cp']]
        need(set(s5['sizes']) <= {'trend 30', 'rev 20'} and s5['cp'] == {'trend': 30, 'rev': 20, 'rb': 0.5, 'grid': 10} and 'Tick 0,5 ·' in s5['info'], 'Tick-Größe 0,5 falsch: ' + str(R['tick']))
        ANSWER['v'] = None
        # ================================================================ G) zurück zu Zeitkerzen
        line = p.evaluate("tqi.drawings.addAt('hline', tqi.bars[tqi.bars.length - 1].c + 150).id"); p.wait_for_timeout(300)
        p.click('#replayBtn'); p.wait_for_timeout(300)
        need('Zeitkerzen' in p.evaluate("document.querySelector('.toast')?.textContent || ''") and not p.evaluate("tqi.replay.on"), 'Replay im Trend-Reversal-Chart: kein Hinweis')
        p.click('#tfs [data-tf="15m"]'); chart(p, 100, False); p.wait_for_timeout(1200)
        s6 = p.evaluate("({ tf: tqi.state.tf, par: tqi.state.trev, store: tqi.chartStore.tf, step: tqi.bars[5].t - tqi.bars[4].t, stores: [...tqi.hub.stores.keys()].filter(k => k.includes('trev')), top: [...document.querySelectorAll('#tfs .tb.tf')].map(x => x.textContent.trim() + (x.classList.contains('on') ? '*' : '')), lines: tqi.drawings.items.map(x => x.id), fp: tqi.bt.fpWanted })")
        R['zeitkerzen'] = s6
        need(s6['tf'] == '15m' and s6['par']['on'] is False and s6['store'] == '15m' and s6['step'] == 15 * MIN and s6['stores'] == [] and '15m*' in s6['top'] and not any(x.startswith('TR') for x in s6['top']), 'Zurück zu Zeitkerzen klappt nicht: ' + str(s6))
        need(s6['lines'] == [line] and s6['fp'] is True, 'Linie fehlt nach dem Zurückschalten oder der normale Footprint lädt nicht wieder: ' + str([s6['lines'], s6['fp']]))
        # wieder an (120/80), dann „Aus“ → Zeiteinheit von vorher (15m)
        p.click('#tfMore'); p.wait_for_timeout(300); p.click('.pop [data-trevk="120/80"]'); chart(p, 3, True); p.wait_for_timeout(600)
        need(p.evaluate("tqi.chartStore.tf") == 'trev:120:80:0.5:120' and p.evaluate("tqi.drawings.items.length") == 1, 'Wieder einschalten: Größen oder Linie falsch: ' + str(p.evaluate("tqi.chartStore.tf")))
        ANSWER['v'] = ''
        p.click('#tfMore'); p.wait_for_timeout(300); p.click('.pop [data-trevk="tick"]'); p.wait_for_function("tqi.chartStore.tf === 'trev:120:80:0:120' && tqi.bars.length > 5", timeout=30000)
        ANSWER['v'] = None
        p.click('#tfMore'); p.wait_for_timeout(300); p.click('.pop [data-trevk="off"]'); chart(p, 100, False); p.wait_for_timeout(800)
        need(p.evaluate("[tqi.state.tf, tqi.state.trev.on]") == ['15m', False], '„Aus“ führt nicht zur Zeiteinheit von vorher: ' + str(p.evaluate("[tqi.state.tf, tqi.state.trev.on]")))
        # ================================================================ H) neu laden, Layout
        p.click('#tfMore'); p.wait_for_timeout(300); p.click('.pop [data-trevk="96/64"]'); chart(p, 3, True); p.wait_for_timeout(600)
        p.reload(); chart(p, 3, True); p.wait_for_timeout(1500)
        s7 = p.evaluate(ST); R['neu_geladen'] = [s7['trev'], s7['store'], s7['top'], s7['n']]
        need(s7['trev'] and s7['store'] == 'trev:96:64:0:120' and 'TR 96/64*' in s7['top'], 'Nach dem Neuladen ist der Trend-Reversal-Chart weg: ' + str(R['neu_geladen']))
        lay = p.evaluate("import('./js/layouts.js').then(m => { const it = m.saveLayout('TR Test', m.snapshotLayout('', { 1: tqi.layoutCell() })); return it && it.cells[1] && [it.cells[1].tf, it.cells[1].trev]; })")
        R['layout'] = lay
        need(lay and lay[0] == '1m' and lay[1]['on'] is True and lay[1]['trend'] == 96, 'Layout merkt sich die Trend-Reversal-Kerzen nicht: ' + str(lay))
        p.click('#tfs [data-tf="1h"]'); chart(p, 100, False); p.wait_for_timeout(600)
        url = p.evaluate("import('./js/layouts.js').then(m => m.loadLayout(m.listLayouts().find(x => x.name === 'TR Test')))")
        p.goto(URL.replace('index.html', '') + url); chart(p, 3, True); p.wait_for_timeout(1200)
        need(p.evaluate("tqi.chartStore.tf") == 'trev:96:64:0:120', 'Layout laden stellt die Trend-Reversal-Kerzen nicht wieder her: ' + str(p.evaluate("tqi.chartStore.tf")))
        # ein Layout ohne Trend-Reversal stellt zurück auf seine Zeiteinheit
        p.evaluate("import('./js/layouts.js').then(m => m.saveLayout('Zeit Test', { lay: '', cells: { 1: { base: 'BTC', market: 'binance-perp', tf: '30m', chartType: 'candles', template: 'leer' } }, multi: null }))")
        url = p.evaluate("import('./js/layouts.js').then(m => m.loadLayout(m.listLayouts().find(x => x.name === 'Zeit Test')))")
        p.goto(URL.replace('index.html', '') + url); chart(p, 100, False); p.wait_for_timeout(800)
        need(p.evaluate("[tqi.state.tf, tqi.state.trev.on]") == ['30m', False], 'Ein Layout ohne Trend-Reversal stellt nicht auf seine Zeiteinheit zurück: ' + str(p.evaluate("[tqi.state.tf, tqi.state.trev.on]")))
        # ================================================================ I) Ansicht „Ausführung“: Umschalter in der Titelzeile
        p.goto(URL.replace('index.html', '') + '?multi=ex&b=BTC&m=binance-perp')
        p.wait_for_function("document.querySelectorAll('.mh-cell iframe').length === 2 && [...document.querySelectorAll('.mh-cell iframe')].every(f => { try { return f.contentWindow.tqi && f.contentWindow.tqi.bars.length > 20; } catch (e) { return false; } })", timeout=60000); p.wait_for_timeout(2500)
        KZ = "[...document.querySelectorAll('#exKz [data-kz]')].map(b => b.textContent.trim() + (b.classList.contains('on') ? '*' : ''))"
        CAP = "[document.getElementById('exCapA').textContent, document.getElementById('exCapS').textContent]"
        fpc = [f for f in p.frames if 'slot=27&' in f.url][0]
        R['ex_start'] = [p.evaluate(KZ), p.evaluate(CAP)]
        need(R['ex_start'][0] == ['30 Min.*', 'TR 120/80', 'TR 96/64', 'Vince-Profil'] and R['ex_start'][1][0] == '1 · Delta-Kerzen 30 Min.', 'Ausführung: Umschalter in der Titelzeile fehlt oder falsch: ' + str(R['ex_start']))
        p.click('#exKz [data-kz="120/80"]'); fpc.wait_for_function("tqi.isTrev && tqi.chartStore.isTrev && tqi.bars.length > 3", timeout=40000); p.wait_for_timeout(2500)
        R['ex_tr'] = [p.evaluate(KZ), p.evaluate(CAP), fpc.evaluate("[tqi.chartStore.tf, tqi.state.template, tqi.chart.timeScale().options().barSpacing >= 60]"), fpc.evaluate(FP)]
        need(R['ex_tr'][0] == ['30 Min.', 'TR 120/80*', 'TR 96/64', 'Vince-Profil'] and R['ex_tr'][1][0] == '1 · Delta-Kerzen TR 120/80' and R['ex_tr'][2] == ['trev:120:80:0:120', 'ex', True], 'Ausführung: TR 120/80 über die Titelzeile klappt nicht: ' + str(R['ex_tr'][:3]))
        need(R['ex_tr'][3] and R['ex_tr'][3]['n'] > 2 and R['ex_tr'][3]['ok'], 'Ausführung: Footprint der Trend-Reversal-Kerzen fehlt: ' + str(R['ex_tr'][3]))
        fpc.wait_for_function("tqi.chartStore.feed.state === 'done'", timeout=90000); p.wait_for_timeout(1500)
        p.screenshot(path=os.path.join(OUT, 'v1921b_04_ausfuehrung_tr.png'))
        p.click('#exKz [data-kz="vince"]'); p.wait_for_timeout(1500)
        R['ex_vince'] = [p.evaluate(KZ), p.evaluate(CAP), fpc.evaluate(FP)]
        need(R['ex_vince'][0] == ['30 Min.', 'TR 120/80*', 'TR 96/64', 'Vince-Profil*'] and R['ex_vince'][1] == ['1 · Footprint-Profile TR 120/80', 'als Profile, Werte in US-Dollar, POC je Kerze (wie WEB3 Vince)'] and R['ex_vince'][2]['vince'] is True, 'Ausführung: „Vince-Profil“ klappt nicht: ' + str(R['ex_vince']))
        p.screenshot(path=os.path.join(OUT, 'v1921b_04b_ausfuehrung_vince.png'))
        p.click('#exKz [data-kz="96/64"]'); fpc.wait_for_function("tqi.chartStore.tf === 'trev:96:64:0:120' && tqi.bars.length > 3", timeout=40000); p.wait_for_timeout(1200)
        need(p.evaluate(KZ) == ['30 Min.', 'TR 120/80', 'TR 96/64*', 'Vince-Profil*'], 'Ausführung: TR 96/64 klappt nicht: ' + str(p.evaluate(KZ)))
        p.click('#exKz [data-kz="tf"]'); fpc.wait_for_function("!tqi.isTrev && !tqi.chartStore.isTrev && tqi.state.tf === '30m' && tqi.bars.length > 50", timeout=40000); p.wait_for_timeout(1500)
        p.click('#exKz [data-kz="vince"]'); p.wait_for_timeout(1200)
        R['ex_zurueck'] = [p.evaluate(KZ), p.evaluate(CAP), fpc.evaluate("tqi.state.indicators.find(i => i.type === 'footprint').s.vince")]
        need(R['ex_zurueck'][0] == ['30 Min.*', 'TR 120/80', 'TR 96/64', 'Vince-Profil'] and R['ex_zurueck'][1][0] == '1 · Delta-Kerzen 30 Min.' and R['ex_zurueck'][2] is False, 'Ausführung: zurück zu den Delta-Kerzen 30 Min. klappt nicht: ' + str(R['ex_zurueck']))
        ctx.close()

        # ================================================================ J) Handy
        ctx = context({'tqi-charts:v1': MAIN}, 390, 844, True)
        m = page(ctx, 'handy'); chart(m, 100, False); m.wait_for_timeout(1000)
        m.evaluate("tqi.ui.openMobileSymTf()"); m.wait_for_timeout(400)
        R['handy_menue'] = m.evaluate("[...document.querySelectorAll('#modal [data-trevk]')].map(x => x.textContent.trim())")
        need(R['handy_menue'] == ['120 zu 80', '96 zu 64', 'Eigene Größe …'], 'Handy: Auswahl Trend-Reversal fehlt: ' + str(R['handy_menue']))
        m.tap('#modal [data-trevk="120/80"]'); chart(m, 3, True); m.wait_for_timeout(2500)
        R['handy'] = m.evaluate("[tqi.chartStore.tf, (document.querySelector('#mbSym > span:last-child') || {}).textContent, tqi.bars.length > 3]")
        need(R['handy'] == ['trev:120:80:0:120', 'TR 120/80', True], 'Handy: Trend-Reversal-Chart falsch: ' + str(R['handy']))
        m.screenshot(path=os.path.join(OUT, 'v1921b_05_handy.png'))
        ctx.close()
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]
    R['probleme'] = bad
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str)[:9000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
