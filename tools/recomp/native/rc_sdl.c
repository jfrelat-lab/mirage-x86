/* rc_sdl.c -- the native platform of tools/recomp: the same generated C that PRISM compiles, built
   with clang against this file and SDL2. It is the reference that separates the translator's bugs
   from PRISM's: if this matches MIRAGE's frames and PRISM does not, the fault is PRISM's.

   What it supplies (rc.h): guest memory as a 1 MiB + 64 KB array, the VGA DAC behind ports
   3C7h-3C9h (six bits, as MIRAGE's src/bios.js keeps it), the video mode number, and port 60h,
   which the intros poll once per frame (rc.h turns INT 16h's key check and a frame point of a
   program that never polls into the same read) -- so that is where a frame is taken: written raw (64,000 pixels + 768 DAC bytes) for the harness to hash, written as
   a PPM for a person to look at, or shown in an SDL window.

     rc_<name> [--frames=N] [--key=156] [--dump=dir] [--ppm=dir --shots=1,84] [--window] [--quiet] [--memdump=N,file]

   Prints one line per frame: index, guest instruction count at the poll, host milliseconds since the
   previous poll. After N frames the poll answers ESC (1), so the intro leaves by its own exit path. */
#include <SDL.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "../rc.h"

unsigned char rc_mem[0x110000];
/* The planar VGA's planes, CRTC, attribute registers and whether A000 is them (rc.h RC_PLANAR; 0 without it). */
extern unsigned char *rc_vptr[4];
#ifdef RC_TRACE_ON
double rc_trFrom, rc_trTo;          /* RC_TRACE=from,to in the environment */
#endif
static unsigned char dac[768];
static int dacW, dacR, latchW, latchR, mode = 3;
static int frames = 30, key = 0x9c, frame, quiet, every = 1, window, shotList[64], nShots;
static const char *dumpDir, *ppmDir, *memPath;
static int memFrame = -1;                 /* --memdump=N,file: the low megabyte at frame N, to diff against MIRAGE's */
static SDL_Window *win;
static SDL_Renderer *ren;
static SDL_Texture *tex;
static Uint64 last, start, shown;
int rc_play;                      /* no options: a window, the real clock, the keyboard, until Esc */
static int scan = 0x9c;           /* the last key's scancode, port 60h's answer in the play mode */
static int fps = 60;              /* the pictures shown a second at most (--fps=N): the program keeps its own pace */
double rc_seconds(void) { return (double)(SDL_GetPerformanceCounter() - start) / (double)SDL_GetPerformanceFrequency(); }

void rc_out(int port, int v) {
  v &= 0xff;
  if (port == 0x3c8) { dacW = v; latchW = 0; }
  else if (port == 0x3c7) { dacR = v; latchR = 0; }
  else if (port == 0x3c9) { dac[dacW * 3 + latchW] = v & 0x3f; if (++latchW == 3) { latchW = 0; dacW = (dacW + 1) & 0xff; } }
}

/* The pixel at i (0..63999) as a DAC index: mode 13h's byte, or (rc_video 1) CGA's two bits through
   the attribute registers, B800's even lines first, then the odd ones at 2000h. */
static int pixel(int i) {
  if (rc_video == 1) {
    int x = i % 320, y = i / 320, b = rc_mem[0xb8000 + (y & 1) * 0x2000 + (y >> 1) * 80 + (x >> 2)];
    return rc_atc[(b >> (6 - 2 * (x & 3))) & 3] & 0x3f;
  }
  return rc_mem[0xa0000 + i];
}

