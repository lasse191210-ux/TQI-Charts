// Alarme auf Sachen: ein Alarm hängt an einer Zeichnung (Trendlinie, Strahl, horizontale Linie) oder an einer Linie eines
// Indikators (VWAP, VAH, ein Band, ein Level) und wandert mit ihr mit – statt an einem festen Preis zu stehen.
// Am Alarm (Zeichnung vom Typ „alert“) steht dazu:
//   link  { k: 'draw', id, part? }               folgt dieser Zeichnung (part = ±n: Band n beim Anchored VWAP)
//         { k: 'ind', uid, label, name }         folgt der Linie mit dem Namen „label“ dieses Indikators (Name der Linie im
//                                                gezeichneten Bild – auch wenn ihre Beschriftung im Chart aus ist)
//   ln    [t1, p1, t2, p2, log]                  nur bei schrägen Linien: zum Nachrechnen ohne offenen Chart (Wächter, andere Geräte)
//   hold  Zeit, bis zu der der Alarm ruht        nach einem Neuansatz der Linie (z. B. neuer Tag beim Tages-VWAP)
//   lt    Zeit des letzten Stands
// Der aktuelle Stand steht wie bei jedem Alarm in pts[0].p – alle, die Alarme prüfen, kommen damit zurecht.
import { storage } from './util.js';
import { TYPES } from './indicators.js';
import { LINKABLE, HOLD_MS, lineOf, crossMoving } from './linealarm.js';
export { LINKABLE, HOLD_MS, JUMP, lineOf, lineAt, crossMoving } from './linealarm.js';

const SAVE_MS = 20000;


export class ObjAlerts {
  constructor(app) {
    this.app = app;
    this.mem = new Map();      // Alarm → { side, p, sig }
    this.scene = null;
    this._saveT = 0; this._dirty = false;
    setInterval(() => { try { this.refresh(); } catch (e) { console.error('Alarme auf Linien', e); } }, 5000);
  }
  /** Mitwandernde Alarme des offenen Charts. */
  list() { return (this.app.drawings?.items || []).filter(x => x && x.type === 'alert' && x.link); }
  /** Alarm, der an dieser Zeichnung hängt (oder null) – part: an welchem Teil (0 = die Linie selbst, ±n = Band beim Anchored VWAP). */
  ofDrawing(it, part = 0) { return this.list().find(x => x.link.k === 'draw' && x.link.id === it.id && (x.link.part || 0) === part) || null; }
  /**
   * Scharfer Alarm an genau dieser Linie (target wie aus targets()) – oder null. Ein dauerhafter Alarm, der nach dem
   * Auslösen nur ruht (ab 1.9.16), hängt weiter an der Linie: er zählt mit, sonst käme in der Pause ein zweiter dazu.
   */
  activeOn(target) {
    if (!target) return null;
    return this.list().find(x => (!x.fired || x.rep === true) && (target.k === 'draw'
      ? x.link.k === 'draw' && x.link.id === target.id && (x.link.part || 0) === (target.part || 0)
      : x.link.k === 'ind' && x.link.uid === target.uid && x.link.label === target.label)) || null;
  }
  reset() { this.mem.clear(); }

  /** Linie eines Indikators im gezeichneten Bild: { p, restart } – restart = sie hat an der letzten Kerze neu angesetzt. */
  _indLine(link, scene = this.scene) {
    if (!scene) return null;
    const bars = this.app.bars, n = bars.length;
    for (const ln of scene.lines) {
      if (ln.uid !== link.uid || ln.name !== link.label || ln.rebase) continue;
      let v = NaN;
      for (let i = ln.vals.length - 1; i >= Math.max(0, ln.vals.length - 3) && !Number.isFinite(v); i--) v = ln.vals[i];
      if (!Number.isFinite(v)) return null;
      // neu angesetzt, wenn in den letzten Kerzen (höchstens eine halbe Stunde zurück) ein Bruch liegt
      let restart = 0;
      if (ln.breaks && n) for (let i = n - 1; i >= 0 && bars[n - 1].t - bars[i].t < HOLD_MS; i--) if (ln.breaks[i]) { restart = bars[i].t; break; }
      return { p: v, restart };
    }
    const end = n ? bars[n - 1].t : 0;
    for (const lv of scene.levels) {
      if (lv.uid !== link.uid || lv.name !== link.label || !Number.isFinite(lv.p)) continue;
      if (lv.to != null && lv.to < end) continue;   // nur Level, die bis jetzt reichen
      return { p: lv.p, restart: 0 };
    }
    return null;
  }
  /** Aktueller Stand eines mitwandernden Alarms (NaN, wenn die Linie gerade nicht bestimmbar ist). */
  levelNow(it, t = Date.now()) {
    const a = this.app, L = it.link;
    if (!L) return it.pts[0].p;
    if (L.k === 'draw') {
      const src = a.drawings.items.find(x => x.id === L.id);
      if (!src) return NaN;
      if (src.type === 'avwap' && a.replay?.on) return it.pts[0].p;   // Bar Replay: letzter echter Stand
      return a.drawings.lineLevel(src, t, L.part || 0);
    }
    return it.pts[0].p;
  }

