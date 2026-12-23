/*
 * _hashlib without OpenSSL: the two functions of it that nothing else in the standard library provides, pbkdf2_hmac
 * (RFC 8018) and scrypt (RFC 7914), over the HACL* hashes CPython bundles. The rest of the module refuses in the way
 * hashlib and hmac expect of an OpenSSL that lacks a digest (ValueError, UnsupportedDigestmodError), so that they use
 * _sha2, _hmac and the others: openssl_md_meth_names is empty. tools/python-corpus/target.mjs builds it.
 */
#include "Python.h"
#include "pycore_strhex.h"
#include "internal/Hacl_Hash_MD5.h"
#include "internal/Hacl_Hash_SHA1.h"
#include "internal/Hacl_Hash_SHA2.h"

typedef union { uint32_t w[8]; uint64_t q[8]; } State;
typedef struct { const char *name; int size, block, kind; } Digest;          /* kind: 0 md5, 1 sha1, 2 sha224/256, 3 sha384/512 */
static const Digest DIGESTS[] = { { "sha256", 32, 64, 2 }, { "sha512", 64, 128, 3 }, { "sha1", 20, 64, 1 }, { "sha224", 28, 64, 2 }, { "sha384", 48, 128, 3 }, { "md5", 16, 64, 0 } };

