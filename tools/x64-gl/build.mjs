// build.mjs — tools/x64-gl's programs and references, in Docker (local only; the gate needs none of it):
//
//   node tools/x64-gl/build.mjs            the programs: bin/ for x86-64 (musl, Alpine; committed, run with
//                                          tools/x64-dyn/lib's ld.so) and bin32/ for i386 (Alpine's x86, its ld.so
//                                          copied beside; gitignored); bin/dropper32, static i386 (src/dropper.c)
//   node tools/x64-gl/build.mjs --oracle   Mesa's frames (llvmpipe under Xvfb, Debian bookworm) of the same source
//                                          built against glibc (glibc/): oracle/<prog>[-glsl]/frameNN.ppm and its stdout (gitignored)
//   node tools/x64-gl/build.mjs --root     root/: xzcat, bash, dd, mktemp, chmod and their libraries from Debian
//                                          bookworm, for the 64-bit intros' droppers (run.mjs --run; gitignored)
//   node tools/x64-gl/build.mjs --layout  the Xlib structures' offsets on both widths (src/xlayout.c), as
//                                          src/hle/x11-64.js has them
import { execFileSync } from 'child_process';
import { mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const DIR = dirname(fileURLToPath(import.meta.url));
export const PROGRAMS = ['glxspin', 'xstripes'];
const docker = (args, opts = {}) => execFileSync('docker', args, { stdio: 'inherit', timeout: 900000, ...opts });
const flag = (f) => process.argv.includes(f);

if (flag('--root')) {
  // root/: what the 64-bit intros' droppers call besides tools/x64-glibc/root's coreutils -- xzcat (vondehi's
  // /usr/bin/xzcat, the scripts' xzcat), bash, dd, mktemp, chmod -- with the libraries they need (gitignored).
  docker(['build', '--platform', 'linux/amd64', '-q', '-t', 'mirage-x64-gl-debian', join(DIR, 'debian')]);
  const bins = '/usr/bin/xz /usr/bin/bash /usr/bin/dd /usr/bin/mktemp /usr/bin/chmod';
  // City At Night's payload: C++ and OpenMP.
  const libs = '/usr/lib/x86_64-linux-gnu/libstdc++.so.6 /usr/lib/x86_64-linux-gnu/libgomp.so.1';
  docker(['run', '--rm', '--platform', 'linux/amd64', '-v', `${DIR}:/t`, 'mirage-x64-gl-debian', 'sh', '-c',
    `set -e; rm -rf /t/root; mkdir -p /t/root; for l in ${libs}; do cp --parents -L $l /t/root; done; for b in ${bins}; do cp --parents -L $b /t/root; ` +
    `ldd $b | awk '/=> \\//{print $3}' | grep -v /libc.so | while read l; do cp --parents -L $l /t/root; done; done; ` +
    'ln -s xz /t/root/usr/bin/xzcat; ls -R /t/root | head -40']);
} else if (flag('--layout')) {
  docker(['build', '--platform', 'linux/amd64', '-q', '-t', 'mirage-x64-gl-debian', join(DIR, 'debian')]);
  docker(['run', '--rm', '--platform', 'linux/amd64', '-v', `${DIR}:/t`, '-w', '/t', 'mirage-x64-gl-debian', 'sh', '-c',
    'gcc -o /tmp/l64 src/xlayout.c && gcc -m32 -o /tmp/l32 src/xlayout.c && /tmp/l64 > /tmp/a && /tmp/l32 > /tmp/b && echo "field x86-64 i386" && paste -d" " /tmp/a /tmp/b | awk \'{ print $1, $2, $NF }\'']);
} else if (flag('--oracle')) {
  docker(['build', '--platform', 'linux/amd64', '-q', '-t', 'mirage-x64-gl-debian', join(DIR, 'debian')]);
  // glxspin (xstripes waits for a key on a real server once its one Expose is answered); its glibc build kept in
  // glibc/ for tools/test-x64-gl.mjs, run there on tools/x64-glibc/root's ld.so and libc.
  const runs = [['glxspin', ''], ['glxspin', 'glsl']];
  const sh = ['set -e', 'mkdir -p glibc', 'gcc -O2 -s -o glibc/glxspin src/glxspin.c -lX11 -lGL', ...runs.map(([p, a]) => {
    const out = `oracle/${p}${a ? '-' + a : ''}`;
    return `mkdir -p ${out} && LIBGL_ALWAYS_SOFTWARE=1 xvfb-run -a -s "-screen 0 640x480x24" glibc/${p} ${out} ${a} > ${out}/stdout.txt`;
  })].join('; ');
  docker(['run', '--rm', '--platform', 'linux/amd64', '-v', `${DIR}:/t`, '-w', '/t', 'mirage-x64-gl-debian', 'sh', '-c', sh]);
  console.log('oracle:', runs.map(([p, a]) => `oracle/${p}${a ? '-' + a : ''}`).join(' '));
} else {
  mkdirSync(join(DIR, 'bin'), { recursive: true }); mkdirSync(join(DIR, 'bin32'), { recursive: true });
  const build = (out) => PROGRAMS.map((p) => `gcc -O2 -s -o ${out}/${p} src/${p}.c -lX11 -lGL`).join(' && ');
  docker(['build', '--platform', 'linux/amd64', '-q', '-t', 'mirage-x64-gl-alpine', join(DIR, 'alpine')]);
  docker(['run', '--rm', '--platform', 'linux/amd64', '-v', `${DIR}:/t`, '-w', '/t', 'mirage-x64-gl-alpine', 'sh', '-c', build('bin')]);
  docker(['build', '--platform', 'linux/386', '-q', '-t', 'mirage-x64-gl-alpine386', join(DIR, 'alpine')]);
  // dropper32: an i386 program (static) that runs x86-64 ones as the intros' packers do; committed in bin/.
  docker(['run', '--rm', '--platform', 'linux/386', '-v', `${DIR}:/t`, '-w', '/t', 'mirage-x64-gl-alpine386', 'sh', '-c',
    `${build('bin32')} && cp /lib/ld-musl-i386.so.1 bin32/ && gcc -O2 -s -static -o bin/dropper32 src/dropper.c`]);
  console.log('built', PROGRAMS.join(' '), 'in bin/ and bin32/, dropper32 in bin/');
}
