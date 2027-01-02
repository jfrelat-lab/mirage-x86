// linuxrun.js — an OASIS Linux image in the browser: MIRAGE-LINUX on a canvas, its keys from the page.
//
// The image's manifest and file tree come from the OASIS server (tools/oasis.mjs): /oasis-fs/{lstat,
// list,read}?p=<path>[&img=<name>]. MIRAGE-LINUX's file system asks synchronously, as a disk would
// answer, so the requests are synchronous too (XMLHttpRequest on the page's own thread). Used by
// linux.html (one image) and machines.html (the Linux machine).
import { freePointer } from './freepointer.js';
import { Machine } from './machine.js';
import { installBIOS } from './bios.js';
import { installLinux, cardFor } from './linux.js';
import { Video } from './video.js';
import { Keyboard } from './keyboard.js';
import { VtConsole } from './vtconsole.js';
import { installAudio } from './audio.js';
import { AudioOut } from './audio-out.js';
import { isHlePrism } from './node/host.js';

/** An ELF64 x86-64 file: what cpu64 runs. */
export const isElf64 = (b) => !!b && b.length > 18 && b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46 && b[18] === 62 && b[19] === 0;

/**
 * Keep for an amd64 program (src/snapshot.js): the machine's graph has cpu64's processes, pages and clock
 * (lx.x64, plain data), but the running CPU64 is the fresh machine's own object, not walked -- its
 * registers go here, as a snapshot hook (JSON: each register file as its bytes), and come back into it.
 * A process waiting in the queue holds a CPU64 of its own (a fork's child, an execve'd one): a moment with
 * one cannot be taken back yet (the restore says so, and the page starts afresh).
 */
export function keepX64(lx, mc, snapHook) {
  const bytes = (t) => Array.from(new Uint8Array(t.buffer, t.byteOffset, t.byteLength));
  const typed = (like, b) => new like.constructor(Uint8Array.from(b).buffer);
  snapHook(mc, 'x64', () => {
    const x = lx.x64Save();
    if (!x) return null;
    const st = {};
    for (const [f, v] of Object.entries(x.st)) st[f] = ArrayBuffer.isView(v) ? { b: bytes(v) } : v;
    return { st, instret: lx.x64.cpu.instret };
  }, (d) => {
    if (!d || !lx.x64.cpu) return;
    const c = lx.x64.cpu, st = {};
    lx.x64.adopt();
    for (const [f, v] of Object.entries(d.st)) st[f] = v && v.b ? typed(c[f], v.b) : v;
    lx.x64Restore({ token: lx.x64.token, st });
    c.instret = d.instret;
  });
}

/** A synchronous view of the image's tree, as lx.host wants it. */
export function oasisHost(imgName) {
  const q = (p) => `p=${encodeURIComponent(p)}` + (imgName ? `&img=${encodeURIComponent(imgName)}` : '');
  const sync = (op, p, binary) => {
    const x = new XMLHttpRequest();
    x.open('GET', `/oasis-fs/${op}?${q(p)}`, false);
    if (binary) x.overrideMimeType('text/plain; charset=x-user-defined');
    x.send();
    if (x.status !== 200) return null;
    if (!binary) return JSON.parse(x.responseText);
    // A zero comes before the bytes: a byte order mark at the start of a file (EF BB BF) would have the browser decode
    // it as UTF-8, whatever charset is asked for.
    const s = x.responseText, b = new Uint8Array(s.length - 1);
    for (let i = 0; i < b.length; i++) b[i] = s.charCodeAt(i + 1) & 0xff;
    return b;
  };
  return { lstat: (p) => sync('lstat', p), list: (p) => sync('list', p) || [], read: (p) => sync('bytes', p, true) };
}

/**
 * Start an image's entry on `canvas`. `onOutput(text)` gets what it writes to its console or stdout,
 * `onStatus(text)` a line a second (speed) and the end. `moment`: a kept moment's bytes (keep's), which the
 * machine goes on from in place of the entry's start -- its processes, files, console and clock as kept.
 * An Android application: `kept`, what `saved()` gave in an earlier run (its files as it left them); `onSaved()`, it wrote again;
 * `openUrl(url)`, a link it sends to the phone's browser.
 * Returns { mc, lx, keep, resumed, saved, stop }.
 */
