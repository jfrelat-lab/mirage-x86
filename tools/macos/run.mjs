// run.mjs — run an x86-64 macOS command-line program (Mach-O) on MIRAGE, headless: cpu64 with the HLE
// libSystem of src/macos over MIRAGE-LINUX. The program's directory is the guest's /w and its working
// directory; stdout and stderr are the host's; the exit status is the program's.
//
//   node tools/macos/run.mjs [--interp] [--trace] [--env=NAME=VALUE ...] program [args...]
import { readFileSync, readdirSync, statSync } from 'fs';
import { basename, dirname, join } from 'path';
import { runElf64 } from '../x64-elf/harness.mjs';
import { installMacOS } from '../../src/macos/darwin.js';

const opts = process.argv.slice(2).filter((a) => a.startsWith('--'));
const [prog, ...args] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!prog) { console.error('usage: node tools/macos/run.mjs [--interp] [--trace] [--env=NAME=VALUE] program [args...]'); process.exit(2); }
const dir = dirname(prog);
const files = new Map(readdirSync(dir).filter((f) => statSync(join(dir, f)).isFile() && statSync(join(dir, f)).size < 64 << 20).map((f) => [f, new Uint8Array(readFileSync(join(dir, f)))]));
const env = ['PATH=/usr/bin:/bin', 'HOME=/w', 'TZ=UTC', ...opts.filter((o) => o.startsWith('--env=')).map((o) => o.slice(6))];
export const macLoader = (lx, mc, k, o) => installMacOS(lx, mc, k, o).load;
const r = runElf64(new Uint8Array(readFileSync(prog)), ['./' + basename(prog), ...args], {
  env, files, engine: opts.includes('--interp') ? 'interp' : 'rec', loader: macLoader,
  onOutput: (fd, b) => (fd === 2 ? process.stderr : process.stdout).write(Buffer.from(b)),
});
if (r.fault) console.error(`mirage: fault: ${r.fault.what} at 0x${r.fault.rip.toString(16)} (${r.fault.code || ''})`);
if (r.unimplemented.size) console.error('mirage: not implemented: ' + [...r.unimplemented.keys()].join(' '));
if (opts.includes('--trace')) console.error(r.trace.join(' '));
process.exitCode = r.signal ? 128 + r.signal : r.status;
