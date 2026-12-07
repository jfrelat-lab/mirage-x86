// main.js — DOM entry point: boots the machine, wires drag-and-drop ingestion,
// URL-parameter program loading, the live HUD, and the profiling/CRT toggles.
//
// URL parameters:
//   ?run=NAME            run a program already on C: (e.g. ?run=PLASMA)
//   ?run=https://…/x.com fetch a binary, mount it, and run it
//   ?args=...            command tail passed to the program
//   ?load=URL[,URL2]     fetch + mount binaries without running
//   ?zip=URL&run=PROG    fetch a ZIP, unpack it to C:\GAMES\<NAME>\ and run PROG from there
//   &add=URL[,URL2]      with zip: files put next to it, under their own names (a game's sound setup)
//   ?cmd=DIR             run an arbitrary shell command line
//   ?mhz=8               cap the guest at N million cycles/s (default: uncapped — see ui.js VCPU_HZ)
//   ?mem=64              N MiB of RAM instead of 16 (src/dos.js playerMem)
//   ?xms=0 / ?ems=0      no XMS driver / no EMS manager (src/dos.js playerOptions): Zone 66 needs xms=0

import { Mirage } from './ui.js';
import { playerOptions } from './dos.js';
import { installFullscreen } from './fullscreen.js';
import { VFS } from './vfs.js';

const canvas = document.getElementById('screen');
const hud = document.getElementById('hud');
const boot = document.getElementById('boot');
const drop = document.getElementById('drop');

const mhz = parseFloat(new URLSearchParams(location.search).get('mhz'));
const app = new Mirage(canvas, {
  ...playerOptions(new URLSearchParams(location.search)),   // mem, xms, ems
  onFrame: throttle(updateHud, 100),
  ...(mhz > 0 ? { vcpuHz: mhz * 1e6 } : {}),
});

app.boot().then(async () => {
  boot.remove();
  await handleUrl(new URLSearchParams(location.search));
}).catch(e => { boot.textContent = 'Boot failed: ' + (e.message || e); console.error(e); });

window.mirage = app;   // handy for the console / debugging

// ---- URL parameters --------------------------------------------------------
async function handleUrl(p) {
  const loads = (p.get('load') || '').split(',').map(s => s.trim()).filter(Boolean);
  for (const u of loads) await fetchInto(u);

  const zip = p.get('zip');
  if (zip) {
    try {
      const name = await app.mountZip(zip.split('/').pop().split('?')[0], new Uint8Array(await (await fetch(zip)).arrayBuffer()));
      for (const u of (p.get('add') || '').split(',').map((s) => s.trim()).filter(Boolean)) {
        const bytes = new Uint8Array(await (await fetch(u)).arrayBuffer());
        app.vfs.addFile(`\\GAMES\\${name}\\` + VFS.dosName(u.split('/').pop().split('?')[0]), bytes);
      }
      const run = p.get('run');
      app.runCommand(run ? `GAMES\\${name}\\${run}` + (p.get('args') ? ' ' + p.get('args') : '') : `CD GAMES\\${name}`);
      if (!run) app.runCommand('DIR');
    } catch (e) { console.warn('zip failed', zip, e); }
    return;
  }
  const run = p.get('run');
  if (run) {
    if (/^https?:\/\//i.test(run)) { const name = await fetchInto(run); if (name) app.runCommand(name); }
    else app.runCommand(run + (p.get('args') ? ' ' + p.get('args') : ''));
  }
  const cmd = p.get('cmd');
  if (cmd) app.runCommand(cmd);
}

async function fetchInto(url) {
  try {
    const buf = new Uint8Array(await (await fetch(url)).arrayBuffer());
    const base = VFS.dosName(url.split('/').pop().split('?')[0] || 'PROG.COM');
    app.mountFile(base, buf);
    return base;
  } catch (e) { console.warn('load failed', url, e); return null; }
}

// ---- drag and drop into the virtual disk -----------------------------------
['dragenter', 'dragover'].forEach(ev => window.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('show'); }));
['dragleave', 'drop'].forEach(ev => window.addEventListener(ev, e => { e.preventDefault(); if (ev !== 'drop') drop.classList.remove('show'); }));

