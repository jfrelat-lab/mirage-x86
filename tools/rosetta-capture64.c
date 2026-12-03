// rosetta-capture64.c — run the x86-64 cases on Apple's Rosetta 2 (a translator independent of
// QEMU's lineage) and print each case's end state. Driven by tools/test-x64-uc.mjs
// --capture-rosetta on an Apple Silicon Mac; the result is committed, so the gate needs neither.
//
//   clang -arch x86_64 -O1 -Wl,-pagezero_size,0x10000 -Wl,-no_pie -o rosetta-capture64 tools/rosetta-capture64.c
//   arch -x86_64 ./rosetta-capture64 < cases.txt > out.txt
//
// The layout is the Unicorn capture's, at the same addresses: two RWX mappings, the scratch area
// just below 4 GB (hence the small __PAGEZERO), the code and the stack at 0x1_4000_0000, past
// Rosetta's runtime and dyld (0x1_0000_0000 to about 0x1_0889_0000; a MAP_FIXED over them hangs the
// process, so the addresses are asked for and checked).
//
// Each case runs in a child process: a trampoline loads MXCSR, MM0-7 (or, for an x87 case, the
// whole x87 state by FRSTOR), XMM0-15, RFLAGS and the 16 GPRs and jumps to the code. The code is
// followed by an epilogue that stores what the signal context does not show under Rosetta — MOVQ
// [rip+d] of MM0-7, FNSTENV, FNSAVE — then INT3. Every way out
// (the INT3 or a fault) is a signal, taken on an alternate stack; the handler prints the state from
// the ucontext and the epilogue's area, and the child exits. (A siglongjmp or a sigreturn out of a
// SIGILL handler leaves Rosetta's state broken for the next case; a process per case does not.)
// FS and GS bases cannot be set from user mode here: the driver leaves out the cases that use them.
//
// Input, one case per line: code flags r0..r15 x0..x15 mm0..mm7 scratch-hex frstor-image-hex|-
// Output, one line per case: OK rflags rip r0..r15 x0..x15 mxcsr fsw ftw(full) mm0..mm7 scratch stack fnsave-hex
// (FNSAVE's 108 bytes: R0-R7 in stack order, CW, SW and the full tag word. Rosetta stores the
// indefinite for an empty register, whatever it held: the gate compares only the tags there.)
//                        or: SIG signo si_code trapno err rip addr

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <signal.h>
#include <unistd.h>
#include <sys/mman.h>
#include <sys/wait.h>
#include <sys/ucontext.h>

#define LOW_BASE 0xffff0000ULL          // must match LAYOUT in x64-cases.mjs
#define LOW_SIZE 0x10000ULL
#define HIGH_BASE 0x140000000ULL
#define HIGH_SIZE 0x20000ULL
#define SCRATCH 0xfffff000ULL
#define SCRATCH_LEN 512
#define CODE 0x140001000ULL
#define STACK_LO (0x140010000ULL - 0x200)
#define STACK_LEN 0x400
#define SAVE 0x140018000ULL             // the epilogue's store area: upper region, nothing a case reads
#define AT(a) ((uint8_t *)(uintptr_t)(a))

struct st {                       // offsets used by the trampoline below
  uint64_t r[16];                 // 0
  uint64_t rflags;                // 128
  uint64_t rip;                   // 136
  uint32_t mxcsr, pad0;           // 144
  uint64_t pad;                   // 152
  uint8_t x[16][16];              // 160
  uint64_t mm[8];                 // 416
};
struct st S;
uint64_t case_rip;
uint8_t use_frstor;               // an x87 case: FRSTOR this image instead of FNINIT + MOVQ MM0-7
uint8_t fpimg[108];

