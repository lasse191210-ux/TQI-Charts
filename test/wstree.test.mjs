// Rechentests ab 1.9.18: Anordnung der Fenster im Workspace (js/wstree.js) – andocken, Reiter, Trenner, Rechtecke.
// Aufruf: node --test test/wstree.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { leaf, clean, leaves, winIds, findLeaf, removeWin, activate, dock, layout, resize, addAuto, zoneAt, zoneRect, repair, build, MIN_SHARE } from '../js/wstree.js';

const BOX = { x: 0, y: 0, w: 1000, h: 600 };
const sum = (a) => a.reduce((x, y) => x + y, 0);
const shape = (n) => (n.t === 'tabs' ? n.wins.join('+') + (n.wins.length > 1 ? '*' + n.act : '') : `${n.t}(${n.kids.map(shape).join(',')})`);

test('erstes Fenster: ein Feld; andocken rechts, unten, als Reiter', () => {
  let r = dock(null, 1, null, 'right');
  assert.deepEqual(r, leaf(1));
  r = dock(r, 2, 1, 'right');
  assert.equal(shape(r), 'row(1,2)'); assert.deepEqual(r.sz, [0.5, 0.5]);
  r = dock(r, 3, 2, 'bottom');
  assert.equal(shape(r), 'row(1,col(2,3))');
  r = dock(r, 4, 1, 'center');
  assert.equal(shape(r), 'row(1+4*4,col(2,3))', 'als Reiter dazu, der neue liegt vorn');
  r = dock(r, 5, 3, 'left');
  assert.equal(shape(r), 'row(1+4*4,col(2,row(5,3)))');
  assert.deepEqual(winIds(r), [1, 4, 2, 5, 3]);
});

test('gleiche Richtung wird nicht verschachtelt: das Ziel teilt seinen Anteil', () => {
  let r = build(['row', [1, 0.6], [2, 0.4]]);
  r = dock(r, 3, 2, 'right');
  assert.equal(shape(r), 'row(1,2,3)');
  assert.deepEqual(r.sz, [0.6, 0.2, 0.2]);
  r = dock(r, 4, 1, 'left');
  assert.equal(shape(r), 'row(4,1,2,3)');
  assert.deepEqual(r.sz, [0.3, 0.3, 0.2, 0.2]);
});

test('Rand der ganzen Fläche: ein Drittel auf dieser Seite', () => {
  const r0 = build(['row', 1, ['col', 2, 3]]);
  let r = dock(r0, 9, null, 'bottom');
  assert.equal(shape(r), 'col(row(1,col(2,3)),9)');
  assert.ok(Math.abs(r.sz[1] - 1 / 3) < 0.001);
  r = dock(r0, 9, null, 'left');
  assert.equal(shape(r), 'row(9,1,col(2,3))', 'gleiche Richtung: neben die vorhandenen Felder');
  assert.ok(Math.abs(r.sz[0] - 1 / 3) < 0.001 && Math.abs(sum(r.sz) - 1) < 0.001);
});

test('umziehen: Fenster aus einem Feld in ein anderes; das leere Feld verschwindet', () => {
  let r = build(['row', 1, ['col', 2, 3]]);
  r = dock(r, 3, 1, 'center');
  assert.equal(shape(r), 'row(1+3*3,2)', 'die Teilung mit nur noch einem Feld löst sich auf');
  r = dock(r, 3, 1, 'top');
  assert.equal(shape(r), 'row(col(3,1),2)', 'Reiter wieder herauslösen: über das eigene Feld');
  r = dock(r, 2, 2, 'left');
  assert.equal(shape(r), 'row(2,col(3,1))', 'ohne gültiges Ziel (sich selbst): an den Rand');
});

test('Fenster schließen und Reiter wechseln', () => {
  let r = build(['row', 1, ['col', 2, 3]]);
  r = dock(r, 4, 2, 'center');
  assert.equal(findLeaf(r, 2).act, 4);
  r = activate(r, 2);
  assert.equal(findLeaf(r, 2).act, 2);
  r = removeWin(r, 2);
  assert.equal(shape(r), 'row(1,col(4,3))'); assert.equal(findLeaf(r, 4).act, 4, 'der übrige Reiter ist vorn');
  r = removeWin(removeWin(r, 4), 3);
  assert.deepEqual(r, leaf(1));
  assert.equal(removeWin(r, 1), null);
  assert.equal(removeWin(null, 1), null);
});

