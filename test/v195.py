# Tests für Version 1.9.5:
#  - Bänder 1/2/3 in Zeitbasierten, Previous und Rolling VWAPs (Rolling VWAP: Umzug dev/devM → d1/d2/d3)
#  - Alarm-Wächter: Alarm-Linie eines ANDEREN Symbols (ETH, Chart zeigt BTC) löst über den Kurs-Strom aus
#    (ab 1.9.20 der Trade-Strom von Binance Perp, davor der Bybit-Ticker),
#    Wecker klingelt bis „Stopp“, Alarm wird als ausgelöst gespeichert, Nachricht an ntfy (Priorität 5)
#  - Stern nur einmal je Coin; ab 1.9.20 an jeder Zeile der Symbolsuche setzbar, die Sternliste öffnet Binance Perp
#    (1.9.5 bis 1.9.19: Stern nur an der Bybit-Zeile, Sternliste auf Bybit Perp)
#  - 4er-Layout: jede Zelle eigenes Symbol („Symbol koppeln“ einmal aus), Einstellungen gelten in allen Zellen,
#    Alarm aus einer Zelle klingelt im Hauptfenster
# Aufruf: python3 test/v195.py  → Screenshots in test/out/v195_*.png
import json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT
from v16 import ctx_for
import v193b
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
NTFY = 'tqi-test7k2m9x4p'
WS_TAP = """
(() => {
  const Base = window.WebSocket;
  window.__sockets = []; window.__sent = [];
  class W extends Base {
    constructor(u) { super(u); window.__sockets.push(this); }
    send(raw) { if (String(this.url).includes('stream.bybit.com')) window.__sent.push(String(raw)); return super.send(raw); }
  }
  W.OPEN = 1;
  window.WebSocket = W;
  // Kurs-Strom der Alarm-Prüfung: gemeinsamer Trade-Strom von Binance Perp (erkennbar am Lebenszeichen „markPrice“)
  const alarm = (s, sym) => { const u = String(s.url); return s.readyState === 1 && u.includes('fstream.binance.com/market/stream') && u.includes('@markPrice') && (!sym || u.includes(sym.toLowerCase() + '@aggTrade')); };
  window.__alarmStreams = (sym) => window.__sockets.filter(s => alarm(s, sym)).map(s => String(s.url));
  window.__tick = (sym, price) => { let n = 0; for (const s of window.__sockets) if (alarm(s, sym)) { s._emit({ stream: sym.toLowerCase() + '@aggTrade', data: { e: 'aggTrade', E: Date.now(), s: sym, a: 1, p: String(price), q: '1', f: 1, l: 1, T: Date.now(), m: false } }); n++; } return n; };
})();
"""
PRESET = """
(() => {
  const al = (id, p, cond, note) => ({ id, type: 'alert', pts: [{ t: Date.now() - 3600e3, p }, { t: Date.now() - 3600e3, p }], color: '#131722', width: 1, cond, note });
  window.__al = al;
  if (!localStorage.getItem('tqi-charts:draw:ETH')) localStorage.setItem('tqi-charts:draw:ETH', JSON.stringify([al('al-eth-1', 3000, 'up', 'Test')]));
  if (!localStorage.getItem('tqi-charts:push')) localStorage.setItem('tqi-charts:push', JSON.stringify({ ntfy: '%NTFY%' }));
  if (!localStorage.getItem('tqi-charts:stars')) localStorage.setItem('tqi-charts:stars', JSON.stringify(['HYPE', 'ENA']));
  if (!localStorage.getItem('tqi-charts:multi')) localStorage.setItem('tqi-charts:multi', JSON.stringify({ sym: true, xhair: true, draw: false }));
})();
""".replace('%NTFY%', NTFY)


