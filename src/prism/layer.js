// layer.js — an OASIS `prism` layer ({ "prism": "<C source>", "to": "/usr/bin/x", "env": [...] }), the same in Node
// (tools/oasis.mjs) and in a page (src/oasis-layers.js), as Docker's build and pull share a layer's key:
//   prismKey(l, source)     the layer's key, from what it is built of: the vendored PRISM's revision, the
//                           source's bytes, its path, where it goes and the environments it is given
//                           (`env`, PRISM's beside the kernel: "sdl2" for a program with a display; a target's `variant`, one of its .json's). Its built bundle is cached under
//                           it, and published under it at deploy (oasis/layers/<key>, tools/site.mjs);
//   prismCompile(l, source) the bundle compiled where no one published it -- in a page, by the PRISM
//                           shipped with it: the bytes tools/hle.mjs build writes, since PRISM's output
//                           depends on its revision and the source alone.
// A target (.json) is compiled in Node only: its sources are many files PRISM's src/target.js reads from disk.
import { PRISM_REVISION, PRISM_COMMIT } from './revision.js';

const hex = async (b) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');

export const prismName = (l) => l.to.split('/').pop();

// A layer with `src` compiles sources the image's layers below it laid (its tree's directory `src`, the target's
// `dir`): its key covers those layers, as a run layer's covers the layers under it. `"build": true` on a layer says
// who sees it, not what it holds: it is in no key.
export const layerJson = (l) => JSON.stringify(l, (k, v) => (k === 'build' ? undefined : v));
export async function prismKey(l, source, below = []) {
  const what = JSON.stringify({ prism: l.prism, to: l.to, revision: PRISM_REVISION, source: await hex(source), ...(l.env ? { env: l.env } : {}), ...(l.variant ? { variant: l.variant } : {}),
    ...(l.src ? { src: l.src, below: await hex(new TextEncoder().encode(layerJson(below))) } : {}) });
  return 'prism-' + (await hex(new TextEncoder().encode(what))).slice(0, 32);
}

export async function prismCompile(l, source) {
  if (l.src) throw new Error(`oasis: ${prismName(l)} is compiled from the image's own sources, in Node (tools/oasis.mjs), and published at deploy; this site has no build of it`);
  if (l.variant && /\.c$/.test(l.prism)) throw new Error(`oasis: ${l.prism}: a variant is a PRISM target's (.json)`);
  if (!/\.c$/.test(l.prism)) throw new Error(`oasis: ${l.prism} is a PRISM target, compiled in Node (tools/oasis.mjs) and published at deploy; this site has no build of it`);
  const [C, E, H] = await Promise.all([import('../../vendor/prism/src/compile.js'), import('../../vendor/prism/src/env/registry.js'), import('../../vendor/prism/src/hle.js')]);
  const env = ['kernel', ...(l.env || []).filter((n) => n !== 'kernel')];
  // A threaded program is compiled for shared memory, as PRISM's targets are: else a static variable is each thread's own.
  const program = C.compileProgram([{ file: l.prism.split('/').pop(), source: new TextDecoder().decode(source) }],
    { resolve: C.builtinHeaderResolver(E.envHeaders(env)), memory: 16 << 20, extraBuiltins: E.envBuiltins(env), defines: {}, shared: env.includes('pthread') });
  if (program.undefined.length) throw new Error(`oasis: ${l.prism}: unresolved ${program.undefined.map((u) => u.name).join(' ')}`);
  return H.writeHle(C.snapshotProgram(program), { name: prismName(l), env, prism: PRISM_REVISION, commit: PRISM_COMMIT });
}

/** What the layer lays in the tree: its program, or with `"dos": true` the program inside PRISM's DOS .EXE (an MZ stub, then
 *  the program: vendor/prism/src/hle.js dosExe), which MIRAGE's DOS runs as a process (src/dos.js, src/prism/doshost.js).
 *  The layer's key and its published bundle are the program's alone: the .EXE is made from it where it is laid. */
export async function prismPlaced(l, program) {
  return l.dos ? (await import('../../vendor/prism/src/hle.js')).dosExe(program) : program;
}