test('Rechtecke: Felder füllen die Fläche, dazwischen liegt je ein Trenner', () => {
  const r = build(['row', [1, 0.5], [['col', [2, 0.25], [3, 0.75]], 0.5]]);
  const { cells, splits } = layout(r, BOX, 4);
  assert.equal(cells.length, 3); assert.equal(splits.length, 2);
  const [a, b, c] = cells;
  assert.deepEqual([a.x, a.y, a.w, a.h], [0, 0, 498, 600]);
  assert.deepEqual([b.x, b.y, b.w, b.h], [502, 0, 498, 149]);
  assert.deepEqual([c.x, c.y, c.w, c.h], [502, 153, 498, 447]);
  const v = splits.find(s => s.dir === 'v'), h = splits.find(s => s.dir === 'h');
  assert.deepEqual([v.x, v.y, v.w, v.h, v.total], [498, 0, 4, 600, 996]);
  assert.deepEqual([h.x, h.y, h.w, h.h, h.total, h.path], [502, 149, 498, 4, 596, [1]]);
  assert.deepEqual(layout(null, BOX), { cells: [], splits: [] });
});

test('Trenner ziehen: nur die zwei Nachbarn ändern sich, mit Mindestgröße', () => {
  let r = build(['row', [1, 0.5], [2, 0.3], [3, 0.2]]);
  r = resize(r, [], 0, 0.1);
  assert.deepEqual(r.sz, [0.6, 0.2, 0.2]);
  r = resize(r, [], 1, -0.5);
  assert.ok(Math.abs(r.sz[1] - MIN_SHARE) < 1e-9 && Math.abs(r.sz[2] - (0.4 - MIN_SHARE)) < 1e-9 && r.sz[0] === 0.6, 'nicht kleiner als die Mindestgröße');
  let n = build(['row', 1, ['col', [2, 0.5], [3, 0.5]]]);
  n = resize(n, [1], 0, 0.2);
  assert.deepEqual(n.kids[1].sz, [0.7, 0.3]); assert.deepEqual(n.sz, [0.5, 0.5]);
  assert.deepEqual(resize(n, [1], 5, 0.2), n, 'unbekannter Trenner: nichts geändert');
});

test('neues Fenster ohne Ziel: das größte Feld wird an der längeren Seite geteilt', () => {
  let r = addAuto(null, 1, BOX);
  assert.deepEqual(r, leaf(1));
  r = addAuto(r, 2, BOX);
  assert.equal(shape(r), 'row(1,2)', 'breites Feld: nebeneinander');
  r = addAuto(r, 3, BOX);
  assert.equal(shape(r), 'row(col(1,3),2)', 'hohes Feld (498 × 600): übereinander');
  r = addAuto(r, 4, BOX);
  assert.equal(shape(r), 'row(col(1,3),col(2,4))');
});

test('Zone unter der Maus und Vorschau', () => {
  const c = { x: 100, y: 50, w: 400, h: 300 };
  assert.equal(zoneAt(c, 300, 200), 'center');
  assert.equal(zoneAt(c, 120, 200), 'left');
  assert.equal(zoneAt(c, 480, 200), 'right');
  assert.equal(zoneAt(c, 300, 60), 'top');
  assert.equal(zoneAt(c, 300, 340), 'bottom');
  assert.deepEqual(zoneRect(c, 'right'), { x: 300, y: 50, w: 200, h: 300 });
  assert.deepEqual(zoneRect(c, 'top'), { x: 100, y: 50, w: 400, h: 150 });
  assert.deepEqual(zoneRect(c, 'center'), c);
  const e = zoneRect(BOX, 'bottom', true);
  assert.ok(Math.abs(e.h - 200) < 1e-9 && Math.abs(e.y - 400) < 1e-9);
});

test('aufräumen und reparieren: Unbekanntes fällt heraus, Fenster ohne Platz kommen als Reiter dazu', () => {
  assert.equal(clean({ t: 'row', kids: [{ t: 'tabs', wins: [], act: null }], sz: [1] }), null);
  assert.equal(clean({ foo: 1 }), null);
  const messy = { t: 'row', kids: [{ t: 'row', kids: [leaf(1), leaf(2)], sz: [1, 1] }, { t: 'col', kids: [leaf(3)], sz: [1] }, { t: 'tabs', wins: [4, 4, null], act: 9 }], sz: [2, 1, 1] };
  const r = clean(messy);
  assert.equal(shape(r), 'row(1,2,3,4)');
  assert.deepEqual(r.sz, [0.25, 0.25, 0.25, 0.25]);
  const fixed = repair(build(['row', 1, ['col', 2, 7]]), [1, 2, 5]);
  assert.equal(shape(fixed), 'row(1+5*5,2)');
  assert.deepEqual(repair(null, [3]), leaf(3));
  assert.equal(repair(build(['row', 1, 2]), []), null);
  assert.deepEqual(leaves(build(['col', 1, 2])).map(l => l.wins[0]), [1, 2]);
});
