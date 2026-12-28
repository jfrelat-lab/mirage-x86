// combine.js — two areas made one (android.graphics.Path.op): what is in both, in either, in one alone. Their edges are cut
// into bands between the heights where any begins, ends or crosses another; in a band nothing crosses, so what is kept is
// said by going along it, and its sides and the tops and bottoms no other band covers, end to end, are the new outline.
const KEEP = { DIFFERENCE: (a, b) => a && !b, INTERSECT: (a, b) => a && b, UNION: (a, b) => a || b, XOR: (a, b) => a !== b, REVERSE_DIFFERENCE: (a, b) => b && !a };
const near = (v) => Math.round(v * 4096) / 4096;

/** `a`, `b`: { lines: [{ p: [x, y, ...] }], even }. Returns the outline's loops, [[x, y, ...]], the inside on the right. */
export function combined(a, b, how) {
  const keep = KEEP[how], edges = [];
  [a, b].forEach(({ lines }, who) => { for (const { p } of lines) for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length, x0 = near(p[i]), y0 = near(p[i + 1]), x1 = near(p[j]), y1 = near(p[j + 1]); if (y0 !== y1) edges.push(y0 < y1 ? { who, x0, y0, x1, y1, w: 1 } : { who, x0: x1, y0: y1, x1: x0, y1: y0, w: -1 }); } });
  const heights = new Set(), at = (e, y) => e.x0 + ((y - e.y0) / (e.y1 - e.y0)) * (e.x1 - e.x0);
  edges.sort((p, q) => p.y0 - q.y0); edges.forEach((e, i) => {
    heights.add(e.y0); heights.add(e.y1);
    for (let j = i + 1; j < edges.length && edges[j].y0 < e.y1; j++) { const f = edges[j], t = f.y0, u = Math.min(e.y1, f.y1), d0 = at(e, t) - at(f, t), d1 = at(e, u) - at(f, u); if (d0 * d1 < 0) heights.add(near(t + ((u - t) * d0) / (d0 - d1))); }
  });
  const ys = [...heights].sort((p, q) => p - q), flat = new Map(), next = new Map(), side = (y, x0, x1, n) => { if (x0 !== x1) (flat.get(y) || flat.set(y, []).get(y)).push([x0, n], [x1, -n]); };
  const link = (x0, y0, x1, y1) => { if (x0 === x1 && y0 === y1) return; const k = `${x0},${y0}`; (next.get(k) || next.set(k, []).get(k)).push([x1, y1]); };
  for (let i = 0, from = 0; i + 1 < ys.length; i++) {
    const t = ys[i], u = ys[i + 1], m = (t + u) / 2, l = []; while (from < edges.length && edges[from].y1 <= t) from++;
    for (let j = from; j < edges.length && edges[j].y0 <= t; j++) if (edges[j].y1 >= u) l.push([at(edges[j], m), edges[j]]); l.sort((p, q) => p[0] - q[0]);
    const n = [0, 0], held = ({ even }, v) => (even ? !!(v & 1) : v !== 0); let on = false, left = null;
    for (const [, e] of l) { n[e.who] += e.w; const now = keep(held(a, n[0]), held(b, n[1])); if (now === on) continue; on = now; const p = [near(at(e, t)), near(at(e, u))]; if (on) left = p; else { link(left[1], u, left[0], t); link(p[0], t, p[1], u); side(t, left[0], p[0], 1); side(u, left[1], p[1], -1); } }
  }
  for (const [y, l] of flat) { l.sort((p, q) => p[0] - q[0]); let n = 0; l.forEach(([x, d], i) => { n += d; const to = l[i + 1]; if (to) for (let k = Math.abs(n); k; k--) if (n > 0) link(x, y, to[0], y); else link(to[0], y, x, y); }); }
  const loops = [];
  for (const [k, out] of next) while (out.length) {
    const start = k.split(',').map(Number), loop = [...start]; let [x, y] = out.pop();
    while (x !== start[0] || y !== start[1]) { const n = loop.length; if (n >= 4 && Math.abs((loop[n - 2] - loop[n - 4]) * (y - loop[n - 3]) - (loop[n - 1] - loop[n - 3]) * (x - loop[n - 4])) < 1e-3 * Math.hypot(x - loop[n - 4], y - loop[n - 3])) loop.length = n - 2; loop.push(x, y); const l = next.get(`${x},${y}`); if (!l || !l.length) break; [x, y] = l.pop(); }
    if (loop.length >= 6) loops.push(loop);
  }
  return loops;
}