export async function startLinux({ canvas, img, host, user, moment = null, term = null, full = null, kept = null, onSaved = null, openUrl = null, onOutput = () => {}, onStatus = () => {} }) {
  const m = img.machine || {};
  // world "win32": the entry is a PE .exe, run by MIRAGE-WIN32 (src/win32) on the same machinery; its
  // RAM is what its image reserves, which a Crinkler intro touches much of.
  // A program PRISM compiled, its entry there: a process of MIRAGE-LINUX, with the same windows (src/prism/worker.js).
  const exe = img.world === 'win32' ? host.read((img.entry || {}).run) : null;
  const win32 = img.world === 'win32' && !isHlePrism(exe);
  if (win32 && !exe) throw new Error(`${(img.entry || {}).run}: not in the image`);
  const win32Mod = win32 ? await import('./win32/index.js') : null;
  // A 64-bit program (PE32+, x86-64): MIRAGE-WIN64 (src/win64), the same Windows APIs on cpu64, in a
  // MIRAGE-LINUX address space -- 256 MiB, as its tests give it (tools/win64).
  const win64 = win32 && (await import('./win64/pe64.js')).peHeader64(new Uint8Array(exe)) !== null, win64Mod = win64 ? await import('./win64/index.js') : null;
  const ram = win64 ? Math.max(256, m.mem || 0) << 20 : win32 ? win32Mod.win32Memory(exe, m.mem || 0) : (m.mem || 64) << 20;
  // A Cirrus has its 32 MiB aperture above the RAM, as on a PCI bus (src/bios.js): the address space
  // twice the RAM (a power of two).
  // `machine.x87: "exact"`: the x87 in 80-bit precision (src/fpu-exact.js), as a musl program's arithmetic needs it.
  const x87 = m.x87 === 'exact' ? { x87: 'exact', fpuExact: (await import('./fpu-exact.js')).installFPUExact } : {};
  // An Android game: at least a Pentium 4, as the Android x86 ABI asks (SSE2: Jetpack Joyride's LuaJIT stops without it).
  const cpu = img.world === 'android' ? 'atom' : m.cpu || '686';
  const mc = new Machine({ memSize: m.vga === 'cirrus' ? Math.max(ram * 2, 64 << 20) : ram, ramSize: ram, cpu, ...x87 });
  const vram = cardFor(img);   // a large framebuffer or Windows desktop: more card (linux.js vramFor)
  installBIOS(mc, { ...(m.vga ? { vga: m.vga } : {}), ...(vram ? { vram } : {}) });   // `machine.vga: "cirrus"`: a CL-GD5446 (src/cirrus.js)
  for (const [prop, file] of [['font', 'vga-rom-8x16.bin'], ['font8x8', 'vga-rom-8x8.bin'], ['font8x14', 'vga-rom-8x14.bin']]) {
    try { mc[prop] = new Uint8Array(await (await fetch('assets/' + file)).arrayBuffer()); } catch { /* optional */ }
  }
  const lx = installLinux(mc, { realTime: true, onOutput: (fd, b) => onOutput(new TextDecoder().decode(b)) });
  lx.wasmAsync = true;                         // a large WebAssembly module compiled in the background (src/linux.js)
  lx.wasmWait = true;                          // ...and its reads wait (JSPI): the loop below awaits it (machine.pending)
  // A PRISM process's display (src/prism/display.js, PRISM's format 2): the canvas, the keys and the pointer
  // are its own while it presents frames; when it ends, the console has them back.
  let pd = null;
  let shape = () => {};                                                // shapeCanvas, once a program has a display
  lx.onDisplay = (d) => { import('./prism/display.js').then(({ prismDisplay, shapeCanvas }) => { if (stopped) return; if (pd) pd.close(false); pd = prismDisplay(d); shape = shapeCanvas; }); };
  // Such a process with Windows' windows (src/prism/worker.js): Arial, or the fonts the image names, and its desktop's size.
  lx.win32Desk = async () => ({ desk: m.desktop || null, fonts: await (await import('./win32/fonts.js')).pageFonts(m.fonts || ['Arial'], (t) => onOutput(t + '\n'), !!m.fonts) });
  // Sound: /dev/dsp (src/linux.js) plays on the program's clock, which is the wall clock here; the
  // mixer takes the same one. The output starts with the first click or key, as a browser requires.
  mc.wallOffset = 0; mc.wallClockMs = () => performance.now() + mc.wallOffset;   // a kept moment goes on from its own time (src/snapshot.js)
  installAudio(mc);
  const audio = new AudioOut(mc);
  const wake = () => { audio.start(); window.removeEventListener('keydown', wake); window.removeEventListener('pointerdown', wake); };
  window.addEventListener('keydown', wake); window.addEventListener('pointerdown', wake);
  lx.host = host;
  // machine.hle: libraries made in JavaScript in /usr/lib — ["sdl12", "gl", "glu", "asound"], the GL ones
  // PRISM's (src/hle/prism-gl.js) — for the Linux OpenGL intros of 2003-2010.
  let hle = null, droid = null, phone = null, preload = '', w32in = null, w32wm = null, w32loaded = null;
  if (win32) {
    const [{ prismLibraries }, { win32Apis }] = await Promise.all([import('./hle/prism-gl.js'), import('./win32/api.js')]);
    const { WIN32_GL_EXTENSIONS } = await import('./win32/api.js');
    hle = await prismLibraries(lx, mc.mem, ['gl', 'glu'], { extensions: [...new Set([...WIN32_GL_EXTENSIONS, ...(m.glExtensions || [])])], version: m.glVersion });
    const [glLib, gluLib] = hle.libs;
    // machine.fonts: the TrueType fonts it selects (D3DXCreateText), the visitor's or free ones (src/win32/fonts.js)
    // Without any, DejaVu Sans as Arial, where the font mapper ends: a dialog's text, a button's, a message box's.
    const fonts = await (await import('./win32/fonts.js')).pageFonts(m.fonts || ['Arial'], (t) => onOutput(t + '\n'), !!m.fonts);
    // The files beside the program, and in the directories below it, on its own disk (by their path
    // there): WinQuake's id1/pak0.pak, Abuse's art/ and levels/. The program's own file among them, as on
    // Windows: Half-Life's launcher reads itself to validate ("Could not validate Half-Life" without it).
    // entry.root: the image's folder that is C:'s root, the program in a folder of it with its path there
    // (Unreal Tournament's C:\System\UnrealTournament.exe, which reads ..\Help and ..\Maps); else the
    // program's own folder, the program at C:'s root.
    const root = img.entry.root ? img.entry.root.replace(/\/+$/, '') || '/' : null;
    const files = {}, dir = root || img.entry.run.replace(/\/[^/]*$/, '') || '/';
    (function walk(d, rel) { for (const n of host.list(d)) { const p = `${d === '/' ? '' : d}/${n}`, st = host.lstat(p); if (st && st.type === 'dir') walk(p, rel + n + '/'); else if (st && st.type === 'file') files[rel + n] = { size: st.size, load: () => host.read(p) }; } })(dir, '');
    // entry.env: the program's environment (SDL's hints); machine.codepage: the system's code page, 932 for a
    // Japanese Windows (Cave Story's Shift-JIS text).
    // The visitor's language (machine.lang, else the browser's, when the code page can write it): the
    // language a program's resources are taken in -- Flash Player 8's menus in French for a French browser.
    const { langIdOf } = await import('./win32/api.js'), lang = m.lang ? Number(m.lang) : langIdOf(globalThis.navigator && navigator.language, m.codepage);
    // machine.hle: Windows DLLs made in JavaScript in place of the program's own ("sdl2", src/win32/sdl2.js).
    const w32hle = m.hle ? await (await import('./win32/sdl2.js')).win32HleDlls(m.hle, lx, mc.mem) : [];
    const apis = win32Apis({ gl: glLib.fns, glu: gluLib.fns, fonts, files, env: img.entry.env || {}, codepage: m.codepage, desk: m.desktop, lang, hle: w32hle });
    w32in = apis.input; w32wm = apis.wm;
    const w32path = 'C:\\' + (root ? img.entry.run.slice(root === '/' ? 1 : root.length + 1).split('/').join('\\') : img.entry.run.split('/').pop()), w32args = (img.entry.args || []).join(' ');
    if (win64) {
      // cpu64 runs it: the page's slices (mc.runSlice, below) are its run's, by instructions.
      w32loaded = win64Mod.loadPE64(lx, mc, new Uint8Array(exe), { path: w32path, args: w32args, apis, backend: hle.backend, engine: 'rec' });
      mc.runSlice = (blocks = 20000) => { mc.blocked = false; w32loaded.run(blocks * 10); };
    } else w32loaded = win32Mod.loadPE(lx, mc.mem, mc.cpu, new Uint8Array(exe), { path: w32path, args: w32args, apis, backend: hle.backend });
  } else if (img.world === 'android') {
    // world "android": a game (src/android), the image an APK's files, entry.run its lib/x86/*.so (or lib/x86_64's),
    // or its classes.dex when it is all Java. What its library prints
    // on stdout and stderr a phone throws away: here it is in the browser's console (its "verbose" level).
    const [{ prismLibraries }, android, { javaApp }] = await Promise.all([import('./hle/prism-gl.js'), import('./android/index.js'), import('./android/java.js')]);
    const app = javaApp(host), run = (img.entry || {}).run, java = /\.dex$/.test(run), so = java ? null : host.read(run);
    if (!so && !java) throw new Error(`${(img.entry || {}).run}: not in the image`);
    hle = await prismLibraries(lx, mc.mem, ['gl']);
    // A library PRISM compiled (an image's `prism` layer over lib/x86/*.so): PRISM's runtime loads it (src/android/prism-lib.js).
    const prism = so && so[0] === 0 && String.fromCharCode(...so.subarray(1, 11)) === 'hle prism\n' ? (await import('./android/prism-lib.js')).loadPrismLibrary : null;
    // An application's SDL made here beside its library (src/android/sdl3.js, sdl2.js): PRISM's SDL 3 or SDL 2 over its own
    // x86 code, machine.realSdl keeping the APK's.
    const dir = so ? run.replace(/\/[^/]*$/, '') : '/lib/x86', replace = {};
    if (!prism && !m.realSdl) {
      if (host.lstat(`${dir}/libSDL3.so`)) replace['libSDL3.so'] = (await import('./android/sdl3.js')).sdl3Library;
      if (host.lstat(`${dir}/libSDL2.so`)) { const { sdl2Library, sdl2ImageLibrary } = await import('./android/sdl2.js'); replace['libSDL2.so'] = sdl2Library; replace['libSDL2_image.so'] = sdl2ImageLibrary; }
    }
    lx.epoch = Math.floor(Date.now() / 1000);
    hle.gl.stencilBits = 8;                                   // what a phone's EGL gives
    const browser = canvas.parentElement ? (await import('./android/browser.js')).pageBrowser(canvas) : null;   // a WebView's pages, the page's own
    droid = android.loadAndroid(lx, mc, so, { app, host, prism, replace, browser, kept, onSaved, openUrl, gl: hle.libs[0].fns, backend: hle.backend, glError: (e) => hle.gl.setError(e), size: m.screen ? String(m.screen).split('x').map(Number) : undefined, log: onOutput, stdio: (t) => console.debug(t) });
    if (canvas.parentElement) phone = (await import('./android/bar.js')).phoneBar(canvas, droid.input, full);
  } else if (m.hle) {
    const [{ installHLE, installHLE64 }, { prismLibraries }] = await Promise.all([import('./hle/index.js'), import('./hle/prism-gl.js')]);
    // machine.glExtensions: PRISM's optional GL extensions the program is told of (Neverball requires three);
    // a program given them gets their entry points too, from glXGetProcAddress and SDL_GL_GetProcAddress.
    const glExtensions = m.glExtensions || [];
    hle = await prismLibraries(lx, mc.mem, m.hle, { extensions: glExtensions, version: m.glVersion });
    // x86-64 libraries ("x11-64", "glx-64") as ELF64 objects where Debian's ld.so looks; their traps answered by linux64.
    const libs32 = hle.libs.filter((l) => !l.x64), libs64 = hle.libs.filter((l) => l.x64);
    if (libs64.some((l) => l.preload)) preload = (await import('./hle/rt64.js')).preloads(libs64, '/usr/lib/x86_64-linux-gnu');
    const files = [...installHLE(lx, mc.mem, mc.cpu, libs32, hle.backend, { entries: glExtensions.length > 0 }),
      ...(libs64.length ? installHLE64(lx, mc.mem, libs64, hle.backend, { dir: '/usr/lib/x86_64-linux-gnu' }).files : [])];
    for (const f of files) { lx.addFile(f.path, f.bytes); for (const l of f.links) lx.addFile(l, f.bytes); }
  }
  lx.epoch = Math.floor(Date.now() / 1000);
  const e = img.entry || {};
  lx.chdir(e.cwd || '/');
  if (e.console) {
    lx.consoleStdio();
    if (term) { lx.console = term; lx.ttySize = { rows: term.rows, cols: term.cols }; }   // a terminal of the page's text (src/term.js)
    else {
      lx.console = new VtConsole(mc.mem.u8, mc.vga);                     // the tty's text on the VGA screen
      lx.console.clear(); lx.console.row = 0; lx.console.col = 0; lx.console.syncCursor();
    }
  }
  // entry.user (a Docker image's User): its own ids and name, its HOME from /etc/passwd unless the image sets one;
  // else the visitor's name, on uid 0.
  const as = e.user && !win32 ? lx.runAs(e.user) : null, home = (e.env && e.env.HOME) || (as ? as.home : '/root');
  const env = ['PATH=/usr/local/bin:/usr/bin:/bin', `HOME=${home}`, 'LANG=C', ...Object.entries(e.env || {}).filter(([k]) => k !== 'HOME').map(([k, v]) => `${k}=${v}`)];
  if (preload) env.push(`LD_PRELOAD=${preload}`);
  if (as) env.push(`USER=${as.name}`, `LOGNAME=${as.name}`);
  else if (user) { const u = lx.setUser(user); env.push(`USER=${u}`, `LOGNAME=${u}`); }   // the visitor's name, on uid 0
  if (m.fb) { const [w, h] = String(m.fb).split('x').map(Number); lx.setFb(w, h); }   // machine.fb: /dev/fb0's size, "1024x768"
  if (m.hz) lx.hz = m.hz;                                                    // machine.hz: a 1997 kernel's timeouts, in clock ticks
  if (!win32 && !droid) {
    const image = lx.readFile(e.run);
    if (!image) throw new Error(`${e.run}: not in the image`);
    await lx.prepareWasm(image);
    // An amd64 image's program (an ELF64 x86-64 file): cpu64 runs it (src/cpu64/linux64.js), its recompiler,
    // over the same kernel. Loaded only then, as the 32-bit machine does not need it.
    if (isElf64(lx.entryOf(image))) (await import('./cpu64/linux64.js')).enableLinux64(lx, mc, { engine: 'rec' });
    lx.load(image, [e.run, ...(e.args || [])], env);
  }

  // A kept moment: the machine built as for a start (the same image, the same objects), then the kept
  // state written into it (src/snapshot.js). A Windows program's or an HLE library's state is not kept yet.
  const snap = await import('./snapshot.js');
  if (lx.x64) keepX64(lx, mc, snap.snapHook);                          // an amd64 program's registers
  let resumed = null;
  if (moment) {
    if (win32 || hle) throw new Error('a kept moment of a Windows program or of HLE libraries cannot be taken back yet');
    try { const { snap: kept, meta } = await snap.unpackSnapshot(moment); snap.loadMachine(mc, kept); resumed = meta; }
    catch (err) { audio.close(); window.removeEventListener('keydown', wake); window.removeEventListener('pointerdown', wake); throw err; }
  }
  const video = new Video(mc, canvas); video.font = mc.font;
  // The page's keys reach the console two ways (src/keyboard.js gives both). In K_XLATE — a shell,
  // anything that reads characters — the CHARACTER the host's own layout produced goes to the line
  // discipline, so an AZERTY keyboard types what is printed on its keys; the cursor, editing and function
  // keys become the console's escape sequences. In K_RAW and K_MEDIUMRAW — SVGAlib, DOOM — the PC
  // keyboard's scancodes go, by physical position, as the kernel would deliver them.
  const typed = {
    length: 0, shift() {},
    push({ scan, ascii }) {
      if (lx.tty.kbMode !== 1 || (pd && pd.shown())) return;
      const bytes = ascii ? [ascii === 8 ? 0x7f : ascii] : [...lx.keySequence(scan)].map((c) => c.charCodeAt(0));
      if (!bytes.length) return;
      lx.ttyInput(bytes);
      mc.blocked = false;                                                 // a read waiting for a key runs again
    },
  };
  // A Windows program gets its keys as window messages (src/win32/api.js input): each make or break
  // code, E0-prefixed ones as extended keys.
  let e0 = false;
  const toWin32 = (codes) => { for (const c of codes) { if (c === 0xe0) { e0 = true; continue; } w32in.key(!(c & 0x80), c & 0x7f, e0); e0 = false; } };
  // A program on MIRAGE's libSDL (machine.hle "sdl12": Tux Racer) gets its keys and its mouse as SDL
  // events, once it has a window -- the scancodes as SDLK keys (src/hle/sdl12.js) -- not on the console.
  // machine.swipes: the arrow keys are a finger's swipes from the middle of the screen, for a game played by swiping (Subway Surfers: left and
  // right change lanes, up jumps, down rolls) whose engine takes every key and does nothing with them (Unity). A held key swipes once.
  const SWIPE = { 0x48: [0, -1], 0x50: [0, 1], 0x4b: [-1, 0], 0x4d: [1, 0] }, swiping = new Set();
  const swipe = ([dx, dy]) => {
    const { width: w, height: h } = droid.state, d = Math.min(w, h) / 4, x = w / 2, y = h / 2, FINGER = 9;
    // over 150 ms: a game at 15 frames a second sees the finger down, moving and lifted on frames of their own
    droid.input.touch('down', x, y, FINGER);
    [1, 2, 3, 4].forEach((k) => setTimeout(() => droid.input.touch('move', x + (dx * d * k) / 4, y + (dy * d * k) / 4, FINGER), 30 * k));
    setTimeout(() => droid.input.touch('up', x + dx * d, y + dy * d, FINGER), 150);
  };
  const toDroid = (codes) => { for (const c of codes) { if (c === 0xe0) { e0 = true; continue; }
    const k = c & 0x7f, down = !(c & 0x80);
    if (m.swipes && SWIPE[k] && !droid.input.typing()) { if (down && !swiping.has(k)) swipe(SWIPE[k]); if (down) swiping.add(k); else swiping.delete(k); e0 = false; continue; }
    droid.input.key(down, k, e0); e0 = false; } };
  const sdlIn = hle && m.hle && (m.hle.includes('sdl12') || m.hle.includes('sdl2')) && hle.backend.events ? hle.backend : null;
  const toSdl = (codes) => { for (const c of codes) { if (c === 0xe0) { e0 = true; continue; } sdlIn.events.push({ type: c & 0x80 ? 'keyup' : 'keydown', scancode: c & 0x7f, e0 }); e0 = false; } };
  // An X program on MIRAGE's libX11 (machine.hle "x11", src/hle/x11.js) gets them as KeyPress and KeyRelease,
  // XFree86's keycodes (the E0 keys among them); a key wakes a program waiting in XNextEvent. An x86-64 one
  // ("x11-64", src/hle/x11-64.js) gets PC scan codes as PRISM's Xlib has them (an E0 prefix dropped).
  const x64 = !!(m.hle && m.hle.includes('x11-64'));
  const xIn = hle && m.hle && (m.hle.includes('x11') || x64) && hle.backend.xkeys ? hle.backend.xkeys : null;
  const xPush = xIn && !x64 && (await import('./hle/x11.js')).xKeys(xIn);
  const toX = x64 ? (codes) => { for (const c of codes) if (c !== 0xe0) xIn.push({ down: !(c & 0x80), scan: c & 0x7f, ascii: 0 }); }
    : (codes) => { xPush(codes); mc.blocked = false; };
  const xMouse = xIn && !x64 && hle.backend.xmouse;
  const keyboard = new Keyboard({ typeChar: droid ? (ch) => droid.input.type(ch) : null, keyQueue: w32in || sdlIn || xIn || droid ? { length: 0, shift() {}, push() {} } : typed,
    pushScancodes: (a) => { if (w32in) toWin32(a); else if (droid) toDroid(a); else if (sdlIn) toSdl(a); else if (xIn) toX(a); else if (lx.tty.kbMode !== 1) lx.keyScancodes(a); } });
  // A PRISM program's keys, before the console's (capture): its scan codes and characters, as PRISM's page sends them.
  const pdKey = (down) => (e) => { if (pd && pd.shown() && pd.key(e, down)) { e.preventDefault(); e.stopImmediatePropagation(); } };
  const pdDown = pdKey(true), pdUp = pdKey(false);
  window.addEventListener('keydown', pdDown, true); window.addEventListener('keyup', pdUp, true);
  // An Android game's keyboard (a touch screen's) comes up only when it asks for text.
  if (!term) keyboard.attach(window, { text: canvas, soft: !droid });   // and text that comes without keys (pasted, composed); a page terminal takes its own
  // The mouse: a click on the screen captures it (pointer lock, Esc releases it), and its moves and
  // buttons go to /dev/mouse as a Microsoft serial mouse's packets — SVGAlib's mouse, Quake's aim.
  let buttons = 0;
  const btn = (b) => (b === 0 ? 1 : b === 2 ? 2 : 0);
  // A Windows program's mouse (src/win32/wm.js) is free until the program captures it: free, it is
  // the point of the screen under the visitor's pointer -- the window's frame drags and closes, the
  // client area gets the program's messages -- and a game that hides and clips the cursor to aim
  // gets the pointer locked on a click, its moves relative, until it lets go.
  const locked = () => document.pointerLockElement === canvas;
  // `machine.pointer: "free"`: an X server's pointer goes where the visitor's is, not captured (src/freepointer.js).
  const free = m.pointer === 'free' && freePointer({ send: (dx, dy, b) => lx.mouseInput(dx, dy, b), room: () => 100 - lx.mouseIn.length / 3, size: () => [canvas.width, canvas.height] });
  const screenPoint = (ev) => {                                       // the canvas is letterboxed (object-fit: contain)
    const r = canvas.getBoundingClientRect();
    if (canvas.dataset.shape) return [Math.floor((ev.clientX - r.left) * canvas.width / r.width), Math.floor((ev.clientY - r.top) * canvas.height / r.height)];   // stretched to a monitor's shape
    const k = Math.min(r.width / canvas.width, r.height / canvas.height) || 1;
    return [Math.floor((ev.clientX - r.left - (r.width - canvas.width * k) / 2) / k), Math.floor((ev.clientY - r.top - (r.height - canvas.height * k) / 2) / k)];
  };
  const wbtn = (ev) => [0, 2, 1][ev.button] ?? 0;
  const sdlButton = (ev) => [1, 2, 3][ev.button] ?? 1;                   // SDL_BUTTON_LEFT, MIDDLE, RIGHT
  // An SDL program that holds the pointer (SDL_SetRelativeMouseMode: Neverball's tilt; SDL 1.2's grab with the
  // cursor hidden: OpenArena's aim) gets it locked on a click, and its moves alone.
  const sdlHeld = () => !!(sdlIn && sdlIn.sdlRelative && sdlIn.sdlRelative());
  // An X program's pointer (src/hle/x11.js) is the visitor's over its window, free, until the program grabs
  // it (XGrabPointer, DGA's mouse: Quake's aim): then a click locks it and its moves go as deltas.
  const xButtons = (ev, down) => { const b = btn(ev.button) || (ev.button === 1 ? 4 : 0); xMouse.button(down ? xMouse.buttons | b : xMouse.buttons & ~b); mc.blocked = false; };
  const xAt = (ev) => { const [X, Y] = screenPoint(ev); xMouse.x = X; xMouse.y = Y; mc.blocked = false; };
  // A PRISM program's pointer: where it is over the frame, or captured (pointer lock) as motion when it asks (MOUSE_MODE 2).
  const pdShown = () => pd && pd.shown();
  const onDown = (ev) => {
    if (droid) return;                                               // its fingers: onFinger, below
    if (pdShown()) {
      if (pd.pointer() === 2 && !locked()) { canvas.requestPointerLock && canvas.requestPointerLock(); return; }
      if (pd.pointer() !== 2) pd.at(...screenPoint(ev));
      pd.button(ev.button, true); ev.preventDefault(); return;
    }
    if (xMouse) {
      if (hle.backend.xgrabbed() && !locked()) { canvas.requestPointerLock && canvas.requestPointerLock(); return; }
      if (!locked()) xAt(ev);
      xButtons(ev, true); ev.preventDefault(); return;
    }
    if (sdlIn) {
      if (sdlHeld() && !locked()) { canvas.requestPointerLock && canvas.requestPointerLock(); return; }
      const [X, Y] = screenPoint(ev); sdlIn.events.push({ type: 'mousedown', button: sdlButton(ev), x: X, y: Y }); ev.preventDefault(); return;
    }
    if (w32in && !locked()) {
      if (w32in.captures()) { canvas.requestPointerLock && canvas.requestPointerLock(); return; }
      w32in.mouseAt(...screenPoint(ev)); w32in.mouseButton(wbtn(ev), true); ev.preventDefault(); return;
    }
    if (free) { free.at(...screenPoint(ev)); free.button(buttons |= btn(ev.button)); ev.preventDefault(); return; }
    if (!locked()) { canvas.requestPointerLock && canvas.requestPointerLock(); return; }
    buttons |= btn(ev.button); if (w32in) w32in.mouseButton(wbtn(ev), true); else lx.mouseInput(0, 0, buttons); ev.preventDefault();
  };
  const onUp = (ev) => {
    if (droid) return;
    if (pdShown()) { if (pd.pointer() !== 2) pd.at(...screenPoint(ev)); pd.button(ev.button, false); return; }
    if (xMouse) { if (!locked()) xAt(ev); xButtons(ev, false); return; }
    if (sdlIn) { const [X, Y] = screenPoint(ev); sdlIn.events.push({ type: 'mouseup', button: sdlButton(ev), x: X, y: Y }); return; }
    if (w32in && !locked()) { w32in.mouseAt(...screenPoint(ev)); w32in.mouseButton(wbtn(ev), false); return; }
    if (free) { if (buttons & btn(ev.button)) { free.at(...screenPoint(ev)); free.button(buttons &= ~btn(ev.button)); } return; }
    if (!locked()) return;
    buttons &= ~btn(ev.button); if (w32in) w32in.mouseButton(wbtn(ev), false); else lx.mouseInput(0, 0, buttons);
  };
  const onMove = (ev) => {
    if (droid) return;
    if (pdShown()) {
      if (pd.pointer() === 2) { if (locked()) pd.move(ev.movementX, ev.movementY); } else if (ev.target === canvas) pd.at(...screenPoint(ev));
      return;
    }
    if (xMouse) {
      if (locked()) { xMouse.dx += ev.movementX; xMouse.dy += ev.movementY; mc.blocked = false; }
      else if (ev.target === canvas || xMouse.buttons) xAt(ev);
      return;
    }
    if (sdlIn) {
      if (locked()) {
        if (sdlHeld()) { if (ev.movementX || ev.movementY) sdlIn.events.push({ type: 'mousemove', dx: ev.movementX, dy: ev.movementY }); return; }
        document.exitPointerLock();                                     // let go: its menus take the pointer where it is
      }
      if (ev.target === canvas) { const [X, Y] = screenPoint(ev); sdlIn.events.push({ type: 'mousemove', x: X, y: Y }); }
      return;
    }
    if (w32in && !locked()) { if (ev.target === canvas || ev.buttons) w32in.mouseAt(...screenPoint(ev)); return; }
    if (free) { if (ev.target === canvas || buttons) free.at(...screenPoint(ev)); return; }
    if (locked() && (ev.movementX || ev.movementY)) { if (w32in) w32in.mouseMove(ev.movementX, ev.movementY); else lx.mouseInput(ev.movementX, ev.movementY, buttons); }
  };
  // An Android game's fingers are pointer events: a touch screen gives a mouse's only once the finger has left. Each finger
  // is told by its pointer's number (two thumbs, a pinch); a mouse is one finger, its left button.
  let typing = false;
  const finger = new Set(), onFinger = (ev) => {
    const kind = { pointerdown: 'down', pointermove: 'move', pointerup: 'up', pointercancel: 'up' }[ev.type];
    if (kind === 'down') { if (ev.button !== 0 || finger.has(ev.pointerId) || (ev.pointerType === 'mouse' && finger.size)) return; finger.add(ev.pointerId); try { canvas.setPointerCapture(ev.pointerId); } catch { /* a pointer the page made */ } canvas.focus(); ev.preventDefault(); } else if (!finger.has(ev.pointerId)) return;
    if (kind === 'up') finger.delete(ev.pointerId);
    droid.input.touch(kind, ...screenPoint(ev), ev.pointerId);
    if (kind === 'up' && typing) keyboard.tapped();                  // in the tap itself, as Safari wants
  };
  const FINGER = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'];
  // A letter for the text an application is asking for, as the visitor's keyboard writes it.
  const onType = (ev) => { if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey) droid.input.type(ev.key); };
  if (droid) { window.addEventListener('keydown', onType); canvas.style.touchAction = 'none'; for (const t of FINGER) canvas.addEventListener(t, onFinger); }
  canvas.addEventListener('mousedown', onDown); window.addEventListener('mouseup', onUp); window.addEventListener('mousemove', onMove);
  // Windows draws its own cursor on the screen (src/win32/wm.js): the page's is hidden over it.
  if (w32in) { canvas.style.cursor = 'none'; canvas.addEventListener('mouseleave', () => w32in.leave()); }
  if (free) { canvas.style.cursor = 'none'; canvas.addEventListener('mouseenter', () => { if (!buttons) free.home(); }); }
  canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

  // The CPU runs in ~12 ms chunks chained through a MessageChannel; requestAnimationFrame only draws.
  const tick = new MessageChannel();
  let fault = null, stopped = false, paused = false;
  mc.onError = (err) => { fault = err; console.error(err); };
  /*
   * What the status line says: the frames the PROGRAM presents each second (SwapBuffers, Direct3D's
   * Present, an SDL GL swap, a Windows window's GDI copy) -- not the page's own refreshes, which only
   * follow the monitor (144 on a 144 Hz screen while Elevated presented 60) -- and the most it could
   * present: those frames over the share of the second the host spent running the machine and
   * drawing. A program that paces itself waits, and its wait is not counted, so 60 frames for 400 ms
   * of work read "max ~150". The GPU's own time (WebGL draws asynchronously) is not in it.
   */
  let presents = 0, busy = 0;
  if (hle && hle.backend && hle.backend.swap) { const swap = hle.backend.swap.bind(hle.backend); hle.backend.swap = (...a) => { presents++; return swap(...a); }; }
  const programFrames = () => presents + (w32wm && w32wm.presented ? w32wm.presented() : 0) + ((hle && hle.backend && hle.backend.xframes) || 0) + (pd ? pd.frames() : 0) + (droid ? droid.state.frames : 0);
  let sleepTo = 0;                                                        // everyone waits until then: the machine need not run
  tick.port1.onmessage = () => {
    if (stopped) return;
    const t0 = performance.now();
    if (t0 < sleepTo) { tick.port2.postMessage(0); return; }
    let waiting = false;
    while (!paused && !lx.done && !fault && performance.now() - t0 < 12) {
      mc.runSlice(20000);
      if (mc.pending) break;                                             // a WebAssembly process goes on: in a microtask
      if (mc.blocked && !lx.ttyIn.length) { waiting = true; break; }     // a read waits for a key: give the time back
    }
    busy += performance.now() - t0;
    if (mc.pending) { lx.settle().then(() => tick.port2.postMessage(0), (e) => { fault = e; console.error(e); tick.port2.postMessage(0); }); return; }
    if (lx.done) onStatus(`exited with status ${lx.status}` + (lx.signal ? ` (signal ${lx.signal})` : ''));
    else if (fault) onStatus(String(fault.message || fault).split('\n')[0]);
    else if (paused) setTimeout(() => tick.port2.postMessage(0), 50);
    else if (waiting) {
      // Every process waits: until its first deadline when that is near -- a game's SDL_Delay(1) each frame
      // (Tux Racer's loop) waited 10 ms and halved its frame rate -- else 10 ms at a time (input may come).
      // A timeout is in whole milliseconds, rounded down: 0.95 ms was none, and a game's 1 ms sleeps (OpenTTD's, its
      // sound on a thread) ran every process round again 25,000 times a second. To the nearest one instead; what is
      // less than half passes in messages, the machine left alone.
      const now = performance.now(), due = lx.firstWake() * 1000 - now, ms = Math.round(Math.min(10, due));
      if (ms >= 1) setTimeout(() => tick.port2.postMessage(0), ms); else { sleepTo = due > 0 ? now + due : 0; tick.port2.postMessage(0); }
    } else tick.port2.postMessage(0);
  };
  tick.port2.postMessage(0);
  let last = performance.now(), c0 = 0, raf = 0, f0 = 0;
  // A display gamma the program set (fxMesa's, from Glide's SST_GAMMA): an SVG gamma filter on the
  // canvas, the picture's channels raised to 1/gamma as the Voodoo's DAC table did.
  let gammaShown = 1;
  const showGamma = (g) => {
    if (g === gammaShown) return;
    gammaShown = g;
    let f = document.getElementById('mirage-gamma');
    if (!f) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.style.position = 'absolute';
      svg.innerHTML = '<filter id="mirage-gamma" color-interpolation-filters="sRGB"><feComponentTransfer>' +
        '<feFuncR type="gamma"/><feFuncG type="gamma"/><feFuncB type="gamma"/></feComponentTransfer></filter>';
      document.body.appendChild(svg); f = svg.querySelector('filter');
    }
    for (const fn of f.querySelectorAll('feFuncR, feFuncG, feFuncB')) fn.setAttribute('exponent', String(1 / g));
    canvas.style.filter = g === 1 ? '' : 'url(#mirage-gamma)';
  };
  let deskVersion = -1, shownVersion = -1;
  const draw = () => {
    if (stopped) return;
    const d0 = performance.now();
    if (pd && pd.ended()) { pd.close(false); pd = null; video.imgW = -1; shape(canvas, 0); }   // the PRISM program ended: the console again, its canvas size back
    const glFrame = hle && hle.frame(), sheet = droid && droid.state.sheet && (droid.state.over || !glFrame) ? droid.state.sheet : null, cr = glFrame && w32wm && w32wm.clientRect();
    if (w32in && locked() && !w32in.captures()) document.exitPointerLock();   // the program let the mouse go
    if (xMouse && locked() && !hle.backend.xgrabbed()) document.exitPointerLock();
    if (free) free.pump();
    if (xMouse && xMouse.pending()) mc.blocked = false;                     // a click's release, held back until its press was read
    if (pdShown()) {                                                     // a PRISM program's frame, read out of its memory
      if (locked() && pd.pointer() !== 2) document.exitPointerLock();
      pd.paint(canvas); shape(canvas, pd.aspect());
    } else if (cr) {                                                     // a framed Windows window: the screen, WebGL's picture in its client area
      // The desktop converted again only when the window manager changed it (or the canvas is not its size).
      const v = w32wm.version ? w32wm.version() : -1;
      if (v < 0 || v !== deskVersion || canvas.width !== cr.screen.w || canvas.height !== cr.screen.h) { video.render(); deskVersion = v; }
      canvas.getContext('2d').drawImage(glFrame, cr.x, cr.y, cr.w, cr.h);
    } else if (sheet) {                                                  // an Android screen: its views, over the game's picture
      if (canvas.width !== sheet.width || canvas.height !== sheet.height) { canvas.width = sheet.width; canvas.height = sheet.height; }
      const g = canvas.getContext('2d'); if (glFrame) g.drawImage(glFrame, 0, 0); g.drawImage(sheet, 0, 0);
    } else if (glFrame) {                                                // an SDL OpenGL window: PRISM's picture
      if (hle.gamma) showGamma(hle.gamma());
      if (canvas.width !== glFrame.width || canvas.height !== glFrame.height) { canvas.width = glFrame.width; canvas.height = glFrame.height; }
      canvas.getContext('2d').drawImage(glFrame, 0, 0);
    } else if (w32wm && w32wm.version && mc.vbe) {
      // A Windows program's screen: only the window manager writes it (a present, the cursor), so it is
      // converted again only when its version moved. Quake II presents a dozen frames a second; converting
      // the 32-bit screen at each of the page's sixty was a twelfth of the main thread.
      const v = w32wm.version();
      if (v !== shownVersion) { video.render(); shownVersion = v; }
    } else video.render();
    audio.pump();
    const now = performance.now();
    busy += now - d0;
    if (now - last > 1000 && !lx.done && !fault) {
      const sec = (now - last) / 1000, f = programFrames(), fps = (f - f0) / sec, share = busy / (now - last);
      const shown = f > 0 ? `${Math.round(fps)} fps · max ≈ ${share > 0.95 ? Math.round(fps) : Math.round(fps / Math.max(share, 0.01))} · ` : '';
      // A PRISM program's frames come from its own thread: neither this one's load nor x86 instructions say anything of it.
      if (pdShown()) onStatus(paused ? 'paused' : fps >= 0.5 ? `${Math.round(fps)} fps` : 'running');
      else onStatus(paused ? 'paused' : `${shown}${((mc.cpu.cycles - c0) / (now - last) / 1000).toFixed(1)} M instructions/s`);
      last = now; c0 = mc.cpu.cycles; f0 = f; busy = 0;
    }
    if (phone) phone.show();
    if (droid && droid.input.typing() !== typing) { typing = droid.input.typing(); keyboard.soft(typing); }
    raf = requestAnimationFrame(draw);
  };
  draw();
  return {
    mc, lx, audio, hle, resumed, win64, droid,
    /** This moment as bytes to keep (src/snapshot.js packSnapshot), `meta` with it. */
    async keep(meta = {}) {
      if (win32 || hle) throw new Error('a Windows program or HLE libraries cannot be kept yet');
      // A WebAssembly process (src/wasi.js) is in the browser's engine, its stack out of reach.
      if (lx.wasm || lx.procs.some((q) => q.wasm)) throw new Error('a WebAssembly program or an HLE node cannot be kept yet');
      return snap.packSnapshot(snap.saveMachine(mc), { ...meta, kept: Date.now(), cycles: mc.cpu.cycles });
    },
    /** The frames the program has presented since it started (the status line's count). */
    frames: programFrames,
    w32: w32in ? { input: w32in, wm: w32wm } : null,                   // a Windows program's input, for tests that drive the page
    /** A Windows program's icon once it has ended, for the desktop the page shows then (src/machines.js). */
    programIcon: () => (w32wm && w32loaded ? w32wm.icon(w32loaded.x) : null),
    pause(on) { paused = on; },
    /** An Android application's files as it wrote them, copied, null for other programs: `kept` for its next start. Still there after stop(). */
    saved: () => (droid ? droid.saved() : null),
    /** Run now rather than at the next timer: a hidden tab's timers wait up to a second (src/preview.js). */
    wake() { if (!stopped) tick.port2.postMessage(0); },
    stop() {
      stopped = true; if (droid) droid.quiet(); cancelAnimationFrame(raf); canvas.style.filter = ''; if (!term) keyboard.detach(window);
      if (droid) { canvas.style.touchAction = ''; for (const t of FINGER) canvas.removeEventListener(t, onFinger); } if (phone) phone.remove();
      if (pd) { pd.close(); pd = null; } shape(canvas, 0); window.removeEventListener('keydown', pdDown, true); window.removeEventListener('keyup', pdUp, true); window.removeEventListener('mouseup', onUp); window.removeEventListener('mousemove', onMove);
      if (droid) window.removeEventListener('keydown', onType); window.removeEventListener('keydown', wake); window.removeEventListener('pointerdown', wake); audio.close();
      mc.rec.reset();                                                    // its compiled blocks go now: alive, they slowed the next machine's
    },
  };
}
