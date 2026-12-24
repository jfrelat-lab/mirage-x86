/* rc.h -- the platform layer of a program tools/recomp/x86c.mjs generated. The generated C names
   only what is here: MEM (guest linear address 0), rc_inp/rc_out (ports), rc_bios (a BIOS or DOS
   interrupt, its registers in and out), rc_sync (a frame point of a program that never polls),
   rc_regs, and RC_ENTRY (the C main that calls rc_main). Two platforms:

   RC_PRISM  PRISM's DJGPP environment (env stdio go32 ports vgadac). Guest memory IS the low
             megabyte of PRISM's flat image: __djgpp_conventional_base is 0 (src/env/go32.js), so
             MEM is the null pointer and A000:0000 is PRISM's own 0xA0000, where mode 13h lives.
   native    tools/recomp/native/rc_sdl.c (clang + SDL2): an array, a VGA DAC, and the frame hooks.

   What is the same on both is written once, here, in C: the BIOS services the intros call (mode set
   with MIRAGE's mode-13h DAC, the DAC functions of INT 10h AH=10h, INT 16h's key check) and port
   3DAh, whose beam is computed from the instruction count exactly as MIRAGE computes it headless
   (src/bios.js status1: one instruction is one cycle, the period derived from the PIT's). Port 60h
   (the key) and the DAC ports are the platform's: under PRISM its ports.js and vgadac.js, which the
   harness hooks; natively rc_sdl.c. */
#ifndef RC_H
#define RC_H
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>

typedef struct { int ax, bx, cx, dx, si, di, bp, es, ds, flags; } rc_regs;
/* RC_COVERAGE: the instructions of code MIRAGE never ran (x86c.mjs's static closure, its tables) that
   ran here, counted by address, printed at the end -- what a free-key run held to MIRAGE exercised. */
#ifdef RC_COVERAGE
/* (one count for the program: the generated file and rc_sdl.c both include this, the weak symbols one) */
__attribute__((weak)) unsigned char rc_cov[0x20000];
__attribute__((weak)) int rc_covOn;
static void rc_covEnd(void) { int i, n = 0; for (i = 0; i < 0x20000; i++) n += __builtin_popcount(rc_cov[i]); fprintf(stderr, "coverage: %d instructions MIRAGE's profile never ran\n", n); }
__attribute__((constructor)) static void rc_covInit(void) { if (!rc_covOn++) atexit(rc_covEnd); }
#define RC_COVER(a) (rc_cov[((a) >> 3) & 0x1ffff] |= 1 << ((a) & 7));
#else
#define RC_COVER(a)
#endif
/* RC_TRACE: built with -DRC_TRACE_ON, each block head between the counts rc_trFrom and rc_trTo prints
   its count, address and registers (tools/recomp/trace.mjs holds them to MIRAGE's). */
#ifdef RC_TRACE_ON
extern double rc_trFrom, rc_trTo;
#define RC_TRACE(IP) if (ic >= rc_trFrom && ic < rc_trTo) printf("T %.0f %x %x %x %x %x %x %x %x %x %x %x\n", ic, IP, ax, cx, dx, bx, sp, bp, si, di, (fC|fP<<2|fA<<4|fZ<<6|fS<<7|fO<<11), cs);
/* A function's register it never reads (x86c.mjs handOver) starts at 0; traced, it starts as its caller
   left it, so the trace shows MIRAGE's value there. */
#define RC_UNREAD(v) (v)
#else
#define RC_TRACE(IP)
#define RC_UNREAD(v) 0
#endif
int rc_main(void);
extern double rc_ic;           /* the instruction count at the last port read or frame point */
/* The program's end (INT 21h AH=4Ch, INT 20h, a RET to the PSP's zero word), from wherever it is reached
   -- a function, an interrupt handler: rc_ic is its count; the platform reports it ("END n") and stops. */
void rc_end(void);

#ifdef RC_PRISM
#include <pc.h>
#include <dpmi.h>
#define MEM ((unsigned char *)0)
#define rc_in(p) inportb(p)
#define rc_out(p, v) outportb((p), (v))
static void rc_setmode(int ax) {
  __dpmi_regs d;
  memset(&d, 0, sizeof d);
  d.x.ax = ax;
  __dpmi_int(0x10, &d);
}
#define RC_ENTRY int main(void) { return rc_main(); } void rc_end(void) { printf("END %.17g\n", rc_ic); exit(0); }
#define RC_T rc_ic
#define rc_play 0
#define rc_clk(ic) (ic)
#define rc_keyLive() 0
#define rc_liveScan() (-1)
#define rc_liveBios(take) (-1)
#define rc_idle()
#define rc_waitClk(ic, t)
#define rc_pace(ic) 0
#else
extern unsigned char rc_mem[];
#define MEM rc_mem
int rc_in(int port);
void rc_out(int port, int v);
void rc_setmode(int ax);
/* The native build's play mode (rc_sdl.c with no options): the beam and the PIT on the real clock, in
   the same units as the instruction count (MIRAGE's headless rate, RC_PITBASE instructions a PIT
   period), so the program runs at its own speed rather than as fast as the host goes. */
extern int rc_play;
double rc_seconds(void);
/* The play mode's keyboard (rc_sdl.c): the bytes the keyboard sent, in turn (-1: none), whether one
   waits, and INT 16h's queue of (scan, ascii) words (take 0: a look only); rc_idle keeps the window
   alive while the program waits. */
int rc_liveScan(void);
int rc_liveHave(void);
int rc_liveBios(int take);
void rc_idle(void);
/* The picture shown and the window's events read at most `fps` times a second, from the play mode's
   clock: a game that neither reads the keyboard's port nor waits (a loop on its own timer's count) is
   seen and heard too. */
void rc_show(void);
/* A frame point, for the search (RC_SEARCH below; nothing otherwise). */
void rc_searchFrame(int frame);
#define rc_keyLive() rc_liveHave()
/* The play mode's clock, in instructions as the rest counts them: from the count it starts at, on at
   MIRAGE's rate (RC_PITBASE instructions a PIT period) of real time. A tick is due, the beam where it
   is, by it; rc_clk(ic) is the count itself outside the play mode. */
#ifdef RC_PITBASE
static double rc_pT0 = -1;
static double rc_playT(double ic) {
  double t = rc_seconds() * (RC_PITBASE * 1193182.0 / 65536.0);
  rc_show();
  if (rc_pT0 < 0) rc_pT0 = ic - t;
  return rc_pT0 + t;
}
#define RC_T (rc_play ? rc_playT(rc_ic) : rc_ic)
static double rc_clk(double ic) { return rc_play ? rc_playT(ic) : ic; }
/* A HLT on the real clock: until the tick it waits for is due. */
static void rc_waitClk(double ic, double t) { while (rc_playT(ic) < t) rc_idle(); }
/* A program that runs ahead of the real clock (a delay loop that counts, no tick awaited) held back to
   MIRAGE's rate, looked at every eighth of a PIT period: its delivery points (rc_keyDue) are where. */
static double rc_paceAt;
static int rc_pace(double ic) {
  if (ic < rc_paceAt) return 0;
  rc_paceAt = ic + RC_PITBASE / 8;
  while (rc_playT(ic) + RC_PITBASE / 8 < ic) rc_idle();
  return 0;
}
#endif
#define RC_ENTRY
#endif

/* A 32-bit address (67h) in real mode: up to FFFFh; past it the C stops rather than guess. */
static int rc_a32(unsigned a, int ip) {
  if (a > 0xffff) { printf("%04x: a 32-bit address %08x past the segment's 64 KB\n", ip, a); exit(5); }
  return (int)a;
}
#define RW(a) (*(unsigned short *)(MEM + (a)))
#define RS(a) (*(short *)(MEM + (a)))
#define RF(a) (*(float *)(MEM + (a)))
#define RD(a) (*(double *)(MEM + (a)))
#define RL(a) (*(int *)(MEM + (a)))

/* The beam: RC_VPERIOD and the thresholds come from MIRAGE (tools/recomp/oracle.mjs beamOf), as
   the generated file defines them before including this (rc_sdl.c, which includes this too, does not
   need what follows). */
#ifdef RC_PITBASE
/* A poll loop reads it every three instructions, so the answer is kept until the next count where
   it can change: the nearest threshold ahead (line blank, display end, retrace start and end, the
   frame's end), one instruction short of it for safety. Two fmod()s a read cost xormunch more than
   all the rest of its frame in PRISM. */
static double rc_bNext = -1;
static int rc_bVal;
static int rc_beam(void) {
  double pos, lp, m, t = RC_T;
  if (t < rc_bNext) return rc_bVal;
  pos = fmod(t, (double)RC_VPERIOD);
  lp = fmod(pos, RC_CLINE);
  rc_bVal = (pos >= RC_CBLANK || lp >= RC_CHD ? 0x01 : 0) | (pos >= RC_CRS && pos < RC_CRE ? 0x08 : 0);
  m = lp < RC_CHD ? RC_CHD - lp : RC_CLINE - lp;
  if (pos < RC_CBLANK && RC_CBLANK - pos < m) m = RC_CBLANK - pos;
  if (pos < RC_CRS && RC_CRS - pos < m) m = RC_CRS - pos;
  if (pos < RC_CRE && RC_CRE - pos < m) m = RC_CRE - pos;
  if (RC_VPERIOD - pos < m) m = RC_VPERIOD - pos;
  rc_bNext = t + floor(m) - 1;
  return rc_bVal;
}

/* PIT channel 0 as MIRAGE counts it headless with its timer off (src/machine.js, ports 40h/43h): the
   count runs from the reload written, at RC_PITBASE instructions per 65536 clocks, by two a clock in
   mode 3; read low byte then high byte. Programs read it for randomness (kaneda) and timing.
   The interrupt it raises (a program with a timer handler, x86c.mjs `irq`) comes on MIRAGE's
   schedule (src/machine.js setPitReload, serviceTimer): every rc_reload instructions from the write,
   the reload in instructions floored at RC_PITBASE/64; rc_tnext is when the next is due. The PIC is
   IRQ0's two bits: in service (rc_isr0, cleared by an EOI on port 20h) and masked (rc_imr, port 21h). */
static int rc_pitMode = 3, rc_pitAccess = 3, rc_pitReadHi, rc_pitHiNext, rc_pitLo;
static double rc_pitTicks = 65536, rc_pitLoad;
static double rc_tnext = 1e300, rc_reload = 65536;
/* The next tick a HLT waits for (x86c.mjs hlt): MIRAGE's nextTimerCycle, a reload from the start. */
static double rc_htn = RC_PITBASE;
static int rc_isr0, rc_isr1, rc_imr;
static int rc_inisr;          /* a handler runs: nothing is delivered (a function it shares with the program checks) */
static double rc_from;        /* nothing is delivered before this count (the oracle's `from`) */

