// apache.js — org.apache.http, the HTTP client Android carried before HttpURLConnection took over: its parameters,
// requests, entities and connection managers are made and kept; with no network here, a request sent fails as a
// phone's does offline (UnknownHostException, an IOException), so an application goes its offline way.
const S = 'Ljava/lang/String;', O = 'Ljava/lang/Object;', A = (n) => `Lorg/apache/http/${n};`;
const HP = A('params/HttpParams'), HE = A('HttpEntity'), HR = A('HttpResponse'), HUR = A('client/methods/HttpUriRequest'), HRQ = A('HttpRequest'), HC = A('protocol/HttpContext');
const HDR = A('Header'), CCM = A('conn/ClientConnectionManager'), SR = A('conn/scheme/SchemeRegistry'), SCH = A('conn/scheme/Scheme'), SF = A('conn/scheme/SocketFactory'), CS = A('client/CookieStore');
const URI = 'Ljava/net/URI;', IS = 'Ljava/io/InputStream;', OS = 'Ljava/io/OutputStream;', LIST = 'Ljava/util/List;';

export const APACHE_INTERFACES = ['org.apache.http.HttpMessage', 'org.apache.http.HttpRequest', 'org.apache.http.client.methods.HttpUriRequest', 'org.apache.http.HttpResponse', 'org.apache.http.HttpEntity',
  'org.apache.http.Header', 'org.apache.http.NameValuePair', 'org.apache.http.RequestLine', 'org.apache.http.StatusLine', 'org.apache.http.client.HttpClient', 'org.apache.http.client.CookieStore', 'org.apache.http.cookie.Cookie',
  'org.apache.http.conn.ClientConnectionManager', 'org.apache.http.conn.scheme.SocketFactory', 'org.apache.http.conn.scheme.LayeredSocketFactory', 'org.apache.http.params.HttpParams', 'org.apache.http.protocol.HttpContext',
  'org.apache.http.conn.ssl.X509HostnameVerifier', 'org.apache.http.client.HttpRequestRetryHandler', 'org.apache.http.client.RedirectHandler'];

