// irb-page.mjs — irb in the page: machines.html runs linux/docker-ruby-3.4-alpine (its entry: irb on the page's
// console) in headless Chrome, driven over the DevTools protocol as tools/chrome-perf.mjs drives a page, and
// typed at as a visitor types: an expression, a method defined over two lines (irb's continuation prompt),
// the line editor (Left, Backspace, Home, End), the history (Up), and the colours irb paints its answers in.
// The console is the VGA text screen: what it shows is read from B8000h, its characters and their colours.
//
//   node tools/oasis.mjs serve (OASIS_PORT=<port>), then node tools/ruby/irb-page.mjs http://127.0.0.1:<port>
//   SHOT=<file.png> keeps the page as it ends.
import { spawn } from 'child_process';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const base = process.argv[2] || 'http://127.0.0.1:8791';
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9300 + Math.floor(Math.random() * 600);
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'irbpage-'))}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => { try { chrome.kill('SIGKILL'); } catch {} });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target = null;
for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch {} }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result && r.result.result ? r.result.result.value : undefined; };
await send('Page.enable'); await send('Runtime.enable');
await send('Page.navigate', { url: `${base}/machines.html?m=linux&run=linux/docker-ruby-3.4-alpine` });

// The screen: 25 lines of text, and per line the colours (foreground nibble) of its non-blank characters.
const SCREEN = `(() => { const s = window.mirage, mc = s && (s.mc || s.machine); if (!mc) return null; const u = mc.mem.u8, t = [], c = [];
  for (let r = 0; r < 25; r++) { let l = '', a = ''; for (let k = 0; k < 80; k++) { const o = 0xb8000 + (r * 80 + k) * 2; l += String.fromCharCode(u[o]); a += u[o] > 32 ? (u[o + 1] & 15).toString(16) : ' '; } t.push(l.trimEnd()); c.push(a.trimEnd()); }
  return { t, c }; })()`;
const screen = async () => (await evaluate(SCREEN)) || { t: [], c: [] };
const waitFor = async (test, secs, what) => {
  for (let i = 0; i < secs * 4; i++) { const s = await screen(); if (test(s.t.join('\n'))) return s; await sleep(250); }
  const s = await screen(); console.log(`timed out waiting for ${what}:\n${s.t.filter(Boolean).join('\n')}`); process.exit(1);
};
const KEYS = { Enter: [13, '\r'], Backspace: [8], ArrowLeft: [37], ArrowUp: [38], Home: [36], End: [35] };
const key = async (k) => { const [vk, text] = KEYS[k]; for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, windowsVirtualKeyCode: vk, key: k, code: k, text: type === 'keyDown' ? text : undefined }); await sleep(80); };
const type = async (s) => { for (const ch of s) { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch }); await sleep(40); } };
const line = async (s) => { await type(s); await key('Enter'); };

const t0 = Date.now();
await sleep(1500);
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 640, y: 450, button: 'left', clickCount: 1 });   // the console takes the keyboard
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 640, y: 450, button: 'left', clickCount: 1 });
await waitFor((t) => /irb\(main\):001[:>]/.test(t), 600, 'the first prompt');
const start = (Date.now() - t0) / 1000;
const checks = [];
const ok = (name, cond, extra = '') => { checks.push([name, !!cond]); console.log(`${cond ? 'ok' : 'NOT'}  ${name}${extra ? ' ' + extra : ''}`); };
ok('irb starts in the page', true, `(${start.toFixed(0)} s to the first prompt)`);
await line('6 * 7');
let s = await waitFor((t) => /=> 42/.test(t), 120, '=> 42');
ok('an expression and its value', true);
await line('def greet(name)');
s = await waitFor((t) => /irb\(main\):003\*/.test(t) || /:003\*/.test(t), 120, 'the continuation prompt');
ok('a method over two lines: the continuation prompt', true);
await line('  "hi #{name}"'); await line('end');
await waitFor((t) => /=> :greet/.test(t), 120, '=> :greet');
await type('greet("wrld")'); for (let k = 0; k < 5; k++) await key('ArrowLeft'); await type('o'); await key('Enter');   // the line editor: w|rld
s = await waitFor((t) => /=> "hi world"/.test(t), 120, '"hi world"');
ok('the line editor: the cursor moved left, a letter inserted', true);
await key('ArrowUp'); await sleep(1500); await key('Home'); await type('p '); await key('End'); await key('Enter');   // history: the last line again
s = await waitFor((t) => (t.match(/hi world/g) || []).length >= 3, 120, 'the history');
ok('the history: Up brings the last line back, Home and End', true);
await line('[1, "two", :three, nil, 4.5]');
s = await waitFor((t) => /=> \[1, "two", :three, nil, 4\.5\]/.test(t), 120, 'the array');
const r = s.t.findIndex((l) => l.startsWith('=> [1, "two"'));
const colours = new Set(s.c[r].replace(/ /g, '').split(''));
ok('colours: the answer painted in several colours', colours.size >= 3, `(${[...colours].join(',')} on "${s.t[r]}")`);
await line('RUBY_DESCRIPTION');
s = await waitFor((t) => /ruby 3\.4\.13/.test(t), 120, 'RUBY_DESCRIPTION');
ok('RUBY_DESCRIPTION', true);
console.log(s.t.filter(Boolean).slice(-14).join('\n'));
if (process.env.SHOT) { const p = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(process.env.SHOT, Buffer.from(p.result.result ? p.result.result.data : p.result.data, 'base64')); }
console.log(`irb in the page: ${checks.filter((c) => c[1]).length}/${checks.length}`);
process.exit(checks.every((c) => c[1]) ? 0 : 1);