/* THE KEYBOARD (a program with an INT 9 handler of its own, x86c.mjs `irq.key`; rc_kbd set). The
   scripted keys are RC_KAT/RC_KSCAN (emitted by the translator: a scancode at an instruction count).
   At a delivery point with IF set, the next one due is staged in the 8042 (rc_kdata, rc_kobf) when its
   buffer is empty -- dropped when INT 9 is still the BIOS's, as src/bios.js pumpKeyboard drops it --
   and IRQ1 requested (rc_kirq); it is taken when neither IRQ0 nor IRQ1 is in service and IRQ1 is not
   masked. Port 60h reads the scancode and empties the buffer, 64h its status, 61h the PPI's port B
   with the refresh toggle and channel 2's free-running output (src/bios.js). The oracle delivers them
   at the same points by the same rules (tools/recomp/oracle.mjs delivery). */
static int rc_kbd, rc_kq, rc_kirq, rc_kobf, rc_kdata = 0x9c, rc_portB, rc_ch2set, rc_bhead, rc_btail;
/* The instructions INT 16h AH=00h waited for its key (the program's count goes on by them: x86c.mjs). */
static double rc_waited;
#ifndef RC_SEARCH
extern const double RC_KAT[], RC_BAT[];
extern const unsigned char RC_KSCAN[];
extern const int RC_BKEY[], RC_NKEYS, RC_NBKEYS;
#else
/* THE SEARCH (RC_SEARCH, tools/recomp/search.mjs): the keys are not the translator's but the driver's,
   appended as the run goes -- always at or after the count where they are given, so the tables read
   as a script would have. The tables are the same ones a script fills (x86c.mjs keyTables). */
#include <unistd.h>
#include <fcntl.h>
#include <signal.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <poll.h>
#define RC_SMAX 262144
double RC_KAT[RC_SMAX], RC_BAT[RC_SMAX];
unsigned char RC_KSCAN[RC_SMAX];
int RC_BKEY[RC_SMAX], RC_NKEYS, RC_NBKEYS;
/* Each state of the search is a process parked at a frame point: FORK copies it whole -- the low
   megabyte, the C stack the frame point is deep in, every static of this file and rc_sdl.c -- for
   the price of the pages it writes after. Each parked process reads its own FIFO (RC_SEARCH's
   directory, s<id>); every one answers on fd 3, one at a time (the driver waits for each answer).
     f <id>            fork: the copy parks as state <id> ("ok <id> <pid>"), this one stays parked
     k <at> <scan> [<bios word>]   a scancode at a count (and the BIOS queue's word), appended
     g <n>             go: run n frame points, then park ("at <id> <frame> <ic>")
     G <ic>            go to the first frame point at or after that count, then park
     m <addr> <len>    memory, hex ("m <hex>")
     d <path>          the low megabyte to a file ("ok")
     q                 end, silently
   A run that ends (the program's end, an exit 3 or 6) answers "end <id> <frame> <ic>" (its reason on
   stdout, unbuffered). A parked process reaps its ended children as it waits, and ends when its
   stdin (a pipe the driver holds and never writes) closes: no state outlives the driver. How many
   live at once is the driver's to bound (search.mjs Machine's cap). */
static int rc_sIn = -1, rc_sId, rc_sLeft;
static double rc_sUntil;
static char rc_sDir[400];
static void rc_sSay(const char *t) { size_t n = strlen(t), o = 0; while (o < n) { ssize_t k = write(3, t + o, n - o); if (k <= 0) break; o += (size_t)k; } }
static void rc_sOpen(void) {
  char p[460];
  snprintf(p, sizeof p, "%s/s%d", rc_sDir, rc_sId);
  mkfifo(p, 0600);
  rc_sIn = open(p, O_RDWR);
}
static double rc_sFrame;
static void rc_sEnd(void) { char t[100]; snprintf(t, sizeof t, "end %d %.17g %.17g\n", rc_sId, rc_sFrame, rc_ic); rc_sSay(t); }
/* Keys given before the first frame point (RC_SEARCH_KEYS, a file of "<at> <scan> [<bios word>]"
   lines): a program may wait for a key with no frame point before it (a title screen). */
__attribute__((constructor)) static void rc_sKeys0(void) {
  const char *p = getenv("RC_SEARCH_KEYS");
  FILE *f = p ? fopen(p, "r") : NULL;
  char l[200];
  if (!f) return;
  while (fgets(l, sizeof l, f)) {
    double at; int scan, word = -1;
    if (sscanf(l, "%lf %d %d", &at, &scan, &word) >= 2 && RC_NKEYS < RC_SMAX) {
      RC_KAT[RC_NKEYS] = at; RC_KSCAN[RC_NKEYS++] = (unsigned char)scan;
      if (word >= 0 && RC_NBKEYS < RC_SMAX) { RC_BAT[RC_NBKEYS] = at; RC_BKEY[RC_NBKEYS++] = word; }
    }
  }
  fclose(f);
}
static int rc_sLine(char *b, int n) {
  int i = 0; char c;
  for (;;) {
    struct pollfd p[2] = { { rc_sIn, POLLIN, 0 }, { 0, POLLIN, 0 } };
    while (waitpid(-1, NULL, WNOHANG) > 0) {}
    if (poll(p, 2, 500) < 0) continue;
    if (p[1].revents) _exit(0);              /* the driver is gone (its pipe closed, or written to) */
    if (!(p[0].revents & POLLIN)) continue;
    if (read(rc_sIn, &c, 1) != 1) return 0;
    if (c == '\n') { b[i] = 0; return 1; }
    if (i < n - 1) b[i++] = c;
  }
}
void rc_searchFrame(int frame) {
  char b[512], t[600];
  rc_sFrame = frame;
  if (rc_sIn < 0) {
    const char *d = getenv("RC_SEARCH");
    if (!d) return;
    snprintf(rc_sDir, sizeof rc_sDir, "%s", d);
    setvbuf(stdout, NULL, _IONBF, 0);
    signal(SIGCHLD, SIG_IGN);
    rc_sOpen();
    atexit(rc_sEnd);
  } else if (rc_sUntil > 0) { if (rc_ic < rc_sUntil) return; rc_sUntil = 0; }
  else if (rc_sLeft > 0 && --rc_sLeft > 0) return;
  snprintf(t, sizeof t, "at %d %d %.17g\n", rc_sId, frame, rc_ic); rc_sSay(t);
  while (rc_sLine(b, sizeof b)) {
    if (b[0] == 'f') {
      int id = atoi(b + 2);
      pid_t pid = fork();
      if (pid == 0) { close(rc_sIn); rc_sId = id; rc_sOpen(); snprintf(t, sizeof t, "ok %d %d\n", id, (int)getpid()); rc_sSay(t); }
    } else if (b[0] == 'k') {
      double at; int scan, word = -1;
      if (sscanf(b + 2, "%lf %d %d", &at, &scan, &word) >= 2 && RC_NKEYS < RC_SMAX) {
        RC_KAT[RC_NKEYS] = at; RC_KSCAN[RC_NKEYS++] = (unsigned char)scan;
        if (word >= 0 && RC_NBKEYS < RC_SMAX) { RC_BAT[RC_NBKEYS] = at; RC_BKEY[RC_NBKEYS++] = word; }
      }
    } else if (b[0] == 'g') { rc_sLeft = atoi(b + 2); if (rc_sLeft > 0) return; }
    else if (b[0] == 'G') { rc_sUntil = atof(b + 2); if (rc_sUntil > rc_ic) return; rc_sUntil = 0; snprintf(t, sizeof t, "at %d %d %.17g\n", rc_sId, frame, rc_ic); rc_sSay(t); }
    else if (b[0] == 'm') {
      unsigned a = 0, n = 0, i; size_t o;
      static char hx[2 * 65536 + 8];
      sscanf(b + 2, "%u %u", &a, &n); if (n > 65536) n = 65536;
      memcpy(hx, "m ", 2); o = 2;
      for (i = 0; i < n; i++) { static const char *H = "0123456789abcdef"; unsigned char v = MEM[(a + i) & 0xfffff]; hx[o++] = H[v >> 4]; hx[o++] = H[v & 15]; }
      hx[o++] = '\n'; hx[o] = 0; rc_sSay(hx);
    } else if (b[0] == 'd') {
      FILE *f = fopen(b + 2, "wb"); if (f) { fwrite(MEM, 1, 0x100000, f); fclose(f); }
      rc_sSay("ok\n");
    } else if (b[0] == 'D') { snprintf(t, sizeof t, "D %d %d %d %d %d %.17g\n", RC_NKEYS, RC_NBKEYS, rc_bhead, rc_btail, rc_kq, rc_ic); rc_sSay(t); }
    else if (b[0] == 'q') _exit(0);
  }
  _exit(0);
}
#endif
/* The next scancode due (x86c.mjs RC_KEY): the script's at its count, or the play mode's live ones. */
static int rc_keyDue(double ic) { return rc_play ? rc_pace(ic) | rc_keyLive() : rc_kq < RC_NKEYS && RC_KAT[rc_kq] <= ic; }
static int rc_keyTake(void) { return rc_play ? rc_liveScan() : RC_KSCAN[rc_kq++]; }
/* The PIT's channel 2 behind port 61h's bit 5, as src/bios.js runs it: before any control word a
   free-running square wave of the reload; after one, the 8254's modes 0-3 with GATE (port B bit 0),
   the count in PIT clocks (RC_PITBASE instructions to 65536 of them). */
static int rc_c2mode = 3, rc_c2access = 3, rc_c2loaded, rc_c2trig, rc_c2lo, rc_c2hi;
static double rc_c2reload = 65536, rc_c2accum, rc_c2start;
static double rc_c2now(void) { return floor(RC_T * 65536.0 / RC_PITBASE); }
static double rc_c2elapsed(void) { return rc_c2accum + (rc_c2loaded && ((rc_portB & 1) || rc_c2mode == 1) ? rc_c2now() - rc_c2start : 0); }
static int rc_out2(void) {
  double r = rc_c2reload, e;
  if (!rc_ch2set) { double half = floor(r / 2); return half > 0 && fmod(rc_c2now(), r) < half; }
  e = rc_c2elapsed();
  switch (rc_c2mode) {
    case 0: return rc_c2loaded && e >= r;
    case 1: return !rc_c2trig || e >= r;
    case 2: return !(rc_portB & 1) || fmod(e, r) != r - 1;
    default: return !(rc_portB & 1) || fmod(e, r) < floor((r + 1) / 2);
  }
}
static void rc_c2load(int r) { rc_c2reload = r == 0 ? 65536 : r; if (rc_ch2set) { rc_c2loaded = 1; rc_c2accum = 0; rc_c2start = rc_c2now(); } }
static void rc_c2control(int v) {
  int access = (v >> 4) & 3;
  if (!access) return;
  rc_ch2set = 1; rc_c2access = access; rc_c2mode = (v >> 1) & 7; if (rc_c2mode > 5) rc_c2mode -= 4;
  rc_c2loaded = rc_c2trig = 0; rc_c2accum = 0; rc_c2hi = 0;
}
static void rc_c2write(int v) {
  v &= 0xff;
  if (rc_ch2set && rc_c2access == 1) { rc_c2load(v); return; }
  if (rc_ch2set && rc_c2access == 2) { rc_c2load(v << 8); return; }
  if (!rc_c2hi) { rc_c2lo = v; rc_c2hi = 1; return; }
  rc_c2hi = 0; rc_c2load((v << 8) | rc_c2lo);
}
static void rc_portBw(int v) {
  int was = rc_portB & 1;
  if (rc_ch2set && rc_c2loaded && was && !(v & 1) && rc_c2mode != 1) rc_c2accum += rc_c2now() - rc_c2start;   /* GATE falls: the count pauses */
  rc_portB = v & 0xff;
  if (rc_ch2set && !was && (rc_portB & 1)) {                                                                   /* GATE rises */
    if (rc_c2mode >= 1 && rc_c2mode <= 3) { rc_c2accum = 0; rc_c2trig = 1; }
    rc_c2start = rc_c2now();
  }
}
/* Port 42h read: channel 2's count, LSB, MSB or the two in turn (the flip-flop its writes share). */
static int rc_c2read(void) {
  double r = rc_c2reload, e = rc_c2elapsed();
  int count = (int)((long long)(!rc_ch2set ? r - fmod(rc_c2now(), r) : rc_c2mode <= 1 ? r - e : r - fmod(e, r)) & 0xffff), b;
  if (rc_ch2set && rc_c2access == 1) return count & 0xff;
  if (rc_ch2set && rc_c2access == 2) return (count >> 8) & 0xff;
  b = rc_c2hi ? (count >> 8) & 0xff : count & 0xff;
  rc_c2hi = !rc_c2hi;
  return b;
}
static int rc_kport(int p) {
  if (p == 0x60) { rc_kobf = 0; return rc_kdata; }
  if (p == 0x64) return rc_kobf ? 0x1d : 0x1c;
  return rc_in(p);
}
/* The MPU-401 at 330h/331h as src/midi.js has it (omniscent's music): ready to receive always, data
   to read while an acknowledgement (FEh, for a reset or the UART-mode command) waits. The MIDI itself
   goes nowhere: it is not part of a frame. */
