// gdi32.js — gdi32.dll of src/win32/api.js: DCs and their targets, text, blits, brushes, lines, DIBs.
import { decodeDib } from './classic.js';
import { polyRects } from './region.js';

// A part of win32Apis (src/win32/api.js): its code as it was there, the names it reads from the parts before it
// (and after it, bound once they exist) taken from `shared`, the ones others read put back in it.
export function gdi32Part(shared) {
  const { textChars, fillRect, fillGlyph, st, hwndOfDC, win, deskMode, topOf, deskScreen, layerOf, screenOrigin, originOf, wm, shown,
    coversOf, dibCopy, dcState, textMetrics } = shared;
  let brushColor;
  shared.late.push(() => ({ brushColor } = shared));   // defined by a later part
  // ---- gdi32 ---------------------------------------------------------------------------------------
  // Text drawn into a bitmap (ExtTextOutA), at the pen (X, Y), the cell's top.
  const textOut = (x, bm, d, m, X, Y, opts, rect, str, n, hdc) => {
    const text = textChars(hdc, x.bytes(str, Math.max(0, n))), bgr = (c) => ((c & 0xff) << 16) | (c & 0xff00) | ((c >>> 16) & 0xff);
    let width = 0;
    const glyphs = [...text].map((c) => { const g = m.font ? m.font.glyph(c, m.ppem) : null; const at = width; width += g ? g.cellIncX : m.avg; return { g, at }; });
    if (d.bkMode !== 1) fillRect(bm, X, Y, X + width, Y + m.height, bgr(d.bkColor));   // OPAQUE: the cells' background
    if (opts & 2 && rect) fillRect(bm, x.r32(rect) | 0, x.r32(rect + 4) | 0, x.r32(rect + 8) | 0, x.r32(rect + 12) | 0, bgr(d.bkColor));   // ETO_OPAQUE
    for (const { g, at } of glyphs) if (g) fillGlyph(bm, g, X + at, Y + m.ascent, bgr(d.textColor));
    return 1;
  };
  // The window's client area: what reaches the screen.
  const screen = () => { if (!st.screen || st.screen.w !== st.w || st.screen.h !== st.h) st.screen = { w: st.w, h: st.h, px: new Uint32Array(st.w * st.h) }; return st.screen; };
  const isWindowDC = (hdc) => hdc === st.hdc;
  // Another window's DC: its rectangle of the screen, copied out to draw on and back when done.
  const viewOf = (x, hdc) => {
    const h = hwndOfDC(hdc), w = win(h); if (!w || (h === st.hwnd && !deskMode())) return null;
    const top = !deskMode() && topOf(h), layered = top && !top.main;
    const sc = deskMode() ? deskScreen() : layered ? layerOf(top) : screen();
    const o = layered ? (() => { const a = screenOrigin(h), b = screenOrigin(top.hwnd); return { x: a.x - b.x, y: a.y - b.y }; })() : originOf(h), W = Math.max(0, h === st.hwnd ? st.w : w.w), H = Math.max(0, h === st.hwnd ? st.h : w.h), px = new Uint32Array(W * H);
    for (let j = 0; j < H; j++) { const y = o.y + j; if (y < 0 || y >= sc.h) continue; for (let i = 0; i < W; i++) { const X = o.x + i; if (X >= 0 && X < sc.w) px[j * W + i] = sc.px[y * sc.w + X]; } }
    return { w: W, h: H, px, o, sc };
  };
  // WS_CLIPCHILDREN: what the main window draws does not reach its children -- their pixels put back once
  // it has drawn (Solitaire's card, dragged or flying over its status bar, left green there). A function
  // that restores them, or null when there is nothing to keep.
  const clipKids = (sc) => {
    if (!(st.style & 0x2000000)) return null;
    const kids = [...st.wins.values()].filter((c) => c.parent === st.hwnd && !c.dead && c.visible && (c.style & 0x40000000) && c.w > 0 && c.h > 0);
    if (!kids.length) return null;
    const saved = kids.map((c) => {
      const x0 = Math.max(0, c.x | 0), y0 = Math.max(0, c.y | 0), x1 = Math.min(sc.w, (c.x | 0) + c.w), y1 = Math.min(sc.h, (c.y | 0) + c.h);
      if (x1 <= x0 || y1 <= y0) return null;
      const rows = []; for (let y = y0; y < y1; y++) rows.push(sc.px.slice(y * sc.w + x0, y * sc.w + x1));
      return { x0, y0, rows };
    }).filter(Boolean);
    return () => { for (const r of saved) r.rows.forEach((row, j) => sc.px.set(row, (r.y0 + j) * sc.w + r.x0)); };
  };
  // Where a DC's drawing lands, as pixels { w, h, px } and done() to put them where they belong: the
  // screen for the window's DC, the selected bitmap (and a section's memory) for a memory DC.
  const target = (x, hdc) => {
    if (isWindowDC(hdc) && !deskMode()) {
      const sc = screen(), keep = clipKids(sc);
      return { ...sc, done: () => { if (keep) keep(); wm.present(x.lx, sc); } };
    }
    const v = viewOf(x, hdc);
    // A hidden window's DC on the desktop draws nothing there, as on Windows: Half-Life's launcher blackens its
    // main dialog before it is shown, which left a black rectangle under the intro.
    if (v && deskMode() && !shown(hwndOfDC(hdc))) return { w: v.w, h: v.h, px: v.px, done: () => {} };
    if (v) return { w: v.w, h: v.h, px: v.px, done: () => {
      const { sc, o } = v, cov = deskMode() ? coversOf(hwndOfDC(hdc)) : [];
      for (let j = 0; j < v.h; j++) {
        const y = o.y + j; if (y < 0 || y >= sc.h) continue;
        const cs = cov.length ? cov.filter((r) => y >= r.t && y < r.b) : cov;
        for (let i = 0; i < v.w; i++) { const X = o.x + i; if (X >= 0 && X < sc.w && !(cs.length && cs.some((r) => X >= r.l && X < r.r))) sc.px[y * sc.w + X] = v.px[j * v.w + i]; }
      }
      if (deskMode()) wm.presentDesk(x.lx, sc); else if (sc === st.screen) wm.present(x.lx, sc); else { wm.dirty = true; wm.present(x.lx, null); }
    } };
    const bm = st.gdi.get(st.dcBitmaps.get(hdc));
    if (!bm || bm.kind !== 'bitmap') return null;
    // An 8-bit section: its indices as colours, and what the drawing changed back into indices of its own
    // table (the same colour's first index, or the nearest). The StarCraft installer composes its menu in
    // one and BitBlts it into another, the screen's.
    if (bm.dib8) {
      const { bits, stride } = bm.dib8, raw = x.bytes(bits, stride * bm.h), c = bm.colors, w = bm.w, h = bm.h;
      const row = (Y) => (bm.up ? h - 1 - Y : Y) * stride, px = new Uint32Array(w * h);
      for (let Y = 0; Y < h; Y++) { const r = row(Y); for (let X = 0; X < w; X++) px[Y * w + X] = c[raw[r + X]]; }
      const was = px.slice();
      return { w, h, px, done: () => {
        const near = new Map();
        for (let i = 255; i >= 0; i--) near.set(c[i], i);
        const index = (v) => {
          let k = near.get(v); if (k !== undefined) return k;
          let best = Infinity; k = 0;
          for (let i = 0; i < 256; i++) { const d = ((c[i] >> 16 & 255) - (v >> 16 & 255)) ** 2 + ((c[i] >> 8 & 255) - (v >> 8 & 255)) ** 2 + ((c[i] & 255) - (v & 255)) ** 2; if (d < best) { best = d; k = i; } }
          near.set(v, k); return k;
        };
        let lo = h, hi = -1;
        for (let Y = 0; Y < h; Y++) { const r = row(Y); for (let X = 0; X < w; X++) { const q = Y * w + X; if (px[q] !== was[q]) { raw[r + X] = index(px[q]); lo = Math.min(lo, r); hi = Math.max(hi, r); } } }
        if (hi >= 0) x.write(bits + lo, raw.subarray(lo, hi + stride));
      } };
    }
    if (bm.dib) dibCopy(x, bm, 0, bm.h, bm.dib.bits, bm.dib.bmi, true);
    if (bm.load) bm.load(x);                                          // a DirectDraw surface's DC (src/win32/ddraw.js)
    return { w: bm.w, h: bm.h, px: bm.px, done: () => { if (bm.dib) dibCopy(x, bm, 0, bm.h, bm.dib.bits, bm.dib.bmi, false); if (bm.store) bm.store(x); } };
  };
  // A DC's pixels to read: (x, y) -> 0x00RRGGBB, or null.
  const source = (x, hdc) => {
    if (isWindowDC(hdc) && !deskMode()) { const sc = screen(); return { w: sc.w, h: sc.h, at: (X, Y) => sc.px[Y * sc.w + X] }; }
    const v = viewOf(x, hdc); if (v) return { w: v.w, h: v.h, at: (X, Y) => v.px[Y * v.w + X] };
    const bm = st.gdi.get(st.dcBitmaps.get(hdc));
    if (!bm || bm.kind !== 'bitmap') return null;
    if (bm.dib8) {
      const { bits, stride } = bm.dib8, raw = x.bytes(bits, stride * bm.h), c = bm.colors;
      return { w: bm.w, h: bm.h, at: (X, Y) => c[raw[(bm.up ? bm.h - 1 - Y : Y) * stride + X]], raw8: { raw, stride, up: bm.up, c } };
    }
    if (bm.dib) dibCopy(x, bm, 0, bm.h, bm.dib.bits, bm.dib.bmi, true);
    if (bm.load) bm.load(x);
    return { w: bm.w, h: bm.h, mono: !!bm.mono, at: (X, Y) => bm.px[Y * bm.w + X] };
  };
  const rgbOf = (c) => ((c & 255) << 16) | (c & 0xff00) | ((c >>> 16) & 255);   // COLORREF -> 0x00RRGGBB
  /*
   * BitBlt and StretchBlt: the source's pixels combined with the destination's as the raster operation says --
   * SRCCOPY, SRCAND, SRCPAINT, SRCINVERT, NOTSRCCOPY, SRCERASE, NOTSRCERASE, MERGEPAINT; one that takes no
   * source (BLACKNESS, PATCOPY...) is PatBlt's. A monochrome bitmap onto a colour DC (cards.dll's empty
   * place, its 1-bit DIB under SRCAND) is in the destination's colours: 1 its background, 0 its text.
   */
  const ROPS = { 0xcc0020: (s) => s, 0x8800c6: (s, d) => s & d, 0xee0086: (s, d) => s | d, 0x660046: (s, d) => s ^ d, 0x330008: (s) => ~s & 0xffffff,
    0x440328: (s, d) => s & ~d & 0xffffff, 0x1100a6: (s, d) => ~(s | d) & 0xffffff, 0xbb0226: (s, d) => (~s | d) & 0xffffff };
  const blit = (x, dst, dx, dy, dw, dh, src, sx, sy, sw, sh, rop = 0xcc0020) => {
    rop >>>= 0;
    if (!ROPS[rop] && [0x42, 0xff0062, 0x550009, 0xf00021, 0x5a0049].includes(rop)) return gdi32.PatBlt[1](x, dst, dx, dy, dw, dh, rop);
    const op = ROPS[rop] || ROPS[0xcc0020];
    const s = source(x, src), t = target(x, dst);
    if (!s || !t || !dw || !dh) return 1;
    // An 8-bit section copied as it is (a software renderer's frame each time: WinQuake, Quake II): its rows
    // through its colour table, without a closure and two divisions a pixel -- the same pixels as below.
    if (s.raw8 && rop === 0xcc0020 && dw === sw && dh === sh && dw > 0 && dh > 0) {
      const { raw, stride, up, c } = s.raw8, px = t.px, i0 = Math.max(0, -dx, -sx), i1 = Math.min(dw, t.w - dx, s.w - sx);
      for (let j = 0; j < dh && i1 > i0; j++) {
        const ty = dy + j, syy = sy + j; if (ty < 0 || ty >= t.h || syy < 0 || syy >= s.h) continue;
        const so = (up ? s.h - 1 - syy : syy) * stride + sx, to = ty * t.w + dx;
        for (let i = i0; i < i1; i++) px[to + i] = c[raw[so + i]];
      }
      t.done(); return 1;
    }
    const d = s.mono && dcState(dst), one = d ? rgbOf(d.bkColor) : 0, zero = d ? rgbOf(d.textColor) : 0;
    const pick = s.mono ? (X, Y) => { const v = s.at(X, Y); return ((v >> 16 & 255) + (v >> 8 & 255) + (v & 255)) >= 384 ? one : zero; } : s.at;
    for (let j = 0; j < Math.abs(dh); j++) {
      const ty = dy + (dh < 0 ? -j : j); if (ty < 0 || ty >= t.h) continue;
      const syy = sy + Math.floor(j * sh / Math.abs(dh)); if (syy < 0 || syy >= s.h) continue;
      for (let i = 0; i < Math.abs(dw); i++) {
        const tx = dx + (dw < 0 ? -i : i); if (tx < 0 || tx >= t.w) continue;
        const sxx = sx + Math.floor(i * sw / Math.abs(dw)); if (sxx < 0 || sxx >= s.w) continue;
        t.px[ty * t.w + tx] = op(pick(sxx, syy), t.px[ty * t.w + tx]);
      }
    }
    t.done(); return 1;
  };
  // A deleted DIB section's pixels go back to the heap (Debris makes one of 16 MiB for each text it draws, and filled it);
  // one still selected in a DC is not deleted by Windows, so its pixels stay.
  const dibFree = (x, h) => {
    const bm = st.gdi.get(h); if (!bm || bm.kind !== 'bitmap' || !(bm.dib || bm.dib8)) return;
    for (const b of st.dcBitmaps.values()) if (b === h) return;
    x.win.heapFree((bm.dib || bm.dib8).bits); if (bm.dib) x.win.heapFree(bm.dib.bmi);
  };
  const gdi32 = {
    ChoosePixelFormat: ['pp', () => 1], SetPixelFormat: ['pip', () => 1], GetPixelFormat: ['p', () => 1],
    // The one pixel format there is (WebGL's), as a card's driver describes it: drawn to a window, OpenGL,
    // double buffered, not the generic (software) one; RGBA 8888, 24 bits of depth, 8 of stencil. Its
    // number is the count of formats. Quake III counts the formats that do OpenGL: the PIXELFORMATDESCRIPTOR
    // left empty, it found none ("0 PFDs found") and gave up OpenGL.
    DescribePixelFormat: ['piup', (x, hdc, i, n, pfd) => {
      if (pfd && n >= 40 && i === 1) {
        const b = new Uint8Array(40), dv = new DataView(b.buffer);
        dv.setUint16(0, 40, true); dv.setUint16(2, 1, true); dv.setUint32(4, 0x25, true);   // PFD_DRAW_TO_WINDOW | PFD_SUPPORT_OPENGL | PFD_DOUBLEBUFFER
        b.set([0, 32, 8, 16, 8, 8, 8, 0, 8, 24], 8);                    // RGBA; 32 bits: red, green, blue, alpha and their shifts
        b[23] = 24; b[24] = 8;                                          // depth, stencil
        x.write(pfd, b);
      }
      return 1;
    }],
    // The frame: presented at most sixty times a second of the guest's clock, as a vsynced swap, and
    // not before the page has taken the last one (backend.swapReady: one frame in flight).
    SwapBuffers: ['p', (x) => {
      const now = x.lx.mono();
      if (now < st.lastSwap + 1 / 60) return x.waitUntil(st.lastSwap + 1 / 60);
      if (x.backend.swapReady && !x.backend.swapReady()) return x.waitUntil(now + 0.002);
      st.lastSwap = now; if (wm.framed()) wm.present(x.lx, null);       // the desktop and frame round WebGL's picture
      x.backend.swap(); return 1;
    }],
    // Fonts and device contexts: what a font names and the DC it is selected into, for D3DXCreateText
    // (st.dcFont) to find its outlines among the fonts the page handed over.
    // Stock objects: WHITE_BRUSH 0 to BLACK_BRUSH 4, NULL_BRUSH 5, the pens 6-8, the fonts 10-17, each its handle.
    GetStockObject: ['i', (x, i) => 0x01900010 + (i & 31)], // A stock object (GetStockObject's, 1900010h up) is never deleted, as Windows ignores it: Quake III's setup
    // deletes DEFAULT_GUI_FONT after its first page, and every dialog after it lost its text.
    DeleteObject: ['p', (x, h) => { if (h >= 0x01900010 && h < 0x01900030) return 1; dibFree(x, h); st.gdi.delete(h); return 1; }],
    SelectObject: ['pp', (x, hdc, obj) => {
      const o = st.gdi.get(obj);
      if (o && o.kind === 'bitmap') { const prev = st.dcBitmaps.get(hdc) || 0x0185000f; st.dcBitmaps.set(hdc, obj); return prev; }   // DEFAULT_BITMAP's
      if ((o && o.kind === 'brush') || (!o && obj >= 0x01a00000 && obj < 0x01a00020) || (obj >= 0x01900010 && obj <= 0x01900015)) { const d = dcState(hdc), prev = d.brush || 0x01900010; d.brush = obj; return prev; }
      if ((o && o.kind === 'pen') || (obj >= 0x01900016 && obj <= 0x01900018) || obj === 0x01b00017) { const d = dcState(hdc), prev = d.pen || 0x01b00017; d.pen = obj; return prev; }
      if (!o || o.kind !== 'font') return 0x01900010;
      const prev = st.dcFonts.get(hdc) || 0x018a0021;                 // the DC's first font: SYSTEM_FONT's
      st.dcFonts.set(hdc, obj); return prev;
    }],
    CreateCompatibleDC: ['p', () => st.newHandle('dc', {})], DeleteDC: ['p', (x, hdc) => { st.dcBitmaps.delete(hdc); return 1; }],
    /*
     * Text into memory bitmaps, as a program draws the letters it then turns into a texture (.kkrieger):
     * a bitmap of 0x00RRGGBB pixels, ExtTextOutA filling the selected font's outlines at pixel centres
     * by the nonzero rule -- GDI's aliased text; Windows' hinting and its own fonts are not here, so the
     * letters are the visitor's font's, unhinted -- and GetDIBits/SetDIBits copying 24- and 32-bit DIBs.
     * Without a font handed over, text measures as half an em a character and draws nothing.
     */
    CreateCompatibleBitmap: ['pii', (x, hdc, w, h) => st.newHandle('bitmap', { w, h, px: new Uint32Array(Math.max(0, w * h)) })],
    SetBkMode: ['pi', (x, hdc, m) => { const d = dcState(hdc), prev = d.bkMode; d.bkMode = m; return prev; }],
    SetBkColor: ['pu', (x, hdc, c) => { const d = dcState(hdc), prev = d.bkColor; d.bkColor = c; return prev; }],
    SetTextColor: ['pu', (x, hdc, c) => { const d = dcState(hdc), prev = d.textColor; d.textColor = c; return prev; }],
    GetTextMetricsA: ['pp', (x, hdc, tm) => {
      const m = textMetrics(hdc);
      x.write(tm, new Uint8Array(56));
      [m.height, m.ascent, m.descent, m.height - m.ppem, 0, m.avg, m.max, m.weight].forEach((v, i) => x.w32(tm + 4 * i, v));
      x.write(tm + 44, Uint8Array.of(32, 255, 31, 32));               // first, last, default, break character
      return 1;
    }],
    // Printing: no job starts here (SP_ERROR); the abort procedure is kept, never called.
    StartDocA: ['pp', () => -1], StartPage: ['p', () => -1], EndPage: ['p', () => -1], EndDoc: ['p', () => -1], AbortDoc: ['p', () => -1], SetAbortProc: ['pp', () => 1],
    // The clip box: the DC's whole surface (no clipping region is kept), SIMPLEREGION; IntersectClipRect likewise.
    GetClipBox: ['pp', (x, hdc, r) => { const t = source(x, hdc), w = t ? t.w : st.w, h = t ? t.h : st.h; x.w32(r, 0); x.w32(r + 4, 0); x.w32(r + 8, w); x.w32(r + 12, h); return 2; }],
    IntersectClipRect: ['piiii', () => 2],
    // GetCharWidthA: each character's advance in the DC's font.
    GetCharWidthA: ['puup', (x, hdc, first, last, out) => {
      const m = textMetrics(hdc);
      for (let c = first; c <= last; c++) x.w32(out + 4 * (c - first), m.font ? m.font.glyph(c & 255, m.ppem).cellIncX : m.avg);
      return 1;
    }],
    GetTextExtentPoint32A: ['ppip', (x, hdc, str, n, size) => {
      const m = textMetrics(hdc);
      let w = 0;
      for (const c of textChars(hdc, x.bytes(str, Math.max(0, n)))) w += m.font ? m.font.glyph(c, m.ppem).cellIncX : m.avg;
      x.w32(size, w); x.w32(size + 4, m.height); return 1;
    }],
    // Into what the DC draws on (target): a bitmap, a DIB section (the program's memory), a DirectDraw
    // surface, or a window's part of the screen -- text TextOut'd into a window's DC was dropped.
    ExtTextOutA: ['piiuppip', (x, hdc, X, Y, opts, rect, str, n) => {
      const t = target(x, hdc), d = dcState(hdc), m = textMetrics(hdc);
      if (!t) return 1;
      const r = textOut(x, t, d, m, X, Y, opts, rect, str, n, hdc);
      t.done();
      return r;
    }],
    TextOutA: ['piipi', (x, hdc, X, Y, str, n) => gdi32.ExtTextOutA[1](x, hdc, X, Y, 0, 0, str, n)],
    /*
     * CreateDIBSection: a bitmap whose pixels are in the program's memory, where it reads the text drawn
     * into it (Polystreptikum's letters, made a texture). 16 (5-5-5, or BI_BITFIELDS with its three masks:
     * a 5-6-5 Direct3D surface's DC), 24 and 32 bits; the drawing goes through the bitmap's own pixels,
     * loaded from that memory before and stored back after.
     */
    CreateDIBSection: ['ppuppu', (x, hdc, bmi, usage, ppBits) => {
      const w = x.r32(bmi + 4) | 0, h = x.r32(bmi + 8) | 0, bpp = x.r16(bmi + 14);
      // 8 bits: indices into the section's own colour table, read from the program's memory when the
      // section is drawn (WinQuake's frame, through SciTech MGL). DIB_RGB_COLORS gives the table as
      // RGBQUADs; DIB_PAL_COLORS as indices into the palette selected in the DC.
      if (w > 0 && h && bpp === 8) {
        const stride = (w + 3) & ~3, bits = x.win.heapAlloc(stride * Math.abs(h)), n = x.r32(bmi + 32) || 256, colors = new Uint32Array(256);
        x.write(bits, new Uint8Array(stride * Math.abs(h)));
        const pal = st.gdi.get(dcState(hdc).palette);
        for (let i = 0; i < Math.min(n, 256); i++) {
          if (usage === 1) colors[i] = pal ? pal.colors[x.r16(bmi + 40 + 2 * i) & 255] : 0;
          else { const q = x.r32(bmi + 40 + 4 * i); colors[i] = q & 0xffffff; }
        }
        if (ppBits) x.w32(ppBits, bits);
        return st.newHandle('bitmap', { w, h: Math.abs(h), up: h > 0, px: null, dib8: { bits, stride }, colors });
      }
      if (w <= 0 || !h || (bpp !== 16 && bpp !== 24 && bpp !== 32)) { if (ppBits) x.w32(ppBits, 0); return 0; }
      const stride = ((w * bpp + 31) >> 5) << 2, bits = x.win.heapAlloc(stride * Math.abs(h)), copy = x.win.heapAlloc(52);
      x.write(bits, new Uint8Array(stride * Math.abs(h)));
      x.write(copy, x.bytes(bmi, x.r32(bmi + 16) === 3 ? 52 : 40));
      if (ppBits) x.w32(ppBits, bits);
      return st.newHandle('bitmap', { w, h: Math.abs(h), px: new Uint32Array(w * Math.abs(h)), dib: { bits, bmi: copy } });
    }],
    GetDIBits: ['ppuuppu', (x, hdc, hbm, start, lines, bits, bmi) => {
      const bm = st.gdi.get(hbm);
      if (!bm || bm.kind !== 'bitmap') return 0;
      if (bm.dib) dibCopy(x, bm, 0, bm.h, bm.dib.bits, bm.dib.bmi, true);
      // A screen-compatible bitmap asked its format (no bits, biBitCount 0): 32 bits in BI_BITFIELDS, the masks
      // after the header, as Windows answers for a 32-bit desktop -- SDL 2.30 reads the screen's format so, in a
      // pair of calls, and with BI_RGB had no format for its window (SDL_PIXELFORMAT_UNKNOWN, no surface made).
      if (!bits && !bm.dib && (x.r16(bmi + 14) === 0 || (x.r16(bmi + 14) === 32 && x.r32(bmi + 16) === 3))) {
        x.w32(bmi + 4, bm.w); x.w32(bmi + 8, bm.h); x.w16(bmi + 12, 1); x.w16(bmi + 14, 32); x.w32(bmi + 16, 3); x.w32(bmi + 20, bm.w * bm.h * 4);
        [0xff0000, 0xff00, 0xff].forEach((m, i) => x.w32(bmi + 40 + 4 * i, m)); return bm.h;
      }
      if (!bits) { x.w32(bmi + 4, bm.w); x.w32(bmi + 8, bm.h); x.w16(bmi + 12, 1); x.w16(bmi + 14, 32); x.w32(bmi + 16, 0); x.w32(bmi + 20, bm.w * bm.h * 4); return bm.h; }
      // Asked in BI_BITFIELDS, the three colour masks follow the header, as Windows writes them: the Java 2
      // Runtime's AWT reads the screen's format so, and shifted a zero mask for ever.
      if (x.r32(bmi + 16) === 3) { const b16 = x.r16(bmi + 14) === 16; [b16 ? 0xf800 : 0xff0000, b16 ? 0x7e0 : 0xff00, b16 ? 0x1f : 0xff].forEach((m, i) => x.w32(bmi + 40 + 4 * i, m)); }
      return dibCopy(x, bm, start, lines, bits, bmi, false);
    }],
    SetDIBits: ['ppuuppu', (x, hdc, hbm, start, lines, bits, bmi) => {
      const bm = st.gdi.get(hbm);
      return bm && bm.kind === 'bitmap' ? dibCopy(x, bm, start, lines, bits, bmi, true) : 0;
    }],
    // The colour table of the 8-bit section selected in a DC: RGBQUADs, as many as asked.
    SetDIBColorTable: ['puup', (x, hdc, start, n, q) => {
      const bm = st.gdi.get(st.dcBitmaps.get(hdc));
      if (!bm || !bm.colors) return 0;
      const k = Math.max(0, Math.min(n, 256 - start)); for (let i = 0; i < k; i++) bm.colors[start + i] = x.r32(q + 4 * i) & 0xffffff;
      return k;
    }],
    GetDIBColorTable: ['puup', (x, hdc, start, n, q) => {
      const bm = st.gdi.get(st.dcBitmaps.get(hdc));
      if (!bm || !bm.colors) return 0;
      const k = Math.max(0, Math.min(n, 256 - start)); for (let i = 0; i < k; i++) x.w32(q + 4 * i, bm.colors[start + i]);
      return k;
    }],
    /*
     * The screen: 32 bits a pixel, no palette (RC_PALETTE clear), as XP's desktop at its default -- so a
     * program draws through DIB sections and GDI converts, the way WinQuake's -dibonly windows do.
     */
    GetDeviceCaps: ['pi', (x, hdc, i) => ({ 8: st.w, 10: st.h, 12: 32, 14: 1, 24: -1, 38: 0x7e99, 88: 96, 90: 96, 104: 0, 106: 0, 108: 0, 116: 60, 117: st.w, 118: st.h })[i] ?? 0],
    CreateDCA: ['pppp', () => st.hdc],
    Escape: ['piipp', () => 0], SetStretchBltMode: ['pi', () => 1],
    // Palettes: LOGPALETTE's entries kept as 0x00RRGGBB; on a screen without one, realizing maps nothing.
    CreatePalette: ['p', (x, lp) => {
      const n = x.r16(lp + 2), colors = new Uint32Array(256);
      for (let i = 0; i < Math.min(n, 256); i++) { const e = x.r32(lp + 4 + 4 * i); colors[i] = ((e & 255) << 16) | (e & 0xff00) | ((e >> 16) & 255); }
      return st.newHandle('palette', { colors });
    }],
    SelectPalette: ['ppi', (x, hdc, hpal) => { const d = dcState(hdc), prev = d.palette || 0x0188000b; d.palette = hpal; return prev; }],   // DEFAULT_PALETTE's
    RealizePalette: ['p', () => 0], UnrealizeObject: ['p', () => 1],
    AnimatePalette: ['puup', (x, hpal, start, n, pe) => {
      const p = st.gdi.get(hpal); if (!p || p.kind !== 'palette') return 0;
      for (let i = 0; i < n && start + i < 256; i++) { const e = x.r32(pe + 4 * i); p.colors[start + i] = ((e & 255) << 16) | (e & 0xff00) | ((e >> 16) & 255); }
      return 1;
    }],
    GetSystemPaletteEntries: ['puup', () => 0],                       // no palette on this screen
    // A palette's entries read and changed (PALETTEENTRY: red, green, blue, flags), and its size changed;
    // the entries a palette has: 256 here, whatever LOGPALETTE asked (Pinball's grows and fills it).
    // The entry nearest a COLORREF (0x00bbggrr), by the sum of squares as Windows matches: Diablo's.
    GetNearestPaletteIndex: ['pu', (x, hpal, cr) => {
      const p = st.gdi.get(hpal); if (!p || p.kind !== 'palette') return 0xffffffff;
      const r = cr & 255, g = (cr >> 8) & 255, b = (cr >> 16) & 255, n = Math.min(p.size || 256, 256);
      let best = 0, bd = Infinity;
      for (let i = 0; i < n; i++) { const c = p.colors[i], d = (((c >> 16) & 255) - r) ** 2 + (((c >> 8) & 255) - g) ** 2 + ((c & 255) - b) ** 2; if (d < bd) { bd = d; best = i; } }
      return best;
    }],
    GdiSetBatchLimit: ['u', () => 20],                                // the previous limit: GDI draws at once here
    GetPaletteEntries: ['puup', (x, hpal, start, n, pe) => {
      const p = st.gdi.get(hpal); if (!p || p.kind !== 'palette') return 0;
      if (!pe) return p.size || 256;
      let k = 0; for (; k < n && start + k < 256; k++) { const c = p.colors[start + k]; x.w32(pe + 4 * k, ((c >> 16) & 255) | (c & 0xff00) | ((c & 255) << 16)); }
      return k;
    }],
    SetPaletteEntries: ['puup', (x, hpal, start, n, pe) => (gdi32.AnimatePalette[1](x, hpal, start, n, pe) ? Math.min(n, 256 - start) : 0)],
    ResizePalette: ['pu', (x, hpal, n) => { const p = st.gdi.get(hpal); if (!p || p.kind !== 'palette') return 0; p.size = Math.min(256, n); return 1; }],
    SetSystemPaletteUse: ['pu', () => 1], GetSystemPaletteUse: ['p', () => 1],   // SYSPAL_STATIC
    // Raster copies: SRCCOPY between DCs (a section selected in a memory DC, the window's own), the
    // stretch by nearest pixels; into the window they reach the screen (lx.fbShow). PatBlt fills
    // BLACKNESS and WHITENESS; other operations copy (WinQuake asks SRCCOPY only).
    // A pixel: COLORREF (0x00BBGGRR) out and in, CLR_INVALID outside the DC. SetPixel returns the colour set.
    GetPixel: ['pii', (x, hdc, X, Y) => { const s = source(x, hdc); if (!s || X < 0 || Y < 0 || X >= s.w || Y >= s.h) return 0xffffffff; const c = s.at(X, Y); return ((c & 255) << 16 | (c & 0xff00) | (c >> 16 & 255)) >>> 0; }],
    SetPixel: ['piiu', (x, hdc, X, Y, cr) => {
      const t = target(x, hdc); if (!t || X < 0 || Y < 0 || X >= t.w || Y >= t.h) return 0xffffffff;
      t.px[Y * t.w + X] = (cr & 255) << 16 | (cr & 0xff00) | (cr >> 16 & 255); t.done(); return cr & 0xffffff;
    }],
    BitBlt: ['piiiipiiu', (x, dst, dx, dy, w, h, src, sx, sy, rop) => blit(x, dst, dx, dy, w, h, src, sx, sy, w, h, rop)],
    StretchBlt: ['piiiipiiiiu', (x, dst, dx, dy, dw, dh, src, sx, sy, sw, sh, rop) => blit(x, dst, dx, dy, dw, dh, src, sx, sy, sw, sh, rop)],
    // PatBlt: BLACKNESS, WHITENESS; PATCOPY (F00021h) the DC's brush -- FreeCell's cells, filled green before
    // their edges are drawn; PATINVERT (5A0049h) the brush XORed in; DSTINVERT (550009h) the pixels inverted.
    PatBlt: ['piiiiu', (x, hdc, X, Y, w, h, rop) => {
      const brush = () => brushColor(dcState(hdc).brush ?? 0x01900010);
      const c = rop === 0x42 ? 0 : rop === 0xff0062 ? 0xffffff : rop === 0xf00021 ? brush() : null;
      if (w < 0) { X += w; w = -w; } if (h < 0) { Y += h; h = -h; }
      const t = (c !== null || rop === 0x5a0049 || rop === 0x550009) && target(x, hdc); if (!t) return 1;
      if (c !== null) fillRect(t, X, Y, X + w, Y + h, c);
      else {
        const k = rop === 0x550009 ? 0xffffff : brush() ?? 0;
        for (let j = Math.max(0, Y); j < Math.min(t.h, Y + h); j++) for (let i = Math.max(0, X); i < Math.min(t.w, X + w); i++) t.px[j * t.w + i] ^= k;
      }
      t.done(); return 1;
    }],
    CreateFontA: ['iiiiiuuuuuuuup', (x, h, w, esc, orient, weight, italic, underline, strike, charset, outPrec, clipPrec, quality, pitch, face) =>
      st.newHandle('font', { height: h, weight, charset: charset & 255, pitch: pitch & 255, face: x.str(face, 32) })],
    // LOGFONTA: lfHeight at 0, lfWeight at 16, lfCharSet at 23, lfFaceName at 28.
    CreateFontIndirectA: ['p', (x, p) => st.newHandle('font', { height: x.r32(p) | 0, weight: x.r32(p + 16), charset: x.r8(p + 23), pitch: x.r8(p + 27), face: x.str(p + 28, 32) })],
  };
  Object.assign(shared, { textOut, isWindowDC, target, rgbOf, gdi32 });
}

