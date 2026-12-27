/* bionic-oracle.c -- the calls of tools/android/bionic-cases.mjs made to Android's own libc and libm (tools/test-bionic.mjs
 * --capture builds and runs it in Docker). No header: compiled by a Linux gcc, linked to bionic's libc.so.
 *
 * argv[1] is a list of records: 'G' starts a group (memory cleared), 'M' addr len bytes, 'C' a call: its name in 24 bytes,
 * the kind of its result, its words (each a kind and a value: 0 as it is, 1 the result of the group's nth call, 2 the
 * comparison function) and the memory to show after it. A line a call: eax edx st0 errno, the string at eax, the memory. */
typedef unsigned u32; typedef unsigned char u8;
extern void *mmap(void *, u32, int, int, int, int), *dlsym(void *, const char *), *memset(void *, int, u32), *memcpy(void *, const void *, u32);
extern int open(const char *, int, ...), read(int, void *, u32), close(int), write(int, const void *, u32), *__errno(void);
extern void exit(int);
#define W u32
typedef unsigned long long (*Fi)(W,W,W,W,W,W,W,W,W,W,W,W,W,W,W,W,W,W,W,W);
typedef double (*Fd)(W,W,W,W,W,W,W,W,W,W,W,W,W,W,W,W,W,W,W,W);
#define ARGS w[0],w[1],w[2],w[3],w[4],w[5],w[6],w[7],w[8],w[9],w[10],w[11],w[12],w[13],w[14],w[15],w[16],w[17],w[18],w[19]

static u8 in[8 << 20], out[8 << 20]; static u32 n;
static void hex(u32 v, int digits) { while (digits--) out[n++] = "0123456789abcdef"[(v >> (4 * digits)) & 15]; }
static void bytes(const u8 *p, u32 len) { out[n++] = ' '; while (len--) hex(*p++, 2); }
static int compare(const int *a, const int *b) { return *a < *b ? -1 : *a > *b; }

static int start(int argc, char **argv) {
  u32 size = 0, got, results[64], calls = 0; int fd = open(argv[1], 0);
  u8 *p = in, *arena = mmap((void *)0x20000000, 1 << 16, 3, 0x32, -1, 0);
  while ((int)(got = read(fd, in + size, sizeof in - size)) > 0) size += got;
  close(fd);
  while (p < in + size) switch (*p++) {
    case 'G': memset(arena, 0, 1 << 16); calls = 0; break;
    case 'M': { u32 h[2]; memcpy(h, p, 8); memcpy((void *)h[0], p + 8, h[1]); p += 8 + h[1]; break; }
    case 'C': {
      u32 w[20], k, i, h[2]; void *fn = dlsym((void *)-1, (char *)p); char kind = p[24];
      double d = 0; unsigned long long r = 0; memset(w, 0, sizeof w); memcpy(&k, p + 25, 4); p += 29;
      for (i = 0; i < k; i++, p += 8) { memcpy(h, p, 8); w[i] = h[0] == 1 ? results[h[1]] : h[0] == 2 ? (u32)compare : h[1]; }
      if (!fn) { memcpy(out + n, "missing", 7); n += 7; }
      else {
        *__errno() = 0;
        if (kind == 'd') d = ((Fd)fn)(ARGS); else r = ((Fi)fn)(ARGS);
        i = *__errno(); results[calls] = (u32)r;
        hex((u32)r, 8); out[n++] = ' '; hex((u32)(r >> 32), 8); out[n++] = ' '; memcpy(h, &d, 8); hex(h[1], 8); hex(h[0], 8); out[n++] = ' '; hex(i, 2);
        if (kind == 's' && (u32)r) { const u8 *s = (u8 *)(u32)r; u32 l = 0; while (s[l]) l++; bytes(s, l); }
      }
      calls++; memcpy(&k, p, 4); p += 4;
      while (k--) { memcpy(h, p, 8); p += 8; bytes((u8 *)h[0], h[1]); }
      out[n++] = '\n'; break;
    }
    default: exit(9);
  }
  for (got = 0; got < n;) got += write(1, out + got, n - got);
  return 0;
}

extern void __libc_init(void *, void (*)(void), int (*)(int, char **), void *);
static void *none[4];
void begin(void *raw) { __libc_init(raw, 0, start, none); }
__asm__(".globl _start\n_start: xorl %ebp,%ebp\n movl %esp,%eax\n andl $-16,%esp\n subl $12,%esp\n pushl %eax\n call begin\n hlt\n");
