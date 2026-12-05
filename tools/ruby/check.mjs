// check.mjs — the Ruby corpus (tools/ruby/scripts.mjs) on MIRAGE-LINUX: CRuby 3.4 from Docker Hub's i386/ruby:3.4-alpine
// (oasis/images/linux/docker-ruby-3.4-alpine.json) on the i386 CPU and src/linux.js, against the same image in
// Docker on the host (linux/386): what each script printed (stderr too where it asks), its status, the files it
// left in its directory.
//
//   node tools/ruby/check.mjs [name...]       against tools/ruby/expected.json; -j N runs N at once (one process
//                                             each: one machine per process), -v prints what differs in full
//   node tools/ruby/check.mjs --record [name...]  Docker's answers -> tools/ruby/expected.json
//                                             (docker run --platform linux/386 <the image's digest>)
//
// The image is OASIS's cache (node tools/oasis.mjs pull linux/docker-ruby-3.4-alpine): without it the check says
// so and passes. The .gem files are rubygems.org's, pinned by sha256, fetched once into ~/.cache/oasis/gems.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, lstatSync, readlinkSync, rmSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir, homedir } from 'os';
import { createHash } from 'crypto';
import { spawn, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { scripts, GEMS } from './scripts.mjs';

const HERE = dirname(fileURLToPath(import.meta.url)), EXPECTED = join(HERE, 'expected.json');
const GEMDIR = join(process.env.OASIS_CACHE || join(homedir(), '.cache', 'oasis'), 'gems');
const argv = process.argv.slice(2);
const opt = (f) => { const i = argv.indexOf(f); return i < 0 ? null : argv.splice(i, 2)[1]; };
const flag = (f) => { const i = argv.indexOf(f); if (i >= 0) argv.splice(i, 1); return i >= 0; };

async function gem(name) {
  const p = join(GEMDIR, name);
  if (!existsSync(p)) {
    mkdirSync(GEMDIR, { recursive: true });
    const r = await fetch('https://rubygems.org/downloads/' + name); if (!r.ok) throw new Error(`${name}: ${r.status}`);
    writeFileSync(p, new Uint8Array(await r.arrayBuffer()));
  }
  const b = readFileSync(p);
  if (createHash('sha256').update(b).digest('hex') !== GEMS[name]) throw new Error(`${name}: not the pinned gem`);
  return b;
}
const filesOf = async (s) => { const f = { ...s.files }; for (const g of s.gems || []) f[g] = await gem(g); return f; };
const argvOf = (s) => s.argv || ['ruby', Object.keys(s.files)[0], ...(s.args || [])];
// A file over 4 KB (the .gem files, an installed gem's archive) is compared by its sha256, and kept so in expected.json.
const big = (files) => Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.length > 4096 ? `sha256:${createHash('sha256').update(Buffer.from(v, 'latin1')).digest('hex')} ${v.length}` : v]));
const view = (s, r) => JSON.stringify({ out: r.out, status: r.status, err: s.stderr ? r.err : undefined, files: big(r.files) }, null, 1);

if (flag('--one')) {                                   // one script, in this process alone (the parent compares)
  const { runRuby } = await import('./mirage.mjs');
  const s = scripts[argv[0]];
  const r = await runRuby(argvOf(s), { files: await filesOf(s), stdin: s.stdin || '' });
  process.stdout.write(JSON.stringify(r), () => process.exit(0));   // a pipe is written asynchronously: exit once it is
  await new Promise(() => {});
}

