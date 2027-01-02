// pieces.mjs — Android's own classes asked one by one, without an application: text with a look of its own, how a touch
// goes down the views, gestures, what moves by itself, thread pools, themes. A line each, for tools/test.js.
import { dalvik } from '../../src/android/dalvik.js';
import { framework } from '../../src/android/framework.js';
import { appDisk } from '../../src/android/bionic.js';
import { opened } from '../../src/android/sql.js';
import { readHtml } from '../../src/android/text.js';
import { paper } from './apk.mjs';
import { axml, arsc } from './compiled.mjs';
import { readResources, spoken } from '../../src/android/resources.js';
import { readManifest, answers } from '../../src/android/manifest.js';
import { located } from '../../src/android/browser.js';

const V = 'Landroid/view/View;', VG = 'Landroid/view/ViewGroup;', ME = 'Landroid/view/MotionEvent;', C = 'Landroid/content/Context;', S = 'Ljava/lang/String;', CS = 'Ljava/lang/CharSequence;', O = 'Ljava/lang/Object;', SB = 'Landroid/text/SpannableStringBuilder;', st = (n) => `Landroid/text/style/${n};`, W = (n) => `Landroid/widget/${n};`, A = (n) => `Landroid/animation/${n};`, TOUCH = `(${ME})Z`;

/** A phone with nothing on it: its Java, its clock (moved by `until`), a screen that notes what is written. */
export function phone(extra = {}) {
  let t = 0, on = null; const lines = [], tasks = [], say = (what, ...v) => lines.push(`${what}: ${v.join(' ')}`), vm = dalvik({ log() {} }), { define, find, create } = vm;
  /** What a method that may wait answers in the end, the clock moved as it asks. */
  const run = (r) => { if (!r || typeof r.next !== 'function' || r.cls) return r; for (;;) { const s = r.next(); if (s.done) return s.value; if (s.value && s.value.wait) { const till = t + s.value.wait; until(till); t = till; } } };
  const until = (end) => { for (;;) { tasks.sort((a, b) => a.at - b.at); if (!tasks.length || tasks[0].at > end) break; const k = tasks.shift(); t = Math.max(t, k.at); on = k.on; try { run(k.fn()); } finally { on = null; } } t = Math.max(t, end); };
  const call = (o, n, sig, ...a) => run(vm.call(o, n, sig, ...a)), make = (d, sig, ...a) => create(find(d), sig, ...a), stat = (d, n, sig, ...a) => run(vm.callStatic(find(d), n, sig, ...a));
  // Resources of ours: two themes, the second the first's child, a style each names for its text views.
  const dim = (n) => ({ type: 5, data: (n << 8) | 1 }), ink = (c) => ({ type: 0x1c, data: c }), ref = (n) => ({ type: 1, data: n }), ACC = 0x7f010000, STY = 0x7f010001, PAD = 0x7f010002;
  const table = { ...extra.table, 0x7f020000: { bag: new Map([[ACC, ink(0xff112233)], [PAD, dim(8)], [STY, ref(0x7f020002)]]), parent: 0 }, 0x7f020001: { bag: new Map([[ACC, ink(0xff445566)]]), parent: 0x7f020000 }, 0x7f020002: { bag: new Map([[0x01010095, dim(20)], [0x01010098, { type: 2, data: ACC }]]), parent: 0 } };
  let disk = null; const sheet = paper(480, 854), state = { width: 480, height: 854, dpi: 240, held: new Set(), make: paper, es: null, screen: sheet };
  const it = framework(vm, { lx: { mono: () => t, epoch: 0, setSoundSource() {} }, state, disk: (disk = appDisk({ lstat: () => null, list: () => [], read: () => null }, '/a', '/d')), host: { read: (p) => (extra.files && extra.files[p]) || null }, res: { find: (n) => table[n >>> 0] || null, name: () => '', id: () => 0, density: () => 240 }, activities: { x: { theme: 0x7f020001 }, ...extra.activities }, components: extra.components, pkg: 'test', version: {}, post: (fn, at = 0, of = null, what = null, on = null) => tasks.push({ fn: () => fn() || 0, at: Math.max(t, at), of, on }), unpost: (of) => { for (let i = tasks.length; i--;) if (tasks[i].of === of) tasks.splice(i, 1); }, log() {}, exit() {}, thread: () => on });
  const act = make('Landroid/app/Activity;', '()V'); it.stack.push(act); const show = (v) => { act.content = v; it.ui.again(); run(it.ui.draw()); return sheet.said.map(([s, x, y]) => `${s}@${x},${y}`).join(' '); };
  return { vm, it, act, state, sheet, lines, say, run, until, call, make, stat, show, disk, now: () => t, pass: (s) => { t += s; }, dim, ink, ref };
}

// What larger games ask of a phone (pieces' last block): their layouts, settings, raw and animated resources, by number.
const TOLD = 0x7f040002, MAPX = 0x7f0a0000, LAYOUT = 0x7f040000, ONE = 0x7f040001, WORD = 0x7f050000, RAW = 0x7f060000, PREFS = 0x7f070000, FRAMES = 0x7f080000, PART = 0x7f090000;
const typed = (type, data) => ({ type, data }), GAME = {
  activities: { 'test.Game': { filters: [{ actions: ['test.PLAY'], kinds: ['android.intent.category.DEFAULT'], data: [] }] } }, components: { 'test.Game': [{ name: 'redirect', value: { type: 3, text: 'test.Next' }, resource: null }] },
  table: { [MAPX]: { type: 3, text: 'res/xml/map.xml' }, [LAYOUT]: { type: 3, text: 'res/layout/host.xml' }, [ONE]: { type: 3, text: 'res/layout/one.xml' }, [TOLD]: { type: 3, text: 'res/layout/told.xml' }, [WORD]: { type: 3, text: 'hello' }, [RAW]: { type: 3, text: 'res/raw/a.txt' }, [PREFS]: { type: 3, text: 'res/xml/prefs.xml' }, [FRAMES]: { type: 3, text: 'res/drawable/frames.xml' } },
  files: {
    '/res/layout/host.xml': axml({ name: 'LinearLayout', attrs: { layout_width: typed(0x10, -1), layout_height: typed(0x10, -1) }, children: [{ name: 'fragment', attrs: { name: 'test.Part', id: typed(1, PART), layout_width: typed(0x10, -1), layout_height: typed(0x10, -2) } }] }),
    '/res/layout/one.xml': axml({ name: 'TextView', attrs: { text: 'inflated', tag: 'cols:3' } }),
    '/assets/p.html': new TextEncoder().encode('<html><head><title>T</title></head><body>hi</body></html>'),
    '/assets/w/q.html': new TextEncoder().encode('<link rel=stylesheet href="c/s.css"><script src="a.js"></script><style>i{background:url(g.gif)}</style>'), '/assets/w/a.js': new TextEncoder().encode("location.href = 'n.html'"),
    '/assets/w/c/s.css': new TextEncoder().encode('b{background:url("../g.gif")}'), '/assets/w/g.gif': new TextEncoder().encode('GIF8'), '/assets/w/n.html': new TextEncoder().encode('next'),
    '/res/layout/told.xml': axml({ name: 'test.Group', children: [{ name: 'View' }, { name: 'View' }] }),
    '/res/xml/map.xml': axml({ name: 'map', children: [{ name: 'layer', children: [{ name: 'data', attrs: { encoding: 'csv' }, children: ['\n1,2,\n3,4\n'] }] }, { name: 'end' }] }),
    '/res/raw/a.txt': new TextEncoder().encode('raw!'),
    '/res/xml/prefs.xml': axml({ name: 'PreferenceScreen', children: [{ name: 'CheckBoxPreference', attrs: { key: 'sound', defaultValue: typed(0x12, 1) } }, { name: 'EditTextPreference', attrs: { key: 'name', defaultValue: 'Ann' } }] }),
    '/res/drawable/frames.xml': axml({ name: 'animation-list', attrs: { oneshot: typed(0x12, 1) }, children: [{ name: 'item', attrs: { color: typed(0x1c, 0xff0000ff), duration: typed(0x10, 100) } }, { name: 'item', attrs: { color: typed(0x1c, 0xff00ff00), duration: typed(0x10, 200) } }] }),
  },
};

