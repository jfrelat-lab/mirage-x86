/* names.c -- getaddrinfo and gethostbyname that ask a name server, which PRISM's do not (a host with no names): the
 * numeric answers are PRISM's, a name is asked of 127.0.0.1:53 in one UDP query for its A records, as a resolver with
 * no /etc/resolv.conf does, and MIRAGE-LINUX answers it when it has a network (src/net.js). */
#include <string.h>
#include <stdio.h>
#include <unistd.h>
#include <poll.h>
#include <sys/socket.h>
#include <netinet/in.h>
#include <netdb.h>

/* the first address of `name` as a dotted quad: 0, or getaddrinfo's error */
static int ask(const char *name, char *dotted) {
  unsigned char q[300], a[1500]; int n = 12, i, len, fd, r, count; const char *p = name; struct sockaddr_in to; struct pollfd pf;
  if (!*name || strlen(name) > 253) return EAI_NONAME;
  memset(q, 0, 12); q[0] = 0x4d; q[1] = 0x52; q[2] = 1; q[5] = 1;
  while (*p) {
    const char *dot = strchr(p, '.'); len = dot ? (int)(dot - p) : (int)strlen(p);
    if (len < 1 || len > 63) return EAI_NONAME;
    q[n++] = len; memcpy(q + n, p, len); n += len; p += len + (dot != 0);
  }
  q[n] = 0; q[n + 1] = 0; q[n + 2] = 1; q[n + 3] = 0; q[n + 4] = 1; n += 5;
  if ((fd = socket(AF_INET, SOCK_DGRAM, 0)) < 0) return EAI_NONAME;      /* no network: no names */
  memset(&to, 0, sizeof to); to.sin_family = AF_INET; to.sin_port = htons(53); to.sin_addr.s_addr = htonl(0x7f000001);
  r = EAI_AGAIN;
  if (sendto(fd, q, n, 0, (struct sockaddr *)&to, sizeof to) == n) {
    pf.fd = fd; pf.events = POLLIN; pf.revents = 0;
    if (poll(&pf, 1, 10000) == 1 && (len = recvfrom(fd, a, sizeof a, 0, 0, 0)) >= n && a[0] == q[0] && a[1] == q[1]) {
      count = a[6] << 8 | a[7];
      if ((a[3] & 15) == 3 || ((a[3] & 15) == 0 && !count)) r = EAI_NONAME;
      else if ((a[3] & 15) == 0)
        for (i = n; count-- && i < len;) {                                /* the records: a name (or a pointer), type, class, ttl, length */
          while (i < len && a[i] && a[i] < 0xc0) i += a[i] + 1;
          i += i < len && a[i] ? 2 : 1;
          if (i + 10 > len) break;
          if (a[i + 1] == 1 && a[i + 9] == 4 && i + 14 <= len) { sprintf(dotted, "%d.%d.%d.%d", a[i + 10], a[i + 11], a[i + 12], a[i + 13]); r = 0; break; }
          i += 10 + (a[i + 8] << 8 | a[i + 9]);
        }
    }
  }
  close(fd);
  return r;
}
int mirage_getaddrinfo(const char *node, const char *service, const struct addrinfo *hints, struct addrinfo **res) {
  char dotted[16]; int r = getaddrinfo(node, service, hints, res), e;
  if (r != EAI_NONAME || !node || (hints && (hints->ai_flags & AI_NUMERICHOST))) return r;
  return (e = ask(node, dotted)) ? e : getaddrinfo(dotted, service, hints, res);
}
struct hostent *mirage_gethostbyname(const char *name) {
  char dotted[16]; struct hostent *h = gethostbyname(name);
  return h || ask(name, dotted) ? h : gethostbyname(dotted);
}
