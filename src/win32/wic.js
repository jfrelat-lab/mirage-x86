// wic.js -- the Windows Imaging Component (windowscodecs.dll) as far as programs here use it: a picture's file opened by
// its name, its frame, its pixels copied out, converted to another format on the way. Unity 2019's settings window
// reads its banner so. PNG is the one format decoded; for another, the error Windows gives with no decoder for a
// file (WINCODEC_ERR_COMPONENTNOTFOUND). A method nothing here has called yet throws, by name.
//
// The vtables are wincodec.h's: each method's 32-bit words after `this`.

import { inflateAt } from '../wise.js';

const S_OK = 0, S_FALSE = 1, E_NOINTERFACE = 0x80004002, E_INVALIDARG = 0x80070057, FILE_NOT_FOUND = 0x80070002;
const COMPONENT_NOT_FOUND = 0x88982f50, BAD_IMAGE = 0x88982f60, FRAME_MISSING = 0x88982f62, UNSUPPORTED_PIXELS = 0x88982f80, INSUFFICIENT_BUFFER = 0x88982f8c;
const UNK = 'QueryInterface:2 AddRef:0 Release:0', SOURCE = `${UNK} GetSize:2 GetPixelFormat:1 GetResolution:2 CopyPalette:1 CopyPixels:4`;
const METHODS = {
  IWICImagingFactory: `${UNK} CreateDecoderFromFilename:5 CreateDecoderFromStream:4 CreateDecoderFromFileHandle:4 CreateComponentInfo:2 CreateDecoder:3 CreateEncoder:3 ` +
    'CreatePalette:1 CreateFormatConverter:1 CreateBitmapScaler:1 CreateBitmapClipper:1 CreateBitmapFlipRotator:1 CreateStream:1 CreateColorContext:1 CreateColorTransformer:1 ' +
    'CreateBitmap:5 CreateBitmapFromSource:3 CreateBitmapFromSourceRect:6 CreateBitmapFromMemory:7 CreateBitmapFromHBITMAP:4 CreateBitmapFromHICON:2 ' +
    'CreateComponentEnumerator:3 CreateFastMetadataEncoderFromDecoder:2 CreateFastMetadataEncoderFromFrameDecode:2 CreateQueryWriter:3 CreateQueryWriterFromReader:3',
  IWICBitmapDecoder: `${UNK} QueryCapability:2 Initialize:2 GetContainerFormat:1 GetDecoderInfo:1 CopyPalette:1 GetMetadataQueryReader:1 GetPreview:1 GetColorContexts:3 GetThumbnail:1 GetFrameCount:1 GetFrame:2`,
  IWICBitmapFrameDecode: `${SOURCE} GetMetadataQueryReader:1 GetColorContexts:3 GetThumbnail:1`,
  IWICFormatConverter: `${SOURCE} Initialize:7 CanConvert:3`,
};
const IUNKNOWN = '00000000-0000-0000-c000-000000000046', ISOURCE = '00000120-a8f2-4877-ba0a-fd2b6645fb94';
const IIDS = {
  IWICImagingFactory: ['ec5ec8a9-c395-4314-9c77-54d7a935ff70'], IWICBitmapDecoder: ['9edde9e7-8dee-47ea-99df-e6faf2ed44bf'],
  IWICBitmapFrameDecode: ['3b16811b-6a43-4ec9-a813-3d930c13b940', ISOURCE], IWICFormatConverter: ['00000301-a8f2-4877-ba0a-fd2b6645fb94', ISOURCE],
};
// CLSID_WICImagingFactory and Windows 8's CLSID_WICImagingFactory2, whose first interface is the same.
const CLSIDS = ['cacaf262-9370-4615-a13b-9f5539da4c0a', '317d06e8-5f24-433d-bdf7-79ce68d8abc2'];
const PNG = '1b7cfaf4-713f-473c-bbcd-6137425faeaf';
// The pixel formats: their GUIDs, their bytes a pixel, where red, green, blue and alpha lie (-1: no alpha).
const P = '6fddc324-4e03-4bfe-b185-3d77768dc9', FORMATS = {
  [P + '08']: { size: 1, grey: true }, [P + '0c']: { size: 3, at: [2, 1, 0, -1] }, [P + '0d']: { size: 3, at: [0, 1, 2, -1] },
  [P + '0e']: { size: 4, at: [2, 1, 0, -1] }, [P + '0f']: { size: 4, at: [2, 1, 0, 3] }, [P + '10']: { size: 4, at: [2, 1, 0, 3], pre: true },
  'f5c7ad2d-6a8d-43dd-a7a8-a29935261ae9': { size: 4, at: [0, 1, 2, 3] },
};

