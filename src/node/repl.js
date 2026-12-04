// repl.js — Node's REPL: `node` with no script on a terminal, `node -i`, require('repl').start(). Lines
// read by readline (src/node/modules.js: a terminal's line editor and history when the output is one),
// each evaluated in the global realm and its value printed by util.inspect -- in colour on a terminal --
// as lib/repl.js does it: `_` and `_error`, the `| ` of an incomplete expression, the dot commands,
// top-level await, an error's "Uncaught", Ctrl+C twice or Ctrl+D to leave. A part of the HLE node
// (src/node/kernel.js).
//
// What differs from Node: the code runs as an indirect eval, not as a script, so a top-level let, const
// or class is made a global property (redeclaring one is refused as Node refuses it; assigning a const is
// not); require('repl').start() evaluates in the global realm whatever its useGlobal; a SyntaxError is
// printed without the source line and caret; no preview of the value as it is typed, no reverse search,
// no multi-line editing in place (an incomplete line continues on a `| ` line, as without a terminal).
export function repl(N) {
  const G = N.global, path = N.path, fs = N.fs;
  const { Interface } = N.builtins.readline;
  const lex = N.esm.lex;

  // ---- the code: declarations that outlive their line, top-level await ----------------------------
  const NOT_BODY = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'await']);
  const STATEMENT = new Set(['if', 'for', 'while', 'do', 'switch', 'try', 'throw', 'return', 'break', 'continue', 'debugger', 'with', 'import', 'export', 'var', 'let', 'const', 'function', 'class']);
  const ENDS_VALUE = (t) => t.t === 'id' || t.t === 'num' || t.t === 'str' || t.t === 'tpl' || t.t === 're' || t.t === 'priv' || (t.t === 'p' && (t.v === ')' || t.v === ']' || t.v === '}'));
  /** The top-level statements of code (their first and last token), and whether it awaits outside a function. */
  const statements = (toks) => {
    const starts = [], parens = [], bodies = [];
    let awaits = false;
    for (let k = 0; k < toks.length; k++) {
      const t = toks[k], p = toks[k - 1];
      if (t.t === 'p' && t.v === '(') parens.push(k);
      else if (t.t === 'p' && t.v === ')') t.open = parens.pop();
      else if (t.t === 'p' && t.v === '{') {
        let fn = false;
        if (p && p.t === 'p' && p.v === '=>') fn = true;
        else if (p && p.t === 'p' && p.v === ')' && p.open !== undefined) { const q = toks[p.open - 1]; fn = !!q && ((q.t === 'id' && !NOT_BODY.has(q.v)) || q.t === 'str' || q.t === 'num' || q.t === 'priv' || (q.t === 'p' && q.v === ']')); }
        else if (p && p.t === 'id' && toks[k - 2] && (toks[k - 2].v === 'class' || toks[k - 2].v === 'extends')) fn = true;
        else if (p && p.t === 'id' && p.v === 'class') fn = true;
        bodies.push(fn);
      } else if (t.t === 'p' && t.v === '}') bodies.pop();
      else if (t.t === 'id' && t.v === 'await' && !bodies.includes(true)) awaits = true;
      if (t.d !== 0) continue;
      const start = !p || (p.t === 'p' && p.v === ';' && p.d === 0)
        || (p.t === 'p' && p.v === '}' && p.d === 0 && !(t.t === 'id' && (t.v === 'else' || t.v === 'catch' || t.v === 'finally' || t.v === 'while')) && !(t.t === 'p' && t.v !== '{' && t.v !== '(' && t.v !== '['))
        || (t.nl && ENDS_VALUE(p) && !(t.t === 'p' && t.v !== '{' && t.v !== '(' && t.v !== '[') && !(t.t === 'id' && (t.v === 'else' || t.v === 'catch' || t.v === 'finally')));
      if (start) starts.push(k);
    }
    return { starts, awaits };
  };
  /** The names a declaration (its tokens after let/const/var) makes: identifiers that are bound, not keys or defaults. */
  const declared = (toks, from, to) => {
    const names = [];
    let depth = 0, expectName = true;
    for (let k = from; k < to; k++) {
      const t = toks[k];
      if (t.t === 'p' && (t.v === '{' || t.v === '[')) { depth++; expectName = true; continue; }
      if (t.t === 'p' && (t.v === '}' || t.v === ']')) { depth--; continue; }
      if (t.t === 'p' && t.v === ',') { expectName = true; continue; }
      if (t.t === 'p' && t.v === '=') {                                      // a default or an initializer: skip its expression
        let d = 0; k++;
        for (; k < to; k++) { const u = toks[k]; if (u.t === 'p' && '([{'.includes(u.v)) d++; else if (u.t === 'p' && ')]}'.includes(u.v)) { if (d === 0) { k--; break; } d--; } else if (d === 0 && u.t === 'p' && u.v === ',') { k--; break; } }
        expectName = false; continue;
      }
      if (t.t === 'p' && t.v === '...') { expectName = true; continue; }
      if (t.t === 'id' && expectName) {
        const n = toks[k + 1];
        if (depth > 0 && n && n.t === 'p' && n.v === ':') { expectName = true; k++; continue; }   // a key: its value is the binding
        names.push(t.v); expectName = false;
      }
    }
    return names;
  };
  const lexical = new Set();                                              // the let, const and class names already made
  /**
   * The code to run for src: { code, awaits }. A top-level let, const or class becomes a var (an indirect
   * eval's lexical declarations die with it); with a top-level await, all is wrapped in an async function
   * whose declarations are hoisted and whose last expression is returned, as lib/internal/repl/await.js does.
   */
  const prepare = (src) => {
    const toks = lex(src), { starts, awaits } = statements(toks);
    const made = [];
    let out = '', at = 0;
    const hoisted = [];
    for (let s = 0; s < starts.length; s++) {
      const k = starts[s], end = s + 1 < starts.length ? toks[starts[s + 1]].s : src.length, t = toks[k], n = toks[k + 1];
      const lastTok = s + 1 < starts.length ? starts[s + 1] : toks.length;
      const isDecl = t.t === 'id' && (t.v === 'let' || t.v === 'const' || t.v === 'var') && n && (n.t === 'id' || (n.t === 'p' && (n.v === '{' || n.v === '[')));
      const isClass = t.t === 'id' && t.v === 'class' && n && n.t === 'id';
      const isFn = t.t === 'id' && (t.v === 'function' || (t.v === 'async' && n && n.t === 'id' && n.v === 'function' && !n.nl));
      out += src.slice(at, t.s); at = t.s;
      if (isDecl) {
        const names = declared(toks, k + 1, lastTok);
        if (t.v !== 'var') made.push(...names);
        if (awaits) { hoisted.push(...names); out += 'void (' + src.slice(n.s, end).replace(/;\s*$/, '') + ');'; }
        else out += 'var' + src.slice(t.e, end);
        at = end; continue;
      }
      if (isClass) {
        made.push(n.v);
        if (awaits) hoisted.push(n.v);
        out += (awaits ? '' : 'var ') + `${n.v} = ` + src.slice(t.s, end).replace(/;?\s*$/, ';'); at = end; continue;
      }
      if (isFn && awaits) {
        const name = toks.slice(k, lastTok).find((x, i) => i > 0 && x.t === 'id' && x.v !== 'function');
        if (name) { hoisted.push(name.v); out += `${name.v} = ` + src.slice(t.s, end).replace(/;?\s*$/, ';'); at = end; continue; }
      }
      if (awaits && s === starts.length - 1 && !(t.t === 'id' && STATEMENT.has(t.v)) && !(t.t === 'p' && (t.v === '{' || t.v === ';'))) {
        out += 'return { value: (' + src.slice(t.s, end).replace(/;?\s*$/, '') + ') };'; at = end; continue;
      }
    }
    out += src.slice(at);
    for (const name of made) if (lexical.has(name)) { const e = new SyntaxError(`Identifier '${name}' has already been declared`); e.stack = `SyntaxError: ${e.message}`; throw e; }
    const commit = () => { for (const name of made) lexical.add(name); };
    if (!awaits) return { code: out, awaits, commit };
    return { code: `(async () => { ${out}\n})()`, awaits, hoisted, commit };
  };
  // An expression that a SyntaxError cuts short: more lines will finish it (lib/internal/repl/utils.js
  // asks acorn whether the error is at the end of the input; V8's messages say as much).
  const recoverable = (e, code) => e instanceof SyntaxError && (/Unexpected end of input|Unterminated template literal|missing \) after argument list$/.test(e.message)
    || (/Invalid or unexpected token|Unterminated string constant/.test(e.message) && /\\\s*$/.test(code)));
  class Recoverable extends SyntaxError { constructor(err) { super(); this.err = err; } }
  // The syntax only: a strict eval that throws before its first statement runs nothing and declares nothing
  // outside itself, and its SyntaxError is the one the code's own would be (a Function's body is not: an open
  // brace there meets the wrapper's closing one, not the end of the input).
  const parses = (code) => { try { globalEval('"use strict"; throw 0;\n' + code); } catch (e) { return e === 0 ? null : e; } return null; };
  const isObjectLiteral = (code) => /^\s*{/.test(code) && /}\s*$/.test(code);
  const globalEval = G.eval;
  let resource = 0;

  /** lib/repl.js's defaultEval: cb(err, value), err a Recoverable when the code wants more lines. */
  function defaultEval(code, context, file, cb) {
    if (code === '\n') return cb(null);
    let run = code, prep;
    if (isObjectLiteral(code) && !parses(`(${code.trim()})`)) run = `(${code.trim()})\n`;
    try { prep = prepare(run); } catch (e) { return cb(e); }
    if (prep.awaits && parses(prep.code)) {                                // the wrapper does not parse: the awaits taken out say whether more lines would
      const bare = code.replace(/\bawait\b/g, ''), e = parses(bare);
      if (e && recoverable(e, bare)) return cb(new Recoverable(e));
      prep = { code: run, awaits: false, commit: () => {} };
    }
    const bad = parses(prep.code);
    if (bad) return cb(recoverable(bad, code) ? new Recoverable(bad) : bad);
    let result;
    try {
      if (prep.hoisted && prep.hoisted.length) globalEval(`var ${[...new Set(prep.hoisted)].join(', ')};`);
      prep.commit();
      result = globalEval(`${prep.code}\n//# sourceURL=${file}`);
    } catch (e) { return cb(e); }
    if (!prep.awaits) return cb(null, result);
    this._pause();
    Promise.resolve(result).then((r) => cb(null, r?.value), (e) => cb(e)).finally(() => this._unpause());
  }

  // The frames of the REPL's own calls (and the line's top level), cut from an error's stack as Node's
  // overrideStackTrace cuts them: the deepest frame of a line's own code and all below it.
  const trimStack = (e) => {
    if (typeof e.stack !== 'string') return;
    const lines = e.stack.split('\n');
    let cut = -1;
    for (let i = lines.length - 1; i >= 0; i--) if (/^\s+at (?:eval \()?REPL\d+:\d+:\d+\)?$/.test(lines[i])) { cut = i; break; }
    if (cut < 0) for (let i = 0; i < lines.length; i++) if (/^\s+at .*mirage-node:repl|^\s+at REPLServer\./.test(lines[i])) { cut = i; break; }
    if (cut >= 0) try { e.stack = lines.slice(0, cut).join('\n'); } catch { /* read-only */ }
  };

  const kBuffered = Symbol('bufferedCommand');
  const writer = (o) => N.inspect(o, writer.options);
  writer.options = { ...N.inspect.defaultOptions, showProxy: true };

  class REPLServer extends Interface {
    constructor(prompt, stream, evalFn, useGlobal, ignoreUndefined, replMode) {
      const options = prompt !== null && typeof prompt === 'object' ? { ...prompt } : { prompt, stream, eval: evalFn, useGlobal, ignoreUndefined, replMode };
      const input = options.input || options.stream || N.process.stdin, output = options.output || options.stream || N.process.stdout;
      const terminal = options.terminal ?? !!output.isTTY;
      super({ input, output, terminal, prompt: options.prompt ?? '> ', historySize: options.historySize ?? options.size, history: options.history, removeHistoryDuplicates: options.removeHistoryDuplicates,
        completer: options.completer || ((line, cb) => this._complete(line, cb)) });
      this._initialPrompt = options.prompt ?? '> ';
      this.useGlobal = true; this.ignoreUndefined = !!options.ignoreUndefined; this.replMode = options.replMode;
      this.useColors = options.useColors ?? (terminal && N.process.env.NODE_DISABLE_COLORS === undefined);
      this.underscoreAssigned = false; this.underscoreErrAssigned = false; this.last = undefined; this.lastError = undefined;
      this.editorMode = false; this[kBuffered] = ''; this.lines = []; this.lines.level = [];
      this._evalPaused = false; this._pausedBuffer = [];
      this.writer = options.writer || writer;
      if (this.writer === writer) writer.options.colors = this.useColors;
      const ev = options.eval || defaultEval;
      this.eval = (code, ctx, file, cb) => ev.call(this, code, ctx, file, cb);
      this.resetContext();
      this.commands = Object.create(null);
      defineDefaultCommands(this);
      this._sawSIGINT = false;
      this.on('line', (cmd) => this._onLine(cmd));
      this.on('SIGINT', () => this._onSIGINT());
      this.on('close', () => { if (this._evalPaused) this._pausedBuffer.push(['close']); else this.emit('exit'); });
      this.displayPrompt();
    }
    _pause() { this._evalPaused = true; }
    _unpause() {
      this._evalPaused = false;
      let entry;
      while ((entry = this._pausedBuffer.shift()) !== undefined) {
        if (entry[0] === 'key') super._ttyWrite(entry[1], entry[2]);
        else if (entry[0] === 'close') this.emit('exit');
        if (this._evalPaused) break;
      }
    }
    resetContext() {
      this.context = G;
      this.underscoreAssigned = false; this.underscoreErrAssigned = false;
      this.lines = []; this.lines.level = [];
      const m = new N.Module('<repl>');
      m.filename = path.resolve('repl'); m.paths = N.Module._nodeModulePaths(N.process.cwd());
      const req = N.Module.createRequire(path.join(N.process.cwd(), 'repl'));
      Object.defineProperty(G, 'module', { configurable: true, writable: true, value: m });
      Object.defineProperty(G, 'require', { configurable: true, writable: true, value: req });
      for (const name of Object.keys(N.builtins)) {                        // fs, path, ... as globals, loaded when named
        if (name.includes('/') || name.startsWith('_') || name in G || ['sea', 'test', 'sqlite'].includes(name)) continue;
        Object.defineProperty(G, name, { configurable: true, enumerable: false,
          get: () => { const v = req(name); Object.defineProperty(G, name, { configurable: true, writable: true, enumerable: false, value: v }); return v; },
          set: (v) => { Object.defineProperty(G, name, { configurable: true, writable: true, enumerable: true, value: v }); } });
      }
      const self = this;
      Object.defineProperty(G, '_', { configurable: true, get: () => self.last,
        set: (v) => { self.last = v; if (!self.underscoreAssigned) { self.underscoreAssigned = true; self.output.write('Expression assignment to _ now disabled.\n'); } } });
      Object.defineProperty(G, '_error', { configurable: true, get: () => self.lastError,
        set: (v) => { self.lastError = v; if (!self.underscoreErrAssigned) { self.underscoreErrAssigned = true; self.output.write('Expression assignment to _error now disabled.\n'); } } });
      this.emit('reset', this.context);
    }
    clearBufferedCommand() { this[kBuffered] = ''; }
    displayPrompt(preserveCursor) {
      Interface.prototype.setPrompt.call(this, this[kBuffered].length ? '| ' : this._initialPrompt);
      this.prompt(preserveCursor);
    }
    setPrompt(p) { this._initialPrompt = p; super.setPrompt(p); }
    defineCommand(keyword, cmd) { if (typeof cmd === 'function') cmd = { action: cmd }; this.commands[keyword] = cmd; }
    _onLine(cmd) {
      cmd ||= '';
      this._sawSIGINT = false;
      if (this.editorMode) { this[kBuffered] += cmd + '\n'; return; }
      const trimmed = cmd.trim();
      if (trimmed && trimmed[0] === '.' && trimmed[1] !== '.' && Number.isNaN(parseFloat(trimmed))) {
        const m = /^\.([^\s]+)\s*(.*)$/.exec(trimmed), c = m && this.commands[m[1]];
        if (c) { c.action.call(this, m[2]); return; }
        if (!this[kBuffered]) { this.output.write('Invalid REPL keyword\n'); this.displayPrompt(); return; }
      }
      const evalCmd = this[kBuffered] + cmd + '\n';
      const finish = (e, ret) => {
        if (trimmed) this.lines.push(cmd);
        if (e && !this[kBuffered] && trimmed.startsWith('npm ') && !(e instanceof Recoverable)) {
          this.output.write('npm should be run outside of the Node.js REPL, in your normal shell.\n(Press Ctrl+D to exit.)\n');
          this.displayPrompt(); return;
        }
        if (e instanceof Recoverable && !this._sawCtrlD) { this[kBuffered] += cmd + '\n'; this.displayPrompt(); return; }
        if (e) this._handleError(e.err || e);
        this.clearBufferedCommand(); this._sawCtrlD = false;
        if (!e && fin.args === 2 && (!this.ignoreUndefined || ret !== undefined)) {
          if (!this.underscoreAssigned) this.last = ret;
          this.output.write(this.writer(ret) + '\n');
        }
        if (!this.closed && !e) this.displayPrompt();
      };
      const fin = (...a) => { fin.args = a.length; finish(...a); };
      this.eval(evalCmd, this.context, `REPL${++resource}`, fin);
    }
    _handleError(e) {
      let errStack = '';
      if (typeof e === 'object' && e !== null) {
        if (e instanceof G.Error || e instanceof Error) {
          if (e.name === 'SyntaxError' && typeof e.stack === 'string') { try { e.stack = e.stack.replace(/^REPL\d+:\d+\r?\n/, '').replace(/^\s+at\s.*\n?/gm, '').replace(/\n$/, ''); } catch { /* read-only */ } }
          else trimStack(e);
          errStack = this.writer(e);
          if (errStack[0] === '[' && errStack[errStack.length - 1] === ']') errStack = errStack.slice(1, -1);
        }
      }
      if (!this.underscoreErrAssigned) this.lastError = e;
      if (errStack === '') errStack = this.writer(e);
      const lines = errStack.split(/(?<=\n)/);
      let matched = false;
      errStack = '';
      for (const line of lines) {
        if (!matched && /^\[?([A-Z][a-z0-9_]*)*Error/.test(line)) { errStack += writer.options.breakLength >= line.length ? `Uncaught ${line}` : `Uncaught:\n${line}`; matched = true; }
        else errStack += line;
      }
      if (!matched) errStack = `Uncaught${lines.length === 1 ? ' ' : ':\n'}${errStack}`;
      if (!errStack.endsWith('\n')) errStack += '\n';
      this.output.write(errStack);
      this.clearBufferedCommand(); this.lines.level = [];
      if (!this.closed) this.displayPrompt();
    }
    _onSIGINT() {
      const empty = this.line.length === 0;
      this.clearLine();
      this._editorOff();
      if (!this[kBuffered].length && empty) {
        if (this._sawSIGINT) { this.close(); this._sawSIGINT = false; return; }
        this.output.write('(To exit, press Ctrl+C again or Ctrl+D or type .exit)\n');
        this._sawSIGINT = true;
      } else this._sawSIGINT = false;
      this.clearBufferedCommand(); this.lines.level = [];
      this.displayPrompt();
    }
    _editorOn() { this.editorMode = true; Interface.prototype.setPrompt.call(this, ''); }
    _editorOff() { this.editorMode = false; this.setPrompt(this._initialPrompt); }
    _ttyWrite(d, key) {
      key ||= {};
      if (this._evalPaused) { this._pausedBuffer.push(['key', d, key]); return; }
      if (!this.editorMode) {
        if (key.ctrl && key.name === 'd' && this.cursor === 0 && this.line.length === 0) this.clearLine();
        super._ttyWrite(d, key); return;
      }
      if (key.ctrl && !key.shift) {
        if (key.name === 'd') { this._editorOff(); this._sawCtrlD = true; super._ttyWrite(d, { name: 'return' }); return; }
        if (key.name === 'n' || key.name === 'p') return;
      } else if (key.name === 'up' || key.name === 'down') return;
      super._ttyWrite(d, key);
    }
    close() { N.nextTick(() => super.close()); }
    // Tab: the globals and the properties of what is before the last dot, as lib/internal/repl/completion.js
    // does without its side-effect-free evaluation (an expression of names and dots only is looked up).
    _complete(line, cb) {
      const m = /(?:^|[^\w$.\]])((?:[A-Za-z_$][\w$]*\.)*)([A-Za-z_$][\w$]*)?$/.exec(line);
      if (!m) return cb(null, [[], '']);
      const chain = m[1] ? m[1].slice(0, -1).split('.') : [], part = m[2] || '';
      if (!chain.length && /^\s*\.\w*$/.test(line)) { const w = line.trim(); return cb(null, [Object.keys(this.commands).map((k) => '.' + k).filter((k) => k.startsWith(w)).sort(), w]); }
      let obj = G;
      for (const k of chain) { try { obj = obj == null ? undefined : obj[k]; } catch { obj = undefined; } }
      if (obj == null) return cb(null, [[], part]);
      const names = new Set();
      for (let o = Object(obj); o; o = Object.getPrototypeOf(o)) for (const k of Object.getOwnPropertyNames(o)) if (/^[A-Za-z_$][\w$]*$/.test(k)) names.add(k);
      if (!chain.length) for (const k of ['async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'export', 'false', 'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof', 'let', 'new', 'null', 'return', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'undefined', 'var', 'void', 'while', 'with', 'yield']) names.add(k);
      const list = [...names].filter((k) => k.startsWith(part) && (part || !k.startsWith('_'))).sort();
      cb(null, [list, part]);
    }
  }

  function defineDefaultCommands(r) {
    r.defineCommand('break', { help: 'Sometimes you get stuck, this gets you out', action() { this.clearBufferedCommand(); this.displayPrompt(); } });
    r.defineCommand('clear', { help: 'Alias for .break', action() { this.clearBufferedCommand(); this.displayPrompt(); } });
    r.defineCommand('exit', { help: 'Exit the REPL', action() { this.close(); } });
    r.defineCommand('help', { help: 'Print this help message', action() {
      const names = Object.keys(this.commands).sort(), longest = Math.max(...names.map((n) => n.length));
      for (const name of names) { const c = this.commands[name]; this.output.write(`.${name}${c.help ? ' '.repeat(longest - name.length + 3) + c.help : ''}\n`); }
      this.output.write('\nPress Ctrl+C to abort current expression, Ctrl+D to exit the REPL\n');
      this.displayPrompt();
    } });
    r.defineCommand('save', { help: 'Save all evaluated commands in this REPL session to a file', action(file) {
      if (file === '') this.output.write('The "file" argument must be specified\n');
      else { try { fs.writeFileSync(file, this.lines.join('\n')); this.output.write(`Session saved to: ${file}\n`); } catch { this.output.write(`Failed to save: ${file}\n`); } }
      this.displayPrompt();
    } });
    r.defineCommand('load', { help: 'Load JS from a file into the REPL session', action(file) {
      if (file === '') this.output.write('The "file" argument must be specified\n');
      else {
        try {
          if (fs.statSync(file).isFile()) {
            this._editorOn(); const data = fs.readFileSync(file, 'utf8');
            for (const l of data.split('\n')) this[kBuffered] += l + '\n';
            this._editorOff();
            const code = this[kBuffered]; this.clearBufferedCommand();
            this.eval(code, this.context, `REPL${++resource}`, (e, v) => { if (e) this._handleError(e.err || e); else void v; });
          } else this.output.write(`Failed to load: ${file} is not a valid file\n`);
        } catch { this.output.write(`Failed to load: ${file}\n`); }
      }
      this.displayPrompt();
    } });
    if (r.terminal) r.defineCommand('editor', { help: 'Enter editor mode', action() { this._editorOn(); this.output.write('// Entering editor mode (Ctrl+D to finish, Ctrl+C to cancel)\n'); } });
  }

  // ---- the history of a terminal's REPL: ~/.node_repl_history (NODE_REPL_HISTORY), newest first ------
  const setupHistory = (r, file, size) => {
    if (!r.terminal || file === '') return;
    file ||= path.join(N.process.env.HOME || N.os?.homedir?.() || '/root', '.node_repl_history');
    try { r.history = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).slice(0, size); } catch { /* none yet */ }
    r.historySize = size;
    r.on('history', (h) => { try { fs.writeFileSync(file, h.join('\n'), { mode: 0o600 }); } catch { /* not kept */ } });
  };

  const start = (...a) => new REPLServer(...a);
  N.builtins.repl = { start, REPLServer, writer, Recoverable, REPL_MODE_SLOPPY: Symbol('repl-sloppy'), REPL_MODE_STRICT: Symbol('repl-strict'),
    builtinModules: Object.keys(N.builtins).filter((n) => !n.startsWith('_') && !n.includes('/')) };

  /** `node` with no script, `node -i`: the banner, the REPL, the process's end with it (lib/internal/main/repl.js). */
  N.startRepl = () => {
    N.write(1, `Welcome to Node.js ${N.process.version}.\nType ".help" for more information.\n`);
    const env = N.process.env, size = Number(env.NODE_REPL_HISTORY_SIZE) > 0 ? Number(env.NODE_REPL_HISTORY_SIZE) : 1000;
    const r = start({ ignoreUndefined: false, ...(parseInt(env.NODE_NO_READLINE, 10) ? { terminal: false } : {}) });
    setupHistory(r, env.NODE_REPL_HISTORY, size);
    r.on('exit', () => N.process.exit());
    return r;
  };
}
