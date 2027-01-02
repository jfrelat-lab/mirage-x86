// machines.js — machines.html: MIRAGE's machines, and each one's programs.
//
//   machines.html?m=dos[&run=<id>]     the DOS player's engine, its shell listing the titles
//   machines.html?m=pc[&run=<id>]      a bare PC: a BIOS boot menu of the boot images
//   machines.html?m=linux[&run=<img>]  MIRAGE-LINUX: the OASIS Linux images (from `oasis serve`, or built in the page)
//   machines.html?m=win32[&run=<img>]  MIRAGE-WIN32: the OASIS Win32 images, on the same page as Linux's (src/win32)
//
// A machine is one engine for the page's lifetime; choosing another machine, or a program while one
// runs, loads the page again with that choice — a machine is switched off and on, not reused.
// DOS and PC titles come from examples/manifest.json (the home page's examples); Linux images from
// the OASIS server's /oasis-images.json (tools/oasis.mjs serve).
import { Mirage } from './ui.js';
import { VFS } from './vfs.js';
import { fetchWhole } from './fetch-whole.js';
import { RENAMED } from './oasis-components.js';
import { Machine } from './machine.js';
import { GuestClock } from './clock.js';
import { installBIOS } from './bios.js';
import { installMouse } from './mouse.js';
import { Video } from './video.js';
import { Keyboard } from './keyboard.js';
import { bootSector, bootCD, bootKernel, attachImage, typeKeys, atPrompt, entryLines, entryKeys } from './boot.js';
import { installAudio } from './audio.js';
import { AudioOut } from './audio-out.js';
import { installFullscreen } from './fullscreen.js';
import { smoothWhenShrunk } from './smoothing.js';
import { canRecord, startRecording, saveRecording } from './recorder.js';
import { startLinux, oasisHost } from './linuxrun.js';
import { installPreview, previewUrl } from './preview.js';