const guidOf = (x, p) => {
  const b = x.bytes(p, 16), h = (i, n) => [...b.slice(i, i + n)].map((v) => v.toString(16).padStart(2, '0')).join('');
  const r = (i, n) => h(i, n).match(/../g).reverse().join('');
  return `${r(0, 4)}-${r(4, 2)}-${r(6, 2)}-${h(8, 2)}-${h(10, 6)}`;
};
const guidTo = (x, p, g) => { const h = g.replace(/-/g, '').match(/../g).map((v) => parseInt(v, 16)); x.write(p, Uint8Array.from([3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15], (i) => h[i])); };
const wstr = (x, p, max = 520) => { let s = ''; for (let i = 0; i < max; i++) { const c = x.r16(p + 2 * i); if (!c) break; s += String.fromCharCode(c); } return s; };

/**
 * A PNG file's picture: { w, h, rgba, format, dpi }, `format` the WIC pixel format its frame has (a palette's or a
 * 16-bit picture's given as 32bppBGRA, where Windows keeps 8bppIndexed and 48 or 64 bits). Null when it is damaged.
 */
export function readPng(b) {
  const u32 = (i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  let head = null, pal = null, trns = null, dpi = 96; const parts = [];
  for (let i = 8; i + 12 <= b.length;) {
    const n = u32(i), t = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]), d = b.subarray(i + 8, i + 8 + n);
    if (d.length < n) return null;
    if (t === 'IHDR') head = { w: u32(i + 8), h: u32(i + 12), bits: d[8], type: d[9], laced: d[12] };
    else if (t === 'PLTE') pal = d; else if (t === 'tRNS') trns = d; else if (t === 'IDAT') parts.push(d);
    else if (t === 'pHYs' && d[8] === 1) dpi = u32(i + 8) * 0.0254;
    else if (t === 'IEND') break;
    i += n + 12;
  }
  const channels = head && { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[head.type];
  if (!channels || !head.w || !head.h || ![1, 2, 4, 8, 16].includes(head.bits) || (head.type === 3 && !pal)) return null;
  const { w, h, bits, type } = head, bpp = channels * bits, step = Math.max(1, bpp >> 3), z = new Uint8Array(parts.reduce((s, d) => s + d.length, 0));
  let at = 0; for (const d of parts) { z.set(d, at); at += d.length; }
  // The passes: one, or Adam7's seven -- where each starts and how far apart its pixels are.
  const passes = (head.laced ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]])
    .map(([x, y, dx, dy]) => ({ x, y, dx, dy, w: Math.ceil((w - x) / dx), h: Math.ceil((h - y) / dy) })).filter((p) => p.w > 0 && p.h > 0);
  const total = passes.reduce((s, p) => s + p.h * (1 + Math.ceil(p.w * bpp / 8)), 0), out = inflateAt(z, 2, total + 1024), raw = out && out.bytes;
  if (!raw || raw.length < total) return null;
  const rgba = new Uint8Array(w * h * 4), top = (1 << Math.min(bits, 8)) - 1, wide = bits === 16 ? 2 : 1;
  const key = trns && type !== 3 ? Array.from({ length: type === 0 ? 1 : 3 }, (_, i) => (trns[2 * i] << 8) | trns[2 * i + 1]) : null;
  let p0 = 0;
  for (const p of passes) {
    const row = Math.ceil(p.w * bpp / 8); let prev = new Uint8Array(row);
    for (let y = 0; y < p.h; y++) {
      const f = raw[p0], r = raw.subarray(p0 + 1, p0 + 1 + row); p0 += row + 1;
      if (f > 4) return null;
      if (f) for (let i = 0; i < row; i++) {
        const a = i >= step ? r[i - step] : 0, u = prev[i], c = i >= step ? prev[i - step] : 0;
        if (f === 1) r[i] += a; else if (f === 2) r[i] += u; else if (f === 3) r[i] += (a + u) >> 1;
        else { const q = a + u - c, pa = Math.abs(q - a), pb = Math.abs(q - u), pc = Math.abs(q - c); r[i] += pa <= pb && pa <= pc ? a : pb <= pc ? u : c; }
      }
      prev = r;
      const sample = (i) => (bits === 16 ? (r[2 * i] << 8) | r[2 * i + 1] : bits === 8 ? r[i] : (r[(i * bits) >> 3] >> (8 - bits - ((i * bits) & 7))) & top);
      const byte = (v) => (bits === 16 ? v >> 8 : bits === 8 ? v : Math.round(v * 255 / top));
      for (let i = 0; i < p.w; i++) {
        const o = 4 * ((p.y + y * p.dy) * w + p.x + i * p.dx);
        if (type === 3) { const v = sample(i); rgba[o] = pal[3 * v]; rgba[o + 1] = pal[3 * v + 1]; rgba[o + 2] = pal[3 * v + 2]; rgba[o + 3] = trns && v < trns.length ? trns[v] : 255; continue; }
        const s = i * channels, colour = type & 2, v = sample(s), g = colour ? sample(s + 1) : v, l = colour ? sample(s + 2) : v;
        rgba[o] = byte(v); rgba[o + 1] = byte(g); rgba[o + 2] = byte(l);
        rgba[o + 3] = type & 4 ? r[(s + channels - 1) * wide] : key && v === key[0] && (type === 0 || (g === key[1] && l === key[2])) ? 0 : 255;
      }
    }
  }
  const plain = bits <= 8 && !trns; return { w, h, rgba, dpi, format: P + (type === 0 && plain ? '08' : type === 2 && plain ? '0c' : '0f') };
}

