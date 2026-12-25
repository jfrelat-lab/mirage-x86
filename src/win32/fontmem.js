// fontmem.js — the fonts a program brings with it, and their letters one by one: AddFontMemResourceEx,
// GetFontUnicodeRanges, GetGlyphOutline and MLang's choice of a font (IMLangFontLink). Unity's dynamic fonts are drawn
// so: the game's .ttf handed to GDI, each letter then asked as 65 levels of grey and copied into a texture.
// The outlines are truetype.js's, not hinted. Layouts: wingdi.h, mlang.h.
import { parseTrueType } from './truetype.js';
import { putW } from './modern.js';

const GDI_ERROR = 0xffffffff, E_NOINTERFACE = 0x80004002, E_NOTIMPL = 0x80004001;
const UNK = 'QueryInterface:2 AddRef:0 Release:0';
// The language object and its font link, one object each; the first's own methods (code pages and conversions) refuse.
const VTABLES = {
  IMultiLanguage: `${UNK} GetNumberOfCodePageInfo:1 GetCodePageInfo:2 GetFamilyCodePage:2 EnumCodePages:2 GetCharsetInfo:2 IsConvertible:2 ConvertString:7 ConvertStringToUnicode:6
    ConvertStringFromUnicode:6 ConvertStringReset:0 GetRfc1766FromLcid:2 GetLcidFromRfc1766:2 EnumRfc1766:1 GetRfc1766Info:2 CreateConvertCharset:4`,
  IMLangFontLink: `${UNK} GetCharCodePages:2 GetStrCodePages:5 CodePageToCodePages:2 CodePagesToCodePage:3 GetFontCodePages:3 MapFont:4 ReleaseFont:1 ResetFontMapping:0`,
};
const METHODS = Object.fromEntries(Object.entries(VTABLES).map(([i, s]) => [i, s.trim().split(/\s+/).map((t) => t.split(':'))]));
const IIDS = { 0x275c23e1: 'IMultiLanguage', 0x359f3441: 'IMLangFontLink' };

