// heap.js — an Android process's malloc. Its memory comes in large pieces whose pages follow each other in the
// machine's too, so that a block of any size is one run of bytes: a picture a library decodes is then a java.nio buffer
// Java reads as its own, and a texture is sent without a copy.

const PIECE = 4 << 20, SLAB = 1 << 16, SMALL = 1024;

/** `guest` (hle/guest.js) with a malloc, a calloc and a free of this kind. */
export function together(guest, lx) {
  const size = new Map(), small = new Map(), edges = new Set(); let holes = [];   // address -> bytes; the free lists of small blocks, by size; [start, end) free, in order; where a piece starts, which joins no other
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
