// worker.js — where a PRISM program runs as a process of MIRAGE-LINUX: a Worker (in a page) or a worker
// thread (in Node), its system calls served by the kernel exactly as an HLE node's are (src/node/host.js the
// other side, src/linux.js's loadNode the handler). The bridge below is PRISM's kernel interface, frozen in
// its docs/ARCHITECTURE.md ("Being a process"): base, size, buf, sys, exit, argv, envp. The program's
// memory, heap and threads stay inside PRISM; the kernel sees only the call window.
import { runBundle } from '../../vendor/prism/src/hle.js';
import { PRISM_REVISION } from './revision.js';
import { confine } from '../node/confine.js';

const ST = 0, REQ = 1, DONE = 2, FAIL = 3;
const inNode = typeof globalThis.process === 'object' && !!globalThis.process.versions?.node && typeof globalThis.WorkerGlobalScope === 'undefined';
// argv and the environment come as the kernel's byte strings; PRISM's C library takes them as UTF-8.
const utf8 = (s) => { if (!/[\x80-\xff]/.test(s) || /[^\x00-\xff]/.test(s)) return s; try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(s, (c) => c.charCodeAt(0))); } catch { return s; } };

function start(init) {
  const ctrl = new Int32Array(init.sab, 0, 16), buf = new Uint8Array(init.sab, 64, init.size);
  const wait = Atomics.wait, store = Atomics.store, notify = Atomics.notify, load = Atomics.load;
  const kernel = {
    base: init.base, size: init.size, buf, argv: init.argv.map(utf8), envp: init.envp.map(utf8),
    sys(top, n, a, b, c, d, e, f) {
      ctrl[1] = n; ctrl[2] = a; ctrl[3] = b; ctrl[4] = c; ctrl[5] = d; ctrl[6] = e; ctrl[7] = f; ctrl[8] = top;
      store(ctrl, ST, REQ); notify(ctrl, ST);
      while (load(ctrl, ST) === REQ) wait(ctrl, ST, REQ);
      return ctrl[9];
    },
    exit(code) {
      ctrl[9] = code; store(ctrl, ST, DONE); notify(ctrl, ST);
      for (;;) wait(ctrl, ST, DONE);                                       // the machine ends the thread
    },
  };
  // A display (PRISM's format 2: src/env/webhost.js's control block and the guest's memory, both shared)
  // when the kernel has a screen to give it (lx.onDisplay, the page's): handed to the page once, before main.
  const display = init.display ? { font: init.font || null, onReady: ({ control, memory }) => post({ mirageDisplay: { control, memory } }) } : undefined;
  try { runBundle(init.bytes, { kernel, expectPrism: PRISM_REVISION, display }); }
  catch (e) {
    const msg = new TextEncoder().encode(`${init.exe}: PRISM's runtime failed: ${e && (e.message || e)}\n`).subarray(0, init.size);
    buf.set(msg); ctrl[9] = msg.length; store(ctrl, ST, FAIL); notify(ctrl, ST);
  }
}

// The one message to the page, its display: postMessage kept here before confine() takes it from the
// Worker's global, where the program's code could reach it.
let post = null;
if (inNode) {
  const { workerData, parentPort } = await import('node:worker_threads');
  post = (m) => parentPort.postMessage(m);
  start(workerData);
} else {
  const send = self.postMessage.bind(self);
  post = (m) => send(m);
  self.onmessage = (ev) => { self.onmessage = null; confine(self); start(ev.data); };   // nothing outside the machine (src/node/confine.js)
}
