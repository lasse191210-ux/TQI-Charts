# Tests für Version 1.9.17: Delta als Balken in den Delta-Kerzen der Ansicht „Ausführung“
#  A) Neue Ansicht: der Footprint steht auf „Delta der Stufe als Balken“ (über alle sichtbaren Kerzen vergleichbar).
#     Gezeichnet werden Balken verschiedener Länge vom linken Rand der Zelle, grau (Kauf) und schwarz (Verkauf);
#     nicht jede Kerze hat einen vollen Balken. Beschriftung der Zelle passt.
#  B) Einstellungen: „Delta-Balken: volle Länge hat“ ist nur bei den Balken bedienbar; „je Kerze“ macht in jeder Kerze
#     den stärksten Balken voll. Wer „volle Farbe“ wählt, bekommt wieder ganze Zellen – und behält sie nach dem Neuladen.
#  C) Umstellung von 1.9.16: der gespeicherte Stand (volle Farbe, weiße Zahlen) wird einmal zu Balken – im Stand der
#     Zelle, in der gemerkten Vorlage des normalen Charts und in der gemeinsamen Liste; ein Footprint in einer anderen
#     Vorlage bleibt, wie er ist. Reihenfolge egal (erst der normale Chart oder erst die Ansicht).
#  D) „4 Charts“ mit Ausführung daneben und Handy: auch dort Balken.
# Aufruf: python3 test/v1917.py  → Screenshots in test/out/v1917_*.png
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, route_handler
import v193b
import v1915b as T
from playwright.sync_api import sync_playwright

URL, ORIGIN = T.URL, T.ORIGIN
GREY, BLACK = '#a3a6af', '#000000'
# schreibt jede gefüllte Fläche mit, solange window.__rec an ist (Farbe, x, y, Breite, Höhe)
HOOK = """(() => { const P = CanvasRenderingContext2D.prototype, orig = P.fillRect; window.__fr = [];
  P.fillRect = function (x, y, w, h) { if (window.__rec) window.__fr.push([String(this.fillStyle), x, y, w, h]); return orig.call(this, x, y, w, h); }; })();"""
