// net-node.mjs — src/net.js's transport on Node's own sockets: `oasis run --net`, MIRAGE_LXNET=1 for tools/linux/run.mjs.
//
// The guest reaches the Internet, not this machine nor its local network: a name that resolves there is refused too, the
// address connected to being the one checked. `--net=all` (MIRAGE_LXNET=all) lifts that.
import { connect } from 'net';
import { lookup } from 'dns';

const ERRNO = { ECONNREFUSED: 111, ETIMEDOUT: 110, EHOSTUNREACH: 113, ENETUNREACH: 101, ECONNRESET: 104, EPIPE: 104, EACCES: 13, EADDRNOTAVAIL: 99 };

/** An IPv4 address of the public Internet: none of the private, local, shared, test, multicast and reserved ranges. */
export function publicIPv4(ip) {
  const [a, b, c, d] = ip.split('.').map(Number);
  if (![a, b, c, d].every((x) => Number.isInteger(x) && x >= 0 && x <= 255)) return false;
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32)
    || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113));
}

export function nodeNet({ all = false, dial = connect, resolve = lookup } = {}) {
  return {
    connect(ip, port, on) {
      if (!all && !publicIPv4(ip)) { queueMicrotask(() => on.error(ERRNO.ENETUNREACH)); return { write() {}, end() {}, close() {}, pause() {}, resume() {} }; }
      const s = dial({ host: ip, port, allowHalfOpen: true });
      s.setNoDelay(true);
      s.on('connect', on.open); s.on('data', on.data); s.on('end', on.end); s.on('error', (e) => on.error(ERRNO[e.code] || 5));
      return { write: (b) => { s.write(Buffer.from(b)); }, end: () => { s.end(); }, close: () => { s.removeAllListeners('data'); s.resume(); s.destroySoon(); }, pause: () => { s.pause(); }, resume: () => { s.resume(); } };
    },
    lookup: (name) => new Promise((ok, no) => resolve(name, { family: 4, all: true }, (e, list) => {
      if (e) { if (e.code === 'ENOTFOUND') ok(null); else no(e); return; }
      ok(list.map((x) => x.address).filter((x) => all || publicIPv4(x)));
    })),
  };
}