__asm__(
  ".globl _enter_case\n"
  "_enter_case:\n"
  "  movq %rdi, %rax\n"
  "  cmpb $0, _use_frstor(%rip)\n"
  "  je 1f\n"
  "  frstor _fpimg(%rip)\n"
  "  jmp 2f\n"
  "1:\n"
  "  fninit\n"
  "  movq 416(%rax), %mm0\n  movq 424(%rax), %mm1\n  movq 432(%rax), %mm2\n  movq 440(%rax), %mm3\n"
  "  movq 448(%rax), %mm4\n  movq 456(%rax), %mm5\n  movq 464(%rax), %mm6\n  movq 472(%rax), %mm7\n"
  "2:\n"
  "  ldmxcsr 144(%rax)\n"
  "  movdqu 160(%rax), %xmm0\n  movdqu 176(%rax), %xmm1\n  movdqu 192(%rax), %xmm2\n  movdqu 208(%rax), %xmm3\n"
  "  movdqu 224(%rax), %xmm4\n  movdqu 240(%rax), %xmm5\n  movdqu 256(%rax), %xmm6\n  movdqu 272(%rax), %xmm7\n"
  "  movdqu 288(%rax), %xmm8\n  movdqu 304(%rax), %xmm9\n  movdqu 320(%rax), %xmm10\n  movdqu 336(%rax), %xmm11\n"
  "  movdqu 352(%rax), %xmm12\n  movdqu 368(%rax), %xmm13\n  movdqu 384(%rax), %xmm14\n  movdqu 400(%rax), %xmm15\n"
  "  pushq 128(%rax)\n"
  "  popfq\n"
  "  movq 8(%rax), %rcx\n  movq 16(%rax), %rdx\n  movq 24(%rax), %rbx\n  movq 40(%rax), %rbp\n"
  "  movq 48(%rax), %rsi\n  movq 56(%rax), %rdi\n  movq 64(%rax), %r8\n  movq 72(%rax), %r9\n"
  "  movq 80(%rax), %r10\n  movq 88(%rax), %r11\n  movq 96(%rax), %r12\n  movq 104(%rax), %r13\n"
  "  movq 112(%rax), %r14\n  movq 120(%rax), %r15\n"
  "  movq 32(%rax), %rsp\n"
  "  movq 0(%rax), %rax\n"
  "  jmp *_case_rip(%rip)\n"
);
void enter_case(struct st *);

static int n, epi;                // the case's length, the epilogue's
static char buf[1 << 14];
static int bl;
static void put(const char *fmt, unsigned long long v) { bl += snprintf(buf + bl, sizeof buf - bl, fmt, v); }
static void bytes(const uint8_t *p, int k) { buf[bl++] = ' '; for (int i = 0; i < k; i++) bl += snprintf(buf + bl, sizeof buf - bl, "%02x", p[i]); }

static void handler(int sig, siginfo_t *si, void *ctx) {
  const _STRUCT_MCONTEXT64 *mc = ((ucontext_t *)ctx)->uc_mcontext;
  const _STRUCT_X86_THREAD_STATE64 *r = &mc->__ss;
  const _STRUCT_X86_FLOAT_STATE64 *f = &mc->__fs;
  bl = 0;
  if (sig != SIGTRAP || r->__rip != CODE + n + epi + 1) {
    bl = snprintf(buf, sizeof buf, "SIG %d %d %u %u %llx %llx\n", sig, si->si_code, mc->__es.__trapno, mc->__es.__err,
                  (unsigned long long)r->__rip, (unsigned long long)(uintptr_t)si->si_addr);
  } else {
    uint64_t g[16] = { r->__rax, r->__rcx, r->__rdx, r->__rbx, r->__rsp, r->__rbp, r->__rsi, r->__rdi,
                       r->__r8, r->__r9, r->__r10, r->__r11, r->__r12, r->__r13, r->__r14, r->__r15 };
    put("OK %llx", r->__rflags); put(" %llx", r->__rip - epi - 1);
    for (int i = 0; i < 16; i++) put(" %016llx", g[i]);
    const struct __darwin_xmm_reg *x = &f->__fpu_xmm0;
    for (int i = 0; i < 16; i++) { buf[bl++] = ' '; for (int k = 15; k >= 0; k--) bl += snprintf(buf + bl, sizeof buf - bl, "%02x", (uint8_t)x[i].__xmm_reg[k]); }
    const uint8_t *sv = AT(SAVE);   // MM0-7 at +0; FNSTENV (64-bit mode, 28 bytes) at +64: FSW at +4, the tag word at +8
    put(" %x", f->__fpu_mxcsr); put(" %x", sv[64 + 4] | sv[64 + 5] << 8); put(" %x", sv[64 + 8] | sv[64 + 9] << 8);
    for (int i = 0; i < 8; i++) { uint64_t v; memcpy(&v, sv + 8 * i, 8); put(" %016llx", v); }
    bytes(AT(SCRATCH), SCRATCH_LEN);
    bytes(AT(STACK_LO), STACK_LEN);
    bytes(AT(SAVE) + 128, 108);     // FNSAVE: the x87 environment, then ST0-7 of 80 bits each
    buf[bl++] = '\n';
  }
  write(1, buf, bl);
  _exit(0);
}

