// worker.js — where an HLE node's JavaScript runs: a Worker (in a page) or a worker thread (in Node),
// waiting on Atomics at each system call while MIRAGE-LINUX answers it (src/node/host.js the other side).
//
// The guest's realm. In Node: a new vm context, the guest's own globals, Node's API built inside it by
// src/node's parts (their source evaluated there, so that its objects are the guest's: an Error the API
// throws is the guest's Error). vm is no security boundary: the realm is for faithfulness; the tools run
// files of their user's. In a page: the Worker's own global, the parts called as they are -- and before the
// guest runs, what would reach outside the machine is taken away: the network, storage, other workers,
// messages to the page (the Worker's CSP, site/_headers, refuses connections whatever is left).
const HostFunction = Function;
import { kernel } from './kernel.js';
import { path } from './path.js';
import { events } from './events.js';
import { inspect } from './inspect.js';
import { buffer } from './buffer.js';
import { stream } from './stream.js';
import { fs } from './fs.js';
import { crypto } from './crypto.js';
import { process as proc } from './process.js';
import { child } from './child.js';
import { threads } from './threads.js';
import { modules } from './modules.js';
import { zlib } from './zlib.js';
import { brotli } from './brotli.js';
import { brotliDict } from './brotli-dict.js';
import { http } from './http.js';
import { natives } from './natives.js';
import { net } from './net.js';
import { fetchPart } from './fetch.js';
import { esm } from './esm.js';
import { repl } from './repl.js';
import { main } from './main.js';

const PARTS = [kernel, path, events, inspect, buffer, stream, fs, crypto, proc, child, threads, modules, zlib, brotli, brotliDict, http, natives, net, fetchPart, esm, repl, main];
const ST = 0, RUN = 0, REQ = 1, DONE = 2, FAIL = 3;
const inNode = typeof globalThis.process === 'object' && !!globalThis.process.versions?.node && typeof globalThis.WorkerGlobalScope === 'undefined';

// The kernel's strings are a byte a character (src/linux.js reads them so): argv and the environment are UTF-8,
// decoded when they are bytes of it (a string given whole, as tools/node/mirage.mjs gives one, stays).
const utf8 = (s) => { if (!/[\x80-\xff]/.test(s) || /[^\x00-\xff]/.test(s)) return s; try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(s, (c) => c.charCodeAt(0))); } catch { return s; } };

function start(init, host) {
  const ctrl = new Int32Array(init.sab, 0, 16), buf = new Uint8Array(init.sab, 64, init.size);
  const wait = Atomics.wait, store = Atomics.store, notify = Atomics.notify, load = Atomics.load;
  const bridge = {
    base: init.base, size: init.size, buf, argv: init.argv.map(utf8), envp: init.envp.map(utf8), exe: init.exe,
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
    tick: host.tick, compile: host.compile, onRejection: host.onRejection,
    subtle: host.subtle,                                                  // Web Crypto's SubtleCrypto: the host's (the browser's or Node's)
    // Worker threads (src/node/threads.js): this node's own end, if it is one (its port and setup), and
    // a new one's -- a port whose other end goes to the host under the token, with the setup, for the
    // child process that names it.
    thread: init.thread ? host.adopt(init.thread) : null,
    newThread: (token, setup, transfer) => { const ch = new host.MessageChannel(); host.toHost({ mirageThread: token, port: ch.port2, setup }, [ch.port2, ...transfer]); return host.adopt({ port: ch.port1 }).port; },
  };
  const fail = (e) => {
    const msg = new TextEncoder().encode(`node: MIRAGE's node failed: ${e && e.stack || e}\n`).subarray(0, init.size);
    buf.set(msg); ctrl[9] = msg.length; store(ctrl, ST, FAIL); notify(ctrl, ST);
  };
  try { host.run(bridge, fail); } catch (e) { fail(e); }
}

if (inNode) {
  const { workerData, parentPort, MessageChannel, moveMessagePortToContext, receiveMessageOnPort } = await import('node:worker_threads');
  const vm = await import('node:vm');
  const ctx = vm.createContext({});
  const G = vm.runInContext('globalThis', ctx);
  let onRejection = null;
  globalThis.process.on('unhandledRejection', (reason) => { if (onRejection) onRejection(reason); });
  start(workerData, {
    tick: (cb) => setImmediate(cb), subtle: globalThis.crypto.subtle,
    compile: (src, filename, params) => vm.compileFunction(src, params, { filename, parsingContext: ctx }),
    onRejection: (cb) => { onRejection = cb; },
    MessageChannel, toHost: (m, t) => parentPort.postMessage(m, t),
    // A thread's port and setup into the guest's realm: its messages are the guest's objects (an Error,
    // a SharedArrayBuffer that Buffer.from takes), the setup cloned through a port moved there too.
    adopt({ port, setup }) {
      const into = (p) => { const q = moveMessagePortToContext(p, ctx); q.start(); return q; };
      let s = setup;
      if (setup !== undefined) { const ch = new MessageChannel(), q = moveMessagePortToContext(ch.port2, ctx); ch.port1.postMessage(setup); s = receiveMessageOnPort(q).message; ch.port1.close(); }
      return { port: into(port), setup: s };
    },
    run(bridge, fail) {
      const N = vm.runInContext('({})', ctx);
      N.bridge = bridge; N.global = G;
      let loop;                                                          // main's answer: the loop, whose failure is MIRAGE's own
      for (const part of PARTS) loop = vm.runInContext(`(${part.toString()})`, ctx, { filename: `mirage-node:${part.name}` })(N);
      Promise.resolve(loop).catch(fail);
    },
  });
} else {
  self.onmessage = (ev) => {
    self.onmessage = null;
    const G = self, tickPort = new MessageChannel(), queue = [];
    tickPort.port1.onmessage = () => { const f = queue.shift(); if (f) f(); };
    let onRejection = null;
    self.addEventListener('unhandledrejection', (e) => { e.preventDefault(); if (onRejection) onRejection(e.reason); });
    const post = tickPort.port2.postMessage.bind(tickPort.port2), Channel = MessageChannel, toHost = self.postMessage.bind(self);
    // What reaches outside the machine, taken away before the guest runs.
    for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport', 'importScripts', 'indexedDB', 'caches', 'Worker', 'SharedWorker',
      'BroadcastChannel', 'postMessage', 'close', 'onmessage', 'onmessageerror', 'navigator', 'location', 'FileReaderSync', 'cookieStore', 'storageBuckets', 'RTCPeerConnection', 'RTCDataChannel', 'MessageChannel', 'MessagePort']) {
      try { delete G[k]; } catch { /* not configurable */ }
      try { if (k in G) Object.defineProperty(G, k, { value: undefined, configurable: true, writable: true }); } catch { /* left as it is */ }   // the guest may put its own there (navigator: src/node/modules.js)
    }
    start(ev.data, {
      tick: (cb) => { queue.push(cb); post(0); }, subtle: G.crypto && G.crypto.subtle,
      compile: (src, filename, params) => new HostFunction(...params, `${src}\n//# sourceURL=${filename}`),   // the realm's own (src/node/esm.js wraps the guest's)
      onRejection: (cb) => { onRejection = cb; },
      MessageChannel: Channel, toHost, adopt: (t) => t,
      run(bridge, fail) {
        const N = { bridge, global: G };
        let loop;
        for (const part of PARTS) loop = part(N);
        Promise.resolve(loop).catch(fail);
      },
    });
  };
}
