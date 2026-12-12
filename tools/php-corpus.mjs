// php-corpus.mjs — well-known Composer packages, each with a small program (tools/php-corpus/cases.mjs), run
// by PHP 8.6 in MIRAGE (the hub's linux/php-8.6: Docker Hub's i386/php, its binary on MIRAGE-LINUX) and by
// the same image in Docker, and compared. Composer installs each case once, in Docker (MIRAGE-LINUX has no
// network yet), into the cache; the case's directory is laid at /app over linux/php-8.6 (an image `from` it).
//
//   node tools/php-corpus.mjs --record [names]    Docker's answers -> tools/php-corpus/expected.json
//   node tools/php-corpus.mjs [names]             MIRAGE's, compared; the table -> docs/php-corpus.md
//   node tools/php-corpus.mjs --show name         MIRAGE's output and Docker's, side by side
//
// Needs Docker (linux/386), the hub (OASIS_IMAGES) and the cache's composer.phar (getcomposer.org's, its
// SHA-256 checked when fetched). Env: CORPUS_SECS (600), OASIS_CACHE.
import { spawnSync } from 'child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'fs';
import { homedir, tmpdir } from 'os';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { CASES } from './php-corpus/cases.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(process.env.OASIS_CACHE || join(homedir(), '.cache', 'oasis'), 'php-corpus');
const PHAR = join(CACHE, 'bin', 'composer.phar');
const EXPECTED = join(ROOT, 'tools/php-corpus/expected.json'), GOT = join(tmpdir(), 'mirage-php-corpus.json'), TABLE = join(ROOT, 'docs/php-corpus.md');
const IMAGE = JSON.parse(readFileSync(join(process.env.OASIS_IMAGES || join(ROOT, '..', 'oasis-images'), 'oasis/images/linux/php-8.6.json'), 'utf8'));
const DOCKER = IMAGE.layers.find((l) => l.docker).docker, SECS = +(process.env.CORPUS_SECS || 600);
const args = process.argv.slice(2), record = args.includes('--record'), show = args.includes('--show');
const names = args.filter((a) => !a.startsWith('--')), pick = names.length ? names : Object.keys(CASES);
for (const n of pick) if (!CASES[n]) { console.error(`php-corpus: no case "${n}"`); process.exit(2); }
const load = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {});
const save = (f, o) => writeFileSync(f, JSON.stringify(Object.fromEntries(Object.entries(o).sort()), null, 1) + '\n');
const norm = (c, s) => { for (const [re, to] of c.norm || []) s = s.replace(new RegExp(re, 'g'), to); return s.replace(/[ \t]+$/gm, '').replace(/\s+$/, ''); };
const command = (c) => c.run || ['main.php'];

if (show) {
  const exp = load(EXPECTED), got = load(GOT);
  for (const n of pick) console.log(`==== ${n}: Docker (status ${exp[n]?.status})\n${exp[n]?.out}\n==== ${n}: MIRAGE (status ${got[n]?.status})\n${got[n]?.out}`);
  process.exit(0);
}

// A case's directory: <cache>/cases/<name>/root/app, its program and Composer's vendor/ (installed once).
function caseDir(n) {
  const c = CASES[n], app = join(CACHE, 'cases', n, 'root', 'app');
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, 'main.php'), c.main || '<?php\n');
  for (const [f, s] of Object.entries(c.files || {})) { mkdirSync(dirname(join(app, f)), { recursive: true }); writeFileSync(join(app, f), s); }
  if (!existsSync(join(app, 'vendor', 'autoload.php'))) {
    if (!existsSync(PHAR)) throw new Error(`php-corpus: no ${PHAR} (getcomposer.org/download/latest-stable/composer.phar)`);
    process.stderr.write(`php-corpus: composer require ${c.deps.join(' ')}\n`);
    mkdirSync(join(CACHE, 'composer-cache'), { recursive: true });
    const r = spawnSync('docker', ['run', '--rm', '--platform', 'linux/386', '-v', `${app}:/app`, '-v', `${PHAR}:/usr/local/bin/composer.phar:ro`, '-v', `${join(CACHE, 'composer-cache')}:/cache`,
      '-e', 'COMPOSER_CACHE_DIR=/cache', '-e', 'COMPOSER_ALLOW_SUPERUSER=1', '-w', '/app', DOCKER, 'php', '/usr/local/bin/composer.phar', 'require', '--no-interaction', '--no-progress', '--prefer-dist', ...(c.mbstring ? ['--ignore-platform-req=ext-mbstring', 'symfony/polyfill-mbstring:^1'] : []), ...c.deps], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    if (r.status !== 0) throw new Error(`php-corpus: ${n}: composer failed: ${(r.stderr || '').trim().split('\n').slice(-3).join(' / ')}`);
  }
  return app;
}
// The versions Composer chose for the packages a case names (its composer.lock).
const versions = (n, app) => { try { return JSON.parse(readFileSync(join(app, 'composer.lock'), 'utf8')).packages.filter((p) => CASES[n].deps.some((d) => d.split(':')[0] === p.name)).map((p) => `${p.name}@${p.version.replace(/^v/, '')}`).join(' '); } catch { return ''; } };

