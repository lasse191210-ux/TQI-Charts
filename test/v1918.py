# Tests für Version 1.9.18: Workspace – frei angeordnete Fenster (wie MMT)
#  A) Erster Aufruf aus dem Chart (?multi=ws&b=ETH…): Workspace 1 mit Chart, Delta-Kerzen und Heatmap, alle mit ETH,
#     eigene Speicher ab 40, Einzeichnungen des normalen Charts; die Adresse nennt den Workspace.
#  B) Kopplung: Coin in einem Fenster wechseln – die anderen mit demselben Punkt folgen; ein Fenster ohne Kopplung bleibt.
#  C) Fenster hinzufügen (das größte Feld wird geteilt), als Reiter andocken (Maus), an den Rand andocken, Trenner ziehen,
#     groß zeigen (Doppelklick) und zurück, schließen (Speicher des Fensters wird geleert).
#  D) Neu laden: Anordnung, Größen, Kopplung und Coins sind wieder da.
#  E) Workspaces: neuer Workspace (leer, Vorgaben), Vorgabe „4 Zeiteinheiten“ (30m · 1h · 4h · 1D, Einzeichnungen der
#     „4 Charts“), wechseln über die Leiste und Alt + Zahl, umbenennen, duplizieren (eigene Speicher), löschen, einlesen.
#  F) Im Fenster: „4 Charts“ / „Ausführung“ im Vorlagen-Menü führen nicht aus dem Workspace hinaus; der normale Chart hat
#     den Eintrag „Workspace“; die festen Ansichten haben den Knopf dorthin.
#  G) Handy: ein Fenster in voller Größe, oben ein Knopf je Fenster; Menü mit „Fenster hinzufügen“.
# Aufruf: python3 test/v1918.py  → Screenshots in test/out/v1918_*.png
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, route_handler
import v193b
import v1915b as T
from playwright.sync_api import sync_playwright

URL, ORIGIN = T.URL, T.ORIGIN
WS = "JSON.parse(localStorage.getItem('tqi-charts:ws') || 'null')"
# Stand der Seite: Workspace, Felder (Rechtecke der Köpfe), sichtbare Fenster, Leiste
HOST = """(() => { const w = tqiWs.ws, q = (s) => [...document.querySelectorAll(s)];
  const shape = (n) => !n ? null : n.t === 'tabs' ? n.wins.join('+') + (n.wins.length > 1 ? '*' + n.act : '') : n.t + '(' + n.kids.map(shape).join(',') + ')';
  return { id: w.id, name: w.name, shape: shape(w.root), sz: w.root && w.root.sz, max: w.max, draw: w.draw || null, links: w.links,
    wins: Object.fromEntries(Object.entries(w.wins).map(([k, v]) => [k, [v.kind, v.slot || 0, v.link || 0, v.tpl || '', v.tf || '']])),
    heads: q('.ws-head').map(h => { const r = h.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), q('.ws-tab').filter(t => h.contains(t)).map(t => t.querySelector('.ws-tt').textContent)]; }),
    shown: q('.ws-win:not(.off)').map(b => +b.dataset.win).sort((a, b) => a - b), frames: q('.ws-win').length,
    bar: q('#wsList .ws-w').map(b => [b.textContent.trim(), b.classList.contains('on')]), chips: q('.ws-chip').map(c => c.textContent.trim()),
    empty: document.getElementById('wsDesk').classList.contains('empty'), url: location.search, title: document.title }; })()"""
