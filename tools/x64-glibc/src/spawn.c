/* spawn.c -- what glibc does with clone(CLONE_VM | CLONE_VFORK) on a stack of its own: posix_spawn
 * (a child that runs, and one whose program is missing), system() and popen() through /bin/sh, then
 * fork, pipe and waitpid as before. */
#define _GNU_SOURCE
#include <stdio.h>
#include <sched.h>
#include <signal.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <spawn.h>
#include <sys/wait.h>

extern char **environ;

/* A CLONE_VM | CLONE_VFORK child that computes a while before it ends: its parent waits for it, then sees what it wrote. */
static volatile int shared;
static int busy(void *arg) { volatile long s = 0; for (long i = 0; i < 3000000; i++) s += i; shared = (int)(s % 1000) + (int)(long)arg; _exit(0); }

int main(void) {
  pid_t pid; int st;
  static char stack[65536];
  pid = clone(busy, stack + sizeof stack, CLONE_VM | CLONE_VFORK | SIGCHLD, (void *)1);
  printf("vfork child wrote %d before its parent went on\n", shared);
  waitpid(pid, &st, 0);
  char *argv[] = { "sh", "-c", "echo spawned $0 $1; exit 7", "x", "y", NULL };
  int r = posix_spawn(&pid, "/bin/sh", NULL, NULL, argv, environ);
  waitpid(pid, &st, 0);                 /* the child's output first: it runs on its own once it has execve'd */
  printf("posix_spawn: %d, child exit %d\n", r, WEXITSTATUS(st));
  char *bad[] = { "missing", NULL };
  r = posix_spawn(&pid, "/no/such/program", NULL, NULL, bad, environ);
  printf("posix_spawn missing: %s\n", r ? strerror(r) : "0");
  if (!r) { waitpid(pid, &st, 0); printf("  its status %d\n", WEXITSTATUS(st)); }
  fflush(stdout);
  r = system("echo from system; exit 3");
  printf("system: %d\n", WEXITSTATUS(r));
  FILE *p = popen("echo one; echo two", "r");
  char line[64]; int n = 0;
  while (fgets(line, sizeof line, p)) printf("popen %d: %s", ++n, line);
  printf("pclose: %d\n", WEXITSTATUS(pclose(p)));
  p = popen("cat", "w"); fputs("through cat\n", p); fflush(stdout); pclose(p);
  int fd[2]; pipe(fd);
  if ((pid = fork()) == 0) { close(fd[0]); write(fd[1], "forked", 6); _exit(5); }
  close(fd[1]); n = read(fd[0], line, sizeof line); line[n > 0 ? n : 0] = 0;
  waitpid(pid, &st, 0);
  printf("fork: %s, status %d\n", line, WEXITSTATUS(st));
  return 0;
}
