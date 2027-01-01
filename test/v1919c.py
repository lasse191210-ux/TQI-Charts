# Tests für Version 1.9.19, Teil 3: SFP und MSB nach dem Framework von WEB3 Vince, auf einer anderen Zeiteinheit als der Chart.
#  A) 30-Min.-Chart: SFP aus der 1-Std.-Kerze, MSB aus der 5-Min.-Kerze (erster Bruch nach einem SFP). Listen gegen eine eigene
#     Nachrechnung auf den Kerzen der Börse, Marken und Linien im Chart, Legende.
#  B) Andere Zeiteinheiten: 5 und 15 Min. (1 Std. + 5 Min.), 1 Std. (4 Std. + 30 Min.), 4 Std. (12 Std. + 1 Std.), 1 Tag (Chart + 1 Std.).
#  C) Einstellungen: alle Brüche, alte Regel (Swing), feste Zeiteinheit, SFP wie der Chart, Swing-Stärke, „klar zurückschließen“.
#  D) Einstellungs-Fenster: neue Felder, Felder der alten Regel nur dort aktiv.
#  E) Replay: nichts aus der Zukunft.
#  F) Alter gespeicherter Stand bekommt die neuen Vorgaben, eigene Werte bleiben; Neuladen.
#  G) Vorlage „Level-Übersicht“ am PC und am Handy (Bilder zum Zeigen).
# Aufruf: python3 test/v1919c.py  → Screenshots in test/out/v1919c_*.png
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, route_handler
from v16 import FAKE_WS, LAST
import v193b
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1}


def preset(main):
    return "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); localStorage.setItem('tqi-charts:v1', %s); }" % json.dumps(json.dumps(main))


