// epoll: level- and edge-triggered readiness (EPOLLET, as Go's netpoller asks for it) on a pipe, an
// eventfd and a listening socket: an edge is reported once, again only after a read ran dry (EAGAIN) or
// after new data; level-triggered, as long as there is something to read.
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <stdint.h>
#include <stdio.h>
#include <sys/epoll.h>
#include <sys/eventfd.h>
#include <sys/socket.h>
#include <unistd.h>

static int ep;
static int ready(void) {
  struct epoll_event ev[4];
  return epoll_wait(ep, ev, 4, 0);
}

int main(void) {
  int p[2];
  char buf[64];
  pipe2(p, O_NONBLOCK);
  ep = epoll_create1(EPOLL_CLOEXEC);
  struct epoll_event e = { .events = EPOLLIN | EPOLLET, .data.fd = p[0] };
  epoll_ctl(ep, EPOLL_CTL_ADD, p[0], &e);
  printf("et empty: %d\n", ready());
  write(p[1], "abcdef", 6);
  int x = ready(), y = ready();
  printf("et written: %d, again: %d\n", x, y);
  ssize_t r = read(p[0], buf, 2);
  printf("read 2: %zd, after a partial read: %d\n", r, ready());
  write(p[1], "g", 1);
  x = ready(); y = ready();
  printf("more written: %d, again: %d\n", x, y);
  ssize_t r1 = read(p[0], buf, sizeof buf), r2 = read(p[0], buf, sizeof buf);
  printf("read: %zd, read: %zd, then: %d\n", r1, r2, ready());
  write(p[1], "h", 1);
  printf("after EAGAIN, written: %d\n", ready());

  e.events = EPOLLIN;                                    // level-triggered now
  epoll_ctl(ep, EPOLL_CTL_MOD, p[0], &e);
  x = ready(); y = ready();
  printf("lt: %d, again: %d\n", x, y);
  read(p[0], buf, sizeof buf);
  printf("lt drained: %d\n", ready());

  int efd = eventfd(0, EFD_NONBLOCK);
  struct epoll_event e2 = { .events = EPOLLIN | EPOLLET, .data.fd = efd };
  epoll_ctl(ep, EPOLL_CTL_ADD, efd, &e2);
  uint64_t one = 1, got = 0;
  write(efd, &one, 8);
  x = ready(); y = ready();
  printf("eventfd: %d, again: %d\n", x, y);
  r = read(efd, &got, 8);
  printf("eventfd read %zd %llu, then: %d\n", r, (unsigned long long)got, ready());

  int s = socket(AF_INET, SOCK_STREAM | SOCK_NONBLOCK, 0);
  struct sockaddr_in a = { .sin_family = AF_INET, .sin_addr.s_addr = htonl(INADDR_LOOPBACK) };
  socklen_t al = sizeof a;
  bind(s, (struct sockaddr *)&a, sizeof a); listen(s, 4); getsockname(s, (struct sockaddr *)&a, &al);
  struct epoll_event e3 = { .events = EPOLLIN | EPOLLET, .data.fd = s };
  epoll_ctl(ep, EPOLL_CTL_ADD, s, &e3);
  int c1 = socket(AF_INET, SOCK_STREAM, 0), c2 = socket(AF_INET, SOCK_STREAM, 0);
  connect(c1, (struct sockaddr *)&a, sizeof a);
  x = ready(); y = ready();
  printf("listener: %d, again: %d\n", x, y);
  int k1 = accept4(s, 0, 0, SOCK_NONBLOCK), k2 = accept4(s, 0, 0, SOCK_NONBLOCK);
  printf("accepted %d, then %s\n", k1 >= 0, k2 < 0 ? "EAGAIN" : "another");
  connect(c2, (struct sockaddr *)&a, sizeof a);
  printf("second connection: %d\n", ready());
  return 0;
}
