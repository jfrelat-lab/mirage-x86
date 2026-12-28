// tint.js — android.graphics' colour filters: a colour laid in what is drawn, or a matrix over its four components.
const G = (n) => `Landroid/graphics/${n};`, CM = G('ColorMatrix'), CF = G('ColorFilter'), css = (c) => `rgba(${(c >>> 16) & 255},${(c >>> 8) & 255},${c & 255},${((c >>> 24) / 255).toFixed(3)})`;
const LAID = { SRC_ATOP: 'source-atop', SRC: 'copy', SRC_OVER: 'source-over', DST_OVER: 'destination-over', SRC_OUT: 'source-out', DST_ATOP: 'destination-atop', DST_IN: 'destination-in', DST_OUT: 'destination-out', XOR: 'xor', ADD: 'lighter' }, MIXED = { MULTIPLY: 'multiply', SCREEN: 'screen', OVERLAY: 'overlay', DARKEN: 'darken', LIGHTEN: 'lighten' };
const byte = (v) => Math.max(0, Math.min(255, Math.round(v)));
/** A colour's four components through a matrix of 20: [r, g, b, a], 0 to 255. */
export const through = (t, r, g, b, a) => [0, 5, 10, 15].map((i) => byte(t[i] * r + t[i + 1] * g + t[i + 2] * b + t[i + 3] * a + t[i + 4]));

/** Filters what `k` holds, `w` by `h` from its corner; `draw(k)` draws the same again. `f`: { ink, mode } or { table }. */
export function filtered(k, w, h, f, draw) {
  if (f.table) { const d = k.getImageData(0, 0, w, h), p = d.data; for (let i = 0; i < p.length; i += 4) if (p[i + 3]) { const [r, g, b, a] = through(f.table, p[i], p[i + 1], p[i + 2], p[i + 3]); p[i] = r; p[i + 1] = g; p[i + 2] = b; p[i + 3] = a; } k.putImageData(d, 0, 0); return; }
  const mask = f.mode === 'MULTIPLY' && globalThis.OffscreenCanvas && k.canvas ? new OffscreenCanvas(w, h) : null; if (mask) mask.getContext('2d').drawImage(k.canvas, 0, 0);
  k.save(); k.resetTransform(); k.globalAlpha = 1; k.globalCompositeOperation = MIXED[f.mode] || LAID[f.mode] || 'source-in'; k.fillStyle = css(f.ink >>> 0); k.fillRect(0, 0, w, h); k.restore();
  if (f.mode === 'MULTIPLY') { k.save(); k.globalCompositeOperation = 'destination-in'; if (mask) { k.resetTransform(); k.drawImage(mask, 0, 0); } else draw(k); k.restore(); }   // nothing outside of what was drawn
}

export function tints(vm) {
  const { define } = vm, ONE = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0], F = Math.fround, put = (m, a) => { for (let i = 0; i < 20; i++) m.a[i] = a[i]; }, none = () => {};
  const times = (a, b) => { const r = new Float32Array(20); for (let j = 0; j < 20; j += 5) for (let i = 0; i < 5; i++) r[j + i] = F(a[j] * b[i] + a[j + 1] * b[i + 5] + a[j + 2] * b[i + 10] + a[j + 3] * b[i + 15] + (i === 4 ? a[j + 4] : 0)); return r; };
  const floats = (a) => { a.desc ||= '[F'; return a; }, of = (o) => Float32Array.from(o.a);
  define(CM, { fields: { a: () => floats(Float32Array.from(ONE)) }, methods: { '<init>()V': none, '<init>([F)V': function (a) { put(this, a); }, [`<init>(${CM})V`]: function (o) { put(this, o.a); }, 'reset()V': function () { put(this, ONE); }, 'set([F)V': function (a) { put(this, a); }, [`set(${CM})V`]: function (o) { put(this, o.a); }, 'getArray()[F': function () { return this.a; },
    'setScale(FFFF)V': function (r, g, b, a) { put(this, [r, 0, 0, 0, 0, 0, g, 0, 0, 0, 0, 0, b, 0, 0, 0, 0, 0, a, 0]); }, 'setSaturation(F)V': function (s) { const n = 1 - s, r = 0.213 * n, g = 0.715 * n, b = 0.072 * n; put(this, [r + s, g, b, 0, 0, r, g + s, b, 0, 0, r, g, b + s, 0, 0, 0, 0, 0, 1, 0]); },
    'setRotate(IF)V': function (n, d) { const c = Math.cos(d * Math.PI / 180), s = Math.sin(d * Math.PI / 180), m = [...ONE], [i, j] = [[1, 2], [2, 0], [0, 1]][n]; m[6 * i] = m[6 * j] = c; m[5 * i + j] = s; m[5 * j + i] = -s; put(this, m); },
    [`setConcat(${CM}${CM})V`]: function (a, b) { put(this, times(a.a, b.a)); }, [`preConcat(${CM})V`]: function (o) { put(this, times(this.a, o.a)); }, [`postConcat(${CM})V`]: function (o) { put(this, times(o.a, this.a)); }, 'setRGB2YUV()V': function () { put(this, [0.299, 0.587, 0.114, 0, 0, -0.16874, -0.33126, 0.5, 0, 0, 0.5, -0.41869, -0.08131, 0, 0, 0, 0, 0, 1, 0]); }, 'setYUV2RGB()V': function () { put(this, [1, 0, 1.402, 0, 0, 1, -0.34414, -0.71414, 0, 0, 1, 1.772, 0, 0, 0, 0, 0, 0, 1, 0]); } } });
  define(G('ColorMatrixColorFilter'), { extends: CF, fields: { table: null }, methods: { [`<init>(${CM})V`]: function (m) { this.table = of(m); }, '<init>([F)V': function (a) { this.table = Float32Array.from(a); } } });
  define(G('LightingColorFilter'), { extends: CF, fields: { table: null, mul: 0, add: 0 }, methods: { '<init>(II)V': function (m, a) { Object.assign(this, { mul: m, add: a }); this.table = new Float32Array(20); [16, 8, 0].forEach((s, i) => { this.table[6 * i] = ((m >> s) & 255) / 255; this.table[5 * i + 4] = (a >> s) & 255; }); this.table[18] = 1; }, 'getColorMultiply()I': function () { return this.mul; }, 'getColorAdd()I': function () { return this.add; } } });
}
/** One colour as a paint's filter leaves it. */
export function coloured(c, f) {
  c >>>= 0; const a = c >>> 24, join = ([r, g, b, w]) => ((w << 24) | (r << 16) | (g << 8) | b) >>> 0, own = [(c >> 16) & 255, (c >> 8) & 255, c & 255]; if (f.table) return join(through(f.table, ...own, a)); if (f.ink === undefined) return c;
  const i = f.ink >>> 0, ia = i >>> 24, ink = [(i >> 16) & 255, (i >> 8) & 255, i & 255]; if (f.mode === 'MULTIPLY') return join([...ink.map((v, k) => byte(v * own[k] / 255)), byte(ia * a / 255)]); if (f.mode === 'SRC_ATOP') return join([...ink.map((v, k) => byte(v * ia / 255 + own[k] * (1 - ia / 255))), a]); if (f.mode === 'SRC') return i; return join([...ink, byte(ia * a / 255)]);
}
