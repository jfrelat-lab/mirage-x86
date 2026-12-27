// views.js — android.view, android.widget, android.app's dialogs and android.preference, in JavaScript: a screen made from
// an APK's compiled layouts (resources.js), placed as Android places it (layout.js), drawn on a 2D canvas and touched.
// The widgets are drawn after Android 5's own look (Material), whose pictures are the system's and in no APK.
import { measure, measured, params, EXACT, MATCH, WRAP, GONE } from './layout.js';
import { T, pixels, asFloat } from './resources.js';
import { lists } from './lists.js';
import { drawables, colour, css, tree, number, pngSize } from './drawable.js';

const V = 'Landroid/view/View;', VG = 'Landroid/view/ViewGroup;', C = 'Landroid/content/Context;', AS = 'Landroid/util/AttributeSet;', S = 'Ljava/lang/String;', CS = 'Ljava/lang/CharSequence;', LP = 'Landroid/view/ViewGroup$LayoutParams;', DR = 'Landroid/graphics/drawable/Drawable;', ME = 'Landroid/view/MotionEvent;', CANVAS = 'Landroid/graphics/Canvas;';
const W = (n) => `Landroid/widget/${n};`, A = (n) => `Landroid/app/${n};`, P = (n) => `Landroid/preference/${n};`;
const FACE = 'Roboto, "Helvetica Neue", Arial, sans-serif';
const LOOK = {
  dark: { back: 0xff303030, panel: 0xff424242, text: 0xffffffff, dim: 0xb3ffffff, accent: 0xff80cbc4, bar: 0xff212121, button: 0xff5a5a5a, line: 0x1fffffff },
  light: { back: 0xfffafafa, panel: 0xffffffff, text: 0xde000000, dim: 0x8a000000, accent: 0xff009688, bar: 0xff212121, button: 0xffd6d7d7, line: 0x1f000000 },
};

/**
 * Defines the classes on `vm`. `at`: what framework.js shares -- { state, res, host, post, call, lx, only, ev, listOf,
 * prefsOf, stack, text, finish }. Returns what it drives: { inflate, content, touch, key, back, draw, dirty }.
 */