static void present(void) {
  Uint32 pal[256], *px;
  int pitch, i;
  SDL_Event e;
  for (i = 0; i < 256; i++) {
    int r = dac[i * 3], g = dac[i * 3 + 1], b = dac[i * 3 + 2];
    pal[i] = 0xff000000u | (Uint32)((r << 2 | r >> 4) << 16) | (Uint32)((g << 2 | g >> 4) << 8) | (Uint32)(b << 2 | b >> 4);
  }
  SDL_LockTexture(tex, NULL, (void **)&px, &pitch);
  for (i = 0; i < 64000; i++) px[(i / 320) * (pitch / 4) + i % 320] = pal[pixel(i)];
  SDL_UnlockTexture(tex);
  SDL_RenderClear(ren);
  SDL_RenderCopy(ren, tex, NULL, NULL);
  SDL_RenderPresent(ren);
  while (SDL_PollEvent(&e)) {
    if (e.type == SDL_QUIT || (e.type == SDL_KEYDOWN && e.key.keysym.sym == SDLK_ESCAPE)) { frames = frame; scan = 1; }
    else if (e.type == SDL_KEYDOWN) scan = 0x39;              /* any other key: the space bar's make code */
    else if (e.type == SDL_KEYUP) scan = 0xb9;
  }
}

static void writeFrame(const char *dir, int n, int ppm) {
  char path[1024];
  FILE *f;
  int i;
  snprintf(path, sizeof path, ppm ? "%s/f%04d.ppm" : "%s/f%04d.bin", dir, n);
  f = fopen(path, "wb");
  if (!f) { perror(path); exit(2); }
  if (!ppm && rc_vptr[0] && *(int *)rc_vptr[3]) {   /* the planes and what draws them, then the DAC (oracle.mjs planarFrame) */
    fwrite(rc_vptr[0], 1, 0x40000, f); fwrite(rc_vptr[1], 1, 0x19, f); fwrite(rc_atc, 1, 16, f); fwrite(rc_vptr[2], 1, 5, f); fwrite(rc_mem + 0x449, 1, 1, f);
    fwrite(dac, 1, 768, f);
  }
  else if (!ppm && rc_video == 1) { fwrite(rc_mem + 0xb8000, 1, 0x4000, f); fwrite(rc_atc, 1, 16, f); fwrite(rc_mem + 0x449, 1, 1, f); }
  else if (!ppm && (rc_mem[0x449] <= 3 || rc_mem[0x449] == 7)) {   /* a text mode: B800's 32 KB, then zeros (oracle.mjs textFrame) */
    static const unsigned char zero[64000 - 0x8000];
    fwrite(rc_mem + 0xb8000, 1, 0x8000, f); fwrite(zero, 1, sizeof zero, f); fwrite(dac, 1, 768, f);
  }
  else if (!ppm) { fwrite(rc_mem + 0xa0000, 1, 64000, f); fwrite(dac, 1, 768, f); }
  else {
    fprintf(f, "P6\n320 200\n255\n");
    for (i = 0; i < 64000; i++) {
      const unsigned char *c = dac + pixel(i) * 3;
      unsigned char rgb[3] = { (unsigned char)(c[0] << 2 | c[0] >> 4), (unsigned char)(c[1] << 2 | c[1] >> 4), (unsigned char)(c[2] << 2 | c[2] >> 4) };
      fwrite(rgb, 1, 3, f);
    }
  }
  fclose(f);
}

int rc_in(int port) {
  if (port == 0x3c9) { int v = dac[dacR * 3 + latchR]; if (++latchR == 3) { latchR = 0; dacR = (dacR + 1) & 0xff; } return v; }
  if (port != 0x60) return 0xff;
  if (rc_play) {                  /* the picture shown at most `fps` times a second, whatever the polling */
    Uint64 now = SDL_GetPerformanceCounter();
    if (now - shown >= SDL_GetPerformanceFrequency() / fps) { shown = now; frame++; present(); }   /* a picture shown is a frame */
    return scan;
  }
  {
    Uint64 now = SDL_GetPerformanceCounter();
    double ms = last ? (double)(now - last) * 1000.0 / (double)SDL_GetPerformanceFrequency() : 0;
    int i;
    frame++;
    if (frame % every && frame < frames) return key;   /* --every=K: only each K-th poll is a frame */
    if (dumpDir) writeFrame(dumpDir, frame, 0);
    if (frame == memFrame) { FILE *f = fopen(memPath, "wb"); if (f) { fwrite(rc_mem, 1, 0x100000, f); fclose(f); } }
    for (i = 0; i < nShots; i++) if (shotList[i] == frame && ppmDir) writeFrame(ppmDir, frame, 1);
    if (window) present();
    if (!quiet) printf("%d %.17g %.3f\n", frame, rc_ic, ms);
    last = SDL_GetPerformanceCounter();   /* the frame's own I/O is not the program's time */
  }
  return frame >= frames ? 1 : key;
}

