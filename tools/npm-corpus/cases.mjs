// The npm corpus (tools/npm-corpus.mjs): well-known packages, each with a small example in the spirit of
// its README, run by `npm install` and node in OASIS Live and by the host's Node -- their outputs compared.
// A case: { deps: { name: version }, files: { name: source }, run: the command (default `node main.js`),
// norm: [[regex source, replacement], ...] for what differs by nature (timings) }. Versions are pinned:
// both sides install the same. Outputs avoid the clock and randomness, or print only their shape. secs: the
// case's own time limit.
import { readFileSync } from 'fs';
const main = (src) => ({ 'main.js': src });
const WEB = readFileSync(new URL('./web.mjs', import.meta.url), 'utf8');   // a server started, its pages read, stopped

export const CASES = {
  // ---- small and fun --------------------------------------------------------------------------------
  cowsay: { deps: { cowsay: '1.6.0' }, files: main(`
const cowsay = require('cowsay');
console.log(cowsay.say({ text: 'MIRAGE runs npm' }));
console.log(cowsay.think({ text: 'moo', f: 'tux' }));
`) },
  figlet: { deps: { figlet: '1.8.0' }, files: main(`
const figlet = require('figlet');
console.log(figlet.textSync('MIRAGE', { font: 'Standard' }));
figlet.text('npm', { font: 'Slant' }, (err, s) => console.log(err || s));
`) },
  chalk: { deps: { chalk: '5.4.1' }, files: { 'main.mjs': `
import chalk, { Chalk } from 'chalk';
const c = new Chalk({ level: 3 });
console.log(JSON.stringify(c.red.bold('red') + c.bgBlue.white(' on blue ') + c.hex('#ff8800')('orange')));
console.log(chalk.level, chalk.green('plain when piped'));
` }, run: 'node main.mjs' },
  boxen: { deps: { boxen: '8.0.1' }, files: { 'main.mjs': `
import boxen from 'boxen';
console.log(boxen('MIRAGE', { padding: 1, borderStyle: 'double', title: 'npm', titleAlignment: 'center' }));
` }, run: 'node main.mjs' },

  // ---- utilities ----------------------------------------------------------------------------------
  lodash: { deps: { lodash: '4.17.21' }, files: main(`
const _ = require('lodash');
console.log(_.chunk([1, 2, 3, 4, 5], 2), _.groupBy(['one', 'two', 'three'], 'length'));
console.log(_.template('hello <%= name %>!')({ name: 'MIRAGE' }), _.camelCase('Foo Bar-baz'), _.debounce !== undefined);
console.log(_.merge({ a: [{ b: 2 }] }, { a: [{ c: 3 }] }), _.sortBy([{ n: 'b', a: 2 }, { n: 'a', a: 1 }], 'a').map((x) => x.n));
`) },
  dayjs: { deps: { dayjs: '1.11.13' }, files: main(`
const dayjs = require('dayjs'); dayjs.extend(require('dayjs/plugin/utc')); dayjs.extend(require('dayjs/plugin/relativeTime'));
const d = dayjs.utc('2024-02-29T12:34:56Z');
console.log(d.format('YYYY-MM-DD HH:mm:ss dddd'), d.add(1, 'year').format('YYYY-MM-DD'), d.startOf('month').toISOString());
console.log(d.from(dayjs.utc('2024-05-01T00:00:00Z')), d.diff('2020-01-01', 'day'), d.isValid(), dayjs('nope').isValid());
`) },
  'date-fns': { deps: { 'date-fns': '4.1.0' }, files: main(`
const { format, addDays, differenceInCalendarDays, parseISO, formatDistanceStrict } = require('date-fns');
const d = parseISO('2024-02-29');
console.log(format(addDays(d, 1), 'yyyy-MM-dd EEEE'), differenceInCalendarDays(d, parseISO('2023-01-01')), formatDistanceStrict(d, parseISO('2024-03-10')));
`) },
  zod: { deps: { zod: '3.24.2' }, files: main(`
const { z } = require('zod');
const User = z.object({ name: z.string().min(2), age: z.number().int().positive(), email: z.string().email().optional() });
console.log(User.parse({ name: 'Ada', age: 36 }));
const r = User.safeParse({ name: 'A', age: -1, email: 'x' });
console.log(r.success, r.error.issues.map((i) => i.path.join('.') + ': ' + i.message));
`) },
  uuid: { deps: { uuid: '11.1.0' }, files: main(`
const { v4, v5, validate, version } = require('uuid');
const a = v4();
console.log(validate(a), version(a), a.length, v5('mirage', v5.URL));
`) },
  semver: { deps: { semver: '7.7.1' }, files: main(`
const semver = require('semver');
console.log(semver.satisfies('1.2.3', '^1.0.0'), semver.maxSatisfying(['1.2.3', '1.3.0', '2.0.0'], '~1.2'), semver.inc('1.2.3-beta.1', 'prerelease'), semver.coerce('v2'));
`) },
  'js-yaml': { deps: { 'js-yaml': '4.1.0' }, files: main(`
const yaml = require('js-yaml');
const doc = yaml.load('name: mirage\\nlist: [1, 2, 3]\\nnested:\\n  a: true\\n  b: ~\\n');
console.log(doc, yaml.dump({ a: 1, b: ['x', { c: 'y' }] }));
`) },
  ajv: { deps: { ajv: '8.17.1' }, files: main(`
const Ajv = require('ajv');
const v = new Ajv({ allErrors: true }).compile({ type: 'object', properties: { n: { type: 'integer', minimum: 1 } }, required: ['n'] });
console.log(v({ n: 3 }), v({ n: 0 }), v.errors.map((e) => e.instancePath + ' ' + e.message));
`) },
  marked: { deps: { marked: '15.0.7' }, files: main(`
const { marked } = require('marked');
console.log(marked.parse('# MIRAGE\\n\\nRuns **npm** and \`node\`.\\n\\n- one\\n- two\\n'));
`) },
  cheerio: { deps: { cheerio: '1.0.0' }, files: main(`
const cheerio = require('cheerio');
const $ = cheerio.load('<ul id="l"><li class="a">one</li><li>two</li></ul>');
$('li.a').addClass('first').text('ONE');
console.log($('li').map((i, el) => $(el).text()).get(), $.html('#l'));
`) },
  acorn: { deps: { acorn: '8.14.1' }, files: main(`
const acorn = require('acorn');
const ast = acorn.parse('const f = (a, b = 2) => a ** b; export { f };', { ecmaVersion: 'latest', sourceType: 'module' });
console.log(ast.body.map((n) => n.type), JSON.stringify(ast.body[0].declarations[0].init.params.map((p) => p.type)));
`) },

  // ---- command lines ------------------------------------------------------------------------------
  commander: { deps: { commander: '13.1.0' }, files: main(`
const { Command } = require('commander');
const p = new Command('demo').option('-n, --name <name>', 'who', 'world').option('-v, --verbose').argument('[files...]');
p.parse(['node', 'demo', '-n', 'MIRAGE', '-v', 'a.txt', 'b.txt']);
console.log(p.opts(), p.args);
console.log(p.helpInformation());
`) },
  yargs: { deps: { yargs: '18.0.0' }, files: { 'main.mjs': `
import yargs from 'yargs';
const argv = yargs(['--port', '8080', '--debug', 'serve', 'x']).option('port', { type: 'number' }).option('debug', { type: 'boolean' }).parse();
console.log(argv.port, argv.debug, argv._);
` }, run: 'node main.mjs' },
  minimist: { deps: { minimist: '1.2.8' }, files: main(`
console.log(require('minimist')(['-x', '3', '--name=mirage', '--no-color', 'rest', '--', '-y']));
`) },

  // ---- templates ----------------------------------------------------------------------------------
  ejs: { deps: { ejs: '3.1.10' }, files: { 'main.js': `
const ejs = require('ejs');
console.log(ejs.render('<ul><% items.forEach(function (i) { %><li><%= i %></li><% }) %></ul>', { items: ['a', '<b>'] }));
ejs.renderFile(__dirname + '/page.ejs', { title: 'MIRAGE' }, (err, s) => console.log(err || s));
`, 'page.ejs': '<h1><%= title %></h1>\n<%- include("part.ejs") %>\n', 'part.ejs': '<p>included</p>' } },
  handlebars: { deps: { handlebars: '4.7.8' }, files: main(`
const Handlebars = require('handlebars');
Handlebars.registerHelper('up', (s) => String(s).toUpperCase());
console.log(Handlebars.compile('{{#each people}}<li>{{up name}} ({{age}})</li>{{/each}}')({ people: [{ name: 'ada', age: 36 }, { name: 'alan', age: 41 }] }));
`) },
  pug: { deps: { pug: '3.0.3' }, files: main(`
const pug = require('pug');
console.log(pug.render('ul\\n  each x in list\\n    li.item= x\\np Hello #{name}', { list: [1, 2], name: 'MIRAGE', pretty: true }));
`) },

  // ---- servers, answered from inside --------------------------------------------------------------
  express: { deps: { express: '5.1.0' }, files: main(`
const express = require('express'), http = require('http');
const app = express(); app.use(express.json());
app.get('/hi/:who', (req, res) => res.json({ hi: req.params.who, q: req.query }));
const s = app.listen(0, () => http.get({ port: s.address().port, path: '/hi/mirage?x=1' }, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => { console.log(r.statusCode, r.headers['content-type'], b); s.close(); }); }));
`) },
  koa: { deps: { koa: '2.16.0', '@koa/router': '13.1.0' }, files: main(`
const Koa = require('koa'), Router = require('@koa/router'), http = require('http');
const app = new Koa(), router = new Router();
app.use(async (ctx, next) => { await next(); ctx.set('X-Mirage', 'yes'); });
router.get('/items/:id', (ctx) => { ctx.body = { id: ctx.params.id }; });
app.use(router.routes());
const s = app.listen(0, () => http.get({ port: s.address().port, path: '/items/7' }, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => { console.log(r.statusCode, r.headers['x-mirage'], b); s.close(); }); }));
`) },
  hono: { deps: { hono: '4.7.5', '@hono/node-server': '1.14.0' }, files: { 'main.mjs': `
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
const app = new Hono();
app.get('/', (c) => c.text('Hello Hono!'));
app.get('/json/:n', (c) => c.json({ n: Number(c.req.param('n')) * 2 }));
const s = serve({ fetch: app.fetch, port: 3123 }, async () => {
  for (const p of ['/', '/json/21', '/nope']) { const r = await app.request(p); console.log(p, r.status, await r.text()); }
  s.close();
});
` }, run: 'node main.mjs' },
  fastify: { deps: { fastify: '5.2.2' }, files: main(`
const fastify = require('fastify')({ logger: false });
fastify.get('/', async () => ({ hello: 'world' }));
fastify.post('/echo', { schema: { body: { type: 'object', required: ['n'], properties: { n: { type: 'integer' } } } } }, async (req) => ({ twice: req.body.n * 2 }));
(async () => {
  await fastify.ready();
  for (const o of [{ method: 'GET', url: '/' }, { method: 'POST', url: '/echo', payload: { n: 21 } }, { method: 'POST', url: '/echo', payload: { n: 'x' } }]) {
    const r = await fastify.inject(o); console.log(o.url, r.statusCode, r.body);
  }
  await fastify.listen({ port: 0 }); console.log('listening', typeof fastify.server.address().port); await fastify.close();
})();
`) },

  // ---- tools --------------------------------------------------------------------------------------
  prettier: { deps: { prettier: '3.5.3' }, files: { 'main.mjs': `
import * as prettier from 'prettier';
console.log(await prettier.format("const x = {a:1,b:[1,2,3]}; function f(  a ){return a+1}", { parser: 'babel' }));
console.log(await prettier.format('a{color:red;margin:0 auto}', { parser: 'css' }));
` }, run: 'node main.mjs' },
  typescript: { deps: { typescript: '5.8.2' }, files: { 'main.ts': `
interface P { name: string; age?: number }
const greet = (p: P): string => \`hello \${p.name}\${p.age ? ' (' + p.age + ')' : ''}\`;
enum Color { Red, Green }
console.log(greet({ name: 'MIRAGE', age: 1 }), Color[1]);
`, 'tsconfig.json': '{ "compilerOptions": { "target": "es2022", "module": "commonjs", "strict": true, "outDir": "dist" } }' }, run: 'npx tsc && node dist/main.js' },
  esbuild: { deps: { esbuild: '0.25.1' }, files: { 'main.mjs': `
import * as esbuild from 'esbuild';
const r = await esbuild.transform('const x: number = 1; export const f = (a: number) => a + x;', { loader: 'ts', format: 'cjs' });
console.log(r.code);
const b = await esbuild.build({ entryPoints: ['src/a.js'], bundle: true, write: false, format: 'esm', minify: true });
console.log(b.outputFiles[0].text);
console.log(esbuild.transformSync('let a = <div/>', { loader: 'jsx' }).code, esbuild.version);
`, 'src/a.js': "import { b } from './b.js'; console.log(b(2));", 'src/b.js': 'export const b = (n) => n * 21;' }, run: 'node main.mjs' },
  terser: { deps: { terser: '5.39.0' }, files: main(`
require('terser').minify('function add(first, second) { var unused = 1; return first + second; }\\nconsole.log(add(1, 2));', { toplevel: true }).then((r) => console.log(r.code));
`) },
  eslint: { deps: { eslint: '9.23.0' }, files: main(`
const { Linter } = require('eslint');
const msgs = new Linter().verify('var x = 1; if (x == 2) { y = 3 }', { rules: { eqeqeq: 'error', 'no-undef': 'error', 'no-var': 'warn' } });
console.log(msgs.map((m) => [m.ruleId, m.line, m.column, m.message]));
`) },
  webpack: { deps: { webpack: '5.98.0' }, files: { 'main.js': `
const webpack = require('webpack'), fs = require('fs');
webpack({ mode: 'production', entry: './src/index.js', output: { path: __dirname + '/dist', filename: 'out.js' }, optimization: { minimize: false } }, (err, stats) => {
  if (err || stats.hasErrors()) { console.log(err || stats.toString('errors-only')); return; }
  console.log(stats.compilation.modules.size, 'modules');
  require('./dist/out.js');
});
`, 'src/index.js': "import { twice } from './lib.js'; console.log('bundled', twice(21));", 'src/lib.js': 'export const twice = (n) => n * 2;' } },
  // Rollup's native build is a .node addon, which MIRAGE cannot load: npm on MIRAGE installs its WebAssembly
  // build in its place (src/node/natives.js), here and for vitest, through vite.
  rollup: { deps: { rollup: '4.37.0' }, files: { 'main.mjs': `
import { rollup } from 'rollup';
const b = await rollup({ input: 'src/index.js' });
const { output } = await b.generate({ format: 'cjs' });
console.log(output[0].code);
` , 'src/index.js': "import { twice } from './lib.js'; console.log(twice(21));", 'src/lib.js': 'export const twice = (n) => n * 2; export const unused = 1;' }, run: 'node main.mjs' },

  // ---- tests --------------------------------------------------------------------------------------
  mocha: { deps: { mocha: '11.1.0' }, files: { 'test/a.spec.js': `
const assert = require('assert');
describe('math', () => { it('adds', () => assert.strictEqual(1 + 1, 2)); it('fails', () => assert.deepStrictEqual({ a: 1 }, { a: 2 })); it.skip('later', () => {}); });
` }, run: 'npx mocha --reporter dot', norm: [['\\(\\d+m?s\\)', '(T)'], ['\\n +at .*', '']] },
  jest: { deps: { jest: '29.7.0' }, files: { 'sum.test.js': `
test('adds', () => expect(1 + 2).toBe(3));
test('objects', () => expect({ a: [1, { b: 2 }] }).toEqual({ a: [1, { b: 2 }] }));
` }, run: 'npx jest --ci 2>&1', norm: [['Time:.*', 'Time: T'], [' \\(\\d+ m?s\\)', '']] },
  vitest: { deps: { vitest: '3.0.9' }, files: { 'sum.test.mjs': `
import { test, expect } from 'vitest';
test('adds', () => expect(1 + 2).toBe(3));
test('snapshot-free', () => expect([1, 2]).toContain(2));
` }, run: 'npx vitest run 2>&1', norm: [['\\d+(\\.\\d+)?m?s', 'T'], ['\\d\\d:\\d\\d:\\d\\d', 'HH:MM:SS']] },

  // ---- data ---------------------------------------------------------------------------------------
  'sql.js': { deps: { 'sql.js': '1.13.0' }, files: main(`
require('sql.js')().then((SQL) => {
  const db = new SQL.Database();
  db.run('create table t (id integer primary key, name text)'); db.run('insert into t (name) values (?), (?), (?)', ['ada', 'alan', 'grace']);
  console.log(JSON.stringify(db.exec("select id, upper(name) from t where name like '%a%' order by id")));
});
`) },
};

