// sparse.js — android.util's arrays with holes (SparseArray, SparseIntArray, SparseBooleanArray, SparseLongArray,
// LongSparseArray): keys kept in order beside their values.
export function sparse(vm) {
  const O = 'Ljava/lang/Object;';
  for (const [n, K, T, none] of [['SparseArray', 'I', O, null], ['LongSparseArray', 'J', O, null], ['SparseIntArray', 'I', 'I', 0], ['SparseBooleanArray', 'I', 'Z', 0], ['SparseLongArray', 'I', 'J', 0n]]) {
    const D = `Landroid/util/${n};`, start = function () { this.k = []; this.v = []; };
    /** Where key `k` is, or ~ where it would go. */
    const at = (a, k) => { let lo = 0, hi = a.k.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (a.k[m] < k) lo = m + 1; else if (a.k[m] > k) hi = m - 1; else return m; } return ~lo; };
    const put = function (k, v) { const i = at(this, k); if (i >= 0) this.v[i] = v; else { this.k.splice(~i, 0, k); this.v.splice(~i, 0, v); } }, drop = function (k) { const i = at(this, k); if (i >= 0) { this.k.splice(i, 1); this.v.splice(i, 1); } }, dropAt = function (i) { this.k.splice(i, 1); this.v.splice(i, 1); };
    const get = function (k, or = none) { const i = at(this, k); return i < 0 ? or : this.v[i]; }, within = (a, l, i) => { if (i < 0 || i >= l.length) throw vm.raise('Ljava/lang/ArrayIndexOutOfBoundsException;', String(i)); return l[i]; };
    vm.define(D, { implements: ['Ljava/lang/Cloneable;'], fields: { k: () => [], v: () => [] }, methods: { '<init>()V': start, '<init>(I)V': start, [`put(${K}${T})V`]: put, [`append(${K}${T})V`]: put, [`get(${K})${T}`]: function (k) { return get.call(this, k); }, [`get(${K}${T})${T}`]: get, [`delete(${K})V`]: drop, 'removeAt(I)V': dropAt, 'size()I': function () { return this.k.length; }, 'clear()V': start,
      [`keyAt(I)${K}`]: function (i) { return within(this, this.k, i); }, [`valueAt(I)${T}`]: function (i) { return within(this, this.v, i); }, [`indexOfKey(${K})I`]: function (k) { return at(this, k); }, [`indexOfValue(${T})I`]: function (v) { return this.v.indexOf(v); }, [`clone()${D}`]: function () { return Object.assign(vm.create(vm.find(D)), { k: [...this.k], v: [...this.v] }); },
      ...(T === O && { [`remove(${K})V`]: drop, [`setValueAt(I${O})V`]: function (i, v) { within(this, this.v, i); this.v[i] = v; } }), 'toString()Ljava/lang/String;': function () { return `{${this.k.map((k, i) => `${k}=${T === O ? vm.atOnce(this.v[i], 'toString', '()Ljava/lang/String;') : T === 'Z' ? !!this.v[i] : this.v[i]}`).join(', ')}}`; } } });
  }
}
