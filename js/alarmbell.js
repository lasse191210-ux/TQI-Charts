// Wecker für Preis-Alarme: großer Hinweis und lauter, sich wiederholender Ton, bis man ihn wegklickt (höchstens 5 Minuten).
// Im Mehrfach-Layout klingelt das Hauptfenster (die Zellen melden den Alarm dorthin), damit der Ton sicher kommt.
const CFG = 'tqi-charts:alarm';
let ctx = null, timer = 0, until = 0, box = null, lines = [];

/** Einstellungen des Weckers (gelten für alle Fenster und Zellen dieses Browsers). */
export function bellCfg() {
  try { return { bell: true, vol: 0.7, ...(JSON.parse(localStorage.getItem(CFG) || '{}') || {}) }; } catch { return { bell: true, vol: 0.7 }; }
}
export function setBellCfg(v) { try { localStorage.setItem(CFG, JSON.stringify({ ...bellCfg(), ...v })); } catch { /* Speicher voll */ } }

function audio() {
  try {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
  } catch { /* kein Ton */ }
  return ctx;
}
// Browser erlauben Ton erst nach einer Berührung: beim ersten Klick freischalten
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => audio(), { capture: true, once: true });
  window.addEventListener('keydown', () => audio(), { capture: true, once: true });
}

/** Ein Wecker-Muster: drei schnelle Töne hoch-tief-hoch. */
function pattern(vol) {
  const c = audio();
  if (!c) return;
  try {
    const t = c.currentTime;
    for (const [k, f] of [[0, 988], [0.18, 1319], [0.36, 988], [0.54, 1319]]) {
      const o = c.createOscillator(), g = c.createGain();
      o.type = 'square'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + k);
      g.gain.exponentialRampToValueAtTime(Math.max(0.01, 0.35 * vol), t + k + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + k + 0.15);
      o.connect(g).connect(c.destination);
      o.start(t + k); o.stop(t + k + 0.16);
    }
  } catch { /* kein Ton */ }
}

function show(doc) {
  if (!box || !box.isConnected) {
    box = doc.createElement('div');
    box.className = 'tqi-bell';
    box.setAttribute('role', 'alertdialog');
    box.style.cssText = 'position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.35);font-family:Inter,system-ui,sans-serif';
    box.innerHTML = `<div style="background:#c62828;color:#fff;border-radius:14px;padding:22px 26px;min-width:300px;max-width:90vw;box-shadow:0 12px 40px rgba(0,0,0,.35);text-align:center">
      <div style="font-size:22px;font-weight:700;letter-spacing:.02em">🔔 ALARM</div>
      <div class="tqi-bell-lines" style="margin:12px 0 16px;font-size:16px;line-height:1.45"></div>
      <button type="button" class="tqi-bell-stop" style="font:inherit;font-size:16px;font-weight:700;padding:10px 28px;border:0;border-radius:10px;background:#fff;color:#c62828;cursor:pointer">Stopp</button>
      <div style="margin-top:8px;font-size:12px;opacity:.85">Klingelt, bis du auf Stopp drückst (höchstens 5 Minuten)</div></div>`;
    box.querySelector('.tqi-bell-stop').onclick = () => stopBell();
    box.addEventListener('pointerdown', (e) => { if (e.target === box) stopBell(); });
    doc.body.appendChild(box);
    doc.addEventListener('keydown', onKey, true);
  }
  box.querySelector('.tqi-bell-lines').innerHTML = lines.map(l => `<div>${esc(l.text)}</div>`).join('');
}
function onKey(e) { if (box && (e.key === 'Escape' || e.key === 'Enter')) { e.preventDefault(); stopBell(); } }
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/** Wecker starten (oder weiteren Alarm dazuschreiben). */
export function ringBell(text, { maxMs = 300000 } = {}) {
  const { vol } = bellCfg();
  lines.unshift({ text, t: Date.now() });
  lines = lines.slice(0, 6);
  show(document);
  until = Date.now() + maxMs;
  if (!timer) {
    pattern(vol);
    try { navigator.vibrate?.([500, 200, 500, 200, 500]); } catch { /* egal */ }
    timer = setInterval(() => {
      if (Date.now() > until) { stopBell(); return; }
      pattern(vol);
      try { navigator.vibrate?.([500, 200, 500]); } catch { /* egal */ }
    }, 1500);
  }
}

/** Wecker aus. */
export function stopBell() {
  clearInterval(timer); timer = 0; lines = [];
  if (box) { box.ownerDocument.removeEventListener('keydown', onKey, true); box.remove(); box = null; }
  try { navigator.vibrate?.(0); } catch { /* egal */ }
}
export const bellRinging = () => !!timer;