window.addEventListener('drop', async (e) => {
  e.preventDefault(); drop.classList.remove('show');
  const files = [...(e.dataTransfer?.files || [])];
  const mounted = [];
  for (const f of files) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (/\.zip$/i.test(f.name)) {                     // an archive becomes a folder under C:\GAMES
      try { mounted.push('GAMES\\' + await app.mountZip(f.name, bytes) + '\\'); } catch (e) { console.warn(e); }
      continue;
    }
    const name = VFS.dosName(f.name);
    app.mountFile(name, bytes);
    mounted.push(name);
  }
  if (!mounted.length) return;
  if (app.shell.state === 'input') {
    app.shell.print(`\r\n[mounted ${mounted.join(', ')} on C:]\r\n`);
    app.shell.prompt();
    if (mounted.length === 1 && /\.(COM|EXE|BAT)$/i.test(mounted[0])) app.runCommand(mounted[0]);
  }
});

// ---- HUD + toggles ---------------------------------------------------------
let lastExec = 0, lastT = performance.now(), ips = 0;
function updateHud(a) {
  const s = a.stats();
  const now = performance.now();
  if (now - lastT > 250) { ips = Math.round((s.exec - lastExec) / ((now - lastT) / 1000)); lastExec = s.exec; lastT = now; }
  const f = s.flags;
  const fl = ['C', 'P', 'A', 'Z', 'S', 'I', 'D', 'O'];
  const fb = [f & 1, (f >> 2) & 1, (f >> 4) & 1, (f >> 6) & 1, (f >> 7) & 1, (f >> 9) & 1, (f >> 10) & 1, (f >> 11) & 1];
  const hx = (v, n = 4) => (v >>> 0).toString(16).toUpperCase().padStart(n, '0');
  hud.innerHTML =
    `<div class="row"><b>${s.running ? 'RUN' : 'idle'}${s.blocked ? '·wait' : ''}</b>` +
    `<span>mode ${hx(s.mode, 2)}h</span><span>${(ips / 1e6).toFixed(2)}M blk/s</span></div>` +
    `<div class="row mono">AX ${hx(s.ax)} BX ${hx(s.bx)} CX ${hx(s.cx)} DX ${hx(s.dx)}</div>` +
    `<div class="row mono">SI ${hx(s.si)} DI ${hx(s.di)} BP ${hx(s.bp)} SP ${hx(s.sp)}</div>` +
    `<div class="row mono">CS ${hx(s.cs)} DS ${hx(s.ds)} ES ${hx(s.es)} SS ${hx(s.ss)}</div>` +
    `<div class="row mono">IP ${hx(s.ip)}  FLAGS ${fl.map((c, i) => fb[i] ? c : c.toLowerCase()).join('')}</div>` +
    `<div class="row"><span>JIT blocks ${s.compiles}</span></div>`;
}

function throttle(fn, ms) { let last = 0; return (...a) => { const t = performance.now(); if (t - last >= ms) { last = t; fn(...a); } }; }

installFullscreen(document.getElementById('stage'), document.getElementById('fullscreen-toggle'));

const crtBtn = document.getElementById('crt-toggle');
const hudBtn = document.getElementById('hud-toggle');
const sync = (btn, on) => { btn.classList.toggle('active', on); btn.setAttribute('aria-pressed', String(on)); };

// CRT scanlines are ON by default; the DEVTOOLS inspector is OFF by default.
sync(crtBtn, document.body.classList.contains('crt'));
sync(hudBtn, document.body.classList.contains('show-hud'));

crtBtn.addEventListener('click', () => sync(crtBtn, document.body.classList.toggle('crt')));

// Sound starts with the first gesture — browsers refuse an AudioContext before one — and is on by
// default after that; the button mutes it. ?mute=1 starts muted.
const soundBtn = document.getElementById('sound-toggle');
let soundOn = new URLSearchParams(location.search).get('mute') !== '1';
app.audioOut.setMuted(!soundOn);
sync(soundBtn, soundOn);
const startAudio = () => { if (soundOn) app.audioOut.start(); };
window.addEventListener('pointerdown', startAudio, { capture: true });
window.addEventListener('keydown', startAudio, { capture: true });
soundBtn.addEventListener('click', () => {
  soundOn = !soundOn; app.audioOut.setMuted(!soundOn); sync(soundBtn, soundOn);
  if (soundOn) app.audioOut.start();
});
hudBtn.addEventListener('click', () => { const on = document.body.classList.toggle('show-hud'); app.setProfiling(on); sync(hudBtn, on); });