export function fontMemApis({ st, fillGlyph, textMetrics }) {
  const added = new Map(), covered = new WeakMap();
  let next = 0x0fa00001;
  /** The characters `font` has, as runs [first, count], and how many. */
  const rangesOf = (font) => {
    let r = covered.get(font); if (r) return r;
    r = { runs: [], n: 0 };
    for (let c = 0, run = null; c < 0xffff; c++) { if (!font.has(c)) { run = null; continue; } r.n++; if (run) run[1]++; else r.runs.push(run = [c, 1]); }
    covered.set(font, r); return r;
  };
  const metrics = (x, gm, w, h, ox, oy, inc) => { x.w32(gm, w); x.w32(gm + 4, h); x.w32(gm + 8, ox); x.w32(gm + 12, oy); x.w16(gm + 16, inc); x.w16(gm + 18, 0); };
  // GGO_NATIVE: a header a contour, its curves, every point two 16.16 numbers.
  const native = (g) => {
    const b = [], d = (v) => b.push(v & 255, v >> 8 & 255, v >> 16 & 255, v >>> 24), w = (v) => b.push(v & 255, v >> 8 & 255), pt = ([px, py]) => { d(Math.round(px * 65536)); d(Math.round(py * 65536)); };
    for (const c of g.contours) {
      d(16 + c.curves.reduce((n, v) => n + 4 + 8 * v.pts.length, 0)); d(24); pt(c.start);
      for (const v of c.curves) { w(v.spline ? 2 : 1); w(v.pts.length); v.pts.forEach(pt); }
    }
    return Uint8Array.from(b);
  };
  /**
   * GetGlyphOutline(dc, character, format, GLYPHMETRICS, size, buffer, MAT2): the metrics (0), a bitmap (1), the
   * outline (2), 5, 17 or 65 levels of grey (4, 5, 6). Rows run down, each on 4 bytes. Without a buffer, the size.
   */
  const outline = (x, dc, code, format, gm, size, buf, mat) => {
    const m = textMetrics(dc), eM = (at) => x.r32(mat + at);
    if (!m.font || ![0, 1, 2, 4, 5, 6].includes(format)) return GDI_ERROR;
    if (mat && (eM(0) !== 0x10000 || eM(4) || eM(8) || eM(12) !== 0x10000)) return GDI_ERROR;       // no turning or stretching
    const g = m.font.glyph(code, m.ppem), levels = [0, 0, 0, 0, 4, 16, 64][format];
    metrics(x, gm, g.blackBoxX, g.blackBoxY, g.originX, g.originY, g.cellIncX);
    if (!format) return 0;
    let out;
    if (format === 2) out = native(g);
    else {
      // Grey is what 8 by 8 points in a pixel say, in a glyph eight times the size.
      const k = levels ? 8 : 1, w = g.blackBoxX, h = g.blackBoxY, stride = levels ? (w + 3) & ~3 : ((w + 31) >> 5) * 4;
      out = new Uint8Array(stride * h);
      if (buf && out.length) {
        const bm = { w: w * k, h: h * k, px: new Uint32Array(w * h * k * k) };
        fillGlyph(bm, k === 1 ? g : m.font.glyph(code, m.ppem * k), -g.originX * k, g.originY * k, 1);
        for (let y = 0; y < h; y++) for (let px = 0; px < w; px++) {
          if (!levels) { if (bm.px[y * w + px]) out[y * stride + (px >> 3)] |= 0x80 >> (px & 7); continue; }
          let n = 0; for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) n += bm.px[(y * 8 + j) * bm.w + px * 8 + i];
          out[y * stride + px] = Math.round(n * levels / 64);
        }
      }
    }
    if (!buf) return out.length;
    if (size < out.length) return GDI_ERROR;
    x.write(buf, out); return out.length;
  };

  const objs = new Map(), tables = new Map();
  const make = (x, iface) => {
    if (!tables.has(iface)) {
      const mod = x.win.load('mlang.dll'), ms = METHODS[iface], k = x.abi.slot, v = x.win.heapAlloc(ms.length * k);
      ms.forEach(([n], i) => x.abi.wr(v + k * i, mod.exports.get(`${iface}::${n}`))); tables.set(iface, v);
    }
    const p = x.win.heapAlloc(16); x.abi.wr(p, tables.get(iface)); objs.set(p, { ref: 1 }); return p;
  };
  const give = (x, iid, pp) => { const iface = IIDS[x.r32(iid)] || (x.r32(iid) === 0 ? 'IMultiLanguage' : null); x.abi.wr(pp, iface ? make(x, iface) : 0); return iface ? 0 : E_NOINTERFACE; };
  // One code page's fonts (Latin 1, bit 0) and one font for every character: the program's own.
  const IMPL = {
    QueryInterface: (x, self, iid, pp) => give(x, iid, pp), AddRef: (x, self) => ++objs.get(self >>> 0).ref,
    Release: (x, self) => { const o = objs.get(self >>> 0); if (!o || --o.ref > 0) return o ? o.ref : 0; objs.delete(self >>> 0); return 0; },
    GetCharCodePages: (x, self, ch, p) => { x.w32(p, 1); return 0; },
    GetStrCodePages: (x, self, str, n, prio, p, pn) => { if (p) x.w32(p, 1); if (pn) x.w32(pn, n); return 0; },
    CodePageToCodePages: (x, self, cp, p) => { x.w32(p, 1); return 0; }, CodePagesToCodePage: (x, self, cps, def, p) => { x.w32(p, def || 1252); return 0; },
    GetFontCodePages: (x, self, dc, font, p) => { x.w32(p, 1); return 0; }, MapFont: (x, self, dc, cps, font, p) => { x.w32(p, font); return 0; },
    ReleaseFont: () => 0, ResetFontMapping: () => 0,
  };
  const mlang = {};
  let ord = 1000;
  for (const [iface, ms] of Object.entries(METHODS)) for (const [n, s] of ms) mlang[`${iface}::${n}`] = ['p' + 'p'.repeat(+s), IMPL[n] || (() => E_NOTIMPL), { ordinal: ord++ }];
  (st.coClasses ||= new Map()).set('275c23e2-3747-11d0-9fea-00aa003f8646', give);

  const face = (dc) => { const f = st.gdi.get(st.dcFonts.get(dc)); return (f && f.face) || 'System'; };
  return {
    'gdi32.dll': {
      // The font's faces, from now on found by its family name; its handle, and how many fonts it held.
      AddFontMemResourceEx: ['pupp', (x, p, n, reserved, pn) => {
        let font; try { font = parseTrueType(x.bytes(p, n).slice()); } catch { return 0; }
        const key = font.family.toLowerCase(), h = next++; st.memFonts.set(key, font); added.set(h, { key, font });
        if (pn) x.w32(pn, 1); return h;
      }],
      RemoveFontMemResourceEx: ['p', (x, h) => { const f = added.get(h >>> 0); if (!f) return 0; added.delete(h >>> 0); if (st.memFonts.get(f.key) === f.font) st.memFonts.delete(f.key); return 1; }],
      // A GLYPHSET: its size, 0, the characters, the runs, then each run's first character and length.
      GetFontUnicodeRanges: ['pp', (x, dc, p) => {
        const font = st.dcFont(dc); if (!font) return 0;
        const { runs, n } = rangesOf(font), size = 16 + 4 * runs.length;
        if (p) { [size, 0, n, runs.length].forEach((v, i) => x.w32(p + 4 * i, v)); runs.forEach(([a, k], i) => { x.w16(p + 16 + 4 * i, a); x.w16(p + 18 + 4 * i, k); }); }
        return size;
      }],
      GetGlyphOutlineA: ['puupupp', (x, dc, c, ...a) => outline(x, dc, c & 255, ...a)], GetGlyphOutlineW: ['puupupp', (x, dc, c, ...a) => outline(x, dc, c & 0xffff, ...a)],
      GetTextFaceA: ['pip', (x, dc, n, buf) => { const s = face(dc); if (!buf) return s.length + 1; const t = s.slice(0, Math.max(0, n - 1)); x.write(buf, Uint8Array.from(t + '\0', (c) => c.charCodeAt(0))); return t.length + 1; }],
      GetTextFaceW: ['pip', (x, dc, n, buf) => { const s = face(dc); return buf ? putW(x, buf, n, s) + 1 : s.length + 1; }],
    },
    'mlang.dll': mlang,
  };
}
