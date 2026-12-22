// Kleiner QR-Code-Erzeuger (Byte-Modus, Fehlerkorrektur M, Versionen 1–6 = bis 106 Zeichen) – ohne fremde Bibliothek,
// damit z. B. das ntfy-Thema für die Handy-Nachricht vom Bildschirm gescannt werden kann. Ausgabe als SVG.
// Aufbau nach ISO/IEC 18004: Daten + Reed-Solomon, Funktionsmuster, Zickzack-Belegung, beste der 8 Masken.

// Version → [Datenwörter je Block, Fehlerkorrekturwörter je Block, Blöcke] für Stufe M
const EC_M = { 1: [16, 10, 1], 2: [28, 16, 1], 3: [44, 26, 1], 4: [32, 18, 2], 5: [43, 24, 2], 6: [27, 16, 4] };
// Ausrichtungsmuster (Mittelpunkte) je Version
const ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34] };

// ---- Rechnen im Körper GF(256), Polynom x^8 + x^4 + x^3 + x^2 + 1
function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; }
  return z & 0xFF;
}
/** Teiler-Polynom für n Fehlerkorrekturwörter (höchster Koeffizient 1 wird weggelassen). */
function rsDivisor(n) {
  const r = new Array(n).fill(0);
  r[n - 1] = 1;
  let root = 1;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) { r[j] = gfMul(r[j], root); if (j + 1 < n) r[j] ^= r[j + 1]; }
    root = gfMul(root, 2);
  }
  return r;
}
function rsRemainder(data, div) {
  const r = new Array(div.length).fill(0);
  for (const b of data) {
    const f = b ^ r.shift();
    r.push(0);
    div.forEach((c, i) => { r[i] ^= gfMul(c, f); });
  }
  return r;
}

/** Text → Matrix aus true (dunkel) / false (hell). Wirft einen Fehler, wenn der Text zu lang ist. */
export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(String(text))];
  let ver = 0;
  for (let v = 1; v <= 6; v++) { const [d, , b] = EC_M[v]; if (bytes.length <= d * b - 2) { ver = v; break; } }
  if (!ver) throw new Error('QR-Code: Text zu lang (höchstens 106 Zeichen)');
  const [dPer, ecPer, nBlocks] = EC_M[ver];
  const nData = dPer * nBlocks;
  // ---- Bitfolge: Modus 0100 (Byte), Länge (8 Bit), Daten, Abschluss, Füllbytes
  const bits = [];
  const put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  put(4, 4); put(bytes.length, 8);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, nData * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  for (let pad = 0xEC; bits.length < nData * 8; pad ^= 0xEC ^ 0x11) put(pad, 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  // ---- Blöcke mit Fehlerkorrektur, dann verschränken (erst Daten, dann Korrektur)
  const div = rsDivisor(ecPer), blocks = [];
  for (let b = 0; b < nBlocks; b++) { const d = data.slice(b * dPer, (b + 1) * dPer); blocks.push([d, rsRemainder(d, div)]); }
  const all = [];
  for (let i = 0; i < dPer; i++) for (const [d] of blocks) all.push(d[i]);
  for (let i = 0; i < ecPer; i++) for (const [, e] of blocks) all.push(e[i]);
  // ---- Matrix mit Funktionsmustern
  const n = ver * 4 + 17;
  const mod = Array.from({ length: n }, () => new Array(n).fill(false));
  const fn = Array.from({ length: n }, () => new Array(n).fill(false));
  const set = (x, y, dark) => { mod[y][x] = !!dark; fn[y][x] = true; };
  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }        // Taktlinien
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && x < n && y >= 0 && y < n) set(x, y, d !== 2 && d !== 4);
    }
  };
  finder(3, 3); finder(n - 4, 3); finder(3, n - 4);
  const al = ALIGN[ver];
  for (let i = 0; i < al.length; i++) for (let j = 0; j < al.length; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) continue;   // dort liegen die Suchmuster
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(al[i] + dx, al[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  // Format-Angaben (Stufe M = 0, Maske m): 15 Bit mit BCH-Prüfteil, zweimal abgelegt
  const format = (mask) => {
    const d = (0 << 3) | mask;
    let rem = d;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const b = ((d << 10) | rem) ^ 0x5412;
    const bit = (i) => ((b >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(i));
    set(8, n - 8, true);                                                                  // immer dunkel
  };
  format(0);   // Plätze reservieren
  // ---- Daten im Zickzack von unten rechts, Spaltenpaare nach links (Spalte 6 = Taktlinie wird übersprungen)
  let k = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < n; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j, up = ((right + 1) & 2) === 0, y = up ? n - 1 - vert : vert;
      if (!fn[y][x] && k < all.length * 8) { mod[y][x] = ((all[k >>> 3] >>> (7 - (k & 7))) & 1) !== 0; k++; }
    }
  }
  // ---- Maske: jede der 8 probieren, die mit den wenigsten Strafpunkten nehmen
  const MASK = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x, y) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
    (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0];
  const apply = (m) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fn[y][x] && MASK[m](x, y)) mod[y][x] = !mod[y][x]; };
  const penalty = () => {
    let p = 0, dark = 0;
    const line = (get) => {
      for (let a = 0; a < n; a++) {
        let run = 1, hist = '';
        for (let b = 0; b < n; b++) {
          const v = get(a, b);
          hist += v ? '1' : '0';
          if (b > 0 && v === get(a, b - 1)) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1;
        }
        // Muster wie ein Suchmuster (1:1:3:1:1 mit 4 hellen Modulen davor oder danach)
        for (let i = hist.indexOf('10111010000'); i >= 0; i = hist.indexOf('10111010000', i + 1)) p += 40;
        for (let i = hist.indexOf('00001011101'); i >= 0; i = hist.indexOf('00001011101', i + 1)) p += 40;
      }
    };
    line((y, x) => mod[y][x]); line((x, y) => mod[y][x]);
    for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) { const c = mod[y][x]; if (c === mod[y][x + 1] && c === mod[y + 1][x] && c === mod[y + 1][x + 1]) p += 3; }
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (mod[y][x]) dark++;
    p += Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
    return p;
  };
  let best = 0, bestP = Infinity;
  for (let m = 0; m < 8; m++) { apply(m); format(m); const p = penalty(); if (p < bestP) { bestP = p; best = m; } apply(m); }
  apply(best); format(best);
  return mod;
}

/** QR-Code als SVG (dunkel auf Weiß, mit 4 Modulen Rand – so lesen ihn auch Handy-Kameras im dunklen Design). */
export function qrSvg(text, { size = 140 } = {}) {
  let m;
  try { m = qrMatrix(text); } catch { return ''; }
  const n = m.length, q = 4, w = n + 2 * q;
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (m[y][x]) d += `M${x + q} ${y + q}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${w}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="QR-Code"><rect width="${w}" height="${w}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
