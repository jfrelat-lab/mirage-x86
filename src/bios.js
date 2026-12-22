// bios.js — ROM-BIOS services: INT 10h (video), INT 16h (keyboard), INT 1Ah
// (timer), INT 11h/12h (equipment/memory). Maintains the BIOS Data Area at
// 0040:0000 and the 80x25 text screen at B800:0000. The text routines are
// exposed so the JS shell prints through the exact same path as guest code.

import { snapHook } from './snapshot.js';
import { ZF, CF, ES, CS } from './cpu.js';
import { installVGA } from './vga.js';
import { installXMS } from './xms.js';
import { installDPMI } from './dpmi.js';
import { installEMS } from './ems.js';
import { installPS2Mouse } from './ps2mouse.js';
import { installDisk } from './disk.js';
import { installIDE } from './ide.js';
import { installPCI } from './pci.js';
import { installACPI } from './acpi.js';
import { installAPIC } from './apic.js';
import { installUART } from './uart.js';
import { installDISPI } from './dispi.js';
import { installCirrus } from './cirrus.js';
import { installRTC } from './rtc.js';
import { installPIC } from './pic.js';
import { installDMA } from './dma.js';
import { installSB } from './sb.js';
import { installOPL } from './opl.js';
import { installMPU401 } from './midi.js';

const VRAM = 0xb8000;          // text video memory
const BDA = 0x400;             // BIOS Data Area
const COLS = 80, ROWS = 25;

/**
 * @param opts.ems  false to boot without expanded memory, as not loading EMM386.
 * @param opts.xms  false to boot WITHOUT an XMS driver. Not a debugging switch: some titles refuse
 *   to start when one is present — Zone 66's extender wants raw extended memory and says so
 *   ("This program can not run with an XMS driver!!!"), which on real hardware meant not loading
 *   HIMEM.SYS. DPMI still installs, since it manages its own memory.
 */
const PLANAR_MODES = new Set([0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x12, 0x6a]);   // EGA/VGA 16-colour planar modes

