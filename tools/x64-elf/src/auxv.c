// auxv: what the kernel hands a static program: the auxiliary vector checked against the ELF
// header, then mmap of a file at a page offset, anonymous mmap/munmap and mprotect, uname.
#include <stdio.h>
#include <string.h>
#include <stdint.h>
#include <fcntl.h>
#include <unistd.h>
#include <elf.h>
#include <sys/auxv.h>
#include <sys/mman.h>
#include <sys/utsname.h>
extern const char __ehdr_start[];
int main(int argc, char **argv) {
  const Elf64_Ehdr *eh = (const Elf64_Ehdr *)__ehdr_start;
  printf("pagesz %lu\n", getauxval(AT_PAGESZ));
  printf("phdr matches %d phnum matches %d phent %lu\n", getauxval(AT_PHDR) == (unsigned long)__ehdr_start + eh->e_phoff,
         getauxval(AT_PHNUM) == eh->e_phnum, getauxval(AT_PHENT));
  printf("entry matches %d\n", getauxval(AT_ENTRY) == eh->e_entry);
  const unsigned char *rnd = (const unsigned char *)getauxval(AT_RANDOM);
  int nz = 0; if (rnd) for (int i = 0; i < 16; i++) nz |= rnd[i];
  printf("random %s\n", rnd && nz ? "present" : "missing");
  printf("hwcap sse %lu sse2 %lu\n", (getauxval(AT_HWCAP) >> 25) & 1, (getauxval(AT_HWCAP) >> 26) & 1);
  const char *pl = (const char *)getauxval(AT_PLATFORM);   // (not AT_EXECFN: binfmt_misc and Rosetta make it theirs)
  printf("platform %s secure %lu\n", pl ? pl : "(none)", getauxval(AT_SECURE));
  printf("argc %d\n", argc);

  int fd = open("m.bin", O_CREAT | O_TRUNC | O_RDWR, 0644);
  char page[4096];
  for (int p = 0; p < 3; p++) { memset(page, 'A' + p, sizeof page); write(fd, page, sizeof page); }
  char *m = mmap(0, 4096, PROT_READ, MAP_PRIVATE, fd, 8192);
  printf("mmap at offset 8192: %c%c\n", m == MAP_FAILED ? '!' : m[0], m == MAP_FAILED ? '!' : m[4095]);
  munmap(m, 4096);
  m = mmap(0, 4096, PROT_READ, MAP_PRIVATE, fd, 100);
  printf("mmap at offset 100: %s\n", m == MAP_FAILED ? "EINVAL" : "mapped");
  close(fd); unlink("m.bin");
  char *a = mmap(0, 3 * 4096, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
  a[0] = 1; a[3 * 4096 - 1] = 2;
  printf("anon %d %d zero %d", a[0], a[3 * 4096 - 1], a[4096]);
  printf(" mprotect %d", mprotect(a, 4096, PROT_READ));
  printf(" munmap %d\n", munmap(a, 3 * 4096));
  struct utsname u; uname(&u);
  printf("machine %s\n", u.machine);
  return 0;
}
