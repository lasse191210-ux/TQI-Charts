# Tests für Version 1.9.16 (Teil b): Alarme „nur einmal“ oder „dauerhaft“
#  A) Vorgabe „nur einmal“; Schalter am Alarm (Leiste des angewählten Alarms), in der Alarm-Leiste („Dauerhaft“, „1× / ∞“),
#     im Alarm-Fenster („Neue Alarme klingeln“, Pause, „für alle übernehmen“) und in den Einstellungen („Alarme“)
#  B) Verhalten im offenen Chart: ein dauerhafter Alarm klingelt, ruht, wird von allein wieder scharf (Zeitpunkt = Ende der
#     Pause) und klingelt bei der nächsten Berührung wieder; ein einmaliger bleibt aus
#  C) Alarm eines anderen Coins (nur im Speicher): der Alarm-Wächter des Browsers stellt ihn genauso wieder scharf
#  D) Geräte: die Liste trägt Pause und – solange er ruht – den Zeitpunkt; der Wächter (VPS) zeigt „dauerhaft“, ruht in der
#     Pause, und prüft danach von allein wieder, auch wenn der PC aus ist; der PC übernimmt das beim nächsten Öffnen
#  E) der PC stellt wieder scharf → der Wächter prüft sofort wieder; löst der PC selbst aus, schickt der Wächter nichts doppelt
#  F) Handy: prüft den dauerhaften Alarm des PCs nach der Pause wieder mit (neuer Fall) und meldet ihn
# Zeit wird nicht abgewartet: wo es um die Pause von einer Minute geht, werden die gemerkten Zeitpunkte um 61 s zurückgestellt.
# Aufruf: python3 test/v1916b.py  → Screenshots in test/out/v1916b_*.png
import json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e import serve, OUT, route_handler
from v16 import FAKE_WS, LAST
import v193b
from v197c import ntfy, PRESET, PHONE, phone, sync_msgs, URL
from v199 import NTFY_WS, HOOK, ALOG, PRESET_PHONE
from playwright.sync_api import sync_playwright

SLEEP = "const sleep = (ms) => new Promise(r => setTimeout(r, ms));"
# Zeitreise: alles, was zu einem Alarm gemerkt ist (ausgelöst, wieder scharf seit, von anderen gemeldet, Verlauf), um ms
# zurückstellen – als wäre es so viel früher passiert. Im Wächter: hier gemerkt und in den Listen der Geräte.
VPS_BACK = """([id, ms]) => { const S = tqiWatch.state; if (S.fired[id]) S.fired[id] -= ms;
  const back = (o) => { if (o.id !== id) return; if (o.fired) o.fired -= ms; if (o.rearm) o.rearm -= ms; };
  S.items.forEach(back); for (const f of Object.values(S.lists)) (f.items || []).forEach(back); }"""
# am Gerät, dem der Alarm gehört: im Chart und im Speicher, im Verlauf und bei „von anderen gemeldet“
OWN_BACK = """([id, ms]) => { const d = tqi.drawings, it = d.items.find(x => x.id === id); if (it) { if (it.fired) it.fired -= ms; if (it.rearm) it.rearm -= ms; d.save(); }
  const k = 'tqi-charts:alarm-log', l = JSON.parse(localStorage.getItem(k) || '[]'); for (const o of l) if (o.id === id) o.t -= ms; localStorage.setItem(k, JSON.stringify(l));
  const rw = tqi.remoteWatch; if (rw.cfg.seen && rw.cfg.seen[id]) rw.save({ seen: { ...rw.cfg.seen, [id]: rw.cfg.seen[id] - ms } }); }"""
