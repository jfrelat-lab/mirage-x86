// waitid: what it says of a child that exited and of one a signal killed (si_code, si_status, si_pid),
// WNOWAIT leaving the child to be waited for again, WNOHANG with a child still running, P_ALL, and ECHILD
// once there is none; and a child waited for by another thread of its parent (a child is the process's).
#include <errno.h>
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

static void show(const char *what, int r, siginfo_t *si, pid_t want) {
  printf("%s: r %d code %d status %d pid %s\n", what, r, si->si_code, si->si_status,
         si->si_pid == want ? "right" : si->si_pid == 0 ? "0" : "other");
}

static pid_t kid;
static void *reaper(void *arg) {
  (void)arg;
  int st = 0;
  pid_t r = waitpid(kid, &st, 0);
  printf("from a thread: %s, exit %d\n", r == kid ? "right" : "wrong", WEXITSTATUS(st));
  return 0;
}

int main(void) {
  siginfo_t si;
  pid_t a = fork();
  if (a == 0) _exit(5);
  memset(&si, 0, sizeof si);
  show("exited, nowait", waitid(P_PID, a, &si, WEXITED | WNOWAIT), &si, a);
  memset(&si, 0, sizeof si);
  show("exited, again", waitid(P_PID, a, &si, WEXITED), &si, a);

  int p[2];
  pipe(p);
  pid_t b = fork();
  if (b == 0) { char c; close(p[1]); read(p[0], &c, 1); for (;;) pause(); }
  close(p[0]);
  memset(&si, 0, sizeof si);
  show("running, nohang", waitid(P_ALL, 0, &si, WEXITED | WNOHANG), &si, b);
  kill(b, SIGTERM);
  memset(&si, 0, sizeof si);
  show("killed", waitid(P_ALL, 0, &si, WEXITED), &si, b);
  close(p[1]);

  kid = fork();
  if (kid == 0) { usleep(50000); _exit(9); }            // still running when the thread waits: it must wait, not ECHILD
  pthread_t t;
  pthread_create(&t, 0, reaper, 0);
  pthread_join(t, 0);

  errno = 0;
  int r = waitid(P_ALL, 0, &si, WEXITED);
  printf("none left: r %d %s\n", r, errno == ECHILD ? "ECHILD" : strerror(errno));
  return 0;
}
