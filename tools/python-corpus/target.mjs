// target.mjs — PRISM's target of CPython 3.15.2 (vendor/prism/targets/cpython3.json: the interpreter and the 28 modules
// Setup.bootstrap builds in) with the standard library's other C modules built in too, as Modules/Setup.stdlib lists
// them: from CPython's own sources (HACL*'s hashes and expat are bundled in it), and _sqlite3 and zlib from the
// libraries' sources PRISM's targets/php.json already uses. PRISM links a program whole: no module is a .so.
//
//   node tools/python-corpus/target.mjs <corpus> <out.json> [--only=a,b] [--without=a,b]
//
// <corpus> holds Python-3.15.2, Python-3.15.2-generated, sqlite and zlib/zlib-1.4 as PRISM's corpus/ does. The files
// written beside <out.json> go in <out>-files/: Modules/config.c with these modules in its table, pyconfig.h, compat.c.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname, resolve, relative } from 'path';
import { fileURLToPath } from 'url';

const PRISM = join(dirname(fileURLToPath(import.meta.url)), '../../vendor/prism');
const M = 'Python-3.15.2/Modules', H = `${M}/_hacl`, Z = 'zlib/zlib-1.4';
const HACL = { include: [H, `${H}/include`], defines: { _BSD_SOURCE: '1', _DEFAULT_SOURCE: '1' } };
const hacl = (...n) => n.map((x) => `${H}/${x}.c`);
const BLAKE = hacl('Hacl_Hash_Blake2s', 'Hacl_Hash_Blake2b', 'Lib_Memzero0');
const cjk = (n) => [n, { src: [`cjkcodecs/${n}.c`] }];

