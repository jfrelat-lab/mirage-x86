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
   previous poll. After N frames the poll answers ESC (1), so the intro leaves by its own exit path.

   THE WINDOW (--window, and the play mode). The picture is drawn as MIRAGE's src/video.js draws it,
   mode by mode: mode 13h (the CRTC's offset and start address when the program has the planar VGA),
   Mode X, the 16-colour planar modes (the mode's width, the CRTC's height, start and offset, the
   sixteen palette registers), CGA 4/5/6 through the attribute registers, and text through the ROM's
   8x16 font (assets/vga-rom-8x16.bin, RC_FONT), its blink and cursor on video.js's 32-frame cycle.
   It is shown at 4:3, as a CRT showed every one of those modes, scaled to the nearest pixel.
   --readback=dir writes what the renderer shows (SDL_RenderReadPixels) at the --shots frames, as
   PPMs w<frame>.ppm: tools/recomp/window.mjs holds them to src/video.js's picture of MIRAGE's frame.

   THE PLAY MODE (no option, or --fps=N alone; --play to give others with it): the PIT's interrupts and
   the beam on the real clock (rc.h RC_CLK), the keyboard live -- SDL's keys as set-1 make and break
   codes (an E0 prefix for the keys the XT did not have) to port 60h and the program's INT 9, and as
   (scan, ascii) pairs to INT 16h's queue, as src/keyboard.js feeds MIRAGE -- and closing the window
   ends the program. RC_EVENTS=file pushes SDL events from a script ("frame down|up|quit [scancode]",
   by SDL scancode, at the frame shown), so a test can play without a person. */
#include <SDL.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "../rc.h"
#ifndef RC_OPL_RATE
#define RC_OPL_RATE 49716
#endif

unsigned char rc_mem[0x110000];
/* The planar VGA's planes, CRTC, attribute registers and whether A000 is them (rc.h RC_PLANAR; 0 without it). */
extern unsigned char *rc_vptr[8];
#ifdef RC_TRACE_ON
double rc_trFrom, rc_trTo;          /* RC_TRACE=from,to in the environment */
#endif
static unsigned char dac[768];
static int dacW, dacR, latchW, latchR, mode = 3;
static int frames = 30, key = 0x9c, frame, quiet, every = 1, window, shotList[64], nShots;
static const char *dumpDir, *ppmDir, *memPath, *readDir;
static int memFrame = -1;                 /* --memdump=N,file: the low megabyte at frame N, to diff against MIRAGE's */
static SDL_Window *win;
static SDL_Renderer *ren;
static SDL_Texture *tex;
static Uint64 last, start, shown;
int rc_play;                      /* no options: a window, the real clock, the keyboard, until Esc */
static int fps = 60;              /* the pictures shown a second at most (--fps=N): the program keeps its own pace */
double rc_seconds(void) { return (double)(SDL_GetPerformanceCounter() - start) / (double)SDL_GetPerformanceFrequency(); }

/* Without the planar VGA (rc_vptr null), the CRTC as the program's writes to 3D4h/3D5h leave it after
   its mode set's (mode 13h's, MIRAGE's BIOS): MIRAGE draws mode 13h with it (a tweaked width, height,
   line length or start, HELIUM's 252x256 on 256-byte lines). */
static unsigned char crtcShadow[0x19] = { 0x5f,0x4f,0x50,0x82,0x54,0x80,0xbf,0x1f,0x00,0x41,0,0,0,0,0,0, 0x9c,0x8e,0x8f,0x28,0x40,0x96,0xb9,0xa3,0xff };
static int crtcIdx;
void rc_out(int port, int v) {
  v &= 0xff;
  if (port == 0x3d4) crtcIdx = v & 0x1f;
  else if (port == 0x3d5) { if (crtcIdx < 0x19) crtcShadow[crtcIdx] = v; }
  else if (port == 0x3c8) { dacW = v; latchW = 0; }
  else if (port == 0x3c7) { dacR = v; latchR = 0; }
  else if (port == 0x3c9) { dac[dacW * 3 + latchW] = v & 0x3f; if (++latchW == 3) { latchW = 0; dacW = (dacW + 1) & 0xff; } }
}

/* THE PICTURE, as src/video.js renders MIRAGE's (its function named at each). rc_vptr (x86c.mjs
   vgaTables): the planes, the CRTC, the attribute registers 10h-14h, whether A000 is the planes, the
   Graphics Controller, the memory mode, Mode X, the planar mode; null without the planar VGA, which
   draws as MIRAGE draws with the CRTC its mode set left. */
static Uint32 rgb[1056 * 1600], pal[256];
static int rgbW = 320, rgbH = 200, vframe;   /* vframe: video.js's frame count (the blink, the cursor) */
static unsigned char font[4096];
static int planar(void) { return rc_vptr[0] != NULL; }
static int vint(int k) { return *(int *)rc_vptr[k]; }
static const unsigned char *crtc(void) { return planar() ? rc_vptr[1] : crtcShadow; }
static int startAddr(void) { return (crtc()[0x0c] << 8) | crtc()[0x0d]; }
static void palette(void) {
  int i, k;
  for (i = 0; i < 256; i++) {
    int c[3];
    for (k = 0; k < 3; k++) c[k] = (int)floor((dac[i * 3 + k] & 63) * 255.0 / 63.0 + 0.5);
    pal[i] = 0xff000000u | (Uint32)(c[0] << 16) | (Uint32)(c[1] << 8) | (Uint32)c[2];
  }
}
static int modeXHeight(int fallback) {   /* _modeXHeight */
  const unsigned char *c = crtc();
  int ov = c[0x07], vde = (c[0x12] | (((ov >> 1) & 1) << 8) | (((ov >> 6) & 1) << 9)) + 1, h = vde / ((c[0x09] & 0x1f) + 1);
  if (c[0x09] & 0x80) h >>= 1;
  return h >= 100 && h <= 512 ? h : fallback;
}
static int gfx256Width(void) {           /* _gfx256Width */
  const unsigned char *c = crtc();
  int hde = c[0x01] + 1, hbs = c[0x02], w = (hbs && hbs < hde ? hbs : hde) * 4;
  return w >= 128 && w <= 400 ? w : 320;
}
static void renderGfx13(void) {          /* _renderGfx13 */
  int x, y, stride = crtc()[0x13] ? crtc()[0x13] * 8 : 320, start = startAddr() << 2;
  rgbW = gfx256Width(); rgbH = modeXHeight(200);
  for (y = 0; y < rgbH; y++) { int row = (start + y * stride) & 0xffff; for (x = 0; x < rgbW; x++) rgb[y * rgbW + x] = pal[rc_mem[0xa0000 + ((row + x) & 0xffff)]]; }
}
static void renderModeX(void) {         /* _renderModeX */
  const unsigned char *pl = rc_vptr[0];
  int x, y, start = startAddr(), stride;
  rgbW = gfx256Width(); rgbH = modeXHeight(200);
  stride = rc_vptr[1][0x13] ? rc_vptr[1][0x13] * 2 : (rgbW >> 2);
  for (y = 0; y < rgbH; y++) { int row = (start + y * stride) & 0xffff; for (x = 0; x < rgbW; x++) rgb[y * rgbW + x] = pal[pl[(x & 3) * 0x10000 + ((row + (x >> 2)) & 0xffff)]]; }
}
static void renderPlanar(int mode) {     /* _renderPlanar (MIRAGE's own BIOS: the mode's width, the CRTC's height) */
  const unsigned char *pl = rc_vptr[0], *c = rc_vptr[1];
  int y, xb, m, start = startAddr(), stride, vis, height;
  rgbW = mode == 0x0d ? 320 : mode == 0x6a ? 800 : 640;
  height = mode == 0x0d || mode == 0x0e ? 200 : mode == 0x0f || mode == 0x10 ? 350 : mode == 0x6a ? 600 : 480;
  rgbH = modeXHeight(height);
  stride = c[0x13] ? c[0x13] * 2 : (rgbW >> 3); vis = rgbW >> 3;
  for (y = 0; y < rgbH; y++) {
    int row = (start + y * stride) & 0xffff;
    for (xb = 0; xb < vis; xb++) {
      int off = (row + xb) & 0xffff, b0 = pl[off], b1 = pl[0x10000 + off], b2 = pl[0x20000 + off], b3 = pl[0x30000 + off];
      Uint32 *o = rgb + y * rgbW + xb * 8;
      for (m = 0x80; m; m >>= 1) *o++ = pal[rc_atc[((b0 & m) ? 1 : 0) | ((b1 & m) ? 2 : 0) | ((b2 & m) ? 4 : 0) | ((b3 & m) ? 8 : 0)] & 0x3f];
    }
  }
}
static void renderCGA(int mode) {        /* _renderCGA, through the attribute registers (a VGA) */
  int x, y;
  if (mode == 6) {
    Uint32 fg = pal[15], bg = pal[0];    /* (the colour-select register's foreground is not the platform's: 0 shows 15, as video.js) */
    rgbW = 640; rgbH = 200;
    for (y = 0; y < 200; y++) for (x = 0; x < 640; x++) rgb[y * 640 + x] = (rc_mem[0xb8000 + (y & 1) * 0x2000 + (y >> 1) * 80 + (x >> 3)] >> (7 - (x & 7))) & 1 ? fg : bg;
    return;
  }
  rgbW = 320; rgbH = 200;
  for (y = 0; y < 200; y++) for (x = 0; x < 320; x++) {
    int b = rc_mem[0xb8000 + (y & 1) * 0x2000 + (y >> 1) * 80 + (x >> 2)];
    rgb[y * 320 + x] = pal[rc_atc[(b >> (6 - 2 * (x & 3))) & 3] & 0x3f];
  }
}
static void renderText(void) {           /* _renderText: 8x16 cells; the CRTC's size, else the BIOS data area's */
  const unsigned char *c = planar() ? rc_vptr[1] : NULL;
  int cols = 0, rows = 0, row, col, y, x, blink, base, ccol, crow, cs, ce, hidden;
  if (c && c[0x01] && c[0x12]) {         /* _textDims */
    int ov = c[0x07], lines = (c[0x12] | (((ov >> 1) & 1) << 8) | (((ov >> 6) & 1) << 9)) + 1, r;
    if (c[0x09] & 0x80) lines >>= 1;
    r = lines / ((c[0x09] & 0x1f) + 1);
    if (c[0x01] + 1 >= 20 && c[0x01] + 1 <= 132 && r >= 1 && r <= 100) { cols = c[0x01] + 1; rows = r; }
  }
  if (!cols) { cols = (rc_mem[0x44a] | rc_mem[0x44b] << 8) ? (rc_mem[0x44a] | rc_mem[0x44b] << 8) : 80; rows = rc_mem[0x484] ? rc_mem[0x484] + 1 : 25; }
  if (cols > 132) cols = 132;
  if (rows > 100) rows = 100;
  rgbW = cols * 8; rgbH = rows * 16;
  blink = planar() ? !!(rc_vptr[2][0] & 0x08) : 1;
  base = 0xb8000 + ((startAddr() * 2) & 0x7fff);
  for (row = 0; row < rows; row++) for (col = 0; col < cols; col++) {
    int cell = rc_mem[base + (row * cols + col) * 2] | rc_mem[base + (row * cols + col) * 2 + 1] << 8, ch = cell & 0xff, attr = cell >> 8;
    Uint32 bg = pal[rc_atc[(attr >> 4) & (blink ? 7 : 15)] & 0x3f], fg = blink && (attr & 0x80) && !((vframe >> 4) & 1) ? bg : pal[rc_atc[attr & 15] & 0x3f];
    for (y = 0; y < 16; y++) { int bits = font[ch * 16 + y]; Uint32 *o = rgb + (row * 16 + y) * rgbW + col * 8; for (x = 0; x < 8; x++) *o++ = bits & (0x80 >> x) ? fg : bg; }
  }
  /* the cursor: the CRTC's location and shape (MIRAGE's BIOS keeps them there); without it, the BIOS
     data area's page-0 position and shape, which that BIOS writes beside them */
  if (c) { int loc = ((c[0x0e] << 8) | c[0x0f]) - startAddr(); ccol = ((loc % cols) + cols) % cols; crow = loc < 0 ? -1 : loc / cols; cs = c[0x0a] & 0x1f; ce = c[0x0b] & 0x1f; hidden = (c[0x0a] & 0x20) || cs > ce; }
  else { ccol = rc_mem[0x450]; crow = rc_mem[0x451]; cs = rc_mem[0x461] & 0x1f; ce = rc_mem[0x460] & 0x1f; hidden = (rc_mem[0x461] & 0x20) || cs > ce; }
  if (((vframe >> 4) & 1) && !hidden && crow >= 0 && crow < rows && ccol < cols) {
    Uint32 fg = pal[rc_atc[rc_mem[base + (crow * cols + ccol) * 2 + 1] & 15] & 0x3f];
    for (y = cs > 15 ? 15 : cs; y <= (ce > 15 ? 15 : ce); y++) for (x = 0; x < 8; x++) rgb[(crow * 16 + y) * rgbW + ccol * 8 + x] = fg;
  }
}
/* video.js render(): the card's 256-colour state first, whatever the mode byte says. */
static void render(void) {
  int mode = rc_mem[0x449], card256 = planar() && (rc_vptr[4][5] & 0x40) && (rc_vptr[4][6] & 1);
  vframe++;
  palette();
  if (mode == 0x13 || card256) { if (planar() && (vint(6) || (card256 && !(vint(5) & 0x08)))) renderModeX(); else renderGfx13(); }
  else if (planar() && vint(3)) renderPlanar(mode);
  else if (mode == 4 || mode == 5 || mode == 6) renderCGA(mode);
  else renderText();
}

/* PLAY MODE INPUT: SDL's scancodes as the PC's set-1 codes (src/keyboard.js CODE2SCAN; 0x100 marks an
   E0-prefixed one), and the US characters of each for INT 16h (keyboard.js CHAR2KEY, SCAN). */
static int set1(SDL_Scancode k) {
  static const struct { SDL_Scancode k; int s; } t[] = {
    {SDL_SCANCODE_ESCAPE,0x01},{SDL_SCANCODE_1,0x02},{SDL_SCANCODE_2,0x03},{SDL_SCANCODE_3,0x04},{SDL_SCANCODE_4,0x05},{SDL_SCANCODE_5,0x06},
    {SDL_SCANCODE_6,0x07},{SDL_SCANCODE_7,0x08},{SDL_SCANCODE_8,0x09},{SDL_SCANCODE_9,0x0a},{SDL_SCANCODE_0,0x0b},{SDL_SCANCODE_MINUS,0x0c},
    {SDL_SCANCODE_EQUALS,0x0d},{SDL_SCANCODE_BACKSPACE,0x0e},{SDL_SCANCODE_TAB,0x0f},{SDL_SCANCODE_Q,0x10},{SDL_SCANCODE_W,0x11},{SDL_SCANCODE_E,0x12},
    {SDL_SCANCODE_R,0x13},{SDL_SCANCODE_T,0x14},{SDL_SCANCODE_Y,0x15},{SDL_SCANCODE_U,0x16},{SDL_SCANCODE_I,0x17},{SDL_SCANCODE_O,0x18},
    {SDL_SCANCODE_P,0x19},{SDL_SCANCODE_LEFTBRACKET,0x1a},{SDL_SCANCODE_RIGHTBRACKET,0x1b},{SDL_SCANCODE_RETURN,0x1c},{SDL_SCANCODE_LCTRL,0x1d},
    {SDL_SCANCODE_A,0x1e},{SDL_SCANCODE_S,0x1f},{SDL_SCANCODE_D,0x20},{SDL_SCANCODE_F,0x21},{SDL_SCANCODE_G,0x22},{SDL_SCANCODE_H,0x23},
    {SDL_SCANCODE_J,0x24},{SDL_SCANCODE_K,0x25},{SDL_SCANCODE_L,0x26},{SDL_SCANCODE_SEMICOLON,0x27},{SDL_SCANCODE_APOSTROPHE,0x28},{SDL_SCANCODE_GRAVE,0x29},
    {SDL_SCANCODE_LSHIFT,0x2a},{SDL_SCANCODE_BACKSLASH,0x2b},{SDL_SCANCODE_Z,0x2c},{SDL_SCANCODE_X,0x2d},{SDL_SCANCODE_C,0x2e},{SDL_SCANCODE_V,0x2f},
    {SDL_SCANCODE_B,0x30},{SDL_SCANCODE_N,0x31},{SDL_SCANCODE_M,0x32},{SDL_SCANCODE_COMMA,0x33},{SDL_SCANCODE_PERIOD,0x34},{SDL_SCANCODE_SLASH,0x35},
    {SDL_SCANCODE_RSHIFT,0x36},{SDL_SCANCODE_KP_MULTIPLY,0x37},{SDL_SCANCODE_LALT,0x38},{SDL_SCANCODE_SPACE,0x39},{SDL_SCANCODE_CAPSLOCK,0x3a},
    {SDL_SCANCODE_F1,0x3b},{SDL_SCANCODE_F2,0x3c},{SDL_SCANCODE_F3,0x3d},{SDL_SCANCODE_F4,0x3e},{SDL_SCANCODE_F5,0x3f},{SDL_SCANCODE_F6,0x40},
    {SDL_SCANCODE_F7,0x41},{SDL_SCANCODE_F8,0x42},{SDL_SCANCODE_F9,0x43},{SDL_SCANCODE_F10,0x44},{SDL_SCANCODE_NUMLOCKCLEAR,0x45},{SDL_SCANCODE_SCROLLLOCK,0x46},
    {SDL_SCANCODE_KP_7,0x47},{SDL_SCANCODE_KP_8,0x48},{SDL_SCANCODE_KP_9,0x49},{SDL_SCANCODE_KP_MINUS,0x4a},{SDL_SCANCODE_KP_4,0x4b},{SDL_SCANCODE_KP_5,0x4c},
    {SDL_SCANCODE_KP_6,0x4d},{SDL_SCANCODE_KP_PLUS,0x4e},{SDL_SCANCODE_KP_1,0x4f},{SDL_SCANCODE_KP_2,0x50},{SDL_SCANCODE_KP_3,0x51},{SDL_SCANCODE_KP_0,0x52},
    {SDL_SCANCODE_KP_PERIOD,0x53},{SDL_SCANCODE_F11,0x57},{SDL_SCANCODE_F12,0x58},
    {SDL_SCANCODE_UP,0x148},{SDL_SCANCODE_DOWN,0x150},{SDL_SCANCODE_LEFT,0x14b},{SDL_SCANCODE_RIGHT,0x14d},{SDL_SCANCODE_HOME,0x147},{SDL_SCANCODE_END,0x14f},
    {SDL_SCANCODE_PAGEUP,0x149},{SDL_SCANCODE_PAGEDOWN,0x151},{SDL_SCANCODE_INSERT,0x152},{SDL_SCANCODE_DELETE,0x153},{SDL_SCANCODE_RCTRL,0x11d},
    {SDL_SCANCODE_RALT,0x138},{SDL_SCANCODE_KP_ENTER,0x11c},{SDL_SCANCODE_KP_DIVIDE,0x135} };
  unsigned i;
  for (i = 0; i < sizeof t / sizeof t[0]; i++) if (t[i].k == k) return t[i].s;
  return -1;
}
static const char *US[2] = {   /* set-1 code -> character, unshifted and shifted (0: none) */
  "\0\x1b" "1234567890-=\b\tqwertyuiop[]\r\0asdfghjkl;'`\0\\zxcvbnm,./\0*\0 ",
  "\0\x1b" "!@#$%^&*()_+\b\tQWERTYUIOP{}\r\0ASDFGHJKL:\"~\0|ZXCVBNM<>?\0*\0 " };
static int hwq[256], hwHead, hwTail, biq[64], biHead, biTail;
static int scan = 0x9c;           /* the last byte the keyboard sent, port 60h's answer to a program that polls it */
static void hwPush(int b) { if (hwTail - hwHead < 256) hwq[hwTail++ & 255] = b; scan = b; }
static void biPush(int w) { if (biTail - biHead < 32) biq[biTail++ & 63] = w; }   /* (src/keyboard.js keeps 32) */
int rc_liveScan(void) { return hwHead < hwTail ? hwq[hwHead++ & 255] : -1; }
int rc_liveHave(void) { return hwHead < hwTail; }
int rc_liveBios(int take) { int w; if (biHead == biTail) return -1; w = biq[biHead & 63]; if (take) biHead++; return w; }
static int shifts, ctrls;          /* the Shift and Ctrl keys held (the events' own state: a test's pushed ones have none) */
static void keyEvent(SDL_Scancode k, int down) {
  int s = set1(k), base = s & 0xff, fk = base >= 0x3b && base <= 0x44, mod;
  if (s < 0) return;
  if (base == 0x2a || base == 0x36) shifts = down ? shifts | (1 << (base == 0x36)) : shifts & ~(1 << (base == 0x36));
  if (base == 0x1d) ctrls = down ? ctrls | (1 << !!(s & 0x100)) : ctrls & ~(1 << !!(s & 0x100));
  mod = (shifts ? KMOD_SHIFT : 0) | (ctrls ? KMOD_CTRL : 0);
  if (s & 0x100) hwPush(0xe0);
  hwPush(down ? base : base | 0x80);
  if (!down) return;
  if (mod & KMOD_CTRL) {                 /* keyboard.js: Ctrl+C a break, Ctrl+letter its control code */
    int ch = base < 0x3a ? US[1][base] : 0;
    if (ch >= 64 && ch <= 95) { biPush(base == 0x2e ? 0x2e03 : ch - 64); return; }
  }
  if (s & 0x100 || fk) { biPush(base << 8); return; }
  if (base < 0x3a && US[0][base]) biPush(base << 8 | (unsigned char)US[(mod & KMOD_SHIFT) ? 1 : 0][base]);
}
static FILE *evScript;            /* RC_EVENTS */
static void scriptEvents(void) {
  static char line[128];
  static int pending, at, sc;
  static char what[16];
  for (;;) {
    if (!pending) {
      if (!evScript || !fgets(line, sizeof line, evScript)) return;
      sc = 0; if (sscanf(line, "%d %15s %d", &at, what, &sc) < 2) continue;
      pending = 1;
    }
    if (frame < at) return;
    { SDL_Event e; memset(&e, 0, sizeof e);
      if (!strcmp(what, "quit")) e.type = SDL_QUIT;
      else { e.type = !strcmp(what, "down") ? SDL_KEYDOWN : SDL_KEYUP; e.key.keysym.scancode = (SDL_Scancode)sc; e.key.state = e.type == SDL_KEYDOWN; }
      SDL_PushEvent(&e); }
    pending = 0;
  }
}

/* THE SOUND (rc_sound.h makes it): the OPL's samples as they are rendered and the speaker's
   timeline, mixed as src/audio.js pull() mixes them, step for step -- the speaker at 0.25, the OPL
   resampled linearly (take()) at 1.5, a 16 Hz high-pass, clipped -- to the play mode's audio device,
   or on the instruction clock at each frame to --wav=file (44100 Hz, 16 bits) and RC_MIXRAW=file
   (the mix itself, float stereo, for tools/recomp/sound.mjs). RC_OPLRAW=file: the OPL's own samples. */
double rc_sndNow(void);
extern unsigned rc_oplHash, rc_spkHash;
extern double rc_oplCount, rc_spkCount;
void rc_spkPull(double t0, int frames, int rate, float *out);
static short *oplQ;                 /* the OPL's samples since the last mix */
static double *fifo;                /* take()'s fifo: the OPL resampled, waiting for the listener */
static int oplN, oplCap, fifoN, fifoCap, sndRate, wavFrames;
static double devFrames, devAudible;   /* what the play mode gave its audio device: frames, and frames not silent */
static FILE *oplRaw, *wavF, *mixRaw;
static const char *wavPath;
static SDL_AudioDeviceID adev;
static double sndLast = -1, oplFrac, hp[4], oplPrev[2];
#define SND_ON (adev || wavF || mixRaw)
void rc_sndPcm(const short *lr, int n) {
  static int rawOpen;
  if (!rawOpen) { const char *e = getenv("RC_OPLRAW"); rawOpen = 1; if (e) oplRaw = fopen(e, "wb"); }
  if (oplRaw) fwrite(lr, 4, (size_t)n, oplRaw);
  if (!SND_ON) return;
  if (oplN + n > oplCap) { oplCap = (oplN + n) * 2; oplQ = realloc(oplQ, (size_t)oplCap * 4); }
  memcpy(oplQ + 2 * oplN, lr, (size_t)n * 4); oplN += n;
}
static void take(void) {
  double step = (double)RC_OPL_RATE / sndRate, pos = oplFrac;
  int max = (int)ceil(sndRate * 0.25) * 2;
  if (!oplN) return;
  while (pos < oplN) {
    int i = (int)floor(pos), c;
    double f = pos - i;
    if (fifoN + 2 > fifoCap) { fifoCap = fifoCap ? fifoCap * 2 : 65536; fifo = realloc(fifo, (size_t)fifoCap * sizeof *fifo); }
    for (c = 0; c < 2; c++) {
      double a = i == 0 ? oplPrev[c] : oplQ[(i - 1) * 2 + c], b = oplQ[i * 2 + c];
      fifo[fifoN++] = (a + (b - a) * f) / 32768 * 1.5;
    }
    pos += step;
  }
  oplFrac = pos - oplN;
  oplPrev[0] = oplQ[(oplN - 1) * 2]; oplPrev[1] = oplQ[(oplN - 1) * 2 + 1];
  oplN = 0;
  if (fifoN > max) { memmove(fifo, fifo + (fifoN - max), (size_t)max * sizeof *fifo); fifoN = max; }   /* (never a quarter of a second ahead) */
}
static void soundMix(void) {
  static float *buf, *spk;
  static int cap;
  double now, t0, r;
  int frames, i, n;
  if (!SND_ON) return;
  now = rc_sndNow();
  if (sndLast < 0) sndLast = rc_play ? now : 0;   /* (audio.js: its clock from the machine's start) */
  t0 = sndLast; sndLast = now;
  take();
  r = floor((now - t0) * sndRate + 0.5);   /* (Math.round, Math.max 0, a second at most) */
  frames = r < 0 ? 0 : r > sndRate ? sndRate : (int)r;
  if (frames * 2 > cap) { cap = frames * 2; buf = realloc(buf, (size_t)cap * sizeof *buf); spk = realloc(spk, (size_t)cap * sizeof *spk); }
  rc_spkPull(t0, frames, sndRate, spk);
  for (i = 0; i < frames; i++) buf[2 * i] = buf[2 * i + 1] = spk[i] * 0.25f;
  n = frames * 2 < fifoN ? frames * 2 : fifoN;
  for (i = 0; i < n; i++) buf[i] = (float)((double)buf[i] + fifo[i]);
  if (n) { memmove(fifo, fifo + n, (size_t)(fifoN - n) * sizeof *fifo); fifoN -= n; }
  { double a = 1 - 1 / (sndRate * 0.01);
    for (i = 0; i < frames * 2; i++) {
      int c = (i & 1) * 2;
      double v = buf[i], y = a * (hp[c + 1] + v - hp[c]);
      hp[c] = v; hp[c + 1] = y;
      buf[i] = (float)(y > 1 ? 1 : y < -1 ? -1 : y);
    } }
  if (adev && SDL_GetQueuedAudioSize(adev) < (Uint32)(sndRate * 8 / 5)) {   /* (a fifth of a second queued at most) */
    SDL_QueueAudio(adev, buf, (Uint32)frames * 8);
    devFrames += frames;
    for (i = 0; i < frames; i++) if (buf[2 * i] != 0 || buf[2 * i + 1] != 0) devAudible++;
  }
  if (mixRaw) fwrite(buf, sizeof *buf, (size_t)frames * 2, mixRaw);
  if (wavF) for (i = 0; i < frames * 2; i++) { short v = (short)floor(buf[i] * 32767 + 0.5); fwrite(&v, 2, 1, wavF); }
  wavFrames += frames;
}
static void soundEnd(void) {
  static int done;
  if (done) return;
  done = 1;
  fprintf(stderr, "sound: OPL %.0f samples %08x, speaker %.0f changes %08x\n", rc_oplCount, rc_oplHash, rc_spkCount, rc_spkHash);   /* (run.mjs prints PRISM's the same) */
  soundMix();
  if (wavF) {   /* the WAV's header, now that its length is known */
    unsigned char h[44];
    unsigned n = (unsigned)wavFrames * 4, r = (unsigned)sndRate;
    memcpy(h, "RIFF", 4); h[4] = (36 + n) & 255; h[5] = ((36 + n) >> 8) & 255; h[6] = ((36 + n) >> 16) & 255; h[7] = (36 + n) >> 24;
    memcpy(h + 8, "WAVEfmt ", 8); h[16] = 16; h[17] = h[18] = h[19] = 0; h[20] = 1; h[21] = 0; h[22] = 2; h[23] = 0;
    h[24] = r & 255; h[25] = (r >> 8) & 255; h[26] = (r >> 16) & 255; h[27] = r >> 24;
    h[28] = (r * 4) & 255; h[29] = ((r * 4) >> 8) & 255; h[30] = ((r * 4) >> 16) & 255; h[31] = (r * 4) >> 24;
    h[32] = 4; h[33] = 0; h[34] = 16; h[35] = 0; memcpy(h + 36, "data", 4);
    h[40] = n & 255; h[41] = (n >> 8) & 255; h[42] = (n >> 16) & 255; h[43] = n >> 24;
    fseek(wavF, 0, SEEK_SET); fwrite(h, 1, 44, wavF); fclose(wavF); wavF = NULL;
  }
  if (oplRaw) { fclose(oplRaw); oplRaw = NULL; }
  if (mixRaw) { fclose(mixRaw); mixRaw = NULL; }
  if (adev) { while (SDL_GetQueuedAudioSize(adev) > 0 && rc_play) SDL_Delay(5); }   /* (what is queued, heard to its end) */
}

static void shotWindow(int n) {
  int w, h, y, x;
  Uint32 *px;
  char path[1024];
  FILE *f;
  SDL_GetRendererOutputSize(ren, &w, &h);
  px = malloc((size_t)w * h * 4);
  if (SDL_RenderReadPixels(ren, NULL, SDL_PIXELFORMAT_ARGB8888, px, w * 4)) { fprintf(stderr, "SDL_RenderReadPixels: %s\n", SDL_GetError()); exit(2); }
  snprintf(path, sizeof path, "%s/w%04d.ppm", readDir, n);
  f = fopen(path, "wb");
  if (!f) { perror(path); exit(2); }
  fprintf(f, "P6\n%d %d\n255\n", w, h);
  for (y = 0; y < h; y++) for (x = 0; x < w; x++) { Uint32 p = px[y * w + x]; unsigned char c[3] = { (unsigned char)(p >> 16), (unsigned char)(p >> 8), (unsigned char)p }; fwrite(c, 1, 3, f); }
  fclose(f); free(px);
}

static void present(void) {
  static int texW, texH;
  Uint32 *px;
  int pitch, y, i;
  SDL_Event e;
  render();
  if (!tex || texW != rgbW || texH != rgbH) {
    if (tex) SDL_DestroyTexture(tex);
    tex = SDL_CreateTexture(ren, SDL_PIXELFORMAT_ARGB8888, SDL_TEXTUREACCESS_STREAMING, rgbW, rgbH);
    texW = rgbW; texH = rgbH;
  }
  SDL_LockTexture(tex, NULL, (void **)&px, &pitch);
  for (y = 0; y < rgbH; y++) memcpy((char *)px + (size_t)y * pitch, rgb + y * rgbW, (size_t)rgbW * 4);
  SDL_UnlockTexture(tex);
  SDL_SetRenderDrawColor(ren, 0, 0, 0, 255);
  SDL_RenderClear(ren);
  SDL_RenderCopy(ren, tex, NULL, NULL);
  if (readDir) for (i = 0; i < nShots; i++) if (shotList[i] == frame) shotWindow(frame);
  SDL_RenderPresent(ren);
  if (adev) soundMix();
  if (evScript) scriptEvents();
  while (SDL_PollEvent(&e)) {
    if (e.type == SDL_QUIT) {            /* the window closed: the program ends there */
      if (getenv("RC_ENDMEM")) { FILE *f = fopen(getenv("RC_ENDMEM"), "wb"); if (f) { fwrite(rc_mem, 1, 0x100000, f); fclose(f); } }
      if (adev) { SDL_ClearQueuedAudio(adev); adev = 0; fprintf(stderr, "audio: %.0f frames at %d Hz to the device, %.0f not silent\n", devFrames, sndRate, devAudible); }
      soundEnd();
      if (rc_play) fprintf(stderr, "played %.3f s, %d frames shown\n", rc_seconds(), frame);
      fprintf(stderr, "window closed after %d frames, mode %02xh\n", frame, mode);
      SDL_Quit(); exit(0);
    }
    if (!rc_play) { if (e.type == SDL_KEYDOWN && e.key.keysym.sym == SDLK_ESCAPE) { frames = frame; scan = 1; } continue; }
    if (e.type == SDL_KEYDOWN || e.type == SDL_KEYUP) keyEvent(e.key.keysym.scancode, e.type == SDL_KEYDOWN);
  }
}
void rc_show(void) {
  static int in;
  Uint64 now;
  if (!rc_play || in) return;
  now = SDL_GetPerformanceCounter();
  if (now - shown < SDL_GetPerformanceFrequency() / fps) return;
  in = 1; shown = now; frame++; present(); in = 0;
}
/* A program waiting (INT 16h AH=00h with no key, a HLT on the real clock): the window kept alive. */
void rc_idle(void) {
  Uint64 now = SDL_GetPerformanceCounter();
  if (now - shown >= SDL_GetPerformanceFrequency() / fps) { shown = now; frame++; present(); }
  else { SDL_Event e; if (evScript) scriptEvents(); SDL_PumpEvents(); if (SDL_PeepEvents(&e, 1, SDL_PEEKEVENT, SDL_FIRSTEVENT, SDL_LASTEVENT) > 0) { shown = 0; return; } }
  SDL_Delay(1);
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
      int x = i % 320, y = i / 320, b = rc_video == 1 ? rc_atc[(rc_mem[0xb8000 + (y & 1) * 0x2000 + (y >> 1) * 80 + (x >> 2)] >> (6 - 2 * (x & 3))) & 3] & 0x3f : rc_mem[0xa0000 + i];
      const unsigned char *c = dac + b * 3;
      unsigned char px[3] = { (unsigned char)(c[0] << 2 | c[0] >> 4), (unsigned char)(c[1] << 2 | c[1] >> 4), (unsigned char)(c[2] << 2 | c[2] >> 4) };
      fwrite(px, 1, 3, f);
    }
  }
  fclose(f);
}

