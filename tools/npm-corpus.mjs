// npm-corpus.mjs — well-known npm packages, each with a small example (tools/npm-corpus/cases.mjs), installed
// and run in OASIS Live (headless Chrome: npm and node in MIRAGE, as a visitor runs them) and compared with
// what the host's Node and npm print. Needs OASIS's server (jfrelat-lab/oasis: node tools/oasis.mjs serve, OASIS_PORT=8763) and
// npm's registry; the browser's cache keeps the tarballs between runs.
//
//   node tools/npm-corpus.mjs --record [names]    the host's answers -> tools/npm-corpus/expected.json
//   node tools/npm-corpus.mjs [names]             MIRAGE's, compared; the table -> docs/npm-corpus.md
//   node tools/npm-corpus.mjs --show name         MIRAGE's output and the host's, side by side
//
// Each side runs `npm install`, then the case's command with its output to a file, given back in base64
// (the terminal wraps and expands what it shows). Env: MIRAGE_URL (http://localhost:8763), CORPUS_SECS (300),
// CORPUS_GOT (where MIRAGE's answers are kept; tmpdir/mirage-npm-corpus.json), CORPUS_PROFILE (Chrome's profile).
import { spawn, execSync } from 'child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { CASES } from './npm-corpus/cases.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXPECTED = join(ROOT, 'tools/npm-corpus/expected.json'), GOT = process.env.CORPUS_GOT || join(tmpdir(), 'mirage-npm-corpus.json'), TABLE = join(ROOT, 'docs/npm-corpus.md');
const args = process.argv.slice(2), record = args.includes('--record'), show = args.includes('--show');
const names = args.filter((a) => !a.startsWith('--'));
const pick = names.length ? names : Object.keys(CASES);
for (const n of pick) if (!CASES[n]) { console.error(`npm-corpus: no case "${n}"`); process.exit(2); }
const load = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {});
const save = (f, o) => writeFileSync(f, JSON.stringify(Object.fromEntries(Object.entries(o).sort()), null, 1) + '\n');

const pkgOf = (name, c) => JSON.stringify({ name: 'corpus-' + name.replace(/[^a-z0-9-]/g, ''), version: '1.0.0', private: true, dependencies: c.deps, ...c.pkg }, null, 2);   // pkg: more of package.json (overrides)
const norm = (c, s) => { for (const [re, to] of c.norm || []) s = s.replace(new RegExp(re, 'g'), to); return s.replace(/[ \t]+$/gm, ''); };
const command = (c) => c.run || 'node main.js';

if (show) {
  const exp = load(EXPECTED), got = load(GOT);
  for (const n of pick) console.log(`==== ${n}: host (status ${exp[n]?.status})\n${exp[n]?.out}\n==== ${n}: MIRAGE (status ${got[n]?.status})\n${got[n]?.out}`);
  process.exit(0);
}