// ---- the second wave: clients and servers talking to each other in one process ----------------------
// serve(body): a local http server answering JSON (404 under /404), `base` its URL, body run once it listens.
const serve = (body, esm = false) => `
${esm ? "import http from 'http';" : "const http = require('http');"}
const s = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c));
  req.on('end', () => {
    if (req.url.startsWith('/404')) { res.statusCode = 404; return res.end('nope'); }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ method: req.method, url: req.url, body: b, type: req.headers['content-type'] || null }));
  });
});
s.listen(0, '127.0.0.1', async () => { const base = 'http://127.0.0.1:' + s.address().port;
${body}
  s.close(); });
`;
Object.assign(CASES, {
  ws: { deps: { ws: '8.23.1' }, files: main(`
const { WebSocketServer, WebSocket } = require('ws');
const wss = new WebSocketServer({ port: 0 }, () => {
  const ws = new WebSocket('ws://127.0.0.1:' + wss.address().port + '/chat?x=1');
  ws.on('open', () => { console.log('client open'); ws.send('hello'); ws.send(Buffer.from([1, 2, 3]), { binary: true }); });
  ws.on('message', (m, binary) => { console.log('client got', binary ? [...m] : m.toString()); if (binary) ws.close(1000, 'bye'); });
  ws.on('close', (code, reason) => { closes.push('client closed ' + code + ' ' + reason); wss.close(() => console.log('server closed')); });
});
const closes = []; process.on('exit', () => console.log(closes.sort()));
wss.on('connection', (s, req) => {
  console.log('server connection', req.url);
  s.on('message', (m, binary) => s.send(binary ? m : 'echo:' + m, { binary }));
  s.on('close', (code) => closes.push('server saw close ' + code));
});
`) },
  'socket.io': { deps: { 'socket.io': '4.8.4', 'socket.io-client': '4.8.4' }, files: main(`
const { Server } = require('socket.io'), { io } = require('socket.io-client'), http = require('http');
const srv = http.createServer(), ios = new Server(srv);
ios.on('connection', (s) => {
  console.log('server: connection', s.handshake.query.who);
  s.on('hello', (msg, ack) => ack({ hi: msg, rooms: [...s.rooms].length }));
  s.emit('welcome', { n: 1, list: [1, 2] });
});
srv.listen(0, () => {
  const c = io('http://127.0.0.1:' + srv.address().port, { query: { who: 'mirage' } });
  c.on('welcome', (d) => {
    console.log('client: welcome', d);
    c.emit('hello', 'mirage', (r) => { console.log('client: ack', r); c.close(); ios.close(() => console.log('closed')); });
  });
});
`) },
  axios: { deps: { axios: '1.22.0' }, files: main(serve(`
  const axios = require('axios'), a = axios.create({ baseURL: base });
  const r1 = await a.get('/get', { params: { q: 1, s: 'a b' } }); console.log(r1.status, r1.headers['content-type'], r1.data);
  const r2 = await a.post('/post', { a: [1, 2] }); console.log(r2.data);
  try { await a.get('/404'); } catch (e) { console.log(e.name, e.message, e.response.status, e.response.data); }
`)) },
  got: { deps: { got: '16.2.0' }, files: { 'main.mjs': serve(`
  const { default: got } = await import('got');
  console.log(await got(base + '/get?x=1').json());
  console.log(await got.post(base + '/post', { json: { a: 1 } }).json());
  try { await got(base + '/404', { retry: { limit: 0 } }); } catch (e) { console.log(e.name, e.message, e.response.statusCode); }
`, true) }, run: 'node main.mjs', norm: [['127\\.0\\.0\\.1:\\d+', '127.0.0.1:PORT']] },
  undici: { deps: { undici: '8.14.1' }, files: main(serve(`
  const { request, fetch, Agent } = require('undici');
  const r = await request(base + '/get?u=1'); console.log(r.statusCode, r.headers['content-type'], await r.body.json());
  const f = await fetch(base + '/post', { method: 'POST', body: 'text body', headers: { 'content-type': 'text/plain' } }); console.log(f.status, await f.json());
  const n = await request(base + '/404'); console.log(n.statusCode, await n.body.text());
  const ag = new Agent({ connections: 1 }); console.log((await request(base + '/agent', { dispatcher: ag })).statusCode); await ag.close();
`)) },
  'node-fetch': { deps: { 'node-fetch': '3.3.2' }, files: { 'main.mjs': serve(`
  const { default: fetch, Headers } = await import('node-fetch');
  const r = await fetch(base + '/get?n=1', { headers: new Headers({ 'x-a': 'b' }) }); console.log(r.ok, r.status, await r.json());
  const p = await fetch(base + '/post', { method: 'POST', body: new URLSearchParams({ a: '1', b: 'x y' }) }); console.log(await p.json());
  const n = await fetch(base + '/404'); console.log(n.ok, n.status, n.statusText, await n.text());
`, true) }, run: 'node main.mjs' },
});