export function views(vm, at) {
  const { define, create, find, id } = vm, { state, res, host, post, call, lx, text, stack } = at, dpi = state.dpi, dp = (n) => Math.round((n * dpi) / 160);
  const none = () => {}, zero = () => 0, one = () => 1, nil = () => null; let dirty = true;
  const again = () => { dirty = true; }, g0 = () => state.screen.getContext('2d');
  const dialogs = [];                                                  // those shown, the last on top

  // ---- an attribute's value: { type, data, text }, or undefined ----
  const is = {
    ref(v) { for (let i = 0; v && i < 20; i++) { if (v.type === T.ATTRIBUTE) return null; if (v.type !== T.REFERENCE && v.type !== T.DYNAMIC) return v; if (!v.data) return null; const id = v.data >>> 0; if (id >>> 24 === 1) return system(id); v = res && res.find(id); } return v || null; },
    size(v, d) { const r = is.ref(v); return !r ? d : r.type === T.DIMENSION ? Math.round(pixels(r.data, dpi)) || (r.data >>> 8 ? 1 : 0) : r.type === T.FLOAT ? asFloat(r.data) : r.type >= 0x10 && r.type < 0x1c ? r.data | 0 : d; },
    colour(v, d) { const r = is.ref(v); if (!r) return d; if (r.type >= T.COLOR && r.type <= T.COLOR_LAST) return r.data >>> 0; if (r.text && r.text.endsWith('.xml')) { const c = drawable(r).colourIn; return (c && c({ enabled: true })) ?? d; } return d; },
    num(v, d) { const r = is.ref(v); return r && (r.type === T.FLOAT || (r.type >= 0x10 && r.type < 0x1c)) ? number(r) : r && r.type === T.DIMENSION ? pixels(r.data, dpi) : d; },
    int(v, d) { const r = is.ref(v); return r && r.type >= 0x10 && r.type < 0x1c ? r.data | 0 : d; },
    bool(v, d) { const r = is.ref(v); return r && r.type >= 0x10 ? r.data !== 0 : d; },
    text(v, d = '') { const r = is.ref(v); return !r ? d : r.text ?? (r.type === T.BOOL ? String(r.data !== 0) : r.type === T.FLOAT ? String(asFloat(r.data)) : String(r.data | 0)); },
  };
  /** The system's own resources an application names: a few colours and words; the rest says nothing. */
  const SYSTEM = { 0x0104000a: 'OK', 0x01040000: 'Cancel', 0x01040009: 'No', 0x01040013: 'Yes' }, COLOURS = { 0x0106000b: 0xffffffff, 0x0106000c: 0xff000000, 0x0106000d: 0, 0x01060000: 0xffaaaaaa };
  const system = (id) => (SYSTEM[id] ? { type: T.STRING, data: 0, text: SYSTEM[id] } : id in COLOURS ? { type: T.COLOR, data: COLOURS[id] } : null);
  const pictures = new Map();
  const picture = (file) => {
    if (pictures.has(file)) return pictures.get(file); const bytes = host.read('/' + file), size = pngSize(bytes);
    const k = dpi / (res.density(file) || dpi);
    const p = { w: Math.round(size[0] * k), h: Math.round(size[1] * k), image: null, draw(g, x, y, w, h) { if (p.image) g.drawImage(p.image, x, y, w, h); } };
    if (globalThis.createImageBitmap) createImageBitmap(new Blob([bytes])).then((i) => { p.image = i; again(); state.wake && state.wake(); }, () => {});
    pictures.set(file, p); return p;
  };
  const drawable = drawables({ is, file: (n) => host.read('/' + n), picture, path: (d) => new (globalThis.Path2D || Object)(d) });
  const byId = (n) => drawable({ type: T.REFERENCE, data: n });
  const string = (n) => { const r = is.ref({ type: T.REFERENCE, data: n }); if (!r) throw vm.raise('Landroid/content/res/Resources$NotFoundException;', `String resource ID #0x${(n >>> 0).toString(16)}`); return is.text(r); };

  // ---- a view, and what an attribute says of it ----
  const lay = (a) => {
    const all = is.size(a.layout_margin, 0), R = {};
    for (const [k, v] of Object.entries(a)) {
      const m = /^layout_(to)?(.*?)(StartOf|EndOf|LeftOf|RightOf)?$/.exec(k); if (!m) continue; const n = m[1] && m[3] ? { StartOf: 'leftOf', LeftOf: 'leftOf', EndOf: 'rightOf', RightOf: 'rightOf' }[m[3]] : { above: 'above', below: 'below', alignLeft: 'alignLeft', alignStart: 'alignLeft', alignRight: 'alignRight', alignEnd: 'alignRight', alignTop: 'alignTop', alignBottom: 'alignBottom', alignBaseline: 'alignTop', alignParentLeft: 'alignParentLeft', alignParentStart: 'alignParentLeft', alignParentRight: 'alignParentRight', alignParentEnd: 'alignParentRight', alignParentTop: 'alignParentTop', alignParentBottom: 'alignParentBottom', centerHorizontal: 'centerHorizontal', centerVertical: 'centerVertical', centerInParent: 'centerInParent' }[m[2]];
      if (n) R[n] = v.type === T.REFERENCE ? v.data >>> 0 : v.data !== 0;
    }
    for (const n of Object.keys(R)) if (typeof R[n] === 'number') R[n] |= 0;
    return params({ w: is.size(a.layout_width, WRAP), h: is.size(a.layout_height, WRAP), weight: is.num(a.layout_weight, 0), gravity: is.int(a.layout_gravity, 0), rules: R,
      m: [is.size(a.layout_marginLeft, is.size(a.layout_marginStart, all)), is.size(a.layout_marginTop, all), is.size(a.layout_marginRight, is.size(a.layout_marginEnd, all)), is.size(a.layout_marginBottom, all)] });
  };
  const styled = (a) => { const s = a.style && a.style.data, out = { ...a }; for (let id = s, i = 0; id && i < 20; i++) { const e = res && res.find(id >>> 0); if (!e || !e.bag) break; for (const [k, v] of e.bag) { const n = ATTR[k & 0xffff]; if (n && k >>> 24 === 1 && !(n in out)) out[n] = v; } id = e.parent; } return out; };
  const apply = (v, raw) => {
    const a = styled(raw), all = is.size(a.padding, null);
    if (a.id) v.id = a.id.data | 0; v.name = a.id && res ? res.name(v.id >>> 0) : null;
    v.pad = [is.size(a.paddingLeft, is.size(a.paddingStart, all ?? v.pad[0])), is.size(a.paddingTop, all ?? v.pad[1]), is.size(a.paddingRight, is.size(a.paddingEnd, all ?? v.pad[2])), is.size(a.paddingBottom, all ?? v.pad[3])];
    if (a.background) ground(v, drawable(a.background)); if (a.visibility) v.visible = [0, 4, 8][is.int(a.visibility, 0)];
    if (a.rotation) v.turn = is.num(a.rotation, 0); if (a.alpha) v.alpha = is.num(a.alpha, 1); if (a.enabled) v.on = is.bool(a.enabled, true); if (a.clickable) v.clicks = is.bool(a.clickable, false);
    if (a.onClick) v.method = is.text(a.onClick); if (a.minWidth || a.minHeight) v.min = [is.size(a.minWidth, v.min[0]), is.size(a.minHeight, v.min[1])]; if (a.keepScreenOn) none();
    if (v.set) v.set(a);
  };
  const ground = (v, d) => { v.back = d; again(); };
  const relay = again, isA = (o, d) => vm.instance(o, find(d));
  const mk = (cls, props = {}, ...children) => { const v = create(find(cls), `(${C})V`, stack.at(-1) || null); Object.assign(v, props); for (const c of children) { c.parent = v; v.children.push(c); } return v; };

  const root = (v) => { while (v && v.parent) v = v.parent; return v; };
  function* walk(v) { yield v; for (const c of v.children) yield* walk(c); }
  const byNumber = (v, n) => { for (const c of v ? walk(v) : []) if (c.id === n) return c; return null; };
  function* click(v) {
    if (v.toggles) { v.toggles(); again(); if (v.changed) yield* call(v.changed, 'onCheckedChanged', '(Landroid/widget/CompoundButton;Z)V', v, v.checked ? 1 : 0); }
    if (v.act) { yield* v.act(); return true; }
    if (v.click) { yield* call(v.click, 'onClick', `(${V})V`, v); return true; }
    if (v.method) { yield* call(v.context || stack.at(-1), v.method, `(${V})V`, v); return true; }
    return !!v.toggles;
  }
  const clickable = (v) => v.clicks || !!(v.click || v.method || v.act || v.toggles);

  const LISTEN = [['OnClick', 'click'], ['OnTouch', 'touch'], ['OnKey', 'keys'], ['OnLongClick', 'long'], ['OnFocusChange', 'focus']], listen = {};
  for (const [n, f] of LISTEN) listen[`set${n}Listener(Landroid/view/View$${n}Listener;)V`] = function (l) { this[f] = l; };
  define(AS, { fields: { attrs: () => ({}) } }); define(LP, { fields: { lp: () => params() }, methods: { '<init>(II)V': function (w, h) { this.lp = params({ w, h }); } } });
  const MLP = 'Landroid/view/ViewGroup$MarginLayoutParams;'; define(MLP, { extends: LP, methods: { '<init>(II)V': function (w, h) { this.lp = params({ w, h }); }, 'setMargins(IIII)V': function (...m) { this.lp.m = m; } } });
  vm.lent(LP, { width: [(p) => p.lp.w, (p, v) => { p.lp.w = v; }], height: [(p) => p.lp.h, (p, v) => { p.lp.h = v; }] }); vm.lent(MLP, Object.fromEntries(['left', 'top', 'right', 'bottom'].map((n, i) => [`${n}Margin`, [(p) => p.lp.m[i], (p, v) => { p.lp.m = p.lp.m.with(i, v); }]])));
  for (const n of ['FrameLayout', 'LinearLayout', 'RelativeLayout']) define(`Landroid/widget/${n}$LayoutParams;`, { extends: MLP, methods: { '<init>(II)V': function (w, h) { this.lp = params({ w, h }); }, ...(n === 'FrameLayout' && { '<init>(III)V': function (w, h, g) { this.lp = params({ w, h, gravity: g }); } }), ...(n === 'LinearLayout' && { '<init>(IIF)V': function (w, h, k) { this.lp = params({ w, h, weight: k }); } }),
    ...(n === 'RelativeLayout' && { 'addRule(I)V': function (r) { this.lp.rules[RULES[r]] = true; }, 'addRule(II)V': function (r, to) { this.lp.rules[RULES[r]] = to === -1 ? true : to; } }) } });
  for (const n of ['FrameLayout', 'LinearLayout']) vm.lent(`Landroid/widget/${n}$LayoutParams;`, { gravity: [(p) => p.lp.gravity, (p, v) => { p.lp.gravity = v; }], ...(n[0] === 'L' && { weight: [(p) => p.lp.weight, (p, v) => { p.lp.weight = v; }] }) });
  const init = function (c, as) { this.context = c; if (as) apply(this, as.attrs); }, ctors = { [`<init>(${C})V`]: init, [`<init>(${C}${AS})V`]: init, [`<init>(${C}${AS}I)V`]: init };
  const change = (f) => function (...a) { f.call(this, ...a); relay(); };
  // A measure's word is Android's: the mode in its two top bits (0 free, 1 exactly, 2 at most), the size below.
  const SPEC = 'Landroid/view/View$MeasureSpec;', word = (m, n) => (m << 30) | (n & 0x3fffffff), told = (s) => [s >>> 30, s & 0x3fffffff], within = (n, s) => { const [m, k] = told(s); return m === 1 ? k : m === 2 ? Math.min(n, k) : n; }, asked = (s) => { const [m, k] = told(s); return m ? k : 0; };
  define(SPEC, { statics: { UNSPECIFIED: 0, EXACTLY: 1 << 30, AT_MOST: 2 << 30 }, methods: { 'static getMode(I)I': (s) => s & 0xc0000000, 'static getSize(I)I': (s) => s & 0x3fffffff, 'static makeMeasureSpec(II)I': (n, m) => m | (n & 0x3fffffff) } });
  /** What the application's own code answers while the screen is laid out: it cannot wait. */
  const now = vm.atOnce;
  define(V, { fields: { own: null, kind: 'view', context: null, id: -1, visible: 0, click: null, touch: null, keys: null, long: null, focus: null, parent: null, children: () => [], lp: () => params(), pad: () => [0, 0, 0, 0], min: () => [0, 0], back: null, turn: 0, alpha: 1, on: true, clicks: false, method: null, l: 0, t: 0, mw: 0, mh: 0, pressed: false, chosen: false, tag: null, box: null, scroll: 0 }, methods: { ...ctors, ...listen,
    'setId(I)V': function (n) { this.id = n; }, 'getId()I': function () { return this.id; }, 'findViewById(I)Landroid/view/View;': function (n) { return byNumber(this, n); }, 'getContext()Landroid/content/Context;': function () { return this.context; }, 'getParent()Landroid/view/ViewParent;': function () { return this.parent; }, 'getRootView()Landroid/view/View;': function () { return root(this); },
    'setFocusable(Z)V': none, 'setFocusableInTouchMode(Z)V': none, 'setKeepScreenOn(Z)V': none, 'setHapticFeedbackEnabled(Z)V': none, 'performHapticFeedback(I)Z': one, 'performHapticFeedback(II)Z': one, 'setSoundEffectsEnabled(Z)V': none, 'requestFocus()Z': one, 'setWillNotDraw(Z)V': none, 'setSystemUiVisibility(I)V': none, 'forceLayout()V': relay, 'requestLayout()V': relay, 'invalidate()V': again, 'postInvalidate()V': again, 'invalidate(IIII)V': again,
    'setVisibility(I)V': change(function (v) { this.visible = v; }), 'getVisibility()I': function () { return this.visible; }, 'isShown()Z': function () { for (let v = this; v; v = v.parent) if (v.visible) return 0; return 1; }, 'setClickable(Z)V': function (v) { this.clicks = !!v; }, 'setEnabled(Z)V': change(function (v) { this.on = !!v; }), 'isEnabled()Z': function () { return this.on ? 1 : 0; }, 'setSelected(Z)V': change(function (v) { this.chosen = !!v; }), 'isSelected()Z': function () { return this.chosen ? 1 : 0; }, 'setTag(Ljava/lang/Object;)V': function (o) { this.tag = o; }, 'getTag()Ljava/lang/Object;': function () { return this.tag; },
    'setBackgroundColor(I)V': function (c) { ground(this, colour(c >>> 0)); }, 'setBackgroundResource(I)V': function (n) { ground(this, n ? byId(n) : null); }, [`setBackgroundDrawable(${DR})V`]: function (d) { ground(this, d && d.pic); }, [`setBackground(${DR})V`]: function (d) { ground(this, d && d.pic); }, 'setAlpha(F)V': change(function (a) { this.alpha = a; }), 'setRotation(F)V': change(function (a) { this.turn = a; }), 'setPadding(IIII)V': change(function (...p) { this.pad = p; }), 'setMinimumWidth(I)V': change(function (n) { this.min[0] = n; }), 'setMinimumHeight(I)V': change(function (n) { this.min[1] = n; }),
    'getPaddingLeft()I': function () { return this.pad[0]; }, 'getPaddingTop()I': function () { return this.pad[1]; }, 'getPaddingRight()I': function () { return this.pad[2]; }, 'getPaddingBottom()I': function () { return this.pad[3]; }, [`setLayoutParams(${LP})V`]: change(function (p) { this.lp = p.lp; }), [`getLayoutParams()${LP}`]: function () { const p = create(find(this.parent && this.parent.kind === 'relative' ? 'Landroid/widget/RelativeLayout$LayoutParams;' : this.parent && this.parent.kind === 'linear' ? 'Landroid/widget/LinearLayout$LayoutParams;' : 'Landroid/widget/FrameLayout$LayoutParams;')); p.lp = this.lp; return p; },
    'getWidth()I': function () { return this.gl ? this.mw || state.width : this.mw; }, 'getHeight()I': function () { return this.gl ? this.mh || state.height : this.mh; }, 'getMeasuredWidth()I': function () { return this.mw; }, 'getMeasuredHeight()I': function () { return this.mh; }, 'getLeft()I': function () { return this.l; }, 'getTop()I': function () { return this.t; }, 'getRight()I': function () { return this.l + this.mw; }, 'getBottom()I': function () { return this.t + this.mh; },
    'post(Ljava/lang/Runnable;)Z': (r) => { post(() => call(r, 'run', '()V'), 0, r); return 1; }, 'postDelayed(Ljava/lang/Runnable;J)Z': (r, ms) => { post(() => call(r, 'run', '()V'), lx.mono() + Number(ms) / 1000, r); return 1; }, 'removeCallbacks(Ljava/lang/Runnable;)Z': (r) => { at.unpost(r); return 1; }, 'performClick()Z': function () { const v = this; post(() => click(v)); return clickable(v) ? 1 : 0; },
    [`onTouchEvent(${ME})Z`]: zero, [`onTrackballEvent(${ME})Z`]: zero, 'dispatchKeyEventPreIme(Landroid/view/KeyEvent;)Z': zero, 'onKeyDown(ILandroid/view/KeyEvent;)Z': zero, 'onKeyUp(ILandroid/view/KeyEvent;)Z': zero, 'onSizeChanged(IIII)V': none, 'onLayout(ZIIII)V': none, 'onMeasure(II)V': function (w, h) { measured(this, ...told(w), ...told(h)); }, 'measure(II)V': function (w, h) { measure(this, ...told(w), ...told(h)); }, 'setMeasuredDimension(II)V': function (w, h) { this.mw = w & 0xffffff; this.mh = h & 0xffffff; }, 'layout(IIII)V': function (l, t, r, b) { this.l = l; this.t = t; this.mw = r - l; this.mh = b - t; }, 'static resolveSize(II)I': within, 'static resolveSizeAndState(III)I': within, 'static getDefaultSize(II)I': (n, s) => asked(s) || n, 'getSuggestedMinimumWidth()I': function () { return this.min[0]; }, 'getSuggestedMinimumHeight()I': function () { return this.min[1]; }, 'onFinishInflate()V': none, 'onAttachedToWindow()V': none, 'onDetachedFromWindow()V': none, 'onWindowFocusChanged(Z)V': none, [`onDraw(${CANVAS})V`]: none, 'playSoundEffect(I)V': none } });
  const put = function (v, p, i = this.children.length) { if (p) v.lp = p; v.parent = this; this.children.splice(i, 0, v); relay(); };
  define(VG, { extends: V, fields: { kind: 'frame' }, methods: { ...ctors, [`addView(${V})V`]: function (v) { put.call(this, v); }, [`addView(${V}I)V`]: function (v, i) { put.call(this, v, null, i); }, [`addView(${V}II)V`]: function (v, w, h) { put.call(this, v, params({ w, h })); }, [`addView(${V}${LP})V`]: function (v, p) { put.call(this, v, p.lp); }, [`addView(${V}I${LP})V`]: function (v, i, p) { put.call(this, v, p.lp, i); }, [`removeView(${V})V`]: change(function (v) { this.children = this.children.filter((c) => c !== v); v.parent = null; }), 'removeAllViews()V': change(function () { for (const c of this.children) c.parent = null; this.children = []; }), 'getChildCount()I': function () { return this.children.length; }, [`getChildAt(I)${V}`]: function (i) { return this.children[i] || null; } } });
  define(W('FrameLayout'), { extends: VG, methods: ctors }); define(W('RelativeLayout'), { extends: VG, fields: { kind: 'relative' }, methods: ctors });
  define(W('LinearLayout'), { extends: VG, fields: { kind: 'linear', vertical: false, gravity: 0, weightSum: 0, set: () => function (a) { if (a.orientation) this.vertical = is.int(a.orientation, 0) === 1; if (a.gravity) this.gravity = is.int(a.gravity, 0); if (a.weightSum) this.weightSum = is.num(a.weightSum, 0); } }, methods: { ...ctors, 'setOrientation(I)V': change(function (o) { this.vertical = o === 1; }), 'setGravity(I)V': change(function (n) { this.gravity = n; }), 'setWeightSum(F)V': change(function (n) { this.weightSum = n; }) } });
  const columns = (s) => (s.trim() === '*' ? '*' : s.split(',').map(Number)), base = find(W('LinearLayout')).own.set();
  define(W('TableLayout'), { extends: W('LinearLayout'), fields: { kind: 'table', stretch: null, set: () => function (a) { base.call(this, a); if (a.stretchColumns) this.stretch = columns(is.text(a.stretchColumns)); } }, methods: { ...ctors, 'setStretchAllColumns(Z)V': change(function (on) { this.stretch = on ? '*' : null; }) } });
  define(W('TableRow'), { extends: W('LinearLayout'), fields: { kind: 'row' }, methods: ctors });
  for (const n of ['ScrollView', 'HorizontalScrollView']) define(W(n), { extends: W('FrameLayout'), fields: { kind: n === 'ScrollView' ? 'scroll' : 'frame' }, methods: ctors });

  // ---- text ----
  const font = (v) => `${v.bold ? (v.face ? 'bold' : '500') : 'normal'} ${v.size}px ${v.face || FACE}`;
  const lines = (v, wide) => {
    const g = g0(), s = v.caps ? v.text.toUpperCase() : v.text, out = []; g.font = font(v);
    for (const para of s.split('\n')) { let line = ''; if (v.single || g.measureText(para).width <= wide) { out.push(para); continue; } for (const w of para.split(/(?<= )/)) { if (line && g.measureText((line + w).trimEnd()).width > wide) { out.push(line.trimEnd()); line = w; } else line += w; } out.push(line); }
    return v.maxLines ? out.slice(0, v.maxLines) : out;
  };
  const STEP = 1.172, OVER = 0.155;                                    // Roboto's ascent and descent, and the room Android leaves above and below
  const words = {
    want(wide) { const g = g0(), all = lines(this, wide), ic = this.icon; g.font = font(this); return [Math.ceil(Math.max(0, ...all.map((l) => g.measureText(l).width))) + (this.mark ? dp(32) : 0) + (ic ? ic.w + dp(4) : 0), Math.max(Math.ceil(Math.max(this.minLines, all.length) * this.size * STEP + this.size * OVER), this.mark ? dp(32) : 0, ic ? ic.h : 0)]; },
    paint(g, w, h) {
      const lead = this.mark ? dp(32) : this.icon ? this.icon.w + dp(4) : 0, all = lines(this, w - this.pad[0] - this.pad[2] - lead), step = this.size * STEP, high = all.length * step + this.size * OVER, box = h - this.pad[1] - this.pad[3], x0 = this.pad[0] + lead, wide = w - this.pad[2] - x0;
      let y = this.pad[1] + ((this.gravity & 0x70) === 0x10 ? (box - high) / 2 : (this.gravity & 0x70) === 0x50 ? box - high : 0) + this.size * (0.13 + 0.927); g.font = font(this); g.textBaseline = 'alphabetic';
      const hint = !this.text && this.hint; g.fillStyle = css(hint ? look().dim : this.ink ?? look().text); if (!this.on) g.globalAlpha *= 0.4; if (this.mark) this.mark(g, this.pad[0], h / 2); if (this.icon) this.icon.draw(g, this.pad[0], (h - this.icon.h) / 2, this.icon.w, this.icon.h, {});
      if (this.shade) { g.shadowColor = css(this.shade[3]); g.shadowBlur = this.shade[0]; g.shadowOffsetX = this.shade[1]; g.shadowOffsetY = this.shade[2]; }
      for (const l of hint ? [this.hint] : all) { const n = g.measureText(l).width; g.fillText(l, x0 + ((this.gravity & 7) === 1 ? (wide - n) / 2 : (this.gravity & 7) === 5 ? wide - n : 0), y); if (this.edits && state.focus === this) { g.fillStyle = css(look().accent); g.fillRect(x0 + n + dp(1), y - this.size * 0.9, dp(2), this.size * 1.1); } y += step; }
    },
  };
  const setText = (v, a) => {
    if (a.text) v.text = is.text(a.text); if (a.hint) v.hint = is.text(a.hint); if (a.textSize) v.size = is.num(a.textSize, v.size); if (a.textColor) v.ink = is.colour(a.textColor, v.ink); if (a.gravity) v.gravity = is.int(a.gravity, 0); if (a.textStyle) v.bold = !!(is.int(a.textStyle, 0) & 1); if (a.textAllCaps) v.caps = is.bool(a.textAllCaps, false);
    if (a.singleLine) v.single = is.bool(a.singleLine, false); if (a.lines || a.maxLines) v.maxLines = is.int(a.maxLines || a.lines, 0); if (a.lines || a.minLines) v.minLines = is.int(a.lines || a.minLines, 0); if (a.typeface && is.int(a.typeface, 0) === 3) v.face = 'monospace'; if (a.fontFamily && /mono/.test(is.text(a.fontFamily))) v.face = 'monospace'; if (a.width) v.fixW = is.size(a.width); if (a.height) v.fixH = is.size(a.height); if (a.checked) v.checked = is.bool(a.checked, false);
    for (const k of ['drawableLeft', 'drawableStart']) if (a[k]) v.icon = drawable(a[k]);
  };
  const lay2 = (d) => ({ ...ctors, ...d }), TV = W('TextView'), textFields = { text: '', hint: '', size: () => dp(14), ink: null, gravity: 0, bold: false, caps: false, single: false, maxLines: 0, minLines: 0, face: null, shade: null, icon: null, mark: null, checked: false, fixW: null, fixH: null, edits: false, want: () => words.want, paint: () => words.paint, set: () => function (a) { setText(this, a); } };
  const say = change(function (s) { this.text = s === null ? '' : text(s); });
  vm.also('Landroid/graphics/Typeface;', { [`static create(${S}I)Landroid/graphics/Typeface;`]: (f, n) => at.ev('Landroid/graphics/Typeface;', { face: f && /mono/.test(f) ? 'monospace' : null, bold: !!(n & 1) }), [`static defaultFromStyle(I)Landroid/graphics/Typeface;`]: (n) => at.ev('Landroid/graphics/Typeface;', { bold: !!(n & 1) }) });
  vm.constants('Landroid/graphics/Typeface;', Object.fromEntries([['DEFAULT', {}], ['DEFAULT_BOLD', { bold: true }], ['SANS_SERIF', {}], ['SERIF', { face: 'serif' }], ['MONOSPACE', { face: 'monospace' }]].map(([n, o]) => [n, at.ev('Landroid/graphics/Typeface;', o)])));
  define(TV, { extends: V, fields: textFields, methods: lay2({ [`setText(${CS})V`]: say, 'setText(I)V': change(function (n) { this.text = string(n); }), [`setText(${CS}Landroid/widget/TextView$BufferType;)V`]: say, [`getText()${CS}`]: function () { return this.text; }, [`append(${CS})V`]: change(function (s) { this.text += text(s); }), [`setHint(${CS})V`]: change(function (s) { this.hint = text(s); }), 'setTextColor(I)V': change(function (c) { this.ink = c >>> 0; }), 'setTextSize(F)V': change(function (n) { this.size = (n * dpi) / 160; }), 'setTextSize(IF)V': change(function (u, n) { this.size = n * [1, dpi / 160, dpi / 160, dpi / 72, dpi, dpi / 25.4][u]; }), 'getTextSize()F': function () { return this.size; }, 'setGravity(I)V': change(function (n) { this.gravity = n; }),
    'setTypeface(Landroid/graphics/Typeface;)V': change(function (f) { this.face = f && f.face; this.bold = !!(f && f.bold); }), 'setTypeface(Landroid/graphics/Typeface;I)V': change(function (f, n) { this.face = f && f.face; this.bold = !!(n & 1); }), 'setSingleLine()V': change(function () { this.single = true; }), 'setLines(I)V': change(function (n) { this.maxLines = this.minLines = n; }), 'setMinLines(I)V': change(function (n) { this.minLines = n; }), 'setMaxLines(I)V': change(function (n) { this.maxLines = n; }), 'setWidth(I)V': change(function (n) { this.fixW = n; }), 'setHeight(I)V': change(function (n) { this.fixH = n; }), 'setShadowLayer(FFFI)V': change(function (r, x, y, c) { this.shade = [r, x, y, c >>> 0]; }), 'length()I': function () { return this.text.length; }, 'setMovementMethod(Landroid/text/method/MovementMethod;)V': none, 'setAllCaps(Z)V': change(function (v) { this.caps = !!v; }), 'setInputType(I)V': none, 'setIncludeFontPadding(Z)V': none }) });
  const plate = { w: -1, h: -1, draw(g, x, y, w, h, st) { const i = dp(4), j = dp(6); g.fillStyle = css(look().button); if (st.pressed) g.globalAlpha *= 0.7; g.beginPath(); g.roundRect(x + i, y + j, w - 2 * i, h - 2 * j, dp(2)); g.fill(); } };
  define(W('Button'), { extends: TV, fields: { gravity: 0x11, caps: true, bold: true, clicks: true, min: () => [dp(88), dp(48)], pad: () => [dp(12), dp(10), dp(12), dp(10)], back: () => plate }, methods: ctors });
  const blink = () => (state.look === 'light' ? 0x33000000 : 0x40ffffff);
  const mark = (round) => function (g, x, cy) { const s = dp(18), a = css(this.checked ? look().accent : look().dim), X = x + dp(7), Y = cy - s / 2; g.save(); g.lineWidth = dp(2); g.strokeStyle = g.fillStyle = a; g.beginPath(); if (round) g.arc(X + s / 2, cy, s / 2, 0, 7); else g.roundRect(X, Y, s, s, dp(2)); if (this.checked && !round) { g.fill(); g.strokeStyle = css(look().panel); g.beginPath(); g.moveTo(X + s * 0.2, cy); g.lineTo(X + s * 0.42, cy + s * 0.24); g.lineTo(X + s * 0.82, cy - s * 0.24); } g.stroke(); if (this.checked && round) { g.beginPath(); g.arc(X + s / 2, cy, s / 4, 0, 7); g.fill(); } g.restore(); };
  const flip = function () { this.checked = !this.checked; }, CB = W('CompoundButton'), HEAR = 'Landroid/widget/CompoundButton$OnCheckedChangeListener;', plain = { gravity: 0x10, caps: false, bold: false, min: () => [0, dp(32)], pad: () => [0, 0, 0, 0], back: null };
  define(CB, { extends: W('Button'), fields: { ...plain, changed: null, toggles: () => flip }, methods: { ...ctors, 'isChecked()Z': function () { return this.checked ? 1 : 0; }, 'wait setChecked(Z)V': function* (v) { const was = this.checked; this.checked = !!v; again(); if (was !== this.checked && this.changed) yield* call(this.changed, 'onCheckedChanged', '(Landroid/widget/CompoundButton;Z)V', this, v); }, 'toggle()V': change(flip), [`setOnCheckedChangeListener(${HEAR})V`]: function (l) { this.changed = l; } } });
  for (const [n, round] of [['CheckBox', false], ['RadioButton', true], ['Switch', false], ['ToggleButton', false]]) define(W(n), { extends: CB, fields: { mark: () => mark(round), ...(round && { toggles: () => function () { for (const c of this.parent ? this.parent.children : []) if (c.toggles) c.checked = false; this.checked = true; } }) }, methods: ctors });
  define(W('EditText'), { extends: TV, fields: { edits: true, single: true, size: () => dp(18), clicks: true, min: () => [0, dp(44)], gravity: 0x10, pad: () => [dp(4), dp(10), dp(4), dp(10)], back: () => ({ w: -1, h: -1, draw(g, x, y, w, h) { g.fillStyle = css(look().accent); g.fillRect(x + dp(4), y + h - dp(8), w - dp(8), dp(2)); } }), act: () => function* () { state.focus = this; again(); } }, methods: ctors });
  const FITS = ['matrix', 'xy', 'start', 'center', 'end', 'real', 'crop', 'inside'];
  define(DR, { fields: { id: 0, pic: null }, methods: { 'getIntrinsicWidth()I': function () { return this.pic ? this.pic.w : -1; }, 'getIntrinsicHeight()I': function () { return this.pic ? this.pic.h : -1; } } });
  define(W('ImageView'), { extends: V, fields: { image: null, fits: 'center', shape: false, want: () => function () { return this.image && this.image.w >= 0 ? [this.image.w, this.image.h] : [0, 0]; }, set: () => function (a) { const s = a.src || a.srcCompat; if (s) this.image = drawable(s); if (a.scaleType) this.fits = FITS[is.int(a.scaleType, 3)]; if (a.adjustViewBounds) this.shape = is.bool(a.adjustViewBounds, false); }, paint: () => function (g, w, h) {
    const i = this.image; if (!i) return; const W_ = w - this.pad[0] - this.pad[2], H = h - this.pad[1] - this.pad[3], iw = i.w < 0 ? W_ : i.w, ih = i.h < 0 ? H : i.h, k = { center: Math.min(W_ / iw, H / ih), start: Math.min(W_ / iw, H / ih), end: Math.min(W_ / iw, H / ih), crop: Math.max(W_ / iw, H / ih), inside: Math.min(1, W_ / iw, H / ih) }[this.fits] || 1, [x, y] = this.fits === 'xy' ? [W_, H] : [iw * k, ih * k], side = this.fits === 'start' || this.fits === 'matrix' ? 0 : this.fits === 'end' ? 1 : 0.5;
    i.draw(g, this.pad[0] + (W_ - x) * side, this.pad[1] + (H - y) * side, x, y, states(this)); } }, methods: { ...ctors, 'setImageResource(I)V': change(function (n) { this.image = n ? byId(n) : null; }), [`setImageDrawable(${DR})V`]: change(function (d) { this.image = d && d.pic; }), 'setImageBitmap(Landroid/graphics/Bitmap;)V': change(function (b) { this.image = b && { w: b.canvas.width, h: b.canvas.height, draw: (g, x, y, w, h) => g.drawImage(b.canvas, x, y, w, h) }; }), 'setAdjustViewBounds(Z)V': change(function (v) { this.shape = !!v; }), [`setScaleType(${W('ImageView$ScaleType')})V`]: change(function (s) { this.fits = FITS[s.place]; }) } });
  at.enumOf(W('ImageView$ScaleType'), ['MATRIX', 'FIT_XY', 'FIT_START', 'FIT_CENTER', 'FIT_END', 'CENTER', 'CENTER_CROP', 'CENTER_INSIDE']);
  vm.also(V, { ...Object.fromEntries(['OnSystemUiVisibilityChange', 'OnApplyWindowInsets', 'OnLayoutChange', 'OnGenericMotion', 'OnHover'].map((n) => [`set${n}Listener(Landroid/view/View$${n}Listener;)V`, none])), 'getSystemUiVisibility()I': zero, 'getLocalVisibleRect(Landroid/graphics/Rect;)Z': function (r) { Object.assign(r, { left: 0, top: 0, right: this.mw, bottom: this.mh }); return this.mw > 0; } }); vm.also(TV, { 'getLineHeight()I': function () { return Math.round(this.size * STEP); }, 'getLineCount()I': function () { return lines(this, this.mw - this.pad[0] - this.pad[2]).length; } });
  define(W('ImageButton'), { extends: W('ImageView'), fields: { clicks: true, back: () => plate, pad: () => [dp(12), dp(10), dp(12), dp(10)] }, methods: ctors });
  for (const n of ['Space', 'ProgressBar', 'SeekBar']) define(W(n), { extends: V, methods: ctors });

  // ---- a layout made of its file ----
  const nameOf = (n) => (n.includes('.') ? `L${n.replace(/\./g, '/')};` : n === 'View' || n === 'SurfaceView' || n === 'TextureView' || n === 'ViewStub' ? `Landroid/view/${n};` : W(n));
  const inflated = (n, context, up = null) => {
    if (n.name === 'include') { const v = inflated(tree(host.read('/' + is.ref(n.attrs.layout).text)), context, up); if (n.attrs.layout_width) v.lp = lay(n.attrs); if (n.attrs.id) v.id = n.attrs.id.data | 0; return v; }
    const as = create(find(AS)), cls = n.name === 'view' ? `L${is.text(n.attrs.class).replace(/\./g, '/')};` : nameOf(n.name); as.attrs = n.attrs;
    const v = create(find(cls), `(${C}${AS})V`, context, as); v.context = context; v.lp = lay(styled(n.attrs));
    for (const c of n.children) { if (c.name === 'requestFocus') continue; if (c.name === 'merge') continue; const k = inflated(c, context, v); k.parent = v; v.children.push(k); }
    return v;
  };
  const inflate = (n, context) => { const r = is.ref({ type: T.REFERENCE, data: n }); if (!r || !r.text) throw vm.raise('Landroid/content/res/Resources$NotFoundException;', `Resource ID #0x${(n >>> 0).toString(16)}`); return inflated(tree(host.read('/' + r.text)), context); };
  const LI = 'Landroid/view/LayoutInflater;';
  define(LI, { fields: { context: null }, methods: { [`static from(${C})${LI}`]: (c) => at.ev(LI, { context: c }), [`inflate(I${VG})${V}`]: function (n, up) { const v = inflate(n, this.context || stack.at(-1)); if (up) { put.call(up, v); return up; } return v; }, [`inflate(I${VG}Z)${V}`]: function (n, up, add) { const v = inflate(n, this.context || stack.at(-1)); if (up && add) { put.call(up, v); return up; } return v; } } });

  /** Each item of a menu's file, by its attributes. */
  const menu = (n, each) => (function go(e) { for (const c of e.children) { if (c.name === 'item') each(c.attrs); else go(c); } })(tree(host.read('/' + is.ref({ type: T.REFERENCE, data: n }).text)));

  // ---- dialogs ----
  const D = A('Dialog'), AD = A('AlertDialog'), B = A('AlertDialog$Builder'), DI = 'Landroid/content/DialogInterface;', ON = 'Landroid/content/DialogInterface$OnClickListener;', GONE_ = 'Landroid/content/DialogInterface$OnDismissListener;', CANCEL = 'Landroid/content/DialogInterface$OnCancelListener;';
  for (const n of ['Landroid/content/DialogInterface;', ON, GONE_, CANCEL, HEAR, 'Landroid/view/ViewParent;', 'Landroid/text/method/MovementMethod;', 'Landroid/view/View$OnLongClickListener;', 'Landroid/view/View$OnFocusChangeListener;', 'Landroid/preference/Preference$OnPreferenceClickListener;', 'Landroid/preference/Preference$OnPreferenceChangeListener;', 'Landroid/content/SharedPreferences$OnSharedPreferenceChangeListener;']) define(n).access = 0x200;
  const show = (d) => { if (!dialogs.length) at.focus(false); if (!dialogs.includes(d)) dialogs.push(d); again(); };
  /** Off the screen at once; its listeners hear of it in turn, as Android's do. */
  const hide = (d, cancelled = false) => { const i = dialogs.indexOf(d); if (i < 0) return; dialogs.splice(i, 1); state.focus = null; again(); if (!dialogs.length) at.focus(true); if (cancelled && d.cancelled) post(() => call(d.cancelled, 'onCancel', `(${DI})V`, d)); if (d.gone) post(() => call(d.gone, 'onDismiss', `(${DI})V`, d)); };
  const col = (props, ...c) => mk(W('LinearLayout'), { vertical: true, lp: params({ w: MATCH }), ...props }, ...c), row = (props, ...c) => mk(W('LinearLayout'), { lp: params({ w: MATCH }), ...props }, ...c);
  const words_ = (t, o = {}) => mk(TV, { text: t, size: dp(16), ...o });
  const press = (t, act) => mk(W('Button'), { text: t, ink: look().accent, back: null, act, min: [dp(64), dp(48)], size: dp(14), pad: [dp(8), 0, dp(8), 0] });
  /** A dialog's panel: its title, its message or view, its choices, its buttons. */
  const build = (d) => {
    const parts = [], edge = dp(24); if (d.title) parts.push(words_(d.title, { size: dp(20), bold: true, pad: [edge, dp(18), edge, dp(4)] }));
    const body = []; if (d.message) body.push(words_(d.message, { ink: look().dim, pad: [edge, dp(d.title ? 12 : 20), edge, dp(8)], lp: params({ w: MATCH }) })); if (d.view) body.push(d.view);
    (d.items || []).forEach((t, i) => body.push(mk(W(d.pick === undefined ? 'TextView' : 'RadioButton'), { text: t, size: dp(16), checked: d.pick === i, gravity: 0x10, min: [0, dp(48)], pad: [edge - (d.pick === undefined ? 0 : dp(7)), 0, edge, 0], lp: params({ w: MATCH }), toggles: null, act: function* () { if (d.pick === undefined) hide(d); else d.pick = i; if (d.chose) yield* d.chose(i); } })));
    if (body.length) parts.push(mk(W('ScrollView'), { lp: params({ w: MATCH, weight: 1 }) }, col({}, ...body)));
    const buttons = [[-3, d.neutral], [-2, d.negative], [-1, d.positive]].filter(([, b]) => b);
    if (buttons.length) parts.push(row({ gravity: 5, pad: [dp(8), dp(8), dp(8), dp(4)] }, ...buttons.map(([which, [t, l]]) => press(t, function* () { if (typeof l === 'function') yield* l(); else if (l) yield* call(l, 'onClick', `(${DI}I)V`, d, which); hide(d); }))));
    return col({ back: { w: -1, h: -1, draw(g, x, y, w, h) { g.save(); g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = dp(16); g.shadowOffsetY = dp(6); g.fillStyle = css(look().panel); g.beginPath(); g.roundRect(x, y, w, h, dp(2)); g.fill(); g.restore(); } } }, ...parts);
  };
  define(D, { implements: [DI], fields: { context: null, title: '', message: '', view: null, items: null, pick: undefined, chose: null, positive: null, negative: null, neutral: null, can: true, gone: null, cancelled: null, made: null }, methods: { [`<init>(${C})V`]: function (c) { this.context = c; }, [`<init>(${C}I)V`]: function (c) { this.context = c; }, 'setContentView(I)V': function (n) { this.view = inflate(n, this.context); }, [`setContentView(${V})V`]: function (v) { this.view = v; }, [`setTitle(${CS})V`]: function (t) { this.title = text(t); }, 'setTitle(I)V': function (n) { this.title = string(n); }, 'requestWindowFeature(I)Z': one,
    [`findViewById(I)${V}`]: function (n) { return byNumber(this.view, n); }, 'show()V': function () { show(this); }, 'dismiss()V': function () { return hide(this); }, 'cancel()V': function () { return hide(this, true); }, 'hide()V': function () { return hide(this); }, 'isShowing()Z': function () { return dialogs.includes(this) ? 1 : 0; }, 'setCancelable(Z)V': function (v) { this.can = !!v; }, 'setCanceledOnTouchOutside(Z)V': none, [`setOnDismissListener(${GONE_})V`]: function (l) { this.gone = l; }, [`setOnCancelListener(${CANCEL})V`]: function (l) { this.cancelled = l; } } });
  define(AD, { extends: D, methods: { [`setMessage(${CS})V`]: function (t) { this.message = text(t); this.made = null; } } });
  const by = (f) => function (...a) { f(this.d, ...a); return this; }, build_ = { [`<init>(${C})V`]: function (c) { this.d = create(find(AD), `(${C})V`, c); }, [`<init>(${C}I)V`]: function (c) { this.d = create(find(AD), `(${C})V`, c); }, [`create()${AD}`]: function () { return this.d; }, [`show()${AD}`]: function () { show(this.d); return this.d; }, [`setCancelable(Z)${B}`]: by((d, v) => { d.can = !!v; }), [`setView(${V})${B}`]: by((d, v) => { d.view = v; }), [`setIcon(I)${B}`]: by(none), [`setOnCancelListener(${CANCEL})${B}`]: by((d, l) => { d.cancelled = l; }), [`setOnDismissListener(${GONE_})${B}`]: by((d, l) => { d.gone = l; }) };
  for (const [n, f] of [['Title', 'title'], ['Message', 'message']]) { build_[`set${n}(${CS})${B}`] = by((d, t) => { d[f] = text(t); }); build_[`set${n}(I)${B}`] = by((d, t) => { d[f] = string(t); }); }
  for (const [n, f] of [['Positive', 'positive'], ['Negative', 'negative'], ['Neutral', 'neutral']]) { build_[`set${n}Button(${CS}${ON})${B}`] = by((d, t, l) => { d[f] = [text(t), l]; }); build_[`set${n}Button(I${ON})${B}`] = by((d, t, l) => { d[f] = [string(t), l]; }); }
  const chosen = (d, l) => (l ? function* (i) { yield* call(l, 'onClick', `(${DI}I)V`, d, i); } : null), array = (n) => { const e = res.find(n >>> 0); return e && e.bag ? [...e.bag.values()].map((v) => is.text(v)) : []; };
  build_[`setItems([${CS}${ON})${B}`] = by((d, a, l) => { d.items = [...a].map(text); d.chose = chosen(d, l); }); build_[`setItems(I${ON})${B}`] = by((d, n, l) => { d.items = array(n); d.chose = chosen(d, l); });
  build_[`setSingleChoiceItems([${CS}I${ON})${B}`] = by((d, a, i, l) => { d.items = [...a].map(text); d.pick = i; d.chose = chosen(d, l); }); build_[`setSingleChoiceItems(II${ON})${B}`] = by((d, n, i, l) => { d.items = array(n); d.pick = i; d.chose = chosen(d, l); });
  define(B, { fields: { d: null }, methods: build_ });
  define(W('Toast'), { fields: { s: '' }, methods: { [`static makeText(${C}${CS}I)${W('Toast')}`]: (c, s) => at.ev(W('Toast'), { s: text(s) }), [`static makeText(${C}II)${W('Toast')}`]: (c, n) => at.ev(W('Toast'), { s: string(n) }), 'show()V': function () { state.toast = [this.s, lx.mono() + 2.5]; again(); post(again, lx.mono() + 2.6); }, 'setGravity(III)V': none, 'cancel()V': () => { state.toast = null; again(); } } });

  // ---- android.preference: a list of settings, kept in the application's own ----
  const PR = P('Preference'), PS = P('PreferenceScreen'), PA = P('PreferenceActivity'), OPC = 'Landroid/preference/Preference$OnPreferenceClickListener;', OCH = 'Landroid/preference/Preference$OnPreferenceChangeListener;', kept = () => at.prefsOf('');
  const prefInit = function (c, as) { this.context = c; const a = as ? as.attrs : {}; this.key = a.key ? is.text(a.key) : null; this.title = is.text(a.title); this.summary = is.text(a.summary); this.dialog = is.text(a.dialogTitle, this.title); this.default = a.defaultValue ? is.ref(a.defaultValue) : null; this.needs = a.dependency ? is.text(a.dependency) : null; this.on = is.bool(a.enabled, true); if (a.entries) this.names = array(a.entries.data); if (a.entryValues) this.values = array(a.entryValues.data); };
  const setPref = function* (p, v) { if (p.heard && !(yield* call(p.heard, 'onPreferenceChange', `(${PR}Ljava/lang/Object;)Z`, p, typeof v === 'number' ? at.box(v) : v))) return; kept().map.set(p.key, v); again(); at.told(kept(), p.key); };
  define(PR, { fields: { context: null, key: null, title: '', summary: '', dialog: '', default: null, needs: null, on: true, names: () => [], values: () => [], click: null, heard: null, kids: () => [], tap: null }, methods: { [`<init>(${C})V`]: prefInit, [`<init>(${C}${AS})V`]: prefInit, [`getContext()${C}`]: function () { return this.context; }, [`getKey()${S}`]: function () { return this.key; }, [`setOnPreferenceClickListener(${OPC})V`]: function (l) { this.click = l; }, [`setOnPreferenceChangeListener(${OCH})V`]: function (l) { this.heard = l; }, [`setSummary(${CS})V`]: change(function (t) { this.summary = text(t); }), 'setSummary(I)V': change(function (n) { this.summary = string(n); }), [`setTitle(${CS})V`]: change(function (t) { this.title = text(t); }), 'setEnabled(Z)V': change(function (v) { this.on = !!v; }), [`onBindView(${V})V`]: none, 'onClick()V': none } });
  const pctor = { [`<init>(${C})V`]: prefInit, [`<init>(${C}${AS})V`]: prefInit }, seek = (p, k) => { if (p.key === k) return p; for (const c of p.kids) { const f = seek(c, k); if (f) return f; } return null; };
  define(P('PreferenceGroup'), { extends: PR, methods: { ...pctor, [`findPreference(${CS})${PR}`]: function (k) { return seek(this, text(k)); }, [`addPreference(${PR})Z`]: function (p) { this.kids.push(p); again(); return 1; }, [`removePreference(${PR})Z`]: function (p) { const i = this.kids.indexOf(p); if (i >= 0) this.kids.splice(i, 1); again(); return i >= 0 ? 1 : 0; }, 'getPreferenceCount()I': function () { return this.kids.length; }, [`getPreference(I)${PR}`]: function (i) { return this.kids[i]; } } });
  define(PS, { extends: P('PreferenceGroup'), methods: pctor }); define(P('PreferenceCategory'), { extends: P('PreferenceGroup'), methods: pctor });
  define(P('CheckBoxPreference'), { extends: PR, fields: { tap: () => function* () { yield* setPref(this, kept().map.get(this.key) ? 0 : 1); } }, methods: { ...pctor, 'isChecked()Z': function () { return kept().map.get(this.key) ? 1 : 0; }, 'setChecked(Z)V': function (v) { kept().map.set(this.key, v); again(); } } }); define(P('SwitchPreference'), { extends: P('CheckBoxPreference'), methods: pctor });
  const ask = (p, o) => { const d = create(find(AD), `(${C})V`, p.context); Object.assign(d, { title: p.dialog, negative: ['Cancel', null], ...o }); show(d); return d; };
  define(P('DialogPreference'), { extends: PR, methods: pctor });
  define(P('ListPreference'), { extends: P('DialogPreference'), fields: { tap: () => function* () { const p = this, d = ask(p, { items: p.names, pick: p.values.indexOf(kept().map.get(p.key)), chose: function* (i) { hide(d); yield* setPref(p, p.values[i]); } }); } }, methods: { ...pctor, [`getValue()${S}`]: function () { return kept().map.get(this.key) ?? null; }, [`getEntries()[${CS}`]: function () { return cs(this.names); }, [`getEntryValues()[${CS}`]: function () { return cs(this.values); }, [`getEntry()${CS}`]: function () { return this.names[this.values.indexOf(kept().map.get(this.key))] ?? null; }, [`setValue(${S})V`]: function (v) { kept().map.set(this.key, v); again(); } } });
  define(P('EditTextPreference'), { extends: P('DialogPreference'), fields: { tap: () => function* () { const p = this, e = mk(W('EditText'), { text: String(kept().map.get(p.key) ?? ''), lp: params({ w: MATCH, m: [dp(20), dp(8), dp(20), dp(8)] }) }); state.focus = e; ask(p, { view: e, positive: ['OK', function* () { yield* setPref(p, e.text); }] }); state.focus = e; } }, methods: { ...pctor, [`getText()${S}`]: function () { return kept().map.get(this.key) ?? null; } } });
  define(P('RingtonePreference'), { extends: PR, methods: pctor });
  const cs = (l) => { const a = [...l]; a.desc = `[${CS}`; return a; };
  const kindOf = (n) => (n.includes('.') ? `L${n.replace(/\./g, '/')};` : P(n));
  const settings = (n, c) => { const as = create(find(AS)); as.attrs = n.attrs; const p = create(find(kindOf(n.name)), `(${C}${AS})V`, c, as); for (const k of n.children) if (k.name !== 'intent' && k.name !== 'extra') p.kids.push(settings(k, c)); if (p.key && p.default && !kept().map.has(p.key)) kept().map.set(p.key, p.default.type === T.BOOL ? (p.default.data ? 1 : 0) : is.text(p.default)); return p; };
  /** The list's rows, made again at each change. */
  const list = (a) => {
    const rows = []; const add = (p) => {
      for (const q of p.kids) {
        if (q.kids.length || isA(q, P('PreferenceCategory'))) { rows.push(words_(q.title, { size: dp(14), bold: true, ink: look().accent, pad: [dp(16), dp(16), dp(16), dp(8)] })); add(q); continue; }
        const on = q.on && (!q.needs || !!kept().map.get(q.needs)), box = isA(q, P('CheckBoxPreference')), words = col({ lp: params({ w: 0, weight: 1 }) }, words_(q.title, { on }), ...(q.summary ? [words_(q.summary, { size: dp(14), ink: look().dim, on })] : []));
        rows.push(row({ gravity: 0x10, pad: [dp(16), dp(14), dp(8), dp(14)], on, act: on ? function* () { if (q.tap) yield* q.tap(); if (q.click) yield* call(q.click, 'onPreferenceClick', `(${PR})Z`, q); } : null, clicks: true }, words, ...(box ? [mk(W('CheckBox'), { checked: !!kept().map.get(q.key), toggles: null, clicks: false, on, lp: params({ w: dp(40) }) })] : [])));
      }
    };
    add(a.prefs); const sv = mk(W('ScrollView'), { lp: params({ w: MATCH, h: 0, weight: 1 }), scroll: a.scrolled || 0 }, col({}, ...rows)); sv.keep = (y) => { a.scrolled = y; };
    return col({ lp: params({ w: MATCH, h: MATCH }) }, words_(at.labelOf(a), { size: dp(20), bold: true, ink: 0xffffffff, back: colour(look().bar), min: [0, dp(56)], gravity: 0x10, pad: [dp(16), 0, dp(16), 0], lp: params({ w: MATCH }) }), sv);
  };
  const from = function (n) { this.prefs = settings(tree(host.read('/' + is.ref({ type: T.REFERENCE, data: n }).text)), this); again(); };
  define(PA, { extends: A('Activity'), fields: { prefs: null, scrolled: 0 }, methods: { '<init>()V': none, 'addPreferencesFromResource(I)V': from, [`getPreferenceScreen()${PS}`]: function () { return this.prefs; }, [`findPreference(${CS})${PR}`]: function (k) { return this.prefs && seek(this.prefs, text(k)); }, [`getPreferenceManager()${P('PreferenceManager')}`]: () => at.only(P('PreferenceManager')) } });

  const rows = lists(vm, { ...at, inflate, ctors, mk, is, relay, dp, strings: (n) => { const a = array(n); a.desc = `[${CS}`; return a; }, look: () => css(look().line), dialog: (c, items, pick, chose) => { const d = create(find(AD), `(${C})V`, c); Object.assign(d, { items, pick, chose: function* (i) { hide(d); yield* chose(i); } }); show(d); } });

  // ---- drawing ----
  const look = () => LOOK[state.look], states = (v) => ({ enabled: v.on, pressed: v.pressed, checked: !!v.checked, selected: v.chosen, focused: state.focus === v });
  const overridden = (v, name, sig, base) => vm.vt(v)[id(name, sig)] !== find(base).proto[id(name, sig)];
  /** The least a view is, from its background and its minimum: before it is measured. */
  const ready = (v) => { v.own = v.context && overridden(v, 'onMeasure', '(II)V', V) ? (wm, ws, hm, hs) => { now(v, 'onMeasure', '(II)V', word(wm, ws), word(hm, hs)); } : null; const b = v.back; v.least = [Math.max(v.min[0], b ? b.w : 0), Math.max(v.min[1], b ? b.h : 0)]; for (const c of v.children) if (c.visible !== GONE) ready(c); };
  let live = new Set();
  function* paint(v, g) {
    if (v.visible) return; if (v.gl) { g.clearRect(v.l, v.t, v.mw, v.mh); if (v.mw >= state.width && v.mh >= state.height) state.over = false; return; }
    if (v.back || v.paint) state.over = true; g.save(); g.translate(v.l, v.t); if (v.alpha !== 1) g.globalAlpha *= v.alpha;
    if (v.turn) { g.translate(v.mw / 2, v.mh / 2); g.rotate((v.turn * Math.PI) / 180); g.translate(-v.mw / 2, -v.mh / 2); }
    if (v.back) { g.save(); v.back.draw(g, 0, 0, v.mw, v.mh, states(v)); g.restore(); }
    if (v.pressed && (!v.back || v.act)) { g.fillStyle = css(blink()); g.fillRect(0, 0, v.mw, v.mh); }
    g.beginPath(); g.rect(0, 0, v.mw, v.mh); g.clip(); if (v.surface) { state.over = true; live.add(v); const c = v.holder && v.holder.canvas; g.fillStyle = '#000'; g.fillRect(0, 0, v.mw, v.mh); if (c) g.drawImage(c, 0, 0); at.surface.sized(v, v.mw, v.mh); }
    if (v.paint) { g.save(); v.paint(g, v.mw, v.mh); g.restore(); } if (at.canvasOf && overridden(v, 'onDraw', `(${CANVAS})V`, V)) { const c = at.canvasOf(g, v.mw, v.mh); yield* call(v, 'onDraw', `(${CANVAS})V`, c); while (c.kept.length) { c.kept.pop(); g.restore(); } }
    if (v.kind === 'scroll') g.translate(0, -v.scroll); for (const c of v.children) yield* paint(c, g); g.restore();
  }
  function* lay_(v, w, h, exact) {
    for (const c of walk(v)) if (c.stale) yield* rows.fill(c, c.mw || w[1]); ready(v); measure(v, w[0], w[1], h[0], h[1]);
    let more = false; for (const c of walk(v)) if (rows.wide(c)) { c.stale = more = true; yield* rows.fill(c, c.mw); } if (more) { ready(v); measure(v, w[0], w[1], h[0], h[1]); }
    if (exact) { v.l = v.t = 0; } for (const c of walk(v)) { if (c.kind !== 'view' && c.context && overridden(c, 'onLayout', '(ZIIII)V', V)) yield* call(c, 'onLayout', '(ZIIII)V', 1, c.l, c.t, c.l + c.mw, c.t + c.mh); if (c.kind === 'scroll') { c.scroll = Math.max(0, Math.min(c.scroll, (c.inner || 0) - c.mh)); } const was = c.box; if (!was || was[0] !== c.mw || was[1] !== c.mh) { c.box = [c.mw, c.mh]; if (c.context && overridden(c, 'onSizeChanged', '(IIII)V', V)) yield* call(c, 'onSizeChanged', '(IIII)V', c.mw, c.mh, was ? was[0] : 0, was ? was[1] : 0); } } }
  const top = () => { const a = stack.at(-1); return a && (a.prefs ? a.made || null : a.content); };
  return {
    inflate, menu, string, byNumber, dialogs, show, hide, is, byId, again, drawable,
    get dirty() { return dirty; }, build: apply, params,
    /** The screen drawn again: the activity's views, then its dialogs over a shade. */
    *draw() {
      dirty = false; state.over = false; const g = g0(), a = stack.at(-1), { width: w, height: h } = state; if (!a) return; state.look = at.lookOf(a);
      const were = live; live = new Set(); if (a.prefs) { a.made = list(a); }
      g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = css(look().back); g.fillRect(0, 0, w, h); const v = top();
      if (v) { yield* lay_(v, [EXACT, w], [EXACT, h], true); yield* paint(v, g); }
      for (const o of were) if (!live.has(o)) at.surface.lost(o);
      if (dialogs.length) state.over = true;
      for (const d of dialogs) { state.look = at.lookOf(a); d.made = d.made && d.pick === d.drawn ? d.made : build(d); d.drawn = d.pick; g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(0, 0, w, h); const b = d.made, W_ = Math.min(w - dp(32), dp(400)); yield* lay_(b, [EXACT, W_], [2, h - dp(48)], true); b.l = (w - b.mw) >> 1; b.t = (h - b.mh) >> 1; yield* paint(b, g); }
      if (state.toast && state.toast[1] > lx.mono()) { state.over = true; g.font = `${dp(14)}px ${FACE}`; const n = g.measureText(state.toast[0]).width + dp(48); g.fillStyle = 'rgba(50,50,50,.93)'; g.beginPath(); g.roundRect((w - n) / 2, h - dp(104), n, dp(40), dp(20)); g.fill(); g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(state.toast[0], (w - n) / 2 + dp(24), h - dp(84)); }
    },
    /** A finger: to the first of the views under it that takes it, the front ones first, then to that one until it lifts. */
    touch: (() => {
      let held = null, from = 0, slid = false; const path = (v, x, y, out) => { if (v.visible) return out; for (const c of [...v.children].reverse()) { const X = x - c.l, Y = y - c.t + (v.kind === 'scroll' ? v.scroll : 0); if (X >= 0 && Y >= 0 && X < c.mw && Y < c.mh && !c.visible) path(c, X, Y, out); } out.push({ v, x, y }); return out; };
      return function* (action, x, y, e) {
        const d = dialogs.at(-1), v = d ? d.made : top(); if (!v) return false; const r = path(v, x - v.l, y - v.t, []);
        if (action === 0) {
          held = null; slid = false; from = y; if (d && (x < v.l || y < v.t || x >= v.l + v.mw || y >= v.t + v.mh)) { if (d.can) hide(d, true); return true; }
          const sv = r.find((i) => i.v.kind === 'scroll');
          for (const i of r) {
            const own = { ox: x - i.x, oy: y - i.y, v: i.v, scroll: sv && sv.v, at: sv ? sv.v.scroll : 0 }; e.x = i.x; e.y = i.y;
            if (i.v.touch && (yield* call(i.v.touch, 'onTouch', `(${V}${ME})Z`, i.v, e))) { held = { ...own, by: 'touch' }; return true; }
            if (i.v.on && (yield* call(i.v, 'onTouchEvent', `(${ME})Z`, e))) { held = { ...own, by: 'own' }; return true; }
            if (clickable(i.v)) { held = { ...own, by: 'click' }; if (i.v.on) { i.v.pressed = true; again(); } return true; }
          }
          if (sv) held = { v: sv.v, scroll: sv.v, at: sv.v.scroll, by: 'scroll', ox: 0, oy: 0 }; return !!held || !!d;
        }
        const h = held; if (!h) return !!d; e.x = x - h.ox; e.y = y - h.oy; if (action === 1) held = null;
        if (h.by === 'touch') { yield* call(h.v.touch, 'onTouch', `(${V}${ME})Z`, h.v, e); return true; } if (h.by === 'own') { yield* call(h.v, 'onTouchEvent', `(${ME})Z`, e); return true; }
        if (h.scroll && action === 2 && (slid || Math.abs(y - from) > dp(8))) { slid = true; h.v.pressed = false; h.scroll.scroll = Math.max(0, Math.min((h.scroll.inner || 0) - h.scroll.mh, h.at + from - y)); if (h.scroll.keep) h.scroll.keep(h.scroll.scroll); again(); }
        if (action === 1) { const was = h.v.pressed; h.v.pressed = false; again(); if (was && !slid && e.x >= 0 && e.y >= 0 && e.x < h.v.mw && e.y < h.v.mh) yield* click(h.v); }
        return true;
      };
    })(),
    /** A key for the text being written, or Back for a dialog; true when it was taken. */
    *key(down, code, letter) {
      const f = state.focus; if (f && down && (letter || code === 67)) { f.text = code === 67 ? f.text.slice(0, -1) : f.text + letter; again(); return true; }
      const d = dialogs.at(-1); if (!d) return false; if (down && code === 4 && d.can) hide(d, true); if (down && code === 66 && d.positive) { const l = d.positive[1]; if (typeof l === 'function') yield* l(); else if (l) yield* call(l, 'onClick', `(${DI}I)V`, d, -1); hide(d); } return true;
    },
  };
}

