/* A function that returns, by the same instructions every time, to an address it reads: its caller's thousands of
 * times, then another once. And a branch that goes one way as long, then the other. What a recompiler has made of
 * the usual way (rec.js's traces) must see both. */
#include <stdio.h>

long run(long n);
__asm__(
  ".data\nslot: .quad 0\n.text\n"
  "hop: mov slot(%rip), %r8\n mov %r8, (%rsp)\n ret\n"
  ".globl run\n"
  "run: xor %eax, %eax\n mov %rdi, %rcx\n"
  "1: lea back(%rip), %rdx\n lea away(%rip), %rsi\n cmp $1000, %rcx\n cmove %rsi, %rdx\n mov %rdx, slot(%rip)\n"
  " call hop\n"
  "back: add $1, %rax\n cmp $500, %rcx\n je 3f\n"
  "2: dec %rcx\n jnz 1b\n ret\n"
  "away: add $1000000000, %rax\n jmp 2b\n"
  "3: add $7000000, %rax\n jmp 2b\n");

int main(void) { printf("%ld\n", run(400000)); printf("%ld\n", run(1500)); printf("%ld\n", run(900)); return 0; }
