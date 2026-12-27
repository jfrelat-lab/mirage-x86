// zlib.js — node's zlib: deflate and inflate (raw, zlib's wrapper, gzip's), their Sync, callback and stream
// forms, crc32, the constants; in JavaScript, in the guest's realm (a page's Worker has no zlib of its own
// that answers synchronously). A part of the HLE node (src/node/kernel.js).
//
// inflate is RFC 1951 decoded block by block, resumable: given part of a stream it gives what the blocks it
// has whole make, and takes up the rest when more comes (minizlib, under npm's tar, writes a tarball chunk
// by chunk). deflate is LZ77 on hash chains (lazy matching from level 4) and each block's cheapest of
// stored, fixed and dynamic Huffman codes: what it makes is a valid stream that zlib inflates, not zlib's
// own bytes. Brotli's classes are here too, their engines src/node/brotli.js's; zstd is not here.
export function zlib(N) {
  const Buffer = N.Buffer, { crc32, adler32, LBASE, LEXT, DBASE, DEXT, ORDER, fixedLens, Deflater } = N.deflating;
  const C = {
    Z_NO_FLUSH: 0, Z_PARTIAL_FLUSH: 1, Z_SYNC_FLUSH: 2, Z_FULL_FLUSH: 3, Z_FINISH: 4, Z_BLOCK: 5, Z_OK: 0, Z_STREAM_END: 1, Z_NEED_DICT: 2, Z_ERRNO: -1, Z_STREAM_ERROR: -2,
    Z_DATA_ERROR: -3, Z_MEM_ERROR: -4, Z_BUF_ERROR: -5, Z_VERSION_ERROR: -6, Z_NO_COMPRESSION: 0, Z_BEST_SPEED: 1, Z_BEST_COMPRESSION: 9, Z_DEFAULT_COMPRESSION: -1,
    Z_FILTERED: 1, Z_HUFFMAN_ONLY: 2, Z_RLE: 3, Z_FIXED: 4, Z_DEFAULT_STRATEGY: 0, ZLIB_VERNUM: 4897, DEFLATE: 1, INFLATE: 2, GZIP: 3, GUNZIP: 4, DEFLATERAW: 5, INFLATERAW: 6,
    UNZIP: 7, BROTLI_DECODE: 8, BROTLI_ENCODE: 9, ZSTD_DECOMPRESS: 11, ZSTD_COMPRESS: 10, Z_MIN_WINDOWBITS: 8, Z_MAX_WINDOWBITS: 15, Z_DEFAULT_WINDOWBITS: 15, Z_MIN_CHUNK: 64,
    Z_MAX_CHUNK: Infinity, Z_DEFAULT_CHUNK: 16384, Z_MIN_MEMLEVEL: 1, Z_MAX_MEMLEVEL: 9, Z_DEFAULT_MEMLEVEL: 8, Z_MIN_LEVEL: -1, Z_MAX_LEVEL: 9, Z_DEFAULT_LEVEL: -1,
    BROTLI_OPERATION_PROCESS: 0, BROTLI_OPERATION_FLUSH: 1, BROTLI_OPERATION_FINISH: 2, BROTLI_OPERATION_EMIT_METADATA: 3, BROTLI_PARAM_MODE: 0, BROTLI_MODE_GENERIC: 0,
    BROTLI_MODE_TEXT: 1, BROTLI_MODE_FONT: 2, BROTLI_DEFAULT_MODE: 0, BROTLI_PARAM_QUALITY: 1, BROTLI_MIN_QUALITY: 0, BROTLI_MAX_QUALITY: 11, BROTLI_DEFAULT_QUALITY: 11,
    BROTLI_PARAM_LGWIN: 2, BROTLI_MIN_WINDOW_BITS: 10, BROTLI_MAX_WINDOW_BITS: 24, BROTLI_LARGE_MAX_WINDOW_BITS: 30, BROTLI_DEFAULT_WINDOW: 22, BROTLI_PARAM_LGBLOCK: 3,
    BROTLI_MIN_INPUT_BLOCK_BITS: 16, BROTLI_MAX_INPUT_BLOCK_BITS: 24, BROTLI_PARAM_DISABLE_LITERAL_CONTEXT_MODELING: 4, BROTLI_PARAM_SIZE_HINT: 5, BROTLI_PARAM_LARGE_WINDOW: 6,
    BROTLI_PARAM_NPOSTFIX: 7, BROTLI_PARAM_NDIRECT: 8, BROTLI_DECODER_RESULT_ERROR: 0, BROTLI_DECODER_RESULT_SUCCESS: 1, BROTLI_DECODER_RESULT_NEEDS_MORE_INPUT: 2,
    BROTLI_DECODER_RESULT_NEEDS_MORE_OUTPUT: 3, BROTLI_DECODER_PARAM_DISABLE_RING_BUFFER_REALLOCATION: 0, BROTLI_DECODER_PARAM_LARGE_WINDOW: 1, BROTLI_DECODER_NO_ERROR: 0,
    BROTLI_DECODER_SUCCESS: 1, BROTLI_DECODER_NEEDS_MORE_INPUT: 2, BROTLI_DECODER_NEEDS_MORE_OUTPUT: 3, ZSTD_e_continue: 0, ZSTD_e_flush: 1, ZSTD_e_end: 2, ZSTD_CLEVEL_DEFAULT: 3,
  };
  const codes = { Z_OK: 0, Z_STREAM_END: 1, Z_NEED_DICT: 2, Z_ERRNO: -1, Z_STREAM_ERROR: -2, Z_DATA_ERROR: -3, Z_MEM_ERROR: -4, Z_BUF_ERROR: -5, Z_VERSION_ERROR: -6 };
  for (const [k, v] of Object.entries({ ...codes })) codes[v] = k;

  // ---- errors -------------------------------------------------------------------------------------
  const zerr = (msg, code = 'Z_DATA_ERROR') => { const e = new Error(msg); e.errno = C[code]; e.code = code; return e; };
  class NeedMore { }
  const NEED = new NeedMore();

  // ---- Huffman tables -----------------------------------------------------------------------------
  // A table indexed by the next `bits` bits (LSB first): (symbol << 4) | length, 0 where no code is.
  // Lengths that over-subscribe, or leave codes unused where more than one length is used, are refused.
  const table = (lens, n, what, loose = false) => {
    const count = new Uint16Array(16); let max = 0;
    for (let i = 0; i < n; i++) { count[lens[i]]++; if (lens[i] > max) max = lens[i]; }
    count[0] = 0;
    let left = 1;
    for (let b = 1; b < 16; b++) { left <<= 1; left -= count[b]; if (left < 0) throw zerr(what); }
    if (left > 0 && !loose && (what === 'invalid code lengths set' || max > 1)) throw zerr(what);   // zlib's inflate_table: an incomplete set only for one code
    if (!max) return { t: new Uint32Array(2), bits: 1 };
    const next = new Uint16Array(16);
    for (let b = 1, code = 0; b < 16; b++) { code = (code + count[b - 1]) << 1; next[b] = code; }
    const size = 1 << max, t = new Uint32Array(size);
    for (let s = 0; s < n; s++) {
      const l = lens[s]; if (!l) continue;
      const c = next[l]++; let r = 0;
      for (let k = 0; k < l; k++) r |= ((c >> k) & 1) << (l - 1 - k);
      for (let j = r; j < size; j += 1 << l) t[j] = (s << 4) | l;
    }
    return { t, bits: max };
  };
  let FIXED = null;
  const fixed = () => FIXED || (FIXED = { lit: table(fixedLens, 288, 'invalid literal/lengths set'), dist: table(new Uint8Array(30).fill(5), 30, 'invalid distances set', true) });

  // ---- inflate ------------------------------------------------------------------------------------
  // `wrap`: 0 raw, 1 zlib, 2 gzip, 3 either (unzip). push(bytes) takes input; run(finish) -> the bytes
  // made since, throwing zlib's error on bad data, and 'unexpected end of file' when finishing short.
  class Inflater {
    constructor(wrap, dictionary) {
      this.wrap = wrap; this.dict = dictionary || null;
      this.in = new Uint8Array(0); this.ip = 0; this.bb = 0; this.bc = 0;
      this.win = new Uint8Array(65536); this.wl = 0; this.emitted = 0;   // the history (32 KiB kept) and what came after it
      this.stage = wrap ? 'header' : 'blocks'; this.final = false; this.check = wrap === 2 ? 0 : 1; this.total = 0; this.members = 0;
      if (!wrap && this.dict) this.preset(this.dict);
    }
    preset(d) { this.room(d.length); this.win.set(d, this.wl); this.wl += d.length; this.emitted = this.wl; }
    push(b) { if (!b.length) return; const rest = this.in.subarray(this.ip); const n = new Uint8Array(rest.length + b.length); n.set(rest); n.set(b, rest.length); this.in = n; this.ip = 0; }
    room(n) { if (this.wl + n <= this.win.length) return; let size = this.win.length; while (size < this.wl + n) size *= 2; const w = new Uint8Array(size); w.set(this.win.subarray(0, this.wl)); this.win = w; }
    bits(n) { while (this.bc < n) { if (this.ip >= this.in.length) throw NEED; this.bb |= this.in[this.ip++] << this.bc; this.bc += 8; } const v = this.bb & ((1 << n) - 1); this.bb >>>= n; this.bc -= n; return v; }
    byte() { if (this.ip >= this.in.length) throw NEED; return this.in[this.ip++]; }
    // To a byte boundary: the bits of this byte dropped, the whole bytes read ahead (a code's lookahead) given back.
    byteAlign() { this.ip -= this.bc >> 3; this.bb = 0; this.bc = 0; }
    sym(h, bad) {
      while (this.bc < h.bits && this.ip < this.in.length) { this.bb |= this.in[this.ip++] << this.bc; this.bc += 8; }
      const e = h.t[this.bb & ((1 << h.bits) - 1)], l = e & 15;
      if (!e || l > this.bc) { if (this.bc < h.bits && this.ip >= this.in.length) throw NEED; throw zerr(bad); }
      this.bb >>>= l; this.bc -= l; return e >> 4;
    }
    mark() { return [this.ip, this.bb, this.bc, this.wl]; }
    back(m) { [this.ip, this.bb, this.bc, this.wl] = m; }
    header() {
      if (this.wrap === 3) this.wrap = this.in.length - this.ip >= 2 && this.in[this.ip] === 0x1f && this.in[this.ip + 1] === 0x8b ? 2 : this.in.length - this.ip >= 2 ? 1 : (() => { throw NEED; })();
      if (this.wrap === 1) {
        const cmf = this.byte(), flg = this.byte();
        if (((cmf << 8) | flg) % 31) throw zerr('incorrect header check');
        if ((cmf & 15) !== 8) throw zerr('unknown compression method');
        if ((cmf >> 4) > 7) throw zerr('invalid window size');
        if (flg & 0x20) {
          const id = ((this.byte() << 24) | (this.byte() << 16) | (this.byte() << 8) | this.byte()) >>> 0;
          if (!this.dict) throw zerr('Missing dictionary', 'Z_NEED_DICT');
          if (adler32(this.dict) !== id) throw zerr('Bad dictionary');
          this.preset(this.dict);
        }
        this.check = 1;
      } else {
        if (this.byte() !== 0x1f || this.byte() !== 0x8b) throw zerr('incorrect header check');
        if (this.byte() !== 8) throw zerr('unknown compression method');
        const flg = this.byte(); if (flg & 0xe0) throw zerr('unknown header flags set');
        for (let i = 0; i < 6; i++) this.byte();
        if (flg & 4) { const n = this.byte() | (this.byte() << 8); for (let i = 0; i < n; i++) this.byte(); }
        if (flg & 8) while (this.byte()) { /* the name */ }
        if (flg & 16) while (this.byte()) { /* the comment */ }
        if (flg & 2) { this.byte(); this.byte(); }
        this.check = 0; this.total = 0;
      }
    }
    block() {
      this.final = !!this.bits(1);
      const type = this.bits(2);
      if (type === 0) {
        this.byteAlign();
        const len = this.byte() | (this.byte() << 8), nlen = this.byte() | (this.byte() << 8);
        if ((len ^ 0xffff) !== nlen) throw zerr('invalid stored block lengths');
        if (this.in.length - this.ip < len) throw NEED;
        this.room(len); this.win.set(this.in.subarray(this.ip, this.ip + len), this.wl); this.wl += len; this.ip += len;
        return;
      }
      if (type === 3) throw zerr('invalid block type');
      let lit, dist;
      if (type === 1) ({ lit, dist } = fixed());
      else {
        const hlit = this.bits(5) + 257, hdist = this.bits(5) + 1, hclen = this.bits(4) + 4;
        if (hlit > 286 || hdist > 30) throw zerr('too many length or distance symbols');
        const cl = new Uint8Array(19);
        for (let i = 0; i < hclen; i++) cl[ORDER[i]] = this.bits(3);
        const clt = table(cl, 19, 'invalid code lengths set');
        const lens = new Uint8Array(hlit + hdist);
        for (let i = 0; i < hlit + hdist;) {
          const s = this.sym(clt, 'invalid code lengths set');
          if (s < 16) { lens[i++] = s; continue; }
          let v = 0, n;
          if (s === 16) { if (!i) throw zerr('invalid bit length repeat'); v = lens[i - 1]; n = 3 + this.bits(2); } else if (s === 17) n = 3 + this.bits(3); else n = 11 + this.bits(7);
          if (i + n > hlit + hdist) throw zerr('invalid bit length repeat');
          while (n--) lens[i++] = v;
        }
        if (!lens[256]) throw zerr('invalid code -- missing end-of-block');
        lit = table(lens.subarray(0, hlit), hlit, 'invalid literal/lengths set');
        dist = table(lens.subarray(hlit), hdist, 'invalid distances set');
      }
      for (;;) {
        const s = this.sym(lit, 'invalid literal/length code');
        if (s < 256) { if (this.wl >= this.win.length) this.room(1); this.win[this.wl++] = s; continue; }
        if (s === 256) return;
        if (s > 285) throw zerr('invalid literal/length code');
        const len = LBASE[s - 257] + this.bits(LEXT[s - 257]);
        const ds = this.sym(dist, 'invalid distance code');
        if (ds > 29) throw zerr('invalid distance code');
        const d = DBASE[ds] + this.bits(DEXT[ds]);
        if (d > this.wl) throw zerr('invalid distance too far back');
        this.room(len);
        const w = this.win; let at = this.wl;
        for (let i = 0; i < len; i++, at++) w[at] = w[at - d];
        this.wl = at;
      }
    }
    trailer() {
      this.byteAlign();
      if (this.wrap === 1) { const a = ((this.byte() << 24) | (this.byte() << 16) | (this.byte() << 8) | this.byte()) >>> 0; if (a !== this.check) throw zerr('incorrect data check'); }
      else if (this.wrap === 2) {
        const c = (this.byte() | (this.byte() << 8) | (this.byte() << 16) | (this.byte() << 24)) >>> 0, n = (this.byte() | (this.byte() << 8) | (this.byte() << 16) | (this.byte() << 24)) >>> 0;
        if (c !== this.check) throw zerr('incorrect data check');
        if (n !== (this.total >>> 0)) throw zerr('incorrect length check');
      }
    }
    // What the blocks made since the last call, the checksum taken over it; the history cut to 32 KiB.
    take() {
      const out = this.win.slice(this.emitted, this.wl);
      if (out.length) { if (this.wrap === 1) this.check = adler32(out, this.check); else if (this.wrap === 2) { this.check = crc32(out, this.check); this.total += out.length; } }
      if (this.wl > 32768) { this.win.copyWithin(0, this.wl - 32768, this.wl); this.wl = 32768; }
      this.emitted = this.wl;
      return out;
    }
    run(finish) {
      const outs = [];
      for (;;) {
        if (this.stage === 'done') break;
        const m = this.mark();
        try {
          if (this.stage === 'header') { this.header(); this.stage = 'blocks'; }
          else if (this.stage === 'blocks') { this.block(); outs.push(this.take()); if (this.final) this.stage = this.wrap ? 'trailer' : 'done'; }
          else if (this.stage === 'trailer') {
            this.trailer(); this.members++;
            this.stage = this.wrap === 2 && this.ip < this.in.length ? 'header' : 'done';
          }
        } catch (e) {
          if (e !== NEED) throw e;
          this.back(m);
          if (finish) throw zerr('unexpected end of file', 'Z_BUF_ERROR');
          break;
        }
      }
      return outs;
    }
  }

  // ---- the classes and functions Node's zlib has ------------------------------------------------
  const MODES = { Deflate: 1, Inflate: 2, Gzip: 3, Gunzip: 4, DeflateRaw: 5, InflateRaw: 6, Unzip: 7 };
  const toBytes = (b, name = 'buffer') => {
    if (typeof b === 'string') return Buffer.from(b);
    if (b instanceof ArrayBuffer) return new Uint8Array(b);
    if (ArrayBuffer.isView(b)) return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    throw N.invalidArg(name, 'of type string or an instance of Buffer, TypedArray, DataView, or ArrayBuffer', b);
  };
  const checkOpts = (o) => {
    const range = (k, lo, hi) => { const v = o[k]; if (v === undefined) return; if (typeof v !== 'number') throw N.invalidArg(`options.${k}`, 'of type number', v); if (!(v >= lo && v <= hi)) throw N.nodeError(RangeError, 'ERR_OUT_OF_RANGE', `The value of "options.${k}" is out of range. It must be >= ${lo} and <= ${hi}. Received ${v}`); };
    range('level', -1, 9); range('memLevel', 1, 9); range('strategy', 0, 4); range('windowBits', 0, 15); range('chunkSize', 64, Infinity);
  };
  class Handle { close() {} }
  class Zlib extends N.stream.Transform {
    constructor(opts, mode) {
      opts = opts || {};
      checkOpts(opts);
      super({ ...opts, writableHighWaterMark: opts.chunkSize || C.Z_DEFAULT_CHUNK, readableHighWaterMark: opts.chunkSize || C.Z_DEFAULT_CHUNK });
      this._mode = mode; this._opts = opts;
      this._finishFlushFlag = opts.finishFlush ?? C.Z_FINISH; this._defaultFlushFlag = opts.flush ?? C.Z_NO_FLUSH;
      this._defaultFullFlushFlag = C.Z_FULL_FLUSH;
      this.bytesWritten = 0; this._handle = new Handle(); this._closed = false; this._level = opts.level ?? -1; this._strategy = opts.strategy ?? 0;
      this._maxOutputLength = opts.maxOutputLength ?? N.bufferModule.kMaxLength;
      this._make();
    }
    _make() {
      const m = this._mode, dict = this._opts.dictionary ? toBytes(this._opts.dictionary, 'options.dictionary') : null;
      this._engine = m === 1 || m === 3 || m === 5 ? new Deflater(this._level, this._strategy, m === 1 ? 1 : m === 3 ? 2 : 0, dict) : new Inflater(m === 2 ? 1 : m === 4 ? 2 : m === 6 ? 0 : 3, dict);
    }
    get bytesRead() { return this.bytesWritten; }
    reset() { this._make(); }
    params(level, strategy, cb) { this._level = level; this._strategy = strategy; if (this._engine instanceof Deflater) { this._engine.level = level < 0 ? 6 : level; this._engine.strategy = strategy; } if (cb) N.nextTick(cb); }
    close(cb) { if (cb) N.nextTick(cb); if (!this._closed) { this._closed = true; this.destroy(); } }
    flush(kind, cb) {
      if (typeof kind === 'function' || kind === undefined) { cb = kind; kind = this._defaultFullFlushFlag; }
      if (this.writableEnded) { if (cb) N.nextTick(cb); return; }
      const chunk = Buffer.alloc(0); chunk._flushFlag = kind; this.write(chunk, cb);
    }
    // One chunk through the engine: its output, as Node's zlibBufferSync gives it (Buffer.concat of the
    // pieces -- minizlib patches Buffer.concat to have the pieces themselves).
    _processChunk(chunk, flushFlag, cb) {
      if (typeof cb === 'function') { try { const r = this._processChunk(chunk, flushFlag); N.nextTick(cb, null, r); } catch (e) { N.nextTick(cb, e); } return undefined; }
      const b = toBytes(chunk, 'chunk');
      this.bytesWritten += b.length;
      let outs;
      if (this._engine instanceof Deflater) outs = this._engine.write(b, flushFlag);
      else if (this._engine instanceof N.brotli.Encoder) outs = this._engine.encode(b, flushFlag === C.BROTLI_OPERATION_FINISH);
      else { this._engine.push(b); outs = this._engine.run(flushFlag === (this._mode === C.BROTLI_DECODE ? C.BROTLI_OPERATION_FINISH : C.Z_FINISH)).filter((o) => o.length); }
      const bufs = outs.map((o) => Buffer.from(o.buffer, o.byteOffset, o.byteLength));
      const total = bufs.reduce((a, o) => a + o.length, 0);
      if (total > this._maxOutputLength) throw N.nodeError(RangeError, 'ERR_BUFFER_TOO_LARGE', `Cannot create a Buffer larger than ${this._maxOutputLength} bytes`);
      return Buffer.concat(bufs, total);
    }
    _transform(chunk, enc, cb) {
      const flag = typeof chunk._flushFlag === 'number' ? chunk._flushFlag : this._defaultFlushFlag;
      let out; try { out = this._processChunk(typeof chunk === 'string' ? Buffer.from(chunk, enc) : chunk, flag); } catch (e) { cb(e); return; }
      cb(null, out.length ? out : undefined);
    }
    _flush(cb) {
      let out; try { out = this._processChunk(Buffer.alloc(0), this._finishFlushFlag); } catch (e) { cb(e); return; }
      cb(null, out.length ? out : undefined);
    }
  }
  const classes = {};
  for (const [name, mode] of Object.entries(MODES)) {
    classes[name] = { [name]: class extends Zlib { constructor(opts) { super(opts, mode); } } }[name];
  }
  // Brotli: its flush operations in place of zlib's, its parameters checked as Node checks them (an
  // encoder's 0-8, a decoder's 0-1; numbers), its engines src/node/brotli.js's.
  class Brotli extends Zlib {
    constructor(opts, mode) {
      opts = opts || {};
      const range = (k, hi) => { const v = opts[k]; if (v !== undefined && !(v >= 0 && v <= hi)) throw N.nodeError(RangeError, 'ERR_OUT_OF_RANGE', `The value of "options.${k}" is out of range. It must be >= 0 and <= ${hi}. Received ${v}`); };
      range('flush', 3); range('finishFlush', 3);
      if (opts.params !== undefined && opts.params !== null) {
        for (const [k, v] of Object.entries(opts.params)) {
          if (!(/^\d+$/.test(k) && +k <= 8)) throw N.nodeError(RangeError, 'ERR_BROTLI_INVALID_PARAM', `${k} is not a valid Brotli parameter`);
          if (typeof v !== 'number') throw N.nodeError(TypeError, 'ERR_INVALID_ARG_TYPE', `The "options.params[key]" property must be of type number. Received ${N.typeName(v)}`);
        }
        // the decoder's own (0-1): another is refused when it starts, as Brotli's library refuses it
        if (mode === C.BROTLI_DECODE && Object.keys(opts.params).some((k) => +k > 1)) throw N.nodeError(Error, 'ERR_ZLIB_INITIALIZATION_FAILED', 'Initialization failed');
      }
      super({ ...opts, flush: undefined, finishFlush: undefined }, mode);
      this._finishFlushFlag = opts.finishFlush ?? C.BROTLI_OPERATION_FINISH; this._defaultFlushFlag = opts.flush ?? C.BROTLI_OPERATION_PROCESS;
      this._defaultFullFlushFlag = C.BROTLI_OPERATION_FLUSH;
    }
    _make() { this._engine = this._mode === C.BROTLI_ENCODE ? new N.brotli.Encoder() : new N.brotli.Decoder(); }
  }
  classes.BrotliCompress = class BrotliCompress extends Brotli { constructor(opts) { super(opts, C.BROTLI_ENCODE); } };
  classes.BrotliDecompress = class BrotliDecompress extends Brotli { constructor(opts) { super(opts, C.BROTLI_DECODE); } };
  const sync = (Cls, buf, opts) => { const z = new Cls(opts); const r = z._processChunk(toBytes(buf), z._finishFlushFlag); return opts && opts.info ? { buffer: r, engine: z } : r; };
  const api = { constants: Object.freeze({ ...C }), codes: Object.freeze(codes), crc32: (data, value = 0) => { if (typeof data === 'string') data = Buffer.from(data); else if (!ArrayBuffer.isView(data)) throw N.invalidArg('data', 'of type string or an instance of Buffer, TypedArray, or DataView', data); return crc32(toBytes(data), value >>> 0); } };
  for (const name of Object.keys(classes)) {
    const lower = name[0].toLowerCase() + name.slice(1), Cls = classes[name];
    api[name] = Cls;
    api['create' + name] = (o) => new Cls(o);
    api[lower + 'Sync'] = (buf, o) => sync(Cls, buf, o);
    api[lower] = (buf, o, cb) => {
      if (typeof o === 'function') { cb = o; o = {}; }
      if (typeof cb !== 'function') throw N.invalidArg('callback', 'of type function', cb);
      let r, e = null; try { r = sync(Cls, buf, o); } catch (x) { e = x; }
      N.timers.setImmediate(() => (e ? cb(e) : cb(null, r)));
    };
    Object.defineProperty(api[lower], Symbol.for('nodejs.util.promisify.custom'), { value: (buf, o) => new Promise((res, rej) => api[lower](buf, o || {}, (e, r) => (e ? rej(e) : res(r)))) });
  }
  const notHere = (what) => () => { throw N.nodeError(Error, 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM', `zlib's ${what} is not available in MIRAGE yet`); };
  for (const k of ['ZstdCompress', 'ZstdDecompress']) {
    const lower = k[0].toLowerCase() + k.slice(1), f = notHere(k.replace(/([a-z])([A-Z])/, '$1 ').toLowerCase());
    api[k] = function () { f(); }; api['create' + k] = f; api[lower] = f; api[lower + 'Sync'] = f;
  }
  N.zlib = api;
  N.builtins.zlib = api;
}