  /** Woran sich ein Alarm hängen lässt: Zeichnungen und Indikator-Linien des offenen Charts, mit aktuellem Stand. */
  targets() {
    const a = this.app, d = a.drawings, out = [];
    const NAME = { trend: 'Trendlinie', ray: 'Strahl', hline: 'Horizontale Linie', hray: 'Horizontaler Strahl', avwap: 'Anchored VWAP' };
    for (const it of d?.items || []) {
      if (!LINKABLE.has(it.type) || !d.shown(it)) continue;
      // Anchored VWAP: die Linie selbst und – soweit eingeblendet – seine Bänder
      const parts = [0];
      if (it.type === 'avwap') for (let m = 1; m <= Math.min(3, +it.bands || 0); m++) parts.push(m, -m);
      for (const part of parts) {
        const p = d.lineLevel(it, undefined, part);
        if (!Number.isFinite(p)) continue;
        const nm = NAME[it.type] + (part ? ` ${part > 0 ? '+' : '−'}${Math.abs(part)}σ` : '') + (it.label ? ' „' + it.label + '“' : '');
        out.push({ k: 'draw', id: it.id, part, name: nm, sub: 'Zeichnung', p, has: !!this.activeOn({ k: 'draw', id: it.id, part }) });
      }
    }
    const sc = this.scene, seen = new Set();
    if (sc) {
      const title = (uid) => { const ind = a.state.indicators.find(x => x.uid === uid); try { return ind && TYPES[ind.type] ? TYPES[ind.type].title(ind.s) : ''; } catch { return ''; } };
      const push = (uid, label) => {
        const key = uid + '|' + label;
        if (!uid || !label || seen.has(key)) return;
        const r = this._indLine({ uid, label }, sc);
        if (!r) return;
        seen.add(key);
        out.push({ k: 'ind', uid, label, name: label, sub: title(uid), p: r.p, has: !!this.activeOn({ k: 'ind', uid, label }) });
      };
      for (const ln of sc.lines) push(ln.uid, ln.name);
      for (const lv of sc.levels) push(lv.uid, lv.name);
    }
    return out;
  }
  /** Indikator-Linien an einer Stelle im Chart (für das Rechtsklick-Menü): x, y in CSS-Pixeln, höchstens `max` Stück. */
  near(x, y, max = 3, tol = 9) {
    const a = this.app, d = a.drawings, sc = this.scene, n = a.bars.length;
    if (!sc || !n || !d?.chart) return [];
    const l = d.chart.timeScale().coordinateToLogical(x);
    if (l == null) return [];
    const i = Math.max(0, Math.min(n - 1, Math.round(l))), t = a.bars[i].t;
    const hit = new Map();
    const take = (uid, label, v) => {
      if (!uid || !label || !Number.isFinite(v)) return;
      const dy = Math.abs((d.pToY(v) ?? 1e9) - y);
      const key = uid + '|' + label;
      if (dy <= tol && !(hit.get(key) <= dy)) hit.set(key, dy);
    };
    for (const ln of sc.lines) if (!ln.rebase) take(ln.uid, ln.name, ln.vals[i]);
    for (const lv of sc.levels) if ((lv.from == null || lv.from <= t) && (lv.to == null || lv.to >= t)) take(lv.uid, lv.name, lv.p);
    const all = this.targets();
    return [...hit.entries()].sort((p, q) => p[1] - q[1]).map(([key]) => all.find(z => z.k === 'ind' && z.uid + '|' + z.label === key)).filter(Boolean).slice(0, max);
  }

