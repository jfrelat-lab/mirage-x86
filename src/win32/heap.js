// heap.js — the process heap of MIRAGE-WIN32 and MIRAGE-WIN64 (HeapAlloc, malloc, the loader's own lists),
// moved out of src/win32/index.js's loader so that both loaders lay the same heap out. `unit` is the block
// alignment and header size: 8 for a 32-bit process (as it always was), 16 for a 64-bit one (x64's
// HeapAlloc returns 16-byte aligned blocks: MOVAPS on them is the compilers' right). A block's size is the
// 4 bytes at p - 8 in both.
//
// The heap: blocks of `unit` multiples, each after a `unit`-byte header holding its size, a block freed
// kept on a list by size and handed out again. Its first segment runs from 140000h to the image (as
// XP's does, below the program); then segments of 256 MiB from 10000000h. A program that frees what
// it allocates (.kkrieger's texture generator, megabytes at a time) stays in the memory it had; with
// no reuse and no bound the heap grew into the image at 400000h and overwrote the program.
// Blocks above XP's VirtualMemoryThreshold (7F000h, 508 KiB) have pages of their own, from 20000000h,
// as XP gives them: freed, the pages go back to the machine and the span joins its free neighbours, to
// be handed out again first fit. A GameMaker game loading a room allocates tens of megabytes of buffers
// of sizes that never repeat; kept on the lists by size, they ran the machine out of memory a minute
// into the Undertale demo. Smaller blocks stay readable once freed, as in XP's heap: Diablo reads one
// after freeing it (from 64 KiB, its pages read as zeros and it called address 4).
// `high`: a program that says it takes addresses above 2 GiB (IMAGE_FILE_LARGE_ADDRESS_AWARE) has 4 GiB of
// them on 64-bit Windows, and its large blocks go on at 80000000h once the first 256 MiB are full:
// Unity 5's players say so, and Unitystation's sprites need more.
// A program whose image is in that range (Unreal Tournament's is at 10900000h) has the segment cut
// around it: grown into it, the heap -- Direct3D 7's textures, hundreds of mipmap levels -- wrote over
// the program's data, and its allocator's vtable read as zero.

const PAGE = 0x1000;
export const HEAP_BASE = 0x00140000;
const HEAP_SIZE = 0x01000000;

/** The heap of a process whose image is at `base` (`sizeImage` long): { heapAlloc, heapFree, heapSize }. */
export function makeHeap(lx, base, sizeImage, { unit = 8, who = 'mirage-win32', high = false } = {}) {
  const H = unit;
  const imageEnd = base + Math.ceil(sizeImage / PAGE) * PAGE;
  const around = (a, b) => (base < b && imageEnd > a ? [[a, base], [imageEnd, b]].filter(([s, e]) => e - s >= 0x100000) : [[a, b]]);
  const segments = [[HEAP_BASE, Math.min(HEAP_BASE + HEAP_SIZE, base > HEAP_BASE ? base : HEAP_BASE + HEAP_SIZE)], ...around(0x10000000, 0x20000000)];
  const BIG = 0x7f000, BIG_BASE = 0x20000000, BIG_END = 0x30000000, HIGH = high ? [[0x80000000, 0xb0000000]] : [];
  for (const [a, b] of [...segments, [BIG_BASE, BIG_END], ...HIGH]) lx.lazy.push([a, b]);
  let seg = 0, heapNext = HEAP_BASE + H;
  const freeBySize = new Map();
  const bigFree = [[BIG_BASE, BIG_END], ...HIGH.map((s) => [...s])];                             // free spans, by address
  const hw32 = (va, v) => lx.wrBytes(va, Uint8Array.of(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255));
  const hr32 = (va) => { const b = lx.rdBytes(va, 4); return (b[0] | b[1] << 8 | b[2] << 16 | b[3] << 24) >>> 0; };
  const bigAlloc = (size) => {
    const len = Math.ceil((size + 16) / PAGE) * PAGE, i = bigFree.findIndex(([a, b]) => b - a >= len);
    if (i < 0) throw new Error(`${who}: the heap is full (${size} bytes asked)`);
    const a = bigFree[i][0];
    if (bigFree[i][1] - a === len) bigFree.splice(i, 1); else bigFree[i][0] += len;
    hw32(a + 8, size);
    return a + 16;
  };
  const bigRelease = (p) => {
    const a = p - 16, b = a + Math.ceil((heapSize(p) + 16) / PAGE) * PAGE;
    lx.release(a, b, false);                                         // still reserved: touched again, zeros
    let i = bigFree.findIndex(([s]) => s > a); if (i < 0) i = bigFree.length;
    bigFree.splice(i, 0, [a, b]);
    if (i + 1 < bigFree.length && bigFree[i + 1][0] === b) bigFree[i][1] = bigFree.splice(i + 1, 1)[0][1];
    if (i > 0 && bigFree[i - 1][1] === a) bigFree[i - 1][1] = bigFree.splice(i, 1)[0][1];
  };
  // Freed blocks from 64 KiB up to the big ones', by address, joined with their free neighbours: one is
  // handed out first fit, split when what is left is itself as large. GameMaker Studio 2's runner
  // (Deltarune) allocates and frees hundreds of megabytes of 128-500 KiB buffers whose sizes never
  // repeat while it loads; reused only at their own size, they filled the heap.
  const MID = 0x10000, midFree = [];
  const midPut = (p, size) => {
    let i = midFree.findIndex(([q]) => q > p); if (i < 0) i = midFree.length;
    midFree.splice(i, 0, [p, size]);
    const join = (k) => { const [a, s] = midFree[k], [b, t] = midFree[k + 1]; if (a + s + H !== b) return false; midFree[k][1] = s + H + t; hw32(a - 8, s + H + t); midFree.splice(k + 1, 1); return true; };
    if (i + 1 < midFree.length) join(i);
    if (i > 0) join(i - 1);
  };
  const midTake = (size) => {
    const i = midFree.findIndex(([, s]) => s >= size);
    if (i < 0) return 0;
    const [p, s] = midFree.splice(i, 1)[0];
    if (s - size - H >= MID) { hw32(p - 8, size); hw32(p + size + H - 8, s - size - H); midPut(p + size + H, s - size - H); }
    return p;
  };
  const heapAlloc = (n) => {
    const size = Math.ceil(Math.max(n, 1) / H) * H, free = freeBySize.get(size);
    if (size >= BIG) return bigAlloc(size);
    if (size >= MID) { const p = midTake(size); if (p) return p; }
    if (free && free.length) return free.pop();
    while (heapNext + size > segments[seg][1]) {
      if (++seg >= segments.length) throw new Error(`${who}: the heap is full (${n} bytes asked)`);
      heapNext = segments[seg][0] + H;
    }
    const p = heapNext; heapNext += size + H;
    hw32(p - 8, size);
    return p;
  };
  const heapSize = (p) => (p ? hr32((p >>> 0) - 8) : 0);
  const heapFree = (p) => {
    if (!p) return;
    p >>>= 0;                                                        // above 2 GiB, a pointer may come signed
    if ((p >= BIG_BASE && p < BIG_END) || HIGH.some(([a, b]) => p >= a && p < b)) { bigRelease(p); return; }
    const size = heapSize(p);
    if (size >= MID) { midPut(p, size); return; }
    if (!freeBySize.has(size)) freeBySize.set(size, []);
    freeBySize.get(size).push(p);
  };
  return { heapAlloc, heapFree, heapSize };
}
