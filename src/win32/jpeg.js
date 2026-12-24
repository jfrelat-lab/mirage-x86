// jpeg.js — a JPEG image decoded to 0x00RRGGBB pixels, in plain JavaScript and at once: a Windows call answers
// before it returns, where a page's own decoder answers later. Baseline and extended sequential Huffman images of 8
// bits, grey or YCbCr, any sampling, restart intervals; a progressive or a CMYK one gives null, as does a broken one.
// Chroma is replicated to its luma's pixels, the conversion JFIF's.

const ZIGZAG = Uint8Array.of(0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15,
  23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63);
// COS[8 u + x]: C(u) / 2 cos((2x + 1) u pi / 16).
const COS = Float64Array.from({ length: 64 }, (_, i) => (i < 8 ? Math.SQRT1_2 : 1) / 2 * Math.cos((2 * (i & 7) + 1) * (i >> 3) * Math.PI / 16));

/** A code's table: for each length, the first code, the last one and where its values begin. */
const huffman = (counts, values) => {
  const min = new Int32Array(17), max = new Int32Array(17).fill(-1), at = new Int32Array(17);
  for (let l = 1, code = 0, k = 0; l <= 16; l++, code <<= 1) { min[l] = code; at[l] = k; k += counts[l - 1]; code += counts[l - 1]; if (counts[l - 1]) max[l] = code - 1; }
  return { min, max, at, values };
};

const idct = (c, out, at, stride) => {
  const t = new Float64Array(64);
  for (let v = 0; v < 8; v++) for (let x = 0; x < 8; x++) { let s = 0; for (let u = 0; u < 8; u++) s += c[8 * v + u] * COS[8 * u + x]; t[8 * v + x] = s; }
  for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) { let s = 0; for (let v = 0; v < 8; v++) s += t[8 * v + x] * COS[8 * v + y]; out[at + stride * y + x] = Math.round(s + 128); }   // a clamped array
};

/** The image in `b`: { w, h, px }, or null. */
export function decodeJPEG(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const quant = [], dc = [], ac = [], u16 = (p) => b[p] << 8 | b[p + 1];
  let frame = null, restart = 0, p = 2, scanned = false;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) { p++; continue; }
    const m = b[p + 1]; if (m === 0xff) { p++; continue; }
    if (m === 0xd9) break;
    if (m === 0 || m === 1 || (m >= 0xd0 && m <= 0xd8)) { p += 2; continue; }
    const end = p + 2 + u16(p + 2); let q = p + 4;
    if (end > b.length) return null;
    if (m === 0xdb) while (q < end) {
      const wide = b[q] >> 4, t = quant[b[q++] & 15] = new Uint16Array(64);
      for (let i = 0; i < 64; i++) { t[ZIGZAG[i]] = wide ? u16(q) : b[q]; q += wide ? 2 : 1; }
    } else if (m === 0xc4) while (q < end) {
      const id = b[q++], counts = b.subarray(q, q + 16), n = counts.reduce((s, c) => s + c, 0);
      (id >> 4 ? ac : dc)[id & 15] = huffman(counts, b.subarray(q + 16, q + 16 + n)); q += 16 + n;
    } else if (m === 0xc0 || m === 0xc1) {
      frame = { h: u16(q + 1), w: u16(q + 3), comps: Array.from({ length: b[q + 5] }, (_, i) => ({ id: b[q + 6 + 3 * i], H: b[q + 7 + 3 * i] >> 4, V: b[q + 7 + 3 * i] & 15, tq: b[q + 8 + 3 * i] })) };
      if (b[q] !== 8 || !frame.w || !frame.h || ![1, 3].includes(frame.comps.length) || frame.comps.some((c) => !c.H || !c.V || c.H > 4 || c.V > 4)) return null;
      frame.H = Math.max(...frame.comps.map((c) => c.H)); frame.V = Math.max(...frame.comps.map((c) => c.V));
      for (const c of frame.comps) {
        c.stride = Math.ceil(frame.w / (8 * frame.H)) * c.H * 8; c.rows = Math.ceil(frame.h / (8 * frame.V)) * c.V * 8;
        c.data = new Uint8ClampedArray(c.stride * c.rows).fill(128);
      }
    } else if (m >= 0xc2 && m <= 0xcf && m !== 0xc8 && m !== 0xcc) return null;
    else if (m === 0xdd) restart = u16(q);
    else if (m === 0xda) {
      if (!frame) return null;
      const comps = Array.from({ length: b[q] }, (_, i) => { const c = frame.comps.find((k) => k.id === b[q + 1 + 2 * i]); if (c) { c.dc = dc[b[q + 2 + 2 * i] >> 4]; c.ac = ac[b[q + 2 + 2 * i] & 15]; } return c; });
      if (comps.some((c) => !c || !c.dc || !c.ac || !quant[c.tq])) return null;
      p = scan(b, end, frame, comps, quant, restart); scanned = true;
      if (p < 0) return null;
      continue;
    }
    p = end;
  }
  if (!frame || !scanned) return null;
  const { w, h, comps: [Y, U, V] } = frame, px = new Uint32Array(w * h), out = new Uint8ClampedArray(3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const at = (c) => c.data[Math.floor(y * c.V / frame.V) * c.stride + Math.floor(x * c.H / frame.H)], l = at(Y);
    if (!U) { px[y * w + x] = l * 0x10101; continue; }
    const cb = at(U) - 128, cr = at(V) - 128;
    out[0] = l + 1.402 * cr; out[1] = l - 0.344136 * cb - 0.714136 * cr; out[2] = l + 1.772 * cb;
    px[y * w + x] = out[0] << 16 | out[1] << 8 | out[2];
  }
  return { w, h, px };
}

