// xml.js — XML as a tree: a parser of its own (a page's Worker has none) and the classes of org.w3c.dom and
// javax.xml.parsers over what it reads.
const S = 'Ljava/lang/String;', N = 'Lorg/w3c/dom/Node;', EL = 'Lorg/w3c/dom/Element;', DOC = 'Lorg/w3c/dom/Document;', NL = 'Lorg/w3c/dom/NodeList;', NM = 'Lorg/w3c/dom/NamedNodeMap;', AT = 'Lorg/w3c/dom/Attr;';
export const XML_INTERFACES = ['org.w3c.dom.Node', 'org.w3c.dom.NodeList', 'org.w3c.dom.NamedNodeMap', 'org.xml.sax.ErrorHandler', 'org.xml.sax.EntityResolver', 'org.xml.sax.XMLReader', 'org.xml.sax.ContentHandler', 'org.xml.sax.DTDHandler', 'org.xml.sax.Attributes', 'org.xml.sax.Locator'];

const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
/** A document's tree: { type, name, value, attrs: Map, children }, types as the DOM numbers them; throws a string where it is not well formed. */
export function readXml(s) {
  let i = 0; s = s.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n'); const names = {}, top = { type: 9, name: '#document', value: null, attrs: new Map(), children: [], parent: null }; let on = top;
  const until = (end, what) => { const j = s.indexOf(end, i); if (j < 0) throw `${what} is not closed`; const t = s.slice(i, j); i = j + end.length; return t; }, name = () => { const m = /[^\s=<>/"'?!]+/y; m.lastIndex = i; const r = m.exec(s); if (!r) throw 'a name is expected'; i = m.lastIndex; return r[0]; }, blank = () => { const at = i; while (/\s/.test(s[i] || '')) i++; return i > at; };
  const plain = (t) => t.replace(/&(#x[\da-f]+|#\d+|[^;\s]+);?/gi, (all, e) => { if (!all.endsWith(';')) throw 'an entity is not closed'; if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))); const v = ENTITIES[e] ?? names[e]; if (v === undefined) throw `the entity "${e}" is not declared`; return v; });
  const add = (type, n, value) => { const node = { type, name: n, value, attrs: new Map(), children: [], parent: on }; on.children.push(node); return node; }, text = (t) => { const was = on.children.at(-1); if (was && was.type === 3) was.value += t; else add(3, '#text', t); };
  while (i < s.length) {
    if (s[i] !== '<') { let j = s.indexOf('<', i); if (j < 0) j = s.length; const t = s.slice(i, j); i = j; if (on !== top) text(plain(t)); else if (t.trim()) throw 'text outside the root element'; continue; }
    if (s.startsWith('<!--', i)) { i += 4; add(8, '#comment', until('-->', 'a comment')); } else if (s.startsWith('<![CDATA[', i)) { i += 9; if (on === top) throw 'text outside the root element'; add(4, '#cdata-section', until(']]>', 'a CDATA section')); }
    else if (s.startsWith('<?', i)) { i += 2; const n = name(); blank(); const v = until('?>', 'an instruction'); if (n.toLowerCase() !== 'xml') add(7, n, v); }
    else if (s.startsWith('<!DOCTYPE', i)) { const from = i; let deep = 0; for (; i < s.length; i++) { if (s[i] === '[') deep++; else if (s[i] === ']') deep--; else if (s[i] === '>' && !deep) break; } i++; add(10, (/^<!DOCTYPE\s+([^\s>[]+)/.exec(s.slice(from, i)) || [])[1] || '', null); for (const m of s.slice(from, i).matchAll(/<!ENTITY\s+(\S+)\s+(?:"([^"]*)"|'([^']*)')\s*>/g)) names[m[1]] = m[2] ?? m[3]; }
    else if (s[i + 1] === '/') { i += 2; const n = name(); blank(); if (s[i++] !== '>' || on === top || on.name !== n) throw `the element "${on.name}" must be ended by its own tag`; on = on.parent; }
    else { i++; const n = name(); if (on === top && top.children.some((c) => c.type === 1)) throw 'a second root element'; const node = add(1, n, null); let more = blank(); while (s[i] !== '>' && s[i] !== '/') { if (i >= s.length || !more) throw `the element "${n}" is not well formed`; const a = name(); blank(); if (s[i++] !== '=') throw `the attribute "${a}" has no value`; blank(); const q = s[i++]; if (q !== '"' && q !== "'") throw `the attribute "${a}" has no quotes`; const v = until(q, 'an attribute'); if (v.includes('<') || node.attrs.has(a)) throw `the attribute "${a}" is not well formed`; node.attrs.set(a, plain(v.replace(/[\n\t]/g, ' '))); more = blank(); } if (s[i] === '/') { if (s[++i] !== '>') throw `the element "${n}" is not well formed`; } else on = node; i++; }
  }
  if (on !== top) throw `the element "${on.name}" is not closed`; if (!top.children.some((c) => c.type === 1)) throw 'no root element'; return top;
}

/** `kit`: { opened, drained, call }: a File's bytes, an InputStream's; call(o, name, sig, ...a), a Java method, waited for. */
export function xml(vm, { opened, drained, call }) {
  const { define, create, find, raise } = vm, none = () => {}, zero = () => 0, ev = (d, o = {}) => Object.assign(create(find(d)), o), CD = 'Lorg/w3c/dom/CharacterData;', TX = 'Lorg/w3c/dom/Text;', BF = 'Ljavax/xml/parsers/DocumentBuilderFactory;', DB = 'Ljavax/xml/parsers/DocumentBuilder;';
  for (const [d, up] of [[EL, N], [DOC, N], [AT, N], [CD, N], [TX, CD]]) define(d, { implements: [up] }).access = 0x200;
  const made = new WeakMap(), of = (n) => { if (!n) return null; let o = made.get(n); if (!o) { o = ev({ 1: 'Lmirage/Element;', 9: 'Lmirage/Document;', 2: 'Lmirage/Attr;' }[n.type] || 'Lmirage/Text;', { n }); made.set(n, o); } return o; }, list = (all) => ev('Lmirage/NodeList;', { all });
  const text = (n) => (n.type === 1 || n.type === 9 ? n.children.filter((c) => c.type !== 8 && c.type !== 7 && c.type !== 10).map(text).join('') : n.value), named = function* (n, want) { for (const c of n.children) { if (c.type === 1 && (want === '*' || c.name === want)) yield c; yield* named(c, want); } }, attr = (n, k) => (n.attrs.has(k) ? { type: 2, name: k, value: n.attrs.get(k), attrs: new Map(), children: [], parent: null, of: n } : null), beside = (by) => function () { const l = this.n.parent && this.n.parent.children; return l ? of(l[l.indexOf(this.n) + by]) : null; };
  define('Lmirage/NodeList;', { implements: [NL, NM], fields: { all: () => [] }, methods: { 'getLength()I': function () { return this.all.length; }, [`item(I)${N}`]: function (i) { return of(this.all[i]); }, [`getNamedItem(${S})${N}`]: function (k) { return of(this.all.find((a) => a.name === k)); } } });
  define('Lmirage/Node;', { implements: [N], fields: { n: null }, methods: {
    'getNodeType()S': function () { return this.n.type; }, [`getNodeName()${S}`]: function () { return this.n.name; }, [`getNodeValue()${S}`]: function () { return this.n.value; }, [`getTextContent()${S}`]: function () { return this.n.type === 9 ? null : text(this.n); }, [`getLocalName()${S}`]: () => null, 'normalize()V': none, [`getChildNodes()${NL}`]: function () { return list(this.n.children); }, 'hasChildNodes()Z': function () { return !!this.n.children.length; }, 'hasAttributes()Z': function () { return !!this.n.attrs.size; },
    [`getFirstChild()${N}`]: function () { return of(this.n.children[0]); }, [`getLastChild()${N}`]: function () { return of(this.n.children.at(-1)); }, [`getNextSibling()${N}`]: beside(1), [`getPreviousSibling()${N}`]: beside(-1), [`getParentNode()${N}`]: function () { return of(this.n.parent); }, [`getOwnerDocument()${DOC}`]: function () { let n = this.n.of || this.n; if (n.type === 9) return null; while (n.parent) n = n.parent; return of(n); }, [`getAttributes()${NM}`]: function () { return this.n.type === 1 ? list([...this.n.attrs.keys()].sort().map((k) => attr(this.n, k))) : null; },
    [`toString()${S}`]: function () { return `[${this.n.name}: ${this.n.value}]`; } } });
  const search = { [`getElementsByTagName(${S})${NL}`]: function (k) { return list([...named(this.n, k)]); } };
  define('Lmirage/Element;', { extends: 'Lmirage/Node;', implements: [EL], methods: { ...search, [`getAttribute(${S})${S}`]: function (k) { return this.n.attrs.get(k) ?? ''; }, [`hasAttribute(${S})Z`]: function (k) { return this.n.attrs.has(k); }, [`getAttributeNode(${S})${AT}`]: function (k) { return of(attr(this.n, k)); }, [`getTagName()${S}`]: function () { return this.n.name; } } });
  define('Lmirage/Document;', { extends: 'Lmirage/Node;', implements: [DOC], methods: { ...search, [`getDocumentElement()${EL}`]: function () { return of(this.n.children.find((c) => c.type === 1)); }, [`getElementById(${S})${EL}`]: () => null } });
  define('Lmirage/Attr;', { extends: 'Lmirage/Node;', implements: [AT], methods: { [`getName()${S}`]: function () { return this.n.name; }, [`getValue()${S}`]: function () { return this.n.value; } } });
  define('Lmirage/Text;', { extends: 'Lmirage/Node;', implements: [TX], methods: { [`getData()${S}`]: function () { return this.n.value; }, 'getLength()I': function () { return this.n.value.length; }, [`getWholeText()${S}`]: function () { return this.n.value; } } });
  const parsed = (bytes) => { const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200)), enc = /^\s*<\?xml[^>]*encoding=["']([\w-]+)/.exec(head); let s; try { s = new TextDecoder(bytes[0] === 0xff || bytes[0] === 0xfe ? 'utf-16' : enc ? enc[1] : 'utf-8').decode(bytes); } catch { throw raise('Ljava/io/UnsupportedEncodingException;', enc[1]); } try { return of(readXml(s)); } catch (e) { if (typeof e !== 'string') throw e; throw raise('Lorg/xml/sax/SAXException;', e); } };
  const flags = Object.fromEntries(['NamespaceAware', 'Validating', 'IgnoringComments', 'IgnoringElementContentWhitespace', 'Coalescing', 'ExpandEntityReferences'].map((k) => [`set${k}(Z)V`, none]));
  const SRC = 'Lorg/xml/sax/InputSource;'; define(SRC, { fields: { bytes: null }, methods: { '<init>(Ljava/io/InputStream;)V': function (s) { this.bytes = drained(s); }, '<init>(Ljava/lang/String;)V': function (uri) { this.bytes = opened({ path: String(uri).replace(/^file:(\/\/)?/, '') }); },   // a system id: a file's name or file: URI
    '<init>(Ljava/io/Reader;)V': function (r) { this.bytes = new TextEncoder().encode(r.s.slice(r.at).replace(/^\s*<\?xml[\s\S]*?\?>/, '')); },
    '<init>()V': none, [`setSystemId(${S})V`]: function (uri) { if (!this.bytes) this.bytes = opened({ path: String(uri).replace(/^file:(\/\/)?/, '') }); }, [`setEncoding(${S})V`]: none,
    'setByteStream(Ljava/io/InputStream;)V': function (st) { this.bytes = drained(st); },
    'setCharacterStream(Ljava/io/Reader;)V': function (r) { this.bytes = new TextEncoder().encode(r.s.slice(r.at).replace(/^\s*<\?xml[\s\S]*?\?>/, '')); } } });
  define(BF, { methods: { '<init>()V': none, [`static newInstance()${BF}`]: () => ev(BF), [`newDocumentBuilder()${DB}`]: () => ev(DB), ...flags, 'isNamespaceAware()Z': zero } }); define(DB, { methods: { '<init>()V': none, 'setErrorHandler(Lorg/xml/sax/ErrorHandler;)V': none, 'setEntityResolver(Lorg/xml/sax/EntityResolver;)V': none, [`parse(Ljava/io/InputStream;)${DOC}`]: (s) => parsed(drained(s)), [`parse(Ljava/io/File;)${DOC}`]: (f) => parsed(opened(f)), [`parse(${SRC})${DOC}`]: (s) => parsed(s.bytes), 'isNamespaceAware()Z': zero, 'reset()V': none } });

  // SAX over the same tree: the handler's methods called in the document's order, an element's text as one characters().
  const CH = 'Lorg/xml/sax/ContentHandler;', DH = 'Lorg/xml/sax/helpers/DefaultHandler;', AS = 'Lorg/xml/sax/Attributes;', XR = 'Lorg/xml/sax/XMLReader;', RD = 'Lmirage/SaxReader;';
  const SPF = 'Ljavax/xml/parsers/SAXParserFactory;', SP = 'Ljavax/xml/parsers/SAXParser;', QN = `(${S}${S}${S}`;
  define('Lmirage/Attributes;', { implements: [AS], fields: { all: () => [] }, methods: { 'getLength()I': function () { return this.all.length; },
    [`getQName(I)${S}`]: function (i) { return this.all[i]?.[0] ?? null; }, [`getLocalName(I)${S}`]: function (i) { return this.all[i]?.[0] ?? null; }, [`getURI(I)${S}`]: () => '', [`getType(I)${S}`]: () => 'CDATA',
    [`getValue(I)${S}`]: function (i) { return this.all[i]?.[1] ?? null; }, [`getValue(${S})${S}`]: function (k) { return this.all.find(([n]) => n === k)?.[1] ?? null; },
    [`getValue(${S}${S})${S}`]: function (u, k) { return this.all.find(([n]) => n === k)?.[1] ?? null; }, [`getIndex(${S})I`]: function (k) { return this.all.findIndex(([n]) => n === k); } } });
  define('Lorg/xml/sax/helpers/AttributesImpl;', { extends: 'Lmirage/Attributes;', methods: { '<init>()V': none,
    [`<init>(${AS})V`]: function (a) { const n = vm.call(a, 'getLength', '()I'); this.all = Array.from({ length: n }, (_, i) => [vm.call(a, 'getQName', `(I)${S}`, i), vm.call(a, 'getValue', `(I)${S}`, i)]); },
    [`addAttribute(${S}${S}${S}${S}${S})V`]: function (u, l, q, t, v) { this.all.push([q || l, v]); }, 'clear()V': function () { this.all = []; } } });
  const handler = Object.fromEntries(['startDocument()V', 'endDocument()V', `startElement${QN}${AS})V`, `endElement${QN})V`, 'characters([CII)V', 'ignorableWhitespace([CII)V',
    `startPrefixMapping(${S}${S})V`, `endPrefixMapping(${S})V`, `processingInstruction(${S}${S})V`, 'setDocumentLocator(Lorg/xml/sax/Locator;)V', `skippedEntity(${S})V`,
    'warning(Lorg/xml/sax/SAXParseException;)V', 'error(Lorg/xml/sax/SAXParseException;)V'].map((k) => [k, none]));
  define(DH, { implements: [CH, 'Lorg/xml/sax/ErrorHandler;', 'Lorg/xml/sax/EntityResolver;', 'Lorg/xml/sax/DTDHandler;'], methods: { '<init>()V': none, ...handler } });
  const chars = (t) => { const a = new Uint16Array(t.length); for (let i = 0; i < t.length; i++) a[i] = t.charCodeAt(i); return a; };
  function* walk(h, n) {
    for (const c of n.children) {
      if (c.type === 1) { yield* call(h, 'startElement', `${QN}${AS})V`, '', c.name, c.name, ev('Lmirage/Attributes;', { all: [...c.attrs] })); yield* walk(h, c); yield* call(h, 'endElement', `${QN})V`, '', c.name, c.name); }
      else if ((c.type === 3 || c.type === 4) && c.value) yield* call(h, 'characters', '([CII)V', chars(c.value), 0, c.value.length);
    }
  }
  function* sax(h, bytes) { if (!h) return; const doc = parsed(bytes).n; yield* call(h, 'startDocument', '()V'); yield* walk(h, doc); yield* call(h, 'endDocument', '()V'); }
  define(RD, { implements: [XR], fields: { handler: null }, methods: { [`setContentHandler(${CH})V`]: function (h) { this.handler = h; }, [`getContentHandler()${CH}`]: function () { return this.handler; },
    'setErrorHandler(Lorg/xml/sax/ErrorHandler;)V': none, 'setEntityResolver(Lorg/xml/sax/EntityResolver;)V': none, 'setDTDHandler(Lorg/xml/sax/DTDHandler;)V': none, [`setFeature(${S}Z)V`]: none, [`getFeature(${S})Z`]: zero,
    'wait parse(Lorg/xml/sax/InputSource;)V': function* (src) { yield* sax(this.handler, src.bytes); }, [`wait parse(${S})V`]: function* (uri) { yield* sax(this.handler, opened({ path: String(uri).replace(/^file:(\/\/)?/, '') })); } } });
  // Where the parse is: no lines nor columns kept (-1, as SAX says for unknown).
  const LC = 'Lorg/xml/sax/Locator;', where = { 'getLineNumber()I': () => -1, 'getColumnNumber()I': () => -1, [`getSystemId()${S}`]: () => null, [`getPublicId()${S}`]: () => null };
  define('Lorg/xml/sax/helpers/LocatorImpl;', { implements: [LC], methods: { '<init>()V': none, [`<init>(${LC})V`]: none, ...where, 'setLineNumber(I)V': none, 'setColumnNumber(I)V': none, [`setSystemId(${S})V`]: none, [`setPublicId(${S})V`]: none } });
  define('Lorg/xmlpull/v1/sax2/Driver;', { extends: RD, methods: { '<init>()V': none } });   // SAX over XmlPull, as Android has it
  define('Lorg/xml/sax/helpers/XMLReaderFactory;', { methods: { [`static createXMLReader()${XR}`]: () => ev(RD), [`static createXMLReader(${S})${XR}`]: () => ev(RD) } });
  define(SPF, { methods: { '<init>()V': none, [`static newInstance()${SPF}`]: () => ev(SPF), [`newSAXParser()${SP}`]: () => ev(SP), 'setNamespaceAware(Z)V': none, 'setValidating(Z)V': none, [`setFeature(${S}Z)V`]: none, 'isNamespaceAware()Z': zero } });
  define(SP, { methods: { [`getXMLReader()${XR}`]: () => ev(RD),
    [`wait parse(Ljava/io/InputStream;${DH})V`]: function* (st, h) { yield* sax(h, drained(st)); }, [`wait parse(Lorg/xml/sax/InputSource;${DH})V`]: function* (src, h) { yield* sax(h, src.bytes); },
    [`wait parse(Ljava/io/File;${DH})V`]: function* (f, h) { yield* sax(h, opened(f)); } } });
  // org.xmlpull's parser over the same tree, its events laid out once at setInput: START_DOCUMENT 0, END_DOCUMENT 1,
  // START_TAG 2, END_TAG 3, TEXT 4 (Unity reads its assets/bin/Data/settings.xml so).
  const XPF = 'Lorg/xmlpull/v1/XmlPullParserFactory;', XP = 'Lorg/xmlpull/v1/XmlPullParser;', PP = 'Lmirage/PullParser;';
  const events = (doc) => { const out = []; const walk = (n, depth) => { for (const c of n.children) { if (c.type === 1) { out.push({ type: 2, n: c, depth: depth + 1 }); walk(c, depth + 1); out.push({ type: 3, n: c, depth: depth + 1 }); } else if (c.type === 3 || c.type === 4) out.push({ type: 4, text: c.value, depth }); } }; walk(doc, 0); out.push({ type: 1, depth: 0 }); return out; };
  define(XPF, { methods: { '<init>()V': none, [`static newInstance()${XPF}`]: () => ev(XPF), [`newPullParser()${XP}`]: () => ev(PP), 'setNamespaceAware(Z)V': none, 'setValidating(Z)V': none, 'isNamespaceAware()Z': zero, [`setFeature(${S}Z)V`]: none } });
  const at = (p) => p.all[p.i] || { type: 0, depth: 0 }, attrs = (p) => { const e = at(p); return e.type === 2 ? [...e.n.attrs] : []; };
  define(PP, { implements: [XP], fields: { all: () => [], i: -1 }, methods: {
    [`setInput(Ljava/io/InputStream;${S})V`]: function (st) { this.all = events(parsed(drained(st)).n); this.i = -1; },
    'setInput(Ljava/io/Reader;)V': function (r) { this.all = events(parsed(new TextEncoder().encode(r.s.slice(r.at))).n); this.i = -1; },
    [`setFeature(${S}Z)V`]: none, 'getEventType()I': function () { return at(this).type; },
    'next()I': function () { if (this.i < this.all.length - 1) this.i++; return at(this).type; },
    'nextToken()I': function () { if (this.i < this.all.length - 1) this.i++; return at(this).type; },
    'nextTag()I': function () { do { if (this.i < this.all.length - 1) this.i++; } while (at(this).type === 4 && !at(this).text.trim()); return at(this).type; },
    [`nextText()${S}`]: function () { let t = ''; if (at(this).type === 2) { this.i++; if (at(this).type === 4) { t = at(this).text; this.i++; } } return t; },
    [`getName()${S}`]: function () { const e = at(this); return e.n ? e.n.name : null; }, [`getText()${S}`]: function () { const e = at(this); return e.type === 4 ? e.text : null; },
    'isWhitespace()Z': function () { const e = at(this); return e.type === 4 && !e.text.trim() ? 1 : 0; }, 'getDepth()I': function () { return at(this).depth; },
    'isEmptyElementTag()Z': function () { const e = at(this); return e.type === 2 && !e.n.children.length ? 1 : 0; },
    'getLineNumber()I': () => -1, 'getColumnNumber()I': () => -1, [`getNamespace()${S}`]: () => '', [`getPrefix()${S}`]: () => null, [`getPositionDescription()${S}`]: function () { return `event ${this.i}`; },
    'getAttributeCount()I': function () { return at(this).type === 2 ? at(this).n.attrs.size : -1; },
    [`getAttributeName(I)${S}`]: function (k) { return attrs(this)[k]?.[0] ?? null; }, [`getAttributeValue(I)${S}`]: function (k) { return attrs(this)[k]?.[1] ?? null; },
    [`getAttributeNamespace(I)${S}`]: () => '', [`getAttributeValue(${S}${S})${S}`]: function (ns, k) { const e = at(this); return e.type === 2 ? e.n.attrs.get(k) ?? null : null; },
    [`require(I${S}${S})V`]: none,
  } });
}