# an einem anderen Gerät (der Alarm steht dort in der Liste des fremden Geräts)
FOREIGN_BACK = """([id, ms]) => { const rw = tqi.remoteWatch, seen = { ...rw.cfg.seen }, foreign = JSON.parse(JSON.stringify(rw.cfg.foreign));
  if (seen[id]) seen[id] -= ms;
  for (const f of Object.values(foreign)) for (const o of f.items) if (o.id === id) { if (o.fired) o.fired -= ms; if (o.rearm) o.rearm -= ms; }
  rw.save({ seen, foreign }); tqi.alertWatch.refresh(); }"""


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
        own = lambda p, i: p.evaluate("(id) => { const x = (JSON.parse(localStorage.getItem('tqi-charts:draw:BTC') || '[]').find(x => x.id === id) || {}); return { fired: x.fired || 0, rearm: x.rearm || 0, rep: x.rep === true }; }", i)
        cfg = lambda p: p.evaluate("import('./js/alarmbell.js').then(m => m.bellCfg())")
        def pc_list(dev):
            l = [m for m in sync_msgs(topic, 'list') if m.get('dv') == dev and not m.get('rl')]
            return l[-1] if l else None
        def wait_list(dev, ok, secs=7):
            t0 = time.time()
            while time.time() - t0 < secs:
                m = pc_list(dev)
                if m and ok(m): return m
                pc.wait_for_timeout(150)
            return pc_list(dev)
        row = lambda m, i: next((r for r in (m or {}).get('a', []) if r[0] == i), None)

        # ================================================================ A) Schalter
        ctx_pc = context(PRESET)
        pc = page(ctx_pc, 'pc'); ready(pc); pc.wait_for_timeout(500)
        a1 = pc.evaluate("""async () => { %s const a = tqi, d = a.drawings, P = a.bars[a.bars.length - 1].c;
          const { bellCfg } = await import('./js/alarmbell.js'); const def = bellCfg();
          const it = d.addAt('alert', P * 1.02); it.cond = 'up'; d._changed(); await sleep(150);
          const b0 = document.querySelector('#selbar [data-rep]'), t0 = b0 && b0.textContent, on0 = b0 && b0.classList.contains('on');
          b0 && b0.click(); await sleep(200);
          const b1 = document.querySelector('#selbar [data-rep]');
          const st = JSON.parse(localStorage.getItem('tqi-charts:draw:BTC')).find(x => x.id === it.id);
          return { def: [def.repeat, def.repeatMin], rep0: 'rep' in st ? 'falsch' : true, t0, on0, rep1: it.rep, t1: b1 && b1.textContent, on1: b1 && b1.classList.contains('on'), st: st.rep, id: it.id, title: b1 && b1.title }; }""" % SLEEP)
        R['A_am_alarm'] = a1
        need(a1['def'] == [False, 1], 'Vorgabe ist nicht „nur einmal“, Pause 1 Minute: ' + str(a1['def']))
        need(a1['t0'] == 'einmal' and a1['on0'] is False and a1['rep1'] is True and a1['t1'] == 'dauerhaft' and a1['on1'] is True and a1['st'] is True and '1 Minute' in (a1['title'] or ''), 'Schalter in der Leiste des Alarms: ' + str(a1))
        pc.screenshot(path=os.path.join(OUT, 'v1916b_01_alarm_dauerhaft.png'))
        # Alarm-Leiste rechts: Vorgabe „Dauerhaft“, je Alarm „1× / ∞“
        a2 = pc.evaluate("""async () => { %s const a = tqi, d = a.drawings, P = a.bars[a.bars.length - 1].c;
          const { bellCfg } = await import('./js/alarmbell.js');
          a.ui._apSig = ''; a.ui.renderAlertsPanel(); await sleep(100);
          const rowOf = (id) => document.querySelector(`#rbody .ap-row[data-id="${id}"] [data-rep]`);
          const r0 = [rowOf('%s').textContent, rowOf('%s').classList.contains('on')];
          const chk = document.querySelector('#apRep'), c0 = chk.checked; chk.click(); await sleep(150);
          const c1 = bellCfg().repeat;
          const it2 = d.addAt('alert', P * 1.03); it2.cond = 'up'; d._changed(); a.ui._apSig = ''; a.ui.renderAlertsPanel(); await sleep(150);
          const r2 = [rowOf(it2.id).textContent, it2.rep];
          rowOf(it2.id).click(); await sleep(200);
          const r3 = [rowOf(it2.id).textContent, it2.rep === undefined, 'rep' in JSON.parse(localStorage.getItem('tqi-charts:draw:BTC')).find(x => x.id === it2.id)];
          document.querySelector('#apRep').click(); await sleep(100);
          return { r0, c0, c1, r2, r3, c2: bellCfg().repeat, id2: it2.id }; }""" % (SLEEP, a1['id'], a1['id']))
        R['A_leiste'] = a2
        need(a2['r0'] == ['∞', True] and a2['c0'] is False and a2['c1'] is True and a2['r2'] == ['∞', True] and a2['r3'] == ['1×', True, False] and a2['c2'] is False, 'Alarm-Leiste: ' + str(a2))
        # Alarm-Fenster: Vorgabe, Pause, für alle übernehmen
        pc.evaluate("tqi.drawings.sel = null; tqi.drawings._changed(false); tqi.ui.openAlerts()"); pc.wait_for_timeout(300)
        a3 = pc.evaluate("""() => { const q = (s) => document.querySelector(s); const rows = [...document.querySelectorAll('.al-row[data-id]')].map(r => [r.dataset.id, r.querySelector('[data-rep]').textContent]);
          return { sel: q('#alRep').value, min: q('#alRepMin').value, opts: [...q('#alRepMin').options].map(o => o.textContent), rows: Object.fromEntries(rows), all: !!q('#alRepAll') }; }""")
        need(a3['sel'] == '0' and a3['min'] == '1' and a3['opts'] == ['1 Minute', '5 Minuten', '15 Minuten', '1 Stunde'] and a3['rows'] == {a1['id']: 'dauerhaft', a2['id2']: 'einmal'} and a3['all'], 'Alarm-Fenster: ' + str(a3))
        pc.screenshot(path=os.path.join(OUT, 'v1916b_02_alarm_fenster.png'))
        pc.select_option('#alRepMin', '5'); pc.select_option('#alRep', '1'); pc.wait_for_timeout(150)
        c = cfg(pc); need(c['repeat'] is True and c['repeatMin'] == 5, 'Alarm-Fenster speichert die Vorgabe nicht: ' + str(c))
        pc.click('#alRepAll'); pc.wait_for_timeout(350)
        a4 = pc.evaluate("""() => ({ rows: [...document.querySelectorAll('.al-row[data-id] [data-rep]')].map(b => b.textContent), mem: tqi.alerts.list().map(x => x.rep), toast: [...document.querySelectorAll('.toast')].some(t => t.textContent.includes('Alle Alarme sind jetzt dauerhaft')) })""")
        need(a4['rows'] == ['dauerhaft', 'dauerhaft'] and a4['mem'] == [True, True] and a4['toast'], '„für alle übernehmen“ (dauerhaft): ' + str(a4))
        # ein Alarm in der Zeile zurück auf „einmal“, dann alle auf „nur einmal“
        pc.evaluate("(id) => document.querySelector(`.al-row[data-id=\"${id}\"] [data-rep]`).click()", a2['id2']); pc.wait_for_timeout(300)
        need(pc.evaluate("tqi.alerts.list().map(x => x.rep === true)") == [True, False], 'Schalter in der Zeile des Alarm-Fensters')
        pc.select_option('#alRep', '0'); pc.click('#alRepAll'); pc.wait_for_timeout(350)
        need(pc.evaluate("tqi.alerts.list().every(x => !('rep' in x))") and cfg(pc)['repeat'] is False, '„für alle übernehmen“ (nur einmal)')
        pc.keyboard.press('Escape'); pc.evaluate("document.querySelector('#alOk')?.click()"); pc.wait_for_timeout(200)
        # Einstellungen: Abschnitt „Alarme“
        pc.evaluate("tqi.ui.openSettings()"); pc.wait_for_timeout(300)
        a5 = pc.evaluate("""() => { const q = (k) => document.querySelector(`[data-k="${k}"]`); return { sec: [...document.querySelectorAll('.f-sec')].map(e => e.textContent).includes('Alarme'), rep: q('al.repeat') && q('al.repeat').value, min: q('al.repeatMin') && q('al.repeatMin').value }; }""")
        need(a5 == {'sec': True, 'rep': 'once', 'min': '5'}, 'Einstellungen „Alarme“: ' + str(a5))
        pc.select_option('[data-k="al.repeat"]', 'rep'); pc.select_option('[data-k="al.repeatMin"]', '15'); pc.wait_for_timeout(200)
        c = cfg(pc); need(c['repeat'] is True and c['repeatMin'] == 15 and c['bell'] is True, 'Einstellungen speichern die Vorgabe nicht: ' + str(c))
        pc.evaluate("document.querySelector('.f-sec:last-of-type')?.scrollIntoView()"); pc.wait_for_timeout(150)
        pc.screenshot(path=os.path.join(OUT, 'v1916b_03_einstellungen.png'))
        pc.evaluate("document.querySelector('#sOk').click()"); pc.wait_for_timeout(200)
        # neuer Alarm über den Dialog für einen anderen Coin: bekommt die Vorgabe
        pc.evaluate("import('./js/alarmbell.js').then(m => m.setBellCfg({ repeat: true, repeatMin: 0.05 }))")

        # ================================================================ B) Verhalten im offenen Chart (Pause hier 3 Sekunden)
        b1 = pc.evaluate("""async () => { %s const a = tqi, d = a.drawings, al = a.alerts, P = a.bars[a.bars.length - 1].c;
          for (const it of al.list()) d.remove(it);
          const A = d.addAt('alert', P * 1.02); A.cond = 'up';
          const N = d.addAt('alert', P * 1.03); N.cond = 'up'; delete N.rep; d._changed(); await sleep(100);
          const cross = (lv) => { al.lastPrice = null; al.check(lv - 30); al.check(lv + 5); };
          const r0 = window.__rings.length;
          cross(A.pts[0].p); const r1 = window.__rings.length - r0, f1 = A.fired;
          cross(A.pts[0].p); const r2 = window.__rings.length - r0;          // ruht: keine zweite Meldung
          cross(N.pts[0].p); const r3 = window.__rings.length - r0, fN = N.fired;
          return { A: A.id, N: N.id, repA: A.rep, repN: N.rep === undefined, r1, r2, r3, f1, fN, lvA: A.pts[0].p, lvN: N.pts[0].p, rearm0: A.rearm || 0 }; }""" % SLEEP)
        need(b1['repA'] is True and b1['repN'] and b1['r1'] == 1 and b1['r2'] == 1 and b1['r3'] == 2 and b1['f1'] > 0 and b1['fN'] > 0, 'Auslösen und Ruhen: ' + str(b1))
        t0 = time.time()
        pc.wait_for_function("(id) => { const it = tqi.drawings.items.find(x => x.id === id); return it && !it.fired; }", arg=b1['A'], timeout=15000)
        R['B_wieder_scharf_nach_s'] = round(time.time() - t0, 1)
        b2 = pc.evaluate("""async ([A, N, lvA, lvN]) => { %s const a = tqi, d = a.drawings, al = a.alerts; const itA = d.items.find(x => x.id === A), itN = d.items.find(x => x.id === N);
          const st = JSON.parse(localStorage.getItem('tqi-charts:draw:BTC')).find(x => x.id === A);
          const cross = (lv) => { al.lastPrice = null; al.check(lv - 30); al.check(lv + 5); };
          const r0 = window.__rings.length;
          cross(lvN); const rN = window.__rings.length - r0;                    // einmalig: bleibt aus
          cross(lvA); const rA = window.__rings.length - r0;
          const logs = JSON.parse(localStorage.getItem('tqi-charts:alarm-log') || '[]').filter(o => o.id === A).length;
          return { rearm: itA.rearm, stFired: st.fired, stRearm: st.rearm, nFired: !!itN.fired, rN, rA, firedAgain: !!itA.fired, logs }; }""" % SLEEP, [b1['A'], b1['N'], b1['lvA'], b1['lvN']])
        R['B'] = {**b1, **b2}
        need(b2['rearm'] == b1['f1'] + 3000 and b2['stRearm'] == b2['rearm'] and b2['stFired'] is None, 'Zeitpunkt des Scharfstellens ist nicht das Ende der Pause: ' + str([b1['f1'], b2]))
        need(b2['nFired'] and b2['rN'] == 0 and b2['rA'] == 1 and b2['firedAgain'] and b2['logs'] == 2, 'Zweite Berührung: ' + str(b2))

        # ================================================================ C) anderer Coin (nur im Speicher)
        c1 = pc.evaluate("""async () => { %s const w = tqi.alertWatch, k = 'tqi-charts:draw:ZZZ', t = Date.now();
          localStorage.setItem(k, JSON.stringify([{ id: 'zz1', type: 'alert', pts: [{ t, p: 50 }, { t, p: 50 }], color: '#131722', width: 1, cond: 'up', rep: true }, { id: 'zz2', type: 'alert', pts: [{ t, p: 60 }, { t, p: 60 }], color: '#131722', width: 1, cond: 'up' }]));
          w.refresh(); const r0 = window.__rings.length;
          w.prev.delete('ZZZ'); w.check('ZZZ', 49); w.check('ZZZ', 51); w.check('ZZZ', 61);
          await sleep(100);
          const l = JSON.parse(localStorage.getItem(k));
          return { rings: window.__rings.length - r0, f1: l[0].fired || 0, f2: l[1].fired || 0, left: (w.items.get('ZZZ') || []).length }; }""" % SLEEP)
        need(c1['rings'] == 2 and c1['f1'] > 0 and c1['f2'] > 0 and c1['left'] == 0, 'Anderer Coin löst nicht aus: ' + str(c1))
        pc.wait_for_function("() => { const l = JSON.parse(localStorage.getItem('tqi-charts:draw:ZZZ')); return !l[0].fired && (tqi.alertWatch.items.get('ZZZ') || []).some(o => o.id === 'zz1'); }", timeout=15000)
        c2 = pc.evaluate("""async () => { %s const w = tqi.alertWatch, l = JSON.parse(localStorage.getItem('tqi-charts:draw:ZZZ')); const r0 = window.__rings.length;
          w.check('ZZZ', 49); w.check('ZZZ', 51); w.check('ZZZ', 61); await sleep(100);
          const l2 = JSON.parse(localStorage.getItem('tqi-charts:draw:ZZZ'));
          return { rearm: l[0].rearm, once: !!l[1].fired, rings: window.__rings.length - r0, again: !!l2[0].fired, ids: (w.items.get('ZZZ') || []).map(o => o.id) }; }""" % SLEEP)
        R['C'] = {**c1, **c2}
        need(c2['rearm'] == c1['f1'] + 3000 and c2['once'] and c2['rings'] == 1 and c2['again'], 'Anderer Coin wird nicht von allein wieder scharf: ' + str([c1, c2]))
        pc.evaluate("localStorage.removeItem('tqi-charts:draw:ZZZ'); tqi.alertWatch.refresh()")

        # ================================================================ D) Geräte: PC, Wächter (VPS) – Pause jetzt 1 Minute
        pc.evaluate("import('./js/alarmbell.js').then(m => m.setBellCfg({ repeat: true, repeatMin: 1 }))")
        pc.evaluate("for (const it of tqi.alerts.list()) tqi.drawings.remove(it)")
        pc.click('#apRemote'); pc.wait_for_timeout(400)
        pc.click('#rwOn'); pc.wait_for_function("tqi.remoteWatch.on && !!tqi.remoteWatch.cfg.listT", timeout=20000); pc.wait_for_timeout(400)
        topic = pc.evaluate("tqi.remoteWatch.cfg.topic"); pc_dev = pc.evaluate("tqi.remoteWatch.cfg.dev")
        join = pc.evaluate("tqi.remoteWatch.joinCode()"); wcode = pc.evaluate("tqi.remoteWatch.code()")
        pc.keyboard.press('Escape'); pc.evaluate("document.querySelector('#rwOk')?.click()"); pc.wait_for_timeout(200)
        d1 = pc.evaluate("""async () => { %s const a = tqi, d = a.drawings, P = a.bars[a.bars.length - 1].c;
          const X = d.addAt('alert', Math.round(P * 1.04)); X.cond = 'up'; X.note = 'oben';
          const Y = d.addAt('alert', Math.round(P * 1.06)); Y.cond = 'up'; delete Y.rep; d.sel = null; d._changed(); await sleep(100);
          return { X: X.id, Y: Y.id, lv: X.pts[0].p, lvY: Y.pts[0].p, rep: X.rep }; }""" % SLEEP)
        X, lv = d1['X'], d1['lv']
        pl = wait_list(pc_dev, lambda m: len(m['a']) == 2)
        R['D_liste'] = [row(pl, X), row(pl, d1['Y'])]
        need(row(pl, X) == [X, 'BTC', lv, 'u', 'oben', 0, 0, 1] and row(pl, d1['Y']) == [d1['Y'], 'BTC', d1['lvY'], 'u', '', 0], 'Liste trägt „dauerhaft“ nicht richtig: ' + str(R['D_liste']))
        vps = page(context(None), 'vps', URL + '?view=watch'); vps.wait_for_function('window.tqiWatch', timeout=20000); vps.wait_for_timeout(400)
        vps.fill('#wvCode', wcode); vps.click('#wvPair'); vps.wait_for_function("tqiWatch.state.items.length === 2", timeout=20000)
        vps.evaluate("tqiWatch.render()"); vps.wait_for_timeout(250)
        need(vps.evaluate("(id) => tqiWatch.state.items.find(o => o.id === id).rep", X) == 1 and vps.evaluate("document.querySelectorAll('.wv-al i[title^=\"Dauerhafter Alarm\"]').length") == 1, 'Wächter kennt „dauerhaft“ nicht')
        # 1. Berührung: nur der Wächter prüft
        up = "([lv]) => { tqiWatch.check('BTC', lv - 60); tqiWatch.check('BTC', lv - 25); tqiWatch.check('BTC', lv + 6); }"
        n_ph = len(phone()); nr_pc = len(rings(pc))
        vps.evaluate(up, [lv]); vps.wait_for_timeout(6200)
        need(len(phone()) == n_ph + 1 and 'BTC ↑' in phone()[-1]['message'] and 'oben' in phone()[-1]['message'], 'Wächter meldet die erste Berührung nicht: ' + str([x['message'] for x in phone()[n_ph:]]))
        kick(pc)
        t1 = own(pc, X)['fired']
        need(len(rings(pc)) == nr_pc + 1 and t1 > 0, 'PC übernimmt die Meldung des Wächters nicht')
        # der PC nennt den ruhenden Alarm weiter in seiner Liste – mit dem Zeitpunkt
        pl = wait_list(pc_dev, lambda m: (row(m, X) or [])[8:] == [t1])
        need(row(pl, X) == [X, 'BTC', lv, 'u', 'oben', 0, 0, 1, t1] and len(pl['a']) == 2, 'Ruhender Alarm fehlt in der Liste: ' + str(row(pl, X)))
        vsync(); vps.evaluate("tqiWatch.render()"); vps.wait_for_timeout(200)
        R['D_ruht'] = vps.evaluate("(id) => [tqiWatch.state.items.some(o => o.id === id), [...document.querySelectorAll('.wv-al')].some(r => r.textContent.includes('ruht bis')), document.querySelector('#wvStat span').textContent]", X)
        need(R['D_ruht'][0] and R['D_ruht'][1] and '2 Alarme' in R['D_ruht'][2], 'Wächter zeigt den ruhenden Alarm nicht: ' + str(R['D_ruht']))
        vps.screenshot(path=os.path.join(OUT, 'v1916b_04_waechter_ruht.png'))
        # in der Pause: keine zweite Meldung
        vps.evaluate(up, [lv]); vps.wait_for_timeout(1200)
        need(len(phone()) == n_ph + 1 and vps.evaluate("tqiWatch.run.pending.size") == 0, 'Wächter meldet in der Pause noch einmal')
        # PC geht aus (vorher: seine Zeitpunkte 61 s zurück, damit er beim Wiederkommen „nach der Pause“ sieht)
        pc.evaluate("tqi.alertWatch.rearmRepeating = () => false"); pc.evaluate(OWN_BACK, [X, 61000]); pc.close()
        vps.evaluate(VPS_BACK, [X, 61000])
        need(vps.evaluate("(id) => tqiWatch.state.items.find(o => o.id === id).fired", X) == t1 - 61000, 'Zeitreise im Wächter')
        # 2. Berührung: kein Gerät an – der Wächter prüft von allein wieder und meldet
        vps.evaluate(up, [lv]); vps.wait_for_timeout(6200)
        fd = [m for m in sync_msgs(topic, 'fired') if m.get('id') == X]
        R['D_waechter_allein'] = [len(phone()) - n_ph, [m.get('by') for m in fd]]
        need(len(phone()) == n_ph + 2 and [m.get('by') for m in fd] == ['vps', 'vps'], 'Wächter prüft den dauerhaften Alarm nicht von allein wieder: ' + str(R['D_waechter_allein']))
        t2 = fd[-1]['t']
        # ein einmaliger Alarm bleibt beim Wächter aus
        vps.evaluate("([lv]) => { tqiWatch.check('BTC', lv - 60); tqiWatch.check('BTC', lv + 6); }", [d1['lvY']]); vps.wait_for_timeout(6200)
        vps.evaluate(VPS_BACK, [d1['Y'], 61000])
        n3 = len(phone())
        vps.evaluate("([lv]) => { tqiWatch.check('BTC', lv - 60); tqiWatch.check('BTC', lv + 6); }", [d1['lvY']]); vps.wait_for_timeout(1500)
        need(n3 == n_ph + 3 and len(phone()) == n3 and vps.evaluate("tqiWatch.run.pending.size") == 0, 'Einmaliger Alarm: ' + str([n3 - n_ph, len(phone()) - n3]))
        # PC kommt zurück: übernimmt das zweite Auslösen (neuer Fall), ruht ab dann
        pc = page(ctx_pc, 'pc2'); ready(pc); pc.evaluate("tqi.remoteWatch.tick(true)"); pc.wait_for_timeout(1200)
        d2 = own(pc, X)
        lg = [[o.get('src'), o['t']] for o in alog(pc) if o.get('id') == X]
        R['D_pc_zurueck'] = [d2, lg]
        # (beim Öffnen stellt der PC den Alarm erst scharf – für ihn war die Pause um – und übernimmt dann die Meldung von t2)
        need(d2['fired'] == t2 and d2['rearm'] in (0, t1 - 61000 + 60000) and len(lg) == 2 and lg[0] == ['vps', t2], 'PC übernimmt das zweite Auslösen nicht: ' + str(R['D_pc_zurueck']))
        need(own(pc, d1['Y'])['fired'] > 0, 'PC übernimmt den einmaligen Alarm nicht')
        pl = wait_list(pc_dev, lambda m: (row(m, X) or [])[8:] == [t2])
        need(row(pl, X) == [X, 'BTC', lv, 'u', 'oben', d2['rearm'], 0, 1, t2] and len(pl['a']) == 1, 'Liste nach dem Wiederkommen: ' + str(pl and pl['a']))

        # ================================================================ E) PC stellt wieder scharf → Wächter prüft sofort wieder
        pc.evaluate(OWN_BACK, [X, 61000]); vps.evaluate(VPS_BACK, [X, 61000])
        pc.wait_for_function("(id) => { const it = tqi.drawings.items.find(x => x.id === id); return it && !it.fired; }", arg=X, timeout=15000)
        e1 = own(pc, X)
        need(e1['rearm'] == t2 - 61000 + 60000 and e1['fired'] == 0, 'PC stellt nicht mit dem Ende der Pause scharf: ' + str(e1))
        pl = wait_list(pc_dev, lambda m: (row(m, X) or [])[5:] == [e1['rearm'], 0, 1])
        need(row(pl, X) == [X, 'BTC', lv, 'u', 'oben', e1['rearm'], 0, 1], 'Liste nach dem Scharfstellen: ' + str(row(pl, X)))
        vsync()
        need(vps.evaluate("(id) => [!!tqiWatch.state.fired[id], tqiWatch.state.items.find(o => o.id === id).fired || 0]", X) == [False, 0], 'Wächter prüft den wieder scharfen Alarm nicht')
        # der PC löst selbst aus: er schickt aufs Handy, der Wächter schickt nichts doppelt und ruht ab dann
        n_ph = len(phone()); nr_pc = len(rings(pc))
        pc.evaluate("([lv]) => { const al = tqi.alerts; al.lastPrice = null; al.check(lv - 30); al.check(lv + 5); }", [lv]); pc.wait_for_timeout(1500)
        t3 = own(pc, X)['fired']
        fd = [m for m in sync_msgs(topic, 'fired') if m.get('id') == X]
        need(len(rings(pc)) == nr_pc + 1 and len(phone()) == n_ph + 1 and fd[-1].get('by') == 'pc' and fd[-1].get('t') == t3, 'PC meldet das dritte Auslösen nicht: ' + str([len(rings(pc)) - nr_pc, len(phone()) - n_ph, fd[-1]]))
        vsync()
        vps.evaluate(up, [lv]); vps.wait_for_timeout(1200)
        need(vps.evaluate("(id) => tqiWatch.state.fired[id]", X) == t3 and len(phone()) == n_ph + 1 and vps.evaluate("tqiWatch.run.pending.size") == 0, 'Wächter kennt das Auslösen am PC nicht oder meldet doppelt')

        # ================================================================ F) Handy prüft den Alarm des PCs nach der Pause wieder mit
        wait_list(pc_dev, lambda m: (row(m, X) or [])[8:] == [t3]); pc.wait_for_timeout(300)
        ph = page(context(PRESET_PHONE, mobile=True), 'handy', URL + '#w=' + join)
        ph.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=30000); ph.wait_for_selector('#jlYes', timeout=10000)
        ph.tap('#jlYes'); ph.wait_for_function("tqi.remoteWatch.on", timeout=10000); ready(ph)
        ph.evaluate("tqi.remoteWatch.tick(true)"); ph.wait_for_timeout(900)
        f1 = ph.evaluate("(id) => ({ list: tqi.remoteWatch.foreignList().filter(o => o.id === id).map(o => [o.rep, o.fired > 0]), watch: (tqi.alertWatch.items.get('BTC') || []).some(o => o.id === id), seen: tqi.remoteWatch.cfg.seen[id] || 0 })", X)
        need(f1['list'] == [[1, True]] and f1['watch'] is False and f1['seen'] == t3, 'Handy: ruhender Alarm des PCs: ' + str(f1))
        ph.evaluate("tqi.ui.openAlerts()"); ph.wait_for_timeout(400)
        ph.screenshot(path=os.path.join(OUT, 'v1916b_05_handy_alarm_fenster.png'))
        ph.keyboard.press('Escape'); ph.evaluate("document.querySelector('#alOk')?.click()"); ph.wait_for_timeout(200)
        # Zeitreise am Handy und im Wächter: die Pause ist um
        ph.evaluate(FOREIGN_BACK, [X, 61000])
        vps.evaluate(VPS_BACK, [X, 61000])
        f2 = ph.evaluate("(id) => (tqi.alertWatch.items.get('BTC') || []).filter(o => o.id === id).map(o => [o.rearm, !!o.foreign])", X)
        need(f2 == [[t3 - 61000 + 60000, True]], 'Handy prüft den Alarm nach der Pause nicht wieder (neuer Fall): ' + str(f2))
        n_ph = len(phone()); nr_ph = len(rings(ph))
        ph.evaluate("([lv]) => { const w = tqi.alertWatch; w.check('BTC', lv - 60); w.check('BTC', lv - 25); w.check('BTC', lv + 6); }", [lv]); ph.wait_for_timeout(500)
        need(len(rings(ph)) == nr_ph + 1 and 'oben' in rings(ph)[-1], 'Handy klingelt nicht: ' + str(rings(ph)[nr_ph:]))
        ph.wait_for_timeout(3000)
        fd = [m for m in sync_msgs(topic, 'fired') if m.get('id') == X]
        R['F_handy_meldet'] = [fd[-1].get('by'), fd[-1].get('dn'), fd[-1].get('ps')]
        need(R['F_handy_meldet'] == ['pc', 'Handy', 0], 'Handy meldet den Alarm des PCs nicht: ' + str(R['F_handy_meldet']))
        vsync(900)
        need(len(phone()) == n_ph + 1 and 'oben' in phone()[-1]['message'], 'Wächter schickt nicht aufs Handy, obwohl das Handy selbst nicht konnte: ' + str([x['message'] for x in phone()[n_ph:]]))
        # in der Pause danach prüft das Handy ihn nicht mehr
        need(ph.evaluate("(id) => (tqi.alertWatch.items.get('BTC') || []).some(o => o.id === id)", X) is False, 'Handy prüft in der Pause weiter')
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
