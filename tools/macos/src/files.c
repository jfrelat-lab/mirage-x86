// files: the file system through both layers -- open/read/write/lseek/close, stat and fstat (the
// 64-bit-inode struct stat), mkdir, rename, unlink, rmdir, opendir/readdir/closedir, access, getcwd and
// chdir; stdio's fopen/fprintf/fgets/fread/fwrite/fseek/ftell/fgetc/ungetc/feof; errno and perror on
// what fails.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <fcntl.h>
#include <unistd.h>
#include <dirent.h>
#include <sys/stat.h>

static int cmp(const void *a, const void *b) { return strcmp(*(char *const *)a, *(char *const *)b); }

int main(void) {
  mkdir("dir", 0755);
  int fd = open("dir/a.txt", O_WRONLY | O_CREAT | O_TRUNC, 0644);
  printf("open %d\n", fd >= 3);
  printf("write %zd\n", write(fd, "hello file\nsecond line\n", 23));
  close(fd);
  fd = open("dir/a.txt", O_RDONLY);
  char buf[128];
  ssize_t n = read(fd, buf, 5);
  buf[n] = 0;
  printf("read %zd [%s]\n", n, buf);
  printf("lseek %lld\n", (long long)lseek(fd, -6, SEEK_END));
  n = read(fd, buf, sizeof buf - 1); buf[n] = 0;
  printf("read tail %zd [%s]\n", n, buf);
  printf("read at end %zd\n", read(fd, buf, 10));
  struct stat st;
  fstat(fd, &st);
  printf("fstat size %lld reg %d mode %o\n", (long long)st.st_size, S_ISREG(st.st_mode), st.st_mode & 0777);
  close(fd);
  printf("stat dir %d isdir %d\n", stat("dir", &st), S_ISDIR(st.st_mode));
  errno = 0;
  printf("stat missing %d errno %d (%s)\n", stat("nope", &st), errno, strerror(errno));
  printf("open missing %d errno %d\n", open("nope/x", O_RDONLY), errno);
  printf("access %d %d\n", access("dir/a.txt", R_OK), access("dir/zzz", F_OK));
  errno = 0;
  printf("mkdir again %d errno %d\n", mkdir("dir", 0755), errno);
  printf("O_EXCL %d errno %d\n", open("dir/a.txt", O_WRONLY | O_CREAT | O_EXCL, 0644), errno);
  printf("rename %d\n", rename("dir/a.txt", "dir/b.txt"));
  FILE *f = fopen("dir/c.txt", "w");
  for (int i = 0; i < 5; i++) fprintf(f, "line %d: %.2f\n", i, i * 1.5);
  fputs("last", f);
  fclose(f);
  f = fopen("dir/c.txt", "r");
  char line[64];
  while (fgets(line, sizeof line, f)) printf("fgets [%s]", line);
  printf("\nfeof %d ferror %d\n", feof(f) != 0, ferror(f) != 0);
  rewind(f);
  int c = fgetc(f); ungetc(c, f);
  printf("fgetc %c again %c\n", c, fgetc(f));
  fseek(f, 0, SEEK_END);
  printf("ftell %ld\n", ftell(f));
  fseek(f, 5, SEEK_SET);
  printf("fread %zu\n", fread(line, 1, 10, f));
  fclose(f);
  f = fopen("dir/bin", "wb+");
  int arr[100]; for (int i = 0; i < 100; i++) arr[i] = i * i;
  printf("fwrite %zu\n", fwrite(arr, sizeof(int), 100, f));
  fseek(f, 40 * sizeof(int), SEEK_SET);
  int back[3];
  printf("fread back %zu: %d %d %d\n", fread(back, sizeof(int), 3, f), back[0], back[1], back[2]);
  fclose(f);
  f = fopen("dir/c.txt", "a");
  fprintf(f, "\nappended");
  fclose(f);
  f = fopen("dir/c.txt", "r");
  fseek(f, -8, SEEK_END);
  printf("appended [%s]\n", fgets(line, sizeof line, f));
  fclose(f);
  printf("fopen missing %p errno %d\n", (void *)fopen("dir/none", "r"), errno);
  errno = ENOENT;
  perror("perror says");
  DIR *dp = opendir("dir");
  struct dirent *de;
  char *names[16]; int k = 0;
  while ((de = readdir(dp))) names[k++] = strdup(de->d_name);
  closedir(dp);
  qsort(names, k, sizeof *names, cmp);
  for (int i = 0; i < k; i++) printf("readdir %s\n", names[i]);
  printf("chdir %d\n", chdir("dir"));
  char cwd[256];
  getcwd(cwd, sizeof cwd);
  printf("cwd ends with /dir: %d\n", strcmp(cwd + strlen(cwd) - 4, "/dir") == 0);
  printf("unlink %d %d %d\n", unlink("b.txt"), unlink("c.txt"), unlink("bin"));
  chdir("..");
  printf("rmdir %d, again %d errno %d\n", rmdir("dir"), rmdir("dir"), errno);
  printf("dup2 %d\n", dup2(1, 9));
  write(9, "via dup2\n", 9);
  return 0;
}