  /** Alarm an eine Zeichnung oder Indikator-Linie hängen. target wie aus targets(). Gibt den Alarm zurück (oder null). */
  add(target, { cond = 'cross' } = {}) {
    const a = this.app, d = a.drawings, last = a.bars[a.bars.length - 1];
    if (!target || !last || !(target.p > 0)) return null;
    const it = d._create('alert', { t: last.t, p: target.p });
    if (!it) return null;
    it.cond = cond;
    it.link = target.k === 'draw' ? (target.part ? { k: 'draw', id: target.id, part: target.part } : { k: 'draw', id: target.id }) : { k: 'ind', uid: target.uid, label: target.label, name: target.sub || '' };
    it.note = (target.k === 'draw' ? target.name : target.label + (target.sub ? ' · ' + target.sub : '')).slice(0, 40);
    it.lt = Date.now();
    d.items.push(it);
    this.refresh(this.scene, true);
    d._changed();
    return it;
  }

  /** Stand aller mitwandernden Alarme neu bestimmen (nach jedem Neuberechnen und alle paar Sekunden). */
  refresh(scene = this.scene, force = false) {
    if (scene) this.scene = scene;
    const a = this.app, d = a.drawings;
    if (!d || !a.bars.length) return;
    const list = this.list();
    if (!list.length) { if (this.mem.size) this.mem.clear(); return; }
    const now = Date.now();
    // Bar Replay: der Chart steht an einem alten Zeitpunkt, die Kurse für die Alarme kommen aber weiter live – Linien, die aus
    // den Kerzen gerechnet werden (Indikatoren, Anchored VWAP), bleiben so lange auf ihrem letzten echten Stand
    const frozen = !!a.replay?.on;
    let moved = false, gone = false, urgent = force;
    for (const it of list) {
      const L = it.link;
      let p = NaN, sig = '', restart = 0, ln = null;
      if (L.k === 'draw') {
        const src = d.items.find(x => x.id === L.id);
        if (!src) { gone = true; it._gone = true; continue; }   // Linie gelöscht: Alarm geht mit
        if (frozen && src.type === 'avwap') continue;
        p = d.lineLevel(src, now, L.part || 0);
        ln = lineOf(src, !!a.state.log);
        sig = JSON.stringify([src.type, src.type === 'avwap' ? [src.pts[0].t, src.src] : src.pts, !!src.extL, !!a.state.log]);
      } else {
        if (frozen) continue;
        const r = this._indLine(L);
        const ind = a.state.indicators.find(x => x.uid === L.uid);
        sig = ind ? JSON.stringify(ind.s) + '|' + a.state.tf : '';
        if (r) { p = r.p; restart = r.restart; }
      }
      const m = this.mem.get(it.id) || {};
      // Linie verändert (verschoben, andere Einstellungen, andere Zeiteinheit): Seite neu merken, nichts auslösen
      if (m.sig != null && m.sig !== sig) { m.side = null; m.p = 0; }
      m.sig = sig;
      this.mem.set(it.id, m);
      if (restart && restart + HOLD_MS > now && (it.hold || 0) < restart + HOLD_MS) { it.hold = restart + HOLD_MS; m.side = null; m.p = 0; urgent = true; }
      if (JSON.stringify(ln) !== JSON.stringify(it.ln || null)) { if (ln) it.ln = ln; else delete it.ln; moved = true; urgent = true; }
      if (!Number.isFinite(p) || !(p > 0)) continue;
      if (Math.abs(p - it.pts[0].p) > Math.abs(p) * 1e-9) {
        it.pts[0].p = p; it.pts[1].p = p; it.lt = now; moved = true;
      }
    }
    if (gone) { d.items = d.items.filter(x => !x._gone); if (d.sel && d.sel._gone) d.sel = null; d._changed(); return; }
    for (const id of [...this.mem.keys()]) if (!list.some(x => x.id === id)) this.mem.delete(id);
    if (moved) { d._axisViews = d._buildAxis(); d.requestUpdate?.(); this._dirty = true; }
    // speichern (für den Wächter, andere Fenster und Geräte): sofort bei Wichtigem, sonst höchstens alle 20 Sekunden
    if (this._dirty && (urgent || now - this._saveT >= SAVE_MS)) {
      this._saveT = now; this._dirty = false;
      storage.set(d.key, d.items);
      a.remoteWatch?.soon();
    }
  }

  /** Vom Kurs-Takt aufgerufen: kreuzt der Kurs die Linie dieses Alarms? Rückgabe { up } oder null. */
  check(it, price, now = Date.now()) {
    const m = this.mem.get(it.id) || {};
    this.mem.set(it.id, m);
    const p = this.levelNow(it, now);
    if (!Number.isFinite(p)) return null;
    if ((it.hold || 0) > now) { m.side = price > p ? 1 : price < p ? -1 : m.side; m.p = p; return null; }
    return crossMoving(m, price, p, it.cond || 'cross', it.rearm || 0);
  }
}
