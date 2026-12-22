# Tests für Version 1.9.9: Alarme auf allen Geräten – PC, Handy und Wächter (VPS) über ein nachgebautes ntfy
#  1) Verbinden: PC schaltet ein (QR-Code + Geräte-Code ohne Handy-Thema), Handy öffnet den Link vom QR-Code und verbindet sich;
#     der Code verschwindet aus der Adresse; Wächter wird mit dem Wächter-Code gekoppelt und lehnt den Geräte-Code ab
#  2) Alarm am Handy gesetzt (Liste geht sofort raus, auch wenn die Seite gleich in den Hintergrund geht) → PC und Wächter
#     kennen ihn; die Alarm-Leiste am PC zeigt ihn unter „Andere Geräte“
#  3) PC offen, Handy-Alarm löst am PC aus: PC klingelt, schickt nach kurzer Wartezeit aufs Handy, Handy übernimmt
#     („von PC gemeldet“), der Wächter schickt nichts doppelt
#  4) nur der Wächter prüft: Handy-Alarm löst dort aus → Nachricht aufs Handy, PC klingelt („vom Wächter gemeldet“), Handy übernimmt
#  5) Handy offen und löst selbst aus, hat aber keine Handy-Nachricht eingerichtet (ps = 0) → der Wächter schickt; PC meldet es
#  6) Alarm am PC gesetzt, PC löst aus → Handy-Nachricht vom PC, offenes Handy meldet ihn („von PC gemeldet“), Wächter still
#  7) beide Geräte prüfen denselben Handy-Alarm gleichzeitig → genau eine Handy-Nachricht
#  8) Live-Verbindung: eine neue Nachricht im Thema löst sofort einen Abgleich aus (ohne Warten auf die 30 Sekunden)
#  9) Gerät entfernen (PC) und Ausschalten (Handy): Alarme des Geräts verschwinden bei den anderen und beim Wächter
# 10) Verträglichkeit: Liste und Meldung im Format von 1.9.7/1.9.8 (ohne Gerät, ohne ps); alter Wächter-Stand wird übernommen;
#     zweites Gerät verbindet sich über den eingefügten Code
# Aufruf: python3 test/v199.py  → Screenshots in test/out/v199_*.png
import base64, json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, route_handler
from v16 import FAKE_WS, LAST
import v193b
from v197c import ntfy, PRESET, PHONE, STORE, POLLS, MAIN, phone, sync_msgs, URL
from playwright.sync_api import sync_playwright