// ---- logging, state, async ------------------------------------------------------------------------
Object.assign(CASES, {
  pino: { deps: { pino: '10.4.0' }, files: main(`
const pino = require('pino');
const sync = pino({ base: { app: 'mirage' }, timestamp: pino.stdTimeFunctions.epochTime, formatters: { level: (l) => ({ level: l }) } }, pino.destination({ sync: true }));
sync.info({ x: 1 }, 'sync %s', 'dest');
const log = pino({ base: null, timestamp: false, level: 'debug' });
log.info('hello'); log.debug({ n: 1, nested: { a: [1, 2] } }, 'with object'); log.trace('hidden');
const child = log.child({ module: 'db' }); child.warn('from the child'); child.error(new Error('boom').message);
`), norm: [['"time":\\d+', '"time":T']] },
  winston: { deps: { winston: '3.19.0' }, files: main(`
const { createLogger, format, transports } = require('winston');
const log = createLogger({ level: 'debug', format: format.combine(format.label({ label: 'mirage' }), format.splat(), format.printf((i) => \`[\${i.label}] \${i.level}: \${i.message}\${i.meta ? ' ' + JSON.stringify(i.meta) : ''}\`)), transports: [new transports.Console()] });
log.info('hello %s', 'world'); log.debug('debugging', { meta: { a: 1 } }); log.silly('hidden');
const j = createLogger({ format: format.json(), transports: [new transports.Console()] });
j.warn('as json', { n: 1, list: [1, 2] }); j.error(new Error('an error'));
`) },
  debug: { deps: { debug: '4.4.3' }, files: main(`
const debug = require('debug'), a = debug('app:a'), b = debug('app:b'), other = debug('other');
a('starting %o', { n: 1 }); b('number %d', 42); other('not shown');
console.log(debug.enabled('app:x'), debug.enabled('other'));
`), run: 'DEBUG=app:* node main.js', norm: [['\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z', 'DATE'], ['\\+\\d+m?s', '+T']] },
  nanoid: { deps: { nanoid: '6.0.2' }, files: { 'main.mjs': `
import { nanoid, customAlphabet, urlAlphabet } from 'nanoid';
const ids = Array.from({ length: 100 }, () => nanoid());
console.log(ids.every((x) => /^[A-Za-z0-9_-]{21}$/.test(x)), new Set(ids).size, nanoid(8).length, urlAlphabet.length);
const hex = customAlphabet('0123456789abcdef', 12)(); console.log(/^[0-9a-f]{12}$/.test(hex));
` }, run: 'node main.mjs' },
  immer: { deps: { immer: '11.2.14' }, files: main(`
const { produce, enablePatches, produceWithPatches, freeze, isDraft } = require('immer');
enablePatches();
const base = { todos: [{ id: 1, done: false }, { id: 2, done: false }], tags: ['a'] };
const next = produce(base, (d) => { d.todos[0].done = true; d.todos.push({ id: 3, done: false }); console.log('draft?', isDraft(d)); });
console.log(next, base.todos[0].done, next.todos[1] === base.todos[1], Object.isFrozen(next));
const [, patches, inverse] = produceWithPatches({ a: 1, b: { c: [1] } }, (d) => { d.a = 2; d.b.c.push(2); delete d.x; });
console.log(patches, inverse, freeze({ z: 1 }, true));
`) },
  rxjs: { deps: { rxjs: '7.8.2' }, files: main(`
const { of, from, Subject, BehaviorSubject, firstValueFrom, lastValueFrom, timer, interval } = require('rxjs');
const { map, filter, scan, mergeMap, take, toArray, debounceTime, delay, catchError } = require('rxjs/operators');
of(1, 2, 3, 4).pipe(filter((x) => x % 2 === 0), map((x) => x * 10)).subscribe((x) => console.log('of', x));
from([1, 2, 3]).pipe(scan((a, b) => a + b, 0), toArray()).subscribe((x) => console.log('scan', x));
const s = new Subject(); s.pipe(mergeMap((x) => of(x, x + 0.5))).subscribe({ next: (x) => console.log('subject', x), complete: () => console.log('subject done') }); s.next(1); s.next(2); s.complete();
const b = new BehaviorSubject('first'); b.subscribe((x) => console.log('behavior', x)); b.next('second');
(async () => {
  console.log('interval', await lastValueFrom(interval(5).pipe(take(4), toArray())));
  console.log('delay', await firstValueFrom(of('late').pipe(delay(10))));
  console.log('timer race', await lastValueFrom(from([timer(20).pipe(map(() => 'slow')), timer(5).pipe(map(() => 'fast'))]).pipe(mergeMap((o) => o), toArray())));
  console.log('error', await firstValueFrom(of(1).pipe(map(() => { throw new Error('bad'); }), catchError((e) => of('caught ' + e.message)))));
})();
`) },
  mobx: { deps: { mobx: '7.1.8' }, files: main(`
const { observable, computed, autorun, reaction, runInAction, action, makeAutoObservable, when } = require('mobx');
class Store { items = []; constructor() { makeAutoObservable(this); } get total() { return this.items.reduce((a, b) => a + b.price, 0); } add(n, price) { this.items.push({ n, price }); } }
const st = new Store();
autorun(() => console.log('total', st.total, 'count', st.items.length));
reaction(() => st.items.length, (n, prev) => console.log('length', prev, '->', n));
when(() => st.total > 10, () => console.log('over 10'));
st.add('a', 4); runInAction(() => { st.add('b', 5); st.add('c', 6); });
const o = observable({ x: 1, get double() { return this.x * 2; } }); autorun(() => console.log('double', o.double)); action(() => { o.x = 5; })();
`) },
  bluebird: { deps: { bluebird: '3.7.2' }, files: main(`
const P = require('bluebird');
P.map([3, 1, 2], (x) => P.delay(x * 5).then(() => x * 2), { concurrency: 2 }).then((r) => console.log('map', r));
P.props({ a: P.resolve(1), b: 2 }).then((r) => console.log('props', r));
P.reduce([1, 2, 3], (a, b) => a + b, 10).then((r) => console.log('reduce', r));
const fsP = P.promisifyAll(require('fs')); fsP.readFileAsync(__filename, 'utf8').then((s) => console.log('promisified', s.length > 10));
P.resolve(1).timeout(100).then(() => P.reject(new TypeError('typed'))).catch(TypeError, (e) => console.log('caught', e.message)).finally(() => console.log('finally'));
P.try(() => { throw new RangeError('r'); }).catch((e) => console.log('try', e.name));
`) },
  async: { deps: { async: '3.2.6' }, files: main(`
const async = require('async');
async.mapLimit([30, 10, 20], 2, (x, cb) => setTimeout(() => cb(null, x / 10), x), (e, r) => console.log('mapLimit', e, r));
async.series([(cb) => cb(null, 'one'), (cb) => setImmediate(cb, null, 'two')], (e, r) => console.log('series', r));
async.waterfall([(cb) => cb(null, 1), (a, cb) => cb(null, a + 1), (b, cb) => cb(null, b * 10)], (e, r) => console.log('waterfall', r));
const q = async.queue((t, cb) => { console.log('task', t); setTimeout(cb, 1); }, 1); q.push(['a', 'b', 'c']); q.drain(() => console.log('drained'));
async.parallel({ x: (cb) => cb(null, 1), y: async () => 2 }).then((r) => console.log('parallel', r));
`) },
  'lru-cache': { deps: { 'lru-cache': '11.5.4' }, files: main(`
const { LRUCache } = require('lru-cache');
const c = new LRUCache({ max: 3, dispose: (v, k, why) => console.log('dispose', k, why) });
c.set('a', 1); c.set('b', 2); c.set('c', 3); c.get('a'); c.set('d', 4);
console.log([...c.keys()], c.has('b'), c.size, c.peek('c'));
const s = new LRUCache({ maxSize: 10, sizeCalculation: (v) => v.length }); s.set('x', 'aaaa'); s.set('y', 'bbbbbb'); s.set('z', 'cc');
console.log([...s.entries()], s.calculatedSize);
`) },
  'p-limit': { deps: { 'p-limit': '7.3.3', 'p-queue': '10.0.0' }, files: { 'main.mjs': `
import pLimit from 'p-limit';
import PQueue from 'p-queue';
const limit = pLimit(2), order = [];
const job = (n, ms) => limit(() => new Promise((r) => { order.push('start ' + n + ' active ' + limit.activeCount); setTimeout(() => r(n), ms); }));
console.log(await Promise.all([job(1, 20), job(2, 5), job(3, 5), job(4, 1)]), order);
const q = new PQueue({ concurrency: 1 }); const seen = [];
q.add(() => seen.push('low'), { priority: 0 }); q.add(() => seen.push('high'), { priority: 5 }); q.add(async () => seen.push('async'));
await q.onIdle(); console.log(seen, q.size, q.pending);
` }, run: 'node main.mjs' },
  eventemitter3: { deps: { eventemitter3: '5.0.4' }, files: main(`
const EE = require('eventemitter3'), e = new EE(), ctx = { name: 'ctx' };
e.on('x', function (a) { console.log('x', a, this.name); }, ctx); e.once('x', (a) => console.log('once', a));
console.log(e.emit('x', 1), e.emit('x', 2), e.listenerCount('x'), e.eventNames(), e.emit('none'));
`) },
  dotenv: { deps: { dotenv: '18.0.10' }, files: { 'main.js': `
const r = require('dotenv').config({ quiet: true });
console.log(r.parsed, process.env.GREETING, process.env.MULTI.split('\\n').length);
console.log(require('dotenv').parse('A=1\\nB="two words"\\n# comment\\nC=\\'single\\''));
`, '.env': 'GREETING=hello from .env\nEMPTY=\nQUOTED="a # not a comment"\nMULTI="line1\nline2"\nexport EXPORTED=yes\n' } },
  superjson: { deps: { superjson: '2.2.7' }, files: { 'main.mjs': `
import superjson from 'superjson';
const v = { d: new Date(Date.UTC(2024, 1, 29)), m: new Map([['k', 1n]]), s: new Set([1, 2]), u: undefined, r: /ab+c/gi, n: NaN, i: -Infinity, e: new Error('err') };
const { json, meta } = superjson.serialize(v); console.log(JSON.stringify(json), JSON.stringify(meta));
const back = superjson.parse(superjson.stringify(v)); console.log(back.d instanceof Date, back.m.get('k'), [...back.s], 'u' in back, back.r.flags, back.e.message);
` }, run: 'node main.mjs' },
  msgpackr: { deps: { msgpackr: '2.1.4' }, files: main(`
const { pack, unpack, Packr } = require('msgpackr');
const v = { int: 1, neg: -200, float: 1.5, str: 'héllo', arr: [1, [2]], bin: Buffer.from([1, 2]), nil: null, t: true, big: 2 ** 40 };
const b = pack(v); console.log(b.length, b.toString('hex')); console.log(unpack(b));
const p = new Packr({ structuredClone: true, useRecords: false }); const m = new Map([[1, 'one']]); console.log(p.unpack(p.pack({ m, s: new Set(['a']), d: new Date(0) })));
`) },
  protobufjs: { deps: { protobufjs: '8.8.1' }, files: main(`
const protobuf = require('protobufjs');
const root = protobuf.parse('syntax = "proto3"; package demo; message Person { string name = 1; int32 id = 2; repeated string tags = 3; enum Kind { A = 0; B = 1; } Kind kind = 4; map<string, int64> scores = 5; }').root;
const Person = root.lookupType('demo.Person');
const msg = Person.create({ name: 'Ada', id: 150, tags: ['x', 'y'], kind: 1, scores: { math: 99 } });
console.log(Person.verify(msg)); const buf = Person.encode(msg).finish(); console.log(Buffer.from(buf).toString('hex'));
const back = Person.decode(buf); console.log(Person.toObject(back, { enums: String, longs: String }), JSON.stringify(back));
`) },
  graphql: { deps: { graphql: '17.1.0' }, files: main(`
const { buildSchema, graphql, parse, print, validate } = require('graphql');
const schema = buildSchema('type Query { hello(name: String): String, list: [Int!]!, user(id: ID!): User } type User { id: ID!, name: String }');
const rootValue = { hello: ({ name }) => 'Hello ' + (name || 'world'), list: () => [1, 2, 3], user: ({ id }) => ({ id, name: 'user' + id }) };
(async () => {
  console.log(JSON.stringify(await graphql({ schema, source: '{ hello(name: "MIRAGE") list user(id: 7) { id name } }', rootValue })));
  console.log(JSON.stringify(await graphql({ schema, source: '{ nope }', rootValue })));
  console.log(print(parse('query Q($a:Int){ a: hello, list }')), validate(schema, parse('{ hello }')).length);
})();
`) },
});

