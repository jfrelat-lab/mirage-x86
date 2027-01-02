// uri.js — android.net.Uri and its Builder: an address as its text and the parts read from it, encoded and decoded.
const S = 'Ljava/lang/String;', U = 'Landroid/net/Uri;', B = 'Landroid/net/Uri$Builder;', L = 'Ljava/util/List;', F = 'Ljava/io/File;';

const bytes = new TextEncoder(), words = new TextDecoder();
/** Text as an address may hold it: letters, digits, _-!.~'()* and the characters of `allow` stay, the rest is %XX. */
export function encoded(s, allow = '') {
  if (s === null) return null; let r = '';
  for (const c of s) r += /[A-Za-z0-9_\-!.~'()*]/.test(c) || allow.includes(c) ? c : [...bytes.encode(c)].map((b) => `%${b.toString(16).toUpperCase().padStart(2, '0')}`).join('');
  return r;
}
/** The text of an encoded one; what is not two digits after a % is the replacement character, as Android's. */
export function decoded(s, plus = false) {
  if (s === null) return null; if (plus) s = s.replace(/\+/g, ' ');
  return s.replace(/(?:%[\da-f]{2})+/gi, (all) => words.decode(new Uint8Array(all.slice(1).split('%').map((h) => parseInt(h, 16))))).replace(/%(?![\da-f]{2})/gi, '\ufffd');
}
/** An address' parts, each as it is written and null where there is none. */
export function parts(s) {
  const at = s.indexOf(':'), hash = s.indexOf('#', Math.max(at, 0)), end = hash < 0 ? s.length : hash, scheme = at < 0 || at > end ? null : s.slice(0, at), ssp = s.slice(scheme === null ? 0 : at + 1, end), fragment = hash < 0 ? null : s.slice(hash + 1);
  const p = { scheme, ssp, fragment, authority: null, path: null, query: null, opaque: scheme !== null && ssp[0] !== '/' }; if (p.opaque) return p;
  let rest = ssp; if (rest.startsWith('//')) { const m = /^[^/\\?#]*/.exec(rest.slice(2))[0]; p.authority = m; rest = rest.slice(2 + m.length); }
  const q = rest.indexOf('?'); p.path = q < 0 ? rest : rest.slice(0, q); p.query = q < 0 ? null : rest.slice(q + 1); return p;
}

/** `kit`: { ev, listOf(array), setOf(array), disk }. */
export function uris(vm, { ev, listOf, setOf, disk }) {
  const { define, raise } = vm, of = (s) => { if (s === null) throw raise('Ljava/lang/NullPointerException;', 'uriString'); return ev(U, { s }); }, read = (u) => (u.p ||= parts(u.s)), get = (f) => function () { return f(read(this)); };
  const both = (n, k, plain) => ({ [`getEncoded${n}()${S}`]: get((p) => p[k]), [`get${n}()${S}`]: get(plain || ((p) => decoded(p[k]))) }), segments = (p) => (p.path === null ? [] : p.path.split('/').filter(Boolean).map((x) => decoded(x)));
  const host = (p) => { if (p.authority === null) return null; const a = p.authority.slice(p.authority.lastIndexOf('@') + 1), c = /:\d*$/.exec(a); return decoded(c ? a.slice(0, c.index) : a); }, port = (p) => { const m = /:(\d+)$/.exec(p.authority || ''); return m ? parseInt(m[1], 10) | 0 : -1; }, user = (p) => { const i = (p.authority || '').lastIndexOf('@'); return i < 0 ? null : p.authority.slice(0, i); };
  const asked = (u, k) => { const p = read(u); if (p.opaque) throw raise('Ljava/lang/UnsupportedOperationException;', "This isn't a hierarchical URI."); if (k === null) throw raise('Ljava/lang/NullPointerException;', 'key'); return (p.query || '').split('&').filter(Boolean).map((e) => { const i = e.indexOf('='); return i < 0 ? [decoded(e), ''] : [decoded(e.slice(0, i)), e.slice(i + 1)]; }); };
  const parcel = 'Landroid/os/Parcelable;', whole = (scheme, ssp, fragment) => `${scheme === null ? '' : `${scheme}:`}${ssp}${fragment === null || fragment === '' ? '' : `#${fragment}`}`, ordered = 'Ljava/lang/Comparable;';
  // UriMatcher: an address's authority, then its path segments, against those added, in the order added; "#" a number and
  // "*" any one segment (2048's content provider).
  define('Landroid/content/UriMatcher;', { fields: { none: -1, rules: null }, methods: {
    '<init>(I)V': function (n) { this.none = n; this.rules = []; },
    [`addURI(${S}${S}I)V`]: function (a, path, code) { this.rules.push({ parts: [a, ...(path || '').split('/').filter(Boolean)], code }); },
    [`match(${U})I`]: function (u) {
      const p = read(u), got = [p.authority === null ? null : decoded(p.authority), ...segments(p)];
      for (const r of this.rules) if (r.parts.length === got.length && r.parts.every((x, k) => (x === '#' ? /^\d+$/.test(got[k] || '') : x === '*' ? got[k] !== null : x === got[k]))) return r.code;
      return this.none;
    },
  } });
  vm.constants('Landroid/content/UriMatcher;', { NO_MATCH: -1 });
  define(U, { implements: [parcel, ordered], fields: { s: '', p: null }, methods: {
    [`static parse(${S})${U}`]: of, [`static fromFile(${F})${U}`]: (f) => of(`file://${encoded(disk.norm(f.path), '/')}`), [`static fromParts(${S}${S}${S})${U}`]: (a, b, c) => { if (a === null || b === null) throw raise('Ljava/lang/NullPointerException;', a === null ? 'scheme' : 'ssp'); return of(whole(a, encoded(b), encoded(c))); },
    [`static encode(${S})${S}`]: (s) => encoded(s), [`static encode(${S}${S})${S}`]: (s, a) => encoded(s, a || ''), [`static decode(${S})${S}`]: (s) => decoded(s),
    [`static withAppendedPath(${U}${S})${U}`]: (u, s) => { const b = builder(u); joined(b, s); return built(b); },
    [`getScheme()${S}`]: get((p) => p.scheme), ...both('SchemeSpecificPart', 'ssp'), ...both('Authority', 'authority'), ...both('Path', 'path'), ...both('Query', 'query'), ...both('Fragment', 'fragment'), [`getEncodedUserInfo()${S}`]: get(user), [`getUserInfo()${S}`]: get((p) => decoded(user(p))), [`getHost()${S}`]: get(host), 'getPort()I': get(port),
    [`getPathSegments()${L}`]: get((p) => listOf(segments(p))), [`getLastPathSegment()${S}`]: get((p) => segments(p).at(-1) ?? null), 'isAbsolute()Z': get((p) => p.scheme !== null), 'isRelative()Z': get((p) => p.scheme === null), 'isOpaque()Z': get((p) => p.opaque), 'isHierarchical()Z': get((p) => !p.opaque),
    [`getQueryParameter(${S})${S}`]: function (k) { const f = asked(this, k).find((e) => e[0] === k); return f ? decoded(f[1], true) : null; }, [`getQueryParameters(${S})${L}`]: function (k) { return listOf(asked(this, k).filter((e) => e[0] === k).map((e) => decoded(e[1]))); }, 'getQueryParameterNames()Ljava/util/Set;': function () { return setOf([...new Set(asked(this, '').map((e) => e[0]))]); }, [`getBooleanQueryParameter(${S}Z)Z`]: function (k, d) { const f = asked(this, k).find((e) => e[0] === k); if (!f) return d; const v = decoded(f[1], true).toLowerCase(); return v !== 'false' && v !== '0'; },
    [`buildUpon()${B}`]: function () { return builder(this); }, [`normalizeScheme()${U}`]: function () { const p = read(this), l = p.scheme && p.scheme.toLowerCase(); return p.scheme === l ? this : of(l + this.s.slice(l.length)); },
    [`toString()${S}`]: function () { return this.s; }, 'hashCode()I': function () { let h = 0; for (let i = 0; i < this.s.length; i++) h = (Math.imul(h, 31) + this.s.charCodeAt(i)) | 0; return h; }, 'equals(Ljava/lang/Object;)Z': function (o) { return !!(o && o.cls === this.cls && o.s === this.s); }, [`compareTo(${U})I`]: function (o) { return this.s < o.s ? -1 : this.s > o.s ? 1 : 0; }, 'compareTo(Ljava/lang/Object;)I': function (o) { return this.s < o.s ? -1 : this.s > o.s ? 1 : 0; }, 'describeContents()I': () => 0,
  } });
  vm.constants(U, { EMPTY: ev(U, { s: '' }) });

  // ---- the parts set one by one ----
  const builder = (u) => { const p = read(u); return ev(B, { scheme: p.scheme, whole: p.opaque ? p.ssp : null, authority: p.authority, path: p.path, query: p.query, fragment: p.fragment }); };
  /** A segment after a path, as Android joins them: one slash between, whatever the segment begins with. */
  const joined = (b, s) => { const was = b.path || ''; b.path = !was ? `/${s}` : was.endsWith('/') ? was + s : `${was}/${s}`; };
  const built = (b) => { if (b.whole !== null) { if (b.scheme === null) throw raise('Ljava/lang/UnsupportedOperationException;', 'An opaque URI must have a scheme.'); return of(whole(b.scheme, b.whole, b.fragment)); } let path = b.path || ''; if (path && path[0] !== '/' && (b.scheme !== null || b.authority !== null)) path = `/${path}`; return of(whole(b.scheme, `${b.authority === null ? '' : `//${b.authority}`}${path}${b.query === null || b.query === '' ? '' : `?${b.query}`}`, b.fragment)); };
  const set = (k, how = (s) => s) => function (s) { this[k] = how(s); if (k !== 'whole' && k !== 'scheme' && k !== 'fragment') this.whole = null; return this; }, S1 = (n) => `${n}(${S})${B}`;
  define(B, { fields: { scheme: null, whole: null, authority: null, path: null, query: null, fragment: null }, methods: { '<init>()V': () => {}, [S1('scheme')]: set('scheme'), [S1('opaquePart')]: set('whole', (s) => encoded(s)), [S1('encodedOpaquePart')]: set('whole'), [S1('authority')]: set('authority', (s) => encoded(s, '@:')), [S1('encodedAuthority')]: set('authority'), [S1('path')]: set('path', (s) => encoded(s, '/')), [S1('encodedPath')]: set('path'), [S1('query')]: set('query', (s) => encoded(s)), [S1('encodedQuery')]: set('query'), [S1('fragment')]: set('fragment', (s) => encoded(s)), [S1('encodedFragment')]: set('fragment'),
    [S1('appendPath')]: function (s) { this.whole = null; joined(this, encoded(s)); return this; }, [S1('appendEncodedPath')]: function (s) { this.whole = null; joined(this, s); return this; }, [`appendQueryParameter(${S}${S})${B}`]: function (k, v) { this.whole = null; const e = `${encoded(k)}=${encoded(v === null ? 'null' : v)}`; this.query = this.query ? `${this.query}&${e}` : e; return this; }, [`clearQuery()${B}`]: function () { this.query = null; return this; }, [`build()${U}`]: function () { return built(this); }, [`toString()${S}`]: function () { return built(this).s; } } });
}