CELL = "(() => { const st = tqi.state; return { base: st.base, market: st.market, tf: st.tf, tpl: st.template, ct: st.chartType, key: tqi.drawings._key, cls: document.body.className.split(' ').filter(x => /^(embed|ex-)/.test(x)).sort().join(' '), right: [!!st.rightOpen, st.rightPanel] }; })()"


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    def need(ok, msg):
        if not ok: bad.append(msg)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        answers = []
        def context(items, w=1600, h=900, mobile=False):
            c = browser.new_context(viewport={'width': w, 'height': h}, locale='de-DE', timezone_id='Europe/Berlin', is_mobile=mobile, has_touch=mobile, device_scale_factor=2 if mobile else 1)
            c.add_init_script(T.FAKE_WS)
            if items: c.add_init_script(T.preset(items))
            c.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), route_handler)
            c.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
            c.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
            c.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), v193b.other)
            return c
        log = lambda tag: (lambda m: errors.append(f'[{tag}] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        def dialog(d):
            # Namensfragen: der nächste vorgemerkte Text; Rückfragen bestätigen
            if d.type == 'prompt': d.accept(answers.pop(0) if answers else 'Test')
            else: d.accept()
        def page(c, tag, url, wait=8000):
            p = c.new_page(); p.on('console', log(tag)); p.on('pageerror', lambda e: errors.append(f'[{tag}] {e}')); p.on('dialog', dialog)
            p.goto(url); p.wait_for_timeout(wait)
            return p
        def win(p, wid):
            """Rahmen eines Fensters (None, solange es noch nicht geladen ist)."""
            h = p.query_selector(f'.ws-win[data-win="{wid}"] iframe')
            return h.content_frame() if h else None
        def cell(p, wid):
            try: return win(p, wid).evaluate(CELL)
            except Exception as e: return {'fehler': str(e)[:120]}
        def tab(p, wid): return p.query_selector(f'.ws-tab[data-win="{wid}"] .ws-tt')
        def center(h): b = h.bounding_box(); return b['x'] + b['width'] / 2, b['y'] + b['height'] / 2
        def drag(p, wid, x, y):
            sx, sy = center(tab(p, wid))
            p.mouse.move(sx, sy); p.mouse.down(); p.mouse.move(sx + 12, sy + 12, steps=3); p.mouse.move(x, y, steps=8); p.wait_for_timeout(120)
            shown = p.evaluate("(() => { const d = document.getElementById('wsDrop'); const r = d.getBoundingClientRect(); return d.hidden ? null : [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; })()")
            p.mouse.up(); p.wait_for_timeout(500)
            return shown

        # ---------------------------------------------------------------- A) erster Aufruf
        c = context({'tqi-charts:v1': T.MAIN})
        p = page(c, 'A', URL + '?multi=ws&b=ETH&m=binance-perp', 10000)
        h = p.evaluate(HOST); R['A'] = h
        ids = sorted(int(k) for k in h['wins'])
        need(len(ids) == 3 and [h['wins'][str(i)][0] for i in ids] == ['chart', 'fp', 'heat'], 'A: erster Workspace hat nicht Chart, Delta-Kerzen und Heatmap: ' + str(h['wins']))
        if len(ids) != 3: raise SystemExit('Abbruch: ' + str(bad) + str(errors[:5]))
        a, b, d = ids
        need(h['shape'] == f'row({a},col({b},{d}))' and h['name'] == 'Workspace 1', 'A: Anordnung falsch: ' + str(h['shape']))
        need([h['wins'][str(i)][1] for i in ids] == [40, 41, 42] and all(h['wins'][str(i)][2] == 1 for i in ids), 'A: Speicher oder Kopplung falsch: ' + str(h['wins']))
        need(h['links'].get('1', {}).get('base') == 'ETH' and h['url'] == '?multi=ws&w=' + h['id'] and h['title'] == 'TQI Charts · Workspace 1', 'A: Coin der Kopplung, Adresse oder Titel falsch: ' + str([h['links'], h['url'], h['title']]))
        ca, cb, cd = cell(p, a), cell(p, b), cell(p, d); R['A_zellen'] = [ca, cb, cd]
        need(ca.get('base') == 'ETH' and ca.get('tpl') == 'bild' and ca.get('key') == 'tqi-charts:draw:ETH' and ca.get('cls') == 'embed', 'A: Chart-Fenster falsch: ' + str(ca))
        need(cb.get('base') == 'ETH' and cb.get('tpl') == 'ex' and cb.get('tf') == '30m' and 'ex-cell' in cb.get('cls', '') and 'ex-fp' in cb.get('cls', '') and cb.get('key') == 'tqi-charts:draw:ETH', 'A: Fenster Delta-Kerzen falsch: ' + str(cb))
        need(cd.get('base') == 'ETH' and cd.get('tpl') == 'exheat' and 'ex-heat' in cd.get('cls', '') and cd.get('right') == [True, 'tape'], 'A: Fenster Heatmap falsch: ' + str(cd))
        titles = [t for hd in h['heads'] for t in hd[3]]
        need(titles == ['Chart · ETH · 15m', 'Delta · ETH · 30m', 'Heatmap · ETH'], 'A: Titel der Fenster: ' + str(titles))
        need(len(h['heads']) == 3 and h['shown'] == ids and h['bar'] == [['1Workspace 1', True]] and len(h['chips']) == 1 and 'ETH' in h['chips'][0], 'A: Köpfe, sichtbare Fenster oder Leiste: ' + str([h['heads'], h['shown'], h['bar'], h['chips']]))
        p.screenshot(path=os.path.join(OUT, 'v1918_a_erster.png'))

        # ---------------------------------------------------------------- B) Kopplung
        win(p, a).evaluate("tqi.setSymbol('BTC', 'binance-perp')"); p.wait_for_timeout(3500)
        h = p.evaluate(HOST); R['B_btc'] = [cell(p, b).get('base'), cell(p, d).get('base'), h['links'], h['chips']]
        need(cell(p, b).get('base') == 'BTC' and cell(p, d).get('base') == 'BTC' and h['links']['1']['base'] == 'BTC' and 'BTC' in h['chips'][0], 'B: die gekoppelten Fenster folgen dem Coin nicht: ' + str(R['B_btc']))
        need([t for hd in h['heads'] for t in hd[3]] == ['Chart · BTC · 15m', 'Delta · BTC · 30m', 'Heatmap · BTC'], 'B: Titel folgen dem Coin nicht: ' + str(h['heads']))
        # Heatmap ohne Kopplung: sie behält ihren Coin
        p.click(f'.ws-tab[data-win="{d}"] .ws-dot'); p.wait_for_timeout(200)
        items = p.evaluate("[...document.querySelectorAll('.ws-pop .mi')].map(x => x.textContent.trim())"); R['B_menue'] = items
        need(len(items) == 5 and items[0].startswith('Keine') and 'Blau' in items[1] and 'BTC' in items[1], 'B: Menü der Kopplung: ' + str(items))
        p.click('.ws-pop .mi[data-a="0"]'); p.wait_for_timeout(300)
        win(p, b).evaluate("tqi.setSymbol('ETH', 'binance-perp')"); p.wait_for_timeout(3500)
        R['B_eth'] = [cell(p, a).get('base'), cell(p, b).get('base'), cell(p, d).get('base')]
        need(R['B_eth'] == ['ETH', 'ETH', 'BTC'], 'B: Coin-Wechsel in den Delta-Kerzen: Chart folgt, Heatmap ohne Kopplung bleibt – ist: ' + str(R['B_eth']))
        # wieder koppeln: sie übernimmt den Coin der Kopplung
        p.click(f'.ws-tab[data-win="{d}"] .ws-dot'); p.wait_for_timeout(200); p.click('.ws-pop .mi[data-a="1"]'); p.wait_for_timeout(3000)
        need(cell(p, d).get('base') == 'ETH', 'B: wieder gekoppelt übernimmt die Heatmap den Coin nicht: ' + str(cell(p, d)))

        # ---------------------------------------------------------------- C) hinzufügen, andocken, Trenner, groß, schließen
        p.click('#wsAdd'); p.wait_for_timeout(200)
        kinds = p.evaluate("[...document.querySelectorAll('.ws-pop .mi b')].map(x => x.textContent)"); R['C_arten'] = kinds
        need(kinds == ['Chart', 'Delta-Kerzen (Footprint)', 'Heatmap · Orderbuch · Tape', 'TPO (Market Profile)', 'Tape + Orderbuch'], 'C: Arten von Fenstern: ' + str(kinds))
        p.click('.ws-pop .mi[data-a="add:chart"]'); p.wait_for_timeout(6000)
        h = p.evaluate(HOST)
        n = max(int(k) for k in h['wins'])
        need(n not in ids and h['wins'][str(n)][:3] == ['chart', 43, 1] and h['shape'] == f'row(col({a},{n}),col({b},{d}))', 'C: neues Fenster: das größte Feld (der Chart) wird geteilt – ist: ' + str([h['shape'], h['wins'].get(str(n))]))
        cn = cell(p, n); R['C_neu'] = cn
        need(cn.get('base') == 'ETH' and cn.get('tpl') == 'bild', 'C: neues Chart-Fenster zeigt nicht den Coin der Kopplung: ' + str(cn))
        # Fadenkreuz koppeln: nur mit dem Schalter, nur zwischen Charts derselben Kopplung (Delta-Kerzen behalten ihr eigenes)
        REC = "(() => { window.__x = 0; tqi.chart.setCrosshairPosition = () => { window.__x++; }; })()"
        SEND = "(() => { const b = tqi.bars[tqi.bars.length - 5]; window.parent.postMessage({ type: 'tqi-xhair', slot: 40, t: b.t, price: b.c, base: tqi.state.base }, location.origin); })()"
        for i in (n, b): win(p, i).evaluate(REC)
        win(p, a).evaluate(SEND); p.wait_for_timeout(300)
        need(win(p, n).evaluate('window.__x') == 0, 'C: Fadenkreuz wandert mit, obwohl der Schalter aus ist')
        p.click('label.chk:has(#wsX)'); p.wait_for_timeout(200)
        win(p, a).evaluate(SEND); p.wait_for_timeout(300)
        R['C_kreuz'] = [win(p, n).evaluate('window.__x'), win(p, b).evaluate('window.__x'), p.evaluate(WS)['xhair']]
        need(R['C_kreuz'][0] >= 1 and R['C_kreuz'][1] == 0 and R['C_kreuz'][2] is True, 'C: Fadenkreuz koppeln (Chart ja, Delta-Kerzen nein, gespeichert): ' + str(R['C_kreuz']))
        p.click('label.chk:has(#wsX)'); p.wait_for_timeout(200)
        need(p.evaluate(WS)['xhair'] is False, 'C: Schalter „Fadenkreuz koppeln“ lässt sich nicht ausschalten')
        # als Reiter in das Feld der Delta-Kerzen (Mitte des Feldes)
        box = p.query_selector(f'.ws-win[data-win="{b}"]').bounding_box()
        pre = drag(p, n, box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
        h = p.evaluate(HOST); R['C_reiter'] = [pre, h['shape'], h['shown']]
        need(h['shape'] == f'row({a},col({b}+{n}*{n},{d}))' and h['shown'] == sorted([a, n, d]) and pre and abs(pre[2] - box['width']) < 3, 'C: als Reiter andocken (Maus): ' + str(R['C_reiter']))
        need(p.evaluate(f"document.querySelector('.ws-win[data-win=\"{b}\"]').classList.contains('off')") is True and h['frames'] == 4, 'C: das Fenster hinter dem Reiter bleibt geladen, ist aber nicht zu sehen')
        # Reiter wechseln
        sx, sy = center(tab(p, b)); p.mouse.click(sx, sy); p.wait_for_timeout(400)
        need(p.evaluate(HOST)['shape'] == f'row({a},col({b}+{n}*{b},{d}))', 'C: Reiter wechseln')
        # an den rechten Rand der ganzen Fläche
        pre = drag(p, n, 1594, 500)
        h = p.evaluate(HOST); R['C_rand'] = [pre, h['shape'], h['sz']]
        need(h['shape'] == f'row({a},col({b},{d}),{n})' and abs(h['sz'][2] - 1 / 3) < 0.01 and pre and abs(pre[2] - 1600 / 3) < 3, 'C: an den Rand andocken: ' + str(R['C_rand']))
        # Trenner zwischen Chart und der mittleren Spalte um 120 Bildpunkte nach rechts
        w0 = p.query_selector(f'.ws-win[data-win="{a}"]').bounding_box()['width']
        sp = p.query_selector('.ws-split.v').bounding_box()
        p.mouse.move(sp['x'] + 2, sp['y'] + 200); p.mouse.down(); p.mouse.move(sp['x'] + 60, sp['y'] + 200, steps=4); p.mouse.move(sp['x'] + 122, sp['y'] + 200, steps=4); p.mouse.up(); p.wait_for_timeout(500)
        w1 = p.query_selector(f'.ws-win[data-win="{a}"]').bounding_box()['width']; sz1 = p.evaluate(HOST)['sz']
        R['C_trenner'] = [round(w0), round(w1), sz1]
        need(abs((w1 - w0) - 120) < 4 and abs(sum(sz1) - 1) < 0.001 and abs(sz1[2] - 1 / 3) < 0.01, 'C: Trenner ziehen: ' + str(R['C_trenner']))
        # schmales Fenster wird verkleinert gezeigt (Bedienung des Charts passt hinein)
        sc = p.evaluate(f"(() => {{ const f = document.querySelector('.ws-win[data-win=\"{b}\"] iframe'); return [f.style.transform, Math.round(parseFloat(f.style.width))]; }})()"); R['C_verkleinert'] = sc
        need(sc[0].startswith('scale(') and sc[1] == 780, 'C: schmales Fenster wird nicht verkleinert gezeigt: ' + str(sc))
        # groß zeigen (Doppelklick auf den Reiter) und zurück (Knopf)
        sx, sy = center(tab(p, b)); p.mouse.click(sx, sy); p.wait_for_timeout(80); p.mouse.click(sx, sy); p.wait_for_timeout(500)
        h = p.evaluate(HOST); bb = p.query_selector(f'.ws-win[data-win="{b}"]').bounding_box()
        need(h['max'] == b and h['shown'] == [b] and abs(bb['width'] - 1600) < 2 and len(h['heads']) == 1, 'C: groß zeigen: ' + str([h['max'], h['shown'], bb]))
        p.screenshot(path=os.path.join(OUT, 'v1918_c_gross.png'))
        p.click('.ws-hb'); p.wait_for_timeout(400)
        h = p.evaluate(HOST)
        need(h['max'] is None and h['shown'] == sorted([a, b, d, n]), 'C: zurück aus „groß“: ' + str([h['max'], h['shown']]))
        p.screenshot(path=os.path.join(OUT, 'v1918_c_vier.png'))
        # schließen: Fenster weg, sein Speicher geleert
        win(p, n).evaluate("tqi._save()"); p.wait_for_timeout(500)
        need(p.evaluate("localStorage.getItem('tqi-charts:v1:s43') !== null"), 'C: Test-Vorbereitung: Speicher des Fensters fehlt')
        p.click(f'.ws-tab[data-win="{n}"] .ws-x'); p.wait_for_timeout(1300)
        h = p.evaluate(HOST)
        need(str(n) not in h['wins'] and h['shape'] == f'row({a},col({b},{d}))' and h['frames'] == 3 and p.evaluate("localStorage.getItem('tqi-charts:v1:s43')") is None, 'C: schließen: ' + str([h['shape'], h['frames']]))
        need(abs(sum(h['sz']) - 1) < 0.001, 'C: nach dem Schließen füllen die Felder die Fläche nicht: ' + str(h['sz']))
        szc = h['sz']

        # ---------------------------------------------------------------- D) neu laden
        p.reload(); p.wait_for_timeout(9000)
        h = p.evaluate(HOST); R['D'] = [h['shape'], h['sz'], h['links'], [cell(p, i).get('base') for i in (a, b, d)]]
        need(h['shape'] == f'row({a},col({b},{d}))' and h['sz'] == szc and h['links']['1']['base'] == 'ETH' and R['D'][3] == ['ETH', 'ETH', 'ETH'], 'D: nach dem Neuladen: ' + str(R['D']))
        need([h['wins'][str(i)][2] for i in (a, b, d)] == [1, 1, 1], 'D: Kopplung nach dem Neuladen: ' + str(h['wins']))

        # ---------------------------------------------------------------- E) Workspaces
        answers.append('Zeiten')
        p.click('#wsNew'); p.wait_for_timeout(700)
        h = p.evaluate(HOST); R['E_neu'] = [h['name'], h['empty'], h['bar'], h['frames']]
        need(h['name'] == 'Zeiten' and h['empty'] and h['frames'] == 0 and h['bar'] == [['1Workspace 1', False], ['2Zeiten', True]] and h['chips'] == [], 'E: neuer Workspace: ' + str(R['E_neu']) + str(h['chips']))
        cards = p.evaluate("[...document.querySelectorAll('.ws-card b')].map(x => x.textContent)")
        need(cards == ['Chart + Ausführung', '4 Zeiteinheiten + Ausführung', '4 Zeiteinheiten', 'Chart + Tape'], 'E: Vorgaben im leeren Workspace: ' + str(cards))
        p.screenshot(path=os.path.join(OUT, 'v1918_e_leer.png'))
        p.click('.ws-card[data-preset="mtf"]'); p.wait_for_timeout(11000)
        h = p.evaluate(HOST); m = sorted(int(k) for k in h['wins'])
        cm = [cell(p, i) for i in m]; R['E_mtf'] = [h['shape'], h['draw'], h['wins'], cm]
        need(len(m) == 4 and h['shape'] == f'col(row({m[0]},{m[1]}),row({m[2]},{m[3]}))' and h['draw'] == 'mtf', 'E: Vorgabe „4 Zeiteinheiten“: ' + str([h['shape'], h['draw']]))
        need([x.get('tf') for x in cm] == ['30m', '1h', '4h', '1D'] and all(x.get('tpl') == 'mtf' and x.get('base') == 'ETH' and x.get('key') == 'tqi-charts:draw:s25:ETH' for x in cm), 'E: Fenster der „4 Zeiteinheiten“ (Zeiteinheit, Vorlage, Coin, Einzeichnungen der „4 Charts“): ' + str(cm))
        need(len(set(h['wins'][str(i)][1] for i in m)) == 4 and all(h['wins'][str(i)][1] >= 43 for i in m), 'E: eigene Speicher der neuen Fenster: ' + str(h['wins']))
        p.screenshot(path=os.path.join(OUT, 'v1918_e_mtf.png'))
        # wechseln: Leiste und Alt + Zahl
        p.click('#wsList .ws-w[data-ws]:first-child'); p.wait_for_timeout(5000)
        h = p.evaluate(HOST)
        need(h['name'] == 'Workspace 1' and h['shape'] == f'row({a},col({b},{d}))' and h['frames'] == 3 and h['bar'][0][1] is True, 'E: zurück zu Workspace 1: ' + str([h['name'], h['shape'], h['frames']]))
        p.keyboard.press('Alt+Digit2'); p.wait_for_timeout(5000)
        need(p.evaluate(HOST)['name'] == 'Zeiten', 'E: Alt + 2 wechselt nicht den Workspace')
        # Alt + 1 aus einem Fenster heraus (das Fenster hat die Tasten)
        win(p, m[0]).evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit1', key: '1', altKey: true, bubbles: true }))"); p.wait_for_timeout(5000)
        need(p.evaluate(HOST)['name'] == 'Workspace 1', 'E: Alt + 1 aus einem Fenster heraus wechselt nicht')
        # umbenennen (Doppelklick auf den offenen Workspace)
        answers.append('BTC Ausführung')
        bx = p.query_selector('#wsList .ws-w.on'); sx, sy = center(bx); p.mouse.click(sx, sy); p.wait_for_timeout(90); p.mouse.click(sx, sy); p.wait_for_timeout(500)
        h = p.evaluate(HOST)
        need(h['name'] == 'BTC Ausführung' and h['bar'][0][0] == '1BTC Ausführung' and h['title'].endswith('BTC Ausführung'), 'E: umbenennen: ' + str([h['name'], h['bar']]))
        # Menü „Workspace“: Vorgaben, Einzeichnungen, der andere Workspace für den zweiten Bildschirm
        p.click('#wsMore'); p.wait_for_timeout(200)
        acts = p.evaluate("[...document.querySelectorAll('.ws-pop [data-a]')].map(x => x.dataset.a)"); R['E_menue'] = acts
        other = [w['id'] for w in p.evaluate(WS)['list'] if w['name'] == 'Zeiten'][0]
        need(all(x in acts for x in ['ren', 'dup', 'pre:exec', 'pre:mtfx', 'pre:mtf', 'pre:tape', 'draw:main', 'draw:mtf', 'scr:' + other, 'exp', 'imp', 'del', 'go:mtf', 'go:ex']), 'E: Menü „Workspace“: ' + str(acts))
        need(p.evaluate("document.querySelector('.ws-pop [data-a=\"draw:main\"]').classList.contains('on')"), 'E: Workspace 1 zeigt die Einzeichnungen des normalen Charts – im Menü nicht markiert')
        # duplizieren: gleiche Anordnung, eigene Speicher mit kopiertem Stand
        p.click('.ws-pop .mi[data-a="dup"]'); p.wait_for_timeout(7000)
        h = p.evaluate(HOST); k = sorted(int(x) for x in h['wins'])
        R['E_kopie'] = [h['name'], h['shape'], h['wins'], [cell(p, i).get('base') for i in k]]
        need(h['name'] == 'BTC Ausführung (Kopie)' and len(k) == 3 and h['shape'] == f'row({k[0]},col({k[1]},{k[2]}))' and abs(h['sz'][0] - szc[0]) < 0.001, 'E: Kopie: ' + str(R['E_kopie']))
        need(not set(h['wins'][str(i)][1] for i in k) & {40, 41, 42} and R['E_kopie'][3] == ['ETH', 'ETH', 'ETH'], 'E: Kopie hat keine eigenen Speicher oder zeigt den Coin nicht: ' + str(R['E_kopie']))
        store = p.evaluate(WS)
        need(len(store['list']) == 3 and [w['name'] for w in store['list']] == ['BTC Ausführung', 'Zeiten', 'BTC Ausführung (Kopie)'], 'E: gespeicherte Workspaces: ' + str([w['name'] for w in store['list']]))
        # löschen: weg, Speicher der Fenster geleert, der erste Workspace ist offen
        slots = [h['wins'][str(i)][1] for i in k]
        p.click('#wsMore'); p.wait_for_timeout(200); p.click('.ws-pop .mi[data-a="del"]'); p.wait_for_timeout(6000)
        h = p.evaluate(HOST); store = p.evaluate(WS)
        need(h['name'] == 'BTC Ausführung' and len(store['list']) == 2 and all(p.evaluate(f"localStorage.getItem('tqi-charts:v1:s{s}')") is None for s in slots), 'E: löschen: ' + str([h['name'], len(store['list'])]))
        # einlesen (gesicherte Datei): neuer Workspace mit eigenen Speichern
        spec = {'app': 'TQI Charts', 'kind': 'workspace', 'v': 1, 'name': 'Eingelesen', 'root': {'t': 'row', 'kids': [{'t': 'tabs', 'wins': [7, 8], 'act': 8}, {'t': 'tabs', 'wins': [9], 'act': 9}], 'sz': [0.7, 0.3]},
                'wins': {'7': {'kind': 'chart', 'link': 2, 'tf': '1h'}, '8': {'kind': 'tpo', 'link': 2}, '9': {'kind': 'flow', 'link': 2}, '10': {'kind': 'unbekannt'}}, 'links': {'2': {'base': 'BTC', 'market': 'binance-perp'}}}
        p.evaluate("(t) => tqiWs.importWs(t)", json.dumps(spec)); p.wait_for_timeout(9000)
        h = p.evaluate(HOST); k = sorted(int(x) for x in h['wins'])
        R['E_eingelesen'] = [h['name'], h['shape'], h['wins'], h['links'], h['heads']]
        need(h['name'] == 'Eingelesen' and len(k) == 3 and h['shape'] == f'row({k[0]}+{k[1]}*{k[1]},{k[2]})' and h['sz'] == [0.7, 0.3] and all(h['wins'][str(i)][2] == 2 for i in k), 'E: einlesen: ' + str(R['E_eingelesen']))
        ct = cell(p, k[1])
        need(ct.get('ct') == 'tpo' and ct.get('tpl') == 'tpo' and ct.get('base') == 'BTC' and ct.get('key') == 'tqi-charts:draw:s26:BTC', 'E: TPO-Fenster (TPO-Chart, eigene Einzeichnungen der TPO-Ansicht): ' + str(ct))
        fl = win(p, k[2]).evaluate("({ base: tqiFlow.state.base, market: tqiFlow.state.market })")
        need(fl.get('base') == 'BTC' and h['wins'][str(k[2])][1] == 0, 'E: Fenster Tape + Orderbuch: ' + str(fl))
        p.screenshot(path=os.path.join(OUT, 'v1918_e_eingelesen.png'))
        bad_import = p.evaluate("(() => { try { tqiWs.importWs('{\"kind\":\"anderes\"}'); return 'kein Fehler'; } catch (e) { return String(e.message); } })()")
        need('Workspace-Datei' in bad_import, 'E: eine fremde Datei wird nicht abgelehnt: ' + bad_import)

        # ---------------------------------------------------------------- F) Vorlagen-Menü im Fenster, Wege in den Workspace
        p.keyboard.press('Alt+Digit1'); p.wait_for_timeout(6000)
        f = win(p, a)
        f.evaluate("tqi.ui.pickTemplate('mtf')"); p.wait_for_timeout(500)
        need('multi=ws' in p.url and 'Fenster' in f.evaluate("document.getElementById('toasts').textContent"), 'F: „4 Charts“ im Fenster führt aus dem Workspace hinaus: ' + p.url)
        win(p, b).evaluate("tqi.ui.pickTemplate('bild')"); p.wait_for_timeout(500)
        need('multi=ws' in p.url and cell(p, b).get('tpl') == 'ex', 'F: eine andere Vorlage im Fenster Delta-Kerzen führt hinaus oder stellt es um: ' + str([p.url, cell(p, b)]))
        p.screenshot(path=os.path.join(OUT, 'v1918_f_workspace.png'))
        p.close()
        m1 = page(c, 'F-chart', URL, 5000)
        m1.click('#tplBtn'); m1.wait_for_timeout(300)
        need(m1.evaluate("!!document.querySelector('.menu [data-act=\"ws\"]')"), 'F: Eintrag „Workspace“ fehlt im Vorlagen-Menü des normalen Charts')
        m1.click('.menu [data-act="ws"]'); m1.wait_for_timeout(5000)
        need('multi=ws' in m1.url and m1.evaluate("typeof tqiWs") == 'object', 'F: der Eintrag öffnet den Workspace nicht: ' + m1.url)
        m1.goto(URL + '?multi=mtf'); m1.wait_for_timeout(5000)
        need(m1.evaluate("!!document.getElementById('mhWs')"), 'F: Knopf „Workspace“ fehlt in der Leiste der festen Ansichten')
        m1.click('#mhWs'); m1.wait_for_timeout(4000)
        need('multi=ws' in m1.url, 'F: der Knopf öffnet den Workspace nicht: ' + m1.url)
        m1.close(); c.close()

        # ---------------------------------------------------------------- G) Handy
        c = context({'tqi-charts:v1': T.MAIN}, 390, 844, True)
        p = page(c, 'G', URL + '?multi=ws', 10000)
        h = p.evaluate(HOST); g = sorted(int(x) for x in h['wins'])
        tabs = p.evaluate("[...document.querySelectorAll('#wsTabs1 .mh-tab')].map(b => [b.textContent, b.classList.contains('on')])"); R['G'] = [h['shape'], h['shown'], h['frames'], tabs]
        need(len(g) == 3 and h['shown'] == [g[0]] and h['frames'] == 1 and tabs == [['15m', True], ['Delta', False], ['Heatmap', False], ['Tape', False]] and not h['heads'], 'G: Handy-Ansicht: ' + str(R['G']))
        bb = p.query_selector(f'.ws-win[data-win="{g[0]}"]').bounding_box()
        need(abs(bb['width'] - 390) < 1 and bb['height'] > 700, 'G: das Fenster füllt den Bildschirm nicht: ' + str(bb))
        p.click('#wsTabs1 .mh-tab:nth-child(2)'); p.wait_for_timeout(7000)
        h = p.evaluate(HOST)
        need(h['shown'] == [g[1]] and h['frames'] == 2 and cell(p, g[1]).get('tpl') == 'ex', 'G: Wechsel zu den Delta-Kerzen: ' + str([h['shown'], h['frames']]))
        p.screenshot(path=os.path.join(OUT, 'v1918_g_handy.png'))
        # Heatmap und Tape sind dasselbe Fenster: „Tape“ zeigt es dort bildschirmfüllend, „Heatmap“ wieder die Heatmap
        p.click('#wsTabs1 .mh-tab[data-view="tape"]'); p.wait_for_timeout(8000)
        h = p.evaluate(HOST); tabs = p.evaluate("[...document.querySelectorAll('#wsTabs1 .mh-tab')].map(b => [b.textContent, b.classList.contains('on')])")
        tape = win(p, g[2]).evaluate("document.body.classList.contains('ex-tape')")
        need(h['shown'] == [g[2]] and tabs[2:] == [['Heatmap', False], ['Tape', True]] and tape is True, 'G: Knopf „Tape“: ' + str([h['shown'], tabs, tape]))
        p.screenshot(path=os.path.join(OUT, 'v1918_g_tape.png'))
        p.click('#wsTabs1 .mh-tab:nth-child(3)'); p.wait_for_timeout(600)
        need(win(p, g[2]).evaluate("document.body.classList.contains('ex-tape')") is False, 'G: Knopf „Heatmap“ führt nicht zurück zur Heatmap')
        p.click('#wsMore'); p.wait_for_timeout(300)
        items = p.evaluate("[...document.querySelectorAll('.ws-pop [data-a]')].map(x => x.dataset.a)"); R['G_menue'] = items
        need('add:chart' in items and 'new' in items and 'close' in items and not any(x.startswith('scr:') for x in items), 'G: Menü am Handy: ' + str(items))
        p.click('.ws-pop [data-a="add:flow"]'); p.wait_for_timeout(5000)
        h = p.evaluate(HOST); tabs = p.evaluate("[...document.querySelectorAll('#wsTabs1 .mh-tab')].map(b => [b.textContent, b.classList.contains('on')])")
        need(len(h['wins']) == 4 and tabs[-1] == ['Tape', True], 'G: Fenster am Handy hinzufügen: ' + str(tabs))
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