const $ = (id) => document.getElementById(id);
const canvas = $('screen'), over = $('over'), status = $('status'), hint = $('hint');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const params = new URLSearchParams(location.search);
smoothWhenShrunk(canvas);
if (RENAMED[params.get('run')]) params.set('run', RENAMED[params.get('run')]);   // an image renamed: an old link still starts it
// ...in its new world, when it moved to another (linux/heretic:prism is dos/heretic:prism: MIRAGE's DOS runs it)
if (/^(\w+)\//.test(params.get('run') || '') && params.get('m') && params.get('m') !== params.get('run').split('/')[0] && ['dos', 'linux', 'win32', 'android'].includes(params.get('run').split('/')[0])) params.set('m', params.get('run').split('/')[0]);

const MACHINES = [
  { id: 'dos', name: 'DOS', sub: 'built-in DOS · no image', spec: '586 · 16 MB · VGA · SB16 · XMS · EMS · DPMI' },
  { id: 'linux', name: 'Linux', sub: 'system calls in JS · no kernel', spec: 'i686 · 64 MB · tty1 · VGA · ELF and a.out' },
  { id: 'pc', name: 'PC', sub: 'bare metal · BIOS', spec: 'BIOS · VGA/VBE · floppy · IDE · CD-ROM' },
  { id: 'win32', name: 'Windows', sub: 'Win32 API in JS · no Windows', spec: 'i686 · PE · user32 · gdi32 · opengl32 on WebGL2' },
  { id: 'android', name: 'Android', sub: 'a game\'s package · no Android', spec: 'i686 with SSE2 · DEX to JS · bionic · OpenGL ES 1.1 and 2.0 on WebGL2' },
];
const mid = MACHINES.some((m) => m.id === params.get('m')) ? params.get('m') : 'dos';
const machine = MACHINES.find((m) => m.id === mid);
// a query of this page's: ?embed kept (the machine alone, in another page's frame)
const query = (q) => { const u = new URLSearchParams(q); if (params.has('embed')) u.set('embed', ''); return u.toString(); };
const go = (q) => { location.search = query(q); };

// ---- the frame: rail, title strip, shelf ----------------------------------------------------------
$('rail').innerHTML = MACHINES.map((m) => `<a class="machine" href="?m=${m.id}"${m.id === mid ? ' aria-current="page"' : ''}>
  <span class="mname"><span class="dot"></span>${esc(m.name)}</span><span class="msub">${esc(m.sub)}</span></a>`).join('');
$('vmName').textContent = machine.name;
$('vmSpec').textContent = machine.spec;
document.title = `MIRAGE — ${machine.name}`;
const { toggle: toggleFull } = installFullscreen($('stage'), $('fullscreen'), { fills: true });
const setState = (text, cls = 'on') => { const p = $('vmState'); p.textContent = text; p.className = 'pill ' + cls; };
// The log under the screen (machines.html #log): a line per step, kept to its last 400.
const logEl = $('log'), logBtn = $('logBtn');
let logAsked = null;                                     // the visitor's own choice wins over showLog()
const setLog = (open) => { logEl.hidden = !open; logBtn.setAttribute('aria-pressed', String(open)); if (open) logEl.scrollTop = logEl.scrollHeight; };
logBtn.addEventListener('click', () => { logAsked = logEl.hidden; setLog(logAsked); });
const showLog = () => { if (logAsked === null) setLog(true); };
let logPartial = '';
const log = (text, { stamp = true } = {}) => {
  const atEnd = logEl.scrollTop + logEl.clientHeight >= logEl.scrollHeight - 4;
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    const row = document.createElement('div');
    if (stamp) { const t = document.createElement('span'); t.className = 't'; t.textContent = new Date().toTimeString().slice(0, 8) + ' '; row.append(t); }
    row.append(line);
    logEl.append(row);
  }
  while (logEl.childElementCount > 400) logEl.firstElementChild.remove();
  if (atEnd) logEl.scrollTop = logEl.scrollHeight;
};
/** A program's output, which comes in pieces: whole lines go to the log, escapes and returns dropped. */
const logOutput = (t) => {
  logPartial += t.replace(/\x1b\[[0-9;?]*[A-Za-z]|\r/g, '');
  const lines = logPartial.split('\n'); logPartial = lines.pop();
  if (logPartial.length > 300) { lines.push(logPartial); logPartial = ''; }
  if (lines.length) log(lines.join('\n'), { stamp: false });
};

// `items` may hold headings ({ head: 'Games' }) between the cards: the shelf's sections.
function shelf(title, items, current) {
  $('shelfTitle').textContent = title;
  $('shelf').innerHTML = items.map((x, i) => x.head ? `<div class="shelfhead">${esc(x.head)}</div>` : `<button class="card" data-i="${i}" data-id="${esc(x.id || '')}"${x.id === current ? ' aria-selected="true"' : ''}>
    ${x.thumb ? `<img src="${esc(x.thumb)}" alt="" loading="lazy">` : '<span class="noimg">no picture</span>'}
    <span><span class="t">${esc(x.title)}</span><span class="s">${esc([x.year, x.author].filter(Boolean).join(' · '))}</span>
    <span class="s">${esc(x.note || '')}</span></span></button>`).join('') || '<span style="color:var(--dim)">nothing here yet</span>';
  for (const el of $('shelf').querySelectorAll('.card')) el.onclick = () => items[+el.dataset.i].open();
}

let session = null;   // { pause(on), audio }
$('pause').onclick = () => {
  if (!session) return;
  session.paused = !session.paused; session.pause(session.paused);
  $('pause').textContent = session.paused ? 'Resume' : 'Pause';
  setState(session.paused ? 'paused' : 'running', session.paused ? '' : 'on');
};
let soundOn = params.get('mute') !== '1';
const syncSound = () => { $('sound').setAttribute('aria-pressed', String(soundOn)); if (session && session.audio) { session.audio.setMuted(!soundOn || !!session.turbo); if (soundOn) session.audio.start(); } };
$('sound').onclick = () => { soundOn = !soundOn; syncSound(); };
// Record: the screen and its sound, in real time, to a file the visitor keeps (src/recorder.js).
let recording = null;
if (canRecord()) $('recBtn').hidden = false;
$('recBtn').onclick = async () => {
  const b = $('recBtn');
  if (!recording) {
    recording = startRecording(canvas, session && soundOn ? session.audio : null);
    b.setAttribute('aria-pressed', 'true'); b.textContent = '● Stop';
    return;
  }
  const r = recording; recording = null;
  b.setAttribute('aria-pressed', 'false'); b.textContent = 'Record';
  saveRecording(await r.stop(), params.get('run') || $('vmName').textContent);
};
// Audio may start only after a gesture: the first key or click starts it.
for (const ev of ['keydown', 'pointerdown']) window.addEventListener(ev, () => { if (session && session.audio && soundOn) session.audio.start(); }, { once: true, capture: true });

// ---- Kept moments: a running machine saved in this browser (src/snapshot.js), started again from there ----
// Kept in Cache Storage, one per title: what a demo precalculated, a game loaded or reached, is not
// done again. Nothing leaves the browser.
const MOMENTS = 'mirage-moments';
const momentReq = (world, id) => new Request(`moments/${world}/${encodeURIComponent(id)}`);
const moments = {
  async get(world, id) { try { const r = await (await caches.open(MOMENTS)).match(momentReq(world, id)); return r ? new Uint8Array(await r.arrayBuffer()) : null; } catch { return null; } },
  async put(world, id, bytes) { await (await caches.open(MOMENTS)).put(momentReq(world, id), new Response(bytes)); },
  async drop(world, id) { try { await (await caches.open(MOMENTS)).delete(momentReq(world, id)); } catch { /* none */ } },
};
const kib = (n) => (n < 1 << 20 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

async function examples() {
  try { return await (await fetch('examples/manifest.json')).json(); } catch { return []; }
}

/**
 * A shelf in two sections, as the home page has them: programs and games first, the demoscene's
 * demos and intros after (by their tags: "4K intro", "256 bytes", "demo"), each without a heading
 * when the other is empty.
 */
const isScene = (x) => { const t = (x.tags || []).join(' '); return /intro|demo|bytes/i.test(t) && !/\b(game|program)\b/i.test(t); };
const isTest = (x) => (x.tags || []).includes('test');                 // MIRAGE's own (plasma13, the VESA and EGA probes)
const isGame = (x) => (x.tags || []).some((t) => /^game$/i.test(t));
// `first`: the heading of what is neither an intro nor a test; with `games`, the games apart from the programs (Linux's).
function sections(items, first, { games = false } = {}) {
  const rest = items.filter((x) => !isScene(x) && !isTest(x));
  const groups = [...(games ? [['Games', rest.filter(isGame)], ['Programs', rest.filter((x) => !isGame(x))]] : [[first, rest]]),
    ['Demoscene intros', items.filter(isScene)], ["MIRAGE's own tests", items.filter(isTest)]].filter(([, l]) => l.length);
  return groups.length < 2 ? items : groups.flatMap(([head, l]) => [{ head }, ...l]);
}

// ---- DOS ------------------------------------------------------------------------------------------
async function dos() {
  const list = (await examples()).filter((e) => e.kind === 'zip' || e.kind === 'dos');
  let last = performance.now(), c0 = 0;
  const app = new Mirage(canvas, {
    onFrame: () => {
      const now = performance.now();
      if (now - last < 1000) return;
      const st = app.stats(), pd = app.pd && app.pd.shown() ? app.pd : null;
      // A program PRISM compiled draws from its own thread: its frames say how it goes, not the DOS's x86 instructions.
      status.textContent = pd ? `${pd.rate()} · running` : `${((app.machine.cpu.cycles - c0) / (now - last) / 1000).toFixed(1)} M instructions/s · ${st.running ? 'running' : 'at the prompt'}`;
      setState(app.paused ? 'paused' : st.running ? 'running' : 'ready', app.paused ? '' : 'on');
      last = now; c0 = app.machine.cpu.cycles;
    },
  });
  await app.boot();
  window.mirage = app;
  session = { audio: app.audioOut, pause: (on) => { app.paused = on; } };
  syncSound();
  // Every title is a directory of C:\GAMES at once, fetched when first used, and a command of its own.
  for (const e of list) if (e.kind === 'zip') app.registerTitle({ name: e.run, zip: e.file, adds: e.add || [], run: e.run, args: e.args });
  let current = null;
  const keepBtn = $('keepBtn'), forgetBtn = $('forgetBtn');
  keepBtn.hidden = typeof caches === 'undefined';
  keepBtn.onclick = async () => {
    if (!current || app.shell.state !== 'running') { log('Keep: nothing runs yet -- start a title, then keep the moment you want to come back to'); return; }
    const was = app.paused; app.paused = true;
    try {
      const bytes = await app.keep({ world: 'dos', id: current.id });
      await moments.put('dos', current.id, bytes);
      forgetBtn.hidden = false;
      log(`${current.run || current.id}: this moment is kept in this browser (${kib(bytes.length)}); its next start goes on from here`);
    } catch (err) { log(`Keep: ${err.message || err}`); }
    app.paused = was;
  };
  forgetBtn.onclick = async () => { if (!current) return; await moments.drop('dos', current.id); log(`${current.run || current.id}: the kept moment is forgotten`); go({ m: 'dos', run: current.id }); };
  const start = async (e) => {
    if (app.shell.state !== 'input') { go({ m: 'dos', run: e.id }); return; }   // something runs: start afresh
    current = e;
    const kept = await moments.get('dos', e.id);
    forgetBtn.hidden = !kept;
    if (kept) {
      try {
        const meta = await app.resume(kept);
        log(`${e.run || e.id}: going on from the moment kept ${new Date(meta.kept).toLocaleString()} (${kib(kept.length)}, ${(meta.cycles / 1e6).toFixed(0)} M instructions in) -- Forget starts it afresh`);
        canvas.focus();
        for (const c of $('shelf').querySelectorAll('.card')) c.setAttribute('aria-selected', String(c.dataset.id === e.id));
        return;
      } catch (err) { await moments.drop('dos', e.id); log(`${e.run || e.id}: the kept moment cannot be taken back (${err.message || err}); it is forgotten, starting afresh`); go({ m: 'dos', run: e.id }); return; }
    }
    if (e.kind === 'dos') {
      const name = e.file.split('/').pop().toUpperCase();
      app.mountFile(name, new Uint8Array(await (await fetch(e.file)).arrayBuffer()));
      app.runCommand(name.replace(/\.[^.]+$/, ''));
    } else app.runCommand(e.run);
    canvas.focus();
    for (const c of $('shelf').querySelectorAll('.card')) c.setAttribute('aria-selected', String(c.dataset.id === e.id));
  };
  shelf('C:\\GAMES — or type a name at the prompt', sections(list.map((e) => ({ ...e, thumb: `examples/thumbs/${e.id}.png`,
    note: e.kind === 'zip' ? e.run : e.file.split('/').pop().toUpperCase(), open: () => start(e) })), 'Games and programs'), params.get('run'));
  hint.textContent = 'Type a title (CDOGS, DOOM, KEEN1…) at C:\\> — DIR, CD, CLS work as in DOS';
  // An OASIS image of the DOS world (dos/heretic:prism, its manifest beside the page): its tree built here from its
  // layers (src/oasis-layers.js: the archives through the relay, a `prism` layer's program as PRISM's DOS .EXE), its
  // files a directory of C:\OASIS -- C:\GAMES is MIRAGE's titles', and its HERETIC (id's x86 one) is mounted over a
  // namesake when a command names it -- and its entry typed at the prompt, as a title's is.
  const runOasis = async (name) => {
    const [{ imagePath, imageFrom }, { buildTree }, { webIO }] = await Promise.all([import('./oasis-components.js'), import('./oasis-layers.js'), import('./oasis-web.js')]);
    const manifest = async (n) => { const r = await fetch('oasis/images/' + imagePath(n)); if (!r.ok) throw new Error(`${n}: no such image`); return r.json(); };
    let img, tree;
    try {
      img = await imageFrom({ ...(await manifest(name)), name }, manifest);
      log(`${name}: ${(img.layers || []).filter((l) => !l.build).length} layers`);
      tree = await buildTree(img, webIO({ onProgress: (t) => { status.textContent = `${img.title}: ${t}…`; log(t); } }));
    } catch (err) { log(String(err.message || err)); setState('failed', 'err'); status.textContent = String(err.message || err); return; }
    const dir = VFS.dosName((img.entry && img.entry.dir) || name.split('/').pop().replace(/:.*/, '')).replace(/\..*$/, '');
    for (const [p, n] of tree.nodes) if (n.type === 'file') app.vfs.addFile(`\\OASIS\\${dir}${p.replace(/\//g, '\\')}`, n.data);
    current = { id: name, run: img.entry.run };
    app.runCommand(`OASIS\\${dir}\\${img.entry.run.replace(/\.(exe|com|bat)$/i, '')}`);
    canvas.focus();
  };
  const wanted = list.find((e) => e.id === params.get('run'));
  if (wanted) start(wanted);
  else if (/^dos\//.test(params.get('run') || '')) runOasis(params.get('run'));
  else app.runCommand('DIR GAMES');
  canvas.focus();
}

// ---- PC -----------------------------------------------------------------------------------------
const TICK_MS = 1000 / 18.2065;
async function pc() {
  const list = (await examples()).filter((e) => e.kind === 'boot').sort((a, b) => (b.year || 0) - (a.year || 0));   // newest first, as the home page
  // `given`: an OASIS image's system, its boot disk's bytes and its second disk (D:) made from its layers (runOasis).
  /*
   * What an OASIS image's guest writes on its disks, kept in this browser between visits (src/disk-keep.js):
   * the sectors it wrote, saved every few seconds and when the page is hidden, under the image's "home:" key
   * -- the OASIS page lists it under YOUR FILES and forgets it -- and laid over the same disks at the next start.
   */
  const keepDisks = async (mc, { key, store }) => {
    const K = await import('./disk-keep.js'), at = (dr) => (dr < 0x80 ? 'A:' : `hard disk ${dr - 0x7f}`);
    const disks = await Promise.all([...mc.disk.drives].map(async ([drive, d]) => ({ drive, data: d.data, written: d.written, id: await K.diskId(d.data) })));
    const r = K.applyDelta(disks, await store.get(key));
    for (const a of r.applied) log(`${at(a.drive)}: ${a.sectors} sectors written at an earlier visit, kept in this browser (the OASIS page forgets them)`);
    for (const dr of r.refused) log(`${at(dr)}: no longer the disk the kept sectors were written on -- started as the image has it`);
    const writes = () => [...mc.disk.drives.values()].reduce((n, d) => n + (d.writes || 0), 0);
    let last = writes(), told = r.applied.length > 0;
    const save = async () => {
      if (!window.mirage || window.mirage.mc !== mc) { clearInterval(timer); document.removeEventListener('visibilitychange', hidden); return; }
      const now = writes(); if (now === last) return; last = now;
      const delta = K.diskDelta(disks);
      if (!delta) return;
      if (delta.length > (64 << 20)) { log('the sectors written are over 64 MB: not kept'); return; }
      if (!told) { told = true; log('what the machine writes on its disks is kept in this browser (the OASIS page forgets it)'); }
      await store.put(key, delta);
    };
    const hidden = () => { if (document.hidden) save(); };
    const timer = setInterval(save, 5000);
    document.addEventListener('visibilitychange', hidden);
  };
  const boot = async (e, given = null) => {
    if (session) { go({ m: 'pc', run: e.id }); return; }
    over.hidden = true;
    let raw;
    if (given) raw = given.raw;
    else {
      status.textContent = `loading ${e.file.split('/').pop()}…`;
      log(`loading ${e.file}`);
      const res = await fetchWhole(e.file);   // in parts on a static host (src/fetch-whole.js)
      const body = /\.gz$/i.test(e.file) ? res.body.pipeThrough(new DecompressionStream('gzip')) : res.body;
      raw = new Uint8Array(await new Response(body).arrayBuffer());
    }
    // x86-64: long mode on cpu64 from the guest's far jump (src/cpu64/pclong.js), as boot.html; PCI and ACPI as
    // an image's machine asks (Alpine's CD is on the PCI IDE).
    const cpu = String(e.cpu || 386), longMode = cpu === 'x86-64' ? (await import('./cpu64/pclong.js')).enterLongMode : null;
    const mc = new Machine({ memSize: (e.mem || 4) << 20, cpu, longMode });
    installBIOS(mc, { ems: false, pci: !!(e.pci || e.acpi), acpi: !!e.acpi });
    installMouse(mc);
    for (const [prop, file] of [['font', 'vga-rom-8x16.bin'], ['font8x8', 'vga-rom-8x8.bin'], ['font8x14', 'vga-rom-8x14.bin']]) {
      try { mc[prop] = new Uint8Array(await (await fetch('assets/' + file)).arrayBuffer()); } catch { /* optional */ }
    }
    installAudio(mc);
    const audio = new AudioOut(mc);
    // The clock. Real time by default (a DOS game's speed is the wall clock's). An image's machine may ask for
    // "auto", boot.html's (src/clock.js): guest time is the instructions run, so a guest that only waits --
    // a kernel's probe timeouts, udev settling -- has its waits pass at once, and long mode's guest second
    // follows the host's speed. Sound stays muted there: the listener's clock is no longer the guest's.
    const clock = e.clock === 'auto' ? new GuestClock(mc, 'auto') : null;
    mc.timerAuto = !!clock;
    if (!clock) mc.wallClockMs = () => performance.now();
    if (mc.rtc) mc.rtc.useHostClock();
    const video = new Video(mc, canvas); video.font = mc.font;
    let fault = null; mc.onError = (err) => { fault = err; console.error(err); };
    // A CD boots the El Torito way from the ATAPI drive, the image's disk then the first hard disk (Linux's sda);
    // after a hard disk it is the second (D: under DOS).
    // A kernel is booted as a boot loader does (boot.js bootKernel), with no disk of its own: the image's disk is then
    // the first hard disk (Linux's sda), as after a CD.
    const kind = given ? given.kind : 'disk', diskless = kind === 'cd' || kind === 'kernel';
    let first = null;
    if (kind === 'cd') bootCD(mc, raw);
    else if (kind === 'kernel') bootKernel(mc, raw, { cmdline: given.cmdline, initrd: given.initrd });
    else first = attachImage(mc, raw);
    if (given && given.d) mc.disk.attach(diskless ? 0x80 : 0x81, given.d.bytes, { ...given.d.geom, type: 3 });
    if (given && given.keep) await keepDisks(mc, given.keep);           // before the boot sector is read
    if (first) bootSector(mc, first.bytes, { drive: first.drive });
    new Keyboard(mc).attach(window);
    let paused = false, lastTick = performance.now(), last = performance.now(), c0 = 0;
    session = { audio, turbo: !!clock, pause: (on) => { paused = on; } };
    syncSound();
    window.mirage = { mc };
    // As boot.html: the CPU in 12 ms chunks chained through a MessageChannel, the timer at the guest's
    // programmed rate against the wall clock, requestAnimationFrame only to draw.
    const tick = new MessageChannel();
    tick.port1.onmessage = () => {
      const t0 = performance.now();
      let w = t0;
      while (!paused && !fault && w - t0 < 12) {
        if (!clock) {
          const tickMs = Math.max(0.8, TICK_MS * (mc.pitReload / (mc.pitBase || 0x10000)));
          if (w - lastTick > 250) lastTick = w;
          if (w - lastTick >= tickMs) { mc.tickTimer(); lastTick += tickMs; }
        } else if (mc.cpu.cycles >= clock.limit(w)) break;
        mc.pumpKeyboard();
        mc.runSlice(20000);
        if (!clock && mc.cpu.halted) break;
        const w1 = performance.now();
        if (clock) clock.ran(w1 - w);
        w = w1;
      }
      if (fault) { status.textContent = String(fault.message || fault).split('\n')[0]; setState('stopped', 'err'); return; }
      if (clock) clock.adapt(performance.now());
      if (paused || (!clock && mc.cpu.halted) || (clock && mc.cpu.cycles >= clock.limit(performance.now()))) setTimeout(() => tick.port2.postMessage(0), paused ? 50 : 1);
      else tick.port2.postMessage(0);
    };
    tick.port2.postMessage(0);
    // An image's `entry`, typed once the system shows its prompt (boot.js atPrompt): its folder, its command.
    let toType = given && given.type ? given.type : '', keys = given && given.keys ? given.keys : '';
    (function draw() {
      video.render(); audio.pump();
      if (keys && mc.keyWaited) { typeKeys(mc, keys); log(`typed: ${keys.split('\r').length - 1} lines`); keys = ''; }
      if (toType && atPrompt(mc)) { typeKeys(mc, toType); log(`typed at the prompt: ${toType.trim().replace(/\r/g, ' · ')}`); toType = ''; }
      const now = performance.now();
      if (now - last > 1000 && !fault) { status.textContent = `${((mc.cpu.cycles - c0) / (now - last) / 1000).toFixed(1)} M instructions/s · ${e.title}`; last = now; c0 = mc.cpu.cycles; }
      requestAnimationFrame(draw);
    })();
    setState('running');
    canvas.focus();
  };
  /*
   * An OASIS image of the PC world (pc/freedos-1.4, the roadmap's bootable image): `boot` the system's disk,
   * fetched from its publisher through the relay -- { "hdd": url } (".gz": gzip) or { "floppy": url } -- and its
   * layers, built here as any image's (src/oasis-layers.js), a FAT16 disk of their files (src/fatfs.js), the PC's
   * second hard disk: D: under DOS. `from` gives a base's system (oasis-components.js imageFrom): an image is
   * its base and a layer, a Dockerfile's FROM and ADD.
   */
  let listed = [];
  try { listed = (await (await fetch('oasis/index.json')).json()).filter((m) => m.world === 'pc'); } catch { /* none */ }
  const runOasis = async (name) => {
    if (session) { go({ m: 'pc', run: name }); return; }
    over.hidden = true; setState('building', ''); showLog();
    const [{ imagePath, imageFrom }, { buildTree, bootFile, treeFile }, { webIO }, { fatDiskOfTree, fatInstallTree }] = await Promise.all([import('./oasis-components.js'),
      import('./oasis-layers.js'), import('./oasis-web.js'), import('./fatfs.js')]);
    const manifest = async (n) => { const r = await fetch('oasis/images/' + imagePath(n)); if (!r.ok) throw new Error(`${n}: no such image`); return r.json(); };
    try {
      const img = await imageFrom({ ...(await manifest(name)), name }, manifest), io = webIO({ onProgress: (t) => { status.textContent = `${img.title}: ${t}…`; log(t); } });
      const b = img.boot || {}, kind = ['hdd', 'floppy', 'cd', 'kernel'].find((k) => b[k]), src = kind && b[kind];
      if (!src) throw new Error(`${name}: nothing to boot ("boot": hdd, floppy, cd or kernel)`);
      // A publisher's URL through the relay (and kept in the browser), or a file of this site's, whole (fetch-whole.js)
      // each checked against its `integrity` (boot.integrity, boot.initrdIntegrity) when the manifest gives one; boot.member:
      // the disk inside a ZIP
      // `build`: layers built first, as any image's, into a tree of their own -- a Dockerfile's builder stage; a boot
      // file named "build:/path" is that tree's (pc/sectorforth: its author's source, assembled by Debian's nasm here).
      const built = img.build ? await buildTree({ ...img, layers: img.build }, io) : null;
      const read = async (u) => (/^build:/.test(u) ? (built ? treeFile(built, u.slice(6)) : Promise.reject(new Error(`${name}: "${u}" but no build`)))
        : /^https?:\/\//.test(u) ? io.fetchBytes(u) : new Uint8Array(await (await fetchWhole(u)).arrayBuffer()));
      let raw = await bootFile(src, b.integrity, read, b.member);
      const initrd = kind === 'kernel' && b.initrd ? await bootFile(b.initrd, b.initrdIntegrity, read) : null;
      // A layer's `drive`: "C" installs its files on the system's own disk (fatfs.js fatInstall: beside the system's,
      // none overwritten); the others, D: as before.
      const onC = (l) => String(l.drive || '').toUpperCase() === 'C', cLayers = (img.layers || []).filter(onC), dLayers = (img.layers || []).filter((l) => !onC(l));
      if (cLayers.length) {
        const r = fatInstallTree(raw, await buildTree({ ...img, layers: cLayers }, io));
        for (const why of r.skipped) log(`C: leaves out ${why}`);
        log(`C: ${r.added} files installed beside the system's`);
      }
      let d = null;
      if (dLayers.some((l) => !l.build)) {
        const tree = await buildTree({ ...img, layers: dLayers }, io);
        d = fatDiskOfTree(tree, { label: name.split('/').pop().replace(/[:.].*/, '') });
        for (const why of d.skipped) log(`D: leaves out ${why}`);
        log(`D: ${tree.nodes.size - 1} paths, a ${d.bytes.length >> 20} MiB FAT16 disk`);
      }
      const m = img.machine || {};
      await boot({ id: name, title: img.title, cpu: m.cpu || 586, mem: m.mem || 64, pci: m.pci, acpi: m.acpi, clock: m.clock }, { raw, d, kind: kind === 'cd' || kind === 'kernel' ? kind : 'disk', cmdline: b.cmdline || '', initrd, type: entryLines(img.entry), keys: await entryKeys(img.entry, read), keep: { key: `home:${name}`, store: io.cache } });
    } catch (err) { log(String(err.message || err)); setState('failed', 'err'); status.textContent = String(err.message || err); }
  };
  shelf('Boot images', [...listed.map((m) => ({ id: m.name, title: m.title, year: m.year, author: m.author, thumb: m.thumb, tags: m.tags, note: m.name, open: () => runOasis(m.name) })),
    ...list.map((e) => ({ ...e, thumb: `examples/thumbs/${e.id}.png`, note: e.file.split('/').pop(), open: () => boot(e) }))], params.get('run'));
  const wanted = list.find((e) => e.id === params.get('run'));
  if (wanted) { boot(wanted); return; }
  if (/^pc\//.test(params.get('run') || '')) { runOasis(params.get('run')); return; }
  // The machine's own chooser: a BIOS boot menu.
  setState('BIOS', '');
  let sel = 0;
  const kind = (e) => (/\.gz$|freedos/i.test(e.file) ? 'Hard disk' : 'Floppy A:');
  const draw = () => {
    over.className = 'over bios'; over.hidden = false;
    over.innerHTML = `<h1>MIRAGE BIOS — Boot Menu</h1><ul>${list.map((e, i) =>
      `<li data-i="${i}" class="${i === sel ? 'sel' : ''}"><span class="kind">${kind(e)}</span><span>${esc(e.title)}${e.year ? ' (' + e.year + ')' : ''}</span></li>`).join('')}</ul>
      <div class="hint">↑ ↓ to choose, Enter to boot — or click</div>`;
    for (const li of over.querySelectorAll('li')) li.onclick = () => boot(list[+li.dataset.i]);
  };
  const onKey = (ev) => {
    if (!over.hidden && !session) {
      if (ev.key === 'ArrowDown') { sel = (sel + 1) % list.length; draw(); ev.preventDefault(); }
      else if (ev.key === 'ArrowUp') { sel = (sel + list.length - 1) % list.length; draw(); ev.preventDefault(); }
      else if (ev.key === 'Enter') { window.removeEventListener('keydown', onKey); boot(list[sel]); ev.preventDefault(); }
    }
  };
  window.addEventListener('keydown', onKey);
  draw();
  status.textContent = 'choose an image to boot';
}

// ---- Linux ----------------------------------------------------------------------------------------
// The user's name in a Linux image: the visitor's choice (kept in this browser only, sent nowhere),
// else the OASIS server's (on a computer: its login), else the image's, else "player".
const USER_KEY = 'mirage.linux.user';
const savedUser = () => { try { return localStorage.getItem(USER_KEY) || ''; } catch { return ''; } };
const linuxUser = (img) => savedUser() || (img && (img.hostUser || img.user)) || 'player';
// `world`: 'linux', or 'win32' — MIRAGE-WIN32's images, run the same way (src/linuxrun.js loads a PE), or
// 'android', a game's own package (src/android),
// without what is Linux's own: the examples' intros, the user's name, a program of one's own.
async function linux(world = 'linux') {
  const isLinux = world === 'linux', isWin = world === 'win32';
  const shelfTitle = isLinux ? 'Linux intros and OASIS images' : isWin ? 'Windows programs (OASIS images)' : 'Android games (OASIS images)';
  const userBtn = $('userBtn');
  userBtn.hidden = !isLinux;
  const showUser = () => { userBtn.textContent = `User: ${savedUser() || 'player'}`; };
  showUser();
  userBtn.addEventListener('click', () => {
    const n = prompt('Your name inside the Linux machine (letters, digits, - and _). It stays in this browser.', savedUser() || 'player');
    if (n === null) return;
    const clean = n.toLowerCase().replace(/[^a-z0-9_-]/g, '').replace(/^[^a-z_]+/, '').slice(0, 31);
    try { if (clean) localStorage.setItem(USER_KEY, clean); else localStorage.removeItem(USER_KEY); } catch { /* storage refused */ }
    showUser();
    log(`user set to ${clean || 'player'}: it applies from the next start`);
  });
  // A program of the visitor's own, dropped on the screen or opened: an i386 Linux binary run alone at
  // /w/<name>, as tools/linux/run.mjs runs one, on a framebuffer of the size chosen beside the button
  // (the sizecoding intros of the 2020s draw for one size). Nothing leaves the browser.
  const fbSel = $('fbSel'), openBtn = $('openBtn'), openFile = $('openFile'), stage = $('stage');
  // On Windows the same list is the desktop's size: a game's 640x480 window fills more of the screen on
  // an 800x600 desktop than on 1024x768. A change starts the program again on the new desktop.
  const fbKey = isLinux ? 'mirage.linux.fb' : 'mirage.win32.desktop';
  // Windows' screen is its desktop until the program's first picture (the canvas is empty while the layers
  // come and the program starts): the classic blue, not a black screen of another size.
  if (isWin) canvas.style.background = '#3a6ea5';
  fbSel.hidden = !isLinux && !isWin; openBtn.hidden = !isLinux;
  if (isWin) fbSel.title = 'The Windows desktop\'s size: a change starts the program again';
  try { const f = localStorage.getItem(fbKey); if (f && [...fbSel.options].some((o) => o.value === f)) fbSel.value = f; } catch { /* storage refused */ }
  let chosenSize = fbSel.value;                                     // the user's own choice; an image may show a larger one
  fbSel.onchange = () => {
    chosenSize = fbSel.value;
    try { localStorage.setItem(fbKey, fbSel.value); } catch { /* storage refused */ }
    if (isWin && new URLSearchParams(location.search).get('run')) location.reload();
  };
  const runBytes = async (title, fileName, bytes, fb, from, id = null) => {
    if (window.mirage && window.mirage.stop) window.mirage.stop();
    session = null;
    const { Tree } = await import('./oasis-layers.js');
    const name = fileName.replace(/[^\w.+-]/g, '_') || 'program';
    const tree = new Tree(); tree.mkdir('/tmp'); tree.mkdir('/w'); tree.file('/w/' + name, bytes, 0o755);
    const img = { title, machine: { cpu: '686', mem: 64, fb }, entry: { run: '/w/' + name, cwd: '/w' } };
    over.hidden = true; showLog();
    for (const el of $('shelf').querySelectorAll('.card')) el.setAttribute('aria-selected', String(el.dataset.id === id));
    log(`${title}: ${bytes.length} bytes ${from}, /dev/fb0 at ${fb}x32`);
    status.textContent = `starting ${title}…`;
    await start({ title }, img, tree.host());
  };
  const runFile = async (file) => runBytes(file.name, file.name, new Uint8Array(await file.arrayBuffer()), fbSel.value, 'from this computer');
  // The Linux intros of examples/manifest.json (kind "linux"): small binaries kept here with their
  // licence, run as a dropped program is, on the framebuffer size each was made for.
  const intros = isLinux ? (await examples()).filter((e) => e.kind === 'linux') : [];
  // An intro kept here has `file`; one whose authors state no licence has `url` (their archive, fetched
  // through the oasis-fetch relay and kept in this browser's Cache Storage) and `member` (the binary in it).
  const runIntro = async (e) => {
    let bytes;
    try {
      if (e.url) {
        status.textContent = `${e.title}: fetching ${e.url.split('/').pop()} from its authors' site…`; showLog();
        const [{ webIO }, { archiveMember }] = await Promise.all([import('./oasis-web.js'), import('./archive-member.js')]);
        const archive = await webIO({ onProgress: (t) => log(t) }).fetchBytes(e.url);
        bytes = await archiveMember(archive, e.url, e.member);
        log(`${e.member}: ${bytes.length} bytes, from ${e.url}`);
      } else bytes = new Uint8Array(await (await fetch(e.file)).arrayBuffer());
    } catch (err) { status.textContent = `${e.title}: ${err.message}`; log(String(err.message || err)); return; }
    if (e.fb) fbSel.value = e.fb;
    replace({ m: 'linux', prog: e.id });
    await runBytes(e.title, (e.member || e.file).split('/').pop(), bytes, e.fb || fbSel.value, `(${e.license}, ${e.author})`, e.id);
  };
  const introItems = intros.filter((e) => !e.image).map((e) => ({ id: e.id, title: e.title, year: e.year, author: e.author, thumb: `examples/thumbs/${e.id}.png`, tags: [e.tag || 'Linux intro'],
    note: `${e.tag || 'Linux intro'} · ${e.fb || ''}`, open: () => runIntro(e) }));
  const wantedIntro = intros.find((e) => e.id === params.get('prog'));
  openBtn.onclick = () => openFile.click();
  openFile.onchange = () => { if (openFile.files[0]) runFile(openFile.files[0]); openFile.value = ''; };
  stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('dropping'); });
  stage.addEventListener('dragleave', () => stage.classList.remove('dropping'));
  stage.addEventListener('drop', (e) => { e.preventDefault(); stage.classList.remove('dropping'); const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) runFile(f); });
  // Another program from the shelf replaces the running one in place: the page and the shelf's
  // scroll stay, the log starts afresh; the address names the new one, so a reload starts it again.
  const replace = (q) => {
    clearInterval(homeSaver); homeSaver = 0;                             // the home being kept was the previous program's
    if (window.mirage && window.mirage.stop) window.mirage.stop();
    session = null;
    logEl.replaceChildren(); logPartial = '';                          // the log is the new program's
    $('vmSpec').textContent = machine.spec;                            // a Docker image's line was its own
    history.replaceState(null, '', '?' + query(q));
  };
  /*
   * An image built in this page (src/oasis-layers.js through the oasis-fetch relay), started on the canvas,
   * its home directory kept in this browser between visits (src/oasis-home.js): what the program made or
   * changed under $HOME is saved every few seconds and when the page is hidden, and laid over the image's
   * tree at the next start; the OASIS page lists what is kept and forgets it. `fail(text)` shows why it did not start.
   */
  let homeSaver = 0;
  const runImage = async (m, img, again, fail) => {
    over.hidden = true; setState('building', ''); showLog();
    log(`${m.name}: ${(img.layers || []).filter((l) => !l.build).length} layers`);
    const [{ buildTree }, { webIO }, H] = await Promise.all([import('./oasis-layers.js'), import('./oasis-web.js'), import('./oasis-home.js')]);
    const t0 = performance.now();
    // A build's line comes back each second with its time: the log takes each new step once.
    let logged = '';
    const io = webIO({ onProgress: (t) => { status.textContent = `${m.title}: ${t}…`; const step = t.replace(/^building \(\d+ s\)/, 'building'); if (step !== logged) log(logged = step); } });
    io.onOutput = (t) => { logOutput(t); const l = t.replace(/\x1b\[[0-9;?]*[A-Za-z]|\r/g, '').split('\n').filter(Boolean).pop(); if (l) hint.textContent = l.slice(-120); };
    let tree;
    try { tree = await buildTree(img, io); } catch (e) { log(String(e.message || e)); setState('failed', 'err'); return fail(String(e.message || e)); }
    const e = img.entry || {};
    // A Docker image's command named without its path: found on its PATH, in the tree, as docker run finds it.
    if (e.run && !e.run.startsWith('/')) {
      const host0 = tree.host(), dirs = ((e.env && e.env.PATH) || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin').split(':');
      const hit = dirs.map((d) => `${d.replace(/\/$/, '')}/${e.run}`).find((f) => host0.lstat(f));
      if (!hit) { setState('failed', 'err'); return fail(`${e.run} is not on the image's PATH`); }
      img = { ...img, entry: { ...e, run: hit } };
    }
    const keep = isLinux && img.name, home = keep ? H.homeOf(img, tree.host()) : null, key = keep ? `home:${H.homeName(img)}` : null;
    const kept = keep ? await io.cache.get(key) : null;
    if (kept) { const n = H.applyHome(tree, kept); log(`${home}: ${n} paths of yours, kept in this browser (the OASIS page forgets them)`); }
    log(`the tree is built (${tree.nodes.size} paths, ${((performance.now() - t0) / 1000).toFixed(1)} s); starting ${img.entry && img.entry.run}`);
    status.textContent = `starting ${m.title}…`;
    await start(m, img, tree.host(), again);
    const mc = window.mirage && window.mirage.mc;                      // the line names the image's own machine size
    if (mc) $('vmSpec').textContent = $('vmSpec').textContent.replace(/\d+ MB/, `${mc.mem.size >> 20} MB`);
    if (!keep) return;
    const s = window.mirage;
    let last = kept ? kept.length + ':' + H.homeSum(kept) : '';
    const save = async () => {
      if (window.mirage !== s || !s || !s.lx) return;
      const tar = H.homeTar(kept, s.lx.changes(), home);
      const sig = tar ? tar.length + ':' + H.homeSum(tar) : '';
      if (sig === last) return;
      const first = !last; last = sig;
      if (tar && tar.length > (64 << 20)) { log(`${home} is over 64 MB: not kept`); return; }
      if (tar) { if (first) log(`${home}: your files are kept in this browser (the OASIS page forgets them)`); await io.cache.put(key, tar); } else await io.cache.del(key);
    };
    homeSaver = setInterval(save, 5000);
    document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
  };
  /*
   * A Docker Hub image run in this page, with no Docker: "alpine", "python:3-alpine" (the official image's
   * amd64 build, on cpu64), "i386/alpine" (its i386 build). Its manifest made here as `node tools/oasis.mjs
   * import` makes it -- the platform's manifest's digest, the image's own entry, its shell on the page's
   * console -- then built as any image is (src/oasis-docker.js through the relay). The address names it
   * (?m=linux&docker=...), so a reload or a link starts it again.
   */
  const runDocker = async (ref, fail = (t) => { status.textContent = t; }) => {
    let D, img;
    try {
      D = await import('./oasis-docker.js');
      const { repo, ref: tag, platform } = D.dockerRef(ref), shown = D.dockerName(repo), amd64 = platform === 'linux/amd64';
      replace({ m: world, docker: `${shown}${tag.startsWith('sha256:') ? '@' : ':'}${tag}` });
      over.hidden = true; setState('building', ''); showLog();
      // The machine's line: an amd64 image's programs run on cpu64, x86-64 (src/cpu64/linux64.js).
      $('vmSpec').textContent = amd64 ? 'x86-64 · 256 MB · ELF64 · Docker linux/amd64' : 'i686 · 256 MB · ELF · Docker linux/386';
      const { webIO } = await import('./oasis-web.js'), io = webIO({ onProgress: (t) => { status.textContent = t; log(t); } });
      const { config, digest } = await D.dockerPull(io.docker, repo, tag, platform, (t) => { status.textContent = t; }, { withLayers: false });
      const entry = { ...D.dockerEntry(config), console: 'page' };
      if (!entry.env.TERM) entry.env.TERM = 'linux';
      // i386's keep their names (docker/alpine:3.20); amd64's are told apart (docker/alpine:3.20-amd64): a kept moment is the machine's own
      img = { oasis: 1, name: `docker/${repo.split('/')[1]}:${tag}${amd64 ? '-amd64' : ''}`, title: `${shown}:${tag}${amd64 ? ' (x86-64)' : ''}`, world: 'linux', machine: { cpu: 'pentium4', mem: 256 },
        layers: [{ docker: `${repo}@${digest}`, platform }], entry, output: 'window' };
    } catch (e) { setState('failed', 'err'); log(String(e.message || e)); status.textContent = 'not started: see why above'; return fail(String(e.message || e)); }
    await runImage({ name: img.name, title: img.title }, img, () => runDocker(ref, fail), fail);
  };
  let images = [];
  // Images meant for a window; the terminal ones (a shell) run with `oasis run` in a terminal.
  try { images = (await (await fetch('/oasis-images.json')).json()).filter((m) => m.world === world && m.output === 'window'); } catch { images = null; }
  over.className = 'over term'; over.hidden = false;
  // Start an image on the canvas from its manifest and a file tree: the OASIS server's (/oasis-fs) or
  // one this page built itself from the layers (src/oasis-layers.js, through the oasis-fetch relay).
  // A Windows program that ended well (status 0): the desktop, its icon on it, as Windows leaves it -- a
  // click on the icon starts it again, on a new machine (`again`). Ended otherwise, its last picture stays
  // with the message, which says what went wrong.
  const desktop = (m, s, again) => {
    const ic = s.programIcon && s.programIcon();
    let src = '';
    if (ic) {
      const c = document.createElement('canvas'); c.width = ic.w; c.height = ic.h;
      const g = c.getContext('2d'), d = g.createImageData(ic.w, ic.h);
      for (let i = 0; i < ic.w * ic.h; i++) { const p = ic.px[i]; d.data.set([(p >> 16) & 255, (p >> 8) & 255, p & 255, ic.mask && ic.mask[i] ? 0 : 255], 4 * i); }
      g.putImageData(d, 0, 0); src = c.toDataURL();
    }
    over.className = 'over desk'; over.hidden = false;
    over.innerHTML = `<button type="button" class="deskicon" title="Start it again">${src ? `<img src="${src}" alt="">` : '<i></i>'}<span>${esc(m.title.split(' — ')[0])}</span></button>`;
    const b = over.querySelector('button');
    b.onclick = () => { over.hidden = true; again(); };
    b.focus();
  };
  // A Linux machine's kept moment (src/snapshot.js), one per image: its processes, files and console as
  // they were -- a Python or a Node already started, a game already loaded. Keep and Forget as for DOS.
  let current = null;
  const keepBtn = $('keepBtn'), forgetBtn = $('forgetBtn');
  keepBtn.hidden = !isLinux || typeof caches === 'undefined';
  keepBtn.onclick = async () => {
    const s = window.mirage;
    if (!current || !s || !s.keep || s.lx.done) { log('Keep: nothing runs yet -- start an image, then keep the moment you want to come back to'); return; }
    s.pause(true);
    try {
      const bytes = await s.keep({ world: 'linux', id: current.id });
      await moments.put('linux', current.id, bytes);
      forgetBtn.hidden = false;
      log(`${current.title}: this moment is kept in this browser (${kib(bytes.length)}); its next start goes on from here`);
    } catch (err) { log(`Keep: ${err.message || err}`); }
    s.pause(false);
  };
  forgetBtn.onclick = async () => { if (!current) return; await moments.drop('linux', current.id); forgetBtn.hidden = true; log(`${current.title}: the kept moment is forgotten; its next start is afresh`); };
  const start = async (m, img, host, again = null, fresh = false) => {
    let lastLine = '', s = null;
    const id = isLinux ? m.name || img.name || m.title : null;
    current = id ? { id, title: m.title || id } : null;
    const moment = id && !fresh ? await moments.get('linux', id) : null;
    forgetBtn.hidden = !moment;
    try {
      const user = isLinux ? linuxUser(img) : null;              // a Linux account; Win32 and Android have none
      if (isWin) {
        // The list shows the desktop the program gets: the image's own when it asks more (a size not in the list joins it).
        const desk = (await import('./linux.js')).desktopFor(chosenSize, (img.machine || {}).desktop);
        if (![...fbSel.options].some((o) => o.value === desk)) fbSel.add(new Option(desk));
        fbSel.value = desk;
        img = { ...img, machine: { ...img.machine, desktop: desk } };
      }
      if (user) log(`user: ${user}`);
      try {
        s = await startLinux({ canvas, img, host, user, moment, full: toggleFull, openUrl: (url) => { window.open(url, '_blank', 'noopener,noreferrer'); },
        onOutput: (t) => { logOutput(t); lastLine = (lastLine + t.replace(/\x1b\[[0-9;?]*[A-Za-z]|\r/g, '')).split('\n').filter(Boolean).pop() || lastLine; hint.textContent = lastLine.slice(-120); },
        onStatus: (t) => {
          status.textContent = t;
          if (/^exited/.test(t)) { setState('exited', ''); log(t); if (isWin && again && /^exited with status 0$/.test(t) && s) desktop(m, s, again); }
        } });
      } catch (err) {
        if (!moment) throw err;
        await moments.drop('linux', id);
        log(`${current.title}: the kept moment cannot be taken back (${err.message || err}); it is forgotten, starting afresh`);
        return start(m, img, host, again, true);
      }
      if (s.resumed) log(`${current.title}: going on from the moment kept ${new Date(s.resumed.kept).toLocaleString()} (${kib(moment.length)}, ${(s.resumed.cycles / 1e6).toFixed(0)} M instructions in) -- Forget, and its next start is afresh`);
      session = { pause: s.pause, audio: s.audio };
      syncSound();                                                    // chosen from the list: the click came before
      window.mirage = s;
      if (s.win64) $('vmSpec').textContent = 'x86-64 · PE32+ · user32 · gdi32 · opengl32 on WebGL2';   // MIRAGE-WIN64
      setState('running');
      canvas.focus();
      if (isLinux) watchPorts(s);
      preparing(s.resumed ? null : img.prepare, s);                     // a kept moment has computed it already
    } catch (e) { status.textContent = String(e.message || e); setState('failed', 'err'); }
  };
  /*
   * A server in the machine (node's http.Server, BusyBox's httpd): while a port listens, a button for
   * its preview -- an iframe on /__mirage/<port>/, the service worker relaying it (src/preview.js).
   */
  let previewing = null;
  const watchPorts = (s) => {
    const bar = $('ports'), frame = $('preview');
    const tick = () => {
      if (window.mirage !== s) { bar.replaceChildren(); frame.hidden = true; frame.src = 'about:blank'; return; }
      const ports = s.lx.listeningPorts().filter((p) => p >= 1024);
      if (bar.dataset.ports !== ports.join()) {
        bar.dataset.ports = ports.join();
        bar.replaceChildren(...ports.map((p) => {
          const b = document.createElement('button'); b.textContent = `Preview :${p}`; b.title = `What the server on port ${p} of the machine answers`;
          b.onclick = async () => {
            if (!previewing) previewing = installPreview(() => (window.mirage && window.mirage.lx) || null, () => window.mirage && window.mirage.wake && window.mirage.wake());
            if (!(await previewing)) { log('preview: this browser has no service workers'); return; }
            frame.hidden = false; frame.src = previewUrl(p);
            const a = $('previewOpen'); a.href = previewUrl(p); a.hidden = false;
          };
          return b;
        }));
        if (!ports.length) { frame.hidden = true; $('previewOpen').hidden = true; }
      }
      setTimeout(tick, 1000);
    };
    tick();
  };
  // "prepare": { "seconds", "note" } in a manifest: what the program computes before its first frame,
  // shown over the black screen with a bar on the page's clock, taken away once the program draws (a few
  // frames presented: Elevated and Atrium drew under it until the bar's time was up) or when closed (x).
  const preparing = (p, s) => {
    const box = document.getElementById('prep');
    clearInterval(preparing.timer); box.hidden = true;
    if (!p || !p.seconds) return;
    box.querySelector('button').onclick = () => { clearInterval(preparing.timer); box.hidden = true; };
    const f0 = s && s.frames ? s.frames() : 0, drawing = () => !!(s && s.frames && s.frames() - f0 >= 3);
    box.querySelector('b').textContent = `Preparing — about ${p.seconds < 90 ? `${p.seconds} seconds` : `${Math.round(p.seconds / 60 * 2) / 2} minutes`}`;
    box.querySelector('span').textContent = p.note || 'the program computes before its first frame';
    const bar = box.querySelector('em'), t0 = performance.now();
    box.hidden = false; bar.style.width = '0';
    preparing.timer = setInterval(() => {
      const f = (performance.now() - t0) / 1000 / p.seconds;
      bar.style.width = `${Math.min(100, f * 100)}%`;
      if (f >= 1.15 || drawing()) { clearInterval(preparing.timer); box.hidden = true; }
    }, 500);
  };
  if (!images) {
    // A static host: the images are listed (oasis/index.json) and their manifests are beside the page
    // (oasis/images/); the page builds an image's tree itself, its archives fetched through the
    // oasis-fetch relay (Debian's and idgames' servers send no CORS headers) and kept in the browser.
    // A Docker image's layers come from Docker Hub's registry through the same relay (src/oasis-docker.js).
    let listed = [];
    try { listed = (await (await fetch('oasis/index.json')).json()).filter((m) => m.world === world && m.output === 'window'); } catch { /* none */ }
    const needs = (m, why) => {
      over.className = 'over needs'; over.hidden = false;
      over.innerHTML = `<div class="panel">${m && m.thumb ? `<img src="${esc(m.thumb)}" alt="">` : ''}
        <h2>${esc(m ? m.title : isLinux ? 'Linux programs, from OASIS images' : isWin ? 'Windows programs, from OASIS images' : 'Android games, from OASIS images')}</h2>
        ${m ? `<p>${esc(why)}</p>` : isLinux ? `<p>The Linux machine answers Linux's system calls in JavaScript — there is no kernel — and takes its programs from
        OASIS images, which bring their files from where their authors published them: Debian's archive, idgames. Choose an image:
        this page fetches its layers once, keeps them in your browser, and starts it.</p>` : !isWin ? `<p>The Android machine runs a game from its own package with no Android: its Java is made JavaScript, its
        x86 library runs on MIRAGE, and Android's classes, C library and OpenGL ES are JavaScript too. Choose an image:
        this page fetches it once, keeps it in your browser, and starts it.</p>` : `<p>The Windows machine answers the Win32 API in JavaScript — there is no Windows and no Microsoft DLL — and
        takes its programs from OASIS images, which bring their files from where their authors published them: id's FTP, scene.org,
        GitHub releases. Choose an image: this page fetches it once, keeps it in your browser, and starts it.</p>`}
        <p class="dim">An official image from Docker Hub (amd64, or i386/), here with no Docker: <a href="https://oasis-images.pages.dev/#docker">the OASIS page</a> looks one up and starts it. On a computer, every image: <code>node tools/oasis.mjs serve --open</code></p>
        <p><a href="https://oasis-images.pages.dev/${m ? '#' + esc(m.name) : ''}">See ${m ? 'this image\'s' : 'each image\'s'} recipe →</a></p></div>`;
      for (const el of $('shelf').querySelectorAll('.card')) el.setAttribute('aria-selected', String(!!m && items[+el.dataset.i].id === m.name));
    };
    const runHere = async (m) => {
      replace({ m: world, run: m.name });
      for (const el of $('shelf').querySelectorAll('.card')) el.setAttribute('aria-selected', String(items[+el.dataset.i].id === m.name));
      let img;
      // linux/doom:prism is oasis/images/linux/doom/prism.json; its `from` base's layers are laid under its own
      const { imagePath, imageFrom } = await import('./oasis-components.js');
      const manifest = async (n) => { try { return await (await fetch('oasis/images/' + imagePath(n))).json(); } catch { throw new Error(`The manifest of ${n} could not be read.`); } };
      try { img = await imageFrom({ ...(await manifest(m.name)), name: m.name }, manifest); } catch (e) { return needs(m, e.message); }
      await runImage(m, img, () => runHere(m), (why) => needs(m, why));
    };
    const items = sections([...listed.map((m) => ({ id: m.name, title: m.title, year: m.year, author: m.author, thumb: m.thumb, tags: m.tags, note: m.name, open: () => runHere(m) })), ...introItems], 'Games', { games: isLinux });
    shelf(shelfTitle, items, params.get('prog') || params.get('run'));
    const wanted = listed.find((m) => m.name === params.get('run'));
    if (wantedIntro) runIntro(wantedIntro);
    else if (isLinux && params.get('docker')) runDocker(params.get('docker'), (why) => needs({ name: '', title: params.get('docker') }, why));
    else if (wanted) runHere(wanted); else { needs(null); setState('choose', ''); status.textContent = isLinux ? 'choose an intro or an image — or drop a Linux program on the screen' : 'choose an image'; }
    return;
  }
  const run = async (m) => {
    replace({ m: world, run: m.name });
    for (const el of $('shelf').querySelectorAll('.card')) el.setAttribute('aria-selected', String(el.dataset.id === m.name));
    over.hidden = true;
    status.textContent = `starting ${m.title}… (the first run fetches the image's layers)`;
    const img = await (await fetch(`/oasis-image.json?img=${encodeURIComponent(m.name)}`)).json();
    await start(m, img, oasisHost(m.name), () => run(m));
  };
  const items = sections([...images.map((m) => ({ id: m.name, title: m.title, year: m.year, author: m.author, thumb: m.thumb, tags: m.tags, note: m.name, open: () => run(m) })), ...introItems], 'Games', { games: isLinux });
  shelf(shelfTitle, items, params.get('prog') || params.get('run') || 'linux/mirage');
  // The machine boots into a real shell: bash on tty1 of the image that has one (linux/mirage),
  // typed at as a console is; the shelf starts any image instead.
  if (wantedIntro) { runIntro(wantedIntro); return; }
  if (isLinux && params.get('docker')) { runDocker(params.get('docker')); return; }
  const wanted = images.find((m) => m.name === params.get('run')) || images.find((m) => m.name === 'linux/mirage') || images[0];   // linux/mirage: Linux's shell
  if (wanted) run(wanted);
}

({ dos, pc, linux, win32: () => linux('win32'), android: () => linux('android') })[mid]().catch((e) => { status.textContent = String(e.message || e); setState('failed', 'err'); console.error(e); });