// ---- rendering on the server, compilers, transpilers ------------------------------------------------
Object.assign(CASES, {
  'react-dom': { deps: { react: '19.3.1', 'react-dom': '19.3.1' }, files: main(`
const React = require('react'), { renderToString, renderToStaticMarkup, renderToPipeableStream } = require('react-dom/server'), { Writable } = require('stream');
const h = React.createElement;
function List({ items }) { const [n] = React.useState(items.length); return h('ul', { className: 'list', 'data-n': n }, items.map((x) => h('li', { key: x }, x, ' & more'))); }
const App = () => h('main', null, h('h1', { style: { color: 'red', fontSize: 12 } }, 'Hello ', 'MIRAGE'), h(List, { items: ['a', 'b'] }), h('input', { defaultValue: 'x', disabled: true }));
console.log(renderToString(h(App))); console.log(renderToStaticMarkup(h(App)));
let html = ''; const out = new Writable({ write(c, e, cb) { html += c; cb(); } });
out.on('finish', () => console.log('stream', html));
const { pipe } = renderToPipeableStream(h(React.Suspense, { fallback: 'loading' }, h(App)), { onAllReady() { pipe(out); } });
`) },
  preact: { deps: { preact: '11.2.0', 'preact-render-to-string': '6.8.3' }, files: main(`
const { h, Fragment } = require('preact'), { useState } = require('preact/hooks'), { render } = require('preact-render-to-string');
const Counter = ({ start }) => { const [n] = useState(start); return h('button', { class: 'c', onClick: () => {} }, 'count: ', n); };
console.log(render(h(Fragment, null, h('h1', { style: { color: 'blue' } }, 'Preact'), h(Counter, { start: 3 }), h('p', { dangerouslySetInnerHTML: { __html: '<b>raw</b>' } }))));
`) },
  vue: { deps: { vue: '3.5.47' }, files: main(`
const { createSSRApp, h, ref, computed } = require('vue'), { renderToString } = require('vue/server-renderer');
const app = createSSRApp({
  setup() { const items = ref(['a', 'b', 'c']), n = computed(() => items.value.length); return { items, n, msg: 'Hello Vue' }; },
  template: '<div :class="{ big: n > 2 }"><h1>{{ msg }}</h1><ul><li v-for="(x, i) in items" :key="x">{{ i }}: {{ x }}</li></ul><p v-if="n > 5">never</p><Child label="child" /></div>',
});
app.component('Child', { props: ['label'], render() { return h('span', { 'data-x': 1 }, this.label); } });
renderToString(app).then((html) => console.log(html));
`) },
  svelte: { deps: { svelte: '5.60.2' }, files: { 'main.mjs': `
import { compile } from 'svelte/compiler';
import { writeFileSync } from 'fs';
const src = '<script>let { name = "world" } = $props(); let count = $state(2); const double = $derived(count * 2);</script>\\n<h1 class="t">Hello {name}!</h1>\\n{#each [1, 2] as n}<i>{n}</i>{/each}\\n<p>{count} x 2 = {double}</p>\\n<style>h1 { color: red; }</style>';
const r = compile(src, { generate: 'server', filename: 'App.svelte', css: 'injected' });
console.log(r.warnings.length, typeof r.js.code);
writeFileSync('App.mjs', r.js.code);
const { render } = await import('svelte/server'); const App = (await import('./App.mjs')).default;
const out = render(App, { props: { name: 'MIRAGE' } }); console.log(out.body.replace(/<!--[^>]*-->/g, ''));
` }, run: 'node main.mjs' },
  jsdom: { deps: { jsdom: '31.0.1' }, files: main(`
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!DOCTYPE html><ul id="l"><li>one</li></ul><script>document.title = "set by script"</script>', { runScripts: 'dangerously', url: 'http://example.test/page?q=1' });
const { document, location } = dom.window;
const li = document.createElement('li'); li.textContent = 'two'; li.classList.add('new'); document.getElementById('l').append(li);
console.log(document.title, location.search, document.querySelectorAll('li').length, [...document.querySelectorAll('li')].map((x) => x.textContent));
document.body.addEventListener('click', (e) => console.log('clicked', e.target.tagName)); li.click();
console.log(dom.serialize()); console.log(dom.window.getComputedStyle(li).display);
`) },
  sass: { deps: { sass: '1.108.2' }, files: main(`
const sass = require('sass');
const r = sass.compileString('$c: #f00; @use "sass:math"; .a { color: $c; .b { width: math.div(10px, 4); &:hover { color: darken($c, 10%); } } } @mixin m($x) { margin: $x; } .c { @include m(2px); }', { style: 'expanded', silenceDeprecations: ['global-builtin', 'color-functions', 'mixed-decls'] });
console.log(r.css);
try { sass.compileString('.a { color: $undefined; }'); } catch (e) { console.log(e.message.split('\\n')[0]); }
`) },
  less: { deps: { less: '4.9.1' }, files: main(`
const less = require('less');
less.render('@c: #4d926f; .mixin(@r) { border-radius: @r; } #header { color: @c; h1 { font-size: 26px; } .mixin(4px); width: (100px / 4); }').then((o) => console.log(o.css));
less.render('.a { color: @nope; }').catch((e) => console.log(e.type, e.message));
`) },
  postcss: { deps: { postcss: '8.5.34', autoprefixer: '10.7.1' }, files: main(`
const postcss = require('postcss'), autoprefixer = require('autoprefixer');
postcss([autoprefixer({ overrideBrowserslist: ['chrome 40', 'safari 7', 'firefox 20'] })]).process('a { display: flex; user-select: none; transition: transform 1s; } ::placeholder { color: gray; }', { from: undefined }).then((r) => {
  console.log(r.css); console.log(r.warnings().length);
  const root = postcss.parse('b { c: d; e: f }'); root.walkDecls((d) => { d.value = d.value.toUpperCase(); }); console.log(root.toString(), root.nodes[0].nodes.length);
});
`), run: 'BROWSERSLIST_IGNORE_OLD_DATA=1 node main.js' },
  babel: { deps: { '@babel/core': '8.1.5', '@babel/preset-env': '8.1.5' }, files: { 'main.mjs': `
import { transformSync, parseSync } from '@babel/core';
const src = 'const f = async (a = 1, ...r) => { const { x, ...y } = a; return [...r, x ?? 2, a?.b]; }; class C { #p = 1; static s = 2; get p() { return this.#p; } }';
console.log(transformSync(src, { presets: [['@babel/preset-env', { targets: 'chrome 50' }]], configFile: false, babelrc: false }).code);
console.log(parseSync('let a = 1 + 2', { configFile: false }).program.body[0].declarations[0].init.type);
` }, run: 'BROWSERSLIST_IGNORE_OLD_DATA=1 node main.mjs' },
  swc: { deps: { '@swc/wasm': '1.16.22' }, files: main(`
const swc = require('@swc/wasm');
const r = swc.transformSync('interface P { a: number } export const f = (p: P): number => p.a ?? 1; enum E { A, B }', { jsc: { parser: { syntax: 'typescript' }, target: 'es2015' }, module: { type: 'commonjs' } });
console.log(r.code);
console.log(swc.minifySync('function add(first, second) { return first + second } console.log(add(1, 2))', { compress: true, mangle: true }).code);
`) },
  'ts-node': { deps: { 'ts-node': '10.9.2', typescript: '5.8.2', '@types/node': '22.20.7' }, files: { 'main.ts': `
import { join } from 'path';
type Pair<T> = [T, T];
const swap = <T,>(p: Pair<T>): Pair<T> => [p[1], p[0]];
enum Dir { Up = 'UP', Down = 'DOWN' }
console.log(swap<number>([1, 2]), Dir.Down, join('a', 'b'));
import('./lib').then((m) => console.log(m.twice(21)));
`, 'lib.ts': 'export const twice = (n: number): number => n * 2;\n', 'tsconfig.json': '{ "compilerOptions": { "module": "commonjs", "target": "es2020", "strict": true, "types": ["node"] } }' }, run: 'npx ts-node main.ts' },
  knex: { deps: { knex: '3.3.0' }, files: main(`
const knex = require('knex');
for (const client of ['pg', 'mysql', 'sqlite3']) {
  const k = knex({ client, useNullAsDefault: true });
  console.log(client, k('users').select('id', 'name').where({ active: true }).whereIn('id', [1, 2]).orderBy('name', 'desc').limit(10).toString());
  console.log(client, k('users').insert({ name: "O'Brien", n: 1 }).returning('id').toString());
  console.log(client, k.schema.createTable('t', (t) => { t.increments(); t.string('name', 80).notNullable(); t.timestamps(); }).toString());
}
`) },
  'markdown-it': { deps: { 'markdown-it': '15.0.3', 'highlight.js': '11.12.0' }, files: main(`
const md = require('markdown-it')({ html: true, linkify: true, typographer: true, highlight: (s, lang) => require('highlight.js').highlight(s, { language: lang }).value });
console.log(md.render('# Title\\n\\n"Quotes" -- and (c) www.example.com\\n\\n| a | b |\\n|---|---|\\n| 1 | 2 |\\n\\n\`\`\`js\\nconst x = 1; // hi\\n\`\`\`\\n'));
console.log(require('highlight.js').highlightAuto('SELECT * FROM t WHERE id = 1;').language);
`) },
  nunjucks: { deps: { nunjucks: '3.2.4' }, files: { 'main.js': `
const nunjucks = require('nunjucks'); nunjucks.configure(__dirname + '/views', { autoescape: true });
console.log(nunjucks.render('page.njk', { title: 'MIRAGE', items: [{ n: 'a', p: 1.5 }, { n: '<b>', p: 2 }] }));
console.log(nunjucks.renderString('{{ x | upper }} {% if y %}yes{% else %}no{% endif %} {{ list | join(",") }}', { x: 'hi', list: [1, 2] }));
`, 'views/base.njk': '<title>{% block title %}{% endblock %}</title>{% block body %}{% endblock %}', 'views/page.njk': '{% extends "base.njk" %}{% block title %}{{ title }}{% endblock %}{% block body %}{% for i in items %}<li>{{ loop.index }} {{ i.n }} {{ i.p | round(1) }}</li>{% endfor %}{% endblock %}' } },
  mustache: { deps: { mustache: '4.2.0' }, files: main(`
const Mustache = require('mustache');
console.log(Mustache.render('Hello {{name}}! {{#items}}<{{.}}>{{/items}}{{^none}} none{{/none}} {{{raw}}} {{esc}} {{> part}}', { name: 'MIRAGE', items: [1, 2], raw: '<b>', esc: '<i>' }, { part: '[partial {{name}}]' }));
`) },
  diff: { deps: { diff: '9.0.0' }, files: main(`
const Diff = require('diff');
console.log(Diff.createTwoFilesPatch('a.txt', 'b.txt', 'one\\ntwo\\nthree\\n', 'one\\nTWO\\nthree\\nfour\\n', 'old', 'new'));
console.log(Diff.diffWords('the quick brown fox', 'the slow brown dog').map((p) => (p.added ? '+' : p.removed ? '-' : '=') + p.value));
console.log(Diff.applyPatch('a\\nb\\n', Diff.createPatch('f', 'a\\nb\\n', 'a\\nc\\n')));
`) },
});