# Eigene Nachrechnung in der Seite: die hohe Zeiteinheit kommt hier von der Börse (nicht aus den Chart-Kerzen gebildet),
# die Liste des Indikators muss trotzdem dieselbe sein. Rückgabe: was der Indikator zeigt und was herauskommen muss.
CHECK = r"""async (opt) => {
  const L = await import('./js/calc/levels.js'), U = await import('./js/util.js'), I = await import('./js/indicators.js');
  const a = tqi, mk = a.state.market, base = a.state.base, tf = a.state.tf, cms = U.tfMs(tf);
  const sS = a.state.indicators.find(x => x.type === 'sfp').s, mS = a.state.indicators.find(x => x.type === 'msb').s;
  const pair = I.smPair(tf);
  const ht = sS.tf === 'auto' ? pair[0] : sS.tf === 'chart' ? tf : sS.tf, lt = mS.tf === 'auto' ? pair[1] : mS.tf === 'chart' ? tf : mS.tf;
  const hms = U.tfMs(ht), lms = U.tfMs(lt);
  const hs = a.hub.store(mk, base, ht); if (!hs.bars.length) await hs.loadLatest(1500);
  const ls = a.hub.store(mk, base, lt); if (!ls.bars.length) await ls.loadLatest(1500);
  // ab hier ohne Pause: Stand des Charts und Nachrechnung gehören zum selben Augenblick
  a.recompute(true);
  const bars = a.bars, sD = a.data.get('sf1'), mD = a.data.get('ms1'), sc = a.overlay.scene;
  const t0 = bars[0].t, tEnd = bars[bars.length - 1].t + cms;
  // hohe Kerzen der Börse, soweit sie ganz im Chart liegen; die laufende zählt nicht
  const H = hs.bars.filter(b => b.t >= t0 && b.t + hms <= tEnd + (hms > cms ? hms : 0));
  const agg = hms > cms ? L.aggBars(bars, hms) : null;
  if (agg && agg.length && agg[0].t !== bars[0].t) agg.shift();
  let aggSame = null;
  if (agg) {
    const byT = new Map(hs.bars.map(b => [b.t, b])); let n = 0, bad = 0;
    for (const b of agg.slice(0, -1)) { const x = byT.get(b.t); if (!x) continue; n++; if (x.o !== b.o || x.h !== b.h || x.l !== b.l || x.c !== b.c) bad++; }
    aggSame = [n, bad];
  }
  const sOpt = { strength: sS.strength, minDist: sS.minDist, maxSwings: sS.maxSwings, margin: sS.margin };
  // SFP: gerechnet auf den Kerzen, die der Indikator nimmt (aus dem Chart gebildet bzw. Chart bzw. nachgeladen)
  const hBars = hms === cms ? bars : agg || hs.bars;
  const sExp = L.sfp(hBars, sOpt).filter(x => x.t + hms > t0);
  const inWin = (i, t, ms) => i >= 0 && i < bars.length && (ms >= cms ? bars[i].t >= t && bars[i].t < t + ms : bars[i].t <= t && t < bars[i].t + cms);
  const sfpOk = sD.list.length === sExp.length && sD.list.every((x, k) => { const e = sExp[k], src = hms === cms ? x.t : x.srcT;
    return src === e.t && x.type === e.type && x.price === e.price && x.ext === e.ext && inWin(x.i, e.t, hms)
      && (hms <= cms || (e.type === 'bear' ? bars[x.i].h === e.ext : bars[x.i].l === e.ext)); });
  // MSB
  const lBars = lms === cms ? bars : (lms > cms && lms <= 864e5 && lms % cms === 0 ? (() => { const g = L.aggBars(bars, lms); if (g.length && g[0].t !== bars[0].t) g.shift(); return g; })() : ls.bars);
  let mExp;
  if (mS.mode === 'swing') mExp = L.msb(lBars, { strength: mS.strength, wick: mS.wick });
  else if (mS.mode === 'all') mExp = L.msbVince(lBars, { margin: mS.margin });
  else mExp = L.msbAfterSfp(L.sfp(hBars, sOpt), hms, lBars, lms, { margin: mS.margin });
  mExp = mExp.filter(x => x.t + lms > t0);
  const shown = mD.list.filter(x => x.kind !== 'bos' || mS.bos);
  const msbOk = mD.list.length === mExp.length && mD.list.every((x, k) => { const e = mExp[k], src = lms === cms ? x.t : x.srcT;
    return src === e.t && x.type === e.type && x.price === e.price && inWin(x.i, e.t, lms) && x.swingI <= x.i; });
  const sT = new Set(sExp.map(x => x.t));
  const tagS = hms === cms ? 'sfp' : 'sfp ' + ht, tagM = lms === cms ? 'MSB' : 'MSB ' + lt;
  const lvM = sc.levels.filter(l => l.uid === 'ms1'), lvS = sc.levels.filter(l => l.uid === 'sf1');
  return {
    tf, ht, lt, legend: [...document.querySelectorAll('#legend .lg-title')].map(e => e.textContent),
    aggSame, sfp: [sD.list.length, sExp.length, sfpOk], msb: [mD.list.length, mExp.length, msbOk],
    marks: [sc.marks.filter(m => m.text === tagS).length, sc.marks.filter(m => m.text === tagM || m.text === tagM.replace('MSB', 'BOS')).length, sc.marks.filter(m => /^(sfp|MSB|BOS)/.test(m.text || '')).length],
    lines: [lvS.length, lvM.length, lvM.every(l => l.from < l.to), lvS.every(l => l.from <= l.to)],
    shown: shown.length,
    // jeder Einstieg gehört zu einem gezeigten SFP und liegt zwischen dessen Schluss und zwei hohen Kerzen danach
    entry: mS.mode === 'entry' || !mS.mode ? mD.list.every(x => sT.has(x.sfpT) && (lms === cms ? x.t : x.srcT) >= x.sfpT + hms - lms && (lms === cms ? x.t : x.srcT) <= x.sfpT + 3 * hms) : null,
    lowFrom: ls.bars.length ? [ls.bars.length, Math.round((bars[bars.length - 1].t - ls.bars[0].t) / 864e5 * 10) / 10, ls.bars[0].t <= Math.max(t0, Date.now() - 6000 * lms) + lms] : null,
    last: mD.list.slice(-1).map(x => ({ i: x.i, type: x.type, price: x.price, swingI: x.swingI, n: bars.length }))[0] || null,
  };
}"""


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    def need(ok, msg):
        if not ok: bad.append(msg)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        def context(main, mobile=False, w=1500, h=900):
            kw = dict(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True) if mobile else dict(viewport={'width': w, 'height': h})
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
        ready = lambda p: (p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=30000), p.wait_for_timeout(2500))
        inds = [{'uid': 'sf1', 'type': 'sfp', 'visible': True, 's': {}}, {'uid': 'ms1', 'type': 'msb', 'visible': True, 's': {}}]
        plain = {**V, 'template': 'leer', 'theme': 'light', 'tf': '30m', 'rightOpen': False, 'market': 'binance-perp', 'base': 'BTC', 'symMem': False, 'watchlist': ['BTC', 'ETH'], 'tabsOn': False, 'indicators': inds, 'fpAuto': False}
        upd = lambda p, uid, s: (p.evaluate("([u, s]) => tqi.updateIndicator(u, { ...tqi.state.indicators.find(x => x.uid === u).s, ...s })", [uid, s]), p.wait_for_timeout(1800))
        def check(p, tag, ht, lt, legend, min_sfp=1):
            r = p.evaluate(CHECK, {}); R[tag] = r
            need(r['ht'] == ht and r['lt'] == lt, f"{tag}: Zeiteinheiten {r['ht']} / {r['lt']}, erwartet {ht} / {lt}")
            need(r['legend'] == legend, f"{tag}: Legende {r['legend']}, erwartet {legend}")
            need(r['aggSame'] is None or (r['aggSame'][0] > 20 and r['aggSame'][1] == 0), f"{tag}: aus dem Chart gebildete Kerzen weichen von denen der Börse ab: {r['aggSame']}")
            need(r['sfp'][2] and r['sfp'][0] >= min_sfp, f"{tag}: SFP-Liste weicht von der Nachrechnung ab oder ist leer: {r['sfp']}")
            need(r['msb'][2], f"{tag}: MSB-Liste weicht von der Nachrechnung ab: {r['msb']}")
            need(r['marks'][0] == r['sfp'][0] and r['marks'][1] == r['shown'] and r['marks'][2] == r['sfp'][0] + r['shown'], f"{tag}: Marken im Chart {r['marks']}, Listen {r['sfp'][0]} / {r['shown']}")
            need(r['lines'][0] == r['sfp'][0] and r['lines'][1] == r['shown'] and r['lines'][2] and r['lines'][3], f"{tag}: Linien im Chart {r['lines']}")
            need(r['entry'] in (None, True), f"{tag}: ein Einstieg gehört zu keinem gezeigten SFP oder liegt zu spät")
            return r
        def set_tf(p, tf):
            p.evaluate(f"tqi.setTf('{tf}')"); p.wait_for_function(f"tqi.state.tf === '{tf}' && tqi.bars.length > 50", timeout=30000); p.wait_for_timeout(3000)

        # =================================================================== A) 30-Min.-Chart
        c = context(plain)
        p = page_of(c, 'pc'); ready(p)
        R['version'] = p.evaluate("import('./js/config.js').then(m => m.APP.version)")
        need(tuple(int(x) for x in R['version'].split('.')) >= (1, 9, 19), 'Version: ' + str(R['version']))
        R['pairs'] = p.evaluate("import('./js/indicators.js').then(m => ['1m', '5m', '15m', '30m', '1h', '2h', '4h', '12h', '1D', '1W'].map(t => m.smPair(t).join('+')))")
        need(R['pairs'] == ['1h+5m', '1h+5m', '1h+5m', '1h+5m', '4h+30m', '4h+30m', '12h+1h', '12h+1h', '1D+1h', '1W+1h'], 'Paare je Chart: ' + str(R['pairs']))
        R['vorgaben'] = p.evaluate("tqi.state.indicators.map(x => [x.type, x.s.tf, x.s.mode ?? null, x.s.margin, x.s.strength])")
        need(R['vorgaben'] == [['sfp', 'auto', None, 0.05, 5], ['msb', 'auto', 'entry', 0.05, 5]], 'Vorgaben: ' + str(R['vorgaben']))
        a = check(p, 'A_30m', '1h', '5m', ['SFP 5 · 1h (auto)', 'MSB 5m (auto) · nach SFP'], 3)
        need(a['lowFrom'] and a['lowFrom'][2] and a['lowFrom'][0] > 3000, 'A: 5-Min.-Kerzen reichen nicht weit genug zurück: ' + str(a['lowFrom']))
        need(a['msb'][0] >= 1, 'A: kein Einstieg „SFP + MSB“ in den Testdaten (für den Test zu wenig): ' + str(a['msb']))
        p.mouse.move(700, 880); p.wait_for_timeout(300); p.screenshot(path=os.path.join(OUT, 'v1919c_01_30m.png'))

        # =================================================================== C) Einstellungen (am 30-Min.-Chart)
        upd(p, 'ms1', {'mode': 'all'})
        r = check(p, 'C_alle', '1h', '5m', ['SFP 5 · 1h (auto)', 'MSB 5m (auto) · alle'], 3)
        need(r['msb'][0] > 5 * max(1, a['msb'][0]) and r['msb'][0] > 100, 'C: „Alle Brüche“ zeigt kaum mehr als die Einstiege: ' + str(r['msb']))
        p.screenshot(path=os.path.join(OUT, 'v1919c_02_30m_alle_brueche.png'))
        upd(p, 'ms1', {'mode': 'swing', 'tf': 'chart'})
        r = check(p, 'C_swing', '1h', '30m', ['SFP 5 · 1h (auto)', 'MSB 5'], 3)
        need(r['msb'][0] > 10, 'C: alte Regel zeigt zu wenig: ' + str(r['msb']))
        upd(p, 'ms1', {'bos': True, 'tf': 'auto'})
        r = check(p, 'C_swing_auto', '1h', '5m', ['SFP 5 · 1h (auto)', 'MSB 5 + BOS · 5m (auto)'], 3)
        need(R['C_swing_auto']['shown'] == r['msb'][0] > 50, 'C: alte Regel auf 5 Min. mit BOS: ' + str(r['msb']))
        upd(p, 'ms1', {'mode': 'entry', 'tf': '15m', 'bos': False})
        p.wait_for_function("tqi.hub.stores.get('binance-perp|BTC|15m')?.bars.length > 100", timeout=30000); p.wait_for_timeout(800)
        check(p, 'C_15m', '1h', '15m', ['SFP 5 · 1h (auto)', 'MSB 15m · nach SFP'], 3)
        # SFP wie der Chart: der MSB richtet sich nach dem SFP-Indikator
        upd(p, 'ms1', {'tf': 'auto'}); upd(p, 'sf1', {'tf': 'chart'})
        r = check(p, 'C_sfp_chart', '30m', '5m', ['SFP 5', 'MSB 5m (auto) · nach SFP'], 3)
        upd(p, 'sf1', {'tf': 'auto', 'strength': 1})
        r1 = check(p, 'C_staerke1', '1h', '5m', ['SFP 1 · 1h (auto)', 'MSB 5m (auto) · nach SFP'], 10)
        need(r1['sfp'][0] > 2 * a['sfp'][0] and r1['msb'][0] > a['msb'][0], f"C: Swing aus drei Kerzen bringt nicht mehr SFPs / Einstiege: {r1['sfp']} {r1['msb']} gegen {a['sfp']} {a['msb']}")
        p.screenshot(path=os.path.join(OUT, 'v1919c_03_30m_swing_aus_drei_kerzen.png'))
        upd(p, 'sf1', {'margin': 0})
        r0 = check(p, 'C_ohne_abstand', '1h', '5m', ['SFP 1 · 1h (auto)', 'MSB 5m (auto) · nach SFP'], 10)
        need(r0['sfp'][0] >= r1['sfp'][0], 'C: ohne „klar zurückschließen“ dürfen es nicht weniger SFPs sein')
        upd(p, 'sf1', {'margin': 0.05, 'strength': 5})

        # =================================================================== D) Einstellungs-Fenster
        p.evaluate("tqi.ui.openIndicatorSettings('ms1')"); p.wait_for_selector('select[data-k="mode"]'); p.wait_for_timeout(300)
        dlg = "(() => { const q = (k) => document.querySelector(`[data-k=\"${k}\"]`); return { modes: [...q('mode').options].map(o => o.value), tfs: [...q('tf').options].map(o => o.value), mode: q('mode').value, tf: q('tf').value, off: ['margin', 'strength', 'wick', 'bos'].map(k => q(k).disabled) }; })()"
        R['fenster'] = p.evaluate(dlg)
        need(R['fenster'] == {'modes': ['entry', 'all', 'swing'], 'tfs': ['auto', 'chart', '5m', '15m', '30m', '1h', '4h', '12h', '1D'], 'mode': 'entry', 'tf': 'auto', 'off': [False, True, True, True]}, 'Einstellungs-Fenster MSB: ' + str(R['fenster']))
        p.screenshot(path=os.path.join(OUT, 'v1919c_04_einstellungen_msb.png'))
        p.select_option('select[data-k="mode"]', 'swing'); p.wait_for_timeout(400)
        R['fenster_swing'] = p.evaluate(dlg)['off']
        need(R['fenster_swing'] == [True, False, False, False], 'Einstellungs-Fenster MSB, alte Regel: ' + str(R['fenster_swing']))
        p.select_option('select[data-k="mode"]', 'entry'); p.wait_for_timeout(300); p.keyboard.press('Escape'); p.wait_for_timeout(300)
        upd(p, 'ms1', {'mode': 'entry', 'tf': 'auto'})
        p.evaluate("tqi.ui.openIndicatorSettings('sf1')"); p.wait_for_selector('select[data-k="tf"]'); p.wait_for_timeout(300)
        R['fenster_sfp'] = p.evaluate("[...document.querySelectorAll('.f-row label')].map(e => e.textContent).slice(0, 4)")
        need(R['fenster_sfp'][0] == 'Zeiteinheit des SFP' and any('Klar zurückschließen' in x for x in R['fenster_sfp']), 'Einstellungs-Fenster SFP: ' + str(R['fenster_sfp']))
        p.screenshot(path=os.path.join(OUT, 'v1919c_05_einstellungen_sfp.png'))
        p.keyboard.press('Escape'); p.wait_for_timeout(300)

        # =================================================================== E) Replay: nichts aus der Zukunft
        n_full = p.evaluate("tqi.bars.length")
        rp = p.evaluate("""async () => { const a = tqi, sleep = (ms) => new Promise(r => setTimeout(r, ms));
          a.replay.start(a.bars[a.bars.length - 400].t); await sleep(1500);
          const cut = a.replay.cut, H = 3600e3, M5 = 300e3;
          const out = { on: !!a.replay.on, n: a.bars.length, cut, s: a.data.get('sf1').list.map(x => [x.srcT, x.type, x.price]), m: a.data.get('ms1').list.map(x => [x.srcT, x.type, x.price]) };
          out.sLate = out.s.filter(x => x[0] + H > cut).length; out.mLate = out.m.filter(x => x[0] + M5 > cut).length;
          a.replay.exit(); await sleep(1200); a.recompute(true); out.off = !a.replay.on && a.bars.length;
          // voller Chart danach (im Replay wurden ältere 5-Min.-Kerzen nachgeladen: der volle Chart kennt sie jetzt auch)
          out.fs = a.data.get('sf1').list.map(x => [x.srcT, x.type, x.price]); out.fm = a.data.get('ms1').list.map(x => [x.srcT, x.type, x.price]); return out; }""")
        R['replay'] = {k: rp[k] for k in ('on', 'n', 'sLate', 'mLate', 'off')} | {'sfp': len(rp['s']), 'msb': len(rp['m']), 'voll': [len(rp['fs']), len(rp['fm'])]}
        H, M5 = 3600e3, 300e3
        need(rp['on'] and rp['n'] < n_full and rp['sLate'] == 0 and rp['mLate'] == 0, 'Replay zeigt ein SFP oder einen MSB, dessen Kerze noch nicht geschlossen ist: ' + str(R['replay']))
        # was im Replay zu sehen ist, ist genau der Teil der vollen Liste bis dahin (die letzte Kerze vor dem Schnitt zählt als laufend)
        exp_s = [x for x in rp['fs'] if x[0] + 2 * H <= rp['cut']]; exp_m = [x for x in rp['fm'] if x[0] + 2 * M5 <= rp['cut']]
        need(len(exp_s) > 5 and all(x in rp['s'] for x in exp_s) and all(x in rp['fs'] for x in rp['s']), f"Replay: SFP-Liste passt nicht zum vollen Chart ({len(rp['s'])} / {len(exp_s)})")
        need(len(exp_m) > 1 and all(x in rp['m'] for x in exp_m) and all(x in rp['fm'] for x in rp['m']), f"Replay: MSB-Liste passt nicht zum vollen Chart ({len(rp['m'])} / {len(exp_m)})")
        need(rp['off'] == n_full, 'Replay beendet: Chart nicht wieder vollständig')

        # =================================================================== B) andere Zeiteinheiten
        for tf, ht, lt, legend, nmin in [('5m', '1h', '5m', ['SFP 5 · 1h (auto)', 'MSB (auto) · nach SFP'], 1), ('15m', '1h', '5m', ['SFP 5 · 1h (auto)', 'MSB 5m (auto) · nach SFP'], 1),
                                         ('1h', '4h', '30m', ['SFP 5 · 4h (auto)', 'MSB 30m (auto) · nach SFP'], 1), ('4h', '12h', '1h', ['SFP 5 · 12h (auto)', 'MSB 1h (auto) · nach SFP'], 0),
                                         ('1D', '1D', '1h', ['SFP 5 (auto)', 'MSB 1h (auto) · nach SFP'], 0)]:
            set_tf(p, tf)
            if lt != tf: p.wait_for_function(f"tqi.hub.stores.get('binance-perp|BTC|{lt}')?.bars.length > 100", timeout=30000); p.wait_for_timeout(800)
            check(p, 'B_' + tf, ht, lt, legend, nmin)
            p.mouse.move(700, 880); p.wait_for_timeout(200); p.screenshot(path=os.path.join(OUT, f'v1919c_06_{tf}.png'))
        c.close()

        # =================================================================== F) alter gespeicherter Stand
        old = {**plain, 'indicators': [{'uid': 'sf1', 'type': 'sfp', 'visible': True, 's': {'strength': 7, 'minDist': 0, 'maxSwings': 5, 'lines': True}},
                                       {'uid': 'ms1', 'type': 'msb', 'visible': True, 's': {'strength': 4, 'wick': False, 'bos': True, 'lines': True}}]}
        c = context(old)
        p = page_of(c, 'alt'); ready(p)
        R['alt'] = p.evaluate("tqi.state.indicators.map(x => [x.type, x.s.tf, x.s.mode ?? null, x.s.margin, x.s.strength, x.s.bos ?? null])")
        need(R['alt'] == [['sfp', 'auto', None, 0.05, 7, None], ['msb', 'auto', 'entry', 0.05, 4, True]], 'Alter Stand: ' + str(R['alt']))
        check(p, 'F_alt', '1h', '5m', ['SFP 7 · 1h (auto)', 'MSB 5m (auto) · nach SFP'], 1)
        upd(p, 'ms1', {'tf': '15m'}); p.wait_for_timeout(600)
        p.reload(); ready(p)
        p.wait_for_function("tqi.hub.stores.get('binance-perp|BTC|15m')?.bars.length > 100", timeout=30000); p.wait_for_timeout(800)
        check(p, 'F_neu_geladen', '1h', '15m', ['SFP 7 · 1h (auto)', 'MSB 15m · nach SFP'], 1)
        c.close()

        # =================================================================== G) Vorlage „Level-Übersicht“: PC und Handy
        lv = {**V, 'theme': 'light', 'rightOpen': False, 'market': 'binance-perp', 'base': 'BTC', 'symMem': False, 'tabsOn': False, 'template': 'lvl', 'tf': '30m'}
        c = context(lv, w=1600, h=900)
        p = page_of(c, 'lvl'); p.wait_for_function("window.tqi && tqi.bars.length > 100 && tqi.state.template === 'lvl'", timeout=30000); p.wait_for_timeout(3500)
        p.wait_for_function("tqi.hub.stores.get('binance-perp|BTC|5m')?.bars.length > 100", timeout=30000); p.wait_for_timeout(1200)
        R['lvl'] = p.evaluate("(() => { const sc = tqi.overlay.scene; return { inds: tqi.state.indicators.map(x => x.type), legend: [...document.querySelectorAll('#legend .lg-title')].map(e => e.textContent).filter(t => /^(SFP|MSB)/.test(t)), sfp: sc.marks.filter(m => m.text === 'sfp 1h').length, msb: sc.marks.filter(m => m.text === 'MSB 5m').length }; })()")
        need(R['lvl']['inds'] == ['tvwap', 'pvwap', 'sfp', 'msb'] and R['lvl']['legend'] == ['SFP 5 · 1h (auto)', 'MSB 5m (auto) · nach SFP'] and R['lvl']['sfp'] > 0, 'Level-Übersicht: ' + str(R['lvl']))
        p.mouse.move(800, 885); p.wait_for_timeout(300); p.screenshot(path=os.path.join(OUT, 'v1919c_07_level_uebersicht_pc.png'))
        c.close()
        c = context(lv, mobile=True)
        m = page_of(c, 'handy'); m.wait_for_function("window.tqi && tqi.bars.length > 100 && tqi.state.template === 'lvl'", timeout=30000); m.wait_for_timeout(3500)
        m.wait_for_function("tqi.hub.stores.get('binance-perp|BTC|5m')?.bars.length > 100", timeout=30000); m.wait_for_timeout(1200)
        R['handy'] = m.evaluate("(() => { const sc = tqi.overlay.scene; return { sfp: sc.marks.filter(m => m.text === 'sfp 1h').length, msb: sc.marks.filter(m => m.text === 'MSB 5m').length }; })()")
        need(R['handy']['sfp'] > 0, 'Handy: keine SFP-Marken: ' + str(R['handy']))
        m.screenshot(path=os.path.join(OUT, 'v1919c_08_level_uebersicht_handy.png'))
        c.close()
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]; R['probleme'] = bad
    brief = {k: v for k, v in R.items() if not isinstance(v, dict) or k in ("replay", "lvl", "handy", "fenster")} | {k: {"sfp": v["sfp"], "msb": v["msb"], "agg": v["aggSame"], "low": v["lowFrom"]} for k, v in R.items() if isinstance(v, dict) and "sfp" in v and "msb" in v and isinstance(v["sfp"], list)}
    print(json.dumps(brief, ensure_ascii=False, default=str)[:6000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