/* SHA-256's blocks, written plainly: compiled by PRISM, HACL*'s take several times as long, and pbkdf2_hmac is a loop of them. */
static const uint32_t K[64] = {
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2 };
#define ROR(a, n) (((a) >> (n)) | ((a) << (32 - (n))))
static void sha256(uint32_t *s, const uint8_t *p, uint32_t n) {
    uint32_t w[64], a, b, c, d, e, f, g, h, t, u;
    int i;
    for (; n; n--, p += 64) {
        for (i = 0; i < 16; i++) w[i] = (uint32_t)p[4 * i] << 24 | p[4 * i + 1] << 16 | p[4 * i + 2] << 8 | p[4 * i + 3];
        for (; i < 64; i++) {
            t = w[i - 15]; u = w[i - 2];
            w[i] = w[i - 16] + w[i - 7] + (ROR(t, 7) ^ ROR(t, 18) ^ (t >> 3)) + (ROR(u, 17) ^ ROR(u, 19) ^ (u >> 10));
        }
        a = s[0]; b = s[1]; c = s[2]; d = s[3]; e = s[4]; f = s[5]; g = s[6]; h = s[7];
        for (i = 0; i < 64; i++) {
            t = h + (ROR(e, 6) ^ ROR(e, 11) ^ ROR(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i];
            u = (ROR(a, 2) ^ ROR(a, 13) ^ ROR(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
            h = g; g = f; f = e; e = d + t; d = c; c = b; b = a; a = t + u;
        }
        s[0] += a; s[1] += b; s[2] += c; s[3] += d; s[4] += e; s[5] += f; s[6] += g; s[7] += h;
    }
}

static void start(const Digest *d, State *s) {
    if (d->kind == 0) Hacl_Hash_MD5_init(s->w);
    else if (d->kind == 1) Hacl_Hash_SHA1_init(s->w);
    else if (d->size == 32) Hacl_Hash_SHA2_sha256_init(s->w);
    else if (d->size == 28) Hacl_Hash_SHA2_sha224_init(s->w);
    else if (d->size == 64) Hacl_Hash_SHA2_sha512_init(s->q);
    else Hacl_Hash_SHA2_sha384_init(s->q);
}
static void blocks(const Digest *d, State *s, const uint8_t *p, uint32_t n) {
    if (d->kind == 0) Hacl_Hash_MD5_update_multi(s->w, (uint8_t *)p, n);
    else if (d->kind == 1) Hacl_Hash_SHA1_update_multi(s->w, (uint8_t *)p, n);
    else if (d->kind == 2) sha256(s->w, p, n);
    else Hacl_Hash_SHA2_sha512_update_nblocks(n * 128, (uint8_t *)p, s->q);
}
/* The end of a message of `total` bytes, of which `n` (any number) are at p, the others already in s. */
static void end(const Digest *d, State *s, const uint8_t *p, size_t n, uint64_t total, uint8_t *out) {
    uint8_t last[256] = { 0 };
    size_t whole = n / d->block, left = n - whole * d->block, len = left + 1 + (d->kind == 3 ? 16 : 8) <= (size_t)d->block ? d->block : 2 * d->block;
    int i;
    if (whole) blocks(d, s, p, (uint32_t)whole);
    memcpy(last, p + whole * d->block, left);
    last[left] = 0x80;
    for (i = 0; i < 8; i++) last[d->kind == 0 ? len - 8 + i : len - 1 - i] = (uint8_t)((total * 8) >> (8 * i));
    blocks(d, s, last, (uint32_t)(len / d->block));
    for (i = 0; i < d->size; i++)
        out[i] = (uint8_t)(d->kind == 0 ? s->w[i >> 2] >> (8 * (i & 3)) : d->kind == 3 ? s->q[i >> 3] >> (56 - 8 * (i & 7)) : s->w[i >> 2] >> (24 - 8 * (i & 3)));
}

typedef struct { const Digest *d; State in, out; } Hmac;                      /* the states after the key's two blocks */
static void hmac_key(Hmac *h, const Digest *d, const uint8_t *key, size_t n) {
    uint8_t k[128] = { 0 }, x[128];
    int i;
    h->d = d;
    if (n > (size_t)d->block) { State s; start(d, &s); end(d, &s, key, n, n, k); }
    else memcpy(k, key, n);
    for (i = 0; i < d->block; i++) x[i] = k[i] ^ 0x36;
    start(d, &h->in); blocks(d, &h->in, x, 1);
    for (i = 0; i < d->block; i++) x[i] = k[i] ^ 0x5c;
    start(d, &h->out); blocks(d, &h->out, x, 1);
}
static void hmac_of(const Hmac *h, const uint8_t *p, size_t n, uint8_t *out) {
    State s = h->in;
    uint8_t t[64];
    end(h->d, &s, p, n, (uint64_t)n + h->d->block, t);
    s = h->out;
    end(h->d, &s, t, h->d->size, h->d->size + h->d->block, out);
}
static int pbkdf2(const Digest *d, const uint8_t *pw, size_t npw, const uint8_t *salt, size_t nsalt, long iterations, uint8_t *out, size_t dklen) {
    Hmac h;
    uint8_t u[64], t[64], *first = PyMem_RawMalloc(nsalt + 4);
    uint32_t block = 1;
    long i;
    int k;
    if (!first) return -1;
    memcpy(first, salt, nsalt);
    hmac_key(&h, d, pw, npw);
    for (; dklen; block++) {
        size_t n = dklen < (size_t)d->size ? dklen : (size_t)d->size;
        for (k = 0; k < 4; k++) first[nsalt + k] = (uint8_t)(block >> (24 - 8 * k));
        hmac_of(&h, first, nsalt + 4, u);
        memcpy(t, u, d->size);
        for (i = 1; i < iterations; i++) {
            hmac_of(&h, u, d->size, u);
            for (k = 0; k < d->size; k++) t[k] ^= u[k];
        }
        memcpy(out, t, n);
        out += n; dklen -= n;
    }
    PyMem_RawFree(first);
    return 0;
}

static PyObject *Unsupported;
static PyObject *py_pbkdf2(PyObject *m, PyObject *args, PyObject *kw) {
    static char *names[] = { "hash_name", "password", "salt", "iterations", "dklen", NULL };
    const char *name;
    Py_buffer pw, salt;
    long iterations, dklen;
    PyObject *len = Py_None, *r = NULL;
    const Digest *d = NULL;
    size_t i;
    int bad;
    if (!PyArg_ParseTupleAndKeywords(args, kw, "sy*y*l|O:pbkdf2_hmac", names, &name, &pw, &salt, &iterations, &len)) return NULL;
    for (i = 0; i < Py_ARRAY_LENGTH(DIGESTS); i++) if (!PyOS_stricmp(name, DIGESTS[i].name)) d = &DIGESTS[i];
    if (!d) { PyErr_Format(Unsupported, "unsupported hash algorithm %s", name); goto done; }
    if (iterations < 1) { PyErr_SetString(PyExc_ValueError, "iteration value must be greater than 0."); goto done; }
    dklen = len == Py_None ? d->size : PyLong_AsLong(len);
    if (dklen == -1 && PyErr_Occurred()) goto done;
    if (dklen < 1) { PyErr_SetString(PyExc_ValueError, "key length must be greater than 0."); goto done; }
    if (!(r = PyBytes_FromStringAndSize(NULL, dklen))) goto done;
    Py_BEGIN_ALLOW_THREADS
    bad = pbkdf2(d, pw.buf, pw.len, salt.buf, salt.len, iterations, (uint8_t *)PyBytes_AS_STRING(r), dklen);
    Py_END_ALLOW_THREADS
    if (bad) { Py_CLEAR(r); PyErr_NoMemory(); }
done:
    PyBuffer_Release(&pw); PyBuffer_Release(&salt);
    return r;
}

#define ROL(a, n) (((a) << (n)) | ((a) >> (32 - (n))))
#define QR(a, b, c, d) b ^= ROL(a + d, 7); c ^= ROL(b + a, 9); d ^= ROL(c + b, 13); a ^= ROL(d + c, 18);
static void salsa8(uint32_t *b) {
    uint32_t x[16];
    int i;
    memcpy(x, b, 64);
    for (i = 0; i < 4; i++) {
        QR(x[0], x[4], x[8], x[12]) QR(x[5], x[9], x[13], x[1]) QR(x[10], x[14], x[2], x[6]) QR(x[15], x[3], x[7], x[11])
        QR(x[0], x[1], x[2], x[3]) QR(x[5], x[6], x[7], x[4]) QR(x[10], x[11], x[8], x[9]) QR(x[15], x[12], x[13], x[14])
    }
    for (i = 0; i < 16; i++) b[i] += x[i];
}
/* scryptBlockMix: 2r blocks of 16 words at b, through y */
static void mix(uint32_t *b, uint32_t *y, uint32_t r) {
    uint32_t x[16], i, k;
    memcpy(x, b + 16 * (2 * r - 1), 64);
    for (i = 0; i < 2 * r; i++) {
        for (k = 0; k < 16; k++) x[k] ^= b[16 * i + k];
        salsa8(x);
        memcpy(y + 16 * (i / 2 + (i & 1 ? r : 0)), x, 64);
    }
    memcpy(b, y, 128 * r);
}
static int scrypt(const Py_buffer *pw, const Py_buffer *salt, uint32_t n, uint32_t r, uint32_t p, uint8_t *out, size_t dklen) {
    uint32_t words = 32 * r, i, j, k, *v = PyMem_RawMalloc((size_t)128 * r * n), *y = PyMem_RawMalloc(128 * r), *b = PyMem_RawMalloc((size_t)128 * r * p);
    int bad = !v || !y || !b || pbkdf2(&DIGESTS[0], pw->buf, pw->len, salt->buf, salt->len, 1, (uint8_t *)b, (size_t)128 * r * p);
    for (i = 0; !bad && i < p; i++) {                                         /* words are little-endian, as i386's */
        uint32_t *x = b + i * words;
        for (j = 0; j < n; j++) { memcpy(v + j * words, x, 4 * words); mix(x, y, r); }
        for (j = 0; j < n; j++) {
            const uint32_t *q = v + (x[words - 16] & (n - 1)) * words;
            for (k = 0; k < words; k++) x[k] ^= q[k];
            mix(x, y, r);
        }
    }
    if (!bad) bad = pbkdf2(&DIGESTS[0], pw->buf, pw->len, (uint8_t *)b, (size_t)128 * r * p, 1, out, dklen);
    PyMem_RawFree(v); PyMem_RawFree(y); PyMem_RawFree(b);
    return bad;
}
static PyObject *py_scrypt(PyObject *m, PyObject *args, PyObject *kw) {
    static char *names[] = { "password", "salt", "n", "r", "p", "maxmem", "dklen", NULL };
    Py_buffer pw = { 0 }, salt = { 0 };
    unsigned long n = 0, r = 0, p = 0;
    long maxmem = 0, dklen = 64;
    PyObject *res = NULL;
    int bad;
    if (!PyArg_ParseTupleAndKeywords(args, kw, "y*|$y*kkkll:scrypt", names, &pw, &salt, &n, &r, &p, &maxmem, &dklen)) return NULL;
    if (!salt.obj) { PyErr_SetString(PyExc_TypeError, "scrypt() missing required argument 'salt'"); goto done; }
    if (n < 2 || n & (n - 1)) { PyErr_SetString(PyExc_ValueError, "n must be a power of 2"); goto done; }
    if (maxmem < 0) { PyErr_Format(PyExc_ValueError, "maxmem must be positive and smaller than %d", INT_MAX); goto done; }
    if (dklen < 1) { PyErr_Format(PyExc_ValueError, "dklen must be greater than 0 and smaller than %d", INT_MAX); goto done; }
    /* OpenSSL's limit, 32 MB unless maxmem says more */
    if (!r || !p || (uint64_t)r * p >= 1u << 30 || (uint64_t)128 * r * (n + 2) + (uint64_t)128 * r * p > (uint64_t)(maxmem ? maxmem : 32 << 20)) {
        PyErr_SetString(PyExc_ValueError, "memory limit exceeded"); goto done; }
    if (!(res = PyBytes_FromStringAndSize(NULL, dklen))) goto done;
    Py_BEGIN_ALLOW_THREADS
    bad = scrypt(&pw, &salt, n, r, p, (uint8_t *)PyBytes_AS_STRING(res), dklen);
    Py_END_ALLOW_THREADS
    if (bad) { Py_CLEAR(res); PyErr_NoMemory(); }
done:
    PyBuffer_Release(&pw); PyBuffer_Release(&salt);
    return res;
}

static PyObject *refuse(PyObject *m, PyObject *args, PyObject *kw) { PyErr_SetString(PyExc_ValueError, "unsupported hash type: no OpenSSL"); return NULL; }
static PyObject *refuse_hmac(PyObject *m, PyObject *args, PyObject *kw) { PyErr_SetString(Unsupported, "unsupported digest: no OpenSSL"); return NULL; }
static PyObject *fips(PyObject *m, PyObject *args) { return PyLong_FromLong(0); }
#define KW(f) (PyCFunction)(void (*)(void))f, METH_VARARGS | METH_KEYWORDS
static PyMethodDef methods[] = {
    { "pbkdf2_hmac", KW(py_pbkdf2), "Password based key derivation function 2 (PKCS #5 v2.0) with HMAC as pseudorandom function." },
    { "scrypt", KW(py_scrypt), "scrypt password-based key derivation function." },
    { "new", KW(refuse), NULL }, { "openssl_sha256", KW(refuse), NULL },
    { "hmac_new", KW(refuse_hmac), NULL }, { "hmac_digest", KW(refuse_hmac), NULL },
    { "get_fips_mode", fips, METH_NOARGS, NULL }, { NULL, NULL, 0, NULL } };
static struct PyModuleDef def = { PyModuleDef_HEAD_INIT, "_hashlib", NULL, -1, methods };
PyMODINIT_FUNC PyInit__hashlib(void) {
    PyObject *m = PyModule_Create(&def), *op = PyImport_ImportModule("_operator"), *cmp = op ? PyObject_GetAttrString(op, "_compare_digest") : NULL;
    Unsupported = PyErr_NewException("_hashlib.UnsupportedDigestmodError", PyExc_ValueError, NULL);
    Py_XDECREF(op);
    if (!m || !cmp || !Unsupported || PyModule_Add(m, "compare_digest", cmp) || PyModule_AddObjectRef(m, "UnsupportedDigestmodError", Unsupported)
        || PyModule_Add(m, "openssl_md_meth_names", PyFrozenSet_New(NULL))) return NULL;
    return m;
}
