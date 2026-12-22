# Tests für Version 1.9.7, Teil 3: Alarme ohne PC (Alarm-Wächter im Browser des VPS)
# Zwei getrennte Browser (PC und VPS), dazwischen ein nachgebautes ntfy (Themen mit Nachrichten-Speicher).
#  - PC schaltet ein, schickt die Alarm-Liste; Wächter koppelt per Code und übernimmt die Alarme (ohne NQ)
#  - Nachfragen (Ping) → Antwort des Wächters → Anzeige „Wächter aktiv (n)“
#  - PC aus: Wächter löst aus, schickt die Handy-Nachricht, meldet es dem PC; der PC markiert den Alarm als ausgelöst
#    und schreibt ihn mit „VPS“ in den Verlauf
#  - PC an: PC meldet zuerst, der Wächter schickt keine zweite Handy-Nachricht
#  - wieder scharf schalten, neuer Alarm, gelöschter Alarm kommen beim Wächter an
#  - Wächter merkt sich die Kopplung über einen Neustart; Kurs von vor dem Neustart zählt (Durchbruch in der Pause)
#  - ntfy nimmt nichts an → Fehler wird angezeigt
# Aufruf: python3 test/v197c.py  → Screenshots in test/out/v197c2_*.png
import json, os, re, sys, time
from urllib.parse import urlparse, parse_qs
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, route_handler
from v16 import FAKE_WS, LAST
import v193b
from playwright.sync_api import sync_playwright

URL = 'http://tqi.test:8765/index.html'
V = {'tplV': 2, 'colorsV': 2, 'btV': 3, 'paintV': 1, 'hvbV': 1, 'vwapV': 1, 'levelsV': 1, 'tvwapV': 2, 'rvwapV': 1, 'bandsV': 1, 'shareV': 1, 'favLowCorr': 2, 'favLowCorrAtas': 1}
MAIN = {**V, 'template': 'leer', 'theme': 'light', 'tf': '15m', 'rightOpen': True, 'rightPanel': 'alerts', 'market': 'binance-perp', 'base': 'BTC', 'symMem': False, 'tabsOn': False,
        'indicators': [], 'levelAlerts': {'push': True}}
PHONE = 'tqi-handythema1234'
PRESET = "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); localStorage.setItem('tqi-charts:v1', %s); localStorage.setItem('tqi-charts:push', %s); }" % (json.dumps(json.dumps(MAIN)), json.dumps(json.dumps({'ntfy': PHONE})))

STORE, COUNT, FAIL, POLLS = {}, [0], {'on': False}, []
def ntfy(route):
    rq = route.request; u = urlparse(rq.url); parts = u.path.strip('/').split('/')
    H = {'access-control-allow-origin': '*'}
    if rq.method == 'POST' and len(parts) == 1:
        if FAIL['on']: return route.fulfill(status=429, content_type='application/json', headers=H, body=json.dumps({'code': 42901, 'http': 429, 'error': 'limit reached: too many requests'}))
        COUNT[0] += 1
        msg = {'id': 'm%06d' % COUNT[0], 'time': int(time.time()), 'event': 'message', 'topic': parts[0], 'message': rq.post_data or '', '_q': u.query}
        STORE.setdefault(parts[0], []).append(msg)
        return route.fulfill(status=200, content_type='application/json', headers=H, body=json.dumps(msg))
    if rq.method == 'GET' and len(parts) == 2 and parts[1] == 'json':
        since = parse_qs(u.query).get('since', ['all'])[0]
        POLLS.append(since)
        # wie ntfy: since als Unix-Zeit (Sekunden) → alles ab dieser Zeit; „12h“ / „all“ → alles
        lst = [x for x in STORE.get(parts[0], []) if not since.isdigit() or x['time'] >= int(since)]
        return route.fulfill(status=200, content_type='application/x-ndjson', headers=H, body=''.join(json.dumps({k: v for k, v in x.items() if k != '_q'}) + '\n' for x in lst))
    return route.fulfill(status=404, content_type='application/json', headers=H, body='{"error":"not found"}')