export function gdi32MorePart(shared) {
  const { st, dcState, target, gdi32, isWindowDC, screenOrigin, win, send, user32, fillRect } = shared;
  // ---- GDI's pens, brushes and shapes, and DIBs drawn straight to a DC (the classic applications') ----
  const SYSCOLORS = { 0: 0xc8d0d4, 1: 0xa56e3a, 2: 0x6a240a, 3: 0x808080, 4: 0xc8d0d4, 5: 0xffffff, 6: 0, 7: 0, 8: 0, 9: 0xffffff, 10: 0xc8d0d4, 11: 0xc8d0d4,
    12: 0x808080, 13: 0x6a240a, 14: 0xffffff, 15: 0xc8d0d4, 16: 0x808080, 17: 0x808080, 18: 0, 19: 0xc8d0d4, 20: 0xffffff, 21: 0x404040, 22: 0xc8d0d4, 23: 0, 24: 0xe1ffff };
  const rgb = (c) => ((c & 0xff) << 16) | (c & 0xff00) | ((c >>> 16) & 0xff);   // COLORREF (00BBGGRR) -> 00RRGGBB
  // A brush's colour: one made, a system colour's (GetSysColorBrush), a stock one; null for NULL_BRUSH.
  const brushColor = (h) => {
    const o = st.gdi.get(h); if (o && o.kind === 'brush') return o.color;
    if (h >= 0x01a00000 && h < 0x01a00020) return rgb(SYSCOLORS[h - 0x01a00000] ?? 0);
    if (h > 0 && h <= 31) return rgb(SYSCOLORS[h - 1] ?? 0);              // (COLOR_x + 1), a class's background
    return ({ 0x01900010: 0xffffff, 0x01900011: 0xc0c0c0, 0x01900012: 0x808080, 0x01900013: 0x404040, 0x01900014: 0 })[h] ?? null;   // NULL_BRUSH (+5): none
  };
  const rectOf = (x, r) => [x.r32(r) | 0, x.r32(r + 4) | 0, x.r32(r + 8) | 0, x.r32(r + 12) | 0];
  /** A pen's colour mixed with the screen's under the DC's mix mode (SetROP2): R2_BLACK 1, R2_NOT 6,
   *  R2_XORPEN 7, R2_NOP 11, R2_COPYPEN 13 (the default), R2_WHITE 16 -- Minesweeper draws its raised
   *  edges in R2_WHITE with whatever pen is selected. Others draw as the pen. */
  const mix = (rop, c) => (rop === 1 ? () => 0 : rop === 16 ? () => 0xffffff : rop === 6 ? (d) => d ^ 0xffffff : rop === 7 ? (d) => d ^ c : rop === 11 ? (d) => d : () => c);
  // The pen a DC draws with: the program's, or a stock one (WHITE_PEN, NULL_PEN, BLACK_PEN -- a DC's first).
  const penOf = (d) => st.gdi.get(d.pen) || { color: d.pen === 0x01900016 ? 0xffffff : 0, style: d.pen === 0x01900018 ? 5 : 0 };
  // A one-pixel line, its last point left out as LineTo does. One pixel a step along its longer axis, the nearest
  // on the other; half-way between two, the one above or to the left, whichever end it is drawn from.
  const line = (t, x0, y0, x1, y1, c, rop = 13) => {
    const dx = x1 - x0, dy = y1 - y0, n = Math.max(Math.abs(dx), Math.abs(dy)), f = mix(rop, c);
    const near = (d, i) => Math.floor((2 * i * d + n - 1) / (2 * n));
    for (let i = 0; i < n; i++) {
      const X = x0 + near(dx, i), Y = y0 + near(dy, i);
      if (X >= 0 && Y >= 0 && X < t.w && Y < t.h) { const k = Y * t.w + X; t.px[k] = f(t.px[k]); }
    }
  };
  const polygons = (x, hdc, pts, counts) => {
    const d = dcState(hdc), t = target(x, hdc); if (!t) return 1;
    const shapes = []; let at = pts;
    for (const c of counts) { const p = []; for (let i = 0; i < c; i++, at += 8) p.push([x.r32(at) | 0, x.r32(at + 4) | 0]); shapes.push(p); }
    const fill = brushColor(d.brush ?? 0x01900010), pen = penOf(d), edges = [];
    for (const p of shapes) p.forEach((a, i) => { const b = p[(i + 1) % p.length]; if (a[1] !== b[1]) edges.push(a[1] < b[1] ? [a, b, 1] : [b, a, -1]); });
    if (fill !== null) for (const r of polyRects(edges, d.fillMode || 1, 0)) fillRect(t, ...r, fill);
    if (pen.style !== 5) for (const p of shapes) p.forEach((a, i) => line(t, ...a, ...p[(i + 1) % p.length], pen.color, d.rop2 || 13));
    t.done(); return 1;
  };
  // A DIB given as its header and its bits apart (StretchDIBits, SetDIBitsToDevice, CreateDIBitmap): its
  // pixels, through the decoder of packed DIBs.
  // DIB_PAL_COLORS (usage 1): its colour table is 16-bit indices into the palette selected in the DC --
  // Pinball's table, drawn by StretchDIBits so: made RGBQUADs of that palette's entries first.
  const dibPixels = (x, bmi, bits, usage = 0, hdc = 0) => {
    const hs = x.r32(bmi), bpp = x.r16(bmi + 14), n = bpp <= 8 ? (x.r32(bmi + 32) || 1 << bpp) : (x.r32(bmi + 16) === 3 ? 3 : 0);
    const w = x.r32(bmi + 4) | 0, h = Math.abs(x.r32(bmi + 8) | 0), stride = ((w * bpp + 31) >> 5) << 2, head = hs + 4 * n;
    const packed = x.win.heapAlloc(head + stride * h);
    x.write(packed, x.bytes(bmi, hs));
    if (usage === 1 && bpp <= 8) {
      const pal = st.gdi.get(dcState(hdc).palette), colors = pal && pal.kind === 'palette' ? pal.colors : new Uint32Array(256);
      for (let i = 0; i < n; i++) x.w32(packed + hs + 4 * i, colors[x.r16(bmi + hs + 2 * i) & 255]);
    } else x.write(packed + hs, x.bytes(bmi + hs, 4 * n));
    x.write(packed + head, x.bytes(bits, stride * h));
    const d = decodeDib(x, packed); x.win.heapFree(packed); return d;
  };
  const drawPixels = (x, hdc, d, dx, dy, dw, dh, sx, sy, sw, sh) => {
    const t = target(x, hdc); if (!t || !d) return 0;
    for (let j = 0; j < Math.abs(dh); j++) {
      const ty = dy + j, syy = sy + Math.floor(j * sh / Math.abs(dh)); if (ty < 0 || ty >= t.h || syy < 0 || syy >= d.h) continue;
      for (let i = 0; i < Math.abs(dw); i++) {
        const tx = dx + i, sxx = sx + Math.floor(i * sw / Math.abs(dw)); if (tx < 0 || tx >= t.w || sxx < 0 || sxx >= d.w) continue;
        t.px[ty * t.w + tx] = d.px[syy * d.w + sxx];
      }
    }
    t.done(); return Math.abs(dh);
  };
  Object.assign(gdi32, {
    CreateSolidBrush: ['u', (x, c) => st.newHandle('brush', { color: rgb(c) })],
    CreatePen: ['iiu', (x, style, w, c) => st.newHandle('pen', { color: rgb(c), style, width: w })],
    // A glyph's outline, a font's outline metrics: none -- GDI_ERROR, 0 (D3DX8 imports them for its text).
    GetOutlineTextMetricsA: ['pup', () => 0],
    CreatePenIndirect: ['p', (x, lp) => st.newHandle('pen', { color: rgb(x.r32(lp + 12)), style: x.r32(lp), width: x.r32(lp + 4) | 0 })],
    // Lines through points: LineTo from each to the next (a polygon closed back to its first).
    Polyline: ['ppi', (x, hdc, pts, n) => { const d = dcState(hdc), sx = d.penX, sy = d.penY; for (let i = 0; i < n; i++) { const X = x.r32(pts + 8 * i) | 0, Y = x.r32(pts + 8 * i + 4) | 0; if (i) gdi32.LineTo[1](x, hdc, X, Y); else { d.penX = X; d.penY = Y; } } d.penX = sx; d.penY = sy; return 1; }],
    // A polygon: the brush inside it by the DC's fill mode, then the pen's edge. PolyPolygon: all of them one shape.
    Polygon: ['ppi', (x, hdc, pts, n) => (n > 1 ? polygons(x, hdc, pts, [n]) : 0)],
    PolyPolygon: ['pppi', (x, hdc, pts, counts, n) => polygons(x, hdc, pts, Array.from({ length: Math.max(0, n) }, (_, i) => x.r32(counts + 4 * i)))],
    SetPolyFillMode: ['pi', (x, hdc, mode) => { const d = dcState(hdc), prev = d.fillMode || 1; if (mode === 1 || mode === 2) d.fillMode = mode; return prev; }],
    GetPolyFillMode: ['p', (x, hdc) => dcState(hdc).fillMode || 1],
    PolyPolyline: ['pppu', (x, hdc, pts, counts, n) => { let p = pts; for (let i = 0; i < n; i++) { const k = x.r32(counts + 4 * i); gdi32.Polyline[1](x, hdc, p, k); p += 8 * k; } return 1; }],
    // GetObjectType: OBJ_PEN 1, BRUSH 2, DC 3, PAL 5, FONT 6, BITMAP 7, REGION 8, MEMDC 10 (CreateCompatibleDC's);
    // the stock objects by their handles (GetStockObject's brushes 0-5, pens 6-8, fonts 10-17; the DC's first
    // pen, font and bitmap, as GetCurrentObject gives them); a window's DC, 3; no handle, 0.
    GetObjectType: ['p', (x, h) => {
      const o = st.gdi.get(h);
      if (o) return ({ pen: 1, brush: 2, palette: 5, font: 6, bitmap: 7, region: 8, dc: 10 })[o.kind] || 0;
      if (h >= 0x01900010 && h < 0x01900030) { const i = h - 0x01900010; return i <= 5 || i === 18 ? 2 : i <= 8 || i === 19 ? 1 : i === 15 ? 5 : 6; }
      return h === 0x0185000f ? 7 : h === 0x01b00017 ? 1 : h === 0x018a0021 ? 6 : h ? 3 : 0;
    }],
    SetWindowOrgEx: ['piip', (x, dc, X, Y, p) => { if (p) { x.w32(p, 0); x.w32(p + 4, 0); } return 1; }],
    GetWindowOrgEx: ['pp', (x, dc, p) => { x.w32(p, 0); x.w32(p + 4, 0); return 1; }],
    GetViewportOrgEx: ['pp', (x, dc, p) => { x.w32(p, 0); x.w32(p + 4, 0); return 1; }],
    LPtoDP: ['ppi', () => 1], DPtoLP: ['ppi', () => 1],                // MM_TEXT, no origin: the same
    CreateHatchBrush: ['iu', (x, hatch, c) => st.newHandle('brush', { color: rgb(c) })],   // its colour, solid
    CreateBrushIndirect: ['p', (x, lb) => st.newHandle('brush', { color: rgb(x.r32(lb + 4)) })],
    GetCurrentPositionEx: ['pp', (x, hdc, p) => { const d = dcState(hdc); x.w32(p, d.penX | 0); x.w32(p + 4, d.penY | 0); return 1; }],
    MoveToEx: ['piip', (x, hdc, X, Y, old) => { const d = dcState(hdc); if (old) { x.w32(old, d.penX | 0); x.w32(old + 4, d.penY | 0); } d.penX = X; d.penY = Y; return 1; }],
    LineTo: ['pii', (x, hdc, X, Y) => {
      const d = dcState(hdc), t = target(x, hdc), pen = penOf(d);
      if (t && pen.style !== 5) { line(t, d.penX | 0, d.penY | 0, X, Y, pen.color, d.rop2 || 13); t.done(); }   // PS_NULL draws nothing
      d.penX = X; d.penY = Y; return 1;
    }],
    // Ellipse: the brush inside the ellipse the rectangle bounds, the pen's one-pixel edge round it.
    Ellipse: ['piiii', (x, hdc, l, tp, r, b) => {
      const d = dcState(hdc), t = target(x, hdc), pen = penOf(d); if (pen.style === 5) { r--; b--; }
      if (!t || r <= l || b <= tp) return 1;
      const fill = brushColor(d.brush ?? 0x01900010), pc = pen.color;
      const cx = (l + r - 1) / 2, cy = (tp + b - 1) / 2, ax = (r - l) / 2, ay = (b - tp) / 2;
      for (let Y = tp; Y < b; Y++) for (let X = l; X < r; X++) {
        const e = ((X - cx) / ax) ** 2 + ((Y - cy) / ay) ** 2; if (e > 1 || X < 0 || Y < 0 || X >= t.w || Y >= t.h) continue;
        const edge = ((X - cx) / (ax - 1)) ** 2 + ((Y - cy) / (ay - 1)) ** 2 > 1;
        if (edge && pen.style !== 5) t.px[Y * t.w + X] = pc; else if (fill !== null) t.px[Y * t.w + X] = fill;
      }
      t.done(); return 1;
    }],
    // InvertRect: every pixel's colour inverted (Solitaire's selected card).
    InvertRect: ['pp', (x, hdc, r) => {
      const t = target(x, hdc); if (!t) return 1;
      const [l, tp, rr, b] = rectOf(x, r);
      for (let Y = Math.max(0, tp); Y < Math.min(t.h, b); Y++) for (let X = Math.max(0, l); X < Math.min(t.w, rr); X++) t.px[Y * t.w + X] ^= 0xffffff;
      t.done(); return 1;
    }],
    // The mix mode is kept and given back (R2_COPYPEN, 13, at first); drawing is as copy.
    SetROP2: ['pi', (x, hdc, m) => { const d = dcState(hdc), prev = d.rop2 || 13; d.rop2 = m; return prev; }],
    GetROP2: ['p', (x, hdc) => dcState(hdc).rop2 || 13],
    SetBrushOrgEx: ['piip', (x, hdc, X, Y, p) => { if (p) { x.w32(p, 0); x.w32(p + 4, 0); } return 1; }],
    // A window DC's origin on the screen: its client area's corner.
    GetDCOrgEx: ['pp', (x, hdc, p) => { const o = isWindowDC(hdc) ? screenOrigin(st.hwnd) : (hdc >>> 24) === 2 && win(hdc & 0xffffff) ? screenOrigin(hdc & 0xffffff) : { x: 0, y: 0 }; x.w32(p, o.x); x.w32(p + 4, o.y); return 1; }],
    GetLayout: ['p', () => 0], SetLayout: ['pu', () => 0],             // left to right
    GdiFlush: ['', () => 1],
    GetBkMode: ['p', (x, hdc) => dcState(hdc).bkMode], GetTextColor: ['p', (x, hdc) => dcState(hdc).textColor], GetBkColor: ['p', (x, hdc) => dcState(hdc).bkColor],
    // LineDDA: the program's callback for each point of the line (its last excluded), in turn.
    LineDDA: ['iiiipp', (x, x0, y0, x1, y1, fn, data) => {
      const pts = [], dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
      let e = dx - dy, X = x0, Y = y0;
      while ((X !== x1 || Y !== y1) && pts.length < 10000) { pts.push({ fn, args: [X >>> 0, Y >>> 0, data] }); const e2 = 2 * e; if (e2 > -dy) { e -= dy; X += sx; } if (e2 < dx) { e += dx; Y += sy; } }
      return send(x, pts, () => 1, 24);
    }],
    // A rounded rectangle as a square one (its corners' ellipses not drawn); a region filled rectangle by
    // rectangle (src/win32/region.js) -- Winamp 2's dialogs and skins.
    RoundRect: ['piiiiii', (x, hdc, l, tp, r, b) => gdi32.Rectangle[1](x, hdc, l, tp, r, b)],
    FillRgn: ['ppp', (x, hdc, h, hbr) => {
      const g = st.gdi.get(h); if (!g || g.kind !== 'region') return 0;
      const rc = x.win.heapAlloc(16);
      for (const q of g.rects) { q.forEach((v, i) => x.w32(rc + 4 * i, v)); user32.FillRect[1](x, hdc, rc, hbr); }
      x.win.heapFree(rc); return 1;
    }],
    Rectangle: ['piiii', (x, hdc, l, tp, r, b) => {
      const d = dcState(hdc), t = target(x, hdc); if (!t) return 1;
      const fill = brushColor(d.brush ?? 0x01900010), pen = penOf(d), pc = pen.color;
      if (fill !== null) fillRect(t, l, tp, r - 1, b - 1, fill);      // with no pen, its right and bottom edges are left out
      if (pen.style !== 5) { fillRect(t, l, tp, r, tp + 1, pc); fillRect(t, l, b - 1, r, b, pc); fillRect(t, l, tp, l + 1, b, pc); fillRect(t, r - 1, tp, r, b, pc); }
      t.done(); return 1;
    }],
    // BITMAP (bmType, bmWidth, bmHeight, bmWidthBytes, bmPlanes, bmBitsPixel, bmBits) for a bitmap -- a DIB
    // section's with its own depth and row size, and given room for one (84 bytes), the whole DIBSECTION:
    // its creation header (the height positive, sizes and resolutions zero), the masks of BI_BITFIELDS,
    // no section handle or offset (Wine's d3d9 test_getdc); LOGBRUSH for a brush; LOGPEN for a pen.
    GetObjectA: ['pip', (x, h, n, p) => {
      const o = st.gdi.get(h);
      if (!o) return 0;
      // A font's LOGFONTA (60 bytes): what CreateFontIndirectA was given, or the call's arguments.
      if (o.kind === 'font' && 'height' in o) {
        if (!p) return 60;
        const b = new Uint8Array(60), v = new DataView(b.buffer), face = new TextEncoder().encode(o.face || '').subarray(0, 31), k = Math.min(n, 60);
        v.setInt32(0, o.height, true); v.setInt32(16, o.weight | 0, true); b[23] = o.charset | 0; b[27] = o.pitch | 0; b.set(face, 28);
        x.write(p, b.subarray(0, k)); return k;
      }
      if (o.kind === 'bitmap') {
        const dib = o.dib || o.dib8, bpp = o.dib ? x.r16(o.dib.bmi + 14) : o.dib8 ? 8 : 32, whole = dib && n >= 84;
        if (!p) return dib ? 84 : 24;
        x.write(p, new Uint8Array(Math.min(n, whole ? 84 : 24)));
        x.w32(p + 4, o.w); x.w32(p + 8, o.h); x.w32(p + 12, dib ? ((o.w * bpp + 31) >> 3) & ~3 : o.w * 4); x.w16(p + 16, 1); x.w16(p + 18, bpp);
        if (n >= 24) x.w32(p + 20, dib ? dib.bits : 0);
        if (!whole) return Math.min(n, 24);
        const comp = o.dib ? x.r32(o.dib.bmi + 16) : 0;
        x.w32(p + 24, 40); x.w32(p + 28, o.w); x.w32(p + 32, o.h); x.w16(p + 36, 1); x.w16(p + 38, bpp); x.w32(p + 40, comp);
        if (o.dib) { x.w32(p + 56, x.r32(o.dib.bmi + 32)); x.w32(p + 60, x.r32(o.dib.bmi + 36)); }
        if (comp === 3) for (let i = 0; i < 3; i++) x.w32(p + 64 + 4 * i, x.r32(o.dib.bmi + 40 + 4 * i));
        return 84;
      }
      if (o.kind === 'brush') { if (!p) return 12; x.w32(p, 0); x.w32(p + 4, rgb(o.color)); x.w32(p + 8, 0); return 12; }
      if (o.kind === 'pen') { if (!p) return 16; x.w32(p, o.style); x.w32(p + 4, o.width); x.w32(p + 8, 0); x.w32(p + 12, rgb(o.color)); return 16; }
      return 0;
    }],
    GetCurrentObject: ['pu', (x, hdc, type) => { const d = dcState(hdc); return type === 1 ? d.pen || 0x01b00017 : type === 2 ? d.brush || 0x01900010 : type === 7 ? st.dcBitmaps.get(hdc) || 0x0185000f : type === 6 ? st.dcFonts.get(hdc) || 0x018a0021 : 0; }],
    // A bitmap of the program's own bits: 1 bit (a mask) or as many as the screen's; zeroed without them.
    CreateBitmap: ['iiuup', (x, w, h, planes, bpp, bits) => {
      const px = new Uint32Array(Math.max(0, w * h));
      if (bits && bpp === 1) { const stride = ((w + 15) >> 4) << 1, raw = x.bytes(bits, stride * h); for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) px[y * w + i] = (raw[y * stride + (i >> 3)] >> (7 - (i & 7))) & 1 ? 0xffffff : 0; }
      // Rows from the top, each a whole number of words: 32 bits (Unity 2019's banner) or 24.
      if (bits && (bpp === 32 || bpp === 24)) { const n = bpp >> 3, stride = (w * n + 1) & ~1, raw = x.bytes(bits, stride * h); for (let y = 0, k = 0; y < h; y++) for (let i = 0, q = y * stride; i < w; i++, q += n) px[k++] = (raw[q] | (raw[q + 1] << 8) | (raw[q + 2] << 16) | (n === 4 ? raw[q + 3] << 24 : 0)) >>> 0; }
      return st.newHandle('bitmap', { w, h, px, mono: bpp === 1 && planes === 1 });
    }],
    // A bitmap's bits in its own format: rows of words for a mask, 32-bit pixels (as GetObject says) else.
    GetBitmapBits: ['pip', (x, h, cb, p) => {
      const o = st.gdi.get(h); if (!o || o.kind !== 'bitmap') return 0;
      let b;
      if (o.mono) { const stride = ((o.w + 15) >> 4) << 1; b = new Uint8Array(stride * o.h); for (let y = 0; y < o.h; y++) for (let i = 0; i < o.w; i++) if (o.px[y * o.w + i] & 0xffffff) b[y * stride + (i >> 3)] |= 0x80 >> (i & 7); }
      else b = new Uint8Array(o.px.buffer, o.px.byteOffset, o.w * o.h * 4);
      const k = Math.min(cb, b.length); if (p) x.write(p, b.subarray(0, k)); return k;
    }],
    SetBitmapBits: ['pip', (x, h, cb, p) => {
      const o = st.gdi.get(h); if (!o || o.kind !== 'bitmap') return 0;
      if (o.mono) { const stride = ((o.w + 15) >> 4) << 1, raw = x.bytes(p, Math.min(cb, stride * o.h)); for (let y = 0; y < o.h; y++) for (let i = 0; i < o.w; i++) { const q = y * stride + (i >> 3); if (q < raw.length) o.px[y * o.w + i] = (raw[q] >> (7 - (i & 7))) & 1 ? 0xffffff : 0; } return raw.length; }
      const k = Math.min(cb, o.w * o.h * 4) & ~3, raw = x.bytes(p, k); new Uint8Array(o.px.buffer, o.px.byteOffset, k).set(raw); return k;
    }],
    CreateDIBitmap: ['ppupp' + 'u', (x, hdc, bih, init, bits, bmi) => {
      const w = x.r32(bih + 4) | 0, h = Math.abs(x.r32(bih + 8) | 0);
      const d = init & 4 && bits && bmi ? dibPixels(x, bmi, bits) : null;   // CBM_INIT
      return st.newHandle('bitmap', d && d.w === w ? d : { w, h, px: new Uint32Array(Math.max(0, w * h)) });
    }],
    StretchDIBits: ['piiiiiiiippuu', (x, hdc, dx, dy, dw, dh, sx, sy, sw, sh, bits, bmi, usage) => {
      const d = dibPixels(x, bmi, bits, usage, hdc); if (!d) return 0;
      // The source rectangle counts from the DIB's bottom for a bottom-up DIB.
      const syTop = (x.r32(bmi + 8) | 0) > 0 ? d.h - sy - sh : sy;
      return drawPixels(x, hdc, d, dx, dy, dw, dh, sx, syTop, sw, sh);
    }],
    SetDIBitsToDevice: ['piiuuiiuuppu', (x, hdc, dx, dy, w, h, sx, sy, start, lines, bits, bmi, usage) => {
      const d = dibPixels(x, bmi, bits, usage, hdc); if (!d) return 0;
      const syTop = (x.r32(bmi + 8) | 0) > 0 ? d.h - sy - h : sy;
      return drawPixels(x, hdc, d, dx, dy, w, h, sx, syTop, w, h);
    }],
    GetTextExtentPointA: ['ppip', (x, hdc, str, n, size) => gdi32.GetTextExtentPoint32A[1](x, hdc, str, n, size)],
    CreateICA: ['pppp', () => st.hdc],
  });
  Object.assign(shared, { SYSCOLORS, brushColor, rectOf });
}
