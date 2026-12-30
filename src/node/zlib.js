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
  const { C, codes, zerr, Inflater } = N.inflating;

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
