// sound.js — the sounds of an Android game in the page: files decoded by the browser (Ogg, MP3: decodeAudioData) and
// mixed as a sound card's samples. A voice is what a MediaPlayer plays.
const RATE = 44100;

/** `decode(bytes)`: [left, right] at 44100 Hz. Returns { voice(bytes, key) }: the same key, a file's path, is decoded once. */
export function mixer({ lx, decode = browserDecode }) {
  const pcm = new Map(), playing = new Set(); let start = -1, frames = 0, on = false;
  const drain = () => {
    const now = lx.mono(); if (start < 0 || now - start - frames / RATE > 1) { start = now; frames = 0; }
    const n = Math.max(0, Math.floor((now - start) * RATE) - frames), out = new Int16Array(2 * n), sum = new Float32Array(2 * n); frames += n;
    for (const v of [...playing]) {
      const c = pcm.get(v.key); if (!c) { if (c === null) { playing.delete(v); v.ended?.(); } continue; }   // not decoded yet: it starts when it is
      const [l, r] = c; let ended = false;
      for (let i = 0; i < n; i++) {
        if (v.at >= l.length) { if (!v.looping) { ended = true; break; } v.at = 0; }
        sum[2 * i] += l[v.at] * v.left; sum[2 * i + 1] += r[v.at++] * v.right;
      }
      if (ended) { playing.delete(v); v.at = 0; v.ended?.(); }
    }
    for (let i = 0; i < sum.length; i++) out[i] = Math.max(-32768, Math.min(32767, sum[i] * 32767));
    return { rate: RATE, samples: out };
  };
  return {
    voice(bytes, key) {
      if (!on) { on = true; lx.setSoundSource(drain, 'android'); }
      if (!pcm.has(key)) { pcm.set(key, undefined); decode(bytes).then((c) => pcm.set(key, c), (e) => { pcm.set(key, null); console.warn(`mirage-android: ${key}: ${e.message}`); }); }
      const v = { key, at: 0, left: 1, right: 1, looping: false, ended: null, start: () => playing.add(v), pause: () => playing.delete(v), playing: () => playing.has(v) }; return v;
    },
  };
}

async function browserDecode(bytes) {
  const b = await new OfflineAudioContext(2, 1, RATE).decodeAudioData(bytes.slice().buffer);
  return [b.getChannelData(0), b.getChannelData(b.numberOfChannels > 1 ? 1 : 0)];
}