PRESET_PHONE = "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); localStorage.setItem('tqi-charts:v1', %s); }" % json.dumps(json.dumps({**MAIN, 'rightOpen': False}))
# Live-Verbindung zu ntfy nachgebaut: __ntfyLive() meldet „neue Nachricht“; Klingeln nur mitzählen
NTFY_WS = r"""
(() => {
  const Prev = window.WebSocket; const socks = new Set();
  class NtfyWS {
    constructor(url) { this.url = url; this.readyState = 0; this.onopen = this.onmessage = this.onclose = this.onerror = null; socks.add(this); setTimeout(() => { this.readyState = 1; this.onopen && this.onopen({}); this._emit({ event: 'open' }); }, 40); }
    _emit(o) { if (this.readyState === 1 && this.onmessage) this.onmessage({ data: JSON.stringify(o) }); }
    send() {} close() { this.readyState = 3; socks.delete(this); this.onclose && this.onclose({}); }
  }
  const W = function (url, ...r) { return String(url).startsWith('wss://ntfy.sh/') ? new NtfyWS(url) : new Prev(url, ...r); };
  W.OPEN = 1; window.WebSocket = W;
  window.__ntfyLive = () => { let n = 0; for (const s of socks) { s._emit({ event: 'message', id: 'x' + Date.now() }); n++; } return n; };
  window.__ntfySocks = () => [...socks].map(s => s.url);
})();
"""
HOOK = "(() => { window.__rings = []; tqi.alerts.ring = (t) => { window.__rings.push(t); }; })()"
ALOG = "JSON.parse(localStorage.getItem('tqi-charts:alarm-log') || '[]')"


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    def need(ok, msg):
        if not ok: bad.append(msg)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        def context(preset, mobile=False):
            kw = dict(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True) if mobile else dict(viewport={'width': 1500, 'height': 900})
            c = browser.new_context(locale='de-DE', timezone_id='Europe/Berlin', **kw)
            c.add_init_script(FAKE_WS.replace('%LAST%', str(LAST)))
            c.add_init_script(NTFY_WS)
            if preset: c.add_init_script(preset)
            c.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), route_handler)
            c.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
            c.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
            c.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), v193b.other)
            c.route(re.compile(r'https://ntfy\.sh/.*'), ntfy)
            return c
        log = lambda tag: (lambda m: errors.append(f'[{tag}] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        def page(ctx, tag, url=URL):
            p = ctx.new_page(); p.on('console', log(tag)); p.on('pageerror', lambda e: errors.append(f'[pageerror {tag}] {e}')); p.on('dialog', lambda d: d.accept())
            p.goto(url)
            return p
        def ready(p):
            p.wait_for_function('window.tqi && tqi.bars.length > 100 && tqi.alertWatch.lead', timeout=30000); p.wait_for_timeout(900); p.evaluate(HOOK)
        def kick(*pages, wait=900):
            for p in pages: p.evaluate("window.__ntfyLive && __ntfyLive()")
            pages[0].wait_for_timeout(wait)
        def vsync(wait=700):
            vps.evaluate("tqiWatch.sync()"); vps.wait_for_timeout(wait)
        fired_of = lambda p, base: p.evaluate("(b) => (JSON.parse(localStorage.getItem('tqi-charts:draw:' + b) || '[]').find(x => x.type === 'alert') || {}).fired || 0", base)
        alog = lambda p: p.evaluate(ALOG)
        rings = lambda p: p.evaluate("window.__rings.slice()")

        # ================================================================ 1) Verbinden
        pc = page(context(PRESET), 'pc'); ready(pc)
        pc.evaluate("tqi.ui.addAlertFor('HYPE', 60, 'pW VAL')"); pc.wait_for_timeout(400)
        pc.click('#apRemote'); pc.wait_for_timeout(400)
        R['dialog_aus'] = pc.evaluate("[!!document.querySelector('#rwJoinIn'), !!document.querySelector('#rwQr'), document.querySelector('#rwCode')?.disabled]")
        need(R['dialog_aus'] == [True, False, True], 'Dialog im ausgeschalteten Zustand falsch: ' + str(R['dialog_aus']))
        pc.click('#rwOn'); pc.wait_for_function("tqi.remoteWatch.on && !!tqi.remoteWatch.cfg.listT", timeout=20000); pc.wait_for_timeout(400)
        topic = pc.evaluate("tqi.remoteWatch.cfg.topic"); pc_dev = pc.evaluate("tqi.remoteWatch.cfg.dev")
        join = pc.evaluate("tqi.remoteWatch.joinCode()"); wcode = pc.evaluate("tqi.remoteWatch.code()")
        inner = json.loads(base64.urlsafe_b64decode(join.split('.')[1] + '=='))
        R['geraete_code'] = [join.startswith('TQIJ1.'), sorted(inner.keys()), inner.get('s') == topic]
        need(R['geraete_code'] == [True, ['s', 'v'], True] and PHONE not in base64.urlsafe_b64decode(join.split('.')[1] + '==').decode(), 'Geräte-Code enthält mehr als das Abgleich-Thema: ' + str(R['geraete_code']))
        R['dialog_an'] = pc.evaluate("[!!document.querySelector('#rwQr svg'), !!document.querySelector('#rwJoinCopy'), !document.querySelector('#rwCode').disabled, document.querySelector('.rw-stat').textContent.slice(0, 26)]")
        need(R['dialog_an'][:3] == [True, True, True] and ('noch nicht eingerichtet' in R['dialog_an'][3] or 'frage den Wächter' in R['dialog_an'][3]), 'Dialog im eingeschalteten Zustand falsch: ' + str(R['dialog_an']))
        pc.screenshot(path=os.path.join(OUT, 'v199_01_pc_dialog.png'))
        pc.keyboard.press('Escape'); pc.wait_for_timeout(200)
        pl = sync_msgs(topic, 'list')[-1]
        need(pl.get('dv') == pc_dev and pl.get('dn') == 'PC' and [r[1] for r in pl['a']] == ['HYPE'], 'Liste des PCs ohne Gerät / falsch: ' + str(pl))
        need(pc.evaluate("tqi.remoteWatch.status().state") in ('solo', 'wait') and 'ohne Wächter' in pc.evaluate("(tqi.ui._apSig = '', tqi.ui.renderAlertsPanel(), tqi.remoteWatch.pingT = 0, tqi.ui._apSig = '', tqi.ui.renderAlertsPanel(), document.querySelector('#apRemote').textContent)"), 'Zustand ohne Wächter falsch: ' + pc.evaluate("document.querySelector('#apRemote').textContent"))

        # Wächter koppeln: Geräte-Code wird abgelehnt, Wächter-Code genommen
        vps = page(context(None), 'vps', URL + '?view=watch'); vps.wait_for_function('window.tqiWatch', timeout=20000); vps.wait_for_timeout(400)
        vps.fill('#wvCode', join); vps.click('#wvPair'); vps.wait_for_timeout(200)
        R['waechter_geraete_code'] = vps.evaluate("document.querySelector('#wvPairMsg').textContent")
        need('Verbinden eines Handys' in R['waechter_geraete_code'], 'Wächter nimmt den Geräte-Code an: ' + R['waechter_geraete_code'])
        vps.fill('#wvCode', wcode); vps.click('#wvPair'); vps.wait_for_function("tqiWatch.state.items.length === 1", timeout=20000)

        # Handy: Link vom QR-Code
        ph = page(context(PRESET_PHONE, mobile=True), 'handy', URL + '#w=' + join)
        ph.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=30000); ph.wait_for_selector('#jlYes', timeout=10000)
        R['handy_adresse'] = ph.evaluate("location.hash")
        need(R['handy_adresse'] == '' and not ph.evaluate("tqi.remoteWatch.on"), 'Code bleibt in der Adresse stehen oder verbindet ohne Rückfrage: ' + R['handy_adresse'])
        ph.screenshot(path=os.path.join(OUT, 'v199_02_handy_rueckfrage.png'))
        ph.tap('#jlYes'); ph.wait_for_function("tqi.remoteWatch.on", timeout=10000); ready(ph)
        ph_dev = ph.evaluate("tqi.remoteWatch.cfg.dev")
        R['handy'] = ph.evaluate("(s => [s.role, s.name, tqi.remoteWatch.cfg.topic])(tqi.remoteWatch.status())")
        need(R['handy'] == ['join', 'Handy', topic] and ph_dev != pc_dev, 'Handy nicht richtig verbunden: ' + str(R['handy']))
        need(not ph.evaluate("!!localStorage.getItem('tqi-charts:push')"), 'Handy hat Angaben fürs Handy bekommen, obwohl der Code keine enthält')

        # ================================================================ 2) Alarm am Handy: Liste geht sofort raus
        n0 = len(sync_msgs(topic, 'list'))
        t0 = time.time()
        ph.evaluate("tqi.ui.addAlertFor('SOL', 150, 'Handy-Test')")
        ph.wait_for_function("true", timeout=1000)
        while time.time() - t0 < 4 and len([m for m in sync_msgs(topic, 'list') if m.get('dv') == ph_dev and m['a']]) == 0: ph.wait_for_timeout(100)
        R['handy_liste_nach_s'] = round(time.time() - t0, 1)
        hl = [m for m in sync_msgs(topic, 'list') if m.get('dv') == ph_dev]
        need(hl and hl[-1]['dn'] == 'Handy' and [[r[1], r[2], r[4]] for r in hl[-1]['a']] == [['SOL', 150, 'Handy-Test']] and R['handy_liste_nach_s'] < 2.5, f"Handy-Liste nicht (schnell genug) geschickt: {R['handy_liste_nach_s']} s {hl[-1:] }")
        # Seite geht gleich nach dem Setzen in den Hintergrund: Liste trotzdem sofort raus
        ph.evaluate("(() => { tqi.ui.addAlertFor('XRP', 2.5, ''); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); })()")
        ph.wait_for_timeout(450)
        hl = [m for m in sync_msgs(topic, 'list') if m.get('dv') == ph_dev]
        R['handy_liste_hintergrund'] = sorted(r[1] for r in hl[-1]['a'])
        need(R['handy_liste_hintergrund'] == ['SOL', 'XRP'], 'Liste geht beim Wechsel in den Hintergrund nicht sofort raus: ' + str(R['handy_liste_hintergrund']))
        ph.evaluate("(() => { delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange')); })()"); ph.wait_for_timeout(600)
        # PC und Wächter kennen die Handy-Alarme
        kick(pc); vsync()
        R['pc_geraete'] = pc.evaluate("tqi.remoteWatch.status().devices.map(d => [d.name, d.n])")
        R['pc_fremd'] = pc.evaluate("tqi.remoteWatch.foreignList().map(o => [o.base, o.p, o.dev])")
        R['pc_prueft'] = pc.evaluate("[...tqi.alertWatch.items.keys()].sort()")
        need(R['pc_geraete'] == [['Handy', 2]] and R['pc_fremd'] == [['SOL', 150, 'Handy'], ['XRP', 2.5, 'Handy']] and R['pc_prueft'] == ['HYPE', 'SOL', 'XRP'], f"PC kennt die Handy-Alarme nicht: {R['pc_geraete']} {R['pc_fremd']} {R['pc_prueft']}")
        pc.evaluate("tqi.ui._apSig = ''; tqi.ui.renderAlertsPanel()"); pc.wait_for_timeout(250)
        R['pc_leiste'] = pc.evaluate("[...document.querySelectorAll('.ap-frow')].map(r => r.querySelector('.ap-main').textContent.replace(/\\s+/g, ' ').trim())")
        need(len(R['pc_leiste']) == 2 and 'SOL' in R['pc_leiste'][0] and 'Handy' in R['pc_leiste'][0], 'Alarm-Leiste zeigt die Handy-Alarme nicht: ' + str(R['pc_leiste']))
        pc.screenshot(path=os.path.join(OUT, 'v199_03_pc_andere_geraete.png'))
        R['waechter'] = vps.evaluate("tqiWatch.state.items.map(o => [o.base, o.dev]).sort()")
        need(R['waechter'] == [['HYPE', 'PC'], ['SOL', 'Handy'], ['XRP', 'Handy']], 'Wächter hat nicht beide Listen: ' + str(R['waechter']))
        ph.evaluate("tqi.remoteWatch.tick(true)"); ph.wait_for_timeout(800)
        need(ph.evaluate("tqi.remoteWatch.foreignList().map(o => [o.base, o.dev])") == [['HYPE', 'PC']], 'Handy kennt den PC-Alarm nicht')
        vps.evaluate("tqiWatch.render()"); vps.wait_for_timeout(200); vps.screenshot(path=os.path.join(OUT, 'v199_04_waechter_zwei_geraete.png'))

        # ================================================================ 3) PC offen: Handy-Alarm SOL löst am PC aus
        n_ph = len(phone())
        pc.evaluate("tqi.alertWatch.check('SOL', 151); tqi.alertWatch.check('SOL', 149)")
        vps.evaluate("tqiWatch.check('SOL', 151); tqiWatch.check('SOL', 149)")
        pc.wait_for_timeout(500)
        R['pc_klingelt_sofort'] = [rings(pc), len(phone()) - n_ph, [x['b'] + ':' + x.get('src', '') for x in alog(pc)]]
        need(len(rings(pc)) == 1 and 'SOL ↓ 150' in rings(pc)[0] and len(phone()) == n_ph, 'PC klingelt nicht sofort / schickt zu früh aufs Handy: ' + str(R['pc_klingelt_sofort']))
        pc.wait_for_timeout(2600)
        f = [m for m in sync_msgs(topic, 'fired') if m['id'] == hl[-1]['a'][0][0] or m.get('base') == 'SOL']
        R['pc_meldet'] = [[m.get('by'), m.get('dn'), m.get('ps'), m.get('base'), m.get('up')] for m in f]
        need(len(phone()) == n_ph + 1 and 'SOL ↓ 150' in phone()[-1]['message'] and R['pc_meldet'] == [['pc', 'PC', 1, 'SOL', 0]], f"PC schickt den Handy-Alarm nicht aufs Handy / meldet falsch: {len(phone()) - n_ph} {R['pc_meldet']}")
        ph.evaluate("tqi.remoteWatch.tick(true)"); ph.wait_for_timeout(900)
        R['handy_uebernimmt'] = [fired_of(ph, 'SOL') > 0, rings(ph), [[x['b'], x.get('src')] for x in alog(ph)]]
        need(R['handy_uebernimmt'][0] and len(rings(ph)) == 1 and [['SOL', 'dev']] == R['handy_uebernimmt'][2], 'Handy übernimmt den am PC ausgelösten Alarm nicht: ' + str(R['handy_uebernimmt']))
        vps.wait_for_timeout(3200); vsync()
        need(len(phone()) == n_ph + 1 and vps.evaluate("!!tqiWatch.state.fired[%s]" % json.dumps(f[0]['id'])), 'Wächter schickt doppelt oder kennt die Meldung nicht: ' + str(len(phone()) - n_ph))

        # ================================================================ 4) nur der Wächter prüft: XRP (Handy-Alarm)
        n_ph = len(phone()); nr_pc = len(rings(pc)); nr_ph = len(rings(ph))
        vps.evaluate("tqiWatch.check('XRP', 2.4); tqiWatch.check('XRP', 2.6)"); vps.wait_for_timeout(6200)
        need(len(phone()) == n_ph + 1 and 'XRP ↑ 2,5' in phone()[-1]['message'], 'Wächter schickt den Handy-Alarm nicht: ' + str([x['message'] for x in phone()[n_ph:]]))
        kick(pc, ph)
        R['pc_vom_waechter'] = [rings(pc)[nr_pc:], [[x['b'], x.get('src')] for x in alog(pc)][:1], len(phone()) - n_ph]
        need(len(rings(pc)) == nr_pc + 1 and 'XRP ↑ 2,5' in rings(pc)[-1] and R['pc_vom_waechter'][1] == [['XRP', 'vps']] and len(phone()) == n_ph + 1, 'PC meldet den vom Wächter ausgelösten Handy-Alarm nicht (oder schickt noch einmal): ' + str(R['pc_vom_waechter']))
        R['handy_vom_waechter'] = [fired_of(ph, 'XRP') > 0, len(rings(ph)) - nr_ph, [[x['b'], x.get('src')] for x in alog(ph)][:1]]
        need(R['handy_vom_waechter'] == [True, 1, [['XRP', 'vps']]], 'Handy übernimmt den Wächter-Alarm nicht: ' + str(R['handy_vom_waechter']))
        # ausgelöste Handy-Alarme: am PC als „ausgelöst“ gezeigt oder (sobald das Handy seine Liste neu geschickt hat) weg – geprüft wird nur noch HYPE
        R['pc_nach_ausloesen'] = [pc.evaluate("tqi.remoteWatch.foreignList().filter(o => !o.fired).length"), pc.evaluate("[...tqi.alertWatch.items.entries()].filter(([, l]) => l.length).map(([b]) => b).sort().join()")]
        need(R['pc_nach_ausloesen'] == [0, 'HYPE'], 'PC prüft ausgelöste Handy-Alarme weiter: ' + str(R['pc_nach_ausloesen']))

        # ================================================================ 5) Handy löst selbst aus, kann aber nicht schicken → Wächter schickt
        ph.evaluate("tqi.ui.addAlertFor('DOGE', 0.2, 'eigener')"); ph.wait_for_timeout(1500)
        kick(pc); vsync()
        n_ph = len(phone()); nr_pc = len(rings(pc)); nr_ph = len(rings(ph))
        ph.evaluate("tqi.alertWatch.check('DOGE', 0.19); tqi.alertWatch.check('DOGE', 0.21)"); ph.wait_for_timeout(700)
        fd = [m for m in sync_msgs(topic, 'fired') if m.get('base') == 'DOGE']
        R['handy_meldet'] = [[m.get('by'), m.get('dn'), m.get('ps'), m.get('note')] for m in fd]
        need(R['handy_meldet'] == [['pc', 'Handy', 0, 'eigener']] and len(rings(ph)) == nr_ph + 1 and len(phone()) == n_ph, 'Handy meldet den eigenen Alarm nicht mit ps = 0: ' + str(R['handy_meldet']))
        vsync(900)
        need(len(phone()) == n_ph + 1 and 'DOGE ↑ 0,2' in phone()[-1]['message'] and 'eigener' in phone()[-1]['message'], 'Wächter schickt nicht, obwohl das Handy nicht konnte: ' + str([x['message'] for x in phone()[n_ph:]]))
        R['waechter_protokoll'] = vps.evaluate("tqiWatch.state.log[0].x")
        need('gemeldet von Handy' in R['waechter_protokoll'], 'Wächter-Protokoll nennt das Gerät nicht: ' + R['waechter_protokoll'])
        kick(pc)
        need(len(rings(pc)) == nr_pc + 1 and 'DOGE ↑ 0,2' in rings(pc)[-1] and len(phone()) == n_ph + 1, 'PC meldet den am Handy ausgelösten Alarm nicht (oder schickt noch einmal)')
        vsync(); need(len(phone()) == n_ph + 1, 'Wächter schickt denselben Alarm zweimal')

        # ================================================================ 6) Alarm am PC gesetzt, PC löst aus
        n_ph = len(phone()); nr_ph = len(rings(ph))
        pc.evaluate("tqi.alertWatch.check('HYPE', 61); tqi.alertWatch.check('HYPE', 59.5)")
        vps.evaluate("tqiWatch.check('HYPE', 61); tqiWatch.check('HYPE', 59.5)")
        pc.wait_for_timeout(900)
        fh = [m for m in sync_msgs(topic, 'fired') if m.get('base') == 'HYPE']
        need(len(phone()) == n_ph + 1 and 'HYPE ↓ 60' in phone()[-1]['message'] and [[m['dn'], m['ps']] for m in fh] == [['PC', 1]] and fired_of(pc, 'HYPE') > 0, 'PC-Alarm: Handy-Nachricht oder Meldung fehlt: ' + str(fh))
        kick(ph)
        R['handy_pc_alarm'] = [rings(ph)[nr_ph:], [[x['b'], x.get('src')] for x in alog(ph)][:1]]
        need(len(rings(ph)) == nr_ph + 1 and 'HYPE ↓ 60' in rings(ph)[-1] and R['handy_pc_alarm'][1] == [['HYPE', 'dev']], 'Offenes Handy meldet den PC-Alarm nicht: ' + str(R['handy_pc_alarm']))
        ph.screenshot(path=os.path.join(OUT, 'v199_05_handy_pc_alarm.png'))
        vps.wait_for_timeout(5200); vsync()
        need(len(phone()) == n_ph + 1, 'Wächter schickt den PC-Alarm doppelt')

        # ================================================================ 7) PC und Handy prüfen denselben Handy-Alarm gleichzeitig
        ph.evaluate("tqi.ui.addAlertFor('ADA', 1, '')"); ph.wait_for_timeout(1500)
        kick(pc); vsync()
        n_ph = len(phone()); nr_pc = len(rings(pc)); nr_ph = len(rings(ph))
        ph.evaluate("tqi.alertWatch.check('ADA', 0.9); tqi.alertWatch.check('ADA', 1.1)")
        pc.evaluate("tqi.alertWatch.check('ADA', 0.9); tqi.alertWatch.check('ADA', 1.1)")
        pc.wait_for_timeout(500); kick(pc, wait=2600)
        fa = [m for m in sync_msgs(topic, 'fired') if m.get('base') == 'ADA']
        R['gleichzeitig'] = [[m['dn'], m['ps']] for m in fa], len(rings(pc)) - nr_pc, len(rings(ph)) - nr_ph, len(phone()) - n_ph
        need(R['gleichzeitig'] == ([['Handy', 0]], 1, 1, 0), 'Gleichzeitig: PC meldet oder schickt zusätzlich: ' + str(R['gleichzeitig']))
        vsync(900)
        need(len(phone()) == n_ph + 1 and 'ADA ↑ 1' in phone()[-1]['message'], 'Gleichzeitig: nicht genau eine Handy-Nachricht: ' + str(len(phone()) - n_ph))

        # ================================================================ 8) Live-Verbindung löst den Abgleich sofort aus
        R['live'] = pc.evaluate("__ntfySocks()")
        need(R['live'] == ['wss://ntfy.sh/' + topic + '/ws'], 'Live-Verbindung fehlt: ' + str(R['live']))
        p0 = len(POLLS); pc.evaluate("__ntfyLive()"); pc.wait_for_timeout(700)
        need(len(POLLS) == p0 + 1, f'Neue Nachricht löst nicht genau einen Abgleich aus: {len(POLLS) - p0}')

        # ================================================================ 9) Gerät entfernen / ausschalten
        ph.evaluate("tqi.ui.addAlertFor('SEI', 0.05, '')"); ph.wait_for_timeout(1500); kick(pc); vsync()
        need('SEI' in pc.evaluate("tqi.remoteWatch.foreignList().map(o => o.base).join()") and 'SEI' in vps.evaluate("tqiWatch.state.items.map(o => o.base).join()"), 'Neuer Handy-Alarm kommt nicht an')
        ph.evaluate("tqi.remoteWatch.disable()"); ph.wait_for_timeout(700); kick(pc); vsync()
        R['nach_ausschalten'] = [pc.evaluate("tqi.remoteWatch.foreignList().filter(o => !o.fired).length"), vps.evaluate("tqiWatch.state.items.filter(o => o.dev === 'Handy').length"), ph.evaluate("tqi.remoteWatch.status().state")]
        need(R['nach_ausschalten'] == [0, 0, 'off'], 'Nach dem Ausschalten am Handy bleiben seine Alarme: ' + str(R['nach_ausschalten']))
        # wieder verbinden über den eingefügten Code (Dialog am Handy), dann am PC „entfernen“
        ph.evaluate("tqi.ui.openRemoteWatch()"); ph.wait_for_timeout(400)
        ph.screenshot(path=os.path.join(OUT, 'v199_06_handy_dialog_code.png'))
        ph.fill('#rwJoinIn', 'Unsinn'); ph.tap('#rwJoinBtn'); ph.wait_for_timeout(200)
        need('kein Code' in ph.evaluate("document.querySelector('#rwJoinMsg').textContent"), 'Falscher Code wird am Handy nicht abgelehnt')
        ph.fill('#rwJoinIn', ' ' + join + ' '); ph.tap('#rwJoinBtn'); ph.wait_for_function("tqi.remoteWatch.on", timeout=8000); ph.wait_for_timeout(1500)
        ph.screenshot(path=os.path.join(OUT, 'v199_07_handy_dialog_verbunden.png'))
        ph.keyboard.press('Escape'); kick(pc); vsync()
        need(pc.evaluate("tqi.remoteWatch.foreignList().filter(o => !o.fired).map(o => o.base).join()") == 'SEI', 'Nach dem erneuten Verbinden fehlt der Handy-Alarm am PC')
        pc.click('#apRemote'); pc.wait_for_timeout(400)
        R['pc_geraete_dialog'] = pc.evaluate("[...document.querySelectorAll('.rw-dev')].map(r => r.querySelector('b').textContent)")
        pc.screenshot(path=os.path.join(OUT, 'v199_08_pc_dialog_geraete.png'))
        pc.click('.rw-dev [data-drop]'); pc.wait_for_timeout(600); pc.keyboard.press('Escape'); vsync()
        R['nach_entfernen'] = [R['pc_geraete_dialog'], pc.evaluate("tqi.remoteWatch.foreignList().length"), vps.evaluate("Object.values(tqiWatch.state.lists).map(f => f.name).sort().join()")]
        need(R['nach_entfernen'] == [['Handy'], 0, 'PC'], '„Entfernen“ wirkt nicht überall: ' + str(R['nach_entfernen']))

        # ================================================================ 10) Verträglichkeit mit 1.9.7 / 1.9.8
        # a) alter Wächter-Stand (eine Liste) wird als Liste des PCs übernommen
        old = {'topic': 'tqiw-altaltaltalt', 'push': {'ntfy': PHONE}, 'items': [{'id': 'alt1', 'base': 'BTC', 'p': 90000, 'cond': 'up', 'note': '', 'rearm': 0}], 'listT': 5, 'fired': {}, 'lastT': 0, 'ids': [], 'log': [], 'px': {}}
        v2 = context("if (!localStorage.getItem('tqi-charts:watcher')) localStorage.setItem('tqi-charts:watcher', %s);" % json.dumps(json.dumps(old)))
        w2 = page(v2, 'vps2', URL + '?view=watch'); w2.wait_for_function('window.tqiWatch', timeout=20000); w2.wait_for_timeout(500)
        R['alt_stand'] = w2.evaluate("[tqiWatch.state.items.map(o => [o.id, o.dev]), Object.keys(tqiWatch.state.lists)]")
        need(R['alt_stand'] == [[['alt1', 'PC']], ['pc']], 'Alter Wächter-Stand nicht übernommen: ' + str(R['alt_stand']))
        # b) Liste und Meldung ohne Gerät / ohne ps (so schickt 1.9.8): Liste zählt als „pc“, Meldung gilt als „Handy-Nachricht ist raus“
        STORE.setdefault('tqiw-altaltaltalt', []).append({'id': 'old001', 'time': int(time.time()), 'event': 'message', 'topic': 'tqiw-altaltaltalt', 'message': json.dumps({'v': 1, 'k': 'list', 't': int(time.time() * 1000), 'seq': 77, 'i': 0, 'n': 1, 'a': [['alt2', 'ETH', 4000, 'c', '', 0]]})})
        STORE['tqiw-altaltaltalt'].append({'id': 'old002', 'time': int(time.time()), 'event': 'message', 'topic': 'tqiw-altaltaltalt', 'message': json.dumps({'v': 1, 'k': 'fired', 'by': 'pc', 'id': 'alt2', 'base': 'ETH', 't': int(time.time() * 1000)})})
        n_ph = len(phone())
        w2.evaluate("tqiWatch.sync()"); w2.wait_for_timeout(800)
        R['alt_nachrichten'] = w2.evaluate("[tqiWatch.state.lists.pc.items.map(o => o.id), !!tqiWatch.state.fired.alt2]"), len(phone()) - n_ph
        need(R['alt_nachrichten'] == ([['alt2'], True], 0), 'Nachrichten im alten Format falsch verarbeitet: ' + str(R['alt_nachrichten']))
        # c) Wächter-Antwort nennt Version und „mehrere Geräte“
        pc.evaluate("tqi.remoteWatch.ping()"); pc.wait_for_timeout(500); vsync()
        pg = sync_msgs(topic, 'pong')[-1]
        need(pg.get('m') == 1 and re.match(r'^\d+\.\d+\.\d+$', str(pg.get('ver'))), 'Wächter-Antwort ohne Version / Geräte-Kennung: ' + str(pg))
        kick(pc)
        need(pc.evaluate("tqi.remoteWatch.status().state") == 'ok' and pc.evaluate("(tqi.ui._apSig = '', tqi.ui.renderAlertsPanel(), document.querySelector('#apRemote').textContent)").startswith('Ohne PC: Wächter aktiv'), 'Wächter wird am PC nicht als aktiv gezeigt')
        browser.close()
    srv.shutdown()
    print(json.dumps(R, indent=1, ensure_ascii=False, default=str))
    for e in errors[:12]: print('FEHLER', e[:300])
    for b in bad: print('PROBLEM', b)
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
