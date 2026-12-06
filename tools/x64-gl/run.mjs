// run.mjs — a tools/x64-gl program on MIRAGE by hand: node tools/x64-gl/run.mjs [glxspin] [--i386] [args...]
// Prints its output, each frame's hash and the instructions it took; --shots=DIR writes the frames as PPM.
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { runGL } from './harness.mjs';

const DIR = dirname(fileURLToPath(import.meta.url));
const flags = process.argv.slice(2).filter((a) => a.startsWith('--')), rest = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const name = rest.shift() || 'glxspin', i386 = flags.includes('--i386');
const shots = (flags.find((f) => f.startsWith('--shots=')) || '').slice(8);
const bin = join(DIR, i386 ? 'bin32' : 'bin');
const ld = i386 ? join(bin, 'ld-musl-i386.so.1') : join(DIR, '..', 'x64-dyn', 'lib', 'ld-musl-x86_64.so.1');
if (!existsSync(join(bin, name)) || !existsSync(ld)) { console.error(`no ${join(bin, name)} or ${ld}: node tools/x64-gl/build.mjs`); process.exit(2); }
const files = new Map([[i386 ? '/lib/ld-musl-i386.so.1' : '/lib/ld-musl-x86_64.so.1', readFileSync(ld)], ['/w/' + name, readFileSync(join(bin, name))]]);
const r = await runGL(new Uint8Array(readFileSync(join(bin, name))), ['/w/' + name, ...rest], { files, keep: () => !!shots });
process.stdout.write(r.stdout); if (r.stderr) process.stderr.write(r.stderr);
console.log(`status ${r.status} signal ${r.signal} instructions ${r.instret}${r.fault ? ' fault ' + JSON.stringify(r.fault) : ''}`);
if (r.unimplemented && r.unimplemented.size) console.log('unimplemented', [...r.unimplemented]);
r.frames.forEach((f, i) => console.log(`swap ${i} ${f.w}x${f.h} ${f.hash}`));
if (shots) {
  mkdirSync(shots, { recursive: true });
  r.frames.forEach((f, i) => {
    const rgb = Buffer.alloc(f.w * f.h * 3);
    for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) { const s = (y * f.w + x) * 4, d = (y * f.w + x) * 3; rgb[d] = f.px[s]; rgb[d + 1] = f.px[s + 1]; rgb[d + 2] = f.px[s + 2]; }
    writeFileSync(join(shots, `${name}${i386 ? '-i386' : ''}-${String(i).padStart(2, '0')}.ppm`), Buffer.concat([Buffer.from(`P6\n${f.w} ${f.h}\n255\n`), rgb]));
  });
}
