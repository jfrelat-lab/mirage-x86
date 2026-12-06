// test-x64-gl.mjs — x86-64 X programs that draw with OpenGL, on libX11 and libGL made in JavaScript
// (src/hle/x11-64.js, gl64.js over PRISM's x11.js, gl.js, glsl.js and glx.js; installHLE64's ELF64 libraries).
//
//   node tools/test-x64-gl.mjs           the gate
//   node tools/test-x64-gl.mjs --lock    record the x86-64 runs' output and frames into tools/x64-gl/expected.json
//
// The program, tools/x64-gl/src/glxspin.c (ours), is built for x86-64 against musl (bin/, committed; run with
// tools/x64-dyn/lib's ld.so) and, by tools/x64-gl/build.mjs, for i386 (bin32/) and against glibc on Mesa's
// llvmpipe (oracle/), both gitignored. Checked, on both of cpu64's engines:
//  - its output and every frame (glXSwapBuffers' back buffer, hashed), against expected.json;
//  - with bin32/: the same program built for i386 on MIRAGE's i386 libraries (src/hle/x11.js) -- the path the
//    Linux GL intros of 2003-2010 run on -- draws the very same frames, and prints the same lines;
//  - with oracle/: its frames 0, 6 and 11 against Mesa's, within a tolerance (two rasterisers, not one);
//  - "glsl nodraw": a fragment shader by glXGetProcAddressARB's pointers, its source (an array of 8-byte
//    pointers) read whole by PRISM's glsl.js, a uniform set with an int and two floats in XMM registers;
//  - the ELF64 libraries' own tables: every name found by DT_HASH and by DT_GNU_HASH, as ld.so finds it;
//  - what the 64-bit intros' packers do (vondehi), by bin/dropper32 (src/dropper.c, i386, static): /proc/self/exe
//    opened, a memfd, an x86-64 child ending back in its i386 parent, execveat(AT_EMPTY_PATH) into x86-64; and an
//    x86-64 program whose e_ident says ELFCLASS32 (TECHNOMANCER's header), run as the kernel runs it.
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { runGL } from './x64-gl/harness.mjs';
import { readPPM, rgbOf, compareRGB } from './x64-gl/ppm.mjs';
import { makeSharedObject64, gnuHash } from '../src/hle/elfso64.js';
import { elfHash } from '../src/hle/elfso.js';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'x64-gl');
const EXPECTED = join(DIR, 'expected.json');
const LD64 = join(DIR, '..', 'x64-dyn', 'lib', 'ld-musl-x86_64.so.1'), LD32 = join(DIR, 'bin32', 'ld-musl-i386.so.1');
const LOCK = process.argv.includes('--lock');
let failed = 0, passed = 0;
const check = (name, ok, detail = '') => { if (ok) passed++; else { failed++; console.log(`FAIL ${name}${detail ? ': ' + detail : ''}`); } };

