// dsound.js — DirectSound 8 for MIRAGE-WIN32: dsound.dll, its COM objects made here as d3d9.js makes
// Direct3D's (a pointer to a vtable of stubs that trap into the functions below, `this` first).
//
// A program creates the device, a primary buffer (its format) and secondary buffers it writes PCM into:
// one looping buffer it keeps refilling behind the play cursor (.kkrieger, 2004), or a buffer a sound.
// The play cursor runs on the guest's clock, at the buffer's frequency, wrapping when the buffer loops.
// Every buffer that plays is heard, at its volume and pan, through PRISM's mixer (its env/dsound-mix.js,
// held to Wine's dsound): it reads the bytes from guest memory as the clock covers them, and its 44.1 kHz
// stereo is a sound source of the machine (lx.setSoundSource). Only 8- and 16-bit PCM; the 3D interfaces
// are not here. Layouts: dsound.h (Wine's include/ as the oracle, and its dsound for the errors).
import { createMixer, makeVoice, seekVoice } from '../../vendor/prism/src/env/dsound-mix.js';

const S_OK = 0, E_NOINTERFACE = 0x80004002, DSERR_INVALIDPARAM = 0x80070057, DSERR_CONTROLUNAVAIL = 0x8878001e, DSERR_INVALIDCALL = 0x88780032;
const PRIMARY = 1, CTRL3D = 0x10, CTRLFREQUENCY = 0x20, CTRLPAN = 0x40, CTRLVOLUME = 0x80;   // DSBCAPS_
const RATE = 44100;
const CARD = Uint8Array.of(0x4d, 0x49, 0x52, 0x41, 0x47, 0x45, 0x11, 0xd2, 0x80, 0, 0, 0x53, 0x4f, 0x55, 0x4e, 0x44);   // the sound card's GUID

const UNK = 'QueryInterface:2 AddRef:0 Release:0';
// A GUID as the registry writes it; the interfaces an object here is: IUnknown, IDirectSound(8), IDirectSoundBuffer(8).
const guid = (x, p) => { const b = x.bytes(p, 16), h = (i, n) => [...b.slice(i, i + n)].reverse().map((v) => v.toString(16).padStart(2, '0')).join('');
  return `${h(0, 4)}-${h(4, 2)}-${h(6, 2)}-${[...b.slice(8, 10)].map((v) => v.toString(16).padStart(2, '0')).join('')}-${[...b.slice(10)].map((v) => v.toString(16).padStart(2, '0')).join('')}`; };
const SELF = new Set(['00000000-0000-0000-c000-000000000046', '279afa85-4981-11ce-a521-0020af0be560', '6825a449-7524-4d82-920f-50e36ab3ab1e',
  '279afa83-4981-11ce-a521-0020af0be560', 'c50a7e93-f395-4834-9ef6-7fa99de50966']);
const VTABLES = {
  IDirectSound8: `${UNK} CreateSoundBuffer:3 GetCaps:1 DuplicateSoundBuffer:2 SetCooperativeLevel:2 Compact:0
    GetSpeakerConfig:1 SetSpeakerConfig:1 Initialize:1 VerifyCertification:1`,
  IDirectSoundBuffer8: `${UNK} GetCaps:1 GetCurrentPosition:2 GetFormat:3 GetVolume:1 GetPan:1 GetFrequency:1 GetStatus:1
    Initialize:2 Lock:7 Play:3 SetCurrentPosition:1 SetFormat:1 SetVolume:1 SetPan:1 SetFrequency:1 Stop:0 Unlock:4 Restore:0
    SetFX:3 AcquireResources:3 GetObjectInPath:4`,
  IDirectSound3DListener8: `${UNK} GetAllParameters:1 GetDistanceFactor:1 GetDopplerFactor:1 GetOrientation:2 GetPosition:1
    GetRolloffFactor:1 GetVelocity:1 SetAllParameters:2 SetDistanceFactor:2 SetDopplerFactor:2 SetOrientation:7 SetPosition:4
    SetRolloffFactor:2 SetVelocity:4 CommitDeferredSettings:0`,
};
const METHODS = Object.fromEntries(Object.entries(VTABLES).map(([i, s]) => [i, s.trim().split(/\s+/).map((t) => t.split(':'))]));

