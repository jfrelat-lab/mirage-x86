// insets.js — android.view.WindowInsets: what the system's bars take of the window. This phone's take nothing, but a group
// says it to its views with its own bar added (AppCompat's), and each view may listen, or keep out of it by its padding.
const V = 'Landroid/view/View;', VG = 'Landroid/view/ViewGroup;', WI = 'Landroid/view/WindowInsets;', RC = 'Landroid/graphics/Rect;', IL = 'Landroid/view/View$OnApplyWindowInsetsListener;', O = 'Ljava/lang/Object;', SIG = `(${WI})${WI}`;

/** `kit`: { ev, call, post }. Returns { told(roots) }: the windows' views told of them, once each and when one asks again. */
export function insets(vm, { ev, call, post }) {
  const { define, also, constants } = vm, none = () => {}, zero = () => 0, self = function () { return this; }, nil = () => null, SIDES = ['Left', 'Top', 'Right', 'Bottom'], less = (r, l, t, w, b) => [r[0] - l, r[1] - t, r[2] - w, r[3] - b].map((n) => Math.max(0, n)), of = (r, done = false) => ev(WI, { r, done }), nought = () => [0, 0, 0, 0];
  define(WI, { fields: { r: nought, done: false }, methods: { '<init>()V': none, [`<init>(${RC})V`]: function (r) { this.r = [r.left, r.top, r.right, r.bottom]; }, [`<init>(${WI})V`]: function (o) { this.r = [...o.r]; this.done = o.done; }, ...Object.fromEntries(SIDES.flatMap((s, i) => [[`getSystemWindowInset${s}()I`, function () { return this.r[i]; }], [`getStableInset${s}()I`, zero]])),
    'hasSystemWindowInsets()Z': function () { return this.r.some(Boolean); }, 'hasStableInsets()Z': zero, 'hasInsets()Z': function () { return this.r.some(Boolean); }, 'isConsumed()Z': function () { return this.done; }, 'isRound()Z': zero, [`consumeSystemWindowInsets()${WI}`]: () => of(nought(), true), [`consumeStableInsets()${WI}`]: self, [`consumeDisplayCutout()${WI}`]: self, ['getDisplayCutout()Landroid/view/DisplayCutout;']: nil, [`replaceSystemWindowInsets(IIII)${WI}`]: function (...r) { return this.done ? this : of(r); }, [`replaceSystemWindowInsets(${RC})${WI}`]: function (r) { return this.done ? this : of([r.left, r.top, r.right, r.bottom]); }, [`inset(IIII)${WI}`]: function (...a) { return of(less(this.r, ...a), this.done); },
    [`equals(${O})Z`]: function (o) { return !!o && o.cls === this.cls && o.done === this.done && String(o.r) === String(this.r); }, 'hashCode()I': function () { return this.r.reduce((h, n) => (Math.imul(h, 31) + n) | 0, 0); } } });
  constants(WI, { CONSUMED: of(nought(), true) });

  const seen = new WeakSet(), own = (v) => vm.has(v, 'fitSystemWindows', `(${RC})Z`);
  const tell = function* (v, i) { return v.insets ? yield* call(v.insets, 'onApplyWindowInsets', `(${V}${WI})${WI}`, v, i) : yield* call(v, 'onApplyWindowInsets', SIG, i); };
  also(V, { [`getRootWindowInsets()${WI}`]: () => of(nought()), [`setOnApplyWindowInsetsListener(${IL})V`]: function (l) { this.insets = l; }, 'setFitsSystemWindows(Z)V': function (v) { this.fits = !!v; }, 'getFitsSystemWindows()Z': function () { return !!this.fits; }, 'requestApplyInsets()V': again, 'requestFitSystemWindows()V': again,
    [`wait dispatchApplyWindowInsets${SIG}`]: function* (i) { return yield* tell(this, i); }, [`wait onApplyWindowInsets${SIG}`]: function* (i) { const b = ev(RC, { left: i.r[0], top: i.r[1], right: i.r[2], bottom: i.r[3] }); return own(this) && (yield* call(this, 'fitSystemWindows', `(${RC})Z`, b)) ? of(nought(), true) : i; }, [`fitSystemWindows(${RC})Z`]: function (r) { if (!this.fits) return 0; vm.atOnce(this, 'setPadding', '(IIII)V', r.left, r.top, r.right, r.bottom); return 1; },
    // The window lays its content out itself where nobody else does: then nothing is left to keep out of.
    [`computeSystemWindowInsets(${WI}${RC})${WI}`]: function (i, r) { Object.assign(r, { left: i.r[0], top: i.r[1], right: i.r[2], bottom: i.r[3] }); return of(nought(), true); } });
  also(VG, { [`wait dispatchApplyWindowInsets${SIG}`]: function* (i) { i = yield* tell(this, i); for (const c of [...this.children]) { if (i.done) break; i = yield* call(c, 'dispatchApplyWindowInsets', SIG, i); } return i; } });
  let asked = false; function again() { if (asked) return; asked = true; post(function* () { asked = false; for (const r of last) yield* call(r, 'dispatchApplyWindowInsets', SIG, of(nought())); }); }
  let last = [];
  return { *told(roots) { last = roots.filter(Boolean); for (const r of last) if (!seen.has(r)) { seen.add(r); yield* call(r, 'dispatchApplyWindowInsets', SIG, of(nought())); } } };
}
