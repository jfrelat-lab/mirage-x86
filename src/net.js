// net.js — a network beyond the machine for MIRAGE-LINUX's IPv4 sockets, over a transport the host gives.
//
// Without one (the default) a machine knows its loopback only: connect() elsewhere is ENETUNREACH. With one, a TCP
// connection is the host's, its bytes handed to the socket's receive queue, and names are resolved by answering the DNS
// queries a program's own resolver sends (UDP to port 53, whatever server it names): no address of a server to write.
//
// A transport (tools/net-node.mjs, node:net and node:dns):
//   connect(ip, port, on) -> { write(bytes), end(), close(), pause(), resume() }   on: { open(), data(bytes), end(), error(errno) }
//   lookup(name) -> Promise of IPv4 addresses, [] when the name has none, null when there is no such name
const ascii = (b) => String.fromCharCode(...b);

/** A DNS query: { id, name, type, question, flags }, or null when it is not one this can answer. */
export function dnsQuery(b) {
  if (b.length < 17 || (b[2] & 0xf8) || ((b[4] << 8) | b[5]) !== 1) return null;   // a query, opcode 0, one question
  let i = 12; const labels = [];
  while (i < b.length && b[i]) { const n = b[i]; if (n > 63 || i + 1 + n >= b.length) return null; labels.push(ascii(b.subarray(i + 1, i + 1 + n))); i += 1 + n; }
  if (i + 5 > b.length || !labels.length) return null;
  return { id: b.subarray(0, 2), rd: b[2] & 1, name: labels.join('.'), type: (b[i + 1] << 8) | b[i + 2], cls: (b[i + 3] << 8) | b[i + 4], question: b.subarray(12, i + 5) };
}

/** Its answer: `addrs` as lookup gives them. A type but A has no record here (an AAAA's asker then takes the A). */
export function dnsAnswer(q, addrs) {
  const list = addrs && q.type === 1 && q.cls === 1 ? addrs.slice(0, 16) : [], rcode = addrs ? 0 : 3;   // NXDOMAIN
  const out = [...q.id, 0x80 | q.rd, 0x80 | rcode, 0, 1, 0, list.length, 0, 0, 0, 0, ...q.question];
  for (const a of list) out.push(0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, ...a.split('.').map(Number));   // the question's name, A, IN, 60 s
  return Uint8Array.from(out);
}

/** The network of one machine: what is open or asked, and a promise for the next thing that happens. */
export function machineNet(transport) {
  let open = 0, wake = null, next = null;
  const net = {
    /** Something of the host's may still come: a wait of the machine's is then on the host's clock. */
    busy: () => open > 0,
    next: () => (next ||= new Promise((r) => { wake = r; })),
    happened: () => { const w = wake; wake = next = null; if (w) w(); },
    connect(ip, port, on) {
      let live = true; open++;
      const over = () => { if (live) { live = false; open--; } };
      const c = transport.connect(ip, port, {
        open: () => { if (live) { on.open(); net.happened(); } },
        data: (b) => { if (live) { on.data(b); net.happened(); } },
        end: () => { if (live) { over(); on.end(); net.happened(); } },
        error: (e) => { if (live) { over(); on.error(e); net.happened(); } },
      });
      return { ...c, close: () => { over(); c.close(); } };
    },
    /** A datagram for a name server: `reply` gets its answer, SERVFAIL when the host cannot tell. */
    dns(bytes, reply) {
      const q = dnsQuery(bytes); if (!q) return;
      open++;
      const done = (b) => { open--; reply(b); net.happened(); };
      if (q.type !== 1) { Promise.resolve().then(() => done(dnsAnswer(q, []))); return; }
      transport.lookup(q.name).then((a) => done(dnsAnswer(q, a)), () => { const b = dnsAnswer(q, []); b[3] = 0x82; done(b); });
    },
  };
  return net;
}
