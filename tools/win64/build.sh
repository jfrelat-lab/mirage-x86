#!/bin/sh
# The test programs of MIRAGE-WIN64 (tools/test-win64.mjs), from tools/win64/src/*.c: Apple's clang (or any clang
# with the X86 target) compiles each to an x86-64 COFF object, tools/win64/link.mjs links it into a PE32+ .exe
# with no C runtime and no import library. Nothing to download. The .exe files are committed: the gate needs no clang.
set -e
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
for c in "$here"/src/*.c; do
  n=$(basename "$c" .c)
  clang -target x86_64-pc-windows-msvc -O2 -ffreestanding -fno-builtin -fno-stack-protector -mno-stack-arg-probe -c "$c" -o "$tmp/$n.obj"
  node "$here/link.mjs" -o "$here/$n.exe" --entry start "$tmp/$n.obj"
  echo "built $n.exe"
done
rm -rf "$tmp"
