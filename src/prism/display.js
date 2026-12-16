// display.js — a PRISM process's screen, keyboard, mouse and sound in the page (PRISM's docs/ARCHITECTURE.md,
// "A display"): its worker (src/prism/worker.js) hands over src/env/webhost.js's control block and the
// program's memory, both shared, once before main; the page reads the frame out of that memory and writes
// keys and the pointer into the control block, as PRISM's own page (web/app.js) does. Nothing is copied
// between them but the frame the canvas is given.
import { controlViews, makeKeyboard, makeMouse, wake, SLOT, STATE, KBD_EXTENDED, KEY_HOLD_FRAMES, AUDIO_RING } from '../../vendor/prism/src/env/webhost.js';
import { scancodeForEvent, extendedForEvent } from '../../vendor/prism/src/env/scancodes.js';

/** Show `canvas` in the shape `ratio` (width over height) whatever its own pixels', as large as its parent holds it; 0: as
 *  the page's style says (object-fit: contain, square pixels). The canvas keeps the program's own size. */
export function shapeCanvas(canvas, ratio) {
  const s = canvas.style, want = ratio ? String(ratio) : '';
  if ((canvas.dataset.shape || '') === want) return;
  canvas.dataset.shape = want;
  if (canvas.parentElement) canvas.parentElement.style.containerType = ratio ? 'size' : '';
  s.objectFit = ratio ? 'fill' : ''; s.margin = ratio ? 'auto' : '';
  s.width = ratio ? `min(100cqw, ${ratio} * 100cqh)` : ''; s.height = ratio ? `min(100cqh, 100cqw / ${ratio})` : '';
}

