// nio.js — java.nio's buffers. A direct one lies in the process's own memory (`guest`), where a library or OpenGL reads
// it by its address; another is a Java array's.

const BO = 'Ljava/nio/ByteOrder;', BUF = 'Ljava/nio/Buffer;', S = 'Ljava/lang/String;';
/** Kind -> its letter, its bytes, its array, and DataView's name for it. */
const KINDS = { Byte: ['B', 1, Int8Array, 'Int8'], Char: ['C', 2, Uint16Array, 'Uint16'], Short: ['S', 2, Int16Array, 'Int16'], Int: ['I', 4, Int32Array, 'Int32'], Long: ['J', 8, BigInt64Array, 'BigInt64'], Float: ['F', 4, Float32Array, 'Float32'], Double: ['D', 8, Float64Array, 'Float64'] };
const cls = (n) => `Ljava/nio/${n}Buffer;`;

export function nio(vm, { guest = null }) {
  const { define, create, find, raise } = vm, none = () => {}, fail = (n) => { throw raise(`Ljava/nio/${n};`); };
  define(BO, { fields: { big: false }, methods: { [`static nativeOrder()${BO}`]: () => LITTLE, [`toString()${S}`]: function () { return this.big ? 'BIG_ENDIAN' : 'LITTLE_ENDIAN'; } } });
  const LITTLE = create(find(BO)), BIG = Object.assign(create(find(BO)), { big: true }); vm.constants(BO, { LITTLE_ENDIAN: LITTLE, BIG_ENDIAN: BIG });
  const chain = (f) => function (...a) { f.apply(this, a); return this; };
  const place = { 'position(I)': chain(function (n) { if (n < 0 || n > this.lim) throw raise('Ljava/lang/IllegalArgumentException;', `Bad position ${n}/${this.lim}`); this.pos = n; }), 'limit(I)': chain(function (n) { if (n < 0 || n > this.cap) throw raise('Ljava/lang/IllegalArgumentException;', `Bad limit ${n}/${this.cap}`); this.lim = n; if (this.pos > n) this.pos = n; }), 'flip()': chain(function () { this.lim = this.pos; this.pos = 0; }), 'rewind()': chain(function () { this.pos = 0; }), 'clear()': chain(function () { this.pos = 0; this.lim = this.cap; }), 'mark()': chain(function () { this.marked = this.pos; }), 'reset()': chain(function () { this.pos = this.marked; }) };
  const returning = (d) => Object.fromEntries(Object.entries(place).map(([k, f]) => [k + d, f]));
  define(BUF, { fields: { a: null, dv: null, off: 0, pos: 0, lim: 0, cap: 0, marked: 0, big: false, ptr: 0, size: 1, array: null, keep: null, direct: false }, methods: { ...returning(BUF), 'position()I': function () { return this.pos; }, 'limit()I': function () { return this.lim; }, 'capacity()I': function () { return this.cap; }, 'remaining()I': function () { return this.lim - this.pos; }, 'hasRemaining()Z': function () { return this.pos < this.lim; }, 'isDirect()Z': function () { return this.direct; }, 'isReadOnly()Z': () => 0, 'hasArray()Z': function () { return !!this.array; }, 'arrayOffset()I': function () { return this.off / this.size; } } });
  /** A buffer of `n` over the bytes `u8` (from `off`), which lie at `ptr` in the process when it is direct. */
  const over = (kind, u8, off, n, { ptr = 0, big = false, array = null, keep = null } = {}) => { const size = KINDS[kind][1]; return Object.assign(create(find(cls(kind))), { dv: new DataView(u8.buffer, u8.byteOffset + off, n * size), a: (u8.byteOffset + off) % size ? null : new KINDS[kind][2](u8.buffer, u8.byteOffset + off, n), u8, off, lim: n, cap: n, size, ptr: ptr ? ptr + off : 0, base: ptr, big, array, keep, direct: !array }); };
  const gone = new FinalizationRegistry((p) => guest.free(p));
  /** Memory of the process whose pages follow each other, so that Java writes it as its own. */
  const direct = (n) => {
    if (!guest) return over('Byte', new Uint8Array(n), 0, n, { big: true }); const lost = []; let p = 0, u8 = null;
    for (let i = 0; i < 8 && !u8; i++) { p = guest.malloc(Math.max(16, n)); u8 = guest.view(p, Math.max(16, n)); if (!u8) lost.push(p); } lost.forEach(guest.free); if (!u8) throw raise('Ljava/lang/OutOfMemoryError;', `${n} bytes in one piece`);
    const keep = {}; gone.register(keep, p); return over('Byte', u8, 0, n, { ptr: p, big: true, keep });
  };
  const bytesOf = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength), wrap = (kind, a, i = 0, n = a.length) => { const b = over(kind, bytesOf(a), 0, a.length, { array: a, big: kind === 'Byte' }); b.pos = i; b.lim = i + n; return b; };
  for (const [kind, [t, size, Arr, view]] of Object.entries(KINDS)) {
    const D = cls(kind), fast = (b) => b.a && (!b.big || size === 1), at = (b, i) => { if (i < 0 || i >= b.lim) throw raise('Ljava/lang/IndexOutOfBoundsException;', `index=${i} out of bounds (limit=${b.lim})`); return i; };
    const get = (b, i) => (fast(b) ? b.a[i] : b.dv[`get${view}`](i * size, !b.big)), set = (b, i, v) => { if (fast(b)) b.a[i] = v; else b.dv[`set${view}`](i * size, v, !b.big); };
    const m = { ...returning(D), [`get()${t}`]: function () { if (this.pos >= this.lim) fail('BufferUnderflowException'); return get(this, this.pos++); }, [`get(I)${t}`]: function (i) { return get(this, at(this, i)); }, [`put(${t})${D}`]: chain(function (v) { if (this.pos >= this.lim) fail('BufferOverflowException'); set(this, this.pos++, v); }), [`put(I${t})${D}`]: chain(function (i, v) { set(this, at(this, i), v); }),
      [`get([${t}II)${D}`]: chain(function (o, i, n) { if (n > this.lim - this.pos) fail('BufferUnderflowException'); if (fast(this)) o.set(this.a.subarray(this.pos, this.pos + n), i); else for (let k = 0; k < n; k++) o[i + k] = get(this, this.pos + k); this.pos += n; }), [`put([${t}II)${D}`]: chain(function (o, i, n) { if (n > this.lim - this.pos) fail('BufferOverflowException'); if (fast(this)) this.a.set(o.subarray(i, i + n), this.pos); else for (let k = 0; k < n; k++) set(this, this.pos + k, o[i + k]); this.pos += n; }),
      [`put(${D})${D}`]: chain(function (o) { const n = o.lim - o.pos; if (n > this.lim - this.pos) fail('BufferOverflowException'); if (fast(this) && fast(o)) this.a.set(o.a.subarray(o.pos, o.lim), this.pos); else for (let k = 0; k < n; k++) set(this, this.pos + k, get(o, o.pos + k)); this.pos += n; o.pos = o.lim; }), [`array()[${t}`]: function () { if (!this.array) throw raise('Ljava/lang/UnsupportedOperationException;'); return this.array; }, [`static allocate(I)${D}`]: (n) => wrap(kind, vm.array(`[${t}`, n)), [`static wrap([${t})${D}`]: (a) => wrap(kind, a), [`static wrap([${t}II)${D}`]: (a, i, n) => wrap(kind, a, i, n),
      [`compact()${D}`]: chain(function () { const n = this.lim - this.pos; this.u8.copyWithin(this.off, this.off + this.pos * size, this.off + this.lim * size); this.pos = n; this.lim = this.cap; }), [`slice()${D}`]: function () { return over(kind, this.u8, this.off + this.pos * size, this.lim - this.pos, { ptr: this.base, big: kind === 'Byte' || this.big, array: this.array, keep: this.keep }); }, [`order()${BO}`]: function () { return this.big ? BIG : LITTLE; }, [`compareTo(${D})I`]: function (o) { for (let i = this.pos, j = o.pos; i < this.lim && j < o.lim; i++, j++) { const a = get(this, i), b = get(o, j); if (a !== b) return a < b ? -1 : 1; } return this.lim - this.pos - (o.lim - o.pos); }, 'equals(Ljava/lang/Object;)Z': function (o) { return !!o && o.cls === this.cls && !vm.call(this, 'compareTo', `(${D})I`, o); } };
    m[`get([${t})${D}`] = function (o) { return m[`get([${t}II)${D}`].call(this, o, 0, o.length); }; m[`put([${t})${D}`] = function (o) { return m[`put([${t}II)${D}`].call(this, o, 0, o.length); };
    for (const n of ['duplicate', 'asReadOnlyBuffer']) m[`${n}()${D}`] = function () { return Object.assign(over(kind, this.u8, this.off, this.cap, { ptr: this.base, big: this.big, array: this.array, keep: this.keep }), { pos: this.pos, lim: this.lim }); };
    if (kind === 'Byte') {
      m[`static allocateDirect(I)${D}`] = direct; m[`order(${BO})${D}`] = chain(function (o) { this.big = o.big; });
      for (const [k, [u, w, , v]] of Object.entries(KINDS)) if (k !== 'Byte') {
        m[`as${k}Buffer()${cls(k)}`] = function () { return over(k, this.u8, this.off + this.pos, Math.floor((this.lim - this.pos) / w), { ptr: this.base, big: this.big, keep: this.keep }); };
        m[`get${k}()${u}`] = function () { if (this.pos + w > this.lim) fail('BufferUnderflowException'); const r = this.dv[`get${v}`](this.pos, !this.big); this.pos += w; return r; }; m[`get${k}(I)${u}`] = function (i) { at(this, i + w - 1); return this.dv[`get${v}`](i, !this.big); };
        m[`put${k}(${u})${D}`] = chain(function (x) { if (this.pos + w > this.lim) fail('BufferOverflowException'); this.dv[`set${v}`](this.pos, x, !this.big); this.pos += w; }); m[`put${k}(I${u})${D}`] = chain(function (i, x) { at(this, i + w - 1); this.dv[`set${v}`](i, x, !this.big); });
      }
    }
    define(D, { extends: BUF, implements: ['Ljava/lang/Comparable;'], methods: m });
  }
  define('Ljava/nio/MappedByteBuffer;', { extends: cls('Byte') });
  /** `n` bytes of the process at `p`, as a library hands them to Java (NewDirectByteBuffer). */
  return { mapped: (bytes) => { const b = direct(bytes.length); b.u8.set(bytes); return Object.assign(b, { cls: find('Ljava/nio/MappedByteBuffer;') }); }, at: (p, n) => { const u8 = guest.view(p, n); if (!u8) throw new Error('mirage-android: a library\'s buffer lies in pages apart'); return over('Byte', u8, 0, n, { ptr: p, big: true }); }, none };
}
