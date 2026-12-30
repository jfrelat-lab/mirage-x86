// layout.js — where an Android screen's views go: LinearLayout, RelativeLayout, FrameLayout and ScrollView measure their
// children and place them as Android's do. A view here is any object with `kind`, `lp` (its layout parameters), `pad`
// and `children`; the answer is its box: `l`, `t` (in its parent), `mw`, `mh`. Pixels throughout.

export const MATCH = -1, WRAP = -2, EXACT = 1, MOST = 2, FREE = 0, GONE = 8;
export const params = (o = {}) => ({ w: WRAP, h: WRAP, weight: 0, m: [0, 0, 0, 0], gravity: 0, rules: {}, ...o });
/** A size within what the parent allows. */
const fit = (want, mode, size) => (mode === EXACT ? size : mode === MOST ? Math.min(want, size) : want);
/** What a child is told, of a parent told (mode, size) with `used` pixels taken: Android's getChildMeasureSpec. */
const spec = (mode, size, used, dim) => {
  const left = Math.max(0, size - used);
  if (dim >= 0) return [EXACT, dim];
  if (mode === FREE) return [FREE, 0];
  return [dim === MATCH ? mode : MOST, left];
};
const seen = (v) => v.children.filter((c) => c.visible !== GONE);

/** Gravity's bits: left 3, right 5, centre 1 across; top 0x30, bottom 0x50, centre 0x10 down. */
const across = (g, room, w) => ((g & 7) === 5 ? room - w : (g & 7) === 1 ? (room - w) >> 1 : 0);
const down = (g, room, h) => ((g & 0x70) === 0x50 ? room - h : (g & 0x70) === 0x10 ? (room - h) >> 1 : 0);

