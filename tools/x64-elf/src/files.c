// files: write, read back, lseek, stat, rename, unlink, a directory listing.
#define _GNU_SOURCE
#include <stdio.h>
#include <string.h>
#include <fcntl.h>
#include <unistd.h>
#include <dirent.h>
#include <sys/stat.h>
#include <errno.h>
int main(void) {
  const char *msg = "line one\nline two\n";
  int fd = open("t.txt", O_CREAT | O_TRUNC | O_WRONLY, 0644);
  if (fd < 0) { perror("open"); return 1; }
  printf("write %zd\n", write(fd, msg, strlen(msg)));
  close(fd);
  struct stat st;
  if (stat("t.txt", &st)) { perror("stat"); return 1; }
  printf("size %lld regular %d mode %o nlink %ld\n", (long long)st.st_size, S_ISREG(st.st_mode), st.st_mode & 0777, (long)st.st_nlink);
  FILE *f = fopen("t.txt", "r"); char line[64]; int n = 0;
  while (fgets(line, sizeof line, f)) printf("read[%d] %s", n++, line);
  fseek(f, 5, SEEK_SET); int c1 = fgetc(f), c2 = fgetc(f), c3 = fgetc(f); printf("after seek: %c%c%c\n", c1, c2, c3);
  fclose(f);
  f = fopen("t.txt", "a"); fprintf(f, "%d\n", 42); fclose(f);
  fd = open("t.txt", O_RDONLY); fstat(fd, &st); printf("fstat size %lld\n", (long long)st.st_size);
  printf("lseek end %lld\n", (long long)lseek(fd, 0, SEEK_END)); close(fd);
  fd = open("t.txt", O_RDWR); char b[8] = "";
  printf("fallocate %d", fallocate(fd, 0, 10, 90)); fstat(fd, &st); printf(" size %lld", (long long)st.st_size);
  printf(", room %d", fallocate(fd, FALLOC_FL_KEEP_SIZE, 0, 5000)); fstat(fd, &st); printf(" size %lld", (long long)st.st_size);
  printf(", hole %d", fallocate(fd, FALLOC_FL_KEEP_SIZE | FALLOC_FL_PUNCH_HOLE, 2, 3)); pread(fd, b, 7, 0); printf(" %c%c%d%d%d%c", b[0], b[1], b[2], b[3], b[4], b[5]);
  printf(", nothing %d %d\n", fallocate(fd, 0, 0, 0), errno); close(fd);
  mkdir("d", 0755); rename("t.txt", "d/u.txt");
  DIR *dp = opendir("d"); struct dirent *e; while ((e = readdir(dp))) if (e->d_name[0] != '.') printf("entry %s\n", e->d_name); closedir(dp);
  int r = stat("t.txt", &st); printf("stat old: %d errno %d\n", r, errno);
  r = unlink("d/u.txt"); printf("unlink %d", r); r = rmdir("d"); printf(" rmdir %d\n", r);
  printf("read(-1) %zd errno %d\n", read(-1, line, 1), errno);
  return 0;
}
