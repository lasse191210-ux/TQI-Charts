// Workspace (ab 1.9.18): Anordnung der Fenster als Baum – reine Rechenfunktionen ohne Seite (Tests: test/wstree.test.mjs).
// Knoten:  { t: 'row', kids: [Knoten …], sz: [Anteile …] }      Felder nebeneinander
//          { t: 'col', kids: [Knoten …], sz: [Anteile …] }      Felder übereinander
//          { t: 'tabs', wins: [Fenster-Nummer …], act: Nummer }  ein Feld; mehrere Fenster darin liegen als Reiter hintereinander
// Kein Knoten wird verändert: jede Funktion gibt einen neuen Baum zurück (oder null, wenn kein Fenster mehr da ist).

/** Kleinster Anteil eines Feldes an seiner Teilung (damit sich nichts auf null zusammenschieben lässt). */
export const MIN_SHARE = 0.08;

export const leaf = (id) => ({ t: 'tabs', wins: [id], act: id });
const isSplit = (n) => !!n && (n.t === 'row' || n.t === 'col') && Array.isArray(n.kids);
const isLeaf = (n) => !!n && n.t === 'tabs' && Array.isArray(n.wins);
const round = (x) => Math.round(x * 10000) / 10000;

function normalize(sz) {
  const min = Math.min(MIN_SHARE, 1 / sz.length / 2);
  const s = sz.map(x => Math.max(min, Number.isFinite(x) ? x : 0));
  const sum = s.reduce((a, b) => a + b, 0) || 1;
  return s.map(x => round(x / sum));
}

/**
 * Baum aufräumen: leere Felder weg, Teilungen mit nur einem Kind auflösen, gleich gerichtete Teilungen zusammenziehen
 * (die Enkel behalten ihre Größe), Anteile auf Summe 1. Ungültiges wird verworfen.
 */
export function clean(n) {
  if (isLeaf(n)) {
    const wins = [...new Set(n.wins.filter(x => x != null))];
    if (!wins.length) return null;
    return { t: 'tabs', wins, act: wins.includes(n.act) ? n.act : wins[0] };
  }
  if (!isSplit(n)) return null;
  const kids = [], sz = [];
  n.kids.forEach((k, i) => {
    const c = clean(k);
    if (!c) return;
    const s = (Array.isArray(n.sz) && +n.sz[i] > 0 ? +n.sz[i] : 0) || 1 / n.kids.length;
    if (isSplit(c) && c.t === n.t) c.kids.forEach((g, j) => { kids.push(g); sz.push(s * c.sz[j]); });
    else { kids.push(c); sz.push(s); }
  });
  if (!kids.length) return null;
  if (kids.length === 1) return kids[0];
  return { t: n.t, kids, sz: normalize(sz) };
}

/** Alle Felder, von links oben nach rechts unten. */
export function leaves(n, out = []) {
  if (isLeaf(n)) out.push(n);
  else if (isSplit(n)) for (const k of n.kids) leaves(k, out);
  return out;
}
export const winIds = (n) => leaves(n).flatMap(l => l.wins);
/** Das Feld, in dem das Fenster liegt – oder null. */
export const findLeaf = (n, id) => leaves(n).find(l => l.wins.includes(id)) || null;

const mapLeaves = (n, fn) => (isLeaf(n) ? fn(n) : isSplit(n) ? { ...n, kids: n.kids.map(k => mapLeaves(k, fn)) } : n);

/** Fenster aus dem Baum nehmen. */
export function removeWin(root, id) {
  return clean(mapLeaves(root, (l) => (l.wins.includes(id) ? { ...l, wins: l.wins.filter(x => x !== id) } : l)));
}
/** Reiter nach vorn holen. */
export function activate(root, id) {
  return mapLeaves(root, (l) => (l.wins.includes(id) && l.act !== id ? { ...l, act: id } : l));
}

/**
 * Fenster id andocken. target = ein Fenster des Ziel-Feldes, zone: 'center' = als Reiter dazu, 'left' | 'right' | 'top' |
 * 'bottom' = das Feld teilen (das neue Fenster bekommt die Hälfte auf dieser Seite). target == null = an den Rand der
 * ganzen Fläche (ein Drittel auf dieser Seite). Liegt id schon im Baum, zieht es um.
 */
export function dock(root, id, target, zone) {
  const r = removeWin(root, id);
  if (!r) return leaf(id);
  const z = ['left', 'right', 'top', 'bottom', 'center'].includes(zone) ? zone : 'right';
  const dir = z === 'left' || z === 'right' ? 'row' : 'col', first = z === 'left' || z === 'top';
  if (target == null || target === id || !findLeaf(r, target)) {
    if (z === 'center') return dock(r, id, leaves(r)[0].wins[0], 'center');
    return clean({ t: dir, kids: first ? [leaf(id), r] : [r, leaf(id)], sz: first ? [1 / 3, 2 / 3] : [2 / 3, 1 / 3] });
  }
  return clean(mapLeaves(r, (l) => {
    if (!l.wins.includes(target)) return l;
    if (z === 'center') return { t: 'tabs', wins: [...l.wins, id], act: id };
    return { t: dir, kids: first ? [leaf(id), l] : [l, leaf(id)], sz: [0.5, 0.5] };
  }));
}