const tree = (dir, at = '') => {
  const out = {};
  for (const f of readdirSync(dir).sort()) {
    const p = join(dir, f), st = lstatSync(p);
    if (st.isSymbolicLink()) out[at + f] = '-> ' + readlinkSync(p);
    else if (st.isDirectory()) Object.assign(out, { [at + f + '/']: '' }, tree(p, at + f + '/'));
    else out[at + f] = readFileSync(p, 'latin1');
  }
  return out;
};
const RECORD = flag('--record'), jobs = Number(opt('-j')) || 1, verbose = flag('-v');
const names = argv.length ? argv.slice() : Object.keys(scripts);
if (RECORD) {
  const { dockerRef, ENV } = await import('./mirage.mjs');
  const expected = existsSync(EXPECTED) ? JSON.parse(readFileSync(EXPECTED, 'utf8')) : {};
  for (const name of names) {
    const s = scripts[name], w = mkdtempSync(join(tmpdir(), 'mirage-ruby-'));
    // Docker runs linux/386 under QEMU's user mode here (OrbStack, arm64), where a fork of Ruby (threaded: its timer
    // thread) now and then never returns: a run that takes over two minutes is stopped and made again, its files anew.
    let x;
    for (let k = 0; k < 6; k++) {
      rmSync(w, { recursive: true, force: true }); mkdirSync(w);
      for (const [f, c] of Object.entries(await filesOf(s))) { mkdirSync(dirname(join(w, f)), { recursive: true }); writeFileSync(join(w, f), c); }
      const id = `mirage-ruby-${process.pid}-${k}`;
      x = spawnSync('docker', ['run', '--rm', '-i', '--name', id, '--platform', 'linux/386', '-v', `${w}:/w`, '-w', '/w', ...ENV().flatMap((e) => ['-e', e]), dockerRef(), ...argvOf(s)],
        { input: Buffer.from(s.stdin || '', 'utf8'), encoding: 'latin1', timeout: 120000 });
      if (!x.error) break;
      spawnSync('docker', ['kill', id]); console.log(`${name}: stuck in Docker (QEMU), again`);
    }
    const r = { out: x.stdout, status: x.status ?? 128, ...(s.stderr ? { err: x.stderr } : {}), files: big(tree(w)) };
    rmSync(w, { recursive: true, force: true });
    expected[name] = r;
    console.log(`${name}: status ${r.status}, ${r.out.length} bytes${!s.stderr && x.stderr ? ', stderr: ' + x.stderr.trim().slice(0, 300) : ''}`);
  }
  writeFileSync(EXPECTED, JSON.stringify(Object.fromEntries(Object.keys(scripts).filter((n) => expected[n]).map((n) => [n, expected[n]])), null, 1) + '\n');
  process.exit(0);
}

const { cached } = await import('./mirage.mjs');
if (!cached()) { console.log('ruby: the image is not in the cache (node tools/oasis.mjs pull linux/docker-ruby-3.4-alpine): skipped'); process.exit(0); }
const expected = JSON.parse(readFileSync(EXPECTED, 'utf8'));
let same = 0, diff = 0, fail = 0, instr = 0;
const one = (name) => new Promise((ok) => {
  const p = spawn(process.execPath, [fileURLToPath(import.meta.url), '--one', name], { stdio: ['ignore', 'pipe', 'inherit'] });
  let o = ''; p.stdout.on('data', (d) => { o += d; });
  p.on('close', () => { try { ok(JSON.parse(o)); } catch { ok(null); } });   // close: all of stdout read
});
const queue = names.slice();
await Promise.all(Array.from({ length: jobs }, async () => {
  for (let name; (name = queue.shift());) {
    const s = scripts[name], e = expected[name];
    if (!s || !e) { console.log(`${name}: ${s ? 'no expectation (--record)' : 'no such script'}`); fail++; continue; }
    const r = await one(name);
    if (!r) { console.log(`${name}: FAILED (the machine stopped)`); fail++; continue; }
    instr += r.instr;
    const tag = `(${(r.instr / 1e6).toFixed(0)} M instructions, ${r.secs.toFixed(1)} s)`;
    if (view(s, r) === view(s, e)) { same++; console.log(`${name}: same ${tag}`); continue; }
    diff++;
    const a = view(s, r).split('\n'), b = view(s, e).split('\n'), i = a.findIndex((l, j) => l !== b[j]);
    console.log(`${name}: DIFFERENT ${tag}\n  mirage: ${a[i]}\n  docker: ${b[i]}${r.status === -1 ? '\n  (still running at the limit)' : ''}${!s.stderr && r.err ? '\n  stderr: ' + r.err.slice(0, 600) : ''}`);
    if (verbose) console.log(`--- mirage:\n${view(s, r)}\n--- docker:\n${view(s, e)}`);
  }
}));
console.log(`ruby: ${same} same, ${diff} different, ${fail} failed (${(instr / 1e9).toFixed(1)} G instructions)`);
process.exitCode = diff || fail ? 1 : 0;