/* The search's hook at each frame point (rc.h RC_SEARCH, which defines it): none otherwise. */
__attribute__((weak)) void rc_searchFrame(int frame) { (void)frame; }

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
    rc_searchFrame(frame);
    if (frame % every && frame < frames) return key;   /* --every=K: only each K-th poll is a frame */
    if (dumpDir) writeFrame(dumpDir, frame, 0);
    if (frame == memFrame) { FILE *f = fopen(memPath, "wb"); if (f) { fwrite(rc_mem, 1, 0x100000, f); fclose(f); } }
    for (i = 0; i < nShots; i++) if (shotList[i] == frame && ppmDir) writeFrame(ppmDir, frame, 1);
    if (window) present();
    if (wavF || mixRaw) soundMix();
    if (!quiet) printf("%d %.17g %.3f\n", frame, rc_ic, ms);
    last = SDL_GetPerformanceCounter();   /* the frame's own I/O is not the program's time */
  }
  return frame >= frames ? 1 : key;
}

void rc_setmode(int ax) {
  static const unsigned char m13[0x19] = { 0x5f,0x4f,0x50,0x82,0x54,0x80,0xbf,0x1f,0x00,0x41,0,0,0,0,0,0, 0x9c,0x8e,0x8f,0x28,0x40,0x96,0xb9,0xa3,0xff };
  mode = ax & 0x7f;
  if (mode == 0x13) memcpy(crtcShadow, m13, sizeof m13); else crtcShadow[0x0c] = crtcShadow[0x0d] = 0;   /* (its start for the text modes, the rest for mode 13h) */
}