/** `kit`: { ev, listOf, items, text }. */
export function apache(vm, { ev, listOf, items, text }) {
  const { define, create, find, raise } = vm, none = () => {}, zero = () => 0;
  const latin = (s) => Int8Array.from(new TextEncoder().encode(s));
  const form = (s) => encodeURIComponent(s).replace(/[!'()~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`).replace(/%20/g, '+');
  // ---- parameters ----
  const BHP = A('params/BasicHttpParams'), at = (p) => p.kept || (p.kept = new Map());
  define(BHP, { implements: [HP], fields: { kept: null }, methods: { '<init>()V': none,
    [`setParameter(${S}${O})${HP}`]: function (k, v) { at(this).set(k, v); return this; }, [`getParameter(${S})${O}`]: function (k) { return at(this).get(k) ?? null; },
    [`setIntParameter(${S}I)${HP}`]: function (k, v) { at(this).set(k, v); return this; }, [`getIntParameter(${S}I)I`]: function (k, d) { return at(this).get(k) ?? d; },
    [`setLongParameter(${S}J)${HP}`]: function (k, v) { at(this).set(k, v); return this; }, [`getLongParameter(${S}J)J`]: function (k, d) { return at(this).get(k) ?? d; },
    [`setBooleanParameter(${S}Z)${HP}`]: function (k, v) { at(this).set(k, v); return this; }, [`getBooleanParameter(${S}Z)Z`]: function (k, d) { return at(this).get(k) ?? d; },
    [`setDoubleParameter(${S}D)${HP}`]: function (k, v) { at(this).set(k, v); return this; }, [`getDoubleParameter(${S}D)D`]: function (k, d) { return at(this).get(k) ?? d; },
    [`isParameterTrue(${S})Z`]: function (k) { return at(this).get(k) ? 1 : 0; }, [`removeParameter(${S})Z`]: function (k) { return at(this).delete(k) ? 1 : 0; },
    [`copy()${HP}`]: function () { return ev(BHP, { kept: new Map(at(this)) }); } } });
  const param = (k) => [(p, v) => { vm.atOnce(p, 'setParameter', `(${S}${O})${HP}`, k, v); }, (p, d = 0) => vm.atOnce(p, 'getParameter', `(${S})${O}`, k) ?? d];
  const knobs = { ConnectionTimeout: 'http.connection.timeout', SoTimeout: 'http.socket.timeout', SocketBufferSize: 'http.socket.buffer-size', TcpNoDelay: 'http.tcp.nodelay', StaleCheckingEnabled: 'http.connection.stalecheck', Linger: 'http.socket.linger' };
  define(A('params/HttpConnectionParams'), { methods: Object.fromEntries(Object.entries(knobs).flatMap(([n, k]) => { const [set, get] = param(k), t = n === 'TcpNoDelay' || n === 'StaleCheckingEnabled' ? 'Z' : 'I'; return [[`static set${n}(${HP}${t})V`, set], [`static ${t === 'Z' ? 'is' : 'get'}${n}(${HP})${t}`, (p) => get(p)]]; })) });
  { const [setV, getV] = param('http.protocol.version'), [setC, getC] = param('http.protocol.content-charset'), [setU, getU] = param('http.useragent'), [setE, getE] = param('http.protocol.expect-continue');
    define(A('params/HttpProtocolParams'), { methods: { [`static setVersion(${HP}Lorg/apache/http/ProtocolVersion;)V`]: setV, [`static getVersion(${HP})Lorg/apache/http/ProtocolVersion;`]: (p) => getV(p, null),
      [`static setContentCharset(${HP}${S})V`]: setC, [`static getContentCharset(${HP})${S}`]: (p) => getC(p, 'ISO-8859-1'), [`static setHttpElementCharset(${HP}${S})V`]: none,
      [`static setUserAgent(${HP}${S})V`]: setU, [`static getUserAgent(${HP})${S}`]: (p) => getU(p, null), [`static setUseExpectContinue(${HP}Z)V`]: setE, [`static useExpectContinue(${HP})Z`]: (p) => getE(p, 0) } }); }
  define('Lorg/apache/http/ProtocolVersion;', { fields: { protocol: 'HTTP', major: 1, minor: 1 }, methods: { [`<init>(${S}II)V`]: function (p, a, b) { Object.assign(this, { protocol: p, major: a, minor: b }); } } });
  define('Lorg/apache/http/HttpVersion;', { extends: 'Lorg/apache/http/ProtocolVersion;', methods: { '<init>(II)V': function (a, b) { Object.assign(this, { protocol: 'HTTP', major: a, minor: b }); } } });
  vm.constants('Lorg/apache/http/HttpVersion;', { HTTP_1_1: ev('Lorg/apache/http/HttpVersion;', { major: 1, minor: 1 }), HTTP_1_0: ev('Lorg/apache/http/HttpVersion;', { major: 1, minor: 0 }) });
  // ---- connections: schemes, socket factories, managers (none ever opens) ----
  define(SCH, { fields: { name: '', factory: null, port: 0 }, methods: { [`<init>(${S}${SF}I)V`]: function (n, f, p) { Object.assign(this, { name: n, factory: f, port: p }); }, [`getName()${S}`]: function () { return this.name; }, 'getDefaultPort()I': function () { return this.port; }, [`getSocketFactory()${SF}`]: function () { return this.factory; } } });
  define(SR, { fields: { all: () => new Map() }, methods: { '<init>()V': none, [`register(${SCH})${SCH}`]: function (s) { const was = this.all.get(s.name) ?? null; this.all.set(s.name, s); return was; },
    [`get(${S})${SCH}`]: function (n) { return this.all.get(n) ?? null; }, [`getScheme(${S})${SCH}`]: function (n) { const s = this.all.get(n); if (!s) throw raise('Ljava/lang/IllegalStateException;', `Scheme '${n}' not registered.`); return s; }, [`unregister(${S})${SCH}`]: function (n) { const s = this.all.get(n) ?? null; this.all.delete(n); return s; } } });
  for (const [n, extra] of [['conn/scheme/PlainSocketFactory', {}], ['conn/ssl/SSLSocketFactory', { 'setHostnameVerifier(Lorg/apache/http/conn/ssl/X509HostnameVerifier;)V': none }]]) {
    const d = A(n); define(d, { implements: [SF, A('conn/scheme/LayeredSocketFactory')], methods: { '<init>()V': none, [`static getSocketFactory()${d}`]: () => ev(d), 'isSecure(Ljava/net/Socket;)Z': () => (n.includes('ssl') ? 1 : 0), ...extra } });
  }
  vm.constants(A('conn/ssl/SSLSocketFactory'), Object.fromEntries(['ALLOW_ALL_HOSTNAME_VERIFIER', 'BROWSER_COMPATIBLE_HOSTNAME_VERIFIER', 'STRICT_HOSTNAME_VERIFIER'].map((k) => [k, null])));
  for (const n of ['impl/conn/SingleClientConnManager', 'impl/conn/tsccm/ThreadSafeClientConnManager']) define(A(n), { implements: [CCM], fields: { schemes: null }, methods: {
    [`<init>(${HP}${SR})V`]: function (p, s) { this.schemes = s; }, [`getSchemeRegistry()${SR}`]: function () { return this.schemes; }, 'shutdown()V': none, 'closeExpiredConnections()V': none, 'closeIdleConnections(JLjava/util/concurrent/TimeUnit;)V': none, 'getConnectionsInPool()I': zero } });
  // ---- headers, pairs, entities ----
  const BH = A('message/BasicHeader'), NVP = A('message/BasicNameValuePair');
  define(BH, { implements: [HDR], fields: { name: '', value: null }, methods: { [`<init>(${S}${S})V`]: function (n, v) { Object.assign(this, { name: n, value: v }); }, [`getName()${S}`]: function () { return this.name; }, [`getValue()${S}`]: function () { return this.value; }, [`toString()${S}`]: function () { return `${this.name}: ${this.value ?? ''}`; } } });
  define(NVP, { implements: [A('NameValuePair')], fields: { name: '', value: null }, methods: { [`<init>(${S}${S})V`]: function (n, v) { if (n === null) throw raise('Ljava/lang/IllegalArgumentException;', 'Name may not be null'); Object.assign(this, { name: n, value: v }); },
    [`getName()${S}`]: function () { return this.name; }, [`getValue()${S}`]: function () { return this.value; }, [`toString()${S}`]: function () { return this.value === null ? this.name : `${this.name}=${this.value}`; } } });
  const encoded = (list, cs) => items(list).map((p) => { const n = vm.atOnce(p, 'getName', `()${S}`), v = vm.atOnce(p, 'getValue', `()${S}`); return v === null ? form(n) : `${form(n)}=${form(v)}`; }).join('&');
  define(A('client/utils/URLEncodedUtils'), { methods: { [`static format(${LIST}${S})${S}`]: (l, cs) => encoded(l, cs) } });
  const AE = A('entity/AbstractHttpEntity'), SE = A('entity/StringEntity'), BAE = A('entity/ByteArrayEntity');
  const bytesOf = (e) => (e.bytes ? e.bytes : e.inner ? bytesOf(e.inner) : latin(''));
  define(AE, { implements: [HE], fields: { bytes: null, type: null, encoding: null, chunked: false }, methods: { '<init>()V': none,
    'getContentLength()J': function () { return BigInt(bytesOf(this).length); }, [`getContent()${IS}`]: function () { return create(find('Ljava/io/ByteArrayInputStream;'), '([B)V', bytesOf(this)); },
    [`writeTo(${OS})V`]: function (o) { const b = bytesOf(this); vm.atOnce(o, 'write', '([BII)V', b, 0, b.length); }, 'isRepeatable()Z': () => 1, 'isStreaming()Z': zero, 'isChunked()Z': function () { return this.chunked ? 1 : 0; }, 'setChunked(Z)V': function (b) { this.chunked = !!b; }, 'consumeContent()V': none,
    [`setContentType(${S})V`]: function (t) { this.type = t === null ? null : ev(BH, { name: 'Content-Type', value: t }); }, [`setContentType(${HDR})V`]: function (h) { this.type = h; }, [`getContentType()${HDR}`]: function () { return this.type; },
    [`setContentEncoding(${S})V`]: function (t) { this.encoding = t === null ? null : ev(BH, { name: 'Content-Encoding', value: t }); }, [`getContentEncoding()${HDR}`]: function () { return this.encoding; } } });
  define(SE, { extends: AE, methods: { [`<init>(${S})V`]: function (s) { this.bytes = latin(s); this.type = ev(BH, { name: 'Content-Type', value: 'text/plain; charset=ISO-8859-1' }); }, [`<init>(${S}${S})V`]: function (s, cs) { this.bytes = latin(s); this.type = ev(BH, { name: 'Content-Type', value: `text/plain; charset=${cs ?? 'ISO-8859-1'}` }); } } });
  define(BAE, { extends: AE, methods: { '<init>([B)V': function (b) { this.bytes = b; } } });
  define(A('client/entity/UrlEncodedFormEntity'), { extends: SE, methods: { [`<init>(${LIST})V`]: function (l) { this.bytes = latin(encoded(l)); this.type = ev(BH, { name: 'Content-Type', value: 'application/x-www-form-urlencoded' }); },
    [`<init>(${LIST}${S})V`]: function (l, cs) { this.bytes = latin(encoded(l, cs)); this.type = ev(BH, { name: 'Content-Type', value: `application/x-www-form-urlencoded${cs ? `; charset=${cs}` : ''}` }); } } });
  define(A('entity/BufferedHttpEntity'), { extends: AE, fields: { inner: null }, methods: { [`<init>(${HE})V`]: function (e) { this.inner = e; } } });
  const read = (e) => { if (e === null) throw raise('Ljava/lang/IllegalArgumentException;', 'HTTP entity may not be null'); const b = bytesOf(e); return b; };
  define(A('util/EntityUtils'), { methods: { [`static toString(${HE})${S}`]: (e) => new TextDecoder('latin1').decode(read(e)), [`static toString(${HE}${S})${S}`]: (e, cs) => new TextDecoder(cs || 'latin1').decode(read(e)), [`static toByteArray(${HE})[B`]: (e) => read(e).slice(), [`static consume(${HE})V`]: none } });
  define(A('util/ByteArrayBuffer'), { fields: { b: null, n: 0 }, methods: { '<init>(I)V': function (k) { this.b = new Int8Array(Math.max(1, k)); },
    '<init>()V': function () { this.b = new Int8Array(16); },
    'append([BII)V': function (a, off, k) { grow(this, k); this.b.set(a.subarray(off, off + k), this.n); this.n += k; }, 'append(I)V': function (v) { grow(this, 1); this.b[this.n++] = v; },
    'toByteArray()[B': function () { return this.b.slice(0, this.n); }, 'length()I': function () { return this.n; }, 'capacity()I': function () { return this.b.length; }, 'clear()V': function () { this.n = 0; }, 'byteAt(I)I': function (i) { return this.b[i] & 255; }, 'isEmpty()Z': function () { return this.n ? 0 : 1; }, 'isFull()Z': function () { return this.n === this.b.length ? 1 : 0; }, 'setLength(I)V': function (k) { this.n = k; } } });
  const grow = (o, k) => { if (o.n + k > o.b.length) { const b = new Int8Array(Math.max(2 * o.b.length, o.n + k)); b.set(o.b); o.b = b; } };
  define(A('conn/util/InetAddressUtils'), { methods: { [`static isIPv4Address(${S})Z`]: (s) => (/^(25[0-5]|2[0-4]\d|[0-1]?\d?\d)(\.(25[0-5]|2[0-4]\d|[0-1]?\d?\d)){3}$/.test(s) ? 1 : 0), [`static isIPv6Address(${S})Z`]: (s) => (/^[0-9a-fA-F:]+$/.test(s) && s.includes(':') ? 1 : 0),
    [`static isIPv6StdAddress(${S})Z`]: (s) => (/^([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}$/.test(s) ? 1 : 0), [`static isIPv6HexCompressedAddress(${S})Z`]: (s) => (s.includes('::') ? 1 : 0) } });
  // ---- requests ----
  const RB = A('client/methods/HttpRequestBase'), ERB = A('client/methods/HttpEntityEnclosingRequestBase'), uriOf = (s) => create(find(URI), `(${S})V`, s);
  define(RB, { implements: [HUR], fields: { uri: null, headers: () => [], aborted: false, params: null }, methods: { '<init>()V': none,
    [`getURI()${URI}`]: function () { return this.uri; }, [`setURI(${URI})V`]: function (u) { this.uri = u; }, 'abort()V': function () { this.aborted = true; }, 'isAborted()Z': function () { return this.aborted ? 1 : 0; },
    [`addHeader(${S}${S})V`]: function (n, v) { this.headers.push(ev(BH, { name: n, value: v })); }, [`addHeader(${HDR})V`]: function (h) { this.headers.push(h); },
    [`setHeader(${S}${S})V`]: function (n, v) { this.headers = this.headers.filter((h) => vm.atOnce(h, 'getName', `()${S}`).toLowerCase() !== n.toLowerCase()); this.headers.push(ev(BH, { name: n, value: v })); },
    [`removeHeaders(${S})V`]: function (n) { this.headers = this.headers.filter((h) => vm.atOnce(h, 'getName', `()${S}`).toLowerCase() !== n.toLowerCase()); },
    [`containsHeader(${S})Z`]: function (n) { return this.headers.some((h) => vm.atOnce(h, 'getName', `()${S}`).toLowerCase() === n.toLowerCase()) ? 1 : 0; },
    [`getFirstHeader(${S})${HDR}`]: function (n) { return this.headers.find((h) => vm.atOnce(h, 'getName', `()${S}`).toLowerCase() === n.toLowerCase()) ?? null; },
    [`getHeaders(${S})[${HDR}`]: function (n) { return Object.assign(this.headers.filter((h) => vm.atOnce(h, 'getName', `()${S}`).toLowerCase() === n.toLowerCase()), { desc: `[${HDR}` }); },
    [`getAllHeaders()[${HDR}`]: function () { return Object.assign([...this.headers], { desc: `[${HDR}` }); },
    [`getParams()${HP}`]: function () { return (this.params ||= ev(BHP)); }, [`setParams(${HP})V`]: function (p) { this.params = p; } } });
  define(ERB, { extends: RB, fields: { entity: null }, methods: { [`setEntity(${HE})V`]: function (e) { this.entity = e; }, [`getEntity()${HE}`]: function () { return this.entity; }, 'expectContinue()Z': zero } });
  for (const [n, base] of [['Get', RB], ['Delete', RB], ['Head', RB], ['Options', RB], ['Post', ERB], ['Put', ERB]]) {
    const d = A(`client/methods/Http${n}`);
    define(d, { extends: base, methods: { '<init>()V': none, [`<init>(${S})V`]: function (s) { this.uri = uriOf(s); }, [`<init>(${URI})V`]: function (u) { this.uri = u; }, [`getMethod()${S}`]: () => n.toUpperCase() } });
  }
  // ---- the client: made and set up; what it sends finds no host ----
  define(A('client/ClientProtocolException'), { extends: 'Ljava/io/IOException;' });
  define(A('protocol/BasicHttpContext'), { implements: [HC], fields: { kept: null }, methods: { '<init>()V': none, [`<init>(${HC})V`]: none,
    [`getAttribute(${S})${O}`]: function (k) { return at(this).get(k) ?? null; }, [`setAttribute(${S}${O})V`]: function (k, v) { at(this).set(k, v); }, [`removeAttribute(${S})${O}`]: function (k) { const v = at(this).get(k) ?? null; at(this).delete(k); return v; } } });
  define(A('impl/client/BasicCookieStore'), { implements: [CS], fields: { all: () => [] }, methods: { '<init>()V': none, 'addCookie(Lorg/apache/http/cookie/Cookie;)V': function (c) { this.all.push(c); }, [`getCookies()${LIST}`]: function () { return listOf([...this.all]); }, 'clear()V': function () { this.all.length = 0; }, 'clearExpired(Ljava/util/Date;)Z': zero } });
  const host = (r) => { const u = r && r.uri; if (!u) return ''; const s = text(u); const m = /^[a-z][a-z0-9+.-]*:\/\/([^/:?#]*)/i.exec(s); return m ? m[1] : s; };
  const offline = function (r) { throw raise('Ljava/net/UnknownHostException;', `Unable to resolve host "${host(r)}": No address associated with hostname`); };
  const DHC = A('impl/client/DefaultHttpClient'), AHC = A('impl/client/AbstractHttpClient');
  define(AHC, { implements: [A('client/HttpClient')], fields: { params: null, manager: null, cookies: null }, methods: {
    [`getParams()${HP}`]: function () { return (this.params ||= ev(BHP)); }, [`getConnectionManager()${CCM}`]: function () { return (this.manager ||= ev(A('impl/conn/SingleClientConnManager'), { schemes: ev(SR) })); },
    [`getCookieStore()${CS}`]: function () { return (this.cookies ||= ev(A('impl/client/BasicCookieStore'))); }, [`setCookieStore(${CS})V`]: function (c) { this.cookies = c; },
    [`execute(${HUR})${HR}`]: offline, [`execute(${HUR}${HC})${HR}`]: offline, [`execute(Lorg/apache/http/HttpHost;${HRQ})${HR}`]: (h, r) => offline(r), [`execute(Lorg/apache/http/HttpHost;${HRQ}${HC})${HR}`]: (h, r) => offline(r),
    'setHttpRequestRetryHandler(Lorg/apache/http/client/HttpRequestRetryHandler;)V': none, 'setRedirectHandler(Lorg/apache/http/client/RedirectHandler;)V': none, [`setParams(${HP})V`]: function (p) { this.params = p; } } });
  define(DHC, { extends: AHC, methods: { '<init>()V': none, [`<init>(${HP})V`]: function (p) { this.params = p; }, [`<init>(${CCM}${HP})V`]: function (m, p) { this.manager = m; this.params = p; } } });
  define('Lorg/apache/http/HttpHost;', { fields: { name: '', port: -1, scheme: 'http' }, methods: { [`<init>(${S})V`]: function (n) { this.name = n; }, [`<init>(${S}I)V`]: function (n, p) { Object.assign(this, { name: n, port: p }); }, [`<init>(${S}I${S})V`]: function (n, p, s) { Object.assign(this, { name: n, port: p, scheme: s ?? 'http' }); },
    [`getHostName()${S}`]: function () { return this.name; }, 'getPort()I': function () { return this.port; }, [`getSchemeName()${S}`]: function () { return this.scheme; }, [`toURI()${S}`]: function () { return `${this.scheme}://${this.name}${this.port >= 0 ? `:${this.port}` : ''}`; } } });
  return { offline };
}
