// macos/ls-mem.js — libSystem's heap (malloc and its kin) and the memory and string functions of string.h.
//
// The heap: blocks carved from 1 MiB arenas that mmap gives, 16-byte aligned (malloc's quantum on macOS).
// Up to 2 KiB, a free list per 16-byte size; up to 256 KiB, per 4 KiB size; above, a mapping of its own,
// unmapped by free. The lists live in the address space's state (x.st().heap), so a fork's child has its own.

const BIG = 256 << 10, ARENA = 1 << 20;
const c16 = (n) => Math.max(16, Math.ceil(n / 16) * 16);

/** Adds the heap and string.h to `L`. */
export function addMem(x, L) {
  const H = () => x.st().heap;
  const mmap = (n) => {
    const r = x.sys(9, 0, n, 3, 0x22, -1, 0);                               // PROT_READ|WRITE, MAP_PRIVATE|ANONYMOUS
    return typeof r === 'number' && r > 0 ? r : 0;
  };
  x.heapInit = () => ({ next: 0, end: 0, free: new Map(), live: new Map(), big: new Set() });

  /** malloc(n): an address, 0 when the memory is gone (errno ENOMEM). */
  const malloc = x.malloc = (n) => {
    const h = H();
    if (n > BIG) {
      const size = Math.ceil(n / 4096) * 4096, a = mmap(size);
      if (!a) { x.errno(12); return 0; }
      h.live.set(a, size); h.big.add(a); return a;
    }
    const cls = n <= 2048 ? c16(n) : Math.ceil(n / 4096) * 4096;
    const list = h.free.get(cls);
    let a = list && list.length ? list.pop() : 0;
    if (!a) {
      if (h.next + cls > h.end) {
        const ar = mmap(ARENA);
        if (!ar) { x.errno(12); return 0; }
        h.next = ar; h.end = ar + ARENA;
      }
      a = h.next; h.next += cls;
    }
    h.live.set(a, cls);
    return a;
  };
  const free = x.free = (a) => {
    if (!a) return;
    const h = H(), size = h.live.get(a);
    if (size === undefined) {
      x.writeFd(2, `${x.progname()}(${x.lx.tgid ?? x.lx.pid}) malloc: *** error for object 0x${a.toString(16)}: pointer being freed was not allocated\n`);
      x.abort(); return;
    }
    h.live.delete(a);
    if (h.big.has(a)) { h.big.delete(a); x.sys(11, a, size); return; }
    let list = h.free.get(size); if (!list) h.free.set(size, list = []);
    list.push(a);
  };
  const realloc = (a, n) => {
    if (!a) return malloc(n);
    const old = H().live.get(a);
    if (old === undefined) { free(a); return 0; }
    const b = malloc(n || 1);
    if (!b) return 0;
    x.copy(b, a, Math.min(old, n || 1));
    free(a);
    return b;
  };
  /** An aligned block (posix_memalign, aligned_alloc, valloc): a mapping of its own, aligned past its page. */
  const aligned = (align, n) => {
    if (align <= 16) return malloc(n);
    const h = H(), size = Math.ceil((n + (align > 4096 ? align : 0)) / 4096) * 4096, raw = mmap(size);
    if (!raw) return 0;
    const a = Math.ceil(raw / align) * align;
    if (a !== raw) x.sys(11, raw, a - raw);                                  // the head before the alignment goes back
    h.live.set(a, size - (a - raw)); h.big.add(a);
    return a;
  };
  Object.assign(L, {
    malloc: (A) => malloc(A.p(0)),
    free: (A) => { free(A.p(0)); return 0; },
    calloc: (A) => { const n = A.p(0) * A.p(1), a = malloc(n); if (a) x.fill(a, 0, n); return a; },
    realloc: (A) => realloc(A.p(0), A.p(1)),
    reallocf: (A) => { const a = A.p(0), b = realloc(a, A.p(1)); if (!b && a) free(a); return b; },
    valloc: (A) => aligned(4096, A.p(0)),
    aligned_alloc: (A) => aligned(A.p(0), A.p(1)),
    posix_memalign: (A) => {
      const al = A.p(1);
      if (al < 8 || (al & (al - 1))) return 22;                              // EINVAL
      const a = aligned(al, A.p(2)); if (!a) return 12;
      x.w64(A.p(0), a); return 0;
    },
    malloc_size: (A) => H().live.get(A.p(0)) ?? 0,
    malloc_good_size: (A) => c16(A.p(0)),
  });

  // ---- memory ----
  const memset = (A) => { x.fill(A.p(0), A.i(1) & 0xff, A.p(2)); return A.p(0); };
  const memmove = (A) => { x.copy(A.p(0), A.p(1), A.p(2)); return A.p(0); };
  const memcmp = (a, b, n) => {
    const p = x.bytes(a, n), q = x.bytes(b, n);
    for (let i = 0; i < n; i++) if (p[i] !== q[i]) return p[i] - q[i];
    return 0;
  };
  const pattern = (w) => (A) => {
    const d = A.p(0), pat = x.bytes(A.p(1), w), n = A.p(2), b = new Uint8Array(n);
    for (let i = 0; i < n; i++) b[i] = pat[i % w];
    x.write(d, b); return 0;
  };
  Object.assign(L, {
    memcpy: memmove, memmove, __memcpy_chk: memmove, __memmove_chk: memmove,
    memset, __memset_chk: memset,
    bzero: (A) => { x.fill(A.p(0), 0, A.p(1)); return 0; },
    __bzero: (A) => { x.fill(A.p(0), 0, A.p(1)); return 0; },
    bcopy: (A) => { x.copy(A.p(1), A.p(0), A.p(2)); return 0; },
    memcmp: (A) => memcmp(A.p(0), A.p(1), A.p(2)),
    bcmp: (A) => (memcmp(A.p(0), A.p(1), A.p(2)) ? 1 : 0),
    memchr: (A) => { const a = A.p(0), c = A.i(1) & 0xff, b = x.bytes(a, A.p(2)), i = b.indexOf(c); return i < 0 ? 0 : a + i; },
    memccpy: (A) => {
      const d = A.p(0), s = A.p(1), c = A.i(2) & 0xff, b = x.bytes(s, A.p(3)), i = b.indexOf(c);
      x.write(d, i < 0 ? b : b.subarray(0, i + 1)); return i < 0 ? 0 : d + i + 1;
    },
    memset_pattern4: pattern(4), memset_pattern8: pattern(8), memset_pattern16: pattern(16),
  });

  // ---- strings: byte strings (one char per byte) read whole, written back with their NUL ----
  const S = (a) => x.str(a);
  const put = (a, s) => { x.putStr(a, s); return a; };
  const strncpy = (A) => {
    const d = A.p(0), n = A.p(2), s = x.str(A.p(1), n), b = new Uint8Array(n);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
    x.write(d, b); return d;
  };
  const strcat = (A) => { const d = A.p(0); put(d + x.strlen(d), S(A.p(1))); return d; };
  const strncat = (A) => { const d = A.p(0); put(d + x.strlen(d), x.str(A.p(1), A.p(2))); return d; };
  const strlcpy = (A) => {
    const d = A.p(0), s = S(A.p(1)), n = A.p(2);
    if (n) put(d, s.slice(0, n - 1));
    return s.length;
  };
  const strlcat = (A) => {
    const d = A.p(0), s = S(A.p(1)), n = A.p(2), dl = x.str(d, n).length;
    if (dl === n) return n + s.length;
    put(d + dl, s.slice(0, n - dl - 1));
    return dl + s.length;
  };
  const cmp = (a, b) => { for (let i = 0; ; i++) { const p = i < a.length ? a.charCodeAt(i) : 0, q = i < b.length ? b.charCodeAt(i) : 0; if (p !== q || !p) return p - q; } };
  const low = (s) => s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
  const strchr = (A) => { const a = A.p(0), c = A.i(1) & 0xff, s = S(a); if (!c) return a + s.length; const i = s.indexOf(String.fromCharCode(c)); return i < 0 ? 0 : a + i; };
  const strrchr = (A) => { const a = A.p(0), c = A.i(1) & 0xff, s = S(a); if (!c) return a + s.length; const i = s.lastIndexOf(String.fromCharCode(c)); return i < 0 ? 0 : a + i; };
  const span = (s, set, inSet) => { let i = 0; while (i < s.length && set.includes(s[i]) === inSet) i++; return i; };
  const dup = (s) => { const a = malloc(s.length + 1); if (a) put(a, s); return a; };
  /** strtok's and strsep's word: [start, end of the token, next] in `s` from `i`. */
  const strtok = (a, delim, saveAt) => {
    if (!a) a = x.r64(saveAt);
    if (!a) return 0;
    const s = S(a), d = S(delim), i = span(s, d, true);
    if (i === s.length) { x.w64(saveAt, 0); return 0; }
    const j = i + span(s.slice(i), d, false);
    if (j < s.length) { x.w8(a + j, 0); x.w64(saveAt, a + j + 1); } else x.w64(saveAt, 0);
    return a + i;
  };
  Object.assign(L, {
    strlen: (A) => x.strlen(A.p(0)),
    strnlen: (A) => x.str(A.p(0), A.p(1)).length,
    strcpy: (A) => put(A.p(0), S(A.p(1))), __strcpy_chk: (A) => put(A.p(0), S(A.p(1))),
    stpcpy: (A) => { const s = S(A.p(1)); put(A.p(0), s); return A.p(0) + s.length; },
    __stpcpy_chk: (A) => { const s = S(A.p(1)); put(A.p(0), s); return A.p(0) + s.length; },
    strncpy, __strncpy_chk: strncpy,
    stpncpy: (A) => { const s = x.str(A.p(1), A.p(2)); strncpy(A); return A.p(0) + s.length; },
    strcat, __strcat_chk: strcat, strncat, __strncat_chk: strncat,
    strlcpy, __strlcpy_chk: strlcpy, strlcat, __strlcat_chk: strlcat,
    strcmp: (A) => cmp(S(A.p(0)), S(A.p(1))),
    strncmp: (A) => cmp(x.str(A.p(0), A.p(2)), x.str(A.p(1), A.p(2))),
    strcoll: (A) => cmp(S(A.p(0)), S(A.p(1))),
    strcasecmp: (A) => cmp(low(S(A.p(0))), low(S(A.p(1)))),
    strncasecmp: (A) => cmp(low(x.str(A.p(0), A.p(2))), low(x.str(A.p(1), A.p(2)))),
    strchr, index: strchr, strrchr, rindex: strrchr,
    strstr: (A) => { const a = A.p(0), i = S(a).indexOf(S(A.p(1))); return i < 0 ? 0 : a + i; },
    strcasestr: (A) => { const a = A.p(0), i = low(S(a)).indexOf(low(S(A.p(1)))); return i < 0 ? 0 : a + i; },
    strnstr: (A) => { const a = A.p(0), i = x.str(a, A.p(2)).indexOf(S(A.p(1))); return i < 0 ? 0 : a + i; },
    strpbrk: (A) => { const a = A.p(0), s = S(a), set = S(A.p(1)), i = span(s, set, false); return i < s.length ? a + i : 0; },
    strspn: (A) => span(S(A.p(0)), S(A.p(1)), true),
    strcspn: (A) => span(S(A.p(0)), S(A.p(1)), false),
    strdup: (A) => dup(S(A.p(0))),
    strndup: (A) => dup(x.str(A.p(0), A.p(1))),
    strtok: (A) => strtok(A.p(0), A.p(1), x.strtokSave),
    strtok_r: (A) => strtok(A.p(0), A.p(1), A.p(2)),
    strsep: (A) => {
      const at = A.p(0), a = x.r64(at);
      if (!a) return 0;
      const s = S(a), j = span(s, S(A.p(1)), false);
      if (j < s.length) { x.w8(a + j, 0); x.w64(at, a + j + 1); } else x.w64(at, 0);
      return a;
    },
  });
  x.dup = dup;
}
