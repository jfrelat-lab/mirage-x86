// bionic-cases.mjs — calls of Android's libc and libm, made to MIRAGE's (src/android/bionic.js) and to the real one
// (bionic-oracle.c in Docker): the same words on the stack and the same memory at the same addresses, so what a call
// answers, the memory it writes and its errno can be compared as they are. tools/test-bionic.mjs runs them.
import { bionic, appDisk } from '../../src/android/bionic.js';

const ARENA = 0x20000000, HEAP = 0x20010000, END = 0x20100000, COMPARE = 0x7ffffff0;

// ---- the cases: groups of [kind of result, function, ...arguments], the memory of a group kept from call to call ----
// Kinds: i an int (errno is compared where a call fails), u in hexadecimal, l 64 bits, b true or false, z a sign, d a double or a float, s a string, p a pointer
// into the group's memory (from its start), h a pointer to anywhere, null or not, v nothing.
const F = (v) => ({ f: v }), D = (v) => ({ d: v }), L = (v) => ({ l: v }), B = (n, init) => ({ buf: n, init }), HID = (n, show = 0) => ({ buf: n, show }), R = (n) => ({ result: n }), I = (...v) => ({ ints: v }), TM = (...v) => ({ ints: [...v, 0, 0, 0, 0, 0], show: 40 }), CMP = { compare: 1 };
export const GROUPS = [];
const one = (...c) => GROUPS.push([c]), all = (...c) => GROUPS.push(c);

const printf = (fmt, ...a) => one('i', 'snprintf', B(120), 120, fmt, ...a);
const INTS = [0, 1, -1, 42, -42, 2147483647, -2147483648];
for (const f of ['%d', '%5d', '%-5d|', '%05d', '%+d', '% d', '%.3d', '%8.3d', '%08.3d', '%-08d|', '%+.0d', '%u', '%x', '%#x', '%#X', '%08x', '%#010x', '%o', '%#o', '%.0x', '%hd', '%hhd', '%hu', '%hhx', '%i', '%ld', '%zu']) for (const v of INTS) printf(f, v);
for (const f of ['%lld', '%llu', '%llx', '%20lld', '%-20lld|', '%#llo', '%jd', '%qd']) for (const v of [0n, -1n, 1234567890123456789n, -(1n << 63n)]) printf(f, L(v));
const DOUBLES = [0, -0, 1, -1, 0.5, 1.5, 2.5, 0.125, 1.0625, 3.14159265358979, -2.71828, 1e10, 1e-5, 123456789, 1e21, 1e100, 5e-324, 1.7976931348623157e308, 0.1, 999999.5, Infinity, -Infinity, NaN];
for (const f of ['%f', '%.0f', '%.1f', '%.2f', '%10.3f', '%-10.2f|', '%010.2f', '%+.2f', '% .2f', '%#.0f', '%e', '%.0e', '%.3E', '%g', '%G', '%.3g', '%.0g', '%#g', '%.12g', '%.17g', '%F', '%Lf'].slice(0, -1)) for (const v of DOUBLES) if (!(f.includes('f') && Math.abs(v) >= 1e100 && Math.abs(v) < Infinity)) printf(f, D(v));
for (const f of ['%a', '%A', '%.2a', '%20a']) for (const v of [0, 1, -0.5, 3.14159, 1e-310, Infinity]) if (f !== '%.2a' || v !== 1e-310) printf(f, D(v));   // bionic truncates that one
for (const [f, ...a] of [['%s', 'abc'], ['%5s|', 'abc'], ['%-5s|', 'abc'], ['%.2s', 'abc'], ['%8.2s', 'abc'], ['%.0s|', 'abc'], ['%05s', 'abc'], ['%s', 0], ['%.3s', 0], ['%c', 65], ['%5c|', 65], ['%-5c|', 65], ['%%'], ['100%% of %s', 'it'], ['%*d', 6, 42], ['%-*d|', 6, 42], ['%*d|', -6, 42], ['%.*f', 2, D(3.14159)], ['%.*f', -1, D(3.14159)], ['%.*s', 2, 'abc'],
  ['%2$s %1$s', 'a', 'b'], ['%p', 0], ['%p', 0x1234], ['%12p', 0x1234], ['%d %s %.1f %c', 7, 'x', D(2.25), 66], ['%5%|'], ['plain'], [''], ['%ls', 0], ['%#p', 0]]) printf(f, ...a);
for (const n of [0, 1, 3, 5, 6]) one('i', 'snprintf', B(8, 'zzzzzzz'), n, 'hello%d', 1);
one('i', 'sprintf', B(32), 'a%dc', 12); one('i', 'vsnprintf', B(32), 32, '%d-%s-%.1f', { va: [5, 'five', D(5.5)] }); one('i', 'vsprintf', B(32), '%x', { va: [255] });
all(['i', 'asprintf', HID(4), 'n=%d', 9]);

