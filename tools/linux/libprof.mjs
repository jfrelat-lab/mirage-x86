// libprof.mjs — where an i386 program's instructions go, by library and by function (run.mjs's
// MIRAGE_LXPROF=lib): the guest's EIP looked at every few thousand instructions. The object holding it is
// found in the guest's memory itself: the ELF header below it, its DT_SONAME and dynamic symbols. So one
// can say what a library in JavaScript would spare (docs/ROADMAP.md, "Each part's engine chosen per image").
const PAGE = 4096;

export function libProfile(mc, lx) {
  const objs = new Map(), hits = new Map(); let n = 0;              // pid:page -> object; object -> { n, fns }
  const has = (a) => { try { return lx.phys(a) >= 0; } catch { return false; } };
  const rd = (a, k) => { for (let p = a & ~(PAGE - 1); p < a + k; p += PAGE) if (!has(p)) return null; return lx.rdBytes(a, k); };
  const dv = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
  const read = (base) => {
    const eh = rd(base, 52); if (!eh || eh[4] !== 1) return null;
    const e = dv(eh), ph = rd(base + e.getUint32(28, true), 32 * e.getUint16(44, true)); if (!ph) return null;
    const p = dv(ph), dyn = e.getUint16(16, true) === 3 ? base : 0, o = { name: '', base, syms: [] };
    let d = null;
    for (let i = 0; i < ph.length; i += 32) if (p.getUint32(i, true) === 2) d = rd(dyn + p.getUint32(i + 8, true), p.getUint32(i + 20, true));
    if (!d) return o;
    const t = {}, D = dv(d); for (let i = 0; i + 8 <= d.length; i += 8) { const k = D.getUint32(i, true); if (!k) break; if (!(k in t)) t[k] = D.getUint32(i + 4, true); }
    const at = (v) => (v < dyn ? v + dyn : v), strs = t[5] && rd(at(t[5]), t[10] || 0), str = (i) => { let s = ''; while (strs[i]) s += String.fromCharCode(strs[i++]); return s; };
    if (!strs) return o;
    if (t[14]) o.name = str(t[14]);
    const count = Math.floor((t[5] - t[6]) / 16), sy = t[6] && count > 0 && count < 200000 && rd(at(t[6]), 16 * count);   // the strings follow the symbols
    if (sy) { const Y = dv(sy); for (let i = 0; i < sy.length; i += 16) if ((sy[i + 12] & 15) === 2 && Y.getUint16(i + 14, true)) o.syms.push([dyn + Y.getUint32(i + 4, true), str(Y.getUint32(i, true)), Y.getUint32(i + 8, true)]); }
    if (!o.name) { const f = (lx.elfMaps || []).find((m) => m.at === base && m.path); if (f) o.name = f.path.split('/').pop(); }   // a module has no DT_SONAME
    o.syms.sort((a, b) => a[0] - b[0]);
    return o;
  };
  const objectAt = (a) => {
    const key = `${lx.pid}:${a >>> 12}`; let o = objs.get(key); if (o !== undefined) return o;
    o = null;
    for (let p = (a & ~(PAGE - 1)) >>> 0, i = 0; i < 8192 && has(p); i++, p -= PAGE) { const b = lx.rdBytes(p, 4); if (b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46) { o = read(p); break; } }
    objs.set(key, o); return o;
  };
  const fnAt = (o, a) => { let lo = 0, hi = o.syms.length; while (lo < hi) { const m = (lo + hi) >> 1; if (o.syms[m][0] <= a) lo = m + 1; else hi = m; } const s = o.syms[lo - 1]; return s && (!s[2] || a < s[0] + s[2]) ? s[1] : '?'; };
  return {
    tick() {
      const a = mc.cpu.eip >>> 0, o = objectAt(a), name = o ? o.name || `(${String(lx.exe).split('/').pop()})` : '(no object)', f = o ? fnAt(o, a) : '?';
      let h = hits.get(name); if (!h) hits.set(name, h = { n: 0, fns: new Map() });
      h.n++; h.fns.set(f, (h.fns.get(f) || 0) + 1); n++;
    },
    report() {
      const maps = (lx.elfMaps || []).filter((m) => m.path).map((m) => m.path.replace(/^.*\/(lib|auto)\//, ''));
      const pc = (k) => (100 * k / n).toFixed(1).padStart(5) + ' %';
      return [...hits].sort((a, b) => b[1].n - a[1].n).slice(0, 14).map(([k, h]) => `${pc(h.n)}  ${k.padEnd(26)} ${[...h.fns].sort((a, b) => b[1] - a[1]).slice(0, 7).map(([f, c]) => `${f} ${(100 * c / n).toFixed(1)}`).join(', ')}`).join('\n') + `\nmapped: ${maps.join(' ')}`;
    },
  };
}