/** The rows `y0..y0+h` of a picture as `format`, `stride` bytes apart, written at `to`. */
function pixels(x, pic, format, [x0, y0, w, h], stride, to) {
  const f = FORMATS[format], row = new Uint8Array(w * f.size);
  for (let y = 0; y < h; y++) {
    let s = 4 * ((y0 + y) * pic.w + x0);
    for (let i = 0; i < row.length; i += f.size, s += 4) {
      const r = pic.rgba[s], g = pic.rgba[s + 1], b = pic.rgba[s + 2], a = pic.rgba[s + 3];
      if (f.grey) { row[i] = r === g && g === b ? r : Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b); continue; }
      const m = f.pre ? a / 255 : 1; row[i + f.at[0]] = Math.round(r * m); row[i + f.at[1]] = Math.round(g * m); row[i + f.at[2]] = Math.round(b * m);
      if (f.size === 4) row[i + 3] = f.at[3] < 0 ? 255 : a;
    }
    x.write(to + y * stride, row);
  }
}

/** windowscodecs.dll, its class on `st` (st.coClasses: CoCreateInstance's, src/win32/classic.js), its files by `readFile`. */
export function wicApis(st, readFile) {
  const objs = new Map(), vtables = new Map(), o = (p) => objs.get(p >>> 0);
  const make = (x, iface, props) => {
    if (!vtables.has(iface)) {
      const mod = x.win.load('windowscodecs.dll'), ms = METHODS[iface].split(' '), v = x.win.heapAlloc(4 * ms.length);
      ms.forEach((m, i) => x.w32(v + 4 * i, mod.exports.get(`${iface}::${m.split(':')[0]}`)));
      vtables.set(iface, v);
    }
    const p = x.win.heapAlloc(8); x.w32(p, vtables.get(iface)); objs.set(p, { iface, ref: 1, ...props }); return p;
  };
  const unknown = {
    QueryInterface: (x, self, riid, pp) => {
      const g = guidOf(x, riid), ob = o(self);
      if (g !== IUNKNOWN && !IIDS[ob.iface].includes(g)) { x.w32(pp, 0); return E_NOINTERFACE; }
      ob.ref++; x.w32(pp, self); return S_OK;
    },
    AddRef: (x, self) => ++o(self).ref,
    Release: (x, self) => { const ob = o(self); if (!ob) return 0; if (--ob.ref > 0) return ob.ref; objs.delete(self >>> 0); x.win.heapFree?.(self); return 0; },
  };
  const source = {
    GetSize: (x, self, pw, ph) => { const { pic } = o(self); x.w32(pw, pic.w); x.w32(ph, pic.h); return S_OK; },
    GetPixelFormat: (x, self, p) => { guidTo(x, p, o(self).format); return S_OK; },
    GetResolution: (x, self, px, py) => { const d = new Uint8Array(new Float64Array([o(self).pic.dpi]).buffer); x.write(px, d); x.write(py, d); return S_OK; },
    CopyPixels: (x, self, rect, stride, size, to) => {
      const { pic, format } = o(self), r = rect ? [0, 1, 2, 3].map((i) => x.r32(rect + 4 * i) | 0) : [0, 0, pic.w, pic.h], [x0, y0, w, h] = r, row = w * FORMATS[format].size;
      if (x0 < 0 || y0 < 0 || w <= 0 || h <= 0 || x0 + w > pic.w || y0 + h > pic.h || stride < row) return E_INVALIDARG;
      if (size < (h - 1) * stride + row) return INSUFFICIENT_BUFFER;
      pixels(x, pic, format, r, stride, to); return S_OK;
    },
  };
  const IMPL = {
    IWICImagingFactory: {
      CreateDecoderFromFilename: (x, self, name, vendor, access, options, pp) => {
        x.w32(pp, 0); const path = wstr(x, name), b = readFile(path);
        if (!b) return FILE_NOT_FOUND;
        if (![0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10].every((v, i) => b[i] === v)) { x.win.say(`windowscodecs: ${path}: only PNG is decoded here`); return COMPONENT_NOT_FOUND; }
        const pic = readPng(b); if (!pic) return BAD_IMAGE;
        x.w32(pp, make(x, 'IWICBitmapDecoder', { pic })); return S_OK;
      },
      CreateFormatConverter: (x, self, pp) => { x.w32(pp, make(x, 'IWICFormatConverter', {})); return S_OK; },
    },
    IWICBitmapDecoder: {
      GetContainerFormat: (x, self, p) => { guidTo(x, p, PNG); return S_OK; },
      GetFrameCount: (x, self, p) => { x.w32(p, 1); return S_OK; },
      GetFrame: (x, self, i, pp) => { if (i) { x.w32(pp, 0); return FRAME_MISSING; } const { pic } = o(self); x.w32(pp, make(x, 'IWICBitmapFrameDecode', { pic, format: pic.format })); return S_OK; },
    },
    IWICBitmapFrameDecode: source,
    IWICFormatConverter: {
      ...source,
      Initialize: (x, self, src, fmt) => { const s = o(src), g = guidOf(x, fmt); if (!s) return E_INVALIDARG; if (!FORMATS[g]) return UNSUPPORTED_PIXELS; Object.assign(o(self), { pic: s.pic, format: g }); return S_OK; },
      CanConvert: (x, self, from, to, p) => { x.w32(p, FORMATS[guidOf(x, from)] && FORMATS[guidOf(x, to)] ? 1 : 0); return S_OK; },
    },
  };
  const fns = {
    // WICConvertBitmapSource(format, source, &out): the source itself when it has that format already (S_FALSE).
    WICConvertBitmapSource: ['ppp', (x, fmt, src, pp) => {
      const s = o(src), g = guidOf(x, fmt); x.w32(pp, 0);
      if (!s) return E_INVALIDARG; if (s.format === g) { s.ref++; x.w32(pp, src); return S_FALSE; }
      if (!FORMATS[g]) { x.win.say(`windowscodecs: no conversion to pixel format {${g}} yet`); return COMPONENT_NOT_FOUND; }
      x.w32(pp, make(x, 'IWICFormatConverter', { pic: s.pic, format: g })); return S_OK;
    }],
  };
  for (const [iface, ms] of Object.entries(METHODS)) for (const m of ms.split(' ')) {
    const [n, c] = m.split(':');
    fns[`${iface}::${n}`] = ['p' + 'u'.repeat(+c), unknown[n] || IMPL[iface][n] || (() => { throw new Error(`mirage-win32: ${iface}::${n} is not implemented`); })];
  }
  for (const c of CLSIDS) (st.coClasses ||= new Map()).set(c, (x, iid, pp) => { const p = make(x, 'IWICImagingFactory', {}), hr = unknown.QueryInterface(x, p, iid, pp); unknown.Release(x, p); return hr; });
  return { dll: 'windowscodecs.dll', fns };
}
