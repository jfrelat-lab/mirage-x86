// host.js — the machine's side of an HLE node (src/node/worker.js the other): its Worker started, and the
// shared memory through which each system call comes and goes.
//
//   ctrl (Int32Array over the first 64 bytes): [0] the state -- RUN (the guest's JavaScript runs), REQ (a
//   system call waits: [1] its number, [2..7] its arguments, [8] how many bytes of the buffer it uses),
//   DONE (it ended: [9] its status), FAIL (MIRAGE's node failed: [9] the length of its message); [9] also
//   a call's result. Then the buffer, `size` bytes, copied to and from the process's own at `base`.
export const RUN = 0, REQ = 1, DONE = 2, FAIL = 3;
export const NODE_MAGIC = '\0hle node\n';
// Two calls of MIRAGE's own, beside Linux's numbers (src/linux.js's loadNode answers them):
//   SPAWN (path, argv, envp, cwd, fds, nfds): a child made and exec'd by the kernel, as posix_spawn makes
//     one -- its descriptors 0..nfds-1 the caller's fds[i] (-1: none), cwd its directory (0: the caller's);
//     the child's id, or -errno with no child where the file or the directory is not there.
//   WAIT (pollfds, n, ms): poll, which a child's end interrupts (EINTR) -- libuv's SIGCHLD.
//   FETCH (request): an HTTP GET carried by the host (lx.fetch) to the hosts src/oasis-hosts.js lets a guest
//     reach; `request` a JSON string { url, method, headers }. A descriptor to read, the response as it comes:
//     a line of JSON { status, statusText, headers: [[name, value]] } (or { error, code }), then the body;
//     its end, the response's. -errno where no fetch is offered (ENETUNREACH) or the URL is not allowed (EACCES).
export const SPAWN = 0x10000, WAIT = 0x10001, FETCH = 0x10002;

/** Is it the HLE node's executable? A file beginning "\0hle node\n" (oasis's `hle` layer writes one). */
export const isHleNode = (b) => b && b.length >= 10 && b[0] === 0 && String.fromCharCode(...b.subarray(1, 10)) === 'hle node\n';
/** Is it a PRISM program? A file beginning "\0hle prism\n" (vendor/prism/src/hle.js): C compiled by PRISM, run
 *  by src/prism/worker.js over the same calls as a node (its interface: PRISM's docs/ARCHITECTURE.md, "Being
 *  a process"). */
export const isHlePrism = (b) => b && b.length >= 11 && b[0] === 0 && String.fromCharCode(...b.subarray(1, 11)) === 'hle prism\n';
/** Does a PRISM program draw? Its header says so (`display`, vendor/prism/src/hle.js): one that presents frames
 *  gets a display where the kernel has a screen; the others keep a private memory (a shared one is refused by
 *  crypto.getRandomValues in a page, and a server needs no screen). */
export const prismDraws = (b) => {
  try { const nl = b.indexOf(10, 11); return JSON.parse(new TextDecoder().decode(b.subarray(11, nl))).display === true; } catch { return false; }
};
/** Does it open Windows' windows (its header's env names "win32")? It gets MIRAGE's user32 and gdi32 in its worker. */
export const prismWin32 = (b) => {
  try { return JSON.parse(new TextDecoder().decode(b.subarray(11, b.indexOf(10, 11)))).env.includes('win32'); } catch { return false; }
};
/** Any executable the kernel runs as a JavaScript process: its kind ('node', 'prism'), or null. */
export const hleKind = (b) => (isHleNode(b) ? 'node' : isHlePrism(b) ? 'prism' : null);

// The threads' ports, by token: given by a parent before its child starts (or the child waiting for it).
const threads = new Map();
const offer = (m) => {
  if (!m || typeof m.mirageThread !== 'string') return;
  const waiting = threads.get(m.mirageThread);
  if (typeof waiting === 'function') { threads.delete(m.mirageThread); waiting(m); } else threads.set(m.mirageThread, m);
};
const take = (token, f) => {
  const m = threads.get(token);
  if (m && typeof m !== 'function') { threads.delete(token); f({ port: m.port, setup: m.setup }); } else threads.set(token, (x) => f({ port: x.port, setup: x.setup }));
};

/**
 * Start a node: { argv, envp, exe, base, size } -> { ctrl, buf, failed (a promise), end() } or
 * { error } where it cannot run (a page that is not cross-origin isolated has no SharedArrayBuffer).
 * A PRISM program the same way, with { kind: 'prism', bytes } (its file, a copy): src/prism/worker.js; one with
 * Windows' windows gives `win32`, a function to a promise of { fonts, desk }, awaited before it starts.
 */