void rc_setmode(int ax) { mode = ax & 0x7f; }

/* The program ended (rc.h rc_end): its count on stdout, the usual line on stderr. */
void rc_end(void) {
  if (window) SDL_Quit();
  printf("END %.17g\n", rc_ic);
  fprintf(stderr, "exit 0 after %d frames, mode %02xh\n", frame, mode);
  fflush(stdout);
  exit(0);
}

int main(int argc, char **argv) {
  int i, code;
#ifdef RC_TRACE_ON
  { const char *t = getenv("RC_TRACE"); if (t) { rc_trFrom = atof(t); rc_trTo = strchr(t, ',') ? atof(strchr(t, ',') + 1) : 1e300; } }
#endif
  rc_play = argc == 1 || (argc == 2 && !strncmp(argv[1], "--fps=", 6));
  if (argc == 2 && !strncmp(argv[1], "--fps=", 6)) { fps = atoi(argv[1] + 6); if (fps < 1) fps = 60; argc = 1; }
  if (rc_play) window = 1;
  for (i = 1; i < argc; i++) {
    const char *a = argv[i];
    if (!strncmp(a, "--frames=", 9)) frames = atoi(a + 9);
    else if (!strncmp(a, "--key=", 6)) key = atoi(a + 6);
    else if (!strncmp(a, "--dump=", 7)) dumpDir = a + 7;
    else if (!strncmp(a, "--ppm=", 6)) ppmDir = a + 6;
    else if (!strncmp(a, "--shots=", 8)) { const char *p = a + 8; while (*p && nShots < 64) { shotList[nShots++] = atoi(p); while (*p && *p != ',') p++; if (*p) p++; } }
    else if (!strcmp(a, "--window")) window = 1;
    else if (!strncmp(a, "--every=", 8)) every = atoi(a + 8);
    else if (!strcmp(a, "--quiet")) quiet = 1;
    else if (!strncmp(a, "--memdump=", 10)) { memFrame = atoi(a + 10); memPath = strchr(a + 10, ',') ? strchr(a + 10, ',') + 1 : "mem.bin"; }
    else { fprintf(stderr, "unknown option %s\n", a); return 2; }
  }
  if (window) {
    if (SDL_Init(SDL_INIT_VIDEO)) { fprintf(stderr, "SDL_Init: %s\n", SDL_GetError()); return 2; }
    const char *name = strrchr(argv[0], '/');
    char title[256];
    snprintf(title, sizeof title, "%s -- MIRAGE static recompilation", name ? name + 1 : argv[0]);
    win = SDL_CreateWindow(title, SDL_WINDOWPOS_CENTERED, SDL_WINDOWPOS_CENTERED, 960, 600, SDL_WINDOW_RESIZABLE);
    ren = SDL_CreateRenderer(win, -1, 0);
    tex = SDL_CreateTexture(ren, SDL_PIXELFORMAT_ARGB8888, SDL_TEXTUREACCESS_STREAMING, 320, 200);
  }
  start = SDL_GetPerformanceCounter();
  code = rc_main();
  if (window) SDL_Quit();
  fprintf(stderr, "exit %d after %d frames, mode %02xh\n", code, frame, mode);
  return code;
}