// ---- the ELF64 shared object: both hash tables find every symbol at its stub ----
{
  const names = ['glClear', 'glXSwapBuffers', 'XOpenDisplay', 'a', 'glRotatef', 'XNextEvent', 'glXGetProcAddressARB', 'SDL_Init', 'b2', 'glBegin'];
  const so = makeSharedObject64('libT.so.1', names, 0), dv = new DataView(so.buffer);
  const u64 = (o) => dv.getUint32(o, true) + dv.getUint32(o + 4, true) * 4294967296;
  const ph = u64(32), dynOff = u64(ph + 56 + 8), dyn = {};
  for (let o = dynOff; ; o += 16) { const t = u64(o); if (!t) break; dyn[t] = u64(o + 8); }
  const strtab = dyn[5], symtab = dyn[6];
  const symName = (i) => { let s = '', p = strtab + dv.getUint32(symtab + 24 * i, true); while (so[p]) s += String.fromCharCode(so[p++]); return s; };
  const symValue = (i) => u64(symtab + 24 * i + 8);
  const stubOf = (i) => dv.getUint32(symValue(i) + 4, true) - 0x48000000;   // mov eax, imm32's operand
  const viaHash = (n) => {
    const h = dyn[4], nb = dv.getUint32(h, true);
    for (let i = dv.getUint32(h + 8 + 4 * (elfHash(n) % nb), true); i; i = dv.getUint32(h + 8 + 4 * nb + 4 * i, true)) if (symName(i) === n) return i;
    return 0;
  };
  const viaGnu = (n) => {                                   // glibc's do_lookup_x, the bloom filter all ones
    const g = dyn[0x6ffffef5], nb = dv.getUint32(g, true), symoff = dv.getUint32(g + 4, true), bloom = dv.getUint32(g + 8, true);
    const buckets = g + 16 + 8 * bloom, chain = buckets + 4 * nb, h = gnuHash(n);
    let i = dv.getUint32(buckets + 4 * (h % nb), true);
    if (!i) return 0;
    for (;; i++) { const c = dv.getUint32(chain + 4 * (i - symoff), true); if ((c | 1) === (h | 1) && symName(i) === n) return i; if (c & 1) return 0; }
  };
  for (const [k, n] of names.entries()) {
    const a = viaHash(n), b = viaGnu(n);
    check(`elfso64 ${n}`, a && a === b && stubOf(a) === k, `DT_HASH ${a}, DT_GNU_HASH ${b}, stub ${a ? stubOf(a) : '-'}`);
  }
  check('elfso64 a missing name', !viaHash('glNothing') && !viaGnu('glNothing'));
}

// ---- the program ----
const files = (bin, ld, ldPath, prog) => new Map([[ldPath, readFileSync(ld)], ['/w/' + prog, readFileSync(join(bin, prog))]]);
const expected = existsSync(EXPECTED) ? JSON.parse(readFileSync(EXPECTED, 'utf8')) : {};
const record = {};
// xstripes: Xlib's core requests alone -- the Display and Screen read by the macros (its first line: the depth,
// WhitePixel and BlackPixel), the default GC, XChangeGC's XGCValues, XAllocSizeHints. Its output and its run are
// checked, not its picture: x11-draw.js draws into a view of a flat heap (M.u8.buffer), which MIRAGE's paged
// memory has not -- PRISM's to change (docs/notes/2026-12-06-intros-64.md); until then its frames are black.
// Its i386 build is not compared: MIRAGE's i386 libX11 has an 8-bit PseudoColor screen (XFree86 3.3's).
// glsl: the shader's source as PRISM's glShaderSource is handed it (the program's two strings, by an array of
// 8-byte pointers made 4-byte), and glUniform2f's arguments (an int in EDI, the floats in XMM0 and XMM1).
const spyGLSL = (M, seen) => {
  const source = M.rt.glShaderSource, uniform = M.rt.glUniform2f;
  M.rt.glShaderSource = (sh, count, strings, lengths) => {
    seen.source = Array.from({ length: count }, (_, i) => M.mod.cstr(M.mod.dv.getUint32(strings + 4 * i))).join('');
    return source(sh, count, strings, lengths);
  };
  M.rt.glUniform2f = (loc, a, b) => { seen.uniform = [loc, a, b]; return uniform(loc, a, b); };
};
const FRAG = readFileSync(join(DIR, 'src', 'glxspin.c'), 'utf8').match(/static const char \*FRAG =\n((?:\s+".*";?\n)+)/)[1]
  .split('\n').filter(Boolean).map((l) => JSON.parse(l.trim().replace(/;$/, ''))).join('');
const glslSeen = (seen) => seen.source === '#version 120\n' + FRAG && JSON.stringify(seen.uniform) === '[0,160,120]';
const CASES = [{ name: 'glxspin', args: [], keep: [0, 6, 11] }, { name: 'glxspin', args: ['glsl', 'nodraw'], keep: [], spy: spyGLSL, seen: glslSeen },
  { name: 'xstripes', args: [], keep: [], noFrames: true, alone: true }];
