// resources.js — an APK's resources.arsc: its strings, colours, sizes, styles, and the files of its layouts and
// pictures, each in as many configurations as its author gave, of which the phone takes the one that fits it best.
import { stringPool } from './manifest.js';

/** A value's types (Res_value.dataType). */
export const T = { NULL: 0, REFERENCE: 1, ATTRIBUTE: 2, STRING: 3, FLOAT: 4, DIMENSION: 5, FRACTION: 6, DYNAMIC: 7, INT: 0x10, HEX: 0x11, BOOL: 0x12, COLOR: 0x1c, COLOR_LAST: 0x1f };

const RADIX = [1 / 256, 1 / 32768, 1 / 8388608, 1 / 2147483648];       // a dimension's 24-bit mantissa: 23.0, 16.7, 8.15, 0.23
/** A dimension's word in pixels, on a screen of `dpi`: px, dp, sp, pt, in, mm. */
export const pixels = (data, dpi) => { const v = (data & 0xffffff00 | 0) * RADIX[(data >> 4) & 3]; return v * [1, dpi / 160, dpi / 160, dpi / 72, dpi, dpi / 25.4][data & 15]; };
export const asFloat = (data) => new Float32Array(new Uint32Array([data]).buffer)[0];

const text2 = (b, o) => (b[o] ? String.fromCharCode(b[o], b[o + 1]) : '');

/** The phone's language, the browser's: { language, country }, as the applications' Locale and their resources have it. */
export const spoken = () => { try { const l = new Intl.Locale((globalThis.navigator && navigator.language) || 'en-US'); return { language: l.language, country: l.region || '' }; } catch { return { language: 'en', country: 'US' }; } };
/** A language by the code it has now: Android's resources keep Java's old ones. */
const now = (l) => ({ iw: 'he', in: 'id', ji: 'yi' }[l] || l);

/** Does a configuration suit `phone`: { language, country, dpi, width, height (dp), portrait, sdk }? What it does not say suits all. */
function suits(c, p) {
  const small = Math.min(p.width, p.height), size = small >= 720 ? 4 : small >= 600 ? 3 : 2;
  return !c.mcc && !c.mnc && (!c.language || now(c.language) === now(p.language)) && (!c.country || c.country === p.country) && c.sdk <= p.sdk && c.smallest <= small && c.width <= p.width && c.height <= p.height
    && (!c.orientation || c.orientation === (p.portrait ? 1 : 2)) && !(c.touch && c.touch !== 3) && (c.layout & 15) <= size && !((c.layout & 0xc0) === 0x80)
    && !((c.mode & 15) > 1) && !((c.mode & 0x30) === 0x20);
}
/** Of two that suit, whether `a` is the better: Android's order, the first difference decides. */
function better(a, b, p) {
  for (const k of ['language', 'country']) if (!a[k] !== !b[k]) return !!a[k];
  for (const k of ['smallest', 'width', 'height']) if (a[k] !== b[k]) return a[k] > b[k];
  if ((a.layout & 15) !== (b.layout & 15)) return (a.layout & 15) > (b.layout & 15);
  if (a.orientation !== b.orientation) return !!a.orientation;
  if (a.density !== b.density) {                                       // the next density up, before one that would be enlarged
    const of = (d) => d || 160, x = of(a.density), y = of(b.density);
    if (x === 0xfffe || y === 0xfffe) return x === 0xfffe;             // anydpi
    if (x === 0xffff || y === 0xffff) return x === 0xffff;             // nodpi
    if (x !== y) return x >= p.dpi && y >= p.dpi ? x < y : x > y;
  }
  return a.sdk > b.sdk;
}

/**
 * The table in `bytes`, for `phone`. `find(id)`: { type, data, text } of a plain value, or { parent, bag: Map(name's id ->
 * value) } of a style or an array, null when there is none; `value(id)` follows references; `name(id)`: "layout/main";
 * `id(kind, name)`: its number, 0 when unknown.
 */