// ---- data formats, dates, numbers, crypto ---------------------------------------------------------
Object.assign(CASES, {
  zod4: { deps: { zod: '4.6.7' }, files: { 'main.mjs': `
import * as z from 'zod';
const User = z.object({ name: z.string().min(2), email: z.email().optional(), age: z.number().int().positive(), tags: z.array(z.string()).default([]) });
console.log(User.parse({ name: 'Ada', age: 36 }));
const r = User.safeParse({ name: 'A', age: -1.5, email: 'x' });
console.log(r.success, z.prettifyError(r.error)); console.log(z.treeifyError(r.error));
console.log(JSON.stringify(z.toJSONSchema(User)));
` }, run: 'node main.mjs' },
  luxon: { deps: { luxon: '3.7.2' }, files: main(`
const { DateTime, Duration, Interval, Settings } = require('luxon'); Settings.defaultZone = 'utc';
const d = DateTime.fromISO('2024-02-29T12:34:56Z');
console.log(d.toISO(), d.toFormat('yyyy LLL dd, HH:mm cccc'), d.plus({ years: 1, days: 1 }).toISODate(), d.startOf('week').toISO());
console.log(d.setZone('America/New_York').toISO(), d.setZone('Asia/Tokyo').toFormat('ZZZZ'), d.setLocale('fr').toLocaleString(DateTime.DATE_FULL));
console.log(Duration.fromObject({ hours: 1, minutes: 90 }).shiftTo('hours').toHuman(), Interval.fromDateTimes(d, d.plus({ days: 10 })).length('days'), d.diff(DateTime.fromISO('2020-01-01T00:00:00Z'), ['years', 'months']).toObject());
console.log(DateTime.fromFormat('31/12/2023', 'dd/MM/yyyy').toISODate(), DateTime.fromISO('nope').invalidReason);
`) },
  moment: { deps: { moment: '2.31.0' }, files: main(`
const moment = require('moment');
const d = moment.utc('2024-02-29T12:34:56Z');
console.log(d.format(), d.format('dddd, MMMM Do YYYY, h:mm:ss a'), d.clone().add(1, 'month').format('YYYY-MM-DD'), d.clone().startOf('isoWeek').toISOString());
console.log(moment.duration(90, 'minutes').humanize(), d.from(moment.utc('2024-06-01')), d.diff(moment.utc('2024-01-01'), 'days'), moment('nope', 'YYYY-MM-DD', true).isValid());
moment.locale('de'); console.log(d.format('LLLL'));
`) },
  'cron-parser': { deps: { 'cron-parser': '5.10.7' }, files: main(`
const { CronExpressionParser } = require('cron-parser');
const it = CronExpressionParser.parse('*/15 9-17 * * 1-5', { currentDate: '2024-02-29T16:40:00Z', tz: 'UTC' });
console.log([1, 2, 3, 4].map(() => it.next().toISOString()));
console.log(CronExpressionParser.parse('0 0 L * *', { currentDate: '2024-02-10T00:00:00Z', tz: 'UTC' }).next().toISOString());
`) },
  'decimal.js': { deps: { 'decimal.js': '10.6.0', 'big.js': '7.0.1' }, files: main(`
const Decimal = require('decimal.js'), Big = require('big.js');
console.log(0.1 + 0.2, new Decimal(0.1).plus(0.2).toString(), new Decimal(2).sqrt().toFixed(30), Decimal.set({ precision: 50 }).acos(-1).toString());
console.log(new Big('1.1').times('3').toString(), new Big(1).div(3).toFixed(25), new Decimal('1e-30').toString(), new Decimal(255).toHex());
`) },
  mathjs: { deps: { mathjs: '15.3.0' }, files: main(`
const math = require('mathjs');
console.log(math.evaluate('sqrt(3^2 + 4^2)'), math.format(math.evaluate('12.7 cm to inch'), { precision: 5 }), math.evaluate('det([1, 2; 3, 4])'));
console.log(math.simplify('2x + 3x - x^2/x').toString(), math.derivative('x^3 + sin(x)', 'x').toString(), math.format(math.fraction(1, 3).add(math.fraction(1, 6))));
console.log(math.multiply([[1, 2], [3, 4]], [[5], [6]]), math.format(math.complex('2 + 3i').mul(math.complex('1 - i'))), math.format(math.bignumber('0.1').add(math.bignumber('0.2'))));
`) },
  jsonwebtoken: { deps: { jsonwebtoken: '9.0.3' }, files: main(`
const jwt = require('jsonwebtoken');
const t = jwt.sign({ sub: 'ada', admin: true }, 'secret', { noTimestamp: true, header: { kid: 'k1' } }); console.log(t);
console.log(jwt.verify(t, 'secret'), jwt.decode(t, { complete: true }).header);
try { jwt.verify(t, 'wrong'); } catch (e) { console.log(e.name, e.message); }
try { jwt.verify(jwt.sign({ a: 1, exp: 1000 }, 's'), 's'); } catch (e) { console.log(e.name, e.message, e.expiredAt.toISOString()); }
`) },
  bcryptjs: { deps: { bcryptjs: '3.0.3' }, files: main(`
const bcrypt = require('bcryptjs');
const h = bcrypt.hashSync('correct horse', '$2b$06$abcdefghijklmnopqrstuu'); console.log(h);
console.log(bcrypt.compareSync('correct horse', h), bcrypt.compareSync('wrong', h), bcrypt.getRounds(h));
bcrypt.hash('pw', 4).then((x) => bcrypt.compare('pw', x)).then((ok) => console.log('async', ok));
`) },
  'crypto-js': { deps: { 'crypto-js': '4.2.0' }, files: main(`
const C = require('crypto-js');
console.log(C.SHA256('abc').toString(), C.MD5('abc').toString(), C.HmacSHA512('msg', 'key').toString(C.enc.Base64));
const key = C.enc.Hex.parse('000102030405060708090a0b0c0d0e0f'), iv = C.enc.Hex.parse('0f0e0d0c0b0a09080706050403020100');
const ct = C.AES.encrypt('secret text', key, { iv }).toString(); console.log(ct, C.AES.decrypt(ct, key, { iv }).toString(C.enc.Utf8));
console.log(C.PBKDF2('pw', 'salt', { keySize: 4, iterations: 100 }).toString());
`) },
  'csv-parse': { deps: { 'csv-parse': '7.0.3', 'csv-stringify': '6.9.0' }, files: main(`
const { parse } = require('csv-parse/sync'), { stringify } = require('csv-stringify/sync'), { parse: parseStream } = require('csv-parse');
const rows = parse('name,age,note\\nAda,36,"likes ""quotes"""\\nAlan,41,"multi\\nline"\\n', { columns: true, cast: true });
console.log(rows, stringify(rows, { header: true, quoted_string: true }));
const p = parseStream({ delimiter: ';' }); const out = []; p.on('readable', () => { let r; while ((r = p.read())) out.push(r); }); p.on('end', () => console.log('stream', out)); p.write('a;b\\n1;'); p.end('2\\n');
`) },
  xml2js: { deps: { xml2js: '0.6.2' }, files: main(`
const xml2js = require('xml2js');
xml2js.parseString('<root a="1"><item id="x">one</item><item id="y">two<![CDATA[ <raw> ]]></item><empty/></root>', (e, r) => {
  console.log(JSON.stringify(r)); console.log(new xml2js.Builder({ renderOpts: { pretty: true, indent: '  ' } }).buildObject(r));
});
new xml2js.Parser({ explicitArray: false, mergeAttrs: true }).parseStringPromise('<a b="c"><d>e</d></a>').then((r) => console.log(r));
`) },
  'fast-xml-parser': { deps: { 'fast-xml-parser': '5.12.1' }, files: main(`
const { XMLParser, XMLBuilder, XMLValidator } = require('fast-xml-parser');
const xml = '<?xml version="1.0"?><catalog><book id="b1" lang="en"><title>MIRAGE &amp; you</title><price>9.5</price></book><book id="b2"><title>Two</title><price>10</price></book></catalog>';
const obj = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@' }).parse(xml); console.log(JSON.stringify(obj));
console.log(new XMLBuilder({ ignoreAttributes: false, attributeNamePrefix: '@', format: true }).build(obj));
console.log(XMLValidator.validate('<a><b></a>'));
`) },
  yaml: { deps: { yaml: '2.9.1' }, files: main(`
const YAML = require('yaml');
const doc = YAML.parseDocument('# top comment\\nname: mirage # inline\\nlist:\\n  - 1\\n  - two\\nanchor: &a { x: 1 }\\nref: *a\\ndate: 2024-02-29\\n');
console.log(doc.toJS(), doc.get('name')); doc.set('added', [true, null]); console.log(doc.toString());
console.log(YAML.stringify({ a: 'multi\\nline', b: [1, { c: 'd' }], e: '' }));
try { YAML.parse('a: [1, 2'); } catch (e) { console.log(e.name, e.code); }
`) },
  'smol-toml': { deps: { 'smol-toml': '1.9.1' }, files: { 'main.mjs': `
import { parse, stringify } from 'smol-toml';
const t = parse('title = "TOML"\\n[owner]\\nname = "Tom"\\ndob = 1979-05-27T07:32:00Z\\n[[products]]\\nname = "Hammer"\\nsku = 738594937\\n[[products]]\\nname = "Nail"\\ncolors = ["red", "blue"]\\n');
console.log(t.title, t.owner.dob.toISOString(), t.products); console.log(stringify({ a: 1, b: { c: [1, 2], d: 'x' } }));
try { parse('a = '); } catch (e) { console.log(e.name, e.message.split('\\n')[0]); }
` }, run: 'node main.mjs' },
  iconv: { deps: { 'iconv-lite': '0.7.3' }, files: main(`
const iconv = require('iconv-lite');
const b = iconv.encode('Grüße €', 'win1252'); console.log(b, iconv.decode(b, 'win1252'), iconv.decode(Buffer.from([0x82, 0xa0]), 'shift_jis'), iconv.encodingExists('koi8-r'));
console.log(iconv.encode('Привет', 'koi8-r').toString('hex'), iconv.decode(iconv.encode('日本', 'gbk'), 'gbk'), iconv.encode('hi', 'utf16le'));
`) },
  compress: { deps: { fflate: '0.8.3', pako: '3.0.3' }, files: { 'main.mjs': `
import * as fflate from 'fflate';
import * as pako from 'pako';
import zlib from 'zlib';
const text = 'MIRAGE '.repeat(200) + 'the end';
const a = fflate.gzipSync(fflate.strToU8(text), { mtime: 0 }), b = pako.deflate(text), c = fflate.zipSync({ 'a.txt': fflate.strToU8('aaa'), 'dir/b.txt': fflate.strToU8(text) }, { mtime: new Date(Date.UTC(2020, 0, 1)) });
console.log(a.length, b.length, c.length, fflate.strFromU8(fflate.gunzipSync(a)).length, pako.inflate(b, { to: 'string' }).slice(-7));
console.log(zlib.gunzipSync(a).length, zlib.inflateSync(b).toString().length, Object.keys(fflate.unzipSync(c)));
console.log(pako.inflate(zlib.deflateSync(text), { to: 'string' }) === text, fflate.strFromU8(fflate.decompressSync(zlib.gzipSync(text))) === text);
` }, run: 'node main.mjs' },
});