def main():
    srv = serve()
    errors, R, bad, ntfy = [], {}, [], []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        st = {'template': 'bild', 'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'favLowCorr': 2,
              'theme': 'light', 'tf': '1h', 'rightOpen': True, 'rightPanel': 'watch', 'market': 'binance-perp', 'base': 'BTC',
              'indicators': [{'uid': 'p1', 'type': 'pvwap', 'visible': True, 's': {}},
                             {'uid': 't1', 'type': 'tvwap', 'visible': True, 's': {'b2': True, 'b3': True, 'box': False}},
                             {'uid': 'r1', 'type': 'rvwap', 'visible': True, 's': {'feed': '', 'dev': True, 'devM': 2}}]}
        ctx = ctx_for(browser, st)
        ctx.add_init_script(WS_TAP)
        ctx.add_init_script(PRESET)
        ctx.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), v193b.other)
        ctx.route(re.compile(r'https://ntfy\.sh/.*'), lambda r: (ntfy.append({'url': r.request.url, 'body': r.request.post_data}), r.fulfill(status=200, body='{}'))[-1])
        p = ctx.new_page()
        p.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        p.on('pageerror', lambda e: errors.append(f'[pageerror] {e}'))
        p.goto(URL); p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=20000); p.wait_for_timeout(3500)
        # ---------- 1) Bänder
        R['rvwap_migration'] = p.evaluate("(() => { const s = tqi.state.indicators.find(i => i.type === 'rvwap').s; return { sd1: s.sd1, sd2: s.sd2, sd3: s.sd3, dev: s.dev ?? null, d1: s.d1, d2: s.d2, d3: s.d3 }; })()")
        if R['rvwap_migration'] != {'sd1': False, 'sd2': True, 'sd3': False, 'dev': None, 'd1': 365, 'd2': 90, 'd3': 30}: bad.append('Rolling VWAP: Umzug dev/devM → sd2 falsch: ' + str(R['rvwap_migration']))
        p.evaluate("(() => { const r = tqi.state.indicators.find(i => i.type === 'rvwap'); tqi.updateIndicator(r.uid, {...r.s, sd1: true, sd3: true}, { local: true });"
                   "const q = tqi.state.indicators.find(i => i.type === 'pvwap'); tqi.updateIndicator(q.uid, {...q.s, b2: true, b3: true}, { local: true }); })()")
        p.wait_for_timeout(2500)
        lines = p.evaluate("tqi.overlay.scene.lines.filter(l => l.label).map(l => l.label)")
        levels = p.evaluate("tqi.overlay.scene.levels.filter(l => l.label).map(l => l.label)")
        for t in ('W +2σ', 'W −2σ', 'M +3σ', '7D +1σ', '7D −2σ', '365D +3σ'):
            if t not in lines: bad.append('Band-Linie fehlt: ' + t)
        for t in ('pW +2σ', 'pM −3σ', 'pQ +3σ'):
            if t not in levels: bad.append('Previous-Band fehlt: ' + t)
        R['band_linien'] = sorted(t for t in lines if 'σ' in t)[:14]
        p.screenshot(path=os.path.join(OUT, 'v195_01_baender.png'))
        # ---------- 2) Alarm eines anderen Symbols (Chart: BTC, Alarm: ETH 3.000 steigt über)
        p.wait_for_function("window.__alarmStreams('ETHUSDT').length === 1", timeout=10000)
        R['waechter'] = p.evaluate("({ lead: tqi.alertWatch.lead, items: [...tqi.alertWatch.items.keys()], quelle: tqi.alertWatch.src.get('ETH'), bybit: window.__sent.length })")
        if not R['waechter']['lead'] or 'ETH' not in R['waechter']['items']: bad.append('Wächter überwacht ETH nicht: ' + str(R['waechter']))
        if R['waechter']['quelle'] != 'binance-perp' or R['waechter']['bybit']: bad.append('Kurse für ETH kommen nicht von Binance Perp: ' + str(R['waechter']))
        R['abo'] = p.evaluate("window.__alarmStreams()")
        n = p.evaluate("[__tick('ETHUSDT', 2990.5), __tick('ETHUSDT', 2995)]")
        p.wait_for_timeout(300)
        if p.evaluate("!!document.querySelector('.tqi-bell')"): bad.append('Wecker klingelt schon unter dem Level')
        p.evaluate("__tick('ETHUSDT', 3001.2)")
        p.wait_for_function("!!document.querySelector('.tqi-bell')", timeout=5000)
        R['wecker_text'] = p.evaluate("document.querySelector('.tqi-bell').innerText.replace(/\\n+/g, ' | ')")
        if 'ETH ↑ 3.000' not in R['wecker_text']: bad.append('Wecker-Text falsch: ' + R['wecker_text'])
        p.wait_for_timeout(1800)
        R['klingelt'] = p.evaluate("(async () => { const m = await import('./js/alarmbell.js'); return m.bellRinging(); })()")
        p.screenshot(path=os.path.join(OUT, 'v195_02_wecker.png'))
        fired = p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:draw:ETH'))[0].fired")
        if not fired: bad.append('Alarm nicht als ausgelöst gespeichert')
        p.click('.tqi-bell-stop'); p.wait_for_timeout(300)
        if p.evaluate("!!document.querySelector('.tqi-bell')"): bad.append('Stopp schließt den Wecker nicht')
        R['ntfy'] = ntfy[:2]
        if not ntfy or NTFY not in ntfy[0]['url'] or 'priority=5' not in ntfy[0]['url'] or 'ETH' not in (ntfy[0]['body'] or ''): bad.append('ntfy-Nachricht fehlt oder falsch: ' + str(ntfy[:1]))
        # kein zweites Auslösen
        p.evaluate("[__tick('ETHUSDT', 2990), __tick('ETHUSDT', 3010)]"); p.wait_for_timeout(600)
        if p.evaluate("!!document.querySelector('.tqi-bell')") or len(ntfy) > 1: bad.append('Alarm hat zweimal ausgelöst')
        # Alarm-Fenster zeigt die anderen Symbole
        p.evaluate("tqi.ui.openAlerts()"); p.wait_for_timeout(500)
        R['alarmfenster'] = p.evaluate("document.querySelector('.mback:last-child .mbody').innerText.slice(0, 400)")
        p.screenshot(path=os.path.join(OUT, 'v195_03_alarmfenster.png'))
        p.evaluate("tqi.ui.closeTopModal()")
        # ---------- 3) Sterne
        p.evaluate("tqi.ui.openSymbolDialog(false, 'HYPE')"); p.wait_for_timeout(500)
        # ab 1.9.20: ein Stern-Knopf an jeder Zeile; er leuchtet in der Zeile der Börse, auf der der Coin öffnet (Binance Perp)
        R['sterne_suche'] = p.evaluate("[...document.querySelectorAll('#symList [data-star=\"HYPE\"].on')].map(b => b.closest('.sym-row').dataset.m)")
        R['zeilen_hype'] = p.evaluate("[document.querySelectorAll('#symList .sym-row[data-b=\"HYPE\"]').length, document.querySelectorAll('#symList button[data-star=\"HYPE\"]').length]")
        if R['sterne_suche'] != ['binance-perp'] or R['zeilen_hype'][0] < 3 or R['zeilen_hype'][0] != R['zeilen_hype'][1]: bad.append(f"Stern je Coin: leuchtet in {R['sterne_suche']}, {R['zeilen_hype'][1]} Sterne bei {R['zeilen_hype'][0]} Zeilen")
        p.screenshot(path=os.path.join(OUT, 'v195_04_symbolsuche.png'))
        p.evaluate("tqi.ui.closeTopModal()"); p.wait_for_timeout(300)
        # seit 1.9.6: Bitcoin steht als eigene Abteilung ganz oben, darunter die Coins mit Stern
        R['sternliste'] = p.evaluate("[...document.querySelectorAll('.wl-row')].slice(0, 3).map(r => r.dataset.base + '@' + r.dataset.m)")
        if R['sternliste'][0].split('@')[0] != 'BTC' or R['sternliste'][1:] != ['HYPE@binance-perp', 'ENA@binance-perp']: bad.append('Sternliste öffnet nicht Binance Perp: ' + str(R['sternliste']))
        # ---------- 4) Einstellungen überall: Previous VWAP schwarz → auch bei ETH und als Standard
        p.evaluate("(() => { const q = tqi.state.indicators.find(i => i.type === 'pvwap'); tqi.updateIndicator(q.uid, {...q.s, color: '#000000'}); })()")
        p.wait_for_timeout(900)
        R['patch_log'] = p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:ind-patch') || '[]').map(x => [x.type, x.ord, x.patch])")
        if ['pvwap', 0, {'color': '#000000'}] not in R['patch_log']: bad.append('Einstellung nicht ins gemeinsame Protokoll: ' + str(R['patch_log']))
        p.evaluate("tqi.setSymbol('ETH')"); p.wait_for_function("tqi.state.base === 'ETH' && tqi.bars.length > 100", timeout=20000); p.wait_for_timeout(800)
        R['eth_farbe'] = p.evaluate("(tqi.state.indicators.find(i => i.type === 'pvwap') || {s: {}}).s.color")
        if R['eth_farbe'] != '#000000': bad.append('Farbe gilt nicht bei ETH: ' + str(R['eth_farbe']))
        p.close()
        # ---------- 5) 4er-Layout
        h = ctx.new_page()
        h.on('pageerror', lambda e: errors.append(f'[pageerror multi] {e}'))
        h.goto('http://tqi.test:8765/index.html?multi=4'); h.wait_for_timeout(1500)
        R['koppeln_nach_update'] = h.evaluate("JSON.parse(localStorage.getItem('tqi-charts:multi')).sym")
        if R['koppeln_nach_update'] is not False: bad.append('„Symbol koppeln“ nicht ausgeschaltet')
        fr = [f for f in h.frames if 'slot=' in f.url]
        for f in fr: f.wait_for_function('window.tqi && tqi.bars.length > 50', timeout=30000)
        h.wait_for_timeout(2500)
        fr[0].evaluate("tqi.setSymbol('SOL')")
        fr[0].wait_for_function("tqi.state.base === 'SOL'", timeout=10000); h.wait_for_timeout(2500)
        R['zellen_symbole'] = [f.evaluate('tqi.state.base') for f in fr]
        if R['zellen_symbole'][0] != 'SOL' or 'SOL' in R['zellen_symbole'][1:]: bad.append('Zellen nicht unabhängig: ' + str(R['zellen_symbole']))
        # Einstellung in Zelle 1 → Zelle 2 übernimmt live
        fr[0].evaluate("(() => { const q = tqi.state.indicators.find(i => i.type === 'pvwap'); if (q) tqi.updateIndicator(q.uid, {...q.s, color: '#123456'}); })()")
        h.wait_for_timeout(1800)
        R['zelle2_farbe'] = fr[1].evaluate("(tqi.state.indicators.find(i => i.type === 'pvwap') || {s: {}}).s.color")
        if R['zelle2_farbe'] != '#123456': bad.append('Einstellung kommt nicht in Zelle 2 an: ' + str(R['zelle2_farbe']))
        # Alarm im Layout: Wächter ist eine Zelle, der Wecker klingelt im Hauptfenster
        h.evaluate("localStorage.setItem('tqi-charts:draw:ADA', JSON.stringify([__al('al-ada-1', 1.5, 'down', '')]))")
        h.wait_for_timeout(1500)
        R['waechter_zellen'] = [f.evaluate('tqi.alertWatch.lead') for f in fr]
        if sum(R['waechter_zellen']) != 1: bad.append('Nicht genau ein Wächter: ' + str(R['waechter_zellen']))
        for f in fr: f.wait_for_function("window.__sent.length === 0 || true", timeout=2000)
        lead = fr[R['waechter_zellen'].index(True)] if True in R['waechter_zellen'] else fr[0]
        lead.wait_for_function("window.__alarmStreams('ADAUSDT').length === 1", timeout=10000)
        lead.evaluate("[__tick('ADAUSDT', 1.52), __tick('ADAUSDT', 1.49)]")
        h.wait_for_function("!!document.querySelector('.tqi-bell')", timeout=5000)
        R['wecker_layout'] = h.evaluate("document.querySelector('.tqi-bell').innerText.split('\\n').filter(Boolean).slice(0, 2)")
        h.screenshot(path=os.path.join(OUT, 'v195_05_layout_wecker.png'))
        h.click('.tqi-bell-stop')
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]
    R['probleme'] = bad
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str)[:7000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
