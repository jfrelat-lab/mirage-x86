// net.js — node's servers, and its sockets on the machine's loopback: net.Server and net.Socket over the
// kernel's AF_INET sockets (src/linux.js: lx.ports, the machine's one table of ports, where x86 and WASI
// programs meet node's), and http.Server on them -- the request parser, IncomingMessage, ServerResponse,
// keep-alive and chunked bodies. A part of the HLE node (src/node/kernel.js), after http.js, whose
// client and classes it keeps: a connection elsewhere than the loopback goes on as before.
export function net(N) {
  const EE = N.EventEmitter, { Readable, Duplex } = N.stream, Buffer = N.Buffer;
  const { scope, alloc, sys, view } = N;
  const old = N.builtins.net, httpMod = N.builtins.http;
  const AF_INET = 2, SOCK_STREAM = 1, NONBLOCK = 0x800, EAGAIN = -11;
  const ERRNAME = { 98: 'EADDRINUSE', 111: 'ECONNREFUSED', 101: 'ENETUNREACH', 13: 'EACCES', 22: 'EINVAL', 9: 'EBADF', 32: 'EPIPE' };
  const ERRMSG = { EADDRINUSE: 'address already in use', ECONNREFUSED: 'connection refused', ENETUNREACH: 'network is unreachable', EACCES: 'permission denied', EINVAL: 'invalid argument' };
  const sysErr = (r, syscall, address, port) => {
    const code = ERRNAME[-r] || `E${-r}`;
    const e = new Error(`${syscall} ${code}${ERRMSG[code] && syscall !== "connect" ? ': ' + ERRMSG[code] : ''}${address !== undefined ? ` ${address}${port !== undefined ? ':' + port : ''}` : ''}`);
    return Object.assign(e, { errno: r, code, syscall, ...(address !== undefined ? { address } : {}), ...(port !== undefined ? { port } : {}) });
  };
  const loopback = (h) => h === undefined || h === null || h === '' || h === 'localhost' || h === '::' || h === '::1' || h === '0.0.0.0' || /^127\./.test(h);
  const sockaddr = (port, any) => { const a = alloc(16), d = view(), o = a - N.BASE; for (let k = 0; k < 16; k++) d.setUint8(o + k, 0); d.setUint16(o, AF_INET, true); d.setUint16(o + 2, port, false); if (!any) d.setUint32(o + 4, 0x7f000001, false); return a; };
  const portOf = (fd, call) => scope(() => { const a = alloc(16), l = alloc(4); view().setUint32(l - N.BASE, 16, true); sys(call, fd, a, l); return view().getUint16(a - N.BASE + 2, false); });
  const close = (fd) => { sys(6, fd) };

  // ---- a connection on the loopback, as a stream ----------------------------------------------------
  class Socket extends Duplex {
    constructor(opts = {}) {
      super({ allowHalfOpen: !!opts.allowHalfOpen, highWaterMark: 65536 });
      this._fd = -1; this._stop = null; this.connecting = false; this._ref = true; this.encrypted = false;
      this.bytesRead = 0; this._written = 0; this._timer = null; this._timeout = 0;
      this.on('end', () => { if (!this.allowHalfOpen) this.end(); });
    }
    get bytesWritten() { return this._written; }
    get readyState() { return this.connecting ? 'opening' : this._fd < 0 ? 'closed' : this.readable && this.writable ? 'open' : this.readable ? 'readOnly' : 'writeOnly'; }
    get pending() { return this._fd < 0; }
    _attach(fd) {
      this._fd = fd;
      this.localAddress = '127.0.0.1'; this.localPort = portOf(fd, 367); this.localFamily = 'IPv4';
      this.remoteAddress = '127.0.0.1'; this.remotePort = portOf(fd, 368); this.remoteFamily = 'IPv4';
      return this;
    }
    connect(...args) {
      let o = args[0], cb = args.find((x) => typeof x === 'function');
      if (typeof o !== 'object' || o === null) o = { port: o, host: typeof args[1] === 'string' ? args[1] : undefined };
      if (cb) this.once('connect', cb);
      const port = +o.port;
      this.connecting = true;
      const fd = sys(359, AF_INET, SOCK_STREAM | NONBLOCK, 0);
      const r = fd < 0 ? fd : scope(() => sys(362, fd, sockaddr(port, false), 16));
      N.nextTick(() => {
        this.connecting = false;
        if (r < 0) { if (fd >= 0) close(fd); this.destroy(sysErr(r, 'connect', '127.0.0.1', port)); return; }
        this._attach(fd); this.emit('connect'); this.emit('ready');
      });
      return this;
    }
    _read() {
      if (this._stop || this._fd < 0) { if (this._fd < 0 && this.connecting) this.once('connect', () => this._read()); return; }
      this._stop = N.watch({ fd: this._fd, events: 1, ref: this._ref, ready: () => {
        this._stop(); this._stop = null;
        const b = Buffer.allocUnsafe(65536);
        let n;
        try { n = N.fsio.readSync(this._fd, b, 0, 65536, null); } catch (e) { if (e.code === 'EAGAIN') { this._read(); return; } this.destroy(e); return; }
        this._touch();
        if (n) { this.bytesRead += n; this.push(Buffer.from(b.subarray(0, n))); } else this.push(null);
      } });
    }
    _write(chunk, enc, cb) {
      const go = () => {
        try { const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, enc); N.fsio.writeSync(this._fd, b, 0, b.length, null); this._written += b.length; this._touch(); cb(); } catch (e) { cb(e); }
      };
      if (this.connecting) this.once('connect', go); else go();
    }
    _final(cb) { if (this._fd >= 0) sys(373, this._fd, 1); cb(); }                 // shutdown(SHUT_WR): the peer reads the end
    _destroy(err, cb) { if (this._stop) { this._stop(); this._stop = null; } if (this._fd >= 0) { close(this._fd); this._fd = -1; } clearTimeout(this._timer); cb(err); }
    _touch() { if (this._timeout) { clearTimeout(this._timer); this._timer = setTimeout(() => this.emit('timeout'), this._timeout); } }
    setTimeout(ms, cb) { this._timeout = ms; if (cb) this.once('timeout', cb); clearTimeout(this._timer); if (ms) this._touch(); return this; }
    setNoDelay() { return this; } setKeepAlive() { return this; }
    ref() { this._ref = true; return this; } unref() { this._ref = false; return this; }
    address() { return this._fd < 0 ? {} : { address: this.localAddress, family: 'IPv4', port: this.localPort }; }
    destroySoon() { this.end(); }
    resetAndDestroy() { return this.destroy(); }
  }

  // ---- a server: a listening socket, its connections handed out as Sockets --------------------------
  class Server extends EE {
    constructor(opts, onConnection) {
      super();
      if (typeof opts === 'function') { onConnection = opts; opts = {}; }
      this._opts = opts || {}; this._fd = -1; this._stop = null; this._ref = true; this._conns = new Set(); this._addr = null;
      this.listening = false; this.maxConnections = undefined;
      if (onConnection) this.on('connection', onConnection);
    }
    listen(...args) {
      let o = args[0], cb = args.find((x) => typeof x === 'function');
      if (typeof o !== 'object' || o === null) o = { port: o, host: typeof args[1] === 'string' ? args[1] : undefined };
      if (cb) this.once('listening', cb);
      const port = +(o.port ?? 0), host = o.host;
      if (!loopback(host)) { N.nextTick(() => this.emit('error', sysErr(-99, 'listen', host, port))); return this; }   // EADDRNOTAVAIL: the loopback only
      const fd = sys(359, AF_INET, SOCK_STREAM | NONBLOCK, 0);
      let r = fd < 0 ? fd : scope(() => sys(361, fd, sockaddr(port, !host || host === '::' || host === '0.0.0.0'), 16));
      if (r >= 0) r = sys(363, fd, o.backlog ?? 511);
      // As Node reports it: bound with no host, the server is on '::' (IPv6, dual stack).
      const shown = host === undefined || host === null || host === '' ? '::' : host === 'localhost' ? '127.0.0.1' : host;
      if (r < 0) { if (fd >= 0) close(fd); N.nextTick(() => this.emit('error', sysErr(r, 'listen', shown, port))); return this; }
      this._fd = fd; this.listening = true;
      this._addr = { address: shown, family: shown.includes(':') ? 'IPv6' : 'IPv4', port: portOf(fd, 367) };
      this._arm();
      N.nextTick(() => this.emit('listening'));
      return this;
    }
    _arm() {
      if (this._fd < 0) return;
      this._stop = N.watch({ fd: this._fd, events: 1, ref: this._ref, ready: () => {
        for (;;) {
          const c = sys(364, this._fd, 0, 0, NONBLOCK);
          if (c === EAGAIN || c < 0) break;
          const s = new Socket(this._opts)._attach(c);
          s.server = this; this._conns.add(s);
          s.once('close', () => { this._conns.delete(s); this._maybeClosed(); });
          this.emit('connection', s);
        }
      } });
    }
    _maybeClosed() { if (this._closing && !this._conns.size) { this._closing = false; N.nextTick(() => this.emit('close')); } }
    close(cb) {
      if (cb) this.once('close', cb);
      if (this._fd < 0) { if (cb) N.nextTick(() => cb(Object.assign(new Error('Server is not running.'), { code: 'ERR_SERVER_NOT_RUNNING' }))); return this; }
      if (this._stop) { this._stop(); this._stop = null; }
      close(this._fd); this._fd = -1; this.listening = false; this._closing = true;
      this._maybeClosed();
      return this;
    }
    address() { return this._addr && this.listening ? { ...this._addr } : null; }
    getConnections(cb) { N.nextTick(() => cb(null, this._conns.size)); return this; }
    ref() { this._ref = true; if (this._stop) { this._stop(); this._arm(); } return this; }
    unref() { this._ref = false; if (this._stop) { this._stop(); this._arm(); } return this; }
    [Symbol.asyncDispose]() { return new Promise((res) => this.close(() => res())); }
  }

  // The loopback through these; anything else as http.js had it (no route, or the kernel's fetch).
  const connect = (...a) => {
    const o = typeof a[0] === 'object' && a[0] !== null ? a[0] : { port: a[0], host: typeof a[1] === 'string' ? a[1] : undefined };
    return o.path === undefined && loopback(o.host) ? new Socket(o).connect(...a) : old.connect(...a);
  };
  Object.assign(old, { Socket, Stream: Socket, Server, connect, createConnection: connect, createServer: (o, l) => new Server(o, l) });

  // ---- http.Server -----------------------------------------------------------------------------------
  const STATUS = httpMod.STATUS_CODES;
  class IncomingMessage extends Readable {
    constructor(socket) { super(); this.socket = socket; this.connection = socket; this.headers = {}; this.rawHeaders = []; this.trailers = {}; this.rawTrailers = []; this.complete = false; this.aborted = false; }
    _read() {}
    get headersDistinct() { const o = {}; for (let i = 0; i < this.rawHeaders.length; i += 2) (o[this.rawHeaders[i].toLowerCase()] ||= []).push(this.rawHeaders[i + 1]); return o; }
    setTimeout(ms, cb) { this.socket.setTimeout(ms, cb); return this; }
  }
  const httpDate = () => new Date().toUTCString();
  // A function, as Node's: light-my-request (fastify.inject) calls it on its own object and inherits from it.
  function ServerResponse(req, socket, keepAlive) { EE.call(this); Response.prototype.init.call(this, req, socket, keepAlive); }
  class Response extends EE {
    // keepAlive undefined: a response made apart, keep-alive with no server timeout, as Node's
    init(req, socket, keepAlive) {
      this.req = req; this.socket = socket; this.connection = socket; this.statusCode = 200; this.statusMessage = undefined;
      this._h = new Map(); this._hdr = null; this._sent = false; this.finished = false; this.writableEnded = false; this.writableFinished = false;
      this.sendDate = true; this._keep = keepAlive ?? true; this._server = keepAlive !== undefined; this._chunked = false; this._head = req.method === 'HEAD'; this._hasBody = true; this._out = [];
    }
    // A response made apart and given its socket (@fastify/websocket routes an upgrade with one), as Node's.
    assignSocket(socket) { this.socket = this.connection = socket; socket._httpMessage = this; this.emit('socket', socket); }
    detachSocket(socket) { if (socket && socket._httpMessage === this) socket._httpMessage = null; this.socket = this.connection = null; }
    // As Node: the head is fixed by writeHead (_header, headersSent), written to the socket with the first bytes.
    get headersSent() { return !!this._hdr; }
    get _header() { return this._hdr; }
    setHeader(n, v) { if (this._hdr) throw N.nodeError(Error, 'ERR_HTTP_HEADERS_SENT', 'Cannot set headers after they are sent to the client'); this._h.set(String(n).toLowerCase(), [n, v]); return this; }
    getHeader(n) { const e = this._h.get(String(n).toLowerCase()); return e ? e[1] : undefined; }
    getHeaders() { const o = Object.create(null); for (const [k, [, v]] of this._h) o[k] = v; return o; }
    getHeaderNames() { return [...this._h.keys()]; }
    hasHeader(n) { return this._h.has(String(n).toLowerCase()); }
    removeHeader(n) { this._h.delete(String(n).toLowerCase()); }
    appendHeader(n, v) { const e = this.getHeader(n); this.setHeader(n, e === undefined ? v : [].concat(e, v)); return this; }
    writeHead(code, msg, headers) {
      if (typeof msg !== 'string') { headers = msg; msg = undefined; }
      if (this._hdr) throw N.nodeError(Error, 'ERR_HTTP_HEADERS_SENT', 'Cannot write headers after they are sent to the client');
      this.statusCode = code; if (msg) this.statusMessage = msg;
      if (Array.isArray(headers)) for (let i = 0; i < headers.length; i += 2) this.setHeader(headers[i], headers[i + 1]);
      else if (headers) for (const k of Object.keys(headers)) this.setHeader(k, headers[k]);
      const len = this._clen === undefined ? null : this._clen;                     // only end() knows the length; otherwise chunked
      const lines = [`HTTP/1.1 ${this.statusCode} ${this.statusMessage || STATUS[this.statusCode] || 'unknown'}`];
      for (const [, [n, v]] of this._h) for (const x of [].concat(v)) lines.push(`${n}: ${x}`);
      if (this.sendDate && !this._h.has('date')) lines.push(`Date: ${httpDate()}`);
      if (!this._h.has('connection')) lines.push(this._keep ? 'Connection: keep-alive' : 'Connection: close');
      if (this._keep && this._server && !this._h.has('keep-alive')) lines.push('Keep-Alive: timeout=5');
      const noBody = this.statusCode === 204 || this.statusCode === 304 || (this.statusCode >= 100 && this.statusCode < 200);
      if (noBody || this._head) this._hasBody = false;
      if (!noBody && !this._h.has('content-length') && !this._h.has('transfer-encoding')) {
        if (len !== null) lines.push(`Content-Length: ${len}`); else { lines.push('Transfer-Encoding: chunked'); this._chunked = true; }
      }
      this._hdr = lines.join('\r\n') + '\r\n\r\n';                                  // Node's _header: what goes out first
      return this;
    }
    _implicitHeader() { this.writeHead(this.statusCode); }                          // through writeHead, which on-headers wraps
    flushHeaders() { if (!this._hdr) this._implicitHeader(); this._sendHead(); }
    _sendHead() { if (this._sent) return; this._sent = true; this.socket.write(this._hdr); }
    write(chunk, enc, cb) {
      if (typeof enc === 'function') { cb = enc; enc = undefined; }
      if (this.writableEnded) { const e = N.nodeError(Error, 'ERR_STREAM_WRITE_AFTER_END', 'write after end'); N.nextTick(() => this.emit('error', e)); return false; }
      if (!this._hdr) this._implicitHeader();
      this._sendHead();
      const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, enc);
      // Written in the same tick, chunks leave as one (Node corks the socket until the next tick).
      if (b.length && !this._head) { if (!this._out.length) N.nextTick(() => this._flush()); this._out.push(b); }
      if (cb) N.nextTick(cb);
      return true;
    }
    end(chunk, enc, cb) {
      if (typeof chunk === 'function') { cb = chunk; chunk = undefined; } else if (typeof enc === 'function') { cb = enc; enc = undefined; }
      if (this.writableEnded) { if (cb) N.nextTick(cb); return this; }
      const b = chunk === undefined || chunk === null ? null : Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, enc);
      if (!this._hdr) { this._clen = b ? b.length : 0; this._implicitHeader(); }
      this._sendHead();
      if (b && b.length && !this._head) this._out.push(b);
      this._flush();
      if (this._chunked) this.socket.write('0\r\n\r\n');
      this.writableEnded = this.finished = true;
      N.nextTick(() => { this.writableFinished = true; this.emit('finish'); this.emit('close'); if (cb) cb(); this.emit('_done'); });
      return this;
    }
    _flush() {
      if (!this._out.length) return;
      const b = Buffer.concat(this._out); this._out = [];
      this.socket.write(this._chunked ? Buffer.concat([Buffer.from(b.length.toString(16) + '\r\n'), b, Buffer.from('\r\n')]) : b);
    }
    setTimeout(ms, cb) { this.socket.setTimeout(ms, cb); return this; }
    get writable() { return !this.writableEnded; }
  }
  ServerResponse.prototype = Object.create(EE.prototype, Object.getOwnPropertyDescriptors(Response.prototype));
  delete ServerResponse.prototype.init;
  Object.defineProperty(ServerResponse.prototype, 'constructor', { value: ServerResponse, writable: true, configurable: true });
  Object.setPrototypeOf(ServerResponse, EE);
  // One connection: requests read one after the other (keep-alive), each answered before the next is parsed.
  const serve = (server, socket) => {
    let buf = Buffer.alloc(0), cur = null, busy = false, ended = false;
    const next = () => {
      if (busy) return;
      const end = buf.indexOf('\r\n\r\n');
      if (end < 0) return;
      const head = buf.subarray(0, end).toString('latin1').split('\r\n'); buf = buf.subarray(end + 4);
      const [method, url, ver] = head[0].split(' ');
      const req = new IncomingMessage(socket);
      req.method = method; req.url = url; req.httpVersion = (ver || 'HTTP/1.1').slice(5);
      [req.httpVersionMajor, req.httpVersionMinor] = req.httpVersion.split('.').map(Number);
      for (const l of head.slice(1)) {
        const k = l.indexOf(':'); if (k < 0) continue;
        const n = l.slice(0, k), v = l.slice(k + 1).trim(), lc = n.toLowerCase();
        req.rawHeaders.push(n, v);
        req.headers[lc] = lc in req.headers ? (lc === 'set-cookie' ? [].concat(req.headers[lc], v) : `${req.headers[lc]}, ${v}`) : (lc === 'set-cookie' ? [v] : v);
      }
      const conn = (req.headers.connection || '').toLowerCase();
      const keep = req.httpVersion === '1.1' ? conn !== 'close' : conn === 'keep-alive';
      const res = new ServerResponse(req, socket, keep);
      // An upgrade the server listens for: the socket is the listener's from here, with what followed the head.
      if (req.headers.upgrade && /upgrade/.test(conn) && server.listenerCount('upgrade')) {
        socket.removeListener('data', onData); socket.removeListener('end', onEnd); req.upgrade = true; req.complete = true; req.push(null);
        const head = Buffer.from(buf); buf = Buffer.alloc(0);
        server.emit('upgrade', req, socket, head);
        return;
      }
      busy = true;
      cur = { req, left: +(req.headers['content-length'] || 0), chunked: /chunked/i.test(req.headers['transfer-encoding'] || '') };
      res.once('_done', () => { busy = false; cur = null; if (!keep) socket.end(); else { next(); if (!busy && ended) socket.end(); } });
      server.emit('request', req, res);
      body();
    };
    const body = () => {
      if (!cur) return next();
      const { req } = cur;
      if (cur.chunked) {
        for (;;) {
          const e = buf.indexOf('\r\n'); if (e < 0) return;
          const n = parseInt(buf.subarray(0, e).toString('latin1'), 16);
          if (n === 0) { const t = buf.indexOf('\r\n', e + 2); if (t < 0) return; buf = buf.subarray(t + 2); break; }
          if (buf.length < e + 2 + n + 2) return;
          req.push(Buffer.from(buf.subarray(e + 2, e + 2 + n))); buf = buf.subarray(e + 2 + n + 2);
        }
      } else if (cur.left) {
        const n = Math.min(cur.left, buf.length); if (n) { req.push(Buffer.from(buf.subarray(0, n))); buf = buf.subarray(n); cur.left -= n; }
        if (cur.left) return;
      }
      if (!req.complete) { req.complete = true; req.push(null); }
    };
    const onData = (d) => { buf = Buffer.concat([buf, d]); if (cur && !cur.req.complete) body(); else next(); };
    socket.on('data', onData);
    const onEnd = () => { ended = true; if (!busy) socket.end(); };
    socket.on('end', onEnd);       // half open, as Node's: the answers first, then the end
    socket.on('error', (e) => server.emit('clientError', e, socket));
  };
  class HttpServer extends Server {
    constructor(opts, handler) {
      if (typeof opts === 'function') { handler = opts; opts = {}; }
      super({ allowHalfOpen: true, ...opts });
      this.timeout = 0; this.keepAliveTimeout = 5000; this.headersTimeout = 60000; this.requestTimeout = 300000; this.maxHeadersCount = null;
      if (handler) this.on('request', handler);
      this.on('connection', (s) => serve(this, s));
      this.on('clientError', (e, s) => { if (this.listenerCount('clientError') <= 1) s.destroy(); });
    }
    setTimeout(ms, cb) { this.timeout = ms; if (cb) this.on('timeout', cb); return this; }
    closeAllConnections() { for (const s of this._conns) s.destroy(); }
    closeIdleConnections() {}
  }
  Object.assign(httpMod, { Server: HttpServer, createServer: (o, h) => new HttpServer(o, h), ServerResponse, IncomingMessage: httpMod.IncomingMessage });
  // ---- http.request to the loopback: over a Socket, the response parsed here ---------------------------
  const CR = httpMod.ClientRequest, viaFetch = CR.prototype._send;
  CR.prototype._send = function () {
    if (this.protocol !== 'http:' || !loopback(this.host)) return viaFetch.call(this);
    const s = this.socket = new Socket().connect(+this.port, '127.0.0.1');
    const body = this._body.length ? Buffer.concat(this._body) : null, h = this.getHeaders();
    const lines = [`${this.method} ${this.path} HTTP/1.1`];
    if (!('host' in h)) lines.push(`Host: ${this.host}${+this.port === 80 ? '' : ':' + this.port}`);
    for (const k of Object.keys(h)) for (const v of [].concat(h[k])) lines.push(`${this._names[k] || k}: ${v}`);
    if (body && !('content-length' in h) && !('transfer-encoding' in h)) lines.push(`Content-Length: ${body.length}`);
    if (!('connection' in h)) lines.push('Connection: close');
    s.on('error', (e) => this.emit('error', e));
    s.write(lines.join('\r\n') + '\r\n\r\n'); if (body) s.write(body);
    let buf = Buffer.alloc(0), m = null, left = -1, chunked = false;
    const done = () => { if (!m.complete) { m.complete = true; m.push(null); s.end(); } };
    const pump = () => {
      if (!m) {
        const e = buf.indexOf('\r\n\r\n'); if (e < 0) return;
        const head = buf.subarray(0, e).toString('latin1').split('\r\n'); buf = buf.subarray(e + 4);
        const [, code, ...msg] = head[0].split(' ');
        m = this.res = new httpMod.IncomingMessage(s);
        m.statusCode = +code; m.statusMessage = msg.join(' ');
        for (const l of head.slice(1)) {
          const k = l.indexOf(':'); if (k < 0) continue;
          const n = l.slice(0, k), v = l.slice(k + 1).trim(), lc = n.toLowerCase();
          m.rawHeaders.push(n, v);
          m.headers[lc] = lc in m.headers ? (lc === 'set-cookie' ? [].concat(m.headers[lc], v) : `${m.headers[lc]}, ${v}`) : (lc === 'set-cookie' ? [v] : v);
        }
        chunked = /chunked/i.test(m.headers['transfer-encoding'] || '');
        left = this.method === 'HEAD' || m.statusCode === 204 || m.statusCode === 304 ? 0 : 'content-length' in m.headers ? +m.headers['content-length'] : -1;
        if (m.statusCode === 101) {                                     // switched: the socket and what followed are the caller's
          s.removeListener('data', onData); s.removeListener('end', onEnd);
          m.upgrade = true; m.complete = true; m.push(null);
          const head = Buffer.from(buf); buf = Buffer.alloc(0);
          if (this.listenerCount('upgrade')) this.emit('upgrade', m, s, head); else s.destroy();
          return;
        }
        this.emit('response', m);
      }
      if (chunked) {
        for (;;) {
          const e = buf.indexOf('\r\n'); if (e < 0) return;
          const n = parseInt(buf.subarray(0, e).toString('latin1'), 16);
          if (n === 0) { done(); return; }
          if (buf.length < e + 2 + n + 2) return;
          m.push(Buffer.from(buf.subarray(e + 2, e + 2 + n))); buf = buf.subarray(e + 4 + n);
        }
      }
      if (left < 0) { if (buf.length) m.push(Buffer.from(buf)); buf = Buffer.alloc(0); return; }   // to the end of the connection
      const n = Math.min(left, buf.length); if (n) { m.push(Buffer.from(buf.subarray(0, n))); buf = buf.subarray(n); left -= n; }
      if (!left) done();
    };
    const onData = (d) => { buf = Buffer.concat([buf, d]); pump(); };
    const onEnd = () => { if (m) done(); else this.emit('error', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })); };
    s.on('data', onData); s.on('end', onEnd);
  };
}
