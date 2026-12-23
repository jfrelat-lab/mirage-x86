// winmm.js — winmm.dll of src/win32/api.js: waveOut, MCI's video, mmio, MIDI, the timers.
import { decodeFrame, parseAvi } from './avi.js';
import { parseSMF } from '../midi.js';

// A part of win32Apis (src/win32/api.js): its code as it was there, the names it reads from the parts before it
// (and after it, bound once they exist) taken from `shared`, the ones others read put back in it.
export function winmmPart(shared) {
  const { st, diskFile, target, dcFor, ms } = shared;
  // ---- winmm -----------------------------------------------------------------------------------------
  // ---- winmm: the clock, and waveOut -------------------------------------------------------------------
  /*
   * waveOut plays the buffers a program writes, from guest memory as the play position reaches them:
   * a 4K intro writes one buffer as long as its song and has a thread fill it while it plays, so the
   * bytes are read when they are heard, not when written. The position is the guest's clock since the
   * first write, at the format's rate, never past what was written; the mixer (src/audio.js) pulls
   * the samples through the card's place (lx.setSoundSource). Valleyball times its pictures by
   * waveOutGetPosition. A header flagged WHDR_BEGINLOOP and WHDR_ENDLOOP plays dwLoops times over
   * (cdak, 2010: a 32 KiB ring its thread refills, looped 0xFFFFFFFF times), and the position goes on
   * counting through the loops, as Wine's winmm.
   */
  const wave = { fmt: null, queue: [], total: 0, consumed: 0, t0: null, x: null };
  const bps = () => wave.fmt.rate * wave.fmt.align;
  const played = (now) => (wave.t0 === null ? 0 : Math.min(wave.total, Math.floor((now - wave.t0) * wave.fmt.rate) * wave.fmt.align));
  const retire = (x, upTo) => {                                         // headers played to their end: WHDR_DONE
    while (wave.queue.length && wave.queue[0].end <= upTo) {
      const h = wave.queue.shift();
      if (h.hdr) { x.w32(h.hdr + 16, (x.r32(h.hdr + 16) | 1) & ~0x10); if (wave.cbType) wave.done.push(h.hdr); }
    }
  };
  /*
   * waveOut's notifications: a header done is told to the program as its callback asks -- a function
   * called with WOM_DONE (3BDh), an event set, a thread or a window posted MM_WOM_DONE -- by a thread of
   * its own, guest code made here, as winmm's: it waits in MIRAGE_waveDone for the next header to end.
   * OpenAL's software device (wrap_oal's waveOut path: the Undertale demo's music) refills a buffer only
   * when told; with nothing told it played four buffers, a fifth of a second, and was silent after.
   */
  const waveNotifier = (x) => {
    const gen = wave.gen = (wave.gen | 0) + 1, exp = (dll, n) => x.win.modules.get(dll).exports.get(n);
    x.win.load('user32.dll');
    const data = x.win.heapAlloc(16), code = x.win.heapAlloc(64), b = [];
    [exp('winmm.dll', 'MIRAGE_waveDone'), exp('kernel32.dll', 'SetEvent'), exp('user32.dll', 'PostThreadMessageA'), exp('user32.dll', 'PostMessageA')].forEach((v, i) => x.w32(data + 4 * i, v));
    const d32 = (v) => b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
    b.push(0x68); d32(gen); b.push(0xff, 0x15); d32(data);                              // loop: eax = MIRAGE_waveDone(gen)
    b.push(0x85, 0xc0, 0x0f, 0x84); const jz = b.length; d32(0);                         // test eax, eax; jz end
    const post = (slot) => { b.push(0x50, 0x68); d32(0x5001); b.push(0x68); d32(0x3bd); b.push(0x68); d32(wave.cb); b.push(0xff, 0x15); d32(data + slot); };
    if (wave.cbType === 0x30000) { b.push(0x6a, 0, 0x50, 0x68); d32(wave.inst); b.push(0x68); d32(0x3bd); b.push(0x68); d32(0x5001); b.push(0xb8); d32(wave.cb); b.push(0xff, 0xd0); }
    else if (wave.cbType === 0x50000) { b.push(0x68); d32(wave.cb); b.push(0xff, 0x15); d32(data + 4); }
    else post(wave.cbType === 0x20000 ? 8 : 12);
    b.push(0xe9); d32(-(b.length + 4));                                                  // jmp loop
    const end = b.length; b.push(0xc3);
    const r = end - (jz + 4); b.splice(jz, 4, r & 255, (r >>> 8) & 255, (r >>> 16) & 255, (r >>> 24) & 255);
    x.write(code, Uint8Array.from(b));
    x.win.createThread(code, 0);
  };
  const drain = () => {
    const x = wave.x;
    if (!x || !wave.fmt) return { rate: 44100, samples: [] };
    const now = played(x.lx.mono()), samples = [], f = wave.fmt;
    let pos = Math.max(wave.consumed, now - bps());                    // a second at most, should nobody listen
    for (const h of wave.queue) {
      if (h.end <= pos) continue;
      if (h.start >= now) break;
      const a = Math.max(pos, h.start), b = Math.min(now, h.end), bytes = new Uint8Array(b - a);
      for (let o = a; o < b;) {                                         // a looped header: its bytes again and again
        const at = (o - h.start) % h.len, n = Math.min(b - o, h.len - at);
        bytes.set(x.bytes(h.ptr + at, n), o - a); o += n;
      }
      const dv = new DataView(bytes.buffer), step = f.align;
      for (let o = 0; o + step <= bytes.length; o += step) {
        const at = (c) => (f.tag === 3 ? Math.round(Math.max(-1, Math.min(1, dv.getFloat32(o + c * 4, true))) * 32767)
          : f.bits === 16 ? dv.getInt16(o + c * 2, true) : (bytes[o + c] - 128) << 8);
        const l = at(0); samples.push(l, f.ch > 1 ? at(1) : l);
      }
      pos = b;
    }
    wave.consumed = now;
    retire(x, now);
    return { rate: f.rate, samples };
  };
  /*
   * sndPlaySoundA / PlaySoundA with SND_MEMORY: a whole RIFF WAVE in guest memory, played from its
   * data chunk through waveOut's queue (no header of the program's to mark done). Stiletto (RGBA, 2010)
   * renders its song into one and starts it so; SND_LOOP plays it over and over. A file name, or no
   * sound (NULL stops), is silence: there are no sound files here.
   */
  const playMemory = (x, p, flags) => {
    if (!p || !(flags & 4)) { if (!p) { wave.queue = []; wave.total = wave.consumed = 0; wave.t0 = null; } return 0; }   // SND_MEMORY
    if (x.r32(p) !== 0x46464952 || x.r32(p + 8) !== 0x45564157) return 0;                      // 'RIFF' .. 'WAVE'
    const end = p + 8 + x.r32(p + 4);
    let fmt = null;
    for (let c = p + 12; c + 8 <= end; c += 8 + ((x.r32(c + 4) + 1) & ~1)) {
      const id = x.r32(c), len = x.r32(c + 4);
      if (id === 0x20746d66) { const tag = x.r16(c + 8), ch = x.r16(c + 10), rate = x.r32(c + 12), align = x.r16(c + 20), bits = x.r16(c + 22); fmt = { tag, ch, rate, bits, align: align || ch * bits / 8 }; }   // 'fmt '
      else if (id === 0x61746164 && fmt) {                                                    // 'data'
        if (!(fmt.tag === 1 && (fmt.bits === 8 || fmt.bits === 16)) && !(fmt.tag === 3 && fmt.bits === 32) || fmt.ch < 1 || fmt.ch > 2) return 0;
        const loops = flags & 8 ? 0xffffffff : 1;                                             // SND_LOOP
        Object.assign(wave, { fmt, queue: [{ hdr: 0, ptr: c + 8, len, start: 0, end: len * loops }], total: len * loops, consumed: 0, t0: x.lx.mono(), x });
        x.lx.setSoundSource(drain);
        return 1;
      }
    }
    return 0;
  };
  /*
   * MCI's videos (mciSendStringA in src/win32/classic.js, mciSendCommandA below): an AVI on the program's
   * disk (src/win32/avi.js: 8-bit, uncompressed or RLE8, PCM sound), played on the guest's clock -- each
   * GetMessage and PeekMessage takes it to the frame now due and draws that into its window (the one given
   * as its parent, or "window ... handle"), at the client area's corner; its sound through PlaySound's
   * player. At its end, or stopped, MM_MCINOTIFY (3B9h) goes to the window that asked to be told:
   * MCI_NOTIFY_SUCCESSFUL (1) at the end, MCI_NOTIFY_ABORTED (4) when stopped. A file in another codec plays
   * as nothing, at once (said in the log).
   */
  const videos = new Map(); let videoNext = 0x100;
  st.video = {
    has: (id) => videos.has(id),
    open: (x, file, parent) => {
      const f = diskFile(file); if (!f || !f.bytes) return 0;
      let avi = parseAvi(f.bytes.subarray(0, f.size)); if (avi && avi.codec === 'cram16') avi = null;
      if (!avi) x.win.say(`MCI: ${file}: not a video this player draws (8-bit, uncompressed or RLE8)`);
      const id = ++videoNext;
      videos.set(id, { avi, parent: parent || st.hwnd, idx: avi ? new Uint8Array(avi.w * avi.h) : null, pal: avi ? avi.palette.slice() : null, at: 0, t0: 0, playing: false, notify: 0 });
      return id;
    },
    window: (id, h) => { const v = videos.get(id); if (v && h) v.parent = h; },
    dest: (id, r) => { const v = videos.get(id); if (v && r.length === 4 && r.every((n) => Number.isFinite(n))) v.dest = r; },
    breakKey: (id, vk) => { const v = videos.get(id); if (v) v.breakKey = vk; },
    broken: (id) => { const v = videos.get(id); return !!(v && v.breakKey && st.keys.has(v.breakKey)); },
    waiting: (id) => !!(videos.get(id) || {}).waiting,
    waited: (id) => { const v = videos.get(id); if (v) v.waiting = false; },
    tick: (x) => videoTick(x),
    playing: (id) => !!(videos.get(id) || {}).playing,
    size: (id) => { const v = videos.get(id); return v && v.avi ? [v.avi.w, v.avi.h] : [0, 0]; },
    play: (x, id, notify, wait = false) => {
      const v = videos.get(id); if (!v) return;
      v.notify = notify; v.playing = true; v.waiting = wait; v.t0 = x.lx.mono() - (v.at * (v.avi ? v.avi.usPerFrame : 0)) / 1e6;
      if (!v.avi) { endVideo(x, id, 1); return; }
      const a = v.avi.audio;
      if (a) {                                            // its sound: a RIFF WAVE of it in memory, through PlaySound's player
        const n = a.data.length, al = a.ch * a.bits / 8;
        if (!v.wave) {
          const p = v.wave = x.win.heapAlloc(44 + n);
          x.write(p, new TextEncoder().encode('RIFF')); x.w32(p + 4, 36 + n); x.write(p + 8, new TextEncoder().encode('WAVEfmt '));
          x.w32(p + 16, 16); x.w16(p + 20, 1); x.w16(p + 22, a.ch); x.w32(p + 24, a.rate); x.w32(p + 28, a.rate * al); x.w16(p + 32, al); x.w16(p + 34, a.bits);
          x.write(p + 36, new TextEncoder().encode('data')); x.w32(p + 40, n); x.write(p + 44, a.data);
        }
        playMemory(x, v.wave, 5);                         // SND_ASYNC | SND_MEMORY
      }
      videoTick(x);
    },
    stop: (x, id) => { const v = videos.get(id); if (v && v.playing) endVideo(x, id, 4); },
    close: (x, id) => { const v = videos.get(id); if (!v) return; if (v.playing) endVideo(x, id, 4); videos.delete(id); },
  };
  const endVideo = (x, id, code) => {
    const v = videos.get(id); if (!v) return;
    v.playing = false; if (v.avi && v.avi.audio) playMemory(x, 0, 0);
    if (v.notify) st.msgs.push({ msg: 0x3b9, wp: code, lp: id, ...(v.notify !== st.hwnd ? { hwnd: v.notify } : {}) });
    v.notify = 0;
  };
  /** The playing videos taken to the frame now due, the last one drawn; the time the next is due. */
  const videoTick = (x) => {
    let next = Infinity;
    for (const [id, v] of videos) {
      if (!v.playing || !v.avi) continue;
      const a = v.avi, due = Math.min(a.frames.length, Math.floor((x.lx.mono() - v.t0) * 1e6 / a.usPerFrame) + 1);
      if (due <= v.at) { next = Math.min(next, v.t0 + v.at * a.usPerFrame / 1e6); continue; }
      while (v.at < due) decodeFrame(a.frames[v.at++], v.idx, a.w, a.h, v.pal);
      // At its destination ("put ... destination at x y w h"), scaled to it; else at the corner, its own size.
      const t = target(x, dcFor(v.parent === st.hwnd ? 0 : v.parent));
      if (t) {
        const [dx, dy, dw, dh] = v.dest || [0, 0, a.w, a.h];
        for (let j = 0; j < dh; j++) {
          const Y = dy + j, sy = Math.floor(j * a.h / dh); if (Y < 0 || Y >= t.h) continue;
          for (let i = 0; i < dw; i++) { const X = dx + i; if (X >= 0 && X < t.w) t.px[Y * t.w + X] = v.pal[v.idx[sy * a.w + Math.floor(i * a.w / dw)]]; }
        }
        t.done();
      }
      if (v.at >= a.frames.length) endVideo(x, id, 1);
      else next = Math.min(next, v.t0 + v.at * a.usPerFrame / 1e6);
    }
    return next;
  };
  st.videoTick = videoTick;
  /*
   * mmio: RIFF files read chunk by chunk (Pinball's sounds). A file of the program's disk, its position kept;
   * MMCKINFO is ckid, cksize, fccType, dwDataOffset, dwFlags. mmioDescend finds a chunk (MMIO_FINDCHUNK 10h
   * by its id, MMIO_FINDRIFF 20h / MMIO_FINDLIST 40h by its form type) within its parent, or the next one;
   * mmioAscend goes past the chunk's end (and its pad byte).
   */
  const mmios = new Map(); let mmioNext = 0x6100;
  const mmio = {
    // The buffered side of mmio (MMIOINFO's own buffer): not here -- no buffer is given (cchBuffer 0), so a
    // program reads with mmioRead; advancing one fails (MMIOERR_CANNOTEXPAND).
    mmioGetInfo: ['ppu', (x, h, info) => { if (!mmios.has(h)) return 5; x.write(info, new Uint8Array(72)); x.w32(info + 68, h); return 0; }],
    mmioSetInfo: ['ppu', () => 0], mmioAdvance: ['ppu', () => 0x108],
    mmioOpenA: ['ppu', (x, pName, info, flags) => {
      if (flags & 0x1003) return 0;                                   // MMIO_WRITE, MMIO_READWRITE, MMIO_CREATE: no
      const f = pName && diskFile(x.str(pName)); if (!f || !f.bytes) { if (info) x.w32(info + 12, 257); return 0; }   // MMIOERR_FILENOTFOUND
      mmios.set(++mmioNext, { f, pos: 0 }); return mmioNext;
    }],
    mmioClose: ['pu', (x, h) => (mmios.delete(h) ? 0 : 5)],
    mmioRead: ['ppi', (x, h, buf, n) => {
      const m = mmios.get(h); if (!m) return -1;
      const k = Math.max(0, Math.min(n, m.f.size - m.pos)); x.write(buf, m.f.bytes.subarray(m.pos, m.pos + k)); m.pos += k; return k;
    }],
    mmioSeek: ['pii', (x, h, off, origin) => { const m = mmios.get(h); if (!m) return -1; m.pos = Math.max(0, (origin === 1 ? m.pos : origin === 2 ? m.f.size : 0) + off); return m.pos; }],
    mmioDescend: ['pppu', (x, h, ck, parent, flags) => {
      const m = mmios.get(h); if (!m) return 5;
      const b = m.f.bytes, end = parent ? x.r32(parent + 12) + x.r32(parent + 4) : m.f.size, u32 = (o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
      const want = x.r32(ck), wantType = x.r32(ck + 8);
      for (let at = m.pos; at + 8 <= end; at += 8 + ((u32(at + 4) + 1) & ~1)) {
        const id = u32(at), size = u32(at + 4), list = id === 0x46464952 || id === 0x5453494c;   // 'RIFF', 'LIST'
        const type = list ? u32(at + 8) : 0;
        const ok = flags & 0x20 ? id === 0x46464952 && type === wantType : flags & 0x40 ? id === 0x5453494c && type === wantType : flags & 0x10 ? id === want : true;
        if (!ok) continue;
        x.w32(ck, id); x.w32(ck + 4, size); x.w32(ck + 8, type); x.w32(ck + 12, at + 8); x.w32(ck + 16, 0);
        m.pos = at + 8 + (list ? 4 : 0); return 0;
      }
      return 0x101;                                                   // MMIOERR_CHUNKNOTFOUND
    }],
    mmioAscend: ['ppu', (x, h, ck) => { const m = mmios.get(h); if (!m) return 5; m.pos = x.r32(ck + 12) + ((x.r32(ck + 4) + 1) & ~1); return 0; }],
  };
  const winmm = {
    ...mmio,
    // No joystick: none counted, and the one asked about is unplugged (JOYERR_UNPLUGGED).
    joyGetNumDevs: ['', () => 0], joyGetDevCapsA: ['upu', () => 167], joyGetDevCapsW: ['upu', () => 167], joyGetPosEx: ['up', () => 167], joyGetPos: ['up', () => 167],
    timeGetTime: ['', (x) => ms(x)], timeBeginPeriod: ['u', () => 0], timeEndPeriod: ['u', () => 0],
    // TIMECAPS: periods from 1 ms to a million.
    timeGetDevCaps: ['pu', (x, p, n) => { if (!p || n < 8) return 97; x.w32(p, 1); x.w32(p + 4, 1000000); return 0; }],
    /*
     * timeSetEvent(delay, resolution, callback, user, flags): a multimedia timer, as winmm runs it -- a
     * thread of its own that sleeps the delay and calls the program's TimeProc(id, 0, user, 0, 0), once or
     * (TIME_PERIODIC) until timeKillEvent; with TIME_CALLBACK_EVENT_SET (10h) it sets that event instead.
     * The thread is guest code made here, so the callback runs as any thread of the program, in turn with
     * the others. Jazz Jackrabbit 2 mixes its sound so, a buffer of waveOut's at each tick.
     */
    timeSetEvent: ['uupuu', (x, delay, res, cb, user, flags) => {
      const k32 = x.win.modules.get('kernel32.dll').exports, id = (st.mmTimers = (st.mmTimers | 0) + 1);
      const data = x.win.heapAlloc(12), code = x.win.heapAlloc(96), b = [];
      x.w32(data, 0); x.w32(data + 4, k32.get('Sleep')); x.w32(data + 8, k32.get('SetEvent'));
      const d32 = (v) => b.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
      const killed = () => { b.push(0x83, 0x3d); d32(data); b.push(0x00, 0x0f, 0x85); const at = b.length; d32(0); return at; };   // cmp [data],0; jne end
      const ends = [killed()];
      b.push(0x68); d32(Math.max(1, delay)); b.push(0xff, 0x15); d32(data + 4);                // Sleep(delay)
      ends.push(killed());
      if (flags & 0x30) { b.push(0x68); d32(cb); b.push(0xff, 0x15); d32(data + 8); }          // SetEvent(event)
      else { b.push(0x6a, 0, 0x6a, 0, 0x68); d32(user); b.push(0x6a, 0, 0x68); d32(id); b.push(0xb8); d32(cb); b.push(0xff, 0xd0); }
      if (flags & 1) { b.push(0xe9); d32(-(b.length + 4)); }                                     // TIME_PERIODIC: again
      const end = b.length; b.push(0xc3);
      for (const at of ends) { const r = end - (at + 4); b.splice(at, 4, r & 255, (r >>> 8) & 255, (r >>> 16) & 255, (r >>> 24) & 255); }
      x.write(code, Uint8Array.from(b));
      (st.mmTimer ||= new Map()).set(id, data);
      x.win.createThread(code, 0);
      return id;
    }],
    timeKillEvent: ['u', (x, id) => { const d = st.mmTimer && st.mmTimer.get(id); if (!d) return 97; x.w32(d, 1); st.mmTimer.delete(id); return 0; }],   // TIMERR_NOCANDO
    // midiOut: one device, MIRAGE's General MIDI synthesizer (src/midi.js), as Windows' MIDI mapper
    // sends to its GS synthesizer. Photon Race 2 (2008) plays its music so: short messages, no SysEx.
    midiOutGetNumDevs: ['', () => 1],
    midiOutGetDevCapsA: ['upu', (x, dev, caps, size) => {              // MIDIOUTCAPSA: MOD_SWSYNTH, 32 voices, 16 channels
      if (!caps || size < 52) return 11;                               // MMSYSERR_INVALPARAM
      x.write(caps, new Uint8Array(52)); x.w16(caps, 1); x.w16(caps + 2, 1); x.w32(caps + 4, 0x0100);
      x.write(caps + 8, new TextEncoder().encode('MIRAGE General MIDI\0'));
      x.w16(caps + 40, 7); x.w16(caps + 42, 32); x.w16(caps + 44, 32); x.w16(caps + 46, 0xffff); x.w32(caps + 48, 1);
      return 0;
    }],
    midiOutOpen: ['ppppu', (x, ph, dev, cb, inst, flags) => { x.lx.midi(); if (ph) x.w32(ph, 0x6001); return 0; }],
    midiOutShortMsg: ['pu', (x, h, msg) => { x.lx.midi().short(msg); return 0; }],
    midiOutLongMsg: ['ppu', (x, h, hdr) => { x.w32(hdr + 16, x.r32(hdr + 16) | 1); return 0; }],      // SysEx: WHDR_DONE, nothing played
    midiOutPrepareHeader: ['ppu', (x, h, hdr) => { x.w32(hdr + 16, x.r32(hdr + 16) | 2); return 0; }],
    midiOutUnprepareHeader: ['ppu', (x, h, hdr) => { x.w32(hdr + 16, x.r32(hdr + 16) & ~2); return 0; }],
    midiOutReset: ['p', (x) => { x.lx.midi().reset(); return 0; }],
    midiOutClose: ['p', (x) => { x.lx.midi().reset(); return 0; }],
    midiOutSetVolume: ['pu', () => 0], midiOutGetVolume: ['pp', (x, h, p) => { if (p) x.w32(p, 0xffffffff); return 0; }],
    /*
     * MCI: the "sequencer" device only, a Standard MIDI File played through the General MIDI synthesizer
     * (src/midi.js parseSMF, machine.midi.play). Photon Race 2 opens its .mid (MCI_OPEN with
     * MCI_OPEN_ELEMENT | MCI_OPEN_TYPE), then MCI_PLAY. Other devices (waveaudio, cdaudio): no such device.
     */
    mciSendCommandA: ['uuup', (x, dev, msg, flags, parms) => {
      if (msg === 0x803) {                                             // MCI_OPEN
        const type = flags & 0x2000 && !(flags & 0x1000) ? x.str(x.r32(parms + 8)).toLowerCase() : '';
        const elem = flags & 0x200 ? x.str(x.r32(parms + 12)) : '';
        if (type && type !== 'sequencer') return 263;                 // MCIERR_INVALID_DEVICE_NAME
        if (!type && !/\.(mid|midi|rmi)$/i.test(elem)) return 263;
        const f = elem && diskFile(elem);
        if (!f || !f.bytes) return 275;                               // MCIERR_FILE_NOT_FOUND
        let ev;
        try { ev = parseSMF(f.bytes.subarray(0, f.size)); } catch { return 0x116; }   // MCIERR_INVALID_FILE
        st.mci.set(st.mciNext, ev);
        x.w32(parms + 4, st.mciNext++);
        return 0;
      }
      // A video opened by mciSendStringA (src/win32/classic.js): played at once to its end -- MCI_PLAY with
      // MCI_NOTIFY (1) posts MM_MCINOTIFY, MCI_NOTIFY_SUCCESSFUL, to the window in its parameters' first
      // field; its other commands (window, put, where, stop, close) do nothing.
      if (st.video.has(dev)) {
        if (msg === 0x806) st.video.play(x, dev, flags & 1 && parms ? x.r32(parms) : 0);   // MCI_PLAY, MCI_NOTIFY's window first in its parameters
        else if (msg === 0x808 || msg === 0x809) st.video.stop(x, dev);                    // MCI_STOP, MCI_PAUSE
        else if (msg === 0x804) st.video.close(x, dev);                                     // MCI_CLOSE
        else if (msg === 0x841 && flags & 0x10000 && parms) st.video.window(dev, x.r32(parms + 4));   // MCI_WINDOW, MCI_DGV_WINDOW_HWND
        return 0;
      }
      const ev = st.mci.get(dev);
      if (!ev) return 257;                                             // MCIERR_INVALID_DEVICE_ID
      if (msg === 0x806) { x.lx.midi().play(ev); st.mciPlaying = dev; return 0; }      // MCI_PLAY
      if (msg === 0x808 || msg === 0x804 || msg === 0x809) {          // MCI_STOP, MCI_CLOSE, MCI_PAUSE
        if (st.mciPlaying === dev) { x.lx.midi().play(null); st.mciPlaying = 0; }
        if (msg === 0x804) st.mci.delete(dev);
        return 0;
      }
      if (msg === 0x814 && parms) {                                    // MCI_STATUS: the mode (MCI_STATUS_MODE) only
        x.w32(parms + 4, x.r32(parms + 8) === 4 ? (st.mciPlaying === dev && x.lx.midi().playing() ? 526 : 525) : 0);
        return 0;
      }
      return 0;
    }],
    sndPlaySoundA: ['pu', (x, p, flags) => playMemory(x, p, flags)],
    PlaySoundA: ['ppu', (x, p, mod, flags) => playMemory(x, p, flags), { ordinal: 2 }],   // winmm's ordinal 2 (Spider imports it so)
    waveOutGetNumDevs: ['', () => 1],
    // The mixer and the auxiliary devices (CD audio's volume): none here, MMSYSERR_BADDEVICEID / NODRIVER.
    mixerGetDevCapsA: ['upu', () => 2],                                // MMSYSERR_BADDEVICEID: no mixer
    mixerGetNumDevs: ['', () => 0], mixerOpen: ['ppuuu', (x, ph) => { if (ph) x.w32(ph, 0); return 6; }], mixerClose: ['p', () => 0],
    mixerGetLineInfoA: ['ppu', () => 5], mixerGetLineControlsA: ['ppu', () => 5], mixerGetControlDetailsA: ['ppu', () => 5], mixerSetControlDetails: ['ppu', () => 5],
    auxGetNumDevs: ['', () => 0], auxGetDevCapsA: ['upu', () => 2], auxGetVolume: ['up', () => 2], auxSetVolume: ['uu', () => 2],
    // WAVEOUTCAPSA: every PCM format of 8 and 16 bits at 11, 22 and 44 kHz (0xfff), stereo, volume control.
    waveOutGetDevCapsA: ['upu', (x, dev, caps, size) => {
      if (!caps || size < 52) return 11;
      x.write(caps, new Uint8Array(52)); x.w16(caps, 1); x.w16(caps + 2, 2); x.w32(caps + 4, 0x0100);
      x.write(caps + 8, new TextEncoder().encode('MIRAGE Wave Out\0')); x.w32(caps + 40, 0xfff); x.w16(caps + 44, 2); x.w32(caps + 48, 4);
      return 0;
    }],
    // WAVEOUTCAPSW: the A one's fields, its name in 32 WCHARs (84 bytes).
    waveOutGetDevCapsW: ['upu', (x, dev, caps, size) => {
      if (!caps || size < 84) return 11;
      const t = x.win.heapAlloc(52);
      try { winmm.waveOutGetDevCapsA[1](x, dev, t, 52); x.write(caps, new Uint8Array(84)); x.write(caps, x.bytes(t, 8));
        const name = x.str(t + 8, 32); for (let i = 0; i < name.length; i++) x.w16(caps + 8 + 2 * i, name.charCodeAt(i));
        x.write(caps + 72, x.bytes(t + 40, 12)); } finally { x.win.heapFree(t); }
      return 0;
    }],
    waveOutGetErrorTextW: ['upu', (x, err, buf, n) => { const t = `MMSYSERR ${err}`; for (let i = 0; i < Math.min(t.length, n - 1); i++) x.w16(buf + 2 * i, t.charCodeAt(i)); if (n > 0) x.w16(buf + 2 * Math.min(t.length, n - 1), 0); return 0; }],
    // MIDI streams (midiStreamOpen, SDL_mixer's): not made here -- MMSYSERR_NOTSUPPORTED (8), and an unknown
    // stream's handle MMSYSERR_INVALHANDLE (5); a program plays its MIDI by midiOutShortMsg, or not at all.
    midiStreamOpen: ['ppuppu', () => 8], midiStreamClose: ['p', () => 5], midiStreamProperty: ['ppu', () => 5], midiStreamOut: ['ppu', () => 5],
    midiStreamPause: ['p', () => 5], midiStreamRestart: ['p', () => 5], midiStreamStop: ['p', () => 5],
    // waveIn: no recording device (MMSYSERR_BADDEVICEID, 2; an unknown handle MMSYSERR_INVALHANDLE, 5).
    waveInGetNumDevs: ['', () => 0], waveInGetDevCapsW: ['upu', () => 2], waveInGetDevCapsA: ['upu', () => 2], waveInOpen: ['ppppuu', () => 2], waveInStop: ['p', () => 5],   // no microphone: MMSYSERR_BADDEVICEID, INVALHANDLE
    waveInClose: ['p', () => 5], waveInPrepareHeader: ['ppu', () => 5], waveInUnprepareHeader: ['ppu', () => 5], waveInAddBuffer: ['ppu', () => 5],
    waveInStart: ['p', () => 5], waveInReset: ['p', () => 5],
    // waveOutOpen(&hwo, device, WAVEFORMATEX*, callback, instance, flags): PCM 8/16 bits or float, 1-2 channels.
    waveOutOpen: ['ppppuu', (x, ph, dev, wfx, cb, inst, flags) => {
      const tag = x.r16(wfx), ch = x.r16(wfx + 2), rate = x.r32(wfx + 4), align = x.r16(wfx + 12), bits = x.r16(wfx + 14);
      if (!(tag === 1 && (bits === 8 || bits === 16)) && !(tag === 3 && bits === 32) || ch < 1 || ch > 2) return 32;   // WAVERR_BADFORMAT
      if (flags & 1) return 0;                                         // WAVE_FORMAT_QUERY
      Object.assign(wave, { fmt: { tag, ch, rate, bits, align: align || ch * bits / 8 }, queue: [], total: 0, consumed: 0, t0: null, x,
        cb, inst, cbType: flags & 0x70000, done: [], closed: false });
      x.lx.setSoundSource(drain);
      if (wave.cbType) waveNotifier(x);
      if (ph) x.w32(ph, 0x5001);
      return 0;
    }],
    waveOutPrepareHeader: ['ppu', (x, h, hdr) => { x.w32(hdr + 16, x.r32(hdr + 16) | 2); return 0; }],                 // WHDR_PREPARED
    // A header still queued is not let go: WAVERR_STILLPLAYING (as Wine's winmm), which is how a
    // synthesizer's thread waits for its buffer to come back (Retrospection unprepares until it may).
    waveOutUnprepareHeader: ['ppu', (x, h, hdr) => {
      if (wave.fmt) retire(x, played(x.lx.mono()));
      if (x.r32(hdr + 16) & 0x10) return 33;
      x.w32(hdr + 16, x.r32(hdr + 16) & ~2); return 0;
    }],
    waveOutWrite: ['ppu', (x, h, hdr) => {
      const now = x.lx.mono(), ptr = x.r32(hdr), len = x.r32(hdr + 4), flags = x.r32(hdr + 16);
      const loops = (flags & 0xc) === 0xc ? Math.max(1, x.r32(hdr + 20)) : 1;   // WHDR_BEGINLOOP | WHDR_ENDLOOP
      if (wave.t0 === null) wave.t0 = now;
      else if (played(now) >= wave.total) wave.t0 = now - wave.total / bps();   // the queue had run dry: play on from here
      wave.queue.push({ hdr, ptr, len, start: wave.total, end: wave.total + len * loops });
      wave.total += len * loops;
      x.w32(hdr + 16, (x.r32(hdr + 16) | 0x10) & ~1);                 // WHDR_INQUEUE
      return 0;
    }],
    // waveOutGetPosition(hwo, MMTIME*, size): TIME_SAMPLES or TIME_MS when asked, else TIME_BYTES.
    waveOutGetPosition: ['ppu', (x, h, mmt) => {
      if (!wave.fmt) return 5;                                         // MMSYSERR_INVALHANDLE
      const pos = played(x.lx.mono()), type = x.r32(mmt);
      retire(x, pos);
      if (type === 2) x.w32(mmt + 4, pos / wave.fmt.align);
      else if (type === 1) x.w32(mmt + 4, Math.floor(pos / bps() * 1000));
      else { x.w32(mmt, 4); x.w32(mmt + 4, pos); }
      return 0;
    }],
    waveOutReset: ['p', (x) => { retire(x, Infinity); wave.queue = []; wave.total = wave.consumed = played(x.lx.mono()); return 0; }],
    waveOutClose: ['p', () => { wave.closed = true; return 0; }],
    // The notifier's wait (waveNotifier): the next header done, 0 once the device is closed or opened anew.
    MIRAGE_waveDone: ['u', (x, gen) => {
      if (gen !== wave.gen || wave.closed || !wave.fmt) return 0;
      if (wave.t0 !== null) retire(x, played(x.lx.mono()));
      if (wave.done.length) return wave.done.shift();
      const now = x.lx.mono(), next = wave.queue.length && wave.t0 !== null ? wave.t0 + wave.queue[0].end / bps() : now + 0.01;
      return x.waitUntil(Math.max(next, now + 0.001));
    }],
    waveOutGetVolume: ['pp', (x, h, p) => { if (p) x.w32(p, 0xffffffff); return 0; }],   // both channels full
    waveOutSetVolume: ['pu', () => 0], waveOutPause: ['p', () => 0], waveOutRestart: ['p', () => 0],
  };
  Object.assign(shared, { winmm });
}