// name: { src: files of Modules/, lib: other files, include, defines, libDefines }
export const MODULES = Object.fromEntries([
  ['array', { src: ['arraymodule.c'] }], ['_bisect', { src: ['_bisectmodule.c'] }], ['_csv', { src: ['_csv.c'] }],
  ['_heapq', { src: ['_heapqmodule.c'] }], ['_json', { src: ['_json.c'] }], ['_lsprof', { src: ['_lsprof.c', 'rotatingtree.c'] }],
  ['_math_integer', { src: ['mathintegermodule.c'] }], ['_pickle', { src: ['_pickle.c'] }], ['_queue', { src: ['_queuemodule.c'] }],
  ['_random', { src: ['_randommodule.c'] }], ['_struct', { src: ['_struct.c'] }], ['_zoneinfo', { src: ['_zoneinfo.c'] }],
  ['math', { src: ['mathmodule.c'] }], ['cmath', { src: ['cmathmodule.c'] }], ['_statistics', { src: ['_statisticsmodule.c'] }],
  ['_interpreters', { src: ['_interpretersmodule.c'] }], ['_interpchannels', { src: ['_interpchannelsmodule.c'] }], ['_interpqueues', { src: ['_interpqueuesmodule.c'] }],
  ['_decimal', { src: ['_decimal/_decimal.c'], lib: ['basearith', 'constants', 'context', 'convolute', 'crt', 'difradix2', 'fnt', 'fourstep', 'io', 'mpalloc', 'mpdecimal', 'mpsignal', 'numbertheory', 'sixstep', 'transpose'].map((n) => `${M}/_decimal/libmpdec/${n}.c`),
    include: [`${M}/_decimal/libmpdec`], defines: { CONFIG_32: '1', ANSI: '1', HAVE_UINT64_T: '1' } }],
  ['binascii', { src: ['binascii.c'] }],
  ['zlib', { src: ['zlibmodule.c'], lib: ['adler32', 'compress', 'crc32', 'deflate', 'infback', 'inffast', 'inflate', 'inftrees', 'trees', 'uncompr', 'zutil'].map((n) => `${Z}/${n}.c`), include: [Z], libDefines: { HAVE_UNISTD_H: '1', HAVE_STDARG_H: '1' } }],
  ['_md5', { src: ['md5module.c'], lib: hacl('Hacl_Hash_MD5'), ...HACL }], ['_sha1', { src: ['sha1module.c'], lib: hacl('Hacl_Hash_SHA1'), ...HACL }],
  ['_sha2', { src: ['sha2module.c'], lib: hacl('Hacl_Hash_SHA2'), ...HACL }], ['_sha3', { src: ['sha3module.c'], lib: hacl('Hacl_Hash_SHA3'), ...HACL }],
  ['_blake2', { src: ['blake2module.c'], lib: BLAKE, ...HACL }],
  ['_hmac', { src: ['hmacmodule.c'], lib: [...hacl('Hacl_HMAC', 'Hacl_Streaming_HMAC', 'Hacl_Hash_MD5', 'Hacl_Hash_SHA1', 'Hacl_Hash_SHA2', 'Hacl_Hash_SHA3'), ...BLAKE], ...HACL }],
  // hashlib.pbkdf2_hmac and scrypt, OpenSSL's alone in CPython: tools/python-corpus/hashlib.c
  ['_hashlib', { src: [], own: 'hashlib.c', lib: hacl('Hacl_Hash_MD5', 'Hacl_Hash_SHA1', 'Hacl_Hash_SHA2'), ...HACL }],
  ['pyexpat', { src: ['pyexpat.c'], lib: ['xcs', 'xmlparse', 'xmlrole', 'xmltok'].map((n) => `${M}/expat/${n}.c`), include: [`${M}/expat`] }],
  ['_elementtree', { src: ['_elementtree.c'], include: [`${M}/expat`] }],
  cjk('_codecs_cn'), cjk('_codecs_hk'), cjk('_codecs_iso2022'), cjk('_codecs_jp'), cjk('_codecs_kr'), cjk('_codecs_tw'),
  ['_multibytecodec', { src: ['cjkcodecs/multibytecodec.c'] }], ['unicodedata', { src: ['unicodedata.c'] }],
  ['fcntl', { src: ['fcntlmodule.c'] }], ['grp', { src: ['grpmodule.c'] }], ['mmap', { src: ['mmapmodule.c'] }],
  ['_posixsubprocess', { src: ['_posixsubprocess.c'] }], ['resource', { src: ['resource.c'] }], ['select', { src: ['selectmodule.c'] }],
  ['_socket', { src: ['socketmodule.c'], own: 'names.c', defines: { getaddrinfo: 'mirage_getaddrinfo', gethostbyname: 'mirage_gethostbyname' }, ownDefines: {} }], ['syslog', { src: ['syslogmodule.c'] }], ['termios', { src: ['termios.c'] }],
  ['_sqlite3', { src: ['blob', 'connection', 'cursor', 'microprotocols', 'module', 'prepare_protocol', 'row', 'statement', 'util'].map((n) => `_sqlite/${n}.c`), lib: ['sqlite/sqlite3.c'], include: ['sqlite', `${M}/_sqlite`],
    libDefines: { SQLITE_THREADSAFE: '0', SQLITE_OMIT_LOAD_EXTENSION: '1', SQLITE_ENABLE_COLUMN_METADATA: '1', SQLITE_ENABLE_MATH_FUNCTIONS: '1', SQLITE_ENABLE_FTS4: '1', SQLITE_ENABLE_FTS5: '1', SQLITE_ENABLE_RTREE: '1' } }],
  // OpenSSL 3.5.9, configured by tools/python-corpus/openssl.sh: the files of libssl and libcrypto _ssl.c needs
  ['_ssl', { src: ['_ssl.c'], lib: [...JSON.parse(readFileSync(new URL('./openssl.json', import.meta.url), 'utf8')).map((f) => `openssl/${f}`)],
    include: ['include', '', 'providers/common/include', 'providers/implementations/include', 'crypto', 'crypto/modes', 'providers/fips/include', 'providers/common/include/prov'].map((d) => join('openssl', d)),
    libDefines: { OPENSSL_USE_NODELETE: '1', L_ENDIAN: '1', OPENSSL_PIC: '1', OPENSSLDIR: '"/etc/ssl"', ENGINESDIR: '"/usr/local/lib/engines-3"', MODULESDIR: '"/usr/local/lib/ossl-modules"', OPENSSL_BUILDING_OPENSSL: '1', NDEBUG: '1', _Noreturn: '',
      '__atomic_is_lock_free(n,p)': '1', '__atomic_and_fetch(p,v,o)': '(*(p)&=(v))', '__atomic_or_fetch(p,v,o)': '(*(p)|=(v))' } }],
]);