static int rc_mpuAck, rc_mpuUart;
#ifdef RC_GAME
static void rc_cga3d9(int v);   /* the CGA's colour select register, written directly (below) */
static int rc_cga3d9r(void);
#endif
/* The OPL's status and timers (src/opl.js), what an AdLib detection reads at 388h (and the Sound
   Blaster's 220h, 222h, 228h): timer 1 counting 80 us steps, timer 2 320 us, from the preset to 256,
   on the instructions run at the PIT's rate (MIRAGE's clock, headless); bit 7 IRQ, 6 and 5 the timers
   expired. The synthesis itself is not modelled (silent). */
typedef struct { int preset, run, masked; double c0, seen; } rc_oplTimer;
static rc_oplTimer rc_opt[2];
static int rc_oplIdx[2], rc_oplSt;
#define RC_OPLBASE(p) ((p) == 0x388 || (p) == 0x38a || (p) == 0x220 || (p) == 0x222 || (p) == 0x228)
static double rc_oplOver(rc_oplTimer *tm, double step) {
  if (!tm->run) return tm->seen;
  return floor(((RC_T - tm->c0) / (18.2065 * RC_PITBASE)) / ((256 - tm->preset) * step));
}
static void rc_oplWrite(int bank, int v) {
  int r = rc_oplIdx[bank], k;
  v &= 0xff;
  if (bank || r < 2 || r > 4) return;
  if (r == 2) { rc_opt[0].preset = v; return; }
  if (r == 3) { rc_opt[1].preset = v; return; }
  if (v & 0x80) { rc_oplSt = 0; rc_opt[0].seen = rc_oplOver(&rc_opt[0], 80e-6); rc_opt[1].seen = rc_oplOver(&rc_opt[1], 320e-6); return; }
  rc_opt[0].masked = !!(v & 0x40); rc_opt[1].masked = !!(v & 0x20);
  for (k = 0; k < 2; k++) { int on = v & (1 << k); if (on && !rc_opt[k].run) { rc_opt[k].c0 = RC_T; rc_opt[k].seen = 0; } rc_opt[k].run = !!on; }
}
static int rc_oplStatus(void) {
  if (rc_opt[0].run && !rc_opt[0].masked && rc_oplOver(&rc_opt[0], 80e-6) > rc_opt[0].seen) rc_oplSt |= 0x40;
  if (rc_opt[1].run && !rc_opt[1].masked && rc_oplOver(&rc_opt[1], 320e-6) > rc_opt[1].seen) rc_oplSt |= 0x20;
  return rc_oplSt & 0x60 ? rc_oplSt | 0x80 : 0;
}
#ifdef RC_PLANAR
/* THE PLANAR VGA (a program that draws in mode 0Dh-12h or Mode X; x86c.mjs platform.planar), as
   src/vga.js holds it: four 64 KB planes behind the A000 window, the four latches, the Sequencer's map
   mask and memory mode, the Graphics Controller's nine registers (set/reset, enable set/reset, colour
   compare, data rotate and function, read map, mode, misc, colour don't care, bit mask), the
   Attribute Controller (its flip-flop, palette rc_atc, registers 10h-14h) and the CRTC. A byte written
   in the window goes through the write modes, a byte read through the read modes and loads the
   latches (vga.js writeByte, readByte); the window is the planes while rc_vpl (vga.planar or
   vga.modeX: mem.planar). The memory accesses of the translated code test the window (RC_VR8...). */
extern unsigned char rc_atc[16];
static unsigned char rc_vplanes[0x40000], rc_vlatch[4];
static unsigned char rc_vcrtc[0x19], rc_vgc[9], rc_vatc[5];
static int rc_vpl, rc_vplanar, rc_vmodeX, rc_vmode, rc_vmapMask = 0x0f, rc_vmemMode = 0x0e;
static int rc_overscan;   /* the BIOS's copy of the overscan register (AH=10h AL=01h) */
static int rc_vseqIdx, rc_vgcIdx, rc_vatcIdx, rc_vatcFlip, rc_vatcPas, rc_vcrtcIdx;
static int rc_vrot(int v, int c) { return c ? (((v >> c) | (v << (8 - c))) & 0xff) : (v & 0xff); }
static int rc_valu(int fn, int v, int l) { return fn == 1 ? (v & l) : fn == 2 ? (v | l) : fn == 3 ? (v ^ l) : v; }
static void rc_vgaW(unsigned a, int val) {
  int off = a & 0xffff, wm = rc_vgc[5] & 3, bm = rc_vgc[8], rot = rc_vgc[3] & 7, fn = (rc_vgc[3] >> 3) & 3, esr = rc_vgc[1], sr = rc_vgc[0], p, l, v, m2;
  val &= 0xff;
  for (p = 0; p < 4; p++) {
    if (!(rc_vmapMask & (1 << p))) continue;
    l = rc_vlatch[p];
    if (wm == 0) { v = (esr & (1 << p)) ? ((sr & (1 << p)) ? 0xff : 0) : rc_vrot(val, rot); v = rc_valu(fn, v, l); v = (v & bm) | (l & ~bm); }
    else if (wm == 1) v = l;
    else if (wm == 2) { v = (val & (1 << p)) ? 0xff : 0; v = rc_valu(fn, v, l); v = (v & bm) | (l & ~bm); }
    else { m2 = rc_vrot(val, rot) & bm; v = (sr & (1 << p)) ? 0xff : 0; v = (v & m2) | (l & ~m2); }
    rc_vplanes[p * 0x10000 + off] = (unsigned char)v;
  }
}
static int rc_vgaR(unsigned a) {
  int off = a & 0xffff, p, cmp, care, r = 0;
  for (p = 0; p < 4; p++) rc_vlatch[p] = rc_vplanes[p * 0x10000 + off];
  if (!(rc_vgc[5] & 0x08)) return rc_vplanes[(rc_vgc[4] & 3) * 0x10000 + off];
  cmp = rc_vgc[2] & 0x0f; care = rc_vgc[7] & 0x0f;
  for (p = 0; p < 4; p++) { if (!(care & (1 << p))) continue; r |= (cmp & (1 << p)) ? ~rc_vplanes[p * 0x10000 + off] : rc_vplanes[p * 0x10000 + off]; }
  return (~r) & 0xff;
}
#define RC_VIN(a) ((unsigned)(a) - 0xa0000u < 0x10000u && rc_vpl)
/* A word or dword: a byte at a time, each inside the window or not (src/memory.js w16, r16 split one
   that starts in it). */
