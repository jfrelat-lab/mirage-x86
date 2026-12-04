// procs: processes and signals -- fork (stdio's unflushed buffer copied into the child), waitpid and its
// statuses (an exit code, a signal), a pipe between parent and child, execv of this same program, getpid in
// both; signal and sigaction (SA_SIGINFO, the mask while a handler runs), raise, kill to oneself, sigprocmask
// holding a signal back, a child ended by SIGTERM and one by SIGBUS (numbered apart from Linux's), alarm-free pause via sigsuspend.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <signal.h>
#include <unistd.h>
#include <errno.h>
#include <sys/wait.h>

static volatile sig_atomic_t got, info_sig, info_code;

static void on_usr1(int s) { got = s; }
static void on_info(int s, siginfo_t *si, void *uc) { (void)uc; info_sig = s; info_code = si->si_signo; }

int main(int argc, char **argv) {
  if (argc > 1 && !strcmp(argv[1], "child")) {
    printf("exec'd child: argc %d arg [%s]\n", argc, argv[2]);
    return 9;
  }
  printf("buffered before fork, printed twice\n");
  pid_t me = getpid();
  pid_t c = fork();
  if (c == 0) {
    printf("child: getpid differs %d\n", getpid() != me);
    exit(3);
  }
  int st = 0;
  pid_t w = waitpid(c, &st, 0);
  printf("waitpid same %d exited %d status %d\n", w == c, WIFEXITED(st), WEXITSTATUS(st));
  fflush(stdout);
  // A pipe: the child writes, the parent reads to the end.
  int fd[2];
  pipe(fd);
  if ((c = fork()) == 0) {
    close(fd[0]);
    const char *m = "through the pipe\n";
    for (int i = 0; i < 3; i++) write(fd[1], m, strlen(m));
    _exit(0);
  }
  close(fd[1]);
  char buf[256]; ssize_t n, total = 0;
  while ((n = read(fd[0], buf + total, sizeof buf - 1 - total)) > 0) total += n;
  buf[total] = 0;
  printf("parent read %zd bytes:\n%s", total, buf);
  waitpid(c, &st, 0);
  // execv: the same program, another argument.
  if ((c = fork()) == 0) {
    char *args[] = {argv[0], "child", "hello", NULL};
    execv(argv[0], args);
    printf("execv failed %d\n", errno);
    _exit(127);
  }
  waitpid(c, &st, 0);
  printf("exec'd child exited %d\n", WEXITSTATUS(st));
  // Signals.
  signal(SIGUSR1, on_usr1);
  raise(SIGUSR1);
  printf("raise: handler saw %d (SIGUSR1 is %d)\n", got, SIGUSR1);
  got = 0;
  kill(getpid(), SIGUSR1);
  printf("kill self: %d\n", got);
  struct sigaction sa;
  memset(&sa, 0, sizeof sa);
  sa.sa_sigaction = on_info;
  sa.sa_flags = SA_SIGINFO;
  sigaction(SIGUSR2, &sa, NULL);
  raise(SIGUSR2);
  printf("sigaction SA_SIGINFO: sig %d si_signo %d\n", info_sig, info_code);
  sigset_t set, old;
  sigemptyset(&set); sigaddset(&set, SIGUSR1);
  sigprocmask(SIG_BLOCK, &set, &old);
  got = 0;
  raise(SIGUSR1);
  printf("blocked: %d\n", got);
  sigset_t pend; sigpending(&pend);
  printf("pending: %d\n", sigismember(&pend, SIGUSR1));
  sigprocmask(SIG_SETMASK, &old, NULL);
  printf("unblocked: %d\n", got);
  struct sigaction cur;
  sigaction(SIGUSR1, NULL, &cur);
  printf("sigaction query: handler is ours %d\n", cur.sa_handler == on_usr1);
  signal(SIGUSR1, SIG_IGN);
  raise(SIGUSR1);
  printf("ignored, still here\n");
  fflush(stdout);
  if ((c = fork()) == 0) { pause(); _exit(0); }
  kill(c, SIGTERM);
  waitpid(c, &st, 0);
  printf("child signaled %d by %d (SIGTERM %d)\n", WIFSIGNALED(st), WTERMSIG(st), SIGTERM);
  if ((c = fork()) == 0) { abort(); }
  waitpid(c, &st, 0);
  printf("child aborted: signaled %d by %d\n", WIFSIGNALED(st), WTERMSIG(st));
  fflush(stdout);
  if ((c = fork()) == 0) { pause(); _exit(0); }
  kill(c, SIGBUS);                                 // 10 here, 7 on Linux
  waitpid(c, &st, 0);
  printf("child signaled by %d (SIGBUS %d)\n", WTERMSIG(st), SIGBUS);
  printf("waitpid no child: %d errno %d\n", waitpid(-1, &st, 0), errno);
  return 0;
}
