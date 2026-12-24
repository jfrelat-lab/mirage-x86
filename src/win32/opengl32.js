// opengl32.js — opengl32.dll (XP's 368 ordinals) and glu32.dll of src/win32/api.js.
import { GL_MORE } from '../hle/x11-more.js';
import { NOT } from './common.js';
import { ppemForHeight } from './truetype.js';
import { textMesh, glyphOutlines } from './textmesh.js';
import { gl as glTable, glu as gluTable } from '../hle/gl.js';

/*
 * OPENGL32.DLL'S EXPORTS, in the order that numbers them: Windows XP's opengl32.dll exports these 368
 * names with ordinals 1 to 366 in ASCII order (the Glmf metafile calls, OpenGL 1.1 and glDebugEntry,
 * wgl). A program can import by ordinal, and Crinkler's /RANGE does -- an intro then calls "the
 * function 37 after glAccum" -- so the numbering is part of the interface: Stripped (2009) called
 * glEnable where it meant wglCreateContext while the ordinals were ours. OpenGL 1.1's names are
 * PRISM's src/env/opengl32.c's, with glGetTexLevelParameterfv and iv, which it does not export.
 */
const GL11 = `
  glAccum glAlphaFunc glAreTexturesResident glArrayElement glBegin glBindTexture glBitmap glBlendFunc 
  glCallList glCallLists glClear glClearAccum glClearColor glClearDepth glClearIndex glClearStencil glClipPlane 
  glColor3b glColor3bv glColor3d glColor3dv glColor3f glColor3fv glColor3i glColor3iv glColor3s glColor3sv 
  glColor3ub glColor3ubv glColor3ui glColor3uiv glColor3us glColor3usv glColor4b glColor4bv glColor4d 
  glColor4dv glColor4f glColor4fv glColor4i glColor4iv glColor4s glColor4sv glColor4ub glColor4ubv glColor4ui 
  glColor4uiv glColor4us glColor4usv glColorMask glColorMaterial glColorPointer glCopyPixels glCopyTexImage1D 
  glCopyTexImage2D glCopyTexSubImage1D glCopyTexSubImage2D glCullFace glDeleteLists glDeleteTextures 
  glDepthFunc glDepthMask glDepthRange glDisable glDisableClientState glDrawArrays glDrawBuffer glDrawElements 
  glDrawPixels glEdgeFlag glEdgeFlagPointer glEdgeFlagv glEnable glEnableClientState glEnd glEndList 
  glEvalCoord1d glEvalCoord1dv glEvalCoord1f glEvalCoord1fv glEvalCoord2d glEvalCoord2dv glEvalCoord2f 
  glEvalCoord2fv glEvalMesh1 glEvalMesh2 glEvalPoint1 glEvalPoint2 glFeedbackBuffer glFinish glFlush glFogf 
  glFogfv glFogi glFogiv glFrontFace glFrustum glGenLists glGenTextures glGetBooleanv glGetClipPlane 
  glGetDoublev glGetError glGetFloatv glGetIntegerv glGetLightfv glGetLightiv glGetMapdv glGetMapfv glGetMapiv 
  glGetMaterialfv glGetMaterialiv glGetPixelMapfv glGetPixelMapuiv glGetPixelMapusv glGetPointerv 
  glGetPolygonStipple glGetString glGetTexEnvfv glGetTexEnviv glGetTexGendv glGetTexGenfv glGetTexGeniv 
  glGetTexImage glGetTexLevelParameterfv glGetTexLevelParameteriv glGetTexParameterfv glGetTexParameteriv glHint glIndexMask glIndexPointer glIndexd glIndexdv 
  glIndexf glIndexfv glIndexi glIndexiv glIndexs glIndexsv glIndexub glIndexubv glInitNames glInterleavedArrays 
  glIsEnabled glIsList glIsTexture glLightModelf glLightModelfv glLightModeli glLightModeliv glLightf glLightfv 
  glLighti glLightiv glLineStipple glLineWidth glListBase glLoadIdentity glLoadMatrixd glLoadMatrixf glLoadName 
  glLogicOp glMap1d glMap1f glMap2d glMap2f glMapGrid1d glMapGrid1f glMapGrid2d glMapGrid2f glMaterialf 
  glMaterialfv glMateriali glMaterialiv glMatrixMode glMultMatrixd glMultMatrixf glNewList glNormal3b 
  glNormal3bv glNormal3d glNormal3dv glNormal3f glNormal3fv glNormal3i glNormal3iv glNormal3s glNormal3sv 
  glNormalPointer glOrtho glPassThrough glPixelMapfv glPixelMapuiv glPixelMapusv glPixelStoref glPixelStorei 
  glPixelTransferf glPixelTransferi glPixelZoom glPointSize glPolygonMode glPolygonOffset glPolygonStipple 
  glPopAttrib glPopClientAttrib glPopMatrix glPopName glPrioritizeTextures glPushAttrib glPushClientAttrib 
  glPushMatrix glPushName glRasterPos2d glRasterPos2dv glRasterPos2f glRasterPos2fv glRasterPos2i 
  glRasterPos2iv glRasterPos2s glRasterPos2sv glRasterPos3d glRasterPos3dv glRasterPos3f glRasterPos3fv 
  glRasterPos3i glRasterPos3iv glRasterPos3s glRasterPos3sv glRasterPos4d glRasterPos4dv glRasterPos4f 
  glRasterPos4fv glRasterPos4i glRasterPos4iv glRasterPos4s glRasterPos4sv glReadBuffer glReadPixels glRectd 
  glRectdv glRectf glRectfv glRecti glRectiv glRects glRectsv glRenderMode glRotated glRotatef glScaled 
  glScalef glScissor glSelectBuffer glShadeModel glStencilFunc glStencilMask glStencilOp glTexCoord1d 
  glTexCoord1dv glTexCoord1f glTexCoord1fv glTexCoord1i glTexCoord1iv glTexCoord1s glTexCoord1sv glTexCoord2d 
  glTexCoord2dv glTexCoord2f glTexCoord2fv glTexCoord2i glTexCoord2iv glTexCoord2s glTexCoord2sv glTexCoord3d 
  glTexCoord3dv glTexCoord3f glTexCoord3fv glTexCoord3i glTexCoord3iv glTexCoord3s glTexCoord3sv glTexCoord4d 
  glTexCoord4dv glTexCoord4f glTexCoord4fv glTexCoord4i glTexCoord4iv glTexCoord4s glTexCoord4sv 
  glTexCoordPointer glTexEnvf glTexEnvfv glTexEnvi glTexEnviv glTexGend glTexGendv glTexGenf glTexGenfv 
  glTexGeni glTexGeniv glTexImage1D glTexImage2D glTexParameterf glTexParameterfv glTexParameteri 
  glTexParameteriv glTexSubImage1D glTexSubImage2D glTranslated glTranslatef glVertex2d glVertex2dv glVertex2f 
  glVertex2fv glVertex2i glVertex2iv glVertex2s glVertex2sv glVertex3d glVertex3dv glVertex3f glVertex3fv 
  glVertex3i glVertex3iv glVertex3s glVertex3sv glVertex4d glVertex4dv glVertex4f glVertex4fv glVertex4i 
  glVertex4iv glVertex4s glVertex4sv glVertexPointer glViewport
`.trim().split(/\s+/);
const OPENGL32 = ['GlmfBeginGlsBlock', 'GlmfCloseMetaFile', 'GlmfEndGlsBlock', 'GlmfEndPlayback', 'GlmfInitPlayback', 'GlmfPlayGlsRecord',
  ...GL11, 'glDebugEntry',
  'wglChoosePixelFormat', 'wglCopyContext', 'wglCreateContext', 'wglCreateLayerContext', 'wglDeleteContext', 'wglDescribeLayerPlane',
  'wglDescribePixelFormat', 'wglGetCurrentContext', 'wglGetCurrentDC', 'wglGetDefaultProcAddress', 'wglGetLayerPaletteEntries',
  'wglGetPixelFormat', 'wglGetProcAddress', 'wglMakeCurrent', 'wglRealizeLayerPalette', 'wglSetLayerPaletteEntries', 'wglSetPixelFormat',
  'wglShareLists', 'wglSwapBuffers', 'wglSwapLayerBuffers', 'wglSwapMultipleBuffers', 'wglUseFontBitmapsA', 'wglUseFontBitmapsW',
  'wglUseFontOutlinesA', 'wglUseFontOutlinesW'].sort((p, q) => (p < q ? -1 : p > q ? 1 : 0));
