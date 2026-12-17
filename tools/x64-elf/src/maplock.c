/* Files mapped MAP_SHARED, truncate and fcntl's record locks, as SQLite's WAL mode uses them between two
 * connections: one page for every mapping of every process, read(2) and write(2) seeing it and seen by it. */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <sys/uio.h>
#include <sys/wait.h>
#include <unistd.h>

static int lk(int fd, int cmd, int type, int whence, long start, long len) {
  struct flock l = { .l_type = type, .l_whence = whence, .l_start = start, .l_len = len };
  int r = fcntl(fd, cmd, &l);
  return r < 0 ? -errno : r;
}
static void who(const char *s, int fd, int cmd, int type, long start, long len, pid_t want) {
  struct flock l = { .l_type = type, .l_whence = SEEK_SET, .l_start = start, .l_len = len };
  int r = fcntl(fd, cmd, &l);
  printf("%s: %d %s", s, r, l.l_type == F_UNLCK ? "free" : l.l_type == F_WRLCK ? "write" : "read");
  if (l.l_type != F_UNLCK) printf(" %ld+%ld %s", (long)l.l_start, (long)l.l_len, l.l_pid == want ? "its holder" : l.l_pid == -1 ? "an open file" : "?");
  printf("\n");
}
static void step(int fd) { char c = 1; if (write(fd, &c, 1) != 1) _exit(9); }
static void await(int fd) { char c; if (read(fd, &c, 1) != 1) _exit(9); }

int main(void) {
  char buf[16] = { 0 };
  struct stat st;
  int fd = open("/tmp/maplock", O_RDWR | O_CREAT | O_TRUNC, 0600), fd2 = open("/tmp/maplock", O_RDWR), ro = open("/tmp/maplock", O_RDONLY);
  printf("ftruncate %d, ", ftruncate(fd, 8192)); fstat(fd, &st); printf("size %ld\n", (long)st.st_size);
  int x = ftruncate(ro, 1), y, z;
  printf("ftruncate of a file open for reading: %d %d\n", x, errno == EINVAL);

  char *a = mmap(0, 8192, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0), *b = mmap(0, 4096, PROT_READ | PROT_WRITE, MAP_SHARED, fd2, 4096);
  char *p = mmap(0, 8192, PROT_READ | PROT_WRITE, MAP_PRIVATE, fd, 0), *r = mmap(0, 8192, PROT_READ, MAP_SHARED, ro, 0);
  printf("writable, of a file open for reading: %d\n", mmap(0, 4096, PROT_READ | PROT_WRITE, MAP_SHARED, ro, 0) == MAP_FAILED && errno == EACCES);
  strcpy(a + 4096, "one"); printf("two mappings: %s, %s\n", b, r + 4096);
  pread(fd2, buf, 4, 4096); printf("read: %s\n", buf);
  pwrite(fd, "two", 4, 4096); printf("written: %s, %s\n", b, a + 4096);
  strcpy(p, "mine"); pread(fd, buf, 5, 0); printf("a private page: %s, the file %d\n", p, buf[0]);

  fflush(stdout);
  if (!fork()) { strcpy(a + 8, "child"); msync(a, 8192, MS_SYNC); _exit(0); }
  wait(0); printf("after the child: %s, %s\n", a + 8, r + 8);
  strcpy(a + 100, "kept"); munmap(a, 8192); munmap(r, 8192);
  pread(fd, buf, 5, 100); printf("unmapped, read: %s\n", buf);
  strcpy(b + 10, "past"); x = ftruncate(fd, 4100); y = truncate("/tmp/maplock", 6000); printf("cut: %d, grown: %d, ", x, y);
  printf("%s, %d\n", b, b[10]); munmap(b, 4096);
  fstat(fd, &st); printf("size %ld, truncate of no file %d\n", (long)st.st_size, truncate("/tmp/none", 1) < 0 && errno == ENOENT);

  struct iovec v[2] = { { "abc", 3 }, { "def", 4 } }, w[2] = { { buf, 2 }, { buf + 8, 5 } };
  printf("pwritev %d, ", (int)pwritev(fd, v, 2, 50)); printf("preadv %d: ", (int)preadv(fd, w, 2, 50)); printf("%.2s %s\n", buf, buf + 8);

  int go[2], back[2]; pid_t me = getpid(), kid;
  pipe(go); pipe(back);
  x = lk(fd, F_SETLK, F_WRLCK, SEEK_SET, 0, 10); y = lk(fd, F_SETLK, F_RDLCK, SEEK_SET, 20, 10); z = lk(fd2, F_SETLK, F_WRLCK, SEEK_SET, 5, 1);
  printf("locks: %d %d %d\n", x, y, z);
  printf("a write lock on a file open for reading: %d\n", lk(ro, F_SETLK, F_WRLCK, SEEK_SET, 90, 1) == -EBADF);
  fflush(stdout);
  if (!(kid = fork())) {
    who("in the child, 3+1", fd, F_GETLK, F_WRLCK, 3, 1, me);
    who("to read, 20+5", fd, F_GETLK, F_RDLCK, 20, 5, me);
    who("to write, 12+0", fd, F_GETLK, F_WRLCK, 12, 0, me);
    x = lk(fd, F_SETLK, F_RDLCK, SEEK_SET, 9, 1); y = lk(fd, F_SETLK, F_RDLCK, SEEK_SET, 25, 1); z = lk(fd, F_SETLK, F_WRLCK, SEEK_END, -1, 1);
    printf("taken: %d, shared: %d, beside: %d\n", x == -EAGAIN, y, z);
    fflush(stdout); step(back[1]); await(go[0]);
    who("4+2 given back", fd, F_GETLK, F_WRLCK, 4, 2, me); who("0+10", fd, F_GETLK, F_WRLCK, 0, 10, me); who("6+10", fd, F_GETLK, F_WRLCK, 6, 10, me);
    fflush(stdout); step(back[1]);
    printf("waited: %d\n", lk(fd, F_SETLKW, F_WRLCK, SEEK_SET, 0, 10)); fflush(stdout); step(back[1]); await(go[0]);
    _exit(0);
  }
  await(back[0]); lk(fd, F_SETLK, F_UNLCK, SEEK_SET, 4, 2); step(go[1]);
  await(back[0]); usleep(20000); printf("the parent closes a descriptor\n"); fflush(stdout); close(fd2);   /* every lock of the process on the file goes */
  await(back[0]); who("held by the child", fd, F_GETLK, F_RDLCK, 0, 0, kid); fflush(stdout); step(go[1]);
  wait(0); who("the child ended", fd, F_GETLK, F_WRLCK, 0, 0, kid);

  fd2 = open("/tmp/maplock", O_RDWR);
  x = lk(fd, F_OFD_SETLK, F_WRLCK, SEEK_SET, 0, 5); y = lk(fd2, F_OFD_SETLK, F_WRLCK, SEEK_SET, 4, 1);
  printf("open files' own: %d %d\n", x, y == -EAGAIN);
  who("by the other", fd2, F_OFD_GETLK, F_RDLCK, 0, 0, 0);
  close(fd); printf("closed: %d\n", lk(fd2, F_OFD_SETLK, F_WRLCK, SEEK_SET, 4, 1));
  return unlink("/tmp/maplock");
}