// What the vendored PRISM (0555424) lacks, supplied here in C until it has it; each item's reproducer is in
// docs/python-corpus.md. PYCONFIG goes at the end of a copy of pyconfig.h, which every unit of CPython's reads first;
// COMPAT is one unit more; PRELUDE goes before the text of a unit that reads no pyconfig.h, or that alone needs it.
const PYCONFIG = `
/* strerror_r is GNU's (it returns the text) and __GLIBC__ is not defined, so CPython would read an unfilled buffer */
#undef _Py_HAVE_STRERROR_R
#define EISCONN 106
/* a C11 word PRISM does not read, which OpenSSL's headers use */
#define _Noreturn
/* os.dup2 is compiled for a system that has it */
#define F_DUPFD 0
#define TCOOFF 0
#define TCOON 1
#define TCIOFF 2
#define TCION 3
#define MS_ASYNC 1
#define MS_INVALIDATE 2
#define MS_SYNC 4
#define RLIM_NLIMITS 16
#define isnormal(x) (isfinite(x) && fabs(x) >= 2.2250738585072014e-308)
double erf(double);
double erfc(double);
int tcflow(int, int);
int tcsendbreak(int, int);
struct group;
void setgrent(void);
struct group *getgrent(void);
void endgrent(void);
`;
const COMPAT = `/* What <math.h>, <termios.h>, <grp.h>, <sys/mman.h> and <netdb.h> lack: tools/python-corpus/target.mjs */
#include <sys/socket.h>
#include <netinet/in.h>
#include <netdb.h>
#include <sys/ioctl.h>
#include <math.h>
#include <stdio.h>
#include <string.h>
/* the series and the continued fraction CPython had itself before 3.11 (Modules/mathmodule.c, m_erf and m_erfc) */
static double erf_series(double x) { double x2 = x * x, acc = 0, fk = 25.5; int i; for (i = 0; i < 25; i++) { acc = 2.0 + x2 * acc / fk; fk -= 1.0; } return acc * x * exp(-x2) / 1.772453850905516027298167483341145182798; }
static double erfc_fraction(double x) { double x2, a = 0, da = 0.5, p = 1, p0 = 0, q, q0 = 1, b, t; int i; if (x >= 30) return 0; x2 = x * x; q = da + x2;
  for (i = 0; i < 50; i++) { a += da; da += 2; b = da + x2; t = p; p = b * p - a * p0; p0 = t; t = q; q = b * q - a * q0; q0 = t; } return p / q * x * exp(-x2) / 1.772453850905516027298167483341145182798; }
double erf(double x) { double a = fabs(x), c; if (x != x) return x; if (a < 1.5) return erf_series(x); c = erfc_fraction(a); return x > 0 ? 1 - c : c - 1; }
double erfc(double x) { double a = fabs(x), c; if (x != x) return x; if (a < 1.5) return 1 - erf_series(x); c = erfc_fraction(a); return x > 0 ? c : 2 - c; }
int tcflow(int fd, int action) { return ioctl(fd, 0x540A, action); }
int tcsendbreak(int fd, int duration) { return ioctl(fd, 0x5409, 0); }
struct group; /* PRISM has no group database */
void setgrent(void) { }
struct group *getgrent(void) { return 0; }
void endgrent(void) { }
/* the numeric answers, for IPv4 */
int getnameinfo(const struct sockaddr *sa, unsigned int len, char *host, unsigned int hlen, char *serv, unsigned int slen, int flags) {
  const struct sockaddr_in *in = (const struct sockaddr_in *)sa;
  const unsigned char *b = (const unsigned char *)&in->sin_addr;
  if (sa->sa_family != AF_INET || len < sizeof *in) return EAI_FAMILY;
  if (host && hlen) {
    if (flags & NI_NAMEREQD) return EAI_NONAME;
    if (snprintf(host, hlen, "%d.%d.%d.%d", b[0], b[1], b[2], b[3]) >= (int)hlen) return EAI_OVERFLOW;
  }
  if (serv && slen && snprintf(serv, slen, "%d", ntohs(in->sin_port)) >= (int)slen) return EAI_OVERFLOW;
  return 0;
}
`;
const ENDIAN = '/* <endian.h> has no conversions */\n#include <endian.h>\n' + [16, 32, 64].map((n) => `#define htole${n}(x) ((uint${n}_t)(x))\n#define le${n}toh(x) ((uint${n}_t)(x))\n#define htobe${n}(x) __builtin_bswap${n}(x)\n#define be${n}toh(x) __builtin_bswap${n}(x)\n`).join('');
const PRELUDE = (f) => (/\/_hacl\//.test(f) ? ENDIAN : /\/_struct\.c$/.test(f) ? '/* _Alignof in a static initialiser */\n#define _Alignof(t) __builtin_offsetof(struct { char c; t x; }, x)\n' : null);

const [corpus, out, ...opts] = process.argv.slice(2);
if (!out) { console.error('usage: node tools/python-corpus/target.mjs <corpus> <out.json> [--only=a,b] [--without=a,b]'); process.exit(2); }
const list = (k) => opts.find((o) => o.startsWith(`--${k}=`))?.slice(k.length + 3).split(',').filter(Boolean);
const only = list('only'), without = list('without') || [];
for (const n of [...(only || []), ...without]) if (!MODULES[n]) { console.error(`target: no module "${n}"`); process.exit(2); }
const names = (only || Object.keys(MODULES)).filter((n) => !without.includes(n));

const t = JSON.parse(readFileSync(join(PRISM, 'targets/cpython3.json'), 'utf8')), dir = resolve(corpus);
// a file written beside <out.json>, named from the target's directory
const own_ = (name, text) => { const p = `${resolve(out).replace(/\.json$/, '')}-files/${name}`; mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); return relative(dir, p); };
const units = t.units.list.map((u) => (u.startsWith('../') ? relative(dir, join(PRISM, 'corpus', u)) : u.endsWith('-generated/Modules/config.c') ? `${relative(dir, resolve(out).replace(/\.json$/, ''))}-files/config.c` : u));
const include = [...t.include], unitDefines = { ...t.unitDefines };
for (const n of names) {
  const m = MODULES[n];
  for (const [f, own] of [...m.src.map((s) => [`${M}/${s}`, { Py_BUILD_CORE_BUILTIN: '1', ...m.defines }]), ...(m.lib || []).map((s) => [s, m.libDefines || m.defines])]) {
    if (!existsSync(join(dir, f))) throw new Error(`target: ${n}: no ${join(dir, f)}`);
    if (units.includes(f)) continue;
    const shim = PRELUDE(f), at = shim ? own_(f.split('/').pop(), `${shim}#include "${f.replace('Python-3.15.2/', '')}"\n`) : f;
    if (units.includes(at)) continue;
    units.push(at);
    if (own) unitDefines[at.toLowerCase()] = own;
  }
  if (m.own) { const f = own_(m.own, ENDIAN + readFileSync(join(dirname(fileURLToPath(import.meta.url)), m.own), 'utf8')); units.push(f); unitDefines[f.toLowerCase()] = m.ownDefines || { Py_BUILD_CORE_BUILTIN: '1', ...m.defines }; }
  for (const i of m.include || []) if (!include.includes(i)) include.push(i);
}
let c = readFileSync(join(dir, 'Python-3.15.2-generated/Modules/config.c'), 'utf8');
const put = (mark, text) => { if (!c.includes(mark)) throw new Error(`target: config.c has no ${mark}`); c = c.replace(mark, text + '\n' + mark); };
put('/* -- ADDMODULE MARKER 1 -- */', names.map((n) => `extern PyObject* PyInit_${n}(void);`).join('\n'));
put('/* -- ADDMODULE MARKER 2 -- */', names.map((n) => `    {"${n}", PyInit_${n}},`).join('\n'));
own_('config.c', c);
const py = readFileSync(join(dir, 'Python-3.15.2-generated/pyconfig.h'), 'utf8'), end = py.lastIndexOf('#endif');
include.unshift(dirname(own_('pyconfig.h', py.slice(0, end) + PYCONFIG + py.slice(end))));
units.push(own_('compat.c', COMPAT));
writeFileSync(out, JSON.stringify({ ...t, name: 'python', title: 'CPython 3.15.2 with the standard library\'s C modules built in', dir, _build: 'Written by tools/python-corpus/target.mjs from vendor/prism/targets/cpython3.json.', units: { ...t.units, list: units }, include, unitDefines }, null, 1) + '\n');
console.log(`${out}: ${names.length} modules added, ${units.length} units`);
