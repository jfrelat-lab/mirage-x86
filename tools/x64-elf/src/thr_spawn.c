/* thr_spawn.c -- programs started by a thread that is not the first, as Go's and Java's are, the first one waiting on
 * a lock: fork, vfork and posix_spawn answer the thread that asked, and the first is left where it was. */
#include <pthread.h>
#include <spawn.h>
#include <stdio.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;
static const char *self;
static int status_of(pid_t p) { int st = -1; return waitpid(p, &st, 0) == p && WIFEXITED(st) ? WEXITSTATUS(st) : -1; }

static void *spawner(void *arg) {
  static int got[3]; pid_t me = getpid(), p;
  if ((p = fork()) == 0) _exit(getppid() == me ? 11 : 1);
  got[0] = status_of(p);
  if ((p = vfork()) == 0) { execl(self, self, "12", (char *)0); _exit(1); }
  got[1] = status_of(p);
  char *av[] = { (char *)self, "13", 0 };
  got[2] = posix_spawn(&p, self, 0, 0, av, environ) ? -1 : status_of(p);
  /* (A program that is not there is not tried: glibc reads the error in memory shared with the child, and Rosetta copies it.) */
  return got;
}

int main(int argc, char **argv) {
  if (argc > 1) return argv[1][1] - '0' + 10;
  self = argv[0];
  pthread_t t; int *got; pthread_create(&t, 0, spawner, 0); pthread_join(t, (void **)&got);
  printf("fork %d, vfork %d, posix_spawn %d\n", got[0], got[1], got[2]);
  return 0;
}