/** `d`: { control, memory } from the worker, and `bitmap`, WebGL's latest frame (src/node/host.js puts it there). Returns the page's handle on that program's display. */
export function prismDisplay(d) {
  const views = controlViews(d.control), ctrl = views.ctrl, guest = new Uint8Array(d.memory);
  const keyboard = makeKeyboard(views), mouse = makeMouse(views);
  let image = null, lut = null, palGen = -1, buttons = 0, audioCtx = null, audioNode = null, closed = false;
  Atomics.store(ctrl, SLOT.FOCUS, typeof document === 'undefined' || document.hasFocus() ? 1 : 0);
  mouse.present(true);
  const focus = () => Atomics.store(ctrl, SLOT.FOCUS, 1), blur = () => { Atomics.store(ctrl, SLOT.FOCUS, 0); buttons = 0; mouse.buttons(0); };
  const page = typeof addEventListener === 'function';                   // a page's window (not in a test's Node)
  if (page) { addEventListener('focus', focus); addEventListener('blur', blur); }
  const asciiOf = (e) => (e.key === 'Enter' ? 13 : e.key === 'Backspace' ? 8 : e.key === 'Tab' ? 9 : e.key === 'Escape' ? 27 : e.key && e.key.length === 1 ? e.key.charCodeAt(0) : 0);
  // Sound: the device the program opened (AUDIO_RATE), played by PRISM's worklet off the ring in the control
  // block -- started once the program has opened one; a page that has had no gesture yet resumes on the next.
  const startAudio = async () => {
    if (audioCtx || typeof AudioContext === 'undefined') return;
    try {
      audioCtx = new AudioContext();
      await audioCtx.audioWorklet.addModule(new URL('../../vendor/prism/web/audio-worklet.js', import.meta.url));
      if (closed) return;
      audioNode = new AudioWorkletNode(audioCtx, 'guest-audio', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { control: d.control, ringSamples: AUDIO_RING } });
      audioNode.connect(audioCtx.destination);
      if (audioCtx.state !== 'running') { const go = () => { if (audioCtx) audioCtx.resume(); removeEventListener('pointerdown', go); removeEventListener('keydown', go); }; addEventListener('pointerdown', go); addEventListener('keydown', go); }
      await audioCtx.resume();
    } catch (e) { console.warn(`PRISM display: no sound (${e.message || e})`); }
  };
  const pd = {
    /** The program presents a frame: the page shows it rather than the console. */
    shown: () => !closed && Atomics.load(ctrl, SLOT.TEXTMODE) === 0 && Atomics.load(ctrl, SLOT.WIDTH) > 0 && (Atomics.load(ctrl, SLOT.PIXELS) > 0 || Atomics.load(ctrl, SLOT.PIXFMT) === 2),
    ended: () => { const s = Atomics.load(ctrl, SLOT.STATE); return s === STATE.EXITED || s === STATE.ERROR; },
    /** The frames the program has presented, WebGL's (d.bitmaps) among them. */
    frames: () => (Atomics.load(ctrl, SLOT.FRAME) >>> 0) + (d.bitmaps || 0),
    /** The time its thread spent waiting (PRISM's pacer, its sleeps), in tenths of a millisecond; its kernel calls are not in it. */
    idle: () => Atomics.load(ctrl, SLOT.IDLE),
    /** Which pointer the program wants: 1 visible (its position), 2 captured (its motion). */
    pointer: () => mouse.wanted(),
    /** The shape the picture is shown in, width over height (a DOS program's 320x200 on its 4:3 monitor); 0: its own, square pixels. */
    aspect: () => { const a = Atomics.load(ctrl, SLOT.ASPECT) >>> 0; return a & 0xffff ? (a >>> 16) / (a & 0xffff) : 0; },
    /** The frame into the canvas, sized to it: B, G, R, A in memory (PIXFMT 32; a canvas wants R first), or a
     *  byte a pixel (PIXFMT 0, an X client's PseudoColor XImage) through the palette: the control block's copy,
     *  read again when PALGEN moves, or one the program keeps in its memory (PAL_ADDR), as PRISM's page reads it.
     *  PIXFMT 2, OpenGL's: the ImageBitmap the worker sent, drawn and let go. */
    paint(canvas) {
      const w = Atomics.load(ctrl, SLOT.WIDTH), h = Atomics.load(ctrl, SLOT.HEIGHT), p0 = Atomics.load(ctrl, SLOT.PIXELS), fmt = Atomics.load(ctrl, SLOT.PIXFMT);
      if (fmt === 2) {
        if (audioCtx === null && Atomics.load(ctrl, SLOT.AUDIO_RATE) > 0) startAudio();
        const b = d.bitmap;
        if (!b) return;                                                    // no new frame: the canvas keeps the last
        d.bitmap = null;
        if (canvas.width !== b.width || canvas.height !== b.height) { canvas.width = b.width; canvas.height = b.height; }
        canvas.getContext('2d').drawImage(b, 0, 0);
        b.close();
        return;
      }
      if ((fmt !== 32 && fmt !== 0) || p0 + w * h * (fmt === 32 ? 4 : 1) > guest.length) return;
      if (audioCtx === null && Atomics.load(ctrl, SLOT.AUDIO_RATE) > 0) startAudio();
      const cx = canvas.getContext('2d');
      if (!image || image.width !== w || image.height !== h || canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; image = cx.createImageData(w, h); }
      const dst = new Uint32Array(image.data.buffer);
      if (fmt === 32) for (let i = 0, n = w * h, p = p0; i < n; i++, p += 4) dst[i] = 0xff000000 | (guest[p] << 16) | (guest[p + 1] << 8) | guest[p + 2];
      else {
        const addr = Atomics.load(ctrl, SLOT.PAL_ADDR), gen = Atomics.load(ctrl, SLOT.PALGEN);
        let src = null;
        if (addr) { const at = Atomics.load(ctrl, SLOT.PAL_INDIRECT) ? new DataView(guest.buffer).getInt32(addr, true) : addr; if (at > 0 && at + 768 <= guest.length) src = guest.subarray(at, at + 768); }
        else if (gen !== palGen || !lut) { src = views.pal; palGen = gen; }
        if (src) { lut = lut || new Uint32Array(256); for (let i = 0; i < 256; i++) lut[i] = 0xff000000 | (src[i * 3 + 2] << 16) | (src[i * 3 + 1] << 8) | src[i * 3]; }
        if (!lut) return;
        for (let i = 0, n = w * h; i < n; i++) dst[i] = lut[guest[p0 + i]];
      }
      cx.putImageData(image, 0, 0);
    },
    /** A key of the page's (keydown, keyup): its PC scan code and the character it typed; true when taken. */
    key(e, down) {
      const sc = scancodeForEvent(e);
      if (!sc) return false;
      const ext = extendedForEvent(e) ? KBD_EXTENDED : 0;
      views.keys[sc] = down ? 1 : 0;
      if (down) views.latch[sc] = KEY_HOLD_FRAMES;                         // a tap lasts until it is sampled
      keyboard.push(down ? sc : sc | 0x80, down ? asciiOf(e) : 0, ext);
      wake(ctrl);
      return true;
    },
    /** The pointer: at (x, y) of the frame (visible), or moved by (dx, dy) (captured); buttons bit 0 left, 1 right, 2 middle. */
    at(x, y) { mouse.at(x, y); },
    move(dx, dy) { mouse.move(dx, dy); },
    button(b, down) {
      const bit = b === 0 ? 1 : b === 2 ? 2 : b === 1 ? 4 : 0;
      buttons = down ? buttons | bit : buttons & ~bit;
      // A release shown a moment later (PRISM's page does the same): a click within one of the program's
      // frames would otherwise be seen by neither its press nor its release.
      if (down) mouse.buttons(buttons); else { const now = buttons; setTimeout(() => { if (!closed) mouse.buttons(now); }, 60); }
    },
    /** The page stops it: the program's own way first (STOP), the worker is ended by the kernel after. */
    close(stop = true) {
      if (closed) return;
      closed = true;
      if (d.bitmap) { d.bitmap.close(); d.bitmap = null; }
      if (stop) { Atomics.store(ctrl, SLOT.STOP, 1); wake(ctrl); }
      if (page) { removeEventListener('focus', focus); removeEventListener('blur', blur); }
      if (audioNode) audioNode.disconnect();
      if (audioCtx) audioCtx.close();
    },
  };
  /** `35 fps · max ≈ 120` since its last call (frameMeter). */
  pd.rate = frameMeter(pd);
  return pd;
}

