// live.js — OASIS Live: write a program's files, run them in an OASIS image, see what they print.
//
// An example names its image and its command; the image's tree is built once (src/oasis-layers.js, its
// archives kept by the browser), the files written under /w at each run, and the command run there by
// the image's shell on MIRAGE-LINUX (src/linuxrun.js), its screen not shown: what it writes is the output.
import { startLinux } from './linuxrun.js';
import { makeEditor, langOf } from './live-editor.js';
import { installPreview, previewUrl } from './preview.js';
import { Term } from './term.js';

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
  'node/fastify': { image: 'linux/oasis-node', run: 'npm start', files: {
    'server.js': `// Fastify from npm, with a WebSocket: Run installs them (npm install) the first time, then starts the server.
const fs = require('fs');
const fastify = require('fastify')();
fastify.register(require('@fastify/websocket'));
fastify.register(async (app) => {
  app.get('/', (req, reply) => reply.type('text/html').send(fs.readFileSync(__dirname + '/index.html')));
  app.get('/api/hello', async (req) => ({ hello: req.query.name || 'world' }));
  // A chat: each message goes to every page connected -- open the preview twice.
  app.get('/chat', { websocket: true }, (socket) => {
    socket.on('message', (m) => { for (const c of app.websocketServer.clients) c.send(String(m)); });
  });
});
fastify.listen({ port: 3000 }).then(() => console.log('Fastify on http://localhost:3000'));
`,
    'index.html': `<!doctype html>
<meta charset="utf-8"><title>Fastify chat</title>
<h1>Fastify in OASIS Live</h1>
<p>A WebSocket to the server in the machine: what you send goes to every page open on it.</p>
<form id="f"><input id="m" autocomplete="off" placeholder="Say something"> <button>Send</button></form>
<ul id="log"></ul>
<script>
const ws = new WebSocket('ws://' + location.host + '/chat');
const log = (t) => document.getElementById('log').appendChild(document.createElement('li')).textContent = t;
ws.onopen = () => log('connected');
ws.onmessage = (e) => log(e.data);
ws.onclose = () => log('closed');
document.getElementById('f').onsubmit = (e) => { e.preventDefault(); const m = document.getElementById('m'); if (m.value) ws.send(m.value); m.value = ''; };
</script>
`,
    'package.json': `{
  "name": "fastify-demo",
  "private": true,
  "scripts": { "start": "node server.js" },
  "dependencies": { "fastify": "^5.0.0", "@fastify/websocket": "^11.0.0" }
}
` } },
  'node/vite': { image: 'linux/oasis-node', run: 'npm run dev', files: {
    'main.ts': `// Vite's dev server, with hot reload: Run installs it (npm install) the first time, then starts it.
// Open the preview, then edit style.css and save it (⌘S / Ctrl+S): it changes in place. Save this
// file and the page reloads. TypeScript, as Vite compiles it: with esbuild and Rollup, whose native
// builds npm on MIRAGE replaces with their WebAssembly ones.
import './style.css';
document.querySelector<HTMLDivElement>('#app')!.innerHTML = \`
  <h1>Vite in OASIS Live</h1>
  <p>Edit <code>style.css</code> or <code>main.ts</code> and save: the change shows here at once.</p>
  <button id="n">clicked 0 times</button>\`;
let n: number = 0;
const button = document.querySelector<HTMLButtonElement>('#n')!;
button.onclick = () => { button.textContent = \`clicked \${++n} times\`; };
`,
    'style.css': `body { font: 16px system-ui, sans-serif; margin: 2em; }
h1 { color: #646cff; }
`,
    'index.html': `<!doctype html>
<meta charset="utf-8"><title>Vite</title>
<div id="app"></div>
<script type="module" src="/main.ts"></script>
`,
    'package.json': `{
  "name": "vite-demo",
  "private": true,
  "type": "module",
  "scripts": { "dev": "vite --host 127.0.0.1 --port 5173" },
  "devDependencies": { "vite": "^7.0.0" }
}
` } },
};