static int rc_vb(unsigned a) { return RC_VIN(a) ? rc_vgaR(a) : MEM[a & 0xfffff]; }
static void rc_vwb(unsigned a, int v) { if (RC_VIN(a)) rc_vgaW(a, v); else MEM[a & 0xfffff] = (unsigned char)v; }
static int rc_vgaR16(unsigned a) { int lo = rc_vgaR(a); return lo | (rc_vb(a + 1) << 8); }
static unsigned rc_vgaR32(unsigned a) { unsigned b0 = rc_vgaR(a), b1 = rc_vb(a + 1), b2 = rc_vb(a + 2), b3 = rc_vb(a + 3); return b0 | (b1 << 8) | (b2 << 16) | (b3 << 24); }
static void rc_vgaW16(unsigned a, int v) { rc_vgaW(a, v & 0xff); rc_vwb(a + 1, (v >> 8) & 0xff); }
static void rc_vgaW32(unsigned a, unsigned v) { rc_vgaW(a, v & 0xff); rc_vwb(a + 1, (v >> 8) & 0xff); rc_vwb(a + 2, (v >> 16) & 0xff); rc_vwb(a + 3, (v >> 24) & 0xff); }
#define RC_VR8(a) (RC_VIN(a) ? rc_vgaR(a) : MEM[a])
#define RC_VR16(a) (RC_VIN(a) ? rc_vgaR16(a) : RW(a))
#define RC_VRS(a) (RC_VIN(a) ? (short)rc_vgaR16(a) : RS(a))
#define RC_VR32(a) (RC_VIN(a) ? (int)rc_vgaR32(a) : RL(a))
#define RC_VW8(a, v) (RC_VIN(a) ? rc_vgaW((a), (v)) : (void)(MEM[a] = (unsigned char)(v)))
#define RC_VW16(a, v) (RC_VIN(a) ? rc_vgaW16((a), (v)) : (void)(RW(a) = (unsigned short)(v)))
#define RC_VW32(a, v) (RC_VIN(a) ? rc_vgaW32((a), (unsigned)(v)) : (void)(RL(a) = (int)(v)))
/* A REP MOVS or STOS's fast path (memmove, memset) only where it does not touch the window. */
#define RC_NOVGA(a, n) (!rc_vpl || (unsigned)(a) + (unsigned)(n) <= 0xa0000u || (unsigned)(a) >= 0xb0000u)
/* Mode X: mode 13h's registers with chain-4 off (vga.js modeXRoute). */
static void rc_vroute(void) { rc_vmodeX = !rc_vplanar && !(rc_vmemMode & 0x08) && (rc_vmode == 0x13 || ((rc_vgc[5] & 0x40) && (rc_vgc[6] & 1))); rc_vpl = rc_vplanar || rc_vmodeX; }
static void rc_vseq(int v) { if (rc_vseqIdx == 2) rc_vmapMask = v & 0x0f; else if (rc_vseqIdx == 4) { rc_vmemMode = v & 0xff; rc_vroute(); } }
static void rc_vgcd(int v) { int i = rc_vgcIdx & 0x0f, old; if (i > 8) return; old = rc_vgc[i]; rc_vgc[i] = v & 0xff; if ((i == 5 || i == 6) && rc_vgc[i] != old) rc_vroute(); }
static void rc_vcrtcd(int v) { int i = rc_vcrtcIdx & 0x1f; if (i < 0x19) rc_vcrtc[i] = v & 0xff; }
/* A byte to a VGA port (src/vga.js), 1 if it is one. */
static int rc_vout(int p, int v) {
  if (p == 0x3c4) { rc_vseqIdx = v & 0x1f; return 1; }
  if (p == 0x3c5) { rc_vseq(v & 0xff); return 1; }
  if (p == 0x3ce) { rc_vgcIdx = v & 0x0f; return 1; }
  if (p == 0x3cf) { rc_vgcd(v & 0xff); return 1; }
  if (p == 0x3d4) { rc_vcrtcIdx = v & 0x1f; return 1; }
  if (p == 0x3d5) { rc_vcrtcd(v & 0xff); return 1; }
  if (p == 0x3c0) {
    if (!rc_vatcFlip) { rc_vatcIdx = v & 0x1f; rc_vatcPas = v & 0x20; rc_vatcFlip = 1; }
    else { if (rc_vatcIdx < 16) rc_atc[rc_vatcIdx] = v & 0x3f; else if (rc_vatcIdx < 0x15) rc_vatc[rc_vatcIdx - 0x10] = v & 0xff; rc_vatcFlip = 0; }
    return 1;
  }
  return 0;
}
static int rc_vin(int p) {
  if (p == 0x3c4) return rc_vseqIdx;
  if (p == 0x3c5) return rc_vseqIdx == 2 ? rc_vmapMask : rc_vseqIdx == 4 ? rc_vmemMode : 0;
  if (p == 0x3ce) return rc_vgcIdx;
  if (p == 0x3cf) return (rc_vgcIdx & 0x0f) < 9 ? rc_vgc[rc_vgcIdx & 0x0f] : 0;
  if (p == 0x3d5) return (rc_vcrtcIdx & 0x1f) < 0x19 ? rc_vcrtc[rc_vcrtcIdx & 0x1f] : 0;
  if (p == 0x3c0) return (rc_vatcIdx & 0x1f) | rc_vatcPas;
  if (p == 0x3c1) return rc_vatcIdx < 16 ? rc_atc[rc_vatcIdx] : rc_vatcIdx < 0x15 ? rc_vatc[rc_vatcIdx - 0x10] : 0;
  return -1;
}
#define RC_VPORT(p) ((p) == 0x3c0 || (p) == 0x3c1 || (p) == 0x3c4 || (p) == 0x3c5 || (p) == 0x3ce || (p) == 0x3cf || (p) == 0x3d4 || (p) == 0x3d5)
/* A mode set (src/bios.js AH=00h, vga.js setMode): the card's registers as MIRAGE's BIOS leaves them
   for that mode (RC_VMODES, emitted from MIRAGE; the attribute controller's 10h-14h, the latches and
   the CRTC's index are left as they were), the planes cleared unless AL bit 7 asked to keep them. */
typedef struct { int mode, planar, mapMask, memMode; unsigned char crtc[0x19], gc[9]; } rc_vmodeRegs;
extern const rc_vmodeRegs RC_VMODES[];
extern const int RC_NVMODES;
static int rc_vsetmode(int al) {
  int i, m = al & 0x7f;
  for (i = 0; i < RC_NVMODES; i++) if (RC_VMODES[i].mode == m) break;
  if (i == RC_NVMODES) return 0;
  rc_vmode = m; rc_vplanar = RC_VMODES[i].planar; rc_vmapMask = RC_VMODES[i].mapMask; rc_vmemMode = RC_VMODES[i].memMode;
  memcpy(rc_vcrtc, RC_VMODES[i].crtc, sizeof rc_vcrtc); memcpy(rc_vgc, RC_VMODES[i].gc, sizeof rc_vgc);
  rc_vseqIdx = 0; rc_vgcIdx = 0; rc_vatcFlip = 0; rc_vmodeX = 0;
  rc_vpl = rc_vplanar;
  if (rc_vplanar && !(al & 0x80)) memset(rc_vplanes, 0, sizeof rc_vplanes);
  return 1;
}
#define rc_vbeam() (rc_vatcFlip = 0, rc_beam())
static int rc_hexv(int c) { return c <= '9' ? c - '0' : c - 'a' + 10; }
#else
#define RC_NOVGA(a, n) 1
#define RC_VPORT(p) 0
#define rc_vout(p, v) 0
#define rc_vin(p) (-1)
#define rc_vbeam() rc_beam()
#endif
static void rc_sndFrame(void);   /* rc_sound.h */
static int rc_inx(int p) {
  if (p == 0x60) rc_sndFrame();
  if (RC_VPORT(p)) { int v = rc_vin(p); return v < 0 ? 0xff : v; }   /* (3D4h reads nothing: FFh) */
  if (RC_OPLBASE(p)) return rc_oplStatus();
  if (RC_OPLBASE(p - 1)) return 0xff;
#ifdef RC_GAME
  if (p == 0x3d9) return rc_cga3d9r();
#endif
  if (p == 0x331) return rc_mpuAck ? 0x00 : 0x80;
  if (p == 0x330) { if (rc_mpuAck) rc_mpuAck--; return 0xfe; }
  if (p == 0x61) return (rc_portB & 0x0f) | ((((int)floor(RC_T / 18)) & 1) << 4) | (rc_out2() << 5);
  if (p == 0x42) return rc_c2read();
  if (rc_kbd && p >= 0x60 && p <= 0x64) return rc_kport(p);
  return rc_in(p);
}
static void rc_pitw(int port, int v) {
  v &= 0xff;
  if (port == 0x43) {
    int access = (v >> 4) & 3;
    if (((v >> 6) & 3) != 0) return;
    rc_pitReadHi = 0;
    if (!access) return;
    rc_pitAccess = access; rc_pitHiNext = 0;
    rc_pitMode = (v >> 1) & 7; if (rc_pitMode > 5) rc_pitMode -= 4;
    return;
  }
  {
    int reload;
    if (rc_pitAccess == 1) reload = v;
    else if (rc_pitAccess == 2) reload = v << 8;
    else { if (!rc_pitHiNext) { rc_pitLo = v; rc_pitHiNext = 1; return; } reload = (v << 8) | rc_pitLo; rc_pitHiNext = 0; }
    rc_pitTicks = reload == 0 ? 65536 : reload; rc_pitLoad = RC_T;
    { double r = floor(rc_pitTicks * RC_PITBASE / 65536.0 + 0.5);   /* Math.round */
      rc_reload = r < (RC_PITBASE >> 6) ? (RC_PITBASE >> 6) : r; rc_tnext = RC_T + rc_reload; }
  }
}
static int rc_pitr(void) {
  double el = fmod(floor((RC_T - rc_pitLoad) * 65536.0 / RC_PITBASE), rc_pitTicks);
  int n = (int)rc_pitTicks, e = (int)el, count, b;
  if (rc_pitMode != 3) count = (n - e) & 0xffff;
  else { int h = (n + 1) >> 1; count = ((n & ~1) - 2 * (e < h ? e : e - h)) & 0xffff; }
  if (rc_pitAccess == 1) return count & 0xff;
  if (rc_pitAccess == 2) return (count >> 8) & 0xff;
  b = rc_pitReadHi ? (count >> 8) & 0xff : count & 0xff;
  rc_pitReadHi = !rc_pitReadHi;
  return b;
}
/* Macros, not functions: a static function calling another is not inlined by V8 in PRISM's output
   (measured, tools/recomp/run.mjs), and a poll loop runs this every three instructions. */
#ifdef RC_REALTIME
/* The page (tools/recomp/web): the beam is the worker's, on the real clock, so the intro runs at its own pace. */
#define rc_inp(p) ((p) == 0x40 ? rc_pitr() : rc_inx(p))
#else
#define rc_inp(p) ((p) == 0x3da ? rc_vbeam() : (p) == 0x40 ? rc_pitr() : rc_inx(p))
#endif
#include "rc_sound.h"
static void rc_outp(int p, int v) {
  if (RC_VPORT(p) && rc_vout(p, v)) { rc_out(p, v); return; }
  if (p == 0x43 && ((v >> 6) & 3) == 2) rc_c2control(v);
  else if (p == 0x40 || p == 0x43) rc_pitw(p, v);
  else if (p == 0x42) rc_c2write(v);
  else if (p == 0x61) rc_portBw(v);
  else if (RC_OPLBASE(p)) rc_oplIdx[p == 0x38a || p == 0x222] = v & 0xff;
  else if (RC_OPLBASE(p - 1)) rc_oplWrite(p - 1 == 0x38a || p - 1 == 0x222, v);
#ifdef RC_GAME
  else if (p == 0x3d9) rc_cga3d9(v);
#endif
  else if (p == 0x331) { v &= 0xff; if (v == 0xff) { rc_mpuUart = 0; rc_mpuAck++; } else if (v == 0x3f) { rc_mpuUart = 1; rc_mpuAck++; } else if (!rc_mpuUart) rc_mpuAck++; }
  /* ICW1; a non-specific EOI (the highest in service: IRQ0, else IRQ1), or a specific one */
  else if (p == 0x20) { if (v & 0x10) rc_isr0 = rc_isr1 = rc_imr = 0; else if (!(v & 0x08) && ((v >> 5) & 7) == 1) { if (rc_isr0) rc_isr0 = 0; else rc_isr1 = 0; } else if ((v & 0xe7) == 0x60) rc_isr0 = 0; else if ((v & 0xe7) == 0x61) rc_isr1 = 0; }
  else if (p == 0x21) rc_imr = v & 0xff;
  if (p == 0x61 || p == 0x42 || p == 0x43 || (p >= 0x388 && p <= 0x38b) || (p >= 0x220 && p <= 0x229)) rc_sndOut(p, v);   /* the sound (rc_sound.h) */
  /* Timer 0 is modelled here (rc_pitw) and so is the BIOS's clock it drives: PRISM's own PIT (its env
     ports, pit.js) is not told, since it sets 0040:006C from its host clock at a latch command. */
  if (p == 0x40 || (p == 0x43 && ((v >> 6) & 3) == 0)) return;
  rc_out(p, v);
}
/* A word IN: MIRAGE calls the port's handler once (src/machine.js ioRead) -- a VGA register's port
   answers its byte, the high one zero; any other port, a byte from it and a byte from the next. (A
   word OUT to a VGA register's port, index then data, is the same as its two bytes: rc_outp.) */
static int rc_inw(int p) {
  int lo;
  if (RC_VPORT(p)) { int v = rc_vin(p); return v < 0 ? 0xffff : v; }
  lo = rc_inp(p);
  return lo | (rc_inp(p + 1) << 8);
}
#endif

/* A frame point of a program that does not poll the keyboard: the platform's port 60h read is the
   frame (the harness samples there), and an answer of 1 (ESC) means the run is over. */
