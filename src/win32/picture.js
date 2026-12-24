// picture.js — oleaut32's pictures (OleLoadPicture) for MIRAGE-WIN32: an IPicture on a bitmap read from a stream, JPEG
// (jpeg.js) or BMP. The 64K intros and demos of the 2000s keep their images so, Windows having the decoder: Debris
// (farbrausch, 2007) stops at its first scene without. GIF, WMF and icons are refused, as a broken file is.
import { decodeJPEG } from './jpeg.js';

const S_OK = 0, E_NOTIMPL = 0x80004001, E_NOINTERFACE = 0x80004002, E_POINTER = 0x80004003, INVALID_PICTURE = 0x800a01e1;
const METHODS = 'QueryInterface:pp AddRef: Release: get_Handle:p get_hPal:p get_Type:p get_Width:p get_Height:p Render:piiiiiiiip set_hPal:u get_CurDC:p SelectPicture:ppp get_KeepOriginalFormat:p put_KeepOriginalFormat:u PictureChanged: SaveAsFile:pup get_Attributes:p'
  .split(' ').map((t) => t.split(':'));
const IIDS = new Set(['0:0:c0:46000000', '7bf80980:101abf32:aa00bb8b:ab0c3000']);   // IUnknown, IPicture
const himetric = (n) => Math.round(n * 2540 / 96);

/** oleaut32's part: `gdi32` its functions, `st` the window system's state, `streamBytes` (stream.js) an IStream's rest. */
export function pictureApis(st, gdi32, streamBytes) {
  const objs = new Map(); let vt = 0;
  const o = (p) => objs.get(p >>> 0);
  const make = (x, hbm) => {
    if (!vt) { const mod = x.win.load('oleaut32.dll'); vt = x.win.heapAlloc(4 * METHODS.length); METHODS.forEach(([n], i) => x.w32(vt + 4 * i, mod.exports.get(`IPicture::${n}`))); }
    const p = x.win.heapAlloc(8), { w, h } = st.gdi.get(hbm);
    x.w32(p, vt); objs.set(p, { hbm, w, h, dc: 0, ref: 1 }); return p;
  };
  const bitmap = (x, b) => {
    const jpeg = decodeJPEG(b); if (jpeg) return st.newHandle('bitmap', jpeg);
    if (b[0] !== 0x42 || b[1] !== 0x4d || b.length < 54) return 0;            // "BM": a BITMAPFILEHEADER, its bits at bfOffBits
    const p = x.win.heapAlloc(b.length); x.write(p, b);
    const h = gdi32.CreateDIBitmap[1](x, 0, p + 14, 4, p + x.r32(p + 10), p + 14, 0);
    x.win.heapFree(p); return h;
  };
  const load = (x, stream, n, iid, pp) => {
    if (!pp) return E_POINTER;
    x.w32(pp, 0);
    const b = streamBytes(x, stream, n), hbm = b ? bitmap(x, b) : 0;
    if (!hbm) return INVALID_PICTURE;
    x.w32(pp, make(x, hbm)); return S_OK;
  };
  const IMPL = {
    QueryInterface: (x, self, riid, pp) => {
      if (!IIDS.has([0, 4, 8, 12].map((k) => (x.r32(riid + k) >>> 0).toString(16)).join(':'))) { x.w32(pp, 0); return E_NOINTERFACE; }
      o(self).ref++; x.w32(pp, self); return S_OK;
    },
    AddRef: (x, self) => ++o(self).ref,
    Release: (x, self) => {
      const s = o(self); if (!s) return 0;
      if (--s.ref) return s.ref;
      objs.delete(self >>> 0); gdi32.DeleteObject[1](x, s.hbm); x.win.heapFree(self); return 0;
    },
    get_Handle: (x, self, p) => { x.w32(p, o(self).hbm); return S_OK; }, get_hPal: (x, self, p) => { x.w32(p, 0); return S_OK; }, set_hPal: () => S_OK,
    get_Type: (x, self, p) => { x.w16(p, 1); return S_OK; },                  // PICTYPE_BITMAP
    get_Width: (x, self, p) => { x.w32(p, himetric(o(self).w)); return S_OK; }, get_Height: (x, self, p) => { x.w32(p, himetric(o(self).h)); return S_OK; },
    // The source in HIMETRIC, its y upwards from the picture's bottom: (0, height, width, -height) is all of it, upright.
    Render: (x, self, hdc, dx, dy, dw, dh, sx, sy, sw, sh) => {
      const s = o(self), dc = gdi32.CreateCompatibleDC[1](x, hdc), pxl = (v) => Math.round(v * 96 / 2540);
      gdi32.SelectObject[1](x, dc, s.hbm);
      const ok = gdi32.StretchBlt[1](x, hdc, dx, dy, dw, dh, dc, pxl(sx), s.h - pxl(sy), pxl(sw), -pxl(sh), 0xcc0020);
      gdi32.DeleteDC[1](x, dc); return ok ? S_OK : 0x80004005;
    },
    get_CurDC: (x, self, p) => { x.w32(p, o(self).dc); return S_OK; },
    // The picture into a DC; the one it was in and its bitmap given back. With no DC: out of the one it is in.
    SelectPicture: (x, self, hdc, pdc, pbm) => {
      const s = o(self); if (pdc) x.w32(pdc, s.dc); if (pbm) x.w32(pbm, s.hbm);
      if (hdc) gdi32.SelectObject[1](x, hdc, s.hbm);
      s.dc = hdc; return S_OK;
    },
    get_KeepOriginalFormat: (x, self, p) => { x.w32(p, 0); return S_OK; }, put_KeepOriginalFormat: () => S_OK, PictureChanged: () => S_OK, SaveAsFile: () => E_NOTIMPL,
    get_Attributes: (x, self, p) => { x.w32(p, 0); return S_OK; },
  };
  const fns = {
    OleLoadPicture: ['piupp', (x, s, n, run, iid, pp) => load(x, s, n, iid, pp), { ordinal: 418 }],
    OleLoadPictureEx: ['piupuuup', (x, s, n, run, iid, w, h, f, pp) => load(x, s, n, iid, pp), { ordinal: 401 }],
  };
  let ord = 4000;
  for (const [n, sig] of METHODS) fns[`IPicture::${n}`] = ['p' + sig, IMPL[n], { ordinal: ord++ }];
  return fns;
}