const STORE = 'oasis-live:files';
let files, active, running = null, editor = null, previewing = null, term = null;
const trees = new Map();                                             // image name -> its built tree (a promise)

/*
 * SAVING. What is typed is kept in the page at once (localStorage: a reload loses nothing), but reaches the
 * machine's /w only when saved -- ⌘S / Ctrl+S for the file in front, Run for them all -- as in an editor:
 * a watcher (Vite, node --watch) sees whole edits, not each keystroke. `files.saved` is what the machine
 * has; a tab whose text differs from it carries a dot.
 */
const fromExample = (k) => { const f = { example: k, auto: true, ...structuredClone(EXAMPLES[k]) }; f.saved = { ...f.files }; return f; };
const load = () => { try { const s = JSON.parse(localStorage.getItem(STORE) || 'null'); if (s && s.files) { if (!s.saved) s.saved = { ...s.files }; return s; } } catch {} return fromExample('node/hello'); };
const keep = () => { try { files.active = active; localStorage.setItem(STORE, JSON.stringify(files)); return true; } catch { return false; } };
/** Into the machine: `names` (all by default) saved, then written there; the tabs' dots follow. */
const save = (names = Object.keys(files.files)) => {
  for (const n of names) if (n in files.files) files.saved[n] = files.files[n];
  for (const n of Object.keys(files.saved)) if (!(n in files.files)) delete files.saved[n];
  keep(); sync(); markTabs();
};
const unsaved = (n) => files.files[n] !== files.saved[n];

/*
 * THE FILES: a tree of them all (folders folded and unfolded), and tabs for those open. What opens first
 * is the project's package.json and its main file -- all of an example's few.
 */
