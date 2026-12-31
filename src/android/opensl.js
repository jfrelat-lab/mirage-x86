// opensl.js — libOpenSLES.so: OpenSL ES 1.0.1 as Android has it, as much as a game plays sound through it (SDL 3's
// OpenSL ES driver, Anarch RE's): an engine, an output mix, an audio player fed by an Android simple buffer queue
// (PCM: 8-bit unsigned, 16-bit signed, 32-bit float, mono or stereo), its play state and volume. What it plays goes to
// the page's mixer (sound.js), beside AudioTrack's streams. No recorder, no MIDI, no 3D: refused as a device without
// them refuses (SL_RESULT_FEATURE_UNSUPPORTED).
//
// AN OBJECT, OR AN INTERFACE, is what OpenSL ES's C side calls through: a pointer to a pointer to a table of functions,
// each taking that first pointer back. Each interface of each object here is a word of the guest's of its own (the one
// pointer) holding the address of its kind's table, whose entries are stubs into the functions below.
//
// A BUFFER'S END is told by the callback the program registered, as Android's does on its audio thread: a thread of
// the guest's here, started with the first such callback, which waits until a buffer is played, then calls it.
import { mixer } from './sound.js';

const OK = 0, PARAMETER_INVALID = 2, BUFFER_INSUFFICIENT = 7, FEATURE_UNSUPPORTED = 12;
const PLAYING = 3, REALIZED = 2;
// The tables' layouts, from OpenSLES.h and OpenSLES_Android.h: each entry's name and its arguments after the interface.
const TABLES = {
  object: [['Realize', 'i'], ['Resume', 'i'], ['GetState', 'p'], ['GetInterface', 'pp'], ['RegisterCallback', 'pp'], ['AbortAsyncOperation', ''], ['Destroy', ''], ['SetPriority', 'ii'], ['GetPriority', 'pp'], ['SetLossOfControlInterfaces', 'ipi']],
  engine: [['CreateLEDDevice', 'pipp'], ['CreateVibraDevice', 'pipp'], ['CreateAudioPlayer', 'pppipp'], ['CreateAudioRecorder', 'pppipp'], ['CreateMidiPlayer', 'pppppipp'], ['CreateListener', 'pipp'], ['Create3DGroup', 'pipp'],
    ['CreateOutputMix', 'pipp'], ['CreateMetadataExtractor', 'ppipp'], ['CreateExtensionObject', 'ppiipp'], ['QueryNumSupportedInterfaces', 'ip'], ['QuerySupportedInterfaces', 'iip'], ['QueryNumSupportedExtensions', 'p'], ['QuerySupportedExtension', 'ipp'], ['IsExtensionSupported', 'pp']],
  play: [['SetPlayState', 'i'], ['GetPlayState', 'p'], ['GetDuration', 'p'], ['GetPosition', 'p'], ['RegisterCallback', 'pp'], ['SetCallbackEventsMask', 'i'], ['GetCallbackEventsMask', 'p'], ['SetMarkerPosition', 'i'], ['ClearMarkerPosition', ''], ['GetMarkerPosition', 'p'], ['SetPositionUpdatePeriod', 'i'], ['GetPositionUpdatePeriod', 'p']],
  queue: [['Enqueue', 'pi'], ['Clear', ''], ['GetState', 'p'], ['RegisterCallback', 'pp']],
  volume: [['SetVolumeLevel', 'i'], ['GetVolumeLevel', 'p'], ['GetMaxVolumeLevel', 'p'], ['SetMute', 'i'], ['GetMute', 'p'], ['EnableStereoPosition', 'i'], ['IsEnabledStereoPosition', 'p'], ['SetStereoPosition', 'i'], ['GetStereoPosition', 'p']],
};
// The interface IDs a program names: SL_IID_<name>, each a pointer to an ID of 16 bytes. Those an object here has, by kind.
const IIDS = ['NULL', 'OBJECT', 'ENGINE', 'ENGINECAPABILITIES', 'PLAY', 'BUFFERQUEUE', 'ANDROIDSIMPLEBUFFERQUEUE', 'VOLUME', 'RECORD', 'SEEK', 'PREFETCHSTATUS', 'EFFECTSEND', 'OUTPUTMIXEXTENSION', 'ANDROIDCONFIGURATION', 'PLAYBACKRATE', 'MUTESOLO', 'METADATAEXTRACTION', 'DYNAMICINTERFACEMANAGEMENT'];
const HAS = { engine: { ENGINE: 'engine' }, mix: {}, player: { PLAY: 'play', BUFFERQUEUE: 'queue', ANDROIDSIMPLEBUFFERQUEUE: 'queue', VOLUME: 'volume' } };