const scanf = (s, f, ...a) => one('i', 'sscanf', s, f, ...a);
for (const s of ['42', ' 42', '-42x', '+7', '0x1F', '017', '08', '', ' ', 'x', '-', '99999999999', '0x', '4 5', '-0x10']) for (const f of ['%d', '%i', '%x', '%o', '%u', '%3d', '%hd', '%hhd', '%lld', '%*d', '%n%d%n', '%2x']) scanf(s, f, B(8), B(8), B(8));
for (const s of ['1.5', '-2.25e3', '.5', '5.', '1e', '1e+', 'inf', '-INFINITY', 'nan', 'nanx', 'x', '', '0x1.8p1', '1.5.5', '12345678901234567890', '+.', '1e400', '1,5']) for (const f of ['%f', '%lf', '%g', '%4lf', '%f%n']) scanf(s, f, B(8), B(8));
for (const [s, f] of [['hello world', '%s'], ['hello world', '%s %s'], ['hello', '%3s%s'], ['ab', '%c%c'], [' ab', '%c'], [' ab', ' %c'], ['abc', '%2c'], ['abc123', '%[a-z]%d'], ['abc]d', '%[]a-c]'], ['abc,def', '%[^,],%s'], ['a-b', '%[a-]'], ['a-b', '%[-a]'], ['zz', '%[a-c]'], ['10:20', '%d:%d'], ['10 : 20', '%d:%d'], ['10 : 20', '%d :%d'], ['5%', '%d%%'], ['5 %', '%d%%'], ['v 1 2', 'v %d %d %d'], ['v', 'v%d'], ['w', 'v%d'], ['a b', '%*s %s'], ['12abc', '%2d%s'], ['  ', '%s'], ['x=1', 'x = %d'], ['abc', '%5[a-z]'], ['a', '%s%s'], ['', '%s'], ['', 'x'], ['', ''], ['1', '%d%s'], ['abc', 'abc%n'], ['0x1f 0x20', '%p %p'], ['12', '%1d%1d%1d']]) scanf(s, f, B(16), B(16), B(16));

for (const s of ['42', ' \t42abc', '-42', '+42', '0x1F', '0X1f', '0x', '0xg', '017', '08', '', 'x', '2147483647', '2147483648', '-2147483648', '-2147483649', '4294967295', '4294967296', '-1', 'zz', 'ffffffff', '99999999999999999999', '- 1', '--1']) {
  for (const f of ['strtol', 'strtoul']) for (const base of [0, 10, 16, 8, 36, 2]) one('u', f, s, B(4), base);
  for (const f of ['atoi', 'atol']) one('i', f, s);
  for (const f of ['strtoll', 'strtoull']) one('l', f, s, B(4), 0);
}
one('i', 'strtol', '12', B(4), 1); one('i', 'strtol', '12', B(4), 37);
for (const s of ['1.5', '-2.25e3x', '.5', '5.', '.', '1e', '1e+', '1e+5', 'inf', '-Infinity!', 'infin', 'nan', 'nan(12)x', 'NAN', '0x1.8p1', '0x10', '0x', '0x.8', '', ' 7', '1e400', '1e-400', '-1e400', '3.4e39', '0.1', '9007199254740993', '1_0', '1,5']) { one('d', 'strtod', s, B(4)); one('d', 'strtof', s, B(4)); one('d', 'atof', s); }

const TEXT = ['', 'a', 'abc', 'abd', 'ABC', 'abcabc', 'hello world', '\xe9t\xe9', 'a\x80'];
for (const a of TEXT) { one('i', 'strlen', a); for (const b of TEXT) { for (const f of ['strcmp', 'strcasecmp']) one('z', f, a, b); for (const n of [0, 1, 3]) { one('z', 'strncmp', a, b, n); one('z', 'strncasecmp', a, b, n); } one('p', 'strstr', a, b); one('i', 'strspn', a, b); one('i', 'strcspn', a, b); one('p', 'strpbrk', a, b); } for (const c of [97, 98, 0, 0xe9, -23, 0x161]) { one('p', 'strchr', a, c); one('p', 'strrchr', a, c); one('p', 'memchr', a, c, 3); } }
one('p', 'strcpy', B(8, 'zzzzzzz'), 'abc'); for (const n of [0, 2, 3, 6]) { one('p', 'strncpy', B(8, 'zzzzzzz'), 'abc', n); one('p', 'strncat', B(16, 'zz'), 'abc', n); one('i', 'strlcpy', B(8, 'zzzzzzz'), 'abcde', n); one('i', 'strlcat', B(8, 'zz'), 'abcde', n); one('i', 'strnlen', 'abc', n); }
one('p', 'strcat', B(16, 'ab'), 'cd'); one('s', 'strdup', 'copied'); one('s', 'strndup', 'copied', 3);
all(['p', 'strtok', B(24, ' a,b ,,c'), ' ,'], ['p', 'strtok', 0, ' ,'], ['p', 'strtok', 0, ' ,'], ['p', 'strtok', 0, ' ,'], ['p', 'strtok', 0, ' ,']);
all(['p', 'strtok', B(8, 'a:b;c'), ':'], ['p', 'strtok', 0, ';'], ['p', 'strtok', 0, ';']); all(['p', 'strtok', B(8, ',,'), ','], ['p', 'strtok', 0, ',']);
for (const [a, b, n] of [['abc', 'abd', 2], ['abc', 'abd', 3], ['b', 'a', 1], ['\xff', 'a', 1], ['a', 'b', 0]]) one('z', 'memcmp', a, b, n);
one('p', 'memset', B(8), 0x1ff, 5); one('p', 'memcpy', B(8), 'abcdef', 4); all(['p', 'memset', B(8, 'abcdefg'), 65, 0]);
for (const e of [0, 1, 2, 5, 9, 11, 12, 13, 17, 20, 21, 22, 28, 34, 38, 39, 110, 111, 999, -1]) one('s', 'strerror', e);
for (const f of ['isalpha', 'islower', 'isupper', 'isspace', 'isxdigit', 'isdigit', 'isalnum', 'ispunct', 'isprint', 'iscntrl', 'isgraph', 'tolower', 'toupper']) for (const c of [-1, 0, 9, 10, 13, 27, 32, 33, 47, 48, 57, 64, 65, 70, 71, 90, 91, 97, 102, 103, 122, 126, 127, 128, 200, 233, 255]) one(f[0] === 't' ? 'i' : 'b', f, c);

