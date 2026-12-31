// inflate.js — RFC 1951 inflate, resumable: given part of a stream it gives what the blocks it has whole make,
// and takes up the rest when more comes; zlib's wrapper and gzip's around it, zlib's constants and errors.
// Node's zlib (zlib.js) and Android's libz (src/android/libz.js) both read with it. A part of the HLE node, as
// deflate.js is: it runs in the guest's realm, from its source, so it names nothing of this module's.
export function inflate(N) {
  const { crc32, adler32, LBASE, LEXT, DBASE, DEXT, ORDER, fixedLens } = N.deflating;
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
      this.stage = wrap ? 'header' : 'blocks'; this.cur = null; this.m = null; this.limit = Infinity; this.left = Infinity; this.final = false; this.check = wrap === 2 ? 0 : 1; this.total = 0; this.members = 0;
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
    // A block, taken up again where its input ran out (as zlib's: what it made until then given): its header read once
    // (this.cur its tables, or what a stored block has left), a place to come back to (this.m) after each symbol.
    // It stops too when it has made `limit` bytes in the run (zlib's full avail_out), its input left unread and `full` true.
    block() {
      if (!this.cur) this.cur = this.head();
      const c = this.cur;
      if (c.stored !== undefined) {
        const n = Math.min(c.stored, this.in.length - this.ip, Math.max(0, this.left - (this.wl - this.emitted)));
        this.room(n); this.win.set(this.in.subarray(this.ip, this.ip + n), this.wl); this.wl += n; this.ip += n; c.stored -= n; this.m = this.mark();
        if (c.stored) { if (this.in.length > this.ip) this.full = true; throw NEED; }
        this.cur = null; return;
      }
      const { lit, dist } = c;
      for (;;) {
        if (this.wl - this.emitted >= this.left) { this.full = true; throw NEED; }
        const s = this.sym(lit, 'invalid literal/length code');
        if (s < 256) { if (this.wl >= this.win.length) this.room(1); this.win[this.wl++] = s; this.m = this.mark(); continue; }
        if (s === 256) { this.cur = null; return; }
        if (s > 285) throw zerr('invalid literal/length code');
        const len = LBASE[s - 257] + this.bits(LEXT[s - 257]);
        const ds = this.sym(dist, 'invalid distance code');
        if (ds > 29) throw zerr('invalid distance code');
        const d = DBASE[ds] + this.bits(DEXT[ds]);
        if (d > this.wl) throw zerr('invalid distance too far back');
        this.room(len);
        const w = this.win; let at = this.wl;
        for (let i = 0; i < len; i++, at++) w[at] = w[at - d];
        this.wl = at; this.m = this.mark();
      }
    }
    head() {
      this.final = !!this.bits(1);
      const type = this.bits(2);
      if (type === 0) {
        this.byteAlign();
        const len = this.byte() | (this.byte() << 8), nlen = this.byte() | (this.byte() << 8);
        if ((len ^ 0xffff) !== nlen) throw zerr('invalid stored block lengths');
        this.m = this.mark(); return { stored: len };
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
      this.m = this.mark(); return { lit, dist };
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
      const outs = []; this.left = this.limit; this.full = false;
      for (;;) {
        if (this.stage === 'done') break;
        if (this.stage === 'blocks' && this.left <= 0) { this.full = true; break; }
        this.m = this.mark();
        try {
          if (this.stage === 'header') { this.header(); this.stage = 'blocks'; }
          else if (this.stage === 'blocks') { this.block(); const o = this.take(); outs.push(o); this.left -= o.length; if (this.final) this.stage = this.wrap ? 'trailer' : 'done'; }
          else if (this.stage === 'trailer') {
            this.trailer(); this.members++;
            this.stage = this.wrap === 2 && this.ip < this.in.length ? 'header' : 'done';
          }
        } catch (e) {
          if (e !== NEED) throw e;
          this.back(this.m);
          if (this.stage === 'blocks') outs.push(this.take());
          if (finish) throw zerr('unexpected end of file', 'Z_BUF_ERROR');
          break;
        }
      }
      return outs;
    }
  }
  N.inflating = { C, codes, zerr, Inflater };
}