/**
 * libOpenSLES.so's functions and variables for MIRAGE-ANDROID: { fns: { slCreateEngine }, data: { SL_IID_ENGINE... } }.
 * `stub(name, sig, fn)`: a guest address calling fn(x, ...args); `guest`: the library's memory and calls.
 */
export function openSL({ lx, guest, stub }) {
  const objects = new Map(), tables = {}, iids = new Map(), ids = {};   // an interface's address -> its object; SL_IID_* -> name
  const table = (kind) => (tables[kind] ||= (() => {
    const t = guest.malloc(4 * TABLES[kind].length);
    TABLES[kind].forEach(([name, sig], i) => guest.set32(t + 4 * i, stub(`OpenSL ES ${kind} ${name}`, `p${sig}`, (x, self, ...a) => {
      const o = objects.get(self), f = o && o[kind]?.[name];
      return f ? f(x, ...a) : name.startsWith('Get') || name.startsWith('Is') || name.startsWith('Query') ? FEATURE_UNSUPPORTED : OK;
    })));
    return t;
  })());
  /** An object of `type` (engine, mix, player) with the functions of each of its kinds; its object interface's address. */
  const make = (type, o) => {
    const at = {}, one = (kind) => { const p = guest.malloc(4); guest.set32(p, table(kind)); objects.set(p, o); return p; };
    at.object = one('object'); for (const kind of new Set(Object.values(HAS[type]))) at[kind] = one(kind);
    o.object = { GetState: (x, s) => { x.w32(s, REALIZED); return OK; },
      GetInterface: (x, iid, out) => { const k = HAS[type][iids.get(iid)]; if (!k) return FEATURE_UNSUPPORTED; x.w32(out, at[k]); return OK; },
      Destroy: () => { o.destroy?.(); for (const p of Object.values(at)) objects.delete(p); }, ...o.object };
    return at.object;
  };
  /** Whether every interface asked with `required` true is one this type has. */
  const offers = (x, type, n, list, required) => { for (let i = 0; i < n; i++) if (required && x.r8(required + i) && !HAS[type][iids.get(x.r32(list + 4 * i))]) return false; return true; };

  // Buffers played and not yet told, the players waiting for their callback.
  const players = new Set(); let pumping = false;
  const pump = stub('OpenSL ES callbacks', '', (x) => {
    for (const p of players) {
      if (!p.cb) continue;
      p.stream.pending();
      while (p.ends.length && p.stream.played >= p.ends[0]) { p.ends.shift(); p.done++; p.due++; }
      if (p.due) { p.due--; return guest.callThen(p.cb, [p.queue, p.ctx], 'void', () => 0); }
    }
    return x.waitUntil(lx.mono() + 0.002);
  });
  const startPump = () => {
    if (pumping) return; pumping = true;
    // call pump ; jmp back: the thread runs no other code.
    const code = guest.malloc(16), stack = guest.malloc(0x10000);
    guest.copyOut(code, Uint8Array.of(0xb8, pump & 255, (pump >>> 8) & 255, (pump >>> 16) & 255, pump >>> 24, 0xff, 0xd0, 0xeb, 0xf7));
    lx.spawnThread({ eip: code, esp: stack + 0x10000 - 16 });
  };

  /** A player of `src` (an SLDataSource over an Android simple buffer queue, of PCM): its frames written as stereo floats. */
  const player = (x, src) => {
    const loc = x.r32(src), fmt = x.r32(src + 4);
    if (x.r32(loc) !== 0x800007bd || !fmt) return null;          // SL_DATALOCATOR_ANDROIDSIMPLEBUFFERQUEUE
    const type = x.r32(fmt), ch = x.r32(fmt + 4), rate = x.r32(fmt + 8) / 1000 /* milli-hertz */, bits = x.r32(fmt + 12);
    const float = type === 4 && x.r32(fmt + 28) === 3;          // SL_ANDROID_DATAFORMAT_PCM_EX, SL_ANDROID_PCM_REPRESENTATION_FLOAT
    if ((type !== 2 && type !== 4) || ch < 1 || ch > 2 || ![8, 16, 32].includes(bits) || (bits === 32 && !float)) return null;
    const p = { stream: mixer({ lx }).stream(rate), buffers: x.r32(loc + 4), ends: [], written: 0, done: 0, due: 0, cb: 0, ctx: 0, queue: 0, state: 1, level: 0, mute: false };
    const gain = () => { const g = p.mute ? 0 : 10 ** (p.level / 2000); p.stream.left = p.stream.right = g; };
    const frames = (b) => {
      const n = b.length / (ch * bits / 8), out = new Float32Array(2 * n), v = new DataView(b.buffer, b.byteOffset, b.byteLength);
      for (let i = 0; i < n; i++) for (let c = 0; c < 2; c++) {
        const k = i * ch + Math.min(c, ch - 1);
        out[2 * i + c] = bits === 8 ? (v.getUint8(k) - 128) / 128 : bits === 16 ? v.getInt16(2 * k, true) / 32768 : v.getFloat32(4 * k, true);
      }
      return out;
    };
    p.play = {
      SetPlayState: (x, s) => { p.state = s; if (s === PLAYING) p.stream.start(); else p.stream.pause(); if (s === 1) p.queue && p.clear(); return OK; },
      GetPlayState: (x, out) => { x.w32(out, p.state); return OK; },
      GetPosition: (x, out) => { x.w32(out, Math.floor(p.stream.played / rate * 1000)); return OK; },
      GetDuration: (x, out) => { x.w32(out, 0xffffffff); return OK; },              // SL_TIME_UNKNOWN
    };
    p.clear = () => { p.stream.flush(); p.ends = []; p.due = 0; p.written = p.stream.played; };
    p.queue_ = {
      Enqueue: (x, b, n) => {
        if (p.ends.length >= p.buffers) return BUFFER_INSUFFICIENT;
        const f = frames(x.bytes(b, n).slice()); p.stream.write(f); p.written += f.length / 2; p.ends.push(p.written); return OK;
      },
      Clear: () => { p.clear(); return OK; },
      GetState: (x, out) => { x.w32(out, p.ends.length); x.w32(out + 4, p.done); return OK; },
      RegisterCallback: (x, cb, ctx) => { p.cb = cb; p.ctx = ctx; if (cb) startPump(); return OK; },
    };
    p.volume = {
      SetVolumeLevel: (x, l) => { p.level = Math.min(0, l << 16 >> 16); gain(); return OK; }, GetVolumeLevel: (x, out) => { x.w32(out, p.level & 0xffff); return OK; },
      GetMaxVolumeLevel: (x, out) => { x.w32(out, 0); return OK; }, SetMute: (x, m) => { p.mute = !!m; gain(); return OK; }, GetMute: (x, out) => { x.w32(out, p.mute ? 1 : 0); return OK; },
    };
    p.destroy = () => { p.stream.pause(); p.stream.flush(); players.delete(p); };
    return p;
  };

  const engine = {
    engine: {
      CreateOutputMix: (x, out, n, list, required) => { if (!offers(x, 'mix', n, list, required)) return FEATURE_UNSUPPORTED; x.w32(out, make('mix', {})); return OK; },
      CreateAudioPlayer: (x, out, src, sink, n, list, required) => {
        if (!offers(x, 'player', n, list, required)) return FEATURE_UNSUPPORTED;
        const p = player(x, src); if (!p) return PARAMETER_INVALID;
        players.add(p);
        const o = { play: p.play, queue: p.queue_, volume: p.volume, destroy: p.destroy };
        x.w32(out, make('player', o));
        for (const [q, v] of objects) if (v === o && x.r32(q) === table('queue')) p.queue = q;   // the queue interface the callback is given
        return OK;
      },
      QueryNumSupportedExtensions: (x, out) => { x.w32(out, 0); return OK; },
    },
  };
  const iid = (name) => () => (ids[name] ||= (() => {
    const id = guest.malloc(16), p = guest.malloc(4);
    guest.copyOut(id, Uint8Array.from({ length: 16 }, (_, i) => (name.charCodeAt(i % name.length) * (i + 7)) & 255)); guest.set32(p, id); iids.set(id, name);
    return p;
  })());
  return {
    fns: { slCreateEngine: ['pipipp', (x, out) => { x.w32(out, make('engine', engine)); return OK; }] },
    data: Object.fromEntries(IIDS.map((n) => [`SL_IID_${n}`, iid(n)])),
  };
}
