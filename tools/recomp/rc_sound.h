/* rc_sound.h -- the sound of a program tools/recomp translated, included by rc.h on both platforms:
   the OPL2/OPL3 synthesis of MIRAGE's src/opl.js and the PC speaker's timeline of src/audio.js and
   src/bios.js, written again in C from them, register for register and sample for sample.

   The machine's time is the instruction count at MIRAGE's rate (src/audio.js clock(): 18.2065 PIT
   periods of RC_PITBASE instructions a second), the play mode's real clock when playing (rc.h RC_T).

   OPL: createOPL's core (36 operators, their envelope, phase and log-sine/exponential stages, rhythm
   mode, four-operator channels; OPL_RATE samples a second) and installOPL's lazy rendering: each
   register write first renders the samples up to that moment, none before a key has ever been
   pressed. The samples go to the platform: rc_sndPcm(lr, n), interleaved left/right.
   Speaker: port 61h's two low bits and channel 2's frequency, each change stamped (audio.js
   onSpeaker); rc_spkRender draws them at any rate as audio.js pull() does.

   RC_SNDLOG=file (the environment): every write to a sound port, "count port value" a line, for
   tools/recomp/sound.mjs to hold to MIRAGE's. */
#ifndef RC_SOUND_H
#define RC_SOUND_H

#define RC_OPL_RATE 49716
void rc_sndPcm(const short *lr, int n);   /* the platform's: n stereo samples of the OPL */

/* ---- the chip's ROMs (opl.js), computed once ---- */
static unsigned short rc_LOGSIN[256], rc_EXPROM[256];
static int rc_WAVE[8 * 1024];
static const int rc_MUL2[16] = { 1, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 20, 24, 24, 30, 30 };
static const int rc_KSLROM[16] = { 0, 32, 40, 45, 48, 51, 53, 55, 56, 58, 59, 60, 61, 62, 63, 64 };
static const int rc_KSLSHIFT[4] = { 8, 1, 2, 0 };
static const int rc_EG_STEP[4][4] = { { 0, 0, 0, 0 }, { 1, 0, 0, 0 }, { 1, 0, 1, 0 }, { 1, 1, 1, 0 } };
static const int rc_SLOT[32] = { 0, 1, 2, 3, 4, 5, -1, -1, 6, 7, 8, 9, 10, 11, -1, -1, 12, 13, 14, 15, 16, 17, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1 };
static const int rc_CH_SLOT[9] = { 0, 1, 2, 6, 7, 8, 12, 13, 14 };
enum { RC_ATTACK, RC_DECAY, RC_SUSTAIN, RC_RELEASE };
#define RC_MZERO (-1)
#define RC_MFB (-2)
enum { RC_T2OP, RC_T4OP, RC_T4OP2, RC_TDRUM };

typedef struct { int i, mult, ksr, egt, vib, am, ksl, tl, ar, dr, sl, rr, wf, key, egRout, egOut, egGen, egKsl, egBase, ch;
  int phase, phaseOut, pgReset, out, prout, fbmod, mod; } rc_oslot;
typedef struct { int c, s0, s1, fnumReg, blockReg, fnum, block, ksv, fb, con, cha, chb, type, outs[4], nouts, pair; } rc_ochan;
static rc_oslot rc_os[36];
static rc_ochan rc_oc[18];
static struct { int newm, nts, rhy, timer, egTimerRem, egState, egAdd, egTimerLo, tremoloPos, tremolo, tremoloShift, vibPos, vibShift;
  unsigned noise; unsigned long long egTimer; int rmHh2, rmHh3, rmHh7, rmHh8, rmTc3, rmTc5, mixR, keyed, ready; } rc_chip;

