#!/bin/sh
# /init of tools/x64-linux's initramfs: mount what busybox's tools read, say so, start a shell.
mount -t proc proc /proc
mount -t sysfs sysfs /sys
echo "MIRAGE-INIT: $(uname -s -r -m)"
exec sh
