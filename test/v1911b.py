# Tests für Version 1.9.11 (Teil b): Alarme auf Linien auf allen Geräten – PC, Handy und Wächter (VPS) über ein nachgebautes ntfy
#  1) PC verbunden, Alarm an einer Trendlinie und an einer Indikator-Linie (W VAL): die Liste trägt die Linie zum Nachrechnen
#     (Trendlinie) bzw. das Zeichen „Stand bewegt sich“ (Indikator-Linie); der Wächter kennt beides
#  2) nur der Wächter prüft: er rechnet die Trendlinie selbst nach und meldet beim Kreuzen (Handy-Nachricht, PC klingelt)
#  3) Indikator-Linie am Wächter: zuletzt gemeldeter Stand, Kreuzen meldet
#  4) wieder scharf + Linie am PC verschoben: neue Linie kommt sofort beim Wächter an, er prüft den Alarm wieder
#  5) der bewegliche Stand löst keine Flut von Nachrichten aus (keine neue Liste bei jeder kleinen Bewegung)
#  6) Handy verbunden: prüft die Trendlinie des PCs mit (rechnet sie nach), meldet – der PC übernimmt
# Aufruf: python3 test/v1911b.py  → Screenshots in test/out/v1911b_*.png
import json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, route_handler
from v16 import FAKE_WS, LAST
import v193b
from v197c import ntfy, PHONE, MAIN, phone, sync_msgs, URL
from v199 import NTFY_WS, HOOK, ALOG, PRESET_PHONE
from playwright.sync_api import sync_playwright

VW = {'uid': 'vw1', 'type': 'vwap', 'visible': True, 's': {'period': 'week', 'b2': False, 'b3': False, 'b4': False, 'pbox': False, 'labels': False, 'lineLabel': False, 'axis': False}}
PRESET_PC = "if (!localStorage.getItem('tqi-test:init')) { localStorage.setItem('tqi-test:init', '1'); localStorage.setItem('tqi-charts:v1', %s); localStorage.setItem('tqi-charts:push', %s); }" % (
    json.dumps(json.dumps({**MAIN, 'indicators': [VW]})), json.dumps(json.dumps({'ntfy': PHONE})))
