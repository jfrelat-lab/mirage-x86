// dropper.c -- what the 64-bit intros' packers do (vondehi: trans_flag, Storage Room, 작은), from an i386
// program: its own file through /proc/self/exe, an x86-64 program copied into a memfd, a child that runs
// another x86-64 program and ends back in this i386 one, then execveat(memfd, "", AT_EMPTY_PATH) -- this
// process becomes the x86-64 program. Built static for i386 (tools/x64-gl/build.mjs, bin/dropper32).
//
//   dropper32 PAYLOAD CHILD    PAYLOAD and CHILD: x86-64 programs (tools/x64-elf/bin/args and hello)
#define _GNU_SOURCE
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/syscall.h>
#include <sys/wait.h>
#include <unistd.h>

int main(int argc, char **argv) {
  if (argc < 3) return 2;
  unsigned char m[4] = { 0 };
  int self = open("/proc/self/exe", O_RDONLY);
  if (self >= 0) { read(self, m, 4); close(self); }
  printf("self %s %02x%c%c%c\n", self >= 0 ? "opened" : "missing", m[0], m[1], m[2], m[3]);

  int fd = syscall(SYS_memfd_create, "payload", 0);
  int in = open(argv[1], O_RDONLY);
  static char buf[65536];
  long n, total = 0;
  while (in >= 0 && (n = read(in, buf, sizeof buf)) > 0) { write(fd, buf, n); total += n; }
  if (in >= 0) close(in);
  printf("memfd %s, %ld bytes\n", fd >= 0 ? "made" : "refused", total);
  fflush(stdout);

  pid_t p = fork();
  if (!p) { execl(argv[2], argv[2], "child", (char *)0); _exit(127); }
  int st = 0;
  waitpid(p, &st, 0);
  printf("child exited %d\n", WIFEXITED(st) ? WEXITSTATUS(st) : -WTERMSIG(st));
  fflush(stdout);

  char *av[] = { "payload", "from-memfd", 0 }, *ev[] = { "HOME=/memfd", 0 };
  syscall(SYS_execveat, fd, "", av, ev, AT_EMPTY_PATH);
  printf("execveat failed\n");
  return 1;
}
