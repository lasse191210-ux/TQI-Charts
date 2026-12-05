// Orderflow-Fenster ohne Chart (für das Layout „Orderflow wie ATAS“): links das Orderbuch (Vorlage ATAS Smart DOM
// oder DeepDOM, umschaltbar), rechts das Smart Tape – beides live aus ATAS (nur lokal, 127.0.0.1). Nur anzeigen.
import { AtasBridge } from './atas.js';
import { AtasPanels } from './atasui.js';
import { ATAS_INFO } from './exchanges.js';
import { Emitter, localTz } from './util.js';
import { DomView, domMarkup } from './domview.js';

export function hostTape(root) {
  document.body.classList.add('tape-host');
  const dark = (() => { try { return (JSON.parse(localStorage.getItem('tqi-charts:v1') || '{}').theme || 'dark') !== 'light'; } catch { return true; } })();
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  let cfg = { style: 'atas', ticks: 1, rowH: 18, trades: 5, hist: 5, big: 0, bubMin: 0 };
  try { Object.assign(cfg, JSON.parse(localStorage.getItem('tqi-dom:v1') || '{}')); } catch { /* egal */ }
  root.innerHTML = `<div class="tv-wrap">
    <section class="tv-col" id="tvDom">${domMarkup(cfg)}</section>
    <section class="tv-col"><div class="rhead" id="tvTapeH"></div><div class="rbody" id="tvTapeB"></div></section>
  </div>`;
  const atas = new AtasBridge();
  // schlanke „App“ für die Seitenleisten-Bausteine
  const app = Object.assign(new Emitter(), { atas, tz: localTz(), market: { local: !!ATAS_INFO }, state: { rightOpen: true, rightPanel: 'tape' }, sess: null });
  const ui = new AtasPanels(app);
  const dom = new DomView(document.querySelector('#tvDom .dv'), atas, cfg, () => { try { localStorage.setItem('tqi-dom:v1', JSON.stringify(cfg)); } catch { /* egal */ } });
  ui.tape(document.getElementById('tvTapeH'), document.getElementById('tvTapeB'));
  setInterval(() => { atas.need('dom'); atas.need('tape'); }, 1500);
  atas.need('dom'); atas.need('tape');
  return { atas, ui, dom };
}
