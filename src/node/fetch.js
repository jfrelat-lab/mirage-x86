// fetch.js — node's global fetch, Headers, Request and Response, over the HLE node's own http and https:
// a server of the machine's at localhost by its sockets (src/node/net.js), anything else by the kernel's
// fetch (src/node/http.js's N.fetch), which reaches only what src/oasis-hosts.js lets a guest reach -- so
// elsewhere fetch fails as node's does with no route, a TypeError "fetch failed" whose cause says why.
// What undici does that a program sees is kept: the headers it sends, redirects followed (20 at most,
// 303 and a POST's 301/302 becoming GETs), gzip and deflate undone, a body read once, Headers' sorted
// and lower-cased names with Set-Cookie kept apart. Where the page's worker has ReadableStream (a
// browser's), bodies are its streams; node's own vm context has none, so a small one is defined here.
// A part of the HLE node (src/node/kernel.js).
export function fetchPart(N) {
  const G = N.global, Buffer = N.Buffer;
  const enc = (s) => N.utf8Encode(String(s)), dec = (b) => N.utf8Decode(b, 0, b.length);
  const typeError = (msg, cause) => { const e = new TypeError(msg); if (cause !== undefined) e.cause = cause; return e; };

  // ---- ReadableStream, where the context has none --------------------------------------------------
  if (typeof G.ReadableStream !== 'function') {
    class ReadableStreamDefaultReader {
      constructor(s) { if (s._reader) throw typeError('ReadableStream is locked'); this._s = s; s._reader = this; this.closed = s._closed; }
      read() { return this._s._read(); }
      cancel(r) { return this._s.cancel(r); }
      releaseLock() { if (this._s) { this._s._reader = null; this._s = null; } }
    }
    class ReadableStream {
      constructor(src = {}) {
        this._q = []; this._wait = []; this._state = 'readable'; this._err = undefined; this._reader = null; this._src = src; this._pulling = false;
        let closed; this._closed = new Promise((r) => { closed = r; }); this._closeP = closed;
        const s = this;
        this._ctl = {
          enqueue(c) { if (s._state !== 'readable') throw typeError('Invalid state: Controller is already closed'); const w = s._wait.shift(); if (w) w.res({ value: c, done: false }); else s._q.push(c); },
          close() { if (s._state !== 'readable') return; s._state = 'closing'; s._flush(); },
          error(e) { if (s._state === 'errored' || s._state === 'closed') return; s._state = 'errored'; s._err = e; s._q.length = 0; for (const w of s._wait.splice(0)) w.rej(e); },
          get desiredSize() { return s._q.length ? 0 : 1; },
        };
        Promise.resolve().then(() => src.start && src.start(this._ctl)).then(() => this._pull(), (e) => this._ctl.error(e));
      }
      get locked() { return !!this._reader; }
      _flush() { if (this._state === 'closing' && !this._q.length) { this._state = 'closed'; for (const w of this._wait.splice(0)) w.res({ value: undefined, done: true }); this._closeP(); } }
      _pull() {
        if (this._state !== 'readable' || !this._src.pull || (this._q.length && !this._wait.length)) return;
        if (this._pulling) { this._again = true; return; }   // pulled again once this pull settles, as the spec's pullAgain
        this._pulling = true; this._again = false;
        Promise.resolve().then(() => this._src.pull(this._ctl)).then(() => { this._pulling = false; if (this._again) this._pull(); }, (e) => this._ctl.error(e));
      }
      _read() {
        if (this._q.length) { const value = this._q.shift(); this._flush(); this._pull(); return Promise.resolve({ value, done: false }); }
        if (this._state === 'closed' || this._state === 'closing') { this._flush(); return Promise.resolve({ value: undefined, done: true }); }
        if (this._state === 'errored') return Promise.reject(this._err);
        const p = new Promise((res, rej) => this._wait.push({ res, rej })); this._pull(); return p;
      }
      getReader() { return new ReadableStreamDefaultReader(this); }
      cancel(r) { if (this._state === 'closed' || this._state === 'errored') return Promise.resolve(); this._state = 'closed'; this._q.length = 0; for (const w of this._wait.splice(0)) w.res({ value: undefined, done: true }); this._closeP(); return Promise.resolve(this._src.cancel && this._src.cancel(r)).then(() => {}); }
      tee() {
        const rd = this.getReader(), a = [], ctls = [];
        const pump = () => rd.read().then(({ value, done }) => { for (const c of ctls) { try { done ? c.close() : c.enqueue(value); } catch { /* cancelled */ } } if (!done) return pump(); }, (e) => { for (const c of ctls) c.error(e); });
        for (let i = 0; i < 2; i++) a.push(new ReadableStream({ start: (c) => { ctls.push(c); if (ctls.length === 2) pump(); } }));
        return a;
      }
      async *[Symbol.asyncIterator]() { const rd = this.getReader(); try { for (;;) { const { value, done } = await rd.read(); if (done) return; yield value; } } finally { rd.releaseLock(); } }
      values() { return this[Symbol.asyncIterator](); }
      static from(it) { const i = (it[Symbol.asyncIterator] || it[Symbol.iterator]).call(it); return new ReadableStream({ async pull(c) { const { value, done } = await i.next(); if (done) c.close(); else c.enqueue(value); } }); }
    }
    G.ReadableStream = ReadableStream; G.ReadableStreamDefaultReader = ReadableStreamDefaultReader;
  }
  const RS = G.ReadableStream;
  const isStream = (x) => x && typeof x.getReader === 'function';
  // An async iterable as a stream (Astro's dev server answers with one): ReadableStream.from where the
  // context has it, a pulling stream where it has not (a browser's may lack it)
  const fromIterable = (it) => { if (typeof RS.from === 'function') return RS.from(it); let i; return new RS({ async pull(c) { i ??= it[Symbol.asyncIterator](); const { value, done } = await i.next(); if (done) c.close(); else c.enqueue(value); }, async cancel(r) { if (i && i.return) await i.return(r); } }); };
  const fromBytes = (b) => new RS({ start(c) { if (b.length) c.enqueue(b); c.close(); } });
  const readAll = async (s) => {
    const rd = s.getReader(), parts = []; let n = 0;
    for (;;) { const { value, done } = await rd.read(); if (done) break; const u = value instanceof Uint8Array ? value : new Uint8Array(value); parts.push(u); n += u.length; }
    const out = new Uint8Array(n); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out;
  };

  // ---- Headers -----------------------------------------------------------------------------------
  const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
  const norm = (v) => String(v).replace(/^[\t\n\r ]+|[\t\n\r ]+$/g, '');
  class Headers {
    constructor(init) {
      Object.defineProperty(this, '_m', { value: new Map() });             // lower-cased name -> [values]
      if (init == null) return;
      if (init instanceof Headers) { for (const [k, v] of init._m) this._m.set(k, v.slice()); return; }
      if (typeof init[Symbol.iterator] === 'function') { for (const p of init) { const a = [...p]; if (a.length !== 2) throw typeError('Headers constructor: expected name/value pair to be length 2, found ' + a.length + '.'); this.append(a[0], a[1]); } return; }
      if (typeof init === 'object') { for (const k of Object.keys(init)) this.append(k, init[k]); return; }
      throw typeError("Failed to construct 'Headers': The provided value is not of type '(record<ByteString, ByteString> or sequence<sequence<ByteString>>)'.");
    }
    _name(n) { n = String(n); if (!TOKEN.test(n)) throw typeError(`Headers.append: "${n}" is an invalid header name.`); return n.toLowerCase(); }
    append(n, v) { const k = this._name(n); const l = this._m.get(k); if (l) l.push(norm(v)); else this._m.set(k, [norm(v)]); }
    set(n, v) { this._m.set(this._name(n), [norm(v)]); }
    get(n) { const l = this._m.get(String(n).toLowerCase()); return l ? l.join(', ') : null; }
    has(n) { return this._m.has(String(n).toLowerCase()); }
    delete(n) { this._m.delete(String(n).toLowerCase()); }
    getSetCookie() { return (this._m.get('set-cookie') || []).slice(); }
    *entries() { for (const k of [...this._m.keys()].sort()) { if (k === 'set-cookie') for (const v of this._m.get(k)) yield [k, v]; else yield [k, this._m.get(k).join(', ')]; } }
    *keys() { for (const [k] of this.entries()) yield k; }
    *values() { for (const [, v] of this.entries()) yield v; }
    [Symbol.iterator]() { return this.entries(); }
    forEach(f, self) { for (const [k, v] of this.entries()) f.call(self, v, k, this); }
    get [Symbol.toStringTag]() { return 'Headers'; }
    [N.inspect.custom]() { const o = {}; for (const [k, v] of this.entries()) o[k] = k in o ? [].concat(o[k], v) : v; return `Headers ${N.inspect(o)}`; }
  }

  // ---- bodies --------------------------------------------------------------------------------------
  /** A body as given -> { bytes } or { stream }, and the Content-Type it implies (or null). */
  const extract = (body) => {
    if (body == null) return [null, null];
    if (typeof body === 'string') return [{ bytes: enc(body) }, 'text/plain;charset=UTF-8'];
    if (body instanceof G.URLSearchParams) return [{ bytes: enc(String(body)) }, 'application/x-www-form-urlencoded;charset=UTF-8'];
    if (body instanceof ArrayBuffer || (typeof SharedArrayBuffer === 'function' && body instanceof SharedArrayBuffer)) return [{ bytes: new Uint8Array(body.slice(0)) }, null];
    if (ArrayBuffer.isView(body)) return [{ bytes: new Uint8Array(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)) }, null];
    if (typeof G.Blob === 'function' && body instanceof G.Blob) return [{ blob: body }, body.type || null];
    if (isStream(body)) return [{ stream: body }, null];
    if (typeof body[Symbol.asyncIterator] === 'function') return [{ stream: fromIterable(body) }, null];
    return [{ bytes: enc(String(body)) }, 'text/plain;charset=UTF-8'];
  };
  const BODY = Symbol('body');
  class Body {
    get body() { const b = this[BODY]; if (!b) return null; if (!b.stream) { b.stream = b.bytes ? fromBytes(b.bytes) : fromBytes(new Uint8Array(0)); } return b.stream; }
    get bodyUsed() { return !!(this[BODY] && this[BODY].used); }
    async _bytes() {
      const b = this[BODY];
      if (!b) return new Uint8Array(0);
      if (b.used || (b.stream && b.stream.locked)) throw typeError('Body is unusable: Body has already been read');
      b.used = true;
      if (b.stream) return readAll(b.stream);
      if (b.blob) return new Uint8Array(await b.blob.arrayBuffer());
      return b.bytes;
    }
    async arrayBuffer() { const u = await this._bytes(); return u.buffer.byteLength === u.length ? u.buffer : u.slice().buffer; }
    async bytes() { const u = await this._bytes(); return new Uint8Array(u); }
    async text() { return dec(await this._bytes()); }
    async json() { return JSON.parse(dec(await this._bytes())); }
    async blob() { const u = await this._bytes(); if (typeof G.Blob !== 'function') throw typeError('Blob is not available'); return new G.Blob([u], { type: (this.headers && this.headers.get('content-type')) || '' }); }
    async formData() {
      const ct = (this.headers && this.headers.get('content-type')) || '';
      if (/^application\/x-www-form-urlencoded/i.test(ct) && typeof G.FormData === 'function') { const f = new G.FormData(); for (const [k, v] of new G.URLSearchParams(await this.text())) f.append(k, v); return f; }
      throw typeError('Response.formData: MIRAGE reads only an urlencoded body as form data');
    }
  }
  const cloneBody = (o) => {
    const b = o[BODY]; if (!b) return null;
    if (b.used || (b.stream && b.stream.locked)) throw typeError('Response.clone: Body has already been consumed.');
    if (b.stream) { const [x, y] = b.stream.tee(); b.stream = x; return { stream: y }; }
    return { ...b };
  };

  // ---- Request -------------------------------------------------------------------------------------
  const METHODS = new Set(['DELETE', 'GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH']);
  const parseURL = (u) => { try { return new G.URL(String(u)); } catch (e) { throw typeError(`Failed to parse URL from ${u}`, e); } };
  class Request extends Body {
    constructor(input, init = {}) {
      super();
      const from = input instanceof Request ? input : null;
      this.url = from ? from.url : parseURL(input).href;
      let m = init.method !== undefined ? String(init.method) : from ? from.method : 'GET';
      if (METHODS.has(m.toUpperCase())) m = m.toUpperCase();
      this.method = m;
      this.headers = new Headers(init.headers !== undefined ? init.headers : from ? from.headers : undefined);
      this.redirect = init.redirect || (from ? from.redirect : 'follow');
      this.signal = init.signal || (from ? from.signal : null) || new G.AbortController().signal;
      this.keepalive = !!init.keepalive; this.cache = init.cache || 'default'; this.credentials = init.credentials || 'same-origin'; this.mode = init.mode || 'cors';
      this.referrer = 'about:client'; this.integrity = init.integrity || ''; this.destination = '';
      let body = init.body !== undefined ? init.body : undefined;
      if (body != null && (m === 'GET' || m === 'HEAD')) throw typeError('Request with GET/HEAD method cannot have body.');
      if (body !== undefined) {
        const [b, ct] = extract(body);
        if (b && b.stream && init.duplex !== 'half') throw typeError('RequestInit: duplex option is required when sending a body.');
        this[BODY] = b; if (ct && !this.headers.has('content-type')) this.headers.set('content-type', ct);
      } else if (from) this[BODY] = cloneBody(from);
      else this[BODY] = null;
      this.duplex = init.duplex || 'half';
    }
    clone() { const r = new Request(this); return r; }
    get [Symbol.toStringTag]() { return 'Request'; }
  }

  // ---- Response ------------------------------------------------------------------------------------
  const NULL_BODY = new Set([101, 103, 204, 205, 304]);
  class Response extends Body {
    constructor(body = null, init = {}) {
      super();
      const status = init.status === undefined ? 200 : init.status;
      if (!Number.isInteger(status) || status < 200 || status > 599) throw new RangeError(`init["status"] must be in the range of 200 to 599, inclusive.`);
      if (body != null && NULL_BODY.has(status)) throw typeError('Response constructor: Invalid response status code ' + status);
      this.status = status; this.statusText = init.statusText === undefined ? '' : String(init.statusText);
      this.headers = new Headers(init.headers);
      const [b, ct] = extract(body);
      this[BODY] = b; if (ct && !this.headers.has('content-type')) this.headers.set('content-type', ct);
      this.type = 'default'; this.url = ''; this.redirected = false;
    }
    get ok() { return this.status >= 200 && this.status <= 299; }
    clone() { const r = Object.create(Response.prototype); Object.assign(r, { status: this.status, statusText: this.statusText, headers: new Headers(this.headers), type: this.type, url: this.url, redirected: this.redirected }); r[BODY] = cloneBody(this); return r; }
    static json(data, init = {}) { const h = new Headers(init.headers); if (!h.has('content-type')) h.set('content-type', 'application/json'); return new Response(JSON.stringify(data), { ...init, headers: h }); }
    static error() { const r = new Response(null, { status: 200 }); r.status = 0; r.type = 'error'; return r; }
    static redirect(url, status = 302) { if (![301, 302, 303, 307, 308].includes(status)) throw new RangeError(`Invalid status code ${status}`); const r = new Response(null, { status, headers: { location: parseURL(url).href } }); return r; }
    get [Symbol.toStringTag]() { return 'Response'; }
  }

  // ---- fetch ---------------------------------------------------------------------------------------
  const abortError = (signal) => signal.reason !== undefined ? signal.reason : Object.assign(new Error('This operation was aborted'), { name: 'AbortError', code: 20 });
  const once = (req, body, signal) => new Promise((resolve, reject) => {
    const u = new G.URL(req.url);
    if (u.protocol === 'data:') {
      const i = u.href.indexOf(','), meta = u.href.slice(5, i), data = decodeURIComponent(u.href.slice(i + 1));
      const bytes = /;base64$/i.test(meta) ? Buffer.from(data, 'base64') : Buffer.from(data, 'latin1');
      const r = new Response(new Uint8Array(bytes), { headers: { 'content-type': meta.replace(/;base64$/i, '') || 'text/plain;charset=US-ASCII' } });
      r.url = req.url; r.type = 'basic'; resolve(r); return;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') { reject(typeError('fetch failed', new Error('not implemented... yet...'))); return; }
    const h = {};
    for (const [k, v] of req.headers) h[k] = k in h ? [].concat(h[k], v) : v;
    for (const [k, v] of [['accept', '*/*'], ['accept-language', '*'], ['sec-fetch-mode', 'cors'], ['user-agent', 'node'], ['accept-encoding', 'gzip, deflate']]) if (!(k in h)) h[k] = v;
    if (body) h['content-length'] = String(body.length);
    else if (req.method === 'POST' || req.method === 'PUT') h['content-length'] = '0';
    const mod = N.builtins[u.protocol === 'https:' ? 'https' : 'http'];
    const cr = mod.request(u, { method: req.method, headers: h });
    let settled = false;
    const onAbort = () => { cr.destroy(); if (!settled) { settled = true; reject(abortError(signal)); } };
    if (signal) { if (signal.aborted) { onAbort(); return; } signal.addEventListener('abort', onAbort, { once: true }); }
    cr.on('error', (e) => { if (settled) return; settled = true; reject(typeError('fetch failed', e)); });
    cr.on('response', (m) => {
      if (settled) { m.resume(); return; }
      settled = true;
      const headers = new Headers();
      for (let i = 0; i < m.rawHeaders.length; i += 2) headers.append(m.rawHeaders[i], m.rawHeaders[i + 1]);
      let src = m;
      const ce = (headers.get('content-encoding') || '').toLowerCase().trim();
      if (req.method !== 'HEAD' && !NULL_BODY.has(m.statusCode)) {
        const z = N.builtins.zlib;
        if (ce === 'gzip' || ce === 'x-gzip') src = m.pipe(z.createGunzip());
        else if (ce === 'deflate') src = m.pipe((m.headers['content-encoding'] && z.createUnzip) ? z.createUnzip() : z.createInflate());
      }
      const stream = new RS({
        start(c) {
          src.on('data', (b) => { try { c.enqueue(new Uint8Array(b.buffer, b.byteOffset, b.length).slice()); } catch { /* cancelled */ } });
          src.on('end', () => { try { c.close(); } catch { /* cancelled */ } if (signal) signal.removeEventListener('abort', onAbort); });
          src.on('error', (e) => c.error(typeError('terminated', e)));
          if (signal) signal.addEventListener('abort', () => c.error(abortError(signal)), { once: true });
        },
        cancel() { m.destroy(); },
      });
      const r = Object.create(Response.prototype);
      Object.assign(r, { status: m.statusCode, statusText: m.statusMessage || '', headers, type: 'basic', url: req.url, redirected: false });
      r[BODY] = req.method === 'HEAD' || NULL_BODY.has(m.statusCode) ? null : { stream };
      resolve(r);
    });
    cr.end(body ? Buffer.from(body) : undefined);
  });

  async function fetch(input, init = undefined) {
    let req;
    try { req = new Request(input, init || {}); } catch (e) { throw e; }
    const signal = init && init.signal ? init.signal : input instanceof Request ? input.signal : null;
    if (signal && signal.aborted) throw abortError(signal);
    let body = req[BODY] ? await req._bytes() : null;
    let url = req.url, method = req.method, headers = req.headers;
    for (let hops = 0; ; hops++) {
      const r = await once({ url, method, headers }, body, signal);
      if (hops && r.url) r.redirected = true;
      if (![301, 302, 303, 307, 308].includes(r.status) || !r.headers.has('location') || req.redirect === 'manual') return r;
      if (req.redirect === 'error') throw typeError('fetch failed', new Error('unexpected redirect'));
      if (hops >= 20) throw typeError('fetch failed', new Error('redirect count exceeded'));
      if (r[BODY] && r[BODY].stream) r[BODY].stream.cancel();
      url = new G.URL(r.headers.get('location'), url).href;
      if (r.status === 303 ? method !== 'HEAD' : (r.status === 301 || r.status === 302) && method === 'POST') {
        method = 'GET'; body = null; headers = new Headers(headers);
        for (const k of ['content-type', 'content-length', 'content-encoding', 'content-language', 'content-location']) headers.delete(k);
      }
    }
  }
  Object.defineProperty(fetch, 'name', { value: 'fetch' });
  Object.assign(G, { fetch, Headers, Request, Response });
}