// ---- files, archives, processes, terminals ---------------------------------------------------------
Object.assign(CASES, {
  jszip: { deps: { jszip: '3.10.2' }, files: main(`
const JSZip = require('jszip'), date = new Date(Date.UTC(2020, 0, 1));
const z = new JSZip(); z.file('hello.txt', 'Hello MIRAGE\\n', { date }); z.folder('sub').file('data.json', JSON.stringify({ a: [1, 2] }), { date });
z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }).then(async (buf) => {
  console.log(buf.length);
  const back = await JSZip.loadAsync(buf);
  for (const [n, f] of Object.entries(back.files)) console.log(n, f.dir, f.dir ? '' : await f.async('string'));
});
`) },
  archiver: { deps: { archiver: '8.0.0', jszip: '3.10.2' }, files: { 'main.mjs': `
import { ZipArchive } from 'archiver';
import JSZip from 'jszip';
import { createWriteStream, readFileSync, mkdirSync, writeFileSync } from 'fs';
mkdirSync('in/deep', { recursive: true }); writeFileSync('in/a.txt', 'A'.repeat(1000)); writeFileSync('in/deep/b.txt', 'bee');
const out = createWriteStream('out.zip'), a = new ZipArchive({ zlib: { level: 9 } });
out.on('close', async () => {
  const z = await JSZip.loadAsync(readFileSync('out.zip'));
  for (const n of Object.keys(z.files).sort()) console.log(n, z.files[n].dir ? 'dir' : (await z.files[n].async('string')).length);
});
a.on('warning', (e) => console.log('warning', e.code)); a.pipe(out);
a.append('appended text', { name: 'note.txt' }); a.directory('in/', 'tree'); a.finalize();
` }, run: 'node main.mjs' },
  tar: { deps: { tar: '8.1.2' }, files: { 'main.mjs': `
import * as tar from 'tar';
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from 'fs';
mkdirSync('src/sub', { recursive: true }); writeFileSync('src/one.txt', 'one\\n'); writeFileSync('src/sub/two.txt', 'two'.repeat(300));
await tar.c({ gzip: true, file: 'a.tgz', cwd: 'src', portable: true, mtime: new Date(0) }, ['.']);
const seen = []; await tar.t({ file: 'a.tgz', onReadEntry: (e) => seen.push(e.path + ' ' + e.size) }); console.log(seen.sort());
mkdirSync('dst'); await tar.x({ file: 'a.tgz', cwd: 'dst', filter: (p) => !p.includes('one') });
console.log(readdirSync('dst', { recursive: true }).sort(), readFileSync('dst/sub/two.txt', 'utf8').length);
tar.c({ sync: true, file: 'b.tar', cwd: 'src' }, ['one.txt']); console.log(readdirSync('.').filter((f) => f.endsWith('.tar')));
` }, run: 'node main.mjs' },
  glob: { deps: { glob: '15.0.0' }, files: { 'main.mjs': `
import { glob, globSync } from 'glob';
import { mkdirSync, writeFileSync } from 'fs';
for (const f of ['src/a.js', 'src/b.ts', 'src/lib/c.js', 'src/lib/.hidden.js', 'test/a.test.js', 'node_modules/x/y.js']) { mkdirSync(f.replace(/[^/]+$/, ''), { recursive: true }); writeFileSync(f, ''); }
console.log(globSync('**/*.js', { ignore: 'node_modules/**' }).sort());
console.log((await glob('src/**/*.{js,ts}', { dot: true })).sort(), (await glob('*/', { mark: true })).sort());
console.log(globSync('src/*', { withFileTypes: true }).map((p) => p.name + (p.isDirectory() ? '/' : '')).sort());
` }, run: 'node main.mjs' },
  chokidar: { deps: { chokidar: '6.0.0' }, files: { 'main.mjs': `
import { watch } from 'chokidar';
import { mkdirSync, writeFileSync } from 'fs';
import { relative } from 'path';
mkdirSync('watched'); writeFileSync('watched/old.txt', 'old');
const w = watch('watched', { ignoreInitial: false, awaitWriteFinish: false });
const seen = [];
w.on('all', (ev, p) => { seen.push(ev + ' ' + p); if (p.endsWith('new.txt') && ev === 'add') { w.close().then(() => console.log(seen)); } });
w.on('ready', () => { console.log('ready', Object.keys(w.getWatched()).map((p) => relative(process.cwd(), p) || '.').sort()); writeFileSync('watched/new.txt', 'new'); });
` }, run: 'node main.mjs' },
  execa: { deps: { execa: '10.2.1' }, files: { 'main.mjs': `
import { execa, execaNode, $ } from 'execa';
const r = await execa('node', ['-e', 'console.log("child", process.argv.length); console.error("to stderr")']); console.log(r.stdout, '|', r.stderr, r.exitCode, r.command);
const f = await execa('node', ['-e', 'process.exit(3)'], { reject: false }); console.log(f.exitCode, f.failed, f.shortMessage);
const { stdout } = await $({ input: 'piped in' })\`node -e process.stdin.pipe(process.stdout)\`; console.log(stdout);
const n = await execaNode('child.mjs', ['x'], { ipc: true }); console.log(n.stdout, n.ipcOutput);
try { await execa('node', ['-e', 'process.exit(2)']); } catch (e) { console.log(e.name, e.exitCode, e.shortMessage); }
`, 'child.mjs': "import { sendMessage } from 'execa'; console.log('node child', process.argv.slice(2)); await sendMessage({ hi: 1 });\n" }, run: 'node main.mjs' },
  inquirer: { deps: { '@inquirer/prompts': '8.8.1' }, files: { 'main.mjs': `
import { input } from '@inquirer/prompts';
const name = await input({ message: 'Name?' });
console.log(JSON.stringify({ name }));
` }, run: "printf 'Ada\\n' | node main.mjs", norm: [['\\x1b\\[[0-9;?]*[A-Za-z]', '']] },
  ora: { deps: { ora: '10.0.0' }, files: { 'main.mjs': `
import ora from 'ora';
const s = ora('Loading').start(); s.text = 'Still loading';
await new Promise((r) => setTimeout(r, 30));
s.succeed('Loaded'); ora('Second').start().fail('Failed'); ora().info('Info'); ora('warn').warn();
console.log('enabled', s.isEnabled);
` }, run: 'node main.mjs' },
  listr2: { deps: { listr2: '11.4.1' }, files: { 'main.mjs': `
import { Listr } from 'listr2';
const tasks = new Listr([
  { title: 'First', task: async (ctx) => { ctx.n = 1; } },
  { title: 'Nested', task: (ctx, t) => t.newListr([{ title: 'Inner A', task: () => {} }, { title: 'Inner B', skip: () => 'not needed', task: () => {} }]) },
  { title: 'Output', task: (ctx, t) => { t.output = 'some output'; } },
], { renderer: 'simple', rendererOptions: { timestamp: false } });
console.log(await tasks.run());
` }, run: 'node main.mjs' },
  'cli-table3': { deps: { 'cli-table3': '0.6.5', 'string-width': '9.0.0', 'strip-ansi': '7.2.0' }, files: { 'main.mjs': `
import Table from 'cli-table3';
import stringWidth from 'string-width';
import stripAnsi from 'strip-ansi';
const t = new Table({ head: ['Name', 'Width'], style: { head: [], border: [] }, colWidths: [12, 8] });
for (const s of ['abc', '日本語', 'é', '😀x']) t.push([s, stringWidth(s)]);
t.push([{ colSpan: 2, content: 'spanning', hAlign: 'center' }]); console.log(t.toString()); console.log(stripAnsi('\\u001b[31mred\\u001b[0m'));
` }, run: 'node main.mjs' },
  joi: { deps: { joi: '18.3.2', yup: '1.7.1' }, files: main(`
const Joi = require('joi'), yup = require('yup');
const s = Joi.object({ name: Joi.string().min(2).required(), age: Joi.number().integer().min(0), email: Joi.string().email({ tlds: false }) });
console.log(s.validate({ name: 'Ada', age: 3 }), s.validate({ name: 'A', age: -1, x: 1 }, { abortEarly: false }).error.details.map((d) => d.message));
const y = yup.object({ name: yup.string().required(), age: yup.number().positive().integer() });
y.validate({ age: -2 }, { abortEarly: false }).catch((e) => console.log(e.name, e.errors)); console.log(y.cast({ name: 'x', age: '5' }));
`) },
  ms: { deps: { ms: '2.1.3', bytes: '3.1.2', 'pretty-bytes': '7.2.0', qs: '6.17.1', mime: '4.1.2' }, files: { 'main.mjs': `
import ms from 'ms';
import bytes from 'bytes';
import prettyBytes from 'pretty-bytes';
import qs from 'qs';
import mime from 'mime';
console.log(ms('2 days'), ms(60000), ms(90061000, { long: true }), bytes(1536), bytes('1.5MB'), prettyBytes(1337), prettyBytes(1e12, { binary: true }));
console.log(qs.parse('a[b][c]=1&d[]=x&d[]=y&e=%20'), qs.stringify({ a: { b: [1, 2] } }, { encode: false }), mime.getType('file.webp'), mime.getExtension('application/json'));
` }, run: 'node main.mjs' },
});