#if defined(RC_GAME)
#define rc_sync() (rc_in(0x60) == 1 && !rc_play)   /* (playing, Esc is the game's key: the window's close ends it) */
#else
#define rc_sync() (rc_in(0x60) == 1)
#endif

/* Mode 13h's DAC as MIRAGE's BIOS loads it (src/bios.js loadModeDAC), emitted by the translator. */
extern const unsigned char RC_DAC13[768];
/* The text modes' DAC (src/bios.js loadModeDAC, modes 0-3). */
extern const unsigned char RC_DAC3[768];
extern const unsigned char RC_ATC3[17], RC_ATC13[17];
/* The ROM fonts at the offsets in F000 where MIRAGE's BIOS stages them (INT 10h AX=1130h), emitted by
   the translator; an offset of -1: not known. */
extern const unsigned char RC_FONT8[], RC_FONT14[], RC_FONT16[];
extern const int RC_FONT8_OFF, RC_FONT14_OFF, RC_FONT16_OFF;

/* What the frame is (rc_sdl.c and tools/recomp/run.mjs read these): 0, mode 13h's A000 and the DAC; 1,
   CGA -- B800's 16 KB, and the sixteen attribute registers the four colours go through (MIRAGE's
   vga.palette) with the mode byte. Defined by the generated file. */
extern int rc_video;
extern unsigned char rc_atc[16];

#ifdef RC_GAME
/* A GAME's platform (tools/recomp/game.mjs): the BIOS services and DOS files it uses, as MIRAGE's
   src/bios.js and src/dos.js answer them, written from them service by service.

   The video modes it sets (RC_MODES, emitted from MIRAGE: each mode's DAC, attribute registers,
   columns, rows and character height, as MIRAGE's INT 10h AH=00h loads them) and the CGA services:
   the cursor in the BIOS data area, AH=09h's glyphs drawn from MIRAGE's 8x8 ROM font into B800 as
   src/bios.js drawGlyphCGA draws them, AH=0Bh's colour select through the attribute registers as
   cgaToAttr. */
typedef struct { int mode, cols, rows, ch; unsigned char pal[16]; unsigned char dac[768]; } rc_mode;
extern const rc_mode RC_MODES[];
extern const int RC_NMODES;
extern const unsigned char RC_FONT8X8[2048];
static int rc_cgaColor;
static void rc_cgaToAttr(int bg, int intensity, int palette) {
  int i;
  if (bg >= 0) rc_atc[0] = ((bg & 0x08) << 1) | (bg & 0x07);
  for (i = 1; i < 4; i++) {
    if (intensity >= 0) rc_atc[i] = (rc_atc[i] & ~0x10) | (intensity ? 0x10 : 0);
    if (palette >= 0) rc_atc[i] = (rc_atc[i] & ~0x01) | (palette & 1);
  }
}
/* Port 3D9h as src/bios.js has it: the byte kept (read back), and in modes 4 and 5 the background,
   intensity and palette through the attribute registers, as INT 10h AH=0Bh sets them. */
static void rc_cga3d9(int v) { rc_cgaColor = v & 0xff; if (MEM[0x449] == 4 || MEM[0x449] == 5) rc_cgaToAttr(v & 0x0f, v & 0x10, (v >> 5) & 1); }
static int rc_cga3d9r(void) { return rc_cgaColor; }
static void rc_glyphCGA(int c, int col, int row, int color) {
  int fg = (color & 3) ? (color & 3) : 3, x0 = col * 8, y0 = row * 8, gy, half, p;
  for (gy = 0; gy < 8; gy++) {
    int y = y0 + gy, bits, bo;
    if (y >= 200) break;
    bits = RC_FONT8X8[(c & 0xff) * 8 + gy];
    bo = 0xb8000 + ((y & 1) ? 0x2000 : 0) + (y >> 1) * 80 + (x0 >> 2);
    for (half = 0; half < 2; half++) {
      int bval = 0;
      for (p = 0; p < 4; p++) if (bits & (0x80 >> (half * 4 + p))) bval |= fg << ((3 - p) * 2);
      MEM[bo + half] = bval;
    }
  }
}
#ifdef RC_DOS_PSP
/* DOS's version and memory, as src/dos.js answers them: version 5.0 (AH=30h); the blocks AH=48h hands
   out over the gaps above the program's own block (first fit, the strategy at entry; another is not
   modelled), AH=49h frees, AH=4Ah resizes (the program's own block moving the floor); every block
   behind its MCB, the chain rewritten after each change as syncMCB writes it (one program, no EXEC). */
#define RC_MEMTOP 0x9fff
static int rc_mfloor = RC_DOS_FLOOR, rc_nal, rc_alseg[64], rc_alpar[64];
static void rc_mcb(int sg, int sig, int owner, int size) { int b = sg << 4, i; MEM[b] = sig; RW(b + 1) = owner & 0xffff; RW(b + 3) = size & 0xffff; for (i = 5; i < 16; i++) MEM[b + i] = 0; }
static void rc_alsort(void) { int i, j, t; for (i = 1; i < rc_nal; i++) for (j = i; j > 0 && rc_alseg[j - 1] > rc_alseg[j]; j--) { t = rc_alseg[j]; rc_alseg[j] = rc_alseg[j - 1]; rc_alseg[j - 1] = t; t = rc_alpar[j]; rc_alpar[j] = rc_alpar[j - 1]; rc_alpar[j - 1] = t; } }
static void rc_syncmcb(void) {
  int cs[200], sz[200], ow[200], n = 0, cur, i, fl = rc_mfloor < RC_MEMTOP ? rc_mfloor : RC_MEMTOP;
  cs[n] = RC_DOS_BASE - 1; sz[n] = fl - RC_DOS_BASE; ow[n++] = RC_DOS_PSP;
  cur = fl;
  rc_alsort();
  for (i = 0; i < rc_nal; i++) {
    if (rc_alseg[i] <= fl) continue;          /* (syncMCB: the blocks above the program's own) */
    if (rc_alseg[i] - 1 > cur) { cs[n] = cur; sz[n] = rc_alseg[i] - 1 - cur - 1; ow[n++] = 0; }
    cs[n] = rc_alseg[i] - 1; sz[n] = rc_alpar[i]; ow[n++] = RC_DOS_PSP;
    cur = rc_alseg[i] + rc_alpar[i];
  }
  if (RC_MEMTOP - cur >= 2) { cs[n] = cur; sz[n] = RC_MEMTOP - cur - 1; ow[n++] = 0; }
  for (i = 0; i < n; i++) rc_mcb(cs[i], i == n - 1 ? 0x5a : 0x4d, ow[i], sz[i]);
}
static int rc_dosmem(rc_regs *r) {
  int ah = (r->ax >> 8) & 0xff, i;
#define RC_ERR(c) { r->flags |= 1; r->ax = (c); return 0; }
  if (ah == 0x30) { r->ax = 5; r->bx = 0; r->cx = 0; return 0; }
  if (ah == 0x62) { r->bx = RC_DOS_PSP; r->flags &= ~1; return 0; }   /* the PSP: the program's own */
  if (ah == 0x48) {
    int par = r->bx & 0xffff, cur = rc_mfloor, best = 0, at = -1, g0, g1;
    if (RC_DOS_FIT != 0 || rc_nal == 64) return 0x2100 | ah;
    rc_alsort();
    for (i = 0; i <= rc_nal; i++) {
      if (i < rc_nal && rc_alseg[i] <= cur) { if (rc_alseg[i] + rc_alpar[i] > cur) cur = rc_alseg[i] + rc_alpar[i]; continue; }
      g0 = cur; g1 = i < rc_nal ? rc_alseg[i] - 1 : RC_MEMTOP;
      if (g1 - g0 - 1 > best) best = g1 - g0 - 1;
      if (at < 0 && g1 - g0 - 1 >= par) at = g0 + 1;
      if (i < rc_nal) cur = rc_alseg[i] + rc_alpar[i];
    }
    if (at < 0) { r->bx = best; RC_ERR(8) }
    rc_alseg[rc_nal] = at; rc_alpar[rc_nal++] = par; rc_syncmcb();
    r->ax = at; r->flags &= ~1; return 0;
  }
  if (ah == 0x49) {
    for (i = 0; i < rc_nal && rc_alseg[i] != r->es; i++) ;
    if (i == rc_nal) RC_ERR(9)
    rc_alseg[i] = rc_alseg[--rc_nal]; rc_alpar[i] = rc_alpar[rc_nal]; rc_syncmcb();
    r->flags &= ~1; return 0;
  }
  {   /* AH=4Ah */
    int sg = r->es, want = r->bx & 0xffff, next = RC_MEMTOP;
    for (i = 0; i < rc_nal; i++) if (rc_alseg[i] > sg && rc_alseg[i] - 1 < next) next = rc_alseg[i] - 1;
    if (want > next - sg) { r->bx = next - sg; RC_ERR(8) }
    for (i = 0; i < rc_nal && rc_alseg[i] != sg; i++) ;
    if (i < rc_nal) rc_alpar[i] = want;
    else if (sg == RC_DOS_PSP) rc_mfloor = sg + want;
    rc_syncmcb();
    r->flags &= ~1; return 0;
  }
#undef RC_ERR
}
#endif
static int rc_video10(rc_regs *r) {
  int ah = (r->ax >> 8) & 0xff, al = r->ax & 0xff, mode = MEM[0x449], i;
  if (ah == 0x00) {
    const rc_mode *mi = 0;
    for (i = 0; i < RC_NMODES; i++) if (RC_MODES[i].mode == (al & 0x7f)) mi = &RC_MODES[i];
    if (!mi) return 0x1000 | r->ax;
    mode = al & 0x7f;
    MEM[0x449] = mode; RW(0x463) = mode == 7 ? 0x3b4 : 0x3d4;
    rc_out(0x3c8, 0);
    for (i = 0; i < 768; i++) rc_out(0x3c9, mi->dac[i]);
    RW(0x44a) = mi->cols; MEM[0x484] = mi->rows - 1; RW(0x485) = mi->ch;
    memcpy(rc_atc, mi->pal, 16);
    if (mode <= 3 || mode == 7) { MEM[0x460] = 0x07; MEM[0x461] = 0x06; }      /* cursor shape 0607h */
#ifdef RC_PLANAR
    if (!rc_vsetmode(al)) return 0x1000 | r->ax;      /* the card's registers, a planar mode's planes cleared */
#endif
    /* A planar mode (0Dh-12h, 6Ah) without RC_PLANAR: its memory the card's planes, not modelled --
       nothing in MEM; a program drawing in it is caught by the frames. */
    if (!(al & 0x80) && mode == 0x13) memset(MEM + 0xa0000, 0, 64000);   /* mode 13h: its pixels, the cursor left */
    else if (!(al & 0x80) && !((mode >= 0x0d && mode <= 0x12) || mode == 0x6a)) {
      if (mode >= 4 && mode <= 6) memset(MEM + 0xb8000, 0, 0x4000);
      else for (i = 0; i < 80 * 25; i++) RW(0xb8000 + i * 2) = 0x0720;
      MEM[0x450] = 0; MEM[0x451] = 0;
    }
    rc_setmode(mode);
    return 0;
  }
  if (ah == 0x02) { MEM[0x450] = r->dx & 0xff; MEM[0x451] = (r->dx >> 8) & 0xff; return 0; }
  /* AH=0Fh the mode, its columns and the page (src/bios.js). */
  if (ah == 0x0f) { r->ax = ((RW(0x44a) & 0xff) << 8) | mode; r->bx = MEM[0x462] << 8; return 0; }
#ifdef RC_PLANAR
  /* AH=05h the page, and in a planar mode the CRTC's start at it: the page flip (src/bios.js). */
  if (ah == 0x05) {
    int size = mode == 0x0d ? 0x2000 : mode == 0x0e ? 0x4000 : (mode == 0x0f || mode == 0x10) ? 0x8000 : 0;
    MEM[0x462] = al;
    if (size && rc_vpl) { int start = (al * size) & 0xffff; RW(0x44e) = start; rc_vcrtc[0x0c] = (start >> 8) & 0xff; rc_vcrtc[0x0d] = start & 0xff; }
    return 0;
  }
  /* AH=10h the attribute controller's palette (AL=00h one, 02h all sixteen, 07h/09h read them), the
     overscan (01h, 08h: the BIOS's own copy), blink (03h): src/bios.js. */
  if (ah == 0x10 && (al == 0x00 || al == 0x01 || al == 0x02 || al == 0x03 || al == 0x07 || al == 0x08 || al == 0x09)) {
    int bl = r->bx & 0xff, bh = (r->bx >> 8) & 0xff, p = r->es * 16 + (r->dx & 0xffff);
    if (al == 0x00) { if (bl == 0x11) rc_overscan = bh; else rc_atc[bl & 0x0f] = bh & 0x3f; }
    else if (al == 0x01) rc_overscan = bh;
    else if (al == 0x07) r->bx = bl | ((bl == 0x11 ? rc_overscan : bl < 16 ? rc_atc[bl] : 0) << 8);
    else if (al == 0x08) r->bx = bl | ((rc_overscan & 0xff) << 8);
    else if (al == 0x09) { for (i = 0; i < 16; i++) MEM[(p + i) & 0xfffff] = rc_atc[i] & 0x3f; MEM[(p + 16) & 0xfffff] = rc_overscan; }
    else if (al == 0x02) { for (i = 0; i < 16; i++) rc_atc[i] = MEM[(p + i) & 0xfffff] & 0x3f; }
    else rc_vatc[0] = (rc_vatc[0] & ~0x08) | ((bl & 1) ? 0x08 : 0);
    return 0;
  }
#endif
  if (ah == 0x09 || ah == 0x0a) {
    int c = al, at = r->bx & 0xff, n = r->cx & 0xffff, row = MEM[0x451], col = MEM[0x450];
    if (mode == 4 || mode == 5) { for (i = 0; i < n; i++) rc_glyphCGA(c, col + i, row, at); return 0; }
    if (mode <= 3 || mode == 7) {
      for (i = 0; i < n; i++) { if (ah == 0x09) RW(0xb8000 + (row * 80 + col + i) * 2) = c | (at << 8); else MEM[0xb8000 + (row * 80 + col + i) * 2] = c; }
      return 0;
    }
    return -1;
  }
  if (ah == 0x0e && (mode == 4 || mode == 5)) {
    /* The teletype in modes 4 and 5 (src/bios.js teletype, drawGlyphCGA, scrollGfxCGA): BL the colour,
       40 columns, 25 rows, the cursor in the BIOS data area; the last row scrolls the bitmap up a text row. */
    int col = MEM[0x450], row = MEM[0x451], y, b;
    if (al == 0x0d) col = 0;
    else if (al == 0x0a) row++;
    else if (al == 0x08) { if (col > 0) col--; }
    else if (al == 0x07) { }
    else if (al == 0x09) col = (col + 8) & ~7;
    else { rc_glyphCGA(al, col, row, r->bx & 0xff); col++; }
    if (col >= 40) { col = 0; row++; }
    if (row >= 25) {
      for (y = 0; y < 192; y++) for (b = 0; b < 80; b++)
        MEM[0xb8000 + ((y & 1) ? 0x2000 : 0) + (y >> 1) * 80 + b] = MEM[0xb8000 + (((y + 8) & 1) ? 0x2000 : 0) + ((y + 8) >> 1) * 80 + b];
      for (y = 192; y < 200; y++) memset(MEM + 0xb8000 + ((y & 1) ? 0x2000 : 0) + (y >> 1) * 80, 0, 80);
      row = 24;
    }
    MEM[0x450] = col; MEM[0x451] = row;
    return 0;
  }
  if (ah == 0x0b) {
    int bh = (r->bx >> 8) & 0xff, bl = r->bx & 0xff, cga4 = mode == 4 || mode == 5;
    if (bh == 0) { rc_cgaColor = (rc_cgaColor & 0x20) | (bl & 0x1f); if (cga4) rc_cgaToAttr(bl & 0x0f, bl & 0x10, -1); else rc_atc[0] = bl & 0x3f; }
    else { rc_cgaColor = (rc_cgaColor & ~0x20) | ((bl & 1) << 5); if (cga4) rc_cgaToAttr(-1, -1, bl & 1); }
    return 0;
  }
  /* The adapter, as src/bios.js answers: AH=12h BL=10h EGA information (colour, 256K, the switches),
     any other an acknowledgement in AL; AH=1Ah the display combination (VGA colour, no second). */
  if (ah == 0x12) { if ((r->bx & 0xff) == 0x10) { r->bx = 3; r->cx = 9; } else r->ax = (r->ax & 0xff00) | 0x12; return 0; }
  if (ah == 0x1a) { r->ax = 0x1a; r->bx = 8; return 0; }
  return -1;   /* not a game's own: rc_bios's services, the intros' (the DAC's, a text mode's, mode 13h's text) */
}

