// sha256: 32-bit rotates and adds over a 1 MiB buffer, and a CRC-32 of the same bytes.
#include <stdio.h>
#include <stdint.h>
#include <string.h>
static const uint32_t K[64] = {
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,
  0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,
  0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,
  0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2 };
#define R(x, n) (((x) >> (n)) | ((x) << (32 - (n))))
static void block(uint32_t h[8], const uint8_t *p) {
  uint32_t w[64], a, b, c, d, e, f, g, k;
  for (int i = 0; i < 16; i++) w[i] = (uint32_t)p[4*i] << 24 | p[4*i+1] << 16 | p[4*i+2] << 8 | p[4*i+3];
  for (int i = 16; i < 64; i++) w[i] = w[i-16] + (R(w[i-15],7) ^ R(w[i-15],18) ^ (w[i-15] >> 3)) + w[i-7] + (R(w[i-2],17) ^ R(w[i-2],19) ^ (w[i-2] >> 10));
  a = h[0]; b = h[1]; c = h[2]; d = h[3]; e = h[4]; f = h[5]; g = h[6]; k = h[7];
  for (int i = 0; i < 64; i++) {
    uint32_t t1 = k + (R(e,6) ^ R(e,11) ^ R(e,25)) + ((e & f) ^ (~e & g)) + K[i] + w[i];
    uint32_t t2 = (R(a,2) ^ R(a,13) ^ R(a,22)) + ((a & b) ^ (a & c) ^ (b & c));
    k = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
  }
  h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += k;
}
static void sha256(const uint8_t *m, size_t n, uint8_t out[32]) {
  uint32_t h[8] = { 0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19 };
  size_t i = 0; for (; i + 64 <= n; i += 64) block(h, m + i);
  uint8_t t[128] = {0}; size_t r = n - i; memcpy(t, m + i, r); t[r] = 0x80;
  size_t L = r < 56 ? 64 : 128; uint64_t bits = (uint64_t)n * 8;
  for (int j = 0; j < 8; j++) t[L - 1 - j] = (uint8_t)(bits >> (8 * j));
  block(h, t); if (L == 128) block(h, t + 64);
  for (int j = 0; j < 8; j++) for (int b = 0; b < 4; b++) out[4*j+b] = (uint8_t)(h[j] >> (24 - 8*b));
}
static uint32_t crc32(const uint8_t *p, size_t n) {
  uint32_t c = 0xffffffff; while (n--) { c ^= *p++; for (int k = 0; k < 8; k++) c = c >> 1 ^ (0xedb88320 & -(c & 1)); } return ~c;
}
static uint8_t buf[1 << 18];
int main(void) {
  uint8_t d[32];
  sha256((const uint8_t *)"abc", 3, d); for (int i = 0; i < 32; i++) printf("%02x", d[i]); puts("  abc");
  sha256((const uint8_t *)"", 0, d); for (int i = 0; i < 32; i++) printf("%02x", d[i]); puts("  (empty)");
  uint64_t s = 1; for (size_t i = 0; i < sizeof buf; i++) { s = s * 6364136223846793005ULL + 1442695040888963407ULL; buf[i] = (uint8_t)(s >> 56); }
  sha256(buf, sizeof buf, d); for (int i = 0; i < 32; i++) printf("%02x", d[i]); puts("  256 KiB");
  printf("crc32 %08x\n", crc32(buf, sizeof buf));
  return 0;
}
