# Tests für Version 1.9.20, Teil 2: Kurse für die Alarm-Prüfung (js/tickerstream.js) – Binance Perp zuerst
#  A) Alarm-Wächter am PC: Coins von Binance Perp in einem gemeinsamen Trade-Strom (mit Lebenszeichen), ein Coin ohne
#     Binance-Perp über Bybit Perp, ein Coin mit Stern an Coinbase über Coinbase – jeder Alarm löst mit dem Kurs seiner
#     Börse aus und geht aufs Handy; wird ein Stern umgehängt, wechselt die Kurs-Quelle ohne falschen Alarm
#  B) Symbol-Liste von Binance kommt erst später bzw. gar nicht: bis dahin (bzw. dauerhaft) wie bis 1.9.19 über Bybit
#  C) Wächter-Seite auf dem VPS (?view=watch): dasselbe; die Börse eines Sterns schickt das Gerät mit; gemerkte Kurse
#     von vor dem Neustart zählen nur für dieselbe Börse; Anzeige der Börsen; hängende Verbindungen
#  D) Der PC schickt die Börse des Sterns in seiner Alarm-Liste mit
# Aufruf: python3 test/v1920b.py  → Screenshots in test/out/v1920b_*.png
import json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e2e
from e2e import serve, OUT, route_handler, FAKE_WS, LAST
from v197c import ntfy, PHONE, STORE, phone, sync_msgs
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1, 'mainMkV': 1}
MAIN = {**V, 'template': 'leer', 'theme': 'light', 'tf': '15m', 'rightOpen': True, 'rightPanel': 'alerts', 'market': 'binance-perp', 'base': 'BTC', 'symMem': False, 'tabsOn': False,
        'indicators': [], 'levelAlerts': {'push': True}}

# Aufsatz auf den nachgestellten WebSocket: merkt alle Verbindungen und was die Seite sendet; schickt gezielt Kurse
TAP = r"""
(() => {
  const Base = window.WebSocket;
  window.__socks = [];
  class W extends Base {
    constructor(u) { super(u); this._sent = []; window.__socks.push(this); }
    send(raw) { try { this._sent.push(JSON.parse(raw)); } catch { this._sent.push(String(raw)); } return super.send(raw); }
  }
  W.OPEN = 1;
  window.WebSocket = W;
  const open = (f) => window.__socks.filter(s => s.readyState === 1 && f(String(s.url), s));
  const alarmBn = (u) => u.includes('fstream.binance.com/market/stream') && u.includes('@markPrice');
  const subBy = (s, sym) => s._sent.some(m => m && m.op === 'subscribe' && (m.args || []).includes('tickers.' + sym));
  const each = (l, o) => { for (const s of l) s._emit(o); return l.length; };
  /** Adressen der offenen Alarm-Ströme bei Binance */
  window.__bnUrls = () => open(alarmBn).map(s => s.url);
  /** Trade im Alarm-Strom von Binance (nur Verbindungen, die den Coin führen) */
  window.__bn = (sym, price) => each(open(u => alarmBn(u) && u.includes('=' + sym.toLowerCase() + '@aggTrade') || alarmBn(u) && u.includes('/' + sym.toLowerCase() + '@aggTrade')),
    { stream: sym.toLowerCase() + '@aggTrade', data: { e: 'aggTrade', E: Date.now(), s: sym, a: 1, p: String(price), q: '1', f: 1, l: 1, T: Date.now(), m: false } });
  window.__beat = () => each(open(alarmBn), { stream: 'btcusdt@markPrice', data: { e: 'markPriceUpdate', E: Date.now(), s: 'BTCUSDT', p: '60000', i: '60000', r: '0.0001', T: Date.now() } });
  /** Ticker bei Bybit (nur Verbindungen, die den Coin angemeldet haben) */
  window.__bySubs = () => open(u => u.includes('stream.bybit.com/v5/public/linear')).map(s => s._sent.filter(m => m && m.op === 'subscribe').flatMap(m => m.args || []).sort());
  window.__by = (sym, price) => each(open((u, s) => u.includes('stream.bybit.com/v5/public/linear') && subBy(s, sym)), { topic: 'tickers.' + sym, type: 'delta', ts: Date.now(), data: { symbol: sym, lastPrice: String(price) } });
  /** Trade bei Coinbase / OKX (Verbindung des Coins) */
  window.__cbSubs = () => open(u => u.includes('ws-feed.exchange.coinbase.com')).map(s => s._sent.filter(m => m && m.type === 'subscribe').flatMap(m => m.product_ids || []));
  window.__cb = (prod, price) => each(open((u, s) => u.includes('ws-feed.exchange.coinbase.com') && s._sent.some(m => m && m.type === 'subscribe' && (m.product_ids || []).includes(prod))), { type: 'match', product_id: prod, time: new Date().toISOString(), price: String(price), size: '0.5', side: 'sell' });
  window.__okxSubs = () => open(u => u.includes('ws.okx.com')).map(s => s._sent.filter(m => m && m.op === 'subscribe').flatMap(m => (m.args || []).map(a => a.instId)));
  window.__okx = (inst, price) => each(open((u, s) => u.includes('ws.okx.com') && s._sent.some(m => m && m.op === 'subscribe' && (m.args || []).some(a => a.instId === inst))), { arg: { channel: 'trades', instId: inst }, data: [{ instId: inst, px: String(price), sz: '1', side: 'buy', ts: String(Date.now()) }] });
})();
"""
AL = "(id, p, cond, note) => ({ id, type: 'alert', pts: [{ t: Date.now() - 3600e3, p }, { t: Date.now() - 3600e3, p }], color: '#131722', width: 1, cond, note })"


