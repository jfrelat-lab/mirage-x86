// vfw.js — AVIFile (avifil32.dll), and the capture and compression DLLs beside it: what OpenCV 0.9.7 and 1.1 import to
// read a video file, as ASD's Lifeforce does for its faces, and AVS for its player effect.
//
// A file of the program's disk that avi.js decodes: its video stream, each frame given as a DIB of 24 bits. A file it does
// not decode is refused when opened (AVIERR_BADFORMAT). No camera, no compressor, no file written.
import { parseAvi, decodeFrame, decodeCram16 } from './avi.js';

const FILEOPEN = 0x8004406f, BADFORMAT = 0x80044066, NODATA = 0x80044073, VIDS = 0x73646976;

export function vfwApis(st) {
  const things = new Map(); let next = 0xa0100;                          // files and streams: { avi, refs }; frame readers: { avi, at, px, dib }
  const keep = (o) => { next += 0x10; things.set(next, o); return next; };
  const open = (x, name, out) => {
    x.w32(out, 0);
    const f = st.diskFile(x.str(name)); if (!f || !f.bytes) return FILEOPEN;
    const avi = parseAvi(f.bytes.subarray(0, f.size)); if (!avi) return BADFORMAT;
    x.w32(out, keep({ avi, refs: 1 })); return 0;
  };
  const release = (x, h) => { const o = things.get(h); if (!o) return 0; if (--o.refs <= 0) things.delete(h); return Math.max(0, o.refs); };
  const pictures = (avi) => (avi.pictures ||= avi.frames.filter((f) => f.kind !== 'pc').length);
  /** Frame `n` of a reader as a 24-bit DIB in its block: decoded on from the last one, or from the start to go back. */
  const frame = (x, g, n) => {
    const { avi } = g, { w, h } = avi, stride = (3 * w + 3) & ~3, deep = avi.codec === 'cram16';
    if (n < 0 || n >= pictures(avi)) return 0;
    if (g.px === null || n < g.at) { g.px = deep ? new Uint16Array(w * h) : new Uint8Array(w * h); g.pal = avi.palette.slice(); g.at = -1; g.k = 0; }
    while (g.at < n) { const f = avi.frames[g.k++]; if (deep) decodeCram16(f.data, g.px, w, h); else decodeFrame(f, g.px, w, h, g.pal); if (f.kind !== 'pc') g.at++; }
    const bits = new Uint8Array(stride * h);
    for (let y = 0; y < h; y++) for (let i = 0, o = (h - 1 - y) * stride; i < w; i++, o += 3) {
      const p = g.px[y * w + i], c = deep ? 0 : g.pal[p];
      if (deep) { const r = (p >> 10) & 31, v = (p >> 5) & 31, b = p & 31; bits[o] = (b << 3) | (b >> 2); bits[o + 1] = (v << 3) | (v >> 2); bits[o + 2] = (r << 3) | (r >> 2); }
      else { bits[o] = c; bits[o + 1] = c >> 8; bits[o + 2] = c >> 16; }
    }
    if (!g.dib) {
      g.dib = x.win.heapAlloc(40 + bits.length);
      [40, w, h, 1 | (24 << 16), 0, bits.length, 0, 0, 0, 0].forEach((v, i) => x.w32(g.dib + 4 * i, v));
    }
    x.write(g.dib + 40, bits); return g.dib;
  };
  const avifil32 = {
    AVIFileInit: ['', () => 0], AVIFileExit: ['', () => 0],
    AVIFileOpenA: ['ppup', (x, out, name, mode) => (mode & 0x1003 ? (x.w32(out, 0), FILEOPEN) : open(x, name, out))],   // OF_WRITE, OF_READWRITE, OF_CREATE
    AVIFileGetStream: ['ppui', (x, h, out, type, n) => {                   // the file itself, held once more: it has one video stream
      const o = things.get(h); x.w32(out, 0); if (!o || n !== 0 || (type && type !== VIDS)) return NODATA;
      o.refs++; x.w32(out, h); return 0;
    }],
    AVIStreamOpenFromFileA: ['ppuiup', (x, out, name, type, n) => { if (type !== VIDS && type !== 0) { x.w32(out, 0); return NODATA; } return n ? NODATA : open(x, name, out); }],
    AVIFileRelease: ['p', release], AVIStreamRelease: ['p', release],
    AVIStreamLength: ['p', (x, h) => { const o = things.get(h); return o ? pictures(o.avi) : -1; }],
    AVIStreamInfoA: ['ppi', (x, h, p, size) => {                           // AVISTREAMINFO: fccType, fccHandler, ..., dwScale 20, dwRate 24, dwLength 32, rcFrame 52
      const o = things.get(h); if (!o) return BADFORMAT;
      const b = new Uint8Array(140), d = new DataView(b.buffer), { avi } = o;
      d.setUint32(0, VIDS, true); d.setUint32(4, avi.handler, true); d.setUint32(20, avi.usPerFrame, true); d.setUint32(24, 1000000, true); d.setUint32(32, pictures(avi), true);
      d.setInt32(60, avi.w, true); d.setInt32(64, avi.h, true); d.setInt32(44, -1, true);
      x.write(p, b.subarray(0, Math.min(140, size))); return 0;
    }],
    AVIStreamGetFrameOpen: ['pp', (x, h, want) => {                       // a format wanted: 24 bits only, at the file's size
      const o = things.get(h); if (!o) return 0;
      if (want && want !== 1 && ((x.r32(want + 12) >>> 16) !== 24 || (x.r32(want + 4) && (x.r32(want + 4) | 0) !== o.avi.w))) return 0;
      return keep({ avi: o.avi, at: -1, k: 0, px: null, pal: null, dib: 0 });
    }],
    AVIStreamGetFrame: ['pi', (x, h, n) => { const g = things.get(h); return g && 'dib' in g ? frame(x, g, n | 0) : 0; }],
    AVIStreamGetFrameClose: ['p', (x, h) => { const g = things.get(h); if (g && g.dib) x.win.heapFree(g.dib); things.delete(h); return 0; }],
  };
  return {
    avifil32,
    avicap32: { capGetDriverDescriptionA: ['upipi', () => 0], capCreateCaptureWindowA: ['puiiiipi', () => 0] },   // no camera
    msvfw32: { ICOpen: ['uuu', () => 0], ICClose: ['p', () => 0], ICSendMessage: ['puuu', () => -8] },             // no codec: ICERR_BADHANDLE
  };
}