/**
 * Rechtecke aller Felder und Trenner. box = { x, y, w, h } der Fläche, gap = Abstand zwischen zwei Feldern (dort liegt
 * der Trenner). Feld: { leaf, path, x, y, w, h }; Trenner: { path, i, dir: 'v' | 'h', x, y, w, h, total } – path führt
 * zur Teilung, i = Trenner zwischen Kind i und i + 1, total = verteilbare Länge der Teilung in Bildpunkten.
 */
export function layout(root, box, gap = 4) {
  const cells = [], splits = [];
  const walk = (n, b, path) => {
    if (isLeaf(n)) { cells.push({ leaf: n, path, x: b.x, y: b.y, w: b.w, h: b.h }); return; }
    if (!isSplit(n)) return;
    const horiz = n.t === 'row', total = Math.max(0, (horiz ? b.w : b.h) - gap * (n.kids.length - 1));
    let pos = horiz ? b.x : b.y;
    n.kids.forEach((k, i) => {
      const size = total * n.sz[i];
      walk(k, horiz ? { x: pos, y: b.y, w: size, h: b.h } : { x: b.x, y: pos, w: b.w, h: size }, [...path, i]);
      pos += size;
      if (i < n.kids.length - 1) {
        splits.push(horiz ? { path, i, dir: 'v', x: pos, y: b.y, w: gap, h: b.h, total } : { path, i, dir: 'h', x: b.x, y: pos, w: b.w, h: gap, total });
        pos += gap;
      }
    });
  };
  if (root) walk(root, box, []);
  return { cells, splits };
}

/** Trenner ziehen: in der Teilung unter path wandert der Anteil d (+ = nach rechts bzw. unten) von Kind i + 1 zu Kind i. */
export function resize(root, path, i, d) {
  const walk = (n, p) => {
    if (!isSplit(n)) return n;
    if (p.length) return { ...n, kids: n.kids.map((k, j) => (j === p[0] ? walk(k, p.slice(1)) : k)) };
    if (!(i >= 0 && i < n.kids.length - 1)) return n;
    const sz = [...n.sz], both = sz[i] + sz[i + 1], min = Math.min(MIN_SHARE, both / 4);
    const a = Math.max(min, Math.min(both - min, sz[i] + d));
    sz[i] = round(a); sz[i + 1] = round(both - a);
    return { ...n, sz };
  };
  return walk(root, path);
}

/** Neues Fenster ohne Ziel: das größte Feld teilen – an seiner längeren Seite. */
export function addAuto(root, id, box, gap = 4) {
  if (!root) return leaf(id);
  const { cells } = layout(root, box, gap);
  let best = cells[0];
  for (const c of cells) if (c.w * c.h > best.w * best.h) best = c;
  return dock(root, id, best.leaf.wins[0], best.w >= best.h * 1.15 ? 'right' : 'bottom');
}

/** Wohin zeigt die Maus in einem Feld? Mitte = als Reiter dazu, sonst die nächste Kante. */
export function zoneAt(c, x, y) {
  const fx = (x - c.x) / Math.max(1, c.w), fy = (y - c.y) / Math.max(1, c.h);
  if (fx > 0.3 && fx < 0.7 && fy > 0.3 && fy < 0.7) return 'center';
  return [['left', fx], ['right', 1 - fx], ['top', fy], ['bottom', 1 - fy]].sort((a, b) => a[1] - b[1])[0][0];
}
/** Vorschau: wo das Fenster nach dem Loslassen liegt (b = Rechteck des Feldes bzw. der ganzen Fläche, edge = am Rand der Fläche). */
export function zoneRect(b, zone, edge = false) {
  const f = edge ? 1 / 3 : 0.5;
  if (zone === 'left') return { x: b.x, y: b.y, w: b.w * f, h: b.h };
  if (zone === 'right') return { x: b.x + b.w * (1 - f), y: b.y, w: b.w * f, h: b.h };
  if (zone === 'top') return { x: b.x, y: b.y, w: b.w, h: b.h * f };
  if (zone === 'bottom') return { x: b.x, y: b.y + b.h * (1 - f), w: b.w, h: b.h * f };
  return { x: b.x, y: b.y, w: b.w, h: b.h };
}

/**
 * Baum gegen die Liste der Fenster prüfen (nach dem Laden oder Import): unbekannte und doppelte Fenster fallen heraus,
 * Fenster ohne Platz kommen als Reiter in das erste Feld.
 */
export function repair(root, ids) {
  const known = new Set(ids), seen = new Set();
  let r = clean(mapLeaves(root, (l) => ({ ...l, wins: l.wins.filter(x => known.has(x) && !seen.has(x) && seen.add(x)) })));
  for (const id of ids) if (!seen.has(id)) r = r ? dock(r, id, leaves(r)[0].wins[0], 'center') : leaf(id);
  return r;
}

/** Baum aus einer kurzen Beschreibung: Zahl = Fenster, ['row' | 'col', [Kind, Anteil] …]. */
export function build(spec) {
  if (!Array.isArray(spec)) return leaf(spec);
  const [t, ...kids] = spec;
  return clean({ t, kids: kids.map(k => build(Array.isArray(k) && k.length === 2 && typeof k[1] === 'number' && !['row', 'col'].includes(k[0]) ? k[0] : k)), sz: kids.map(k => (Array.isArray(k) && k.length === 2 && typeof k[1] === 'number' && !['row', 'col'].includes(k[0]) ? k[1] : 1)) });
}