/* DOS's files: the ones the game opened under MIRAGE, their bytes emitted into the program
   (RC_FILES), read and written in memory -- a write lasts for the run, as MIRAGE's VFS keeps it. The
   handles are MIRAGE's (src/vfs.js): the lowest free number, 0 to 4 the standard devices. CF and AX
   as src/dos.js sets them: AX the error code with CF set (2 not found, 6 a bad handle). */
typedef struct { const char *name; const unsigned char *data; int size; } rc_file;
extern const rc_file RC_FILES[];
extern const int RC_NFILES;
#define RC_MAXFD 32
static struct { int used, file, pos; } rc_fd[RC_MAXFD] = { {1, -1, 0}, {1, -1, 0}, {1, -1, 0}, {1, -1, 0}, {1, -1, 0} };
static unsigned char *rc_fbuf[64];
static int rc_flen[64], rc_fcap[64], rc_nf = -1;
static char rc_fname[64][80];
static void rc_files(void) {
  int k;
  if (rc_nf >= 0) return;
  for (k = 0; k < RC_NFILES; k++) {
    rc_flen[k] = rc_fcap[k] = RC_FILES[k].size; rc_fbuf[k] = (unsigned char *)malloc(rc_fcap[k] ? rc_fcap[k] : 1);
    memcpy(rc_fbuf[k], RC_FILES[k].data, RC_FILES[k].size); strcpy(rc_fname[k], RC_FILES[k].name);
  }
  rc_nf = RC_NFILES;
}
/* The name at a, upper-cased, without a drive or a leading backslash (the game's directory is C:\). */
static void rc_path(int a, char *out) {
  int k = 0, i = 0;
  if (MEM[a] && MEM[a + 1] == ':') i = 2;
  while (MEM[a + i] == '\\') i++;
  for (; MEM[a + i] && k < 79; i++) { int c = MEM[a + i]; out[k++] = c >= 'a' && c <= 'z' ? c - 32 : c; }
  out[k] = 0;
}
static int rc_fdAlloc(int file) { int fd = 0; while (fd < RC_MAXFD && rc_fd[fd].used) fd++; if (fd == RC_MAXFD) return -1; rc_fd[fd].used = 1; rc_fd[fd].file = file; rc_fd[fd].pos = 0; return fd; }
static int rc_dos21(rc_regs *r) {
  int ah = (r->ax >> 8) & 0xff, k, fd = r->bx & 0xffff;
  char name[80];
#define RC_ERR(c) { r->flags |= 1; r->ax = (c); return 0; }
#define RC_OK { r->flags &= ~1; return 0; }
  rc_files();
  /* IOCTL's device information: the five standard handles character devices (80D3h, as src/dos.js
     answers), anything else a file on C: (2) -- MIRAGE asks no more of the handle. */
  if (ah == 0x44) { r->dx = fd <= 4 ? 0x80d3 : 2; r->ax = r->dx; RC_OK }
  /* AH=43h a file's attributes: archive, or not found (2); AL=01h accepted and ignored (src/dos.js). */
  if (ah == 0x43) {
    rc_path(r->ds * 16 + r->dx, name);
    k = 0; while (k < rc_nf && strcmp(rc_fname[k], name)) k++;
    if (k == rc_nf) RC_ERR(2)
    if ((r->ax & 0xff) != 0x01) r->cx = 0x20;
    RC_OK
  }
  if (ah == 0x3d || ah == 0x3c) {
    rc_path(r->ds * 16 + r->dx, name);
    k = 0; while (k < rc_nf && strcmp(rc_fname[k], name)) k++;
    if (k == rc_nf) {
      if (ah == 0x3d || rc_nf == 64 || strchr(name, '\\')) RC_ERR(ah == 0x3d ? 2 : 3)
      strcpy(rc_fname[k], name); rc_fbuf[k] = (unsigned char *)malloc(1); rc_flen[k] = 0; rc_fcap[k] = 1; rc_nf++;
    }
    if (ah == 0x3c) rc_flen[k] = 0;
    if ((r->ax = rc_fdAlloc(k)) < 0) RC_ERR(4)
    RC_OK
  }
  if (fd >= RC_MAXFD || !rc_fd[fd].used) { if (ah == 0x3e || ah == 0x3f || ah == 0x40 || ah == 0x42) RC_ERR(6) return 0x2100 | ah; }
  if (ah == 0x3e) { rc_fd[fd].used = 0; RC_OK }
  if (rc_fd[fd].file < 0) return 0x2100 | ah;          /* a standard device: not modelled */
  k = rc_fd[fd].file;
  if (ah == 0x3f) {
    int n = r->cx & 0xffff, a = r->ds * 16 + (r->dx & 0xffff), p = rc_fd[fd].pos;
    if (n > 0x10000 - (r->dx & 0xffff)) n = 0x10000 - (r->dx & 0xffff);
    if (p + n > rc_flen[k]) n = rc_flen[k] > p ? rc_flen[k] - p : 0;
    memcpy(MEM + a, rc_fbuf[k] + p, n); rc_fd[fd].pos = p + n; r->ax = n; RC_OK
  }
  if (ah == 0x40) {
    int n = r->cx & 0xffff, a = r->ds * 16 + (r->dx & 0xffff), p = rc_fd[fd].pos;
    if (n > 0x10000 - (r->dx & 0xffff)) n = 0x10000 - (r->dx & 0xffff);
    if (p + n > rc_fcap[k]) { rc_fcap[k] = p + n; rc_fbuf[k] = (unsigned char *)realloc(rc_fbuf[k], rc_fcap[k]); }
    if (p > rc_flen[k]) memset(rc_fbuf[k] + rc_flen[k], 0, p - rc_flen[k]);
    memcpy(rc_fbuf[k] + p, MEM + a, n); rc_fd[fd].pos = p + n; if (p + n > rc_flen[k]) rc_flen[k] = p + n; r->ax = n; RC_OK
  }
  if (ah == 0x42) {
    int al = r->ax & 0xff, off = (int)(((unsigned)r->cx << 16) | (unsigned)r->dx), pos;
    pos = al == 1 ? rc_fd[fd].pos + off : al == 2 ? rc_flen[k] + off : off;
    if (pos < 0) pos = 0;
    rc_fd[fd].pos = pos; r->dx = (pos >> 16) & 0xffff; r->ax = pos & 0xffff; RC_OK
  }
#undef RC_ERR
#undef RC_OK
  return 0x2100 | ah;
}
#endif