export function installBIOS(machine, opts = {}) {
  const mem = machine.mem, cpu = machine.cpu;

  // Storage inside the BIOS segment for the two things a VbeInfoBlock points at. Well clear of the
  // per-vector stub table and of the DPMI/EMS entries above.
  const VBE_SEG = 0xf000, VBE_OEM_OFF = 0x0700, VBE_MODES_OFF = 0x0740;

  // ---- the system configuration table (INT 15h AH=C0h) ---------------------------------------
  // Windows 2.03 and Windows 1.01 ask for this before deciding what kind of machine they are on.
  // Answering "unsupported" cost them their mouse cursor: with no table they fall through to the
  // Microsoft serial-mouse probe on COM1/COM2, find nothing, and never draw a pointer at all —
  // v86 draws one even with its mouse disabled, so this was never about having a mouse.
  //
  // Layout and the address are the ones SeaBIOS uses (QEMU and v86 both answer F000:E6F5 with
  // `08 00 FC 00 01 74 40 00`); DOSBox-X's own BIOS answers FC93:0000 with `08 00 FC 00 01 70 40 00`.
  // The two agree on everything but feature-byte-1 bit 2, and that is a property of the machine —
  // SeaBIOS allocates an extended BIOS data area, DOSBox-X does not.
  //
  // So the bytes below are OURS, not a copy: model FCh is an AT, which is what MIRAGE presents (a
  // slave PIC, an RTC, A20 through port 92h), and each feature bit is set only if it is true here.
  //   bit 6 second interrupt controller  — src/pic.js has the cascaded pair
  //   bit 5 real-time clock present      — src/rtc.js
  //   bit 4 INT 15h/AH=4Fh on INT 09h    — we do not: clear
  //   bit 3 INT 15h/AH=41h wait          — not implemented: clear
  //   bit 2 extended BIOS area allocated — we allocate none: clear
  // Feature byte 2 bit 6 says INT 16h AH=09h is available; our INT 16h has 00/01/02 (and the 1x
  // extended forms) only, so it stays clear even though both references set it.
  const CFG_TABLE_OFF = 0xe6f5;
  const CFG_TABLE = [0x08, 0x00, 0xfc, 0x00, 0x01, 0x60, 0x00, 0x00];
  for (const [i, b] of CFG_TABLE.entries()) mem.w8(((VBE_SEG << 4) + CFG_TABLE_OFF + i) >>> 0, b);
  // The VBE framebuffer is real RAM at the top of the machine's memory, reserved the same way the
  // DPMI host reserves its descriptor tables — a client is told this address as PhysBasePtr, maps it
  // with INT 31h 0800h and writes straight into it, so it has to be memory that exists and that no
  // allocator will hand out. 2 MiB covers the largest advertised mode (640x480x32 = 1.2 MiB).
  // 4 MiB from 16 MiB of RAM up: 1024x768x32 needs 3 MiB (SeaVGABIOS lists it as 144h). Smaller
  // machines keep 2 MiB, right under the top, unaligned — aligning 4 MiB-2 MiB down to a 4 MiB
  // boundary would have put a 4 MiB machine's framebuffer at address 0.
  // A machine whose address space reaches past its RAM (machine.ramSize, the DOS player) has the
  // aperture where a card's is: above the RAM, 4 MiB-aligned, taking nothing from it.
  const RAM = machine.ramSize || mem.size;
  // `vram` (MiB) gives the card more: the Linux machine asks 16 for a framebuffer past 4 MiB, room for two frames (Outline's
  // 256-byte intros draw for that size alone). Every other machine keeps what it always had.
  const VBE_FB_BYTES = opts.vram ? opts.vram << 20 : mem.size >= (16 << 20) ? 4 * 1024 * 1024 : 2 * 1024 * 1024;
  // A Cirrus GD5446's aperture is its 32 MiB BAR0, aligned to its size as PCI wants (QEMU's -vga
  // cirrus): XFree86 3.3.2's driver takes the base 16 MiB-aligned, and with the framebuffer at 60 MiB
  // it drew at 48 MiB — into the RAM. Its machine has the address space for it above the RAM.
  const cirrusAp = (opts.vga ?? (typeof process !== 'undefined' && process.env ? process.env.MIRAGE_VGA : undefined)) === 'cirrus';
  const fbAbove = cirrusAp ? ((RAM + 0x1ffffff) & ~0x1ffffff) >>> 0 : ((RAM + 0x3fffff) & ~0x3fffff) >>> 0;
  // ALIGNED TO 4 MiB, as a real card's aperture always is (QEMU's is FD000000h): a kernel that has
  // PSE maps the framebuffer with 4 MiB pages, whose frame is the address rounded down to 4 MiB.
  // KolibriOS does, and with the framebuffer at size-2 MiB (62 MiB of 64) it drew 2 MiB below the
  // picture — a black screen — once CPUID said PSE. The RAM above it stays usable (E820 says so).
  const VBE_FB_LIN = RAM < mem.size && fbAbove + VBE_FB_BYTES <= mem.size ? fbAbove
    : mem.size >= (16 << 20) ? ((mem.size - VBE_FB_BYTES) & ~0x3fffff) >>> 0 : (mem.size - VBE_FB_BYTES) >>> 0;
  machine.vbeFbBase = VBE_FB_LIN;
  machine.vbeFbBytes = VBE_FB_BYTES;
  for (let i = 0; i < 0x60; i++) mem.w8(((VBE_SEG << 4) + VBE_OEM_OFF + i) >>> 0, 0);
  const oem = 'MIRAGE VGA';
  for (let i = 0; i < oem.length; i++) mem.w8(((VBE_SEG << 4) + VBE_OEM_OFF + i) >>> 0, oem.charCodeAt(i));
  // The advertised VBE mode list. 0x101-0x112 are the standard VBE numbers; 0x140+ are OEM numbers,
  // which VBE explicitly allows and which is the only way to offer 320x240 — the standard set has no
  // such mode, yet it is exactly what Void 3 scans for (320x240 at 32 bpp, from its SRC/SHIVA.RM).
  // A client matches on the geometry in the ModeInfoBlock, not on the number, so the number is free.
  // ...EXCEPT a client that does not look at all. Windows 3.1's SVGA256.DRV sets 105h (1024x768x8)
  // by NUMBER, with no 4F00/4F01 first, and does not check the answer: when the mode was missing it
  // took the refusal, kept painting through 4F05 bank switches that were refused too, and drew into
  // a window that was never opened. So the standard numbers are a contract, and 105h is in it.
  const VBE_MODES = [
    [0x101, 640, 480, 8], [0x103, 800, 600, 8], [0x105, 1024, 768, 8], [0x10e, 320, 200, 16], [0x111, 640, 480, 16],
    [0x112, 640, 480, 32], [0x140, 320, 200, 32], [0x141, 320, 240, 32], [0x142, 320, 240, 8],
    // 800x600 and 1024x768 at 16 and 32 bpp, numbered as SeaVGABIOS numbers them (tools/vbemodes.asm
    // under QEMU -vga std): 114h/117h are the VBE 1.2 standard 16-bit modes, 143h/144h its OEM 32-bit
    // ones. BeOS 5 asks 4F01h for every listed mode and runs at 800x600x16 on v86; we listed no
    // 16-bit mode above 640x480. Appended, so the existing numbers keep their places in the list.
    [0x114, 800, 600, 16], [0x117, 1024, 768, 16], [0x143, 800, 600, 32], [0x144, 1024, 768, 32],
  ];
  // 1920x1080 at 32 bits, where the card has the memory for it (`vram`): listed only then, so the
  // list every other guest reads is unchanged.
  if (VBE_FB_BYTES >= 1920 * 1080 * 4) VBE_MODES.push([0x145, 1920, 1080, 32]);
  // 11Bh, the VBE 1.2 standard 1280x1024 at 24 bits (SeaVGABIOS lists it too), where the 3.75 MiB fit.
  // A client may set it by NUMBER, as a mode of the standard: ETH Oberon's boot configuration sets
  // 11Bh and asks 4F01h for its PhysBasePtr, then its display driver ASSERTs that address is a
  // page -- refused, it read 0 and the kernel stopped at its trap with the screen still in text.
  if (VBE_FB_BYTES >= 1280 * 1024 * 3) VBE_MODES.push([0x11b, 1280, 1024, 24]);
  // A machine with no room for the framebuffer above the first MiB (1 or 2 MiB of memory) offers no VBE
  // mode: its framebuffer would sit at mem.size - 2 MiB, which is 0 (over the IVT) on 2 MiB and wraps to
  // FFF00000h -- memory that does not exist -- on 1 MiB, where the A000 window then read `undefined`.
  // Void 3 on the static recompilation's 1 MiB machine set 320x240x32 there, and once it had wiped its
  // own code (a 16 MiB DPMI block it does not check was refused) the recompiler fetched its next opcode
  // from that window and died on the undefined byte. The VBE BIOS itself stays (4F00h, 4F03h, 4F09h,
  // standard VGA modes through 4F02h): a client walks an empty mode list and gives up, as Void 3 does.
  const VBE_ROOM = VBE_FB_LIN >= 0x100000 && VBE_FB_LIN + VBE_FB_BYTES <= mem.size;
  if (!VBE_ROOM) VBE_MODES.length = 0;
  VBE_MODES.forEach(([n], i) => mem.w16(((VBE_SEG << 4) + VBE_MODES_OFF + i * 2) >>> 0, n));
  mem.w16(((VBE_SEG << 4) + VBE_MODES_OFF + VBE_MODES.length * 2) >>> 0, 0xffff);   // terminator

  // The ROM identity a real machine carries at the very top of F000. Ours held zeros there, and a
  // program that SCANS this region for it finds nothing and keeps going: Turbo Pascal's runtime runs
  // its scan to f000:ffff, wraps past the 1 MB boundary and ends up executing the interrupt vector
  // table. Values read out of the reference rather than invented (tools/biosid.asm):
  //   FFF0 far JMP to the power-on entry, FFF5 the 8-byte release date, FFFE the model byte
  //   (FCh = AT class), FFFF the submodel.
  for (const [off, b] of [[0xffff0, 0xea], [0xffff1, 0x5b], [0xffff2, 0xe0], [0xffff3, 0x00], [0xffff4, 0xf0],
                          [0xffffd, 0x00], [0xffffe, 0xfc], [0xfffff, 0x55]]) mem.w8(off, b);
  const romDate = '01/01/92';
  for (let i = 0; i < romDate.length; i++) mem.w8(0xffff5 + i, romDate.charCodeAt(i));

  const bios = {
    machine,
    attr: 0x07,
    dac: new Uint8Array(768),  // 256 * (r,g,b) 6-bit — VGA palette for mode 13h
    onModeChange: null,        // (mode) => void, wired up by the video layer
    mode: 0x03,
    cga: { color: 0x30, mode: 0 },  // CGA color-select (0x3D9) / mode-control (0x3D8) registers
    overscan: 0,                    // attribute-controller register 11h (border)
    blink: true,                    // attribute bit 7 = blink (default) vs bright background
    cursor: { start: 14, end: 15, hidden: false },   // scan lines, per INT 10h AH=01 / CRTC 0A-0B
  };

  // default VGA DAC palette (text + standard 16, then a usable 256 ramp)
  defaultPalette(bios.dac);

  // ---- BIOS Data Area defaults ----
  // Equipment word. bit 0 floppy fitted, bit 1 math coprocessor, bit 2 pointing device, bits 4-5 the
  // initial video mode (10b = 80x25 colour), bits 6-7 floppies minus one, bits 9-11 serial ports,
  // bits 14-15 parallel ports. The old comment claimed "has FPU" while bit 1 was CLEAR — we ship an
  // x87 and an INT 33h mouse, so both bits are now set to what is actually true of this machine.
  // ⚠️ Deliberately NOT dosbox-x's 0x4467, measured with tools/dcc.asm: it claims two floppies, two
  // serial ports and one parallel port, and this machine fits none of them — see the INT 14h/17h
  // note below, which depends on the port counts reading zero.
  mem.w16(BDA + 0x10, 0x0027);   // floppy + FPU + mouse, 80x25 colour, no ports
  mem.w16(BDA + 0x13, 640);      // conventional memory KB
  mem.w16(BDA + 0x49, 0x0003);   // current video mode = 3 (low byte) — see helpers below
  mem.w8(BDA + 0x49, 0x03);
  mem.w16(BDA + 0x4a, COLS);     // text columns
  mem.w8(BDA + 0x84, ROWS - 1);  // rows - 1
  mem.w16(BDA + 0x85, 16);       // character height (points)
  mem.w8(BDA + 0x62, 0);         // active page
  // Video-BIOS ROM signature at C000:0 (0x55 0xAA + size/512). Games detect an EGA/VGA card by
  // scanning for this option-ROM signature; without it they print "requires an EGA or VGA Adapter".
  mem.w8(0xc0000, 0x55); mem.w8(0xc0001, 0xaa); mem.w8(0xc0002, 0x40);
  // EGA/VGA video Data Area — a real EGA/VGA BIOS sets these; games read them to detect the adapter.
  mem.w8(BDA + 0x87, 0x60);      // video-mode options: 256 KB, EGA/VGA active (bit3=0)
  mem.w8(BDA + 0x88, 0x09);      // EGA feature-connector / switch settings
  mem.w8(BDA + 0x89, 0x51);      // VGA flags: VGA active, 400-line default, etc.
  mem.w16(BDA + 0x63, 0x03d4);   // CRTC base I/O port (colour); +6 = 0x3DA status reg. Programs read
                                 // this to find the vertical-retrace port (Lemmings hung on port 6
                                 // because it read 0 here, added 6, and polled a dead port).

  // ---- cursor (page 0) at BDA 0x50 (col), 0x51 (row) ----
  const getCol = () => mem.r8(BDA + 0x50), getRow = () => mem.r8(BDA + 0x51);
  // The cursor lives in the BDA for software and in CRTC 0Eh/0Fh for the display, as a real BIOS keeps
  // them: the renderer reads the CRTC, so a program that moves the hardware cursor itself (Linux's
  // vgacon) is shown where it put it, and ours where we put it.
  const setCur = (col, row) => {
    mem.w8(BDA + 0x50, col & 0xff); mem.w8(BDA + 0x51, row & 0xff);
    const v = machine.vga;
    if (v) { const loc = (v.startAddr() + (row & 0xff) * (mem.r16(BDA + 0x4a) || 80) + (col & 0xff)) & 0xffff; v.crtc[0x0e] = loc >> 8; v.crtc[0x0f] = loc & 0xff; }
  };
  bios.getCursor = () => ({ col: getCol(), row: getRow() });
  // The cursor SHAPE, as SeaVGABIOS sets it (vgabios.c set_cursor_shape): the BDA keeps the type the
  // caller asked for (0460h end, 0461h start), and the CRTC gets it scaled to the character height when
  // it is a CGA-style value — 06h/07h on a 16-line cell is 0Eh/0Fh, an underline. Nothing programmed
  // 0Ah/0Bh at a mode set, so under a booted DOS the cursor was a bar on the cell's TOP line.
  const setCursorShape = (ch, cl) => {
    mem.w8(BDA + 0x60, cl & 0xff); mem.w8(BDA + 0x61, ch & 0xff);
    let start = ch & 0x3f, end = cl & 0x1f;
    const cheight = mem.r8(BDA + 0x85) || 16;
    if (cheight > 8 && end < 8 && start < 0x20) {
      start = end !== start + 1 ? ((start + 1) * cheight / 8) - 1 : ((end + 1) * cheight / 8) - 2;
      end = ((end + 1) * cheight / 8) - 1;
    }
    bios.cursor.hidden = (ch & 0x20) !== 0 || (start & 0x1f) > end;
    bios.cursor.start = start & 0x1f; bios.cursor.end = end & 0x1f;
    if (machine.vga) { machine.vga.crtc[0x0a] = (ch & 0x20) | (start & 0x1f); machine.vga.crtc[0x0b] = end & 0x1f; }
  };
  bios.setCursorShape = setCursorShape;
  bios.setCursor = (row, col) => setCur(col, row);

  // Scroll a text window [top..bottom]×[left..right] by `lines` rows, up (INT 10h AH=06) or
  // down (AH=07), filling the vacated rows with `attr`. lines=0 (or ≥ window height) clears the
  // whole window. Honouring the window rectangle matters: menu programs (Apogee's CATALOG) scroll
  // an inner region and expect the header/footer rows to stay put.
  function scrollWindow(up, lines, attr, top, left, bottom, right) {
    if (bios.mode === 0x13) return scrollWindow13(up, lines, attr, top, left, bottom, right);
    if (bios.planar && machine.vga) return scrollWindowPlanar(up, lines, attr, top, left, bottom, right);
    top = Math.max(0, top); left = Math.max(0, left);
    bottom = Math.min(ROWS - 1, bottom); right = Math.min(COLS - 1, right);
    if (top > bottom || left > right) return;
    const blank = 0x20 | ((attr & 0xff) << 8);
    const height = bottom - top + 1;
    const blankRow = (r) => { for (let c = left; c <= right; c++) mem.w16(VRAM + (r * COLS + c) * 2, blank); };
    const copyRow = (dst, src) => { for (let c = left; c <= right; c++) mem.w16(VRAM + (dst * COLS + c) * 2, mem.r16(VRAM + (src * COLS + c) * 2)); };
    if (lines <= 0 || lines >= height) { for (let r = top; r <= bottom; r++) blankRow(r); return; }
    if (up) {
      for (let r = top; r <= bottom - lines; r++) copyRow(r, r + lines);
      for (let r = bottom - lines + 1; r <= bottom; r++) blankRow(r);
    } else {
      for (let r = bottom; r >= top + lines; r--) copyRow(r, r - lines);
      for (let r = top; r < top + lines; r++) blankRow(r);
    }
  }
  // Mode 13h: the window is in CHARACTER CELLS of 8x8 pixels (40x25), the pixels live at A000
  // (320 bytes a row), and the blank lines are filled with the COLOUR in BH — the text path above
  // wrote attribute words into B800, which mode 13h does not display. Measured on v86's
  // hello-v86.img, which clears the screen with AH=06h BH=4Fh: under QEMU the screen turns colour
  // 4Fh, here it stayed black. The window is clamped to the mode's 40 columns, as SeaBIOS's is
  // (the guest asks for column 79). CGA and planar modes scroll pixels too and are NOT handled here.
  function scrollWindow13(up, lines, color, top, left, bottom, right) {
    top = Math.max(0, top); left = Math.max(0, left);
    bottom = Math.min(24, bottom); right = Math.min(39, right);
    if (top > bottom || left > right) return;
    const x0 = left * 8, w = (right - left + 1) * 8, height = bottom - top + 1;
    const row = (cellRow, py) => 0xa0000 + (cellRow * 8 + py) * 320 + x0;
    const fillCell = (r) => { for (let py = 0; py < 8; py++) { const a = row(r, py); for (let x = 0; x < w; x++) mem.w8(a + x, color & 0xff); } };
    const copyCell = (dst, src) => { for (let py = 0; py < 8; py++) { const d = row(dst, py), sr = row(src, py); for (let x = 0; x < w; x++) mem.w8(d + x, mem.r8(sr + x)); } };
    if (lines <= 0 || lines >= height) { for (let r = top; r <= bottom; r++) fillCell(r); return; }
    if (up) {
      for (let r = top; r <= bottom - lines; r++) copyCell(r, r + lines);
      for (let r = bottom - lines + 1; r <= bottom; r++) fillCell(r);
    } else {
      for (let r = bottom; r >= top + lines; r--) copyCell(r, r - lines);
      for (let r = top; r < top + lines; r++) fillCell(r);
    }
  }

  // teletype's line-wrap scroll: the whole screen up one row.
  function scroll(attr) { scrollWindow(true, 1, attr, 0, 0, ROWS - 1, COLS - 1); }

  function clearScreen(attr) {
    const blank = 0x20 | ((attr & 0xff) << 8);
    for (let i = 0; i < ROWS * COLS; i++) mem.w16(VRAM + i * 2, blank);
    setCur(0, 0);
  }
  bios.clearScreen = clearScreen;

  // ---- CGA graphics-mode character output (modes 4/5/6) --------------------
  // In a CGA graphics mode the BIOS draws each character as an 8×8 font glyph straight into the
  // B800 bitmap, not as a text char/attr cell. Games (Alley Cat's "joystick?" prompt) print over
  // graphics via INT 10h teletype and rely on this; without it the text bytes render as garbage.
  // The 8×8 glyph is derived from the 8×16 VGA font (`machine.font`, set by video.js) by taking
  // every other row. B800 banks interleave: even scanlines +0x0000, odd +0x2000, 80 bytes/row.
  // Prefer the real 8×8 CGA font (machine.font8x8, one byte per row, MSB=left); fall back to the
  // 8×16 VGA font downsampled by every other row when only that is loaded.
  function glyph8(ch, gy) {
    const f8 = machine.font8x8; if (f8) return f8[(ch & 0xff) * 8 + gy];
    const f = machine.font; return f ? f[(ch & 0xff) * 16 + (gy << 1)] : 0;
  }
  const gfxRowBase = (y) => VRAM + ((y & 1) ? 0x2000 : 0) + (y >> 1) * 80;
  function drawGlyphCGA(ch, col, row, color) {
    const mono = bios.mode === 6;                 // mode 6 = 640×200 1bpp; modes 4/5 = 320×200 2bpp
    const fg = mono ? 1 : ((color & 3) || 3);     // default to colour 3 so text is visible
    const x0 = col * 8, y0 = row * 8;
    for (let gy = 0; gy < 8; gy++) {
      const y = y0 + gy; if (y >= 200) break;
      const bits = glyph8(ch, gy), base = gfxRowBase(y);
      if (mono) { mem.u8[base + (x0 >> 3)] = bits; }
      else {
        const bo = base + (x0 >> 2);
        for (let half = 0; half < 2; half++) {
          let bval = 0;
          for (let p = 0; p < 4; p++) if (bits & (0x80 >> (half * 4 + p))) bval |= fg << ((3 - p) * 2);
          mem.u8[bo + half] = bval;
        }
      }
    }
  }
  function scrollGfxCGA() {                         // shift the CGA bitmap up one 8-pixel text row
    for (let y = 0; y < 200 - 8; y++) { const d = gfxRowBase(y), s = gfxRowBase(y + 8); for (let b = 0; b < 80; b++) mem.u8[d + b] = mem.u8[s + b]; }
    for (let y = 200 - 8; y < 200; y++) { const d = gfxRowBase(y); for (let b = 0; b < 80; b++) mem.u8[d + b] = 0; }
  }

  // Mode 13h is 320×200 linear at A000, so an 8×8 cell gives 40×25. BIOS character output used to
  // treat only CGA 4/5/6 as graphics: in 13h it wrote character+attribute words into the B800 *text*
  // buffer, which mode 13h does not display — the program printed happily into a screen nobody was
  // showing, with no error. (Planar EGA/VGA modes have their own path below.)
  function drawGlyph13(ch, col, row, color) {
    // No font loaded → we cannot draw anything, and painting the cell background would *erase*
    // whatever the program had already put there. Leaving the framebuffer alone is the lesser wrong.
    if (!machine.font8x8 && !machine.font) return;
    const x0 = col * 8, y0 = row * 8, fg = color & 0xff;
    for (let gy = 0; gy < 8; gy++) {
      const y = y0 + gy; if (y >= 200) break;
      const bits = glyph8(ch, gy), base = 0xa0000 + y * 320 + x0;
      for (let gx = 0; gx < 8 && x0 + gx < 320; gx++) mem.w8(base + gx, (bits & (0x80 >> gx)) ? fg : 0);
    }
  }
  function scrollGfx13() {
    const A = 0xa0000;
    mem.u8.copyWithin(A, A + 8 * 320, A + 200 * 320);
    mem.u8.fill(0, A + (200 - 8) * 320, A + 200 * 320);
  }

  // ---- planar EGA/VGA (0Dh-12h, 6Ah) character output --------------------------------------
  // The BIOS draws the glyph into the four planes directly: colour bit p sets the glyph's pixels in
  // plane p, background pixels are 0, and bit 7 of the colour XORs the glyph onto what is there
  // (SeaBIOS gfx_write_char). Glyph height is the mode's character cell: 8 for the 200-line modes,
  // 14 for 350, 16 for 480 and 600. v86's stillalive-os.img prints its lyrics this way in mode 6Ah.
  // Character height and rows come from the BDA (0485h, 0484h), which the mode set fills and the
  // graphics-font calls AX=1121h-1124h change — as the reference BIOSes do (tools/int10gfx.asm T11).
  /** Copy a ROM font into the F000 ROM space (8x8 at 4000h, 8x14 at 5000h, 8x16 at 6000h), return its offset. */
  function stageFont(pts) {
    const src = pts === 14 ? machine.font8x14 : pts === 16 ? machine.font : machine.font8x8;
    const off = 0x4000 + (pts === 14 ? 0x1000 : pts === 16 ? 0x2000 : 0);
    if (src) for (let i = 0; i < src.length; i++) mem.w8((0xf000 << 4) + off + i, src[i]);
    return off;
  }
  function planarGeom() {
    const m = bios.mode, W = m === 0x6a ? 800 : (m === 0x0d ? 320 : 640);
    const H = m === 0x6a ? 600 : (m === 0x11 || m === 0x12) ? 480 : (m === 0x0f || m === 0x10) ? 350 : 200;
    const dflt = H === 200 ? 8 : H === 350 ? 14 : 16;
    const bh = mem.r8(BDA + 0x85), ch = bios.gfxFont || bh === 8 || bh === 14 || bh === 16 ? bh : dflt;
    const rows = (mem.r8(BDA + 0x84) + 1) || Math.floor(H / ch);
    return { bpr: W >> 3, cols: W >> 3, rows, ch };
  }
  function glyphRow(ch, gy, h) {
    if (bios.gfxFont) return mem.r8((bios.gfxFont + (ch & 0xff) * h + gy) >>> 0);   // AX=1121h: the program's own
    if (h === 8) return glyph8(ch, gy);
    if (h === 14) { const f = machine.font8x14; if (f) return f[(ch & 0xff) * 14 + gy]; }
    const f = machine.font; return f ? f[(ch & 0xff) * 16 + Math.min(15, h === 14 ? gy + (gy >> 3) : gy)] : 0;
  }
  // A planar BIOS operation ends with map mask 0Fh and the sequencer index on it. Programs inherit
  // that state. stillalive-os.img clears its lyrics panel by storing zeros through A000 WITHOUT
  // setting the map mask; its own drawing had left the mask at one plane, and it relies on the
  // cursor teletype in between to restore all four. Because we wrote the planes directly, only
  // plane 0 was cleared and the next verse was printed over the previous one.
  // The READ MAP is left as the program set it: SeaBIOS resets it to 0 (stdvga_planar4_plane(-1)),
  // but the vendor Cirrus CL-GD5446 ROM and DOSBox-X both keep it (tools/int10gfx.asm T5, T8). The
  // graphics controller index is 01h after a glyph on both of those; after a scroll they disagree
  // (Cirrus 1Eh, an extended register; DOSBox-X 01h), so there it stays at SeaBIOS's 04h.
  function planarDefault(gcIndex) {
    const vga = machine.vga;
    vga.mapMask = 0x0f; vga.seqIndex = 2; vga.gcIndex = gcIndex;
  }
  // The CGA colour-select semantics, applied to a VGA's attribute registers the way SeaVGABIOS does:
  // background (0-15) -> register 0 with bit 3 moved to 10h; intensity -> bit 4 of registers 1-3;
  // palette -> bit 0 of registers 1-3. -1 leaves that part alone. With the 'cga' DAC this gives the
  // colours the 3D9h register always gave, and the renderer can colour 320x200 through the same
  // attribute -> DAC path as every other VGA mode, so a program that reprograms either one is seen.
  function cgaToAttr(bg, intensity, palette) {
    const pal = machine.vga && machine.vga.palette; if (!pal) return;
    if (bg >= 0) pal[0] = ((bg & 0x08) << 1) | (bg & 0x07);
    for (let i = 1; i < 4; i++) {
      if (intensity >= 0) pal[i] = (pal[i] & ~0x10) | (intensity ? 0x10 : 0);
      if (palette >= 0) pal[i] = (pal[i] & ~0x01) | (palette & 1);
    }
  }
  function drawGlyphPlanar(ch, col, row, color) {
    const vga = machine.vga; if (!vga || (!machine.font && !machine.font8x8)) return;
    const g = planarGeom(); if (col >= g.cols || row >= g.rows) return;
    const planes = vga.planes, xor = (color & 0x80) !== 0;
    for (let gy = 0; gy < g.ch; gy++) {
      const bits = glyphRow(ch, gy, g.ch), off = ((row * g.ch + gy) * g.bpr + col) & 0xffff;
      for (let p = 0; p < 4; p++) {
        const v = (color >> p) & 1 ? bits : 0, a = p * 0x10000 + off;
        planes[a] = xor ? planes[a] ^ v : v;
      }
    }
    planarDefault(1);
  }
  // Move whole character rows of the window inside each plane, filling vacated rows with BH.
  function scrollWindowPlanar(up, lines, color, top, left, bottom, right) {
    const vga = machine.vga; if (!vga) return;
    const g = planarGeom();
    planarDefault(4);
    top = Math.max(0, top); left = Math.max(0, left);
    bottom = Math.min(g.rows - 1, bottom); right = Math.min(g.cols - 1, right);
    if (top > bottom || left > right) return;
    const planes = vga.planes, w = right - left + 1, height = bottom - top + 1;
    const base = (r, py) => (r * g.ch + py) * g.bpr + left;
    const fillCell = (r) => { for (let p = 0; p < 4; p++) { const v = (color >> p) & 1 ? 0xff : 0;
      for (let py = 0; py < g.ch; py++) { const a = p * 0x10000 + base(r, py); planes.fill(v, a, a + w); } } };
    const copyCell = (d, s) => { for (let p = 0; p < 4; p++) for (let py = 0; py < g.ch; py++) {
      const a = p * 0x10000 + base(s, py); planes.copyWithin(p * 0x10000 + base(d, py), a, a + w); } };
    if (lines <= 0 || lines >= height) { for (let r = top; r <= bottom; r++) fillCell(r); return; }
    if (up) {
      for (let r = top; r <= bottom - lines; r++) copyCell(r, r + lines);
      for (let r = bottom - lines + 1; r <= bottom; r++) fillCell(r);
    } else {
      for (let r = bottom; r >= top + lines; r--) copyCell(r, r - lines);
      for (let r = top; r < top + lines; r++) fillCell(r);
    }
  }

  function teletype(ch, attr = bios.attr) {
    const cga = bios.mode === 4 || bios.mode === 5 || bios.mode === 6;
    const m13 = bios.mode === 0x13, pl = bios.planar && !!machine.vga;
    const pg = pl ? planarGeom() : null, rows = pl ? pg.rows : ROWS;
    const cols = m13 ? 40 : cga ? (bios.mode === 6 ? 80 : 40) : pl ? pg.cols : COLS;
    let col = getCol(), row = getRow();
    if (ch === 0x0d) col = 0;
    else if (ch === 0x0a) row++;
    else if (ch === 0x08) { if (col > 0) col--; }
    else if (ch === 0x07) { /* bell */ }
    else if (ch === 0x09) { col = (col + 8) & ~7; }
    else {
      if (m13) drawGlyph13(ch, col, row, attr);
      else if (cga) drawGlyphCGA(ch, col, row, attr);
      else if (pl) drawGlyphPlanar(ch, col, row, attr);
      else mem.w16(VRAM + (row * COLS + col) * 2, (ch & 0xff) | (attr << 8));
      col++;
    }
    if (col >= cols) { col = 0; row++; }
    if (row >= rows) {
      if (m13) scrollGfx13(); else if (cga) scrollGfxCGA();
      else if (pl) scrollWindowPlanar(true, 1, 0, 0, 0, rows - 1, cols - 1);
      else scroll(attr);
      row = rows - 1;
    }
    setCur(col, row);
  }
  bios.teletype = teletype;
  bios.writeString = (s, attr) => { for (let i = 0; i < s.length; i++) teletype(typeof s === 'string' ? s.charCodeAt(i) : s[i], attr); };
  bios.resetPalette = () => defaultPalette(bios.dac);

  // ---- INT 10h: video ----
  machine.hookInterrupt(0x10, (cpu) => {
    const ah = cpu.ah;
    // The current mode is the BDA's byte, as SeaVGABIOS reads it on every call — not a copy kept here.
    // Windows 9x's IO.SYS paints its logo in 256 colours and then writes 03h to 0040:0049 so that DOS
    // output goes to the (hidden) text buffer; we kept drawing it as mode 13h glyphs over the logo.
    // Only the BIOS's notion follows; the card, programmed by the guest, is left exactly as it is.
    const bdaMode = mem.u8[BDA + 0x49];
    if (ah !== 0x00 && !machine.vbe && bdaMode !== bios.mode && (bdaMode <= 7 || MODE_INFO[bdaMode] || PLANAR_MODES.has(bdaMode))) {
      bios.mode = bdaMode; bios.planar = PLANAR_MODES.has(bdaMode) && !!machine.vga;
    }
    switch (ah) {
      case 0x00: {                              // set video mode
        machine.vbe = null;                     // a plain BIOS mode set leaves any VBE mode
        // Bit 7 of the CALLER's AL means "keep the screen".
        const keepScreen = (cpu.al & 0x80) !== 0;
        bios.mode = cpu.al & 0x7f;
        bios.gfxFont = 0;                       // a mode set goes back to the ROM font (AX=1121h undone)
        mem.w8(BDA + 0x49, bios.mode);
        mem.w16(BDA + 0x63, bios.mode === 7 ? 0x03b4 : 0x03d4);  // CRTC base (mono mode 7 vs colour)
        // EGA/VGA 16-colour graphics modes are planar (A000 via the Sequencer/Graphics
        // Controller); the flag routes A000 writes through the plane logic (see vga.js).
        const planar = PLANAR_MODES.has(bios.mode);
        // A mode set reloads the DAC. In a planar EGA mode the DAC holds the 64 EGA colours and the
        // 16 attribute-controller palette registers get their EGA defaults; a pixel index then maps
        // index -> palette-register -> DAC. This reproduces the default 16 exactly, but lets a game
        // repaint the palette via INT 10h AH=10h AL=00/02 (Prehistorik does — without it the 16
        // registers stayed identity and its art rendered in garish default colours).
        const mi = MODE_INFO[bios.mode];
        if (mi) {
          loadModeDAC(bios.dac, mi.dac);
          mem.w16(BDA + 0x4a, mi.cols);          // text columns: mode 13h is 40, not 80
          // Rows-1 and character height, as SeaBIOS and DOSBox-X both leave them (tools/int10gfx.asm
          // T9): 25 rows everywhere but 12h/11h (30) and 6Ah (37); 8-line cells in the 200-line modes.
          mem.w8(BDA + 0x84, mi.rows - 1); mem.w16(BDA + 0x85, mi.ch);
        } else if (planar && machine.vga) { egaPaletteDAC(bios.dac); machine.vga.palette.set(EGA_DEFAULT_PAL); }
        else defaultPalette(bios.dac);
        mem.setPlanar(planar); bios.planar = planar;
        if (machine.vga) machine.vga.setMode(bios.mode, planar);
        // AFTER setMode, which resets the sixteen registers to the identity: the BIOS's own defaults
        // are what a program inherits, and for every text and 16-colour mode register 6 is 0x14 —
        // brown rather than dark yellow — which is the one every EGA palette table is remembered for.
        if (mi && machine.vga) machine.vga.palette.set(mi.pal);
        if (!planar && (bios.mode <= 3 || bios.mode === 7)) setCursorShape(0x06, 0x07);   // SeaVGABIOS: 0607h in text modes
        if (!keepScreen) {
          if (bios.mode === 0x13) for (let i = 0; i < 320 * 200; i++) mem.w8(0xa0000 + i, 0);
          else if (planar) { if (machine.vga) machine.vga.clear(); }
          // CGA graphics: the 16 KB at B800 are PIXELS, cleared to zero. clearScreen() writes TEXT
          // blanks (20h, 07h) there, which a 2-bpp mode shows as stripes — v86's bootlogo.img, whose
          // top half was striped cyan where QEMU's is black.
          else if (bios.mode >= 4 && bios.mode <= 6) { for (let i = 0; i < 0x4000; i++) mem.w8(VRAM + i, 0); setCur(0, 0); }
          else clearScreen(0x07);
        }
        if (bios.onModeChange) bios.onModeChange(bios.mode);
        // UNDER A V86 MONITOR THAT TRAPS THE VGA PORTS the register load must be OUT instructions it
        // can see. Windows 95's VDD keeps a virtual copy of the card built from the writes it traps;
        // our mode set wrote vga.crtc from JS, so the VDD's copy kept CRTC 09h = 0 after INT 10h mode 3,
        // its Device_Init check read that as "not a text mode", never set its VGA-is-sane flag, and it
        // trapped the system VM's DAC for ever — every colour of the desktop came from the default
        // palette. The state above is applied as before; the ROM routine then replays it as a VGA
        // BIOS does (misc, sequencer, CRTC, graphics controller, attribute controller).
        if (machine._inBiosCallback === 0x10 && machine.vga && cpu.ioDenied(0x3d4, 1)) {
          const m = bios.mode, v = machine.vga, text = m <= 3 || m === 7, t = machine.modeOutTable;
          const MISC = { 0x07: 0xa6, 0x13: 0x63, 0x12: 0xe3, 0x11: 0xe3, 0x10: 0xa3, 0x0d: 0x63, 0x0e: 0x63, 0x04: 0x63, 0x05: 0x63, 0x06: 0x63 };
          const seq = text ? [3, 0, 3, 0, 2] : m === 0x13 ? [3, 1, 0x0f, 0, 0x0e] : planar ? [3, m === 0x0d ? 9 : 1, 0x0f, 0, 6]
            : m === 6 ? [3, 1, 1, 0, 6] : [3, 9, 3, 0, 2];
          const atc = [...v.palette, text ? (m === 7 ? 0x0e : 0x0c) : m === 0x13 ? 0x41 : 0x01, 0, 0x0f, text ? 0x08 : 0, 0];
          const bytesOut = [MISC[m] ?? 0x67, ...seq, ...v.crtc.slice(0, 25), ...v.gc.slice(0, 9), ...atc];
          bytesOut.forEach((x, i) => { mem.u8[0xf0000 + t + i] = x & 0xff; });
          cpu.setSeg(CS, 0xf000); cpu.eip = machine.modeOutRom;
          machine.transferred = true;                                   // biosCallback: the routine IRETs
        }
        break;
      }
      case 0x01: {                               // set cursor shape; CH bit 5 hides it
        // The requested type lives in the BDA (0460h end, 0461h start, RBIL MEMORY.LST) — where a
        // program reads it back and where the Cirrus ROM, run as INT 10h, puts it.
        setCursorShape((cpu.cx >> 8) & 0xff, cpu.cx & 0xff);
        break;
      }
      case 0x02: setCur(cpu.dx & 0xff, (cpu.dx >> 8) & 0xff); break; // set cursor pos
      // get cursor position + shape: the shape as it was ASKED for, from the BDA (0461h start, 0460h
      // end), not as scaled for the CRTC's 16-line cells. tools/curshape.asm after AH=01h CX=0607h in
      // mode 3: QEMU and DOSBox-X both answer 0607h (their CRTC holds 0E0Fh and 0D0Eh); this answered 0E0Fh.
      case 0x03: cpu.dx = (getRow() << 8) | getCol();
        cpu.cx = mem.r16(0x460);
        break;
      case 0x05: {                               // set active display page
        const page = cpu.al & 0xff;
        mem.w8(BDA + 0x62, page);                    // a byte: 0463h after it is the CRTC's port
        // Recording the page number is only half of it: the BIOS also moves the CRTC display start,
        // and THAT is the page flip. Without it a game that draws to the hidden page and flips shows
        // page 0 for ever, so the screen is a blend of two frames — Baby Jo alternates 0 and 1
        // through this call 1375 times each, and its menu character came out with the head from one
        // frame above the body from another. Planar modes only: there the CRTC start counts bytes
        // per plane, which is what the page size is measured in. Text pages count characters and
        // have no reference here, so they are left alone.
        const md = mem.r8(0x449);
        const size = md === 0x0d ? 0x2000 : md === 0x0e ? 0x4000 : (md === 0x0f || md === 0x10) ? 0x8000 : 0;
        if (size && mem.planar && machine.vga) {
          const start = (page * size) & 0xffff;
          mem.w16(BDA + 0x4e, start);
          machine.vga.crtc[0x0c] = (start >> 8) & 0xff;
          machine.vga.crtc[0x0d] = start & 0xff;
        }
        break;
      }
      case 0x06: case 0x07: {                    // AH=06 scroll up / AH=07 scroll down, in a window
        const lines = cpu.al, bh = (cpu.bx >> 8) & 0xff;
        const top = (cpu.cx >> 8) & 0xff, left = cpu.cx & 0xff;
        const bottom = (cpu.dx >> 8) & 0xff, right = cpu.dx & 0xff;
        scrollWindow(ah === 0x06, lines, bh, top, left, bottom, right);
        break;
      }
      case 0x08: cpu.ax = mem.r16(VRAM + (getRow() * COLS + getCol()) * 2); break; // read char/attr
      // In a graphics mode these repeat the glyph across the row instead of writing text words into
      // a buffer the mode does not display — the same defect the teletype path had.
      case 0x09: case 0x0a: {                    // write char (+attr for 09), no cursor advance
        const c = cpu.al, at = cpu.bx & 0xff, n = cpu.cx & 0xffff, row = getRow(), col = getCol();
        if (bios.mode === 0x13) { for (let i = 0; i < n && col + i < 40; i++) drawGlyph13(c, col + i, row, at); }
        else if (bios.mode >= 4 && bios.mode <= 6) { for (let i = 0; i < n; i++) drawGlyphCGA(c, col + i, row, at); }
        else if (bios.planar && machine.vga) { for (let i = 0; i < n; i++) drawGlyphPlanar(c, col + i, row, ah === 0x09 ? at : bios.attr); }
        else {
          const off = row * COLS + col;
          for (let i = 0; i < n; i++) {
            if (ah === 0x09) mem.w16(VRAM + (off + i) * 2, c | (at << 8));
            else mem.w8(VRAM + (off + i) * 2, c);
          }
        }
        if (ah === 0x09) bios.attr = at;
        break;
      }
      case 0x0b: {                               // set CGA palette (BH=1) / background+border (BH=0)
        // On a VGA these are attribute-controller writes, and the 320x200 modes are coloured through
        // those registers and the DAC like every other mode (SeaVGABIOS stdvga_set_border_color /
        // stdvga_set_palette): background -> register 0 with bit 3 moved to 10h, intensity -> bit 4
        // of registers 1-3, palette select -> bit 0 of registers 1-3.
        // Only in 320x200x4, where registers 0-3 ARE the four colours; elsewhere as before.
        const bh = (cpu.bx >> 8) & 0xff, bl = cpu.bx & 0xff, cga4 = bios.mode === 4 || bios.mode === 5;
        if (bh === 0) {
          bios.cga.color = (bios.cga.color & 0x20) | (bl & 0x1f);                   // background/border
          if (cga4) cgaToAttr(bl & 0x0f, bl & 0x10, -1);
          else if (machine.vga) machine.vga.palette[0] = bl & 0x3f;   // a VGA puts it in attribute reg 0 too
        } else {
          bios.cga.color = (bios.cga.color & ~0x20) | ((bl & 1) << 5);          // palette select
          if (cga4) cgaToAttr(-1, -1, bl & 1);
        }
        break;
      }
      case 0x0e:                                 // teletype (BL = foreground colour in graphics modes)
        teletype(cpu.al, ((bios.mode >= 4 && bios.mode <= 6) || bios.mode === 0x13 || bios.planar) ? (cpu.bx & 0xff) : bios.attr);
        break;
      case 0x0f: cpu.ax = ((mem.r16(BDA + 0x4a) & 0xff) << 8) | bios.mode;   // AH = columns, and mode 13h has 40
        cpu.bx = (mem.r16(BDA + 0x62) << 8) & 0xff00; break; // get mode
      case 0x10:                                 // palette / DAC
        if (cpu.al === 0x00) {                   // set one attribute-controller palette register
          if ((cpu.bx & 0xff) === 0x11) bios.overscan = (cpu.bx >> 8) & 0xff;
          else if (machine.vga) machine.vga.palette[cpu.bx & 0x0f] = (cpu.bx >> 8) & 0x3f; // BL=reg, BH=value
        } else if (cpu.al === 0x01) {            // set overscan (border) register
          bios.overscan = (cpu.bx >> 8) & 0xff;
        } else if (cpu.al === 0x07) {            // READ one palette register: BL=reg (11h = overscan) -> BH
          // GentleOS reads registers 0 and 3 to find which DAC entries its background and ink go
          // through, then reprograms those two with AX=1010h. Unanswered, BH stayed 0 for both and
          // both colours went to DAC 0: a green background instead of black with green ink.
          const reg = cpu.bx & 0xff;
          const v = reg === 0x11 ? bios.overscan : (machine.vga && reg < 16 ? machine.vga.palette[reg] : 0);
          cpu.bx = (cpu.bx & 0x00ff) | ((v & 0xff) << 8);
        } else if (cpu.al === 0x08) {            // read overscan -> BH
          cpu.bx = (cpu.bx & 0x00ff) | ((bios.overscan & 0xff) << 8);
        } else if (cpu.al === 0x09) {            // read all 16 palette registers + overscan -> ES:DX
          let p = cpu.base[0] + (cpu.dx & 0xffff);
          for (let i = 0; i < 16; i++) mem.w8(p++, machine.vga ? machine.vga.palette[i] & 0x3f : i);
          mem.w8(p, bios.overscan & 0xff);
        } else if (cpu.al === 0x15) {            // read one DAC register: BL -> DH red, CH green, CL blue
          const reg = cpu.bx & 0xff;
          cpu.dx = (cpu.dx & 0x00ff) | ((bios.dac[reg * 3] & 0x3f) << 8);
          cpu.cx = ((bios.dac[reg * 3 + 1] & 0x3f) << 8) | (bios.dac[reg * 3 + 2] & 0x3f);
        } else if (cpu.al === 0x02) {            // set all 16 palette registers + overscan (ES:DX -> 17 bytes)
          if (machine.vga) { let p = cpu.base[0] + (cpu.dx & 0xffff); for (let i = 0; i < 16; i++) machine.vga.palette[i] = mem.r8(p++) & 0x3f; }
        } else if (cpu.al === 0x10) {            // set one DAC register
          const reg = cpu.bx & 0xff;
          bios.dac[reg * 3] = (cpu.dx >> 8) & 0x3f;     // DH = red
          bios.dac[reg * 3 + 1] = (cpu.cx >> 8) & 0x3f; // CH = green
          bios.dac[reg * 3 + 2] = cpu.cx & 0x3f;        // CL = blue
        } else if (cpu.al === 0x03) {            // toggle blink vs bright-background (BL bit 0)
          bios.blink = (cpu.bx & 1) !== 0;
          if (machine.vga) machine.vga.atc[0] = (machine.vga.atc[0] & ~0x08) | (bios.blink ? 0x08 : 0);   // AC mode control bit 3
        } else if (cpu.al === 0x17) {            // GET block of DAC registers (mirror of AL=12h)
          const start = cpu.bx & 0xff, count = cpu.cx & 0xffff;   // BL, not BX — see AL=12h below
          let p = cpu.base[0] + (cpu.dx & 0xffff); // ES:DX
          for (let i = 0; i < count; i++) {
            mem.w8(p++, bios.dac[(start + i) * 3] & 0x3f);
            mem.w8(p++, bios.dac[(start + i) * 3 + 1] & 0x3f);
            mem.w8(p++, bios.dac[(start + i) * 3 + 2] & 0x3f);
          }
        } else if (cpu.al === 0x12) {            // set block of DAC registers
          // The starting register is **BL**, not BX. A real BIOS loads it into port 0x3C8, which is
          // eight bits wide, so anything above 255 truncates — and callers rely on that. mesha enters
          // this call with BX = 0x100 left over from its unpacker (`push si / pop bx`, si = 0x100 at
          // .COM entry) and never sets it, because BL is already 0. Reading BX put `start` at 256,
          // every write landed past the 768-byte DAC array and was silently dropped by the typed
          // array, so its whole palette upload did nothing: the demo then rendered against the
          // default VGA DAC. Right geometry, wrong colours everywhere (docs/notes/2026-09-05-mesha.md).
          const start = cpu.bx & 0xff, count = cpu.cx & 0xffff;
          let p = cpu.base[0] + (cpu.dx & 0xffff); // ES:DX
          for (let i = 0; i < count; i++) {
            bios.dac[(start + i) * 3] = mem.r8(p++) & 0x3f;
            bios.dac[(start + i) * 3 + 1] = mem.r8(p++) & 0x3f;
            bios.dac[(start + i) * 3 + 2] = mem.r8(p++) & 0x3f;
          }
        }
        break;
      case 0x11:                                 // character-generator / font routines (EGA/VGA only)
        // Graphics-mode fonts (RBIL INT 10h/1120h-1124h). 1121h takes the program's font at ES:BP,
        // CX bytes a character; 1122h/1123h/1124h the ROM 8x14/8x8/8x16. BL gives the rows: 1 = 14,
        // 2 = 25, 3 = 43, 0 = DL. They were no-ops; QEMU/SeaBIOS, DOSBox-X and the vendor Cirrus ROM
        // all agree on what they leave in the BDA (tools/int10gfx.asm T11). stillalive-os calls 1124h.
        if (cpu.al >= 0x21 && cpu.al <= 0x24) {
          const bl = cpu.bx & 0xff, rows = bl === 1 ? 14 : bl === 2 ? 25 : bl === 3 ? 43 : (cpu.dx & 0xff);
          let h, seg = 0xf000, off;
          if (cpu.al === 0x21) { h = cpu.cx & 0xff; seg = cpu.seg[0]; off = cpu.bp & 0xffff; bios.gfxFont = (cpu.base[0] + off) >>> 0; }
          else { h = cpu.al === 0x22 ? 14 : cpu.al === 0x23 ? 8 : 16; off = stageFont(h); bios.gfxFont = 0; }
          machine.setVector(0x43, seg, off);
          mem.w8(BDA + 0x84, (rows - 1) & 0xff); mem.w16(BDA + 0x85, h);
        } else if (cpu.al === 0x20) {            // INT 1Fh = ES:BP (upper half of the 8x8 CGA font)
          machine.setVector(0x1f, cpu.seg[0], cpu.bp & 0xffff);
        }
        if (cpu.al === 0x30) {                   // get font information — games probe this to detect EGA/VGA
          const bh = (cpu.bx >> 8) & 0xff;       // which font: 2/5=8×14, 6/7=8×16, else 8×8 (0/4 = 2nd half)
          let src, pts, half = 0;
          if (bh === 2 || bh === 5) { src = machine.font8x14; pts = 14; }
          else if (bh === 6 || bh === 7) { src = machine.font; pts = 16; }
          else { src = machine.font8x8; pts = 8; if (bh === 0 || bh === 4) half = 128 * 8; }
          const seg = 0xf000, off = stageFont(pts);
          cpu.setSeg(0, machine.clientSeg ? machine.clientSeg(seg) : seg); cpu.bp = (off + half) & 0xffff;   // ES:BP → font table
          // CX and DL describe the CURRENT screen font, not the one BH asked for: all three references
          // answer the BDA's character height and rows-1 (T11) — CX was the requested font's height.
          cpu.cx = mem.r16(BDA + 0x85) || pts;
          cpu.dx = (cpu.dx & 0xff00) | (mem.r8(BDA + 0x84) || (ROWS - 1));
        }
        break;
      case 0x12:                                 // alternate select / EGA info
        if ((cpu.bx & 0xff) === 0x10) { cpu.bx = 0x0003; cpu.cx = 0x0009; }  // EGA info: BH=0 colour, BL=3 (256K), CX=0x0009 feature bits + switches (what the ROM answers)
        else cpu.ax = (cpu.ax & 0xff00) | 0x12;                              // ack other subfunctions (scan lines, palette, etc.)
        break;
      case 0x13: {                               // write string
        // AL bit 1: the string interleaves char/attribute pairs; CLEAR, it is characters only and
        // the attribute is BL (RBIL) — not the current attribute, which is what this used: v86's
        // hello-v86.img writes "copy.sh/v86" with BL=0Fh, white under QEMU, grey (7) here.
        // AL bit 0: move the cursor past the string; CLEAR, the cursor stays where it was.
        const len = cpu.cx & 0xffff, withAttr = cpu.al & 2, bl = cpu.bx & 0xff;
        const row0 = getRow(), col0 = getCol();
        let p = cpu.base[0] + (cpu.bp & 0xffff); // ES:BP
        setCur(cpu.dx & 0xff, (cpu.dx >> 8) & 0xff);
        for (let i = 0; i < len; i++) {
          const c = mem.r8(p++); const at = withAttr ? mem.r8(p++) : bl;
          teletype(c, at);
        }
        if (!(cpu.al & 1)) setCur(col0, row0);
        break;
      }
      // Get display combination code. Only AL carries the answer (1Ah = the call exists) and AH comes
      // back ZERO — measured against dosbox-x with tools/dcc.asm, which returns AX=001A. Preserving
      // the caller's AH gave AX=1A1A, since the caller necessarily set AH=1Ah to make the call; a
      // program comparing the whole of AX rather than AL saw an answer no BIOS gives.
      case 0x1a: cpu.ax = 0x001a; cpu.bx = 0x0008; break;   // BL=08h = VGA colour, BH=0 = no second display
      // ---- VESA VBE ----------------------------------------------------------------------------
      case 0x4f: {
        const es = (cpu.base[0] + (cpu.di & 0xffff)) >>> 0;    // base[0] = ES; ES:DI is the buffer
        const findMode = (n) => VBE_MODES.find((m) => m[0] === (n & 0x1ff));
        switch (cpu.al) {
          case 0x00: {                                          // VbeInfoBlock
            for (let i = 0; i < 256; i++) mem.w8(es + i, 0);
            for (let i = 0; i < 4; i++) mem.w8(es + i, 'VESA'.charCodeAt(i));
            mem.w16(es + 4, 0x0200);                             // VBE 2.0 — required for PhysBasePtr
            mem.w16(es + 6, VBE_OEM_OFF); mem.w16(es + 8, VBE_SEG);
            mem.w32(es + 10, 0x00000001);                        // capabilities: DAC is switchable
            mem.w16(es + 14, VBE_MODES_OFF); mem.w16(es + 16, VBE_SEG);
            mem.w16(es + 18, VBE_ROOM ? VBE_FB_BYTES >> 16 : 0);   // video memory, in 64 KB blocks
            cpu.ax = 0x004f; break;
          }
          case 0x01: {                                          // ModeInfoBlock for CX
            const m = findMode(cpu.cx);
            if (!m) { cpu.ax = 0x014f; break; }
            const [, w, h, bpp] = m, pitch = w * (bpp >> 3);
            for (let i = 0; i < 256; i++) mem.w8(es + i, 0);
            // bit0 supported, bit1 extra info, bit3 colour, bit4 graphics, bit7 linear framebuffer
            mem.w16(es + 0, 0x009b);
            mem.w8(es + 2, 0x07); mem.w8(es + 3, 0x00);          // window A readable/writable, no window B
            mem.w16(es + 4, 64); mem.w16(es + 6, 64);            // granularity / size, in KB
            mem.w16(es + 8, 0xa000);                             // window A at A000
            mem.w16(es + 16, pitch);
            mem.w16(es + 18, w); mem.w16(es + 20, h);
            mem.w8(es + 22, 8); mem.w8(es + 23, 16);
            mem.w8(es + 24, 1); mem.w8(es + 25, bpp);            // one plane, packed
            mem.w8(es + 26, 1); mem.w8(es + 27, bpp === 8 ? 4 : 6);   // 4 = packed pixel, 6 = direct colour
            mem.w8(es + 29, 0);
            if (bpp === 16) { mem.w8(es + 31, 5); mem.w8(es + 32, 11); mem.w8(es + 33, 6); mem.w8(es + 34, 5); mem.w8(es + 35, 5); mem.w8(es + 36, 0); }
            if (bpp === 24 || bpp === 32) {
              mem.w8(es + 31, 8); mem.w8(es + 32, 16); mem.w8(es + 33, 8); mem.w8(es + 34, 8);
              mem.w8(es + 35, 8); mem.w8(es + 36, 0);
              if (bpp === 32) { mem.w8(es + 37, 8); mem.w8(es + 38, 24); }   // the reserved byte: 24 bpp has none
            }
            mem.w32(es + 40, VBE_FB_LIN);                        // PhysBasePtr (VBE 2.0)
            cpu.ax = 0x004f; break;
          }
          case 0x02: {                                          // set mode (BX; bit 14 = linear)
            // A STANDARD VGA mode number (below 100h) is a VBE mode too (VBE 2.0 §4.5): set it as
            // AH=00h would, BX bit 15 ("don't clear") becoming AL bit 7, and answer 004Fh — as
            // SeaVGABIOS does. Windows NT 3.51's video miniport resets the display with 4F02h BX=0003h
            // through VideoPortInt10; failing it (014Fh) left NT idling in text mode after its banner.
            if ((cpu.bx & 0x1ff) < 0x100) {
              const bx = cpu.bx & 0xffff;
              cpu.ax = (bx & 0x7f) | ((bx & 0x8000) ? 0x80 : 0);
              machine.intHandlers[0x10](cpu, machine);
              cpu.ax = 0x004f; break;
            }
            const m = findMode(cpu.bx);
            if (!m) { cpu.ax = 0x014f; break; }
            machine.setVbeMode(m, !!(cpu.bx & 0x4000));
            cpu.ax = 0x004f; break;
          }
          case 0x05: {                                          // window control (BH=0 set, 1 get)
            if (!machine.vbe) { cpu.ax = 0x014f; break; }
            if ((cpu.bx >> 8) & 0xff) cpu.dx = machine.vbe.bank;
            else machine.vbeWindow(cpu.dx & 0xffff);
            cpu.ax = 0x004f; break;
          }
          // 4F03h: the current mode — a standard VGA mode number when no VBE mode is set, as SeaVGABIOS
          // (QEMU) and DOSBox-X both answer (tools/vbecur.asm: 0003h in text mode). It answered 0, and
          // GRUB 2 asked 4F01h for mode 0 and stopped with "can't get mode info" (HelenOS).
          case 0x03:
            cpu.bx = machine.vbe ? (machine.vbe.number | (machine.vbe.linear ? 0x4000 : 0)) : mem.u8[BDA + 0x49];
            cpu.ax = 0x004f; break;
          // 4F06h: the logical scan line, BL=0 set in pixels (CX), 1 get, 2 set in bytes; each answers
          // BX bytes, CX pixels, DX the lines video memory holds at that width. 4F07h: the display
          // start, BL=0/80h set (CX first pixel, DX first line), 1 get. tools/vbescan.asm: QEMU and
          // DOSBox-X agree on all of these, and differ on BL=3 (the maximum; QEMU fails it, as here).
          // Allegro sets a 1024-pixel line in mode 101h before it draws (Kraptor); failing the call,
          // MIRAGE showed 640-byte rows of what was drawn 1024 bytes apart.
          case 0x06: {
            const v = machine.vbe, bl = cpu.bx & 0xff, B = v ? Math.max(1, v.bpp >> 3) : 1;
            if (!v || bl > 2) { cpu.ax = 0x014f; break; }
            if (bl !== 1) {
              const bytes = bl === 0 ? (cpu.cx & 0xffff) * B : (cpu.cx & 0xffff);
              const pitch = Math.ceil(bytes / B) * B;
              if (pitch < v.width * B || pitch * v.height > (machine.vbeFbBytes || VBE_FB_BYTES)) { cpu.ax = 0x024f; break; }
              v.pitch = pitch;
              v.base = (v.fbBase + v.startY * v.pitch + v.startX * B) >>> 0;
            }
            cpu.bx = v.pitch; cpu.cx = v.pitch / B;
            cpu.dx = Math.min(0xffff, Math.floor((machine.vbeFbBytes || VBE_FB_BYTES) / v.pitch));
            cpu.ax = 0x004f; break;
          }
          case 0x07: {
            const v = machine.vbe, bl = cpu.bx & 0xff;
            if (!v || (bl !== 0 && bl !== 1 && bl !== 0x80)) { cpu.ax = 0x014f; break; }
            if (bl === 1) { cpu.bx &= 0x00ff; cpu.cx = v.startX; cpu.dx = v.startY; cpu.ax = 0x004f; break; }
            v.startX = cpu.cx & 0xffff; v.startY = cpu.dx & 0xffff;
            v.base = (v.fbBase + v.startY * v.pitch + v.startX * Math.max(1, v.bpp >> 3)) >>> 0;
            cpu.ax = 0x004f; break;
          }
          // 4F09h: load/read the primary palette, CX entries from DX, at ES:DI in the VBE format —
          // four bytes per entry, BLUE, green, red, padding, at the DAC's 6 bits. BL=00h set, 80h set
          // during retrace (the same here), 01h get; the secondary palette (02h/03h) does not exist.
          // Missing, it failed with 014Fh where SeaVGABIOS answers — the tools/vbeprobe.asm diff.
          case 0x09: {
            const bl = cpu.bx & 0xff, n = cpu.cx & 0xffff, first = cpu.dx & 0xffff;
            if ((bl !== 0x00 && bl !== 0x80 && bl !== 0x01) || first + n > 256) { cpu.ax = 0x014f; break; }
            for (let i = 0; i < n; i++) {
              const e = es + i * 4, d = (first + i) * 3;
              if (bl === 0x01) { mem.w8(e, bios.dac[d + 2]); mem.w8(e + 1, bios.dac[d + 1]); mem.w8(e + 2, bios.dac[d]); mem.w8(e + 3, 0); }
              else { bios.dac[d] = mem.r8(e + 2) & 0x3f; bios.dac[d + 1] = mem.r8(e + 1) & 0x3f; bios.dac[d + 2] = mem.r8(e) & 0x3f; }
            }
            cpu.ax = 0x004f; break;
          }
          // 4F08h: the DAC's width. Get (BL=1) is answered BH=6 by the real Cirrus GD5446 BIOS,
          // DOSBox-X and SeaVGABIOS alike (tools/vbefull.asm); a set (BL=0) cannot widen this DAC and
          // answers the width it keeps, as VBE says a set returns the width in effect.
          case 0x08:
            if ((cpu.bx & 0xff) > 1) { cpu.ax = 0x014f; break; }
            cpu.bx = (cpu.bx & 0x00ff) | 0x0600; cpu.ax = 0x004f; break;
          // A function VBE defines but this BIOS does not do: AH=01 failed, AL=4F "supported" — as the
          // real Cirrus BIOS answers 4F10h. A number VBE does not define at all (4FFFh, 4F0Ch...): AL is
          // NOT 4Fh — the Cirrus BIOS leaves AX as it was, DOSBox-X and SeaVGABIOS return other AXs
          // with AL != 4Fh; all three agree that it is not a supported function. MIRAGE said 014Fh.
          default:
            if (cpu.al <= 0x0b || cpu.al === 0x10 || cpu.al === 0x15) cpu.ax = 0x014f;
        }
        break;
      }
      case 0x1c: {                               // save/restore video state — VGA-only, so games use it to probe VGA
        // AL=00 return buffer size (BX = 64-byte blocks for the states requested in CX); AL=01 save, AL=02 restore.
        // We present as VGA: acknowledge with AL=1Ch. Secret Agent keys "is this VGA?" on CMP AL,1Ch — without it,
        // it falls through to the BL=32h probe, misdetects MCGA, and refuses to run ("requires an EGA or VGA Adapter").
        const sub = cpu.al;
        cpu.ax = (cpu.ax & 0xff00) | 0x1c;       // AL = 1Ch = function supported
        if (sub === 0x00) cpu.bx = 0x0003;       // report a few 64-byte blocks; save (01) / restore (02) are no-ops
        break;
      }
      // AH=0Ch/0Dh write/read pixel. Absent until now and swallowed by `default`, so a program that
      // plots through the BIOS drew *nothing*, with no error — a whole blank screen and no clue.
      // Mode 13h is the flat A000 byte array; planar EGA/VGA goes through the plane pipeline (the
      // Graphics Controller's bit mask selects the pixel); CGA 4/5/6 is the interleaved B800 bitmap.
      case 0x0c: case 0x0d: {
        const x = cpu.cx & 0xffff, y = cpu.dx & 0xffff, read = ah === 0x0d;
        const m = bios.mode;
        if (m === 0x13) {
          const a = 0xa0000 + y * 320 + x;
          if (x >= 320 || y >= 200) break;
          if (read) cpu.al = mem.r8(a); else mem.w8(a, cpu.al);
        } else if (m === 4 || m === 5 || m === 6) {
          const wide = m === 6, bpp = wide ? 1 : 2, perByte = wide ? 8 : 4;
          if (x >= (wide ? 640 : 320) || y >= 200) break;
          const off = VRAM + ((y & 1) ? 0x2000 : 0) + (y >> 1) * 80 + ((x / perByte) | 0);
          const sh = (perByte - 1 - (x % perByte)) * bpp, msk = ((1 << bpp) - 1) << sh;
          if (read) cpu.al = (mem.r8(off) & msk) >> sh;
          else mem.w8(off, (mem.r8(off) & ~msk) | ((cpu.al & ((1 << bpp) - 1)) << sh));
        } else if (machine.vga && mem.planar) {
          const vga = machine.vga, stride = vga.rowBytes(), off = (y * stride + (x >> 3)) & 0xffff;
          const bit = 0x80 >> (x & 7);
          if (read) {                            // assemble the 4 plane bits for this pixel
            vga.readByte(off);                   // loads the latches
            let v = 0; for (let p = 0; p < 4; p++) if (vga.planes[p * 0x10000 + off] & bit) v |= 1 << p;
            cpu.al = v;
          } else {
            const savedMask = vga.gc[8], savedMode = vga.gc[5], savedSR = vga.gc[0], savedESR = vga.gc[1];
            vga.gc[8] = bit; vga.gc[5] = (vga.gc[5] & ~3) | 0; vga.gc[0] = cpu.al & 0x0f; vga.gc[1] = 0x0f;
            vga.readByte(off);                   // latch, so untouched bits survive the read-modify-write
            vga.writeByte(off, 0);
            vga.gc[8] = savedMask; vga.gc[5] = savedMode; vga.gc[0] = savedSR; vga.gc[1] = savedESR;
          }
        }
        break;
      }
      default: break;
    }
  });

  // ---- INT 16h: keyboard ----
  machine.hookInterrupt(0x16, (cpu) => {
    const ah = cpu.ah;
    // keyWaited: the program has asked for a key and found none -- it is ready for what an image types (entry.keys).
    if (ah === 0x00 || ah === 0x10) {
      if (machine.keyQueue.length === 0) { machine.keyWaited = true; machine.block(2); return; }
      const k = machine.keyQueue.shift();
      cpu.ax = ((k.scan & 0xff) << 8) | (k.ascii & 0xff);
    } else if (ah === 0x01 || ah === 0x11) {
      if (machine.keyQueue.length === 0) { cpu.flags |= ZF; machine.keyWaited = true; }
      else { cpu.flags &= ~ZF; const k = machine.keyQueue[0]; cpu.ax = ((k.scan & 0xff) << 8) | (k.ascii & 0xff); }
    } else if (ah === 0x02 || ah === 0x12) {
      // The shift flags (0040:0017); AH=12h adds the extended ones in AH (0040:0018, the right Ctrl and Alt at
      // 0040:0096). AH left as 12h read as "left Alt and Scroll Lock held": ISOLINUX 6 took it for a request
      // for its prompt and stopped at "boot:" (CachyOS, whose top-level config has no prompt and no timeout).
      const u8 = machine.mem.u8, b418 = u8[0x418];
      cpu.al = u8[0x417];
      if (ah === 0x12) cpu.ah = (b418 & 0x73) | ((b418 & 0x04) << 5) | (u8[0x496] & 0x0c);
    }
  });

  // ---- INT 1Ah: timer ----
  // INT 1Ah is installed with the clock it reads — see src/rtc.js.

  // ---- INT 15h: system services ----
  // Only the subfunctions the corpus actually asks for (tools/survey-gaps.mjs): AH=86h — 16384 calls
  // from `revitro` alone — and AH=88h, which ZONE66 asks once. Until AH=86h had a handler at all the
  // wait returned instantly: a demo that paces itself with it ran as fast as the host could go,
  // which is a very plausible reason revitro's animation sits at a different phase from DOSBox's.
  // Everything else still increments machine.unhandledInts[0x15] so the survey keeps seeing it.
  machine.hookInterrupt(0x15, (cpu) => {
    if (cpu.ah === 0xc2 && machine.ps2) return machine.ps2.int15(cpu);   // pointing device (src/ps2mouse.js)
    if (cpu.ah === 0xc0) {                     // get the system configuration table
      cpu.setSeg(ES, machine.clientSeg ? machine.clientSeg(VBE_SEG) : VBE_SEG); cpu.bx = CFG_TABLE_OFF;
      cpu.ah = 0; cpu.flags &= ~CF;
      return;
    }
    if (cpu.ah === 0x86) {                     // wait CX:DX microseconds
      const us = (((cpu.cx & 0xffff) * 65536) + (cpu.dx & 0xffff));
      // cpu.cycles IS the PIT clock: pitBase cycles per 18.2 Hz tick, i.e. 1.193182 MHz at the
      // default reload. We cannot block a JS handler, so time passes by advancing the virtual
      // clock — the run loop then delivers whatever PIT ticks came due, which is what the guest
      // was waiting for anyway.
      cpu.cycles += us * (machine.pitBase * 1.193182 / 65536);
      cpu.flags &= ~CF;                        // CF clear = the wait completed
      return;
    }
    if (cpu.ah === 0x24) {                     // A20 gate services (PS/2 BIOS)
      // An XMS driver asks 2403 which methods exist and 2402 for the current state before it picks
      // one; answering neither is why HimemX refused to install. Both mechanisms it can then use —
      // the 8042 above and port 0x92 — are real here, so report both as supported.
      if (cpu.al === 0x00) { bios.setA20(false); cpu.ah = 0; cpu.flags &= ~CF; return; }   // disable
      if (cpu.al === 0x01) { bios.setA20(true);  cpu.ah = 0; cpu.flags &= ~CF; return; }   // enable
      if (cpu.al === 0x02) { cpu.ax = machine.mem.a20 ? 1 : 0; cpu.flags &= ~CF; return; } // AL = state
      if (cpu.al === 0x03) { cpu.ax = 0; cpu.bx = 0x0003; cpu.flags &= ~CF; return; }      // BX: bit0 8042, bit1 port 92h
      machine.unhandledInts[0x15]++;
      cpu.flags |= CF; cpu.ah = 0x86;
      return;
    }
    // AH=87h — copy extended memory, the AT BIOS block move. ES:SI points at a six-descriptor GDT;
    // the SOURCE descriptor is at +10h, the DESTINATION at +18h, and CX counts WORDS (RBIL #00499).
    // The base is the 24-bit field plus, on a 386, byte 7. A real BIOS does the copy in protected
    // mode with A20 forced open; the effect is a physical memmove, and mem.move is exactly that —
    // absolute addresses, invalidating translated code it lands on, the path XMS AH=0Bh already uses.
    // It answered "function not supported" until now, and it is not optional: MS-DOS 6.22's HIMEM
    // and EMM386 both call it while sizing extended memory (v86's msdos622.img), where SeaBIOS
    // copies and reports AH=00.
    if (cpu.ah === 0x87) {
      const g = (cpu.base[ES] + (cpu.si & 0xffff)) >>> 0;
      const base = (d) => (mem.r16(g + d + 2) | (mem.r8(g + d + 4) << 16) | (mem.r8(g + d + 7) << 24)) >>> 0;
      const src = base(0x10), dst = base(0x18), len = (cpu.cx & 0xffff) * 2;
      if (src + len <= mem.size && dst + len <= mem.size) mem.move(dst, src, len);
      else {
        // Past the installed RAM a real bus reads FFh and drops the write; nothing faults.
        const tmp = new Uint8Array(len);
        for (let i = 0; i < len; i++) tmp[i] = src + i < mem.size ? mem.u8[src + i] : 0xff;
        for (let i = 0; i < len && dst + i < mem.size; i++) mem.u8[dst + i] = tmp[i];
      }
      cpu.ah = 0; cpu.flags &= ~CF; cpu.flags |= 0x40;          // AH=00, CF clear, ZF set: copied
      return;
    }
    // AX=E820 — the system address map, one 20-byte range per call (RBIL #00581): EDX='SMAP', EBX
    // the continuation (0 first, 0 back after the last), ES:DI the buffer. SeaBIOS answers it and we
    // did not, so KolibriOS fell back to probing memory by writing a pattern every MiB — which never
    // stops on a bus that aliases past the installed RAM. The VBE framebuffer is the card's memory,
    // not the OS's: reported reserved, or a kernel that trusts the map allocates pages on its own
    // screen. No EBDA is allocated (see the BDA setup), so conventional memory runs to A0000.
    if ((cpu.reg[0] >>> 0) === 0xe820 && (cpu.reg[2] >>> 0) === 0x534d4150) {
      const fb = machine.vbeFbBase >>> 0;
      const fbEnd = Math.min(mem.size, fb + (machine.vbeFbBytes || 2 * 1024 * 1024));
      // With ACPI (src/acpi.js) its tables take the top 64 KiB below that, reserved as SeaBIOS reserves them.
      const low = machine.acpi ? machine.acpi.base : Math.min(fb, RAM);
      const map = [[0, 0xa0000, 1], [0xf0000, 0x10000, 2], [0x100000, low - 0x100000, 1]];
      if (machine.acpi) map.push([low, Math.min(fb, RAM) - low, 2]);
      map.push([fb, fbEnd - fb, 2]);
      if (fbEnd < RAM) map.push([fbEnd, RAM - fbEnd, 1]);                     // RAM above the aligned framebuffer
      const i = cpu.reg[3] >>> 0;
      if (i >= map.length || (cpu.reg[1] >>> 0) < 20) { cpu.flags |= CF; cpu.ah = 0x86; return; }
      const d = (cpu.base[ES] + (cpu.di & 0xffff)) >>> 0, [b, len, type] = map[i];
      mem.w32(d, b); mem.w32(d + 4, 0); mem.w32(d + 8, len); mem.w32(d + 12, 0); mem.w32(d + 16, type);
      cpu.reg[0] = 0x534d4150; cpu.reg[1] = 20; cpu.reg[3] = i + 1 < map.length ? i + 1 : 0;
      cpu.flags &= ~CF;
      return;
    }
    // AX=E801 and AH=8Ah are the two ways past AH=88h's 64 MiB ceiling, and an XMS driver asks for
    // them before it falls back. HimemX asks E801 first; leaving it unanswered made it size its pool
    // from AH=88h alone.
    if ((cpu.ax & 0xffff) === 0xe801) {
      const kb = Math.max(0, (RAM - 0x100000) >> 10);
      const below16 = Math.min(kb, 0x3c00);                    // KB in 1..16 MiB, capped at 15 MiB
      const above16 = Math.max(0, (kb - 0x3c00)) >> 6;         // 64 KiB blocks above 16 MiB
      cpu.ax = below16; cpu.cx = below16;
      cpu.bx = above16; cpu.dx = above16;
      cpu.flags &= ~CF;
      return;
    }
    if (cpu.ah === 0x8a) {                     // extended memory size in KB, DX:AX
      const kb = Math.max(0, (RAM - 0x100000) >> 10);
      cpu.ax = kb & 0xffff; cpu.dx = (kb >>> 16) & 0xffff;
      cpu.flags &= ~CF;
      return;
    }
    if (cpu.ah === 0x88) {                     // extended memory size, KB above 1 MiB
      // An XMS driver OWNS extended memory and hooks this vector to report none, so nobody else
      // claims it behind its back. Measured, not assumed: `tools/xms15.asm` under dosbox-x with XMS
      // installed answers KB=0000 CF=0 — so reporting our real 15 MiB here would be the wrong answer
      // for the configuration we actually boot.
      // Report none only while OUR XMS driver is the one actually serving the guest — that is, while
      // INT 2Fh still points at our stub. A booted kernel installs its own multiplex handler over the
      // vector, which orphans our driver (docs/notes/2026-09-05-mesha.md); answering 0 there told the guest's real XMS
      // driver there was no extended memory, and HimemX refused to install with "Extended memory is
      // too small or not available" even after it had A20 open.
      // AND our DOS has to exist: without it (no machine.dos, the boot-sector case) our XMS driver
      // serves nobody — it is only reachable through our own services. A booted guest then loads ITS
      // OWN HIMEM, which probes extended memory BEFORE installing an INT 2Fh handler: the guard above
      // still saw f000 there and answered "no extended memory". FreeDOS declined with "Extended
      // memory is too small or not available" where QEMU and v86, on the SAME floppy, install HIMEM
      // and allocate the HMA.
      const oursLive = machine.dos && machine.xms && machine.getVector(0x2f).seg === 0xf000;
      cpu.ax = oursLive ? 0 : Math.min(0xffff, (RAM - 0x100000) >> 10);
      cpu.flags &= ~CF;
      return;
    }
    machine.unhandledInts[0x15]++;
    cpu.flags |= CF; cpu.ah = 0x86;            // AH=86h + CF = "function not supported"
  });

  // ---- INT 08h: the BIOS timer handler ----
  // A game that hooks INT 8 very often does its work and then chains to the ORIGINAL vector,
  // expecting the BIOS handler to finish the job — which on real hardware ends with
  // `mov al,20h; out 20h,al`. Our f000:08 was a bare IRET, so with a real PIC in place ISR bit 0
  // stayed set after the first tick and the timer never fired again: COSMO, HOCUS, MI2 and
  // GODTHUND all went black.
  //
  // The BDA tick belongs HERE, not in machine.tickTimer. tickTimer fires at whatever rate the PIT is
  // programmed to, and a game that reprograms counter 0 chains to this handler only once every N of
  // its own ticks — which is precisely how 0040:006C stays at 18.2 Hz on real hardware while the
  // game's ISR runs at 473 Hz. Bumping it per PIT tick instead made the BDA clock run at the GAME's
  // rate: Monkey Island reprograms to 2521 (473 Hz, clamped to 291 Hz here), so every capture bounded
  // on the BIOS tick — tools/shot.mjs, and with it every DOSBox pixel comparison — stopped 16x too
  // early and photographed a screen the game had not drawn yet.
  // ...and when a guest hooked INT 8 and CHAINED here (`jmp far [old8]`, the TSR idiom), the BIOS
  // must still call INT 1Ch, as it does for an IRQ that comes to it directly. It did not: measured
  // with tools/i8chain.asm, QEMU calls INT 1Ch 20 times in 20 ticks, MIRAGE 0. So when a guest 1Ch
  // hook exists and we were entered through the stub (the interrupt frame is on the stack), hand
  // over to the ROM routine below — it saves the registers, calls INT 1Ch, and its IRET consumes
  // the original frame.
  // ...and UNDER A V86 MONITOR the EOI is an I/O instruction the monitor gets to see. Windows 95's
  // VPICD virtualises the PIC for each VM: it traps port 20h through the TSS I/O bitmap, and only a
  // trapped EOI ends the VM's VIRTUAL IRQ0. Acknowledging the real PIC from JS bypassed the trap, so
  // the first tick VMM reflected into the system VM stayed in service for ever: no second tick ever
  // reached the VM, 0040:006C froze, and the boot waited on it after the last VxD's Device_Init.
  // When the port is trapped, the EOI (and the 1Ch call, if hooked) is ROM code the guest executes.
  machine.hookInterrupt(0x08, (cpu) => {
    machine.bumpBiosTick();
    const viaRom = machine._inBiosCallback === 0x08;
    const trapped = viaRom && cpu.ioDenied(0x20, 1);
    if (!trapped && machine.pic) machine.pic.eoi(0);
    const hook = machine.int1cViaRom !== undefined && machine.getVector(0x1c).seg !== 0xf000;
    if (!viaRom || (!trapped && !hook)) return;                       // nothing left for ROM code
    cpu.setSeg(CS, 0xf000);
    cpu.eip = trapped ? (hook ? machine.eoi8Then1cRom : machine.eoi8Rom) : machine.int1cViaRom;
    machine.transferred = true;                                       // biosCallback: do not IRET
  });

  // ---- INT 09h: the BIOS keyboard handler ----
  // Same shape: an ISR that chains to the original INT 9 expects the BIOS to acknowledge IRQ1.
  // ...and it READS PORT 0x60, as a BIOS INT 9 does: that read is what empties the 8042's output
  // buffer. Ours only sent the EOI, so a booted DOS whose drivers chain INT 9 to the BIOS (MS-DOS
  // 6.22 under EMM386: 0d50:082b -> ... -> f000:0009) left the first scancode in the port for ever,
  // OBF never dropped, and pumpKeyboard staged nothing after it — the hardware keyboard path jammed
  // on the first key. The scancode is NOT also queued for INT 16h here: src/keyboard.js already
  // feeds that queue directly, and doing both would deliver every key twice.
  // Under a V86 monitor that traps ports 60h/20h (Windows 95's VKD and VPICD), the read and the EOI
  // must be instructions the monitor sees — the INT 8 handler above explains why.
  machine.hookInterrupt(0x09, (cpu) => {
    if (machine._inBiosCallback === 0x09 && (cpu.ioDenied(0x60, 1) || cpu.ioDenied(0x20, 1))) {
      cpu.setSeg(CS, 0xf000); cpu.eip = machine.eoi9Rom; machine.transferred = true;
      return;
    }
    kb.obf = false; if (machine.pic) machine.pic.eoi(1);
  });

  // ---- INT 17h (printer) / INT 14h (serial) ----
  // No ports are fitted — the equipment word at BDA 0x410 says so — but MS-DOS's IO.SYS installs its
  // PRN and AUX drivers unconditionally and initialises them at boot, so it calls these regardless.
  // With no handler they returned CF and untouched registers, i.e. "success" to a caller that reads
  // AH as a status byte. That is the audit's T1.1 shape once more.
  machine.hookInterrupt(0x17, (cpu) => {
    // AH=00 print / 01 init / 02 status. Bit 0 = timeout: nothing answered, which is the truth.
    cpu.ah = 0x01;
    cpu.flags &= ~CF;
  });
  machine.hookInterrupt(0x14, (cpu) => {
    // AH=00 init / 01 send / 02 receive / 03 status. AH bit 7 = timeout, AL = modem status.
    cpu.ax = 0x8000;
    cpu.flags &= ~CF;
  });

  // ---- INT 2Ah: network / critical section ----
  // AH=00 is "is a network installed?" — AL=0 means no. Programs call it before deciding whether to
  // use file sharing; with no handler it returned CF, which some read as "installed but erroring".
  machine.hookInterrupt(0x2a, (cpu) => {
    if (cpu.ah === 0x00) { cpu.ax = 0; cpu.flags &= ~CF; return; }
    if (cpu.ah === 0x80 || cpu.ah === 0x81 || cpu.ah === 0x82) { cpu.flags &= ~CF; return; }  // begin/end critical section: no-ops
    machine.unhandledInts[0x2a]++;
    cpu.flags |= CF;
  });

  // ---- INT 11h / INT 12h ----
  machine.hookInterrupt(0x11, (cpu) => { cpu.ax = mem.r16(BDA + 0x10); });
  machine.hookInterrupt(0x12, (cpu) => { cpu.ax = mem.r16(BDA + 0x13); });

  // ---- VGA DAC palette ports (most demos set the palette this way, not INT 10h) ----
  // The DAC is an 8-bit device: a word OUT to port P reaches it as two bytes, AL to P and AH to P+1
  // (`out 3C8h, ax` sets the write index and gives AH to 3C9h as the first component). DOSBox-X and a
  // Cirrus BIOS under QEMU agree (tools/dacwprobe.asm).
  let dacW = 0, dacR = 0, latch = 0;
  const rest = (p, s, v) => { for (let i = 1; i < s; i++) machine.ioWrite(p + i, 1, (v >>> (8 * i)) & 0xff); };
  machine.onPortWrite(0x3c8, (p, s, v) => { dacW = v & 0xff; latch = 0; if (s > 1) rest(p, s, v); });   // write index
  machine.onPortWrite(0x3c7, (p, s, v) => { dacR = v & 0xff; latch = 0; if (s > 1) rest(p, s, v); });   // read index
  machine.onPortWrite(0x3c9, (p, s, v) => {                                   // write R,G,B (6-bit)
    bios.dac[dacW * 3 + latch] = v & 0x3f;
    if (++latch === 3) { latch = 0; dacW = (dacW + 1) & 0xff; }
    if (s > 1) rest(p, s, v);
  });
  machine.onPortRead(0x3c9, () => {
    const v = bios.dac[dacR * 3 + latch];
    if (++latch === 3) { latch = 0; dacR = (dacR + 1) & 0xff; }
    return v;
  });
  machine.onPortRead(0x3c8, () => dacW);
  machine.onPortRead(0x3c6, () => 0xff); machine.onPortWrite(0x3c6, () => {});  // pixel mask
  // CGA control (modes 4/5/6): 0x3D8 mode-control, 0x3D9 colour-select (bits0-3 background,
  // bit4 intensity, bit5 palette green-red-brown vs cyan-magenta-white). The renderer reads these.
  machine.onPortWrite(0x3d8, (_p, _s, v) => { bios.cga.mode = v & 0xff; });
  machine.onPortWrite(0x3d9, (_p, _s, v) => { bios.cga.color = v & 0xff; if (bios.mode === 4 || bios.mode === 5) cgaToAttr(v & 0x0f, v & 0x10, (v >> 5) & 1); });
  machine.onPortRead(0x3d9, () => bios.cga.color);
  // A20 gate — System Control Port A (0x92), the PS/2 "fast A20": bit 1 opens/closes the 1 MiB
  // address wrap. (Games that want HMA/extended addressing set it; most rely on the reset default
  // of A20 disabled, which memory.js already provides.)
  // Every A20 path goes through here. The recompiler bakes the address mask as a literal into
  // compiled blocks, so re-bake it and drop the cache — otherwise inlined accesses keep the old wrap.
  const setA20 = (want) => {
    if (!!want === machine.mem.a20) return;
    machine.mem.setA20(!!want);
    if (machine.rec) machine.rec.setMask(machine.mem.mask);
  };
  bios.setA20 = setA20;
  machine.onPortWrite(0x92, (_p, _s, v) => setA20(v & 2));
  machine.onPortRead(0x92, () => (machine.mem.a20 ? 0x02 : 0x00));
  // Input Status #1 (0x3DA): a real time-based VGA beam instead of a per-read toggle, so a vsync
  // loop that measures the retrace (not just waits for an edge) sees a realistic period. The beam
  // position is cpu.cycles within one ~70 Hz mode-13h frame. bit3 = vertical retrace (short pulse
  // at frame end); bit0 = display disabled during the surrounding vblank. Reads also reset the ATC
  // index/data flip-flop.
  // Where the period comes from, in order of preference:
  //
  //   1. machine.wallClockMs (the browser) — the beam is derived from REAL time, so the retrace is
  //      a true 70 Hz however fast the engine runs. This is what makes running the CPU unthrottled
  //      safe: cycles are no longer proportional to wall time, so a cycle-derived beam would make
  //      vsync-paced code run at whatever rate the host happens to manage (~27x too fast here).
  //   2. machine.vcpuHz — a virtual CPU clock, if one is set: one 70 Hz frame is vcpuHz/70 cycles.
  //   3. neither (headless, deterministic timerAuto) — the pitBase-derived period, so golden
  //      fingerprints are unchanged (period = pitBase / (70/18.2), the VGA:PIT frequency ratio).
  const vgaPeriod = machine.vcpuHz
    ? Math.max(1, Math.round(machine.vcpuHz / 70))
    : Math.max(1, Math.round((machine.pitBase || machine.pitReload) / 3.845));
  const FRAME_MS = 1000 / 70;
  // The three fractions come from the CRTC now (vga.js `recomputeBeam`) rather than from constants
  // here: the retrace pulse ENDS, and where it starts follows the mode. `beamStamp` changes only on
  // a mode set or a CRTC write, so the common case is one integer compare — this reader runs 24 M
  // times in a single starport run and cannot recompute per read.
  let bStamp = -1, fBlank = 400 / 449, fRS = 412 / 449, fRE = 414 / 449, lines = 449, hDisp = 0.8;
  let cBlank = Math.round(vgaPeriod * fBlank), cRS = Math.round(vgaPeriod * fRS), cRE = Math.round(vgaPeriod * fRE);
  // Bit 0 is "display disabled": the vertical blank AND each line's horizontal blank, which comes
  // round some 31 000 times a second (VGA's documentation; DOSBox models it, QEMU toggles the bit at
  // every read). It was the vertical blank alone, so a program that waits for bit 0 before each DAC
  // write — SVGAlib's palette, so DOOM's pickup flashes — waited a whole frame per colour: a palette
  // in a third of a second, the flash of an armour taking seconds.
  let cLine = vgaPeriod / lines, cHD = cLine * hDisp;
  let vrSeen = -1;                                   // the last wall-clock retrace a read reported
  const status1 = () => {
    const v = machine.vga;
    if (v) {
      v.atcFlip = 0;
      if (v.beamStamp !== bStamp) {
        bStamp = v.beamStamp; fBlank = v.beam.blank; fRS = v.beam.rStart; fRE = v.beam.rEnd;
        cBlank = Math.round(vgaPeriod * fBlank); cRS = Math.round(vgaPeriod * fRS); cRE = Math.round(vgaPeriod * fRE);
        lines = v.beam.lines || 449; hDisp = v.beam.hDisp || 0.8; cLine = vgaPeriod / lines; cHD = cLine * hDisp;
      }
    }
    if (machine.wallClockMs) {
      const t = machine.wallClockMs() / FRAME_MS, f = t - Math.floor(t);
      const l = f * lines;
      // The retrace pulse is two lines, 64 µs, and a page's clock moves in steps of 100 µs (Chrome
      // coarsens performance.now() unless the page is cross-origin isolated); the machine also runs
      // only part of each animation frame: a program that waits for every retrace (Unreal, Future
      // Crew, 1992) missed those that fell between two steps or while the page had the CPU. A retrace
      // begun since the last read and not yet seen is reported on this read, once, as a short pulse is
      // on a real card to a loop that polls faster than it lasts.
      const k = Math.floor(t - fRS);                 // the latest retrace to have begun
      let vr = f >= fRS && f < fRE;
      if (vr) vrSeen = k;
      else if (k > vrSeen) { if (vrSeen >= 0) vr = true; vrSeen = k; }
      return (vr || f >= fBlank || l - Math.floor(l) >= hDisp ? 0x01 : 0) | (vr ? 0x08 : 0);
    }
    const pos = machine.cpu.cycles % vgaPeriod;
    return (pos >= cBlank || pos % cLine >= cHD ? 0x01 : 0) | (pos >= cRS && pos < cRE ? 0x08 : 0);
  };
  machine.onPortRead(0x3da, status1);
  // 0x3BA is the same register on the mono/MDA address (BDA 0x463 selects which a program uses).
  // Unregistered it read back 0xFF via the open-bus default — bit 3 permanently set — so a
  // "wait for retrace to END" loop never exited. A hang, not a glitch.
  machine.onPortRead(0x3ba, status1);
  // Small registers that were unregistered and therefore read 0xFF. A program that saves and
  // restores VGA state read 0xFF into every one of them and wrote the garbage back.
  // (The Attribute Controller's reads, 3C0h and 3C1h, live with its writes in vga.js.)
  machine.onPortRead(0x3cc, () => machine.miscOutput === undefined ? 0x67 : machine.miscOutput);
  machine.onPortWrite(0x3c2, (_p, _s, v) => { machine.miscOutput = v & 0xff; });
  machine.onPortRead(0x3c7, () => 0);            // DAC state: 0 = last access was a write
  let pelMask = 0xff;                            // 0x3C6 is a real register, not a constant 0xFF:
  machine.onPortRead(0x3c6, () => pelMask);      // the standard VGA probe writes it and reads back
  machine.onPortWrite(0x3c6, (_p, _s, v) => { pelMask = v & 0xff; });
  // The DAC's indexes, the pel mask and the last retrace reported, for a snapshot (src/snapshot.js); the
  // beam's cached figures are recomputed from the VGA at the next read (bStamp -1).
  snapHook(machine, 'vga-ports', () => ({ dacW, dacR, latch, pelMask, vrSeen }),
    (o) => { ({ dacW, dacR, latch, pelMask, vrSeen } = o); bStamp = -1; });

  // The Sound Blaster 16's DSP, mixer and DMA playback are src/sb.js, installed with the DMA controllers.

  // The OPL3 (AdLib FM) is src/opl.js, installed with the Sound Blaster. HOCUS reads its status
  // ports at 220h and 222h about 165000 times as a delay between writes, so both answer.

  // Game/joystick port 0x201: no joystick attached, so every line floats high — 0xFF, the same
  // value DOSBox returns with joysticktype=none. Axis bits reading 0 (the old 0xF0) says "the
  // one-shots fired and already timed out", which is a joystick that IS there: Quake's
  // IN_ReadJoystick accepted it and parked in WaitJoyButton before Host_Init ever finished, so
  // its command buffer never ran and no game frame was drawn. Writes (the axis trigger) are a
  // no-op with no joystick.
  machine.onPortRead(0x201, () => 0xff);
  machine.onPortWrite(0x201, () => {});

  // ---- 8042 keyboard controller (ports 0x60/0x64) + IRQ1 ------------------
  // Programs that install their own INT 9h handler — QBasic's IDE, and most games — take input
  // as hardware scancodes read from port 0x60 on each keyboard IRQ, NOT via the BIOS INT 16h
  // buffer. Deliver queued keys as make/break scancodes and fire IRQ1 so those handlers see them.
  // The 8042 data port RETAINS the last scancode; it does not read back as zero. A program is
  // launched from a prompt by pressing Enter and letting it go, so what a freshly started guest finds
  // at port 0x60 is Enter's BREAK code, 0x9C — and DOS-era code reads the port directly and depends
  // on that. Chrome Revenge ends each frame with `IN AL,60H / DAS / JC nextframe`: DAS sets CF only
  // for a value above 0x99, i.e. exactly "the last thing that happened was a key being RELEASED".
  // Reading back 0 made it exit after drawing one single frame.
  const kb = { data: 0x9c, obf: false, scans: [], cmd: 0, resp: [], ccb: 0x45, devArg: 0 };   // scans: FIFO of pending make/break scancodes
  // Answers the controller or the keyboard owes the host, more than one byte for some commands
  // (keyboard reset: FAh then AAh). The first sits in the data port, the rest wait their turn.
  // A byte the KEYBOARD sends raises IRQ1 when the command byte enables it (bit 0), exactly like a
  // scancode: Linux 2.2's send_data() waits for the ACK in its interrupt handler, and without the
  // interrupt it gave up with "keyboard: Timeout - AT keyboard not present?". Controller replies
  // (self-tests, the command byte) are polled and raise nothing.
  const kick = () => { if (kb.ccb & 0x01) { machine.kbIrqPending = true; machine.hwIrqPending = true; } };
  const respond = (...bytes) => { for (const b of bytes) kb.resp.push(b & 0xff); if (!kb.obf) { kb.data = kb.resp.shift(); kb.obf = true; } };
  const reply = (...bytes) => { respond(...bytes); kick(); };
  machine.kb = kb;
  // The AUX channel (a PS/2 mouse, src/ps2mouse.js) shares port 0x60. A keyboard byte waiting takes
  // precedence; otherwise an aux byte is served, and status bit 5 says which one is there.
  const auxWaiting = () => !kb.obf && machine.ps2 && machine.ps2.pending();
  machine.onPortRead(0x60, () => {
    if (auxWaiting()) return machine.ps2.read();
    const d = kb.data; kb.obf = false;                         // read scancode, clear OBF
    if (kb.resp.length) { kb.data = kb.resp.shift(); kb.obf = true; if (kb.kbdResp) kick(); }
    return d;
  });
  machine.onPortRead(0x64, () => (kb.obf ? 0x1d : auxWaiting() ? 0x3d : 0x1c));   // bit0 OBF, bit5 aux
  machine.onPortWrite(0x60, (_p, _s, v) => {                   // keyboard command -> ACK, or the
    if (kb.cmd === 0xd1) { kb.cmd = 0; setA20(v & 2); return; } // output-port byte after a 0xD1
    if (kb.cmd === 0xd4) { kb.cmd = 0; if (machine.ps2) machine.ps2.deviceCommand(v & 0xff); return; }   // to the mouse
    if (kb.cmd === 0x60) { kb.cmd = 0; kb.ccb = v & 0xff; return; }   // the controller's command byte
    // A byte for the KEYBOARD. Most commands answer ACK (FAh); a few say more, and a few take an
    // argument that is ACKed too (LEDs EDh, scancode set F0h, typematic F3h). Linux 2.2 resets the
    // keyboard at boot and waits for FAh then AAh: "keyboard: Timeout - AT keyboard not present?"
    const b = v & 0xff;
    kb.kbdResp = true;
    if (kb.devArg) { kb.devArg = 0; reply(0xfa); return; }
    if (b === 0xff) { reply(0xfa, 0xaa); return; }              // reset: ACK, then self-test passed
    if (b === 0xf2) { reply(0xfa, 0xab, 0x83); return; }        // identify: an MF2 keyboard
    if (b === 0xee) { reply(0xee); return; }                    // echo
    if (b === 0xed || b === 0xf0 || b === 0xf3) kb.devArg = b;
    reply(0xfa);
  });
  // 8042 controller commands. A20 through the keyboard controller is the OLDEST of the three ways to
  // open the 1 MiB wrap and the first one an XMS driver tries: HimemX writes 0xD1 to 0x64 then the
  // output-port byte to 0x60, whose bit 1 is A20. Ignoring 0x64 made that method silently inert, so
  // HimemX gave up with "No Supported A20 method detected / Driver won't be installed" and no XMS
  // existed at all under a booted kernel (docs/notes/2026-09-05-mesha.md). 0xDD/0xDF are the shorthand forms.
  machine.onPortWrite(0x64, (_p, _s, v) => {
    const c = v & 0xff;
    if (c === 0xd1) { kb.cmd = 0xd1; return; }               // next byte on 0x60 is the output port
    if (c === 0xd0) { kb.data = 0x02 | (machine.mem.a20 ? 0x02 : 0); kb.obf = true; return; }  // read it back
    if (c === 0xdd) { setA20(false); return; }
    if (c === 0xdf) { setA20(true); return; }
    if (c === 0xd4) { kb.cmd = 0xd4; return; }               // next byte on 0x60 goes to the aux device
    if (c === 0xa9) { kb.data = 0x00; kb.obf = true; kb.cmd = 0; return; }   // aux interface test: OK
    // Self-tests and the command byte, as an OS's keyboard driver initialises the controller.
    if (c === 0xaa) { kb.cmd = 0; kb.kbdResp = false; respond(0x55); return; }    // controller self-test: passed
    if (c === 0xab) { kb.cmd = 0; kb.kbdResp = false; respond(0x00); return; }    // keyboard interface test: OK
    if (c === 0x20) { kb.cmd = 0; kb.kbdResp = false; respond(kb.ccb); return; }  // read command byte
    if (c === 0x60) { kb.cmd = 0x60; return; }                // next byte on 0x60 is the command byte
    // The ports' enables are bits of the command byte, as the 8042 keeps them: A7h/A8h the aux (mouse) port's
    // disable bit 5, ADh/AEh the keyboard's bit 4. Linux reads the byte back after A7h ("i8042: Failed to
    // disable AUX port, but continuing anyway... Is this a SiS?" when bit 5 stayed clear).
    if (c === 0xa7) kb.ccb |= 0x20; else if (c === 0xa8) kb.ccb &= ~0x20;
    else if (c === 0xad) kb.ccb |= 0x10; else if (c === 0xae) kb.ccb &= ~0x10;
    kb.cmd = 0;
  });

  // ---- 8255 PPI port B (0x61) + PIT channel 2 (0x42) ----------------------
  // 0x61 was unhandled and is the most-touched port in the corpus after the video status register:
  // 37205 reads and 102563 writes, from nearly every game. Two things live there.
  //   bit 4 — the RAM-refresh toggle. It flips continuously on real hardware, and a program that
  //           times a short delay by counting flips (a very common trick before the PIT is safe to
  //           reprogram) spins forever against the stuck 1 an unhandled read returns.
  //   bits 0-1 — the speaker gate. Read back, so a program that ORs a bit in and writes it back
  //           does not accidentally clear the other.
  //   bit 5 — timer-2 output, i.e. the speaker's square wave.
  // Channel 2 of the PIT (0x42) is the tone generator behind it. We honour its reload so the square
  // wave has the right period; src/audio.js turns the gate and the reload into sound.
  const ppi = machine.ppi = { portB: 0x00, ch2Reload: 0x10000, _lo: 0, _hiNext: false };
  // Channel 2 as the 8254 runs it, once a control word has reached it (machine.onPit2Control): its
  // mode, its GATE (port 61h bit 0) and the count, in PIT clocks = cpu.cycles. Mode 0 (interrupt on
  // terminal count): OUT low from the control word, high once the count has run out with GATE high —
  // GRUB 2 calibrates its TSC that way, polling bit 5 of 61h; the square wave answered high at once,
  // GRUB measured no time, and its menu countdown stood still. Mode 1: a one-shot GATE triggers.
  // Modes 2 and 3: periodic, held high while GATE is low and restarted by its rising edge. The
  // datasheet's behaviour, as QEMU's i8254.c and DOSBox model it. Before any control word: the old
  // free-running square wave, which programs that only read bit 5 or 42h rely on.
  const ch2 = { set: false, mode: 3, access: 3, loaded: false, accum: 0, start: 0, trig: false };
  // The count runs at the 8254's clock, as counter 0's does (src/machine.js): pitBase cycles to 65536
  // ticks headless, 1.193 MHz of the host's clock in the browser. It ran at one tick a cycle, 2.79 times
  // counter 0's rate, and a kernel that calibrates its TSC on counter 2 and checks counter 0 in its timer
  // interrupt saw two clocks: Linux 2.2 found a 1193 kHz processor, its delays came out 2.79 times too
  // short, and its console filled with "clock timer configuration lost" (BasicLinux 3.5).
  const gate = () => ppi.portB & 1;
  const now = () => (machine.wallClockMs ? Math.floor(machine.wallClockMs() * 1193.182)
    : Math.floor(machine.cpu.cycles * 65536 / (machine.pitBase || 0x10000)));
  const elapsed = () => ch2.accum + (ch2.loaded && (gate() || ch2.mode === 1) ? now() - ch2.start : 0);
  const out2 = () => {
    if (!ch2.set) { const half = ppi.ch2Reload >> 1; return half > 0 && (now() % ppi.ch2Reload) < half ? 1 : 0; }
    const r = ppi.ch2Reload, e = elapsed();
    switch (ch2.mode) {
      case 0: return ch2.loaded && e >= r ? 1 : 0;
      case 1: return !ch2.trig || e >= r ? 1 : 0;
      case 2: return !gate() || (e % r) !== r - 1 ? 1 : 0;
      default: return !gate() || (e % r) < (r + 1 >> 1) ? 1 : 0;      // mode 3: high for the first half
    }
  };
  machine.onPit2Control = (v) => {
    const access = (v >> 4) & 3;
    if (access === 0) return;                                 // counter latch: the count reads on
    ch2.set = true; ch2.access = access; ch2.mode = (v >> 1) & 7; if (ch2.mode > 5) ch2.mode -= 4;
    ch2.loaded = false; ch2.trig = false; ch2.accum = 0; ppi._hiNext = false;
  };
  const load2 = (r) => {
    ppi.ch2Reload = r === 0 ? 0x10000 : r;
    if (ch2.set) { ch2.loaded = true; ch2.accum = 0; ch2.start = now(); }
    if (machine.onSpeaker) machine.onSpeaker();               // the tone's pitch (src/audio.js)
  };
  machine.onPortWrite(0x61, (_p, _s, v) => {
    const was = gate();
    if (ch2.set && ch2.loaded && was && !(v & 1) && ch2.mode !== 1) ch2.accum += now() - ch2.start;   // GATE falls: the count pauses
    ppi.portB = v & 0xff;
    if (ch2.set && !was && gate()) {                          // GATE rises
      if (ch2.mode === 1 || ch2.mode === 2 || ch2.mode === 3) { ch2.accum = 0; ch2.trig = true; }
      ch2.start = now();
    }
    if (machine.onSpeaker) machine.onSpeaker();
  });
  machine.onPortRead(0x61, () => {
    const cyc = machine.cpu.cycles;
    // The refresh bit toggles every ~15.085 us = 18 PIT clocks, and cpu.cycles IS the PIT clock.
    const refresh = ((cyc / 18) | 0) & 1;
    return (ppi.portB & 0x0f) | (refresh << 4) | (out2() << 5);
  });
  machine.onPortWrite(0x42, (_p, _s, v) => {                  // channel 2 reload: LSB, MSB, or LSB then MSB
    v &= 0xff;
    if (ch2.set && ch2.access === 1) { load2(v); return; }
    if (ch2.set && ch2.access === 2) { load2(v << 8); return; }
    if (!ppi._hiNext) { ppi._lo = v; ppi._hiNext = true; return; }
    ppi._hiNext = false;
    load2((v << 8) | ppi._lo);
  });
  machine.onPortRead(0x42, () => {                            // live countdown, same shape as ch0
    const r = ppi.ch2Reload;
    const count = (ch2.set ? (ch2.mode === 0 || ch2.mode === 1 ? r - elapsed() : r - (elapsed() % r)) : r - (now() % r)) & 0xffff;
    if (ch2.set && ch2.access === 1) return count & 0xff;
    if (ch2.set && ch2.access === 2) return (count >> 8) & 0xff;
    const b = ppi._hiNext ? (count >> 8) & 0xff : count & 0xff;
    ppi._hiNext = !ppi._hiNext;
    return b;
  });
  machine.pushScancodes = (arr) => { for (const s of arr) kb.scans.push(s); };
  // Deliver the next pending scancode to the guest's INT 9h handler (if one is installed) via
  // port 0x60 + IRQ1. No guest ISR -> drop them; the BIOS INT 16h / keyQueue path serves those.
  machine.pumpKeyboard = () => {
    // The 8042 holds IRQ1 up for as long as its output buffer is full. A protected-mode OS of its own
    // (Linux) whose interrupt came and went without the byte being read -- taken while the buffer was still
    // empty -- is asked again once some guest time has passed (a scan code's worth, ~1 ms at 100 M a second),
    // rather than leaving the first key in the port for ever and every later one behind it.
    if (kb.obf) {
      const cpu = machine.cpu, pic = machine.pic;
      if (kb.staged !== undefined && cpu.cycles - kb.staged > 100000 && (kb.ccb & 1) && (cpu.cr0 & 1) && !(machine.dpmi && machine.dpmi.active) &&
          !machine.kbIrqPending && pic && !((pic.master.irr | pic.master.isr) & 2) && machine.idtGatePresent(pic.vector(1))) {
        kb.staged = cpu.cycles; machine.kbIrqPending = true; machine.hwIrqPending = true;
      }
      return;
    }
    if (kb.scans.length === 0) return;
    // "No guest ISR" has to mean BOTH tables. A DPMI client installs its keyboard handler with
    // INT 31h AX=0205, in the PROTECTED-mode vector — the real-mode IVT keeps the BIOS stub — so
    // testing only the IVT threw away every scancode meant for it. Quake sat on "Press a key" with
    // a correct handler at pmVec[9] that was never given one.
    const pmVec9 = machine.dpmi && machine.dpmi.active && machine.dpmi.pmVec && machine.dpmi.pmVec[9];
    // A protected-mode OS of its own (Linux) takes IRQ1 through ITS IDT and never touches the real-mode
    // vector, which still holds our stub: judging by the IVT alone dropped every key it was sent.
    const cpu = machine.cpu, ownPM = (cpu.cr0 & 1) && !(machine.dpmi && machine.dpmi.active) &&
      machine.idtGatePresent(machine.pic ? machine.pic.vector(1) : 9);
    if (!pmVec9 && !ownPM && machine.getVector(9).seg === 0xf000) { kb.scans.length = 0; return; }   // no guest INT 9h ISR
    kb.data = kb.scans.shift(); kb.obf = true; kb.staged = machine.cpu.cycles;   // stage the scancode into port 0x60
    machine.kbIrqPending = true;
    machine.hwIrqPending = true;                               // fire IRQ1 as soon as the guest sets IF
  };

  installPS2Mouse(machine, 0xf000);   // PS/2 mouse on the 8042 aux port, INT 15h C2xx, INT 74h

  // ---- the BIOS timer's call to INT 1Ch, in ROM ----------------------------------------------------
  // A BIOS INT 08h handler SAVES THE INTERRUPTED PROGRAM'S REGISTERS around its call to the user
  // hook INT 1Ch, so a 1Ch handler that clobbers one without saving it is harmless. Measured with
  // tools/i1cprobe.asm (a hook that zeroes AX..BP and ES, saving nothing): under QEMU/SeaBIOS all
  // eight sentinels of the interrupted loop survive; here all eight were lost, because our INT 8
  // jumped straight into the hook and its IRET went straight back to the interrupted code.
  // "Exploring the IBM PC" is the case: its 1Ch handler begins with `xor dx,dx`, a BLOAD loop was
  // running with its destination segment in DX, and the next 3,000 bytes went to 0000:0986 — over
  // DOS's PRN device header, after which DOS looked for a device name in a loop that never ended.
  // Individual PUSHes, not PUSHA: the routine must also run on the 8088 profile.
  const INT1C_OFF = 0xe840;          // after the PS/2 routine at E800; free ROM, measured
  const INT1C_ROM = [0x50, 0x53, 0x51, 0x52, 0x56, 0x57, 0x55, 0x1e, 0x06,   // push ax..bp, ds, es
    0xcd, 0x1c,                                                                // int 1Ch
    0x07, 0x1f, 0x5d, 0x5f, 0x5e, 0x5a, 0x59, 0x5b, 0x58,                      // pop es, ds, bp..ax
    0xcf];                                                                     // iret
  for (let i = 0; i < INT1C_ROM.length; i++) mem.u8[0xf0000 + INT1C_OFF + i] = INT1C_ROM[i];
  machine.int1cViaRom = INT1C_OFF;
  // The BIOS IRQ endings as ROM code, for a guest running under a V86 monitor that traps the ports
  // (see the INT 08h/09h handlers): `push ax / mov al,20h / out 20h,al / pop ax`, then IRET — or,
  // for the timer with a 1Ch hook, a jump into the routine above.
  const EOI8_OFF = INT1C_OFF + INT1C_ROM.length, EOI8_1C_OFF = EOI8_OFF + 7, EOI9_OFF = EOI8_1C_OFF + 9;
  const EOI = [0x50, 0xb0, 0x20, 0xe6, 0x20, 0x58];
  const rel = (INT1C_OFF - (EOI8_1C_OFF + 9)) & 0xffff;   // E9 rel16 counts from the next byte
  const ROUTINES = [[EOI8_OFF, [...EOI, 0xcf]], [EOI8_1C_OFF, [...EOI, 0xe9, rel & 0xff, rel >> 8]],
    [EOI9_OFF, [0x50, 0xe4, 0x60, 0xb0, 0x20, 0xe6, 0x20, 0x58, 0xcf]]];   // in al,60h empties the 8042
  for (const [off, code] of ROUTINES) code.forEach((b, i) => { mem.u8[0xf0000 + off + i] = b; });
  machine.eoi8Rom = EOI8_OFF; machine.eoi8Then1cRom = EOI8_1C_OFF; machine.eoi9Rom = EOI9_OFF;
  // The register load of a mode set as OUTs (see INT 10h AH=00h), for a monitor that traps the ports.
  // Source in the commit that added it: push ax/bx/dx/si/ds, DS=CS, SI=table; out 3C2h; sequencer
  // 00-04, CRTC 11h unprotected then 00-18h, GC 00-08h as index/data pairs; in 3DAh; ATC 00-14h;
  // out 3C0h,20h; pop; iret. The table follows at MODEOUT_TBL: misc, seq[5], crtc[25], gc[9], atc[21].
  const MODEOUT_OFF = 0xe880, MODEOUT_TBL = 0xe900;
  const MODEOUT = [0x50, 0x53, 0x52, 0x56, 0x1e, 0x0e, 0x1f, 0xbe, MODEOUT_TBL & 0xff, MODEOUT_TBL >> 8, 0xba, 0xc2, 0x03, 0xac, 0xee,
    0xba, 0xc4, 0x03, 0x31, 0xdb, 0x88, 0xd8, 0xee, 0x42, 0x8a, 0x00, 0xee, 0x4a, 0x43, 0x83, 0xfb, 0x05, 0x72, 0xf2, 0x83, 0xc6, 0x05,
    0xba, 0xd4, 0x03, 0xb0, 0x11, 0xee, 0x42, 0x30, 0xc0, 0xee, 0x4a, 0x31, 0xdb, 0x88, 0xd8, 0xee, 0x42, 0x8a, 0x00, 0xee, 0x4a, 0x43,
    0x83, 0xfb, 0x19, 0x72, 0xf2, 0x83, 0xc6, 0x19, 0xba, 0xce, 0x03, 0x31, 0xdb, 0x88, 0xd8, 0xee, 0x42, 0x8a, 0x00, 0xee, 0x4a, 0x43,
    0x83, 0xfb, 0x09, 0x72, 0xf2, 0x83, 0xc6, 0x09, 0xba, 0xda, 0x03, 0xec, 0xba, 0xc0, 0x03, 0x31, 0xdb, 0x88, 0xd8, 0xee, 0x8a, 0x00,
    0xee, 0x43, 0x83, 0xfb, 0x15, 0x72, 0xf4, 0xb0, 0x20, 0xee, 0x1f, 0x5e, 0x5a, 0x5b, 0x58, 0xcf];
  MODEOUT.forEach((b, i) => { mem.u8[0xf0000 + MODEOUT_OFF + i] = b; });
  machine.modeOutRom = MODEOUT_OFF; machine.modeOutTable = MODEOUT_TBL;
  installVGA(machine);   // EGA/VGA planar device (Sequencer/Graphics-Controller ports + planes)
  setCursorShape(0x06, 0x07);   // the power-on text mode's cursor, programmed into the CRTC it now has
  installDisk(machine);  // INT 13h over attachable sector images (no drives attached by default)
  installIDE(machine);   // the primary ATA channel over the same images (ports 1F0h-1F7h/3F6h, IRQ 14)
  installRTC(machine);   // MC146818 clock + CMOS on ports 0x70/0x71, and the INT 1Ah services
  installPIC(machine);   // 8259A pair: IRR/ISR/IMR, fixed priority, EOI, ICW init (ports 0x20/0x21, 0xA0/0xA1)
  installDMA(machine);   // 8237 pair (src/dma.js)
  installSB(machine);    // Sound Blaster 16 at 220h, IRQ 7, DMA 1/5, as BLASTER says (src/sb.js)
  installOPL(machine);   // its OPL3, also the AdLib at 388h (src/opl.js)
  installMPU401(machine);   // its MPU-401 at 330h, UART mode, to MIRAGE's General MIDI synthesizer (src/midi.js)
  // A PCI bus (src/pci.js) is the difference between QEMU's -M pc and -M isapc: off unless asked for —
  // `pci: true`, or MIRAGE_PCI=1 in the tools — so the ISA machine every existing image boots on stays.
  const pciEnv = typeof process !== 'undefined' && process.env && process.env.MIRAGE_PCI === '1';
  // A Cirrus GD5446 is a PCI card (src/cirrus.js): its machine has the bus, the card on it (pci.js),
  // since the drivers of 1998 look for it there — XFree86 3.3.2's read a null device list without one.
  const vgaKind = opts.vga ?? (typeof process !== 'undefined' && process.env ? process.env.MIRAGE_VGA : undefined);
  machine.vgaKind = vgaKind;
  // ACPI (src/acpi.js): off unless asked for — `acpi: true`, or MIRAGE_ACPI=1 — and it brings the PCI
  // bus, which its tables describe and its power-management function sits on, as QEMU's -M pc does.
  // The APICs (src/apic.js) come with ACPI on a P6 profile, whose MADT is how an OS finds them, as on
  // every PC since the Pentium Pro (a 386 or 486 had none on the chip) and every x86-64 one, whose long mode reaches
  // them too (src/cpu64/pclong.js; FreeBSD's amd64 kernel needs its local APIC): `apic: false` or MIRAGE_APIC=0
  // leaves them out; `apic: true` or MIRAGE_APIC=1 brings them, and ACPI with them, on any profile.
  const env = (k) => (typeof process !== 'undefined' && !!process.env ? process.env[k] : undefined);
  const apicEnv = env('MIRAGE_APIC'), apicAsk = opts.apic ?? (apicEnv === undefined ? undefined : apicEnv === '1');
  const acpiOn = (opts.acpi ?? env('MIRAGE_ACPI') === '1') || apicAsk === true;
  const P = machine.cpu.profile || {};
  const apicOn = apicAsk ?? (acpiOn && !!P.p6);
  const pciOn = (opts.pci ?? (pciEnv || vgaKind === 'cirrus')) || acpiOn;
  if (pciOn) installPCI(machine);   // after installRTC: it wraps INT 1Ah for AH=B1h
  // The display at 02.0 is QEMU's 1234:1111, and drivers that find it program it through its DISPI
  // ports (src/dispi.js) rather than the VBE BIOS: they come with the PCI bus.
  if (pciOn) installDISPI(machine);
  // QEMU's -M pc and v86 both fit an (empty) ATAPI CD-ROM drive as the secondary master.
  if (pciOn) machine.disk.fitCD();
  // A 16550A on COM1 (src/uart.js), optional for the same reason: the equipment word has always said
  // "no serial ports", and DOS programs that probe them rely on it. `serial: true` or MIRAGE_SERIAL=1.
  const serialEnv = typeof process !== 'undefined' && process.env && process.env.MIRAGE_SERIAL === '1';
  if (opts.serial ?? serialEnv) installUART(machine);
  if (apicOn) installAPIC(machine);   // before ACPI, whose MADT describes it
  if (acpiOn) installACPI(machine);   // after the UART (COM1 in its DSDT) and the bus
  if (opts.xms !== false) installXMS(machine);   // XMS driver (extended memory above 1 MiB via INT 2Fh + f000:0100 entry)
  if (machine.xms) machine.xms.max = Math.min(machine.xms.max, VBE_FB_LIN);   // keep XMS out of the framebuffer
  if (machine.xms && machine.acpi) machine.xms.max = Math.min(machine.xms.max, machine.acpi.base);   // and the ACPI tables
  if (opts.ems !== false) installEMS(machine);   // EMS — after XMS: shares its pool via xms.top
  // DPMI is optional in the same shape as XMS and EMS. `dpmi: false` (or MIRAGE_NODPMI=1, for the
  // tools that take no options) leaves the guest with no host, which is what DOSBox-X does — it ships
  // none, measured with a .COM that reports AX after INT 2Fh AX=1687: it comes back 1687 unchanged.
  // A program that can use either then takes its OTHER branch, so comparing the two emulators without
  // matching this compares two different programs. intros/mesha.com is the case: with a host it
  // becomes a client and installs a protected-mode INT 8 handler; without one its extender falls back
  // to XMS. See docs/notes/timing.md §14d.
  // The env test compares against '0' and '' as well as undefined: `!!process.env.X` is TRUE for the
  // string "0", so the obvious spelling would make MIRAGE_NODPMI=0 mean "on".
  const noDpmiEnv = typeof process !== 'undefined' && !!process.env &&
    process.env.MIRAGE_NODPMI !== undefined && process.env.MIRAGE_NODPMI !== '0' && process.env.MIRAGE_NODPMI !== '';
  if (opts.dpmi !== false && !noDpmiEnv) {
    installDPMI(machine);  // DPMI host (INT 2Fh AX=1687h + f000:0200 mode-switch entry). AFTER XMS:
  }                        // it chains that INT 2Fh hook and caps the XMS pool below its own tables.

  // A hardware interrupt nobody has claimed is acknowledged, as SeaBIOS's default handler does
  // (handle_hwpic1/2: EOI, nothing else). Ours answered "unhandled vector" with CF set and no EOI, so
  // an unexpected IRQ stayed in service at the PIC. The Sound Blaster's end-of-block IRQ 7 reaches a
  // program that polls the card instead of hooking it (Void 3). Only vectors still on the BIOS's bare
  // IRET (F000:FF53) or their plain stub: IRQ 12's ROM routine (src/ps2mouse.js) and any device's
  // own handler stay theirs.
  for (const [vec, irq] of [[0x0a, 2], [0x0b, 3], [0x0c, 4], [0x0d, 5], [0x0e, 6], [0x0f, 7],
    [0x70, 8], [0x71, 9], [0x72, 10], [0x73, 11], [0x74, 12], [0x75, 13], [0x76, 14], [0x77, 15]]) {
    const v = machine.getVector(vec);
    if (machine.intHandlers[vec] || v.seg !== 0xf000 || (v.off !== vec && v.off !== 0xff53)) continue;
    machine.hookInterrupt(vec, () => { if (machine.pic) machine.pic.eoi(irq); return true; });
  }

  // A Cirrus Logic CL-GD5446 on the VGA (src/cirrus.js): `vga: 'cirrus'` or MIRAGE_VGA=cirrus. Last,
  // because it wraps the VGA's and the DAC's ports, which are all registered by now.
  if (vgaKind === 'cirrus') installCirrus(machine);

  machine.bios = bios;
  return bios;
}

