// crypto.js — javax.crypto's AES: a key and an IV as given, Cipher in ECB and CBC with PKCS#5 padding or none
// (FIPS-197). An ad library unwraps its settings this way, a game its saves. Any other algorithm is not here:
// Cipher.getInstance says so with Java's NoSuchAlgorithmException, which a caller is written to expect.
const S = 'Ljava/lang/String;', B = '[B', KEY = 'Ljava/security/Key;', APS = 'Ljava/security/spec/AlgorithmParameterSpec;', CI = 'Ljavax/crypto/Cipher;';
export const CRYPTO_INTERFACES = ['java.security.Key', 'javax.crypto.SecretKey', 'java.security.spec.KeySpec', 'java.security.spec.AlgorithmParameterSpec'];

// ---- AES: the S-box from GF(2^8) inverses, the round keys, a block each way ----
const SBOX = new Uint8Array(256), INV = new Uint8Array(256);
{ let p = 1, q = 1; do { p = p ^ (p << 1) ^ (p & 0x80 ? 0x1b : 0); p &= 255; q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 255; if (q & 0x80) q ^= 0x09; const x = q ^ ((q << 1) | (q >> 7)) ^ ((q << 2) | (q >> 6)) ^ ((q << 3) | (q >> 5)) ^ ((q << 4) | (q >> 4)); SBOX[p] = (x ^ 0x63) & 255; } while (p !== 1); SBOX[0] = 0x63; for (let i = 0; i < 256; i++) INV[SBOX[i]] = i; }
const xt = (b) => ((b << 1) ^ (b & 0x80 ? 0x1b : 0)) & 255, mul = (a, b) => { let r = 0; for (; b; b >>= 1, a = xt(a)) if (b & 1) r ^= a; return r; };
function expand(key) {
  const nk = key.length / 4, nr = nk + 6, w = new Uint8Array(16 * (nr + 1)); w.set(key);
  for (let i = nk, rc = 1; i < 4 * (nr + 1); i++) {
    let t = w.slice(4 * (i - 1), 4 * i);
    if (i % nk === 0) { t = Uint8Array.of(SBOX[t[1]] ^ rc, SBOX[t[2]], SBOX[t[3]], SBOX[t[0]]); rc = xt(rc); } else if (nk > 6 && i % nk === 4) t = t.map((b) => SBOX[b]);
    for (let j = 0; j < 4; j++) w[4 * i + j] = w[4 * (i - nk) + j] ^ t[j];
  }
  return { w, nr };
}
function encrypt({ w, nr }, s) {
  for (let i = 0; i < 16; i++) s[i] ^= w[i];
  for (let r = 1; r <= nr; r++) {
    const t = new Uint8Array(16); for (let c = 0; c < 4; c++) for (let i = 0; i < 4; i++) t[4 * c + i] = SBOX[s[4 * ((c + i) % 4) + i]];
    if (r < nr) for (let c = 0; c < 4; c++) { const [a, b, d, e] = t.subarray(4 * c, 4 * c + 4); t[4 * c] = xt(a) ^ xt(b) ^ b ^ d ^ e; t[4 * c + 1] = a ^ xt(b) ^ xt(d) ^ d ^ e; t[4 * c + 2] = a ^ b ^ xt(d) ^ xt(e) ^ e; t[4 * c + 3] = xt(a) ^ a ^ b ^ d ^ xt(e); }
    for (let i = 0; i < 16; i++) s[i] = t[i] ^ w[16 * r + i];
  }
}
function decrypt({ w, nr }, s) {
  for (let i = 0; i < 16; i++) s[i] ^= w[16 * nr + i];
  for (let r = nr - 1; r >= 0; r--) {
    const t = new Uint8Array(16); for (let c = 0; c < 4; c++) for (let i = 0; i < 4; i++) t[4 * ((c + i) % 4) + i] = INV[s[4 * c + i]];
    for (let i = 0; i < 16; i++) t[i] ^= w[16 * r + i];
    if (r > 0) for (let c = 0; c < 4; c++) { const [a, b, d, e] = t.subarray(4 * c, 4 * c + 4); t[4 * c] = mul(a, 14) ^ mul(b, 11) ^ mul(d, 13) ^ mul(e, 9); t[4 * c + 1] = mul(a, 9) ^ mul(b, 14) ^ mul(d, 11) ^ mul(e, 13); t[4 * c + 2] = mul(a, 13) ^ mul(b, 9) ^ mul(d, 14) ^ mul(e, 11); t[4 * c + 3] = mul(a, 11) ^ mul(b, 13) ^ mul(d, 9) ^ mul(e, 14); }
    s.set(t);
  }
}

