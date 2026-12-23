// worker.js — where a PRISM program runs as a process of MIRAGE-LINUX: a Worker (in a page) or a worker
// thread (in Node), its system calls served by the kernel exactly as an HLE node's are (src/node/host.js the
// other side, src/linux.js's loadNode the handler). The bridge below is PRISM's kernel interface, frozen in
// its docs/ARCHITECTURE.md ("Being a process"): base, size, buf, sys, exit, argv, envp. The program's
// memory, heap and threads stay inside PRISM; the kernel sees only the call window.
import { runBundle, readHle, runProcess } from '../../vendor/prism/src/hle.js';
import { loadSnapshot, threadImage } from '../../vendor/prism/src/compile.js';
import { PRISM_REVISION } from './revision.js';
import { controlViews, SLOT } from '../../vendor/prism/src/env/webhost.js';
import { confine } from '../node/confine.js';

const ST = 0, REQ = 1, DONE = 2, FAIL = 3;
const inNode = typeof globalThis.process === 'object' && !!globalThis.process.versions?.node && typeof globalThis.WorkerGlobalScope === 'undefined';
// argv and the environment come as the kernel's byte strings; PRISM's C library takes them as UTF-8.
const utf8 = (s) => { if (!/[\x80-\xff]/.test(s) || /[^\x00-\xff]/.test(s)) return s; try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(s, (c) => c.charCodeAt(0))); } catch { return s; } };

// A program with POSIX threads (its header's env names "pthread"): each is a worker of its own over the program's memory,
// one running at a time, scheduled by PRISM (its src/runtime/threads.js), which asks the host to start them. runBundle
// takes no such host, so its steps are made here: the memory shared, and the hook set before the environments install.
// In Node this worker starts them; in a page, where a blocked worker cannot start one, the page does (src/node/host.js).
function runThreaded(read, kernel) {
  const { header, snapshot } = read;
  if (header.prism !== PRISM_REVISION) throw new Error(`PRISM executable '${header.name}' was emitted by PRISM ${header.prism.slice(0, 12)}, and this runtime is ${PRISM_REVISION.slice(0, 12)}`);
  const program = loadSnapshot(snapshot, { shared: true });
  let image = null;                                                        // made at the first thread: most runs have none
  program.M.threadHost = { get image() { return image ??= threadImage(program); }, spawn: startThread };
  runProcess(program, header.env, kernel, null, header.envOptions ?? null, header.asm ?? null);
}
let startThread = null;

// A program with Windows' windows (init.win32: { fonts, desk }) has MIRAGE's user32, gdi32 and the common controls
// (src/win32) here, beside its memory, as they call its window procedures; loaded only then, and before confine().
async function windows(init) {
  if (!init.win32) return null;
  const [{ win32Apis }, { guestMemory }] = await Promise.all([import('../win32/api.js'), import('../hle/memory.js')]);
  return { win32Apis, guestMemory, ...init.win32 };
}

function start(init, win32) {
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
    // The signals it catches and has not looked at yet, 1-32 and 33-64 a bit each (src/linux.js takeHle): `sigwords`
    // to look at cheaply, signals() takes them.
    sigwords: new Int32Array(init.sab, 40, 2),
    signals: () => [Atomics.exchange(ctrl, 10, 0), Atomics.exchange(ctrl, 11, 0)],
  };
  // A display (PRISM's format 2: src/env/webhost.js's control block and the guest's memory, both shared)
  // when the kernel has a screen to give it (lx.onDisplay, the page's): handed to the page once, before main.
  const display = init.display ? { font: init.font || null, win32, onReady: ({ control, memory }) => {
      // Before main: its own speed (percent: at 0 nothing paces it, Jump 'n Bump ran 29 times too fast), and that there is a
      // mouse, which a DOS program asks once as it starts.
      const { ctrl } = controlViews(control); ctrl[SLOT.SPEED] = 100; ctrl[SLOT.MOUSE_HAS] = 1;
      post({ mirageDisplay: { control, memory } }); },
    ...(inNode ? {} : { onBitmap: (b) => post({ mirageBitmap: b }, [b]) }) } : undefined;
  try {
    const read = display ? null : readHle(init.bytes);
    if (read && read.header.env.includes('pthread')) runThreaded(read, kernel);
    else runBundle(init.bytes, { kernel, expectPrism: PRISM_REVISION, display });
  }
  catch (e) {
    const msg = new TextEncoder().encode(`${init.exe}: PRISM's runtime failed: ${e && (e.message || e)}\n`).subarray(0, init.size);
    buf.set(msg); ctrl[9] = msg.length; store(ctrl, ST, FAIL); notify(ctrl, ST);
  }
}

// The messages to the page, its display and WebGL's frames (PRISM's src/env/gl-publish.js): postMessage kept here before confine() takes it from the
// Worker's global, where the program's code could reach it.
let post = null;
if (inNode) {
  const { workerData, parentPort, Worker: NodeWorker } = await import('node:worker_threads');
  post = (m) => parentPort.postMessage(m);
  startThread = (thread) => { const w = new NodeWorker(new URL('./thread.js', import.meta.url), { workerData: thread }); w.unref(); w.on('error', () => {}); return w; };
  start(workerData, await windows(workerData));
} else {
  const send = self.postMessage.bind(self);
  post = (m, transfer = []) => send(m, transfer);
  startThread = (thread) => { post({ mirageStart: thread }); return null; };   // the page's worker, ended with this one
  self.onmessage = async (ev) => { self.onmessage = null; const win32 = await windows(ev.data); confine(self); start(ev.data, win32); };   // nothing outside the machine (src/node/confine.js)
}