// The authentic IBM VGA BIOS default 256-colour DAC for mode 13h, captured byte-for-byte
// from real hardware (via DOSBox-X). Layout: 0-15 EGA, 16-31 greyscale ramp, 32-247 the
// HSV colour cube (3 intensity x 3 saturation x 24 hues), 248-255 black. 6-bit (0-63).
// Intros that never program the DAC (e.g. rv256, which only uses indices 16-31) rely on
// this exact table — a made-up ramp renders them in the wrong colours.
const VGA_DEFAULT_DAC = (
  '00000000002a002a00002a2a2a00002a002a2a15002a2a2a15151515153f153f15153f3f3f15153f153f3f3f153f3f3f' +  //   0- 15
  '0000000505050808080b0b0b0e0e0e1111111414141818181c1c1c2020202424242828282d2d2d3232323838383f3f3f' +  //  16- 31
  '00003f10003f1f003f2f003f3f003f3f002f3f001f3f00103f00003f10003f1f003f2f003f3f002f3f001f3f00103f00' +  //  32- 47
  '003f00003f10003f1f003f2f003f3f002f3f001f3f00103f1f1f3f271f3f2f1f3f371f3f3f1f3f3f1f373f1f2f3f1f27' +  //  48- 63
  '3f1f1f3f271f3f2f1f3f371f3f3f1f373f1f2f3f1f273f1f1f3f1f1f3f271f3f2f1f3f371f3f3f1f373f1f2f3f1f273f' +  //  64- 79
  '2d2d3f312d3f362d3f3a2d3f3f2d3f3f2d3a3f2d363f2d313f2d2d3f312d3f362d3f3a2d3f3f2d3a3f2d363f2d313f2d' +  //  80- 95
  '2d3f2d2d3f312d3f362d3f3a2d3f3f2d3a3f2d363f2d313f00001c07001c0e001c15001c1c001c1c00151c000e1c0007' +  //  96-111
  '1c00001c07001c0e001c15001c1c00151c000e1c00071c00001c00001c07001c0e001c15001c1c00151c000e1c00071c' +  // 112-127
  '0e0e1c110e1c150e1c180e1c1c0e1c1c0e181c0e151c0e111c0e0e1c110e1c150e1c180e1c1c0e181c0e151c0e111c0e' +  // 128-143
  '0e1c0e0e1c110e1c150e1c180e1c1c0e181c0e151c0e111c14141c16141c18141c1a141c1c141c1c141a1c14181c1416' +  // 144-159
  '1c14141c16141c18141c1a141c1c141a1c14181c14161c14141c14141c16141c18141c1a141c1c141a1c14181c14161c' +  // 160-175
  '0000100400100800100c001010001010000c100008100004100000100400100800100c001010000c1000081000041000' +  // 176-191
  '00100000100400100800100c001010000c100008100004100808100a08100c08100e081010081010080e10080c10080a' +  // 192-207
  '100808100a08100c08100e081010080e10080c10080a100808100808100a08100c08100e081010080e10080c10080a10' +  // 208-223
  '0b0b100c0b100d0b100f0b10100b10100b0f100b0d100b0c100b0b100c0b100d0b100f0b10100b0f100b0d100b0c100b' +  // 224-239
  '0b100b0b100c0b100d0b100f0b10100b0f100b0d100b0c10000000000000000000000000000000000000000000000000'    // 240-255
).match(/../g).map((h) => parseInt(h, 16));

