# Tests für Version 1.9.7, Teil 4: Kurs-Stream der Alarm-Prüfung (js/tickerstream.js)
# Ein Coin, den es bei Bybit nicht (mehr) gibt (umbenannt, ausgelistet), darf die anderen Alarme nicht mitreißen.
# Nachgebautes Bybit in drei Varianten:
#   all     – eine Sammel-Anmeldung mit einem unbekannten Coin wird ganz abgelehnt (Antwort trägt die Kennung der Anfrage)
#   all-noid – wie oben, aber die Antwort trägt keine Kennung
#   partial – die bekannten Coins werden angemeldet, die Antwort meldet trotzdem einen Fehler
#  A) Chart am PC (Alarm-Wächter des Browsers): Alarme für 14 Coins, 2 davon unbekannt → alle 12 bekannten bekommen Kurse,
#     Alarme in beiden Gruppen lösen aus, es gibt keine Endlos-Anmeldungen
#  B) Wächter-Seite (?view=watch): dasselbe; Coins ohne Kurs werden angezeigt und einmal protokolliert; der Abgleich mit
#     dem PC läuft auch dann weiter, wenn der Browser wiederholte Zeitgeber bremst (Fenster im Hintergrund)
# Aufruf: python3 test/v197d.py  → Screenshot in test/out/v197d_*.png
import json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e2e
from e2e import serve, OUT, route_handler
from v16 import FAKE_WS, LAST
import v193b
from v197c import ntfy, PRESET, PHONE, STORE, POLLS, phone, URL
from playwright.sync_api import sync_playwright

# Ab 1.9.20 kommen die Kurse zuerst von Binance Perp; über Bybit laufen nur noch Coins, die es bei Binance nicht als
# Perpetual gibt. Damit dieser Test weiter den Bybit-Strom prüft (Gruppen, abgelehnte Anmeldungen), kennt die
# nachgestellte Binance hier keinen der Test-Coins – so laufen alle wie bis 1.9.19 über Bybit.
e2e.PERPS[:] = ['XX%02dUSDT' % i for i in range(25)]

COINS = ['ADA', 'ALGO', 'BNB', 'DOGE', 'ENA', 'ETH', 'FOO', 'HYPE', 'NEAR', 'SEI', 'SOL', 'TON', 'XRP', 'ZEC']   # sortiert: Gruppe 1 = ADA…SEI, Gruppe 2 = SOL…ZEC
UNKNOWN = ['FOO', 'TON']
VALID = [c + 'USDT' for c in COINS if c not in UNKNOWN]