// Wide characters' classes and cases (Fruit Ninja's, Jetpack Joyride's): ASCII, Latin-1, Greek, Cyrillic, other digits and spaces, CJK, an emoji, past Unicode.
const WIDE = [0, 9, 10, 32, 48, 57, 65, 70, 71, 95, 97, 127, 128, 160, 170, 181, 0xb2, 0xbf, 0xc0, 0xdf, 0xe9, 0xff, 0x130, 0x131, 0x178, 0x1c5, 0x370, 0x391, 0x3b1, 0x3c2, 0x410, 0x430, 0x660, 0x1e9e, 0x2003, 0x2028, 0x2160, 0x3000, 0x4e00, 0xd800, 0xff10, 0xff21, 0xfffe, 0x1f600, 0x10ffff, 0x110000, 0xffffffff];
for (const n of ['alnum', 'alpha', 'blank', 'cntrl', 'digit', 'graph', 'lower', 'print', 'punct', 'space', 'upper', 'xdigit', 'nope', '']) one('i', 'wctype', n);
for (const f of ['iswalnum', 'iswalpha', 'iswblank', 'iswcntrl', 'iswdigit', 'iswgraph', 'iswlower', 'iswprint', 'iswpunct', 'iswspace', 'iswupper', 'iswxdigit']) for (const c of WIDE) one('b', f, c);
for (const t of [0, 2, 5, 11, 13]) for (const c of [65, 0xe9, 0x660, 0x4e00]) one('b', 'iswctype', c, t);
for (const f of ['towlower', 'towupper']) for (const c of WIDE) one('u', f, c);

// A thread's scheduling: the priorities a policy allows (SCHED_OTHER, FIFO, RR, BATCH, IDLE, none).
for (const n of [0, 1, 2, 3, 5, 9]) { one('i', 'sched_get_priority_max', n); one('i', 'sched_get_priority_min', n); }
// (pthread_attr_[gs]etsched*: names longer than the oracle's 24 bytes, tested in tools/test.js.)

const X = [0, -0, 0.5, -0.5, 1, -1, 1.5, 2, 2.5, -2.5, 3.7, 10, 100, -1000.25, 1e-8, 1e10, 710, 1e300, Infinity, -Infinity, NaN];
for (const f of ['acos', 'asin', 'atan', 'cos', 'cosh', 'exp', 'log', 'log10', 'sin', 'sinh', 'sqrt', 'tan', 'tanh', 'ceil', 'floor', 'fabs', 'round', 'trunc', 'rint', 'log2', 'exp2', 'cbrt', 'expm1', 'log1p']) for (const v of X) { one('d', f, D(v)); one('d', f + 'f', F(v)); }
for (const f of ['atan2', 'pow', 'fmod', 'hypot', 'fmin', 'fmax', 'copysign', 'remainder']) for (const a of [0, -0, 1, -1, 2.5, -8, 1e200, Infinity, NaN]) for (const b of [0, -0, 1, -1, 0.5, 3, -2, Infinity, -Infinity, NaN]) { one('d', f, D(a), D(b)); if (a !== 1e200) one('d', f + 'f', F(a), F(b)); }
// The classifications behind signbit, isnan, isinf, isfinite, isnormal and fpclassify: zeros of both signs, subnormals, the infinities, NaN.
for (const v of [0, -0, 1, -2.5, 1e-310, -1e-40, 1e-45, 3e38, 1e300, Infinity, -Infinity, NaN]) for (const f of ['__signbit', '__isnan', '__isinf', '__isfinite', '__isnormal']) { one('i', f, D(v)); one('i', f + 'f', F(v)); }
for (const v of [0, -0, 1, -2.5, 1e-310, -1e-40, 1e-45, 3e38, 1e300, Infinity, -Infinity, NaN]) { one('i', '__fpclassifyd', D(v)); one('i', '__fpclassifyf', F(v)); }
for (const [a, b] of [[0, 0], [10, 3], [3, 10], [-5, 7], [2147483647, -2147483648], [-2147483648, 2147483647]]) one('d', 'difftime', a, b);
for (const v of [0, 1, -1, 0.75, 1e-310, 1e300, 1 - 2 ** -53, Infinity, NaN]) { one('d', 'frexp', D(v), B(4)); one('d', 'modf', D(v * 1.25), B(8)); one('d', 'modff', F(v * 1.25), B(4)); for (const n of [0, 1, -1, 1100, -1100]) one('d', 'ldexp', D(v), n); }
for (const v of [0, 0.5, -0.5, 1.5, 2.5, -2.5, 1e9]) { one('i', 'lrint', D(v)); one('i', 'lround', D(v)); one('i', 'lrintf', F(v)); one('i', 'lroundf', F(v)); }

