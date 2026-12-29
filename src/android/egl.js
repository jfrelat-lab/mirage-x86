// egl.js — javax.microedition.khronos.egl as a GLSurfaceView's own chooser and context factory call it: one display, one
// configuration (eight bits a colour, a depth of 24, a stencil of 8), and contexts that say which OpenGL ES they are for.

const K = 'Ljavax/microedition/khronos/egl/', EGL = `${K}EGL10;`, DPY = `${K}EGLDisplay;`, CFG = `${K}EGLConfig;`, CTX = `${K}EGLContext;`, SFC = `${K}EGLSurface;`, O = 'Ljava/lang/Object;';
const VIEW = 'Landroid/opengl/GLSurfaceView;', CHOOSER = 'Landroid/opengl/GLSurfaceView$EGLConfigChooser;', FACTORY = 'Landroid/opengl/GLSurfaceView$EGLContextFactory;';
/** What the configuration has, by EGL's numbers. */
const HAS = { 0x3020: 32, 0x3021: 8, 0x3022: 8, 0x3023: 8, 0x3024: 8, 0x3025: 24, 0x3026: 8, 0x3027: 0x3038, 0x3028: 1, 0x3031: 0, 0x3032: 0, 0x3033: 7, 0x3040: 5, 0x303f: 0x308e };

export const EGL_INTERFACES = ['javax.microedition.khronos.egl.EGL', 'android.opengl.GLSurfaceView$EGLConfigChooser', 'android.opengl.GLSurfaceView$EGLContextFactory'];

/** `chosen(G)`: the view's own chooser and factory gone through, before its renderer is told of a surface. */
export function egl(vm, { state, only, call, G }) {
  const { define, create, find, constants } = vm, yes = () => 1;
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
    [`eglDestroyContext(${DPY}${CTX})Z`]: yes, [`eglGetCurrentContext()${CTX}`]: () => G.context || none, [`eglGetCurrentDisplay()${DPY}`]: () => (G.context ? only(DPY) : noDisplay), [`eglGetCurrentSurface(I)${SFC}`]: () => (G.context ? only(SFC) : noSurface), [`eglQueryString(${DPY}I)Ljava/lang/String;`]: (d, n) => ({ 0x3053: 'MIRAGE', 0x3054: '1.4', 0x3055: '' }[n] ?? null),
  } });
  define(CTX, { fields: { version: 1 }, methods: { [`static getEGL()${K}EGL;`]: () => only(EGL) } });
  const none = create(find(CTX)), noDisplay = create(find(DPY)), noSurface = create(find(SFC)); constants(EGL, { EGL_NO_CONTEXT: none, EGL_DEFAULT_DISPLAY: create(find(O)), EGL_NO_DISPLAY: noDisplay, EGL_NO_SURFACE: noSurface });
  vm.also(VIEW, { [`setEGLConfigChooser(${CHOOSER})V`]: (c) => { G.chooser = c; }, [`setEGLContextFactory(${FACTORY})V`]: (f) => { G.factory = f; } });
  return {
    *chosen() {
      const c = G.chooser ? yield* call(G.chooser, 'chooseConfig', `(${EGL}${DPY})${CFG}`, only(EGL), only(DPY)) : only(CFG);
      if (G.factory) { const x = yield* call(G.factory, 'createContext', `(${EGL}${DPY}${CFG})${CTX}`, only(EGL), only(DPY), c); if (x) { G.context = x; state.es = x.version; } }
      return c;
    },
  };
}
