// xz.js — an XZ decompressor (the .xz container with LZMA2), for the browser, which has none, and for
// Node, whose zlib has none either: Debian packages since 2012 keep their files in data.tar.xz. The
// stream's blocks are read one after the other (a single stream, as dpkg-deb and xz write it; padding
// and further streams after it are read too); each block's filter chain must be LZMA2 alone or x86 BCJ
// then LZMA2. The checks (CRC32, CRC64, SHA-256) are not verified -- the package's own hash is. The
// whole output stays in memory, so the dictionary is the output itself. Checked against the xz command
// (tools/test.js).

/** A growing output: the bytes written so far, which matches copy from. */
class Out {
  constructor(n) { this.b = new Uint8Array(Math.max(n, 1 << 16)); this.n = 0; }
  room(k) {
    if (this.n + k <= this.b.length) return;
    let m = this.b.length * 2; while (m < this.n + k) m *= 2;
    const b = new Uint8Array(m); b.set(this.b.subarray(0, this.n)); this.b = b;
  }
}

/** LZMA's range decoder over src[pos..]. */
class Range {
  constructor(src, pos) {
    this.src = src; this.pos = pos + 5; this.range = 0xFFFFFFFF;
    if (src[pos] !== 0) throw new Error('xz: a corrupt LZMA2 chunk');
    this.code = ((src[pos + 1] << 24) | (src[pos + 2] << 16) | (src[pos + 3] << 8) | src[pos + 4]) >>> 0;
  }
  bit(p, i) {
    const bound = (this.range >>> 11) * p[i];
    let b;
    if (this.code < bound) { this.range = bound; p[i] += (2048 - p[i]) >> 5; b = 0; }
    else { this.range -= bound; this.code -= bound; p[i] -= p[i] >> 5; b = 1; }
    if (this.range < 0x1000000) { this.range = (this.range * 256) >>> 0; this.code = ((this.code * 256) + this.src[this.pos++]) >>> 0; }
    return b;
  }
  direct(n) {
    let v = 0;
    while (n--) {
      this.range >>>= 1;
      let b = 0;
      if (this.code >= this.range) { this.code -= this.range; b = 1; }
      v = ((v << 1) | b) >>> 0;
      if (this.range < 0x1000000) { this.range = (this.range * 256) >>> 0; this.code = ((this.code * 256) + this.src[this.pos++]) >>> 0; }
    }
    return v;
  }
  tree(p, base, n) { let m = 1; for (let i = 0; i < n; i++) m = (m << 1) | this.bit(p, base + m); return m - (1 << n); }
  reverse(p, base, n) { let m = 1, s = 0; for (let i = 0; i < n; i++) { const b = this.bit(p, base + m); m = (m << 1) | b; s |= b << i; } return s; }
}

// The probabilities' places in one Uint16Array.
const IS_MATCH = 0, IS_REP = 192, IS_REP_G0 = 204, IS_REP_G1 = 216, IS_REP_G2 = 228, IS_REP0_LONG = 240,
  POS_SLOT = 432, POS_SPEC = 688, ALIGN = 802, LEN = 818, REP_LEN = 1332, LITERAL = 1846;
// A length coder: choice, choice2, low[16][8], mid[16][8], high[256] -- 514 probabilities.
const L_CHOICE = 0, L_CHOICE2 = 1, L_LOW = 2, L_MID = 130, L_HIGH = 258;

