// recorded.js — drawing kept to be played again: a layer (Canvas.saveLayer) drawn apart then laid down at once, and
// Android's RenderNode, a drawing with a place, a transformation, a transparency and a clip of its own that change
// without drawing it anew. What Jetpack Compose draws with.
import { filtered } from './tint.js';
const G = (n) => `Landroid/graphics/${n};`, CV = G('Canvas'), MX = G('Matrix'), PT = G('Paint'), RF = G('RectF'), RC = G('Rect'), OL = G('Outline'), S = 'Ljava/lang/String;', V = 'Landroid/view/View;';
const PROPS = { fillStyle: '#000000', strokeStyle: '#000000', globalAlpha: 1, globalCompositeOperation: 'source-over', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', miterLimit: 10, lineDashOffset: 0, font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic', direction: 'inherit', shadowBlur: 0, shadowColor: 'rgba(0, 0, 0, 0)', shadowOffsetX: 0, shadowOffsetY: 0, imageSmoothingEnabled: true, imageSmoothingQuality: 'low', filter: 'none', letterSpacing: '0px' };
const VERBS = ['translate', 'scale', 'rotate', 'transform', 'setTransform', 'resetTransform', 'beginPath', 'closePath', 'moveTo', 'lineTo', 'quadraticCurveTo', 'bezierCurveTo', 'arc', 'arcTo', 'ellipse', 'rect', 'roundRect', 'fill', 'stroke', 'clip', 'fillRect', 'strokeRect', 'clearRect', 'fillText', 'strokeText', 'drawImage', 'setLineDash'], ASKS = ['measureText', 'createLinearGradient', 'createRadialGradient', 'createConicGradient', 'createPattern'];

/** What a 2D context is asked, kept; `scratch`: a real one, for what must be answered at once. */
export class Tape {
  constructor(scratch) { this.ops = []; this.now = { ...PROPS }; this.were = []; this.scratch = scratch; }
  save() { this.were.push({ ...this.now }); this.ops.push('save', []); }
  restore() { if (this.were.length) { this.now = this.were.pop(); this.ops.push('restore', []); } }
  /** Something to do then with the context played on. */
  run(f) { this.ops.push(f, null); }
  /** Again, on `g`: what was told from the context's own corner is told from where it is now. */
  play(g) {
    const { ops } = this; let from = null; const base = () => (from ??= g.getTransform()); if (ops.some((o) => o === 'setTransform' || o === 'resetTransform')) base();
    for (let i = 0; i < ops.length; i += 2) { const o = ops[i], a = ops[i + 1]; if (typeof o === 'function') o(g); else if (o === '=') g[a[0]] = a[1]; else if (o === 'setTransform' || o === 'resetTransform') { g.setTransform(from); if (a.length > 1) g.transform(...a); } else g[o](...a); }
  }
}
for (const n of VERBS) Tape.prototype[n] = function (...a) { this.ops.push(n, a); };
for (const n of ['fill', 'stroke', 'clip']) Tape.prototype[n] = function (d, ...a) { this.ops.push(n, d && d.ops ? [new d.constructor(d), ...a] : d ? [d, ...a] : []); };   // a path as it is now
for (const n of ASKS) Tape.prototype[n] = function (...a) { if (n === 'measureText') this.scratch.font = this.now.font; return this.scratch[n](...a); };
for (const n of Object.keys(PROPS)) Object.defineProperty(Tape.prototype, n, { get() { return this.now[n]; }, set(v) { this.now[n] = v; this.ops.push('=', [n, v]); } });

