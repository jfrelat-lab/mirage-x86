// crypto.js — what of Node's `crypto` needs no OpenSSL: random bytes from the kernel's getrandom, UUIDs,
// the hashes md5, sha1, sha256, sha512 with their HMACs, and PBKDF2. A part of the HLE node (src/node/kernel.js).
export function crypto(N) {
  const { scope, alloc, sys, get, HASHES } = N;
  const randomFill = (u) => {
    for (let at = 0; at < u.length;) {
      const n = Math.min(u.length - at, 65536);
      scope(() => { const va = alloc(n), r = sys(355, va, n, 0); u.set(get(va, r), at); at += r; });
    }
    return u;
  };
  N.randomBytes = (n) => randomFill(N.Buffer ? N.Buffer.alloc(n) : new Uint8Array(n));

  // A secret key as an object (createSecretKey): what jsonwebtoken signs its HMACs with. No asymmetric key: no OpenSSL.
  class KeyObject {
    constructor(type, data) { if (type !== 'secret') throw N.nodeError(TypeError, 'ERR_INVALID_ARG_VALUE', `The argument 'type' is invalid. Received '${type}'`); this._type = type; this._data = data; }
    get type() { return this._type; }
    get symmetricKeySize() { return this._data.length; }
    get asymmetricKeyType() { return undefined; }
    export(o = {}) { return o.format === 'jwk' ? { kty: 'oct', k: N.Buffer.from(this._data).toString('base64url') } : N.Buffer.from(this._data); }
    equals(o) { return o instanceof KeyObject && o._type === this._type && N.Buffer.from(o._data).equals(N.Buffer.from(this._data)); }
    get [Symbol.toStringTag]() { return 'KeyObject'; }
  }
  const createSecretKey = (key, enc) => new KeyObject('secret', N.Buffer.from(typeof key === 'string' ? N.Buffer.from(key, enc || 'utf8') : key instanceof KeyObject ? key._data : key));
  const noAsymmetric = (name) => () => { throw N.nodeError(Error, 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM', `crypto.${name}: no asymmetric keys in MIRAGE`); };
  const bytesOf = (v, enc) => (v instanceof KeyObject ? v._data : typeof v === 'string' ? N.Buffer.from(v, enc || 'utf8') : v instanceof Uint8Array ? v : new Uint8Array(v.buffer || v, v.byteOffset || 0, v.byteLength));
  const hashFn = (alg) => {
    const h = HASHES[String(alg).toLowerCase().replace('-', '')];
    if (!h) { const e = new Error('Digest method not supported'); e.code = 'ERR_OSSL_EVP_UNSUPPORTED'; throw e; }
    return h;
  };
  class Hash {
    constructor(alg, key) { this._h = hashFn(alg); this._parts = []; this._key = key; this._done = false; }
    update(v, enc) { if (this._done) throw N.nodeError(Error, 'ERR_CRYPTO_HASH_FINALIZED', 'Digest already called'); this._parts.push(bytesOf(v, enc)); return this; }
    digest(enc) {
      if (this._done) throw N.nodeError(Error, 'ERR_CRYPTO_HASH_FINALIZED', 'Digest already called');
      this._done = true;
      const [f, block] = this._h, msg = N.Buffer.concat(this._parts);
      let out;
      if (this._key !== undefined) {
        let k = bytesOf(this._key); if (k.length > block) k = f(k);
        const kp = new Uint8Array(block); kp.set(k);
        const ip = kp.map((x) => x ^ 0x36), op = kp.map((x) => x ^ 0x5c);
        out = f(N.Buffer.concat([op, f(N.Buffer.concat([ip, msg]))]));
      } else out = f(msg);
      const b = N.Buffer.from(out);
      return enc && enc !== 'buffer' ? b.toString(enc) : b;
    }
    copy() { const h = new Hash('md5'); h._h = this._h; h._parts = this._parts.slice(); h._key = this._key; return h; }
  }
  // PBKDF2 (RFC 8018) over the HMAC above, with the padded keys computed once.
  const pbkdf2Sync = (pw, salt, iter, keylen, digest) => {
    const [f, block] = hashFn(digest);
    let k = bytesOf(pw); if (k.length > block) k = f(k);
    const kp = new Uint8Array(block); kp.set(k);
    const ip = kp.map((x) => x ^ 0x36), op = kp.map((x) => x ^ 0x5c);
    const hmac = (m) => {
      const a = new Uint8Array(block + m.length); a.set(ip); a.set(m, block);
      const inner = f(a), b = new Uint8Array(block + inner.length); b.set(op); b.set(inner, block);
      return f(b);
    };
    const s = bytesOf(salt), out = N.Buffer.alloc(keylen);
    for (let i = 1, at = 0; at < keylen; i++) {
      const m = new Uint8Array(s.length + 4); m.set(s); new DataView(m.buffer).setUint32(s.length, i);
      let u = hmac(m); const t = u.slice();
      for (let j = 1; j < iter; j++) { u = hmac(u); for (let x = 0; x < t.length; x++) t[x] ^= u[x]; }
      out.set(t.subarray(0, keylen - at), at); at += t.length;
    }
    return out;
  };
  const pbkdf2 = (pw, salt, iter, keylen, digest, cb) => {
    if (typeof cb !== 'function') throw N.nodeError(TypeError, 'ERR_INVALID_ARG_TYPE', 'The "callback" argument must be of type function');
    const key = pbkdf2Sync(pw, salt, iter, keylen, digest);
    N.nextTick(cb, null, key);
  };
  const uuid = () => { const b = N.randomBytes(16); b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80; const h = b.toString('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };
  const randomInt = (min, max, cb) => {
    if (max === undefined || typeof max === 'function') { cb = max; max = min; min = 0; }
    const range = max - min, v = min + Math.floor((Number(N.randomBytes(6).readUIntBE(0, 6)) / 2 ** 48) * range);
    if (cb) { N.nextTick(cb, null, v); return undefined; }
    return v;
  };
  const getRandomValues = (a) => { randomFill(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)); return a; };
  const notHere = (name) => () => { throw N.nodeError(Error, 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM', `crypto.${name} is not available in MIRAGE`); };
  N.cryptoModule = {
    randomBytes: (n, cb) => { const b = N.randomBytes(n); if (cb) { N.nextTick(cb, null, b); return undefined; } return b; },
    randomFillSync: (b, off = 0, size) => { const u = new Uint8Array(b.buffer || b, (b.byteOffset || 0) + off, size ?? (b.byteLength - off)); randomFill(u); return b; },
    randomFill: (b, ...a) => { const cb = a.pop(); N.cryptoModule.randomFillSync(b, ...a); N.nextTick(cb, null, b); },
    randomUUID: uuid, randomInt, getRandomValues, pbkdf2, pbkdf2Sync,
    createHash: (alg) => new Hash(alg), createHmac: (alg, key) => new Hash(alg, key),
    hash: (alg, data, enc = 'hex') => new Hash(alg).update(data).digest(enc),
    getHashes: () => Object.keys(HASHES), getCiphers: () => [], getCurves: () => [],
    timingSafeEqual: (a, b) => { if (a.length !== b.length) throw N.nodeError(RangeError, 'ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH', 'Input buffers must have the same byte length'); let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; },
    createCipheriv: notHere('createCipheriv'), createDecipheriv: notHere('createDecipheriv'), generateKeyPairSync: notHere('generateKeyPairSync'), scryptSync: notHere('scryptSync'), createSign: notHere('createSign'), createVerify: notHere('createVerify'),
    constants: {},
    KeyObject, createSecretKey, createPrivateKey: noAsymmetric('createPrivateKey'), createPublicKey: noAsymmetric('createPublicKey'),
  };
  // SubtleCrypto: the host's (src/node/worker.js), each call's promise keeping the loop alive until it settles
  // (the host works on it off the thread: Astro's dev server makes a key before it serves)
  // On the command line the host is another realm: its ArrayBuffers and JWKs copied into the guest's.
  const own = (r) => r instanceof ArrayBuffer || r === null || typeof r !== 'object' ? r : Object.prototype.toString.call(r) === '[object ArrayBuffer]' ? new Uint8Array(r).slice().buffer : !(r instanceof Object) && Object.getPrototypeOf(Object.getPrototypeOf(r)) === null && 'kty' in r ? JSON.parse(JSON.stringify(r)) : r;
  const hostSubtle = N.bridge.subtle, subtle = hostSubtle ? Object.create(Object.getPrototypeOf(hostSubtle)) : {};
  if (hostSubtle) for (const k of ['encrypt', 'decrypt', 'sign', 'verify', 'digest', 'generateKey', 'deriveKey', 'deriveBits', 'importKey', 'exportKey', 'wrapKey', 'unwrapKey']) {
    if (typeof hostSubtle[k] === 'function') Object.defineProperty(subtle, k, { configurable: true, writable: true, value: { [k](...a) { return N.hostJob(Reflect.apply(hostSubtle[k], hostSubtle, a)).then(own); } }[k] });
  }
  N.cryptoModule.webcrypto = { getRandomValues, randomUUID: uuid, subtle };
  N.cryptoModule.subtle = N.cryptoModule.webcrypto.subtle;
  N.webcrypto = N.cryptoModule.webcrypto;
}