// The same x86-64 program built against glibc (Debian bookworm's, as most Linux intros are linked): with
// tools/x64-glibc/root (node tools/test-x64-elf.mjs --build-glibc) and x64-gl/glibc (build.mjs --oracle).
const GROOT = join(DIR, '..', 'x64-glibc', 'root');
const haveGlibc = existsSync(join(GROOT, 'lib64', 'ld-linux-x86-64.so.2')) && existsSync(join(DIR, 'glibc', 'glxspin'));
for (const c of CASES) {
  const key = [c.name, ...c.args].join(' ');
  const elf = new Uint8Array(readFileSync(join(DIR, 'bin', c.name)));
  const runs = {};
  for (const engine of ['rec', 'interp']) {
    const seen = {};
    const r = await runGL(elf, ['/w/' + c.name, ...c.args], { files: files(join(DIR, 'bin'), LD64, '/lib/ld-musl-x86_64.so.1', c.name), engine,
      keep: (i) => c.keep.includes(i), prepare: c.spy ? (M) => c.spy(M, seen) : null });
    runs[engine] = r;
    if (c.seen && !LOCK) check(`${key} ${engine} what PRISM was handed`, c.seen(seen), JSON.stringify(seen));
    const frames = c.noFrames ? [] : r.frames.map((f) => f.hash);
    console.log(`${key} (${engine}): status ${r.status}, ${r.frames.length} frames, ${r.instret} instructions${r.fault ? ', fault ' + JSON.stringify(r.fault) : ''}`);
    if (LOCK) { if (engine === 'rec') record[key] = { stdout: r.stdout, frames }; continue; }
    const e = expected[key];
    check(`${key} ${engine} ends`, r.status === 0 && !r.fault, `status ${r.status} ${r.stderr}`);
    check(`${key} ${engine} output`, e && r.stdout === e.stdout, `\n${r.stdout}`);
    check(`${key} ${engine} frames`, e && JSON.stringify(frames) === JSON.stringify(e.frames), frames.join(' '));
  }
  if (LOCK || c.alone) continue;
  const x = runs.rec;
  if (haveGlibc && !c.args.length) {
    const gfiles = new Map([['/lib64/ld-linux-x86-64.so.2', readFileSync(join(GROOT, 'lib64', 'ld-linux-x86-64.so.2'))],
      ['/lib/x86_64-linux-gnu/libc.so.6', readFileSync(join(GROOT, 'lib', 'x86_64-linux-gnu', 'libc.so.6'))], ['/w/' + c.name, readFileSync(join(DIR, 'glibc', c.name))]]);
    const r = await runGL(new Uint8Array(readFileSync(join(DIR, 'glibc', c.name))), ['/w/' + c.name], { files: gfiles });
    console.log(`${key} (glibc): status ${r.status}, ${r.frames.length} frames, ${r.instret} instructions`);
    check(`${key} glibc output as musl's`, r.stdout === x.stdout, `\n${r.stdout}${r.stderr}`);
    check(`${key} glibc frames as musl's`, JSON.stringify(r.frames.map((f) => f.hash)) === JSON.stringify(x.frames.map((f) => f.hash)));
  } else if (!c.args.length) console.log(`${key}: no glibc build or root (build.mjs --oracle, test-x64-elf.mjs --build-glibc), skipped`);
  // The i386 build on MIRAGE's i386 libraries: the same frames, the same output.
  if (existsSync(join(DIR, 'bin32', c.name)) && existsSync(LD32)) {
    const r = await runGL(new Uint8Array(readFileSync(join(DIR, 'bin32', c.name))), ['/w/' + c.name, ...c.args], { files: files(join(DIR, 'bin32'), LD32, '/lib/ld-musl-i386.so.1', c.name) });
    console.log(`${key} (i386): status ${r.status}, ${r.frames.length} frames, ${r.instret} instructions`);
    check(`${key} i386 output as x86-64's`, r.stdout === x.stdout, `\n${r.stdout}`);
    check(`${key} i386 frames as x86-64's`, JSON.stringify(r.frames.map((f) => f.hash)) === JSON.stringify(x.frames.map((f) => f.hash)));
  } else console.log(`${key}: no i386 build (node tools/x64-gl/build.mjs), skipped`);
  // Mesa's llvmpipe: the frames within a tolerance, the lines before the frames' hashes the same.
  const oracle = join(DIR, 'oracle', c.name + (c.args.includes('glsl') ? '-glsl' : ''));
  if (!c.args.includes('nodraw') && existsSync(join(oracle, 'stdout.txt'))) {
    const head = (s) => s.split('\n').filter((l) => !/^frame /.test(l)).join('\n');
    check(`${key} output as Mesa's`, head(readFileSync(join(oracle, 'stdout.txt'), 'utf8')) === head(x.stdout));
    for (const i of [0, 6, 11]) {
      const o = readPPM(join(oracle, `frame${String(i).padStart(2, '0')}.ppm`)), f = x.frames[i];
      if (!f || !f.px) { check(`${key} frame ${i} as Mesa's`, false, 'no such frame'); continue; }
      const d = compareRGB(o.px, rgbOf(f.px, f.w, f.h), o.w, o.h);
      console.log(`${key} frame ${i} against Mesa: ${d.over} of ${o.w * o.h} pixels off by more than 2 (${(100 * d.share).toFixed(2)}%), at most ${d.max}`);
      check(`${key} frame ${i} as Mesa's`, o.w === f.w && o.h === f.h && d.share < 0.02, `${(100 * d.share).toFixed(2)}%`);
    }
  } else if (!c.args.includes('nodraw')) console.log(`${key}: no Mesa frames (node tools/x64-gl/build.mjs --oracle), skipped`);
}
// ---- what the 64-bit intros' packers do, with programs of ours (the intros themselves are not committed) ----
// dropper32 (src/dropper.c, i386): /proc/self/exe opened, an x86-64 program copied into a memfd, a child that
// execs another x86-64 program and ends back in the i386 parent, then execveat(memfd, "", AT_EMPTY_PATH).
{
  const X64 = join(DIR, '..', 'x64-elf', 'bin');
  const f = new Map([['/w/dropper32', readFileSync(join(DIR, 'bin', 'dropper32'))], ['/w/args', readFileSync(join(X64, 'args'))], ['/w/hello', readFileSync(join(X64, 'hello'))]]);
  let r;
  try { r = await runGL(new Uint8Array(f.get('/w/dropper32')), ['/w/dropper32', '/w/args', '/w/hello'], { files: f, mixed: true, max: 5e7 }); } catch (e) { r = { status: e.message, stdout: '', instret: 0 }; }
  const want = ['self opened 7fELF', `memfd made, ${f.get('/w/args').length} bytes`, 'hello, x86-64', 'child exited 0',
    'argc=2', 'argv[0]=payload', 'argv[1]=from-memfd', 'HOME=/memfd', ''].join('\n');
  console.log(`dropper32: status ${r.status}, ${r.instret} instructions`);
  check('dropper32: i386 -> memfd -> x86-64 child -> execveat', r.stdout === want && r.status === 42, `status ${r.status}\n${r.stdout}`);
  // TECHNOMANCER's header: e_ident's class 1 and byte order C0h over an x86-64 program's -- the kernel looks at
  // e_machine and the program headers' size, not at them; so does linux64.
  const odd = Uint8Array.from(f.get('/w/hello')); odd[4] = 1; odd[5] = 0xc0;
  let h;
  try { h = await runGL(odd, ['/w/hello'], { files: new Map([['/w/hello', odd]]), max: 5e7 }); } catch (e) { h = { status: e.message, stdout: '' }; }
  check('an x86-64 program whose e_ident says ELFCLASS32', h.stdout === 'hello, x86-64\n' && h.status === 0, `status ${h.status} ${h.stdout}`);
}
if (LOCK) { writeFileSync(EXPECTED, JSON.stringify(record, null, 1) + '\n'); console.log('recorded', EXPECTED); }
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
