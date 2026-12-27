// common.js — what the Win32 DLLs of src/win32/api.js share: the window state, the code page's
// strings, the language, and win32Apis's first part (the state every DLL reads: files, strings, waits).
import { parseTrueType } from './truetype.js';
import { resourceLang } from './classic.js';
import { windowManager } from './wm.js';
import { fontFiles } from './fontfiles.js';

export const NOT = (dll, name, sig = '') => [sig, () => { throw new Error(`mirage-win32: ${dll}!${name} is not implemented`); }];

/** The process's window and its GL context, as the APIs below share them. */
/*
 * The faces Windows XP answers with another (HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\
 * FontSubstitutes, as XP installs it): a program that asks for "Times" gets Times New Roman. luxo4k (2009)
 * writes its title in "times".
 */
export const FONT_SUBSTITUTES = { times: 'times new roman', helvetica: 'arial', 'ms shell dlg': 'microsoft sans serif', 'ms shell dlg 2': 'tahoma' };

function windowState(fonts = {}) {
  const st = { hwnd: 0x10010, hdc: 0x1001, hglrc: 0x10000, w: 640, h: 480, mode: null, lastSwap: 0, keys: new Set(), msgs: [] };
  // GDI's objects (fonts, DCs) by handle; the font selected into each DC.
  st.gdi = new Map(); st.dcFonts = new Map();
  // The stock fonts (GetStockObject 10-17): OEM_FIXED_FONT, ANSI_FIXED_FONT, ANSI_VAR_FONT, SYSTEM_FONT,
  // DEVICE_DEFAULT_FONT, SYSTEM_FIXED_FONT, DEFAULT_GUI_FONT -- the last the one dialogs are drawn in
  // (MS Shell Dlg 8 points: 11 pixels at 96 dpi).
  [[10, 'courier new', -12, 400, 1], [11, 'courier new', -12, 400, 1], [12, 'ms sans serif', -11, 400, 2], [13, 'system', -13, 700, 2],
    [14, 'system', -13, 700, 2], [16, 'courier new', -13, 400, 1], [17, 'ms shell dlg', -11, 400, 2]]
    .forEach(([i, face, height, weight, pitch]) => st.gdi.set(0x01900010 + i, { kind: 'font', face, height, weight, pitch, charset: 1 }));
  let next = 0x0a0a0001;
  st.newHandle = (kind, props) => { const hnd = next++; st.gdi.set(hnd, { kind, ...props }); return hnd; };
  // The outlines of the font selected into `hdc` (src/win32/truetype.js), or null: `fonts` holds a face's
  // .ttf under its lower-case name ("tahoma", "tahoma:bold" for a weight of 600 or more).
  // A program's own fonts first (AddFontMemResourceEx, src/win32/fontmem.js).
  const parsed = new Map(); st.memFonts = new Map();
  // A DC with no font selected draws in SYSTEM_FONT (GetStockObject 13), as Windows' do: Spider's score.
  st.dcFont = (hdc) => {
    const f = st.gdi.get(st.dcFonts.get(hdc) ?? 0x0190001d);
    if (!f) return null;
    // No face named: the font mapper's choice by pitch -- FIXED_PITCH (1) Courier New, else Arial; on a
    // Japanese system MS Gothic first (Cave Story names none until its Config.dat does).
    const faces = f.face ? [f.face.toLowerCase()] : [...(st.acp === 932 ? ['ms gothic'] : []), (f.pitch & 3) === 1 ? 'courier new' : 'arial'];
    if (FONT_SUBSTITUTES[faces[0]]) faces.push(FONT_SUBSTITUTES[faces[0]]);
    // ...and, of the faces this machine has none, Arial (the mapper's nearest for MS Sans Serif, System).
    const key = [...faces, 'arial'].flatMap((face) => [f.weight >= 600 ? `${face}:bold` : null, face]).find((k) => k && (st.memFonts.has(k) || fonts[k]));
    if (!key) return null;
    if (st.memFonts.has(key)) return st.memFonts.get(key);
    if (!parsed.has(key)) parsed.set(key, parseTrueType(fonts[key]));
    return parsed.get(key);
  };
  // The faces this machine has, as EnumFonts lists them: each regular .ttf, its family name from its 'name' table.
  st.fontFaces = () => Object.keys(fonts).filter((k) => !k.includes(':')).map((k) => {
    if (!parsed.has(k)) parsed.set(k, parseTrueType(fonts[k]));
    const font = parsed.get(k); return { key: k, family: font.family || k, font };
  });
  // The face the window manager writes captions and menus in: Tahoma's (MS Sans Serif's) stand-in, Arial's.
  st.uiFont = (bold) => {
    const key = [...(bold ? ['tahoma:bold', 'arial:bold'] : []), 'tahoma', 'arial'].find((k) => fonts[k]);
    if (!key) return null;
    if (!parsed.has(key)) parsed.set(key, parseTrueType(fonts[key]));
    return parsed.get(key);
  };
  return st;
}