// ---- toolchains and frameworks: TypeScript run and bundled, a site built, its servers asked for pages --------
// A framework's case builds the site (its log kept aside: timings), lists what it made, then asks its
// production and dev servers for pages (web.mjs: each page's status, type and text).
const HASH = [['[-.][A-Za-z0-9_-]{8}(\\.(m?js|css|svg|json))', '-H$1']];
Object.assign(CASES, {
  tsx: { deps: { tsx: '4.20.5' }, files: { 'src/index.ts': `
import { helper } from './helper';
enum Color { Red, Green }
const main = (): string => helper(20) + ' ' + Color[1];
console.log(main());
`, 'src/helper.ts': 'export const helper = (n: number): number => n + 1;\n', 'src/util.mts': 'export const helper = (n: number): number => n * 10;\n', 'esm.mts': `
import { helper } from './src/util.mts';
const x: number = await Promise.resolve(helper(1));
console.log('esm', x, import.meta.url.endsWith('esm.mts'));
` }, run: 'npx tsx src/index.ts && npx tsx esm.mts', norm: [['\\(node:\\d+\\) \\[DEP0205\\][^\\n]*\\n\\(Use [^\\n]*\\n', '']] },
  tsup: { deps: { tsup: '8.5.0', typescript: '5.8.2' }, files: { 'src/index.ts': `
export interface Point { x: number; y: number }
export const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
console.log(add({ x: 1, y: 2 }, { x: 3, y: 4 }));
` }, run: 'npx tsup src/index.ts --format cjs,esm --dts --silent && ls dist && node dist/index.js && cat dist/index.d.ts dist/index.mjs', secs: 600 },
  'swc-core': { deps: { '@swc/core': '1.16.22' }, files: main(`
const swc = require('@swc/core');
const opts = { jsc: { parser: { syntax: 'typescript', tsx: true }, target: 'es2018' }, module: { type: 'commonjs' } };
console.log(swc.transformSync('const el = <b>{1 as number}</b>; export default el;', opts).code);
swc.transform('export const f = async (x?: number) => x ?? 0;', opts).then((r) => console.log(r.code));
`) },
  lightningcss: { deps: { lightningcss: '1.33.0' }, files: { ...main(`
const { transform, bundle, Features } = require('lightningcss');
const css = '.a { color: #ff0000; &:hover { color: rgba(0, 0, 0, .5) } }\\n@media (width >= 600px) { .b { inset: 0; user-select: none } }\\n';
const out = transform({ filename: 'a.css', code: Buffer.from(css), minify: true, targets: { chrome: 80 << 16, safari: 13 << 16 } });
console.log(out.code.toString(), out.warnings.length, typeof Features.Nesting);
console.log(transform({ filename: 'b.css', code: Buffer.from('.x { color: lab(50% 40 59.5) }'), targets: { firefox: 100 << 16 } }).code.toString());
console.log(bundle({ filename: 'entry.css', minify: true }).code.toString());
try { transform({ filename: 'bad.css', code: Buffer.from('@import url(x.css); .a {} @import url(y.css);'), errorRecovery: false }); console.log('no error'); } catch (e) { console.log('error', e.message, e.loc && e.loc.line); }
`), 'entry.css': "@import './part.css';\n.entry { margin: 0 0 0 0 }\n", 'part.css': '.part { padding: 1px 1px }\n' } },
  'parcel-watcher': { deps: { '@parcel/watcher': '2.6.0' }, files: main(`
const watcher = require('@parcel/watcher'), fs = require('fs'), path = require('path');
const dir = path.resolve('d'), snap = path.resolve('snap.txt');
fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'old.txt'), 'o');
// the directory's own events left out (macOS's FSEvents reports it updated); the changes given time to be seen
const names = (evs) => evs.filter((e) => e.path !== dir).map((e) => e.type + ' ' + path.relative(dir, e.path)).sort();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  await watcher.writeSnapshot(dir, snap); await sleep(500);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'x'); fs.unlinkSync(path.join(dir, 'old.txt')); await sleep(500);
  console.log('since', names(await watcher.getEventsSince(dir, snap)));
  const seen = new Set();
  const sub = await watcher.subscribe(dir, (err, evs) => { if (err) console.log('error', err.message); for (const n of names(evs)) seen.add(n); }, { ignore: ['*.log'] });
  setTimeout(() => { fs.writeFileSync(path.join(dir, 'b.txt'), 'y'); fs.writeFileSync(path.join(dir, 'skip.log'), 'z'); }, 500);
  setTimeout(async () => { await sub.unsubscribe(); console.log('subscribed', [...seen].sort()); }, 3000);
})();
`) },
  'vite-react-ts': { deps: { vite: '7.3.8', '@vitejs/plugin-react': '5.2.0', react: '19.3.1', 'react-dom': '19.3.1', typescript: '5.8.2' }, pkg: { type: 'module' }, files: {
    'index.html': '<!doctype html><title>v</title><div id="root"></div><script type="module" src="/src/main.tsx"></script>\n',
    'src/main.tsx': "import { createRoot } from 'react-dom/client';\nimport { App } from './App';\ncreateRoot(document.getElementById('root')!).render(<App n={2} />);\n",
    'src/App.tsx': "import { useState } from 'react';\nimport { twice } from './lib';\nexport function App({ n }: { n: number }) { const [c, setC] = useState<number>(twice(n)); return <button onClick={() => setC(c + 1)}>{c}</button>; }\n",
    'src/lib.ts': 'export const twice = (n: number): number => n * 2;\n',
    'vite.config.ts': "import { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\nexport default defineConfig({ plugins: [react()] });\n",
    'web.mjs': WEB,
  }, run: 'npx vite build > build.log 2>&1; echo build $?; find dist -type f | sort; cat dist/index.html; node web.mjs 5180 /,/src/lib.ts node node_modules/vite/bin/vite.js --port 5180 --host 127.0.0.1 --strictPort', norm: HASH, secs: 600 },
  next: { deps: { next: '15.5.29', react: '19.3.1', 'react-dom': '19.3.1', typescript: '5.8.2', '@types/react': '19.3.3', '@types/node': '22.20.7' }, files: {
    'app/layout.tsx': "export const metadata = { title: 'MIRAGE on Next' };\nexport default function RootLayout({ children }: { children: React.ReactNode }) { return <html lang=\"en\"><body>{children}</body></html>; }\n",
    'app/page.tsx': "import { Counter } from './counter';\nconst items: string[] = ['one', 'two'];\nexport default function Page() { return <main><h1>Next.js on MIRAGE</h1><ul>{items.map((i) => <li key={i}>{i}</li>)}</ul><Counter start={2} /></main>; }\n",
    'app/counter.tsx': "'use client';\nimport { useState } from 'react';\nexport function Counter({ start }: { start: number }) { const [n, setN] = useState(start); return <button onClick={() => setN(n + 1)}>count {n}</button>; }\n",
    'app/api/hello/route.ts': "export function GET() { return Response.json({ hello: 'mirage' }); }\n",
    'next.config.mjs': 'export default {};\n',
    'tsconfig.json': JSON.stringify({ compilerOptions: { target: 'ES2017', lib: ['dom', 'dom.iterable', 'esnext'], allowJs: true, skipLibCheck: true, strict: false, noEmit: true, incremental: true, module: 'esnext', esModuleInterop: true, moduleResolution: 'node', resolveJsonModule: true, isolatedModules: true, jsx: 'preserve', plugins: [{ name: 'next' }] }, include: ['next-env.d.ts', '.next/types/**/*.ts', '**/*.ts', '**/*.tsx'], exclude: ['node_modules'] }, null, 2) + '\n',
    'web.mjs': WEB,
  }, run: 'export NEXT_TELEMETRY_DISABLED=1; npx next build > build.log 2>&1; echo build $?; ls .next/server/app | sort; node web.mjs 3100 /,/api/hello node node_modules/next/dist/bin/next start -p 3100 -H 127.0.0.1; node web.mjs 3101 /,/api/hello node node_modules/next/dist/bin/next dev -p 3101 -H 127.0.0.1', secs: 1500 },
  astro: { deps: { astro: '5.18.2' }, pkg: { type: 'module' }, files: {
    'astro.config.mjs': "import { defineConfig } from 'astro/config';\nexport default defineConfig({});\n",
    'src/pages/index.astro': "---\nconst items: string[] = ['one', 'two'];\nconst title = 'Astro on MIRAGE';\n---\n<html><head><title>{title}</title></head><body><h1>{title}</h1><ul>{items.map((i) => <li>{i}</li>)}</ul></body></html>\n",
    'src/pages/about.md': '# About\n\nA page in *Markdown*.\n',
    'web.mjs': WEB,
  }, run: 'export ASTRO_TELEMETRY_DISABLED=1; npx astro build > build.log 2>&1; echo build $?; find dist -type f | sort; node web.mjs 4321 /,/about node node_modules/astro/astro.js dev --port 4321 --host 127.0.0.1', secs: 1200 },
  sveltekit: { deps: { '@sveltejs/kit': '2.70.4', svelte: '5.60.2', '@sveltejs/vite-plugin-svelte': '6.2.4', '@sveltejs/adapter-node': '5.5.8', vite: '7.3.8' }, pkg: { type: 'module' }, files: {
    'svelte.config.js': "import adapter from '@sveltejs/adapter-node';\nexport default { kit: { adapter: adapter() } };\n",
    'vite.config.js': "import { sveltekit } from '@sveltejs/kit/vite';\nimport { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [sveltekit()] });\n",
    'src/app.html': '<!doctype html>\n<html lang="en"><head><meta charset="utf-8" />%sveltekit.head%</head><body>%sveltekit.body%</body></html>\n',
    'src/routes/+page.svelte': "<script lang=\"ts\">\n  let { data } = $props();\n  let n: number = $state(2);\n</script>\n<h1>SvelteKit on MIRAGE</h1>\n<ul>{#each data.items as i}<li>{i}</li>{/each}</ul>\n<button onclick={() => n++}>count {n}</button>\n",
    'src/routes/+page.ts': "export const load = () => ({ items: ['one', 'two'] });\n",
    'src/routes/api/+server.ts': "import { json } from '@sveltejs/kit';\nexport const GET = () => json({ hello: 'mirage' });\n",
    'web.mjs': WEB,
  }, run: 'npx vite build > build.log 2>&1; echo build $?; ls build build/client/_app/immutable; echo files $(find build -type f | wc -l) br $(find build -name "*.br" | wc -l) gz $(find build -name "*.gz" | wc -l); node web.mjs 3400 /,/api node build/index.js; node web.mjs 5174 /,/api node node_modules/vite/bin/vite.js dev --port 5174 --host 127.0.0.1 --strictPort', norm: HASH, secs: 1200 },
  nuxt: { deps: { nuxt: '3.21.11' }, files: {
    'nuxt.config.ts': 'export default defineNuxtConfig({ devtools: { enabled: false }, telemetry: false });\n',
    'app.vue': "<template><div><h1>Nuxt on MIRAGE</h1><p>{{ msg }}</p></div></template>\n<script setup lang=\"ts\">\nconst msg: string = 'hello ' + 'vue';\n</script>\n",
    'server/api/hello.ts': "export default defineEventHandler(() => ({ hello: 'mirage' }));\n",
    'web.mjs': WEB,
  }, run: 'export NUXT_TELEMETRY_DISABLED=1; npx nuxt build > build.log 2>&1; echo build $?; ls .output/server | sort; node web.mjs 3200 /,/api/hello node .output/server/index.mjs; node web.mjs 3201 /,/api/hello node node_modules/nuxt/bin/nuxt.mjs dev --port 3201 --host 127.0.0.1', secs: 1500 },
  'react-router': { deps: { 'react-router': '7.18.7', '@react-router/dev': '7.18.7', '@react-router/node': '7.18.7', '@react-router/serve': '7.18.7', react: '19.3.1', 'react-dom': '19.3.1', isbot: '5.2.5', vite: '7.3.8', typescript: '5.8.2' }, pkg: { type: 'module' }, files: {
    'react-router.config.ts': "import type { Config } from '@react-router/dev/config';\nexport default { ssr: true } satisfies Config;\n",
    'vite.config.ts': "import { reactRouter } from '@react-router/dev/vite';\nimport { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [reactRouter()] });\n",
    'app/root.tsx': "import { Links, Meta, Outlet, Scripts } from 'react-router';\nexport default function App() { return <html lang=\"en\"><head><Meta /><Links /></head><body><Outlet /><Scripts /></body></html>; }\n",
    'app/routes.ts': "import { type RouteConfig, index, route } from '@react-router/dev/routes';\nexport default [index('routes/home.tsx'), route('about', 'routes/about.tsx')] satisfies RouteConfig;\n",
    'app/routes/home.tsx': "export function loader() { return { items: ['one', 'two'] }; }\nexport default function Home({ loaderData }: { loaderData: { items: string[] } }) { return <main><h1>React Router on MIRAGE</h1><ul>{loaderData.items.map((i) => <li key={i}>{i}</li>)}</ul></main>; }\n",
    'app/routes/about.tsx': 'export default function About() { return <p>About page</p>; }\n',
    'web.mjs': WEB,
  }, run: 'npx react-router build > build.log 2>&1; echo build $?; find build -type f | sort; node web.mjs 3300 /,/about node node_modules/@react-router/serve/bin.js build/server/index.js; node web.mjs 5176 /,/about node node_modules/@react-router/dev/bin.js dev --port 5176 --host 127.0.0.1', norm: HASH, secs: 1200 },
});

