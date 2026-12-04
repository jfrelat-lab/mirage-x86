// test-page-docker.mjs — machines.html?m=linux&docker=<image> in a real browser: Docker Hub's official images,
// amd64, pulled through the relay and run on cpu64 in the page, as a visitor gets them.
//
//   node tools/test-page-docker.mjs              # alpine: a prompt, `uname -m` is x86_64, Keep and back
//   node tools/test-page-docker.mjs --all        # and debian:bookworm-slim, busybox, python:3-alpine, i386/alpine
//   node tools/test-page-docker.mjs busybox ...  # those images
//
// The site as it is deployed (tools/oasis.mjs serve --static: the files and the oasis-fetch relay, no OASIS
// server's trees), headless Chrome driven over the DevTools protocol (Node's own WebSocket, as
// tools/chrome-perf.mjs), a profile of its own so the first visit fetches everything. For each image: the time
// to its prompt (layers fetched through the relay from AWS's mirror of Docker's official images, unpacked,
// the shell started), the machine's line (x86-64), the answer to `uname -m` typed on the page's keyboard, and
// the instructions/s the status line shows while the shell computes. Then alpine's moment kept (Keep), the page
// loaded again, and the shell going on from it: a variable set before is still there.
//
// It needs the network (AWS's public registry) and Chrome: without either it says so and is skipped (exit 0).
import { spawn } from 'child_process';
import { mkdtempSync, existsSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const args = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const images = args.length ? args : process.argv.includes('--all') ? ['alpine', 'debian:bookworm-slim', 'busybox', 'python:3-alpine', 'i386/alpine'] : ['alpine'];

// ---- the gates: Chrome, the network --------------------------------------------------------------------
if (!existsSync(CHROME)) { console.log(`test-page-docker: skipped -- no Chrome at ${CHROME} (CHROME=<path>)`); process.exit(0); }
try {
  const r = await fetch('https://public.ecr.aws/token/?scope=repository:docker/library/alpine:pull&service=public.ecr.aws', { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
} catch (e) { console.log(`test-page-docker: skipped -- no network to AWS's public registry (${e.message})`); process.exit(0); }

// ---- the site, as a static host serves it ---------------------------------------------------------------
const port = 9000 + Math.floor(Math.random() * 700);                 // not 8763, nor another session's
const server = spawn(process.execPath, [join(ROOT, 'tools', 'oasis.mjs'), 'serve', '--static'], { env: { ...process.env, OASIS_PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((ok, no) => { server.stdout.on('data', (d) => { const m = String(d).match(/http:\/\/\S+?\/machines\.html/); if (m) ok(m[0]); }); server.on('exit', () => no(new Error('the server ended'))); });
const profile = mkdtempSync(join(tmpdir(), 'mirage-docker-page-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port + 1}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
  '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
const quit = () => { try { chrome.kill('SIGKILL'); } catch {} try { server.kill('SIGKILL'); } catch {} try { rmSync(profile, { recursive: true, force: true }); } catch {} };
process.on('exit', quit);

let target = null;
for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port + 1}/json/list`)).json()).find((t) => t.type === 'page'); } catch {} }
if (!target) { console.log('test-page-docker: FAILED -- Chrome did not come up'); process.exit(1); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result && r.result.result ? r.result.result.value : undefined; };
await send('Page.enable'); await send('Runtime.enable');

// The console's text: the VGA text screen the shell writes (src/vtconsole.js), row by row.
const SCREEN = `(() => { const s = window.mirage; if (!s || !s.mc) return ''; const m = s.mc.mem.u8, rows = [];
  for (let r = 0; r < 25; r++) { let l = ''; for (let c = 0; c < 80; c++) l += String.fromCharCode(m[0xb8000 + (r * 80 + c) * 2]); rows.push(l.replace(/\\s+$/, '')); }
  return rows.join('\\n'); })()`;
const page = async () => ({ screen: (await evaluate(SCREEN)) || '', status: (await evaluate("document.getElementById('status').textContent")) || '',
  state: (await evaluate("document.getElementById('vmState').textContent")) || '', log: (await evaluate("document.getElementById('log').textContent")) || '' });
const lastLine = (screen) => screen.split('\n').filter(Boolean).pop() || '';
const PROMPT = /(?:[#$]|>>>)$/;
const until = async (what, pred, secs) => {
  const t0 = Date.now();
  for (;;) {
    const p = await page();
    if (pred(p)) return { ...p, secs: (Date.now() - t0) / 1000 };
    if (/failed/.test(p.state) || Date.now() - t0 > secs * 1000) throw new Error(`${what}: ${/failed/.test(p.state) ? 'failed' : `not after ${secs} s`} -- status "${p.status}", screen ends "${lastLine(p.screen)}", log ends "${p.log.slice(-300)}"`);
    await sleep(250);
  }
};
// Keys as Chrome sends them: each character a keydown with its text, Enter a carriage return.
const type = async (text) => {
  for (const ch of text) {
    const enter = ch === '\n', key = enter ? 'Enter' : ch;
    const ev = { key, text: enter ? '\r' : ch, unmodifiedText: enter ? '\r' : ch, ...(enter ? { code: 'Enter', windowsVirtualKeyCode: 13 } : {}) };
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...ev });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, ...(enter ? { code: 'Enter', windowsVirtualKeyCode: 13 } : {}) });
  }
};
const mips = (status) => { const m = status.match(/([\d.]+) M instructions\/s/); return m ? Number(m[1]) : 0; };

const fails = [];
for (const img of images) {
  const py = /^python/.test(img), want = img.startsWith('i386/') ? 'i686' : 'x86_64';
  try {
    await send('Page.navigate', { url: `${base}?m=linux&docker=${encodeURIComponent(img)}` });
    const up = await until(`${img}'s prompt`, (p) => /running/.test(p.state) && PROMPT.test(lastLine(p.screen)), 300);
    const spec = await evaluate("document.getElementById('vmSpec').textContent");
    await type(py ? 'import os; print(os.uname().machine)\n' : 'uname -m\n');
    const ans = await until(`${img}'s uname`, (p) => p.screen.split('\n').includes(want) && PROMPT.test(lastLine(p.screen)), 60);
    // The speed while it computes: the status line's best second during a loop of the shell's (Python's).
    await type(py ? 'n = 0\nfor i in range(400000): n += i\n\nprint("sum", n)\n' : 'i=0; while [ $i -lt 40000 ]; do i=$((i+1)); done; echo "loop $i"\n');
    let best = 0;
    const done = await until(`${img}'s loop`, (p) => { best = Math.max(best, mips(p.status)); return /^(?:loop 40000|sum 79999800000)$/m.test(p.screen) && PROMPT.test(lastLine(p.screen)); }, 300);
    const ok = (want === 'x86_64' ? /^x86-64/.test(spec) : /^i686/.test(spec));
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${img.padEnd(22)} prompt in ${up.secs.toFixed(1)} s · ${spec} · uname -m: ${want} · the loop in ${done.secs.toFixed(1)} s, up to ${best.toFixed(1)} M instructions/s`);
    if (!ok) fails.push(`${img}: the machine's line is "${spec}"`);
  } catch (e) { console.log(`FAIL ${img}: ${e.message}`); fails.push(img); continue; }
  if (img !== 'alpine') continue;
  // Keep: the moment kept, the page loaded again, the shell going on from it with what it had.
  try {
    await type('KEPT=yes$((6*7))\n');
    await sleep(500);
    await evaluate("document.getElementById('keepBtn').click()");
    await until('Keep', (p) => /this moment is kept/.test(p.log), 60);
    await send('Page.reload');
    const back = await until('the kept moment', (p) => /going on from the moment kept/.test(p.log) && /running/.test(p.state), 120);
    await type('echo kept:$KEPT\n');
    await until('the kept shell', (p) => /^kept:yes42$/m.test(p.screen), 30);
    console.log(`ok   alpine kept and taken back: the page again in ${back.secs.toFixed(1)} s, $KEPT still yes42`);
    await evaluate("document.getElementById('forgetBtn').click()");
  } catch (e) { console.log(`FAIL alpine Keep: ${e.message}`); fails.push('alpine Keep'); }
}
console.log(fails.length ? `test-page-docker: ${fails.length} failed (${fails.join('; ')})` : `test-page-docker: ${images.length} image(s) ok`);
quit();
process.exit(fails.length ? 1 : 0);
