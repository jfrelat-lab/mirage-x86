// The databases of Android's applications (src/android/sql.js) against SQLite itself: tools/android/sql.txt holds the
// statements ("sql @@ its arguments", "# new": an empty database), answers.txt.gz what SQLite said to each, and
// kept.db.gz a file it wrote, with rows over several pages, an index, holes and a column added later.
//
//   node tools/test-sql.mjs [--capture]
//
// --capture asks Node's own SQLite again. Left out of sql.txt: a number over 1e15 as text and the words of two errors,
// which SQLite's versions do not agree on, and "x" as a text where no column has that name, which Android still takes.
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { Database, opened, written } from '../src/android/sql.js';

const at = (n) => new URL(`./android/${n}`, import.meta.url), CHANGES = /^\s*(insert|update|delete|replace)/i;
const show = (v) => (v === null ? 'NULL' : typeof v === 'bigint' ? `${v}` : typeof v === 'number' ? `${v}r` : typeof v === 'string' ? JSON.stringify(v) : `x${Buffer.from(v).toString('hex')}`), rows = (l) => l.map((x) => x.map(show).join()).join(' | ');
const cases = () => readFileSync(at('sql.txt'), 'utf8').split('\n').filter((l) => l.trim() && (!l.startsWith('#') || l.startsWith('# new'))).map((l) => { const [sql, a = '[]'] = l.split(' @@ '); return { sql, args: l.startsWith('#') ? [] : JSON.parse(a).map((x) => (Number.isInteger(x) ? BigInt(x) : x)) }; });
const KEPT = ['SELECT * FROM a ORDER BY id', 'SELECT * FROM "my t"', 'PRAGMA user_version'];

/** Every answer of ours, a line each. */
function ours() {
  let d = new Database(); const ask = (sql, args = []) => { try { const q = d.run(sql, args); return q.cols.length ? `${q.cols.join()} ${rows(q.rows)}` : CHANGES.test(sql) ? `changes ${q.changes}` : 'ok'; } catch (e) { return e.constructor.name === 'SqlError' ? `error ${e.message}` : `! ${e.stack}`; } };
  const out = cases().map(({ sql, args }) => (sql.startsWith('#') ? ((d = new Database()), sql) : ask(sql, args))); d = opened(new Uint8Array(gunzipSync(readFileSync(at('kept.db.gz'))))); return [...out, ...KEPT.map((q) => rows(d.run(q).rows))];
}

/** { asked, wrong: ["statement: got, not want"] }. */
export function testSql() {
  const got = ours(), want = gunzipSync(readFileSync(at('answers.txt.gz'))).toString().split('\n'), names = [...cases().map((c) => c.sql), ...KEPT];
  return { asked: want.length, wrong: want.flatMap((w, i) => (w === got[i] ? [] : [`${names[i]}: ${String(got[i]).slice(0, 200)}, not ${w.slice(0, 200)}`])) };
}

/** A database of ours written as a file (written()): SQLite's integrity check on it, and its answers, SQLite's and ours
 *  read back, against the database's own. Rows over many pages, spilled blobs, a NOCASE column, a UNIQUE pair, a text
 *  PRIMARY KEY, an index DESC, a partial one on an expression, a view, AUTOINCREMENT, an empty table; TEMP ones left out. */