phone = lambda: [x for x in STORE.get(PHONE, [])]
def sync_msgs(topic, kind=None): return [json.loads(x['message']) for x in STORE.get(topic, []) if kind is None or json.loads(x['message']).get('k') == kind]


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    def need(ok, msg):
        if not ok: bad.append(msg)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        def context(preset):
            c = browser.new_context(viewport={'width': 1500, 'height': 900}, locale='de-DE', timezone_id='Europe/Berlin')
            c.add_init_script(FAKE_WS.replace('%LAST%', str(LAST)))
            if preset: c.add_init_script(preset)
            c.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), route_handler)
            c.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
            c.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
            c.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), v193b.other)
            c.route(re.compile(r'https://ntfy\.sh/.*'), ntfy)
            return c
        log = lambda tag: (lambda m: errors.append(f'[{tag}] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        pc_ctx, vps_ctx = context(PRESET), context(None)
        pc = pc_ctx.new_page(); pc.on('console', log('pc')); pc.on('pageerror', lambda e: errors.append(f'[pageerror pc] {e}')); pc.on('dialog', lambda d: d.accept())
        pc.goto(URL); pc.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=30000); pc.wait_for_timeout(1500)
        last = pc.evaluate("tqi.bars[tqi.bars.length - 1].c")
        up = round(last * 1.01, 1)
        # drei Alarme: BTC (offener Chart), HYPE und ETH (andere Coins)
        pc.evaluate(f"(() => {{ const it = tqi.drawings.addAt('alert', {up}); it.cond = 'up'; it.note = 'Ausbruch'; tqi.drawings._changed(); tqi.ui.addAlertFor('HYPE', 60, 'pW VAL'); tqi.ui.addAlertFor('ETH', 4000, ''); }})()")
        pc.wait_for_timeout(600)
        ids = pc.evaluate("Object.fromEntries(['BTC', 'HYPE', 'ETH'].map(b => [b, JSON.parse(localStorage.getItem('tqi-charts:draw:' + b)).find(x => x.type === 'alert').id]))")
        need(pc.evaluate("tqi.remoteWatch.status().state") == 'off' and 'Geräte verbinden' in pc.evaluate("document.querySelector('#apRemote').textContent"), 'Am Anfang nicht „aus“')
        # ---------- einschalten (Dialog)
        pc.click('#apRemote'); pc.wait_for_timeout(400)
        pc.screenshot(path=os.path.join(OUT, 'v197c2_01_dialog_aus.png'))
        pc.click('#rwOn'); pc.wait_for_timeout(600)   # Klick auf das Häkchen
        pc.wait_for_function("tqi.remoteWatch.on && !!tqi.remoteWatch.cfg.listT", timeout=20000)
        topic = pc.evaluate("tqi.remoteWatch.cfg.topic")
        R['thema'] = bool(re.match(r'^tqiw-[a-z2-9]{12}$', topic))
        need(R['thema'], 'Abgleich-Thema hat nicht die erwartete Form')
        lists = sync_msgs(topic, 'list')
        R['liste'] = lists[-1]['a'] if lists else None
        need(lists and sorted([r[1], r[2], r[3], r[4]] for r in lists[-1]['a']) == sorted([['BTC', up, 'u', 'Ausbruch'], ['HYPE', 60, 'c', 'pW VAL'], ['ETH', 4000, 'c', '']]), 'Alarm-Liste an den Wächter falsch: ' + str(R['liste']))
        code = pc.evaluate("tqi.remoteWatch.code()")
        need(code.startswith('TQIW1.') and PHONE not in code and topic not in code, 'Kopplungs-Code hat nicht die erwartete Form (oder enthält die Themen im Klartext)')
        pc.keyboard.press('Escape'); pc.wait_for_timeout(300)

        # ---------- Wächter koppeln (anderer Browser)
        vps = vps_ctx.new_page(); vps.on('console', log('vps')); vps.on('pageerror', lambda e: errors.append(f'[pageerror vps] {e}')); vps.on('dialog', lambda d: d.accept())
        vps.goto(URL + '?view=watch'); vps.wait_for_function('window.tqiWatch', timeout=20000); vps.wait_for_timeout(500)
        vps.screenshot(path=os.path.join(OUT, 'v197c2_02_waechter_koppeln.png'))
        vps.fill('#wvCode', 'Unsinn'); vps.click('#wvPair'); vps.wait_for_timeout(200)
        need('kein Kopplungs-Code' in vps.evaluate("document.querySelector('#wvPairMsg').textContent"), 'Falscher Code wird nicht abgelehnt')
        vps.fill('#wvCode', '  ' + code + '\n'); vps.click('#wvPair')
        vps.wait_for_function("tqiWatch.state.items.length === 3", timeout=20000); vps.wait_for_timeout(500)
        R['waechter_liste'] = vps.evaluate("tqiWatch.state.items.map(o => [o.base, o.p, o.cond, o.note]).sort()")
        need(vps.evaluate("tqiWatch.state.push.ntfy") == PHONE and vps.evaluate("tqiWatch.state.topic") == topic, 'Wächter hat Thema / Handy nicht aus dem Code übernommen')
        need(R['waechter_liste'] == sorted([['BTC', up, 'up', 'Ausbruch'], ['HYPE', 60, 'cross', 'pW VAL'], ['ETH', 4000, 'cross', '']]), 'Wächter hat die Alarme nicht übernommen: ' + str(R['waechter_liste']))
        # ---------- Nachfragen → Antwort
        pc.evaluate("tqi.remoteWatch.ping()"); pc.wait_for_timeout(700)
        need(pc.evaluate("tqi.remoteWatch.status().state") == 'wait', 'Nach dem Fragen nicht „wartet“: ' + pc.evaluate("tqi.remoteWatch.status().state"))
        vps.evaluate("tqiWatch.sync()"); vps.wait_for_timeout(800)
        pc.evaluate("tqi.remoteWatch.tick(true)"); pc.wait_for_timeout(800)
        R['status'] = pc.evaluate("tqi.remoteWatch.status()")
        need(R['status']['state'] == 'ok' and R['status']['n'] == 3, 'Wächter wird nicht als aktiv gezeigt: ' + str(R['status']))
        pc.evaluate("tqi.ui._apSig = ''; tqi.ui.renderAlertsPanel()"); pc.wait_for_timeout(300)
        need(pc.evaluate("document.querySelector('#apRemote').textContent") == 'Ohne PC: Wächter aktiv (3)', 'Knopf in der Alarm-Leiste falsch: ' + pc.evaluate("document.querySelector('#apRemote').textContent"))
        pc.click('#apRemote'); pc.wait_for_timeout(500); pc.screenshot(path=os.path.join(OUT, 'v197c2_03_dialog_aktiv.png')); pc.keyboard.press('Escape'); pc.wait_for_timeout(300)

        # ---------- A) PC „aus“ (reagiert nicht): der Wächter löst HYPE aus
        n_phone = len(phone())
        vps.evaluate("tqiWatch.check('HYPE', 61.2); tqiWatch.check('HYPE', 59.8)")
        vps.wait_for_timeout(1500)
        need(len(phone()) == n_phone, 'Wächter schickt sofort statt nach der Wartezeit')
        vps.wait_for_timeout(5500)
        ph = phone()[n_phone:]
        R['handy_vps'] = [[x['message'], x['_q']] for x in ph]
        need(len(ph) == 1 and 'Alarm: HYPE ↓ 60' in ph[0]['message'] and 'pW VAL' in ph[0]['message'] and 'Kurs 59,8' in ph[0]['message'] and 'priority=5' in ph[0]['_q'], 'Handy-Nachricht vom Wächter falsch: ' + str(R['handy_vps']))
        fired = [m for m in sync_msgs(topic, 'fired') if m.get('by') == 'vps']
        need(len(fired) == 1 and fired[0]['id'] == ids['HYPE'] and fired[0]['px'] == 59.8 and fired[0]['up'] == 0, 'Meldung an den PC falsch: ' + str(fired))
        need(vps.evaluate("tqiWatch.state.items.filter(o => !tqiWatch.state.fired[o.id]).length") == 2, 'Wächter führt den Alarm weiter als aktiv')
        vps.evaluate("tqiWatch.render()"); vps.screenshot(path=os.path.join(OUT, 'v197c2_04_waechter_ausgeloest.png'))
        # PC kommt wieder: übernimmt die Meldung
        pc.evaluate("tqi.remoteWatch.tick(true)"); pc.wait_for_timeout(1000)
        hy = pc.evaluate("JSON.parse(localStorage.getItem('tqi-charts:draw:HYPE')).find(x => x.type === 'alert')")
        R['pc_hype'] = [bool(hy.get('fired')), abs(hy.get('fired', 0) - fired[0]['t']) < 5]
        need(R['pc_hype'] == [True, True], 'PC markiert den Alarm nicht mit der Zeit des Wächters als ausgelöst: ' + str(hy))
        pc.evaluate("tqi.ui._apSig = ''; tqi.ui.renderAlertsPanel()"); pc.wait_for_timeout(300)
        hist = pc.evaluate("[...document.querySelectorAll('#apHist .ap-hrow')].map(r => [r.dataset.hb, r.querySelector('.ap-hx').innerText.trim(), !!r.querySelector('.ap-hk.vps')])")
        R['verlauf_pc'] = hist
        need(len(hist) == 1 and hist[0][0] == 'HYPE' and hist[0][2] is True and 'HYPE ↓ 60' in hist[0][1] and 'Kurs 59,8' in hist[0][1], 'Verlauf am PC zeigt die Meldung des Wächters nicht: ' + str(hist))
        need(len(phone()) == n_phone + 1, 'PC schickt zusätzlich eine Handy-Nachricht für den Alarm des Wächters')
        pc.screenshot(path=os.path.join(OUT, 'v197c2_05_pc_verlauf_vps.png'))

        # ---------- B) PC an: PC meldet zuerst, Wächter schickt nichts
        n_phone = len(phone())
        pc.evaluate(f"tqi.alerts.lastPrice = {last}; tqi.alerts.check({round(up + 20, 1)})"); pc.wait_for_timeout(1200)
        if pc.evaluate("!!document.querySelector('.tqi-bell-stop')"): pc.click('.tqi-bell-stop')
        need(len(phone()) == n_phone + 1 and 'BTCUSDT.P ↑' in phone()[-1]['message'], 'PC schickt bei seinem eigenen Alarm keine Handy-Nachricht: ' + str([x['message'] for x in phone()[n_phone:]]))
        need(any(m.get('by') == 'pc' and m['id'] == ids['BTC'] for m in sync_msgs(topic, 'fired')), 'PC meldet seinen Alarm nicht an den Wächter')
        vps.evaluate(f"tqiWatch.check('BTC', {last}); tqiWatch.check('BTC', {round(up + 20, 1)})")
        vps.wait_for_timeout(6500)
        R['handy_doppelt'] = len(phone()) - n_phone
        need(len(phone()) == n_phone + 1, f'Doppelte Handy-Nachricht: {len(phone()) - n_phone} statt 1')
        need(vps.evaluate(f"!!tqiWatch.state.fired['{ids['BTC']}']"), 'Wächter hat den Alarm des PCs nicht abgehakt')
        need(len([m for m in sync_msgs(topic, 'fired') if m.get('by') == 'vps']) == 1, 'Wächter meldet den schon gemeldeten Alarm noch einmal')

        # ---------- C) wieder scharf schalten, neuer und gelöschter Alarm
        pc.wait_for_timeout(2600)
        pc.evaluate("tqi.ui._apSig = ''; tqi.ui.renderAlertsPanel()"); pc.wait_for_timeout(300)
        pc.click(f'.ap-row[data-id="{ids["HYPE"]}"] [data-arm]'); pc.wait_for_timeout(400)
        pc.evaluate("tqi.ui.addAlertFor('SOL', 150, 'neu')"); pc.wait_for_timeout(300)
        pc.click(f'.ap-row[data-id="{ids["ETH"]}"]'); pc.wait_for_timeout(100)
        pc.evaluate(f"(() => {{ const k = 'tqi-charts:draw:ETH'; localStorage.setItem(k, JSON.stringify(JSON.parse(localStorage.getItem(k)).filter(x => x.id !== '{ids['ETH']}'))); tqi.alertWatch.refresh(); }})()")
        pc.wait_for_function("tqi.state.base === 'ETH' && tqi.bars.length > 50", timeout=20000)
        pc.wait_for_timeout(600)
        pc.evaluate("tqi.remoteWatch.publishList()"); pc.wait_for_timeout(1200)
        vps.evaluate("tqiWatch.sync()"); vps.wait_for_timeout(800)
        R['nach_aenderung'] = vps.evaluate("tqiWatch.state.items.filter(o => !tqiWatch.state.fired[o.id]).map(o => [o.base, o.p]).sort()")
        need(R['nach_aenderung'] == [['HYPE', 60], ['SOL', 150]], 'Änderungen am PC kommen beim Wächter nicht richtig an: ' + str(R['nach_aenderung']))

        # ---------- D) Neustart des Wächters: Kopplung bleibt; Durchbruch während der Pause löst beim ersten Kurs aus
        vps.evaluate("tqiWatch.check('SOL', 160); tqiWatch.tick()"); vps.wait_for_timeout(800)
        vps.reload(); vps.wait_for_function('window.tqiWatch', timeout=20000); vps.wait_for_timeout(1500)
        need(vps.evaluate("tqiWatch.state.topic") == topic and vps.evaluate("tqiWatch.state.items.length") == 2 and vps.evaluate("!document.querySelector('#wvCode')"), 'Wächter hat die Kopplung nach dem Neustart verloren')
        n_phone = len(phone())
        vps.evaluate("tqiWatch.check('SOL', 148)"); vps.wait_for_timeout(6500)
        R['nach_neustart'] = [x['message'] for x in phone()[n_phone:]]
        need(len(R['nach_neustart']) == 1 and 'SOL ↓ 150' in R['nach_neustart'][0], 'Durchbruch während der Pause wird nach dem Neustart nicht gemeldet: ' + str(R['nach_neustart']))
        vps.evaluate("tqiWatch.render()"); vps.screenshot(path=os.path.join(OUT, 'v197c2_06_waechter_nach_neustart.png'))
        R['protokoll'] = vps.evaluate("tqiWatch.state.log.map(l => l.x)")

        # ---------- E) ntfy nimmt nichts an
        FAIL['on'] = True
        pc.evaluate("tqi.remoteWatch.ping()"); pc.wait_for_timeout(800)
        R['fehler'] = pc.evaluate("tqi.remoteWatch.status()")
        need(R['fehler']['state'] == 'err' and 'too many requests' in (R['fehler']['err'] or ''), 'Fehler von ntfy wird nicht gezeigt: ' + str(R['fehler']))
        pc.evaluate("tqi.ui._apSig = ''; tqi.ui.renderAlertsPanel()"); pc.wait_for_timeout(200)
        FAIL['on'] = False
        pc.evaluate("tqi.remoteWatch.tick(true)"); pc.wait_for_timeout(900)
        need(pc.evaluate("tqi.remoteWatch.status().state") != 'err', 'Fehler bleibt stehen, obwohl ntfy wieder annimmt')
        # Abgleich fragt nach Zeit (nie nach einer Kennung, die verfallen sein könnte) und beim ersten Mal nach „12h“
        R['abfragen'] = [POLLS[0], all(x == '12h' or x.isdigit() for x in POLLS), len(POLLS)]
        need(POLLS[0] == '12h' and R['abfragen'][1] and any(x.isdigit() for x in POLLS), 'Abgleich fragt nicht nach Zeit: ' + str(POLLS[:6]))
        # ausschalten: als Letztes geht eine leere Liste raus (der Wächter prüft die Alarme dieses Geräts dann nicht mehr), danach nichts mehr
        n_sync = len(STORE.get(topic, []))
        pc.evaluate("tqi.remoteWatch.disable(); tqi.ui.addAlertFor('XRP', 2, ''); tqi.remoteWatch.publishList(true)"); pc.wait_for_timeout(800)
        after = [json.loads(x['message']) for x in STORE.get(topic, [])[n_sync:]]
        R['nach_ausschalten'] = [[d.get('k'), len(d.get('a', []))] for d in after]
        need(R['nach_ausschalten'] == [['list', 0]] and pc.evaluate("tqi.remoteWatch.status().state") == 'off', 'Nach dem Ausschalten geht nicht genau eine leere Liste raus: ' + str(R['nach_ausschalten']))
        vps.evaluate("tqiWatch.sync()"); vps.wait_for_timeout(600)
        R['waechter_nach_ausschalten'] = vps.evaluate("tqiWatch.state.items.length")
        need(R['waechter_nach_ausschalten'] == 0, 'Wächter prüft nach dem Ausschalten weiter: ' + str(R['waechter_nach_ausschalten']))
        browser.close()
    srv.shutdown()
    R['fehler_konsole'] = errors[:10]
    R['probleme'] = bad
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str)[:6000])
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