BYBIT = r"""
(() => {
  const Prev = window.WebSocket;
  const CFG = %CFG%;
  const valid = new Set(CFG.valid);
  const socks = new Set();
  window.__bybit = { sent: [], socks };
  class BybitWS {
    constructor(url) {
      this.url = url; this.readyState = 0; this.onopen = this.onmessage = this.onclose = this.onerror = null; this.subs = new Set();
      socks.add(this);
      setTimeout(() => { this.readyState = 1; this.onopen && this.onopen({}); }, 120);
    }
    _emit(o) { if (this.readyState === 1 && this.onmessage) this.onmessage({ data: JSON.stringify(o) }); }
    send(raw) {
      let m; try { m = JSON.parse(raw); } catch { return; }
      if (m.op === 'ping') { setTimeout(() => this._emit({ success: true, ret_msg: 'pong', conn_id: 'c', op: 'ping' }), 20); return; }
      if (m.op !== 'subscribe') return;
      window.__bybit.sent.push({ id: m.req_id || '', args: m.args });
      const rid = CFG.echo ? (m.req_id || '') : '';
      const bad = m.args.filter(a => !valid.has(a.slice(8))), dup = m.args.filter(a => this.subs.has(a));
      const fail = (why) => this._emit({ success: false, ret_msg: why, conn_id: 'c', req_id: rid, op: 'subscribe' });
      const ok = () => this._emit({ success: true, ret_msg: '', conn_id: 'c', req_id: rid, op: 'subscribe' });
      const snap = (a) => this._emit({ topic: a, type: 'snapshot', ts: Date.now(), data: { symbol: a.slice(8), lastPrice: '100', bid1Price: '99.9' } });
      setTimeout(() => {
        if (CFG.mode === 'all') {
          if (bad.length) return fail('Invalid symbol :[' + bad.join(',') + ']');
          ok(); for (const a of m.args) if (!this.subs.has(a)) { this.subs.add(a); snap(a); }
        } else {
          const good = m.args.filter(a => valid.has(a.slice(8)) && !this.subs.has(a));
          if (bad.length || dup.length) fail(bad.length ? 'Invalid symbol :[' + bad.join(',') + ']' : 'error:already subscribed,topic:' + dup[0]); else ok();
          for (const a of good) { this.subs.add(a); snap(a); }
        }
      }, 30);
    }
    close() { this.readyState = 3; socks.delete(this); this.onclose && this.onclose({}); }
  }
  const W = function (url, ...r) { return String(url).includes('stream.bybit.com/v5/public/linear') ? new BybitWS(url) : new Prev(url, ...r); };
  W.OPEN = 1;
  window.WebSocket = W;
  const each = (sym, f) => { let n = 0; for (const s of socks) if (s.subs.has('tickers.' + sym)) { f(s); n++; } return n; };
  window.__bybitPrice = (sym, p) => each(sym, s => s._emit({ topic: 'tickers.' + sym, type: 'delta', ts: Date.now(), data: { symbol: sym, lastPrice: String(p) } }));
  window.__bybitQuiet = (sym) => each(sym, s => s._emit({ topic: 'tickers.' + sym, type: 'delta', ts: Date.now(), data: { symbol: sym, bid1Price: '99.8' } }));
})();
"""
# wiederholte Zeitgeber mit 15 s (Abgleich des Wächters) fallen aus – wie in einem Fenster im Hintergrund
THROTTLE = "(() => { const si = window.setInterval; window.setInterval = (f, ms, ...a) => (ms === 15000 ? 0 : si(f, ms, ...a)); })();"


