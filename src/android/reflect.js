// reflect.js — what a program may ask of classes beyond their names: the annotations an application's files keep, with
// their values; where a class was written; types with their parameters; an object that answers for interfaces (Proxy).
const O = 'Ljava/lang/Object;', S = 'Ljava/lang/String;', L = (n) => `Ljava/lang/${n};`, R = (n) => `Ljava/lang/reflect/${n};`, CL = L('Class'), AN = 'Ljava/lang/annotation/Annotation;', TY = R('Type'), TV = R('TypeVariable'), RM = R('Method'), RC = R('Constructor'), RF = R('Field');

/** `kit`: { call, ev, strings(list), signature(s): a type from its signature }. */
export function reflect(vm, { call, ev, signature }) {
  const { define, also, find, raise } = vm, none = () => {}, list = (d, all) => Object.assign([...all], { desc: `[${d}` }), NONE = [];
  const BOX = { Z: 'Boolean', B: 'Byte', S: 'Short', C: 'Character', I: 'Integer', J: 'Long', F: 'Float', D: 'Double' }, boxed = (t, v) => (BOX[t] ? vm.callStatic(find(L(BOX[t])), 'valueOf', `(${t})${L(BOX[t])}`, v) : v === undefined ? null : v), bare = (t, v) => (t === 'V' ? undefined : BOX[t] ? v.value : v);
  const word = (n, a) => vm.atOnce(a, n, n === 'hashCode' ? '()I' : `()${S}`), types = (sig) => sig.slice(1, sig.indexOf(')')).match(/\[*(L[^;]*;|\w)/g) || NONE;

  // ---- annotations: an object of the annotation's interface that answers with the values written ----
  const made = new Map(), dexOf = (d) => { try { return find(d).dex; } catch { return null; } };
  /** A value as a file keeps it, as a method that returns `t` gives it. */
  const real = (t, v) => {
    if (t[0] === '[') { const of = t.slice(1), a = vm.array(t, v.length); v.forEach((x, i) => { a[i] = real(of, x); }); return a; }
    if (v && v.constant) return vm.init(find(v.constant.cls)).statics[vm.fieldOf(v.constant).prop]; if (v && v.type) return vm.classObject(v.type); if (v && v.note) return noted(v); return t === 'J' ? BigInt(v) : t === 'Z' ? (v ? 1 : 0) : v;
  };
  const asks = (d) => (dexOf(d)?.methods || NONE).filter((m) => m.abstract && m.sig.startsWith('()'));
  const noted = (a) => {
    if (!made.has(a.note)) {
      const d = `Lmirage/Note$${made.size};`, fixed = dexOf(a.note)?.standard || {}; made.set(a.note, d);
      define(d, { implements: [a.note], fields: { of: null }, methods: { ...Object.fromEntries(asks(a.note).map((m) => [m.name + m.sig, function () { return real(m.ret, this.of.values[m.name] ?? fixed[m.name]); }])), [`annotationType()${CL}`]: () => vm.classObject(a.note), [`toString()${S}`]: function () { return `@${find(a.note).name}(${asks(a.note).map((m) => `${m.name}=${told(m.ret, vm.call(this, m.name, m.sig))}`).join(', ')})`; }, 'hashCode()I': function () { return asks(a.note).reduce((h, m) => (h + (Math.imul(127, word('hashCode', m.name)) ^ hashed(m.ret, vm.call(this, m.name, m.sig)))) | 0, 0); }, [`equals(${O})Z`]: function (o) { return !!o && o.cls === this.cls && asks(a.note).every((m) => told(m.ret, vm.call(this, m.name, m.sig)) === told(m.ret, vm.call(o, m.name, m.sig))); } } });
    }
    return ev(made.get(a.note), { of: a });
  };
  const told = (t, v) => (t[0] === '[' ? `[${[...v].map((x) => told(t.slice(1), x)).join(', ')}]` : word('toString', boxed(t, v))), hashed = (t, v) => (t[0] === '[' ? [...v].reduce((h, x) => (Math.imul(31, h) + hashed(t.slice(1), x)) | 0, 1) : word('hashCode', boxed(t, v)));
  const kept = (all) => (all || NONE).filter((a) => a.seen === 1 && (dexOf(a.note) || vm.holds(a.note))), handed = (c) => { const all = kept(c.dex && c.dex.notes), up = c.super ? handed(c.super).filter((a) => dexOf(a.note)?.notes?.some((x) => x.note === 'Ljava/lang/annotation/Inherited;') && !all.some((x) => x.note === a.note)) : []; return [...all, ...up]; };
  const asked = (own, all = own) => { const one = (of) => function (k) { const a = of(this).find((x) => x.note === k.of.desc); return a ? noted(a) : null; }; return { [`getAnnotations()[${AN}`]: function () { return list(AN, all(this).map(noted)); }, [`getDeclaredAnnotations()[${AN}`]: function () { return list(AN, own(this).map(noted)); }, [`getAnnotation(${CL})${AN}`]: one(all), [`getDeclaredAnnotation(${CL})${AN}`]: one(own), [`isAnnotationPresent(${CL})Z`]: function (k) { return all(this).some((x) => x.note === k.of.desc); } }; };
  const its = (m) => (m.of.dex ? m.of.dex.methods.find((x) => x.name === (m.name || '<init>') && x.sig === m.sig) : null) || {};
  also(CL, asked((c) => kept(c.of.dex && c.of.dex.notes), (c) => handed(c.of))); also(RF, asked((f) => kept(f.f.notes)));
  for (const d of [RM, RC]) also(d, { ...asked((m) => kept(its(m).notes)), [`getParameterAnnotations()[[${AN}`]: function () { const at = its(this).given || NONE; return list(`[${AN}`, types(this.sig).map((_, i) => list(AN, kept(at[i]).map(noted)))); }, 'isSynthetic()Z': function () { return !!((its(this).access || 0) & 0x1000); }, [`getExceptionTypes()[${CL}`]: function () { return list(CL, (its(this).throws || NONE).map((t) => vm.classObject(t.type))); } });
  also(RM, { [`getDefaultValue()${O}`]: function () { const v = (this.of.dex && this.of.dex.standard || {})[this.name]; return v === undefined ? null : boxed(this.ret, real(this.ret, v)); } });

  // ---- where a class was written, and what it holds ----
  const member = (m) => ev(m.name === '<init>' ? RC : RM, m.name === '<init>' ? { of: find(m.cls), sig: m.sig } : (() => { const of = find(m.cls), x = of.dex && of.dex.methods.find((y) => y.name === m.name && y.sig === m.sig), stat = !!x && x.static; return { on: stat ? of.statics : of.proto, p: vm.id(m.name, m.sig), stat, name: m.name, ret: m.ret, sig: m.sig, flags: x ? x.access : 1, of }; })()), where = (c, init) => { const m = c.of.dex && c.of.dex.inside; return m && (m.name === '<init>') === init ? member(m) : null; };
  also(CL, { [`getEnclosingMethod()${RM}`]: function () { return where(this, false); }, [`getEnclosingConstructor()${RC}`]: function () { return where(this, true); }, 'isLocalClass()Z': function () { const d = this.of.dex; return !!(d && d.inside && d.inner && d.inner.name); }, 'isAnnotation()Z': function () { return !!(this.of.access & 0x2000); }, 'isSynthetic()Z': function () { return !!(this.of.access & 0x1000); }, [`getDeclaredClasses()[${CL}`]: function () { return list(CL, ((this.of.dex && this.of.dex.holds) || NONE).map((t) => vm.classObject(t.type))); }, [`getFields()[${RF}`]: function () { const all = [], add = (c) => { for (const [n, f] of c.fields) if ((f.access ?? 1) & 1 && !all.some((x) => x.f === f)) all.push(ev(RF, { c, f: { ...f }, n })); c.interfaces.forEach(add); if (c.super) add(c.super); }; add(this.of); return list(RF, all); } });

  // ---- types with their parameters: "<T:Ljava/lang/Object;>(Ljava/util/List<TT;>;)TT;", in its parts ----
  const end = (s, i) => { while (s[i] === '[') i++; if (s[i] === 'T') return s.indexOf(';', i) + 1; if (s[i] !== 'L') return i + 1; for (let deep = 0; ; i++) if (s[i] === '<') deep++; else if (s[i] === '>') deep--; else if (s[i] === ';' && !deep) return i + 1; };
  const parts = (s) => { const vars = [], all = []; let i = 0, ret = null; const next = () => { const e = end(s, i), t = s.slice(i, e); i = e; return t; }; if (s[0] === '<') { i = 1; while (s[i] !== '>') { const c = s.indexOf(':', i), v = { name: s.slice(i, c), bounds: [] }; i = c; while (s[i] === ':') { i++; if (s[i] !== ':') v.bounds.push(next()); } vars.push(v); } i++; } if (s[i] === '(') { i++; while (s[i] !== ')') all.push(next()); i++; ret = next(); } else while (i < s.length) all.push(next()); return { vars, all, ret }; };
  const spelt = new Map(), split = (s) => { if (!spelt.has(s)) spelt.set(s, parts(s)); return spelt.get(s); }, vars = (g, by) => list(TV, g ? split(g).vars.map((v) => ev('Lmirage/TypeVariable;', { name: v.name, bounds: v.bounds, by })) : []), plain = (d) => vm.classObject(d);
  also('Lmirage/TypeVariable;', { [`getBounds()[${TY}`]: function () { return list(TY, this.bounds && this.bounds.length ? this.bounds.map(signature) : [plain(O)]); }, [`getGenericDeclaration()${R('GenericDeclaration')}`]: function () { return this.by; }, [`equals(${O})Z`]: function (o) { return !!o && o.cls === this.cls && o.name === this.name && (o.by === this.by || !o.by || !this.by); }, 'hashCode()I': function () { return word('hashCode', this.name); }, [`toString()${S}`]: function () { return this.name; } });
  also(CL, { [`getTypeParameters()[${TV}`]: function () { return vars(this.of.dex && this.of.dex.generic, this); }, [`getGenericSuperclass()${TY}`]: function () { const g = this.of.dex && this.of.dex.generic; return !this.of.super || this.of.access & 0x200 ? null : g ? signature(split(g).all[0]) : plain(this.of.super.desc); }, [`getGenericInterfaces()[${TY}`]: function () { const g = this.of.dex && this.of.dex.generic; return list(TY, g ? split(g).all.slice(1).map(signature) : this.of.interfaces.map((c) => plain(c.desc))); } });
  for (const d of [RM, RC]) also(d, { [`getTypeParameters()[${TV}`]: function () { return vars(its(this).generic, this); }, [`getGenericParameterTypes()[${TY}`]: function () { const g = its(this).generic; return list(TY, g ? split(g).all.map(signature) : types(this.sig).map(plain)); } });
  also(RM, { [`getGenericReturnType()${TY}`]: function () { const g = its(this).generic; return g ? signature(split(g).ret) : plain(this.ret); } });

  // ---- one object for several interfaces: whatever is called on it goes to its handler ----
  const PX = R('Proxy'), IH = R('InvocationHandler'), faces = new Map(), HOW = `(${O}${RM}[${O})${O}`;
  define(PX, { fields: { h: null }, methods: { '<init>()V': none, [`<init>(${IH})V`]: function (h) { this.h = h; }, [`static getInvocationHandler(${O})${IH}`]: (o) => { if (!vm.isA(o, PX)) throw raise(L('IllegalArgumentException'), 'not a proxy instance'); return o.h; }, [`static isProxyClass(${CL})Z`]: (c) => c.of.desc.startsWith('Lmirage/Proxy$'), [`static newProxyInstance(${L('ClassLoader')}[${CL}${IH})${O}`]: (loader, all, h) => {
    const key = [...all].map((c) => c.of.desc).join(); if (!faces.has(key)) faces.set(key, facing([...all].map((c) => c.of), `Lmirage/Proxy$${faces.size};`)); return Object.assign(vm.create(faces.get(key)), { h });
  } } });
  const facing = (all, desc) => {
    const c = define(desc, { extends: PX, implements: all.map((x) => x.desc) }), OBJ = find(O), has = (k, n, sig) => (k.dex && k.dex.methods.some((m) => m.name === n && m.sig === sig) ? k : k.interfaces.map((i) => has(i, n, sig)).find(Boolean));
    const ask = (p) => {
      const [name, sig] = vm.named(p), common = OBJ.proto[p], ret = sig.slice(sig.indexOf(')') + 1), ts = types(sig), of = common ? OBJ : all.map((k) => has(k, name, sig)).find(Boolean) || all[0], m = ev(RM, { on: of.proto, p, stat: false, name, ret, sig, flags: 0x401, of }), given = (a) => (ts.length ? list(O, ts.map((t, i) => boxed(t, a[i]))) : null);
      return vm.waits(p) ? function* (...a) { return bare(ret, yield* call(this.h, 'invoke', HOW, this, m, given(a))); } : function (...a) { return bare(ret, vm.atOnce(this.h, 'invoke', HOW, this, m, given(a))); };
    };
    for (const [n, sig] of [['equals', `(${O})Z`], ['hashCode', '()I'], ['toString', `()${S}`]]) { const p = vm.id(n, sig); c.proto[p] = ask(p); }
    Object.setPrototypeOf(c.proto, new Proxy(find(PX).proto, { get: (t, p, self) => (p in t || typeof p !== 'string' || !vm.named(p) ? Reflect.get(t, p, self) : (c.proto[p] = ask(p))) })); return c;
  };
}
