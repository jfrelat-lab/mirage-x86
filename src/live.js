// live.js — OASIS Live: write a program's files, run them in an OASIS image, see what they print.
//
// An example names its image and its command; the image's tree is built once (src/oasis-layers.js, its
// archives kept by the browser), the files written under /w at each run, and the command run there by
// the image's shell on MIRAGE-LINUX (src/linuxrun.js), its screen not shown: what it writes is the output.
import { startLinux } from './linuxrun.js';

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
  res.end('<h1>Hello from node in OASIS Live</h1><p>You asked for ' + req.url + '</p>');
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
};

const STORE = 'oasis-live:files';
let files, active, running = null;
const trees = new Map();                                             // image name -> its built tree (a promise)

const load = () => { try { const s = JSON.parse(localStorage.getItem(STORE) || 'null'); if (s && s.files) return s; } catch {} return { example: 'node/hello', ...structuredClone(EXAMPLES['node/hello']) }; };
const save = () => { try { localStorage.setItem(STORE, JSON.stringify(files)); } catch {} };

function showTabs() {
  const bar = $('tabs');
  bar.replaceChildren(...Object.keys(files.files).map((n) => {
    const b = document.createElement('button'); b.textContent = n; b.setAttribute('aria-pressed', String(n === active));
    b.onclick = () => { active = n; showTabs(); }; return b;
  }));
  $('src').value = files.files[active] ?? '';
  $('cmd').value = files.run;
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
  running.stop(); running = null; status('stopped');
  $('run').disabled = false; $('stop').disabled = true;
}

async function run() {
  stop();
  $('out').textContent = ''; $('run').disabled = true;
  files.run = $('cmd').value; save();
  try {
    const { img, tree: t } = await tree(files.image);
    // The files at /w, afresh: what the last run left there goes.
    if (t.nodes.has('/w')) t.remove('/w');
    t.mkdir('/w');
    const enc = new TextEncoder();
    for (const [n, src] of Object.entries(files.files)) {
      const parts = n.split('/'); for (let i = 1; i < parts.length; i++) { const d = '/w/' + parts.slice(0, i).join('/'); if (!t.nodes.has(d)) t.mkdir(d); }
      t.file('/w/' + n, enc.encode(src));
    }
    const e = img.entry || {};
    const run = { ...img, entry: { ...e, run: '/bin/sh', args: ['-c', files.run], cwd: '/w', console: undefined } };
    status(`running ${files.run}`);
    running = await startLinux({ canvas: $('screen'), img: run, host: t.host(), onOutput: out,
      onStatus: (s) => { if (/^exited|^\S*Error/.test(s)) { status(s); $('run').disabled = false; $('stop').disabled = true; } } });
    $('stop').disabled = false;
  } catch (err) { status(String(err.message || err)); $('run').disabled = false; }
}

export function startLive() {
  files = load(); active = Object.keys(files.files)[0];
  const pick = $('example');
  for (const k of Object.keys(EXAMPLES)) pick.add(new Option(k, k));
  pick.value = files.example || '';
  pick.onchange = () => { if (!EXAMPLES[pick.value]) return; files = { example: pick.value, ...structuredClone(EXAMPLES[pick.value]) }; active = Object.keys(files.files)[0]; save(); showTabs(); };
  $('src').oninput = () => { files.files[active] = $('src').value; files.example = ''; pick.value = ''; save(); };
  $('newFile').onclick = () => { const n = prompt('File name (in /w):', 'lib.js'); if (!n || files.files[n] !== undefined) return; files.files[n] = ''; active = n; save(); showTabs(); };
  $('run').onclick = run; $('stop').onclick = stop;
  document.addEventListener('keydown', (ev) => { if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); run(); } });
  showTabs(); status('ready -- Run (Ctrl+Enter)');
}
