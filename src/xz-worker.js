// xz-worker.js — xz.js in a Worker: { id, bytes } in, { id, bytes } or { id, error } back, the bytes transferred.
// src/oasis-web.js keeps a few, so an image of a hundred Debian packages is unpacked on several cores.
import { xzDecompress } from './xz.js';

self.onmessage = ({ data: { id, bytes } }) => {
  try { const out = xzDecompress(bytes), b = out.byteLength === out.buffer.byteLength ? out : out.slice(); self.postMessage({ id, bytes: b }, [b.buffer]); }
  catch (e) { self.postMessage({ id, error: e.message }); }
};
