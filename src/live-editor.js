// live-editor.js — OASIS Live's editor: a textarea over its colours, as PRISM's Live C does it
// (vendor/prism/web/live), with a gutter of line numbers and what an editor's hands expect -- the
// indent kept on Enter, Tab and Shift+Tab on the selected lines, Ctrl+/ to comment them, a closing
// bracket or quote typed over. The colours come from one pass of a small lexer per language
// (JavaScript, Python, JSON, HTML, shell); they are for reading, not for parsing.

const esc = (s) => s.replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));
const JS_WORDS = new Set(('var let const function return if else for while do switch case default break continue new typeof instanceof in of this '
  + 'throw try catch finally true false null undefined class extends super export import from as async await yield delete void static get set').split(' '));
const PY_WORDS = new Set(('def class return if elif else for while in not and or is None True False import from as with try except finally raise '
  + 'pass break continue lambda yield global nonlocal assert del async await print self').split(' '));
const SH_WORDS = new Set('if then else elif fi for in do done while case esac function export echo cd exit return local'.split(' '));
const LANG = {
  // comment | string | number | word -- a regular expression literal taken for a division is coloured as one, which is harmless.
  js: { re: /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|`(?:[^`\\]|\\[\s\S])*`?)|(\b(?:0[xX][\da-fA-F_]+n?|\d[\d_]*(?:\.\d+)?(?:[eE][-+]?\d+)?n?)\b)|([A-Za-z_$][\w$]*)/g, words: JS_WORDS, comment: '//' },
  py: { re: /(#[^\n]*)|([rbfRBF]{0,2}(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?))|(\b(?:0[xX][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][-+]?\d+)?j?)\b)|([A-Za-z_][\w]*)/g, words: PY_WORDS, comment: '#' },
  json: { re: /()("(?:[^"\\\n]|\\.)*"?)|(-?\b\d+(?:\.\d+)?(?:[eE][-+]?\d+)?\b)|(\b(?:true|false|null)\b)/g, words: new Set(['true', 'false', 'null']), comment: '' },
  sh: { re: /(#[^\n]*)|("(?:[^"\\]|\\.)*"?|'[^']*'?)|(\b\d+\b)|([A-Za-z_][\w-]*)/g, words: SH_WORDS, comment: '#' },
  html: { re: /(<!--[\s\S]*?-->)|("[^"\n]*"?|'[^'\n]*'?)|()(<\/?[A-Za-z][\w-]*|\/?>)/g, words: null, comment: '' },
};
export const langOf = (name) => (/\.(m?js|cjs|ts|jsx|tsx)$/i.test(name) ? 'js' : /\.py$/i.test(name) ? 'py' : /\.json$/i.test(name) ? 'json'
  : /\.(html?|xml|svg)$/i.test(name) ? 'html' : /\.(sh|bash)$|^Dockerfile$/i.test(name) ? 'sh' : null);

export function colour(text, lang) {
  const L = LANG[lang];
  if (!L) return esc(text) + '\n';
  let html = '', at = 0;
  for (const m of text.matchAll(L.re)) {
    const cls = m[1] ? 'm' : m[2] ? 's' : m[3] ? 'n' : m[4] && (L.words ? L.words.has(m[4]) : true) ? 'k' : null;
    if (!cls) continue;
    html += esc(text.slice(at, m.index)) + `<span class="${cls}">${esc(m[0])}</span>`;
    at = m.index + m[0].length;
  }
  return html + esc(text.slice(at)) + '\n';               // a <pre>'s last newline is no line: one more keeps the last
}

const PAIRS = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' };

/** An editor in `box` (emptied): { value, lang, focus() }; `onChange(value)` after each edit. */
export function makeEditor(box, { onChange = () => {}, onRun = () => {} } = {}) {
  box.classList.add('ed');
  box.innerHTML = '<pre class="ed-gutter" aria-hidden="true"></pre><div class="ed-body"><pre class="ed-hl" aria-hidden="true"></pre>'
    + '<textarea class="ed-text" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="The file\'s source"></textarea></div>';
  const gutter = box.querySelector('.ed-gutter'), hl = box.querySelector('.ed-hl'), ta = box.querySelector('.ed-text');
  let lang = null, painting = 0, lines = 0;
  const paint = () => {
    if (painting) return;
    painting = requestAnimationFrame(() => {
      painting = 0;
      hl.innerHTML = colour(ta.value, lang);
      const n = ta.value.split('\n').length;
      if (n !== lines) { lines = n; gutter.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n') + '\n'; }
      sync();
    });
  };
  const sync = () => { hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft; gutter.scrollTop = ta.scrollTop; };
  const changed = () => { paint(); onChange(ta.value); };
  // An edit through execCommand keeps the browser's undo; where it is gone, the value is set.
  const insert = (text) => { if (!document.execCommand('insertText', false, text)) ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end'); };
  const lineStart = (i) => ta.value.lastIndexOf('\n', i - 1) + 1;
  const indentOf = (i) => /^[ \t]*/.exec(ta.value.slice(lineStart(i)))[0];
  /** The selected lines replaced through `fn(line)`, the selection kept on them. */
  const eachLine = (fn) => {
    const a = lineStart(ta.selectionStart), e0 = ta.value.indexOf('\n', ta.selectionEnd - (ta.selectionEnd > ta.selectionStart && ta.value[ta.selectionEnd - 1] === '\n' ? 1 : 0)), e = e0 < 0 ? ta.value.length : e0;
    const before = ta.value.slice(a, e), after = before.split('\n').map(fn).join('\n');
    ta.setSelectionRange(a, e); insert(after); ta.setSelectionRange(a, a + after.length);
  };
  ta.addEventListener('input', changed);
  ta.addEventListener('scroll', sync);
  ta.addEventListener('keydown', (e) => {
    const s = ta.selectionStart, end = ta.selectionEnd, v = ta.value;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); onRun(); return; }
    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.shiftKey) eachLine((l) => l.replace(/^(\t| {1,2})/, ''));
      else if (v.slice(s, end).includes('\n')) eachLine((l) => '  ' + l);
      else insert('  ');
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === '/') {
      const c = LANG[lang] && LANG[lang].comment; if (!c) return;
      e.preventDefault();
      const sel = v.slice(lineStart(s), end).split('\n'), all = sel.every((l) => !l.trim() || l.trimStart().startsWith(c));
      eachLine((l) => (!l.trim() ? l : all ? l.replace(new RegExp(`^(\\s*)${c.replace(/\//g, '\\/')} ?`), '$1') : l.replace(/^(\s*)/, `$1${c} `)));
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey && s === end) {
      e.preventDefault();
      const ind = indentOf(s), prev = v[s - 1], next = v[s];
      const open = (prev === '{' || prev === '[' || prev === '(') || (lang === 'py' && /:\s*$/.test(v.slice(lineStart(s), s)));
      if (open && PAIRS[prev] === next) { insert('\n' + ind + '  ' + '\n' + ind); ta.setSelectionRange(s + ind.length + 3, s + ind.length + 3); }
      else insert('\n' + ind + (open ? '  ' : ''));
      return;
    }
    if (e.key === 'Backspace' && s === end && s > 0 && PAIRS[v[s - 1]] === v[s] && PAIRS[v[s - 1]]) { e.preventDefault(); ta.setSelectionRange(s - 1, s + 1); insert(''); return; }
    if (!e.ctrlKey && !e.metaKey && e.key.length === 1) {
      if ((e.key === ')' || e.key === ']' || e.key === '}' || e.key === '"' || e.key === "'" || e.key === '`') && s === end && v[s] === e.key) { e.preventDefault(); ta.setSelectionRange(s + 1, s + 1); return; }
      const close = PAIRS[e.key];
      // Quotes pair only between words' edges: an apostrophe in "don't" stays one.
      if (close && (s !== end || !/[\w$]/.test(v[s] || '') && (close !== e.key || !/[\w$]/.test(v[s - 1] || '')))) {
        e.preventDefault(); const inner = v.slice(s, end); insert(e.key + inner + close); ta.setSelectionRange(s + 1, s + 1 + inner.length);
      }
    }
  });
  return {
    get value() { return ta.value; },
    set value(t) { ta.value = t; ta.scrollTop = 0; lines = 0; paint(); },
    set lang(l) { lang = l; paint(); },
    focus() { ta.focus(); },
  };
}