/** A status line's rate, as PRISM's page gives it: `35 fps · max ≈ 400`, the frames a second since the last call, and what
 *  they would be if the program never waited -- its frames over the time it worked, both summed over the last five calls,
 *  so that a second of menu or of loading does not swing it. A program at its own pace (Heretic's 35 tics) shows its
 *  room; one that works all the time is at its maximum. Only where its waits are PRISM's (a DOS program): a Linux one
 *  sleeps in MIRAGE's kernel, which this does not see, and would look at its maximum. */
export function frameMeter(pd, span = 5) {
  let t0 = performance.now(), f0 = pd.frames(), i0 = pd.idle();
  const window = [];
  return () => {
    const now = performance.now(), f = pd.frames(), i = pd.idle(), ms = Math.max(1, now - t0);
    const frames = f - f0, worked = ms - Math.min(ms, Math.max(0, ((i - i0) | 0) / 10));
    t0 = now; f0 = f; i0 = i;
    if (!frames) window.length = 0;                                          // loading, not drawing: no part of the average
    else { window.push({ frames, ms, worked }); if (window.length > span) window.shift(); }
    const sum = (k) => window.reduce((a, w) => a + w[k], 0), all = sum('frames');
    const max = sum('worked') > 0.95 * sum('ms') ? (all * 1000) / sum('ms') : (all * 1000) / Math.max(sum('worked'), 1);
    const fps = (frames * 1000) / ms;
    return `${Math.round(fps)} fps · max ≈ ${Math.round(Math.max(max || 0, fps))}`;
  };
}