const GM_DLS_SIZE = 3440660;
// A string read a byte a character (x.str) written back the same way, in the program's code page: through
// TextEncoder, a window's "©" came back as UTF-8's two bytes ("Â©" on Diablo's title screen).
// x.str decodes as Windows-1252 (WHATWG's "latin1"): 80h-9Fh are characters beyond 255 ("€"), mapped back.
const CP1252 = new Map([...new TextDecoder('latin1').decode(Uint8Array.from({ length: 32 }, (_, i) => 0x80 + i))].map((c, i) => [c.charCodeAt(0), 0x80 + i]));
export const ansi = (s) => Uint8Array.from(s, (c) => { const u = c.charCodeAt(0); return u < 256 ? u : CP1252.get(u) ?? 0x3f; });
// A block grown in place when it fits, else moved: the old contents copied, what grows zeroed if asked.
export function reAlloc(x, p, n, zero) {
  if (!p) { const q = x.win.heapAlloc(n); if (zero) x.write(q, new Uint8Array(n)); return q; }
  const old = x.win.heapSize(p);
  if (n <= old) return p;
  const q = x.win.heapAlloc(n);
  x.write(q, x.bytes(p, old)); if (zero) x.write(q + old, new Uint8Array(n - old));
  x.win.heapFree(p); return q;
}

/*
 * The Windows language (LANGID) of a browser's language tag ("fr-FR" -> 40Ch), when the machine's code
 * page can write it: a Western system (1252) takes English, French, German, Spanish...; a Japanese one
 * (932) Japanese. Else English (United States), 409h -- a Chinese menu on a 1252 system is unreadable.
 */
const LANGIDS = { en: [0x409, 1252], 'en-gb': [0x809, 1252], fr: [0x40c, 1252], 'fr-ca': [0xc0c, 1252], 'fr-be': [0x80c, 1252], 'fr-ch': [0x100c, 1252],
  de: [0x407, 1252], 'de-at': [0xc07, 1252], 'de-ch': [0x807, 1252], es: [0xc0a, 1252], 'es-mx': [0x80a, 1252], it: [0x410, 1252], pt: [0x816, 1252], 'pt-br': [0x416, 1252],
  nl: [0x413, 1252], sv: [0x41d, 1252], da: [0x406, 1252], fi: [0x40b, 1252], nb: [0x414, 1252], no: [0x414, 1252], is: [0x40f, 1252], ca: [0x403, 1252],
  ja: [0x411, 932], ko: [0x412, 949], 'zh-cn': [0x804, 936], 'zh-tw': [0x404, 950], zh: [0x804, 936], ru: [0x419, 1251], pl: [0x415, 1250], cs: [0x405, 1250],
  hu: [0x40e, 1250], el: [0x408, 1253], tr: [0x41f, 1254] };
export function langIdOf(tag, codepage = 1252) {
  const t = String(tag || '').toLowerCase(), e = LANGIDS[t] || LANGIDS[t.split('-')[0]];
  return e && e[1] === (codepage === 932 ? 932 : 1252) ? e[0] : 0x409;
}
/** A LANGID's name, as Windows writes it: "fr-CA", and "fr-FR" for the language alone. */
const REGIONS = { en: 'US', da: 'DK', sv: 'SE', ca: 'ES', ja: 'JP', ko: 'KR', zh: 'CN', cs: 'CZ', el: 'GR' };
export function localeName(id) {
  const tag = (Object.entries(LANGIDS).find(([, v]) => v[0] === id) || ['en'])[0], [lang, region] = tag.split('-');
  return lang + '-' + (region || REGIONS[lang] || (lang === 'nb' ? 'NO' : lang)).toUpperCase();
}