static int hexval(int c) { return c <= '9' ? c - '0' : (c | 0x20) - 'a' + 10; }
static uint64_t h64(const char *s) { uint64_t v = 0; while (*s && *s != ' ' && *s != '\n') v = v * 16 + hexval(*s++); return v; }
static int hexbytes(const char *s, uint8_t *dst) { int k = 0; while (s[0] && s[0] != ' ' && s[0] != '\n') { dst[k++] = hexval(s[0]) * 16 + hexval(s[1]); s += 2; } return k; }

int main(void) {
  uint8_t *lo = mmap(AT(LOW_BASE), LOW_SIZE, PROT_READ | PROT_WRITE | PROT_EXEC, MAP_PRIVATE | MAP_ANON, -1, 0);
  uint8_t *hi = mmap(AT(HIGH_BASE), HIGH_SIZE, PROT_READ | PROT_WRITE | PROT_EXEC, MAP_PRIVATE | MAP_ANON, -1, 0);
  if (lo != AT(LOW_BASE) || hi != AT(HIGH_BASE)) { fprintf(stderr, "layout not mappable: %p %p\n", lo, hi); return 2; }
  static char line[1 << 16];
  while (fgets(line, sizeof line, stdin)) {
    char *tok[64]; int nt = 0;
    for (char *p = strtok(line, " \n"); p && nt < 64; p = strtok(0, " \n")) tok[nt++] = p;
    if (nt != 1 + 1 + 16 + 16 + 8 + 1 + 1) { printf("BAD %d\n", nt); fflush(stdout); continue; }
    uint8_t code[4096]; n = hexbytes(tok[0], code);
    S.rflags = h64(tok[1]);
    for (int i = 0; i < 16; i++) S.r[i] = h64(tok[2 + i]);
    for (int i = 0; i < 16; i++) { uint8_t b[16]; hexbytes(tok[18 + i], b); for (int k = 0; k < 16; k++) S.x[i][k] = b[15 - k]; }
    for (int i = 0; i < 8; i++) S.mm[i] = h64(tok[34 + i]);
    S.mxcsr = 0x1f80;
    use_frstor = tok[43][0] != '-';
    if (use_frstor) hexbytes(tok[43], fpimg);
    fflush(stdout);
    pid_t pid = fork();
    if (pid == 0) {
      static uint8_t alt[1 << 16];
      stack_t ss = { .ss_sp = alt, .ss_size = sizeof alt, .ss_flags = 0 };
      sigaltstack(&ss, 0);
      struct sigaction sa; memset(&sa, 0, sizeof sa);
      sa.sa_sigaction = handler; sa.sa_flags = SA_SIGINFO | SA_ONSTACK;
      int sigs[] = { SIGTRAP, SIGSEGV, SIGBUS, SIGILL, SIGFPE, SIGALRM };
      for (unsigned i = 0; i < sizeof sigs / sizeof *sigs; i++) sigaction(sigs[i], &sa, 0);
      hexbytes(tok[42], AT(SCRATCH));
      for (int i = 0; i < STACK_LEN; i++) AT(STACK_LO)[i] = (i * 13 + 0x5a) & 0xff;
      memset(AT(CODE), 0, 256);
      memcpy(AT(CODE), code, n);
      // The epilogue: MOVQ [rip+d], MM0..MM7; FNSTENV [rip+d]; FNSAVE [rip+d]; INT3.
      uint8_t *e = AT(CODE) + n; int k = 0;
      for (int i = 0; i < 10; i++) {
        uint64_t at = SAVE + (i < 8 ? 8 * i : i == 8 ? 64 : 128);
        if (i < 8) { e[k++] = 0x0f; e[k++] = 0x7f; e[k++] = 0x05 | i << 3; }
        else if (i == 8) { e[k++] = 0xd9; e[k++] = 0x35; }
        else { e[k++] = 0xdd; e[k++] = 0x35; }
        int32_t d = (int32_t)(at - (CODE + n + k + 4)); memcpy(e + k, &d, 4); k += 4;
      }
      e[k] = 0xcc; epi = k;
      case_rip = CODE;
      alarm(2);
      enter_case(&S);
      _exit(1);
    }
    int status = 0;
    waitpid(pid, &status, 0);
    if (!(WIFEXITED(status) && WEXITSTATUS(status) == 0)) { printf("SIG %d 0 999 0 0 0\n", WIFSIGNALED(status) ? WTERMSIG(status) : -1); fflush(stdout); }
  }
  return 0;
}
