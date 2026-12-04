/* gui.c -- MIRAGE-WIN64's stage 3 test (docs/notes/win64.md), as MinGW-w64's gcc makes it (build-mingw.sh); the
 * same source built for i386 runs on MIRAGE-WIN32 and must print the same (tools/test-win64.mjs).
 *  - threads: CreateThread with a parameter, a __thread variable of each thread's own, a thread's result
 *    through WaitForSingleObject and GetExitCodeThread, a semaphore between two threads;
 *  - a window: RegisterClassW, CreateWindowExW, its procedure called with each message's four arguments (MSG's
 *    x64 layout: the handle and the parameters 8 bytes), PostMessageW/GetMessageW/DispatchMessageW,
 *    SetWindowLongPtrW/GetWindowLongPtrW (GWLP_USERDATA), SendMessageW's result;
 *  - COM: DirectSound's object, a vtable of 8-byte pointers on x64, a buffer created, locked and its pointer
 *    written through. */
#define _WIN32_WINNT 0x0602
#define INITGUID
#include <windows.h>
#include <dsound.h>
#include <stdio.h>

static __thread int mine = 5;
static HANDLE sem;
static volatile LONG order;

static DWORD WINAPI worker(LPVOID p) {
  int k = (int)(INT_PTR)p;
  mine += k;                                           /* this thread's own copy */
  WaitForSingleObject(sem, INFINITE);                  /* until main lets it go */
  InterlockedIncrement(&order);
  return (DWORD)(mine * 10);
}

static LRESULT CALLBACK proc(HWND h, UINT m, WPARAM wp, LPARAM lp) {
  if (m == WM_USER + 1) {
    printf("proc: WM_USER+1 wp %lld lp %lld data %lld\n", (long long)wp, (long long)lp, (long long)GetWindowLongPtrW(h, GWLP_USERDATA));
    return 0;
  }
  if (m == WM_USER + 2) return (LRESULT)(wp * 3 + lp);
  return DefWindowProcW(h, m, wp, lp);
}

int main(void) {
  sem = CreateSemaphoreW(NULL, 0, 2, NULL);
  HANDLE t1 = CreateThread(NULL, 0, worker, (LPVOID)(INT_PTR)7, 0, NULL);
  HANDLE t2 = CreateThread(NULL, 0, worker, (LPVOID)(INT_PTR)11, 0, NULL);
  Sleep(10);
  printf("threads: main's own %d, waiting %ld\n", mine, order);
  ReleaseSemaphore(sem, 2, NULL);
  WaitForSingleObject(t1, INFINITE);
  WaitForSingleObject(t2, INFINITE);
  DWORD c1 = 0, c2 = 0;
  GetExitCodeThread(t1, &c1);
  GetExitCodeThread(t2, &c2);
  printf("threads: results %lu %lu, both ran %ld, main's still %d\n", c1, c2, order, mine);

  WNDCLASSW wc = { 0 };
  wc.lpfnWndProc = proc;
  wc.hInstance = GetModuleHandleW(NULL);
  wc.lpszClassName = L"MirageGui";
  if (!RegisterClassW(&wc)) return 2;
  HWND h = CreateWindowExW(0, L"MirageGui", L"gui", WS_OVERLAPPEDWINDOW, 0, 0, 200, 100, NULL, NULL, wc.hInstance, NULL);
  if (!h) return 3;
  SetWindowLongPtrW(h, GWLP_USERDATA, 4242);
  PostMessageW(h, WM_USER + 1, 1234, -5);
  MSG msg;
  while (GetMessageW(&msg, NULL, 0, 0) > 0) {
    if (msg.message == WM_USER + 1) {
      printf("loop: message %u for the window %s, lParam %lld\n", msg.message - WM_USER, msg.hwnd == h ? "yes" : "no", (long long)msg.lParam);
      DispatchMessageW(&msg);
      break;
    }
    DispatchMessageW(&msg);
  }
  printf("send: %lld\n", (long long)SendMessageW(h, WM_USER + 2, 5, 6));

  LPDIRECTSOUND8 ds = NULL;
  if (DirectSoundCreate8(NULL, &ds, NULL) != DS_OK || !ds) return 4;
  IDirectSound8_SetCooperativeLevel(ds, h, DSSCL_PRIORITY);
  WAVEFORMATEX wf = { WAVE_FORMAT_PCM, 2, 22050, 22050 * 4, 4, 16, 0 };
  DSBUFFERDESC bd = { sizeof bd, DSBCAPS_GLOBALFOCUS, 4096, 0, &wf };
  LPDIRECTSOUNDBUFFER buf = NULL;
  if (IDirectSound8_CreateSoundBuffer(ds, &bd, &buf, NULL) != DS_OK || !buf) return 5;
  void *p1 = (void *)~(INT_PTR)0, *p2 = NULL; DWORD n1 = 0, n2 = 0;   /* all ones: the whole pointer must be written */
  if (IDirectSoundBuffer_Lock(buf, 4000, 200, &p1, &n1, &p2, &n2, 0) != DS_OK) return 6;
  memset(p1, 0x11, n1);
  if (p2) memset(p2, 0x22, n2);
  IDirectSoundBuffer_Unlock(buf, p1, n1, p2, n2);
  printf("dsound: lock %lu + %lu, written %s\n", n1, n2, p1 && !((UINT_PTR)p1 >> 31) && (!n2 || p2) ? "through" : "nowhere");
  IDirectSoundBuffer_Release(buf);
  IDirectSound8_Release(ds);
  DestroyWindow(h);
  return 0;
}