function defaultPalette(dac) {
  dac.set(VGA_DEFAULT_DAC);
}

// What a real VGA BIOS establishes on a mode set, captured from SeaVGABIOS with
// tools/int10-oracle.mjs: the columns it publishes at BDA 0x44A, which DAC table
// it loads, and the attribute-controller palette. None of this was modelled — every mode kept
// whatever DAC was already loaded and an identity attribute palette, which the oracle showed as 636
// of 768 DAC bytes and 9 palette entries differing from the ROM after a mode 03h or 12h.
//
// Three of the four DAC tables cover 0..63 and leave 64..255 at zero; the fourth is the 256-colour
// ramp for mode 13h, which VGA_DEFAULT_DAC already reproduces byte for byte (verified against the
// ROM). `ega64` is exactly what egaPaletteDAC() computes, so only these two are captured data.
const CGA_DAC64 = Uint8Array.from([
  0x00,0x00,0x00, 0x00,0x00,0x2a, 0x00,0x2a,0x00, 0x00,0x2a,0x2a, 0x2a,0x00,0x00, 0x2a,0x00,0x2a, 0x2a,0x15,0x00, 0x2a,0x2a,0x2a,
  0x00,0x00,0x00, 0x00,0x00,0x2a, 0x00,0x2a,0x00, 0x00,0x2a,0x2a, 0x2a,0x00,0x00, 0x2a,0x00,0x2a, 0x2a,0x15,0x00, 0x2a,0x2a,0x2a,
  0x15,0x15,0x15, 0x15,0x15,0x3f, 0x15,0x3f,0x15, 0x15,0x3f,0x3f, 0x3f,0x15,0x15, 0x3f,0x15,0x3f, 0x3f,0x3f,0x15, 0x3f,0x3f,0x3f,
  0x15,0x15,0x15, 0x15,0x15,0x3f, 0x15,0x3f,0x15, 0x15,0x3f,0x3f, 0x3f,0x15,0x15, 0x3f,0x15,0x3f, 0x3f,0x3f,0x15, 0x3f,0x3f,0x3f,
  0x00,0x00,0x00, 0x00,0x00,0x2a, 0x00,0x2a,0x00, 0x00,0x2a,0x2a, 0x2a,0x00,0x00, 0x2a,0x00,0x2a, 0x2a,0x15,0x00, 0x2a,0x2a,0x2a,
  0x00,0x00,0x00, 0x00,0x00,0x2a, 0x00,0x2a,0x00, 0x00,0x2a,0x2a, 0x2a,0x00,0x00, 0x2a,0x00,0x2a, 0x2a,0x15,0x00, 0x2a,0x2a,0x2a,
  0x15,0x15,0x15, 0x15,0x15,0x3f, 0x15,0x3f,0x15, 0x15,0x3f,0x3f, 0x3f,0x15,0x15, 0x3f,0x15,0x3f, 0x3f,0x3f,0x15, 0x3f,0x3f,0x3f,
  0x15,0x15,0x15, 0x15,0x15,0x3f, 0x15,0x3f,0x15, 0x15,0x3f,0x3f, 0x3f,0x15,0x15, 0x3f,0x15,0x3f, 0x3f,0x3f,0x15, 0x3f,0x3f,0x3f]);
