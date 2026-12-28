// regex.js — a Java regular expression as JavaScript's own (flag "v"): the escapes, the classes within classes, the flags
// that begin in the middle and the ends of lines are the ones that differ.
// Not as Java's: a possessive or atomic group may be gone back into, and a group repeated keeps only what its last turn took.
const BLOCKS = { BasicLatin: '0-7f', 'Latin-1Supplement': '80-ff', 'LatinExtended-A': '100-17f', 'LatinExtended-B': '180-24f', Greek: '370-3ff', Cyrillic: '400-4ff', Hebrew: '590-5ff', Arabic: '600-6ff', ArabicSupplement: '750-77f', 'ArabicPresentationForms-A': 'fb50-fdff', 'ArabicPresentationForms-B': 'fe70-feff', Devanagari: '900-97f', Armenian: '530-58f', Georgian: '10a0-10ff', LatinExtendedAdditional: '1e00-1eff', GreekExtended: '1f00-1fff', Arrows: '2190-21ff', MathematicalOperators: '2200-22ff', Bopomofo: '3100-312f', Thai: 'e00-e7f', HangulJamo: '1100-11ff', GeneralPunctuation: '2000-206f', CJKSymbolsandPunctuation: '3000-303f', Hiragana: '3040-309f', Katakana: '30a0-30ff', HangulCompatibilityJamo: '3130-318f', CJKUnifiedIdeographsExtensionA: '3400-4dbf', CJKUnifiedIdeographs: '4e00-9fff', HangulSyllables: 'ac00-d7af', CJKCompatibilityIdeographs: 'f900-faff', HalfwidthandFullwidthForms: 'ff00-ffef' };
const KINDS = { Lower: 'a-z', Upper: 'A-Z', ASCII: '\\0-\\x7f', Alpha: 'a-zA-Z', Digit: '0-9', Alnum: 'a-zA-Z0-9', Punct: '!-\\/:-@\\[-`\\{-~', Space: '\\s', Blank: ' \\t', XDigit: '0-9a-fA-F', Cntrl: '\\0-\\x1f\\x7f' };

