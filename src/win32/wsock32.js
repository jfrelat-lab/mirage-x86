// wsock32.js — Winsock 1.1 (wsock32.dll, ws2_32.dll) of src/win32/api.js.

/*
 * wsock32.dll, Winsock 1.1 by its ordinals (a program imports these by number): a machine on a network
 * with nobody else on it. Winsock starts (version 1.1), sockets are made, bound and set, the machine's
 * name ("mirage") resolves to 127.0.0.1; nothing ever arrives (recvfrom: WSAEWOULDBLOCK, select: none
 * ready) and what is sent goes nowhere. Quake II stops at once if Winsock does not start, even to play
 * alone, which goes through its own loopback; WinQuake makes its UDP socket and plays alone too.
 * Connecting to anyone fails (WSAENETUNREACH). Byte order and dotted addresses are arithmetic.
 */
const WOULDBLOCK = 10035, UNREACH = 10051;
const sw16 = (v) => ((v & 0xff) << 8) | ((v >> 8) & 0xff), sw32 = (v) => (((v & 0xff) << 24) | ((v & 0xff00) << 8) | ((v >>> 8) & 0xff00) | (v >>> 24)) >>> 0;
let wsaErr = 0, sockNext = 0x100;
const sockAddr = (x, p, n) => { if (!p) return; x.write(p, new Uint8Array(16)); x.w16(p, 2); x.write(p + 4, Uint8Array.of(127, 0, 0, 1)); if (n) x.w32(n, 16); };
export const fail = (e) => { wsaErr = e; return -1; };
export const wsock32 = {
  accept: ['ppp', () => fail(WOULDBLOCK), { ordinal: 1 }], bind: ['ppi', () => 0, { ordinal: 2 }], closesocket: ['p', () => 0, { ordinal: 3 }],
  connect: ['ppi', () => fail(UNREACH), { ordinal: 4 }], getpeername: ['ppp', () => fail(10057), { ordinal: 5 }],
  getsockname: ['ppp', (x, s, p, n) => { sockAddr(x, p, n); return 0; }, { ordinal: 6 }],
  getsockopt: ['piipp', (x, s, l, o, v, n) => { if (v) x.w32(v, 0); if (n) x.w32(n, 4); return 0; }, { ordinal: 7 }],
  htonl: ['u', (x, v) => sw32(v), { ordinal: 8 }], htons: ['u', (x, v) => sw16(v), { ordinal: 9 }],
  inet_addr: ['p', (x, p) => {                                        // "a.b.c.d" in network order, INADDR_NONE otherwise
    const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(x.str(p, 32));
    return m && m.slice(1).every((n) => +n < 256) ? (+m[1] | +m[2] << 8 | +m[3] << 16 | +m[4] << 24) >>> 0 : 0xffffffff;
  }, { ordinal: 10 }],
  inet_ntoa: ['u', (x, a) => {                                        // into one buffer of its own, as Winsock's per-thread one
    const b = new TextEncoder().encode(`${a & 255}.${(a >>> 8) & 255}.${(a >>> 16) & 255}.${a >>> 24}\0`);
    x.ntoaBuf ||= x.win.heapAlloc(16); x.write(x.ntoaBuf, b); return x.ntoaBuf;
  }, { ordinal: 11 }],
  ioctlsocket: ['pip', (x, s, cmd, p) => { if (p && (cmd >>> 0) === 0x4004667f) x.w32(p, 0); return 0; }, { ordinal: 12 }],   // FIONBIO set; FIONREAD: nothing
  listen: ['pi', () => 0, { ordinal: 13 }],
  ntohl: ['u', (x, v) => sw32(v), { ordinal: 14 }], ntohs: ['u', (x, v) => sw16(v), { ordinal: 15 }],
  recv: ['ppii', () => fail(WOULDBLOCK), { ordinal: 16 }], recvfrom: ['ppiipp', () => fail(WOULDBLOCK), { ordinal: 17 }],
  select: ['ipppp', (x, n, r, w, e) => { for (const set of [r, e]) if (set) x.w32(set, 0); return w ? x.r32(w) : 0; }, { ordinal: 18 }],   // writable, never readable
  send: ['ppii', (x, s, b, n) => n, { ordinal: 19 }], sendto: ['ppiipi', (x, s, b, n) => n, { ordinal: 20 }],
  setsockopt: ['piipi', () => 0, { ordinal: 21 }], shutdown: ['pi', () => 0, { ordinal: 22 }],
  // Internet sockets only: IPX's (AF_IPX, Jazz Jackrabbit 2's other network) on a machine without it.
  socket: ['iii', (x, af) => (af === 2 ? sockNext++ : fail(10047)), { ordinal: 23 }],
  // hostent { h_name, h_aliases, h_addrtype, h_length, h_addr_list }: this machine, 127.0.0.1, for any name.
  gethostbyname: ['p', (x) => {
    if (!x.hostent) {
      const p = x.win.heapAlloc(64), name = p + 32, addr = p + 48, list = p + 24;
      x.write(p, new Uint8Array(64)); x.write(name, new TextEncoder().encode('mirage\0')); x.write(addr, Uint8Array.of(127, 0, 0, 1));
      x.w32(p, name); x.w32(p + 4, p + 20); x.w16(p + 8, 2); x.w16(p + 10, 4); x.w32(p + 12, list); x.w32(list, addr); x.hostent = p;
    }
    return x.hostent;
  }, { ordinal: 52 }],
  gethostbyaddr: ['pii', (x) => wsock32.gethostbyname[1](x), { ordinal: 51 }],
  getprotobyname: ['p', () => 0, { ordinal: 53 }], getprotobynumber: ['i', () => 0, { ordinal: 54 }],
  getservbyname: ['pp', () => 0, { ordinal: 55 }], getservbyport: ['ip', () => 0, { ordinal: 56 }],
  gethostname: ['pi', (x, p, n) => { if (n < 7) return fail(10014); x.write(p, new TextEncoder().encode('mirage\0')); return 0; }, { ordinal: 57 }],
  // The asynchronous calls: a socket's events as window messages, never posted (nothing arrives); a name
  // looked up fails to start (WSAENETDOWN), as with no network.
  WSAAsyncSelect: ['ppuu', () => 0, { ordinal: 101 }],
  WSAAsyncGetHostByName: ['puppi', () => (fail(10050), 0), { ordinal: 103 }],
  WSACancelAsyncRequest: ['p', () => 0, { ordinal: 108 }],
  WSASetBlockingHook: ['p', () => 0, { ordinal: 109 }], WSAUnhookBlockingHook: ['', () => 0, { ordinal: 110 }],
  WSAGetLastError: ['', () => wsaErr, { ordinal: 111 }], WSASetLastError: ['i', (x, e) => { wsaErr = e; return 0; }, { ordinal: 112 }],
  WSACancelBlockingCall: ['', () => 0, { ordinal: 113 }], WSAIsBlocking: ['', () => 0, { ordinal: 114 }],
  // WSADATA: wVersion the version asked for (its major number in the low byte) up to 2.2, wHighVersion 2.2, the description, "Running", 32 sockets, 512-byte datagrams.
  WSAStartup: ['up', (x, ver, p) => {
    if (p) { x.write(p, new Uint8Array(400)); x.w16(p, (ver & 255) > 2 || ((ver & 255) === 2 && (ver >> 8 & 255) > 2) ? 0x202 : ver & 0xffff); x.w16(p + 2, 0x202); x.write(p + 4, new TextEncoder().encode('MIRAGE Winsock 2.2\0')); x.write(p + 261, new TextEncoder().encode('Running\0')); x.w16(p + 390, 32); x.w16(p + 392, 512); }
    return 0;
  }, { ordinal: 115 }],
  WSACleanup: ['', () => 0, { ordinal: 116 }],
  __WSAFDIsSet: ['pp', () => 0, { ordinal: 151 }],
};


// A part of win32Apis (src/win32/api.js): its code as it was there, the names it reads from the parts before it
// (and after it, bound once they exist) taken from `shared`, the ones others read put back in it.

