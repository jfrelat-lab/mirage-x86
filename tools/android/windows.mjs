// windows.mjs — what an application lays over its own window and how what it draws takes its colours, asked piece by piece
// as pieces.mjs does: menus that drop, dialogs it fills itself, links under a finger, pages, rows that are ticked, addresses.
import { phone } from './pieces.mjs';
import { through, coloured } from '../../src/android/tint.js';
import { Tape } from '../../src/android/recorded.js';
import { toUtf, fromUtf } from '../../src/android/jni.js';

const S = 'Ljava/lang/String;', CS = 'Ljava/lang/CharSequence;', O = 'Ljava/lang/Object;', C = 'Landroid/content/Context;', V = 'Landroid/view/View;', LP = 'Landroid/view/ViewGroup$LayoutParams;', W = (n) => `Landroid/widget/${n};`, D = (n) => `Landroid/graphics/drawable/${n};`, DR = D('Drawable'), PO = 'Landroid/graphics/PorterDuff$Mode;', CL = 'Landroid/content/res/ColorStateList;', RC = 'Landroid/graphics/Rect;';

export function windows() {
  const { vm, it, act, sheet, lines, say, run, until, call, make, stat, show, now } = phone(), { define, find, create } = vm, at = (d) => create(find(d)), I = '()I', Z = '()Z', tap = (x, y) => { it.touch('down', x, y); until(now() + 0.02); it.touch('up', x, y); until(now() + 0.02); };
  const words = (t, size = 20) => { const v = make(W('TextView'), `(${C})V`, act); call(v, 'setTextSize', '(IF)V', 0, size); call(v, 'setText', `(${CS})V`, t); return v; }, box = (v) => ['Left', 'Top', 'Width', 'Height'].map((k) => call(v, `get${k}`, I)).join(), seen = () => { run(it.ui.draw()); return sheet.said.map(([s, x, y]) => `${s}@${Math.round(x)},${Math.round(y)}`).join(' '); };

  // ---- a menu that drops from a button ----
  const PW = W('PopupWindow'), GONE = W('PopupWindow$OnDismissListener'), heard = []; define('Ltest/Gone;', { implements: [GONE], methods: { 'onDismiss()V': () => { heard.push('gone'); } } }); define('Ltest/Tap;', { implements: ['Landroid/view/View$OnClickListener;'], methods: { [`onClick(${V})V`]: (v) => { heard.push(`tap ${v.text}`); } } });
  const root = make(W('FrameLayout'), `(${C})V`, act), under = words('under'); call(under, 'setOnClickListener', '(Landroid/view/View$OnClickListener;)V', at('Ltest/Tap;')); call(root, 'addView', `(${V}${LP})V`, under, make(W('FrameLayout$LayoutParams'), '(II)V', 100, 40)); show(root);
  const inside = words('inside'); call(inside, 'setOnClickListener', '(Landroid/view/View$OnClickListener;)V', at('Ltest/Tap;')); const p = make(PW, `(${V}IIZ)V`, inside, 200, 60, true); call(p, 'setBackgroundDrawable', `(${DR})V`, make(D('ColorDrawable'), '(I)V', -1)); call(p, 'setOnDismissListener', `(${GONE})V`, at('Ltest/Gone;'));
  call(p, 'showAsDropDown', `(${V}II)V`, under, 10, 5); const open = seen(); tap(50, 60); tap(300, 700); say('a menu', open, '/', heard.join(', '), call(p, 'isShowing', Z), '/', seen()); heard.length = 0;
  call(p, 'showAtLocation', `(${V}III)V`, under, 0x55, 0, 0); const corner = seen(); it.ui.back ? run(it.ui.back()) : 0; call(p, 'dismiss', '()V'); say('in a corner', corner, call(p, 'isShowing', Z));

  // ---- a window handed to the window manager ----
  const WM = 'Landroid/view/WindowManager;', WL = 'Landroid/view/WindowManager$LayoutParams;', wm = call(act, 'getWindowManager', `()${WM}`), wl = make(WL, '(IIIII)V', 120, 30, 2, 8, -3); wl.gravity = 0x33; wl.x = 40; wl.y = 200; const own = words('floats'); call(wm, 'addView', `(${V}${LP})V`, own, wl); const one = seen(); wl.y = 300; call(wm, 'updateViewLayout', `(${V}${LP})V`, own, wl); const two = seen(); call(wm, 'removeView', `(${V})V`, own); say('a window of its own', one, '/', two, '/', seen());

  // ---- a dialog it fills ----
  const DI = 'Landroid/app/Dialog;', order = []; define('Ltest/Box;', { extends: DI, methods: { ...Object.fromEntries([['onStart', '()V'], ['onStop', '()V']].map(([n, s]) => [n + s, () => { order.push(n); }])), 'onCreate(Landroid/os/Bundle;)V': function () { order.push('onCreate'); vm.call(this, 'setContentView', `(${V})V`, words('filled')); } } });
  const box_ = create(find('Ltest/Box;'), `(${C})V`, act); call(box_, 'show', '()V'); until(now() + 0.05); const said = seen().split(' ').map((w) => w.split('@')[0]).join(' '); call(box_, 'dismiss', '()V'); until(now() + 0.05); say('a dialog', order.join(' '), said, '/', seen());

  // ---- links ----
  const SB = 'Landroid/text/SpannableStringBuilder;', LK = 'Landroid/text/style/ClickableSpan;', LM = 'Landroid/text/method/LinkMovementMethod;', MM = 'Landroid/text/method/MovementMethod;'; define('Ltest/Link;', { extends: LK, methods: { [`onClick(${V})V`]: () => { heard.push('link'); } } }); heard.length = 0;
  const t = make(SB, `(${CS})V`, 'read this now'); call(t, 'setSpan', `(${O}III)V`, at('Ltest/Link;'), 5, 9, 0x21); const link = words(t), wide = find('Landroid/graphics/Paint;') && 10; show(link); const spot = (() => { for (let x = 0; x < 200; x++) if (it.ui.letterAt(link, x, 10) === 6) return x; return -1; })(); tap(spot, 10); const before = heard.length; call(link, 'setMovementMethod', `(${MM})V`, stat(LM, 'getInstance', `()${MM}`)); show(link); tap(spot, 10); tap(2, 10); say('a link', before, heard.join(), spot > 0); void wide;

  // ---- a page ----
  const WV = 'Landroid/webkit/WebView;', WC = 'Landroid/webkit/WebViewClient;', RQ = 'Landroid/webkit/WebResourceRequest;', page = make(WV, `(${C})V`, act), told = []; define('Ltest/Client;', { extends: WC, methods: { [`onPageFinished(${WV}${S})V`]: (v, u) => { told.push(u); }, [`shouldOverrideUrlLoading(${WV}${RQ})Z`]: () => 0 } }); call(page, 'setWebViewClient', `(${WC})V`, at('Ltest/Client;'));
  const put = (b, h) => { call(page, 'loadDataWithBaseURL', `(${S}${S}${S}${S}${S})V`, b, h, 'text/html', 'utf-8', null); until(now() + 0.05); }; put('file:///android_asset/a/', '<title>One</title><h1>Head</h1><p>first</p>'); const title = call(page, 'getTitle', `()${S}`); put('file:///android_asset/a/', '<title>Two</title><p>second</p>'); const back = call(page, 'canGoBack', Z), next = call(page, 'canGoForward', Z), drawn = show(page).split(' ').map((w) => w.split('@')[0]).join(' '); call(page, 'goBack', '()V'); until(now() + 0.05); say('a page', title, drawn, `${back}${next}`, call(page, 'getTitle', `()${S}`), `${call(page, 'canGoBack', Z)}${call(page, 'canGoForward', Z)}`, told.length);
  const MT = 'Landroid/webkit/MimeTypeMap;', mt = stat(MT, 'getSingleton', `()${MT}`); say('kinds of file', call(mt, 'getMimeTypeFromExtension', `(${S})${S}`, 'png'), call(mt, 'getExtensionFromMimeType', `(${S})${S}`, 'text/html'), call(mt, 'getMimeTypeFromExtension', `(${S})${S}`, 'nope'), stat(MT, 'getFileExtensionFromUrl', `(${S})${S}`, 'http://a.b/c.d/e.jpeg?x=1#f'));

  // ---- rows that are ticked ----
  const LV = W('ListView'), AA = W('ArrayAdapter'), chosen = (mode, ...rows) => { const l = make(LV, `(${C})V`, act); call(l, 'setAdapter', `(${W('ListAdapter')})V`, make(AA, `(${C}I[${O})V`, act, 0x01090003, Object.assign(vm.array(`[${O}`, 4), ['a', 'b', 'c', 'd']))); call(l, 'setChoiceMode', '(I)V', mode); show(l); for (const [i, on] of rows) call(l, 'setItemChecked', '(IZ)V', i, on); const k = call(l, 'getCheckedItemPositions', '()Landroid/util/SparseBooleanArray;'); return `${call(l, 'getCheckedItemPosition', I)} ${call(l, 'getCheckedItemCount', I)} ${[0, 1, 2, 3].map((i) => (k ? call(k, 'get', '(I)Z', i) : '-')).join('')}`; };
  say('ticked', [chosen(1, [1, true], [2, true]), chosen(2, [0, true], [3, true], [0, false], [1, true]), chosen(0)].join(' / '));

  // ---- pictures: their margins, their colours, the state of what bears them ----
  const pads = (d) => { const r = make(RC, '()V'); call(d, 'getPadding', `(${RC})Z`, r); return [r.left, r.top, r.right, r.bottom].join(); }, sq = () => make(D('ColorDrawable'), '(I)V', 0xff00ff00 | 0), inner = make(D('InsetDrawable'), `(${DR}IIII)V`, sq(), 1, 2, 3, 4), outer = make(D('InsetDrawable'), `(${DR}I)V`, inner, 10); say('set in', pads(inner), pads(outer), pads(sq()));
  const hex = (c) => (c >>> 0).toString(16), RED = 0x80ff0000 | 0; say('coloured', ...['SRC_IN', 'MULTIPLY', 'SRC_ATOP', 'SRC'].map((mode) => hex(coloured(0xff808080, { ink: RED, mode }))), through([0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 10], 1, 2, 3, 250).join());
  const states = []; define('Ltest/Follows;', { extends: V, methods: { 'drawableStateChanged()V': function () { states.push([...vm.call(this, 'getDrawableState', '()[I')].map((n) => n.toString(16)).sort().join('+')); }, 'onCreateDrawableState(I)[I': function (n) { const a = find(V).proto[vm.id('onCreateDrawableState', '(I)[I')].call(this, n + 1); return this.more ? vm.callStatic(find(V), 'mergeDrawableStates', '([I[I)[I', a, Int32Array.of(0x010100a0)) : a; } } });
  const f = create(find('Ltest/Follows;'), `(${C})V`, act); show(f); seen(); call(f, 'setEnabled', '(Z)V', false); seen(); call(f, 'setEnabled', '(Z)V', true); f.more = true; call(f, 'refreshDrawableState', '()V'); say('it follows', states.map((s) => s.split('+').filter((n) => n !== '0').join('+')).join(' '));
  const laid = []; define('Ltest/Laid;', { extends: V, methods: { 'onLayout(ZIIII)V': (n, l, tt, r, b) => { laid.push([l, tt, r, b].join()); } } }); show(create(find('Ltest/Laid;'), `(${C})V`, act)); say('told where it is', laid.join(' '));

  // ---- a drawing played again ----
  const tape = new Tape({ measureText: () => ({ width: 1 }) }), ops = [], g = new Proxy({ getTransform: () => 'base' }, { get: (o, k) => o[k] || ((...a) => { ops.push(`${String(k)}(${a.join()})`); }), set: (o, k, v) => { ops.push(`${String(k)}=${v}`); return true; } }); tape.save(); tape.fillStyle = 'red'; tape.fillRect(0, 0, 5, 6); tape.restore(); const kept = tape.fillStyle; tape.play(g); say('played again', ops.join(' '), kept);

  // ---- addresses, and text for a library ----
  const U = 'Landroid/net/Uri;', BU = 'Landroid/net/Uri$Builder;', u = stat(U, 'parse', `(${S})${U}`, 'http://me@host.org:81/a%20b/c?q=x+y&r=%C3%A9&q=2#end'), get = (n, ...a) => call(u, n, a.length ? `(${S})${S}` : `()${S}`, ...a); say('an address', ['getScheme', 'getAuthority', 'getHost', 'getPath', 'getEncodedPath', 'getLastPathSegment', 'getQuery', 'getFragment'].map((n) => get(n)).join('|'), call(u, 'getPort', I), get('getQueryParameter', 'q'), get('getQueryParameter', 'r'), get('getQueryParameter', 'z'));
  let b = call(stat(U, 'parse', `(${S})${U}`, 'content://p/x'), 'buildUpon', `()${BU}`); b = call(b, 'appendPath', `(${S})${BU}`, 'a/b c'); b = call(b, 'appendQueryParameter', `(${S}${S})${BU}`, 'k', 'é&1'); say('one made', call(call(b, 'build', `()${U}`), 'toString', `()${S}`), stat(U, 'encode', `(${S}${S})${S}`, 'a/b:c', '/'), stat(U, 'decode', `(${S})${S}`, '%C3%97+'), call(stat(U, 'parse', `(${S})${U}`, 'mailto:a@b'), 'isOpaque', Z));
  const utf = (s) => [...toUtf(s)].map((c) => c.charCodeAt(0).toString(16)).join(' '); say('modified UTF-8', utf('a\u00d7\u20ac'), '/', utf('\0'), '/', utf('\u{1f600}'), fromUtf(toUtf('a\0\u00d7\u20ac\u{1f600}')) === 'a\0\u00d7\u20ac\u{1f600}');
  return lines;
}

if (import.meta.filename === process.argv[1]) console.log(windows().join('\n'));
