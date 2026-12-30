// heap.js — an Android process's malloc. Its memory comes in large pieces whose pages follow each other in the
// machine's too, so that a block of any size is one run of bytes: a picture a library decodes is then a java.nio buffer
// Java reads as its own, and a texture is sent without a copy.

const PIECE = 4 << 20, SLAB = 1 << 16, SMALL = 1024;

/**
 * Block sizes by address: a table of its own (open addressing, Int32Arrays), not a Map. A Map that gains and loses
 * entries at a program's malloc rate, its size steady, rebuilt itself every few dozen calls (0.7 ms each in Chrome:
 * two thirds of Angry Birds Rio's time). A removal shifts back what follows it, leaving no marker behind: an address
 * freed and given again at once would otherwise move along a run of markers that only grows. 0 is never a block's.
 */
export class Sizes {
  constructor() { this.make(1024); this.size = 0; }
  make(cap) { this.cap = cap; this.shift = Math.clz32(cap) + 1; this.keys = new Int32Array(cap); this.vals = new Int32Array(cap); }
  home(p) { return Math.imul(p, 0x9e3779b1) >>> this.shift; }
  slot(p) { const m = this.cap - 1; let i = this.home(p); for (;;) { const k = this.keys[i]; if (k === 0 || k === p) return i; i = (i + 1) & m; } }
  get(p) { p |= 0; const i = this.slot(p); return this.keys[i] === p ? this.vals[i] : undefined; }
  has(p) { p |= 0; return this.keys[this.slot(p)] === p; }
  set(p, n) {
    p |= 0; let i = this.slot(p);
    if (this.keys[i] !== p) { if ((this.size + 1) * 2 > this.cap) { this.grow(); i = this.slot(p); } this.keys[i] = p; this.size++; }
    this.vals[i] = n; return this;
  }
  delete(p) {
    p |= 0; const m = this.cap - 1, { keys, vals } = this; let i = this.slot(p); if (keys[i] !== p) return false;
    for (let j = (i + 1) & m; keys[j] !== 0; j = (j + 1) & m) {
      const h = this.home(keys[j]);   // an entry may move back to i when i lies between its home and where it is
      if (j > i ? h <= i || h > j : h <= i && h > j) { keys[i] = keys[j]; vals[i] = vals[j]; i = j; }
    }
    keys[i] = 0; this.size--; return true;
  }
  grow() {
    const { keys, vals } = this; this.make(this.cap * 2);
    for (let i = 0; i < keys.length; i++) if (keys[i] !== 0) { const j = this.slot(keys[i]); this.keys[j] = keys[i]; this.vals[j] = vals[i]; }
  }
}

/** `guest` (hle/guest.js) with a malloc, a calloc and a free of this kind. */
export function together(guest, lx) {
  const size = new Sizes(), small = new Map(), edges = new Set(); let holes = [];   // address -> bytes; the free lists of small blocks, by size; [start, end) free, in order; where a piece starts, which joins no other
  const give = (a, b) => {
    let lo = 0, hi = holes.length; while (lo < hi) { const m = (lo + hi) >> 1; if (holes[m][0] < a) lo = m + 1; else hi = m; }
    const p = edges.has(a) ? null : holes[lo - 1], n = edges.has(b) ? null : holes[lo];
    if (p && p[1] === a) { p[1] = b; if (n && n[0] === b) { p[1] = n[1]; holes.splice(lo, 1); } } else if (n && n[0] === b) n[0] = a; else holes.splice(lo, 0, [a, b]);
  };
  const take = (n) => {
    for (;;) {
      const i = holes.findIndex(([a, b]) => b - a >= n);
      if (i >= 0) { const h = holes[i], p = h[0]; if ((h[0] += n) === h[1]) holes.splice(i, 1); return p; }
      const least = (n + 4095) & ~4095; let want = Math.max(PIECE, least), at = lx.allocTogether(want); if (!at) at = lx.allocTogether(want = least); if (!at) return 0;
      edges.add(at); give(at, at + want);
    }
  };
  const malloc = (n) => {
    n = (Math.max(1, n) + 15) & ~15; let p = 0;
    if (n <= SMALL) { let l = small.get(n); if (!l) small.set(n, l = []); if (!l.length) { const s = take(SLAB); for (let a = s + SLAB - (SLAB % n) - n; s && a >= s; a -= n) l.push(a); } p = l.pop() || 0; } else p = take(n);
    if (!p) return 0; size.set(p, n); guest.fill(p, n, 0); return p;
  };
  const free = (p) => { const n = size.get(p); if (n === undefined) return; size.delete(p); if (n <= SMALL) small.get(n).push(p); else give(p, p + n); };
  return { ...guest, malloc, calloc: (n, s) => malloc(n * s), free };
}
