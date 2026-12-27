// kernel32.js — kernel32.dll of src/win32/api.js: memory, files, processes and threads, waits, time, strings.
import { ansi, reAlloc } from './common.js';

// A part of win32Apis (src/win32/api.js): its code as it was there, the names it reads from the parts before it
// (and after it, bound once they exist) taken from `shared`, the ones others read put back in it.
export function kernel32Part(shared) {
  const { ms, st, setError, wide, diskFile, openHandle, sysDll, relPath, diskDir, baseName, wideRead, ctype1, lcmap, compare } = shared;
  let send, seh;
  shared.late.push(() => ({ send, seh } = shared));   // defined by a later part
  // VirtualAlloc's regions, above the heap's segments (10000000h to 30000000h, src/win32/index.js): they
  // began at 10000000h, inside the heap, and WinQuake's 16 MiB from HeapAlloc fell on the 4 MiB its C
  // runtime had reserved there -- "Z_CheckHeap: next block doesn't have proper back link".
  // A region released (VirtualFree, MEM_RELEASE) is handed out again, first fit: StarCraft allocates and
  // frees 64 KiB twelve thousand times by its first mission, and regions never reused climbed past
  // 50000000h, where its DLLs are -- storm.dll's code read as zeros under the fresh pages.
  // Their end is a bound: a program that holds more (Daggerfall Unity loading its world: 508 MiB) goes on above
  // 2 GiB, past the heap's part of it, if it takes such addresses, and is refused memory if not. Climbing on into
  // the DLLs, a texture was written over UnityPlayer's code.
  let vaNext = 0x30000000, vaEnd = 0x4f000000;
  const flushView = (x, p, v) => { if (v.write && v.f.bytes) { const n = Math.min(v.size, v.f.size - v.lo); if (n > 0) v.f.bytes.set(x.bytes(p, n), v.lo); } };
  const globals = new Set();                                          // GlobalAlloc's and LocalAlloc's blocks
  const globalAlloc = (x, flags, n) => { const p = x.win.heapAlloc(n); if (flags & 0x40) x.write(p, new Uint8Array(n)); globals.add(p); return p; };
  const globalFree = (x, p) => { if (globals.delete(p >>> 0)) x.win.heapFree(p >>> 0); return 0; };
  // Without GMEM_MODIFY (80h: its attributes alone, its size kept).
  const globalReAlloc = (x, p, n, flags) => { if (flags & 0x80) return p; const q = reAlloc(x, p, n, flags & 0x40); if (globals.delete(p >>> 0) || !p) globals.add(q); return q; };
  const vaRegions = new Map(), vaFree = [];                          // base -> size; [base, size], by base
  /*
   * A wait's time-out: WAIT_TIMEOUT (102h) once `ms` have passed since the wait began, a millisecond at a
   * time otherwise (the call is made again until then), INFINITE (FFFFFFFFh) never. The deadline is the
   * waiting thread's, as Sleep's: an event nobody sets was waited on for ever -- GameMaker 8 paces its frames
   * by waiting on one with the rest of the frame's time, and froze when the machine ran slower than that.
   */
  const waits = new Map();                                            // thread -> deadline (guest seconds)
  const done = (x) => { waits.delete(x.lx.pid); };
  const timedWait = (x, ms) => {
    if (ms === 0) return 0x102;
    const now = x.lx.mono();
    if (ms !== 0xffffffff) {
      let end = waits.get(x.lx.pid); if (end === undefined) waits.set(x.lx.pid, end = now + ms / 1000);
      if (now >= end) { done(x); return 0x102; }
      return x.waitUntil(Math.min(now + 0.001, end));
    }
    return x.waitUntil(now + 0.001);
  };
  // A wait on objects that goes on says so (lx.waitOn): its thread is passed over until `ready`, its deadline or an APC.
  const parked = (x, r, ready) => {
    if (r === x.lx.BLOCK) {
      const pid = x.lx.pid, until = waits.get(pid) ?? Infinity, lx = x.lx;
      lx.waitOn = () => ready() || lx.mono() >= until || !!(st.apcs && st.apcs.get(pid)?.length); lx.waitOn.until = until;
    }
    return r;
  };
  // A thread handle's thread (its id plus 2000h, GetCurrentThread's pseudo-handle the caller's), or null.
  const threadOf = (x, h) => (h === 0xfffffffe ? x.lx.pid : h > 0x2000 && h < 0x3000 ? h - 0x2000 : null);
  st.suspends = new Map();                                           // SuspendThread's counts, by thread
  // A file's position from an OVERLAPPED; what a write of `n` bytes puts in its InternalHigh.
  const at = (x, o, pOv, n) => { o.pos = x.r32(pOv + 12) * 4294967296 + (x.r32(pOv + 8) >>> 0); x.w32(pOv, 0); x.w32(pOv + 4, n); };
  const kernel32 = {
    // Crinkler's header calls it once more on the byte after its list of DLL names, and takes the NULL
    // Windows answers as the list's end: only a name that looks like one is worth a line in the log.
    // A DLL of the program's own (its disk) is mapped by the loader (src/win32/index.js); its DllMain
    // -- and those of the DLLs it brought in -- run here, DLL_PROCESS_ATTACH, before LoadLibrary returns.
    LoadLibraryA: ['p', (x, name) => {
      const s = x.str(name, 256), m = x.win.load(s);
      // Said once a name: SDL 2 asks for hid.dll at every frame, and a line each slowed the page to a crawl.
      if (!m && /^[\w.\\: -]{1,64}$/.test(s) && !(st.saidMissing ||= new Set()).has(s.toLowerCase())) { st.saidMissing.add(s.toLowerCase()); x.win.say(`LoadLibraryA("${s}"): not made here`); }
      if (!m) return 0;
      { const refs = (st.libRefs ||= new Map()); refs.set(m.base, (refs.get(m.base) || 0) + 1); }   // counted (FreeLibrary)
      // In the loader's order, each DLL after those it imports (`loaded`), as Windows runs them: Caster.dll's
      // DllMain, run before msvcr100.dll's, found its C runtime not started ("R6030 CRT not initialized").
      const inits = x.win.loaded.filter((d) => d.file && d.init && x.win.modules.get(d.name) === d);
      for (const d of inits) d.init = false;
      return inits.length ? send(x, inits.map((d) => ({ fn: d.entry, args: [d.base, 1, 0] })), () => m.base, 4) : m.base;
    }],
    // A module's loads counted: one by the loader (or its first LoadLibrary), one more each LoadLibrary;
    // FreeLibrary takes one off, and fails (ERROR_MOD_NOT_FOUND) once none is left, as on Windows when the
    // module is gone. The image itself stays mapped. Winamp's setup frees a DLL it registered with
    // "while (FreeLibrary(h))", and went round for ever.
    FreeLibrary: ['p', (x, h) => {
      if (!x.win.moduleAt(h)) { setError(x, 126); return 0; }
      const refs = (st.libRefs ||= new Map()), n = refs.has(h) ? refs.get(h) : 1;
      if (n <= 0) { setError(x, 126); return 0; }
      refs.set(h, n - 1); return 1;
    }],
    GetProcAddress: ['pp', (x, h, name) => {
      const m = x.win.moduleAt(h), what = name < 0x10000 ? name : x.str(name), r = m ? x.win.proc(m, what) : 0;
      if (!r) x.win.say(`GetProcAddress(${m ? m.name : h.toString(16)}, ${what}): none`);
      return r;
    }],
    // A name without an extension is a .dll's ("kernel32"); one ending in a point has none.
    GetModuleHandleA: ['p', (x, name) => { if (!name) return x.win.base; const n = x.str(name).toLowerCase().replace(/^.*\\/, ''), m = x.win.modules.get(n.includes('.') ? n.replace(/\.$/, '') : `${n}.dll`); return m ? m.base : 0; }],
    ExitProcess: ['u', (x, code) => { x.lx.exitProcess(code); return 0; }],
    // A thread's DLLs told first (DLL_THREAD_DETACH: x.win.threadEnding leaves the stack to a stub that makes the
    // calls and comes back here), then the end.
    ExitThread: ['u', (x, code) => { const d = x.win.threadEnding ? x.win.threadEnding(code) : null; if (d !== null) return d; if (st.threadWindowsGone) st.threadWindowsGone(x, x.lx.pid); x.lx.exitThread(code); return 0; }],
    GetTickCount: ['', (x) => ms(x)],
    // GetTickCount64: the same milliseconds, not wrapping after 49.7 days (a ULONGLONG: EDX:EAX, RAX).
    GetTickCount64: ['', (x) => { const t = ms(x); return { eax: t >>> 0, edx: Math.floor(t / 4294967296) }; }],
    // Sleep(0) gives the CPU to another thread, as Windows' does.
    Sleep: ['u', (x, n) => { if (n === 0) { x.lx.yieldAfter = true; return 0; } return x.sleep(n / 1000); }],
    QueryPerformanceFrequency: ['p', (x, p) => { x.w32(p, 3579545); x.w32(p + 4, 0); return 1; }],   // XP's ACPI PM timer
    QueryPerformanceCounter: ['p', (x, p) => { const t = Math.floor(x.lx.mono() * 3579545); x.w32(p, t >>> 0); x.w32(p + 4, Math.floor(t / 4294967296)); return 1; }],
    // At an address the program names, MEM_RESERVE (2000h) takes free address space alone: any of it held already --
    // another region, a view, a module, a stack -- is ERROR_INVALID_ADDRESS, and the program asks elsewhere. (Mono asks
    // for its next code block just after the last one, where a view of a DLL may lie: given it, it wrote over the DLL.)
    VirtualAlloc: ['puuu', (x, addr, size, type) => {
      if (addr && type & 0x2000) {
        const from = (addr & ~0xffff) >>> 0, to = Math.ceil((addr + size) / 0x1000) * 0x1000, n = Math.ceil((to - from) / 0x10000) * 0x10000;
        let held = to > 0x7fff0000 && !x.win.large || x.lx.lazy.some(([a, b]) => a < to && b > from);
        for (let p = from; !held && p < to; p += 0x1000) held = x.lx.pages.has(p / 0x1000);
        if (held) { setError(x, 487); return 0; }
        for (const r of vaFree.splice(0)) for (const [a, b] of [[r[0], Math.min(r[0] + r[1], from)], [Math.max(r[0], from + n), r[0] + r[1]]]) if (b > a) vaFree.push([a, b - a]);
        vaRegions.set(from, n); x.lx.lazy.push([from, from + n]); return from;
      }
      if (addr) { if (![...vaRegions].some(([b, n]) => addr >= b && addr < b + n)) x.lx.lazy.push([addr, addr + size]); return addr; }
      const n = Math.ceil(size / 0x10000) * 0x10000, i = vaFree.findIndex(([, m]) => m >= n);
      let p;
      if (i >= 0) { p = vaFree[i][0]; if (vaFree[i][1] === n) vaFree.splice(i, 1); else vaFree[i] = [p + n, vaFree[i][1] - n]; }
      else {
        const past = () => { for (let hit; (hit = [...vaRegions].find(([b, m]) => b < vaNext + n && b + m > vaNext));) vaNext = hit[0] + hit[1]; return vaNext + n > vaEnd; };   // a region at an address of its own
        if (past() && x.win.large && vaEnd < 0x80000000) {
          if (vaNext < vaEnd) vaFree.push([vaNext, vaEnd - vaNext]);   // for the smaller ones
          vaNext = 0xb0000000; vaEnd = 0xfff00000;
        }
        if (past()) { setError(x, 8); return 0; }                     // ERROR_NOT_ENOUGH_MEMORY
        p = vaNext; vaNext += n;
      }
      vaRegions.set(p, n); x.lx.lazy.push([p, p + n]); return p;
    }],
    // MEM_DECOMMIT (4000h): those pages' contents go; MEM_RELEASE (8000h, size 0): the whole region.
    /*
     * MEMORY_BASIC_INFORMATION for an address: committed and read-write; its allocation base the image
     * that holds it (MEM_IMAGE) or VirtualAlloc's region, else its page. Delphi finds a class's module so
     * (FindClassHInstance: the allocation base of its VMT), and that module's resources: its forms.
     */
    /*
     * A stack's page answers for the stack: its reservation the AllocationBase, the region committed
     * from that page up to its top -- what a conservative garbage collector reads to know how far up to
     * scan for pointers (Flash Player 8: BaseAddress + RegionSize). Told one page, it scanned that page,
     * freed what the frames above still held, and later read a freed page's header (Zoo Keeper, 2002).
     */
    // On x64 MEMORY_BASIC_INFORMATION is 48 bytes: BaseAddress, AllocationBase 8 bytes each, AllocationProtect at
    // 16, RegionSize (8) at 24, State, Protect, Type at 32, 36, 40.
    VirtualQuery: ['ppu', (x, a, mbi, n) => {
      const wide = x.abi.slot === 8, size = wide ? 48 : 28;
      if (n < size) return 0;
      const put = (v) => {
        if (!wide) { v.forEach((k, i) => x.w32(mbi + 4 * i, k >>> 0)); return size; }
        x.write(mbi, new Uint8Array(48));
        [[0, 0], [8, 1], [24, 3]].forEach(([o, i]) => x.abi.wr(mbi + o, v[i] >>> 0));
        [[16, 2], [32, 4], [36, 5], [40, 6]].forEach(([o, i]) => x.w32(mbi + o, v[i] >>> 0));
        return size;
      };
      const page = (a & ~0xfff) >>> 0, stack = x.win.stackHolding && x.win.stackHolding(a);
      if (stack) return put([page, stack.base, 4, stack.top - page, 0x1000, 4, 0x20000]);
      const m = x.win.moduleHolding(a), r = !m && [...vaRegions].find(([b, k]) => a >= b && a < b + k);
      /*
       * Nothing there: MEM_FREE (10000h, PAGE_NOACCESS), up to what comes next; a heap's address space not touched
       * yet: MEM_RESERVE (2000h). Mono's collector walks the whole
       * space from 64 KiB, adding every committed, writable region to what it scans: told that all of it was, it read
       * each page, which made each, until no memory was left (Life in Shadows, Unity 3.1).
       */
      if (!m && !r && !x.lx.pages.has(page >>> 12)) {
        const kept = x.lx.reservedAt(page);
        let next = kept ? kept[1] : page < 0x7fff0000 ? 0x7fff0000 : 0xffff0000;
        const near = (b) => { if (b > page && b < next) next = b; };
        for (const k of x.lx.pages.keys()) near(k * 4096);
        for (const [b] of x.lx.lazy) near(b);
        for (const k of vaRegions.keys()) near(k);
        for (const d of x.win.modules.values()) near(d.base);
        return put([page, kept ? kept[0] : 0, kept ? 4 : 0, Math.max(0x1000, next - page), kept ? 0x2000 : 0x10000, kept ? 0 : 1, kept ? 0x20000 : 0]);
      }
      const alloc = m ? m.base : r ? r[0] : page, end = m ? m.base + m.size : r ? r[0] + r[1] : page + 0x1000;
      return put([page, alloc, 4, end - page, 0x1000, 4, m ? 0x1000000 : 0x20000]);
    }],
    VirtualFree: ['puu', (x, addr, size, type) => {
      const n = vaRegions.get(addr);
      if (type & 0x8000) {
        if (n === undefined) return 1;
        vaRegions.delete(addr); x.lx.release(addr, addr + n, true);
        vaFree.push([addr, n]); vaFree.sort((a, b) => a[0] - b[0]);
        for (let i = vaFree.length - 1; i > 0; i--) if (vaFree[i - 1][0] + vaFree[i - 1][1] === vaFree[i][0]) { vaFree[i - 1][1] += vaFree[i][1]; vaFree.splice(i, 1); }
      } else if (type & 0x4000 && size && [...vaRegions].some(([b, m]) => addr >= b && addr < b + m)) x.lx.release(addr & ~0xfff, Math.ceil((addr + size) / 0x1000) * 0x1000, false);
      return 1;
    }],
    VirtualProtect: ['puup', (x, a, s, prot, old) => { if (old) x.w32(old, 0x40); return 1; }],
    GetProcessHeap: ['', (x) => x.lx.rdBytes && x.r32(x.win.peb + 0x18)],
    // HEAP_ZERO_MEMORY (8): a block handed out again is cleared; a new one is zero already.
    HeapAlloc: ['puu', (x, heap, flags, n) => { const p = x.win.heapAlloc(n); if (flags & 8) x.write(p, new Uint8Array(n)); return p; }],
    HeapFree: ['pup', (x, heap, flags, p) => { x.win.heapFree(p); return 1; }],
    HeapSize: ['pup', (x, heap, flags, p) => x.win.heapSize(p)],
    HeapReAlloc: ['puup', (x, heap, flags, p, n) => reAlloc(x, p, n, flags & 8)],
    // GMEM_ZEROINIT (40h) as HEAP_ZERO_MEMORY. Freed blocks go back to the heap (farbrausch's texture generators
    // allocate a megabyte at a time through LocalAlloc: never freed, they filled it); only a block these gave
    // is one, freed once: a pointer of another origin is left alone.
    GlobalAlloc: ['uu', (x, flags, n) => globalAlloc(x, flags, n)],
    LocalAlloc: ['uu', (x, flags, n) => globalAlloc(x, flags, n)],
    GlobalFree: ['p', (x, p) => globalFree(x, p)], LocalFree: ['p', (x, p) => globalFree(x, p)],
    // LocalReAlloc / GlobalReAlloc(handle, size, flags): handles are pointers here (LMEM_FIXED), so as
    // HeapReAlloc; LMEM_ZEROINIT (40h) zeroes what grows.
    LocalReAlloc: ['puu', (x, p, n, flags) => globalReAlloc(x, p, n, flags)],
    GlobalReAlloc: ['puu', (x, p, n, flags) => globalReAlloc(x, p, n, flags)],
    LocalSize: ['p', (x, h) => x.win.heapSize(h)],
    // Threads run in turn with the main one (src/linux.js's queue: a switch at a call that waits, or
    // after 20 ms of the guest's time). A thread's handle is its id plus 2000h; it is signalled when it ends.
    CreateThread: ['pupupp', (x, attr, stack, fn, param, flags, pid) => {
      const tid = x.win.createThread(fn, param);
      if (pid) x.w32(pid, tid);
      return 0x2000 + tid;
    }],
    /*
     * I/O completion ports (Storm's network threads, Warcraft III's): a port is a queue of packets;
     * PostQueuedCompletionStatus puts one, GetQueuedCompletionStatus takes one or waits for it (the others
     * running), WAIT_TIMEOUT (258) and no OVERLAPPED when none came. No I/O completes on its own here.
     */
    CreateIoCompletionPort: ['ppuu', (x, file, existing, key) => {
      st.iocp ||= new Map(); if (existing && st.iocp.has(existing)) return existing;
      const h = 0x300000 + 4 * st.iocp.size; st.iocp.set(h, { packets: [] }); return h;
    }],
    PostQueuedCompletionStatus: ['puup', (x, port, n, key, ov) => { const q = st.iocp && st.iocp.get(port); if (!q) return 0; q.packets.push({ n, key, ov }); return 1; }],
    GetQueuedCompletionStatus: ['ppppu', (x, port, pN, pKey, pOv, ms) => {
      const q = st.iocp && st.iocp.get(port); if (!q) { setError(x, 6); return 0; }
      if (q.packets.length) { done(x); const p = q.packets.shift(); if (pN) x.w32(pN, p.n); if (pKey) x.w32(pKey, p.key); if (pOv) x.w32(pOv, p.ov); return 1; }
      const r = timedWait(x, ms); if (r === 0x102) { if (pOv) x.w32(pOv, 0); setError(x, 258); return 0; } return r;
    }],
    GetProcessHeaps: ['up', (x, n, out) => { if (n && out) x.w32(out, x.r32(x.win.peb + 0x18)); return 1; }],
    HeapLock: ['p', () => 1], HeapUnlock: ['p', () => 1],
    WaitForSingleObject: ['pu', (x, h, ms) => {
      const ev = st.events.get(h);
      if (ev && ev.mutex) {                                           // a mutex: its owner's again, or free and taken
        if (ev.owner === x.lx.pid) { done(x); ev.count++; return 0; }
        if (ev.set) { done(x); ev.set = false; ev.owner = x.lx.pid; ev.count = 1; return 0; }
        return parked(x, timedWait(x, ms), () => ev.set);
      }
      if (ev) {                                                       // an event: signalled, or wait for SetEvent
        if (ev.set) { done(x); if (ev.sem) ev.set = --ev.count > 0; else if (!ev.manual) ev.set = false; return 0; }   // a semaphore: one of its count
        return parked(x, timedWait(x, ms), () => ev.set);
      }
      if (h < 0x2000 || h >= 0x3000) return 0;
      if (x.lx.threadExits.has(h - 0x2000)) { done(x); return 0; }    // WAIT_OBJECT_0
      return parked(x, timedWait(x, ms), () => x.lx.threadExits.has(h - 0x2000));   // waits, a millisecond at a time, the others running
    }],
    // Events (handle 3000h up) and critical sections, for programs whose threads hand work over (.kkrieger
    // generates its textures on one). A critical section is owned by a thread: CRITICAL_SECTION's
    // RecursionCount at +8 and OwningThread at +12, as Windows keeps them; a thread finding it owned waits.
    // A named event made a second time is the first, ERROR_ALREADY_EXISTS (183) set: Warcraft III makes its
    // loader's event twice by name, set the one and waited on the other.
    CreateEventA: ['puup', (x, sa, manual, initial, name) => {
      const n = name ? x.str(name, 260) : '';
      if (n && st.kNames.has(n)) { setError(x, 183); return st.kNames.get(n); }
      const h = st.newEvent({ manual: !!manual, set: !!initial }); if (n) st.kNames.set(n, h); setError(x, 0); return h;
    }],
    OpenEventA: ['uip', (x, access, inherit, name) => { const h = name && st.kNames.get(x.str(name, 260)); if (!h) { setError(x, 2); return 0; } return h; }],
    // A mutex: an object owned by one thread at a time, again and again by its owner (a count); free when its
    // owner releases it as often as it took it. Named as events are.
    CreateMutexA: ['pup', (x, sa, owned, name) => {
      const n = name ? x.str(name, 260) : '';
      if (n && st.kNames.has(n)) { setError(x, 183); return st.kNames.get(n); }
      const h = st.newEvent({ mutex: true, set: !owned, owner: owned ? x.lx.pid : null, count: owned ? 1 : 0 }); if (n) st.kNames.set(n, h); setError(x, 0); return h;
    }],
    OpenMutexA: ['uup', (x, access, inherit, name) => { const h = name && st.kNames.get(x.str(name, 260)); if (!h) { setError(x, 2); return 0; } return h; }],
    ReleaseMutex: ['p', (x, h) => {
      const m = st.events.get(h); if (!m || !m.mutex || m.owner !== x.lx.pid) { setError(x, 288); return 0; }   // ERROR_NOT_OWNER
      if (--m.count <= 0) { m.count = 0; m.owner = null; m.set = true; } return 1;
    }],
    SetEvent: ['p', (x, h) => { const ev = st.events.get(h); if (ev) ev.set = true; return ev ? 1 : 0; }],
    ResetEvent: ['p', (x, h) => { const ev = st.events.get(h); if (ev) ev.set = false; return ev ? 1 : 0; }],
    InitializeCriticalSection: ['p', (x, cs) => { x.write(cs, new Uint8Array(24)); x.w32(cs + 4, 0xffffffff); return 0; }],
    DeleteCriticalSection: ['p', () => 0],
    /*
     * A critical section: its owner's thread id at +12 (fs:[24h], lx.pid), its recursion count at +8.
     * Free or the caller's own, taken in x86 code with LOCK CMPXCHG -- no trap: AVS (Winamp's visualizer)
     * enters and leaves some 65,000 a second; held by another thread, the JavaScript waits for it.
     */
    EnterCriticalSection: ['p', (x, cs) => {
      const me = x.lx.pid, owner = x.r32(cs + 12);
      if (owner && owner !== me) return x.waitUntil(x.lx.mono() + 0.001);
      x.w32(cs + 12, me); x.w32(cs + 8, x.r32(cs + 8) + 1); return 0;
    }, { x86: (at, stub) => { const rel = stub - (at + 37); return Uint8Array.of(
      0x8b, 0x4c, 0x24, 0x04,                         // mov ecx, [esp+4]
      0x64, 0x8b, 0x15, 0x24, 0, 0, 0,                // mov edx, fs:[24h]       the thread's id
      0x31, 0xc0,                                     // xor eax, eax
      0xf0, 0x0f, 0xb1, 0x51, 0x0c,                   // lock cmpxchg [ecx+12], edx    free: now ours
      0x74, 0x04,                                     // je took
      0x39, 0xd0,                                     // cmp eax, edx           ours already
      0x75, 0x08,                                     // jne slow
      0xff, 0x41, 0x08,                               // took: inc dword [ecx+8]
      0x31, 0xc0, 0xc2, 0x04, 0x00,                   // xor eax, eax ; ret 4
      0xe9, rel & 255, (rel >>> 8) & 255, (rel >>> 16) & 255, (rel >>> 24) & 255); } }],   // slow: the trap
    LeaveCriticalSection: ['p', (x, cs) => { const n = Math.max(0, (x.r32(cs + 8) | 0) - 1); x.w32(cs + 8, n); if (!n) x.w32(cs + 12, 0); return 0; },
      { x86: () => Uint8Array.of(
        0x8b, 0x4c, 0x24, 0x04,                       // mov ecx, [esp+4]
        0xff, 0x49, 0x08,                             // dec dword [ecx+8]
        0x7f, 0x0e,                                   // jg done                still held
        0xc7, 0x41, 0x08, 0, 0, 0, 0,                 // mov dword [ecx+8], 0
        0xc7, 0x41, 0x0c, 0, 0, 0, 0,                 // mov dword [ecx+12], 0  free
        0x31, 0xc0, 0xc2, 0x04, 0x00) }],             // done: xor eax, eax ; ret 4
    GetExitCodeThread: ['pp', (x, h, p) => { const c = x.lx.threadExits.get(h - 0x2000); x.w32(p, c === undefined ? 259 : c); return 1; }],   // STILL_ACTIVE
    TerminateThread: ['pu', () => 1],
    /*
     * SuspendThread and ResumeThread: a count per thread; a thread whose count is above zero is not run
     * (src/linux.js lx.held) until it comes back to zero. HotSpot suspends a thread to read where it is
     * (GetThreadContext) and may move it on (SetThreadContext), its registers those its last switch kept.
     * (ResumeThread of a thread never suspended answers 1, as one made CREATE_SUSPENDED would.)
     */
    SuspendThread: ['p', (x, h) => {
      const t = threadOf(x, h); if (t === null || !x.lx.alive(t)) return 0xffffffff;
      const n = st.suspends.get(t) | 0; st.suspends.set(t, n + 1);
      if (t !== x.lx.pid) x.lx.held.add(t);
      return n;
    }],
    ResumeThread: ['p', (x, h) => {
      const t = threadOf(x, h); if (t === null) return 0xffffffff;
      const n = st.suspends.get(t) | 0;
      if (n <= 1) { st.suspends.delete(t); x.lx.held.delete(t); } else st.suspends.set(t, n - 1);
      return n || 1;
    }],
    // CONTEXT (i386): ContextFlags at 0; Edi, Esi, Ebx, Edx, Ecx, Eax at 9Ch-B0h; Ebp, Eip, SegCs, EFlags,
    // Esp, SegSs at B4h-C8h; Gs, Fs, Es, Ds at 8Ch-98h. Another thread's from what its last switch kept;
    // the caller's own as the call's return will leave them.
    GetThreadContext: ['pp', (x, h, ctx) => {
      const t = threadOf(x, h), q = t === x.lx.pid ? null : x.lx.procs.find((p) => p.pid === t);
      if (t === null || (t !== x.lx.pid && !q)) { setError(x, 6); return 0; }
      const c = x.cpu, esp = c.reg[4] >>> 0;
      const reg = q ? q.reg : Uint32Array.from(c.reg, (v, i) => (i === 4 ? esp + 12 : v));
      const eip = q ? q.eip : x.r32(esp), flags = q ? q.flags : c.flags, seg = q ? q.seg : Array.from(c.seg);
      [[0x9c, 7], [0xa0, 6], [0xa4, 3], [0xa8, 2], [0xac, 1], [0xb0, 0], [0xb4, 5], [0xc4, 4]].forEach(([o, r]) => x.w32(ctx + o, reg[r] >>> 0));
      x.w32(ctx + 0xb8, eip >>> 0); x.w32(ctx + 0xc0, (flags | 2) >>> 0);
      [[0xbc, 1], [0xc8, 2], [0x98, 3], [0x94, 0], [0x90, 4], [0x8c, 5]].forEach(([o, s]) => x.w32(ctx + o, seg[s] & 0xffff));
      return 1;
    }],
    // The caller's registers as the call returns: one argument, where GetThreadContext takes two (x64's: src/win64/seh.js).
    RtlCaptureContext: ['p', (x, ctx) => { kernel32.GetThreadContext[1](x, 0xfffffffe, ctx); x.w32(ctx + 0xc4, (x.cpu.reg[4] >>> 0) + 8); }],
    SetThreadContext: ['pp', (x, h, ctx) => {
      const t = threadOf(x, h), q = t === x.lx.pid ? null : x.lx.procs.find((p) => p.pid === t);
      if (!q) return t === x.lx.pid ? 1 : 0;
      const f = x.r32(ctx); q.waitOn = null;
      if ((f & 0x10002) === 0x10002) [[0x9c, 7], [0xa0, 6], [0xa4, 3], [0xa8, 2], [0xac, 1], [0xb0, 0]].forEach(([o, r]) => { q.reg[r] = x.r32(ctx + o); });
      if ((f & 0x10001) === 0x10001) { q.reg[5] = x.r32(ctx + 0xb4); q.reg[4] = x.r32(ctx + 0xc4); q.eip = x.r32(ctx + 0xb8); q.flags = x.r32(ctx + 0xc0); }
      return 1;
    }],
    GetCurrentThreadId: ['', (x) => x.lx.pid], GetCurrentProcessId: ['', () => 0x100],
    SetThreadPriority: ['pi', () => 1], SetPriorityClass: ['pu', () => 1], GetCurrentThread: ['', () => 0xfffffffe], GetCurrentProcess: ['', () => 0xffffffff],
    // DuplicateHandle: the same handle back (a pseudo-handle -- GetCurrentThread's -- stays one: every call here
    // that takes a thread handle answers for the program's own threads alike).
    // ...but GetCurrentThread's becomes the thread's own handle, as Windows makes it: HotSpot keeps each thread's
    // so, and suspends them by it.
    DuplicateHandle: ['ppppuiu', (x, sp, h, dp, out) => { if (out) x.w32(out, h === 0xfffffffe ? 0x2000 + x.lx.pid : h); return 1; }],
    GetCommandLineA: ['', (x) => (st.cmd ||= (() => { const b = new TextEncoder().encode(`"${x.win.path}"${x.win.args ? ' ' + x.win.args : ''}\0`), p = x.win.heapAlloc(b.length); x.write(p, b); return p; })())],   // the program's path quoted, then its arguments
    GetVersion: ['', () => 0x0a280105],                                 // 5.1, build 2600: Windows XP
    // The last error, a thread's own: what SetLastError put there, or a call made here that failed. Storm.dll
    // (StarCraft) sets ERROR_IO_PENDING itself and reads it back before it waits for a file being loaded:
    // with 0 back, the read had "failed" ("unknown error 0x00000000").
    GetLastError: ['', (x) => (st.lastError && st.lastError.get(x.lx.pid)) || 0],
    SetLastError: ['u', (x, e) => { setError(x, e); return 0; }],
    SetUnhandledExceptionFilter: ['p', (x, fn) => { const old = st.topFilter || 0; st.topFilter = fn; return old; }], SetErrorMode: ['u', () => 0],
    CloseHandle: ['p', () => 1],
    /*
     * Files: a small disk of the program's own, by base name. On it: those `files` names ({ "gm.dls":
     * bytes }), what the program writes (CreateFileA, WriteFile), and XP's system32\drivers\gm.dls
     * (Roland's GS sound set for the Microsoft synthesizer), which is not shipped: without the visitor's
     * own it opens as 3,440,660 zero bytes, its size on XP, so its instruments are silent. Stiletto
     * (RGBA, 2010) reads its instruments from it, trying "drivers/gm.dls" then "drivers/etc/gm.dls" --
     * OpenFile searches the system directory -- and runs off the end of its list when neither opens.
     * Photon Race 2 (2008) writes its song to a .mid file, plays it through MCI and deletes it.
     */
    OpenFile: ['ppu', (x, pName, of, style) => {
      const f = diskFile(x.str(pName));
      if (of) { x.write(of, new Uint8Array(136)); x.write(of, Uint8Array.of(136)); }
      if (!f || style & 0x1003) { if (of) x.w16(of + 2, 2); return -1; }   // OF_WRITE, OF_READWRITE, OF_CREATE: no
      return openHandle(f);
    }],
    // CreateFileA(name, access, share, sa, disposition, flags, template)
    CreateFileA: ['puupuup', (x, pName, access, share, sa, disp) => {
      const name = x.str(pName);
      let f = diskFile(name);
      // A DLL made here, opened where Windows keeps it (system32): it is there, as GetFileAttributes says --
      // its headers' first bytes. Unreal Tournament detects 3dfx's Glide so (C:\WINDOWS\system32\Glide2X.dll).
      if (!f && disp === 3 && sysDll(x, name)) { const b = new Uint8Array(64); b[0] = 0x4d; b[1] = 0x5a; return openHandle({ bytes: b, size: 64 }); }
      if (disp === 2 || disp === 5 || (!f && (disp === 1 || disp === 4))) {   // CREATE_ALWAYS, TRUNCATE_EXISTING, or made
        if (disp === 5 && !f) { setError(x, 2); return -1; }
        f = { bytes: new Uint8Array(0), size: 0 }; st.putFile(name, f);
      } else if (!f || disp === 1) { setError(x, f ? 80 : 2); return -1; }   // INVALID_HANDLE_VALUE: ERROR_FILE_EXISTS, ERROR_FILE_NOT_FOUND
      return openHandle(f);
    }],
    // An OVERLAPPED says where in the file (Offset at 8, OffsetHigh at 12: SQLite's way), and is told how much was done.
    WriteFile: ['ppupp', (x, h, buf, n, pDone, pOv) => {
      // The console's output and error (GetStdHandle's 11h, 12h): the process's stdout and stderr.
      if (h === 0x11 || h === 0x12) { if (x.lx.onOutput) x.lx.onOutput(h === 0x11 ? 1 : 2, x.bytes(buf, n)); if (pDone) x.w32(pDone, n); return 1; }
      const o = st.files[h - 0x4000];
      if (!o || !o.f.bytes) { if (pDone) x.w32(pDone, 0); return 0; }
      if (pOv) at(x, o, pOv, n);
      const f = o.f, end = o.pos + n;
      if (end > f.bytes.length) { const b = new Uint8Array(Math.max(end, f.bytes.length * 2)); b.set(f.bytes); f.bytes = b; }
      f.bytes.set(x.bytes(buf, n), o.pos); o.pos = end; f.size = Math.max(f.size, end);
      if (pDone) x.w32(pDone, n);
      return 1;
    }],
    ReadFile: ['ppupp', (x, h, buf, n, pRead, pOv) => {
      const o = h === 0x10 ? st.stdin : st.files[h - 0x4000];
      if (!o) { if (pRead) x.w32(pRead, 0); return 0; }
      if (pOv) at(x, o, pOv, 0);
      const k = Math.max(0, Math.min(n, o.f.size - o.pos));
      if (pOv) { x.w32(pOv + 4, k); if (!k && n) { if (pRead) x.w32(pRead, 0); setError(x, 38); return 0; } }   // ERROR_HANDLE_EOF
      x.write(buf, o.f.bytes ? o.f.bytes.subarray(o.pos, o.pos + k) : new Uint8Array(k));
      o.pos += k; if (pRead) x.w32(pRead, k);
      return 1;
    }],
    // Windows 3.x's file calls, kept by Win32 (Pinball reads its table and its sounds so): _lopen's mode
    // OF_READ 0, OF_WRITE 1, OF_READWRITE 2; HFILE_ERROR (-1) when the file is not there. _hread/_hwrite are
    // _lread/_lwrite beyond 64 KB.
    _lopen: ['pi', (x, pName, mode) => { const f = diskFile(x.str(pName)); return f ? openHandle(f) : -1; }],
    _lcreat: ['pi', (x, pName) => kernel32.CreateFileA[1](x, pName, 0x40000000, 0, 0, 2, 0x80, 0)],
    _lclose: ['p', (x, h) => (st.files[h - 0x4000] ? 0 : -1)],
    _lread: ['ppu', (x, h, buf, n) => { const r = x.win.heapAlloc(4); try { return kernel32.ReadFile[1](x, h, buf, n, r, 0) ? x.r32(r) : -1; } finally { x.win.heapFree(r); } }],
    _lwrite: ['ppu', (x, h, buf, n) => { const r = x.win.heapAlloc(4); try { return kernel32.WriteFile[1](x, h, buf, n, r, 0) ? x.r32(r) : -1; } finally { x.win.heapFree(r); } }],
    _hread: ['ppu', (x, h, buf, n) => kernel32._lread[1](x, h, buf, n)], _hwrite: ['ppu', (x, h, buf, n) => kernel32._lwrite[1](x, h, buf, n)],
    _llseek: ['pii', (x, h, off, origin) => kernel32.SetFilePointer[1](x, h, off, 0, origin)],
    SetFilePointer: ['pipu', (x, h, dist, pHigh, how) => {
      const o = st.files[h - 0x4000];
      if (!o) return -1;                                               // INVALID_SET_FILE_POINTER
      if (pHigh) x.w32(pHigh, 0);
      o.pos = Math.max(0, (how === 1 ? o.pos : how === 2 ? o.f.size : 0) + dist);
      return o.pos;
    }],
    // Only the file at that path: diskFile's fallback by name found Diablo's setup itself when it cleaned up
    // a file of the same name elsewhere, and the setup could not read its own archive any more.
    DeleteFileA: ['p', (x, pName) => { const k = relPath(x.str(pName)); if (st.disk.has(k)) { st.disk.delete(k); return 1; } setError(x, 2); return 0; }],
    OutputDebugStringA: ['p', () => 0],
    // GetFileSize: the low 32 bits returned, the high ones at `high` (0: no file here reaches 4 GB).
    GetFileSize: ['pp', (x, h, high) => { const o = st.files[h - 0x4000]; if (!o) return 0xffffffff; if (high) x.w32(high, 0); return o.f.size >>> 0; }],
    // SYSTEMTIME -> FILETIME (100 ns since 1601), the time taken as UTC.
    SystemTimeToFileTime: ['pp', (x, p, ft) => {
      const t = Date.UTC(x.r16(p), x.r16(p + 2) - 1, x.r16(p + 6), x.r16(p + 8), x.r16(p + 10), x.r16(p + 12), x.r16(p + 14));
      const v = (BigInt(t) + 11644473600000n) * 10000n; x.w32(ft, Number(v & 0xffffffffn)); x.w32(ft + 4, Number(v >> 32n)); return 1;
    }],
    SetEndOfFile: ['p', (x, h) => { const o = st.files[h - 0x4000]; if (!o) return 0; o.f.size = o.pos; return 1; }],
    FlushFileBuffers: ['p', () => 1],
    // A name on the program's disk is a file (FILE_ATTRIBUTE_ARCHIVE); the disk has no directories but
    // its root, so anything else is not there.
    // SearchPathA(path, file, ext, n, buf, filePart): the file (with `ext` when it has none) in `path`'s
    // directories, else the program's, the current one (C:\) and Windows' -- the first that holds it, as a
    // full path; 0 and ERROR_FILE_NOT_FOUND otherwise. Winamp's setup looks for its components so.
    SearchPathA: ['pppupp', (x, path, file, ext, n, buf, part) => {
      let name = x.str(file); if (ext && !/\.[^\\/]*$/.test(name)) name += x.str(ext);
      const dirs = /^[a-z]:|^\\/i.test(name) ? [''] : [...(path ? x.str(path).split(';') : [x.win.path.replace(/[^\\]*$/, ''), 'C:\\', 'C:\\WINDOWS\\system32', 'C:\\WINDOWS'])].filter((d) => d !== undefined);
      for (const d of dirs) {
        const full = d ? `${d.replace(/\\$/, '')}\\${name}` : name;
        if (!diskFile(full) || !st.disk.has(relPath(full))) { if (!sysDll(x, full)) continue; }
        if (n > full.length && buf) { x.write(buf, ansi(full + '\0')); if (part) x.w32(part, buf + full.lastIndexOf('\\') + 1); return full.length; }
        return full.length + 1;
      }
      setError(x, 2); return 0;
    }],
    GetFileAttributesA: ['p', (x, pName) => { const n = x.str(pName); return diskDir(n) ? 0x10 : diskFile(n) || sysDll(x, n) ? 0x20 : (setError(x, 2), 0xffffffff); }],   // ERROR_FILE_NOT_FOUND: SQLite takes any other for a disk fault
    // GetFileAttributesExA(name, GetFileExInfoStandard, WIN32_FILE_ATTRIBUTE_DATA): attributes, three times
    // (none kept: 0), the size's high and low words.
    GetFileAttributesExA: ['pip', (x, pName, level, out) => {
      const n = x.str(pName), dir = diskDir(n), f = !dir && diskFile(n);
      if (!dir && !f) { setError(x, 2); return 0; }
      x.write(out, new Uint8Array(36)); x.w32(out, dir ? 0x10 : 0x20); x.w32(out + 32, f ? f.size : 0); return 1;
    }],
    CreateDirectoryA: ['pp', (x, p) => { if (st.makeDir(x.str(p))) return 1; setError(x, 183); return 0; }],   // ERROR_ALREADY_EXISTS
    GetCurrentDirectoryA: ['up', (x, n, buf) => { if (n >= 4) x.write(buf, new TextEncoder().encode('C:\\\0')); return 3; }],
    GetSystemDirectoryA: ['pu', (x, buf, n) => { const s = 'C:\\WINDOWS\\system32'; if (n > s.length) x.write(buf, new TextEncoder().encode(s + '\0')); return s.length; }],
    // FindFirstFileA over the disk: '*' and '?' in the base name; WIN32_FIND_DATAA's attributes at 0,
    // size at 32 (low dword), name at 44. A search handle is 5000h up.
    FindFirstFileA: ['pp', (x, pPat, fd) => {
      // The pattern's directory, then its base name; a name with no directory of its own is found by base
      // name anywhere, as the disk was before it had directories.
      const full = x.str(pPat), pat = baseName(full), dir = relPath(full.replace(/[^\\/]*$/, '')), re = new RegExp('^' + (pat === '*.*' ? '*' : pat).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
      const inDir = [...st.disk.keys()].filter((n) => n.replace(/\/?[^/]*$/, '') === dir);
      // ...and the directories in it, which the disk holds as the paths of the files under them.
      const pre = dir ? dir + '/' : '';
      for (const n of new Set([...st.disk.keys(), ...st.disk.dirs].filter((k) => k.startsWith(pre) && k.indexOf('/', pre.length) > 0).map((k) => k.slice(0, k.indexOf('/', pre.length))))) inDir.push(n);
      for (const n of st.disk.dirs) if (n.startsWith(pre) && n.indexOf('/', pre.length) < 0 && !inDir.includes(n)) inDir.push(n);
      // ...but a wildcard in a directory that is not there finds nothing (ERROR_PATH_NOT_FOUND): Warcraft III's
      // installer looks in its destination with *.* first, and was told it held the whole disk.
      if (!inDir.length && /[*?]/.test(pat) && /[\\/]/.test(full) && !diskDir(full.replace(/[^\\/]*$/, ''))) { setError(x, 3); return -1; }
      // A wildcard in a directory below the root starts with "." and "..", as Windows lists it, an empty one's too:
      // Unity 4 throws the first name away unread, and lost arial.ttf in C:\WINDOWS\Fonts.
      const below = dir && /[*?]/.test(pat) && diskDir(dir) ? ['.', '..'] : [];
      let list = (inDir.length || below.length ? [...below, ...inDir] : [...st.disk.keys()]).filter((n) => re.test(baseName(n)));
      // A DLL made here, asked for by its name in the system directory: there. SciTech MGL (WinQuake)
      // looks for system32\ddraw.dll before it offers DirectDraw's modes.
      if (!list.length && sysDll(x, full)) list = [`windows/system32/${pat.toLowerCase()}`];
      if (!list.length) { setError(x, 2); return -1; }                   // ERROR_FILE_NOT_FOUND
      st.finds ||= []; st.finds.push({ list, i: 0 });
      const h = 0x5000 + st.finds.length - 1; findFill(x, fd, list[0]); return h;
    }],
    // The end of the list is ERROR_NO_MORE_FILES (18): OpenAL's router looks for its drivers with a loop
    // that ends on it, and looped for ever on the last error left there.
    FindNextFileA: ['pp', (x, h, fd) => { const s = st.finds && st.finds[h - 0x5000]; if (!s || ++s.i >= s.list.length) { setError(x, 18); return 0; } findFill(x, fd, s.list[s.i]); return 1; }],
    FindClose: ['p', () => 1],
    GetFileType: ['p', (x, h) => (h >= 0x4000 && h < 0x5000 ? 1 : h >= 0x10 && h <= 0x12 ? 2 : 0)],   // DISK, CHAR (the console), UNKNOWN
    GetStdHandle: ['i', (x, n) => (n >= -12 && n <= -10 ? 0x10 + (-10 - n) : -1)],                     // 10h input, 11h output, 12h error
    SetStdHandle: ['ip', () => 1], SetHandleCount: ['u', (x, n) => n],
    // ---- what the Visual C++ runtime asks at start-up --------------------------------------------------
    HeapCreate: ['uuu', (x) => x.r32(x.win.peb + 0x18)], HeapDestroy: ['p', () => 1],   // one heap serves every handle
    GetVersionExA: ['p', (x, p) => {                                 // OSVERSIONINFOA: Windows XP, build 2600
      if (x.r32(p) < 148) return 0;
      x.w32(p + 4, 5); x.w32(p + 8, 1); x.w32(p + 12, 2600); x.w32(p + 16, 2); x.write(p + 20, new Uint8Array(128)); return 1;
    }],
    GetStartupInfoA: ['p', (x, p) => { x.write(p, new Uint8Array(68)); x.w32(p, 68); return 0; }],
    GetStartupInfoW: ['p', (x, p) => { x.write(p, new Uint8Array(68)); x.w32(p, 68); return 0; }],
    GetModuleFileNameA: ['ppu', (x, h, buf, n) => {
      const m = h && h !== x.win.base ? x.win.moduleAt(h) : null, s = m ? (m.file ? m.path || `C:\\${m.name}` : `C:\\WINDOWS\\system32\\${m.name}`) : x.win.path;
      const k = Math.min(s.length, n - 1); if (n) x.write(buf, new TextEncoder().encode(s.slice(0, k) + '\0')); return k;
    }],
    // The environment: a block of NUL-terminated strings ending in an empty one.
    GetEnvironmentStrings: ['', (x) => (st.envA ||= (() => { const b = new TextEncoder().encode(st.envBlock()), p = x.win.heapAlloc(b.length); x.write(p, b); return p; })())],
    GetEnvironmentStringsW: ['', (x) => (st.envW ||= (() => { const w = wide(st.envBlock()), p = x.win.heapAlloc(w.length); x.write(p, w); return p; })())],
    FreeEnvironmentStringsA: ['p', () => 1], FreeEnvironmentStringsW: ['p', () => 1], SetEnvironmentVariableA: ['pp', () => 1],
    GlobalMemoryStatus: ['p', (x, p) => {                            // MEMORYSTATUS: 64 MiB of RAM, half free, a 2 GiB address space
      const v = [32, 0, 64 << 20, 32 << 20, 192 << 20, 160 << 20, 0x7ffe0000, 0x7f000000];
      v.forEach((n, i) => x.w32(p + i * 4, n)); return 0;
    }],
    GlobalLock: ['p', (x, h) => h], GlobalUnlock: ['p', () => 1],
    // Code pages: Windows-1252 for ANSI, 437 for OEM, one byte a character either way.
    GetACP: ['', () => st.acp], GetOEMCP: ['', () => (st.acp === 932 ? 932 : 437)],
    // A lead byte of a double-byte character: Shift-JIS's (81h-9Fh, E0h-FCh) on a Japanese system, none on Windows-1252.
    IsDBCSLeadByte: ['u', (x, b) => (st.acp === 932 && (((b & 255) >= 0x81 && (b & 255) <= 0x9f) || ((b & 255) >= 0xe0 && (b & 255) <= 0xfc)) ? 1 : 0)],
    IsDBCSLeadByteEx: ['uu', (x, cp, b) => ((cp === 932 || (cp === 0 && st.acp === 932)) && (((b & 255) >= 0x81 && (b & 255) <= 0x9f) || ((b & 255) >= 0xe0 && (b & 255) <= 0xfc)) ? 1 : 0)],
    // CPINFO: MaxCharSize, DefaultChar, LeadByte ranges -- Shift-JIS's lead bytes 81-9F and E0-FC.
    GetCPInfo: ['up', (x, cp, p) => {
      const dbcs = (cp === 0 || cp === 1 || cp === 3 ? st.acp : cp) === 932;
      x.write(p, new Uint8Array(20)); x.w32(p, dbcs ? 2 : 1); x.write(p + 4, Uint8Array.of(dbcs ? 0x3f : 0x3f));
      if (dbcs) x.write(p + 6, Uint8Array.of(0x81, 0x9f, 0xe0, 0xfc));
      return 1;
    }],
    MultiByteToWideChar: ['uupipi', (x, cp, flags, src, n, dst, max) => {
      const b = n < 0 ? x.bytes(src, x.str(src).length + 1) : x.bytes(src, n);
      const u = (cp === 0 || cp === 1 || cp === 3 ? st.acp : cp) === 932 && st.acp === 932 ? st.ansiDecode(b) : [...b];
      if (!max) return u.length;
      const k = Math.min(u.length, max), w = new Uint8Array(k * 2); for (let i = 0; i < k; i++) { w[2 * i] = u[i] & 255; w[2 * i + 1] = u[i] >> 8; }
      x.write(dst, w); return k;
    }],
    WideCharToMultiByte: ['uupipipp', (x, cp, flags, src, n, dst, max) => {
      const cs = wideRead(x, src, n);
      if (!max) return cs.length;
      const k = Math.min(cs.length, max); x.write(dst, Uint8Array.from(cs.slice(0, k), (c) => (c < 256 ? c : 0x3f))); return k;
    }],
    // CT_CTYPE1 of each character, as the C locale classes them (ctype's isupper, isdigit...).
    GetStringTypeA: ['uupip', (x, lcid, type, src, n, out) => { const b = n < 0 ? [...x.bytes(src, x.str(src).length + 1)] : [...x.bytes(src, n)]; b.forEach((c, i) => x.w16(out + 2 * i, ctype1(c))); return 1; }],
    GetStringTypeW: ['upip', (x, type, src, n, out) => { wideRead(x, src, n).forEach((c, i) => x.w16(out + 2 * i, ctype1(c))); return 1; }],
    LCMapStringA: ['uupipi', (x, lcid, flags, src, n, dst, max) => {
      const b = [...(n < 0 ? x.bytes(src, x.str(src).length + 1) : x.bytes(src, n))].map((c) => lcmap(c, flags));
      if (!max) return b.length; const k = Math.min(b.length, max); x.write(dst, Uint8Array.from(b.slice(0, k))); return k;
    }],
    LCMapStringW: ['uupipi', (x, lcid, flags, src, n, dst, max) => {
      const cs = wideRead(x, src, n).map((c) => lcmap(c, flags));
      if (!max) return cs.length; const k = Math.min(cs.length, max); cs.slice(0, k).forEach((c, i) => x.w16(dst + 2 * i, c)); return k;
    }],
    CompareStringA: ['uupipi', (x, lcid, flags, a, na, b, nb) => compare([...(na < 0 ? new TextEncoder().encode(x.str(a)) : x.bytes(a, na))], [...(nb < 0 ? new TextEncoder().encode(x.str(b)) : x.bytes(b, nb))], flags)],
    CompareStringW: ['uupipi', (x, lcid, flags, a, na, b, nb) => compare(wideRead(x, a, na, true), wideRead(x, b, nb, true), flags)],
    // Exceptions (structured exception handling): see seh below.
    RtlUnwind: ['pppu', (x, target, ip, rec, value) => seh.unwind(x, target, rec, value)],
    RaiseException: ['uuup', (x, code, flags, n, args) => seh.raise(x, code, flags, n, args)],
    // Asked by a C runtime's outermost handler: the program's own filter first; EXCEPTION_EXECUTE_HANDLER (1) ends it.
    UnhandledExceptionFilter: ['p', (x, ep) => {
      const rec = ep && x.r32(ep); if (rec) x.win.say(`unhandled exception ${x.r32(rec).toString(16)} at ${x.r32(rec + 12).toString(16)}`);
      return st.topFilter ? send(x, [{ fn: st.topFilter, args: [ep] }], (r) => r || 1, 4) : 1;
    }],
    TerminateProcess: ['pu', (x, h, code) => { x.lx.exitProcess(code); return 1; }],
    // ---- what Quake II's executable and its DLLs ask beyond WinQuake --------------------------------
    // Thread-local slots, one table per thread; TlsAlloc hands out indices from 0, as XP's first free.
    TlsAlloc: ['', () => (st.tlsNext = (st.tlsNext | 0) + 1) - 1],
    TlsFree: ['u', () => 1],
    // The first 64 slots are the thread's TEB's (TlsSlots at E10h, the TEB at FS's base), as Windows keeps
    // them: HotSpot (the Java 2 Runtime's VM) reads its thread there with fs:[E10h + 4 * index] and stops
    // at start-up ("threadLocalStorage.cpp") when that is not what TlsGetValue answers.
    TlsSetValue: ['up', (x, i, v) => {
      if (i < 64) { x.abi.wr(x.abi.tlsSlot(i), v); return 1; }
      st.tls ||= new Map(); const id = x.lx.pid; if (!st.tls.has(id)) st.tls.set(id, new Map()); st.tls.get(id).set(i, v >>> 0); return 1;
    }],
    // TlsGetValue clears the last error when it succeeds, as Windows does, so that a value of 0 tells from a
    // failure: Warcraft III reads its thread's table so, and took the 57h (ERROR_INVALID_PARAMETER) left there for one.
    TlsGetValue: ['u', (x, i) => { setError(x, 0); if (i < 64) return x.abi.rd(x.abi.tlsSlot(i)); return (st.tls && st.tls.get(x.lx.pid) && st.tls.get(x.lx.pid).get(i)) || 0; }],
    // Interlocked: one CPU at a time runs here, so a read and a write are atomic; the new value returned.
    InterlockedIncrement: ['p', (x, p) => { const v = (x.r32(p) + 1) | 0; x.w32(p, v); return v; }],
    InterlockedDecrement: ['p', (x, p) => { const v = (x.r32(p) - 1) | 0; x.w32(p, v); return v; }],
    // The time: the guest's clock from the moment it started (lx.epoch), in UTC; the time zone is UTC.
    GetSystemTime: ['p', (x, p) => { putSystemTime(x, p, new Date((x.lx.epoch + x.lx.mono()) * 1000)); return 0; }],
    GetLocalTime: ['p', (x, p) => { putSystemTime(x, p, new Date((x.lx.epoch + x.lx.mono()) * 1000)); return 0; }],
    GetTimeZoneInformation: ['p', (x, p) => { x.write(p, new Uint8Array(172)); return 0; }],   // TIME_ZONE_ID_UNKNOWN, no bias
    FileTimeToSystemTime: ['pp', (x, ft, p) => { const t = (x.r32(ft + 4) * 4294967296 + x.r32(ft)) / 1e4 - 11644473600000; putSystemTime(x, p, new Date(t)); return 1; }],
    FileTimeToLocalFileTime: ['pp', (x, a, b) => { x.w32(b, x.r32(a)); x.w32(b + 4, x.r32(a + 4)); return 1; }],
    LocalFileTimeToFileTime: ['pp', (x, a, b) => { x.w32(b, x.r32(a)); x.w32(b + 4, x.r32(a + 4)); return 1; }],
    // A FAT date and time (an archive's: Quake III's demo installer) as a FILETIME: the year from 1980,
    // the seconds in twos.
    DosDateTimeToFileTime: ['uup', (x, d, t, ft) => {
      const ms = Date.UTC(1980 + ((d >> 9) & 127), ((d >> 5) & 15) - 1, d & 31, (t >> 11) & 31, (t >> 5) & 63, (t & 31) * 2);
      const v = (BigInt(ms) + 11644473600000n) * 10000n; x.w32(ft, Number(v & 0xffffffffn)); x.w32(ft + 4, Number(v >> 32n)); return 1;
    }],
    GlobalSize: ['p', (x, h) => x.win.heapSize(h)],
    GetDriveTypeA: ['p', () => 3],                                    // DRIVE_FIXED: C:, the program's disk
    // CopyFileA(from, to, failIfExists): a copy of the bytes, the source found as CreateFileA finds it; an
    // existing destination kept when asked (ERROR_FILE_EXISTS). Quake III's demo setup copies its files so.
    CopyFileA: ['ppi', (x, a, b, fail) => {
      const f = diskFile(x.str(a)); if (!f || !f.bytes) { setError(x, 2); return 0; }
      const k = relPath(x.str(b)); if (fail && st.disk.has(k)) { setError(x, 80); return 0; }
      st.putFile(x.str(b), { bytes: f.bytes.slice(0, f.size), size: f.size }); return 1;
    }],
    MoveFileA: ['pp', (x, a, b) => { const f = diskFile(x.str(a)), k = f && [...st.disk].find(([, v]) => v === f)?.[0]; if (!k) return 0; st.disk.delete(k); st.putFile(x.str(b), f); return 1; }],
    // A path on C:, whose root is the program's directory: "C:\\" and the name, the part after the last
    // backslash pointed at.
    GetFullPathNameA: ['pupp', (x, name, n, buf, part) => {
      let p = x.str(name, 260).replace(/\//g, '\\'); if (!/^[a-z]:/i.test(p)) p = 'C:\\' + p.replace(/^\.?\\/, '');
      if (n <= p.length) return p.length + 1;
      x.write(buf, new TextEncoder().encode(p + '\0')); if (part) x.w32(part, buf + p.lastIndexOf('\\') + 1); return p.length;
    }],
    GetLocaleInfoA: ['uupi', () => 0], GetLocaleInfoW: ['uupi', () => 0],   // no locale data: the C runtime keeps the C locale
    SetEnvironmentVariableW: ['pp', () => 1], 
    // FORMAT_MESSAGE_FROM_STRING (400h): %1!u! takes the first argument by a printf format (a string's without one), from a
    // va_list or an array (2000h); FORMAT_MESSAGE_ALLOCATE_BUFFER (100h). A system message (1000h) has no text here.
    FormatMessageA: ['upuuppp', (x, flags, src, id, lang, buf, n, args) => {
      if (!(flags & 0x400) || !src || !buf) return 0;
      const slot = x.abi.slot, at = args && !(flags & 0x2000) ? x.abi.rd(args) : args;
      let out = '', stop = false;
      for (const m of x.str(src).matchAll(/%(?:([1-9]\d?)(?:!([^!]*)!)?|([^1-9]))|[^%]+|%/gs)) {
        if (stop) break;
        if (m[1] && !(flags & 0x200)) out += formatC(x, `%${m[2] || 's'}`, at + slot * (m[1] - 1));
        else if (m[3] === '0') stop = true;
        else out += m[3] ? ({ n: '\r\n', r: '\r', t: '\t' }[m[3]] ?? m[3]) : m[0];
      }
      const bytes = Uint8Array.from(out + '\0', (c) => c.charCodeAt(0) & 0xff);
      if (flags & 0x100) x.abi.wr(buf, x.win.heapAlloc(Math.max(n, bytes.length)));
      else if (n < bytes.length) return 0;
      x.write(flags & 0x100 ? x.abi.rd(buf) : buf, bytes); return bytes.length - 1;
    }],
    // The console of a text-mode program (WinQuake's dedicated server): there is none to open, and none
    // has input or a screen buffer to read. A program run in a window never asks.
    AllocConsole: ['', () => 0], FreeConsole: ['', () => 1],
    GetNumberOfConsoleInputEvents: ['pp', (x, h, p) => { if (p) x.w32(p, 0); return 1; }],
    ReadConsoleInputA: ['ppup', (x, h, buf, n, p) => { if (p) x.w32(p, 0); return 1; }],
    WriteConsoleInputA: ['ppup', () => 0], GetConsoleScreenBufferInfo: ['pp', () => 0], ReadConsoleOutputCharacterA: ['ppuup', () => 0],
    SetConsoleWindowInfo: ['pip', () => 0], SetConsoleScreenBufferSize: ['pu', () => 0], GetLargestConsoleWindowSize: ['p', () => 0],
    /*
     * File mappings: a view is a region of its own (VirtualAlloc's) holding the file's bytes from the offset on
     * (farbrausch's Masagin reads its 19 MB package so), written back when a view that may write is unmapped;
     * with no file (INVALID_HANDLE_VALUE), memory every view of the mapping shares, found again by its name.
     */
    CreateFileMappingA: ['ppuuup', (x, h, sa, prot, hi, lo, pName) => {
      const name = pName ? x.str(pName) : '', maps = (st.fileMaps ||= new Map());
      for (const [k, m] of maps) if (name && m.name === name) { setError(x, 183); return k; }   // ERROR_ALREADY_EXISTS
      const file = h >>> 0 === 0xffffffff ? null : st.files[h - 0x4000];
      if (file === undefined) { setError(x, 6); return 0; }           // ERROR_INVALID_HANDLE
      const size = lo || (file ? file.f.size : 0);
      if (!size) { setError(x, file ? 1006 : 87); return 0; }         // ERROR_FILE_INVALID: an empty file; no size
      const k = 0x320000 + 4 * maps.size; maps.set(k, { name, f: file && file.f, size, at: 0 }); setError(x, 0); return k;
    }],
    OpenFileMappingA: ['uup', (x, acc, inh, pName) => { const name = x.str(pName); for (const [k, m] of st.fileMaps || []) if (m.name === name) return k; setError(x, 2); return 0; }],
    MapViewOfFile: ['puuuu', (x, h, access, hi, lo, n) => {
      const m = st.fileMaps && st.fileMaps.get(h);
      if (!m) { setError(x, 6); return 0; }
      if (!m.f) return (m.at ||= kernel32.VirtualAlloc[1](x, 0, m.size)) + lo;
      const size = n || m.size - lo; if (lo + size > m.size) { setError(x, 5); return 0; }   // ERROR_ACCESS_DENIED
      const p = kernel32.VirtualAlloc[1](x, 0, size);
      if (m.f.bytes) x.write(p, m.f.bytes.subarray(lo, Math.min(lo + size, m.f.size)));
      (st.fileViews ||= new Map()).set(p, { f: m.f, lo, size, write: (access & 2) !== 0 });   // FILE_MAP_WRITE
      return p;
    }],
    UnmapViewOfFile: ['p', (x, p) => {
      const v = st.fileViews && st.fileViews.get(p >>> 0);
      if (v) { st.fileViews.delete(p >>> 0); flushView(x, p, v); kernel32.VirtualFree[1](x, p, 0, 0x8000); }
      return 1;
    }],
    FlushViewOfFile: ['pu', (x, p) => { const v = st.fileViews && st.fileViews.get(p >>> 0); if (v) flushView(x, p, v); return 1; }],
    // The first of several objects to be signalled: an event set, or a thread ended, as WaitForSingleObject.
    // Any of them (the first signalled), or with bWaitAll all of them at once -- StarCraft waits so for
    // its loads, and went on with the first one done, drawing a sprite not read yet.
    WaitForMultipleObjects: ['upiu', (x, n, hs, all, ms) => {
      const hs_ = Array.from({ length: n }, (_, i) => x.r32(hs + 4 * i));
      const ready = (h) => { const ev = st.events.get(h); return ev ? ev.set || (ev.mutex && ev.owner === x.lx.pid) : h >= 0x2000 && h < 0x3000 && x.lx.threadExits.has(h - 0x2000); };
      const take = (h) => { const ev = st.events.get(h); if (ev && ev.mutex) { ev.set = false; ev.owner = x.lx.pid; ev.count++; } else if (ev && ev.sem) ev.set = --ev.count > 0; else if (ev && !ev.manual) ev.set = false; };
      if (all) { if (hs_.every(ready)) { done(x); hs_.forEach(take); return 0; } }
      else for (let i = 0; i < n; i++) if (ready(hs_[i])) { done(x); take(hs_[i]); return i; }
      return parked(x, timedWait(x, ms), () => (all ? hs_.every(ready) : hs_.some(ready)));
    }],
  };
  // SYSTEMTIME: year, month, day of the week, day, hour, minute, second, millisecond.
  function putSystemTime(x, p, d) {
    [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDay(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()].forEach((v, i) => x.w16(p + 2 * i, v));
  }
  // WIN32_FIND_DATAA for a file of the disk: archive, its size, its name; a directory's attribute 10h, no size.
  function findFill(x, fd, name) {
    const dir = !st.disk.has(name) && st.diskDir(name);
    x.write(fd, new Uint8Array(320)); x.w32(fd, dir ? 0x10 : 0x20); x.w32(fd + 32, dir ? 0 : st.disk.has(name) ? st.disk.get(name).size : 0x10000);
    x.write(fd + 44, new TextEncoder().encode(st.nameOf(name).slice(0, 259) + '\0'));
  }
  // printf's formatting, the arguments read from `ap` on: %d %i %u %x %X %c %s %f %g %%, with flags,
  // width and precision (doubles take 8 bytes there, as cdecl's varargs lay them out).
  function formatC(x, f, ap) {
    let out = '';
    for (let i = 0; i < f.length; i++) {
      if (f[i] !== '%') { out += f[i]; continue; }
      const m = /^([-+ 0#]*)(\d*)(?:\.(\d+))?(l|h)?([diuxXcsfg%])/.exec(f.slice(i + 1));
      if (!m) { out += '%'; continue; }
      i += m[0].length;
      const [, flags, width, prec, , c] = m;
      let v;
      if (c === '%') v = '%';
      else if (c === 'f' || c === 'g') { v = x.f64(ap).toFixed(prec === undefined ? 6 : +prec); ap += 8; }
      else if (c === 's') { v = x.str(x.r32(ap)); if (prec !== undefined) v = v.slice(0, +prec); ap += x.abi.slot; }
      else if (c === 'c') { v = String.fromCharCode(x.r32(ap) & 255); ap += x.abi.slot; }
      else { const n = x.r32(ap); ap += x.abi.slot; v = c === 'x' ? n.toString(16) : c === 'X' ? n.toString(16).toUpperCase() : c === 'u' ? String(n) : String(n | 0); if (prec !== undefined && c !== 'c') v = v.padStart(+prec, '0'); }
      if (width) v = flags.includes('-') ? v.padEnd(+width) : v.padStart(+width, flags.includes('0') && c !== 's' ? '0' : ' ');
      out += v;
    }
    return out;
  }
  Object.assign(shared, { kernel32, formatC });
}
