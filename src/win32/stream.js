// stream.js — ole32's stream on a block of memory (CreateStreamOnHGlobal, GetHGlobalFromStream) for
// MIRAGE-WIN32: an IStream whose bytes are the program's own GlobalAlloc block, grown by GlobalReAlloc as
// it is written past its end. The 64K intros hand their packed data to a decoder through it (Conspiracy's
// Chaos Theory imports it, and does not start without). Handles are pointers here (src/win32/kernel32.js).

const S_OK = 0, S_FALSE = 1, E_NOTIMPL = 0x80004001, E_NOINTERFACE = 0x80004002, STG_E_INVALIDFUNCTION = 0x80030001;
const METHODS = 'QueryInterface:pp AddRef: Release: Read:pup Write:pup Seek:uiup SetSize:uu CopyTo:puupp Commit:u Revert: LockRegion:uuuuu UnlockRegion:uuuuu Stat:pu Clone:p'
  .split(' ').map((t) => t.split(':'));
const IIDS = new Set(['0:0:c0:46000000', 'c:0:c0:46000000', 'c733a30:11ce2a1c:aa00ade5:3d774400']);   // IUnknown, IStream, ISequentialStream

/** ole32's part: `global` is kernel32's GlobalAlloc, GlobalReAlloc, GlobalFree and GlobalSize. */
export function streamApis(global) {
  const objs = new Map(); let vt = 0;
  const make = (x, mem, pos) => {
    if (!vt) { const mod = x.win.load('ole32.dll'); vt = x.win.heapAlloc(4 * METHODS.length); METHODS.forEach(([n], i) => x.w32(vt + 4 * i, mod.exports.get(`IStream::${n}`))); }
    const p = x.win.heapAlloc(8);
    x.w32(p, vt); objs.set(p, { mem, pos, ref: 1 }); mem.ref++;
    return p;
  };
  const o = (p) => objs.get(p >>> 0);
  const resize = (x, mem, n) => {
    if (n > mem.size && n > global.GlobalSize[1](x, mem.h)) mem.h = global.GlobalReAlloc[1](x, mem.h, Math.max(n, 2 * mem.size), 0x42);
    mem.size = n;
  };
  const IMPL = {
    QueryInterface: (x, self, riid, pp) => {
      const id = [0, 4, 8, 12].map((k) => (x.r32(riid + k) >>> 0).toString(16)).join(':');
      if (!IIDS.has(id)) { x.w32(pp, 0); return E_NOINTERFACE; }
      o(self).ref++; x.w32(pp, self); return S_OK;
    },
    AddRef: (x, self) => ++o(self).ref,
    Release: (x, self) => {
      const s = o(self); if (!s) return 0;
      if (--s.ref) return s.ref;
      objs.delete(self >>> 0); x.win.heapFree(self);
      if (!--s.mem.ref && s.mem.own) global.GlobalFree[1](x, s.mem.h);
      return 0;
    },
    Read: (x, self, buf, n, pn) => {
      const s = o(self), k = Math.max(0, Math.min(n, s.mem.size - s.pos));
      if (k) { x.write(buf, x.bytes(s.mem.h + s.pos, k)); s.pos += k; }
      if (pn) x.w32(pn, k); return S_OK;
    },
    Write: (x, self, buf, n, pn) => {
      const s = o(self);
      if (n) { if (s.pos + n > s.mem.size) resize(x, s.mem, s.pos + n); x.write(s.mem.h + s.pos, x.bytes(buf, n)); s.pos += n; }
      if (pn) x.w32(pn, n); return S_OK;
    },
    Seek: (x, self, lo, hi, how, pnew) => {
      const s = o(self), to = (how === 0 ? 0 : how === 1 ? s.pos : how === 2 ? s.mem.size : NaN) + hi * 4294967296 + (lo >>> 0);
      if (!(to >= 0)) return STG_E_INVALIDFUNCTION;
      s.pos = to; if (pnew) { x.w32(pnew, to >>> 0); x.w32(pnew + 4, Math.floor(to / 4294967296)); } return S_OK;
    },
    SetSize: (x, self, lo) => { resize(x, o(self).mem, lo >>> 0); return S_OK; },
    CopyTo: () => E_NOTIMPL, Commit: () => S_OK, Revert: () => S_OK, LockRegion: () => STG_E_INVALIDFUNCTION, UnlockRegion: () => STG_E_INVALIDFUNCTION,
    // STATSTG: no name, STGTY_STREAM, the size.
    Stat: (x, self, p) => { x.write(p, new Uint8Array(72)); x.w32(p + 4, 2); x.w32(p + 8, o(self).mem.size); return S_OK; },
    Clone: (x, self, pp) => { const s = o(self); x.w32(pp, make(x, s.mem, s.pos)); return S_OK; },
  };
  const fns = {
    CreateStreamOnHGlobal: ['pip', (x, h, own, pp) => {
      const mem = { h: h || global.GlobalAlloc[1](x, 0x42, 0), size: h ? global.GlobalSize[1](x, h) : 0, own, ref: 0 };
      x.w32(pp, make(x, mem, 0)); return S_OK;
    }],
    GetHGlobalFromStream: ['pp', (x, self, ph) => { const s = o(self); if (!s) return 0x80070057; x.w32(ph, s.mem.h); return S_OK; }],
  };
  // An IStream's bytes from where it is, `n` of them (0: the rest), for oleaut32's pictures; null for one of the program's own.
  Object.defineProperty(fns, 'bytes', { value: (x, self, n) => {
    const s = o(self); if (!s) return null;
    const left = Math.max(0, s.mem.size - s.pos), k = n > 0 ? Math.min(n, left) : left, b = Uint8Array.from(x.bytes(s.mem.h + s.pos, k));
    s.pos += k; return b;
  } });
  let ord = 4000;
  for (const [n, sig] of METHODS) fns[`IStream::${n}`] = ['p' + sig, IMPL[n], { ordinal: ord++ }];
  return fns;
}