const MONO_DAC64 = Uint8Array.from([
  0x00,0x00,0x00, 0x00,0x00,0x00, 0x00,0x00,0x00, 0x00,0x00,0x00, 0x00,0x00,0x00, 0x00,0x00,0x00, 0x00,0x00,0x00, 0x00,0x00,0x00,
  0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a,
  0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a,
  0x3f,0x3f,0x3f, 0x3f,0x3f,0x3f, 0x3f,0x3f,0x3f, 0x3f,0x3f,0x3f, 0x3f,0x3f,0x3f, 0x3f,0x3f,0x3f, 0x3f,0x3f,0x3f, 0x3f,0x3f,0x3f,
  0x00,0x00,0x00, 0x00,0x00,0x00, 0x00,0x00,0x00, 0x00,0x00,0x00, 0x00,0x00,0x00, 0x00,0x00,0x00, 0x00,0x00,0x00, 0x00,0x00,0x00,
  0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a,
  0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a, 0x2a,0x2a,0x2a,
  0x3f,0x3f,0x3f, 0x3f,0x3f,0x3f, 0x3f,0x3f,0x3f, 0x3f,0x3f,0x3f, 0x3f,0x3f,0x3f, 0x3f,0x3f,0x3f, 0x3f,0x3f,0x3f, 0x3f,0x3f,0x3f]);

