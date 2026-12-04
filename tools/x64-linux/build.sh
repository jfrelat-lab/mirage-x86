#!/bin/sh
# build.sh — build the x86-64 Linux kernel that tools/test-x64-linux.mjs boots, and its initramfs.
#
#   sh tools/x64-linux/build.sh            # kernel (Docker) and initramfs
#   sh tools/x64-linux/build.sh initramfs  # only the initramfs
#
# Downloads linux-6.12.120.tar.xz from kernel.org (checked against its sha256 below) into
# tools/x64-linux/work/ and cross-compiles it in debian:bookworm-slim with Debian's
# gcc-x86-64-linux-gnu: Linux's x86_64 tinyconfig plus kernel.config. Writes vmlinux, bzImage and
# the merged .config to tools/x64-linux/out/. The initramfs is tools/x64-busybox/busybox (a static
# x86-64 busybox, already in the tree) with init.sh as /init, written by mkcpio.mjs.
# work/ and out/ are gitignored: nothing downloaded or built is committed.
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
VER=6.12.120
SHA=00cef364529fbbb19aa0b69b28292af615d60d395caff411c76c753e3292ac24
mkdir -p "$HERE/work/dl" "$HERE/out"
if [ "$1" != initramfs ]; then
  TAR="$HERE/work/dl/linux-$VER.tar.xz"
  [ -f "$TAR" ] || curl -sSfL -o "$TAR" "https://cdn.kernel.org/pub/linux/kernel/v6.x/linux-$VER.tar.xz"
  echo "$SHA  $TAR" | shasum -a 256 -c
  docker run --rm -v "$HERE/work:/work" -v "$HERE:/cfg:ro" -v "$HERE/out:/out" debian:bookworm-slim sh -c "
set -e
apt-get update -qq >/dev/null
apt-get install -y -qq gcc-x86-64-linux-gnu make flex bison bc libelf-dev xz-utils perl gcc libc6-dev >/dev/null
cd /work
[ -d linux-$VER ] || tar xJf dl/linux-$VER.tar.xz
cd linux-$VER
M='make ARCH=x86_64 CROSS_COMPILE=x86_64-linux-gnu- -j8'
\$M tinyconfig >/dev/null
./scripts/kconfig/merge_config.sh -m .config /cfg/kernel.config >/dev/null
\$M olddefconfig >/dev/null
\$M bzImage 2>&1 | tail -3
cp vmlinux arch/x86/boot/bzImage .config /out/
x86_64-linux-gnu-nm vmlinux | sort > /out/System.map
"
fi
node "$HERE/mkcpio.mjs" "$HERE/out/initramfs.cpio"
