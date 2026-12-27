// demo.mjs — Demo.java's application on MIRAGE-ANDROID, touched as a person would: what its screens said, a line a step.
import { readFileSync } from 'node:fs';
import { launch } from '../apk.mjs';

/** A compiled AndroidManifest.xml of `elements`: [name, { attribute: text or number }, ...children]. */
export function manifest(root) {
  const strings = [], str = (s) => { let i = strings.indexOf(s); if (i < 0) i = strings.push(s) - 1; return i; }, parts = [], u32 = (...n) => new Uint8Array(new Uint32Array(n).buffer);
  const go = ([name, attrs, ...kids]) => {
    const all = Object.entries(attrs), n = str(name); parts.push(u32(0x0010_0102, 36 + 20 * all.length, 0, 0xffffffff, 0xffffffff, n, 0x0014_0014, all.length, 0), ...all.map(([k, v]) => { const t = typeof v === 'string' ? str(v) : v; return u32(0xffffffff, str(k), typeof v === 'string' ? t : 0xffffffff, typeof v === 'string' ? 0x0300_0008 : 0x1000_0008, t); }));
    kids.forEach(go); parts.push(u32(0x0010_0103, 24, 0, 0xffffffff, 0xffffffff, n));
  };
  go(root); const text = strings.map((s) => { const b = new Uint8Array(2 * s.length + 4), v = new DataView(b.buffer); v.setUint16(0, s.length, true); for (let i = 0; i < s.length; i++) v.setUint16(2 + 2 * i, s.charCodeAt(i), true); return b; }); let at = 0; const offs = text.map((t) => { const o = at; at += t.length; return o; });
  const pad = (4 - (at & 3)) & 3, pool = [u32(0x001c_0001, 28 + 4 * offs.length + at + pad, strings.length, 0, 0, 28 + 4 * offs.length, 0, ...offs), ...text, new Uint8Array(pad)], body = [...pool, ...parts], size = body.reduce((n, p) => n + p.length, 8), out = new Uint8Array(size);
  let o = 0; for (const p of [u32(0x0008_0003, size), ...body]) { out.set(p, o); o += p.length; } return out;
}

/** The files of the application, whose first screen is `first`'s. */
const application = (first) => {
  const start = ['intent-filter', {}, ['action', { name: 'android.intent.action.MAIN' }], ['category', { name: 'android.intent.category.LAUNCHER' }]], activity = (name) => ['activity', { name, label: name.slice(1) }, ...(name === first ? [start] : [])];
  const files = { '/classes.dex': new Uint8Array(readFileSync(new URL('demo.dex', import.meta.url))), '/AndroidManifest.xml': manifest(['manifest', { package: 'test' }, ['application', { label: 'Demo' }, ...['.Demo', '.Demo$Other', '.Demo$Lists'].map(activity)]]) };
  const it = launch({ lstat: (p) => (files[p] ? { type: 'file', size: files[p].length } : null), list: () => [], read: (p) => files[p] || null }), lines = [], drawn = [], { gl } = it.backend; const floats = (p, n) => [...new Float32Array(it.lx.rdBytes(p, 4 * n).slice().buffer)];
  it.backend.gl = (name, a) => { a = [...a]; drawn.push([name, name === 'glBufferData' ? a.with(2, floats(a[2], a[1] / 4)) : name === 'glUniform4fv' ? a.with(2, floats(a[2], 4)) : a]); return gl(name, a); };
  const where = (t) => it.sheet().said.find(([s]) => s === t)?.slice(1) || [0, 0];
  const seen = (what) => { lines.push(`${what}: ${it.sheet().said.map(([t, x, y]) => `${t}@${x},${y}`).join(' ')}`); }, tap = (what, x, y) => { it.run.input.touch('down', x, y); it.until(it.lx.mono() + 0.1); it.run.input.touch('up', x, y); it.until(it.lx.mono() + 0.3); seen(what); };
  it.until(1); seen('start'); return { drawn, lines, where, tap };
};

export async function demo() {
  const { lines, where, tap } = application('.Demo');
  tap('more', 80, 30); tap('dial', 200, 130); tap('ask', 240, 30); tap('yes', ...where('YES')); tap('go', 400, 30); tap('back', 100, 100);
  return lines;
}

/** The grid and the list, a cell touched, then OpenGL's calls of the first frame and its shaders. */
export async function lists() {
  const { drawn, lines, where, tap } = application('.Demo$Lists'); tap('two', ...where('two'));
  const n = drawn.findIndex(([c]) => c === 'glDrawArrays'); lines.push(...drawn.slice(0, n + 1).map(([c, a]) => `${c}(${[...a].map((v) => JSON.stringify(v)).join(', ')})`));
  return lines;
}