const SPACE = '\\t-\\r ', FLAT = ' \\t\\xa0\\u1680\\u180e\\u2000-\\u200a\\u202f\\u205f\\u3000', DOWN = '\\n-\\r\\x85\\u2028\\u2029', END = '(?=(?:\\r\\n|[\\n\\r\\x85\\u2028\\u2029])?(?![^]))';
const SAME = { d: '\\d', D: '\\D', w: '\\w', W: '\\W', t: '\\t', n: '\\n', r: '\\r', f: '\\f', a: '\\x07', e: '\\x1b', s: `[${SPACE}]`, S: `[^${SPACE}]`, h: `[${FLAT}]`, H: `[^${FLAT}]`, v: `[${DOWN}]`, V: `[^${DOWN}]` };
const OWN = { b: '\\b', B: '\\B', A: '(?<![^])', z: '(?![^])', Z: END, G: '', R: `(?:\\r\\n|[${DOWN}])` };
const JAVA = { javaLowerCase: '\\p{Ll}', javaUpperCase: '\\p{Lu}', javaWhitespace: `[${SPACE}\\x1c-\\x1f]`, javaLetter: '\\p{L}', javaDigit: '\\p{Nd}', javaLetterOrDigit: '[\\p{L}\\p{Nd}]' };
const literal = (c) => (/[\\^$.*+?()[\]{}|/]/.test(c) ? `\\${c}` : c), inClass = (c) => (/[\\^$.*+?()[\]{}|/\-&!#%,:;<=>@`~]/.test(c) ? `\\${c}` : c);

/** What `\p{name}` names, as an atom. */
function kind(name, not, wrong) {
  if (KINDS[name]) return `[${not ? '^' : ''}${KINDS[name]}]`;
  if (JAVA[name]) return not ? `[^${JAVA[name]}]` : JAVA[name];
  const plain = (s) => s.replace(/[_ -]/g, '').toLowerCase();
  if (/^In|^(blk|block)=/.test(name)) { const n = plain(name.replace(/^In|^\w+=/, '')), b = Object.entries(BLOCKS).find(([k]) => plain(k) === n); if (b) return `[${not ? '^' : ''}${b[1].split('-').map((x) => `\\u{${x}}`).join('-')}]`; }
  const n = name.replace(/^Is|^(gc|general_category)=/, '');
  for (const s of [n, `Script=${n[0].toUpperCase()}${n.slice(1).toLowerCase()}`]) try { new RegExp(`\\p{${s}}`, 'v'); return `\\${not ? 'P' : 'p'}{${s}}`; } catch { /* the next spelling */ }
  throw wrong(`Unknown character property name {${name}}`);
}

/** The source of a Java expression `s` in JavaScript, `flags` those it is compiled with. */
export function regex(s, flags = '', fail = (m) => new SyntaxError(m)) {
  let i = 0, x = flags.includes('x'); const n = s.length, wrong = (m) => fail(`${m} near index ${i}\n${s}`), many = flags.includes('m');
  /** After a backslash: a character's text and, where it is one character, that character. */
  const escape = (cls) => {
    const c = s[i++]; if (c === undefined) throw wrong('Unexpected internal error');
    if (SAME[c]) return SAME[c]; if (!cls && c in OWN) return OWN[c];
    if (c === 'p' || c === 'P') { let name = s[i++]; if (name === '{') { const e = s.indexOf('}', i); if (e < 0) throw wrong('Unclosed character family'); name = s.slice(i, e); i = e + 1; } const not = name[0] === '^'; return kind(not ? name.slice(1) : name, (c === 'P') !== not, wrong); }
    if (c === 'x' && s[i] === '{') { const e = s.indexOf('}', i), v = s.slice(i + 1, e); i = e + 1; return `\\u{${v}}`; }
    if (c === 'x' || c === 'u') { const k = c === 'x' ? 2 : 4, v = s.slice(i, i + k); if (!/^[0-9a-f]+$/i.test(v) || v.length < k) throw wrong('Illegal hexadecimal escape sequence'); i += k; return `\\${c}${v}`; }
    if (c === '0') { const m = /^(?:[0-3][0-7]{2}|[0-7]{1,2})/.exec(s.slice(i)); if (!m) throw wrong('Illegal octal escape sequence'); i += m[0].length; return `\\u{${parseInt(m[0], 8).toString(16)}}`; }
    if (c === 'c') return `\\x${(s.charCodeAt(i++) ^ 64).toString(16).padStart(2, '0')}`;
    if (!cls && /[1-9]/.test(c)) { let v = c; const all = (s.match(/\((?!\?)|\(\?<(?![=!])/g) || []).length; while (/\d/.test(s[i] || '') && +(v + s[i]) <= all) v += s[i++]; return `(?:\\${v})`; }
    if (!cls && c === 'k') { const e = s.indexOf('>', i), v = s.slice(i, e + 1); i = e + 1; return `\\k${v}`; }
    if (/[a-zA-Z0-9]/.test(c)) throw wrong('Illegal/unsupported escape sequence');
    return cls ? inClass(c) : literal(c);
  };
  const quoted = (put) => { const e = s.indexOf('\\E', i), to = e < 0 ? n : e, t = [...s.slice(i, to)].map(put).join(''); i = e < 0 ? n : e + 2; return t; };
  const group = () => {   // from after its "["
    let not = '', parts = [''], first = true; if (s[i] === '^') { not = '^'; i++; }
    for (;; first = false) {
      if (i >= n) throw wrong('Unclosed character class'); const c = String.fromCodePoint(s.codePointAt(i)); i += c.length;
      if (c === ']' && !first) break;
      if (c === '[') parts[parts.length - 1] += group(); else if (c === '&' && s[i] === '&') { i++; parts.push(''); } else if (c === '\\' && s[i] === 'Q') { i++; parts[parts.length - 1] += quoted(inClass); } else if (x && /\s/.test(c)) continue;
      else { const a = c === '\\' ? escape(true) : inClass(c); if (s[i] === '-' && s[i + 1] !== ']' && s[i + 1] !== '[' && i + 1 < n && !/^\\[dDwWsShHvVpP]/.test(s.slice(i + 1)) && !/^(\[|\\[dDwWpP])/.test(a)) { i++; const z = String.fromCodePoint(s.codePointAt(i)); i += z.length; parts[parts.length - 1] += `${a}-${z === '\\' ? escape(true) : inClass(z)}`; } else parts[parts.length - 1] += a; }
    }
    parts = parts.filter(Boolean); return `[${not}${parts.length > 1 ? parts.map((p) => `[${p}]`).join('&&') : parts[0] || ''}]`;
  };
  /** Whether a group's own text may be empty: then "(...)?" takes it as such in Java, where JavaScript has no group at all. */
  const bare = (t) => { try { return new RegExp(`^(?:${t})$`, 'v').test(''); } catch { return false; } };
  const run = (deep) => {   // to the ")" of the group, or the end
    let out = '', open = [], can = false, empties = false; const shut = () => ')'.repeat(open.length);
    while (i < n) {
      const c = String.fromCodePoint(s.codePointAt(i)); if (c === ')' && deep) break; i += c.length;
      if (c === '|') { out += `${shut()}|${open.join('')}`; can = false; continue; }
      if (x && (/\s/.test(c) || c === '#')) { if (c === '#') while (i < n && s[i] !== '\n') i++; continue; }
      if (c === '*' || c === '+' || c === '?' || (c === '{' && /^\d+(?:,\d*)?\}/.test(s.slice(i)))) { if (!can) throw wrong(`Dangling meta character '${c}'`); let q = c; if (c === '{') { const e = s.indexOf('}', i); q += s.slice(i, e + 1); i = e + 1; if (q.slice(1, -1).split(',').some((v) => +v > 0x7fffffff)) throw wrong('Illegal repetition range'); } if (s[i] === '?') { q += '?'; i++; } else if (s[i] === '+') i++; if (!(q === '?' && empties)) out += q; can = false; continue; }
      if (c === '{') throw wrong('Illegal repetition');
      can = c !== '^'; empties = false;
      if (c === '\\') { if (s[i] === 'Q') { i++; out += quoted(literal); } else { const a = escape(false); out += a; } } else if (c === '[') out += group();
      else if (c === '(') {
        const f = /^\?([imsxduU]*)(?:-([imsxduU]+))?([:)])/.exec(s.slice(i));
        if (f) { i += f[0].length; const was = x, on = f[1].replace(/[^ims]/g, ''), off = (f[2] || '').replace(/[^ims]/g, ''), head = on || off ? `(?${on}${off ? `-${off}` : ''}:` : '(?:'; if (f[1].includes('x')) x = true; if ((f[2] || '').includes('x')) x = false; if (f[3] === ')') { if (on || off) { out += head; open.push(head); } can = false; continue; } out += head + run(true); x = was; }
        else { const h = /^\?(?:[=!>]|<[=!]|<[a-zA-Z]\w*>)/.exec(s.slice(i)), was = x; if (s[i] === '?' && !h) throw wrong('Unknown inline modifier'); if (h) i += h[0].length; const body = run(true); out += `(${h ? (h[0] === '?>' ? '?:' : h[0]) : ''}${body}`; x = was; empties = !h && bare(body); }
        if (s[i] !== ')') throw wrong('Unclosed group'); i++; out += ')';
      } else if (c === ')') throw wrong("Unmatched closing ')'"); else if (c === '.') out += c; else if (c === '^' || c === '$') { const lines = many || open.some((h) => /^\(\?\w*m/.test(h)); out += !lines ? (c === '^' ? '^' : END) : c === '^' ? '(?:^(?=[^])(?<!\\r(?=\\n)))' : '(?:$(?<!\\r(?=\\n)))'; } else out += literal(c);
    }
    return out + shut();
  };
  return run(false);
}
