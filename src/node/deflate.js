// deflate.js — what makes a deflate stream (raw, zlib's wrapper, gzip's), its checksums and its tables: node's zlib and
// Android's java.util.zip both write with it.
export function deflate(N) {
  const FLUSH = { Z_NO_FLUSH: 0, Z_PARTIAL_FLUSH: 1, Z_SYNC_FLUSH: 2, Z_FULL_FLUSH: 3, Z_FINISH: 4, Z_BLOCK: 5 };

  // ---- checksums ----------------------------------------------------------------------------------
  const CRC = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c; }
  const crc32 = (b, crc = 0) => { crc = ~crc; for (let i = 0; i < b.length; i++) crc = CRC[(crc ^ b[i]) & 255] ^ (crc >>> 8); return ~crc >>> 0; };
  const adler32 = (b, a = 1) => {
    let s1 = a & 0xffff, s2 = a >>> 16;
    for (let i = 0; i < b.length;) { const end = Math.min(b.length, i + 3800); for (; i < end; i++) { s1 += b[i]; s2 += s1; } s1 %= 65521; s2 %= 65521; }
    return ((s2 << 16) | s1) >>> 0;
  };

  // ---- the lengths' and distances' codes: where each starts, its extra bits ----
  const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  const fixedLens = new Uint8Array(288); fixedLens.fill(8, 0, 144); fixedLens.fill(9, 144, 256); fixedLens.fill(7, 256, 280); fixedLens.fill(8, 280, 288);

  // ---- deflate ------------------------------------------------------------------------------------
  // Huffman code lengths (at most `limit` bits) for frequencies `f`: Huffman's own, the frequencies
  // halved until the longest fits.
  const lengths = (f, limit) => {
    const n = f.length, len = new Uint8Array(n);
    let freq = Array.from(f);
    for (;;) {
      const live = []; for (let i = 0; i < n; i++) if (freq[i]) live.push(i);
      if (!live.length) return len;
      if (live.length === 1) { len[live[0]] = 1; return len; }
      const nodes = live.map((s) => ({ w: freq[s], s })), heap = nodes.slice().sort((a, b) => a.w - b.w || a.s - b.s);
      // two queues: the leaves in order, the joined nodes in the order they were made (each heavier than the last)
      const q2 = []; let i1 = 0, i2 = 0;
      const pop = () => (i2 >= q2.length || (i1 < heap.length && heap[i1].w <= q2[i2].w) ? heap[i1++] : q2[i2++]);
      while ((heap.length - i1) + (q2.length - i2) > 1) { const a = pop(), b = pop(); q2.push({ w: a.w + b.w, l: a, r: b }); }
      let max = 0;
      const walk = (t, d) => { if (t.s !== undefined) { len[t.s] = d; if (d > max) max = d; } else { walk(t.l, d + 1); walk(t.r, d + 1); } };
      len.fill(0); walk(q2[q2.length - 1], 0);
      if (max <= limit) return len;
      freq = freq.map((v) => (v ? (v >> 1) | 1 : 0));
    }
  };
  const codesOf = (len) => {
    const count = new Uint16Array(16), next = new Uint16Array(16), out = new Uint16Array(len.length);
    for (const l of len) count[l]++; count[0] = 0;
    for (let b = 1, c = 0; b < 16; b++) { c = (c + count[b - 1]) << 1; next[b] = c; }
    for (let s = 0; s < len.length; s++) if (len[s]) { const c = next[len[s]]++; let r = 0; for (let k = 0; k < len[s]; k++) r |= ((c >> k) & 1) << (len[s] - 1 - k); out[s] = r; }
    return out;
  };
  const lcode = new Uint16Array(259), dcodeOf = (d) => { let i = 0; while (i < 29 && DBASE[i + 1] <= d) i++; return i; };
  for (let l = 3; l <= 258; l++) { let i = 0; while (i < 28 && LBASE[i + 1] <= l) i++; lcode[l] = i; }
  const dcode = new Uint8Array(32769); for (let d = 1; d <= 32768; d++) dcode[d] = dcodeOf(d);
  const CHAIN = [0, 4, 8, 32, 16, 32, 128, 256, 1024, 4096], LAZY = [0, 0, 0, 0, 4, 16, 16, 32, 128, 258];
  class Deflater {
    constructor(level, strategy, wrap, dictionary) {
      this.level = level < 0 ? 6 : level; this.strategy = strategy; this.wrap = wrap;
      this.hist = new Uint8Array(0); this.pend = []; this.pendLen = 0;
      this.out = []; this.bb = 0; this.bc = 0; this.started = false; this.ended = false;
      this.check = wrap === 2 ? 0 : 1; this.total = 0; this.dict = dictionary || null;
      if (this.dict && wrap !== 2) this.hist = this.dict.slice(-32768);
    }
    put(v, n) { this.bb |= v << this.bc; this.bc += n; while (this.bc >= 8) { this.out.push(this.bb & 255); this.bb >>>= 8; this.bc -= 8; } }
    align() { if (this.bc) { this.out.push(this.bb & 255); this.bb = 0; this.bc = 0; } }
    bytes(b) { for (const x of b) this.out.push(x); }
    header() {
      this.started = true;
      if (this.wrap === 1) {
        const cmf = 0x78, lv = this.level < 2 ? 0 : this.level < 6 ? 1 : this.level === 6 ? 2 : 3;
        let flg = (lv << 6) | (this.dict ? 0x20 : 0); flg += 31 - (((cmf << 8) | flg) % 31);
        this.bytes([cmf, flg]);
        if (this.dict) { const a = adler32(this.dict); this.bytes([a >>> 24, (a >>> 16) & 255, (a >>> 8) & 255, a & 255]); }
      } else if (this.wrap === 2) this.bytes([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, this.level === 9 ? 2 : this.strategy >= 2 || this.level < 2 ? 4 : 0, 3]);
    }
    // One block of `data` (its history before `start`): stored, fixed or dynamic, whichever is shortest.
    block(data, start, final) {
      const end = data.length, n = end - start;
      const lits = [], dists = [];                                         // a literal (dist 0) or a match's length and distance
      const lf = new Uint32Array(286), df = new Uint32Array(30);
      if (this.level > 0) {
        const chain = this.strategy === 2 ? 0 : CHAIN[this.level], lazy = LAZY[this.level], rle = this.strategy === 3;
        const head = new Int32Array(32768).fill(-1), prev = new Int32Array(Math.max(1, end));
        const hash = (i) => ((data[i] << 10) ^ (data[i + 1] << 5) ^ data[i + 2]) & 32767;
        for (let i = Math.max(0, start - 32768); i < start && i + 2 < end; i++) { const h = hash(i); prev[i] = head[h]; head[h] = i; }
        const find = (i) => {
          let best = 0, bd = 0;
          if (i + 3 > end) return [0, 0];
          const max = Math.min(258, end - i);
          if (rle) { if (i > 0) { let l = 0; while (l < max && data[i + l] === data[i - 1 + l]) l++; if (l >= 3) return [l, 1]; } return [0, 0]; }
          let j = head[hash(i)], tries = chain;
          while (j >= 0 && i - j <= 32768 && tries-- > 0) {
            if (data[j + best] === data[i + best] && data[j] === data[i]) { let l = 0; while (l < max && data[j + l] === data[i + l]) l++; if (l > best) { best = l; bd = i - j; if (l >= max) break; } }
            j = prev[j];
          }
          return best >= 3 ? [best, bd] : [0, 0];
        };
        const insert = (i) => { if (i + 2 < end) { const h = hash(i); prev[i] = head[h]; head[h] = i; } };
        let i = start;
        while (i < end) {
          let [l, d] = chain || rle ? find(i) : [0, 0];
          if (l && lazy && l < lazy && i + 1 < end) { insert(i); const [l2, d2] = find(i + 1); if (l2 > l) { lits.push(data[i]); dists.push(0); lf[data[i]]++; i++; l = l2; d = d2; } else { lits.push(l); dists.push(d); lf[257 + lcode[l]]++; df[dcode[d]]++; for (let k = 1; k < l; k++) insert(i + k); i += l; continue; } }
          if (l) { lits.push(l); dists.push(d); lf[257 + lcode[l]]++; df[dcode[d]]++; for (let k = 0; k < l; k++) insert(i + k); i += l; }
          else { lits.push(data[i]); dists.push(0); lf[data[i]]++; insert(i); i++; }
        }
      } else for (let i = start; i < end; i++) { lits.push(data[i]); dists.push(0); lf[data[i]]++; }
      lf[256]++;
      const cost = (ll, dl) => { let c = 0; for (let s = 0; s < 286; s++) if (lf[s]) c += lf[s] * (ll[s] + (s > 256 ? LEXT[s - 257] : 0)); for (let s = 0; s < 30; s++) if (df[s]) c += df[s] * (dl[s] + DEXT[s]); return c; };
      // dynamic: its code lengths, run-length coded
      const ll = lengths(lf, 15), dl = lengths(df, 15);
      if (!dl.some((x) => x)) dl[0] = 1;
      let hlit = 286; while (hlit > 257 && !ll[hlit - 1]) hlit--;
      let hdist = 30; while (hdist > 1 && !dl[hdist - 1]) hdist--;
      const seq = [...ll.subarray(0, hlit), ...dl.subarray(0, hdist)], rl = [];
      for (let i = 0; i < seq.length;) {
        const v = seq[i]; let r = 1; while (i + r < seq.length && seq[i + r] === v) r++;
        if (v === 0 && r >= 3) { const k = Math.min(r, 138); rl.push(k >= 11 ? [18, k - 11, 7] : [17, k - 3, 3]); i += k; }
        else if (v !== 0 && r >= 4) { rl.push([v, 0, 0]); const k = Math.min(r - 1, 6); rl.push([16, k - 3, 2]); i += 1 + k; }
        else { rl.push([v, 0, 0]); i++; }
      }
      const cf = new Uint32Array(19); for (const [s] of rl) cf[s]++;
      const cl = lengths(cf, 7);
      let hclen = 19; while (hclen > 4 && !cl[ORDER[hclen - 1]]) hclen--;
      let dyn = 17 + hclen * 3 + cost(ll, dl); for (const [s, , eb] of rl) dyn += cl[s] + eb;
      const fl = fixedLens, fd = new Uint8Array(30).fill(5), fix = 3 + cost(fl, fd);
      const stored = (this.bc + 3 + 7 & ~7) - this.bc + 32 + 8 * n + 40 * Math.floor(Math.max(0, n - 1) / 65535);
      const writeSyms = (lcodes, llen, dcodes, dlen) => {
        for (let k = 0; k < lits.length; k++) {
          if (!dists[k]) { this.put(lcodes[lits[k]], llen[lits[k]]); continue; }
          const l = lits[k], d = dists[k], lc = lcode[l], dc = dcode[d];
          this.put(lcodes[257 + lc], llen[257 + lc]); if (LEXT[lc]) this.put(l - LBASE[lc], LEXT[lc]);
          this.put(dcodes[dc], dlen[dc]); if (DEXT[dc]) this.put(d - DBASE[dc], DEXT[dc]);
        }
        this.put(lcodes[256], llen[256]);
      };
      if (this.level === 0 || (stored < fix && stored < dyn && this.strategy !== 4)) {
        let at = start;
        do { const k = Math.min(65535, end - at), last = final && at + k >= end; this.put(last ? 1 : 0, 3); this.align(); this.bytes([k & 255, k >> 8, ~k & 255, (~k >> 8) & 255]); this.bytes(data.subarray(at, at + k)); at += k; } while (at < end);
      } else if (fix <= dyn || this.strategy === 4) { this.put(final ? 3 : 2, 3); writeSyms(codesOf(fl), fl, codesOf(fd), fd); }
      else {
        this.put(final ? 5 : 4, 3); this.put(hlit - 257, 5); this.put(hdist - 1, 5); this.put(hclen - 4, 4);
        for (let k = 0; k < hclen; k++) this.put(cl[ORDER[k]], 3);
        const cc = codesOf(cl); for (const [s, x, eb] of rl) { this.put(cc[s], cl[s]); if (eb) this.put(x, eb); }
        writeSyms(codesOf(ll), ll, codesOf(dl), dl);
      }
    }
    // Input taken, its blocks written as far as `flush` asks; the bytes made since.
    write(b, flush) {
      if (this.ended) return [];
      if (!this.started) this.header();
      if (b.length) {
        this.pend.push(b); this.pendLen += b.length;
        if (this.wrap === 1) this.check = adler32(b, this.check); else if (this.wrap === 2) { this.check = crc32(b, this.check); this.total += b.length; }
      }
      const BLOCK = 65536, finish = flush === FLUSH.Z_FINISH;
      while (this.pendLen >= BLOCK || (flush !== FLUSH.Z_NO_FLUSH && this.pendLen > 0) || (finish && !this.ended)) {
        const all = new Uint8Array(this.pendLen); let at = 0; for (const p of this.pend) { all.set(p, at); at += p.length; }
        const take = Math.min(all.length, BLOCK), cur = all.subarray(0, take), rest = all.subarray(take);
        const data = new Uint8Array(this.hist.length + cur.length); data.set(this.hist); data.set(cur, this.hist.length);
        const last = finish && !rest.length;
        this.block(data, this.hist.length, last);
        this.hist = data.slice(Math.max(0, data.length - 32768));
        this.pend = rest.length ? [rest] : []; this.pendLen = rest.length;
        if (last) this.ended = true;
      }
      if (finish) {
        this.align();
        if (this.wrap === 1) this.bytes([this.check >>> 24, (this.check >>> 16) & 255, (this.check >>> 8) & 255, this.check & 255]);
        else if (this.wrap === 2) { const c = this.check, t = this.total >>> 0; this.bytes([c & 255, (c >>> 8) & 255, (c >>> 16) & 255, c >>> 24, t & 255, (t >>> 8) & 255, (t >>> 16) & 255, t >>> 24]); }
      } else if (flush === FLUSH.Z_SYNC_FLUSH || flush === FLUSH.Z_FULL_FLUSH) {
        this.put(0, 3); this.align(); this.bytes([0, 0, 0xff, 0xff]);
        if (flush === FLUSH.Z_FULL_FLUSH) this.hist = new Uint8Array(0);
      } else if (flush === FLUSH.Z_PARTIAL_FLUSH || flush === FLUSH.Z_BLOCK) { if (this.bc) { this.put(2, 3); this.put(0, 7); this.align(); } }
      const out = Uint8Array.from(this.out); this.out = [];
      return out.length ? [out] : [];
    }
  }
  Object.assign(N, { deflating: { crc32, adler32, LBASE, LEXT, DBASE, DEXT, ORDER, fixedLens, Deflater } });
}