LINE_NOW = "async (ln) => { const { lineAt } = await import('./js/linealarm.js'); return lineAt(ln, Date.now()); }"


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
        rings = lambda p: p.evaluate("window.__rings.slice()")
        alog = lambda p: p.evaluate(ALOG)
        fired_of = lambda p, i: p.evaluate("(id) => (JSON.parse(localStorage.getItem('tqi-charts:draw:BTC') || '[]').find(x => x.id === id) || {}).fired || 0", i)
        def pc_list(dev):
            l = [m for m in sync_msgs(topic, 'list') if m.get('dv') == dev]
            return l[-1] if l else None
        def wait_list(dev, ok, secs=6):
            t0 = time.time()
            while time.time() - t0 < secs:
                m = pc_list(dev)
                if m and ok(m): return m
                pc.wait_for_timeout(150)
            return pc_list(dev)

        # ================================================================ 1) PC: Alarme an Linien, Liste, Wächter
        pc = page(context(PRESET_PC), 'pc'); ready(pc); pc.wait_for_timeout(600)
        pc.click('#apRemote'); pc.wait_for_timeout(400)
        pc.click('#rwOn'); pc.wait_for_function("tqi.remoteWatch.on && !!tqi.remoteWatch.cfg.listT", timeout=20000); pc.wait_for_timeout(400)
        topic = pc.evaluate("tqi.remoteWatch.cfg.topic"); pc_dev = pc.evaluate("tqi.remoteWatch.cfg.dev")
        join = pc.evaluate("tqi.remoteWatch.joinCode()"); wcode = pc.evaluate("tqi.remoteWatch.code()")
        pc.keyboard.press('Escape'); pc.wait_for_timeout(200)
        # Trendlinie über dem laufenden Kurs (steigend), Alarm über die Glocke; dazu Alarm an „W VAL“
        made = pc.evaluate("""async () => { const a = tqi, d = a.drawings, B = a.bars, n = B.length, P = B[n - 1].c; const sleep = (ms) => new Promise(r => setTimeout(r, ms));
          const it = { id: 'tl1', type: 'trend', pts: [{ t: B[n - 60].t, p: P * 1.05 }, { t: B[n - 20].t, p: P * 1.055 }], color: '#2962ff', width: 2 };
          d.items.push(it); d.sel = it; d._changed(); await sleep(100);
          document.querySelector('#selbar [data-bell]').click(); await sleep(300);
          a.ui.addLineAlarm(a.objAlerts.targets().find(t => t.name === 'W VAL')); await sleep(300);
          return a.alerts.list().map(x => ({ id: x.id, link: x.link, note: x.note, p: x.pts[0].p, ln: x.ln || null })); }""")
        tl = next(x for x in made if x['link']['k'] == 'draw'); vl = next(x for x in made if x['link']['k'] == 'ind')
        need(tl['ln'] and len(tl['ln']) == 5 and vl['ln'] is None and vl['note'].startswith('W VAL'), 'Alarme am PC: ' + str(made))
        pl = wait_list(pc_dev, lambda m: len(m['a']) == 2)
        rows = {r[0]: r for r in (pl or {}).get('a', [])}
        R['liste'] = [[r[1], r[3], r[4], r[6] if len(r) > 6 else None] for r in rows.values()]
        need(tl['id'] in rows and len(rows[tl['id']]) == 7 and rows[tl['id']][6] == tl['ln'] and rows[tl['id']][4] == 'Trendlinie', 'Liste ohne die Linie zum Nachrechnen: ' + str(rows.get(tl['id'])))
        need(vl['id'] in rows and len(rows[vl['id']]) == 7 and rows[vl['id']][6] == 1 and abs(rows[vl['id']][2] - vl['p']) < 0.01 * vl['p'], 'Liste ohne das Zeichen „Stand bewegt sich“: ' + str(rows.get(vl['id'])))
        # Wächter koppeln
        vps = page(context(None), 'vps', URL + '?view=watch'); vps.wait_for_function('window.tqiWatch', timeout=20000); vps.wait_for_timeout(400)
        vps.fill('#wvCode', wcode); vps.click('#wvPair'); vps.wait_for_function("tqiWatch.state.items.length === 2", timeout=20000)
        R['waechter'] = vps.evaluate("tqiWatch.state.items.map(o => [o.note.slice(0, 10), Array.isArray(o.ln), !!o.dyn, o.dev])")
        need(sorted(R['waechter']) == sorted([['Trendlinie', True, True, 'PC'], ['W VAL · VW', False, True, 'PC']]), 'Wächter kennt die Linien nicht: ' + str(R['waechter']))
        vps.evaluate("tqiWatch.render()"); vps.wait_for_timeout(250)
        R['waechter_zeilen'] = vps.evaluate("document.body.innerText.includes('Linie')")
        need(R['waechter_zeilen'], 'Wächter-Seite zeigt nicht, dass der Alarm an einer Linie hängt')
        vps.screenshot(path=os.path.join(OUT, 'v1911b_01_waechter.png'))

        # Hinweis, wenn der Wächter noch mit einer Version vor 1.9.11 läuft (hier: der echte ist aktuell → kein Hinweis;
        # dann eine Antwort mit Version 1.9.9 nachgestellt → Hinweis beim nächsten Alarm an einer Linie, einmal je Sitzung)
        kick(pc)
        R['waechter_version'] = pc.evaluate("[tqi.remoteWatch.pong && tqi.remoteWatch.pong.ver, tqi.remoteWatch.watcherOlder('1.9.11'), tqi.remoteWatch.watcherOlder('1.10')]")
        hint = pc.evaluate("""async () => { const a = tqi, rw = a.remoteWatch, keep = rw.pong; const sleep = (ms) => new Promise(r => setTimeout(r, ms));
          const count = () => [...document.querySelectorAll('.toast')].filter(t => t.textContent.includes('Wächter auf dem VPS läuft noch')).length;
          const add = (name) => { const it = a.ui.addLineAlarm(a.objAlerts.targets().find(t => t.name === name)); return it; };
          const x1 = add('W VAH'); await sleep(150); const n0 = count();
          rw.pong = { ...keep, ver: '1.9.9' }; a.ui._wOldHint = false;
          const x2 = add('W VWAP'); await sleep(150); const n1 = count(), txt = [...document.querySelectorAll('.toast')].map(t => t.textContent).find(t => t.includes('Wächter auf dem VPS')) || '';
          a.drawings.remove(x2); const x3 = add('W VWAP'); await sleep(150); const n2 = count();
          rw.pong = keep; a.drawings.remove(x1); a.drawings.remove(x3); await sleep(100);
          return { n0, n1, n2, txt, left: a.alerts.list().length }; }""")
        R['hinweis'] = hint
        # der nachgestellte Wächter meldet die Version der Seite (nicht fest 1.9.11 – sonst scheitert der Test mit jeder neuen Version)
        ver = pc.evaluate("import('./js/config.js').then(m => m.APP.version)")
        need(R['waechter_version'] == [ver, '', ver], 'Version des Wächters: ' + str(R['waechter_version']))
        need(hint['n0'] == 0 and hint['n1'] == 1 and hint['n2'] == 1 and '1.9.9' in hint['txt'] and 'F5' in hint['txt'] and hint['left'] == 2, 'Hinweis auf den alten Wächter: ' + str(hint))
        wait_list(pc_dev, lambda m: len(m['a']) == 2); vsync()

        # ================================================================ 2) nur der Wächter prüft die Trendlinie
        n_ph = len(phone()); nr_pc = len(rings(pc))
        lv = vps.evaluate(LINE_NOW, tl['ln'])
        need(abs(lv - pc.evaluate("tqi.alerts.list().find(x => x.id === 'x' || x.link.k === 'draw').pts[0].p")) < 1e-4 * lv, 'Wächter rechnet einen anderen Stand der Trendlinie als der PC: ' + str(lv))
        vps.evaluate("(lv) => { tqiWatch.check('BTC', lv + 60); tqiWatch.check('BTC', lv + 25); tqiWatch.check('BTC', lv - 6); }", lv); vps.wait_for_timeout(6200)
        msgs = [x['message'] for x in phone()[n_ph:]]
        R['waechter_trend'] = msgs
        need(len(msgs) == 1 and 'BTC ↓' in msgs[0] and 'Trendlinie' in msgs[0], 'Wächter meldet das Kreuzen der Trendlinie nicht: ' + str(msgs))
        kick(pc)
        R['pc_vom_waechter'] = [rings(pc)[nr_pc:], [[x['b'], x.get('src')] for x in alog(pc)][:1], fired_of(pc, tl['id']) > 0]
        need(len(rings(pc)) == nr_pc + 1 and 'Trendlinie' in rings(pc)[-1] and R['pc_vom_waechter'][1] == [['BTC', 'vps']] and R['pc_vom_waechter'][2], 'PC übernimmt den Wächter-Alarm der Trendlinie nicht: ' + str(R['pc_vom_waechter']))
        need(len(phone()) == n_ph + 1, 'Handy-Nachricht doppelt')

        # ================================================================ 3) Indikator-Linie am Wächter (zuletzt gemeldeter Stand)
        n_ph = len(phone()); nr_pc = len(rings(pc))
        vp = vps.evaluate("(id) => tqiWatch.state.items.find(o => o.id === id).p", vl['id'])
        vps.evaluate("(p) => { tqiWatch.check('BTC', p + 60); tqiWatch.check('BTC', p + 25); tqiWatch.check('BTC', p - 6); }", vp); vps.wait_for_timeout(6200)
        msgs = [x['message'] for x in phone()[n_ph:]]
        R['waechter_val'] = msgs
        need(len(msgs) == 1 and 'BTC ↓' in msgs[0] and 'W VAL' in msgs[0], 'Wächter meldet das Kreuzen der Indikator-Linie nicht: ' + str(msgs))
        kick(pc)
        need(len(rings(pc)) == nr_pc + 1 and 'W VAL' in rings(pc)[-1] and fired_of(pc, vl['id']) > 0, 'PC übernimmt den Wächter-Alarm der Indikator-Linie nicht: ' + str(rings(pc)[nr_pc:]))

        # ================================================================ 4) wieder scharf + Linie verschoben
        moved = pc.evaluate("""async () => { const a = tqi, d = a.drawings; const sleep = (ms) => new Promise(r => setTimeout(r, ms));
          for (const it of a.alerts.list()) d.rearm(it);
          const src = d.items.find(x => x.id === 'tl1'); src.pts.forEach(q => { q.p += 800; }); d._changed(); a.objAlerts.refresh(); await sleep(200);
          const it = a.objAlerts.ofDrawing(src); return { ln: it.ln, rearm: it.rearm, fired: !!it.fired }; }""")
        need(moved['ln'][1] == tl['ln'][1] + 800 and moved['rearm'] > 0 and not moved['fired'], 'Linie verschoben / wieder scharf: ' + str(moved))
        t0 = time.time()
        pl = wait_list(pc_dev, lambda m: any(r[0] == tl['id'] and len(r) > 6 and r[6] == moved['ln'] for r in m['a']) and len(m['a']) == 2)
        R['neue_linie_nach_s'] = round(time.time() - t0, 1)
        need(pl and any(r[0] == tl['id'] and r[6] == moved['ln'] and r[5] == moved['rearm'] for r in pl['a']) and R['neue_linie_nach_s'] < 4, f"Verschobene Linie geht nicht (schnell genug) raus: {R['neue_linie_nach_s']} s")
        vsync()
        R['waechter_neu'] = vps.evaluate("(id) => { const o = tqiWatch.state.items.find(x => x.id === id); return [o && o.ln, !!tqiWatch.state.fired[id]]; }", tl['id'])
        need(R['waechter_neu'] == [moved['ln'], False], 'Wächter hat die verschobene Linie nicht oder prüft den Alarm nicht wieder: ' + str(R['waechter_neu']))
        # sofort nach dem Scharfstellen meldet der Wächter nichts – auch wenn der Kurs inzwischen auf der anderen Seite steht
        n_ph = len(phone())
        lv2 = vps.evaluate(LINE_NOW, moved['ln'])
        vps.evaluate("(lv) => { tqiWatch.check('BTC', lv - 200); tqiWatch.check('BTC', lv - 190); }", lv2); vps.wait_for_timeout(1200)
        need(len(phone()) == n_ph and not vps.evaluate("(id) => !!tqiWatch.state.fired[id]", tl['id']), 'Wächter meldet sofort nach dem Scharfstellen (alte Seite)')

        # ================================================================ 5) keine Flut von Listen
        n_l = len([m for m in sync_msgs(topic, 'list') if m.get('dv') == pc_dev])
        pc.wait_for_timeout(4000)
        pc.evaluate("tqi.objAlerts.refresh(); tqi.remoteWatch.soon()"); pc.wait_for_timeout(3200)
        R['listen_in_7s'] = len([m for m in sync_msgs(topic, 'list') if m.get('dv') == pc_dev]) - n_l
        need(R['listen_in_7s'] == 0, 'Der bewegliche Stand schickt ständig neue Listen: ' + str(R['listen_in_7s']))

        # ================================================================ 6) Handy prüft die Trendlinie des PCs mit
        ph = page(context(PRESET_PHONE, mobile=True), 'handy', URL + '#w=' + join)
        ph.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=30000); ph.wait_for_selector('#jlYes', timeout=10000)
        ph.tap('#jlYes'); ph.wait_for_function("tqi.remoteWatch.on", timeout=10000); ready(ph)
        ph.evaluate("tqi.remoteWatch.tick(true)"); ph.wait_for_timeout(900)
        R['handy_fremd'] = ph.evaluate("(tqi.alertWatch.items.get('BTC') || []).map(o => [o.note.slice(0, 10), Array.isArray(o.ln), !!o.dyn, !!o.foreign])")
        need(sorted(R['handy_fremd']) == sorted([['Trendlinie', True, True, True], ['W VAL · VW', False, True, True]]), 'Handy kennt die Linien-Alarme des PCs nicht: ' + str(R['handy_fremd']))
        ph.evaluate("tqi.ui.openAlerts()"); ph.wait_for_timeout(400)
        ph.screenshot(path=os.path.join(OUT, 'v1911b_02_handy_andere_geraete.png'))
        ph.keyboard.press('Escape'); ph.evaluate("document.querySelector('.modal .x, .sheet .x')?.click()"); ph.wait_for_timeout(200)
        n_ph = len(phone()); nr_pc = len(rings(pc)); nr_ph = len(rings(ph))
        lv3 = ph.evaluate(LINE_NOW, moved['ln'])
        ph.evaluate("(lv) => { const w = tqi.alertWatch; w.check('BTC', lv - 60); w.check('BTC', lv - 25); w.check('BTC', lv + 6); }", lv3); ph.wait_for_timeout(500)
        need(len(rings(ph)) == nr_ph + 1 and len(phone()) == n_ph, 'Handy klingelt nicht sofort / schickt zu früh: ' + str(rings(ph)[nr_ph:]))
        ph.wait_for_timeout(3000)   # kurze Wartezeit, ob ein anderes Gerät schon gemeldet hat – dann meldet das Handy
        fd = [m for m in sync_msgs(topic, 'fired') if m.get('id') == tl['id']]
        R['handy_meldet'] = [[m.get('by'), m.get('dn'), m.get('ps'), m.get('up')] for m in fd][-1:]
        need(len(rings(ph)) == nr_ph + 1 and 'Trendlinie' in rings(ph)[-1] and '↑' in rings(ph)[-1] and R['handy_meldet'] == [['pc', 'Handy', 0, 1]], 'Handy meldet die Trendlinie des PCs nicht: ' + str([rings(ph)[nr_ph:], R['handy_meldet']]))
        vsync(900)
        need(len(phone()) == n_ph + 1 and 'Trendlinie' in phone()[-1]['message'], 'Wächter schickt nicht aufs Handy, obwohl das Handy selbst nicht konnte: ' + str([x['message'] for x in phone()[n_ph:]]))
        kick(pc)
        need(len(rings(pc)) == nr_pc + 1 and 'Trendlinie' in rings(pc)[-1] and fired_of(pc, tl['id']) > 0, 'PC übernimmt den am Handy ausgelösten Alarm nicht: ' + str(rings(pc)[nr_pc:]))
        pc.screenshot(path=os.path.join(OUT, 'v1911b_03_pc_danach.png'))
        browser.close()
    srv.shutdown()
    print(json.dumps(R, ensure_ascii=False, indent=1, default=str))
    errors = [e for e in errors if 'favicon' not in e]
    if errors: print('KONSOLE:', *errors[:12], sep='\n  ')
    if bad: print('FEHLER:', *bad, sep='\n  - ')
    print('OK' if not bad and not errors else 'NICHT OK')
    return 0 if not bad and not errors else 1


if __name__ == '__main__':
    sys.exit(main())