const PAL_TEXT   = [0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x14, 0x07, 0x38, 0x39, 0x3a, 0x3b, 0x3c, 0x3d, 0x3e, 0x3f];
const PAL_CGA4   = [0x00, 0x13, 0x15, 0x17, 0x02, 0x04, 0x06, 0x07, 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17];
const PAL_CGA6   = [0x00, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17, 0x17];
const PAL_EGALO  = [0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17];
const PAL_MONO7  = [0x00, 0x08, 0x08, 0x08, 0x08, 0x08, 0x08, 0x08, 0x10, 0x18, 0x18, 0x18, 0x18, 0x18, 0x18, 0x18];
const PAL_MONO0F = [0x00, 0x08, 0x00, 0x00, 0x18, 0x18, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x18, 0x00, 0x00];
const PAL_MODE11 = [0x00, 0x3f, 0x00, 0x3f, 0x00, 0x3f, 0x00, 0x3f, 0x00, 0x3f, 0x00, 0x3f, 0x00, 0x3f, 0x00, 0x3f];
const PAL_VGA256 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

// No AL here: AH=00 leaves the caller's AL alone on the vendor Cirrus ROM and on DOSBox-X, for every
// mode and with bit 7 too (tools/int10gfx.asm T10). The 30h/3Fh/20h that SeaVGABIOS returns is the
// Phoenix/AMI convention (RBIL), so tools/int10-oracle.mjs against it reports AL on every mode set.
const MODE_INFO = {
  0x00: { cols: 40, dac: 'ega64',  rows: 25, ch: 16, pal: PAL_TEXT },
  0x01: { cols: 40, dac: 'ega64',  rows: 25, ch: 16, pal: PAL_TEXT },
  0x02: { cols: 80, dac: 'ega64',  rows: 25, ch: 16, pal: PAL_TEXT },
  0x03: { cols: 80, dac: 'ega64',  rows: 25, ch: 16, pal: PAL_TEXT },
  0x04: { cols: 40, dac: 'cga',    rows: 25, ch: 8, pal: PAL_CGA4 },
  0x05: { cols: 40, dac: 'cga',    rows: 25, ch: 8, pal: PAL_CGA4 },
  0x06: { cols: 80, dac: 'cga',    rows: 25, ch: 8, pal: PAL_CGA6 },
  0x07: { cols: 80, dac: 'mono',   rows: 25, ch: 16, pal: PAL_MONO7 },
  0x0d: { cols: 40, dac: 'cga',    rows: 25, ch: 8, pal: PAL_EGALO },
  0x0e: { cols: 80, dac: 'cga',    rows: 25, ch: 8, pal: PAL_EGALO },
  0x0f: { cols: 80, dac: 'mono',   rows: 25, ch: 14, pal: PAL_MONO0F },
  0x10: { cols: 80, dac: 'ega64',  rows: 25, ch: 14, pal: PAL_TEXT },
  0x11: { cols: 80, dac: 'ega64',  rows: 30, ch: 16, pal: PAL_MODE11 },
  0x12: { cols: 80, dac: 'ega64',  rows: 30, ch: 16, pal: PAL_TEXT },
  0x13: { cols: 40, dac: 'vga256', rows: 25, ch: 8, pal: PAL_VGA256 },
  0x6a: { cols: 100, dac: 'ega64', rows: 37, ch: 16, pal: PAL_TEXT },    // 800x600x16, the VESA 102h twin
};

