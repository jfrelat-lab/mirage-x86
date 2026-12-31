// libz.js — Android's libz.so for a game's library: zlib's z_stream (inflate and deflate, by parts), its one-call
// compress and uncompress, crc32 and adler32, in JavaScript. The streams are src/node's (inflate.js resumable,
// deflate.js's LZ77 and Huffman): what deflate makes is a valid stream zlib reads, not zlib's own bytes.
// A z_stream on i386: next_in 0, avail_in 4, total_in 8, next_out 12, avail_out 16, total_out 20, msg 24, state 28,
// zalloc 32, zfree 36, opaque 40, data_type 44, adler 48. Its state here is kept by its address.
import { deflate } from '../node/deflate.js';
import { inflate } from '../node/inflate.js';

const OK = 0, END = 1, STREAM = -2, DATA = -3, BUF = -5, FINISH = 4;
const MESSAGES = { 2: 'need dictionary', 1: 'stream end', 0: '', [-1]: 'file error', [-2]: 'stream error', [-3]: 'data error', [-4]: 'insufficient memory', [-5]: 'buffer error', [-6]: 'incompatible version' };

/** `guest`: { malloc, copyOut }. The functions by name, as bionic's: [argument kinds, (x, ...a) => answer]. */
export function libz({ guest }) {
  const N = {}; deflate(N); inflate(N); const { crc32, adler32, Deflater } = N.deflating, { Inflater } = N.inflating;
  const streams = new Map(), kept = new Map();
  /** A C string or a table of the guest's, made once. */
  const once = (k, bytes) => { let p = kept.get(k); if (!p) { p = guest.malloc(bytes.length); guest.copyOut(p, bytes); kept.set(k, p); } return p; };
  const text = (s) => once(`s ${s}`, new TextEncoder().encode(`${s}\0`));
  // windowBits: 8..15 zlib's wrapper, negative raw, +16 gzip's, +32 either (inflate).
  const wrapOf = (w, reading) => (w < 0 ? 0 : w >= 32 && reading ? 3 : w >= 16 ? 2 : 1);
  const glue = (parts) => { if (parts.length === 1) return parts[0]; const o = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { o.set(p, at); at += p.length; } return o; };

  /** What a stream has made and not given yet, put at next_out as far as avail_out goes. */
  const give = (x, z, s) => {
    const room = x.r32(z + 16); let n = 0;
    while (s.out.length && n < room) { const b = s.out[0], k = Math.min(b.length, room - n); x.write(x.r32(z + 12) + n, b.subarray(0, k)); n += k; if (k === b.length) s.out.shift(); else s.out[0] = b.subarray(k); }
    x.w32(z + 12, x.r32(z + 12) + n); x.w32(z + 16, room - n); x.w32(z + 20, x.r32(z + 20) + n); return n;
  };
  /** Up to n bytes of next_in, taken. */
  const take = (x, z, n = x.r32(z + 4)) => { n = Math.min(n, x.r32(z + 4)); const b = n ? x.bytes(x.r32(z), n).slice() : new Uint8Array(0); x.w32(z, x.r32(z) + n); x.w32(z + 4, x.r32(z + 4) - n); x.w32(z + 8, x.r32(z + 8) + n); return b; };
  const fail = (x, z, code, why) => { x.w32(z + 24, text(why || MESSAGES[code])); return code; };

  const inflateInit = (x, z, w) => { if (!z) return STREAM; streams.set(z, { inflate: true, wrap: wrapOf(w, true), eng: new Inflater(wrapOf(w, true)), out: [] }); for (const o of [8, 20, 24, 48]) x.w32(z + o, 0); return OK; };
  const deflateInit = (x, z, level, w, strategy = 0) => { if (!z) return STREAM; const wrap = wrapOf(w, false); streams.set(z, { inflate: false, level, wrap, strategy, eng: new Deflater(level, strategy, wrap), out: [], done: false }); for (const o of [8, 20, 24, 48]) x.w32(z + o, 0); return OK; };

  // As zlib's: as much made as avail_out has room for, and the input not read for it left in avail_in (a caller that
  // stops when avail_in is 0 at the end of its file has had all the output: Unity's reader of a compressed APK entry).
  const inflate_ = (x, z, flush) => {
    const s = streams.get(z); if (!s || !s.inflate) return STREAM;
    let made = 0, took = 0, gave = give(x, z, s);
    if (s.eng.stage !== 'done' && !s.out.length && x.r32(z + 16)) {
      const more = take(x, z); took = more.length;
      s.eng.push(more); s.eng.limit = x.r32(z + 16);
      try { for (const b of s.eng.run(false)) if (b.length) { s.out.push(b); made += b.length; } } catch (e) { return fail(x, z, DATA, e.message); }
      const left = s.eng.full || s.eng.stage === 'done' ? Math.min(took, s.eng.in.length - s.eng.ip) : 0;
      if (left) { s.eng.in = s.eng.in.subarray(0, s.eng.in.length - left); x.w32(z, x.r32(z) - left); x.w32(z + 4, x.r32(z + 4) + left); x.w32(z + 8, x.r32(z + 8) - left); took -= left; }
      gave += give(x, z, s);
    }
    if (s.wrap === 1) x.w32(z + 48, s.eng.check >>> 0);
    if (s.eng.stage === 'done' && !s.out.length) return END;
    if (!gave && !took && !made) return BUF;
    return flush === FINISH ? BUF : OK;   // zlib's: a Z_FINISH that did not end the stream
  };
  const deflate_ = (x, z, flush) => {
    const s = streams.get(z); if (!s || s.inflate) return STREAM;
    const had = x.r32(z + 4), b = take(x, z);
    if (!s.done && (b.length || flush)) { for (const o of s.eng.write(b, flush)) s.out.push(o); if (flush === FINISH) s.done = true; }
    const gave = give(x, z, s);
    if (s.done && !s.out.length) return END;
    return !had && !gave && !flush ? BUF : OK;
  };

  const oneShot = (x, dest, lenAt, bytes) => { if (bytes.length > x.r32(lenAt)) return BUF; x.write(dest, bytes); x.w32(lenAt, bytes.length); return OK; };
  const unpack = (x, dest, lenAt, src, n) => {
    const e = new Inflater(1); e.push(x.bytes(src, n).slice()); let parts;
    try { parts = e.run(true); } catch (err) { return err.code === 'Z_BUF_ERROR' ? BUF : DATA; }
    return oneShot(x, dest, lenAt, glue(parts));
  };
  const pack = (x, dest, lenAt, src, n, level) => oneShot(x, dest, lenAt, glue(new Deflater(level, 0, 1).write(x.bytes(src, n).slice(), FINISH)));
  const bound = (n) => n + (n >>> 12) + (n >>> 14) + (n >>> 25) + 13;

  return {
    zlibVersion: ['', () => text('1.2.11')], zlibCompileFlags: ['', () => 0x55], zError: ['i', (x, c) => text(MESSAGES[c] ?? '')],
    crc32: ['upu', (x, c, p, n) => (p ? crc32(x.bytes(p, n), c >>> 0) : 0)], adler32: ['upu', (x, a, p, n) => (p ? adler32(x.bytes(p, n), a >>> 0) : 1)],
    get_crc_table: ['', () => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return once('crc table', new Uint8Array(t.buffer)); }],
    inflateInit_: ['ppi', (x, z) => inflateInit(x, z, 15)], inflateInit2_: ['pipi', (x, z, w) => inflateInit(x, z, w)],
    inflate: ['pi', inflate_], inflateEnd: ['p', (x, z) => (streams.delete(z) ? OK : STREAM)],
    inflateReset: ['p', (x, z) => { const s = streams.get(z); if (!s || !s.inflate) return STREAM; s.eng = new Inflater(s.wrap); s.out = []; x.w32(z + 8, 0); x.w32(z + 20, 0); return OK; }],
    inflateReset2: ['pi', (x, z, w) => { const s = streams.get(z); if (!s || !s.inflate) return STREAM; s.wrap = wrapOf(w, true); s.eng = new Inflater(s.wrap); s.out = []; x.w32(z + 8, 0); x.w32(z + 20, 0); return OK; }],
    deflateInit_: ['pipi', (x, z, level) => deflateInit(x, z, level, 15)], deflateInit2_: ['piiiiipi', (x, z, level, method, w, mem, strategy) => deflateInit(x, z, level, w, strategy)],
    deflate: ['pi', deflate_], deflateEnd: ['p', (x, z) => (streams.delete(z) ? OK : STREAM)],
    deflateReset: ['p', (x, z) => { const s = streams.get(z); if (!s || s.inflate) return STREAM; s.eng = new Deflater(s.level, s.strategy, s.wrap); s.out = []; s.done = false; x.w32(z + 8, 0); x.w32(z + 20, 0); return OK; }],
    deflateBound: ['pu', (x, z, n) => bound(n) + 12], compressBound: ['u', (x, n) => bound(n)],
    compress: ['pppu', (x, d, l, s, n) => pack(x, d, l, s, n, -1)], compress2: ['pppui', (x, d, l, s, n, level) => pack(x, d, l, s, n, level)],
    uncompress: ['pppu', (x, d, l, s, n) => unpack(x, d, l, s, n)],
  };
}