/** The LZMA state an LZMA2 stream carries from chunk to chunk. */
class Lzma {
  props(b) {
    if (b >= 225) throw new Error('xz: bad LZMA properties');
    this.lc = b % 9; b = (b / 9) | 0; this.lp = b % 5; this.pb = (b / 5) | 0;
    if (this.lc + this.lp > 4) throw new Error('xz: lc + lp > 4');
    this.p = new Uint16Array(LITERAL + (0x300 << (this.lc + this.lp)));
  }
  reset() { this.p.fill(1024); this.state = 0; this.rep0 = this.rep1 = this.rep2 = this.rep3 = 0; }
  len(rc, base, posState) {
    const p = this.p;
    if (!rc.bit(p, base + L_CHOICE)) return rc.tree(p, base + L_LOW + (posState << 3), 3);
    if (!rc.bit(p, base + L_CHOICE2)) return 8 + rc.tree(p, base + L_MID + (posState << 3), 3);
    return 16 + rc.tree(p, base + L_HIGH, 8);
  }
  /** One chunk: `size` bytes into `out` from the range coder `rc`; `start` is where the dictionary began. */
  chunk(rc, out, size, start) {
    const p = this.p, lc = this.lc, lpMask = (1 << this.lp) - 1, pbMask = (1 << this.pb) - 1;
    out.room(size);
    const b = out.b, end = out.n + size;
    let n = out.n, state = this.state, rep0 = this.rep0, rep1 = this.rep1, rep2 = this.rep2, rep3 = this.rep3;
    while (n < end) {
      const pos = n - start, posState = pos & pbMask;
      if (!rc.bit(p, IS_MATCH + (state << 4) + posState)) {      // a literal
        const prev = pos > 0 ? b[n - 1] : 0;
        const base = LITERAL + 0x300 * (((pos & lpMask) << lc) + (prev >> (8 - lc)));
        let s = 1;
        if (state >= 7) {
          let match = b[n - rep0 - 1];
          while (s < 0x100) {
            const mb = (match >> 7) & 1; match <<= 1;
            const bit = rc.bit(p, base + ((1 + mb) << 8) + s);
            s = (s << 1) | bit;
            if (mb !== bit) break;
          }
        }
        while (s < 0x100) s = (s << 1) | rc.bit(p, base + s);
        b[n++] = s & 0xFF;
        state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
        continue;
      }
      let len;
      if (!rc.bit(p, IS_REP + state)) {                            // a match: its length, then its distance
        rep3 = rep2; rep2 = rep1; rep1 = rep0;
        len = this.len(rc, LEN, posState);
        state = state < 7 ? 7 : 10;
        const slot = rc.tree(p, POS_SLOT + ((len < 3 ? len : 3) << 6), 6);
        if (slot < 4) rep0 = slot;
        else {
          const bits = (slot >> 1) - 1;
          let d = ((2 | (slot & 1)) << bits) >>> 0;
          if (slot < 14) d += rc.reverse(p, POS_SPEC + d - slot - 1, bits);
          else d = (d + rc.direct(bits - 4) * 16 + rc.reverse(p, ALIGN - 1, 4)) >>> 0;
          if (d === 0xFFFFFFFF) break;                               // the end marker
          rep0 = d;
        }
      } else {
        if (!rc.bit(p, IS_REP_G0 + state)) {
          if (!rc.bit(p, IS_REP0_LONG + (state << 4) + posState)) {  // a short rep: one byte from rep0
            state = state < 7 ? 9 : 11;
            b[n] = b[n - rep0 - 1]; n++;
            continue;
          }
        } else {
          let d;
          if (!rc.bit(p, IS_REP_G1 + state)) d = rep1;
          else { if (!rc.bit(p, IS_REP_G2 + state)) d = rep2; else { d = rep3; rep3 = rep2; } rep2 = rep1; }
          rep1 = rep0; rep0 = d;
        }
        len = this.len(rc, REP_LEN, posState);
        state = state < 7 ? 8 : 11;
      }
      len += 2;
      if (rep0 >= n - start) throw new Error('xz: a distance before the dictionary');
      if (len > end - n) throw new Error('xz: a match past the chunk');
      for (let s = n - rep0 - 1; len--; ) b[n++] = b[s++];
    }
    out.n = n; this.state = state; this.rep0 = rep0; this.rep1 = rep1; this.rep2 = rep2; this.rep3 = rep3;
  }
}

/** An LZMA2 stream from src[pos..]: appended to `out`; returns where it ended. */
function lzma2(src, pos, out) {
  const lz = new Lzma();
  let start = out.n, haveProps = false;
  for (;;) {
    const c = src[pos++];
    if (c === undefined) throw new Error('xz: LZMA2 data cut short');
    if (c === 0) return pos;
    if (c === 1 || c === 2) {                                       // stored bytes
      const size = ((src[pos] << 8) | src[pos + 1]) + 1; pos += 2;
      if (c === 1) start = out.n;
      out.room(size); out.b.set(src.subarray(pos, pos + size), out.n); out.n += size; pos += size;
      continue;
    }
    if (c < 0x80) throw new Error('xz: a bad LZMA2 control byte');
    const size = ((c & 0x1F) << 16) + (src[pos] << 8) + src[pos + 1] + 1;
    const packed = (src[pos + 2] << 8) + src[pos + 3] + 1; pos += 4;
    const mode = (c >> 5) & 3;
    if (mode === 3) start = out.n;
    if (mode >= 2) { lz.props(src[pos++]); haveProps = true; }
    if (!haveProps) throw new Error('xz: an LZMA2 chunk without properties');
    if (mode >= 1) lz.reset();
    const rc = new Range(src, pos);
    lz.chunk(rc, out, size, start);
    pos += packed;
  }
}

