// thread.js — one POSIX thread of a PRISM program (src/prism/worker.js the program's own): the program instantiated again
// over its memory, run by PRISM's src/runtime/threads.js, which makes its library calls in the program's worker. It makes no
// system call itself. Started by that worker in Node, by the page in a page (src/node/host.js).
import { runThread } from '../../vendor/prism/src/runtime/threads.js';
import { attachThread } from '../../vendor/prism/src/compile.js';
import { confine } from '../node/confine.js';

if (typeof globalThis.process === 'object' && !!globalThis.process.versions?.node && typeof globalThis.WorkerGlobalScope === 'undefined') {
  const { workerData } = await import('node:worker_threads');
  // After this module has been evaluated: a worker ended inside an unfinished evaluation aborts Node (PRISM's threads-node.mjs).
  setImmediate(() => runThread(workerData, attachThread));
} else {
  const close = self.close.bind(self);
  self.onmessage = (e) => { self.onmessage = null; confine(self); runThread(e.data, attachThread); close(); };
}
