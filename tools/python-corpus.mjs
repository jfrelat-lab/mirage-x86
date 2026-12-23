// python-corpus.mjs — well-known PyPI packages, each with a small program (tools/python-corpus/cases.mjs), run by CPython
// 3.15.2 compiled by PRISM (tools/python-corpus/target.mjs), a process of MIRAGE-LINUX, and by the same version in Docker
// (python:3.15.2-alpine), and compared. Both run the same files: each package's pure Python, unpacked beside the case,
// byte-compiled as pip does (in Docker, so nothing of a package runs on this machine).
//
//   node tools/python-corpus.mjs --record [names]    Docker's answers -> tools/python-corpus/expected.json
//   node tools/python-corpus.mjs [names]             MIRAGE's, compared; the table -> docs/python-corpus.md
//   node tools/python-corpus.mjs --show name         MIRAGE's output and Docker's, side by side
//   node tools/python-corpus.mjs --table             the table alone, from the last answers
//
// Nothing is fetched here. $PYTHON_CORPUS holds site/<package>/ (a wheel's files as pip lays them, one directory a
// package) and python/, the tree laid at / (usr/local/bin/python3 and usr/local/lib/python3.15). Env: CORPUS_SECS (600).
import { spawnSync } from 'child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, cpSync, readdirSync } from 'fs';
import { homedir } from 'os';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { CASES } from './python-corpus/cases.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CORPUS = process.env.PYTHON_CORPUS || join(process.env.OASIS_CACHE || join(homedir(), '.cache', 'oasis'), 'python-corpus');
const EXPECTED = join(ROOT, 'tools/python-corpus/expected.json'), GOT = join(CORPUS, 'got.json'), TABLE = join(ROOT, 'docs/python-corpus.md');
const DOCKER = 'python:3.15.2-alpine', SITE = 'usr/local/lib/python3.15/site-packages', SECS = +(process.env.CORPUS_SECS || 600);
const args = process.argv.slice(2), record = args.includes('--record'), show = args.includes('--show'), table = args.includes('--table');
const names = args.filter((a) => !a.startsWith('--')), pick = names.length ? names : Object.keys(CASES);
for (const n of pick) if (!CASES[n]) { console.error(`python-corpus: no case "${n}"`); process.exit(2); }
const load = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {});
const save = (f, o) => writeFileSync(f, JSON.stringify(Object.fromEntries(Object.entries(o).sort()), null, 1) + '\n');
const norm = (c, s) => { for (const [re, to] of c.norm || []) s = s.replace(new RegExp(re, 'g'), to); return s.replace(/[ \t]+$/gm, '').replace(/\s+$/, ''); };
const command = (c) => c.args || ['main.py'];
const ENV = { PYTHONDONTWRITEBYTECODE: '1', LANG: 'C.UTF-8', COLUMNS: '80', PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/root' };

if (show) {
  const exp = load(EXPECTED), got = load(GOT);
  for (const n of pick) console.log(`==== ${n}: Docker (status ${exp[n]?.status})\n${exp[n]?.out}\n==== ${n}: MIRAGE (status ${got[n]?.status})\n${got[n]?.out}`);
  process.exit(0);
}

// A case's tree: app/ and its packages in site-packages, laid at / in MIRAGE, mounted in Docker.
function caseDir(n, fresh = false) {
  const c = CASES[n], root = join(CORPUS, 'cases', n, 'root'), app = join(root, 'app'), site = join(root, SITE);
  if (fresh) rmSync(root, { recursive: true, force: true });
  mkdirSync(app, { recursive: true });
  if (c.main) writeFileSync(join(app, 'main.py'), c.main.slice(1));
  for (const [f, s] of Object.entries(c.files || {})) writeFileSync(join(app, f), s.slice(1));
  if (!existsSync(site)) {
    for (const p of [n, ...c.deps]) {
      if (!existsSync(join(CORPUS, 'site', p))) throw new Error(`python-corpus: ${n}: no ${join(CORPUS, 'site', p)}`);
      cpSync(join(CORPUS, 'site', p), site, { recursive: true });
    }
    const r = docker(['-v', `${site}:/site`], ['python3', '-I', '-m', 'compileall', '-q', '--invalidation-mode', 'unchecked-hash', '-s', '/site', '-p', `/${SITE}`, '/site']);
    if (r.status !== 0) process.stderr.write(`python-corpus: ${n}: compileall: ${r.out.slice(-300)}\n`);
  }
  return root;
}
const version = (p) => { try { return readdirSync(join(CORPUS, 'site', p)).find((f) => f.endsWith('.dist-info')).slice(0, -10).split('-').pop(); } catch { return '?'; } };

function timed(cmd, a, opts = {}) {
  const t = Date.now(), r = spawnSync('perl', ['-e', 'my $n = shift; my $p = fork(); if (!$p) { setpgrp(0, 0); exec @ARGV; } $SIG{ALRM} = sub { kill "KILL", -$p; exit 142; }; alarm $n; waitpid($p, 0); exit($? >> 8 || ($? ? 1 : 0));', String(SECS), cmd, ...a],
    { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
  return { status: r.status ?? -1, out: (r.stdout || '') + (r.status ? (r.stderr || '') : ''), secs: (Date.now() - t) / 1000 };
}
function docker(mounts, cmd) {
  return timed('docker', ['run', '--rm', '--network', 'none', '--pull', 'never', ...mounts, ...Object.entries(ENV).flatMap(([k, v]) => ['-e', `${k}=${v}`]), DOCKER, ...cmd]);
}

if (record) {
  const exp = load(EXPECTED);
  for (const n of pick) {
    const root = caseDir(n, true), c = CASES[n];
    const r = docker(['-v', `${join(root, 'app')}:/app:ro`, '-v', `${join(root, SITE)}:/${SITE}:ro`, '-w', '/app'], ['python3', ...command(c)]);
    exp[n] = { status: r.status, out: norm(c, r.out), version: version(n) };
    console.log(`${n}: status ${r.status}, ${r.out.length} bytes`);
  }
  save(EXPECTED, exp);
  process.exit(0);
}

const exp = load(EXPECTED), got = load(GOT);
if (!table) for (const n of pick) {
  const c = CASES[n];
  if (!exp[n]) { console.error(`python-corpus: ${n}: nothing recorded (--record)`); continue; }
  const root = caseDir(n), man = join(CORPUS, 'cases', n, 'image.json');
  writeFileSync(man, JSON.stringify({ oasis: 1, world: 'linux', title: `python-corpus ${n}`, machine: { cpu: 'pentium4', mem: 256 },
    layers: [{ mkdir: ['/tmp', '/root'] }, { dir: join(CORPUS, 'python') }, { dir: root }], entry: { run: '/usr/local/bin/python3', args: command(c), cwd: '/app', env: ENV } }));
  // on the host's clock, as in a page: in Node MIRAGE's own counts emulated cycles, which a JavaScript process does not use
  const r = timed(process.execPath, [join(ROOT, 'tools/oasis.mjs'), 'run', man, '--terminal'], { env: { ...process.env, MIRAGE_LXWALLCLOCK: '1' } });
  got[n] = { status: r.status, out: norm(c, r.out), secs: r.secs };
  const same = got[n].status === exp[n].status && got[n].out === exp[n].out;
  console.log(`${n}: ${same ? 'same' : r.status === 142 ? 'timeout' : 'differs'} (${r.secs.toFixed(0)} s)`);
  save(GOT, got);
}

// The table: every case recorded, MIRAGE's last answer for it.
const cell = (s) => s.slice(0, 110).replace(/[|`]/g, ' ');
const rows = Object.keys(CASES).filter((n) => exp[n]).map((n) => {
  const e = exp[n], g = got[n];
  if (!g) return `| ${n} | ${e.version} | — not run | | |`;
  if (g.status === e.status && g.out === e.out) return `| ${n} | ${e.version} | ✅ same | ${g.secs.toFixed(0)} s | |`;
  const el = e.out.split('\n'), gl = g.out.split('\n'), i = el.findIndex((l, k) => l !== gl[k]);
  const last = gl.filter((l) => /^[\w.]*(Error|Exception)\b/.test(l)).pop();
  return `| ${n} | ${e.version} | ${g.status === 142 ? '⏱ timeout' : '❌ differs'} | ${g.secs.toFixed(0)} s | ${last ? `\`${cell(last)}\`` : i < 0 ? `status ${g.status}, Docker's ${e.status}` : `line ${i + 1}: \`${cell(gl[i] ?? '(none)')}\``} |`;
});
const same = rows.filter((r) => r.includes('✅')).length;
const notes = existsSync(TABLE) ? readFileSync(TABLE, 'utf8').split('<!-- notes -->')[1] : null;
writeFileSync(TABLE, `# PyPI packages on MIRAGE

The table is generated by \`node tools/python-corpus.mjs\`: each package's example (tools/python-corpus/cases.mjs) run by
CPython 3.15.2 compiled to JavaScript by PRISM, a process of MIRAGE-LINUX (from Node), and by Docker's
python:3.15.2-alpine, compared. The packages are pure Python in both. The time is the whole run in MIRAGE.
${same} of ${rows.length} the same.

| Package | Version | Result | Time | First difference or error |
|---|---|---|---|---|
${rows.join('\n')}

<!-- notes -->${notes ?? '\n'}`);
console.log(`python-corpus: ${same}/${rows.length} the same; ${TABLE}`);
