#!/bin/sh
# build.sh — MIRAGE's own small 32-bit Linux for the PC world's images: one bzImage, Linux 6.12 with busybox
# built in as its initramfs (kernel.config, init.sh, initramfs.list).
#
#   sh tools/i386-linux/build.sh       # writes tools/i386-linux/out/bzImage and its .config
#
# Linux's source is tools/x64-linux's (linux-6.12.120.tar.xz from kernel.org, its sha256 checked), busybox
# 1.36.1's from busybox.net (sha256 checked); both are compiled in debian:bookworm-slim by Debian's
# gcc-i686-linux-gnu, busybox static. work/ and out/ are gitignored: nothing downloaded or built is committed.
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
VER=6.12.120
SHA=00cef364529fbbb19aa0b69b28292af615d60d395caff411c76c753e3292ac24
BB=1.36.1
BBSHA=b8cc24c9574d809e7279c3be349795c5d5ceb6fdf19ca709f80cde50e47de314
mkdir -p "$HERE/work/dl" "$HERE/out"
TAR="$HERE/work/dl/linux-$VER.tar.xz"
X64="$HERE/../x64-linux/work/dl/linux-$VER.tar.xz"
[ -f "$TAR" ] || { [ -f "$X64" ] && cp "$X64" "$TAR"; } || true
[ -f "$TAR" ] || curl -sSfL -o "$TAR" "https://cdn.kernel.org/pub/linux/kernel/v6.x/linux-$VER.tar.xz"
echo "$SHA  $TAR" | shasum -a 256 -c
BBTAR="$HERE/work/dl/busybox-$BB.tar.bz2"
[ -f "$BBTAR" ] || curl -sSfL -o "$BBTAR" "https://busybox.net/downloads/busybox-$BB.tar.bz2"
echo "$BBSHA  $BBTAR" | shasum -a 256 -c
docker run --rm -v "$HERE/work:/work" -v "$HERE:/cfg:ro" -v "$HERE/out:/out" debian:bookworm-slim sh -c "
set -e
apt-get update -qq >/dev/null
apt-get install -y -qq gcc-i686-linux-gnu make flex bison bc libelf-dev xz-utils bzip2 perl gcc libc6-dev cpio >/dev/null
cd /work
[ -d busybox-$BB ] || tar xjf dl/busybox-$BB.tar.bz2
cd busybox-$BB
B='make CROSS_COMPILE=i686-linux-gnu- -j8'
[ -f .config ] || \$B defconfig >/dev/null
sed -i 's/^# CONFIG_STATIC is not set/CONFIG_STATIC=y/; s/^CONFIG_TC=y/# CONFIG_TC is not set/' .config
\$B oldconfig </dev/null >/dev/null 2>&1 || true
\$B busybox 2>&1 | tail -2
cp /cfg/initramfs.list /work/initramfs.list
cd /work
[ -d linux-$VER ] || tar xJf dl/linux-$VER.tar.xz
cd linux-$VER
M='make ARCH=i386 CROSS_COMPILE=i686-linux-gnu- -j8'
\$M tinyconfig >/dev/null
./scripts/kconfig/merge_config.sh -m .config /cfg/kernel.config >/dev/null
\$M olddefconfig >/dev/null
# The whole log kept, its end shown: through a pipe, a failed build went on and copied the bzImage before.
\$M bzImage >/work/kernel.log 2>&1 || { tail -40 /work/kernel.log; exit 1; }
tail -3 /work/kernel.log
cp arch/x86/boot/bzImage .config /out/
"
ls -l "$HERE/out/bzImage"
