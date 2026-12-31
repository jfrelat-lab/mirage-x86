// linux.js — MIRAGE-LINUX: i386 Linux user-space programs on the recompiler, with the kernel in JS.
//
// The same idea as MIRAGE-DOS. There is no kernel image: a static ELF32 executable is mapped into a
// flat 32-bit address space of its own (paging on, ring 3, CS=73h DS=7Bh as Linux's __USER_CS and
// __USER_DS), and every `int 0x80` is answered here, in JS, with the i386 system call numbers and
// return conventions (EAX = result, or -errno). A CPU exception the program takes is what a kernel
// turns into a signal: SIGSEGV for a page or protection fault, SIGILL for #UD, SIGFPE for #DE — the
// process ends with status 128+signal, as a shell reports it.
//
// The oracle is a real kernel: the same binary under `docker run --platform linux/386 i386/debian`
// must print the same bytes and exit with the same status (tools/linux/).
//
// Memory: physical frames are handed out from FRAMES_BASE upward and never reused; the page
// directory and the GDT sit below them. The kernel reads and writes the program's memory through
// its own map of virtual pages (this.pages), so a bad pointer in a system call is -EFAULT, not a
// fault taken in the kernel.
import { keyEntry } from './kbdmap.js';
import { installMidi } from './midi.js';
import { snapHook, snapExternal } from './snapshot.js';
import { wasiImports, WasiExit, WAIT, isWasm } from './wasi.js';
import { machineNet } from './net.js';
import { guestFetchTarget, guestPostTarget, MAX_POST } from './oasis-hosts.js';
import { startNode, hleKind, prismDraws, prismWin32, FETCH as NODE_FETCH, SPAWN as NODE_SPAWN, WAIT as NODE_WAIT, RUN as NODE_RUN, REQ as NODE_REQ, DONE as NODE_DONE, FAIL as NODE_FAIL } from './node/host.js';

const PAGE = 0x1000;
const PD_BASE = 0x10000, GDT_BASE = 0x11000, FRAMES_BASE = 0x100000;
// The GDT's LINEAR address: in the kernel's part of the address space, as Linux keeps its tables. At
// its physical address (11000h) it sat inside an a.out ZMAGIC program, whose text runs from address 0:
// linuxsdoom's first page mapping replaced it, and loading CS took #GP(70h).
const GDT_LIN = 0xffc00000;
// A TSS for its I/O permission bitmap only: ioperm(2) opens ports in it, as the kernel does, and the
// CPU consults it for IN/OUT at CPL 3 whatever IOPL says (SVGAlib asks ioperm, then iopl(3), then
// iopl(0) again, and keeps programming the card through the ports ioperm gave it).
const TSS_BASE = 0x12000, TSS_LIN = 0xffc01000, IOMAP = 0x68, TSS_LIMIT = IOMAP + 8192;
const USER_CS = 0x73, USER_DS = 0x7b;                     // GDT entries 14 and 15, RPL 3
const TLS_MIN = 6, TLS_ENTRIES = 3;                       // set_thread_area's slots, as Linux has them
const GDT_ENTRIES = 32;
const STACK_TOP = 0xc0000000, STACK_SIZE = 0x40000;       // 256 KiB mapped up front...
const STACK_MAX = 8 << 20;                                // ...and grown on demand to 8 MiB, RLIMIT_STACK
const MMAP_BASE = 0x40000000;
// A WebAssembly process (src/wasi.js): its x86 side is a loop of one call at WASM_CODE, its system
// calls' pointers into WASM_BUF.
const WASM_CODE = 0x08048000, WASM_BUF = 0x08100000, WASM_BUF_SIZE = 0x40000, WASM_TRAP = 0x47000000;
const NODE_BUF_SIZE = 0x100000;                                         // an HLE node's system call buffer (src/node/host.js), at WASM_BUF

const SIG = { SIGILL: 4, SIGFPE: 8, SIGSEGV: 11 };
const BLOCK = Symbol('block');                            // a system call that waits: int 80h runs again
// A WebAssembly process goes on in a microtask (src/wasi.js under JSPI): int 80h runs again after it,
// the slice ended, no other process run meanwhile -- machine.pending is what the machine's loop awaits.
const PAUSE = Symbol('pause');
const E = { EPERM: 1, ENOENT: 2, EINTR: 4, EBADF: 9, ENOMEM: 12, EACCES: 13, EFAULT: 14, EEXIST: 17, ENOTDIR: 20, EISDIR: 21,
  EINVAL: 22, ENOTTY: 25, ESPIPE: 29, ERANGE: 34, ENOSYS: 38, ENOTEMPTY: 39, ENOSPC: 28, ENODATA: 61, ENOEXEC: 8, EMFILE: 24, EAGAIN: 11, ECHILD: 10, ENETUNREACH: 101 };

/** The card memory (MiB, for installBIOS's `vram`) a framebuffer of `fb` ("WxH", 32 bits) needs, or 0
 *  when the 4 MiB every machine has will do. */
export const vramFor = (fb) => {
  const [w, h] = String(fb || '').split('x').map(Number), b = (w * h * 4) || 0;
  // 16 MiB past 4: a card with room for two frames, as real ones have — attraction & decay maps 16 MiB of
  // /dev/fb0 for its 1920x1080 double buffer, which a card holding the one frame refuses.
  return b <= 4 << 20 ? 0 : 16;
};

/** The card an image's machine needs (vramFor): a Windows image's desktop is on the card as a Linux image's
 *  /dev/fb0 is -- a 1920x1080 desktop needs 8 MiB, and SwapBuffers found 4. */
export const cardFor = (img) => vramFor(img.world === 'win32' ? (img.machine || {}).desktop : (img.machine || {}).fb);

/** A Windows desktop: the size the page's list chose, made at least as large, side by side, as the image's own
 *  `machine.desktop` -- the least it needs (Bunker Era's 1280x720 window, made for a 1920x1080 screen). */
export const desktopFor = (chosen, wanted) => {
  const [w, h] = String(chosen).split('x').map(Number), [iw, ih] = String(wanted || '').split('x').map(Number);
  return iw && ih ? `${Math.max(w, iw)}x${Math.max(h, ih)}` : chosen;
};

export function installLinux(machine, { onOutput, realTime } = {}) {
  const cpu = machine.cpu, mem = machine.mem;
  const lx = {
    pages: new Map(),          // virtual page number -> { frame, write }
    nextFrame: FRAMES_BASE,
    brkStart: 0, brk: 0, mmapNext: MMAP_BASE,
    done: false, status: 0, signal: 0,
    stdout: [], stderr: [],
    unimplemented: new Map(),  // syscall number -> count
    onOutput,
  };
  machine.linux = lx;
  cpu.udToGuest = true;          // an invalid opcode is the program's SIGILL, not ours to report

  // ---- page tables -------------------------------------------------------------------------------
  // Frames come back when a process exits or execs, so a shell that forks for every command does
  // not run out of memory.
  // The kernel's own state is kept on lx, where src/snapshot.js sees it: a snapshot of the machine holds it.
  const freeFrames = lx.freeFrames = [];
  // A frame given back is zeroed then, not when it is taken again: what an ended process left is not
  // kept in a snapshot of the machine (src/snapshot.js writes only the pages that are not zeros).
  const freeFrame = (f) => { mem.u8.fill(0, f, f + PAGE); freeFrames.push(f); };
  // A file's pages mapped MAP_SHARED: node.maps, page number -> { node, i, frame, refs, w }, one frame for every
  // mapping in every process (its page is `phys`, with `file` that entry). Elsewhere a file is node.data: what
  // reads it takes the mapped pages first (sharedIn, when one is writable), what writes it puts the bytes there
  // too (sharedOut), so the two never differ where a program can look. The last mapping gone, the frame is freed.
  const sharedIn = (node, lo = 0, hi = node.size) => {
    if (!node.maps) return;
    hi = Math.min(hi, node.size);
    const only = hi - lo <= PAGE && lo % PAGE === 0 ? node.maps.get(lo / PAGE) : null;   // one page: no look at the others
    for (const sh of only ? [only] : node.maps.values()) {
      const a = Math.max(lo, sh.i * PAGE), b = Math.min(hi, (sh.i + 1) * PAGE);
      if (!sh.w || a >= b) continue;
      grow(node, node.size); node.data.set(mem.u8.subarray(sh.frame + a - sh.i * PAGE, sh.frame + b - sh.i * PAGE), a);
    }
  };
  const sharedOut = (node, lo, hi) => {
    if (node.maps) for (const sh of node.maps.values()) {
      const a = Math.max(lo, sh.i * PAGE), b = Math.min(hi, (sh.i + 1) * PAGE);
      if (a < b) mem.u8.set(node.data.subarray(a, b), sh.frame + a - sh.i * PAGE);
    }
  };
  /** The file cut at n: the mapped bytes past it read as zeros. */
  const sharedCut = (node, n) => {
    if (node.maps) for (const sh of node.maps.values()) if ((sh.i + 1) * PAGE > n) mem.u8.fill(0, sh.frame + Math.max(0, n - sh.i * PAGE), sh.frame + PAGE);
  };
  const mapShared = (at, size, node, first, write) => {
    const maps = node.maps || (node.maps = new Map());
    for (let k = 0; k < size / PAGE; k++) {
      const i = first + k, vpn = (at >>> 12) + k;
      let sh = maps.get(i);
      if (!sh) {
        sh = { node, i, frame: allocFrame(), refs: 0, w: false }; maps.set(i, sh);
        if (i * PAGE < node.size) mem.u8.set(node.data.subarray(i * PAGE, Math.min((i + 1) * PAGE, node.size)), sh.frame);
      }
      sh.refs++; if (write) sh.w = true;
      lx.pages.set(vpn, { frame: sh.frame, write, phys: true, file: sh }); setPte(vpn, sh.frame, write); mem.refreshPage(vpn);
    }
  };
  /** A page no longer mapped by a process: its frame back, or one mapping less of its file's. */
  const dropPage = (pg) => {
    if (!pg.phys) { freeFrame(pg.frame); return; }
    const sh = pg.file;
    if (!sh || --sh.refs) return;
    sharedIn(sh.node, sh.i * PAGE, (sh.i + 1) * PAGE);
    sh.node.maps.delete(sh.i); if (!sh.node.maps.size) delete sh.node.maps;
    freeFrame(sh.frame);
  };
  const ramTop = () => (machine.vbeFbBase && machine.vbeFbBase < mem.size ? machine.vbeFbBase : mem.size);
  // Whether `bytes` more can be had, page tables and a little for the kernel besides: brk, mmap and fork answer ENOMEM.
  const hasRoom = (bytes) => bytes + (bytes >>> 10) + 0x10000 <= freeFrames.length * PAGE + ramTop() - lx.nextFrame;
  const allocFrame = () => {
    let f = freeFrames.pop();
    if (f !== undefined) return f;
    f = lx.nextFrame; lx.nextFrame += PAGE;
    // Not into the card's framebuffer: on a 64 MiB machine it is the last 4 MiB (src/bios.js), and a
    // process page there would be drawn on the screen — and overwritten by /dev/fb0.
    if (lx.nextFrame > ramTop()) throw new Error('mirage-linux: out of physical memory');
    mem.u8.fill(0, f, f + PAGE);
    return f;
  };
  const dv = new DataView(mem.u8.buffer, mem.u8.byteOffset, mem.u8.byteLength);
  const mapPage = (vpn, write) => {
    const have = lx.pages.get(vpn);
    if (have) { if (have.none || (write && !have.write)) { have.none = false; if (write) have.write = true; setPte(vpn, have.frame, have.write); } return have.frame; }
    const frame = allocFrame();
    lx.pages.set(vpn, { frame, write: !!write });
    setPte(vpn, frame, write);
    return frame;
  };
  const setPte = (vpn, frame, write, user = true) => {
    const pdeA = PD_BASE + (vpn >>> 10) * 4;
    let pde = dv.getUint32(pdeA, true);
    if (!(pde & 1)) { pde = (allocFrame() | 7) >>> 0; dv.setUint32(pdeA, pde, true); }   // P RW US: the PTE decides
    const pteA = (pde & 0xfffff000) + (vpn & 0x3ff) * 4;
    dv.setUint32(pteA, (frame | (user ? 5 : 1) | (write ? 2 : 0)) >>> 0, true);        // P US (+RW)
  };
  // A page mapped afresh is refreshed in the software TLB: an INVLPG of it while it was unmapped (flushPages)
  // left its entry "not present, walked", which would send every access to it through the helper.
  const mapRange = (start, end, write) => {
    for (let p = start >>> 12; p < Math.ceil(end / PAGE); p++) { mapPage(p, write); mem.refreshPage(p); }
  };
  /** The pages whose mapping changed, forgotten by the software TLB and the translated code: one by one as
   *  INVLPG does when they are few, the whole TLB when many (a CR3 load: a new epoch, every block checked
   *  again at its next dispatch); nothing when none. Each mmap unmapped its range first, a CR3 load for an
   *  address nothing was mapped at: 520 of the 845 a `ruby -e 1` made, with 900,000 blocks checked again. */
  const flushPages = (vpns) => {
    if (!vpns.length) return;
    if (vpns.length > 64 || !cpu.invlpg) { cpu.setCR3(cpu.cr3); return; }
    for (const p of vpns) cpu.invlpg(p * PAGE);
  };
  /** Map virtual pages straight onto physical frames — /dev/mem. The frames are the machine's own:
   *  A0000h-AFFFFh is the emulated VGA's window, so SVGAlib drawing through its mapping draws on it. */
  const mapPhys = (va, pa, len, write) => {
    for (let i = 0; i < Math.ceil(len / PAGE); i++) {
      const vpn = (va >>> 12) + i, frame = (pa & ~0xfff) + i * PAGE;
      lx.pages.set(vpn, { frame, write: !!write, phys: true });
      setPte(vpn, frame, write);
    }
    cpu.setCR3(cpu.cr3);
  };
  /** Drop every user mapping of a page set (its PTEs), and give its frames back. */
  const releasePages = (pages, free = true) => {
    for (const [vpn, pg] of pages) {
      const pde = dv.getUint32(PD_BASE + (vpn >>> 10) * 4, true);
      if (pde & 1) dv.setUint32((pde & 0xfffff000) + (vpn & 0x3ff) * 4, 0, true);
      if (free) dropPage(pg);
    }
  };
  const clearPte = (vpn) => { const pde = dv.getUint32(PD_BASE + (vpn >>> 10) * 4, true); if (pde & 1) dv.setUint32((pde & 0xfffff000) + (vpn & 0x3ff) * 4, 0, true); };
  const installPages = (pages) => { for (const [vpn, pg] of pages) if (pg.none) clearPte(vpn); else setPte(vpn, pg.frame, pg.write); };
  /** The mapped pages of [first, end), in no order: a JVM reserves hundreds of megabytes it has touched nothing of. */
  const pagesIn = (first, end) => {
    const list = [];
    if (end - first <= lx.pages.size) { for (let p = first; p < end; p++) if (lx.pages.has(p)) list.push(p); }
    else for (const p of lx.pages.keys()) if (p >= first && p < end) list.push(p);
    return list;
  };
  lx.pagesIn = pagesIn;
  const unmapRange = (start, end) => {
    const gone = [];
    for (const p of pagesIn(start >>> 12, Math.ceil(end / PAGE))) {
      const had = lx.pages.get(p);
      lx.pages.delete(p); gone.push(p);
      dropPage(had);
      const pde = dv.getUint32(PD_BASE + (p >>> 10) * 4, true);
      if (pde & 1) dv.setUint32((pde & 0xfffff000) + (p & 0x3ff) * 4, 0, true);
    }
    flushPages(gone);                                      // the software TLB forgets them
  };

  // ---- the program's memory, as the kernel sees it -------------------------------------------------
  // Physical addresses through our own map: no CPU translation, no fault in the kernel.
  // A page of a reserved range (lx.lazy: Win32's SizeOfImage, its heap) is committed when first touched,
  // by the kernel as by the CPU. A range is [start, end, its rights as mprotect gave them (none: all)].
  const reservedAt = (va) => lx.lazy && lx.lazy.find(([a, b]) => va >= a && va < b);
  lx.reservedAt = reservedAt;
  const commit = (vpn) => {
    const r = reservedAt(vpn * PAGE);
    if (!r || r[2] === 0) return false;                    // PROT_NONE: a thread's guard pages
    mapPage(vpn, r[2] === undefined || !!(r[2] & 2));
    return true;
  };
  const page = (vpn) => {
    const p = lx.pages.get(vpn);
    if (p || !lx.lazy || !lx.lazy.length) return p;
    if (!commit(vpn)) return p;
    cpu.setCR3(cpu.cr3);
    return lx.pages.get(vpn);
  };
  const phys = (va) => { const p = page(va >>> 12); return p ? p.frame + (va & 0xfff) : -1; };
  // A range unmapped is no longer reserved: what is left of each reservation either side of it stays.
  const unreserve = (a, b) => {
    if (!lx.lazy || !lx.lazy.length) return;
    lx.lazy = lx.lazy.flatMap(([x, y, prot]) => (b <= x || a >= y ? [[x, y, prot]] : [...(x < a ? [[x, a, prot]] : []), ...(y > b ? [[b, y, prot]] : [])]));
  };
  /** Where [at, end) is taken -- by a page or a reservation -- the end of the last such place in it; else 0. */
  const takenIn = (at, end) => {
    let top = at < STACK_TOP && end > STACK_TOP - STACK_MAX ? Math.min(STACK_TOP, end) : 0;   // the stack's
    for (const [x, y] of lx.lazy || []) if (x < end && y > at) top = Math.max(top, Math.min(y, end));
    for (const p of pagesIn(Math.max(at, top) / PAGE, end / PAGE)) top = Math.max(top, (p + 1) * PAGE);
    return top;
  };
  /**
   * An address for a mapping of `size` bytes (whole pages): the next free range after the last one given
   * (lx.mmapNext), then from where mmap starts again, so what was unmapped is used once the top is reached.
   * 0 when there is none. Given ever upwards, the addresses of a program that maps and unmaps for long ran
   * into its stack: Ruby's YJIT, which looks for a place for its 128 MiB, got there in seconds.
   */
  const takeRange = (size) => {
    const top = lx.mmapTop || STACK_TOP - STACK_MAX, from = lx.mmapNext;   // mmapTop: past the stack too, for x86-64 (linux64.js)
    for (let at = from, wrapped = false; ;) {
      if (at + size > top) { if (wrapped) return 0; wrapped = true; at = MMAP_BASE; continue; }
      if (wrapped && at >= from) return 0;
      const past = takenIn(at, at + size);
      if (!past) { lx.mmapNext = at + size; return at; }
      at = past;
    }
  };
  const rd8 = (va) => { const a = phys(va >>> 0); if (a < 0) throw E.EFAULT; return mem.u8[a]; };
  const rd32 = (va) => (rd8(va) | (rd8(va + 1) << 8) | (rd8(va + 2) << 16) | (rd8(va + 3) << 24)) >>> 0;
  const wr8 = (va, v) => {
    const p = page((va >>> 0) >>> 12); if (!p) throw E.EFAULT;
    mem.u8[p.frame + (va & 0xfff)] = v;
    if (mem.codePage[(va >>> 0) >>> 12]) mem._dirty(va >>> 0, 1);    // code we already translated
  };
  const wr32 = (va, v) => { for (let i = 0; i < 4; i++) wr8(va + i, (v >>> (8 * i)) & 0xff); };
  // A page at a time: a write of megabytes (a frame through pwrite64, Sea of Holes' ever longer writes)
  // copied byte by byte, each through the page map, was most of their time. `partial`: what can be read
  // before the first unmapped page (fb_write's rule: whole pages, then what was copied, EFAULT if none).
  const rdBytes = (va, n, partial = false) => {
    const b = new Uint8Array(n);
    for (let i = 0; i < n;) {
      const a = (va + i) >>> 0, p = page(a >>> 12);
      if (!p) { if (partial && i) return b.subarray(0, i); throw E.EFAULT; }
      const take = Math.min(n - i, 0x1000 - (a & 0xfff));
      b.set(mem.u8.subarray(p.frame + (a & 0xfff), p.frame + (a & 0xfff) + take), i); i += take;
    }
    return b;
  };
  // Its reverse, a page at a time too (npm's reads of tarballs and packuments went through wr8 byte by byte);
  // a page of code we already translated is marked dirty as wr8 marks it, and an unmapped page is EFAULT
  // after the pages before it were written, as byte by byte.
  const wrBytes = (va, b) => {
    for (let i = 0; i < b.length;) {
      const a = (va + i) >>> 0, vpn = a >>> 12, p = page(vpn);
      if (!p) throw E.EFAULT;
      const take = Math.min(b.length - i, 0x1000 - (a & 0xfff));
      mem.u8.set(take === b.length ? b : b.subarray(i, i + take), p.frame + (a & 0xfff));
      if (mem.codePage[vpn]) mem._dirty(a, take);
      i += take;
    }
  };
  const rdStr = (va) => { let s = ''; for (let c; (c = rd8(va++));) s += String.fromCharCode(c); return s; };
  lx.rdBytes = rdBytes; lx.rdStr = rdStr;

  // ---- what a library made in JavaScript may ask of the process (src/hle) -------------------------
  // The address of a symbol of the shared objects the dynamic loader mapped (their .dynsym), or 0.
  lx.elfMaps = [];
  lx.symbol = (name) => {
    for (const { at, data } of lx.elfMaps) {
      const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
      if (data.length < 52) continue;                                    // ET_EXEC at 0, ET_DYN at its base
      const shoff = v.getUint32(32, true), shentsize = v.getUint16(46, true), shnum = v.getUint16(48, true);
      for (let i = 0; i < shnum; i++) {
        const sh = shoff + i * shentsize;
        if (sh + 40 > data.length || v.getUint32(sh + 4, true) !== 11) continue;   // SHT_DYNSYM
        const off = v.getUint32(sh + 16, true), size = v.getUint32(sh + 20, true);
        const str = v.getUint32(shoff + v.getUint32(sh + 24, true) * shentsize + 16, true);
        for (let k = off; k + 16 <= off + size; k += 16) {
          let n = str + v.getUint32(k, true), j = 0;
          while (j < name.length && data[n + j] === name.charCodeAt(j)) j++;
          if (j === name.length && data[n + j] === 0 && v.getUint16(k + 14, true) !== 0) return (at + v.getUint32(k + 4, true)) >>> 0;
        }
      }
    }
    return 0;
  };
  // The process's environment as it is now, putenv's changes with it: libc's __environ, else the stack's.
  lx.getenv = (name) => {
    const ev = lx.symbol('__environ') || lx.symbol('environ');
    let p = ev ? rd32(ev) : 0;
    if (!p) return null;
    for (let s; (s = rd32(p)); p += 4) { const e = rdStr(s); if (e.startsWith(name + '=')) return e.slice(name.length + 1); }
    return null;
  };
  lx.phys = phys;                                                         // a guest address's byte in memory, or -1
  lx.BLOCK = BLOCK;                                                       // what a call that waits answers (src/hle)
  lx.wrBytes = (va, b) => wrBytes(va, b);
  // VirtualFree (src/win32/api.js): MEM_DECOMMIT gives the pages' frames back, the range still reserved
  // (touched again, it reads as zeros); MEM_RELEASE (`unreserve`) forgets the reservation too.
  lx.release = (a, b, unres) => { unmapRange(a >>> 0, b >>> 0); if (unres) unreserve(a >>> 0, b >>> 0); };

  // ---- descriptors -------------------------------------------------------------------------------
  const setDesc = (index, base, limit, access, flags) => {
    const a = GDT_BASE + index * 8;
    dv.setUint16(a, limit & 0xffff, true); dv.setUint16(a + 2, base & 0xffff, true);
    mem.u8[a + 4] = (base >>> 16) & 0xff; mem.u8[a + 5] = access;
    mem.u8[a + 6] = (flags & 0xf0) | ((limit >>> 16) & 0x0f); mem.u8[a + 7] = (base >>> 24) & 0xff;
  };

  // ---- the ELF loader ----------------------------------------------------------------------------
  // Where a kernel with address-space randomisation off puts things on i386: a PIE executable at
  // 5655_5000h (ELF_ET_DYN_BASE), and the dynamic linker in the mmap area, which grows up from
  // 4000_0000h here (the legacy layout).
  const PIE_BASE = 0x56555000;
  const elfHeader = (elf) => {
    const d = new DataView(elf.buffer, elf.byteOffset, elf.byteLength);
    if (elf.length < 52 || d.getUint32(0, false) !== 0x7f454c46) throw new Error('mirage-linux: not an ELF file');
    // What the kernel checks (fs/binfmt_elf.c: the magic, e_type, elf_check_arch's EM_386, and in
    // load_elf_phdrs a program header of 32 bytes) — not e_ident's class and byte order: sizecoded
    // intros lay their header over those bytes (Outline 2021's xorchitecture leaves them 0).
    const machineId = d.getUint16(18, true);                             // EM_386, or EM_486 (6): elf_check_arch_ia32 takes both
    if (machineId !== 3 && machineId !== 6) throw new Error('mirage-linux: not an i386 program');
    if (d.getUint16(42, true) !== 32) throw new Error('mirage-linux: not ELF32 (program headers of 32 bytes)');
    const type = d.getUint16(16, true);
    if (type !== 2 && type !== 3) throw new Error('mirage-linux: neither an executable nor a shared object');
    const h = { d, type, entry: d.getUint32(24, true), phoff: d.getUint32(28, true),
      phentsize: d.getUint16(42, true), phnum: d.getUint16(44, true), ph: [] };
    for (let i = 0; i < h.phnum; i++) {
      const o = h.phoff + i * h.phentsize;
      h.ph.push({ type: d.getUint32(o, true), off: d.getUint32(o + 4, true), va: d.getUint32(o + 8, true),
        filesz: d.getUint32(o + 16, true), memsz: d.getUint32(o + 20, true), flags: d.getUint32(o + 24, true) });
    }
    return h;
  };
  /** Map an image's PT_LOAD segments at `bias` (0 for ET_EXEC). Returns its PHDR address and top. */
  const loadImage = (elf, h, bias) => {
    let top = 0, phdr = 0;
    for (const ph of h.ph) {
      if (ph.type === 6) phdr = ph.va + bias;                             // PT_PHDR
      if (ph.type !== 1) continue;                                        // PT_LOAD
      const va = (ph.va + bias) >>> 0;
      mapRange(va, va + ph.memsz, (ph.flags & 2) !== 0);
      // As the kernel maps it (fs/binfmt_elf.c elf_map, padzero): the FILE by whole pages, from
      // p_offset - pageoff(p_vaddr) at p_vaddr's page; bytes past the end of the file read 0, and past
      // p_filesz the rest of its page is cleared only for a segment with a bss. Outline 2026's 64-byte
      // Sea of Holes gives a p_offset (D44h) beyond its own end: the page holds its code all the same.
      const po = va & 0xfff, from = ph.off - po;
      if (from >= 0 && ph.filesz) {
        const fileEnd = va + ph.filesz, pageEnd = Math.min(va + Math.max(ph.memsz, ph.filesz) + 0xfff, (fileEnd + 0xfff) & ~0xfff) >>> 0;
        mapRange(va - po, pageEnd, (ph.flags & 2) !== 0);
        for (let a = va - po, k = from; a < pageEnd; a += PAGE, k += PAGE) {   // a page at a time, not a walk of the map per byte
          const at = phys(a), n = Math.min(PAGE, pageEnd - a), have = Math.min(n, Math.max(0, elf.length - k));
          if (have) mem.u8.set(elf.subarray(k, k + have), at);
          if (have < n) mem.u8.fill(0, at + have, at + n);
        }
        if (ph.memsz > ph.filesz) for (let a = fileEnd; a < pageEnd; a++) mem.u8[phys(a)] = 0;
      } else for (let k = 0; k < ph.filesz; k++) mem.u8[phys(va + k)] = elf[ph.off + k];
      if (!phdr && ph.off <= h.phoff && h.phoff < ph.off + ph.filesz) phdr = va + (h.phoff - ph.off);
      top = Math.max(top, va + ph.memsz);
    }
    return { phdr: phdr >>> 0, top };
  };
  const span = (h) => {                                                   // the address range an ET_DYN needs
    let lo = Infinity, hi = 0;
    for (const ph of h.ph) if (ph.type === 1) { lo = Math.min(lo, ph.va & ~0xfff); hi = Math.max(hi, ph.va + ph.memsz); }
    return Math.ceil((hi - lo) / PAGE) * PAGE;
  };

  // ---- a.out, the format before ELF (Linux 0.x-1.2, libc 4) ---------------------------------------
  // struct exec: a_info (magic in the low 16 bits), a_text, a_data, a_bss, a_syms, a_entry, a_trsize,
  // a_drsize. As fs/binfmt_aout.c lays it out: ZMAGIC's text starts at file offset 1024 and runs at
  // address 0; QMAGIC's header is part of its text, which runs at 0x1000; OMAGIC/NMAGIC follow a
  // 32-byte header and run at 0. The data follows the text (page-aligned but OMAGIC), then the bss.
  const ZMAGIC = 0x10b, QMAGIC = 0xcc, OMAGIC = 0x107, NMAGIC = 0x108;
  const aoutHeader = (b) => {
    if (b.length < 32) return null;
    const d = new DataView(b.buffer, b.byteOffset, b.byteLength), magic = d.getUint32(0, true) & 0xffff;
    if (![ZMAGIC, QMAGIC, OMAGIC, NMAGIC].includes(magic)) return null;
    return { magic, text: d.getUint32(4, true), data: d.getUint32(8, true), bss: d.getUint32(12, true), entry: d.getUint32(20, true) };
  };
  const loadAout = (b, h, base) => {                                      // base: a library's own address, else per magic
    const txtOff = h.magic === ZMAGIC ? 1024 : h.magic === QMAGIC ? 0 : 32;
    const txtAddr = base !== undefined ? base : h.magic === QMAGIC ? PAGE : 0;
    const datAddr = h.magic === OMAGIC ? txtAddr + h.text : txtAddr + Math.ceil(h.text / PAGE) * PAGE;
    mapRange(txtAddr, txtAddr + h.text, true);                            // writable: libc 4 patches its jump table
    mapRange(datAddr, datAddr + h.data + h.bss, true);
    for (let k = 0; k < h.text; k++) mem.u8[phys(txtAddr + k)] = b[txtOff + k];
    for (let k = 0; k < h.data; k++) mem.u8[phys(datAddr + k)] = b[txtOff + h.text + k];
    return datAddr + h.data + h.bss;
  };
  /** uselib(2): an a.out library at the address its a_entry names, or an ELF with one PT_LOAD at its
   *  own address — how libc 4's crt0 brings in /lib/ld.so, and ld.so the DLL-jump libraries. */
  const uselib = (path) => {
    const b = lx.readFile(path);
    if (!b) return -E.ENOENT;
    const h = aoutHeader(b);
    if (h) { loadAout(b, h, h.entry & 0xfffff000); return 0; }
    try { loadImage(b, elfHeader(b), 0); return 0; } catch { return -E.ENOEXEC; }
  };

  /**
   * Map an ELF32 i386 program — static, or dynamic through its PT_INTERP — and point the CPU at the
   * entry, with the initial stack a kernel builds: argc, argv[], NULL, envp[], NULL, the auxiliary
   * vector, then the strings. A dynamic program's interpreter (/lib/ld-linux.so.2) is read from our
   * file system and started instead; it finds the program through AT_PHDR and AT_ENTRY.
   */
  /** An empty address space: the page directory, the GDT and the TSS mapped for the CPU. */
  const prepareSpace = () => {
    mem.u8.fill(0, PD_BASE, PD_BASE + PAGE);
    // The GDT is read through paging like any other linear address: identity-mapped, supervisor only.
    setPte(GDT_LIN >>> 12, GDT_BASE, true, false);
    for (let i = 0; i < 3; i++) setPte((TSS_LIN >>> 12) + i, TSS_BASE + i * PAGE, true, false);
    mem.u8.fill(0, TSS_BASE, TSS_BASE + IOMAP); mem.u8.fill(0xff, TSS_BASE + IOMAP, TSS_BASE + TSS_LIMIT + 1); lx.ioKept = null;   // every port closed
    dv.setUint16(TSS_BASE + 0x66, IOMAP, true);
    mem.u8.fill(0, GDT_BASE, GDT_BASE + GDT_ENTRIES * 8);
    lx.mmapNext = MMAP_BASE;
    lx.lazy = [];
    lx.elfMaps = [];
  };
  /** Into ring 3 at `eip` with the stack at `sp`: flat segments, paging on. `fs`: a selector of its own
   *  (Win32's TEB) instead of the flat data one. */
  const enterUser = (eip, sp, { fs = USER_DS } = {}) => {
    setDesc(USER_CS >> 3, 0, 0xfffff, 0xfa, 0xc0);                       // code, DPL 3, 4 GiB, 32-bit
    setDesc(USER_DS >> 3, 0, 0xfffff, 0xf2, 0xc0);                       // data, DPL 3
    cpu.tr.sel = 0x80; cpu.tr.base = TSS_LIN; cpu.tr.limit = TSS_LIMIT;
    cpu.gdtr.base = GDT_LIN; cpu.gdtr.limit = GDT_ENTRIES * 8 - 1;
    cpu.idtr.base = 0; cpu.idtr.limit = 0;                               // INT 80h and faults never reach it
    mem.setA20(true); machine.rec.setMask(mem.mask);
    cpu.setCR3(PD_BASE);
    cpu.setCR0((cpu.cr0 | 0x80000001) >>> 0);                            // PE + PG
    machine.rec.reset();
    cpu._cpl = 3;
    for (const s of [0, 2, 3, 5]) cpu.setSeg(s, USER_DS);                 // ES SS DS GS
    cpu.setSeg(4, fs);
    cpu.setSeg(1, USER_CS);
    cpu.reg.fill(0); cpu.reg[4] = sp >>> 0;
    cpu.eip = eip >>> 0;
    cpu.flags = 0x0002;                     // IF clear: no device interrupts reach a program here
    lx.done = false; lx.status = 0; lx.signal = 0;
  };
  // For the other personalities on this process machinery (src/win32): the address space, by hand.
  Object.assign(lx, { prepareSpace, enterUser, mapRange, setDesc, PAGE, USER_DS });

  // ---- WebAssembly (WASI) -------------------------------------------------------------------------
  // A WASI program is a process like the others: its pid, descriptors, directory and signals are the
  // kernel's. What runs on the CPU is three instructions -- mov eax, WASM_TRAP / int 80h / jmp back --
  // and the trap runs the module (lx.wasm, the process's own), whose WASI calls are this kernel's
  // system calls (src/wasi.js) on a buffer of the process's address space.
  // Compiling and instantiating: at once, or -- in a page (lx.wasmAsync), for a module over SYNC_MAX
  // bytes, which Chrome refuses to compile or instantiate on the main thread ("disallowed ... larger
  // than 8MB") -- in the background, the call that needs it waiting (BLOCK) meanwhile: execve until the
  // module is compiled, the process's first step until it is instantiated. A module is compiled once,
  // kept with its bytes (a file of the image's, shared until written).
  const SYNC_MAX = 4 << 20;
  const wasmModules = new WeakMap();
  const later = (promise, done) => { promise.then((v) => done(v, null), (e) => done(null, e)).finally(() => { machine.blocked = false; }); };
  const wasmModule = (bytes) => {
    let m = wasmModules.get(bytes);
    if (!m && (!lx.wasmAsync || bytes.length <= SYNC_MAX)) { m = { module: new WebAssembly.Module(bytes) }; wasmModules.set(bytes, m); }
    if (!m) { m = {}; wasmModules.set(bytes, m); later(WebAssembly.compile(bytes), (mod, e) => { m.module = mod; m.error = e; }); }
    if (m.error) throw m.error;
    return m.module || BLOCK;
  };
  /** A page compiles the program it starts with before lx.load (which cannot wait). */
  /** The machine's loop, after each slice: while a WebAssembly process goes on (PAUSE), await it. */
  lx.settle = async () => { while (machine.pending) { const p = machine.pending; machine.pending = null; await p; } };
  lx.prepareWasm = async (bytes) => { if (isWasm(bytes) && !wasmModules.get(bytes)) wasmModules.set(bytes, { module: await WebAssembly.compile(bytes) }); };
  const loadWasm = (bytes, argv, envp) => {
    const module = wasmModule(bytes);                                    // a module that does not compile is no program
    if (module === BLOCK) throw new Error(`mirage-linux: ${argv[0]}: compile it first (lx.prepareWasm)`);
    prepareSpace();
    mapRange(WASM_CODE, WASM_CODE + PAGE, false);
    mem.u8.set([0xb8, 0, 0, 0, WASM_TRAP >>> 24, 0xcd, 0x80, 0xeb, 0xf7], phys(WASM_CODE));
    mapRange(WASM_BUF, WASM_BUF + WASM_BUF_SIZE, true);
    mapRange(STACK_TOP - PAGE, STACK_TOP, true);
    lx.brkStart = lx.brk = WASM_BUF + WASM_BUF_SIZE;
    // The directories WASI gives a program (preopens), from 3 on; whatever the parent left there is
    // closed. wasi-libc (preview 1) has no working directory of its own: it takes every path, absolute or
    // not, to the preopen whose name is its longest prefix, the last given among equals. So: 3 "/", the
    // root; 4 ".", the working directory, which a relative path finds; and each of the root's own
    // directories by its name ("/etc", "/usr"...), so that an absolute path finds the root -- all but
    // those the working directory has a namesake of, where a relative path must win.
    const pre = [['/', '/'], ['.', lx.cwd]];
    if (lx.cwd !== '/') {
      const names = (p) => dirNames({ path: p, node: getNode(p) }).names.filter((n) => n !== '.' && n !== '..');
      const here = new Set(names(lx.cwd));
      for (const n of names('/')) { const r = resolve('/' + n), d = r && getNode(r); if (d && d.dir && !here.has(n)) pre.push(['/' + n, '/' + n]); }
    }
    pre.forEach(([, dir], i) => {
      const fd = 3 + i, r = doOpen(dir, 0x10000);
      if (r >= 0 && r !== fd) { fds[fd] = fds[r]; delete fds[r]; }
      lx.cloexec.delete(fd);
    });
    const k = {
      sys: (n, ...a) => {
        let r;
        try { r = SYS[n](...a.map((x) => x >>> 0)); } catch (e) { if (typeof e === 'number') r = -e; else throw e; }
        if (r !== BLOCK) lx.wake = null;                                 // as lx.syscall: a wait's deadline is its own
        return r === undefined ? 0 : r;
      },
      BLOCK, jspi: !!lx.wasmWait && typeof WebAssembly.Suspending === 'function', va: WASM_BUF, size: WASM_BUF_SIZE, preopens: pre.map(([name], i) => [3 + i, name]),
      trace: lx.wasiTrace,
      put: (off, b) => wrBytes(WASM_BUF + off, b),
      get: (off, n) => rdBytes(WASM_BUF + off, n),
      // A sleep moves the guest's clock on (src/wasi.js runs to its end in one call: nobody else runs
      // meanwhile); on the wall clock, it waits.
      sleep: (secs) => {
        if (!lx.realTime) { cpu.cycles += Math.ceil(secs * (machine.cyclesPerSecond || 1e8)); return; }
        const until = lx.mono() + secs; while (lx.mono() < until) { /* the wall clock */ }
      },
    };
    const w = wasiImports(k, argv, envp);
    let pending = null, run = null, outcome = null;
    const ws = w.waiting;
    const end = (o) => {                                                 // the module's end: an exit, or a trap
      if (o.error && !(o.error instanceof WebAssembly.RuntimeError || o.error instanceof RangeError || o.error instanceof WebAssembly.LinkError)) throw o.error;
      if (o.error) { out(2, new TextEncoder().encode(`${argv[0]}: wasm: ${o.error.message}\n`)); exit(0, 6); return undefined; }
      exit(o.code); return undefined;
    };
    // The machine's loop awaits machine.pending: the module runs on (resumed by `go`) until it waits
    // again or ends, the process still the one on the CPU.
    const pause = (go) => {
      machine.pending = new Promise((res) => { ws.onPause = () => { ws.onPause = null; res(); }; });
      if (go) go();
      return PAUSE;
    };
    lx.wasm = () => {
      if (lx.wasmAsync && bytes.length > SYNC_MAX && !(pending && pending.inst)) {
        if (!pending) { pending = {}; later(WebAssembly.instantiate(module, w.imports), (inst, e) => { pending.inst = inst; pending.error = e; }); }
        if (pending.error) { out(2, new TextEncoder().encode(`${argv[0]}: wasm: ${pending.error.message}\n`)); exit(0, 6); return undefined; }
        if (!pending.inst) return BLOCK;
      }
      if (w.jspi) {
        if (outcome) return end(outcome);
        if (!run) {
          const inst = pending ? pending.inst : new WebAssembly.Instance(module, w.imports);
          w.bind(inst);
          const settle = (o) => { outcome = o; ws.attempt = null; machine.blocked = false; if (ws.onPause) ws.onPause(); };
          run = WebAssembly.promising(inst.exports._start || inst.exports._initialize)().then(() => settle({ code: 0 }), (e) => settle(e instanceof WasiExit ? { code: e.code } : { error: e }));
          return ws.attempt ? BLOCK : pause();                              // it waits as any process does, or it has ended
        }
        const r = ws.attempt();                                          // what it waits for, tried again
        if (r === WAIT) return BLOCK;
        ws.attempt = null;
        const resume = ws.resume;
        return pause(() => resume(r));
      }
      let code = 0;
      try {
        const inst = pending ? pending.inst : new WebAssembly.Instance(module, w.imports);
        w.bind(inst);
        if (inst.exports._start) inst.exports._start();
        else if (inst.exports._initialize) inst.exports._initialize();
      } catch (e) {
        if (e instanceof WasiExit) code = e.code;
        else if (e instanceof WebAssembly.RuntimeError || e instanceof RangeError || e instanceof WebAssembly.LinkError) {
          out(2, new TextEncoder().encode(`${argv[0]}: wasm: ${e.message}\n`));
          exit(0, 6); return;                                           // a trap: SIGABRT, as wasmtime ends
        } else throw e;
      }
      exit(code);
    };
    enterUser(WASM_CODE, STACK_TOP - 16);
    lx.exe = norm(argv[0] || '/a.wasm');
  };

  // ---- node in HLE --------------------------------------------------------------------------------
  // The node command made in JavaScript (src/node): a process like the others, its x86 side the same
  // trampoline as a WebAssembly program's, its script run by the host's engine in a Worker that waits at
  // each system call (src/node/worker.js). The trap serves the call the Worker asks for -- or waits for
  // the Worker to ask (PAUSE: the machine's loop awaits it, nobody else runs meanwhile), or waits in the
  // kernel as any call does (BLOCK). In Node, the trap waits on Atomics itself a moment before pausing.
  // How long a page watches for a node's next call after serving one (the host's own `SPIN_US`, else 300 µs).
  const SPIN_MS = typeof window === 'undefined' ? 0 : (typeof window.SPIN_US === 'number' ? window.SPIN_US : 300) / 1000;
  // ...and how long it serves one before the page has its turn: a program that asks the time again and again
  // while it waits for its next frame (DOOM's TryRunTics, compiled by PRISM) always had a next call to serve,
  // and the page froze.
  const SERVE_MS = typeof window === 'undefined' ? Infinity : 8;
  // Several nodes at once (a worker thread is one, src/node/threads.js): one that runs its JavaScript no
  // longer holds the machine (PAUSE) -- it waits as a call that waits does (BLOCK), the others served
  // meanwhile, and when every process waits the machine waits for any of them to call (lx.nodesBusy).
  // Holding it, a parent spinning on Atomics.wait for its worker's progress (pino's thread-stream at its
  // end) never let the worker's write through.
  const nodes = () => [lx.wasm, ...lx.procs.map((p) => p.wasm)].filter((h) => h && h.ctrl);   // a node not started yet too: it is to run
  const nodeCtrls = () => nodes().map((h) => h.ctrl()).filter(Boolean);
  // A node that asked a call its turn has not served yet, or ended and is not reaped: not waiting,
  // whatever it answered on its last turn (BLOCK, its JavaScript running then). Counted as waiting,
  // FreeCiv's client compiled by PRISM had its call left while the clock went to the server's next
  // deadline, every second, to the run's end; and a parent in waitpid saw its child's end 10 s late.
  lx.nodeAsks = () => nodes().some((h) => { const c = h.ctrl(), s = c && Atomics.load(c, 0); return s === NODE_DONE || s === NODE_FAIL || (s === NODE_REQ && !h.waits); });
  lx.nodesBusy = () => {
    const busy = nodeCtrls().filter((c) => Atomics.load(c, 0) === NODE_RUN);
    if (!busy.length) return null;
    let timer = null;
    const waits = busy.map((c) => { const r = Atomics.waitAsync(c, 0, NODE_RUN); return r.async ? r.value : Promise.resolve(); });
    // ...or the first deadline: in real time when it comes (10 ms at most: input may come); on the
    // guest's clock, the host's time the busy processes spent computing taken as the guest's, up to
    // that deadline -- they are the ones running. Taken to the deadline at once, a shell's `sleep 25`
    // ended in milliseconds while FreeCiv's client, compiled by PRISM, had not reached its first call.
    const due = firstWake(), t0 = performance.now();
    const charge = () => {
      if (lx.realTime) return;
      const cps = machine.cyclesPerSecond || 1e8, at = Math.min(due === Infinity ? Infinity : Math.ceil(due * cps), cpu.cycles + Math.ceil((performance.now() - t0) / 1000 * cps));
      if (cpu.cycles < at) cpu.cycles = at;
    };
    waits.push(new Promise((res) => { timer = setTimeout(res, lx.realTime ? Math.max(0, Math.min(10, due * 1000 - lx.mono() * 1000)) : 5); }));
    return Promise.race(waits).finally(() => { clearTimeout(timer); charge(); });
  };
  // An HLE process: a node (src/node) or a PRISM program (src/prism/worker.js), its file's kind; a PRISM
  // program's Worker is given its file (a copy), a node's knows its own code.
  const loadNode = (argv, envp, file) => {
    const kind = hleKind(file);
    prepareSpace();
    mapRange(WASM_CODE, WASM_CODE + PAGE, false);
    mem.u8.set([0xb8, 0, 0, 0, WASM_TRAP >>> 24, 0xcd, 0x80, 0xeb, 0xf7], phys(WASM_CODE));
    mapRange(WASM_BUF, WASM_BUF + NODE_BUF_SIZE, true);
    mapRange(STACK_TOP - PAGE, STACK_TOP, true);
    lx.brkStart = lx.brk = WASM_BUF + NODE_BUF_SIZE;
    const canBlock = !lx.nodeAsync && typeof window === 'undefined';
    let w = null;
    const copyIn = (bytes) => { for (let i = 0; i < bytes.length;) { const a = WASM_BUF + i, p = phys(a), n = Math.min(bytes.length - i, 0x1000 - (a & 0xfff)); mem.u8.set(bytes.subarray(i, i + n), p); if (mem.codePage[a >>> 12]) mem._dirty(a, n); i += n; } };
    // A paused machine is woken by its Worker's next call, by a signal (lx.poke: ^C on a program that computes),
    // or when an alarm falls due.
    const pause = () => {
      const r = Atomics.waitAsync(w.ctrl, 0, NODE_RUN), t0 = performance.now(), due = firstWake();
      let timer = null;
      const wakes = [r.async ? r.value : Promise.resolve(), w.failure, new Promise((res) => { lx.poke = res; })];
      if (due !== Infinity) wakes.push(new Promise((res) => { timer = setTimeout(res, Math.max(0, Math.min(1e9, (due - lx.mono()) * 1000))); }));
      machine.pending = Promise.race(wakes).finally(() => { lx.poke = null; clearTimeout(timer); if (due !== Infinity) charge(t0); });
      return PAUSE;
    };
    // The guest's clock stands still while a Worker computes alone: an alarm it set needs the time it took.
    const charge = (t0) => { if (!lx.realTime) cpu.cycles += Math.ceil((performance.now() - t0) / 1000 * (machine.cyclesPerSecond || 1e8)); };
    /*
     * Signals of an HLE process. No frame can be built in a JavaScript program: a caught signal the mask lets
     * through sets its bit in two words of the control block (10: signals 1-32, 11: 33-64), which the program looks
     * at after each call and at its loops' back edges, and it runs its own handler (src/prism/worker.js signals).
     * Defaults are taken here, computing or not. `call`: the number of its call that waits, answered -EINTR, or
     * -512 (Linux's ERESTARTSYS) when it is to be made again after the handler. Returns that answer, 0 when the
     * process has ended, undefined when nothing was taken.
     */
    const once = new Map();                                              // SA_RESETHAND: what a reset handler was, while its bit is not taken
    const takeHle = (call) => {
      let ans;
      for (let s; (s = deliverable());) {
        lx.sigPend.delete(s);
        const h = lx.sigHandlers[s] || 0, info = lx.sigInfo[s] || { flags: 0 }, [lo, hi] = bitOf(s);
        if (h === 1 || (h === 0 && DEFAULT_IGNORE.has(s))) continue;
        if (h === 0) { exit(0, s); return 0; }
        ans ??= (info.flags & SA_RESTART) && RESTARTABLE.has(call) ? -512 : -E.EINTR;
        if (info.flags & SA_RESETHAND) { once.set(s, [h, info]); lx.sigHandlers[s] = 0; lx.sigInfo[s] = undefined; }
        Atomics.or(w.ctrl, 10, lo); Atomics.or(w.ctrl, 11, hi);
      }
      if (ans !== undefined && call !== undefined) { lx.wake = null; if (lx.sigSaved) { lx.sigBlocked = lx.sigSaved; lx.sigSaved = null; } }   // sigsuspend's own mask ends with it
      return ans;
    };
    // A mask that now blocks a signal whose bit is set, not looked at yet: it is pending again.
    const untake = () => {
      for (let s = 1; s <= 64; s++) {
        const [lo, hi] = bitOf(s), i = lo ? 10 : 11, b = lo || hi;
        if (!(Atomics.load(w.ctrl, i) & b) || !blockedSig(lx.sigBlocked, s)) continue;
        Atomics.and(w.ctrl, i, ~b); lx.sigPend.add(s);
        if (once.has(s)) { const [h, info] = once.get(s); lx.sigHandlers[s] = h; lx.sigInfo[s] = info; }
      }
      once.clear();
    };
    const handler = () => {
      if (!w) {
        // A PRISM program that draws gets a display where the kernel has a screen (lx.onDisplay: the page's); headless, none.
        w = startNode({ argv, envp, exe: lx.exe, base: WASM_BUF, size: NODE_BUF_SIZE, ...(kind === 'prism' ? { kind, bytes: file.slice(), ...(lx.onDisplay && prismDraws(file) ? { onDisplay: (d) => lx.onDisplay && lx.onDisplay(d), font: machine.font || null } : {}),
          // One with Windows' windows: the fonts and the desktop of the page's (lx.win32Desk), or none.
          ...(lx.onDisplay && prismWin32(file) ? { win32: lx.win32Desk || (async () => ({ fonts: {}, desk: null })) } : {}) } : {}) });
        if (w.error) { out(2, new TextEncoder().encode(`${argv[0]}: ${w.error}\n`)); w = null; exit(1); return undefined; }
      }
      const c = w.ctrl;
      let served = false;
      const since = SERVE_MS === Infinity ? 0 : performance.now();
      for (;;) {
        const s = Atomics.load(c, 0);
        if (served && SERVE_MS !== Infinity && performance.now() - since > SERVE_MS) return lx.procs.length ? BLOCK : pause();   // its call, if any, at the next turn
        if (s === NODE_RUN) {
          checkAlarm(); checkTimers();
          if (lx.sigPend.size && takeHle() === 0) return undefined;     // it computes: its default ends it, a handler's bit waits for it to look
          // Other nodes run meanwhile, and so does every process that has not just been found waiting (blockRun): a program
          // computing in the background kept its shell from running on.
          if (nodes().length > 1 || lx.blockRun < lx.procs.length) {
            if (served) { const t = performance.now(); while (Atomics.load(c, 0) === NODE_RUN && performance.now() - t < 0.3); served = false; if (Atomics.load(c, 0) !== NODE_RUN) continue; }
            return BLOCK;
          }
          if (canBlock) { const t0 = performance.now(); if (Atomics.wait(c, 0, NODE_RUN, 50) !== 'timed-out') continue; if (firstWake() !== Infinity) charge(t0); }
          // A page cannot block: a call served, it watches a moment for the next one (npm makes tens of
          // thousands, most within microseconds of the last) rather than give the thread back and be woken
          // through Atomics.waitAsync and the machine's loop, two tasks of the page's each time.
          if (served && SPIN_MS) { const t = performance.now(); while (Atomics.load(c, 0) === NODE_RUN && performance.now() - t < SPIN_MS); served = false; if (Atomics.load(c, 0) !== NODE_RUN) continue; }
          return pause();
        }
        if (s === NODE_DONE) { const code = c[9]; exit(code & 0xff); return undefined; }
        if (s === NODE_FAIL) { out(2, w.buf.slice(0, c[9])); exit(70); return undefined; }
        // NODE_REQ: the call, its buffer copied in and out around it.
        const top = c[8];
        let sw = lx.switches;
        if (top) copyIn(w.buf.subarray(0, top));
        let r;
        const n = c[1], a = c[2] >>> 0, b = c[3] >>> 0, d = c[4] >>> 0;
        try {
          if (n === NODE_SPAWN) r = spawnFor(rdStr(a), strings(b), strings(d), c[5] ? rdStr(c[5] >>> 0) : null, Array.from({ length: c[7] >>> 0 }, (_, i) => rd32((c[6] >>> 0) + 4 * i) | 0));
          else if (n === NODE_WAIT) { r = poll(a, b, c[4] | 0); if (r === BLOCK && lx.zombies.size) r = -E.EINTR; }   // a child ended: the loop goes to see
          else if (n === NODE_FETCH) r = fetchFor(rdStr(a));
          else if (n === 2 || n === 190 || n === 120) r = -E.ENOSYS;       // fork, vfork, clone: a JavaScript process's state is in its frames
          else r = SYS[n] ? SYS[n](a, b, d, c[5] >>> 0, c[6] >>> 0, c[7] >>> 0) : -E.ENOSYS;
        }
        catch (e) { if (typeof e === 'number') r = -e; else throw e; }
        if (r === BLOCK) {                                               // in the kernel: its REQ stays, tried at each turn, until a signal
          if (lx.sigPend.size && deliverable()) leftOver(n, a, b, d, c[5] >>> 0);
          const by = lx.sigPend.size ? takeHle(n) : undefined;
          if (by === 0) return undefined;
          if (by === undefined) { handler.waits = true; return BLOCK; }
          r = by;
        }
        lx.wake = null;
        if (n === NODE_SPAWN) sw = lx.switches;                           // it ran the child's execve, and came back
        if (!lx.done && lx.switches === sw) {
          if (n === 175 || n === 126) untake();
          if (lx.sigPend.size) takeHle();
        }
        if (lx.switches !== sw || lx.done) return undefined;               // it ended this process (kill, exit)
        if (top) w.buf.set(rdBytes(WASM_BUF, top));
        c[9] = r === undefined ? 0 : r; handler.waits = false; Atomics.store(c, 0, NODE_RUN); Atomics.notify(c, 0);
        served = true; lx.blockRun = 0;                                    // what the call did may end another's wait
      }
    };
    handler.end = () => { if (w) { w.end(); w = null; } };
    handler.ctrl = () => (w ? w.ctrl : null);
    lx.wasm = handler;
    enterUser(WASM_CODE, STACK_TOP - 16);
    lx.exe = norm(argv[0] || (kind === 'prism' ? '/a.out' : '/usr/bin/node'));
  };

  /** The file that runs when `bytes` is started: a script's `#!` interpreter (a Docker image's entry is often one),
   *  itself perhaps a script, else `bytes`; null when an interpreter is missing. What it is says which CPU to set up. */
  lx.entryOf = (bytes, depth = 4) => {
    if (!bytes || bytes[0] !== 0x23 || bytes[1] !== 0x21 || !depth) return bytes;
    const line = new TextDecoder().decode(bytes.subarray(2, 256)).split('\n')[0];
    return lx.entryOf(lx.readFile(line.trim().split(/\s+/)[0]), depth - 1);
  };

  lx.load = (elf, argv = ['a.out'], envp = []) => {
    lx.args = argv;
    lx.wasm = null;
    if (isWasm(elf)) return loadWasm(elf, argv, envp);
    if (hleKind(elf)) return loadNode(argv, envp, elf);
    // A script started first, as execve starts one: its #! interpreter, with the script's path among the
    // arguments (a Docker image's entry is often one: node's docker-entrypoint.sh).
    if (elf[0] === 0x23 && elf[1] === 0x21) {
      let line = ''; for (let i = 2; i < elf.length && elf[i] !== 10 && i < 256; i++) line += String.fromCharCode(elf[i]);
      const [interp, ...rest] = line.trim().split(/\s+/), ib = lx.readFile(interp);
      if (!ib) throw new Error(`mirage-linux: ${argv[0]}: its interpreter ${interp} is not here`);
      return lx.load(ib, [interp, ...(rest.length ? [rest.join(' ')] : []), argv[0], ...argv.slice(1)], envp);   // and /proc/self/exe is the interpreter's
    }
    prepareSpace();
    const ah = aoutHeader(elf);
    const h = ah ? null : elfHeader(elf);
    const bias = h && h.type === 3 ? PIE_BASE : 0;
    const main = h ? loadImage(elf, h, bias) : { phdr: 0, top: loadAout(elf, ah) };
    if (h) lx.elfMaps = [{ at: bias, data: elf }];                        // the program first: its copies of libc's data win
    // The break starts at the end of the BSS itself, not at its page's end: Linux 2.0 to 2.6 set
    // start_brk = brk = elf_brk (binfmt_elf.c; set_brk aligns only the mapping). libc5's malloc asks
    // brk(&end) and takes anything else for a refusal — gcc 2.7.2 said "virtual memory exhausted".
    lx.brkStart = lx.brk = main.top >>> 0;
    const entry = ((h ? h.entry : ah.entry) + bias) >>> 0;
    let start = entry, interpBase = 0;
    const pin = h && h.ph.find((ph) => ph.type === 3);                    // PT_INTERP
    if (pin) {
      let name = ''; for (let k = pin.off; elf[k]; k++) name += String.fromCharCode(elf[k]);
      const ib = lx.readFile(name);
      if (!ib) throw new Error(`mirage-linux: the program's interpreter ${name} is not in the file system`);
      const ih = elfHeader(ib);
      interpBase = lx.mmapNext; lx.mmapNext += span(ih);
      loadImage(ib, ih, interpBase);
      start = (ih.entry + interpBase) >>> 0;
    }

    // The stack, and what a kernel leaves on it.
    mapRange(STACK_TOP - STACK_SIZE, STACK_TOP, true);
    let sp = STACK_TOP;
    const pushStr = (s) => { const b = new TextEncoder().encode(s + '\0'); sp -= b.length; for (let i = 0; i < b.length; i++) mem.u8[phys(sp + i)] = b[i]; return sp; };
    const execfn = pushStr(argv[0] || '');
    // The strings as the kernel lays them (create_elf_tables): argv's and then envp's, one after the other
    // in their order, upward. libuv (node) takes argv[0] to the end of the last argument as one block --
    // pushed one by one downward, they were reversed, and node stopped at uv_setup_args's assertion.
    const pushStrs = (list) => {
      const bufs = list.map((x) => new TextEncoder().encode(x + '\0'));
      sp -= bufs.reduce((n, b) => n + b.length, 0);
      const out = []; let at = sp;
      for (const b of bufs) { out.push(at); for (let i = 0; i < b.length; i++) mem.u8[phys(at + i)] = b[i]; at += b.length; }
      return out;
    };
    const envAddrs = pushStrs(envp);
    const argAddrs = pushStrs(argv);
    const platform = pushStr('i686');
    sp -= 16; const random = sp;
    for (let i = 0; i < 16; i++) mem.u8[phys(random + i)] = (i * 73 + 41) & 0xff;   // AT_RANDOM: fixed, so runs repeat
    sp &= ~15;
    const auxv = [[3, main.phdr], [4, h ? h.phentsize : 32], [5, h ? h.phnum : 0], [6, PAGE], [7, interpBase], [8, 0], [9, entry],
      [11, 0], [12, 0], [13, 0], [14, 0], [16, 0], [17, 100], [23, 0], [25, random], [15, platform], [31, execfn], [0, 0]];
    let words = [argv.length, ...argAddrs, 0, ...envAddrs, 0, ...auxv.flat()];
    // a.out has no auxiliary vector, and its crt0 takes argv and envp as POINTERS to the arrays above
    // them (create_aout_tables): argc, &argv[0], &envp[0], argv[], NULL, envp[], NULL.
    if (ah) {
      const arrays = [...argAddrs, 0, ...envAddrs, 0];
      sp -= arrays.length * 4; sp &= ~15;
      for (let i = 0; i < arrays.length; i++) dv.setUint32(phys(sp + i * 4), arrays[i] >>> 0, true);
      words = [argv.length, sp, sp + (argAddrs.length + 1) * 4];
    }
    sp -= words.length * 4; sp &= ~15;
    for (let i = 0; i < words.length; i++) dv.setUint32(phys(sp + i * 4), words[i] >>> 0, true);

    // Flat segments, paging, ring 3.
    enterUser(start, sp);
    lx.exe = norm(argv[0] || '/a.out');
  };

  // ---- ending ------------------------------------------------------------------------------------
  const exit = (status, signal = 0) => {
    if (lx.wasm && lx.wasm.end) lx.wasm.end();                           // an HLE node's Worker ends with its process
    // A thread with others in its address space: exit ends it alone (the pages are theirs too); a
    // signal that kills it kills them all, as a thread group dies on Linux.
    if (lx.procs.some((q) => q.vm === lx.vm)) {
      if (!signal) { lx.exitThread(status); return; }
      for (let i = lx.procs.length - 1; i >= 0; i--) if (lx.procs[i].vm === lx.vm) { if (lx.procs[i].pid === lx.rootPid) lx.rootPid = lx.pid; lx.procs.splice(i, 1); }
    }
    if (lx.pid !== lx.rootPid && lx.procs.length) {                      // not the first process: another runs
      const pid = lx.tgid ?? lx.pid, ppid = lx.ppid, code = signal ? signal & 0x7f : (status & 0xff) << 8;
      semUndo(pid);
      const had = watchers.size ? [...new Set(fds)] : []; closeAll(); had.forEach(letGo);
      releasePages(lx.pages);
      const parent = lx.procs.find((q) => q.pid === ppid);
      (parent ? parent.zombies : lx.orphans).set(pid, code);
      if (parent) post(parent, 17);                                      // SIGCHLD
      switchTo(lx.procs.shift());
      return;
    }
    for (const q of lx.procs) { releasePages(q.pages); if (q.wasm && q.wasm.end) q.wasm.end(); }   // the first process ends the run, as PID 1 does a container's
    lx.procs.length = 0;
    lx.done = true; lx.status = signal ? 128 + signal : status & 0xff; lx.signal = signal;
    cpu.halted = true;
    machine.rec.stop && machine.rec.stop();
  };
  lx.exit = (status, signal = 0) => exit(status, signal);
  // exit_group: the process ends, its threads with it (libc's exit and _exit; exit alone ends only its thread).
  lx.exitGroup = (status) => { for (let i = lx.procs.length - 1; i >= 0; i--) if (lx.procs[i].vm === lx.vm) { if (lx.procs[i].pid === lx.rootPid) lx.rootPid = lx.pid; lx.procs.splice(i, 1); } exit(status); };                // ExitProcess (src/win32); a signal's end (src/cpu64/linux64.js)
  lx.fault = (n, err) => {
    // The stack grows on demand, as a kernel grows it: a page fault anywhere in its 8 MiB maps the
    // page and the instruction runs again. gcc's memcpy-1 keeps two 1 MiB arrays there.
    const cr2 = cpu.cr2 >>> 0;
    if (n === 14 && !(err & 1) && cr2 < STACK_TOP && cr2 >= STACK_TOP - STACK_MAX) { mapPage(cr2 >>> 12, true); return; }
    // Memory reserved and committed on first touch (src/win32: an image's SizeOfImage, a stack).
    if (n === 14 && !(err & 1) && !lx.pages.has(cr2 >>> 12) && commit(cr2 >>> 12)) return;
    const sig = n === 0 ? SIG.SIGFPE : n === 6 ? SIG.SIGILL : n === 16 || n === 19 ? SIG.SIGFPE : SIG.SIGSEGV;
    lx.faultInfo = { n, err, eip: cpu.eip >>> 0, cr2: cpu.cr2 >>> 0, esp: cpu.reg[4] >>> 0, code: (() => { try { return Array.from(lx.rdBytes(cpu.eip >>> 0, 12)); } catch { return []; } })(), top: (() => { try { return lx.rdBytes(cpu.reg[4] >>> 0, 4).reduce((v, b, i) => v | (b << (8 * i)), 0) >>> 0; } catch { return 0; } })() };
    const h = lx.sigHandlers[sig] || 0;
    if (h > 1 && !blockedSig(lx.sigBlocked, sig)) { setupFrame(sig, h, r0Now()); return; }   // the program's handler (it may longjmp)
    if (lx.hwFault && lx.hwFault(n, err)) return;                        // Win32's (src/win32/index.js)
    exit(0, sig);
  };

  // ---- processes -----------------------------------------------------------------------------------
  // Processes run in turn. The one on the CPU is lx and the machine; the others wait in lx.procs,
  // each saved whole — registers, x87 and SSE state, pages, descriptors, directory, its children's
  // exit codes. A switch happens on a system-call boundary only, where the state is whole: when a
  // call blocks (the process tries it again on its next turn), when a call returns after the
  // quantum is spent, and at nanosleep. fork() makes the child the running one and puts the parent in the
  // queue; the call done, the parent runs on (runParent), as Linux has it. A process that exits leaves its code with its parent; when every process is blocked
  // the machine waits for input, as one blocked process did. DOOM's sndserver reads a pipe that DOOM
  // writes, both running; until this one process ran at a time, a pipeline's left side to its end
  // before its right side started.
  lx.pid = 1; lx.ppid = 0; lx.nextPid = 100; lx.zombies = new Map();
  /*
   * A process's identities, as Linux keeps them: real, effective and saved user and group ids, and its
   * supplementary groups. Root (euid 0) may take any; another process only one of its own three, as
   * kernel/sys.c allows. Nothing checks a file's owner or mode against them (MIRAGE-LINUX's files are
   * all readable and writable): they are what getuid and its kin answer, and what a program refusing
   * to run as root, or dropping root, sees. A Docker image's User sets them (lx.runAs).
   */
  const rootCred = () => ({ ruid: 0, euid: 0, suid: 0, rgid: 0, egid: 0, sgid: 0, groups: [] });
  lx.cred = rootCred();
  /*
   * The file descriptor table is the process's: its threads share it. The running thread works on `fds`;
   * a switch writes it back into the table it shares (lx.fdt), which the next thread of the same process
   * loads -- one runs at a time. A fork's child starts a table of its own (lx.fdt = null: a copy at its
   * first switch). It used to be copied at every switch: what one thread opened, the others never saw.
   */
  lx.fdt = null;
  const shareFds = () => { const t = lx.fdt || (lx.fdt = []); t.length = 0; fds.forEach((f, i) => { t[i] = f; }); return t; };
  lx.tgid = undefined; lx.clearTid = 0; lx.fwait = null;
  lx.vm = 1; let nextVm = 2;                                             // an address space's id: a process's, its threads'
  lx.rootPid = 1; lx.procs = []; lx.orphans = new Map(); lx.sliceStart = 0; lx.blockRun = 0;
  const QUANTUM = () => 0.02 * (machine.cyclesPerSecond || 1e8);         // 20 ms of guest time
  const TLS_A = GDT_BASE + TLS_MIN * 8, TLS_Z = GDT_BASE + (TLS_MIN + TLS_ENTRIES) * 8;
  const snapshot = () => {
    // Where the address space's next mapping goes, its reservations and its break are the process's: the
    // threads put aside keep them as this one leaves them. restore takes them from the thread that ran last
    // only when it shares the space; after another process ran, from the thread's own copy -- which, left
    // behind, gave a Go program run from a shell addresses its other threads had mapped since.
    for (const q of lx.procs) if (q.vm === lx.vm) Object.assign(q, { brkStart: lx.brkStart, brk: lx.brk, mmapNext: lx.mmapNext, lazy: lx.lazy, elfMaps: lx.elfMaps });
    return snap();
  };
  lx.args = []; lx.idle = 0; lx.ran = 0; lx.ranAt = 0; lx.born = 0;
  const ranNow = () => lx.ran + cpu.cycles - lx.ranAt;
  const newborn = () => { lx.ran = 0; lx.ranAt = cpu.cycles; lx.born = lx.mono(); };
  // The I/O permission bitmap is 8 KiB and hardly ever changes: lx.ioKept is a copy equal to what the TSS holds,
  // shared by the threads put aside meanwhile (null once a port is opened or closed). Copied out and in at every
  // switch, it was most of a switch's cost for Unity, whose loader changes threads fifteen thousand times a second.
  const snap = () => ({
    args: lx.args, ran: ranNow(), born: lx.born,                         // /proc: its arguments, cycles run, start
    waitOn: lx.waitOn,
    pid: lx.pid, ppid: lx.ppid, vm: lx.vm, pages: lx.pages, brkStart: lx.brkStart, brk: lx.brk, mmapNext: lx.mmapNext, lazy: lx.lazy, elfMaps: lx.elfMaps, wake: lx.wake,
    fds: shareFds(), cloexec: lx.cloexec, cwd: lx.cwd, exe: lx.exe, sig: lx.sigHandlers.slice(), zombies: lx.zombies,
    sigInfo: lx.sigInfo.slice(), sigBlocked: lx.sigBlocked.slice(), sigPend: new Set(lx.sigPend), sigSaved: lx.sigSaved,
    alarmAt: lx.alarmAt, alarmEvery: lx.alarmEvery, ptimers: lx.ptimers, fpuFrames: lx.fpuFrames, pgid: lx.pgid, sid: lx.sid, ctty: lx.ctty,
    cred: { ...lx.cred, groups: lx.cred.groups.slice() },               // its identities: a fork's child starts with a copy
    tgid: lx.tgid, clearTid: lx.clearTid, fwait: lx.fwait,              // a thread's group, its CLONE_CHILD_CLEARTID word, the futex it waits on
    reg: cpu.reg.slice(), eip: cpu.eip, flags: cpu.flags, seg: Array.from(cpu.seg),
    fst: cpu.fst ? cpu.fst.slice() : null, ftop: cpu.ftop, fsw: cpu.fsw, fcw: cpu.fcw, focc: cpu.focc ? cpu.focc.slice() : null,
    xmm: cpu.xmm ? new Uint8Array(cpu.xmm.u8).slice() : null, mxcsr: cpu.xmm ? cpu.xmm.mxcsr : 0x1f80,   // a thread's own, as Windows saves it
    mm: cpu.mm ? cpu.mm.u8.slice() : null,                               // the MMX registers too (src/mmx.js keeps them beside the x87 stack)
    tls: mem.u8.slice(TLS_A, TLS_Z), io: (lx.ioKept ||= mem.u8.slice(TSS_BASE + IOMAP, TSS_BASE + TSS_LIMIT + 1)),
    hle: lx.hle, hleTable: lx.hleTable,                                  // a Windows process's own DLLs in JavaScript (src/win32)
    wasm: lx.wasm,                                                       // a WebAssembly process's module
    x64: lx.x64Save ? lx.x64Save() : null,                               // an x86-64 process's CPU (src/cpu64/linux64.js)
  });
  const restore = (s) => {
    // Threads share their process's address space (the same lx.vm): its page map is the same object,
    // and where the next mapping goes is the process's, not the thread's.
    const shared = s.vm === lx.vm;
    Object.assign(lx, { args: s.args || [], ran: s.ran || 0, ranAt: cpu.cycles, born: s.born || 0 });
    Object.assign(lx, { pid: s.pid, ppid: s.ppid, pages: s.pages, brkStart: shared ? lx.brkStart : s.brkStart, brk: shared ? lx.brk : s.brk,
      mmapNext: shared ? lx.mmapNext : s.mmapNext, lazy: shared ? lx.lazy : s.lazy || [], elfMaps: shared ? lx.elfMaps : s.elfMaps || [], wake: s.wake ?? null, vm: s.vm,
      cwd: s.cwd, exe: s.exe, sigHandlers: s.sig, zombies: s.zombies,
      sigInfo: s.sigInfo, sigBlocked: s.sigBlocked, sigPend: s.sigPend, sigSaved: s.sigSaved, alarmAt: s.alarmAt, alarmEvery: s.alarmEvery, ptimers: s.ptimers || new Map(), fpuFrames: s.fpuFrames, pgid: s.pgid ?? s.pid, sid: s.sid ?? 1, ctty: s.ctty, cred: s.cred || rootCred(), tgid: s.tgid, clearTid: s.clearTid || 0, fwait: s.fwait || null });
    fds.length = 0; s.fds.forEach((f, i) => { fds[i] = f; }); lx.fdt = s.fds; lx.cloexec = s.cloexec || new Set();
    // Another thread of the same address space: the page tables, the TLB and the translated code are
    // its own already -- remapping a Crinkler intro's 51,000 pages at each switch was 3% of its time.
    if (!shared) installPages(s.pages);
    mem.u8.set(s.tls, TLS_A); if (s.io !== lx.ioKept) { mem.u8.set(s.io, TSS_BASE + IOMAP); lx.ioKept = s.io; }
    if (!shared) cpu.setCR3(cpu.cr3);
    // No machine.rec.reset(): the CR3 load above starts a new epoch, and a translated block is checked
    // against the frames it was built from before it runs again (ROADMAP D8) — another process's code
    // at the same addresses is retranslated, the rest is kept. Dropping everything at each switch made
    // DOOM with its sndserver (switching every few ms) run several times slower.
    cpu.reg.set(s.reg); cpu.eip = s.eip; cpu.flags = s.flags;
    for (let i = 0; i < 6; i++) cpu.setSeg(i, s.seg[i]);
    if (s.fst) { cpu.fst.set(s.fst); cpu.ftop = s.ftop; cpu.fsw = s.fsw; cpu.fcw = s.fcw; cpu.focc.set(s.focc); }
    if (s.xmm) { cpu.xmm.u8.set(s.xmm); cpu.xmm.mxcsr = s.mxcsr ?? 0x1f80; }
    if (s.mm && cpu.mm) cpu.mm.u8.set(s.mm);
    if (s.hle) { lx.hle = s.hle; lx.hleTable = s.hleTable; }
    lx.wasm = s.wasm || null;
    if (lx.x64Restore) lx.x64Restore(s.x64);
    if (s.x64) cpu.tbudget = 0;                                          // an x86-64 process runs next: the i386 slice ends (cpu64 takes the next)
    lx.waitOn = null;                                                    // it runs: its call is made again
    cpu.halted = false; lx.done = false;
  };
  /** Put the running process aside (its pages unmapped, not freed) and run `next`. */
  lx.switches = 0;                                                       // the dispatcher sees whether a call switched
  const switchTo = (next) => {
    lx.switches++;
    restore(next);
    lx.sliceStart = cpu.cycles;
  };
  // Threads held (src/win32's SuspendThread) wait in the queue and are passed over until let go.
  lx.held = new Set();
  lx.yieldTo = () => yieldTo();                                          // src/cpu64/linux64.js: a call that waits gives way
  /** `pid` runs next: put first in the queue, and the running thread gives way at the end of its call. */
  lx.runNext = (pid) => {
    const i = lx.procs.findIndex((q) => q.pid === pid); if (i < 0) return;
    if (i > 0) lx.procs.unshift(lx.procs.splice(i, 1)[0]);
    lx.yieldAfter = true;
  };
  /*
   * A call that waits may say on what (lx.waitOn: a function, true once the call would not wait any more; its `until`,
   * the deadline in guest seconds): its thread, put aside, is passed over until then. Each used to be given the CPU
   * to find that it still waits, and Unity's player has some twenty threads asleep: one block read by its loader
   * thread took fifteen switches instead of two. True again whenever something else may wake it (a signal).
   */
  lx.waitOn = null;
  const asleep = (q) => !!q.waitOn && !q.sigPend.size && !q.waitOn();
  const yieldTo = (pid) => {
    const i = lx.procs.findIndex((q) => (pid === undefined ? !lx.held.has(q.pid) && !asleep(q) : q.pid === pid));
    if (i < 0) return false;
    const me = snapshot(), next = lx.procs.splice(i, 1)[0];
    if (next.vm !== lx.vm) releasePages(lx.pages, false);             // a thread of the same process keeps them
    lx.procs.push(me);
    switchTo(next);
    return true;
  };
  // After a fork the parent runs on until it waits or its quantum ends, the child after it: POSIX promises neither, but
  // `prog & echo $!` read by a program that wants the pid first (Lua's tests) counts on Linux's order.
  lx.forkedBy = null;
  lx.runParent = () => { const p = lx.forkedBy; lx.forkedBy = null; if (p !== null && !lx.done) yieldTo(p); };
  // The clock's preemption: a process that computes without a system call keeps the CPU no longer
  // than its quantum — the kernel takes it back on a timer tick. Between slices the CPU is between
  // two instructions. (Without it, `timeout 2 sh -c 'while :; do :; done'` never ended: the watcher
  // that kills the loop never ran.)
  machine.preempt = () => {
    // The alarm, POSIX timers and another process's kill reach a process that computes without system calls (PHP's
    // max_execution_time loop, ^C on a script's `while true`): taken here, between blocks; one stopped at its int 80h takes them in the call, which knows how it waits.
    if (!lx.done && (lx.alarmAt !== null || lx.ptimers.size || lx.sigPend.size)) {
      checkAlarm(); checkTimers();
      if (lx.sigPend.size && !(lx.x64 && lx.x64.active) && deliverable() && !(rd8(cpu.eip) === 0xcd && rd8(cpu.eip + 1) === 0x80)) takeSignals();
    }
    if (lx.procs.length && !lx.done && cpu.cycles - lx.sliceStart > QUANTUM()) { lx.blockRun = 0; yieldTo(); }
  };
  lx.alive = (pid) => pid === lx.pid || lx.procs.some((q) => q.pid === pid);
  /**
   * A thread of the running process (src/win32's CreateThread, SDL's threads): it shares the address space (lx.vm),
   * starts at `eip` with its stack at `esp`, and its FS descriptor (GDT entry `fsIndex`, the TLS slots a
   * switch saves and restores) based at `fsBase` -- Win32's TEB, a thread's own behind one selector.
   * It waits in the queue; the caller goes on. Returns its id.
   */
  lx.spawnThread = ({ eip, esp, ebp = 0, fsIndex, fsBase }) => {
    const me = snapshot(), tid = lx.nextPid++;
    const t = { ...me, ran: 0, born: lx.mono(), pid: tid, ppid: lx.pid, reg: new Uint32Array(8), eip: eip >>> 0, flags: 0x0002, wake: null,
      fst: me.fst ? new Float64Array(me.fst.length) : null, ftop: 0, fsw: 0, fcw: 0x037f, focc: me.focc ? new Uint8Array(me.focc.length) : null,
      xmm: me.xmm ? new Uint8Array(me.xmm.length) : null, mxcsr: 0x1f80, mm: me.mm ? new Uint8Array(me.mm.length) : null, tls: me.tls.slice() };
    t.reg[4] = esp >>> 0; t.reg[5] = ebp >>> 0;
    if (fsIndex !== undefined) {                                          // its own descriptor in its copy of the TLS slots
      const a = (fsIndex - TLS_MIN) * 8, lim = 0xfff;
      t.tls[a] = lim & 0xff; t.tls[a + 1] = (lim >>> 8) & 0xff; t.tls[a + 2] = fsBase & 0xff; t.tls[a + 3] = (fsBase >>> 8) & 0xff;
      t.tls[a + 4] = (fsBase >>> 16) & 0xff; t.tls[a + 5] = 0xf2; t.tls[a + 6] = 0x40; t.tls[a + 7] = (fsBase >>> 24) & 0xff;
    }
    lx.procs.push(t);
    return tid;
  };
  /** The running thread ends (ExitThread): the next one runs, the address space stays; the last one
   *  ends the process. Its code stays for whoever waits for it (lx.threadExits). */
  lx.threadExits = new Map();
  lx.exitThread = (code) => {
    if (lx.clearTid) { try { wr32(lx.clearTid, 0); } catch { /* unmapped already */ } futexWake(fkey(lx.clearTid), 1); lx.clearTid = 0; }   // CLONE_CHILD_CLEARTID
    lx.threadExits.set(lx.pid, code >>> 0);
    lx.held.delete(lx.pid);
    let next = lx.procs.findIndex((q) => q.vm === lx.vm && !lx.held.has(q.pid));
    if (next < 0) next = lx.procs.findIndex((q) => q.vm === lx.vm);   // only held ones left: one runs all the same
    if (next < 0) { exit(code); return; }                                // the last thread: the process ends
    lx.switches++;
    if (lx.fdt) shareFds();                                              // what it closed or opened stays so for the others
    restore(lx.procs.splice(next, 1)[0]);
    lx.sliceStart = cpu.cycles;
  };
  /** A thread taken out of the queue unfinished (SDL_KillThread, TerminateThread). */
  lx.killThread = (tid) => { const i = lx.procs.findIndex((q) => q.pid === tid); if (i >= 0) lx.procs.splice(i, 1); lx.threadExits.set(tid, 0); };
  /**
   * The whole process ends (ExitProcess), whichever thread asks: its threads with it. The first process's end
   * ends the run; another's (a Windows program's child, lx.newProcess) leaves the others running, its code kept
   * for whoever waits for it (lx.threadExits, by its threads' ids).
   */
  lx.exitProcess = (code) => {
    if (lx.vm === rootVm()) { lx.procs.length = 0; lx.rootPid = lx.pid; exit(code); return; }
    for (let i = lx.procs.length - 1; i >= 0; i--) if (lx.procs[i].vm === lx.vm) { lx.threadExits.set(lx.procs[i].pid, code >>> 0); lx.procs.splice(i, 1); }
    lx.threadExits.set(lx.pid, code >>> 0);
    exit(code);
  };
  // The first process's address space: where the run's own program lives.
  lx.firstVm = null; const rootVm = () => (lx.firstVm ??= lx.vm);
  /**
   * A new process with an address space of its own and nothing in it, its parent put aside answering `ret`
   * to the call it made (src/win32's CreateProcess: the loader then maps the program there). It runs now;
   * its id is returned.
   */
  lx.newProcess = (ret) => {
    rootVm();
    const parent = snapshot(), pid = lx.nextPid++;
    parent.reg[0] = ret >>> 0;
    releasePages(lx.pages, false);
    lx.procs.push(parent);
    lx.pages = new Map(); installPages(lx.pages); cpu.setCR3(cpu.cr3);
    lx.vm = nextVm++; lx.lazy = []; lx.elfMaps = [];
    newborn();
    lx.ppid = lx.pid; lx.pid = pid; lx.zombies = new Map(); lx.wake = null;
    lx.fdt = null; lx.cloexec = new Set(lx.cloexec); lx.tgid = pid; lx.clearTid = 0; lx.fwait = null;   // its own fds, as fork's child
    lx.sigInfo = lx.sigInfo.slice(); lx.sigHandlers = lx.sigHandlers.slice(); lx.sigBlocked = lx.sigBlocked.slice();
    lx.sigPend = new Set(); lx.sigSaved = null; lx.alarmAt = null; lx.alarmEvery = 0; lx.ptimers = new Map(); lx.fpuFrames = new Map();
    if (cpu.mm) cpu.mm.u8.fill(0);                                     // its own MMX and SSE state, fresh
    if (cpu.xmm) { cpu.xmm.u8.fill(0); cpu.xmm.mxcsr = 0x1f80; }
    lx.switches++; lx.sliceStart = cpu.cycles;
    return pid;
  };
  lx.nextProcessId = () => lx.nextPid;
  lx.fork = (flags, ctid) => fork(flags, ctid);                         // src/cpu64/linux64.js: clone as a process, CLONE_VM included
  // CLONE_VM here (src/cpu64/linux64.js, for clone with CLONE_VM | CLONE_VFORK and no CLONE_THREAD: glibc's
  // posix_spawn, system, popen): a process of its own whose pages are its parent's frames, borrowed as a
  // shared mapping's are (`phys`, never freed by it), until its execve or exit gives them back. The caller
  // keeps the parent waiting meanwhile (CLONE_VFORK). The i386 table sends CLONE_VM to cloneThread.
  const fork = (flags = 0x11, ctid = 0) => {
    const shareVm = (flags & 0x100) !== 0;
    if (!shareVm && !hasRoom([...lx.pages.values()].reduce((n, pg) => n + (pg.phys ? 0 : PAGE), 0))) return -E.ENOMEM;
    const parent = snapshot(), pid = lx.nextPid++;
    parent.reg[0] = pid;                                                 // what fork returns to it
    const pages = new Map();
    for (const [vpn, pg] of lx.pages) {
      if (pg.phys || shareVm) { pages.set(vpn, shareVm ? { ...pg, phys: true, file: undefined } : { ...pg }); if (pg.file && !shareVm) pg.file.refs++; continue; }
      const f = allocFrame();
      mem.u8.copyWithin(f, pg.frame, pg.frame + PAGE);
      pages.set(vpn, { frame: f, write: pg.write, none: pg.none });
    }
    releasePages(lx.pages, false);
    lx.procs.push(parent);
    lx.pages = pages; installPages(pages); cpu.setCR3(cpu.cr3);
    lx.vm = nextVm++;                                                    // the child's own address space
    lx.lazy = lx.lazy.slice();                                           // and its own reservations
    lx.sliceStart = cpu.cycles;
    newborn();
    lx.ppid = lx.tgid ?? lx.pid; lx.pid = pid; lx.tgid = pid; lx.zombies = new Map();
    lx.fdt = null; lx.cloexec = new Set(lx.cloexec); lx.clearTid = 0; lx.fwait = null;   // its own table of fds; no thread's words
    lx.sigInfo = lx.sigInfo.slice(); lx.sigHandlers = lx.sigHandlers.slice(); lx.sigBlocked = lx.sigBlocked.slice();
    lx.sigPend = new Set(); lx.sigSaved = null; lx.alarmAt = null; lx.alarmEvery = 0; lx.ptimers = new Map(); lx.fpuFrames = new Map();
    if ((flags & 0x01000000) && ctid) wr32(ctid, pid);                   // CLONE_CHILD_SETTID
    return 0;
  };
  /*
   * clone as a process: no CLONE_VM, or CLONE_VM | CLONE_VFORK without CLONE_THREAD (musl's posix_spawn, so
   * popen, system and PHP's exec and proc_open; glibc's too). fork above, the child on the stack the call
   * names if it names one: musl's __clone calls its function from there. With CLONE_VFORK the parent is put
   * back on its int 80h with VFORK_WAIT in EAX, which answers the child's id once the child has execve'd or
   * ended -- until then the child runs on the parent's pages (posix_spawn's parent frees the child's stack
   * as soon as clone returns, and reads the error word the child writes there if its execve fails). As
   * src/cpu64/linux64.js's cloneProcess for x86-64.
   */
  const VFORK_WAIT = 0x7f00, vforkOf = new Map(), vforkDone = new Set();   // no system call: a CLONE_VFORK parent's wait; parent -> child; children that have execve'd
  const cloneProcess = (flags, sp, ctid) => {
    const caller = lx.pid, r = fork(flags, ctid);                         // a thread's own id: the child's ppid is its process's
    if (r !== 0) return r;
    if (sp) cpu.reg[4] = sp >>> 0;
    const parent = (flags & 0x4000) && lx.procs.find((q) => q.pid === caller);
    if (parent) { vforkOf.set(parent.pid, lx.pid); parent.eip -= 2; parent.reg[0] = VFORK_WAIT; } else lx.forkedBy = caller;
    return 0;
  };
  const vforkWait = () => {
    const child = vforkOf.get(lx.pid);
    if (child === undefined) return -E.ENOSYS;
    if (!vforkDone.has(child) && lx.procs.some((q) => q.pid === child)) return BLOCK;
    vforkOf.delete(lx.pid); vforkDone.delete(child);
    return child;
  };
  const execed = (r) => { if (typeof r !== 'number' || r >= 0) vforkDone.add(lx.pid); return r; };   // a CLONE_VFORK parent may go on
  /*
   * clone with CLONE_VM: a thread (pthread_create: musl's, glibc's). It shares the address space, the fds,
   * the identities; it starts where the caller returns, with 0 in EAX and its own stack (`sp`), and, with
   * CLONE_SETTLS (80000h), its own TLS descriptor -- `tls` a struct user_desc, as set_thread_area takes
   * it, kept in its copy of the TLS slots a switch saves and restores. CLONE_PARENT_SETTID (100000h) and
   * CLONE_CHILD_SETTID (1000000h) write its id; CLONE_CHILD_CLEARTID (200000h) names the word its exit
   * clears and wakes (pthread_join waits on it). Returns its id to the caller.
   */
  const cloneThread = (flags, sp, ptid, tls, ctid) => {
    const me = snapshot(), tid = lx.nextPid++;
    const t = { ...me, ran: 0, born: lx.mono(), pid: tid, reg: me.reg.slice(), wake: null, tgid: lx.tgid ?? lx.pid, fwait: null, clearTid: flags & 0x200000 ? ctid >>> 0 : 0,
      sigPend: new Set(), alarmAt: null, alarmEvery: 0, fpuFrames: new Map(), tls: me.tls.slice() };
    t.reg[0] = 0;
    if (sp) t.reg[4] = sp >>> 0;
    if (flags & 0x80000) {                                                // CLONE_SETTLS
      const idx = rd32(tls) | 0, base = rd32(tls + 4), limit = rd32(tls + 8), fl = rd32(tls + 12);
      if (idx < TLS_MIN || idx >= TLS_MIN + TLS_ENTRIES) return -E.EINVAL;
      const a = (idx - TLS_MIN) * 8, g = (fl & 1 ? 0x40 : 0) | (fl & 0x10 ? 0x80 : 0);
      t.tls[a] = limit & 0xff; t.tls[a + 1] = (limit >>> 8) & 0xff; t.tls[a + 2] = base & 0xff; t.tls[a + 3] = (base >>> 8) & 0xff;
      t.tls[a + 4] = (base >>> 16) & 0xff; t.tls[a + 5] = 0xf2; t.tls[a + 6] = g | ((limit >>> 16) & 0x0f); t.tls[a + 7] = (base >>> 24) & 0xff;
    }
    if (flags & 0x100000) wr32(ptid, tid);                                // CLONE_PARENT_SETTID
    if (flags & 0x1000000) wr32(ctid, tid);                               // CLONE_CHILD_SETTID: the same memory
    lx.procs.push(t);
    return tid;
  };
  /*
   * futex: the threads' waits. FUTEX_WAIT (0) and WAIT_BITSET (9) wait while the word still holds `val`
   * (EAGAIN else), until a WAKE or the timeout (relative for WAIT, absolute for WAIT_BITSET) -- the call
   * runs again until then, the thread known as waiting (lx.fwait); WAKE (1) and WAKE_BITSET (10) wake up
   * to `val` of them, first come first woken; REQUEUE (3) and CMP_REQUEUE (4, the word checked against
   * val3) wake `val` and move up to `val2` (in the timeout's place) to uaddr2. FUTEX_PRIVATE (80h) and
   * FUTEX_CLOCK_REALTIME (100h) change nothing here: one address space, one clock.
   */
  const futexWaiters = lx.futexWaiters = new Map(), futexWoken = lx.futexWoken = new Set();
  // A futex word is known by its address space and address: two processes of one program (a fork, an
  // execve of the same binary: Go's os/exec) wait on the same addresses, and one's wake is not the other's.
  const fkey = lx.futexKey = (a) => lx.vm * 4294967296 + (a >>> 0);
  const futexWake = (addr, n) => {
    const q = futexWaiters.get(addr); if (!q) return 0;
    let k = 0; while (q.length && k < n) { futexWoken.add(q.shift()); k++; }
    if (!q.length) futexWaiters.delete(addr);
    return k;
  };
  const futex = (uaddr, op, val, timeout, uaddr2, val3) => {
    const cmd = op & 0x7f, at = uaddr >>> 0, addr = fkey(at);
    if (at & 3) return -E.EINVAL;                                         // a futex word is aligned
    if (cmd === 0 || cmd === 9) {
      if (lx.fwait) {                                                     // the wait running again
        if (futexWoken.delete(lx.pid)) { lx.fwait = null; return 0; }
        if (lx.fwait.until !== null && lx.mono() >= lx.fwait.until) {
          const q = futexWaiters.get(lx.fwait.addr); if (q) { const i = q.indexOf(lx.pid); if (i >= 0) q.splice(i, 1); }
          lx.fwait = null; return -110;                                    // ETIMEDOUT
        }
        if (lx.fwait.until !== null && (lx.wake === null || lx.wake > lx.fwait.until)) lx.wake = lx.fwait.until;
        return BLOCK;
      }
      if ((rd32(at) | 0) !== (val | 0)) return -11;                        // EAGAIN: it changed already
      let until = null;
      if (timeout) {
        const t = rd32(timeout) + rd32(timeout + 4) / 1e9;
        until = cmd === 0 ? lx.mono() + t : (op & 0x100 ? lx.mono() + (t - lx.now()) : t);
        if (until <= lx.mono()) return -110;
      }
      lx.fwait = { addr, until };
      (futexWaiters.get(addr) || futexWaiters.set(addr, []).get(addr)).push(lx.pid);
      if (until !== null && (lx.wake === null || lx.wake > until)) lx.wake = until;
      return BLOCK;
    }
    if (cmd === 1 || cmd === 10) return futexWake(addr, val >>> 0);
    if (cmd === 3 || cmd === 4) {
      if (cmd === 4 && (rd32(at) | 0) !== (val3 | 0)) return -11;
      const woken = futexWake(addr, val >>> 0), q = futexWaiters.get(addr) || [], moved = q.splice(0, timeout >>> 0);
      if (!q.length) futexWaiters.delete(addr);
      if (moved.length) {
        const k2 = fkey(uaddr2), q2 = futexWaiters.get(k2) || futexWaiters.set(k2, []).get(k2);
        for (const tid of moved) { q2.push(tid); const th = lx.procs.find((x) => x.pid === tid); if (th && th.fwait) th.fwait.addr = k2; }
      }
      return woken + moved.length;
    }
    return -E.ENOSYS;
  };
  const closeAll = () => { fds.length = 0; };
  const wait = (pid, statusPtr, options) => {
    let key = null;
    for (const k of lx.zombies.keys()) if (pid <= 0 || pid === k) { key = k; break; }
    if (key === null) {
      const me = lx.tgid ?? lx.pid;                                       // a child of any thread of the process (fork's ppid is the tgid)
      const kids = lx.procs.some((q) => q.ppid === me && q.tgid !== me && (pid <= 0 || q.pid === pid));
      if (!kids) return -E.ECHILD;
      return (options & 1) ? 0 : BLOCK;                                   // WNOHANG, or wait for it
    }
    const st = lx.zombies.get(key); lx.zombies.delete(key);
    if (statusPtr) wr32(statusPtr, st);
    return key;
  };
  // `node`: execveat's file by descriptor (AT_EMPTY_PATH: a memfd the 4k intros' droppers decompress into),
  // `path` then its name.
  const execve = (path, argv, envp, node = null) => {
    const ml = !node && magicLink(path);
    if (ml) { if (!ml.node) return -E.ENOENT; node = ml.node; path = ml.path; }
    const n = node || getNode(resolve(path) || '');
    let p = node ? path : resolve(path);
    if (!n) return -E.ENOENT;
    if (n.dir) return -E.EACCES;
    let bytes = execBytes(n);
    if (bytes[0] === 0x23 && bytes[1] === 0x21) {                         // #!interpreter [arg]
      let line = ''; for (let i = 2; i < bytes.length && bytes[i] !== 10 && i < 256; i++) line += String.fromCharCode(bytes[i]);
      const [interp, ...rest] = line.trim().split(/\s+/);
      argv = [interp, ...(rest.length ? [rest.join(' ')] : []), path, ...argv.slice(1)];
      const ib = lx.readFile(interp);
      if (!ib) return -E.ENOENT;
      bytes = ib; p = resolve(interp);                                   // /proc/self/exe: the interpreter, where the links end
    }
    if (!(bytes[0] === 0x7f && bytes[1] === 0x45) && !aoutHeader(bytes) && !isWasm(bytes) && !hleKind(bytes) && !lx.otherFormat?.(bytes)) return -E.ENOEXEC;
    if (isWasm(bytes)) {                                                 // compiled before anything of the old program goes
      let m; try { m = wasmModule(bytes); } catch { return -E.ENOEXEC; }
      if (m === BLOCK) return BLOCK;
    }
    releasePages(lx.pages);
    lx.pages = new Map(); lx.sigHandlers = lx.sigHandlers.map((h) => (h === 1 ? 1 : 0)); lx.sigInfo = []; lx.fpuFrames = new Map();
    lx.ptimers = new Map();                                               // POSIX timers end at exec; the alarm does not
    for (const fd of lx.cloexec) { const was = fds[fd]; delete fds[fd]; letGo(was); }   // close-on-exec
    lx.cloexec.clear();
    const io = mem.u8.slice(TSS_BASE + IOMAP, TSS_BASE + TSS_LIMIT + 1);   // ioperm survives execve
    lx.load(bytes, argv, envp);
    // An i386 process that became an x86-64 one (vondehi's stub execs its payload): the i386 CPU's slice ends
    // here, or it ran on at the old program's EIP; cpu64 takes the next one (src/cpu64/linux64.js).
    if (lx.x64 && lx.x64.active) cpu.tbudget = 0;
    if (lx.onExec) lx.onExec(argv);                                       // who watches: an OASIS build's progress
    mem.u8.set(io, TSS_BASE + IOMAP); lx.ioKept = null;
    lx.exe = p;
    machine.rec.reset();
    return undefined;                                                    // it does not return
  };
  /*
   * A child for an HLE node (its SPAWN, src/node/host.js), made as posix_spawn makes one: what would fail
   * is looked at first (the file, its format, the directory: -errno and no child), then fork, the child's
   * descriptors 0..n-1 the caller's map[i] (-1 closed; nothing else inherited), its directory, execve --
   * and the caller runs again, the child waiting its turn. Its id. A WebAssembly program still compiling:
   * BLOCK, the call made again once it is.
   */
  const spawnFor = (path, argv, envp, cwd, map) => {
    let dir = lx.cwd;
    if (cwd !== null) { const r = resolve(cwd), dn = r && getNode(r); if (!dn) return -E.ENOENT; if (!dn.dir) return -E.ENOTDIR; dir = r; }
    const p = resolve(path, dir), n = p && getNode(p);
    if (!n) return -E.ENOENT;
    if (n.dir) return -E.EACCES;
    let bytes = execBytes(n);
    if (bytes[0] === 0x23 && bytes[1] === 0x21) {
      let line = ''; for (let i = 2; i < bytes.length && bytes[i] !== 10 && i < 256; i++) line += String.fromCharCode(bytes[i]);
      bytes = lx.readFile(line.trim().split(/\s+/)[0]);
      if (!bytes) return -E.ENOENT;
    }
    if (!(bytes[0] === 0x7f && bytes[1] === 0x45) && !aoutHeader(bytes) && !isWasm(bytes) && !hleKind(bytes) && !lx.otherFormat?.(bytes)) return -E.ENOEXEC;
    if (isWasm(bytes)) { let m; try { m = wasmModule(bytes); } catch { return -E.ENOEXEC; } if (m === BLOCK) return BLOCK; }
    for (const m of map) if (m >= 0 && !fds[m]) return -E.EBADF;
    const me = lx.pid, own = map.map((m) => (m >= 0 ? fds[m] : undefined));
    fork();
    const pid = lx.pid;
    fds.length = 0; own.forEach((f, i) => { if (f) fds[i] = f; });
    lx.cloexec = new Set(); lx.cwd = dir;
    lx.wasm = null;                                                      // the caller's Worker is not the child's
    const ok = execve(path, argv, envp) === undefined;
    if (!ok) exit(127);                                                  // looked at above: not expected (another runs now)
    if (lx.pid !== me) {
      const cur = snapshot();
      releasePages(lx.pages, false);
      if (ok) lx.procs.push(cur); else lx.procs.unshift(cur);
      switchTo(lx.procs.splice(lx.procs.findIndex((q) => q.pid === me), 1)[0]);
    }
    return pid;
  };
  const strings = (ptr) => { const out = []; if (!ptr) return out; for (let a; (a = rd32(ptr)); ptr += 4) out.push(rdStr(a)); return out; };

  // ---- files -------------------------------------------------------------------------------------
  // One in-memory tree: absolute path -> node. A directory is { dir: true }, a file { data, size }.
  // Paths are case-sensitive and '/'-separated, as a Linux program writes them. The host fills it
  // before the run (addFile) and reads it after (readFile): tools/linux/run.mjs mounts the program's
  // own directory at /w and starts there, which is what `docker run -v dir:/w -w /w` does.
  const fs = new Map([['/', { dir: true, mtime: 0 }]]);
  const norm = (path, base = lx.cwd) => {
    const parts = [];
    for (const p of ((path.startsWith('/') ? '' : base + '/') + path).split('/')) {
      if (!p || p === '.') continue;
      if (p === '..') parts.pop(); else parts.push(p);
    }
    return '/' + parts.join('/');
  };
  const parent = (p) => p.slice(0, p.lastIndexOf('/')) || '/';
  const join = (d, n) => (d === '/' ? '/' + n : d + '/' + n);
  // A ROOT ON THE HOST, read lazily (lx.host, from run.mjs: a Debian i386 tree): { lstat(p) ->
  // {type:'dir'|'file'|'link', size, target} | null, read(p) -> bytes, list(p) -> names }. A node
  // is made the first time a path is looked up, a file's bytes the first time it is opened, and a
  // path the program removed is remembered so the host's copy does not come back.
  lx.host = null;
  const gone = lx.gone = new Set();
  const getNode = (p) => {
    let n = fs.get(p);
    if (!n && p.startsWith('/proc/')) n = procNode(p);
    if (!n && (p === '/sys' || p === '/sys/devices')) n = { dir: true, mtime: 0, mode: 0o555 };   // sysfs without a device, never kept in fs: Unity's Linux player lists it for the graphics card without looking whether it opened
    if (n || !lx.host || gone.has(p)) return n;
    const st = lx.host.lstat(p);
    if (!st) return undefined;
    const meta = { mtime: st.mtime ?? lx.epoch, mode: st.mode, nlink: st.nlink };
    n = st.type === 'dir' ? { dir: true, host: true, ...meta }
      : st.type === 'link' ? { link: st.target, ...meta }
        : { data: null, size: st.size, host: p, ...meta };
    fs.set(p, n); return n;
  };
  // A file of the image is read as the image's own bytes (n.image), shared, not copied: grow copies them
  // before the first write, so a program writing to it changes its own file, not the image's tree.
  const fresh = (n) => { if (n.gen) { n.data = new TextEncoder().encode(n.gen()); n.size = n.data.length; } };   // a /proc file's text, made as it is opened
  const dataOf = (n) => { if (n.data === null) { n.data = lx.host.read(n.host); n.size = n.data.length; n.image = true; } return n.data; };
  // What exec reads: a file's own bytes. One written here has a larger buffer (a PRISM program checks its
  // length); one that fills its buffer is that buffer itself, the key of the WebAssembly modules compiled.
  const execBytes = (n) => { const d = dataOf(n); sharedIn(n); return d.length > n.size ? d.subarray(0, n.size) : d; };
  // A kept moment holds the image's files by their path, not their bytes (src/snapshot.js snapExternal):
  // the image's tree gives them back.
  snapExternal(machine, 'linux-image', {
    find: () => { const m = new Map(); for (const n of fs.values()) if (n.image && n.data) m.set(n.data, n.host); return m; },
    take: (p) => (lx.host && lx.host.read(p)) || null,
  });
  const removeNode = (p) => { fs.delete(p); gone.add(p); };
  /** A path to the canonical one of what it names, every symbolic link on the way followed — the
   *  last one too unless `follow` is false (lstat, unlink, readlink). The last component need not
   *  exist (open with O_CREAT); one in the middle must. Null when it cannot be resolved. */
  const resolve = (path, base = lx.cwd, follow = true, hops = 0) => {
    if (hops > 40 || !path) return null;                                     // ELOOP; the empty path names nothing (ENOENT)
    const parts = path.split('/');
    let cur = path.startsWith('/') ? '/' : base;
    for (let i = 0; i < parts.length; i++) {
      const c = parts[i];
      if (!c || c === '.') continue;
      if (c === '..') { cur = parent(cur); continue; }
      const next = join(cur, c), n = getNode(next);
      const last = !parts.slice(i + 1).some((x) => x && x !== '.');
      if (n && n.link !== undefined && (!last || follow)) {
        const r = resolve(n.link, cur, true, hops + 1);
        if (r === null) return null;
        cur = r; continue;
      }
      if (!n && !last) return null;
      if (n && !last && !n.dir) return null;
      cur = next;
    }
    return cur;
  };
  // /proc/self/exe, /proc/self/fd/N (or the process's own pid): { path, node } of the file they name, node null
  // when there is none; null for any other path.
  const magicLink = (path) => {
    const m = /^\/proc\/(self|\d+)\/(exe|fd\/(\d+))$/.exec(path);
    if (!m || (m[1] !== 'self' && +m[1] !== lx.pid)) return null;
    if (m[2] === 'exe') { const p = resolve(lx.exe); return { path: lx.exe, node: (p && getNode(p)) || null }; }
    const f = fds[+m[3]];
    return { path: f ? f.path : path, node: (f && f.node) || null };
  };
  const mkdirs = (p) => { if (getNode(p)) return; mkdirs(parent(p)); fs.set(p, { dir: true, mtime: lx.now() }); };
  lx.fs = fs; lx.cwd = '/';
  lx.resolve = resolve;                                                    // src/cpu64/linux64.js: what /proc/self/exe says
  fs.set('/tmp', { dir: true, mtime: 0 });                                 // tmpnam() and friends write there
  // The character devices every program assumes. A tree unpacked on the host has none (macOS's tar
  // cannot make device nodes), and Perl stops at once: "Can't open /dev/null".
  fs.set('/dev', { dir: true, mtime: 0 });
  for (const d of ['null', 'zero', 'full', 'random', 'urandom', 'mem']) fs.set('/dev/' + d, { dev: d, mtime: 0 });
  // The console, as a program on the PC's own screen sees it (SVGAlib opens it to switch the virtual
  // terminal to graphics and the keyboard to raw). Its input is lx.ttyIn, bytes the host feeds in.
  // Device numbers as Linux has them: the virtual consoles are major 4 (tty0 the current one, tty1-63),
  // /dev/tty 5:0, /dev/console 5:1. SVGAlib insists its stdio is a VT, 4:1-63.
  const RDEV = { console: 0x501, tty: 0x500, tty0: 0x400, null: 0x103, zero: 0x105, full: 0x107, random: 0x108, urandom: 0x109, mem: 0x101 };
  for (const d of ['console', 'tty', 'tty0', 'tty1', 'tty2', 'tty3', 'tty4', 'tty5', 'tty6']) fs.set('/dev/' + d, { dev: 'tty', rdev: RDEV[d] || (0x400 | +d.slice(3)), mtime: 0 });
  for (const d of ['null', 'zero', 'full', 'random', 'urandom', 'mem']) fs.get('/dev/' + d).rdev = RDEV[d];
  // /proc's few files that programs read for the machine they run on, made afresh at each open: one
  // processor (cpuinfo, stat's cpu lines), the memory, the time since start, the load. Node's
  // os.cpus() is libuv's reading of /proc/stat and /proc/cpuinfo: with neither it answered undefined.
  const memTop = () => (machine.vbeFbBase && machine.vbeFbBase < mem.size ? machine.vbeFbBase : mem.size);
  const memKiB = () => ({ total: memTop() >> 10, free: (Math.max(0, memTop() - lx.nextFrame) >> 10) + freeFrames.length * 4 });
  lx.memKiB = memKiB;
  const busy = () => Math.min(lx.mono(), (cpu.cycles - lx.idle) / (machine.cyclesPerSecond || 1e8));   // seconds the processes ran; the rest is idle
  const procGen = {
    cpuinfo: () => {
      const P = cpu.profile || {}, v = (P.vendor || 'MIRAGE').trim(), sig = P.signature || 0x0500;
      const flags = ['fpu', 'pse', 'tsc', 'cx8', ...(P.p6 ? ['msr', 'cmov'] : []), ...(P.mmx ? ['mmx'] : []), ...(P.sse ? ['fxsr', 'sse'] : []), ...(P.sse2 ? ['sse2'] : [])];
      return `processor\t: 0\nvendor_id\t: ${v}\ncpu family\t: ${(sig >> 8) & 15}\nmodel\t\t: ${(sig >> 4) & 15}\nmodel name\t: MIRAGE x86 (${P.name || 'cpu'})\n` +
        `stepping\t: ${sig & 15}\ncpu MHz\t\t: ${((machine.cyclesPerSecond || 1e8) / 1e6).toFixed(3)}\nflags\t\t: ${flags.join(' ')}\nbogomips\t: ${((machine.cyclesPerSecond || 1e8) / 5e5).toFixed(2)}\n\n`;
    },
    stat: () => {
      const t = Math.floor(lx.mono() * 100), u = Math.min(t, Math.floor(busy() * 100)), id = t - u;
      return `cpu  ${u} 0 0 ${id} 0 0 0 0 0 0\ncpu0 ${u} 0 0 ${id} 0 0 0 0 0 0\nbtime ${Math.floor(lx.now() - lx.mono())}\nprocesses ${lx.nextPid}\nprocs_running 1\nprocs_blocked 0\n`;
    },
    meminfo: () => {
      const { total, free } = memKiB();
      return `MemTotal:${String(total).padStart(16)} kB\nMemFree:${String(free).padStart(17)} kB\nMemAvailable:${String(free).padStart(12)} kB\nBuffers:${'0'.padStart(17)} kB\nCached:${'0'.padStart(18)} kB\nSwapTotal:${'0'.padStart(15)} kB\nSwapFree:${'0'.padStart(16)} kB\n`;
    },
    uptime: () => { const t = lx.mono(); return `${t.toFixed(2)} ${(t - busy()).toFixed(2)}\n`; },
    loadavg: () => `0.00 0.00 0.00 1/1 ${lx.pid}\n`,
  };
  /*
   * /proc/<pid>: each process as Linux's fs/proc shows it, made at each look (nothing kept in fs, so an ended
   * one is gone): stat, statm, status, cmdline, comm, and task/<tid> with the same of each thread. What a process
   * viewer reads (htop, ps). The time is the guest cycles each ran; the running one is the one that asks.
   */
  const TASK = ['stat', 'statm', 'status', 'cmdline', 'comm'];
  const tasks = () => [{ pid: lx.pid, tgid: lx.tgid, ppid: lx.ppid, vm: lx.vm, args: lx.args, exe: lx.exe, ran: ranNow(), born: lx.born, pages: lx.pages, lazy: lx.lazy, elfMaps: lx.elfMaps, brk: lx.brk, brkStart: lx.brkStart, pgid: lx.pgid, sid: lx.sid, cred: lx.cred, runs: true }, ...lx.procs];
  const tgidOf = (q) => q.tgid ?? q.pid;
  const procNames = (path) => {
    const m = /^\/proc(?:\/(self|\d+)(\/task(\/\d+)?)?)?$/.exec(path);
    if (!m) return [];
    const all = tasks();
    if (!m[1]) return [...new Set(all.map(tgidOf))].map(String);
    const pid = m[1] === 'self' ? tgidOf(lx) : +m[1];
    return !all.some((q) => tgidOf(q) === pid) ? [] : m[3] ? TASK : m[2] ? all.filter((q) => tgidOf(q) === pid).map((q) => String(q.pid)) : [...TASK, 'task'];
  };
  const procNode = (path) => {
    const m = /^\/proc\/(self|\d+)(?:\/(task)(?:\/(\d+))?)?(?:\/(\w+))?$/.exec(path);
    if (!m) return undefined;
    const all = tasks(), pid = m[1] === 'self' ? tgidOf(lx) : +m[1], group = all.filter((q) => tgidOf(q) === pid);
    const q = m[3] ? group.find((x) => x.pid === +m[3]) : group.find((x) => x.pid === pid) || group[0];
    if (!q) return undefined;
    if (!m[4]) return { dir: true, mtime: lx.now(), mode: 0o555 };
    if (m[4] === 'maps' && !lx.x64) return { data: new Uint8Array(0), size: 0, mtime: lx.now(), mode: 0o444, gen: () => mapsText(q) };
    if (!TASK.includes(m[4]) || (m[2] && !m[3])) return undefined;
    return { data: new Uint8Array(0), size: 0, mtime: lx.now(), mode: 0o444, gen: () => procText(m[4], q, m[3] ? [q] : group, m[3] ? q.pid : pid, group.length) };
  };
  /**
   * /proc/<pid>/maps of an i386 process: its pages and what it reserved as ranges, "start-end rwxp offset dev inode name",
   * named for the parts of an ELF file, the heap and the stack. Mono will not start without it, its collector and glibc's
   * pthread_getattr_np read the stack's bounds there.
   */
  const mapsText = (q) => {
    const segs = [];
    for (const { at, data, path } of q.elfMaps || lx.elfMaps) {
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength), ph = dv.getUint32(28, true), sz = dv.getUint16(42, true);
      for (let i = 0; i < dv.getUint16(44, true); i++) {
        const o = ph + i * sz; if (dv.getUint32(o, true) !== 1) continue;                                    // PT_LOAD
        const va = at + dv.getUint32(o + 8, true), from = Math.floor(va / PAGE) * PAGE;
        segs.push({ from, to: Math.ceil((va + dv.getUint32(o + 16, true)) / PAGE) * PAGE, off: dv.getUint32(o + 4, true) - (va - from), x: dv.getUint32(o + 24, true) & 1, name: path || q.exe || lx.exe || '' });
      }
    }
    const brk = q.brk ?? lx.brk, brkStart = q.brkStart ?? lx.brkStart, rows = [];
    const row = (a, b, prot) => {
      const s = segs.find((g) => a >= g.from && a < g.to), name = s ? s.name : a >= brkStart && a < brk ? '[heap]' : a >= STACK_TOP - STACK_MAX && a < STACK_TOP ? '[stack]' : '';
      const perms = `${prot & 1 ? 'r' : '-'}${prot & 2 ? 'w' : '-'}${prot & 4 || (s && s.x) ? 'x' : '-'}p`, off = s ? s.off + a - s.from : 0, l = rows.at(-1);
      if (l && l.b === a && l.perms === perms && l.s === s && l.name === name) l.b = b; else rows.push({ a, b, perms, s, name, off });
    };
    const all = [...[...q.pages].map(([vpn, g]) => [vpn * PAGE, (vpn + 1) * PAGE, g.none ? 0 : g.write ? 3 : 1]), ...(q.lazy || []).map(([a, b, prot]) => [a, b, prot ?? 3])].sort((a, b) => a[0] - b[0]);
    for (const r of all) row(...r);
    const hex = (n) => n.toString(16).padStart(8, '0');
    return rows.map((r) => `${hex(r.a)}-${hex(r.b)} ${r.perms} ${hex(r.off)} ${r.s ? '08:01 1' : '00:00 0'}${r.name ? `${' '.repeat(26)}${r.name}` : ''}\n`).join('');
  };
  const procText = (what, q, of, id, threads) => {
    const args = q.args && q.args.length ? q.args : [q.exe || ''], comm = args[0].split('/').pop().replace(/^-/, '').slice(0, 15);
    if (what === 'cmdline') return args.join('\0') + '\0';
    if (what === 'comm') return comm + '\n';
    const kib = q.pages.size * 4, c = q.cred, state = q.runs ? 'R' : 'S';
    if (what === 'statm') return `${q.pages.size} ${q.pages.size} 0 0 0 ${q.pages.size} 0\n`;
    if (what === 'status') {
      return `Name:\t${comm}\nState:\t${q.runs ? 'R (running)' : 'S (sleeping)'}\nTgid:\t${tgidOf(q)}\nPid:\t${id}\nPPid:\t${q.ppid}\nTracerPid:\t0\n` +
        `Uid:\t${c.ruid}\t${c.euid}\t${c.suid}\t${c.euid}\nGid:\t${c.rgid}\t${c.egid}\t${c.sgid}\t${c.egid}\nVmSize:\t${String(kib).padStart(8)} kB\nVmRSS:\t${String(kib).padStart(8)} kB\nThreads:\t${threads}\n`;
    }
    const hz = (n) => Math.floor(n / (machine.cyclesPerSecond || 1e8) * 100), group = q.pgid ?? tgidOf(q);
    // proc(5)'s 52 fields: the terminal is tty1 (4:1), the priority the default one.
    return `${id} (${comm}) ${state} ${q.ppid} ${group} ${q.sid ?? 1} 1025 ${group} 4194304 0 0 0 0 ${hz(of.reduce((n, x) => n + x.ran, 0))} 0 0 0 20 0 ${threads} 0 ${Math.floor(q.born * 100)} ` +
      `${kib * 1024} ${q.pages.size} 4294967295 ${'0 '.repeat(12)}17 0 0 0 ${'0 '.repeat(10)}0\n`;
  };
  fs.set('/proc', { dir: true, mtime: 0 });
  for (const d of ['/proc/self', '/proc/self/fd']) fs.set(d, { dir: true, mtime: 0 });   // musl's realpath reads each name on the way to /proc/self/exe
  for (const k of Object.keys(procGen)) fs.set('/proc/' + k, { data: new Uint8Array(0), size: 0, mtime: 0, mode: 0o444, gen: procGen[k] });
  // A mouse on the first serial port, as SVGAlib assumes one ("Microsoft mouse" on /dev/mouse): it
  // takes the line settings and has nothing to say until lx.mouseIn holds its 3-byte packets.
  fs.set('/dev/mouse', { dev: 'mouse', rdev: 0x440, mtime: 0 }); fs.set('/dev/ttyS0', fs.get('/dev/mouse'));
  lx.mouseIn = [];
  // /dev/input/mice (13:63), Linux's mousedev: every mouse as one PS/2 mouse — three bytes, bit 3 always
  // set, the buttons, the deltas' signs, then dX and dY with Y growing UPWARD. gpm and X servers read it;
  // a command written to it is acknowledged (FAh), and GET ID (F2h) answers 00h, a plain PS/2 mouse.
  fs.set('/dev/input', { dir: true, mtime: 0 });
  fs.set('/dev/input/mice', { dev: 'mice', rdev: 0xd3f, mtime: 0 }); fs.set('/dev/psaux', fs.get('/dev/input/mice'));
  lx.miceIn = [];
  // Pseudo-terminals: BSD pairs /dev/ptyp0-f (masters, 2:0-15) and /dev/ttyp0-f (slaves, 3:192-207),
  // which libc5 and xterm 3.3 open by name, and Unix98's /dev/ptmx (5:2) with /dev/pts/N (136:N).
  for (let i = 0; i < 16; i++) {
    const h = i.toString(16);
    fs.set('/dev/pty' + 'p' + h, { dev: 'ptm', pty: 'b' + i, rdev: 0x200 | i, mtime: 0 });
    fs.set('/dev/tty' + 'p' + h, { dev: 'pts', pty: 'b' + i, rdev: 0x3c0 | i, mtime: 0 });
  }
  fs.set('/dev/ptmx', { dev: 'ptmx', rdev: 0x502, mtime: 0 });
  fs.set('/dev/pts', { dir: true, mtime: 0 });
  /** A move and the buttons (1 left, 2 right), as a Microsoft serial mouse reports them: three bytes
   *  per packet — 01LRYYXX with the deltas' top bits, then X's and Y's low six bits; Y grows downward.
   *  Deltas beyond -128..127 go as several packets. SVGAlib's default ("Assuming Microsoft mouse"). */
  lx.mouseInput = (dx, dy, buttons) => {
    dx = Math.round(dx); dy = Math.round(dy);
    do {
      const x = Math.max(-128, Math.min(127, dx)), y = Math.max(-128, Math.min(127, dy));
      dx -= x; dy -= y;
      lx.mouseIn.push(0x40 | ((buttons & 1) << 5) | ((buttons & 2) << 3) | ((y >> 4) & 0x0c) | ((x >> 6) & 0x03), x & 0x3f, y & 0x3f);
      const py = -y;                                         // PS/2: Y up
      lx.miceIn.push(0x08 | (buttons & 1) | ((buttons & 2)) | (x < 0 ? 0x10 : 0) | (py < 0 ? 0x20 : 0), x & 0xff, py & 0xff);
    } while (dx || dy);
    if (lx.miceIn.length > 3000) lx.miceIn.splice(0, lx.miceIn.length - 3000);   // nobody reading
    if (lx.mouseIn.length > 3000) lx.mouseIn.splice(0, lx.mouseIn.length - 3000);
    machine.blocked = false;
  };
  // /dev/dsp, the OSS sound device (14:3): what a program writes is played at the rate, format and
  // channels it set, on the program's own clock — a full buffer blocks the writer, as the card's DMA
  // paces it. The samples go to src/audio.js (machine.dsp, beside the Sound Blaster). OSS's defaults:
  // 8 kHz, unsigned 8-bit, mono; 16 fragments of 4 KiB until SNDCTL_DSP_SETFRAGMENT says otherwise.
  // DOOM's sndserver mixes there; it stopped at "Could not open /dev/dsp".
  // /dev/fb0 (29:0), the framebuffer device (linux/fb.h): the emulated card's linear framebuffer in
  // 640x480 at 32 bits (VBE mode 112h, set at the first open), truecolor, mmap'd straight onto the card —
  // what a program draws there is on the screen. busybox's fbset and fbsplash, SDL's fbcon, Xfbdev.
  // lx.setFb(w, h) chooses another of the card's 32-bit modes before the program opens it: the Linux
  // sizecoding intros of the 2020s (Outline's 256 bytes) write their pixels for one resolution only.
  fs.set('/dev/fb0', { dev: 'fb', rdev: 0x1d00, mtime: 0 }); fs.set('/dev/fb', fs.get('/dev/fb0'));
  const FB = { w: 640, h: 480, bpp: 32, mode: 0x112 };
  const FB_MODES = { '640x480': 0x112, '800x600': 0x143, '1024x768': 0x144, '1920x1080': 0x145 };   // 1920x1080: 8 MiB of card (installBIOS vram)
  lx.fbModes = Object.keys(FB_MODES);
  // Other sizes too: the Linux machine sets its card's mode itself, not through the VBE list, so any
  // 32-bit size its memory holds will do — Outline 2026's Sea of Holes asks 1280x720, and YOLP's and
  // fsqrt's intros come in eighteen sizes (1366x768, 1600x900...). They get OEM number 1FFh.
  lx.setFb = (w, h) => {
    const mode = FB_MODES[`${w}x${h}`] || (w >= 320 && h >= 200 && w <= 4096 && h <= 4096 && !(w & 7) ? 0x1ff : 0);
    if (!mode) throw new Error(`mirage-linux: no ${w}x${h} framebuffer (32 bits, a width a multiple of 8)`);
    if (machine.vbeFbBytes && w * h * 4 > machine.vbeFbBytes) throw new Error(`mirage-linux: ${w}x${h} at 32 bits needs ${Math.ceil(w * h * 4 / 1048576)} MiB of card, it has ${machine.vbeFbBytes >> 20}`);
    Object.assign(FB, { w, h, mode });
  };
  const fbOn = () => {
    if (!machine.vbeFbBase || !machine.setVbeMode) throw 19;    // ENODEV: no card on this machine
    if (!machine.vbe || machine.vbe.number !== FB.mode || machine.vbe.width !== FB.w || machine.vbe.height !== FB.h) machine.setVbeMode([FB.mode, FB.w, FB.h, FB.bpp], true);
    return machine.vbeFbBase >>> 0;
  };
  const fbLen = () => FB.w * FB.h * (FB.bpp >> 3);
  // A Win32 window's client area on the screen (src/win32/api.js: what BitBlt and StretchBlt draw into
  // the window): 0x00RRGGBB pixels, w x h, put on the card in the framebuffer's 32-bit mode, where the
  // page and the headless tools show it as they show /dev/fb0.
  lx.fbView = (w, h) => {                                    // the screen's pixels, w x h at 32 bits, to write
    if (FB.w !== w || FB.h !== h) lx.setFb(w, h);
    const base = fbOn();
    return new Uint32Array(machine.mem.u8.buffer, machine.mem.u8.byteOffset + base, w * h);
  };
  lx.fbShow = (px, w, h) => lx.fbView(w, h).set(px.subarray(0, w * h));
  lx.romFont = () => machine.font || null;                   // the VGA ROM's 8x16 font: window captions
  const fbIoctl = (req, arg) => {
    const base = fbOn(), line = FB.w * (FB.bpp >> 3);
    const z = (a, n) => { for (let i = 0; i < n; i += 4) wr32(a + i, 0); };
    switch (req) {
      case 0x4600: case 0x4601: {                            // FBIO{GET,PUT}_VSCREENINFO: one mode, given back
        z(arg, 160);
        wr32(arg, FB.w); wr32(arg + 4, FB.h); wr32(arg + 8, FB.w); wr32(arg + 12, FB.h);   // xres yres, virtual
        wr32(arg + 24, FB.bpp);
        wr32(arg + 32, 16); wr32(arg + 36, 8); wr32(arg + 44, 8); wr32(arg + 48, 8);        // red at 16, green at 8
        wr32(arg + 56, 0); wr32(arg + 60, 8);                                               // blue at 0, 8 bits each
        wr32(arg + 88, 0xffffffff); wr32(arg + 92, 0xffffffff);                             // height, width in mm: unknown
        wr32(arg + 100, 39721);                                                             // pixclock: 25.175 MHz, VGA's
        return 0;
      }
      case 0x4602: {                                          // FBIOGET_FSCREENINFO
        z(arg, 68);
        const id = 'MIRAGE VBE'; for (let i = 0; i < id.length; i++) wr8(arg + i, id.charCodeAt(i));
        wr32(arg + 16, base); wr32(arg + 20, machine.vbeFbBytes || fbLen());                // smem_start, smem_len
        wr32(arg + 24, 0); wr32(arg + 32, 2);                                               // packed pixels, truecolor
        wr32(arg + 44, line);                                                               // line_length
        return 0;
      }
      case 0x4604: case 0x4605: case 0x4606: case 0x4611: return 0;   // GET/PUTCMAP (truecolor), PAN_DISPLAY, BLANK
      default: return -E.EINVAL;
    }
  };
  fs.set('/dev/dsp', { dev: 'dsp', rdev: 0xe03, mtime: 0 }); fs.set('/dev/audio', fs.get('/dev/dsp'));
  const dsp = lx.dsp = { rate: 8000, fmt: 8, ch: 1, fragShift: 12, frags: 16, queued: 0, t: 0, played: 0, pcm: [] };
  const dspBps = () => dsp.rate * dsp.ch * (dsp.fmt === 0x10 ? 2 : 1);
  const dspBuf = () => (1 << dsp.fragShift) * dsp.frags;
  const dspDrain = () => {                                   // what the card has played since the last look
    const now = lx.mono();
    if (dsp.map) {                                           // mmap'd: the card runs round its buffer
      if (!dsp.trig) { dsp.t = now; return; }
      const n = Math.floor((now - dsp.t) * dspBps()), step = (dsp.fmt === 0x10 ? 2 : 1) * dsp.ch, n2 = n - (n % step);
      if (n2 <= 0) return;
      const size = dsp.map.size, take = Math.min(n2, size);   // more than a lap behind: the last lap only
      const from = (dsp.played + n2 - take) % size, bytes = new Uint8Array(take);
      for (let i = 0; i < take; i++) bytes[i] = rd8(dsp.map.va + (from + i) % size);
      toPcm(bytes, take);
      dsp.played += n2; dsp.t += n2 / dspBps();
      return;
    }
    const n = Math.min(dsp.queued, Math.floor((now - dsp.t) * dspBps()));
    if (n > 0) { dsp.queued -= n; dsp.played += n; dsp.t += n / dspBps(); }
    if (!dsp.queued) dsp.t = now;
  };
  const toPcm = (bytes, take) => {                           // to signed 16-bit stereo for the mixer
    const wide = dsp.fmt === 0x10, step = (wide ? 2 : 1) * dsp.ch;
    for (let i = 0; i + step <= take; i += step) {
      const at = (k) => wide ? ((bytes[i + k * 2] | (bytes[i + k * 2 + 1] << 8)) << 16 >> 16) : (bytes[i + k] - 128) << 8;
      const l = at(0), r = dsp.ch > 1 ? at(1) : l;
      dsp.pcm.push(l, r);
    }
    if (dsp.pcm.length > dsp.rate * 4) dsp.pcm.splice(0, dsp.pcm.length - dsp.rate * 4);   // nobody is listening
  };
  const dspWrite = (f, bytes) => {
    dspDrain();
    const take = Math.min(bytes.length, dspBuf() - dsp.queued);
    if (take < Math.min(bytes.length, dspBuf())) return (f.flags & 0x800) ? -E.EAGAIN : BLOCK;   // wait for room
    toPcm(bytes, take);
    dsp.queued += take;
    return take;
  };
  machine.dsp = { drain: () => { const samples = dsp.pcm; dsp.pcm = []; return { rate: dsp.rate, samples }; } };
  // Another sound device in the card's place (src/win32's waveOut): the mixer pulls from `drain`.
  // Sound sources in the card's place, by name (src/win32's: waveOut's and DirectSound's 'main', DirectMusic's
  // 'dmusic'). One alone is pulled as it is; several are mixed at 44.1 kHz, each resampled to it.
  const sources = new Map();
  const mixed = () => {
    if (sources.size === 1) return [...sources.values()][0]();
    const parts = [...sources.values()].map((d) => d()), out = [];
    for (const { rate, samples } of parts) {
      const n = Math.floor(samples.length / 2 * 44100 / rate);
      for (let i = 0; i < n; i++) {
        const k = Math.min(samples.length / 2 - 1, Math.floor(i * rate / 44100));
        out[2 * i] = (out[2 * i] || 0) + samples[2 * k]; out[2 * i + 1] = (out[2 * i + 1] || 0) + samples[2 * k + 1];
      }
    }
    for (let i = 0; i < out.length; i++) out[i] = Math.max(-32768, Math.min(32767, out[i] || 0));
    return { rate: 44100, samples: out };
  };
  lx.setSoundSource = (drain, name = 'main') => { sources.set(name, drain); machine.dsp = { drain: mixed }; };
  // General MIDI (src/midi.js), made when a program first opens it (MIRAGE-WIN32's midiOut*).
  let midiClocked = false;
  lx.midi = () => {
    const m = installMidi(machine);
    if (!midiClocked) { midiClocked = true; m.setClock(() => (machine.wallClockMs ? machine.wallClockMs() / 1000 : lx.mono())); }
    return m;
  };
  // The same card for a library made in JavaScript (src/hle/asound.js): its format, then samples
  // written as to /dev/dsp — bytes taken, or BLOCK while the buffer is full.
  lx.dspFormat = (rate, fmt, ch) => { dspDrain(); Object.assign(dsp, { rate, fmt, ch }); };
  lx.dspPlay = (bytes) => dspWrite({ flags: 0 }, bytes);
  /** Put stdin, stdout and stderr on the first virtual console, as for a program started there. */
  lx.consoleStdio = () => { const n = fs.get('/dev/tty1'); for (let i = 0; i < 3; i++) fds[i] = { node: n, path: '/dev/tty1', pos: 0, flags: 2 }; };
  lx.ttyIn = [];
  lx.tty = { kdMode: 0, kbMode: 1, termios: null };
  /** The PC keyboard's set-1 scancodes (make, or make|80h for a release; E0 before an extended key),
   *  delivered to the console as the kernel would in its current mode (KDSKBMODE): K_RAW passes the
   *  scancodes, K_MEDIUMRAW gives keycodes — the scancode for an ordinary key, the kernel's own number
   *  for an E0 key (Up 103, Left 105...), bit 7 for a release — and K_XLATE the characters. */
  const E0KEY = { 0x1c: 96, 0x1d: 97, 0x35: 98, 0x38: 100, 0x47: 102, 0x48: 103, 0x49: 104, 0x4b: 105,
    0x4d: 106, 0x4f: 107, 0x50: 108, 0x51: 109, 0x52: 110, 0x53: 111 };
  // US layout, set 1, unshifted and shifted (drivers/tty/vt/defkeymap.c_shipped, plain and shift maps).
  const KMAP = '\x00\x1b1234567890-=\x7f\tqwertyuiop[]\r\x00asdfghjkl;\'`\x00\\zxcvbnm,./\x00*\x00 ';
  const KSHIFT = '\x00\x1b!@#$%^&*()_+\x7f\tQWERTYUIOP{}\r\x00ASDFGHJKL:"~\x00|ZXCVBNM<>?\x00*\x00 ';
  // The sequences the console sends for the cursor and editing keys in K_XLATE.
  const E0SEQ = { 0x48: '\x1b[A', 0x50: '\x1b[B', 0x4d: '\x1b[C', 0x4b: '\x1b[D', 0x47: '\x1b[1~', 0x4f: '\x1b[4~',
    0x52: '\x1b[2~', 0x53: '\x1b[3~', 0x49: '\x1b[5~', 0x51: '\x1b[6~', 0x1c: '\r', 0x35: '/' };
  // F1 to F12, as func_table has them.
  const FSEQ = { 0x3b: '\x1b[[A', 0x3c: '\x1b[[B', 0x3d: '\x1b[[C', 0x3e: '\x1b[[D', 0x3f: '\x1b[[E', 0x40: '\x1b[17~', 0x41: '\x1b[18~',
    0x42: '\x1b[19~', 0x43: '\x1b[20~', 0x44: '\x1b[21~', 0x57: '\x1b[23~', 0x58: '\x1b[24~' };
  lx.keySequence = (scan) => E0SEQ[scan] || FSEQ[scan] || '';
  let e0 = false, shift = 0, ctrl = 0, caps = false;
  snapHook(machine, 'linux-keys', () => ({ e0, shift, ctrl, caps }), (o) => { ({ e0, shift, ctrl, caps } = o); });
  lx.keyScancodes = (codes) => {
    for (const c of codes) {
      if (c === 0xe0) { e0 = true; if (lx.tty.kbMode === 0) lx.ttyIn.push(c); continue; }
      const mode = lx.tty.kbMode, rel = c & 0x80, sc = c & 0x7f;
      if (sc === 0x2a || sc === 0x36) shift = rel ? 0 : 1;
      else if (sc === 0x1d) ctrl = rel ? 0 : 1;
      else if (sc === 0x3a && !rel) caps = !caps;
      if (mode === 0) lx.ttyIn.push(c);
      else if (mode === 2) { const k = e0 ? E0KEY[sc] : sc; if (k !== undefined) lx.ttyIn.push(k | rel); }
      else if (!rel) {
        let str = '';
        if (e0) str = E0SEQ[sc] || '';
        else if (FSEQ[sc]) str = FSEQ[sc];
        else if (sc < KMAP.length) {
          let ch = (shift ? KSHIFT : KMAP)[sc];
          if (caps && /[a-z]/i.test(ch)) ch = shift ? ch.toLowerCase() : ch.toUpperCase();
          if (ctrl && /[a-z@\[\\\]^_]/i.test(ch)) ch = String.fromCharCode(ch.toUpperCase().charCodeAt(0) & 0x1f);
          if (ch !== '\x00') str = ch;
        }
        if (str) ttyInput([...str].map((x) => x.charCodeAt(0)));
      }
      e0 = false;
    }
    if (lx.ttyIn.length) machine.blocked = false;
  };
  // The line discipline, as n_tty does it with the termios flags in force: ICRNL on input, ICANON's
  // line editing (erase, kill, ^D) with ECHO, or the bytes as they come; OPOST/ONLCR on output.
  const termios = () => {
    const t = lx.tty.termios;
    if (!t) return { iflag: 0x500, oflag: 0x5, lflag: 0x8a3b };
    const d = new DataView(t.buffer, t.byteOffset, t.byteLength);
    return { iflag: d.getUint32(0, true), oflag: d.getUint32(4, true), lflag: d.getUint32(12, true) };
  };
  lx.tty.line = [];
  const ttyInput = (bytes) => {
    const { iflag, lflag } = termios(), echo = (lflag & 8) !== 0;
    for (let b of bytes) {
      if (b === 13 && (iflag & 0x100)) b = 10;                           // ICRNL
      if (b === 3 && (lflag & 1)) {                                      // ^C with ISIG: SIGINT to the processes, the line dropped
        lx.tty.line.length = 0; if (echo) ttyOutput([0x5e, 0x43, 10]);
        post(lx, 2); for (const q of [...lx.procs]) post(q, 2); machine.blocked = false;
        continue;
      }
      if (!(lflag & 2)) { lx.ttyIn.push(b); if (echo) ttyOutput([b]); continue; }   // raw
      const line = lx.tty.line;
      if (b === 0x7f || b === 8) { if (line.length) { line.pop(); if (echo) ttyOutput([8, 32, 8]); } continue; }
      if (b === 0x15) { while (line.length) { line.pop(); if (echo) ttyOutput([8, 32, 8]); } continue; }   // ^U
      if (b === 4) { lx.ttyIn.push(...line); line.length = 0; lx.tty.eof = !lx.ttyIn.length; continue; }   // ^D
      line.push(b);
      if (echo) ttyOutput(b < 32 && b !== 10 && b !== 9 ? [0x5e, b + 64] : [b]);
      if (b === 10) { lx.ttyIn.push(...line); line.length = 0; }
    }
  };
  /** What a program writes to the console: through OPOST/ONLCR, then to the screen (lx.console,
   *  set by a page that shows the VGA text console) and to onOutput. */
  const ttyOutput = (bytes) => {
    const { oflag } = termios();
    const o = [];
    for (const b of bytes) { if (b === 10 && (oflag & 1) && (oflag & 4)) o.push(13); o.push(b); }
    if (lx.console && lx.tty.kdMode === 0) lx.console.write(o);
    out(1, Uint8Array.from(o));
  };
  // A key may end a wait of any process, a computing program in the background or not.
  lx.ttyInput = (...a) => { const r = ttyInput(...a); lx.blockRun = 0; if (lx.poke) lx.poke(); return r; };

  // ---- pseudo-terminals ------------------------------------------------------------------------------
  // A pair: what the master writes goes through the line discipline with the pair's termios (ICRNL;
  // ICANON's line, erase, kill, ^D; ECHO back to the master; ^C a SIGINT to the processes that have
  // the slave open) into the slave's input; what the slave writes goes through OPOST/ONLCR to the
  // master. A side with nobody left: the master reads EIO, the slave reads the end (0). Which
  // processes hold a side is read from every descriptor table, as for a pipe's writers.
  const ptys = lx.ptys = new Map();                                                 // 'b0'-'b15' the BSD pairs, 'u0'... Unix98's: two namespaces, as Linux has
  const PTY_TERMIOS = () => Uint8Array.from([0x00, 0x05, 0, 0, 0x05, 0x00, 0, 0, 0xbf, 0x04, 0, 0, 0x3b, 0x8a, 0, 0, 0,
    3, 0x1c, 0x7f, 0x15, 4, 0, 1, 0, 0x11, 0x13, 0x1a, 0, 0x12, 0x0f, 0x17, 0x16, 0, 0, 0]);
  // Every descriptor table but the stale ones: the running thread's is `fds`, and the table it shares with
  // its sibling threads (lx.fdt, which they hold) is only written back at a switch -- read beside `fds`, a
  // descriptor this thread closed still held its socket or pipe open (Ruby: a connect to a listener closed
  // by the thread that ran said connected; a pipe's reader waited for a writer its own thread had closed).
  const fdTables = () => [fds, ...lx.procs.filter((q) => q.fds !== lx.fdt || !lx.fdt).map((q) => q.fds)];
  const ptyHeld = (pr, master) => fdTables().some((t) => t.some((f) => f && f.pty === pr && f.ptyMaster === master));
  const ptyFlags = (pr) => { const d = new DataView(pr.termios.buffer, pr.termios.byteOffset, 36); return { iflag: d.getUint32(0, true), oflag: d.getUint32(4, true), lflag: d.getUint32(12, true) }; };
  const ptyOut = (pr, bytes) => {                                         // the slave's side, to the master: OPOST/ONLCR
    const { oflag } = ptyFlags(pr);
    for (const b of bytes) { if (b === 10 && (oflag & 1) && (oflag & 4)) pr.toMaster.push(13); pr.toMaster.push(b); }
  };
  /** A signal to every process that has the pair's slave open. */
  const ptySignal = (pr, sig) => {
    if (fds.some((f) => f && f.pty === pr && !f.ptyMaster)) post(lx, sig);
    for (const q of [...lx.procs]) if (q.fds.some((f) => f && f.pty === pr && !f.ptyMaster)) post(q, sig);
  };
  const ptyIn = (pr, bytes) => {                                          // the master's side, to the slave: the line discipline
    const { iflag, lflag } = ptyFlags(pr), echo = (lflag & 8) !== 0, vintr = pr.termios[17];
    for (let b of bytes) {
      if (b === 13 && (iflag & 0x100)) b = 10;                           // ICRNL
      if (b === vintr && (lflag & 1)) { pr.line.length = 0; if (echo) ptyOut(pr, [0x5e, 0x43, 10]); ptySignal(pr, 2); continue; }   // ^C: SIGINT
      if (!(lflag & 2)) { pr.toSlave.push(b); if (echo) ptyOut(pr, [b]); continue; }   // non-canonical
      const line = pr.line;
      if (b === 0x7f || b === 8) { if (line.length) { line.pop(); if (echo) ptyOut(pr, [8, 32, 8]); } continue; }
      if (b === 0x15) { while (line.length) { line.pop(); if (echo) ptyOut(pr, [8, 32, 8]); } continue; }   // ^U
      if (b === 4) { pr.toSlave.push(...line); line.length = 0; pr.eof = !pr.toSlave.length; continue; }   // ^D
      line.push(b);
      if (echo) ptyOut(pr, b < 32 && b !== 10 && b !== 9 ? [0x5e, b + 64] : [b]);
      if (b === 10) { pr.toSlave.push(...line); line.length = 0; }
    }
  };
  /** Open a side: `i` the pair's number (-1: the first free one, for /dev/ptmx). */
  const ptyOpen = (node, f) => {
    if (node.dev === 'ptm' || node.dev === 'ptmx') {
      const free = (k) => !ptys.has(k) || !ptyHeld(ptys.get(k), true) && !ptyHeld(ptys.get(k), false);
      let key = node.dev === 'ptm' ? node.pty : null, n = 0;
      if (key === null) { for (; n < 64 && !free('u' + n); n++); if (n === 64) return -E.ENOSPC; key = 'u' + n; }
      else if (!free(key)) return -5;                                     // EIO: in use, as Linux answers (xterm tries the next)
      else n = +key.slice(1);
      ptys.set(key, { i: n, toSlave: [], toMaster: [], line: [], eof: false, termios: PTY_TERMIOS(), rows: 24, cols: 80, locked: node.dev === 'ptmx' });
      if (node.dev === 'ptmx') fs.set('/dev/pts/' + n, { dev: 'pts', pty: key, rdev: 0x8800 | n, mtime: lx.now(), mode: 0o620 });
      f.pty = ptys.get(key); f.ptyMaster = true; return 0;
    }
    const pr = ptys.get(node.pty);
    if (!pr || pr.locked || !ptyHeld(pr, true)) return -5;               // EIO: no master, or still locked (unlockpt)
    f.pty = pr; f.ptyMaster = false; return 0;
  };
  const ptyRead = (f, n) => {
    const pr = f.pty;
    if (f.ptyMaster) {
      if (!pr.toMaster.length) return !ptyHeld(pr, false) && pr.slaveSeen ? -5 : (f.flags & 0x800) ? -E.EAGAIN : BLOCK;   // EIO once the slave is gone
      return Uint8Array.from(pr.toMaster.splice(0, n));
    }
    if (!pr.toSlave.length) {
      if (pr.eof) { pr.eof = false; return new Uint8Array(0); }
      if (!ptyHeld(pr, true)) return new Uint8Array(0);                  // the master is gone: the end
      if (f.flags & 0x800) return -E.EAGAIN;
      if (!(ptyFlags(pr).lflag & 2) && pr.termios[23] === 0) return new Uint8Array(0);   // VMIN 0
      return BLOCK;
    }
    let take = n;
    if (ptyFlags(pr).lflag & 2) { const nl = pr.toSlave.indexOf(10); if (nl >= 0) take = Math.min(n, nl + 1); }
    return Uint8Array.from(pr.toSlave.splice(0, take));
  };
  const ptyReady = (f) => (f.ptyMaster ? f.pty.toMaster.length > 0 || (f.pty.slaveSeen && !ptyHeld(f.pty, false)) : f.pty.toSlave.length > 0 || f.pty.eof || !ptyHeld(f.pty, true));
  const ptyIoctl = (f, req, arg) => {
    const pr = f.pty;
    switch (req) {
      case 0x5401: wrBytes(arg, pr.termios); return 0;                     // TCGETS
      case 0x5402: case 0x5403: case 0x5404: pr.termios = rdBytes(arg, 36); return 0;   // TCSETS(W/F)
      case 0x5413: wr8(arg, pr.rows & 0xff); wr8(arg + 1, pr.rows >> 8); wr8(arg + 2, pr.cols & 0xff); wr8(arg + 3, pr.cols >> 8); wr32(arg + 4, 0); return 0;   // TIOCGWINSZ
      case 0x5414: {                                                        // TIOCSWINSZ: SIGWINCH to the slave's processes
        const rows = rd8(arg) | (rd8(arg + 1) << 8), cols = rd8(arg + 2) | (rd8(arg + 3) << 8);
        if (rows !== pr.rows || cols !== pr.cols) { pr.rows = rows; pr.cols = cols; ptySignal(pr, 28); }
        return 0;
      }
      case 0x80045430: wr32(arg, pr.i); return 0;                          // TIOCGPTN
      case 0x40045431: pr.locked = rd32(arg) !== 0; return 0;              // TIOCSPTLCK (unlockpt)
      case 0x541b: wr32(arg, f.ptyMaster ? pr.toMaster.length : pr.toSlave.length); return 0;   // FIONREAD
      case 0x540b: if (arg === 0 || arg === 2) pr.toSlave.length = 0; if (arg === 1 || arg === 2) pr.toMaster.length = 0; return 0;   // TCFLSH
      // The terminal's foreground process group: a session leader's when it takes the terminal
      // (TIOCSCTTY), then what tcsetpgrp says. An interactive shell loops until tcgetpgrp equals its
      // own group: answered with the caller's pid, a shell started under another (sh -c 'sh -i')
      // looped for ever.
      case 0x540e: pr.fg = lx.pgid; lx.ctty = pr; return 0;                 // TIOCSCTTY: our controlling terminal
      case 0x540f: wr32(arg, pr.fg ?? lx.pgid); return 0;                   // TIOCGPGRP
      case 0x5410: pr.fg = rd32(arg) | 0; return 0;                         // TIOCSPGRP
      case 0x5429: wr32(arg, lx.sid); return 0;                             // TIOCGSID
      default: return 0;                                                    // TIOCNOTTY, TIOCPKT, TCXONC, TCSBRK...
    }
  };
  /** `n` bytes of zeroed guest memory, as an anonymous mmap gives them: what a JavaScript library hands
   *  its caller (an SDL_Surface, an event, a string). */
  lx.alloc = (n) => {
    const size = Math.ceil(Math.max(1, n) / PAGE) * PAGE, at = takeRange(size);
    if (!at) throw new Error('mirage-linux: out of address space');
    mapRange(at, at + size, true); cpu.setCR3(cpu.cr3);
    return at;
  };
  /** As lx.alloc, in frames that follow each other in the machine's memory; 0 when no such run is left. */
  lx.allocTogether = (n) => {
    const size = Math.ceil(Math.max(1, n) / PAGE) * PAGE; if (lx.nextFrame + size + 0x10000 > ramTop()) return 0;
    const at = takeRange(size); if (!at) return 0;
    for (let v = at >>> 22; v <= (at + size - 1) >>> 22; v++) { const a = PD_BASE + v * 4; if (!(dv.getUint32(a, true) & 1)) dv.setUint32(a, (allocFrame() | 7) >>> 0, true); }
    const f = lx.nextFrame; lx.nextFrame += size; mem.u8.fill(0, f, f + size);
    for (let i = 0; i < size; i += PAGE) { lx.pages.set((at + i) >>> 12, { frame: f + i, write: true }); setPte((at + i) >>> 12, f + i, true); mem.refreshPage((at + i) >>> 12); }
    cpu.setCR3(cpu.cr3); return at;
  };
  lx.addFile = (path, bytes) => { const p = norm(path, '/'), old = watchers.size && getNode(p); mkdirs(parent(p)); fs.set(p, { data: Uint8Array.from(bytes), size: bytes.length, mtime: lx.now() }); gone.delete(p); if (watchers.size) { tell(p, old ? IN.MODIFY : IN.CREATE); tell(p, IN.CLOSE_WRITE); } };
  /** A file removed from outside (a page's editor, src/live.js), as unlink would. */
  lx.removeFile = (path) => { const p = norm(path, '/'); const n = fs.get(p); if (!n || n.dir) return false; fs.delete(p); gone.add(p); n.nlink = (n.nlink ?? 1) - 1; tellGone(p, n); return true; };
  lx.readFile = (path) => { const r = resolve(path, '/'), n = r && getNode(r); return n && !n.dir && n.link === undefined ? (fresh(n), dataOf(n), sharedIn(n), n.data.subarray(0, n.size)) : null; };
  lx.mkdir = (path) => mkdirs(norm(path, '/'));
  /** The user's name, on uid 0 (everything runs as root here): first in /etc/passwd, so getpwuid(0)
   *  answers it, the image's own entries kept after it. A page sets the visitor's choice, `oasis run`
   *  the host's login. Returns the name as kept (lowercase letters, digits, - and _). */
  lx.setUser = (name) => {
    const n = String(name || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').replace(/^[^a-z_]+/, '').slice(0, 31) || 'player';
    const had = lx.readFile('/etc/passwd');
    const rest = had ? new TextDecoder().decode(had).split('\n').filter((l) => l && !l.startsWith(n + ':')) : ['root:x:0:0:root:/root:/bin/sh'];
    lx.addFile('/etc/passwd', new TextEncoder().encode([`${n}:x:0:0:${n}:/root:/bin/sh`, ...rest].join('\n') + '\n'));
    mkdirs('/root');                                           // its home, which a tree made of packages alone has not
    lx.user = n;
    return n;
  };
  /** What the run left that the host's tree does not have — for an OASIS `run` layer
   *  (tools/oasis.mjs), which keeps it as a layer of its own: files and directories made or
   *  changed, symbolic links, and the host's paths that were removed. /dev and /proc are the
   *  system's, not the run's. */
  lx.changes = () => {
    const files = [], dirs = [], links = [], removed = [];
    const same = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
    for (const [p, n] of fs) {
      if (p === '/' || p === '/dev' || p.startsWith('/dev/') || p === '/proc' || p.startsWith('/proc/') || n.sock) continue;
      const st = lx.host ? lx.host.lstat(p) : null, mode = n.mode === undefined ? undefined : n.mode & 0o7777;
      const modeSame = !st || mode === undefined || st.mode === undefined || (st.mode & 0o7777) === mode;
      if (n.dir) { if (!st || st.type !== 'dir' || !modeSame) dirs.push({ path: p, mode, mtime: n.mtime }); continue; }
      if (n.link !== undefined) { if (!st || st.type !== 'link' || st.target !== n.link) links.push({ path: p, target: n.link }); continue; }
      if (n.data === undefined) continue;
      sharedIn(n);
      const unchanged = st && st.type === 'file' && n.host === p && modeSame
        && (n.data === null || (n.size === st.size && same(n.data.subarray(0, n.size), lx.host.read(p))));
      if (!unchanged) files.push({ path: p, bytes: dataOf(n).subarray(0, n.size), mode, mtime: n.mtime });
    }
    for (const p of gone) if (!fs.has(p) && lx.host && lx.host.lstat(p)) removed.push(p);
    return { files, dirs, links, removed };
  };
  lx.chdir = (path) => { lx.cwd = norm(path, '/'); };
  lx.stdin = new Uint8Array(0); lx.stdinPos = 0;
  lx.exe = '/a.out';
  // Time runs with the guest's cycles from a fixed start, so a run repeats. A benchmark wants the
  // host's clock instead — how fast MIRAGE really is — and `realTime` (run.mjs: MIRAGE_LXWALLCLOCK=1)
  // gives every clock the wall clock.
  lx.epoch = 1767225600;                                       // 2026-01-01T00:00:00Z
  lx.realTime = !!realTime;
  lx.now = () => lx.realTime ? Date.now() / 1000 : lx.epoch + cpu.cycles / (machine.cyclesPerSecond || 1e8);
  // The page's monotonic clock is its machine's wall clock (machine.wallClockMs), which a kept moment
  // taken back goes on from (src/snapshot.js): a timer's deadline is in the time it was set in.
  lx.mono = () => lx.realTime ? (machine.wallClockMs ? machine.wallClockMs() : performance.now()) / 1000 : cpu.cycles / (machine.cyclesPerSecond || 1e8);
  if (machine.midi) lx.midi();                                       // the BIOS's MPU-401 made it already: on lx's clock now

  // File descriptors: 0-2 are the pipes the oracle has (Docker without -t), never a terminal.
  const fds = [{ pipe: 0 }, { pipe: 1 }, { pipe: 2 }];
  lx.fds = fds;
  const fdOf = (fd) => { const f = fds[fd]; if (!f) throw E.EBADF; return f; };
  // Close-on-exec is a flag of the descriptor NUMBER, not of the open file it shares with its dups:
  // lx.cloexec holds those numbers, saved with the process; execve closes them.
  lx.cloexec = new Set();
  const newFd = (f, min = 0, cloexec = false) => { let i = min; while (fds[i]) i++; fds[i] = f; if (cloexec) lx.cloexec.add(i); else lx.cloexec.delete(i); return i; };
  /*
   * Record locks (fcntl's F_GETLK, F_SETLK, F_SETLKW; `file`: the open file's own, F_OFD_*): node.locks, { who, wr,
   * lo, hi } with hi past the last byte (Infinity: to the end, wherever it goes). `who` is the process -- its thread
   * group -- or the open file. A lock counts while who still has the file open, so a process's end, its exec or a
   * kill gives its locks back with no more to do; close(2) of any descriptor of the file drops the process's.
   */
  const openIn = (table, node, who) => table.some((f) => f && (typeof who === 'object' ? f === who : f.node === node));
  const lockHeld = (node, { who }) => openIn(fds, node, who) && (typeof who === 'object' || who === (lx.tgid ?? lx.pid))
    || lx.procs.some((q) => (typeof who === 'object' || who === (q.tgid ?? q.pid)) && openIn(q.fds, node, who));
  /** op 'get', 'set' or 'wait'; l { type: 0 read, 1 write, 2 unlock; whence, start, len }. 'get' leaves in l what stands in the way, or type 2. */
  lx.lockFile = (fd, op, file, l) => {
    const f = fdOf(fd), node = f.node;
    if (!node || node.dir || node.dev) { if (op === 'get') l.type = 2; return 0; }
    if (l.type > 2 || l.whence > 2) return -E.EINVAL;
    if (op !== 'get' && l.type !== 2 && (f.flags & 3) === (l.type ? 0 : 1)) return -E.EBADF;   // a write lock wants the file open for writing
    let lo = l.start + (l.whence === 1 ? f.pos : l.whence === 2 ? node.size : 0), hi = l.len > 0 ? lo + l.len : l.len < 0 ? lo : Infinity;
    if (l.len < 0) lo += l.len;
    if (lo < 0) return -E.EINVAL;
    const who = file ? f : lx.tgid ?? lx.pid, over = (k) => k.lo < hi && lo < k.hi;
    const inWay = l.type === 2 ? null : (node.locks || []).find((k) => k.who !== who && over(k) && (k.wr || l.type === 1) && lockHeld(node, k));
    if (op === 'get') {
      if (!inWay) { l.type = 2; return 0; }
      Object.assign(l, { type: inWay.wr ? 1 : 0, whence: 0, start: inWay.lo, len: inWay.hi === Infinity ? 0 : inWay.hi - inWay.lo, pid: typeof inWay.who === 'object' ? -1 : inWay.who });
      return 0;
    }
    if (inWay) return op === 'wait' ? BLOCK : -E.EAGAIN;
    const left = (node.locks || []).filter((k) => lockHeld(node, k)).flatMap((k) => (k.who !== who || !over(k) ? [k] : [...(k.lo < lo ? [{ ...k, hi: lo }] : []), ...(k.hi > hi ? [{ ...k, lo: hi }] : [])]));
    if (l.type !== 2) {                                                   // with its own of the same kind it touches: one lock, as Linux keeps them
      const k = { who, wr: l.type === 1, lo, hi };
      for (let i = left.length; i--;) { const o = left[i]; if (o.who === who && o.wr === k.wr && o.lo <= k.hi && k.lo <= o.hi) { k.lo = Math.min(k.lo, o.lo); k.hi = Math.max(k.hi, o.hi); left.splice(i, 1); } }
      left.push(k); left.sort((x, y) => x.lo - y.lo);
    }
    if (left.length) node.locks = left; else delete node.locks;
    return 0;
  };
  const LOCKS = { 5: ['get'], 6: ['set'], 7: ['wait'], 36: ['get', true], 37: ['set', true], 38: ['wait', true] };
  /** fcntl's lock commands by their x86-64 numbers, on a struct flock whose offsets and lengths are `wide` (8 bytes, from `at`) or not; null if it is no lock command. */
  lx.fcntlLock = (fd, cmd, p, wide, at) => {
    const c = LOCKS[cmd];
    if (!c) return null;
    const n = wide ? 8 : 4, b = rdBytes(p, at + 2 * n + 4), d = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const num = (o) => (wide ? Number(d.getBigInt64(o, true)) : d.getInt32(o, true));
    const l = { type: d.getUint16(0, true), whence: d.getUint16(2, true), start: num(at), len: num(at + n), pid: d.getInt32(at + 2 * n, true) };
    const r = lx.lockFile(fd, c[0], !!c[1], l);
    if (c[0] === 'get' && r === 0) {
      d.setUint16(0, l.type, true);
      if (l.type !== 2) { d.setUint16(2, l.whence, true); [l.start, l.len].forEach((v, i) => (wide ? d.setBigInt64(at + i * n, BigInt(v), true) : d.setInt32(at + i * n, v, true))); d.setInt32(at + 2 * n, l.pid, true); }
      wrBytes(p, b);
    }
    return r;
  };
  /*
   * inotify: what the calls here and the host (lx.addFile, a page's editor) do to the files a program watches -- made,
   * written, closed, renamed, removed, their mode or times set -- as Linux words it. Reads (IN_ACCESS) are not told.
   * A watch is the file's (its node), whatever its name becomes; nothing is done while nobody watches.
   */
  const IN = { MODIFY: 2, ATTRIB: 4, CLOSE_WRITE: 8, CLOSE_NOWRITE: 16, OPEN: 32, MOVED_FROM: 64, MOVED_TO: 128, CREATE: 256, DELETE: 512, DELETE_SELF: 1024, MOVE_SELF: 2048, IGNORED: 0x8000, ISDIR: 0x40000000, ONESHOT: 0x80000000 };
  const watchers = new Set(); let cookies = 0;
  const SELF = IN.DELETE_SELF | IN.MOVE_SELF, NAMED = IN.CREATE | IN.DELETE | IN.MOVED_FROM | IN.MOVED_TO;   // the watched file's own; its directory's alone
  const tell = (path, what, dir = false, cookie = 0, node = getNode(path)) => {
    if (!watchers.size) return;
    const name = path && path.slice(path.lastIndexOf('/') + 1);
    if (path && !(what & SELF)) tellNode(getNode(parent(path)), what, dir, cookie, name);      // the directory first, as Linux does
    if (!(what & NAMED)) tellNode(node, what, dir, cookie, '');
  };
  const tellNode = (node, what, dir = false, cookie = 0, name = '') => {
    if (node) for (const w of watchers) for (const [wd, x] of w.watches) {
      const mask = what & x.mask;
      if (x.node !== node || !mask) continue;
      const e = { wd, mask: mask | (dir ? IN.ISDIR : 0), cookie, name }, last = w.q[w.q.length - 1];
      if (!last || last.wd !== e.wd || last.mask !== e.mask || last.cookie !== e.cookie || last.name !== e.name) { if (w.q.length < 16384) w.q.push(e); }   // twice the same is told once
      if (x.mask & IN.ONESHOT) unwatch(w, wd);
    }
  };
  const unwatch = (w, wd) => { w.watches.delete(wd); w.q.push({ wd, mask: IN.IGNORED, cookie: 0, name: '' }); };
  /** A file with no name left: told, and its watches end. */
  const tellEnd = (node) => {
    tellNode(node, IN.DELETE_SELF);
    for (const w of watchers) for (const [wd, x] of w.watches) if (x.node === node) unwatch(w, wd);
  };
  /** The name `path` is no more, of `node`: the file goes with its last one. */
  const tellGone = (path, node) => {
    if (!watchers.size) return;
    if (!node.dir) tellNode(node, IN.ATTRIB);
    if (node.dir || !node.nlink) tellEnd(node);
    tell(path, IN.DELETE, !!node.dir);
  };
  /** A descriptor let go of `f`: told when it was the last, in any process; a watcher nobody holds is forgotten. */
  const letGo = (f) => {
    if (!watchers.size || !f || !(f.ino || (f.node && f.path))) return;
    const me = lx.tgid ?? lx.pid;
    if (fds.includes(f) || lx.procs.some((q) => (q.tgid ?? q.pid) !== me && q.fds.includes(f))) return;
    if (f.ino) watchers.delete(f.ino); else tell(f.path, f.flags & 3 ? IN.CLOSE_WRITE : IN.CLOSE_NOWRITE, !!f.node.dir, 0, f.node);
  };
  const inotifyRead = (f, buf, n) => {
    const q = f.ino.q, bytes = [];
    if (!q.length) return f.flags & 0x800 ? -E.EAGAIN : BLOCK;
    while (q.length) {
      const e = q[0], name = e.name ? new TextEncoder().encode(e.name) : [], len = e.name ? Math.ceil((name.length + 1) / 16) * 16 : 0;
      if (bytes.length + 16 + len > n) break;
      const b = new Uint8Array(16 + len), d = new DataView(b.buffer);
      d.setInt32(0, e.wd, true); d.setUint32(4, e.mask >>> 0, true); d.setUint32(8, e.cookie, true); d.setUint32(12, len, true); b.set(name, 16);
      bytes.push(...b); q.shift();
    }
    if (!bytes.length) return -E.EINVAL;                                    // no room for one
    wrBytes(buf, Uint8Array.from(bytes)); return bytes.length;
  };
  const inotifyOf = (fd) => { const f = fdOf(fd); if (!f.ino) throw E.EINVAL; return f.ino; };
  /** truncate: the file cut, or zeros to its new end. */
  const setLength = (node, n) => {
    if (node.dir) return -E.EISDIR;
    if (node.dev || n > 0x7fffffff) return -E.EINVAL;
    dataOf(node); sharedIn(node); grow(node, n);
    node.data.fill(0, Math.min(n, node.size), n); node.size = n; node.mtime = lx.now(); sharedCut(node, n); return 0;
  };
  const grow = (node, size) => {
    if (node.image) { const d = new Uint8Array(Math.max(size, node.data.length)); d.set(node.data); node.data = d; delete node.image; return; }
    if (size <= node.data.length) return;
    const d = new Uint8Array(Math.max(size, node.data.length * 2, 256)); d.set(node.data); node.data = d;
  };
  // ---- signals -------------------------------------------------------------------------------------
  // Delivered as i386 Linux delivers them (arch/x86/kernel/signal.c): at the end of a system call, or
  // to a call that waits, which they interrupt (EINTR) or, for a handler with SA_RESTART and a call
  // that may restart, run again after it. A handler gets a frame on the user stack — sigframe, or
  // rt_sigframe for SA_SIGINFO — whose sigcontext sigreturn / rt_sigreturn restores; the x87 and SSE
  // state is kept beside, by frame. Per process: the handlers (lx.sigHandlers: 0 default, 1 ignore,
  // else the address), their flags, masks and restorers (lx.sigInfo), the blocked set
  // (lx.sigBlocked, two words), the pending set, sigsuspend's saved mask, the alarm (alarm,
  // setitimer ITIMER_REAL). Signals come from kill, a child's end (SIGCHLD), ^C on the console
  // (SIGINT), the alarm, and faults with a handler. A process takes its signals at its system calls:
  // one that computes without any is reached at its next call.
  lx.sigHandlers = []; lx.sigInfo = []; lx.sigBlocked = [0, 0]; lx.sigPend = new Set(); lx.sigSaved = null;
  lx.alarmAt = null; lx.alarmEvery = 0; lx.ptimers = new Map(); lx.fpuFrames = new Map();
  lx.pgid = 1; lx.sid = 1;                                                // process group and session (fork keeps them, setsid and setpgid change them)
  lx.ctty = null;                                                         // the controlling terminal: null the console, a pty pair, undefined none (after setsid)
  const DEFAULT_IGNORE = new Set([17, 18, 19, 20, 21, 22, 23, 28]);         // CHLD CONT, the stops (no job control), URG WINCH
  const SA_NOCLDSTOP = 1, SA_SIGINFO = 4, SA_RESTORER = 0x04000000, SA_RESTART = 0x10000000, SA_NODEFER = 0x40000000, SA_RESETHAND = 0x80000000;
  const bitOf = (s) => (s <= 32 ? [(1 << (s - 1)) >>> 0, 0] : [0, (1 << (s - 33)) >>> 0]);
  const blockedSig = (m, s) => s !== 9 && s !== 19 && ((s <= 32 ? m[0] >>> (s - 1) : m[1] >>> (s - 33)) & 1) === 1;
  const unblockable = (m) => [(m[0] & ~((1 << 8) | (1 << 18))) >>> 0, m[1] >>> 0];   // never SIGKILL nor SIGSTOP
  const RESTARTABLE = new Set([3, 4, 145, 146, 114, 7, 54, 102, 5, 180, 181, 290, 291, 292, 293]);   // read write readv writev wait4 waitpid ioctl socketcall open pread pwrite sock calls
  /** A signal to a process: `t` is lx (the one running) or one put aside in lx.procs. */
  const post = (t, sig) => {
    const handlers = t === lx ? lx.sigHandlers : t.sig, h = handlers[sig] || 0;
    if (h === 1 || (h === 0 && DEFAULT_IGNORE.has(sig))) return;         // ignored
    if (t !== lx && h === 0) { endOther(t, sig); return; }                // its default: the end
    t.sigPend.add(sig);
    if (t === lx && lx.poke) lx.poke();                                  // its Worker computes and the machine sleeps on it
  };
  /** Another process ends by a signal: its pages back, its status to its parent. */
  const endOther = (q, sig) => {
    const i = lx.procs.indexOf(q); if (i < 0) return;
    lx.procs.splice(i, 1);
    if (q.pid === lx.rootPid) { lx.rootPid = lx.pid; exit(0, sig); return; }   // the first process: the run ends with its signal, as a container's does
    if (q.wasm && q.wasm.end) q.wasm.end();                              // an HLE node's Worker ends with it
    // Its frames only: the page directory holds the running process's mappings, not q's (clearing
    // q's addresses there took them from the killer — busybox timeout's watcher, after its kill).
    for (const pg of q.pages.values()) dropPage(pg);
    const parent = q.ppid === lx.pid ? lx : lx.procs.find((x) => x.pid === q.ppid);
    ((parent && parent.zombies) || lx.orphans).set(q.pid, sig & 0x7f);
    if (parent) post(parent, 17);
  };
  const raise = (sig) => {
    if (sig === 0) return 0;
    if (sig < 1 || sig > 64) return -E.EINVAL;
    post(lx, sig); return 0;
  };
  /** tkill: one thread, this one or another of the process (Mono's collector stops the others with SIGPWR). A default that ends it ends them all. */
  const tkill = (tid, sig) => {
    const q = tid === lx.pid ? lx : lx.procs.find((x) => x.pid === tid);
    if (!q) return -3;                                                    // ESRCH
    if (q === lx || !sig || sig < 0 || sig > 64) return raise(sig);
    post(q.vm === lx.vm && !lx.sigHandlers[sig] && !DEFAULT_IGNORE.has(sig) ? lx : q, sig);
    return 0;
  };
  /** A handler set by one thread is all its process's: the others' copies follow. */
  const shareHandler = (sig) => { const me = lx.tgid ?? lx.pid; for (const q of lx.procs) if (q.vm === lx.vm && (q.tgid ?? q.pid) === me) { q.sig[sig] = lx.sigHandlers[sig]; q.sigInfo[sig] = lx.sigInfo[sig]; } };
  // For src/android's bionic (Mono stops its threads with pthread_kill; a handler one sets is everyone's).
  lx.tkill = tkill; lx.shareHandler = shareHandler;
  /** sigsuspend from HLE: the mask given until a signal comes (true then; its handler's frame restores the old mask). */
  lx.suspendOn = (lo) => { if (lx.sigSaved === null) { lx.sigSaved = lx.sigBlocked; lx.sigBlocked = unblockable([lo >>> 0, lx.sigBlocked[1]]); } return deliverable() !== 0; };
  const r0Now = () => cpu.reg[0] >>> 0;
  /** The lowest signal pending that the mask lets through, or 0. */
  const deliverable = () => { let best = 0; for (const s of lx.sigPend) if (!blockedSig(lx.sigBlocked, s) && (!best || s < best)) best = s; return best; };
  /** Build a handler's frame for `sig` and enter it; `eax` is what the interrupted code finds in EAX on return. */
  const setupFrame = (sig, h, eax) => {
    const info = lx.sigInfo[sig] || { flags: 0, mask: [0, 0], restorer: 0 }, rt = (info.flags & SA_SIGINFO) !== 0;
    const old = lx.sigSaved || lx.sigBlocked; lx.sigSaved = null;
    const r = cpu.reg, size = rt ? 268 : 108;
    const f = (((((r[4] >>> 0) - size) + 4) & ~15) - 4) >>> 0;
    for (let a = (f & ~0xfff) >>> 0; a < f + size; a += PAGE) if (!lx.pages.has(a >>> 12)) mapPage(a >>> 12, true);   // unsigned: a stack at BFFFxxxx
    const seg = (i) => cpu.seg[i] & 0xffff;
    const sc = (a) => {                                                   // struct sigcontext
      [seg(5), seg(4), seg(0), seg(3), r[7], r[6], r[5], r[4], r[3], r[2], r[1], eax, 0, 0, cpu.eip, seg(1), cpu.flags, r[4], seg(2), 0, old[0], cpu.cr2]
        .forEach((v, i) => wr32(a + i * 4, v >>> 0));
    };
    if (rt) {
      wr32(f, info.flags & SA_RESTORER ? info.restorer : f + 260); wr32(f + 4, sig); wr32(f + 8, f + 16); wr32(f + 12, f + 144);
      for (let i = 0; i < 128; i += 4) wr32(f + 16 + i, 0);
      wr32(f + 16, sig);                                                  // siginfo: signo, errno, code (SI_USER)
      // A POSIX timer's: SI_TIMER, its id, overrun and sigev_value (PHP's max_execution_time handler checks the value)
      for (const [id, t] of lx.ptimers) if (t.due && t.signo === sig) { t.due = false; wr32(f + 24, -2); wr32(f + 28, id); wr32(f + 32, t.overrun); wr32(f + 36, t.value); break; }
      for (let i = 0; i < 20; i += 4) wr32(f + 144 + i, 0); wr32(f + 152, 2);   // ucontext: flags, link, stack (SS_DISABLE)
      sc(f + 164); wr32(f + 252, old[0]); wr32(f + 256, old[1]);
      [0xb8, 0xad, 0, 0, 0, 0xcd, 0x80, 0].forEach((b, i) => wr8(f + 260 + i, b));   // mov $173,%eax; int $0x80
      r[2] = f + 16; r[1] = f + 144;
    } else {
      wr32(f, info.flags & SA_RESTORER ? info.restorer : f + 100); wr32(f + 4, sig);
      sc(f + 8); wr32(f + 96, old[1]);
      [0x58, 0xb8, 0x77, 0, 0, 0, 0xcd, 0x80].forEach((b, i) => wr8(f + 100 + i, b));   // pop %eax; mov $119,%eax; int $0x80
      r[2] = 0; r[1] = 0;
    }
    if (cpu.fst) lx.fpuFrames.set(f, { fst: cpu.fst.slice(), ftop: cpu.ftop, fsw: cpu.fsw, fcw: cpu.fcw, focc: cpu.focc.slice(), xmm: cpu.xmm ? new Uint8Array(cpu.xmm.u8).slice() : null });
    r[4] = f; r[0] = sig; cpu.eip = h >>> 0;
    cpu.flags = cpu.flags & ~0x500;                                       // DF and TF off, as the kernel clears them
    const add = info.flags & SA_NODEFER ? [0, 0] : bitOf(sig);
    lx.sigBlocked = unblockable([lx.sigBlocked[0] | info.mask[0] | add[0], lx.sigBlocked[1] | info.mask[1] | add[1]]);
    if (info.flags & SA_RESETHAND) { lx.sigHandlers[sig] = 0; lx.sigInfo[sig] = undefined; }
  };
  /** Take the signals that can be taken now. `waiting`: the number of a call that waits (its int 80h
   *  rewound): interrupted (EINTR), or run again after the handler (SA_RESTART on a call that may).
   *  True when a handler was entered or the process ended. */
  const takeSignals = (waiting) => {
    for (let s; (s = deliverable());) {
      lx.sigPend.delete(s);
      const h = lx.sigHandlers[s] || 0;
      if (h === 1 || (h === 0 && DEFAULT_IGNORE.has(s))) continue;
      if (h === 0) { exit(0, s); return true; }
      let eax = cpu.reg[0] >>> 0;
      if (waiting !== undefined) {
        leftOver(waiting, cpu.reg[3] >>> 0, cpu.reg[1] >>> 0, cpu.reg[2] >>> 0, cpu.reg[6] >>> 0);
        lx.wake = null;
        const info = lx.sigInfo[s] || { flags: 0 };
        if ((info.flags & SA_RESTART) && RESTARTABLE.has(waiting)) eax = waiting;   // the call again, from its int 80h
        else { cpu.eip = (cpu.eip + 2) >>> 0; eax = -E.EINTR >>> 0; }
      }
      setupFrame(s, h, eax);
      return true;
    }
    return false;
  };
  /** The alarm: SIGALRM when its time comes (alarm, setitimer ITIMER_REAL). */
  const checkAlarm = () => {
    if (lx.alarmAt === null || lx.mono() < lx.alarmAt) return;
    lx.alarmAt = lx.alarmEvery ? lx.alarmAt + lx.alarmEvery : null;
    post(lx, 14);
  };
  /** POSIX timers (timer_create): each one due posts its signal, SIGEV_SIGNAL or SIGEV_THREAD_ID alike; SIGEV_NONE posts nothing. */
  const checkTimers = () => {
    if (!lx.ptimers || !lx.ptimers.size) return;
    const now = lx.mono();
    for (const t of lx.ptimers.values()) {
      if (!t.next || now < t.next) continue;
      if (t.interval) { const k = Math.floor((now - t.next) / t.interval); t.overrun = k; t.next += (k + 1) * t.interval; } else t.next = 0;
      if (t.notify !== 1) { t.due = true; post(lx, t.signo); }
    }
  };
  const sigreturn = (sc, maskLo, maskHi, frame) => {
    const r = cpu.reg, v = (i) => rd32(sc + i * 4) >>> 0;
    r[7] = v(4); r[6] = v(5); r[5] = v(6); r[4] = v(7); r[3] = v(8); r[2] = v(9); r[1] = v(10); r[0] = v(11);
    cpu.eip = v(14);
    cpu.flags = (cpu.flags & ~0x50dd5) | (v(16) & 0x50dd5);              // what user code may change (the kernel's FIX_EFLAGS)
    lx.sigBlocked = unblockable([maskLo >>> 0, maskHi >>> 0]);
    const fp = lx.fpuFrames.get(frame);
    if (fp && cpu.fst) { cpu.fst.set(fp.fst); cpu.ftop = fp.ftop; cpu.fsw = fp.fsw; cpu.fcw = fp.fcw; cpu.focc.set(fp.focc); if (fp.xmm) cpu.xmm.u8.set(fp.xmm); lx.fpuFrames.delete(frame); }
  };
  const readMask = (a, words = 2) => (a ? [rd32(a) >>> 0, words === 2 ? rd32(a + 4) >>> 0 : lx.sigBlocked[1]] : null);
  const setMask = (how, m) => {
    const b = lx.sigBlocked;
    lx.sigBlocked = unblockable(how === 0 ? [b[0] | m[0], b[1] | m[1]] : how === 1 ? [b[0] & ~m[0], b[1] & ~m[1]] : m);
  };
  const out = (fd, bytes) => {
    const to = fd === 2 ? lx.stderr : lx.stdout;
    for (let i = 0; i < bytes.length; i++) to.push(bytes[i]);               // not push(...bytes): 128 KB of arguments is past the stack
    if (lx.onOutput) lx.onOutput(fd, bytes);
  };
  // timerfd (timerfd_create, timerfd_settime, timerfd_gettime): a timer read as a descriptor — its
  // read waits for the next expiry and answers the expirations since, as a u64. Sizecoded intros of
  // the 2020s pace their frames on one (Outline 2021's xorchitecture: 16 ms). Times on lx.mono.
  const tfdTake = (t) => {
    if (!t.next || lx.mono() < t.next) return 0;
    if (!t.interval) { t.next = 0; return 1; }
    const k = Math.floor((lx.mono() - t.next) / t.interval);
    t.next += (k + 1) * t.interval; return k + 1;
  };
  const tfdReady = (t) => t.next !== 0 && lx.mono() >= t.next;
  const itimerspec = (a) => ({ interval: rd32(a) + rd32(a + 4) / 1e9, value: rd32(a + 8) + rd32(a + 12) / 1e9 });
  const putItimerspec = (a, interval, left) => {
    for (const [o, v] of [[0, interval], [8, left]]) { const sec = Math.floor(v); wr32(a + o, sec); wr32(a + o + 4, Math.round((v - sec) * 1e9)); }
  };
  // How many bytes a write takes from its buffer, before reading it: the kernel caps every count at
  // MAX_RW_COUNT (fs/read_write.c rw_verify_area), and fb_write (drivers/video/fbdev/core/fb_io_fops.c)
  // at what remains of the framebuffer — Outline 2026's attraction & decay pwrite64s each frame with
  // whatever EDX holds (BE570E00h): the frame is copied, where MIRAGE read 3 GB and answered EFAULT.
  const isFb = (fd) => { const f = fds[fd]; return !!(f && f.node && f.node.dev === 'fb'); };
  const wrCount = (fd, n) => {
    n = Math.min(n >>> 0, 0x7ffff000);
    const f = fds[fd];
    return f && f.node && f.node.dev === 'fb' ? Math.min(n, Math.max(0, fbLen() - (f.pos || 0))) : n;
  };
  /** write(2) from guest memory: the count capped as the kernel caps it, nothing left at the end of the
   *  framebuffer ENOSPC (fb_write), a buffer that runs into an unmapped page written up to it. */
  const writeFrom = (fd, buf, n) => {
    const c = wrCount(fd, n);
    if (!c && n && isFb(fd)) return -E.ENOSPC;
    return doWrite(fd, rdBytes(buf, c, isFb(fd)));
  };
  const doWrite = (fd, bytes) => {
    const f = fdOf(fd);
    if (f.efd) {                                                         // eventfd: a 64-bit amount added to its count
      if (bytes.length < 8) return -E.EINVAL;
      const v = (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24)) >>> 0, hi = (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0;
      f.efd.count += v + hi * 4294967296; return 8;
    }
    if (f.sk) return sockWrite(f, bytes);
    if (f.pp) {
      if (f.rd) return -E.EBADF;
      // Nobody left to read it: SIGPIPE, and EPIPE if that is caught or ignored -- or if the writer is
      // PID 1, a container's init, which the kernel spares a signal left to its default (Docker: EPIPE).
      // `yes | head -3` ran for ever, yes writing into a pipe head had closed.
      if (!readerOpen(f.pp)) { if (lx.pid !== 1 || lx.sigHandlers[13]) post(lx, 13); return -32; }
      for (const b of bytes) f.pp.buf.push(b); return bytes.length;
    }
    if (f.pipe !== undefined) { if (f.pipe === 0) return -E.EBADF; out(f.pipe, bytes); return bytes.length; }
    if (f.pty) {
      if (f.ptyMaster) { ptyIn(f.pty, bytes); machine.blocked = false; return bytes.length; }
      if (!ptyHeld(f.pty, true)) return -5;                              // EIO: nobody reads the master
      ptyOut(f.pty, bytes); return bytes.length;
    }
    if (f.node.dev === 'tty') { ttyOutput(bytes); return bytes.length; }
    if (f.node.dev === 'mouse') return bytes.length;
    if (f.node.dev === 'mice') { for (const c of bytes) { lx.miceIn.push(0xfa); if (c === 0xf2) lx.miceIn.push(0x00); } return bytes.length; }
    if (f.node.dev === 'dsp') return dspWrite(f, bytes);
    if (f.node.dev === 'fb') {                                // cat image > /dev/fb0
      const base = fbOn(), room = Math.max(0, fbLen() - (f.pos || 0)), n = Math.min(bytes.length, room);
      if (!n && bytes.length) return -E.ENOSPC;
      mem.u8.set(bytes.subarray(0, n), base + (f.pos || 0)); f.pos = (f.pos || 0) + n; return n;
    }
    if (f.node.dev) return f.node.dev === 'full' ? -E.ENOSPC : bytes.length;
    if (f.node.dir) return -E.EISDIR;
    if ((f.flags & 3) === 0) return -E.EBADF;                               // O_RDONLY
    if (f.flags & 0x400) f.pos = f.node.size;                               // O_APPEND
    grow(f.node, f.pos + bytes.length);
    f.node.data.set(bytes, f.pos); sharedOut(f.node, f.pos, f.pos + bytes.length); f.pos += bytes.length;
    f.node.size = Math.max(f.node.size, f.pos); f.node.mtime = lx.now(); tell(f.path, IN.MODIFY, false, 0, f.node);
    return bytes.length;
  };
  const doRead = (fd, buf, n, at) => {
    const r = readAt(fd, buf, n, at);
    if (typeof r === 'number' && r > 0 && fds[fd] && fds[fd].etQuiet) fds[fd].etLen = etAvail(fds[fd]);   // what is left: more than that is news
    return r;
  };
  const readAt = (fd, buf, n, at) => {
    const f = fdOf(fd);
    let src;
    if (f.tfd) {
      if (n < 8) return -E.EINVAL;
      const k = tfdTake(f.tfd);
      if (!k) {
        if (f.flags & 0x800) return -E.EAGAIN;
        if (f.tfd.next && lx.wake === null) lx.wake = f.tfd.next;          // the clock may go to it
        return BLOCK;
      }
      wr32(buf, k); wr32(buf + 4, 0); return 8;
    }
    if (f.efd) {                                                         // eventfd: its count, or 1 of it as a semaphore
      if (n < 8) return -E.EINVAL;
      const e = f.efd;
      if (!e.count) return f.flags & 0x800 ? -E.EAGAIN : BLOCK;
      const v = e.sem ? 1 : e.count; e.count -= v;
      wr32(buf, v % 4294967296); wr32(buf + 4, Math.floor(v / 4294967296)); return 8;
    }
    if (f.ino) return inotifyRead(f, buf, n);
    if (f.hp) return hostRead(f, buf, n);
    if (f.sk) { const r = sockRead(f, n); if (typeof r !== 'object') return r; wrBytes(buf, r); return r.length; }
    // A pipe: what its writer left. Its writer has run to its end already (one process at a time), so an
    // empty pipe is the end of it.
    if (f.pp) {
      if (!f.rd) return -E.EBADF;
      if (!f.pp.buf.length && n > 0 && writerOpen(f.pp)) return (f.flags & 0x800) ? -E.EAGAIN : BLOCK;   // a writer may still write
      const take = f.pp.buf.splice(0, n); wrBytes(buf, Uint8Array.from(take)); return take.length;
    }
    if (f.pipe !== undefined) {
      if (f.pipe !== 0) return -E.EBADF;
      src = lx.stdin.subarray(lx.stdinPos, lx.stdinPos + n); lx.stdinPos += src.length;
    } else if (f.node.dev === 'mouse') {
      if (!lx.mouseIn.length) return (f.flags & 0x800) ? -E.EAGAIN : 0;
      src = Uint8Array.from(lx.mouseIn.splice(0, n));
    } else if (f.node.dev === 'fb') {
      const base = fbOn(), pos = at === undefined ? (f.pos || 0) : at;
      src = mem.u8.slice(base + Math.min(pos, fbLen()), base + Math.min(pos + n, fbLen()));
      if (at === undefined) f.pos = pos + src.length;
    } else if (f.node.dev === 'mice') {
      if (!lx.miceIn.length) return (f.flags & 0x800) ? -E.EAGAIN : BLOCK;   // a device that waits for a move
      src = Uint8Array.from(lx.miceIn.splice(0, n - (n % 3) || n));
    } else if (f.pty) {
      const r = ptyRead(f, n);
      if (r === BLOCK || typeof r === 'number') return r;
      src = r;
    } else if (f.node.dev === 'tty') {
      if (!lx.ttyIn.length) {
        if (lx.tty.eof) { lx.tty.eof = false; return 0; }                // ^D on an empty line
        if (f.flags & 0x800) return -E.EAGAIN;                           // O_NONBLOCK
        // Non-canonical with VMIN 0 (c_cc[6], byte 23 of termios) returns at once: SVGAlib's keyboard
        // polls the console that way, every frame of DOOM.
        const t = lx.tty.termios;
        if (t && !(termios().lflag & 2) && t[23] === 0) return 0;
        return BLOCK;                                                    // wait for a key
      }
      // Canonical mode hands out at most one line per read.
      const { lflag } = termios();
      let take = n;
      if (lflag & 2) { const nl = lx.ttyIn.indexOf(10); if (nl >= 0) take = Math.min(n, nl + 1); }
      src = Uint8Array.from(lx.ttyIn.splice(0, take));
    } else if (f.node.dev) {
      const d = f.node.dev;
      src = d === 'null' ? new Uint8Array(0) : new Uint8Array(Math.min(n, 1 << 20));
      if (d === 'random' || d === 'urandom') for (let i = 0; i < src.length; i++) src[i] = (lx.rng = (Math.imul(lx.rng || 12345, 1103515245) + 12345) >>> 0) >>> 24;
    } else {
      if (f.node.dir) return -E.EISDIR;
      if ((f.flags & 3) === 1) return -E.EBADF;                             // O_WRONLY
      const pos = at === undefined ? f.pos : at;
      sharedIn(f.node, pos, pos + n);
      src = f.node.data.subarray(Math.min(pos, f.node.size), Math.min(pos + n, f.node.size));
      if (at === undefined) f.pos += src.length;
      if (src.length && f.node.atime <= f.node.mtime) f.node.atime = lx.now();   // relatime: the first read since it was modified
    }
    wrBytes(buf, src); return src.length;
  };
  lx.umask = 0o022;
  const doOpen = (path, flags, base = lx.cwd, mode = 0o666) => {
    // /proc/self/exe and /proc/self/fd/N open the file they name, as Linux's magic links do (a memfd's too):
    // the 4k intros' packers read their payload from their own file.
    const m = magicLink(path);
    if (m) return m.node && !m.node.dir ? newFd({ node: m.node, path: m.path, pos: 0, flags }, 0, (flags & 0x80000) !== 0) : -E.ENOENT;
    const p = resolve(path, base);
    if (p === null) return -E.ENOENT;
    let node = getNode(p);
    if (node && (flags & 0xc0) === 0xc0) return -E.EEXIST;                  // O_CREAT|O_EXCL
    if (!node) {
      if (!(flags & 0x40)) return -E.ENOENT;                                // O_CREAT
      const dir = getNode(parent(p));
      if (!dir) return -E.ENOENT;
      if (!dir.dir) return -E.ENOTDIR;
      // The mode asked for, less the umask: ld creates its output 0777 and the program is executable.
      node = { data: new Uint8Array(0), size: 0, mtime: lx.now(), mode: (mode & ~lx.umask) & 0o7777 }; fs.set(p, node); gone.delete(p); tell(p, IN.CREATE);   // made again: no longer a removal
    }
    if (node.dir && (flags & 3)) return -E.EISDIR;
    fresh(node);
    if (!node.dir && !node.dev) dataOf(node);
    if ((flags & 0x10000) && !node.dir) return -E.ENOTDIR;                  // O_DIRECTORY
    let cut = false;
    if ((flags & 0x200) && !node.dir && (flags & 3)) { cut = node.size > 0; node.size = 0; sharedCut(node, 0); node.mtime = lx.now(); }   // O_TRUNC
    tell(p, IN.OPEN, !!node.dir); if (cut) tell(p, IN.MODIFY);
    const f = { node, path: p, pos: 0, flags };
    // /dev/tty is the process's controlling terminal: a pty's slave, or the console. An interactive
    // shell opens it to ask whose turn the terminal is (tcgetpgrp): under xterm it asked the console.
    if (p === '/dev/tty' && lx.ctty === undefined) return -6;               // ENXIO: no controlling terminal
    if (p === '/dev/tty' && lx.ctty) { f.pty = lx.ctty; f.ptyMaster = false; f.path = '/dev/tty' + 'p' + lx.ctty.i.toString(16); return newFd(f, 0, (flags & 0x80000) !== 0); }
    if (node.dev === 'ptm' || node.dev === 'ptmx' || node.dev === 'pts') {
      const e = ptyOpen(node, f); if (e) return e;
      if (!f.ptyMaster) {
        f.pty.slaveSeen = true;
        if (lx.ctty === undefined && lx.sid === lx.pid && !(flags & 0x100)) { lx.ctty = f.pty; f.pty.fg = lx.pgid; }   // a session leader takes it (no O_NOCTTY)
      }
    }
    return newFd(f, 0, (flags & 0x80000) !== 0);                          // O_CLOEXEC
  };
  const atBase = (dirfd) => {                                               // the *at() calls' starting directory
    if ((dirfd | 0) === -100) return lx.cwd;                                // AT_FDCWD
    const f = fdOf(dirfd); if (!f.node || !f.node.dir) throw E.ENOTDIR; return f.path;
  };
  // access(2): the file there, and -- X_OK (1) -- an execute bit on a file whose mode is known, as Linux
  // grants root execution (Ruby's File.executable? of a file chmod'ed 0640 was true). Read and write are
  // granted: nothing checks a file's owner or mode against the process's ids.
  const accessOf = (r, how) => {
    const n = r && getNode(r);
    if (!n) return -E.ENOENT;
    return (how & 1) && !n.dir && n.mode !== undefined && !(n.mode & 0o111) ? -E.EACCES : 0;
  };
  // struct stat64, 96 bytes (arch/x86/include/uapi/asm/stat.h).
  const inoOf = (p) => { let h = 2166136261; for (let i = 0; i < p.length; i++) h = Math.imul(h ^ p.charCodeAt(i), 16777619); return (h >>> 0) || 1; };
  const putStat = (buf, node, p) => { const b = new Uint8Array(96); putStatInto(b, node, p); wrBytes(buf, b); return 0; };
  const putStatInto = (b, node, p) => {
    const d = new DataView(b.buffer);
    const isPipe = node.pipe !== undefined || !!node.pp;
    d.setUint32(0, isPipe ? 0xc : 0x801, true);                             // st_dev
    d.setUint32(12, inoOf(p), true);
    const type = node.sock || node.sk ? 0o140000 : isPipe ? 0o010000 : node.dev ? 0o020000 : node.dir ? 0o040000 : node.link !== undefined ? 0o120000 : 0o100000;
    const perm = node.link !== undefined ? 0o777 : node.dev === 'tty' ? 0o620 : node.mode !== undefined ? node.mode & 0o7777 : isPipe ? 0o600 : node.dev ? 0o666 : node.dir ? 0o755 : node.link !== undefined ? 0o777 : 0o644;
    d.setUint32(16, type | perm, true);
    d.setUint32(20, node.nlink ?? (node.dir ? 2 : 1), true);
    d.setUint32(32, node.rdev || 0, true);                                  // st_rdev
    const size = isPipe || node.dir ? (node.dir ? 4096 : 0) : node.link !== undefined ? node.link.length : node.size;
    d.setUint32(44, size, true);
    d.setUint32(52, 4096, true);
    d.setUint32(56, Math.ceil(size / 512), true);
    const m = node.mtime || lx.epoch, t = Math.floor(m), ns = Math.min(999999999, Math.round((m - t) * 1e9));   // and its nanoseconds, as Linux keeps them
    for (const k of [64, 72, 80]) { d.setUint32(k, t, true); d.setUint32(k + 4, ns, true); }
    if (node.atime !== undefined) { const a = Math.floor(node.atime); d.setUint32(64, a, true); d.setUint32(68, Math.min(999999999, Math.round((node.atime - a) * 1e9)), true); }
    d.setUint32(88, inoOf(p), true);
  };
  // struct stat (i386, 64 bytes): the 32-bit form libc 4 and 5 ask for with stat/lstat/fstat 106-108.
  const putOldStat = (buf, node, p) => {
    const t = new Uint8Array(96); putStatInto(t, node, p);
    const s64 = new DataView(t.buffer), b = new Uint8Array(64), d = new DataView(b.buffer);
    d.setUint32(0, s64.getUint32(0, true), true);  d.setUint32(4, s64.getUint32(12, true), true);
    d.setUint16(8, s64.getUint32(16, true), true); d.setUint16(10, s64.getUint32(20, true), true);
    d.setUint32(16, s64.getUint32(32, true), true);
    d.setUint32(20, s64.getUint32(44, true), true); d.setUint32(24, 4096, true); d.setUint32(28, s64.getUint32(56, true), true);
    d.setUint32(32, s64.getUint32(64, true), true); d.setUint32(40, s64.getUint32(72, true), true); d.setUint32(48, s64.getUint32(80, true), true);
    wrBytes(buf, b); return 0;
  };
  const oldStat = (p, buf) => { const n = p && getNode(p); return n ? putOldStat(buf, n, p) : -E.ENOENT; };
  // A file's access and modification times from [seconds, nanoseconds] twice (null: now; UTIME_NOW 0x3fffffff, UTIME_OMIT
  // 0x3ffffffe), the file by path from dirfd (AT_SYMLINK_NOFOLLOW 0x100), or dirfd's own when path is null.
  const utimeAt = (dirfd, path, flags, t) => {
    let n;
    if (!path) { const f = fdOf(dirfd); n = f && f.node; }
    else { const p = resolve(rdStr(path), atBase(dirfd), !(flags & 0x100)); n = p && getNode(p); }
    if (!n) return -E.ENOENT;
    if (t && t[1] === 0x3ffffffe && t[3] === 0x3ffffffe) return 0;
    if (path) tell(resolve(rdStr(path), atBase(dirfd), !(flags & 0x100)), IN.ATTRIB, !!n.dir);
    const now = lx.now(), one = (sec, ns, was) => (ns === 0x3fffffff ? now : ns === 0x3ffffffe ? was : sec + ns / 1e9);
    const m = n.mtime;
    n.mtime = t ? one(t[2], t[3], m) : now; n.atime = t ? one(t[0], t[1], n.atime ?? m) : now;
    return 0;
  };
  const statPath = (base, path, buf, follow = true) => {
    const name = rdStr(path), ml = magicLink(name);
    if (ml && ml.node) return putStat(buf, follow ? ml.node : { link: ml.path }, follow ? ml.path : name);
    const p = resolve(name, base, follow), node = p && getNode(p);
    return node ? putStat(buf, node, p) : -E.ENOENT;
  };
  const pathNode = (path) => { const p = resolve(rdStr(path)); return !!p && !!getNode(p); };
  /** struct statfs, or statfs64 whose six counts are 64-bit: the files are in memory, so a tmpfs, whose room
   *  is the machine's memory, as x86-64's (src/cpu64/linux64.js). */
  const statFs = (there, buf, wide) => {
    if (!there) return -E.ENOENT;
    const w = [0x01021994, 4096];                                        // TMPFS_MAGIC, the block
    const { total, free } = lx.memKiB();
    for (const n of [total >>> 2, free >>> 2, free >>> 2, 65536, 64512]) { w.push(n); if (wide) w.push(0); }   // blocks, free, available, files, free
    w.push(0, 0, 255, 4096, 0x20, 0, 0, 0, 0);                           // fsid, namelen, frsize, flags (ST_VALID), spare
    w.forEach((v, i) => wr32(buf + i * 4, v));
    return 0;
  };
  const putTime = (buf, s, frac, scale, wide) => {                          // timespec / timeval, 32- or 64-bit seconds
    if (wide) { wr32(buf, s >>> 0); wr32(buf + 4, Math.floor(s / 4294967296)); wr32(buf + 8, Math.floor(frac * scale)); wr32(buf + 12, 0); }
    else { wr32(buf, s >>> 0); wr32(buf + 4, Math.floor(frac * scale)); }
  };
  const clock = (id, buf, wide) => {
    const t = id === 0 || id === 5 || id === 8 ? lx.now() : lx.mono();   // REALTIME*, else monotonic and CPU time
    putTime(buf, Math.floor(t), t - Math.floor(t), 1e9, wide); return 0;
  };
  const dirNames = (f) => {
    const pre = f.path === '/' ? '/' : f.path + '/';
    if (!f.names) {
      const set = new Set([...fs.keys()].filter((k) => k !== '/' && k.startsWith(pre) && !k.slice(pre.length).includes('/')).map((k) => k.slice(pre.length)));
      // The host's entries too, for any directory the host has — '/' and /dev included, which we
      // create ourselves: ls / showed only what had been looked up so far.
      const onHost = lx.host && (f.node.host || (lx.host.lstat(f.path) || {}).type === 'dir');
      if (onHost) for (const n of lx.host.list(f.path)) if (!gone.has(pre + n)) set.add(n);
      for (const n of procNames(f.path)) set.add(n);
      f.names = ['.', '..', ...[...set].sort()];
    }
    return { names: f.names, pre };
  };
  /** One directory entry: its name, inode and type (DT_DIR 4, DT_LNK 10, DT_REG 8). */
  const dirEntry = (f, pre, i) => {
    const n = f.names[i], full = n === '.' ? f.path : n === '..' ? parent(f.path) : pre + n, node = getNode(full);
    return { name: new TextEncoder().encode(n), ino: inoOf(full), type: node && node.dir ? 4 : node && node.link !== undefined ? 10 : 8 };
  };
  // getdents (141), the record libc5 reads: d_ino, d_off, d_reclen, the name, a NUL, d_type in the
  // record's last byte (linux/dirent.h's linux_dirent). readdir (89): one old_linux_dirent per call
  // — d_ino, d_offset, d_namlen, the name — 1 while there is one, 0 at the end. Both were missing,
  // and libc5's getcwd, which walks up through "..", failed: make stopped at "getcwd".
  const getdents32 = (fd, buf, cnt) => {
    const f = fdOf(fd);
    if (!f.node || !f.node.dir) return -E.ENOTDIR;
    const { names, pre } = dirNames(f);
    let o = 0;
    while (f.pos < names.length) {
      const e = dirEntry(f, pre, f.pos), len = (10 + e.name.length + 2 + 3) & ~3;
      if (o + len > cnt) { if (o === 0) return -E.EINVAL; break; }
      const b = new Uint8Array(len), d = new DataView(b.buffer);
      d.setUint32(0, e.ino, true); d.setUint32(4, f.pos + 1, true); d.setUint16(8, len, true);
      b.set(e.name, 10); b[len - 1] = e.type;
      wrBytes(buf + o, b); o += len; f.pos++;
    }
    return o;
  };
  const oldReaddir = (fd, buf) => {
    const f = fdOf(fd);
    if (!f.node || !f.node.dir) return -E.ENOTDIR;
    const { names, pre } = dirNames(f);
    if (f.pos >= names.length) return 0;
    const e = dirEntry(f, pre, f.pos), b = new Uint8Array(10 + e.name.length + 1), d = new DataView(b.buffer);
    d.setUint32(0, e.ino, true); d.setUint32(4, f.pos, true); d.setUint16(8, e.name.length, true); b.set(e.name, 10);
    wrBytes(buf, b); f.pos++;
    return 1;
  };
  const getdents = (fd, buf, cnt) => {
    const f = fdOf(fd);
    if (!f.node || !f.node.dir) return -E.ENOTDIR;
    const { names, pre } = dirNames(f);
    let o = 0;
    while (f.pos < names.length) {
      const name = new TextEncoder().encode(names[f.pos]);
      const len = (19 + name.length + 1 + 7) & ~7;
      if (o + len > cnt) { if (o === 0) return -E.EINVAL; break; }
      const full = names[f.pos] === '.' ? f.path : names[f.pos] === '..' ? parent(f.path) : pre + names[f.pos];
      const node = getNode(full);
      const b = new Uint8Array(len), d = new DataView(b.buffer);
      d.setUint32(0, inoOf(full), true); d.setUint32(8, f.pos + 1, true);
      d.setUint16(16, len, true); b[18] = node && node.dir ? 4 : node && node.link !== undefined ? 10 : 8;   // DT_DIR / DT_LNK / DT_REG
      b.set(name, 19);
      wrBytes(buf + o, b); o += len; f.pos++;
    }
    return o;
  };
  // ioctl on the console: what a kernel answers on virtual terminal 1 (linux/vt.h, linux/kd.h,
  // asm/termbits.h). Pipes and files are not terminals.
  const ioctl = (f, req, arg, fd) => {
    // The descriptor's own ioctls, any file (asm-generic/ioctls.h): FIONBIO, FIONREAD, FIOCLEX,
    // FIONCLEX. Xlib makes its socket non-blocking with FIONBIO and asks FIONREAD what is waiting;
    // refused ("Not a typewriter"), every X client stopped with a fatal IO error.
    req >>>= 0;
    if (req === 0x5421) { const on = rd32(arg) !== 0; f.flags = ((f.flags || 0) & ~0x800) | (on ? 0x800 : 0); return 0; }   // FIONBIO
    if (req === 0x541b && (f.sk || f.pp || f.pipe !== undefined)) {                                                       // FIONREAD
      wr32(arg, f.sk ? (f.sk.dgram ? (f.sk.dq.length ? f.sk.dq[0].bytes.length : 0) : f.sk.rx.length) : f.pp ? (f.rd ? f.pp.buf.length : 0) : Math.max(0, lx.stdin.length - lx.stdinPos)); return 0;
    }
    if (req === 0x5451) { lx.cloexec.add(fd); return 0; }                // FIOCLEX
    if (req === 0x5450) { lx.cloexec.delete(fd); return 0; }             // FIONCLEX
    if (f.pty) return ptyIoctl(f, req, arg);
    if (f.node && f.node.dev === 'dsp') return dspIoctl(req >>> 0, arg);
    if (f.node && f.node.dev === 'fb') return fbIoctl(req >>> 0, arg);
    if (!f.node || (f.node.dev !== 'tty' && f.node.dev !== 'mouse')) return -E.ENOTTY;
    // The console's settings are the console's; a serial line (the mouse) has its own. Sharing them,
    // the mouse's 1200-baud setup (VMIN 1) became the console's, and DOOM's keyboard poll then waited.
    const t = f.node.dev === 'mouse' ? f.node : lx.tty;
    switch (req) {
      case 0x5401: {                                                        // TCGETS: struct termios, 36 bytes
        const b = t.termios || Uint8Array.from([0x00, 0x05, 0, 0, 0x05, 0x00, 0, 0, 0xbf, 0x04, 0, 0, 0x3b, 0x8a, 0, 0, 0,
          3, 0x1c, 0x7f, 0x15, 4, 0, 1, 0, 0x11, 0x13, 0x1a, 0, 0x12, 0x0f, 0x17, 0x16, 0, 0, 0]);
        wrBytes(arg, b); return 0;
      }
      case 0x5402: case 0x5403: case 0x5404: t.termios = rdBytes(arg, 36); return 0;   // TCSETS(W/F)
      case 0x5413: { const z = lx.ttySize || { rows: 25, cols: 80 }; wr32(arg, z.rows | (z.cols << 16)); wr32(arg + 4, 0); return 0; }   // TIOCGWINSZ: the VGA's 80x25, or the page terminal's (src/term.js)
      case 0x540f: wr32(arg, t.fg ?? 1); return 0;                          // TIOCGPGRP: the console's foreground group (the first shell's)
      case 0x5410: t.fg = rd32(arg) | 0; return 0;                          // TIOCSPGRP
      case 0x5429: wr32(arg, lx.sid); return 0;                             // TIOCGSID
      case 0x4b3b: wr32(arg, t.kdMode); return 0;                          // KDGETMODE
      case 0x4b3a: t.kdMode = arg; return 0;                               // KDSETMODE: KD_TEXT 0 / KD_GRAPHICS 1
      case 0x4b44: wr32(arg, t.kbMode); return 0;                          // KDGKBMODE
      case 0x4b45: t.kbMode = arg; return 0;                               // KDSKBMODE: K_RAW 0, K_XLATE 1, K_MEDIUMRAW 2
      case 0x4b46: { const v = keyEntry(rd8(arg), rd8(arg + 1)); if (v === null) return -E.EINVAL; wr8(arg + 2, v & 0xff); wr8(arg + 3, v >> 8); return 0; }   // KDGKBENT
      case 0x4b33: wr8(arg, 4); return 0;                                  // KDGKBTYPE: KB_101
      case 0x5600: wr32(arg, 1); return 0;                                 // VT_OPENQRY
      case 0x5601: for (let i = 0; i < 8; i++) wr8(arg + i, 0); return 0;  // VT_GETMODE: VT_AUTO
      case 0x5603: wr8(arg, 1); wr8(arg + 1, 0); wr8(arg + 2, 0); wr8(arg + 3, 0); wr8(arg + 4, 2); wr8(arg + 5, 0); return 0;   // VT_GETSTATE: v_active 1
      default: return 0;                                                   // VT_SETMODE, VT_ACTIVATE, VT_WAITACTIVE, KDSETLED...
    }
  };
  // The OSS ioctls (linux/soundcard.h): 'P' requests, each in or out through an int (or a struct).
  const dspIoctl = (req, arg) => {
    const io = (v) => { wr32(arg, v); return 0; };
    switch (req) {
      case 0x5000: case 0x5001: case 0x5008: dspDrain(); if (req === 0x5000) { dsp.queued = 0; dsp.t = lx.mono(); } return 0;   // RESET, SYNC, POST
      case 0xc0045002: { const r = rd32(arg); if (r >= 4000 && r <= 48000) { dspDrain(); dsp.rate = r; } return io(dsp.rate); }   // SPEED
      case 0xc0045003: dsp.ch = rd32(arg) ? 2 : 1; return io(dsp.ch - 1);                     // STEREO
      case 0xc0045006: { const c = rd32(arg); dsp.ch = c >= 2 ? 2 : 1; return io(dsp.ch); }   // CHANNELS
      case 0xc0045005: { const v = rd32(arg); if (v === 8 || v === 0x10) dsp.fmt = v; return io(dsp.fmt); }   // SETFMT (AFMT_QUERY 0: the current one)
      case 0x8004500b: return io(0x18);                                                       // GETFMTS: U8 and S16_LE
      case 0xc0045004: return io(1 << dsp.fragShift);                                         // GETBLKSIZE
      case 0xc004500a: { const v = rd32(arg), sh = Math.max(4, Math.min(16, v & 0xffff)), n = Math.max(2, Math.min(256, v >>> 16)); dsp.fragShift = sh; dsp.frags = n; return 0; }   // SETFRAGMENT
      case 0xc0045009: return io(1);                                                          // SUBDIVIDE
      case 0x8010500c: { dspDrain(); const size = 1 << dsp.fragShift, free = dspBuf() - dsp.queued;   // GETOSPACE: audio_buf_info
        wr32(arg, Math.floor(free / size)); wr32(arg + 4, dsp.frags); wr32(arg + 8, size); wr32(arg + 12, free); return 0; }
      // GETCAPS: version 1, TRIGGER and MMAP. Quake's snd_linux.c mmaps the buffer and mixes into it,
      // asking GETOPTR where the card is ("sound driver too old" without MMAP — PRISM's dsp.js); the
      // buffer is a power of two, since Quake masks its positions with samples - 1.
      case 0x8004500f: return io(0x100 | 0x1000 | 0x2000);
      case 0x500e: return 0;                                                                   // NONBLOCK
      case 0x80045010: return io(2);                                                           // GETTRIGGER: output on
      case 0x40045010: { dspDrain(); dsp.trig = (rd32(arg) & 2) !== 0; dsp.t = lx.mono(); return 0; }   // SETTRIGGER: output on or off
      case 0x800c5012: { dspDrain(); wr32(arg, dsp.played); wr32(arg + 4, 0); wr32(arg + 8, dsp.played % dspBuf()); return 0; }   // GETOPTR
      default: return -E.EINVAL;
    }
  };
  // ---- Unix sockets (AF_UNIX, SOCK_STREAM) ----------------------------------------------------------
  // An X server listens on /tmp/.X11-unix/X0 (and the abstract name "@/tmp/.X11-unix/X0"); its clients
  // connect there. A socket is { st: 'new' | 'listening' | 'connected', rx: bytes to read, peer, q:
  // connections waiting for accept }; a connection is two of them, each the other's peer, built on
  // connect and handed to the listener's queue. A read with nothing waits (another process runs) while
  // the peer is open somewhere and has not shut down; then it is the end. Bound names live in the file
  // system (a node { sock }) or, abstract, in lx.abstract.
  // AF_INET streams on the LOOPBACK, the same machinery: a name { inet, port, any } in lx.ports, the
  // machine's one table of ports (x86, WASI and node's servers meet there, and so will the bridges to
  // the outside: tools/linux/tcpsock.asm, Docker: 15). 127.0.0.0/8 and 0.0.0.0 only: anything else is
  // a network the machine does not have (ENETUNREACH). An unbound socket gets an ephemeral port.
  // With a network (lx.connectNet: src/net.js), an address elsewhere is the host's to reach: the socket's
  // peer is one the host holds, `far` its connection, the socket 'connecting' until the host says. And
  // datagrams exist (`dgram`, dq: { from, bytes }): on the loopback, and to a name server, answered here.
  lx.net = null; lx.farSocks = new Set(); lx.udp = new Map();
  lx.connectNet = (transport) => { lx.net = machineNet(transport); };
  lx.abstract = new Map();
  lx.ports = new Map(); lx.portNext = 32768;
  lx.shm = new Map(); lx.shmNext = 1;
  const rlimit = (res) => (res === 3 ? [STACK_MAX, 0xffffffff] : res === 7 ? [1024, 524288] : [0xffffffff, 0xffffffff]);
  const scheds = new Map();                                              // thread id -> { policy, prio }, where it is not SCHED_OTHER's 0
  const schedOf = (pid) => { const id = pid || lx.pid; if (id !== lx.pid && !lx.procs.some((x) => x.pid === id)) return null; if (!scheds.has(id)) scheds.set(id, { policy: 0, prio: 0 }); return scheds.get(id); };
  // System V semaphores: id -> { key, mode, vals, pids, otime, ctime, undo: pid -> what its exit adds back (SEM_UNDO) }.
  lx.sems = new Map(); lx.semNext = 1;
  const semget = (key, n, flags) => {
    if (key !== 0) for (const [id, s] of lx.sems) if (s.key === key) return (flags & 0o3000) === 0o3000 ? -E.EEXIST : n > s.vals.length ? -E.EINVAL : id;
    if (key !== 0 && !(flags & 0o1000)) return -E.ENOENT;
    if (n < 1 || n > 32000) return -E.EINVAL;
    const id = lx.semNext++;
    lx.sems.set(id, { key, mode: flags & 0o777, vals: Array(n).fill(0), pids: Array(n).fill(0), otime: 0, ctime: Math.floor(lx.now()), undo: new Map() });
    return id;
  };
  const semctl = (id, num, cmd, arg) => {
    const s = lx.sems.get(id); if (!s) return -E.EINVAL;
    if (cmd === 0) { lx.sems.delete(id); return 0; }                        // IPC_RMID: who waits on it finds it gone
    if (cmd === 1) return 0;                                                // IPC_SET
    if (cmd === 2) {                                                        // IPC_STAT, semid64_ds: ipc64_perm (36), sem_otime, sem_ctime, sem_nsems at 52
      const c = lx.cred;
      for (let i = 0; i < 64; i += 4) wr32(arg + i, 0);
      wr32(arg, s.key); for (const o of [4, 12]) { wr32(arg + o, c.euid); wr32(arg + o + 4, c.egid); }
      wr32(arg + 20, s.mode); wr32(arg + 36, s.otime); wr32(arg + 44, s.ctime); wr32(arg + 52, s.vals.length);
      return 0;
    }
    const n = s.vals.length;
    if (cmd === 13) { for (let i = 0; i < n; i++) { wr8(arg + 2 * i, s.vals[i] & 0xff); wr8(arg + 2 * i + 1, s.vals[i] >> 8); } return 0; }   // GETALL
    if (cmd === 17) { for (let i = 0; i < n; i++) s.vals[i] = rd8(arg + 2 * i) | rd8(arg + 2 * i + 1) << 8; s.undo.clear(); return 0; }        // SETALL
    if (num >= n) return -E.EINVAL;
    if (cmd === 12) return s.vals[num];                                     // GETVAL
    if (cmd === 11) return s.pids[num];                                     // GETPID
    if (cmd === 14 || cmd === 15) return 0;                                 // GETNCNT, GETZCNT
    if (cmd !== 16) return -E.EINVAL;
    if (arg > 32767) return -E.ERANGE;                                      // SETVAL
    s.vals[num] = arg; for (const u of s.undo.values()) u[num] = 0;
    return 0;
  };
  /** semop: every operation of the list or none; one that cannot be done now waits, `timeout` seconds at most. */
  const semop = (id, at, n, timeout) => {
    const s = lx.sems.get(id); if (!s) return -E.EINVAL;
    if (n < 1) return -E.EINVAL;
    if (n > 500) return -7;                                                 // E2BIG
    const vals = s.vals.slice(), ops = [];
    for (let i = 0; i < n; i++) {
      const o = at + 6 * i, num = rd8(o) | rd8(o + 1) << 8, op = (rd8(o + 2) | rd8(o + 3) << 8) << 16 >> 16, flags = rd8(o + 4) | rd8(o + 5) << 8;
      if (num >= vals.length) return -27;                                   // EFBIG
      if (op ? vals[num] + op < 0 : vals[num]) return flags & 0x800 || (timeout !== null && expired(timeout)) ? -E.EAGAIN : BLOCK;
      if (vals[num] + op > 32767) return -E.ERANGE;
      vals[num] += op; ops.push([num, op, flags]);
    }
    s.vals = vals; s.otime = Math.floor(lx.now());
    const pid = lx.tgid ?? lx.pid;
    for (const [num, op, flags] of ops) {
      s.pids[num] = pid;
      if (flags & 0x1000 && op) { if (!s.undo.has(pid)) s.undo.set(pid, Array(vals.length).fill(0)); s.undo.get(pid)[num] -= op; }   // SEM_UNDO
    }
    return 0;
  };
  /** A process ends: what it took with SEM_UNDO goes back. */
  const semUndo = (pid) => { for (const s of lx.sems.values()) { const u = s.undo.get(pid); if (u) { s.undo.delete(pid); u.forEach((v, i) => { s.vals[i] = Math.min(32767, Math.max(0, s.vals[i] + v)); }); } } };
  // Open while a descriptor holds it — or while it waits in a listener's queue: a client may write
  // before the server accepts, and the bytes wait for it.
  const sockOpen = (sk) => sk.pending || sk.hostOpen || fdTables().some((t) => t.some((f) => f && f.sk === sk));
  const sockAddr = (addr, len) => {                         // sockaddr_un -> { abstract, name }; sockaddr_in -> { inet, port, any }
    if (!addr || len < 3) return null;
    const fam = rd8(addr) | (rd8(addr + 1) << 8);
    if (fam === 2) {
      if (len < 8) return -E.EINVAL;
      const ip = [4, 5, 6, 7].map((k) => rd8(addr + k));
      const far = ip[0] !== 127 && ip.some((x) => x);
      if (far && !lx.net) return -101;                       // ENETUNREACH: only the loopback
      return { inet: true, port: (rd8(addr + 2) << 8) | rd8(addr + 3), any: !ip.some((x) => x), ...(far ? { far, ip } : {}) };
    }
    if (fam !== 1) return -97;                                // EAFNOSUPPORT
    if (rd8(addr + 2) === 0) return { abstract: true, name: new TextDecoder('latin1').decode(rdBytes(addr + 3, Math.max(0, len - 3))) };
    return { abstract: false, name: rdStr(addr + 2) };
  };
  const putAddr = (sk, addr, lenp) => {
    if (!addr || !lenp) return 0;
    if (sk.inet) {                                            // sockaddr_in: AF_INET, the port, 127.0.0.1 (0.0.0.0 bound to any)
      const n = sk.name || { port: 0, any: true }, b = new Uint8Array(16);
      b[0] = 2; b[2] = n.port >> 8; b[3] = n.port & 255; if (n.ip) b.set(n.ip, 4); else if (!n.any) b[4] = 127, b[7] = 1;
      const room = rd32(lenp); wrBytes(addr, b.subarray(0, Math.min(room, 16))); wr32(lenp, 16);
      return 0;
    }
    const n = sk.name ? new TextEncoder().encode(sk.name.name) : new Uint8Array(0);
    const b = new Uint8Array(2 + (sk.name && sk.name.abstract ? 1 : 0) + n.length + 1); b[0] = 1;
    b.set(n, sk.name && sk.name.abstract ? 3 : 2);
    const room = rd32(lenp); wrBytes(addr, b.subarray(0, Math.min(room, b.length))); wr32(lenp, b.length);
    return 0;
  };
  const sockFd = (fd) => { const f = fdOf(fd); if (!f.sk) throw 88; return f; };   // ENOTSOCK
  const newSock = (inet = false) => ({ st: 'new', rx: [], peer: null, q: [], name: null, shutRd: false, shutWr: false, inet, dgram: false, dq: [], dest: null, from: null, far: null, dialing: false, held: false, err: 0 });
  /** What the host still holds for sockets no descriptor does: given back (a close, an exit). */
  const sweepFar = () => { for (const sk of lx.farSocks) if (!sockOpen(sk)) { lx.farSocks.delete(sk); sk.far.close(); } };
  const FAR_FULL = 1 << 20;                                  // bytes waiting to be read before the host is asked to hold on
  const farConnect = (sk, a) => {
    sweepFar();
    const h = newSock(true); h.hostOpen = true; h.name = a;
    if (!sk.name) { const r = inetBind(sk, 0, false); if (r) return r; }
    sk.name = { ...sk.name, any: false, ip: [10, 0, 2, 15] };
    sk.st = 'connecting'; sk.dialing = true; sk.err = 0; sk.peer = h;
    sk.far = lx.net.connect(a.ip.join('.'), a.port, {
      open: () => { sk.st = h.st = 'connected'; },
      data: (b) => { for (const x of b) sk.rx.push(x); if (sk.rx.length > FAR_FULL && !sk.held) { sk.held = true; sk.far.pause(); } },
      end: () => { h.shutWr = true; },
      error: (e) => { sk.err = e; h.hostOpen = false; if (sk.st === 'connecting') { sk.st = 'new'; sk.peer = null; } },
    });
    lx.farSocks.add(sk);
    return 0;
  };
  /** A datagram sent: to a socket of the loopback, or to a name server (port 53, wherever), answered by the host's names. */
  const dgSend = (sk, bytes, to) => {
    if (!to) return -89;                                     // EDESTADDRREQ
    if (!sk.name) { const r = inetBind(sk, 0, false); if (r) return r; }
    const near = to.far ? null : lx.udp.get(to.port);
    if (near && sockOpen(near)) near.dq.push({ from: { inet: true, port: sk.name.port, any: false }, bytes });
    else if (to.port === 53 && lx.net) lx.net.dns(bytes, (b) => { sk.dq.push({ from: { ...to, any: false }, bytes: b }); });
    else return to.far ? -101 : -111;
    return bytes.length;
  };
  // A port free: none in the table, or its socket closed since (a server started again binds at once).
  const portFree = (p, table = lx.ports) => { const o = table.get(p); return !o || !sockOpen(o); };
  const ephemeral = (table) => { for (let i = 0; i < 28232; i++) { const p = lx.portNext; lx.portNext = p >= 60999 ? 32768 : p + 1; if (portFree(p, table)) return p; } return 0; };
  const inetBind = (sk, port, any) => { const table = sk.dgram ? lx.udp : lx.ports; if (!port) port = ephemeral(table); if (!port || !portFree(port, table)) return -98; table.set(port, sk); sk.name = { inet: true, port, any }; return 0; };
  const NET = {
    socket: (dom, type) => {
      if (dom !== 1 && dom !== 2) return -97;                // EAFNOSUPPORT: Unix and IPv4
      const dgram = (type & 0xf) === 2 && dom === 2 && !!lx.net;
      if ((type & 0xf) !== 1 && !dgram) return -94;          // ESOCKTNOSUPPORT: streams, and datagrams with a network
      const sk = newSock(dom === 2); sk.dgram = dgram;
      return newFd({ sk, flags: 2 | (type & 0x800) }, 0, (type & 0x80000) !== 0);
    },
    socketpair: (dom, type, proto, sv) => {
      if (dom !== 1) return -97;
      const a = newSock(), b = newSock(); a.st = b.st = 'connected'; a.peer = b; b.peer = a;
      const ce = (type & 0x80000) !== 0;
      wr32(sv, newFd({ sk: a, flags: 2 | (type & 0x800) }, 0, ce)); wr32(sv + 4, newFd({ sk: b, flags: 2 | (type & 0x800) }, 0, ce));
      return 0;
    },
    bind: (fd, addr, len) => {
      const f = sockFd(fd), a = sockAddr(addr, len); if (typeof a === 'number') return a; if (!a) return -E.EINVAL;
      if (!!a.inet !== f.sk.inet) return -97;
      if (a.far) return -99;                                 // EADDRNOTAVAIL
      if (a.inet) return f.sk.name ? -E.EINVAL : inetBind(f.sk, a.port, a.any);
      if (a.abstract) { if (lx.abstract.has(a.name)) return -98; lx.abstract.set(a.name, f.sk); }   // EADDRINUSE
      else {
        const pth = resolve(a.name); if (pth === null) return -E.ENOENT;
        if (getNode(pth)) return -98;
        const dir = getNode(parent(pth)); if (!dir || !dir.dir) return -E.ENOENT;
        fs.set(pth, { sock: f.sk, size: 0, mtime: lx.now(), mode: 0o777 & ~lx.umask });
      }
      f.sk.name = a; return 0;
    },
    listen: (fd) => { const f = sockFd(fd); if (f.sk.inet && !f.sk.name) { const r = inetBind(f.sk, 0, true); if (r) return r; } f.sk.st = 'listening'; return 0; },
    connect: (fd, addr, len) => {
      const f = sockFd(fd), a = sockAddr(addr, len); if (typeof a === 'number') return a; if (!a) return -E.EINVAL;
      let target;
      if (!!a.inet !== f.sk.inet) return -97;
      if (f.sk.dgram) { f.sk.dest = a; if (!f.sk.name) { const r = inetBind(f.sk, 0, false); if (r) return r; } return 0; }
      if (f.sk.dialing) {                                    // the call made again, or a second one, on a connection asked of the host
        if (f.sk.st === 'connecting') return f.flags & 0x800 ? -114 : BLOCK;   // EALREADY
        f.sk.dialing = false; const e = f.sk.err; f.sk.err = 0; return -e;
      }
      if (a.far) {
        if (f.sk.st !== 'new') return -106;                  // EISCONN
        if (f.etQuiet) f.etQuiet &= ~4;                      // epoll's writable is an edge again
        const r = farConnect(f.sk, a); return r || (f.flags & 0x800 ? -115 : BLOCK);   // EINPROGRESS
      }
      if (a.inet) {
        target = lx.ports.get(a.port);
        if (!target || target.st !== 'listening' || !sockOpen(target)) return -111;   // ECONNREFUSED
        if (!f.sk.name) { const r = inetBind(f.sk, 0, false); if (r) return r; }    // the client's own port
      } else if (a.abstract) target = lx.abstract.get(a.name);
      else { const pth = resolve(a.name), n = pth && getNode(pth); if (!n) return -E.ENOENT; target = n.sock; if (!target) return -111; }
      if (!target || target.st !== 'listening' || !sockOpen(target)) return -111;   // ECONNREFUSED
      const srv = newSock(f.sk.inet); srv.pending = true; srv.st = f.sk.st = 'connected'; srv.peer = f.sk; f.sk.peer = srv; srv.name = target.name;
      target.q.push(srv);
      return 0;
    },
    accept: (fd, addr, lenp, flags = 0) => {
      const f = sockFd(fd);
      if (f.sk.st !== 'listening') return -E.EINVAL;
      if (!f.sk.q.length) return (f.flags & 0x800) ? -E.EAGAIN : BLOCK;
      const sk = f.sk.q.shift(); sk.pending = false;
      if (f.etQuiet) f.etLen = f.sk.q.length;
      if (sk.inet) putAddr(sk.peer, addr, lenp);                             // the client's address and port
      else if (addr && lenp) wr32(lenp, 2), wrBytes(addr, Uint8Array.of(1, 0));   // the client is unnamed
      return newFd({ sk, flags: 2 | (flags & 0x800) }, 0, (flags & 0x80000) !== 0);
    },
    getsockname: (fd, addr, lenp) => putAddr(sockFd(fd).sk, addr, lenp),
    getpeername: (fd, addr, lenp) => { const f = sockFd(fd); if (f.sk.dgram && f.sk.dest) return putAddr({ inet: true, name: f.sk.dest }, addr, lenp); if (!f.sk.peer || f.sk.st === 'connecting') return -107; return putAddr(f.sk.peer, addr, lenp); },   // ENOTCONN
    shutdown: (fd, how) => { const f = sockFd(fd); if (how !== 1) f.sk.shutRd = true; if (how !== 0) { f.sk.shutWr = true; if (f.sk.far) f.sk.far.end(); } return 0; },
    setsockopt: () => 0,
    getsockopt: (fd, level, opt, val, lenp) => {
      const { sk } = sockFd(fd);
      if (level === 1 && opt === 4 && val && sk.err) { wr32(val, sk.err); if (lenp) wr32(lenp, 4); sk.err = 0; return 0; }   // SO_ERROR, once
      if (level === 1 && opt === 17 && val) { wr32(val, lx.pid); wr32(val + 4, 0); wr32(val + 8, 0); if (lenp) wr32(lenp, 12); return 0; }   // SO_PEERCRED
      if (val) wr32(val, opt === 3 ? (sk.dgram ? 2 : 1) : 0); if (lenp) wr32(lenp, 4); return 0;   // SO_TYPE: stream; SO_ERROR: none
    },
  };
  /*
   * A connection made from outside the machine to a port of its loopback -- the page's preview of a
   * server (src/preview.js) -- as connect() makes one: the listener accepts a socket like any other, its
   * peer held by the host, open until close(). null when nothing listens there.
   */
  lx.connectPort = (port) => {
    const target = lx.ports.get(port);
    if (!target || target.st !== 'listening' || !sockOpen(target)) return null;
    const cl = newSock(true); cl.hostOpen = true;
    if (inetBind(cl, 0, false)) return null;
    const srv = newSock(true); srv.pending = true; srv.st = cl.st = 'connected'; srv.peer = cl; cl.peer = srv; srv.name = target.name;
    target.q.push(srv);
    return {
      write: (bytes) => { if (!cl.shutWr) for (const b of bytes) srv.rx.push(b); },
      read: () => Uint8Array.from(cl.rx.splice(0)),
      /** The server has said all: nothing left to read and its side written to the end or closed. */
      ended: () => !cl.rx.length && (srv.shutWr || (!srv.pending && !sockOpen(srv))),
      end: () => { cl.shutWr = true; },
      close: () => { cl.hostOpen = false; cl.shutWr = true; },
    };
  };
  /** The ports something listens on, for the page to offer their preview. */
  lx.listeningPorts = () => [...lx.ports].filter(([, sk]) => sk.st === 'listening' && sockOpen(sk)).map(([p]) => p).sort((a, b) => a - b);
  /** recv's flags for the reads `fn` makes: MSG_PEEK 2 (what is read stays; `peeked` counts over an iovec), MSG_DONTWAIT 40h. */
  let recvFlags = 0, peeked = 0;
  const recvWith = (flags, fn) => { recvFlags = flags; peeked = 0; try { return fn(); } finally { recvFlags = 0; } };
  const sockRead = (f, n) => {
    const sk = f.sk;
    if (sk.dgram) {
      const d = sk.dq[0]; if (!d) return (f.flags & 0x800) || (recvFlags & 0x40) ? -E.EAGAIN : BLOCK;
      sk.from = d.from; if (!(recvFlags & 2)) sk.dq.shift();
      return d.bytes.slice(0, n);
    }
    if (sk.st === 'connecting') return (f.flags & 0x800) || (recvFlags & 0x40) ? -E.EAGAIN : BLOCK;
    if (sk.st !== 'connected') return -107;
    if (!sk.rx.length) {
      if (sk.err) { const e = sk.err; sk.err = 0; return -e; }
      const peer = sk.peer;
      if (sk.shutRd || !peer || peer.shutWr || !sockOpen(peer)) return 0;   // the end
      return (f.flags & 0x800) || (recvFlags & 0x40) ? -E.EAGAIN : BLOCK;
    }
    if (recvFlags & 2) { const b = Uint8Array.from(sk.rx.slice(peeked, peeked + n)); peeked += b.length; return b; }
    const got = Uint8Array.from(sk.rx.splice(0, n));
    if (sk.held && sk.rx.length < FAR_FULL / 4) { sk.held = false; sk.far.resume(); }
    return got;
  };
  /** recvfrom's and recvmsg's address: a datagram's sender; a stream has none to say. */
  const putFrom = (fd, addr, lenp) => { const { sk } = fdOf(fd); if (!addr || !lenp) return; if (sk && sk.dgram && sk.from) putAddr({ inet: true, name: sk.from }, addr, lenp); else wr32(lenp, 0); };
  /** sendto and sendmsg on datagrams; null for a stream, written as any descriptor. */
  const sendDgram = (fd, bytes, addr, len) => {
    const { sk } = fdOf(fd); if (!sk || !sk.dgram) return null;
    const a = addr ? sockAddr(addr, len) : sk.dest; if (typeof a === 'number') return a;
    return dgSend(sk, bytes, a);
  };
  const iovBytes = (iov, cnt) => { const parts = []; for (let i = 0; i < cnt; i++) for (const b of rdBytes(rd32(iov + 8 * i), rd32(iov + 8 * i + 4))) parts.push(b); return Uint8Array.from(parts); };
  const sendMsg = (fd, msg) => { const { iov, cnt } = msgIov(msg), { sk } = fdOf(fd); return sk && sk.dgram ? sendDgram(fd, iovBytes(iov, cnt), rd32(msg), rd32(msg + 4)) : SYS[146](fd, iov, cnt); };
  const recvMsg = (fd, msg, flags) => {
    const { iov, cnt } = msgIov(msg), f = fdOf(fd); wr32(msg + 20, 0);   // no ancillary data
    if (!f.sk || !f.sk.dgram) return recvWith(flags, () => SYS[145](fd, iov, cnt));
    const d = recvWith(flags, () => sockRead(f, 65536)); if (typeof d !== 'object') return d;
    let at = 0; for (let i = 0; i < cnt && at < d.length; i++) { const part = d.subarray(at, at + rd32(iov + 8 * i + 4)); wrBytes(rd32(iov + 8 * i), part); at += part.length; }   // one datagram over the whole iovec
    putFrom(fd, rd32(msg), msg + 4); wr32(msg + 24, at < d.length ? 0x20 : 0);   // MSG_TRUNC
    return at;
  };
  const sockWrite = (f, bytes) => {
    const sk = f.sk;
    if (sk.dgram) return dgSend(sk, Uint8Array.from(bytes), sk.dest);
    if (sk.st === 'connecting') return f.flags & 0x800 ? -E.EAGAIN : BLOCK;
    if (sk.st !== 'connected') return -107;
    if (sk.shutWr || !sk.peer || !sockOpen(sk.peer)) return -32;   // EPIPE
    if (sk.far) sk.far.write(Uint8Array.from(bytes));
    else for (const b of bytes) sk.peer.rx.push(b);
    return bytes.length;
  };
  const fdWritable = (f) => !(f.sk && f.sk.st === 'connecting');
  const sockReady = (f) => f.sk.dgram ? f.sk.dq.length > 0 : f.sk.st === 'connecting' ? false : f.sk.st === 'listening' ? f.sk.q.length > 0 : f.sk.rx.length > 0 || !f.sk.peer || f.sk.peer.shutWr || !sockOpen(f.sk.peer);
  const msgIov = (msg) => ({ iov: rd32(msg + 8), cnt: rd32(msg + 12) });   // struct msghdr: name, namelen, iov, iovlen, control...
  const NETCALL = {                                         // socketcall's numbers (linux/net.h)
    1: (a) => NET.socket(a[0], a[1], a[2]), 2: (a) => NET.bind(a[0], a[1], a[2]), 3: (a) => NET.connect(a[0], a[1], a[2]),
    4: (a) => NET.listen(a[0], a[1]), 5: (a) => NET.accept(a[0], a[1], a[2]), 6: (a) => NET.getsockname(a[0], a[1], a[2]),
    7: (a) => NET.getpeername(a[0], a[1], a[2]), 8: (a) => NET.socketpair(a[0], a[1], a[2], a[3]),
    9: (a) => doWrite(a[0], rdBytes(a[1], a[2])), 10: (a) => recvWith(a[3], () => doRead(a[0], a[1], a[2])),                       // send, recv
    11: (a) => sendDgram(a[0], rdBytes(a[1], a[2]), a[4], a[5]) ?? doWrite(a[0], rdBytes(a[1], a[2])), 12: (a) => { const r = recvWith(a[3], () => doRead(a[0], a[1], a[2])); if (typeof r === 'number' && r >= 0) putFrom(a[0], a[4], a[5]); return r; },   // sendto, recvfrom
    13: (a) => NET.shutdown(a[0], a[1]), 14: (a) => NET.setsockopt(), 15: (a) => NET.getsockopt(a[0], a[1], a[2], a[3], a[4]),
    16: (a) => sendMsg(a[0], a[1]), 17: (a) => recvMsg(a[0], a[1], a[2]),
    18: (a) => NET.accept(a[0], a[1], a[2], a[3]),                                                            // accept4
  };
  /** Whether a read of `f` would not wait: what poll, select and epoll_wait each ask. */
  const fdReadable = (f) => (f.hp ? f.hp.chunks.length > 0 || f.hp.done : f.tfd ? tfdReady(f.tfd) : f.efd ? f.efd.count > 0 : f.ino ? f.ino.q.length > 0 : f.ep ? epReady(f.ep).length > 0 : f.sk ? sockReady(f) : f.pty ? ptyReady(f)
    : f.pp ? (!f.rd || f.pp.buf.length > 0 || !writerOpen(f.pp)) : f.pipe === 0 ? true   // what is left, or its end: a read answers at once
      : f.node && f.node.dev === 'tty' ? lx.ttyIn.length > 0 : f.node && f.node.dev === 'mice' ? lx.miceIn.length > 0 : f.node && f.node.dev === 'mouse' ? lx.mouseIn.length > 0 : true);
  /*
   * epoll (libuv's event loop: node): an interest list per epoll fd, fd -> { events, lo, hi, file } (the 64-bit
   * data the program gave). Readiness is poll's, level-triggered; EPOLLONESHOT disables an entry once
   * reported, until EPOLL_CTL_MOD. EPOLLET (Go's netpoller): a condition is reported once, then not again
   * until something new comes -- more to read (data, connections) than was left when it was reported or
   * last read or accepted from (`etLen`) -- or the entry is modified (`etQuiet` on the open file: the bits
   * reported and not re-armed).
   * Taken as level, Go's poller woke for ever on a pipe's write end, always writable.
   * EPOLLIN 1, EPOLLOUT 4, EPOLLERR 8, EPOLLHUP 10h; struct epoll_event is 12 bytes on i386 (packed).
   */
  const etAvail = (f) => (f.pp ? f.pp.buf.length : f.sk ? (f.sk.st === 'listening' ? f.sk.q.length : f.sk.dgram ? f.sk.dq.length : f.sk.rx.length) : f.efd ? f.efd.count : f.ino ? f.ino.q.length : 0);
  const epReady = (ep) => {
    const out = [];
    for (const [fd, e] of ep.list) {
      const f = e.file; if (e.off || (fds[fd] !== f && !fds.includes(f))) continue;   // the open file's entry, not its number's: gone with its last descriptor
      let rev = 0;
      if ((e.events & 1) && fdReadable(f)) rev |= 1;
      if ((e.events & 4) && fdWritable(f)) rev |= 4;
      if (f.sk && f.sk.err) rev |= 8;
      if (f.sk && f.sk.st === 'connected' && (!f.sk.peer || !sockOpen(f.sk.peer))) rev |= 0x10;
      if (e.events & 0x80000000) {                                        // EPOLLET: what was reported waits for a new edge
        if ((f.etQuiet & 1) && etAvail(f) > (f.etLen || 0)) f.etQuiet &= ~1;
        rev &= ~f.etQuiet;
      }
      if (rev) out.push([fd, e, rev]);
    }
    return out;
  };
  const epWait = (epfd, evs, max, timeout) => {
    const f = fdOf(epfd); if (!f.ep) return -E.EINVAL;
    if (max <= 0) return -E.EINVAL;
    const ready = epReady(f.ep).slice(0, max);
    if (!ready.length && timeout !== 0 && (timeout < 0 || !expired(timeout / 1000))) return BLOCK;
    ready.forEach(([fd, e, rev], i) => {
      wr32(evs + 12 * i, rev); wr32(evs + 12 * i + 4, e.lo); wr32(evs + 12 * i + 8, e.hi);
      if (e.events & 0x40000000) e.off = true;
      if (e.events & 0x80000000) { e.file.etQuiet |= rev; e.file.etLen = etAvail(e.file); }
    });
    return ready.length;
  };
  // poll: like select, on struct pollfd { fd, events, revents } — POLLIN 1, POLLOUT 4, POLLHUP 10h, POLLNVAL 20h.
  const poll = (pfds, n, timeout) => {
    let ready = 0, waitsOnInput = false;
    const res = [], hostWaits = [];
    for (let i = 0; i < n; i++) {
      const a = pfds + i * 8, fd = rd32(a) | 0, ev = rd8(a + 4) | (rd8(a + 5) << 8), f = fd >= 0 ? fds[fd] : null;
      let rev = 0;
      if (fd >= 0 && !f) rev = 0x20;
      else if (f) {
        const readable = fdReadable(f);
        if ((ev & 1) && readable) rev |= 1;
        if ((ev & 4) && fdWritable(f)) rev |= 4;
        if (f.sk && f.sk.err) rev |= 8;
        if (f.sk && f.sk.st === 'connected' && (!f.sk.peer || !sockOpen(f.sk.peer))) rev |= 0x10;
        if (f.node && (f.node.dev === 'tty' || f.node.dev === 'mice')) waitsOnInput = true;
      }
      res.push([a + 6, rev]);
      if (rev) ready++;
      if (f && f.hp && !f.hp.done) hostWaits.push(f.hp.next);
    }
    if (!ready && timeout !== 0 && (timeout < 0 || !expired(timeout / 1000))) { if (hostWaits.length) lx.hostWait = Promise.race(hostWaits); return BLOCK; }   // wait: for ever, or the timeout
    for (const [a, rev] of res) { wr8(a, rev & 0xff); wr8(a + 1, rev >> 8); }
    return ready;
  };
  /** select's timeout in seconds: a timeval (select), a timespec (pselect6), or none (Infinity). */
  const selectWait = (tv, ns) => (tv ? rd32(tv) + rd32(tv + 4) / (ns ? 1e9 : 1e6) : Infinity);
  const select = (n, inp, outp, exp, tv, ns = false) => {
    let ready = 0;
    const has = (fd) => { const f = fds[fd]; return f ? fdReadable(f) : false; };
    const writes = [];
    for (const [set, test] of [[inp, has], [outp, (fd) => !!fds[fd] && fdWritable(fds[fd])], [exp, () => false]]) {
      if (!set) continue;
      for (let w = 0; w < Math.ceil(n / 32); w++) {
        let bits = rd32(set + w * 4), keep = 0;
        for (let b = 0; b < 32; b++) if ((bits >>> b) & 1 && test(w * 32 + b)) { keep |= 1 << b; ready++; }
        writes.push([set + w * 4, keep >>> 0]);
      }
    }
    // Nothing ready: wait — for ever with no timeout, else until it runs out (then 0, the sets
    // emptied) — leaving the sets as they were meanwhile, since the call runs again from the start.
    // It used to answer 0 at once whatever the timeout: XFree86's main loop, which selects with the
    // time to its next timer, spun on it some 90 000 times a second and took its clients' time.
    const wait = selectWait(tv, ns);
    if (!ready && wait > 0 && (wait === Infinity || !expired(wait))) return BLOCK;
    for (const [a, v] of writes) wr32(a, v);
    return ready;
  };
  /** Is a pipe's write end open in any process? Then an empty pipe is not its end yet. */
  const writerOpen = (pp) => fdTables().some((t) => t.some((f) => f && f.pp === pp && !f.rd));
  const readerOpen = (pp) => fdTables().some((t) => t.some((f) => f && f.pp === pp && f.rd));
  /*
   * A fetch for an HLE node (its FETCH, src/node/host.js): the request carried by the host (lx.fetch: the
   * page's or the tool's own fetch) to what src/oasis-hosts.js lets a guest reach, its response laid in a
   * descriptor as it comes -- a line of JSON (status, headers), then the body; the end when it ends. While
   * a process waits on it nobody's clock moves: the machine awaits the host (machine.pending), as for a
   * module's compilation, so a timeout of the guest's cannot fire because the network is slow.
   */
  // A POST (guestPostTarget) from a page goes through its own origin's relay: the registry sends its
  // answer no CORS header. On the command line (no page) straight to the registry.
  const pageRelay = typeof location !== 'undefined' && /^https?:$/.test(location.protocol) ? location.origin + '/oasis-fetch?url=' : null;
  lx.fetch = typeof fetch === 'function' ? (req) => (req.method === 'POST'
    ? fetch(pageRelay ? pageRelay + encodeURIComponent(req.url) : req.url, { method: 'POST', headers: req.headers, body: req.body })
    : fetch(req.url, { method: 'GET', headers: req.headers.accept ? { accept: req.headers.accept } : {}, redirect: 'follow' })) : null;
  const fetchFor = (json) => {
    let req; try { req = JSON.parse(json); } catch { return -E.EINVAL; }
    const post = req.method === 'POST', url = post ? guestPostTarget(req.url || '') : guestFetchTarget(req.url || '');
    if (!url || (req.method && req.method !== 'GET' && !post)) return -E.EACCES;
    let body = null;
    if (post) {                                                           // the body in base64 (N.fetch, src/node/http.js)
      try { body = Uint8Array.from(atob(req.body || ''), (c) => c.charCodeAt(0)); } catch { return -E.EINVAL; }
      if (body.length > MAX_POST) return -E.EINVAL;
    }
    if (!lx.fetch) return -E.ENETUNREACH;
    const hp = { chunks: [], done: false, next: null };
    let wake;
    const arm = () => { hp.next = new Promise((r) => { wake = r; }); };
    const push = (b) => { hp.chunks.push(b); const w = wake; arm(); w(); };
    const end = () => { hp.done = true; wake(); };
    const line = (o) => new TextEncoder().encode(JSON.stringify(o) + '\n');
    arm();
    const hd = Object.fromEntries(Object.entries(req.headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
    // A POST carries what the registry reads of it, no more (no cookie, no authorization).
    const ph = post ? Object.fromEntries(['content-type', 'content-encoding', 'accept', 'npm-command'].filter((k) => k in hd).map((k) => [k, hd[k]])) : null;
    Promise.resolve().then(() => lx.fetch(post ? { url, method: 'POST', headers: ph, body } : { url, headers: hd })).then(async (res) => {
      // the body comes decoded (fetch undoes Content-Encoding): its encoding and length are not said again
      const headers = [...res.headers].filter(([k]) => !['content-encoding', 'content-length', 'transfer-encoding'].includes(k.toLowerCase()));
      push(line({ status: res.status, statusText: res.statusText, headers, url: res.url }));
      if (res.body && res.body.getReader) { const rd = res.body.getReader(); for (;;) { const { done, value } = await rd.read(); if (done) break; if (value && value.length) push(value); } }
      else { const b = new Uint8Array(await res.arrayBuffer()); if (b.length) push(b); }
      end();
    }).catch((e) => { push(line({ error: String((e && e.message) || e), code: 'ECONNRESET' })); end(); });
    return newFd({ hp, rd: true }, 0, true);
  };
  const hostRead = (f, buf, n) => {
    const hp = f.hp;
    if (!hp.chunks.length) { if (hp.done) return 0; if (f.flags & 0x800) return -E.EAGAIN; lx.hostWait = hp.next; return BLOCK; }
    let got = 0; const parts = [];
    while (got < n && hp.chunks.length) { const c = hp.chunks[0], k = Math.min(n - got, c.length); parts.push(c.subarray(0, k)); got += k; if (k === c.length) hp.chunks.shift(); else hp.chunks[0] = c.subarray(k); }
    const out = new Uint8Array(got); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; }
    wrBytes(buf, out); return got;
  };
  const pipe = (ptr, flags = 0) => {
    const pp = { buf: [] }, ce = (flags & 0x80000) !== 0;
    // pipe2's O_NONBLOCK: each end's (an empty read answers EAGAIN, as fcntl's F_SETFL makes it).
    const nb = (rd) => (flags & 0x800 ? { flags: 0x800 | (rd ? 0 : 1) } : {});
    const r = newFd({ pp, rd: true, ...nb(true) }, 0, ce), w = newFd({ pp, rd: false, ...nb(false) }, 0, ce);
    wr32(ptr, r); wr32(ptr + 4, w); return 0;
  };
  const readlink = (path, base, buf, size) => {
    let t;
    const fdl = /^\/proc\/(?:self|\d+)\/fd\/(\d+)$/.exec(path);
    const own = /^\/proc\/(self|\d+)\/exe$/.exec(path);
    if (own && (own[1] === 'self' || +own[1] === lx.pid)) t = lx.exe;
    else if (fdl) {                                                       // what a descriptor names: ttyname() reads it (busybox's tty, xterm's shell)
      const f = fds[+fdl[1]]; if (!f) return -E.ENOENT;
      t = f.path || (f.sk ? 'socket:[' + (+fdl[1] + 1000) + ']' : f.pp || f.pipe !== undefined ? 'pipe:[' + (+fdl[1] + 2000) + ']' : '/dev/null');
    }
    else { const p = resolve(path, base, false), n = p && getNode(p); if (!n) return -E.ENOENT; if (n.link === undefined) return -E.EINVAL; t = n.link; }
    const b = new TextEncoder().encode(t).subarray(0, size);
    wrBytes(buf, b); return b.length;
  };
  const seek = (fd, off, whence) => {
    const f = fdOf(fd);
    if (f.pipe !== undefined || f.pp || !f.node) return -E.ESPIPE;          // a pipe, a socket, an epoll set
    if (f.node.dev && f.node.dev !== 'fb') return 0;
    const size = f.node.dev === 'fb' ? fbLen() : f.node.size;
    const base = whence === 0 ? 0 : whence === 1 ? (f.pos || 0) : whence === 2 ? size : NaN;
    if (Number.isNaN(base) || base + off < 0) return -E.EINVAL;
    f.pos = base + off; return f.pos;
  };

  // ---- the tree's path operations, each from a directory: the plain call's is the working one, an *at
  // call's the one its descriptor names (atBase).
  // mkdir: the mode less the umask, as open's.
  const mkdirIn = (base, path, mode) => {
    const p = resolve(rdStr(path), base, false);
    if (p === null) return -E.ENOENT;
    if (getNode(p)) return -E.EEXIST;
    if (!getNode(parent(p))) return -E.ENOENT;
    fs.set(p, { dir: true, mtime: lx.now(), mode: (mode & ~lx.umask) & 0o7777 }); gone.delete(p); tell(p, IN.CREATE, true); return 0;
  };
  const rmdirIn = (base, path) => {
    const p = resolve(rdStr(path), base, false), n = p && getNode(p);
    if (!n) return -E.ENOENT; if (!n.dir) return -E.ENOTDIR;
    if ([...fs.keys()].some((k) => k.startsWith(p + '/')) || (n.host && lx.host.list(p).some((c) => !gone.has(join(p, c))))) return -E.ENOTEMPTY;
    removeNode(p); tellGone(p, n); return 0;
  };
  // unlink: the link itself, not what it names.
  const unlinkIn = (base, path) => {
    const p = resolve(rdStr(path), base, false), n = p && getNode(p);
    if (!n) return -E.ENOENT; if (n.dir) return -E.EISDIR;
    removeNode(p); n.nlink = (n.nlink ?? 1) - 1; tellGone(p, n); return 0;
  };
  // rename: a file, or a directory of our own.
  const renameIn = (baseA, from, baseB, to) => {
    const a = resolve(rdStr(from), baseA, false), b = resolve(rdStr(to), baseB, false), n = a && getNode(a);
    if (!n || b === null) return -E.ENOENT;
    if (!getNode(parent(b))) return -E.ENOENT;
    if (!n.dir && n.link === undefined) dataOf(n);
    const over = getNode(b); if (over === n) return 0;                      // two names of one file: nothing is done
    for (const [k, v] of [...fs]) if (k === a || k.startsWith(a + '/')) { removeNode(k); fs.set(b + k.slice(a.length), v); gone.delete(b + k.slice(a.length)); }
    if (watchers.size) {
      tell(a, IN.MOVED_FROM, !!n.dir, ++cookies); tell(b, IN.MOVED_TO, !!n.dir, cookies);
      if (over && !over.dir) tellNode(over, IN.ATTRIB);
      tellNode(n, IN.MOVE_SELF);
      if (over && !(over.nlink > 1)) tellEnd(over);
    }
    if (over) over.nlink = (over.nlink ?? 1) - 1;
    return 0;
  };
  const linkIn = (baseA, from, baseB, to) => {
    const a = resolve(rdStr(from), baseA, false), b = resolve(rdStr(to), baseB, false), n = a && getNode(a);
    if (!n) return -E.ENOENT; if (b === null || !getNode(parent(b))) return -E.ENOENT;
    if (getNode(b)) return -E.EEXIST; if (n.dir) return -E.EPERM;
    dataOf(n); n.nlink = (n.nlink ?? 1) + 1; fs.set(b, n); gone.delete(b); if (watchers.size) tellNode(n, IN.ATTRIB); tell(b, IN.CREATE); return 0;
  };
  const symlinkIn = (base, target, path) => {
    const p = resolve(rdStr(path), base, false);
    if (p === null) return -E.ENOENT; if (getNode(p)) return -E.EEXIST;
    fs.set(p, { link: rdStr(target), mtime: lx.now() }); gone.delete(p); tell(p, IN.CREATE); return 0;
  };
  // ---- system calls --------------------------------------------------------------------------------
  // i386 numbers (arch/x86/entry/syscalls/syscall_32.tbl). Arguments in EBX ECX EDX ESI EDI EBP.
  const SYS = {
    1: (status) => { exit(status); },                                      // exit
    // exit_group: every thread of the process ends with it (exit alone ends only its thread).
    252: (status) => lx.exitGroup(status),
    3: (fd, buf, n) => doRead(fd, buf, n),                                 // read
    4: (fd, buf, n) => writeFrom(fd, buf, n),                              // write
    145: (fd, iov, cnt) => {                                               // readv
      let total = 0;
      for (let i = 0; i < cnt; i++) {
        const b = rd32(iov + i * 8), n = rd32(iov + i * 8 + 4), got = doRead(fd, b, n);
        if (got === BLOCK) return total || BLOCK;
        if (got < 0) return total || got;
        total += got; if (got < n) break;
      }
      return total;
    },
    146: (fd, iov, cnt) => {                                               // writev
      let total = 0;
      for (let i = 0; i < cnt; i++) { const r = doWrite(fd, rdBytes(rd32(iov + i * 8), rd32(iov + i * 8 + 4))); if (r < 0) return total || r; total += r; }
      return total;
    },
    180: (fd, buf, n, lo, hi) => doRead(fd, buf, n, lo + hi * 4294967296),  // pread64
    181: (fd, buf, n, lo, hi) => {                                         // pwrite64: at an offset, the file's own left as it was
      const f = fdOf(fd), keep = f.pos;
      if (f.pp || f.pipe !== undefined || f.sk) return -E.ESPIPE;
      f.pos = lo + hi * 4294967296;
      try { return writeFrom(fd, buf, n); } finally { f.pos = keep; }
    },
    // eventfd (initial count) and eventfd2 (EFD_SEMAPHORE 1, EFD_NONBLOCK 800h, EFD_CLOEXEC 80000h): libuv's wake-ups.
    323: (initval) => newFd({ efd: { count: initval >>> 0, sem: false }, node: { dev: 'eventfd' }, flags: 0, pos: 0 }, 0, false),
    328: (initval, flags) => newFd({ efd: { count: initval >>> 0, sem: !!(flags & 1) }, node: { dev: 'eventfd' }, flags: flags & 0x800, pos: 0 }, 0, !!(flags & 0x80000)),
    // epoll_create (a size, ignored but positive), epoll_create1 (EPOLL_CLOEXEC 80000h), epoll_ctl, epoll_wait, epoll_pwait.
    254: (size) => ((size | 0) <= 0 ? -E.EINVAL : newFd({ ep: { list: new Map() }, node: { dev: 'epoll' }, flags: 0, pos: 0 }, 0, false)),
    329: (flags) => newFd({ ep: { list: new Map() }, node: { dev: 'epoll' }, flags: 0, pos: 0 }, 0, !!(flags & 0x80000)),
    255: (epfd, op, fd, ev) => {
      const f = fdOf(epfd); if (!f.ep) return -E.EINVAL;
      if (!fds[fd]) return -E.EBADF;
      if (fd === epfd) return -E.EINVAL;
      const list = f.ep.list, has = list.get(fd)?.file === fds[fd];
      if (op === 2) { if (!has) return -E.ENOENT; list.delete(fd); return 0; }              // EPOLL_CTL_DEL
      const e = { events: rd32(ev), lo: rd32(ev + 4), hi: rd32(ev + 8), off: false, file: fds[fd] };
      fds[fd].etQuiet = 0;                                                  // added or modified: every condition is news
      if (op === 1) { if (has) return -E.EEXIST; list.set(fd, e); return 0; }                // EPOLL_CTL_ADD
      if (op === 3) { if (!has) return -E.ENOENT; list.set(fd, e); return 0; }               // EPOLL_CTL_MOD
      return -E.EINVAL;
    },
    256: (epfd, evs, max, timeout) => epWait(epfd, evs, max | 0, timeout | 0),             // epoll_wait
    319: (epfd, evs, max, timeout) => epWait(epfd, evs, max | 0, timeout | 0),             // epoll_pwait (its signal mask left)
    259: (clock, sev, idp) => {                                             // timer_create: a timer of this process's
      if (clock !== 0 && clock !== 1 && clock !== 7 && clock !== 2 && clock !== 3) return -E.EINVAL;
      let id = 0; while (lx.ptimers.has(id)) id++;
      // struct sigevent: sigev_value, sigev_signo, sigev_notify (SIGEV_SIGNAL 0, NONE 1, THREAD 2, THREAD_ID 4); none: SIGALRM
      const signo = sev ? rd32(sev + 4) : 14, notify = sev ? rd32(sev + 8) : 0, value = sev ? rd32(sev) : null;
      if (notify === 2) return -E.EINVAL;                                  // SIGEV_THREAD is the C library's, never the kernel's
      if (notify !== 1 && (signo < 1 || signo > 64)) return -E.EINVAL;
      lx.ptimers.set(id, { clock, signo, notify, next: 0, interval: 0, overrun: 0, value: value ?? id, due: false });
      wr32(idp, id); return 0;
    },
    260: (id, flags, nv, ov) => {                                           // timer_settime
      const t = lx.ptimers.get(id); if (!t) return -E.EINVAL;
      const now = lx.mono();
      if (ov) putItimerspec(ov, t.interval, t.next ? Math.max(0, t.next - now) : 0);
      const v = itimerspec(nv);
      t.interval = v.interval; t.overrun = 0;
      // TIMER_ABSTIME: the time is the clock's own, the realtime clock's from the epoch
      t.next = !v.value ? 0 : !(flags & 1) ? now + v.value : t.clock === 0 ? now + (v.value - lx.now()) : v.value;
      return 0;
    },
    261: (id, cur) => {                                                     // timer_gettime
      const t = lx.ptimers.get(id); if (!t) return -E.EINVAL;
      putItimerspec(cur, t.interval, t.next ? Math.max(0, t.next - lx.mono()) : 0); return 0;
    },
    262: (id) => { const t = lx.ptimers.get(id); return t ? t.overrun : -E.EINVAL; },   // timer_getoverrun
    263: (id) => (lx.ptimers.delete(id) ? 0 : -E.EINVAL),                  // timer_delete
    322: (clock, flags) => {                                                // timerfd_create (CLOCK_REALTIME 0, MONOTONIC 1, BOOTTIME 7)
      if (clock !== 0 && clock !== 1 && clock !== 7) return -E.EINVAL;
      return newFd({ tfd: { clock, next: 0, interval: 0 }, node: { dev: 'timerfd' }, flags: flags & 0x800, pos: 0 }, 0, !!(flags & 0x80000));
    },
    325: (fd, flags, nv, ov) => {                                           // timerfd_settime
      const f = fdOf(fd); if (!f.tfd) return -E.EINVAL;
      const t = f.tfd, now = lx.mono();
      if (ov) putItimerspec(ov, t.interval, t.next ? Math.max(0, t.next - now) : 0);
      const v = itimerspec(nv);
      t.interval = v.interval;
      // TFD_TIMER_ABSTIME: the time is the clock's own — the realtime clock's from the epoch
      t.next = !v.value ? 0 : !(flags & 1) ? now + v.value : t.clock === 0 ? now + (v.value - lx.now()) : v.value;
      return 0;
    },
    326: (fd, cur) => {                                                     // timerfd_gettime
      const f = fdOf(fd); if (!f.tfd) return -E.EINVAL;
      putItimerspec(cur, f.tfd.interval, f.tfd.next ? Math.max(0, f.tfd.next - lx.mono()) : 0); return 0;
    },
    5: (path, flags, mode) => doOpen(rdStr(path), flags, lx.cwd, mode),    // open
    8: (path, mode) => doOpen(rdStr(path), 0x241, lx.cwd, mode),           // creat: O_CREAT|O_WRONLY|O_TRUNC
    295: (dirfd, path, flags, mode) => doOpen(rdStr(path), flags, atBase(dirfd), mode),   // openat
    6: (fd) => { const { node } = fdOf(fd), me = lx.tgid ?? lx.pid; if (node && node.locks) node.locks = node.locks.filter((k) => k.who !== me); const was = fds[fd]; delete fds[fd]; letGo(was); lx.cloexec.delete(fd); return 0; },   // close
    19: (fd, off, whence) => seek(fd, off | 0, whence),                    // lseek
    140: (fd, hi, lo, res, whence) => {                                    // _llseek
      const r = seek(fd, (hi | 0) * 4294967296 + lo, whence);
      if (r < 0) return r;
      wr32(res, r >>> 0); wr32(res + 4, Math.floor(r / 4294967296)); return 0;
    },
    195: (path, buf) => statPath(lx.cwd, path, buf),                       // stat64
    196: (path, buf) => statPath(lx.cwd, path, buf, false),                // lstat64
    197: (fd, buf) => { const f = fdOf(fd); return putStat(buf, f.node || f, f.path || 'pipe:' + fd); },   // fstat64
    99: (path, buf) => statFs(pathNode(path), buf, 0),                     // statfs: OpenTTD's room left on the drive
    100: (fd, buf) => { fdOf(fd); return statFs(true, buf, 0); },          // fstatfs
    268: (path, size, buf) => (size === 84 ? statFs(pathNode(path), buf, 1) : -E.EINVAL),   // statfs64
    269: (fd, size, buf) => { fdOf(fd); return size === 84 ? statFs(true, buf, 1) : -E.EINVAL; },   // fstatfs64
    300: (dirfd, path, buf, flags) => {                                    // fstatat64
      if ((flags & 0x1000) && rd8(path) === 0) return SYS[197](dirfd, buf);  // AT_EMPTY_PATH
      return statPath(atBase(dirfd), path, buf, !(flags & 0x100));          // AT_SYMLINK_NOFOLLOW
    },
    33: (path, how) => accessOf(resolve(rdStr(path)), how),                  // access
    307: (dirfd, path, how) => accessOf(resolve(rdStr(path), atBase(dirfd)), how),   // faccessat
    183: (buf, size) => {                                                  // getcwd
      const b = new TextEncoder().encode(lx.cwd + '\0');
      if (b.length > size) return -E.ERANGE;
      wrBytes(buf, b); return b.length;
    },
    12: (path) => {                                                        // chdir
      const p = resolve(rdStr(path)), n = p && getNode(p);
      if (!n) return -E.ENOENT; if (!n.dir) return -E.ENOTDIR;
      lx.cwd = p; return 0;
    },
    133: (fd) => { lx.cwd = atBase(fd); return 0; },                       // fchdir: the directory the descriptor names
    39: (path, mode) => mkdirIn(lx.cwd, path, mode),                       // mkdir
    // The *at calls: relative to the directory their descriptor names (AT_FDCWD the working one).
    // WASI's path calls are all of them (src/wasi.js), each relative to a directory it was given.
    296: (dirfd, path, mode) => mkdirIn(atBase(dirfd), path, mode),                 // mkdirat
    40: (path) => rmdirIn(lx.cwd, path),                                   // rmdir
    10: (path) => unlinkIn(lx.cwd, path),                                  // unlink
    301: (dirfd, path, flags) => (flags & 0x200 ? rmdirIn(atBase(dirfd), path) : unlinkIn(atBase(dirfd), path)),   // unlinkat (AT_REMOVEDIR)
    38: (from, to) => renameIn(lx.cwd, from, lx.cwd, to),                  // rename
    // link: a hard link — the same node under a second name (nlink counts them). X's lock file is made
    // so: its pid in a temporary file, linked to /tmp/.X0-lock; without link the server could not lock.
    9: (from, to) => linkIn(lx.cwd, from, lx.cwd, to),                     // link
    303: (dfa, from, dfb, to) => linkIn(atBase(dfa), from, atBase(dfb), to),   // linkat
    302: (dfa, from, dfb, to) => renameIn(atBase(dfa), from, atBase(dfb), to),  // renameat
    83: (target, path) => symlinkIn(lx.cwd, target, path),                 // symlink
    304: (target, dirfd, path) => symlinkIn(atBase(dirfd), target, path),   // symlinkat
    220: (fd, buf, cnt) => getdents(fd, buf, cnt),                         // getdents64
    141: (fd, buf, cnt) => getdents32(fd, buf, cnt),                       // getdents
    89: (fd, buf) => oldReaddir(fd, buf),                                  // readdir
    41: (fd) => newFd(fdOf(fd)),                                           // dup: the same open file, offset shared
    63: (fd, to) => { const f = fdOf(fd), was = fds[to]; fds[to] = f; letGo(was); if (fd !== to) lx.cloexec.delete(to); return to; },   // dup2
    330: (fd, to, flags) => { const f = fdOf(fd); if (fd === to) return -E.EINVAL; const was = fds[to]; fds[to] = f; letGo(was); if (flags & 0x80000) lx.cloexec.add(to); else lx.cloexec.delete(to); return to; },   // dup3
    221: (fd, cmd, arg) => {                                               // fcntl64
      const f = fdOf(fd);
      if (cmd === 0 || cmd === 1030) return newFd(f, arg, cmd === 1030);    // F_DUPFD, F_DUPFD_CLOEXEC
      if (cmd === 1) return lx.cloexec.has(fd) ? 1 : 0;                     // F_GETFD: FD_CLOEXEC
      if (cmd === 2) { if (arg & 1) lx.cloexec.add(fd); else lx.cloexec.delete(fd); return 0; }   // F_SETFD
      if (cmd === 3) return f.flags !== undefined ? f.flags : (f.pipe === 0 ? 0 : 1);   // F_GETFL
      if (cmd === 4) { f.flags = ((f.flags || 0) & ~0x2c00) | (arg & 0x2c00); return 0; }   // F_SETFL: O_APPEND, O_NONBLOCK, O_ASYNC
      const r = cmd >= 12 && cmd <= 14 ? lx.fcntlLock(fd, cmd - 7, arg, true, 4) : lx.fcntlLock(fd, cmd, arg, cmd > 14, 4);   // F_GETLK64...: struct flock64; F_OFD_*: the same
      return r ?? 0;
    },
    // fcntl (55), libc5's: the same commands as fcntl64. Missing, it answered ENOSYS, and libc5's
    // getcwd — which opens ".." and sets it close-on-exec — failed: make stopped at "getcwd".
    55: (fd, cmd, arg) => SYS[221](fd, cmd, arg),
    194: (fd, lo, hi) => { const f = fdOf(fd); return !f.node || (f.flags & 3) === 0 ? -E.EINVAL : (tell(f.path, IN.MODIFY, false, 0, f.node), setLength(f.node, lo + hi * 4294967296)); },   // ftruncate64
    // fallocate: the file made long enough (or only room for it: KEEP_SIZE 1), or a hole of zeros (PUNCH_HOLE 2, ZERO_RANGE 16).
    324: (fd, mode, offLo, offHi, lenLo, lenHi) => {
      const f = fdOf(fd), off = (offLo >>> 0) + offHi * 4294967296, len = (lenLo >>> 0) + lenHi * 4294967296, n = f.node;
      if (!f.node || f.node.dir) return -19;                               // ENODEV
      if ((f.flags & 3) === 0) return -E.EBADF;
      if (off < 0 || len <= 0) return -E.EINVAL;
      if ((mode & ~19) || (mode & 18) === 18 || ((mode & 2) && !(mode & 1))) return -95;   // EOPNOTSUPP
      if (mode & 18) {
        const end = Math.min(off + len, n.size);
        if (off < end) { sharedIn(n); grow(n, n.size); n.data.fill(0, off, end); sharedOut(n, off, end); n.mtime = lx.now(); }
      }
      return !(mode & 1) && off + len > n.size ? setLength(n, off + len) : 0;
    },
    291: () => SYS[332](0),                                                 // inotify_init
    332: (flags) => { const ino = { watches: new Map(), q: [], next: 1 }; watchers.add(ino); return newFd({ ino, node: { dev: 'inotify' }, flags: flags & 0x800, pos: 0 }, 0, !!(flags & 0x80000)); },   // inotify_init1
    292: (fd, path, mask) => {                                              // inotify_add_watch: DONT_FOLLOW, ONLYDIR, MASK_ADD
      const w = inotifyOf(fd), p = resolve(rdStr(path), lx.cwd, !(mask & 0x02000000)), n = p && getNode(p);
      if (!n) return -E.ENOENT;
      if ((mask & 0x01000000) && !n.dir) return -E.ENOTDIR;
      if (!(mask & 0xfff)) return -E.EINVAL;
      for (const [wd, x] of w.watches) if (x.node === n) { x.mask = (mask & 0x20000000 ? x.mask | mask : mask) >>> 0; return wd; }
      w.watches.set(w.next, { node: n, mask: mask >>> 0 }); return w.next++;
    },
    293: (fd, wd) => { const w = inotifyOf(fd); if (!w.watches.has(wd)) return -E.EINVAL; unwatch(w, wd); return 0; },   // inotify_rm_watch
    93: (fd, n) => SYS[194](fd, n, 0),                                     // ftruncate
    193: (path, lo, hi) => {                                               // truncate64
      const p = resolve(rdStr(path), lx.cwd), n = p && getNode(p);
      return n ? setLength(n, lo + hi * 4294967296) : -E.ENOENT;
    },
    92: (path, n) => SYS[193](path, n, 0),                                 // truncate
    118: () => 0, 148: () => 0,                                            // fsync, fdatasync
    54: (fd, req, arg) => ioctl(fdOf(fd), req, arg, fd),                   // ioctl
    85: (path, buf, size) => readlink(rdStr(path), lx.cwd, buf, size),     // readlink
    305: (dirfd, path, buf, size) => readlink(rdStr(path), atBase(dirfd), buf, size),   // readlinkat
    45: (addr) => {                                                        // brk
      if (addr === 0 || addr < lx.brkStart) return lx.brk;
      if (addr > lx.brk) { if (!hasRoom(addr - lx.brk)) return lx.brk; mapRange(lx.brk, addr, true); }
      // A shrink gives back the whole pages above the new break, as Linux's do_munmap: grown again, they
      // are new and zero. glibc's calloc counts on it (MORECORE_CLEARS) and clears only what it had in use;
      // kept, they held a freed buffer's bytes -- Blender's render tiles showed the previous tile's pixels.
      else if (addr < lx.brk) unmapRange(Math.ceil(addr / PAGE) * PAGE, Math.ceil(lx.brk / PAGE) * PAGE);
      lx.brk = addr; return lx.brk;
    },
    192: (addr, len, prot, flags, fd, pgoff) => {                          // mmap2
      const size = Math.ceil(len / PAGE) * PAGE;
      const exact = (flags & 0x100000) !== 0;                              // MAP_FIXED_NOREPLACE: there, or not at all
      if (exact && takenIn(addr, addr + size)) return -17;                 // EEXIST
      // Where the program would like it, when that is free (x86-64: .NET asks for its code near its library, again and
      // again until it is there); an i386 program gets the next free range, as it always has here.
      const liked = lx.mmapTop && addr >= MMAP_BASE && addr % PAGE === 0 && addr + size <= lx.mmapTop && !takenIn(addr, addr + size);
      const at = (flags & 0x10) || exact || liked ? addr : takeRange(size);         // MAP_FIXED
      if (!at) return -E.ENOMEM;
      unreserve(at, at + size);                                             // MAP_FIXED over a reservation: its rights go too
      let src = null;
      if (!(flags & 0x20) && fds[fd] && fds[fd].node && fds[fd].node.dev === 'dsp') {   // the card's buffer
        unmapRange(at, at + size); mapRange(at, at + size, true);
        dsp.map = { va: at, size: Math.min(size, dspBuf()) }; dsp.trig = false; dsp.played = 0; dsp.t = lx.mono();
        return at;
      }
      if (!(flags & 0x20) && fds[fd] && fds[fd].node && fds[fd].node.dev === 'fb') {    // the card's framebuffer itself
        const card = (machine.vbeFbBytes || fbLen()) - pgoff * PAGE, len2 = Math.min(size, card);
        if (len2 <= 0) return -E.EINVAL;
        // One page more of the card where it has one: a kernel places mmaps top-down, so the page above
        // a new mapping is an older one, and Outline 2023's The light reads 16 bytes at its last pixel,
        // 12 past the end of its 1920x1080 mapping — harmless there, a SIGSEGV with our bottom-up layout.
        const base = fbOn(), slack = len2 === size && card >= size + PAGE ? PAGE : 0;
        unmapRange(at, at + size + slack); mapPhys(at, base + pgoff * PAGE, len2 + slack, (prot & 2) !== 0); return at;
      }
      if (!(flags & 0x20) && fds[fd] && fds[fd].node && fds[fd].node.dev === 'mem') {
        unmapRange(at, at + size); mapPhys(at, pgoff * PAGE, size, (prot & 2) !== 0); return at;
      }
      if (!(flags & 0x20)) {                                                // a file: its pages (MAP_SHARED, MAP_SHARED_VALIDATE), or a copy
        const f = fdOf(fd); if (!f.node || f.node.dir) return -E.EACCES;
        if ((flags & 3) !== 2 && f.node.data && !f.node.dev) {
          if ((prot & 2) && (f.flags & 3) !== 2) return -E.EACCES;           // writable, of a file open for reading
          unmapRange(at, at + size); mapShared(at, size, f.node, pgoff, (prot & 2) !== 0); return at;
        }
        sharedIn(f.node, pgoff * PAGE, pgoff * PAGE + len);
        src = f.node.data.subarray(Math.min(pgoff * PAGE, f.node.size), Math.min(pgoff * PAGE + len, f.node.size));
        // An ELF file's head, mapped by the dynamic loader: where its symbols are (lx.symbol).
        if (pgoff === 0 && src[0] === 0x7f && src[1] === 0x45 && src[2] === 0x4c && src[3] === 0x46) lx.elfMaps = [...lx.elfMaps.filter((e) => e.at !== at), { at, data: f.node.data, path: f.path }];
      }
      // Memory to write, not kept in reserve (MAP_NORESERVE, PROT_NONE): refused when next to none is left; larger than
      // what is free, it is the program's to fill a little of.
      if (!src && (prot & 2) && !(flags & 0x4000) && !hasRoom(Math.min(size, 0x400000))) return -E.ENOMEM;
      unmapRange(at, at + size);
      // Anonymous memory of a megabyte or more is reserved and its pages committed when first touched,
      // as a kernel does: Quake II's hunks are mmaps of tens of megabytes it fills a little of, and
      // committed whole they ran 128 MiB out of frames while its first map loaded.
      if (!src && size >= 0x100000) { lx.lazy.push([at, at + size]); return at; }
      mapRange(at, at + size, true);
      if (src) wrBytes(at, src);
      return at;
    },
    90: (args) => {                                                        // old_mmap: its six arguments in a struct (libc 4, ld.so)
      const off = rd32(args + 20);
      if (off & 0xfff) return -E.EINVAL;
      return SYS[192](rd32(args), rd32(args + 4), rd32(args + 8), rd32(args + 12), rd32(args + 16), off >>> 12);
    },
    86: (path) => uselib(rdStr(path)),                                     // uselib
    91: (addr, len) => { unmapRange(addr, addr + len); unreserve(addr >>> 0, (addr + len) >>> 0); return 0; },   // munmap
    // mremap: cut at its end, grown where it is when what follows is free, else moved (MREMAP_MAYMOVE).
    163: (old, oldLen, newLen, flags) => {
      old >>>= 0; oldLen = Math.ceil((oldLen >>> 0) / PAGE) * PAGE; newLen = Math.ceil((newLen >>> 0) / PAGE) * PAGE;
      if (old % PAGE || !newLen || !oldLen || (flags & ~1)) return -E.EINVAL;   // MREMAP_FIXED and MREMAP_DONTUNMAP: not done
      const end = old + oldLen, drop = (from) => { unmapRange(from, end); unreserve(from, end); };
      if (newLen <= oldLen) { if (newLen < oldLen) drop(old + newLen); return old; }
      const first = lx.pages.get(old / PAGE) || {}, sh = first.file;           // a file's shared pages: the same ones, and the file's next
      if (old + newLen <= (lx.mmapTop || STACK_TOP - STACK_MAX) && !takenIn(end, old + newLen)) {
        if (sh) mapShared(end, newLen - oldLen, sh.node, sh.i + oldLen / PAGE, first.write);
        else { const r = SYS[192](end, newLen - oldLen, 3, 0x32, -1, 0); if (r < 0) return r; }
        return old;
      }
      if (!(flags & 1)) return -E.ENOMEM;
      let at;
      if (sh) { at = takeRange(newLen); if (!at) return -E.ENOMEM; mapShared(at, newLen, sh.node, sh.i, first.write); }
      else {
        at = SYS[192](0, newLen, 3, 0x22, -1, 0); if (at < 0 && at > -4096) return at;
        at >>>= 0;
        for (let p = 0; p < oldLen; p += PAGE) { const x = lx.pages.get((old + p) / PAGE); if (x && !x.none) wrBytes(at + p, mem.u8.slice(x.frame, x.frame + PAGE)); }   // one never touched is zero there too
      }
      drop(old);
      return at;
    },
    // mprotect: the pages' rights as Linux sets them — writable with PROT_WRITE, absent with PROT_NONE
    // (the kernel's own reads go through lx.pages, not the PTEs). Quake's Sys_MakeCodeWriteable asks
    // for its text to be writable and patches its own assembly; answered 0 and left read-only, its
    // first patch faulted (err 7) in the code.
    125: (addr, len, prot) => {
      if (addr & 0xfff) return -E.EINVAL;
      const first = addr >>> 12, end = Math.ceil(((addr >>> 0) + (len >>> 0)) / PAGE);
      // A reserved page not yet touched stays reserved, with these rights when it is: V8, the JVM and glibc's
      // thread stacks reserve hundreds of megabytes PROT_NONE and mprotect parts of them, and committing each
      // such page ran Node out of frames before its first line.
      const held = [];
      for (let p = first; p < end;) {
        if (lx.pages.has(p)) { p++; continue; }
        const r = reservedAt(p * PAGE);
        if (!r) return -E.ENOMEM;
        const to = Math.min(end, Math.ceil(r[1] / PAGE));
        held.push([p * PAGE, to * PAGE]); p = to;
      }
      for (const [a, b] of held) {
        if (reservedAt(a)[2] === (prot & 7)) continue;
        unreserve(a, b);
        const before = lx.lazy.findIndex((r) => r[1] === a && r[2] === (prot & 7)), after = lx.lazy.findIndex((r) => r[0] === b && r[2] === (prot & 7));
        const whole = [before < 0 ? a : lx.lazy[before][0], after < 0 ? b : lx.lazy[after][1], prot & 7];   // one with its neighbours
        lx.lazy = [...lx.lazy.filter((_, i) => i !== before && i !== after), whole];
      }
      const changed = [];
      for (const p of pagesIn(first, end)) {
        const pg = lx.pages.get(p);
        pg.write = !!(prot & 2); pg.none = !(prot & 7); changed.push(p);
        if (pg.file && pg.write) pg.file.w = true;
        if (pg.none) clearPte(p); else setPte(p, pg.frame, pg.write);
      }
      flushPages(changed);                                 // the software TLB forgets the old rights
      return 0;
    },
    219: () => 0,                                                          // madvise
    // sched_setparam, _getparam, _setscheduler, _getscheduler, _get_priority_max, _get_priority_min: a policy is kept and
    // told, threads run in turn whatever it is. pthread_create fails when it cannot set the one asked (FMOD's mixer: SCHED_FIFO or _RR).
    154: (pid, p) => { const s = schedOf(pid); if (!s) return -3; s.prio = rd32(p); return 0; },
    155: (pid, p) => { const s = schedOf(pid); if (!s) return -3; wr32(p, s.prio); return 0; },
    156: (pid, policy, p) => { const s = schedOf(pid), rt = policy === 1 || policy === 2, prio = rd32(p); if (!s) return -3; if (policy > 5 || (rt ? prio < 1 || prio > 99 : prio)) return -E.EINVAL; Object.assign(s, { policy, prio }); return 0; },
    157: (pid) => { const s = schedOf(pid); return s ? s.policy : -3; },
    159: (policy) => (policy > 5 ? -E.EINVAL : policy === 1 || policy === 2 ? 99 : 0), 160: (policy) => (policy > 5 ? -E.EINVAL : policy === 1 || policy === 2 ? 1 : 0),
    242: (pid, len, p) => { if (len < 4 || len & 3) return -E.EINVAL; wr32(p, 1); return 4; },   // sched_getaffinity: the one processor
    144: () => 0,                                                          // msync: what reads the file reads its mapped pages
    243: (uinfo) => {                                                      // set_thread_area
      let idx = rd32(uinfo) | 0;
      if (idx === -1) idx = TLS_MIN;
      if (idx < TLS_MIN || idx >= TLS_MIN + TLS_ENTRIES) return -E.EINVAL;
      const base = rd32(uinfo + 4), limit = rd32(uinfo + 8), fl = rd32(uinfo + 12);
      setDesc(idx, base, limit, 0xf2, (fl & 1 ? 0x40 : 0) | (fl & 0x10 ? 0x80 : 0));   // seg_32bit, limit_in_pages
      wr32(uinfo, idx);
      return 0;
    },
    258: (addr) => { lx.clearTid = addr >>> 0; return lx.pid; },           // set_tid_address: the word cleared at the thread's exit; -> tid
    311: () => 0,                                                          // set_robust_list
    20: () => lx.tgid ?? lx.pid, 64: () => lx.ppid, 224: () => lx.pid,     // getpid (the thread group's), getppid, gettid
    174: (sig, act, oact) => {                                             // rt_sigaction: struct { handler, flags, restorer, mask[2] }
      if (sig < 1 || sig > 64 || ((sig === 9 || sig === 19) && act)) return -E.EINVAL;
      const i = lx.sigInfo[sig] || { flags: 0, mask: [0, 0], restorer: 0 };
      if (oact) { wr32(oact, lx.sigHandlers[sig] || 0); wr32(oact + 4, i.flags); wr32(oact + 8, i.restorer); wr32(oact + 12, i.mask[0]); wr32(oact + 16, i.mask[1]); }
      if (act) {
        lx.sigHandlers[sig] = rd32(act) >>> 0;
        lx.sigInfo[sig] = { flags: rd32(act + 4) >>> 0, restorer: rd32(act + 8) >>> 0, mask: [rd32(act + 12) >>> 0, rd32(act + 16) >>> 0] };
        if (lx.sigHandlers[sig] === 1 || (lx.sigHandlers[sig] === 0 && DEFAULT_IGNORE.has(sig))) lx.sigPend.delete(sig);
        shareHandler(sig);
      }
      return 0;
    },
    67: (sig, act, oact) => {                                              // sigaction (old): struct { handler, mask, flags, restorer }
      if (sig < 1 || sig > 64 || ((sig === 9 || sig === 19) && act)) return -E.EINVAL;
      const i = lx.sigInfo[sig] || { flags: 0, mask: [0, 0], restorer: 0 };
      if (oact) { wr32(oact, lx.sigHandlers[sig] || 0); wr32(oact + 4, i.mask[0]); wr32(oact + 8, i.flags); wr32(oact + 12, i.restorer); }
      if (act) {
        lx.sigHandlers[sig] = rd32(act) >>> 0;
        lx.sigInfo[sig] = { mask: [rd32(act + 4) >>> 0, 0], flags: rd32(act + 8) >>> 0, restorer: rd32(act + 12) >>> 0 };
        if (lx.sigHandlers[sig] === 1 || (lx.sigHandlers[sig] === 0 && DEFAULT_IGNORE.has(sig))) lx.sigPend.delete(sig);
        shareHandler(sig);
      }
      return 0;
    },
    48: (sig, h) => {                                                      // signal: one-shot and not deferred, as sys_signal makes it
      if (sig < 1 || sig > 64 || sig === 9 || sig === 19) return -E.EINVAL;
      const old = lx.sigHandlers[sig] || 0;
      lx.sigHandlers[sig] = h >>> 0; lx.sigInfo[sig] = { flags: SA_RESETHAND | SA_NODEFER, mask: [0, 0], restorer: 0 };
      shareHandler(sig);
      return old;
    },
    175: (how, set, oset) => {                                             // rt_sigprocmask
      if (oset) { wr32(oset, lx.sigBlocked[0]); wr32(oset + 4, lx.sigBlocked[1]); }
      if (set) { if (how > 2) return -E.EINVAL; setMask(how, readMask(set)); }
      return 0;
    },
    126: (how, set, oset) => {                                             // sigprocmask (old): one word
      if (oset) wr32(oset, lx.sigBlocked[0]);
      if (set) { if (how > 2) return -E.EINVAL; const m = [rd32(set) >>> 0, 0]; setMask(how, how === 2 ? [m[0], lx.sigBlocked[1]] : m); }
      return 0;
    },
    186: () => 0,                                                          // sigaltstack: handlers run on the stack they find
    179: (mask) => {                                                       // rt_sigsuspend: the mask given, until a signal
      if (lx.sigSaved === null) { lx.sigSaved = lx.sigBlocked; lx.sigBlocked = unblockable(readMask(mask)); }
      return BLOCK;
    },
    72: (h0, h1, mask) => {                                                // sigsuspend (old): its mask is the third argument
      if (lx.sigSaved === null) { lx.sigSaved = lx.sigBlocked; lx.sigBlocked = unblockable([mask >>> 0, lx.sigBlocked[1]]); }
      return BLOCK;
    },
    29: () => BLOCK,                                                       // pause
    176: (set) => { let lo = 0, hi = 0; for (const s of lx.sigPend) { const b = bitOf(s); lo |= b[0]; hi |= b[1]; } wr32(set, lo >>> 0); wr32(set + 4, hi >>> 0); return 0; },   // rt_sigpending
    73: (set) => { let lo = 0; for (const s of lx.sigPend) lo |= bitOf(s)[0]; wr32(set, lo >>> 0); return 0; },   // sigpending
    119: () => { const sc = cpu.reg[4] >>> 0; sigreturn(sc, rd32(sc + 80), rd32(sc + 88), sc - 8); return undefined; },   // sigreturn
    173: () => { const f = (cpu.reg[4] - 4) >>> 0; sigreturn(f + 164, rd32(f + 252), rd32(f + 256), f); return undefined; },   // rt_sigreturn
    27: (secs) => {                                                        // alarm: what was left of the last one
      const left = lx.alarmAt === null ? 0 : Math.max(1, Math.ceil(lx.alarmAt - lx.mono()));
      lx.alarmAt = secs ? lx.mono() + secs : null; lx.alarmEvery = 0;
      return left;
    },
    104: (which, nv, ov) => {                                              // setitimer: ITIMER_REAL (SIGALRM)
      if (which !== 0) return 0;
      if (ov) { const left = lx.alarmAt === null ? 0 : Math.max(0, lx.alarmAt - lx.mono()); wr32(ov, Math.floor(lx.alarmEvery)); wr32(ov + 4, Math.round((lx.alarmEvery % 1) * 1e6)); wr32(ov + 8, Math.floor(left)); wr32(ov + 12, Math.round((left % 1) * 1e6)); }
      if (nv) { const every = rd32(nv) + rd32(nv + 4) / 1e6, first = rd32(nv + 8) + rd32(nv + 12) / 1e6; lx.alarmEvery = first ? every : 0; lx.alarmAt = first ? lx.mono() + first : null; }
      return 0;
    },
    105: (which, cv) => { const left = lx.alarmAt === null ? 0 : Math.max(0, lx.alarmAt - lx.mono()); wr32(cv, Math.floor(lx.alarmEvery)); wr32(cv + 4, Math.round((lx.alarmEvery % 1) * 1e6)); wr32(cv + 8, Math.floor(left)); wr32(cv + 12, Math.round((left % 1) * 1e6)); return 0; },   // getitimer
    // ipc (117): System V shared memory, the MIT-SHM X extension's — id's X DOOM puts its picture in a
    // segment and the X server attaches the same one. A segment is physical frames of its own; each
    // shmat maps them into the process (as /dev/mem's pages: shared, never freed by an exit or a fork).
    // shmat's i386 form: ipc(SHMAT, id, flags, &raddr, addr), the address written to raddr.
    117: (call, first, second, third, ptr) => {
      call &= 0xffff;
      if (call === 23) {                                                   // SHMGET key size flags
        const key = first | 0, size = second, flags = third;
        if (key !== 0) for (const [id, sg] of lx.shm) if (sg.key === key && !sg.rmid) return (flags & 0o3000) === 0o3000 ? -E.EEXIST : id;
        if (key !== 0 && !(flags & 0o1000)) return -E.ENOENT;               // no IPC_CREAT
        if (!size) return -E.EINVAL;
        const id = lx.shmNext++, frames = [];
        for (let i = 0; i < Math.ceil(size / PAGE); i++) frames.push(allocFrame());
        lx.shm.set(id, { key, size, frames, rmid: false, mode: flags & 0o777 });
        return id;
      }
      if (call === 21) {                                                   // SHMAT id flags &raddr addr
        const sg = lx.shm.get(first); if (!sg) return -E.EINVAL;
        const len = sg.frames.length * PAGE, at = ptr ? (ptr & ~0xfff) >>> 0 : takeRange(len);
        if (!at) return -E.ENOMEM;
        unmapRange(at, at + len);
        sg.frames.forEach((fr, i) => { const vpn = (at >>> 12) + i; lx.pages.set(vpn, { frame: fr, write: !(second & 0o10000), phys: true, shm: first }); setPte(vpn, fr, !(second & 0o10000)); });
        cpu.setCR3(cpu.cr3);
        wr32(third, at); return 0;
      }
      if (call === 22) {                                                   // SHMDT addr
        let vpn = ptr >>> 12; const pg = lx.pages.get(vpn); if (!pg || pg.shm === undefined) return -E.EINVAL;
        const id = pg.shm; let end = vpn; while (lx.pages.get(end) && lx.pages.get(end).shm === id) end++;
        unmapRange(vpn * PAGE, end * PAGE); return 0;
      }
      if (call === 24) {                                                   // SHMCTL id cmd buf
        const sg = lx.shm.get(first); if (!sg) return -E.EINVAL;
        const cmd = second & 0xff;
        if (cmd === 0) { sg.rmid = true; return 0; }                        // IPC_RMID: gone when the last detaches (frames kept)
        if (cmd === 2 && ptr) {                                             // IPC_STAT, libc5's shmid_ds: ipc_perm (mode at 12), segsz at 16, nattch at 36
          for (let i = 0; i < 48; i += 4) wr32(ptr + i, 0);
          wr32(ptr, sg.key); wr8(ptr + 12, sg.mode & 0xff); wr8(ptr + 13, sg.mode >> 8); wr32(ptr + 16, sg.size); wr8(ptr + 36, 1);
          return 0;
        }
        return 0;
      }
      if (call === 1) return semop(first, ptr, second, null);              // SEMOP id nsops - sops
      if (call === 4) { const at = cpu.reg[5] >>> 0; return semop(first, ptr, second, at ? rd32(at) + rd32(at + 4) / 1e9 : null); }   // SEMTIMEDOP: the timeout's address in ebp
      if (call === 2) return semget(first | 0, second, third);
      if (call === 3) return semctl(first, second, third & 0xff, ptr ? rd32(ptr) : 0);   // SEMCTL id num cmd &arg
      return -E.ENOSYS;                                                    // message queues: not here
    },
    37: (pid, sig) => {                                                    // kill: a process, a group (0: ours, -g: g), or -1 every other
      if (sig < 0 || sig > 64) return -E.EINVAL;
      pid |= 0;
      if (pid <= 0) {
        // xterm ends with kill(-<its shell's group>, SIGHUP): sent to everyone, it took the X server too.
        const g = pid === 0 ? lx.pgid : -pid, all = pid === -1;
        const targets = lx.procs.filter((q) => (all ? q.pid !== 1 : (q.pgid ?? q.pid) === g));
        const me = all ? false : lx.pgid === g;
        if (!targets.length && !me && !all) return -3;                      // ESRCH: no such group
        if (sig) { for (const q of targets) post(q, sig); if (me) post(lx, sig); }
        return 0;
      }
      if (pid === lx.pid) return raise(sig);
      const q = lx.procs.find((x) => x.pid === pid);
      if (!q) return -3;                                                   // ESRCH
      if (sig) post(q, sig);
      return 0;
    },
    238: (tid, sig) => tkill(tid, sig),
    270: (tgid, tid, sig) => (tgid === (lx.tgid ?? lx.pid) ? tkill(tid, sig) : -3),   // tgkill: ESRCH, not a thread of that process
    199: () => lx.cred.ruid, 200: () => lx.cred.rgid, 201: () => lx.cred.euid, 202: () => lx.cred.egid,   // get[e]uid32, get[e]gid32
    // Setting identities (lx.cred): root as it pleases, another process among its own ids, EPERM else.
    // xterm drops its privileges with setreuid/setregid before it runs the shell.
    70: (r, e) => setre('u', id16(r), id16(e)), 71: (r, e) => setre('g', id16(r), id16(e)),   // setreuid setregid (16-bit)
    203: (r, e) => setre('u', id32(r), id32(e)), 204: (r, e) => setre('g', id32(r), id32(e)),
    164: (r, e, sv) => setres('u', id16(r), id16(e), id16(sv)), 170: (r, e, sv) => setres('g', id16(r), id16(e), id16(sv)),   // setresuid setresgid
    208: (r, e, sv) => setres('u', id32(r), id32(e), id32(sv)), 210: (r, e, sv) => setres('g', id32(r), id32(e), id32(sv)),
    165: (a, b, c) => getres('u', a, b, c, 2), 171: (a, b, c) => getres('g', a, b, c, 2),   // getresuid getresgid (16-bit)
    209: (a, b, c) => getres('u', a, b, c, 4), 211: (a, b, c) => getres('g', a, b, c, 4),
    80: (n, list) => groupsOut(n, list, 2), 205: (n, list) => groupsOut(n, list, 4),   // getgroups (16 and 32 bits)
    81: (n, list) => groupsIn(n, list, 2), 206: (n, list) => groupsIn(n, list, 4),     // setgroups: root only
    138: () => lx.cred.euid, 139: () => lx.cred.egid, 215: () => lx.cred.euid, 216: () => lx.cred.egid,   // setfsuid setfsgid: the old one (the fs ids follow the effective ones)
    16: () => 0, 182: () => 0, 95: () => 0, 198: () => 0, 207: () => 0, 212: () => 0,   // lchown chown fchown (and 32)
    60: (m) => { const old = lx.umask; lx.umask = m & 0o777; return old; },  // umask
    // ugetrlimit, prlimit64: the stack 8 MiB; descriptors 1024, 524288 at most, as Linux gives them (Mono sizes its handle table by them, and rounded infinity to none); the rest without limit.
    191: (res, rl) => { const [soft, hard] = rlimit(res); wr32(rl, soft); wr32(rl + 4, hard); return 0; },
    340: (pid, res, nw, old) => { if (old) rlimit(res).forEach((v, i) => { wr32(old + 8 * i, v); wr32(old + 8 * i + 4, v === 0xffffffff ? v : 0); }); return 0; },
    355: (buf, n) => { for (let i = 0; i < n; i++) wr8(buf + i, (lx.rng = (Math.imul(lx.rng || 12345, 1103515245) + 12345) >>> 0) >>> 24); return n; },   // getrandom: seeded, so runs repeat
    13: (tloc) => { const t = Math.floor(lx.now()); if (tloc) wr32(tloc, t); return t; },   // time
    78: (tv) => { const t = lx.now(); if (tv) putTime(tv, Math.floor(t), t - Math.floor(t), 1e6, false); return 0; },   // gettimeofday
    265: (id, ts) => clock(id, ts, false),                                 // clock_gettime
    403: (id, ts) => clock(id, ts, true),                                  // clock_gettime64
    266: (id, ts) => { if (ts) putTime(ts, 0, 1e-9, 1e9, false); return 0; },   // clock_getres
    162: (req, rem) => sleepFor(req ? rd32(req) + rd32(req + 4) / 1e9 : 0, rem, 4),   // nanosleep: the others run meanwhile
    // clock_nanosleep, clock_nanosleep_time64: nanosleep on a clock, to a time (TIMER_ABSTIME, 1) or for one.
    // musl's sleep and nanosleep call them (BusyBox's sleep returned at once while they were missing).
    267: (id, flags, req, rem) => sleepFor(until(id, flags, req ? rd32(req) + rd32(req + 4) / 1e9 : 0), flags & 1 ? 0 : rem, 4),
    407: (id, flags, req, rem) => sleepFor(until(id, flags, req ? rd32(req) + rd32(req + 4) * 4294967296 + rd32(req + 8) / 1e9 : 0), flags & 1 ? 0 : rem, 8),
    43: (buf) => {                                                         // times: all of it user time, in 100 Hz ticks
      const ticks = Math.floor(lx.mono() * 100);
      if (buf) { wr32(buf, ticks); wr32(buf + 4, 0); wr32(buf + 8, 0); wr32(buf + 12, 0); }
      return ticks;
    },
    // Extended attributes (getxattr, lgetxattr, fgetxattr, listxattr...): none here, as on a file
    // system without ACLs — ENODATA to a get, an empty list. ls -l asks for each file it lists.
    229: () => -E.ENODATA, 230: () => -E.ENODATA, 231: () => -E.ENODATA,
    232: () => 0, 233: () => 0, 234: () => 0,
    // ---- libc 4 / a.out era ----
    24: () => lx.cred.ruid & 0xffff, 49: () => lx.cred.euid & 0xffff, 47: () => lx.cred.rgid & 0xffff, 50: () => lx.cred.egid & 0xffff,   // get[e]uid, get[e]gid (16-bit)
    23: (v) => setid('u', v & 0xffff), 46: (v) => setid('g', v & 0xffff), 213: (v) => setid('u', v >>> 0), 214: (v) => setid('g', v >>> 0),   // setuid, setgid
    101: (from, num, on) => {                                              // ioperm: the ports are the emulated card's
      if (from + num > 0x10000) return -E.EINVAL;
      lx.ioKept = null;
      for (let port = from; port < from + num; port++) {
        const a = TSS_BASE + IOMAP + (port >>> 3);
        mem.u8[a] = on ? mem.u8[a] & ~(1 << (port & 7)) : mem.u8[a] | (1 << (port & 7));
      }
      return 0;
    },
    110: (level) => { cpu.flags = (cpu.flags & ~0x3000) | ((level & 3) << 12); return 0; },   // iopl
    106: (path, buf) => oldStat(resolve(rdStr(path)), buf),                // stat (struct stat, not stat64)
    107: (path, buf) => oldStat(resolve(rdStr(path), lx.cwd, false), buf),  // lstat
    108: (fd, buf) => { const f = fdOf(fd); return f.path ? oldStat(f.path, buf) : putOldStat(buf, f, 'pipe:' + fd); },   // fstat
    42: (ptr) => pipe(ptr),                                                // pipe
    331: (ptr, flags) => pipe(ptr, flags),                                 // pipe2
    2: () => { const p = lx.pid, r = fork(); if (r >= 0) lx.forkedBy = p; return r; },                                                       // fork
    190: () => fork(),                                                     // vfork: a fork here
    120: (flags, sp, ptid, tls, ctid) => ((flags & 0x10100) === 0x100 && !(flags & 0x4000)) || (flags & 0x10000) ? cloneThread(flags, sp, ptid, tls, ctid) : cloneProcess(flags, sp, ctid),   // clone: a thread, or a process
    [VFORK_WAIT]: () => vforkWait(),
    240: (uaddr, op, val, timeout, uaddr2, val3) => futex(uaddr, op, val, timeout, uaddr2, val3),   // futex
    422: (uaddr, op, val, timeout, uaddr2, val3) => futex(uaddr, op, val, timeout, uaddr2, val3),   // futex_time64 (the same: the seconds' low word)
    11: (path, argv, envp) => execed(execve(rdStr(path), strings(argv), strings(envp))),   // execve
    // execveat: a path from dirfd, or (AT_EMPTY_PATH, 1000h) the file dirfd is -- vondehi, the 4k intros' packer,
    // runs what it decompressed into a memfd so.
    358: (dirfd, path, argv, envp, flags) => {
      const s = rdStr(path);
      if (s === '' && (flags & 0x1000)) { const f = fdOf(dirfd); return f.node && !f.node.dir ? execed(execve(f.path, strings(argv), strings(envp), f.node)) : -E.EACCES; }
      return execed(execve(s.startsWith('/') ? s : atBase(dirfd) + '/' + s, strings(argv), strings(envp)));
    },
    // memfd_create: a file in no directory, read and written by its descriptor (MFD_CLOEXEC 1).
    356: (name, flags) => newFd({ node: { data: new Uint8Array(0), size: 0, mtime: lx.now(), mode: 0o777 }, path: `/memfd:${rdStr(name)} (deleted)`, pos: 0, flags: 2 }, 0, (flags & 1) !== 0),
    // wait4: its rusage (struct rusage, 72 bytes) zeroed -- MIRAGE counts no process's own CPU time; left
    // as it was, BusyBox's `time` printed the stack's leftovers as hours of user time. getrusage the same.
    114: (pid, st, opt, ru) => { const r = wait(pid | 0, st, opt); if (ru && typeof r === 'number' && r > 0) wrBytes(ru, new Uint8Array(72)); return r; },
    77: (who, ru) => { if (ru) wrBytes(ru, new Uint8Array(72)); return 0; },   // getrusage
    7: (pid, st, opt) => wait(pid | 0, st, opt),                           // waitpid
    57: (pid, pg) => {                                                     // setpgid: ourselves or a child, into a group
      pid = (pid | 0) || lx.pid; pg = (pg | 0) || pid;
      if (pid === lx.pid) { lx.pgid = pg; return 0; }
      const q = lx.procs.find((x) => x.pid === pid && x.ppid === lx.pid);
      if (!q) return -3;
      q.pgid = pg; return 0;
    },
    65: () => lx.pgid,                                                      // getpgrp
    132: (pid) => { pid |= 0; if (!pid || pid === lx.pid) return lx.pgid; const q = lx.procs.find((x) => x.pid === pid); return q ? (q.pgid ?? q.pid) : -3; },   // getpgid
    66: () => { lx.sid = lx.pgid = lx.pid; lx.ctty = undefined; return lx.pid; },   // setsid: a session and a group of its own, no terminal
    147: (pid) => { pid |= 0; if (!pid || pid === lx.pid) return lx.sid; const q = lx.procs.find((x) => x.pid === pid); return q ? (q.sid ?? 1) : -3; },   // getsid
    // select: a descriptor with input waiting is ready to read, every one is ready to write; with
    // nothing ready it returns at once (there is no other process to wait for).
    142: (n, inp, outp, exp, tv) => select(n, inp, outp, exp, tv),         // _newselect
    168: (pfds, n, timeout) => poll(pfds, n, timeout | 0),                 // poll
    309: (pfds, n, ts) => poll(pfds, n, ts ? (rd32(ts) * 1000 + Math.floor(rd32(ts + 4) / 1e6)) : -1),   // ppoll
    102: (call, args) => { const fn = NETCALL[call]; if (!fn) return -E.EINVAL; return fn([0, 1, 2, 3, 4, 5].map((i) => rd32(args + i * 4))); },   // socketcall
    359: (a, b, c) => NET.socket(a, b, c), 360: (a, b, c, d) => NET.socketpair(a, b, c, d), 361: (a, b, c) => NET.bind(a, b, c),
    362: (a, b, c) => NET.connect(a, b, c), 363: (a, b) => NET.listen(a, b), 364: (a, b, c, d) => NET.accept(a, b, c, d),
    365: (a, b, c, d, e) => NET.getsockopt(a, b, c, d, e), 366: () => 0, 367: (a, b, c) => NET.getsockname(a, b, c),
    368: (a, b, c) => NET.getpeername(a, b, c), 369: (...a) => NETCALL[11](a), 371: (...a) => NETCALL[12](a),
    370: (fd, msg) => sendMsg(fd, msg),
    345: (fd, vec, n) => {                                                 // sendmmsg (glibc's resolver: the A and the AAAA query at once)
      let k = 0;
      for (; k < n; k++) { const r = sendMsg(fd, vec + 32 * k); if (r === BLOCK || r < 0) return k || r; wr32(vec + 32 * k + 28, r); }
      return k;
    },
    372: (fd, msg, flags) => NETCALL[17]([fd, msg, flags]),
    373: (a, b) => NET.shutdown(a, b),
    308: (n, inp, outp, exp, ts) => select(n, inp, outp, exp, ts, true),   // pselect6 (readline waits for keys with it): a timespec
    439: (dirfd, path, how) => accessOf(resolve(rdStr(path), atBase(dirfd)), how),   // faccessat2
    // chmod, fchmod, fchmodat: the mode is kept (stat reports it; a.out and ELF run whatever it says).
    15: (path, mode) => { const p = resolve(rdStr(path)), n = p && getNode(p); if (!n) return -E.ENOENT; n.mode = mode & 0o7777; tell(p, IN.ATTRIB, !!n.dir); return 0; },
    // A file's times (touch): utimensat and its 64-bit form, utimes, futimesat, utime. Both are kept
    // (the access time is the modification time's until then); a null times pointer, or UTIME_NOW, is now; UTIME_OMIT
    // leaves one. musl's touch calls utimensat first, and stopped at ENOSYS without creating the file.
    320: (dirfd, path, ts, flags) => utimeAt(dirfd, path, flags, ts ? [rd32(ts), rd32(ts + 4), rd32(ts + 8), rd32(ts + 12)] : null),   // utimensat
    412: (dirfd, path, ts, flags) => utimeAt(dirfd, path, flags, ts ? [(rd32(ts) >>> 0) + rd32(ts + 4) * 4294967296, rd32(ts + 8), (rd32(ts + 16) >>> 0) + rd32(ts + 20) * 4294967296, rd32(ts + 24)] : null),   // utimensat_time64
    271: (path, tv) => utimeAt(-100, path, 0, tv ? [rd32(tv), rd32(tv + 4) * 1000, rd32(tv + 8), rd32(tv + 12) * 1000] : null),   // utimes
    299: (dirfd, path, tv) => utimeAt(dirfd, path, 0, tv ? [rd32(tv), rd32(tv + 4) * 1000, rd32(tv + 8), rd32(tv + 12) * 1000] : null),   // futimesat
    30: (path, buf) => utimeAt(-100, path, 0, buf ? [rd32(buf), 0, rd32(buf + 4), 0] : null),   // utime
    94: (fd, mode) => { const f = fdOf(fd); if (f.node) f.node.mode = mode & 0o7777; return 0; },
    306: (dirfd, path, mode) => { const p = resolve(rdStr(path), atBase(dirfd)), n = p && getNode(p); if (!n) return -E.ENOENT; n.mode = mode & 0o7777; tell(p, IN.ATTRIB, !!n.dir); return 0; },
    82: (args) => select(rd32(args), rd32(args + 4), rd32(args + 8), rd32(args + 12), rd32(args + 16)),   // select (old: its arguments in a struct)
    // sysinfo: the time since start, the memory in KiB units (mem_unit 1024), no swap. busybox's free
    // and uptime read it; without it they printed what was on their stack.
    116: (buf) => {
      const { total, free } = lx.memKiB();
      for (let i = 0; i < 64; i++) wr8(buf + i, 0);
      wr32(buf, Math.floor(lx.mono())); wr32(buf + 16, total); wr32(buf + 20, free);
      wr8(buf + 40, lx.procs.length + 1); wr32(buf + 52, 1024);
      return 0;
    },
    122: (buf) => {                                                        // uname: as the oracle's i386 kernel says
      const f = ['Linux', 'mirage', '2.6.32', '#1', 'i686', '(none)'];
      for (let i = 0; i < 6; i++) { const b = new TextEncoder().encode(f[i]); wrBytes(buf + i * 65, b); wr8(buf + i * 65 + b.length, 0); }
      return 0;
    },
  };
  lx.SYS = SYS;                    // the i386 calls by number: src/cpu64/linux64.js translates x86-64's onto them
  // ioperm(2) for the whole process: the bitmap of each of its other threads too (a Windows driver's request,
  // src/win32/ioperm.js -- a thread's bitmap is its own, kept as it is put aside).
  lx.ioperm = (from, num, on) => {
    const r = SYS[101](from, num, on);
    if (r === 0) for (const q of lx.procs) if (q.vm === lx.vm && q.io) q.io = (lx.ioKept ||= mem.u8.slice(TSS_BASE + IOMAP, TSS_BASE + TSS_LIMIT + 1));
    return r;
  };

  // A call that waits with a timeout (nanosleep, select, poll) runs again until what it waits for
  // comes or its deadline passes: `lx.wake`, the process's own (kept when it is put aside), set on
  // its first try and cleared when the call returns. While a process waits the others run; when
  // every one waits, the time goes to the first deadline — at once on the guest's clock (headless:
  // the run stays deterministic), in real time on the wall clock (the page gives its time back).
  // `lx.hz` (an image's machine.hz) gives timeouts a 1997 kernel's granularity: Linux 2.0 counted
  // them in clock ticks (HZ 100: 10 ms) — select and poll round the time up to whole ticks and add
  // one (fs/select.c: ROUND_UP(usec, 1000000/HZ) ... timeout += jiffies + 1), nanosleep adds one when
  // the time is not zero (kernel/sched.c) — and a sleeper wakes on a tick. Programs of the time leaned
  // on it: XBoing paces its frames with selects of some 35 microseconds, which slept 10 to 20 ms
  // then; to the microsecond its game ran several times too fast. 0, a modern kernel: as asked.
  lx.wake = null; lx.hz = 0;
  /** A sleep of `secs` (nanosleep, clock_nanosleep): BLOCK until it is over, then 0, its remainder (`rem`, timespecs of `word`-byte fields) 0. */
  const sleepFor = (secs, rem, word) => {
    if (secs > 0 && !expired(secs)) return BLOCK;
    if (rem) for (let i = 0; i < 2 * word; i += 4) wr32(rem + i, 0);
    if (secs <= 0) lx.yieldAfter = true;                                 // once its 0 is returned
    return 0;
  };
  /** A sleep a signal ends (nanosleep, clock_nanosleep): what was left of it, where its caller asks for it. */
  const leftOver = lx.leftOver = (n, a, b, c, d) => {
    const rem = n === 162 ? b : (n === 267 || n === 407) && !(b & 1) ? d : 0;
    if (!rem || lx.wake === null) return;
    const left = Math.max(0, lx.wake - lx.mono()), s = Math.floor(left);
    wr32(rem, s); if (n === 407) wr32(rem + 4, 0);
    wr32(rem + (n === 407 ? 8 : 4), Math.floor((left - s) * 1e9)); if (n === 407) wr32(rem + 12, 0);
  };
  /** clock_nanosleep's length: `t` itself, or with TIMER_ABSTIME what is left to `t` on clock `id` (0 CLOCK_REALTIME). */
  const until = (id, flags, t) => (flags & 1 ? t - (id === 0 ? lx.now() : lx.mono()) : t);
  const expired = (secs) => {
    const now = lx.mono();
    if (lx.wake === null) lx.wake = lx.hz ? (Math.floor(now * lx.hz) + Math.ceil(secs * lx.hz - 1e-9) + 1) / lx.hz : now + secs;
    return now >= lx.wake;
  };
  const firstWake = () => {                                              // the first deadline: a wait's or an alarm's
    let w = Math.min(lx.wake === null ? Infinity : lx.wake, lx.alarmAt === null ? Infinity : lx.alarmAt);
    for (const q of lx.procs) for (const t of [q.waitOn ? q.waitOn.until : q.wake, q.alarmAt]) if (t !== null && t !== undefined && t < w) w = t;
    for (const m of [lx.ptimers, ...lx.procs.map((q) => q.ptimers)]) if (m) for (const t of m.values()) if (t.next && t.next < w) w = t.next;   // POSIX timers
    return w;
  };
  /*
   * Everyone waits and the host's network may have something to come: the machine awaits it, a key, or the first
   * deadline (50 ms at most), the time it took being the guest's too -- a program's timeout is on what the network
   * takes. null when nothing is expected of the host.
   */
  lx.netWait = (charge = (n) => { cpu.cycles += n; }) => {
    if (!lx.net) return null;
    sweepFar(); if (!lx.net.busy()) return null;
    const due = firstWake(), t0 = performance.now(); let timer;
    return Promise.race([lx.net.next(), new Promise((r) => { lx.poke = r; }), new Promise((r) => { timer = setTimeout(r, Math.max(0, Math.min(50, (due - lx.mono()) * 1000))); })])
      .finally(() => { clearTimeout(timer); lx.poke = null; if (!lx.realTime) charge(Math.ceil((performance.now() - t0) / 1000 * (machine.cyclesPerSecond || 1e8))); });
  };
  lx.firstWake = firstWake;                                            // the page: when to run the machine again
  // The identity calls' rules (kernel/sys.c): -1 leaves an id as it is; a process that is not root may
  // set an id only to one of its real, effective or saved ones; the saved one follows a new effective
  // one when the real one is set (setreuid). `k` is 'u' or 'g'.
  const id16 = (v) => ((v & 0xffff) === 0xffff ? -1 : v & 0xffff), id32 = (v) => ((v >>> 0) === 0xffffffff ? -1 : v >>> 0);
  const own = (k, v) => { const c = lx.cred; return v === c[`r${k}id`] || v === c[`e${k}id`] || v === c[`s${k}id`]; };
  const setid = (k, v) => {
    const c = lx.cred;
    if (c.euid === 0) { c[`r${k}id`] = c[`e${k}id`] = c[`s${k}id`] = v; return 0; }
    if (v === c[`r${k}id`] || v === c[`s${k}id`]) { c[`e${k}id`] = v; return 0; }
    return -E.EPERM;
  };
  const setre = (k, r, e) => {
    const c = lx.cred, root = c.euid === 0, oldR = c[`r${k}id`];
    if (!root && ((r !== -1 && r !== c[`r${k}id`] && r !== c[`e${k}id`]) || (e !== -1 && !own(k, e)))) return -E.EPERM;
    if (r !== -1) c[`r${k}id`] = r;
    if (e !== -1) c[`e${k}id`] = e;
    if (r !== -1 || (e !== -1 && e !== oldR)) c[`s${k}id`] = c[`e${k}id`];
    return 0;
  };
  const setres = (k, r, e, sv) => {
    const c = lx.cred;
    if (c.euid !== 0 && [r, e, sv].some((v) => v !== -1 && !own(k, v))) return -E.EPERM;
    if (r !== -1) c[`r${k}id`] = r; if (e !== -1) c[`e${k}id`] = e; if (sv !== -1) c[`s${k}id`] = sv;
    return 0;
  };
  const getres = (k, a, b, d, size) => {
    const c = lx.cred, put = size === 2 ? (p, v) => { wr8(p, v & 255); wr8(p + 1, (v >>> 8) & 255); } : wr32;
    put(a, c[`r${k}id`]); put(b, c[`e${k}id`]); put(d, c[`s${k}id`]); return 0;
  };
  const groupsOut = (n, list, size) => {
    const g = lx.cred.groups;
    if (n === 0) return g.length;
    if (n < g.length) return -E.EINVAL;
    g.forEach((v, i) => { if (size === 2) { wr8(list + 2 * i, v & 255); wr8(list + 2 * i + 1, (v >>> 8) & 255); } else wr32(list + 4 * i, v); });
    return g.length;
  };
  const groupsIn = (n, list, size) => {
    if (lx.cred.euid !== 0) return -E.EPERM;
    lx.cred.groups = Array.from({ length: n }, (_, i) => (size === 2 ? rd8(list + 2 * i) | (rd8(list + 2 * i + 1) << 8) : rd32(list + 4 * i)));
    return 0;
  };
  /**
   * Run as `spec` -- a Docker image's User: "name", "uid", "name:group", "uid:gid" -- resolved in the
   * tree's /etc/passwd and /etc/group as docker run resolves it: a name's uid, primary group and home; a
   * number with no entry, group 0 and home /; the supplementary groups that list the user's name.
   * Returns { name, home, uid, gid } for the caller's USER, LOGNAME and HOME.
   */
  lx.runAs = (spec) => {
    const text = (p) => { const b = lx.readFile(p); return b ? new TextDecoder().decode(b) : ''; };
    const rows = (p) => text(p).split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(':'));
    const [u, g] = String(spec).split(':'), pw = rows('/etc/passwd'), gr = rows('/etc/group');
    const ent = /^\d+$/.test(u) ? pw.find((r) => r[2] === u) : pw.find((r) => r[0] === u);
    if (!ent && !/^\d+$/.test(u)) throw new Error(`mirage-linux: no user "${u}" in /etc/passwd`);
    const uid = ent ? +ent[2] : +u, name = ent ? ent[0] : u, home = ent ? ent[5] || '/' : '/';
    let gid = ent ? +ent[3] : 0;
    if (g !== undefined && g !== '') {
      const ge = /^\d+$/.test(g) ? null : gr.find((r) => r[0] === g);
      if (!/^\d+$/.test(g) && !ge) throw new Error(`mirage-linux: no group "${g}" in /etc/group`);
      gid = ge ? +ge[2] : +g;
    }
    const groups = [...new Set([gid, ...gr.filter((r) => (r[3] || '').split(',').includes(name)).map((r) => +r[2])])];
    lx.cred = { ruid: uid, euid: uid, suid: uid, rgid: gid, egid: gid, sgid: gid, groups };
    lx.user = name;
    return { name, home, uid, gid };
  };
  lx.syscall = () => {
    const r = cpu.reg, n = r[0] >>> 0, sw = lx.switches;
    lx.waitOn = null;
    checkAlarm(); checkTimers();
    // Numbers from 48000000h are no system call: a library made in JavaScript (src/hle) traps here with
    // its function's id, its arguments on the caller's stack. lx.hle answers as a system call does —
    // a value for EAX, BLOCK to wait.
    const hle = n >= 0x48000000 && lx.hle, fn = hle || (n === WASM_TRAP && lx.wasm ? lx.wasm : SYS[n]);
    let ret;
    if (!fn) { lx.unimplemented.set(n, (lx.unimplemented.get(n) || 0) + 1); ret = -E.ENOSYS; }
    else {
      try { ret = hle ? lx.hle(n - 0x48000000) : fn(r[3] >>> 0, r[1] >>> 0, r[2] >>> 0, r[6] >>> 0, r[7] >>> 0, r[5] >>> 0); }
      catch (e) { if (typeof e === 'number') ret = -e; else throw e; }
    }
    // The call ended this process (exit, a signal's default) and another runs now: what follows is
    // the caller's, not the new one's — its EAX, its signals. (Writing them there gave a shell waiting
    // in sigsuspend its SIGCHLD with its own int 80h to run again, so it waited for ever.)
    // ...and a call that switched did not wait (an exit): what it changed may end another's wait — a
    // shell's wait4 for the child that just exited. Counted as one more wait, the next one to block
    // believed everyone waited and took the clock to X's 600-second screen saver.
    if (ret === PAUSE) { cpu.eip = (cpu.eip - 2) >>> 0; cpu.tbudget = 0; return; }   // the slice ends here, nobody switched
    if (lx.switches !== sw || lx.done) { lx.blockRun = 0; return; }
    if (ret === BLOCK) {                                                 // int 80h again: on its next turn, or when input comes
      cpu.eip = (cpu.eip - 2) >>> 0;
      if (takeSignals(n)) { lx.waitOn = null; lx.blockRun = 0; return; }   // a signal: the wait is over (or runs again after it)
      if (lx.hostWait) { machine.pending = lx.hostWait; lx.hostWait = null; lx.blockRun = 0; cpu.tbudget = 0; return; }   // the host's fetch: awaited, the clock still
      if (lx.procs.length && ++lx.blockRun <= lx.procs.length && yieldTo()) return;
      lx.blockRun = 0;                                                   // every process waits
      if (lx.nodeAsks()) { if (lx.procs.length) yieldTo(); return; }     // ...but a node's call is to be served
      const busy = lx.nodesBusy();
      if (busy) { machine.pending = busy; cpu.tbudget = 0; return; }       // ...but a node runs its JavaScript
      const net = lx.netWait();
      if (net) { machine.pending = net; cpu.tbudget = 0; return; }
      const w = firstWake();
      if (w !== Infinity && !lx.realTime) {                              // a deadline: the guest's clock goes to it
        const cps = machine.cyclesPerSecond || 1e8, at = Math.ceil(w * cps);
        // ...and the slice ends: whoever runs the machine sees the time go by (a run's end, a screenshot
        // due, the page's frame). Within one slice, an intro paced at sixty frames a second on its swap
        // played its whole three minutes before tools/linux/run.mjs looked at the clock.
        if (cpu.cycles < at) { lx.idle += at - cpu.cycles; lx.ranAt += at - cpu.cycles; cpu.cycles = at; cpu.tbudget = 0; }   // nobody's time: /proc's idle
        return;
      }
      machine.blocked = true; return;                                    // input, or the wall clock: give the time back
    }
    lx.blockRun = 0; lx.wake = null;
    if (!lx.done && ret !== undefined) r[0] = ret | 0;
    if (!lx.done && lx.sigPend.size) takeSignals();
    if (lx.yieldAfter) { lx.yieldAfter = false; if (lx.procs.length && !lx.done) { yieldTo(); return; } }
    if (lx.forkedBy !== null) { lx.runParent(); return; }
    if (lx.procs.length && !lx.done && cpu.cycles - lx.sliceStart > QUANTUM()) yieldTo();
  };

  return lx;
}