/** `kit`: { none }. */
export function crypto(vm, { none }) {
  const { define, raise } = vm, bytes = (a) => new Uint8Array(a.buffer, a.byteOffset, a.length), out = (u) => { const a = vm.array(B, u.length); a.set(new Int8Array(u.buffer, u.byteOffset, u.length)); return a; };
  const bad = (n, m) => raise(`Ljavax/crypto/${n};`, m);
  define('Ljava/security/InvalidKeyException;', { extends: 'Ljava/security/GeneralSecurityException;', methods: { [`<init>(${S})V`]: function (m) { this.message = m; } } });
  for (const n of ['NoSuchPaddingException', 'BadPaddingException', 'IllegalBlockSizeException']) define(`Ljavax/crypto/${n};`, { extends: 'Ljava/security/GeneralSecurityException;', methods: { '<init>()V': none, [`<init>(${S})V`]: function (m) { this.message = m; } } });
  define('Ljavax/crypto/spec/SecretKeySpec;', { implements: ['Ljavax/crypto/SecretKey;', 'Ljava/security/spec/KeySpec;'], fields: { key: null, alg: '' }, methods: {
    [`<init>(${B}${S})V`]: function (k, a) { this.key = bytes(k).slice(); this.alg = a; }, [`<init>(${B}II${S})V`]: function (k, o, n, a) { this.key = bytes(k).slice(o, o + n); this.alg = a; },
    [`getAlgorithm()${S}`]: function () { return this.alg; }, [`getFormat()${S}`]: () => 'RAW', [`getEncoded()${B}`]: function () { return out(this.key); } } });
  define('Ljavax/crypto/spec/IvParameterSpec;', { implements: [APS], fields: { iv: null }, methods: { [`<init>(${B})V`]: function (v) { this.iv = bytes(v).slice(); }, [`<init>(${B}II)V`]: function (v, o, n) { this.iv = bytes(v).slice(o, o + n); }, [`getIV()${B}`]: function () { return out(this.iv); } } });

  // ---- Cipher: what is given before doFinal is kept, the whole worked at once (a block mode has no stream to keep) ----
  const start = (c, mode, key, iv) => {
    const k = key && key.key; if (!k || ![16, 24, 32].includes(k.length)) throw raise('Ljava/security/InvalidKeyException;', `Invalid AES key length: ${k ? k.length : 0} bytes`);
    if (c.chain && !iv && mode === 2) throw raise('Ljava/security/InvalidKeyException;', 'IV required');
    Object.assign(c, { mode, aes: expand(k), iv: c.chain ? (iv || new Uint8Array(16)).slice(0, 16) : null, kept: [] });
  };
  const finish = (c, more) => {
    if (!c.aes) throw raise('Ljava/lang/IllegalStateException;', 'Cipher not initialized');
    if (more) c.kept.push(more); const all = new Uint8Array(c.kept.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of c.kept) { all.set(p, at); at += p.length; } c.kept = [];
    let data = all; if (c.mode === 1 && c.pad) { const n = 16 - (all.length % 16); data = new Uint8Array(all.length + n).fill(n); data.set(all); }
    if (data.length % 16) throw bad('IllegalBlockSizeException', 'input length not multiple of 16 bytes');
    const r = new Uint8Array(data.length); let chain = c.iv ? c.iv.slice() : null;
    for (let o = 0; o < data.length; o += 16) {
      const blk = data.slice(o, o + 16);
      if (c.mode === 1) { if (chain) for (let i = 0; i < 16; i++) blk[i] ^= chain[i]; encrypt(c.aes, blk); if (chain) chain = blk.slice(); }
      else { const was = blk.slice(); decrypt(c.aes, blk); if (chain) { for (let i = 0; i < 16; i++) blk[i] ^= chain[i]; chain = was; } }
      r.set(blk, o);
    }
    if (c.mode === 2 && c.pad) { const n = r[r.length - 1]; if (!n || n > 16 || n > r.length || r.subarray(r.length - n).some((b) => b !== n)) throw bad('BadPaddingException', 'pad block corrupted'); return out(r.subarray(0, r.length - n)); }
    return out(r);
  };
  define(CI, { fields: { alg: '', chain: false, pad: true, mode: 0, aes: null, iv: null, kept: () => [] }, statics: { ENCRYPT_MODE: 1, DECRYPT_MODE: 2, WRAP_MODE: 3, UNWRAP_MODE: 4 }, methods: {
    [`static getInstance(${S})${CI}`]: (t) => {
      const [a, m = 'ECB', p = 'PKCS5Padding'] = String(t).split('/'); if (a.toUpperCase() !== 'AES') throw raise('Ljava/security/NoSuchAlgorithmException;', `${t} not found`);
      if (!['ECB', 'CBC'].includes(m.toUpperCase())) throw raise('Ljava/security/NoSuchAlgorithmException;', `${t} not found`); if (!/^(PKCS[57]Padding|NoPadding)$/i.test(p)) throw bad('NoSuchPaddingException', p);
      return Object.assign(vm.create(vm.find(CI)), { alg: t, chain: m.toUpperCase() === 'CBC', pad: !/^NoPadding$/i.test(p), kept: [] });
    },
    [`static getInstance(${S}${S})${CI}`]: (t) => vm.callStatic(vm.find(CI), 'getInstance', `(${S})${CI}`, t),
    [`init(I${KEY})V`]: function (m, k) { start(this, m, k, null); }, [`init(I${KEY}${APS})V`]: function (m, k, p) { start(this, m, k, p && p.iv); },
    [`init(I${KEY}Ljava/security/SecureRandom;)V`]: function (m, k) { start(this, m, k, null); }, [`init(I${KEY}${APS}Ljava/security/SecureRandom;)V`]: function (m, k, p) { start(this, m, k, p && p.iv); },
    [`update(${B})${B}`]: function (d) { this.kept.push(bytes(d).slice()); return out(new Uint8Array(0)); }, [`update(${B}II)${B}`]: function (d, o, n) { this.kept.push(bytes(d).slice(o, o + n)); return out(new Uint8Array(0)); },
    [`doFinal()${B}`]: function () { return finish(this, null); }, [`doFinal(${B})${B}`]: function (d) { return finish(this, bytes(d).slice()); }, [`doFinal(${B}II)${B}`]: function (d, o, n) { return finish(this, bytes(d).slice(o, o + n)); },
    [`getIV()${B}`]: function () { return this.iv ? out(this.iv) : null; }, 'getBlockSize()I': () => 16, [`getAlgorithm()${S}`]: function () { return this.alg; }, 'getOutputSize(I)I': function (n) { return n + 16; } } });
}