export function startNode(init) {
  const prism = init.kind === 'prism';
  if (typeof SharedArrayBuffer === 'undefined' || (typeof crossOriginIsolated !== 'undefined' && !crossOriginIsolated)) return { error: `this page is not cross-origin isolated, and ${prism ? 'a PRISM program' : 'node'} needs SharedArrayBuffer` };
  const sab = new SharedArrayBuffer(64 + init.size), ctrl = new Int32Array(sab, 0, 16), buf = new Uint8Array(sab, 64, init.size);
  const data = { sab, size: init.size, base: init.base, argv: init.argv, envp: init.envp, exe: init.exe, ...(prism ? { bytes: init.bytes, display: !!init.onDisplay, font: init.font || null } : {}) };
  // A PRISM program's display, sent once by its worker: to the kernel's screen (lx.onDisplay).
  // Then, for OpenGL in a page, each frame's ImageBitmap: the last one is kept there for the page to show.
  let display = null;
  const message = (m) => {
    if (m && m.mirageDisplay && init.onDisplay) init.onDisplay(display = m.mirageDisplay);
    else if (m && m.mirageBitmap) { if (display && display.bitmap) display.bitmap.close(); if (display) { display.bitmap = m.mirageBitmap; display.bitmaps = (display.bitmaps || 0) + 1; } else m.mirageBitmap.close(); }
    else if (m && m.mirageStart && prism && !ended) {                      // a PRISM program's POSIX thread (src/prism/worker.js)
      const t = new Worker(new URL('../prism/thread.js', import.meta.url), { type: 'module', name: 'mirage-prism-thread' });
      t.onerror = (e) => { e.preventDefault(); onError(e); };
      t.postMessage(m.mirageStart); posix.push(t);
    } else offer(m);
  };
  const posix = [];
  const url = prism ? new URL('../prism/worker.js', import.meta.url) : new URL('./worker.js', import.meta.url);
  let worker = null, failed;
  const failure = new Promise((res) => { failed = res; });
  const onError = (e) => { if (Atomics.load(ctrl, 0) === RUN || Atomics.load(ctrl, 0) === REQ) { const msg = new TextEncoder().encode(prism ? `${init.exe}: PRISM's runtime failed: ${e && (e.message || e)}\n` : `node: MIRAGE's node failed: ${e && (e.message || e)}\n`); buf.set(msg.subarray(0, init.size)); ctrl[9] = msg.length; Atomics.store(ctrl, 0, FAIL); } failed(); };
  // A worker thread (src/node/threads.js) is another node process of the machine's, its JavaScript joined
  // to its parent's by a MessagePort: the parent's node hands the port here (a message to its host, with
  // the thread's setup) under a token that the child's environment names; the child starts with it.
  const token = (init.envp.find((e) => e.startsWith('MIRAGE_NODE_THREAD=')) || '').slice(19);
  let ended = false;
  const launch = (thread) => {
    if (ended) return;
    const d = thread ? { ...data, thread } : data, transfer = thread ? [thread.port] : [];
    if (typeof Worker === 'function' && typeof window !== 'undefined') {
      worker = new Worker(url, { type: 'module', name: prism ? 'mirage-prism' : 'mirage-node' });
      worker.onerror = (e) => { e.preventDefault(); onError(e); };
      worker.onmessage = (e) => message(e.data);
      worker.postMessage(d, transfer);
    } else {
      const { Worker: NodeWorker } = globalThis.process.getBuiltinModule('node:worker_threads');
      worker = new NodeWorker(url, { workerData: d, transferList: transfer, stdout: false, stderr: false });
      worker.on('error', onError);
      worker.on('exit', () => failed());
      worker.on('message', message);
      // not unref()d: the machine's loop may be awaiting it (Atomics.waitAsync holds nothing alive); end() ends it
    }
  };
  // The worker cannot fetch (its CSP): the fonts are found here, and go with the program.
  if (init.win32) init.win32().then((w) => { data.win32 = w; launch(null); }, onError);
  else if (token) take(token, launch); else launch(null);
  return { ctrl, buf, failure, end: () => { ended = true; for (const w of [worker, ...posix]) try { if (w) w.terminate(); } catch { /* gone */ } } };
}