export function readResources(bytes, phone) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), u8 = (o) => bytes[o], u16 = (o) => v.getUint16(o, true), u32 = (o) => v.getUint32(o, true);
  if (u16(0) !== 2) throw new Error('mirage-android: resources.arsc is not a resource table');
  const types = new Map(); let strings = [];                           // (package << 8 | type) -> { kind, keys, forms: [{ config, entry(i) }] }
  const value = (o) => { const type = u8(o + 3), data = u32(o + 4); return { type, data, text: type === T.STRING ? strings[data] : null }; };
  const entryAt = (o) => {
    const size = u16(o), flags = u16(o + 2);
    if (flags & 8) { const type = flags >> 8, data = u32(o + 4); return { key: size, type, data, text: type === T.STRING ? strings[data] : null }; }   // a compact entry
    if (!(flags & 1)) return { key: u32(o + 4), ...value(o + size) };
    const bag = new Map(), n = u32(o + 12); for (let i = 0, a = o + size; i < n; i++, a += 4 + u16(a + 4)) bag.set(u32(a) || (0x02000000 | i), value(a + 4));   // an array's items may all be named 0: Android goes by their order
    return { key: u32(o + 4), parent: u32(o + 8), bag };
  };
  const type = (o, pkg, kinds, keys) => {
    const t = u8(o + 8), flags = u8(o + 9), n = u32(o + 12), start = o + u32(o + 16), c = o + 20, at = o + u16(o + 2), size = u32(c), has = (k) => size > k;
    const config = { mcc: u16(c + 4), mnc: u16(c + 6), language: text2(bytes, c + 8), country: text2(bytes, c + 10), orientation: u8(c + 12), touch: u8(c + 13), density: u16(c + 14), sdk: has(24) ? u16(c + 24) : 0,
      layout: has(28) ? u8(c + 28) : 0, mode: has(29) ? u8(c + 29) : 0, smallest: has(30) ? u16(c + 30) : 0, width: has(32) ? u16(c + 32) : 0, height: has(34) ? u16(c + 34) : 0 };
    const key = pkg << 8 | t; if (!types.has(key)) types.set(key, { kind: kinds[t - 1], keys, forms: [], count: 0 });
    const to = types.get(key); to.count = Math.max(to.count, n); if (!suits(config, phone)) return;
    let find;
    if (flags & 1) { const m = new Map(); for (let i = 0; i < n; i++) m.set(u16(at + 4 * i), 4 * u16(at + 4 * i + 2)); find = (i) => m.get(i); to.count = Math.max(to.count, ...[...m.keys()].map((k) => k + 1)); }
    else if (flags & 2) find = (i) => { const x = i < n ? u16(at + 2 * i) : 0xffff; return x === 0xffff ? undefined : 4 * x; };
    else find = (i) => { const x = i < n ? u32(at + 4 * i) : 0xffffffff; return x === 0xffffffff ? undefined : x; };
    to.forms.push({ config, entry: (i) => { const e = find(i); return e === undefined ? null : entryAt(start + e); } });
  };
  for (let o = u16(2); o + 8 <= bytes.length;) {
    const kind = u16(o), size = u32(o + 4); if (size < 8) break;
    if (kind === 1) strings = stringPool(bytes, o);
    else if (kind === 0x200) {
      const pkg = u32(o + 8), kinds = stringPool(bytes, o + u32(o + 268)), keys = stringPool(bytes, o + u32(o + 276));
      for (let q = o + u16(o + 2); q + 8 <= o + size;) { const s = u32(q + 4); if (s < 8) break; if (u16(q) === 0x201) type(q, pkg, kinds, keys); q += s; }
    }
    o += size;
  }
  for (const t of types.values()) t.forms.sort((a, b) => (better(a.config, b.config, phone) ? -1 : better(b.config, a.config, phone) ? 1 : 0));
  const cache = new Map(), made = new Map();
  const find = (id) => {
    if (cache.has(id)) return cache.get(id);
    const t = types.get(id >>> 16); let e = null; if (t) for (const f of t.forms) if ((e = f.entry(id & 0xffff))) { if (e.text) made.set(e.text, f.config.density); break; }
    cache.set(id, e); return e;
  };
  const follow = (e) => { for (let i = 0; e && (e.type === T.REFERENCE || e.type === T.DYNAMIC) && i < 20; i++) { if (!e.data) return null; e = find(e.data); } return e; };
  return {
    /** The density a file was made for, by the configuration it is given in: 160 when it says none, 0 when it is not to be scaled. */
    density: (file) => { const d = made.get(file) || 160; return d >= 0xfffe ? 0 : d; },
    find, follow, value: (id) => follow(find(id)),
    name: (id) => { const t = types.get(id >>> 16), e = find(id); return t && e ? `${t.kind}/${t.keys[e.key]}` : null; },
    id: (kind, name) => { for (const [k, t] of types) if (t.kind === kind) for (let i = 0; i < t.count; i++) { const id = (k << 16 | i) >>> 0, e = find(id); if (e && t.keys[e.key] === name) return id; } return 0; },
    ids: function* () { for (const [k, t] of types) for (let i = 0; i < t.count; i++) { const id = (k << 16 | i) >>> 0; if (find(id)) yield id; } },
  };
}
