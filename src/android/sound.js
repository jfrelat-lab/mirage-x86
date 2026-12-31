// sound.js — the sounds of an Android game in the page: files decoded by the browser (Ogg, MP3: decodeAudioData) and
// mixed as a sound card's samples. A voice is what a MediaPlayer or a SoundPool plays; `looping`: always (true), or so many times more.
const RATE = 44100;

/**
 * `decode(bytes)`: [left, right] at 44100 Hz. Returns { voice(bytes, key) }: the same key, a file's path, is decoded once.
 * One per machine (`lx`): the framework's sounds and OpenSL ES's players (opensl.js) are mixed together.
 */
const mixers = new WeakMap();
export function mixer({ lx, decode = browserDecode }) {
  if (!mixers.has(lx)) mixers.set(lx, mixing({ lx, decode }));
  return mixers.get(lx);
}
function mixing({ lx, decode }) {
  const pcm = new Map(), playing = new Set(), streams = new Set(); let start = -1, frames = 0, on = false, drained = -1;
  // A stream nothing plays (no sound card drains it: Node, a page whose sound has not started) is played by the clock, so a
  // game that waits for its AudioTrack's room (FMOD's thread) goes on.
  const unheard = (t) => {
    const now = lx.mono(); if ((drained >= 0 && now - drained < 0.25) || !streams.has(t)) { t.vt = -1; return; }
    if (t.vt < 0) { t.vt = now; return; }
    let n = Math.floor((now - t.vt) * t.rate * RATE); if (n <= 0) return; t.vt += n / (t.rate * RATE);
    while (n > 0 && t.chunks.length) {
      const c = t.chunks[0], rest = c.length / 2 - t.at;
      if (n >= rest) { n -= rest; t.played += rest; t.queued -= c.length / 2; t.at = 0; t.chunks.shift(); } else { t.at += n; t.played += n; n = 0; }
    }
  };
  const drain = () => {
    const now = lx.mono(); drained = now; if (start < 0 || now - start - frames / RATE > 1) { start = now; frames = 0; }
    const n = Math.max(0, Math.floor((now - start) * RATE) - frames), out = new Int16Array(2 * n), sum = new Float32Array(2 * n); frames += n;
    for (const v of [...playing]) {
      const c = pcm.get(v.key); if (!c) { if (c === null) { playing.delete(v); v.ended?.(); } continue; }   // not decoded yet: it starts when it is
      const [l, r] = c; let ended = false;
      for (let i = 0; i < n; i++) {
        if (v.at >= l.length) { if (!v.looping) { ended = true; break; } if (v.looping !== true) v.looping--; v.at = 0; }
        const k = v.at | 0; sum[2 * i] += l[k] * v.left; sum[2 * i + 1] += r[k] * v.right; v.at += v.rate;
      }
      if (ended) { playing.delete(v); v.at = 0; v.ended?.(); }
    }
    // A stream: samples the game writes (an AudioTrack), played at their rate as they come; none written yet, silence.
    for (const t of streams) {
      for (let i = 0; i < n && t.chunks.length; i++) {
        const c = t.chunks[0], k = (t.at | 0) * 2; sum[2 * i] += c[k] * t.left; sum[2 * i + 1] += c[k + 1] * t.right;
        t.at += t.rate; t.played += t.rate; if (t.at * 2 >= c.length) { t.at -= c.length / 2; t.queued -= c.length / 2; t.chunks.shift(); }
      }
    }
    for (let i = 0; i < sum.length; i++) out[i] = Math.max(-32768, Math.min(32767, sum[i] * 32767));
    return { rate: RATE, samples: out };
  };
  const one = (key) => { const v = { key, at: 0, left: 1, right: 1, rate: 1, looping: false, ended: null, start: () => playing.add(v), pause: () => playing.delete(v), playing: () => playing.has(v) }; return v; };
  const sounding = () => { if (!on) { on = true; lx.setSoundSource(drain, 'android'); } };
  return {
    /** Samples written as they are played (`rate` Hz): `write(stereo)` interleaved left, right in -1..1; `queued` frames not played yet, `played` frames. */
    stream(rate) {
      sounding(); const t = { chunks: [], at: 0, queued: 0, played: 0, rate: rate / RATE, left: 1, right: 1, vt: -1,
        /** Frames written and not played yet. */
        pending() { unheard(t); return t.queued - t.at; },
        write(c) { if (c.length) { t.chunks.push(c); t.queued += c.length / 2; } }, flush() { t.chunks = []; t.queued = 0; t.at = 0; },
        start: () => streams.add(t), pause: () => streams.delete(t), playing: () => streams.has(t) };
      return t;
    },
    /** The same sound, played beside the first. */
    again(v) { return one(v.key); },
    voice(bytes, key) {
      sounding();
      if (!pcm.has(key)) { pcm.set(key, undefined); decode(bytes).then((c) => pcm.set(key, c), (e) => { pcm.set(key, null); console.warn(`mirage-android: ${key}: ${e.message}`); }); }
      return one(key);
    },
  };
}

async function browserDecode(bytes) {
  const b = await new OfflineAudioContext(2, 1, RATE).decodeAudioData(bytes.slice().buffer);
  return [b.getChannelData(0), b.getChannelData(b.numberOfChannels > 1 ? 1 : 0)];
}