const RULES = { 0: 'leftOf', 1: 'rightOf', 2: 'above', 3: 'below', 5: 'alignLeft', 6: 'alignTop', 7: 'alignRight', 8: 'alignBottom', 9: 'alignParentLeft', 10: 'alignParentTop', 11: 'alignParentRight', 12: 'alignParentBottom', 13: 'centerInParent', 14: 'centerHorizontal', 15: 'centerVertical', 16: 'leftOf', 17: 'rightOf', 18: 'alignLeft', 19: 'alignRight', 20: 'alignParentLeft', 21: 'alignParentRight' };
/** The system's attributes a style names by number (android.R.attr). */
const ATTR = { 0x95: 'textSize', 0x97: 'textStyle', 0x98: 'textColor', 0xaf: 'gravity', 0xd4: 'background', 0xd5: 'padding', 0xd6: 'paddingLeft', 0xd7: 'paddingTop', 0xd8: 'paddingRight', 0xd9: 'paddingBottom', 0xf4: 'layout_width', 0xf5: 'layout_height', 0xf6: 'layout_margin', 0xf7: 'layout_marginLeft', 0xf8: 'layout_marginTop', 0xf9: 'layout_marginRight', 0xfa: 'layout_marginBottom', 0xb3: 'layout_gravity', 0x181: 'layout_weight', 0x13f: 'minWidth', 0x140: 'minHeight', 0x14f: 'text' };