/** `kit`: { ev, canvasOf(context, w, h), make(w, h), again(), scratch(): a context }. */
export function recorded(vm, { ev, canvasOf, make, again, scratch }) {
  const { define, also, raise } = vm, none = () => {}, zero = () => 0;
  const STEP = { M: 'moveTo', L: 'lineTo', Q: 'quadraticCurveTo', C: 'bezierCurveTo', Z: 'closePath' }, outlined = (g, o) => { if (o.path) for (const [k, ...a] of o.path.d.ops) g[STEP[k]](...a); else g.roundRect(o.box[0], o.box[1], o.box[2] - o.box[0], o.box[3] - o.box[1], o.round || 0); };
  /** `f(g)` now on a real context, later on one that keeps. */
  const run = (g, f) => (g instanceof Tape ? g.run(f) : f(g));
  /** `draw(k)` on a canvas apart, then laid on `g` with a transparency, a mode, a filter. */
  const spare = [], apart = (g, draw, { alpha = 1, mode = null, filter = null } = {}) => {
    const { width: w, height: h } = g.canvas, i = spare.findIndex((c) => c.width === w && c.height === h), c = i < 0 ? make(w, h) : spare.splice(i, 1)[0], k = c.getContext('2d'), m = g.getTransform();
    k.save(); k.setTransform(1, 0, 0, 1, 0, 0); k.clearRect(0, 0, w, h); k.setTransform(m); draw(k); k.restore(); g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = alpha; if (mode) g.globalCompositeOperation = mode; if (filter && (filter.table || filter.ink !== undefined)) { k.save(); filtered(k, w, h, filter, () => { k.setTransform(m); draw(k); }); k.restore(); } g.drawImage(c, 0, 0); g.restore(); if (spare.length < 4) spare.push(c);
  };
  const look = (p) => (p ? { alpha: (p.c >>> 24) / 255, mode: p.mode, filter: p.filter } : {}), hold = (o, box, how) => { o.g.save(); if (box) { o.g.beginPath(); o.g.rect(box[0], box[1], box[2] - box[0], box[3] - box[1]); o.g.clip(); } o.kept.push({ m: o.m, under: o.g, how }); o.g = new Tape(scratch()); return o.kept.length; }, of = (r) => (r ? [r.left, r.top, r.right, r.bottom] : null);
  /** The layer just left laid on what is under it. */
  const laid = ({ under, how }, tape) => { run(under, (g) => apart(g, (k) => tape.play(k), how)); under.restore(); };
  const layers = {}; for (const [end, more] of [[')I', 0], ['I)I', 1]]) { void more; Object.assign(layers, { [`saveLayer(${RF}${PT}${end}`]: function (r, p) { return hold(this, of(r), look(p)); }, [`saveLayer(FFFF${PT}${end}`]: function (l, t, r, b, p) { return hold(this, [l, t, r, b], look(p)); }, [`saveLayerAlpha(${RF}I${end}`]: function (r, a) { return hold(this, of(r), { alpha: a / 255 }); }, [`saveLayerAlpha(FFFFI${end}`]: function (l, t, r, b, a) { return hold(this, [l, t, r, b], { alpha: a / 255 }); } }); }
  also(CV, layers);

  // ---- RenderNode: Android 10's own, and the hidden one before it ----
  const NEW = G('RenderNode'), OLD = 'Landroid/view/RenderNode;', KEEPS = G('RecordingCanvas'), KEPT = 'Landroid/view/DisplayListCanvas;', turn = Math.PI / 180;
  const matrix = (n) => { const w = n.r - n.l, h = n.b - n.t, px = n.px ?? w / 2, py = n.py ?? h / 2, a = n.rz * turn, c = Math.cos(a), s = Math.sin(a), X = n.sx * Math.cos(n.ry * turn), Y = n.sy * Math.cos(n.rx * turn), m = [c * X, s * X, -s * Y, c * Y]; return [...m, n.tx + px - m[0] * px - m[2] * py, n.ty + py - m[1] * px - m[3] * py]; };
  const play = (n, g) => {
    if (!n.tape || n.alpha <= 0) return; g.save(); g.translate(n.l, n.t); const m = matrix(n); if (m.some((v, i) => v !== [1, 0, 0, 1, 0, 0][i])) g.transform(...m); if (n.high > 0 && n.outline) shade(n, g);
    if (n.within) { g.beginPath(); g.rect(0, 0, n.r - n.l, n.b - n.t); g.clip(); } if (n.shaped && n.outline) { g.beginPath(); outlined(g, n.outline); g.clip(); }
    const how = n.layer ? { ...look(n.paint) } : {}; if (n.alpha < 1) how.alpha = (how.alpha ?? 1) * n.alpha; if (n.layer || n.alpha < 1) apart(g, (k) => n.tape.play(k), how); else n.tape.play(g); g.restore();
  };
  const shade = (n, g) => { g.save(); g.shadowColor = `rgba(0,0,0,${0.3 * n.alpha})`; g.shadowBlur = n.high * 1.5; g.shadowOffsetY = n.high * 0.5; g.fillStyle = 'rgba(0,0,0,1)'; g.beginPath(); g.rect(-1e4, -1e4, 2e4, 2e4); outlined(g, n.outline); g.clip('evenodd'); g.beginPath(); outlined(g, n.outline); g.fill(); g.restore(); };
  /** Draws a node wherever the canvas is, as it will be then. */
  const drawn = function (n) { run(this.g, (g) => play(n, g)); }; also(CV, { [`drawRenderNode(${NEW})V`]: drawn }); define('Landroid/view/HardwareCanvas;', { extends: CV }); also(KEPT, { [`drawRenderNode(${OLD})V`]: drawn });
  const now = { Alpha: ['alpha', 1], TranslationX: ['tx', 0], TranslationY: ['ty', 0], Elevation: ['high', 0], RotationX: ['rx', 0], RotationY: ['ry', 0], RotationZ: ['rz', 0], ScaleX: ['sx', 1], ScaleY: ['sy', 1], PivotX: ['px', null], PivotY: ['py', null], CameraDistance: ['far', 8] }, put = (k) => function (v) { if (this[k] === v) return 0; this[k] = v; again(); return 1; }, m = {};
  for (const [n, [k]] of Object.entries(now)) { m[`set${n}(F)Z`] = put(k); m[`get${n}()F`] = function () { return this[k] ?? (k === 'px' ? (this.r - this.l) / 2 : (this.b - this.t) / 2); }; } m['setRotation(F)Z'] = m['setRotationZ(F)Z']; m['getRotation()F'] = m['getRotationZ()F'];
  const place = function (l, t, r, b) { if (this.l === l && this.t === t && this.r === r && this.b === b) return 0; Object.assign(this, { l, t, r, b }); again(); return 1; }, flag = (n, k) => { m[`set${n}(Z)Z`] = function (v) { return put(k).call(this, !!v); }; m[`get${n}()Z`] = function () { return this[k]; }; }; flag('ClipToBounds', 'within'); flag('ClipToOutline', 'shaped');
  const start = (d) => function (w, h) { this.tape = null; const g = new Tape(scratch()); return ev(d, { g, w: w ?? this.r - this.l, h: h ?? this.b - this.t, of: this }); }, end = (n, c) => { while (c.kept.length) vm.call(c, 'restore', '()V'); n.tape = c.g; n.rec = null; again(); }, drop = function () { this.tape = null; again(); }, INK = { getAmbientShadowColor: -16777216, getSpotShadowColor: -16777216 };
  Object.assign(m, { [`setOutline(${OL})Z`]: function (o) { this.outline = o && (o.box || o.path) ? pick(o) : null; again(); return 1; }, 'offsetLeftAndRight(I)Z': function (n) { this.l += n; this.r += n; again(); return 1; }, 'offsetTopAndBottom(I)Z': function (n) { this.t += n; this.b += n; again(); return 1; }, 'getLeft()I': function () { return this.l; }, 'getTop()I': function () { return this.t; }, 'getRight()I': function () { return this.r; }, 'getBottom()I': function () { return this.b; }, 'getWidth()I': function () { return this.r - this.l; }, 'getHeight()I': function () { return this.b - this.t; }, 'resetPivot()Z': function () { this.px = this.py = null; again(); return 1; }, 'isPivotExplicitlySet()Z': function () { return this.px !== null; },
    [`getMatrix(${MX})V`]: function (o) { o.m = matrix(this); }, 'hasIdentityMatrix()Z': function () { return matrix(this).every((v, i) => v === [1, 0, 0, 1, 0, 0][i]); }, 'setHasOverlappingRendering(Z)Z': () => 1, 'hasOverlappingRendering()Z': () => 1, 'setProjectBackwards(Z)Z': () => 1, 'setForceDarkAllowed(Z)Z': () => 1, 'discardDisplayList()V': drop, 'setAmbientShadowColor(I)Z': () => 1, 'setSpotShadowColor(I)Z': () => 1, ...Object.fromEntries(Object.entries(INK).map(([n, v]) => [`${n}()I`, () => v])) });
  const pick = (o) => ({ box: o.box, round: o.round, path: o.path }), fields = { l: 0, t: 0, r: 0, b: 0, within: true, shaped: false, outline: null, tape: null, rec: null, layer: false, paint: null, ...Object.fromEntries(Object.values(now)) };
  define(NEW, { fields, methods: { ...m, [`<init>(${S})V`]: none, 'setPosition(IIII)Z': place, [`setPosition(${RC})Z`]: function (r) { return place.call(this, r.left, r.top, r.right, r.bottom); }, [`beginRecording()${KEEPS}`]: function () { if (this.rec) throw raise('Ljava/lang/IllegalStateException;', 'Recording currently in progress - missing #endRecording() call?'); return (this.rec = start(KEEPS).call(this)); }, [`beginRecording(II)${KEEPS}`]: function (w, h) { return (this.rec = start(KEEPS).call(this, w, h)); }, 'endRecording()V': function () { end(this, this.rec); }, 'hasDisplayList()Z': function () { return !!this.tape; }, [`setUseCompositingLayer(Z${PT})Z`]: function (v, p) { this.layer = !!v; this.paint = p; again(); return 1; }, 'getUseCompositingLayer()Z': function () { return this.layer; } } });
  define(OLD, { fields, methods: { ...m, '<init>()V': none, [`static create(${S}${V})${OLD}`]: () => ev(OLD), 'setLeftTopRightBottom(IIII)Z': place, [`start(II)${KEPT}`]: start(KEPT), [`end(${KEPT})V`]: function (c) { end(this, c); }, 'isValid()Z': function () { return !!this.tape; }, 'destroyDisplayListData()V': drop, 'setLayerType(I)Z': function (n) { this.layer = n !== 0; again(); return 1; }, [`setLayerPaint(${PT})Z`]: function (p) { this.paint = p; return 1; } } });

  // ---- Picture: a drawing kept whole ----
  const PI = G('Picture'); define(PI, { fields: { tape: null, rec: null, w: 0, h: 0 }, methods: { '<init>()V': none, [`beginRecording(II)${CV}`]: function (w, h) { Object.assign(this, { w, h }); return (this.rec = canvasOf(new Tape(scratch()), w, h)); }, 'endRecording()V': function () { if (this.rec) { this.tape = this.rec.g; this.rec = null; } }, 'getWidth()I': function () { return this.w; }, 'getHeight()I': function () { return this.h; }, 'requiresHardwareAcceleration()Z': zero, [`draw(${CV})V`]: function (c) { shown(c.g, this); } } });
  const shown = (g, p, box) => run(g, (k) => { if (!p.tape) return; k.save(); if (box) { k.translate(box.left, box.top); k.scale((box.right - box.left) / p.w, (box.bottom - box.top) / p.h); } p.tape.play(k); k.restore(); }); also(CV, { [`drawPicture(${PI})V`]: function (p) { shown(this.g, p); }, [`drawPicture(${PI}${RC})V`]: function (p, r) { shown(this.g, p, r); }, [`drawPicture(${PI}${RF})V`]: function (p, r) { shown(this.g, p, r); } });
  return { laid, apart, run };
}