/** The x86 BCJ filter undone over b[from..to): CALL/JMP targets back to relative. */
function unBCJ(b, from, to) {
  const MASK = [true, true, true, false, true, false, false, false];
  const BITS = [0, 1, 2, 2, 3, 3, 3, 3];
  let prevMask = 0, prevPos = from - 5;
  if (to - from < 5) return;
  for (let i = from; i <= to - 5; i++) {
    if ((b[i] & 0xFE) !== 0xE8) continue;
    const d = i - prevPos;
    prevMask = d > 3 ? 0 : (prevMask << (d - 1)) & 7;
    if (prevMask !== 0) {
      const t = b[i + 4 - BITS[prevMask]];
      if (!MASK[prevMask] || t === 0 || t === 0xFF) { prevPos = i; prevMask = (prevMask << 1) | 1; continue; }
    }
    prevPos = i;
    if (b[i + 4] === 0 || b[i + 4] === 0xFF) {
      let src = (b[i + 1] | (b[i + 2] << 8) | (b[i + 3] << 16) | (b[i + 4] << 24)) >>> 0, dest;
      for (;;) {
        dest = (src - (i - from + 5)) >>> 0;
        if (prevMask === 0) break;
        const j = BITS[prevMask] * 8, t = (dest >>> (24 - j)) & 0xFF;
        if (t !== 0 && t !== 0xFF) break;
        src = (dest ^ (((1 << (32 - j)) >>> 0) - 1)) >>> 0;
      }
      dest &= 0x01FFFFFF; dest |= (dest & 0x01000000) ? 0xFF000000 : 0; dest >>>= 0;
      b[i + 1] = dest; b[i + 2] = dest >>> 8; b[i + 3] = dest >>> 16; b[i + 4] = dest >>> 24;
      i += 4;
    } else prevMask = (prevMask << 1) | 1;
  }
}

const CHECK_SIZE = [0, 4, 4, 4, 8, 8, 8, 16, 16, 16, 32, 32, 32, 64, 64, 64];

/** The bytes of an .xz file. */
export function xzDecompress(src) {
  const out = new Out(src.length * 4);
  let pos = 0;
  const varint = () => { let v = 0, s = 1; for (;;) { const c = src[pos++]; v += (c & 0x7F) * s; if (!(c & 0x80)) return v; s *= 128; } };
  while (pos < src.length) {
    if (src[pos] === 0) { pos++; continue; }                        // stream padding
    if (src[pos] !== 0xFD || src[pos + 1] !== 0x37 || src[pos + 2] !== 0x7A || src[pos + 3] !== 0x58 || src[pos + 4] !== 0x5A || src[pos + 5] !== 0) throw new Error('xz: not an .xz stream');
    const check = CHECK_SIZE[src[pos + 7] & 15];
    pos += 12;
    for (;;) {
      const hsize = src[pos];
      if (hsize === 0) break;                                        // the index: the blocks are done
      const hend = pos + (hsize + 1) * 4, flags = src[pos + 1];
      pos += 2;
      if (flags & 0x40) varint();                                    // compressed size
      if (flags & 0x80) varint();                                    // uncompressed size
      const filters = [];
      for (let k = 0; k <= (flags & 3); k++) { const id = varint(), n = varint(); filters.push(id); pos += n; }
      const lz = filters[filters.length - 1];
      if (lz !== 0x21 || filters.slice(0, -1).some((f) => f !== 0x04)) throw new Error('xz: filters ' + filters.map((f) => f.toString(16)).join(',') + ' are not supported');
      pos = hend;
      const from = out.n, start = pos;
      pos = lzma2(src, pos, out);
      pos += (4 - ((pos - start) & 3)) & 3;                          // block padding
      pos += check;
      if (filters.length > 1) unBCJ(out.b, from, out.n);
    }
    pos++;                                                           // the index: its records, then its CRC32
    const records = varint();
    for (let k = 0; k < records; k++) { varint(); varint(); }
    while (pos & 3) pos++;
    pos += 4 + 12;                                                   // index CRC32, stream footer
  }
  return out.b.subarray(0, out.n);
}
