/* gui.c -- MIRAGE-WIN64's stage 3 test (docs/notes/win64.md), as MinGW-w64's gcc makes it (build-mingw.sh); the
 * same source built for i386 runs on MIRAGE-WIN32 and must print the same (tools/test-win64.mjs).
 *  - threads: CreateThread with a parameter, a __thread variable of each thread's own, a thread's result
 *    through WaitForSingleObject and GetExitCodeThread, a semaphore between two threads;
 *  - a window: RegisterClassW, CreateWindowExW, its procedure called with each message's four arguments (MSG's
 *    x64 layout: the handle and the parameters 8 bytes), PostMessageW/GetMessageW/DispatchMessageW,
 *    SetWindowLongPtrW/GetWindowLongPtrW (GWLP_USERDATA), SendMessageW's result;
 *  - CREATESTRUCT (WM_CREATE's lParam), PAINTSTRUCT (BeginPaint's), WNDCLASS and WNDCLASSEX (GetClassInfoW, GetClassInfoExW):
 *    each in this width's layout;
 *  - COM: DirectSound's object, a vtable of 8-byte pointers on x64, a buffer created, locked and its pointer
 *    written through. */
#define _WIN32_WINNT 0x0602
#define INITGUID
#include <windows.h>
#include <dsound.h>
#include <stdio.h>
#include <string.h>
#include <wchar.h>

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

static int marker;
static char created[160], painted[96];
static LRESULT CALLBACK proc(HWND h, UINT m, WPARAM wp, LPARAM lp) {
  if (m == WM_CREATE) {                                /* CREATESTRUCT: CreateWindowEx's arguments, x64's layout 80 bytes */
    const CREATESTRUCTW *cs = (const CREATESTRUCTW *)lp;
    sprintf(created, "params %s, instance %s, %dx%d at %d,%d, style %s, ex %lx, name %s, class %s", cs->lpCreateParams == &marker ? "yes" : "no",
      cs->hInstance == GetModuleHandleW(NULL) ? "yes" : "no", cs->cx, cs->cy, cs->x, cs->y, cs->style == WS_OVERLAPPEDWINDOW ? "yes" : "no",
      cs->dwExStyle, cs->lpszName && !wcscmp(cs->lpszName, L"gui") ? "yes" : "no", cs->lpszClass && !wcscmp(cs->lpszClass, L"MirageGui") ? "yes" : "no");
    return 0;
  }
  if (m == WM_PAINT) {                                 /* PAINTSTRUCT: hdc 8 bytes on x64, rcPaint at 12 */
    PAINTSTRUCT ps; RECT rc;
    memset(&ps, 0x55, sizeof ps);
    HDC dc = BeginPaint(h, &ps);
    GetClientRect(h, &rc);
    sprintf(painted, "dc %s, the client area %s, erase %d", dc && ps.hdc == dc ? "yes" : "no",
      !ps.rcPaint.left && !ps.rcPaint.top && ps.rcPaint.right == rc.right && ps.rcPaint.bottom == rc.bottom ? "yes" : "no", ps.fErase);
    EndPaint(h, &ps);
    return 0;
  }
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
  wc.style = CS_HREDRAW | CS_VREDRAW;
  wc.lpfnWndProc = proc;
  wc.cbClsExtra = 8; wc.cbWndExtra = 16;
  wc.hbrBackground = (HBRUSH)(COLOR_WINDOW + 1);
  wc.hInstance = GetModuleHandleW(NULL);
  wc.lpszClassName = L"MirageGui";
  if (!RegisterClassW(&wc)) return 2;
  HWND h = CreateWindowExW(WS_EX_APPWINDOW, L"MirageGui", L"gui", WS_OVERLAPPEDWINDOW, 10, 20, 200, 100, NULL, NULL, wc.hInstance, &marker);
  if (!h) return 3;
  printf("create: %s\n", created);
  SendMessageW(h, WM_PAINT, 0, 0);
  printf("paint: %s\n", painted);
  /* The class as registered, in this width's WNDCLASS and WNDCLASSEX. */
  WNDCLASSW got; WNDCLASSEXW gotx;
  memset(&got, 0x55, sizeof got); memset(&gotx, 0x55, sizeof gotx); gotx.cbSize = sizeof gotx;
  int ok1 = GetClassInfoW(wc.hInstance, L"MirageGui", &got), ok2 = GetClassInfoExW(wc.hInstance, L"MirageGui", &gotx);
  printf("class: %d, proc %s, instance %s, style %u, extra %d %d, brush %s; ex: %d, size %s, proc %s, extra %d %d, small icon %s\n", ok1,
    got.lpfnWndProc == proc ? "yes" : "no", got.hInstance == wc.hInstance ? "yes" : "no", got.style, got.cbClsExtra, got.cbWndExtra,
    got.hbrBackground == wc.hbrBackground ? "yes" : "no", ok2, gotx.cbSize == sizeof gotx ? "kept" : "changed", gotx.lpfnWndProc == proc ? "yes" : "no",
    gotx.cbClsExtra, gotx.cbWndExtra, gotx.hIconSm ? "some" : "none");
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
