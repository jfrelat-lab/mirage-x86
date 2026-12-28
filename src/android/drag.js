// drag.js — a view carried by the finger (View.startDragAndDrop): its shadow follows the finger over the screen, and the
// views that said they were interested hear where it is and where it falls.
const V = 'Landroid/view/View;', DE = 'Landroid/view/DragEvent;', DB = 'Landroid/view/View$DragShadowBuilder;', CD = 'Landroid/content/ClipData;', DL = 'Landroid/view/View$OnDragListener;', CV = 'Landroid/graphics/Canvas;', PT = 'Landroid/graphics/Point;', O = 'Ljava/lang/Object;', EV = `(${DE})Z`;
const STARTED = 1, LOCATION = 2, DROP = 3, ENDED = 4, ENTERED = 5, EXITED = 6, OPAQUE = 0x200, FAINT = Math.SQRT1_2;
export const DRAG_INTERFACES = ['android.view.View$OnDragListener'];

/** `kit`: { state, call, post, again, ev, canvasOf, inside(view, x, y), roots(): the views on the screen, the front one last }. */
export function dragging(vm, { state, call, post, again, ev, canvasOf, inside, roots }) {
  const { define, also, constants } = vm, none = () => {}, get = (k) => function () { return this[k]; };
  define(DE, { fields: { action: 0, x: 0, y: 0, local: null, clip: null, done: false }, methods: { 'getAction()I': get('action'), 'getX()F': get('x'), 'getY()F': get('y'), [`getLocalState()${O}`]: get('local'), [`getClipData()${CD}`]: function () { return this.action === DROP ? this.clip : null; }, 'getClipDescription()Landroid/content/ClipDescription;': function () { return this.clip && vm.call(this.clip, 'getDescription', '()Landroid/content/ClipDescription;'); }, 'getResult()Z': get('done') } });
  constants(DE, { ACTION_DRAG_STARTED: STARTED, ACTION_DRAG_LOCATION: LOCATION, ACTION_DROP: DROP, ACTION_DRAG_ENDED: ENDED, ACTION_DRAG_ENTERED: ENTERED, ACTION_DRAG_EXITED: EXITED });
  define(DB, { fields: { v: null }, methods: { '<init>()V': none, [`<init>(${V})V`]: function (v) { this.v = v; }, [`getView()${V}`]: get('v'), [`onProvideShadowMetrics(${PT}${PT})V`]: function (size, at) { if (!this.v) return; Object.assign(size, { x: this.v.mw, y: this.v.mh }); Object.assign(at, { x: this.v.mw >> 1, y: this.v.mh >> 1 }); }, [`wait onDrawShadow(${CV})V`]: function* (c) { if (this.v) yield* call(this.v, 'draw', `(${CV})V`, c); } } });

  const all = function* (v) { yield v; for (const c of v.children || []) if (!c.visible) yield* all(c); };
  const tell = function* (d, v, action, x = 0, y = 0) { return yield* call(v, 'dispatchDragEvent', EV, ev(DE, { action, x, y, local: d.local, clip: d.clip, done: d.done })); };
  /** The deepest of the views interested under a point of the parent's own pixels, the front ones first: [view, x, y]. */
  const under = (d, v, X, Y) => { const [x, y] = inside(v, X, Y); if (x < 0 || y < 0 || x >= v.mw || y >= v.mh) return null; for (const c of [...(v.children || [])].reverse()) { if (c.visible) continue; const f = under(d, c, x + v.rx, y + v.ry + (v.kind === 'scroll' ? v.scroll : 0)); if (f) return f; } return d.heard.has(v) ? [v, x, y] : null; };
  const over = (d) => under(d, roots().at(-1), d.x, d.y);

  const start = function* (clip, shadow, local, flags) {
    if (state.drag) return 0;
    const size = ev(PT), at = ev(PT); yield* call(shadow, 'onProvideShadowMetrics', `(${PT}${PT})V`, size, at); if (size.x < 0 || size.y < 0 || at.x < 0 || at.y < 0) throw vm.raise('Ljava/lang/IllegalStateException;', 'Drag shadow dimensions must not be negative');
    const c = state.make(Math.max(1, size.x), Math.max(1, size.y)); yield* call(shadow, 'onDrawShadow', `(${CV})V`, canvasOf(c.getContext('2d'), c.width, c.height));
    const d = (state.drag = { clip, local, c, at, faint: flags & OPAQUE ? 1 : FAINT, heard: new Set(), on: null, done: false, x: state.finger[0], y: state.finger[1] });
    post(function* () { for (const v of [...all(roots().at(-1))].reverse()) if (yield* tell(d, v, STARTED, d.x, d.y)) d.heard.add(v); again(); }); again(); return 1;
  };
  also(V, { [`wait startDragAndDrop(${CD}${DB}${O}I)Z`]: start, [`wait startDrag(${CD}${DB}${O}I)Z`]: start, 'cancelDragAndDrop()V': function () { const d = state.drag; if (d) post(() => end(d)); }, [`updateDragShadow(${DB})V`]: none, [`setOnDragListener(${DL})V`]: function (l) { this.dragged = l; }, [`onDragEvent${EV}`]: () => 0,
    [`wait dispatchDragEvent${EV}`]: function* (e) { if (this.dragged && this.on && (yield* call(this.dragged, 'onDrag', `(${V}${DE})Z`, this, e))) return 1; return yield* call(this, 'onDragEvent', EV, e); } });
  function* end(d) { if (state.drag !== d) return; state.drag = null; again(); for (const v of d.heard) yield* tell(d, v, ENDED); }

  return {
    /** The finger while something is carried: 1 up, 2 moved, 3 taken away. */
    *moved(action, x, y) {
      const d = state.drag; Object.assign(d, { x, y }); again(); const f = action === 3 ? null : over(d), v = f && f[0];
      if (v !== d.on) { const was = d.on; d.on = v; if (was) yield* tell(d, was, EXITED); if (v) yield* tell(d, v, ENTERED); }
      if (action === 2) { if (f) yield* tell(d, v, LOCATION, f[1], f[2]); return; }
      if (f) d.done = !!(yield* tell(d, v, DROP, f[1], f[2])); yield* end(d);
    },
    draw(g) { const d = state.drag; if (!d) return; g.save(); g.globalAlpha = d.faint; g.drawImage(d.c, d.x - d.at.x, d.y - d.at.y); g.restore(); },
  };
}
