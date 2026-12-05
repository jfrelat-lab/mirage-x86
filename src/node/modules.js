// modules.js — the rest of Node's built-in modules (util, os, assert, url, readline, timers, string_decoder,
// module, child_process...), the globals they bring, and require: CommonJS from the guest's own files,
// node_modules and package.json as Node resolves them. A part of the HLE node (src/node/kernel.js).
export function modules(N) {
  const G = N.global, path = N.path, fs = N.fs;

  // ---- util ---------------------------------------------------------------------------------------
  const tag = (v) => Object.prototype.toString.call(v).slice(8, -1);
  const types = {
    isDate: (v) => tag(v) === 'Date', isRegExp: (v) => tag(v) === 'RegExp', isMap: (v) => tag(v) === 'Map', isSet: (v) => tag(v) === 'Set',
    isWeakMap: (v) => tag(v) === 'WeakMap', isWeakSet: (v) => tag(v) === 'WeakSet', isPromise: (v) => tag(v) === 'Promise', isNativeError: (v) => v instanceof Error,
    isTypedArray: (v) => ArrayBuffer.isView(v) && !(v instanceof DataView), isUint8Array: (v) => tag(v) === 'Uint8Array', isArrayBuffer: (v) => tag(v) === 'ArrayBuffer',
    isAnyArrayBuffer: (v) => tag(v) === 'ArrayBuffer' || tag(v) === 'SharedArrayBuffer', isSharedArrayBuffer: (v) => tag(v) === 'SharedArrayBuffer', isDataView: (v) => tag(v) === 'DataView',
    isArrayBufferView: (v) => ArrayBuffer.isView(v), isAsyncFunction: (v) => tag(v) === 'AsyncFunction' || tag(v) === 'AsyncGeneratorFunction', isGeneratorFunction: (v) => /GeneratorFunction$/.test(tag(v)),
    isGeneratorObject: (v) => tag(v) === 'Generator', isBoxedPrimitive: (v) => v !== null && typeof v === 'object' && ['Number', 'String', 'Boolean', 'BigInt', 'Symbol'].includes(tag(v)),
    isNumberObject: (v) => typeof v === 'object' && tag(v) === 'Number', isStringObject: (v) => typeof v === 'object' && tag(v) === 'String', isBooleanObject: (v) => typeof v === 'object' && tag(v) === 'Boolean',
    isSymbolObject: (v) => typeof v === 'object' && tag(v) === 'Symbol', isBigIntObject: (v) => typeof v === 'object' && tag(v) === 'BigInt', isProxy: () => false, isExternal: () => false,
    isModuleNamespaceObject: (v) => tag(v) === 'Module', isMapIterator: (v) => tag(v) === 'Map Iterator', isSetIterator: (v) => tag(v) === 'Set Iterator', isArgumentsObject: (v) => tag(v) === 'Arguments',
    isKeyObject: () => false, isCryptoKey: () => false, isFloat32Array: (v) => tag(v) === 'Float32Array', isFloat64Array: (v) => tag(v) === 'Float64Array', isInt8Array: (v) => tag(v) === 'Int8Array',
    isInt16Array: (v) => tag(v) === 'Int16Array', isInt32Array: (v) => tag(v) === 'Int32Array', isUint16Array: (v) => tag(v) === 'Uint16Array', isUint32Array: (v) => tag(v) === 'Uint32Array',
    isUint8ClampedArray: (v) => tag(v) === 'Uint8ClampedArray', isBigInt64Array: (v) => tag(v) === 'BigInt64Array', isBigUint64Array: (v) => tag(v) === 'BigUint64Array',
  };
  const deepEqual = (a, b, strict, memo = new Map()) => {
    if (strict ? Object.is(a, b) : a == b || (Number.isNaN(a) && Number.isNaN(b))) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
    if (strict && Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
    if (tag(a) !== tag(b)) return false;
    if (memo.get(a) === b) return true;
    memo.set(a, b);
    if (a instanceof Date) { if (a.getTime() !== b.getTime()) return false; }
    else if (a instanceof RegExp) { if (String(a) !== String(b) || a.lastIndex !== b.lastIndex) return false; }
    else if (types.isBoxedPrimitive(a)) { if (!Object.is(a.valueOf(), b.valueOf())) return false; }
    else if (a instanceof Error) { if (a.message !== b.message || a.name !== b.name) return false; }
    if (ArrayBuffer.isView(a)) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i]) && (strict || a[i] != b[i])) return false; }
    if (a instanceof Map) {
      if (a.size !== b.size) return false;
      for (const [k, v] of a) { if (!b.has(k)) { let found = false; for (const [k2, v2] of b) if (deepEqual(k, k2, strict, memo) && deepEqual(v, v2, strict, memo)) { found = true; break; } if (!found) return false; } else if (!deepEqual(v, b.get(k), strict, memo)) return false; }
    }
    if (a instanceof Set) {
      if (a.size !== b.size) return false;
      for (const v of a) if (!b.has(v)) { let found = false; for (const v2 of b) if (deepEqual(v, v2, strict, memo)) { found = true; break; } if (!found) return false; }
    }
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) { if (!Object.prototype.hasOwnProperty.call(b, k)) return false; if (!deepEqual(a[k], b[k], strict, memo)) return false; }
    if (strict) {
      const sa = Object.getOwnPropertySymbols(a).filter((s) => Object.prototype.propertyIsEnumerable.call(a, s)), sb = Object.getOwnPropertySymbols(b).filter((s) => Object.prototype.propertyIsEnumerable.call(b, s));
      if (sa.length !== sb.length) return false;
      for (const s of sa) if (!deepEqual(a[s], b[s], strict, memo)) return false;
    }
    return true;
  };
  const kCustomPromisify = Symbol.for('nodejs.util.promisify.custom');
  const promisify = (f) => {
    if (typeof f !== 'function') throw N.invalidArg('original', 'of type function', f);
    if (f[kCustomPromisify]) return f[kCustomPromisify];
    const p = function (...args) { return new Promise((resolve, reject) => { f.call(this, ...args, (err, ...values) => (err ? reject(err) : resolve(values.length > 1 && f.__multi ? values : values[0]))); }); };
    Object.setPrototypeOf(p, Object.getPrototypeOf(f));
    Object.defineProperty(p, kCustomPromisify, { value: p });
    return Object.defineProperties(p, Object.getOwnPropertyDescriptors(f));
  };
  promisify.custom = kCustomPromisify;
  const deprecated = new Set();
  /*
   * WHO CALLED. A module here is compiled from text (src/node/worker.js): in the page, by new Function with
   * its path as sourceURL, where V8's CallSite#getFileName answers null and only getScriptNameOrSourceURL
   * names the file. Error.prepareStackTrace becomes an accessor that hands the program's function call
   * sites whose getFileName falls back on that name -- as Node's own, where every module is a file (pino
   * resolves its transports from there; callsites, depd, caller-path read it too). util.getCallSites, from
   * the same sites, MIRAGE's own frames left out.
   */
  const RawError = G.Error, rawPrepare = Object.getOwnPropertyDescriptor(RawError, 'prepareStackTrace');
  const ownFrame = (n) => !n || n.startsWith('mirage-node:') || /^(https?|blob):/.test(n) || /\/src\/node\/[\w-]+\.js$/.test(n);
  const named = (c) => new Proxy(c, { get(t, k) {
    if (k === 'getFileName') return () => t.getFileName() || t.getScriptNameOrSourceURL() || t.getFileName();
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
  } });
  let userPrepare, wrapped = new WeakMap(), unwrapped = new WeakMap();
  if (!rawPrepare || rawPrepare.configurable) {
    Object.defineProperty(RawError, 'prepareStackTrace', { configurable: true, enumerable: false,
      get() {
        if (typeof userPrepare !== 'function') return userPrepare;
        let w = wrapped.get(userPrepare);
        if (!w) { const f = userPrepare; w = function prepareStackTrace(e, sites) { return f.call(this, e, sites.map(named)); }; wrapped.set(f, w); unwrapped.set(w, f); }
        return w;
      },
      set(f) { userPrepare = unwrapped.get(f) || f; } });
    if (rawPrepare && 'value' in rawPrepare) userPrepare = rawPrepare.value;
  }
  const callSites = () => {
    const keep = userPrepare; userPrepare = (_, s) => s;
    const holder = {}; try { RawError.captureStackTrace(holder, getCallSites); return holder.stack; } finally { userPrepare = keep; }
  };
  function getCallSites(frames = 8, opts) {
    if (typeof frames === 'object') frames = 8;
    const sites = (callSites() || []).map(named).filter((c) => !ownFrame(c.getFileName()));
    return sites.slice(0, frames).map((c) => ({ functionName: c.getFunctionName() || '', scriptId: String(c.getScriptId ? c.getScriptId() : 0),
      scriptName: c.getFileName(), lineNumber: c.getLineNumber(), columnNumber: c.getColumnNumber(), column: c.getColumnNumber() }));
  }
  const util = {
    getCallSites, getCallSite: getCallSites,
    inspect: N.inspect, format: N.format, formatWithOptions: N.formatWithOptions, types, promisify,
    isDeepStrictEqual: (a, b) => deepEqual(a, b, true),
    inherits: (ctor, superCtor) => { Object.defineProperty(ctor, 'super_', { value: superCtor, writable: true, configurable: true }); Object.setPrototypeOf(ctor.prototype, superCtor.prototype); },
    deprecate: (fn, msg, code) => { const w = function (...a) { if (!deprecated.has(code || msg)) { deprecated.add(code || msg); N.process.emitWarning(msg, 'DeprecationWarning', code); } return new.target ? Reflect.construct(fn, a, new.target) : fn.apply(this, a); }; Object.setPrototypeOf(w, fn); return w; },
    callbackify: (f) => function (...a) { const cb = a.pop(); f.apply(this, a).then((v) => N.nextTick(cb, null, v), (e) => N.nextTick(cb, e)); },
    debuglog: () => { const f = () => {}; f.enabled = false; return f; },
    inspectSymbol: N.inspect.custom, TextEncoder: G.TextEncoder || N.TextEncoder, TextDecoder: G.TextDecoder || N.TextDecoder,
    isArray: Array.isArray, isBoolean: (v) => typeof v === 'boolean', isNull: (v) => v === null, isNullOrUndefined: (v) => v == null, isNumber: (v) => typeof v === 'number',
    isString: (v) => typeof v === 'string', isSymbol: (v) => typeof v === 'symbol', isUndefined: (v) => v === undefined, isRegExp: types.isRegExp, isObject: (v) => v !== null && typeof v === 'object',
    isDate: types.isDate, isError: (v) => v instanceof Error, isFunction: (v) => typeof v === 'function', isPrimitive: (v) => v === null || (typeof v !== 'object' && typeof v !== 'function'),
    stripVTControlCharacters: (s) => s.replace(/[\u001B\u009B][[\]()#;?]*(?:(?:(?:(?:;[-a-zA-Z\d/#&.:=?%@~_]+)*|[a-zA-Z\d]+(?:;[-a-zA-Z\d/#&.:=?%@~_]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-ntqry=><~]))/g, ''),
    styleText: (fmt, text) => text, toUSVString: (s) => String(s).toWellFormed(), getSystemErrorName: (n) => (N.ERRORS[-n] || ['Unknown system error ' + n])[0],
    getSystemErrorMap: () => new Map(Object.entries(N.ERRORS).map(([n, v]) => [-n, v])), aborted: () => new Promise(() => {}),
    parseArgs: (cfg = {}) => parseArgs(cfg),
  };
  // util.parseArgs, as Node's: options long and short, booleans and strings, positionals, strict.
  const parseArgs = ({ args = N.process.argv.slice(2), options = {}, strict = true, allowPositionals = !strict, tokens: wantTokens = false, allowNegative = false } = {}) => {
    const values = { __proto__: null }, positionals = [], tokens = [];
    const shortOf = {}; for (const [name, o] of Object.entries(options)) if (o.short) shortOf[o.short] = name;
    const unknown = (raw) => N.nodeError(TypeError, 'ERR_PARSE_ARGS_UNKNOWN_OPTION', `Unknown option '${raw}'${allowPositionals ? '' : ". To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- \"" + raw + "\""}`);
    const store = (name, value, raw) => {
      const o = options[name];
      if (!o) { if (strict) throw unknown(raw); values[name] = value === undefined ? true : value; return; }
      if (o.type === 'string' && value === undefined && strict) throw N.nodeError(TypeError, 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE', `Option '${o.short ? `-${o.short}, ` : ''}--${name} <value>' argument missing`);
      if (o.type === 'boolean' && value !== undefined && strict) throw N.nodeError(TypeError, 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE', `Option '${o.short ? `-${o.short}, ` : ''}--${name}' does not take an argument`);
      const v = o.type === 'boolean' ? (value === undefined ? true : value) : value;
      if (o.multiple) (values[name] ||= []).push(v); else values[name] = v;
    };
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '--') { positionals.push(...args.slice(i + 1)); break; }
      if (a.startsWith('--')) {
        const eq = a.indexOf('='), name = eq > 0 ? a.slice(2, eq) : a.slice(2);
        if (allowNegative && name.startsWith('no-') && options[name.slice(3)]?.type === 'boolean') { values[name.slice(3)] = false; continue; }
        let value = eq > 0 ? a.slice(eq + 1) : undefined;
        if (value === undefined && options[name]?.type === 'string' && i + 1 < args.length) value = args[++i];
        store(name, value, a); tokens.push({ kind: 'option', name, rawName: eq > 0 ? a.slice(0, eq) : a, index: i, value, inlineValue: eq > 0 });
      } else if (a.startsWith('-') && a.length > 1) {
        for (let j = 1; j < a.length; j++) {
          const s = a[j], name = shortOf[s] ?? s;
          if (options[name]?.type === 'string') { const value = j + 1 < a.length ? a.slice(j + 1) : args[++i]; store(name, value, `-${s}`); break; }
          store(name, undefined, `-${s}`);
        }
      } else {
        if (!allowPositionals) throw N.nodeError(TypeError, 'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL', `Unexpected argument '${a}'. This command does not take positional arguments`);
        positionals.push(a);
      }
    }
    for (const [name, o] of Object.entries(options)) if (values[name] === undefined && o.default !== undefined) values[name] = o.default;
    return wantTokens ? { values, positionals, tokens } : { values, positionals };
  };
  N.util = util;

  // ---- os -----------------------------------------------------------------------------------------
  // The machine's interfaces: its loopback, and eth0, its way out (the kernel's FETCH reaches npm's
  // registry) -- as a VM's user network numbers it. yarn 1 calls a machine with loopback only offline.
  const networkInterfaces = () => ({
    lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: true, cidr: '127.0.0.1/8' },
      { address: '::1', netmask: 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', family: 'IPv6', mac: '00:00:00:00:00:00', internal: true, cidr: '::1/128', scopeid: 0 }],
    eth0: [{ address: '10.0.2.15', netmask: '255.255.255.0', family: 'IPv4', mac: '52:54:00:12:34:56', internal: false, cidr: '10.0.2.15/24' }],
  });
  const uname = () => N.scope(() => { const va = N.alloc(390); N.sys(122, va); const f = (i) => N.cstr(va + i * 65); return { sysname: f(0), nodename: f(1), release: f(2), version: f(3), machine: f(4) }; });
  const os = {
    EOL: '\n', devNull: '/dev/null', platform: () => 'linux', type: () => uname().sysname, release: () => uname().release, version: () => uname().version, machine: () => uname().machine, arch: () => 'ia32',
    hostname: () => uname().nodename, homedir: () => N.process.env.HOME || '/root', tmpdir: () => { const t = N.process.env.TMPDIR || N.process.env.TMP || N.process.env.TEMP || '/tmp'; return t.length > 1 && t.endsWith('/') ? t.slice(0, -1) : t; },
    endianness: () => 'LE', uptime: () => N.scope(() => { const va = N.alloc(64); N.sys(116, va); return N.u32(va); }),
    totalmem: () => N.scope(() => { const va = N.alloc(64); N.sys(116, va); return N.u32(va + 16) * (N.u32(va + 52) || 1); }),
    freemem: () => N.scope(() => { const va = N.alloc(64); N.sys(116, va); return N.u32(va + 20) * (N.u32(va + 52) || 1); }),
    availableParallelism: () => 1, cpus: () => [{ model: 'MIRAGE x86', speed: 0, times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 } }],
    loadavg: () => [0, 0, 0], networkInterfaces, getPriority: () => 0, setPriority: () => {},
    userInfo: () => { const uid = N.process.getuid(), gid = N.process.getgid(); let username = String(uid), homedir = os.homedir(), shell = null; try { for (const l of fs.readFileSync('/etc/passwd', 'utf8').split('\n')) { const r = l.split(':'); if (+r[2] === uid) { username = r[0]; homedir = r[5]; shell = r[6] || null; break; } } } catch { /* none */ } return { uid, gid, username, homedir, shell }; },
    constants: { signals: N.signals, errno: Object.fromEntries(Object.entries(N.ERRORS).map(([n, [c]]) => [c, +n])), priority: { PRIORITY_LOW: 19, PRIORITY_BELOW_NORMAL: 10, PRIORITY_NORMAL: 0, PRIORITY_ABOVE_NORMAL: -7, PRIORITY_HIGH: -14, PRIORITY_HIGHEST: -20 }, UV_UDP_REUSEADDR: 4, dlopen: {} },
  };

  // ---- assert -------------------------------------------------------------------------------------
  // AssertionError's message as Node 26 writes it (lib/internal/assert/assertion_error.js, myers_diff.js):
  // the values inspected one property a line, compared line by line (Myers), without colours.
  const READABLE = {
    deepStrictEqual: 'Expected values to be strictly deep-equal:', partialDeepStrictEqual: 'Expected values to be partially and strictly deep-equal:',
    strictEqual: 'Expected values to be strictly equal:', strictEqualObject: 'Expected "actual" to be reference-equal to "expected":',
    deepEqual: 'Expected values to be loosely deep-equal:', notDeepStrictEqual: 'Expected "actual" not to be strictly deep-equal to:',
    notStrictEqual: 'Expected "actual" to be strictly unequal to:', notStrictEqualObject: 'Expected "actual" not to be reference-equal to "expected":',
    notDeepEqual: 'Expected "actual" not to be loosely deep-equal to:', notIdentical: 'Values have same structure but are not reference-equal:',
    notDeepEqualUnequal: 'Expected values not to be loosely deep-equal:',
  };
  const CUSTOM_DIFF = new Set(['deepStrictEqual', 'strictEqual', 'partialDeepStrictEqual']);
  const inspectValue = (v) => N.inspect(v, { compact: false, customInspect: false, depth: 1000, maxArrayLength: Infinity, showHidden: false, showProxy: false, sorted: true, getters: true });
  const linesEqual = (a, e, comma) => a === e || (comma && (a + ',' === e || a === e + ','));
  const myersDiff = (actual, expected, comma) => {
    const al = actual.length, el = expected.length, max = al + el, v = new Int32Array(2 * max + 1), trace = [];
    for (let level = 0; level <= max; level++) {
      trace.push(new Int32Array(v));
      for (let d = -level; d <= level; d += 2) {
        const o = d + max;
        let x = d === -level || (d !== level && v[o - 1] < v[o + 1]) ? v[o + 1] : v[o - 1] + 1, y = x - d;
        while (x < al && y < el && linesEqual(actual[x], expected[y], comma)) { x++; y++; }
        v[o] = x;
        if (x >= al && y >= el) {
          let bx = al, by = el; const result = [];
          for (let lv = trace.length - 1; lv >= 0; lv--) {
            const tv = trace[lv], dd = bx - by, oo = dd + max;
            const prev = dd === -lv || (dd !== lv && tv[oo - 1] < tv[oo + 1]) ? dd + 1 : dd - 1;
            const px = tv[prev + max], py = px - prev;
            while (bx > px && by > py) { const item = actual[bx - 1]; result.push([0, comma && !item.endsWith(',') ? expected[by - 1] : item]); bx--; by--; }
            if (lv > 0) { if (bx > px) result.push([1, actual[--bx]]); else result.push([-1, expected[--by]]); }
          }
          return result;
        }
      }
    }
  };
  const printMyersDiff = (diff) => {
    let message = '', skipped = false, nop = 0;
    for (let i = diff.length - 1; i >= 0; i--) {
      const [op, value] = diff[i], prev = i < diff.length - 1 ? diff[i + 1][0] : null;
      if (prev === 0 && op !== prev) {
        if (nop === 6) message += `  ${diff[i + 1][1]}\n`;
        else if (nop === 7) message += `  ${diff[i + 2][1]}\n  ${diff[i + 1][1]}\n`;
        else if (nop >= 8) { message += `...\n  ${diff[i + 1][1]}\n`; skipped = true; }
        nop = 0;
      }
      if (op === 1) message += `+ ${value}\n`;
      else if (op === -1) message += `- ${value}\n`;
      else { if (nop < 5) message += `  ${value}\n`; nop++; }
    }
    return { message: `\n${message.trimEnd()}`, skipped };
  };
  const createErrDiff = (actual, expected, operator, custom) => {
    if (operator === 'strictEqual' && ((typeof actual === 'object' && actual !== null && typeof expected === 'object' && expected !== null) || (typeof actual === 'function' && typeof expected === 'function'))) operator = 'strictEqualObject';
    let skipped = false, message = '', header = '+ actual - expected';
    const ia = inspectValue(actual), ie = inspectValue(expected), sa = ia.split('\n'), se = ie.split('\n');
    const simple = sa.length <= 1 && se.length <= 1 && (typeof actual !== 'object' || actual === null || typeof expected !== 'object' || expected === null);
    if (simple) {
      let len = sa[0].length + se[0].length;
      if (typeof actual === 'string') len -= 2;
      if (typeof expected === 'string') len -= 2;
      if (len <= 12 && (actual !== 0 || expected !== 0)) { message = `${sa[0]} !== ${se[0]}`; header = ''; }
      else {
        message = `\n+ ${sa[0]}\n- ${se[0]}`;
        const cols = N.process.stderr.isTTY ? N.process.stderr.columns : 80;
        if (typeof actual === 'string' && typeof expected === 'string' && sa[0].length + se[0].length <= cols) {
          let at = -1; for (let i = 0; i < sa[0].length; i++) if (sa[0][i] !== se[0][i]) { if (i >= 3) at = i; break; }
          if (at !== -1) message += `\n${' '.repeat(at + 2)}^`;
        }
      }
    } else if (ia === ie) {
      operator = 'notIdentical';
      if (sa.length > 50) { message = `${sa.slice(0, 50).join('\n')}\n...}`; skipped = true; } else message = sa.join('\n');
      header = '';
    } else {
      const d = printMyersDiff(myersDiff(sa, se, actual != null && typeof actual === 'object'));
      message = d.message; if (d.skipped) skipped = true;
    }
    return `${custom || READABLE[operator]}\n${header}${skipped ? '\n... Skipped lines' : ''}\n${message}\n`;
  };
  class AssertionError extends Error {
    constructor(o) {
      if (o === null || typeof o !== 'object') throw N.invalidArg('options', 'of type object', o);
      const { message, operator, stackStartFn, stackStartFunction } = o;
      let { actual, expected } = o, text;
      if (message != null) text = CUSTOM_DIFF.has(operator) ? createErrDiff(actual, expected, operator, message) : String(message);
      else if (CUSTOM_DIFF.has(operator)) text = createErrDiff(actual, expected, operator);
      else if (operator === 'notDeepStrictEqual' || operator === 'notStrictEqual') {
        let base = READABLE[operator];
        const res = inspectValue(actual).split('\n');
        if (operator === 'notStrictEqual' && ((typeof actual === 'object' && actual !== null) || typeof actual === 'function')) base = READABLE.notStrictEqualObject;
        if (res.length > 50) { res[46] = '...'; res.length = 47; }
        text = res.length === 1 ? `${base}${res[0].length > 5 ? '\n\n' : ' '}${res[0]}` : `${base}\n\n${res.join('\n')}\n`;
      } else {
        let res = inspectValue(actual), other = inspectValue(expected);
        const known = READABLE[operator];
        if (operator === 'notDeepEqual' && res === other) { res = `${known}\n\n${res}`; if (res.length > 1024) res = `${res.slice(0, 1021)}...`; text = res; }
        else {
          if (res.length > 512) res = `${res.slice(0, 509)}...`;
          if (other.length > 512) other = `${other.slice(0, 509)}...`;
          if (operator === 'deepEqual') res = `${known}\n\n${res}\n\nshould loosely deep-equal\n\n`;
          else if (READABLE[`${operator}Unequal`]) res = `${READABLE[`${operator}Unequal`]}\n\n${res}\n\nshould not loosely deep-equal\n\n`;
          else other = ` ${operator} ${other}`;
          text = `${res}${other}`;
        }
      }
      super(text);
      this.generatedMessage = !message;
      Object.defineProperty(this, 'name', { value: 'AssertionError [ERR_ASSERTION]', enumerable: false, writable: true, configurable: true });
      this.code = 'ERR_ASSERTION';
      this.actual = actual; this.expected = expected; this.operator = operator;
      Error.captureStackTrace(this, stackStartFn || stackStartFunction);
      this.stack;                                                          // the header with the code in it, as Node's
      this.name = 'AssertionError';
      this.diff = o.diff ?? 'simple';
    }
    toString() { return `${this.name} [${this.code}]: ${this.message}`; }
  }
  // generated: the message an assertion writes itself (ok, throws, match...); without it the constructor's.
  const fail = (actual, expected, message, operator, generated, start) => {
    if (message instanceof Error) throw message;
    const e = new AssertionError({ actual, expected, operator, message: message ?? generated, stackStartFn: start });
    e.generatedMessage = message === undefined;
    throw e;
  };
  const matches = (err, expected) => {
    if (expected === undefined) return true;
    if (typeof expected === 'function') { if (expected.prototype !== undefined && err instanceof expected) return true; if (Error.isPrototypeOf(expected) || expected === Error) return false; return expected(err) === true; }
    if (expected instanceof RegExp) return expected.test(String(err));
    if (typeof expected === 'object') return Object.keys(expected).every((k) => (expected[k] instanceof RegExp && typeof err[k] === 'string' ? expected[k].test(err[k]) : deepEqual(err[k], expected[k], true)));
    return false;
  };
  const assert = (v, msg) => { if (!v) fail(v, true, msg, '==', 'The expression evaluated to a falsy value:\n\n  assert(' + N.inspect(v) + ')\n', assert); };
  Object.assign(assert, {
    ok: (v, msg) => { if (!v) fail(v, true, msg, '==', 'The expression evaluated to a falsy value:\n\n  assert.ok(' + N.inspect(v) + ')\n', assert.ok); },
    equal: (a, b, msg) => { if (!(a == b || (Number.isNaN(a) && Number.isNaN(b)))) fail(a, b, msg, '==', undefined, assert.equal); },
    notEqual: (a, b, msg) => { if (a == b) fail(a, b, msg, '!=', undefined, assert.notEqual); },
    strictEqual: (a, b, msg) => { if (!Object.is(a, b)) fail(a, b, msg, 'strictEqual', undefined, assert.strictEqual); },
    notStrictEqual: (a, b, msg) => { if (Object.is(a, b)) fail(a, b, msg, 'notStrictEqual', undefined, assert.notStrictEqual); },
    deepEqual: (a, b, msg) => { if (!deepEqual(a, b, false)) fail(a, b, msg, 'deepEqual', undefined, assert.deepEqual); },
    deepStrictEqual: (a, b, msg) => { if (!deepEqual(a, b, true)) fail(a, b, msg, 'deepStrictEqual', undefined, assert.deepStrictEqual); },
    notDeepEqual: (a, b, msg) => { if (deepEqual(a, b, false)) fail(a, b, msg, 'notDeepEqual', undefined, assert.notDeepEqual); },
    notDeepStrictEqual: (a, b, msg) => { if (deepEqual(a, b, true)) fail(a, b, msg, 'notDeepStrictEqual', undefined, assert.notDeepStrictEqual); },
    fail: (msg) => { if (msg instanceof Error) throw msg; const e = new AssertionError({ message: msg ?? 'Failed', operator: 'fail', stackStartFn: assert.fail }); e.generatedMessage = msg === undefined; throw e; },
    throws: (fn, expected, msg) => {
      if (typeof expected === 'string') { msg = expected; expected = undefined; }
      try { fn(); } catch (e) { if (!matches(e, expected)) { if (typeof expected === 'function' && !Error.isPrototypeOf(expected) && expected !== Error) throw e; throw e; } return; }
      fail(undefined, expected, msg, 'throws', `Missing expected exception${expected && expected.name ? ` (${expected.name})` : ''}${msg ? `: ${msg}` : '.'}`);
    },
    doesNotThrow: (fn, msg) => { try { fn(); } catch (e) { fail(e, undefined, typeof msg === 'string' ? msg : undefined, 'doesNotThrow', `Got unwanted exception.\nActual message: "${e && e.message}"`); } },
    rejects: async (p, expected, msg) => {
      try { await (typeof p === 'function' ? p() : p); } catch (e) { if (!matches(e, expected)) throw e; return; }
      fail(undefined, expected, msg, 'rejects', 'Missing expected rejection.');
    },
    doesNotReject: async (p, msg) => { try { await (typeof p === 'function' ? p() : p); } catch (e) { fail(e, undefined, msg, 'doesNotReject', `Got unwanted rejection.\nActual message: "${e && e.message}"`); } },
    match: (s, re, msg) => { if (!re.test(s)) fail(s, re, msg, 'match', `The input did not match the regular expression ${re}. Input:\n\n${N.inspect(s)}\n`); },
    doesNotMatch: (s, re, msg) => { if (re.test(s)) fail(s, re, msg, 'doesNotMatch', `The input was expected to not match the regular expression ${re}. Input:\n\n${N.inspect(s)}\n`); },
    ifError: (e) => { if (e !== null && e !== undefined) throw e; },
    AssertionError,
  });
  assert.strict = Object.assign((v, m) => assert.ok(v, m), assert, { equal: assert.strictEqual, deepEqual: assert.deepStrictEqual, notEqual: assert.notStrictEqual, notDeepEqual: assert.notDeepStrictEqual });
  assert.strict.strict = assert.strict;

  // ---- url (WHATWG URL where the realm has none) ------------------------------------------------
  if (typeof G.URL !== 'function') {
    class URLSearchParams {
      constructor(init = '') {
        this._list = [];
        if (typeof init === 'string') { for (const part of init.replace(/^\?/, '').split('&')) if (part) { const i = part.indexOf('='); const dec = (s) => decodeURIComponent(s.replace(/\+/g, ' ')); this._list.push(i < 0 ? [dec(part), ''] : [dec(part.slice(0, i)), dec(part.slice(i + 1))]); } }
        else if (init && typeof init[Symbol.iterator] === 'function') for (const [k, v] of init) this._list.push([String(k), String(v)]);
        else if (init && typeof init === 'object') for (const k of Object.keys(init)) this._list.push([k, String(init[k])]);
      }
      append(k, v) { this._list.push([String(k), String(v)]); this._update(); }
      delete(k) { this._list = this._list.filter(([x]) => x !== k); this._update(); }
      get(k) { const e = this._list.find(([x]) => x === k); return e ? e[1] : null; }
      getAll(k) { return this._list.filter(([x]) => x === k).map(([, v]) => v); }
      has(k) { return this._list.some(([x]) => x === k); }
      set(k, v) { const i = this._list.findIndex(([x]) => x === k); if (i < 0) this._list.push([k, String(v)]); else { this._list[i][1] = String(v); this._list = this._list.filter(([x], j) => x !== k || j === i); } this._update(); }
      sort() { this._list.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)); this._update(); }
      get size() { return this._list.length; }
      get [Symbol.toStringTag]() { return 'URLSearchParams'; }
      [N.inspect.custom](depth, ctx = {}, inspect = N.inspect) {                    // as lib/internal/url.js prints them
        if (typeof depth === 'number' && depth < 0) return '[Object]';
        const out = this._list.map(([k, v]) => `${inspect(k)} => ${inspect(v)}`), len = out.reduce((n, s) => n + s.length + 2, -2);
        return len > (ctx.breakLength ?? 128) ? `URLSearchParams {\n  ${out.join(',\n  ')} }` : out.length ? `URLSearchParams { ${out.join(', ')} }` : 'URLSearchParams {}';
      }
      forEach(f, t) { for (const [k, v] of this._list) f.call(t, v, k, this); }
      keys() { return this._list.map(([k]) => k)[Symbol.iterator](); } values() { return this._list.map(([, v]) => v)[Symbol.iterator](); } entries() { return this._list.map((e) => e.slice())[Symbol.iterator](); }
      [Symbol.iterator]() { return this.entries(); }
      toString() { const enc = (s) => encodeURIComponent(s).replace(/%20/g, '+').replace(/[!'()~]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()); return this._list.map(([k, v]) => `${enc(k)}=${enc(v)}`).join('&'); }
      _update() { if (this._url) { const s = this.toString(); this._url._search = s ? '?' + s : ''; } }
    }
    const SPECIAL = { 'ftp:': '21', 'file:': '', 'http:': '80', 'https:': '443', 'ws:': '80', 'wss:': '443' };
    const parse = (input, base) => {
      input = String(input).trim();
      const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):(.*)$/.exec(input);
      let protocol, rest;
      if (m) { protocol = m[1].toLowerCase() + ':'; rest = m[2]; }
      else {
        if (!base) return null;
        const b = base instanceof URL ? base : new URL(base);
        protocol = b.protocol;
        if (input.startsWith('//')) rest = input;
        else {
          const r = { protocol, username: b.username, password: b.password, hostname: b.hostname, port: b.port, pathname: b.pathname, search: b.search, hash: '' };
          const hi = input.indexOf('#'); if (hi >= 0) { r.hash = input.slice(hi); input = input.slice(0, hi); }
          const qi = input.indexOf('?'); if (qi >= 0) { r.search = input.slice(qi); input = input.slice(0, qi); } else if (input !== '') r.search = '';
          if (input.startsWith('/')) r.pathname = input; else if (input !== '') r.pathname = b.pathname.replace(/[^/]*$/, '') + input;
          r.pathname = dots(r.pathname);
          if (r.search === '?') r.search = '';
          return r;
        }
      }
      const special = protocol in SPECIAL;
      const r = { protocol, username: '', password: '', hostname: '', port: '', pathname: '', search: '', hash: '' };
      const hi = rest.indexOf('#'); if (hi >= 0) { r.hash = rest.slice(hi); rest = rest.slice(0, hi); }
      const qi = rest.indexOf('?'); if (qi >= 0) { r.search = rest.slice(qi); rest = rest.slice(0, qi); }
      if (special) rest = rest.replace(/\\/g, '/');
      if (protocol === 'file:' && rest.startsWith('//')) { const si = rest.indexOf('/', 2); r.hostname = si < 0 ? rest.slice(2) : rest.slice(2, si); r.pathname = si < 0 ? '/' : rest.slice(si); rest = null; }
      if (rest === null) { /* file: done */ } else if (rest.startsWith('//') || (special && protocol !== 'file:')) {
        rest = rest.replace(/^\/*/, '');
        const si = rest.indexOf('/'); let auth = si < 0 ? rest : rest.slice(0, si); r.pathname = si < 0 ? (special ? '/' : '') : rest.slice(si);
        const at = auth.lastIndexOf('@'); if (at >= 0) { const cred = auth.slice(0, at); auth = auth.slice(at + 1); const ci = cred.indexOf(':'); r.username = ci < 0 ? cred : cred.slice(0, ci); r.password = ci < 0 ? '' : cred.slice(ci + 1); }
        const pm = /^(.*?)(?::(\d*))?$/.exec(auth); r.hostname = special ? pm[1].toLowerCase() : pm[1]; r.port = pm[2] || '';
        if (r.port === SPECIAL[protocol]) r.port = '';
      } else r.pathname = rest;
      if (special) r.pathname = dots(r.pathname || '/');
      r.pathname = r.pathname.replace(/[ "<>`{}|^]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
      if (r.search === '?') r.search = '';
      if (r.hash === '#') r.hash = '';
      return r;
    };
    const dots = (p) => { const out = []; const parts = p.split('/'); for (let i = 0; i < parts.length; i++) { const s = parts[i]; if (s === '..') { if (out.length > 1) out.pop(); if (i === parts.length - 1) out.push(''); } else if (s === '.') { if (i === parts.length - 1) out.push(''); } else out.push(s); } return out.join('/') || '/'; };
    class URL {
      constructor(input, base) { const r = parse(input, base); if (!r) { const e = N.nodeError(TypeError, 'ERR_INVALID_URL', 'Invalid URL'); e.input = String(input); throw e; } Object.assign(this, { _protocol: r.protocol, _username: r.username, _password: r.password, _hostname: r.hostname, _port: r.port, _pathname: r.pathname, _search: r.search, _hash: r.hash }); }
      static canParse(i, b) { try { new URL(i, b); return true; } catch { return false; } }
      static parse(i, b) { try { return new URL(i, b); } catch { return null; } }
      get protocol() { return this._protocol; } set protocol(v) { this._protocol = String(v).replace(/:?$/, ':'); }
      get username() { return this._username; } set username(v) { this._username = v; }
      get password() { return this._password; } set password(v) { this._password = v; }
      get hostname() { return this._hostname; } set hostname(v) { this._hostname = v; }
      get port() { return this._port; } set port(v) { this._port = String(v) === SPECIAL[this._protocol] ? '' : String(v); }
      get host() { return this._hostname + (this._port ? ':' + this._port : ''); } set host(v) { const [h, p] = String(v).split(':'); this._hostname = h; this._port = p || ''; }
      get origin() { return this._protocol in SPECIAL && this._protocol !== 'file:' ? `${this._protocol}//${this.host}` : 'null'; }
      get pathname() { return this._pathname; } set pathname(v) { this._pathname = String(v).startsWith('/') ? String(v) : '/' + v; }
      get search() { return this._search; } set search(v) { v = String(v); this._search = v === '' || v === '?' ? '' : v.startsWith('?') ? v : '?' + v; this._sp = null; }
      get searchParams() { if (!this._sp) { this._sp = new URLSearchParams(this._search); this._sp._url = this; } return this._sp; }
      get hash() { return this._hash; } set hash(v) { v = String(v); this._hash = v === '' || v === '#' ? '' : v.startsWith('#') ? v : '#' + v; }
      get href() { const auth = this._username || this._password ? `${this._username}${this._password ? ':' + this._password : ''}@` : ''; const slashes = this._protocol in SPECIAL || this._hostname ? '//' : ''; return `${this._protocol}${slashes}${auth}${this.host}${this._pathname}${this._search}${this._hash}`; }
      set href(v) { Object.assign(this, new URL(v)); }
      toString() { return this.href; } toJSON() { return this.href; }
      get [Symbol.toStringTag]() { return 'URL'; }
      [N.inspect.custom]() { return `URL {\n  href: '${this.href}',\n  origin: '${this.origin}',\n  protocol: '${this.protocol}',\n  username: '${this.username}',\n  password: '${this.password}',\n  host: '${this.host}',\n  hostname: '${this.hostname}',\n  port: '${this.port}',\n  pathname: '${this.pathname}',\n  search: '${this.search}',\n  searchParams: URLSearchParams {${this.searchParams.size ? ' ' + [...this.searchParams].map(([k, v]) => `'${k}' => '${v}'`).join(', ') + ' ' : ''}},\n  hash: '${this.hash}'\n}`; }
    }
    G.URL = URL; G.URLSearchParams = URLSearchParams;
  }
  N.fileURLToPath = (u) => {
    if (typeof u === 'string') u = new G.URL(u);
    if (u.protocol !== 'file:') throw N.nodeError(TypeError, 'ERR_INVALID_URL_SCHEME', 'The URL must be of scheme file');
    return decodeURIComponent(u.pathname);
  };
  const pathToFileURL = (p) => { let r = path.resolve(p); if (p.endsWith('/') && !r.endsWith('/')) r += '/'; return new G.URL('file://' + encodeURI(r).replace(/[?#]/g, encodeURIComponent)); };
  const url = { URL: G.URL, URLSearchParams: G.URLSearchParams, fileURLToPath: N.fileURLToPath, pathToFileURL, domainToASCII: (d) => d.toLowerCase(), domainToUnicode: (d) => d,
    parse: (s, qs) => { const u = new G.URL(s, 'http://_'); const rel = !/^[a-z][a-z0-9+.-]*:/i.test(s); return { protocol: rel ? null : u.protocol, slashes: rel ? null : true, auth: u.username ? u.username + (u.password ? ':' + u.password : '') : null, host: rel ? null : u.host, port: u.port || null, hostname: rel ? null : u.hostname, hash: u.hash || null, search: u.search || null, query: qs ? Object.fromEntries(u.searchParams) : (u.search.slice(1) || null), pathname: u.pathname, path: u.pathname + u.search, href: rel ? s : u.href }; },
    format: (u) => (typeof u === 'string' ? u : u instanceof G.URL ? u.href : `${u.protocol ? u.protocol + '//' : ''}${u.host || u.hostname || ''}${u.pathname || ''}${u.search || ''}${u.hash || ''}`),
    resolve: (from, to) => new G.URL(to, new G.URL(from, 'resolve://')).href.replace(/^resolve:\/\//, ''),
    urlToHttpOptions: (u) => {                                            // as lib/internal/url.js (got asks)
      const o = { __proto__: null, ...(u instanceof G.URL ? {} : u), protocol: u.protocol, hostname: u.hostname && u.hostname[0] === '[' ? u.hostname.slice(1, -1) : u.hostname, hash: u.hash, search: u.search, pathname: u.pathname, path: `${u.pathname || ''}${u.search || ''}`, href: u.href };
      if (u.port !== '') o.port = Number(u.port);
      if (u.username || u.password) o.auth = `${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`;
      return o;
    } };
  const querystring = {
    parse: (s, sep = '&', eq = '=') => { const o = Object.create(null); for (const part of String(s).split(sep)) { if (!part) continue; const i = part.indexOf(eq); const k = decodeURIComponent((i < 0 ? part : part.slice(0, i)).replace(/\+/g, ' ')), v = i < 0 ? '' : decodeURIComponent(part.slice(i + eq.length).replace(/\+/g, ' ')); if (k in o) o[k] = [].concat(o[k], v); else o[k] = v; } return o; },
    stringify: (o, sep = '&', eq = '=') => Object.entries(o || {}).flatMap(([k, v]) => [].concat(v).map((x) => `${querystring.escape(k)}${eq}${querystring.escape(typeof x === 'object' ? '' : String(x))}`)).join(sep),
    escape: (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()), unescape: (s) => decodeURIComponent(s),
  };
  querystring.decode = querystring.parse; querystring.encode = querystring.stringify;

  // Keys from a terminal's bytes, as Node's emitKeypressEvents names them: { sequence, name, ctrl, meta,
  // shift }, the escape sequences of an xterm (CSI and SS3, with their modifiers) and the control keys.
  const CSI_NAMES = { A: 'up', B: 'down', C: 'right', D: 'left', E: 'clear', F: 'end', H: 'home', P: 'f1', Q: 'f2', R: 'f3', S: 'f4', Z: 'tab' };
  const TILDE_NAMES = { 1: 'home', 2: 'insert', 3: 'delete', 4: 'end', 5: 'pageup', 6: 'pagedown', 7: 'home', 8: 'end', 15: 'f5', 17: 'f6', 18: 'f7', 19: 'f8', 20: 'f9', 21: 'f10', 23: 'f11', 24: 'f12' };
  const parseKeys = (s) => {
    const keys = [];
    for (let i = 0; i < s.length;) {
      const start = i, key = { sequence: '', name: undefined, ctrl: false, meta: false, shift: false };
      let c = s[i++];
      if (c === '\x1b' && i < s.length && (s[i] === '[' || s[i] === 'O')) {      // CSI or SS3
        const intro = s[i++];
        let params = '';
        while (i < s.length && /[\d;<=>?]/.test(s[i])) params += s[i++];
        const fin = i < s.length ? s[i++] : '';
        const parts = params.split(';'), mod = parts.length > 1 ? (+parts[parts.length - 1] || 1) - 1 : intro === 'O' && params ? (+params || 1) - 1 : 0;
        key.ctrl = !!(mod & 4); key.meta = !!(mod & 10); key.shift = !!(mod & 1);
        key.code = intro + params + fin;
        key.name = fin === '~' ? TILDE_NAMES[+parts[0]] : CSI_NAMES[fin];
        if (fin === 'Z') key.shift = true;
      } else if (c === '\x1b' && i < s.length) {                                // meta and a key
        const d = s[i++];
        key.meta = true;
        if (d === '\x7f' || d === '\b') key.name = 'backspace';
        else if (d === '\r') key.name = 'return';
        else if (/[a-z]/.test(d)) key.name = d;
        else if (/[A-Z]/.test(d)) { key.name = d.toLowerCase(); key.shift = true; }
        else if (d === '\x1b') { key.name = 'escape'; }
      } else {
        if (c >= '\ud800' && c < '\udc00' && i < s.length) c += s[i++];
        if (c === '\r') key.name = 'return';
        else if (c === '\n') key.name = 'enter';
        else if (c === '\t') key.name = 'tab';
        else if (c === '\b' || c === '\x7f') key.name = 'backspace';
        else if (c === '\x1b') { key.name = 'escape'; }
        else if (c === ' ') key.name = 'space';
        else if (c < ' ') { key.name = String.fromCharCode(c.charCodeAt(0) + 96); key.ctrl = true; }
        else if (/^[a-z0-9]$/.test(c)) key.name = c;
        else if (/^[A-Z]$/.test(c)) { key.name = c.toLowerCase(); key.shift = true; }
      }
      key.sequence = s.slice(start, i);
      keys.push([key.sequence.length === 1 || key.name === undefined ? key.sequence : undefined, key]);
    }
    return keys;
  };
  const KEYPRESS = Symbol('keypress-decoder');
  // An interface given is told when the keys come from a chunk of several (a paste): there a tab is a
  // tab, not a completion, and a character typed mid-line is written without redrawing it, as Node does.
  const emitKeypressEvents = (stream, iface = {}) => {
    if (stream[KEYPRESS]) return;
    const dec = new N.StringDecoder('utf8');
    stream[KEYPRESS] = dec;
    const onData = (b) => {
      if (stream.listenerCount('keypress') === 0) return;
      const keys = parseKeys(typeof b === 'string' ? b : dec.write(b));
      if (keys.length) iface.isCompletionEnabled = false;
      keys.forEach(([s, key], i) => { if (i === keys.length - 1) iface.isCompletionEnabled = true; stream.emit('keypress', s, key); });
    };
    const onNew = (ev) => { if (ev === 'keypress') { stream.on('data', onData); stream.removeListener('newListener', onNew); } };
    if (stream.listenerCount('keypress') > 0) stream.on('data', onData); else stream.on('newListener', onNew);
  };
  // What a string takes on a terminal: East Asian wide characters two columns, combining marks none.
  const charWidth = (cp) => (cp < 32 || (cp >= 0x7f && cp < 0xa0) || (cp >= 0x300 && cp < 0x370) || cp === 0x200b ? 0
    : (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) || (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff)
      || (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6) || (cp >= 0x1f300 && cp <= 0x1faff) || (cp >= 0x20000 && cp <= 0x3fffd) ? 2 : 1);
  const stripVT = (s) => s.replace(/\x1b\[[\d;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g, '');
  // ---- readline -----------------------------------------------------------------------------------
  // Lines from a stream; on a terminal (terminal: true, by default when the output is a TTY) a line editor
  // as lib/internal/readline/interface.js is one: raw mode, the keys decoded (emitKeypressEvents), the line
  // redrawn with the cursor where it is, history on the arrows, Ctrl+A/E/U/K/W, Ctrl+C a 'SIGINT', Ctrl+D
  // at an empty line the end, Tab the completer's.
  class Interface extends N.EventEmitter {
    constructor(input, output, completer, terminal) {
      super();
      const opts = input && input.input ? input : {};
      if (input && input.input) ({ input, output, completer, terminal } = input);
      this.input = input; this.output = output; this.completer = completer;
      this.terminal = terminal === undefined ? !!(output && output.isTTY) : !!terminal;
      this.line = ''; this.cursor = 0; this.closed = false; this.history = [];
      this._prompt = opts.prompt ?? '> '; this._pending = ''; this._questions = []; this._paused = false;
      this._crlfDelay = opts.crlfDelay ?? 100;
      this._onData = (chunk) => this._feed(typeof chunk === 'string' ? chunk : this._decoder.write(chunk));
      this._onEnd = () => { if (this._pending.length) { const l = this._pending; this._pending = ''; this._line(l); } this.close(); };
      this._decoder = new N.StringDecoder('utf8');
      if (this.terminal) this._ttyStart(opts);
      else { input.on('data', this._onData); input.on('end', this._onEnd); if (typeof input.resume === 'function') input.resume(); }
    }
    _feed(s) {
      this._pending += s;
      let i;
      while (!this.closed && (i = this._pending.search(/\r\n|\n|\r/)) >= 0) {
        const m = /\r\n|\n|\r/.exec(this._pending.slice(i))[0], l = this._pending.slice(0, i);
        this._pending = this._pending.slice(i + m.length);
        this._line(l);
      }
    }
    _line(l) {
      if (this._questions.length) { const cb = this._questions.shift(); if (this._oldPrompt !== undefined) { this._prompt = this._oldPrompt; this._oldPrompt = undefined; } cb(l); return; }
      this.emit('line', l);
    }
    setPrompt(p) { this._prompt = p; }
    getPrompt() { return this._prompt; }
    prompt(preserveCursor) {
      if (this.closed) throw N.nodeError(Error, 'ERR_USE_AFTER_CLOSE', 'readline was closed');
      if (this._paused) this.resume();
      if (this.terminal) { if (!preserveCursor) this.cursor = 0; this._refreshLine(); }
      else if (this.output) this.output.write(this._prompt);
    }
    question(q, opts, cb) {
      if (typeof opts === 'function') cb = opts;
      if (this.closed) throw N.nodeError(Error, 'ERR_USE_AFTER_CLOSE', 'readline was closed');
      if (this.terminal) { if (this._oldPrompt === undefined) this._oldPrompt = this._prompt; this._prompt = q; this._questions.push(cb); this.prompt(); return; }
      if (this.output) this.output.write(q);
      this._questions.push(cb);
    }
    write(d, key) {
      if (this.closed) throw N.nodeError(Error, 'ERR_USE_AFTER_CLOSE', 'readline was closed');
      if (this.terminal) { if (key) this._ttyWrite(d, key); else if (typeof d === 'string') for (const [s, k] of parseKeys(d)) this._ttyWrite(s, k); return; }
      if (typeof d === 'string') this._feed(d);
    }
    pause() { if (!this._paused) { this._paused = true; this.input.pause(); this.emit('pause'); } return this; }
    resume() { if (this._paused) { this._paused = false; this.input.resume(); this.emit('resume'); } return this; }
    close() {
      if (this.closed) return;
      this.closed = true;
      this.input.removeListener('data', this._onData); this.input.removeListener('end', this._onEnd);
      if (this._onKeypress) { this.input.removeListener('keypress', this._onKeypress); if (typeof this.input.setRawMode === 'function') this.input.setRawMode(false); }
      if (typeof this.input.pause === 'function') this.input.pause();
      this.emit('close');
    }
    // ---- a terminal's line editor (terminal: true): the keys in raw mode, the line drawn by us -------
    _ttyStart(opts) {
      this.cursor = 0; this.prevRows = 0; this.historyIndex = -1; this._savedLine = '';
      this.historySize = opts.historySize ?? 30; this.history = Array.isArray(opts.history) ? opts.history.slice() : [];
      this.removeHistoryDuplicates = !!opts.removeHistoryDuplicates;
      this.completer = typeof opts.completer === 'function' ? opts.completer : this.completer;
      this.isCompletionEnabled = true;
      emitKeypressEvents(this.input, this);
      this._onKeypress = (s, key) => { try { this._ttyWrite(s, key); } catch (e) { this.emit('error', e); } };
      this.input.on('keypress', this._onKeypress); this.input.on('end', this._onEnd);
      if (typeof this.input.setRawMode === 'function') this.input.setRawMode(true);
      if (typeof this.input.resume === 'function') this.input.resume();
    }
    _out(s) { if (this.output) this.output.write(s); }
    _cols() { return (this.output && this.output.columns) || Infinity; }
    _displayPos(str) {
      let offset = 0, rows = 0; const col = this._cols();
      for (const ch of stripVT(str)) {
        if (ch === '\n') { rows += Math.ceil(offset / col) || 1; offset = 0; continue; }
        const w = charWidth(ch.codePointAt(0));
        if (w === 2 && (offset + 1) % col === 0) offset++;                     // a wide one does not split
        offset += w;
      }
      const cols = offset % col;
      return { cols, rows: rows + (offset - cols) / col };
    }
    getCursorPos() { return this.terminal ? this._displayPos(this._prompt + this.line.slice(0, this.cursor)) : { rows: 0, cols: this.line.length }; }
    _refreshLine() {
      const line = this._prompt + this.line, disp = this._displayPos(line), cur = this.getCursorPos();
      let o = '';
      if (this.prevRows > 0) o += `\x1b[${this.prevRows}A`;
      o += '\x1b[1G\x1b[0J' + line;
      if (disp.cols === 0) o += ' ';
      o += `\x1b[${cur.cols + 1}G`;
      if (disp.rows - cur.rows > 0) o += `\x1b[${disp.rows - cur.rows}A`;
      this.prevRows = cur.rows;
      this._out(o);
    }
    _moveCursor(dx) {
      if (dx === 0) return;
      const old = this.getCursorPos();
      this.cursor = Math.max(0, Math.min(this.line.length, this.cursor + dx));
      const now = this.getCursorPos();
      if (now.rows === old.rows) { const d = now.cols - old.cols; if (d) this._out(d > 0 ? `\x1b[${d}C` : `\x1b[${-d}D`); }
      else this._refreshLine();
    }
    _insert(s) {
      if (this.cursor < this.line.length) { this.line = this.line.slice(0, this.cursor) + s + this.line.slice(this.cursor); this.cursor += s.length; if (this.isCompletionEnabled === false) this._out(s); else this._refreshLine(); }
      else { this.line += s; this.cursor += s.length; if (this.getCursorPos().cols === 0) this._refreshLine(); else this._out(s); }
    }
    _charLen(at, back) {
      const c = this.line.charCodeAt(back ? at - 1 : at);
      if (back) return c >= 0xdc00 && c < 0xe000 && at > 1 ? 2 : 1;
      return c >= 0xd800 && c < 0xdc00 && at + 1 < this.line.length ? 2 : 1;
    }
    _deleteLeft() { if (this.cursor > 0 && this.line.length > 0) { const n = this._charLen(this.cursor, true); this.line = this.line.slice(0, this.cursor - n) + this.line.slice(this.cursor); this.cursor -= n; this._refreshLine(); } }
    _deleteRight() { if (this.cursor < this.line.length) { const n = this._charLen(this.cursor, false); this.line = this.line.slice(0, this.cursor) + this.line.slice(this.cursor + n); this._refreshLine(); } }
    _wordLeft() { if (this.cursor > 0) { const m = /(?:[^\w\s]+|\w+)?\s*$/.exec(this.line.slice(0, this.cursor)); this._moveCursor(-(m[0].length || 1)); } }
    _wordRight() { if (this.cursor < this.line.length) { const after = this.line.slice(this.cursor), m = /^\s*(?:[^\w\s]+|\w+)/.exec(after); this._moveCursor(m ? m[0].length : after.length); } }
    _deleteWordLeft() { if (this.cursor > 0) { const m = /(?:[^\w\s]+|\w+)?\s*$/.exec(this.line.slice(0, this.cursor)), n = m[0].length || 1; this.line = this.line.slice(0, this.cursor - n) + this.line.slice(this.cursor); this.cursor -= n; this._refreshLine(); } }
    _deleteWordRight() { if (this.cursor < this.line.length) { const after = this.line.slice(this.cursor), m = /^\s*(?:[^\w\s]+|\w+)/.exec(after); this.line = this.line.slice(0, this.cursor) + after.slice(m ? m[0].length : after.length); this._refreshLine(); } }
    _historyMove(dir) {                                                      // dir 1: older, -1: newer
      if (!this.history.length) return;
      if (this.historyIndex === -1) this._savedLine = this.line;
      const i = this.historyIndex + dir;
      if (i < -1 || i >= this.history.length) return;
      this.historyIndex = i;
      this.line = i === -1 ? this._savedLine : this.history[i]; this.cursor = this.line.length;
      this._refreshLine();
    }
    _addHistory() {
      if (this.line.length === 0 || this.historySize === 0) return this.line;
      if (this.line.trim().length === 0) return this.line;
      if (this.history.length === 0 || this.history[0] !== this.line) {
        if (this.removeHistoryDuplicates) { const d = this.history.indexOf(this.line); if (d !== -1) this.history.splice(d, 1); }
        this.history.unshift(this.line);
        if (this.history.length > this.historySize) this.history.pop();
      }
      this.historyIndex = -1;
      this.emit('history', this.history);
      return this.line;
    }
    clearLine() { this._moveCursor(Infinity); this._out('\r\n'); this.line = ''; this.cursor = 0; this.prevRows = 0; }
    _ttyLine() { const l = this._addHistory(); this.clearLine(); this._line(l); }
    _complete() {
      const self = this, before = this.line.slice(0, this.cursor);
      const done = (err, r) => {
        if (err || !r || !r[0] || !r[0].length) return;
        const [list, sub] = r, prefix = list.reduce((p, c) => { let i = 0; while (i < p.length && i < c.length && p[i] === c[i]) i++; return p.slice(0, i); });
        if (prefix.length > sub.length) { self._insert(prefix.slice(sub.length)); return; }
        if (list.length > 1) {
          const w = Math.max(...list.map((x) => x.length)) + 2, per = Math.max(1, Math.floor(Math.min(self._cols(), 160) / w));
          let o = '\r\n';
          for (let i = 0; i < list.length; i++) o += (i % per === per - 1 || i === list.length - 1 ? list[i] + '\r\n' : list[i].padEnd(w));
          self._out(o + '\r\n'); self.prevRows = 0; self._refreshLine();
        }
      };
      const r = this.completer.length === 2 ? void this.completer(before, done) : this.completer(before);
      if (r && typeof r.then === 'function') r.then((x) => done(null, x), done); else if (r !== undefined) done(null, r);
    }
    _ttyWrite(s, key) {
      key = key || {};
      const prev = this._lastKey; this._lastKey = key.name;
      if (key.name === 'escape') return;
      if (key.ctrl && key.shift) return;
      if (key.ctrl) {
        switch (key.name) {
          case 'c': if (this.listenerCount('SIGINT') > 0) this.emit('SIGINT'); else this.close(); return;
          case 'd': if (this.cursor === 0 && this.line.length === 0) this.close(); else this._deleteRight(); return;
          case 'h': this._deleteLeft(); return;
          case 'u': this.line = this.line.slice(this.cursor); this.cursor = 0; this._refreshLine(); return;
          case 'k': this.line = this.line.slice(0, this.cursor); this._refreshLine(); return;
          case 'a': this._moveCursor(-Infinity); return;
          case 'e': this._moveCursor(Infinity); return;
          case 'b': this._moveCursor(-this._charLen(this.cursor, true)); return;
          case 'f': this._moveCursor(this._charLen(this.cursor, false)); return;
          case 'l': this._out('\x1b[1;1H\x1b[0J'); this.prevRows = 0; this._refreshLine(); return;
          case 'n': this._historyMove(-1); return;
          case 'p': this._historyMove(1); return;
          case 'w': case 'backspace': this._deleteWordLeft(); return;
          case 'delete': this._deleteWordRight(); return;
          case 'left': this._wordLeft(); return;
          case 'right': this._wordRight(); return;
          case 'z': return;
          default: return;
        }
      }
      if (key.meta) {
        switch (key.name) {
          case 'b': this._wordLeft(); return;
          case 'f': this._wordRight(); return;
          case 'd': case 'delete': this._deleteWordRight(); return;
          case 'backspace': this._deleteWordLeft(); return;
          default: return;
        }
      }
      switch (key.name) {
        case 'return': this._sawReturn = true; this._ttyLine(); return;
        case 'enter': if (this._sawReturn && prev === 'return') { this._sawReturn = false; return; } this._ttyLine(); return;
        case 'backspace': this._deleteLeft(); return;
        case 'delete': this._deleteRight(); return;
        case 'tab': if (typeof this.completer === 'function' && this.isCompletionEnabled) { this._complete(); return; } this._insert('\t'); return;
        case 'left': this._moveCursor(-this._charLen(this.cursor, true)); return;
        case 'right': this._moveCursor(this._charLen(this.cursor, false)); return;
        case 'home': this._moveCursor(-Infinity); return;
        case 'end': this._moveCursor(Infinity); return;
        case 'up': this._historyMove(1); return;
        case 'down': this._historyMove(-1); return;
        default:
          if (typeof s === 'string' && s && !(s.length === 1 && s < ' ')) {
            const lines = s.split(/\r\n|\n|\r/);
            for (let i = 0; i < lines.length; i++) { if (i > 0) this._ttyLine(); this._insert(lines[i]); }
          }
      }
    }
    [Symbol.asyncIterator]() {
      const queue = [], waiting = [];
      let done = false;
      this.on('line', (l) => { if (waiting.length) waiting.shift()({ value: l, done: false }); else queue.push(l); });
      this.on('close', () => { done = true; while (waiting.length) waiting.shift()({ value: undefined, done: true }); });
      return { next: () => (queue.length ? Promise.resolve({ value: queue.shift(), done: false }) : done ? Promise.resolve({ value: undefined, done: true }) : new Promise((r) => waiting.push(r))),
        return: () => { this.close(); return Promise.resolve({ value: undefined, done: true }); }, [Symbol.asyncIterator]() { return this; } };
    }
    [Symbol.dispose]() { this.close(); }
  }
  const readline = {
    Interface, createInterface: (...a) => new Interface(...a),
    clearLine: (s, dir, cb) => { s.write(dir < 0 ? '\x1b[1K' : dir > 0 ? '\x1b[0K' : '\x1b[2K'); if (cb) N.nextTick(cb); return true; },
    clearScreenDown: (s, cb) => { s.write('\x1b[0J'); if (cb) N.nextTick(cb); return true; },
    cursorTo: (s, x, y, cb) => { if (typeof y === 'function') { cb = y; y = undefined; } s.write(y === undefined ? `\x1b[${x + 1}G` : `\x1b[${y + 1};${x + 1}H`); if (cb) N.nextTick(cb); return true; },
    moveCursor: (s, dx, dy, cb) => { let o = ''; if (dx) o += dx > 0 ? `\x1b[${dx}C` : `\x1b[${-dx}D`; if (dy) o += dy > 0 ? `\x1b[${dy}B` : `\x1b[${-dy}A`; if (o) s.write(o); if (cb) N.nextTick(cb); return true; },
    emitKeypressEvents,
  };
  readline.promises = { Interface, createInterface: (...a) => { const rl = new Interface(...a); const q = rl.question.bind(rl); rl.question = (query, opts) => new Promise((resolve) => q(query, opts, resolve)); return rl; } };

  // ---- diagnostics_channel: named channels, their subscribers called on publish; tracing channels
  // (start, end, asyncStart, asyncEnd, error) around a call (lru-cache 11, under npm, makes some) --------
  function diagnostics() {
    const named = new Map();
    class Channel {
      constructor(name) { this.name = name; this._subs = []; }
      get hasSubscribers() { return this._subs.length > 0; }
      subscribe(f) { if (typeof f !== 'function') throw N.invalidArg('subscription', 'of type function', f); this._subs.push(f); }
      unsubscribe(f) { const i = this._subs.indexOf(f); if (i < 0) return false; this._subs.splice(i, 1); return true; }
      publish(msg) { for (const f of this._subs.slice()) { try { f(msg, this.name); } catch (e) { N.nextTick(() => { throw e; }); } } }
      bindStore() {} unbindStore() { return false; }
      runStores(data, fn, thisArg, ...args) { this.publish(data); return fn.apply(thisArg, args); }
    }
    const channel = (name) => { if (!named.has(name)) named.set(name, new Channel(name)); return named.get(name); };
    const KINDS = ['start', 'end', 'asyncStart', 'asyncEnd', 'error'];
    class TracingChannel {
      constructor(n) { for (const k of KINDS) this[k] = typeof n === 'string' ? channel(`tracing:${n}:${k}`) : n[k]; }
      get hasSubscribers() { return KINDS.some((k) => this[k].hasSubscribers); }
      subscribe(h) { for (const k of KINDS) if (h[k]) this[k].subscribe(h[k]); }
      unsubscribe(h) { let all = true; for (const k of KINDS) if (h[k] && !this[k].unsubscribe(h[k])) all = false; return all; }
      traceSync(fn, ctx = {}, thisArg, ...args) {
        this.start.publish(ctx);
        try { const r = fn.apply(thisArg, args); ctx.result = r; return r; } catch (e) { ctx.error = e; this.error.publish(ctx); throw e; } finally { this.end.publish(ctx); }
      }
      tracePromise(fn, ctx = {}, thisArg, ...args) {
        this.start.publish(ctx);
        try {
          const p = fn.apply(thisArg, args);
          return Promise.resolve(p).then((r) => { ctx.result = r; this.asyncStart.publish(ctx); this.asyncEnd.publish(ctx); return r; }, (e) => { ctx.error = e; this.error.publish(ctx); this.asyncStart.publish(ctx); this.asyncEnd.publish(ctx); throw e; });
        } catch (e) { ctx.error = e; this.error.publish(ctx); throw e; } finally { this.end.publish(ctx); }
      }
      traceCallback(fn, position = -1, ctx = {}, thisArg, ...args) {
        const i = position < 0 ? args.length + position : position, cb = args[i];
        args[i] = (err, res) => { if (err) { ctx.error = err; this.error.publish(ctx); } else ctx.result = res; this.asyncStart.publish(ctx); try { return cb(err, res); } finally { this.asyncEnd.publish(ctx); } };
        return this.traceSync(fn, ctx, thisArg, ...args);
      }
    }
    return { channel, hasSubscribers: (n) => named.has(n) && named.get(n).hasSubscribers, subscribe: (n, f) => channel(n).subscribe(f), unsubscribe: (n, f) => channel(n).unsubscribe(f),
      tracingChannel: (n) => new TracingChannel(n), Channel };
  }

  // ---- the remaining modules -----------------------------------------------------------------------
  // A module not here yet: what it has (its classes, for an `import { X }` or an instanceof) and a throw for the rest.
  const notYet = (mod, has = {}) => new Proxy(has, { get: (t, k) => (k in t ? t[k] : k === '__esModule' || typeof k === 'symbol' ? undefined : () => { throw N.nodeError(Error, 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM', `${mod}.${String(k)} is not available in MIRAGE yet`); }) });
  // inspector: a node no debugger is attached to (Next.js's build asks url() for its banner) -- url() undefined,
  // waitForDebugger and an unconnected Session's post as Node refuses them; connecting one, as a node built
  // without the inspector does.
  const inspectorModule = () => {
    const err = (code, msg) => N.nodeError(Error, code, msg);
    class Session extends N.EventEmitter {
      connect() { throw err('ERR_INSPECTOR_NOT_AVAILABLE', 'Inspector is not available'); }
      connectToMainThread() { this.connect(); }
      disconnect() {}
      post() { throw err('ERR_INSPECTOR_NOT_CONNECTED', 'Session is not connected'); }
    }
    const noop = () => {}, console = {};
    for (const k of ['debug', 'error', 'info', 'log', 'warn', 'dir', 'dirxml', 'table', 'trace', 'group', 'groupCollapsed', 'groupEnd', 'clear', 'count', 'countReset', 'assert', 'profile', 'profileEnd', 'time', 'timeLog', 'timeEnd', 'timeStamp', 'context']) console[k] = noop;
    return { url: () => undefined, open() { throw err('ERR_INSPECTOR_NOT_AVAILABLE', 'Inspector is not available'); }, close: noop,
      waitForDebugger() { throw err('ERR_INSPECTOR_NOT_ACTIVE', 'Inspector is not active'); }, console, Session };
  };
  // vm: a context is its object, seen first by the code's names (`with` over a proxy), then this realm's globals;
  // `this` is the object and a name assigned without a declaration lands on it. Not a new realm: the builtins
  // are this one's. Enough for jest's environment (runInContext('this'), module wrappers run in it).
  // async_hooks: the stores of AsyncLocalStorage, as they are at a call: run() changes them for its call, and an
  // AsyncResource (bind, snapshot) keeps those of where it was made for its own calls (inquirer's hooks, its
  // bound handlers). Not carried through timers and promises: MIRAGE keeps no async contexts there.
  let alsContext = new Map();
  const inContext = (ctx, f, t, a) => { const prev = alsContext; alsContext = ctx; try { return f.apply(t, a); } finally { alsContext = prev; } };
  class AsyncLocalStorage {
    run(s, f, ...a) { const c = new Map(alsContext); c.set(this, s); return inContext(c, f, undefined, a); }
    exit(f, ...a) { const c = new Map(alsContext); c.delete(this); return inContext(c, f, undefined, a); }
    getStore() { return alsContext.get(this); }
    enterWith(s) { alsContext = new Map(alsContext); alsContext.set(this, s); }
    disable() { if (alsContext.has(this)) { alsContext = new Map(alsContext); alsContext.delete(this); } }
    static bind(f) { return AsyncResource.bind(f); }
    static snapshot() { const c = alsContext; return (f, ...a) => inContext(c, f, undefined, a); }
  }
  const AsyncResource = asyncResource();
  function asyncResource() {
    let ids = 1;
    return class AsyncResource {
      #id = ++ids; #trigger; #ctx = alsContext;
      constructor(type, o) { this.type = type; this.#trigger = (typeof o === 'number' ? o : o?.triggerAsyncId) ?? 1; }
      asyncId() { return this.#id; }
      triggerAsyncId() { return this.#trigger; }
      emitDestroy() { return this; }
      runInAsyncScope(f, t, ...a) { return inContext(this.#ctx, f, t, a); }
      bind(f, t) { const r = this, b = function (...a) { return r.runInAsyncScope(f, t === undefined ? this : t, ...a); }; Object.defineProperties(b, { length: { value: f.length }, name: { value: 'bound' } }); return b; }
      static bind(f, type, t) { return new this(type || 'bound-anonymous-fn').bind(f, t); }
    };
  }
  // v8: serialize and deserialize in V8's own format (ValueSerializer, version 15), with Node's host objects
  // for typed arrays and Buffers (lib/v8.js DefaultSerializer) -- the bytes Node writes. vitest's workers talk
  // with it: circular references, undefined, Maps, errors.
  function v8Module() {
    const VIEWS = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, DataView, null, BigInt64Array, BigUint64Array, G.Float16Array];
    const ERRS = { EvalError: 'E', RangeError: 'R', ReferenceError: 'F', SyntaxError: 'S', TypeError: 'T', URIError: 'U' };
    const FLAGS = 'gimyus';                                                // bit i: flag FLAGS[i]; 64 linear, 128 d, 256 v
    const INDEX = /^(0|[1-9]\d*)$/;
    const int32 = (v) => typeof v === 'number' && (v | 0) === v && !Object.is(v, -0);
    const cloneError = (v) => new Error(`${typeof v === 'symbol' ? v.toString() : typeof v === 'function' ? String(v) : `#<${Object.prototype.toString.call(v).slice(8, -1)}>`} could not be cloned.`);
    const serialize = (value, clone = false) => {                         // clone: as structuredClone, a Buffer a Uint8Array
      const out = [0xff, 15], ids = new Map();
      const u8 = (b) => out.push(b);
      const varint = (n) => { n = Number(n); do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 0x80; u8(b); } while (n); };
      const tag = (c) => u8(c.charCodeAt(0));
      const dbl = (d) => { for (const x of new Uint8Array(new Float64Array([d]).buffer)) u8(x); };
      const raw = (bytes) => { for (const x of bytes) u8(x); };
      const str = (t) => {
        let one = true; for (let i = 0; i < t.length; i++) if (t.charCodeAt(i) > 255) { one = false; break; }
        if (one) { tag('"'); varint(t.length); for (let i = 0; i < t.length; i++) u8(t.charCodeAt(i)); return; }
        const n = t.length * 2, vl = n < 128 ? 1 : n < 16384 ? 2 : n < 2097152 ? 3 : n < 268435456 ? 4 : 5;
        if ((out.length + 1 + vl) & 1) u8(0);                               // padding: the two-byte data aligned
        tag('c'); varint(n); for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); u8(c & 255); u8(c >> 8); }
      };
      const bigint = (b) => {
        const neg = b < 0n; if (neg) b = -b;
        const digits = []; while (b > 0n) { digits.push(b & 0xffffffffffffffffn); b >>= 64n; }
        varint((neg ? 1 : 0) + digits.length * 16);
        for (let d of digits) for (let i = 0; i < 8; i++) { u8(Number(d & 255n)); d >>= 8n; }
      };
      const num = (v) => { if (int32(v)) { tag('I'); varint(((v << 1) ^ (v >> 31)) >>> 0); } else { tag('N'); dbl(v); } };
      const key = (k) => { if (INDEX.test(k) && +k < 4294967295) num(+k); else str(k); };
      const props = (o, keys) => { for (const k of keys) { key(k); write(o[k]); } return keys.length; };
      const write = (v) => {
        switch (typeof v) {
          case 'undefined': return tag('_');
          case 'boolean': return tag(v ? 'T' : 'F');
          case 'number': return num(v);
          case 'bigint': tag('Z'); return bigint(v);
          case 'string': return str(v);
          case 'symbol': case 'function': throw cloneError(v);
        }
        if (v === null) return tag('0');
        if (ids.has(v)) { tag('^'); return varint(ids.get(v)); }
        const cls = Object.prototype.toString.call(v).slice(8, -1);
        if (/^(WeakMap|WeakSet|Promise|WeakRef|SharedArrayBuffer)$/.test(cls) || (G.MessagePort && v instanceof G.MessagePort)) throw cloneError(v);
        ids.set(v, ids.size);
        if (ArrayBuffer.isView(v)) {
          const i = v instanceof N.Buffer ? (clone ? 1 : 10) : VIEWS.findIndex((c) => c && cls === c.name);
          if (i < 0) throw cloneError(v);
          tag('\\'); varint(i); varint(v.byteLength); return raw(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
        }
        if (Array.isArray(v)) {
          const len = v.length, own = Object.keys(v), extra = own.filter((k) => !INDEX.test(k));
          if (own.length - extra.length === len) {                         // no holes: dense, as a packed array
            tag('A'); varint(len);
            const doubles = len && v.every((x) => typeof x === 'number') && !v.every(int32);   // a double array: each a double
            for (let i = 0; i < len; i++) if (doubles) { tag('N'); dbl(v[i]); } else write(v[i]);
            const n = props(v, extra); tag('$'); varint(n); return varint(len);
          }
          tag('a'); varint(len); const n = props(v, own); tag('@'); varint(n); return varint(len);
        }
        if (cls === 'Date') { tag('D'); return dbl(v.getTime()); }
        if (cls === 'RegExp') { tag('R'); str(v.source); let f = 0; for (const c of v.flags) f |= c === 'd' ? 128 : c === 'v' ? 256 : 1 << FLAGS.indexOf(c); return varint(f); }
        if (cls === 'Map') { tag(';'); for (const [k, x] of v) { write(k); write(x); } tag(':'); return varint(v.size * 2); }
        if (cls === 'Set') { tag("'"); for (const x of v) write(x); tag(','); return varint(v.size); }
        if (cls === 'ArrayBuffer') { tag('B'); varint(v.byteLength); return raw(new Uint8Array(v)); }
        if (cls === 'Boolean') return tag(v.valueOf() ? 'y' : 'x');
        if (cls === 'Number') { tag('n'); return dbl(v.valueOf()); }
        if (cls === 'BigInt') { tag('z'); return bigint(v.valueOf()); }
        if (cls === 'String') { tag('s'); return str(v.valueOf()); }
        if (cls === 'Error' || v instanceof Error) {
          tag('r'); const t = ERRS[v.name]; if (t) tag(t);
          const m = Object.getOwnPropertyDescriptor(v, 'message'); if (m && 'value' in m) { tag('m'); str(String(m.value)); }
          const st = v.stack; if (typeof st === 'string') { tag('s'); str(st); }
          if (Object.prototype.hasOwnProperty.call(v, 'cause')) { tag('c'); write(v.cause); }
          return tag('.');
        }
        tag('o'); const n = props(v, Object.keys(v)); tag('{'); return varint(n);
      };
      write(value);
      return N.Buffer.from(new Uint8Array(out).buffer);                    // its own memory, as Node's releaseBuffer
    };
    const deserialize = (buf) => {
      const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf), objs = [];
      let p = 0;
      const bad = () => new Error('Unable to deserialize cloned data.');
      const varint = () => { let n = 0, m = 1, c; do { if (p >= b.length) throw bad(); c = b[p++]; n += (c & 127) * m; m *= 128; } while (c & 128); return n; };
      const dbl = () => { const d = new DataView(b.buffer, b.byteOffset + p, 8).getFloat64(0, true); p += 8; return d; };
      const bytes = (n) => { if (p + n > b.length) throw bad(); const r = Uint8Array.prototype.slice.call(b, p, p + n); p += n; return r; };
      const bigint = () => { const f = varint(), n = f >> 1; let v = 0n; const r = bytes(n); for (let i = n - 1; i >= 0; i--) v = (v << 8n) | BigInt(r[i]); return f & 1 ? -v : v; };
      const latin = (n) => { let t = ''; for (const c of bytes(n)) t += String.fromCharCode(c); return t; };
      const keep = (o) => { objs.push(o); return o; };
      const fill = (o, end) => { let n = 0; while (b[p] !== end.charCodeAt(0)) { const k = read(); o[k] = read(); n++; } p++; return n; };
      const later = (make) => { const at = objs.length; objs.push(null); return (objs[at] = make()); };
      const read = () => {
        let c = String.fromCharCode(b[p++]);
        while (c === '\0') c = String.fromCharCode(b[p++]);
        switch (c) {
          case '_': return undefined; case '0': return null; case 'T': return true; case 'F': return false;
          case 'I': { const z = varint(); return (z >>> 1) ^ -(z & 1); }
          case 'U': return varint();
          case 'N': return dbl();
          case 'Z': return bigint();
          case '"': return latin(varint());
          case 'S': return new TextDecoder().decode(bytes(varint()));
          case 'c': { const r = bytes(varint()); let t = ''; for (let i = 0; i < r.length; i += 2) t += String.fromCharCode(r[i] | (r[i + 1] << 8)); return t; }
          case '^': return objs[varint()];
          case 'o': { const o = keep({}); fill(o, '{'); varint(); return o; }
          case 'A': { const n = varint(), a = keep(new Array(n)); for (let i = 0; i < n; i++) { if (b[p] === 0x2d) { p++; continue; } a[i] = read(); } fill(a, '$'); varint(); varint(); return a; }
          case 'a': { const n = varint(), a = keep(new Array(n)); fill(a, '@'); varint(); varint(); return a; }
          case 'D': return keep(new Date(dbl()));
          case 'R': return later(() => { const src = read(), f = varint(); let fl = f & 128 ? 'd' : ''; for (let i = 0; i < 6; i++) if (f & (1 << i)) fl += FLAGS[i]; if (f & 256) fl += 'v'; return new RegExp(src, fl); });
          case ';': { const m = keep(new Map()); while (b[p] !== 0x3a) { const k = read(); m.set(k, read()); } p++; varint(); return m; }
          case "'": { const t = keep(new Set()); while (b[p] !== 0x2c) t.add(read()); p++; varint(); return t; }
          case 'B': return keep(bytes(varint()).buffer);
          case 'y': return keep(Object(true)); case 'x': return keep(Object(false));
          case 'n': return keep(Object(dbl())); case 'z': return keep(Object(bigint()));
          case 's': return later(() => Object(read()));
          case '\\': {
            // as Node's: a view of the bytes given, where they are aligned for it; else of a copy
            const i = varint(), n = varint(), C = i === 10 ? N.Buffer : VIEWS[i];
            if (!C || p + n > b.length) throw bad();
            const size = C.BYTES_PER_ELEMENT || 1, at = b.byteOffset + p; p += n;
            const [ab, off] = at % size === 0 ? [b.buffer, at] : [b.buffer.slice(at, at + n), 0];
            return keep(C === N.Buffer ? N.Buffer.from(ab, off, n) : C === DataView ? new DataView(ab, off, n) : new C(ab, off, n / size));
          }
          case 'r': return later(() => {
            let C = Error, msg, stack, cause, has = false;
            for (;;) {
              const t = String.fromCharCode(varint());
              if (t === '.') break;
              if (t === 'm') msg = read(); else if (t === 's') stack = read(); else if (t === 'c') { cause = read(); has = true; }
              else C = { E: EvalError, R: RangeError, F: ReferenceError, S: SyntaxError, T: TypeError, U: URIError }[t] || Error;
            }
            const e = Object.create(C.prototype);
            if (msg !== undefined) Object.defineProperty(e, 'message', { value: msg, writable: true, configurable: true });
            Object.defineProperty(e, 'stack', { value: stack, writable: true, configurable: true });
            if (has) Object.defineProperty(e, 'cause', { value: cause, writable: true, configurable: true });
            return e;
          });
          default: throw bad();
        }
      };
      if (b[p] === 0xff) { p++; varint(); }
      return read();
    };
    return { getHeapStatistics: () => ({ total_heap_size: 20e6, used_heap_size: 10e6, heap_size_limit: 2 ** 31 }), serialize, deserialize };
  }
  function vmModule() {
    const contexts = new WeakSet();
    const scopes = new WeakMap();
    // globalThis in a context is the context: what it has, then this realm's builtins; what is set on it, set
    // on the context (Next.js reads its manifests so: runInNewContext('globalThis.__RSC_MANIFEST = ...', {})).
    const globals = new WeakMap();
    const globalOf = (ctx) => {
      let g = globals.get(ctx);
      if (!g) globals.set(ctx, g = new Proxy(ctx, { get: (t, k) => (k in t ? t[k] : k === 'globalThis' ? g : globalThis[k]), has: (t, k) => k in t || k in globalThis }));
      return g;
    };
    const scope = (ctx) => {
      let p = scopes.get(ctx);
      if (!p) scopes.set(ctx, p = new Proxy(ctx, { has: (t, k) => typeof k === 'string' && k !== 'eval' && k !== '__vmCode' && (k in t || k === 'globalThis' || !(k in globalThis)),
        get: (t, k) => (k === Symbol.unscopables ? undefined : k === 'globalThis' && !Object.prototype.hasOwnProperty.call(t, 'globalThis') ? globalOf(t) : t[k]) }));
      return p;
    };
    const runIn = Function('__vmScope', '__vmCode', 'with (__vmScope) return eval(__vmCode);');   // __vmCode: not the context's
    const name = (o) => (typeof o === 'string' ? o : o?.filename);
    const src = (code, o) => String(code) + (name(o) ? `\n//# sourceURL=${name(o)}` : '');
    const inThis = (code, o) => (0, eval)(src(code, o));
    const inContext = (code, ctx, o) => {
      if (!contexts.has(ctx)) throw N.nodeError(TypeError, 'ERR_INVALID_ARG_TYPE', 'The "contextifiedObject" argument must be an vm.Context');
      return runIn.call(ctx, scope(ctx), src(code, o));
    };
    const DONT_CONTEXTIFY = Symbol('vm_context_no_contextify');
    // DONT_CONTEXTIFY: a fresh object that is its own global, as Node returns one (jsdom's window when it runs scripts).
    const createContext = (o = {}) => { if (o === DONT_CONTEXTIFY) o = {}; contexts.add(o); return o; };
    class Script {
      constructor(code, o) { this.code = String(code); this.opts = o; }
      runInThisContext() { return inThis(this.code, this.opts); }
      runInContext(ctx) { return inContext(this.code, ctx, this.opts); }
      runInNewContext(ctx = {}) { return inContext(this.code, createContext(ctx), this.opts); }
      createCachedData() { return N.Buffer.alloc(0); }
    }
    return { Script, createContext, isContext: (o) => contexts.has(o), runInThisContext: inThis, runInContext: inContext,
      runInNewContext: (code, ctx = {}, o) => inContext(code, createContext(ctx), o),
      compileFunction: (code, params = [], o = {}) => {
        const f = `(function (${params.join(', ')}) {\n${code}\n})`;
        return o.parsingContext ? inContext(f, o.parsingContext, o) : inThis(f, o);
      },
      constants: { USE_MAIN_CONTEXT_DEFAULT_LOADER: Symbol('vm_dynamic_import_main_context_default'), DONT_CONTEXTIFY } };
  }
  const timersPromises = {
    setTimeout: (ms, v) => new Promise((r) => N.timers.setTimeout(r, ms, v)),
    setImmediate: (v) => new Promise((r) => N.timers.setImmediate(r, v)),
    setInterval: async function* (ms, v) { for (;;) { await new Promise((r) => N.timers.setTimeout(r, ms)); yield v; } },
    scheduler: { wait: (ms) => new Promise((r) => N.timers.setTimeout(r, ms)), yield: () => new Promise((r) => N.timers.setImmediate(r)) },
  };
  // promisify(setTimeout) and promisify(setImmediate) are timers/promises' (close-with-grace's sleep).
  for (const k of ['setTimeout', 'setImmediate']) Object.defineProperty(N.timers[k], kCustomPromisify, { value: timersPromises[k], configurable: true });
  /*
   * worker_threads' MessageChannel and MessagePort within one thread (a Worker is src/node/threads.js): a
   * message structured-cloned and delivered on a later turn to the other port's 'message' listeners, held
   * until one is added (or start()); receiveMessageOnPort takes the next one at once.
   *
   * A port sent to a worker thread (in workerData or a transfer list) leaves for another node process: the
   * pair then talks through two rings in shared memory, one a direction (`_remote`: tx, rx), each message
   * in V8's serialization, with a wake-up through the thread's link (src/node/threads.js) for the other
   * side's listeners. So receiveMessageOnPort answers at once what the other thread sent, to a thread that
   * blocked in Atomics.wait meanwhile too -- esbuild's and synckit's synchronous calls.
   */
  const ring = {
    make: () => new SharedArrayBuffer(4096, { maxByteLength: 1 << 30 }),
    lock(h) { while (Atomics.compareExchange(h, 0, 0, 1) !== 0); },
    /** A message's bytes appended, [length][bytes], after a header [lock, end, start]. */
    put(sab, bytes) {
      const h = new Int32Array(sab, 0, 4); ring.lock(h);
      try {
        const end = h[1], need = 20 + end + bytes.length;
        if (need > sab.byteLength) sab.grow(Math.min(sab.maxByteLength, Math.max(need, sab.byteLength * 2)));
        new DataView(sab).setUint32(16 + end, bytes.length, true); new Uint8Array(sab).set(bytes, 20 + end); h[1] = end + 4 + bytes.length;
      } finally { Atomics.store(h, 0, 0); }
    },
    /** The next message's bytes, or null. */
    take(sab) {
      const h = new Int32Array(sab, 0, 4); ring.lock(h);
      try {
        if (h[2] >= h[1]) return null;
        const at = h[2], n = new DataView(sab).getUint32(16 + at, true), out = new Uint8Array(sab).slice(20 + at, 20 + at + n);
        h[2] = at + 4 + n; if (h[2] === h[1]) h[1] = h[2] = 0;
        return out;
      } finally { Atomics.store(h, 0, 0); }
    },
  };
  N.portRing = ring;
  // tty's ReadStream and WriteStream: what a program asks of their prototypes (tsx: WriteStream.prototype.hasColors()).
  let ttyMade = null;
  const ttyStreams = () => ttyMade ||= (() => {
    class ReadStream extends N.stream.Readable { constructor(fd) { super(); this.fd = fd; this.isTTY = true; this.isRaw = false; } setRawMode(m) { this.isRaw = !!m; return this; } }
    class WriteStream extends N.stream.Writable { constructor(fd) { super(); this.fd = fd; this.isTTY = true; } }
    Object.assign(WriteStream.prototype, {
      getColorDepth(env) { return N.colorDepth(env); },
      hasColors(count, env) { if (count === undefined || typeof count === 'object') { env = count; count = 16; } return count <= 2 ** N.colorDepth(env); },
      getWindowSize() { return [this.columns || 80, this.rows || 24]; },
    });
    return { ReadStream, WriteStream };
  })();
  const messaging = () => {
    const unpack = (b) => N.builtins.v8.deserialize(N.Buffer.from(b.buffer, b.byteOffset, b.length));
    class MessagePort extends N.EventEmitter {
      constructor() { super(); this._q = []; this._other = null; this._closed = false; this._started = false; this._ref = true; this._held = false;
        this.on('newListener', (e) => { if (e === 'message') { this._started = true; N.nextTick(() => { this._hold(); this._drain(); }); } });
        this.on('removeListener', (e) => { if (e === 'message') N.nextTick(() => this._hold()); });
        // its state out of sight, as a native port's: JSON.stringify gives {} (tinypool sends one to a forked child)
        for (const k of Object.keys(this)) Object.defineProperty(this, k, { enumerable: false }); }
      postMessage(v) {
        if (this._remote) { if (!this._closed) { ring.put(this._remote.tx, N.builtins.v8.serialize(v, true)); this._remote.wake(); } return; }
        const o = this._other; if (this._closed || !o || o._closed) return; o._q.push(G.structuredClone(v)); N.timers.setImmediate(() => o._drain());
      }
      /** What the other thread sent, into the queue. */
      _pull() { if (this._remote) for (let b; (b = ring.take(this._remote.rx));) this._q.push(unpack(b)); }
      _drain() { this._pull(); if (!this._started) return; while (this._q.length && this.listenerCount('message')) { const m = this._q.shift(); this.emit('message', m); if (typeof this.onmessage === 'function') this.onmessage({ data: m }); } }
      // A port with a 'message' listener, ref'd and open, keeps the program alive, as Node's does (tinypool's ref and unref).
      _hold() { const h = !this._closed && this._ref && this.listenerCount('message') > 0; if (h !== this._held) { this._held = h; N.refs += h ? 1 : -1; } }
      start() { this._started = true; this._drain(); }
      close() { if (this._closed) return; this._closed = true; this._hold(); if (this._remote) { this._remote.close(); N.timers.setImmediate(() => this.emit('close')); return; } const o = this._other; N.timers.setImmediate(() => { this.emit('close'); if (o && !o._closed) { o._closed = true; o._hold(); o.emit('close'); } }); }
      ref() { this._ref = true; this._hold(); return this; } unref() { this._ref = false; this._hold(); return this; } hasRef() { return !this._closed && this._ref && this.listenerCount('message') > 0; }
      addEventListener(t, f) { this.on(t, t === 'message' ? (m) => f({ data: m, type: 'message' }) : f); } removeEventListener() {}
    }
    N.MessagePort = MessagePort;
    class MessageChannel { constructor() { this.port1 = new MessagePort(); this.port2 = new MessagePort(); this.port1._other = this.port2; this.port2._other = this.port1; } }
    const receiveMessageOnPort = (p) => {
      if (!p._q.length && p._remote) { const b = ring.take(p._remote.rx); if (b) return { message: unpack(b) }; }
      return p._q.length ? { message: p._q.shift() } : undefined;
    };
    const env = new Map();
    return { MessageChannel, MessagePort, receiveMessageOnPort, BroadcastChannel: class BroadcastChannel extends N.EventEmitter { constructor(name) { super(); this.name = name; } postMessage() {} close() {} ref() { return this; } unref() { return this; } },
      SHARE_ENV: Symbol.for('nodejs.worker_threads.SHARE_ENV'), markAsUntransferable() {}, isMarkedAsUntransferable: () => false, markAsUncloneable() {}, moveMessagePortToContext: (p) => p,
      getEnvironmentData: (k) => env.get(k), setEnvironmentData: (k, v) => { if (v === undefined) env.delete(k); else env.set(k, v); }, resourceLimits: {} };
  };
  // http2's constants, as Node 26 has them (got names NGHTTP2_CANCEL as it loads): the numbers, then the header
  // names, the methods and the statuses, whose constant names come from their values.
  const http2Constants = (() => {
    const c = {"NGHTTP2_ERR_FRAME_SIZE_ERROR":-522,"NGHTTP2_SESSION_SERVER":0,"NGHTTP2_SESSION_CLIENT":1,"NGHTTP2_STREAM_STATE_IDLE":1,"NGHTTP2_STREAM_STATE_OPEN":2,"NGHTTP2_STREAM_STATE_RESERVED_LOCAL":3,"NGHTTP2_STREAM_STATE_RESERVED_REMOTE":4,"NGHTTP2_STREAM_STATE_HALF_CLOSED_LOCAL":5,"NGHTTP2_STREAM_STATE_HALF_CLOSED_REMOTE":6,"NGHTTP2_STREAM_STATE_CLOSED":7,"NGHTTP2_FLAG_NONE":0,"NGHTTP2_FLAG_END_STREAM":1,"NGHTTP2_FLAG_END_HEADERS":4,"NGHTTP2_FLAG_ACK":1,"NGHTTP2_FLAG_PADDED":8,"NGHTTP2_FLAG_PRIORITY":32,"DEFAULT_SETTINGS_HEADER_TABLE_SIZE":4096,"DEFAULT_SETTINGS_ENABLE_PUSH":1,"DEFAULT_SETTINGS_MAX_CONCURRENT_STREAMS":4294967295,"DEFAULT_SETTINGS_INITIAL_WINDOW_SIZE":65535,"DEFAULT_SETTINGS_MAX_FRAME_SIZE":16384,"DEFAULT_SETTINGS_MAX_HEADER_LIST_SIZE":65535,"DEFAULT_SETTINGS_ENABLE_CONNECT_PROTOCOL":0,"MAX_MAX_FRAME_SIZE":16777215,"MIN_MAX_FRAME_SIZE":16384,"MAX_INITIAL_WINDOW_SIZE":2147483647,"NGHTTP2_SETTINGS_HEADER_TABLE_SIZE":1,"NGHTTP2_SETTINGS_ENABLE_PUSH":2,"NGHTTP2_SETTINGS_MAX_CONCURRENT_STREAMS":3,"NGHTTP2_SETTINGS_INITIAL_WINDOW_SIZE":4,"NGHTTP2_SETTINGS_MAX_FRAME_SIZE":5,"NGHTTP2_SETTINGS_MAX_HEADER_LIST_SIZE":6,"NGHTTP2_SETTINGS_ENABLE_CONNECT_PROTOCOL":8,"PADDING_STRATEGY_NONE":0,"PADDING_STRATEGY_ALIGNED":1,"PADDING_STRATEGY_MAX":2,"PADDING_STRATEGY_CALLBACK":1,"NGHTTP2_NO_ERROR":0,"NGHTTP2_PROTOCOL_ERROR":1,"NGHTTP2_INTERNAL_ERROR":2,"NGHTTP2_FLOW_CONTROL_ERROR":3,"NGHTTP2_SETTINGS_TIMEOUT":4,"NGHTTP2_STREAM_CLOSED":5,"NGHTTP2_FRAME_SIZE_ERROR":6,"NGHTTP2_REFUSED_STREAM":7,"NGHTTP2_CANCEL":8,"NGHTTP2_COMPRESSION_ERROR":9,"NGHTTP2_CONNECT_ERROR":10,"NGHTTP2_ENHANCE_YOUR_CALM":11,"NGHTTP2_INADEQUATE_SECURITY":12,"NGHTTP2_HTTP_1_1_REQUIRED":13,"NGHTTP2_DEFAULT_WEIGHT":16};
    for (const h of ':status :method :authority :scheme :path :protocol accept-encoding accept-language accept-ranges accept access-control-allow-credentials access-control-allow-headers access-control-allow-methods access-control-allow-origin access-control-expose-headers access-control-request-headers access-control-request-method age authorization cache-control connection content-disposition content-encoding content-length content-type cookie date etag forwarded host if-modified-since if-none-match if-range last-modified link location range referer server set-cookie strict-transport-security transfer-encoding te upgrade-insecure-requests upgrade user-agent vary x-content-type-options x-frame-options keep-alive proxy-connection x-xss-protection alt-svc content-security-policy early-data expect-ct origin purpose timing-allow-origin x-forwarded-for priority accept-charset access-control-max-age allow content-language content-location content-md5 content-range dnt expect expires from if-match if-unmodified-since max-forwards prefer proxy-authenticate proxy-authorization refresh retry-after trailer tk via warning www-authenticate http2-settings'.split(' ')) c['HTTP2_HEADER_' + h.replace(/^:/, '').replace(/-/g, '_').toUpperCase()] = h;
    for (const m of 'ACL BASELINE-CONTROL BIND CHECKIN CHECKOUT CONNECT COPY DELETE GET HEAD LABEL LINK LOCK MERGE MKACTIVITY MKCALENDAR MKCOL MKREDIRECTREF MKWORKSPACE MOVE OPTIONS ORDERPATCH PATCH POST PRI PROPFIND PROPPATCH PUT REBIND REPORT SEARCH TRACE UNBIND UNCHECKOUT UNLINK UNLOCK UPDATE UPDATEREDIRECTREF VERSION-CONTROL'.split(' ')) c['HTTP2_METHOD_' + m.replace(/-/g, '_')] = m;
    for (const s of 'CONTINUE=100 SWITCHING_PROTOCOLS=101 PROCESSING=102 EARLY_HINTS=103 OK=200 CREATED=201 ACCEPTED=202 NON_AUTHORITATIVE_INFORMATION=203 NO_CONTENT=204 RESET_CONTENT=205 PARTIAL_CONTENT=206 MULTI_STATUS=207 ALREADY_REPORTED=208 IM_USED=226 MULTIPLE_CHOICES=300 MOVED_PERMANENTLY=301 FOUND=302 SEE_OTHER=303 NOT_MODIFIED=304 USE_PROXY=305 TEMPORARY_REDIRECT=307 PERMANENT_REDIRECT=308 BAD_REQUEST=400 UNAUTHORIZED=401 PAYMENT_REQUIRED=402 FORBIDDEN=403 NOT_FOUND=404 METHOD_NOT_ALLOWED=405 NOT_ACCEPTABLE=406 PROXY_AUTHENTICATION_REQUIRED=407 REQUEST_TIMEOUT=408 CONFLICT=409 GONE=410 LENGTH_REQUIRED=411 PRECONDITION_FAILED=412 PAYLOAD_TOO_LARGE=413 URI_TOO_LONG=414 UNSUPPORTED_MEDIA_TYPE=415 RANGE_NOT_SATISFIABLE=416 EXPECTATION_FAILED=417 TEAPOT=418 MISDIRECTED_REQUEST=421 UNPROCESSABLE_ENTITY=422 LOCKED=423 FAILED_DEPENDENCY=424 TOO_EARLY=425 UPGRADE_REQUIRED=426 PRECONDITION_REQUIRED=428 TOO_MANY_REQUESTS=429 REQUEST_HEADER_FIELDS_TOO_LARGE=431 UNAVAILABLE_FOR_LEGAL_REASONS=451 INTERNAL_SERVER_ERROR=500 NOT_IMPLEMENTED=501 BAD_GATEWAY=502 SERVICE_UNAVAILABLE=503 GATEWAY_TIMEOUT=504 HTTP_VERSION_NOT_SUPPORTED=505 VARIANT_ALSO_NEGOTIATES=506 INSUFFICIENT_STORAGE=507 LOOP_DETECTED=508 BANDWIDTH_LIMIT_EXCEEDED=509 NOT_EXTENDED=510 NETWORK_AUTHENTICATION_REQUIRED=511'.split(' ')) { const [n, v] = s.split('='); c['HTTP_STATUS_' + n] = +v; }
    return c;
  })();
  // stream/web: the realm's own WHATWG streams (the page's; undici, under jsdom, requires it as it loads).
  const streamWeb = Object.fromEntries(['ReadableStream', 'ReadableStreamDefaultReader', 'ReadableStreamBYOBReader', 'ReadableStreamBYOBRequest', 'ReadableByteStreamController',
    'ReadableStreamDefaultController', 'TransformStream', 'TransformStreamDefaultController', 'WritableStream', 'WritableStreamDefaultWriter', 'WritableStreamDefaultController',
    'ByteLengthQueuingStrategy', 'CountQueuingStrategy', 'TextEncoderStream', 'TextDecoderStream', 'CompressionStream', 'DecompressionStream'].map((k) => [k, G[k]]));
  const builtins = {
    assert, 'assert/strict': assert.strict, buffer: N.bufferModule, child_process: N.childProcess || notYet('child_process'), console: N.console, constants: { ...os.constants.errno, ...N.signals, ...fs.constants },
    crypto: N.cryptoModule, events: N.EventEmitter, fs, 'fs/promises': fs.promises, module: null, os, path, 'path/posix': path, 'path/win32': path, process: N.process, querystring,
    readline, 'readline/promises': readline.promises, stream: N.stream, 'stream/promises': N.stream.promises, string_decoder: { StringDecoder: N.StringDecoder },
    timers: { ...N.timers, promises: timersPromises }, 'timers/promises': timersPromises, tty: { isatty: (fd) => N.scope(() => N.sys(54, fd, 0x5401, N.alloc(64)) >= 0), ReadStream: ttyStreams().ReadStream, WriteStream: ttyStreams().WriteStream },
    url, util, 'util/types': types, v8: v8Module(),
    worker_threads: { ...messaging(), ...N.workerThreads },
    zlib: notYet('zlib'), http: notYet('http'), https: notYet('https'), net: notYet('net'), dgram: notYet('dgram'), dns: notYet('dns'), tls: notYet('tls'),
    http2: notYet('http2', { Http2ServerRequest: class Http2ServerRequest {}, Http2ServerResponse: class Http2ServerResponse {}, constants: http2Constants, sensitiveHeaders: Symbol('nodejs.http2.sensitiveHeaders') }),
    'stream/web': streamWeb,   // @hono/node-server's instanceof
    vm: vmModule(),
    // One process, the primary: no worker is forked (fork throws), but what a process manager sets up first is there (pm2's setupMaster).
    cluster: Object.assign(new N.EventEmitter(), { isPrimary: true, isMaster: true, isWorker: false, settings: {}, workers: {}, SCHED_NONE: 1, SCHED_RR: 2, schedulingPolicy: 2,
      setupPrimary(o = {}) { this.settings = { ...this.settings, ...o }; const s = this.settings; N.nextTick(() => this.emit('setup', s)); }, setupMaster(o) { this.setupPrimary(o); },
      fork() { throw Object.assign(new Error('cluster.fork is not supported in MIRAGE: one process serves'), { code: 'ERR_NOT_SUPPORTED' }); }, disconnect(cb) { if (cb) N.nextTick(cb); } }), perf_hooks: { performance: N.performance, PerformanceObserver: class {} }, async_hooks: { AsyncLocalStorage, createHook: () => ({ enable() { return this; }, disable() { return this; } }), executionAsyncId: () => 1, triggerAsyncId: () => 0, AsyncResource },
    diagnostics_channel: diagnostics(),
    punycode: { toASCII: (s) => s, toUnicode: (s) => s }, inspector: inspectorModule(), 'inspector/promises': inspectorModule(), repl: notYet('repl'), sea: { isSea: () => false }, test: notYet('test'), wasi: notYet('wasi'), trace_events: notYet('trace_events'), domain: notYet('domain'),
  };
  const schemeOnly = new Set(['sea', 'test', 'test/reporters', 'sqlite']);

  // ---- require: CommonJS, resolved as Node resolves it -------------------------------------------
  const isFile = (p) => { const s = N.fsio.statAt(p, 0, 'stat', { throwIfNoEntry: false }); return !!s && s.isFile(); };
  const isDir = (p) => { const s = N.fsio.statAt(p, 0, 'stat', { throwIfNoEntry: false }); return !!s && s.isDirectory(); };
  const EXTS = ['.js', '.json', '.node', '.cjs', '.mjs'];
  const readPkg = (dir) => { const p = dir + '/package.json'; if (!isFile(p)) return null; try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { e.path = p; e.message = `Error parsing ${p}: ${e.message}`; throw e; } };
  const probeExts = () => Object.keys(Module._extensions).filter((e) => e !== '.cjs' && e !== '.mjs');   // as Node: .js .json .node, then those a program registered
  const asFile = (p) => { if (isFile(p)) return p; for (const e of probeExts()) if (isFile(p + e)) return p + e; return null; };
  const asDir = (p) => {
    const pkg = readPkg(p);
    if (pkg && typeof pkg.main === 'string' && pkg.main) { const m = path.resolve(p, pkg.main); const r = asFile(m) || asIndex(m); if (r) return r; }
    return asIndex(p);
  };
  const asIndex = (p) => { for (const e of ['.js', '.json', '.node']) if (isFile(p + '/index' + e)) return p + '/index' + e; return null; };
  const conditions = ['require', 'node', 'default', 'module-sync'];
  const pickExport = (target, conds = conditions) => {
    if (typeof target === 'string') return target;
    if (Array.isArray(target)) { for (const t of target) { const r = pickExport(t, conds); if (r) return r; } return null; }
    if (target && typeof target === 'object') for (const [k, v] of Object.entries(target)) if (conds.includes(k)) { const r = pickExport(v, conds); if (r) return r; }
    return null;
  };
  const viaExports = (dir, pkg, sub, conds = conditions) => {
    let ex = pkg.exports;
    if (typeof ex === 'string' || Array.isArray(ex) || (ex && Object.keys(ex).every((k) => !k.startsWith('.')))) ex = { '.': ex };
    if (ex[sub] !== undefined) { const t = pickExport(ex[sub], conds); return t ? path.resolve(dir, t) : null; }
    for (const [k, v] of Object.entries(ex)) {
      const star = k.indexOf('*');
      if (star >= 0 && sub.startsWith(k.slice(0, star)) && sub.endsWith(k.slice(star + 1))) { const t = pickExport(v, conds); if (t) return path.resolve(dir, t.replaceAll('*', sub.slice(star, sub.length - (k.length - star - 1)))); }
    }
    return undefined;
  };
  const notFound = (request, parent) => {
    const stack = []; for (let m = parent; m; m = m.parent) if (m.filename) stack.push(m.filename);
    const e = new Error(`Cannot find module '${request}'${stack.length ? `\nRequire stack:\n- ${stack.join('\n- ')}` : ''}`);
    e.code = 'MODULE_NOT_FOUND'; e.requireStack = stack; return e;
  };
  const resolveFilename = (request, parent) => {
    if (request.startsWith('node:')) { const n = request.slice(5); if (n in builtins || schemeOnly.has(n)) return request; const e = N.nodeError(Error, 'ERR_UNKNOWN_BUILTIN_MODULE', `No such built-in module: ${request}`); throw e; }
    if (request in builtins && !schemeOnly.has(request)) return request;
    const base = parent && parent.filename ? path.dirname(parent.filename) : N.process.cwd();
    if (request.startsWith('./') || request.startsWith('../') || request.startsWith('/') || request === '.' || request === '..') {
      const p = path.resolve(base, request);
      const r = (request.endsWith('/') ? null : asFile(p)) || (isDir(p) ? asDir(p) : null);
      if (r) return fs.realpathSync(r);
      throw notFound(request, parent);
    }
    if (request.startsWith('#')) {                                         // package imports
      for (let d = base; ; d = path.dirname(d)) {
        const pkg = readPkg(d);
        if (pkg && pkg.imports && pkg.imports[request]) { const t = pickExport(pkg.imports[request]); if (t) return resolveFilename(t.startsWith('.') ? path.resolve(d, t) : t, parent); }
        if (pkg || d === '/') break;
      }
      throw notFound(request, parent);
    }
    const parts = request.split('/'), name = request.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0], sub = '.' + request.slice(name.length);
    const dirs = [];
    for (let d = base; ; d = path.dirname(d)) { if (path.basename(d) !== 'node_modules') dirs.push((d === '/' ? '' : d) + '/node_modules'); if (d === '/') break; }
    const home = N.process.env.HOME; if (home) dirs.push(home + '/.node_modules', home + '/.node_libraries');
    for (const p of (N.process.env.NODE_PATH || '').split(':').filter(Boolean)) dirs.push(p);
    for (const d of dirs) {
      const pdir = d + '/' + name, pkg = isDir(pdir) ? readPkg(pdir) : null;
      if (pkg && pkg.exports !== undefined && pkg.exports !== null) {
        const r = viaExports(pdir, pkg, sub);
        if (r === undefined) { const e = N.nodeError(Error, 'ERR_PACKAGE_PATH_NOT_EXPORTED', sub === '.' ? `No "exports" main defined in ${pdir}/package.json` : `Package subpath '${sub}' is not defined by "exports" in ${pdir}/package.json`); throw e; }
        if (r && isFile(r)) return fs.realpathSync(r);
        continue;
      }
      const p = d + '/' + request;
      const r = asFile(p) || (isDir(p) ? asDir(p) : null);
      if (r) return fs.realpathSync(r);
    }
    throw notFound(request, parent);
  };

  function Module(id = '', parent) {
    this.id = id; this.path = path.dirname(id); this.exports = {}; this.filename = null; this.loaded = false; this.children = []; this.paths = [];
    Object.defineProperty(this, 'parent', { value: parent, writable: true, enumerable: false });
    if (parent && parent.children) parent.children.push(this);
  }
  Module._cache = Object.create(null);
  // Node 26's list as it gives it (jest's stack-utils asks for 'module' in it), whether MIRAGE has each one yet or not.
  Module.builtinModules = ['_http_agent', '_http_client', '_http_common', '_http_incoming', '_http_outgoing', '_http_server', '_tls_common', '_tls_wrap', 'assert', 'assert/strict', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console', 'constants', 'crypto', 'dgram', 'diagnostics_channel', 'dns', 'dns/promises', 'domain', 'events', 'fs', 'fs/promises', 'http', 'http2', 'https', 'inspector', 'inspector/promises', 'module', 'net', 'os', 'path', 'path/posix', 'path/win32', 'perf_hooks', 'process', 'punycode', 'querystring', 'readline', 'readline/promises', 'repl', 'stream', 'stream/consumers', 'stream/promises', 'stream/web', 'string_decoder', 'sys', 'timers', 'timers/promises', 'tls', 'trace_events', 'tty', 'url', 'util', 'util/types', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib', 'node:ffi', 'node:sea', 'node:sqlite', 'node:test', 'node:test/reporters'];
  Module.isBuiltin = (s) => { const n = String(s).replace(/^node:/, ''); return n in builtins && (!schemeOnly.has(n) || String(s).startsWith('node:')); };
  Module.wrapper = ['(function (exports, require, module, __filename, __dirname) { ', '\n});'];
  Module.wrap = (s) => Module.wrapper[0] + s + Module.wrapper[1];
  Module._extensions = Object.create(null);
  Module._resolveFilename = (req, parent) => resolveFilename(req, parent);
  Module.createRequire = (f) => { const file = typeof f === 'string' ? (f.startsWith('file:') ? N.fileURLToPath(f) : f) : N.fileURLToPath(f); const m = new Module(file); m.filename = file; m.paths = []; return makeRequire(m); };
  // The node_modules directories a module in `from` looks in, nearest first (init-package-json asks).
  Module._nodeModulePaths = (from) => { const out = []; for (let d = path.resolve(from); ; d = path.dirname(d)) { if (path.basename(d) !== 'node_modules') out.push((d === '/' ? '' : d) + '/node_modules'); if (d === '/') break; } return out; };
  Module.globalPaths = [...(N.process.env.HOME ? [N.process.env.HOME + '/.node_modules', N.process.env.HOME + '/.node_libraries'] : []), path.resolve(N.process.execPath, '../../lib/node')];
  Module._load = (request, parent, isMain) => load(request, parent, !!isMain);
  Module._findPath = (request, paths = []) => { for (const p of paths) { try { return resolveFilename(path.resolve(p, request), null); } catch { /* the next */ } } try { return resolveFilename(request, null); } catch { return false; } };
  Module.runMain = (main = N.process.argv[1]) => N.runMain(main);
  Module._preloadModules = (requests) => {                              // -r's modules, as from a module in the cwd
    if (!requests || !requests.length) return;
    const m = new Module('internal/preload'); m.paths = Module._nodeModulePaths(N.process.cwd());
    const req = makeRequire(m); for (const r of requests) req(r);
  };
  Module.syncBuiltinESMExports = () => {}; Module.register = (...a) => N.esm.register(...a); Module.enableCompileCache = () => ({ status: 0 }); Module.findPackageJSON = () => undefined; Module.findSourceMap = () => undefined;
  Module.Module = Module;
  builtins.module = Module;

  const stripShebang = (src) => (src.startsWith('#!') ? '//' + src.slice(2) : src);
  const stripBOM = (src) => (src.charCodeAt(0) === 0xfeff ? src.slice(1) : src);
  // A .js file is an ES module in a package of "type": "module", or, in one of no type, when it does not
  // compile as CommonJS and has a module's syntax (Node's detection); require() then evaluates its graph
  // (src/node/esm.js).
  Module._extensions['.js'] = (m, filename) => {
    const src = stripBOM(fs.readFileSync(filename, 'utf8'));
    const type = filename.endsWith('.cjs') ? 'commonjs' : filename.endsWith('.mjs') ? 'module' : typeOfPackage(filename);
    if (type === 'module') { m.exports = N.esm.requireESM(filename, m.parent); return; }
    try { m._compile(src, filename); } catch (e) {
      if (type === undefined && m._compiling && e instanceof SyntaxError && N.esm.isModuleSyntax(src)) { m._compiling = false; m.exports = N.esm.requireESM(filename, m.parent); return; }
      throw e;
    }
  };
  Module._extensions['.cjs'] = Module._extensions['.js'];
  Module._extensions['.mjs'] = (m, filename) => { m.exports = N.esm.requireESM(filename, m.parent); };
  Module._extensions['.json'] = (m, filename) => { const src = stripBOM(fs.readFileSync(filename, 'utf8')); try { m.exports = JSON.parse(src); } catch (e) { e.message = filename + ': ' + e.message; throw e; } };
  Module._extensions['.node'] = (m, filename) => { const e = new Error(`${filename}: native addons cannot run in MIRAGE's node`); e.code = 'ERR_DLOPEN_FAILED'; throw e; };
  const typeOfPackage = (file) => { for (let d = path.dirname(file); ; d = path.dirname(d)) { const p = readPkg(d); if (p) return p.type; if (d === '/') return undefined; } };
  // import() in CommonJS: the ES loader's (src/node/esm.js), relative to this file.
  Module.prototype._compile = function (content, filename) {
    const src = stripShebang(content), dyn = N.esm.cjsDynamic(src);
    this._compiling = true;
    const fn = N.bridge.compile(dyn ?? src, filename, ['exports', 'require', 'module', '__filename', '__dirname', '__mI']);
    this._compiling = false;
    const req = makeRequire(this);
    return fn.call(this.exports, this.exports, req, this, filename, path.dirname(filename), (s, o) => N.esm.dynamicImport(s, filename, o));
  };
  Module.prototype.require = function (id) { return load(id, this, false); };
  Module.prototype.load = function (filename) {
    this.filename = filename;
    const ext = Object.keys(Module._extensions).filter((e) => filename.endsWith(e)).sort((a, b) => b.length - a.length)[0] || '.js';
    Module._extensions[ext](this, filename);
    this.loaded = true;
  };
  const makeRequire = (m) => {
    const require = (id) => {
      if (typeof id !== 'string') throw N.invalidArg('id', 'of type string', id);
      if (id === '') throw N.nodeError(TypeError, 'ERR_INVALID_ARG_VALUE', "The argument 'id' must be a non-empty string. Received ''");
      return Module._load(id, m, false);                                   // through the hooks a program may have set
    };
    require.resolve = (req, opts) => {
      let r;
      if (opts && opts.paths && !(req in builtins) && !req.startsWith('node:')) {     // each path is a base, as if the request came from a file there
        for (const p of opts.paths) { try { r = resolveFilename(req, { filename: path.resolve(p, 'x') }); break; } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; } }
        if (r === undefined) throw notFound(req, m);
      } else r = Module._resolveFilename(req, m, false, opts);
      return r.startsWith('node:') && !req.startsWith('node:') ? req : r;
    };
    require.resolve.paths = (req) => {
      if (req in builtins || req.startsWith('node:')) return null;
      const base = m.filename ? path.dirname(m.filename) : N.process.cwd();
      if (req.startsWith('./') || req.startsWith('../') || req === '.' || req === '..') return [base];
      return Module._nodeModulePaths(base);
    };
    require.main = N.mainModule; require.cache = Module._cache; require.extensions = Module._extensions;
    return require;
  };
  const load = (request, parent, isMain) => {
    const filename = Module._resolveFilename(request, parent, isMain);
    if (filename.startsWith('node:') || filename in builtins) return builtins[filename.replace(/^node:/, '')];
    const cached = Module._cache[filename];
    if (cached) return cached.exports;
    const m = new Module(filename, parent);
    m.paths = Module._nodeModulePaths(path.dirname(filename));
    if (isMain) { m.id = '.'; N.mainModule = m; N.process.mainModule = m; }
    Module._cache[filename] = m;
    let ok = false;
    try { m.load(filename); ok = true; } finally { if (!ok) delete Module._cache[filename]; }
    return m.exports;
  };
  // The main module: an ES module (.mjs, a package of "type": "module", a module's syntax in a .js of no
  // type) is the ES loader's to run, the rest CommonJS. -e's code likewise.
  N.runMain = (file) => {
    const filename = resolveFilename(path.resolve(file), null), ext = path.extname(filename);
    const type = ext === '.mjs' ? 'module' : ext === '.js' || ext === '' ? typeOfPackage(filename) : 'commonjs';
    if (N.esm.hooked()) { N.esm.runMain(filename); return; }   // module.register's hooks: the main module through them, as Node
    if (type === 'module' || (type === undefined && N.esm.isModuleSyntax(stripBOM(fs.readFileSync(filename, 'utf8'))))) { N.esm.runMain(filename); return; }
    load(path.resolve(file), null, true);
  };
  N.evalScript = (src, name = '[eval]') => {
    if (N.esm.isModuleSyntax(src)) { N.esm.runMain(path.join(N.process.cwd(), name + '1'), src); return undefined; }
    const m = new Module(name); m.filename = path.join(N.process.cwd(), name); m.paths = [];
    const req = makeRequire(m);
    G.require = req; G.module = m; G.exports = m.exports; G.__filename = name; G.__dirname = '.';
    const dyn = N.esm.cjsDynamic(src);
    return N.bridge.compile(`return eval(${JSON.stringify(dyn ?? src)})`, name, ['__mI'])((s, o) => N.esm.dynamicImport(s, m.filename, o));
  };
  N.builtins = builtins;
  N.Module = Module;
  N.pathToFileURL = pathToFileURL;
  N.cjs = { isFile, isDir, readPkg, pickExport, viaExports, typeOfPackage, resolveFilename, schemeOnly, cache: Module._cache, load: (file, parent, isMain) => load(file, parent, isMain) };
  /** Where an error was thrown, as Node prints it above an uncaught one: the file and line, the line, a caret. */
  N.throwSite = (e) => {
    const m = /\n\s+at (?:.*?\()?((?:file:\/\/)?\/[^():]+):(\d+):(\d+)\)?/.exec(String(e.stack || ''));   // an ES module's frame is its URL
    if (!m) return null;
    try { const line = fs.readFileSync(m[1].startsWith('file:') ? N.fileURLToPath(m[1]) : m[1], 'utf8').split('\n')[m[2] - 1]; if (line === undefined) return null; return `${m[1]}:${m[2]}\n${line}\n${' '.repeat(Math.max(0, m[3] - 1))}^\n`; } catch { return null; }
  };

  // ---- the globals the built-in modules bring ---------------------------------------------------
  G.Buffer = N.Buffer;
  // worker_threads' channels are globals in Node (undici's webidl, under jsdom, names MessagePort at load); the
  // page's own were taken away before the guest ran.
  for (const k of ['MessageChannel', 'MessagePort', 'BroadcastChannel']) Object.defineProperty(G, k, { value: builtins.worker_threads[k], writable: true, configurable: true, enumerable: false });
  if (typeof G.TextEncoder !== 'function') { G.TextEncoder = N.TextEncoder; G.TextDecoder = N.TextDecoder; }
  if (typeof G.atob !== 'function') { G.atob = N.bufferModule.atob; G.btoa = N.bufferModule.btoa; }
  if (typeof G.structuredClone !== 'function') {
    G.structuredClone = (v) => {
      const seen = new Map();
      const clone = (x) => {
        if (x === null || typeof x !== 'object') { if (typeof x === 'function' || typeof x === 'symbol') { const e = new Error(`${String(x)} could not be cloned.`); e.name = 'DataCloneError'; throw e; } return x; }
        if (seen.has(x)) return seen.get(x);
        let out;
        if (x instanceof Date) out = new Date(x.getTime());
        else if (x instanceof RegExp) out = new RegExp(x.source, x.flags);
        else if (x instanceof Map) { out = new Map(); seen.set(x, out); for (const [k, val] of x) out.set(clone(k), clone(val)); return out; }
        else if (x instanceof Set) { out = new Set(); seen.set(x, out); for (const val of x) out.add(clone(val)); return out; }
        else if (ArrayBuffer.isView(x)) out = new (Object.getPrototypeOf(Object.getPrototypeOf(x)) === Uint8Array.prototype ? Uint8Array : x.constructor)(x);
        else if (x instanceof ArrayBuffer) out = x.slice(0);
        else if (x instanceof Error) { out = new (globalThis[x.name] || Error)(x.message); seen.set(x, out); if (x.stack) out.stack = x.stack; if ('cause' in x) out.cause = clone(x.cause); return out; }
        else if (Array.isArray(x)) { out = []; seen.set(x, out); for (let i = 0; i < x.length; i++) out[i] = clone(x[i]); return out; }
        else { out = {}; seen.set(x, out); for (const k of Object.keys(x)) out[k] = clone(x[k]); return out; }
        seen.set(x, out); return out;
      };
      return clone(v);
    };
  }
  if (typeof G.EventTarget !== 'function') {
    class Event { constructor(type, opts = {}) { this.type = type; this.bubbles = !!opts.bubbles; this.cancelable = !!opts.cancelable; this.defaultPrevented = false; this.timeStamp = N.performance.now(); } preventDefault() { if (this.cancelable) this.defaultPrevented = true; } stopPropagation() {} stopImmediatePropagation() { this._stop = true; } }
    class EventTarget {
      constructor() { Object.defineProperty(this, '_l', { value: new Map() }); }
      addEventListener(t, f, o) { if (!f) return; if (!this._l.has(t)) this._l.set(t, []); this._l.get(t).push({ f, once: !!(o && o.once) }); }
      removeEventListener(t, f) { const l = this._l.get(t); if (l) this._l.set(t, l.filter((x) => x.f !== f)); }
      dispatchEvent(e) { Object.defineProperty(e, 'target', { value: this, configurable: true }); Object.defineProperty(e, 'currentTarget', { value: this, configurable: true }); for (const x of (this._l.get(e.type) || []).slice()) { if (x.once) this.removeEventListener(e.type, x.f); typeof x.f === 'function' ? x.f.call(this, e) : x.f.handleEvent(e); if (e._stop) break; } const h = this['on' + e.type]; if (typeof h === 'function') h.call(this, e); return !e.defaultPrevented; }
    }
    class CustomEvent extends Event { constructor(t, o = {}) { super(t, o); this.detail = o.detail ?? null; } }
    class AbortSignal extends EventTarget {
      constructor() { super(); this.aborted = false; this.reason = undefined; this.onabort = null; }
      throwIfAborted() { if (this.aborted) throw this.reason; }
      static abort(r) { const c = new AbortController(); c.abort(r); return c.signal; }
      static timeout(ms) { const c = new AbortController(); N.timers.setTimeout(() => { const e = new Error('The operation was aborted due to timeout'); e.name = 'TimeoutError'; e.code = 23; c.abort(e); }, ms).unref(); return c.signal; }
      static any(list) { const c = new AbortController(); for (const s of list) { if (s.aborted) { c.abort(s.reason); break; } s.addEventListener('abort', () => c.abort(s.reason), { once: true }); } return c.signal; }
    }
    class AbortController {
      constructor() { this.signal = new AbortSignal(); }
      abort(reason) { const s = this.signal; if (s.aborted) return; s.aborted = true; if (reason === undefined) { reason = new Error('This operation was aborted'); reason.name = 'AbortError'; reason.code = 20; } s.reason = reason; s.dispatchEvent(new Event('abort')); }
    }
    Object.assign(G, { Event, EventTarget, CustomEvent, AbortSignal, AbortController });
  }
  if (typeof G.crypto !== 'object') G.crypto = N.webcrypto;
  else if (G.crypto.subtle !== N.webcrypto.subtle) try { Object.defineProperty(G.crypto, 'subtle', { configurable: true, enumerable: true, value: N.webcrypto.subtle }); } catch { /* left as it is */ }   // a page's: its calls counted by the loop
  if (typeof G.navigator !== 'object') G.navigator = { hardwareConcurrency: 1, language: 'en-US', languages: ['en-US'], platform: 'linux', userAgent: `Node.js/${N.process.version.slice(1, 3)}` };
}