// ---- other package managers: pnpm and Yarn, installed by npm, installing a project of their own ------------
// The project in p/: two registry packages and a workspace of two, one using the other; each manager's store
// or cache kept beside it (not the user's). What the program prints, then how the tree is laid: pnpm's
// symbolic links into node_modules/.pnpm and its hard links from the store, Yarn's flat node_modules or PnP.
const PM_MAIN = `
const semver = require('semver'), chunk = require('lodash/chunk'), { greet } = require('@demo/b');
console.log(semver.satisfies('1.2.3', '^1.0.0'), chunk([1, 2, 3, 4, 5], 2), greet('pm'));
`;
const pmFiles = (extra, deps = {}) => ({
  'p/package.json': JSON.stringify({ name: 'pm-demo', version: '1.0.0', private: true, workspaces: ['packages/*'], dependencies: { semver: '7.7.2', lodash: '4.17.21', '@demo/b': deps.b || '*' } }, null, 2) + '\n',
  'p/packages/a/package.json': JSON.stringify({ name: '@demo/a', version: '1.0.0', main: 'index.js' }) + '\n',
  'p/packages/a/index.js': "exports.word = (s) => s.toUpperCase();\n",
  'p/packages/b/package.json': JSON.stringify({ name: '@demo/b', version: '1.0.0', main: 'index.js', dependencies: { '@demo/a': deps.a || '*', semver: '7.7.2' } }) + '\n',
  'p/packages/b/index.js': "const { word } = require('@demo/a');\nexports.greet = (s) => 'hello ' + word(s) + ' ' + require('semver').major('3.4.5');\n",
  'p/main.js': PM_MAIN,
  ...extra,
});
Object.assign(CASES, {
  pnpm: { deps: { pnpm: '10.34.9' }, files: pmFiles({
    'p/pnpm-workspace.yaml': "packages:\n  - 'packages/*'\nstoreDir: ../.pnpm-store\n",
  }, { a: 'workspace:*', b: 'workspace:*' }),
  run: 'cd p && npx pnpm install --reporter=silent && node main.js && for l in node_modules/semver node_modules/@demo/b packages/b/node_modules/@demo/a; do readlink $l; done && ls node_modules/.pnpm | sort && test -f pnpm-lock.yaml && echo lock && npx pnpm --filter @demo/b exec node -e "console.log(require(\'@demo/a\').word(\'w\'))"', norm: [['Done in [0-9.]+m?s', 'Done']] },
  // yarn 1's exec joins its arguments into a shell line, so node starts with no script and reads its stdin:
  // an empty pipe on the host, the terminal in a page, where node opens its REPL and waits -- hence </dev/null
  'yarn-classic': { deps: { yarn: '1.22.22' }, files: pmFiles({}),
    run: 'cd p && npx yarn install --silent --no-progress --non-interactive --cache-folder ../.yarn-cache && node main.js && ls node_modules | sort && readlink node_modules/@demo/b && test -f yarn.lock && echo lock && npx yarn --silent workspace @demo/b exec node -e "console.log(require(\'@demo/a\').word(\'w\'))" < /dev/null', norm: [['Done in [0-9.]+m?s', 'Done']], secs: 900 },
  'yarn-berry': { deps: { '@yarnpkg/cli-dist': '4.19.0' }, files: pmFiles({
    'p/yarn.lock': '', 'p/.yarnrc.yml': 'nodeLinker: node-modules\nenableTelemetry: false\nenableGlobalCache: false\ncacheFolder: ../.yarn-berry-cache\nenableProgressBars: false\n',
  }, { a: 'workspace:*', b: 'workspace:*' }),
    run: 'cd p && node ../node_modules/@yarnpkg/cli-dist/bin/yarn.js install > ../install.log 2>&1; echo install $?; node main.js && ls node_modules | sort && readlink node_modules/@demo/b && test -f yarn.lock && echo lock && node ../node_modules/@yarnpkg/cli-dist/bin/yarn.js workspace @demo/b exec node -e "console.log(require(\'@demo/a\').word(\'w\'))"', norm: [['Done in [0-9.]+m?s', 'Done']] },
  'yarn-pnp': { deps: { '@yarnpkg/cli-dist': '4.19.0' }, files: pmFiles({
    'p/yarn.lock': '', 'p/.yarnrc.yml': 'nodeLinker: pnp\nenableTelemetry: false\nenableGlobalCache: false\ncacheFolder: ../.yarn-berry-cache\nenableProgressBars: false\n',
  }, { a: 'workspace:*', b: 'workspace:*' }),
    run: 'cd p && node ../node_modules/@yarnpkg/cli-dist/bin/yarn.js install > ../install.log 2>&1; echo install $?; node ../node_modules/@yarnpkg/cli-dist/bin/yarn.js node main.js; ls -a | grep pnp | sort; test -d node_modules && echo node_modules || echo no node_modules' },
});
