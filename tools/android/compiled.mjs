// compiled.mjs — Android's compiled files, made for tests: a binary XML (a layout, a drawable, a screen of settings) from
// a tree, and a resource table of one package. Only what MIRAGE's readers (src/android/manifest.js, resources.js) read.

/** A string pool (UTF-16), its strings in their order. */
function pool(strings) {
  const body = strings.map((s) => { const b = new DataView(new ArrayBuffer((2 + 2 * s.length + 2 + 3) & ~3)); b.setUint16(0, s.length, true); for (let i = 0; i < s.length; i++) b.setUint16(2 + 2 * i, s.charCodeAt(i), true); return new Uint8Array(b.buffer); });
  const start = 28 + 4 * strings.length, size = start + body.reduce((a, b) => a + b.length, 0), out = new Uint8Array(size), v = new DataView(out.buffer);
  v.setUint16(0, 0x0001, true); v.setUint16(2, 28, true); v.setUint32(4, size, true); v.setUint32(8, strings.length, true); v.setUint32(20, start, true);
  let at = start; body.forEach((b, i) => { v.setUint32(28 + 4 * i, at - start, true); out.set(b, at); at += b.length; });
  return out;
}
const join = (parts) => { const out = new Uint8Array(parts.reduce((a, b) => a + b.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const chunk = (type, header, size) => { const v = new DataView(new ArrayBuffer(size)); v.setUint16(0, type, true); v.setUint16(2, header, true); v.setUint32(4, size, true); return v; };

/** A binary XML of `root`: { name, attrs: { name: value }, children }; a value is a string or a typed { type, data } (resources.js's T); a child that is a string is text (CDATA). */
export function axml(root) {
  const strings = [], index = (s) => { let i = strings.indexOf(s); if (i < 0) i = strings.push(s) - 1; return i; }, parts = [];
  const walk = (n) => {
    if (typeof n === 'string') { const t = chunk(0x0104, 16, 28); t.setUint32(12, 0xffffffff, true); t.setUint32(16, index(n), true); t.setUint16(20, 8, true); t.setUint8(23, 3); t.setUint32(24, index(n), true); parts.push(new Uint8Array(t.buffer)); return; }
    const name = index(n.name), attrs = Object.entries(n.attrs || {}).map(([k, v]) => [index(k), typeof v === 'string' ? { type: 3, data: index(v), raw: index(v) } : { ...v, raw: 0xffffffff }]);
    const e = chunk(0x0102, 16, 36 + 20 * attrs.length); e.setUint32(12, 0xffffffff, true); e.setUint32(16, 0xffffffff, true); e.setUint32(20, name, true); e.setUint16(24, 20, true); e.setUint16(26, 20, true); e.setUint16(28, attrs.length, true);
    attrs.forEach(([k, v], i) => { const a = 36 + 20 * i; e.setUint32(a, 0xffffffff, true); e.setUint32(a + 4, k, true); e.setUint32(a + 8, v.raw, true); e.setUint16(a + 12, 8, true); e.setUint8(a + 15, v.type); e.setUint32(a + 16, v.data >>> 0, true); });
    parts.push(new Uint8Array(e.buffer)); for (const c of n.children || []) walk(c);
    const end = chunk(0x0103, 16, 24); end.setUint32(12, 0xffffffff, true); end.setUint32(16, 0xffffffff, true); end.setUint32(20, name, true); parts.push(new Uint8Array(end.buffer));
  };
  walk(root);
  const body = join([pool(strings), ...parts]), head = chunk(0x0003, 8, 8 + body.length);
  return join([new Uint8Array(head.buffer, 0, 8), body]);
}

/**
 * A resource table of package 0x7f with one type (`kind`, its number `type`), its entries in their order: { key, value }
 * (a typed value) or { key, bag: [[name, value]] }; a value { text } is a string, put in the table's own pool. `lang`: the language they are for.
 */
export function arsc(kind, type, entries, lang = '') {
  const strings = [], text = (v) => (v.text === undefined ? v : { type: 3, data: strings.push(v.text) - 1 }), keys = entries.map((e) => e.key);
  const blobs = entries.map((e) => {
    if (!e.bag) { const v = text(e.value), b = new DataView(new ArrayBuffer(16)); b.setUint16(0, 8, true); b.setUint32(4, keys.indexOf(e.key), true); b.setUint16(8, 8, true); b.setUint8(11, v.type); b.setUint32(12, v.data >>> 0, true); return new Uint8Array(b.buffer); }
    const b = new DataView(new ArrayBuffer(16 + 12 * e.bag.length)); b.setUint16(0, 16, true); b.setUint16(2, 1, true); b.setUint32(4, keys.indexOf(e.key), true); b.setUint32(12, e.bag.length, true);
    e.bag.forEach(([n, value], i) => { const v = text(value), a = 16 + 12 * i; b.setUint32(a, n >>> 0, true); b.setUint16(a + 4, 8, true); b.setUint8(a + 7, v.type); b.setUint32(a + 8, v.data >>> 0, true); }); return new Uint8Array(b.buffer);
  });
  const CONFIG = 64, header = 20 + CONFIG, start = header + 4 * entries.length, t = chunk(0x0201, header, start + blobs.reduce((a, b) => a + b.length, 0)), tb = new Uint8Array(t.buffer);
  t.setUint8(8, type); t.setUint32(12, entries.length, true); t.setUint32(16, start, true); t.setUint32(20, CONFIG, true); [...lang].forEach((c, i) => t.setUint8(28 + i, c.charCodeAt(0)));
  let at = 0; blobs.forEach((b, i) => { t.setUint32(header + 4 * i, at, true); tb.set(b, start + at); at += b.length; });
  const kinds = pool([...Array(type - 1).fill(''), kind]), named = pool(keys), PKG = 288, p = chunk(0x0200, PKG, PKG + kinds.length + named.length + tb.length);
  p.setUint32(8, 0x7f, true); p.setUint32(268, PKG, true); p.setUint32(276, PKG + kinds.length, true);
  const pkg = join([new Uint8Array(p.buffer).subarray(0, PKG), kinds, named, tb]), global = pool(strings), head = chunk(0x0002, 12, 12 + global.length + pkg.length); head.setUint32(8, 1, true);
  return join([new Uint8Array(head.buffer, 0, 12), global, pkg]);
}