/** `fns` numbered as opengl32.dll numbers them, every one of its names present (NOT those unanswered). */
export const numbered = (fns) => {
  const out = {};
  OPENGL32.forEach((name, i) => { const f = fns[name] || NOT('opengl32', name); out[name] = [f[0], f[1], { ...(f[2] || {}), ordinal: i + 1 }]; });
  for (const [name, f] of Object.entries(fns)) if (!out[name]) out[name] = f;   // GL 2.0 and extensions: wglGetProcAddress's
  return out;
};

// A part of win32Apis (src/win32/api.js): its code as it was there, the names it reads from the parts before it
// (and after it, bound once they exist) taken from `shared`, the ones others read put back in it.
export function opengl32Part(shared) {
  const { gl, gdi32, st, glu } = shared;
  // ---- opengl32 and glu32: src/hle/gl.js's GL, stdcall; wgl ------------------------------------------
  const opengl32 = { ...(gl || glTable().fns) };
  if (!gl) for (const [name, sig] of Object.entries(GL_MORE)) opengl32[name] ||= [sig, (x, ...a) => x.backend.gl(name, a)];   // the recorder's
  delete opengl32.glXGetProcAddress; delete opengl32.glXGetProcAddressARB;
  // A 64-bit program's arrays of strings (glShaderSource's char**, its second argument the count) hold 8-byte
  // pointers, which PRISM's GL reads as 4-byte ones: narrowed into a 4-byte array on the heap first, as
  // src/hle/gl64.js does for Linux (a program's pointers are below 4 GB). Bunker Era 64k gives its shaders
  // as two strings, "#version 130" then the body.
  for (const name of ['glShaderSource', 'glShaderSourceARB', 'glCreateShaderProgramv']) {
    const f = opengl32[name]; if (!f) continue;
    opengl32[name] = [f[0], (x, ...a) => {
      if (x.abi.slot !== 8 || !a[2]) return f[1](x, ...a);
      const n = a[1] | 0, arr = x.win.heapAlloc(4 * Math.max(n, 1));
      for (let i = 0; i < n; i++) x.w32(arr + 4 * i, x.r32(a[2] + 8 * i));
      try { return f[1](x, a[0], a[1], arr, ...a.slice(3)); } finally { x.win.heapFree(arr); }
    }, f[2]];
  }
  // The contexts: a handle, and PRISM's context once it is first needed (its share group is chosen at its making,
  // wglShareLists's here before that). The first is the one PRISM's GL starts with. A pbuffer is a DC of its own.
  const contexts = new Map(), pbuffers = new Map(), current = { ctx: 0, hdc: 0 };
  let firstTaken = false;
  const realize = (x, c) => {
    const G = x.backend.glContexts;
    if (G && !c.gl) c.gl = c.first ? G.first : G.create(c.share ? realize(x, c.share).gl : null);
    return c;
  };
  Object.assign(opengl32, {
    // opengl32's own pixel-format calls, as a standalone driver's (a 3Dfx MiniGL) are: gdi32's answers.
    wglChoosePixelFormat: gdi32.ChoosePixelFormat, wglSetPixelFormat: gdi32.SetPixelFormat, wglGetPixelFormat: gdi32.GetPixelFormat,
    wglDescribePixelFormat: gdi32.DescribePixelFormat,
    wglCreateContext: ['p', () => {
      const first = !firstTaken, h = first ? st.hglrc : st.newHandle('glrc', {});
      firstTaken = true; contexts.set(h, { first, share: null, gl: null });
      return h;
    }],
    // The GL surface takes the window's size when a context is made current, and again whenever that size
    // changed: Quake II re-creates its window and context at a new video mode (800x600 from its menu).
    wglMakeCurrent: ['pp', (x, hdc, ctx) => {
      const c = ctx ? contexts.get(ctx) : null, p = pbuffers.get(hdc);
      if (!ctx) { current.ctx = current.hdc = 0; return 1; }
      if (!c) return 0;
      if (!p && (!st.mode || st.glW !== st.w || st.glH !== st.h)) { st.mode = true; st.glW = st.w; st.glH = st.h; x.backend.setVideoMode(st.w, st.h, true); }
      if (x.backend.glContexts) x.backend.glContexts.makeCurrent(realize(x, c).gl, p ? p.drawable : null);
      current.ctx = ctx; current.hdc = hdc;
      return 1;
    }],
    wglDeleteContext: ['p', (x, ctx) => {
      const c = contexts.get(ctx);
      if (!c) return 0;
      if (c.gl) x.backend.glContexts.remove(c.gl);
      contexts.delete(ctx); if (current.ctx === ctx) current.ctx = current.hdc = 0;
      return 1;
    }],
    wglShareLists: ['pp', (x, from, to) => {                           // `to` takes the objects of `from`: before it has any
      const a = contexts.get(from), b = contexts.get(to);
      if (!a || !b) return 0;
      if (!b.gl && !b.first && a !== b) b.share = a;
      return 1;
    }],
    wglGetCurrentDC: ['', () => current.hdc], wglGetCurrentContext: ['', () => current.ctx],
    // WGL_ARB_pbuffer: an off-screen drawable, whose DC wglMakeCurrent takes.
    wglCreatePbufferARB: ['piiip', (x, hdc, format, w, h) => {
      if (w <= 0 || h <= 0 || w > PBUFFER_MAX || h > PBUFFER_MAX) return 0;
      const p = { w, h, drawable: x.backend.glContexts ? x.backend.glContexts.drawable(w, h) : null, hdc: st.newHandle('dc', {}) };
      pbuffers.set(p.hdc, p);
      return st.newHandle('pbuffer', { hdc: p.hdc });
    }],
    wglGetPbufferDCARB: ['p', (x, h) => pbufferOf(h)?.hdc ?? 0],
    wglReleasePbufferDCARB: ['pp', (x, h) => (pbufferOf(h) ? 1 : 0)],
    wglDestroyPbufferARB: ['p', (x, h) => {
      const p = pbufferOf(h);
      if (!p) return 0;
      pbuffers.delete(p.hdc); if (p.drawable) x.backend.glContexts.drop(p.drawable);
      return 1;
    }],
    wglQueryPbufferARB: ['pip', (x, h, at, out) => {
      const p = pbufferOf(h), v = p && { 0x2034: p.w, 0x2035: p.h, 0x2036: 0 }[at];   // WIDTH, HEIGHT, LOST
      if (v === undefined || v === null) return 0;
      x.w32(out, v); return 1;
    }],
    wglGetProcAddress: ['p', (x, name) => x.win.proc(x.win.modules.get('opengl32.dll'), x.str(name))],
    // wglUseFontBitmaps(hdc, first, count, listBase): display list listBase + i draws character first + i of the
    // DC's font as a glBitmap -- its cell, ascent over descent, the origin on the baseline -- and moves the
    // raster position on by the character's advance, as Windows' lists do. glCallLists then writes a string
    // (Bunker Era 64k's captions; the 2000s' demos and tools' text over OpenGL). The glyphs are GDI's own
    // (common.js fillGlyph), one bit a pixel; with no font, each list only advances.
    wglUseFontBitmapsA: ['puuu', (x, hdc, first, count, base) => fontLists(x, hdc, first, count, base)],
    wglUseFontBitmapsW: ['puuu', (x, hdc, first, count, base) => fontLists(x, hdc, first, count, base)],
    // wglUseFontOutlines(hdc, first, count, listBase, deviation, extrusion, format, lpgmf): each character a list of
    // polygons (format 1) or lines (0) in ems, its front face at z = 0 looking to +z, its sides and back behind it
    // to -extrusion, then a translation by its advance; its metrics as GLYPHMETRICSFLOAT.
    wglUseFontOutlinesA: ['puuuffup', (x, ...a) => outlineLists(x, ...a)],
    wglUseFontOutlinesW: ['puuuffup', (x, ...a) => outlineLists(x, ...a)],
    // WGL_ARB_extensions_string and WGL_ARB_pixel_format, by wglGetProcAddress (ASD's demos leave without the second):
    // the one pixel format of gdi32's DescribePixelFormat, chosen unless it is asked more than it has -- samples, a float
    // or a stereo format: then none, and the program asks again with less.
    wglGetExtensionsStringARB: ['p', (x) => wglExtensions(x)], wglGetExtensionsStringEXT: ['', (x) => wglExtensions(x)],
    wglChoosePixelFormatARB: ['pppupp', (x, hdc, ints, floats, max, formats, count) => {
      let ok = max > 0;
      const least = new Set([0x2014, 0x2015, 0x2017, 0x2019, 0x201b, 0x201d, 0x2022, 0x2023, 0x2024, 0x202d, 0x202e, 0x202f, 0x2030, 0x2041, 0x2042]);   // colour, accumulation, depth, stencil, pbuffers, sample counts: at least
      if (ints) for (let p = ints, n = 0; x.r32(p) && n < 64; p += 8, n++) {
        const at = x.r32(p), want = x.r32(p + 4) | 0, has = pixelFormat(at);
        if (has === undefined || at === 0x2003 || at === 0x2007) continue;   // WGL_ACCELERATION and SWAP_METHOD: hints here
        if (least.has(at) ? has < want : has !== want) ok = false;
      }
      if (count) x.w32(count, ok ? 1 : 0);
      if (ok && formats) x.w32(formats, 1);
      return 1;
    }],
    wglGetPixelFormatAttribivARB: ['piiupp', (x, hdc, format, plane, n, attrs, values) => {
      if (format > 1) return 0;                                        // 0 asks only how many there are
      for (let i = 0; i < n; i++) { const v = pixelFormat(x.r32(attrs + 4 * i)); if (v === undefined) return 0; x.w32(values + 4 * i, v); }
      return 1;
    }],
    wglSwapLayerBuffers: ['pu', (x) => gdi32.SwapBuffers[1](x)],
    wglSwapBuffers: ['p', (x) => gdi32.SwapBuffers[1](x)],              // opengl32's own name for it (Quake II's ref_gl asks it by GetProcAddress)
  });
  const PBUFFER_MAX = 4096, pbufferOf = (h) => { const p = st.gdi.get(h); return (p?.kind === 'pbuffer' && pbuffers.get(p.hdc)) || null; };
  let extText = 0;
  const wglExtensions = (x) => extText || (extText = x.win.heapAlloc(128), x.write(extText, new TextEncoder().encode('WGL_ARB_extensions_string WGL_EXT_extensions_string WGL_ARB_pixel_format WGL_ARB_pbuffer\0')), extText);
  // WGL_ARB_pixel_format's attributes of format 1; undefined for one it does not name.
  const FORMAT = { 0x2000: 1, 0x2001: 1, 0x2002: 0, 0x2003: 0x2027, 0x2004: 0, 0x2005: 0, 0x2006: 0, 0x2007: 0x2028, 0x2008: 0, 0x2009: 0, 0x200a: 0,
    0x200c: 0, 0x200d: 0, 0x200e: 0, 0x200f: 0, 0x2010: 1, 0x2011: 1, 0x2012: 0, 0x2013: 0x202b, 0x2014: 32, 0x2015: 8, 0x2016: 16, 0x2017: 8, 0x2018: 8,
    0x2019: 8, 0x201a: 0, 0x201b: 8, 0x201c: 24, 0x201d: 0, 0x201e: 0, 0x201f: 0, 0x2020: 0, 0x2021: 0, 0x2022: 24, 0x2023: 8, 0x2024: 0,
    0x202d: 1, 0x202e: 4096 * 4096, 0x202f: 4096, 0x2030: 4096, 0x2041: 0, 0x2042: 0 };
  const pixelFormat = (at) => FORMAT[at];
  const fontLists = (x, hdc, first, count, base) => {
    const gl = opengl32;
    if (!gl.glNewList || !gl.glEndList || !gl.glBitmap) return 0;
    const m = shared.textMetrics(hdc);
    for (let i = 0; i < count; i++) {
      const g = m.font ? m.font.glyph(first + i, m.ppem) : null, adv = g ? g.cellIncX : m.avg;
      gl.glNewList[1](x, base + i, 0x1300);                            // GL_COMPILE
      const w = g ? Math.max(1, adv, Math.ceil(g.originX + g.blackBoxX)) : 0, h = g ? m.height : 0;
      if (!w || !h) { gl.glBitmap[1](x, 0, 0, 0, 0, adv, 0, 0); gl.glEndList[1](x); continue; }
      const bm = { w, h, px: new Uint32Array(w * h) };
      shared.fillGlyph(bm, g, 0, m.ascent, 1);
      const stride = ((w + 31) >> 5) << 2, bits = new Uint8Array(stride * h);   // GL_UNPACK_ALIGNMENT 4, rows bottom up
      for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) if (bm.px[(h - 1 - r) * w + c]) bits[r * stride + (c >> 3)] |= 0x80 >> (c & 7);
      const p = x.win.heapAlloc(bits.length);
      x.write(p, bits);
      try { gl.glBitmap[1](x, w, h, 0, m.descent, adv, 0, p); } finally { x.win.heapFree(p); }
      gl.glEndList[1](x);
    }
    return 1;
  };
  const outlineLists = (x, hdc, first, count, base, deviation, extrusion, format, pGM) => {
    const gl = opengl32, call = (n, ...a) => gl[n][1](x, ...a);
    if (!gl.glNewList || !gl.glNormal3f || !gl.glTranslatef) return 0;
    const m = shared.textMetrics(hdc), font = m.font, ppem = font ? ppemForHeight(font, font.em) : 0;
    for (let i = 0; i < count; i++) {
      const ch = String.fromCharCode(first + i), g = font ? font.glyph(first + i, ppem) : null, em = font ? font.em : 1;
      const adv = g ? g.cellIncX / em : 0.5;
      call('glNewList', base + i, 0x1300);                             // GL_COMPILE
      if (g && format === 0) {
        for (const ol of glyphOutlines(font, ppem, ch, deviation)) {
          call('glBegin', 2);                                          // GL_LINE_LOOP
          for (const p of ol) call('glVertex3f', p.x, p.y, 0);
          call('glEnd');
        }
      } else if (g) {
        // D3DXCreateText's mesh is this one mirrored in z, for a left-handed system: the triangles turn over with it.
        const t = textMesh(font, ppem, ch, deviation, extrusion);
        if (t) {
          call('glBegin', 4);                                          // GL_TRIANGLES
          // Flat (no extrusion): the one face, already the right way round -- after the sides, before its double.
          const from = extrusion ? 0 : 2 * t.points, to = extrusion ? t.nFaces : from + (t.nFaces - from) / 2;
          for (let f = from; f < to; f++) {
            const v = (extrusion ? [0, 2, 1] : [0, 1, 2]).map((k) => 6 * t.faces[3 * f + k]);
            for (const o of v) {
              call('glNormal3f', t.verts[o + 3], t.verts[o + 4], extrusion ? -t.verts[o + 5] : 1);
              call('glVertex3f', t.verts[o], t.verts[o + 1], extrusion ? -t.verts[o + 2] - extrusion : 0);
            }
          }
          call('glEnd');
        }
      }
      call('glTranslatef', adv, 0, 0);
      call('glEndList');
      if (pGM) x.write(pGM + 24 * i, new Uint8Array(new Float32Array(g ? [g.blackBoxX / em, g.blackBoxY / em, g.originX / em, g.originY / em, adv, 0] : [0, 0, 0, 0, adv, 0]).buffer));
    }
    return 1;
  };
  const glu32 = { ...(glu || gluTable().fns) };
  Object.assign(shared, { opengl32, glu32 });
}