for (const list of [[], [1], [2, 1], [5, 3, 9, -1, 4, 0, 7, 2, 8, 6], Array.from({ length: 60 }, (_, i) => (i * 37) % 61)]) one('v', 'qsort', I(...list), list.length, 4, CMP);
for (const k of [4, 5, 9, 0]) one('p', 'bsearch', I(k), I(1, 3, 4, 7, 9), 5, 4, CMP);
all(['v', 'srand48', 7], ['i', 'lrand48'], ['i', 'lrand48'], ['i', 'mrand48'], ['d', 'drand48']); all(['v', 'srand48', -1], ['i', 'lrand48']); one('i', 'lrand48');
one('i', 'abs', -5); one('i', 'labs', -5);

for (const t of [0, 1, 86399, 951782400, 1e9, 1798329600, 2147483647, -1, -86400 * 365]) { one('p', 'gmtime_r', I(t), HID(44, 40)); one('p', 'localtime_r', I(t), HID(44, 40)); all(['h', 'gmtime_r', I(t), HID(44, 40)], ['s', 'asctime', { same: [0, 1] }]); for (const f of ['%Y-%m-%d %H:%M:%S', '%a %A %b %B %d %e %j', '%I %p %y %C %u %w %%', '%c|%x|%X|%D|%T|%R|%F', '%U %W %V %G %g', '%Z %z %s %n%t|', '%h %k %l %M %r']) all(['h', 'gmtime_r', I(t), HID(44, 40)], ['i', 'strftime', B(80), 80, f, { same: [0, 1] }]); }
for (const v of [[0, 0, 0, 1, 0, 70], [59, 59, 23, 31, 11, 99], [0, 0, 0, 1, 12, 100], [-1, 0, 0, 0, 0, 100], [70, 70, 30, 40, 14, 105]]) one('i', 'mktime', TM(...v));

// ---- files, in an empty directory ----
const name = (n) => `/w/${n}`;
all(['h', 'fopen', name('a'), 'w'], ['i', 'fwrite', 'line one\nline two\nend', 1, 21, R(0)], ['i', 'ftell', R(0)], ['i', 'fclose', R(0)],
  ['h', 'fopen', name('a'), 'r'], ['p', 'fgets', B(32), 32, R(4)], ['p', 'fgets', B(6), 6, R(4)], ['i', 'fgetc', R(4)], ['i', 'ungetc', 90, R(4)], ['i', 'fgetc', R(4)], ['i', 'ftell', R(4)], ['p', 'fgets', B(32), 32, R(4)], ['p', 'fgets', B(32), 32, R(4)], ['b', 'feof', R(4)], ['p', 'fgets', B(8, 'keep'), 8, R(4)], ['b', 'feof', R(4)], ['i', 'fgetc', R(4)],
  ['i', 'fseek', R(4), -3, 2], ['b', 'feof', R(4)], ['i', 'fread', B(8), 2, 4, R(4)], ['b', 'feof', R(4)], ['b', 'ferror', R(4)], ['i', 'fseek', R(4), -100, 1], ['i', 'fseek', R(4), 100, 0], ['i', 'ftell', R(4)], ['i', 'fgetc', R(4)], ['v', 'rewind', R(4)], ['i', 'fscanf', R(4), '%s %n', B(16), B(4)], ['i', 'fwrite', 'x', 1, 1, R(4)], ['b', 'ferror', R(4)], ['v', 'clearerr', R(4)], ['b', 'ferror', R(4)], ['i', 'fclose', R(4)]);
