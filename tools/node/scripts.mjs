// scripts.mjs — the test scripts tools/node/check.mjs runs on MIRAGE's HLE node and on Node itself. Each:
// { files: { name: source }, args, stdin, stderr: compare stderr too }. The first file is the one run.
// They print nothing of the host's (no absolute path, no time): what they print must be the same.
import { readFileSync } from 'fs';
export const scripts = {
  inspect: { files: { 'main.js': `
const v = [1, 'two', [3, [4, [5, [6]]]], { a: { b: { c: { d: 1 } } } }, null, undefined, true, -0, 10n, Symbol('s')];
for (const x of v) console.log(x);
console.log(v);
console.log({ s: "it's", t: 'say "hi"', u: 'both \\' and "', n: 'line\\nbreak', k: 'a-b' }, { 'a-b': 1, b2: 2, '3c': 3 });
console.log(new Map([['a', 1], [{ k: 1 }, [2]]]), new Set([1, 'x', [2]]), new Map(), new Set());
console.log([function named() {}, () => {}, class A {}, class B extends Array {}, async function af() {}, function* g() {}]);
console.log(Array.from({ length: 30 }, (_, i) => i * 7));
console.log(Array.from({ length: 120 }, (_, i) => i));
console.log(['apple', 'banana', 'cherry', 'date', 'elderberry', 'fig', 'grape', 'honeydew', 'kiwi']);
console.log([1, , 3, , , 6], new Array(5), [undefined, null]);
console.log({ x: 'a'.repeat(100) });
console.log({ long: 'line one\\nline two that goes on and on and on and on and on and on and on and on and on' });
const c = { name: 'c' }; c.self = c; c.list = [c, { c }]; console.log(c);
class Point { constructor() { this.x = 1; this.y = 2; } } console.log(new Point(), [new Point()], Object.create(null), Object.assign(Object.create(null), { a: 1 }));
console.log(new Uint8Array([1, 2, 3]), new Float64Array(2), Buffer.from('hello'), new ArrayBuffer(3));
console.log(new Date(0), /re+gex/gi, new Number(3), new String('str'), new Boolean(false));
console.log({ get g() { return 1; }, set s(v) {}, get gs() { return 1; }, set gs(v) {} });
console.log({ [Symbol('k')]: 1, f() {}, nested: { arr: [[1, 2, [3, 4, [5]]]] } });
console.log(Array.from({ length: 8 }, (_, i) => ({ id: i, name: 'item' + i })));
console.log('%s is %d years and %i, %f, %j %o %O %%, %c.', 'Bob', 42.5, 42.9, '3.5', { a: [1] }, [1], { b: 2 }, 'css', 'extra', 7);
console.log('%s', { a: { b: { c: 1 } } }, '%s', 3n, -0);
console.log(require('util').inspect({ a: { b: { c: { d: { e: 1 } } } } }, { depth: 0 }), require('util').inspect('x'), require('util').format('%d', '0x10'));
console.log([[]], [{}], {a: []}, {a: {}}, [[[[[1]]]]]);
console.log({ a: 1, b: 'two', c: [3], d: { e: 4 }, f: null, g: undefined, h: true, i: 1.5, j: -1, k: 'some longer string value here' });
console.log(process.argv.length, typeof process.env.PATH, [1.5, -2.25, 1e21, 1e-7, NaN, Infinity]);
` } },
  errors: { files: { 'main.js': `
try { require('fs').readFileSync('nope.txt'); } catch (e) { console.log(e.message, e.code, e.errno, e.syscall, e.path); }
try { require('fs').mkdirSync('.'); } catch (e) { console.log(e.message); }
try { require('fs').rmdirSync('main.js'); } catch (e) { console.log(e.message); }
try { require('fs').readdirSync('main.js'); } catch (e) { console.log(e.message); }
try { require('fs').openSync('d/x', 'r'); } catch (e) { console.log(e.message); }
try { require('./missing'); } catch (e) { console.log(e.message.split('\\n')[0], e.code); }
try { Buffer.alloc(-1); } catch (e) { console.log(e.name, e.code); }
try { require('path').join(1); } catch (e) { console.log(e.message, e.code, e.name); }
try { new (require('events'))().emit('error', new Error('boom')); } catch (e) { console.log(e.message); }
const err = new Error('with props'); err.code = 'E_X'; console.log(Object.keys(err), err.code);
process.on('exit', (c) => console.log('exit', c));
process.exitCode = 3;
` } },
  fs: { files: { 'main.js': `
const fs = require('fs'), path = require('path');
fs.mkdirSync('a/b/c', { recursive: true });
console.log(fs.mkdirSync('a/b/c/d/e', { recursive: true }) !== undefined, fs.mkdirSync('a', { recursive: true }));
fs.writeFileSync('a/b/one.txt', 'one\\n'); fs.appendFileSync('a/b/one.txt', 'two\\n');
fs.writeFileSync('a/bin.dat', Buffer.from([0, 1, 2, 255]));
console.log(fs.readFileSync('a/b/one.txt', 'utf8'), fs.readFileSync('a/bin.dat'), fs.existsSync('a/b'), fs.existsSync('zz'));
const st = fs.statSync('a/b/one.txt'); console.log(st.isFile(), st.isDirectory(), st.size, (st.mode & 0o777).toString(8).length);
console.log(fs.readdirSync('a').sort(), fs.readdirSync('a', { withFileTypes: true }).map((d) => [d.name, d.isDirectory(), d.isFile()]).sort());
console.log(fs.readdirSync('a', { recursive: true }).sort());
fs.renameSync('a/b/one.txt', 'a/two.txt'); fs.copyFileSync('a/two.txt', 'a/three.txt');
fs.symlinkSync('two.txt', 'a/link'); console.log(fs.readlinkSync('a/link'), fs.lstatSync('a/link').isSymbolicLink(), fs.readFileSync('a/link', 'utf8').length);
console.log(path.relative(process.cwd(), fs.realpathSync('a/link')));
const fd = fs.openSync('a/rw.txt', 'w+'); fs.writeSync(fd, 'hello world'); const b = Buffer.alloc(5); console.log(fs.readSync(fd, b, 0, 5, 6), b.toString()); fs.closeSync(fd);
fs.truncateSync('a/rw.txt', 5); console.log(fs.readFileSync('a/rw.txt', 'latin1'));
fs.unlinkSync('a/three.txt'); fs.rmSync('a/b', { recursive: true });
console.log(fs.readdirSync('a').sort());
fs.readFile('a/two.txt', 'utf8', (e, d) => { console.log('cb', e, d.length); fs.promises.readdir('a').then((l) => { console.log('readdir', l.sort()); return fs.promises.readFile('a/rw.txt', 'utf8'); }).then((x) => { console.log('promise', x); streams(); }); });
console.log('sync first');
const streams = () => { const w = fs.createWriteStream('a/stream.txt'); w.write('s1\\n'); w.end('s2\\n', () => { console.log('written', fs.readFileSync('a/stream.txt', 'utf8')); const r = fs.createReadStream('a/stream.txt', { encoding: 'utf8' }); r.on('data', (c) => console.log('chunk', JSON.stringify(c))); r.on('end', () => console.log('end')); }); };
` } },
  path: { files: { 'main.js': `
const p = require('path');
for (const x of ['/a/b/c', 'a/b/', '/', '', '.', '..', 'a//b/../c/./d', '/a/b.tar.gz', '.bashrc', 'a.', '//x']) console.log(JSON.stringify([p.dirname(x), p.basename(x), p.extname(x), p.normalize(x), p.isAbsolute(x), p.parse(x)]));
console.log(p.join('a', '../..', 'b', '/c/'), p.resolve('/x', 'y', '../z'), p.relative('/a/b/c', '/a/d'), p.relative('/a', '/a/b/c'), p.basename('/x/y.js', '.js'), p.format({ dir: '/d', name: 'n', ext: 'e' }));
console.log(p.sep, p.delimiter, p.posix === p);
` } },
  events: { files: { 'main.js': `
const EE = require('events');
const e = new EE();
e.on('x', (a, b) => console.log('x1', a, b)); e.prependListener('x', () => console.log('x0')); e.once('x', () => console.log('once'));
console.log(e.emit('x', 1, 2), e.emit('x', 3, 4), e.emit('none'), e.listenerCount('x'), e.eventNames());
class My extends EE {} const m = new My(); m.on('a', function () { console.log(this instanceof My); }); m.emit('a');
EE.once(m, 'ready').then(([v]) => console.log('ready', v)); m.emit('ready', 42);
const f = () => console.log('removed?'); e.on('y', f); e.off('y', f); console.log(e.emit('y'));
` } },
  buffer: { files: { 'main.js': `
const b = Buffer.from('héllo wörld ✓ 😀');
console.log(b.length, b.toString('hex'), b.toString('base64'), b.toString('base64url'), b.toString('latin1').length);
console.log(Buffer.from(b.toString('base64'), 'base64').toString(), Buffer.from('68656c6c6f', 'hex').toString(), Buffer.from('aGk', 'base64').toString());
console.log(Buffer.byteLength('😀'), Buffer.concat([Buffer.from('a'), Buffer.from('bc')]).toString(), Buffer.compare(Buffer.from('a'), Buffer.from('b')));
const n = Buffer.alloc(16); n.writeUInt32LE(0xdeadbeef, 0); n.writeInt16BE(-2, 4); n.writeDoubleLE(1.5, 8);
console.log(n, n.readUInt32LE(0).toString(16), n.readInt16BE(4), n.readDoubleLE(8), n.readUInt8(1));
console.log(b.slice(0, 5).toString(), b.subarray(1, 3), b.indexOf('l'), b.lastIndexOf('l'), b.includes('wör'), b.equals(Buffer.from(b)));
console.log(Buffer.alloc(3, 'ab'), Buffer.from([256, -1, 3.7]), Buffer.from(new Uint16Array([1, 256]).buffer), JSON.stringify(Buffer.from('hi')));
console.log(Buffer.isBuffer(b), Buffer.isEncoding('utf-8'), Buffer.isEncoding('nope'), typeof Buffer.poolSize, Buffer.from('ab').toString('utf16le').length);
console.log(new TextDecoder().decode(new TextEncoder().encode('ok ✓')), atob(btoa('xyz')), Buffer.from([0xe2, 0x82]).toString(), Buffer.from('€').toString('ascii'));
` } },
  timers: { files: { 'main.js': `
const order = [];
// (a timeout of 0 and an immediate set from the main script run in either order in Node, by how long it
// took to start: from a timer's callback, the immediate is first)
setTimeout(() => order.push('t50'), 50);
setTimeout(() => { setTimeout(() => order.push('t0'), 0); setImmediate(() => order.push('imm')); }, 0);
process.nextTick(() => order.push('tick'));
Promise.resolve().then(() => order.push('promise'));
queueMicrotask(() => order.push('micro'));
const iv = setInterval(() => { order.push('iv'); if (order.filter((x) => x === 'iv').length === 3) clearInterval(iv); }, 20);
const t = setTimeout(() => order.push('never'), 20); clearTimeout(t);
setTimeout(() => { setImmediate(() => order.push('imm2')); process.nextTick(() => order.push('tick2')); }, 110);
setTimeout(() => console.log(order.join(' ')), 200);
setTimeout(() => console.log('unref'), 1000).unref();
(async () => { await new Promise((r) => setTimeout(r, 150)); order.push('await'); })();
` } },
  modules: { files: {
    'main.js': `
const a = require('./lib/a'), b = require('./lib/b.js'), data = require('./data.json');
console.log(a.name, b(), data, require('./lib') === require('./lib/index.js'));
console.log(require('pkg'), require('pkg/sub'), require('exp'), require('exp/feature'), require('@scope/thing'));
console.log(module.id, require.main === module, typeof require.resolve, require.cache[require.resolve('./lib/a')] !== undefined);
console.log(require('node:path') === require('path'), require('module').builtinModules.includes('fs'), require('module').isBuiltin('node:fs'));
console.log(require('./cycle1').done, Object.keys(require.cache).length > 3);
console.log(__filename.endsWith('/main.js'), require('path').dirname(__filename) === __dirname);
`,
    'lib/a.js': 'exports.name = "a"; exports.from = require("./b")();',
    'lib/b.js': 'module.exports = () => "b says hi";',
    'lib/index.js': 'module.exports = { index: true };',
    'data.json': '{"answer": 42, "list": [1, 2]}',
    'node_modules/pkg/package.json': '{"name": "pkg", "main": "./main.js"}',
    'node_modules/pkg/main.js': 'module.exports = "pkg main";',
    'node_modules/pkg/sub.js': 'module.exports = "pkg sub";',
    'node_modules/exp/package.json': '{"name": "exp", "exports": {".": {"import": "./esm.mjs", "require": "./cjs.js"}, "./feature": "./lib/feature.js"}}',
    'node_modules/exp/cjs.js': 'module.exports = "exp cjs";',
    'node_modules/exp/lib/feature.js': 'module.exports = "exp feature";',
    'node_modules/@scope/thing/index.js': 'module.exports = "scoped";',
    'cycle1.js': 'exports.done = false; const c2 = require("./cycle2"); exports.done = c2.sawPartial;',
    'cycle2.js': 'exports.sawPartial = require("./cycle1").done === false;',
  } },
  stdin: { files: { 'main.js': `
let all = ''; process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { all += c; });
process.stdin.on('end', () => { const lines = all.split('\\n').filter(Boolean); console.log(lines.length, lines.map((l) => l.toUpperCase()).join('|')); });
` }, stdin: 'one\ntwo\nthree\n' },
  readline: { files: { 'main.js': `
const rl = require('readline').createInterface({ input: process.stdin });
const seen = [];
rl.on('line', (l) => seen.push(l.split('').reverse().join('')));
rl.on('close', () => console.log(seen, seen.length));
` }, stdin: 'abc\r\ndef\nlast' },
  asynciter: { files: { 'main.js': `
(async () => {
  const rl = require('readline').createInterface({ input: process.stdin, crlfDelay: Infinity });
  let n = 0; for await (const line of rl) n += Number(line);
  console.log('sum', n);
  const { setTimeout: sleep } = require('timers/promises'); await sleep(5); console.log('slept');
  const s = require('stream'); const out = [];
  await s.promises.pipeline(s.Readable.from(['a', 'b', 'c']), new s.Transform({ objectMode: true, transform(c, e, cb) { cb(null, c.toUpperCase()); } }), new s.Writable({ objectMode: true, write(c, e, cb) { out.push(c); cb(); } }));
  console.log(out);
})();
` }, stdin: '1\n2\n3\n4\n' },
  stream: { files: { 'main.js': `
const { Readable, Writable, Transform, PassThrough } = require('stream');
const r = new Readable({ read() {} });
const got = [];
const up = new Transform({ transform(chunk, enc, cb) { cb(null, chunk.toString().toUpperCase()); } });
const sink = new Writable({ write(chunk, enc, cb) { got.push(chunk.toString()); cb(); } });
sink.on('finish', () => console.log('finish', got.join('')));
sink.on('finish', () => { const r2 = Readable.from([1, 2, 3]); r2.on('data', (x) => console.log('obj', x)); r2.on('end', () => console.log('r2 end')); });
r.pipe(up).pipe(new PassThrough()).pipe(sink);
r.push('hello '); r.push('stream'); r.push(null);
` } },
  process: { files: { 'main.js': `
console.log(typeof process.platform, typeof process.pid, typeof process.cwd(), typeof process.title, typeof process.hrtime.bigint(), process.env.HOME, process.version.startsWith('v'));
process.env.FOO = 42; console.log(process.env.FOO, typeof process.env.FOO, 'FOO' in process.env, delete process.env.FOO, process.env.FOO);
process.chdir('sub'); console.log(require('path').basename(process.cwd())); process.chdir('..');
try { process.chdir('nowhere'); } catch (e) { console.log(e.code, e.syscall); }
console.log(typeof process.memoryUsage().heapUsed, process.argv.slice(2), process.exitCode, typeof process.umask());
console.log(require('os').EOL === '\\n', typeof require('os').platform(), typeof require('os').tmpdir(), require('os').endianness());
process.stdout.write('no newline'); process.stdout.write(' then one\\n');
console.error('to stderr'); console.info('info'); console.warn('warn');
console.log(typeof setTimeout(() => {}, 0).ref, typeof structuredClone, structuredClone(new Map([[1, { a: [1] }]])));
console.table([{ a: 1, b: 'x' }, { a: 2, c: true }]);
console.group('G'); console.log('inside'); console.group(); console.log('deeper'); console.groupEnd(); console.groupEnd(); console.log('out');
console.count(); console.count(); console.count('k'); console.assert(1 === 2, 'nope %s', 'fmt'); console.dir({ a: { b: { c: { d: 1 } } } }, { depth: 0 });
`, 'sub/.keep': '' }, args: ['x', '--y'], stderr: true },
  exit: { files: { 'main.js': `
process.on('exit', (c) => { console.log('exiting with', c); });
setTimeout(() => console.log('never'), 100);
console.log('before');
process.exit(5);
` } },
  crypto: { files: { 'main.js': `
const c = require('crypto');
for (const a of ['md5', 'sha1', 'sha256', 'sha512', 'sha224']) console.log(a, c.createHash(a).update('abc').digest('hex'), c.createHash(a).update('').digest('base64'));
console.log(c.createHash('sha256').update('a'.repeat(1000)).update(Buffer.from('xyz')).digest('hex'));
console.log(c.createHmac('sha256', 'key').update('The quick brown fox jumps over the lazy dog').digest('hex'), c.createHmac('md5', 'k'.repeat(100)).update('m').digest('hex'));
console.log(c.randomBytes(8).length, /^[0-9a-f-]{36}$/.test(c.randomUUID()), c.randomInt(5) < 5, c.timingSafeEqual(Buffer.from('a'), Buffer.from('a')));
` } },
  util: { files: { 'main.js': `
const util = require('util'), assert = require('assert');
console.log(util.isDeepStrictEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }), util.isDeepStrictEqual([1], ['1']), util.types.isDate(new Date()), util.types.isPromise(Promise.resolve()));
const sleep = util.promisify((ms, cb) => setTimeout(() => cb(null, ms * 2), ms)); sleep(5).then((v) => console.log('promisified', v));
function A() {} function B() {} util.inherits(B, A); console.log(new B() instanceof A, B.super_ === A);
try { assert.strictEqual(1, 2); } catch (e) { console.log(e.name, e.code, e.message.split('\\n')[0]); }
try { assert.deepStrictEqual({ a: 1 }, { a: 1 }); assert.ok(true); assert.throws(() => { throw new TypeError('t'); }, TypeError); console.log('asserts ok'); } catch (e) { console.log('bad', e.message); }
console.log(util.format('%s=%d', 'x', 5, 'rest'), util.inspect(new Error('e').message), util.types.isRegExp(/x/));
const { values, positionals } = util.parseArgs({ args: ['-v', '--name', 'n', 'pos', '--flag'], options: { v: { type: 'boolean' }, name: { type: 'string' }, flag: { type: 'boolean', short: 'f' } }, allowPositionals: true });
console.log(values, positionals);
const u = new URL('https://user:pw@Example.com:8080/a/../b/c?x=1&y=two#frag'); console.log(u.href, u.host, u.pathname, u.searchParams.get('y'), u.origin);
console.log(new URL('../d?q', 'http://h.com/a/b/c').href, require('url').fileURLToPath('file:///tmp/a%20b'), require('url').pathToFileURL('/x y').href);
console.log(require('querystring').parse('a=1&b=2&a=3'), require('querystring').stringify({ x: [1, 2], y: 'z w' }));
` } },
  uncaught: { files: { 'main.js': `
console.log('start');
setTimeout(() => { throw new Error('thrown later'); }, 1);
` } },
  rejection: { files: { 'main.js': `
process.on('unhandledRejection', (r) => { console.log('caught rejection', r.message); });
Promise.reject(new Error('nobody'));
setTimeout(() => console.log('still alive'), 5);
` } },
  eval: { files: { 'main.js': '' }, args: ['-p', '[1, 2, 3].map((x) => x * 2).concat(require("path").sep)'], runFile: false },
  stdinscript: { files: { 'main.js': '' }, args: ['-'], runFile: false, stdin: 'console.log("from stdin", 6 * 7)' },
  sort: { files: { 'main.js': `
const words = 'the quick brown fox jumps over the lazy dog'.split(' ');
const counts = {}; for (const w of words) counts[w] = (counts[w] || 0) + 1;
console.log(Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
console.log(JSON.stringify({ deep: { list: words.slice(0, 3) } }, null, 2));
console.log([3, 1, 2].toSorted(), Object.groupBy(words, (w) => w.length), 'abc'.at(-1), [1, [2, [3]]].flat(Infinity), new Intl.NumberFormat('en-US').format(1234567.891));
` } },
  child: { files: { 'main.js': `
// child_process with node itself as the child (process.execPath: MIRAGE's HLE node, Node's own beside it)
const cp = require('child_process');
const r = cp.spawnSync(process.execPath, ['-e', 'console.log("hi from child", process.argv.length); process.stderr.write("err\\\\n"); process.exit(4)']);
console.log(r.status, r.signal, JSON.stringify(r.stdout.toString()), JSON.stringify(r.stderr.toString()), r.output.length, r.output[0]);
const s = cp.spawnSync(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], { input: 'piped in', encoding: 'utf8' });
console.log(JSON.stringify(s.stdout), s.status);
console.log(cp.spawnSync('nosuchcmd', ['x']).error.message, Object.keys(cp.spawnSync('nosuchcmd')));
const k = cp.spawnSync(process.execPath, ['-e', 'process.kill(process.pid, "SIGTERM")']);
console.log(k.status, k.signal);
try { cp.execFileSync(process.execPath, ['-e', 'process.stderr.write("bad"); process.exit(2)'], { stdio: 'pipe' }); } catch (e) { console.log(e.message.split('\\n').slice(1), e.status); }
console.log(cp.execFileSync(process.execPath, ['-p', '6 * 7'], { encoding: 'utf8' }));
const c = cp.spawn(process.execPath, ['-e', 'setTimeout(() => console.log("late"), 20); console.log("early")']);
let out = '';
c.stdout.on('data', (d) => out += d);
c.on('spawn', () => console.log('spawned', typeof c.pid));
c.on('exit', (code, sig) => console.log('exit', code, sig, c.exitCode));
c.on('close', (code) => {
  console.log('close', code, JSON.stringify(out));
  const bad = cp.spawn('nosuchcmd', ['a']);
  bad.on('error', (e) => console.log('error', e.message, e.code, e.errno, e.syscall, e.path, e.spawnargs));
  bad.on('close', (code, sig) => {
    console.log('bad close', code, sig);
    cp.execFile(process.execPath, ['-e', 'console.log(1+1)'], (err, stdout, stderr) => {
      console.log('execFile', err, JSON.stringify(stdout), JSON.stringify(stderr));
      const t = cp.spawn(process.execPath, ['-e', 'let n = 0; process.stdin.on("data", (d) => n += d.length).on("end", () => console.log("got", n))'], { stdio: ['pipe', 'inherit', 'inherit'] });
      t.stdin.write('abc'); t.stdin.end('defg');
      t.on('close', (code) => {
        console.log('inherit close', code);
        const l = cp.spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
        l.on('exit', (code, sig) => {
          console.log('killed', code, sig, l.killed);
          require('util').promisify(cp.execFile)(process.execPath, ['-p', '"promised"']).then((x) => console.log(x));
        });
        setTimeout(() => console.log('kill', l.kill()), 10);
      });
    });
  });
});
` } },
  // fs.watchFile polls stat as libuv's fs_poll does, the same on every platform: a change of the same
  // size seen (a file's times to the nanosecond), a file gone (its stats zeroed) and back, unwatchFile's stop.
  watchfile: { files: { 'main.js': `
const fs = require('fs');
fs.writeFileSync('x.txt', 'one');
const steps = [() => fs.writeFileSync('x.txt', 'two'), () => fs.writeFileSync('x.txt', 'three!'), () => fs.unlinkSync('x.txt'), () => fs.writeFileSync('x.txt', 'back')];
let step = 0;
const next = () => {
  if (step < steps.length) setTimeout(steps[step++], 80);
  else { fs.unwatchFile('x.txt', listener); console.log(w.listenerCount('change')); fs.unwatchFile('x.txt'); w.on('stop', () => console.log('stop')); }
};
const listener = (cur, prev) => {
  console.log('change', prev.size, '->', cur.size, cur.mtimeMs === 0, prev.mtimeMs === 0, cur.mtimeMs >= prev.mtimeMs, cur.isFile(), cur.mtime instanceof Date);
  next();
};
const w = fs.watchFile('x.txt', { interval: 20 }, listener);
fs.watchFile('nothere', { interval: 20, persistent: false }, () => console.log('never'));
console.log(w instanceof require('events'), typeof w.ref, typeof w.unref, fs.watchFile('x.txt', () => {}) === w);
fs.unwatchFile('x.txt', () => {});
next();
` } },
  // ES modules: import and export in every form, live bindings, a cycle, CommonJS and built-ins imported,
  // JSON, packages' "exports" and "imports", import.meta, top-level await, import()'s errors.
  esm: { files: { 'main.mjs': `
import fs, { readFileSync as rfs } from 'node:fs';
import { join } from 'path';
import * as lib from './lib.mjs';
import def, { count, bump, Klass, fromCycle } from './lib.mjs';
import anon from './anon.mjs';
import anonClass from './anonclass.mjs';
import arrow from './arrow.mjs';
import * as cjs from './c.cjs';
import cjsDefault, { a as ca } from './c.cjs';
import * as again from './again.mjs';
import data from './data.json' with { type: 'json' };
import pkg from 'pkg';
import { which } from 'pkg/sub';
import inner from '#inner';
import typed from './typed/x.js';
import detected from './detected.js';
import { createRequire } from 'node:module';
const strip = (s) => String(s).split(fs.realpathSync(process.cwd())).join('.').split(process.cwd()).join('.');
console.log(typeof fs.readFileSync, rfs === fs.readFileSync, join('a', 'b'));
console.log(lib, def.name, count);
bump(); bump();
console.log(count, lib.count, Klass.name, new Klass().hi(), fromCycle());
console.log(anon.name, anonClass.name, arrow.name, arrow());
console.log(cjs, cjsDefault === cjs.default, ca);
console.log(Object.keys(again), again.y, again.m === lib);
console.log(data, pkg, which, inner, typed, detected);
try { count = 5; } catch (e) { console.log(e.name); }
console.log(Object.keys(import.meta), strip(import.meta.url), strip(import.meta.filename), strip(import.meta.dirname), import.meta.main, strip(import.meta.resolve('./zz.js')));
const require = createRequire(import.meta.url);
const r = require('./lib.mjs'); console.log(r === lib, r.__esModule, r.count, require('./nodef.mjs'), require('./me.mjs'));
console.log(await Promise.resolve('top-level await'), (await import('./tla.mjs')).v);
for (const spec of ['./nope.mjs', './c', './sub', './data.json', './bad.mjs', './badc.mjs', 'nopkg', 'pkg/hidden', 'node:nope', '#nothing', './x.txt', 'http://x/y.js']) {
  try { await import(spec); console.log('loaded', spec); } catch (e) { console.log(e.name, e.code, strip(e.message)); }
}
const ns = await import('node:events'); console.log(typeof ns.default, typeof ns.once, ns.default === (await import('events')).default);
console.log(await import('./lib.mjs') === lib, typeof (await import('./c.cjs')).default.b);
`,
  'lib.mjs': `import { cycled } from './cycle.mjs';
export default function named() {}
export let count = 0;
export function bump() { count++; }
export class Klass { hi() { return 'hi'; } }
export const { a: destructured, b: [first, ...rest] } = { a: 1, b: [2, 3, 4] }, after = 5;
export var v1 = 1, v2;
export function fromCycle() { return cycled(); }
const local = 'L'; export { local as renamed, local as 'string name' };
export function inCycle() { return 'lib function, hoisted'; }
`,
  'cycle.mjs': `import { inCycle } from './lib.mjs';
export function cycled() { return inCycle(); }
console.log('cycle sees', typeof inCycle);
`,
  'anon.mjs': 'export default function () { return 1; }\n',
  'anonclass.mjs': 'export default class { }\n',
  'arrow.mjs': 'export default () => "arrow";\n',
  'c.cjs': "exports.a = 1; exports.b = function () {}; module.exports.c = 3; Object.defineProperty(exports, '__esModule', { value: true });\n",
  'again.mjs': "export * from './c.cjs';\nexport * as m from './lib.mjs';\nexport { renamed as y, default } from './lib.mjs';\n",
  'data.json': '{ "json": [1, 2] }\n',
  'nodef.mjs': 'export const q = 1;\n',
  'me.mjs': 'const v = { z: 1 };\nexport { v as "module.exports" };\nexport const w = 2;\n',
  'tla.mjs': 'export const v = await new Promise((r) => setTimeout(() => r("waited"), 5));\n',
  'bad.mjs': "import { nope } from './lib.mjs';\n",
  'badc.mjs': "import { nope } from './c.cjs';\n",
  'x.txt': 'text\n',
  'sub/.keep': '',
  'typed/package.json': '{ "type": "module" }\n',
  'typed/x.js': 'export default "typed as a module";\n',
  'detected.js': 'export default "detected as a module";\n',
  'package.json': '{ "imports": { "#inner": "./inner.mjs" } }\n',
  'inner.mjs': 'export default "imported by #inner";\n',
  'node_modules/pkg/package.json': '{ "name": "pkg", "exports": { ".": { "import": "./esm.mjs", "require": "./cjs.cjs" }, "./sub": "./sub.mjs" } }\n',
  'node_modules/pkg/esm.mjs': 'export default "pkg, its import condition";\n',
  'node_modules/pkg/cjs.cjs': 'module.exports = "pkg, its require condition";\n',
  'node_modules/pkg/sub.mjs': 'export const which = "pkg/sub";\n',
  'node_modules/pkg/hidden.mjs': 'export default 1;\n',
} },
  // ES modules from CommonJS: import(), require() of an ES module (a namespace, its default's facade,
  // "module.exports"), and of one that awaits.
  esmcjs: { files: { 'main.js': `
const strip = (s) => String(s).split(require('fs').realpathSync(process.cwd())).join('.').split(process.cwd()).join('.');
const m = require('./m.mjs'); console.log(m, require('util').types.isModuleNamespaceObject(m));
console.log(require('./t/esm.js'), require('./nodef.mjs'));
try { require('./tla.mjs'); } catch (e) { console.log(e.code, strip(e.message)); }
import('./m.mjs').then((ns) => console.log('import()', ns === m, ns.default === m.default, ns));
import('fs').then((ns) => console.log('import(fs)', typeof ns.readFileSync));
const o = { import(x) { return 'method ' + x; } }; console.log(o.import(1));
`,
  'm.mjs': 'export default function () {}\nexport const x = 1;\n',
  'nodef.mjs': 'export const q = 1;\n',
  'tla.mjs': 'await 0;\nexport const v = 1;\n',
  't/package.json': '{ "type": "module" }\n',
  't/esm.js': 'export const typed = true;\n',
} },
  // Errors of ES modules, as Node reports them: a throw at the top level, and a top-level await that
  // never settles (status 13).
  esmthrow: { files: { 'main.mjs': "import './dep.mjs';\nconsole.log('never');\n", 'dep.mjs': "console.log('dep runs');\nthrow new TypeError('from a module');\n" } },
  esmunsettled: { files: { 'main.mjs': "console.log('before');\nawait new Promise(() => {});\nconsole.log('never');\n" } },
  // zlib: every format's round trip, sync, callback, promisified and streamed; inflate of Node's own bytes
  // (made by zlib, kept in the script); its errors; crc32. Its deflate's bytes are not zlib's: only their
  // round trips are compared here; tools/test.js has the host's zlib inflate them.
  zlib: { files: { 'main.js': `
const z = require('zlib'), fs = require('fs');
const text = Buffer.from(Array.from({ length: 3000 }, (_, i) => 'line ' + (i % 97) + ' of the zlib test, ' + 'x'.repeat(i % 13) + '\\n').join(''));
const rnd = Buffer.alloc(70000); let s = 1; for (let i = 0; i < rnd.length; i++) { s = (s * 1103515245 + 12345) >>> 0; rnd[i] = s >>> 24; }
for (const [c, d] of [['deflateSync', 'inflateSync'], ['gzipSync', 'gunzipSync'], ['deflateRawSync', 'inflateRawSync'], ['gzipSync', 'unzipSync'], ['deflateSync', 'unzipSync']]) {
  for (const input of [text, rnd, Buffer.alloc(0), Buffer.from('a')]) for (const level of [0, 1, 6, 9]) {
    const packed = z[c](input, { level });
    if (!z[d](packed).equals(input)) console.log('MISMATCH', c, d, input.length, level);
  }
}
console.log('round trips', z.deflateSync(text).length < text.length / 4, z.deflateSync(rnd).length < rnd.length + 100, z.deflateSync(text, { level: 0 }).length > text.length);
console.log(z.deflateSync('').toString('hex'), z.deflateRawSync('').toString('hex'), z.deflateSync('', { level: 0 }).toString('hex'), z.gzipSync('x').subarray(0, 4).toString('hex'), z.gzipSync('x', { level: 9 })[8], z.gzipSync('x', { level: 1 })[8]);
// zlib 1.3's own output, inflated here
console.log(z.inflateSync(Buffer.from('789ccb48cdc9c957c8402701680308b1', 'hex')).toString(), z.gunzipSync(Buffer.from('1f8b0800000000000013cbc80400ac2a93d802000000', 'hex')).toString());
console.log(z.gunzipSync(Buffer.concat([z.gzipSync('a'), z.gzipSync('b')])).toString(), z.inflateSync(Buffer.concat([z.deflateSync('ok'), Buffer.from('junk')])).toString());
const bad = Buffer.from(z.deflateSync('hello')); bad[bad.length - 1] ^= 1;
const g = z.gzipSync('hello'); const badLen = Buffer.from(g); badLen[badLen.length - 1] ^= 1;
for (const f of [() => z.inflateSync(Buffer.from('hello')), () => z.inflateSync(z.deflateSync('hello hello').subarray(0, 6)), () => z.inflateSync(bad), () => z.gunzipSync(z.deflateSync('a')),
  () => z.inflateRawSync(Buffer.from([0xff, 0xff])), () => z.gunzipSync(badLen), () => z.gunzipSync(Buffer.concat([g, Buffer.from('junk')])), () => z.inflateSync(z.deflateSync('a'.repeat(1000)), { maxOutputLength: 10 }),
  () => z.deflateSync('x', { level: 12 }), () => z.inflateRawSync(Buffer.from([0x05, 0x00]))]) {
  try { const r = f(); console.log('ok', r.toString()); } catch (e) { console.log(e.name, e.code, e.errno, e.message); }
}
console.log(z.crc32('hello'), z.crc32('world', z.crc32('hello ')), z.crc32(Buffer.from('hello world')), z.crc32(''), typeof z.constants.Z_SYNC_FLUSH, z.constants.Z_BEST_COMPRESSION, z.codes.Z_DATA_ERROR, z.codes['-3']);
const dict = Buffer.from('the dictionary of words');
console.log(z.inflateSync(z.deflateSync('words of the dictionary', { dictionary: dict }), { dictionary: dict }).toString());
try { z.inflateSync(z.deflateSync('words', { dictionary: dict })); } catch (e) { console.log(e.code, e.message); }
console.log(Object.keys(z.deflateSync('x', { info: true })), z.deflateSync('x', { info: true }).engine instanceof z.Deflate);
// one after another (the host's zlib answers from its thread pool, in no set order)
const step = (f) => new Promise((done) => f(done));
(async () => {
  await step((done) => z.deflate(text, (e, b) => z.inflate(b, (e2, t) => { console.log('callbacks', e, e2, t.equals(text)); done(); })));
  await step((done) => require('util').promisify(z.gzip)(text).then((b) => { console.log('promisified', z.gunzipSync(b).equals(text)); done(); }));
  // streams: written in small pieces (each a write the inflater must take up where it stopped), and piped
  await step((done) => {
    const gz = z.gzipSync(text), un = z.createGunzip(), parts = [];
    un.on('data', (d) => parts.push(d)); un.on('end', () => { console.log('stream in pieces', Buffer.concat(parts).equals(text), parts.length > 1); done(); });
    for (let i = 0; i < gz.length; i += 7) un.write(gz.subarray(i, i + 7));
    un.end();
  });
  await step((done) => {
    const src = require('stream').Readable.from([text.subarray(0, 1000), text.subarray(1000)]);
    require('stream').pipeline(src, z.createDeflate(), z.createInflate(), fs.createWriteStream('out.txt'), (e) => { console.log('pipeline', e, fs.readFileSync('out.txt').equals(text)); done(); });
  });
  await step((done) => { const bs = z.createInflate(); bs.on('error', (e) => { console.log('stream error', e.code, e.message); done(); }); bs.end(Buffer.from('nope')); });
  await step((done) => {
    const fl = z.createDeflate(), got = []; fl.on('data', (d) => got.push(d));
    fl.write('flushed '); fl.flush(z.constants.Z_SYNC_FLUSH, () => { console.log('flush', z.inflateSync(Buffer.concat(got), { finishFlush: z.constants.Z_SYNC_FLUSH }).toString()); fl.end(); done(); });
  });
})();
` } },
  // Brotli (src/node/brotli.js): streams of Google's encoder decoded -- the reference's own test vectors,
  // and tools/node/brotli-vectors.json's, made by Node's zlib at qualities 0-11, windows 10-24, each mode,
  // postfix and direct distances, and one made by hand with all 121 transforms of the dictionary, the
  // MSB6 context mode and a metadata block; round trips sync, callback, promisified, streamed in pieces and
  // piped; a flush; Node's errors. MIRAGE's encoder's bytes are not Google's: only their round trips count.
  brotli: { files: { 'main.js': `
const z = require('zlib'), fs = require('fs'), h = (b) => require('crypto').createHash('sha256').update(b).digest('hex').slice(0, 16);
const vectors = JSON.parse(fs.readFileSync('vectors.json', 'utf8'));
for (const [name, b64] of Object.entries(vectors)) { const d = z.brotliDecompressSync(Buffer.from(b64, 'base64')); console.log(name, d.length, h(d)); }
for (const hex of ['06', '0b00805803', '1b130000a4b0b2ea8147028a', '0b158054686520717569636b2062726f776e20666f78206a756d7073206f76657220746865206c617a7920646f6703'])
  console.log(JSON.stringify(z.brotliDecompressSync(Buffer.from(hex, 'hex')).toString()));
const text = Buffer.from(Array.from({ length: 3000 }, (_, i) => 'line ' + (i % 97) + ' of the brotli test, ' + 'x'.repeat(i % 13) + ' déjà vu\\n').join(''));
const rnd = Buffer.alloc(70000); let s = 1; for (let i = 0; i < rnd.length; i++) { s = (s * 1103515245 + 12345) >>> 0; rnd[i] = s >>> 24; }
const P = z.constants;
for (const input of [text, rnd, Buffer.alloc(0), Buffer.from('a'), Buffer.alloc(200000, 'ab')]) for (const q of [0, 5, 11]) {
  const c = z.brotliCompressSync(input, { params: { [P.BROTLI_PARAM_QUALITY]: q, [P.BROTLI_PARAM_SIZE_HINT]: input.length } });
  if (!z.brotliDecompressSync(c).equals(input) || c.length > input.length + 64) console.log('MISMATCH', input.length, q);
}
const host = Buffer.from(Object.values(vectors)[5], 'base64');
console.log(z.brotliDecompressSync(Buffer.concat([host, Buffer.from('junk')])).length, z.brotliDecompressSync(z.brotliCompressSync('x'), { info: true }).engine instanceof z.BrotliDecompress);
for (const f of [() => z.brotliDecompressSync(Buffer.from('abc')), () => z.brotliDecompressSync(Buffer.alloc(0)), () => z.brotliDecompressSync(host.subarray(0, host.length - 3)),
  () => z.brotliDecompressSync(Buffer.from('ffffffffffffffff', 'hex')), () => z.brotliDecompressSync(Buffer.from('1b130000a4b0b2ea8147028a', 'hex'), { maxOutputLength: 10 }),
  () => z.brotliCompressSync('x', { params: { 99: 1 } }), () => z.brotliCompressSync('x', { params: { [P.BROTLI_PARAM_QUALITY]: 'q' } }), () => z.brotliDecompressSync('x', { params: { 5: 1 } }),
  () => z.brotliCompressSync('x', { flush: 9 }), () => z.brotliCompressSync(5)]) {
  try { const r = f(); console.log('ok', r.toString()); } catch (e) { console.log(e.name, e.code, e.errno, e.message); }
}
console.log(P.BROTLI_OPERATION_FLUSH, P.BROTLI_PARAM_QUALITY, P.BROTLI_MAX_QUALITY, P.BROTLI_DEFAULT_WINDOW, P.BROTLI_DECODE, P.BROTLI_ENCODE);
const step = (f) => new Promise((done) => f(done));
(async () => {
  await step((done) => z.brotliCompress(text, (e, b) => z.brotliDecompress(b, (e2, t) => { console.log('callbacks', e, e2, t.equals(text)); done(); })));
  await step((done) => require('util').promisify(z.brotliCompress)(rnd).then((b) => require('util').promisify(z.brotliDecompress)(b)).then((t) => { console.log('promisified', t.equals(rnd)); done(); }));
  // a host stream written in 7-byte pieces: each a write the decoder must take up where it stopped
  await step((done) => {
    const d = z.createBrotliDecompress(), parts = [];
    d.on('data', (x) => parts.push(x)); d.on('end', () => { console.log('stream in pieces', h(Buffer.concat(parts)), d.bytesWritten === host.length); done(); });
    for (let i = 0; i < host.length; i += 7) d.write(host.subarray(i, i + 7));
    d.end();
  });
  await step((done) => {
    const src = require('stream').Readable.from([text.subarray(0, 1000), text.subarray(1000)]);
    require('stream').pipeline(src, z.createBrotliCompress({ params: { [P.BROTLI_PARAM_MODE]: P.BROTLI_MODE_TEXT } }), z.createBrotliDecompress(), fs.createWriteStream('out.txt'), (e) => { console.log('pipeline', e, fs.readFileSync('out.txt').equals(text)); done(); });
  });
  await step((done) => { const bs = z.createBrotliDecompress(); bs.on('error', (e) => { console.log('stream error', e.code, e.errno, e.message); done(); }); bs.end(Buffer.from('nope')); });
  await step((done) => {
    const c = z.createBrotliCompress(), d = z.createBrotliDecompress();
    c.pipe(d); d.once('data', (x) => { console.log('flushed', JSON.stringify(x.toString())); c.end(); done(); });
    c.write('flushed '); c.flush();
  });
})();
`, 'vectors.json': readFileSync(new URL('./brotli-vectors.json', import.meta.url), 'utf8') } },
  // What npm and its agents load at every start: http's and https's classes and tables, net's address tests,
  // diagnostics_channel's channels and tracing channels (lru-cache), Module._nodeModulePaths (init-package-json).
  netsurface: { files: { 'main.js': `
const http = require('http'), https = require('https'), net = require('net'), dc = require('diagnostics_channel'), Module = require('module');
console.log(Object.keys(http.STATUS_CODES).length, http.STATUS_CODES[418], http.STATUS_CODES[511], http.METHODS.length, http.METHODS.slice(0, 5));
class A extends http.Agent { constructor() { super({ keepAlive: true }); } } const a = new A();
console.log(a instanceof require('events'), a.keepAlive, new https.Agent().defaultPort, http.globalAgent.defaultPort, typeof http.request, typeof https.get, typeof http.ClientRequest, typeof http.IncomingMessage);
console.log(['1.2.3.4', '256.1.1.1', '::1', 'fe80::1', 'x', '2001:db8::ff00:42:8329', '01.2.3.4'].map((s) => net.isIP(s)), net.isIPv4('8.8.8.8'), net.isIPv6('8.8.8.8'));
const ch = dc.channel('my'), seen = []; const f = (m, n) => seen.push(n + ':' + m.v); ch.subscribe(f); ch.publish({ v: 1 }); console.log(ch.hasSubscribers, dc.hasSubscribers('my'), ch.unsubscribe(f), ch.hasSubscribers, seen);
const tc = dc.tracingChannel('op'), ev = []; tc.subscribe({ start: () => ev.push('start'), end: () => ev.push('end'), asyncStart: () => ev.push('asyncStart'), asyncEnd: () => ev.push('asyncEnd'), error: (c) => ev.push('error ' + c.error.message) });
console.log(tc.traceSync((x) => x * 2, {}, null, 21), tc.hasSubscribers);
try { tc.traceSync(() => { throw new Error('boom'); }); } catch (e) { ev.push('caught'); }
tc.tracePromise(async () => 'p', {}).then((v) => console.log(v, ev));
console.log(Module._nodeModulePaths('/a/node_modules/b/c'), typeof Module._load, typeof Module._findPath, Array.isArray(Module.globalPaths), module.paths[0] === require('path').join(__dirname, 'node_modules'), module.paths.at(-1));
` } },
  netserver: { files: { 'main.js': `
const net = require('net'), http = require('http');
const srv = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => body += d).on('end', () => {
    console.log('server:', req.method, req.url, req.httpVersion, req.headers['x-k'], JSON.stringify(body), req.complete);
    if (req.url === '/chunked') { res.setHeader('X-A', '1'); res.write('ab'); res.end('cde'); }
    else res.writeHead(201, { 'Content-Type': 'text/plain' }).end('got ' + body.length);
  });
});
srv.listen(0, '127.0.0.1', () => {
  const { port, family, address } = srv.address();
  console.log('listening', family, address, port > 0);
  const c = net.connect(port, '127.0.0.1', () => console.log('connected', c.remotePort === port, c.remoteAddress));
  let out = '';
  c.on('data', (d) => out += d).on('end', () => {
    console.log(out.replace(/Date: .*\\r\\n/g, '').split('\\r\\n'));
    const s2 = net.createServer().listen(port, '127.0.0.1').on('error', (e) => {
      console.log(e.code, e.syscall, e.message.replace(String(port), 'PORT'));
      net.connect(1, '127.0.0.1').on('error', (e) => { console.log(e.code, e.message); srv.close(() => console.log('closed', srv.listening)); });
    });
  });
  c.write('POST /a?b=1 HTTP/1.1\\r\\nHost: x\\r\\nX-K: v\\r\\nContent-Length: 5\\r\\n\\r\\nhello');
  c.write('POST /chunked HTTP/1.1\\r\\nHost: x\\r\\nTransfer-Encoding: chunked\\r\\n\\r\\n3\\r\\nabc\\r\\n2\\r\\nde\\r\\n0\\r\\n\\r\\n');
  c.end('GET /last HTTP/1.1\\r\\nHost: x\\r\\nConnection: close\\r\\n\\r\\n');
});
` } },
  httpclient: { files: { 'main.js': `
const http = require('http');
const srv = http.createServer((req, res) => {
  let b = ''; req.on('data', (d) => b += d).on('end', () => {
    if (req.url === '/len') res.end('fixed:' + req.method + ':' + b);
    else { res.setHeader('Set-Cookie', ['a=1', 'b=2']); res.write('one,'); setTimeout(() => res.end('two'), 5); }
  });
}).listen(0, '127.0.0.1', () => {
  const port = srv.address().port, seen = (r) => [r.statusCode, r.statusMessage, r.headers['content-length'], r.headers['transfer-encoding'], r.headers['set-cookie']];
  http.get('http://127.0.0.1:' + port + '/chunks', (r) => {
    let t = ''; r.setEncoding('utf8'); r.on('data', (d) => t += d).on('end', () => {
      console.log(seen(r), t, r.complete);
      const q = http.request({ host: '127.0.0.1', port, path: '/len', method: 'POST', headers: { 'X-Y': 'z' } }, (r) => {
        let t = ''; r.on('data', (d) => t += d).on('end', () => {
          console.log(seen(r), t);
          http.get({ port: 1, host: '127.0.0.1' }).on('error', (e) => { console.log(e.code, e.message); srv.close(() => console.log('closed')); });
        });
      });
      q.write('ab'); q.end('cd');
    });
  });
});
` } },
  httpupgrade: { files: { 'main.js': `
const http = require('http');
const srv = http.createServer((req, res) => res.end('plain')).on('upgrade', (req, sock, head) => {
  console.log('server upgrade', req.method, req.url, req.headers.upgrade, req.upgrade, head.toString());
  sock.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: echo\\r\\nConnection: Upgrade\\r\\n\\r\\nwelcome;');
  sock.on('data', (d) => sock.write(d.toString().toUpperCase())).on('end', () => { console.log('server end'); sock.end(); });
}).listen(0, '127.0.0.1', () => {
  const port = srv.address().port;
  http.get({ host: '127.0.0.1', port, path: '/' }, (r) => { r.on('data', (d) => console.log('plain', String(d))).on('end', () => {
    const q = http.request({ host: '127.0.0.1', port, path: '/ws?x=1', headers: { Connection: 'Upgrade', Upgrade: 'echo' } });
    q.on('upgrade', (res, sock, head) => {
      console.log('client upgrade', res.statusCode, res.statusMessage, res.headers.upgrade, res.headers.connection);
      let got = head.toString();
      sock.on('data', (d) => { got += d; if (got.endsWith('HELLO')) { console.log(got); sock.end(); srv.close(() => console.log('closed')); } });
      sock.write('hello');
    });
    q.end('early');
  }); });
});
` } },
  bufferstatics: { files: { 'main.js': `
// safer-buffer's way (under iconv-lite, under Express): Buffer's statics copied by for..in.
const copy = {}; for (const k in Buffer) copy[k] = Buffer[k];
console.log(Object.keys(Buffer), copy.isBuffer(Buffer.from('x')), copy.concat([Buffer.of(1, 2), copy.from('a')]));
` } },
  httphead: { files: { 'main.js': `
// The head as Node fixes it: writeHead (which on-headers wraps, for morgan) runs for implicit heads too.
const net = require('net'), http = require('http');
const srv = http.createServer((req, res) => {
  const wh = res.writeHead;
  res.writeHead = function (...a) { console.log(req.url, 'writeHead', a[0], this.headersSent, !!this._header); return wh.apply(this, a); };
  if (req.url === '/a') { res.end('hi'); console.log(req.url, 'after', res.headersSent, typeof res._header); }
  else if (req.url === '/b') { res._implicitHeader(); console.log(req.url, res.headersSent); res.write('ab'); res.end('c'); }
  else { res.writeHead(204); try { res.setHeader('X', '1'); } catch (e) { console.log(req.url, e.code); } res.end(); }
});
srv.listen(0, '127.0.0.1', async () => {
  for (const p of ['/a', '/b', '/c']) await new Promise((ok) => {               // one connection each: no pipelining
    const c = net.connect(srv.address().port, '127.0.0.1'); let out = '';
    c.on('data', (d) => out += d).on('end', () => { console.log(out.replace(/Date: .*\\r\\n/g, '').split('\\r\\n')); ok(); });
    c.end('GET ' + p + ' HTTP/1.1\\r\\nHost: x\\r\\nConnection: close\\r\\n\\r\\n');
  });
  srv.close();
});
` } },
  // What ws and @fastify/websocket ask of node's own objects: the streams' state (_readableState,
  // _writableState) and a ServerResponse given its socket by hand (assignSocket) on an upgrade.
  streamstate: { files: { 'main.js': `
const { Readable, Writable, Duplex } = require('stream'), http = require('http'), net = require('net');
const w = new Writable({ highWaterMark: 4, write(c, e, cb) { setTimeout(cb, 5); } });
const ws = () => { const s = w._writableState; return [s.length, s.needDrain, s.finished, s.errorEmitted, s.objectMode, s.highWaterMark].join(); };
console.log('w0', ws(), w.write('abcdef'), ws());
w.end(() => { console.log('w1', ws()); readable(); });
function readable() {
const r = new Readable({ objectMode: true, read() {} }); r.push(1); r.push(2);
const rs = () => { const s = r._readableState; return [s.length, s.endEmitted, s.objectMode, s.ended].join(); };
console.log('r0', rs(), 'writable has no _readableState:', w._readableState === undefined);
r.push(null); r.on('data', () => {}); r.on('end', () => setTimeout(() => { console.log('r1', rs()); serve(); }));
}
const d = new Duplex({ read() {}, write(c, e, cb) { cb(); } });
console.log('duplex', typeof d._readableState, typeof d._writableState);
const e = new Writable({ write(c, en, cb) { cb(new Error('no')); } }); e.on('error', () => console.log('errorEmitted', e._writableState.errorEmitted)); e.write('x');
function serve() {
const srv = http.createServer().on('upgrade', (q, sock, head) => {
  const res = new http.ServerResponse(q);
  res.on('socket', (s) => console.log('socket event', s === sock));
  res.assignSocket(sock);
  console.log('assigned', res.socket === sock, sock._httpMessage === res);
  res.detachSocket(sock);
  console.log('detached', res.socket, sock._httpMessage);
  sock.end('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: x\\r\\nConnection: Upgrade\\r\\n\\r\\n'); srv.close();
}).listen(0, '127.0.0.1', () => {
  const c = net.connect(srv.address().port, '127.0.0.1', () => c.write('GET / HTTP/1.1\\r\\nHost: x\\r\\nConnection: Upgrade\\r\\nUpgrade: x\\r\\n\\r\\n'));
  let b = ''; c.on('data', (x) => b += x).on('end', () => console.log(JSON.stringify(b)));
});
}
` } },
  pbkdf2: { files: { 'main.js': `
const crypto = require('crypto');
console.log(crypto.pbkdf2Sync('password', 'salt', 1, 20, 'sha1').toString('hex'));
console.log(crypto.pbkdf2Sync('passwordPASSWORDpassword', 'saltSALTsaltSALTsaltSALTsaltSALTsalt', 4096, 25, 'sha1').toString('hex'));
console.log(crypto.pbkdf2Sync(Buffer.alloc(100, 7), 'salt', 50, 70, 'sha256').toString('base64'));
crypto.pbkdf2('pw', Buffer.from('s'), 1000, 64, 'sha512', (err, key) => console.log('async', err, key.length, key.toString('hex').slice(0, 32)));
console.log('sync first');
` } },
  fetchglobal: { files: { 'main.js': `
const http = require('http'), zlib = require('zlib');
const h = new Headers([['B', ' 2 '], ['a', '1'], ['set-cookie', 'x=1'], ['Set-Cookie', 'y=2'], ['a', '3']]);
console.log([...h], h.get('A'), h.get('set-cookie'), h.getSetCookie(), h.has('b'), h.get('zz'));
h.delete('a'); h.set('c', 'v'); console.log([...h.keys()], [...h.values()]);
try { h.append('bad name', 'x'); } catch (e) { console.log(e.name); }
const srv = http.createServer((q, r) => {
  let b = ''; q.on('data', (c) => b += c); q.on('end', () => {
    const u = q.url;
    if (u === '/json') { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ hello: 'world', n: 42 })); }
    else if (u === '/echo') r.end([q.method, q.headers['content-type'] || '-', q.headers['content-length'] || '-', b].join('|'));
    else if (u === '/hdrs') r.end(['accept', 'accept-language', 'sec-fetch-mode', 'user-agent', 'accept-encoding', 'x-mine'].map((k) => k + '=' + q.headers[k]).join(' '));
    else if (u === '/r302') { r.writeHead(302, { location: '/json' }); r.end(); }
    else if (u === '/r303') { r.writeHead(303, { location: '/echo' }); r.end(); }
    else if (u === '/r307') { r.writeHead(307, { location: '/echo' }); r.end(); }
    else if (u === '/loop') { r.writeHead(302, { location: '/loop' }); r.end(); }
    else if (u === '/gzip') { r.writeHead(200, { 'content-encoding': 'gzip' }); r.end(zlib.gzipSync('compressed body '.repeat(20))); }
    else if (u === '/deflate') { r.writeHead(200, { 'content-encoding': 'deflate' }); r.end(zlib.deflateSync('deflated')); }
    else if (u === '/stream') { r.write('one,'); setTimeout(() => { r.write('two,'); setTimeout(() => r.end('three'), 20); }, 20); }
    else if (u === '/slow') { setTimeout(() => r.end('late'), 2000); }
    else if (u === '/cookies') { r.setHeader('set-cookie', ['a=1', 'b=2']); r.setHeader('x-z', 'z'); r.end(''); }
    else { r.statusCode = 404; r.statusMessage = 'Nope'; r.end('missing'); }
  });
}).listen(0, '127.0.0.1', async () => {
  const base = 'http://127.0.0.1:' + srv.address().port;
  let r = await fetch(base + '/json');
  console.log(r.status, r.ok, r.statusText, r.type, r.redirected, r.url === base + '/json', r.headers.get('content-type'), await r.json(), r.bodyUsed);
  try { await r.text(); } catch (e) { console.log(e.name, e.message); }
  console.log(await (await fetch(base + '/echo', { method: 'POST', body: 'hi there' })).text());
  console.log(await (await fetch(base + '/echo', { method: 'put', body: new URLSearchParams({ a: 1, b: 'x y' }) })).text());
  console.log(await (await fetch(base + '/echo', { method: 'PATCH', body: new Uint8Array([65, 66, 67]), headers: { 'content-type': 'app/x' } })).text());
  console.log(await (await fetch(base + '/echo', { method: 'POST' })).text());
  console.log(await (await fetch(new Request(base + '/hdrs', { headers: { 'X-Mine': 'yes' } }))).text());
  r = await fetch(base + '/r302'); console.log(r.status, r.redirected, r.url === base + '/json', (await r.json()).n);
  console.log(await (await fetch(base + '/r303', { method: 'POST', body: 'dropped' })).text());
  console.log(await (await fetch(base + '/r307', { method: 'POST', body: 'kept' })).text());
  r = await fetch(base + '/r302', { redirect: 'manual' }); console.log(r.status, r.headers.get('location'));
  try { await fetch(base + '/r302', { redirect: 'error' }); } catch (e) { console.log(e.name, e.message); }
  try { await fetch(base + '/loop'); } catch (e) { console.log(e.name, e.message, e.cause && e.cause.message); }
  console.log((await (await fetch(base + '/gzip')).text()).length, await (await fetch(base + '/deflate')).text());
  r = await fetch(base + '/stream'); const parts = []; for await (const c of r.body) parts.push(Buffer.from(c).toString()); console.log(parts.join('').split(','));
  r = await fetch(base + '/stream'); const rd = r.body.getReader(); let all = ''; for (;;) { const { value, done } = await rd.read(); if (done) break; all += Buffer.from(value); } console.log(all);
  r = await fetch(base + '/nope'); console.log(r.status, r.ok, r.statusText, await r.text());
  r = await fetch(base + '/cookies'); console.log(r.headers.getSetCookie(), r.headers.get('x-z'));
  r = await fetch(base + '/json'); const c2 = r.clone(); console.log((await r.json()).hello, (await c2.text()).length);
  console.log(await (await fetch(base + '/hdrs', { method: 'HEAD' })).text() === '');
  const ac = new AbortController(); const p = fetch(base + '/slow', { signal: ac.signal }); setTimeout(() => ac.abort(), 30);
  try { await p; } catch (e) { console.log('aborted:', e.name); }
  try { await fetch(base + '/json', { signal: AbortSignal.abort() }); } catch (e) { console.log('pre-aborted:', e.name); }
  try { await fetch('http://127.0.0.1:1/'); } catch (e) { console.log(e.name, e.message); }
  try { await fetch('/relative'); } catch (e) { console.log(e.name, e.message); }
  try { await fetch(base + '/json', { method: 'GET', body: 'x' }); } catch (e) { console.log(e.name, e.message); }
  r = await fetch('data:text/plain;base64,aGVsbG8='); console.log(r.status, r.headers.get('content-type'), await r.text());
  const rs = new Response('abc', { status: 201, statusText: 'Made', headers: { 'X-A': '1' } });
  console.log(rs.status, rs.statusText, rs.ok, rs.headers.get('content-type'), rs.headers.get('x-a'), await rs.text(), rs.bodyUsed);
  console.log(Response.json({ a: 1 }).headers.get('content-type'), await Response.json([1, 2]).text(), Response.redirect('http://a.b/c', 301).headers.get('location'), Response.error().type, Response.error().status);
  console.log(new Uint8Array(await new Response(new Uint8Array([1, 2, 3])).arrayBuffer()), (await new Response('xyz').bytes()).length, await new Response(null).text() === '', new Response(null).body);
  try { new Response('x', { status: 204 }); } catch (e) { console.log(e.name); }
  try { new Response('x', { status: 99 }); } catch (e) { console.log(e.name); }
  const rq = new Request('http://a.b/c?d', { method: 'post', body: '{}', headers: { 'content-type': 'application/json' } });
  console.log(rq.method, rq.url, rq.headers.get('content-type'), await rq.clone().json(), await rq.text(), rq.bodyUsed);
  console.log(typeof fetch, fetch.name, typeof ReadableStream, Object.prototype.toString.call(new Headers()));
  srv.close();
});
` } },
  clustersetup: { files: { 'main.js': `
// What a process manager does first (pm2's God.js): settings for the workers it may fork.
const cluster = require('cluster');
cluster.on('setup', (s) => console.log('setup', s.exec.replace(__dirname, '.'), s.silent));
cluster.setupMaster({ exec: __dirname + '/w.js', silent: true });
console.log(cluster.isPrimary, cluster.isMaster, cluster.isWorker, cluster.settings.exec.replace(__dirname, '.'), typeof cluster.setupPrimary, Object.keys(cluster.workers).length);
` } },
  callsites: { files: { 'main.js': `
// What pino and its like ask to find the file that called them (pino resolves a transport from there).
const util = require('util'), { createRequire } = require('module');
const viaApi = require('./lib/who.js').api();
console.log(typeof util.getCallSites, viaApi.slice(0, 1).map((s) => s.scriptName.replace(__dirname, '.')), viaApi.every((s) => typeof s.lineNumber === 'number' && typeof s.functionName === 'string'));
console.log('only the program and node itself:', viaApi.every((s) => s.scriptName.startsWith(__dirname) || s.scriptName.startsWith('node:')));
const viaV8 = require('./lib/who.js').v8();
console.log(viaV8.map((f) => f && f.replace(__dirname, '.')));
console.log(createRequire(viaV8[0]).resolve('./lib/who.js').replace(__dirname, '.'));
`, 'lib/who.js': `
const util = require('util');
exports.api = () => util.getCallSites().slice(1);
exports.v8 = () => { const o = Error.prepareStackTrace; Error.prepareStackTrace = (_, s) => s; const st = new Error().stack; Error.prepareStackTrace = o; return st.slice(1, 2).map((c) => c.getFileName()); };
` } },
  messagechannel: { files: { 'main.js': `
const { MessageChannel, MessagePort, receiveMessageOnPort, isMainThread, setEnvironmentData, getEnvironmentData } = require('worker_threads');
const { port1, port2 } = new MessageChannel();
console.log(isMainThread, port1 instanceof MessagePort, typeof port1.postMessage);
port1.postMessage({ a: [1, 2], m: new Map([['k', 1]]) });
console.log('sync', receiveMessageOnPort(port2), receiveMessageOnPort(port2));
const o = { x: 1 }; port1.postMessage(o); o.x = 2;
port2.on('message', (m) => { console.log('got', m); if (m === 'last') port2.close(); });
port1.postMessage('second'); port1.postMessage('last');
port2.on('close', () => console.log('closed'));
setEnvironmentData('k', 'v'); console.log(getEnvironmentData('k'));
console.log('posted');
` } },
  hashlengths: { files: { 'main.js': `
// Every length across the block and padding edges (SHA-512's 112 and 128), and a megabyte.
const c = require('crypto');
for (const a of ['sha512', 'sha256', 'sha1', 'md5']) {
  const all = c.createHash('sha256');
  for (let n = 0; n <= 300; n++) { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = (i * 131 + n * 7) & 255; all.update(c.createHash(a).update(b).digest()); }
  const big = Buffer.alloc(1 << 20); for (let i = 0; i < big.length; i++) big[i] = (i * 2654435761) >>> 24;
  console.log(a, all.digest('hex'), c.createHash(a).update(big).digest('base64'), c.createHmac(a, 'k').update(big).digest('hex').slice(0, 16));
}
` } },
  workers: { files: { 'main.js': `
// worker_threads: a thread that shares memory with its parent -- workerData, messages both ways, Atomics,
// a parent spinning on Atomics.wait while its worker writes (pino's thread-stream at its end), an error.
const { Worker, isMainThread, threadId } = require('worker_threads');
const sab = new SharedArrayBuffer(16), ia = new Int32Array(sab);
console.log('main', isMainThread, threadId);
const w = new Worker('./w.js', { workerData: { sab, n: 5 } });
let online = false; w.on('online', () => { online = true; });
// at once, before the thread has run: a wait for it (pino's flush when a program ends as it starts)
let first = 0; while (Atomics.load(ia, 3) !== 1 && first++ < 20) Atomics.wait(ia, 3, 0, 100);
console.log('started', Atomics.load(ia, 3), first < 20);
w.on('message', (m) => {
  console.log('from worker', JSON.stringify(m));
  if (m[0] === 'ready') { Atomics.store(ia, 1, 42); Atomics.notify(ia, 1); w.postMessage({ hi: 1 }); }
  if (m && m.done) {
    // spin as thread-stream's flushSync does: the worker moves ia[2]
    w.postMessage('spin');
    let spins = 0; while (Atomics.load(ia, 2) !== 7 && spins++ < 20) Atomics.wait(ia, 2, 0, 100);
    console.log('spun', Atomics.load(ia, 2), spins < 20);
  }
});
w.on('error', (e) => console.log('error', e.message, e instanceof Error));
w.on('exit', (c) => console.log('exit', c, Atomics.load(ia, 0), online));
`, 'w.js': `
const { parentPort, workerData, isMainThread, threadId } = require('worker_threads');
const ia = new Int32Array(workerData.sab);
Atomics.store(ia, 3, 1); Atomics.notify(ia, 3);
Atomics.add(ia, 0, workerData.n);
parentPort.postMessage(['ready', isMainThread, threadId, workerData.n, typeof process.env.MIRAGE_NODE_THREAD, Buffer.from(workerData.sab).length]);   // its own output would race the parent's
parentPort.on('message', (m) => {
  if (m === 'spin') { setTimeout(() => { require('fs').writeSync(1, 'worker writes while parent spins\\n'); Atomics.store(ia, 2, 7); Atomics.notify(ia, 2); setTimeout(() => { throw new Error('boom'); }, 10); }, 30); return; }
  parentPort.postMessage({ got: m, v: Atomics.load(ia, 1), done: true });
});
` } },
  workerkinds: { files: { 'main.js': `
// A worker from code (eval), one that exits with its code, one terminated, an ES module, an ArrayBuffer
// transferred and back, a bad path, one unref()d that keeps nothing alive.
const { Worker } = require('worker_threads');
const path = require('path');
const step = (i) => new Promise((res) => {
  if (i === 0) { const w = new Worker(\`const { parentPort, workerData } = require('worker_threads'); parentPort.postMessage([workerData * 2, process.argv.length, typeof __filename]);\`, { eval: true, workerData: 21, argv: ['a', 'b'] });
    w.on('message', (m) => console.log('eval', JSON.stringify(m))); w.on('exit', (c) => { console.log('eval exit', c); res(); }); }
  if (i === 1) { const w = new Worker('./exit3.js'); w.on('exit', (c) => { console.log('exit3', c); res(); }); }
  if (i === 2) { const w = new Worker('./forever.js'); w.on('online', () => w.terminate().then((c) => { console.log('terminated', c); res(); })); }
  if (i === 3) { const w = new Worker(new URL('file://' + path.join(__dirname, 'esm.mjs'))); w.on('message', (m) => console.log('esm', m)); w.on('exit', (c) => { console.log('esm exit', c); res(); }); }
  if (i === 4) { const ab = new ArrayBuffer(8); new Uint8Array(ab)[0] = 9; const w = new Worker('./echo.js'); w.postMessage(ab, [ab]); console.log('transferred', ab.byteLength);
    w.once('message', (m) => { console.log('echo', new Uint8Array(m)[0]); w.terminate(); }); w.on('exit', () => res()); }
  if (i === 5) { try { new Worker('w.js'); } catch (e) { console.log(e.code); } res(); }
  if (i === 6) { const w = new Worker('./forever.js'); w.unref(); console.log('unref'); res(); }
});
(async () => { for (let i = 0; i < 7; i++) await step(i); console.log('end'); })();
`, 'exit3.js': 'process.exit(3)\n', 'forever.js': 'setInterval(() => {}, 1000)\n',
    'esm.mjs': `import { parentPort } from 'worker_threads'; parentPort.postMessage(import.meta.url.endsWith('esm.mjs'));
`, 'echo.js': `require('worker_threads').parentPort.on('message', (m) => require('worker_threads').parentPort.postMessage(m, [m]))
` } },
  readpipe: { files: { 'main.js': `
// fs.read of a pipe with nothing in it yet (Go's WebAssembly reads its stdin so: esbuild-wasm's service)
// waits without holding the program: its other callbacks, file reads, timers, go on meanwhile.
const { spawn } = require('child_process');
const c = spawn(process.execPath, ['child.js'], { stdio: ['pipe', 'pipe', 'inherit'] });
let out = '';
c.stdout.on('data', (d) => { out += d; if (out.endsWith('ready\\n')) c.stdin.end('hello'); });
c.on('close', (code) => console.log(out + 'child exit ' + code));
`, 'child.js': `
const fs = require('fs');
const b = Buffer.alloc(16);
fs.read(0, b, 0, 16, null, (err, n) => { console.log('stdin', err, n, b.toString('utf8', 0, n)); fs.read(0, b, 0, 16, null, (e2, n2) => console.log('end', e2, n2)); });
fs.readFile(__filename, 'utf8', (err, s) => { console.log('file', err, s.length > 10); setTimeout(() => console.log('ready'), 10); });
` } },
  modhooks: { files: { 'main.mjs': `
// module.register's hooks, async as tsx's are: a virtual module resolved, a .txt file loaded as a module,
// initialize's data with a port, the chain (the last registered first), and --import running it first.
import { register } from 'node:module';
import { MessageChannel } from 'node:worker_threads';
const { port1, port2 } = new MessageChannel();
port1.on('message', (m) => { console.log('from hooks:', m); port1.close(); });
register('./hooks.mjs', import.meta.url, { data: { tag: 'T', port: port2 }, transferList: [port2] });
register('./second.mjs', import.meta.url);
const v = await import('virtual:answer');
console.log(v.default, v.twice(4));
const t = await import('./note.txt');
console.log(t.default);
console.log(typeof (await import('node:path')).join, globalThis.preloaded);
`, 'hooks.mjs': `
let tag;
export async function initialize(data) { tag = data.tag; data.port.postMessage('ready ' + tag); }
export async function resolve(spec, ctx, next) {
  if (spec === 'virtual:answer') return { url: 'file:///virtual/answer.mjs', shortCircuit: true };
  return next(spec, ctx);
}
export async function load(url, ctx, next) {
  await new Promise((r) => setTimeout(r, 5));
  if (url === 'file:///virtual/answer.mjs') return { format: 'module', source: 'export default 42; export const twice = (n) => n * 2;', shortCircuit: true };
  if (url.endsWith('.txt')) { const r = await next(url, { ...ctx, format: 'module' }); return { format: 'module', source: 'export default ' + JSON.stringify(tag + ':' + String(r.source).trim()) }; }
  return next(url, ctx);
}
`, 'second.mjs': `
export async function load(url, ctx, next) { const r = await next(url, ctx); if (url.endsWith('.txt')) r.source = String(r.source).replace('hello', 'HELLO'); return r; }
`, 'note.txt': 'hello hooks\n', 'pre.mjs': 'globalThis.preloaded = "pre";\n' }, args: ['--import', './pre.mjs', 'main.mjs'], runFile: false },
  portref: { files: { 'main.js': `
// A MessagePort with a 'message' listener keeps the program alive until it is closed or unref()d, as
// tinypool's pool waits on one for a forked worker's answer; ref() after unref() holds it again.
const { MessageChannel } = require('worker_threads');
const a = new MessageChannel(), b = new MessageChannel();
a.port1.on('message', (m) => { console.log('a got', m); a.port1.close(); });
setTimeout(() => a.port2.postMessage('late'), 50);
b.port1.on('message', () => {}); b.port1.unref();
const c = new MessageChannel(); c.port1.on('message', (m) => { console.log('c got', m); c.port1.close(); }); c.port1.unref(); c.port1.ref();
setTimeout(() => c.port2.postMessage('later'), 80);
process.on('exit', () => console.log('exit', b.port1.hasRef(), a.port1.hasRef()));
` } },
  legacybinding: { files: { 'main.js': `
// process.binding: the built-in modules' names (yarn 1 lists them, as below), buffer's limits; another, Node's error.
const names = Object.keys(process.binding('natives')).filter((x) => !/^_|^internal|\\//.test(x));
console.log(['fs', 'path', 'http', 'zlib', 'worker_threads'].every((m) => names.includes(m)), names.includes('internal/util'));
console.log(process.binding('buffer').kMaxLength === require('buffer').kMaxLength, typeof process.binding('constants').os.signals.SIGINT);
try { process.binding('nope'); } catch (e) { console.log(e.message); }
` } },
  fsstreamclass: { files: { 'main.js': `
// fs.ReadStream and fs.WriteStream: functions a stream is an instance of, callable on a new object (graceful-fs
// does so), with their path, fd and counts.
const fs = require('fs');
function Mine(p, o) { return fs.WriteStream.apply(this, arguments); }
Mine.prototype = Object.create(fs.WriteStream.prototype);
const w = new Mine('out.txt');
console.log(typeof fs.ReadStream, typeof fs.WriteStream, w instanceof fs.WriteStream, w instanceof require('stream').Writable, w.path);
w.end('hello streams', () => {
  const r = fs.createReadStream('out.txt', { encoding: 'utf8' });
  let s = '';
  r.on('data', (c) => (s += c)).on('end', () => console.log(r instanceof fs.ReadStream, s, r.bytesRead, w.bytesWritten, typeof fs.ReadStream.prototype.close));
});
` } },
  autodestroy: { files: { 'main.js': `
// autoDestroy: false keeps a stream alive past its end (got 11's Request, under yarn 4, takes its destruction
// for an abort); by default it is destroyed.
const { Readable, Duplex } = require('stream');
const keep = new Duplex({ autoDestroy: false, read() {}, write(c, e, cb) { cb(); } });
const dflt = new Readable({ read() {} });
for (const s of [keep, dflt]) { s.on('data', () => {}); s.push('x'); s.push(null); }
setTimeout(async () => {
  console.log(keep.destroyed, dflt.destroyed, keep.readableEnded);
  const it = new Readable({ autoDestroy: false, read() {} }); it.push('a'); it.push('b'); it.push(null);
  let all = ''; for await (const c of it) all += c;
  console.log(all, it.destroyed);
}, 20);
` } },
  dataurl: { files: { 'main.mjs': `
// data: URL modules (Vite's dev server imports one): JavaScript percent-encoded and base64, importing a
// built-in; JSON with its attribute; import.meta; another type refused.
const code = "import { sep } from 'node:path'; export const v = 6 * 7; export default sep; export const meta = [typeof import.meta.filename, import.meta.url.slice(0, 22)];";
const a = await import('data:text/javascript,' + encodeURIComponent(code));
const b = await import('data:text/javascript;base64,' + Buffer.from('export default "b64";').toString('base64'));
const j = await import('data:application/json,{"x":[1,2]}', { with: { type: 'json' } });
console.log(a.v, a.default, a.meta, b.default, j.default.x);
console.log(a === await import('data:text/javascript,' + encodeURIComponent(code)));
try { await import('data:text/plain,hello'); } catch (e) { console.log(e.code); }
` } },
  netifaces: { files: { 'main.js': `
// os.networkInterfaces: a loopback, and a way out (yarn 1 calls a machine with loopback only offline).
const all = Object.values(require('os').networkInterfaces()).flat();
console.log(all.some((i) => i.internal && i.family === 'IPv4' && i.address === '127.0.0.1' && i.cidr === '127.0.0.1/8'), all.some((i) => !i.internal && i.family === 'IPv4'));
` } },
  cjsreexport: { files: { 'main.mjs': `
// Named imports of CommonJS that re-exports another module with Object.keys(x).forEach (vue's dist, as
// Nuxt's build imports it; Babel's export *): cjs-module-lexer's re-export forms
import { inject, hasInjectionContext, compile } from 'v';
import * as ns from 'v';
import { fromBabel, other } from 'b';
console.log(inject(), hasInjectionContext(), compile(), Object.keys(ns).sort().join(), fromBabel, other);
`,
  'node_modules/v/package.json': '{"name":"v","exports":{".":{"import":{"node":"./index.mjs"},"require":"./index.js"}}}',
  'node_modules/v/index.mjs': "export * from './index.js'\n",
  'node_modules/v/index.js': "'use strict'\nif (process.env.NODE_ENV === 'production') {\n  module.exports = require('./dist/v.prod.js')\n} else {\n  module.exports = require('./dist/v.js')\n}\n",
  'node_modules/v/dist/v.js': `'use strict';
Object.defineProperty(exports, '__esModule', { value: true });
var compilerDom = require('rd/compiler');
var runtimeDom = require('rd');
function compile() { return 'compiled'; }
exports.compile = compile;
Object.keys(runtimeDom).forEach(function (k) {
  if (k !== 'default' && !Object.prototype.hasOwnProperty.call(exports, k)) exports[k] = runtimeDom[k];
});
`,
  'node_modules/v/dist/v.prod.js': "module.exports = require('./v.js');\n",
  'node_modules/rd/package.json': '{"name":"rd","main":"index.js"}',
  'node_modules/rd/compiler.js': 'exports.parse = 1;\n',
  'node_modules/rd/index.js': "var runtimeCore = require('./core');\nexports.render = () => 'render';\nObject.keys(runtimeCore).forEach(function (k) {\n  if (k !== 'default' && !Object.prototype.hasOwnProperty.call(exports, k)) exports[k] = runtimeCore[k];\n});\n",
  'node_modules/rd/core.js': "exports.inject = () => 'inject';\nexports.hasInjectionContext = () => false;\n",
  'node_modules/b/package.json': '{"name":"b","main":"index.js"}',
  'node_modules/b/index.js': `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
var _exportNames = { other: true };
exports.other = 'other';
var _lib = require("./lib");
Object.keys(_lib).forEach(function (key) {
  if (key === "default" || key === "__esModule") return;
  if (Object.prototype.hasOwnProperty.call(_exportNames, key)) return;
  if (key in exports && exports[key] === _lib[key]) return;
  Object.defineProperty(exports, key, { enumerable: true, get: function () { return _lib[key]; } });
});
`,
  'node_modules/b/lib.js': "exports.fromBabel = 'babel';\n",
} },
  inspector: { files: { 'main.js': `
// inspector with no debugger attached (Next.js's build prints url() in its banner)
const inspector = require('inspector');
console.log(inspector.url(), typeof inspector.Session, typeof inspector.console.log, typeof inspector.close);
try { inspector.waitForDebugger(); } catch (e) { console.log(e.code, e.message); }
const s = new inspector.Session();
try { s.post('Runtime.evaluate', { expression: '1' }); } catch (e) { console.log(e.code, e.message); }
console.log(s instanceof require('events'), typeof require('inspector/promises').Session, typeof require('node:inspector').url);
` } },
  vmglobal: { files: { 'main.js': `
// globalThis inside a vm context is the context (Next.js reads its client reference manifests with
// runInNewContext); module.findSourceMap with no source maps enabled
const vm = require('vm');
const ctx = {};
vm.runInNewContext('globalThis.__M = (globalThis.__M || {}); globalThis.__M["/page"] = { id: 1 }; globalThis.kind = typeof globalThis.Array; seen = typeof globalThis.__M', ctx);
console.log(JSON.stringify(ctx), typeof globalThis.__M);
const c2 = vm.createContext({ k: 5 });
console.log(vm.runInContext('globalThis.k + k', c2), vm.runInContext('typeof globalThis.JSON.stringify', c2), vm.runInContext('globalThis.k = 7; k', c2), c2.k);
console.log(vm.runInNewContext('typeof globalThis.globalThis', {}), new vm.Script('globalThis.y = 3').runInNewContext({}) );
console.log(typeof require('module').findSourceMap, require('module').findSourceMap(__filename));
` } },
  fetchiter: { files: { 'main.js': `
// A Response whose body is an async iterable (Astro's dev server answers with one): a stream with a reader;
// Web Crypto's subtle (Astro's dev server and build make a key), the loop alive until its calls settle
async function* gen() { yield new TextEncoder().encode('one '); yield new TextEncoder().encode('two'); }
(async () => {
  const r = new Response(gen(), { headers: { 'content-type': 'text/html' } });
  console.log(typeof r.body.getReader, r.headers.get('content-type'));
  const rd = r.body.getReader(); let s = '';
  for (;;) { const { done, value } = await rd.read(); if (done) break; s += new TextDecoder().decode(value); }
  console.log(JSON.stringify(s), await new Response(gen()).text());
  const { subtle } = globalThis.crypto;
  const key = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const iv = new Uint8Array(12), ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode('secret'));
  console.log(key.type, key.algorithm.name, ct.byteLength, new TextDecoder().decode(await subtle.decrypt({ name: 'AES-GCM', iv }, key, ct)));
  console.log(Buffer.from(await subtle.digest('SHA-256', new TextEncoder().encode('abc'))).toString('hex'));
  const jwk = await subtle.exportKey('jwk', key), raw = await subtle.exportKey('raw', key);
  console.log(jwk.kty, jwk.alg, jwk.k.length, Object.keys(jwk).sort().join(), raw instanceof ArrayBuffer, raw.byteLength, Buffer.from(raw).toString('base64url') === jwk.k);
  console.log(require('crypto').webcrypto.subtle === subtle, typeof require('crypto').subtle.importKey);
})();
` } },
  streampump: { files: { 'main.js': `
// React Router's server answer: a PassThrough with a final of its own, read through a ReadableStream whose
// pull only resumes it (@react-router/node's StreamPump); the stream ends and the timers still run
const { PassThrough, Transform } = require('stream');
const log = [];
const body = new PassThrough({ final(cb) { log.push('final'); cb(); } });
body.on('prefinish', () => log.push('prefinish')); body.on('finish', () => log.push('finish')); body.on('end', () => log.push('end'));
let pulls = 0, ctl;
const rs = new ReadableStream({
  start(c) { ctl = c; body.on('data', (b) => { c.enqueue(new Uint8Array(b)); body.pause(); }); body.once('end', () => c.close()); },
  pull() { pulls++; body.resume(); },
});
let ticks = 0; const iv = setInterval(() => ticks++, 1);
setTimeout(() => { body.write('<html>'); setTimeout(() => { body.write('<body>hi</body>'); body.end('</html>'); }, 5); }, 5);
new Response(rs).text().then((t) => {
  clearInterval(iv);
  console.log(t, log.join(), pulls < 50, ticks > 0);
  const t2 = new Transform({ transform(c, e, cb) { cb(null, String(c).toUpperCase()); }, flush(cb) { cb(null, '!'); }, final(cb) { cb(); } });
  let out = ''; t2.on('data', (c) => { out += c; }); t2.on('end', () => console.log(out)); t2.end('abc');
});
` } },
  nodeoptions: { files: { 'main.js': `
// NODE_OPTIONS: its --require before the command line's (yarn's PnP runs through it), quotes, not in execArgv
const { spawnSync } = require('child_process');
const run = (opts, args) => { const r = spawnSync(process.execPath, args, { env: { ...process.env, NODE_OPTIONS: opts }, encoding: 'utf8' }); return [r.status, r.stdout, r.stderr.split('\\n')[0].replace(/^[^:]*node: /, 'node: ')]; };
console.log(run('--require "./pre x.js" --no-warnings', ['-r', './pre2.js', 'show.js', 'a']));
console.log(run('  -r   ./pre2.js  ', ['-e', 'console.log(1)']));
console.log(run('--require=./pre2.js --no-deprecation', ['-p', 'process.noDeprecation']));
console.log(run('--eval 1', ['-e', '0']));
console.log(run('', ['-e', 'console.log(2)']));
`, 'pre x.js': `console.log('preloaded', process.argv.length, require('path').basename(__filename), module.parent && module.parent.id);
`, 'pre2.js': `console.log('second', process.argv.length);
`, 'show.js': `console.log(process.execArgv, process.argv.slice(2));
` } },
  fswritev: { files: { 'main.js': `
// fs.writev and readv, sync and with a callback (tar's fs-minipass writes with writev; Yarn 4 unpacks with it)
const fs = require('fs'), fd = fs.openSync('v.txt', 'w+');
console.log(fs.writevSync(fd, [Buffer.from('hello '), Buffer.from('vectored '), new Uint8Array([119, 111, 114, 108, 100])]));
console.log(fs.writevSync(fd, [Buffer.from('HE')], 0), fs.readFileSync('v.txt', 'utf8'));
const a = Buffer.alloc(5), b = Buffer.alloc(30);
console.log(fs.readvSync(fd, [a, b], 0), a.toString(), b.toString().replace(/\\0+$/, ''), typeof fs.promises.writev);
fs.writev(fd, [Buffer.from('!'), Buffer.from('?')], 20, (e, n, bufs) => {
  console.log(e, n, bufs.length, fs.readFileSync('v.txt', 'utf8'));
  fs.readv(fd, [Buffer.alloc(3)], 6, (e2, m, got) => { console.log(e2, m, got[0].toString()); fs.closeSync(fd); });
});
` } },
  ttyproto: { files: { 'main.js': `
// tty's WriteStream as a class, its prototype's methods (tsx asks WriteStream.prototype.hasColors()).
const tty = require('tty'), P = tty.WriteStream.prototype;
console.log(typeof tty.WriteStream, typeof tty.ReadStream.prototype.setRawMode, P.hasColors(), P.getColorDepth());
console.log(P.hasColors(256, { TERM: 'xterm-256color' }), P.getColorDepth({ COLORTERM: 'truecolor' }), P.getColorDepth({ TERM: 'xterm' }), P.hasColors({ TERM: 'dumb' }));
` } },
  unrefpipes: { files: { 'main.js': `
// A child and its pipes unref()d hold the program no longer (esbuild's service): it ends.
// sees its stdin's end and ends too.
const { spawn } = require('child_process');
const c = spawn(process.execPath, ['-e', "process.stdin.on('data', () => {}); process.stdin.on('end', () => {})"], { stdio: ['pipe', 'pipe', 'inherit'] });
c.stdout.on('data', () => {});
c.unref(); c.stdin.unref(); c.stdout.unref();
setTimeout(() => console.log('parent done'), 20);
` } },
  workersync: { files: { 'main.js': `
// A synchronous call to a worker, as esbuild's transformSync and synckit make one: a MessagePort sent in
// workerData, the parent blocked in Atomics.wait while the worker answers on it, the answer taken by
// receiveMessageOnPort; an error with its properties; a port sent later in a message, listened to.
const { Worker, MessageChannel, receiveMessageOnPort } = require('worker_threads');
const { port1, port2 } = new MessageChannel();
port1.postMessage('queued before it left');
const w = new Worker('./w.js', { workerData: { port: port2, tag: 'x' }, transferList: [port2] });
const call = (args) => {
  const ia = new Int32Array(new SharedArrayBuffer(4));
  w.postMessage({ ia, args });
  console.log('wait', Atomics.wait(ia, 0, 0, 5000));
  const r = receiveMessageOnPort(port1);
  return r && r.message;
};
console.log(JSON.stringify(call([1, 2])));
const e = call(['bad']); console.log(e.reject instanceof Error, e.reject.message, Object.keys(e.reject).join(), e.big.constructor.name, e.big.length);
console.log(receiveMessageOnPort(port1));
const ch = new MessageChannel();
ch.port1.on('message', (m) => { console.log('later port', JSON.stringify(m)); ch.port1.close(); w.terminate(); });
w.postMessage({ later: ch.port2 }, [ch.port2]);
w.on('exit', (c) => console.log('exit', c));
`, 'w.js': `
const { parentPort, workerData } = require('worker_threads');
const port = workerData.port;
const first = [workerData.tag, typeof port.postMessage, require('worker_threads').receiveMessageOnPort(port).message];
parentPort.on('message', (m) => {
  if (m.later) { m.later.postMessage({ from: 'worker', n: 3 }); return; }
  if (m.args[0] === 'bad') port.postMessage({ reject: Object.assign(new TypeError('no'), { code: 'E_NO' }), big: Buffer.alloc(200000, 7) });
  else port.postMessage({ sum: m.args[0] + m.args[1], first });
  Atomics.add(m.ia, 0, 1); Atomics.notify(m.ia, 0);
});
` } },
  workerwait: { files: { 'main.js': `
// A worker waiting with Atomics.waitAsync (thread-stream 3.x and later) for what its parent writes.
const { Worker } = require('worker_threads');
const ia = new Int32Array(new SharedArrayBuffer(8));
const w = new Worker('./w.js', { workerData: ia });
w.on('message', (m) => {
  if (m === 'waiting') console.log('parent got waiting'), setTimeout(() => { Atomics.store(ia, 0, 1); console.log('notified', Atomics.notify(ia, 0)); }, 50);
  else console.log('worker saw', m);
});
w.on('exit', (c) => console.log('exit', c));
`, 'w.js': `
const { parentPort, workerData: ia } = require('worker_threads');
const keep = setInterval(() => {}, 3600000);                             // as thread-stream keeps its loop alive
const r = Atomics.waitAsync(ia, 0, 0);
r.value.then((v) => { parentPort.postMessage([v, Atomics.load(ia, 0)]); clearInterval(keep); });
parentPort.postMessage('waiting');
` } },
  promisifytimers: { files: { 'main.js': `
// promisify(setTimeout) is timers/promises' setTimeout (close-with-grace sleeps so): (ms, value), no callback.
const { promisify } = require('util');
const sleep = promisify(setTimeout), soon = promisify(setImmediate);
sleep(20, 'slept').then((v) => console.log(v, sleep === require('timers/promises').setTimeout));
soon('soon').then((v) => console.log(v));
` } },
  // fastify.inject (light-my-request): a ServerResponse called on another object and inherited from, its
  // _header (the head as sent) and _hasBody.
  callresponse: { files: { 'main.js': `
const http = require('http'), util = require('util'), EE = require('events'), { Writable } = require('stream');
// light-my-request (fastify.inject): its Response calls ServerResponse on itself and inherits from it
function R(req) { http.ServerResponse.call(this, req); this.mine = 1; this.assignSocket(new Writable({ write(c, e, cb) { cb(); } })); }
util.inherits(R, http.ServerResponse);
const q = (method) => ({ method, httpVersion: '1.1', httpVersionMajor: 1, httpVersionMinor: 1, headers: {} });
const r = new R(q('GET'));
console.log(r instanceof http.ServerResponse, r instanceof EE, r.statusCode, r.mine, r.headersSent);
r.setHeader('X-A', '1'); r.writeHead(201);
console.log(JSON.stringify(r._header.replace(/Date: .*\\r\\n/, 'Date: D\\r\\n')), r.headersSent, r._hasBody);
const h = new R(q('HEAD')); h.writeHead(200); console.log('head body', h._hasBody);
const n = new R(q('GET')); n.writeHead(204); console.log('204 body', n._hasBody);
class S extends http.ServerResponse { constructor(rq) { super(rq); this.s = 2; } }
const s = new S(q('GET')); console.log(s instanceof http.ServerResponse, s.s, http.ServerResponse.prototype.constructor === http.ServerResponse);
` } },
  // jest's environment (vm contexts), vitest's pool (EventEmitterAsyncResource), @hono/node-server (http2's classes).
  vmcontexts: { files: { 'main.js': `
const vm = require('vm'), events = require('events'), http2 = require('http2');
// jest's environment: a context, its global got by running 'this' in it, globals put on it, module wrappers run in it
const ctx = vm.createContext({ shared: 1 });
const g = vm.runInContext('this', ctx);
console.log(typeof g, vm.isContext(ctx), vm.isContext({}));
g.console = console; g.answer = 41; console.log('mirrored', ctx.answer);
const wrap = vm.runInContext('({ "Object.<anonymous>": function (module, exports) { module.exports = answer + shared; leaked = 7; } })', ctx, { filename: '/w/x.js' });
const m = {}; wrap['Object.<anonymous>'](m, {}); console.log(m.exports, ctx.leaked, typeof leaked);
console.log(new vm.Script('typeof answer + " " + typeof Math').runInContext(ctx), vm.runInNewContext('a * b', { a: 6, b: 7 }));
const f = vm.compileFunction('return a + answer', ['a'], { parsingContext: ctx }); console.log(f(1));
try { vm.runInContext('1', {}); } catch (e) { console.log(e.code); }
// vitest's tinypool
const r = new events.EventEmitterAsyncResource({ name: 'pool' });
r.on('x', (v) => console.log('x', v)); r.emit('x', 1);
console.log(r instanceof events, typeof r.asyncId, typeof r.asyncResource.runInAsyncScope);
// @hono/node-server
console.log(typeof http2.Http2ServerRequest, typeof http2.Http2ServerResponse, new ({}).constructor() instanceof http2.Http2ServerRequest);
` } },
  asyncresource: { files: { 'main.js': `
// fastify's body parser and Node's own helpers: AsyncResource's ids, emitDestroy, bind
const { AsyncResource, executionAsyncId } = require('async_hooks'), m = require('module');
const r = new AsyncResource('content-type-parser:run', { triggerAsyncId: 5 });
console.log(r.asyncId() > 0, r.triggerAsyncId(), r.emitDestroy() === r, r.runInAsyncScope(function (a, b) { return [this.k, a + b]; }, { k: 'this' }, 1, 2));
const b = r.bind(function (x) { return x * 2; }); console.log(b(21), b.length, "asyncResource" in b);
const s = AsyncResource.bind((x) => x + 1); console.log(s(1), JSON.stringify(s.name), JSON.stringify(r.bind(function named() {}).name));
// jest's stack-utils: 'module' among the builtins
console.log(m.builtinModules.includes('module'), m.builtinModules.includes('node:test'), m.builtinModules.length);
` } },
  consoleclass: { files: { 'main.js': `
// jest's BufferedConsole: a subclass of console.Console with its own methods and state
const { Console } = require('console'), { Writable } = require('stream');
const lines = [];
const sink = new Writable({ write(c, e, cb) { lines.push(String(c)); cb(); } });
class Buffered extends Console {
  _buffer = [];
  constructor() { super({ stdout: sink, stderr: sink }); }
  log(...a) { this._buffer.push(a.join(' ')); super.log(...a); }
  getBuffer() { return this._buffer; }
}
const b = new Buffered();
b.log('a', 1); const { log } = b; log('unbound'); b.warn('w'); b.info('i');
console.log(b instanceof Console, b.getBuffer(), typeof b.getBuffer, Object.keys(b).includes('log'));
setTimeout(() => console.log(JSON.stringify(lines)));
const c = new Console(sink, sink); c.error('e', 2); const d = Console({ stdout: sink }); d.log('d');
console.log(Object.getPrototypeOf(c) === Console.prototype, typeof Console.prototype.log);
` } },
  fork: { files: { 'main.js': `
// child_process.fork: node on a module with an IPC channel (vitest's forks pool, through tinypool)
const { fork } = require('child_process'), fs = require('fs');
fs.writeFileSync('child.js', \`
console.log('child', typeof process.send, process.connected, process.env.NODE_CHANNEL_FD, process.argv.slice(2).join(','));
process.on('message', (m) => {
  if (m === 'bye') { process.send({ last: true }, () => process.disconnect()); return; }
  process.send({ got: m, buf: Buffer.from('hi'), n: [1, 2, 3] });
});
process.on('disconnect', () => console.log('child disconnected'));
\`);
const c = fork('./child.js', ['a', 'b'], { stdio: 'pipe' });
let out = ''; c.stdout.on('data', (d) => out += d);
console.log('parent', typeof c.send, c.connected, c.stdio.length, c.stdio[3]);
c.on('message', (m) => {
  console.log('from child', JSON.stringify(m), Buffer.from(m.buf || []).toString());
  if (m.got && m.got.k === 2) c.send('bye'); else if (m.got) c.send({ k: 2 });
});
c.on('disconnect', () => console.log('parent disconnected', c.connected));
c.on('exit', (code) => console.log('exit', code));
c.on('close', (code) => { console.log('close', code); console.log(out.trim()); c.send('late', (e) => console.log('late', e.code)); });
c.send({ k: 1 });
try { fork('./child.js', { stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { console.log(e.code); }
` } },
  portjson: { files: { 'main.js': `
// a MessagePort shows nothing of itself: tinypool's message to a forked child holds one (sent as JSON)
const { MessageChannel } = require('worker_threads');
const c = new MessageChannel();
c.port1.on('message', (m) => { console.log('got', m); c.port1.close(); });
console.log(JSON.stringify({ port: c.port1, n: 1 }), Object.keys(c.port2));
c.port2.postMessage('x');
` } },
  v8serialize: { files: { 'main.js': `
// v8.serialize in V8's own format, as Node writes it (vitest's workers: circular references, undefined, Maps)
const v8 = require('v8'), h = (x) => v8.serialize(x).toString('hex');
const o = { a: 1, s: 'é€', u: undefined, n: null, list: [1, 2.5, 'x'], nest: { deep: [true, false] } }; o.self = o; o.list.push(o.nest);
const values = [o, 'plain', 'é€', ['a', '€'], [1, 2], [1.5, 2], [1, , 3], new Array(2), { 1: 1, a: 2 }, [2 ** 31], 2 ** 30, -5, -0, NaN, Infinity,
  new Map([[1, { k: 'v' }], ['b', [2]]]), new Set([1, 'two']), /a+b/gimsuy, /x/d, new Date(86400000), 10n, -(2n ** 64n), 0n, new Number(1), Object(true), Object(false), new String('s'),
  new ArrayBuffer(3), Buffer.from('buf'), new Uint8Array([1, 2]), new Int16Array([-1, 300]), new Float64Array([0.5]), new BigInt64Array([-3n]), new DataView(new ArrayBuffer(2)), { arr: Object.assign([1, 2], { extra: 'p' }) }];
for (const v of values) console.log(h(v));
const back = v8.deserialize(v8.serialize(o));
console.log(back.self === back, back.list[3] === back.nest, 'u' in back, back.u, back.s, JSON.stringify(back.nest));
for (const v of values.slice(1)) { const r = v8.deserialize(v8.serialize(v)); console.log(Object.prototype.toString.call(r), r && r.constructor && r.constructor.name, require('util').inspect(r)); }
const e = new RangeError('bad', { cause: { why: 1 } }); e.stack = 'RangeError: bad\\n    at here'; e.extra = 1;
console.log(h(e)); const eb = v8.deserialize(v8.serialize(e)); console.log(eb instanceof RangeError, eb.message, eb.stack, eb.cause, eb.extra, Object.keys(eb));
for (const bad of [() => 1, { f() {} }, Symbol('q'), new WeakMap(), Promise.resolve()]) try { v8.serialize(bad); } catch (x) { console.log(x.constructor.name, x.message); }
` } },
  eventsonce: { files: { 'main.js': `
// events.once on what is not quite an emitter (tinypool's ProcessWorker: on and once, no removeListener),
// on an EventTarget, with an AbortSignal; and new Function with import() in it (vite, tinypool)
const { once, EventEmitter } = require('events'), fs = require('fs');
const inner = new EventEmitter(), worker = { on: (n, f) => inner.on(n, f), once: (n, f) => inner.once(n, f) };
once(worker, 'exit').then((a) => console.log('exit', a, inner.listenerCount('error')));
inner.emit('exit', 0);
const et = new EventTarget(); once(et, 'ping').then(([ev]) => console.log('ping', ev.type));
et.dispatchEvent(new Event('ping'));
const ac = new AbortController(), em = new EventEmitter();
once(em, 'never', { signal: ac.signal }).catch((e) => console.log(e.name, e.code, em.listenerCount('never'), em.listenerCount('error')));
ac.abort();
once(em, 'x', { signal: AbortSignal.abort() }).catch((e) => console.log('already', e.name));
once(em, 'y').catch((e) => console.log('error', e.message)); em.emit('error', new Error('boom'));
fs.writeFileSync('mod.mjs', 'export const v = 42;');
const imp = new Function('specifier', 'return import(specifier)');
setTimeout(() => imp(require('path').resolve('mod.mjs')).then((m) => console.log('imported', m.v, typeof imp, imp.length, imp instanceof Function, Function.prototype === Object.getPrototypeOf(imp))), 20);
console.log(new Function('a', 'b', 'return a + b')(2, 3), Function('return this')() === globalThis);
` } },
  wasmasync: { files: { 'main.js': `
// WebAssembly compiled and instantiated asynchronously keeps the program alive until it settles (sql.js):
// a module big enough that its compile spans turns of the host's loop.
const leb = (n) => { const o = []; do { let b = n & 127; n >>>= 7; if (n) b |= 128; o.push(b); } while (n); return o; };
const section = (id, body) => [id, ...leb(body.length), ...body];
const FUNCS = 3000, OPS = 300;
const body = [0, 0x41, 1]; for (let i = 0; i < OPS; i++) body.push(0x41, (i % 63) + 1, 0x6a); body.push(0x0b);
const code = [...leb(FUNCS)]; for (let i = 0; i < FUNCS; i++) code.push(...leb(body.length), ...body);
const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0,
  ...section(1, [1, 0x60, 0, 1, 0x7f]), ...section(3, [...leb(FUNCS), ...new Array(FUNCS).fill(0)]),
  ...section(7, [1, 4, 108, 97, 115, 116, 0, ...leb(FUNCS - 1)]), ...section(10, code)]);
Promise.all([WebAssembly.instantiate(bytes).then(({ instance }) => instance.exports.last()),
  WebAssembly.compile(bytes).then((m) => WebAssembly.instantiate(m)).then((i) => i.exports.last())]).then(([a, b]) => console.log('instantiated', a, 'compiled', b));
WebAssembly.instantiate(new Uint8Array([1, 2, 3])).catch((e) => console.log(e.constructor.name));
console.log('sync first', bytes.length > 1e6);
` } },
  assertmsg: { files: { 'main.js': `
// AssertionError's messages as Node 26 writes them (mocha prints them): diffs, simple values, operators
const assert = require('assert');
const show = (f) => { try { f(); console.log('no throw'); } catch (e) { console.log(JSON.stringify([e.name, e.code, e.message, e.generatedMessage, e.operator, String(e), e.stack.split('\\n')[0]])); } };
show(() => assert.deepStrictEqual({ a: 1 }, { a: 2 }));
show(() => assert.deepStrictEqual({ a: 1, b: [1, 2, 3], c: { d: 'x' } }, { a: 1, b: [1, 2, 4], c: { d: 'x' }, e: 5 }));
show(() => assert.deepStrictEqual(Array.from({ length: 30 }, (_, i) => i), Array.from({ length: 30 }, (_, i) => (i === 15 ? -1 : i))));
show(() => assert.strictEqual(1, 2));
show(() => assert.strictEqual('hello world', 'hello there'));
show(() => assert.strictEqual({ a: 1 }, { a: 1 }));
show(() => assert.strictEqual([1], [2]));
show(() => assert.equal(1, 2));
show(() => assert.notEqual(1, 1));
show(() => assert.deepEqual({ a: 1 }, { a: 2 }));
show(() => assert.notDeepEqual({ a: 1 }, { a: 1 }));
show(() => assert.notStrictEqual(5, 5));
show(() => assert.notStrictEqual('long string', 'long string'));
show(() => assert.notDeepStrictEqual({ a: [1, 2] }, { a: [1, 2] }));
show(() => assert.deepStrictEqual({ a: 1 }, { a: 2 }, 'custom'));
show(() => assert.strictEqual(1, 2, 'mine'));
show(() => assert.equal(1, 2, 'plain'));
show(() => assert.ok(0));
show(() => assert.fail());
show(() => assert.deepStrictEqual(new Map([[1, 'a']]), new Map([[1, 'b']])));
const e = new assert.AssertionError({ actual: 1, expected: 2, operator: 'strictEqual' });
console.log(e instanceof Error, Object.keys(e), e.name, Object.getOwnPropertyDescriptor(e, 'name').enumerable);
` } },
  esmeval: { files: { 'main.js': '' }, args: ['-e','import { sep } from "path"; console.log("eval as a module", sep, typeof require);'], runFile: false },
  // node -i through a pipe: the REPL without a terminal (lib/repl.js): values inspected, `_`, `_error`, the
  // `| ` of an unfinished expression, declarations that last, errors as "Uncaught", the dot commands.
  resolvehooks: { files: { 'main.js': `
// require.resolve's paths, require.resolve.paths, an extension a program registers, Module's hooks (ts-node's ways)
const Module = require('module'), path = require('path');
const req = Module.createRequire(__dirname + '/sub/x.js');
try { req.resolve('./thing.ts'); } catch (e) { console.log('no .ts yet', e.code); }
require.extensions['.ts'] = (m, f) => { m.exports = 'ts:' + path.basename(f); };
console.log(path.relative(__dirname, req.resolve('./thing')), require('./sub/thing'));
console.log(path.relative(__dirname, req.resolve('./thing.ts', { paths: ['/nonexistent', __dirname + '/sub'] })));
console.log(req.resolve.paths('./thing').map((p) => path.relative(__dirname, p)), req.resolve.paths('fs'), req.resolve.paths('lodash')[0] === __dirname + '/sub/node_modules');
const orig = Module._resolveFilename;
Module._resolveFilename = function (r, ...rest) { return orig.call(this, r === 'alias' ? './sub/thing.ts' : r, ...rest); };
console.log(require('alias'), path.basename(require.resolve('alias')));
const load = Module._load; Module._load = function (r, ...rest) { if (r === 'virtual') return 'virtual!'; return load.call(this, r, ...rest); };
console.log(require('virtual'));
Module._preloadModules(['./sub/pre.js']);
process.argv[1] = __dirname + '/sub/second.js'; Module.runMain();
`, 'sub/thing.ts': 'x', 'sub/pre.js': "console.log('preloaded');\n", 'sub/second.js': "console.log('second main', require.main === module);\n" } },
  keyobject: { files: { 'main.js': `
// crypto's secret KeyObject: made, used for an HMAC, exported, compared
const crypto = require('crypto');
const k = crypto.createSecretKey(Buffer.from('s3cret'));
console.log(k.type, k.symmetricKeySize, k.asymmetricKeyType, k instanceof crypto.KeyObject, Object.prototype.toString.call(k));
console.log(crypto.createHmac('sha256', k).update('x').digest('hex'));
console.log(k.export().toString(), k.export({ format: 'jwk' }), k.equals(crypto.createSecretKey('s3cret', 'utf8')));
` } },
  abortevents: { files: { 'main.js': `
// events with AbortSignals: setMaxListeners on a signal, addAbortListener, events.on ended by a signal and by close
const events = require('events'), { EventEmitter } = events;
const ac = new AbortController();
events.setMaxListeners(20, ac.signal);
console.log(events.getEventListeners(ac.signal, 'abort').length);
const d = events.addAbortListener(ac.signal, (e) => console.log('aborted', e.type));
console.log(typeof d[Symbol.dispose]);
(async () => {
  const em = new EventEmitter();
  setTimeout(() => { em.emit('tick', 1); em.emit('tick', 2, 'b'); em.emit('end'); }, 1);
  for await (const v of events.on(em, 'tick', { close: ['end'] })) console.log('tick', v);
  console.log('closed');
  const em2 = new EventEmitter(), ac2 = new AbortController();
  setTimeout(() => { em2.emit('x', 'one'); ac2.abort(); }, 1);
  try { for await (const v of events.on(em2, 'x', { signal: ac2.signal })) console.log('x', v); } catch (e) { console.log(e.name, e.code); }
  ac.abort();
  const done = new AbortController(); done.abort();
  events.addAbortListener(done.signal, () => console.log('already aborted, later'));
  console.log('sync end');
})();
` } },
  legacypipe: { files: { 'main.js': `
// Stream.prototype.pipe, the old one: a bare Stream that emits data, piped into a writable (mute-stream's base)
const { Stream, Writable } = require('stream');
const src = new Stream(); src.readable = true;
const out = new Writable({ write(c, e, cb) { console.log('got', String(c)); cb(); } });
out.on('pipe', (s) => console.log('pipe event', s === src));
src.pipe(out);
src.emit('data', 'a'); src.emit('data', Buffer.from('b'));
src.emit('end');
out.on('finish', () => console.log('finished'));
` } },
  als: { files: { 'main.js': `
// AsyncLocalStorage: run, nested, exit, enterWith; an AsyncResource keeps the store it was made in
const { AsyncLocalStorage, AsyncResource } = require('async_hooks');
const als = new AsyncLocalStorage();
console.log(als.getStore());
let res;
als.run({ id: 1 }, () => {
  console.log(als.getStore());
  res = new AsyncResource('x');
  als.run({ id: 2 }, () => console.log('nested', als.getStore()));
  als.exit(() => console.log('exit', als.getStore()));
  console.log('back', als.getStore());
});
console.log('outside', als.getStore());
res.runInAsyncScope(() => console.log('resource', als.getStore()));
const bound = AsyncLocalStorage.bind(() => als.getStore());
als.enterWith({ id: 3 });
console.log('entered', als.getStore(), bound());
const snap = als.run({ id: 4 }, () => AsyncLocalStorage.snapshot());
console.log('snapshot', snap(() => als.getStore()));
` } },
  keypress: { files: { 'main.js': `
// readline's keypress events, and a terminal Interface: its line editing over the keys it is sent
const readline = require('readline'), { PassThrough } = require('stream');
const input = new PassThrough();
readline.emitKeypressEvents(input);
input.on('keypress', (s, k) => console.log(JSON.stringify(s), k.name, k.ctrl, k.meta, k.shift, JSON.stringify(k.sequence)));
input.write('a\\x1b[A\\x03\\x1bb\\r\\x7fZ');
const inp = new PassThrough(), chunks = [];
const out = new (require('stream').Writable)({ write(c, e, cb) { chunks.push(String(c)); cb(); } });
out.isTTY = true; out.columns = 80;
const rl = readline.createInterface({ input: inp, output: out, terminal: true, prompt: '> ' });
rl.on('line', (l) => console.log('line', JSON.stringify(l)));
rl.on('history', (h) => console.log('history', h));
rl.prompt();
inp.write('helo\\x1b[Dl\\x1b[F!\\r');
inp.write('second\\x17first\\r');
inp.write('\\x1b[A\\x1b[A\\r');
setTimeout(() => { rl.close(); console.log(JSON.stringify(chunks.join(''))); }, 5);
` } },
  channelref: { files: { 'main.js': `
// The IPC channel's counted references (execa's): the parent waits on its child while a count is held
const { fork } = require('child_process');
if (process.argv[2] === 'kid') {
  process.channel.refCounted();
  process.once('message', (m) => { console.log('kid got', m); setTimeout(() => { console.log('released'); process.channel.unrefCounted(); }, 10); });
} else {
  const c = fork(__filename, ['kid']);
  console.log(typeof c.channel.refCounted, typeof c.channel.unrefCounted);
  setTimeout(() => c.send('hi'), 20);
  c.on('exit', (code) => console.log('kid exit', code));
}
` } },
  streamkind: { files: { 'main.js': `
// Every stream is a legacy Stream; a Writable cannot pipe; URL and URLSearchParams say what they are (node-fetch asks)
const Stream = require('stream'), { Readable, Writable, Duplex, PassThrough } = Stream;
for (const s of [new Readable(), new Writable(), new Duplex(), new PassThrough()]) console.log(s.constructor.name, s instanceof Stream, s instanceof Stream.Stream, s instanceof require('events'));
console.log(Object.getPrototypeOf(Readable) === Stream, typeof new Duplex().pipe === typeof Readable.prototype.pipe, new Duplex().pipe === Readable.prototype.pipe);
const w = new Writable(); w.on('error', (e) => console.log(e.code, e.message)); w.pipe(process.stdout);
const u = new URL('http://x/?b=2&a=1');
console.log(Object.prototype.toString.call(u), Object.prototype.toString.call(u.searchParams), u.searchParams[Symbol.toStringTag], String(new URLSearchParams({ a: 'x y' })));
console.log(u.searchParams, u);
console.log(new URLSearchParams(), new URLSearchParams({ long: 'x'.repeat(70), other: 'y'.repeat(60) }));
` } },
  channelglobals: { files: { 'main.js': `
// worker_threads' channels as globals (undici's webidl names MessagePort as it loads, under jsdom)
const wt = require('worker_threads');
console.log(typeof MessagePort, MessageChannel === wt.MessageChannel, MessagePort === wt.MessagePort, BroadcastChannel === wt.BroadcastChannel, Object.keys(globalThis).includes('MessagePort'));
const { port1, port2 } = new MessageChannel();
console.log(port1 instanceof MessagePort);
port2.on('message', (m) => { console.log('got', m); port2.close(); });
port1.postMessage({ a: [1, 2] });
` } },
  textdecoder: { files: { 'main.js': `
// TextDecoder's labels and encodings: UTF-16 both ways, windows-1252, fatal, BOMs, streaming (jsdom's @exodus/bytes)
const { TextDecoder } = require('util');
for (const l of ['utf8', ' UTF-16 ', 'utf-16be', 'latin1', 'ascii', 'unicodefffe']) console.log(JSON.stringify(l), new TextDecoder(l).encoding);
try { new TextDecoder('klingon'); } catch (e) { console.log(e.name, e.code, e.message); }
const be = new TextDecoder('utf-16be', { fatal: true, ignoreBOM: true });
console.log(be.fatal, be.ignoreBOM, JSON.stringify(be.decode(new Uint8Array([0xfe, 0xff, 0, 0x41, 0xd8, 0x3d, 0xde, 0x00]))));
try { be.decode(new Uint8Array([0xd8, 0x3d, 0, 0x41])); } catch (e) { console.log(e.name, e.code); }
try { be.decode(new Uint8Array([0, 0x41, 0])); } catch (e) { console.log(e.name, e.code); }
console.log(JSON.stringify(new TextDecoder('utf-16le').decode(new Uint8Array([0xff, 0xfe, 0x41, 0, 0x00, 0xdc, 0x42]))));
console.log(JSON.stringify(new TextDecoder('latin1').decode(new Uint8Array([0x41, 0x80, 0x81, 0x9f, 0xe9, 0xff]))));
try { new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array([0x61, 0xff])); } catch (e) { console.log(e.name, e.code, e.message); }
console.log(JSON.stringify(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from('a\\ufffdb'))));
const st = new TextDecoder('utf-16le'), parts = [];
for (const b of [[0xff], [0xfe, 0x3d], [0xd8], [0x00, 0xde, 0x41], [0]]) parts.push(st.decode(new Uint8Array(b), { stream: true }));
parts.push(st.decode());
console.log(JSON.stringify(parts));
const u8 = new TextDecoder(), p2 = [u8.decode(new Uint8Array([0xef, 0xbb]), { stream: true }), u8.decode(new Uint8Array([0xbf, 0xe2, 0x82]), { stream: true }), u8.decode(new Uint8Array([0xac]))];
console.log(JSON.stringify(p2), Object.prototype.toString.call(u8));
` } },
  fsdeferred: { files: { 'main.js': `
// Asynchronous fs does its work after the code that asked, as Node's thread pool does (tar's file appears only then)
const fs = require('fs');
const later = []; process.on('exit', () => console.log(later.sort()));
fs.open('a.txt', 'w', (e, fd) => { later.push('opened ' + typeof fd + ' ' + fs.existsSync('a.txt')); fs.closeSync(fd); });
fs.promises.open('b.txt', 'w').then((h) => { later.push('promised ' + fs.existsSync('b.txt')); return h.close(); });
fs.writeFile('c.txt', 'x', () => later.push('written ' + fs.readFileSync('c.txt', 'utf8')));
fs.mkdir('d', () => later.push('made ' + fs.existsSync('d')));
console.log('asked');
` } },
  streamread: { files: { 'main.js': `
// A stream read on 'readable' is not made to flow by resume(); for await reads, it does not resume; what was read (got, undici)
const { Readable, isDisturbed } = require('stream');
const r = new Readable({ read() {} }), seen = [];
r.on('readable', () => { let d; while ((d = r.read()) !== null) seen.push(String(d)); });
r.on('resume', () => seen.push('resume event'));
r.resume();
console.log(r.readableFlowing, isDisturbed(r), r.readableDidRead);
r.push('a'); r.push('b');
setTimeout(() => {
  console.log(seen, isDisturbed(r), r.readableDidRead, r.readableAborted);
  const s = new Readable({ read() {} }); s.on('resume', () => console.log('resumed!'));
  s.push('x'); s.push('y'); s.push(null);
  (async () => { const got = []; for await (const c of s) got.push(String(c)); console.log('iterated', got.join(''), s.readableFlowing, isDisturbed(s));
    const t = new Readable({ read() {} }); t.destroy(); console.log('aborted', t.readableAborted, isDisturbed(t), isDisturbed(new Readable())); })();
}, 5);
` } },
  httpclose: { files: { 'main.js': `
// A client request closes once its response is done, not when its body is written (got); url.urlToHttpOptions
const http = require('http'), { urlToHttpOptions } = require('url');
const s = http.createServer((q, a) => a.end('hi')).listen(0, '127.0.0.1', () => {
  const req = http.request({ port: s.address().port, host: '127.0.0.1', method: 'POST' });
  req.on('finish', () => console.log('req finish', !!req.res));
  req.on('close', () => { console.log('req close', !!req.res, req.res && req.res.complete); s.close(); });
  req.on('response', (res) => { res.on('data', (d) => console.log('data', String(d))); res.on('end', () => console.log('res end')); res.on('close', () => console.log('res close')); });
  req.end('body');
});
const o = urlToHttpOptions(new URL('http://u:p%40@[::1]:8080/a/b?c=1#h'));
console.log(o.protocol, o.hostname, o.port, o.path, o.auth, o.hash, o.href, Object.getPrototypeOf(o));
console.log(urlToHttpOptions(new URL('https://example.test/')).port);
` } },
  modulesmore: { files: { 'main.js': `
// http2's constants, stream/web, vm's DONT_CONTEXTIFY (got, undici and jsdom as they load)
const { constants } = require('http2');
console.log(constants.NGHTTP2_CANCEL, constants.HTTP2_HEADER_STATUS, constants.HTTP2_HEADER_CONTENT_TYPE, constants.HTTP2_METHOD_GET, constants.HTTP_STATUS_NOT_FOUND, constants.HTTP_STATUS_TEAPOT, Object.keys(constants).length);
const web = require('stream/web');
console.log(['ReadableStream', 'WritableStream', 'TransformStream', 'TextDecoderStream', 'CompressionStream'].every((k) => k in web));
const vm = require('vm');
const ctx = vm.createContext(vm.constants.DONT_CONTEXTIFY);
console.log(typeof ctx, vm.runInContext('this', ctx) === ctx, vm.runInContext('typeof Array', ctx), vm.isContext(ctx));
vm.runInContext('var answer = 42', ctx); console.log(ctx.answer);
` } },
  defaultlocale: { files: { 'main.js': `
// The default locale is the process's (LANG), not the browser's: Intl and toLocaleString without a locale
const { execFileSync } = require('child_process');
const code = 'const d = new Date(Date.UTC(2024, 1, 29, 12)); console.log(new Intl.NumberFormat().format(1234.5), (1234.5).toLocaleString(), d.toLocaleDateString(undefined, { timeZone: "UTC", dateStyle: "full" }), new Intl.DateTimeFormat().resolvedOptions().locale, ["b", "a", "é"].sort(new Intl.Collator().compare).join(""), "a".localeCompare("b"), new Intl.PluralRules().select(1), Intl.DateTimeFormat() instanceof Intl.DateTimeFormat)';
for (const LANG of ['fr_FR.UTF-8', 'de_DE.UTF-8', 'C']) console.log(JSON.stringify(LANG), execFileSync(process.execPath, ['-e', code], { env: { ...process.env, LANG }, encoding: 'utf8' }).trim());
` } },
  argvutf8: { files: { 'main.js': `
// A child's arguments and environment that are not ASCII, as it reads them
const { execFileSync } = require('child_process');
const out = execFileSync(process.execPath, ['-e', 'console.log(process.argv.slice(1), process.env.GREETING, "é€".length)', 'héllo', '日本', '😀'], { env: { ...process.env, GREETING: 'grüß' }, encoding: 'utf8' });
console.log(out.trim());
` } },
  inspectcolors: { files: { 'main.js': `
// util.inspect's colours (a REPL's results on a terminal), a Console's colorMode, a terminal's colour depth by its environment
const util = require('util'), { Console } = require('console'), { Writable, PassThrough } = require('stream');
const show = (v, o) => JSON.stringify(util.inspect(v, { colors: true, ...o }));
class K { constructor() { this.n = 1; } }
const circ = { name: 'c' }; circ.self = circ;
for (const v of [1, -0, 10n, 'str', true, null, undefined, Symbol('s'), /re/g, new Date(0), [1, , 3], { a: [1, 'b', { c: null }] }, new Map([[1, 'one']]), new Set(['x']),
  function named() {}, class A {}, new K(), circ, new Uint8Array([1, 2]), Buffer.from('hi'), Object.create(null), { get g() { return 1; }, set s(v) {} }, new Error('e').message, [undefined, null], /(?<y>\\d{4})-[a-z\\]]+(?:x|y{2,})*?\\.$/giu, new WeakMap(), Object(5), Object('s')])
  console.log(show(v));
console.log(show({ a: 'x'.repeat(30), b: 'y'.repeat(30), c: 'z'.repeat(30) }), show([1, 2, 3].map(String), { breakLength: 10 }));
console.log(show({ a: { b: { c: { d: 1 } } } }), show(new Array(30).fill(7)));
console.log(Object.keys(util.inspect.colors).length, util.inspect.styles.number, util.inspect.styles.string);
let out = ''; const sink = new Writable({ write(c, e, cb) { out += c; cb(); } });
new Console({ stdout: sink, colorMode: true }).log({ x: 1 }, 'plain', 2); new Console({ stdout: sink }).log({ y: 2 });
console.log(JSON.stringify(out));
const r = require('repl').start({ input: new PassThrough(), output: sink, terminal: false, useColors: true, prompt: '' });
out = ''; r.input.end('[1, "a", null]\\n');
setTimeout(() => console.log(JSON.stringify(out)), 10);
` } },
  repl: { files: { 'main.js': '', 'lib.js': 'module.exports = { twice: (n) => n * 2 };\n' }, args: ['-i'], runFile: false, stdin: [
    '1 + 1', 'let a = 5', 'a * 2', '_', '_ + 1', '"str"', "'it\\'s'", '[1, { a: 2 }, [3, [4, [5]]]]', 'function f(x) {', '  return x * 3', '}', 'f(4)',
    'throw new Error("boom")', '_error.message', 'undefinedVar', 'const o = {', 'a: 1,', 'b: [1, 2]', '}', 'o', '{ a: 1 }', '{a:1}', 'console.log("hi")',
    '', '   ', 'let a = 2', 'class K { constructor() { this.x = 1 } }', 'new K()', 'K', 'function g() { throw new TypeError("in g") }', 'g()',
    'x = (', '.break', '.nope', 'require("./lib").twice(21)', 'path.basename("/a/b.js")', 'typeof module', 'throw 5', 'throw { a: 1 }',
    '`multi', 'line`', 'var v = 1, w = 2; v + w', 'const { p, q: [r] } = { p: 1, q: [2] }; p + r', '_ = 7', '_', '9', '_', 'npm install x',
    'new Map([[1, "one"]])', 'Symbol("s")', '10n ** 3n', 'null', 'undefined', '.help', '.exit', 'never'].join('\n') + '\n' },
  replawait: { files: { 'main.js': '' }, args: ['-i'], runFile: false, stdin: 'const v = await Promise.resolve(41)\nawait new Promise((r) => setTimeout(r, 5, v + 1))\n' },
  replstart: { files: { 'main.js': `
// require('repl').start() in a program: its prompt, its commands, its eval, its context, its end
const repl = require('repl');
const r = repl.start({ prompt: 'my> ', input: process.stdin, output: process.stdout, ignoreUndefined: true });
r.context.answer = 42;
r.defineCommand('hello', { help: 'Say hello', action(name) { this.output.write('hello ' + name + '\\n'); this.displayPrompt(); } });
r.on('exit', () => { console.log('bye', typeof r.eval, r.terminal, r.lines.length); });
const custom = repl.start({ prompt: '$ ', input: require('stream').Readable.from(['up\\n', 'down\\n']), output: process.stdout, eval: (cmd, ctx, file, cb) => cb(null, cmd.trim().toUpperCase()) });
custom.on('exit', () => console.log('custom done'));
` }, stdin: 'answer + 1\nundefined\n.hello you\nlet z = 3\nz\n.exit\n' },
};