/* The program ended (rc.h rc_end): its count on stdout, the usual line on stderr. */
void rc_end(void) {
  if (getenv("RC_ENDMEM")) { FILE *f = fopen(getenv("RC_ENDMEM"), "wb"); if (f) { fwrite(rc_mem, 1, 0x100000, f); fclose(f); } }   /* the low megabyte at the end (a test reads it) */
  soundEnd();
  if (adev) fprintf(stderr, "audio: %.0f frames at %d Hz to the device, %.0f not silent\n", devFrames, sndRate, devAudible);
  if (rc_play) fprintf(stderr, "played %.3f s, %d frames shown\n", rc_seconds(), frame);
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
  for (i = 1; i < argc; i++) if (!strcmp(argv[i], "--play")) rc_play = 1;
  for (i = 1; i < argc; i++) {
    const char *a = argv[i];
    if (!strcmp(a, "--play")) continue;
    if (!strncmp(a, "--fps=", 6)) { fps = atoi(a + 6); if (fps < 1) fps = 60; }
    else if (!strncmp(a, "--readback=", 11)) readDir = a + 11;
    else if (!strncmp(a, "--wav=", 6)) wavPath = a + 6;
    else if (!strcmp(a, "--mute")) sndRate = -1;
    else if (!strncmp(a, "--frames=", 9)) frames = atoi(a + 9);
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
  if (rc_play) window = 1;
  if (getenv("RC_EVENTS")) { evScript = fopen(getenv("RC_EVENTS"), "r"); if (!evScript) { perror(getenv("RC_EVENTS")); return 2; } }
#ifdef RC_FONT
  { FILE *f = fopen(RC_FONT, "rb"); if (f) { if (fread(font, 1, sizeof font, f) != sizeof font) fprintf(stderr, "%s: short\n", RC_FONT); fclose(f); } }
#endif
  if (window) {
    SDL_SetHint(SDL_HINT_RENDER_SCALE_QUALITY, "0");
    if (SDL_Init(SDL_INIT_VIDEO)) { fprintf(stderr, "SDL_Init: %s\n", SDL_GetError()); return 2; }
    const char *name = strrchr(argv[0], '/');
    char title[256];
    snprintf(title, sizeof title, "%s -- MIRAGE static recompilation", name ? name + 1 : argv[0]);
    win = SDL_CreateWindow(title, SDL_WINDOWPOS_CENTERED, SDL_WINDOWPOS_CENTERED, 960, 720, SDL_WINDOW_RESIZABLE);
    ren = SDL_CreateRenderer(win, -1, 0);
    if (!ren) { fprintf(stderr, "SDL_CreateRenderer: %s\n", SDL_GetError()); return 2; }
    SDL_RenderSetLogicalSize(ren, 960, 720);   /* 4:3 whatever the window's shape: bars around it */
  }
  if (getenv("RC_MIXRAW")) { mixRaw = fopen(getenv("RC_MIXRAW"), "wb"); sndRate = 44100; }
  if (wavPath) { sndRate = 44100; wavF = fopen(wavPath, "wb"); if (!wavF) { perror(wavPath); return 2; } { static const char z[44]; fwrite(z, 1, 44, wavF); } }
  else if (rc_play && sndRate == 0 && !SDL_InitSubSystem(SDL_INIT_AUDIO)) {   /* playing: the sound to the default device (--mute: none) */
    SDL_AudioSpec want, have;
    memset(&want, 0, sizeof want);
    want.freq = 48000; want.format = AUDIO_F32SYS; want.channels = 2; want.samples = 1024;
    adev = SDL_OpenAudioDevice(NULL, 0, &want, &have, 0);
    if (adev) { sndRate = 48000; SDL_PauseAudioDevice(adev, 0); }
  }
  start = SDL_GetPerformanceCounter();
  code = rc_main();
  soundEnd();
  if (rc_play && code && win) {
    /* Stopped playing (a path the translation does not have: its address printed above): the last
       picture is kept, the window titled with why, until the person closes it. */
    char t[200];
    fflush(stdout);
    snprintf(t, sizeof t, "stopped (exit %d): a path not in the translation, see the terminal -- close to quit", code);
    SDL_SetWindowTitle(win, t);
    fprintf(stderr, "stopped after %.3f s of play (exit %d, %d frames shown); the window kept until closed\n", rc_seconds(), code, frame);
    for (;;) { frame++; present(); SDL_Delay(1000 / fps); }   /* (present() ends the process on the window's close) */
  }
  if (window) SDL_Quit();
  fprintf(stderr, "exit %d after %d frames, mode %02xh\n", code, frame, mode);
  return code;
}