FP = "(() => { const st = tqi.state, i = st.indicators.find(x => x.type === 'footprint'); return i ? { uid: i.uid, fill: i.s.fill, scale: i.s.barScale, mode: i.s.mode, own: i.s.txtOwn, imb: [i.s.imbBuyCol, i.s.imbSellCol], exV: st.exV, tpl: st.template } : { exV: st.exV, tpl: st.template }; })()"
SHARED = "(() => { const s = JSON.parse(localStorage.getItem('tqi-charts:tpl-shared') || '{}').ex; return s ? { v: s.v, t: s.t, fill: (s.list.find(x => x.type === 'footprint') || { s: {} }).s.fill, own: (s.list.find(x => x.type === 'footprint') || { s: {} }).s.txtOwn } : null; })()"
# Stand, wie ihn 1.9.16 gespeichert hat: volle Farbe, weiße Zahlen, kein Merker; dazu ein Footprint in der Vorlage des
# normalen Charts (der bleiben muss)
OLD = """(() => {
  const old = (fp) => { fp.s.fill = 'deltaSolid'; fp.s.txtOwn = true; fp.s.txtCol = '#ffffff'; fp.s.imbBuyCol = '#ffffff'; fp.s.imbSellCol = '#ffffff'; delete fp.s.barScale; };
  const sh = JSON.parse(localStorage.getItem('tqi-charts:tpl-shared'));
  for (const i of sh.ex.list) if (i.type === 'footprint') old(i);
  delete sh.ex.v;
  const other = JSON.parse(JSON.stringify(sh.ex.list.find(i => i.type === 'footprint'))); other.uid = 'fpAndere';
  const out = {};
  for (const k of Object.keys(localStorage)) {
    if (!/^tqi-charts:v1(:s\\d+)?$/.test(k)) continue;
    const st = JSON.parse(localStorage.getItem(k)); let n = 0;
    for (const l of [st.template === 'ex' ? st.indicators : null, st.tplState && st.tplState.ex].filter(Boolean)) for (const i of l) if (i.type === 'footprint') { old(i); n++; }
    delete st.exV;
    if (k === 'tqi-charts:v1') { st.indicators = [other]; sh[st.template] = { t: (sh[st.template] && sh[st.template].t) || 1, list: [other], src: 'alt' }; }
    localStorage.setItem(k, JSON.stringify(st)); out[k] = [st.template, n];
  }
  localStorage.setItem('tqi-charts:tpl-shared', JSON.stringify(sh));
  return { out, t: sh.ex.t };
})()"""
# Balken auswerten: Flächen in Grau oder Schwarz mit der Höhe einer Preisstufe, je Kerze (gleiches x) gesammelt
BARS = """(() => {
  const all = (window.__fr || []).filter(r => (r[0] === '%s' || r[0] === '%s') && r[4] > 3 && r[3] >= 1.5);
  const hs = {}; for (const r of all) { const h = Math.round(r[4] * 10) / 10; hs[h] = (hs[h] || 0) + 1; }
  const top = Object.entries(hs).sort((a, b) => b[1] - a[1])[0];
  if (!top) return { n: 0 };
  const H = +top[0], rows = all.filter(r => Math.abs(r[4] - H) < 0.11);
  const by = {}; for (const r of rows) { const x = Math.round(r[1] * 2) / 2; (by[x] = by[x] || []).push(r); }
  const groups = Object.entries(by).filter(([, l]) => l.length >= 4).map(([x, l]) => ({ x: +x, n: l.length, max: Math.max(...l.map(r => r[3])), min: Math.min(...l.map(r => r[3])), grey: l.filter(r => r[0] === '%s').length, black: l.filter(r => r[0] === '%s').length }));
  const inG = rows.filter(r => groups.some(g => g.x === Math.round(r[1] * 2) / 2));
  const ws = [...new Set(inG.map(r => Math.round(r[3])))].sort((a, b) => a - b);
  return { n: inG.length, h: H, groups, widths: ws.length, wmin: ws[0], wmax: ws[ws.length - 1], grey: inG.filter(r => r[0] === '%s').length, black: inG.filter(r => r[0] === '%s').length };
})()""" % (GREY, BLACK, GREY, BLACK, GREY, BLACK)


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    def need(ok, msg):
        if not ok: bad.append(msg)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        def context(items, w=1600, h=900, mobile=False):
            c = browser.new_context(viewport={'width': w, 'height': h}, locale='de-DE', timezone_id='Europe/Berlin', is_mobile=mobile, has_touch=mobile, device_scale_factor=2 if mobile else 1)
            c.add_init_script(T.FAKE_WS); c.add_init_script(HOOK)
            if items: c.add_init_script(T.preset(items))
            c.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), route_handler)
            c.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
            c.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
            c.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), v193b.other)
            return c
        log = lambda tag: (lambda m: errors.append(f'[{tag}] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        def page(c, tag, url, wait=9000):
            p = c.new_page(); p.on('console', log(tag)); p.on('pageerror', lambda e: errors.append(f'[{tag}] {e}'))
            p.goto(url); p.wait_for_timeout(wait)
            return p
        def cell(p, tpl='ex'):
            for f in p.frames:
                try:
                    if f != p.main_frame and f.evaluate("window.tqi && tqi.state.template") == tpl: return f
                except Exception: pass
            return None
        def bars(f, wait=900):
            """Einmal neu zeichnen lassen und die Balken auswerten."""
            f.evaluate("(() => { window.__fr = []; window.__rec = true; tqi.recompute(true); })()")
            f.page.wait_for_timeout(wait)
            f.evaluate("window.__rec = false")
            return f.evaluate(BARS)
        def settings(f, uid):
            """Einstellungen des Footprints öffnen, Reiter „Stil“ (dort steht „Zellen einfärben nach“)."""
            f.evaluate("(u) => tqi.ui.openIndicatorSettings(u)", uid); f.page.wait_for_timeout(350)
            f.click('.tv-tabs [data-tab="style"]'); f.page.wait_for_timeout(250)
        def full(b, tol=0.6):
            return [g for g in b['groups'] if abs(g['max'] - b['wmax']) <= tol]

        # ---------------------------------------------------------------- A) neue Ansicht
        c = context({'tqi-charts:v1': T.MAIN})
        p = page(c, 'A', URL + '?multi=ex&b=BTC&m=binance-perp', 11000)
        A = cell(p)
        need(A is not None, 'A: Zelle der Delta-Kerzen nicht gefunden')
        a = A.evaluate(FP); sh = p.evaluate(SHARED); R['A_stand'] = [a, sh]
        need(a['fill'] == 'deltaBar' and a['scale'] == 'all' and a['mode'] == 'bidask' and a['own'] is False and a['imb'] == ['#131722', '#131722'] and a['exV'] == 1, 'A: Footprint der neuen Ansicht steht nicht auf Balken: ' + str(a))
        need(sh and sh['v'] == 1 and sh['fill'] == 'deltaBar', 'A: gemeinsame Liste der Ausführung falsch: ' + str(sh))
        cap = p.evaluate("document.querySelector('.mh-cell.ex[data-ex=\"fp\"] .mh-cs small')?.textContent || ''")
        need('Delta als Balken' in cap and 'gefärbt' not in cap, 'A: Beschriftung der Zelle: ' + cap)
        b = bars(A); R['A_balken'] = {k: v for k, v in b.items() if k != 'groups'} | {'kerzen': len(b.get('groups', []))}
        need(b['n'] >= 30 and len(b['groups']) >= 3, 'A: zu wenige Balken gezeichnet: ' + str(R['A_balken']))
        need(b['grey'] >= 5 and b['black'] >= 5, 'A: Balken nicht in beiden Farben (Kauf grau, Verkauf schwarz): ' + str(R['A_balken']))
        need(b['widths'] >= 8 and b['wmax'] >= 4 * b['wmin'], 'A: Balken sind nicht verschieden lang: ' + str(R['A_balken']))
        need(len(full(b)) >= 1 and len(full(b)) < len(b['groups']), 'A: bei „alle sichtbaren Kerzen“ darf nicht jede Kerze einen vollen Balken haben: ' + str([round(g['max'], 1) for g in b['groups']]))
        cellw = b['wmax']
        p.screenshot(path=os.path.join(OUT, 'v1917_a_ausfuehrung.png'))

        # ---------------------------------------------------------------- B) Einstellungen
        settings(A, a['uid'])
        opts = A.evaluate("[...document.querySelectorAll('#f_fill option')].map(o => [o.value, o.textContent])")
        need(any(v == 'deltaBar' and 'Balken' in t for v, t in opts), 'B: Auswahl „Delta der Stufe als Balken“ fehlt: ' + str(opts))
        need(A.evaluate("document.querySelector('#f_fill').value") == 'deltaBar' and A.evaluate("document.querySelector('#f_barScale').disabled") is False, 'B: Zeile „volle Länge hat“ ist bei Balken nicht bedienbar')
        A.select_option('#f_barScale', 'bar'); p.wait_for_timeout(500)
        A.click('#fOk'); p.wait_for_timeout(500)
        b2 = bars(A); R['B_je_kerze'] = [round(g['max'], 1) for g in b2['groups']]
        need(A.evaluate(FP)['scale'] == 'bar', 'B: „je Kerze“ nicht gespeichert')
        need(len(b2['groups']) >= 3 and len(full(b2)) == len(b2['groups']) and abs(b2['wmax'] - cellw) < 0.6, 'B: bei „je Kerze“ hat nicht jede Kerze einen vollen Balken: ' + str(R['B_je_kerze']) + ' / Zelle ' + str(cellw))
        settings(A, a['uid'])
        A.select_option('#f_barScale', 'all'); p.wait_for_timeout(300)
        A.select_option('#f_fill', 'deltaSolid'); p.wait_for_timeout(500)
        need(A.evaluate("document.querySelector('#f_barScale').disabled") is True, 'B: Zeile „volle Länge hat“ ist ohne Balken nicht gesperrt')
        A.click('#fOk'); p.wait_for_timeout(700)
        b3 = bars(A); sh3 = p.evaluate(SHARED); R['B_volle_farbe'] = [A.evaluate(FP)['fill'], sh3, b3.get('widths'), b3.get('wmin')]
        need(A.evaluate(FP)['fill'] == 'deltaSolid' and sh3['fill'] == 'deltaSolid' and sh3['v'] == 1, 'B: eigene Wahl „volle Farbe“ nicht gespeichert: ' + str(R['B_volle_farbe']))
        need(b3['n'] >= 30 and b3['widths'] == 1 and abs(b3['wmax'] - cellw) < 0.6, 'B: „volle Farbe“ füllt nicht die ganze Zelle: ' + str(R['B_volle_farbe']))
        p.reload(); p.wait_for_timeout(9000)
        A = cell(p)
        a4 = A.evaluate(FP); R['B_nach_neuladen'] = a4
        need(a4['fill'] == 'deltaSolid' and a4['exV'] == 1 and p.evaluate(SHARED)['fill'] == 'deltaSolid', 'B: eigene Wahl „volle Farbe“ ging beim Neuladen verloren: ' + str(a4))
        # zurück auf Balken (für die weiteren Abschnitte im selben Speicher)
        settings(A, a4['uid'])
        A.select_option('#f_fill', 'deltaBar'); p.wait_for_timeout(400); A.click('#fOk'); p.wait_for_timeout(700)
        need(A.evaluate(FP)['fill'] == 'deltaBar' and bars(A)['widths'] >= 8, 'B: zurück auf Balken geht nicht')
        p.close(); c.close()

        # ---------------------------------------------------------------- C) Umstellung von 1.9.16 (erst der normale Chart)
        # eigener Speicher ohne Änderungen über den Dialog: eine dort geänderte Einstellung gilt mit Absicht für den
        # Footprint jeder Vorlage – hier soll nur die Umstellung wirken
        c = context({'tqi-charts:v1': T.MAIN})
        p = page(c, 'C-vor', URL + '?multi=ex&b=BTC&m=binance-perp', 8000); p.close()
        m = page(c, 'C-vor-chart', URL, 5000); m.evaluate("tqi._save()"); m.wait_for_timeout(300); m.close()   # der normale Chart merkt sich die Vorlage „Ausführung“
        q = c.new_page(); q.goto(ORIGIN + '/sw.js'); q.wait_for_timeout(300)
        o = q.evaluate(OLD); R['C_alt'] = o; t_old = o['t']
        need(o['out'].get('tqi-charts:v1:s27', [None, 0])[1] >= 1 and o['out'].get('tqi-charts:v1', [None, 0])[1] >= 1, 'C: Test-Vorbereitung: Stand der Zelle bzw. gemerkte Vorlage des normalen Charts fehlt: ' + str(o))
        q.close()
        m = page(c, 'C-chart', URL, 7000)
        mm = m.evaluate("(() => { const st = tqi.state, f = st.indicators.find(x => x.type === 'footprint'), e = (st.tplState.ex || []).find(x => x.type === 'footprint'); return { tpl: st.template, exV: st.exV, own: f && [f.s.fill, f.s.txtOwn, f.s.imbBuyCol], ex: e && [e.s.fill, e.s.txtOwn, e.s.imbBuyCol, e.s.imbSellCol] }; })()")
        sh = m.evaluate(SHARED); R['C_chart'] = [mm, sh]
        need(mm['exV'] == 1 and mm['ex'] == ['deltaBar', False, '#131722', '#131722'], 'C: gemerkte Vorlage „Ausführung“ im normalen Chart nicht umgestellt: ' + str(mm))
        need(mm['own'] == ['deltaSolid', True, '#ffffff'], 'C: der Footprint einer anderen Vorlage wurde verändert: ' + str(mm))
        need(sh['v'] == 1 and sh['fill'] == 'deltaBar' and sh['own'] is False and sh['t'] > t_old, 'C: gemeinsame Liste nicht umgestellt: ' + str(sh) + ' / vorher t ' + str(t_old))
        m.close()
        p = page(c, 'C-ex', URL + '?multi=ex&b=BTC&m=binance-perp', 10000)
        A = cell(p); a = A.evaluate(FP); b = bars(A); R['C_zelle'] = [a, b.get('widths')]
        need(a['fill'] == 'deltaBar' and a['own'] is False and a['imb'] == ['#131722', '#131722'] and a['exV'] == 1, 'C: Stand der Zelle nicht umgestellt: ' + str(a))
        need(b['n'] >= 30 and b['widths'] >= 8, 'C: nach der Umstellung keine Balken: ' + str(b.get('widths')))
        p.close()
        # der normale Chart danach noch einmal: sein eigener Footprint ist weiter unverändert
        m = page(c, 'C-chart2', URL, 5000)
        own = m.evaluate("(() => { const f = tqi.state.indicators.find(x => x.type === 'footprint'); return f && [f.s.fill, f.s.txtOwn, f.s.imbBuyCol]; })()"); R['C_chart_danach'] = own
        need(own == ['deltaSolid', True, '#ffffff'], 'C: der Footprint einer anderen Vorlage wurde nachträglich verändert: ' + str(own))
        m.close(); c.close()

        # ---------------------------------------------------------------- C2) Umstellung, erst die Ansicht – und D) „4 Charts“ mit Ausführung
        c = context({'tqi-charts:v1': T.MAIN})
        p = page(c, 'C2-vor', URL + '?multi=ex&b=BTC&m=binance-perp', 8000); p.close()
        q = c.new_page(); q.goto(ORIGIN + '/sw.js'); q.wait_for_timeout(300); o = q.evaluate(OLD)
        q.evaluate("(() => { const m = JSON.parse(localStorage.getItem('tqi-charts:multi') || '{}'); m.mtfEx = true; localStorage.setItem('tqi-charts:multi', JSON.stringify(m)); })()"); q.close()
        p = page(c, 'D-mtf', URL + '?multi=mtf&b=BTC&m=binance-perp', 12000)
        A = cell(p)
        need(A is not None, 'D: in den „4 Charts“ steht die Ausführung nicht daneben')
        if A:
            a = A.evaluate(FP); sh = p.evaluate(SHARED); b = bars(A); R['D_4charts'] = [a, sh, b.get('widths'), len(b.get('groups', []))]
            need(a['fill'] == 'deltaBar' and a['own'] is False and a['exV'] == 1 and sh['v'] == 1 and sh['fill'] == 'deltaBar' and sh['t'] > o['t'], 'D/C2: Umstellung in den „4 Charts“ fehlt: ' + str([a, sh]))
            need(b['n'] >= 10 and b['widths'] >= 4, 'D: in den „4 Charts“ keine Balken: ' + str(R['D_4charts']))
        p.screenshot(path=os.path.join(OUT, 'v1917_d_4charts.png'))
        p.close(); c.close()

        # ---------------------------------------------------------------- D) Handy
        c = context({'tqi-charts:v1': T.MAIN}, 390, 844, True)
        p = page(c, 'D-handy', URL + '?multi=ex&b=BTC&m=binance-perp', 11000)
        A = cell(p)
        a = A.evaluate(FP); b = bars(A); R['D_handy'] = [a['fill'], b.get('widths'), len(b.get('groups', []))]
        need(a['fill'] == 'deltaBar' and b['n'] >= 10 and b['widths'] >= 4, 'D: am Handy keine Balken: ' + str(R['D_handy']))
        p.screenshot(path=os.path.join(OUT, 'v1917_d_handy.png'))
        p.close(); c.close()
        browser.close()
    srv.shutdown()
    R['fehler'] = errors[:12]
    need(not errors, 'Fehler in der Konsole: ' + str(errors[:6]))
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str))
    if bad:
        print('\nFEHLGESCHLAGEN:'); [print(' -', x) for x in bad]; sys.exit(1)
    print('\nOK')


if __name__ == '__main__':
    main()
