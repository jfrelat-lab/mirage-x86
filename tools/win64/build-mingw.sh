#!/bin/sh
# build-mingw.sh -- the tests MIRAGE-WIN64 runs as MinGW-w64's gcc makes programs, for x86-64 (tools/win64/)
# and i386 (tools/win64/x86/), against msvcrt.dll:
#   src/mingw.c  mingw.exe                           the C runtime: start-up, stdio, setjmp, TLS
#   src/dlls.c   dlls.exe, mylib.dll, plugin.dll     DLLs of the program's own, imported and loaded
#   src/gui.c    gui.exe                             threads, a window's messages, DirectSound's COM
#   src/cxx.cpp  cxx.exe                             C++ exceptions (g++, libstdc++ and libgcc linked in)
#
# In a Docker image with Debian bookworm's MinGW-w64 (gcc 12, win32 threads), built from debian:bookworm-slim:
#   apt-get install gcc-mingw-w64-x86-64-win32 gcc-mingw-w64-i686-win32 binutils-mingw-w64-x86-64 binutils-mingw-w64-i686
#   apt-get install g++-mingw-w64-x86-64-win32 g++-mingw-w64-i686-win32
# and tagged mirage-mingw. -O2 -s: optimised and stripped, as programs ship; -static-libgcc: no libgcc DLL;
# no timestamp in the headers, so that a build makes the same bytes again.
#   sh tools/win64/build-mingw.sh [out-dir]   (default: tools/win64)
set -e
here=$(cd "$(dirname "$0")" && pwd)
out=${1:-$here}
mkdir -p "$out/x86"
docker run --rm -v "$here/src:/src:ro" -v "$out:/out" -w /tmp mirage-mingw sh -c '
  set -e
  flags="-O2 -s -static-libgcc -fno-ident -Wl,--no-insert-timestamp"
  for arch in x86_64 i686; do
    cc=$arch-w64-mingw32-gcc
    o=/out; [ $arch = i686 ] && o=/out/x86
    $cc $flags -o $o/mingw.exe /src/mingw.c -lshell32
    $cc $flags -o $o/gui.exe /src/gui.c -ldsound -ldxguid
    $arch-w64-mingw32-g++ $flags -static-libstdc++ -o $o/cxx.exe /src/cxx.cpp
    $cc $flags -DPART_LIB -shared -o $o/mylib.dll /src/dlls.c -Wl,--out-implib,/tmp/libmylib-$arch.a
    $cc $flags -DPART_PLUGIN -shared -o $o/plugin.dll /src/dlls.c /tmp/libmylib-$arch.a
    $cc $flags -o $o/dlls.exe /src/dlls.c /tmp/libmylib-$arch.a
  done'
ls -l "$out"/mingw.exe "$out"/dlls.exe "$out"/*.dll "$out"/x86/mingw.exe "$out"/x86/dlls.exe "$out"/x86/*.dll "$out"/cxx.exe "$out"/x86/cxx.exe