static int rc_waveLog(int wf, int ph) {
  int l, neg = 0;
  switch (wf) {
    case 0: neg = !!(ph & 0x200); l = rc_LOGSIN[(ph & 0x100) ? (ph & 0xff) ^ 0xff : ph & 0xff]; break;
    case 1: l = (ph & 0x200) ? 0x1000 : rc_LOGSIN[(ph & 0x100) ? (ph & 0xff) ^ 0xff : ph & 0xff]; break;
    case 2: l = rc_LOGSIN[(ph & 0x100) ? (ph & 0xff) ^ 0xff : ph & 0xff]; break;
    case 3: l = (ph & 0x100) ? 0x1000 : rc_LOGSIN[ph & 0xff]; break;
    case 4: neg = (ph & 0x300) == 0x100; l = (ph & 0x200) ? 0x1000 : rc_LOGSIN[(ph & 0x80) ? ((ph ^ 0xff) << 1) & 0xff : (ph << 1) & 0xff]; break;
    case 5: l = (ph & 0x200) ? 0x1000 : rc_LOGSIN[(ph & 0x80) ? ((ph ^ 0xff) << 1) & 0xff : (ph << 1) & 0xff]; break;
    case 6: neg = !!(ph & 0x200); l = 0; break;
    default: if (ph & 0x200) { neg = 1; ph = (ph & 0x1ff) ^ 0x1ff; } l = ph << 3;
  }
  return neg ? l | 0x10000 : l;
}
static int rc_expLevel(int l) { if (l > 0x1fff) l = 0x1fff; return (rc_EXPROM[l & 0xff] << 1) >> (l >> 8); }
static int rc_wave(int wf, int ph, int env) {
  int w = rc_WAVE[(wf << 10) | (ph & 0x3ff)], v = rc_expLevel((w & 0xffff) + (env << 3));
  return (w & 0x10000) ? ~v : v;
}

