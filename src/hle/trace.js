// trace.js — a backend that draws nothing and remembers everything: the video mode, every call by name
// (counted), the shader sources, the frames presented. For the tests and tools/linux/run.mjs
// (MIRAGE_LXHLE), where there is no WebGL; it answers what a program needs to go on — object names for
// glCreateShader and glCreateProgram, uniform locations — as a driver would. Direct3D 9's device model
// is win32/d3d9.js's recorder, its calls counted in the same summary.
import { recordD3D9 } from '../win32/d3d9.js';

/** A WebGL2 context that draws nothing: its calls in t.gl2calls, its constants numbers of their own, its objects empty. */
function recordWebGL2(t) {
  const log = (t.gl2calls = []), consts = new Map(), exts = new Map();
  const value = (k) => { if (!consts.has(k)) consts.set(k, 0x10000 + 256 * consts.size); return consts.get(k); };
  const answers = { getShaderParameter: () => true, getProgramParameter: () => true, isContextLost: () => false, checkFramebufferStatus: () => value('FRAMEBUFFER_COMPLETE'), getUniformBlockIndex: () => 0, getUniformLocation: (p, n) => ({ n }),
    getShaderInfoLog: () => '', getExtension: (n) => { if (!exts.has(n)) exts.set(n, new Proxy({}, { get: (_, k) => value(k) })); return exts.get(n); } };
  const fns = new Map();
  return new Proxy({}, { get: (_, k) => {
    if (typeof k !== 'string') return undefined;
    if (/^[A-Z]/.test(k)) return value(k);
    if (!fns.has(k)) fns.set(k, (...a) => { log.push([k, ...a]); return answers[k] ? answers[k](...a) : /^create/.test(k) ? { made: k.slice(6) } : undefined; });
    return fns.get(k);
  } });
}

export function traceBackend() {
  let next = 1;
  const t = {
    mode: null, frames: 0, calls: new Map(), shaders: new Map(), first: [], quit: false,
    trace(name, args) { t.calls.set(name, (t.calls.get(name) || 0) + 1); if (t.first.length < 400) t.first.push([name, args]); },
    setVideoMode(w, h, opengl) { t.mode = { w, h, opengl }; },
    setGamma(g) { t.gamma = g; },
    swap() { t.frames++; },
    nextEvent() { return null; },
    webgl2() { return t.gl2 || (t.gl2 = recordWebGL2(t)); },
    d3d9() { return t.d3d || (t.d3d = recordD3D9()); },
    gl(name, a) {
      switch (name) {
        case 'glCreateShader': case 'glCreateShaderObjectARB': case 'glCreateProgram': case 'glCreateProgramObjectARB':
        case 'glGenTexture': return next++;
        case 'glGenLists': { const n = next; next += a[0]; return n; }
        case 'glShaderSource': t.shaders.set(a[0], a[1]); return 0;
        case 'glGetUniformLocation': return next++;
        default: return 0;
      }
    },
    summary() {
      return { mode: t.mode, ...(t.gamma !== undefined ? { gamma: t.gamma } : {}), frames: t.frames, calls: Object.fromEntries([...t.calls].sort((a, b) => b[1] - a[1])), shaders: [...t.shaders.values()],
        d3d: t.d3d ? Object.fromEntries([...t.d3d.calls].sort((a, b) => b[1] - a[1])) : null };
    },
  };
  return t;
}