#ifdef RC_PITBASE
/* Returns 0, or the interrupt it does not model (the program then stops: never a silent no-op). */
static void rc_glyph13(int c, int col, int row, int fg) {
  int x0 = col * 8, y0 = row * 8, gy, gx;
  if (!RC_GLYPHS) return;                     /* no font: MIRAGE leaves the screen alone (drawGlyph13) */
  for (gy = 0; gy < 8; gy++) {
    int y = y0 + gy, bits;
    if (y >= 200) break;
    bits = RC_FONT8[(c & 0xff) * 8 + gy];
    for (gx = 0; gx < 8 && x0 + gx < 320; gx++) MEM[0xa0000 + y * 320 + x0 + gx] = (bits & (0x80 >> gx)) ? fg : 0;
  }
}
/* src/bios.js teletype in mode 13h; DOS's output goes through it too, in the BIOS's attribute (rc_attr:
   07h, then what INT 10h AH=09h last wrote). */
static int rc_attr = 0x07;
static void rc_tty13(int c, int fg) {
  int row = MEM[0x451], col = MEM[0x450];
  if (c == 0x0d) col = 0;
  else if (c == 0x0a) row++;
  else if (c == 0x08) { if (col > 0) col--; }
  else if (c == 0x07) { }
  else if (c == 0x09) col = (col + 8) & ~7;
  else { rc_glyph13(c, col, row, fg); col++; }
  if (col >= 40) { col = 0; row++; }
  if (row >= 25) { memmove(MEM + 0xa0000, MEM + 0xa0000 + 8 * 320, 192 * 320); memset(MEM + 0xa0000 + 192 * 320, 0, 8 * 320); row = 24; }
  MEM[0x450] = col; MEM[0x451] = row;
}
/* The text modes as src/bios.js writes them: 80x25 cells at B800 whatever the mode's width (COLS, ROWS),
   a window scrolled up or down with blanks of the attribute given (scrollWindow), and the teletype --
   DOS's output too -- in the BIOS's attribute, scrolling the whole screen at the last row (teletype). */
#define RC_TEXT(m) ((m) <= 3 || (m) == 7)
static void rc_scrollText(int up, int lines, int attr, int top, int left, int bottom, int right) {
  int r, c, height, blank = 0x20 | ((attr & 0xff) << 8);
  if (top < 0) top = 0;
  if (left < 0) left = 0;
  if (bottom > 24) bottom = 24;
  if (right > 79) right = 79;
  if (top > bottom || left > right) return;
  height = bottom - top + 1;
#define RC_CELL(r, c) RW(0xb8000 + ((r) * 80 + (c)) * 2)
  if (lines <= 0 || lines >= height) { for (r = top; r <= bottom; r++) for (c = left; c <= right; c++) RC_CELL(r, c) = blank; return; }
  if (up) {
    for (r = top; r <= bottom - lines; r++) for (c = left; c <= right; c++) RC_CELL(r, c) = RC_CELL(r + lines, c);
    for (r = bottom - lines + 1; r <= bottom; r++) for (c = left; c <= right; c++) RC_CELL(r, c) = blank;
  } else {
    for (r = bottom; r >= top + lines; r--) for (c = left; c <= right; c++) RC_CELL(r, c) = RC_CELL(r - lines, c);
    for (r = top; r < top + lines; r++) for (c = left; c <= right; c++) RC_CELL(r, c) = blank;
  }
#undef RC_CELL
}
static void rc_ttyText(int c, int attr) {
  int row = MEM[0x451], col = MEM[0x450];
  if (c == 0x0d) col = 0;
  else if (c == 0x0a) row++;
  else if (c == 0x08) { if (col > 0) col--; }
  else if (c == 0x07) { }
  else if (c == 0x09) col = (col + 8) & ~7;
  else { RW(0xb8000 + (row * 80 + col) * 2) = (c & 0xff) | ((attr & 0xff) << 8); col++; }
  if (col >= 80) { col = 0; row++; }
  if (row >= 25) { rc_scrollText(1, 1, attr, 0, 0, 24, 79); row = 24; }
  MEM[0x450] = col; MEM[0x451] = row;
}
/* A character of DOS's output (src/dos.js out: the BIOS's teletype in its attribute). */
static void rc_dosOut(int c) {
  if (MEM[0x449] == 0x13 && RC_FONT8_OFF >= 0) rc_tty13(c, rc_attr);
  else if (RC_TEXT(MEM[0x449])) rc_ttyText(c, rc_attr);
  else putchar(c);
}
#ifdef RC_GAME
/* INT 21h AH=2Ah and 2Ch, the date and the time, as src/dos.js derives them from the BIOS's tick count
   (0040:006C, 1573040 a day) from 1990-01-01, a Monday. */