static void rc_oroute(rc_ochan *ch) {
  rc_oslot *S = rc_os;
  if (ch->type == RC_TDRUM) {
    if (ch->c == 7 || ch->c == 8) { S[ch->s0].mod = RC_MZERO; S[ch->s1].mod = RC_MZERO; ch->outs[0] = ch->s0; ch->outs[1] = ch->s0; ch->outs[2] = ch->s1; ch->outs[3] = ch->s1; ch->nouts = 4; return; }
    S[ch->s0].mod = RC_MFB; S[ch->s1].mod = ch->con ? RC_MZERO : ch->s0; ch->outs[0] = ch->s1; ch->outs[1] = ch->s1; ch->nouts = 2; return;
  }
  if (ch->type == RC_T4OP || ch->type == RC_T4OP2) {
    rc_ochan *F = ch->type == RC_T4OP ? ch : &rc_oc[ch->pair], *X = &rc_oc[F->pair];
    F->nouts = 0;
    S[F->s0].mod = RC_MFB;
    switch ((F->con << 1) | X->con) {
      case 0: S[F->s1].mod = F->s0; S[X->s0].mod = F->s1; S[X->s1].mod = X->s0; X->outs[0] = X->s1; X->nouts = 1; break;
      case 1: S[F->s1].mod = F->s0; S[X->s0].mod = RC_MZERO; S[X->s1].mod = X->s0; X->outs[0] = F->s1; X->outs[1] = X->s1; X->nouts = 2; break;
      case 2: S[F->s1].mod = RC_MZERO; S[X->s0].mod = F->s1; S[X->s1].mod = X->s0; X->outs[0] = F->s0; X->outs[1] = X->s1; X->nouts = 2; break;
      default: S[F->s1].mod = RC_MZERO; S[X->s0].mod = F->s1; S[X->s1].mod = RC_MZERO; X->outs[0] = F->s0; X->outs[1] = X->s0; X->outs[2] = X->s1; X->nouts = 3;
    }
    return;
  }
  S[ch->s0].mod = RC_MFB;
  if (ch->con) { S[ch->s1].mod = RC_MZERO; ch->outs[0] = ch->s0; ch->outs[1] = ch->s1; ch->nouts = 2; }
  else { S[ch->s1].mod = ch->s0; ch->outs[0] = ch->s1; ch->nouts = 1; }
}
static void rc_oinit(void) {
  int i, wf, ph, c;
  static const int pairs[6][2] = { { 0, 3 }, { 1, 4 }, { 2, 5 }, { 9, 12 }, { 10, 13 }, { 11, 14 } };
  for (i = 0; i < 256; i++) {
    rc_LOGSIN[i] = (unsigned short)floor(-log2(sin((i + 0.5) * 3.14159265358979323846 / 512)) * 256 + 0.5);
    rc_EXPROM[i] = (unsigned short)((int)floor((pow(2, (255 - i) / 256.0) - 1) * 1024 + 0.5) | 0x400);
  }
  for (wf = 0; wf < 8; wf++) for (ph = 0; ph < 1024; ph++) rc_WAVE[wf * 1024 + ph] = rc_waveLog(wf, ph);
  memset(rc_os, 0, sizeof rc_os); memset(rc_oc, 0, sizeof rc_oc); memset(&rc_chip, 0, sizeof rc_chip);
  for (i = 0; i < 36; i++) { rc_os[i].i = i; rc_os[i].egRout = 0x1ff; rc_os[i].egOut = 0x1ff; rc_os[i].egGen = RC_RELEASE; rc_os[i].mod = RC_MZERO; }
  for (c = 0; c < 18; c++) {
    rc_ochan *ch = &rc_oc[c];
    ch->c = c; ch->s0 = (c >= 9 ? 18 : 0) + rc_CH_SLOT[c % 9]; ch->s1 = ch->s0 + 3; ch->cha = ch->chb = -1; ch->type = RC_T2OP; ch->pair = -1;
    rc_os[ch->s0].ch = c; rc_os[ch->s1].ch = c;
  }
  for (i = 0; i < 6; i++) { rc_oc[pairs[i][0]].pair = pairs[i][1]; rc_oc[pairs[i][1]].pair = pairs[i][0]; }
  rc_chip.tremoloShift = 4; rc_chip.vibShift = 1; rc_chip.noise = 1;
  for (c = 0; c < 18; c++) rc_oroute(&rc_oc[c]);
  rc_chip.ready = 1;
}
static void rc_oksl(rc_oslot *s, rc_ochan *ch) {
  int k = (rc_KSLROM[ch->fnum >> 6] << 2) - ((8 - ch->block) << 5);
  s->egKsl = k < 0 ? 0 : k;
  s->egBase = (s->tl << 2) + (s->egKsl >> rc_KSLSHIFT[s->ksl]);
}
static void rc_ofreq(rc_ochan *ch, int fnum, int block) {
  ch->fnum = fnum; ch->block = block;
  ch->ksv = (block << 1) | ((fnum >> (9 - rc_chip.nts)) & 1);
  rc_oksl(&rc_os[ch->s0], ch); rc_oksl(&rc_os[ch->s1], ch);
}
static void rc_orestore(rc_ochan *ch) {
  rc_ofreq(ch, ch->fnumReg, ch->blockReg);
  if (ch->type == RC_T4OP) rc_ofreq(&rc_oc[ch->pair], ch->fnum, ch->block);
}
static void rc_okey(int k, int bit, int on) { if (on) { rc_os[k].key |= bit; rc_chip.keyed = 1; } else rc_os[k].key &= ~bit; }
static void rc_ochKey(rc_ochan *ch, int on) {
  if (ch->type == RC_T4OP) { rc_okey(ch->s0, 1, on); rc_okey(ch->s1, 1, on); rc_okey(rc_oc[ch->pair].s0, 1, on); rc_okey(rc_oc[ch->pair].s1, 1, on); }
  else if (ch->type == RC_T2OP || ch->type == RC_TDRUM) { rc_okey(ch->s0, 1, on); rc_okey(ch->s1, 1, on); }
}
static void rc_orhythm(int v) {
  rc_ochan *c6 = &rc_oc[6], *c7 = &rc_oc[7], *c8 = &rc_oc[8];
  rc_chip.rhy = v & 0x3f;
  if (rc_chip.rhy & 0x20) {
    c6->type = c7->type = c8->type = RC_TDRUM; rc_oroute(c6); rc_oroute(c7); rc_oroute(c8);
    rc_okey(c7->s0, 2, v & 1); rc_okey(c8->s1, 2, (v >> 1) & 1); rc_okey(c8->s0, 2, (v >> 2) & 1); rc_okey(c7->s1, 2, (v >> 3) & 1);
    rc_okey(c6->s0, 2, (v >> 4) & 1); rc_okey(c6->s1, 2, (v >> 4) & 1);
  } else {
    rc_ochan *l[3] = { c6, c7, c8 };
    int k;
    for (k = 0; k < 3; k++) { l[k]->type = RC_T2OP; rc_oroute(l[k]); rc_okey(l[k]->s0, 2, 0); rc_okey(l[k]->s1, 2, 0); }
  }
}
static void rc_o4op(int v) {
  int bit;
  for (bit = 0; bit < 6; bit++) {
    rc_ochan *F = &rc_oc[bit < 3 ? bit : bit + 6], *X = &rc_oc[F->pair];
    if ((v >> bit) & 1) { F->type = RC_T4OP; X->type = RC_T4OP2; rc_orestore(F); rc_oroute(F); }
    else { F->type = RC_T2OP; X->type = RC_T2OP; rc_orestore(X); rc_oroute(F); rc_oroute(X); }
  }
}
static void rc_ocore(int bank, int r, int v) {
  int hi;
  r &= 0xff; v &= 0xff; hi = r & 0xf0;
  if (hi == 0x00) {
    if (bank && r == 0x04) rc_o4op(v);
    else if (bank && r == 0x05) rc_chip.newm = v & 1;
    else if (!bank && r == 0x08) rc_chip.nts = (v >> 6) & 1;
    return;
  }
  if ((hi >= 0x20 && hi <= 0x90) || hi >= 0xe0) {
    int k = rc_SLOT[r & 0x1f];
    rc_oslot *s;
    if (k < 0) return;
    s = &rc_os[bank * 18 + k];
    switch (hi) {
      case 0x20: case 0x30: s->am = v >> 7; s->vib = (v >> 6) & 1; s->egt = (v >> 5) & 1; s->ksr = (v >> 4) & 1; s->mult = v & 15; break;
      case 0x40: case 0x50: s->ksl = v >> 6; s->tl = v & 63; rc_oksl(s, &rc_oc[s->ch]); break;
      case 0x60: case 0x70: s->ar = v >> 4; s->dr = v & 15; break;
      case 0x80: case 0x90: s->sl = (v >> 4) == 15 ? 0x1f : v >> 4; s->rr = v & 15; break;
      default: s->wf = rc_chip.newm ? v & 7 : v & 3;
    }
    return;
  }
  if (hi == 0xb0 && r == 0xbd && !bank) {
    rc_chip.tremoloShift = ((((v >> 7) & 1) ^ 1) << 1) + 2;
    rc_chip.vibShift = ((v >> 6) & 1) ^ 1;
    rc_orhythm(v);
    return;
  }
  if ((r & 0x0f) > 8) return;
  {
    rc_ochan *ch = &rc_oc[bank * 9 + (r & 0x0f)];
    if (hi == 0xa0) { ch->fnumReg = (ch->fnumReg & 0x300) | v; if (ch->type != RC_T4OP2) rc_orestore(ch); return; }
    if (hi == 0xb0) {
      ch->fnumReg = (ch->fnumReg & 0xff) | ((v & 3) << 8); ch->blockReg = (v >> 2) & 7;
      if (ch->type != RC_T4OP2) rc_orestore(ch);
      rc_ochKey(ch, (v >> 5) & 1);
      return;
    }
    if (hi == 0xc0) {
      ch->fb = (v >> 1) & 7; ch->con = v & 1;
      rc_oroute(ch);
      if (rc_chip.newm) { ch->cha = (v >> 4) & 1 ? -1 : 0; ch->chb = (v >> 5) & 1 ? -1 : 0; } else ch->cha = ch->chb = -1;
    }
  }
}

