// shapes: GDI's filled shapes -- Polygon in both fill modes, its edge with and without a pen, a thin one,
// Rectangle and Ellipse with no pen, and a Simon Tatham puzzle's raised tile.
#include <windows.h>

// The sample ends by itself after ten seconds: the oracle (Windows 2000 in QEMU) then runs the next.
static DWORD WINAPI quitLater(LPVOID p) { (void)p; Sleep(10000); ExitProcess(0); return 0; }

static void poly(HDC dc, int x, int y, const POINT *p, int n) {
  POINT q[16]; int i;
  for (i = 0; i < n; i++) { q[i].x = p[i].x + x; q[i].y = p[i].y + y; }
  Polygon(dc, q, n);
}
static void colours(HDC dc, COLORREF pen, COLORREF brush) {
  SelectObject(dc, CreatePen(PS_SOLID, 1, pen)); SelectObject(dc, CreateSolidBrush(brush));
}

static void paint(HDC dc) {
  static const POINT star[] = { {40, 0}, {64, 76}, {0, 29}, {80, 29}, {16, 76} };
  static const POINT quad[] = { {7, 3}, {60, 13}, {47, 58}, {0, 31} };
  static const POINT thin[] = { {0, 0}, {70, 9}, {3, 2} };
  static const POINT light[] = { {19, 19}, {19, 0}, {0, 19} }, dark[] = { {0, 0}, {19, 0}, {0, 19} };
  static const POINT bow[] = { {0, 0}, {50, 40}, {50, 0}, {0, 40} };
  int i;
  colours(dc, RGB(0, 0, 0), RGB(220, 60, 40));
  poly(dc, 10, 10, star, 5);
  SetPolyFillMode(dc, WINDING); poly(dc, 100, 10, star, 5); SetPolyFillMode(dc, ALTERNATE);
  poly(dc, 200, 10, quad, 4);
  SelectObject(dc, GetStockObject(NULL_PEN));
  poly(dc, 10, 100, star, 5); poly(dc, 110, 100, quad, 4); poly(dc, 190, 100, bow, 4); poly(dc, 190, 150, thin, 3);
  Rectangle(dc, 10, 190, 50, 220); Ellipse(dc, 60, 190, 101, 221);
  SelectObject(dc, GetStockObject(BLACK_PEN));
  poly(dc, 270, 100, thin, 3); poly(dc, 270, 130, bow, 4);
  Rectangle(dc, 110, 190, 150, 220); Ellipse(dc, 160, 190, 201, 221);
  SelectObject(dc, GetStockObject(NULL_BRUSH)); poly(dc, 280, 10, quad, 4);
  for (i = 0; i < 3; i++) {
    colours(dc, RGB(128, 128, 128), RGB(128, 128, 128)); poly(dc, 220 + 20 * i, 195, light, 3);
    colours(dc, RGB(255, 255, 255), RGB(255, 255, 255)); poly(dc, 220 + 20 * i, 195, dark, 3);
    colours(dc, RGB(212, 208, 200), RGB(212, 208, 200)); Rectangle(dc, 222 + 20 * i, 197, 238 + 20 * i, 213);
  }
}

static LRESULT CALLBACK proc(HWND w, UINT m, WPARAM wp, LPARAM lp) {
  if (m == WM_PAINT) { PAINTSTRUCT ps; paint(BeginPaint(w, &ps)); EndPaint(w, &ps); return 0; }
  if (m == WM_DESTROY) { PostQuitMessage(0); return 0; }
  return DefWindowProcA(w, m, wp, lp);
}

int WINAPI WinMain(HINSTANCE inst, HINSTANCE prev, LPSTR cmd, int show) {
  WNDCLASSA c = { 0 }; MSG m;
  CreateThread(NULL, 0, quitLater, NULL, 0, NULL);
  (void)prev; (void)cmd;
  c.lpfnWndProc = proc; c.hInstance = inst; c.lpszClassName = "shapes"; c.hbrBackground = (HBRUSH)(COLOR_WINDOW + 1); c.hCursor = LoadCursor(NULL, IDC_ARROW);
  RegisterClassA(&c);
  CreateWindowA("shapes", "Shapes", WS_OVERLAPPEDWINDOW | WS_VISIBLE, 100, 100, 380, 270, NULL, NULL, inst, NULL);
  (void)show;
  while (GetMessageA(&m, NULL, 0, 0) > 0) { TranslateMessage(&m); DispatchMessageA(&m); }
  return 0;
}
