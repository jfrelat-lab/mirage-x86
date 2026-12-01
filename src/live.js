// live.js — OASIS Live: write a program's files, run them in an OASIS image, see what they print.
//
// An example names its image and its command; the image's tree is built once (src/oasis-layers.js, its
// archives kept by the browser), the files written under /w at each run, and the command run there by
// the image's shell on MIRAGE-LINUX (src/linuxrun.js), its screen not shown: what it writes is the output.
import { startLinux } from './linuxrun.js';
import { makeEditor, langOf } from './live-editor.js';
import { installPreview, previewUrl } from './preview.js';

const $ = (id) => document.getElementById(id);
export const EXAMPLES = {
  'node/hello': { image: 'linux/oasis-node', run: 'node main.js', files: { 'main.js': `// Node.js in the page: MIRAGE's node, a process of MIRAGE-LINUX.
const os = require('os');
console.log('Hello from', process.version, 'on', os.platform(), os.arch());
console.log('2 ** 64 =', 2n ** 64n);
` } },
  'node/http-server': { image: 'linux/oasis-node', run: 'node main.js', files: { 'main.js': `// An HTTP server on the machine's loopback, port 3000.
const http = require('http');
const server = http.createServer((req, res) => {
  console.log(req.method, req.url);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end('<h1>Hello from node in OASIS Live</h1><p>You asked for ' + req.url + '</p>'
    + '<p><a href="/">home</a> · <a href="/about">about</a> · <a href="/time">time</a></p>'
    + (req.url === '/time' ? '<p>' + new Date().toISOString() + '</p>' : ''));
});
server.listen(3000, () => console.log('listening on http://localhost:3000'));
` } },
  'node/net-echo': { image: 'linux/oasis-node', run: 'node main.js', files: { 'main.js': `// A TCP server and its client, both in the machine.
const net = require('net');
const server = net.createServer((sock) => sock.on('data', (d) => sock.write(String(d).toUpperCase())));
server.listen(4000, () => {
  const c = net.connect(4000, '127.0.0.1', () => c.write('hello over tcp'));
  c.on('data', (d) => { console.log('echoed:', String(d)); c.end(); server.close(); });
});
` } },
  'node/express': { image: 'linux/oasis-node', run: 'npm start', files: {
    'server.js': `// Express from npm: Run installs it (npm install) the first time, then starts the server.
const express = require('express');
const app = express();
app.use(express.json());
app.get('/', (req, res) => res.send('<h1>Express in OASIS Live</h1><p><a href="/api/hello?name=you">/api/hello</a></p>'));
app.get('/api/hello', (req, res) => res.json({ hello: req.query.name || 'world', at: new Date().toISOString() }));
app.listen(3000, () => console.log('Express on http://localhost:3000'));
`,
    'package.json': `{
  "name": "express-demo",
  "private": true,
  "scripts": { "start": "node server.js" },
  "dependencies": { "express": "^5.1.0" }
}
` } },
};

const STORE = 'oasis-live:files';
let files, active, running = null, editor = null, previewing = null;
const trees = new Map();                                             // image name -> its built tree (a promise)

const load = () => { try { const s = JSON.parse(localStorage.getItem(STORE) || 'null'); if (s && s.files) return s; } catch {} return { example: 'node/hello', auto: true, ...structuredClone(EXAMPLES['node/hello']) }; };
const save = () => { try { localStorage.setItem(STORE, JSON.stringify(files)); } catch {} };