export async function testWritten() {
  const { DatabaseSync } = await import('node:sqlite'), file = `${tmpdir()}/mirage-written-${process.pid}.db`, d = new Database();
  for (const q of ['PRAGMA user_version = 3', 'CREATE TABLE a (id INTEGER PRIMARY KEY AUTOINCREMENT, n TEXT COLLATE NOCASE, r REAL, b BLOB, UNIQUE (n, r))', 'CREATE TABLE "my t" (k TEXT PRIMARY KEY, v, w INTEGER UNIQUE)', 'CREATE INDEX ia ON a (r DESC, n)', 'CREATE INDEX ip ON a (length(n)) WHERE r > 10', 'CREATE VIEW va AS SELECT id, n FROM a WHERE id < 5', 'CREATE TABLE empty (x)', 'CREATE TEMP TABLE room_table_modification_log (table_id INTEGER PRIMARY KEY, invalidated INTEGER NOT NULL DEFAULT 0)', 'CREATE TEMP VIEW tv AS SELECT 1', 'CREATE INDEX it ON room_table_modification_log (invalidated)', 'INSERT INTO room_table_modification_log VALUES (1, 0)']) d.run(q);
  for (let i = 0; i < 3000; i++) d.run('INSERT INTO a (n, r, b) VALUES (?, ?, ?)', [i % 9 ? `Name ${i} é ${'x'.repeat(i % 50)}` : null, i % 4 ? i / 3 : i, i % 500 ? new Uint8Array([i & 255]) : new Uint8Array(9000).fill(i & 255)]);
  for (let i = 0; i < 400; i++) d.run('INSERT INTO "my t" VALUES (?, ?, ?)', [`k${i}`, i % 3 ? BigInt(i) * 123456789n : `t${'y'.repeat(i)}`, i % 7 ? BigInt(i) : null]);
  d.run('DELETE FROM a WHERE id > 2990');
  const bytes = written(d), back = opened(bytes), wrong = [], ASK = ['SELECT count(*), sum(r), max(id) FROM a', 'SELECT * FROM a WHERE id IN (1, 2, 500, 2990)', 'SELECT k, v, w FROM "my t" ORDER BY k', 'SELECT * FROM va', 'PRAGMA user_version', 'SELECT count(*) FROM empty', 'SELECT n FROM a ORDER BY r DESC, n LIMIT 30'];
  writeFileSync(file, bytes); const s = new DatabaseSync(file);
  try {
    const all = (q) => { const p = s.prepare(q); p.setReadBigInts(true); p.setReturnArrays(true); return p.all(); };
    const check = all('PRAGMA integrity_check').flat().join('|'); if (check !== 'ok') wrong.push(`integrity: ${check.slice(0, 200)}`);
    for (const q of ASK) { const want = rows(d.run(q).rows), real = rows(all(q).map((r) => r.map((v) => (v instanceof Uint8Array ? new Uint8Array(v) : v)))), ours = rows(back.run(q).rows); if (real !== want) wrong.push(`${q}: SQLite ${real.slice(0, 120)}, not ${want.slice(0, 120)}`); if (ours !== want) wrong.push(`${q}: read back ${ours.slice(0, 120)}, not ${want.slice(0, 120)}`); }
    // What was TEMP is not in the file: made again as Room makes it at each opening.
    const kept = all("SELECT name FROM sqlite_master WHERE name IN ('room_table_modification_log', 'tv', 'it')").flat().join(); if (kept) wrong.push(`TEMP kept: ${kept}`);
    try { back.run('CREATE TEMP TABLE room_table_modification_log (table_id INTEGER PRIMARY KEY, invalidated INTEGER NOT NULL DEFAULT 0)'); } catch (e) { wrong.push(`TEMP again: ${e.message}`); }
    const seq = all("SELECT seq FROM sqlite_sequence WHERE name = 'a'").flat().join(); if (seq !== '3000' || back.table('a').top !== 3000n) wrong.push(`sequence ${seq} ${back.table('a').top}`);
  } finally { s.close(); rmSync(file, { force: true }); }
  return { pages: bytes.length / 4096, wrong };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--capture')) {
    const { DatabaseSync } = await import('node:sqlite'), file = `${tmpdir()}/mirage-kept-${process.pid}.db`; let d = new DatabaseSync(':memory:');
    const all = (sql, args = []) => { const s = d.prepare(sql); s.setReadBigInts(true); s.setReturnArrays(true); return s.all(...args); };
    const ask = (sql, args) => { try { const s = d.prepare(sql), cols = s.columns().map((c) => c.name); if (cols.length) return `${cols.join()} ${rows(all(sql, args))}`; const q = s.run(...args); return CHANGES.test(sql) ? `changes ${q.changes}` : 'ok'; } catch (e) { return `error ${e.message}`; } };
    const out = cases().map(({ sql, args }) => (sql.startsWith('#') ? ((d = new DatabaseSync(':memory:')), sql) : ask(sql, args)));
    try {
      d = new DatabaseSync(file); d.exec('PRAGMA user_version = 7; CREATE TABLE a (id INTEGER PRIMARY KEY AUTOINCREMENT, n TEXT, r REAL, b BLOB); CREATE INDEX i ON a (n); CREATE TABLE "my t" (x, y UNIQUE);');
      const s = d.prepare('INSERT INTO a (n, r, b) VALUES (?, ?, ?)'); for (let i = 0; i < 600; i++) s.run(i % 7 ? `name ${i} é` : null, i % 3 ? i / 2 : i, i % 200 ? new Uint8Array([i & 255]) : new Uint8Array(9000).fill(i / 200 + 1));
      d.exec('DELETE FROM a WHERE id > 590; INSERT INTO "my t" VALUES (-1, 9e9), (-70000, 1), (5000000000, x\'01\'), (0, \'z\'), (-9223372036854775807, NULL); ALTER TABLE a ADD COLUMN late INTEGER DEFAULT 4;'); out.push(...KEPT.map((q) => rows(all(q)))); d.close();
      writeFileSync(at('kept.db.gz'), gzipSync(readFileSync(file))); writeFileSync(at('answers.txt.gz'), gzipSync(out.join('\n')));
    } finally { rmSync(file, { force: true }); }
  }
  const { asked, wrong } = testSql(); for (const w of wrong) console.log(w); console.log(`sql: ${asked} statements, ${wrong.length} not as SQLite's`);
  const w = await testWritten(); for (const x of w.wrong) console.log(x); console.log(`sql: a file written, ${w.pages} pages, ${w.wrong.length} not as SQLite reads it`); process.exit(wrong.length || w.wrong.length ? 1 : 0);
}