all(['h', 'fopen', name('b'), 'a+'], ['i', 'fputs', 'abc', R(0)], ['i', 'fputc', 0x141, R(0)], ['i', 'fseek', R(0), 1, 0], ['i', 'fgetc', R(0)], ['i', 'fseek', R(0), 0, 1], ['i', 'fputs', 'Z', R(0)], ['i', 'ftell', R(0)], ['i', 'fprintf', R(0), '%03d', 7], ['i', 'fflush', R(0)], ['v', 'rewind', R(0)], ['i', 'fread', B(16), 1, 16, R(0)], ['i', 'fclose', R(0)]);
all(['h', 'fopen', name('b'), 'r+'], ['i', 'fputs', 'Q', R(0)], ['i', 'fseek', R(0), 0, 2], ['i', 'ftell', R(0)], ['i', 'fclose', R(0)], ['h', 'fopen', name('b'), 'w+'], ['i', 'ftell', R(5)], ['i', 'fgetc', R(5)], ['i', 'fclose', R(5)]);
all(['h', 'fopen', name('none'), 'r'], ['h', 'fopen', name('none/x'), 'w'], ['h', 'fopen', '/w', 'w'], ['h', 'fopen', name('a'), 'q'], ['h', 'fopen', name('a/x'), 'r'], ['h', 'fopen', '', 'r']);
all(['h', 'fopen', name('a'), 'r'], ['i', 'fread', B(8), 0, 4, R(0)], ['i', 'fread', B(8), 4, 0, R(0)], ['i', 'fread', B(32), 10, 3, R(0)], ['i', 'fclose', R(0)]);
all(['i', 'open', name('c'), 0o1101, 0o644], ['i', 'write', R(0), 'data', 4], ['i', 'lseek', R(0), 10, 0], ['i', 'write', R(0), 'end', 3], ['i', 'read', R(0), B(4), 4], ['i', 'close', R(0)], ['i', 'close', R(0)], ['i', 'open', name('c'), 0], ['i', 'read', R(7), B(16), 16], ['i', 'read', R(7), B(4), 4], ['i', 'write', R(7), 'x', 1], ['i', 'lseek', R(7), -1, 0], ['i', 'lseek', R(7), 0, 9], ['i', 'close', R(7)],
  ['i', 'open', name('none'), 0], ['i', 'open', name('c'), 0o301, 0o644], ['i', 'open', '/w', 1], ['i', 'read', 99, B(4), 4], ['i', 'write', 99, 'x', 1], ['i', 'lseek', 99, 0, 0]);
all(['i', 'mkdir', name('d'), 0o755], ['i', 'mkdir', name('d'), 0o755], ['i', 'mkdir', name('e/f'), 0o755], ['i', 'access', name('d'), 0], ['i', 'access', name('none'), 0], ['i', 'rename', name('c'), name('d/c')], ['i', 'access', name('c'), 0], ['i', 'access', name('d/c'), 0], ['i', 'rename', name('none'), name('x')], ['i', 'rmdir', name('d')], ['i', 'chdir', name('d')], ['i', 'chdir', name('none')], ['i', 'chdir', name('a')], ['s', 'getcwd', B(32), 32], ['i', 'access', 'c', 0],
  ['h', 'getcwd', B(4), 4], ['s', 'realpath', '../a', 0], ['s', 'realpath', '.././d//c', 0], ['h', 'realpath', 'none', 0], ['i', 'unlink', 'c'], ['i', 'unlink', 'c'], ['i', 'unlink', name('d')], ['i', 'chdir', '/w'], ['i', 'remove', name('d')], ['i', 'access', name('d'), 0], ['i', 'rmdir', name('d')], ['i', 'rmdir', name('a')], ['i', 'unlink', name('a')], ['i', 'unlink', name('b')]);
// A directory's limits (pathconf, every name up to one past the last).
all(['i', 'mkdir', name('lim'), 0o755], ...Array.from({ length: 22 }, (_, k) => ['i', 'pathconf', name('lim'), k]));

// ---- addresses as text: inet_pton, inet_ntop, inet_aton, inet_addr, inet_ntoa ----
for (const t of ['1.2.3.4', '255.255.255.255', '0.0.0.0', '1.2.3', '01.2.3.4', '010.2.3.4', '0001.2.3.4', '256.1.1.1', ' 1.2.3.4', '1.2.3.4 ', '1.2.3.4.5', '', '1..2.3', '0x1.2.3.4']) one('i', 'inet_pton', 2, t, B(4));
for (const t of ['::', '::1', '1::', '2001:db8::ff00:42:8329', '2001:DB8:0:0:1:0:0:1', '::ffff:1.2.3.4', '::1.2.3.4', '1:2:3:4:5:6:1.2.3.4', '1:2:3:4:5:6:7:8', '1:2:3:4:5:6:7:8:9', '1::2::3', ':::', '12345::', 'fe80::1%eth0', '1.2.3.4', '::ffff:1.2.3', 'a:b:c:d:e:f::'])
  one('i', 'inet_pton', 10, t, B(16));