// ---- the text screen as text, download what a program wrote ------------------
// In a text mode, the screen's characters are laid over the canvas as invisible text of the page, cell
// for cell: a drag selects, Ctrl+C copies, as in OASIS Live's terminal. Not while the program has taken
// the mouse (INT 33h reset): its clicks are its own. Code page 437's upper half as Unicode.
const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';
const CP437_LOW = ' ☺☻♥♦♣♠•◘○◙♂♀♪♫☼►◄↕‼¶§▬↨↑↓→←∟↔▲▼';
const layer = document.getElementById('text-layer');
if (layer) {
  const measure = document.createElement('canvas').getContext('2d');
  let shown = '';
  const refresh = () => {
    const mem = app.machine.mem, mode = mem.r8(0x449) & 0x7f;
    const on = (mode <= 3 || mode === 7) && !(app.machine.mouse && app.machine.mouse.claimed);
    document.body.classList.toggle('text-screen', on);
    if (!on) return;
    const sel = getSelection();
    if (sel && !sel.isCollapsed && layer.contains(sel.anchorNode)) return;      // not under a selection being made
    const cols = mem.r16(0x44a) || 80, rows = (mem.r8(0x484) || 24) + 1;
    const base = (mode === 7 ? 0xb0000 : 0xb8000) + mem.r16(0x44e);
    let text = '';
    for (let y = 0; y < rows; y++) {
      let s = '';
      for (let x = 0; x < cols; x++) { const c = mem.r8(base + (y * cols + x) * 2); s += c >= 128 ? CP437[c - 128] : c < 32 ? CP437_LOW[c] : c < 127 ? String.fromCharCode(c) : '⌂'; }
      text += s.trimEnd() + '\n';
    }
    const w = canvas.clientWidth, h = canvas.clientHeight, key = `${w}x${h}x${cols}x${rows}\n${text}`;
    if (key === shown) return;
    shown = key;
    const lh = h / rows;
    measure.font = `${lh}px monospace`;
    Object.assign(layer.style, { fontSize: `${lh}px`, lineHeight: `${lh}px`, letterSpacing: `${w / cols - measure.measureText('M').width}px` });
    layer.textContent = text;
  };
  setInterval(refresh, 300);
  // A click that selects nothing gives the keyboard back to the machine, as a click on the screen does.
  layer.addEventListener('mouseup', () => { if (!String(getSelection())) canvas.dispatchEvent(new PointerEvent('pointerdown')); });
}

// A stored (uncompressed) zip: enough to hand back a game's saves and a program's output.
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function storedZip(files) {
  const parts = [], dir = [];
  let off = 0;
  for (const [name, data] of files) {
    let crc = ~0; for (const b of data) crc = CRC[(crc ^ b) & 0xff] ^ (crc >>> 8); crc = ~crc >>> 0;
    const nm = new TextEncoder().encode(name), h = new DataView(new ArrayBuffer(30)), d = new DataView(new ArrayBuffer(46));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 10, true); h.setUint32(14, crc, true);
    h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nm.length, true);
    d.setUint32(0, 0x02014b50, true); d.setUint16(4, 10, true); d.setUint16(6, 10, true); d.setUint32(16, crc, true);
    d.setUint32(20, data.length, true); d.setUint32(24, data.length, true); d.setUint16(28, nm.length, true); d.setUint32(42, off, true);
    parts.push(h.buffer, nm, data); dir.push(d.buffer, nm);
    off += 30 + nm.length + data.length;
  }
  const size = dir.reduce((s, p) => s + p.byteLength, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, size, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...dir, end.buffer], { type: 'application/zip' });
}
document.getElementById('save-files')?.addEventListener('click', (e) => {
  const files = [];
  const walk = (n, path) => { for (const [k, c] of n.children) c.type === 'file' ? c.written && files.push([path + k, c.data]) : c.children && walk(c, path + k + '/'); };
  walk(app.vfs.root, '');
  const btn = e.currentTarget;
  if (!files.length) { const was = btn.textContent; btn.textContent = 'NOTHING'; setTimeout(() => { btn.textContent = was; }, 1200); return; }
  const one = files.length === 1;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(one ? new Blob([files[0][1]]) : storedZip(files));
  a.download = one ? files[0][0].split('/').pop() : 'mirage-c.zip';
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
