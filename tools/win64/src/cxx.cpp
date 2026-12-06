/* cxx.cpp -- C++ exceptions as MinGW-w64's g++ makes them (tools/win64/build-mingw.sh), libstdc++ and libgcc linked
 * in. On x64 a throw is an SEH exception: libgcc's _Unwind_RaiseException calls RaiseException, the frames' handler
 * is its _GCC_specific_handler (from .pdata/.xdata), and it unwinds with RtlUnwindEx to the landing pad -- all of
 * which MIRAGE-WIN64 makes in JavaScript (src/win64/seh.js). The i386 build (MIRAGE-WIN32) unwinds by its own
 * tables (DWARF or SJLJ, as that toolchain chose), no help from Windows. Both must print the same:
 *  - an int thrown three frames down, through objects whose destructors run, innermost first;
 *  - a derived class caught by a reference to its base, its virtual what();
 *  - catch (...) and a rethrow (throw;) to an outer handler;
 *  - libstdc++'s own throw: dynamic_cast to a reference that does not match (std::bad_cast);
 *  - a constructor that throws: its members already made are destroyed, not the object;
 *  - a catch that does not match (a double for an int) passed over for the next frame's;
 *  - many throws in a loop, each caught. */
#include <stdio.h>
#include <typeinfo>
#include <exception>

static char trail[64];
static int tn;
static void mark(char c) { if (tn < 63) trail[tn++] = c; }

struct Guard {
  char c;
  explicit Guard(char k) : c(k) {}
  ~Guard() { mark(c); }
};

__attribute__((noinline)) static void level3(int v) { Guard g('3'); if (v) throw v * 2; mark('x'); }
__attribute__((noinline)) static void level2(int v) { Guard g('2'); level3(v); mark('y'); }
__attribute__((noinline)) static void level1(int v) { Guard g('1'); level2(v); mark('z'); }

struct Base { virtual ~Base() {} virtual const char *what() const { return "base"; } };
struct Derived : Base { int n; explicit Derived(int k) : n(k) {} const char *what() const override { return "derived"; } };
__attribute__((noinline)) static void throwDerived(int n) { throw Derived(n); }

__attribute__((noinline)) static int rethrows() {
  try { level1(5); }
  catch (...) { mark('R'); throw; }
  return 0;
}

struct Other : Base {};
__attribute__((noinline)) static const Other &asOther(const Base &b) { return dynamic_cast<const Other &>(b); }

struct Member { char c; explicit Member(char k) : c(k) { mark(k); } ~Member() { mark((char)(c - 'a' + 'A')); } };
struct Fails {
  Member a, b;
  Fails() : a('a'), b('b') { throw 42; }
  ~Fails() { mark('!'); }
};

__attribute__((noinline)) static int passesOver() {
  try { level3(21); }
  catch (double d) { return -1; }
  return 0;
}

int main() {
  try { level1(0); level1(7); }
  catch (int v) { printf("int: %d, trail %s\n", v, trail); }

  tn = 0;
  try { throwDerived(9); }
  catch (const Base &b) { printf("derived: %s, n %d\n", b.what(), dynamic_cast<const Derived &>(b).n); }

  tn = 0;
  try { rethrows(); }
  catch (int v) { trail[tn] = 0; printf("rethrow: %d, trail %s\n", v, trail); }

  try { Base b; asOther(b); printf("bad_cast: not thrown\n"); }
  catch (const std::bad_cast &e) { printf("bad_cast: caught, a std::exception %s\n", dynamic_cast<const std::exception *>(&e) ? "yes" : "no"); }

  tn = 0;
  try { Fails f; }
  catch (int v) { trail[tn] = 0; printf("constructor: %d, trail %s\n", v, trail); }

  try { passesOver(); printf("passed over: not caught\n"); }
  catch (int v) { printf("passed over: %d, to the outer frame\n", v); }

  int caught = 0, sum = 0;
  for (int i = 0; i < 200; i++) {
    try { level1(i + 1); }
    catch (int v) { caught++; sum += v; }
  }
  printf("loop: %d caught, sum %d\n", caught, sum);
  return 4;
}
