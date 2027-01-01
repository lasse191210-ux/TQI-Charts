import { App } from './app.js';
import { APP, exCell, WS_SLOT0, WS_SLOT1 } from './config.js';
import { storesToMainNow, storesToMain } from './mainmarket.js';

// Installation als App (Chrome/Edge auf PC und Android): Ereignis merken, Knopf zeigen
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__installEvt = e; window.tqi?.ui?.renderInstall?.(); });
window.addEventListener('appinstalled', () => { window.__installEvt = null; window.tqi?.ui?.renderInstall?.(); window.tqi?.ui?.toast?.('TQI Charts ist installiert – du findest die App im Startmenü bzw. auf dem Desktop.', 'info', 6000); });

// Mehrere Charts: ?multi=4 baut die Layout-Seite, jede Zelle lädt ?slot=N&embed=1 (eigener Speicher je Zelle).
// ?slot=10 … 20 ohne embed = eigenes Fenster mit eigenen Einstellungen und Zeichnungen. 21 … 24 = Layout „4 Zeiteinheiten“,
// 27 / 28 = Ansicht „Ausführung“ (mit in=mtf dieselben Zellen neben den „4 Charts“).
// ?multi=ws = Workspace (ab 1.9.18): frei angeordnete Fenster, jedes mit eigenem Speicher ab 40 (ws=1 in der Adresse).
const q = new URLSearchParams(location.search);
const multi = q.get('multi');
// Einmalige Umstellung auf Binance Perp (1.9.20, siehe mainmarket.js): im eigenen Fenster gleich beim Start – bevor ein
// Chart oder die Layout-Seite ihren Stand liest. Fehlt die Symbol-Liste von Binance noch (-1), wird sie geladen; die
// Layout-Seiten laden danach einmal neu (sie haben ihren Stand schon gelesen), der normale Chart wechselt selbst.
const mkNow = window.top === window ? storesToMainNow() : 0;
const mkLater = (reload) => {
  if (mkNow >= 0) return;
  storesToMain().then((n) => {
    let once = false;
    try { once = !sessionStorage.getItem('tqi-mk-reload'); if (n > 0 && reload && once) sessionStorage.setItem('tqi-mk-reload', '1'); } catch { once = false; }
    if (n > 0 && reload && once) location.reload();
  }).catch(() => {});
};
if (multi === 'ws' && window.top === window) {
  mkLater(true);
  import('./workspace.js').then(m => m.hostWorkspace());
} else if (multi && window.top === window) {
  mkLater(true);
  import('./multi.js').then(m => m.hostMulti(multi));
} else if (q.get('view') === 'dom') {
  // eigenes DOM-Fenster: Vorlage „ATAS“ (Smart DOM) oder „DeepDOM“ (Heatmap + Leiter)
  if (q.get('embed') === '1') document.body.classList.add('embed');
  import('./domview.js').then(m => { window.tqiDom = m.hostDom(document.getElementById('app'), { style: q.get('style') }); });
} else if (q.get('view') === 'tape') {
  // nur Orderbuch + Smart Tape (Zelle im Layout „Orderflow wie ATAS“)
  if (q.get('embed') === '1') document.body.classList.add('embed');
  import('./tapeview.js').then(m => { window.tqiTape = m.hostTape(document.getElementById('app')); });
} else if (q.get('view') === 'watch') {
  // Alarm-Wächter ohne Chart (z. B. im Browser des VPS): prüft die Alarme vom PC rund um die Uhr
  import('./watchview.js').then(m => { window.tqiWatch = m.hostWatch(document.getElementById('app')); });
} else if (q.get('view') === 'flow') {
  // Tape + Orderbuch einer Börse ohne Chart (Zelle im Layout „Coin-Orderflow“)
  if (q.get('embed') === '1') document.body.classList.add('embed');
  import('./flowview.js').then(m => { window.tqiFlow = m.hostFlow(document.getElementById('app'), { market: q.get('m'), base: q.get('b') }); });
} else {
  // 27 / 28 = Zellen der Ansicht „Ausführung“ (ab 1.9.15), 40 … = Fenster eines Workspace (ab 1.9.18)
  const slot = Math.max(1, Math.min(WS_SLOT1, +q.get('slot') || 1));
  // erste Öffnung einer Zelle: Vorlage, Zeiteinheit und Symbol aus der Adresse (z. B. Orderflow-Layout); sp = Kerzenabstand;
  // pin = die Vorlage der Zelle bleibt beim Wechsel des Symbols (Layout „4 Zeiteinheiten“)
  APP.init = { tpl: q.get('tpl'), tf: q.get('tf'), market: q.get('m'), base: q.get('b'), sp: +q.get('sp') || 0, theme: q.get('th'), pin: q.get('pin') === '1' };
  APP.slot = slot;
  APP.embed = q.get('embed') === '1' && window.parent !== window;
  // Fenster eines Workspace: Delta-Kerzen und Heatmap verhalten sich dort wie die Zellen der „Ausführung“ (ex=fp / ex=heat)
  APP.ws = APP.embed && slot >= WS_SLOT0 && q.get('ws') === '1';
  APP.ex = exCell(slot) || (APP.ws && (q.get('ex') === 'fp' || q.get('ex') === 'heat') ? q.get('ex') : null);
  // Zelle der „Ausführung“ als Spalte in den „4 Charts“ (ab 1.9.16, ?in=mtf): sie zeigt die Einzeichnungen dieser Ansicht
  APP.exIn = APP.ex && APP.embed && q.get('in') === 'mtf' ? 'mtf' : null;
  // Zelle der Ansicht „1 Chart groß“ (ab 1.9.21): dieselben Zellen wie die „4 Charts“, das Menü „Vorlagen“ zeigt die Ansicht an
  APP.big = APP.embed && q.get('one') === '1';
  // Workspace, der die Einzeichnungen der „4 Charts“ zeigt (sonst die des normalen Charts)
  APP.wsDraw = APP.ws && q.get('in') === 'mtf' ? 'mtf' : null;
  if (slot > 1) APP.key = APP.key + ':s' + slot;
  if (APP.embed) document.body.classList.add('embed');
  // eigene Fenster (Slot 10 … 20): „offen“-Zeichen, damit „Neues Fenster“ einen freien Speicher wählt
  if (slot >= 10 && slot <= 20 && !APP.embed) {
    const alive = 'tqi-charts:alive:s' + slot;
    const beat = () => { try { localStorage.setItem(alive, String(Date.now())); } catch { /* Speicher voll */ } };
    beat(); setInterval(beat, 4000);
    window.addEventListener('pagehide', () => { try { localStorage.removeItem(alive); } catch { /* egal */ } });
  }
  mkLater(false);
  const app = new App(document.getElementById('app'));
  window.tqi = app;
  app.init().then(() => { if (APP.embed) import('./multi.js').then(m => m.linkSlot(app, slot)); }).catch((e) => {
    console.error(e);
    const t = document.getElementById('toasts');
    if (t) t.innerHTML = `<div class="toast error">Start fehlgeschlagen: ${String(e.message || e)}</div>`;
  });
}

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
