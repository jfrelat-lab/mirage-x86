#!/bin/sh
# build.sh — rebuild tools/x64-busybox/busybox (static x86-64, musl) in the mirage-oracle-x64 image
# (tools/x64-elf/Dockerfile). Downloads busybox 1.36.1's source tarball and three Alpine packages
# (make, perl, linux-headers). Writes busybox and busybox.config here.
#   sh tools/x64-busybox/build.sh
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
TMP=$(mktemp -d)
curl -sSfL -o "$TMP/busybox-1.36.1.tar.bz2" https://busybox.net/downloads/busybox-1.36.1.tar.bz2
echo "b8cc24c9574d809e7279c3be349795c5d5ceb6fdf19ca709f80cde50e47de314  $TMP/busybox-1.36.1.tar.bz2" | shasum -a 256 -c
docker run --rm --platform linux/amd64 -v "$TMP:/src:ro" -v "$HERE:/out" mirage-oracle-x64 sh -c '
set -e
apk add --no-cache make perl linux-headers >/dev/null
mkdir -p /b && cd /b && tar xjf /src/busybox-1.36.1.tar.bz2 && cd busybox-1.36.1
make defconfig >/dev/null
sed -i -e "s/^# CONFIG_STATIC is not set/CONFIG_STATIC=y/" -e "s/^CONFIG_TC=y/# CONFIG_TC is not set/" .config
make oldconfig </dev/null >/dev/null 2>&1 || true
make -j8 >/dev/null 2>&1
cp busybox /out/busybox && cp .config /out/busybox.config'
rm -rf "$TMP"
