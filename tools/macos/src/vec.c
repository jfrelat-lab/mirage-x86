// vec: loops clang vectorizes for its default macOS target (a Penryn: SSSE3 and SSE4.1) -- floor/ceil/
// trunc/rint/nearbyint (ROUNDSD/ROUNDPS), 32-bit multiplies (PMULLD), signed and unsigned min/max
// (PMINSD, PMAXUD, ...), widening loads (PMOVZX/PMOVSX), selects (BLENDVPS, PBLENDVB), byte swaps and
// shuffles (PSHUFB), lane inserts and extracts (PINSRD, PEXTRD), horizontal sums, compares of 64-bit
// lanes (PCMPEQQ), saturating packs (PACKUSDW), dot products. Each prints its results, so a wrong lane shows.
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include <math.h>

#define N 64
static float fa[N], fb[N], fr[N];
static double da[N], dr[N];
static int32_t ia[N], ib[N], ir[N];
static uint32_t ua[N], ub[N], ur[N];
static uint8_t b8[N], r8[N];
static int16_t s16[N];
static uint16_t u16[N];
static int8_t s8[N];
static int64_t qa[N], qb[N];

__attribute__((noinline)) static void rounding(void) {
  for (int i = 0; i < N; i++) dr[i] = floor(da[i]) + 10 * ceil(da[i]) + 100 * trunc(da[i]) + 1000 * rint(da[i]);
  for (int i = 0; i < N; i++) fr[i] = floorf(fa[i]) - ceilf(fb[i]) + nearbyintf(fa[i] * 0.5f) + truncf(fb[i] * 3);
}
__attribute__((noinline)) static void ints(void) {
  for (int i = 0; i < N; i++) ir[i] = ia[i] * ib[i] + (ia[i] < ib[i] ? ia[i] : ib[i]) - (ia[i] > ib[i] ? ia[i] : ib[i]);
  for (int i = 0; i < N; i++) ur[i] = (ua[i] < ub[i] ? ua[i] : ub[i]) ^ (ua[i] > ub[i] ? ua[i] : ub[i]) * 3;
  for (int i = 0; i < N; i++) s8[i] = (int8_t)(b8[i] > 100 ? b8[i] : (int8_t)b8[i] < -50 ? -50 : b8[i] - 100);
}
__attribute__((noinline)) static void widen(void) {
  for (int i = 0; i < N; i++) ir[i] = b8[i] + s16[i] + u16[i] * 2;
  for (int i = 0; i < N; i++) qa[i] = (int64_t)ia[i] * 7 + s8[i];
}
__attribute__((noinline)) static void selects(void) {
  for (int i = 0; i < N; i++) fr[i] = fa[i] > fb[i] ? fa[i] * 2 : fb[i] - 1;
  for (int i = 0; i < N; i++) r8[i] = b8[i] > (uint8_t)(i * 3) ? b8[i] : (uint8_t)~b8[i];
}
__attribute__((noinline)) static void swaps(void) {
  for (int i = 0; i < N; i++) ur[i] = __builtin_bswap32(ua[i]);
  for (int i = 0; i < N / 4; i++) for (int k = 0; k < 4; k++) r8[4 * i + k] = b8[4 * i + 3 - k] ^ 0x5a;
}
__attribute__((noinline)) static uint16_t packs(int i) {
  int v = ia[i] / 4096;
  return v < 0 ? 0 : v > 65535 ? 65535 : v;
}
__attribute__((noinline)) static int eq64(void) {
  int n = 0;
  for (int i = 0; i < N; i++) n += qa[i] == qb[i];
  return n;
}
__attribute__((noinline)) static float dot(void) {
  float s = 0;
  for (int i = 0; i < N; i++) s += fa[i] * fb[i];
  return s;
}
__attribute__((noinline)) static long hsum(void) {
  long s = 0;
  for (int i = 0; i < N; i++) s += (long)ia[i] * ib[i];
  return s;
}
__attribute__((noinline)) static int any_zero(const uint8_t *p) {   // a zero byte anywhere in 16
  uint64_t a, b; memcpy(&a, p, 8); memcpy(&b, p + 8, 8);
  return ((a - 0x0101010101010101ull) & ~a & 0x8080808080808080ull) || ((b - 0x0101010101010101ull) & ~b & 0x8080808080808080ull);
}

static uint32_t sum32(const void *p, int n) { const uint8_t *b = p; uint32_t h = 2166136261u; for (int i = 0; i < n; i++) h = (h ^ b[i]) * 16777619u; return h; }

int main(void) {
  uint32_t seed = 12345;
  for (int i = 0; i < N; i++) {
    seed = seed * 1103515245 + 12345;
    ia[i] = (int32_t)seed; ib[i] = (int32_t)(seed * 2654435761u) >> (i % 17);
    ua[i] = seed ^ 0xdeadbeef; ub[i] = seed * 3;
    b8[i] = (uint8_t)(seed >> 13); s16[i] = (int16_t)(seed >> 7); u16[i] = (uint16_t)(seed >> 3);
    fa[i] = (float)((int32_t)seed % 20001) / 64.0f; fb[i] = (float)((int32_t)(seed >> 3) % 3001) / 7.0f;
    da[i] = (i & 1 ? -1 : 1) * (i / 4.0 + (i % 3 == 0 ? 0.5 : 0.25));
    qb[i] = i % 3 ? (int64_t)ia[i] * 7 : -1;
  }
  da[0] = -0.0; da[1] = 2.5; da[2] = -2.5; da[3] = 1e300; da[4] = 4503599627370497.0; da[5] = -0.5;
  rounding();
  printf("rounding: %08x %08x  %g %g %g %g %g %g\n", sum32(dr, sizeof dr), sum32(fr, sizeof fr), dr[0], dr[1], dr[2], dr[5], fr[1], fr[7]);
  ints();
  printf("ints: %08x %08x %08x  %d %u %d\n", sum32(ir, sizeof ir), sum32(ur, sizeof ur), sum32(s8, sizeof s8), ir[3], ur[5], s8[9]);
  widen();
  printf("widen: %08x %08x  %d %lld\n", sum32(ir, sizeof ir), sum32(qa, sizeof qa), ir[11], (long long)qa[13]);
  selects();
  printf("selects: %08x %08x  %g %u\n", sum32(fr, sizeof fr), sum32(r8, sizeof r8), fr[2], r8[17]);
  swaps();
  printf("swaps: %08x %08x  %08x\n", sum32(ur, sizeof ur), sum32(r8, sizeof r8), ur[1]);
  uint32_t ps = 0; for (int i = 0; i < N; i++) ps = ps * 31 + packs(i);
  printf("packs: %08x\n", ps);
  printf("eq64: %d\n", eq64());
  printf("dot: %a\n", dot());
  printf("hsum: %ld\n", hsum());
  uint8_t buf[16]; memset(buf, 'x', 16);
  int z1 = any_zero(buf); buf[11] = 0; int z2 = any_zero(buf);
  printf("any_zero: %d %d\n", z1, z2);
  return 0;
}