function showTabs() {
  const bar = $('tabs');
  bar.replaceChildren(...Object.keys(files.files).map((n) => {
    const b = document.createElement('button'); b.textContent = n; b.setAttribute('aria-pressed', String(n === active));
    b.onclick = () => { active = n; showTabs(); }; return b;
  }));
  editor.lang = langOf(active); editor.value = files.files[active] ?? '';
  $('cmd').value = files.run;
  fileActions();
}
const out = (t) => { const o = $('out'); o.textContent = (o.textContent + t.replace(/\x1b\[[0-9;?]*[A-Za-z]|\r/g, '')).slice(-200000); o.scrollTop = o.scrollHeight; };
const status = (t) => { $('status').textContent = t; };

async function tree(name) {
  if (!trees.has(name)) trees.set(name, (async () => {
    const img = { ...(await (await fetch(`oasis/images/${name}.json`)).json()), name };
    const [{ buildTree }, { webIO }] = await Promise.all([import('./oasis-layers.js'), import('./oasis-web.js')]);
    const io = webIO({ onProgress: (t) => status(`${name}: ${t}…`) });
    return { img, tree: await buildTree(img, io) };
  })().catch((e) => { trees.delete(name); throw e; }));
  return trees.get(name);
}

function stop() {
  if (!running) return;
  if (running.keepInto) { keep(running, running.keepInto); running.done(); }
  running.stop(); running = null; status('stopped'); showPorts(); $('run').textContent = 'Run';
  $('run').disabled = false; $('stop').disabled = true;
}

async function run() {
  stop();
  $('out').textContent = ''; $('run').disabled = true;
  files.run = $('cmd').value.trim() || defaultCommand(); $('cmd').value = files.run; save();
  out(`$ ${files.run}\n`);
  try {
    const { img, tree: t } = await tree(imageFor(files.run));
    // The files at /w, afresh -- but what npm made there (node_modules, package-lock.json) stays.
    if (!t.nodes.has('/w')) t.mkdir('/w');
    for (const k of [...(t.kids.get('/w') || [])]) if (!KEEP('/w/' + k)) t.remove('/w/' + k);
    // Dependencies not installed yet, or changed since: npm install first, said in the command shown.
    const deps = depsKey(), install = deps && t.installedFor !== deps;
    const cmd = install ? `npm install && ${files.run}` : files.run;
    if (install) $('out').textContent = `$ ${cmd}\n`;
    const enc = new TextEncoder();
    for (const [n, src] of Object.entries(files.files)) {
      const parts = n.split('/'); for (let i = 1; i < parts.length; i++) { const d = '/w/' + parts.slice(0, i).join('/'); if (!t.nodes.has(d)) t.mkdir(d); }
      t.file('/w/' + n, enc.encode(src));
    }
    const e = img.entry || {};
    const run = { ...img, entry: { ...e, run: '/bin/sh', args: ['-c', cmd], cwd: '/w', console: undefined, env: { ...(e.env || {}), NPM_CONFIG_UPDATE_NOTIFIER: 'false', NPM_CONFIG_FUND: 'false' } } };
    status(`running ${files.run}`);
    const done = () => { if (install && t.nodes.has('/w/node_modules')) t.installedFor = deps; };
    running = await startLinux({ canvas: $('screen'), img: run, host: t.host(), onOutput: out,
      onStatus: (st) => { if (/^exited|^\S*Error/.test(st)) { status(st); keep(running, t); done(); $('run').disabled = false; $('run').textContent = 'Run'; $('stop').disabled = true; } } });
    running.keepInto = t; running.done = done;
    $('run').disabled = false; $('run').textContent = 'Restart';                 // a server runs on: Run starts it afresh
    $('stop').disabled = false;
    watchPorts(running);
  } catch (err) { status(String(err.message || err)); $('run').disabled = false; }
}

/*
 * A server the program starts: while its port listens, a button opens its preview in a tab of its own
 * (one tab per port, named, so a second click or a run again shows it afresh there) -- the service worker
 * relaying the tab's requests to this page's machine (src/preview.js, mirage-sw.js).
 */
function showPorts(ports = []) {
  const bar = $('ports');
  if (bar.dataset.ports === ports.join()) return;
  bar.dataset.ports = ports.join();
  bar.replaceChildren(...ports.map((p) => {
    const b = document.createElement('button'); b.className = 'preview'; b.textContent = `Open :${p} ↗`; b.title = `What the server on port ${p} answers, in a tab of its own`;
    b.onclick = async () => {
      const w = window.open('about:blank', `oasis-live-${p}`);              // opened in the click, as a browser wants a pop-up
      if (!previewing) previewing = installPreview(() => (running && running.lx) || null, () => running && running.wake());
      if (!(await previewing)) { status('this browser has no service workers: no preview'); if (w) w.close(); return; }
      if (w) w.location.href = previewUrl(p);
    };
    return b;
  }));
}
function watchPorts(s) {
  const tick = () => { if (running !== s) return; showPorts(s.lx.done ? [] : s.lx.listeningPorts().filter((p) => p >= 1024)); setTimeout(tick, 500); };
  tick();
}

/*
 * WHAT NPM MAKES in /w is kept from one run to the next, in the image's tree: node_modules and the lock
 * file, taken from what the run changed (lx.changes) when it ends or is stopped. The dependencies they
 * were installed for are remembered; Run installs again only when package.json's have changed.
 */
const KEEP = (p) => p === '/w/node_modules' || p.startsWith('/w/node_modules/') || p === '/w/package-lock.json';
function keep(s, t) {
  if (!s || !s.lx || s.kept) return;
  s.kept = true;
  const c = s.lx.changes();
  for (const p of c.removed) if (KEEP(p)) t.remove(p);
  for (const d of c.dirs.filter((x) => KEEP(x.path)).sort((a, b) => a.path.length - b.path.length)) if (!t.nodes.has(d.path)) t.mkdir(d.path, d.mode ?? 0o755);
  for (const f of c.files) if (KEEP(f.path)) t.file(f.path, f.bytes.slice(), f.mode ?? 0o644);
  for (const l of c.links) if (KEEP(l.path)) t.symlink(l.path, l.target);
}
function depsKey() {
  try { const p = JSON.parse(files.files['package.json'] || 'null'); const d = { ...(p && p.dependencies), ...(p && p.devDependencies) }; return Object.keys(d).length ? JSON.stringify(d) : ''; } catch { return ''; }
}

/*
 * WHAT RUNS is the command, as in a terminal or package.json's scripts -- not a file marked "main": it
 * says `node server.js`, `python app.py` or `npm start` alike. Until it is typed, it follows the files:
 * a package.json with a start script is `npm start`, else the first runnable file.
 */
const RUNNER = (n) => (/\.(m?js|cjs)$/.test(n) ? 'node' : /\.py$/.test(n) ? 'python3' : /\.sh$/.test(n) ? 'sh' : null);
function defaultCommand() {
  try { if (JSON.parse(files.files['package.json'] || 'null')?.scripts?.start) return 'npm start'; } catch { /* not JSON yet */ }
  const f = Object.keys(files.files).find((n) => RUNNER(n));
  return f ? `${RUNNER(f)} ${f}` : '';
}
/** The image a command needs: npm's for npm, npx or a package.json (MIRAGE's node, npm beside it), else the example's. */
const imageFor = (cmd) => (/^(npm|npx)\b/.test(cmd) || 'package.json' in files.files ? 'linux/oasis-npm-11.20' : files.image);
const follow = () => { if (files.auto) { files.run = defaultCommand(); $('cmd').value = files.run; } };

function fileActions() {
  const n = active, r = RUNNER(n);
  $('runFile').hidden = !r; $('runFile').textContent = `▶ ${n}`; $('runFile').title = `Run ${r} ${n}`;
  $('runFile').onclick = () => { files.run = `${r} ${n}`; files.auto = false; $('cmd').value = files.run; save(); run(); };
  $('renameFile').onclick = () => {
    const to = prompt(`Rename ${n} to:`, n); if (!to || to === n || files.files[to] !== undefined) return;
    files.files = Object.fromEntries(Object.entries(files.files).map(([k, v]) => [k === n ? to : k, v]));
    if (!files.auto) files.run = files.run.replace(new RegExp(`(^|\\s)${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$)`), `$1${to}`);
    active = to; follow(); save(); showTabs();
  };
  $('deleteFile').disabled = Object.keys(files.files).length < 2;
  $('deleteFile').onclick = () => {
    if (!confirm(`Delete ${n}?`)) return;
    delete files.files[n]; active = Object.keys(files.files)[0]; follow(); save(); showTabs();
  };
}

export function startLive() {
  files = load(); active = Object.keys(files.files)[0];
  const pick = $('example');
  for (const k of Object.keys(EXAMPLES)) pick.add(new Option(k, k));
  pick.value = files.example || '';
  // Another program: the last one stops, its output and its previews go -- they were not this one's.
  pick.onchange = () => {
    if (!EXAMPLES[pick.value]) return;
    stop(); $('out').textContent = ''; status('ready -- Run (Ctrl+Enter)');
    files = { example: pick.value, auto: true, ...structuredClone(EXAMPLES[pick.value]) }; active = Object.keys(files.files)[0]; save(); showTabs();
  };
  editor = makeEditor($("src"), { onChange: (v) => { files.files[active] = v; if (files.example) { files.example = ''; pick.value = ''; } if (active === 'package.json') follow(); save(); } });
  $('cmd').oninput = () => { files.auto = !$('cmd').value.trim(); files.run = $('cmd').value; save(); };
  $('newFile').onclick = () => { const n = prompt('File name (in /w):', 'lib.js'); if (!n || files.files[n] !== undefined) return; files.files[n] = ''; active = n; follow(); save(); showTabs(); };
  $('run').onclick = run; $('stop').onclick = stop;
  document.addEventListener('keydown', (ev) => { if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); run(); } });
  showTabs(); status('ready -- Run (Ctrl+Enter)');
}