export function dsoundApis(st = {}, send = null) {
  const objs = new Map(), vtables = new Map();
  const make = (x, iface, props) => {
    if (!vtables.has(iface)) {
      const mod = x.win.load('dsound.dll'), ms = METHODS[iface], k = x.abi.slot, v = x.win.heapAlloc(ms.length * k);   // 8-byte entries on x64
      ms.forEach(([n], i) => x.abi.wr(v + k * i, mod.exports.get(`${iface}::${n}`)));
      vtables.set(iface, v);
    }
    const p = x.win.heapAlloc(16);
    x.abi.wr(p, vtables.get(iface));
    objs.set(p, { iface, ref: 1, ...props });
    return p;
  };
  const o = (p) => objs.get(p >>> 0);
  // WAVEFORMATEX: tag, channels, rate, bytes a second, block align, bits; WAVEFORMATEXTENSIBLE's tag is its SubFormat's
  // first dword (Masagin's PCM).
  const tagOf = (x, p) => { const t = x.r16(p); return t === 0xfffe ? x.r32(p + 24) : t; };
  const format = (x, p) => (p ? { tag: tagOf(x, p), ch: x.r16(p + 2), rate: x.r32(p + 4), align: x.r16(p + 12) || 4, bits: x.r16(p + 14) } : null);
  // The source frames the clock has played of `b` since `b.t0`, from frame `b.at` (a fraction kept).
  const played = (b, now) => b.at + (now - b.t0) * b.freq;
  // Where the play cursor is, in bytes, at guest time `now`; a buffer that does not loop stops at its end.
  const cursor = (b, now) => {
    if (!b.playing) return b.pos;
    const n = Math.floor(played(b, now) + 1e-6) * b.fmt.align, end = b.size - b.size % b.fmt.align;
    if (b.loop) return n % end;
    if (n >= end) { b.playing = false; b.pos = 0; return 0; }
    return n;
  };
  // The sound mixed up to `now`, before anything about a buffer changes: so a play, a stop or a volume is heard
  // where it happened. Nobody has listened for a second: nothing is mixed, the buffers go on from their cursors.
  const mixer = createMixer({ rate: RATE }), voices = new Set();
  let lx = null, start = 0, frames = 0, listened = -Infinity, parts = [];
  const advance = (now) => {
    const n = Math.floor((now - start) * RATE + 1e-6) - frames;
    if (n <= 0) return;
    if (now - listened > 1) {
      for (const b of voices) { if (b.playing) seekVoice(b.voice, cursor(b, now)); if (!b.playing) voices.delete(b); }
      start = now; frames = 0; parts = [];
      return;
    }
    frames += n;
    if (!voices.size) { parts.push(new Int16Array(2 * n)); return; }
    parts.push(mixer.mix([...voices].map((b) => b.voice), n));
    for (const b of voices) if (b.voice.done) voices.delete(b);
  };
  const drain = () => {
    const now = lx.mono();
    advance(now); listened = now;
    const samples = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0; for (const p of parts) { samples.set(p, at); at += p.length; }
    parts = [];
    return { rate: RATE, samples };
  };
  // Before a change to `b`: what was played is mixed, and its cursor is fixed at now.
  const fix = (x, b) => {
    const now = x.lx.mono();
    advance(now);
    cursor(b, now);                                      // it may have come to its end
    if (b.playing) { const end = Math.floor(b.size / b.fmt.align); b.at = played(b, now); if (b.loop) b.at %= end; }
    b.t0 = now;
    return now;
  };
  const level = (b) => { if (b.voice) Object.assign(b.voice, { freq: b.freq, volume: b.vol, pan: b.pan, loop: b.loop }); };
  const begin = (x, b) => {
    if (!lx) { lx = x.lx; start = lx.mono(); lx.setSoundSource(drain, 'dsound'); }
    b.at = b.pos / b.fmt.align;
    b.voice = makeVoice({ read: (at, n) => x.bytes(b.mem + at, n), size: b.size, channels: b.fmt.ch, bits: b.fmt.bits, freq: b.freq, volume: b.vol, pan: b.pan, loop: b.loop, pos: b.pos });
    voices.add(b); b.playing = true;
  };
  const halt = (b) => { b.playing = false; voices.delete(b); };
  // The listener (IDirectSound3DListener8, asked of a primary buffer with CTRL3D: fr-041 debris stops without it): DS3DLISTENER's
  // fields kept as it is set -- position, velocity, front, top, then the distance, rolloff and doppler factors. No buffer
  // here is a 3D one, so nothing is placed by it.
  const LISTENER = '279afa84-4981-11ce-a521-0020af0be560', ONE = 0x3f800000;
  const get3 = (at, n = 3) => (x, self, ...ps) => { ps.forEach((q, k) => { for (let i = 0; i < n; i++) x.w32(q + 4 * i, o(self).ds3d[at + k * n + i]); }); return S_OK; };
  const set3 = (at, n = 3) => (x, self, ...v) => { for (let i = 0; i < n; i++) o(self).ds3d[at + i] = v[i]; return S_OK; };
  const unknown = {
    // IUnknown, IDirectSoundBuffer and IDirectSoundBuffer8 from a buffer: itself; the rest (IDirectSoundNotify,
    // IDirectSound3DBuffer, IKsPropertySet: Half-Life's engine asks) E_NOINTERFACE, so the program goes
    // without, rather than calling a method a vtable here does not have.
    QueryInterface: (x, self, riid, pp) => {
      const g = guid(x, riid);
      if (g === LISTENER && pp && o(self).primary && (o(self).flags & CTRL3D)) {
        x.abi.wr(pp, make(x, 'IDirectSound3DListener8', { ds3d: Uint32Array.of(0, 0, 0, 0, 0, 0, 0, 0, ONE, 0, ONE, 0, ONE, ONE, ONE) })); return S_OK;
      }
      if (!SELF.has(g)) { if (pp) x.abi.wr(pp, 0); x.win.say(`dsound: QueryInterface(${g}): no such interface here`); return E_NOINTERFACE; }
      if (pp) x.abi.wr(pp, self); o(self).ref++; return S_OK;
    },
    AddRef: (x, self) => ++o(self).ref,
    Release: (x, self) => { const ob = o(self); if (!ob) return 0; if (--ob.ref > 0) return ob.ref; if (ob.voice) { fix(x, ob); halt(ob); } objs.delete(self >>> 0); return 0; },
  };
  const IMPL = {
    IDirectSound3DListener8: {
      GetPosition: get3(0), GetVelocity: get3(3), GetOrientation: get3(6), GetDistanceFactor: get3(12, 1), GetRolloffFactor: get3(13, 1), GetDopplerFactor: get3(14, 1),
      SetPosition: set3(0), SetVelocity: set3(3), SetOrientation: set3(6, 6), SetDistanceFactor: set3(12, 1), SetRolloffFactor: set3(13, 1), SetDopplerFactor: set3(14, 1),
      GetAllParameters: (x, self, p) => { if (x.r32(p) < 64) return DSERR_INVALIDPARAM; o(self).ds3d.forEach((v, i) => x.w32(p + 4 + 4 * i, v)); return S_OK; },
      SetAllParameters: (x, self, p) => { if (x.r32(p) < 64) return DSERR_INVALIDPARAM; for (let i = 0; i < 15; i++) o(self).ds3d[i] = x.r32(p + 4 + 4 * i); return S_OK; },
      CommitDeferredSettings: () => S_OK,
    },
    IDirectSound8: {
      // DSBUFFERDESC: size, flags, bytes, reserved, lpwfxFormat. DSBCAPS_PRIMARYBUFFER (1): the format holder.
      CreateSoundBuffer: (x, self, desc, pp) => {
        const flags = x.r32(desc + 4), primary = !!(flags & PRIMARY), bytes = x.r32(desc + 8), fmt = format(x, x.r32(desc + 16));
        if (!primary && (flags & CTRL3D) && fmt && fmt.ch !== 1) return DSERR_INVALIDPARAM;
        if (!primary && (!fmt || fmt.tag !== 1 || (fmt.bits !== 8 && fmt.bits !== 16) || !bytes)) return DSERR_INVALIDPARAM;
        const mem = primary ? 0 : x.win.heapAlloc(bytes);
        if (mem) x.write(mem, new Uint8Array(bytes));
        x.abi.wr(pp, make(x, 'IDirectSoundBuffer8', { primary, flags, size: bytes, mem, fmt: fmt || { tag: 1, ch: 2, rate: 44100, align: 4, bits: 16 }, freq: fmt ? fmt.rate : 44100, playing: false, pos: 0, at: 0, t0: 0, loop: false, vol: 0, pan: 0, voice: null }));
        return S_OK;
      },
      GetCaps: (x, self, p) => { const n = x.r32(p); x.write(p + 4, new Uint8Array(Math.max(0, n - 4))); x.w32(p + 4, 0x0f00); return S_OK; },
      DuplicateSoundBuffer: (x, self, src, pp) => { if (o(src).primary) return DSERR_INVALIDCALL; x.abi.wr(pp, make(x, 'IDirectSoundBuffer8', { ...o(src), ref: 1, playing: false, pos: 0, voice: null })); return S_OK; },
      SetCooperativeLevel: () => S_OK, Compact: () => S_OK, GetSpeakerConfig: (x, self, p) => { x.w32(p, 5); return S_OK; },   // DSSPEAKER_STEREO
      SetSpeakerConfig: () => S_OK, Initialize: () => S_OK, VerifyCertification: (x, self, p) => { x.w32(p, 0); return S_OK; },
    },
    IDirectSoundBuffer8: {
      GetCaps: (x, self, p) => { const b = o(self); x.w32(p + 4, b.flags); x.w32(p + 8, b.size); return S_OK; },
      GetCurrentPosition: (x, self, pPlay, pWrite) => {
        const b = o(self), c = b.primary ? 0 : cursor(b, x.lx.mono());
        if (pPlay) x.w32(pPlay, c);
        if (pWrite) x.w32(pWrite, b.size ? (c + (b.playing ? Math.floor(b.freq / 100) * b.fmt.align : 0)) % b.size : 0);   // 10 ms ahead
        return S_OK;
      },
      GetFormat: (x, self, p, size, pWritten) => {
        const f = o(self).fmt;
        if (p) { x.w16(p, f.tag); x.w16(p + 2, f.ch); x.w32(p + 4, f.rate); x.w32(p + 8, f.rate * f.align); x.w16(p + 12, f.align); x.w16(p + 14, f.bits); if (size >= 18) x.w16(p + 16, 0); }
        if (pWritten) x.w32(pWritten, 18);
        return S_OK;
      },
      GetVolume: (x, self, p) => { x.w32(p, o(self).vol); return S_OK; }, GetPan: (x, self, p) => { x.w32(p, o(self).pan); return S_OK; },
      GetFrequency: (x, self, p) => { x.w32(p, o(self).freq); return S_OK; },
      GetStatus: (x, self, p) => { const b = o(self); if (b.playing) cursor(b, x.lx.mono()); x.w32(p, b.playing ? (b.loop ? 5 : 1) : 0); return S_OK; },   // PLAYING | LOOPING
      Initialize: () => S_OK,
      // Lock(offset, bytes, ppv1, pn1, ppv2, pn2, flags): the buffer's own memory, in two parts where it wraps.
      Lock: (x, self, off, n, pp1, pn1, pp2, pn2, flags) => {
        const b = o(self);
        if (!b.size) return DSERR_INVALIDPARAM;
        if (flags & 1) off = cursor(b, x.lx.mono());           // DSBLOCK_FROMWRITECURSOR
        if (flags & 2) n = b.size;                             // DSBLOCK_ENTIREBUFFER
        off %= b.size; n = Math.min(n, b.size);
        const first = Math.min(n, b.size - off);
        x.abi.wr(pp1, b.mem + off); x.w32(pn1, first);
        if (pp2) x.abi.wr(pp2, first < n ? b.mem : 0);
        if (pn2) x.w32(pn2, n - first);
        return S_OK;
      },
      Play: (x, self, r1, prio, flags) => {
        const b = o(self);
        if (b.primary) return S_OK;
        fix(x, b);
        b.loop = !!(flags & 1);
        if (b.playing) level(b); else begin(x, b);             // one that plays goes on from where it is
        return S_OK;
      },
      SetCurrentPosition: (x, self, pos) => {
        const b = o(self); if (b.primary) return DSERR_INVALIDCALL;
        fix(x, b);
        b.pos = pos % b.size; b.pos -= b.pos % b.fmt.align; b.at = b.pos / b.fmt.align;
        if (b.playing) seekVoice(b.voice, b.pos);
        return S_OK;
      },
      SetFormat: (x, self, p) => { const b = o(self), f = format(x, p); if (!b.primary) return DSERR_INVALIDCALL; if (f) { b.fmt = f; b.freq = f.rate; } return S_OK; },
      // DSBVOLUME_MIN (-10000) to 0, DSBPAN_LEFT (-10000) to DSBPAN_RIGHT, 100 to 200000 Hz; 0 the format's own rate.
      SetVolume: (x, self, v) => { const b = o(self); v |= 0;
        if (!(b.flags & CTRLVOLUME)) return DSERR_CONTROLUNAVAIL;
        if (v > 0 || v < -10000) return DSERR_INVALIDPARAM;
        if (v !== b.vol) { fix(x, b); b.vol = v; level(b); } return S_OK; },
      SetPan: (x, self, v) => { const b = o(self); v |= 0;
        if (!(b.flags & CTRLPAN)) return DSERR_CONTROLUNAVAIL;
        if (v > 10000 || v < -10000) return DSERR_INVALIDPARAM;
        if (v !== b.pan) { fix(x, b); b.pan = v; level(b); } return S_OK; },
      SetFrequency: (x, self, hz) => { const b = o(self); hz = hz >>> 0 || b.fmt.rate;
        if (!(b.flags & CTRLFREQUENCY)) return DSERR_CONTROLUNAVAIL;
        if (hz < 100 || hz > 200000) return DSERR_INVALIDPARAM;
        if (hz !== b.freq) { fix(x, b); b.freq = hz; level(b); } return S_OK; },
      Stop: (x, self) => { const b = o(self), now = fix(x, b); b.pos = cursor(b, now); halt(b); return S_OK; },
      Unlock: () => S_OK, Restore: () => S_OK,
      SetFX: () => E_NOINTERFACE, AcquireResources: () => S_OK, GetObjectInPath: () => E_NOINTERFACE,
    },
  };
  const sigOf = (s) => 'p' + 'u'.repeat(+s);
  const enumerate = (x, cb, ctx, wide) => {
    if (!cb) return DSERR_INVALIDPARAM;
    const p = x.win.heapAlloc(256), at = {};
    let o = 16;
    x.write(p, CARD);
    for (const s of ['Primary Sound Driver', '', 'MIRAGE Sound', 'mirage.drv']) {
      at[s] = p + o; x.write(p + o, Uint8Array.from({ length: (s.length + 1) * wide }, (_, i) => (i % wide ? 0 : s.charCodeAt(i / wide) || 0)));
      o += (s.length + 1) * wide;
    }
    const pop = 8, done = () => { x.win.heapFree(p); return S_OK; };
    return send(x, [{ fn: cb, args: [0, at['Primary Sound Driver'], at[''], ctx] }], (more) => (more
      ? send(x, [{ fn: cb, args: [p, at['MIRAGE Sound'], at['mirage.drv'], ctx] }], done, pop) : done()), pop);
  };
  const fns = {
    // DirectSoundCreate8(guid, ppDS8, outer) and DirectSoundCreate: the one device.
    DirectSoundCreate8: ['ppp', (x, guid, pp) => { x.abi.wr(pp, make(x, 'IDirectSound8', {})); return S_OK; }, { ordinal: 11 }],
    DirectSoundCreate: ['ppp', (x, guid, pp) => { x.abi.wr(pp, make(x, 'IDirectSound8', {})); return S_OK; }, { ordinal: 1 }],
    // DirectSoundEnumerate(callback(GUID, description, module, context), context): the primary driver (GUID NULL), then
    // the card, until the callback answers FALSE. FMOD 3 finds no sound without one (ASD's Lifeforce). No capture
    // device: DSERR_NODRIVER. SDL 2 takes DirectSound only when all four are exported.
    DirectSoundEnumerateA: ['pp', (x, cb, ctx) => enumerate(x, cb, ctx, 1), { ordinal: 2 }], DirectSoundEnumerateW: ['pp', (x, cb, ctx) => enumerate(x, cb, ctx, 2), { ordinal: 3 }],
    DirectSoundCaptureCreate: ['ppp', () => 0x88780078, { ordinal: 6 }],
    DirectSoundCaptureEnumerateA: ['pp', () => S_OK, { ordinal: 7 }], DirectSoundCaptureEnumerateW: ['pp', () => S_OK, { ordinal: 8 }],
    DirectSoundCaptureCreate8: ['ppp', () => 0x88780078, { ordinal: 12 }],
  };
  // CoCreateInstance's classes, DirectSound and DirectSound8 (BASS makes its device so, then calls Initialize).
  st.coClasses ||= new Map();
  for (const clsid of ['47d4d946-62e8-11cf-93bc-444553540000', '3901cc3f-84b5-4fa4-ba35-aa8172b8a09b']) {
    st.coClasses.set(clsid, (x, iid, pp) => { const p = make(x, 'IDirectSound8', {}), hr = unknown.QueryInterface(x, p, iid, pp); unknown.Release(x, p); return hr; });
  }
  let ord = 1000;
  for (const [iface, ms] of Object.entries(METHODS)) for (const [n, s] of ms) {
    const f = unknown[n] || IMPL[iface][n] || (() => { throw new Error(`mirage-win32: ${iface}::${n} is not implemented`); });
    fns[`${iface}::${n}`] = [sigOf(s), f, { ordinal: ord++ }];
  }
  return { dll: 'dsound.dll', fns };
}