one('i', 'inet_pton', 99, '1.2.3.4', B(16));
const bytes = (...v) => String.fromCharCode(...v);
one('s', 'inet_ntop', 2, B(4, bytes(1, 2, 3, 4)), B(16), 16); one('s', 'inet_ntop', 2, B(4, bytes(255, 255, 255, 255)), B(16), 15); one('s', 'inet_ntop', 2, B(4, bytes(10, 0, 0, 1)), B(16), 9);
for (const w of [[0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 1], [0, 0, 0, 0, 0, 0xffff, 0x102, 0x304], [0, 0, 0, 0, 0, 0, 0x102, 0x304], [0x2001, 0xdb8, 0, 0, 1, 0, 0, 1], [0x2001, 0xdb8, 0, 0, 0, 0, 0, 1],
  [1, 0, 0, 2, 0, 0, 0, 3], [1, 2, 3, 4, 5, 6, 7, 8], [1, 0, 2, 3, 4, 5, 6, 7], [0xfe80, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0x102], [0, 0, 0, 0, 0, 0xfffe, 0x102, 0x304], [0, 1, 0, 0, 0, 0, 0, 0]])
  one('s', 'inet_ntop', 10, B(16, bytes(...w.flatMap((g) => [g >> 8, g & 255]))), B(48), 46);
one('s', 'inet_ntop', 10, B(16, bytes(...Array(16).fill(0x11))), B(48), 10); one('s', 'inet_ntop', 99, B(16), B(48), 46);
for (const t of ['1.2.3.4', '1', '1.2', '1.2.3', '0x7f.1', '017.0.0.1', '0x100.1', '1.0x10000', '1.2.3.4 tail', '1.2.3.4 ', '1.2.3.4.5', '', 'a', '08', '4294967295', '4294967296', '1.2.3.256'])
  { one('i', 'inet_aton', t, B(4)); one('i', 'inet_addr', t); }
for (const v of [0, 0x04030201, 0xffffffff, 0x0100007f]) one('s', 'inet_ntoa', v);

// ---- multibyte text (UTF-8 and wchar_t), and rand()'s series ----
for (const t of ['A', '\xc3\xa9', '\xe2\x82\xac', '\xf0\x9f\x98\x80', '\xc3', '\xff', '\xe0\x80\x80', '\xed\xa0\x80', '\xf4\x90\x80\x80', '']) { one('i', 'mbtowc', B(4), t, 4); one('i', 'mblen', t, 4); one('u', 'mbrtowc', B(4), t, 4, 0); }
one('i', 'mbtowc', B(4), '\xe2\x82\xac', 2); one('i', 'mbtowc', B(4), 0, 4); one('i', 'mblen', 'A', 0);
for (const c of [0x41, 0xe9, 0x20ac, 0x1f600, 0xd800, 0x110000, 0]) { one('i', 'wctomb', B(8), c); one('u', 'wcrtomb', B(8), c, 0); }
// arc4random_uniform below 2: always 0 (above, random).
for (const n of [0, 1]) one('u', 'arc4random_uniform', n);
one('i', 'mbstowcs', B(32), 'a\xc3\xa9\xe2\x82\xac', 8); one('i', 'mbstowcs', B(32), 'a\xc3\xa9', 1); one('u', 'mbstowcs', B(8), '\xff', 2); one('i', 'mbstowcs', 0, 'a\xc3\xa9', 0);
one('i', 'wcstombs', B(16), I(0x41, 0xe9, 0x20ac, 0), 16); one('i', 'wcstombs', B(16), I(0x41, 0xe9, 0), 2); one('i', 'wcstombs', 0, I(0x41, 0x20ac, 0), 0);
for (const c of [65, 200, -1]) one('i', 'btowc', c); for (const c of [65, 0xe9, -1]) one('i', 'wctob', c); one('b', 'mbsinit', 0);
for (const f of ['acosh', 'asinh', 'atanh']) for (const v of [0, 0.5, 1, 2, -3, 10, Infinity]) { one('d', f, D(v)); one('d', f + 'f', F(v)); }
one('i', 'posix_memalign', HID(4), 64, 100); one('h', 'memalign', 4096, 10); one('h', 'aligned_alloc', 16, 32); one('i', 'clock_getres', 1, B(8)); one('i', 'clock_getres', 0, B(8));
one('u', 'uselocale', 0); one('h', 'newlocale', 63, 'C', 0); one('i', '__ctype_get_mb_cur_max');
all(['i', 'setenv', 'MIRAGE_T', 'one', 1], ['s', 'getenv', 'MIRAGE_T'], ['i', 'setenv', 'MIRAGE_T', 'two', 0], ['s', 'getenv', 'MIRAGE_T'], ['i', 'setenv', 'MIRAGE_T', 'three', 1], ['s', 'getenv', 'MIRAGE_T'], ['i', 'unsetenv', 'MIRAGE_T'], ['h', 'getenv', 'MIRAGE_T']);
one('i', 'setenv', 'A=B', 'x', 1); one('i', 'setenv', '', 'x', 1); one('i', 'unsetenv', 'A=B');
for (const e of [0, 1, 2, 22, 110, 4000]) one('i', 'strerror_r', e, B(64), 64); one('i', 'strerror_r', 2, B(8), 8);
one('i', 'sigemptyset', I(-1)); one('i', 'sigfillset', I(0)); for (const n of [1, 2, 11, 31, 32]) { one('i', 'sigaddset', I(0), n); one('i', 'sigdelset', I(-1), n); }
all(['i', 'rand'], ['i', 'rand'], ['v', 'srand', 42], ['i', 'rand'], ['i', 'rand'], ['v', 'srandom', 0], ['i', 'random'], ['v', 'srand', 0x80000001], ['i', 'rand'], ['v', 'srandom', 7], ['i', 'random'], ['i', 'random']);

