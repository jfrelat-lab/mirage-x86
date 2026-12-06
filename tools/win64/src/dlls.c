/* dlls.c -- a program and two DLLs of its own, as MinGW-w64's gcc makes them (tools/win64/build-mingw.sh):
 * built three times from this one file, -DPART_LIB (mylib.dll, imported by the program), -DPART_PLUGIN
 * (plugin.dll, loaded with LoadLibraryA) and the program itself (dlls.exe). MIRAGE-WIN64's loader maps the
 * DLLs from the program's disk, moves them, binds their imports (msvcrt, kernel32, and the program's own
 * DLL from the plugin), runs DllMain -- before the entry point for an imported one, inside LoadLibraryA for a
 * loaded one -- and finds their exports; the i386 build does the same on MIRAGE-WIN32. A thread's start and end
 * are told to mylib (DLL_THREAD_ATTACH, DLL_THREAD_DETACH: the routine returning, or calling ExitThread), not to
 * the plugin, which asked not to be (DisableThreadLibraryCalls). */
#include <stdio.h>
#include <windows.h>

#if defined(PART_LIB)
__declspec(dllexport) int libCounter = 100;
__declspec(dllexport) char threadEvents[16];
static int nEvents; static DWORD lastAttach;
static int attached;
__declspec(dllexport) int add3(int a, int b, int c) { return a + b + c + attached; }
__declspec(dllexport) long long mul64(long long a, long long b) { libCounter++; return a * b; }
BOOL WINAPI DllMain(HINSTANCE h, DWORD reason, LPVOID r) {
  if (reason == DLL_PROCESS_ATTACH) { attached = 1000; printf("mylib: attach, loaded %s\n", r ? "statically" : "dynamically"); }
  /* A thread's start and end, told on that thread: its id then the same as at its start. */
  if (reason == DLL_THREAD_ATTACH) { threadEvents[nEvents++] = 'a'; lastAttach = GetCurrentThreadId(); }
  if (reason == DLL_THREAD_DETACH) threadEvents[nEvents++] = GetCurrentThreadId() == lastAttach ? 'd' : '?';
  return TRUE;
}

#elif defined(PART_PLUGIN)
__declspec(dllimport) int add3(int, int, int);
__declspec(dllimport) int libCounter;
static char name[64];
__declspec(dllexport) int pluginThreadEvents;
__declspec(dllexport) const char *pluginName(void) { return name; }
__declspec(dllexport) int pluginSum(int n) { return add3(n, n, n) + libCounter; }
BOOL WINAPI DllMain(HINSTANCE h, DWORD reason, LPVOID r) {
  if (reason == DLL_PROCESS_ATTACH) {
    GetModuleFileNameA(h, name, sizeof name);
    DisableThreadLibraryCalls(h);                                /* no DLL_THREAD_* from here on */
    printf("plugin: attach, mylib %s\n", GetModuleHandleA("mylib.dll") ? "already there" : "missing");
  }
  if (reason == DLL_THREAD_ATTACH || reason == DLL_THREAD_DETACH) pluginThreadEvents++;
  return TRUE;
}

#else
__declspec(dllimport) int add3(int, int, int);
__declspec(dllimport) long long mul64(long long, long long);
__declspec(dllimport) int libCounter;
__declspec(dllimport) char threadEvents[];
static DWORD WINAPI returns(LPVOID p) { return 3; }
static DWORD WINAPI exits(LPVOID p) { ExitThread(7); }
static DWORD ended(LPTHREAD_START_ROUTINE f) {
  HANDLE t = CreateThread(NULL, 0, f, NULL, 0, NULL); DWORD c = 0;
  WaitForSingleObject(t, INFINITE); GetExitCodeThread(t, &c); CloseHandle(t); return c;
}
int main(void) {
  int s = add3(1, 2, 3); long long m = mul64(3000000000LL, 7);    /* in order: mul64 counts */
  printf("main: add3 %d, mul64 %lld, counter %d\n", s, m, libCounter);
  HMODULE p = LoadLibraryA("plugin.dll");
  if (!p) { printf("no plugin\n"); return 1; }
  const char *(*pn)(void) = (const char *(*)(void))GetProcAddress(p, "pluginName");
  int (*ps)(int) = (int (*)(int))GetProcAddress(p, "pluginSum");
  printf("main: plugin %s, sum %d, no such export %d\n", pn ? pn() : "?", ps ? ps(5) : -1, GetProcAddress(p, "nothing") == NULL);
  /* Two threads: one returns, one calls ExitThread. mylib is told of each start and end; the plugin asked not to be. */
  DWORD r1 = ended(returns), r2 = ended(exits);
  int *pe = (int *)GetProcAddress(p, "pluginThreadEvents");
  printf("main: threads %lu %lu, mylib saw %s, the plugin %d\n", r1, r2, threadEvents, pe ? *pe : -1);
  HMODULE again = LoadLibraryA("plugin.dll");
  printf("main: again the same %d, free %d %d\n", again == p, FreeLibrary(again), FreeLibrary(p));
  return 5;
}
#endif
