#!/bin/sh
# The test programs of MIRAGE-WIN64 (tools/test-win64.mjs), from tools/win64/src/*.c: Apple's clang (or any clang
# with the X86 target) compiles each to an x86-64 COFF object, tools/win64/link.mjs links it into a PE32+ .exe
# with no C runtime and no import library. A source's line "link: <options>" gives link.mjs more options (the
# DLLs its imports come from); a line "cflags: <options>" gives clang more. Nothing to download. The .exe files
# are committed: the gate needs no clang.
set -e
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
mkdir -p "$here/x86"
for c in "$here"/src/*.c; do
  n=$(basename "$c" .c)
  if grep -q "MinGW-w64's gcc" "$c"; then continue; fi          # build-mingw.sh's (MinGW's headers, its CRT)
  opts=$(sed -n "s/^.*link: \([^*]*\).*$/\1/p" "$c" | head -1)
  cflags=$(sed -n "s/^.*cflags: \([^*]*\).*$/\1/p" "$c" | head -1)   # more compiler options (seh.c: unwind tables for every function)
  # shellcheck disable=SC2086
  clang -target x86_64-pc-windows-msvc -O2 $cflags -ffreestanding -fno-builtin -fno-stack-protector -mno-stack-arg-probe -c "$c" -o "$tmp/$n.obj"
  # shellcheck disable=SC2086
  node "$here/link.mjs" -o "$here/$n.exe" --entry start $opts "$tmp/$n.obj"
  if grep -q 'x64 only' "$c"; then echo "built $n.exe"; continue; fi
  # The same source for i386, the reference MIRAGE-WIN32 runs (x86/): the 64-bit build must print what it prints.
  clang -target i686-pc-windows-msvc -O2 $cflags -ffreestanding -fno-builtin -fno-stack-protector -mno-stack-arg-probe -c "$c" -o "$tmp/$n.x86.obj"
  # shellcheck disable=SC2086
  node "$here/link.mjs" -o "$here/x86/$n.exe" --entry start $opts "$tmp/$n.x86.obj"
  echo "built $n.exe, x86/$n.exe"
done
rm -rf "$tmp"