/** One scan's blocks from `p` on into their components' planes; where it ends, or -1. */
function scan(b, p, frame, comps, quant, restart) {
  let bits = 0, n = 0;
  const bit = () => {
    if (!n) {
      if (p >= b.length || (b[p] === 0xff && b[p + 1] !== 0)) bits = 0;       // past the data: zeros, as libjpeg
      else { bits = b[p]; p += b[p] === 0xff ? 2 : 1; }
      n = 8;
    }
    return bits >> --n & 1;
  };
  const code = (t) => { for (let l = 1, c = 0; l <= 16; l++) { c = c << 1 | bit(); if (c <= t.max[l]) return t.values[t.at[l] + c - t.min[l]]; } return -1; };
  const signed = (s) => { let v = 0; for (let i = 0; i < s; i++) v = v << 1 | bit(); return s && v < 1 << (s - 1) ? v - (1 << s) + 1 : v; };
  const block = new Float64Array(64);
  const decode = (c, bx, by) => {
    const q = quant[c.tq], s = code(c.dc); if (s < 0 || s > 15) return false;
    block.fill(0); c.pred += signed(s); block[0] = c.pred * q[0];
    for (let k = 1; k < 64; k++) {
      const rs = code(c.ac); if (rs < 0) return false;
      const r = rs >> 4, z = rs & 15;
      if (!z) { if (r < 15) break; k += 15; continue; }
      k += r; if (k > 63) return false;
      block[ZIGZAG[k]] = signed(z) * q[ZIGZAG[k]];
    }
    if (8 * bx < c.stride && 8 * by < c.rows) idct(block, c.data, 8 * by * c.stride + 8 * bx, c.stride);
    return true;
  };
  // One component alone: its own blocks, those that hold a pixel; several: the interleaved units.
  const one = comps.length === 1 ? comps[0] : null;
  const across = one ? Math.ceil(frame.w * one.H / frame.H / 8) : Math.ceil(frame.w / (8 * frame.H));
  const down = one ? Math.ceil(frame.h * one.V / frame.V / 8) : Math.ceil(frame.h / (8 * frame.V));
  for (const c of comps) c.pred = 0;
  for (let i = 0; i < across * down; i++) {
    if (restart && i && i % restart === 0) {
      n = 0; while (p < b.length && !(b[p] === 0xff && b[p + 1] >= 0xd0 && b[p + 1] <= 0xd9)) p++;
      if (b[p + 1] !== 0xd9) p += 2;
      for (const c of comps) c.pred = 0;
    }
    const mx = i % across, my = Math.floor(i / across);
    if (one) { if (!decode(one, mx, my)) return -1; } else for (const c of comps) for (let v = 0; v < c.V; v++) for (let u = 0; u < c.H; u++) if (!decode(c, mx * c.H + u, my * c.V + v)) return -1;
  }
  return p;
}
