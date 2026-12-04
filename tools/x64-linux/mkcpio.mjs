// mkcpio.mjs — the initramfs for tools/test-x64-linux.mjs: a newc cpio archive holding the static
// x86-64 busybox from tools/x64-busybox, its applet links, init.sh as /init and /dev/console.
//
//   node tools/x64-linux/mkcpio.mjs out.cpio

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const busybox = readFileSync(join(HERE, '../x64-busybox/busybox'));
const init = readFileSync(join(HERE, 'init.sh'));

const S_IFDIR = 0o040000, S_IFREG = 0o100000, S_IFLNK = 0o120000, S_IFCHR = 0o020000;
const entries = [
  ['dev', S_IFDIR | 0o755], ['proc', S_IFDIR | 0o755], ['sys', S_IFDIR | 0o755], ['tmp', S_IFDIR | 0o1777],
  ['bin', S_IFDIR | 0o755], ['sbin', S_IFDIR | 0o755], ['root', S_IFDIR | 0o700], ['etc', S_IFDIR | 0o755],
  ['dev/console', S_IFCHR | 0o600, null, [5, 1]],
  ['bin/busybox', S_IFREG | 0o755, busybox],
  ['init', S_IFREG | 0o755, init],
];
for (const a of ['sh', 'ls', 'cat', 'echo', 'mount', 'uname', 'ps', 'mkdir', 'dmesg', 'poweroff', 'sleep', 'wc', 'sha256sum', 'seq', 'grep', 'head']) {
  entries.push([`bin/${a}`, S_IFLNK | 0o777, Buffer.from('busybox')]);
}

const parts = [];
let ino = 1;
const hex = (v) => v.toString(16).padStart(8, '0');
const pad4 = (n) => (4 - (n % 4)) % 4;
function put(name, mode, data, dev) {
  const nm = Buffer.from(name + '\0');
  const body = data || Buffer.alloc(0);
  const hdr = '070701' + [ino++, mode, 0, 0, 1, 0, body.length, 0, 0, dev ? dev[0] : 0, dev ? dev[1] : 0, nm.length, 0].map(hex).join('');
  parts.push(Buffer.from(hdr), nm, Buffer.alloc(pad4(110 + nm.length)), body, Buffer.alloc(pad4(body.length)));
}
for (const [name, mode, data, dev] of entries) put(name, mode, data, dev);
put('TRAILER!!!', 0, null, null);
writeFileSync(process.argv[2], Buffer.concat(parts));