/** Load the DAC table a mode set installs. Everything above entry 63 is zero except in mode 13h. */
function loadModeDAC(dac, kind) {
  if (kind === 'vga256') { dac.set(VGA_DEFAULT_DAC); return; }
  dac.fill(0);
  if (kind === 'ega64') egaPaletteDAC(dac);
  else dac.set(kind === 'cga' ? CGA_DAC64 : MONO_DAC64);
}

// The standard EGA default attribute-controller palette registers (index -> 6-bit EGA colour code).
// Index 6 -> 0x14 (brown) and 8..15 -> 0x38..0x3f (the high-intensity set) is what makes the plain
// 16 render correctly once the DAC below holds the 64 EGA colours.
const EGA_DEFAULT_PAL = Uint8Array.from(
  [0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x14, 0x07, 0x38, 0x39, 0x3a, 0x3b, 0x3c, 0x3d, 0x3e, 0x3f]);

// Fill DAC entries 0..63 with the 64 EGA colours. An EGA 6-bit colour code is r g b R G B (secondary
// then primary bits per channel); each channel = primary*0x2a + secondary*0x15 (6-bit, 0..63).
function egaPaletteDAC(dac) {
  for (let v = 0; v < 64; v++) {
    dac[v * 3]     = ((v >> 2) & 1) * 0x2a + ((v >> 5) & 1) * 0x15; // red
    dac[v * 3 + 1] = ((v >> 1) & 1) * 0x2a + ((v >> 4) & 1) * 0x15; // green
    dac[v * 3 + 2] = ((v >> 0) & 1) * 0x2a + ((v >> 3) & 1) * 0x15; // blue
  }
}