// The OpenGL extensions opengl32.dll names besides PRISM's own: GL_ARB_multitexture, as every Windows
// driver had by 1999. Warcraft III (2002) enables its texture coordinates for unit 0, then disables
// them for unit 1 -- without the extension, on unit 0, and its menu's text was drawn without them
// (only the text's black shadow showed).
export const WIN32_GL_EXTENSIONS = ['GL_ARB_multitexture'];

// A part of win32Apis (src/win32/api.js): its code as it was there, the names it reads from the parts before it
// (and after it, bound once they exist) taken from `shared`, the ones others read put back in it.
export function windowStatePart(shared) {
  const { fonts, codepage, lang, desk, env, disk, files, stdin } = shared;
  const st = windowState(fonts);
  // The system's code page (GetACP): 1252, a Western Windows XP's, or 932, a Japanese one's -- what the
  // ANSI calls' bytes mean, Shift-JIS there (Cave Story's text, 2004). An image's `machine.codepage`.
  st.acp = codepage === 932 ? 932 : 1252;
  // The user's language (LANGID): the visitor's browser's (langIdOf), the one a program's resources are
  // taken in when it has several (findResource) and GetUserDefaultLangID's. English (United States) else.
  st.lang = lang; resourceLang.id = lang;
  const sjis = new TextDecoder('shift_jis');
  /** Bytes of the system's code page as UTF-16 code units. */
  st.ansiDecode = (b) => (st.acp === 932 ? [...sjis.decode(b)].flatMap((c) => { const v = c.codePointAt(0); return v > 0xffff ? [0xd800 + ((v - 0x10000) >> 10), 0xdc00 + ((v - 0x10000) & 0x3ff)] : [v]; }) : [...b]);
  const wm = windowManager(st);                                       // the screen the window sits on (src/win32/wm.js)
  // The desktop's size, "800x600" (the page's choice, an image's machine.desktop): 1024x768 otherwise.
  { const [dw, dh] = String(desk || '').split('x').map(Number); if (dw >= 320 && dh >= 200) st.desk = { w: dw, h: dh }; }
  st.files = [];                                                      // handle - 4000h -> { f, pos }
  st.env = new Map(Object.entries({ USERNAME: 'mirage', COMPUTERNAME: 'MIRAGE', ...env }).map(([k, v]) => [k.toUpperCase(), String(v)]));   // the environment beyond PATH; the names GetUserName and GetComputerName give
  st.envBlock = () => ['PATH=C:\\WINDOWS\\system32', ...[...st.env].map(([k, v]) => `${k}=${v}`), '', ''].join('\0');
  st.events = new Map(); st.dcBitmaps = new Map(); st.dcStates = new Map();
  // Kernel objects -- events, mutexes, waitable timers -- by handle, numbered from 200000h in fours as
  // Windows' handles are (they took 3000h + n, and a game's two thousandth event met a mutex's constant
  // handle, then the files' at 4000h); a name table, shared, so that a second CreateEvent of a name opens
  // the first.
  st.kNames = new Map();
  st.newEvent = (rec) => { const h = 0x200000 + 4 * (st.eventNext = (st.eventNext | 0) + 1); st.events.set(h, rec); return h; };
  const dcState = (hdc) => { let d = st.dcStates.get(hdc); if (!d) st.dcStates.set(hdc, d = { bkMode: 2, bkColor: 0xffffff, textColor: 0 }); return d; };
  // A DC's font in pixels: its em (lfHeight < 0 is the character height, > 0 the cell's), its ascent
  // and descent as the font's win metrics give them.
  const textMetrics = (hdc) => {
    const f = st.gdi.get(st.dcFonts.get(hdc) ?? 0x0190001d) || { height: 16, weight: 400 }, font = st.dcFont(hdc);
    const asc = font ? font.winAscent : 0.8, desc = font ? font.winDescent : 0.2, em = font ? font.em : 1;
    const h = f.height || 16, ppem = h < 0 ? -h : Math.max(1, Math.round(h * em / (asc + desc)));
    const ascent = Math.round(asc * ppem / em), descent = Math.round(desc * ppem / em);
    return { font, ppem, ascent, descent, height: ascent + descent, avg: Math.max(1, Math.round(ppem / 2)), max: ppem, weight: f.weight || 400 };
  };
  // A string's characters as GDI draws it: the bytes of the font's character set -- SHIFTJIS_CHARSET
  // (128), or DEFAULT_CHARSET (1) on a system whose code page is Shift-JIS, decoded as Shift-JIS; else
  // each byte its own character (Windows-1252's letters are Unicode's below 256 but for 80-9F).
  const textChars = (hdc, b) => {
    const f = st.gdi.get(st.dcFonts.get(hdc)), cs = f ? f.charset : 1;
    return cs === 128 || (cs === 1 && st.acp === 932) ? [...sjis.decode(b)].map((c) => c.codePointAt(0)) : [...b];
  };
  const fillRect = (bm, x0, y0, x1, y1, c) => {
    for (let y = Math.max(0, y0); y < Math.min(bm.h, y1); y++) bm.px.fill(c, y * bm.w + Math.max(0, x0), y * bm.w + Math.max(0, Math.min(bm.w, x1)));
  };
  // A glyph's outline (truetype.js: y up, origin at the pen) filled at pixel centres, nonzero winding.
  // Dropout control, as TrueType's rasterizers do: an outer contour thinner than a pixel row and between
  // two rows' centres (the hyphen of Arial at 8 points, AVS's "-" button) is filled on its nearest row,
  // a span between two pixels' centres on its nearest pixel; they were left out, the hyphen not drawn.
  const fillGlyph = (bm, g, ox, oy, c) => {
    const edges = [], outlines = [];
    for (const ct of g.contours) {
      let p = ct.start;
      const pts = [[ox + p[0], oy - p[1]]];
      const line = (q) => { if (p[1] !== q[1]) edges.push([ox + p[0], oy - p[1], ox + q[0], oy - q[1]]); pts.push([ox + q[0], oy - q[1]]); p = q; };
      for (const cv of ct.curves) {
        if (!cv.spline) { for (const q of cv.pts) line(q); continue; }
        const pts = cv.pts;                                            // off-curve points, then the end on the curve
        for (let i = 0; i < pts.length - 1; i++) {
          const c1 = pts[i], end = i === pts.length - 2 ? pts[i + 1] : [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2], a = p;
          for (let k = 1; k <= 8; k++) { const t = k / 8, u = 1 - t; line([u * u * a[0] + 2 * u * t * c1[0] + t * t * end[0], u * u * a[1] + 2 * u * t * c1[1] + t * t * end[1]]); }
        }
      }
      line(ct.start);
      outlines.push(pts);
    }
    if (!edges.length) return;
    const ys = edges.flatMap((e) => [e[1], e[3]]);
    for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(bm.h - 1, Math.ceil(Math.max(...ys))); y++) {
      const yc = y + 0.5, xs = [];
      for (const [x0, y0, x1, y1] of edges) {
        if ((y0 <= yc && y1 > yc) || (y1 <= yc && y0 > yc)) xs.push([x0 + (yc - y0) * (x1 - x0) / (y1 - y0), y1 > y0 ? 1 : -1]);
      }
      xs.sort((a, b) => a[0] - b[0]);
      let wind = 0;
      for (let i = 0; i < xs.length - 1; i++) {
        wind += xs[i][1];
        if (!wind) continue;
        const a = Math.ceil(xs[i][0] - 0.5), b = Math.ceil(xs[i + 1][0] - 0.5);
        if (a >= b) { const X = Math.floor((xs[i][0] + xs[i + 1][0]) / 2); if (X >= 0 && X < bm.w && xs[i + 1][0] > xs[i][0]) bm.px[y * bm.w + X] = c; continue; }
        for (let X = Math.max(0, a); X < Math.min(bm.w, b); X++) bm.px[y * bm.w + X] = c;
      }
    }
    for (const pts of outlines) {
      let area = 0, y0 = Infinity, y1 = -Infinity, x0 = Infinity, x1 = -Infinity;
      for (let i = 0; i < pts.length; i++) {
        const [px, py] = pts[i], [qx, qy] = pts[(i + 1) % pts.length]; area += px * qy - qx * py;
        y0 = Math.min(y0, py); y1 = Math.max(y1, py); x0 = Math.min(x0, px); x1 = Math.max(x1, px);
      }
      // Screen y is down: an outer contour (clockwise in the font) has a positive area here.
      if (area <= 0 || Math.ceil(y1 - 0.5) > Math.ceil(y0 - 0.5)) continue;
      const Y = Math.floor((y0 + y1) / 2); if (Y < 0 || Y >= bm.h) continue;
      for (let X = Math.max(0, Math.round(x0)); X < Math.min(bm.w, Math.max(Math.round(x0) + 1, Math.round(x1))); X++) bm.px[Y * bm.w + X] = c;
    }
  };
  // The window manager's text (captions, menus): the system's face at 8 points (11 pixels), centred in a
  // band h high from y, at most maxW wide -- false when the page has no TrueType face (the 8x16 font then).
  const UI_PPEM = 11;
  wm.uiText = (fb, S, str, X, y, h, maxW, c, bold) => {
    const f = st.uiFont(bold); if (!f) return false;
    const asc = Math.round(f.winAscent * UI_PPEM / f.em), desc = Math.round(f.winDescent * UI_PPEM / f.em), base = y + ((h - asc - desc) >> 1) + asc, bm = { w: S.w, h: S.h, px: fb };
    let at = X;
    for (const ch of str) { const g = f.glyph(ch.charCodeAt(0) & 255, UI_PPEM); if (at - X + g.cellIncX > maxW) break; fillGlyph(bm, g, at, base, c); at += g.cellIncX; }
    return true;
  };
  wm.uiWidth = (str, bold) => { const f = st.uiFont(bold); if (!f) return null; let n = 0; for (const ch of str) n += f.glyph(ch.charCodeAt(0) & 255, UI_PPEM).cellIncX; return n; };
  // A DIB to or from a bitmap: BITMAPINFOHEADER's height > 0 bottom-up, < 0 top-down; 16, 24 or 32 bits.
  // 16 bits: BI_RGB is 5-5-5; BI_BITFIELDS (3) gives the red, green and blue masks after the header (5-6-5).
  const dibCopy = (x, bm, start, lines, bits, bmi, toBitmap) => {
    const w = x.r32(bmi + 4) | 0, h = x.r32(bmi + 8) | 0, bpp = x.r16(bmi + 14), stride = ((w * bpp + 31) >> 5) << 2;
    if ((bpp !== 16 && bpp !== 24 && bpp !== 32) || w !== bm.w) return 0;
    const n = Math.min(lines, Math.abs(h) - start);
    if (bpp === 16) {
      const masks = x.r32(bmi + 16) === 3 ? [0, 1, 2].map((i) => x.r32(bmi + 40 + 4 * i)) : [0x7c00, 0x3e0, 0x1f];
      const ch = masks.map((m) => { const sh = m ? 31 - Math.clz32(m & -m) : 0, max = m >>> sh; return { m, sh, max: max || 1 }; });
      for (let r = 0; r < n; r++) {
        const line = start + r, y = h > 0 ? bm.h - 1 - line : line, at = bits + r * stride;
        if (y < 0 || y >= bm.h) continue;
        if (toBitmap) {
          const b = x.bytes(at, w * 2);
          for (let i = 0; i < w; i++) { const v = b[2 * i] | b[2 * i + 1] << 8; bm.px[y * w + i] = ch.reduce((a, c, k) => a | Math.round(((v & c.m) >>> c.sh) * 255 / c.max) << (16 - 8 * k), 0); }
        } else {
          const b = new Uint8Array(w * 2);
          for (let i = 0; i < w; i++) { const p = bm.px[y * w + i], v = ch.reduce((a, c, k) => a | (Math.round(((p >> (16 - 8 * k)) & 255) * c.max / 255) << c.sh) & c.m, 0); b[2 * i] = v & 255; b[2 * i + 1] = v >> 8; }
          x.write(at, b);
        }
      }
      return n;
    }
    for (let r = 0; r < n; r++) {
      const line = start + r, y = h > 0 ? bm.h - 1 - line : line, at = bits + r * stride;
      if (y < 0 || y >= bm.h) continue;
      if (toBitmap) { const b = x.bytes(at, w * bpp / 8); for (let i = 0; i < w; i++) bm.px[y * w + i] = b[i * bpp / 8 + 2] << 16 | b[i * bpp / 8 + 1] << 8 | b[i * bpp / 8]; }
      else { const b = new Uint8Array(w * bpp / 8); for (let i = 0; i < w; i++) { const v = bm.px[y * w + i]; b[i * bpp / 8] = v & 0xff; b[i * bpp / 8 + 1] = (v >> 8) & 0xff; b[i * bpp / 8 + 2] = v >> 16; } x.write(at, b); }
    }
    return n;
  };
  st.mci = new Map(); st.mciNext = 1; st.mciPlaying = 0;
  /*
   * The program's disk, C:, its root the program's directory: `files` by their path there ("art/ant.spe",
   * "id1/pak0.pak"), kept by that path in lower case with forward slashes. A name is looked up by its
   * path first -- Abuse opens "art/fonts.spe" and "lisp/common.lsp" from directories of its own -- then
   * by its base name alone, as the disk was before it had directories: Half-Life asks for
   * "valve\\cl_dlls\\client.dll" from wherever it believes it was installed.
   */
  const partsOf = (p) => {
    const out = [];
    // Win32 drops a name's trailing spaces and dots ("demo.mp3 " is demo.mp3: Winamp 2's playlist).
    for (const raw of p.replace(/\\/g, '/').replace(/^[a-z]:/i, '').split('/')) {
      const part = raw === '.' || raw === '..' ? raw : raw.replace(/[ .]+$/, '');
      if (part === '..') out.pop(); else if (part && part !== '.') out.push(part);
    }
    return out;
  };
  const relPath = (p) => partsOf(p.toLowerCase()).join('/');
  const baseName = (p) => p.replace(/^.*[\\/]/, '').toLowerCase();
  // A file given as { size, load }: its bytes there when the program first reads them. Daggerfall's folder is 700 MB,
  // most of it never opened in a run.
  const whenRead = ({ size, load }) => ({ size, get bytes() { return this.bytes = load(); }, set bytes(v) { Object.defineProperty(this, 'bytes', { value: v, writable: true, enumerable: true, configurable: true }); } });
  // The disk (C:): the files given; a child process's (CreateProcess) its parent's, the same map -- what the one
  // writes the other reads (Unreal Tournament's Detected.ini).
  st.disk = disk || new Map(Object.entries(files).map(([n, b]) => [relPath(n), b.load ? whenRead(b) : { bytes: b, size: b.length }]));
  // The names as they were written, by the lower-case path, a directory's too: Windows finds a file by any case and
  // lists it with its own. Daggerfall Unity takes its text tables' names from their files' ("MainMenu").
  const names = (st.disk.names ||= new Map());
  const named = (p) => { let k = ''; partsOf(p).forEach((s, i, all) => { k += (i ? '/' : '') + s.toLowerCase(); if (i === all.length - 1 || !names.has(k)) names.set(k, s); }); };
  if (!disk) for (const n in files) named(n);
  st.nameOf = (k) => names.get(k) || baseName(k);
  /** A file made at the path p, or moved there; one written over keeps its name. */
  st.putFile = (p, f) => { const k = relPath(p); if (!st.disk.has(k)) named(p); st.disk.set(k, f); };
  // ...and the machine's fonts in C:\WINDOWS\Fonts, after them (a game's own arial.ttf is found first).
  if (!disk) for (const [n, b] of fontFiles(fonts)) if (!st.disk.has(n)) st.disk.set(n, { bytes: b, size: b.length });
  // What the program reads from its standard input (handle 10h, descriptor 0): bytes given, as a file read once; else nothing.
  st.stdin = { f: { bytes: stdin || new Uint8Array(0), size: stdin ? stdin.length : 0 }, pos: 0 };
  const diskFile = (p) => st.disk.get(relPath(p)) || [...st.disk].find(([k]) => baseName(k) === baseName(p))?.[1]
    || (baseName(p) === 'gm.dls' ? { bytes: null, size: GM_DLS_SIZE } : null);
  // A directory of the disk: its root, one the program made (CreateDirectory, _mkdir: st.disk.dirs, with the disk, so
  // a child process sees it), or a path some file lies under. Doxygen makes its output directory, then asks whether
  // it is there: told no, it wrote its whole HTML tree into C:\ instead.
  st.disk.dirs ||= new Set();
  const diskDir = (p) => { const k = relPath(p); return !k || st.disk.dirs.has(k) || [...st.disk.keys()].some((n) => n.startsWith(k + '/')); };
  /** Make the directory p: 1, or 0 when something is there already. */
  st.makeDir = (p) => { const k = relPath(p); if (!k || st.disk.has(k) || diskDir(p)) return 0; named(p); st.disk.dirs.add(k); return 1; };
  st.relPath = relPath; st.diskFile = diskFile; st.diskDir = diskDir;
  // A name in the system directory (system32, or 95's SYSTEM) of a DLL made here, with no wildcard.
  const sysDll = (x, p) => /^windows\/system(32)?\/[^/*?]+$/.test(relPath(p)) && !!x.win.made && x.win.made(baseName(p));
  const setError = (x, e) => { (st.lastError ||= new Map()).set(x.lx.pid, e >>> 0); };
  const openHandle = (f) => { st.files.push({ f, pos: 0 }); return 0x4000 + st.files.length - 1; };
  const ms = (x) => Math.floor(x.lx.mono() * 1000);
  // ---- kernel32 ----------------------------------------------------------------------------------
  // UTF-16 for the W functions: Latin-1 both ways, as code page 1252 is for what these programs say.
  const wide = (str) => { const w = new Uint8Array(str.length * 2); for (let i = 0; i < str.length; i++) w[2 * i] = str.charCodeAt(i) & 0xff; return w; };
  const wideRead = (x, p, n, noNul) => { const cs = []; for (let i = 0; n < 0 ? true : i < n; i++) { const c = x.r16(p + 2 * i); if (n < 0 && !c) { if (!noNul) cs.push(0); break; } cs.push(c); } return cs; };
  const ctype1 = (c) => (c >= 65 && c <= 90 ? 0x181 : c >= 97 && c <= 122 ? 0x182 : c >= 48 && c <= 57 ? 0x84 : c === 32 ? 0x48 : c === 9 ? 0x68
    : c >= 10 && c <= 13 ? 0x28 : c < 32 || c === 127 ? 0x20 : c < 127 ? 0x10 : 0) | (c >= 65 && c <= 70 || c >= 97 && c <= 102 ? 0x80 : 0);
  const lcmap = (c, f) => (f & 0x100 && c >= 65 && c <= 90 ? c + 32 : f & 0x200 && c >= 97 && c <= 122 ? c - 32 : c);   // LCMAP_LOWERCASE, UPPERCASE
  const compare = (a, b, flags) => {                                  // CSTR_LESS_THAN 1, EQUAL 2, GREATER 3; NORM_IGNORECASE 1
    const f = (c) => (flags & 1 && c >= 97 && c <= 122 ? c - 32 : c);
    for (let i = 0; i < Math.min(a.length, b.length); i++) { const d = f(a[i]) - f(b[i]); if (d) return d < 0 ? 1 : 3; }
    return a.length === b.length ? 2 : a.length < b.length ? 1 : 3;
  };
  Object.assign(shared, { st, wm, dcState, textMetrics, textChars, fillRect, fillGlyph, dibCopy, relPath, baseName, diskFile, diskDir,
    sysDll, setError, openHandle, ms, wide, wideRead, ctype1, lcmap, compare });
}