def preset(items):
    return "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); const al = %s; %s }" % (AL, ' '.join(
        'localStorage.setItem(%s, %s);' % (json.dumps(k), v if isinstance(v, str) and v.startswith('JSON.stringify(') else json.dumps(json.dumps(v))) for k, v in items.items()))


PC = {'tqi-charts:v1': MAIN, 'tqi-charts:push': {'ntfy': PHONE},
      'tqi-charts:stars': ['SOL'], 'tqi-charts:star-mk': {'SOL': 'coinbase-spot'},
      'tqi-charts:draw:ETH': "JSON.stringify([al('al-eth', 3000, 'up', 'Test ETH')])",
      'tqi-charts:draw:DOGE': "JSON.stringify([al('al-doge', 0.30, 'cross', 'Test DOGE')])",
      'tqi-charts:draw:QQQQ': "JSON.stringify([al('al-q', 5, 'up', 'Test Q')])",
      'tqi-charts:draw:SOL': "JSON.stringify([al('al-sol', 300, 'up', 'Test SOL')])"}


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    def need(ok, msg):
        if not ok: bad.append(msg)
    # Abfrage aller Binance-Ticker: 'ok' = sofort beantworten · 'warten' = zurückhalten, bis der Test sie freigibt · 'aus' = Fehler
    hold = {'list': 'ok'}
    held = []
    def binance(route):
        u = route.request.url
        if '/fapi/v1/ticker/24hr' in u and 'symbol=' not in u:
            if hold['list'] == 'aus': return route.fulfill(status=503, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body='{"msg":"aus"}')
            if hold['list'] == 'warten': held.append(route); return None
        return route_handler(route)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        def context(script):
            c = browser.new_context(viewport={'width': 1500, 'height': 900}, locale='de-DE', timezone_id='Europe/Berlin')
            c.add_init_script(FAKE_WS.replace('%LAST%', str(LAST)))
            c.add_init_script(TAP)
            c.add_init_script(script)
            c.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), binance)
            c.route(re.compile(r'https://(api\.bybit|www\.okx|api\.exchange\.coinbase)\.com.*'), route_handler)
            c.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
            c.route(re.compile(r'https://ntfy\.sh/.*'), ntfy)
            return c
        def page_of(ctx, tag):
            p = ctx.new_page()
            p.on('console', lambda m: errors.append(f'[{tag}] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
            p.on('pageerror', lambda e: errors.append(f'[pageerror {tag}] {e}'))
            p.on('dialog', lambda d: d.accept())
            return p
        fired = lambda p, b: p.evaluate("(b) => (JSON.parse(localStorage.getItem('tqi-charts:draw:' + b)) || []).filter(x => x.type === 'alert' && x.fired).length", b)
        src = lambda p: p.evaluate("Object.fromEntries(tqi.alertWatch.src)")
        # Wecker abstellen (er liegt sonst über der Seite und fängt die Klicks ab)
        quiet = lambda p: (p.evaluate("(() => { document.querySelectorAll('.tqi-bell-stop').forEach(b => b.click()); })()"), p.wait_for_timeout(250))

        # ================= A) Alarm-Wächter am PC
        ctx = context(preset(PC))
        p = page_of(ctx, 'pc')
        p.goto(URL); p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=30000)
        p.wait_for_function("tqi.alertWatch.lead && tqi.alertWatch.src.get('ETH') === 'binance-perp' && __bnUrls().length === 1 && __bySubs().length === 1 && __cbSubs().length === 1", timeout=20000)
        p.wait_for_timeout(700)
        R['quellen'] = src(p)
        need(R['quellen'] == {'DOGE': 'binance-perp', 'ETH': 'binance-perp', 'QQQQ': 'bybit-perp', 'SOL': 'coinbase-spot'}, 'Kurs-Quellen je Coin: ' + str(R['quellen']))
        urls = p.evaluate("__bnUrls()")
        R['binance_strom'] = urls
        need(len(urls) == 1 and urls[0] == 'wss://fstream.binance.com/market/stream?streams=dogeusdt@aggTrade/ethusdt@aggTrade/btcusdt@markPrice', 'Binance-Strom: ' + str(urls))
        need(p.evaluate("__bySubs()") == [['tickers.QQQQUSDT']], 'Bybit-Anmeldung: ' + str(p.evaluate("__bySubs()")))
        need(p.evaluate("__cbSubs()") == [['SOL-USD']], 'Coinbase-Anmeldung: ' + str(p.evaluate("__cbSubs()")))
        # ETH über Binance: erst darunter, dann darüber
        n_ph = len(phone())
        need(p.evaluate("__by('ETHUSDT', 3100)") == 0, 'ETH ist noch bei Bybit angemeldet')
        hit = p.evaluate("[__bn('ETHUSDT', 2990), __bn('ETHUSDT', 2995)]"); p.wait_for_timeout(300)
        need(hit == [1, 1] and fired(p, 'ETH') == 0, f'ETH: Kurs unter der Linie – Treffer {hit}, ausgelöst {fired(p, "ETH")}')
        p.evaluate("__bn('ETHUSDT', 3001.5)"); p.wait_for_timeout(900)
        need(fired(p, 'ETH') == 1, 'ETH-Alarm löst mit dem Binance-Kurs nicht aus')
        # Coin ohne Binance-Perp über Bybit
        need(p.evaluate("__bn('QQQQUSDT', 6)") == 0, 'QQQQ steht im Binance-Strom')
        p.evaluate("__by('QQQQUSDT', 4)"); p.evaluate("__by('QQQQUSDT', 6)"); p.wait_for_timeout(900)
        need(fired(p, 'QQQQ') == 1, 'Alarm eines Coins ohne Binance-Perp löst über Bybit nicht aus')
        # Coin mit Stern an Coinbase über Coinbase
        need(p.evaluate("__bn('SOLUSDT', 301)") == 0, 'SOL (Stern an Coinbase) steht im Binance-Strom')
        p.evaluate("__cb('SOL-USD', 290)"); p.evaluate("__cb('SOL-USD', 301)"); p.wait_for_timeout(900)
        need(fired(p, 'SOL') == 1, 'Alarm eines Coins mit Stern an Coinbase löst über Coinbase nicht aus')
        msgs = [x['message'] for x in phone()[n_ph:]]
        R['handy'] = msgs
        need(len(msgs) == 3 and any('ETH ↑' in m for m in msgs) and any('QQQQ ↑' in m for m in msgs) and any('SOL ↑' in m for m in msgs), 'Handy-Nachrichten: ' + str(msgs))
        alog = p.evaluate("JSON.parse(localStorage.getItem('tqi-charts:alarm-log') || '[]').map(x => x.b).sort()")
        need(alog == ['ETH', 'QQQQ', 'SOL'], 'Alarm-Verlauf: ' + str(alog))
        need(p.evaluate("!!document.querySelector('.tqi-bell')"), 'Wecker klingelt nicht')
        p.screenshot(path=os.path.join(OUT, 'v1920b_01_alarme_pc.png'))
        quiet(p)
        # nach dem Auslösen bleibt nur DOGE im Binance-Strom; Bybit und Coinbase sind zu
        p.wait_for_function("__bnUrls().length === 1 && __bnUrls()[0].includes('streams=dogeusdt@aggTrade/btcusdt@markPrice') && __bySubs().length === 0 && __cbSubs().length === 0", timeout=8000)
        # Stern von DOGE an OKX hängen: die Quelle wechselt – der erste OKX-Kurs jenseits der Linie löst NICHT aus
        p.evaluate("__bn('DOGEUSDT', 0.29)"); p.wait_for_timeout(200)
        need(p.evaluate("tqi.alertWatch.prev.get('DOGE')") == 0.29, 'DOGE: letzter Kurs nicht gemerkt')
        p.evaluate("tqi.ui.openSymbolDialog(false, 'DOGE')"); p.wait_for_selector('#symList .sym-row[data-b="DOGE"][data-m="okx-perp"]')
        p.click('#symList .sym-row[data-b="DOGE"][data-m="okx-perp"] button.sym-star'); p.wait_for_timeout(200); p.evaluate("tqi.ui.closeTopModal()")
        p.wait_for_function("tqi.alertWatch.src.get('DOGE') === 'okx-perp' && __okxSubs().length === 1 && __bnUrls().length === 0", timeout=8000)
        need(p.evaluate("__okxSubs()") == [['DOGE-USDT-SWAP']], 'OKX-Anmeldung: ' + str(p.evaluate("__okxSubs()")))
        need(p.evaluate("tqi.alertWatch.prev.has('DOGE')") is False, 'DOGE: Kurs der alten Börse wurde nach dem Wechsel behalten')
        p.evaluate("__okx('DOGE-USDT-SWAP', 0.31)"); p.wait_for_timeout(700)
        need(fired(p, 'DOGE') == 0, 'falscher Alarm beim Wechsel der Börse (erster Kurs der neuen Börse)')
        p.evaluate("__okx('DOGE-USDT-SWAP', 0.295)"); p.wait_for_timeout(700)
        need(fired(p, 'DOGE') == 1, 'DOGE-Alarm löst nach dem Wechsel über OKX nicht aus')
        quiet(p)
        # D) die Liste für die anderen Geräte trägt die Börse des Sterns
        p.evaluate("tqi.ui.addAlertFor('SOL', 350, 'neu'); tqi.ui.addAlertFor('ADA', 2, 'neu')"); p.wait_for_timeout(500)
        col = p.evaluate("tqi.remoteWatch.collect().map(x => [x.base, x.m || ''])")
        R['liste_boerse'] = col
        need(sorted(col) == [['ADA', ''], ['SOL', 'coinbase-spot']], 'Alarm-Liste für die anderen Geräte: ' + str(col))
        ctx.close()

        # ================= B) Symbol-Liste von Binance kommt später / gar nicht
        hold['list'] = 'warten'
        ctx = context(preset({k: v for k, v in PC.items() if k in ('tqi-charts:v1', 'tqi-charts:push', 'tqi-charts:draw:ETH')}))
        p = page_of(ctx, 'spaet')
        p.goto(URL); p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=30000)
        p.wait_for_function("tqi.alertWatch.lead && tqi.alertWatch.src.get('ETH') === 'bybit-perp' && __bySubs().length === 1", timeout=15000)
        need(p.evaluate("__bnUrls().length") == 0, 'ohne Symbol-Liste schon ein Binance-Strom')
        p.evaluate("__by('ETHUSDT', 2999)"); p.wait_for_timeout(200)
        need(p.evaluate("tqi.alertWatch.prev.get('ETH')") == 2999, 'ohne Liste: Bybit-Kurs kommt nicht an')
        need(len(held) >= 1, 'die Liste aller Binance-Ticker wurde nicht abgefragt')
        hold['list'] = 'ok'
        for r in held: route_handler(r)
        del held[:]
        p.wait_for_function("tqi.alertWatch.src.get('ETH') === 'binance-perp' && __bnUrls().length === 1 && __bySubs().length === 0", timeout=20000)
        need(p.evaluate("tqi.alertWatch.prev.has('ETH')") is False, 'Liste da: Bybit-Kurs wurde in den Binance-Strom mitgenommen')
        p.evaluate("__bn('ETHUSDT', 3002)"); p.wait_for_timeout(600)
        need(fired(p, 'ETH') == 0, 'falscher Alarm beim Wechsel Bybit → Binance')
        p.evaluate("__bn('ETHUSDT', 2998)"); p.evaluate("__bn('ETHUSDT', 3002)"); p.wait_for_timeout(800)
        need(fired(p, 'ETH') == 1, 'ETH-Alarm löst nach dem Wechsel auf Binance nicht aus')
        ctx.close()
        hold['list'] = 'aus'
        ctx = context(preset({k: v for k, v in PC.items() if k in ('tqi-charts:v1', 'tqi-charts:push', 'tqi-charts:draw:ETH')}))
        p = page_of(ctx, 'ohne')
        p.goto(URL); p.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=30000)
        p.wait_for_function("tqi.alertWatch.lead && tqi.alertWatch.src.get('ETH') === 'bybit-perp' && __bySubs().length === 1", timeout=15000)
        p.wait_for_timeout(2500)
        need(p.evaluate("__bnUrls().length") == 0 and src(p) == {'ETH': 'bybit-perp'}, 'Binance-Liste nicht ladbar: Alarme laufen nicht weiter über Bybit')
        p.evaluate("__by('ETHUSDT', 2999)"); p.evaluate("__by('ETHUSDT', 3001)"); p.wait_for_timeout(800)
        need(fired(p, 'ETH') == 1, 'Binance-Liste nicht ladbar: ETH-Alarm löst über Bybit nicht aus')
        R['ohne_liste'] = src(p)
        ctx.close()
        hold['list'] = 'ok'

        # ================= C) Wächter-Seite auf dem VPS
        now = int(time.time() * 1000)
        items = [{'id': 'vE', 'base': 'ETH', 'p': 3000, 'cond': 'up', 'note': 'VPS ETH', 'rearm': 0},
                 {'id': 'vQ', 'base': 'QQQQ', 'p': 5, 'cond': 'up', 'note': 'VPS Q', 'rearm': 0},
                 {'id': 'vS', 'base': 'SOL', 'p': 300, 'cond': 'up', 'note': 'VPS SOL', 'rearm': 0, 'm': 'coinbase-spot'},
                 {'id': 'vA', 'base': 'ADA', 'p': 2, 'cond': 'cross', 'note': 'VPS ADA', 'rearm': 0, 'm': 'okx-perp'},
                 {'id': 'vD', 'base': 'DOGE', 'p': 0.30, 'cond': 'up', 'note': 'VPS DOGE', 'rearm': 0}]
        # gemerkte Kurse von vor dem Neustart: ETH im alten Format (stammt von Bybit), SOL von Coinbase, DOGE von Binance
        wv = {'topic': 'tqiw-abcdefghjkmn', 'push': {'ntfy': PHONE}, 'lists': {'pc': {'t': now, 'name': 'PC', 'items': items}}, 'items': items, 'fired': {}, 'lastT': 0, 'ids': [], 'log': [],
              'px': {'ETH': [2990, now - 60000], 'SOL': [290, now - 60000, 'coinbase-spot'], 'DOGE': [0.29, now - 60000, 'binance-perp']}}
        ctx = context(preset({'tqi-charts:watcher': wv, 'tqi-charts:bn-perps': {'t': now, 's': e2e.PERPS}}))
        vps = page_of(ctx, 'vps')
        vps.goto(URL + '?view=watch')
        vps.wait_for_function("window.tqiWatch && tqiWatch.run.sock && tqiWatch.run.src.size === 5 && __bnUrls().length === 1 && __bySubs().length === 1 && __cbSubs().length === 1 && __okxSubs().length === 1", timeout=20000)
        vps.wait_for_timeout(600)
        R['vps_quellen'] = vps.evaluate("Object.fromEntries(tqiWatch.run.src)")
        need(R['vps_quellen'] == {'ADA': 'okx-perp', 'DOGE': 'binance-perp', 'ETH': 'binance-perp', 'QQQQ': 'bybit-perp', 'SOL': 'coinbase-spot'}, 'Wächter: Kurs-Quellen: ' + str(R['vps_quellen']))
        need(vps.evaluate("__bnUrls()") == ['wss://fstream.binance.com/market/stream?streams=dogeusdt@aggTrade/ethusdt@aggTrade/btcusdt@markPrice'], 'Wächter: Binance-Strom: ' + str(vps.evaluate("__bnUrls()")))
        need(vps.evaluate("[__bySubs(), __cbSubs(), __okxSubs()]") == [[['tickers.QQQQUSDT']], [['SOL-USD']], [['ADA-USDT-SWAP']]], 'Wächter: Anmeldungen bei Bybit / Coinbase / OKX: ' + str(vps.evaluate("[__bySubs(), __cbSubs(), __okxSubs()]")))
        prev = vps.evaluate("Object.fromEntries(tqiWatch.run.prev)")
        R['vps_gemerkt'] = prev
        need(prev == {'SOL': 290, 'DOGE': 0.29}, 'Wächter: gemerkte Kurse (der alte ETH-Kurs stammt von Bybit und zählt nicht): ' + str(prev))
        vps.evaluate("tqiWatch.render()"); vps.wait_for_timeout(200)
        txt = vps.evaluate("document.querySelector('#wvMain').innerText")
        R['vps_anzeige'] = next((l for l in txt.split('\n') if 'live (' in l), '')
        need('live (Binance Perp · OKX Perp · Coinbase Spot · Bybit Perp)' in txt, 'Wächter: Anzeige der Börsen: ' + R['vps_anzeige'])
        need('Kurse von Binance Perp' in txt and 'USDT-Perpetuals von Bybit' not in txt, 'Wächter: Hinweistext nennt noch Bybit als Quelle')
        n_ph = len(phone())
        # ETH: erster Binance-Kurs über der Linie löst nicht aus (kein Vergleich mit dem Bybit-Kurs von vor dem Neustart)
        vps.evaluate("__bn('ETHUSDT', 3002)"); vps.wait_for_timeout(300)
        need(vps.evaluate("tqiWatch.run.pending.size") == 0, 'Wächter: falscher Alarm aus dem gemerkten Bybit-Kurs')
        vps.evaluate("__bn('ETHUSDT', 2996)"); vps.evaluate("__bn('ETHUSDT', 3002)")
        # SOL und DOGE: Durchbruch in der Pause – der gemerkte Kurs derselben Börse zählt
        vps.evaluate("__cb('SOL-USD', 301)"); vps.evaluate("__bn('DOGEUSDT', 0.31)")
        # QQQQ über Bybit, ADA über OKX
        vps.evaluate("__by('QQQQUSDT', 4)"); vps.evaluate("__by('QQQQUSDT', 6)")
        vps.evaluate("__okx('ADA-USDT-SWAP', 1.9)"); vps.evaluate("__okx('ADA-USDT-SWAP', 2.1)")
        vps.wait_for_timeout(6800)
        msgs = [x['message'] for x in phone()[n_ph:]]
        R['vps_handy'] = msgs
        need(len(msgs) == 5 and all(any(c in m for m in msgs) for c in ['ETH ↑', 'SOL ↑', 'DOGE ↑', 'QQQQ ↑', 'ADA ↑']), 'Wächter: Handy-Nachrichten: ' + str(msgs))
        need(len(sync_msgs('tqiw-abcdefghjkmn', 'fired')) == 5, 'Wächter: Meldungen an die Geräte: ' + str(len(sync_msgs('tqiw-abcdefghjkmn', 'fired'))))
        # alle ausgelöst: keine Kurs-Verbindung mehr offen
        vps.wait_for_function("__bnUrls().length === 0 && __bySubs().length === 0 && __cbSubs().length === 0 && __okxSubs().length === 0", timeout=8000)
        vps.screenshot(path=os.path.join(OUT, 'v1920b_02_waechter.png'))
        ctx.close()
        # Lebenszeichen, Coins ohne Kurs, hängende Verbindungen
        wv2 = {**wv, 'px': {}}
        ctx = context(preset({'tqi-charts:watcher': wv2, 'tqi-charts:bn-perps': {'t': now, 's': e2e.PERPS}}))
        vps = page_of(ctx, 'vps2')
        vps.goto(URL + '?view=watch')
        vps.wait_for_function("window.tqiWatch && tqiWatch.run.sock && tqiWatch.run.src.size === 5 && __bnUrls().length === 1 && __bySubs().length === 1", timeout=20000)
        vps.wait_for_timeout(500)
        vps.evaluate("__bn('ETHUSDT', 2990)"); vps.wait_for_timeout(100)
        # eine Minute lang nichts → „verbinde …“; das Lebenszeichen von Binance allein hält die Anzeige auf „live“
        vps.evaluate("tqiWatch.run.lastTick = Date.now() - 120000; tqiWatch.run.lastAny = Date.now() - 120000; tqiWatch.render()")
        t1 = vps.evaluate("document.querySelector('#wvMain .wv-kv b').textContent")
        vps.evaluate("__beat()"); vps.evaluate("tqiWatch.render()")
        t2 = vps.evaluate("document.querySelector('#wvMain .wv-kv b').textContent")
        R['lebenszeichen'] = [t1[:40], t2[:60]]
        need('verbinde' in t1 and t2.startswith('live ('), 'Lebenszeichen: ' + str(R['lebenszeichen']))
        need(vps.evaluate("tqiWatch.run.prev.size") == 1, 'das Lebenszeichen wurde als Kurs gewertet')
        # Coins ohne Kurs: bei Bybit sofort (dort kommt sonst laufend etwas), ruhige Coins bei Binance / Coinbase / OKX erst nach 5 Minuten
        miss = vps.evaluate("[tqiWatch.run.sock.missing(0).sort(), tqiWatch.run.sock.missing(20000)]")
        need(miss == [['QQQQ'], []], 'Coins ohne Kurs: ' + str(miss))
        # hängende Verbindungen: nach einer Minute Stille die Ströme mit Lebenszeichen (Binance, Bybit), nach fünf alle
        rv = vps.evaluate("[tqiWatch.run.sock.revive(Date.now() + 1000), tqiWatch.run.sock.revive(Date.now() + 70000), tqiWatch.run.sock.revive(Date.now() + 6 * 60000)]")
        R['neu_verbunden'] = rv
        need(rv[0] == 0 and rv[1] == 2 and rv[2] >= 2, 'hängende Verbindungen neu aufbauen: ' + str(rv))
        vps.wait_for_function("__bnUrls().length === 1 && __bySubs().length === 1 && __cbSubs().length === 1 && __okxSubs().length === 1", timeout=10000)
        vps.evaluate("__bn('ETHUSDT', 2991)"); vps.evaluate("__bn('ETHUSDT', 3003)"); vps.wait_for_timeout(300)
        need(vps.evaluate("tqiWatch.run.pending.has('vE')"), 'nach dem Neu-Verbinden löst der ETH-Alarm nicht aus')
        # gemerkte Kurse tragen jetzt die Börse
        vps.evaluate("tqiWatch.tick()"); vps.wait_for_timeout(1200)
        px = vps.evaluate("JSON.parse(localStorage.getItem('tqi-charts:watcher')).px")
        need(px.get('ETH', [0, 0, ''])[2] == 'binance-perp', 'gemerkter Kurs ohne Börse: ' + str(px))
        ctx.close()
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:12]
    R['probleme'] = bad
    print(json.dumps(R, indent=1, ensure_ascii=False))
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
