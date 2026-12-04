// threads.js — worker_threads' Worker: a thread of Node's made another node process of the machine's
// (posix_spawn of node, as child_process makes one), its JavaScript in a Worker of the host's beside the
// parent's -- so that the two run at once and share what Node's threads share: SharedArrayBuffers,
// Atomics.wait and notify between them, messages structured-cloned with what they transfer. A part of the
// HLE node (src/node/kernel.js), after child.js.
//
// The two ends: a MessagePort of the host's (src/node/host.js hands the child its end, with the setup:
// workerData, the thread's id, the parent's pid), and two pipes -- the child's descriptors 3 and 4 -- whose
// bytes wake the other side's loop, which waits in the kernel (poll) as Node's waits in epoll. A counter
// in shared memory says how many messages each side sent, so that a wake-up that comes before its message
// waits for it. The thread's end is its process's: an uncaught error is sent to the parent first ('error'),
// process.exit ends the thread with its code ('exit'), terminate() is SIGKILL (code 1).
export function threads(N) {
  const { sys, scope, alloc, nodeError, invalidArg } = N;
  const proc = N.process, EventEmitter = N.EventEmitter, bridge = N.bridge;
  const USER = 0, ONLINE = 1, ERROR = 2;
  const SHARE_ENV = Symbol.for('nodejs.worker_threads.SHARE_ENV');

  const pipe = () => scope(() => { const p = alloc(8), e = sys(42, p); if (e < 0) throw N.uvError(e, 'pipe'); return [N.i32(p), N.i32(p + 4)]; });
  const close = (fd) => sys(6, fd);
  /** The wake-up pipe emptied: false once its other end is closed (the other side gone). */
  const drain = (fd) => scope(() => { const b = alloc(256); for (;;) { const n = sys(3, fd, b, 256); if (n === 0) return false; if (n < 0) return true; } });
  const ring = (fd) => scope(() => { const b = alloc(1); N.buf[b - N.BASE] = 1; sys(4, fd, b, 1); });   // a full pipe (EAGAIN) rings already

  /**
   * One side's end: messages sent (the port, the counter, a byte to wake the other side) and received --
   * held until their wake-up comes, then emitted on the loop's turn through `on(kind, value)`.
   */
  const link = ({ port, rfd, wfd, counts, out, on, gone, ref }) => {
    const inbox = [];
    let got = 0, soon = null, ended = false;
    const deliver = () => {
      soon = null;
      while (inbox.length) { const [kind, value] = inbox.shift(); got++; try { on(kind, value); } catch (e) { N.uncaught(e); } }
      if (!ended && Atomics.load(counts, 1 - out) > got) soon = N.timers.setImmediate(deliver);   // sent, not here yet
    };
    const kick = () => { if (!soon) soon = N.timers.setImmediate(deliver); };
    port.onmessage = (e) => { inbox.push(e.data); kick(); };
    sys(55, rfd, 4, 0x800);                                                // F_SETFL O_NONBLOCK: the wake-ups drained
    sys(55, wfd, 4, 0x800);
    const stop = N.watch({ fd: rfd, events: 1, get ref() { return ref(); }, ready: () => { const open = drain(rfd); kick(); if (!open) { end(); gone(); } } });
    const end = () => { if (ended) return; ended = true; stop(); close(rfd); close(wfd); };
    return {
      post(kind, value, transfer) {
        if (ended) return;
        port.postMessage([kind, value], transfer || []);
        Atomics.add(counts, out, 1); ring(wfd);
      },
      /** What came and was not emitted yet: emitted now (a thread's end comes after its messages). */
      flush: deliver, pending: () => Atomics.load(counts, 1 - out) > got,
      end() { end(); try { port.close(); } catch { /* closed */ } },
    };
  };

  /*
   * A MessagePort of worker_threads' (src/node/modules.js) sent to the other side: the port that goes is
   * replaced in the value by { __miragePort } -- its id and the two rings its pair will talk through --
   * and the one that stays talks through them from now on (what was queued for the leaving one goes
   * first). The link carries wake-ups (WAKE: a port's id) and ends (SHUT). Ports leave once: one that came
   * from another thread does not travel further.
   */
  const WAKE = 3, WITH_PORTS = 4, SHUT = 5;
  const ports = new Map();                                                // id -> this side's port
  let nextPort = 1;
  const remote = (p, id, tx, rx, link) => {
    Object.defineProperty(p, '_remote', { value: { id, tx, rx, wake: () => { const l = link(); if (l) l.post(WAKE, id); }, close: () => { ports.delete(id); const l = link(); if (l) l.post(SHUT, id); } }, configurable: true });
    p._other = null; ports.set(id, p);
  };
  const isPort = (x) => { const MP = N.MessagePort; return !!MP && x instanceof MP; };
  const walk = (v, f, seen = new Map()) => {
    if (!v || typeof v !== 'object') return v;
    const r = f(v); if (r !== undefined) return r;
    if (seen.has(v)) return seen.get(v);
    const proto = Object.getPrototypeOf(v);
    if (Array.isArray(v)) { const a = []; seen.set(v, a); for (const x of v) a.push(walk(x, f, seen)); return a; }
    if (proto !== Object.prototype && proto !== null) return v;
    const o = {}; seen.set(v, o); for (const k of Object.keys(v)) o[k] = walk(v[k], f, seen); return o;
  };
  /** { value, transfer, ported } with this side's ports out of both, made remote. */
  const exportPorts = (value, transfer, link) => {
    const leaving = transfer.filter(isPort);
    if (!leaving.length) return { value, transfer, ported: false };
    const marks = new Map();
    for (const p of leaving) {
      if (p._remote) throw nodeError(Error, 'ERR_NOT_SUPPORTED', 'MIRAGE: a MessagePort from another thread cannot be sent on');
      const id = `${proc.pid}.${nextPort++}`, toIt = N.portRing.make(), fromIt = N.portRing.make();
      const peer = p._other;
      for (const m of p._q.splice(0)) N.portRing.put(toIt, N.builtins.v8.serialize(m, true));
      if (peer) remote(peer, id, toIt, fromIt, link);
      p._closed = true; p._hold();
      marks.set(p, { __miragePort: { id, rx: toIt, tx: fromIt } });
    }
    return { value: walk(value, (x) => marks.get(x)), transfer: transfer.filter((x) => !isPort(x)), ported: true };
  };
  /** The ports in a value that came, made this side's. */
  const importPorts = (value, link) => walk(value, (x) => {
    const d = x.__miragePort;
    if (!d || typeof d !== 'object' || typeof d.id !== 'string') return undefined;
    const p = new N.MessagePort(); remote(p, d.id, d.tx, d.rx, link); N.nextTick(() => p._drain());
    return p;
  });
  /** A link's own kinds: a port's wake-up or end. */
  const portKind = (kind, value) => {
    if (kind === WAKE) { const p = ports.get(value); if (p) p._drain(); return true; }
    if (kind === SHUT) { const p = ports.get(value); if (p) { ports.delete(value); p._closed = true; p._hold(); p.emit('close'); } return true; }
    return false;
  };

  const listOf = (t) => (Array.isArray(t) ? t : t && t.transfer ? t.transfer : []);
  const transferOf = (options) => {
    const list = options && options.transferList;
    if (list === undefined) return [];
    if (!list || typeof list[Symbol.iterator] !== 'function') throw invalidArg('options.transferList', 'an Array', list);
    return [...list];
  };

  // ---- the parent's side ----------------------------------------------------------------------------
  let nextThreadId = 1;
  class Worker extends EventEmitter {
    constructor(filename, options = {}) {
      super();
      if (options === null || typeof options !== 'object') throw invalidArg('options', 'of type object', options);
      let file = null, code = null;
      if (options.eval) {
        if (typeof filename !== 'string') throw invalidArg('filename', 'of type string', filename);
        code = filename;
      } else if (filename instanceof URL || (filename && typeof filename === 'object' && typeof filename.href === 'string')) {
        const u = new URL(String(filename.href));
        if (u.protocol !== 'file:') throw nodeError(TypeError, 'ERR_INVALID_URL_SCHEME', 'The URL must be of scheme file');
        file = N.fileURLToPath(u);
      } else if (typeof filename === 'string') {
        if (filename.startsWith('file:')) file = N.fileURLToPath(filename);
        else if (filename.startsWith('/') || filename.startsWith('./') || filename.startsWith('../')) file = N.path.resolve(filename);
        else throw nodeError(TypeError, 'ERR_WORKER_PATH', `The worker script or module filename must be an absolute path or a relative path starting with './' or '../'. Received "${filename}"`);
      } else throw invalidArg('filename', 'of type string or an instance of URL', filename);
      if (options.argv !== undefined && !Array.isArray(options.argv)) throw invalidArg('options.argv', 'an instance of Array', options.argv);

      this.threadId = nextThreadId++;
      this.resourceLimits = { maxYoungGenerationSizeMb: 48, maxOldGenerationSizeMb: 2048, codeRangeSizeMb: 0, stackSizeMb: 4, ...(options.resourceLimits || {}) };
      this.stdin = null;
      this.stdout = new N.stream.Readable({ read() {} }); this.stderr = new N.stream.Readable({ read() {} });   // the thread writes to the process's own
      this.performance = { eventLoopUtilization: () => ({ idle: 0, active: 0, utilization: 0 }) };
      this._exited = false; this._exitCode = null; this._waiters = [];

      const counts = new Int32Array(new SharedArrayBuffer(8));
      const token = `${proc.pid}.${this.threadId}.${Math.random().toString(36).slice(2)}`;
      const sent = exportPorts(options.workerData, transferOf(options), () => this._link);
      const setup = { workerData: sent.value, ports: sent.ported, hooks: !!options[Symbol.for('mirage.node.hooks')], threadId: this.threadId, pid: proc.pid, ppid: proc.ppid, name: options.name ? String(options.name) : '', counts, eval: code !== null, file: file || '[worker eval]' };
      const port = bridge.newThread(token, setup, sent.transfer);
      const [p2cR, p2cW] = pipe(), [c2pR, c2pW] = pipe();
      const envSrc = options.env === undefined || options.env === SHARE_ENV ? proc.env : options.env;
      const envPairs = [];
      for (const k of Object.keys(envSrc || {})) if (envSrc[k] !== undefined && k !== 'MIRAGE_NODE_THREAD') envPairs.push(`${k}=${envSrc[k]}`);
      envPairs.push(`MIRAGE_NODE_THREAD=${token}`);
      const execArgv = Array.isArray(options.execArgv) ? options.execArgv.map(String) : proc.execArgv.slice();
      const args = [proc.execPath, ...execArgv, ...(code !== null ? ['-e', code] : [file]), ...(options.argv || []).map(String)];
      const cp = new N.childProcess.ChildProcess();
      const r = cp._spawn({ file: proc.execPath, args, cwd: null, envPairs, env: envSrc, options: {} }, [['ignore'], ['fd', 1], ['fd', 2], ['fd', p2cR], ['fd', c2pW]]);
      close(p2cR); close(c2pW);
      this._cp = cp;
      this._link = link({
        port, rfd: c2pR, wfd: p2cW, counts, out: 0, ref: () => false,
        on: (kind, value) => {
          if (portKind(kind, value)) return;
          if (kind === WITH_PORTS) this.emit('message', importPorts(value, () => this._link));
          else if (kind === USER) this.emit('message', value);
          else if (kind === ONLINE) this.emit('online');
          else if (kind === ERROR) this.emit('error', value);
        },
        gone: () => {},
      });
      if (r < 0) { this._link.end(); return; }                            // cp says 'error' (spawn ENOENT)
      cp.on('error', (e) => this.emit('error', e));
      cp.on('exit', (code, signal) => this._ended(signal ? 1 : code));
    }
    _ended(code) {
      // Its messages first: those it sent before it ended and that are on their way.
      let spins = 0;
      const done = () => {
        this._link.flush();
        if (this._link.pending() && ++spins < 1000) { N.timers.setImmediate(done); return; }
        this._link.end(); this._exited = true; this._exitCode = code;
        this.emit('exit', code);
        for (const w of this._waiters.splice(0)) w(code);
      };
      done();
    }
    postMessage(value, transfer) {
      if (this._exited) return;
      const s = exportPorts(value, listOf(transfer), () => this._link);
      this._link.post(s.ported ? WITH_PORTS : USER, s.value, s.transfer);
    }
    terminate(cb) {
      const p = this._exited ? Promise.resolve(this._exitCode) : new Promise((res) => { this._waiters.push(res); try { this._cp.kill('SIGKILL'); } catch { /* gone */ } });
      if (typeof cb === 'function') p.then((c) => cb(null, c), cb);
      return p;
    }
    ref() { this._cp.ref(); return this; }
    unref() { this._cp.unref(); return this; }
    getHeapSnapshot() { return Promise.reject(nodeError(Error, 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM', 'getHeapSnapshot is not available in MIRAGE')); }
  }

  // ---- the thread's side ----------------------------------------------------------------------------
  const me = bridge.thread;
  let parentPort = null, workerData = null, threadId = 0, threadLink = null;
  if (me) {
    const setup = me.setup;
    delete proc.env.MIRAGE_NODE_THREAD;
    proc.pid = setup.pid; proc.ppid = setup.ppid;
    workerData = setup.workerData === undefined ? null : setup.workerData; threadId = setup.threadId;
    let refd = true;
    class ParentPort extends EventEmitter {
      postMessage(value, transfer) { const s = exportPorts(value, listOf(transfer), () => lk); lk.post(s.ported ? WITH_PORTS : USER, s.value, s.transfer); }
      start() {} close() { lk.end(); N.timers.setImmediate(() => this.emit('close')); }
      ref() { refd = true; return this; } unref() { refd = false; return this; } hasRef() { return refd; }
      addEventListener(t, f) { this.on(t, t === 'message' ? (m) => f({ data: m, type: 'message' }) : f); }
      removeEventListener(t, f) { this.off(t, f); }
    }
    parentPort = new ParentPort();
    // The parent's 'message' listener keeps the thread alive, as Node's does; the parent gone, so is it.
    const lk = threadLink = link({
      port: me.port, rfd: 3, wfd: 4, counts: setup.counts, out: 1,
      ref: () => refd && parentPort.listenerCount('message') > 0,
      on: (kind, value) => { if (portKind(kind, value)) return; if (kind === WITH_PORTS) { kind = USER; value = importPorts(value, () => lk); } if (kind === USER) { parentPort.emit('message', value); if (typeof parentPort.onmessage === 'function') parentPort.onmessage({ data: value }); } },
      gone: () => proc.reallyExit(1),
    });
    N.workerUncaught = (e) => { try { lk.post(ERROR, e); } catch { lk.post(ERROR, new Error(String(e))); } };
    lk.post(ONLINE);
  }

  N.workerThreads = {
    Worker, isMainThread: !me, parentPort, threadId, SHARE_ENV,
    // its ports made when it is first read: after src/node/modules.js has made MessagePort
    get workerData() { if (me && me.setup.ports) { me.setup.ports = false; workerData = importPorts(workerData, () => threadLink); } return workerData; },
    isInternalThread: false,
  };
}
