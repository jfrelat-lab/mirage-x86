// bzip2.js — a bzip2 decompressor, for an OASIS `tar` layer published as .tar.bz2 (a page has no bzip2 of
// its own; Node's zlib neither). Streams concatenated one after another are read as one (pbzip2's output).
//
// A block: its CRC, the Burrows-Wheeler origin pointer, the bytes it uses, up to six Huffman tables chosen
// every 50 symbols, then move-to-front and run-length (RUNA/RUNB) symbols. Undone: the inverse BWT, then
// the first run-length stage (four equal bytes and a count). Each block's CRC and the stream's are checked.

const CRC = new Uint32Array(256);
for (let i = 0; i < 256; i++) { let c = i << 24; for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1; CRC[i] = c >>> 0; }

export function bunzip2(src) {
  let pos = 0, buf = 0, have = 0;
  const bits = (n) => {
    while (have < n) { if (pos >= src.length) throw new Error('bzip2: truncated'); buf = ((buf << 8) | src[pos++]) >>> 0; have += 8; }
    have -= n; return (buf >>> have) & ((1 << n) - 1);
  };
  const out = []; let total = 0;
  let chunk = new Uint8Array(1 << 20), at = 0;
  const put = (b) => { if (at === chunk.length) { out.push(chunk); total += at; chunk = new Uint8Array(1 << 20); at = 0; } chunk[at++] = b; };

  while (pos < src.length) {
    if (bits(8) !== 0x42 || bits(8) !== 0x5a || bits(8) !== 0x68) {
      if (out.length || at) break;                                       // trailing bytes after a stream
      throw new Error('bzip2: not a bzip2 stream');
    }
    const level = bits(8) - 0x30;
    if (level < 1 || level > 9) throw new Error('bzip2: bad block size');
    const tt = new Uint32Array(level * 100000);
    let streamCrc = 0;
    for (;;) {
      const m1 = bits(24), m2 = bits(24);
      if (m1 === 0x177245 && m2 === 0x385090) {                          // end of stream
        const want = ((bits(16) << 16) | bits(16)) >>> 0;
        if (want !== streamCrc) throw new Error('bzip2: stream CRC mismatch');
        have -= have % 8;                                                 // byte-aligned: another stream may follow
        break;
      }
      if (m1 !== 0x314159 || m2 !== 0x265359) throw new Error('bzip2: bad block header');
      const blockCrc = ((bits(16) << 16) | bits(16)) >>> 0;
      if (bits(1)) throw new Error('bzip2: randomised blocks are not supported');
      const origPtr = bits(24);
      // The bytes the block uses.
      const used = bits(16), seqToUnseq = [];
      for (let i = 0; i < 16; i++) if (used & (0x8000 >> i)) { const w = bits(16); for (let j = 0; j < 16; j++) if (w & (0x8000 >> j)) seqToUnseq.push(i * 16 + j); }
      if (!seqToUnseq.length) throw new Error('bzip2: no symbols');
      const alpha = seqToUnseq.length + 2, EOB = alpha - 1;
      const nGroups = bits(3), nSel = bits(15);
      if (nGroups < 2 || nGroups > 6 || nSel < 1) throw new Error('bzip2: bad tables');
      const mtfG = [0, 1, 2, 3, 4, 5].slice(0, nGroups), selectors = new Uint8Array(nSel);
      for (let i = 0; i < nSel; i++) {
        let j = 0; while (bits(1)) if (++j >= nGroups) throw new Error('bzip2: bad selector');
        const v = mtfG[j]; mtfG.splice(j, 1); mtfG.unshift(v); selectors[i] = v;
      }
      // The Huffman tables: delta-coded lengths, then bzip2's limit/base/perm decoding tables.
      const tables = [];
      for (let t = 0; t < nGroups; t++) {
        const len = new Uint8Array(alpha);
        let cur = bits(5);
        for (let i = 0; i < alpha; i++) {
          for (;;) { if (cur < 1 || cur > 20) throw new Error('bzip2: bad code length'); if (!bits(1)) break; cur += bits(1) ? -1 : 1; }
          len[i] = cur;
        }
        let minLen = 32, maxLen = 0;
        for (const l of len) { if (l < minLen) minLen = l; if (l > maxLen) maxLen = l; }
        const perm = new Uint16Array(alpha), base = new Int32Array(23), limit = new Int32Array(23);
        let pp = 0;
        for (let l = minLen; l <= maxLen; l++) for (let j = 0; j < alpha; j++) if (len[j] === l) perm[pp++] = j;
        for (let j = 0; j < alpha; j++) base[len[j] + 1]++;
        for (let l = 1; l < 23; l++) base[l] += base[l - 1];
        let vec = 0;
        for (let l = minLen; l <= maxLen; l++) { vec += base[l + 1] - base[l]; limit[l] = vec - 1; vec <<= 1; }
        for (let l = minLen + 1; l <= maxLen; l++) base[l] = ((limit[l - 1] + 1) << 1) - base[l];
        tables.push({ minLen, maxLen, perm, base, limit });
      }
      // Symbols: move-to-front indices with runs of the front byte as RUNA/RUNB digits.
      const mtf = Uint8Array.from({ length: 256 }, (_, i) => i), counts = new Int32Array(256);
      let n = 0, sel = 0, left = 0, tab = null, run = 0, runWeight = 1;
      for (;;) {
        if (!left) { if (sel >= nSel) throw new Error('bzip2: out of selectors'); tab = tables[selectors[sel++]]; left = 50; }
        left--;
        let zn = tab.minLen, zv = bits(zn);
        while (zn <= tab.maxLen && zv > tab.limit[zn]) { zn++; zv = (zv << 1) | bits(1); }
        if (zn > tab.maxLen) throw new Error('bzip2: bad code');
        const sym = tab.perm[zv - tab.base[zn]];
        if (sym <= 1) { run += sym === 0 ? runWeight : 2 * runWeight; runWeight <<= 1; if (run > tt.length) throw new Error('bzip2: run overflows the block'); continue; }
        if (run) {
          const b = seqToUnseq[mtf[0]];
          if (n + run > tt.length) throw new Error('bzip2: block overflow');
          counts[b] += run; tt.fill(b, n, n + run); n += run; run = 0; runWeight = 1;
        }
        if (sym === EOB) break;
        const k = sym - 1, v = mtf[k];
        mtf.copyWithin(1, 0, k); mtf[0] = v;
        const b = seqToUnseq[v];
        if (n >= tt.length) throw new Error('bzip2: block overflow');
        counts[b]++; tt[n++] = b;
      }
      if (origPtr >= n) throw new Error('bzip2: bad origin pointer');
      // The inverse Burrows-Wheeler transform: each entry's successor in its high 24 bits.
      const start = new Int32Array(256);
      for (let i = 0, s = 0; i < 256; i++) { start[i] = s; s += counts[i]; }
      for (let i = 0; i < n; i++) { const b = tt[i] & 0xff; tt[start[b]++] |= i << 8; }
      let t = tt[origPtr] >>> 8, crc = 0xffffffff, last = -1, same = 0;
      for (let i = 0; i < n; i++) {
        t = tt[t]; const b = t & 0xff; t >>>= 8;
        if (same === 4) {                                                 // the count after four equal bytes
          for (let r = 0; r < b; r++) { put(last); crc = ((crc << 8) ^ CRC[((crc >>> 24) ^ last) & 0xff]) >>> 0; }
          same = 0; last = -1; continue;
        }
        if (b === last) same++; else { same = 1; last = b; }
        put(b); crc = ((crc << 8) ^ CRC[((crc >>> 24) ^ b) & 0xff]) >>> 0;
      }
      crc = ~crc >>> 0;
      if (crc !== blockCrc) throw new Error('bzip2: block CRC mismatch');
      streamCrc = (((streamCrc << 1) | (streamCrc >>> 31)) ^ crc) >>> 0;
    }
  }
  const res = new Uint8Array(total + at);
  let o = 0; for (const c of out) { res.set(c, o); o += c.length; } res.set(chunk.subarray(0, at), o);
  return res;
}