def main():
    srv = serve()
    errors, R, bad = [], {}, []
    def need(ok, msg):
        if not ok: bad.append(msg)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--host-resolver-rules=MAP tqi.test 127.0.0.1', '--no-proxy-server'])
        def context(cfg, *scripts):
            c = browser.new_context(viewport={'width': 1500, 'height': 900}, locale='de-DE', timezone_id='Europe/Berlin')
            c.add_init_script(FAKE_WS.replace('%LAST%', str(LAST)))
            c.add_init_script(BYBIT.replace('%CFG%', json.dumps(cfg)))
            for s in scripts: c.add_init_script(s)
            c.route(re.compile(r'https://(fapi|api|data-api)\.binance(\.vision|\.com).*'), route_handler)
            c.route(re.compile(r'https://(www\.okx)\.com.*'), route_handler)
            c.route(re.compile(r'https://www\.bitstamp\.net/.*'), route_handler)
            c.route(re.compile(r'https://(api\.bybit|api\.exchange\.coinbase)\.com.*'), v193b.other)
            c.route(re.compile(r'https://ntfy\.sh/.*'), ntfy)
            return c
        log = lambda tag: (lambda m: errors.append(f'[{tag}] {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)

        # ================= A) Chart am PC, drei Varianten von Bybit
        for tag, cfg in [('all', {'mode': 'all', 'echo': True}), ('all-noid', {'mode': 'all', 'echo': False}), ('partial', {'mode': 'partial', 'echo': True})]:
            ctx = context({**cfg, 'valid': VALID}, PRESET)
            pg = ctx.new_page(); pg.on('console', log(tag)); pg.on('pageerror', lambda e, tag=tag: errors.append(f'[pageerror {tag}] {e}')); pg.on('dialog', lambda d: d.accept())
            pg.goto(URL); pg.wait_for_function('window.tqi && tqi.bars.length > 100', timeout=30000); pg.wait_for_timeout(1200)
            pg.evaluate("(coins) => { for (const c of coins) tqi.ui.addAlertFor(c, 110, 'Test'); }", COINS)
            pg.wait_for_timeout(800)
            # frische Verbindung, damit genau eine Anmelde-Runde gezählt wird
            pg.evaluate("(() => { window.__bybit.sent = []; tqi.alertWatch.sockKey = ''; tqi.alertWatch.refresh(); })()")
            pg.wait_for_timeout(1800)
            sent = pg.evaluate("__bybit.sent")
            groups = [x for x in sent if x['id'].startswith('g.')]; singles = [x for x in sent if x['id'].startswith('s.')]
            got = pg.evaluate("[...tqi.alertWatch.prev.keys()].sort()")
            r = {'gruppen': [len(x['args']) for x in groups], 'einzeln': len(singles), 'kurse': len(got)}
            need(tqi_lead := pg.evaluate("tqi.alertWatch.lead"), f'{tag}: Fenster ist nicht Alarm-Wächter')
            need(r['gruppen'] == [10, 4], f'{tag}: Gruppen-Anmeldung falsch: {r["gruppen"]}')
            need(got == sorted(c for c in COINS if c not in UNKNOWN), f'{tag}: nicht alle bekannten Coins haben einen Kurs: {got}')
            need(all(len(x['args']) == 1 for x in singles) and 2 <= len(singles) <= 14, f'{tag}: Einzel-Anmeldungen falsch: {len(singles)}')
            need(pg.evaluate("tqi.alertWatch.sock.missing(0).sort().join(',')") == 'FOO,TON', f'{tag}: unbekannte Coins nicht erkannt: ' + pg.evaluate("tqi.alertWatch.sock.missing(0).join(',')"))
            # je ein Alarm aus beiden Gruppen
            n_ph = len(phone())
            hit = pg.evaluate("[__bybitPrice('XRPUSDT', 111), __bybitPrice('ADAUSDT', 112)]")
            pg.wait_for_timeout(900)
            fired = pg.evaluate("['XRP', 'ADA', 'SOL'].map(b => JSON.parse(localStorage.getItem('tqi-charts:draw:' + b)).filter(x => x.type === 'alert' && x.fired).length)")
            alog = pg.evaluate("JSON.parse(localStorage.getItem('tqi-charts:alarm-log') || '[]').map(x => x.b).sort()")
            r.update({'treffer': hit, 'ausgeloest': fired, 'verlauf': alog, 'handy': [x['message'][:40] for x in phone()[n_ph:]]})
            need(hit == [1, 1], f'{tag}: Kurse gehen nicht an genau eine Verbindung: {hit}')
            need(fired == [1, 1, 0] and alog == ['ADA', 'XRP'], f'{tag}: Alarme lösen nicht aus: {fired} {alog}')
            need(len(phone()) == n_ph + 2, f'{tag}: Handy-Nachrichten: {len(phone()) - n_ph} statt 2')
            # nach dem Auslösen: neue Verbindung (12 Coins mit Alarm) – wieder genau eine Runde, keine Endlosschleife
            pg.evaluate("window.__bybit.sent = []"); pg.wait_for_timeout(2500)
            again = pg.evaluate("__bybit.sent.length")
            pg.wait_for_timeout(2500)
            r['ruhe'] = [again, pg.evaluate("__bybit.sent.length")]
            need(r['ruhe'][0] == r['ruhe'][1] and r['ruhe'][1] <= 16, f'{tag}: Anmeldungen hören nicht auf: {r["ruhe"]}')
            R[tag] = r
            ctx.close()

        # ================= B) Wächter-Seite (Variante „all“), wiederholte Zeitgeber gebremst
        items = [{'id': 'al' + c, 'base': c, 'p': 110, 'cond': 'cross', 'note': 'Test', 'rearm': 0} for c in COINS]
        wv = {'topic': 'tqiw-abcdefghjkmn', 'push': {'ntfy': PHONE}, 'items': items, 'fired': {}, 'lastT': 0, 'ids': [], 'log': [], 'px': {}}
        preset = "if (!localStorage.getItem('tqi-charts:watcher')) localStorage.setItem('tqi-charts:watcher', %s);" % json.dumps(json.dumps(wv))
        ctx = context({'mode': 'all', 'echo': True, 'valid': VALID}, THROTTLE, preset)
        vps = ctx.new_page(); vps.on('console', log('vps')); vps.on('pageerror', lambda e: errors.append(f'[pageerror vps] {e}')); vps.on('dialog', lambda d: d.accept())
        p0 = len(POLLS)
        vps.goto(URL + '?view=watch'); vps.wait_for_function('window.tqiWatch && tqiWatch.run.prev.size >= 12', timeout=20000)
        t0 = time.time()
        need(vps.evaluate("tqiWatch.run.prev.size") == 12, 'Wächter: nicht genau 12 Coins mit Kurs')
        # 40 s lang nur „stille“ Ticker-Nachrichten (kein neuer Kurs): der Abgleich muss trotzdem weiterlaufen
        while time.time() - t0 < 40:
            vps.evaluate("__bybitQuiet('ADAUSDT')"); vps.wait_for_timeout(1000)
        R['abgleiche_in_40s'] = len(POLLS) - p0
        need(R['abgleiche_in_40s'] >= 3, f'Wächter: Abgleich läuft ohne Zeitgeber nicht weiter ({R["abgleiche_in_40s"]} Abfragen)')
        vps.evaluate("tqiWatch.render()"); vps.wait_for_timeout(200)
        rows = vps.evaluate("[...document.querySelectorAll('.wv-al:not(.head)')].map(r => [r.querySelector('b').textContent, r.querySelector('.wv-d:last-child').textContent])")
        R['ohne_kurs'] = [r[0] for r in rows if r[1] == 'kein Kurs']
        R['status'] = vps.evaluate("document.querySelector('#wvStat span').textContent")
        need(R['ohne_kurs'] == ['FOO', 'TON'], 'Wächter: Coins ohne Kurs nicht markiert: ' + str(R['ohne_kurs']))
        need(R['status'] == '12 Alarme überwacht · 2 ohne Kurs', 'Wächter: Status falsch: ' + R['status'])
        vps.screenshot(path=os.path.join(OUT, 'v197d_01_waechter_ohne_kurs.png'))
        # Alarm in der zweiten Gruppe (dieselbe wie TON): löst aus und geht aufs Handy
        n_ph = len(phone())
        vps.evaluate("__bybitPrice('XRPUSDT', 111)"); vps.wait_for_timeout(7000)
        R['ausgeloest'] = vps.evaluate("Object.keys(tqiWatch.state.fired)")
        R['handy'] = [x['message'][:60] for x in phone()[n_ph:]]
        need(R['ausgeloest'] == ['alXRP'] and len(R['handy']) == 1 and 'XRP' in R['handy'][0], f'Wächter: Alarm XRP nicht ausgelöst / nicht aufs Handy: {R["ausgeloest"]} {R["handy"]}')
        # danach neue Verbindung (13 Alarme): die Coins ohne Kurs bleiben markiert und stehen nur einmal im Protokoll
        vps.wait_for_timeout(1500); vps.evaluate("tqiWatch.render()"); vps.wait_for_timeout(200)
        rows = vps.evaluate("[...document.querySelectorAll('.wv-al:not(.head)')].map(r => [r.querySelector('b').textContent, r.querySelector('.wv-d:last-child').textContent])")
        logs = vps.evaluate("tqiWatch.state.log.map(l => l.x)")
        R['protokoll'] = [l[:46] for l in logs]
        need([r[0] for r in rows if r[1] == 'kein Kurs'] == ['FOO', 'TON'], 'Wächter: Markierung „kein Kurs“ geht nach dem Neu-Verbinden verloren')
        need(sum(1 for l in logs if l.startswith('TON: Bybit Perp liefert keinen Kurs')) == 1 and sum(1 for l in logs if l.startswith('FOO: Bybit Perp')) == 1, 'Wächter: „kein Kurs“ steht nicht genau einmal im Protokoll')
        need(vps.evaluate("tqiWatch.run.prev.size") == 11, 'Wächter: nach dem Auslösen nicht 11 Coins mit Kurs: ' + str(vps.evaluate("tqiWatch.run.prev.size")))
        ctx.close()
        browser.close()
    srv.shutdown()
    print(json.dumps(R, indent=1, ensure_ascii=False))
    for e in errors[:10]: print('FEHLER', e[:300])
    for b in bad: print('PROBLEM', b)
    print('OK' if not bad and not errors else 'PROBLEME')


if __name__ == '__main__':
    main()
