# Tests für Version 1.8: Zeichnungen je Fenster/Zelle getrennt (im Layout koppelbar), „Neues Fenster“ mit eigenem
# Speicher, Coins mit wenig BTC-Korrelation einmal in der Watchlist.
# Aufruf: python3 test/v18.py  → Screenshots in test/out/v18_*.png
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT
from v16 import ctx_for
from playwright.sync_api import sync_playwright

# Seit 1.7 schaltet 127.0.0.1/localhost in den ATAS-Modus – deshalb ein eigener Hostname, der auf den Testserver zeigt
URL = 'http://tqi.test:8765/index.html'
N_DRAW = "tqi.drawings.items.length"
ADD_LINE = "(f) => { const b = tqi.bars; return !!tqi.drawings.addAt('hline', b[b.length - 1].c * f); }"


def main():
    srv = serve()
    errors, R = [], {}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        # alter gespeicherter Stand (vor 1.8): eigene Watchlist, noch ohne favLowCorr
        st = {'template': 'bild', 'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'theme': 'light', 'tf': '15m',
              'rightOpen': True, 'rightPanel': 'watch', 'watchlist': ['BTC', 'ETH', 'SOL', 'HYPE'], 'indicators': []}
        ctx = ctx_for(browser, st)
        # 404 von /api/status (nur lokal mit ATAS vorhanden) ist erwartet
        ctx.on('page', lambda pg: (pg.on('console', lambda m: errors.append(f'[{pg.url[-22:]}] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None),
                                   # das Test-Startskript (sessionStorage) läuft auch im leeren Vorab-Dokument eines Pop-ups – kein Fehler der App
                                   pg.on('pageerror', lambda e: None if pg.url == 'about:blank' and 'sessionStorage' in str(e) else errors.append(f'[pageerror {pg.url[-22:]}] {e}'))))
        p = ctx.new_page()
        p.goto(URL)
        p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=20000); p.wait_for_timeout(1500)

        # ---- 1) Watchlist: ZEC, NEAR, ENA, TRX, PAXG angehängt, HYPE nicht doppelt
        p.evaluate("tqi.saveState()")
        R['watchlist'] = p.evaluate("tqi.state.watchlist")
        R['watchSaved'] = p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:v1')).favLowCorr")
        p.wait_for_timeout(1500)
        p.screenshot(path=os.path.join(OUT, 'v18_01_watchlist.png'))

        # ---- 2) eine Linie im Haupt-Chart (gemeinsamer Speicher, wie bisher)
        p.evaluate(ADD_LINE, 1.01)
        R['main_before'] = p.evaluate(N_DRAW)

        # ---- 3) Layout mit 2 Zellen: Zelle 2 übernimmt einmal die bisherigen Zeichnungen, danach getrennt
        m = ctx.new_page()
        m.goto(URL + '?multi=2h'); m.wait_for_timeout(9000)
        fr = sorted([f for f in m.frames if 'slot=' in f.url], key=lambda f: f.url)
        R['cells'] = [f.url.split('?')[1] for f in fr]
        R['cell_start'] = [f.evaluate(N_DRAW) for f in fr]
        fr[1].evaluate(ADD_LINE, 0.99); m.wait_for_timeout(800)
        R['cell_after_draw_in_2'] = [f.evaluate(N_DRAW) for f in fr]
        R['main_after_draw_in_2'] = p.evaluate(N_DRAW)
        R['keys'] = sorted(k for k in p.evaluate("Object.keys(localStorage)") if k.startswith('tqi-charts:draw:'))
        m.screenshot(path=os.path.join(OUT, 'v18_02_zellen_getrennt.png'))

        # ---- 4) „Zeichnungen koppeln“ an → beide Zellen zeigen den gemeinsamen Stand; aus → Zelle 2 wieder eigene
        m.check('[data-c="draw"]', force=True); m.wait_for_timeout(8000)
        fr = sorted([f for f in m.frames if 'slot=' in f.url], key=lambda f: f.url)
        R['linked'] = [f.evaluate(N_DRAW) for f in fr]
        fr[1].evaluate(ADD_LINE, 0.98); m.wait_for_timeout(1500)
        R['linked_after_draw_in_2'] = [f.evaluate(N_DRAW) for f in fr]
        m.uncheck('[data-c="draw"]', force=True); m.wait_for_timeout(8000)
        fr = sorted([f for f in m.frames if 'slot=' in f.url], key=lambda f: f.url)
        R['unlinked_again'] = [f.evaluate(N_DRAW) for f in fr]
        m.close()

        # ---- 5) „Neues Fenster“: Slot 10 mit eigenem Speicher, Titel „Fenster 2 · …“
        def new_window():
            p.bring_to_front()
            p.click('#layoutBtn'); p.wait_for_timeout(300)
            if not os.path.exists(os.path.join(OUT, 'v18_00_layout_menue.png')): p.screenshot(path=os.path.join(OUT, 'v18_00_layout_menue.png'))
            with ctx.expect_page(timeout=15000) as info:
                p.click('.pop [data-newwin]')
            w = info.value
            w.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=20000); w.wait_for_timeout(1500)
            return w
        w1 = new_window()
        R['win1'] = {'slot': w1.url.split('slot=')[1], 'title': w1.title(), 'draw': w1.evaluate(N_DRAW), 'right': w1.evaluate("tqi.state.rightOpen")}
        w1.evaluate(ADD_LINE, 1.02); w1.evaluate("tqi.setTf('1h')"); w1.wait_for_timeout(2500)
        R['win1']['after'] = w1.evaluate(N_DRAW)
        R['main_after_win1'] = {'draw': p.evaluate(N_DRAW), 'tf': p.evaluate("tqi.state.tf")}
        w1.screenshot(path=os.path.join(OUT, 'v18_03_neues_fenster.png'))
        w2 = new_window()
        R['win2_slot'] = w2.url.split('slot=')[1]
        # Fenster 2 schließen → nächstes „Neues Fenster“ holt Slot 10 mit seinen Zeichnungen zurück
        w1.close(run_before_unload=True); p.wait_for_timeout(1500)
        w3 = new_window()
        R['win3'] = {'slot': w3.url.split('slot=')[1], 'draw': w3.evaluate(N_DRAW), 'tf': w3.evaluate("tqi.state.tf")}
        ctx.close()
        browser.close()
    srv.shutdown()

    ok = {
        'watchlist': R['watchlist'] == ['BTC', 'ETH', 'SOL', 'HYPE', 'ZEC', 'NEAR', 'ENA', 'TRX', 'PAXG', 'ALGO'] and R['watchSaved'] == 2,
        'cells': [c.split('&')[0] for c in R['cells']] == ['slot=1', 'slot=2'],
        'copy_once': R['cell_start'] == [1, 1],
        'separate': R['cell_after_draw_in_2'] == [1, 2] and R['main_after_draw_in_2'] == 1,
        'linked': R['linked'] == [1, 1] and R['linked_after_draw_in_2'] == [2, 2],
        'unlinked_again': R['unlinked_again'] == [2, 2],
        'new_window': R['win1']['slot'] == '10' and R['win1']['title'].startswith('Fenster 2 · ') and R['win1']['draw'] == 2 and R['win1']['after'] == 3,
        'main_untouched': R['main_after_win1'] == {'draw': 2, 'tf': '15m'},
        'second_window': R['win2_slot'] == '11',
        'reopen': R['win3'] == {'slot': '10', 'draw': 3, 'tf': '1h'},
        'no_errors': not errors,
    }
    print(json.dumps(R, indent=1, ensure_ascii=False))
    print('Fehler:', errors[:10])
    print(json.dumps(ok, indent=1))
    sys.exit(0 if all(ok.values()) else 1)


if __name__ == '__main__':
    main()
