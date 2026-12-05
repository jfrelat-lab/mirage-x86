// main.js — the node command: its options (-e, -p, -v, --), the main module, then the event loop. A part
// of the HLE node (src/node/kernel.js), the last one run.
export function main(N) {
  const argv = Array.from(N.bridge.argv), proc = N.process;
  const opts = { eval: null, print: false, check: false, interactive: false };
  // NODE_OPTIONS (yarn's `yarn node` and `yarn run` put `--require .pnp.cjs` there): split as Node splits it,
  // on spaces outside double quotes, a backslash escaping in them; its preloads before the command line's,
  // none of it in execArgv; options a command line alone may take refused as Node refuses them.
  const env = proc.env.NODE_OPTIONS;
  if (env) {
    const toks = []; let cur = null, q = false;
    for (let k = 0; k < env.length; k++) {
      const c = env[k];
      if (q && c === '\\' && k + 1 < env.length) { cur = (cur ?? '') + env[++k]; continue; }
      if (c === '"') { q = !q; cur ??= ''; continue; }
      if (!q && /\s/.test(c)) { if (cur !== null) toks.push(cur); cur = null; continue; }
      cur = (cur ?? '') + c;
    }
    if (q) { N.write(2, `${argv[0]}: unterminated string in NODE_OPTIONS\n`); N.exit(9); }
    if (cur !== null) toks.push(cur);
    for (let k = 0; k < toks.length; k++) {
      const a = toks[k];
      if (a === '-r' || a === '--require') (opts.preload ||= []).push(toks[++k]);
      else if (a.startsWith('--require=')) (opts.preload ||= []).push(a.slice(10));
      else if (a === '--import' || a.startsWith('--import=')) (opts.imports ||= []).push(a === '--import' ? toks[++k] : a.slice(9));
      else if (/^--(max-old-space-size|stack-size|title|unhandled-rejections|conditions|loader|experimental-[\w-]+|no-[\w-]+|trace-[\w-]+|enable-source-maps|preserve-symlinks|throw-deprecation|pending-deprecation|expose-gc|harmony[\w-]*)(=.*)?$/.test(a)) {
        if (a === '--no-deprecation') proc.noDeprecation = true;
        if (a === '--no-warnings') proc.env.NODE_NO_WARNINGS = '1';
        if (a === '--enable-source-maps') proc.sourceMapsEnabled = true;
        if (/^--(title|conditions|loader|experimental-loader|stack-size|max-old-space-size|unhandled-rejections)$/.test(a)) k++;
      } else { N.write(2, `${argv[0]}: ${a} is not allowed in NODE_OPTIONS\n`); N.exit(9); }
    }
  }
  let i = 1;
  for (; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { i++; break; }
    if (!a.startsWith('-') || a === '-') break;
    if (a === '-v' || a === '--version') { N.write(1, proc.version + '\n'); N.exit(0); }
    else if (a === '-h' || a === '--help') { N.write(1, 'Usage: node [options] [ script.js ] [arguments]\n       node -e "script" [arguments]\n\nMIRAGE\'s node: Node\'s API in JavaScript on MIRAGE-LINUX (CommonJS and ES modules).\n'); N.exit(0); }
    else if (a === '-e' || a === '--eval') { opts.eval = argv[++i] ?? ''; }
    else if (a === '-p' || a === '--print') { opts.eval = argv[++i] ?? ''; opts.print = true; }
    else if (a === '-pe' || a === '-ep') { opts.eval = argv[++i] ?? ''; opts.print = true; }
    else if (a.startsWith('--eval=')) opts.eval = a.slice(7);
    else if (a.startsWith('--print=')) { opts.eval = a.slice(8); opts.print = true; }
    else if (a === '-c' || a === '--check') opts.check = true;
    else if (a === '-i' || a === '--interactive') opts.interactive = true;
    else if (a === '-r' || a === '--require') { (opts.preload ||= []).push(argv[++i]); proc.execArgv.push(a, argv[i]); }
    else if (a.startsWith('--require=')) { (opts.preload ||= []).push(a.slice(10)); proc.execArgv.push(a); }
    else if (a === '--import' || a.startsWith('--import=')) { (opts.imports ||= []).push(a === '--import' ? argv[++i] : a.slice(9)); if (a === '--import') proc.execArgv.push(a, opts.imports.at(-1)); else proc.execArgv.push(a); }
    else if (/^--(input-type|max-old-space-size|stack-size|title|unhandled-rejections|conditions|loader|env-file|experimental-[\w-]+|no-[\w-]+|trace-[\w-]+|enable-source-maps|preserve-symlinks|throw-deprecation|pending-deprecation|expose-gc|harmony[\w-]*)(=.*)?$/.test(a)) {
      if (a === '--no-deprecation') proc.noDeprecation = true;
      if (a === '--no-warnings') proc.env.NODE_NO_WARNINGS = '1';
      if (a === '--enable-source-maps') proc.sourceMapsEnabled = true;
      if (/^--(input-type|title|conditions|loader|experimental-loader|env-file|stack-size|max-old-space-size|unhandled-rejections)$/.test(a)) i++;
      proc.execArgv.push(a);
    } else { N.write(2, `${argv[0]}: bad option: ${a}\n`); N.exit(9); }
  }
  const rest = argv.slice(i);
  proc.argv0 = argv[0];
  // process.argv is set before the preloads run, as Node sets it
  const script = rest.length && rest[0] !== '-';
  const repl = !script && !N.bridge.thread && (opts.interactive || (opts.eval === null && proc.stdin.isTTY));
  const file = !repl && opts.eval === null && script ? N.path.resolve(rest[0]) : null;
  proc.argv = repl ? [proc.execPath, ...rest]
    : opts.eval !== null ? [proc.execPath, ...(N.bridge.thread ? ['[worker eval]'] : []), ...rest]   // a thread's code (src/node/threads.js), as Node names it
    : file ? [proc.execPath, file, ...rest.slice(1)] : [proc.execPath, ...rest.slice(1)];
  const run = () => {
    N.Module._preloadModules(opts.preload);   // from a module 'internal/preload' (yarn's .pnp.cjs sets itself up when that is its parent)
    // --import: each module imported, in order, before the main one runs (as Node: after the --require ones)
    if (opts.imports && opts.imports.length) {
      const spec = opts.imports.shift();
      N.esm.dynamicImport(spec, proc.cwd() + '/[eval1]').then(() => { opts.preload = []; try { run(); } catch (e) { N.uncaught(e); } }, (e) => N.uncaught(e));
      return;
    }
    // The REPL: asked for (-i, with -e's code run in it first), or no script with a terminal for its input.
    if (repl) {
      N.startRepl();
      if (opts.eval !== null) { const v = N.evalScript(opts.eval); if (opts.print) N.console.log(v); }
    } else if (opts.eval !== null) {
      const v = N.evalScript(opts.eval);
      if (opts.print) N.console.log(v);
    } else if (file) {
      if (opts.check) { N.bridge.compile(N.fs.readFileSync(file, 'utf8').replace(/^#!/, '//'), file, []); N.exit(0); }
      N.runMain(file);
    } else {
      const src = N.fs.readFileSync(0, 'utf8');
      N.evalScript(src, '[stdin]');
    }
  };
  // module.register's thread (src/node/esm.js): it serves the hooks, no script of its own
  if (N.bridge.thread && N.bridge.thread.setup.hooks) { try { N.esm.hookServer(); } catch (e) { N.uncaught(e); } return N.loop(); }
  try { run(); } catch (e) { N.uncaught(e); }
  return N.loop();
}