// ---- the host: npm and node in a directory of their own ------------------------------------------------
if (record) {
  const exp = load(EXPECTED);
  for (const n of pick) {
    const c = CASES[n], dir = realpathSync(mkdtempSync(join(tmpdir(), 'corpus-')));
    try {
      writeFileSync(join(dir, 'package.json'), pkgOf(n, c));
      for (const [f, src] of Object.entries(c.files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), src); }
      execSync('npm install --no-audit --no-fund --loglevel=error', { cwd: dir, stdio: 'ignore' });
      let out, status = 0;
      try { out = execSync(`(${command(c)}) 2>&1`, { cwd: dir, encoding: 'utf8', shell: '/bin/sh', env: { ...process.env, NO_COLOR: undefined, FORCE_COLOR: undefined } }); }
      catch (e) { out = e.stdout || ''; status = e.status ?? 1; }
      exp[n] = { status, out: norm(c, out.split(dir).join('/w')) };
      console.log(`${n}: status ${status}, ${exp[n].out.split('\n').length} lines`);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  save(EXPECTED, exp);
  process.exit(0);
}

// ---- MIRAGE: OASIS Live in headless Chrome --------------------------------------------------------------
const URL_ = process.env.MIRAGE_URL || 'http://localhost:8763', SECS = +process.env.CORPUS_SECS || 300;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', PORT = 9300 + Math.floor(Math.random() * 600);
const profile = process.env.CORPUS_PROFILE || join(tmpdir(), 'mirage-npm-corpus-chrome');   // kept: npm's tarballs in its cache
for (const f of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) rmSync(join(profile, f), { force: true });
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => chrome.kill('SIGKILL'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target; for (let i = 0; i < 100 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* not yet */ } }
if (!target) { console.error('npm-corpus: Chrome did not start'); process.exit(1); }
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', (e) => { const x = JSON.parse(e.data); if (x.id && pending.has(x.id)) { pending.get(x.id)(x); pending.delete(x.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.result?.value; };
await send('Page.enable'); await send('Runtime.enable');

const exp = load(EXPECTED), got = load(GOT);
for (const n of pick) {
  const c = CASES[n], t0 = Date.now();
  const files = { 'package.json': pkgOf(n, c), ...c.files };
  // The markers split so that the command line the terminal echoes does not hold them.
  const run = `npm install --no-audit --no-fund --loglevel=error > /tmp/npm.log 2>&1; (${command(c)}) > /tmp/out.txt 2>&1; echo "@@S"$?; base64 /tmp/out.txt; echo "@@""E"; tail -3 /tmp/npm.log`;
  await send('Page.navigate', { url: `${URL_}/oasis-live.html` }); await sleep(1500);
  const state = { image: 'linux/oasis-node', files, saved: files, run, auto: false, example: null };
  await ev(`localStorage.setItem('oasis-live:files', ${JSON.stringify(JSON.stringify(state))}); location.reload(); 1`); await sleep(2500);
  await ev(`document.getElementById('run').click()`);
  let txt = '', done = false;
  while (Date.now() - t0 < (c.secs || SECS) * 1000) { await sleep(1000); txt = (await ev(`document.getElementById('term').innerText`)) || ''; if (/^@@E$/m.test(txt)) { done = true; break; } }
  const secs = Math.round((Date.now() - t0) / 1000);
  if (!done) { got[n] = { status: -1, out: '', secs, note: 'timeout: ' + txt.split('\n').filter(Boolean).slice(-12).join(' | ') }; }
  else {
    const s = txt.lastIndexOf('@@S'), e = txt.search(/^@@E$/m);
    const lines = txt.slice(s, e).split('\n'), status = parseInt(lines[0].slice(3), 10);
    const out = Buffer.from(lines.slice(1).join('').replace(/\s/g, ''), 'base64').toString('utf8');
    got[n] = { status, out: norm(c, out), secs, npm: txt.slice(e + 3).trim().split('\n').slice(0, 3).join(' | ') };
  }
  const want = exp[n], same = want && got[n].status === want.status && got[n].out === want.out;
  got[n].verdict = !want ? 'no reference' : same ? 'same' : got[n].status === -1 ? 'timeout' : got[n].status !== 0 && want.status === 0 ? 'fails' : 'differs';
  console.log(`${n}: ${got[n].verdict} (${secs} s)${got[n].verdict === 'same' ? '' : '\n  ' + (got[n].note || got[n].out.split('\n').filter(Boolean).slice(-4).join('\n  '))}`);
  save(GOT, got);
}

// ---- the table -----------------------------------------------------------------------------------------
const mark = { same: '✅', differs: '⚠️', fails: '❌', timeout: '⏱️', 'no reference': '?' };
const rows = Object.keys(CASES).filter((n) => got[n]).map((n) => {
  const g = got[n], first = g.verdict === 'same' ? '' : (g.note || g.out.split('\n').find((l) => /Error|error|ERR_/.test(l)) || g.out.split('\n').filter(Boolean).pop() || '').replace(/\|/g, '\\|').slice(0, 120);
  return `| ${n} | ${Object.entries(CASES[n].deps).map(([k, v]) => `${k}@${v}`).join(', ')} | ${mark[g.verdict]} ${g.verdict} | ${g.secs} s | ${first} |`;
});
const tally = Object.keys(mark).map((v) => [v, Object.values(got).filter((g) => g.verdict === v).length]).filter(([, k]) => k).map(([v, k]) => `${k} ${v}`).join(', ');
writeFileSync(TABLE, `# npm packages on MIRAGE

Generated by \`node tools/npm-corpus.mjs\`: each package installed by npm and its example (tools/npm-corpus/cases.mjs)
run in OASIS Live, in headless Chrome, compared with the host's Node ${process.version} and npm. The time is the whole
case in the page: \`npm install\` and the run. ${tally}.

| Package | Versions | Result | Time | First difference or error |
|---|---|---|---|---|
${rows.join('\n')}
`);
console.log(`npm-corpus: ${tally} -> docs/npm-corpus.md`);
process.exit(0);
