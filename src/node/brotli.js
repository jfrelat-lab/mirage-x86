// brotli.js — Brotli (RFC 7932) for node's zlib: brotliDecompress*, brotliCompress* and their streams
// (src/node/zlib.js holds the classes); in JavaScript, in the guest's realm (a page's Worker has no Brotli
// of its own that answers synchronously). A part of the HLE node (src/node/kernel.js).
//
// The decoder is the whole format: window bits, meta-blocks compressed, uncompressed and of metadata,
// simple and complex prefix codes, block types and counts for literals, commands and distances, literal
// context modes and both context maps (run lengths, inverse move-to-front), the distance ring and its
// short codes, postfix and direct distances, and the static dictionary with its 121 transforms
// (src/node/brotli-dict.js). It is resumable at meta-block boundaries: given part of a stream it gives
// what the meta-blocks it has whole make, and takes up the next one when more comes; an attempt that runs
// out of input waits for twice the input before the next. Errors are Node's: a stream cut short is
// "unexpected end of file" (Z_BUF_ERROR), a malformed one "Decompression failed" with the Brotli
// decoder's error (ERR__ERROR_FORMAT_PADDING_2, ...).
//
// The encoder writes uncompressed meta-blocks: a valid Brotli stream any decoder reads, as large as its
// input and a few bytes (a 16-bit window; a meta-block of at most 16 MiB; the last one empty). What a
// program does with Brotli's output -- write .br files, serve them, read them back -- works; the bytes
// are not those Google's encoder makes at a quality, and no smaller.
export function brotli(N) {
  // ---- errors --------------------------------------------------------------------------------------
  const ERRS = { EXUBERANT_NIBBLE: -1, RESERVED: -2, EXUBERANT_META_NIBBLE: -3, SIMPLE_HUFFMAN_ALPHABET: -4, SIMPLE_HUFFMAN_SAME: -5,
    CL_SPACE: -6, HUFFMAN_SPACE: -7, CONTEXT_MAP_REPEAT: -8, BLOCK_LENGTH_1: -9, BLOCK_LENGTH_2: -10, TRANSFORM: -11, DICTIONARY: -12,
    WINDOW_BITS: -13, PADDING_1: -14, PADDING_2: -15, DISTANCE: -16 };
  const bad = (k) => { const e = new Error('Decompression failed'); e.errno = ERRS[k]; e.code = 'ERR__ERROR_FORMAT_' + k; return e; };
  const eof = () => { const e = new Error('unexpected end of file'); e.errno = -5; e.code = 'Z_BUF_ERROR'; return e; };
  const NEED = { need: true };                       // thrown when a meta-block runs past the input it has

  // ---- tables (RFC 7932) ----------------------------------------------------------------------------
  const BL_BASE = [1, 5, 9, 13, 17, 25, 33, 41, 49, 65, 81, 97, 113, 145, 177, 209, 241, 305, 369, 497, 753, 1265, 2289, 4337, 8433, 16625];
  const BL_EXT = [2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 7, 8, 9, 10, 11, 12, 13, 24];
  const I_BASE = [0, 1, 2, 3, 4, 5, 6, 8, 10, 14, 18, 26, 34, 50, 66, 98, 130, 194, 322, 578, 1090, 2114, 6210, 22594];
  const I_EXT = [0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 12, 14, 24];
  const C_BASE = [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 18, 22, 30, 38, 54, 70, 102, 134, 198, 326, 582, 1094, 2118];
  const C_EXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 24];
  // A command's 64-symbol block: where its insert and copy length codes start (section 5).
  const CMD_I = [0, 0, 0, 0, 8, 8, 0, 16, 8, 16, 16], CMD_C = [0, 8, 0, 8, 0, 8, 16, 0, 16, 8, 16];
  // Distance short codes 0-15: which of the last four distances, and what is added (section 4).
  const SHORT_I = [0, 1, 2, 3, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1], SHORT_D = [0, 0, 0, 0, -1, 1, -2, 2, -3, 3, -1, 1, -2, 2, -3, 3];
  // A complex prefix code's code length code lengths: their order, and the fixed code they are read with.
  const CL_ORDER = [1, 2, 3, 4, 0, 5, 17, 6, 16, 7, 8, 9, 10, 11, 12, 13, 14, 15];
  const CL_LEN = [2, 2, 2, 3, 2, 2, 2, 4, 2, 2, 2, 3, 2, 2, 2, 4], CL_VAL = [0, 4, 3, 2, 0, 4, 3, 1, 0, 4, 3, 2, 0, 4, 3, 5];
  // Literal context lookups (section 7.1): UTF8's two, and the signed one.
  const LUT0 = new Uint8Array(256), LUT1 = new Uint8Array(256), LUT2 = new Uint8Array(256);
  LUT0.set([0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 4, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    8, 12, 16, 12, 12, 20, 12, 16, 24, 28, 12, 12, 32, 12, 36, 12, 44, 44, 44, 44, 44, 44, 44, 44, 44, 44, 32, 32, 24, 40, 28, 12,
    12, 48, 52, 52, 52, 48, 52, 52, 52, 48, 52, 52, 52, 52, 52, 48, 52, 52, 52, 52, 52, 48, 52, 52, 52, 52, 52, 24, 12, 28, 12, 12,
    12, 56, 60, 60, 60, 56, 60, 60, 60, 56, 60, 60, 60, 60, 60, 56, 60, 60, 60, 60, 60, 56, 60, 60, 60, 60, 60, 24, 12, 28, 12, 0]);
  for (let i = 128; i < 256; i++) LUT0[i] = (i < 192 ? 0 : 2) + (i & 1);
  LUT1.set([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1,
    1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1,
    1, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 1, 1, 1, 1, 0]);
  LUT1.fill(2, 224);                                 // 0x80-0xdf: 0, 0xe0-0xff: 2
  for (let i = 0; i < 256; i++) LUT2[i] = i === 0 ? 0 : i < 16 ? 1 : i < 64 ? 2 : i < 128 ? 3 : i < 192 ? 4 : i < 240 ? 5 : i < 255 ? 6 : 7;
  // The static dictionary: a word of length 4-24 is word i of its length's 2^NDBITS.
  const NDBITS = [0, 0, 0, 0, 10, 10, 11, 11, 10, 10, 10, 10, 10, 9, 9, 8, 7, 7, 8, 7, 7, 6, 6, 5, 5];
  const DOFF = new Uint32Array(25); for (let l = 4; l < 24; l++) DOFF[l + 1] = DOFF[l] + (l << NDBITS[l]);
  let DICT = null;
  const dictionary = () => DICT || (DICT = new Uint8Array(N.zlib.inflateRawSync(N.Buffer.from(N.brotliDictionary, 'base64'))));
  // The transforms (appendix B): prefix, kind (0 identity, 1-9 omit the last n, 10 uppercase the first
  // letter, 11 all of them, 12-20 omit the first n-11), suffix.
  const TRANSFORMS = [["",0,""],["",0," "],[" ",0," "],["",12,""],["",10," "],["",0," the "],[" ",0,""],["s ",0," "],["",0," of "],["",10,""],["",0," and "],["",13,""],["",1,""],[", ",0," "],["",0,", "],[" ",10," "],["",0," in "],["",0," to "],["e ",0," "],["",0,"\""],["",0,"."],["",0,"\">"],["",0,"\n"],["",3,""],["",0,"]"],["",0," for "],["",14,""],["",2,""],["",0," a "],["",0," that "],[" ",10,""],["",0,". "],[".",0,""],[" ",0,", "],["",15,""],["",0," with "],["",0,"'"],["",0," from "],["",0," by "],["",16,""],["",17,""],[" the ",0,""],["",4,""],["",0,". The "],["",11,""],["",0," on "],["",0," as "],["",0," is "],["",7,""],["",1,"ing "],["",0,"\n\t"],["",0,":"],[" ",0,". "],["",0,"ed "],["",20,""],["",18,""],["",6,""],["",0,"("],["",10,", "],["",8,""],["",0," at "],["",0,"ly "],[" the ",0," of "],["",5,""],["",9,""],[" ",10,", "],["",10,"\""],[".",0,"("],["",11," "],["",10,"\">"],["",0,"=\""],[" ",0,"."],[".com/",0,""],[" the ",0," of the "],["",10,"'"],["",0,". This "],["",0,","],[".",0," "],["",10,"("],["",10,"."],["",0," not "],[" ",0,"=\""],["",0,"er "],[" ",11," "],["",0,"al "],[" ",11,""],["",0,"='"],["",11,"\""],["",10,". "],[" ",0,"("],["",0,"ful "],[" ",10,". "],["",0,"ive "],["",0,"less "],["",11,"'"],["",0,"est "],[" ",10,"."],["",11,"\">"],[" ",0,"='"],["",10,","],["",0,"ize "],["",11,"."],["Â ",0,""],[" ",0,","],["",10,"=\""],["",11,"=\""],["",0,"ous "],["",11,", "],["",10,"='"],[" ",10,","],[" ",11,"=\""],[" ",11,", "],["",11,","],["",11,"("],["",11,". "],[" ",11,"."],["",11,"='"],[" ",11,". "],[" ",10,"=\""],[" ",11,"='"],[" ",10,"='"]].map(([p, k, s]) => [Uint8Array.from(p, (c) => c.charCodeAt(0)), k, Uint8Array.from(s, (c) => c.charCodeAt(0))]);
  const upper = (o, i) => {                          // the reference's own uppercasing of UTF-8
    if (o[i] < 0xc0) { if (o[i] >= 97 && o[i] <= 122) o[i] ^= 32; return 1; }
    if (o[i] < 0xe0) { o[i + 1] ^= 32; return 2; }
    o[i + 2] ^= 5; return 3;
  };

  // ---- prefix codes: a canonical code as a table on 8 bits, longer codes in a second level ----------
  const LINK = 0x40000000;
  const huffman = (lens, size) => {
    const count = new Uint16Array(16); let used = 0, only = 0;
    for (let s = 0; s < size; s++) if (lens[s]) { count[lens[s]]++; used++; only = s; }
    if (used <= 1) return new Int32Array(256).fill(only);          // one symbol: read with no bits at all
    const next = new Uint16Array(16);
    for (let l = 1, c = 0; l < 16; l++) { c = (c + count[l - 1]) << 1; next[l] = c; }
    const rev = new Uint16Array(size), sub = new Uint8Array(256);
    for (let s = 0; s < size; s++) {
      const l = lens[s]; if (!l) continue;
      let c = next[l]++, r = 0; for (let i = 0; i < l; i++) { r = (r << 1) | (c & 1); c >>= 1; }
      rev[s] = r;
      if (l > 8 && l - 8 > sub[r & 255]) sub[r & 255] = l - 8;
    }
    let total = 256; for (let i = 0; i < 256; i++) if (sub[i]) total += 1 << sub[i];
    const t = new Int32Array(total), at = new Uint16Array(256);
    for (let i = 0, off = 256; i < 256; i++) if (sub[i]) { t[i] = LINK | (sub[i] << 24) | off; at[i] = off; off += 1 << sub[i]; }
    for (let s = 0; s < size; s++) {
      const l = lens[s]; if (!l) continue;
      const r = rev[s];
      if (l <= 8) for (let k = r; k < 256; k += 1 << l) t[k] = (l << 16) | s;
      else for (let k = r >>> 8, n = 1 << sub[r & 255]; k < n; k += 1 << (l - 8)) t[at[r & 255] + k] = (l << 16) | s;
    }
    return t;
  };

  // ---- the decoder -----------------------------------------------------------------------------------
  class Decoder {
    constructor() {
      this.in = new Uint8Array(0); this.p = 0; this.buf = 0; this.cnt = 0; this.over = 0;
      this.out = new Uint8Array(1 << 16); this.n = 0; this.emitted = 0;
      this.rb = [16, 15, 11, 4]; this.ri = 3;        // the last four distances, the last at ri
      this.maxBack = -1; this.done = false;
      this.cp = { bit: 0, n: 0, rb: this.rb.slice(), ri: 3, maxBack: -1 }; this.want = 0;
    }
    // Bits, least significant first; past the input's end the buffer fills with zeros, and taking one of
    // those is NEED.
    fill() {
      while (this.cnt <= 24) {
        let b = 0;
        if (this.p < this.in.length) b = this.in[this.p++]; else this.over += 8;
        this.buf |= b << this.cnt; this.cnt += 8;
      }
    }
    bits(n) {
      if (n === 0) return 0;
      if (this.cnt < n) this.fill();
      const v = (this.buf & ((1 << n) - 1)) >>> 0;
      this.buf >>>= n; this.cnt -= n;
      if (this.cnt < this.over) throw NEED;
      return v;
    }
    sym(t) {
      if (this.cnt < 15) this.fill();
      let e = t[this.buf & 255];
      if (e & LINK) e = t[(e & 0xffff) + ((this.buf >>> 8) & ((1 << ((e >>> 24) & 15)) - 1))];
      const l = (e >>> 16) & 0xff;
      this.buf >>>= l; this.cnt -= l;
      if (this.cnt < this.over) throw NEED;
      return e & 0xffff;
    }
    bitPos() { return this.p * 8 - (this.cnt - this.over); }
    seek(bit) { this.p = bit >>> 3; this.buf = 0; this.cnt = 0; this.over = 0; if (bit & 7) this.bits(bit & 7); }
    align() { const r = (this.cnt - this.over) & 7; if (r && this.bits(r)) throw bad('PADDING_1'); }
    bytes(len) {                                   // after align(): len whole bytes of the input, as they are
      const at = this.bitPos() >>> 3;
      if (at + len > this.in.length) throw NEED;
      this.seek((at + len) * 8);
      return this.in.subarray(at, at + len);
    }
    ensure(size) {
      if (size <= this.out.length) return;
      let n = this.out.length; while (n < size) n *= 2;
      const o = new Uint8Array(n); o.set(this.out.subarray(0, this.n)); this.out = o;
    }
    vl8() { if (!this.bits(1)) return 0; const n = this.bits(3); return n === 0 ? 1 : this.bits(n) + (1 << n); }
    blockCount(t) { const c = this.sym(t); return BL_BASE[c] + this.bits(BL_EXT[c]); }
    // A prefix code over `size` symbols (section 3.4-3.5).
    code(size) {
      const lens = new Uint8Array(size), hskip = this.bits(2);
      if (hskip === 1) {                           // simple: up to four symbols listed
        let ab = 0; while ((1 << ab) < size) ab++;
        const ns = this.bits(2) + 1, s = [];
        for (let i = 0; i < ns; i++) s.push(this.bits(ab));
        for (let i = 0; i < ns; i++) { if (s[i] >= size) throw bad('SIMPLE_HUFFMAN_ALPHABET'); for (let j = 0; j < i; j++) if (s[i] === s[j]) throw bad('SIMPLE_HUFFMAN_SAME'); }
        if (ns === 1) lens[s[0]] = 1;
        else if (ns === 2) lens[s[0]] = lens[s[1]] = 1;
        else if (ns === 3) { lens[s[0]] = 1; lens[s[1]] = lens[s[2]] = 2; }
        else if (this.bits(1)) { lens[s[0]] = 1; lens[s[1]] = 2; lens[s[2]] = lens[s[3]] = 3; }
        else lens[s[0]] = lens[s[1]] = lens[s[2]] = lens[s[3]] = 2;
        return huffman(lens, size);
      }
      const cl = new Uint8Array(18); let space = 32, num = 0;
      for (let i = hskip; i < 18 && space > 0; i++) {
        if (this.cnt < 4) this.fill();
        const q = this.buf & 15, l = CL_LEN[q];
        this.buf >>>= l; this.cnt -= l;
        if (this.cnt < this.over) throw NEED;
        const v = CL_VAL[q]; cl[CL_ORDER[i]] = v;
        if (v) { space -= 32 >> v; num++; }
      }
      if (!(num === 1 || space === 0)) throw bad('CL_SPACE');
      const t = huffman(cl, 18);
      let s = 0, prev = 8, rep = 0, repLen = 0; space = 32768;
      while (s < size && space > 0) {
        const c = this.sym(t);
        if (c < 16) { rep = 0; lens[s++] = c; if (c) { prev = c; space -= 32768 >> c; } continue; }
        const eb = c === 16 ? 2 : 3, nl = c === 16 ? prev : 0;
        if (repLen !== nl) { rep = 0; repLen = nl; }
        const old = rep;
        if (rep > 0) rep = (rep - 2) << eb;
        rep += this.bits(eb) + 3;
        const d = rep - old;
        if (s + d > size) throw bad('HUFFMAN_SPACE');
        lens.fill(repLen, s, s + d); s += d;
        if (repLen) space -= d << (15 - repLen);
      }
      if (space !== 0) throw bad('HUFFMAN_SPACE');
      return huffman(lens, size);
    }
    // A context map (section 7.3).
    contextMap(size, trees) {
      const m = new Uint8Array(size);
      if (trees < 2) return m;
      const rle = this.bits(1) ? this.bits(4) + 1 : 0, t = this.code(trees + rle);
      for (let i = 0; i < size;) {
        const c = this.sym(t);
        if (c === 0) m[i++] = 0;
        else if (c <= rle) { const r = (1 << c) + this.bits(c); if (i + r > size) throw bad('CONTEXT_MAP_REPEAT'); i += r; }
        else m[i++] = c - rle;
      }
      if (this.bits(1)) {                          // inverse move-to-front
        const mtf = new Uint8Array(256); for (let i = 0; i < 256; i++) mtf[i] = i;
        for (let i = 0; i < size; i++) { const x = m[i], v = mtf[x]; m[i] = v; mtf.copyWithin(1, 0, x); mtf[0] = v; }
      }
      return m;
    }
    // One meta-block (section 9.2); true for the last.
    metaBlock() {
      const last = this.bits(1);
      if (last && this.bits(1)) return true;       // ISLASTEMPTY
      const nib = this.bits(2);
      if (nib === 3) {                             // metadata: skipped
        if (this.bits(1)) throw bad('RESERVED');
        const nb = this.bits(2); let len = 0;
        for (let i = 0; i < nb; i++) { const b = this.bits(8); if (i + 1 === nb && nb > 1 && b === 0) throw bad('EXUBERANT_META_NIBBLE'); len |= b << (8 * i); }
        this.align(); this.bytes(nb ? len + 1 : 0);
        return !!last;
      }
      let mlen = 0;
      for (let i = 0; i < nib + 4; i++) { const v = this.bits(4); if (i === nib + 3 && nib > 0 && v === 0) throw bad('EXUBERANT_NIBBLE'); mlen += v * 2 ** (4 * i); }
      mlen += 1;
      if (!last && this.bits(1)) {                 // uncompressed
        this.align();
        const b = this.bytes(mlen);
        this.ensure(this.n + mlen); this.out.set(b, this.n); this.n += mlen;
        return false;
      }
      this.compressed(mlen);
      return !!last;
    }
    compressed(mlen) {
      const nbl = [0, 0, 0], btT = [], bcT = [], left = [0, 0, 0], cur = [0, 0, 0], prev = [1, 1, 1];
      for (let k = 0; k < 3; k++) {
        nbl[k] = this.vl8() + 1;
        if (nbl[k] >= 2) { btT[k] = this.code(nbl[k] + 2); bcT[k] = this.code(26); left[k] = this.blockCount(bcT[k]); } else left[k] = 1 << 30;
      }
      const npostfix = this.bits(2), ndirect = this.bits(4) << npostfix, pmask = (1 << npostfix) - 1;
      const modes = new Uint8Array(nbl[0]); for (let i = 0; i < nbl[0]; i++) modes[i] = this.bits(2);
      const ntl = this.vl8() + 1, cmL = this.contextMap(64 * nbl[0], ntl);
      const ntd = this.vl8() + 1, cmD = this.contextMap(4 * nbl[2], ntd);
      const lt = [], it = [], dt = [];
      for (let i = 0; i < ntl; i++) lt.push(this.code(256));
      for (let i = 0; i < nbl[1]; i++) it.push(this.code(704));
      for (let i = 0, ds = 16 + ndirect + (48 << npostfix); i < ntd; i++) dt.push(this.code(ds));
      const sw = (k) => {
        let t = this.sym(btT[k]);
        t = t === 0 ? prev[k] : t === 1 ? cur[k] + 1 : t - 2;
        if (t >= nbl[k]) t -= nbl[k];
        prev[k] = cur[k]; cur[k] = t;
        left[k] = this.blockCount(bcT[k]);
      };
      const end = this.n + mlen;
      this.ensure(end + 8);
      const out = this.out, rb = this.rb;
      let n = this.n, p1 = n > 0 ? out[n - 1] : 0, p2 = n > 1 ? out[n - 2] : 0;
      let mode = modes[0], lbase = 0;
      while (n < end) {
        if (left[1] === 0) sw(1);
        left[1]--;
        const cmd = this.sym(it[cur[1]]), blk = cmd >> 6;
        const ic = CMD_I[blk] + ((cmd >> 3) & 7), cc = CMD_C[blk] + (cmd & 7);
        const ilen = I_BASE[ic] + this.bits(I_EXT[ic]), clen = C_BASE[cc] + this.bits(C_EXT[cc]);
        if (n + ilen > end) throw bad('BLOCK_LENGTH_1');
        for (let i = 0; i < ilen; i++) {
          if (left[0] === 0) { sw(0); mode = modes[cur[0]]; lbase = cur[0] << 6; }
          left[0]--;
          const ctx = mode === 0 ? p1 & 63 : mode === 1 ? p1 >> 2 : mode === 2 ? LUT0[p1] | LUT1[p2] : (LUT2[p1] << 3) | LUT2[p2];
          const b = this.sym(lt[cmL[lbase + ctx]]);
          out[n++] = b; p2 = p1; p1 = b;
        }
        if (n >= end) break;                       // the meta-block ends: no distance, the copy ignored
        let d, dc = 0;
        if (blk < 2) d = rb[this.ri & 3];          // implicit distance code 0
        else {
          if (left[2] === 0) sw(2);
          left[2]--;
          dc = this.sym(dt[cmD[(cur[2] << 2) + (clen > 4 ? 3 : clen - 2)]]);
          if (dc < 16) { d = rb[(this.ri - SHORT_I[dc]) & 3] + SHORT_D[dc]; if (d <= 0) throw bad('DISTANCE'); }
          else if (dc < 16 + ndirect) d = dc - 15;
          else {
            const x = dc - ndirect - 16, nb = 1 + (x >> (npostfix + 1));
            d = ((((2 + ((x >> npostfix) & 1)) << nb) - 4 + this.bits(nb)) << npostfix) + (x & pmask) + ndirect + 1;
          }
        }
        const maxd = Math.min(this.maxBack, n);
        if (d > maxd) {                            // a word of the dictionary, transformed
          if (clen < 4 || clen > 24) throw bad('DICTIONARY');
          const nbits = NDBITS[clen], wid = d - maxd - 1, tr = Math.floor(wid / 2 ** nbits);
          if (tr >= TRANSFORMS.length) throw bad('TRANSFORM');
          const dict = dictionary(), w = DOFF[clen] + (wid % 2 ** nbits) * clen, [pre, kind, suf] = TRANSFORMS[tr];
          const skip = kind >= 12 ? Math.min(kind - 11, clen) : 0, len = Math.max(0, clen - skip - (kind <= 9 ? kind : 0));
          if (n + pre.length + len + suf.length > end) throw bad('BLOCK_LENGTH_2');
          out.set(pre, n); n += pre.length;
          out.set(dict.subarray(w + skip, w + skip + len), n);
          if (kind === 10) upper(out, n);
          else if (kind === 11) for (let i = n, k = len; k > 0;) { const st = upper(out, i); i += st; k -= st; }
          n += len;
          out.set(suf, n); n += suf.length;
        } else {
          if (dc !== 0) { this.ri++; rb[this.ri & 3] = d; }
          if (n + clen > end) throw bad('BLOCK_LENGTH_2');
          if (d >= clen) { out.copyWithin(n, n - d, n - d + clen); n += clen; }
          else for (let i = 0; i < clen; i++, n++) out[n] = out[n - d];
        }
        p1 = out[n - 1]; p2 = n > 1 ? out[n - 2] : 0;
      }
      this.n = n;
    }
    push(b) {
      const keep = this.cp.bit >>> 3;              // the input before the last whole meta-block is done with
      const a = new Uint8Array(this.in.length - keep + b.length);
      a.set(this.in.subarray(keep)); a.set(b, this.in.length - keep);
      this.in = a; this.cp.bit -= keep * 8;
    }
    run(final) {
      const outs = [];
      if (!this.done && (final || this.in.length - (this.cp.bit >>> 3) >= this.want)) {
        try {
          this.seek(this.cp.bit);
          if (this.maxBack < 0) {                  // the stream header: the window
            let wbits = 16;
            if (this.bits(1)) { const a = this.bits(3); if (a) wbits = 17 + a; else { const b = this.bits(3); if (b === 1) throw bad('WINDOW_BITS'); wbits = b ? 8 + b : 17; } }
            this.maxBack = (1 << wbits) - 16; this.mark();
          }
          for (;;) {
            const last = this.metaBlock();
            if (last) { const r = (this.cnt - this.over) & 7; if (r && this.bits(r)) throw bad('PADDING_2'); this.done = true; }
            this.mark();
            if (last) break;
          }
        } catch (e) {
          if (e !== NEED && !(this.over > 0 && !final)) throw e;
          if (final) throw e === NEED ? eof() : e;
          const cp = this.cp;                      // back to the last whole meta-block
          this.n = cp.n; this.rb = cp.rb.slice(); this.ri = cp.ri; this.maxBack = cp.maxBack;
          this.want = (this.in.length - (cp.bit >>> 3)) * 2;
        }
      }
      if (this.cp.n > this.emitted) { outs.push(this.out.slice(this.emitted, this.cp.n)); this.emitted = this.cp.n; }
      return outs;
    }
    mark() { this.cp = { bit: this.bitPos(), n: this.n, rb: this.rb.slice(), ri: this.ri, maxBack: this.maxBack }; }
  }

  // ---- the encoder: uncompressed meta-blocks ---------------------------------------------------------
  class Encoder {
    constructor() { this.started = false; this.ended = false; }
    // Bits (value, count) as bytes, padded with zeros.
    static pack(fields) {
      const o = []; let acc = 0, n = 0;
      for (const [v, c] of fields) for (let i = 0; i < c; i++) { acc |= ((Math.floor(v / 2 ** i) & 1) << n); if (++n === 8) { o.push(acc); acc = 0; n = 0; } }
      if (n) o.push(acc);
      return Uint8Array.from(o);
    }
    encode(b, final) {
      const outs = [];
      if (this.ended) return outs;
      const head = () => (this.started ? [] : (this.started = true, [[0, 1]]));   // WBITS 16
      for (let i = 0; i < b.length; i += 1 << 24) {
        const len = Math.min(1 << 24, b.length - i), m = len - 1;
        const nib = m < 1 << 16 ? 4 : m < 1 << 20 ? 5 : 6;
        outs.push(Encoder.pack([...head(), [0, 1], [nib - 4, 2], [m, nib * 4], [1, 1]]), b.slice(i, i + len));
      }
      if (final) { outs.push(Encoder.pack([...head(), [1, 1], [1, 1]])); this.ended = true; }
      return outs;
    }
  }

  N.brotli = { Decoder, Encoder };
}
