// The npm corpus (tools/npm-corpus.mjs): well-known packages, each with a small example in the spirit of
// its README, run by `npm install` and node in OASIS Live and by the host's Node -- their outputs compared.
// A case: { deps: { name: version }, files: { name: source }, run: the command (default `node main.js`),
// norm: [[regex source, replacement], ...] for what differs by nature (timings) }. Versions are pinned:
// both sides install the same. Outputs avoid the clock and randomness, or print only their shape.
const main = (src) => ({ 'main.js': src });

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
  // Rollup's native build is a .node addon, which MIRAGE cannot load: its WebAssembly build, as Rollup itself advises
  // on a platform it has no binary for (here and for vitest, through vite).
  rollup: { deps: { rollup: 'npm:@rollup/wasm-node@4.37.0' }, files: { 'main.mjs': `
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
` }, run: 'npx jest --ci 2>&1', norm: [['Time:.*', 'Time: T'], ['\\(\\d+ m?s\\)', '(T)']] },
  vitest: { deps: { vitest: '3.0.9' }, pkg: { overrides: { rollup: 'npm:@rollup/wasm-node@4.37.0' } }, files: { 'sum.test.mjs': `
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
