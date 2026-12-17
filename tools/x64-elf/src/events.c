/* events.c -- what a web server on .NET asks of Linux: inotify's events for the files it watches, word for word, recv's
 * MSG_PEEK and MSG_DONTWAIT, epoll's entries when a descriptor's number is used again. */
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <stdio.h>
#include <string.h>
#include <sys/epoll.h>
#include <sys/inotify.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/uio.h>
#include <unistd.h>

static int in;
static unsigned cookie;
static void told(const char *what) {
  char buf[4096] __attribute__((aligned(8)));
  printf("%s:", what);
  for (ssize_t n; (n = read(in, buf, sizeof buf)) > 0;)
    for (char *p = buf; p < buf + n; p += sizeof(struct inotify_event) + ((struct inotify_event *)p)->len) {
      struct inotify_event *e = (void *)p;
      printf(" %d/%x/%u%s%s", e->wd, e->mask, e->len, e->len ? "/" : "", e->len ? e->name : "");
      if (e->cookie) { printf(cookie == e->cookie ? "/same" : "/new"); cookie = e->cookie; }
    }
  printf("\n");
}
static void put(const char *path, const char *s, int flags) { int fd = open(path, flags, 0644); write(fd, s, strlen(s)); write(fd, s, strlen(s)); close(fd); }

int main(void) {
  mkdir("w", 0755); put("w/old", "x", O_CREAT | O_WRONLY);
  in = inotify_init1(IN_NONBLOCK | IN_CLOEXEC);
  struct pollfd p = { in, POLLIN, 0 };
  const int all = IN_ALL_EVENTS & ~IN_ACCESS;
  int d = inotify_add_watch(in, "w", all), f = inotify_add_watch(in, "w/old", all);
  printf("watches %d %d, again %d, none %d", d, f, inotify_add_watch(in, "w", all), inotify_add_watch(in, "w/none", all));
  printf(" %d, a file as a directory %d", errno, inotify_add_watch(in, "w/old", all | IN_ONLYDIR)); printf(" %d, ready %d\n", errno, poll(&p, 1, 0));
  put("w/new", "hello", O_CREAT | O_WRONLY); printf("ready %d\n", poll(&p, 1, 0)); told("created");
  put("w/old", "y", O_WRONLY | O_TRUNC); told("written");
  close(open("w/new", O_RDONLY)); told("read");
  chmod("w/new", 0600); told("mode");
  rename("w/new", "w/a name of more than 16"); told("renamed");
  mkdir("w/d", 0755); rmdir("w/d"); told("directory");
  symlink("old", "w/l"); link("w/old", "w/h"); unlink("w/l"); told("links");
  unlink("w/h"); told("one name less");
  int fd = open("w/a name of more than 16", O_RDWR), fd2 = dup(fd); told("open"); ftruncate(fd, 2); close(fd); told("one of two closed"); close(fd2); told("both");
  put("w/tmp", "z", O_CREAT | O_WRONLY); told("a new version"); rename("w/tmp", "w/old"); told("in place of the old one");
  f = inotify_add_watch(in, "w/old", IN_MODIFY | IN_ONESHOT); put("w/old", "z", O_WRONLY); told("once");
  f = inotify_add_watch(in, "w/old", all);
  printf("watch %d, removed %d", f, inotify_rm_watch(in, f)); printf(", twice %d", inotify_rm_watch(in, f)); printf(" %d\n", errno); told("watch");
  inotify_add_watch(in, "w/old", all); unlink("w/old"); told("removed");
  unlink("w/a name of more than 16"); rmdir("w"); told("gone");
  char b[16] = ""; printf("nothing %zd", read(in, b, 16)); printf(" %d\n", errno);

  int s[2]; socketpair(AF_UNIX, SOCK_STREAM, 0, s); write(s[0], "GET /", 5);
  char c[4] = "", e[8] = ""; struct iovec v[2] = { { c, 2 }, { e, 7 } }; struct msghdr m = { .msg_iov = v, .msg_iovlen = 2 };
  ssize_t n = recv(s[1], b, 1, MSG_PEEK); printf("peek %zd %.*s", n, (int)n, b);
  n = recvmsg(s[1], &m, MSG_PEEK); printf(", peek %zd %s|%s", n, c, e);
  n = recv(s[1], b, 16, 0); printf(", recv %zd %.*s", n, (int)n, b);
  n = recv(s[1], b, 16, MSG_DONTWAIT); printf(", empty %zd %d\n", n, errno);

  /* epoll knows the open file, not its number: closed, the number given again is a new one; a copy keeps it there. */
  int ep = epoll_create1(0), q[2], r[2], dupped; struct epoll_event ev = { .events = EPOLLIN, .data.u32 = 7 }, got = { 0 };
  pipe(q); printf("add %d", epoll_ctl(ep, EPOLL_CTL_ADD, q[0], &ev)); printf(", twice %d", epoll_ctl(ep, EPOLL_CTL_ADD, q[0], &ev)); printf(" %d", errno);
  close(q[0]); close(q[1]); pipe(r); write(r[1], "x", 1);
  printf(", the number again %d, ready %d", r[0] == q[0], epoll_wait(ep, &got, 1, 0));
  n = epoll_ctl(ep, EPOLL_CTL_MOD, r[0], &ev); printf(", change %zd %d", n, errno);
  ev.data.u32 = 8; n = epoll_ctl(ep, EPOLL_CTL_ADD, r[0], &ev); printf(", add %zd", n);
  n = epoll_wait(ep, &got, 1, 0); printf(", ready %zd %u", n, got.data.u32);
  dupped = dup(r[0]); close(r[0]); got.data.u32 = 0; n = epoll_wait(ep, &got, 1, 0); printf(", a copy %zd %u", n, got.data.u32);
  close(dupped); printf(", none %d\n", epoll_wait(ep, &got, 1, 0));
  return 0;
}
