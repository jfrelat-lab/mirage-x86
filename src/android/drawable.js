// drawable.js — Android's pictures made of XML: a colour, a shape, layers, a choice by state, a vector's paths; drawn on a
// 2D canvas context. Each is { w, h, draw(g, x, y, w, h, states) }: its own size in pixels (-1: none), and itself in a box.
import { readAxml } from './manifest.js';
import { asFloat } from './resources.js';

export const css = (c) => `rgba(${(c >>> 16) & 255},${(c >>> 8) & 255},${c & 255},${((c >>> 24) / 255).toFixed(3)})`;
const nothing = { w: -1, h: -1, draw() {} };
export const colour = (c) => ({ w: -1, h: -1, colour: c, draw(g, x, y, w, h) { g.fillStyle = css(c); g.fillRect(x, y, w, h); } });

/** The elements of a compiled XML as a tree: { name, attrs, children }. */
export function tree(bytes) {
  const root = { children: [] }, at = [root];
  for (const e of readAxml(bytes, true)) { const n = { ...e, children: [] }; at[e.depth].children.push(n); at[e.depth + 1] = n; at.length = e.depth + 2; }
  return root.children[0];
}

/** `is`: reads of an attribute's value (views.js): is.size, is.colour, is.num, is.int, is.text, is.ref. `path(d)`: a Path2D. */
export function drawables({ is, file, picture, path }) {
  const cache = new Map();
  const shape = (n) => {
    const of = (k) => n.children.find((c) => c.name === k), solid = of('solid'), stroke = of('stroke'), corners = of('corners'), size = of('size'), grad = of('gradient'), kind = is.int(n.attrs.shape, 0);
    const all = corners ? is.size(corners.attrs.radius, 0) : 0, r = ['topLeftRadius', 'topRightRadius', 'bottomRightRadius', 'bottomLeftRadius'].map((k) => (corners ? is.size(corners.attrs[k], all) : 0));
    const line = stroke ? is.size(stroke.attrs.width, 0) : 0;
    // `from`: what a GradientDrawable made of it starts with, for the app to change (a colour, the corners).
    const from = grad ? null : { kind, corner: r, ink: solid ? is.colour(solid.attrs.color, 0) : 0, line, rim: stroke ? is.colour(stroke.attrs.color, 0) : 0 };
    return { shape: true, from, w: size ? is.size(size.attrs.width, -1) : -1, h: size ? is.size(size.attrs.height, -1) : -1, draw(g, x, y, w, h) {
      g.beginPath(); const i = line / 2;
      if (kind === 1) g.ellipse(x + w / 2, y + h / 2, Math.max(0, w / 2 - i), Math.max(0, h / 2 - i), 0, 0, 2 * Math.PI); else { const most = Math.min(w, h); g.roundRect(x + i, y + i, Math.max(0, w - line), Math.max(0, h - line), r.map((v) => Math.min(v, most))); }
      if (grad) { const a = (is.num(grad.attrs.angle, 0) * Math.PI) / 180, dx = (Math.cos(a) * w) / 2, dy = (-Math.sin(a) * h) / 2, f = g.createLinearGradient(x + w / 2 - dx, y + h / 2 - dy, x + w / 2 + dx, y + h / 2 + dy); f.addColorStop(0, css(is.colour(grad.attrs.startColor, 0))); if (grad.attrs.centerColor) f.addColorStop(0.5, css(is.colour(grad.attrs.centerColor, 0))); f.addColorStop(1, css(is.colour(grad.attrs.endColor, 0))); g.fillStyle = f; g.fill(); }
      else if (solid) { g.fillStyle = css(is.colour(solid.attrs.color, 0)); g.fill(); }
      if (line) { g.strokeStyle = css(is.colour(stroke.attrs.color, 0)); g.lineWidth = line; g.stroke(); }
    } };
  };
  const vector = (n) => {
    const a = n.attrs, vw = is.num(a.viewportWidth, 24), vh = is.num(a.viewportHeight, 24), parts = [], tint = a.tint ? is.colour(a.tint, 0) : null;
    (function walk(e, m) {
      for (const c of e.children) {
        const q = c.attrs;
        if (c.name === 'group') walk(c, [...m, q]);
        else if (c.name === 'path') parts.push({ m, p: path(is.text(q.pathData)), fill: q.fillColor && is.colour(q.fillColor, 0), stroke: q.strokeColor && is.colour(q.strokeColor, 0), line: is.num(q.strokeWidth, 0), rule: is.int(q.fillType, 0) === 1 ? 'evenodd' : 'nonzero', fa: is.num(q.fillAlpha, 1), sa: is.num(q.strokeAlpha, 1), cap: ['butt', 'round', 'square'][is.int(q.strokeLineCap, 0)], join: ['miter', 'round', 'bevel'][is.int(q.strokeLineJoin, 0)] });
      }
    })(n, []);
    return { vector: true, w: is.size(a.width, -1), h: is.size(a.height, -1), draw(g, x, y, w, h) {
      g.save(); g.translate(x, y); g.scale(w / vw, h / vh); const alpha = g.globalAlpha * is.num(a.alpha, 1);
      for (const p of parts) {
        g.save();
        for (const q of p.m) { const px = is.num(q.pivotX, 0), py = is.num(q.pivotY, 0); g.translate(is.num(q.translateX, 0) + px, is.num(q.translateY, 0) + py); g.rotate((is.num(q.rotation, 0) * Math.PI) / 180); g.scale(is.num(q.scaleX, 1), is.num(q.scaleY, 1)); g.translate(-px, -py); }
        if (p.fill) { g.globalAlpha = alpha * p.fa; g.fillStyle = css(tint ?? p.fill); g.fill(p.p, p.rule); }
        if (p.stroke && p.line) { g.globalAlpha = alpha * p.sa; g.strokeStyle = css(tint ?? p.stroke); g.lineWidth = p.line; g.lineCap = p.cap; g.lineJoin = p.join; g.stroke(p.p); }
        g.restore();
      }
      g.restore();
    } };
  };
  const ofItem = (c) => (c.attrs.drawable ? of(c.attrs.drawable) : c.children.length ? made(c.children[0]) : c.attrs.color ? colour(is.colour(c.attrs.color, 0)) : nothing);
  const layers = (n) => {
    const all = n.children.filter((c) => c.name === 'item').map((c) => ({ d: ofItem(c), a: c.attrs, in: ['left', 'top', 'right', 'bottom'].map((k) => is.size(c.attrs[k], 0)) }));
    return { layers: true, w: Math.max(-1, ...all.map((i) => is.size(i.a.width, i.d.w))), h: Math.max(-1, ...all.map((i) => is.size(i.a.height, i.d.h))), draw(g, x, y, w, h, st) {
      for (const { d, a, in: i } of all) {
        let bx = x + i[0], by = y + i[1], bw = w - i[0] - i[2], bh = h - i[1] - i[3]; const gr = is.int(a.gravity, 0);
        const dw = is.size(a.width, gr ? d.w : -1), dh = is.size(a.height, gr ? d.h : -1);
        if (dw >= 0 && dw < bw) { bx += (gr & 7) === 5 ? bw - dw : (gr & 7) === 1 ? (bw - dw) / 2 : 0; bw = dw; } if (dh >= 0 && dh < bh) { by += (gr & 0x70) === 0x50 ? bh - dh : (gr & 0x70) === 0x10 ? (bh - dh) / 2 : 0; bh = dh; }
        d.draw(g, bx, by, bw, bh, st);
      }
    } };
  };
  /** The first item whose states all hold: state_pressed="true" and the like. */
  const choice = (n) => {
    const all = n.children.map((c) => ({ d: ofItem(c), when: Object.entries(c.attrs).filter(([k]) => k.startsWith('state_')).map(([k, v]) => [k.slice(6), !!v.data]) }));
    const pick = (st = {}) => (all.find((i) => i.when.every(([k, on]) => !!st[k] === on)) || { d: nothing }).d;
    return { get w() { return pick({ enabled: true }).w; }, get h() { return pick({ enabled: true }).h; }, colourIn: (st) => pick(st).colour, each: () => all.map((i) => [i.when, i.d.colour]), draw(g, x, y, w, h, st) { pick(st).draw(g, x, y, w, h, st); } };
  };
  const inset = (n) => { const d = ofItem(n), all = is.size(n.attrs.inset, 0), i = ['insetLeft', 'insetTop', 'insetRight', 'insetBottom'].map((k) => is.size(n.attrs[k], all)); const p = d.pad || [0, 0, 0, 0]; return { w: d.w < 0 ? d.w : d.w + i[0] + i[2], h: d.h < 0 ? d.h : d.h + i[1] + i[3], pad: i.map((k, j) => k + p[j]), draw(g, x, y, w, h, st) { d.draw(g, x + i[0], y + i[1], w - i[0] - i[2], h - i[1] - i[3], st); } }; };
  /** An <animation-list>: its pictures and how long each shows, drawn as its first till an AnimationDrawable runs it. */
  const frames = (n) => { const all = n.children.filter((c) => c.name === 'item').map((c) => ({ d: ofItem(c), ms: is.int(c.attrs.duration, 0) })), first = () => (all[0] ? all[0].d : nothing); return { frames: all, once: !!(n.attrs.oneshot && n.attrs.oneshot.data), get w() { return first().w; }, get h() { return first().h; }, draw(...a) { first().draw(...a); } }; };
  const made = (n) => (n.name === 'shape' ? shape(n) : n.name === 'animation-list' ? frames(n) : n.name === 'vector' ? vector(n) : n.name === 'animated-vector' ? of(n.attrs.drawable) : n.name === 'layer-list' ? layers(n) : n.name === 'selector' || n.name === 'animated-selector' ? choice(n) : n.name === 'inset' ? inset(n) : n.name === 'bitmap' ? of(n.attrs.src) : n.name === 'ripple' ? ofItem(n.children.find((c) => c.name === 'item') || n) : n.name === 'color' ? colour(is.colour(n.attrs.color, 0)) : nothing);
  /** The drawable of an attribute's or a resource's value. */
  const of = (v) => {
    const r = is.ref(v); if (!r) return nothing; if (r.type >= 0x1c && r.type <= 0x1f) return colour(r.data);
    if (!r.text) return nothing; const key = r.text + (is.worn ? is.worn() : ''); if (cache.has(key)) return cache.get(key);
    const d = r.text.endsWith('.xml') ? made(tree(file(r.text))) : picture(r.text); cache.set(key, d); return d;
  };
  return of;
}
/** A number written as a float, or as a whole. */
export const number = (v) => (v.type === 4 ? asFloat(v.data) : v.data | 0);
/** A PNG's, a JPEG's or a WebP's size: [w, h]. */
export function pngSize(b) {
  if (!b) return [0, 0]; const v = new DataView(b.buffer, b.byteOffset, b.length); if (b[0] === 0x89) return [v.getUint32(16), v.getUint32(20)];
  if (b[0] === 0xff) for (let o = 2; o + 9 < b.length;) { const m = b[o + 1]; if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [v.getUint16(o + 7), v.getUint16(o + 5)]; o += 2 + v.getUint16(o + 2); }
  if (b[0] === 0x52 && b[15] === 0x20) return [v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff]; if (b[0] === 0x52 && b[15] === 0x4c) { const n = v.getUint32(21, true); return [(n & 0x3fff) + 1, ((n >> 14) & 0x3fff) + 1]; } return [0, 0];
}