const folded = new Set();
const base = (n) => n.slice(n.lastIndexOf('/') + 1);
function mainFile(f = files.files) {
  let pkg = null; try { pkg = JSON.parse(f['package.json'] || 'null'); } catch { /* not JSON yet */ }
  const norm = (n) => n && n.replace(/^\.\//, '');
  const cands = [];
  if (pkg) {
    const sc = pkg.scripts || {};
    for (const s of [sc.start, sc.dev]) { const m = s && /\b(?:node|nodemon|tsx|ts-node)\b(?:\s+--?[\w=.-]+)*\s+([\w./-]+\.(?:[cm]?js|ts))\b/.exec(s); if (m) cands.push(norm(m[1])); }
    if (typeof pkg.main === 'string') cands.push(norm(pkg.main), norm(pkg.main) + '.js', norm(pkg.main) + '/index.js');
  }
  for (const d of ['', 'src/']) for (const b of ['index', 'main', 'app', 'server']) for (const e of ['.js', '.mjs', '.ts']) cands.push(d + b + e);
  cands.push('index.html');
  return cands.find((n) => n in f) || null;
}
function openDefault() {
  const names = Object.keys(files.files);
  files.open = names.length <= 4 ? names : [...new Set(['package.json', mainFile()].filter((n) => n && n in files.files))];
  if (!files.open.length) files.open = names.slice(0, 1);
  active = files.open.find((n) => n !== 'package.json') || files.open[0];
}
function openFile(n) { if (!files.open.includes(n)) files.open.push(n); active = n; keep(); showTabs(); }
function closeFile(n) {
  const i = files.open.indexOf(n); if (i < 0) return;
  files.open.splice(i, 1);
  if (active === n) active = files.open[Math.min(i, files.open.length - 1)] || null;
  keep(); showTabs();
}
function showTree() {
  const root = { dirs: new Map(), files: [] };
  for (const n of Object.keys(files.files)) {
    const parts = n.split('/'); let d = root, path = '';
    for (const p of parts.slice(0, -1)) { path += p + '/'; if (!d.dirs.has(p)) d.dirs.set(p, { dirs: new Map(), files: [], path }); d = d.dirs.get(p); }
    d.files.push(n);
  }
  const out = [];
  const walk = (d, depth) => {
    for (const [name, sub] of [...d.dirs].sort(([a], [b]) => a.localeCompare(b))) {
      const b = document.createElement('button'); b.className = 'dir'; b.dataset.dir = sub.path; b.style.paddingLeft = (6 + depth * 12) + 'px';
      b.textContent = (folded.has(sub.path) ? '▸ ' : '▾ ') + name;
      b.onclick = () => { if (folded.has(sub.path)) folded.delete(sub.path); else folded.add(sub.path); showTree(); };
      out.push(b);
      if (!folded.has(sub.path)) walk(sub, depth + 1);
    }
    for (const n of d.files.sort((a, b) => base(a).localeCompare(base(b)))) {
      const b = document.createElement('button'); b.dataset.file = n; b.style.paddingLeft = (18 + depth * 12) + 'px';
      b.textContent = base(n); b.setAttribute('aria-pressed', String(n === active));
      b.appendChild(document.createElement('span')).className = 'dirty';
      b.onclick = () => openFile(n);
      out.push(b);
    }
  };
  walk(root, 0);
  $('tree').replaceChildren(...out);
}
function showTabs() {
  if (!files.open) openDefault();
  files.open = files.open.filter((n) => n in files.files);
  if (active && !(active in files.files)) active = null;
  if (!active && files.open.length) active = files.open[0];
  $('tabs').replaceChildren(...files.open.map((n) => {
    const t = document.createElement('span'); t.className = 'tab';
    const b = t.appendChild(document.createElement('button')); b.dataset.file = n; b.textContent = base(n); b.setAttribute('aria-pressed', String(n === active));
    b.appendChild(document.createElement('span')).className = 'dirty';
    b.onclick = () => { active = n; showTabs(); };
    const x = t.appendChild(document.createElement('button')); x.className = 'close'; x.textContent = '×'; x.title = `Close ${n}`;
    x.onclick = () => closeFile(n);
    return t;
  }));
  showTree();
  markTabs();
  editor.lang = langOf(active || ''); editor.value = active ? files.files[active] ?? '' : '';
  $('cmd').value = files.run;
  fileActions();
}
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

/*
 * ONE MACHINE, ITS SHELL IN THE TERMINAL. It starts with the page and stays: what npm installs, what is
 * typed, a server, all live on between runs. Run writes the files to /w and types the command into the
 * shell -- after ^C when something runs in front -- as one would; the terminal is both its output and
 * a place to type. Another image (a command that needs npm's) is another machine.
 */
const ENV = { NPM_CONFIG_UPDATE_NOTIFIER: 'false', NPM_CONFIG_FUND: 'false' };
async function boot(name) {
  if (running && running.image === name && !running.lx.done) return running;
  if (running) { running.stop(); running = null; showPorts(); }
  term.clear();
  const { img, tree: t } = await tree(name);
  if (!t.nodes.has('/w')) t.mkdir('/w');
  // As in the terminals of macOS or VS Code, clear also forgets what scrolled away (BusyBox's keeps it, as xterm).
  t.file('/etc/oasisrc', new TextEncoder().encode("alias clear=\"printf '\\\\033[H\\\\033[2J\\\\033[3J'\"\n"));
  const e = img.entry || {};
  const entry = { ...e, run: '/bin/sh', args: [], cwd: '/w', console: 'page', env: { ...(e.env || {}), ...ENV, TERM: 'xterm-256color', PS1: '\\w $ ', ENV: '/etc/oasisrc' } };
  status(`starting ${name}…`);
  const m = await startLinux({ canvas: $('screen'), img: { ...img, entry }, host: t.host(), term,
    onStatus: (st) => { if (running === m && /^exited|^\S*Error/.test(st)) status(`the shell ended (${st}) -- Run starts another`); } });
  m.image = name; m.installedFor = '';
  running = m; watchPorts(m); sync(m);
  if (!previewing) previewing = installPreview(() => (running && running.lx) || null, () => running && running.wake());
  status(`${name} -- type in the terminal, or Run (Ctrl+Enter)`);
  return m;
}
/** The editor's files in the machine's /w, as they are now: written, and those gone from the editor removed. */
function markTabs() {
  for (const b of document.querySelectorAll('#tabs button[data-file], #tree button[data-file]')) {
    const d = unsaved(b.dataset.file);
    b.lastChild.textContent = d ? ' ●' : '';
    b.title = d ? `${b.dataset.file}: not saved into the machine yet (${/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+'}S, or Run)` : b.dataset.file;
  }
}
function sync(m = running, all = false) {
  if (!m || m.lx.done) return;
  // Only what changed is written (Run writes them all, as the program may have changed one itself): a file rewritten looks changed to a watcher (Vite would reload the page
  // for an index.html written again with the same bytes, where a style.css alone is swapped in place).
  const enc = new TextEncoder(), had = m.synced || new Map(), now = new Map(Object.entries(files.saved));
  for (const n of had.keys()) if (!now.has(n)) m.lx.removeFile('/w/' + n);
  for (const [n, src] of now) if (all || had.get(n) !== src) m.lx.addFile('/w/' + n, enc.encode(src));
  m.synced = now;
}
const type = (m, text) => { m.lx.ttyInput(typeof text === 'string' ? new TextEncoder().encode(text) : text); m.mc.blocked = false; m.wake(); };
/** ^C to what runs in front of the shell, and the shell back at its prompt (a second at most). */
async function interrupt(m) {
  if (!m.lx.procs.length) return;
  type(m, [3]);
  for (let i = 0; i < 100 && m.lx.procs.length; i++) await new Promise((r) => setTimeout(r, 10));
}
async function stop() { if (running && !running.lx.done) await interrupt(running); }

async function run() {
  files.run = $('cmd').value.trim() || defaultCommand(); $('cmd').value = files.run; save();
  $('run').disabled = true;
  try {
    const m = await boot(imageFor(files.run));
    await interrupt(m);
    sync(m, true);
    // Dependencies not installed yet, or changed since: npm install first, in the command typed.
    const deps = depsKey(), install = deps && m.installedFor !== deps;
    if (install) m.installedFor = deps;
    type(m, `${install ? 'npm install && ' : ''}${files.run}\r`);
    term.el.focus({ preventScroll: true });
  } catch (err) { status(String(err.message || err)); }
  $('run').disabled = false;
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

/** The dependencies package.json names: npm install runs again when they change. */
function depsKey() {
  try { const p = JSON.parse(files.files['package.json'] || 'null'); const d = { ...(p && p.dependencies), ...(p && p.devDependencies) }; return Object.keys(d).length ? JSON.stringify(d) : ''; } catch { return ''; }
}

/*
 * WHAT RUNS is the command, as in a terminal or package.json's scripts -- not a file marked "main": it
 * says `node server.js`, `python app.py` or `npm start` alike. Until it is typed, it follows the files:
 * a package.json's dev script (`npm run dev`), else its start script (`npm start`), else the first runnable file.
 */
const RUNNER = (n) => (/\.(m?js|cjs)$/.test(n) ? 'node' : /\.py$/.test(n) ? 'python3' : /\.sh$/.test(n) ? 'sh' : null);
function defaultCommand() {
  // As StackBlitz: a dev script first (Vite, Next), then start.
  try { const sc = JSON.parse(files.files['package.json'] || 'null')?.scripts || {}; if (sc.dev) return 'npm run dev'; if (sc.start) return 'npm start'; } catch { /* not JSON yet */ }
  const f = Object.keys(files.files).find((n) => RUNNER(n));
  return f ? `${RUNNER(f)} ${f}` : '';
}
/** The machine's image: npm's for node's examples (MIRAGE's node, npm beside it: one machine for both), else the example's. */
const imageFor = () => (files.image === 'linux/oasis-node' ? 'linux/oasis-npm-11.20' : files.image);
const follow = () => { if (files.auto) { files.run = defaultCommand(); $('cmd').value = files.run; } };

/*
 * OPENING. A folder of the visitor's (picked, or dropped on the page) in place of the files, its top
 * directory taken off -- or files added to them. Text only, as the editor holds it: node_modules and .git
 * are left out (npm install makes the one, the other is no file of the program), a binary file too, and
 * what would not fit the page's storage.
 */
const SKIP = /(^|\/)(node_modules|\.git)(\/|$)|(^|\/)\.DS_Store$/;
const OPEN_MAX = 4 << 20;
async function textOf(file) {
  const b = new Uint8Array(await file.arrayBuffer());
  if (b.subarray(0, 8192).includes(0)) return null;                      // a NUL: not text
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return null; }
}
async function openFiles(list, replace) {
  const top = replace && list.length && list.every((e) => e.path.includes('/') && e.path.split('/')[0] === list[0].path.split('/')[0]) ? list[0].path.split('/')[0].length + 1 : 0;
  const got = {}, left = []; let bytes = 0;
  for (const { path, file } of list) {
    const n = path.slice(top);
    if (!n || SKIP.test(n)) continue;
    const t = bytes + file.size > OPEN_MAX ? null : await textOf(file);
    if (t === null) { left.push(n); continue; }
    got[n] = t; bytes += t.length;
  }
  const depth = (n) => n.split('/').length;                            // the top files first, then each folder's, by name
  const sorted = Object.fromEntries(Object.entries(got).sort(([a], [b]) => depth(a) - depth(b) || (a < b ? -1 : a > b ? 1 : 0)));
  if (!Object.keys(got).length) { status(left.length ? `Nothing opened: ${left.length} file(s) not text, or too large.` : 'Nothing to open.'); return; }
  if (replace) {
    if (running && !running.lx.done) { await interrupt(running); term.clear(); type(running, '\r'); }
    files = { example: '', auto: true, image: files.image || 'linux/oasis-node', run: '', files: sorted, saved: {} };
    $('example').value = '';
    folded.clear(); openDefault();
  } else {
    Object.assign(files.files, sorted); files.example = ''; $('example').value = ''; for (const n of Object.keys(sorted)) if (!files.open.includes(n)) files.open.push(n); active = Object.keys(sorted)[0];
  }
  follow(); save(); showTabs();
  const lost = keep() ? '' : ' Too large to be kept by the page: a reload loses it.';
  status(`${Object.keys(got).length} file(s) opened${left.length ? `, ${left.length} left out (not text, or past ${OPEN_MAX >> 20} MB): ${left.slice(0, 3).join(', ')}${left.length > 3 ? '…' : ''}` : ''}.${lost}`);
}
/** What was dropped: files, and folders walked (webkitGetAsEntry). */
async function dropped(items) {
  const out = []; let folder = false;
  const walk = async (en, base) => {
    if (en.isFile) { out.push({ path: base + en.name, file: await new Promise((r, j) => en.file(r, j)) }); return; }
    folder = true; const rd = en.createReader();
    for (;;) { const batch = await new Promise((r, j) => rd.readEntries(r, j)); if (!batch.length) break; for (const c of batch) if (!SKIP.test(base + en.name + '/' + c.name)) await walk(c, base + en.name + '/'); }
  };
  for (const en of [...items].map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean)) await walk(en, '');
  return { out, folder };
}

