// egl.js — javax.microedition.khronos.egl as a GLSurfaceView's own chooser and context factory call it: one display, one
// configuration (eight bits a colour, a depth of 24, a stencil of 8), and contexts that say which OpenGL ES they are for.

const K = 'Ljavax/microedition/khronos/egl/', EGL = `${K}EGL10;`, DPY = `${K}EGLDisplay;`, CFG = `${K}EGLConfig;`, CTX = `${K}EGLContext;`, SFC = `${K}EGLSurface;`, O = 'Ljava/lang/Object;';
const VIEW = 'Landroid/opengl/GLSurfaceView;', CHOOSER = 'Landroid/opengl/GLSurfaceView$EGLConfigChooser;', FACTORY = 'Landroid/opengl/GLSurfaceView$EGLContextFactory;';
/** What the configuration has, by EGL's numbers. */
const HAS = { 0x3020: 32, 0x3021: 8, 0x3022: 8, 0x3023: 8, 0x3024: 8, 0x3025: 24, 0x3026: 8, 0x3027: 0x3038, 0x3028: 1, 0x3031: 0, 0x3032: 0, 0x3033: 7, 0x3040: 5, 0x303f: 0x308e };

/** The signatures of EGL's C functions (egl()'s `native`), known before the application starts: its libraries are linked first. */
export const EGL_NATIVE = { eglGetDisplay: 'p', eglInitialize: 'ppp', eglTerminate: 'p', eglGetError: '', eglBindAPI: 'i', eglReleaseThread: '', eglWaitGL: '', eglWaitClient: '', eglWaitNative: 'i', eglSwapInterval: 'pi', eglChooseConfig: 'pppip', eglGetConfigs: 'ppip', eglGetConfigAttrib: 'ppip', eglCreateContext: 'pppp', eglDestroyContext: 'pp', eglDestroySurface: 'pp', eglCreateWindowSurface: 'pppp', eglCreatePbufferSurface: 'ppp', eglMakeCurrent: 'pppp', eglQuerySurface: 'ppip', eglGetCurrentContext: '', eglGetCurrentSurface: 'i', eglGetCurrentDisplay: '', eglSwapBuffers: 'pp' };
export const EGL_INTERFACES = ['javax.microedition.khronos.egl.EGL', 'android.graphics.SurfaceTexture$OnFrameAvailableListener', 'android.opengl.GLSurfaceView$EGLConfigChooser', 'android.opengl.GLSurfaceView$EGLContextFactory'];