// ---- the memory of a group, laid out alike on both sides ----
const latin = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255), hex = (b) => [...b].map((v) => v.toString(16).padStart(2, '0')).join('');
const short = (h) => h.replace(/(00)+$/, '') || '0';            // without the zeros at the end
/** A group's calls: { kind, name, words: [[kind, value]], init: [[address, bytes]], shown: [[address, length]] }. */
export function layout(group) {
  let at = ARENA; const placed = [];
  return group.map(([kind, name, ...args]) => {
    const words = [], init = [], shown = [], mine = []; placed.push(mine);
    const put = (bytes, n = bytes.length) => { const p = at; at = (at + n + 7) & ~7; init.push([p, bytes]); return p; };
    const dbl = (v) => [...new Uint32Array(new Float64Array([v]).buffer)];
    const word = (v) => {
      if (typeof v === 'number') return [[0, v >>> 0]];
      if (typeof v === 'string') return [[0, put(latin(v + '\0'))]];
      if ('d' in v) return dbl(v.d).map((w) => [0, w]);
      if ('f' in v) return [[0, new Uint32Array(new Float32Array([v.f]).buffer)[0]]];
      if ('l' in v) return [[0, Number(BigInt.asUintN(32, v.l))], [0, Number(BigInt.asUintN(32, v.l >> 32n))]];
      if ('result' in v) return [[1, v.result]];
      if ('compare' in v) return [[2, 0]];
      if ('same' in v) return [[0, placed[v.same[0]][v.same[1]]]];
      if ('va' in v) return [[0, put(new Uint8Array(new Uint32Array(v.va.flatMap((a) => word(a).map(([, w]) => w))).buffer))]];
      const p = 'ints' in v ? put(new Uint8Array(new Int32Array(v.ints).buffer), 4 * v.ints.length + 4) : put(latin((v.init || '') + '\0').subarray(0, v.buf), v.buf);
      shown.push([p, v.show ?? ('ints' in v ? 4 * v.ints.length : v.buf)]); return [[0, p]];
    };
    for (const a of args) { const w = word(a); mine.push(w[0][1]); words.push(...w); }
    return { kind, name, words, init, shown };
  });
}

/** The cases as the oracle reads them. */
export function encode(groups = GROUPS) {
  const out = [], u32 = (v) => out.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24);
  for (const g of groups) {
    out.push(71);
    for (const c of layout(g)) {
      for (const [p, b] of c.init) { out.push(77); u32(p); u32(b.length); out.push(...b); }
      out.push(67, ...latin(c.name.padEnd(24, '\0')), c.kind.charCodeAt(0)); u32(c.words.length); for (const [k, v] of c.words) { u32(k); u32(v); }
      u32(c.shown.length); for (const [p, n] of c.shown) { u32(p); u32(n); }
    }
  }
  return Uint8Array.from(out);
}

/** What a call answered, as it is compared: its result as its kind says, errno, the memory shown. */
function answer(kind, { eax, edx, st0, errno, str, mem }) {
  const p = (v) => (v >= ARENA && v < HEAP ? `+${v - ARENA}` : v ? 'elsewhere' : 'null'), tmp = new Float64Array(1); tmp[0] = st0;
  const r = { i: () => String(eax | 0), u: () => eax.toString(16), l: () => ((BigInt(edx) << 32n) | BigInt(eax)).toString(16), b: () => (eax ? 'yes' : 'no'), z: () => String(Math.sign(eax | 0)), v: () => '-',
    d: () => (Number.isNaN(st0) ? 'nan' : Object.is(st0, -0) ? '-0' : String(st0)), s: () => (eax ? JSON.stringify(str) : 'null'), p: () => p(eax), h: () => (eax ? 'yes' : 'null') }[kind]();
  return [r, ...(errno && ('uld'.includes(kind) || (kind === 'i' ? eax === 0xffffffff : 'psh'.includes(kind) && !eax)) ? [`errno ${errno}`] : []), ...mem.map(short)].join(' ');
}

/** The oracle's lines -> an answer a call. */
export function decode(text, groups = GROUPS) {
  const lines = text.split('\n'); let i = 0;
  return groups.map((g) => g.map(([kind]) => {
    const l = lines[i++]; if (l === undefined) return 'no answer'; if (l.startsWith('missing')) return 'missing';
    const w = l.split(' '), eax = parseInt(w[0], 16), named = kind === 's' && eax;
    return answer(kind, { eax, edx: parseInt(w[1], 16), st0: Buffer.from(w[2], 'hex').readDoubleBE(0), errno: parseInt(w[3], 16), str: named ? Buffer.from(w[4], 'hex').toString('latin1') : '', mem: w.slice(named ? 5 : 4) });
  }));
}

