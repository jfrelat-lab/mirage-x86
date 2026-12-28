// dex.js — a DEX file (an Android application's Java, compiled for Dalvik) read: its classes, fields, methods and their
// code, decoded. The format is Google's "Dalvik Executable format"; dalvik.js makes JavaScript of it.

// Each opcode's format, by ranges: its first and last, and how its 16-bit words are laid out.
const FORMATS = {};
for (const [f, ...rs] of [['10x', 0x00, 0x0e], ['12x', 0x01, 0x04, 0x07, 0x21, [0x7b, 0x8f], [0xb0, 0xcf]], ['11n', 0x12], ['11x', [0x0a, 0x0d], [0x0f, 0x11], 0x1d, 0x1e, 0x27], ['10t', 0x28], ['20t', 0x29], ['30t', 0x2a],
  ['22x', 0x02, 0x05, 0x08], ['32x', 0x03, 0x06, 0x09], ['21t', [0x38, 0x3d]], ['22t', [0x32, 0x37]], ['21s', 0x13, 0x16], ['21h', 0x15, 0x19], ['21c', 0x1a, 0x1c, 0x1f, 0x22, [0x60, 0x6d]], ['31c', 0x1b], ['31i', 0x14, 0x17], ['31t', 0x26, 0x2b, 0x2c], ['51l', 0x18],
  ['23x', [0x2d, 0x31], [0x44, 0x51], [0x90, 0xaf]], ['22c', 0x20, 0x23, [0x52, 0x5f]], ['22s', [0xd0, 0xd7]], ['22b', [0xd8, 0xe2]], ['35c', 0x24, [0x6e, 0x72]], ['3rc', 0x25, [0x74, 0x78]]]) for (const r of rs) { const [a, b] = Array.isArray(r) ? r : [r, r]; for (let o = a; o <= b; o++) FORMATS[o] = f; }

/** Modified UTF-8: a character a sequence, surrogates each on their own, U+0000 in two bytes. */
function mutf8(b, at) {
  let s = '';
  for (;;) { const c = b[at++]; if (!c) return s; s += String.fromCharCode(c < 0x80 ? c : c < 0xe0 ? ((c & 31) << 6) | (b[at++] & 63) : ((c & 15) << 12) | ((b[at++] & 63) << 6) | (b[at++] & 63)); }
}