/** `chosen(G)`: the view's own chooser and factory gone through, before its renderer is told of a surface. */
export function egl(vm, { state, only, call, G, lx, again = () => {} }) {
  // A view that becomes EGL's is drawn again: its place left open over the GL picture (drawn before, it was black and covered it).
  const gl = (v) => { if (!v.gl) { v.gl = true; again(); } G.view = v; G.egl = true; };
  const { define, create, find, constants } = vm, yes = () => 1;
  /** Where the view is on the screen, for OpenGL, counted from the lower left corner (as a GLSurfaceView's frame does). */
  const placed = (v) => { if (!v || !v.mw) return; let l = 0, t = 0; for (let u = v; u; u = u.parent) { l += u.l; t += u.t - (u !== v && u.kind === 'scroll' ? u.scroll : 0); } state.place = [l, state.height - t - v.mh]; };
  for (const d of [DPY, SFC]) define(d);
  define(EGL, { implements: [`${K}EGL;`], methods: {
    [`eglGetDisplay(${O})${DPY}`]: () => only(DPY), [`eglInitialize(${DPY}[I)Z`]: (d, v) => { if (v) { v[0] = 1; v[1] = 4; } return 1; }, 'eglGetError()I': () => 0x3000, [`eglTerminate(${DPY})Z`]: yes,
    [`eglChooseConfig(${DPY}[I[${CFG}I[I)Z`]: (d, want, out, n, count) => {
      let fits = 1; for (let i = 0; i < want.length && want[i] !== 0x3038; i += 2) if (want[i] >= 0x3020 && want[i] <= 0x3026 && want[i + 1] > HAS[want[i]]) fits = 0; else if (want[i] === 0x3031 && want[i + 1] > 0) fits = 0;
      if (count) count[0] = fits; if (out && n && fits) out[0] = only(CFG); return 1;
    },
    [`eglGetConfigs(${DPY}[${CFG}I[I)Z`]: (d, out, n, count) => { if (count) count[0] = 1; if (out && n) out[0] = only(CFG); return 1; },
    [`eglGetConfigAttrib(${DPY}${CFG}I[I)Z`]: (d, c, what, v) => { if (HAS[what] === undefined) return 0; v[0] = HAS[what]; return 1; },
    [`eglCreateContext(${DPY}${CFG}${CTX}[I)${CTX}`]: (d, c, shared, want) => { const x = create(find(CTX)); for (let i = 0; want && i < want.length && want[i] !== 0x3038; i += 2) if (want[i] === 0x3098) x.version = want[i + 1]; return x; },
    // A game's own EGL on a SurfaceView (Doodle Jump): the window's view drawn as a GLSurfaceView's is, its frames shown at each swap.
    [`eglCreateWindowSurface(${DPY}${CFG}${O}[I)${SFC}`]: (d, c, win) => { const v = win && (win.v || (win.mw !== undefined ? win : null)); if (v) gl(v); const s = create(find(SFC)); s.view = v; return s; },
    [`eglCreatePbufferSurface(${DPY}${CFG}[I)${SFC}`]: () => create(find(SFC)), [`eglDestroySurface(${DPY}${SFC})Z`]: yes, 'eglWaitGL()Z': yes, [`eglWaitNative(I${O})Z`]: yes,
    [`eglMakeCurrent(${DPY}${SFC}${SFC}${CTX})Z`]: (d, s, r, x) => { if (x && x !== none) { G.context = x; state.es = x.version; } placed(s && s.view); return 1; },
    [`eglQuerySurface(${DPY}${SFC}I[I)Z`]: (d, s, what, v) => { const o = s && s.view; if (!o || (what !== 0x3057 && what !== 0x3056)) return 0; v[0] = what === 0x3057 ? o.mw : o.mh; return 1; },
    [`wait eglSwapBuffers(${DPY}${SFC})Z`]: function* (d, s) { placed(s && s.view); if (state.swap) state.swap(); const now = lx.mono(), due = G.due ?? now; if (now < due) yield { wait: due - now }; G.due = Math.max(due + 1 / 60, lx.mono() - 1 / 60); yield { wait: 0 }; return 1; },
    [`eglDestroyContext(${DPY}${CTX})Z`]: yes, [`eglGetCurrentContext()${CTX}`]: () => G.context || none, [`eglGetCurrentDisplay()${DPY}`]: () => (G.context ? only(DPY) : noDisplay), [`eglGetCurrentSurface(I)${SFC}`]: () => (G.context ? only(SFC) : noSurface), [`eglQueryString(${DPY}I)Ljava/lang/String;`]: (d, n) => ({ 0x3053: 'MIRAGE', 0x3054: '1.4', 0x3055: '' }[n] ?? null),
  } });
  // A texture that a camera or a video would feed: none here, so it never has a frame (Unity makes one at start, to see it can).
  const ST = 'Landroid/graphics/SurfaceTexture;', no = () => {};
  define(ST, { fields: { tex: 0 }, methods: { '<init>(I)V': function (t) { this.tex = t; }, '<init>(IZ)V': function (t) { this.tex = t; }, 'updateTexImage()V': no, 'releaseTexImage()V': no, 'release()V': no,
    'getTransformMatrix([F)V': (m) => { if (m) for (let i = 0; i < 16; i++) m[i] = i % 5 === 0 ? 1 : 0; }, 'getTimestamp()J': () => 0n, 'setDefaultBufferSize(II)V': no, 'attachToGLContext(I)V': function (t) { this.tex = t; }, 'detachFromGLContext()V': no,
    'setOnFrameAvailableListener(Landroid/graphics/SurfaceTexture$OnFrameAvailableListener;)V': no } });
  define(CTX, { fields: { version: 1 }, methods: { [`static getEGL()${K}EGL;`]: () => only(EGL), [`getGL()Ljavax/microedition/khronos/opengles/GL;`]: () => only('Lmirage/GL;') } });
  const none = create(find(CTX)), noDisplay = create(find(DPY)), noSurface = create(find(SFC)); constants(EGL, { EGL_NO_CONTEXT: none, EGL_DEFAULT_DISPLAY: create(find(O)), EGL_NO_DISPLAY: noDisplay, EGL_NO_SURFACE: noSurface });
  vm.also(VIEW, { [`setEGLConfigChooser(${CHOOSER})V`]: (c) => { G.chooser = c; }, [`setEGLContextFactory(${FACTORY})V`]: (f) => { G.factory = f; } });
  // EGL's C functions, for a library that makes its own context on a Surface it is given (Unity): the Java EGL's own
  // display, configuration and contexts, by handles. A window is the Surface's view (ANativeWindow_fromSurface), its
  // frames shown at each swap at sixty a second at most, as eglSwapBuffers does in Java.
  const handles = new Map(), handle = (o) => { const h = 0x6e000 + handles.size * 16; handles.set(h, o); return h; }, of = (h) => handles.get(h >>> 0), pacing = new Map();
  let drawn = 0, ctxNow = 0;
  const viewOf = (s) => s && (s.v || (s.h && s.h.v) || (s.mw !== undefined ? s : null));
  const fits = (x, a) => { let ok = 1; for (let i = 0; a && i < 64; i += 2) { const k = x.r32(a + 4 * i), v = x.r32(a + 4 * i + 4) | 0; if (k === 0x3038) break; if (k >= 0x3020 && k <= 0x3026 && v > HAS[k]) ok = 0; else if (k === 0x3031 && v > 0) ok = 0; } return ok; };
  const native = {
    /** A Surface drawn on by a program with no EGL (a PRISM one's SDL): its view left open over the picture, as EGL's is. */
    drawn: (surface) => { const v = viewOf(surface); if (v) { gl(v); placed(v); } return !!v; },
    window: (surface) => handle({ win: viewOf(surface) }), size: (w, k) => { const v = of(w)?.win; return v ? (k ? v.mh : v.mw) : 0; },
    eglGetDisplay: ['p', () => 1], eglInitialize: ['ppp', (x, d, a, b) => { if (a) x.w32(a, 1); if (b) x.w32(b, 4); return 1; }], eglTerminate: ['p', () => 1], eglGetError: ['', () => 0x3000],
    eglBindAPI: ['i', () => 1], eglReleaseThread: ['', () => 1], eglWaitGL: ['', () => 1], eglWaitClient: ['', () => 1], eglWaitNative: ['i', () => 1], eglSwapInterval: ['pi', () => 1],
    eglChooseConfig: ['pppip', (x, d, a, out, n, count) => { const ok = fits(x, a); if (count) x.w32(count, ok); if (out && n && ok) x.w32(out, 1); return 1; }],
    eglGetConfigs: ['ppip', (x, d, out, n, count) => { if (count) x.w32(count, 1); if (out && n) x.w32(out, 1); return 1; }],
    eglGetConfigAttrib: ['ppip', (x, d, c, k, v) => { if (HAS[k] === undefined) return 0; x.w32(v, HAS[k]); return 1; }],
    eglCreateContext: ['pppp', (x, d, c, share, a) => { const o = create(find(CTX)); for (let i = 0; a && i < 64; i += 2) { const k = x.r32(a + 4 * i); if (k === 0x3038) break; if (k === 0x3098) o.version = x.r32(a + 4 * i + 4); } return handle({ ctx: o }); }],
    eglDestroyContext: ['pp', () => 1], eglDestroySurface: ['pp', () => 1],
    eglCreateWindowSurface: ['pppp', (x, d, c, w) => { const v = of(w)?.win || null; if (v) gl(v); return handle({ view: v }); }],
    eglCreatePbufferSurface: ['ppp', () => handle({ view: null })],
    eglMakeCurrent: ['pppp', (x, d, s, r, c) => { const o = of(c); if (o && o.ctx) { G.context = o.ctx; state.es = o.ctx.version; ctxNow = c; drawn = s; } else if (!c) { ctxNow = 0; drawn = 0; } placed(of(s)?.view); return 1; }],
    eglQuerySurface: ['ppip', (x, d, s, k, v) => { const o = of(s)?.view; if (!o || (k !== 0x3057 && k !== 0x3056)) return 0; x.w32(v, k === 0x3057 ? o.mw : o.mh); return 1; }],
    eglGetCurrentContext: ['', () => ctxNow], eglGetCurrentSurface: ['i', () => drawn], eglGetCurrentDisplay: ['', () => (ctxNow ? 1 : 0)],
    // The frame shown, then the thread waits for the next sixtieth (the call made again until then, the frame shown once).
    eglSwapBuffers: ['pp', (x, d, s) => {
      const k = lx.pid, due = pacing.get(k); if (due !== undefined) { if (lx.mono() < due) return x.waitUntil(due); pacing.delete(k); return 1; }
      placed(of(s)?.view); if (state.swap) state.swap(); const now = lx.mono(), next = G.due ?? now; G.due = Math.max(next + 1 / 60, now - 1 / 60);
      if (now < next) { pacing.set(k, next); return x.waitUntil(next); } return 1;
    }],
  };
  return {
    native,
    *chosen() {
      const c = G.chooser ? yield* call(G.chooser, 'chooseConfig', `(${EGL}${DPY})${CFG}`, only(EGL), only(DPY)) : only(CFG);
      if (G.factory) { const x = yield* call(G.factory, 'createContext', `(${EGL}${DPY}${CFG})${CTX}`, only(EGL), only(DPY), c); if (x) { G.context = x; state.es = x.version; } }
      return c;
    },
  };
}
