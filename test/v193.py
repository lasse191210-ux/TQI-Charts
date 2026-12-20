# Tests für Version 1.9.3: Zeitbasierte VWAPs W / M / Q / Y mit Box der Vorperiode (wie WEB3 Vince) und früheren Perioden als Linien.
# Prüft: Migration (kommt hinter die vorhandenen VWAPs), Werte gegen eigene Rechnung in Python, Projektion auf die Chart-Kerzen,
# Boxen (immer die Periode davor), frühere Quartale ab Jahr X, Zeiteinheiten 5m bis 1D, hell/dunkel.
# Aufruf: python3 test/v193.py  → Screenshots in test/out/v193_*.png
import json, os, sys, datetime
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, series, MIN, HOUR, DAY
from v16 import ctx_for
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'  # wie die Webseite (127.0.0.1 = lokales Terminal mit ATAS)


def pstart(t, kind):
    d = datetime.datetime.fromtimestamp(t / 1000, datetime.timezone.utc)
    if kind == 'week':
        x = datetime.datetime(d.year, d.month, d.day, tzinfo=datetime.timezone.utc) - datetime.timedelta(days=d.weekday())
    elif kind == 'month':
        x = datetime.datetime(d.year, d.month, 1, tzinfo=datetime.timezone.utc)
    elif kind == 'quarter':
        x = datetime.datetime(d.year, (d.month - 1) // 3 * 3 + 1, 1, tzinfo=datetime.timezone.utc)
    else:
        x = datetime.datetime(d.year, 1, 1, tzinfo=datetime.timezone.utc)
    return int(x.timestamp() * 1000)


def expected(iv, kind):
    """Abgeschlossene Perioden: VWAP und σ (OHLC4, volumengewichtet) aus den simulierten Kerzen – unabhängig von der App gerechnet."""
    T, O, H, L, C, V, _ = series(iv)
    O, H, L, C = (np.round(x, 2) for x in (O, H, L, C)); V = np.round(V, 4)  # wie die Börse sie schickt (2 bzw. 4 Nachkommastellen)
    src = (O + H + L + C) / 4
    keys = np.array([pstart(int(t), kind) for t in T])
    out = {}
    first = keys[0]
    for k in np.unique(keys):
        m = keys == k
        if k == first and T[m][0] > k:  # erste Periode unvollständig → wie in der App weglassen
            continue
        w = V[m]; p = src[m]
        vw = (w * p).sum() / w.sum(); sd = np.sqrt(max(0.0, (w * p * p).sum() / w.sum() - vw * vw))
        out[int(k)] = (vw, sd)
    last = int(keys[-1])
    out.pop(last, None)  # laufende Periode
    return out


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        st = {'template': 'bild', 'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'favLowCorr': 2,
              'theme': 'light', 'tf': '1h', 'rightOpen': False,
              'indicators': [{'uid': 'v1', 'type': 'vwap', 'visible': True, 's': {'period': 'day'}},
                             {'uid': 'r1', 'type': 'rvwap', 'visible': True, 's': {'feed': ''}},
                             {'uid': 'k1', 'type': 'keylevels', 'visible': True, 's': {}}]}
        ctx = ctx_for(browser, st)
        p = ctx.new_page()
        p.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        p.on('pageerror', lambda e: errors.append(f'[pageerror] {e}'))
        p.goto(URL); p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=20000); p.wait_for_timeout(4000)
        # 1) Migration: neuer Indikator steht direkt hinter dem Rolling VWAP, alle vier Perioden an
        R['types'] = p.evaluate('tqi.state.indicators.map(i => i.type)')
        if R['types'][:3] != ['vwap', 'rvwap', 'tvwap']: bad.append('Migration: Reihenfolge ' + str(R['types']))
        uid = p.evaluate("tqi.state.indicators.find(i => i.type === 'tvwap').uid")
        p.evaluate(f"(() => {{ const i = tqi.state.indicators.find(x => x.uid === '{uid}'); tqi.updateIndicator(i.uid, {{...i.s, oldFrom: 2025}}); }})()")
        p.wait_for_function(f"(() => {{ const d = tqi.data.get('{uid}'); return d && d.per && d.per.length >= 4; }})()", timeout=20000)
        p.wait_for_timeout(2500)
        D = p.evaluate(f"""(() => {{
          const d = tqi.data.get('{uid}'); const n = tqi.bars.length;
          return d.per.map(x => ({{ k: x.P.kind, res: tqi.state.tf, prev: x.prev.map(q => [q.start, q.vwap, q.sd]), cur: x.cur,
            lastV: x.vwap[n - 1], lastS: x.sd[n - 1], finite: Array.from(x.vwap).filter(Number.isFinite).length, n,
            breaks: Array.from(x.breaks).reduce((a, b) => a + b, 0) }}));
        }})()""")
        # 2) Werte gegen eigene Rechnung (Monat aus 1h, Quartal und Jahr aus 4h; Woche aus 1h, weil der 1h-Chart gröber ist als 15m)
        RES = {'week': '1h', 'month': '1h', 'quarter': '4h', 'year': '4h'}
        for x in D:
            exp = expected(RES[x['k']], x['k'])
            got = {int(s): (v, sd) for s, v, sd in x['prev']}
            common = sorted(set(exp) & set(got))
            if not common and x['k'] != 'year': bad.append(f"{x['k']}: keine gemeinsamen Perioden (App {len(got)}, Python {len(exp)})")
            err = max([abs(got[k][0] - exp[k][0]) / exp[k][0] for k in common] + [0])
            errs = max([abs(got[k][1] - exp[k][1]) / max(exp[k][1], 1e-9) for k in common] + [0])
            R[x['k']] = dict(perioden_app=len(got), perioden_py=len(exp), gemeinsam=len(common), max_rel_fehler_vwap=err, max_rel_fehler_sd=errs,
                             linie_kerzen=x['finite'], kerzen=x['n'], neue_perioden=x['breaks'],
                             letzter_wert=round(x['lastV'], 2), laufend=round(x['cur']['vwap'], 2) if x['cur'] else None)
            if err > 1e-9 or errs > 1e-6: bad.append(f"{x['k']}: Abweichung {err:.2e} / {errs:.2e}")
            if x['cur'] and abs(x['lastV'] - x['cur']['vwap']) > 1e-6: bad.append(f"{x['k']}: letzte Kerze {x['lastV']} ≠ laufend {x['cur']['vwap']}")
        # 3) Szene: Boxen über jeder Periode mit den Werten der Periode davor, frühere Quartale als Linien ab 2025, Beschriftungen
        S = p.evaluate(f"""(() => {{
          const d = tqi.data.get('{uid}'), sc = tqi.overlay.scene, cols = d.per.map(x => x.col.slice(0, 7).toLowerCase());
          const hexOf = (c) => {{ const m = /rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/.exec(c || ''); return m ? '#' + [m[1], m[2], m[3]].map(v => (+v).toString(16).padStart(2, '0')).join('') : String(c).slice(0, 7).toLowerCase(); }};
          const boxes = sc.boxes.filter(b => cols.includes(hexOf(b.fill)));
          const q = d.per.find(x => x.P.kind === 'quarter'), m = d.per.find(x => x.P.kind === 'month');
          const lastQ = q.prev[q.prev.length - 1];
          const qBox = sc.boxes.find(b => Math.abs(b.top - (lastQ.vwap + lastQ.sd)) < 1e-9 && Math.abs(b.bottom - (lastQ.vwap - lastQ.sd)) < 1e-9);
          const labels = sc.levels.filter(l => l.label).map(l => l.label);
          const lines = sc.lines.filter(l => l.label).map(l => l.label);
          // jede Monats-Box liegt genau in der Periode nach ihren Werten
          let mOk = 0, mN = 0;
          for (const b of sc.boxes) {{
            const k = m.prev.findIndex(pp => Math.abs(b.top - (pp.vwap + pp.sd)) < 1e-9);
            if (k < 0) continue; mN++;
            const nxt = k + 1 < m.prev.length ? m.prev[k + 1].start : (m.cur ? m.cur.start : null);
            if (nxt != null && b.from === nxt) mOk++;
          }}
          return {{ boxes: boxes.length, qBoxFrom: qBox ? qBox.from : null, qCur: q.cur ? q.cur.start : null, mBoxes: mN, mBoxesOk: mOk,
                    oldQ: labels.filter(t => /^Q\\d \\d\\d (VAH|VWAP|VAL)$/.test(t)), pLabels: labels.filter(t => /^p[WMQY] /.test(t)), lines }};
        }})()""")
        R['szene'] = {k: v for k, v in S.items() if k != 'lines'}; R['linien'] = S['lines']
        if S['qBoxFrom'] is None or S['qBoxFrom'] != S['qCur']: bad.append(f"Quartals-Box nicht über dem aktuellen Quartal: {S['qBoxFrom']} vs {S['qCur']}")
        if S['mBoxes'] < 3 or S['mBoxesOk'] != S['mBoxes']: bad.append(f"Monats-Boxen falsch platziert: {S['mBoxesOk']}/{S['mBoxes']}")
        want_old = {f'Q4 25 {n}' for n in ('VAH', 'VWAP', 'VAL')}
        if not want_old <= set(S['oldQ']): bad.append('Frühere Quartale fehlen: ' + str(S['oldQ']))
        if any(t.startswith('Q3 26') for t in S['oldQ']): bad.append('Letztes Quartal doppelt (Box und Linie)')
        for t in ('pW VAH', 'pM VWAP', 'pQ VAL'):
            if t not in S['pLabels']: bad.append('Beschriftung fehlt: ' + t)
        for t in ('W VWAP', 'M VWAP', 'Q VWAP', 'Y VWAP'):
            if t not in S['lines']: bad.append('Linie fehlt: ' + t)
        p.screenshot(path=os.path.join(OUT, 'v193_01_1h_hell.png'))
        # 4) Zeiteinheiten: Woche aus 15m (feiner als Chart), Box über der aktuellen Woche, keine Fehler
        for tf in ('5m', '15m', '4h', '1D'):
            p.evaluate(f"tqi.setTf('{tf}')")
            p.wait_for_function(f"tqi.state.tf === '{tf}' && tqi.bars.length > 50", timeout=20000); p.wait_for_timeout(3500)
            T = p.evaluate(f"""(() => {{ const d = tqi.data.get('{uid}'); const n = tqi.bars.length;
              return d.per.map(x => [x.P.kind, x.prev.length, Number.isFinite(x.vwap[n - 1]), x.cur ? Math.abs(x.vwap[n - 1] - x.cur.vwap) : null]); }})()""")
            R['tf_' + tf] = T
            for k, np_, fin, diff in T:
                if k != 'year' and (np_ < 1 or not fin): bad.append(f'{tf} {k}: keine Box oder kein laufender Wert ({np_}, {fin})')
                if diff is not None and diff > 1e-6: bad.append(f'{tf} {k}: letzter Wert ≠ laufend ({diff})')
            if tf in ('15m', '4h'): p.screenshot(path=os.path.join(OUT, f'v193_02_{tf}_hell.png'))
        # 5) dunkles Design (lokales Terminal), 30m
        p.evaluate("tqi.setState({ theme: 'dark' }, { reload: false })"); p.evaluate("tqi.setTf('30m')")
        p.wait_for_function("tqi.state.tf === '30m' && tqi.bars.length > 50", timeout=20000); p.wait_for_timeout(3500)
        p.screenshot(path=os.path.join(OUT, 'v193_03_30m_dunkel.png'))
        # 6) Einstellungsdialog öffnet
        p.evaluate(f"tqi.ui.openIndicatorSettings('{uid}')"); p.wait_for_timeout(700)
        p.screenshot(path=os.path.join(OUT, 'v193_04_einstellungen.png'))
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]
    R['probleme'] = bad
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str)[:6000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