export function pieces() {
  const { vm, it, act, state, sheet, lines, say, run, until, call, make, stat, show, disk, now, pass, ink } = phone(GAME), { define, find, create } = vm, ACC = 0x7f010000, STY = 0x7f010001, PAD = 0x7f010002; void sheet;

  // ---- text ----
  const b = make(SB, `(${CS})V`, 'one two'), red = make(st('ForegroundColorSpan'), '(I)V', 0xffff0000 | 0), big = make(st('RelativeSizeSpan'), '(F)V', 2), set = `(${O}III)V`; call(b, 'setSpan', set, red, 0, 3, 0x21); call(b, 'setSpan', set, big, 4, 7, 0x22);
  const spans = () => `${call(b, 'toString', `()${S}`)} ${[red, big].map((o) => `${call(b, 'getSpanStart', `(${O})I`, o)}-${call(b, 'getSpanEnd', `(${O})I`, o)}`).join(' ')}`; call(b, 'append', `(${CS})${SB}`, '!'); const l1 = spans(); call(b, 'insert', `(I${CS})${SB}`, 0, '> '); const l2 = spans(); call(b, 'delete', `(II)${SB}`, 1, 7); say('spans', [l1, l2, spans()].join(' | '), call(b, 'getSpans', `(IILjava/lang/Class;)[${O}`, 0, 1, vm.classObject(st('CharacterStyle'))).length);
  const h = readHtml('<h1>Title</h1> A <b>bold &amp;\n <i>slanted</i></b> word<br/>and<p>more</p><ul><li>x</ul>'); say('html', JSON.stringify(h.s), h.marks.map(([n, , a, z]) => `${n}${a}-${z}`).join(' '));
  const tv = make(W('TextView'), `(${C})V`, act); call(tv, 'setTextSize', '(IF)V', 0, 20); call(tv, 'setText', `(${CS})V`, stat('Landroid/text/Html;', 'fromHtml', `(${S})Landroid/text/Spanned;`, 'plain <big>large</big> end')); say('drawn', show(tv), call(tv, 'getText', `()${CS}`).marks.length);
  const mid = make(W('TextView'), `(${C})V`, act); call(mid, 'setTextSize', '(IF)V', 0, 20); call(mid, 'setGravity', '(I)V', 17); call(mid, 'setLines', '(I)V', 3); call(mid, 'setText', `(${CS})V`, 'middle'); say('three lines, one said', show(mid), Math.round(call(mid, 'getMeasuredHeight', '()I')));
  const TWA = 'Landroid/text/TextWatcher;', heard = []; define('Ltest/Watch;', { implements: [TWA], methods: { [`beforeTextChanged(${CS}III)V`]: (s, a, n, m) => heard.push(`${a}-${n}+${m}`), [`onTextChanged(${CS}III)V`]: (s) => heard.push(s.s), [`afterTextChanged(Landroid/text/Editable;)V`]: () => heard.push('after') } });
  const ed = make(W('EditText'), `(${C})V`, act); call(ed, 'addTextChangedListener', `(${TWA})V`, create(find('Ltest/Watch;'))); call(ed, 'setText', `(${CS})V`, 'ab'); state.focus = ed; run(it.ui.key(true, 0, 'c')); call(call(ed, 'getText', '()Landroid/text/Editable;'), 'delete', '(II)Landroid/text/Editable;', 0, 1); say('watched', heard.join(' '), ed.text); state.focus = null;

  // ---- a touch: the group keeps it once it moves, the child is told it is over ----
  const seen = [], NAMES = ['down', 'up', 'move', 'cancel'], where = (e) => `${NAMES[e.action]}@${e.x},${e.y}`; define('Ltest/Inner;', { extends: V, methods: { [`onTouchEvent${TOUCH}`]: (e) => { seen.push(`inner ${where(e)}`); return 1; } } });
  define('Ltest/Outer;', { extends: W('FrameLayout'), methods: { [`onInterceptTouchEvent${TOUCH}`]: (e) => { seen.push(`ask ${NAMES[e.action]}`); return e.action === 2; }, [`onTouchEvent${TOUCH}`]: (e) => { seen.push(`outer ${where(e)}`); return 1; } } });
  const outer = create(find('Ltest/Outer;')), inner = create(find('Ltest/Inner;')); inner.context = outer.context = act; const LP = W('FrameLayout$LayoutParams'), lp = make(LP, '(II)V', 100, 100); call(lp, 'setMargins', '(IIII)V', 40, 30, 0, 0); call(outer, 'addView', `(${V}Landroid/view/ViewGroup$LayoutParams;)V`, inner, lp); call(inner, 'setTranslationX', '(F)V', 10); show(outer);
  for (const [k, x, y] of [['down', 60, 40], ['move', 70, 50], ['move', 75, 60], ['up', 75, 60]]) { it.touch(k, x - 1, y - 1); until(now() + 0.02); } say('a touch taken over', seen.join(', '));
  seen.length = 0; call(inner, 'setScaleX', '(F)V', 2); call(inner, 'setScaleY', '(F)V', 2); show(outer); it.touch('down', 20, 20); until(now() + 0.02); it.touch('up', 20, 20); until(now() + 0.02); say('enlarged about its middle', seen.join(', '));
  const GL = 'Landroid/view/GestureDetector$OnGestureListener;', GD = 'Landroid/view/GestureDetector;', told = [], F2 = `(${ME}${ME}FF)Z`; define('Ltest/Hand;', { implements: [GL], methods: { [`onDown(${ME})Z`]: () => 1, [`onShowPress(${ME})V`]() {}, [`onSingleTapUp(${ME})Z`]: () => { told.push('tap'); return 1; }, [`onLongPress(${ME})V`]: () => { told.push('long'); }, [`onScroll${F2}`]: (a, e, x, y) => { told.push(`by ${x},${y}`); return 1; }, [`onFling${F2}`]: (a, e, x, y) => { told.push(`thrown ${Math.round(x)},${Math.round(y)}`); return 1; } } });
  const gd = make(GD, `(${C}${GL})V`, act, create(find('Ltest/Hand;'))), ev = (action, x, y) => call(gd, 'onTouchEvent', TOUCH, stat(ME, 'obtain', `(JJIFFI)${ME}`, 0n, BigInt(Math.round(now() * 1000)), action, x, y, 0)); ev(0, 100, 100); until(now() + 0.05); ev(1, 100, 100); until(now() + 1); ev(0, 100, 100); for (let i = 1; i < 5; i++) { until(now() + 0.02); ev(2, 100, 100 + 20 * i); } ev(1, 100, 180); until(now() + 1); ev(0, 5, 5); until(now() + 1); ev(1, 5, 5); say('gestures', told.join(' '));

  // ---- what moves by itself ----
  const VA = A('ValueAnimator'), AR = A('Animator'), box = make(V, `(${C})V`, act), got = [], LS = A('Animator$AnimatorListener'); define('Ltest/Ends;', { extends: A('AnimatorListenerAdapter'), fields: { n: '' }, methods: { [`onAnimationStart(${AR})V`]: function () { got.push(`${this.n}>${Math.round((now() - from) * 1000)}`); }, [`onAnimationEnd(${AR})V`]: function () { got.push(`${this.n}<${Math.round((now() - from) * 1000)}`); } } }); let from = now();
  const anim = (n, ms, ...v) => { const o = stat(A('ObjectAnimator'), 'ofFloat', `(${O}${S}[F)${A('ObjectAnimator')}`, box, 'translationX', Float32Array.from(v)); call(o, 'setDuration', `(J)${VA}`, BigInt(ms)); call(o, 'setInterpolator', `(${A('TimeInterpolator')})V`, make('Landroid/view/animation/LinearInterpolator;', '()V')); call(o, 'addListener', `(${LS})V`, Object.assign(create(find('Ltest/Ends;')), { n })); return o; };
  const a1 = anim('a', 100, 0, 50, 10), a2 = anim('b', 200, 10, 30), all = make(A('AnimatorSet'), '()V'); call(call(all, 'play', `(${AR})${A('AnimatorSet$Builder')}`, a1), 'before', `(${AR})${A('AnimatorSet$Builder')}`, a2); call(all, 'start', '()V'); until(from + 0.0501); const half = Math.round(box.tx); until(from + 0.21); const later = Math.round(box.tx); until(from + 0.5); say('one after the other', half, later, box.tx, got.join(' '));
  from = now(); const rep = stat(VA, 'ofInt', `([I)${VA}`, Int32Array.of(0, 100)); call(rep, 'setDuration', `(J)${VA}`, 100n); call(rep, 'setRepeatCount', '(I)V', 1); call(rep, 'setRepeatMode', '(I)V', 2); call(rep, 'setInterpolator', `(${A('TimeInterpolator')})V`, null); call(rep, 'start', '()V'); const vals = []; for (const k of [0.0501, 0.1501, 0.3]) { until(from + k); vals.push(Math.round(call(call(rep, 'getAnimatedValue', `()${O}`), 'intValue', '()I') / 20) * 20); } say('there and back', vals.join(' '), call(rep, 'isRunning', '()Z'));
  say('curves', ['AccelerateDecelerate', 'Accelerate', 'Decelerate', 'Anticipate', 'Overshoot', 'AnticipateOvershoot', 'Bounce'].map((n) => [0.25, 0.75].map((x) => call(make(`Landroid/view/animation/${n}Interpolator;`, '()V'), 'getInterpolation', '(F)F', x).toFixed(3)).join('/')).join(' '));
  const roll = make(W('Scroller'), `(${C})V`, act), R = '()I'; call(roll, 'fling', '(IIIIIIII)V', 0, 0, 0, 3000, 0, 0, 0, 100000); const far = call(roll, 'getFinalY', R), ms = call(roll, 'getDuration', R), t0 = now(); const steps = [0.1, 0.5, 5].map((k) => { until(t0 + k); const on = call(roll, 'computeScrollOffset', '()Z'); return `${on}:${call(roll, 'getCurrY', R)}`; }); say('thrown', far, ms, steps.join(' '), call(roll, 'isFinished', '()Z'));
  const AN = 'Landroid/view/animation/Animation;', tr = make('Landroid/view/animation/TranslateAnimation;', '(FFFF)V', 0, 100, 0, 0); call(tr, 'setDuration', '(J)V', 100n); call(tr, 'setInterpolator', '(Landroid/view/animation/Interpolator;)V', make('Landroid/view/animation/LinearInterpolator;', '()V')); const mark = show(tv); call(tv, 'startAnimation', `(${AN})V`, tr); show(tv); pass(0.05); const moved = show(tv); pass(0.1); say('a view that slides', ...[mark, moved, show(tv)].map((s) => /@\S+/.exec(s)[0]));

  // ---- a pool's tasks: at a fixed rate until it is shut down, waited for ----
  const beats = [], SX = 'Ljava/util/concurrent/ScheduledThreadPoolExecutor;', TU = 'Ljava/util/concurrent/TimeUnit;', MS = find(TU).statics.MILLISECONDS; from = now(); define('Ltest/Beat;', { implements: ['Ljava/lang/Runnable;'], methods: { 'run()V': () => { beats.push(Math.round((now() - from) * 1000)); } } });
  const pool = make(SX, '(I)V', 1); call(pool, 'scheduleAtFixedRate', `(Ljava/lang/Runnable;JJ${TU})Ljava/util/concurrent/ScheduledFuture;`, create(find('Ltest/Beat;')), 10n, 25n, MS); until(from + 0.07); const early = call(pool, 'awaitTermination', `(J${TU})Z`, 1n, MS); call(pool, 'shutdown', '()V'); const over = call(pool, 'awaitTermination', `(J${TU})Z`, 100n, MS); let no = ''; try { call(pool, 'execute', '(Ljava/lang/Runnable;)V', create(find('Ltest/Beat;'))); } catch (e) { no = e.cls ? e.cls.name : e.message; } say('a pool', beats.join(','), early, over, no);

  // ---- a theme: its parent's values, a style it names for such a view, an attribute that names another ----
  const TA = 'Landroid/content/res/TypedArray;', ta = call(act, 'obtainStyledAttributes', `([I)${TA}`, Int32Array.of(ACC, PAD, 0x7f0100ff)); say('a theme', (call(ta, 'getColor', '(II)I', 0, 0) >>> 0).toString(16), call(ta, 'getDimensionPixelSize', '(II)I', 1, 0), call(ta, 'getDimensionPixelSize', '(II)I', 2, -1), call(ta, 'getIndexCount', '()I'));
  const own = make(W('TextView'), `(${C}Landroid/util/AttributeSet;I)V`, act, null, STY); say('a style of the theme\'s', own.size, (own.ink >>> 0).toString(16));

  // ---- pictures made in code ----
  const SD = 'Landroid/graphics/drawable/StateListDrawable;', DR = 'Landroid/graphics/drawable/Drawable;', CD = 'Landroid/graphics/drawable/ColorDrawable;', sd = make(SD, '()V'); call(sd, 'addState', `([I${DR})V`, Int32Array.of(0x010100a7), make(CD, '(I)V', 0xff0000ff | 0)); call(sd, 'addState', `([I${DR})V`, new Int32Array(0), make(CD, '(I)V', 0xff00ff00 | 0)); define('Ltest/Own;', { extends: DR, methods: { 'draw(Landroid/graphics/Canvas;)V': function () { drawn.push(`${this.box.right}x${this.box.bottom}`); }, 'getIntrinsicWidth()I': () => 30, 'getIntrinsicHeight()I': () => 20 } });
  const drawn = [], iv = make(W('ImageView'), `(${C})V`, act), o = create(find('Ltest/Own;')); call(iv, 'setImageDrawable', `(${DR})V`, o); show(iv); const inks = [[], [0x010100a7]].map((s) => { call(sd, 'setState', '([I)Z', Int32Array.from(s)); call(sd, 'setBounds', '(IIII)V', 0, 0, 4, 4); const p = paper(9, 9), g = p.getContext('2d'), was = []; const gg = new Proxy(g, { set(x, k, v) { if (k === 'fillStyle') was.push(v); x[k] = v; return true; }, get: (x, k) => x[k] }); const cv = vm.create(find('Landroid/graphics/Canvas;')); cv.g = gg; call(sd, 'draw', '(Landroid/graphics/Canvas;)V', cv); return was.at(-1); }); say('pictures', drawn.at(-1), inks.join(' '), call(iv, 'getDrawable', `()${DR}`) === o);
  // ---- small tables ----
  const SI = 'Landroid/util/SparseIntArray;', sp = make(SI, '()V'); for (const [k, v] of [[5, 50], [-1, 10], [3, 30], [5, 51]]) call(sp, 'put', '(II)V', k, v); say('sparse', call(sp, 'size', R), [0, 1, 2].map((i) => `${call(sp, 'keyAt', '(I)I', i)}=${call(sp, 'valueAt', '(I)I', i)}`).join(' '), call(sp, 'get', '(II)I', 4, 7), call(sp, 'indexOfKey', '(I)I', 4));
  define('Ltest/Named;', { methods: { 'wait hashCode()I': function* () { return -2; } } }); say('told as text', ...[create(find('Ltest/Named;')), make('Landroid/graphics/PointF;', '(FF)V', 1.5, 2)].map((x) => call(x, 'toString', `()${S}`)));
  // Two fingers: the second's POINTER_DOWN and POINTER_UP with its index, each finger's id and place; the first up leaves id 1 alone.
  const prints = []; define('Ltest/Fingers;', { extends: V, methods: { [`onTouchEvent${TOUCH}`]: function (e) { const n = vm.call(e, 'getPointerCount', '()I'), fs = []; for (let k = 0; k < n; k++) fs.push(`${vm.call(e, 'getPointerId', '(I)I', k)}@${vm.call(e, 'getX', '(I)F', k)},${vm.call(e, 'getY', '(I)F', k)}`); prints.push(`${vm.call(e, 'getActionMasked', '()I')}/${vm.call(e, 'getActionIndex', '()I')} ${fs.join(' ')}`); return 1; } } });
  const pad = create(find('Ltest/Fingers;')); pad.context = act; show(pad);
  for (const [k, x, y, f] of [['down', 20, 20, 11], ['down', 50, 60, 12], ['move', 55, 65, 12], ['up', 20, 20, 11], ['move', 57, 66, 12], ['up', 57, 66, 12]]) { it.touch(k, x, y, f); until(now() + 0.02); }
  say('two fingers', prints.join(', '));
  // The keyboard a touch screen shows: wanted once a field is touched, put away and asked for again by InputMethodManager.
  const field = make(W('EditText'), `(${C})V`, act), wanted = [state.ime]; show(field); it.touch('down', 10, 10); until(now() + 0.02); it.touch('up', 10, 10); until(now() + 0.02); wanted.push(state.ime);
  const imm = call(act, 'getSystemService', '(Ljava/lang/String;)Ljava/lang/Object;', 'input_method'); call(imm, 'hideSoftInputFromWindow', '(Landroid/os/IBinder;I)Z', null, 0); wanted.push(state.ime);
  call(imm, 'showSoftInput', '(Landroid/view/View;I)Z', field, 0); wanted.push(state.ime); call(imm, 'hideSoftInputFromWindow', '(Landroid/os/IBinder;I)Z', null, 0); say('a keyboard wanted', wanted.map(Boolean).join(' '));
  // Radio buttons in their group: the one asked for checked, the others not, the group's listener told the id.
  const told2 = []; define('Ltest/Picked;', { implements: ['Landroid/widget/RadioGroup$OnCheckedChangeListener;'], methods: { 'onCheckedChanged(Landroid/widget/RadioGroup;I)V': (g, n) => told2.push(n) } });
  const group = make(W('RadioGroup'), `(${C})V`, act), [r1, r2] = [1, 2].map((n) => { const r = make(W('RadioButton'), `(${C})V`, act); call(r, 'setId', '(I)V', n); call(group, 'addView', `(${V})V`, r); return r; });
  call(group, 'setOnCheckedChangeListener', '(Landroid/widget/RadioGroup$OnCheckedChangeListener;)V', create(find('Ltest/Picked;'))); call(group, 'check', '(I)V', 2); const middle2 = call(group, 'getCheckedRadioButtonId', '()I'); call(r1, 'setChecked', '(Z)V', 1); void r2;
  call(group, 'clearCheck', '()V'); say('radio buttons in a group', middle2, told2.join(','), call(group, 'getCheckedRadioButtonId', '()I'), group.vertical);
  // A compiled XML's text, as a map's tiles are kept: TEXT (4) between the tags, its depth that of its element.
  const px = call(call(act, 'getResources', '()Landroid/content/res/Resources;'), 'getXml', '(I)Landroid/content/res/XmlResourceParser;', MAPX), evs = [];
  for (let e = call(px, 'getEventType', '()I'); e !== 1; e = call(px, 'next', '()I')) evs.push(e === 4 ? `4:${JSON.stringify(call(px, 'getText', '()Ljava/lang/String;'))}@${call(px, 'getDepth', '()I')}` : e === 2 ? `2:${call(px, 'getName', '()Ljava/lang/String;')}` : String(e));
  say('a compiled XML with its text', evs.join(' '));
  // A digest is a byte[] as any other (a JavaScript array made without its descriptor): its class, and a clone of it.
  const sum = call(stat('Ljava/security/MessageDigest;', 'getInstance', '(Ljava/lang/String;)Ljava/security/MessageDigest;', 'MD5'), 'digest', '()[B');
  say('a digest as a byte[]', call(call(sum, 'getClass', '()Ljava/lang/Class;'), 'getName', '()Ljava/lang/String;'), vm.isA(call(sum, 'clone', '()Ljava/lang/Object;'), '[B'), sum.length);

  // ---- what a phone does before an activity, and a theme a context of the application's makes itself ----
  const APP = 'Landroid/app/Application;', LCB = 'Landroid/app/Application$ActivityLifecycleCallbacks;', life = [], one = (n) => function (a) { life.push(`${n} ${a.cls.name.slice(5)}`); };
  define('Ltest/Lives;', { implements: [LCB], methods: Object.fromEntries(['Created', 'Started', 'Resumed', 'Paused', 'Stopped', 'Destroyed'].map((n) => [`onActivity${n}(Landroid/app/Activity;${n === 'Created' ? 'Landroid/os/Bundle;' : ''})V`, one(n)])) });
  define('Ltest/App;', { extends: APP, methods: { 'onCreate()V': function () { life.push('application'); call(this, 'registerActivityLifecycleCallbacks', `(${LCB})V`, create(find('Ltest/Lives;'))); } } });
  define('Ltest/First;', { extends: 'Landroid/app/Activity;', methods: { 'onCreate(Landroid/os/Bundle;)V': function () { life.push(`created, its application ${call(this, 'getApplication', `()${APP}`).cls.name}`); } } });
  it.launch('Ltest/First;', 'Ltest/App;'); until(now() + 0.05); say('an application first', life.join(', '));
  const TH = 'Landroid/content/res/Resources$Theme;', base = call(call(act, 'getResources', '()Landroid/content/res/Resources;'), 'newTheme', `()${TH}`); call(base, 'applyStyle', '(IZ)V', 0x7f020000, 1);
  define('Ltest/Own;', { extends: 'Landroid/content/ContextWrapper;', methods: { [`getTheme()${TH}`]: () => base } }); const wrapped = make('Ltest/Own;', `(${C})V`, act), TA2 = 'Landroid/content/res/TypedArray;';
  say('a theme it makes', ...[act, wrapped].map((c) => (call(call(c, 'obtainStyledAttributes', `([I)${TA2}`, Int32Array.of(ACC)), 'getColor', '(II)I', 0, 0) >>> 0).toString(16)));
  // Google Play services' error dialog asks for alertDialogTheme and its name: a phone's theme always has one.
  const TV = create(find('Landroid/util/TypedValue;')), alerted = call(call(act, 'getTheme', `()${TH}`), 'resolveAttribute', '(ILandroid/util/TypedValue;Z)Z', 0x01010309, TV, 1);
  say('a dialog theme', alerted, call(call(act, 'getResources', '()Landroid/content/res/Resources;'), 'getResourceEntryName', '(I)Ljava/lang/String;', TV.resourceId));
  state.application = 'test.App'; const info = call(act, 'getApplicationInfo', '()Landroid/content/pm/ApplicationInfo;'); say('the application by name', info.name, info.category, call(call(act, 'getPackageManager', '()Landroid/content/pm/PackageManager;'), 'getApplicationLabel', `(Landroid/content/pm/ApplicationInfo;)${CS}`, info));
  // A const 0 that is a number on one way and null on the other (R8 shares it so): `g(k, o)` is 1 when it ends with an object, else 2.
  const get = (a, b) => ({ op: 0x01, a, b }), code = [{ op: 0x12, a: 0, lit: 0 }, { op: 0x38, a: 2, to: 8 }, { op: 0x07, a: 0, b: 3 }, { op: 0x38, a: 0, to: 6 }, { op: 0x12, a: 1, lit: 1 }, { op: 0x0f, a: 1 }, { op: 0x12, a: 1, lit: 2 }, { op: 0x0f, a: 1 }, { op: 0xd8, a: 1, b: 0, lit: 5 }, { op: 0x28, to: 3 }];
  void get; let pc = 0; for (const i of code) { i.pc = pc; pc += i.op === 0x38 ? 2 : i.op === 0xd8 ? 2 : 1; i.next = pc; } for (const i of code) if (i.to !== undefined) i.to = code[i.to].pc;
  vm.load([{ desc: 'Ltest/Mixed;', access: 1, super: 'Ljava/lang/Object;', interfaces: [], fields: [], methods: [{ cls: 'Ltest/Mixed;', name: 'g', args: ['I', O], ret: 'I', sig: `(I${O})I`, access: 9, static: true, native: false, abstract: false, direct: true, code: { regs: 4, ins: 2, insns: code, tries: [] } }] }]);
  say('a zero two ways', ...[[0, null], [1, null], [1, act]].map(([k, o]) => stat('Ltest/Mixed;', 'g', `(I${O})I`, k, o)));

  // ---- what larger games ask: a layout's <fragment>, a grid, a table's weights, settings' defaults, raw and animated resources ----
  const FR = 'Landroid/app/Fragment;', LI = 'Landroid/view/LayoutInflater;', B = 'Landroid/os/Bundle;', RES = 'Landroid/content/res/Resources;', GLP = 'Landroid/view/ViewGroup$LayoutParams;';
  define('Ltest/Part;', { extends: FR, methods: { [`onCreateView(${LI}${VG}${B})${V}`]: function () { const t = make(W('TextView'), `(${C})V`, call(this, 'getActivity', '()Landroid/app/Activity;')); call(t, 'setText', `(${CS})V`, `part of ${call(this, 'getString', `(I)${S}`, WORD)}`); return t; } } });
  define('Ltest/Host;', { extends: 'Landroid/app/Activity;', methods: { 'onCreate(Landroid/os/Bundle;)V': function () { call(this, 'setContentView', '(I)V', LAYOUT); } } });
  it.launch('Ltest/Host;'); until(now() + 0.05); const host = it.stack.at(-1), part = call(call(host, 'getFragmentManager', '()Landroid/app/FragmentManager;'), 'findFragmentById', `(I)${FR}`, PART), pv = part && call(part, 'getView', `()${V}`);
  say('a fragment its layout names', part ? part.cls.name : 'none', pv ? call(pv, 'getText', `()${CS}`) : 'no view', pv && pv.parent ? `in ${pv.parent.cls.name} ${call(pv.parent, 'getId', '()I') === PART}` : 'nowhere');
  const flat = stat(V, 'inflate', `(${C}I${VG})${V}`, host, ONE, null); say('a view inflated by View', flat.cls.name, call(flat, 'getText', `()${CS}`), call(flat, 'getTag', `()${O}`));
  const shown = (v) => { host.content = v; it.ui.again(); run(it.ui.draw()); };
  const box2 = (v) => `${call(v, 'getLeft', '()I')},${call(v, 'getTop', '()I')} ${call(v, 'getWidth', '()I')}x${call(v, 'getHeight', '()I')}`, sized = (g, w, h, lp = make(GLP, '(II)V', w, h)) => { const k = make(V, `(${C})V`, act); call(k, 'setLayoutParams', `(${GLP})V`, lp); call(g, 'addView', `(${V})V`, k); return k; };
  const grid = make(W('GridLayout'), `(${C})V`, act); call(grid, 'setColumnCount', '(I)V', 2); const cells = [[10, 20], [30, 10], [5, 5]].map(([w, h]) => sized(grid, w, h)); shown(grid); say('a grid of two columns', ...cells.map(box2));
  const table2 = make(W('TableLayout'), `(${C})V`, act), row = make(W('TableRow'), `(${C})V`, act); call(table2, 'addView', `(${V})V`, row); const shared = [1, 3].map((k) => sized(row, 0, 10, make('Landroid/widget/TableRow$LayoutParams;', '(IIF)V', 0, 10, k))); shown(table2); say('a row shared by weights', ...shared.map(box2));
  // A RelativeLayout as tall as its children, one of them centred: as tall as that one, which is centred in it (Andor's Trail's bars).
  const outer2 = make(W('LinearLayout'), `(${C})V`, act), rel = make(W('RelativeLayout'), `(${C})V`, act); call(rel, 'setLayoutParams', `(${GLP})V`, make(GLP, '(II)V', -1, -2)); call(outer2, 'addView', `(${V})V`, rel);
  const RLP = 'Landroid/widget/RelativeLayout$LayoutParams;', clp = make(RLP, '(II)V', 40, 18); call(clp, 'addRule', '(I)V', 13); const centred = sized(rel, 40, 18, clp); shown(outer2); say('a centred child, a group its size', box2(rel), box2(centred));
  stat('Landroid/preference/PreferenceManager;', 'setDefaultValues', `(${C}IZ)V`, act, PREFS, 0); const kept = stat('Landroid/preference/PreferenceManager;', 'getDefaultSharedPreferences', `(${C})Landroid/content/SharedPreferences;`, act);
  say('settings by their defaults', call(kept, 'getBoolean', `(${S}Z)Z`, 'sound', 0), call(kept, 'getString', `(${S}${S})${S}`, 'name', null));
  const res = call(act, 'getResources', `()${RES}`), raw = call(res, 'openRawResource', '(I)Ljava/io/InputStream;', RAW); say('a raw resource', String.fromCharCode(...[0, 1, 2, 3].map(() => call(raw, 'read', '()I'))), call(raw, 'read', '()I'));
  const anim2 = call(res, 'getDrawable', '(I)Landroid/graphics/drawable/Drawable;', FRAMES); say('an animation-list', anim2.cls.name, call(anim2, 'getNumberOfFrames', '()I'), call(anim2, 'getDuration', '(I)I', 1), call(anim2, 'isOneShot', '()Z'));
  const iv2 = make(W('ImageView'), `(${C})V`, act), m = call(iv2, 'getImageMatrix', '()Landroid/graphics/Matrix;'); say('an image\'s matrix', m.cls.name, m === call(iv2, 'getImageMatrix', '()Landroid/graphics/Matrix;'), call(call(act, 'getSystemService', `(${S})${O}`, 'uimode'), 'getCurrentModeType', '()I'));
  const names = readResources(arsc('array', 1, [{ key: 'three', bag: [[0, { text: 'a' }], [0, { text: 'b' }], [0, { text: 'c' }]] }]), { language: 'en', country: 'US', dpi: 240, width: 480, height: 854, portrait: true, sdk: 29 });
  say('an array of items named 0', [...names.find(0x7f010000).bag.values()].map((v) => v.text).join(''));

  // The language the browser speaks is the Locale's and the resources' (by its old code there); another's are not read.
  { const at = (l) => { const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator'); Object.defineProperty(globalThis, 'navigator', { value: { language: l }, configurable: true }); try { return spoken(); } finally { Object.defineProperty(globalThis, 'navigator', was); } };
    const said = (l, of) => { const r = readResources(arsc('string', 1, [{ key: 'hi', value: { text: of } }], of), { ...at(l), dpi: 240, width: 480, height: 854, portrait: true, sdk: 29 }).find(0x7f010000); return r ? r.text : 'none'; };
    say('the phone\'s language', ...['fr', 'fr-FR', 'zh-Hant-TW'].map((l) => Object.values(at(l)).join('_')), said('fr-FR', 'fr'), said('he-IL', 'iw'), said('fr-FR', 'de')); }
  // An implicit intent goes to the filter that takes its action, categories, data and type (Lexica's: its own scheme).
  { const K = 'android.intent.category.', f = (data, ...kinds) => axml({ name: 'manifest', attrs: { package: 'a' }, children: [{ name: 'application', attrs: {}, children: [{ name: 'activity', attrs: { name: '.L' }, children: [{ name: 'intent-filter', attrs: {}, children: [{ name: 'action', attrs: { name: 'VIEW' } }, ...kinds.map((k) => ({ name: 'category', attrs: { name: K + k } })), ...data.map((attrs) => ({ name: 'data', attrs }))] }] }] }] });
    const take = (data, i, ...kinds) => (answers(readManifest(f(data, ...(kinds.length ? kinds : ['DEFAULT', 'BROWSABLE']))).activities['a.L'].filters[0], { action: 'VIEW', ...i }) ? 1 : 0), web = { scheme: 'https', host: 'github.com', path: '/lexica/lexica' }, own = [{ scheme: 'lexica', host: 'multiplayer' }, { scheme: 'https', host: 'lexica.github.io', pathPrefix: '/m' }];
    say('an intent and its filter', take(own, web), take(own, { scheme: 'lexica', host: 'multiplayer', path: '/m' }), take(own, { scheme: 'https', host: 'lexica.github.io', path: '/m/1' }), take(own, { scheme: 'https', host: 'lexica.github.io', path: '/x' }), take(own, {}), take([], {}), take([], web), take([], {}, 'BROWSABLE'), take([], { kinds: [`${K}HOME`] }),
      take([{ scheme: 'https', host: '*.github.com' }], { ...web, host: 'a.github.com' }), take([{ scheme: 'https', host: 'github.com', pathPattern: '/lex.*a' }], web), take([{ mimeType: 'image/*' }], { scheme: 'content', type: 'image/png' }), take([{ mimeType: 'image/*' }], { type: 'text/plain' }), take([{ mimeType: 'image/*' }], web)); }

  // ---- what SDKs ask as an application starts: the manifest's providers and meta-data, filters, settings whole, JSON written, HTTP without a network ----
  const man = readManifest(axml({ name: 'manifest', attrs: { package: 'test.app' }, children: [{ name: 'application', attrs: { name: '.App' }, children: [
    { name: 'meta-data', attrs: { name: 'key', value: 'v1' } }, { name: 'meta-data', attrs: { name: 'on', value: typed(0x12, -1) } }, { name: 'meta-data', attrs: { name: 'n', value: typed(0x10, 7) } },
    { name: 'provider', attrs: { name: '.Late', authorities: 'a' } }, { name: 'provider', attrs: { name: 'x.Early', initOrder: typed(0x10, 5), authorities: 'b' } }, { name: 'provider', attrs: { name: '.Away', process: ':other' } },
    { name: 'activity', attrs: { name: '.Main' }, children: [{ name: 'meta-data', attrs: { name: 'inner', value: 'no' } }] }] }] }));
  say('a manifest\'s providers', ...man.providers.map((q) => `${q.name}:${q.authority}`), 'meta', ...man.meta.map((m) => `${m.name}=${m.value.type === 3 ? 'text' : m.value.data}`));
  const filter = make('Landroid/content/IntentFilter;', `(${S})V`, 'a.ONE'); call(filter, 'addAction', `(${S})V`, 'a.TWO'); call(filter, 'addAction', `(${S})V`, 'a.ONE');
  say('an intent filter', call(filter, 'countActions', '()I'), call(filter, 'getAction', `(I)${S}`, 1), call(filter, 'hasAction', `(${S})Z`, 'a.TWO'), call(filter, 'hasAction', `(${S})Z`, 'a.NO'));
  const ed2 = call(kept, 'edit', '()Landroid/content/SharedPreferences$Editor;'); call(ed2, 'putInt', `(${S}I)Landroid/content/SharedPreferences$Editor;`, 'count', 3); call(ed2, 'commit', '()Z');
  const whole = call(kept, 'getAll', '()Ljava/util/Map;'), count = call(whole, 'get', `(${O})${O}`, 'count'); say('settings whole', call(whole, 'size', '()I'), count.cls.name, call(count, 'intValue', '()I'), call(whole, 'get', `(${O})${O}`, 'name'));
  const JS = 'Lorg/json/JSONStringer;', js = make(JS, '()V'); call(js, 'object', `()${JS}`); call(js, 'key', `(${S})${JS}`, 'a'); call(js, 'value', `(J)${JS}`, 1n); call(js, 'key', `(${S})${JS}`, 'b'); call(js, 'array', `()${JS}`);
  call(js, 'value', `(Z)${JS}`, 1); call(js, 'value', `(${O})${JS}`, 'x"y'); call(js, 'value', `(${O})${JS}`, null); call(js, 'endArray', `()${JS}`); call(js, 'endObject', `()${JS}`); say('JSON written as it goes', call(js, 'toString', `()${S}`));
  const http = call(make('Ljava/net/URL;', `(${S})V`, 'https://example.com/x'), 'openConnection', '()Ljava/net/URLConnection;'); let answered; try { call(http, 'getResponseCode', '()I'); answered = 'answered'; } catch (e) { answered = vm.thrown(e).cls.name; }
  say('HTTP without a network', http.cls.name, answered, stat('Landroid/os/Process;', 'myUid', '()I'));
  // What ad and analytics SDKs ask next: a big number in hex, an object written and read back, a URL's parts, a thread's own looper.
  const BI = 'Ljava/math/BigInteger;', huge = make(BI, `(${S}I)V`, 'abcdef0123456789abcdef', 16);
  const fmt = stat(S, 'format', `(${S}[${O})${S}`, '%032X', [huge]);
  const OO = 'Ljava/io/ObjectOutputStream;', bytes = make('Ljava/io/ByteArrayOutputStream;', '()V'), oo = make(OO, '(Ljava/io/OutputStream;)V', bytes); call(oo, 'writeObject', `(${O})V`, 'kept'); call(oo, 'writeBytes', `(${S})V`, 'AB'); call(oo, 'close', '()V');
  const kept2 = call(bytes, 'toByteArray', '()[B'), oi = make('Ljava/io/ObjectInputStream;', '(Ljava/io/InputStream;)V', make('Ljava/io/ByteArrayInputStream;', '([B)V', kept2));
  let bad; try { make('Ljava/io/ObjectInputStream;', '(Ljava/io/InputStream;)V', make('Ljava/io/ByteArrayInputStream;', '([B)V', new Int8Array(8))); bad = 'read'; } catch (e) { bad = vm.thrown(e).cls.name; }
  say('an object written and read back', kept2.length, call(oi, 'readObject', `()${O}`), bad);
  const url = make('Ljava/net/URL;', `(${S})V`, 'https://u@ex.com:8080/a/b?q=1#top'), plain = make('Ljava/net/URL;', `(${S})V`, 'http://ex.com/');
  say('a URL\'s parts', ...['getProtocol', 'getHost', 'getPath', 'getQuery', 'getRef', 'getUserInfo', 'getAuthority'].map((n) => call(url, n, `()${S}`)), call(url, 'getPort', '()I'), call(plain, 'getPort', '()I'), call(plain, 'getDefaultPort', '()I'), call(plain, 'getQuery', `()${S}`));
  const IDN = 'Ljava/net/IDN;', puny = stat(IDN, 'toASCII', `(${S})${S}`, 'bücher.example'); let empty; try { stat(IDN, 'toASCII', `(${S})${S}`, 'a..b'); empty = 'kept'; } catch (e) { empty = vm.thrown(e).cls.name; }
  say('a host in ASCII and back', puny, stat(IDN, 'toUnicode', `(${S})${S}`, puny), stat(IDN, 'toUnicode', `(${S})${S}`, 'xn--mnchen-3ya.de'), empty);
  const JO2 = 'Lorg/json/JSONObject;', whole2 = make(JO2, `(${S})V`, '{"a":1,"b":"x","c":true}'), jpart = make(JO2, `(${JO2}[${S})V`, whole2, ['b', 'z', 'a']);
  const dfs = make('Landroid/os/StatFs;', `(${S})V`, '/data');
  say('a JSON object in part, a disk\'s room, a WebView\'s name', call(jpart, 'toString', `()${S}`), call(dfs, 'getBlockSizeLong', '()J'), call(dfs, 'getAvailableBytes', '()J') > 0n, stat('Landroid/webkit/WebSettings;', 'getDefaultUserAgent', `(Landroid/content/Context;)${S}`, null).startsWith('Mozilla/5.0 (Linux; Android'));
  define('Ltest/Digest;', { extends: 'Ljava/security/MessageDigest;', fields: { n: 0 }, methods: { '<init>()V': function () { vm.atOnce(this, '<init>', `(${S})V`, 'COUNT'); }, 'engineUpdate([BII)V': function (b, i, n) { this.n += n; }, 'engineDigest()[B': function () { return new Int8Array([this.n]); }, 'engineReset()V': function () { this.n = 0; } } });
  const dg = make('Ltest/Digest;', '()V'); call(dg, 'update', '([B)V', new Int8Array(3)); call(dg, 'update', '([BII)V', new Int8Array(9), 2, 4);
  say('a digest of its own', call(dg, 'getAlgorithm', `()${S}`), call(dg, 'digest', '()[B')[0]);
  // A GLSurfaceView of the application's own hears of its surface before its renderer does (Cut the Rope draws only then).
  const glTold = []; define('Ltest/GLView;', { extends: 'Landroid/opengl/GLSurfaceView;', methods: { 'surfaceCreated(Landroid/view/SurfaceHolder;)V': () => { glTold.push('view'); }, 'surfaceChanged(Landroid/view/SurfaceHolder;III)V': (h, f, w2, h2) => { glTold.push(`sized ${w2 > 0 && h2 > 0}`); } } });
  define('Ltest/Render;', { implements: ['Landroid/opengl/GLSurfaceView$Renderer;'], methods: { 'onSurfaceCreated(Ljavax/microedition/khronos/opengles/GL10;Ljavax/microedition/khronos/egl/EGLConfig;)V': () => { glTold.push('renderer'); }, 'onSurfaceChanged(Ljavax/microedition/khronos/opengles/GL10;II)V': () => { glTold.push('changed'); }, 'onDrawFrame(Ljavax/microedition/khronos/opengles/GL10;)V': () => { glTold.push('drawn'); } } });
  const glv = make('Ltest/GLView;', '(Landroid/content/Context;)V', null); call(glv, 'setRenderer', '(Landroid/opengl/GLSurfaceView$Renderer;)V', make('Ltest/Render;', '()V')); run(it.frame()); run(it.frame());
  say('a GL view told of its surface', glTold.join(', '));
  // A surface of a fixed size (Andor's Trail's map, a tile's pixels): the holder is told of that size, its frame is that size.
  const svTold = []; define('Ltest/Map;', { extends: 'Landroid/view/SurfaceView;', implements: ['Landroid/view/SurfaceHolder$Callback;'], methods: { 'surfaceCreated(Landroid/view/SurfaceHolder;)V': () => {}, 'surfaceChanged(Landroid/view/SurfaceHolder;III)V': (h, f, w, hh) => svTold.push(`${w}x${hh}`), 'surfaceDestroyed(Landroid/view/SurfaceHolder;)V': () => {} } });
  const sv = make('Ltest/Map;', `(${C})V`, act), svh = call(sv, 'getHolder', '()Landroid/view/SurfaceHolder;'); call(svh, 'addCallback', '(Landroid/view/SurfaceHolder$Callback;)V', sv); shown(sv); until(now() + 0.02);
  call(svh, 'setFixedSize', '(II)V', 100, 50); shown(sv); until(now() + 0.02); say('a surface of a fixed size', svTold.join(' '), call(call(svh, 'getSurfaceFrame', '()Landroid/graphics/Rect;'), 'width', '()I'));
  // The lock screen's service (Angry Birds Rio asks it), and EGL's current display and surface once a GL view has drawn.
  const kg = call(act, 'getSystemService', `(${S})${O}`, 'keyguard'), egl10 = stat('Ljavax/microedition/khronos/egl/EGLContext;', 'getEGL', '()Ljavax/microedition/khronos/egl/EGL;');
  say('the lock screen and EGL now', kg.cls.name, call(kg, 'inKeyguardRestrictedInputMode', '()Z'), call(egl10, 'eglGetCurrentDisplay', '()Ljavax/microedition/khronos/egl/EGLDisplay;').cls.name, call(egl10, 'eglGetCurrentSurface', '(I)Ljavax/microedition/khronos/egl/EGLSurface;', 0x3059).cls.name);
  // A semaphore's permits: taken while there are enough, given back, drained.
  { const sem = make('Ljava/util/concurrent/Semaphore;', '(I)V', 2), took = [call(sem, 'tryAcquire', '()Z'), call(sem, 'tryAcquire', '(I)Z', 2), call(sem, 'availablePermits', '()I')];
    call(sem, 'release', '(I)V', 3); call(sem, 'acquire', '(I)V', 2);
    say('a semaphore\'s permits', ...took, call(sem, 'availablePermits', '()I'), call(sem, 'tryAcquire', '(I)Z', 5), call(sem, 'drainPermits', '()I'), call(sem, 'availablePermits', '()I')); }
  const alist = (xs) => { const l = make('Ljava/util/ArrayList;', '()V'); for (const x of xs) call(l, 'add', `(${O})Z`, x); return l; };
  // What Fruit Ninja's libraries count on. A line logged answers the bytes it wrote (priority, tag, message, each ended by a zero).
  say('a line logged answers its bytes', stat('Landroid/util/Log;', 'println', `(I${S}${S})I`, 5, 'Tag', 'héllo'), stat('Landroid/util/Log;', 'w', `(${S}${S})I`, 'T', 'ab'));
  // A reflected array is of its own kind; an empty list has nothing to take away; a Vector's older names.
  { const ctors = call(vm.classObject('Ljava/lang/String;'), 'getConstructors', '()[Ljava/lang/reflect/Constructor;'), none = stat('Ljava/util/Collections;', 'emptyList', '()Ljava/util/List;');
    let added; try { call(none, 'add', `(${O})Z`, 'x'); added = 'added'; } catch (e) { added = vm.thrown(e).cls.name; }
    // An empty list seen unmodifiable (Cut the Rope's billing library makes one as it starts): it refuses to grow too.
    let seen; try { const u = stat('Ljava/util/Collections;', 'unmodifiableList', '(Ljava/util/List;)Ljava/util/List;', none); try { call(u, 'add', `(${O})Z`, 'x'); seen = 'added'; } catch (e) { seen = vm.thrown(e).cls.name; } } catch (e) { seen = String(e.message || e).slice(0, 40); }
    const v = make('Ljava/util/Vector;', '()V'); for (const x of ['a', 'b', 'c']) call(v, 'addElement', `(${O})V`, x); call(v, 'insertElementAt', `(${O}I)V`, 'z', 1); call(v, 'removeElement', `(${O})Z`, 'b'); call(v, 'removeElementAt', '(I)V', 0);
    say('arrays, empty lists, vectors', ctors.desc, call(none, 'removeAll', '(Ljava/util/Collection;)Z', alist(['x'])), call(none, 'remove', `(${O})Z`, 'x'), added, seen, call(v, 'toString', `()${S}`), call(v, 'indexOf', `(${O}I)I`, 'c', 1)); }
  // A .properties file read; bytes pushed back read again first.
  { const pr = make('Ljava/util/Properties;', '()V'); call(pr, 'load', '(Ljava/io/InputStream;)V', make('Ljava/io/ByteArrayInputStream;', '([B)V', Int8Array.from(new TextEncoder().encode('# c\na=1\nb : two \\\n  lines\nc\\u0041 x\n'))));
    const pb = make('Ljava/io/PushbackInputStream;', '(Ljava/io/InputStream;I)V', make('Ljava/io/ByteArrayInputStream;', '([B)V', Int8Array.of(1, 2, 3)), 2), r1 = call(pb, 'read', '()I'); call(pb, 'unread', '(I)V', 9); let full; try { call(pb, 'unread', '([B)V', Int8Array.of(7, 8)); full = 'kept'; } catch (e) { full = vm.thrown(e).cls.name; }
    say('properties and pushed-back bytes', ['a', 'b', 'cA'].map((k) => call(pr, 'getProperty', `(${S})${S}`, k)).join('|'), r1, call(pb, 'read', '()I'), call(pb, 'read', '()I'), full); }
  // Samples written to a track: its least buffer, what a write takes; Apache's HTTP client, its request failing offline.
  { const AT = 'Landroid/media/AudioTrack;', min = stat(AT, 'getMinBufferSize', '(III)I', 22050, 12, 2), t = make(AT, '(IIIIII)V', 3, 22050, 12, 2, min, 1);
    const wrote = call(t, 'write', '([SII)I', new Int16Array(100), 0, 100); call(t, 'play', '()V');
    const hc = make('Lorg/apache/http/impl/client/DefaultHttpClient;', '()V'), get = make('Lorg/apache/http/client/methods/HttpGet;', `(${S})V`, 'http://example.com/a?b'); let sent; try { call(hc, 'execute', '(Lorg/apache/http/client/methods/HttpUriRequest;)Lorg/apache/http/HttpResponse;', get); sent = 'answered'; } catch (e) { sent = vm.thrown(e).cls.name; }
    const form = make('Lorg/apache/http/client/entity/UrlEncodedFormEntity;', '(Ljava/util/List;)V', alist([make('Lorg/apache/http/message/BasicNameValuePair;', `(${S}${S})V`, 'a b', 'c&d')]));
    say('a track and an HTTP client', min, wrote, call(t, 'getPlayState', '()I'), call(get, 'getMethod', `()${S}`), sent, stat('Lorg/apache/http/util/EntityUtils;', 'toString', `(Lorg/apache/http/HttpEntity;)${S}`, form)); }
  // What the Angry Birds of OpenGL ES 2 count on. A stream read by a Scanner (a number, a word, lines, all of it at once with \A).
  { const bytes = (t) => make('Ljava/io/ByteArrayInputStream;', '([B)V', Int8Array.from(new TextEncoder().encode(t))), SC = 'Ljava/util/Scanner;';
    const sc = make(SC, '(Ljava/io/InputStream;)V', bytes('12 ab rest\nsecond\n')), got = [call(sc, 'nextInt', '()I'), call(sc, 'next', `()${S}`), call(sc, 'nextLine', `()${S}`), call(sc, 'nextLine', `()${S}`), call(sc, 'hasNext', '()Z')];
    const whole = call(call(make(SC, '(Ljava/io/InputStream;)V', bytes('a\nb')), 'useDelimiter', `(${S})${SC}`, '\\A'), 'next', `()${S}`);
    say('a scanner', got.join('|'), JSON.stringify(whole)); }
  // Locale's other constants; what goes through a digest stream is digested; a pool's task runs on a thread of its own, with no looper.
  { const LC = find('Ljava/util/Locale;').statics, MD = 'Ljava/security/MessageDigest;', md = stat(MD, 'getInstance', `(${S})${MD}`, 'MD5'), sink = make('Ljava/io/ByteArrayOutputStream;', '()V');
    const dos = make('Ljava/security/DigestOutputStream;', `(Ljava/io/OutputStream;${MD})V`, sink, md); call(dos, 'write', '([BII)V', Int8Array.from([97, 98, 99]), 0, 3);
    const hex = [...call(md, 'digest', '()[B')].map((v) => (v & 255).toString(16).padStart(2, '0')).join('');
    const ex = stat('Ljava/util/concurrent/Executors;', 'newSingleThreadExecutor', '()Ljava/util/concurrent/ExecutorService;'), seen = [];
    define('Ltest/Where;', { implements: ['Ljava/lang/Runnable;'], methods: { 'run()V': () => { seen.push(stat('Ljava/lang/Thread;', 'currentThread', '()Ljava/lang/Thread;').called, stat('Landroid/os/Looper;', 'myLooper', '()Landroid/os/Looper;')); } } });
    call(ex, 'execute', '(Ljava/lang/Runnable;)V', make('Ltest/Where;', '()V')); until(now() + 0.01);
    say('locales, a digest stream, a pool thread', [LC.SIMPLIFIED_CHINESE, LC.CANADA_FRENCH, LC.KOREAN].map((l) => call(l, 'toString', `()${S}`)).join(' '), hex, call(sink, 'size', '()I'), seen[0], seen[1] === null, stat('Landroid/os/Looper;', 'myLooper', '()Landroid/os/Looper;') !== null, call(act, 'isTaskRoot', '()Z')); }
  const TMF = 'Ljavax/net/ssl/TrustManagerFactory;', tmf = stat(TMF, 'getInstance', `(${S})${TMF}`, stat(TMF, 'getDefaultAlgorithm', `()${S}`)); call(tmf, 'init', '(Ljava/security/KeyStore;)V', null);
  const tms = call(tmf, 'getTrustManagers', '()[Ljavax/net/ssl/TrustManager;'), ctx = stat('Ljavax/net/ssl/SSLContext;', 'getInstance', `(${S})Ljavax/net/ssl/SSLContext;`, 'TLS'); call(ctx, 'init', '([Ljavax/net/ssl/KeyManager;[Ljavax/net/ssl/TrustManager;Ljava/security/SecureRandom;)V', null, tms, null);
  let sock; try { call(call(ctx, 'getSocketFactory', '()Ljavax/net/ssl/SSLSocketFactory;'), 'createSocket', `(${S}I)Ljava/net/Socket;`, 'example.com', 443); sock = 'connected'; } catch (e) { sock = vm.thrown(e).cls.name; }
  say('TLS set up, no network', tms.length, vm.isA(tms[0], 'Ljavax/net/ssl/X509TrustManager;'), call(ctx, 'getProtocol', `()${S}`), sock);
  const PIn = 'Landroid/app/PendingIntent;', pend = stat(PIn, 'getBroadcast', '(Landroid/content/Context;ILandroid/content/Intent;I)Landroid/app/PendingIntent;', null, 7, make('Landroid/content/Intent;', '()V'), 0x4000000);
  const alarms = call(act, 'getSystemService', `(${S})${O}`, 'alarm'); call(alarms, 'setExact', '(IJLandroid/app/PendingIntent;)V', 0, 60000n, pend);
  const place = call(act, 'getSystemService', `(${S})${O}`, 'location');
  say('an alarm set, no place known', pend.cls.name, alarms.cls.name, call(place, 'getLastKnownLocation', `(${S})Landroid/location/Location;`, 'gps'), call(place, 'isProviderEnabled', `(${S})Z`, 'gps'));
  const seen2 = []; define('Ltest/Watch;', { implements: ['Landroid/media/MediaPlayer$OnPreparedListener;', 'Landroid/media/MediaPlayer$OnCompletionListener;'], methods: { 'onPrepared(Landroid/media/MediaPlayer;)V': () => { seen2.push('ready'); }, 'onCompletion(Landroid/media/MediaPlayer;)V': () => { seen2.push('ended'); } } });
  const vv = make('Landroid/widget/VideoView;', '(Landroid/content/Context;Landroid/util/AttributeSet;)V', act, null), watch = make('Ltest/Watch;', '()V');
  call(vv, 'setOnPreparedListener', '(Landroid/media/MediaPlayer$OnPreparedListener;)V', watch); call(vv, 'setOnCompletionListener', '(Landroid/media/MediaPlayer$OnCompletionListener;)V', watch); call(vv, 'setVideoPath', `(${S})V`, '/assets/intro.mp4'); until(now() + 0.1);
  call(vv, 'start', '()V'); const during = call(vv, 'isPlaying', '()Z'); until(now() + 0.1); say('a video asked for, not played', seen2.join(' '), during, call(vv, 'isPlaying', '()Z'));
  stat('Landroid/os/Looper;', 'prepare', '()V'); stat('Landroid/os/Looper;', 'loop', '()V'); say('a big number in hex, a looper prepared', fmt);
  // What 2048 and Doodle Jump count on. A file's place moved; a content URI matched; maps and sets that navigate; a bitmap let go of by
  // its canvas, then made over; what AppCompat asks a text view through reflection.
  { const Sg = 'Ljava/lang/String;', B = 'Landroid/graphics/Bitmap;', U = 'Landroid/content/UriMatcher;', cfg = find('Landroid/graphics/Bitmap$Config;').statics.ARGB_8888;
    const m = make(U, '(I)V', -1); call(m, 'addURI', `(${Sg}${Sg}I)V`, 'a.b', 'items', 1); call(m, 'addURI', `(${Sg}${Sg}I)V`, 'a.b', 'items/#', 2);
    const uri = (u) => stat('Landroid/net/Uri;', 'parse', `(${Sg})Landroid/net/Uri;`, u), b = stat(B, 'createBitmap', `(IILandroid/graphics/Bitmap$Config;)${B}`, 4, 3, cfg);
    call(make('Landroid/graphics/Canvas;', `(${B})V`, b), 'setBitmap', `(${B})V`, null); call(b, 'reconfigure', '(IILandroid/graphics/Bitmap$Config;)V', 2, 5, cfg);
    const tv = make('Landroid/widget/TextView;', `(${C})V`, act);
    say('a seek, a URI matched, navigable, a bitmap made over, text asked', find('Landroid/system/OsConstants;').statics.SEEK_SET, stat('Landroid/system/Os;', 'lseek', '(Ljava/io/FileDescriptor;JI)J', null, 5n, 0),
      ['content://a.b/items', 'content://a.b/items/7', 'content://a.b/x'].map((u) => call(m, 'match', '(Landroid/net/Uri;)I', uri(u))).join('|'),
      vm.isA(make('Ljava/util/TreeMap;', '()V'), 'Ljava/util/NavigableMap;'), vm.isA(make('Ljava/util/TreeSet;', '()V'), 'Ljava/util/NavigableSet;'),
      [call(b, 'isMutable', '()Z'), call(b, 'getWidth', '()I'), call(b, 'getHeight', '()I'), call(b, 'getByteCount', '()I')].join('|'),
      call(tv, 'getBreakStrategy', '()I'), call(tv, 'getHorizontallyScrolling', '()Z'), call(call(tv, 'getLayoutAlignment', '()Landroid/text/Layout$Alignment;'), 'name', `()${Sg}`)); }
  // A flipper shows one child at a time, round; a switcher makes its two views; a listener of Android 1's sensors; a colour asked as an int.
  { const g = make('Landroid/widget/ViewFlipper;', `(${C})V`, act), vis = () => [0, 1, 2].map((i) => call(call(g, 'getChildAt', `(I)${V}`, i), 'getVisibility', '()I')).join('');
    for (let i = 0; i < 3; i++) call(g, 'addView', `(${V})V`, make('Landroid/widget/TextView;', `(${C})V`, act));
    const seen = [vis()]; call(g, 'setDisplayedChild', '(I)V', 2); seen.push(vis()); call(g, 'showNext', '()V'); seen.push(vis(), call(g, 'getDisplayedChild', '()I')); call(g, 'showPrevious', '()V'); seen.push(vis());
    define('Ltest/Factory;', { implements: ['Landroid/widget/ViewSwitcher$ViewFactory;'], methods: { [`makeView()${V}`]: () => make('Landroid/widget/TextView;', `(${C})V`, act) } });
    const sw = make('Landroid/widget/TextSwitcher;', `(${C})V`, act); run(vm.call(sw, 'setFactory', '(Landroid/widget/ViewSwitcher$ViewFactory;)V', make('Ltest/Factory;', '()V'))); call(sw, 'setText', `(${CS})V`, 'hi');
    define('Ltest/OldSensor;', { implements: ['Landroid/hardware/SensorListener;'], methods: { 'onSensorChanged(I[F)V': () => {}, 'onAccuracyChanged(II)V': () => {} } });
    const sm = call(act, 'getSystemService', `(${S})${O}`, 'sensor'), ta = call(act, 'obtainStyledAttributes', '([I)Landroid/content/res/TypedArray;', Int32Array.of(ACC));
    say('a flipper, a switcher, old sensors, a colour as an int', seen.join(' '), call(sw, 'getChildCount', '()I'), call(call(call(sw, 'getCurrentView', `()${V}`), 'getText', `()${CS}`), 'toString', `()${S}`),
      call(sm, 'getSensors', '()I'), call(sm, 'registerListener', '(Landroid/hardware/SensorListener;I)Z', make('Ltest/OldSensor;', '()V'), 2), (call(ta, 'getInt', '(II)I', 0, 7) >>> 0).toString(16)); }
  // A thread's loop that waits for the main thread is let go of now and then, as a phone's threads take turns (Doodle Jump's game thread
  // waits so for its surface): it stops counting once the main thread has said so, not at the end.
  { define('Ltest/Flag;'); vm.constants('Ltest/Flag;', { on: 0 }); define('Ltest/Wait;', { methods: { 'static wait v()V': function* () {} } });
    const wide = { 0x71: 3, 0x14: 3, 0x39: 2, 0x35: 2, 0x63: 2, 0xd8: 2 }, laid = (code) => { let at = 0; for (const i of code) { i.pc = at; at += wide[i.op] || 1; i.next = at; } for (const i of code) if (i.to !== undefined) i.to = code[i.to].pc; return code; };
    const insns = [{ op: 0x71, method: { cls: 'Ltest/Wait;', name: 'v', args: [], ret: 'V', sig: '()V' }, regs: [] }, { op: 0x12, a: 0, lit: 0 }, { op: 0x14, a: 2, lit: 100000 },
      { op: 0x63, a: 1, field: { cls: 'Ltest/Flag;', type: 'Z', name: 'on' } }, { op: 0x39, a: 1, to: 8 }, { op: 0xd8, a: 0, b: 0, lit: 1 }, { op: 0x35, a: 0, b: 2, to: 8 }, { op: 0x28, to: 3 }, { op: 0x0f, a: 0 }];
    vm.load([{ desc: 'Ltest/Spin;', access: 1, super: 'Ljava/lang/Object;', interfaces: [], fields: [], methods: [{ cls: 'Ltest/Spin;', name: 'spin', args: [], ret: 'I', sig: '()I', access: 9, static: true, native: false, abstract: false, direct: true, code: { regs: 3, ins: 0, insns: laid(insns), tries: [] } }] }]);
    let counted = null; define('Ltest/Spinner;', { implements: ['Ljava/lang/Runnable;'], methods: { 'wait run()V': function* () { counted = yield* vm.callStatic(find('Ltest/Spin;'), 'spin', '()I'); } } });
    define('Ltest/Setter;', { implements: ['Ljava/lang/Runnable;'], methods: { 'run()V': () => { find('Ltest/Flag;').statics.on = 1; } } });
    call(make('Ljava/lang/Thread;', '(Ljava/lang/Runnable;)V', make('Ltest/Spinner;', '()V')), 'start', '()V'); call(make('Landroid/os/Handler;', '()V'), 'post', '(Ljava/lang/Runnable;)Z', make('Ltest/Setter;', '()V'));
    until(now() + 1); say('a thread that spins lets the others run', counted); }
  // A phone with no other package (Play's checks), a bundle's int handed back boxed, a zone's name, a relative layout's gravity,
  // an intent's own type; a handler of a HandlerThread runs there, not on the main thread (Flurry checks it is not).
  { const Sg = 'Ljava/lang/String;', TZ = 'Ljava/util/TimeZone;', T = 'Ljava/lang/Thread;', R = 'Ljava/lang/Runnable;', LP = 'Landroid/os/Looper;', thrown = (f) => { try { f(); return 'none'; } catch (e) { return e && e.cls ? vm.classOf(e).name.split(/[.$]/).pop() : String(e); } };
    const pm = call(act, 'getPackageManager', '()Landroid/content/pm/PackageManager;'), bun = make('Landroid/os/Bundle;', '()V'); call(bun, 'putInt', `(${Sg}I)V`, 'n', 5);
    const z = stat(TZ, 'getDefault', `()${TZ}`), rl = make('Landroid/widget/RelativeLayout;', `(${C})V`, act); call(rl, 'setGravity', '(I)V', 17);
    const it_ = make('Landroid/content/Intent;', '()V'); call(it_, 'setType', `(${Sg})Landroid/content/Intent;`, 'text/plain');
    const ht = make('Landroid/os/HandlerThread;', `(${Sg})V`, 'w'), h = make('Landroid/os/Handler;', `(${LP})V`, call(ht, 'getLooper', `()${LP}`)); let ran = null;
    define('Ltest/Where;', { implements: [R], methods: { 'run()V': () => { ran = stat(T, 'currentThread', `()${T}`) === ht; } } }); call(h, 'post', `(${R})Z`, make('Ltest/Where;', '()V')); until(now() + 0.1);
    say('no other package, a boxed int, a zone named, gravity, a type, a handler thread', thrown(() => call(pm, 'getPackageInfo', `(${Sg}I)Landroid/content/pm/PackageInfo;`, 'com.android.vending', 0)),
      thrown(() => call(act, 'createPackageContext', `(${Sg}I)${C}`, 'com.google.android.gms', 0)), vm.isA(call(bun, 'get', `(${Sg})${O}`, 'n'), 'Ljava/lang/Integer;') ? 1 : 0,
      call(z, 'getDisplayName', `(ZI)${Sg}`, 0, 0), call(z, 'inDaylightTime', '(Ljava/util/Date;)Z', make('Ljava/util/Date;', '()V')), call(rl, 'getGravity', '()I'),
      call(it_, 'resolveTypeIfNeeded', `(Landroid/content/ContentResolver;)${Sg}`, null), ran ? 1 : 0, stat(LP, 'getMainLooper', `()${LP}`) !== null && call(stat(LP, 'getMainLooper', `()${LP}`), 'getThread', `()${T}`) === stat(T, 'currentThread', `()${T}`) ? 1 : 0); }
  // A relative layout tells a child that fills it EXACTLY in both passes, as Android does (AndEngine's view throws otherwise);
  // AES in CBC with PKCS#5, as an ad library unwraps its settings (SP 800-38A's first block, then a round trip).
  { const B = '[B', SK = 'Ljavax/crypto/spec/SecretKeySpec;', IV = 'Ljavax/crypto/spec/IvParameterSpec;', CI = 'Ljavax/crypto/Cipher;', hex = (h) => Int8Array.from(h.match(/../g).map((x) => parseInt(x, 16))), un = (a) => [...a].map((b) => (b & 255).toString(16).padStart(2, '0')).join('');
    const modes = []; define('Ltest/Exact;', { extends: V, methods: { 'onMeasure(II)V': function (w, h) { modes.push(`${w >>> 30}${h >>> 30}`); call(this, 'setMeasuredDimension', '(II)V', w & 0x3fffffff, h & 0x3fffffff); } } });
    const rl = make('Landroid/widget/RelativeLayout;', `(${C})V`, act), kid = make('Ltest/Exact;', `(${C})V`, act); call(rl, 'addView', `(${V}Landroid/view/ViewGroup$LayoutParams;)V`, kid, make('Landroid/widget/RelativeLayout$LayoutParams;', '(II)V', -1, -1));
    it.stack.push(act); show(rl); it.stack.pop();   // drawn as the activity on top (a test before left another there)
    const key = make(SK, `(${B}Ljava/lang/String;)V`, hex('2b7e151628aed2a6abf7158809cf4f3c'), 'AES'), iv = make(IV, `(${B})V`, hex('000102030405060708090a0b0c0d0e0f')), cipher = (t, m) => { const c = stat(CI, 'getInstance', `(Ljava/lang/String;)${CI}`, t); call(c, 'init', `(ILjava/security/Key;Ljava/security/spec/AlgorithmParameterSpec;)V`, m, key, iv); return c; };
    const one = call(cipher('AES/CBC/NoPadding', 1), 'doFinal', `(${B})${B}`, hex('6bc1bee22e409f96e93d7e117393172a')), sealed = call(cipher('AES/CBC/PKCS5Padding', 1), 'doFinal', `(${B})${B}`, hex('6869'));
    say('a child that fills a relative layout, AES', modes.join(' '), un(one), sealed.length, un(call(cipher('AES/CBC/PKCS5Padding', 2), 'doFinal', `(${B})${B}`, sealed))); }
  // What F-Droid's games asked (SudoQ, Gauguin, Lexica, Blokish): SAX over the same tree, a decoder fed a stream, a
  // relative layout's params of its own, a query bound in the application's CursorFactory (Room's), and smaller pieces.
  { const SAX = 'Lorg/xml/sax/', XB = Int8Array.from(new TextEncoder().encode('<a k="1"><b>hi</b><c/></a>')), IS = 'Ljava/io/InputStream;', got = [], AS = `${SAX}Attributes;`;
    const bytes = (b) => make('Ljava/io/ByteArrayInputStream;', '([B)V', b), kept = [];
    define('Ltest/Sax;', { extends: `${SAX}helpers/DefaultHandler;`, methods: { [`startElement(${S}${S}${S}${AS})V`]: function (u, l, q, a) { const k = call(a, 'getValue', `(${S})${S}`, 'k'); got.push(`+${q}${k ? `(k=${k})` : ''}`); if (k) kept.push(make(`${SAX}helpers/AttributesImpl;`, `(${AS})V`, a)); }, [`endElement(${S}${S}${S})V`]: function (u, l, q) { got.push(`-${q}`); }, 'characters([CII)V': function (c, i, n) { got.push(String.fromCharCode(...c.subarray(i, i + n))); } } });
    const parser = call(stat('Ljavax/xml/parsers/SAXParserFactory;', 'newInstance', '()Ljavax/xml/parsers/SAXParserFactory;'), 'newSAXParser', '()Ljavax/xml/parsers/SAXParser;');
    call(parser, 'parse', `(${IS}${SAX}helpers/DefaultHandler;)V`, bytes(XB), make('Ltest/Sax;', '()V')); const one = got.splice(0).join(' ');
    const reader = stat(`${SAX}helpers/XMLReaderFactory;`, 'createXMLReader', `()${SAX}XMLReader;`); call(reader, 'setContentHandler', `(${SAX}ContentHandler;)V`, make('Ltest/Sax;', '()V')); call(reader, 'parse', `(${SAX}InputSource;)V`, make(`${SAX}InputSource;`, `(${IS})V`, bytes(XB)));
    const CB = 'Ljava/nio/CharBuffer;', BB = 'Ljava/nio/ByteBuffer;', CR = 'Ljava/nio/charset/CoderResult;', dec = call(stat('Ljava/nio/charset/Charset;', 'forName', `(${S})Ljava/nio/charset/Charset;`, 'UTF-8'), 'newDecoder', '()Ljava/nio/charset/CharsetDecoder;');
    const utf = Int8Array.from([0x61, 0xc3, 0xa9, 0xe2, 0x82, 0xac]), feed = (n, room, end) => { const chars = new Uint16Array(room), b = stat(BB, 'wrap', `([B)${BB}`, utf.slice(0, n)), c = stat(CB, 'wrap', `([C)${CB}`, chars), r = call(dec, 'decode', `(${BB}${CB}Z)${CR}`, b, c, end); return `${call(r, 'toString', `()${S}`)}:${String.fromCharCode(...chars.subarray(0, call(c, 'position', '()I')))}:${call(b, 'position', '()I')}`; };
    const rl = make('Landroid/widget/RelativeLayout;', `(${C})V`, act), kid = make(V, `(${C})V`, act); call(rl, 'addView', `(${V}Landroid/view/ViewGroup$LayoutParams;)V`, kid, make('Landroid/widget/LinearLayout$LayoutParams;', '(II)V', -1, -2));
    const Q = 'Landroid/database/sqlite/', DB = `${Q}SQLiteDatabase;`, DRV = `${Q}SQLiteCursorDriver;`, SQ = `${Q}SQLiteQuery;`, CU = 'Landroid/database/Cursor;', FAC = `${Q}SQLiteDatabase$CursorFactory;`;
    define('Ltest/Factory;', { implements: [FAC], methods: { [`newCursor(${DB}${DRV}${S}${SQ})${CU}`]: function (d, drv, t, q) { call(q, 'bindLong', '(IJ)V', 1, 2n); return make(`${Q}SQLiteCursor;`, `(${DRV}${S}${SQ})V`, drv, t, q); } } });
    const db = stat(DB, 'create', `(${FAC})${DB}`, null); call(db, 'execSQL', `(${S})V`, 'CREATE TABLE t (id INTEGER, v TEXT)'); call(db, 'execSQL', `(${S})V`, "INSERT INTO t VALUES (1, 'one'), (2, 'two')");
    const cu = call(db, 'rawQueryWithFactory', `(${FAC}${S}[${S}${S})${CU}`, make('Ltest/Factory;', '()V'), 'SELECT v FROM t WHERE id = ?', null, null); call(cu, 'moveToFirst', '()Z');
    say('SAX, a decoder fed a stream, params, a factory\'s query', one, '|', got.join(' '), call(kept[0], 'getValue', `(I)${S}`, 0), '|', feed(4, 8, 0), feed(3, 1, 0), feed(4, 8, 1), '|', call(kid, 'getLayoutParams', '()Landroid/view/ViewGroup$LayoutParams;').cls.name, '|', cu.cls.name, call(cu, 'getCount', '()I'), call(cu, 'getString', `(I)${S}`, 0));
    const G = 'Landroid/graphics/', RF = `${G}RectF;`, rect = (...n) => make(RF, '(FFFF)V', ...n), m = make(`${G}Matrix;`, '()V'), r = rect(0, 0, 10, 20); call(m, 'setRectToRect', `(${RF}${RF}${G}Matrix$ScaleToFit;)Z`, rect(0, 0, 10, 20), rect(0, 0, 100, 100), find(`${G}Matrix$ScaleToFit;`).statics.CENTER); call(m, 'mapRect', `(${RF})Z`, r);
    const list = make('Ljava/util/concurrent/CopyOnWriteArrayList;', '()V'), added = [call(list, 'addIfAbsent', `(${O})Z`, 'a'), call(list, 'addIfAbsent', `(${O})Z`, 'a')], perm = make('Ljava/lang/RuntimePermission;', `(${S})V`, 'exitVM');
    const tv = make('Landroid/widget/TextView;', `(${C})V`, act); call(tv, 'setText', `(${CS})V`, 'wide words'); const lay = call(tv, 'getLayout', '()Landroid/text/Layout;'), shown = [];
    define('Ltest/Filter;', { extends: 'Landroid/widget/Filter;', methods: { [`performFiltering(${CS})Landroid/widget/Filter$FilterResults;`]: function (c) { const f = make('Landroid/widget/Filter$FilterResults;', '()V'); f.count = String(c).length; return f; }, [`publishResults(${CS}Landroid/widget/Filter$FilterResults;)V`]: function (c, f) { shown.push(`${c}:${f.count}`); } } });
    call(make('Ltest/Filter;', '()V'), 'filter', `(${CS})V`, 'abc'); const pv = call(stat('Landroid/animation/PropertyValuesHolder;', 'ofFloat', `(${S}[F)Landroid/animation/PropertyValuesHolder;`, 'alpha', Float32Array.of(0, 1)), 'clone', '()Landroid/animation/PropertyValuesHolder;');
    const app = make('Landroid/app/Application;', '()V'), wide = call(lay, 'getLineWidth', '(I)F', 0) > 0;
    say('and smaller pieces', [r.left, r.top, r.right, r.bottom].join(','), added.join(''), call(perm, 'getName', `()${S}`), wide, call(lay, 'getLineCount', '()I'), shown.join(), call(pv, 'getPropertyName', `()${S}`), vm.isA(app, 'Landroid/content/ComponentCallbacks;'), vm.isA(act, 'Landroid/content/ComponentCallbacks2;'), vm.isA(tv, 'Landroid/graphics/drawable/Drawable$Callback;'),
      stat('Landroid/os/StrictMode;', 'allowThreadDiskWrites', '()Landroid/os/StrictMode$ThreadPolicy;') !== null, call(stat('Landroid/view/ViewConfiguration;', 'get', `(${C})Landroid/view/ViewConfiguration;`, act), 'getScaledHorizontalScrollFactor', '()F') > 0); }
  // A DEX loaded later (DexClassLoader's) whose method waits: what was made before and now calls it is made again, a generator.
  define('Ltest/Slow;', { methods: { 'static wait v()I': function* () { return 7; } } });
  const ref = (cls, name, args, ret) => ({ cls, name, args, ret, sig: `(${args.join('')})${ret}` }), placed = (code) => { let at = 0; for (const i of code) { i.pc = at; at += i.op === 0x71 ? 3 : i.op === 0x39 ? 2 : 1; i.next = at; } for (const i of code) if (i.to !== undefined) i.to = code[i.to].pc; return code; };
  const method = (cls, name, args, regs, insns) => ({ cls, name, args, ret: 'I', sig: `(${args.join('')})I`, access: 9, static: true, native: false, abstract: false, direct: true, code: { regs, ins: args.length, insns: placed(insns), tries: [] } });
  const klass = (desc, ...methods) => ({ desc, access: 1, super: 'Ljava/lang/Object;', interfaces: [], fields: [], methods });
  vm.load([klass('Ltest/Old;', method('Ltest/Old;', 'outer', ['I'], 2, [{ op: 0x71, method: ref('Ltest/Mid;', 'm', ['I'], 'I'), regs: [1] }, { op: 0x0a, a: 0 }, { op: 0x0f, a: 0 }])),
    klass('Ltest/Mid;', method('Ltest/Mid;', 'm', ['I'], 2, [{ op: 0x39, a: 1, to: 3 }, { op: 0x12, a: 0, lit: 1 }, { op: 0x0f, a: 0 }, { op: 0x71, method: ref('Ltest/Late;', 'l', [], 'I'), regs: [] }, { op: 0x0a, a: 0 }, { op: 0x0f, a: 0 }]))]);
  const before = stat('Ltest/Old;', 'outer', '(I)I', 0);
  vm.load([klass('Ltest/Late;', method('Ltest/Late;', 'l', [], 1, [{ op: 0x71, method: ref('Ltest/Slow;', 'v', [], 'I'), regs: [] }, { op: 0x0a, a: 0 }, { op: 0x0f, a: 0 }]))]);
  say('a DEX loaded later', before, stat('Ltest/Old;', 'outer', '(I)I', 1));
  // An activity's own meta-data and the action its filter answers (Tri Peaks', Lexica's), params told their direction as a
  // view gets them (ConstraintLayout's start and end), a picture beside a text at its bounds (MaterialButton's icon), a
  // message copied (AppCompat's dialog buttons), bytes skipped.
  { const CN = 'Landroid/content/ComponentName;', PM = 'Landroid/content/pm/PackageManager;', AI = 'Landroid/content/pm/ActivityInfo;', LP = 'Landroid/view/ViewGroup$LayoutParams;', MLP = 'Landroid/view/ViewGroup$MarginLayoutParams;';
    const pm = call(act, 'getPackageManager', `()${PM}`), cn = make(CN, `(${S}${S})V`, 'test', 'test.Game'), meta = (f) => { const a = call(pm, 'getActivityInfo', `(${CN}I)${AI}`, cn, f); return a.metaData ? call(a.metaData, 'getString', `(${S})${S}`, 'redirect') : 'none'; };
    define('Ltest/Game;', { extends: 'Landroid/app/Activity;' }); call(act, 'startActivity', '(Landroid/content/Intent;)V', make('Landroid/content/Intent;', `(${S})V`, 'test.PLAY')); until(now() + 1);
    const sent = []; state.openUrl = (u) => sent.push(u); for (const u of ['https://github.com/lexica', 'market://x']) call(act, 'startActivity', '(Landroid/content/Intent;)V', make('Landroid/content/Intent;', `(${S}Landroid/net/Uri;)V`, 'android.intent.action.VIEW', stat('Landroid/net/Uri;', 'parse', `(${S})Landroid/net/Uri;`, u))); until(now() + 1); state.openUrl = null; say('a link to the web', sent.join(), it.stack.at(-1).cls.name);
    const told = []; define('Ltest/LP;', { extends: MLP, methods: { 'resolveLayoutDirection(I)V': function (d) { told.push(d); } } });
    define('Ltest/Group;', { extends: 'Landroid/widget/FrameLayout;', methods: { [`generateLayoutParams(Landroid/util/AttributeSet;)${LP}`]: () => make('Ltest/LP;', '(II)V', -2, -2) } });
    stat(V, 'inflate', `(${C}I${VG})${V}`, act, TOLD, null); const g = make('Ltest/Group;', `(${C})V`, act), k = make(V, `(${C})V`, act);
    call(g, 'addView', `(${V}${LP})V`, k, make('Ltest/LP;', '(II)V', -1, -1)); call(k, 'setLayoutParams', `(${LP})V`, make('Ltest/LP;', '(II)V', -2, -2));
    const GD = 'Landroid/graphics/drawable/GradientDrawable;', DR = 'Landroid/graphics/drawable/Drawable;', pic = make(GD, '()V'), tv = make('Landroid/widget/TextView;', `(${C})V`, act);
    call(pic, 'setSize', '(II)V', 768, 768); call(pic, 'setBounds', '(IIII)V', 0, 0, 42, 42); call(tv, 'setText', `(${CS})V`, 'About'); call(tv, 'setCompoundDrawables', `(${DR}${DR}${DR}${DR})V`, null, pic, null, null);
    call(tv, 'measure', '(II)V', 0x80000000 | 480, 0x80000000 | 854); const tall = call(tv, 'getMeasuredHeight', '()I');
    const M = 'Landroid/os/Message;', h = make('Landroid/os/Handler;', '()V'), m = stat(M, 'obtain', `(Landroid/os/Handler;IIILjava/lang/Object;)${M}`, h, 3, 4, 5, 'o'), copy = stat(M, 'obtain', `(${M})${M}`, m);
    const din = make('Ljava/io/DataInputStream;', '(Ljava/io/InputStream;)V', make('Ljava/io/ByteArrayInputStream;', '([B)V', Int8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9, 10))), skipped = [call(din, 'skipBytes', '(I)I', 3), call(din, 'readByte', '()B'), call(din, 'skipBytes', '(I)I', 100)];
    say('meta-data, an implicit intent, directions, a picture beside, a message, a skip', meta(0x80), meta(0), it.stack.at(-1).cls.name, told.join(''), tall < 200, copy !== m && copy.target === h, copy.what, copy.arg1, copy.arg2, copy.obj, skipped.join()); }
  // A WebView's page in the page's own browser (a browser of the test's here): the page and its address handed over, the
  // application's storage kept in its data and given back, a script's value and an interface's call back in Java, the
  // view's place on the screen.
  { const WV = 'Landroid/webkit/WebView;', VC = 'Landroid/webkit/ValueCallback;', got = []; let o = null;
    state.browser = { open(a) { o = a; return { load: (html, url, kept, names) => got.push(`load ${url} ${html.length} ${JSON.stringify(kept)} ${JSON.stringify(names)}`), eval: (src) => ({ then: (go) => go(JSON.stringify(src.length)) }), close: () => got.push('close') }; } };
    define('Ltest/Bridge;', { methods: { '<init>()V': () => {}, [`say(${S}I)V`]: function (t, n) { got.push(`say ${t} ${n}`); } } });
    define('Ltest/Heard;', { implements: [VC], methods: { '<init>()V': () => {}, [`onReceiveValue(${O})V`]: function (v) { got.push(`value ${v}`); } } });
    const w = make(WV, `(${C})V`, act); call(w, 'addJavascriptInterface', `(${O}${S})V`, make('Ltest/Bridge;', '()V'), 'bridge'); call(w, 'loadUrl', `(${S})V`, 'file:///android_asset/p.html?x=1'); until(now() + 1);
    it.stack.at(-1).content = w; it.ui.again(); run(it.ui.draw()); o.heard({ t: 'store', data: { best: '71' } }); o.heard({ t: 'call', name: 'bridge', m: 'say', args: ['hi', 3] }); o.heard({ t: 'title', title: 'New' }); until(now() + 1);
    call(w, 'evaluateJavascript', `(${S}${VC})V`, '1+1', make('Ltest/Heard;', '()V')); call(w, 'reload', '()V'); until(now() + 1); const at = o.where(); call(w, 'destroy', '()V');
    say('a WebView in the page\'s browser', got.join(' | '), call(w, 'getTitle', `()${S}`), at && at.join(','), o.scale); state.browser = null; }
  // The files beside a page: its scripts and sheets in it as data (a sheet's own addresses read against it), another asked
  // of the application with its type, one it has not, and another page of it.
  { const WV = 'Landroid/webkit/WebView;', got = [], plain = (t) => t.replace(/data:([\w/]+);base64,([\w+/=]*)/g, (m, type, b) => `<${type} ${plain(atob(b))}>`); let o = null;
    state.browser = { open(a) { o = a; return { load: (html, url) => got.push(`${url.slice(22)} ${plain(html)}`), file: (id, f) => got.push(`${id} ${f && `${f.type} ${new TextDecoder().decode(f.data)}`}`), eval: () => ({ then() {} }), close() {} }; } };
    const w = make(WV, `(${C})V`, act); call(w, 'loadUrl', `(${S})V`, 'file:///android_asset/w/q.html'); until(now() + 1);
    it.stack.at(-1).content = w; it.ui.again(); run(it.ui.draw()); for (const [id, u] of [[1, 'g.gif'], [2, 'a.js'], [3, 'none.png']]) o.heard({ t: 'get', id, url: `file:///android_asset/w/${u}` }); o.heard({ t: 'go', url: 'file:///android_asset/w/n.html#k' }); until(now() + 1);
    const peek = make('Ljava/io/ByteArrayInputStream;', '([B)V', Int8Array.from([...'GIF89a'].map((c) => c.charCodeAt(0))));
    say('the files beside a page', got.join(' | '), stat('Ljava/net/URLConnection;', 'guessContentTypeFromStream', `(Ljava/io/InputStream;)${S}`, peek), call(peek, 'read', '()I'), located('layout(location = 1) a.location = window.location; location.reload()')); state.browser = null; }
  // What a Capacitor application asks before its page: Java's split without its trailing empty strings, a path joined
  // as Android joins it, a JSON tokener, cookies of both kinds, the WebView's package and its loader, a request's headers.
  { const U = 'Landroid/net/Uri;', JT = 'Lorg/json/JSONTokener;', CM = 'Landroid/webkit/CookieManager;', PI = 'Landroid/content/pm/PackageInfo;', parts = (t, r) => call(t, 'split', `(${S})[${S}`, r).length;
    const joined = (u, p) => call(stat(U, 'withAppendedPath', `(${U}${S})${U}`, stat(U, 'parse', `(${S})${U}`, u), p), 'getPath', `()${S}`);
    const json = call(make('Lorg/json/JSONObject;', `(${JT})V`, make(JT, `(${S})V`, ' {"a":[1,2]}')), 'toString', `()${S}`);
    const jar = stat(CM, 'getInstance', `()${CM}`); call(jar, 'setCookie', `(${S}${S})V`, 'https://localhost/', 'k=v; Path=/');
    const handler = make('Ljava/net/CookieManager;', '(Ljava/net/CookieStore;Ljava/net/CookiePolicy;)V', null, find('Ljava/net/CookiePolicy;').statics.ACCEPT_ALL); stat('Ljava/net/CookieHandler;', 'setDefault', '(Ljava/net/CookieHandler;)V', handler);
    const pm = call(act, 'getPackageManager', '()Landroid/content/pm/PackageManager;'), pi = call(pm, 'getPackageInfo', `(${S}I)${PI}`, 'com.google.android.webview', 0);
    say('what a Capacitor application asks', parts('/', '/'), parts('', '/'), parts('a//', '/'), parts('/a', '/'), joined('https://localhost', '/'), joined('https://h/x', 'y'), json, call(jar, 'getCookie', `(${S})${S}`, 'https://localhost/p'),
      stat('Ljava/net/CookieHandler;', 'getDefault', '()Ljava/net/CookieHandler;') === handler, pi.versionName, !!stat('Landroid/webkit/WebView;', 'getWebViewClassLoader', '()Ljava/lang/ClassLoader;'),
      call(call(make('Lmirage/Asked;', '()V'), 'getRequestHeaders', '()Ljava/util/Map;'), 'size', '()I')); }
  // What the application keeps for its next run: its preferences as Android's XML (written at commit, read back), a
  // database as a file of SQLite's, a file removed; what an earlier run wrote, there from the start.
  { const SP = 'Landroid/content/SharedPreferences;', ED = 'Landroid/content/SharedPreferences$Editor;', HOME = '/data/data/test', text = (b) => new TextDecoder().decode(b);
    const e = call(call(act, 'getSharedPreferences', `(${S}I)${SP}`, 'game', 0), 'edit', `()${ED}`), set = make('Ljava/util/HashSet;', '()V'); call(set, 'add', `(${O})Z`, 'a<b');
    call(e, 'putInt', `(${S}I)${ED}`, 'best', 71); call(e, 'putString', `(${S}${S})${ED}`, 'who', 'Zoé & co'); call(e, 'putBoolean', `(${S}Z)${ED}`, 'sound', 0); call(e, 'putLong', `(${S}J)${ED}`, 'at', 5000000000n); call(e, 'putFloat', `(${S}F)${ED}`, 'speed', 1.5); call(e, 'putStringSet', `(${S}Ljava/util/Set;)${ED}`, 'seen', set);
    const before = disk.stat(`${HOME}/shared_prefs/game.xml`); call(e, 'commit', '()Z'); const xml = text(disk.read(`${HOME}/shared_prefs/game.xml`)).split('\n').slice(2, -2).map((l) => l.trim()).join(' ');
    disk.write(`${HOME}/shared_prefs/back.xml`, new TextEncoder().encode(`<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n    <int name="n" value="3" />\n    <string name="s">x &amp; y</string>\n    <boolean name="b" value="true" />\n</map>\n`));
    const back = call(act, 'getSharedPreferences', `(${S}I)${SP}`, 'back', 0), got = [call(back, 'getInt', `(${S}I)I`, 'n', 0), call(back, 'getString', `(${S}${S})${S}`, 's', null), call(back, 'getBoolean', `(${S}Z)Z`, 'b', 0)].join(',');
    const db = call(act, 'openOrCreateDatabase', `(${S}ILandroid/database/sqlite/SQLiteDatabase$CursorFactory;)Landroid/database/sqlite/SQLiteDatabase;`, 'g.db', 0, null);
    call(db, 'execSQL', `(${S})V`, 'CREATE TABLE t (a INTEGER PRIMARY KEY, b TEXT UNIQUE)'); call(db, 'execSQL', `(${S})V`, "INSERT INTO t (b) VALUES ('one'), ('two')");
    const f = make('Ljava/io/File;', `(${S})V`, `${HOME}/files/x`); call(make('Ljava/io/File;', `(${S})V`, `${HOME}/files`), 'mkdirs', '()Z'); call(f, 'createNewFile', '()Z'); call(f, 'delete', '()Z');
    const all = disk.saved(HOME), file = all.find((k) => k.path.endsWith('/g.db')), rows = opened(file.data).run('SELECT b FROM t ORDER BY a').rows.flat().join('+');
    let heard = 0; const next = appDisk({ lstat: () => null, list: () => [], read: () => null }, '/a', HOME, '/lib/x86', { kept: all, changed: () => heard++ });
    next.write(`${HOME}/files/y`, new Uint8Array(1)); const gone = all.find((k) => k.path === `${HOME}/files/x`);
    say('what is kept for the next run', !!before, xml, got, text(file.data.subarray(0, 15)), rows, gone && gone.gone, text(next.read(`${HOME}/shared_prefs/game.xml`)).includes('"best" value="71"'), !!next.stat(`${HOME}/files/x`), heard, all.every((k) => !k.data || k.data.buffer !== disk.read(k.path)?.buffer)); }
  return lines;
}

if (import.meta.filename === process.argv[1]) console.log(pieces().join('\n'));