static void rc_oenv(rc_oslot *s, rc_ochan *ch) {
  int rr, reset = 0, ks, rate, hi, lo, shift = 0, rout, inc = 0, off;
  s->egOut = s->egRout + s->egBase + (s->am ? rc_chip.tremolo : 0);
  if (s->egRout == 0x1ff && !s->key && s->egGen == RC_RELEASE) { s->pgReset = 0; return; }
  if (s->key && s->egGen == RC_RELEASE) { reset = 1; rr = s->ar; }
  else if (s->egGen == RC_ATTACK) rr = s->ar;
  else if (s->egGen == RC_DECAY) rr = s->dr;
  else if (s->egGen == RC_SUSTAIN) rr = s->egt ? 0 : s->rr;
  else rr = s->rr;
  s->pgReset = reset;
  ks = ch->ksv >> ((s->ksr ^ 1) << 1);
  rate = ks + (rr << 2);
  hi = rate >> 2; lo = rate & 3;
  if (hi & 0x10) hi = 15;
  if (rr) {
    if (hi < 12) {
      if (rc_chip.egState) { int e = hi + rc_chip.egAdd; shift = e == 12 ? 1 : e == 13 ? (lo >> 1) & 1 : e == 14 ? lo & 1 : 0; }
    } else {
      shift = (hi & 3) + rc_EG_STEP[lo][rc_chip.egTimerLo];
      if (shift & 4) shift = 3;
      if (!shift) shift = rc_chip.egState;
    }
  }
  rout = s->egRout;
  if (reset && hi == 15) rout = 0;
  off = (s->egRout & 0x1f8) == 0x1f8;
  if (s->egGen != RC_ATTACK && !reset && off) rout = 0x1ff;
  switch (s->egGen) {
    case RC_ATTACK:
      if (!s->egRout) s->egGen = RC_DECAY;
      else if (s->key && shift > 0 && hi != 15) inc = (~s->egRout) >> (4 - shift);
      break;
    case RC_DECAY:
      if ((s->egRout >> 4) == s->sl) s->egGen = RC_SUSTAIN;
      else if (!off && !reset && shift > 0) inc = 1 << (shift - 1);
      break;
    default:
      if (!off && !reset && shift > 0) inc = 1 << (shift - 1);
  }
  s->egRout = (rout + inc) & 0x1ff;
  if (reset) s->egGen = RC_ATTACK;
  if (!s->key) s->egGen = RC_RELEASE;
}
static void rc_ophase(rc_oslot *s, rc_ochan *ch) {
  int f = ch->fnum, base, phase;
  if (s->vib) {
    int range = (f >> 7) & 7, vp = rc_chip.vibPos;
    if (!(vp & 3)) range = 0; else if (vp & 1) range >>= 1;
    range >>= rc_chip.vibShift;
    if (vp & 4) range = -range;
    f += range;
  }
  base = (int)((unsigned)f << ch->block) >> 1;
  phase = (int)(((unsigned)s->phase >> 9) & 0xffff);
  if (s->pgReset) s->phase = 0;
  s->phase = (s->phase + ((base * rc_MUL2[s->mult]) >> 1)) & 0x1ffffff;
  s->phaseOut = phase;
}
static void rc_orhythmPhase(rc_oslot *s, unsigned noise) {
  int phase = s->phaseOut;
  if (s->i == 13) { rc_chip.rmHh2 = (phase >> 2) & 1; rc_chip.rmHh3 = (phase >> 3) & 1; rc_chip.rmHh7 = (phase >> 7) & 1; rc_chip.rmHh8 = (phase >> 8) & 1; }
  if (s->i == 17 && (rc_chip.rhy & 0x20)) { rc_chip.rmTc3 = (phase >> 3) & 1; rc_chip.rmTc5 = (phase >> 5) & 1; }
  if (rc_chip.rhy & 0x20) {
    int x = (rc_chip.rmHh2 ^ rc_chip.rmHh7) | (rc_chip.rmHh3 ^ rc_chip.rmTc5) | (rc_chip.rmTc3 ^ rc_chip.rmTc5);
    if (s->i == 13) s->phaseOut = (x << 9) | ((x ^ (int)(noise & 1)) ? 0xd0 : 0x34);
    else if (s->i == 16) s->phaseOut = (rc_chip.rmHh8 << 9) | ((rc_chip.rmHh8 ^ (int)(noise & 1)) << 8);
    else if (s->i == 17) s->phaseOut = (x << 9) | 0x80;
  }
}
static void rc_orun(int from, int to) {
  unsigned noise = rc_chip.noise;
  int k;
  for (k = from; k < to; k++) {
    rc_oslot *s = &rc_os[k];
    rc_ochan *ch = &rc_oc[s->ch];
    int m;
    s->fbmod = ch->fb ? (s->prout + s->out) >> (9 - ch->fb) : 0;
    s->prout = s->out;
    rc_oenv(s, ch);
    rc_ophase(s, ch);
    if (k == 13 || k == 16 || k == 17) rc_orhythmPhase(s, noise);
    noise = (noise >> 1) | ((((noise >> 14) ^ noise) & 1) << 22);
    m = s->mod == RC_MZERO ? 0 : s->mod == RC_MFB ? s->fbmod : rc_os[s->mod].out;
    s->out = rc_wave(s->wf, s->phaseOut + m, s->egOut);
  }
  rc_chip.noise = noise;
}
static int rc_omix(int left) {
  int sum = 0, c, j;
  for (c = 0; c < 18; c++) {
    rc_ochan *ch = &rc_oc[c];
    int acc = 0;
    for (j = 0; j < ch->nouts; j++) acc += rc_os[ch->outs[j]].out;
    sum += acc & (left ? ch->cha : ch->chb);
  }
  return sum;
}
static int rc_oclip(int x) { return x > 32767 ? 32767 : x < -32768 ? -32768 : x; }
static void rc_osample(short *out) {
  int L;
  out[1] = (short)rc_oclip(rc_chip.mixR);
  rc_orun(0, 15);
  L = rc_omix(1);
  rc_orun(15, 18);
  out[0] = (short)rc_oclip(L);
  rc_orun(18, 33);
  rc_chip.mixR = rc_omix(0);
  rc_orun(33, 36);
  if ((rc_chip.timer & 0x3f) == 0x3f) rc_chip.tremoloPos = (rc_chip.tremoloPos + 1) % 210;
  rc_chip.tremolo = (rc_chip.tremoloPos < 105 ? rc_chip.tremoloPos : 210 - rc_chip.tremoloPos) >> rc_chip.tremoloShift;
  if ((rc_chip.timer & 0x3ff) == 0x3ff) rc_chip.vibPos = (rc_chip.vibPos + 1) & 7;
  rc_chip.timer++;
  if (rc_chip.egState) {
    unsigned t = (unsigned)(rc_chip.egTimer & 8191);
    rc_chip.egAdd = t ? __builtin_ctz(t) + 1 : 0;
    rc_chip.egTimerLo = (int)(t & 3);
  }
  if (rc_chip.egTimerRem || rc_chip.egState) {
    if (rc_chip.egTimer == 0xfffffffffULL) { rc_chip.egTimer = 0; rc_chip.egTimerRem = 1; } else { rc_chip.egTimer++; rc_chip.egTimerRem = 0; }
  }
  rc_chip.egState ^= 1;
}