/** The file's classes: [{ desc, access, super, interfaces, fields: [{ name, type, static, access, value, notes, generic }], methods: [...] }]. */
export function readDex(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), v = new DataView(b.buffer, b.byteOffset, b.length);
  if (String.fromCharCode(...b.subarray(0, 4)) !== 'dex\n') throw new Error('dalvik: not a DEX file');
  const u32 = (o) => v.getUint32(o, true), u16 = (o) => v.getUint16(o, true); let at = 0;
  const uleb = () => { let r = 0, s = 0, c; do { c = b[at++]; r |= (c & 127) << s; s += 7; } while (c & 128); return r >>> 0; };
  const sleb = () => { let r = 0, s = 0, c; do { c = b[at++]; r |= (c & 127) << s; s += 7; } while (c & 128); return s < 32 && c & 64 ? r | (-1 << s) : r; };
  const memo = (f) => { const m = []; return (i) => (m[i] ??= f(i)); };
  const string = memo((i) => { const was = at; at = u32(u32(60) + 4 * i); uleb(); const s = mutf8(b, at); at = was; return s; });
  const type = memo((i) => string(u32(u32(68) + 4 * i)));
  const list = (o) => (o ? Array.from({ length: u32(o) }, (_, i) => type(u16(o + 4 + 2 * i))) : []);
  const proto = memo((i) => { const o = u32(76) + 12 * i, args = list(u32(o + 8)), ret = type(u32(o + 4)); return { args, ret, sig: `(${args.join('')})${ret}` }; });
  const field = memo((i) => { const o = u32(84) + 8 * i; return { cls: type(u16(o)), type: type(u16(o + 2)), name: string(u32(o + 4)) }; });
  const method = memo((i) => { const o = u32(92) + 8 * i; return { cls: type(u16(o)), name: string(u32(o + 4)), ...proto(u16(o + 2)) }; });
  const NOTHING = 0xffffffff;

  /** An encoded_value: a static field's first value, or an annotation's. */
  const value = () => {
    const h = b[at++], t = h & 31, n = (h >> 5) + 1; if (t === 0x1e) return null; if (t === 0x1f) return h >> 5;
    if (t === 0x1c) return Array.from({ length: uleb() }, value); if (t === 0x1d) return note();
    let r = 0n; for (let i = 0; i < n; i++) r |= BigInt(b[at++]) << BigInt(8 * i);
    if (t === 0x10 || t === 0x11) { const d = new DataView(new ArrayBuffer(8)), w = t === 0x10 ? 4 : 8; d.setBigUint64(0, r << BigInt(8 * (8 - n)), true); return w === 4 ? d.getFloat32(4, true) : d.getFloat64(0, true); }
    if (t === 0x17) return string(Number(r)); if (t === 0x18) return { type: type(Number(r)) }; if (t === 0x1b) return { constant: field(Number(r)) };
    return t === 6 ? BigInt.asIntN(8 * n, r) : t === 3 || t >= 0x15 ? Number(r) : Number(BigInt.asIntN(8 * n, r));
  };

  const note = () => ({ note: type(uleb()), values: Object.fromEntries(Array.from({ length: uleb() }, () => [string(uleb()), value()])) });
  /** The annotations of an annotation_set: [{ note: its class, values, seen: 1 when a program may see it }]. */
  const notes = (o) => Array.from({ length: u32(o) }, (_, i) => { at = u32(o + 4 + 4 * i); const seen = b[at++]; return { ...note(), seen }; });

  /** A method's code: { regs, ins, insns: [{ pc, op, ... }], tries: [{ from, to, handlers: [{ type, pc }], all }] }. */
  const code = (o) => {
    const regs = u16(o), ins = u16(o + 2), nTries = u16(o + 6), size = u32(o + 12), base = o + 16, w = (i) => u16(base + 2 * i), sw = (i) => v.getInt16(base + 2 * i, true), s32 = (i) => v.getInt32(base + 2 * i, true);
    const insns = [];
    for (let pc = 0; pc < size;) {
      const w0 = w(pc), op = w0 & 255, hi = w0 >> 8, f = FORMATS[op], i = { pc, op }; let len = +(f || '1')[0];
      if (op === 0 && hi) { pc += hi === 1 ? 4 + 2 * w(pc + 1) : hi === 2 ? 2 + 4 * w(pc + 1) : 4 + ((w(pc + 1) * u32(base + 2 * (pc + 2)) + 1) >> 1); continue; }   // a table, read by the instruction that uses it
      if (!f) throw new Error(`dalvik: opcode 0x${op.toString(16)}`);
      switch (f) {
        case '12x': i.a = hi & 15; i.b = hi >> 4; break; case '11n': i.a = hi & 15; i.lit = (hi << 24) >> 28; break; case '11x': i.a = hi; break;
        case '10t': i.to = pc + ((hi << 24) >> 24); break; case '20t': i.to = pc + sw(pc + 1); break; case '30t': i.to = pc + s32(pc + 1); break;
        case '22x': i.a = hi; i.b = w(pc + 1); break; case '32x': i.a = w(pc + 1); i.b = w(pc + 2); break; case '21t': i.a = hi; i.to = pc + sw(pc + 1); break;
        case '22t': i.a = hi & 15; i.b = hi >> 4; i.to = pc + sw(pc + 1); break; case '21s': i.a = hi; i.lit = sw(pc + 1); break; case '21h': i.a = hi; i.lit = op === 0x15 ? sw(pc + 1) << 16 : BigInt(sw(pc + 1)) << 48n; break;
        case '21c': i.a = hi; i.ref = w(pc + 1); break; case '31c': i.a = hi; i.ref = u32(base + 2 * pc + 2); break; case '31i': i.a = hi; i.lit = s32(pc + 1); break; case '51l': i.a = hi; i.lit = v.getBigInt64(base + 2 * pc + 2, true); break;
        case '31t': i.a = hi; i.table = pc + s32(pc + 1); break; case '23x': i.a = hi; i.b = w(pc + 1) & 255; i.c = w(pc + 1) >> 8; break;
        case '22c': i.a = hi & 15; i.b = hi >> 4; i.ref = w(pc + 1); break; case '22s': i.a = hi & 15; i.b = hi >> 4; i.lit = sw(pc + 1); break; case '22b': i.a = hi; i.b = w(pc + 1) & 255; i.lit = sw(pc + 1) >> 8; break;
        case '35c': { const g = w(pc + 2); i.ref = w(pc + 1); i.regs = [g & 15, (g >> 4) & 15, (g >> 8) & 15, g >> 12, hi & 15].slice(0, hi >> 4); break; }
        case '3rc': i.ref = w(pc + 1); i.regs = Array.from({ length: hi }, (_, k) => w(pc + 2) + k); break;
      }
      if (op === 0x2b) { const t = i.table, n = w(t + 1), k = s32(t + 2); i.cases = Array.from({ length: n }, (_, j) => [k + j, pc + s32(t + 4 + 2 * j)]); }
      if (op === 0x2c) { const t = i.table, n = w(t + 1); i.cases = Array.from({ length: n }, (_, j) => [s32(t + 2 + 2 * j), pc + s32(t + 2 + 2 * n + 2 * j)]); }
      if (op === 0x26) { const t = i.table, width = w(t + 1), n = s32(t + 2); i.data = { width, n, bytes: new Uint8Array(b.subarray(base + 2 * t + 8, base + 2 * t + 8 + width * n)) }; }
      if (op === 0x1a || op === 0x1b) i.string = string(i.ref);
      else if (op === 0x1c || op === 0x1f || op === 0x20 || op === 0x22 || op === 0x23 || op === 0x24 || op === 0x25) i.type = type(i.ref);
      else if (op >= 0x52 && op <= 0x6d) i.field = field(i.ref); else if (op >= 0x6e && op <= 0x78) i.method = method(i.ref);
      if (op === 0x18) len = 5;
      i.next = pc + len; insns.push(i); pc += len;
    }
    const tries = [], t0 = base + 2 * (size + (nTries && size & 1)), h0 = t0 + 8 * nTries;
    for (let k = 0; k < nTries; k++) {
      const o = t0 + 8 * k, from = u32(o); at = h0 + u16(o + 6);
      const n = sleb(), handlers = Array.from({ length: Math.abs(n) }, () => { const t = uleb(), pc = uleb(); return { type: t, pc }; }), all = n <= 0 ? uleb() : -1;
      tries.push({ from, to: from + u16(o + 4), handlers: handlers.map((h) => ({ type: type(h.type), pc: h.pc })), all });
    }
    return { regs, ins, insns, tries };
  };

  const classes = [];
  for (let k = 0; k < u32(96); k++) {
    const o = u32(100) + 32 * k, c = { desc: type(u32(o)), access: u32(o + 4), super: u32(o + 8) === NOTHING ? null : type(u32(o + 8)), interfaces: list(u32(o + 12)), fields: [], methods: [] }, about = u32(o + 20), data = u32(o + 24), first = u32(o + 28);
    if (data) {
      at = data; const [ns, ni, nd, nv] = [uleb(), uleb(), uleb(), uleb()], raw = [];
      for (const [n, stat] of [[ns, true], [ni, false]]) for (let i = 0, id = 0; i < n; i++) { id += uleb(); raw.push([id, stat, uleb()]); }
      const ms = []; for (const [n, direct] of [[nd, true], [nv, false]]) for (let i = 0, id = 0; i < n; i++) { id += uleb(); const access = uleb(), off = uleb(); ms.push([id, access, off, direct]); }
      c.fields = raw.map(([id, stat, access]) => ({ ...field(id), static: stat, access }));
      c.methods = ms.map(([id, access, off, direct]) => { let made; return { ...method(id), access, static: !!(access & 8), native: !!(access & 0x100), abstract: !!(access & 0x400), direct, get code() { return off ? (made ??= code(off)) : null; } }; });
    }
    // Generics are an annotation of the compiler's own: a field's type with its parameters, in pieces.
    if (about) {
      const its = u32(about), inner = its ? notes(its) : [], by = (n) => inner.find((a) => a.note === `Ldalvik/annotation/${n};`)?.values;
      const ic = by('InnerClass'); if (ic) { c.inner = { name: ic.name, access: ic.accessFlags }; } const ec = by('EnclosingClass'); if (ec) c.within = ec.value.type; else if (by('EnclosingMethod')) c.within = (c.inside = method(by('EnclosingMethod').value)).cls;
      if (by('MemberClasses')) c.holds = by('MemberClasses').value; if (by('Signature')) c.generic = by('Signature').value.join(''); if (by('AnnotationDefault')) c.standard = by('AnnotationDefault').value.values;
      c.notes = inner.filter((a) => !a.note.startsWith('Ldalvik/annotation/'));
      const n = u32(about + 4), own = new Map(); for (let i = 0; i < n; i++) own.set(field(u32(about + 16 + 8 * i)).name, u32(about + 20 + 8 * i));
      for (const f of c.fields) if (own.has(f.name)) { const all = notes(own.get(f.name)), g = all.find((a) => a.note === 'Ldalvik/annotation/Signature;'); f.notes = all.filter((a) => a !== g); if (g) f.generic = g.values.value.join(''); }
      const m0 = about + 16 + 8 * n, nm = u32(about + 8), told = (o) => method(u32(o)), of = (m) => c.methods.find((x) => x.name === m.name && x.sig === m.sig);
      for (let i = 0; i < nm; i++) { const m = of(told(m0 + 8 * i)), all = notes(u32(m0 + 8 * i + 4)), own = (k) => all.find((a) => a.note === `Ldalvik/annotation/${k};`)?.values.value; if (!m) continue; m.notes = all.filter((a) => !a.note.startsWith('Ldalvik/annotation/')); if (own('Signature')) m.generic = own('Signature').join(''); if (own('Throws')) m.throws = own('Throws'); }
      for (let i = 0, p0 = m0 + 8 * nm; i < u32(about + 12); i++) { const m = of(told(p0 + 8 * i)), o = u32(p0 + 8 * i + 4); if (m) m.given = Array.from({ length: u32(o) }, (_, k) => { const s = u32(o + 4 + 4 * k); return s ? notes(s) : []; }); }
    }
    if (first) { at = first; const n = uleb(), st = c.fields.filter((f) => f.static); for (let i = 0; i < n; i++) st[i].value = value(); }
    classes.push(c);
  }
  return classes;
}