static int rc_dostime(rc_regs *r) {
  unsigned t = (unsigned)RL(0x46c);
  if ((r->ax >> 8 & 0xff) == 0x2c) {
    long long hs = (long long)(t % 1573040u) * 8640000 / 1573040;
    r->cx = (int)(((hs / 360000) << 8) | ((hs / 6000) % 60));
    r->dx = (int)((((hs / 100) % 60) << 8) | (hs % 100));
  } else {
    long long z = t / 1573040u + 7305 + 719468, era = z / 146097, doe = z - era * 146097;   /* days from 1970, then Hinnant's civil_from_days */
    long long yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365, y = yoe + era * 400, doy = doe - (365 * yoe + yoe / 4 - yoe / 100), mp = (5 * doy + 2) / 153;
    int d = (int)(doy - (153 * mp + 2) / 5 + 1), m = (int)(mp < 10 ? mp + 3 : mp - 9);
    r->cx = (int)(y + (m <= 2));
    r->dx = (m << 8) | d;
    r->ax = (r->ax & 0xff00) | (int)((t / 1573040u + 1) % 7);
  }
  return 0;
}
#endif
static int rc_bios(int n, rc_regs *r) {
  int ah = (r->ax >> 8) & 0xff, al = r->ax & 0xff, i;
#ifdef RC_GAME
  if (n == 0x10 && (i = rc_video10(r)) >= 0) return i;
  if (n == 0x21 && ((ah >= 0x3c && ah <= 0x43) || r->ax == 0x4400)) return rc_dos21(r);
  if (n == 0x21 && (ah == 0x2a || ah == 0x2c)) return rc_dostime(r);
  /* AH=0Dh (a disk reset, a game saving its scores): a function src/dos.js leaves to its default, AL 0 and the flags kept. */
  if (n == 0x21 && ah == 0x0d) { r->ax &= 0xff00; return 0; }
#ifdef RC_DOS_PSP
  if (n == 0x21 && (ah == 0x30 || ah == 0x48 || ah == 0x49 || ah == 0x4a || ah == 0x62)) return rc_dosmem(r);
#endif
#endif
  if (n == 0x10) {
#ifdef RC_PLANAR
    /* The BIOS's text and pixels in a planar mode (src/bios.js drawGlyphPlanar, scrollWindowPlanar,
       AH=0Ch/0Dh): not modelled. */
    if (rc_vplanar && (ah == 0x06 || ah == 0x07 || ah == 0x09 || ah == 0x0a || ah == 0x0c || ah == 0x0d || ah == 0x0e || ah == 0x13)) return 0x1000 | r->ax;
    /* The card's registers too (a planar mode set by an intro is not modelled: its DAC, its BIOS data). */
    if (ah == 0x00 && (((al & 0x7f) > 3 && (al & 0x7f) != 0x13) || !rc_vsetmode(al))) return 0x1000 | r->ax;
#endif
    if (ah == 0x00 && (al & 0x7f) <= 3) {
      /* A text mode as src/bios.js sets it: the BDA's mode, CRTC base, columns, rows and cell, the
         cursor's shape 0607h, the screen blanked in 07h and the cursor home (unless AL bit 7), its DAC. */
      int m = al & 0x7f;
      rc_setmode(r->ax);
      MEM[0x449] = m; RW(0x463) = 0x3d4; RW(0x44a) = m < 2 ? 40 : 80; MEM[0x484] = 24; RW(0x485) = 16;
      MEM[0x460] = 0x07; MEM[0x461] = 0x06;
      if (!(al & 0x80)) { for (i = 0; i < 80 * 25; i++) RW(0xb8000 + i * 2) = 0x0720; MEM[0x450] = 0; MEM[0x451] = 0; }
      rc_out(0x3c8, 0);
      for (i = 0; i < 768; i++) rc_out(0x3c9, RC_DAC3[i]);
      if (RC_ATC3[0]) memcpy(rc_atc, RC_ATC3 + 1, 16);
      return 0;
    }
    if (ah == 0x00) {
      rc_setmode(r->ax);
      if ((al & 0x7f) == 0x13) {
        if (!(al & 0x80)) memset(MEM + 0xa0000, 0, 64000);
        rc_out(0x3c8, 0);
        for (i = 0; i < 768; i++) rc_out(0x3c9, RC_DAC13[i]);
        if (RC_ATC13[0]) memcpy(rc_atc, RC_ATC13 + 1, 16);
      }
      MEM[0x449] = al & 0x7f;
      return 0;
    }
    if (ah == 0x11 && al >= 0x22 && al <= 0x24) {   /* a ROM graphics font (src/bios.js): INT 43h at it, the BDA's rows and height */
      int bl = r->bx & 0xff, rows = bl == 1 ? 14 : bl == 2 ? 25 : bl == 3 ? 43 : (r->dx & 0xff);
      int pts = al == 0x22 ? 14 : al == 0x23 ? 8 : 16, off = al == 0x22 ? RC_FONT14_OFF : al == 0x23 ? RC_FONT8_OFF : RC_FONT16_OFF;
      if (off < 0) return 0x1000 | r->ax;
      memcpy(MEM + 0xf0000 + off, al == 0x22 ? RC_FONT14 : al == 0x23 ? RC_FONT8 : RC_FONT16, 256 * pts);
      RW(0x43 * 4) = off; RW(0x43 * 4 + 2) = 0xf000;
      MEM[0x484] = (rows - 1) & 0xff; RW(0x485) = pts;
      return 0;
    }
    if (ah == 0x11 && al == 0x30) {          /* font information: ES:BP the font BH names (src/bios.js), CX and DL the screen's */
      int bh = (r->bx >> 8) & 0xff, pts = 8, half = 0, off = RC_FONT8_OFF; const unsigned char *src = RC_FONT8;
      if (bh == 2 || bh == 5) { pts = 14; src = RC_FONT14; off = RC_FONT14_OFF; }
      else if (bh == 6 || bh == 7) { pts = 16; src = RC_FONT16; off = RC_FONT16_OFF; }
      else if (bh == 0 || bh == 4) half = 128 * 8;
      if (off < 0) return 0x1000 | r->ax;
      memcpy(MEM + 0xf0000 + off, src, 256 * pts);
      r->es = 0xf000; r->bp = (off + half) & 0xffff;
      r->cx = RW(0x485) ? RW(0x485) : pts; r->dx = (r->dx & 0xff00) | (MEM[0x484] ? MEM[0x484] : 24);
      return 0;
    }
    /* Text in mode 13h, as src/bios.js draws it: the cursor in the BIOS data area (0450h column,
       0451h row), 8x8 glyphs from the ROM font (RC_FONT8, MIRAGE's font8x8) in colour BL over 0, 40
       columns and 25 rows, the teletype's controls, wrap and one-row scroll (drawGlyph13, teletype,
       scrollGfx13). */
    if (ah == 0x02) { MEM[0x450] = r->dx & 0xff; MEM[0x451] = (r->dx >> 8) & 0xff; return 0; }
    /* The cursor's shape as asked, in the BIOS data area (src/bios.js setCursorShape: 0460h end, 0461h
       start; the CRTC's copy is not in the frame), and read back with the position. */
    if (ah == 0x01) { MEM[0x460] = r->cx & 0xff; MEM[0x461] = (r->cx >> 8) & 0xff; return 0; }
    if (ah == 0x03) { r->dx = MEM[0x450] | (MEM[0x451] << 8); r->cx = RW(0x460); return 0; }
    if (RC_TEXT(MEM[0x449])) {
      int row = MEM[0x451], col = MEM[0x450];
      if (ah == 0x0e) { rc_ttyText(al, rc_attr); return 0; }
      if (ah == 0x09 || ah == 0x0a) {
        int n = r->cx & 0xffff, at = r->bx & 0xff;
        for (i = 0; i < n; i++) { if (ah == 0x09) RW(0xb8000 + (row * 80 + col + i) * 2) = al | (at << 8); else MEM[0xb8000 + (row * 80 + col + i) * 2] = al; }
        if (ah == 0x09) rc_attr = at;
        return 0;
      }
      if (ah == 0x06 || ah == 0x07) { rc_scrollText(ah == 0x06, al, (r->bx >> 8) & 0xff, (r->cx >> 8) & 0xff, r->cx & 0xff, (r->dx >> 8) & 0xff, r->dx & 0xff); return 0; }
      if (ah == 0x08) { r->ax = RW(0xb8000 + (row * 80 + col) * 2); return 0; }
      if (ah == 0x13) {                      /* a string at ES:BP from DH,DL: AL bit 1 pairs with attributes, else BL; bit 0 moves the cursor */
        int a = r->es * 16 + r->bp, n = r->cx & 0xffff, at;
        MEM[0x450] = r->dx & 0xff; MEM[0x451] = (r->dx >> 8) & 0xff;
        for (i = 0; i < n; i++) { int c = MEM[(a++) & 0xfffff]; at = (al & 2) ? MEM[(a++) & 0xfffff] : (r->bx & 0xff); rc_ttyText(c, at); }
        if (!(al & 1)) { MEM[0x450] = col; MEM[0x451] = row; }
        return 0;
      }
    }
    if (MEM[0x449] == 0x13 && (ah == 0x0e || ah == 0x09 || ah == 0x0a)) {
      int row = MEM[0x451], col = MEM[0x450], fg = r->bx & 0xff;
      if (RC_FONT8_OFF < 0) return 0x1000 | r->ax;
      if (ah != 0x0e) { int n = r->cx & 0xffff; for (i = 0; i < n && col + i < 40; i++) rc_glyph13(al, col + i, row, fg); if (ah == 0x09) rc_attr = fg; return 0; }
      rc_tty13(al, fg);
      return 0;
    }
#ifdef RC_NOVBE
    /* VBE with no mode listed (src/bios.js on the oracle's 1 MiB machine): a standard VGA mode through
       4F02h set as AH=00h would (BX bit 15 AL's bit 7), 4F03h the BIOS's mode, the rest of a mode's
       calls failing, 014Fh. */
    if (ah == 0x4f) {
      if (al == 0x02 && (r->bx & 0x1ff) < 0x100) {
        rc_regs q = *r; int e;
        q.ax = (r->bx & 0x7f) | ((r->bx & 0x8000) ? 0x80 : 0);
        if ((e = rc_bios(0x10, &q))) return e;
        *r = q; r->ax = 0x004f; return 0;
      }
      if (al == 0x03) { r->bx = MEM[0x449]; r->ax = 0x004f; return 0; }
      if (al == 0x01 || al == 0x02 || al == 0x05 || al == 0x06 || al == 0x07) { r->ax = 0x014f; return 0; }
    }
#endif
    if (ah == 0x10 && al == 0x10) {          /* set one DAC register: BX, DH red, CH green, CL blue */
      rc_out(0x3c8, r->bx & 0xff); rc_out(0x3c9, (r->dx >> 8) & 0x3f); rc_out(0x3c9, (r->cx >> 8) & 0x3f); rc_out(0x3c9, r->cx & 0x3f);
      return 0;
    }
    if (ah == 0x10 && al == 0x12) {          /* set a block: BX first, CX count, ES:DX the table */
      int a = r->es * 16 + r->dx;
      rc_out(0x3c8, r->bx & 0xff);
      for (i = 0; i < (r->cx & 0xffff) * 3; i++) rc_out(0x3c9, MEM[a + i] & 0x3f);
      return 0;
    }
    return 0x1000 | r->ax;
  }
  if (n == 0x12) { r->ax = RW(0x413); return 0; }   /* memory size, from the BIOS data area */
  if (n == 0x11) { r->ax = RW(0x410); return 0; }   /* the equipment word, from the BIOS data area */
  if (n == 0x1a && ah == 0x00) {                     /* the BIOS's tick count (src/rtc.js): CX:DX, AL 0, CF clear */
    r->cx = RW(0x46e); r->dx = RW(0x46c); r->ax &= 0xff00; r->flags &= ~1; return 0;
  }
  if (n == 0x1a && ah == 0x01) {                     /* the tick count set (src/rtc.js): from CX:DX, midnight's flag cleared */
    RW(0x46e) = r->cx; RW(0x46c) = r->dx; MEM[0x470] = 0; r->ax &= 0x00ff; r->flags &= ~1; return 0;
  }
  if (n == 0x13) {
    /* The disk BIOS with no drive attached, as MIRAGE runs a game (src/disk.js): A:'s reset succeeds,
       anything else that needs a medium (a read, a write, a verify) fails with 80h, not ready. */
    int code = (ah == 0x00 && (r->dx & 0xff) == 0) ? 0 : (ah == 0x00 || ah == 0x02 || ah == 0x03 || ah == 0x04) ? 0x80 : -1;
    if (code < 0) return 0x1300 | ah;
    r->ax = (r->ax & 0xff) | (code << 8);
    if (code) r->flags |= 1; else r->flags &= ~1;
    return 0;
  }
  if (n == 0x16 && rc_play && (ah == 0x00 || ah == 0x10 || ah == 0x01 || ah == 0x11)) {
    /* Playing: the keys typed, src/keyboard.js's keyQueue; AH=00h waits for one, the window alive. */
    int k;
    if (ah == 0x01 || ah == 0x11) { rc_in(0x60); k = rc_liveBios(0); if (k < 0) r->flags |= 0x40; else { r->ax = k; r->flags &= ~0x40; } return 0; }
    while ((k = rc_liveBios(1)) < 0) rc_idle();
    r->ax = k; return 0;
  }
  if (n == 0x16) {
    /* The scripted keys' BIOS side (RC_BAT/RC_BKEY): MIRAGE's keyQueue, which src/keyboard.js fills
       at each key press beside the scancodes; here a key is in it from its count on. */
    while (rc_btail < RC_NBKEYS && RC_BAT[rc_btail] <= rc_ic) rc_btail++;
    if (ah == 0x01 || ah == 0x11) {          /* key waiting? ZF=1 no; ESC when the run is over */
      if (rc_in(0x60) == 1) {
#ifdef RC_GAME
        exit(0);                             /* a game's run ends at its last frame, there: it has no ESC to leave by */
#endif
        r->ax = 0x011b; r->flags &= ~0x40;
      } else if (rc_bhead < rc_btail) { r->ax = RC_BKEY[rc_bhead]; r->flags &= ~0x40; }
      else r->flags |= 0x40;
      return 0;
    }
    if (ah == 0x00 || ah == 0x10) {
      if (RC_NBKEYS) {                       /* a script: its next key; none waiting would block MIRAGE */
        if (rc_bhead < rc_btail) { r->ax = RC_BKEY[rc_bhead++]; return 0; }
        /* None yet: MIRAGE blocks, the INT run again an instruction at a time (src/machine.js block)
           until the script's next key is in its queue, at that key's count. */
        if (rc_btail < RC_NBKEYS) {
          /* A program waiting for its input (a turn-based game, a menu): a frame point, before the wait. */
          if (rc_in(0x60) == 1) {
#ifdef RC_GAME
            exit(0);
#endif
            r->ax = 0x011b; return 0;
          }
          rc_waited = RC_BAT[rc_btail] - rc_ic; rc_btail++; r->ax = RC_BKEY[rc_bhead++]; return 0;
        }
        printf("int 16h ah=00h with no key waiting: MIRAGE would wait\n"); return 0x1600 | ah;
      }
      rc_in(0x60); r->ax = 0x011b; return 0;
    }
    return 0x1600 | ah;
  }
  if (n == 0x21 && ah == 0x0c && al == 0) return 0;   /* flush the keyboard buffer, call nothing */
  if (n == 0x21 && ah == 0x02) { rc_dosOut(r->dx & 0xff); return 0; }   /* a character, DL (src/dos.js leaves AL) */
  if (n == 0x21 && ah == 0x09) {           /* print a $-terminated string at DS:DX, on the platform's console */
    int a = r->ds * 16 + r->dx, k;
    for (k = 0; k < 4096 && MEM[a + k] != '$'; k++) rc_dosOut(MEM[a + k]);
    r->ax = (r->ax & 0xff00) | 0x24;          /* AL = '$', as src/dos.js leaves it */
    return 0;
  }
  if (n == 0x21 && ah == 0x25) { RW(al * 4) = r->dx; RW(al * 4 + 2) = r->ds; return 0; }   /* set a vector: DS:DX */
  if (n == 0x21 && ah == 0x35) { r->bx = RW(al * 4); r->es = RW(al * 4 + 2); return 0; }    /* get a vector: ES:BX */
  return n << 8;
}
#endif
#endif