/* ---- installOPL's rendering: up to the machine's present at each write ---- */
static double rc_oLast = -1, rc_oFrac;
static int rc_oIdx[2];
/* What the C made, for a platform with no file to write it to (PRISM's: run.mjs reads them): the
   OPL's samples and the speaker's changes, counted and hashed (FNV-1a over their bytes). */
unsigned rc_oplHash = 2166136261u, rc_spkHash = 2166136261u;
double rc_oplCount, rc_spkCount;
static unsigned rc_fnv(unsigned h, const void *p, int n) { const unsigned char *b = p; while (n--) h = (h ^ *b++) * 16777619u; return h; }
static FILE *rc_sndLog;
static int rc_sndLogOpen;
static FILE *rc_sndLogF(void) { if (!rc_sndLogOpen) { const char *f = getenv("RC_SNDLOG"); rc_sndLogOpen = 1; if (f) rc_sndLog = fopen(f, "w"); } return rc_sndLog; }
static double rc_sndClock(void) { return RC_T / (18.2065 * RC_PITBASE); }
static void rc_orender(void) {
  double now = rc_sndClock(), n;
  int whole, i;
  static short buf[2 * 1024];
  if (rc_oLast < 0) rc_oLast = 0;   /* (the clock's start, as installOPL's) */
  if (rc_sndLogF()) fprintf(rc_sndLog, "%.17g 0 0\n", rc_ic);   /* (a rendering: port 0 in the list) */
  n = (now - rc_oLast) * RC_OPL_RATE + rc_oFrac;
  rc_oLast = now;
  if (n <= 0) return;
  whole = (int)floor(n);
  rc_oFrac = n - whole;
  if (!rc_chip.keyed) return;
  if (whole > RC_OPL_RATE) whole = RC_OPL_RATE;
  while (whole > 0) {
    int k = whole > 1024 ? 1024 : whole;
    for (i = 0; i < k; i++) rc_osample(buf + 2 * i);
    rc_oplHash = rc_fnv(rc_oplHash, buf, 4 * k); rc_oplCount += k;
    rc_sndPcm(buf, k);
    whole -= k;
  }
}

