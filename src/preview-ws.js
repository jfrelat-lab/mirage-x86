// preview-ws.js — a WebSocket of a server's preview, carried to the machine: a service worker sees no
// WebSocket, so the preview's tab replaces its WebSocket with one of MIRAGE's (mirage-sw.js injects it),
// whose messages come to the page running the machine; here the page opens a connection to the server's
// port (lx.connectPort), asks for the upgrade as a browser does (RFC 6455), and frames each message --
// masked, as a client's must be -- and unframes the server's. The server sees an ordinary client: the
// `ws` package, Fastify's, socket.io's, Vite's hot reload.

const enc = new TextEncoder(), dec = new TextDecoder(), latin1 = new TextDecoder('latin1');
const SKIP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection', 'te', 'trailer', 'content-length', 'host',
  'sec-websocket-key', 'sec-websocket-version', 'sec-websocket-protocol', 'sec-websocket-extensions']);

const concat = (x, y) => { if (!x.length) return y; const o = new Uint8Array(x.length + y.length); o.set(x); o.set(y, x.length); return o; };
const b64 = (b) => btoa(String.fromCharCode(...b));

/** One frame as a client sends it: FIN, the opcode, the length, a mask and the payload masked. */
export function frame(op, payload) {
  const n = payload.length, ext = n < 126 ? 0 : n < 65536 ? 2 : 8, f = new Uint8Array(2 + ext + 4 + n);
  f[0] = 0x80 | op; f[1] = 0x80 | (ext === 0 ? n : ext === 2 ? 126 : 127);
  if (ext === 2) { f[2] = n >>> 8; f[3] = n & 255; }
  else if (ext === 8) { const hi = Math.floor(n / 4294967296); for (let i = 0; i < 4; i++) { f[2 + i] = (hi >>> (24 - 8 * i)) & 255; f[6 + i] = (n >>> (24 - 8 * i)) & 255; } }
  const m = 2 + ext; crypto.getRandomValues(f.subarray(m, m + 4));
  for (let i = 0; i < n; i++) f[m + 4 + i] = payload[i] ^ f[m + (i & 3)];
  return f;
}

/**
 * A WebSocket to `path` of the server behind `conn`: { path, headers: [[k, v]] (Origin, Cookie...), protocols }.
 * Its events to `on`: open(protocol), message(data: a string, or a Uint8Array for a binary message), close(code,
 * reason, wasClean). Gives { send(data), close(code, reason) } at once; `done` settles when it has ended.
 * Between reads `wait(active)` (the page: a moment while the machine runs).
 */
export function connect(conn, { path = '/', headers = [], protocols = [] }, wait, on, limitMs = 30000) {
  const key = b64(crypto.getRandomValues(new Uint8Array(16)));
  const lines = [`GET ${path} HTTP/1.1`, 'Host: localhost', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Key: ${key}`, 'Sec-WebSocket-Version: 13'];
  if (protocols.length) lines.push(`Sec-WebSocket-Protocol: ${protocols.join(', ')}`);
  for (const [k, v] of headers) if (!SKIP.has(k.toLowerCase())) lines.push(`${k}: ${v}`);
  conn.write(enc.encode(lines.join('\r\n') + '\r\n\r\n'));
  let open = false, closing = false, ended = false, buf = new Uint8Array(0), parts = [], partOp = 0;
  const end = (code, reason, clean) => { if (ended) return; ended = true; conn.close(); on.close(code, reason, clean); };
  const ws = {
    send(data) {
      if (!open || closing) return;
      conn.write(typeof data === 'string' ? frame(1, enc.encode(data)) : frame(2, data instanceof Uint8Array ? data : new Uint8Array(data)));
    },
    close(code = 1000, reason = '') {
      if (ended || closing) return;
      if (!open) { end(1006, '', false); return; }
      closing = true;
      const r = enc.encode(reason).subarray(0, 123), p = new Uint8Array(2 + r.length); p[0] = code >>> 8; p[1] = code & 255; p.set(r, 2);
      conn.write(frame(8, p));
    },
  };
  // The server's answer to the upgrade, then its frames: FIN, opcode, length (7, 16 or 64 bits), the payload.
  const take = () => {
    if (!open) {
      let h = -1; for (let i = 0; i + 3 < buf.length; i++) if (buf[i] === 13 && buf[i + 1] === 10 && buf[i + 2] === 13 && buf[i + 3] === 10) { h = i; break; }
      if (h < 0) return;
      const head = latin1.decode(buf.subarray(0, h)).split('\r\n'); buf = buf.subarray(h + 4);
      if (!/^HTTP\/1\.1 101/.test(head[0])) { end(1006, '', false); return; }
      const proto = head.find((l) => /^sec-websocket-protocol:/i.test(l));
      open = true; on.open(proto ? proto.slice(proto.indexOf(':') + 1).trim() : '');
    }
    while (!ended && buf.length >= 2) {
      const fin = buf[0] & 0x80, op = buf[0] & 15, masked = buf[1] & 0x80;
      let n = buf[1] & 127, at = 2;
      if (n === 126) { if (buf.length < 4) return; n = (buf[2] << 8) | buf[3]; at = 4; }
      else if (n === 127) { if (buf.length < 10) return; n = ((buf[2] << 24 | buf[3] << 16 | buf[4] << 8 | buf[5]) >>> 0) * 4294967296 + ((buf[6] << 24 | buf[7] << 16 | buf[8] << 8 | buf[9]) >>> 0); at = 10; }
      const mk = masked ? at : -1; if (masked) at += 4;
      if (buf.length < at + n) return;
      const p = buf.slice(at, at + n);
      if (masked) for (let i = 0; i < n; i++) p[i] ^= buf[mk + (i & 3)];   // a server's are not, but read right
      buf = buf.subarray(at + n);
      if (op === 8) {                                                      // close: answered, then the end
        const code = n >= 2 ? (p[0] << 8) | p[1] : 1005, reason = n > 2 ? dec.decode(p.subarray(2)) : '';
        if (!closing) { closing = true; conn.write(frame(8, p.subarray(0, Math.min(n, 2)))); }
        end(code, reason, true); return;
      }
      if (op === 9) { conn.write(frame(10, p)); continue; }               // ping: its pong
      if (op === 10) continue;
      if (op !== 0) partOp = op;
      parts.push(p);
      if (!fin) continue;
      const all = parts.length === 1 ? parts[0] : parts.reduce((x, y) => concat(x, y), new Uint8Array(0)); parts = [];
      on.message(partOp === 1 ? dec.decode(all) : all);
    }
  };
  const t0 = Date.now();
  ws.done = (async () => {
    while (!ended) {
      const b = conn.read(); if (b.length) { buf = concat(buf, b); take(); }
      if (ended) break;
      if (conn.ended()) { end(1006, '', false); break; }
      if (!open && Date.now() - t0 > limitMs) { end(1006, '', false); break; }
      await wait(b.length > 0);
    }
  })();
  return ws;
}
