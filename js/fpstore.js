// Speicher für Footprint-Minuten im Browser (IndexedDB) – ab 1.9.15. Je Coin („markt|basis“) ein Verzeichnis
// { rb, cov } (Preisstufe und abgedeckte Zeitbereiche, auf Minuten) und je Minute ein Eintrag
// { mt, r: [Stufe, Bid, Ask, …], s: [Sekunde, Verkauf, Kauf, Trades, …], o: große Orders [t, p, q, Kauf, …] }.
// Alle Fenster der Seite teilen sich diesen Speicher. Geht er nicht (privater Modus, voll), läuft alles ohne ihn.
import { Cov } from './bigtrades.js';

export class FpStore {
  constructor(name = 'tqi-fp') { this.name = name; this._p = null; this.dead = false; }
  _open() {
    if (this.dead || typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (!this._p) {
      this._p = new Promise((res) => {
        let rq;
        try { rq = indexedDB.open(this.name, 1); } catch { this.dead = true; res(null); return; }
        rq.onupgradeneeded = () => {
          const db = rq.result;
          if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
          if (!db.objectStoreNames.contains('min')) db.createObjectStore('min');
        };
        rq.onsuccess = () => { const db = rq.result; db.onversionchange = () => { try { db.close(); } catch { /* egal */ } this._p = null; }; res(db); };
        rq.onerror = () => { this.dead = true; res(null); };
      });
    }
    return this._p;
  }
  /** Verzeichnis eines Coins: { k, rb, cov } · null = noch nichts gespeichert · undefined = Speicher nicht benutzbar. */
  async meta(k) {
    const db = await this._open();
    if (!db) return undefined;
    return new Promise((res) => {
      try { const rq = db.transaction('meta').objectStore('meta').get(k); rq.onsuccess = () => res(rq.result || null); rq.onerror = () => res(undefined); } catch { res(undefined); }
    });
  }
  /** Minuten [a, b) eines Coins: [{ mt, r, s, o, ku }] – oder null, wenn das Lesen nicht ging. */
  async load(k, a, b) {
    const db = await this._open();
    if (!db) return null;
    return new Promise((res) => {
      try {
        const rq = db.transaction('min').objectStore('min').getAll(IDBKeyRange.bound([k, a], [k, b], false, true));
        rq.onsuccess = () => res(rq.result || []); rq.onerror = () => res(null);
      } catch { res(null); }
    });
  }
  /** Minuten speichern und das Verzeichnis um add = [[a, b), …] erweitern – in einem Schritt (auch gegenüber anderen Fenstern). */
  async save(k, rb, add, recs) {
    const db = await this._open();
    if (!db) return false;
    return new Promise((res) => {
      try {
        const tx = db.transaction(['meta', 'min'], 'readwrite');
        const ms = tx.objectStore('meta'), mn = tx.objectStore('min');
        const g = ms.get(k);
        g.onsuccess = () => {
          const m = g.result;
          if (m && m.rb !== rb) { try { tx.abort(); } catch { /* egal */ } return; }
          const cov = new Cov(m ? m.cov : []);
          for (const [x, y] of add) cov.add(x, y);
          ms.put({ k, rb, cov: cov.list(), t: Date.now() });
          for (const r of recs) mn.put({ mt: r.mt, r: r.r, s: r.s, o: r.o, ku: r.ku }, [k, r.mt]);
        };
        tx.oncomplete = () => res(true); tx.onerror = () => res(false); tx.onabort = () => res(false);
      } catch { res(false); }
    });
  }
  /** Alles vor „before“ verwerfen (Minuten und Verzeichnis). */
  async prune(k, before) {
    const db = await this._open();
    if (!db) return false;
    return new Promise((res) => {
      try {
        const tx = db.transaction(['meta', 'min'], 'readwrite');
        const ms = tx.objectStore('meta');
        tx.objectStore('min').delete(IDBKeyRange.bound([k, -Infinity], [k, before], false, true));
        const g = ms.get(k);
        g.onsuccess = () => { const m = g.result; if (!m) return; const cov = new Cov(m.cov); cov.cut(-Infinity, before); ms.put({ ...m, cov: cov.list() }); };
        tx.oncomplete = () => res(true); tx.onerror = () => res(false); tx.onabort = () => res(false);
      } catch { res(false); }
    });
  }
  /** Aufräumen über alle Coins (einmal je Seitenaufruf): überall verwerfen, was vor „before“ liegt – auch bei Coins, die nicht mehr geöffnet werden. */
  async sweep(before) {
    const db = await this._open();
    if (!db) return false;
    const keys = await new Promise((res) => {
      try {
        const rq = db.transaction('meta').objectStore('meta').getAll();
        rq.onsuccess = () => res((rq.result || []).filter(m => m && Array.isArray(m.cov) && m.cov.length && m.cov[0][0] < before).map(m => m.k));
        rq.onerror = () => res([]);
      } catch { res([]); }
    });
    for (const k of keys) await this.prune(k, before);
    return true;
  }
  /** Alles zu einem Coin verwerfen. */
  async clear(k) {
    const db = await this._open();
    if (!db) return false;
    return new Promise((res) => {
      try {
        const tx = db.transaction(['meta', 'min'], 'readwrite');
        tx.objectStore('min').delete(IDBKeyRange.bound([k, -Infinity], [k, Infinity]));
        tx.objectStore('meta').delete(k);
        tx.oncomplete = () => res(true); tx.onerror = () => res(false); tx.onabort = () => res(false);
      } catch { res(false); }
    });
  }
}