/* ---- the speaker's timeline (audio.js onSpeaker) ---- */
typedef struct { double t, hz, t0; int b; } rc_spkEv;
static rc_spkEv *rc_spk;
static int rc_spkN, rc_spkCap, rc_spkRenders;
static void rc_spkOn(void) {
  int b = rc_portB & 3;
  double hz = 1193182.0 / rc_c2reload, t = rc_sndClock();
  rc_spkEv *prev;
  if (rc_spkN + 1 >= rc_spkCap) { rc_spkCap = rc_spkCap ? rc_spkCap * 2 : 4096; rc_spk = realloc(rc_spk, (size_t)rc_spkCap * sizeof *rc_spk); }
  if (!rc_spkN) { rc_spk[0].t = -1e300; rc_spk[0].b = 0; rc_spk[0].hz = 0; rc_spk[0].t0 = 0; rc_spkN = 1; }
  prev = &rc_spk[rc_spkN - 1];
  if (prev->b == b && prev->hz == hz) return;
  if (!rc_spkRenders && rc_spkN > 65536) { memmove(rc_spk + 1, rc_spk + rc_spkN - 32768, 32768 * sizeof *rc_spk); rc_spkN = 32769; prev = &rc_spk[rc_spkN - 1]; }   /* (no renderer pulling -- PRISM's build: the oldest dropped) */
  rc_spk[rc_spkN].t = t; rc_spk[rc_spkN].b = b; rc_spk[rc_spkN].hz = hz;
  rc_spk[rc_spkN].t0 = (b & 1) && (!(prev->b & 1) || prev->hz != hz) ? t : prev->t0;
  rc_spkHash = rc_fnv(rc_spkHash, &rc_spk[rc_spkN].t, 8); rc_spkHash = rc_fnv(rc_spkHash, &hz, 8); rc_spkHash = rc_fnv(rc_spkHash, &b, 4); rc_spkCount++;
  rc_spkN++;
}
/* audio.js pull()'s speaker: `frames` samples at `rate` from t0 (seconds), the levels +-1 (before its
   0.25 gain); the timeline then kept from the state in force at t0 on. */
