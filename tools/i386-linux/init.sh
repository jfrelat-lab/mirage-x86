#!/bin/sh
# /init of MIRAGE's small Linux (tools/i386-linux): busybox's applets, the kernel's filesystems, the image's
# disk (the PC's first hard disk, its first partition: an OASIS image's layers) on /mnt, then a shell there.
# A PC with no hard disk (an image with no layers) mounts nothing: mounting an absent sda1 makes the kernel complain.
/bin/busybox --install -s
mount -t proc proc /proc
mount -t sysfs sysfs /sys
mount -t devtmpfs devtmpfs /dev 2>/dev/null
[ -b /dev/sda1 ] && mount -t vfat /dev/sda1 /mnt 2>/dev/null && cd /mnt
echo "MIRAGE Linux $(uname -r): busybox's shell; the image's files are in /mnt"
export HOME=/root PS1='\w # '
exec setsid cttyhack sh