function timed(cmd, a, opts = {}) {
  const t = Date.now(), r = spawnSync('perl', ['-e', 'alarm shift; exec @ARGV', String(SECS), cmd, ...a], { encoding: 'utf8', maxBuffer: 64 << 20, ...opts });
  return { status: r.status ?? -1, out: (r.stdout || '') + (r.status ? (r.stderr || '') : ''), secs: (Date.now() - t) / 1000 };
}

if (record) {
  const exp = load(EXPECTED);
  for (const n of pick) {
    const c = CASES[n];
    let app; try { app = caseDir(n); } catch (e) { console.log(`${n}: ${e.message}`); continue; }
    const r = timed('docker', ['run', '--rm', '--platform', 'linux/386', '-v', `${app}:/app`, '-w', '/app', DOCKER, 'php', ...(c.args || []), ...command(c)]);
    exp[n] = { status: r.status, out: norm(c, r.out), versions: versions(n, app) };
    console.log(`${n}: status ${r.status}, ${r.out.length} bytes`);
  }
  save(EXPECTED, exp);
  process.exit(0);
}

const exp = load(EXPECTED), got = load(GOT);
for (const n of pick) {
  const c = CASES[n];
  if (!exp[n]) { console.error(`php-corpus: ${n}: nothing recorded (--record)`); continue; }
  caseDir(n);
  const man = join(CACHE, 'cases', n, 'image.json');
  writeFileSync(man, JSON.stringify({ oasis: 1, world: 'linux', title: `php-corpus ${n}`, from: 'linux/php-8.6', machine: IMAGE.machine,
    layers: [{ dir: join(CACHE, 'cases', n, 'root') }], entry: { run: '/usr/local/bin/php', args: [...(c.args || []), ...command(c)], cwd: '/app' } }));
  const r = timed(process.execPath, [join(ROOT, 'tools/oasis.mjs'), 'run', man, '--terminal'], { stdio: ['ignore', 'pipe', 'pipe'] });
  got[n] = { status: r.status, out: norm(c, r.out), secs: r.secs };
  const same = got[n].status === exp[n].status && got[n].out === exp[n].out;
  console.log(`${n}: ${same ? 'same' : r.status === 142 || r.status === -1 ? 'timeout' : 'differs'} (${r.secs.toFixed(0)} s)`);
  save(GOT, got);
}

// The table: every case recorded, MIRAGE's last answer for it.
const rows = Object.keys(CASES).filter((n) => exp[n]).map((n) => {
  const e = exp[n], g = got[n];
  if (!g) return `| ${n} | ${e.versions} | — not run | | |`;
  if (g.status === e.status && g.out === e.out) return `| ${n} | ${e.versions} | ✅ same | ${g.secs.toFixed(0)} s | |`;
  const el = e.out.split('\n'), gl = g.out.split('\n'), i = el.findIndex((l, k) => l !== gl[k]);
  const diff = i < 0 ? `status ${g.status}, Docker's ${e.status}` : `line ${i + 1}: \`${(gl[i] ?? '(none)').slice(0, 70).replace(/[|`]/g, ' ')}\``;
  return `| ${n} | ${e.versions} | ${g.status === 142 ? '⏱ timeout' : '❌ differs'} | ${g.secs.toFixed(0)} s | ${diff} |`;
});
const all = rows.length, same = rows.filter((r) => r.includes('✅')).length;
writeFileSync(TABLE, `# Composer packages on MIRAGE

Generated by \`node tools/php-corpus.mjs\`: each package installed by Composer and its example
(tools/php-corpus/cases.mjs) run by PHP ${IMAGE.title.match(/\d+\.\d+(\.\d+)?/)?.[0] || ''} in MIRAGE (the hub's linux/php-8.6, Docker Hub's i386/php
binary on MIRAGE-LINUX, from Node) and by the same image in Docker, compared. The time is the whole run in
MIRAGE: the image's tree laid and PHP's run. ${same} of ${all} the same.

| Package | Versions | Result | Time | First difference or error |
|---|---|---|---|---|
${rows.join('\n')}
`);
console.log(`php-corpus: ${same}/${all} the same; ${TABLE}`);