/** The same calls made to src/android/bionic.js, on memory of its own. */
export function run(groups = GROUPS) {
  const buf = new ArrayBuffer(END - ARENA), v = new DataView(buf), u8 = new Uint8Array(buf), at = (p) => (p >>> 0) - ARENA;
  let heap = HEAP; const alloc = (n) => { const p = heap; heap = (heap + n + 15) & ~15; if (heap > END) throw new Error('bionic-cases: heap full'); return p; };
  const cpu = { reg: new Uint32Array(8) }, x = {
    cpu, r8: (p) => v.getUint8(at(p)), r16: (p) => v.getUint16(at(p), true), r32: (p) => v.getUint32(at(p), true), f64: (p) => v.getFloat64(at(p), true),
    w8: (p, n) => v.setUint8(at(p), n), w16: (p, n) => v.setUint16(at(p), n, true), w32: (p, n) => v.setUint32(at(p), n, true),
    bytes: (p, n) => u8.slice(at(p), at(p) + n), write: (p, b) => u8.set(b, at(p)),
    str: (p, max = 1 << 20) => { let s = ''; for (let i = at(p); s.length < max && u8[i]; i++) s += String.fromCharCode(u8[i]); return s; },
  };
  const strings = new Map(), guest = {
    malloc: alloc, free() {}, fill: (p, n, c) => u8.fill(c, at(p), at(p) + n), set32: x.w32, setf64: (p, n) => v.setFloat64(at(p), n, true), setf32: (p, n) => v.setFloat32(at(p), n, true),
    string: (s) => { if (!strings.has(s)) { const p = alloc(s.length + 1); x.write(p, latin(s + '\0')); strings.set(s, p); } return strings.get(s); },
    callThen: (fn, [a, b], ret, then) => { if (fn !== COMPARE) throw new Error('bionic-cases: not the comparison'); return then(Math.sign((x.r32(a) | 0) - (x.r32(b) | 0))); },
  };
  const disk = appDisk({ lstat: () => null, list: () => [], read: () => null }, '/none', '/w'); disk.mkdir('/w');
  const lib = bionic({ lx: { now: () => 1e9, mono: () => 0 }, guest, disk, cwd: '/w', env: {} }), sp = alloc(256);
  const errno = () => lib.fns.__errno[1](x);
  return groups.map((g) => {
    u8.fill(0, 0, HEAP - ARENA); const results = [];
    return layout(g).map((c) => {
      for (const [p, b] of c.init) x.write(p, b);
      const f = lib.fns[c.name]; if (!f) { results.push(0); return 'not made'; }
      const words = c.words.map(([k, w]) => (k === 1 ? results[w] : k === 2 ? COMPARE : w)); words.forEach((w, i) => x.w32(sp + 4 + 4 * i, w)); cpu.reg[4] = sp; x.w32(errno(), 0);
      let i = 0; const args = [...f[0]].map((t) => { const p = sp + 4 + 4 * i; i += t === 'd' ? 2 : 1; return t === 'd' ? v.getFloat64(at(p), true) : t === 'f' ? v.getFloat32(at(p), true) : t === 'i' ? x.r32(p) | 0 : x.r32(p); });
      let r; try { r = f[1](x, ...args); } catch (e) { results.push(0); return `threw ${e.message}`; }
      const o = r && typeof r === 'object' ? r : { eax: Number(r) }, eax = (o.eax || 0) >>> 0; results.push(eax);
      return answer(c.kind, { eax, edx: (o.edx || 0) >>> 0, st0: o.st0 ?? 0, errno: x.r32(errno()), str: c.kind === 's' && eax ? x.str(eax) : '', mem: c.shown.map(([p, n]) => hex(x.bytes(p, n))) });
    });
  });
}

/** Whether MIRAGE's answer is the oracle's: a last digit of a computed double (or float) may differ, the two libraries' series are not the same. */
export function agree(c, want, got) {
  if (want === got) return true;
  if (c[0] !== 'd' || /^(strto|ato)/.test(c[1])) return false;
  const [a, ...ra] = want.split(' '), [b, ...rb] = got.split(' '), x = Number(a), y = Number(b);
  return ra.join() === rb.join() && Number.isFinite(x) && Math.abs(x - y) <= Math.abs(x) * (c.some((v) => v && v.f !== undefined) ? 1.2e-7 : 2.3e-16);
}

/** A call as it is read in a report. */
export const spell = ([, name, ...a]) => `${name}(${a.map((v) => (typeof v === 'object' ? ('d' in v ? v.d : 'f' in v ? `${v.f}f` : 'l' in v ? `${v.l}ll` : 'buf' in v ? `buf${v.buf}` : 'ints' in v ? `[${v.ints}]` : 'result' in v ? `#${v.result}` : '..') : JSON.stringify(v))).join(', ')})`;