static void rc_spkRender(double t0, int frames, int rate, float *out) {
  int k = 0, i;
  rc_spkRenders = 1;
  if (!rc_spkN) { for (i = 0; i < frames; i++) out[i] = 0; return; }
  while (k + 1 < rc_spkN && rc_spk[k + 1].t <= t0) k++;
  for (i = 0; i < frames; i++) {
    double t = t0 + ((double)i / rate);
    rc_spkEv *s;
    while (k + 1 < rc_spkN && rc_spk[k + 1].t <= t) k++;
    s = &rc_spk[k];
    if (!(s->b & 2)) out[i] = 0;
    else if (s->b & 1) out[i] = s->hz > 20 && s->hz < 20000 ? (fmod((t - s->t0) * s->hz, 1) < 0.5 ? 1 : -1) : 0;
    else out[i] = 1;
  }
  if (k > 0) { memmove(rc_spk, rc_spk + k, (rc_spkN - k) * sizeof *rc_spk); rc_spkN -= k; }
}

/* ---- the ports ---- */
static void rc_sndOut(int p, int v) {
  v &= 0xff;
  rc_sndLogF();
  if (p == 0x61 || p == 0x42 || (p == 0x43 && ((v >> 6) & 3) == 2) || RC_OPLBASE(p) || RC_OPLBASE(p - 1)) {
    if (rc_sndLog) fprintf(rc_sndLog, "%.17g %x %x\n", rc_ic, p, v);
  }
  if (p == 0x61 || p == 0x42) { rc_spkOn(); return; }
  if (RC_OPLBASE(p)) { rc_oIdx[p == 0x38a || p == 0x222] = v; return; }
  if (RC_OPLBASE(p - 1)) {
    int bank = p - 1 == 0x38a || p - 1 == 0x222, r = rc_oIdx[bank];
    if (!rc_chip.ready) rc_oinit();
    rc_orender();
    if (!bank && r >= 0x02 && r <= 0x04) return;   /* the timers: rc.h rc_oplWrite */
    rc_ocore(bank, r, v);
  }
}
/* A program translated from MIRAGE's snapshot: the writes to the sound's ports MIRAGE made before it,
   made again at their counts (the OPL's registers, channel 2, the speaker's timeline, and their list
   for tools/recomp/sound.mjs), on the instruction clock even when playing. */
