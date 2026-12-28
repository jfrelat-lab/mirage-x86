// bidi.js — which way a text goes: android.text.TextDirectionHeuristics, and java.text.Bidi's runs of one way.
const A = (n) => `Landroid/text/${n};`, HD = A('TextDirectionHeuristic');

export function bidi(vm) {
  const { define, create, find } = vm; if (!vm.holds(HD)) define(HD).access = 0x200;
  // ---- which way a text goes: by its first strong letter, by any of the other way, or as it is told ----
  const HS = A('TextDirectionHeuristics'), CC = 'Ljava/lang/CharSequence;', RIGHT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/, STRONG = /\p{L}/u, ways = { LTR: () => 0, RTL: () => 1, LOCALE: () => 0, FIRSTSTRONG_LTR: (t) => { for (const c of t) if (STRONG.test(c)) return RIGHT.test(c) ? 1 : 0; return 0; }, FIRSTSTRONG_RTL: (t) => { for (const c of t) if (STRONG.test(c)) return RIGHT.test(c) ? 1 : 0; return 1; }, ANYRTL_LTR: (t) => (RIGHT.test(t) ? 1 : 0) };
  define('Lmirage/Way;', { implements: [HD], fields: { way: null }, methods: { [`isRtl(${CC}II)Z`]: function (s, i, n) { return this.way(String(vm.call(s, 'toString', '()Ljava/lang/String;')).slice(i, i + n)); }, 'isRtl([CII)Z': function (a, i, n) { return this.way(String.fromCharCode(...a.subarray(i, i + n))); } } });
  define(HS); vm.constants(HS, Object.fromEntries(Object.entries(ways).map(([k, way]) => [k, Object.assign(create(find('Lmirage/Way;')), { way })])));
  // ---- java.text.Bidi: the runs of a text that has letters of both ways ----
  const BI = 'Ljava/text/Bidi;', kindOf = (c) => (RIGHT.test(c) ? 'R' : /\p{L}/u.test(c) ? 'L' : /[0-9\u0660-\u0669]/.test(c) ? 'E' : 'N');
  /** Unicode's rules, without the marks that embed: [from, to, level]. */
  const runsOf = (t, base) => {
    const n = t.length, k = [...Array(n).keys()].map((i) => kindOf(t[i])), own = base & 1 ? 'R' : 'L', out = []; let strong = own;
    for (let i = 1; i < n - 1; i++) if (/[,.:/+\-\u00a0]/.test(t[i]) && k[i - 1] === 'E' && k[i + 1] === 'E') k[i] = 'E';   // 1,234.5
    for (let i = 0; i < n; i++) if (k[i] === 'N' && /[#$%\u00a2-\u00a5\u00b0\u00b1\u20a0-\u20cf]/.test(t[i])) { let j = i; while (j < n && k[j] === 'N' && /[#$%\u00a2-\u00a5\u00b0\u00b1\u20a0-\u20cf]/.test(t[j])) j++; if (k[j] === 'E' || k[i - 1] === 'E') k.fill('E', i, j); }
    for (let i = 0; i < n; i++) if (k[i] === 'E') { if (strong === 'L') k[i] = 'L'; } else if (k[i] !== 'N') strong = k[i];
    const side = (c) => (c === undefined ? own : c === 'E' ? 'R' : c);
    for (let i = 0; i < n; i++) if (k[i] === 'N') { let j = i; while (j < n && k[j] === 'N') j++; const a = side(k[i - 1]), b = side(k[j]); k.fill(a === b ? a : own, i, j); i = j - 1; }
    for (let i = n; i-- && /[\s]/.test(t[i]);) k[i] = own;
    for (let i = 0; i < n; i++) { const l = base & 1 ? (k[i] === 'R' ? base : base + 1) : k[i] === 'L' ? base : k[i] === 'R' ? base + 1 : base + 2, last = out.at(-1); if (last && last[2] === l) last[1]++; else out.push([i, i + 1, l]); }
    return out;
  };
  const based = (t, f) => (f === 0 ? 0 : f === 1 ? 1 : f === -1 ? ways.FIRSTSTRONG_RTL(t) : ways.FIRSTSTRONG_LTR(t));
  define(BI, { fields: { t: '', base: 0, runs: null }, methods: { '<init>(Ljava/lang/String;I)V': function (t, f) { this.t = t; this.base = based(t, f); this.runs = runsOf(t, this.base); }, '<init>([CI[BIII)V': function (a, i, e, k, n, f) { this.t = String.fromCharCode(...a.subarray(i, i + n)); this.base = based(this.t, f); this.runs = runsOf(this.t, this.base); }, 'static requiresBidi([CII)Z': (a, i, n) => (RIGHT.test(String.fromCharCode(...a.subarray(i, n))) ? 1 : 0),
    'getRunCount()I': function () { return this.runs.length; }, 'getRunStart(I)I': function (i) { return this.runs[i][0]; }, 'getRunLimit(I)I': function (i) { return this.runs[i][1]; }, 'getRunLevel(I)I': function (i) { return this.runs[i][2]; }, 'getLevelAt(I)I': function (i) { const r = this.runs.find((x) => i >= x[0] && i < x[1]); return r ? r[2] : this.base; }, 'getLength()I': function () { return this.t.length; }, 'getBaseLevel()I': function () { return this.base; }, 'baseIsLeftToRight()Z': function () { return this.base & 1 ? 0 : 1; }, 'isLeftToRight()Z': function () { return !(this.base & 1) && this.runs.every((r) => !(r[2] & 1)) ? 1 : 0; }, 'isRightToLeft()Z': function () { return this.base & 1 && this.runs.every((r) => r[2] & 1) ? 1 : 0; }, 'isMixed()Z': function () { return new Set(this.runs.map((r) => r[2] & 1)).size > 1 ? 1 : 0; },
    [`createLineBidi(II)${BI}`]: function (a, b) { const o = create(find(BI)); return Object.assign(o, { t: this.t.slice(a, b), base: this.base, runs: this.runs.filter((r) => r[1] > a && r[0] < b).map((r) => [Math.max(a, r[0]) - a, Math.min(b, r[1]) - a, r[2]]) }); },
    'static reorderVisually([BI[Ljava/lang/Object;II)V': (l, i, o, k, n) => { const lv = [...l.subarray(i, i + n)], v = o.slice(k, k + n), top = Math.max(...lv, 0); for (let e = top; e > 0; e--) for (let a = 0; a < n; a++) if (lv[a] >= e) { let b = a; while (b < n && lv[b] >= e) b++; const q = v.slice(a, b).reverse(), w = lv.slice(a, b).reverse(); for (let j = a; j < b; j++) { v[j] = q[j - a]; lv[j] = w[j - a]; } a = b; } v.forEach((x, j) => { o[k + j] = x; }); } } });
  vm.also(A('TextUtils'), { [`static getChars(${CC}II[CI)V`]: (s, a, b, d, k) => { const t = String(vm.call(s, 'toString', '()Ljava/lang/String;')); for (let i = a; i < b; i++) d[k + i - a] = t.charCodeAt(i); } });
}