function fileActions() {
  const n = active, r = RUNNER(n);
  $('runFile').hidden = !r; $('runFile').textContent = `▶ ${n}`; $('runFile').title = `Run ${r} ${n}`;
  $('runFile').onclick = () => { files.run = `${r} ${n}`; files.auto = false; $('cmd').value = files.run; save(); run(); };
  $('renameFile').onclick = () => {
    const to = prompt(`Rename ${n} to:`, n); if (!to || to === n || files.files[to] !== undefined) return;
    files.files = Object.fromEntries(Object.entries(files.files).map(([k, v]) => [k === n ? to : k, v]));
    files.saved = Object.fromEntries(Object.entries(files.saved).map(([k, v]) => [k === n ? to : k, v]));
    if (!files.auto) files.run = files.run.replace(new RegExp(`(^|\\s)${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$)`), `$1${to}`);
    files.open = files.open.map((k) => (k === n ? to : k)); active = to; follow(); save([]); showTabs();
  };
  $('deleteFile').disabled = Object.keys(files.files).length < 2;
  $('deleteFile').onclick = () => {
    if (!confirm(`Delete ${n}?`)) return;
    delete files.files[n]; closeFile(n); follow(); save([]); showTabs();
  };
}

export function startLive() {
  files = load(); if (files.open) active = files.active in files.files ? files.active : files.open[0]; else openDefault();
  const pick = $('example');
  for (const k of Object.keys(EXAMPLES)) pick.add(new Option(k, k));
  pick.value = files.example || '';
  // Another program: the last one stops, the terminal is cleared -- what was there was not this one's.
  pick.onchange = async () => {
    if (!EXAMPLES[pick.value]) return;
    if (running && !running.lx.done) { await interrupt(running); term.clear(); type(running, '\r'); }
    files = fromExample(pick.value); folded.clear(); openDefault(); save(); showTabs();
  };
  editor = makeEditor($("src"), { onChange: (v) => { if (!active) return; files.files[active] = v; if (files.example) { files.example = ''; pick.value = ''; } if (active === 'package.json') follow(); keep(); markTabs(); } });
  $('cmd').oninput = () => { files.auto = !$('cmd').value.trim(); files.run = $('cmd').value; keep(); };
  $('newFile').onclick = () => { const n = prompt('File name (in /w):', 'lib.js'); if (!n || files.files[n] !== undefined) return; files.files[n] = ''; files.open.push(n); active = n; follow(); save([n]); showTabs(); };
  $('run').onclick = run; $('stop').onclick = stop;
  const picked = (el, replace) => { el.onchange = () => { const l = [...el.files].map((f) => ({ path: f.webkitRelativePath || f.name, file: f })); el.value = ''; openFiles(l, replace).catch((e) => status(String(e.message || e))); }; };
  picked($('pickFolder'), true); picked($('pickFiles'), false);
  $('openFolder').onclick = () => $('pickFolder').click(); $('openFiles').onclick = () => $('pickFiles').click();
  document.addEventListener('dragover', (ev) => { if (ev.dataTransfer && [...ev.dataTransfer.types].includes('Files')) { ev.preventDefault(); document.body.classList.add('drop'); } });
  document.addEventListener('dragleave', (ev) => { if (!ev.relatedTarget) document.body.classList.remove('drop'); });
  document.addEventListener('drop', async (ev) => {
    if (!ev.dataTransfer || ![...ev.dataTransfer.types].includes('Files')) return;
    ev.preventDefault(); document.body.classList.remove('drop');
    try { const { out, folder } = await dropped(ev.dataTransfer.items); await openFiles(out, folder); } catch (e) { status(String(e.message || e)); }
  });
  document.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); run(); }
    if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === 's') { ev.preventDefault(); if (active) save([active]); }   // the browser's Save Page, not wanted here
  });
  term = new Term($('term'), { onInput: (b) => { if (running && !running.lx.done) type(running, b); } });
  showTabs();
  boot(imageFor(files.run || defaultCommand())).catch((e) => status(String(e.message || e)));
}