static void rc_outp(int p, int v);
static void rc_sndPre(const double (*t)[3], int n, double at) {
  int i;
#ifndef RC_PRISM
  int pl = rc_play;
  rc_play = 0;
#endif
  for (i = 0; i < n; i++) { rc_ic = t[i][0]; rc_outp((int)t[i][1], (int)t[i][2]); }
#ifndef RC_PRISM
  rc_play = pl;
#endif
  rc_ic = at;
}

/* For the platform (rc_sdl.c): the machine's time in seconds; the speaker's samples. */
/* The OPL is rendered at its writes and at each frame point (a read of port 60h: rc.h rc_inx), in
   both builds alike, so that PRISM's samples are native's to the bit; once a register has been written. */
static void rc_sndFrame(void) { if (rc_chip.ready) rc_orender(); }
double rc_sndNow(void) { return rc_sndClock(); }
void rc_spkPull(double t0, int frames, int rate, float *out) { rc_spkRender(t0, frames, rate, out); }
#ifdef RC_PRISM
/* PRISM's build: the OPL's samples to RC_OPLRAW (the environment), raw 16-bit stereo, if it names a file. */
void rc_sndPcm(const short *lr, int n) {
  static FILE *f;
  static int open;
  if (!open) { const char *e = getenv("RC_OPLRAW"); open = 1; if (e) f = fopen(e, "wb"); }
  if (f) { fwrite(lr, 4, (size_t)n, f); fflush(f); }
}
#endif
#endif