const KINDS = {
  /** A plain view takes all it is offered. `v.want()`: the size of its content (a text, a picture), when it has one. */
  view(v, wm, ws, hm, hs) {
    const c = v.want ? v.want(wm === FREE ? Infinity : Math.max(0, ws - v.pad[0] - v.pad[2])) : null, [lw, lh] = v.least || [0, 0];
    if (!c) { v.mw = wm === FREE ? lw : ws; v.mh = hm === FREE ? lh : hs; return; }
    v.mw = fit(v.fixW ?? Math.max(lw, c[0] + v.pad[0] + v.pad[2]), wm, ws); v.mh = fit(v.fixH ?? Math.max(lh, c[1] + v.pad[1] + v.pad[3]), hm, hs);
    // A picture that keeps its shape: the side left free follows the other.
    if (v.shape && c[0] && c[1]) { const px = v.pad[0] + v.pad[2], py = v.pad[1] + v.pad[3]; if (hm !== EXACT) v.mh = fit(Math.round(((v.mw - px) * c[1]) / c[0]) + py, hm, hs); if (wm !== EXACT) v.mw = fit(Math.round(((v.mh - py) * c[0]) / c[1]) + px, wm, ws); }
  },
  frame(v, wm, ws, hm, hs) {
    let w = 0, h = 0; const px = v.pad[0] + v.pad[2], py = v.pad[1] + v.pad[3], kids = seen(v), scroll = v.kind === 'scroll';
    const one = (c, W, WM, H, HM) => { const [a, b, x, y] = [...spec(WM, W, px + c.lp.m[0] + c.lp.m[2], c.lp.w), ...(scroll ? [FREE, 0] : spec(HM, H, py + c.lp.m[1] + c.lp.m[3], c.lp.h))]; measure(c, a, b, x, y); };
    for (const c of kids) { one(c, ws, wm, hs, hm); w = Math.max(w, c.mw + c.lp.m[0] + c.lp.m[2]); h = Math.max(h, c.mh + c.lp.m[1] + c.lp.m[3]); }
    v.inner = h + py; v.mw = fit(Math.max(w + px, (v.least || [0])[0]), wm, ws); v.mh = fit(Math.max(h + py, (v.least || [0, 0])[1]), hm, hs);
    if (wm !== EXACT || hm !== EXACT) for (const c of kids) if (c.lp.w === MATCH || (c.lp.h === MATCH && !scroll)) one(c, v.mw, EXACT, v.mh, EXACT);
    for (const c of kids) { c.l = v.pad[0] + c.lp.m[0] + across(c.lp.gravity, v.mw - px - c.lp.m[0] - c.lp.m[2], c.mw); c.t = v.pad[1] + c.lp.m[1] + (scroll ? 0 : down(c.lp.gravity, v.mh - py - c.lp.m[1] - c.lp.m[3], c.mh)); }
  },
  linear(v, wm, ws, hm, hs) {
    // Written along the row or the column: `along` its axis (0 across, 1 down), the other beside it.
    const a = v.vertical ? 1 : 0, b = 1 - a, mode = [wm, hm], size = [ws, hs], pads = [v.pad[0] + v.pad[2], v.pad[1] + v.pad[3]], kids = seen(v), dim = (c) => [c.lp.w, c.lp.h], got = (c) => [c.mw, c.mh], gap = (c, i) => c.lp.m[i] + c.lp.m[i + 2];
    const tell = (c, s, t) => (a ? measure(c, ...t, ...s) : measure(c, ...s, ...t)), beside = (c) => spec(mode[b], size[b], pads[b] + gap(c, b), dim(c)[b]);
    let used = 0, weights = 0, wide = 0; for (const c of kids) weights += c.lp.weight;
    for (const c of kids) {
      const d = dim(c)[a];
      if (mode[a] === EXACT && c.lp.weight > 0 && d === 0) { used += gap(c, a); c.first = 0; continue; }     // it has only what is left over
      tell(c, spec(mode[a], size[a], pads[a] + gap(c, a) + (weights ? 0 : used), c.lp.weight > 0 && d === 0 ? WRAP : d), beside(c));
      c.first = got(c)[a]; used += c.first + gap(c, a); wide = Math.max(wide, got(c)[b] + gap(c, b));
    }
    const total = fit(Math.max(used + pads[a], (v.least || [0, 0])[a]), mode[a], size[a]); let left = total - used - pads[a], sum = v.weightSum || weights;
    if (weights && left !== 0) {
      used = 0;
      for (const c of kids) {
        if (c.lp.weight > 0) { const share = Math.trunc((c.lp.weight * left) / sum); sum -= c.lp.weight; left -= share; tell(c, [EXACT, Math.max(0, c.first + share)], beside(c)); }
        used += got(c)[a] + gap(c, a); wide = Math.max(wide, got(c)[b] + gap(c, b));
      }
    }
    const other = fit(Math.max(wide + pads[b], (v.least || [0, 0])[b]), mode[b], size[b]);
    if (mode[b] !== EXACT) for (const c of kids) if (dim(c)[b] === MATCH) tell(c, [EXACT, got(c)[a]], [EXACT, Math.max(0, other - pads[b] - gap(c, b))]);
    [v.mw, v.mh] = a ? [other, total] : [total, other];
    const g = v.gravity || 0, start = a ? down(g, total - pads[a], used) : across(g, total - pads[a], used); let at = v.pad[a] + start;
    for (const c of kids) {
      const cg = c.lp.gravity || g, room = other - pads[b] - gap(c, b), off = v.pad[b] + c.lp.m[b] + (a ? across(cg, room, c.mw) : down(cg, room, c.mh));
      at += c.lp.m[a]; [c.l, c.t] = a ? [off, at] : [at, off]; at += got(c)[a] + c.lp.m[a + 2];
    }
  },
  relative(v, wm, ws, hm, hs) {
    const kids = seen(v), by = new Map(kids.map((c) => [c.id, c])), NAMES = [['leftOf', 'rightOf', 'alignLeft', 'alignRight', 'alignParentLeft', 'alignParentRight', 'centerHorizontal'], ['above', 'below', 'alignTop', 'alignBottom', 'alignParentTop', 'alignParentBottom', 'centerVertical']];
    /** The edges its rules give a child on one axis, null where they say nothing. */
    const edges = (c, k, full) => {
      const [before, after, same, end, first, last] = NAMES[k], r = c.lp.rules, m = c.lp.m, at = (n) => (r[n] ? by.get(r[n]) : null), lo = (o) => (k ? o.t : o.l), hi = (o) => (k ? o.t + o.mh : o.l + o.mw); let a = null, b = null, o;
      if ((o = at(before))) b = lo(o) - o.lp.m[k] - m[k + 2]; if ((o = at(after))) a = hi(o) + o.lp.m[k + 2] + m[k]; if ((o = at(same))) a = lo(o) + m[k]; if ((o = at(end))) b = hi(o) - m[k + 2];
      if (r[first]) a = v.pad[k] + m[k]; if (r[last] && full !== null) b = full - v.pad[k + 2] - m[k + 2]; return [a, b];
    };
    const order = (k) => { const out = [], mark = new Set(), go = (c) => { if (!c || mark.has(c)) return; mark.add(c); for (const n of NAMES[k].slice(0, 4)) if (c.lp.rules[n]) go(by.get(c.lp.rules[n])); out.push(c); }; kids.forEach(go); return out; };
    const told = (c, k, full, mode) => {
      const [a, b] = edges(c, k, mode === FREE ? null : full), d = k ? c.lp.h : c.lp.w, m = c.lp.m; if (a !== null && b !== null) return [EXACT, Math.max(0, b - a)];
      if (mode === FREE) return d >= 0 ? [EXACT, d] : [FREE, 0]; const max = Math.max(0, (b ?? full - v.pad[k + 2] - m[k + 2]) - (a ?? v.pad[k] + m[k])); return d >= 0 ? [EXACT, d] : [d === MATCH ? EXACT : MOST, max];
    };
    // A centred child of a group that takes its children's size is first put at the start, as Android's does: the size
    // comes from the children, the second pass centres it in that.
    const place = (c, k, full, wraps) => { const [a, b] = edges(c, k, full), n = k ? c.mh : c.mw, r = c.lp.rules, mid = r[NAMES[k][6]] || r.centerInParent, at = a ?? (b !== null ? b - n : mid && full !== null && !wraps ? (full - n) >> 1 : v.pad[k] + c.lp.m[k]); if (k) c.t = at; else c.l = at; };
    const pass = (W, WM, H, HM) => {
      // The first pass's height, as Android's measureChildHorizontal gives it: exactly what is left to a child that fills
      // its parent, at most that to another (a size of its own, or nothing to go by in a parent that is free).
      const tall = (c) => (HM === FREE ? (c.lp.h >= 0 ? [EXACT, c.lp.h] : [FREE, 0]) : [c.lp.h === MATCH ? EXACT : MOST, Math.max(0, H - v.pad[1] - v.pad[3] - c.lp.m[1] - c.lp.m[3])]);
      for (const c of order(0)) { measure(c, ...told(c, 0, W, WM), ...tall(c)); place(c, 0, WM === FREE ? null : W, WM !== EXACT); }
      for (const c of order(1)) { measure(c, EXACT, c.mw, ...told(c, 1, H, HM)); place(c, 1, HM === FREE ? null : H, HM !== EXACT); }
    };
    pass(ws, wm, hs, hm); let w = 0, h = 0;
    for (const c of kids) { w = Math.max(w, c.l + c.mw + c.lp.m[2] + v.pad[2]); h = Math.max(h, c.t + c.mh + c.lp.m[3] + v.pad[3]); }
    v.mw = fit(Math.max(w, (v.least || [0])[0]), wm, ws); v.mh = fit(Math.max(h, (v.least || [0, 0])[1]), hm, hs);
    if (wm !== EXACT || hm !== EXACT) pass(v.mw, EXACT, v.mh, EXACT);
  },
  /** Rows whose columns are as wide as their widest; `stretch`: the columns that share what is left ('*': all). */
  table(v, wm, ws, hm, hs) {
    const cols = [], rows = seen(v).filter((r) => r.kind === 'row');
    for (const r of rows) seen(r).forEach((c, i) => { measure(c, ...(c.lp.w >= 0 ? [EXACT, c.lp.w] : [wm === FREE ? FREE : MOST, ws]), FREE, 0); cols[i] = Math.max(cols[i] || 0, c.mw + c.lp.m[0] + c.lp.m[2]); });
    const left = ws - v.pad[0] - v.pad[2] - cols.reduce((a, b) => a + b, 0), wide = cols.map((_, i) => i).filter((i) => v.stretch === '*' || (v.stretch && v.stretch.includes(i)));
    // Cells with a weight share what is left by their weights, as their row (a LinearLayout) does; else the stretched columns, alike.
    const weights = cols.map((_, i) => Math.max(0, ...rows.map((r) => { const c = seen(r)[i]; return c ? c.lp.weight || 0 : 0; }))), all = weights.reduce((a, b) => a + b, 0);
    if (wm === EXACT && left > 0 && all > 0) { let given = 0, sum = 0; weights.forEach((k, i) => { if (!k) return; sum += k; const to = Math.trunc((left * sum) / all); cols[i] += to - given; given = to; }); }
    else if (wm === EXACT && left > 0) wide.forEach((c, k) => { cols[c] += Math.trunc((left * (k + 1)) / wide.length) - Math.trunc((left * k) / wide.length); });
    for (const r of rows) r.cols = cols; v.vertical = true; KINDS.linear(v, wm, ws, hm, hs);
  },
  /** GridLayout's children in their order, `columns` to a row: each column as wide as its widest, each row as tall as its tallest. */
  grid(v, wm, ws, hm, hs) {
    const kids = seen(v), n = Math.max(1, v.columns || kids.length), cols = [], rows = [], sum = (a, k) => a.slice(0, k).reduce((p, q) => p + q, 0);
    kids.forEach((c, i) => { measure(c, ...(c.lp.w >= 0 ? [EXACT, c.lp.w] : [wm === FREE ? FREE : MOST, ws]), ...(c.lp.h >= 0 ? [EXACT, c.lp.h] : [hm === FREE ? FREE : MOST, hs])); const x = i % n, y = (i / n) | 0; cols[x] = Math.max(cols[x] || 0, c.mw + c.lp.m[0] + c.lp.m[2]); rows[y] = Math.max(rows[y] || 0, c.mh + c.lp.m[1] + c.lp.m[3]); });
    v.mw = fit(sum(cols) + v.pad[0] + v.pad[2], wm, ws); v.mh = fit(sum(rows) + v.pad[1] + v.pad[3], hm, hs);
    kids.forEach((c, i) => { const x = i % n, y = (i / n) | 0, g = c.lp.gravity || 0; c.l = v.pad[0] + sum(cols, x) + c.lp.m[0] + across(g, cols[x] - c.lp.m[0] - c.lp.m[2], c.mw); c.t = v.pad[1] + sum(rows, y) + c.lp.m[1] + down(g, rows[y] - c.lp.m[1] - c.lp.m[3], c.mh); });
  },
  row(v, wm, ws, hm, hs) {
    const kids = seen(v), cols = v.cols || []; let h = 0, x = v.pad[0];
    kids.forEach((c, i) => { measure(c, EXACT, Math.max(0, (cols[i] || 0) - c.lp.m[0] - c.lp.m[2]), ...(c.lp.h >= 0 ? [EXACT, c.lp.h] : [hm === FREE ? FREE : MOST, hs])); h = Math.max(h, c.mh + c.lp.m[1] + c.lp.m[3]); });
    v.mw = fit(cols.reduce((a, b) => a + b, 0) + v.pad[0] + v.pad[2], wm, ws); v.mh = fit(h + v.pad[1] + v.pad[3], hm, hs);
    kids.forEach((c, i) => { c.l = x + c.lp.m[0]; c.t = v.pad[1] + c.lp.m[1] + down(c.lp.gravity || v.gravity || 0, h - c.lp.m[1] - c.lp.m[3], c.mh); x += cols[i] || 0; });
  },
};
KINDS.scroll = KINDS.frame;

/** Measure `v` and place what is in it, told its width and height as (mode, size). */
export function measure(v, wm, ws, hm, hs) { if (v.own) v.own(wm, ws, hm, hs); else measured(v, wm, ws, hm, hs); }
/** The same, as its kind does: what a view that measures itself (`own`) may ask for. */
export function measured(v, wm, ws, hm, hs) { (KINDS[v.kind] || KINDS.view)(v, wm, ws, hm, hs); }
